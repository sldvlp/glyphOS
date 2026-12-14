#!/usr/bin/env bash
# glyphOS installer for macOS and Linux:  ./install.sh   (see install.py for the options)
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
PY=$(command -v python3 || true)
[ -n "$PY" ] || { echo "Python 3 is needed: https://www.python.org/downloads/ (macOS: xcode-select --install)"; exit 1; }
if [ -f "$HERE/install.py" ]; then exec "$PY" "$HERE/install.py" "$@"; fi
# Run straight from the web (curl ... | bash): the installer itself is fetched first.
TMP=$(mktemp -d)
curl -fsSL "https://raw.githubusercontent.com/${GLYPHOS_REPO:-gabrielevierti/glyphOS}/main/installer/install.py" -o "$TMP/install.py"
exec "$PY" "$TMP/install.py" "$@" </dev/tty
