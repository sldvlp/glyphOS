#!/usr/bin/env bash
# glyphOS: build the firmware (firmware/) from the command line.
# Needs nRF Connect SDK v2.5.1 and its toolchain, with ZEPHYR_BASE set
# (source <ncs>/zephyr/zephyr-env.sh) and `west` on the PATH.
# The result: out/glyphos-<version>_dfu_application.zip
#
#   scripts/build.sh            # incremental
#   scripts/build.sh pristine   # from scratch (after changing prj.conf or the devicetree)
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
WORK=${WORK:-$HERE/work}
: "${ZEPHYR_BASE:?set it: source <ncs v2.5.1>/zephyr/zephyr-env.sh}"
P=auto; [ "${1:-}" = pristine ] && P=always
# "lean": the same firmware without its own logging — smaller, and no blocking log
# line in the middle of an update (firmware/lean.conf says why). Always pristine:
# turning logging off changes everything built.
LEAN=""
for a in "$@"; do
  if [ "$a" = lean ]; then LEAN="-DOVERLAY_CONFIG=lean.conf"; P=always; fi
done
VERSION=$(sed -n 's/.*GLYPHOS_VERSION "\(.*\)".*/\1/p' "$HERE/shell/version.h")
cd "$(dirname "$ZEPHYR_BASE")"
# The image says its version too (MCUboot's header): the lenses show it while it is coming in.
west build -p "$P" -b nrf5340dk_nrf5340_cpuapp -d "$WORK/build" "$HERE/firmware" -- \
  $LEAN \
  -DCONFIG_MCUBOOT_IMGTOOL_SIGN_VERSION="\"$VERSION+0\""
mkdir -p "$HERE/out"
cp "$WORK/build/zephyr/dfu_application.zip" "$HERE/out/glyphos-${VERSION}_dfu_application.zip"
ls -la "$HERE/out/glyphos-${VERSION}_dfu_application.zip"
