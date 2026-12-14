# SPDX-License-Identifier: GPL-3.0-or-later
#
# glyphOS firmware for the Even Realities G1, application core.
#
#   west build -b nrf5340dk_nrf5340_cpuapp firmware
#
# Builds MCUboot (not shipped: the glasses keep theirs), this image and the
# network core image (net_core/: the reconstructed G1 network core, Bluetooth
# controller and the ESB link between the arms), and packages the two images
# in build/zephyr/dfu_application.zip.
cmake_minimum_required(VERSION 3.20.0)

# Adds net_core/ as the network core child image (cmake/modules/mcuboot).
list(APPEND MODULE_EXT_ROOT ${CMAKE_CURRENT_SOURCE_DIR}/cmake)
set(DTS_ROOT ${CMAKE_CURRENT_SOURCE_DIR})
find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})

set(_ncs "${NCS_VERSION_MAJOR}.${NCS_VERSION_MINOR}.${NCS_VERSION_PATCH}")
if(NOT _ncs VERSION_EQUAL 2.5.1)
  message(FATAL_ERROR "glyphOS builds with nRF Connect SDK 2.5.1, found ${_ncs}")
endif()

project(glyphos)

# The bridge (src/bridge.c says why): updates only, a third of the size.
#   scripts/build.sh bridge
if(GLYPHOS_BRIDGE)
target_sources(app PRIVATE
  src/bridge.c
  src/board.c
  src/recovery.c
  src/netlink.c
  src/debug.c
  src/smp_diag.c
)
target_include_directories(app PRIVATE src ${CMAKE_CURRENT_SOURCE_DIR}/../shell)
else()
set(GX ${CMAKE_CURRENT_SOURCE_DIR}/..)
target_sources(app PRIVATE
  src/main.c
  src/board.c
  src/display.c
  src/touch.c
  src/aw9320x/aw9320x.c
  src/imu.c
  src/headcal.c
  src/recovery.c
  src/light.c
  src/prefs.c
  src/mic.c
  src/ancs.c
  src/cts.c
  src/radio.c
  src/netlink.c
  src/lens.c
  src/server.c
  src/link.c
  src/debug.c
  src/smp_diag.c
  ${GX}/core/gx_expr.c
  ${GX}/core/gx_list.c
  ${GX}/core/gx_build.c
  ${GX}/shell/shell.c
  ${GX}/shell/gx_text.c
  ${GX}/shell/splash.c
  ${GX}/shell/buffers.c
  ${GX}/shell/fonts_inter.c
  ${GX}/shell/gesture.c
  ${GX}/shell/system.c
  ${GX}/shell/lang.c
)
target_include_directories(app PRIVATE src ${GX}/core ${GX}/shell)
# The renderer is bit-exact with Glyph's TypeScript only without fused multiply-add.
target_compile_options(app PRIVATE -ffp-contract=off)
target_compile_definitions(app PRIVATE GX_CUSTOM_ALLOC GLYPHOS_LIST_DYNAMIC GX_MAX_RESOURCES=256)
endif()
