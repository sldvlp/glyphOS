#!/usr/bin/env bash
# glyphOS: record a demo in the Renode G1 simulator, the real firmware on both
# lenses with a virtual phone, and keep every frame each display shows.
#
#   scripts/record.sh some_dfu.zip [OUT_DIR]
#
# The script, in emulated time (what the glasses would live through):
#    0 s  boot, splash
#    3 s  the glasses put on, head up ("don": the firmware sees it at about 8 s)
#   10 s  tap on the master's touch bar, then every 2 s: Clock -> Status ->
#         Motion -> System -> About -> Clock
#   20 s  head down: the shell closes
#   23 s  end
#
# Writes OUT_DIR/master.frames and OUT_DIR/slave.frames (default:
# work/record), the simulator's frame recordings (format in the simulator's
# models/JBD_Display.cs), and OUT_DIR/console.log. tools/video.py makes the
# video from them.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
WORK=${WORK:-$HERE/work}
FW=${1:?usage: scripts/record.sh some_dfu.zip [OUT_DIR]}
FW=$(cd "$(dirname "$FW")" && pwd)/$(basename "$FW")
OUT=${2:-$WORK/record}
if [ -z "${RENODE:-}" ]; then
  for r in /Applications/Renode.app/Contents/MacOS/renode "$WORK/Even-G1-Simulator/.renode/renode" "$(command -v renode || true)"; do
    [ -n "$r" ] && [ -x "$r" ] && RENODE=$r && break
  done
fi
: "${RENODE:?Renode 1.17.0 not found: install it (README, 'Simulator') or set RENODE=/path/to/renode}"
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)
rm -f "$OUT/master.frames" "$OUT/slave.frames"
IMU='sysbus.twim2.lsm6dso'
TOUCH='sysbus.twim2.touch'
cd "$WORK/Even-G1-Simulator"
echo "recording 23 s of emulated time into $OUT (a few minutes)"
python3 g1sim.py "$FW" --phone --seconds 23 --frames "$OUT" \
  --at "3 $IMU PlayGesture \"don\"" \
  --at "10 $TOUCH Tap" --at "12 $TOUCH Tap" --at "14 $TOUCH Tap" \
  --at "16 $TOUCH Tap" --at "18 $TOUCH Tap" \
  --at "20 $IMU PlayGesture \"head_down\"" \
  --renode "$RENODE" > "$OUT/console.log" 2>&1
ls -l "$OUT"
echo "app core boots in the log: $(grep 'uart0:' "$OUT/console.log" | grep -c 'Booting nRF') (2 = one per lens, no restart)"
