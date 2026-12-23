'use strict';
const { app, BrowserWindow, ipcMain, dialog, net } = require('electron');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

app.disableHardwareAcceleration();

const DATA = path.join(process.env.APPDATA || app.getPath('userData'), 'CrystalDiscord');
const BASE = 'https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/main/mod/';
const PLUGINS = ['NitroBypass.plugin.js', 'VoiceFinder.plugin.js', 'RoleVoice.plugin.js', 'MessageLogger.plugin.js', 'ServerPresence.plugin.js', 'AutoStream.plugin.js', 'FakeMute.plugin.js'];
const modDir = app.isPackaged ? path.join(process.resourcesPath, 'mod') : path.join(__dirname, '../../mod');
const core = require('./core')(modDir);
let win = null;

function log(...parts) {
  try {
    fs.mkdirSync(DATA, { recursive: true });
    fs.appendFileSync(path.join(DATA, 'setup.log'), new Date().toISOString() + ' ' + parts.join(' ') + '\n');
  } catch {}
}

function createWindow() {
  win = new BrowserWindow({
    width: 880, height: 580, resizable: false, maximizable: false, frame: false, show: false,
    backgroundColor: '#0e0a15', title: 'CrystalDiscord Setup',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.removeMenu();
  const wc = win.webContents;
  const showOnce = () => { if (win && !win.isDestroyed() && !win.isVisible()) win.show(); };
  win.once('ready-to-show', showOnce);
  setTimeout(showOnce, 3000);
  wc.on('did-fail-load', (_e, code, desc) => log('did-fail-load', code, desc));
  wc.on('render-process-gone', (_e, d) => log('render-process-gone', d.reason));
  wc.on('preload-error', (_e, _p, err) => log('preload-error', err && err.message));
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, 'index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });
  app.whenReady().then(createWindow);
}
app.on('window-all-closed', () => app.quit());

const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');
const step = (name, detail) => { if (win && !win.isDestroyed()) win.webContents.send('step', name, detail); };

function bundledVersion() {
  try { return (/const VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.join(modDir, 'preload.js'), 'utf8')) || [])[1] || ''; } catch { return ''; }
}

async function download(file) {
  const response = await net.fetch(BASE + file + '?t=' + Date.now(), { signal: AbortSignal.timeout(30000), cache: 'no-store' });
  if (!response.ok) throw new Error(file + ': HTTP ' + response.status);
  return Buffer.from(await response.arrayBuffer());
}

async function fetchLatest() {
  try {
    const manifest = JSON.parse((await download('manifest.json')).toString('utf8'));
    const files = { plugins: {} };
    await Promise.all(['loader.js', 'preload.js'].map(async (file) => {
      const data = await download(file);
      if (sha256(data) !== String(manifest.files?.[file]?.sha256 || '')) throw new Error(file + ': SHA-256 не совпал');
      files[file] = data;
    }));
    await Promise.all(PLUGINS.map(async (file) => {
      try {
        const data = await download('plugins/' + file);
        if (/@name\s+\S/.test(data.toString('utf8'))) files.plugins[file] = data;
      } catch (e) { log('plugin', file, e && e.message); }
    }));
    log('latest', manifest.version);
    return { ok: true, version: String(manifest.version || ''), files };
  } catch (e) {
    log('latest failed', e && e.message);
    return { ok: false, version: bundledVersion() };
  }
}

let pending = null;
const latest = () => pending || (pending = fetchLatest().then((r) => { if (!r.ok) pending = null; return r; }));

ipcMain.handle('list', () => core.list());
ipcMain.handle('latest', async () => { const r = await latest(); return { ok: r.ok, version: r.version }; });
ipcMain.handle('install', async (_e, keys, opts) => {
  step('download');
  const r = await latest();
  step('files');
  const results = await core.install(keys, opts, r.ok ? r.files : null, (name) => step('connect', name));
  log('install', JSON.stringify(results));
  return { version: r.version, online: r.ok, results };
});
ipcMain.handle('uninstall', async (_e, keys, opts) => ({ results: await core.uninstall(keys, opts, (name) => step('remove', name)) }));
ipcMain.handle('restore', async (_e, keys) => ({ results: await core.restore(keys, (name) => step('remove', name)) }));
ipcMain.handle('add-custom', async (_e, title) => {
  const r = await dialog.showOpenDialog(win, { title: String(title || '').slice(0, 120), properties: ['openDirectory'] });
  return r.canceled || !r.filePaths[0] ? { ok: false, canceled: true } : core.addCustom(r.filePaths[0]);
});
ipcMain.on('win:min', () => win && win.minimize());
ipcMain.on('win:close', () => win && win.close());
