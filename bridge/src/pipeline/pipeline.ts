/**
 * Auto-reply message pipeline (Phase 3).
 *
 * Flow: inbound → persist → filter → debounce → context → ReplyEngine → send.
 * Anti-loop: never reply to fromMe. Cooldown per chat after a successful send.
 */

import type { DownloadChoices, DownloadChoice } from "../downloads/choices.js";
import { KEEP_CONVERSATION_PROMPT, followUpPrompt } from "./followUps.js";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import type {
  InboundMessage,
  PipelineActivity,
  PipelineActivityKind,
  PipelineConfigureParams,
  PipelinePhase,
  PipelineStatus,
} from "../protocol/types.js";
import { MessageStore } from "./messageStore.js";
import { backgroundCommand, type BackgroundRemovalService, type BackgroundReply, type DownloadImage } from "../background/service.js";
import {
  defaultSystemPrompt,
  turnsFromStored,
  type ReplyEngine,
} from "./replyEngine.js";

import { CREATING_STICKER, botCommand, type DownloadSticker, type StickerService } from "../stickers/service.js";

import { videoRequest, SENDING_VIDEO, type VideoDownloadService, type VideoReply, type DownloadRequest } from "../downloads/service.js";

export type SendTextFn = (chatId: string, text: string) => Promise<{ messageId: string }>;
type PendingMessage = InboundMessage & { followUp?: boolean; downloadChoice?: DownloadChoice; downloadImage?: DownloadImage; downloadSticker?: DownloadSticker };

export type PipelineDeps = {
  routeReply?: (msg: InboundMessage, command?: "download") => string | null | undefined;
  onManualMessage?: (msg: InboundMessage) => void;
  canFollowUp?: (chatId: string) => boolean;
  store: MessageStore;
  engine: ReplyEngine;
  sendText: SendTextFn;
  editProgress?: (chatId: string, messageId: string, text: string) => Promise<void>;
  background?: {
    engine: Pick<BackgroundRemovalService, "reply">;
    send: (chatId: string, file: { path: string; filename: string; mimeType: string }) => Promise<{ messageId: string }>;
  };
  stickers?: {
    engine: Pick<StickerService, "reply">;
    send: (chatId: string, sticker: Buffer, animated: boolean, audio?: Buffer, duration?: number) => Promise<{ messageId: string }>;
    sendAudio: (chatId: string, audio: Buffer) => Promise<{ messageId: string }>;
  };
  downloads?: {
    choices?: DownloadChoices;
    canReply?: (chatId: string) => boolean;
    engine: Pick<VideoDownloadService, "reply">;
    send: (chatId: string, file: { path: string; filename: string; mimeType: string; delivery?: "document" | "chat"; duration?: number; width?: number; height?: number; jpegThumbnail?: Buffer }) => Promise<{ messageId: string }>;
  };
  /** Returns whether chatId is in the selected auto-reply set. */
  isSelected: (chatId: string) => boolean;
  selectedCount: () => number;
  /** Optional: resolve isGroup when simulateInbound does not pass it. */
  isGroup?: (chatId: string) => boolean;
};

export type PipelineOptions = {
  enabled?: boolean;
  debounceMs?: number;
  cooldownMs?: number;
  contextSize?: number;
  allowGroups?: boolean;
  replyToAllIncoming?: boolean;
  groupMentionsOnly?: boolean;
  keepConversationAlive?: boolean;
  followUpIntervalMs?: number;
  systemPrompt?: string;
  activityLimit?: number;
};

