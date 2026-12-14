#!/usr/bin/env bash
# glyphOS: get glasses that run 1.0.0 to take updates again.
#
# 1.0.0 falls over part of the way into every update (CHANGELOG, 1.0.2, says why). A small image
# is in before that happens, so this goes in two steps, one arm at a time:
#
#   1. the bridge (updates only, 160 KB instead of 400) — tried again by itself until it is in;
#   2. glyphOS proper, onto the bridge, which takes it without trouble.
#
# Then the app. Run it again if it stops: what is done is not done twice.
#
#   scripts/unblock.sh            # glasses + app
#   scripts/unblock.sh glasses    # only the glasses
set -uo pipefail
cd "$(dirname "$0")/.."
bold=$'\e[1m'; green=$'\e[32m'; red=$'\e[31m'; off=$'\e[0m'
step() { printf '\n%s%s%s\n' "$bold" "$1" "$off"; }
BRIDGE=out/glyphos-bridge_dfu_application.zip
VERSION=$(sed -n 's/.*GLYPHOS_VERSION "\(.*\)".*/\1/p' shell/version.h)
FULL=out/glyphos-${VERSION}_dfu_application.zip
for f in "$BRIDGE" "$FULL"; do
  [ -f "$f" ] || { printf '%s%s is missing.%s\n' "$red" "$f" "$off"; exit 1; }
done

cat <<TXT
${bold}Before it starts:${off}
  1. iPhone: Settings > Bluetooth > OFF (from Settings, not from Control Centre).
  2. Glasses in their case, lid open, the case on its cable, next to the Mac.
TXT
read -r -p "Enter when both are so... " _

for arm in R L; do
  step "Arm $arm, 1/2: the bridge"
  ok=""
  for round in 1 2 3 4 5 6; do
    # Small writes (64 bytes: nothing 1.0.0 keeps in the wrong place is touched by them), a clean
    # arm each time, and as many goes as it takes.
    if scripts/ota.sh flash "$BRIDGE" --arm "$arm" --one-by-one --scan 12 --gentle 64 --fresh --goes 40; then
      ok=1; break
    fi
    printf '%sRound %s did not make it: again in a moment.%s\n' "$bold" "$round" "$off"
    sleep 8
  done
  [ -n "$ok" ] || { printf '%sArm %s did not take the bridge. Nothing is broken: it still runs what it ran. Run this again.%s\n' "$red" "$arm" "$off"; exit 1; }
  step "Arm $arm, 2/2: glyphOS $VERSION"
  sleep 5
  ok=""
  for round in 1 2 3; do
    if scripts/ota.sh flash "$FULL" --arm "$arm" --one-by-one --scan 12; then ok=1; break; fi
    sleep 8
  done
  [ -n "$ok" ] || { printf '%sArm %s runs the bridge but did not take glyphOS %s. Run this again: it carries on from here.%s\n' "$red" "$arm" "$VERSION" "$off"; exit 1; }
done
printf '\n%sBoth arms run glyphOS %s.%s  Bluetooth back on, on the iPhone.\n' "$green" "$VERSION" "$off"

if [ "${1:-all}" != glasses ]; then
  step "The app on the iPhone"
  scripts/companion.sh || { printf '%sThe app was not installed.%s\n' "$red" "$off"; exit 1; }
fi
printf '\n%sglyphOS %s: done.%s\n' "$green" "$VERSION" "$off"
