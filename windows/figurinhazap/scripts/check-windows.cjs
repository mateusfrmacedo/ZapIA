const { _electron: electron, expect } = require('@playwright/test');
const { mkdtemp, rm, mkdir, writeFile, readFile } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
(async () => {
  const data = await mkdtemp(path.join(os.tmpdir(), 'figurinha-ui-'));
  let instance;
  try {
    await mkdir(path.join(data, 'session'));
    await writeFile(path.join(data, 'session', 'marker'), 'persistente');
    const env = { ...process.env, FIGURINHA_DATA_DIR: data, FIGURINHA_AUTO_START: '0' };
    delete env.ELECTRON_RUN_AS_NODE;
    instance = await electron.launch({ executablePath: path.resolve(process.argv[2]), args: [], env });
    const page = await instance.firstWindow();
    await expect(page.locator('#status')).toHaveText('Offline');
    await expect(page.locator('button')).toHaveCount(1);
    await expect(page.locator('#new-qr')).toBeEnabled();
    expect(await instance.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      return { size: win.getSize(), resize: win.isResizable(), opacity: win.getOpacity(), color: win.getBackgroundColor().slice(-6).toLowerCase() };
    })).toEqual({ size: [320, 400], resize: false, opacity: 1, color: '17191e' });
    const qr = await require('qrcode').toDataURL('TESTE-SEM-CONTA');
    await instance.evaluate(({ BrowserWindow }, qr) => BrowserWindow.getAllWindows()[0].webContents.send('bot:update', { status: 'qr', qr }), qr);
    await expect(page.locator('#qr')).toBeVisible();
    expect(await page.locator('#qr').evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    await page.screenshot({ path: 'dist/windows-ui.png' });
    await instance.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    expect(await instance.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible())).toBe(false);
    expect(await readFile(path.join(data, 'session', 'marker'), 'utf8')).toBe('persistente');
    console.log('Janela 320×400, opacidade, QR, botão único, fechamento para bandeja e dados persistentes: OK');
  } finally {
    if (instance) await instance.close();
    await rm(data, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