export class MessagePipeline extends EventEmitter {
  private routeReply?: PipelineDeps["routeReply"];
  private onManualMessage?: PipelineDeps["onManualMessage"];
  private canFollowUp?: PipelineDeps["canFollowUp"];
  private keepConversationAlive: boolean;
  private followUpIntervalMs: number;
  private followUpEpoch = 0;
  private followUpTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private followUpTopics = new Map<string, string>();
  private busyChats = new Map<string, number>();
  private store: MessageStore;
  private engine: ReplyEngine;
  private sendText: SendTextFn;
  private editProgress?: PipelineDeps["editProgress"];
  private downloads?: PipelineDeps["downloads"];
  private downloadEpoch = 0;
  private downloadChatEpochs = new Map<string, number>();
  private stickers?: PipelineDeps["stickers"];
  private background?: PipelineDeps["background"];
  private isManuallySelected: (chatId: string) => boolean;
  private selectedCountFn: () => number;
  private isGroupFn?: (chatId: string) => boolean;

  private enabled: boolean;
  private debounceMs: number;
  private cooldownMs: number;
  private contextSize: number;
  private allowGroups: boolean;
  private replyToAllIncoming: boolean;
  private groupMentionsOnly: boolean;
  private systemPrompt: string;
  private activityLimit: number;

  private phase: PipelinePhase = "idle";
  private lastError: string | null = null;
  private lastActivityAt: number | null = null;
  private activity: PipelineActivity[] = [];
  private debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private pendingLatest = new Map<string, PendingMessage>();
  private lastSentAt = new Map<string, number>();
  private sendingChats = new Map<string, number>();
  private generation = 0;
  private chatGenerations = new Map<string, number>();
  private activeReplies = new Map<symbol, "generating" | "sending">();

  constructor(deps: PipelineDeps, opts: PipelineOptions = {}) {
    super();
    this.routeReply = deps.routeReply;
    this.onManualMessage = deps.onManualMessage;
    this.canFollowUp = deps.canFollowUp;
    this.keepConversationAlive = opts.keepConversationAlive ?? false;
    this.followUpIntervalMs = opts.followUpIntervalMs ?? 5 * 60_000;
    this.store = deps.store;
    this.engine = deps.engine;
    this.sendText = deps.sendText;
    this.editProgress = deps.editProgress;
    this.background = deps.background;
    this.stickers = deps.stickers;
    this.downloads = deps.downloads;
    this.isManuallySelected = deps.isSelected;
    this.selectedCountFn = deps.selectedCount;
    this.isGroupFn = deps.isGroup;

    this.enabled = opts.enabled ?? false;
    this.debounceMs = opts.debounceMs ?? 1_000;
    this.cooldownMs = opts.cooldownMs ?? 0;
    this.contextSize = opts.contextSize ?? 12;
    this.allowGroups = opts.allowGroups ?? false;
    this.replyToAllIncoming = opts.replyToAllIncoming ?? false;
    this.groupMentionsOnly = opts.groupMentionsOnly ?? false;
    this.systemPrompt = (opts.systemPrompt ?? defaultSystemPrompt()).trim();
    this.activityLimit = opts.activityLimit ?? 80;
    this.syncFollowUps();
  }

  private isSelected(chatId: string): boolean {
    return this.isManuallySelected(chatId) || (this.replyToAllIncoming && /@(s\.whatsapp\.net|lid|g\.us)$/.test(chatId));
  }

  private canReplyInGroup(msg: InboundMessage): boolean {
    const group = this.isGroupFn?.(msg.chatId) ?? msg.chatId.endsWith("@g.us");
    return !group || (this.allowGroups && (!this.groupMentionsOnly || msg.mentionsBot === true));
  }

  private followUpAllowed(chatId: string): boolean {
    const group = this.isGroupFn?.(chatId) ?? chatId.endsWith("@g.us");
    return this.enabled && this.keepConversationAlive && this.isSelected(chatId) && !this.downloads?.choices?.hasPending(chatId)
      && (!group || (this.allowGroups && !this.groupMentionsOnly))
      && (this.canFollowUp?.(chatId) ?? true);
  }

  private clearFollowUp(chatId: string): void {
    const timer = this.followUpTimers.get(chatId);
    if (timer) clearTimeout(timer);
    this.followUpTimers.delete(chatId);
  }

