import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MlxRuntime } from "../src/pipeline/mlxRuntime.js";
import { MLXReplyEngine } from "../src/pipeline/mlxEngine.js";

const app = process.argv[2];
assert.ok(app, "Informe o caminho do ZapIA.app extraído do pacote");
assert.equal(process.platform, "darwin");
assert.equal(process.arch, "arm64");
const dataDir = await mkdtemp(path.join(os.tmpdir(), "zapia-real-mlx-"));
const runtime = new MlxRuntime({
  sourceDir: path.join(app, "Contents/Resources/mlx-service"), dataDir,
  python: path.join(app, "Contents/Resources/python/bin/python3.12"),
  pythonPath: path.join(app, "Contents/Resources/mlx-packages"),
  baseUrl: "http://127.0.0.1:8743",
  environment: { ZAPIA_MLX_MOCK: "0" },
});
try {
  const modelId = "qwen2.5-3b-instruct-4bit";
  await runtime.start(modelId);
  const engine = new MLXReplyEngine({ baseUrl: "http://127.0.0.1:8743", modelId });
  const before = await engine.probe();
  assert.equal(before.backend, "mlx");
  assert.equal(before.mlxAvailable, true);
  const ready = await engine.reload();
  assert.equal(ready.state, "ready", ready.lastError ?? "Modelo não ficou pronto");
  const text = await engine.generate({
    chatId: "ci-local", systemPrompt: "Responda em português com uma frase curta.",
    turns: [{ role: "user", text: "oi, tudo bem?", timestamp: Date.now() }],
    contextString: "", latestUserText: "oi, tudo bem?",
  });
  assert.ok(text.trim());
  assert.doesNotMatch(text, /stub PT-BR|MLX mock/);
  console.log("PASS: Python incluído, MLX/Metal real e Qwen 3B carregado com geração local:", text);
} finally {
  await runtime.stop();
  await rm(dataDir, { recursive: true, force: true });
}
