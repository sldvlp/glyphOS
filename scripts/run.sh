#!/usr/bin/env bash
# glyphOS: everything on one page, with one command.
#
#   scripts/run.sh                   # the newest build in out/
#   scripts/run.sh some_dfu.zip      # any update zip
#   EMULATOR=0 scripts/run.sh        # only the real-time lenses (no Renode)
#   APPS=0 scripts/run.sh            # without the apps (runtime/, apps/)
#
# Opens http://127.0.0.1:8341: at the top glyphsim, both lenses in real time;
# under it the Renode emulator running the real firmware, with its consoles,
# state and controls. The head and touch-bar controls at the top drive both.
# The apps in apps/ run on this computer (runtime/, Node 22.6 or newer) and
# show up as tabs: long press on the touch bar opens the carousel.
# Ctrl-C stops everything.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
cd "$HERE"
make -s tools/glyphsim

open_page() {
  sleep 2
  if command -v open >/dev/null; then open http://127.0.0.1:8341; \
  elif command -v xdg-open >/dev/null; then xdg-open http://127.0.0.1:8341; fi
}

PIDS=()
trap 'kill "${PIDS[@]}" 2>/dev/null || true' EXIT INT TERM

start_apps() {
  [ "${APPS:-1}" = 1 ] || return 0
  if ! command -v node >/dev/null; then
    echo "no Node: the apps do not run (install Node 22.6 or newer)"; return 0
  fi
  [ -d runtime/node_modules ] || (cd runtime && npm install --silent)
  (sleep 1; cd runtime && exec npm start --silent) &
  PIDS+=($!)
}

if [ "${EMULATOR:-1}" = 0 ]; then
  start_apps
  open_page &
  ./tools/glyphsim
  exit
fi

LOG=$HERE/work/emulator.log
mkdir -p "$HERE/work"
: > "$LOG"
./tools/glyphsim --emulator 8340 --emulator-log "$LOG" &
PIDS+=($!)
start_apps
open_page &
echo "Open http://127.0.0.1:8341 - the emulator shows up there once it is running (its first start takes a minute)."
scripts/sim.sh "$@" 2>&1 | tee "$LOG"