  refreshFollowUps(): void { this.syncFollowUps(); }

  private syncFollowUps(): void {
    this.followUpEpoch++;
    for (const chatId of this.followUpTimers.keys()) this.clearFollowUp(chatId);
    if (this.enabled && this.keepConversationAlive) {
      for (const chatId of this.store.conversationChatIds()) this.scheduleFollowUp(chatId);
    }
  }

  private scheduleFollowUp(chatId: string): void {
    this.clearFollowUp(chatId);
    if (!this.followUpAllowed(chatId)) return;
    const timer = setTimeout(() => {
      this.followUpTimers.delete(chatId);
      if (!this.followUpAllowed(chatId)) return;
      if (this.busyChats.has(chatId) || this.pendingLatest.has(chatId)) {
        this.scheduleFollowUp(chatId); return;
      }
      if (!this.store.recent(chatId, 1).length) return;
      const prompt = followUpPrompt(this.followUpTopics.get(chatId));
      this.followUpTopics.set(chatId, prompt.topic);
      this.chatGenerations.set(chatId, ++this.generation);
      void this.runReply({ chatId, messageId: `follow-up-${this.generation}`, text: prompt.text,
        fromMe: false, timestamp: Date.now(), followUp: true });
    }, Math.max(this.followUpIntervalMs, this.cooldownMs));
    timer.unref();
    this.followUpTimers.set(chatId, timer);
  }

  getStatus(): PipelineStatus {
    return {
      enabled: this.enabled,
      systemPromptHash: createHash("sha256").update(this.systemPrompt.normalize("NFC")).digest("hex"),
      engineId: this.engine.id,
      phase: this.phase,
      debounceMs: this.debounceMs,
      cooldownMs: this.cooldownMs,
      contextSize: this.contextSize,
      allowGroups: this.allowGroups,
      replyToAllIncoming: this.replyToAllIncoming,
      groupMentionsOnly: this.groupMentionsOnly,
      keepConversationAlive: this.keepConversationAlive,
      followUpIntervalMs: this.followUpIntervalMs,
      selectedCount: this.selectedCountFn(),
      pendingChats: this.pendingLatest.size,
      lastActivityAt: this.lastActivityAt,
      lastError: this.lastError,
    };
  }

  getActivity(limit = 40): PipelineActivity[] {
    return this.activity.slice(0, Math.max(1, limit));
  }

  setEnabled(enabled: boolean): PipelineStatus {
    this.enabled = enabled;
    this.syncFollowUps();
    if (!enabled) this.downloads?.choices?.clear();
    if (!enabled) {
      this.downloadEpoch++;
      this.clearDebounces();
      this.setPhase("idle");
    }
    this.emitStatus();
    this.pushActivity({
      kind: enabled ? "inbound" : "skipped_disabled",
      chatId: "*",
      detail: enabled
        ? "Auto-reply global ativado"
        : "Kill switch: auto-reply global desativado",
    });
    return this.getStatus();
  }

