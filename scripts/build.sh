#!/usr/bin/env bash
# glyphOS: build the G1 firmware with glyphOS, from the command line.
# Needs nRF Connect SDK v2.5.1 and its toolchain (README, 'Build'), with
# ZEPHYR_BASE set (source <ncs>/zephyr/zephyr-env.sh) and `west` on the PATH.
# The result: work/Even-G1-Firmware/dfu_application_1.6.6.zip
#
#   scripts/build.sh            # incremental
#   scripts/build.sh pristine   # from scratch (after changing prj.conf)
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)
WORK=${WORK:-$HERE/work}
: "${ZEPHYR_BASE:?set it: source <ncs v2.5.1>/zephyr/zephyr-env.sh}"
P=auto; [ "${1:-}" = pristine ] && P=always
cd "$(dirname "$ZEPHYR_BASE")"
west build -p "$P" -b nrf5340dk_nrf5340_cpuapp -d "$WORK/build" "$WORK/Even-G1-Firmware"
ls -la "$WORK/Even-G1-Firmware"/dfu_application_*.zip
