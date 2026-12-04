#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ZIP="${1:-$ROOT/dist-mac/ZapIA-apple-silicon.zip}"
RUNTIME="$(mktemp -d /tmp/zapia-download-package.XXXXXX)"
trap 'rm -rf "$RUNTIME"' EXIT
ditto -x -k "$ZIP" "$RUNTIME"
RESOURCES="$RUNTIME/ZapIA.app/Contents/Resources"
DOWNLOAD_TEST_FFMPEG="$(cd "$ROOT/bridge" && node -p 'require("ffmpeg-static")')"
DOWNLOAD_TEST_FFPROBE="$(cd "$ROOT/bridge" && node -p 'require("@ffprobe-installer/ffprobe").path')"
PYTHONPATH="$RESOURCES/mlx-packages" PYTHONDONTWRITEBYTECODE=1 \
  DOWNLOAD_TEST_FFMPEG="$DOWNLOAD_TEST_FFMPEG" DOWNLOAD_TEST_FFPROBE="$DOWNLOAD_TEST_FFPROBE" \
  DOWNLOAD_TEST_NODE="$RUNTIME/ZapIA.app/Contents/Helpers/node" \
  "$RESOURCES/python/bin/python3.12" "$RESOURCES/video-service/test_worker.py"
