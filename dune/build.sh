#!/bin/sh
# Rebuilds public/dune.wasm (needs clang with the wasm32 target)
cd "$(dirname "$0")" && clang --target=wasm32 -O3 -ffast-math -msimd128 -mbulk-memory -nostdlib -ffreestanding -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=65536 -o ../public/dune.wasm dune.c
