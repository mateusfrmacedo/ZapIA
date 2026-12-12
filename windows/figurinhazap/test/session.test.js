import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, access, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import session from '../desktop/session.cjs';
test('novo QR preserva a sessão anterior em backup e libera a pasta para novo pareamento', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'figurinhazap-reset-'));
  try {
    const auth = path.join(dir, 'session');
    await mkdir(auth); await writeFile(path.join(auth, 'creds.json'), 'sessão de teste');
    const backup = session.archiveSession(auth);
    assert.equal(await readFile(path.join(backup, 'creds.json'), 'utf8'), 'sessão de teste');
    await assert.rejects(access(auth), { code: 'ENOENT' });
    assert.equal(session.archiveSession(auth), null);
    await mkdir(auth); await writeFile(path.join(auth, 'creds.json'), 'nova sessão');
    assert.notEqual(session.archiveSession(auth), backup);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('novo QR não move credenciais de uma instância que ainda está ativa', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'figurinhazap-live-'));
  try {
    await writeFile(path.join(dir, 'bot.lock'), String(process.pid));
    await writeFile(path.join(dir, 'creds.json'), 'preservar');
    assert.throws(() => session.archiveSession(dir), /Outra instância/);
    assert.equal(await readFile(path.join(dir, 'creds.json'), 'utf8'), 'preservar');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
