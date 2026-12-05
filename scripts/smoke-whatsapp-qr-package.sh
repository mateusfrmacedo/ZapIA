#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ZIP="${1:-$ROOT/dist-mac/ZapIA-apple-silicon.zip}"
RUNTIME="$(mktemp -d /tmp/zapia-qr-package.XXXXXX)"
trap 'rm -rf "$RUNTIME"' EXIT
ditto -x -k "$ZIP" "$RUNTIME"
APP="$RUNTIME/ZapIA.app/Contents"
# An anonymous temporary session; the QR is neither printed nor scanned.
"$APP/Helpers/node" "$ROOT/bridge/scripts/smoke-whatsapp-qr.mjs" \
  --bridge "$APP/Resources/bridge" --proxy-from-env
