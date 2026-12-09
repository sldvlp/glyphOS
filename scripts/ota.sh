#!/usr/bin/env bash
# glyphOS: put a build on the glasses over Bluetooth (tools/ota.py).
#
#   scripts/ota.sh list                  # the arms in range and what they run
#   scripts/ota.sh flash                 # the newest out/*.zip, both arms (app core only)
#   scripts/ota.sh flash <zip|bin> --arm R
#   scripts/ota.sh reset
#
# The first run makes a Python venv in work/ota-venv with smpclient (bleak).
# macOS asks once to let the terminal use Bluetooth.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
VENV=$HERE/work/ota-venv
if [ ! -x "$VENV/bin/python" ]; then
  echo "setting up the OTA tool (once)..."
  python3 -m venv "$VENV"
  "$VENV/bin/pip" install -q "smpclient[ble]==7.4.0"
fi
# The glasses session (scripts/glasses.sh) holds the arms: let them go, they restart anyway.
if [ -S "$HERE/work/glasses.sock" ]; then
  "$VENV/bin/python" "$HERE/tools/glasses.py" stop >/dev/null 2>&1 || true
fi
exec "$VENV/bin/python" "$HERE/tools/ota.py" "$@"
