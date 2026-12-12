import { mkdtemp, readdir, stat, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from './media.js';

export function videoURL(text) {
  const match = text.match(/https:\/\/[^\s<>]+/i);
  if (!match) return null;
  try {
    const url = new URL(match[0]);
    if (url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase().replace(/^www\./, '');
    return ['youtube.com', 'youtu.be', 'instagram.com', 'tiktok.com', 'vm.tiktok.com', 'twitter.com', 'x.com', 'facebook.com', 'fb.watch', 'vimeo.com'].includes(host) ? url.href : null;
  } catch { return null; }
}

export async function downloadVideo(url, config) {
  const dir = await mkdtemp(path.join(tmpdir(), 'figurinhazap-video-'));
  try {
    await run(config.ytdlp, ['--ignore-config', '--no-playlist', '--no-progress', '--no-warnings',
      '--max-filesize', '45M', '--socket-timeout', '20', '--retries', '1',
      '--ffmpeg-location', path.dirname(config.ffmpeg),
      '--js-runtimes', `node:${process.execPath}`, '--remote-components', 'ejs:github',
      '-f', 'best[ext=mp4][filesize<45M]/best[ext=mp4]/best',
      '-o', path.join(dir, 'video.%(ext)s'), '--', url], 120000);
    const files = (await readdir(dir)).filter(f => !f.endsWith('.part') && !f.endsWith('.ytdl'));
    if (files.length !== 1) throw new Error('O site não retornou um vídeo disponível.');
    const file = path.join(dir, files[0]);
    if ((await stat(file)).size > 45 * 1024 * 1024) throw new Error('O vídeo excede 45 MB.');
    return { video: await readFile(file), mimetype: files[0].endsWith('.mp4') ? 'video/mp4' : 'application/octet-stream' };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
