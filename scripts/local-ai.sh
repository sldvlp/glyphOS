#!/usr/bin/env bash
# glyphOS: the assistant, the transcript and the translator on this Mac, free, no network:
# Qwen (Ollama) answers, Whisper (whisper.cpp) listens, in any language.
#
#   scripts/local-ai.sh setup   # once: installs them (Homebrew), the models, and sets runtime/config.json
#   scripts/local-ai.sh start   # both servers (scripts/apps.sh does it by itself)
#   scripts/local-ai.sh stop
#
# Models: GLYPHOS_LLM (default qwen2.5:3b), GLYPHOS_WHISPER (default large-v3-turbo-q5_0).
set -euo pipefail
cd "$(dirname "$0")/.."

LLM="${GLYPHOS_LLM:-qwen2.5:3b}"
WHISPER="${GLYPHOS_WHISPER:-large-v3-turbo-q5_0}"
MODELS="$HOME/Library/Application Support/glyphOS/whisper"
WHISPER_PORT=8178
PIDFILE="${TMPDIR:-/tmp}/glyphos-whisper.pid"

up() { curl -s -m 2 -o /dev/null "$1"; }

start() {
  if ! up http://127.0.0.1:11434/api/version; then
    echo "starting Ollama"
    (ollama serve >/tmp/glyphos-ollama.log 2>&1 &)
    for _ in $(seq 20); do up http://127.0.0.1:11434/api/version && break; sleep 0.5; done
  fi
  if ! up "http://127.0.0.1:$WHISPER_PORT/"; then
    model="$MODELS/ggml-$WHISPER.bin"
    [ -f "$model" ] || { echo "no Whisper model: run scripts/local-ai.sh setup"; exit 1; }
    echo "starting Whisper ($WHISPER)"
    whisper-server -m "$model" -l auto --host 127.0.0.1 --port "$WHISPER_PORT" \
      --inference-path /v1/audio/transcriptions >/tmp/glyphos-whisper.log 2>&1 &
    echo $! >"$PIDFILE"
    for _ in $(seq 40); do up "http://127.0.0.1:$WHISPER_PORT/" && break; sleep 0.5; done
  fi
}

stop() {
  [ -f "$PIDFILE" ] && kill "$(cat "$PIDFILE")" 2>/dev/null || true
  rm -f "$PIDFILE"
}

setup() {
  command -v brew >/dev/null || { echo "Homebrew is needed: https://brew.sh"; exit 1; }
  command -v ollama >/dev/null || brew install ollama
  command -v whisper-server >/dev/null || brew install whisper-cpp
  mkdir -p "$MODELS"
  if [ ! -f "$MODELS/ggml-$WHISPER.bin" ]; then
    echo "downloading Whisper $WHISPER (once)"
    curl -L --fail -o "$MODELS/ggml-$WHISPER.bin.part" \
      "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$WHISPER.bin"
    mv "$MODELS/ggml-$WHISPER.bin.part" "$MODELS/ggml-$WHISPER.bin"
  fi
  start
  echo "downloading $LLM (once)"
  ollama pull "$LLM"
  # runtime/config.json: answers and speech from this Mac (keys, if any, are kept).
  python3 - "$LLM" "$WHISPER_PORT" <<'PY'
import json, os, sys
llm, port = sys.argv[1], sys.argv[2]
path = "runtime/config.json"
c = json.load(open(path)) if os.path.exists(path) else json.load(open("runtime/config.example.json"))
ai = c.setdefault("ai", {})
ai["chat"] = {**ai.get("chat", {}), "provider": "local", "url": "http://127.0.0.1:11434/v1", "model": llm}
ai["speech"] = {**ai.get("speech", {}), "provider": "local", "url": f"http://127.0.0.1:{port}/v1", "model": "whisper"}
ai.setdefault("translateTo", "it")
ai.setdefault("translateFrom", "en")
json.dump(c, open(path, "w"), indent=2)
print(f"runtime/config.json: chat {llm} (Ollama), speech Whisper, on this Mac")
PY
  echo "ready: scripts/apps.sh"
}

case "${1:-start}" in
  setup) setup ;;
  start) start ;;
  stop) stop ;;
  *) echo "usage: scripts/local-ai.sh setup|start|stop"; exit 1 ;;
esac
