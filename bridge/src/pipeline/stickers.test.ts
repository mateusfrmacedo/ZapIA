import assert from "node:assert/strict";
import { it } from "node:test";
import { Readable } from "node:stream";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { botCommand, COMMANDS, CREATING_STICKER, StickerService, mediaConfig, MAX_MEDIA_BYTES } from "../stickers/service.js";
import { checkTools, collectMedia, convertMedia, run, VideoTooLongError } from "../stickers/media.js";
import { MessagePipeline } from "./pipeline.js";
import { MessageStore } from "./messageStore.js";

it("recognizes explicit commands without converting ordinary conversation", () => {
  for (const text of ["figurinha", " FIGURINHA ", "/figurinha", "figurinha !audio-separado", "figurinha !sem-audio"]) assert.equal(botCommand(text), "sticker");
  for (const text of ["ajuda", "comandos", "/ajuda", "o que você faz?", "O QUE VOCE FAZ", "o que vc pode fazer?", "oque vc faz?", "o que você sabe fazer?", "quais são seus comandos?"]) assert.equal(botCommand(text), "help");
  for (const text of ["essa figurinha é bonita", "quero uma figurinha", "figurinha de gato", "oi", "o que você faz quando chove?", "me explique o que você faz com esse código"]) assert.equal(botCommand(text), undefined);
});

it("bounds streamed downloads and destroys an oversized stream", async () => {
  const stream = Readable.from([Buffer.alloc(4), Buffer.alloc(5)]);
  await assert.rejects(collectMedia(stream, 8), /limite/);
  assert.equal(stream.destroyed, true);
  await assert.rejects(collectMedia(Readable.from([]), 8), /vazia/);
});

