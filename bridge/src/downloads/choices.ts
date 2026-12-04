import type { InboundMessage } from "../protocol/types.js";
import { videoRequest, type DownloadRequest, type DownloadFormat, type DownloadResolution } from "./service.js";

export type DownloadChoice = { text: string } | { request: DownloadRequest };
type Pending = { url: string; stage: "format" | "resolution" | "delivery"; format?: DownloadFormat; resolution?: DownloadResolution; expires: number };
const FORMATS = "Como quer baixar?\n1 · MP4 (vídeo)\n2 · MOV (vídeo)\n3 · M4A (só áudio)\n4 · MP3 (só áudio)\n\nResponda com o número ou formato. Para sair: cancelar.";
const RESOLUTIONS = "Qual resolução máxima?\n1 · Melhor disponível\n2 · 2160p (4K)\n3 · 1440p (2K)\n4 · 1080p\n5 · 720p\n6 · 480p\n7 · 360p\n\nDepende do original; não aumenta a resolução. Para sair: cancelar.";
const heights = ["best", 2160, 1440, 1080, 720, 480, 360] as const;
const deliveryPrompt = (format: DownloadFormat) => `Como quer receber?\n1 · Arquivo .${format}\n2 · ${format === "mov" ? "Vídeo no chat (convertido para MP4)" : format === "mp4" ? "Vídeo no chat" : "Áudio no chat"}\n\nArquivo evita compressão do WhatsApp. O envio normal pode ter compressão e limites menores; se não couber, aviso e envio como arquivo. Para sair: cancelar.`;
const normalize = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();

/** Isolated by both chat and participant, so another group member cannot choose for you. */
export class DownloadChoices {
  private pending = new Map<string, Pending>();
  constructor(private now = Date.now) {}
  private key(msg: InboundMessage): string | undefined {
    if (msg.chatId.endsWith("@g.us") && !msg.senderId) return;
    return JSON.stringify([msg.chatId, msg.senderId ?? msg.chatId]);
  }
  hasPending(chatId: string): boolean {
    this.expire();
    return [...this.pending.entries()].some(([key]) => JSON.parse(key)[0] === chatId);
  }
  clear(chatId?: string): void {
    if (!chatId) this.pending.clear();
    else for (const key of this.pending.keys()) if (JSON.parse(key)[0] === chatId) this.pending.delete(key);
  }
  private expire(): void {
    for (const [key, state] of this.pending) if (state.expires <= this.now()) this.pending.delete(key);
  }
  handle(msg: InboundMessage): DownloadChoice | undefined {
    if (msg.fromMe) return;
    this.expire();
    const key = this.key(msg);
    const request = videoRequest(msg.text);
    if (request) {
      if (request.error || !request.url) return { text: request.error! };
      if (!key) return { text: "Não identifiquei quem pediu no grupo. Envie o pedido no privado." };
      if (this.pending.size >= 200 && !this.pending.has(key)) return { text: "Há muitos pedidos em escolha. Tente novamente em instantes." };
      this.pending.set(key, { url: request.url, stage: "format", expires: this.now() + 15 * 60_000 });
      return { text: FORMATS + (msg.chatId.endsWith("@g.us") ? "\nNo modo Só quando mencionado, marque o bot em cada escolha." : "") };
    }
    if (!key) return;
    const state = this.pending.get(key);
    if (!state) return;
    const text = normalize(msg.text);
    if (text === "cancelar" || text === "/cancelar") {
      this.pending.delete(key); return { text: "Download cancelado." };
    }
    // Other conversation and commands continue normally while a choice is pending.
    if (!/^(?:\d+|\.?mp[34]|\.?m4a|\.?mov|\d+p|[24]k|melhor(?: disponivel)?|original|arquivo|documento|chat|normal|video|audio)$/.test(text)) return;
    state.expires = this.now() + 15 * 60_000;
    if (state.stage === "format") {
      const aliases: Record<string, DownloadFormat> = { "1": "mp4", "2": "mov", "3": "m4a", "4": "mp3", mp4: "mp4", mov: "mov", m4a: "m4a", mp3: "mp3" };
      const format = aliases[text.replace(/^\./, "")];
      if (!format) return { text: FORMATS };
      state.format = format;
      state.stage = format === "m4a" || format === "mp3" ? "delivery" : "resolution";
      return { text: state.stage === "delivery" ? deliveryPrompt(format) : RESOLUTIONS };
    }
    if (state.stage === "resolution") {
      let height: DownloadResolution | undefined;
      if (/^[1-7]$/.test(text)) height = heights[Number(text) - 1];
      else if (/^(?:melhor(?: disponivel)?|original)$/.test(text)) height = "best";
      else if (text === "4k") height = 2160;
      else if (text === "2k") height = 1440;
      else { const n = Number(text.replace(/p$/, "")); if (heights.some(height => height === n)) height = n as DownloadResolution; }
      if (height === undefined) return { text: RESOLUTIONS };
      state.resolution = height; state.stage = "delivery";
      return { text: deliveryPrompt(state.format!) };
    }
    const delivery = /^(?:1|arquivo|documento)$/.test(text) ? "document" : /^(?:2|chat|normal|video|audio)$/.test(text) ? "chat" : undefined;
    if (!delivery) return { text: deliveryPrompt(state.format!) };
    this.pending.delete(key);
    return { request: { url: state.url, format: state.format, resolution: state.resolution ?? "best", delivery } };
  }
}
