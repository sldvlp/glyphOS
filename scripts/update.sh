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
  if ! scripts/ota.sh flash; then
    printf '%sThe glasses did not take the update.%s Run scripts/update.sh glasses again.\n' "$red" "$off"
    exit 1
  fi
fi
if [ "$what" != glasses ]; then
  step "3/3  The app on the iPhone"
  scripts/companion.sh || { printf '%sThe app was not installed.%s\n' "$red" "$off"; exit 1; }
fi
printf '\n%sglyphOS %s: done.%s\n' "$green" "$(node -p "require('./companion/package.json').version" 2>/dev/null)" "$off"
