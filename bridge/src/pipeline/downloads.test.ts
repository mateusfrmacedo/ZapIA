import { it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, access, rm, truncate } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { VideoDownloadService, videoRequest, progressText, SENDING_VIDEO, type VideoOptions, MAX_VIDEO_BYTES } from "../downloads/service.js";
import { MessagePipeline } from "./pipeline.js";
import { MessageStore } from "./messageStore.js";

const options: VideoOptions = { sourceDir: "/unused", python: "/unused", pythonPath: "/unused", ffmpeg: "/unused", ffprobe: "/unused", node: process.execPath, progressIntervalMs: 0 };
const tick = () => new Promise(resolve => setTimeout(resolve, 20));

it("recognizes download commands, isolates URLs from arguments and rejects unsupported/local links", () => {
  assert.equal(videoRequest("oi"), undefined);
  assert.equal(videoRequest("baixar https://youtu.be/example")?.url, "https://youtu.be/example");
  assert.equal(videoRequest("/download https://x.com/user/status/123")?.url, "https://x.com/user/status/123");
  for (const input of ["baixar", "baixar file:///etc/passwd", "baixar http://localhost/a.mp4", "baixar https://youtube.com.evil.test/watch?v=id", "baixar https://user:pass@youtu.be/id", "baixar https://youtu.be/id --exec rm -rf x"]) {
    assert.ok(videoRequest(input)?.error, input);
  }
});
it("reports only measured ETA and distinguishes video/audio phases", () => {
  assert.match(progressText({ event: "progress", eta: 65, percent: 42, phase: "vídeo" }), /42%.*2 min/);
  assert.match(progressText({ event: "progress", eta: null, percent: null, phase: "áudio" }), /áudio.*não disponível/);
  assert.match(progressText({ event: "progress", eta: NaN }), /não disponível/);
  assert.match(progressText({ event: "progress", phase: "preparando arquivo" }), /sem recomprimir/);
});
it("holds the download queue until delivery cleanup and bounds queued requests", async () => {
  const paths: string[] = [], messages: string[] = [];
  const service = new VideoDownloadService(() => options, async (_url, folder, _opts, _current, progress) => {
    const output = path.join(folder, "source.mp4"); paths.push(output);
    await writeFile(output, "original bytes");
    progress({ event: "progress", eta: 3, percent: 50, phase: "vídeo" });
    return { event: "result", path: output, filename: "video.mp4" };
  });
  const notify = async (text: string) => { messages.push(text); };
  const first = await service.reply({ url: "https://youtu.be/one" }, () => true, notify);
  assert.ok("path" in first); await access(first.path);
  const second = service.reply({ url: "https://youtu.be/two" }, () => true, notify);
  const third = service.reply({ url: "https://youtu.be/three" }, () => true, notify);
  const full = await service.reply({ url: "https://youtu.be/four" }, () => true, notify);
  assert.ok("text" in full); assert.match(full.text, /fila/);
  await tick(); assert.equal(paths.length, 1);
  await first.cleanup(); await assert.rejects(access(first.path));
  const next = await second; assert.ok("path" in next); await next.cleanup();
  const last = await third; assert.ok("path" in last); await last.cleanup();
  assert.ok(messages.some(m => m.includes("3 s restantes")));
});
it("announces sending before a document, preserves ongoing downloads across ordinary messages and cleans the file", async t => {
  const store = new MessageStore(":memory:"), events: string[] = [];
  let release!: () => void, began!: () => void, output = "";
  const started = new Promise<void>(r => { began = r; }), wait = new Promise<void>(r => { release = r; });
  const service = new VideoDownloadService(() => options, async (_url, folder, _opts, current, progress) => {
    began(); await wait; assert.equal(current(), true);
    output = path.join(folder, "source.mp4"); await writeFile(output, "original");
    progress({ event: "progress", eta: 2, percent: 75 });
    return { event: "result", path: output, filename: "original.mp4" };
  });
  const pipeline = new MessagePipeline({
    store, engine: { id: "text", generate: async () => "oi" },
    sendText: async (_, text) => { events.push(text); return { messageId: `text-${events.length}` }; },
    isSelected: id => id === "selected", selectedCount: () => 1,
    downloads: { engine: service, send: async (chat, file) => {
      assert.equal(chat, "selected"); assert.equal(file.filename, "original.mp4"); await access(file.path);
      assert.equal(events.at(-1), SENDING_VIDEO); events.push("document"); return { messageId: "document" };
    } },
  }, { enabled: true, debounceMs: 0 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  const receive = (id: string, text: string, chatId = "selected") => pipeline.handleInbound({ chatId, messageId: id, text, fromMe: false, timestamp: Date.now() });
  const sent = new Promise<void>(resolve => pipeline.on("activity", a => { if (a.kind === "sent" && a.messageId === "document") resolve(); }));
  receive("ignored", "baixar https://youtu.be/one", "other");
  receive("download", "baixar https://youtu.be/one"); await started;
  receive("normal", "oi"); await tick(); release(); await sent; await tick();
  assert.equal(events.filter(v => v === "document").length, 1);
  await assert.rejects(access(output)); assert.ok(store.has("selected", "document"));
});
it("disabling replies cancels a pending download and releases its temporary file", async t => {
  const store = new MessageStore(":memory:"); let began!: () => void, release!: () => void, output = "";
  const started = new Promise<void>(r => { began = r; }), wait = new Promise<void>(r => { release = r; });
  const service = new VideoDownloadService(() => options, async (_url, folder, _opts, current) => {
    output = path.join(folder, "source.mp4"); await writeFile(output, "file"); began(); await wait;
    assert.equal(current(), false); return { event: "result", path: output, filename: "video.mp4" };
  });
  const pipeline = new MessagePipeline({ store, engine: { id: "never", generate: async () => assert.fail() },
    sendText: async () => ({ messageId: "progress" }), isSelected: () => true, selectedCount: () => 1,
    downloads: { engine: service, send: async () => assert.fail("Canceled file was sent") },
  }, { enabled: true, debounceMs: 0 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  pipeline.handleInbound({ chatId: "test", messageId: "one", text: "baixar https://youtu.be/id", fromMe: false, timestamp: Date.now() });
  await started; pipeline.setEnabled(false); pipeline.setEnabled(true); release(); await tick(); await tick();
  await assert.rejects(access(output));
});

it("edits one progress message, falls back when an edit is unavailable and still announces document delivery", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "zapia-progress-test-"));
  const file = path.join(root, "video.mp4"); await writeFile(file, "original");
  const store = new MessageStore(":memory:"); let texts = 0, edits = 0, sent = false;
  const pipeline = new MessagePipeline({
    store, engine: { id: "unused", generate: async () => assert.fail() }, isSelected: () => true, selectedCount: () => 1,
    sendText: async () => ({ messageId: `progress-${++texts}` }),
    editProgress: async () => { if (++edits === 1) throw new Error("edit expired"); },
    downloads: {
      engine: { reply: async (_request, _current, notify) => {
        await notify("Começando"); await notify("50% · 5 s restantes");
        return { path: file, filename: "video.mp4", mimeType: "video/mp4", description: "[Vídeo baixado]", cleanup: async () => {} };
      } },
      send: async () => { sent = true; return { messageId: "file" }; },
    },
  }, { enabled: true, debounceMs: 0 });
  t.after(async () => { pipeline.setEnabled(false); store.close(); await rm(root, { recursive: true, force: true }); });
  const done = new Promise<void>(resolve => pipeline.on("activity", a => { if (a.kind === "sent") resolve(); }));
  pipeline.handleInbound({ chatId: "selected", messageId: "one", text: "baixar https://youtu.be/id", fromMe: false, timestamp: Date.now() });
  await done; assert.equal(texts, 2); assert.equal(edits, 3); assert.equal(sent, true);
  assert.equal(store.recent("selected", 10).find(m => m.messageId === "progress-2")?.text, "Arquivo enviado. Download concluído.");
});

it("reports a failed document upload and always cleans its temporary file", async t => {
  const store = new MessageStore(":memory:"), messages: string[] = []; let cleaned = false;
  const pipeline = new MessagePipeline({
    store, engine: { id: "unused", generate: async () => assert.fail() }, isSelected: () => true, selectedCount: () => 1,
    sendText: async (_, text) => { messages.push(text); return { messageId: `text-${messages.length}` }; },
    downloads: {
      engine: { reply: async () => ({ path: "/tmp/fake.mp4", filename: "file.mp4", mimeType: "video/mp4", description: "[Vídeo]", cleanup: async () => { cleaned = true; } }) },
      send: async () => { throw new Error("Upload failed"); },
    },
  }, { enabled: true, debounceMs: 0 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  pipeline.handleInbound({ chatId: "selected", messageId: "one", text: "baixar https://youtu.be/id", fromMe: false, timestamp: Date.now() });
  await tick(); assert.equal(cleaned, true); assert.match(messages.at(-1)!, /não consegui enviar/);
});

it("runs the Python JSON protocol, receives progress and cleans up the delivered file", async t => {
  const { execFileSync } = await import("node:child_process");
  const root = await mkdtemp(path.join(os.tmpdir(), "zapia-worker-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const python = execFileSync("python3", ["-c", "import sys; print(sys.executable)"], { encoding: "utf8" }).trim();
  await writeFile(path.join(root, "worker.py"), `import sys,json,pathlib\np=pathlib.Path(sys.argv[sys.argv.index('--folder')+1])/'source.mp4'\np.write_bytes(b'original')\nprint(json.dumps({'event':'progress','eta':2,'percent':60}),flush=True)\nprint(json.dumps({'event':'result','path':str(p),'filename':'video.mp4'}),flush=True)\n`);
  const messages: string[] = [];
  const service = new VideoDownloadService(() => ({ ...options, sourceDir: root, python, pythonPath: root }));
  const result = await service.reply({ url: "https://youtu.be/id" }, () => true, async text => { messages.push(text); });
  assert.ok("path" in result); assert.ok(messages.some(text => text.includes("2 s restantes")));
  await access(result.path); await result.cleanup(); await assert.rejects(access(result.path));
});

it("does not coalesce two explicit download commands during the conversation debounce", async t => {
  const store = new MessageStore(":memory:"), received: string[] = [];
  const pipeline = new MessagePipeline({
    store, engine: { id: "unused", generate: async () => assert.fail() }, isSelected: () => true, selectedCount: () => 1,
    sendText: async () => ({ messageId: `text-${received.length}` }),
    downloads: { engine: { reply: async request => { received.push(request.url!); return { text: "download fixture" }; } }, send: async () => assert.fail() },
  }, { enabled: true, debounceMs: 1000 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  for (const id of ["one", "two"]) pipeline.handleInbound({ chatId: "test", messageId: id, text: `baixar https://youtu.be/${id}`, fromMe: false, timestamp: Date.now() });
  await tick(); assert.deepEqual(received, ["https://youtu.be/one", "https://youtu.be/two"]);
});

it("delivers files above 250 MB through the WhatsApp document limit and rejects larger files", async () => {
  for (const size of [300 * 1024 * 1024, MAX_VIDEO_BYTES, MAX_VIDEO_BYTES + 1]) {
    const service = new VideoDownloadService(() => options, async (_url, folder) => {
      const output = path.join(folder, "source.mp4");
      await writeFile(output, ""); await truncate(output, size);
      return { event: "result", path: output, filename: "long.mp4" };
    });
    const result = await service.reply({ url: "https://youtu.be/long" }, () => true, async () => {});
    if (size <= MAX_VIDEO_BYTES) {
      assert.ok("path" in result); await result.cleanup();
    } else {
      assert.ok("text" in result); assert.match(result.text, /2 GB.*WhatsApp/);
    }
  }
});

it("announces document fallback for oversized normal video/audio without reducing quality", async () => {
  for (const [ext, size] of [["mp4", 101_000_000], ["mp3", 17_000_000]] as const) {
    const notices: string[] = [];
    const service = new VideoDownloadService(() => options, async (_url, folder) => {
      const output = path.join(folder, `source.${ext}`); await writeFile(output, ""); await truncate(output, size);
      return { event: "result", path: output, filename: `media.${ext}` };
    });
    const result = await service.reply({ url: "https://youtu.be/large", format: ext, delivery: "chat" }, () => true, async text => { notices.push(text); });
    assert.ok("path" in result); assert.equal(result.delivery, "document");
    assert.ok(notices.some(text => text.includes("Vou enviar como arquivo")));
    await result.cleanup();
  }
});