  configure(params: PipelineConfigureParams): PipelineStatus {
    let followUpChanged = false;
    if (typeof params.keepConversationAlive === "boolean" && params.keepConversationAlive !== this.keepConversationAlive) {
      this.keepConversationAlive = params.keepConversationAlive; followUpChanged = true;
    }
    if (typeof params.followUpIntervalMs === "number" && Number.isFinite(params.followUpIntervalMs) && params.followUpIntervalMs >= 60_000 && params.followUpIntervalMs <= 24 * 60 * 60_000) {
      if (params.followUpIntervalMs !== this.followUpIntervalMs) followUpChanged = true;
      this.followUpIntervalMs = Math.floor(params.followUpIntervalMs);
    }
    if (typeof params.enabled === "boolean") {
      followUpChanged ||= params.enabled !== this.enabled; this.enabled = params.enabled;
    }
    if (typeof params.debounceMs === "number" && params.debounceMs >= 0) {
      this.debounceMs = params.debounceMs;
    }
    if (typeof params.cooldownMs === "number" && params.cooldownMs >= 0) {
      this.cooldownMs = params.cooldownMs;
    }
    if (typeof params.contextSize === "number" && params.contextSize >= 1) {
      this.contextSize = Math.min(40, Math.floor(params.contextSize));
    }
    for (const key of ["allowGroups", "replyToAllIncoming", "groupMentionsOnly"] as const) {
      const next = params[key];
      if (typeof next === "boolean" && next !== this[key]) {
        this[key] = next;
        followUpChanged = true;
        this.downloadEpoch++;
        this.clearDebounces();
      }
    }
    if (typeof params.systemPrompt === "string" && params.systemPrompt.trim()) {
      const nextPrompt = params.systemPrompt.trim();
      if (nextPrompt !== this.systemPrompt) { this.clearDebounces(); followUpChanged = true; }
      this.systemPrompt = nextPrompt;
    }
    // modelId is handled by ManagedReplyEngine via index.ts / model.configure —
    // pipeline only stores timing/prompt knobs.
    if (params.enabled === false) {
      this.downloadEpoch++;
      this.clearDebounces();
      this.setPhase("idle");
    }
    if (followUpChanged) {
      this.downloads?.choices?.clear();
      this.syncFollowUps();
    }
    this.emitStatus();
    return this.getStatus();
  }

  /** Swap the reply engine (e.g. after MLX becomes available). */
  setEngine(engine: ReplyEngine): void {
    this.clearDebounces();
    this.engine = engine;
    this.syncFollowUps();
    this.emitStatus();
  }

  /**
   * Handle an inbound WhatsApp text message (or simulated).
   * Always persists + emits activity; may schedule an auto-reply.
   */
  handleInbound(msg: InboundMessage, meta?: { isGroup?: boolean; downloadImage?: DownloadImage; downloadSticker?: DownloadSticker }): void {
    // WhatsApp can replay messages after reconnect; persisted IDs survive bridge restarts.
    if (this.store.has(msg.chatId, msg.messageId)) return;
    this.store.upsert({
      chatId: msg.chatId,
      messageId: msg.messageId,
      text: msg.text,
      fromMe: msg.fromMe,
      direction: msg.fromMe ? "out" : "in",
      timestamp: msg.timestamp,
    });

    this.pushActivity({
      kind: "inbound",
      chatId: msg.chatId,
      detail: truncate(msg.text, 100),
      messageId: msg.messageId,
    });

    if (msg.fromMe) {
      if (!this.sendingChats.has(msg.chatId)) {
        this.cancelChat(msg.chatId);
        this.onManualMessage?.(msg);
      }
      this.pushActivity({
        kind: "skipped_from_me",
        chatId: msg.chatId,
        detail: "Ignorado (fromMe / anti-loop)",
        messageId: msg.messageId,
      });
      return;
    }

    const isGroup =
      meta?.isGroup ?? this.isGroupFn?.(msg.chatId) ?? msg.chatId.endsWith("@g.us");
    if (isGroup && (!this.allowGroups || (this.groupMentionsOnly && !msg.mentionsBot))) {
      this.pushActivity({
        kind: "skipped_group",
        chatId: msg.chatId,
        detail: this.allowGroups ? "Grupo: aguardando menção ao bot" : "Respostas em grupos desativadas",
        messageId: msg.messageId,
      });
      return;
    }

    if (!this.isSelected(msg.chatId)) {
      this.pushActivity({
        kind: "skipped_not_selected",
        chatId: msg.chatId,
        detail: "Chat não está na seleção de auto-reply",
        messageId: msg.messageId,
      });
      return;
    }

    if (!this.enabled) {
      this.pushActivity({
        kind: "skipped_disabled",
        chatId: msg.chatId,
        detail: "Kill switch global desligado",
        messageId: msg.messageId,
      });
      return;
    }

    this.clearFollowUp(msg.chatId);
    this.followUpTopics.delete(msg.chatId);
    const downloadChoice = this.downloads?.choices && (this.downloads.canReply?.(msg.chatId) ?? true) ? this.downloads.choices.handle(msg) : undefined;
    const pending = { ...msg, downloadChoice, downloadImage: meta?.downloadImage, downloadSticker: meta?.downloadSticker };
    if ((this.background && backgroundCommand(msg.text)) || (this.downloads && (downloadChoice || (!this.downloads.choices && videoRequest(msg.text))))) {
      const timer = this.debounceTimers.get(msg.chatId);
      if (timer) clearTimeout(timer);
      this.debounceTimers.delete(msg.chatId);
      this.pendingLatest.delete(msg.chatId);
      this.chatGenerations.set(msg.chatId, ++this.generation);
      void this.runReply(pending);
    } else this.scheduleReply(pending);
  }

