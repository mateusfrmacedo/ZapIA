#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ZIP="${1:-$ROOT/dist-mac/ZapIA-apple-silicon.zip}"
RUNTIME="$(mktemp -d /tmp/zapia-mlx-package.XXXXXX)"
trap 'rm -rf "$RUNTIME"' EXIT
ditto -x -k "$ZIP" "$RUNTIME"
cd "$ROOT/bridge"
node --import tsx scripts/smoke-local-mlx.ts "$RUNTIME/ZapIA.app"
