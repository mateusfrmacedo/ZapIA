// Adapted from ZapIA bridge/src/whatsapp/version.ts.
import fs from 'node:fs';
import path from 'node:path';
import { fetchLatestWaWebVersion } from '@whiskeysockets/baileys';
const valid = v => Array.isArray(v) && v.length === 3 && v.every(n => Number.isSafeInteger(n) && n >= 0) && v[0] >= 2 && v[2] > 0;
const file = dir => path.join(dir, 'wa-web-version.json');
export function rememberVersion(dir, version) {
  if (valid(version)) fs.writeFileSync(file(dir), JSON.stringify({ version, acceptedAt: Date.now() }), { mode: 0o600 });
}
export async function resolveVersion(dir, options, fetchLive = fetchLatestWaWebVersion) {
  try {
    const live = await fetchLive(options);
    if (live.isLatest && valid(live.version)) return live;
  } catch { /* Only previously accepted recent versions may be reused. */ }
  try {
    const cached = JSON.parse(fs.readFileSync(file(dir), 'utf8'));
    const age = Date.now() - cached.acceptedAt;
    if (valid(cached.version) && age >= 0 && age < 86400000) return { version: cached.version, isLatest: false };
  } catch { /* No valid cache. */ }
  throw Error('Não foi possível consultar o WhatsApp Web. Verifique a internet e tente reconectar pela bandeja.');
}
