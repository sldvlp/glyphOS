#!/usr/bin/env bash
# glyphOS: install nRF Connect SDK v2.5.1 and the ARM toolchain on Linux x86_64
# from the command line (what glyphOS's own builds use). On macOS use nRF
# Connect for VS Code instead (README, 'Build').
#
#   scripts/ncs-linux.sh ~/ncs     then:  source ~/ncs/env.sh
set -euo pipefail
DEST=${1:-$HOME/ncs}
SDK=0.16.5-1
pip install --user west imgtool pyelftools pyyaml pykwalify intelhex cbor2 ecdsa zcbor \
    anytree canopen click cryptography packaging progress psutil pylink-square pyserial requests
mkdir -p "$DEST" && cd "$DEST"
if [ ! -d nrf ]; then
  west init -m https://github.com/nrfconnect/sdk-nrf --mr v2.5.1 .
  west update --narrow -o=--depth=1
fi
if [ ! -d zephyr-sdk-$SDK ]; then
  curl -fsSLO https://github.com/zephyrproject-rtos/sdk-ng/releases/download/v$SDK/zephyr-sdk-${SDK}_linux-x86_64_minimal.tar.xz
  curl -fsSLO https://github.com/zephyrproject-rtos/sdk-ng/releases/download/v$SDK/toolchain_linux-x86_64_arm-zephyr-eabi.tar.xz
  tar xf zephyr-sdk-${SDK}_linux-x86_64_minimal.tar.xz
  tar xf toolchain_linux-x86_64_arm-zephyr-eabi.tar.xz -C zephyr-sdk-$SDK
  (cd zephyr-sdk-$SDK && ./setup.sh -t arm-zephyr-eabi -c)
fi
cat > env.sh <<ENV
export ZEPHYR_TOOLCHAIN_VARIANT=zephyr
export ZEPHYR_SDK_INSTALL_DIR=$DEST/zephyr-sdk-$SDK
source $DEST/zephyr/zephyr-env.sh
ENV
echo "Done. Also: sudo apt install device-tree-compiler ninja-build cmake. Then: source $DEST/env.sh"
