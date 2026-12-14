#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""
glyphOS installer: the latest glyphOS on a pair of Even Realities G1, over Bluetooth.

    python3 install.py            # the latest release, both arms
    python3 install.py --list     # only look: the arms in range and what they run
    python3 install.py --version 1.0.6
    python3 install.py --file some_dfu_application.zip

macOS, Windows and Linux; needs Python 3.10 or newer and Bluetooth. The first run makes its own
Python environment in ~/.glyphos (nothing is installed system-wide), then downloads the release
from GitHub and sends it to the glasses. Run it again any time to update.

On glasses that still run Even's firmware it asks before replacing it. Even's firmware can be put
back the same way (their update file, with --file).
"""
import argparse
import json
import os
import subprocess
import sys
import urllib.request
import venv

REPO = os.environ.get("GLYPHOS_REPO", "gabrielevierti/glyphOS")
HOME = os.path.join(os.path.expanduser("~"), ".glyphos")
VENV = os.path.join(HOME, "venv")
TOOLS = os.path.join(HOME, "tools")
PY = os.path.join(VENV, "Scripts" if os.name == "nt" else "bin", "python.exe" if os.name == "nt" else "python")
SMPCLIENT = "smpclient[ble]==7.4.0"


def say(text=""):
    print(text, flush=True)


def api(path):
    """GitHub's API. A token (GITHUB_TOKEN or GH_TOKEN) is only needed while the repository is private."""
    req = urllib.request.Request(f"https://api.github.com/repos/{REPO}/{path}",
                                 headers={"Accept": "application/vnd.github+json", "User-Agent": "glyphos-installer"})
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.load(r)


def download(asset, to):
    req = urllib.request.Request(asset["url"], headers={"Accept": "application/octet-stream", "User-Agent": "glyphos-installer"})
    token = os.environ.get("GITHUB_TOKEN") or os.environ.get("GH_TOKEN")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(req, timeout=120) as r, open(to, "wb") as f:
        total = int(r.headers.get("Content-Length") or asset.get("size") or 0)
        done = 0
        while True:
            chunk = r.read(65536)
            if not chunk:
                break
            f.write(chunk)
            done += len(chunk)
            if total:
                print(f"\r  {asset['name']}  {done * 100 // total}%", end="", flush=True)
    print()


def environment():
    """Its own Python environment, with the Bluetooth update library in it. Made once."""
    if sys.version_info < (3, 10):
        sys.exit("Python 3.10 or newer is needed (python.org/downloads).")
    if not os.path.exists(PY):
        say("Setting up (once): a Python environment in ~/.glyphos ...")
        os.makedirs(HOME, exist_ok=True)
        venv.EnvBuilder(with_pip=True, clear=True).create(VENV)
    probe = subprocess.run([PY, "-c", "import smpclient, bleak"], capture_output=True)
    if probe.returncode != 0:
        say("Installing the Bluetooth update library ...")
        subprocess.run([PY, "-m", "pip", "install", "--quiet", "--disable-pip-version-check", SMPCLIENT], check=True)


def release(version):
    try:
        rel = api(f"releases/tags/v{version}") if version else api("releases/latest")
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 404):
            sys.exit(f"No release found at github.com/{REPO} ({e.code}). If the repository is private, set GITHUB_TOKEN "
                     "to a token that can read it and run this again.")
        raise
    assets = {a["name"]: a for a in rel.get("assets", [])}
    image = next((a for n, a in assets.items() if n.endswith("_dfu_application.zip") and "bridge" not in n), None)
    tool = assets.get("ota.py")
    if not image or not tool:
        sys.exit(f"Release {rel.get('tag_name')} has no update package and tool attached.")
    return rel, image, tool


def main():
    p = argparse.ArgumentParser(description="Install or update glyphOS on Even Realities G1 glasses.")
    p.add_argument("--list", action="store_true", help="only look: the arms in range and what they run")
    p.add_argument("--version", help="a release other than the latest (1.0.6)")
    p.add_argument("--file", help="an update package already on this computer, instead of a release")
    p.add_argument("--arm", choices=("L", "R", "both"), default="both")
    args = p.parse_args()

    say("glyphOS installer")
    say("=================")
    environment()
    os.makedirs(TOOLS, exist_ok=True)
    os.makedirs(os.path.join(HOME, "work"), exist_ok=True)
    os.makedirs(os.path.join(HOME, "out"), exist_ok=True)

    tool_path = os.path.join(TOOLS, "ota.py")
    if args.file:
        package = os.path.abspath(args.file)
        if not os.path.exists(tool_path):
            _, _, tool = release(None)
            download(tool, tool_path)
    else:
        rel, image, tool = release(args.version)
        say(f"Release {rel['tag_name']}  ({rel.get('published_at', '')[:10]})")
        package = os.path.join(HOME, "out", image["name"])
        download(tool, tool_path)
        if not os.path.exists(package) or os.path.getsize(package) != image.get("size"):
            download(image, package)

    if args.list:
        return subprocess.call([PY, tool_path, "list"])

    say()
    say("AT YOUR OWN RISK. glyphOS replaces the glasses' firmware. An update that fails can leave an arm")
    say("unable to start or to take another update (a brick), it very likely voids the warranty, and nobody")
    say("but you answers for it: no warranty of any kind, no liability. DISCLAIMER.md says it in full.")
    say()
    say("Before it starts:")
    say("  - glasses that still run Even's firmware: in their charging case, lid open (they take an update only there);")
    say("    glasses that already run glyphOS: out of the case, unfolded; either way next to this computer;")
    say("  - the phone's Bluetooth off (or the Even / glyphOS app closed): the glasses talk to one device at a time;")
    say("  - enough battery on both arms (half or more).")
    say("  macOS asks once to let the terminal use Bluetooth: allow it.")
    if input('Type "yes" to go on at your own risk, anything else to stop: ').strip().lower() not in ("yes", "y", "si", "sì"):
        say("Nothing was changed.")
        return 0
    # One arm after the other, the way that also works on Even's own firmware.
    code = subprocess.call([PY, tool_path, "flash", package, "--arm", args.arm, "--one-by-one", "--scan", "12"])
    if code == 0:
        say()
        say("Done. The glasses restart on glyphOS: the splash shows its version.")
        say(f"The phone app, and everything else: https://github.com/{REPO}")
    else:
        say()
        say("It did not finish. Nothing is broken: an arm keeps what it ran until a whole image is in.")
        say("Put the glasses in their case for ten seconds, take them out, and run this again.")
    return code


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(130)
