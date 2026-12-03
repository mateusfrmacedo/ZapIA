import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export type MlxRuntimeOptions = {
  sourceDir: string;
  dataDir: string;
  baseUrl: string;
  python?: string;
  pythonPath?: string;
  enabled?: boolean;
  environment?: NodeJS.ProcessEnv;
  startupTimeoutMs?: number;
};

/** Owns only the local Python child. An already-running service is left intact. */
export class MlxRuntime {
  private child: ChildProcess | null = null;
  private starting: Promise<void> | null = null;
  private epoch = 0;
  readonly enabled: boolean;
  constructor(private options: MlxRuntimeOptions) {
    this.enabled = options.enabled ?? (process.platform === "darwin" && process.arch === "arm64");
  }

  async start(modelId: string): Promise<void> {
    if (this.starting) return this.starting;
    const epoch = this.epoch;
    const task = this.open(modelId, epoch).finally(() => {
      if (this.starting === task) this.starting = null;
    });
    this.starting = task;
    return task;
  }

  private async healthy(): Promise<boolean> {
    try {
      const response = await fetch(`${this.options.baseUrl}/health`, { signal: AbortSignal.timeout(1500) });
      const body = await response.json() as { service?: string };
      return response.ok && body.service === "zapia-mlx";
    } catch { return false; }
  }

  private async open(modelId: string, epoch: number): Promise<void> {
    if (await this.healthy()) return;
    if (!this.enabled) throw new Error("Qwen/MLX local requer Mac Apple Silicon.");
    if (epoch !== this.epoch) throw new Error("Inicialização do Qwen cancelada.");
    const url = new URL(this.options.baseUrl);
    if (url.hostname !== "127.0.0.1" || url.protocol !== "http:") {
      throw new Error("O início automático do Qwen usa apenas 127.0.0.1.");
    }
    const script = path.join(this.options.sourceDir, "server.py");
    if (!fs.existsSync(script)) throw new Error("Os arquivos do Qwen não foram encontrados no aplicativo.");
    const bundledPython = path.join(path.dirname(process.execPath), "python", "bin", "python3.12");
    const developmentPython = path.join(this.options.sourceDir, ".venv", "bin", "python");
    const python = this.options.python ?? (fs.existsSync(bundledPython) ? bundledPython : developmentPython);
    if (!fs.existsSync(python)) throw new Error("Python/MLX ausente. Reinstale a versão completa do ZapIA ou configure mlx-service no checkout.");
    fs.mkdirSync(this.options.dataDir, { recursive: true });
    const pythonPath = this.options.pythonPath ?? path.join(this.options.sourceDir, "..", "mlx-packages");
    const env: NodeJS.ProcessEnv = {
      ...process.env, ...this.options.environment,
      PYTHONNOUSERSITE: "1", PYTHONDONTWRITEBYTECODE: "1", PYTHONUNBUFFERED: "1",
      ZAPIA_MLX_HOST: "127.0.0.1", ZAPIA_MLX_PORT: url.port || "80",
      ZAPIA_MLX_MODEL: modelId, ZAPIA_MLX_AUTOLOAD: "0",
      ZAPIA_PARENT_PID: String(process.pid),
      ZAPIA_MLX_CACHE: path.join(this.options.dataDir, "models"),
      HF_HOME: path.join(this.options.dataDir, "models"),
      HUGGINGFACE_HUB_CACHE: path.join(this.options.dataDir, "models", "hub"),
    };
    if (fs.existsSync(pythonPath)) env.PYTHONPATH = pythonPath;
    const child = spawn(python, ["-u", script], { env, stdio: ["ignore", "pipe", "pipe"] });
    this.child = child;
    let failure: Error | null = null;
    let diagnostics = "";
    const record = (bytes: Buffer) => {
      diagnostics = (diagnostics + bytes.toString()).slice(-3000);
      process.stderr.write(bytes);
    };
    child.stdout?.on("data", record);
    child.stderr?.on("data", record);
    child.once("error", error => { failure = error; });
    child.once("exit", code => {
      failure = new Error(`Qwen encerrou (${code}). ${diagnostics}`);
      if (this.child === child) this.child = null;
    });
    const deadline = Date.now() + (this.options.startupTimeoutMs ?? 90_000);
    try {
      while (Date.now() < deadline) {
        if (epoch !== this.epoch) throw new Error("Inicialização do Qwen cancelada.");
        if (failure) throw failure;
        if (await this.healthy()) return;
        await delay(250);
      }
      throw new Error(`O Qwen não iniciou a tempo. ${diagnostics}`);
    } catch (error) {
      if (this.child === child) { child.kill("SIGTERM"); this.child = null; }
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.epoch++;
    const child = this.child;
    this.child = null;
    if (child && child.exitCode === null) {
      await new Promise<void>(resolve => {
        const timeout = setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 3000);
        child.once("exit", () => { clearTimeout(timeout); resolve(); });
        child.kill("SIGTERM");
      });
    }
  }
}
