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
  let ecoHook = null; // подключается ниже, после запуска фонового режима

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

  ipcMain.handle('crystaldiscord:get-config', guard(() => {
    try { return JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch { return {}; }
  }));

  ipcMain.handle('crystaldiscord:set-config', guard((_e, data) => {
    if (data && typeof data === 'object') fs.writeFileSync(CFG, JSON.stringify(data, null, 2));
    if (ecoHook) { try { ecoHook(); } catch {} }
    return true;
  }));

  ipcMain.handle('crystaldiscord:get-plugins', guard(() => {
    try {
      return fs.readdirSync(PLUG)
        .filter((f) => f.endsWith('.js'))
        .map((file) => ({ file, source: fs.readFileSync(path.join(PLUG, file), 'utf8') }));
    } catch {
      return [];
    }
  }));

  ipcMain.handle('crystaldiscord:open-plugins', guard(() => shell.openPath(PLUG)));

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


  // ---------- Фоновый режим: экономия ресурсов, пока Discord свёрнут или спрятан в трей ----------
  // Лёгкий режим: замедляет страницу, чистит память, понижает приоритет процессов. Уведомления приходят сразу.
  // Заморозка: страница полностью останавливается и просыпается раз в N секунд, чтобы принять уведомления и не отключиться от сервера.
  // Во время звонка или трансляции экрана заморозка и замедление не включаются.
  const ECO_DEFAULT = { freeze: false, mode: 'light', delay: 15, wake: 10, lowPriority: true, gc: true, throttle: 6, ultra: false, voiceHard: false };

  // ---------- Сверхэкономия: Windows выносит неиспользуемую память Discord из оперативки ----------
  // Небольшой постоянный помощник на PowerShell вызывает системную функцию EmptyWorkingSet для процессов Discord.
  // Это то же, что делают «очистители памяти»: данные не теряются, Windows просто вернёт их, когда понадобятся.
  let trimProc = null;
  function trimmer() {
    if (process.platform !== 'win32') return null;
    if (trimProc && trimProc.exitCode === null && !trimProc.killed) return trimProc;
    try {
      const ps1 = path.join(DIR, 'crystal-trim.ps1');
      fs.writeFileSync(ps1, '\ufeff' + [
        "$ErrorActionPreference = 'SilentlyContinue'",
        'Add-Type -TypeDefinition @"',
        'using System; using System.Runtime.InteropServices;',
        'public static class CrystalTrim {',
        '  [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(int access, bool inherit, int pid);',
        '  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);',
        '  [DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(IntPtr h);',
        '}',
        '"@',
        '# читает ID процессов Discord (через запятую) и освобождает их неиспользуемую память',
        'while ($true) {',
        '  $line = [Console]::In.ReadLine(); if ($line -eq $null) { break }',
        "  foreach ($x in $line.Split(',')) { $p = 0; if ([int]::TryParse($x, [ref]$p)) {",
        '    $h = [CrystalTrim]::OpenProcess(0x0500, $false, $p)',
        '    if ($h -ne [IntPtr]::Zero) { [void][CrystalTrim]::EmptyWorkingSet($h); [void][CrystalTrim]::CloseHandle($h) } } }',
        '}',
      ].join('\r\n'));
      const { spawn } = require('child_process');
      trimProc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1],
        { windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] });
      trimProc.on('exit', () => { trimProc = null; });
      trimProc.on('error', (e) => { ecoLog('помощник памяти не запустился: ' + (e && e.message)); trimProc = null; });
      try { os.setPriority(trimProc.pid, os.constants.priority.PRIORITY_LOW); } catch {}
      return trimProc;
    } catch (e) { ecoLog('помощник памяти: ' + (e && e.message)); return null; }
  }
  function trimMemory(exceptPid) {
    const t = trimmer();
    if (!t || !t.stdin || t.stdin.destroyed) return;
    try {
      const pids = app.getAppMetrics().map((m) => m.pid).filter((p) => p && p !== exceptPid);
      if (pids.length) {
        const before = ecoMem();
        t.stdin.write(pids.join(',') + '\n');
        setTimeout(() => ecoLog('память после очистки: ' + before + ' → ' + ecoMem() + ' МБ'), 4000);
      }
    } catch {}
  }
  app.on('before-quit', () => { try { if (trimProc) trimProc.kill(); } catch {} });
  const ecoCfg = () => {
    const e = Object.assign({}, ECO_DEFAULT, (readCfg().eco) || {});
    e.delay = Math.min(600, Math.max(0, Number(e.delay) || 0));
    e.wake = Math.min(30, Math.max(0.2, Number(e.wake) || 10));
    e.throttle = Math.min(20, Math.max(1, Number(e.throttle) || 6));
    return e;
  };
  const ECO_LOG = [];
  const ecoLog = (m) => { ECO_LOG.push(new Date().toTimeString().slice(0, 8) + ' ' + m); if (ECO_LOG.length > 40) ECO_LOG.shift(); log('eco:', m); };
  const ecoSleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const ecoWith = (pr, ms) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  const ECO_STATS = { lightMs: 0, frozenMs: 0, cycles: 0 };
  const ecoWins = new Map(); // win -> { phase, gen, timer, since, noFreeze }

  // Есть ли сейчас звонок / трансляция: если не уверены, считаем, что есть (тогда ничего не замораживаем)
  const CALL_JS = `(()=>{try{
    if(window.__crystalMedia&&window.__crystalMedia()>0)return true;
    if(document.querySelector('[class*="rtcConnectionStatus"],[class*="voiceConnection"],[class*="rtcConnection"]'))return true;
    if(document.querySelector('button[aria-label="Disconnect"],button[aria-label="Отключиться"],[aria-label="Disconnect from Voice"]'))return true;
    const p=document.querySelector('[class*="panels"]');
    if(p&&/(Voice Connected|RTC Connected|Stream|Голосовая связь|Голосовой чат|Подключено к голосовому|Трансляция)/i.test(p.innerText))return true;
    return false;}catch(e){return true}})()`;

  // Идёт ли трансляция экрана/игры или камера. Если не уверены — считаем, что идёт (тогда ничего не трогаем).
  const STREAM_JS = `(()=>{try{
    if(window.__crystalStreaming&&window.__crystalStreaming())return true;
    const p=document.querySelector('[class*="panels"]');
    if(p&&/(Screen|Go Live|Streaming|Демонстрац|Трансляц)/i.test(p.innerText||''))return true;
    return false;}catch(e){return true}})()`;
  async function ecoStreaming(win) {
    try { return !!(await ecoWith(win.webContents.executeJavaScript(STREAM_JS), 2500)); } catch { return true; }
  }
  // Во время трансляции снимаем всё: замедление, низкий приоритет, очистку памяти.
  async function ecoStreamGuard(win, s) {
    if (s.trimTimer) { clearInterval(s.trimTimer); s.trimTimer = null; }
    try { await cdp(win, 'Emulation.setCPUThrottlingRate', { rate: 1 }); } catch {}
    try { await cdp(win, 'Page.setWebLifecycleState', { state: 'active' }); } catch {}
    ecoPrio(false);
    if (!s.streaming) { s.streaming = true; ecoLog('идёт трансляция или камера: экономия полностью выключена, чтобы картинка передавалась'); }
  }

  const isMainWin = (win) => {
    try { return !win.isDestroyed() && /discord(app)?\.com\/(app|channels|login|activity)/.test(win.webContents.getURL()); } catch { return false; }
  };
  const isHidden = (win) => { try { return win.isMinimized() || !win.isVisible(); } catch { return false; } };
  const ecoState = (win) => {
    let s = ecoWins.get(win);
    if (!s) { s = { phase: 'idle', gen: 0, timer: null, since: 0, noFreeze: false, seen: false }; ecoWins.set(win, s); }
    return s;
  };
  const cdp = async (win, method, params) => {
    const d = win.webContents.debugger;
    if (!d.isAttached()) d.attach('1.3');
    return ecoWith(d.sendCommand(method, params || {}), 4000);
  };
  const ecoPrio = (low, lowest) => {
    try {
      const pr = os.constants.priority;
      for (const m of app.getAppMetrics()) { try { os.setPriority(m.pid, low ? (lowest ? pr.PRIORITY_LOW : pr.PRIORITY_BELOW_NORMAL) : pr.PRIORITY_NORMAL); } catch {} }
    } catch {}
  };
  const ecoMem = () => { try { return Math.round(app.getAppMetrics().reduce((a, m) => a + ((m.memory && m.memory.workingSetSize) || 0), 0) / 1024); } catch { return 0; } };
  const setPhase = (s, phase) => {
    const now = Date.now();
    if (s.since) { const d = now - s.since; if (s.phase === 'frozen') ECO_STATS.frozenMs += d; else if (s.phase === 'light' || s.phase === 'voice') ECO_STATS.lightMs += d; }
    s.phase = phase; s.since = now;
  };

  // Умная очистка памяти: чистим не по таймеру вслепую, а только когда память снова выросла.
  // Каждая очистка заставляет Windows потом подгружать страницы обратно, а сборка мусора нагружает процессор,
  // поэтому частая очистка «впустую» тратит процессор. Здесь: проверка раз в минуту, очистка — только при росте на 100+ МБ,
  // полная сборка мусора — не чаще раза в 5 минут.
  async function ecoClean(win, s, exceptPid, force) {
    const now = Date.now(), mem = ecoMem();
    if (!force && s.cleanBase && mem < s.cleanBase + (s.cleanStep || 100)) return;
    try { await cdp(win, 'Memory.simulatePressureNotification', { level: 'critical' }); } catch {} // Chromium сам выбрасывает кэши картинок и шрифтов
    if (force || !s.lastGc || now - s.lastGc > 300000) { s.lastGc = now; try { await cdp(win, 'HeapProfiler.collectGarbage'); } catch {} }
    trimMemory(exceptPid);
    setTimeout(() => { s.cleanBase = ecoMem(); }, 5000);
  }

  async function ecoRelease(win) {
    const s = ecoState(win);
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    if (s.phase === 'idle') return;
    s.gen++;
    const was = s.phase;
    setPhase(s, 'idle'); s.since = 0;
    if (s.trimTimer) { clearInterval(s.trimTimer); s.trimTimer = null; }
    s.cleanBase = 0;
    try { if (!win.isDestroyed() && s.bgPrev !== undefined) { win.webContents.setBackgroundThrottling(s.bgPrev); } } catch {}
    s.bgPrev = undefined;
    try { if (!win.isDestroyed()) {
      try { await cdp(win, 'Page.setWebLifecycleState', { state: 'active' }); } catch {}
      try { await cdp(win, 'Emulation.setCPUThrottlingRate', { rate: 1 }); } catch {}
      try { const d = win.webContents.debugger; if (d.isAttached()) d.detach(); } catch {}
    } } catch {}
    ecoPrio(false);
    ecoLog('окно снова активно (было: ' + was + ')');
  }

  async function ecoInCall(win) {
    try {
      if (win.webContents.isCurrentlyAudible()) return true;
      return !!(await ecoWith(win.webContents.executeJavaScript(CALL_JS), 2500));
    } catch { return true; }
  }

  async function ecoEnter(win) {
    const s = ecoState(win);
    if (s.phase !== 'waiting') return;
    s.timer = null;
    if (win.isDestroyed() || !isHidden(win)) return ecoRelease(win);
    const c = ecoCfg();
    const gen = ++s.gen;
    // Звонок уже идёт: голос не трогаем. Со сверхэкономией — только мягкие меры, без влияния на микрофон
    if (await ecoInCall(win)) {
      setPhase(s, 'voice');
      s.streaming = false;
      if (await ecoStreaming(win)) { await ecoStreamGuard(win, s); return ecoWatchVoice(win, gen); }
      if (c.ultra) {
        let mainPid = 0; try { mainPid = win.webContents.getOSProcessId(); } catch {}
        // «Сильнее во время звонка»: интерфейс медленнее в 5 раз, память проверяется раз в 30 с и чистится при росте на 50 МБ.
        // Голос и трансляция работают в своих потоках и от замедления интерфейса не зависят.
        try { await cdp(win, 'Page.enable'); await cdp(win, 'Emulation.setCPUThrottlingRate', { rate: c.voiceHard ? 5 : 2 }); } catch {}
        if (c.voiceHard) { ecoPrio(true); try { win.webContents.send('crystaldiscord:clear-render-cache'); } catch {} }
        s.cleanStep = c.voiceHard ? 50 : 100;
        setTimeout(() => { if (s.gen === gen) ecoClean(win, s, mainPid, true); }, 2000);
        if (s.trimTimer) clearInterval(s.trimTimer);
        s.trimTimer = setInterval(() => { if (s.gen === gen && isHidden(win)) ecoClean(win, s, mainPid, false); }, c.voiceHard ? 30000 : 60000);
        ecoLog('сверхэкономия во время звонка: мягкий режим, память ' + ecoMem() + ' МБ');
      } else ecoLog('идёт звонок или трансляция, фоновый режим пропущен');
      return ecoWatchVoice(win, gen);
    }
    if (c.ultra) {
      // Сверхэкономия (усиленная в 1.16): окно не рисуется, интерфейс замедлен в 20 раз, процессы Discord получают самый
      // низкий приоритет, память выносится из оперативки каждые 30 секунд, а страница между проверками сообщений
      // замораживается целиком (как «Заморозка»), просыпаясь раз в несколько секунд за уведомлениями.
      setPhase(s, 'light');
      try { s.bgPrev = typeof win.webContents.getBackgroundThrottling === 'function' ? win.webContents.getBackgroundThrottling() : false; win.webContents.setBackgroundThrottling(true); } catch {}
      try { await cdp(win, 'Page.enable'); await cdp(win, 'Emulation.setCPUThrottlingRate', { rate: 20 }); } catch (e) { ecoLog('отладчик недоступен: ' + (e && e.message)); }
      try { win.webContents.send('crystaldiscord:clear-render-cache'); } catch {}
      try { await session.defaultSession.clearCache(); } catch {}
      ecoPrio(true, true);
      setTimeout(() => { if (s.gen === gen) ecoClean(win, s, 0, true); }, 2500);
      if (s.trimTimer) clearInterval(s.trimTimer);
      s.trimTimer = setInterval(() => { if (s.gen === gen && isHidden(win)) ecoClean(win, s, 0, false); }, 60000);
      s.cleanStep = 50;
      ecoLog('сверхэкономия: окно не рисуется, интерфейс замедлен в 20 раз, заморозка между проверками, память ' + ecoMem() + ' МБ');
      if (!s.noFreeze) ecoLoop(win, gen);
      return;
    }
    setPhase(s, 'light');
    try {
      await cdp(win, 'Page.enable');
      await cdp(win, 'Emulation.setCPUThrottlingRate', { rate: c.mode === 'freeze' ? 1 : c.throttle });
      if (c.gc) { try { await cdp(win, 'HeapProfiler.collectGarbage'); } catch {} }
    } catch (e) { ecoLog('отладчик недоступен: ' + (e && e.message)); }
    if (c.lowPriority) ecoPrio(true);
    ecoLog('фоновый режим: ' + (c.mode === 'freeze' ? 'заморозка' : 'лёгкий') + ', память ' + ecoMem() + ' МБ');
    if (c.mode === 'freeze' && !s.noFreeze) ecoLoop(win, gen);
  }

  async function ecoWatchVoice(win, gen) {
    const s = ecoState(win);
    while (s.gen === gen && !win.isDestroyed() && isHidden(win)) {
      await ecoSleep(4000);
      if (s.gen !== gen) return;
      if (!(await ecoInCall(win))) { if (s.trimTimer) { clearInterval(s.trimTimer); s.trimTimer = null; } s.streaming = false; s.phase = 'waiting'; return ecoEnter(win); }
      if (s.gen !== gen) return;
      const live = await ecoStreaming(win);
      if (s.gen !== gen) return;
      if (live) await ecoStreamGuard(win, s);
      else if (s.streaming) { s.streaming = false; s.phase = 'waiting'; ecoLog('трансляция закончилась'); return ecoEnter(win); }
    }
  }

  async function ecoLoop(win, gen) {
    const s = ecoState(win);
    while (s.gen === gen && !win.isDestroyed() && isHidden(win)) {
      const c = ecoCfg();
      try { await cdp(win, 'Page.setWebLifecycleState', { state: 'active' }); } catch {}
      if (s.phase !== 'light') setPhase(s, 'light');
      await ecoSleep(Math.min(2000, c.wake * 500));          // страница просыпается и принимает накопленное
      if (s.gen !== gen || !isHidden(win)) return;
      if (await ecoInCall(win)) {
        setPhase(s, 'voice'); ecoPrio(false); s.streaming = false;
        if (await ecoStreaming(win)) { await ecoStreamGuard(win, s); return ecoWatchVoice(win, gen); }
        try { await cdp(win, 'Emulation.setCPUThrottlingRate', { rate: c.ultra ? (c.voiceHard ? 5 : 2) : 1 }); } catch {} // голос и микрофон не должны тормозить
        if (s.trimTimer) { clearInterval(s.trimTimer); s.trimTimer = null; }
        if (c.ultra) { let mp = 0; try { mp = win.webContents.getOSProcessId(); } catch {} s.trimTimer = setInterval(() => { if (s.gen === gen && isHidden(win)) ecoClean(win, s, mp, false); }, 60000); }
        ecoLog('начался звонок, заморозка отключена'); return ecoWatchVoice(win, gen);
      }
      try {
        await cdp(win, 'Page.setWebLifecycleState', { state: 'frozen' });
        if (s.gen !== gen) { try { await cdp(win, 'Page.setWebLifecycleState', { state: 'active' }); } catch {} return; }
        setPhase(s, 'frozen'); ECO_STATS.cycles++;
      } catch (e) {
        s.noFreeze = true; ecoLog('заморозка не поддерживается: ' + (e && e.message) + ', остаюсь в лёгком режиме');
        return;
      }
      await ecoSleep(c.wake * 1000);
    }
  }

  function ecoEvaluate(win) {
    if (!isMainWin(win)) return;
    const c = ecoCfg();
    // Экономия только для главного окна Discord: оверлей в игре и всплывающие окна не трогаем.
    if (!isMainWin(win)) { const st = ecoWins.get(win); if (st && st.phase !== 'idle') ecoRelease(win); return; }
    const s = ecoState(win);
    // При запуске главное окно скрыто, пока Discord грузится за заставкой. Его нельзя замораживать:
    // иначе загрузка никогда не закончится. Экономия включается только после того, как окно хоть раз показали.
    try { if (!s.seen && win.isVisible() && !win.isMinimized()) s.seen = true; } catch {}
    if (!s.seen || !(c.freeze || c.ultra) || !isHidden(win)) { ecoRelease(win); return; }
    if (s.phase !== 'idle') return;
    setPhase(s, 'waiting'); s.since = 0;
    s.timer = setTimeout(() => { ecoEnter(win).catch((e) => ecoLog('ошибка: ' + (e && e.message))); }, c.delay * 1000);
    ecoLog('окно скрыто, жду ' + c.delay + ' с');
  }

  function ecoHookWin(win) {
    if (ecoWins.has(win)) return;
    ecoState(win);
    for (const ev of ['show', 'focus', 'restore']) win.on(ev, () => { ecoState(win).seen = true; });
    for (const ev of ['minimize', 'hide', 'restore', 'show', 'focus']) win.on(ev, () => ecoEvaluate(win));
    win.on('closed', () => { ecoWins.delete(win); });
  }

  const ecoAll = () => { for (const w of BrowserWindow.getAllWindows()) { ecoHookWin(w); ecoEvaluate(w); } };
  ecoHook = ecoAll;
  const ecoStart = () => {
    ecoAll();
    app.on('browser-window-created', (_e, w) => { ecoHookWin(w); });
    app.on('before-quit', () => { for (const w of ecoWins.keys()) ecoRelease(w); });
    // страховка: если какое-то событие окна пропущено
    setInterval(() => {
      for (const [w, s] of ecoWins) {
        if (w.isDestroyed()) { ecoWins.delete(w); continue; }
        if (!isMainWin(w)) continue;
        if (s.phase !== 'idle' && !isHidden(w)) ecoRelease(w);
        else if (s.phase === 'idle' && isHidden(w) && (ecoCfg().freeze || ecoCfg().ultra)) ecoEvaluate(w);
      }
    }, 20000).unref();
  };
  if (app.isReady()) ecoStart(); else app.whenReady().then(ecoStart);

  ipcMain.handle('crystaldiscord:eco-status', guard(() => {
    let phase = 'idle', since = 0;
    for (const s of ecoWins.values()) if (s.phase !== 'idle') { phase = s.phase; since = s.since; }
    return { phase, mem: ecoMem(), lightMin: Math.round(ECO_STATS.lightMs / 6000) / 10, frozenMin: Math.round(ECO_STATS.frozenMs / 6000) / 10, cycles: ECO_STATS.cycles, log: ECO_LOG.slice(-8) };
  }));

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

  ipcMain.handle('crystaldiscord:free-memory', guard(async (e) => {
    const before = ecoMem();
    const win = BrowserWindow.fromWebContents(e.sender);
    try { if (win) await cdp(win, 'HeapProfiler.collectGarbage'); } catch {}
    try { await session.defaultSession.clearCache(); } catch {}
    try { if (win) { const d = win.webContents.debugger; if (d.isAttached() && ecoState(win).phase === 'idle') d.detach(); } } catch {}
    await ecoSleep(500);
    return { before, after: ecoMem() };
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
