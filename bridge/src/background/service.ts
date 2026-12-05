import { spawn } from "node:child_process";
import { mkdtemp, writeFile, stat, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const maxReferenceBytes = 20 * 1024 * 1024;
export type DownloadImage = () => Promise<{ bytes: Buffer; mimeType: string }>;
export const BACKGROUND_HELP = "Envie uma foto com a legenda remover fundo, ou responda à foto com remover fundo. Devolvo um PNG com transparência como arquivo. Aceita JPEG, PNG ou WebP de até 20 MB e 40 megapixels.";
export function backgroundCommand(text: string): "remove" | "removed" | undefined {
  const value = text.trim().toLowerCase().replace(/[.!?]+$/, "").replace(/\s+/g, " ");
  if (/^\/?remover(?:[ -]|_)(?:o )?fundo$/.test(value)) return "remove";
  if (/^\/(?:imagem|editar)(?:\s|$)/.test(value)) return "removed";
}
export type BackgroundReply = { text: string } | { path: string; filename: string; mimeType: string; description: string; cleanup: () => Promise<void> };
export type BackgroundOptions = { sourceDir: string; python: string; pythonPath: string; model: string; timeoutMs?: number };
export function backgroundOptions(): BackgroundOptions {
  const sourceDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../rembg-service");
  const resources = path.dirname(sourceDir);
  return { sourceDir, python: process.env.ZAPIA_REMBG_PYTHON ?? path.join(resources, "python/bin/python3.12"),
    pythonPath: process.env.ZAPIA_REMBG_PYTHONPATH ?? path.join(resources, "mlx-packages"),
    model: path.join(process.env.ZAPIA_REMBG_MODELS ?? path.join(resources, "rembg-models"), "u2net.onnx") };
}
async function runWorker(input: string, output: string, options: BackgroundOptions, current: () => boolean): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(options.python, ["-u", path.join(options.sourceDir, "worker.py"), "--input", input, "--output", output, "--model", options.model], {
      detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONPATH: options.pythonPath, PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1", NUMBA_DISABLE_JIT: "1", NUMBA_CACHE_DIR: path.join(path.dirname(output), "numba-cache"), OMP_NUM_THREADS: "2" },
    });
    let stdout = "", stderr = "", failure: Error | undefined;
    const kill = () => { try { if (child.pid) process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } };
    const timer = setTimeout(() => { failure = Error("A remoção de fundo demorou demais. Tente uma imagem menor."); kill(); }, options.timeoutMs ?? 180_000);
    const cancel = setInterval(() => { if (!current()) { failure = Error("Remoção cancelada."); kill(); } }, 500);
    const onExit = () => kill();
    process.once("exit", onExit);
    const finish = () => { clearTimeout(timer); clearInterval(cancel); process.removeListener("exit", onExit); };
    child.stdout.on("data", b => { stdout += b.toString(); if (stdout.length > 65536) { failure = Error("Resposta inválida do rembg."); kill(); } });
    child.stderr.on("data", b => { stderr = (stderr + b.toString()).slice(-3000); });
    child.once("error", error => { finish(); reject(error); });
    child.once("close", code => {
      finish();
      if (failure) { reject(failure); return; }
      try {
        const result = JSON.parse(stdout.trim());
        if (result.ok === false && typeof result.message === "string") { reject(Error(result.message)); return; }
        if (code !== 0 || result.ok !== true) throw Error("Falha no rembg");
        resolve();
      } catch { console.error("[zapia-rembg]", stderr); reject(Error("Não consegui iniciar o rembg. Reinstale a versão completa do ZapIA.")); }
    });
  });
}

/** Serialized inference; hold its lease through document delivery and clean every job. */
export class BackgroundRemovalService {
  private size = 0;
  private tail: Promise<void> = Promise.resolve();
  constructor(private options = backgroundOptions, private run = runWorker) {}
  async reply(text: string, current: () => boolean, download?: DownloadImage, notify: (text: string) => Promise<void> = async () => {}): Promise<BackgroundReply> {
    if (backgroundCommand(text) === "removed") return { text: "A criação e edição de imagens foram removidas do ZapIA. " + BACKGROUND_HELP };
    if (!download) return { text: BACKGROUND_HELP };
    if (this.size >= 5) return { text: "A fila de remoção de fundo está cheia. Tente novamente em instantes." };
    const queued = this.size++ > 0;
    const notice = queued ? notify("Sua imagem está na fila. Avisarei quando começar a remover o fundo.").catch(() => {}) : Promise.resolve();
    let deliver!: (value: BackgroundReply) => void;
    const reply = new Promise<BackgroundReply>(resolve => { deliver = resolve; });
    this.tail = this.tail.then(async () => {
      let folder: string | undefined;
      try {
        await notice;
        if (!current()) return deliver({ text: "Remoção cancelada." });
        const media = await download();
        if (!current()) return deliver({ text: "Remoção cancelada." });
        if (!["image/jpeg", "image/png", "image/webp"].includes(media.mimeType) || !media.bytes.length || media.bytes.length > maxReferenceBytes) return deliver({ text: BACKGROUND_HELP });
        folder = await mkdtemp(path.join(tmpdir(), "zapia-rembg-"));
        const input = path.join(folder, "input"), output = path.join(folder, "imagem-sem-fundo.png");
        await writeFile(input, media.bytes, { mode: 0o600 });
        await notify("Estou removendo o fundo da imagem. Aguarde um instante…");
        await this.run(input, output, this.options(), current);
        if (!current()) return deliver({ text: "Remoção cancelada." });
        const info = await stat(output);
        if (!info.isFile() || info.size < 33 || info.size > 100 * 1024 * 1024) throw Error("PNG inválido.");
        const file = await open(output, "r"); const header = Buffer.alloc(26);
        try { await file.read(header, 0, 26, 0); } finally { await file.close(); }
        if (!header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) || header[25] !== 6) throw Error("PNG sem canal alpha.");
        let release!: () => void, cleaned = false;
        const released = new Promise<void>(resolve => { release = resolve; });
        const jobFolder = folder;
        deliver({ path: output, filename: "imagem-sem-fundo.png", mimeType: "image/png", description: "[Imagem sem fundo em PNG]", cleanup: async () => {
          if (cleaned) return; cleaned = true;
          try { await rm(jobFolder, { recursive: true, force: true }); } finally { release(); }
        } });
        await released;
      } catch (error) {
        console.error("[zapia-rembg]", error);
        const message = error instanceof Error ? error.message : "";
        deliver({ text: /^(Envie|Não consegui|Não foi|O modelo|O PNG|A remoção|Remoção cancelada)/.test(message) ? message : "Não consegui remover o fundo dessa imagem. Tente outra foto; se persistir, reinstale o ZapIA." });
      } finally {
        if (folder) await rm(folder, { recursive: true, force: true });
      }
    }).catch(error => console.error("[zapia-rembg] limpeza", error)).finally(() => { this.size--; });
    return reply;
  }
}
