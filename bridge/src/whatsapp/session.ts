/**
 * Baileys WhatsApp session (Phase 2+).
 *
 * QR pairing, reconnect/logout, chat list + auto-reply mirror.
 * Auto-reply orchestration lives in `pipeline/` (Phase 3); MLX is Phase 4.
 */

import makeWASocket, {
  DisconnectReason,
  downloadMediaMessage,
  downloadContentFromMessage,
  generateWAMessage,
  prepareWAMessageMedia,
  fetchLatestWaWebVersion,
  Browsers,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  jidNormalizedUser,
  useMultiFileAuthState,
  type WASocket,
  type WAMessage,
  type Contact,
  type AnyMessageContent,
} from "@whiskeysockets/baileys";
import pino from "pino";
import { resolveWhatsAppVersion, rememberAcceptedVersion, forgetAcceptedVersion, validVersion } from "./version.js";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import type { Chat, InboundMessage, SessionMe, SessionStatus } from "../protocol/types.js";
import { maxReferenceBytes, type DownloadImage } from "../background/service.js";

import { collectMedia, MAX_MEDIA_BYTES, type DownloadSticker } from "../stickers/service.js";

import { attachSound, installSoundStickerEncoder } from "../stickers/sound.js";

installSoundStickerEncoder();
const log = pino({ level: process.env.ZAPIA_LOG_LEVEL ?? "info" });

export type WhatsAppSessionEvents = {
  status: [SessionStatus];
  qr: [string | null];
  inbound: [InboundMessage, DownloadImage?, DownloadSticker?];
  chats: [Chat[]];
};

export type SessionDependencies = {
  makeSocket: typeof makeWASocket;
  useAuth: typeof useMultiFileAuthState;
  fetchVersion: typeof fetchLatestWaWebVersion;
  retryBaseMs: number;
  retryMaxMs: number;
  random: () => number;
  startupTimeoutMs: number;
  logoutTimeoutMs: number;
};

export function reconnectDelay(attempt: number, base = 2_000, max = 30_000, random = Math.random): number {
  return Math.min(max, Math.round(base * 2 ** Math.min(attempt, 10) * (0.8 + 0.4 * random())));
}

export class WhatsAppSession extends EventEmitter {
  private sock: WASocket | null = null;
  private authDir: string;
  private status: SessionStatus = {
    state: "disconnected",
    me: null,
    lastError: null,
  };
  /** JID → auto-reply flag (app is source of truth; mirrored here for pipeline later). */
  private autoReply = new Map<string, boolean>();
  private chatCache = new Map<string, Chat>();
  private contactNames = new Map<string, string>();
  /** When true, connection.close must not soft-reconnect. */
  private intentionalStop = false;
  private readyAt = 0;
  private startTask: Promise<void> | null = null;
  private epoch = 0;
  private reconnectAttempts = 0;
  private deps: SessionDependencies;
  private hasShownQR = false;
  private rejectedVersions = new Set<string>();
  private versionRefreshAttempts = 0;
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private credentialWrites = new Set<Promise<void>>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(authDir: string, deps: Partial<SessionDependencies> = {}) {
    super();
    this.authDir = authDir;
    this.deps = { makeSocket: makeWASocket, useAuth: useMultiFileAuthState,
      fetchVersion: (options) => resolveWhatsAppVersion(authDir, options, this.rejectedVersions), retryBaseMs: 2_000,
      retryMaxMs: 30_000, random: Math.random, startupTimeoutMs: 45_000, logoutTimeoutMs: 2_000, ...deps };
  }

  getStatus(): SessionStatus {
    return { ...this.status, me: this.status.me ? { ...this.status.me } : null };
  }

  listChats(): Chat[] {
    return [...this.chatCache.values()].sort((a, b) => {
      const ta = a.lastMessageAt ?? 0;
      const tb = b.lastMessageAt ?? 0;
      return tb - ta;
    });
  }

