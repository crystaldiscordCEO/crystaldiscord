'use strict';
const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');

const LOCAL = process.env.LOCALAPPDATA || '';
const DATA = path.join(process.env.APPDATA || '', 'CrystalDiscord');
const LOADER = path.join(DATA, 'loader.js');
const SETUP_CFG = path.join(DATA, 'setup.json');
const MARK_START = '/*CRYSTALDISCORD-START*/';
const MARK_END = '/*CRYSTALDISCORD-END*/';
const OLD_START = '/*ENDCORD-START*/';
const OLD_END = '/*ENDCORD-END*/';
const BAK = '.crystaldiscord.bak';
const BUILTIN = ['NitroBypass.plugin.js', 'VoiceFinder.plugin.js', 'RoleVoice.plugin.js', 'MessageLogger.plugin.js', 'ServerPresence.plugin.js', 'AutoStream.plugin.js', 'FakeMute.plugin.js'];

const CHANNELS = [
  { id: 'stable', name: 'Discord', dir: 'Discord', exe: 'Discord.exe' },
  { id: 'ptb', name: 'Discord PTB', dir: 'DiscordPTB', exe: 'DiscordPTB.exe' },
  { id: 'canary', name: 'Discord Canary', dir: 'DiscordCanary', exe: 'DiscordCanary.exe' },
];

