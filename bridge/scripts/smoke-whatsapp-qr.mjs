// Anonymous network probe: temporary auth only, never prints or scans the QR.
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import os from 'node:os';
process.env.ZAPIA_LOG_LEVEL = 'silent';
const args = process.argv.slice(2);
const bridgeFlag = args.indexOf('--bridge');
const bridge = bridgeFlag >= 0 ? path.resolve(args[bridgeFlag + 1]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { WhatsAppSession } = await import(pathToFileURL(path.join(bridge, 'dist/whatsapp/session.js')).href);
const deps = { startupTimeoutMs: 30_000 };
if (args.includes('--proxy-from-env')) {
  const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY;
  if (proxy) {
    const require = createRequire(path.join(bridge, 'package.json'));
    const imported = require('https-proxy-agent');
    const Agent = imported.HttpsProxyAgent ?? imported;
    const { default: makeSocket } = await import(pathToFileURL(path.join(bridge, 'node_modules/@whiskeysockets/baileys/lib/index.js')).href);
    deps.makeSocket = config => makeSocket({ ...config, agent: new Agent(proxy) });
  }
}
const folder = await mkdtemp(path.join(os.tmpdir(), 'zapia-qr-probe-'));
const session = new WhatsAppSession(folder, deps);
let timer;
const result = new Promise(resolve => {
  session.on('qr', qr => { if (qr) resolve({ ok: true, event: 'qr' }); });
  session.on('status', status => { if (status.state === 'error' || status.state === 'logged_out') resolve({ ok: false, state: status.state, error: status.lastError }); });
  timer = setTimeout(() => resolve({ ok: false, error: 'Sem QR em 35 segundos' }), 35_000);
});
try {
  void session.start();
  const received = await result;
  if (received.ok) {
    const accepted = JSON.parse(await readFile(path.join(folder, 'wa-web-version.json'), 'utf8'));
    received.version = accepted.version;
    received.scanned = false;
  }
  console.log(JSON.stringify(received));
  process.exitCode = received.ok ? 0 : 1;
} finally {
  clearTimeout(timer); await session.stop(); await rm(folder, { recursive: true, force: true });
}