  setAutoReply(chatId: string, enabled: boolean): void {
    this.autoReply.set(chatId, enabled);
    const existing = this.chatCache.get(chatId);
    if (existing) {
      this.chatCache.set(chatId, { ...existing, autoReply: enabled });
      this.emitChats();
    }
  }

  /** Replace the mirrored selection set (enabled JIDs only). */
  syncSelection(chatIds: string[]): void {
    this.autoReply.clear();
    for (const id of chatIds) {
      this.autoReply.set(id, true);
    }
    for (const [id, chat] of this.chatCache) {
      const enabled = this.autoReply.get(id) ?? false;
      if (chat.autoReply !== enabled) {
        this.chatCache.set(id, { ...chat, autoReply: enabled });
      }
    }
    this.emitChats();
  }

  selectedChatIds(): string[] {
    return [...this.autoReply.entries()].filter(([, v]) => v).map(([id]) => id);
  }

  async sendText(chatId: string, text: string): Promise<{ messageId: string }> {
    return this.sendContent(chatId, { text });
  }

  async sendImage(chatId: string, image: Buffer): Promise<{ messageId: string }> {
    return this.sendContent(chatId, { image, mimetype: "image/png" });
  }

  async sendSticker(chatId: string, sticker: Buffer, animated: boolean, audio?: Buffer, duration?: number): Promise<{ messageId: string }> {
    if (!audio) return this.sendContent(chatId, { sticker, isAnimated: animated });
    const sock = this.sock;
    if (!sock?.user || this.status.state !== "connected") throw new Error("WhatsApp desconectado");
    const [uploaded, message] = await Promise.all([
      prepareWAMessageMedia({ audio, mimetype: "audio/ogg; codecs=opus", ptt: false, seconds: Math.ceil(duration ?? 7) }, { upload: sock.waUploadToServer, logger: log }),
      generateWAMessage(chatId, { sticker, isAnimated: animated }, { userJid: sock.user.id, upload: sock.waUploadToServer, logger: log }),
    ]);
    if (this.sock !== sock || this.status.state !== "connected") throw new Error("Conexão encerrada antes do envio");
    if (!uploaded.audioMessage || !message.message || !message.key.id) throw new Error("Upload da figurinha com som incompleto");
    attachSound(message.message, uploaded.audioMessage);
    await sock.relayMessage(chatId, message.message, { messageId: message.key.id });
    return { messageId: message.key.id };
  }

  async sendDocument(chatId: string, file: { path: string; filename: string; mimeType: string }): Promise<{ messageId: string }> {
    return this.sendContent(chatId, { document: { url: file.path }, fileName: file.filename, mimetype: file.mimeType }, 3_600_000);
  }

  async sendDownloadedMedia(chatId: string, file: { path: string; filename: string; mimeType: string; duration?: number; width?: number; height?: number; jpegThumbnail?: Buffer }): Promise<{ messageId: string }> {
    if (file.mimeType.startsWith("audio/")) {
      return this.sendContent(chatId, { audio: { url: file.path }, mimetype: file.mimeType, ptt: false, seconds: file.duration ? Math.ceil(file.duration) : undefined }, 3_600_000);
    }
    return this.sendContent(chatId, { video: { url: file.path }, mimetype: file.mimeType, caption: file.filename, seconds: file.duration ? Math.ceil(file.duration) : undefined, width: file.width, height: file.height, jpegThumbnail: file.jpegThumbnail?.toString("base64") ?? "" }, 3_600_000);
  }

  async editProgress(chatId: string, messageId: string, text: string): Promise<void> {
    await this.sendContent(chatId, { text, edit: { remoteJid: chatId, fromMe: true, id: messageId } });
  }

  async sendAudio(chatId: string, audio: Buffer): Promise<{ messageId: string }> {
    return this.sendContent(chatId, { audio, mimetype: "audio/ogg; codecs=opus", ptt: false });
  }

