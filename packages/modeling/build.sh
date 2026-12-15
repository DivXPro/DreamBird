#!/bin/sh
set -eu
cd "$(dirname "$0")"
export RUSTFLAGS="${RUSTFLAGS:-} -C link-arg=--max-memory=268435456"
cargo build --locked --release --target wasm32-unknown-unknown -p modeling-wasm --target-dir target
cp target/wasm32-unknown-unknown/release/modeling_wasm.wasm ../workbench/src/scene/modeling/kernel.wasm
chmod 644 ../workbench/src/scene/modeling/kernel.wasm
