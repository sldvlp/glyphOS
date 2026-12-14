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
BRIDGE=""
for a in "$@"; do
  if [ "$a" = lean ]; then LEAN="-DOVERLAY_CONFIG=lean.conf"; P=always; fi
  # "bridge": updates only (firmware/src/bridge.c), in its own build folder.
  if [ "$a" = bridge ]; then BRIDGE=1; fi
done
VERSION=$(sed -n 's/.*GLYPHOS_VERSION "\(.*\)".*/\1/p' "$HERE/shell/version.h")
cd "$(dirname "$ZEPHYR_BASE")"
if [ -n "$BRIDGE" ]; then
  west build -p "$P" -b nrf5340dk_nrf5340_cpuapp -d "$WORK/build-bridge" "$HERE/firmware" -- \
    -DGLYPHOS_BRIDGE=ON -DOVERLAY_CONFIG=bridge.conf \
    -DCONFIG_MCUBOOT_IMGTOOL_SIGN_VERSION="\"${BRIDGE_VERSION:-$VERSION}+0\""
  mkdir -p "$HERE/out"
  cp "$WORK/build-bridge/zephyr/dfu_application.zip" "$HERE/out/glyphos-bridge_dfu_application.zip"
  ls -la "$HERE/out/glyphos-bridge_dfu_application.zip"
  exit 0
fi
# The image says its version too (MCUboot's header): the lenses show it while it is coming in.
west build -p "$P" -b nrf5340dk_nrf5340_cpuapp -d "$WORK/build" "$HERE/firmware" -- \
  $LEAN \
  -DCONFIG_MCUBOOT_IMGTOOL_SIGN_VERSION="\"$VERSION+0\""
mkdir -p "$HERE/out"
cp "$WORK/build/zephyr/dfu_application.zip" "$HERE/out/glyphos-${VERSION}_dfu_application.zip"
ls -la "$HERE/out/glyphos-${VERSION}_dfu_application.zip"
# The bridge too, every time (updates only: firmware/src/bridge.c): the spare wheel, for an arm
# that will not take the full image (scripts/update.sh falls back to it by itself).
west build -p auto -b nrf5340dk_nrf5340_cpuapp -d "$WORK/build-bridge" "$HERE/firmware" -- \
  -DGLYPHOS_BRIDGE=ON -DOVERLAY_CONFIG=bridge.conf \
  -DCONFIG_MCUBOOT_IMGTOOL_SIGN_VERSION="\"$VERSION+0\"" >/dev/null
cp "$WORK/build-bridge/zephyr/dfu_application.zip" "$HERE/out/glyphos-bridge_dfu_application.zip"
ls -la "$HERE/out/glyphos-bridge_dfu_application.zip"
# The release: this build, the bridge and its version, in release/ (kept in git). Pushed to main,
# a GitHub release is made from them (.github/workflows/release.yml); the installer takes the latest.
mkdir -p "$HERE/release"
find "$HERE/release" -name 'glyphos-*_dfu_application.zip' -exec mv {} "$WORK/" \;
cp "$HERE/out/glyphos-${VERSION}_dfu_application.zip" "$HERE/out/glyphos-bridge_dfu_application.zip" "$HERE/release/"
echo "$VERSION" > "$HERE/release/version.txt"
