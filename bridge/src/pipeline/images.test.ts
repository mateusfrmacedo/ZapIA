import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { it } from "node:test";
import { ComfyImageEngine, imageRequest } from "../images/comfyImageEngine.js";
import { MessageStore } from "./messageStore.js";
import { MessagePipeline } from "./pipeline.js";

it("routes creation and editing in Portuguese and leaves ordinary questions to text", () => {
  assert.equal(imageRequest("Crie uma imagem de um gato astronauta", false)?.kind, "create");
  assert.equal(imageRequest("Troca o fundo por uma praia", true)?.kind, "edit");
  assert.equal(imageRequest("Edite a foto", false)?.kind, "edit");
  assert.deepEqual(imageRequest("/editar  coloque um fundo azul", true), {
    kind: "edit", prompt: "coloque um fundo azul",
  });
  assert.equal(imageRequest("Como criar uma imagem?", false), undefined);
  assert.equal(imageRequest("Troque meu horário", false), undefined);
});

it("uses the requested GGUF for both ComfyUI workflows and returns the output image", async (t) => {
  const requests: Record<string, unknown>[] = [];
  const uploads: string[] = [];
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==", "base64");
  const server = createServer(async (req, res) => {
    if (req.url?.startsWith("/view?")) {
      res.writeHead(200, { "content-type": "image/png" }).end(png);
      return;
    }
    const body = (await Array.fromAsync(req)).map((chunk) => chunk.toString()).join("");
    res.setHeader("content-type", "application/json");
    if (req.url === "/upload/image") {
      uploads.push(body);
      res.end(JSON.stringify({ name: "reference.png", subfolder: "zapia" }));
    } else if (req.url === "/prompt") {
      requests.push(JSON.parse(body).prompt);
      res.end(JSON.stringify({ prompt_id: "test-job" }));
    } else if (req.url === "/history/test-job") {
      res.end(JSON.stringify({ "test-job": { outputs: { result: {
        images: [{ filename: "result.png", subfolder: "", type: "temp" }],
      } } } }));
    } else {
      res.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const engine = new ComfyImageEngine(address.port);

  assert.deepEqual(await engine.reply({ kind: "create", prompt: "Um bule vermelho" }, () => true), {
    image: png, description: "[Imagem gerada]",
  });
  assert.deepEqual(await engine.reply({ kind: "edit", prompt: "Pinte o bule de azul" }, () => true, async () => ({
    bytes: png, mimeType: "image/png",
  })), { image: png, description: "[Imagem editada]" });
  assert.equal(uploads.length, 1);
  assert.match(uploads[0]!, /name="image"; filename="[^"]+\.png"/);
  assert.equal(requests.length, 2);
  for (const graph of requests) {
    assert.deepEqual(graph.model, {
      class_type: "UnetLoaderGGUF", inputs: { unet_name: "qwen-image-2.1-step90000-Q4_K_M.gguf" },
    });
  }
  assert.equal(requests[0]?.reference, undefined);
  assert.deepEqual(requests[1]?.reference, { class_type: "LoadImage", inputs: { image: "zapia/reference.png" } });
  assert.deepEqual((requests[1]?.encode as { inputs: object }).inputs, {
    clip: ["clip", 0], prompt: "Pinte o bule de azul", negative_prompt: " ", resolution: 768,
    "images.image_1": ["reference", 0], vae: ["vae", 0],
  });
});

it("sends image bytes in the requesting chat and respects the global reply switch", async (t) => {
  const store = new MessageStore(":memory:");
  const image = Buffer.from("image");
  let start!: () => void;
  let finish!: () => void;
  const started = new Promise<void>((resolve) => { start = resolve; });
  const released = new Promise<void>((resolve) => { finish = resolve; });
  let sent = 0;
  const pipeline = new MessagePipeline({
    store,
    engine: { id: "text", generate: async () => assert.fail("Image request reached text engine") },
    sendText: async () => assert.fail("Image was sent as text"),
    isSelected: (id) => id === "owner",
    selectedCount: () => 1,
    images: {
      engine: { reply: async (request) => {
        if (request.kind === "edit") {
          start();
          await released;
        }
        return { image, description: "[Imagem gerada]" };
      } },
      send: async (chatId, bytes) => {
        assert.equal(chatId, "owner");
        assert.deepEqual(bytes, image);
        sent++;
        return { messageId: "image-out" };
      },
    },
  }, { enabled: true, debounceMs: 0 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  const receive = (messageId: string, text: string) => pipeline.handleInbound({
    chatId: "owner", messageId, text, fromMe: false, timestamp: Date.now(),
  });
  const sentEvent = new Promise<void>((resolve) => {
    pipeline.on("activity", (activity) => {
      if (activity.kind === "sent") resolve();
    });
  });
  receive("a", "/imagem Um bule vermelho");
  await sentEvent;
  assert.equal(sent, 1);
  assert.ok(store.has("owner", "image-out"));
  receive("b", "/editar Pinte de azul");
  await started;
  pipeline.setEnabled(false);
  finish();
  await released;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(sent, 1);
});
