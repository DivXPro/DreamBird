#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
git archive HEAD | docker run --rm -i --shm-size=2g \
  -e PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium \
  -e LIBGL_ALWAYS_SOFTWARE=1 -e DREAMBIRD_TEST_PORT=25379 \
  -e DREAMBIRD_BRIDGE_PORT=24687 -e DREAMBIRD_BROWSER_TEST_PORT=25200 \
  -e STUDIO_DEMO_STATE_FILE=/repo/.tmp/db01/state.json \
  -w /repo node:24-trixie bash -euo pipefail -c '
    tar -xf -
    mkdir -p .tmp/db01
    apt-get update -qq
    apt-get install -y --no-install-recommends chromium fonts-liberation fonts-dejavu-core fonts-noto-cjk fonts-noto-core fonts-noto-color-emoji
    chromium --version
    npm install -g pnpm@10.34.7
    pnpm install --frozen-lockfile
    pnpm run build:ts
    pnpm --filter @dreamerbird/workbench-bridge build:ts
    pnpm --filter @dreamerbird/dataverse --filter @dreamerbird/utils --filter @dreamerbird/saaz --filter @dreamerbird/react --filter @dreamerbird/r3f run build:js
    pnpm --filter @dreamerbird/core build
    pnpm --filter @dreamerbird/workbench build:scene
    result=0
    pnpm test:scenes || result=1
    pnpm test:browser || result=1
    exit "$result"
  '
