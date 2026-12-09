#!/usr/bin/env bash
# The app's own lens: glyphOS's shell in WebAssembly (clang, wasm32-wasi), into static/lens.wasm.
# Needs clang with the wasm32 target and wasi-libc (macOS: brew install llvm wasi-libc).
set -euo pipefail
cd "$(dirname "$0")"
ROOT=../..
CC=${CC:-clang}
SYSROOT=${WASI_SYSROOT:-}
[ -z "$SYSROOT" ] && for d in /usr /opt/homebrew/share/wasi-sysroot /usr/local/share/wasi-sysroot; do
  [ -f "$d/include/wasm32-wasi/stdio.h" ] || [ -f "$d/include/stdio.h" -a -d "$d/lib/wasm32-wasi" ] && { SYSROOT=$d; break; }
done
"$CC" --target=wasm32-wasi ${SYSROOT:+--sysroot=$SYSROOT} -O2 -std=c11 -DSHELL_INSTANCES=1 \
  -nostartfiles -Wl,--no-entry -Wl,--export=malloc -Wl,--initial-memory=4194304 -Wl,--max-memory=33554432 \
  -o ../static/lens.wasm lens.c \
  $ROOT/shell/system.c $ROOT/shell/lang.c $ROOT/shell/shell.c $ROOT/shell/gx_text.c $ROOT/shell/buffers.c $ROOT/shell/fonts_inter.c \
  $ROOT/shell/gesture.c $ROOT/core/gx_expr.c $ROOT/core/gx_list.c $ROOT/core/gx_build.c -lm
echo "lens.wasm: $(wc -c < ../static/lens.wasm) bytes"
