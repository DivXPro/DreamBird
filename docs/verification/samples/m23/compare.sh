#!/bin/sh
# Run from repository root. Both builds use the same lockfile-pinned toolchain
# dependencies and the same temporary target directory.
set -eu
WORK="$(mktemp -d "${TMPDIR:-/tmp}/m23-compare.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
export CARGO_TARGET_DIR="$WORK/target"
for VERSION in v2.1.0 current; do
  echo "$VERSION"
  mkdir -p "$WORK/$VERSION/packages/modeling"
  if [ "$VERSION" = current ]; then
    cp -R packages/modeling/Cargo.toml packages/modeling/Cargo.lock packages/modeling/crates "$WORK/$VERSION/packages/modeling/"
  else
    git archive "$VERSION" packages/modeling/Cargo.toml packages/modeling/Cargo.lock packages/modeling/crates | tar -x -C "$WORK/$VERSION"
  fi
  MODEL="$WORK/$VERSION/packages/modeling"
  mkdir -p "$MODEL/crates/modeling-core/examples"
  cp docs/verification/samples/m23/grid.rs "$MODEL/crates/modeling-core/examples/grid.rs"
  cargo run --locked --release --manifest-path "$MODEL/Cargo.toml" -p modeling-core --example grid
done
