import fs from "node:fs";
import path from "node:path";
import { fetchLatestWaWebVersion, type WAVersion } from "@whiskeysockets/baileys";

const CACHE_NAME = "wa-web-version.json";
const MAX_CACHE_AGE_MS = 24 * 60 * 60_000;
export function validVersion(value: unknown): value is WAVersion {
  return Array.isArray(value) && value.length === 3 && value.every(n => Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff) && value[0] >= 2 && value[2] > 0;
}
export function forgetAcceptedVersion(authDir: string): void {
  try { fs.rmSync(path.join(authDir, CACHE_NAME), { force: true }); } catch { /* A rejected cached value is also excluded in memory. */ }
}
export function rememberAcceptedVersion(authDir: string, version: WAVersion, now = Date.now()): void {
  if (!validVersion(version)) return;
  fs.mkdirSync(authDir, { recursive: true });
  const file = path.join(authDir, CACHE_NAME);
  fs.writeFileSync(file + ".tmp", JSON.stringify({ version, acceptedAt: now }), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}
/** Only cache versions accepted by WhatsApp (QR/open), never the library's bundled fallback. */
export async function resolveWhatsAppVersion(
  authDir: string,
  options: Parameters<typeof fetchLatestWaWebVersion>[0],
  rejected = new Set<string>(),
  fetchLive = fetchLatestWaWebVersion,
  now = Date.now(),
): Promise<{ version: WAVersion; isLatest: boolean }> {
  try {
    const live = await fetchLive(options);
    if (live.isLatest === true && validVersion(live.version)) return { version: live.version, isLatest: true };
  } catch { /* Use a recent, previously accepted version only when the live lookup is unavailable. */ }
  try {
    const cached = JSON.parse(fs.readFileSync(path.join(authDir, CACHE_NAME), "utf8"));
    if (validVersion(cached.version) && Number.isFinite(cached.acceptedAt) && cached.acceptedAt <= now
      && now - cached.acceptedAt < MAX_CACHE_AGE_MS && !rejected.has(cached.version.join("."))) {
      return { version: cached.version, isLatest: false };
    }
  } catch { /* No accepted cache, corrupt cache or an intentional pairing reset. */ }
  throw Error("Não consegui consultar a versão atual do WhatsApp Web. Verifique a internet e tente novamente; o app não usou uma versão antiga incompatível.");
}
