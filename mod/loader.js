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
  ipcMain.on('crystaldiscord:get-vencord', (e) => {
    let v = {};
    try { const c = readCfg().vencord || {}; for (const k of Object.keys(VENCORD_DEFAULT)) v[k] = Object.assign({}, VENCORD_DEFAULT[k], c[k] || {}); v.NoTrack.enabled = true; }
    catch { v = VENCORD_DEFAULT; }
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
  try { fs.mkdirSync(VC_DIR, { recursive: true }); } catch {}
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
  if (app.isReady()) vcStart(); else app.whenReady().then(vcStart);

  // Запуск: preload синхронно забирает код Vencord и настройки, чтобы успеть до загрузки Discord
  ipcMain.on('crystaldiscord:vc-boot', (e) => {
    try {
      // Официальная сборка не запускается, если её выключили в config.json ("vencordOff": true)
      // или если страховка уже ловила пустой экран (vencord/disabled.json).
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
    log('vencord: Discord не загрузился с официальной сборкой — она выключена. Причина: ' + why);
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

  ipcMain.handle('crystaldiscord:open-plugins', guard(() => shell.openPath(PLUG)));

  // ---------- Шрифты ----------
  // Встроенные шрифты (лицензия SIL OFL) лежат в репозитории мода и скачиваются один раз в fonts/.builtin.
  // Свои шрифты человек кладёт в папку fonts (TTF, OTF, WOFF, WOFF2).
  const FONTS = path.join(DIR, 'fonts');
  const FONTS_BUILTIN = path.join(FONTS, '.builtin');
  const FONT_BASE = 'https://raw.githubusercontent.com/kostastarzinskij-star/crystaldiscord/main/mod/fonts/';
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
  ipcMain.handle('crystaldiscord:install-theme', guard(async (_e, p) => {
    p = p && typeof p === 'object' ? p : {};
    const u = okThemeUrl(p.url);
    const file = String(p.file || '');
    if (!u || !/^[a-z0-9._-]{1,60}\.css$/i.test(file)) return { ok: false, error: 'неверная тема' };
    try {
      let css = await inlineCss(u, 0, new Set());
      // внешние шрифты Discord всё равно не загрузит — переносим @import шрифтов в начало, остальное как есть
      const g = new RegExp(IMPORT_RE.source, 'g');
      const imports = css.match(g) || [];
      css = css.replace(g, '');
      // @import должен стоять в самом начале файла, иначе браузер его выкинет
      const head = imports.join('\n') + '\n/**\n * @name ' + String(p.name || file).replace(/[\r\n*]/g, '').slice(0, 60) + '\n * @description Установлено из каталога CrystalDiscord: ' + u.href + '\n * @crystal 2\n */\n';
      fs.mkdirSync(THEMES, { recursive: true });
      fs.writeFileSync(path.join(THEMES, file), head + css);
      log('тема установлена:', file, Math.round((head + css).length / 1024) + ' КБ');
      return { ok: true, file };
    } catch (err) { log('тема не установлена:', file, err && err.message); return { ok: false, error: String((err && err.message) || err).slice(0, 200) }; }
  }));
  // Превью тем: скачиваем один раз и храним на диске, странице отдаём как картинку
  const PREV = path.join(DIR, 'theme-previews');
  ipcMain.handle('crystaldiscord:theme-preview', guard(async (_e, url) => {
    const u = okThemeUrl(url);
    if (!u || !/\.(jpe?g|png|webp)$/i.test(u.pathname)) return { ok: false };
    const mime = /\.png$/i.test(u.pathname) ? 'image/png' : /\.webp$/i.test(u.pathname) ? 'image/webp' : 'image/jpeg';
    const fp = path.join(PREV, require('crypto').createHash('sha1').update(u.href).digest('hex') + path.extname(u.pathname));
    try {
      let buf;
      if (fs.existsSync(fp)) buf = fs.readFileSync(fp);
      else {
        const res = await net.fetch(u.href, { signal: AbortSignal.timeout(15000) });
        if (!res.ok) return { ok: false };
        buf = Buffer.from(await res.arrayBuffer());
        if (buf.length > 3 * 1024 * 1024) return { ok: false };
        fs.mkdirSync(PREV, { recursive: true }); fs.writeFileSync(fp, buf);
      }
      return { ok: true, data: 'data:' + mime + ';base64,' + buf.toString('base64') };
    } catch { return { ok: false }; }
  }));
  ipcMain.handle('crystaldiscord:open-themes', guard(() => { fs.mkdirSync(THEMES, { recursive: true }); return shell.openPath(THEMES); }));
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

  const PRELOAD = path.join(DIR, 'preload.js');
  log('loader started, electron', process.versions.electron, 'preload exists:', fs.existsSync(PRELOAD));

  // ---------- Автообновление мода ----------
  // Раз в 6 часов (и при запуске) читаем список файлов из репозитория мода на GitHub. Если там новее версия,
  // скачиваем loader.js и preload.js, сверяем SHA-256 и заменяем файлы. Новая версия заработает после перезапуска Discord.
  // Качаем только из этого репозитория. Выключается в меню: «Обновления» → «Обновлять автоматически».
  const UPD_BASE = 'https://raw.githubusercontent.com/kostastarzinskij-star/crystaldiscord/main/mod/';
  const UPD_FILES = ['loader.js', 'preload.js'];
  let updState = { checked: 0, current: '', latest: '', installed: '', error: '' };
  const localVersion = () => { try { return (/const VERSION = '([\d.]+)'/.exec(fs.readFileSync(PRELOAD, 'utf8')) || [])[1] || '0'; } catch { return '0'; } };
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
  app.on('web-contents-created', (_e, wc) => {
    wc.on('preload-error', (_ev, p, err) => log('preload-error', p, err && err.message));
  });
}
