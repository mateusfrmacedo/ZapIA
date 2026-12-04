import { it } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { MessagePipeline } from "./pipeline.js";
import { MessageStore } from "./messageStore.js";
import { botMention } from "../whatsapp/session.js";
import type { WAMessage } from "@whiskeysockets/baileys";

it("all incoming includes new PN/LID chats and groups, excludes broadcasts, and restores manual selection", async t => {
  const store = new MessageStore(":memory:"), sent: string[] = [];
  const pipeline = new MessagePipeline({ store, engine: { id: "test", generate: async () => "oi" },
    sendText: async chat => { sent.push(chat); return { messageId: `out-${sent.length}` }; },
    isSelected: chat => chat === "selected@s.whatsapp.net", selectedCount: () => 1,
  }, { enabled: true, debounceMs: 0, allowGroups: true, replyToAllIncoming: true });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  let id = 0;
  const receive = (chatId: string) => pipeline.handleInbound({ chatId, messageId: `in-${++id}`, text: "oi", fromMe: false, timestamp: Date.now() });
  for (const chat of ["new@s.whatsapp.net", "new@lid", "new@g.us", "list@broadcast", "new@newsletter"]) receive(chat);
  await delay(40);
  assert.deepEqual(sent.sort(), ["new@g.us", "new@lid", "new@s.whatsapp.net"].sort());
  pipeline.configure({ replyToAllIncoming: false });
  receive("new@s.whatsapp.net"); receive("selected@s.whatsapp.net"); await delay(40);
  assert.equal(sent.length, 4); assert.equal(sent.at(-1), "selected@s.whatsapp.net");
  pipeline.setEnabled(false); pipeline.configure({ replyToAllIncoming: true }); receive("other@s.whatsapp.net");
  await delay(20); assert.equal(sent.length, 4);
});

it("group modes reject unmentioned messages, allow explicit mentions, and can respond always or disable groups", async t => {
  const store = new MessageStore(":memory:"), sent: string[] = [];
  const pipeline = new MessagePipeline({ store, engine: { id: "test", generate: async () => "oi" },
    sendText: async chat => { sent.push(chat); return { messageId: `out-${sent.length}` }; },
    isSelected: () => false, selectedCount: () => 0,
  }, { enabled: true, debounceMs: 0, allowGroups: true, replyToAllIncoming: true, groupMentionsOnly: true });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  let id = 0;
  const receive = (mentionsBot = false) => pipeline.handleInbound({ chatId: "group@g.us", messageId: `in-${++id}`, text: "oi", mentionsBot, fromMe: false, timestamp: Date.now() });
  receive(); await delay(20); assert.equal(sent.length, 0);
  receive(true); await delay(20); assert.equal(sent.length, 1);
  pipeline.configure({ groupMentionsOnly: false }); receive(); await delay(20); assert.equal(sent.length, 2);
  pipeline.configure({ allowGroups: false }); receive(true); await delay(20); assert.equal(sent.length, 2);
});

it("audience changes cancel replies already being generated", async t => {
  const store = new MessageStore(":memory:"); let release!: () => void, started!: () => void;
  const began = new Promise<void>(r => { started = r; });
  const wait = new Promise<void>(r => { release = r; });
  const pipeline = new MessagePipeline({ store, engine: { id: "test", generate: async () => { started(); await wait; return "oi"; } },
    sendText: async () => assert.fail("stale reply sent"), isSelected: () => true, selectedCount: () => 1,
  }, { enabled: true, debounceMs: 0, allowGroups: true });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  pipeline.handleInbound({ chatId: "group@g.us", messageId: "first", text: "oi", fromMe: false, timestamp: Date.now() });
  await began; pipeline.configure({ groupMentionsOnly: true }); release(); await delay(20);
});

it("only the account's explicit PN/device or LID mention activates groups and leaves commands readable", () => {
  const msg = (text: string, mentionedJid: string[]): WAMessage => ({ key: { remoteJid: "group@g.us" }, message: { extendedTextMessage: { text, contextInfo: { mentionedJid } } } });
  const own = ["5511999999999:4@s.whatsapp.net", "123456789@lid"];
  const document: WAMessage = { key: { remoteJid: "group@g.us" }, message: { documentMessage: { caption: "@5511999999999 remover fundo", mimetype: "image/png", contextInfo: { mentionedJid: ["5511999999999@s.whatsapp.net"] } } } };
  assert.deepEqual(botMention(document, own, "@5511999999999 remover fundo"), { text: "remover fundo", mentionsBot: true });
  assert.deepEqual(botMention(msg("@5511999999999 comandos", ["5511999999999@s.whatsapp.net"]), own, "@5511999999999 comandos"), { mentionsBot: true, text: "comandos" });
  assert.deepEqual(botMention(msg("figurinha @123456789", ["123456789@lid"]), own, "figurinha @123456789"), { mentionsBot: true, text: "figurinha" });
  assert.equal(botMention(msg("@999 oi", ["999@s.whatsapp.net"]), own, "@999 oi").mentionsBot, false);
  assert.equal(botMention(msg("@5511999999999 oi", []), own, "@5511999999999 oi").mentionsBot, false);
  assert.equal(botMention(msg("@5511999999999", ["5511999999999@s.whatsapp.net"]), own, "@5511999999999").text, "oi");
});
