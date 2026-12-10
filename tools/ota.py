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
import sys
import time
import zipfile

from bleak import BleakScanner
from smpclient import SMPClient
from smpclient.generics import error, success
from smpclient.mcuboot import IMAGE_TLV, ImageInfo
from smpclient.requests.image_management import ImageStatesRead, ImageStatesWrite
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
    zips = sorted(glob.glob(os.path.join(HERE, "out", "*.zip")), key=os.path.getmtime)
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


async def connect(address):
    client = SMPClient(SMPBLETransport(), address)
    await client.connect(15)
    return client


async def states(client):
    r = await client.request(ImageStatesRead())
    if not success(r):
        raise RuntimeError(f"the arm did not list its images: {r}")
    return r.images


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


def bar(done, total, t0):
    w = 30
    k = int(w * done / total) if total else w
    rate = done / max(time.monotonic() - t0, 1e-3) / 1024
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


async def flash_arm(address, name, build, args):
    say(f"{BOLD}{name}{OFF}")
    client = await connect(address)
    ble = getattr(getattr(client, "_transport", None), "_client", None)
    beat = asyncio.create_task(heartbeat(client)) if name.startswith("Even G1") else None
    try:
        before = await states(client)
        show_states(before, build)
        todo = [b for b in build if args.force or not any(s.hash == b.hash and s.active for s in before)]
        if not todo:
            say(f"    {GREEN}already running this build{OFF} (--force to flash it again)")
            return True
        for b in todo:
            say(f"    sending {b.name} (image {b.index}, {len(b.data) // 1024} KB)")
            t0 = time.monotonic()
            async for done in client.upload(b.data, slot=b.index, first_timeout_s=60):
                bar(done, len(b.data), t0)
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


def bars():
    parts = []
    for arm in sorted(PROGRESS):
        done, total = PROGRESS[arm]
        k = int(20 * done / total) if total else 20
        parts.append(f"{arm} [{'█' * k}{'·' * (20 - k)}] {100 * done // max(total, 1):3d}%")
    sys.stdout.write("\r    " + "   ".join(parts))
    sys.stdout.flush()


async def stage_arm(arm, address, name, build, args):
    """Sends the build to one arm and marks it for install, without restarting it: (client, ok, sent)."""
    client = await connect(address)
    before = await states(client)
    todo = [b for b in build if args.force or not any(s.hash == b.hash and s.active for s in before)]
    if not todo:
        return client, True, False
    for b in todo:
        PROGRESS[arm] = (0, len(b.data))
        async for done in client.upload(b.data, slot=b.index, first_timeout_s=60):
            PROGRESS[arm] = (done, len(b.data))
            bars()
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
        say(f"{RED}stopped: {', '.join(failed)} did not take it; neither arm restarts, nothing changed.{OFF}")
        return False
    if not any(x[2] for x in staged):
        say(f"    {GREEN}both already run this build{OFF} (--force to flash it again)")
        for c in clients:
            await c.disconnect()
        return True
    say(f"    {GREEN}both have it, marked for install{OFF}: restarting both (do not take them out of power now)")
    for c in clients:
        try:
            await c.request(ResetWrite(), timeout_s=5)
        except Exception:  # noqa: BLE001 - the arm may go before it answers
            pass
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
        if back:
            say(f"    {GREEN}{back}: glyphOS is running{OFF}")
        else:
            say(f"    {RED}{a} did not come back as glyphOS: scripts/ota.sh list{OFF}")
            ok = False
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
        if ok:
            say(f"{GREEN}done.{OFF} Both arms restart with the new build (the splash says its version).")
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


def main():
    p = argparse.ArgumentParser(prog="scripts/ota.sh", description="glyphOS over the air.")
    sub = p.add_subparsers(dest="cmd", required=True)
    for name in ("list", "flash", "reset"):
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
    args = p.parse_args()
    run = {"list": cmd_list, "flash": cmd_flash, "reset": cmd_reset}[args.cmd]
    try:
        sys.exit(asyncio.run(run(args)))
    except KeyboardInterrupt:
        sys.exit(130)


if __name__ == "__main__":
    main()
