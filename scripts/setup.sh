#!/usr/bin/env bash
# glyphOS: set up a workspace (default: ./work) with the reconstructed G1
# firmware and the Renode G1 simulator, at the commits glyphOS is built
# against, with glyphOS's patches applied. Safe to run again.
#
#   scripts/setup.sh
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
WORK=${WORK:-$HERE/work}
FW_URL=https://github.com/JohnRThomas/Even-G1-Firmware.git
FW_REV=6835c67   # "Add Regression tests based on the G1 Android App"
SIM_URL=https://github.com/JohnRThomas/Even-G1-Simulator.git
SIM_REV=406ccc1  # "Improve start up time and remove the accurate mode"

mkdir -p "$WORK"
cd "$WORK"

apply_once() { # repo patch
  if git -C "$1" apply --reverse --check "$2" 2>/dev/null; then
    echo "  $(basename "$2"): already applied"
  else
    git -C "$1" apply "$2"
    echo "  $(basename "$2"): applied"
  fi
}

echo "== firmware ($FW_REV)"
[ -d Even-G1-Firmware/.git ] || { rmdir Even-G1-Firmware 2>/dev/null || true; git clone -q "$FW_URL" Even-G1-Firmware; }
git -C Even-G1-Firmware checkout -q "$FW_REV"
apply_once Even-G1-Firmware "$HERE/port/g1/firmware.patch"
ln -sfn "$HERE" Even-G1-Firmware/glyphos   # the firmware builds glyphOS from glyphos/

echo "== simulator ($SIM_REV)"
[ -d Even-G1-Simulator/.git ] || { rmdir Even-G1-Simulator 2>/dev/null || true; git clone -q "$SIM_URL" Even-G1-Simulator; }
git -C Even-G1-Simulator checkout -q "$SIM_REV"
apply_once Even-G1-Simulator "$HERE/sim/renode-turbo.patch"

echo
echo "Workspace ready in $WORK"
echo "Next: build the firmware (README, 'Build'), then scripts/sim.sh"
