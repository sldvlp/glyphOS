#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""
Raw frames from tools/preview -> an animated GIF (or a contact sheet), tinted
like the G1's green micro-LED.

    python3 tools/film.py out.raw splash.gif [--every 2] [--sheet sheet.png]
"""
import argparse
from PIL import Image

W, H = 640, 200
GREEN = (60, 255, 110)


def palette():
    pal = []
    for i in range(256):
        v = min(i, 15) / 15
        pal += [int(c * v) for c in GREEN]
    return pal


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("raw")
    ap.add_argument("gif")
    ap.add_argument("--every", type=int, default=2, help="keep one frame in N (17 ms each)")
    ap.add_argument("--sheet")
    a = ap.parse_args()
    data = open(a.raw, "rb").read()
    n = len(data) // (W * H)
    frames = []
    for i in range(0, n, a.every):
        im = Image.frombytes("P", (W, H), data[i * W * H:(i + 1) * W * H])
        im.putpalette(palette())
        frames.append(im)
    frames[0].save(a.gif, save_all=True, append_images=frames[1:], duration=17 * a.every, loop=0, optimize=False)
    print(f"{a.gif}: {len(frames)} frames, {17 * a.every} ms each")
    if a.sheet:
        picks = [int(t / 17) for t in (250, 500, 800, 1300, 1900, 2500)]
        sheet = Image.new("RGB", (W, H * len(picks) + 4 * (len(picks) - 1)), (25, 25, 25))
        for k, i in enumerate(picks):
            im = Image.frombytes("P", (W, H), data[i * W * H:(i + 1) * W * H])
            im.putpalette(palette())
            sheet.paste(im.convert("RGB"), (0, k * (H + 4)))
        sheet.save(a.sheet)
        print(f"{a.sheet}: frames at 250, 500, 800, 1300, 1900, 2500 ms")


if __name__ == "__main__":
    main()
