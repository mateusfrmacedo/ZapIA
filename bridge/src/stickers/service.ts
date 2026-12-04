import { createRequire } from "node:module";
import { collectMedia, convertMedia, type MediaConfig } from "./media.js";

export const CREATING_STICKER = "Estou criando sua figurinha. Aguarde um instante…";
export const MAX_MEDIA_BYTES = 20 * 1024 * 1024;
export const COMMANDS = "*agora eu posso:*\n\n*Figurinhas*\n• Foto ou vídeo (até 7 s / 20 MB) com a legenda *figurinha*. Também vale responder à mídia com essa palavra.\n• *figurinha !sem-audio* — sem som.\n• *figurinha !audio-separado* — som em outra mensagem. O padrão mantém som na figurinha, quando o WhatsApp oferece suporte.\n\n*Baixar vídeos*\n• *baixar LINK* ou *download LINK* — envia o vídeo como arquivo, sem recompressão.\n• Exemplo: baixar https://www.youtube.com/watch?v=VIDEO\n• YouTube, Instagram, TikTok, X/Twitter, Facebook e Vimeo. Link público, um vídeo por pedido, sem limite de duração, até 2 GB por arquivo (limite do WhatsApp).\n• Aviso de início, progresso com tempo estimado quando disponível e aviso de envio. A estimativa de vídeo/áudio é por etapa.\n\n*Conversar com IA*\n• Posso conversar e responder perguntas com IA local, sem cota de mensagens; explicar assuntos e ajudar com textos, ideias, estudos e programação. Escreva normalmente, por exemplo: *me explica isso em uma frase*.\n• Requer modo IA ou Menu + IA e modelo Pronto no app. Personalidade editável em Ajustes → Personalidade.\n\n*Criar e editar imagens*\n• */imagem um gato astronauta* — cria uma imagem.\n• Responda a uma foto com */editar troque o fundo por uma praia* — edita.\n• Requer ComfyUI configurado.\n\n*Atendimento*\n• *menu* ou *voltar* — mostra as opções programadas, quando o menu está configurado.\n• Para o dono da conta: envie *!encerrar* no seu WhatsApp para retomar o bot após atendimento humano.\n\n*No aplicativo*\n• Ajustes → Personalidade: edite o perfil e acrescente informações.\n• Atendimento: configure menus, saudação, horário e atendentes; envie comunicados para contatos autorizados, sem limite de destinatários.\n• Conversas → Manter conversa ativa: retomo o assunto após o intervalo escolhido, usando o histórico e variando os temas. Requer IA pronta e app aberto; em grupos, somente no modo Responder sempre.\n• Conversas: escolha chats ou ative Responder a todos, incluindo novos chats. Em Grupos, escolha Não responder, Só quando mencionado ou Responder sempre.\n\n*Ajuda*\n• *comandos*, *ajuda* ou *o que você faz?* — mostra esta lista.\n• Ative a conversa ou Responder a todos, além de Respostas e comandos no app. Nos grupos em modo menções, marque o bot com @ e escreva o pedido. As pausas de atendimento humano continuam valendo.";
export function botCommand(text: string): "sticker" | "help" | undefined {
  const normalized = text.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
  const question = normalized.replace(/[?!.,]+$/, "").trim();
  if (/^[!/]?(comandos|ajuda)$/.test(question) || /^(?:o ?que (?:voce|vc) (?:faz|pode fazer|sabe fazer)|quais (?:sao )?(?:os )?seus comandos)$/.test(question)) return "help";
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
