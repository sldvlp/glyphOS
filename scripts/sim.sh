#!/usr/bin/env bash
# glyphOS: run the firmware in the Renode G1 simulator (both lenses, a
# virtual phone) and open it in the browser at http://127.0.0.1:8340.
# Needs Renode 1.17.0 exactly (1.17.1 changed an API the simulator's models use).
#
#   scripts/sim.sh                 # the firmware you built
#   scripts/sim.sh some_dfu.zip    # any update zip
#   PHONE=0 scripts/sim.sh         # no virtual phone: faster (a 100 us time quantum instead of 50)
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
WORK=${WORK:-$HERE/work}
FW=${1:-$WORK/Even-G1-Firmware/dfu_application_1.6.6.zip}
FW=$(cd "$(dirname "$FW")" && pwd)/$(basename "$FW")
if [ -z "${RENODE:-}" ]; then
  for r in /Applications/Renode.app/Contents/MacOS/renode "$WORK/Even-G1-Simulator/.renode/renode" "$(command -v renode || true)"; do
    [ -n "$r" ] && [ -x "$r" ] && RENODE=$r && break
  done
fi
: "${RENODE:?Renode 1.17.0 not found: install it (README, 'Simulator') or set RENODE=/path/to/renode}"
v=$("$RENODE" --version 2>/dev/null | head -1 || true)
case "$v" in *1.17.0*) ;; *) echo "warning: $v - the simulator's models need Renode 1.17.0" >&2 ;; esac
PHONE_ARG=--phone; [ "${PHONE:-1}" = 0 ] && PHONE_ARG=
cd "$WORK/Even-G1-Simulator"
exec python3 g1_sim_web.py "$FW" $PHONE_ARG --renode "$RENODE"