it("converts real images and videos to bounded WebP and rejects long or invalid media", async t => {
  const config = mediaConfig();
  await checkTools(config);
  const dir = await mkdtemp(path.join(tmpdir(), "zapia-sticker-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const photo = path.join(dir, "photo.png"), video = path.join(dir, "video.mp4"), long = path.join(dir, "long.mp4");
  await run(config.ffmpeg, ["-y", "-f", "lavfi", "-i", "color=c=red:s=320x240", "-frames:v", "1", "-threads", "1", photo]);
  await run(config.ffmpeg, ["-y", "-f", "lavfi", "-i", "testsrc2=s=128x96:r=12:d=1", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:v", "libx264", "-threads", "1", "-c:a", "aac", "-shortest", video]);
  await run(config.ffmpeg, ["-y", "-f", "lavfi", "-i", "color=s=32x32:r=1:d=8", "-c:v", "libx264", "-threads", "1", long]);
  const still = await convertMedia(await readFile(photo), "image", config);
  assert.equal(still.animated, false);
  assert.equal(still.sticker.toString("ascii", 8, 12), "WEBP");
  assert.ok(still.sticker.length <= 100000);
  const out = path.join(dir, "still.webp");
  await writeFile(out, still.sticker);
  const probe = JSON.parse(await run(config.ffprobe, ["-v", "error", "-show_streams", "-of", "json", out]));
  assert.equal(probe.streams[0].width, 512); assert.equal(probe.streams[0].height, 512);
  const animated = await convertMedia(await readFile(video), "video", { ...config, audioMode: "separate" });
  assert.equal(animated.animated, true);
  assert.ok(animated.sticker.includes(Buffer.from("ANIM")));
  assert.ok(animated.sticker.length <= 500000);
  assert.equal(animated.audio?.toString("ascii", 0, 4), "OggS");
  const silent = await convertMedia(await readFile(video), "video", { ...config, audioMode: "off" });
  assert.equal(silent.audio, undefined);
  await assert.rejects(convertMedia(await readFile(long), "video", config), VideoTooLongError);
  await assert.rejects(convertMedia(Buffer.from("invalid"), "image", config));
});

it("serves help, validates missing/large media and serializes a bounded conversion queue", async () => {
  let release!: () => void;
  const wait = new Promise<void>(r => { release = r; });
  let conversions = 0, active = 0, peak = 0;
  const engine = new StickerService(async () => {
    conversions++; peak = Math.max(peak, ++active); await wait; active--;
    return { sticker: Buffer.from("webp"), animated: false, duration: 0, audio: undefined };
  }, mediaConfig);
  assert.deepEqual(await engine.reply("ajuda", () => true), { text: COMMANDS });
  assert.match((await engine.reply("figurinha", () => true) as { text: string }).text, /legenda/);
  assert.match((await engine.reply("figurinha", () => true, async () => ({ bytes: Buffer.alloc(MAX_MEDIA_BYTES + 1), type: "image" })) as { text: string }).text, /20 MB/);
  const download = async () => ({ bytes: Buffer.from("photo"), type: "image" as const });
  const jobs = Array.from({ length: 10 }, () => engine.reply("figurinha", () => true, download));
  assert.match((await engine.reply("figurinha", () => true, download) as { text: string }).text, /fila/);
  release(); await Promise.all(jobs);
  assert.equal(peak, 1); assert.equal(conversions, 10);
  await engine.reply("figurinha", () => false, download);
  assert.equal(conversions, 10);
});

it("routes stickers without AI and cancels conversion output after the global switch", async t => {
  const store = new MessageStore(":memory:");
  let release!: () => void, start!: () => void;
  const wait = new Promise<void>(r => { release = r; });
  const started = new Promise<void>(r => { start = r; });
  const sends: string[] = [];
  const pipeline = new MessagePipeline({
    store, engine: { id: "unused", generate: async () => assert.fail("Command reached AI") },
    sendText: async (_, text) => { sends.push(text); return { messageId: `text-${sends.length}` }; },
    isSelected: id => id === "selected", selectedCount: () => 1,
    stickers: {
      engine: new StickerService(async (_bytes, _type, _config, onCreating) => {
        await onCreating?.(); start(); await wait;
        return { sticker: Buffer.from("webp"), animated: true, duration: 1, audio: Buffer.from("sound") };
      }),
      send: async (id, bytes, animated) => { assert.equal(id, "selected"); assert.equal(animated, true); sends.push(bytes.toString()); return { messageId: "sticker-out" }; },
      sendAudio: async (_, bytes) => { sends.push(bytes.toString()); return { messageId: "audio-out" }; },
    },
  }, { enabled: true, debounceMs: 0 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  const receive = (id: string, text: string, chatId = "selected", fromMe = false) => pipeline.handleInbound({ chatId, messageId: id, text, fromMe, timestamp: Date.now() }, { downloadSticker: async () => ({ bytes: Buffer.from("photo"), type: "video" }) });
  receive("ignored", "figurinha", "other");
  receive("group", "figurinha", "group@g.us");
  receive("own", "figurinha", "selected", true);
  const waitSent = () => new Promise<void>(resolve => { const cb = (a: { kind: string }) => { if (a.kind === "sent") { pipeline.off("activity", cb); resolve(); } }; pipeline.on("activity", cb); });
  const helped = waitSent(); receive("help", "ajuda"); await helped;
  assert.deepEqual(sends, [COMMANDS]);
  receive("cancel", "figurinha !audio-separado"); await started;
  pipeline.setEnabled(false); release();
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepEqual(sends, [COMMANDS, CREATING_STICKER]);
  pipeline.setEnabled(true);
  const sent = waitSent(); receive("valid", "figurinha !audio-separado"); await sent;
  assert.deepEqual(sends, [COMMANDS, CREATING_STICKER, CREATING_STICKER, "webp", "sound"]);
  assert.ok(store.has("selected", "sticker-out")); assert.ok(store.has("selected", "audio-out"));
  receive("valid", "figurinha !audio-separado");
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(sends.length, 5);
});

it("announces conversion and passes audio inside the sticker by default, keeping separate/mute explicit", async t => {
  const store = new MessageStore(":memory:"), events: string[] = [];
  const engine = new StickerService(async (_bytes, _type, config, creating) => {
    await creating?.(); events.push("converted");
    return { sticker: Buffer.from("webp"), animated: true, duration: 1, audio: config.audioMode === "off" ? undefined : Buffer.from("opus") };
  });
  const pipeline = new MessagePipeline({
    store, engine: { id: "unused", generate: async () => assert.fail("Sticker reached AI") },
    sendText: async (_, text) => { assert.equal(text, CREATING_STICKER); events.push("creating"); return { messageId: "progress" }; },
    isSelected: () => true, selectedCount: () => 1,
    stickers: { engine,
      send: async (_, _sticker, _animated, audio, duration) => {
        assert.equal(audio?.toString(), "opus"); assert.equal(duration, 1);
        events.push("native"); return { messageId: "native" };
      }, sendAudio: async () => assert.fail("Native sound must not be sent separately"),
    },
  }, { enabled: true, debounceMs: 0 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  const sent = new Promise<void>(resolve => pipeline.on("activity", a => { if (a.kind === "sent") resolve(); }));
  const download = async () => ({ bytes: Buffer.from("video"), type: "video" as const });
  pipeline.handleInbound({ chatId: "test", messageId: "video", text: "figurinha", fromMe: false, timestamp: Date.now() }, { downloadSticker: download });
  await sent;
  assert.deepEqual(events, ["creating", "converted", "native"]);
  assert.ok(store.has("test", "progress"));
  const muted = await engine.reply("figurinha !sem-audio", () => true, download);
  assert.ok("sticker" in muted); assert.equal(muted.audio, undefined); assert.equal(muted.audioMode, "off");
  const separate = await engine.reply("figurinha !audio-separado", () => true, download);
  assert.ok("sticker" in separate); assert.equal(separate.audioMode, "separate");
});

it("explains capabilities without invoking AI for natural help questions", async () => {
  const service = new StickerService(async () => assert.fail("help must not convert media"));
  const result = await service.reply("o que você faz?", () => true);
  assert.ok("text" in result);
  assert.match(result.text, /^\*agora eu posso:\*/);
  for (const topic of ["figurinha", "baixar LINK", "Conversar com IA", "perguntas", "remover fundo", "PNG transparente", "menu", "comandos", "2 GB"]) assert.ok(result.text.includes(topic), topic);
  assert.ok(!result.text.includes("250 MB"));
  assert.ok(!result.text.includes("/imagem"));
  assert.ok(!result.text.includes("/editar"));
});
