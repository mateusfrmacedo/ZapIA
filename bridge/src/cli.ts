import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import qrcode from "qrcode-terminal";
import { cliConfig } from "./cliConfig.js";
import { DownloadChoices } from "./downloads/choices.js";
import { VideoDownloadService, videoRequest } from "./downloads/service.js";
import { MessageStore } from "./pipeline/messageStore.js";
import { MessagePipeline } from "./pipeline/pipeline.js";
import { OpenRouterReplyEngine } from "./pipeline/openrouterEngine.js";
import { botCommand, StickerService, MAX_MEDIA_BYTES } from "./stickers/service.js";
import { WhatsAppSession } from "./whatsapp/session.js";

const help = `ZapIA Terminal
  node --env-file-if-exists=.env bridge/dist/cli.js doctor
  node --env-file-if-exists=.env bridge/dist/cli.js start

doctor  Confere os executáveis e dependências; não conecta ao WhatsApp.
start   Mostra QR num terminal interativo e mantém a sessão local.
        Apenas chats privados definidos em ZAPIA_ALLOWED_CHATS podem receber respostas.
        Veja docs/terminal.md. Ctrl+C encerra sem desvincular o WhatsApp.`;

const helpChat = "*ZapIA Terminal*\n• *figurinha*: envie ou responda a uma imagem/vídeo (até 7 s e 20 MB).\n• *baixar LINK*: escolha o formato de um vídeo público que você tem permissão para baixar.\n• Conversas com IA só funcionam se o operador tiver habilitado o OpenRouter.";

function check(binary: string | undefined, args: string[], expected?: string): boolean {
  if (!binary) return false;
  const result = spawnSync(binary, args, { encoding: "utf8", timeout: 10_000, windowsHide: true });
  return result.status === 0 && (!expected || result.stdout.includes(expected));
}

