import { it } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { WhatsAppSession, reconnectDelay, type SessionDependencies, type WhatsAppSessionEvents } from "../whatsapp/session.js";

async function waitFor(check: () => boolean) {
  for (let i = 0; i < 300; i++) { if (check()) return; await delay(5); }
  assert.fail("Session did not recover");
}
function setup(t: { after: (fn: () => Promise<void>) => void }, overrides: Partial<SessionDependencies> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "zapia-session-"));
  fs.writeFileSync(path.join(dir, "keep-auth"), "test credentials");
  const sockets: Array<{ ev: EventEmitter; end: () => void; user: { id: string; name: string } }> = [];
  const deps = {
    retryBaseMs: 5, retryMaxMs: 15, random: () => 0.5,
    useAuth: (async () => ({ state: { creds: {}, keys: {} }, saveCreds: async () => {} })) as unknown as SessionDependencies["useAuth"],
    fetchVersion: async () => ({ version: [2, 3000, 1] as [number, number, number], isLatest: true }),
    makeSocket: (() => {
      const socket = { ev: new EventEmitter(), end: () => {}, user: { id: "test", name: "Test" } };
      sockets.push(socket);
      return socket;
    }) as unknown as SessionDependencies["makeSocket"], ...overrides,
  };
  const session = new WhatsAppSession(dir, deps);
  t.after(async () => { await session.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { session, sockets, dir };
}
const close = (ev: EventEmitter, code: number) => ev.emit("connection.update", {
  connection: "close", lastDisconnect: { error: { message: "network failure", output: { statusCode: code } } },
});

it("backs off failed attempts without exceeding the delay cap", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 99].map(n => reconnectDelay(n, 2000, 30000, () => .5)), [2000, 4000, 8000, 16000, 30000, 30000]);
});
it("keeps retrying if reconnect setup fails, preserving credentials", async (t) => {
  let attempts = 0;
  const h = setup(t, { fetchVersion: async () => {
    if (++attempts < 3) throw new Error("temporary network failure");
    return { version: [2, 3000, 1], isLatest: true };
  } });
  await h.session.start();
  await waitFor(() => h.sockets.length === 1);
  h.sockets[0]!.ev.emit("connection.update", { connection: "open" });
  assert.equal(h.session.getStatus().state, "connected");
  assert.ok(fs.existsSync(path.join(h.dir, "keep-auth")));
});
it("recovers a dropped connection and ignores stale socket events", async (t) => {
  const h = setup(t);
  await h.session.start();
  close(h.sockets[0]!.ev, 408);
  await waitFor(() => h.sockets.length === 2);
  h.sockets[1]!.ev.emit("connection.update", { connection: "open" });
  close(h.sockets[0]!.ev, 408);
  h.sockets[0]!.ev.emit("messages.upsert", { type: "notify", messages: [] });
  await delay(30);
  assert.equal(h.sockets.length, 2);
  assert.equal(h.session.getStatus().state, "connected");
  assert.ok(fs.existsSync(path.join(h.dir, "keep-auth")));
});
it("does not reconnect a logged-out or replaced session", async (t) => {
  for (const code of [401, 440]) {
    const h = setup(t);
    await h.session.start();
    close(h.sockets[0]!.ev, code);
    await delay(30);
    assert.equal(h.sockets.length, 1);
    assert.equal(h.session.getStatus().state, code === 401 ? "logged_out" : "error");
    if (code === 440) assert.ok(fs.existsSync(path.join(h.dir, "keep-auth")));
  }
});
it("stop cancels an asynchronous startup and scheduled retry", async (t) => {
  let resolve!: (value: { version: [number, number, number]; isLatest: boolean }) => void;
  const h = setup(t, { fetchVersion: () => new Promise(r => { resolve = r; }) });
  const starting = h.session.start();
  await waitFor(() => Boolean(resolve));
  await h.session.stop();
  resolve({ version: [2, 3000, 1], isLatest: true });
  await starting;
  await delay(30);
  assert.equal(h.sockets.length, 0);
  const retrying = setup(t);
  await retrying.session.start();
  close(retrying.sockets[0]!.ev, 408);
  await retrying.session.stop();
  await delay(30);
  assert.equal(retrying.sockets.length, 1);
});

