import { it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { once } from "node:events";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { MlxRuntime } from "./mlxRuntime.js";

async function port() {
  const server = createServer(); server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const n = address.port; await new Promise<void>(resolve => server.close(() => resolve())); return n;
}
it("starts Python once, exposes the chosen model and stops only its own child", async t => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "zapia-runtime-test-"));
  const baseUrl = `http://127.0.0.1:${await port()}`;
  const runtime = new MlxRuntime({
    sourceDir: fileURLToPath(new URL("../../../mlx-service", import.meta.url)), dataDir, baseUrl,
    python: execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim(),
    enabled: true, environment: { ZAPIA_MLX_MOCK: "1" }, startupTimeoutMs: 5000,
  });
  t.after(async () => { await runtime.stop(); await rm(dataDir, { recursive: true, force: true }); });
  await Promise.all([runtime.start("qwen2.5-3b-instruct-4bit"), runtime.start("qwen2.5-3b-instruct-4bit")]);
  const response = await fetch(`${baseUrl}/v1/status`);
  assert.equal((await response.json() as { modelId: string }).modelId, "qwen2.5-3b-instruct-4bit");
  await runtime.stop();
  await assert.rejects(fetch(`${baseUrl}/health`));
});
it("reuses an existing local service without terminating it", async t => {
  const server = createServer((_, res) => res.end(JSON.stringify({ service: "zapia-mlx" })));
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const runtime = new MlxRuntime({ sourceDir: "/missing", dataDir: "/missing", baseUrl, enabled: false });
  await runtime.start("qwen2.5-7b-instruct-4bit"); await runtime.stop();
  assert.equal((await fetch(`${baseUrl}/health`)).status, 200);
});
it("surfaces a missing runtime instead of generating a demonstration reply", async () => {
  const runtime = new MlxRuntime({ sourceDir: "/missing", dataDir: "/missing", baseUrl: `http://127.0.0.1:${await port()}`, enabled: true });
  await assert.rejects(runtime.start("qwen2.5-7b-instruct-4bit"), /arquivos do Qwen/);
});