async function main(args: string[]): Promise<number> {
  const command = args[0] ?? "--help";
  if (args.length > 1 || !["--help", "-h", "help", "doctor", "start"].includes(command)) {
    console.error(help); return 2;
  }
  if (["--help", "-h", "help"].includes(command)) { console.log(help); return 0; }
  const config = cliConfig();
  const sourceDir = fileURLToPath(new URL("../../video-service/", import.meta.url));
  const checks = [
    ["FFmpeg com libwebp", check(config.ffmpeg, ["-hide_banner", "-encoders"], "libwebp")],
    ["FFprobe", check(config.ffprobe, ["-version"])],
    ["Python 3.10+ com yt-dlp e yt-dlp-ejs", check(config.python, ["-c", "import sys; import yt_dlp, yt_dlp_ejs; assert sys.version_info >= (3, 10)"])],
    ["Serviço de vídeo", fs.existsSync(path.join(sourceDir, "worker.py"))],
  ] as const;
  if (command === "doctor" || checks.some(([,ok]) => !ok)) {
    for (const [name,ok] of checks) console.log(`${ok ? "OK" : "FALHOU"} ${name}`);
    console.log(`OpenRouter: ${config.apiKey && config.model ? "configurado (chave não testada)" : "desativado"}`);
    console.log(`Chats privados autorizados: ${config.allowed.size}`);
    if (checks.some(([,ok]) => !ok)) return 1;
    if (command === "doctor") return 0;
  }
  if (Boolean(config.apiKey) !== Boolean(config.model)) throw new Error("Defina OPENROUTER_API_KEY e OPENROUTER_MODEL juntos, ou deixe ambos vazios.");
  if (process.platform !== "win32") process.umask(0o077);
  const authDir = path.join(config.directory, "baileys-auth");
  fs.mkdirSync(authDir, { recursive: true, mode: 0o700 });
  const wa = new WhatsAppSession(authDir);
  const store = new MessageStore(path.join(config.directory, "messages.sqlite"), 40);
  const ai = config.apiKey && config.model ? new OpenRouterReplyEngine({ apiKey: config.apiKey, model: config.model }) : null;
  const stickers = new StickerService(undefined, () => ({
    ffmpeg: config.ffmpeg!, ffprobe: config.ffprobe!, maxBytes: MAX_MEDIA_BYTES, audioMode: "native",
  }));
  const downloads = new VideoDownloadService(() => ({
    python: config.python!, pythonPath: process.env.ZAPIA_VIDEO_PYTHONPATH ?? "",
    sourceDir, ffmpeg: config.ffmpeg!, ffprobe: config.ffprobe!, node: process.execPath,
    timeoutMs: 20 * 60_000,
  }));
  const pipeline = new MessagePipeline({
    store,
    engine: ai ?? { id: "disabled", async generate() { throw new Error("IA desativada"); } },
    routeReply: (msg, cmd) => botCommand(msg.text) === "help" ? helpChat
      : cmd === "download" || botCommand(msg.text) || videoRequest(msg.text) || ai ? undefined : null,
    isSelected: id => config.allowed.has(id),
    selectedCount: () => config.allowed.size,
    sendText: (id, text) => wa.sendText(id, text),
    editProgress: (id, msg, text) => wa.editProgress(id, msg, text),
    stickers: {
      engine: stickers,
      send: (id, data, animated, audio, seconds) => wa.sendSticker(id, data, animated, audio, seconds),
      sendAudio: (id, data) => wa.sendAudio(id, data),
    },
    downloads: {
      choices: new DownloadChoices(),
      engine: downloads,
      send: (id, file) => file.delivery === "chat" ? wa.sendDownloadedMedia(id, file) : wa.sendDocument(id, file),
    },
  }, {
    enabled: true, allowGroups: false, contextSize: 6, keepConversationAlive: false,
    systemPrompt: "Você é o ZapIA, um bot de WhatsApp. Identifique-se como bot quando perguntado. Responda em português do Brasil, com clareza e sem inventar ações ou fatos.",
  });
  let done!: () => void;
  const lifetime = new Promise<void>(resolve => { done = resolve; });
  let stopping = false;
  let previousState: string | undefined;
  // Baileys uses unref timers during reconnects. Keep this service alive without an inbound server.
  const keepAlive = setInterval(() => {}, 60_000);
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    pipeline.setEnabled(false);
    pipeline.cancelPending();
    clearInterval(keepAlive);
    try { await wa.stop(); }
    finally { store.close(); done(); }
  }
  const end = () => void shutdown().catch(() => { process.exitCode = 1; });
  process.once("SIGINT", end);
  process.once("SIGTERM", end);
  wa.on("qr", (qr: string | null) => {
    if (!qr) return;
    if (process.stdout.isTTY) {
      console.log("WhatsApp → Aparelhos conectados → Conectar um aparelho. Não compartilhe este QR.");
      qrcode.generate(qr, { small: true });
    } else console.error("Pareamento necessário: rode start em um terminal interativo para ver o QR.");
  });
  wa.on("status", status => {
    if (status.state !== "connected") pipeline.cancelPending();
    if (previousState !== status.state) console.log(`WhatsApp: ${status.state}`);
    previousState = status.state;
  });
  pipeline.on("activity", event => {
    if (event.kind === "error") console.error("Falha ao processar uma resposta. Verifique a conexão e a configuração.");
  });
  const seen = new Set<string>();
  wa.on("inbound", (msg, _image, media) => {
    if (stopping || !/^[0-9]+@(s\.whatsapp\.net|lid)$/.test(msg.chatId)) return;
    if (!msg.fromMe && config.showChatIds && seen.size < 100 && !seen.has(msg.chatId) && process.stdout.isTTY) {
      seen.add(msg.chatId);
      console.log(`ID privado recebido: ${msg.chatId}`);
    }
    if (config.allowed.has(msg.chatId)) pipeline.handleInbound(msg, { isGroup: false, downloadSticker: media });
  });
  console.log(`ZapIA Terminal | IA: ${ai ? "OpenRouter" : "desativada"} | chats autorizados: ${config.allowed.size}`);
  try { await wa.start(); await lifetime; }
  finally {
    await shutdown();
    process.removeListener("SIGINT", end);
    process.removeListener("SIGTERM", end);
  }
  return process.exitCode ? 1 : 0;
}

void main(process.argv.slice(2)).then(code => { process.exitCode = code; }).catch(error => {
  console.error(error instanceof Error ? error.message : "Falha ao iniciar o ZapIA Terminal.");
  process.exitCode = 1;
});
