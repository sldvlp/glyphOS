#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""
Films of glyphOS from the real-time simulator (tools/glyphsim) with the apps running on this
computer (runtime/): what the right lens shows, frame by frame as the shell draws it, while a
script looks up, taps, opens apps, talks to Juno. No glasses, no phone, no network: the world the
apps see is made up (tools/demo/world.mjs: the weather, prices, headlines, streets, a scripted
stand-in for the language model), so every film comes out the same.

    make tools/glyphsim && (cd runtime && npm install)
    python3 tools/demo.py                 # every film, into docs/media/
    python3 tools/demo.py weather juno    # only these

Each film is an .mp4 and a still (.png); the tour is also a .gif with captions (the README's).
Needs numpy, Pillow and ffmpeg.
"""
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import urllib.request

import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(HERE, "docs", "media")
SIM, APPS = "http://127.0.0.1:8341", "http://127.0.0.1:8343"
FPS, SCALE, PAD = 30, 2, 28
GREEN = np.array([61, 255, 110], dtype=np.float32)
PHONE_APPS = "navigator,news,stocks,notes,notifications,weather,translate,captions,teleprompter"


def get(url, post=False):
    req = urllib.request.Request(url, method="POST" if post else "GET")
    return urllib.request.urlopen(req, timeout=3).read()


def frame():
    b = np.frombuffer(get(SIM + "/f"), dtype=np.uint8).reshape(2, 200, 320)[0]  # the right lens
    out = np.zeros((200, 640), dtype=np.uint8)
    out[:, 0::2] = b >> 4
    out[:, 1::2] = b & 15
    return out


class Film:
    """What the lens shows from now on, thirty times a second, each frame with the caption of the moment."""

    def __init__(self):
        self.frames, self.caption, self.on = [], "", True
        self.t0 = time.monotonic()
        threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        while self.on:
            t = time.monotonic()
            try:
                self.frames.append((t - self.t0, frame(), self.caption))
            except Exception:  # noqa: BLE001 - the simulator starting
                pass
            time.sleep(max(0, 1 / FPS - (time.monotonic() - t)))

    def say(self, text, wait):
        self.caption = text
        time.sleep(wait)


def head(up): get(f"{SIM}/in?head={int(up)}")
def touch(down, left=0): get(f"{SIM}/in?touch={int(down)}&l={left}")
def tap(left=0): touch(1, left); time.sleep(0.08); touch(0, left)
def double(left=0): tap(left); time.sleep(0.12); tap(left)
def hold(ms, left=0): touch(1, left); time.sleep(ms / 1000); touch(0, left)
def post(path, **q): get(f"{APPS}/{path}?" + urllib.parse.urlencode(q), post=True)
def open_app(name): post("open", app=name)
def ask(text): post("ask", text=text)
def hear(text, lang): post("say", text=text, lang=lang)


# ── the films ────────────────────────────────────────────────────────────────

def tour(f):
    f.say("Power on: the boot splash", 3.8)
    head(True)
    f.say("Look up: the Dashboard", 3.0)
    tap()
    f.say("Tap: Status and the quick settings", 2.4)
    tap(); time.sleep(0.7); tap()
    f.say("Tap: Status and the quick settings", 1.4)
    tap(1)
    f.say("Left bar: back to the Dashboard", 1.6)
    open_app("Weather")
    f.say("An app: the weather, and the next hours", 2.6)
    tap()
    f.say("Tap: the days ahead", 2.2)
    hold(700, 1)
    f.say("Left bar held: out of the app, to the list of apps", 2.2)
    for _ in range(3):
        tap(); time.sleep(0.9)
    f.say("Tap through the apps; hold to open one", 1.2)
    tap(1); time.sleep(0.6)
    head(False)
    f.say("Look down: the screen goes dark", 1.6)


def dashboard(f):
    time.sleep(2.4)
    post("notify", app="Messages", text="Marta: dinner at 8? I booked the usual place.")
    time.sleep(6.5)
    tap(); time.sleep(2.2)
    tap(); time.sleep(0.8); tap(); time.sleep(1.2)
    tap(1); time.sleep(1.6)


def weather(f):
    open_app("Weather"); time.sleep(3.4)
    tap(); time.sleep(2.6)
    tap(); time.sleep(2.4)
    double(); time.sleep(1.6)


def news(f):
    open_app("News"); time.sleep(2.8)
    tap(); time.sleep(1.1); tap(); time.sleep(1.2)
    double(); time.sleep(3.2)
    tap(); time.sleep(1.4)


def stocks(f):
    open_app("Stocks"); time.sleep(2.6)
    tap(); time.sleep(1.0)
    double(); time.sleep(3.0)
    double(); time.sleep(3.4)
    double(); time.sleep(1.4)


def notes(f):
    open_app("Notes"); time.sleep(2.2)
    double(); time.sleep(1.8)
    tap(); time.sleep(0.9); double(); time.sleep(1.0); tap(); time.sleep(0.9); double(); time.sleep(1.4)
    tap(); time.sleep(0.5); tap(); time.sleep(0.5); tap(); time.sleep(1.2)
    tap(); time.sleep(0.9); tap(); time.sleep(0.9); double(); time.sleep(2.6)


def captions(f):
    open_app("Captions"); time.sleep(2.4)
    for line in ["Good morning everyone, and thanks for coming.", "Today we will look at the plan for the next quarter.",
                 "Please keep your questions for the end.", "Let's start with the numbers."]:
        hear(line, "en"); time.sleep(2.1)
    time.sleep(0.8)


def translate(f):
    open_app("Translate"); time.sleep(2.4)
    hear("Buongiorno, benvenuti a Milano.", "it"); time.sleep(2.4)
    hear("Il treno per Venezia parte dal binario sette.", "it"); time.sleep(2.6)
    hear("Excusez-moi, où est la station de métro la plus proche ?", "fr"); time.sleep(2.8)
    hear("Die Besprechung beginnt in zehn Minuten.", "de"); time.sleep(3.0)


def teleprompter(f):
    open_app("Teleprompter"); time.sleep(2.6)
    for _ in range(5):
        tap(); time.sleep(1.5)


def juno(f):
    time.sleep(1.2)
    ask("What's the weather tomorrow?"); time.sleep(6.0)
    ask("How is the fridge?"); time.sleep(6.0)
    ask("Write down ideas for the weekend"); time.sleep(5.0)


def juno_cards(f):
    time.sleep(1.0)
    ask("Show me the largest planets"); time.sleep(5.5)
    ask("A carbonara recipe"); time.sleep(5.5)
    ask("How many steps did I walk this week?"); time.sleep(5.5)


ROUTE = [(9.1900, 45.4642), (9.1876, 45.4634), (9.1851, 45.4621), (9.1840, 45.4598), (9.1812, 45.4589), (9.1779, 45.4580),
         (9.1741, 45.4571), (9.1702, 45.4561), (9.1664, 45.4552), (9.1630, 45.4534), (9.1598, 45.4519)]  # as in demo/world.mjs


def navigator(f):
    import math
    post("gps", lat=ROUTE[0][1], lon=ROUTE[0][0], speed=0, heading=245)
    time.sleep(1.0)
    ask("Take me to via Savona"); time.sleep(5.0)
    # The drive, a good deal quicker than a car: a fix twice a second along the route.
    for (x0, y0), (x1, y1) in zip(ROUTE[:6], ROUTE[1:7]):
        bearing = (math.degrees(math.atan2((x1 - x0) * math.cos(math.radians(y0)), y1 - y0)) + 360) % 360
        for k in range(1, 5):
            t = k / 4
            post("gps", lat=y0 + (y1 - y0) * t, lon=x0 + (x1 - x0) * t, speed=11, heading=round(bearing))
            time.sleep(0.5)
    time.sleep(1.0)


def call(f):
    time.sleep(1.5)
    head(False); time.sleep(1.8)
    post("notify", app="Messages", text="Marta: dinner at 8? I booked the usual place.")
    time.sleep(7.5)
    post("call", **{"from": "Marta Rossi"}); time.sleep(5.5)
    post("call", end=1); time.sleep(2.0)


# Each film's still (its poster on the site): the moment that says what the film is about, in seconds.
STILL = {"tour": 6.0, "dashboard": 4.5, "weather": 2.0, "news": 2.0, "stocks": 5.5, "notes": 4.5, "captions": 10.0, "translate": 12.0,
         "teleprompter": 5.0, "juno": 4.5, "juno-cards": 9.0, "navigator": 14.0, "call": 14.0}

FILMS = {  # name: (the script, from the boot splash?)
    "tour": (tour, True), "dashboard": (dashboard, False), "weather": (weather, False), "news": (news, False), "stocks": (stocks, False),
    "notes": (notes, False), "captions": (captions, False), "translate": (translate, False), "teleprompter": (teleprompter, False),
    "juno": (juno, False), "juno-cards": (juno_cards, False), "navigator": (navigator, False), "call": (call, False),
}


# ── rendering ────────────────────────────────────────────────────────────────

def render(frames, path, captions, still_at=None):
    bar = 70 if captions else 0
    w, h = 640 * SCALE + 2 * PAD, 200 * SCALE + 2 * PAD + bar
    try:
        font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 26)
    except OSError:
        font = ImageFont.load_default()
    lut = (np.arange(16, dtype=np.float32)[:, None] / 15 * GREEN[None, :]).astype(np.uint8)
    made = {}

    def caption(text):
        if text not in made:
            im = Image.new("RGB", (w, bar), (0, 0, 0))
            ImageDraw.Draw(im).text((w // 2, bar // 2 - 8), text, fill=(150, 170, 155), font=font, anchor="mm")
            made[text] = np.asarray(im)
        return made[text]

    ff = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(FPS),
                           "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "21", "-preset", "slow", "-movflags", "+faststart", path],
                          stdin=subprocess.PIPE)
    canvas = np.zeros((h, w, 3), dtype=np.uint8)
    end, k = frames[-1][0], 0
    for n in range(int(end * FPS)):
        t = n / FPS
        while k + 1 < len(frames) and frames[k + 1][0] <= t:
            k += 1
        _, levels, text = frames[k]
        canvas[PAD:PAD + 200 * SCALE, PAD:PAD + 640 * SCALE] = lut[np.repeat(np.repeat(levels, SCALE, 0), SCALE, 1)]
        if bar:
            canvas[h - bar:] = caption(text)
        ff.stdin.write(canvas.tobytes())
    ff.stdin.close()
    ff.wait()
    if still_at is None:
        return
    # The still: the frame at the moment chosen for this film (STILL).
    _, best, _ = min(frames, key=lambda fr: abs(fr[0] - still_at))
    still = np.zeros((200 * SCALE + 2 * PAD, w, 3), dtype=np.uint8)
    still[PAD:PAD + 200 * SCALE, PAD:PAD + 640 * SCALE] = lut[np.repeat(np.repeat(best, SCALE, 0), SCALE, 1)]
    Image.fromarray(still).save(os.path.splitext(path)[0] + ".png", optimize=False)


def film(name):
    script, from_boot = FILMS[name]
    subprocess.run(["pkill", "-f", "tools/glyphsim"], check=False)
    subprocess.run(["pkill", "-f", "src/main.ts --emulator off"], check=False)
    time.sleep(0.5)
    # The demo's settings, a copy of them (Juno changes the settings it is asked to: not the original).
    tmp = tempfile.mkdtemp(prefix="glyphos-demo-")
    cfg = os.path.join(tmp, "config.json")
    with open(os.path.join(HERE, "tools", "demo", "config.json")) as src, open(cfg, "w") as dst:
        json.dump(json.load(src), dst)
    # A clock in the morning wherever this runs (and a home with no notes of the user's in it).
    hour = time.gmtime().tm_hour
    env = dict(os.environ, GLYPHOS_CONFIG=cfg, GLYPHOS_APPS=PHONE_APPS, HOME=tmp, TZ=f"UTC{hour - 9:+d}" if hour != 9 else "UTC")
    sim = subprocess.Popen([os.path.join(HERE, "tools", "glyphsim")], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
    rec = None
    if from_boot:
        time.sleep(0.4)
        rec = Film()
    apps = subprocess.Popen(["node", "--experimental-strip-types", "--no-warnings", "--import", os.path.join(HERE, "tools", "demo", "world.mjs"),
                             "src/main.ts", "--emulator", "off"], cwd=os.path.join(HERE, "runtime"), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
    try:
        if not from_boot:
            time.sleep(5.0)   # the splash over, the apps loaded
            head(True)
            time.sleep(1.6)   # the Dashboard, risen into place
            rec = Film()
        script(rec)
    finally:
        if rec:
            rec.on = False
        sim.terminate()
        apps.terminate()
    time.sleep(0.2)
    out = os.path.join(OUT, f"{name}.mp4")
    render(rec.frames, out, captions=False, still_at=STILL.get(name, rec.frames[-1][0] / 2))
    line = f"{name}: {rec.frames[-1][0]:.1f} s, {os.path.getsize(out) // 1024} KB"
    if name == "tour":  # and with its captions, as a GIF: the README's
        with tempfile.NamedTemporaryFile(suffix=".mp4") as t:
            render(rec.frames, t.name, captions=True)
            gif = os.path.join(OUT, "tour.gif")
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", t.name, "-vf",
                            "fps=12,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=24[p];[b][p]paletteuse=dither=none", gif], check=True)
            line += f"; tour.gif {os.path.getsize(gif) // 1024} KB"
    print(line)


def main():
    names = sys.argv[1:] or list(FILMS)
    unknown = [n for n in names if n not in FILMS]
    if unknown:
        sys.exit(f"no film called {', '.join(unknown)}: there are {', '.join(FILMS)}")
    os.makedirs(OUT, exist_ok=True)
    for n in names:
        film(n)


if __name__ == "__main__":
    main()