  private async sendContent(chatId: string, content: AnyMessageContent, uploadTimeoutMs?: number): Promise<{ messageId: string }> {
    if (!this.sock || this.status.state !== "connected") {
      const err = new Error("WhatsApp not connected") as Error & { code: number };
      err.code = -32010;
      throw err;
    }
    const result = await this.sock.sendMessage(chatId, content, uploadTimeoutMs ? { mediaUploadTimeoutMs: uploadTimeoutMs } : undefined);
    const messageId = result?.key?.id ?? `local-${Date.now()}`;
    return { messageId };
  }

  async start(): Promise<void> {
    if (this.startTask) return this.startTask;
    this.intentionalStop = false;
    this.clearReconnectTimer();
    const epoch = this.epoch;
    this.clearStartupTimer();
    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      if (epoch !== this.epoch || this.intentionalStop || this.status.state === "connected" || this.status.state === "qr") return;
      void this.endSocket();
      this.startTask = null;
      this.setStatus({ state: "error", me: null, lastError: "O WhatsApp não respondeu a tempo. Verifique a internet e use Tentar novamente ou Desconectar e gerar QR." });
      if (this.readyAt > 0 || this.hasShownQR) this.scheduleReconnect();
    }, this.deps.startupTimeoutMs);
    this.startupTimer.unref();
    const task = this.openSocket(epoch).catch((err) => {
      if (this.intentionalStop || epoch !== this.epoch) return;
      this.clearStartupTimer();
      this.setStatus({ state: "error", me: null,
        lastError: err instanceof Error ? err.message : String(err) });
      this.scheduleReconnect();
    }).finally(() => {
      if (this.startTask === task) this.startTask = null;
    });
    this.startTask = task;
    return task;
  }

  /** Soft reconnect without wiping auth (e.g. after disconnect). */
  async reconnect(): Promise<SessionStatus> {
    this.intentionalStop = true;
    this.clearReconnectTimer();
    await this.endSocket();
    // Old startup work is invalidated by endSocket; do not wait on a hung handshake.
    this.startTask = null;
    this.emit("qr", null);
    this.reconnectAttempts = 0;
    this.versionRefreshAttempts = 0;
    this.intentionalStop = false;
    await this.start();
    return this.getStatus();
  }

  /**
   * Logout from WhatsApp multi-device and wipe local auth files.
   * Next `start`/`reconnect` will emit a fresh QR.
   */
  async logout(): Promise<SessionStatus> {
    this.intentionalStop = true;
    this.clearReconnectTimer();
    this.clearStartupTimer();
    const socket = this.sock;
    try {
      if (socket) await within(socket.logout(), this.deps.logoutTimeoutMs, "Tempo de logout excedido");
    } catch (e) { log.warn({ err: e }, "logout unavailable; clearing local pairing"); }
    await this.endSocket();
    this.startTask = null;
    this.readyAt = 0;
    this.hasShownQR = false;
    this.rejectedVersions.clear();
    this.versionRefreshAttempts = 0;
    this.reconnectAttempts = 0;
    this.emit("qr", null);
    try {
      await within(Promise.allSettled([...this.credentialWrites]), 2_000, "Não consegui finalizar a sessão antiga. Reinicie o app e tente novamente.");
      wipeAuthDir(this.authDir, true);
    } catch (error) {
      this.setStatus({ state: "error", me: null, lastError: error instanceof Error ? error.message : "Não consegui limpar a sessão." });
      throw error;
    }
    this.chatCache.clear();
    this.contactNames.clear();
    this.setStatus({
      state: "logged_out",
      me: null,
      lastError: null,
    });
    this.emit("qr", null);
    this.emitChats();
    return this.getStatus();
  }

  async stop(): Promise<void> {
    this.intentionalStop = true;
    this.clearReconnectTimer();
    await this.endSocket();
    this.setStatus({ state: "disconnected", me: null, lastError: null });
    this.emit("qr", null);
  }

  private async openSocket(epoch: number): Promise<void> {
    fs.mkdirSync(this.authDir, { recursive: true });
    this.setStatus({ state: "connecting", me: null, lastError: null });

    const { state, saveCreds } = await this.deps.useAuth(this.authDir);
    if (this.intentionalStop || epoch !== this.epoch) return;
    const { version } = await this.deps.fetchVersion({ timeout: 5_000 });
    if (!validVersion(version)) throw Error("A consulta retornou uma versão inválida do WhatsApp Web. Tente novamente.");
    if (this.intentionalStop || epoch !== this.epoch) return;

    const sock = this.deps.makeSocket({
      version,
      browser: Browsers.macOS("Desktop"),
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore(state.keys, log),
      },
      logger: log.child({ module: "baileys" }),
      printQRInTerminal: false,
      syncFullHistory: false,
      markOnlineOnConnect: false,
      connectTimeoutMs: 30_000,
      keepAliveIntervalMs: 20_000,
      getMessage: async () => undefined,
    });

    this.sock = sock;
    const isCurrent = () => this.sock === sock && !this.intentionalStop && epoch === this.epoch;
    sock.ev.on("creds.update", () => {
      if (!isCurrent()) return;
      const writing = Promise.resolve().then(() => { if (isCurrent()) return saveCreds(); })
        .catch((err) => log.error({ err }, "failed to save session credentials"))
        .finally(() => this.credentialWrites.delete(writing));
      this.credentialWrites.add(writing);
    });

    sock.ev.on("connection.update", (update) => {
      if (!isCurrent()) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr || connection === "open") {
        this.versionRefreshAttempts = 0;
        this.rejectedVersions.delete(version.join("."));
        try { rememberAcceptedVersion(this.authDir, version); } catch (error) { log.warn({ err: error }, "could not cache accepted WA version"); }
      }
      if (qr) {
        this.clearStartupTimer();
        this.hasShownQR = true;
        this.reconnectAttempts = 0;
        this.setStatus({ state: "qr", me: this.status.me, lastError: null });
        this.emit("qr", qr);
      }

      if (connection === "open") {
        this.clearStartupTimer();
        if (!this.readyAt) this.readyAt = Date.now();
        this.reconnectAttempts = 0;
        const me = this.resolveMe();
        this.setStatus({ state: "connected", me, lastError: null });
        this.emit("qr", null);
        this.emitChats();
      }

      if (connection === "close") {
        this.clearStartupTimer();
        const err = lastDisconnect?.error as
          | (Error & { output?: { statusCode?: number } })
          | undefined;
        const statusCode = err?.output?.statusCode;
        const loggedOut = statusCode === DisconnectReason.loggedOut;

        this.sock = null;
        this.emit("qr", null);
        if (statusCode === 405) {
          this.rejectedVersions.add(version.join("."));
          forgetAcceptedVersion(this.authDir);
          if (this.versionRefreshAttempts++ === 0) {
            this.setStatus({ state: "disconnected", me: null, lastError: "O WhatsApp recusou a versão de conexão (405). Consultando a versão atual para tentar novamente…" });
            this.scheduleReconnect();
          } else {
            this.setStatus({ state: "error", me: null, lastError: "O WhatsApp recusou a conexão mesmo após atualizar a versão (405). Verifique se está usando o ZapIA mais recente e tente novamente. Não é necessário apagar a sessão por esse erro." });
          }
          return;
        }
        if (statusCode === DisconnectReason.connectionReplaced) {
          this.setStatus({ state: "error", me: null,
            lastError: "WhatsApp aberto por outra instância do ZapIA. Feche a outra cópia e use Reconectar." });
          return;
        }

        if (statusCode === DisconnectReason.badSession || statusCode === DisconnectReason.multideviceMismatch) {
          this.setStatus({ state: "error", me: null, lastError: "O pareamento salvo não é válido. Use Desconectar e gerar QR para conectar novamente." });
          return;
        }

        if (loggedOut) {
          this.setStatus({
            state: "logged_out",
            me: null,
            lastError: "Desconectado — escaneie o QR novamente",
          });
          this.emit("qr", null);
          wipeAuthDir(this.authDir);
          return;
        }

        this.setStatus({
          state: "disconnected",
          me: null,
          lastError: (err?.message ?? "Conexão encerrada") + (statusCode ? ` (código ${statusCode})` : ""),
        });
        this.scheduleReconnect();
      }
    });

    sock.ev.on("chats.upsert", (chats) => {
      if (!isCurrent()) return;
      for (const c of chats) {
        this.upsertChat(c.id, {
          name: this.resolveChatName(c.id, c.name),
          isGroup: c.id.endsWith("@g.us"),
          lastMessageAt: c.conversationTimestamp
            ? Number(c.conversationTimestamp) * 1000
            : undefined,
        });
      }
      this.emitChats();
    });

    sock.ev.on("chats.update", (updates) => {
      if (!isCurrent()) return;
      let changed = false;
      for (const u of updates) {
        if (!u.id) continue;
        this.upsertChat(u.id, {
          name: u.name ? this.resolveChatName(u.id, u.name) : undefined,
          isGroup: u.id.endsWith("@g.us"),
          lastMessageAt: u.conversationTimestamp
            ? Number(u.conversationTimestamp) * 1000
            : undefined,
        });
        changed = true;
      }
      if (changed) this.emitChats();
    });

    sock.ev.on("contacts.upsert", (contacts) => {
      if (!isCurrent()) return;
      this.applyContacts(contacts);
    });

    sock.ev.on("contacts.update", (updates) => {
      if (!isCurrent()) return;
      this.applyContacts(updates as Contact[]);
    });

    sock.ev.on("messages.upsert", ({ messages, type }) => {
      if (!isCurrent()) return;
      if (type !== "notify" && type !== "append") return;
      for (const msg of messages) {
        this.handleInbound(msg, type === "notify");
      }
    });
  }

  private applyContacts(contacts: Contact[]): void {
    let changed = false;
    for (const c of contacts) {
      if (!c.id) continue;
      const name = c.notify ?? c.name ?? c.verifiedName;
      if (!name) continue;
      this.contactNames.set(c.id, name);
      const chat = this.chatCache.get(c.id);
      if (chat && chat.name !== name && (chat.name === c.id.split("@")[0] || chat.name === c.id)) {
        this.chatCache.set(c.id, { ...chat, name });
        changed = true;
      } else if (chat && name && chat.name !== name) {
        // Prefer contact notify over bare id-derived names
        if (!chat.name || chat.name === c.id.split("@")[0]) {
          this.chatCache.set(c.id, { ...chat, name });
          changed = true;
        }
      }
    }
    if (changed) this.emitChats();
  }

  private resolveChatName(id: string, hint?: string | null): string {
    if (hint && hint.trim()) return hint;
    const fromContact = this.contactNames.get(id);
    if (fromContact) return fromContact;
    return id.split("@")[0] ?? id;
  }

  private scheduleReconnect(): void {
    this.clearReconnectTimer();
    if (this.intentionalStop) return;
    if (this.readyAt === 0 && this.reconnectAttempts >= 3) {
      this.setStatus({ state: "error", me: null, lastError: "Não consegui obter o QR do WhatsApp. Verifique a internet e use Desconectar e gerar QR para iniciar uma nova sessão." + (this.status.lastError ? ` Detalhe: ${this.status.lastError}` : "") });
      return;
    }
    const delay = reconnectDelay(this.reconnectAttempts++, this.deps.retryBaseMs, this.deps.retryMaxMs, this.deps.random);
    log.info({ attempt: this.reconnectAttempts, delayMs: delay }, "reconnecting WhatsApp");
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.intentionalStop) void this.start();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private clearStartupTimer(): void {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.startupTimer = null;
  }

  private async endSocket(): Promise<void> {
    this.clearStartupTimer();
    this.epoch += 1;
    const sock = this.sock;
    this.sock = null;
    if (!sock) return;
    try {
      sock.end(undefined);
    } catch {
      /* ignore */
    }
  }

  private resolveMe(): SessionMe | null {
    const id = this.sock?.user?.id;
    if (!id) return null;
    return {
      id,
      name: this.sock?.user?.name ?? id.split(":")[0] ?? id,
    };
  }

  private setStatus(next: SessionStatus): void {
    this.status = next;
    this.emit("status", this.getStatus());
  }

  private emitChats(): void {
    this.emit("chats", this.listChats());
  }

  private upsertChat(
    id: string,
    partial: {
      name?: string;
      isGroup?: boolean;
      lastMessagePreview?: string;
      lastMessageAt?: number;
    },
  ): void {
    const prev = this.chatCache.get(id);
    const chat: Chat = {
      id,
      name: partial.name ?? prev?.name ?? this.resolveChatName(id),
      isGroup: partial.isGroup ?? prev?.isGroup ?? id.endsWith("@g.us"),
      autoReply: this.autoReply.get(id) ?? prev?.autoReply ?? false,
      lastMessagePreview: partial.lastMessagePreview ?? prev?.lastMessagePreview,
      lastMessageAt: partial.lastMessageAt ?? prev?.lastMessageAt,
    };
    this.chatCache.set(id, chat);
  }

  private handleInbound(msg: WAMessage, live = true): void {
    const chatId = msg.key.remoteJid;
    if (!chatId || chatId === "status@broadcast") return;

    const rawText = extractText(msg);
    if (!rawText) return;
    const { text, mentionsBot } = botMention(msg, [this.sock?.user?.id, this.sock?.user?.lid], rawText);

    const fromMe = Boolean(msg.key.fromMe);
    const rawTs = msg.messageTimestamp;
    const timestamp =
      Number(rawTs ?? Date.now()) * (String(rawTs ?? "").length < 13 ? 1000 : 1);
    const messageId = msg.key.id ?? `unknown-${timestamp}`;

    const pushName = msg.pushName;
    if (pushName && !fromMe) {
      this.contactNames.set(chatId, pushName);
    }

    this.upsertChat(chatId, {
      name: this.resolveChatName(chatId, pushName),
      isGroup: chatId.endsWith("@g.us"),
      lastMessagePreview: text.slice(0, 120),
      lastMessageAt: timestamp,
    });
    this.emitChats();

    const inbound: InboundMessage = {
      chatId,
      messageId,
      text,
      mentionsBot,
      senderId: msg.key.participant ? jidNormalizedUser(msg.key.participant) : chatId,
      fromMe,
      timestamp,
    };
    // Cache history for the UI, but never automate historical sync/backlog.
    if (live && this.readyAt > 0 && timestamp >= this.readyAt - 1000) {
      this.emit("inbound", inbound, fromMe ? undefined : this.imageDownload(msg), fromMe ? undefined : this.stickerDownload(msg));
    }
  }

  private stickerDownload(msg: WAMessage): DownloadSticker | undefined {
    const content = visibleContent(msg.message);
    const quoted = visibleContent(content?.extendedTextMessage?.contextInfo?.quotedMessage);
    const source = content?.imageMessage || content?.videoMessage ? content : quoted;
    const media = source?.imageMessage ?? source?.videoMessage;
    if (!media || media.viewOnce) return;
    const type = source?.imageMessage ? "image" : "video";
    const sock = this.sock;
    return async () => {
      if (sock !== this.sock || this.status.state !== "connected") throw new Error("Conexão encerrada");
      if (Number(media.fileLength) > MAX_MEDIA_BYTES) throw new Error("Arquivo acima do limite");
      if (type === "video" && Number(source?.videoMessage?.seconds) > 7) throw new Error("O vídeo tem mais de 7 segundos. Corte para no máximo 7 segundos e envie novamente.");
      const stream = await downloadContentFromMessage(media, type, { options: { signal: AbortSignal.timeout(30_000) } });
      return { bytes: await collectMedia(stream, MAX_MEDIA_BYTES), type };
    };
  }

  private imageDownload(msg: WAMessage): DownloadImage | undefined {
    const content = visibleContent(msg.message);
    const quote = content?.extendedTextMessage?.contextInfo;
    const quoted = visibleContent(quote?.quotedMessage);
    const ownMedia = content?.imageMessage ?? content?.documentMessage;
    const media = ownMedia ?? quoted?.imageMessage ?? quoted?.documentMessage;
    if (!media) return;
    const mimeType = media.mimetype ?? "image/jpeg";
    if (!["image/jpeg", "image/png", "image/webp"].includes(mimeType)) return;
    const sock = this.sock;
    const source: WAMessage = ownMedia ? msg : { key: { remoteJid: msg.key.remoteJid, id: quote?.stanzaId,
      participant: quote?.participant, fromMe: Boolean(quote?.participant && [sock?.user?.id, sock?.user?.lid].some(id => id && jidNormalizedUser(id) === jidNormalizedUser(quote.participant!))) }, message: quoted };

    return async () => {
      if (Number(media.fileLength) > maxReferenceBytes) return { bytes: Buffer.alloc(0), mimeType };
      const stream = await downloadMediaMessage(source, "stream", {
        options: { signal: AbortSignal.timeout(30_000) },
      }, sock && source.key.id ? {
        logger: log,
        reuploadRequest: sock.updateMediaMessage,
      } : undefined);
      return { bytes: await collectMedia(stream, maxReferenceBytes), mimeType };
    };
  }
}

