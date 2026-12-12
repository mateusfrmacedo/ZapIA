import test from 'node:test';
import assert from 'node:assert/strict';
import { videoURL } from '../src/download.js';
import { downloadVideo } from '../src/download.js';
import { run } from '../src/media.js';
import { loadConfig } from '../src/config.js';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
test('somente links HTTPS dos serviços de vídeo previstos são aceitos', () => {
  assert.equal(videoURL('baixar https://youtu.be/abc'), 'https://youtu.be/abc');
  assert.equal(videoURL('https://www.instagram.com/reel/123'), 'https://www.instagram.com/reel/123');
  for (const url of ['file:///etc/passwd', 'http://youtu.be/a', 'https://localhost/a', 'https://youtube.com.evil.com/a', 'https://user:pass@youtube.com/a']) assert.equal(videoURL(url), null);
});
test('yt-dlp e FFmpeg distribuídos baixam um MP4 real sem instalação externa', { skip: !process.env.YTDLP_PATH, timeout: 120000 }, async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'download-smoke-'));
  const config = loadConfig();
  let server;
  try {
    const file = path.join(dir, 'sample.mp4');
    await run(config.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=128x128:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
    const bytes = await readFile(file);
    server = createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': bytes.length }); res.end(bytes); });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const result = await downloadVideo(`http://127.0.0.1:${server.address().port}/sample.mp4`, config);
    assert.deepEqual(result.video, bytes);
    assert.equal(result.mimetype, 'video/mp4');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
