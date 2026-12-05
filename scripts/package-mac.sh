#!/usr/bin/env bash
# Build a self-contained Apple Silicon app and a drag-to-Applications disk image.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUTPUT="${1:-$ROOT/dist-mac}"
mkdir -p "$OUTPUT"
OUTPUT="$(cd "$OUTPUT" && pwd)"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/zapia-package.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
NODE="$(command -v node)"
node -e 'require("node:sqlite")'
(cd "$ROOT/bridge" && npm ci && npm run build && npm test)
xcodebuild -project "$ROOT/ZapIA/ZapIA.xcodeproj" -scheme ZapIA \
  -configuration Release -derivedDataPath "$ROOT/.derivedData" \
  -destination 'generic/platform=macOS' ARCHS=arm64 CODE_SIGNING_ALLOWED=NO build
APP="$STAGE/ZapIA.app"
ditto "$ROOT/.derivedData/Build/Products/Release/ZapIA.app" "$APP"
RESOURCES="$APP/Contents/Resources"
mkdir -p "$APP/Contents/Helpers" "$RESOURCES/bridge"
if lipo -info "$NODE" | grep -q 'Architectures in the fat file'; then
  lipo "$NODE" -thin arm64 -output "$APP/Contents/Helpers/node"
else
  lipo "$NODE" -verify_arch arm64
  cp "$NODE" "$APP/Contents/Helpers/node"
fi
chmod +x "$APP/Contents/Helpers/node"
# The packaged app must resolve its own resources, never a developer's checkout.
rm -f "$RESOURCES/bridge-root.txt"
cp "$ROOT/bridge/package.json" "$ROOT/bridge/package-lock.json" "$RESOURCES/bridge/"
ditto "$ROOT/bridge/dist" "$RESOURCES/bridge/dist"
(cd "$RESOURCES/bridge" && npm ci --omit=dev)
# Preserve attribution and sign the bundled conversion tools for distribution.
cp "$ROOT/THIRD_PARTY_NOTICES.md" "$RESOURCES/THIRD_PARTY_NOTICES.md"
find "$RESOURCES/bridge/node_modules" -type f \( -name ffmpeg -o -name ffprobe \) -exec codesign --force --sign - {} \;
# Include a relocatable Python and production MLX wheels. Only model weights download on first use.
if ! command -v uv >/dev/null 2>&1; then
  echo "Instale uv para empacotar o runtime Qwen/MLX (https://docs.astral.sh/uv/)." >&2
  exit 1
fi
UV_PYTHON_INSTALL_DIR="$STAGE/python-download" uv python install 3.12
PYTHON="$(UV_PYTHON_INSTALL_DIR="$STAGE/python-download" uv python find --managed-python 3.12)"
PYTHON_PREFIX="$(cd "$(dirname "$PYTHON")/.." && pwd)"
ditto "$PYTHON_PREFIX" "$RESOURCES/python"
# Headers and build metadata are not needed by the bundled inference runtime.
rm -rf "$RESOURCES/python/include" "$RESOURCES/python/share" "$RESOURCES/python/lib/pkgconfig"
uv pip install --python "$RESOURCES/python/bin/python3.12" \
  --target "$RESOURCES/mlx-packages" -r "$ROOT/mlx-service/requirements.txt" -r "$ROOT/video-service/requirements.txt" -r "$ROOT/rembg-service/requirements.txt"
"$RESOURCES/python/bin/python3.12" "$ROOT/rembg-service/model.py" "$ROOT/.zapia/rembg-models"
ditto --norsrc "$ROOT/.zapia/rembg-models" "$RESOURCES/rembg-models"
rm -rf "$STAGE/python-download"
# Include the inference service sources; weights stay in Application Support, outside the app.
ditto --norsrc "$ROOT/mlx-service" "$RESOURCES/mlx-service"
ditto --norsrc "$ROOT/video-service" "$RESOURCES/video-service"
ditto --norsrc "$ROOT/rembg-service" "$RESOURCES/rembg-service"
rm -rf "$RESOURCES/rembg-service/__pycache__" "$RESOURCES/rembg-service/tests/__pycache__"
rm -rf "$RESOURCES/video-service/__pycache__"
rm -rf "$RESOURCES/mlx-service/.venv" "$RESOURCES/mlx-service/__pycache__"
# Ad-hoc signature supports local testing. Public distribution requires Developer ID + notarization.
xattr -cr "$APP"
find "$RESOURCES/python" "$RESOURCES/mlx-packages" -type f \( -name '*.so' -o -name '*.dylib' \) -exec codesign --force --sign - {} \;
codesign --force --sign - "$RESOURCES/python/bin/python3.12"
codesign --force --sign - "$APP/Contents/Helpers/node"
codesign --force --sign - "$APP/Contents/Helpers/zapia-apple-engine"
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"
ln -s /Applications "$STAGE/Applications"
cat > "$STAGE/LEIA-ME.txt" <<'TEXT'
ZapIA — macOS 14+ / Apple Silicon

Arraste ZapIA para Aplicativos e abra o app. Node e bridge já estão incluídos.
Em Início, leia o aviso e escaneie o QR pelo WhatsApp > Aparelhos conectados.
Ative Respostas e comandos e escolha as Conversas. Figurinhas não exigem modelo de IA.
Envie uma foto com remover fundo na legenda ou responda à foto com remover fundo.
O PNG transparente chega como arquivo. rembg e U2Net incluídos, sem ComfyUI.

Esta versão de teste tem assinatura ad-hoc e não é notarizada pela Apple.
Em outro Mac, o sistema pode exigir aprovação em Ajustes do Sistema > Privacidade e Segurança.

Apple Intelligence está disponível em Ajustes > Inteligência artificial (macOS 26+).
Python e MLX estão incluídos. Em Ajustes, selecione Qwen e clique em Preparar Qwen.
Na primeira vez, os pesos do modelo são baixados; aguarde o estado Pronto.
Sem modelo pronto, o app não envia mensagens de demonstração aos contatos.
https://github.com/mateusfrmacedo/ZapIA
TEXT
hdiutil create -volname ZapIA -srcfolder "$STAGE" -ov -format UDZO "$OUTPUT/ZapIA-apple-silicon.dmg"
ditto -c -k --keepParent "$APP" "$OUTPUT/ZapIA-apple-silicon.zip"
echo "App empacotado em $OUTPUT"
