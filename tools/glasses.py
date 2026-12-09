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
    scripts/glasses.sh brightness auto   # or 0..42 (21 is Even's default); kept across restarts
    scripts/glasses.sh status | stop     # the session (below): is it on, which arms; end it

One session: the first command connects to the glasses and leaves a session
running in the background (work/glasses.sock) that stays connected; every next
command, and the apps, go through it, with no new connection. It ends by itself
after 30 minutes with nothing to do, with `stop`, or when the glasses are
flashed (scripts/ota.sh stops it: the arms restart anyway).

Works out of the charging case. Close the Even app.
"""
import argparse
import asyncio
import contextvars
import io
import json
import os
import pathlib
import re
import socket
import struct
import sys
import time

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
            if self.inbox.qsize() > 256:  # a session runs for long: nobody asked for these
                self.inbox.get_nowait()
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
        while not self.inbox.empty():  # what came before (the apps' events): not the answer
            self.inbox.get_nowait()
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


async def find(seconds=8.0, connect_sides=lambda side: True):
    """The arms running glyphOS, by side: {'L': Arm, 'R': Arm} (only the sides asked for)."""
    arms = {}
    print(f"{DIM}looking for glyphOS ({seconds:.0f} s)...{OFF}", flush=True)
    for d, adv in (await BleakScanner.discover(timeout=seconds, return_adv=True)).values():
        name = adv.local_name or d.name or ""
        if name.startswith("glyphOS "):
            arm = Arm(name, d)
            if connect_sides(arm.side):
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
    await ask_user("Look straight ahead, as when you walk, and press Enter... ")
    if not (await step(0))[0]:
        sys.exit(f"{RED}the motion sensor did not answer{OFF}")
    await ask_user("Now look up where the dashboard should open, and press Enter... ")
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


async def cmd_brightness(arms, args):
    v = args.level.strip().lower()
    level = 255 if v == "auto" else max(0, min(42, int(v)))
    right = arms.get("R")
    if not right:
        sys.exit(f"{RED}the right arm sets the brightness for both: it is not in range{OFF}")
    await right.send(bytes([0x07, level]))
    await asyncio.sleep(0.5)
    print("brightness: " + ("automatic (the light sensor)" if level == 255 else f"level {level} of 42"))


async def cmd_bridge(arms, args):
    """In the session the bridge is always there; on its own (--no-session), it serves until Ctrl+C."""
    await serve_bridge(arms, args.port)
    print(f"{GREEN}bridge ready{OFF}: the runtime (cd runtime && npm start) connects to 127.0.0.1:{args.port}")
    await asyncio.get_running_loop().create_future()


BRIDGE = {"writer": None, "server": None}


def bridge_events(arms):
    """Glasses -> the runtime: the right arm speaks for the pair."""
    def to_host(arm, msg):
        w = BRIDGE["writer"]
        if msg[0] in (DIAG_REPLY, LOG_REPLY) or w is None or arm.side != "R":
            return
        w.write(struct.pack("<H", len(msg)) + msg)
    for arm in arms.values():
        arm.on_event = to_host


async def serve_bridge(arms, port):
    """The runtime (runtime/, npm start) connects here as it does to glyphsim: TCP, a u16 length then the message."""
    if BRIDGE["server"]:
        return
    bridge_events(arms)

    async def serve(reader, writer):
        if BRIDGE["writer"]:
            BRIDGE["writer"].close()
        BRIDGE["writer"] = writer
        log("runtime connected")
        try:
            while True:
                n = struct.unpack("<H", await reader.readexactly(2))[0]
                msg = await reader.readexactly(n)
                for arm in list(arms.values()):  # both arms get everything, as on glyphsim
                    if arm.client.is_connected:
                        await arm.send(msg)
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        log("runtime disconnected")
        if BRIDGE["writer"] is writer:
            BRIDGE["writer"] = None

    try:
        BRIDGE["server"] = await asyncio.start_server(serve, "127.0.0.1", port, family=socket.AF_INET)
    except OSError as e:
        print(f"{RED}port {port} is busy (glyphsim running?): {e}{OFF}")


# ── the session ────────────────────────────────────────────────────────────────

HERE = pathlib.Path(__file__).resolve().parent.parent
SOCK = HERE / "work" / "glasses.sock"
SESSION_LOG = HERE / "work" / "glasses-session.log"
IDLE_S = 30 * 60
ANSI = re.compile(r"\x1b\[[0-9;]*m")

# In the session, what a command prints goes to the client that asked for it.
_sink = contextvars.ContextVar("sink", default=None)


class _Out(io.TextIOBase):
    def __init__(self, fallback):
        self.fallback = fallback

    def write(self, text):
        sink = _sink.get()
        if sink is None:
            self.fallback.write(text)
            self.fallback.flush()
        else:
            sink(text)
        return len(text)

    def flush(self):
        pass


_ask = contextvars.ContextVar("ask", default=None)


async def ask_user(prompt):
    """A question for the person at the terminal (in the session: at the client's terminal)."""
    asker = _ask.get()
    if asker:
        return await asker(prompt)
    return await asyncio.get_running_loop().run_in_executor(None, input, prompt)


def log(text):
    print(f"{time.strftime('%H:%M:%S')}  {text}", flush=True)


class Session:
    def __init__(self, port):
        self.port = port
        self.arms = {}
        self.lock = asyncio.Lock()
        self.last = time.monotonic()
        self.stopping = asyncio.Event()

    async def ensure(self):
        """Both arms connected: the ones already are kept; missing or dropped ones are looked for."""
        if self.arms and all(a.client.is_connected for a in self.arms.values()) and len(self.arms) == 2:
            return
        for side, arm in list(self.arms.items()):
            if not arm.client.is_connected:
                del self.arms[side]
        try:
            found = await find(6.0 if self.arms else 8.0, connect_sides=lambda side: side not in self.arms)
        except SystemExit:
            if self.arms:
                return  # one arm is enough to go on with
            raise
        self.arms.update(found)
        bridge_events(self.arms)

    async def run(self, argv, out, asker):
        args = parse(argv)
        if args.cmd in ("status", "stop", "apps", "bridge"):
            if args.cmd == "status":
                state = ", ".join(f"{a.name} {'connected' if a.client.is_connected else 'dropped'}"
                                  for a in self.arms.values()) or "no arm yet"
                out(f"session on: {state}; runtime {'connected' if BRIDGE['writer'] else 'not connected'}\n")
                return 0
            if args.cmd == "stop":
                self.stopping.set()
                out("session ended\n")
                return 0
        async with self.lock:
            await self.ensure()
            if args.cmd in ("apps", "bridge"):
                await serve_bridge(self.arms, self.port)
                out(f"{GREEN}bridge ready{OFF} on 127.0.0.1:{self.port} ({', '.join(sorted(self.arms))})\n")
                return 0
            await COMMANDS[args.cmd](self.arms, args)
        return 0

    async def client(self, reader, writer):
        self.last = time.monotonic()

        def out(text):
            writer.write((json.dumps({"o": text}) + "\n").encode())

        answers = asyncio.Queue()

        async def asker(prompt):
            writer.write((json.dumps({"ask": prompt}) + "\n").encode())
            return await answers.get()

        code = 1
        try:
            req = json.loads(await reader.readline())
        except Exception:  # noqa: BLE001
            writer.close()
            return

        async def work():
            _sink.set(out)
            _ask.set(asker)
            try:
                return await self.run(req["argv"], out, asker)
            except SystemExit as e:
                if e.code not in (None, 0):
                    out(f"{e.code}\n" if isinstance(e.code, str) else "")
                return 0 if e.code in (None, 0) else 1
            except Exception as e:  # noqa: BLE001
                out(f"{RED}{e}{OFF}\n")
                return 1

        task = asyncio.ensure_future(work())

        async def listen():  # the answers, and the client leaving (Ctrl+C): the command stops
            while True:
                line = await reader.readline()
                if not line:
                    task.cancel()
                    return
                try:
                    answers.put_nowait(json.loads(line).get("answer", ""))
                except ValueError:
                    pass

        listener = asyncio.ensure_future(listen())
        try:
            code = await task
        except asyncio.CancelledError:
            code = 130
        listener.cancel()
        self.last = time.monotonic()
        try:
            writer.write((json.dumps({"exit": code}) + "\n").encode())
            await writer.drain()
            writer.close()
        except ConnectionError:
            pass

    async def serve(self):
        SOCK.parent.mkdir(exist_ok=True)
        if SOCK.exists():
            SOCK.unlink()
        server = await asyncio.start_unix_server(self.client, path=str(SOCK))
        log(f"session ready ({SOCK})")
        try:
            while not self.stopping.is_set():
                try:
                    await asyncio.wait_for(self.stopping.wait(), 30)
                except asyncio.TimeoutError:
                    pass
                if BRIDGE["writer"] is None and time.monotonic() - self.last > IDLE_S:
                    log("nothing to do for 30 minutes: ending")
                    break
        finally:
            server.close()
            if SOCK.exists():
                SOCK.unlink()
            for arm in self.arms.values():
                try:
                    await arm.client.disconnect()
                except Exception:  # noqa: BLE001
                    pass
            log("disconnected; session over")


async def session_main(port):
    sys.stdout = _Out(sys.stdout)
    await Session(port).serve()


# ── the client (what scripts/glasses.sh runs) ─────────────────────────────────

async def connect_session(start=True):
    try:
        return await asyncio.open_unix_connection(str(SOCK))
    except (FileNotFoundError, ConnectionRefusedError, OSError):
        if not start:
            return None
    SESSION_LOG.parent.mkdir(exist_ok=True)
    with open(SESSION_LOG, "a") as logf:
        import subprocess
        subprocess.Popen([sys.executable, __file__, "session"], stdout=logf, stderr=logf,
                         stdin=subprocess.DEVNULL, start_new_session=True, cwd=str(HERE))
    for _ in range(100):
        await asyncio.sleep(0.1)
        try:
            return await asyncio.open_unix_connection(str(SOCK))
        except (FileNotFoundError, ConnectionRefusedError, OSError):
            pass
    sys.exit(f"{RED}the session did not start{OFF}: see {SESSION_LOG}")


async def through_session(argv):
    """One command, done by the session (started if it is not running). Its exit code."""
    conn = await connect_session(start=argv[:1] != ["stop"] and argv[:1] != ["status"])
    if conn is None:
        print("no session running")
        return 0
    reader, writer = conn
    writer.write((json.dumps({"argv": argv}) + "\n").encode())
    await writer.drain()
    tty = sys.stdout.isatty()
    loop = asyncio.get_running_loop()
    while True:
        line = await reader.readline()
        if not line:
            return 1
        m = json.loads(line)
        if "o" in m:
            sys.stdout.write(m["o"] if tty else ANSI.sub("", m["o"]))
            sys.stdout.flush()
        elif "ask" in m:
            answer = await loop.run_in_executor(None, input, m["ask"])
            writer.write((json.dumps({"answer": answer}) + "\n").encode())
            await writer.drain()
        elif "exit" in m:
            return m["exit"]


async def run_apps(port):
    """The apps: the bridge in the session (stays connected), the runtime here. Ctrl+C stops only the runtime."""
    if await through_session(["apps", "--port", str(port)]):
        return 1
    runtime = HERE / "runtime"
    if not (runtime / "node_modules").exists():
        print(f"{DIM}installing the runtime (once)...{OFF}", flush=True)
        p = await asyncio.create_subprocess_exec("npm", "install", "--no-audit", "--no-fund", cwd=runtime)
        if await p.wait():
            sys.exit(f"{RED}npm install failed{OFF}")
    proc = await asyncio.create_subprocess_exec("npm", "start", "--silent", "--", "--sim", f"127.0.0.1:{port}",
                                                cwd=runtime)
    print(f"{GREEN}apps running{OFF}: hold the touch bar for the carousel. Ctrl+C stops the apps; "
          f"the glasses stay connected for the next command.", flush=True)
    try:
        return await proc.wait()
    finally:
        if proc.returncode is None:
            proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), 3)
            except asyncio.TimeoutError:
                proc.kill()


