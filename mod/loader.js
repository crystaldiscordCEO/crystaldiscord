'use strict';
// CrystalDiscord loader — выполняется в главном процессе Discord.
// Хранит настройки, отдаёт плагины и подключает preload.js к страницам Discord.
const { app, ipcMain, session, shell, dialog, BrowserWindow, net } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

if (!global.__CRYSTALDISCORD_LOADED__) {
  global.__CRYSTALDISCORD_LOADED__ = true;

  const DIR = __dirname; // %APPDATA%\CrystalDiscord
  const CFG = path.join(DIR, 'config.json');
  const PLUG = path.join(DIR, 'plugins');
  const THEMES_DIR = path.join(DIR, 'themes');

  const trusted = (e) => {
    try {
      return /(^|\.)discord\.com$/.test(new URL(e.senderFrame.url).hostname);
    } catch {
      return false;
    }
  };
  const guard = (fn) => (e, ...a) => {
    if (!trusted(e)) throw new Error('CrystalDiscord: untrusted sender');
    return fn(e, ...a);
  };

  // Настройки плагинов Vencord нужны preload синхронно, до загрузки Discord
  const VENCORD_DEFAULT = {
    NoTrack: { enabled: true, disableAnalytics: true, allowBadgeTracking: true, blockRequests: true },
    NoTypingAnimation: { enabled: true },
    ConsoleJanitor: { enabled: true, disableLoggers: false, disableSpotifyLogger: true, whitelistedLoggers: 'GatewaySocket; Routing/Utils' },
    BetterSettings: { enabled: true, disableFade: true, eagerLoad: true },
    VolumeBooster: { enabled: true, multiplier: 2 },
  };
  const BUILTIN_PLUGINS = new Set(['NitroBypass.plugin.js', 'VoiceFinder.plugin.js', 'RoleVoice.plugin.js', 'MessageLogger.plugin.js', 'ServerPresence.plugin.js', 'AutoStream.plugin.js', 'FakeMute.plugin.js']);
  function compatNeeds() {
    const need = { on: false, declarations: false };
    try {
      const cfg = readCfg();
      if (cfg.safeMode) return need;
      for (const [file, on] of Object.entries(cfg.plugins || {})) {
        if (!on || BUILTIN_PLUGINS.has(file) || !/\.js$/i.test(file)) continue;
        let source = '';
        try { source = fs.readFileSync(path.join(PLUG, path.basename(file)), 'utf8'); } catch { continue; }
        need.on = true;
        if (/declarationFilter|mapDeclarations|\.declarations\b/.test(source)) need.declarations = true;
      }
    } catch {}
    return need;
  }
  ipcMain.on('crystaldiscord:get-vencord', (e) => {
    let v = {};
    try { const c = readCfg().vencord || {}; for (const k of Object.keys(VENCORD_DEFAULT)) v[k] = Object.assign({}, VENCORD_DEFAULT[k], c[k] || {}); v.NoTrack.enabled = true; }
    catch { v = Object.assign({}, VENCORD_DEFAULT); }
    v.__compat = compatNeeds();
    e.returnValue = v;
  });
  // ---------- Настоящий Vencord (официальная сборка с GitHub) ----------
  // Vencord: © Vendicated and contributors, GPL-3.0, https://github.com/Vendicated/Vencord
  // Мод скачивает renderer.js и renderer.css из выпуска devbuild, хранит их в %APPDATA%\CrystalDiscord\vencord
  // и подключает к Discord (см. preload.js). Настройки Vencord лежат в vencord\settings.json.
  const VC_DIR = path.join(DIR, 'vencord');
  const VC_BASE = 'https://github.com/Vendicated/Vencord/releases/download/devbuild/';
  const VC_JS = path.join(VC_DIR, 'renderer.js');
  const VC_CSS = path.join(VC_DIR, 'renderer.css');
  const VC_SETTINGS = path.join(VC_DIR, 'settings.json');
  const VC_QUICKCSS = path.join(VC_DIR, 'quickCss.css');
  const VC_META = path.join(VC_DIR, 'meta.json');
  // Плагины, которые CrystalDiscord включает при первом запуске
  const VC_DISABLED = path.join(VC_DIR, 'disabled.json'); // сюда страховка пишет, если с Vencord Discord не загрузился
  // Оптимизацию (печатает…, консоль, настройки, громкость) делает сам CrystalDiscord — в Vencord эти плагины выключены
  const VC_OWN_OPT = ['NoTypingAnimation', 'ConsoleJanitor', 'BetterSettings', 'VolumeBooster'];
  const VC_START_PLUGINS = ['NoTrack',
    'ReadAllNotificationsButton', 'ShowHiddenChannels', 'MessageLogger', 'ViewRaw', 'NoBlockedMessages', 'FakeNitro'];
  // Vencord из мода убран (1.33.0): скачанную раньше сборку удаляем, новую не качаем
  try { fs.rmSync(VC_DIR, { recursive: true, force: true }); } catch {}
  const vcRead = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  const vcWrite = (f, data) => { const tmp = f + '.tmp'; fs.writeFileSync(tmp, data); fs.renameSync(tmp, f); };
  function vcSettings() {
    let st = null;
    try { st = JSON.parse(vcRead(VC_SETTINGS) || 'null'); } catch {}
    if (!st || typeof st !== 'object') {
      // первый запуск: переносим выбор из старого раздела «Оптимизация»
      const old = readCfg().vencord || {};
      st = { autoUpdate: false, autoUpdateNotification: false, notifyAboutUpdates: false, plugins: {} };
      for (const n of VC_START_PLUGINS) st.plugins[n] = { enabled: old[n] && old[n].enabled === false ? false : true };
      try { vcWrite(VC_SETTINGS, JSON.stringify(st, null, 4)); } catch {}
    }
    // плагины, добавленные в мод позже, включаем, если в настройках Vencord их ещё нет
    st.plugins = st.plugins || {};
    let added = false;
    const old = readCfg().vencord || {};
    for (const n of VC_START_PLUGINS) if (!st.plugins[n]) { st.plugins[n] = { enabled: true }; added = true; }
    for (const n of VC_OWN_OPT) if (!st.plugins[n] || st.plugins[n].enabled !== false) { st.plugins[n] = Object.assign({}, st.plugins[n], { enabled: false }); added = true; }
    if (added) { try { vcWrite(VC_SETTINGS, JSON.stringify(st, null, 4)); } catch {} }
    return st;
  }
  let vcBusy = null;
  function vcDownload(reason) {
    if (vcBusy) return vcBusy;
    vcBusy = (async () => {
      try {
        const got = {};
        for (const f of ['renderer.js', 'renderer.css']) {
          const res = await net.fetch(VC_BASE + f, { signal: AbortSignal.timeout(60000) });
          if (!res.ok) throw new Error(f + ': HTTP ' + res.status);
          got[f] = await res.text();
        }
        if (got['renderer.js'].length < 100000 || !/Vencord/.test(got['renderer.js'])) throw new Error('файл не похож на сборку Vencord');
        const changed = vcRead(VC_JS) !== got['renderer.js'];
        vcWrite(VC_JS, got['renderer.js']); vcWrite(VC_CSS, got['renderer.css']);
        vcWrite(VC_META, JSON.stringify({ at: new Date().toISOString(), bytes: got['renderer.js'].length }));
        log('vencord: ' + (changed ? 'скачана новая сборка' : 'сборка не изменилась') + ' (' + reason + '), ' + got['renderer.js'].length + ' байт');
        return true;
      } catch (e) { log('vencord: не удалось скачать (' + reason + '): ' + (e && e.message)); return false; }
      finally { vcBusy = null; }
    })();
    return vcBusy;
  }
  const vcStart = () => {
    let meta = {}; try { meta = JSON.parse(vcRead(VC_META) || '{}'); } catch {}
    const age = meta.at ? Date.now() - Date.parse(meta.at) : Infinity;
    if (!fs.existsSync(VC_JS)) vcDownload('первая загрузка');
    else if (age > 24 * 3600 * 1000) vcDownload('ежедневное обновление');
    setInterval(() => vcDownload('ежедневное обновление'), 24 * 3600 * 1000).unref();
  };
  void vcStart; // сборка Vencord больше не скачивается

  // Запуск: preload синхронно забирает код Vencord и настройки, чтобы успеть до загрузки Discord
  ipcMain.on('crystaldiscord:vc-boot', (e) => {
    try {
      // Официальная сборка не запускается, если её выключили в config.json ("vencordOff": true)
      // или если страховка уже ловила пустой экран (vencord/disabled.json).
      e.returnValue = null; return; // Vencord больше не запускается
      // eslint-disable-next-line no-unreachable
      if (!trusted(e) || readCfg().vencordOff || fs.existsSync(VC_DISABLED)) { e.returnValue = null; return; }
      const js = vcRead(VC_JS);
      e.returnValue = js ? { js, settings: vcSettings() } : null;
    } catch { e.returnValue = null; }
  });
  // Страховка: preload сообщает, что с Vencord Discord не загрузился — выключаем сборку до ручного включения
  ipcMain.on('crystaldiscord:vc-failed', (e, info) => {
    if (!trusted(e)) return;
    const why = String(info || '').slice(0, 2000);
    try { vcWrite(VC_DISABLED, JSON.stringify({ at: new Date().toISOString(), why }, null, 2)); } catch {}
    log('vencord: Discord не загрузился с официальной сборкой: она выключена. Причина: ' + why);
  });
  ipcMain.handle('crystaldiscord:vc-enable', guard(() => { try { fs.unlinkSync(VC_DISABLED); } catch {} return true; }));
  ipcMain.on('crystaldiscord:vc-settings-get', (e) => { try { e.returnValue = trusted(e) ? vcSettings() : {}; } catch { e.returnValue = {}; } });
  ipcMain.handle('crystaldiscord:vc-settings-set', guard((_e, st) => { if (st && typeof st === 'object') vcWrite(VC_SETTINGS, JSON.stringify(st, null, 4)); }));
  ipcMain.handle('crystaldiscord:vc-css', guard(() => vcRead(VC_CSS) || ''));
  ipcMain.handle('crystaldiscord:vc-quickcss-get', guard(() => vcRead(VC_QUICKCSS) || ''));
  ipcMain.handle('crystaldiscord:vc-quickcss-set', guard((_e, css) => { vcWrite(VC_QUICKCSS, String(css || '')); }));
  ipcMain.handle('crystaldiscord:vc-open-external', guard((_e, url) => {
    try { const u = new URL(String(url)); if (u.protocol === 'https:' || u.protocol === 'http:') return shell.openExternal(u.href); } catch {}
  }));
  ipcMain.handle('crystaldiscord:vc-open-folder', guard(() => shell.openPath(VC_DIR)));
  ipcMain.handle('crystaldiscord:vc-status', guard(() => {
    let meta = {}; try { meta = JSON.parse(vcRead(VC_META) || '{}'); } catch {}
    let dis = null; try { dis = JSON.parse(vcRead(VC_DISABLED) || 'null'); } catch {}
    return { installed: fs.existsSync(VC_JS), at: meta.at || null, bytes: meta.bytes || 0, off: !!readCfg().vencordOff, failed: dis };
  }));
  ipcMain.handle('crystaldiscord:vc-update-now', guard(() => vcDownload('по кнопке')));

  ipcMain.handle('crystaldiscord:get-config', guard(() => {
    try { return JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch { return {}; }
  }));

  ipcMain.handle('crystaldiscord:set-config', guard((_e, data) => {
    if (data && typeof data === 'object') fs.writeFileSync(CFG, JSON.stringify(data, null, 2));
    return true;
  }));

  ipcMain.handle('crystaldiscord:get-plugins', guard(() => {
    try {
      return fs.readdirSync(PLUG)
        .filter((f) => /\.(js|ts|tsx)$/i.test(f))
        .map((file) => ({ file, source: fs.readFileSync(path.join(PLUG, file), 'utf8') }));
    } catch {
      return [];
    }
  }));

  // Встроенные плагины мода лежат в репозитории и ставятся в папку plugins один раз.
  // Если человек удалил плагин сам, заново не ставим (список поставленных — в plugins/.builtin.json).
  const PLUG_BASE = 'https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/main/mod/plugins/';
  const PLUG_BUILTIN = ['NitroBypass.plugin.js', 'VoiceFinder.plugin.js', 'RoleVoice.plugin.js', 'MessageLogger.plugin.js', 'ServerPresence.plugin.js', 'AutoStream.plugin.js', 'FakeMute.plugin.js'];
  async function installBuiltinPlugins() {
    const mark = path.join(PLUG, '.builtin.json');
    let done = [];
    try { done = JSON.parse(fs.readFileSync(mark, 'utf8')); } catch {}
    if (!Array.isArray(done)) done = [];
    let changed = false;
    const ver = (t) => ((/@version\s+([\d.]+)/.exec(t || '') || [])[1] || '0').split('.').map(Number);
    const newer = (a, b) => { for (let i = 0; i < 4; i++) { const d = (a[i] || 0) - (b[i] || 0); if (d) return d > 0; } return false; };
    for (const f of PLUG_BUILTIN) {
      const fp = path.join(PLUG, f);
      const exists = fs.existsSync(fp);
      if (done.includes(f) && !exists) continue; // человек удалил сам — не ставим заново
      try {
        const res = await net.fetch(PLUG_BASE + f + '?t=' + Date.now(), { signal: AbortSignal.timeout(30000) });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const txt = await res.text();
        if (!/@name\s+\S/.test(txt) || txt.length > 2 * 1024 * 1024) throw new Error('не похоже на плагин');
        const local = exists ? fs.readFileSync(fp, 'utf8') : '';
        if (!exists || newer(ver(txt), ver(local))) {
          fs.mkdirSync(PLUG, { recursive: true });
          fs.writeFileSync(fp, txt);
          log('встроенный плагин ' + (exists ? 'обновлён' : 'поставлен') + ': ' + f);
        }
        if (!done.includes(f)) { done.push(f); changed = true; }
      } catch (e) { log('встроенный плагин ' + f + ' не обновлён: ' + (e && e.message)); }
    }
    if (changed) { try { fs.mkdirSync(PLUG, { recursive: true }); fs.writeFileSync(mark, JSON.stringify(done)); } catch {} }
  }
  ipcMain.handle('crystaldiscord:install-builtin-plugins', guard(() => installBuiltinPlugins().then(() => true)));

  const DATA = path.join(DIR, 'data');
  const FS_ROOTS = [PLUG, THEMES_DIR, DATA];
  const FS_LIMIT = 50 * 1024 * 1024;
  const inside = (root, file) => { const rel = path.relative(root, file); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
  const realOf = (file) => {
    let cur = file; const tail = [];
    while (!fs.existsSync(cur)) { const up = path.dirname(cur); if (up === cur) return file; tail.unshift(path.basename(cur)); cur = up; }
    return path.join(fs.realpathSync(cur), ...tail);
  };
  const fsAllowed = (value) => {
    const file = path.resolve(PLUG, String(value || ''));
    const roots = FS_ROOTS.flatMap((x) => [x, realOf(x)]);
    if (/\0/.test(file) || !roots.some((x) => inside(x, file)) || !roots.some((x) => inside(x, realOf(file)))) {
      throw Object.assign(new Error('EACCES: плагинам доступны только папки plugins, themes и data мода: ' + file), { code: 'EACCES' });
    }
    return file;
  };
  const kindOf = (st) => (st.isSymbolicLink() ? 'link' : st.isDirectory() ? 'dir' : 'file');
  const FS_OPS = {
    read: (p) => { const file = fsAllowed(p); if (fs.statSync(file).size > FS_LIMIT) throw new Error('файл больше 50 МБ'); return new Uint8Array(fs.readFileSync(file)); },
    write: (p, bytes, append) => {
      const file = fsAllowed(p), buf = Buffer.from(bytes || []);
      if (buf.length > FS_LIMIT) throw new Error('файл больше 50 МБ');
      if (append) fs.appendFileSync(file, buf); else fs.writeFileSync(file, buf);
    },
    readdir: (p) => fs.readdirSync(fsAllowed(p), { withFileTypes: true }).map((x) => ({ name: x.name, kind: kindOf(x) })),
    mkdir: (p, recursive) => { fs.mkdirSync(fsAllowed(p), { recursive: !!recursive }); },
    rm: (p, recursive, force) => {
      const file = fsAllowed(p);
      if (FS_ROOTS.some((x) => path.relative(x, file) === '')) throw new Error('EPERM: эту папку удалять нельзя');
      fs.rmSync(file, { recursive: !!recursive, force: !!force });
    },
    rename: (a, b) => { fs.renameSync(fsAllowed(a), fsAllowed(b)); },
    exists: (p) => fs.existsSync(fsAllowed(p)),
    stat: (p) => { const st = fs.statSync(fsAllowed(p)); return { kind: kindOf(st), size: st.size, mode: st.mode, atimeMs: st.atimeMs, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, birthtimeMs: st.birthtimeMs }; },
  };
  ipcMain.on('crystaldiscord:bd-fs', (e, op, args) => {
    try {
      if (!trusted(e)) throw new Error('untrusted sender');
      if (!Object.hasOwn(FS_OPS, op)) throw new Error('неизвестная операция');
      e.returnValue = { value: FS_OPS[op](...(Array.isArray(args) ? args : [])) };
    } catch (err) { e.returnValue = { error: String((err && err.message) || err), code: err && err.code }; }
  });
  ipcMain.on('crystaldiscord:bd-hash', (e, algorithm, bytes) => {
    try { e.returnValue = trusted(e) ? { value: new Uint8Array(require('crypto').createHash(String(algorithm)).update(Buffer.from(bytes || [])).digest()) } : { error: 'untrusted sender' }; }
    catch (err) { e.returnValue = { error: String((err && err.message) || err) }; }
  });
  const watchers = new Map();
  ipcMain.on('crystaldiscord:bd-watch', (e, id, target) => {
    if (!trusted(e) || watchers.size > 60) return;
    const key = e.sender.id + ':' + id;
    try {
      const w = fs.watch(fsAllowed(target), (event, name) => { try { if (!e.sender.isDestroyed()) e.sender.send('crystaldiscord:bd-watch-event', id, event, String(name || '')); } catch {} });
      w.on('error', () => { try { w.close(); } catch {} watchers.delete(key); });
      watchers.set(key, w);
    } catch (err) { log('fs.watch: ' + (err && err.message)); }
  });
  ipcMain.on('crystaldiscord:bd-unwatch', (e, id) => { const key = e.sender.id + ':' + id; const w = watchers.get(key); if (w) { try { w.close(); } catch {} watchers.delete(key); } });
  ipcMain.on('crystaldiscord:bd-reset', (e) => { for (const [key, w] of watchers) if (key.startsWith(e.sender.id + ':')) { try { w.close(); } catch {} watchers.delete(key); } });
  ipcMain.on('crystaldiscord:bd-paths', (e) => {
    for (const dir of FS_ROOTS) { try { fs.mkdirSync(dir, { recursive: true }); } catch {} }
    try { fs.mkdirSync(path.join(DATA, 'stable'), { recursive: true }); } catch {}
    e.returnValue = { dir: DIR };
  });
  ipcMain.handle('crystaldiscord:open-path', guard((_e, target) => { const file = fsAllowed(target); return shell.openPath(fs.statSync(file).isDirectory() ? file : path.dirname(file)); }));
  const PLUGIN_LIBS = {
    BDFDB: { file: '0BDFDB.plugin.js', url: 'https://raw.githubusercontent.com/mwittrien/BetterDiscordAddons/master/Library/0BDFDB.plugin.js' },
    ZeresPluginLibrary: { file: '0PluginLibrary.plugin.js', url: 'https://raw.githubusercontent.com/zerebos/BDPluginLibrary/master/release/0PluginLibrary.plugin.js' },
  };
  const CATALOG_URL = 'https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/main/mod/catalog.json';
  const CATALOG_FILE = path.join(DIR, 'catalog.json');
  const CATALOG_TTL = 10 * 60 * 1000;
  const CATALOG_HOSTS = new Set(['raw.githubusercontent.com', 'github.com']);
  const MAX_PLUGIN_SIZE = 10 * 1024 * 1024;
  let catalog = null, catalogAt = 0;
  const validEntry = (x) => {
    if (!x || !/^[0-9a-f]{64}$/.test(String(x.sha256))) return false;
    try { const u = new URL(x.url); return u.protocol === 'https:' && CATALOG_HOSTS.has(u.hostname); } catch { return false; }
  };
  const readCatalog = (text) => {
    const data = JSON.parse(text);
    const plugins = (Array.isArray(data.plugins) ? data.plugins : []).filter((x) => validEntry(x) && /^[\w-]{1,60}\.plugin\.js$/.test(String(x.file)) && !BUILTIN_PLUGINS.has(x.file));
    const libraries = Object.fromEntries(Object.entries(data.libraries || {}).filter(([name, x]) => Object.hasOwn(PLUGIN_LIBS, name) && validEntry(x)));
    if (!plugins.length) throw new Error('каталог пуст');
    return { updated: String(data.updated || ''), plugins, libraries };
  };
  async function loadCatalog(force) {
    if (catalog && !force && Date.now() - catalogAt < CATALOG_TTL) return catalog;
    try {
      const res = await net.fetch(CATALOG_URL + '?t=' + Date.now(), { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      catalog = readCatalog(text); catalogAt = Date.now();
      try { fs.writeFileSync(CATALOG_FILE, text); } catch {}
    } catch (e) {
      log('каталог плагинов: ' + (e && e.message));
      if (!catalog) { try { catalog = readCatalog(fs.readFileSync(CATALOG_FILE, 'utf8')); } catch { throw new Error('каталог не загрузился: ' + (e && e.message)); } }
    }
    return catalog;
  }
  async function downloadPinned(entry) {
    const res = await net.fetch(entry.url, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_PLUGIN_SIZE) throw new Error('файл слишком большой');
    if (require('crypto').createHash('sha256').update(buf).digest('hex') !== entry.sha256) throw new Error('файл не совпал с проверенной версией');
    return buf;
  }
  const savePinned = async (file, entry) => {
    const buf = await downloadPinned(entry);
    fs.mkdirSync(PLUG, { recursive: true });
    fs.writeFileSync(path.join(PLUG, file), buf);
    return { file };
  };
  ipcMain.handle('crystaldiscord:catalog-get', guard(async (_e, force) => {
    try { const data = await loadCatalog(!!force); return { ok: true, updated: data.updated, plugins: data.plugins }; }
    catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  }));
  ipcMain.handle('crystaldiscord:catalog-install', guard(async (_e, id) => {
    try {
      const entry = (await loadCatalog()).plugins.find((x) => x.id === id);
      if (!entry) return { error: 'плагина нет в каталоге' };
      return await savePinned(entry.file, entry);
    } catch (e) { return { error: String((e && e.message) || e) }; }
  }));
  ipcMain.handle('crystaldiscord:install-library', guard(async (_e, name) => {
    const lib = Object.hasOwn(PLUGIN_LIBS, String(name)) ? PLUGIN_LIBS[name] : null;
    if (!lib) return { error: 'неизвестная библиотека' };
    const pinned = await loadCatalog().then((data) => data.libraries[name], () => null);
    try {
      if (pinned) return await savePinned(lib.file, pinned);
      const res = await net.fetch(lib.url, { signal: AbortSignal.timeout(30000) });
      if (!res.ok) return { error: 'HTTP ' + res.status };
      const text = await res.text();
      if (!/@name\s+\S/.test(text) || text.length > MAX_PLUGIN_SIZE) return { error: 'файл не похож на библиотеку' };
      fs.mkdirSync(PLUG, { recursive: true });
      fs.writeFileSync(path.join(PLUG, lib.file), text);
      return { file: lib.file };
    } catch (e) { return { error: String((e && e.message) || e) }; }
  }));

  ipcMain.handle('crystaldiscord:open-plugins', guard(() => shell.openPath(PLUG)));

  // Установка плагинов пользователем. Сам код плагина исполняет уже существующий хост в preload;
  // здесь только кладём файл в папку plugins после простой проверки, что это похоже на плагин.
  const looksLikePlugin = (t) =>
    typeof t === 'string' && t.length > 0 && t.length <= 10 * 1024 * 1024 && !t.includes('\u0000') &&
    (/@name\s+\S/.test(t) || /module\.exports|BdApi|CrystalDiscord|definePlugin/.test(t));
  const pluginFileName = (name, source) => {
    let base = String(name || '').trim() || ((/@name\s+(.+)/.exec(source) || [])[1] || 'plugin').trim();
    base = base.replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'plugin';
    if (!/\.(js|ts|tsx)$/i.test(base)) base = base.replace(/\.plugin$/i, '') + '.plugin.js';
    return base;
  };
  const writePlugin = (base, txt) => { fs.mkdirSync(PLUG, { recursive: true }); fs.writeFileSync(path.join(PLUG, base), txt); };

  ipcMain.handle('crystaldiscord:install-plugin-file', guard(async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender) || null;
    const r = await dialog.showOpenDialog(win, {
      title: 'Выбери файл плагина (.js)',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Плагины Discord', extensions: ['js', 'plugin.js', 'ts', 'tsx'] }, { name: 'Все файлы', extensions: ['*'] }],
    });
    if (r.canceled || !r.filePaths.length) return { canceled: true };
    const installed = [];
    for (const src of r.filePaths) {
      const nm = path.basename(src);
      try {
        const txt = fs.readFileSync(src, 'utf8');
        if (!looksLikePlugin(txt)) { installed.push({ name: nm, error: 'Это не похоже на файл плагина' }); continue; }
        const base = pluginFileName(nm, txt);
        writePlugin(base, txt);
        installed.push({ file: base });
      } catch (err) { installed.push({ name: nm, error: (err && err.message) || 'ошибка чтения' }); }
    }
    return { installed };
  }));

  ipcMain.handle('crystaldiscord:install-plugin-text', guard((_e, name, source) => {
    source = String(source || '');
    if (!looksLikePlugin(source)) return { error: 'Это не похоже на файл плагина' };
    const base = pluginFileName(name, source);
    writePlugin(base, source);
    return { file: base };
  }));

  const bdPluginDirs = () => {
    const c = [];
    try { c.push(path.join(path.dirname(DIR), 'BetterDiscord', 'plugins')); } catch {}
    if (process.env.APPDATA) c.push(path.join(process.env.APPDATA, 'BetterDiscord', 'plugins'));
    return [...new Set(c)].filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
  };
  ipcMain.handle('crystaldiscord:list-bd-plugins', guard(() => {
    const out = [], seen = new Set(), dirs = bdPluginDirs();
    for (const d of dirs) {
      let files = [];
      try { files = fs.readdirSync(d).filter((f) => /\.plugin\.js$/i.test(f)); } catch { continue; }
      for (const f of files) {
        if (seen.has(f)) continue;
        seen.add(f);
        let txt = '';
        try { txt = fs.readFileSync(path.join(d, f), 'utf8'); } catch { continue; }
        const meta = (re) => ((re.exec(txt) || [])[1] || '').trim();
        out.push({ file: f, name: meta(/@name\s+(.+)/) || f.replace(/\.plugin\.js$/i, ''), version: meta(/@version\s+([\w.]+)/), description: meta(/@description\s+(.+)/).slice(0, 200), installed: fs.existsSync(path.join(PLUG, f)) });
      }
    }
    return { dirs, plugins: out };
  }));
  ipcMain.handle('crystaldiscord:import-bd-plugins', guard((_e, files) => {
    const want = Array.isArray(files) ? files.map((f) => path.basename(String(f))) : [];
    const dirs = bdPluginDirs(), installed = [];
    for (const f of want) {
      let handled = false;
      for (const d of dirs) {
        const src = path.join(d, f);
        if (!fs.existsSync(src)) continue;
        try {
          const txt = fs.readFileSync(src, 'utf8');
          if (!looksLikePlugin(txt)) installed.push({ name: f, error: 'Это не похоже на файл плагина' });
          else { const base = pluginFileName(f, txt); writePlugin(base, txt); installed.push({ file: base }); }
        } catch (err) { installed.push({ name: f, error: (err && err.message) || 'ошибка чтения' }); }
        handled = true;
        break;
      }
      if (!handled) installed.push({ name: f, error: 'файл не найден' });
    }
    return { installed };
  }));

  ipcMain.handle('crystaldiscord:delete-plugin', guard((_e, file) => {
    const base = path.basename(String(file || ''));
    if (!base || !/\.(js|ts|tsx)$/i.test(base)) return false;
    try { fs.unlinkSync(path.join(PLUG, base)); } catch { return false; }
    try {
      const mark = path.join(PLUG, '.builtin.json');
      let done = JSON.parse(fs.readFileSync(mark, 'utf8'));
      if (Array.isArray(done) && done.includes(base)) fs.writeFileSync(mark, JSON.stringify(done));
    } catch {}
    return true;
  }));

  // ---------- Шрифты ----------
  // Встроенные шрифты (лицензия SIL OFL) лежат в репозитории мода и скачиваются один раз в fonts/.builtin.
  // Свои шрифты человек кладёт в папку fonts (TTF, OTF, WOFF, WOFF2).
  const FONTS = path.join(DIR, 'fonts');
  const FONTS_BUILTIN = path.join(FONTS, '.builtin');
  const FONT_BASE = 'https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/main/mod/fonts/';
  const FONT_FILES = new Set(['PixelifySans.ttf', 'Forum.ttf', 'PressStart2P.ttf', 'RussoOne.ttf', 'RubikGlitch.ttf', 'Comfortaa.ttf']);
  const FONT_EXT = /\.(ttf|otf|woff2?)$/i;
  const FONT_MAX = 15 * 1024 * 1024;
  ipcMain.handle('crystaldiscord:font-list', guard(() => {
    try { fs.mkdirSync(FONTS, { recursive: true }); } catch {}
    try {
      return fs.readdirSync(FONTS, { withFileTypes: true })
        .filter((d) => d.isFile() && FONT_EXT.test(d.name) && fs.statSync(path.join(FONTS, d.name)).size <= FONT_MAX)
        .map((d) => d.name).sort();
    } catch { return []; }
  }));
  ipcMain.handle('crystaldiscord:font-get', guard(async (_e, name, builtin) => {
    name = path.basename(String(name || ''));
    try {
      if (builtin) {
        if (!FONT_FILES.has(name)) return null;
        const fp = path.join(FONTS_BUILTIN, name);
        if (!fs.existsSync(fp)) {
          const res = await net.fetch(FONT_BASE + name, { signal: AbortSignal.timeout(30000) });
          if (!res.ok) return null;
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 1000 || buf.length > FONT_MAX) return null;
          fs.mkdirSync(FONTS_BUILTIN, { recursive: true });
          fs.writeFileSync(fp, buf);
        }
        return new Uint8Array(fs.readFileSync(fp));
      }
      if (!FONT_EXT.test(name)) return null;
      const fp = path.join(FONTS, name);
      if (!fs.existsSync(fp) || fs.statSync(fp).size > FONT_MAX) return null;
      return new Uint8Array(fs.readFileSync(fp));
    } catch { return null; }
  }));
  // ---------- Свои звуки набора ----------
  // Человек кладёт свои звуки (MP3, WAV, OGG, M4A, WEBM, FLAC до 3 МБ) в папку sounds — они появляются в списке звуков.
  const SOUNDS = path.join(DIR, 'sounds');
  const SND_EXT = /\.(mp3|wav|ogg|m4a|webm|flac)$/i;
  const SND_MAX = 3 * 1024 * 1024;
  ipcMain.handle('crystaldiscord:sound-list', guard(() => {
    try { fs.mkdirSync(SOUNDS, { recursive: true }); } catch {}
    try {
      return fs.readdirSync(SOUNDS, { withFileTypes: true })
        .filter((d) => d.isFile() && SND_EXT.test(d.name) && fs.statSync(path.join(SOUNDS, d.name)).size <= SND_MAX)
        .map((d) => d.name).sort();
    } catch { return []; }
  }));
  ipcMain.handle('crystaldiscord:sound-get', guard((_e, name) => {
    name = path.basename(String(name || ''));
    if (!SND_EXT.test(name)) return null;
    const fp = path.join(SOUNDS, name);
    try { if (!fs.existsSync(fp) || fs.statSync(fp).size > SND_MAX) return null; return new Uint8Array(fs.readFileSync(fp)); } catch { return null; }
  }));
  // Добавить звук: выбрать файлы на компьютере — копируем в папку sounds
  ipcMain.handle('crystaldiscord:sound-import', guard(async (e) => {
    const r = await dialog.showOpenDialog(winOf(e), { title: 'Добавить звук набора', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Звук', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'webm', 'flac'] }] });
    if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
    fs.mkdirSync(SOUNDS, { recursive: true });
    const files = [], skipped = [];
    for (const fp of r.filePaths.slice(0, 30)) {
      const name = path.basename(fp).replace(/[\\/:*?"<>|]/g, '_');
      try {
        if (!SND_EXT.test(name) || fs.statSync(fp).size > SND_MAX) { skipped.push(name); continue; }
        fs.copyFileSync(fp, path.join(SOUNDS, name)); files.push(name);
      } catch { skipped.push(name); }
    }
    return { ok: files.length > 0, files, skipped };
  }));
  ipcMain.handle('crystaldiscord:sound-delete', guard((_e, name) => {
    name = path.basename(String(name || ''));
    if (!SND_EXT.test(name)) return false;
    const trash = path.join(SOUNDS, '.deleted'); fs.mkdirSync(trash, { recursive: true });
    try { fs.renameSync(path.join(SOUNDS, name), path.join(trash, Date.now() + '-' + name)); return true; } catch { return false; }
  }));
  ipcMain.handle('crystaldiscord:open-sounds', guard(() => { fs.mkdirSync(SOUNDS, { recursive: true }); return shell.openPath(SOUNDS); }));
  ipcMain.handle('crystaldiscord:open-fonts', guard(() => { fs.mkdirSync(FONTS, { recursive: true }); return shell.openPath(FONTS); }));

  ipcMain.handle('crystaldiscord:clear-cache', guard(async () => {
    await session.defaultSession.clearCache();
    try { await session.defaultSession.clearCodeCaches({}); } catch {}
    return true;
  }));

  const THEMES = path.join(DIR, 'themes');
  const BACKUPS = path.join(DIR, 'backups');
  const readCfg = () => { try { return JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch { return {}; } };
  const validCfg = (c) => c && typeof c === 'object' && !Array.isArray(c);
  const winOf = (e) => BrowserWindow.fromWebContents(e.sender) || undefined;

  ipcMain.handle('crystaldiscord:get-themes', guard(() => {
    try {
      return fs.readdirSync(THEMES).filter((f) => f.endsWith('.css'))
        .map((file) => ({ file, source: fs.readFileSync(path.join(THEMES, file), 'utf8') }));
    } catch { return []; }
  }));
  // ---------- Каталог тем: установка с GitHub в один клик ----------
  // Скачиваем только с GitHub. Вложенные @import той же темы вшиваем в файл, потому что Discord не даёт странице их загрузить.
  const THEME_HOSTS = /^(raw\.githubusercontent\.com|[a-z0-9-]+\.github\.io)$/i;
  const okThemeUrl = (s) => { try { const u = new URL(String(s)); return u.protocol === 'https:' && THEME_HOSTS.test(u.hostname) ? u : null; } catch { return null; } };
  async function fetchText(u, max) {
    const res = await net.fetch(u.href, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const t = await res.text();
    if (t.length > max) throw new Error('файл слишком большой');
    return t;
  }
  // @import url('…') или @import '…'; кавычки могут содержать «;» (так у ссылок Google Fonts), поэтому режем по кавычкам, а не по «;»
  const IMPORT_RE = /@import\s+(?:url\(\s*(['"]?)([^'")]*)\1\s*\)|(['"])([^'"]*)\3)[^;'"]*;?/;
  async function inlineCss(u, depth, seen) {
    if (depth > 3 || seen.has(u.href)) return '';
    seen.add(u.href);
    let css = await fetchText(u, 1500000);
    const re = new RegExp(IMPORT_RE.source, 'g');
    const parts = []; let m, last = 0;
    while ((m = re.exec(css))) {
      parts.push(css.slice(last, m.index));
      const sub = okThemeUrl(m[2] || m[4]);
      parts.push(sub ? '/* ' + sub.href + ' */\n' + (await inlineCss(sub, depth + 1, seen)) + '\n' : m[0]); // шрифты Google оставляем как есть
      last = re.lastIndex;
    }
    parts.push(css.slice(last));
    return parts.join('');
  }
  // Установка темы из каталога: скачиваем сам файл темы, а всё, что он подгружает (@import, картинки),
  // вшивает сборщик своих тем (theme-build ниже) — так тема работает целиком.
  ipcMain.handle('crystaldiscord:install-theme', guard(async (_e, p) => {
    p = p && typeof p === 'object' ? p : {};
    const u = okThemeUrl(p.url);
    const file = String(p.file || '');
    if (!u || !/^[a-z0-9._-]{1,60}\.css$/i.test(file)) return { ok: false, error: 'неверная тема' };
    try {
      const css = await fetchText(u, 1500000);
      const head = '/**\n * @name ' + String(p.name || file).replace(/[\r\n*]/g, '').slice(0, 60) + '\n * @description Из каталога CrystalDiscord\n * @crystalsource ' + u.href + '\n * @crystal 3\n */\n';
      fs.mkdirSync(THEMES, { recursive: true });
      fs.writeFileSync(path.join(THEMES, file), head + css);
      dropBuild(file);
      log('тема установлена:', file, Math.round((head + css).length / 1024) + ' КБ');
      return { ok: true, file };
    } catch (err) { log('тема не установлена:', file, err && err.message); return { ok: false, error: String((err && err.message) || err).slice(0, 200) }; }
  }));
  // Превью тем: скачиваем один раз и храним на диске, странице отдаём как картинку
  const PREV = path.join(DIR, 'theme-previews');
  ipcMain.handle('crystaldiscord:theme-preview', guard(async (_e, url) => {
    const u = okThemeUrl(url);
    const u2 = u || (() => { try { const x = new URL(String(url)); return x.protocol === 'https:' && /^i\.imgur\.com$/i.test(x.hostname) ? x : null; } catch { return null; } })();
    if (!u2 || !/\.(jpe?g|png|webp|gif)$/i.test(u2.pathname)) return { ok: false };
    const mime = /\.png$/i.test(u2.pathname) ? 'image/png' : /\.gif$/i.test(u2.pathname) ? 'image/gif' : /\.webp$/i.test(u2.pathname) ? 'image/webp' : 'image/jpeg';
    const fp = path.join(PREV, require('crypto').createHash('sha1').update(u2.href).digest('hex') + path.extname(u2.pathname));
    try {
      let buf;
      if (fs.existsSync(fp)) buf = fs.readFileSync(fp);
      else {
        const res = await net.fetch(u2.href, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) return { ok: false };
        buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 8 * 1024 * 1024) return { ok: false };
        fs.mkdirSync(PREV, { recursive: true }); fs.writeFileSync(fp, buf);
      }
      return { ok: true, data: (buf.length > 400000 && mime !== 'image/gif' && thumb(buf)) || 'data:' + mime + ';base64,' + buf.toString('base64') };
    } catch { return { ok: false }; }
  }));
  // ---------- Свои темы ----------
  // Discord не даёт странице грузить чужие файлы (@import и картинки с других сайтов), поэтому почти все темы
  // BetterDiscord «не работают». Собираем тему здесь: вшиваем @import и картинки прямо в CSS и храним сборку в themes/.built.
  const BUILT = path.join(THEMES, '.built');
  const IMG_EXT = /\.(png|jpe?g|webp|gif)$/i;
  const okHttps = (s, base) => { try { const u = new URL(String(s).trim(), base); return u.protocol === 'https:' && u.hostname !== 'local.theme' ? u : null; } catch { return null; } };
  const okThemeFile = (f) => /^[^\\/:*?"<>|]{1,120}\.css$/i.test(f) && !f.startsWith('.');
  const sniffImg = (b) => { try { return sniff(b); } catch { return ''; } };
  async function fetchBuf(u, max) {
    const res = await net.fetch(u.href, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > max) throw new Error('слишком большой файл');
    return buf;
  }
  const URL_RE = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^'")\s][^)]*?))\s*\)/g;
  const FONT_FACE_RE = /@font-face\s*\{[^}]*\}/g;
  const INLINE_LIMIT = 8 * 1024;
  const ASSETS_LIMIT = 80 * 1024 * 1024;
  const ASSET_LIMIT = 25 * 1024 * 1024;
  const MIN_BACKGROUND = 900;
  const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
  const httpsOf = (value, base) => okHttps(String(value).replace(/^http:\/\//i, 'https://').replace(/^\/\//, 'https://'), base);
  const typeOf = (buf, name) => sniffImg(buf)
    || (/\.svg([?#]|$)/i.test(name) || /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)?<svg/i.test(buf.subarray(0, 400).toString('utf8')) ? 'image/svg+xml' : '')
    || ({ wOF2: 'font/woff2', wOFF: 'font/woff', OTTO: 'font/otf' })[buf.subarray(0, 4).toString('latin1')]
    || (buf.length > 4 && buf.readUInt32BE(0) === 0x00010000 ? 'font/ttf' : '')
    || (/^ftypavi[fs]/.test(buf.subarray(4, 12).toString('latin1')) ? 'image/avif' : '');
  const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

  class ThemeBuilder {
    constructor(file) {
      this.local = path.join(THEMES, file.replace(/(\.theme)?\.css$/i, '') + '.files');
      this.imports = 0; this.bytes = 0; this.errors = []; this.assets = []; this.known = new Map(); this.seen = new Set();
    }
    localFile(raw) {
      let name;
      try { name = decodeURIComponent(String(raw).split(/[?#]/)[0]).replace(/\\/g, '/').replace(/^file:\/+/i, ''); } catch { return null; }
      const inside = path.resolve(this.local, name);
      for (const target of [inside.startsWith(this.local + path.sep) ? inside : '', path.join(this.local, path.basename(name)), path.join(THEMES, path.basename(name))]) {
        try { if (target && fs.statSync(target).isFile()) return target; } catch {}
      }
      return null;
    }
    async text(raw, base) {
      const url = httpsOf(raw, base);
      if (url) return { text: (await fetchBuf(url, 5 * 1024 * 1024)).toString('utf8'), base: url };
      const file = this.localFile(raw);
      if (!file) throw new Error('файл не найден: ' + raw);
      return { text: fs.readFileSync(file, 'utf8'), base };
    }
    async inline(source, base, depth = 0) {
      const css = withoutComments(source.replace(/^\uFEFF/, ''));
      const parts = []; let last = 0;
      for (const match of css.matchAll(new RegExp(IMPORT_RE.source, 'g'))) {
        parts.push(css.slice(last, match.index));
        last = match.index + match[0].length;
        const raw = (match[2] || match[4] || '').trim();
        const url = httpsOf(raw, base);
        const key = url ? url.href : raw;
        if (!raw || depth > 4 || this.seen.has(key)) continue;
        this.seen.add(key);
        try {
          if (url && url.hostname === 'fonts.googleapis.com') {
            const res = await net.fetch(url.href, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': CHROME_UA } });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            parts.push(await res.text());
          } else {
            const next = await this.text(raw, base);
            parts.push('\n' + await this.inline(next.text, next.base, depth + 1) + '\n');
          }
          this.imports++;
        } catch (e) { this.errors.push(key + ': ' + e.message); }
      }
      parts.push(css.slice(last));
      return depth ? this.absolute(parts.join(''), base) : parts.join('');
    }
    absolute(css, base) {
      return css.replace(URL_RE, (all, a, b, c) => {
        const raw = (a ?? b ?? c ?? '').trim();
        if (!raw || /^(data:|blob:|#|https?:|\/\/)/i.test(raw)) return all;
        const url = httpsOf(raw, base);
        return url ? 'url("' + url.href + '")' : all;
      });
    }
    async load(raw, base) {
      if (/^data:/i.test(raw)) {
        const match = /^data:([^;,]*)((?:;[^;,]*)*),([\s\S]*)$/i.exec(raw);
        if (!match) return null;
        const buf = /;base64/i.test(match[2]) ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8');
        return { buf, mime: match[1] || typeOf(buf, '') };
      }
      const url = httpsOf(raw, base);
      const file = url ? null : this.localFile(raw);
      if (!url && !file) throw new Error('файл не найден');
      const buf = url ? await fetchBuf(url, ASSET_LIMIT) : fs.readFileSync(file);
      return { buf, mime: typeOf(buf, url ? url.pathname : file) };
    }
    async asset(raw, base) {
      if (this.known.has(raw)) return this.known.get(raw);
      let result = null;
      if (!/^(#|blob:)/i.test(raw) && !(/^data:/i.test(raw) && raw.length < INLINE_LIMIT) && !/^https:\/\/fonts\.gstatic\.com\//i.test(raw) && this.bytes < ASSETS_LIMIT) {
        try {
          const loaded = await this.load(raw, base);
          if (!loaded || !loaded.mime) throw new Error('это не картинка и не шрифт');
          if (loaded.mime.startsWith('image/') && loaded.buf.length < INLINE_LIMIT) result = 'data:' + loaded.mime + ';base64,' + loaded.buf.toString('base64');
          else {
            this.bytes += loaded.buf.length;
            this.assets.push({ mime: loaded.mime, data: loaded.buf });
            result = 'crystal-asset:' + (this.assets.length - 1);
          }
        } catch (e) { this.errors.push(raw.slice(0, 160) + ': ' + (e && e.message)); }
      }
      this.known.set(raw, result);
      return result;
    }
    async embed(css, base) {
      const raws = new Set();
      for (const match of css.matchAll(URL_RE)) { const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim(); if (raw) raws.add(raw); }
      const queue = [...raws];
      await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await this.asset(queue.shift(), base); }));
      return css.replace(URL_RE, (all, a, b, c) => { const found = this.known.get((a ?? b ?? c ?? '').trim()); return found ? 'url("' + found + '")' : all; });
    }
    takeFonts(css) {
      const fonts = [];
      const rest = css.replace(FONT_FACE_RE, (rule) => {
        const index = (/crystal-asset:(\d+)/.exec(rule) || [])[1];
        if (index === undefined) return rule;
        const value = (name) => ((new RegExp('(?:^|[;{\\s])' + name + '\\s*:\\s*([^;}]+)', 'i').exec(rule) || [])[1] || '').trim();
        fonts.push({ asset: Number(index), family: value('font-family').replace(/^["']|["']$/g, ''), weight: value('font-weight'), style: value('font-style'), unicodeRange: value('unicode-range') });
        return '';
      });
      return { css: rest, fonts };
    }
    background(css) {
      const { nativeImage } = require('electron');
      const uses = [...css.matchAll(/([\w-]+)\s*:\s*[^;{}]*?crystal-asset:(\d+)/g)];
      const last = new Map(uses.map((match) => [match[1], match]));
      let best = { index: -1, score: 0 };
      for (const match of uses) {
        if (match[1].startsWith('--') && last.get(match[1]) !== match) continue;
        if (/popout|modal|home|button|avatar|icon|logo|cursor|mask|thumb/i.test(match[1])) continue;
        const index = Number(match[2]);
        const { mime, data } = this.assets[index];
        if (!mime.startsWith('image/') || mime === 'image/svg+xml') continue;
        const size = mime === 'image/gif' ? { width: data.readUInt16LE(6), height: data.readUInt16LE(8) } : nativeImage.createFromBuffer(data).getSize();
        const known = size.width > 0 ? size : { width: data.length > 300000 ? MIN_BACKGROUND : 0, height: 600 };
        if (known.width < MIN_BACKGROUND && !(mime === 'image/gif' && known.width >= 400)) continue;
        const score = known.width * known.height * (/background|wallpaper|backdrop|\bbg\b|-bg|image/i.test(match[1]) ? 4 : 1);
        if (score > best.score) best = { index, score };
      }
      return best.index;
    }
  }

  function thumb(buf) {
    try {
      const { nativeImage } = require('electron');
      let img = nativeImage.createFromBuffer(buf);
      if (img.isEmpty()) return '';
      const sz = img.getSize();
      if (sz.width > 640) img = img.resize({ width: 640, quality: 'good' });
      return 'data:image/jpeg;base64,' + img.toJPEG(82).toString('base64');
    } catch { return ''; }
  }
  // Картинка-превью: файл рядом с темой с тем же именем (тема.png / тема.jpg), иначе первая картинка из темы
  function ownPreview(file) {
    const stem = file.replace(/(\.theme)?\.css$/i, '');
    for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'gif']) {
      for (const nm of [stem + '.' + ext, file.replace(/\.css$/i, '') + '.' + ext]) {
        const fp = path.join(THEMES, nm);
        try { if (fs.existsSync(fp) && fs.statSync(fp).size < 15 * 1024 * 1024) return thumb(fs.readFileSync(fp)); } catch {}
      }
    }
    return null;
  }
  const BUILD_VERSION = 5;
  const BUILD_TTL = 3 * 24 * 3600 * 1000;
  const buildDir = (file) => path.join(BUILT, file + '.d');
  setTimeout(() => {
    let names = [];
    try { names = fs.readdirSync(BUILT); } catch {}
    for (const name of names) {
      if (name.endsWith('.d') && fs.existsSync(path.join(THEMES, name.slice(0, -2)))) continue;
      try { fs.rmSync(path.join(BUILT, name), { recursive: true, force: true }); } catch {}
    }
  }, 30000);
  const dropBuild = (file) => { for (const name of [file, file + '.json', file + '.d']) { try { fs.rmSync(path.join(BUILT, name), { recursive: true, force: true }); } catch {} } };
  function readBuild(file, mtime, light) {
    const dir = buildDir(file);
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
      if (meta.v !== BUILD_VERSION || meta.mtime !== mtime) return null;
      const stale = meta.remote && Date.now() - meta.at > BUILD_TTL;
      if (light) return { meta, stale };
      return { meta, stale, css: fs.readFileSync(path.join(dir, 'theme.css'), 'utf8'), assets: meta.assets.map((mime, i) => ({ mime, data: fs.readFileSync(path.join(dir, i + '.bin')) })) };
    } catch { return null; }
  }
  async function makeBuild(file, mtime) {
    const source = fs.readFileSync(path.join(THEMES, file), 'utf8').replace(/^﻿/, '');
    const builder = new ThemeBuilder(file);
    const base = okHttps((/@crystalsource\s+(\S+)/.exec(source) || [])[1] || '') || new URL('https://local.theme/');
    const embedded = await builder.embed(await builder.inline(source, base), base);
    const { css, fonts } = builder.takeFonts(embedded);
    const background = builder.background(css);
    const first = builder.assets[background] || builder.assets.find((x) => x.mime.startsWith('image/') && x.mime !== 'image/svg+xml');
    const images = builder.assets.filter((x) => x.mime.startsWith('image/')).length;
    const info = { imports: builder.imports, images, fonts: fonts.length, kb: Math.round((css.length + builder.bytes) / 1024), errors: builder.errors.slice(0, 5), ok: builder.imports + images };
    const meta = { v: BUILD_VERSION, mtime, at: Date.now(), remote: builder.imports > 0, preview: first ? thumb(first.data) : '', info, fonts, background, assets: builder.assets.map((x) => x.mime) };
    const dir = buildDir(file);
    dropBuild(file);
    fs.mkdirSync(dir, { recursive: true });
    builder.assets.forEach((x, i) => fs.writeFileSync(path.join(dir, i + '.bin'), x.data));
    fs.writeFileSync(path.join(dir, 'theme.css'), css);
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta));
    log('тема собрана:', file, info.kb + ' КБ, импортов ' + info.imports + ', картинок ' + images + ', шрифтов ' + fonts.length + (info.errors.length ? ', ошибок ' + builder.errors.length + ': ' + builder.errors[0] : ''));
    return { meta, css, assets: builder.assets };
  }
  ipcMain.handle('crystaldiscord:theme-build', guard(async (_e, file, force, light) => {
    file = path.basename(String(file || ''));
    if (!okThemeFile(file)) return { ok: false, error: 'неверное имя файла' };
    try {
      const { mtimeMs } = fs.statSync(path.join(THEMES, file));
      const saved = force ? null : readBuild(file, mtimeMs, !!light);
      if (light && !saved) return { ok: true, pending: true, preview: ownPreview(file) || '' };
      if (saved && saved.stale && !light) makeBuild(file, mtimeMs).catch((e) => log('тема не обновлена:', file, e && e.message));
      const { meta, css, assets } = saved || await makeBuild(file, mtimeMs);
      return { ok: true, css, assets, fonts: meta.fonts, background: meta.background, info: meta.info, preview: ownPreview(file) || meta.preview || '' };
    } catch (err) { log('тема не собрана:', file, err && err.message); return { ok: false, error: String((err && err.message) || err).slice(0, 200) }; }
  }));
  const LOCAL_EXT = /\.(css|png|jpe?g|webp|gif|avif|svg|woff2?|ttf|otf)$/i;
  function copyThemeFiles(source, name) {
    const from = path.dirname(source), to = path.join(THEMES, name.replace(/(\.theme)?\.css$/i, '') + '.files');
    const queue = [source], done = new Set();
    while (queue.length && done.size < 60) {
      const css = fs.readFileSync(queue.shift(), 'utf8');
      const links = [...css.matchAll(URL_RE)].map((m) => m[1] ?? m[2] ?? m[3] ?? '').concat([...css.matchAll(new RegExp(IMPORT_RE.source, 'g'))].map((m) => m[2] || m[4] || ''));
      for (const link of links) {
        if (!link || /^(data:|blob:|#|[a-z][\w+.-]*:\/\/|\/\/)/i.test(link.trim())) continue;
        let relative;
        try { relative = decodeURIComponent(link.trim().split(/[?#]/)[0]).replace(/\\/g, '/'); } catch { continue; }
        const file = path.resolve(from, relative);
        if (done.has(file) || !LOCAL_EXT.test(file) || !file.startsWith(from + path.sep)) continue;
        done.add(file);
        try {
          if (!fs.statSync(file).isFile() || fs.statSync(file).size > ASSET_LIMIT) continue;
          const target = path.join(to, path.relative(from, file));
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.copyFileSync(file, target);
          if (/\.css$/i.test(file)) queue.push(file);
        } catch {}
      }
    }
  }
  // Загрузить тему: выбрать .css на компьютере (и по желанию картинку-превью) — копируем в папку тем
  ipcMain.handle('crystaldiscord:theme-import', guard(async (e) => {
    const r = await dialog.showOpenDialog(winOf(e), { title: 'Загрузить тему CrystalDiscord', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Тема CSS', extensions: ['css'] }] });
    if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
    fs.mkdirSync(THEMES, { recursive: true });
    const files = [];
    for (const fp of r.filePaths.slice(0, 20)) {
      let name = path.basename(fp).replace(/[\\/:*?"<>|]/g, '_');
      if (!okThemeFile(name)) continue;
      try { if (fs.statSync(fp).size > ASSETS_LIMIT) continue; fs.copyFileSync(fp, path.join(THEMES, name)); dropBuild(name); files.push(name); } catch { continue; }
      try { copyThemeFiles(fp, name); } catch (err) { log('файлы темы не скопированы:', name, err && err.message); }
      // картинка с тем же именем рядом с темой — тоже берём как превью
      const stem = fp.replace(/(\.theme)?\.css$/i, '');
      for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'gif']) { try { if (fs.existsSync(stem + '.' + ext)) { fs.copyFileSync(stem + '.' + ext, path.join(THEMES, name.replace(/(\.theme)?\.css$/i, '') + '.' + ext)); break; } } catch {} }
    }
    return { ok: files.length > 0, files };
  }));
  ipcMain.handle('crystaldiscord:theme-set-preview', guard(async (e, file) => {
    file = path.basename(String(file || ''));
    if (!okThemeFile(file)) return { ok: false };
    const r = await dialog.showOpenDialog(winOf(e), { title: 'Картинка для темы', properties: ['openFile'], filters: [{ name: 'Картинка', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
    if (r.canceled || !r.filePaths.length) return { ok: false, canceled: true };
    const stem = file.replace(/(\.theme)?\.css$/i, '');
    for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'gif']) { try { fs.unlinkSync(path.join(THEMES, stem + '.' + ext)); } catch {} }
    const ext = path.extname(r.filePaths[0]).toLowerCase();
    fs.copyFileSync(r.filePaths[0], path.join(THEMES, stem + ext));
    return { ok: true, preview: ownPreview(file) || '' };
  }));
  ipcMain.handle('crystaldiscord:theme-delete', guard((_e, file) => {
    file = path.basename(String(file || ''));
    if (!okThemeFile(file)) return false;
    const trash = path.join(THEMES, '.deleted'); fs.mkdirSync(trash, { recursive: true });
    try { fs.renameSync(path.join(THEMES, file), path.join(trash, Date.now() + '-' + file)); } catch { return false; }
    dropBuild(file);
    try { fs.renameSync(path.join(THEMES, file.replace(/(\.theme)?\.css$/i, '') + '.files'), path.join(trash, Date.now() + '-' + file + '.files')); } catch {}
    return true;
  }));
  ipcMain.handle('crystaldiscord:open-themes', guard(() => { fs.mkdirSync(THEMES, { recursive: true }); return shell.openPath(THEMES); }));
  // Сеть для плагинов BetterDiscord: CSP Discord запрещает странице запросы к чужим сайтам (GitHub и т.п.),
  // а в BetterDiscord такие запросы работают. Только https, без cookies Discord, до 20 МБ, 20 секунд.
  ipcMain.handle('crystaldiscord:net-fetch', guard(async (_e, url, opts) => {
    const u = new URL(String(url || ''));
    if (u.protocol !== 'https:') throw new Error('только https');
    if (/(^|\.)(discord\.com|discordapp\.com|discord\.gg)$/i.test(u.hostname)) throw new Error('запросы к Discord: обычным fetch');
    const o = opts && typeof opts === 'object' ? opts : {};
    const method = String(o.method || 'GET').toUpperCase();
    if (!['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'].includes(method)) throw new Error('метод не поддерживается');
    const payload = ['GET', 'HEAD'].includes(method) ? undefined : typeof o.body === 'string' ? o.body : o.body instanceof Uint8Array ? Buffer.from(o.body) : undefined;
    const headers = {};
    if (o.headers && typeof o.headers === 'object') for (const [k, v] of Object.entries(o.headers)) if (!/^(cookie|authorization)$/i.test(k)) headers[k] = String(v);
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), Math.min(120000, Math.max(1000, Number(o.timeout) || 20000)));
    try {
      const r = await net.fetch(u.href, { method, headers, body: payload, signal: ctl.signal, credentials: 'omit' });
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 20 * 1024 * 1024) throw new Error('ответ больше 20 МБ');
      const h = {}; r.headers.forEach((v, k) => { h[k] = v; });
      return { status: r.status, statusText: r.statusText, url: r.url, headers: h, body: new Uint8Array(buf) };
    } finally { clearTimeout(tm); }
  }));
  ipcMain.handle('crystaldiscord:open-data', guard(() => shell.openPath(DIR)));
  ipcMain.handle('crystaldiscord:open-external', guard((_e, url) => {
    let u; try { u = new URL(String(url)); } catch { return false; }
    if (u.protocol !== 'https:') return false;
    shell.openExternal(u.href); return true;
  }));

  ipcMain.handle('crystaldiscord:read-log', guard(() => {
    try { return fs.readFileSync(path.join(DIR, 'loader.log'), 'utf8').split('\n').filter(Boolean).slice(-40).join('\n'); } catch { return ''; }
  }));

  // ---------- Синхронизация косметики с друзьями (плагин RealCosmetics) ----------
  // Разрешены только https:// и http:// на этом же ПК (localhost) — для проверки сервера у себя.
  const cosUrl = (base, p) => {
    let u; try { u = new URL(String(base || '')); } catch { return null; }
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
    if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local))) return null;
    u.pathname = u.pathname.replace(/\/+$/, '') + p; u.search = ''; u.hash = '';
    return u.href;
  };
  ipcMain.handle('crystaldiscord:cos-sync', guard(async (_e, op, p) => {
    p = p && typeof p === 'object' ? p : {};
    const headers = { 'content-type': 'application/json' };
    if (p.key) headers['x-group-key'] = String(p.key).slice(0, 200);
    try {
      if (op === 'get') {
        const url = cosUrl(p.server, '/profiles');
        if (!url) return { ok: false, error: 'Нужен адрес https://' };
        const res = await net.fetch(url, { headers, signal: AbortSignal.timeout(70000) }); // бесплатный сервер может просыпаться до минуты
        const text = await res.text();
        if (!res.ok) return { ok: false, error: 'Сервер ответил ' + res.status };
        if (text.length > 2000000) return { ok: false, error: 'Слишком большой ответ' };
        return { ok: true, data: JSON.parse(text) };
      }
      if (op === 'put') {
        const url = cosUrl(p.server, '/profile');
        if (!url) return { ok: false, error: 'Нужен адрес https://' };
        const body = JSON.stringify({ userId: String(p.userId || ''), secret: String(p.secret || ''), data: p.data == null ? null : p.data });
        if (body.length > 20000) return { ok: false, error: 'Слишком много данных' };
        const res = await net.fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(70000) });
        if (!res.ok) return { ok: false, error: 'Сервер ответил ' + res.status + ' ' + (await res.text()).slice(0, 200) };
        return { ok: true };
      }
      return { ok: false, error: 'bad op' };
    } catch (err) { return { ok: false, error: String((err && err.message) || err).slice(0, 200) }; }
  }));

  // ---------- Свои аватары и баннеры ----------
  // Discord не даёт странице грузить картинки с чужих сайтов, поэтому качаем их здесь, храним на диске и отдаём как data: URI.
  // Качаем только с известных хостингов картинок. Свои файлы загружаем на catbox.moe (бесплатный хостинг без регистрации).
  const MEDIA = path.join(DIR, 'media');
  const MEDIA_HOSTS = /^(files\.catbox\.moe|i\.imgur\.com|cdn\.discordapp\.com|media\.discordapp\.net)$/;
  const MEDIA_MAX = 12 * 1024 * 1024;
  const sniff = (b) => {
    if (b.length > 12 && b.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
    if (b.length > 12 && b[0] === 0x89 && b.toString('ascii', 1, 4) === 'PNG') return 'image/png';
    if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    return '';
  };
  const mediaFile = (href) => path.join(MEDIA, require('crypto').createHash('sha1').update(href).digest('hex'));
  ipcMain.handle('crystaldiscord:media-get', guard(async (_e, url) => {
    let u; try { u = new URL(String(url)); } catch { return { ok: false }; }
    if (u.protocol !== 'https:' || !MEDIA_HOSTS.test(u.hostname)) return { ok: false };
    const fp = mediaFile(u.href);
    try {
      let buf;
      if (fs.existsSync(fp)) buf = fs.readFileSync(fp);
      else {
        const res = await net.fetch(u.href, { signal: AbortSignal.timeout(30000) });
        if (!res.ok) return { ok: false };
        buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > MEDIA_MAX || !sniff(buf)) return { ok: false };
        fs.mkdirSync(MEDIA, { recursive: true }); fs.writeFileSync(fp, buf);
      }
      const mime = sniff(buf);
      return mime ? { ok: true, data: 'data:' + mime + ';base64,' + buf.toString('base64') } : { ok: false };
    } catch { return { ok: false }; }
  }));
  ipcMain.handle('crystaldiscord:media-upload', guard(async (_e, bytes, kind) => {
    try {
      const buf = Buffer.from(bytes instanceof Uint8Array ? bytes : []);
      const mime = sniff(buf);
      if (!mime) return { ok: false, error: 'это не картинка (нужен PNG, JPG, WEBP или GIF)' };
      if (buf.length > (kind === 'a' ? 8 : 10) * 1024 * 1024) return { ok: false, error: 'файл слишком большой' };
      const ext = { 'image/gif': 'gif', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[mime];
      const boundary = '----crystal' + require('crypto').randomBytes(12).toString('hex');
      const part = (name, val) => Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="' + name + '"\r\n\r\n' + val + '\r\n');
      const body = Buffer.concat([
        part('reqtype', 'fileupload'),
        Buffer.from('--' + boundary + '\r\nContent-Disposition: form-data; name="fileToUpload"; filename="crystal.' + ext + '"\r\nContent-Type: ' + mime + '\r\n\r\n'),
        buf, Buffer.from('\r\n--' + boundary + '--\r\n'),
      ]);
      const res = await net.fetch('https://catbox.moe/user/api.php', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=' + boundary }, body, signal: AbortSignal.timeout(120000) });
      const text = (await res.text()).trim();
      if (!res.ok || !/^https:\/\/files\.catbox\.moe\/[a-z0-9]+\.(gif|png|jpe?g|webp)$/i.test(text)) return { ok: false, error: 'хостинг ответил: ' + (text || res.status).toString().slice(0, 120) };
      try { fs.mkdirSync(MEDIA, { recursive: true }); fs.writeFileSync(mediaFile(text), buf); } catch {}
      log('своя картинка загружена:', kind, Math.round(buf.length / 1024) + ' КБ', text);
      return { ok: true, url: text };
    } catch (err) { return { ok: false, error: String((err && err.message) || err).slice(0, 200) }; }
  }));

  // ---------- Бэкапы настроек ----------
  const SNAP_RE = /^config-\d{8}-\d{6}\.json$/;
  ipcMain.handle('crystaldiscord:list-snapshots', guard(() => {
    try { return fs.readdirSync(BACKUPS).filter((f) => SNAP_RE.test(f)).sort().reverse().slice(0, 15); } catch { return []; }
  }));
  ipcMain.handle('crystaldiscord:make-snapshot', guard(() => {
    fs.mkdirSync(BACKUPS, { recursive: true });
    const d = new Date(), z = (n) => String(n).padStart(2, '0');
    const name = `config-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.json`;
    fs.writeFileSync(path.join(BACKUPS, name), JSON.stringify(readCfg(), null, 2));
    return name;
  }));
  ipcMain.handle('crystaldiscord:restore-snapshot', guard((_e, name) => {
    if (!SNAP_RE.test(String(name))) throw new Error('bad name');
    const c = JSON.parse(fs.readFileSync(path.join(BACKUPS, name), 'utf8'));
    return validCfg(c) ? c : null;
  }));
  ipcMain.handle('crystaldiscord:export-config', guard(async (e, data) => {
    const r = await dialog.showSaveDialog(winOf(e), { title: 'Экспорт настроек CrystalDiscord', defaultPath: 'crystaldiscord-settings.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(r.filePath, JSON.stringify({ app: 'crystaldiscord', exportedAt: new Date().toISOString(), config: validCfg(data) ? data : readCfg() }, null, 2));
    return { ok: true, file: r.filePath };
  }));
  ipcMain.handle('crystaldiscord:import-config', guard(async (e) => {
    const r = await dialog.showOpenDialog(winOf(e), { title: 'Импорт настроек CrystalDiscord', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    try {
      const j = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
      const c = j && j.app === 'crystaldiscord' ? j.config : null;
      return validCfg(c) ? { ok: true, config: c } : { ok: false, error: 'Это не файл настроек CrystalDiscord' };
    } catch { return { ok: false, error: 'Не удалось прочитать файл' }; }
  }));

  // ---------- Проверка обновлений (только читает JSON по ссылке, ничего не скачивает и не ставит) ----------
  ipcMain.handle('crystaldiscord:check-update', guard(async (_e, url) => {
    let u; try { u = new URL(String(url)); } catch { return { ok: false, error: 'Неверная ссылка' }; }
    if (u.protocol !== 'https:') return { ok: false, error: 'Нужна ссылка https://' };
    try {
      const res = await net.fetch(u.href, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return { ok: false, error: 'Сервер ответил ' + res.status };
      const j = JSON.parse((await res.text()).slice(0, 20000));
      if (!j || typeof j.version !== 'string') return { ok: false, error: 'В ответе нет поля version' };
      return { ok: true, version: j.version.slice(0, 32), url: typeof j.url === 'string' ? j.url.slice(0, 500) : '', notes: typeof j.notes === 'string' ? j.notes.slice(0, 600) : '' };
    } catch (err) { return { ok: false, error: 'Не удалось проверить: ' + (err && err.message || err) }; }
  }));

  // Журнал: %APPDATA%\CrystalDiscord\loader.log (помогает понять, почему мод не загрузился)
  const LOG = path.join(DIR, 'loader.log');
  const log = (...a) => {
    try { fs.appendFileSync(LOG, new Date().toISOString() + ' ' + a.join(' ') + '\n'); } catch {}
  };
  ipcMain.on('crystaldiscord:log', (e, msg) => { if (trusted(e)) log('[page]', String(msg).slice(0, 500)); });


  // Оптимизация теперь из Vencord (см. preload.js, crystalVencordMain). Старая экономия в фоне удалена в 1.20.0.
  // Если от старых версий остался запущенный помощник памяти или файл, они больше не используются.
  try { fs.unlinkSync(path.join(DIR, 'crystal-trim.ps1')); } catch {}

  // Память и процессор всех процессов Discord, как в диспетчере задач Windows
  ipcMain.handle('crystaldiscord:mem-usage', guard(() => {
    try {
      const ms = app.getAppMetrics();
      let kb = 0, cpu = 0;
      for (const m of ms) {
        const mem = m.memory || {};
        kb += mem.privateBytes || mem.workingSetSize || 0; // privateBytes = «Память (активный частный рабочий набор)» в диспетчере задач
        cpu += (m.cpu && m.cpu.percentCPUUsage) || 0;
      }
      const cores = Math.max(1, (os.cpus() || []).length);
      return { mb: Math.round(kb / 1024), cpu: Math.round((cpu / cores) * 10) / 10, procs: ms.length };
    } catch { return { mb: 0, cpu: 0, procs: 0 }; }
  }));

  // ---------- Режим экономии памяти (одна галочка в «Оптимизации») ----------
  // Флаги Chromium работают, только если заданы до готовности приложения, поэтому включаются после перезапуска Discord.
  try {
    const memCfg = readCfg();
    if (memCfg.memSaver && !memCfg.safeMode && !app.isReady()) {
      const cl = app.commandLine;
      // V8: беречь память, а не скорость; gc() доступен странице для уборки по таймеру
      const js = cl.getSwitchValue('js-flags');
      cl.appendSwitch('js-flags', ((js ? js + ' ' : '') + '--optimize-for-size --expose-gc').trim());
      // Chromium: режим слабого устройства — меньше кэши отрисовки и картинок
      cl.appendSwitch('enable-low-end-device-mode');
      // без запасного процесса страницы, кэша «назад/вперёд» и поиска устройств трансляции
      const df = cl.getSwitchValue('disable-features');
      cl.appendSwitch('disable-features', [df, 'SpareRendererForSitePerProcess', 'BackForwardCache', 'MediaRouter'].filter(Boolean).join(','));
      log('память: режим экономии включён (флаги Chromium заданы)');
    }
  } catch (e) { log('память: флаги не заданы: ' + (e && e.message)); }
  // Разбивка памяти по процессам в журнал — чтобы видеть, что именно занимает место
  const memReport = (why) => {
    try {
      const by = {}; let total = 0;
      for (const m of app.getAppMetrics()) { const mb = Math.round(((m.memory || {}).privateBytes || (m.memory || {}).workingSetSize || 0) / 1024); by[m.type] = (by[m.type] || 0) + mb; total += mb; }
      log('память (' + why + '): всего ' + total + ' МБ · ' + Object.entries(by).map(([k, v]) => k + ' ' + v).join(', '));
    } catch {}
  };
  app.whenReady().then(() => { setTimeout(() => memReport('3 мин после запуска'), 180000); setInterval(() => memReport('каждые 30 мин'), 1800000); });

  const PRELOAD = path.join(DIR, 'preload.js');
  log('loader started, electron', process.versions.electron, 'preload exists:', fs.existsSync(PRELOAD));

  // ---------- Автообновление мода ----------
  // Раз в 6 часов (и при запуске) читаем список файлов из репозитория мода на GitHub. Если там новее версия,
  // скачиваем loader.js и preload.js, сверяем SHA-256 и заменяем файлы. Новая версия заработает после перезапуска Discord.
  // Качаем только из этого репозитория. Выключается в меню: «Обновления» → «Обновлять автоматически».
  const UPD_BASE = 'https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/main/mod/';
  const UPD_FILES = ['loader.js', 'preload.js'];
  let updState = { checked: 0, current: '', latest: '', installed: '', error: '' };
  const localVersion = () => { try { return (/const VERSION = '([\d.]+)'/.exec(fs.readFileSync(PRELOAD, 'utf8')) || [])[1] || '0'; } catch { return '0'; } };
  const startedVersion = localVersion();
  ipcMain.handle('crystaldiscord:loader-version', guard(() => startedVersion));
  const vcmp = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 4; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; } return 0; };
  const sha256 = (buf) => require('crypto').createHash('sha256').update(buf).digest('hex');
  async function autoUpdate(force) {
    if (!force && readCfg().autoUpdate === false) return updState;
    updState.current = localVersion(); updState.error = '';
    try {
      const res = await net.fetch(UPD_BASE + 'manifest.json?t=' + Date.now(), { signal: AbortSignal.timeout(20000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const man = JSON.parse((await res.text()).slice(0, 20000));
      updState.checked = Date.now(); updState.latest = String(man.version || '');
      if (!/^\d+(\.\d+){1,3}$/.test(updState.latest) || vcmp(updState.latest, updState.current) <= 0 || updState.installed === updState.latest) return updState;
      const got = {};
      for (const f of UPD_FILES) {
        const want = man.files && man.files[f] && String(man.files[f].sha256 || '');
        if (!/^[0-9a-f]{64}$/.test(want)) throw new Error('нет хеша для ' + f);
        const r = await net.fetch(UPD_BASE + f + '?v=' + encodeURIComponent(updState.latest), { signal: AbortSignal.timeout(60000) });
        if (!r.ok) throw new Error(f + ': HTTP ' + r.status);
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 5 * 1024 * 1024 || sha256(buf) !== want) throw new Error(f + ': файл повреждён');
        got[f] = buf;
      }
      for (const f of UPD_FILES) { const fp = path.join(DIR, f); fs.writeFileSync(fp + '.new', got[f]); }
      for (const f of UPD_FILES) { const fp = path.join(DIR, f); try { fs.copyFileSync(fp, fp + '.bak'); } catch {} fs.renameSync(fp + '.new', fp); }
      updState.installed = updState.latest;
      log('автообновление: установлена версия', updState.latest, '(было', updState.current + ')');
      for (const wc of require('electron').webContents.getAllWebContents()) { try { wc.send('crystaldiscord:mod-updated', updState.latest, String(man.notes || '').slice(0, 300)); } catch {} }
    } catch (err) { updState.error = String((err && err.message) || err).slice(0, 200); log('автообновление: ошибка', updState.error); }
    return updState;
  }
  ipcMain.handle('crystaldiscord:mod-update', guard((_e, force) => autoUpdate(!!force)));
  ipcMain.handle('crystaldiscord:mod-update-state', guard(() => ({ ...updState, current: updState.current || localVersion() })));
  ipcMain.handle('crystaldiscord:relaunch', guard(() => { app.relaunch(); app.exit(0); }));
  setTimeout(() => autoUpdate(false), 30000);
  setInterval(() => autoUpdate(false), 6 * 3600 * 1000);

  function attach() {
    const s = session.defaultSession;
    // Новый API (Electron 35+); setPreloads в новых версиях устарел или удалён
    if (typeof s.registerPreloadScript === 'function') {
      s.registerPreloadScript({ type: 'frame', filePath: PRELOAD });
      log('preload registered via registerPreloadScript');
    } else if (typeof s.setPreloads === 'function') {
      s.setPreloads([...s.getPreloads(), PRELOAD]);
      log('preload registered via setPreloads');
    } else {
      log('ERROR: no preload API available');
    }
  }

  const start = () => { try { attach(); } catch (e) { log('ERROR attach:', e && e.stack || e); } };
  if (app.isReady()) start(); else app.whenReady().then(start);
  const GUARD = path.join(DIR, 'plugin-guard.json');
  const HANG_WAIT = 8000;
  const starting = new Set();
  const writeHeld = (held) => { try { fs.writeFileSync(GUARD, JSON.stringify(held)); } catch (e) { log('защита от зависаний: ' + (e && e.message)); } };
  const ownPlugins = () => { const on = readCfg().plugins || {}; return Object.keys(on).filter((f) => on[f] && !BUILTIN_PLUGINS.has(f)); };
  ipcMain.on('crystaldiscord:guard-begin', (e, file) => { if (trusted(e)) starting.add(String(file)); });
  ipcMain.on('crystaldiscord:guard-end', (e, file) => { if (trusted(e)) starting.delete(String(file)); });
  ipcMain.handle('crystaldiscord:guard-state', guard(() => {
    let held = { all: false, files: [] };
    try { const saved = JSON.parse(fs.readFileSync(GUARD, 'utf8')); held = { all: !!saved.all, files: Array.isArray(saved.files) ? saved.files.map(String) : [] }; } catch {}
    try { fs.unlinkSync(GUARD); } catch {}
    starting.clear();
    return held;
  }));
  function watchHangs(wc) {
    let timer = null, asking = false, hung = false;
    const forget = () => { try { fs.unlinkSync(GUARD); } catch {} };
    wc.on('unresponsive', () => {
      hung = true;
      if (timer || asking || !/^https:\/\/([a-z]+\.)?discord\.com\//.test(wc.getURL()) || !ownPlugins().length) return;
      timer = setTimeout(async () => {
        timer = null; asking = true;
        const files = [...starting];
        log('Discord завис' + (files.length ? ' при запуске: ' + files.join(', ') : ''));
        writeHeld({ all: !files.length, files });
        const en = readCfg().lang === 'en';
        const { response } = await dialog.showMessageBox({
          type: 'warning', title: 'CrystalDiscord', noLink: true, defaultId: 0, cancelId: 1,
          message: en ? 'Discord is not responding' : 'Discord не отвечает',
          detail: en ? 'One of the added plugins may be the cause. You can restart Discord without them and turn them back on in the Plugins tab.' : 'Причиной может быть один из добавленных плагинов. Можно перезапустить Discord без них, а потом включить их во вкладке «Плагины».',
          buttons: en ? ['Restart without plugins', 'Wait'] : ['Перезапустить без плагинов', 'Подождать'],
        }).catch(() => ({ response: 1 }));
        asking = false;
        if (response === 0) { app.relaunch(); app.exit(0); }
        else if (!hung) forget();
      }, HANG_WAIT);
    });
    wc.on('responsive', () => { hung = false; clearTimeout(timer); timer = null; if (!asking) forget(); });
  }
  app.on('web-contents-created', (_e, wc) => {
    watchHangs(wc);
    wc.on('preload-error', (_ev, p, err) => log('preload-error', p, err && err.message));
  });
}