  cancelPending(): void {
    this.downloadEpoch++; this.clearDebounces();
    this.downloads?.choices?.clear();
    this.followUpEpoch++;
    for (const chatId of this.followUpTimers.keys()) this.clearFollowUp(chatId);
  }

  cancelChat(chatId: string): void {
    this.downloads?.choices?.clear(chatId);
    this.clearFollowUp(chatId);
    this.followUpTopics.delete(chatId);
    this.downloadChatEpochs.set(chatId, (this.downloadChatEpochs.get(chatId) ?? 0) + 1);
    this.chatGenerations.delete(chatId);
    const timer = this.debounceTimers.get(chatId);
    if (timer) clearTimeout(timer);
    this.debounceTimers.delete(chatId);
    this.pendingLatest.delete(chatId);
  }

  /** Record an outbound message we just sent (context + anti-echo). */
  recordOutbound(chatId: string, messageId: string, text: string, timestamp = Date.now()): void {
    this.store.upsert({
      chatId,
      messageId,
      text,
      fromMe: true,
      direction: "out",
      timestamp,
    });
  }

  private scheduleReply(msg: PendingMessage): void {
    // Invalidate the previous turn immediately, including while this one debounces.
    this.chatGenerations.set(msg.chatId, ++this.generation);
    this.pendingLatest.set(msg.chatId, msg);
    const existing = this.debounceTimers.get(msg.chatId);
    if (existing) {
      clearTimeout(existing);
      this.debounceTimers.delete(msg.chatId);
    }

    // If a send is in flight, keep the latest message until that send settles.
    // This avoids overlapping sends without needing a second inbound to wake the chat.
    if (this.sendingChats.has(msg.chatId)) {
      this.pushActivity({ kind: "debounced", chatId: msg.chatId, detail: "Aguardando envio anterior", messageId: msg.messageId });
      this.emitStatus();
      return;
    }
    const remainingCooldown = Math.max(0, this.cooldownMs - (Date.now() - (this.lastSentAt.get(msg.chatId) ?? 0)));
    const delayMs = Math.max(this.debounceMs, remainingCooldown);
    this.setPhase(remainingCooldown > this.debounceMs ? "cooldown" : "debouncing");
    this.pushActivity({
      kind: remainingCooldown > this.debounceMs ? "queued_cooldown" : "debounced",
      chatId: msg.chatId,
      detail: remainingCooldown > this.debounceMs ? `Resposta agendada em ${delayMs}ms` : `Debounce ${this.debounceMs}ms`,
      messageId: msg.messageId,
    });
    this.emitStatus();

    const timer = setTimeout(() => {
      this.debounceTimers.delete(msg.chatId);
      const latest = this.pendingLatest.get(msg.chatId);
      this.pendingLatest.delete(msg.chatId);
      if (latest) {
        void this.runReply(latest);
      } else if (this.debounceTimers.size === 0) {
        this.setPhase("idle");
        this.emitStatus();
      }
    }, delayMs);

    this.debounceTimers.set(msg.chatId, timer);
  }

