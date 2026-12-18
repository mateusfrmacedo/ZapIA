#!/bin/bash
# Double-click in Finder. Run only from this copy of the ZapIA repository.
set -euo pipefail
cd -P -- "$(dirname -- "${BASH_SOURCE[0]}")"
# Terminal launched by Finder may not inherit the interactive shell's PATH.
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
# Homebrew’s regular ffmpeg can omit libwebp. Prefer ffmpeg-full when present.
for prefix in /opt/homebrew /usr/local; do
  if [ -x "$prefix/opt/ffmpeg-full/bin/ffmpeg" ]; then
    export PATH="$prefix/opt/ffmpeg-full/bin:$PATH"
    break
  fi
done
umask 077

die() { printf '\nZapIA: %s\n' "$*" >&2; exit 1; }
mode=start
if [ "${1:-}" = "--doctor" ] && [ "$#" -eq 1 ]; then
  mode=doctor
elif [ "$#" -ne 0 ]; then
  die "Use sem argumentos para iniciar ou use --doctor."
fi

[ -f bridge/package-lock.json ] && [ -f video-service/requirements.txt ] \
  || die "Mantenha este atalho na pasta do ZapIA Terminal."
command -v node >/dev/null && command -v npm >/dev/null \
  || die "Instale Node.js 24 LTS antes de abrir novamente."
node -e 'const [major,minor]=process.versions.node.split(".").map(Number);process.exit(major>22||(major===22&&minor>=13)?0:1)' \
  || die "É necessário Node.js 22.13 ou mais recente."
command -v git >/dev/null || die "Instale o Git antes de abrir novamente."

if [ ! -f .env ]; then
  # Noclobber prevents replacing a file created by another process.
  (set -o noclobber; cat .env.example > .env) || die "Não consegui criar .env. Verifique a pasta."
  printf '%s\n' "Criei .env nesta pasta. Preencha OPENROUTER_API_KEY para ativar o DeepSeek."
fi

if [ ! -f bridge/node_modules/typescript/bin/tsc ] \
  || ! cmp -s bridge/package-lock.json bridge/node_modules/.zapia-package-lock; then
  printf '%s\n' "Preparando dependências do ZapIA…"
  npm --prefix bridge ci --ignore-scripts --no-audit --no-fund
  cp bridge/package-lock.json bridge/node_modules/.zapia-package-lock
fi

if ! node --env-file=.env -e 'process.exit(process.env.ZAPIA_VIDEO_PYTHON?.trim()?0:1)'; then
  if [ ! -x .venv/bin/python ]; then
    command -v python3 >/dev/null || die "Instale Python 3.12 antes de abrir novamente."
    python3 -c 'import sys; raise SystemExit(sys.version_info < (3,10))' \
      || die "É necessário Python 3.10 ou mais recente."
    python3 -m venv .venv
  fi
  if ! cmp -s video-service/requirements.txt .venv/.zapia-video-requirements; then
    printf '%s\n' "Preparando o serviço de vídeo…"
    .venv/bin/python -m pip install --disable-pip-version-check -r video-service/requirements.txt
    cp video-service/requirements.txt .venv/.zapia-video-requirements
  fi
  export ZAPIA_VIDEO_PYTHON="$PWD/.venv/bin/python"
fi

npm --prefix bridge run build
node --env-file=.env bridge/dist/cli.js doctor \
  || die "Confira os itens acima. No Mac com Homebrew, rode: brew install ffmpeg-full"
[ "$mode" = "doctor" ] && exit 0
exec node --env-file=.env bridge/dist/cli.js start
