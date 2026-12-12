import makeWASocket, { DisconnectReason, useMultiFileAuthState, makeCacheableSignalKeyStore, Browsers, fetchLatestWaWebVersion } from '@whiskeysockets/baileys';
import pino from 'pino';
import { resolveVersion, rememberVersion } from './version.js';
import qrcode from 'qrcode-terminal';
import QRCode from 'qrcode';
import { mkdir, chmod, open, unlink, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { loadConfig } from './config.js';
import { checkTools } from './media.js';
import { createBot } from './bot.js';
import { installSoundStickerEncoder } from './sound-sticker.js';

function report(event) { process.parentPort?.postMessage(event); }
const desktop = process.env.BOT_DESKTOP === '1';
const config = { ...loadConfig(), report };
const logger = pino({ level: config.logLevel });
const connectionAbort = new AbortController();
let cancellationRequested = false, shutdownHandler;
function requestStop() {
  cancellationRequested = true;
  connectionAbort.abort();
  if (shutdownHandler) void shutdownHandler();
}
// Registrar antes de qualquer I/O: o usuário pode cancelar durante a inicialização.
process.parentPort?.on('message', ({ data }) => { if (data?.type === 'stop') requestStop(); });
process.on('SIGINT', requestStop);
process.on('SIGTERM', requestStop);
report({ type: 'status', status: 'starting', detail: 'Verificando os componentes…' });
await checkTools(config);
if (cancellationRequested) process.exit(0);
installSoundStickerEncoder();
await mkdir(config.authDir, { recursive: true, mode: 0o700 });
await chmod(config.authDir, 0o700);
// Uma sessão não pode ser aberta por dois processos ao mesmo tempo.
const lockPath = path.join(config.authDir, 'bot.lock');
let lock;
async function acquireLock() {
  try {
    const handle = await open(lockPath, 'wx', 0o600);
    await handle.writeFile(String(process.pid));
    return handle;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const pid = Number(await readFile(lockPath, 'utf8'));
    if (Number.isInteger(pid) && pid > 0) {
      try { process.kill(pid, 0); }
      catch (checkError) {
        if (checkError.code === 'ESRCH') { await unlink(lockPath); return acquireLock(); }
      }
    }
    throw new Error(`Outra instância está usando a sessão em ${config.authDir}. Encerre o outro bot antes de iniciar.`);
  }
}
lock = await acquireLock();
const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
let socket, reconnectTimer, shuttingDown = false, attempts = 0, saveTail = Promise.resolve();
const bot = createBot(config, logger, () => socket?.user && connected ? socket : null);
let connected = false;
async function releaseLock() { await lock.close(); await unlink(lockPath).catch(() => {}); }
async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true; bot.stop(); clearTimeout(reconnectTimer);
  connectionAbort.abort(); connected = false; socket?.end(undefined);
  report({ type: 'status', status: 'stopping', detail: 'Finalizando as figurinhas da fila…' });
  logger.info('Encerrando; aguardando conversões pendentes...');
  await bot.queue.drain(); await saveTail;
  await releaseLock(); process.exit(code);
}
async function connect() {
  if (shuttingDown) return;
  report({ type: 'status', status: 'connecting', detail: 'Conectando ao WhatsApp…' });
  const { version, isLatest, error } = await resolveVersion(config.authDir, { signal: AbortSignal.any([connectionAbort.signal, AbortSignal.timeout(8000)]) });
  if (!isLatest) logger.warn({ err: error }, 'Não foi possível consultar a versão atual do WhatsApp Web; usando versão incluída');
  logger.info({ version, isLatest }, 'Versão do WhatsApp Web para conexão');
  if (shuttingDown) return;
  const current = makeWASocket({
    version,
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
    logger, browser: Browsers.windows('Desktop'), syncFullHistory: false,
    markOnlineOnConnect: false, connectTimeoutMs: 30000, defaultQueryTimeoutMs: 30000,
    getMessage: async () => undefined,
  });
  socket = current;
  current.ev.on('creds.update', () => {
    saveTail = saveTail.then(saveCreds).catch(error => { logger.error({ err: error }, 'Não foi possível salvar a sessão'); void shutdown(1); });
  });
  let qrGeneration = 0;
  current.ev.on('connection.update', update => {
    if (current !== socket || shuttingDown) return;
    if (update.qr) {
      rememberVersion(config.authDir, version);
      const generation = ++qrGeneration;
      QRCode.toBuffer(update.qr, { type: 'png', width: 700, margin: 4, errorCorrectionLevel: 'M' })
        .then(async image => {
          if (generation !== qrGeneration || current !== socket || shuttingDown) return;
          await writeFile(path.join(config.authDir, 'qr.png'), image, { mode: 0o600 });
          if (generation !== qrGeneration || current !== socket || shuttingDown) return;
          report({ type: 'qr', image: `data:image/png;base64,${image.toString('base64')}` });
        }).catch(error => logger.warn({ err: error }, 'Não foi possível gerar imagem do QR'));
      if (!desktop) {
      console.log('\nNovo QR Code: use o mais recente. A imagem também está em .auth/qr.png.');
      console.log('\nWhatsApp > Configurações > Aparelhos conectados > Conectar aparelho. Escaneie o QR:\n');
      qrcode.generate(update.qr, { small: true });
      }
    }
    if (update.connection === 'open') { rememberVersion(config.authDir, version); ++qrGeneration; void unlink(path.join(config.authDir, 'qr.png')).catch(() => {}); connected = true; attempts = 0; report({ type: 'status', status: 'connected', detail: 'Bot ativo e conectado ao WhatsApp' }); logger.info('Bot conectado. Envie uma foto ou vídeo para este número.'); }
    if (update.connection === 'close') {
      ++qrGeneration;
      connected = false;
      report({ type: 'status', status: 'connecting', detail: 'Conexão interrompida. Reconectando…' });
      const status = update.lastDisconnect?.error?.output?.statusCode;
      if ([DisconnectReason.loggedOut, DisconnectReason.connectionReplaced, DisconnectReason.badSession, DisconnectReason.forbidden].includes(status)) {
        if ([DisconnectReason.loggedOut, DisconnectReason.badSession].includes(status)) report({ type: 'session-invalid' });
        report({ type: 'status', status: 'error', detail: 'O WhatsApp encerrou a sessão. Confira os aparelhos conectados no celular e tente novamente.' });
        logger.error({ status }, 'Sessão encerrada. Confira a sessão/conta e reinicie. Para parear novamente, use outra AUTH_DIR.');
        void shutdown(1); return;
      }
      const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts++, 5));
      logger.warn({ delay, status }, 'Reconectando');
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => { connect().catch(error => { logger.error({ err: error }, 'Falha de conexão'); void shutdown(1); }); }, delay);
    }
  });
  current.ev.on('messages.upsert', ({ messages, type }) => {
    if (current !== socket || type !== 'notify') return;
    for (const message of messages) void bot.handle(message).catch(error => logger.error({ err: error }, 'Falha ao processar mensagem'));
  });
}
shutdownHandler = shutdown;
if (cancellationRequested) await shutdown();
process.on('uncaughtException', error => { logger.fatal({ err: error }, 'Erro fatal'); void shutdown(1); });
process.on('unhandledRejection', error => { logger.fatal({ err: error }, 'Erro não tratado'); void shutdown(1); });
await connect().catch(async error => { logger.error({ err: error }, 'Não foi possível iniciar'); await shutdown(1); });
