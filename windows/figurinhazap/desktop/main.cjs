const { app, BrowserWindow, ipcMain, utilityProcess, Menu, shell, dialog, Tray, nativeImage } = require('electron');
const { mkdirSync, appendFileSync, readFileSync, writeFileSync, existsSync, statSync, renameSync } = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const readline = require('node:readline');
const { archiveSession } = require('./session.cjs');
app.setName('FigurinhaZap');
if (process.env.FIGURINHA_DATA_DIR) app.setPath('userData', process.env.FIGURINHA_DATA_DIR);
const single = app.requestSingleInstanceLock();
if (!single) app.quit();
let tray, quitting = false;
let win, child, stopping, connectionTimer, forceStopTimer, stopPromise;
let resetting = false, stopError = null;
const authDir = () => process.env.FIGURINHA_AUTH_DIR || path.join(userDir(), 'session');
function clearConnectionTimer() { clearTimeout(connectionTimer); connectionTimer = null; }
function watchConnection(active) {
  if (connectionTimer) return;
  connectionTimer = setTimeout(() => {
    connectionTimer = null;
    if (child === active) void stop('A conexão demorou demais. Tente novamente ou clique em Novo QR Code.');
  }, 60000);
}
let state = { status: 'stopped', detail: 'Pronto para começar', qr: null, created: 0, logs: [], settings: { audioMode: 'native', allowGroups: false } };
const userDir = () => process.env.FIGURINHA_DATA_DIR || app.getPath('userData');
const settingsFile = () => path.join(userDir(), 'settings.json');
const logFile = () => path.join(userDir(), 'bot.log');
function publish(patch = {}) {
  state = { ...state, ...patch, running: Boolean(child) };
  if (win && !win.isDestroyed()) win.webContents.send('bot:update', state);
}
function log(text, level = 'info') {
  const row = { time: new Date().toISOString(), text: String(text).slice(0, 1500), level };
  if (existsSync(logFile()) && statSync(logFile()).size > 5 * 1024 * 1024) renameSync(logFile(), `${logFile()}.1`);
  appendFileSync(logFile(), `${row.time} [${level}] ${row.text}\n`, { mode: 0o600 });
  publish({ logs: [...state.logs, row].slice(-80) });
}
function validateSettings(value) {
  if (!value || !['native', 'separate', 'off'].includes(value.audioMode) || typeof value.allowGroups !== 'boolean') throw new Error('Configuração inválida');
  return { audioMode: value.audioMode, allowGroups: value.allowGroups };
}
async function start(value = state.settings, fromReset = false) {
  if (child || stopping || (resetting && !fromReset)) return state;
  const settings = validateSettings(value);
  writeFileSync(settingsFile(), JSON.stringify(settings, null, 2), { mode: 0o600 });
  publish({ settings, status: 'starting', detail: 'Iniciando o bot…', qr: null });
  const appPath = app.getAppPath();
  const binaries = app.isPackaged ? path.join(process.resourcesPath, 'bin') : null;
  const env = {
    ...process.env, BOT_DESKTOP: '1', AUTH_DIR: authDir(), AUDIO_MODE: settings.audioMode,
    ALLOW_GROUPS: String(settings.allowGroups), YTDLP_PATH: binaries ? path.join(binaries, 'yt-dlp.exe') : process.env.YTDLP_PATH, LOG_LEVEL: 'warn',
    ...(binaries ? { FFMPEG_PATH: path.join(binaries, 'ffmpeg.exe'), FFPROBE_PATH: path.join(binaries, 'ffprobe.exe') } : {}),
  };
  try {
    child = utilityProcess.fork(path.join(appPath, 'desktop/worker.cjs'), [], {
      cwd: userDir(), env, stdio: 'pipe', serviceName: 'FigurinhaZap Bot',
    });
    const active = child;
    let invalidSession = false;
    watchConnection(active);
    active.on('message', event => {
      if (active !== child) return;
      if (event.type === 'session-invalid') invalidSession = true;
      if (event.type === 'status' && !stopping) {
        if (event.status === 'connected') clearConnectionTimer();
        else if (['starting', 'connecting'].includes(event.status) && !stopping) watchConnection(active);
        publish({ status: event.status, detail: event.detail, qr: event.status === 'qr' ? state.qr : null });
        log(event.detail, event.status === 'error' ? 'error' : 'info');
      }
      if (event.type === 'qr' && !stopping) { clearConnectionTimer(); publish({ qr: event.image, status: 'qr', detail: 'Escaneie para conectar seu WhatsApp' }); }
      if (event.type === 'created') { publish({ created: state.created + 1 }); log(`Figurinha criada em ${(event.milliseconds / 1000).toFixed(1)}s`); }
    });
    for (const stream of [active.stdout, active.stderr]) {
      if (!stream) continue;
      readline.createInterface({ input: stream }).on('line', line => {
        if (!line.trim()) return;
        try {
          const data = JSON.parse(line);
          log(data.err?.message ? `${data.msg}: ${data.err.message}` : data.msg || 'Evento do bot', data.level >= 50 ? 'error' : 'info');
        } catch { log(line); }
      });
    }
    active.on('exit', code => {
      if (active !== child) return;
      clearConnectionTimer(); clearTimeout(forceStopTimer);
      child = null;
      let detail = stopError || (stopping ? 'Bot parado' : `O bot foi encerrado (código ${code}). Tente novamente ou gere um novo QR Code.`);
      if (invalidSession) {
        try {
          archiveSession(authDir());
          detail = 'A sessão expirou. Clique em Conectar para gerar um novo QR Code.';
        } catch (error) { detail = `Não foi possível guardar a sessão anterior: ${error.message}`; }
      }
      publish({ status: stopping && !stopError ? 'stopped' : 'error', qr: null, detail });
      const resolve = stopping;
      stopping = null; stopPromise = null; stopError = null;
      resolve?.();
    });
    log('Bot iniciado');
  } catch (error) {
    clearConnectionTimer(); child = null; publish({ status: 'error', detail: error.message, qr: null }); log(error.message, 'error');
  }
  publish(); return state;
}
async function stop(errorDetail = null) {
  if (!child) return state;
  if (stopPromise) { await stopPromise; return state; }
  clearConnectionTimer();
  stopError = errorDetail;
  const active = child;
  stopPromise = new Promise(resolve => { stopping = resolve; });
  publish({ status: 'stopping', detail: 'Encerrando a conexão…', qr: null });
  forceStopTimer = setTimeout(() => {
    if (child !== active) return;
    log('A conexão não respondeu ao cancelamento; encerrando o processo do bot.', 'error');
    try { if (active.pid) process.kill(active.pid, 'SIGKILL'); else active.kill(); }
    catch (error) { log(error.message, 'error'); }
  }, 8000);
  try { active.postMessage({ type: 'stop' }); }
  catch { active.kill(); }
  await stopPromise;
  return state;
}
async function newQR() {
  if (resetting) return state;
  resetting = true;
  publish({ resetting: true });
  try {
    await stop();
    archiveSession(authDir());
    await start(state.settings, true);
  } catch (error) {
    publish({ status: 'error', detail: error.message, qr: null });
  } finally {
    resetting = false;
    publish({ resetting: false });
  }
  return state;
}
function createWindow() {
  win = new BrowserWindow({ width: 320, height: 400, resizable: false, maximizable: false, fullscreenable: false,
    title: 'FigurinhaZap', titleBarStyle: 'default', backgroundColor: '#17191e', transparent: false, opacity: 1, icon: path.join(app.getAppPath(), 'assets/icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.on('close', event => { if (!quitting) { event.preventDefault(); win.hide(); } });
}
if (single) {
  app.on('second-instance', () => { if (win) { win.show(); win.focus(); } });
  app.whenReady().then(() => {
    mkdirSync(userDir(), { recursive: true, mode: 0o700 });
    try { state.settings = validateSettings(JSON.parse(readFileSync(settingsFile(), 'utf8'))); } catch {}
    Menu.setApplicationMenu(null);
    tray = new Tray(nativeImage.createFromPath(path.join(app.getAppPath(), 'assets/icon.png')).resize({width: 32, height: 32}));
    tray.setToolTip('FigurinhaZap');
    const show = () => { win.show(); win.restore(); win.focus(); };
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Abrir FigurinhaZap', click: show },
      { label: 'Tentar reconectar', click: () => void start() },
      { label: 'Sair', click: () => app.quit() },
    ]));
    tray.on('double-click', show);
    ipcMain.handle('bot:state', () => state);
    ipcMain.handle('bot:start', (_, value) => start(value));
    ipcMain.handle('bot:stop', () => stop());
    ipcMain.handle('bot:new-qr', () => newQR());
    ipcMain.handle('bot:logs', () => openLogs());
    createWindow();
    if (process.env.FIGURINHA_AUTO_START !== '0') void start();
  });
  app.on('window-all-closed', () => {});
  app.on('before-quit', event => {
    quitting = true;
    if (child) { event.preventDefault(); void stop().then(() => app.quit()); }
  });
}
function openLogs() {
  if (process.platform !== 'darwin') return shell.openPath(logFile());
  appendFileSync(logFile(), '', { mode: 0o600 });
  const quoted = `'${logFile().replaceAll("'", "'\\''")}'`;
  const command = `tail -n 80 -F ${quoted}`;
  return new Promise(resolve => execFile('/usr/bin/osascript', ['-e', `tell application "Terminal" to do script ${JSON.stringify(command)}`, '-e', 'tell application "Terminal" to activate'], error => resolve({ error: error?.message || null })));
}

function updateSetting(patch) {
  state.settings = validateSettings({ ...state.settings, ...patch });
  writeFileSync(settingsFile(), JSON.stringify(state.settings, null, 2), { mode: 0o600 });
  publish();
  if (child) log('Configuração salva. Desconecte e conecte para aplicar.');
}
