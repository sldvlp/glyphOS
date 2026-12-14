#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""
glyphOS OTA: put a build on the glasses over Bluetooth, arm by arm.

    scripts/ota.sh list                      # the arms in range and what they run
    scripts/ota.sh flash                     # the newest out/*.zip, both arms
    scripts/ota.sh flash out/glyphos-0.4.0_dfu_application.zip --arm R
    scripts/ota.sh reset --arm L

Each arm is its own device ("glyphOS L ..." and "glyphOS R ...", or
"Even G1_..." on Even's firmware) with its own MCUboot: the image goes to one
arm, is marked, the arm restarts, then the next one. MCUboot here overwrites
(no swap, no revert): a bad image stays until the next flash, so the slot is
checked before anything is written.

The first time, the glasses run Even's firmware ("Even G1_..."): it takes an
update only from a host it is bound to, so put the glasses in the charging case
with the lid open, and close the Even app. It drops a host that is silent on
its command channel for 30 s: this sends the Even app's heartbeat meanwhile.
After the restart this waits for the arm to come back as "glyphOS L/R": that
is the sign that glyphOS runs and its Bluetooth works (so it can be updated,
or given Even's firmware back, the same way).

Only the application core is flashed unless --net-core is given. On real G1
glasses the network core's bootloader (b0n) checks Even's key, and our net
core image is signed with another one: --net-core is for the emulator and
development boards only.

Uses smpclient (Python, bleak). scripts/ota.sh sets up a venv for it in work/.
"""
import argparse
import asyncio
import glob
import json
import os
import re
import struct
import sys
import time
import zipfile

try:  # the arm's own log comes as CBOR (smp, which smpclient needs, brings it)
    import cbor2
except ImportError:  # pragma: no cover
    cbor2 = None

from bleak import BleakScanner
from smpclient import SMPClient
from smpclient.generics import error, success
from smpclient.mcuboot import IMAGE_TLV, ImageInfo
from smpclient.requests.image_management import ImageStatesRead, ImageStatesWrite

try:  # an older smpclient has no erase: the second slot then cannot be cleared from here
    from smpclient.requests.image_management import ImageErase
except ImportError:  # pragma: no cover
    ImageErase = None
from smpclient.requests.os_management import ResetWrite
from smpclient.transport.ble import SMPBLETransport

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NAMES = ("glyphOS ", "Even G1")
NUS_RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"  # Even's command channel (and glyphOS's link)
EVEN_HEARTBEAT = bytes([0x25, 6, 0, 0, 4, 0])
NET_CORE_WARNING = (
    "The network core image is signed with a development key. On real G1 glasses\n"
    "the network core's bootloader only takes Even's key: this can leave the arm\n"
    "without Bluetooth. Only for the emulator and development boards."
)

GREEN, DIM, RED, BOLD, OFF = "\033[32m", "\033[2m", "\033[31m", "\033[1m", "\033[0m"
if not sys.stdout.isatty():
    GREEN = DIM = RED = BOLD = OFF = ""


def say(*a):
    print(*a, flush=True)


def why(e):
    """An error, with what to do about the usual ones."""
    text = str(e)
    if "pairing information" in text or "Code=14" in text:
        return (text + "\n    This Mac remembers a pairing the glasses no longer have. System Settings > Bluetooth:"
                "\n    on the glasses (Even G1_..., both arms), (i) > Forget This Device. Then try again.")
    return text


# ── the build ────────────────────────────────────────────────────────────────


class Image:
    """One MCUboot image: its bytes, its hash (the SHA-256 TLV), its version."""

    def __init__(self, name, data, index):
        self.name, self.data, self.index = name, data, index
        tmp = os.path.join(HERE, "work", ".ota-" + os.path.basename(name))
        os.makedirs(os.path.dirname(tmp), exist_ok=True)
        with open(tmp, "wb") as f:
            f.write(data)
        info = ImageInfo.load_file(tmp)
        os.remove(tmp)
        self.hash = info.get_tlv(IMAGE_TLV.SHA256).value
        self.version = str(info.header.ver)


def newest_build():
    # Never the bridge (updates only: scripts/unblock.sh names it itself).
    zips = sorted((z for z in glob.glob(os.path.join(HERE, "out", "*.zip")) if "bridge" not in os.path.basename(z)),
                  key=os.path.getmtime)
    if not zips:
        sys.exit("no build in out/: run scripts/build.sh first, or name a .zip or .bin")
    return zips[-1]


def load_build(path, net_core):
    """The images to flash, from a dfu_application.zip or one .bin (the app core)."""
    if path.endswith(".bin"):
        with open(path, "rb") as f:
            return [Image(os.path.basename(path), f.read(), 0)]
    images = []
    with zipfile.ZipFile(path) as z:
        # manifest.json at the top, or in a folder (Even's zips); never macOS's __MACOSX copies.
        found = [n for n in z.namelist() if n.endswith("manifest.json") and "__MACOSX" not in n]
        if not found:
            sys.exit(f"{path}: no manifest.json in it: is it an update zip?")
        base = found[0][: -len("manifest.json")]
        manifest = json.loads(z.read(found[0]))
        for entry in manifest["files"]:
            index = int(entry.get("image_index", 0))
            if index == 1 and not net_core:
                continue
            images.append(Image(entry["file"], z.read(base + entry["file"]), index))
    return sorted(images, key=lambda i: i.index)


def firmware_version(path):
    base = os.path.basename(path)
    if base.startswith("glyphos-"):
        return base[len("glyphos-") :].split("_")[0]
    return base


# ── the arms ─────────────────────────────────────────────────────────────────


def arm_of(name):
    if name.startswith("glyphOS "):
        return name.split()[1][:1].upper()  # "glyphOS R 1a2b3c"
    if "_L_" in name:
        return "L"
    if "_R_" in name:
        return "R"
    return "?"


async def scan(seconds, want):
    """The arms in range: {'L': (address, name), 'R': ...}."""
    found = {}
    say(f"{DIM}looking for the glasses ({seconds:.0f} s)...{OFF}")
    for d, adv in (await BleakScanner.discover(timeout=seconds, return_adv=True)).values():
        name = adv.local_name or d.name or ""
        if not name.startswith(NAMES):
            continue
        arm = arm_of(name)
        if want in ("both", arm) or arm == "?":
            found.setdefault(arm, (d.address, name, adv.rssi))
    return found


# Bytes per write while sending an image. macOS offers a large one and smpclient takes it; an
# arm whose buffers are tight then drops the link a few kilobytes in. Smaller writes are slower
# but they get there. 0: whatever the link offers.
GENTLE = 0
# Erase the second slot before sending, even when it reads as empty. Erasing the external flash
# blocks the arm for seconds at a time, and doing it in the middle of an upload is what drops the
# link half a second in, over and over. Done first, on its own, the upload has nothing left to
# erase — which is how the one run that reached 77% came about.
ERASE_FIRST = False
# Restart the arm and send at once, before anything else has talked to it (--fresh), and how many
# goes in a row may get nowhere before giving up (--goes).
FRESH = False
GOES = 15


async def connect(address):
    client = SMPClient(SMPBLETransport(), address)
    await client.connect(15)
    if GENTLE:
        t = client._transport
        now = getattr(t, "_max_write_without_response_size", 0)
        if now > GENTLE:
            t._max_write_without_response_size = GENTLE
    return client


# Why a link went, as the Bluetooth controller gives it (the arm logs "disconnected (0xNN)").
LINK_ENDED = {
    0x05: "authentication failed",
    0x06: "a key is missing: a bond that only one side still has",
    0x08: "TIMEOUT: the radio stopped hearing the other side (supervision timeout)",
    0x13: "the Mac closed it",
    0x16: "THE ARM CLOSED IT itself",
    0x1F: "unspecified error",
    0x22: "a link-layer procedure timed out",
    0x28: "a link-layer instant passed",
    0x2A: "a link-layer transaction collision",
    0x3B: "connection parameters refused",
    0x3D: "an encrypted packet failed its check",
    0x3E: "the connection never came up",
}
# Why the arm started, from the nRF5340's RESETREAS (recovery.c logs it from the second start on).
STARTED_BY = [
    (0x1, "the reset pin"), (0x2, "THE WATCHDOG (a thread stopped)"), (0x4, "a debugger"),
    (0x8, "a software restart: asked for, or A CRASH"), (0x10, "A CPU LOCKUP"), (0x20, "waking from off"),
    (0x10000, "THE NETWORK CORE"), (0x20000, "A NETWORK CORE LOCKUP"), (0x40000, "THE NETWORK CORE'S WATCHDOG"),
    (0x4000000, "the charger (VBUS)"),
]
ARM_LOG_KEEP = re.compile(
    r"connected|disconnect|start attempt|safe mode|reset reason|glyphos \d|<err>|<wrn>|img|flash|qspi|"
    r"netlink|network core|watchdog|fault|assert|advertis|security|pairing|upload|stack|heap|esb|restart",
    re.IGNORECASE)


async def read_arm_log(client, budget_s=25.0):
    """The arm's own log (smp_diag.c: group 64, command 1), over the SMP link this already has."""
    if cbor2 is None:
        return None
    transport = client._transport
    out, at, seq = bytearray(), 0, 0x80
    deadline = time.monotonic() + budget_s
    while time.monotonic() < deadline:
        seq = (seq + 1) & 0xFF
        body = cbor2.dumps({"from": at})
        packet = struct.pack(">BBHHBB", 0, 0, len(body), 64, seq, 1) + body
        frame = await asyncio.wait_for(transport.send_and_receive(packet), 8)
        reply = cbor2.loads(bytes(frame[8:]))
        start, total, text = reply["at"], reply["total"], bytes(reply["t"])
        out += text
        at = start + len(text)
        if at >= total or not text:
            break
    return out.decode("ascii", "replace")


def explain(line):
    m = re.search(r"disconnected \(0x([0-9a-fA-F]{2})\)", line)
    if m:
        code = int(m.group(1), 16)
        return f"{line}    <- {LINK_ENDED.get(code, f'code 0x{code:02x}')}"
    m = re.search(r"reset reason 0x([0-9a-fA-F]+)", line)
    if m:
        v = int(m.group(1), 16)
        why = [name for bit, name in STARTED_BY if v & bit] or ["power on"]
        return f"{line}    <- {', '.join(why)}"
    return line


async def report_arm_log(client, tag):
    """
    Read the arm's log and say what matters in it; keep the whole of it in work/. This is what the
    guessing was missing: the arm's own word on why each link went and why it last started.
    """
    try:
        text = await read_arm_log(client)
    except Exception as e:  # noqa: BLE001 - a log we could not read changes nothing else
        say(f"    {DIM}(its log could not be read: {e.__class__.__name__}){OFF}")
        return False
    if not text:
        return False
    stamp = time.strftime("%H%M%S")
    side = "R" if " R " in f" {tag} " else "L" if " L " in f" {tag} " else "arm"
    path = os.path.join(HERE, "work", f"arm-log-{side}-{stamp}.txt")
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as f:
            f.write(text)
    except OSError:
        path = None
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    keep = [ln for ln in lines if ARM_LOG_KEEP.search(ln)]
    say(f"\n    {BOLD}what the arm says about itself{OFF} ({tag}, its own log, the lines that matter):")
    for ln in keep[-32:]:
        say("      " + explain(ln))
    if path:
        say(f"    {DIM}all of it: {os.path.relpath(path, HERE)}{OFF}")
    return True


async def upload_resuming(client, address, b, on_done, stuck_limit=None, pace=None, tag=""):
    """
    Send the image, picking up where the last go stopped, for as long as it gets anywhere.

    smpclient puts the image's SHA in the first request, so an arm that is still up answers with the
    offset it already holds and the sending carries on from there. If it answers with less than it
    had, it lost its count — it restarted — and that is said as such.

    Only what happened is said: a go that dropped before the arm answered is not called a restart.
    At the first drop, and again before giving up, the arm's own log is read: why the link went,
    and why the arm last started, in its own words.
    """
    total = max(1, len(b.data))
    stuck_limit = stuck_limit or GOES

    def pct(x):
        return (x or 0) * 100 // total

    best, stuck, goes, told = 0, 0, 0, False
    while True:
        goes += 1
        first = sent = None
        try:
            async for done in client.upload(b.data, slot=b.index, first_timeout_s=60):
                if first is None:
                    first = done
                    if pace:
                        pace.restart(done)
                    if done < best:
                        say(f"\n    {RED}the arm answered from {pct(done)}%, after it had {pct(best)}%: "
                            f"it lost its count — it restarted{OFF}")
                sent = done
                on_done(done)
            return client, True
        except Exception as e:  # noqa: BLE001 - any drop is worth another go
            what = e.__class__.__name__
            if sent is None:
                stuck += 1
                note = f"it went before the arm answered ({stuck}/{stuck_limit})"
            elif sent > best:
                best, stuck = sent, 0
                note = f"carrying on from there (go {goes})"
            else:
                stuck += 1
                note = f"no further than {pct(best)}% ({stuck}/{stuck_limit})"
            say(f"\n    {DIM}the link went at {pct(sent)}% ({what}): {note}{OFF}")
            try:
                await client.disconnect()
            except Exception:  # noqa: BLE001
                pass
            await asyncio.sleep(3)
            for again in range(5):
                try:
                    client = await connect(address)
                    break
                except Exception:  # noqa: BLE001
                    if again == 4:
                        raise
                    await asyncio.sleep(4)
            if not told or stuck >= stuck_limit:
                told = True
                if await report_arm_log(client, tag or "the"):
                    # A fresh link for the upload: the log's frames are not to mix with its own.
                    try:
                        await client.disconnect()
                    except Exception:  # noqa: BLE001
                        pass
                    await asyncio.sleep(2)
                    client = await connect(address)
            if stuck >= stuck_limit:
                say(f"\n    {RED}{stuck_limit} goes in a row got no further than {pct(best)}%.{OFF}")
                raise e


async def states(client):
    r = await client.request(ImageStatesRead())
    if not success(r):
        raise RuntimeError(f"the arm did not list its images: {r}")
    return r.images


async def clear_second_slot(client, before, say_):
    """
    A try that stopped half way leaves part of an image in the second slot. The arm then refuses
    the next upload outright and the link drops at 0%, over and over — which is exactly what it
    did. Anything in there that is not a whole build waiting to be installed is cleared first.

    Erasing 390 KB of the arm's flash takes it tens of seconds, far past smpclient's own 2.5 s:
    on that timeout the library's cleanup itself fell over ("Lock is not acquired."). Hence the
    long wait here. If it will not clear, the upload is tried anyway: it can only fail the way it
    already fails.
    """
    stale = [s for s in before if not s.active and not (s.pending or s.permanent)]
    if (not stale and not ERASE_FIRST) or ImageErase is None:
        return
    what = stale[0].version if stale else "nothing in it, but its sectors are not blank"
    say_(f"    clearing the second slot ({what}; this takes up to a minute, and the link "
         f"will very likely drop — the arm goes on erasing anyway)")
    # Even when the link drops midway, the arm goes on erasing: running this again then finds the
    # slot clear. So a failure here is not the end of it — it is worth running twice.
    try:
        r = await client.request(ImageErase(), timeout_s=180)
    except Exception as e:  # noqa: BLE001 - the arm may drop the link; the caller sees it
        say_(f"    (it would not clear: {e}; sending anyway)")
        return
    if error(r):
        say_(f"    (it would not clear: {r}; sending anyway)")
    else:
        say_("    the second slot is clear")


def show_states(images, build=None):
    for s in images:
        flags = [f for f in ("active", "confirmed", "pending", "permanent") if getattr(s, f, False)]
        same = build and any(s.hash == b.hash for b in build)
        mark = f"  {GREEN}= this build{OFF}" if same else ""
        say(
            f"    image {s.image} slot {s.slot}  {s.version:<10} {s.hash.hex()[:16]}"
            f"  {DIM}{' '.join(flags)}{OFF}{mark}"
        )


# ── the commands ─────────────────────────────────────────────────────────────


async def cmd_list(args):
    arms = await scan(args.scan, args.arm)
    if not arms:
        say(f"{RED}no glasses found.{OFF} Take them out of the case, close to the computer,")
        say("and close the glyphOS app on the phone (an arm busy with the phone may not show up).")
        return 1
    for arm in sorted(arms):
        address, name, rssi = arms[arm]
        say(f"{BOLD}{name}{OFF}  {DIM}{address}, {rssi} dBm{OFF}")
        try:
            client = await connect(address)
            try:
                show_states(await states(client))
            finally:
                await client.disconnect()
        except Exception as e:  # noqa: BLE001 - say what went wrong, then the next arm
            say(f"    {RED}{why(e)}{OFF}")
    return 0


class Pace:
    """
    The speed of the go under way. It used to be the offset over the time since the first go —
    after a restart the offset is back near nothing while the clock has run on, and it read 0.2 KB/s
    when the link was in fact doing tens of kilobytes a second.
    """

    def __init__(self):
        self.base, self.t0 = 0, time.monotonic()

    def restart(self, base):
        self.base, self.t0 = base, time.monotonic()

    def rate(self, done):
        return max(0, done - self.base) / max(time.monotonic() - self.t0, 1e-3) / 1024


def bar(done, total, pace):
    w = 30
    k = int(w * done / total) if total else w
    rate = pace.rate(done)
    sys.stdout.write(f"\r    [{'█' * k}{'·' * (w - k)}] {100 * done // total:3d}%  {rate:5.1f} KB/s")
    sys.stdout.flush()


async def heartbeat(client):
    """Even's firmware drops a host silent on its command channel for 30 s: say something every 10 s."""
    ble = getattr(getattr(client, "_transport", None), "_client", None)
    while ble is not None:
        try:
            await ble.write_gatt_char(NUS_RX, EVEN_HEARTBEAT, response=False)
        except Exception:  # noqa: BLE001 - the upload notices a dropped link
            pass
        await asyncio.sleep(10)


def firmware_version_of(images, build):
    for s in images:
        if s.active:
            return s.version
    return "?"


async def came_back(arm, seconds=120):
    """After the restart: the arm advertising as glyphOS (the copy takes about half a minute)."""
    say(f"    {DIM}waiting for the arm to come back as glyphOS (up to {seconds} s)...{OFF}")
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        for d, adv in (await BleakScanner.discover(timeout=5, return_adv=True)).values():
            name = adv.local_name or d.name or ""
            if name.startswith("glyphOS ") and arm_of(name) in (arm, "?"):
                return name
    return None


async def first_contact(address, name, tries=8):
    """
    A link that holds long enough to ask the arm what it holds. It kept dropping right at the
    start, and one drop there used to end the whole run with a bare "disconnected".
    """
    last = None
    for attempt in range(1, tries + 1):
        client = None
        try:
            client = await connect(address)
            return client, await states(client)
        except Exception as e:  # noqa: BLE001 - try again: it is often the next one that holds
            last = e
            say(f"    {DIM}it went at the start ({e.__class__.__name__}), trying again ({attempt}/{tries}){OFF}")
            if client is not None:
                try:
                    await client.disconnect()
                except Exception:  # noqa: BLE001
                    pass
            await asyncio.sleep(3)
    raise last


async def flash_arm(address, name, build, args):
    say(f"{BOLD}{name}{OFF}")
    client, before = await first_contact(address, name)
    ble = getattr(getattr(client, "_transport", None), "_client", None)
    beat = asyncio.create_task(heartbeat(client)) if name.startswith("Even G1") else None
    try:
        # Its own log first, while the link holds: it keeps the last 6 KB, so it also tells why the
        # links of the tries before this one went. That is the evidence; everything else was guessing.
        if FRESH and name.startswith("glyphOS"):
            # A clean arm: restarted, and the image sent before anything else reaches it.
            say(f"    {DIM}restarting the arm first: a clean start, then the image at once{OFF}")
            try:
                await client.request(ResetWrite(), timeout_s=5)
            except Exception:  # noqa: BLE001 - it may go before it answers
                pass
            try:
                await client.disconnect()
            except Exception:  # noqa: BLE001
                pass
            await asyncio.sleep(7)
            client, before = await first_contact(address, name, tries=12)
            ble = getattr(getattr(client, "_transport", None), "_client", None)
        elif name.startswith("glyphOS") and await report_arm_log(client, name):
            try:
                await client.disconnect()
            except Exception:  # noqa: BLE001
                pass
            await asyncio.sleep(2)
            client, before = await first_contact(address, name)
            ble = getattr(getattr(client, "_transport", None), "_client", None)
        show_states(before, build)
        todo = [b for b in build if args.force or not any(s.hash == b.hash and s.active for s in before)]
        if not todo:
            say(f"    {GREEN}already running this build{OFF} (--force to flash it again)")
            return True
        for b in todo:
            if any(s.hash == b.hash and not s.active for s in before):
                say(f"    {b.name} is already in the second slot (an earlier try): not sent again")
            else:
                # One arm at a time: this is where a leftover in the second slot is cleared (and
                # where --erase clears it anyway).
                await clear_second_slot(client, before, say)
                say(f"    sending {b.name} (image {b.index}, {len(b.data) // 1024} KB)")
                t0 = time.monotonic()
                pace = Pace()
                client, _ = await upload_resuming(client, address, b, lambda done: bar(done, len(b.data), pace),
                                                  pace=pace, tag=name)
                ble = getattr(getattr(client, "_transport", None), "_client", None)
                say(f"  {time.monotonic() - t0:.0f} s")
            # Is it there, whole? The arm says what its slots hold.
            staged = await states(client)
            say("    the arm now holds:")
            show_states(staged, build)
            if not any(s.hash == b.hash and not s.active for s in staged):
                say(f"    {RED}the image is not in the arm's second slot: stopping here, nothing changed.{OFF}")
                return False
            r = await client.request(ImageStatesWrite(hash=b.hash, confirm=True))
            if error(r):
                say(f"    {RED}the arm refused to mark it: {r}{OFF}")
                return False
            marked = await states(client)
            if not any(s.hash == b.hash and (s.pending or s.permanent) for s in marked):
                say("    after marking:")
                show_states(marked, build)
                say(f"    {RED}the arm did not mark it for install: stopping here, nothing changed.{OFF}")
                return False
            say(f"    {GREEN}in the second slot and marked for install{OFF}")
        say("    restarting the arm: do not take it out of power now")
        try:
            await client.request(ResetWrite(), timeout_s=5)
        except Exception:  # noqa: BLE001 - the arm may go before it answers
            pass
        await asyncio.sleep(3)
        if ble is not None and ble.is_connected:
            # Even's firmware also restarts on its own text command.
            say(f"    {DIM}still connected: asking again, the way the Even app does{OFF}")
            try:
                await ble.write_gatt_char(NUS_RX, b"#r", response=False)
            except Exception:  # noqa: BLE001
                pass
    finally:
        if beat:
            beat.cancel()
        try:
            await client.disconnect()
        except Exception:  # noqa: BLE001 - the arm is restarting
            pass
    if args.no_wait:
        return True
    back = await came_back(arm_of(name))
    if back:
        say(f"    {GREEN}{back}: glyphOS is running, and its Bluetooth works{OFF}")
        return True
    # Not glyphOS: what is it running, and does it still hold the image?
    say(f"    {RED}the arm did not come back as glyphOS.{OFF} Looking at what it runs...")
    arms = await scan(10, arm_of(name))
    found = arms.get(arm_of(name))
    if not found:
        say("    it is not advertising. Give it a few minutes; if it does not show up, see README, Real glasses.")
        return False
    say(f"    it is back as {found[1]}:")
    try:
        c = await connect(found[0])
        try:
            show_states(await states(c), build)
        finally:
            await c.disconnect()
    except Exception as e:  # noqa: BLE001
        say(f"    {RED}{why(e)}{OFF}")
    say("    If its first slot is still the old image and the second is gone, its bootloader took the image")
    say("    and refused it; if the second still shows this build, marked, the arm did not restart.")
    return False


PROGRESS = {}
EXPECTED = set()  # the arms that will be sent the build (flash_together)
PACE = {}  # each arm's fraction sent and when it last moved: the arms kept in step


async def keep_pace(arm, expected):
    """
    Both arms at the same pace (the lenses show both, and one far ahead of the other on one lens and
    not on the other made no sense): an arm ahead of the other by more than 1% waits for it. Not
    for ever: an arm that has not moved for 10 s (or not started in 20 s) is not waited for.
    """
    t0 = time.monotonic()
    while True:
        mine = PACE[arm][0]
        others = [a for a in expected if a != arm]
        behind = False
        for a in others:
            if a not in PACE:
                behind = time.monotonic() - t0 < 20  # not started yet: wait for it a while
            else:
                f, moved = PACE[a]
                if f < 1 and mine - f > 0.01 and time.monotonic() - moved < 10:
                    behind = True
        if not behind:
            return
        await asyncio.sleep(0.03)


def bars():
    """One bar for the glasses, as their lenses show it: the slower arm's figure."""
    if not PROGRESS:
        return
    f = min(done / max(total, 1) for done, total in PROGRESS.values())
    k = int(20 * f)
    sys.stdout.write(f"\r    glasses [{'█' * k}{'·' * (20 - k)}] {int(100 * f):3d}%")
    sys.stdout.flush()


async def stage_arm(arm, address, name, build, args):
    """Sends the build to one arm and marks it for install, without restarting it: (client, ok, sent)."""
    client = await connect(address)
    before = await states(client)
    # Never the build it already runs, even with --force: the arm cannot mark its own running image
    # for install ("did not mark it"), and it only sat on "RESTARTING". To restart: ota.sh reset.
    todo = [b for b in build if not any(s.hash == b.hash and s.active for s in before)]
    if not todo:
        EXPECTED.discard(arm)  # nothing to send: the other arm does not wait for it
        return client, True, False
    for b in todo:
        # Already in the second slot (an earlier try that stopped half way: the other arm failed):
        # not sent again (the arm refuses it, "no free slot"), only marked.
        if any(s.hash == b.hash and not s.active for s in before):
            PROGRESS[arm] = (1, 1)
            EXPECTED.discard(arm)
            bars()
        else:
            other = [s for s in before if not s.active and (s.pending or s.permanent)]
            if other:
                say(f"\n    {RED}{arm}: another build waits in the second slot, marked for install "
                    f"({other[0].version}): scripts/ota.sh reset installs it, then flash again{OFF}")
                return client, False, False
            stale = [x for x in before if not x.active and not (x.pending or x.permanent)]
            if stale or ERASE_FIRST:
                say(f"    {RED}the second slot of the {name} needs clearing: that is done one arm at a time{OFF}")
                raise RuntimeError("the second slot needs clearing first")
            PROGRESS[arm] = (0, len(b.data))
            PACE[arm] = (0.0, time.monotonic())

            def step(done, _b=b):
                PROGRESS[arm] = (done, len(_b.data))
                PACE[arm] = (done / len(_b.data), time.monotonic())
                bars()

            client, _ = await upload_resuming(client, address, b, step, tag=name)
        staged = await states(client)
        if not any(s.hash == b.hash and not s.active for s in staged):
            say(f"\n    {RED}{arm}: the image is not in the second slot{OFF}")
            return client, False, True
        r = await client.request(ImageStatesWrite(hash=b.hash, confirm=True))
        marked = await states(client)
        if error(r) or not any(s.hash == b.hash and (s.pending or s.permanent) for s in marked):
            say(f"\n    {RED}{arm}: the arm did not mark it for install{OFF}")
            return client, False, True
    return client, True, True


async def flash_together(arms, order, build, args):
    """
    Both arms at once (glyphOS on both): the build goes to each at the same time, both lenses show
    the update together; only when both have it, marked, do both restart, together. If either
    fails, neither restarts: nothing changed.
    """
    say(f"{BOLD}both arms at once{OFF}: " + ", ".join(arms[a][1] for a in order))
    t0 = time.monotonic()
    EXPECTED.clear()
    EXPECTED.update(order)
    staged = await asyncio.gather(*(stage_arm(a, arms[a][0], arms[a][1], build, args) for a in order),
                                  return_exceptions=True)
    say(f"  {time.monotonic() - t0:.0f} s")
    clients = [x[0] for x in staged if not isinstance(x, BaseException)]
    failed = [a for a, x in zip(order, staged) if isinstance(x, BaseException) or not x[1]]
    for a, x in zip(order, staged):
        if isinstance(x, BaseException):
            say(f"    {RED}{a}: {why(x)}{OFF}")
    if failed:
        for c in clients:
            try:
                await c.disconnect()
            except Exception:  # noqa: BLE001
                pass
        say(f"{RED}stopped: {', '.join(failed)} did not take it; neither arm restarts now.{OFF}")
        say("The glasses keep running the build they have. Flash again: what each arm already received")
        say("is kept (not sent again); keep the glasses near the Mac until both restart.")
        return False
    if not any(x[2] for x in staged):
        say(f"    {GREEN}both already run this build{OFF} (to restart them: scripts/ota.sh reset)")
        for c in clients:
            await c.disconnect()
        return "nothing"
    say(f"    {GREEN}both have it, marked for install{OFF}: restarting both (do not take them out of power now)")
    # Both at the same moment (one after the other waited for the first's answer, up to 5 s: an
    # arm restarting goes before it answers).
    async def reset(c):
        try:
            await c.request(ResetWrite(), timeout_s=5)
        except Exception:  # noqa: BLE001 - the arm may go before it answers
            pass
    await asyncio.gather(*(reset(c) for c in clients))
    for c in clients:
        try:
            await c.disconnect()
        except Exception:  # noqa: BLE001
            pass
    if args.no_wait:
        return True
    ok = True
    for a in order:
        back = await came_back(a)
        if not back:
            say(f"    {RED}{a} did not come back as glyphOS: scripts/ota.sh list{OFF}")
            ok = False
            continue
        # Back, but did it restart? (a restart that did not reach it: the build still waiting in
        # its second slot, the lens on "RESTARTING"). Asked, and restarted again if so.
        for attempt in range(2):
            try:
                c = await connect(arms[a][0])
                now = await states(c)
                waiting = [b for b in build if not any(s.hash == b.hash and s.active for s in now)]
                if waiting and attempt == 0:
                    say(f"    {a}: the restart did not reach it, restarting it again")
                    try:
                        await c.request(ResetWrite(), timeout_s=5)
                    except Exception:  # noqa: BLE001
                        pass
                    await c.disconnect()
                    await came_back(a)
                    continue
                await c.disconnect()
                if waiting:
                    say(f"    {RED}{a} still runs the old build: scripts/ota.sh reset{OFF}")
                    ok = False
                else:
                    say(f"    {GREEN}{back}: glyphOS {firmware_version_of(now, build)} is running{OFF}")
                break
            except Exception as e:  # noqa: BLE001
                say(f"    {DIM}{a}: could not ask it ({why(e)}){OFF}")
                break
    return ok


async def cmd_flash(args):
    path = args.build or newest_build()
    if args.net_core:
        say(f"{RED}{NET_CORE_WARNING}{OFF}")
        if input("Flash the network core too? Type yes: ").strip() != "yes":
            return 1
    build = load_build(path, args.net_core)
    say(f"{BOLD}glyphOS {firmware_version(path)}{OFF}  {DIM}{os.path.relpath(path)}{OFF}")
    for b in build:
        say(f"    image {b.index}  {b.name}  {b.version}  {b.hash.hex()[:16]}")
    arms = await scan(args.scan, args.arm)
    if not arms:
        arms = await scan(args.scan * 2, args.arm)  # once more, longer: an arm busy with the phone
    order = [a for a in ("L", "R", "?") if a in arms]
    if not order:
        say(f"{RED}no glasses found.{OFF} The glasses run glyphOS: out of the case, near the Mac.")
        say("If the glyphOS app is open on the phone, close it (swipe it away) or turn the phone's")
        say("Bluetooth off for a moment, then try again: an arm busy with the phone may not show up.")
        return 1
    missing = [a for a in ("L", "R") if args.arm in ("both", a) and a not in arms]
    if missing:
        say(f"{DIM}not in range: {', '.join(missing)} (flash it later with --arm){OFF}")
    if any(arms[a][1].startswith("Even G1") for a in order) and not args.yes:
        say(f"{RED}This replaces Even's firmware on {', '.join(a for a in order if arms[a][1].startswith('Even G1'))}.{OFF}")
        say("There is no undo button: if glyphOS comes up, Even's firmware can be put back the same way")
        say("(scripts/ota.sh flash <Even's update zip>); if it does not, only SWD recovers the arm.")
        if input("Go on? Type yes: ").strip() != "yes":
            return 1
    if len(order) == 2 and all(arms[a][1].startswith("glyphOS") for a in order) and not args.one_by_one:
        ok = await flash_together(arms, order, build, args)
        if ok == "nothing":
            say(f"{GREEN}nothing to do.{OFF}")
            return 0
        if ok:
            say(f"{GREEN}done.{OFF} Both arms run the new build.")
        return 0 if ok else 1
    ok = True
    for arm in order:
        address, name, _ = arms[arm]
        try:
            ok = await flash_arm(address, name, build, args) and ok
        except Exception as e:  # noqa: BLE001
            say(f"\n    {RED}{why(e)}{OFF}")
            ok = False
        if not ok:
            # The first arm did not make it: the other one is left as it is.
            rest = [a for a in order[order.index(arm) + 1:]]
            if rest:
                say(f"{RED}stopped: {', '.join(rest)} not touched.{OFF}")
            break
    if ok:
        say(f"{GREEN}done.{OFF} The arms restart with the new build (the splash says its version).")
    return 0 if ok else 1


async def cmd_reset(args):
    arms = await scan(args.scan, args.arm)
    for arm in sorted(arms):
        address, name, _ = arms[arm]
        client = await connect(address)
        await client.request(ResetWrite())
        await client.disconnect()
        say(f"restarted {name}")
    return 0 if arms else 1


async def cmd_safe(args):
    """
    Walk an arm into safe mode: Bluetooth and updates, nothing else.

    The firmware counts starts that did not get anywhere (recovery.c): an arm that is restarted
    three times running, each time before it has been up a minute, comes up the fourth time with
    neither the display nor the server — just the radio. Nothing is drawn, nothing is said to the
    other arm, the microphone never starts, so there is nothing left to knock the update over.

    The counter lives through a restart but not through a power cut, and a single start that lasts
    a minute clears it. So the restarts have to land, one after another, and a reset that cannot
    connect must be tried again rather than shrugged off — doing this by hand in a shell loop got
    one restart out of three and left the arm exactly where it was.
    """
    want = args.arm if args.arm in ("L", "R") else None
    if not want:
        say(f"{RED}one arm at a time: --arm R or --arm L{OFF}")
        return 1
    say(f"{BOLD}Into safe mode, {want} arm{OFF}")
    say(f"{DIM}Three restarts in a row, each within the minute. Take the arms out of the case first:")
    say(f"a start from cold sets the count back to nothing.{OFF}")
    for n in range(1, 4):
        done = False
        for attempt in range(1, 13):  # a minute and a half of trying: the window is 60 s
            arms = await scan(max(4.0, args.scan / 2), want)
            if want not in arms:
                say(f"    {DIM}restart {n}/3: not found, looking again ({attempt}){OFF}")
                continue
            address, name, _ = arms[want]
            try:
                client = await connect(address)
                await client.request(ResetWrite())
                try:
                    await client.disconnect()
                except Exception:  # noqa: BLE001
                    pass
                say(f"    restart {n}/3: {name}")
                done = True
                break
            except Exception as e:  # noqa: BLE001 - it drops a lot in this state; keep at it
                say(f"    {DIM}restart {n}/3: {e.__class__.__name__}, again ({attempt}){OFF}")
                await asyncio.sleep(2)
        if not done:
            say(f"\n{RED}restart {n}/3 never landed: the count is not where it needs to be.{OFF}")
            say("Put both arms in the case for ten seconds, take them out, and run this again.")
            return 1
        await asyncio.sleep(7)  # let it come up, well inside the minute
    say(f"\n{GREEN}Three restarts in.{OFF} The fourth start should be safe mode: "
        f"{BOLD}the lens stays dark{OFF} — that is the sign, the display is never started.")
    say("Now:  scripts/ota.sh flash --arm " + want + " --one-by-one --scan 12")
    say(f"{DIM}Safe mode restarts itself after ten minutes with no update, so nothing is stuck.{OFF}")
    return 0


def main():
    p = argparse.ArgumentParser(prog="scripts/ota.sh", description="glyphOS over the air.")
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("list", "flash", "reset", "safe"):
        s = sub.add_parser(name)
        s.add_argument("--arm", choices=("L", "R", "both"), default="both")
        s.add_argument("--scan", type=float, default=6.0, help="seconds to look for the arms")
        if name == "flash":
            s.add_argument("build", nargs="?", help="a dfu_application.zip or app_update.bin (default: newest in out/)")
            s.add_argument("--force", action="store_true", help="flash even if the arm already runs it")
            s.add_argument("--net-core", action="store_true", help="the network core too (NOT on real glasses)")
            s.add_argument("--yes", action="store_true", help="do not ask before replacing Even's firmware")
            s.add_argument("--no-wait", action="store_true", help="do not wait for the arm to come back")
            s.add_argument("--one-by-one", action="store_true", help="one arm after the other (as for Even's firmware)")
            s.add_argument("--gentle", type=int, nargs="?", const=128, default=0, metavar="BYTES",
                           help="smaller writes (default 128 B): slower, for an arm that drops the link while taking an image")
            s.add_argument("--fresh", action="store_true",
                           help="restart the arm first and send at once (an arm that falls over mid-update)")
            s.add_argument("--goes", type=int, default=15, metavar="N",
                           help="how many goes in a row may get nowhere before giving up (15)")
            s.add_argument("--erase", action="store_true",
                           help="erase the second slot first, on its own: the upload then has no flash to erase as it goes")
    args = p.parse_args()
    global GENTLE, ERASE_FIRST, FRESH, GOES
    GENTLE = getattr(args, "gentle", 0) or 0
    FRESH = bool(getattr(args, "fresh", False))
    GOES = getattr(args, "goes", 15) or 15
    ERASE_FIRST = bool(getattr(args, "erase", False))
    run = {"list": cmd_list, "flash": cmd_flash, "reset": cmd_reset, "safe": cmd_safe}[args.cmd]
    try:
        sys.exit(asyncio.run(run(args)))
    except KeyboardInterrupt:
        sys.exit(130)


if __name__ == "__main__":
    main()
