#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""
glyphOS on real glasses, from the computer, over Bluetooth (the glyphOS link,
shell/link_v2.h):

    scripts/glasses.sh info              # how each arm came up: panel, touch bar, IMU, screen...
    scripts/glasses.sh log R             # the right arm's log since it started
    scripts/glasses.sh wake | sleep      # the screen on / off, as if the head went up / down
    scripts/glasses.sh off               # everything off (ship mode) until the arms go in the case
    scripts/glasses.sh tap | double | hold
    scripts/glasses.sh display           # bring the panel up again, then info
    scripts/glasses.sh bridge            # the runtime's apps on the glasses (instead of glyphsim)
    scripts/glasses.sh apps              # the bridge and the runtime together: one command for the apps
    scripts/glasses.sh headup            # set when the head counts as up (or on the glasses: carousel, Head-up)
    scripts/glasses.sh headup reset      # back to the default angle
    scripts/glasses.sh touch             # the touch bar's controller, live: touch it and watch

Works out of the charging case. Close the Even app.
"""
import argparse
import asyncio
import socket
import struct
import sys

import cbor2
from bleak import BleakClient, BleakScanner

NUS_RX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e"  # host -> glasses
NUS_TX = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"  # glasses -> host
MAGIC, EVENT = 0xA7, 0xA8
DIAG, WAKE, GESTURE, LOG, DISPLAY = 0x10, 0x11, 0x12, 0x13, 0x14
POWER_OFF, HEADUP, TOUCH = 0x30, 0x31, 0x32  # not 0x15..0x1C: the draw protocol's
DIAG_REPLY, LOG_REPLY, HEADUP_REPLY, TOUCH_REPLY = 0x90, 0x91, 0x92, 0x93
GESTURES = {"tap": 1, "double": 2, "hold": 3}
SMP_CHAR = "da2e7828-fbce-4e01-ae9e-261174997c48"  # MCUmgr's SMP: updates, and glyphOS's diagnostics
WINDOW = 6       # messages on their way to an arm at once (its queue holds 48)
SMP_GROUP = 64                                     # firmware/src/smp_diag.c

GREEN, DIM, RED, BOLD, OFF = "\033[32m", "\033[2m", "\033[31m", "\033[1m", "\033[0m"
if not sys.stdout.isatty():
    GREEN = DIM = RED = BOLD = OFF = ""


class Arm:
    """One arm: its link, its answers."""

    def __init__(self, name, device):
        self.name, self.device = name, device
        self.side = name.split()[1][:1]
        self.client = BleakClient(device)
        self.seq = 0
        self.inbox = asyncio.Queue()
        self.on_event = None  # bridge: every glasses -> host message
        self.smp_buf = b""
        self.smp_seq = 0
        self.smp_inbox = asyncio.Queue()
        # Flow control: at most WINDOW messages on their way; each is answered
        # ([0xA7][seq][status]) once the arm has it. Without it a burst (an app
        # opening) overruns the arm's queue and pieces of the app go missing.
        self.window = asyncio.Semaphore(WINDOW)
        self.in_flight = 0
        self.sent = self.refused = 0

    async def connect(self):
        await self.client.connect(timeout=20)
        await self.client.start_notify(SMP_CHAR, self._smp_notified)
        await self.client.start_notify(NUS_TX, self._notified)

    def _smp_notified(self, _char, data: bytearray):
        self.smp_buf += bytes(data)
        while len(self.smp_buf) >= 8:
            n = struct.unpack(">H", self.smp_buf[2:4])[0]
            if len(self.smp_buf) < 8 + n:
                break
            self.smp_inbox.put_nowait(self.smp_buf[:8 + n])
            self.smp_buf = self.smp_buf[8 + n:]

    async def smp(self, command: int, body: dict, timeout=6.0) -> dict:
        """One SMP read request to glyphOS's group; the answer's CBOR map."""
        payload = cbor2.dumps(body)
        self.smp_seq = (self.smp_seq + 1) & 255
        packet = struct.pack(">BBHHBB", 0, 0, len(payload), SMP_GROUP, self.smp_seq, command) + payload
        char = self.client.services.get_characteristic(SMP_CHAR)
        room = max(20, getattr(char, "max_write_without_response_size", 0) or 20)
        for at in range(0, len(packet), room):
            await self.client.write_gatt_char(SMP_CHAR, packet[at:at + room], response=False)
        while True:
            try:
                rsp = await asyncio.wait_for(self.smp_inbox.get(), timeout)
            except asyncio.TimeoutError:
                raise TimeoutError(f"no answer over SMP from the {self.name}") from None
            if rsp[6] == self.smp_seq:
                out = cbor2.loads(rsp[8:]) if len(rsp) > 8 else {}
                if "rc" in out and out["rc"]:
                    raise RuntimeError(f"{self.name}: SMP error {out['rc']} (firmware older than 0.6.3?)")
                return out

    def _notified(self, _char, data: bytearray):
        if data and data[0] == EVENT and len(data) > 1:
            msg = bytes(data[1:])
            if self.on_event:
                self.on_event(self, msg)
            self.inbox.put_nowait(msg)
        elif data and data[0] == MAGIC and len(data) >= 3:
            if self.in_flight > 0:
                self.in_flight -= 1
                self.window.release()
            if data[2]:
                self.refused += 1
                why = {1: "refused", 2: "too long", 3: "out of order"}.get(data[2], f"status {data[2]}")
                print(f"{RED}[{self.side}] a message was {why}{OFF}", flush=True)

    async def send(self, msg: bytes):
        """One link v2 message, cut into writes: [0xA7][seq][flags][piece]."""
        try:
            await asyncio.wait_for(self.window.acquire(), 2.0)
            self.in_flight += 1
        except asyncio.TimeoutError:
            # Answers lost (or an old firmware): start over rather than stall.
            print(f"{DIM}[{self.side}] no answers for 2 s, going on{OFF}", flush=True)
            self.window = asyncio.Semaphore(WINDOW - 1)
            self.in_flight = 1
        self.sent += 1
        char = self.client.services.get_characteristic(NUS_RX)
        room = max(20, (getattr(char, "max_write_without_response_size", 0) or 20)) - 3
        at = 0
        while True:
            piece = msg[at:at + room]
            flags = (1 if at == 0 else 0) | (2 if at + room >= len(msg) else 0)
            await self.client.write_gatt_char(NUS_RX, bytes([MAGIC, self.seq, flags]) + piece, response=False)
            self.seq = (self.seq + 1) & 255
            at += room
            if at >= len(msg):
                break

    async def ask(self, msg: bytes, want: int, timeout=5.0):
        await self.send(msg)
        end = asyncio.get_running_loop().time() + timeout
        while True:
            left = end - asyncio.get_running_loop().time()
            if left <= 0:
                raise TimeoutError(f"[{self.side}] no answer")
            try:
                m = await asyncio.wait_for(self.inbox.get(), left)
            except asyncio.TimeoutError:
                raise TimeoutError(f"no answer from the {self.name}") from None
            if m[0] == want:
                return m


async def find(seconds=8.0):
    """The arms running glyphOS, by side: {'L': Arm, 'R': Arm}."""
    arms = {}
    print(f"{DIM}looking for glyphOS ({seconds:.0f} s)...{OFF}", flush=True)
    for d, adv in (await BleakScanner.discover(timeout=seconds, return_adv=True)).values():
        name = adv.local_name or d.name or ""
        if name.startswith("glyphOS "):
            arm = Arm(name, d)
            arms.setdefault(arm.side, arm)
    if not arms:
        sys.exit(f"{RED}no glasses running glyphOS found{OFF} (out of the case is fine; close the Even app)")
    for arm in arms.values():
        await arm.connect()
        print(f"{DIM}connected to {arm.name}{OFF}", flush=True)
    return arms


def err(code, what=""):
    return f"{GREEN}ok{OFF}" if code == 0 else f"{RED}error {code}{OFF}{what}"


def show_diag(m: bytes):
    right, derr = m[1], struct.unpack("b", m[2:3])[0]
    panel = struct.unpack("<H", m[3:5])[0]
    terr, ierr, tilt = struct.unpack("bbb", m[5:8])
    head, on, tab, page = m[8], m[9], m[10], m[11]
    up, frames = struct.unpack("<II", m[12:20])
    touches, gestures, heap = struct.unpack("<HHH", m[20:26])
    batt = m[26]
    msgs = struct.unpack("<H", m[27:29])[0]
    import re
    chip = None
    if len(m) >= 36 and re.match(rb"\d+\.\d+", m[35:]):  # 0.6.4 and later: full tilt, touch chip ID
        t16, chip = struct.unpack("<hI", m[29:35])
        tilt = 127 if t16 == -32768 else t16
        ver = m[35:].decode("ascii", "replace")
    else:
        ver = m[29:].decode("ascii", "replace")
    print(f"{BOLD}{'right' if right else 'left'} arm{OFF}  glyphOS {ver}, up {up // 60} min {up % 60} s")
    print(f"    panel      {err(derr)}  ID 0x{panel:04x} {DIM}(expected 0x4010){OFF}")
    print(f"    touch bar  {err(terr)}  {touches} touches, {gestures} gestures"
          + (f"  {DIM}chip 0x{chip:08x}{OFF}" if chip else ""))
    if right:
        print(f"    IMU        {err(ierr)}  tilt {'-' if tilt == 127 else f'{tilt} deg'}, head {'up' if head else 'down'} "
              f"{DIM}(degrees; % of the angle once calibrated){OFF}")
    print(f"    screen     {'on' if on else 'off'}, {'Home page ' + str(page) if tab == 0 else 'app ' + str(tab)}, {frames} frames drawn")
    print(f"    battery    {'-' if batt == 255 else str(batt) + '%'}, free heap {heap} KB, link messages {msgs}")


async def version(arms):
    """The right arm's firmware version, from its answer to a hello (every glyphOS answers that)."""
    right = arms.get("R")
    if not right:
        return None
    try:
        m = await right.ask(bytes([0x01, 1]), 0x81, timeout=4)
        return m[7:].decode("ascii", "replace")
    except TimeoutError:
        return None


