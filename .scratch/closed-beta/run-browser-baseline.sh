#!/bin/sh
set -eu
unset GOLDEN_RECORD GOLDEN_OUTPUT
root=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd)
tmp="$root/.scratch/closed-beta/.baseline-ops-smoke.$$.sh"
trap 'rm -f "$tmp"' EXIT HUP INT TERM
patch -s -o "$tmp" "$root/scripts/ops-smoke.sh" < "$root/.scratch/closed-beta/ops-smoke-extension.patch"
chmod +x "$tmp"
SMOKE_API_PORT=${SMOKE_API_PORT:-3313} \
SMOKE_ADMIN_PORT=${SMOKE_ADMIN_PORT:-3314} \
SMOKE_UI_PORT=${SMOKE_UI_PORT:-3315} \
SMOKE_CONTROL_PORT=${SMOKE_CONTROL_PORT:-3316} \
PLAYWRIGHT_CORE_MODULE=${PLAYWRIGHT_CORE_MODULE:?set path to installed playwright-core index.mjs} \
CHROMIUM_EXECUTABLE_PATH=${CHROMIUM_EXECUTABLE_PATH:?set path to installed Chromium executable} \
    sh "$tmp"
