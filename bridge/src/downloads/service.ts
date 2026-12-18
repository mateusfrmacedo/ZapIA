import { spawn } from "node:child_process";
import { mkdtemp, realpath, stat, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mediaConfig } from "../stickers/service.js";

export type DownloadFormat = "mp4" | "mov" | "m4a" | "mp3";
export type DownloadResolution = "best" | 360 | 480 | 720 | 1080 | 1440 | 2160;
export type DownloadRequest = { url?: string; error?: string; format?: DownloadFormat; resolution?: DownloadResolution; delivery?: "document" | "chat" };
export const MAX_VIDEO_BYTES = 2_000_000_000;
export const SENDING_VIDEO = "Download concluído. Estou enviando o arquivo…";
export const DOWNLOAD_HELP = "Escreva baixar e o link público de um vídeo. Exemplo: baixar https://www.youtube.com/watch?v=VIDEO\nAceita YouTube, Instagram, TikTok, X/Twitter, Facebook e Vimeo. Escolha MP4 ou MOV para vídeo; M4A ou MP3 para só áudio. Depois escolha a resolução do vídeo e se recebe como arquivo ou direto no chat. Sem limite de duração; até 2 GB como arquivo.";
export function videoRequest(text: string): DownloadRequest | undefined {
  const match = text.trim().match(/^[!/]?(?:baixar|download)(?:\s+([\s\S]+))?$/i);
  if (!match) {
    if (!/^https:\/\/\S+$/i.test(text.trim())) return;
    const bare = videoRequest(`baixar ${text.trim()}`);
    return bare?.url ? bare : undefined;
  }
  try {
    const raw = (match[1] ?? "").trim().replace(/^<([^<>]+)>$/, "$1");
    if (!raw || raw.length > 4096 || /\s/.test(raw)) throw Error();
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443")) throw Error();
    if (!/^(?:(?:www\.|m\.)?youtube\.com|youtu\.be|(?:www\.)?instagram\.com|(?:www\.|vm\.|vt\.)?tiktok\.com|(?:www\.)?(?:x|twitter)\.com|(?:www\.|player\.)?vimeo\.com|(?:www\.|m\.)?facebook\.com|fb\.watch)$/.test(url.hostname)) throw Error();
    return { url: url.href };
  } catch { return { error: DOWNLOAD_HELP }; }
}
export type DownloadProgress = { event: "progress"; phase?: string; eta?: number | null; percent?: number | null };
export type DownloadedVideo = { duration?: number; width?: number; height?: number; jpegThumbnail?: Buffer; delivery?: "document" | "chat"; path: string; filename: string; mimeType: string; description: string; cleanup: () => Promise<void> };
export type VideoReply = DownloadedVideo | { text: string };
type WorkerResult = { event: "result"; path: string; filename: string; duration?: number; width?: number; height?: number; thumbnail?: string } | { event: "error"; message: string };
export type VideoOptions = { sourceDir: string; python: string; pythonPath: string; ffmpeg: string; ffprobe: string; node: string; timeoutMs?: number; progressIntervalMs?: number };
export function videoOptions(): VideoOptions {
  const sourceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../video-service");
  const resources = path.dirname(sourceDir);
  const media = mediaConfig();
  return { sourceDir, python: process.env.ZAPIA_VIDEO_PYTHON ?? path.join(resources, "python/bin/python3.12"),
    pythonPath: process.env.ZAPIA_VIDEO_PYTHONPATH ?? path.join(resources, "mlx-packages"),
    ffmpeg: media.ffmpeg, ffprobe: media.ffprobe, node: process.execPath };
}
export function progressText(event: DownloadProgress): string {
  const phase = event.phase === "áudio" ? "áudio" : event.phase === "preparando arquivo" ? "arquivo" : "vídeo";
  if (phase === "arquivo") return "Vídeo baixado. Estou preparando o arquivo sem recomprimir…";
  const percent = typeof event.percent === "number" && Number.isFinite(event.percent) ? ` ${Math.max(0, Math.min(100, event.percent)).toFixed(0)}%` : "";
  let remaining = "tempo restante ainda não disponível";
  if (typeof event.eta === "number" && Number.isFinite(event.eta) && event.eta >= 0) {
    const seconds = Math.ceil(event.eta);
    remaining = seconds < 60 ? `cerca de ${Math.max(1, seconds)} s restantes` : `cerca de ${Math.ceil(seconds / 60)} min restantes`;
  }
  return `${event.phase === "convertendo" ? "Convertendo para o formato escolhido" : `Baixando ${phase}`}${percent} · ${remaining} (estimativa desta etapa).`;
}