async def cmd_info(arms, _args):
    # Over SMP, the channel updates use: it works whenever updating works.
    for side in sorted(arms):
        try:
            show_diag((await arms[side].smp(0, {}))["d"])
        except Exception as e:  # noqa: BLE001
            print(f"{RED}[{side}] {e}{OFF}")
    # And the glyphOS link (what the apps use): does the right arm answer a hello?
    v = await version(arms)
    if v:
        print(f"link       {GREEN}ok{OFF}  the right arm answers (glyphOS {v})")
    elif "R" in arms:
        print(f"link       {RED}no answer{OFF} from the right arm over the glyphOS link")


async def cmd_log(arms, args):
    arm = arms.get(args.arm) or next(iter(arms.values()))
    at = 0
    while True:
        r = await arm.smp(1, {"from": at})
        start, total, text = r["at"], r["total"], bytes(r["t"])
        if start > at:
            print(f"{DIM}... ({start - at} bytes no longer kept){OFF}")
        sys.stdout.write(text.decode("ascii", "replace"))
        at = start + len(text)
        if at >= total or not text:
            if not args.follow:
                break
            await asyncio.sleep(1)
    print()


async def cmd_wake(arms, args):
    target = arms.get("R") or next(iter(arms.values()))  # the right arm decides for both
    await target.send(bytes([WAKE, 1 if args.cmd == "wake" else 0]))
    print(f"screen {'on' if args.cmd == 'wake' else 'off'} (asked the {target.name})")