it("caches history but emits only live messages received after startup", async t => {
  const h = setup(t); await h.session.start();
  const ev=h.sockets[0]!.ev;
  ev.emit("connection.update", {connection:"open"});
  const inbound: unknown[]=[]; h.session.on("inbound", m=>inbound.push(m));
  const message=(id:string, ts:number)=>({key:{remoteJid:"test@s.whatsapp.net",id,fromMe:false},message:{conversation:"oi"},messageTimestamp:ts});
  const now=Math.floor(Date.now()/1000);
  ev.emit("messages.upsert",{type:"append",messages:[message("history",now)]});
  ev.emit("messages.upsert",{type:"notify",messages:[message("backlog",now-120)]});
  ev.emit("messages.upsert",{type:"notify",messages:[message("live",now)]});
  assert.equal(inbound.length,1);
  assert.equal((inbound[0] as any).messageId,"live");
  assert.equal(h.session.listChats().length,1);
});

it("passes background-removal photos and image documents from captions and replies", async (t) => {
  const { session, sockets } = setup(t);
  await session.start();
  const { ev } = sockets[0]!;
  ev.emit("connection.update", { connection: "open" });
  const incoming: WhatsAppSessionEvents["inbound"][] = [];
  session.on("inbound", (...args) => incoming.push(args));
  const photo = { mimetype: "image/jpeg", fileLength: 21 * 1024 * 1024 };
  const key = { remoteJid: "test@s.whatsapp.net", fromMe: false };
  const messageTimestamp = Math.floor(Date.now() / 1000);
  ev.emit("messages.upsert", {
    type: "notify",
    messages: [
      {
        key: { ...key, id: "caption" }, messageTimestamp,
        message: { imageMessage: { ...photo, caption: "remover fundo" } },
      },
      {
        key: { ...key, id: "reply" }, messageTimestamp,
        message: { extendedTextMessage: {
          text: "remover fundo",
          contextInfo: { stanzaId: "original", quotedMessage: { imageMessage: photo } },
        } },
      },
      { key: { ...key, id: "document" }, messageTimestamp,
        message: { documentMessage: { ...photo, caption: "remover fundo", fileName: "foto.jpg" } } },
      { key: { ...key, id: "quoted-document" }, messageTimestamp,
        message: { extendedTextMessage: { text: "remover fundo", contextInfo: { stanzaId: "original-doc", quotedMessage: { documentMessage: { ...photo, fileName: "foto.jpg" } } } } } },
      {
        key: { ...key, id: "text" }, messageTimestamp,
        message: { conversation: "texto sem imagem" },
      },
    ],
  });
  assert.deepEqual(incoming.map(([msg]) => msg.text), [
    "remover fundo", "remover fundo", "remover fundo", "remover fundo", "texto sem imagem",
  ]);
  for (const [, download] of incoming.slice(0, 4)) {
    assert.ok(download);
    // Oversized media is rejected from metadata before any network download.
    assert.deepEqual(await download(), { bytes: Buffer.alloc(0), mimeType: "image/jpeg" });
  }
  assert.equal(incoming[4]?.[1], undefined);
});

it("provides sticker downloads for captions and replies, excluding view-once media", async t => {
  const { session, sockets } = setup(t);
  await session.start();
  const ev = sockets[0]!.ev;
  ev.emit("connection.update", { connection: "open" });
  const incoming: WhatsAppSessionEvents["inbound"][] = [];
  session.on("inbound", (...args) => incoming.push(args));
  const photo = { caption: "figurinha", fileLength: 21 * 1024 * 1024 };
  const video = { caption: "figurinha", seconds: 8 };
  const contents = [
    { imageMessage: photo },
    { videoMessage: video },
    { extendedTextMessage: { text: "figurinha", contextInfo: { quotedMessage: { videoMessage: video } } } },
    { extendedTextMessage: { text: "figurinha", contextInfo: { quotedMessage: { imageMessage: { ...photo, viewOnce: true } } } } },
    { ephemeralMessage: { message: { viewOnceMessageV2: { message: { imageMessage: photo } } } } },
    { extendedTextMessage: { text: "figurinha", contextInfo: { quotedMessage: { viewOnceMessageV2: { message: { videoMessage: video } } } } } },
  ];
  ev.emit("messages.upsert", { type: "notify", messages: contents.map((message, i) => ({ key: { remoteJid: "test@s.whatsapp.net", id: `sticker-${i}` }, messageTimestamp: Math.floor(Date.now() / 1000), message })) });
  assert.equal(incoming.length, 6);
  for (let i = 0; i < 3; i++) {
    assert.ok(incoming[i]![2]);
    await assert.rejects(incoming[i]![2]!(), i === 0 ? /limite/ : /7 segundos/);
  }
  for (let i = 3; i < 6; i++) assert.equal(incoming[i]![2], undefined);
});

