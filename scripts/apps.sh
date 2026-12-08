#!/usr/bin/env bash
# glyphOS: the apps on the real glasses, with one command: the Bluetooth
# bridge and the runtime (runtime/) together. Ctrl+C stops both.
set -euo pipefail
exec "$(cd "$(dirname "$0")" && pwd)/glasses.sh" apps "$@"