def parse(argv):
    p = argparse.ArgumentParser(prog="scripts/glasses.sh", description="glyphOS on real glasses.")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("info")
    lg = sub.add_parser("log")
    lg.add_argument("arm", nargs="?", choices=("L", "R"), default="R")
    lg.add_argument("--follow", "-f", action="store_true")
    for c in ("wake", "sleep", "tap", "double", "hold", "display", "off", "touch", "status", "stop", "session"):
        sub.add_parser(c)
    for c in ("bridge", "apps"):
        sub.add_parser(c).add_argument("--port", type=int, default=8342)
    hu = sub.add_parser("headup")
    hu.add_argument("what", nargs="?", choices=("set", "reset", "show"), default="set")
    bp = sub.add_parser("brightness")
    bp.add_argument("level", help="auto, or 0..42")
    return p.parse_args(argv)


COMMANDS = {"info": cmd_info, "log": cmd_log, "wake": cmd_wake, "sleep": cmd_wake, "tap": cmd_gesture,
            "double": cmd_gesture, "hold": cmd_gesture, "display": cmd_display, "off": cmd_off,
            "headup": cmd_headup, "touch": cmd_touch, "brightness": cmd_brightness}


async def main():
    argv = sys.argv[1:]
    alone = "--no-session" in argv  # the old way: connect, do it, disconnect
    argv = [a for a in argv if a != "--no-session"]
    args = parse(argv)
    if args.cmd == "session":
        return await session_main(8342)
    if not alone:
        if args.cmd == "apps":
            return await run_apps(args.port)
        code = await through_session(argv)
        if args.cmd == "off" and code == 0:
            await through_session(["stop"])  # the arms are off: nothing to stay connected to
        return code
    arms = await find()
    try:
        if args.cmd == "bridge":
            return await cmd_bridge(arms, args)
        await COMMANDS[args.cmd](arms, args)
    finally:
        for arm in arms.values():
            try:
                await arm.client.disconnect()
            except Exception:  # noqa: BLE001
                pass


if __name__ == "__main__":
    try:
        sys.exit(asyncio.run(main()) or 0)
    except KeyboardInterrupt:
        sys.exit(130)
