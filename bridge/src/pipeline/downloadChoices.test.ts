import { it } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { DownloadChoices } from "../downloads/choices.js";
import type { DownloadRequest } from "../downloads/service.js";
import { MessagePipeline } from "./pipeline.js";
import { MessageStore } from "./messageStore.js";

const msg = (text: string, senderId = "person@s.whatsapp.net", chatId = "chat@s.whatsapp.net") => ({ chatId, senderId, text, messageId: text, timestamp: Date.now(), fromMe: false });
const prompt = (choices: DownloadChoices, text: string) => {
  const result = choices.handle(msg(text)); assert.ok(result && "text" in result); return result.text;
};
it("asks for MP4/MOV/M4A/MP3, video resolution and delivery before creating a request", () => {
  const choices = new DownloadChoices();
  assert.match(prompt(choices, "baixar https://youtu.be/video"), /MP4.*\n.*MOV.*\n.*M4A.*\n.*MP3/);
  assert.match(prompt(choices, "mp4"), /2160p.*\n.*1440p.*\n.*1080p.*\n.*720p/);
  assert.match(prompt(choices, "720p"), /Arquivo .mp4.*\n.*Vídeo no chat/);
  assert.deepEqual(choices.handle(msg("arquivo")), { request: { url: "https://youtu.be/video", format: "mp4", resolution: 720, delivery: "document" } });
  assert.equal(choices.hasPending("chat@s.whatsapp.net"), false);
  prompt(choices, "https://www.instagram.com/reel/example/");
  prompt(choices, "2"); prompt(choices, "1");
  assert.match(prompt(choices, "0"), /convertido para MP4/);
  assert.deepEqual(choices.handle(msg("2")), { request: { url: "https://www.instagram.com/reel/example/", format: "mov", resolution: "best", delivery: "chat" } });
});
it("skips video resolution for audio and accepts named formats and cancellation", () => {
  const choices = new DownloadChoices();
  for (const format of ["m4a", "mp3"] as const) {
    prompt(choices, "baixar https://youtu.be/audio");
    assert.match(prompt(choices, `.${format}`), /Áudio no chat/);
    assert.deepEqual(choices.handle(msg("normal")), { request: { url: "https://youtu.be/audio", format, resolution: "best", delivery: "chat" } });
  }
  prompt(choices, "baixar https://youtu.be/one");
  assert.equal(choices.handle(msg("oi")), undefined);
  assert.equal(choices.handle(msg("comandos")), undefined);
  assert.match(prompt(choices, "cancelar"), /cancelado/);
  assert.equal(choices.handle(msg("1")), undefined);
});
it("isolates participants and chats, replaces a pending link and expires stale choices", () => {
  let now = 0; const choices = new DownloadChoices(() => now);
  const group = "group@g.us";
  assert.ok(choices.handle(msg("baixar https://youtu.be/a", "a@lid", group)));
  assert.equal(choices.handle(msg("1", "b@lid", group)), undefined);
  assert.ok(choices.handle(msg("baixar https://youtu.be/b", "b@lid", group)));
  choices.handle(msg("4", "a@lid", group)); choices.handle(msg("1", "b@lid", group));
  assert.deepEqual(choices.handle(msg("2", "a@lid", group)), { request: { url: "https://youtu.be/a", format: "mp3", resolution: "best", delivery: "chat" } });
  assert.equal(choices.hasPending(group), true);
  choices.clear(group); assert.equal(choices.hasPending(group), false);
  prompt(choices, "baixar https://youtu.be/old"); prompt(choices, "baixar https://youtu.be/new");
  prompt(choices, "4");
  assert.deepEqual(choices.handle(msg("1")), { request: { url: "https://youtu.be/new", format: "mp3", resolution: "best", delivery: "document" } });
  prompt(choices, "baixar https://youtu.be/stale"); now += 16 * 60_000;
  assert.equal(choices.handle(msg("1")), undefined); assert.equal(choices.hasPending("chat@s.whatsapp.net"), false);
});
it("routes numbered download choices before service menus and downloads only after the last choice", async t => {
  const store = new MessageStore(":memory:"), sent: string[] = [], requests: DownloadRequest[] = [];
  const pipeline = new MessagePipeline({ store, engine: { id: "unused", generate: async () => assert.fail("choice entered AI") },
    isSelected: () => true, selectedCount: () => 1,
    routeReply: (_msg, command) => command === "download" ? undefined : "menu normal",
    sendText: async (_chat, text) => { sent.push(text); return { messageId: `out-${sent.length}` }; },
    downloads: { choices: new DownloadChoices(), engine: { reply: async request => { requests.push(request); return { text: "download completed fixture" }; } }, send: async () => assert.fail() },
  }, { enabled: true, debounceMs: 0 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  const receive = async (text: string, expected: number) => {
    pipeline.handleInbound(msg(text));
    for (let i = 0; i < 100 && sent.length < expected; i++) await delay(5);
    assert.equal(sent.length, expected);
  };
  await receive("baixar https://youtu.be/one", 1); assert.equal(requests.length, 0);
  await receive("mp4", 2); await receive("720p", 3); assert.equal(requests.length, 0);
  await receive("chat", 4);
  assert.equal(requests.length, 1); assert.equal(requests[0]!.resolution, 720); assert.equal(requests[0]!.delivery, "chat");
});
it("does not create choices when replies are paused and discards choices when globally disabled", async t => {
  const store = new MessageStore(":memory:"), choices = new DownloadChoices(); let allowed = false;
  const pipeline = new MessagePipeline({ store, engine: { id: "never", generate: async () => assert.fail() },
    isSelected: () => true, selectedCount: () => 1, sendText: async () => ({ messageId: "prompt" }),
    routeReply: () => allowed ? undefined : null,
    downloads: { choices, canReply: () => allowed, engine: { reply: async () => assert.fail() }, send: async () => assert.fail() },
  }, { enabled: true, debounceMs: 0 });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  pipeline.handleInbound(msg("baixar https://youtu.be/paused")); await delay(20);
  assert.equal(choices.hasPending("chat@s.whatsapp.net"), false);
  allowed = true; pipeline.handleInbound(msg("baixar https://youtu.be/enabled")); await delay(20);
  assert.equal(choices.hasPending("chat@s.whatsapp.net"), true);
  pipeline.setEnabled(false); pipeline.setEnabled(true);
  assert.equal(choices.hasPending("chat@s.whatsapp.net"), false);
});
