#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ZIP="${1:-$ROOT/dist-mac/ZapIA-apple-silicon.zip}"
RUNTIME="$(mktemp -d /tmp/zapia-rembg-package.XXXXXX)"
trap 'rm -rf "$RUNTIME"' EXIT
ditto -x -k "$ZIP" "$RUNTIME"
RESOURCES="$RUNTIME/ZapIA.app/Contents/Resources"
test -s "$RESOURCES/rembg-models/u2net.onnx"
test ! -e "$RESOURCES/bridge/dist/images/comfyImageEngine.js"
PYTHONPATH="$RESOURCES/mlx-packages" PYTHONDONTWRITEBYTECODE=1 NUMBA_DISABLE_JIT=1 \
  NUMBA_CACHE_DIR="$RUNTIME/numba-cache" REMBG_TEST_MODEL="$RESOURCES/rembg-models/u2net.onnx" \
  "$RESOURCES/python/bin/python3.12" "$RESOURCES/rembg-service/test_worker.py"
