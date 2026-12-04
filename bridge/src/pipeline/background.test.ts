import { it } from "node:test";
import assert from "node:assert/strict";
import { writeFile, access, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { BackgroundRemovalService, backgroundCommand, BACKGROUND_HELP, maxReferenceBytes, type BackgroundOptions } from "../background/service.js";
import { MessagePipeline } from "./pipeline.js";
import { MessageStore } from "./messageStore.js";
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==", "base64");
const options: BackgroundOptions = { sourceDir: "/unused", python: "/unused", pythonPath: "/unused", model: "/unused" };
const download = async () => ({ bytes: png, mimeType: "image/png" });
async function waitFor(check: () => boolean) { for (let i = 0; i < 200; i++) { if (check()) return; await delay(5); } assert.fail("Expected removal event"); }
it("recognizes remover fundo and disables removed image commands without consuming ordinary chat", async () => {
  for (const text of ["remover fundo", " REMOVER FUNDO ", "remover o fundo!", "/remover-fundo"]) assert.equal(backgroundCommand(text), "remove");
  for (const text of ["como remover fundo?", "o fundo ficou bonito", "oi"]) assert.equal(backgroundCommand(text), undefined);
  const service = new BackgroundRemovalService(() => options, async () => assert.fail());
  const removed = await service.reply("/imagem um gato", () => true); assert.ok("text" in removed); assert.match(removed.text, /removidas/);
  assert.deepEqual(await service.reply("remover fundo", () => true), { text: BACKGROUND_HELP });
});
it("validates media and holds inference until document cleanup, including queued cancellation", async () => {
  let calls = 0; const files: string[] = [], notices: string[] = [];
  const service = new BackgroundRemovalService(() => options, async (_input, output) => { calls++; files.push(output); await writeFile(output, png); });
  assert.ok("text" in await service.reply("remover fundo", () => true, async () => ({ bytes: Buffer.alloc(maxReferenceBytes + 1), mimeType: "image/png" })));
  assert.equal(calls, 0);
  const first = await service.reply("remover fundo", () => true, download, async text => { notices.push(text); });
  assert.ok("path" in first); assert.equal(first.mimeType, "image/png"); await access(first.path);
  let current = true;
  const queued = service.reply("remover fundo", () => current, download, async text => { notices.push(text); });
  await delay(20); assert.equal(calls, 1); current = false;
  await first.cleanup(); assert.ok("text" in await queued); await delay(10);
  assert.equal(calls, 1); await assert.rejects(access(first.path));
  assert.ok(notices.some(text => text.includes("removendo o fundo"))); assert.ok(notices.some(text => text.includes("fila")));
});
it("announces removal, sends a PNG document and cleans up while ordinary conversation continues", async t => {
  const store = new MessageStore(":memory:"), events: string[] = []; let began = false, release!: () => void, output = "";
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const service = new BackgroundRemovalService(() => options, async (_input, file, _options, current) => {
    began = true; await waiting; assert.equal(current(), true); output = file; await writeFile(file, png);
  });
  const pipeline = new MessagePipeline({ store, isSelected: () => true, selectedCount: () => 1,
    engine: { id: "chat", generate: async () => "oi" },
    sendText: async (_chat, text) => { events.push(text); return { messageId: `text-${events.length}` }; },
    background: { engine: service, send: async (_chat, file) => {
      assert.equal(file.mimeType, "image/png"); assert.equal(file.filename, "imagem-sem-fundo.png");
      assert.equal((await readFile(file.path))[25], 6);
      assert.match(events.at(-1)!, /PNG como arquivo/); events.push("document"); return { messageId: "document" };
    } },
  }, { enabled: true, debounceMs: 0 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  pipeline.handleInbound({ chatId: "test", messageId: "photo", text: "remover fundo", fromMe: false, timestamp: Date.now() }, { downloadImage: download });
  await waitFor(() => began); assert.ok(events.some(text => text.includes("removendo")));
  pipeline.handleInbound({ chatId: "test", messageId: "normal", text: "oi", fromMe: false, timestamp: Date.now() });
  await waitFor(() => events.includes("oi")); release(); await waitFor(() => events.includes("document")); await delay(20);
  await assert.rejects(access(output));
});
it("global disable cancels a removal in flight without sending its document", async t => {
  const store = new MessageStore(":memory:"); let began = false, release!: () => void, output = "";
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const service = new BackgroundRemovalService(() => options, async (_input, file, _opts, current) => {
    began = true; await waiting; assert.equal(current(), false); output = file; await writeFile(file, png);
  });
  const pipeline = new MessagePipeline({ store, engine: { id: "never", generate: async () => assert.fail() },
    isSelected: () => true, selectedCount: () => 1, sendText: async () => ({ messageId: "notice" }),
    background: { engine: service, send: async () => assert.fail("canceled removal sent") },
  }, { enabled: true, debounceMs: 0 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  pipeline.handleInbound({ chatId: "test", messageId: "photo", text: "remover fundo", fromMe: false, timestamp: Date.now() }, { downloadImage: download });
  await waitFor(() => began); pipeline.setEnabled(false); release(); await delay(30); await assert.rejects(access(output));
});
it("failed document delivery releases the PNG and gives a useful notice", async t => {
  const store = new MessageStore(":memory:"), notices: string[] = []; let output = "";
  const service = new BackgroundRemovalService(() => options, async (_input, file) => { output = file; await writeFile(file, png); });
  const pipeline = new MessagePipeline({ store, engine: { id: "never", generate: async () => assert.fail() }, isSelected: () => true, selectedCount: () => 1,
    sendText: async (_chat, text) => { notices.push(text); return { messageId: `notice-${notices.length}` }; },
    background: { engine: service, send: async () => { throw Error("upload failed"); } },
  }, { enabled: true, debounceMs: 0 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  pipeline.handleInbound({ chatId: "test", messageId: "photo", text: "remover fundo", fromMe: false, timestamp: Date.now() }, { downloadImage: download });
  await waitFor(() => notices.some(text => text.includes("não consegui enviar o PNG"))); await delay(20); await assert.rejects(access(output));
});