it("sends downloaded videos as documents and edits the progress message", async t => {
  const ev = new EventEmitter();
  const sent: Array<{ chat: string; content: any; options: any }> = [];
  const h = setup(t, { makeSocket: (() => ({ ev, end: () => {}, user: { id: "test", name: "Test" },
    sendMessage: async (chat: string, content: any, options: any) => {
      sent.push({ chat, content, options }); return { key: { id: "sent" } };
    },
  })) as unknown as SessionDependencies["makeSocket"] });
  await h.session.start(); ev.emit("connection.update", { connection: "open" });
  await h.session.sendDocument("test@s.whatsapp.net", { path: "/tmp/video.mp4", filename: "video.mp4", mimeType: "video/mp4" });
  assert.deepEqual(sent[0]!.content.document, { url: "/tmp/video.mp4" });
  assert.equal(sent[0]!.content.video, undefined);
  assert.equal(sent[0]!.content.fileName, "video.mp4");
  assert.equal(sent[0]!.options.mediaUploadTimeoutMs, 3_600_000);
  await h.session.sendDownloadedMedia("test@s.whatsapp.net", { path: "/tmp/video.mp4", filename: "video.mp4", mimeType: "video/mp4" });
  assert.deepEqual(sent[1]!.content.video, { url: "/tmp/video.mp4" });
  assert.equal(sent[1]!.content.document, undefined);
  for (const [ext, mimeType] of [["m4a", "audio/mp4"], ["mp3", "audio/mpeg"]]) {
    await h.session.sendDownloadedMedia("test@s.whatsapp.net", { path: `/tmp/audio.${ext}`, filename: `audio.${ext}`, mimeType });
    assert.deepEqual(sent.at(-1)!.content.audio, { url: `/tmp/audio.${ext}` });
    assert.equal(sent.at(-1)!.content.ptt, false); assert.equal(sent.at(-1)!.content.mimetype, mimeType);
  }
  await h.session.editProgress("test@s.whatsapp.net", "progress-id", "Enviando arquivo…");
  assert.equal(sent.at(-1)!.content.edit.id, "progress-id");
});


it("reconnect invalidates a stuck startup without waiting on the old handshake", async t => {
  let calls = 0, release!: () => void;
  const stuck = new Promise<{ version: [number, number, number]; isLatest: boolean }>(resolve => { release = () => resolve({ version: [2, 3000, 1], isLatest: true }); });
  const h = setup(t, { fetchVersion: async () => ++calls === 1 ? stuck : { version: [2, 3000, 1], isLatest: true } });
  const starting = h.session.start(); await waitFor(() => calls === 1);
  await h.session.reconnect(); assert.equal(h.sockets.length, 1);
  release(); await starting; assert.equal(h.sockets.length, 1);
});

it("logout is bounded for an unresponsive socket, clears credentials, then permits a fresh QR", async t => {
  let sockets = 0;
  const evs: EventEmitter[] = [];
  const h = setup(t, { logoutTimeoutMs: 15, makeSocket: (() => {
    sockets++; const ev = new EventEmitter(); evs.push(ev);
    return { ev, user: { id: "test", name: "Test" }, end: () => {}, logout: () => new Promise(() => {}) };
  }) as unknown as SessionDependencies["makeSocket"] });
  await h.session.start(); await h.session.logout();
  assert.equal(h.session.getStatus().state, "logged_out"); assert.equal(fs.existsSync(path.join(h.dir, "keep-auth")), false);
  let qr: string | null = null; h.session.on("qr", payload => { qr = payload; });
  await h.session.reconnect(); evs[1]!.emit("connection.update", { qr: "new-test-qr" });
  assert.equal(sockets, 2); assert.equal(qr, "new-test-qr"); assert.equal(h.session.getStatus().state, "qr");
  evs[0]!.emit("connection.update", { qr: "stale-qr" }); assert.equal(qr, "new-test-qr");
});