function wipeAuthDir(authDir: string, strict = false): void {
  try {
    if (!fs.existsSync(authDir)) return;
    for (const entry of fs.readdirSync(authDir)) {
      fs.rmSync(path.join(authDir, entry), { recursive: true, force: true });
    }
  } catch (e) {
    log.warn({ err: e, authDir }, "failed to wipe auth dir");
    if (strict) throw Error("Não consegui limpar a sessão local. Verifique as permissões e tente novamente.");
  }
}

function extractText(msg: WAMessage): string | null {
  const m = normalizeMessageContent(msg.message);
  if (!m) return null;
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return m.imageMessage.caption;
  if (m.videoMessage?.caption) return m.videoMessage.caption;
  if (m.documentMessage?.caption) return m.documentMessage.caption;
  if (m.documentWithCaptionMessage?.message?.documentMessage?.caption) return m.documentWithCaptionMessage.message.documentMessage.caption;
  return null;
}

// Não abrir mensagens de visualização única, mesmo dentro de wrappers temporários.
function visibleContent(message: WAMessage["message"]): WAMessage["message"] {
  let cursor = message;
  for (let i = 0; cursor && i < 10; i++) {
    if (cursor.viewOnceMessage || cursor.viewOnceMessageV2 || cursor.viewOnceMessageV2Extension) return;
    const next = cursor.ephemeralMessage?.message || cursor.documentWithCaptionMessage?.message;
    if (!next) return cursor;
    cursor = next;
  }
  return undefined;
}