  private async runReply(msg: PendingMessage): Promise<void> {
    if (!this.enabled) {
      this.pushActivity({
        kind: "skipped_disabled",
        chatId: msg.chatId,
        detail: "Kill switch durante debounce",
        messageId: msg.messageId,
      });
      this.finishIdleIfQuiet();
      return;
    }

    if (!this.isSelected(msg.chatId)) {
      this.pushActivity({
        kind: "skipped_not_selected",
        chatId: msg.chatId,
        detail: "Seleção removida durante debounce",
        messageId: msg.messageId,
      });
      this.finishIdleIfQuiet();
      return;
    }

    const downloadRequest: DownloadRequest | undefined = msg.downloadChoice && "request" in msg.downloadChoice ? msg.downloadChoice.request : this.downloads && !this.downloads.choices ? videoRequest(msg.text) : undefined;
    const last = this.lastSentAt.get(msg.chatId) ?? 0;
    const since = Date.now() - last;
    if (!downloadRequest && !msg.downloadChoice && (since < this.cooldownMs || this.sendingChats.has(msg.chatId))) {
      // A send/configuration may have changed the deadline since the timer was set.
      this.scheduleReply(msg);
      return;
    }

    const gen = this.chatGenerations.get(msg.chatId);
    const followUpEpoch = this.followUpEpoch;
    let isCurrent = () => gen === this.chatGenerations.get(msg.chatId) &&
      this.enabled && this.isSelected(msg.chatId) &&
      this.canReplyInGroup(msg) && (!msg.followUp || (followUpEpoch === this.followUpEpoch && this.followUpAllowed(msg.chatId)));
    let downloaded: VideoReply | undefined;
    let background: BackgroundReply | undefined;
    const removeBackground = this.background && backgroundCommand(msg.text);
    if (downloadRequest || removeBackground) {
      const epoch = this.downloadEpoch, chatEpoch = this.downloadChatEpochs.get(msg.chatId) ?? 0;
      // Ordinary conversation does not cancel a long download. Manual takeover and switches do.
      isCurrent = () => epoch === this.downloadEpoch && chatEpoch === (this.downloadChatEpochs.get(msg.chatId) ?? 0)
        && this.enabled && this.isSelected(msg.chatId)
        && this.canReplyInGroup(msg);
    }
    const job = Symbol(msg.chatId);
    this.busyChats.set(msg.chatId, (this.busyChats.get(msg.chatId) ?? 0) + 1);
    this.activeReplies.set(job, "generating");
    try {
      this.setPhase("generating");
      this.emitStatus();

      if (msg.followUp && !isCurrent()) return;
      const routed = msg.followUp ? undefined : this.routeReply?.(msg, msg.downloadChoice ? "download" : undefined);
      if (routed === null) return;
      const choiceText = msg.downloadChoice && "text" in msg.downloadChoice ? msg.downloadChoice.text : undefined;
      let progressMessageId: string | undefined;
      const notifyProgress = async (text: string) => {
        if (!isCurrent()) return;
        this.beginSend(msg.chatId);
        this.activeReplies.set(job, "sending");
        try {
          if (downloadRequest && progressMessageId && this.editProgress) {
            try {
              await this.editProgress(msg.chatId, progressMessageId, text);
              this.recordOutbound(msg.chatId, progressMessageId, text);
              return;
            } catch { /* Expired/unsupported edits fall back to a fresh progress message. */ }
          }
          const sent = await this.sendText(msg.chatId, text);
          progressMessageId = sent.messageId;
          this.recordOutbound(msg.chatId, sent.messageId, text);
        } finally {
          this.endSend(msg.chatId);
          this.activeReplies.set(job, "generating");
          const queued = this.pendingLatest.get(msg.chatId);
          if (queued && this.enabled && !this.debounceTimers.has(msg.chatId)) this.scheduleReply(queued);
        }
      };
      if (downloadRequest && this.downloads && routed === undefined) {
        downloaded = await this.downloads.engine.reply(downloadRequest, isCurrent, notifyProgress);
      }
      const sticker = !choiceText && !downloaded && this.stickers && routed === undefined && botCommand(msg.text)
        ? await this.stickers.engine.reply(msg.text, isCurrent, msg.downloadSticker, () => notifyProgress(CREATING_STICKER)) : undefined;
      background = !choiceText && !downloaded && !sticker && this.background && removeBackground && routed === undefined
        ? await this.background.engine.reply(msg.text, isCurrent, msg.downloadImage, notifyProgress) : undefined;
      const reply = (choiceText ?? (downloaded ? ("path" in downloaded ? downloaded.description : downloaded.text) : sticker ? ("sticker" in sticker ? sticker.description : sticker.text) : background ? ("path" in background ? background.description : background.text) : routed ??
        await this.engine.generate({
          chatId: msg.chatId,
          systemPrompt: this.systemPrompt + (this.keepConversationAlive ? "\n\n" + KEEP_CONVERSATION_PROMPT : ""),
          turns: [...turnsFromStored(msg.followUp ? this.store.followUpContext(msg.chatId, this.contextSize) : this.store.recent(msg.chatId, this.contextSize)), ...(msg.followUp ? [{ role: "user" as const, text: msg.text, timestamp: Date.now() }] : [])],
          contextString: msg.followUp ? this.store.followUpContext(msg.chatId, this.contextSize).map(m => `${m.fromMe ? "eu" : "contato"}: ${m.text}`).join("\n") : this.store.buildContextString(msg.chatId, this.contextSize),
          latestUserText: msg.text,
        })
      )).trim();

      if (!reply) {
        throw new Error("Resposta vazia do motor");
      }

      this.pushActivity({
        kind: "generated",
        chatId: msg.chatId,
        detail: truncate(reply, 120),
        messageId: msg.messageId,
      });

      if (!isCurrent()) return;

      if (downloaded && "path" in downloaded) await notifyProgress(downloaded.delivery === "chat" ? "Download concluído. Estou enviando a mídia no chat…" : SENDING_VIDEO);
      if (background && "path" in background) await notifyProgress("Fundo removido. Estou enviando o PNG como arquivo…");
      if (!isCurrent()) return;
      this.activeReplies.set(job, "sending");
      this.beginSend(msg.chatId);
      this.setPhase("sending");
      this.emitStatus();

      const { messageId } = downloaded && "path" in downloaded && this.downloads
        ? await this.downloads.send(msg.chatId, downloaded)
        : sticker && "sticker" in sticker && this.stickers
        ? await this.stickers.send(msg.chatId, sticker.sticker, sticker.animated, sticker.audioMode === "native" ? sticker.audio : undefined, sticker.duration)
        : background && "path" in background && this.background
        ? await this.background.send(msg.chatId, background)
        : await this.sendText(msg.chatId, reply);
      this.recordOutbound(msg.chatId, messageId, reply);
      if (downloaded && "path" in downloaded && progressMessageId && this.editProgress && isCurrent()) {
        try {
          await this.editProgress(msg.chatId, progressMessageId, "Arquivo enviado. Download concluído.");
          this.recordOutbound(msg.chatId, progressMessageId, "Arquivo enviado. Download concluído.");
        } catch { /* The delivered document itself confirms completion when edits are unavailable. */ }
      }
      if (sticker && "sticker" in sticker && sticker.audio && sticker.audioMode === "separate" && this.stickers && isCurrent()) {
        const audio = await this.stickers.sendAudio(msg.chatId, sticker.audio);
        this.recordOutbound(msg.chatId, audio.messageId, "[Áudio da figurinha]");
      }
      this.lastSentAt.set(msg.chatId, Date.now());
      this.lastError = null;

      this.pushActivity({
        kind: "sent",
        chatId: msg.chatId,
        detail: truncate(reply, 120),
        messageId,
      });
    } catch (err) {
      if (!isCurrent()) return;
      const message = err instanceof Error ? err.message : String(err);
      if ((downloaded && "path" in downloaded) || (background && "path" in background)) {
        const text = background ? "O fundo foi removido, mas não consegui enviar o PNG. Confira a conexão e tente novamente." : "O download terminou, mas não consegui enviar o arquivo. Tente novamente com o link; se persistir, confira a conexão do WhatsApp.";
        try {
          const failed = await this.sendText(msg.chatId, text);
          this.recordOutbound(msg.chatId, failed.messageId, text);
        } catch { /* A disconnected session cannot receive the failure notice. */ }
      }
      this.lastError = message;
      this.setPhase("error");
      this.pushActivity({
        kind: "error",
        chatId: msg.chatId,
        detail: message,
        messageId: msg.messageId,
      });
      this.emitStatus();
    } finally {
      if (background && "path" in background) await background.cleanup().catch(error => console.warn("[zapia-rembg] limpeza", error));
      if (downloaded && "path" in downloaded) await downloaded.cleanup().catch(error => console.warn("[zapia-download] limpeza", error));
      if (this.activeReplies.get(job) === "sending") {
        this.endSend(msg.chatId);
        const queued = this.pendingLatest.get(msg.chatId);
        if (queued && this.enabled && !this.debounceTimers.has(msg.chatId)) this.scheduleReply(queued);
      }
      const busy = (this.busyChats.get(msg.chatId) ?? 1) - 1;
      if (busy > 0) this.busyChats.set(msg.chatId, busy); else this.busyChats.delete(msg.chatId);
      this.activeReplies.delete(job);
      if (isCurrent() && !this.downloads?.choices?.hasPending(msg.chatId)) this.scheduleFollowUp(msg.chatId);
      if (this.chatGenerations.get(msg.chatId) === gen) this.chatGenerations.delete(msg.chatId);
      this.finishIdleIfQuiet();
    }
  }

