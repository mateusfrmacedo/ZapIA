import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { resolveVersion, rememberVersion } from '../src/version.js';
test('conexão nunca usa versão antiga sem cache aceito; restaura versão aceita offline', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'wa-version-'));
  const offline = async () => { throw Error('offline'); };
  try {
    await assert.rejects(resolveVersion(dir, {}, offline), /consultar/);
    rememberVersion(dir, [2, 3000, 123456]);
    assert.deepEqual((await resolveVersion(dir, {}, offline)).version, [2, 3000, 123456]);
    assert.deepEqual((await resolveVersion(dir, {}, async () => ({ isLatest: true, version: [2, 3000, 999999] }))).version, [2, 3000, 999999]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