async def cmd_gesture(arms, args):
    target = arms.get("R") or next(iter(arms.values()))
    await target.send(bytes([GESTURE, GESTURES[args.cmd]]))
    print(f"{args.cmd} (on the {target.name})")


async def cmd_display(arms, _args):
    for side in sorted(arms):
        show_diag(await arms[side].ask(bytes([DISPLAY]), DIAG_REPLY, timeout=10))


async def cmd_off(arms, _args):
    for side in sorted(arms):
        try:
            await arms[side].send(bytes([POWER_OFF]) + b"OFF")
            print(f"[{side}] off: it comes back when it goes in the case")
        except Exception as e:  # noqa: BLE001
            print(f"{RED}[{side}] {e}{OFF}")
    await asyncio.sleep(1.5)
    print(f"{DIM}If an arm still shows up in Bluetooth, it was charging: take it out of the case and run this again.{OFF}")


async def cmd_headup(arms, args):
    right = arms.get("R")
    if not right:
        sys.exit(f"{RED}the right arm (it has the motion sensor) is not in range{OFF}")

    async def step(n):
        m = await right.ask(bytes([HEADUP, n]), HEADUP_REPLY)
        ok, calibrated, span, now = m[1], m[2], struct.unpack("<H", m[3:5])[0], struct.unpack("<h", m[5:7])[0]
        return ok, calibrated, span, now

    if args.what == "reset":
        await step(2)
        print("head-up: back to the default angle")
        return
    if args.what == "show":
        ok, cal, span, now = await step(3)
        print(f"head-up: {'calibrated, ' + str(span) + ' degrees from looking ahead' if cal else 'the default angle'}")
        return
    print("Put the glasses on.")
    loop = asyncio.get_running_loop()
    await loop.run_in_executor(None, input, "Look straight ahead, as when you walk, and press Enter... ")
    if not (await step(0))[0]:
        sys.exit(f"{RED}the motion sensor did not answer{OFF}")
    await loop.run_in_executor(None, input, "Now look up where the dashboard should open, and press Enter... ")
    ok, cal, span, _ = await step(1)
    if not ok:
        sys.exit(f"{RED}the two positions are too close: look further up and try again{OFF}")
    print(f"{GREEN}saved{OFF}: the dashboard opens {span} degrees up from looking ahead (80% of it already counts)")


