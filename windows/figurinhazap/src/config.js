import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
export function loadConfig(env = process.env) {
  const integer = (key, fallback, min, max) => {
    const n = Number(env[key] ?? fallback);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${key}: informe um inteiro entre ${min} e ${max}`);
    return n;
  };
  const audioMode = env.AUDIO_MODE || 'native';
  if (!['native', 'separate', 'off'].includes(audioMode)) throw new Error('AUDIO_MODE deve ser native, separate ou off');
  if (env.ALLOW_GROUPS && !['true', 'false'].includes(env.ALLOW_GROUPS)) throw new Error('ALLOW_GROUPS deve ser true ou false');
  return {
    ytdlp: env.YTDLP_PATH || 'yt-dlp', audioMode, allowGroups: env.ALLOW_GROUPS === 'true',
    allowedJids: new Set((env.ALLOWED_JIDS || '').split(',').map(s => s.trim()).filter(Boolean)),
    maxBytes: integer('MAX_MEDIA_MB', 20, 1, 50) * 1024 * 1024,
    maxQueue: integer('MAX_QUEUE', 10, 1, 100), cooldownMs: integer('COOLDOWN_SECONDS', 5, 0, 3600) * 1000,
    authDir: path.resolve(env.AUTH_DIR || '.auth'), ffmpeg: env.FFMPEG_PATH || require('ffmpeg-static') || 'ffmpeg',
    ffprobe: env.FFPROBE_PATH || require('@ffprobe-installer/ffprobe').path, logLevel: env.LOG_LEVEL || 'info',
  };
}
