#!/usr/bin/env bash
# glyphOS: the apps on the real glasses, with one command: the Bluetooth
# bridge and the runtime (runtime/) together. Ctrl+C stops both.
# If runtime/config.json says the AI runs on this Mac, Ollama and Whisper start too.
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
if [ -f "$HERE/../runtime/config.json" ] && grep -q '"provider": *"local"' "$HERE/../runtime/config.json"; then
  "$HERE/local-ai.sh" start || echo "local AI not ready: scripts/local-ai.sh setup"
fi
exec "$HERE/glasses.sh" apps "$@"