  private beginSend(chatId: string): void {
    this.sendingChats.set(chatId, (this.sendingChats.get(chatId) ?? 0) + 1);
  }

  private endSend(chatId: string): void {
    const count = this.sendingChats.get(chatId) ?? 0;
    if (count <= 1) this.sendingChats.delete(chatId);
    else this.sendingChats.set(chatId, count - 1);
  }

  private finishIdleIfQuiet(): void {
    if (!this.enabled) this.setPhase("idle");
    else if ([...this.activeReplies.values()].includes("sending")) this.setPhase("sending");
    else if (this.activeReplies.size > 0) this.setPhase("generating");
    else if (this.debounceTimers.size > 0) this.setPhase("debouncing");
    else this.setPhase(this.lastError ? "error" : "idle");
    this.emitStatus();
  }

  private clearDebounces(): void {
    // Invalidates already-running generations too, even after an off/on toggle.
    this.chatGenerations.clear();
    for (const t of this.debounceTimers.values()) clearTimeout(t);
    this.debounceTimers.clear();
    this.pendingLatest.clear();
  }

  private setPhase(phase: PipelinePhase): void {
    this.phase = phase;
  }

  private emitStatus(): void {
    this.emit("status", this.getStatus());
  }

  private pushActivity(partial: {
    kind: PipelineActivityKind;
    chatId: string;
    detail: string;
    messageId?: string;
  }): void {
    const entry: PipelineActivity = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      at: Date.now(),
      kind: partial.kind,
      chatId: partial.chatId,
      detail: partial.detail,
      messageId: partial.messageId,
    };
    this.activity.unshift(entry);
    if (this.activity.length > this.activityLimit) {
      this.activity.length = this.activityLimit;
    }
    this.lastActivityAt = entry.at;
    this.emit("activity", entry);
  }
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + "…";
}
