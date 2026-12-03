import { createRequire } from "node:module";
import { collectMedia, convertMedia, type MediaConfig } from "./media.js";

export const CREATING_STICKER = "Estou criando sua figurinha. Aguarde um instante…";
export const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
export const COMMANDS = "*Comandos do ZapIA*\n\n• figurinha — envie uma foto ou vídeo (até 7 segundos) com essa legenda, ou responda à mídia com figurinha.\n• figurinha !sem-audio — crie sem som.\n• figurinha !audio-separado — envie o som do vídeo como áudio.\n• comandos ou ajuda — mostre esta lista.\n• menu ou voltar — abra as opções do atendimento.\n• /imagem descrição — gere uma imagem (requer ComfyUI configurado).\n• /editar descrição — responda a uma foto para editá-la (requer ComfyUI configurado).";
export function botCommand(text: string): "sticker" | "help" | undefined {
  const normalized = text.trim().toLowerCase();
  if (/^[!/]?(comandos|ajuda)$/.test(normalized)) return "help";
  if (/^[!/]?figurinha(?:\s+!audio-separado|\s+!sem-audio)?$/.test(normalized)) return "sticker";
}
export type DownloadSticker = () => Promise<{ bytes: Buffer; type: "image" | "video" }>;
export type StickerReply = { sticker: Buffer; animated: boolean; audio?: Buffer; duration: number; description: string; audioMode: "native" | "separate" | "off" } | { text: string };
const require = createRequire(import.meta.url);
export function mediaConfig(): MediaConfig {
  return {
    ffmpeg: process.env.ZAPIA_FFMPEG_PATH || require("ffmpeg-static") || "ffmpeg",
    ffprobe: process.env.ZAPIA_FFPROBE_PATH || require("@ffprobe-installer/ffprobe").path,
    maxBytes: MAX_MEDIA_BYTES,
    audioMode: "native",
  };
}

// Uma conversão por vez, com fila limitada como no FigurinhaZap.
export class StickerService {
  private size = 0;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private convert = convertMedia, private config = mediaConfig) {}
  async reply(text: string, current: () => boolean, download?: DownloadSticker, onCreating: () => Promise<void> = async () => {}): Promise<StickerReply> {
    if (botCommand(text) === "help") return { text: COMMANDS };
    if (!download) return { text: "Envie uma imagem ou um vídeo de até 7 segundos com a legenda figurinha, ou responda à mídia com figurinha." };
    if (this.size >= 10) return { text: "A fila de figurinhas está cheia. Tente novamente em alguns instantes." };
    this.size++;
    const task = this.tail.then(async (): Promise<StickerReply> => {
      if (!current()) return { text: "Conversão cancelada." };
      try {
        const { bytes, type } = await download();
        if (!current()) return { text: "Conversão cancelada." };
        if (!bytes.length || bytes.length > MAX_MEDIA_BYTES) return { text: "Envie uma mídia de até 20 MB." };
        const audioMode = text.toLowerCase().includes("!sem-audio") ? "off"
          : text.toLowerCase().includes("!audio-separado") ? "separate" : "native";
        const result = await this.convert(bytes, type, { ...this.config(), audioMode }, async () => {
          if (!current()) throw new Error("Conversão cancelada");
          await onCreating();
        });
        return { ...result, audioMode, description: "[Figurinha criada]" };
      } catch (error) {
        console.error("[zapia-stickers] falha na conversão", error);
        const message = error instanceof Error ? error.message : "";
        return { text: message.includes("7 segundos") ? message : "Não consegui criar a figurinha. Envie outra imagem ou vídeo de até 7 segundos e 20 MB." };
      }
    }).finally(() => { this.size--; });
    this.tail = task.catch(() => {});
    return task;
  }
}
export { collectMedia };
