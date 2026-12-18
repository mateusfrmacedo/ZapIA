# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS bridge-build
WORKDIR /app/bridge
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git \
    && rm -rf /var/lib/apt/lists/* \
    && git config --system url.https://github.com/.insteadOf ssh://git@github.com/
COPY bridge/package.json bridge/package-lock.json ./
# The bridge uses the system FFmpeg in this image; don't fetch redundant binaries.
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY bridge/tsconfig.json ./
COPY bridge/src ./src
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim
ENV NODE_ENV=production \
    ZAPIA_DATA_DIR=/data \
    ZAPIA_VIDEO_PYTHON=/opt/zapia-python/bin/python \
    ZAPIA_FFMPEG_PATH=/usr/bin/ffmpeg \
    ZAPIA_FFPROBE_PATH=/usr/bin/ffprobe \
    PYTHONDONTWRITEBYTECODE=1
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg python3 python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/zapia-python \
    && install -d -m 0700 -o node -g node /data
WORKDIR /app/bridge
COPY video-service/requirements.txt /app/video-service/requirements.txt
RUN /opt/zapia-python/bin/python -m pip install --no-cache-dir -r /app/video-service/requirements.txt
COPY video-service /app/video-service
COPY --from=bridge-build /app/bridge/package.json ./package.json
COPY --from=bridge-build /app/bridge/node_modules ./node_modules
COPY --from=bridge-build /app/bridge/dist ./dist
USER node
CMD ["node", "dist/cli.js", "start"]
