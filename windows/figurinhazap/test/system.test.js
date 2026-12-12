import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import protobuf from 'protobufjs';
import { proto } from '@whiskeysockets/baileys';
import { loadConfig } from '../src/config.js';
import { run, checkTools, convertMedia, collectMedia, VideoTooLongError } from '../src/media.js';
import { JobQueue, extractMedia, createBot } from '../src/bot.js';
import { attachSound, installSoundStickerEncoder } from '../src/sound-sticker.js';

function fields(bytes) {
  const r = protobuf.Reader.create(bytes), result = new Map();
  while (r.pos < r.len) {
    const tag = r.uint32();
    if ((tag & 7) === 2) result.set(tag >>> 3, r.bytes());
    else if ((tag & 7) === 0) result.set(tag >>> 3, r.uint32());
    else r.skipType(tag & 7);
  }
  return result;
}
test('protocolo de som preserva sticker, áudio, contexto e dispositivo vinculado', () => {
  installSoundStickerEncoder(); installSoundStickerEncoder();
  const normal = { stickerMessage: { url: 'https://example.com/sticker', mimetype: 'image/webp', width: 512, height: 512 } };
  assert.equal(proto.Message.decode(proto.Message.encode(normal).finish()).stickerMessage.width, 512);
  const message = attachSound({ ...normal, messageContextInfo: { messageSecret: Buffer.from('secret') } }, { url: 'https://example.com/audio', mimetype: 'audio/ogg; codecs=opus', seconds: 7 });
  const encoded = fields(proto.Message.encode(message).finish());
  assert.ok(encoded.has(35)); assert.ok(!encoded.has(26));
  const stickerBytes = fields(fields(encoded.get(134)).get(1)).get(26);
  assert.equal(proto.Message.StickerMessage.decode(stickerBytes).width, 512);
  const stickerFields = fields(stickerBytes);
  assert.equal(stickerFields.get(24), 0);
  assert.equal(proto.Message.AudioMessage.decode(stickerFields.get(26)).mimetype, 'audio/ogg; codecs=opus');
  const dsm = proto.Message.encode({ deviceSentMessage: { destinationJid: '1@s.whatsapp.net', message } }).finish();
  assert.ok(fields(fields(fields(dsm).get(31)).get(2)).has(134));
});
test('download interrompe acima do limite; fila limita trabalho e sobrevive a erro', async () => {
  await assert.rejects(collectMedia(Readable.from([Buffer.alloc(3), Buffer.alloc(3)]), 5), /limite/);
  const queue = new JobQueue(1);
  let release;
  const a = queue.add(() => new Promise(resolve => { release = resolve; }));
  assert.equal(queue.add(async () => {}), null);
  await Promise.resolve(); release(); await a; await queue.drain();
  await assert.rejects(queue.add(async () => { throw new Error('teste'); }));
  await queue.drain(); assert.equal(queue.size, 0);
  await queue.add(async () => 42); await queue.drain();
});
test('ignora visualização única e desembrulha mensagens temporárias', () => {
  assert.equal(extractMedia({ ephemeralMessage: { message: { viewOnceMessageV2: { message: { imageMessage: {} } } } } }), null);
  assert.equal(extractMedia({ imageMessage: { viewOnce: true } }), null);
  assert.equal(extractMedia({ ephemeralMessage: { message: { imageMessage: { mimetype: 'image/jpeg' } } } }).type, 'image');
  assert.throws(() => loadConfig({ MAX_QUEUE: '-1' }));
});
test('bot ignora mensagens próprias, grupos e duplicatas; orienta qualquer texto', async () => {
  const sent = []; const socket = { sendMessage: async (...args) => sent.push(args) };
  const logger = { debug() {}, error() {}, info() {}, warn() {} };
  const bot = createBot(loadConfig({ COOLDOWN_SECONDS: '0' }), logger, () => socket);
  const msg = { key: { remoteJid: '123@s.whatsapp.net', id: 'one' }, message: { conversation: 'Oi, como faço uma figurinha?' } };
  await bot.handle(msg); await bot.handle(msg);
  await bot.handle({ ...msg, key: { ...msg.key, id: 'two', fromMe: true } });
  await bot.handle({ ...msg, key: { ...msg.key, remoteJid: '123@g.us' } });
  assert.equal(sent.length, 1); assert.match(sent[0][1].text, /7 segundos/);
});
test('bot avisa vídeo longo e anuncia criação antes de enviar figurinha', async () => {
  const sent = []; let downloaded = 0;
  const socket = { sendMessage: async (_, content) => sent.push(content) };
  const logger = { debug() {}, error() {}, info() {}, warn() {} };
  const bot = createBot(loadConfig({ COOLDOWN_SECONDS: '0' }), logger, () => socket, {
    download: async () => { downloaded++; return Readable.from([Buffer.from('video')]); },
    convert: async (_, __, ___, onCreating) => { await onCreating(); return { sticker: Buffer.from('webp'), animated: true }; },
  });
  const message = seconds => ({ key: { remoteJid: '123@s.whatsapp.net', id: String(seconds) }, message: { videoMessage: { seconds } } });
  await bot.handle(message(9));
  assert.match(sent[0].text, /mais de 7 segundos/); assert.equal(downloaded, 0);
  await bot.handle(message(7)); await bot.queue.drain();
  assert.match(sent[1].text, /criando sua figurinha/); assert.ok(sent[2].sticker);
  const fallback = createBot(loadConfig({ COOLDOWN_SECONDS: '0' }), logger, () => socket, {
    download: async () => Readable.from([Buffer.from('video')]),
    convert: async () => { throw new VideoTooLongError(); },
  });
  await fallback.handle(message(0)); await fallback.queue.drain();
  assert.match(sent.at(-1).text, /mais de 7 segundos/);
});
test('FFmpeg real: PNG e JPEG sem bordas, recusa de vídeo longo e vídeo de 7s com Opus, vídeo curto sem som e mídia corrompida', { timeout: 120000 }, async () => {
  const config = loadConfig(); await checkTools(config);
  const dir = await mkdtemp(path.join(tmpdir(), 'figurinha-test-'));
  try {
    const image = path.join(dir, 'photo.png');
    const video = path.join(dir, 'video.mp4');
    const short = path.join(dir, 'short.mp4');
    await run(config.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=720x480', '-frames:v', '1', image]);
    const photo = await convertMedia(await readFile(image), 'image', config);
    assert.ok(photo.sticker.length < 100000); assert.equal(photo.audio, undefined);
    const output = path.join(dir, 'result.webp'); await writeFile(output, photo.sticker);
    const info = JSON.parse(await run(config.ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', output]));
    assert.equal(info.streams[0].width, 512); assert.equal(info.streams[0].height, 512);
    // Decodificar os pixels garante que nenhuma margem transparente foi adicionada.
    for (const extension of ['png', 'jpg']) {
      const source = path.join(dir, `solid.${extension}`);
      await run(config.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=480x720', '-frames:v', '1', source]);
      const result = await convertMedia(await readFile(source), 'image', config);
      const webp = path.join(dir, `solid-${extension}.webp`);
      const raw = path.join(dir, `solid-${extension}.rgba`);
      await writeFile(webp, result.sticker);
      await run(config.ffmpeg, ['-v', 'error', '-i', webp, '-f', 'rawvideo', '-pix_fmt', 'rgba', raw]);
      const pixels = await readFile(raw);
      assert.equal(pixels.length, 512 * 512 * 4);
      for (const offset of [0, (511 * 4), (512 * 511 * 4), pixels.length - 4]) {
        assert.equal(pixels[offset + 3], 255);
        assert.ok(pixels[offset] > 200 && pixels[offset + 1] < 30 && pixels[offset + 2] < 30);
      }
    }
    await run(config.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '9', '-c:v', 'libx264', '-c:a', 'aac', video]);
    let longStarted = false;
    await assert.rejects(convertMedia(await readFile(video), 'video', config, async () => { longStarted = true; }), VideoTooLongError);
    assert.equal(longStarted, false);
    const accepted = path.join(dir, 'accepted.mp4');
    await run(config.ffmpeg, ['-v', 'error', '-i', video, '-t', '7', '-c:v', 'libx264', '-c:a', 'aac', accepted]);
    const animated = await convertMedia(await readFile(accepted), 'video', config);
    assert.equal(animated.duration, 7); assert.ok(animated.sticker.length <= 500000); assert.ok(animated.audio);
    // WebP animado: ANMF contém duração em milissegundos nos bytes 12..14 do payload.
    let total = 0, frames = 0;
    for (let pos = 12; pos + 8 <= animated.sticker.length;) {
      const tag = animated.sticker.toString('ascii', pos, pos + 4), size = animated.sticker.readUInt32LE(pos + 4);
      if (tag === 'ANMF') { total += animated.sticker.readUIntLE(pos + 20, 3); frames++; }
      pos += 8 + size + (size % 2);
    }
    assert.ok(frames > 1); assert.ok(total <= 7100 && total >= 6800, `duração ${total}ms`);
    const audioFile = path.join(dir, 'audio.ogg'); await writeFile(audioFile, animated.audio);
    const audioInfo = JSON.parse(await run(config.ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', audioFile]));
    assert.equal(audioInfo.streams.length, 1); assert.equal(audioInfo.streams[0].codec_name, 'opus');
    assert.ok(Number(audioInfo.format.duration) < 7.1);
    await run(config.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:size=160x120:rate=10', '-t', '1.5', '-c:v', 'libx264', short]);
    const shortResult = await convertMedia(await readFile(short), 'video', config);
    assert.ok(shortResult.duration < 2); assert.equal(shortResult.audio, undefined);
    await assert.rejects(convertMedia(Buffer.from('arquivo inválido'), 'image', config));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
