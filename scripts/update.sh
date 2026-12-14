#!/usr/bin/env bash
# glyphOS, all of it, in one go: the glasses restarted clean, the new firmware on both arms (one
# bar, both together), then the app on the iPhone.
#
#   scripts/update.sh            # glasses + app
#   scripts/update.sh glasses    # only the glasses
#   scripts/update.sh app        # only the app
#
# The glyphOS app on the phone: closed first (it and the Mac would both talk to the glasses).
set -uo pipefail
cd "$(dirname "$0")/.."
what="${1:-all}"
bold=$'\e[1m'; green=$'\e[32m'; red=$'\e[31m'; off=$'\e[0m'
step() { printf '\n%s%s%s\n' "$bold" "$1" "$off"; }

if [ "$what" != app ]; then
  echo "Close the glyphOS app on the phone, keep the glasses out of the case, near the Mac."
  step "1/3  Restarting the glasses (a clean start)"
  scripts/ota.sh reset || echo "  (not found: going on)"
  sleep 4
  step "2/3  Updating the glasses"
  # Both arms at once is quicker and keeps them in step. When that drops out (one arm answers and
  # the other does not, and the bar never leaves 0%), the same build goes on one arm at a time with
  # a longer look-around — what each arm already took is kept, so this picks up where it stopped.
  if ! scripts/ota.sh flash; then
    printf '\n%sBoth at once did not take. One arm at a time, in smaller writes:%s\n' "$bold" "$off"
    sleep 4
    if ! scripts/ota.sh flash --one-by-one --scan 12 --gentle; then
      # The spare wheel: the bridge first (updates only, small: it gets in where the full image
      # does not), then glyphOS onto it. scripts/unblock.sh does it one arm at a time.
      if [ -f out/glyphos-bridge_dfu_application.zip ]; then
        printf '\n%sStill not. The long way round: the bridge first, then glyphOS onto it.%s\n' "$bold" "$off"
        scripts/unblock.sh glasses || exit 1
        [ "$what" = glasses ] || { step "3/3  The app on the iPhone"; scripts/companion.sh || exit 1; }
        exit 0
      fi
      printf '%sThe glasses did not take the update.%s\n' "$red" "$off"
      printf 'Put both arms in the case for ten seconds, take them out, and run this again.\n'
      printf 'If it still stops at 0%%: turn the Mac'"'"'s Bluetooth off and on (it gets stuck after\n'
      printf 'many reconnections), and make sure the glyphOS app on the phone is fully closed.\n'
      exit 1
    fi
  fi
fi
if [ "$what" != glasses ]; then
  step "3/3  The app on the iPhone"
  scripts/companion.sh || { printf '%sThe app was not installed.%s\n' "$red" "$off"; exit 1; }
fi
printf '\n%sglyphOS %s: done.%s\n' "$green" "$(node -p "require('./companion/package.json').version" 2>/dev/null)" "$off"
