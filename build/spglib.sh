#!/usr/bin/env bash
# Rebuild with Zig 0.14.1 and an unpacked spglib v2.8.0 source tree.
set -eu
src=${1:?provide the spglib v2.8.0 source directory}
sed -e 's/@Spglib_VERSION_MAJOR@/2/g' -e 's/@Spglib_VERSION_MINOR@/8/g' \
    -e 's/@Spglib_VERSION_PATCH@/0/g' -e 's/@Spglib_VERSION[^@]*@/2.8.0/g' \
    -e 's/@Spglib_COMMIT@/3ebd8ac/g' "$src/src/version.h.in" > "$src/src/version.h"
zig cc -target wasm32-wasi -O3 -g0 -Wl,--strip-debug -mexec-model=reactor -I"$src/include" \
    -Wl,--export=analyze -Wl,--export=release -Wl,--export=malloc -Wl,--export=free \
    -Wl,-z,stack-size=4194304 build/spglib.c "$src"/src/*.c -o lib/vendor/spglib.wasm
cp "$src/COPYING" lib/vendor/spglib.LICENSE
