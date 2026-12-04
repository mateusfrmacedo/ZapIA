import { it } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { MessagePipeline, type PipelineDeps, type PipelineOptions } from "./pipeline.js";
import { MessageStore } from "./messageStore.js";
import type { ReplyRequest } from "./replyEngine.js";
import { followUpPrompt } from "./followUps.js";

async function waitFor(check: () => boolean) {
  for (let i = 0; i < 200; i++) { if (check()) return; await delay(5); }
  assert.fail("Expected conversation event did not arrive");
}
const inbound = (text: string, id = text, chatId = "chat@s.whatsapp.net") => ({ text, chatId, messageId: id, timestamp: Date.now(), fromMe: false });
function setup(t: { after(fn: () => void): void }, options: PipelineOptions = {}, deps: Partial<PipelineDeps> = {}) {
  const store = new MessageStore(":memory:"), sent: string[] = [], requests: ReplyRequest[] = [];
  const pipeline = new MessagePipeline({ store, isSelected: () => true, selectedCount: () => 1,
    sendText: async (_chat, text) => { sent.push(text); return { messageId: `sent-${sent.length}` }; },
    engine: { id: "test", generate: async request => { requests.push(request); return request.latestUserText.startsWith("A pessoa não respondeu") ? "e aquele jogo do palmeiras?" : "esse jogo foi bom"; } },
    ...deps,
  }, { enabled: true, debounceMs: 0, followUpIntervalMs: 30, ...options });
  t.after(() => { pipeline.setEnabled(false); store.close(); });
  return { store, pipeline, sent, requests };
}

it("repeatedly starts contextual conversations while enabled, without fabricating inbound messages", async t => {
  const h = setup(t, { keepConversationAlive: true });
  h.pipeline.handleInbound(inbound("gosto de futebol e do palmeiras"));
  await waitFor(() => h.sent.length >= 3);
  h.pipeline.configure({ keepConversationAlive: false });
  const count = h.sent.length; await delay(70); assert.equal(h.sent.length, count);
  const proactive = h.requests.filter(request => request.latestUserText.startsWith("A pessoa não respondeu"));
  assert.ok(proactive.length >= 2);
  assert.ok(proactive.every(request => request.turns.some(turn => turn.text === "gosto de futebol e do palmeiras")));
  assert.ok(proactive.every(request => request.turns.at(-1)?.text === request.latestUserText));
  assert.ok(proactive[1]!.turns.some(turn => turn.role === "assistant" && turn.text === "e aquele jogo do palmeiras?"));
  const incoming = h.store.recent("chat@s.whatsapp.net", 200).filter(message => !message.fromMe);
  assert.equal(incoming.length, 1); assert.equal(incoming[0]!.text, "gosto de futebol e do palmeiras");
});

it("is off by default and starts existing conversations only after the option is enabled", async t => {
  const h = setup(t);
  h.pipeline.handleInbound(inbound("oi")); await waitFor(() => h.sent.length === 1);
  await delay(60); assert.equal(h.sent.length, 1);
  h.pipeline.configure({ keepConversationAlive: true });
  await waitFor(() => h.sent.length >= 2);
});

it("a new incoming message cancels a follow-up already being generated", async t => {
  let release!: () => void, started!: () => void;
  const began = new Promise<void>(r => { started = r; }), wait = new Promise<void>(r => { release = r; });
  const h = setup(t, { keepConversationAlive: true, followUpIntervalMs: 80 }, {
    engine: { id: "test", generate: async request => {
      if (request.latestUserText.startsWith("A pessoa não respondeu")) { started(); await wait; return "stale follow-up"; }
      return `resposta: ${request.latestUserText}`;
    } },
  });
  h.pipeline.handleInbound(inbound("primeiro")); await began;
  h.pipeline.handleInbound(inbound("mudei de assunto", "new")); release();
  await waitFor(() => h.sent.length === 2);
  h.pipeline.configure({ keepConversationAlive: false });
  assert.deepEqual(h.sent, ["resposta: primeiro", "resposta: mudei de assunto"]);
});

