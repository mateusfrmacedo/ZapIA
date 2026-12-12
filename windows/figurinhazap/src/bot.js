import { downloadContentFromMessage, normalizeMessageContent, prepareWAMessageMedia, generateWAMessage } from '@whiskeysockets/baileys';
import { collectMedia, convertMedia, VideoTooLongError } from './media.js';
import { downloadVideo, videoURL } from './download.js';
import { attachSound } from './sound-sticker.js';

export const HELP = 'Envie uma imagem ou um vídeo de até 7 segundos para criar uma figurinha. Envie um link do YouTube, Instagram ou TikTok para baixar um vídeo.';

export function extractMedia(message) {
  // Não contornar visualização única, inclusive dentro de mensagens temporárias.
  let cursor = message;
  for (let i = 0; cursor && i < 10; i++) {
    if (cursor.viewOnceMessage || cursor.viewOnceMessageV2 || cursor.viewOnceMessageV2Extension) return null;
    const next = cursor.ephemeralMessage?.message || cursor.documentWithCaptionMessage?.message;
    if (!next) break;
    cursor = next;
  }
  const content = normalizeMessageContent(cursor);
  const media = content?.imageMessage || content?.videoMessage;
  if (!media || media.viewOnce) return null;
  return { media, type: content.imageMessage ? 'image' : 'video' };
}

// Processa uma conversão por vez; fila limitada impede excesso de CPU e memória.
export class JobQueue {
  constructor(max = 10) { this.max = max; this.size = 0; this.tail = Promise.resolve(); }
  add(work) {
    if (this.size >= this.max) return null;
    this.size++;
    const job = this.tail.then(work);
    this.tail = job.catch(() => {}).finally(() => { this.size--; });
    return job;
  }
  async drain() { await this.tail; }
}
function remember(map, key, now, max = 10000) {
  map.delete(key); map.set(key, now);
  if (map.size > max) map.delete(map.keys().next().value);
}

export function createBot(config, logger, getSocket, { download = downloadContentFromMessage, convert = convertMedia } = {}) {
  const queue = new JobQueue(config.maxQueue);
  const seen = new Map(), last = new Map();
  let accepting = true;
  async function sendResult(sock, jid, result, original, mode) {
    const content = { sticker: result.sticker, isAnimated: result.animated };
    if (result.audio && mode === 'native') {
      // Uploads independentes em paralelo; a duração conhecida evita analisar o áudio novamente.
      const [uploaded, message] = await Promise.all([
        prepareWAMessageMedia({ audio: result.audio, mimetype: 'audio/ogg; codecs=opus', ptt: false, seconds: Math.ceil(result.duration) }, { upload: sock.waUploadToServer, logger }),
        generateWAMessage(jid, content, { userJid: sock.user.id, upload: sock.waUploadToServer, logger, quoted: original }),
      ]);
      attachSound(message.message, uploaded.audioMessage);
      await sock.relayMessage(jid, message.message, { messageId: message.key.id });
    } else {
      await sock.sendMessage(jid, content, { quoted: original });
      if (result.audio && mode === 'separate') await sock.sendMessage(jid, { audio: result.audio, mimetype: 'audio/ogg; codecs=opus', ptt: false }, { quoted: original });
    }
  }
  async function handle(message) {
    const jid = message.key?.remoteJid;
    if (!accepting || !jid || message.key.fromMe || !message.message || !message.key.id) return;
    const group = jid.endsWith('@g.us');
    if ((!group && !jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid')) || (group && !config.allowGroups)) return;
    if (config.allowedJids.size && !config.allowedJids.has(jid)) {
      logger.debug({ jid }, 'Conversa fora da lista de acesso'); return;
    }
    const key = `${jid}:${message.key.participant || ''}:${message.key.id}`;
    if (seen.has(key)) return;
    remember(seen, key, Date.now());
    const sock = getSocket(); if (!sock) return;
    const normalized = normalizeMessageContent(message.message);
    const text = (normalized?.conversation || normalized?.extendedTextMessage?.text || '').trim();
    const found = extractMedia(message.message);
    if (!found && !text) return;
    const sender = group ? `${jid}:${message.key.participant}` : jid;
    const now = Date.now();
    if (now - (last.get(sender) || 0) < config.cooldownMs) return;
    remember(last, sender, now);
    const url = !found && videoURL(text);
    if (url) {
      const job = queue.add(async () => {
        try {
          await sock.sendMessage(jid, { text: 'Baixando o vídeo. Aguarde…' }, { quoted: message });
          const result = await downloadVideo(url, config);
          if (getSocket() === sock) await sock.sendMessage(jid, result, { quoted: message });
        } catch (error) {
          logger.warn({ err: error }, 'Falha no download');
          if (getSocket() === sock) await sock.sendMessage(jid, { text: 'Não consegui baixar. Verifique se o link é público e o vídeo tem até 45 MB.' }, { quoted: message });
        }
      });
      if (!job) await sock.sendMessage(jid, { text: 'A fila está cheia. Tente novamente em instantes.' }, { quoted: message });
      return;
    }
    if (!found) { await sock.sendMessage(jid, { text: HELP }, { quoted: message }); return; }
    if (found.type === 'video' && Number(found.media.seconds || 0) > 7) {
      await sock.sendMessage(jid, { text: new VideoTooLongError().message }, { quoted: message }); return;
    }
    if (Number(found.media.fileLength || 0) > config.maxBytes) {
      await sock.sendMessage(jid, { text: `Arquivo grande demais. Limite: ${config.maxBytes / 1048576} MB.` }, { quoted: message }); return;
    }
    const caption = (found.media.caption || '').toLowerCase();
    const mode = caption.includes('!sem-audio') ? 'off' : caption.includes('!audio-separado') ? 'separate' : config.audioMode;
    const job = queue.add(async () => {
      try {
        if (getSocket() !== sock) return;
        const started = performance.now();
        const stream = await download(found.media, found.type, { options: { timeout: 30000 } });
        const bytes = await collectMedia(stream, config.maxBytes);
        const result = await convert(bytes, found.type, { ...config, audioMode: mode }, async () => {
          if (getSocket() !== sock) throw new Error('Conexão encerrada antes da conversão');
          await sock.sendMessage(jid, { text: 'Estou criando sua figurinha. Aguarde um instante…' }, { quoted: message });
        });
        if (getSocket() !== sock) return;
        await sendResult(sock, jid, result, message, mode);
        config.report?.({ type: 'created', milliseconds: Math.round(performance.now() - started) });
        logger.info({ type: found.type, bytes: result.sticker.length, audio: Boolean(result.audio) }, 'Figurinha enviada');
      } catch (error) {
        logger.error({ err: error }, 'Falha ao criar/enviar figurinha');
        if (getSocket() === sock) {
          await sock.sendMessage(jid, { text: error instanceof VideoTooLongError ? error.message : 'Não consegui converter/enviar essa mídia. Tente um arquivo menor ou outro vídeo. Se o problema for o som, envie com a legenda !audio-separado.' }, { quoted: message }).catch(e => logger.warn({ err: e }, 'Falha ao avisar usuário'));
        }
      }
    });
    if (!job) await sock.sendMessage(jid, { text: 'A fila está cheia. Tente novamente em alguns instantes.' }, { quoted: message });
  }
  return { handle, queue, stop: () => { accepting = false; } };
}
