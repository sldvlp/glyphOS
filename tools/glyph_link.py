#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""
glyphOS link from Python: build display lists, cut the draw-protocol messages
into Bluetooth writes (port/g1/link.h), and print them as hex.

    python3 tools/glyph_link.py demo          # packets for the simulator's phone console
    python3 tools/glyph_link.py demo --mtu 64

Paste each line, in order, into the box under a lens's phone console in the
Renode simulator (g1_sim_web.py --phone), with the shell open (head-up): the
lens shows the list until the next tap. Each write is answered with
A7 <seq> 00 when it was applied.

Everything here is the same bytes as Glyph CFW (src/cfw) and the C core
(core/gx_build.c): use it from your own scripts to draw on glyphOS.
"""
import argparse
import struct

# ── expressions (core/gx_expr.h) ─────────────────────────────────────────────
PUSH_I32, PUSH_F32 = 1, 2
FADD, FMUL = 32, 34
I2F, F2I, TIME = 48, 49, 50
LERP = 64
CURVES = {"smoothstep": 65, "inQuad": 66, "outQuad": 67, "inOutQuad": 68,
          "inCubic": 69, "outCubic": 70, "inOutCubic": 71}


def ext(v, signed=True):
    """An extended integer: 1 to 5 bytes."""
    v = int(v)
    def fits(bits):
        return -(1 << (bits - 1)) <= v < (1 << (bits - 1)) if signed else 0 <= v < (1 << bits)
    def raw(bits):
        return v + (1 << bits) if signed and v < 0 else v
    if fits(7):
        return bytes([raw(7)])
    if fits(14):
        r = raw(14); return bytes([0x80 | (r >> 8), r & 255])
    if fits(21):
        r = raw(21); return bytes([0xC0 | (r >> 16), (r >> 8) & 255, r & 255])
    if fits(28):
        r = raw(28); return bytes([0xE0 | (r >> 24), (r >> 16) & 255, (r >> 8) & 255, r & 255])
    r = v & 0xFFFFFFFF
    return bytes([0xF0, r >> 24, (r >> 16) & 255, (r >> 8) & 255, r & 255])


def f32(x):
    return bytes([PUSH_F32]) + struct.pack("<f", x)


def anim(frm, to, ms, delay=0, curve="outCubic"):
    """from + (to - from) * curve(progress), to the nearest pixel: Glyph's Tween (gx_anim)."""
    span = max(1, int(ms))
    code = f32(frm) + f32(to) + bytes([PUSH_I32]) + ext(delay + span) + bytes([TIME, I2F])
    if delay:
        code += f32(delay) + bytes([33])  # FSUB
    code += f32(1.0 / span) + bytes([FMUL])
    if curve == "linear":
        code += f32(0.0) + bytes([38]) + f32(1.0) + bytes([37])  # max 0, min 1
    else:
        code += bytes([CURVES[curve]])
    code += bytes([LERP]) + f32(0.5) + bytes([FADD, F2I])
    return code


def coord(c):
    """A coordinate: a number, or an expression (bytes)."""
    if isinstance(c, (bytes, bytearray)):
        return bytes([0xFF]) + ext(len(c), signed=False) + bytes(c)
    return ext(round(c))


# ── display lists (core/gx_list.h) ───────────────────────────────────────────
class List:
    def __init__(self):
        self.calls = []

    def _call(self, op, body, clip=None):
        flags = 0
        head = b""
        if clip:
            moving = any(isinstance(v, (bytes, bytearray)) for v in clip)
            flags |= 8 if moving else 4
            head = b"".join(coord(v) for v in clip) if moving else struct.pack("<hhHH", *clip)
        self.calls.append(bytes([op, flags]) + head + body)
        return self

    def clear(self, level, clip=None):
        return self._call(9, bytes([level]), clip)

    def fill(self, x, y, w, h, level):
        return self.clear(level, clip=(x, y, w, h))

    def round_rect(self, x, y, w, h, fill=0, border=None, radius=0, clip=None):
        body = coord(x) + coord(y) + struct.pack("<HHH", w, h, radius) + bytes([fill, 16 if border is None else border])
        return self._call(8, body, clip)

    def line(self, x0, y0, x1, y1, level, clip=None):
        return self._call(10, coord(x0) + coord(y0) + coord(x1) + coord(y1) + bytes([level]), clip)

    def resource(self):
        out = bytes([2]) + struct.pack("<H", len(self.calls))
        for c in self.calls:
            out += struct.pack("<H", len(c)) + c
        return out


# ── messages and writes ──────────────────────────────────────────────────────
def upload(rid, data, offset=0, size=None):
    size = len(data) - offset if size is None else size
    return bytes([21]) + struct.pack("<HHIHH", 1, rid, len(data), offset, size) + data[offset:offset + size]


def set_root(rid):
    return bytes([27]) + struct.pack("<H", rid)


PRESENT = bytes([28])


class Link:
    """Cuts messages into writes: [A7][seq][flags][piece]."""

    def __init__(self, mtu=251):
        self.room = mtu - 3 - 3
        self.seq = 0

    def writes(self, msg):
        out = []
        for off in range(0, max(1, len(msg)), self.room):
            piece = msg[off:off + self.room]
            flags = (1 if off == 0 else 0) | (2 if off + self.room >= len(msg) else 0)
            out.append(bytes([0xA7, self.seq & 255, flags]) + piece)
            self.seq += 1
        return out


def demo(mtu):
    """A card slides in, a line draws itself under it, a dot swings along it."""
    W = 640
    d = List()
    d.clear(0)
    d.round_rect(anim(-560, 60, 600), 40, 520, 96, fill=2, border=15, radius=20)
    d.line(320, 150, anim(320, 80, 500, 300), 150, 6)
    d.line(320, 150, anim(320, W - 80, 500, 300), 150, 6)
    d.round_rect(anim(80, W - 96, 1400, 800, "inOutCubic"), 145, 16, 10, fill=15, radius=5)
    link = Link(mtu)
    lst = d.resource()
    msgs = [("upload the list", upload(40, lst)), ("make it the root", set_root(40)), ("present", PRESENT)]
    for name, m in msgs:
        for w in link.writes(m):
            print(" ".join(f"{b:02x}" for b in w) + f" - {name}")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("what", choices=["demo"])
    ap.add_argument("--mtu", type=int, default=251)
    a = ap.parse_args()
    demo(a.mtu)


if __name__ == "__main__":
    main()