it("global off and manual takeover cancel proactive generations already in flight", async t => {
  for (const action of ["off", "manual", "switch"] as const) {
    let release!: () => void, started!: () => void;
    const began = new Promise<void>(r => { started = r; }), wait = new Promise<void>(r => { release = r; });
    const h = setup(t, { keepConversationAlive: true, followUpIntervalMs: 25 }, {
      engine: { id: "test", generate: async request => {
        if (request.latestUserText.startsWith("A pessoa não respondeu")) { started(); await wait; return "canceled"; }
        return "normal";
      } },
    });
    h.pipeline.handleInbound(inbound("oi")); await began;
    if (action === "off") h.pipeline.setEnabled(false);
    else if (action === "manual") h.pipeline.handleInbound({ ...inbound("eu assumo", "manual"), fromMe: true });
    else h.pipeline.configure({ keepConversationAlive: false });
    release(); await delay(60); assert.deepEqual(h.sent, ["normal"]);
    h.pipeline.setEnabled(false);
  }
});

it("respects selection, group mention policy and external pause checks before sending", async t => {
  for (const gate of ["selection", "groups-off", "mentions", "paused"] as const) {
    let allowed = true;
    const group = gate === "groups-off" || gate === "mentions";
    const h = setup(t, { keepConversationAlive: true, allowGroups: gate !== "groups-off", groupMentionsOnly: gate === "mentions" }, {
      isSelected: () => gate !== "selection", canFollowUp: () => allowed,
    });
    const chatId = group ? "group@g.us" : "chat@s.whatsapp.net";
    h.store.upsert({ ...inbound("context", "context", chatId), direction: "in" });
    h.pipeline.refreshFollowUps(); allowed = gate !== "paused";
    await delay(70); assert.equal(h.sent.length, 0, gate); h.pipeline.setEnabled(false);
  }
});

it("model errors send no demonstration and retry only after the chosen interval", async t => {
  let attempts = 0, ready = false;
  const h = setup(t, { keepConversationAlive: true, followUpIntervalMs: 80 }, {
    engine: { id: "test", generate: async () => { attempts++; if (!ready) throw Error("Qwen não está pronto"); return "vamos falar de filmes?"; } },
  });
  h.store.upsert({ ...inbound("curto filmes"), direction: "in" }); h.pipeline.refreshFollowUps();
  await waitFor(() => attempts === 1); assert.equal(h.sent.length, 0);
  await delay(15); assert.equal(attempts, 1);
  ready = true; await waitFor(() => h.sent.length === 1);
  assert.equal(h.sent[0], "vamos falar de filmes?");
});

it("keeps the last real incoming context after many unanswered outgoing messages", () => {
  const store = new MessageStore(":memory:", 3);
  try {
    store.upsert({ ...inbound("gosto de futebol", "original"), timestamp: 1, direction: "in" });
    for (let i = 2; i < 15; i++) store.upsert({ ...inbound(`assunto ${i}`, `out-${i}`), timestamp: i, fromMe: true, direction: "out" });
    assert.ok(store.followUpContext("chat@s.whatsapp.net", 3).some(message => message.text === "gosto de futebol"));
    assert.equal(store.followUpContext("chat@s.whatsapp.net", 3).length, 3);
    assert.deepEqual(store.conversationChatIds(), ["chat@s.whatsapp.net"]);
  } finally { store.close(); }
});

it("varies random topic suggestions and explicitly requires real context", () => {
  let last = "";
  for (let i = 0; i < 20; i++) {
    const next = followUpPrompt(last); assert.notEqual(next.topic, last);
    assert.match(next.text, /histórico real/); assert.match(next.text, /Não há uma nova mensagem/); last = next.topic;
  }
});

it("defaults to five minutes and exposes the persisted conversation settings", t => {
  const h = setup(t, { followUpIntervalMs: undefined });
  assert.equal(h.pipeline.getStatus().followUpIntervalMs, 5 * 60_000);
  assert.equal(h.pipeline.getStatus().keepConversationAlive, false);
  h.pipeline.configure({ followUpIntervalMs: 10 * 60_000 });
  assert.equal(h.pipeline.getStatus().followUpIntervalMs, 10 * 60_000);
});

it("can keep an active group conversation going in respond-always mode", async t => {
  const h = setup(t, { keepConversationAlive: true, allowGroups: true, groupMentionsOnly: false });
  h.pipeline.handleInbound(inbound("vamos falar de futebol", "group-context", "group@g.us"));
  await waitFor(() => h.sent.length >= 2);
  assert.ok(h.requests.some(request => request.chatId === "group@g.us" && request.latestUserText.startsWith("A pessoa não respondeu")));
});
