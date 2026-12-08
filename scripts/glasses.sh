#!/usr/bin/env bash
# glyphOS: look into real glasses, and drive them, over Bluetooth (tools/glasses.py).
#
#   scripts/glasses.sh info        how each arm came up (panel, touch bar, IMU, screen)
#   scripts/glasses.sh log R       an arm's log since it started
#   scripts/glasses.sh wake        the screen on (sleep: off)
#   scripts/glasses.sh tap         a tap (double, hold) as if on the touch bar
#   scripts/glasses.sh display     bring the panel up again
#   scripts/glasses.sh off         everything off (out of the case) until they go back in it
#   scripts/glasses.sh bridge      the runtime's apps on the glasses
#
# Uses the same venv as scripts/ota.sh (work/ota-venv).
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
VENV=$HERE/work/ota-venv
if [ ! -x "$VENV/bin/python" ]; then
  echo "setting up (once)..."
  python3 -m venv "$VENV"
  "$VENV/bin/pip" install -q "smpclient[ble]==7.4.0"
fi
exec "$VENV/bin/python" "$HERE/tools/glasses.py" "$@"
