import { it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { resolveWhatsAppVersion, rememberAcceptedVersion, forgetAcceptedVersion, validVersion } from "../whatsapp/version.js";
const live = [2, 3000, 1057574009] as [number, number, number];
const stale = [2, 3000, 1043857760] as [number, number, number];
const unavailable = async () => ({ version: stale, isLatest: false });
const folder = (t: { after(fn: () => void): void }) => { const dir = mkdtempSync(path.join(os.tmpdir(), "zapia-version-")); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
it("uses the live WhatsApp revision rather than a bundled or older accepted value", async t => {
  const dir = folder(t); rememberAcceptedVersion(dir, stale, 100);
  const resolved = await resolveWhatsAppVersion(dir, {}, new Set(), async () => ({ version: live, isLatest: true }), 200);
  assert.deepEqual(resolved, { version: live, isLatest: true });
});
it("does not silently use the library fallback when lookup fails or returns an invalid version", async t => {
  const dir = folder(t);
  await assert.rejects(resolveWhatsAppVersion(dir, {}, new Set(), unavailable), /versão atual/);
  await assert.rejects(resolveWhatsAppVersion(dir, {}, new Set(), async () => ({ version: [2, 3000, NaN], isLatest: true })), /versão atual/);
  for (const version of [null, [], [2, 3000], [2, 3000, -1], [2, 3000, Infinity], [2, "3000", 1]]) assert.equal(validVersion(version), false);
});
it("uses only a recent accepted cache and excludes rejected, expired or corrupt values", async t => {
  const dir = folder(t); rememberAcceptedVersion(dir, live, 100);
  assert.deepEqual(await resolveWhatsAppVersion(dir, {}, new Set(), unavailable, 200), { version: live, isLatest: false });
  await assert.rejects(resolveWhatsAppVersion(dir, {}, new Set([live.join(".")]), unavailable, 200));
  await assert.rejects(resolveWhatsAppVersion(dir, {}, new Set(), unavailable, 100 + 25 * 60 * 60_000));
  writeFileSync(path.join(dir, "wa-web-version.json"), "invalid"); await assert.rejects(resolveWhatsAppVersion(dir, {}, new Set(), unavailable));
  forgetAcceptedVersion(dir); assert.equal(existsSync(path.join(dir, "wa-web-version.json")), false);
});