async def cmd_touch(arms, args):
    print(f"{DIM}touch the bars now; Ctrl+C to stop{OFF}")
    mode_name = {0x01000000: "active", 0x03000000: "sleep", 0: "deep sleep"}
    try:
        while True:
            line = []
            for side in sorted(arms):
                try:
                    m = await arms[side].ask(bytes([TOUCH]), TOUCH_REPLY, timeout=2)
                except TimeoutError:
                    line.append(f"[{side}] no answer")
                    continue
                present, irq = m[1], m[2]
                mode, signal, fw = struct.unpack("<IiI", m[3:15])
                events = struct.unpack("<H", m[15:17])[0]
                if not present:
                    line.append(f"[{side}] {RED}no controller{OFF}")
                    continue
                line.append(f"[{side}] {mode_name.get(mode, hex(mode)):>10}  signal {signal:>7}  "
                            f"line {'LOW' if irq else 'high'}  events {events}  {DIM}fw {fw:08x}{OFF}")
            print("   ".join(line), flush=True)
            await asyncio.sleep(0.3)
    except (KeyboardInterrupt, asyncio.CancelledError):
        pass


async def cmd_apps(arms, args):
    """The bridge, and the runtime started next to it: the apps on the glasses with one command."""
    import os
    import pathlib
    runtime = pathlib.Path(__file__).resolve().parent.parent / "runtime"
    bridge = asyncio.ensure_future(cmd_bridge(arms, args))
    await asyncio.sleep(0.5)
    if bridge.done():
        return await bridge
    if not (runtime / "node_modules").exists():
        print(f"{DIM}installing the runtime (once)...{OFF}", flush=True)
        p = await asyncio.create_subprocess_exec("npm", "install", "--no-audit", "--no-fund", cwd=runtime)
        if await p.wait():
            sys.exit(f"{RED}npm install failed{OFF}")
    env = dict(os.environ)
    proc = await asyncio.create_subprocess_exec("npm", "start", "--silent", "--", "--sim", f"127.0.0.1:{args.port}",
                                                cwd=runtime, env=env)
    print(f"{GREEN}apps running{OFF}: hold the touch bar for the carousel. Ctrl+C stops everything.", flush=True)
    try:
        done, _ = await asyncio.wait({bridge, asyncio.ensure_future(proc.wait())}, return_when=asyncio.FIRST_COMPLETED)
        if proc.returncode is not None:
            print(f"{RED}the runtime stopped ({proc.returncode}){OFF}")
    finally:
        if proc.returncode is None:
            proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), 3)
            except asyncio.TimeoutError:
                proc.kill()
        bridge.cancel()