async function runWorker(url: string, folder: string, options: VideoOptions, current: () => boolean, progress: (event: DownloadProgress) => void, request?: DownloadRequest): Promise<WorkerResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(options.python, ["-u", path.join(options.sourceDir, "worker.py"), "--url", url, "--folder", folder,
      "--ffmpeg", options.ffmpeg, "--ffprobe", options.ffprobe, "--node", options.node,
      ...(request?.format ? ["--format", request.format, "--resolution", String(request.resolution ?? "best"), "--delivery", request.delivery ?? "document"] : [])], {
      detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, PYTHONPATH: options.pythonPath, PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1" },
    });
    let buffer = "", diagnostics = "", result: WorkerResult | undefined;
    let failure: Error | undefined;
    const kill = () => { try { if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL"); } catch { child.kill("SIGKILL"); } };
    // No default wall-clock deadline: long videos and slow connections can finish.
    const timeout = options.timeoutMs == null ? undefined : setTimeout(() => {
      failure = new Error("O download excedeu o tempo configurado."); kill();
    }, options.timeoutMs);
    const cancel = setInterval(() => { if (!current()) { failure = new Error("Download cancelado."); kill(); } }, 500);
    const finish = () => { clearTimeout(timeout); clearInterval(cancel); };
    child.stdout.on("data", bytes => {
      buffer += bytes.toString();
      if (buffer.length > 65536) { failure = new Error("Resposta inválida do downloader."); kill(); return; }
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        try {
          const event = JSON.parse(line) as WorkerResult | DownloadProgress;
          if (event.event === "progress") progress(event);
          else if (event.event === "result" || event.event === "error") result = event;
        } catch { /* Dependency diagnostics must not enter the JSON protocol. */ }
      }
    });
    child.stderr.on("data", bytes => { diagnostics = (diagnostics + bytes.toString()).slice(-3000); });
    child.once("error", error => { finish(); reject(error); });
    child.once("close", code => {
      finish();
      if (failure) reject(failure);
      else if (code !== 0 || !result) { console.error("[zapia-download]", diagnostics); reject(new Error("Não consegui iniciar o downloader. Reinstale a versão completa do ZapIA.")); }
      else resolve(result);
    });
  });
}

