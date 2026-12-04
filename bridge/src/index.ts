/**
 * ZapIA WhatsApp bridge entrypoint (Phase 4 — MLX + pipeline).
 *
 * Env:
 *   ZAPIA_SOCKET  — Unix socket path (default: $TMPDIR/zapia-bridge.sock)
 *   ZAPIA_TOKEN   — session token required by session.hello
 *   ZAPIA_AUTH    — Baileys multi-file auth directory
 *                   (default: ~/Library/Application Support/ZapIA/baileys-auth on macOS)
 *   ZAPIA_DATA    — SQLite + pipeline data dir
 *                   (default: ~/Library/Application Support/ZapIA/data on macOS)
 *   ZAPIA_STUB_WA — if "1", skip real Baileys connect (UI/IPC smoke only)
 *   ZAPIA_ENGINE  — auto | mlx | stub (default auto: MLX if mlx-service up)
 *   ZAPIA_MLX_URL — mlx-service base URL (default http://127.0.0.1:8742)
 *   ZAPIA_MLX_MODEL — preferred catalog model id
 *   ZAPIA_COMFYUI_PORT — enable images using ComfyUI on 127.0.0.1 at this port
 */

import { migrateLegacyData } from "./compatibility.js";
import { fileURLToPath } from "node:url";
import { MlxRuntime } from "./pipeline/mlxRuntime.js";
import { DownloadChoices } from "./downloads/choices.js";
import { VideoDownloadService, videoRequest } from "./downloads/service.js";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { AutomationService, broadcastRecipients, parseAutomationConfig } from "./automation/service.js";
import path from "node:path";
import fs from "node:fs";
import { RpcServer } from "./rpc/server.js";
import { WhatsAppSession } from "./whatsapp/session.js";
import type { Chat, InboundMessage, SessionStatus } from "./protocol/types.js";
import { MessageStore } from "./pipeline/messageStore.js";
import { MessagePipeline } from "./pipeline/pipeline.js";
import { resolveEngineMode } from "./pipeline/mlxEngine.js";
import { SelectableReplyEngine } from "./pipeline/selectableEngine.js";
import { defaultModelId } from "./pipeline/models.js";
import { ComfyImageEngine, type DownloadImage } from "./images/comfyImageEngine.js";
import type { ModelStatus, PipelineConfigureParams } from "./protocol/types.js";

import { StickerService, botCommand, type DownloadSticker } from "./stickers/service.js";

function defaultAuthDir(): string {
  if (process.platform === "darwin") {
    return path.join(
      os.homedir(),
      "Library",
      "Application Support",
      "ZapIA",
      "baileys-auth",
    );
  }
  return path.join(os.homedir(), ".zapia", "baileys-auth");
}

function defaultDataDir(): string {
  if (process.platform === "darwin") {
    return path.join(
      os.homedir(),
      "Library",
      "Application Support",
      "ZapIA",
      "data",
    );
  }
  return path.join(os.homedir(), ".zapia", "data");
}

migrateLegacyData();

const socketPath =
  process.env.ZAPIA_SOCKET ?? path.join(os.tmpdir(), "zapia-bridge.sock");
const token = process.env.ZAPIA_TOKEN ?? "dev-token-change-me";
const authDir = process.env.ZAPIA_AUTH ?? defaultAuthDir();
const dataDir = process.env.ZAPIA_DATA ?? defaultDataDir();
const stubWa = process.env.ZAPIA_STUB_WA === "1";