module.exports = function createCore(MOD_SRC) {
  const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

  function cmpVer(a, b) {
    const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d;
    }
    return 0;
  }

  const findCore = (base) => findCores(base)[0] || null;
  function findCores(base) {
    const found = [];
    if (!base || !fs.existsSync(base)) return found;
    let apps;
    try { apps = fs.readdirSync(base).filter((n) => /^app-\d/.test(n)).sort((a, b) => cmpVer(b.slice(4), a.slice(4))); } catch { return found; }
    for (const app of apps) {
      const mdir = path.join(base, app, 'modules');
      if (!fs.existsSync(mdir)) continue;
      const mods = fs.readdirSync(mdir).filter((n) => n.startsWith('discord_desktop_core-')).sort().reverse();
      for (const m of mods) {
        const index = path.join(mdir, m, 'discord_desktop_core', 'index.js');
        if (fs.existsSync(index)) { found.push({ base, app, index }); break; }
      }
    }
    return found;
  }
  const isPatched = (index) => { try { return fs.readFileSync(index, 'utf8').includes(MARK_START); } catch { return false; } };

  function strip(src) {
    let s = src;
    for (const [ms, me] of [[MARK_START, MARK_END], [OLD_START, OLD_END]]) {
      for (;;) {
        const a = s.indexOf(ms);
        if (a < 0) break;
        const b = s.indexOf(me, a);
        if (b < 0) break;
        s = s.slice(0, a) + s.slice(b + me.length).replace(/^\r?\n/, '');
      }
    }
    return s;
  }

  function isRunning(exe) {
    try {
      const out = execSync(`tasklist /FI "IMAGENAME eq ${exe}" /NH`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString();
      return out.toLowerCase().includes(exe.toLowerCase());
    } catch { return false; }
  }

  function closeDiscord(exe) {
    if (!isRunning(exe)) return false;
    try { execSync(`taskkill /F /IM ${exe} /T`, { stdio: 'ignore' }); } catch {}
    sleep(1500);
    return true;
  }

  function guessExe(dir) {
    const n = path.basename(dir).toLowerCase();
    return n.includes('canary') ? 'DiscordCanary.exe' : n.includes('ptb') ? 'DiscordPTB.exe' : 'Discord.exe';
  }
  function readCustom() {
    try { return JSON.parse(fs.readFileSync(SETUP_CFG, 'utf8')).custom || []; } catch { return []; }
  }
  function writeCustom(list) {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(SETUP_CFG, JSON.stringify({ custom: list }, null, 2));
  }

  function entries() {
    const out = CHANNELS.map((c) => ({ key: c.id, name: c.name, base: path.join(LOCAL, c.dir), exe: c.exe }));
    for (const p of readCustom()) out.push({ key: 'custom:' + p, name: path.basename(p), base: p, exe: guessExe(p) });
    return out;
  }
  function list() {
    const res = [];
    for (const e of entries()) {
      const core = findCore(e.base);
      if (!core) continue;
      let src = '';
      try { src = fs.readFileSync(core.index, 'utf8'); } catch {}
      const bak = core.index + BAK;
      res.push({
        key: e.key,
        name: e.name,
        version: core.app,
        installed: src.includes(MARK_START),
        lost: !src.includes(MARK_START) && findCores(e.base).slice(1).some((old) => isPatched(old.index)),
        legacy: src.includes(OLD_START),
        running: isRunning(e.exe),
        backup: fs.existsSync(bak) ? fs.statSync(bak).mtime.toISOString() : null,
      });
    }
    return res;
  }
  function copyModFiles(fresh) {
    fs.mkdirSync(path.join(DATA, 'plugins'), { recursive: true });
    for (const f of ['loader.js', 'preload.js']) {
      if (fresh && fresh[f]) fs.writeFileSync(path.join(DATA, f), fresh[f]);
      else fs.copyFileSync(path.join(MOD_SRC, f), path.join(DATA, f));
    }
    const tdir = path.join(MOD_SRC, 'themes');
    if (fs.existsSync(tdir)) {
      fs.mkdirSync(path.join(DATA, 'themes'), { recursive: true });
      for (const f of fs.readdirSync(tdir)) {
        const dst = path.join(DATA, 'themes', f);
        if (!fs.existsSync(dst)) fs.copyFileSync(path.join(tdir, f), dst);
      }
    }
    const pdir = path.join(MOD_SRC, 'plugins');
    const fp = (fresh && fresh.plugins) || {};
    for (const f of BUILTIN) {
      const dst = path.join(DATA, 'plugins', f);
      try {
        if (fp[f]) fs.writeFileSync(dst, fp[f]);
        else if (fs.existsSync(path.join(pdir, f))) fs.copyFileSync(path.join(pdir, f), dst);
      } catch {}
    }
    try {
      const mark = path.join(DATA, 'plugins', '.builtin.json');
      let done = []; try { done = JSON.parse(fs.readFileSync(mark, 'utf8')); } catch {}
      if (!Array.isArray(done)) done = [];
      for (const f of BUILTIN) if (!done.includes(f) && fs.existsSync(path.join(DATA, 'plugins', f))) done.push(f);
      fs.writeFileSync(mark, JSON.stringify(done));
    } catch {}
    if (fs.existsSync(pdir)) {
      for (const f of fs.readdirSync(pdir)) {
        if (BUILTIN.includes(f)) continue;
        const dst = path.join(DATA, 'plugins', f);
        if (!fs.existsSync(dst)) fs.copyFileSync(path.join(pdir, f), dst);
      }
    }
  }

  function installOne(e, opts) {
    const core = findCore(e.base);
    if (!core) throw new Error('not-found');
    const wasRunning = closeDiscord(e.exe);
    const original = fs.readFileSync(core.index, 'utf8');
    const bak = core.index + BAK;
    if (!fs.existsSync(bak) && !original.includes(MARK_START) && !original.includes(OLD_START)) fs.writeFileSync(bak, original);
    const line = `${MARK_START}try{require(${JSON.stringify(LOADER)})}catch(e){console.error("[CrystalDiscord]",e)}${MARK_END}\n`;
    try {
      fs.writeFileSync(core.index, line + strip(original));
    } catch (err) {
      throw new Error('write-failed ' + err.code);
    }
    if (opts.launch) {
      spawn(path.join(core.base, 'Update.exe'), ['--processStart', e.exe], { detached: true, stdio: 'ignore' }).unref();
    }
    return wasRunning ? 'restarted' : 'installed';
  }

  function uninstallOne(e, opts) {
    const core = findCore(e.base);
    if (!core) throw new Error('not-found');
    closeDiscord(e.exe);
    try {
      fs.writeFileSync(core.index, strip(fs.readFileSync(core.index, 'utf8')));
    } catch (err) {
      throw new Error('write-failed ' + err.code);
    }
    return 'removed';
  }

  function restoreOne(e) {
    const core = findCore(e.base);
    if (!core) throw new Error('not-found');
    const bak = core.index + BAK;
    if (!fs.existsSync(bak)) throw new Error('no-backup');
    closeDiscord(e.exe);
    fs.copyFileSync(bak, core.index);
    return 'restored';
  }

  async function runMany(keys, fn, onStep = () => {}) {
    const all = entries();
    const results = [];
    for (const key of keys || []) {
      const e = all.find((x) => x.key === key);
      if (!e) { results.push({ key, name: key, ok: false, msg: 'not-found' }); continue; }
      onStep(e.name);
      await new Promise((done) => setTimeout(done, 60));
      try { results.push({ key, name: e.name, ok: true, msg: fn(e) }); }
      catch (err) { results.push({ key, name: e.name, ok: false, msg: err.message }); }
    }
    return results;
  }

  return {
    list,
    async install(keys, opts = {}, fresh = null, onStep) {
      try { copyModFiles(fresh); } catch (err) { return [{ key: '-', name: 'CrystalDiscord', ok: false, msg: 'copy-failed ' + err.message }]; }
      return runMany(keys, (e) => installOne(e, opts), onStep);
    },
    async uninstall(keys, opts = {}, onStep) {
      const res = await runMany(keys, (e) => uninstallOne(e, opts), onStep);
      if (opts.removeData) {
        try { fs.rmSync(DATA, { recursive: true, force: true }); }
        catch (err) { res.push({ key: '-', name: 'CrystalDiscord', ok: false, msg: 'data-kept ' + err.message }); }
      }
      return res;
    },
    restore(keys, onStep) { return runMany(keys, restoreOne, onStep); },
    addCustom(dir) {
      if (!findCore(dir)) return { ok: false, error: 'bad-folder' };
      const cur = readCustom();
      if (!cur.includes(dir)) writeCustom([...cur, dir]);
      return { ok: true };
    },
  };
};