/** Only explicit mentions of this account count; unrelated mentions/quotes do not. */
export function botMention(msg: WAMessage, ownIds: (string | null | undefined)[], text: string): { text: string; mentionsBot: boolean } {
  if (!msg.key.remoteJid?.endsWith("@g.us")) return { text, mentionsBot: false };
  const content = normalizeMessageContent(visibleContent(msg.message));
  const context = content?.extendedTextMessage?.contextInfo ?? content?.imageMessage?.contextInfo ?? content?.videoMessage?.contextInfo ?? content?.documentMessage?.contextInfo;
  const own = new Set(ownIds.filter((id): id is string => Boolean(id)).map(jidNormalizedUser));
  const matched = (context?.mentionedJid ?? []).filter(id => own.has(jidNormalizedUser(id)));
  if (!matched.length) return { text, mentionsBot: false };
  for (const id of matched) {
    const number = jidNormalizedUser(id).split("@")[0];
    if (/^\d+$/.test(number)) text = text.replace(new RegExp(`@${number}(?=\\s|$|[,.:;!?])`, "g"), "");
  }
  return { text: text.trim() || "oi", mentionsBot: true };
}

async function within<T>(operation: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([operation, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(Error(message)), timeoutMs); })]);
  } finally { clearTimeout(timer); }
}