fs.mkdirSync(authDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

let session: WhatsAppSession | null = null;
let stubStatus: SessionStatus = {
  state: "disconnected",
  me: null,
  lastError: stubWa ? "Stub mode (ZAPIA_STUB_WA=1)" : null,
};
const stubAutoReply = new Map<string, boolean>();
const stubChats: Chat[] = [
  {
    id: "5511999999999@s.whatsapp.net",
    name: "Exemplo (stub)",
    isGroup: false,
    autoReply: false,
    lastMessagePreview: "Olá!",
    lastMessageAt: Date.now() - 60_000,
  },
  {
    id: "5511888888888@s.whatsapp.net",
    name: "Maria (stub)",
    isGroup: false,
    autoReply: false,
    lastMessagePreview: "Tudo bem?",
    lastMessageAt: Date.now() - 120_000,
  },
  {
    id: "120363@g.us",
    name: "Grupo stub",
    isGroup: true,
    autoReply: false,
    lastMessagePreview: "oi grupo",
    lastMessageAt: Date.now() - 180_000,
  },
];

const messageStore = new MessageStore(path.join(dataDir, "messages.sqlite"));
const replyEngine = new SelectableReplyEngine({
  mode: resolveEngineMode(),
  modelId: process.env.ZAPIA_MLX_MODEL || defaultModelId(),
});

const mlxRuntime = new MlxRuntime({
  sourceDir: process.env.ZAPIA_MLX_SOURCE ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../mlx-service"),
  dataDir: path.join(dataDir, "mlx"),
  baseUrl: process.env.ZAPIA_MLX_URL ?? "http://127.0.0.1:8742",
  python: process.env.ZAPIA_MLX_PYTHON,
  pythonPath: process.env.ZAPIA_MLX_PYTHONPATH,
  enabled: !stubWa && resolveEngineMode() !== "stub" && process.env.ZAPIA_MLX_MANAGED !== "0"
    && process.platform === "darwin" && process.arch === "arm64",
});
let preparingModel: string | null = null;
let preparationEpoch = 0;
let preparationTail: Promise<void> = Promise.resolve();

function prepareQwen(modelId: string, force = false): void {
  if (!mlxRuntime.enabled || modelId === "apple-intelligence") {
    preparationEpoch++; preparingModel = null;
    replyEngine.setPreparation(modelId, null);
    return;
  }
  if (preparingModel === modelId || (!force && replyEngine.getStatus().state === "ready")) return;
  const epoch = ++preparationEpoch;
  preparingModel = modelId;
  const current = () => epoch === preparationEpoch;
  replyEngine.setPreparation(modelId, "Iniciando Qwen no Mac…");
  notifyModelStatus(replyEngine.getStatus());
  const task = preparationTail.then(async () => {
    try {
      if (!current()) return;
      await mlxRuntime.start(modelId);
      if (!current()) return;
      await replyEngine.setModelId(modelId);
      if (!current()) return;
      replyEngine.setPreparation(modelId, "Baixando e carregando o modelo. A primeira vez pode levar vários minutos. Mantenha o Mac conectado à internet.");
      notifyModelStatus(replyEngine.getStatus());
      const loaded = await replyEngine.reload();
      if (!current()) return;
      if (loaded.lastError || loaded.state === "error") throw new Error(loaded.lastError ?? "Não foi possível carregar o Qwen.");
      // reload's public status still includes the preparation overlay until it is cleared.
      replyEngine.setPreparation(modelId, null);
      if (replyEngine.getStatus().state !== "ready") throw new Error(replyEngine.getStatus().lastError ?? "O Qwen não ficou pronto. Use Preparar Qwen para tentar novamente.");
    } catch (error) {
      if (current()) replyEngine.setPreparation(modelId, error instanceof Error ? error.message : String(error), true);
    } finally {
      if (current()) { preparingModel = null; notifyModelStatus(replyEngine.getStatus()); }
    }
  });
  preparationTail = task.catch(() => {});
}

function getStatus(): SessionStatus {
  return session ? session.getStatus() : { ...stubStatus };
}

function listChats(): Chat[] {
  if (session) return session.listChats();
  return stubChats.map((c) => ({
    ...c,
    autoReply: stubAutoReply.get(c.id) ?? c.autoReply,
  }));
}

function selectedChatIds(): string[] {
  if (session) return session.selectedChatIds();
  return [...stubAutoReply.entries()].filter(([, v]) => v).map(([id]) => id);
}

function isChatSelected(chatId: string): boolean {
  if (session) return session.selectedChatIds().includes(chatId);
  return stubAutoReply.get(chatId) === true;
}

function isGroupChat(chatId: string): boolean {
  if (session) {
    const chat = session.listChats().find((c) => c.id === chatId);
    if (chat) return chat.isGroup;
  } else {
    const chat = stubChats.find((c) => c.id === chatId);
    if (chat) return chat.isGroup;
  }
  return chatId.endsWith("@g.us");
}

function syncStubSelection(chatIds: string[]): { ok: true; chatIds: string[] } {
  stubAutoReply.clear();
  for (const id of chatIds) stubAutoReply.set(id, true);
  for (const c of stubChats) {
    c.autoReply = stubAutoReply.get(c.id) ?? false;
  }
  return { ok: true as const, chatIds: [...stubAutoReply.keys()] };
}

async function sendMessage(chatId: string, text: string): Promise<{ messageId: string }> {
  if (session) return session.sendText(chatId, text);
  if (stubWa) {
    // Pipeline records outbound after a successful send; stub only fakes the id.
    return { messageId: `stub-out-${Date.now()}` };
  }
  const err = new Error("WhatsApp not connected") as Error & { code: number };
  err.code = -32010;
  throw err;
}

const automation = new AutomationService(path.join(dataDir, "atendimento.json"));
const comfyPort = process.env.ZAPIA_COMFYUI_PORT;
const imageEngine = comfyPort ? new ComfyImageEngine(
  Number(comfyPort), Number(process.env.ZAPIA_IMAGE_RESOLUTION ?? 768),
) : undefined;

const pipeline = new MessagePipeline(
  {
    routeReply: (msg, command) => (command === "download" || botCommand(msg.text) || videoRequest(msg.text)) && automation.canReply(msg.chatId) ? undefined : automation.reply(msg, listChats().find(c=>c.id===msg.chatId)?.name ?? ""),
    onManualMessage: (msg) => automation.manual(msg),
    canFollowUp: (chatId) => getStatus().state === "connected" && automation.canKeepConversation(chatId),
    store: messageStore,
    engine: replyEngine,
    sendText: sendMessage,
    editProgress: async (chatId, messageId, text) => {
      if (session) await session.editProgress(chatId, messageId, text);
      else if (!stubWa) throw new Error("WhatsApp not connected");
    },
    downloads: {
      choices: new DownloadChoices(),
      canReply: (chatId) => automation.canReply(chatId),
      engine: new VideoDownloadService(),
      send: async (chatId, file) => {
        if (session) return file.delivery === "chat" ? session.sendDownloadedMedia(chatId, file) : session.sendDocument(chatId, file);
        if (stubWa) return { messageId: `stub-document-${randomUUID()}` };
        throw new Error("WhatsApp not connected");
      },
    },
    stickers: {
      engine: new StickerService(),
      send: async (chatId, sticker, animated, audio, duration) => {
        if (session) return session.sendSticker(chatId, sticker, animated, audio, duration);
        if (stubWa) return { messageId: `stub-sticker-${randomUUID()}` };
        throw new Error("WhatsApp not connected");
      },
      sendAudio: async (chatId, audio) => {
        if (session) return session.sendAudio(chatId, audio);
        if (stubWa) return { messageId: `stub-audio-${randomUUID()}` };
        throw new Error("WhatsApp not connected");
      },
    },
    images: imageEngine && {
      engine: imageEngine,
      send: async (chatId, image) => {
        if (session) return session.sendImage(chatId, image);
        if (stubWa) return { messageId: `stub-out-${randomUUID()}` };
        throw new Error("WhatsApp not connected");
      },
    },
    isSelected: isChatSelected,
    selectedCount: () => selectedChatIds().length,
    isGroup: isGroupChat,
  },
  { enabled: false },
);

const rpc = new RpcServer(token, {
  getStatus,
  listChats,
  setAutoReply: ({ chatId, enabled }) => {
    if (!enabled) pipeline.cancelChat(chatId);
    if (session) session.setAutoReply(chatId, enabled);
    else {
      stubAutoReply.set(chatId, enabled);
      const chat = stubChats.find((c) => c.id === chatId);
      if (chat) chat.autoReply = enabled;
    }
    pipeline.refreshFollowUps();
    rpc.notify("pipeline.status", pipeline.getStatus());
    return { ok: true as const, chatId, enabled };
  },
  syncSelection: ({ chatIds }) => {
    for (const previous of selectedChatIds()) if (!chatIds.includes(previous)) pipeline.cancelChat(previous);
    if (session) {
      session.syncSelection(chatIds);
      pipeline.refreshFollowUps();
      rpc.notify("pipeline.status", pipeline.getStatus());
      return { ok: true as const, chatIds: session.selectedChatIds() };
    }
    const result = syncStubSelection(chatIds);
    pipeline.refreshFollowUps();
    rpc.notify("pipeline.status", pipeline.getStatus());
    return result;
  },
  automationPreview: (value) => parseAutomationConfig(value),
  automationGet: () => automation.getConfig(),
  automationSave: (value) => {
    const config = automation.save(value);
    pipeline.cancelPending();
    pipeline.refreshFollowUps();
    return config;
  },
  broadcastSend: async ({ numeros, mensagem, consentimento }) => {
    if (consentimento !== true) throw Error("Confirme a autorização dos contatos.");
    if (getStatus().state !== "connected") throw Error("Conecte o WhatsApp antes de enviar.");
    const recipients = broadcastRecipients(numeros);
    if (!mensagem.trim()) throw Error("Digite a mensagem.");
    const failures: {numero: string; erro: string}[] = [];
    let enviados = 0;
    for (const chatId of recipients) {
      try {
        automation.pause(chatId); pipeline.cancelChat(chatId);
        const result = await sendMessage(chatId, mensagem.trim());
        pipeline.recordOutbound(chatId, result.messageId, mensagem.trim());
        enviados++;
      } catch (err) { failures.push({numero: chatId.split('@')[0], erro: String(err)}); }
      if (enviados+failures.length < recipients.length) await new Promise(resolve=>setTimeout(resolve, 2000));
    }
    return { enviados, falhas: failures };
  },
  sendMessage: async ({ chatId, text }) => {
    automation.pause(chatId); pipeline.cancelChat(chatId);
    const result = await sendMessage(chatId, text);
    pipeline.recordOutbound(chatId, result.messageId, text);
    return result;
  },
  reconnect: async () => {
    if (stubWa) {
      stubStatus = { state: "qr", me: null, lastError: null };
      rpc.notify("session.status", stubStatus);
      rpc.notify("qr.update", {
        qr: "ZapIA-STUB-QR-PLACEHOLDER-scan-disabled-in-stub-mode",
      });
      return stubStatus;
    }
    if (!session) {
      session = wireSession(new WhatsAppSession(authDir));
    }
    return session.reconnect();
  },
  logout: async () => {
    if (stubWa) {
      stubStatus = {
        state: "logged_out",
        me: null,
        lastError: null,
      };
      rpc.notify("session.status", stubStatus);
      rpc.notify("qr.update", { qr: null });
      return stubStatus;
    }
    if (!session) {
      session = wireSession(new WhatsAppSession(authDir));
    }
    return session.logout();
  },
  pipelineGetStatus: () => pipeline.getStatus(),
  pipelineSetEnabled: ({ enabled }) => pipeline.setEnabled(enabled),
  pipelineConfigure: async (params) => {
    // Apply the prompt on arrival: a slow model configuration must not overwrite a newer edit.
    pipeline.configure(params);
    await applyModelFromPipelineConfig(params);
    return pipeline.getStatus();
  },
  pipelineGetActivity: (limit) => ({ activities: pipeline.getActivity(limit) }),
  pipelineSimulateInbound: async ({ chatId, text, fromMe, isGroup }) => {
    const messageId = `sim-${randomUUID()}`;
    const inbound: InboundMessage = {
      chatId,
      messageId,
      text,
      fromMe: Boolean(fromMe),
      timestamp: Date.now(),
    };
    rpc.notify("messages.inbound", inbound);
    pipeline.handleInbound(inbound, {
      isGroup: typeof isGroup === "boolean" ? isGroup : isGroupChat(chatId),
    });
    // Touch stub chat preview
    const chat = stubChats.find((c) => c.id === chatId);
    if (chat) {
      chat.lastMessagePreview = text.slice(0, 120);
      chat.lastMessageAt = inbound.timestamp;
      rpc.notify("chats.updated", { chats: listChats() });
    }
    return { ok: true as const, messageId };
  },
  modelGetStatus: async () => replyEngine.getStatus(),
  modelConfigure: async ({ modelId }) => {
    await replyEngine.setModelId(modelId);
    prepareQwen(modelId);
    pipeline.setEngine(replyEngine);
    rpc.notify("model.status", replyEngine.getStatus());
    rpc.notify("pipeline.status", pipeline.getStatus());
    return replyEngine.getStatus();
  },
  modelReload: async () => {
    const selected = replyEngine.getStatus().modelId;
    if (selected !== "apple-intelligence" && mlxRuntime.enabled) {
      prepareQwen(selected, true);
      return replyEngine.getStatus();
    }
    const status = await replyEngine.reload();
    pipeline.setEngine(replyEngine);
    rpc.notify("model.status", status);
    rpc.notify("pipeline.status", pipeline.getStatus());
    return status;
  },
});

async function applyModelFromPipelineConfig(params: PipelineConfigureParams): Promise<void> {
  if (typeof params.modelId === "string" && params.modelId.trim()) {
    await replyEngine.setModelId(params.modelId.trim());
    prepareQwen(params.modelId.trim());
    pipeline.setEngine(replyEngine);
    rpc.notify("model.status", replyEngine.getStatus());
  }
}

function notifyModelStatus(status: ModelStatus): void {
  rpc.notify("model.status", status);
}

pipeline.on("status", (status) => {
  rpc.notify("pipeline.status", status);
});
pipeline.on("activity", (activity) => {
  rpc.notify("pipeline.activity", activity);
});

function wireSession(s: WhatsAppSession): WhatsAppSession {
  s.on("status", (status: SessionStatus) => {
    if (status.state !== "connected") pipeline.cancelPending();
    else pipeline.refreshFollowUps();
    rpc.notify("session.status", status);
  });
  s.on("qr", (qr: string | null) => {
    rpc.notify("qr.update", { qr });
  });
  s.on("inbound", (msg: InboundMessage, downloadImage?: DownloadImage, downloadSticker?: DownloadSticker) => {
    rpc.notify("messages.inbound", msg);
    pipeline.handleInbound(msg, { isGroup: isGroupChat(msg.chatId), downloadImage, downloadSticker });
  });
  s.on("chats", (chats: Chat[]) => {
    rpc.notify("chats.updated", { chats });
  });
  return s;
}

async function main(): Promise<void> {
  const modelStatus = await replyEngine.refresh();
  pipeline.setEngine(replyEngine);

  await rpc.listen(socketPath);
  console.error(`[zapia-bridge] listening on ${socketPath}`);
  console.error(`[zapia-bridge] auth dir ${authDir}`);
  console.error(
    `[zapia-bridge] data dir ${dataDir} (engine=${replyEngine.id} backend=${modelStatus.backend} model=${modelStatus.modelId} state=${modelStatus.state})`,
  );
  notifyModelStatus(modelStatus);

  if (stubWa) {
    stubStatus = {
      state: "connected",
      me: { id: "stub@s.whatsapp.net", name: "Stub WA" },
      lastError: null,
    };
    rpc.notify("session.status", stubStatus);
    rpc.notify("qr.update", { qr: null });
    rpc.notify("chats.updated", { chats: listChats() });
    rpc.notify("pipeline.status", pipeline.getStatus());
    console.error("[zapia-bridge] stub WhatsApp mode — no Baileys socket; pipeline send is local-fake");
    return;
  }

  session = wireSession(new WhatsAppSession(authDir));
  await session.start();
  rpc.notify("pipeline.status", pipeline.getStatus());
}

async function shutdown(): Promise<void> {
  preparationEpoch++;
  pipeline.setEnabled(false);
  await session?.stop();
  await mlxRuntime.stop();
  messageStore.close();
  await rpc.close();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

main().catch((err) => {
  console.error("[zapia-bridge] fatal", err);
  process.exit(1);
});