async def cmd_bridge(arms, args):
    """The runtime (runtime/, npm start) connects here as it does to glyphsim: TCP, a u16 length then the message."""
    loop = asyncio.get_running_loop()
    host = {"writer": None}

    def to_host(arm, msg):
        if msg[0] in (DIAG_REPLY, LOG_REPLY) or host["writer"] is None or arm.side != "R":
            return  # the right arm speaks for the pair
        host["writer"].write(struct.pack("<H", len(msg)) + msg)

    for arm in arms.values():
        arm.on_event = to_host

    async def serve(reader, writer):
        if host["writer"]:
            host["writer"].close()
        host["writer"] = writer
        print("runtime connected", flush=True)
        try:
            while True:
                n = struct.unpack("<H", await reader.readexactly(2))[0]
                msg = await reader.readexactly(n)
                for arm in arms.values():  # both arms get everything, as on glyphsim
                    await arm.send(msg)
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        print("runtime disconnected", flush=True)
        if host["writer"] is writer:
            host["writer"] = None

    server = await asyncio.start_server(serve, "127.0.0.1", args.port, family=socket.AF_INET)
    print(f"{GREEN}bridge ready{OFF}: start the runtime (cd runtime && npm start); it connects to 127.0.0.1:{args.port}")
    print(f"{DIM}(glyphsim uses the same port: do not run both){OFF}", flush=True)
    async with server:
        await loop.create_future()


async def main():
    p = argparse.ArgumentParser(prog="scripts/glasses.sh", description="glyphOS on real glasses.")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("info")
    lg = sub.add_parser("log")
    lg.add_argument("arm", nargs="?", choices=("L", "R"), default="R")
    lg.add_argument("--follow", "-f", action="store_true")
    for c in ("wake", "sleep", "tap", "double", "hold", "display", "off"):
        sub.add_parser(c)
    br = sub.add_parser("bridge")
    br.add_argument("--port", type=int, default=8342)
    ap = sub.add_parser("apps")
    ap.add_argument("--port", type=int, default=8342)
    hu = sub.add_parser("headup")
    hu.add_argument("what", nargs="?", choices=("set", "reset", "show"), default="set")
    sub.add_parser("touch")
    args = p.parse_args()
    arms = await find()
    run = {"info": cmd_info, "log": cmd_log, "wake": cmd_wake, "sleep": cmd_wake, "tap": cmd_gesture,
           "double": cmd_gesture, "hold": cmd_gesture, "display": cmd_display, "off": cmd_off, "bridge": cmd_bridge,
           "apps": cmd_apps, "headup": cmd_headup, "touch": cmd_touch}[args.cmd]
    try:
        await run(arms, args)
    finally:
        for arm in arms.values():
            try:
                await arm.client.disconnect()
            except Exception:  # noqa: BLE001
                pass


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
