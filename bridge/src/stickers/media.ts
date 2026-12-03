// Adaptado de figurinhaZap (MIT), Mateus Freitas, 2026. Ver THIRD_PARTY_NOTICES.md.
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

export function run(binary: string, args: string[], timeout = 45000): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', expired = false;
    const timer = setTimeout(() => { expired = true; child.kill('SIGKILL'); }, timeout);
    child.stdout.on('data', b => { out = (out + b).slice(-1024 * 1024); });
    child.stderr.on('data', b => { err = (err + b).slice(-4000); });
    child.once('error', e => { clearTimeout(timer); reject(e); });
    child.once('close', code => {
      clearTimeout(timer);
      if (expired) reject(new Error('Tempo de conversão excedido. Tente uma mídia menor.'));
      else if (code !== 0) reject(new Error(`${binary} falhou (${code}): ${err}`));
      else resolve(out);
    });
  });
}
export async function checkTools(config: MediaConfig) {
  await run(config.ffprobe, ['-version']);
  const encoders = await run(config.ffmpeg, ['-hide_banner', '-encoders']);
  for (const encoder of ['libwebp', 'libwebp_anim', 'libopus']) {
    if (!encoders.includes(encoder)) throw new Error(`FFmpeg precisa do encoder ${encoder}`);
  }
}

// Download em stream para interromper mídias acima do limite antes de gravá-las.
export async function collectMedia(stream: AsyncIterable<Uint8Array> & { destroy?: () => void }, maxBytes: number) {
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > maxBytes) throw new Error('Arquivo acima do limite configurado. Envie uma mídia menor.');
      chunks.push(chunk);
    }
    if (!size) throw new Error('A mídia recebida está vazia.');
    return Buffer.concat(chunks, size);
  } finally { stream.destroy?.(); }
}

export class VideoTooLongError extends Error {
  constructor() {
    super('O vídeo tem mais de 7 segundos. Corte para no máximo 7 segundos e envie novamente.');
    this.name = 'VideoTooLongError';
  }
}

export async function convertMedia(buffer: Buffer, type: "image" | "video", config: MediaConfig, onCreating = async () => {}) {
  if (!['image', 'video'].includes(type)) throw new Error('Tipo de mídia inválido');
  if (buffer.length > config.maxBytes) throw new Error('Arquivo acima do limite configurado');
  const dir = await mkdtemp(path.join(tmpdir(), 'bot-figurinha-'));
  try {
    const input = path.join(dir, 'input');
    const output = path.join(dir, 'sticker.webp');
    await writeFile(input, buffer, { mode: 0o600 });
    const probe = JSON.parse(await run(config.ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', input]));
    const visual = probe.streams.find((s: { codec_type: string; width: number; height: number; duration?: string }) => s.codec_type === 'video');
    if (!visual || visual.width * visual.height > 40000000) throw new Error('Imagem/vídeo inválido ou resolução excessiva.');
    const animated = type === 'video';
    const duration = animated ? Number(visual.duration ?? probe.format.duration) : 0;
    if (animated && (!Number.isFinite(duration) || duration <= 0)) throw new Error('Não foi possível identificar a duração do vídeo.');
    if (animated && duration > 7) throw new VideoTooLongError();
    await onCreating();
    const limit = animated ? 500000 : 100000;
    const attempts = animated ? [[12, 60], [10, 40], [8, 25], [6, 12], [4, 5]] : [[1, 85], [1, 65], [1, 40], [1, 20], [1, 5]];
    let sticker;
    const hasAudio = animated && config.audioMode !== 'off' && probe.streams.some((s: { codec_type: string }) => s.codec_type === 'audio');
    const audioFile = path.join(dir, 'audio.ogg');
    let firstAttempt = true;
    for (const [fps, quality] of attempts) {
      const filter = animated
        ? `fps=${fps},scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,setsar=1`
        : 'scale=512:512:force_original_aspect_ratio=increase:flags=lanczos,crop=512:512,format=rgba,setsar=1';
      await run(config.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-threads', '1', '-i', input,
        '-map', '0:v:0', ...(animated ? ['-t', String(duration)] : ['-frames:v', '1']),
        '-vf', filter, '-an', '-c:v', animated ? 'libwebp_anim' : 'libwebp', '-threads', '1', '-quality', String(quality), '-compression_level', animated ? '3' : '6', '-loop', '0', output,
        ...(hasAudio && firstAttempt ? ['-map', '0:a:0', '-t', String(duration), '-vn', '-c:a', 'libopus', '-b:a', '32k', '-ac', '1', '-ar', '48000', audioFile] : [])]);
      firstAttempt = false;
      if ((await stat(output)).size <= limit) { sticker = await readFile(output); break; }
    }
    if (!sticker) throw new Error('Não foi possível comprimir essa mídia. Tente um vídeo com menos movimento.');
    const audio = hasAudio ? await readFile(audioFile) : undefined;
    return { sticker, audio, animated, duration };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export type MediaConfig = { ffmpeg: string; ffprobe: string; maxBytes: number; audioMode: "native" | "off" | "separate" };
