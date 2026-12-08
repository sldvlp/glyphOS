#!/usr/bin/env bash
# glyphOS: set up the workspace (default: ./work) with the Renode G1 simulator,
# at the commit glyphOS is tested against, with glyphOS's speed-up patch.
# The firmware itself is in firmware/: nothing else to fetch. Safe to run again.
#
#   scripts/setup.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
WORK=${WORK:-$HERE/work}
SIM_URL=https://github.com/JohnRThomas/Even-G1-Simulator.git
SIM_REV=406ccc1  # "Improve start up time and remove the accurate mode"

mkdir -p "$WORK"
cd "$WORK"

echo "== simulator ($SIM_REV)"
[ -d Even-G1-Simulator/.git ] || { rmdir Even-G1-Simulator 2>/dev/null || true; git clone -q "$SIM_URL" Even-G1-Simulator; }
git -C Even-G1-Simulator checkout -q "$SIM_REV"
if git -C Even-G1-Simulator apply --reverse --check "$HERE/sim/renode-turbo.patch" 2>/dev/null; then
  echo "  renode-turbo.patch: already applied"
else
  git -C Even-G1-Simulator apply "$HERE/sim/renode-turbo.patch"
  echo "  renode-turbo.patch: applied"
fi

echo
echo "Ready. Run the latest build: scripts/sim.sh out/glyphos-<version>_dfu_application.zip"