/** The queue includes delivery: a new download waits until the previous file is sent/cleaned. */
export class VideoDownloadService {
  private size = 0;
  private tail: Promise<void> = Promise.resolve();
  constructor(private options = videoOptions, private run = runWorker) {}
  async reply(request: DownloadRequest, current: () => boolean, notify: (text: string) => Promise<void>): Promise<VideoReply> {
    if (!request.url) return { text: request.error ?? DOWNLOAD_HELP };
    if (this.size >= 3) return { text: "A fila de downloads está cheia. Tente novamente após os arquivos atuais." };
    const queued = this.size > 0;
    this.size++;
    const notice = queued ? notify("Seu download está na fila. Avisarei quando começar; ainda não há estimativa de tempo.").catch(() => {}) : Promise.resolve();
    let deliver!: (reply: VideoReply) => void;
    const answer = new Promise<VideoReply>(resolve => { deliver = resolve; });
    const job = this.tail.then(async () => {
      let folder: string | undefined;
      try {
        await notice;
        if (!current()) { deliver({ text: "Download cancelado." }); return; }
        const options = this.options();
        folder = await mkdtemp(path.join(tmpdir(), "zapia-download-"));
        await notify("Estou buscando o vídeo. Avisarei o progresso e o tempo estimado assim que o site informar…");
        let last = 0, phase = "", hadEta = false, messages = Promise.resolve();
        const result = await this.run(request.url!, folder, options, current, event => {
          if (!current()) return;
          const now = Date.now(), changed = event.phase !== phase;
          const hasEta = typeof event.eta === "number" && Number.isFinite(event.eta) && event.eta >= 0;
          if (!changed && !(hasEta && !hadEta) && now - last < (options.progressIntervalMs ?? 20_000)) return;
          phase = event.phase ?? ""; last = now; hadEta = hasEta;
          messages = messages.then(async () => { if (current()) await notify(progressText(event)); }).catch(error => console.warn("[zapia-download] aviso não enviado", error));
        }, request);
        await messages;
        if (result.event === "error") { deliver({ text: result.message }); return; }
        if (!current()) { deliver({ text: "Download cancelado." }); return; }
        const output = await realpath(result.path), root = await realpath(folder);
        if (!output.startsWith(root + path.sep)) throw new Error("Arquivo de download inválido.");
        const info = await stat(output);
        if (!info.isFile() || !info.size || info.size > MAX_VIDEO_BYTES) throw new Error("O vídeo ultrapassa os 2 GB aceitos pelo WhatsApp. Tente um arquivo menor.");
        const filename = path.basename(String(result.filename)).replace(/[\x00-\x1f]/g, "").slice(0, 180);
        const mimeType = ({ ".m4a": "audio/mp4", ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".webm": "video/webm", ".mkv": "video/x-matroska", ".mov": "video/quicktime" } as Record<string, string>)[path.extname(output)] ?? "application/octet-stream";
        let delivery = request.delivery ?? "document";
        const normalLimit = mimeType.startsWith("audio/") ? 16_000_000 : 100_000_000;
        if (delivery === "chat" && info.size > normalLimit) {
          await notify(`A mídia ficou maior que ${normalLimit / 1_000_000} MB para envio normal. Vou enviar como arquivo, sem reduzir a qualidade para caber.`);
          delivery = "document";
        }
        let release!: () => void;
        const released = new Promise<void>(resolve => { release = resolve; });
        let cleaned = false;
        const duration = typeof result.duration === "number" && Number.isFinite(result.duration) && result.duration > 0 ? result.duration : undefined;
        const width = typeof result.width === "number" && result.width > 0 ? result.width : undefined;
        const height = typeof result.height === "number" && result.height > 0 ? result.height : undefined;
        const jpegThumbnail = typeof result.thumbnail === "string" && result.thumbnail.length <= 32_000 ? Buffer.from(result.thumbnail, "base64") : undefined;
        deliver({ path: output, filename, delivery, mimeType, duration, width, height, jpegThumbnail,
          description: `[Mídia baixada: ${filename}]`, cleanup: async () => {
            if (cleaned) return; cleaned = true;
            try { await rm(root, { recursive: true, force: true }); } finally { release(); }
          } });
        await released;
      } catch (error) {
        console.error("[zapia-download]", error);
        const message = error instanceof Error ? error.message : "";
        const expected = /^(O download excedeu|Download cancelado|Não consegui iniciar|O vídeo ultrapassa)/.test(message);
        deliver({ text: expected ? message : "Não consegui baixar ou preparar esse vídeo. Confira o link e tente novamente; se persistir, reinstale a versão completa do ZapIA." });
      } finally {
        if (folder) await rm(folder, { recursive: true, force: true });
      }
    }).finally(() => { this.size--; });
    this.tail = job.catch(() => {});
    return answer;
  }
}
