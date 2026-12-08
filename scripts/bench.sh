#!/usr/bin/env bash
# glyphOS: how fast is the simulator? Emulates 8 s of both lenses, headless,
# three ways, and times them. Run it before and after a change to the
# simulator; results in work/bench.txt.
#
#   scripts/bench.sh [firmware.zip]
set -uo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
WORK=${WORK:-$HERE/work}
FW=${1:-$(ls -t "$HERE"/out/glyphos-*_dfu_application.zip 2>/dev/null | head -1)}
FW=$(cd "$(dirname "$FW")" && pwd)/$(basename "$FW")
RENODE=${RENODE:-/Applications/Renode.app/Contents/MacOS/renode}
OUT=$WORK/bench.txt
{ echo "== host"; uname -sm; (sysctl -n machdep.cpu.brand_string 2>/dev/null || grep -m1 "model name" /proc/cpuinfo);
  echo "== renode"; "$RENODE" --version 2>/dev/null | head -1
  file "$(dirname "$RENODE")/libcoreclr.dylib" 2>/dev/null; } > "$OUT"
run() {
  local name=$1; shift
  local t0=$(date +%s)
  (cd "$WORK/Even-G1-Simulator" && python3 g1sim.py "$FW" --seconds 8 --renode "$RENODE" "$@" > "$WORK/bench_$name.log" 2>&1)
  echo "$name: 8 s emulated in $(( $(date +%s) - t0 )) s" >> "$OUT"
}
run default
run phone --phone
run headup --at '3 sysbus.twim2.lsm6dso PlayGesture "don"' --at '6 sysbus.twim2.touch Tap'
cat "$OUT"