it("a stalled connection exits connecting with an actionable error", async t => {
  const h = setup(t, { startupTimeoutMs: 20 });
  await h.session.start(); await waitFor(() => h.session.getStatus().state === "error");
  assert.match(h.session.getStatus().lastError!, /Desconectar e gerar QR/);
  assert.equal(fs.existsSync(path.join(h.dir, "keep-auth")), true);
});

it("receiving a QR cancels the startup deadline and preserves the pairing screen", async t => {
  const h = setup(t, { startupTimeoutMs: 20 }); await h.session.start();
  h.sockets[0]!.ev.emit("connection.update", { qr: "test-qr" });
  await delay(40); assert.equal(h.session.getStatus().state, "qr");
});

it("stops repeated first-time failures instead of looping forever without a QR", async t => {
  let attempts = 0;
  const h = setup(t, { fetchVersion: async () => { attempts++; throw Error("offline"); } });
  await h.session.start(); await waitFor(() => attempts === 4); await delay(40);
  assert.equal(attempts, 4); assert.equal(h.session.getStatus().state, "error");
  assert.match(h.session.getStatus().lastError!, /obter o QR/);
});


it("finishes credential writes before clearing pairing and ignores stale credential events", async t => {
  let writing = false, release!: () => void;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  let folder = "";
  const h = setup(t, { useAuth: (async () => ({ state: { creds: {}, keys: {} }, saveCreds: async () => {
    writing = true; await waiting; fs.writeFileSync(path.join(folder, "creds.json"), "old credentials");
  } })) as unknown as SessionDependencies["useAuth"] });
  folder = h.dir; await h.session.start(); h.sockets[0]!.ev.emit("creds.update", {});
  await waitFor(() => writing);
  let finished = false; const logout = h.session.logout().then(() => { finished = true; });
  try { await delay(10); assert.equal(finished, false); } finally { release(); await logout; }
  assert.equal(fs.existsSync(path.join(folder, "creds.json")), false);
  h.sockets[0]!.ev.emit("creds.update", {}); await delay(10);
  assert.equal(fs.existsSync(path.join(folder, "creds.json")), false);
});


it("invalid pairing stops retries and asks for an explicit reset without silently deleting credentials", async t => {
  for (const code of [500, 411]) {
    const h = setup(t); await h.session.start(); close(h.sockets[0]!.ev, code);
    await delay(25); assert.equal(h.sockets.length, 1);
    assert.match(h.session.getStatus().lastError!, /pareamento salvo/);
    assert.equal(fs.existsSync(path.join(h.dir, "keep-auth")), true);
  }
});

it("405 refreshes the advertised version once without deleting credentials or looping forever", async t => {
  let versions = 0;
  const h = setup(t, { fetchVersion: async () => ({ version: [2, 3000, ++versions === 1 ? 1043857760 : 1057574009], isLatest: true }) });
  await h.session.start(); close(h.sockets[0]!.ev, 405);
  await waitFor(() => h.sockets.length === 2);
  assert.equal(versions, 2); assert.equal(fs.existsSync(path.join(h.dir, "keep-auth")), true);
  close(h.sockets[1]!.ev, 405); await delay(40);
  assert.equal(h.sockets.length, 2); assert.equal(h.session.getStatus().state, "error");
  assert.match(h.session.getStatus().lastError!, /405/);
});

it("caches a version only after an actual QR/open event and advertises the macOS client", async t => {
  let config: any;
  const ev = new EventEmitter();
  const h = setup(t, { makeSocket: (options => { config = options; return { ev, end: () => {}, user: { id: "test" } }; }) as unknown as SessionDependencies["makeSocket"] });
  await h.session.start(); assert.equal(fs.existsSync(path.join(h.dir, "wa-web-version.json")), false);
  assert.equal(config.browser[0], "Mac OS"); assert.equal(config.browser[1], "Desktop");
  ev.emit("connection.update", { qr: "test-qr" });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(h.dir, "wa-web-version.json"), "utf8")).version, [2, 3000, 1]);
});
