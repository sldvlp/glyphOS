#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""
The simulator's frame recordings (scripts/record.sh) -> an MP4 of both lenses,
side by side as they sit on the face (left lens on the left), in emulated time:
one second of video is one second on the glasses.

    python3 tools/video.py work/record glyphOS.mp4 [--fps 30] [--scale 1]

Every picture comes from the recorded framebuffers, pixel for pixel; the only
changes are the green tint of the G1's micro-LED, the crop to the rows the
firmware ever lit, and the caption under the lenses. Needs numpy, Pillow and
ffmpeg.
"""
import argparse
import base64
import os
import subprocess
import zlib

import numpy as np
from PIL import Image, ImageDraw, ImageFont

FB_W, FB_H = 640, 480            # the JBD013VGA's framebuffer, 4 bpp
GREEN = np.array([60, 255, 110], dtype=np.float32)
GAP, PAD, CAPTION = 24, 24, 56


def read_frames(path):
    """[(time s, 480x640 uint8 levels 0-15)], in order; 'same' lines are skipped."""
    out = []
    with open(path) as f:
        for line in f:
            parts = line.split()
            if len(parts) < 8:
                continue
            raw = zlib.decompress(base64.b64decode(parts[7]), -15)
            packed = np.frombuffer(raw, dtype=np.uint8).reshape(FB_H, FB_W // 2)
            img = np.empty((FB_H, FB_W), dtype=np.uint8)
            img[:, 0::2] = packed >> 4      # left pixel in the high nibble
            img[:, 1::2] = packed & 15
            out.append((float(parts[0]), img))
    return out


def at(frames, t, idx):
    """The picture on the lens at time t (frames before t only); idx is a cursor."""
    while idx + 1 < len(frames) and frames[idx + 1][0] <= t:
        idx += 1
    if not frames or frames[idx][0] > t:
        return None, idx
    return frames[idx][1], idx


def lit_rows(*lenses):
    lo, hi = FB_H, 0
    for frames in lenses:
        for _, img in frames:
            rows = np.nonzero(img.any(axis=1))[0]
            if len(rows):
                lo, hi = min(lo, rows[0]), max(hi, rows[-1] + 1)
    if lo >= hi:
        return 0, 200
    lo = max(0, lo - 8)
    hi = min(FB_H, hi + 8)
    return lo, hi


def font(size):
    for f in ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/System/Library/Fonts/Helvetica.ttc"):
        if os.path.exists(f):
            return ImageFont.truetype(f, size)
    return ImageFont.load_default()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("dir", help="the folder with master.frames and slave.frames")
    ap.add_argument("out", help="the .mp4 to write")
    ap.add_argument("--fps", type=int, default=30)
    ap.add_argument("--scale", type=int, default=1)
    ap.add_argument("--title", default="glyphOS on the Even G1 firmware, Renode simulator")
    a = ap.parse_args()

    master = read_frames(os.path.join(a.dir, "master.frames"))
    slave = read_frames(os.path.join(a.dir, "slave.frames"))
    if not master and not slave:
        raise SystemExit("no frames recorded")
    end = max(f[-1][0] for f in (master, slave) if f) + 1.0
    y0, y1 = lit_rows(master, slave)
    h = (y1 - y0) * a.scale
    w = FB_W * a.scale
    W = PAD * 2 + w * 2 + GAP
    H = PAD + 28 + h + CAPTION
    W += W % 2
    H += H % 2
    big, small = font(20), font(16)

    ff = subprocess.Popen(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
         "-s", f"{W}x{H}", "-r", str(a.fps), "-i", "-",
         "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p",
         "-movflags", "+faststart", a.out],
        stdin=subprocess.PIPE)

    mi = si = 0
    n = int(end * a.fps)
    for k in range(n):
        t = k / a.fps
        m, mi = at(master, t, mi)
        s, si = at(slave, t, si)
        canvas = Image.new("RGB", (W, H), (12, 14, 16))
        d = ImageDraw.Draw(canvas)
        # As worn: the left (slave) lens on the left, the right (master) on the right.
        for col, (img, name) in enumerate(((s, "left lens (slave)"), (m, "right lens (master)"))):
            x = PAD + col * (w + GAP)
            d.text((x, PAD), name, fill=(150, 160, 170), font=small)
            if img is None:
                rgb = np.zeros((y1 - y0, FB_W, 3), dtype=np.uint8)
            else:
                lv = img[y0:y1].astype(np.float32) / 15.0
                rgb = (lv[..., None] * GREEN).astype(np.uint8)
            tile = Image.fromarray(rgb)
            if a.scale != 1:
                tile = tile.resize((w, h), Image.NEAREST)
            canvas.paste(tile, (x, PAD + 28))
            d.rectangle([x - 1, PAD + 27, x + w, PAD + 28 + h], outline=(40, 44, 48))
        d.text((PAD, PAD + 28 + h + 16), a.title, fill=(200, 205, 210), font=big)
        stamp = f"{t:5.1f} s emulated time"
        tw = d.textlength(stamp, font=big)
        d.text((W - PAD - tw, PAD + 28 + h + 16), stamp, fill=(120, 130, 140), font=big)
        ff.stdin.write(canvas.tobytes())
    ff.stdin.close()
    if ff.wait():
        raise SystemExit("ffmpeg failed")
    print(f"{a.out}: {n} frames, {end:.1f} s, {W}x{H}; "
          f"{len(master)} master and {len(slave)} slave pictures, rows {y0}-{y1}")


if __name__ == "__main__":
    main()
