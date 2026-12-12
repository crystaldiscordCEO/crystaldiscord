'use strict';
// CrystalDiscord preload — работает внутри страницы Discord. Рисует панель настроек.
const { contextBridge, ipcRenderer, webFrame } = require('electron');

(function () {
  if (!/(^|\.)discord\.com$/.test(location.hostname)) return;
  // Оверлей Discord в игре и всплывающие окна (/popout, /overlay) — прозрачные окна поверх игры.
  // Если покрасить их темой мода, они закрывают игру мутным фоном. Поэтому мод в них ничего не делает.
  if (/^\/(popout|overlay)(\/|$)/.test(location.pathname)) {
    try { ipcRenderer.send('crystaldiscord:log', 'skip ' + location.pathname + ' (оверлей/всплывающее окно)'); } catch {}
    return;
  }

  try { ipcRenderer.send('crystaldiscord:log', 'preload running on ' + location.hostname); } catch {}

  // ===================================================================================================
  // Оптимизация из Vencord (https://github.com/Vendicated/Vencord), перенесена в CrystalDiscord.
  //
  // Vencord, a modification for Discord's desktop app
  // Copyright (c) 2022 Vendicated and contributors
  //
  // This program is free software: you can redistribute it and/or modify
  // it under the terms of the GNU General Public License as published by
  // the Free Software Foundation, either version 3 of the License, or
  // (at your option) any later version.
  //
  // This program is distributed in the hope that it will be useful,
  // but WITHOUT ANY WARRANTY; without even the implied warranty of
  // MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
  // GNU General Public License for more details.
  //
  // You should have received a copy of the GNU General Public License
  // along with this program.  If not, see <https://www.gnu.org/licenses/>.
  //
  // Плагины: NoTrack (Cyn, Ven, Nuckyz, Arrow, Cramber), NoTypingAnimation (AutumnVN),
  // ConsoleJanitor (Nuckyz, sadan), BetterSettings (Kyuuhachi), VolumeBooster (Nuckyz, sadan). Патчи и логика взяты из исходников Vencord
  // без изменений; движок патчей повторяет src/webpack/patchWebpack.ts и src/utils/patches.ts Vencord
  // в упрощённом виде (без React-компонентов, которых в CrystalDiscord нет).
  // ===================================================================================================
  function crystalVencordMain(CFG) {
    if (window.__crystalVC) return;
    const VC = window.__crystalVC = { p: {}, report: [], applied: {}, failed: {} };
    const say = (m) => { VC.report.push(m); if (VC.report.length > 200) VC.report.shift(); };
    const on = (name) => !!(CFG[name] && CFG[name].enabled);
    const S = (name) => CFG[name] || {};

    // ---------- utils/patches.ts ----------
    function wrapFactorySource(source) {
      const isArrowFunction = source.startsWith('(');
      const functionKeyword = isArrowFunction ? '' : 'function';
      return '0,' + functionKeyword + source.slice(source.indexOf('('));
    }
    function canonicalizeMatch(match) {
      if (typeof match === 'string') return match;
      const canonSource = match.source.replaceAll(/(\\*)\\i/g, (m, leadingEscapes) =>
        leadingEscapes.length % 2 === 0 ? leadingEscapes + '(?:[A-Za-z_$][\\w$]*)' : m.slice(1));
      return new RegExp(canonSource, match.flags);
    }
    function canonicalizeReplace(replace, pluginPath) {
      if (typeof replace !== 'function') return replace.replaceAll('$self', pluginPath);
      return (...args) => replace(...args).replaceAll('$self', pluginPath);
    }

    // ---------- Плагины ----------
    const Noop = () => { };
    const NoopLogger = { logDangerously: Noop, log: Noop, verboseDangerously: Noop, verbose: Noop, info: Noop, warn: Noop, error: Noop, trace: Noop, time: Noop, fileOnly: Noop };

    const gameEvents = new Set(['launch_game', 'running_game_heartbeat']);
    const streamEvents = new Set(['media_session_joined', 'video_stream_started', 'video_stream_ended']);

    const PLUGINS = [
      {
        name: 'NoTrack',
        settings: { disableAnalytics: true, allowBadgeTracking: true },
        patches: [
          {
            find: '"AnalyticsTrackingStore"',
            predicate: (s) => s.disableAnalytics && s.allowBadgeTracking,
            group: true,
            replacement: [
              { match: /handleTrack=function\((\i)\){/, replace: '$&if(!$self.isBadgeEvent($1.event,$1.properties))return false;' },
              { match: /function \i\((\i),\i\){(?=let \i=Date\.now\(\))/, replace: '$&$1=$1.filter(e=>$self.isBadgeEvent(e.type,e.properties));if(!$1.length)return Promise.resolve();' },
            ],
          },
          {
            find: '.METRICS_V2',
            replacement: [
              { match: /this\._intervalId=/, replace: 'this._intervalId=void 0&&' },
              { match: /(?:increment|distribution)\(\i(?:,\i)?\){/g, replace: '$&return;' },
            ],
          },
          {
            find: '.BetterDiscord||null!=',
            // Make hasClientMods return false
            replacement: { match: /(?=let \i=window;)/, replace: 'return false;' },
          },
        ],
        flux: { TRACK(event) { event?.resolve?.(); } },
        start() {
          // Sentry is initialized in its own WebpackInstance. To disable it we hook when wreq.d of its WebpackInstance
          // is set and forcefully throw an error to abort everything (same as Vencord NoTrack).
          Object.defineProperty(Function.prototype, 'd', {
            configurable: true,
            set(esmDeclareFunc) {
              Object.defineProperty(this, 'd', { value: esmDeclareFunc, configurable: true, enumerable: true, writable: true });
              const { stack } = new Error();
              if (this.c != null || !stack?.includes('http') || !String(this).includes('exports:{}')) return;
              const assetPath = stack.match(/http.+?(?=:\d+?:\d+?$)/m)?.[0];
              if (!assetPath) return;
              const srcRequest = new XMLHttpRequest();
              srcRequest.open('GET', assetPath, false);
              srcRequest.send();
              if (!srcRequest.responseText.includes('.DiscordSentry=')) return;
              say('NoTrack: Sentry отключён');
              Reflect.deleteProperty(Function.prototype, 'd');
              Reflect.deleteProperty(window, 'DiscordSentry');
              throw new Error('Sentry successfully disabled');
            },
          });
          Object.defineProperty(window, 'DiscordSentry', {
            configurable: true,
            set() {
              say('NoTrack: не удалось отключить Sentry, удаляю window.DiscordSentry');
              Reflect.deleteProperty(Function.prototype, 'd');
              Reflect.deleteProperty(window, 'DiscordSentry');
            },
          });
        },
        isBadgeEvent(type, properties) {
          if (gameEvents.has(type)) return true;
          return streamEvents.has(type) && properties?.context === 'stream' && properties.participant_type !== 'receiver';
        },
      },
      {
        name: 'NoTypingAnimation',
        patches: [
          { find: 'dotCycle', replacement: { match: /focused:(\i)/g, replace: (_, focused) => `_focused:${focused}=false` } },
        ],
      },
      {
        name: 'ConsoleJanitor',
        settings: {
          disableLoggers: false, disableSpotifyLogger: true, whitelistedLoggers: 'GatewaySocket; Routing/Utils',
          allowLevel: { error: true, warn: false, trace: false, log: false, info: false, debug: false },
        },
        logAllow: new Set(),
        start() {
          this.logAllow.clear();
          String(S('ConsoleJanitor').whitelistedLoggers ?? this.settings.whitelistedLoggers).split(';').map((x) => x.trim()).forEach((x) => this.logAllow.add(x));
        },
        Noop,
        NoopLogger: () => NoopLogger,
        shouldLog(logger, level) {
          const allow = Object.assign({}, this.settings.allowLevel, S('ConsoleJanitor').allowLevel || {});
          return this.logAllow.has(logger) || allow[level] === true;
        },
        patches: [
          { find: 'The "interpolate" function is deprecated in v10 (use "to" instead)', replacement: { match: /,console.warn\('react-spring: The "interpolate" function is deprecated in v10 \(use "to" instead\)'\)/, replace: '' } },
          { find: 'console.warn("Window state not initialized"', replacement: { match: /console\.warn\("Window state not initialized",\i\),/, replace: '' } },
          { find: 'is not a valid locale.', replacement: [{ match: /\i\.error(?=\(`\$\{\i\} is not a valid locale.`)/, replace: '$self.Noop' }] },
          { find: '"AppCrashedFatalReport: getLastCrash not supported."', replacement: { match: /console\.log(?=\("AppCrashedFatalReport: getLastCrash not supported\."\))/, replace: '$self.Noop' } },
          { find: 'RPCServer:WSS', replacement: { match: /\i\.error\(`Error: \$\{(\i)\.message\}/, replace: '!$1.message.includes("EADDRINUSE")&&$&' } },
          { find: 'Tried getting Dispatch instance before instantiated', replacement: { match: /null==\i&&\i\.warn\("Tried getting Dispatch instance before instantiated"\),/, replace: '' } },
          { find: 'Unable to determine render window for element', replacement: { match: /console\.warn\("Unable to determine render window for element",\i\),/, replace: '' } },
          { find: 'failed to send analytics events', replacement: [{ match: /console\.error\(`\[analytics\] failed to send analytics events query: \$\{\i\}`\)/, replace: '' }] },
          { find: 'Slow dispatch on', replacement: [{ match: /\i\.totalTime>\d+?&&\i\.verbose\([`"]Slow dispatch on.{0,55}\);/, replace: '' }] },
          // Patches Discord generic logger function
          { find: '"file-only"!==', predicate: (s) => s.disableLoggers, replacement: { match: /(?<=&&)(?=console)/, replace: '$self.shouldLog(arguments[0],arguments[1])&&' } },
          { find: '("Spotify")', predicate: (s) => s.disableSpotifyLogger, replacement: { match: /new \i\.\i\("Spotify"\)/, replace: '$self.NoopLogger()' } },
        ],
      },
      {
        // Из BetterSettings перенесены отключение анимаций/задержек и ранняя загрузка. Замена слоя настроек (Layer)
        // и сортировка меню требуют React-компонентов Vencord и не переносились.
        name: 'BetterSettings',
        settings: { disableFade: true, eagerLoad: true },
        patches: [
          {
            find: 'this.renderArtisanalHack()',
            replacement: [
              { match: /createPromise:\(\)=>([^:}]*?),webpackId:"?\d+"?,name:(?!="CollectiblesShop")"[^"]+"/g, replace: '$&,_:$1', predicate: (s) => s.eagerLoad },
            ],
          },
          {
            find: 'minimal:"contentColumnMinimal"',
            replacement: [
              { match: /(?=\(0,\i\.\i\)\((\i),\{from:\{position:"absolute")/, replace: '(_cb=>_cb(void 0,$1))||' },
              { match: /\i\.animated\.div/, replace: '"div"' },
            ],
            predicate: (s) => s.disableFade,
          },
          {
            find: '"data-mana-component":"layer-modal"',
            replacement: [
              { match: /(\i)\.animated\.div(?=,\{"data-mana-component":"layer-modal")/, replace: '"div"' },
              { match: /(?<="data-mana-component":"layer-modal"[^}]*?)style:\i,/, replace: 'style:{},' },
            ],
            predicate: (s) => s.disableFade,
          },
          {
            find: '||"replace"===',
            replacement: [
              { match: /300(?=\*!\i)/g, replace: '0' },
              { match: /(?<=setTimeout\(\(\)=>\i\(\),)300(?=\))/, replace: '0' },
            ],
            predicate: (s) => s.disableFade,
          },
          {
            find: 'handleOpenSettingsContextMenu=',
            replacement: { match: /(?=handleOpenSettingsContextMenu=.{0,100}?null!=\i&&.{0,100}?(await [^};]*?\)\)))/, replace: '_vencordBetterSettingsEagerLoad=(async ()=>$1)();' },
            predicate: (s) => s.eagerLoad,
          },
        ],
      },
      {
        // VolumeBooster (Nuckyz, sadan) — src/plugins/volumeBooster/index.ts. Только патчи для Discord на ПК.
        name: 'VolumeBooster',
        settings: { multiplier: 2 },
        mult() { const m = Number(this.settings.multiplier); return m >= 1 && m <= 5 ? m : 2; },
        patches: [
          // Change the max volume for sliders to allow for values above 200
          {
            find: '.m7TNdF', // #{intl::USER_VOLUME}
            replacement: { match: /(?<=maxValue:)\i\.isPlatformEmbedded\?200:100(?=,)/, replace: '200*$self.mult()' },
          },
          {
            find: 'currentVolume:',
            replacement: { match: /(?<=maxValue:)\i\.\i\?(\d+?):\d+?(?=,)/, replace: (_, higherMaxVolume) => higherMaxVolume + '*$self.mult()' },
          },
          // Prevent Audio Context Settings sync from trying to sync with values above 200, changing them to 200 before we send to Discord
          {
            find: 'AudioContextSettingsMigrated',
            replacement: [
              { match: /(?<=isLocalMute\(\i,\i\),volume:(\i).+?\(0,\i\.\i\)\(\i,\i,\{volume:)\1(?=\}\))/, replace: '$&>200?200:$&' },
              { match: /(?<=Object\.entries\(\i\.localMutes\).+?volume:).+?(?=,)/, replace: '$&>200?200:$&' },
              { match: /(?<=Object\.entries\(\i\.localVolumes\).+?volume:).+?(?=})/, replace: '$&>200?200:$&' },
            ],
          },
          // Prevent the MediaEngineStore from overwriting our LocalVolumes above 200 with the ones the Discord Audio Context Settings sync sends
          {
            find: '="MediaEngineStore",',
            replacement: [
              {
                match: /(\.settings\.audioContextSettings.+?)(\i\[\i\])=(\i\.volume)(.+?setLocalVolume\(\i,).+?\)/,
                replace: (_, rest1, localVolume, syncVolume, rest2) => rest1 + '(' + localVolume + '>200?void 0:' + localVolume + '=' + syncVolume + ')' + rest2 + localVolume + '??' + syncVolume + ')',
              },
            ],
          },
        ],
      },
    ];

    // ---------- Блокировка запросов слежки (своя функция CrystalDiscord) ----------
    // Аналитика (/science), метрики (/metrics) и отчёты об ошибках (Sentry, error-reporting-proxy)
    // не уходят в сеть: запрос сразу «успешно» завершается на месте.
    VC.blocked = 0;
    const BLOCK_RE = /\/api\/v\d+\/(science|metrics)(\/|\?|$)|\/error-reporting-proxy\/|(^|\.)sentry\.io\//;
    const isBlocked = (u) => { try { return BLOCK_RE.test(new URL(String(u), location.href).href); } catch { return false; } };
    if (S('NoTrack').disableAnalytics !== false && S('NoTrack').blockRequests !== false) {
      try {
        const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
        XMLHttpRequest.prototype.open = function (m, u) { this.__cdBlocked = isBlocked(u); return XO.apply(this, arguments); };
        XMLHttpRequest.prototype.send = function () {
          if (!this.__cdBlocked) return XS.apply(this, arguments);
          VC.blocked++;
          const x = this;
          for (const [k, v] of [['readyState', 4], ['status', 204], ['statusText', 'No Content'], ['responseText', ''], ['response', '']]) { try { Object.defineProperty(x, k, { configurable: true, get: () => v }); } catch {} }
          setTimeout(() => { for (const ev of ['readystatechange', 'load', 'loadend']) { try { x.dispatchEvent(new Event(ev)); } catch {} } }, 0);
        };
        const FO = window.fetch;
        window.fetch = function (input, init) {
          const u = input && typeof input === 'object' && 'url' in input ? input.url : input;
          if (isBlocked(u)) { VC.blocked++; return Promise.resolve(new Response(null, { status: 204 })); }
          return FO.apply(this, arguments);
        };
        if (navigator.sendBeacon) { const SB = navigator.sendBeacon.bind(navigator); navigator.sendBeacon = (u, d) => (isBlocked(u) ? (VC.blocked++, true) : SB(u, d)); }
      } catch (e) { say('блокировка запросов: ' + (e && e.message)); }
    }

    // Если запущена официальная сборка Vencord, патчи отдаём её патчеру (Vencord.Plugins.addPatch),
    // а не ставим второй перехват webpack. Её собственный NoTrack обязателен и работает сам.
    const VEN = window.Vencord && window.Vencord.Plugins && typeof window.Vencord.Plugins.addPatch === 'function' ? window.Vencord : null;
    if (VEN) {
      const list = PLUGINS.filter((p) => p.name !== 'NoTrack' && on(p.name));
      let n = 0;
      for (const p of list) {
        p.settings = Object.assign({}, p.settings || {}, S(p.name));
        VC.p[p.name] = p;
        for (const patch of p.patches || []) {
          if (patch.predicate && !patch.predicate(p.settings)) continue;
          const reps = (Array.isArray(patch.replacement) ? patch.replacement : [patch.replacement]).filter((r) => !r.predicate || r.predicate(p.settings)).map((r) => ({ match: r.match, replace: r.replace }));
          if (!reps.length) continue;
          try { VEN.Plugins.addPatch({ find: patch.find, replacement: reps, group: !!patch.group, all: !!patch.all }, 'Crystal' + p.name, 'window.__crystalVC.p.' + p.name); n++; }
          catch (e) { say(p.name + ': патч не принят: ' + (e && e.message)); }
        }
        try { if (p.start) p.start(); } catch (e) { say(p.name + ': ошибка запуска: ' + (e && e.message)); }
      }
      VC.mode = 'vencord';
      VC.pending = () => [];
      say('оптимизация: патчей передано общему патчеру: ' + n + ' (' + list.map((p) => p.name).join(', ') + ')');
      return;
    }
    VC.mode = 'own';

    // NoTrack обязателен (как в Vencord, required: true) — он включён всегда.
    const enabled = PLUGINS.filter((p) => p.name === 'NoTrack' || on(p.name));
    const patches = [];
    for (const p of enabled) {
      p.settings = Object.assign({}, p.settings || {}, S(p.name));
      VC.p[p.name] = p;
      const path = 'window.__crystalVC.p.' + p.name;
      for (const patch of p.patches || []) {
        if (patch.predicate && !patch.predicate(p.settings)) continue;
        const reps = (Array.isArray(patch.replacement) ? patch.replacement : [patch.replacement])
          .filter((r) => !r.predicate || r.predicate(p.settings))
          .map((r) => ({ match: canonicalizeMatch(r.match), replace: canonicalizeReplace(r.replace, path) }));
        if (reps.length) patches.push({ plugin: p.name, find: canonicalizeMatch(patch.find), group: !!patch.group, all: !!patch.all, replacement: reps });
      }
    }
    VC.pending = () => patches.map((x) => x.plugin + ': ' + x.find);

    // ---------- src/webpack/patchWebpack.ts: patchFactory ----------
    function patchFactory(moduleId, originalFactory) {
      if (typeof originalFactory !== 'function' || !patches.length) return originalFactory;
      const originalFactoryCode = String(originalFactory);
      let patchedCode = wrapFactorySource(originalFactoryCode);
      let patchedFactory = originalFactory;
      const patchedBy = new Set();
      for (let i = 0; i < patches.length; i++) {
        const patch = patches[i];
        const moduleMatches = typeof patch.find === 'string'
          ? originalFactoryCode.includes(patch.find)
          : (patch.find.global && (patch.find.lastIndex = 0), patch.find.test(originalFactoryCode));
        if (!moduleMatches) continue;
        const previousPatchedCode = patchedCode, previousPatchedFactory = patchedFactory;
        let shouldRestorePrevious = false;
        for (const replacement of patch.replacement) {
          try {
            if (typeof replacement.match !== 'string' && replacement.match.global) replacement.match.lastIndex = 0;
            const newPatchedCode = patchedCode.replace(replacement.match, replacement.replace);
            if (newPatchedCode === patchedCode) {
              say(patch.plugin + ': замена не сработала (модуль ' + String(moduleId) + '): ' + replacement.match);
              if (patch.group) { shouldRestorePrevious = true; break; }
              continue;
            }
            const pluginsList = [...patchedBy]; if (!patchedBy.has(patch.plugin)) pluginsList.push(patch.plugin);
            const newPatchedSource = '// Webpack Module ' + String(moduleId) + ' - Patched by ' + pluginsList.join(', ') + ' (CrystalDiscord / Vencord)\n' + newPatchedCode + '\n//# sourceURL=file:///WebpackModule' + String(moduleId);
            const newPatchedFactory = (0, eval)(newPatchedSource);
            patchedBy.add(patch.plugin);
            patchedCode = newPatchedCode; patchedFactory = newPatchedFactory;
          } catch (err) {
            say(patch.plugin + ': ошибка замены (модуль ' + String(moduleId) + '): ' + (err && err.message));
            if (patch.group) { shouldRestorePrevious = true; break; }
          }
        }
        if (shouldRestorePrevious) { patchedCode = previousPatchedCode; patchedFactory = previousPatchedFactory; patchedBy.delete(patch.plugin); VC.failed[patch.plugin] = (VC.failed[patch.plugin] || 0) + 1; }
        else if (patchedBy.has(patch.plugin)) VC.applied[patch.plugin] = (VC.applied[patch.plugin] || 0) + 1;
        if (!patch.all) patches.splice(i--, 1);
      }
      if (patchedBy.size) say('пропатчен модуль ' + String(moduleId) + ': ' + [...patchedBy].join(', '));
      return patchedFactory;
    }

    // ---------- Перехват webpack: как в Vencord, через сеттер Function.prototype.m ----------
    const define = (target, p, attributes) => {
      if (Object.hasOwn(attributes, 'value')) attributes.writable = true;
      return Reflect.defineProperty(target, p, Object.assign({ configurable: true, enumerable: true }, attributes));
    };
    let wreq = null, mHits = 0;
    const proxyModules = (instance, originalModules) => define(instance, 'm', {
      value: new Proxy(originalModules, {
        set(target, id, factory, receiver) {
          let f = factory;
          try { f = patchFactory(id, factory); } catch (e) { say('ошибка модуля ' + String(id) + ': ' + (e && e.message)); }
          return Reflect.set(target, id, f, receiver);
        },
      }),
    });
    define(Function.prototype, 'm', {
      enumerable: false,
      set(originalModules) {
        define(this, 'm', { value: originalModules });
        const { stack } = new Error();
        if (++mHits <= 8) say('webpack m: http=' + !!stack?.includes('http') + ' exp=' + String(this).includes('exports:{}') + ' file=' + (stack.match(/\/assets\/(.+?\.js)/)?.[1] || '?') + ' модулей=' + Object.keys(originalModules || {}).length);
        if (!stack?.includes('http') || stack.match(/at \d+? \(/) || !String(this).includes('exports:{}')) return;
        const fileName = stack.match(/\/assets\/(.+?\.js)/)?.[1];
        if (['sentry', 'libdiscore', 'fast-connect'].some((name) => fileName?.toLowerCase()?.includes(name))) return;
        const instance = this;
        define(this, 'p', {
          enumerable: false,
          set(bundlePath) {
            define(this, 'p', { value: bundlePath });
            say('webpack p=' + bundlePath + ' c=' + (this.c != null));
            if (bundlePath !== '/assets/' || /(?:=>|{return)"[^"]+?"[^=]/.exec(String(this.u))) return;
            if (this.c != null) {
              VC.runtimes = VC.runtimes || []; if (!VC.runtimes.includes(this)) VC.runtimes.push(this);
              // основной загрузчик Discord важнее запасного (у запасного в кэше всего ~100 модулей)
              if (wreq == null || VC.wreqIsFallback) { wreq = this; VC.wreq = this; VC.wreqIsFallback = false; say('найден основной webpack Discord'); }
            }
            // уже объявленные модули
            for (const id of Object.keys(originalModules)) {
              try { originalModules[id] = patchFactory(id, originalModules[id]); } catch (e) { say('ошибка модуля ' + id + ': ' + (e && e.message)); }
            }
            // новые модули из подгружаемых чанков
            proxyModules(instance, originalModules);
          },
        });
      },
    });

    // ---------- Запасной способ (как WebpackRequire fallback в Vencord) ----------
    // Если Discord начал загружаться раньше перехвата, находим webpack через свой чанк и патчим модули,
    // которые ещё не запускались, плюс все модули из чанков, которые подгрузятся дальше.
    function fallback() {
      if (wreq) return true;
      const g = window.webpackChunkdiscord_app;
      if (!g || typeof g.push !== 'function') return false;
      let r = null;
      try { g.push([[Symbol('CrystalVencord')], {}, (x) => { r = x; }]); g.pop(); } catch {}
      if (!r || !r.m || !r.c) return false;
      wreq = r; VC.wreq = r; VC.wreqIsFallback = true;
      VC.runtimes = VC.runtimes || []; if (!VC.runtimes.includes(r)) VC.runtimes.push(r);
      const mods = r.m; let n = 0;
      for (const id of Object.keys(mods)) {
        if (r.c[id]) continue; // уже запущен — изменить нельзя
        try { const f = patchFactory(id, mods[id]); if (f !== mods[id]) { mods[id] = f; n++; } } catch {}
      }
      proxyModules(r, mods);
      say('webpack найден запасным способом, модулей: ' + Object.keys(mods).length + ', уже запущено: ' + Object.keys(r.c).length + ', пропатчено сейчас: ' + n);
      return true;
    }
    VC.fallback = fallback;
    {
      let tries = 0;
      const ft = setInterval(() => { if (wreq || ++tries > 240 || fallback()) clearInterval(ft); }, 250);
    }

    // ---------- startAt: Init ----------
    for (const p of enabled) { try { if (p.start) p.start(); } catch (e) { say(p.name + ': ошибка запуска: ' + (e && e.message)); } }

    // ---------- flux: подписка на события Discord ----------
    const fluxPlugins = enabled.filter((p) => p.flux);
    if (fluxPlugins.length) {
      let tries = 0;
      const t = setInterval(() => {
        if (++tries > 240) { clearInterval(t); say('flux: FluxDispatcher не найден'); return; }
        // ищем во всех известных загрузчиках модулей: основной Discord может быть не тем, что нашёлся первым
        const all = [wreq, ...(VC.runtimes || []), ...((window.__crystalWreqs || []))].filter((r, i, a) => r && r.c && a.indexOf(r) === i);
        if (!all.length) return;
        let disp = null;
        for (const rt of all) {
        for (const id in rt.c) {
          const ex = rt.c[id] && rt.c[id].exports;
          if (!ex || typeof ex !== 'object') continue;
          let vals = [ex, ex.default, ex.Z, ex.h];
          try { for (const k of Object.getOwnPropertyNames(ex)) { try { vals.push(ex[k]); } catch {} } } catch {}
          for (const v of vals) {
            // FluxDispatcher: dispatch/subscribe/unsubscribe и одна из служебных частей (у Discord они со временем переименовываются)
            if (v && typeof v === 'object' && typeof v.dispatch === 'function' && typeof v.subscribe === 'function' && typeof v.unsubscribe === 'function' &&
              (v._actionHandlers || v._subscriptions || v._interceptors || typeof v.isDispatching === 'function' || typeof v.wait === 'function' || typeof v.register === 'function' || typeof v.addInterceptor === 'function')) { disp = v; break; }
          }
          if (disp) break;
        }
        if (disp) break;
        }
        if (!disp) return;
        clearInterval(t);
        for (const p of fluxPlugins) for (const [ev, fn] of Object.entries(p.flux)) {
          try { disp.subscribe(ev, fn.bind(p)); } catch (e) { say(p.name + ': flux ' + ev + ': ' + (e && e.message)); }
        }
        say('flux: подписки подключены');
      }, 250);
    }
    say('оптимизация: свой движок запущен: ' + enabled.map((p) => p.name).join(', '));
  }

  // Код в основной мир страницы — синхронно, чтобы он встал раньше кода Discord.
  // webFrame.executeJavaScript асинхронный и может опоздать, поэтому он только запасной вариант.
  const runMain = (code) => {
    if (contextBridge.executeInMainWorld) { contextBridge.executeInMainWorld({ func: (c) => { (0, eval)(c); }, args: [code] }); return Promise.resolve(); }
    return webFrame.executeJavaScript(code);
  };
  // ---------- Запуск Vencord до загрузки кода Discord ----------
  // Сначала пробуем настоящий Vencord (официальная сборка, скачанная loader.js). Если её ещё нет —
  // работает перенесённая выше оптимизация (crystalVencordMain).
  let vcReal = false;
  try {
    const boot = null; // Vencord из мода убран в 1.33.0 — работает только своя оптимизация CrystalDiscord
    if (boot && boot.js) {
      const inv = (ch, ...a) => ipcRenderer.invoke('crystaldiscord:' + ch, ...a);
      // VencordNative — тот же набор функций, что даёт preload самого Vencord (src/VencordNative.ts)
      contextBridge.exposeInMainWorld('VencordNative', {
        themes: {
          uploadTheme: async () => { throw new Error('uploadTheme is WEB only'); },
          deleteTheme: async () => { throw new Error('deleteTheme is WEB only'); },
          getThemesList: async () => [],
          getThemeData: async () => undefined,
          getSystemValues: async () => ({}),
          openFolder: () => inv('vc-open-folder'),
        },
        updater: {
          getRepo: async () => ({ ok: true, value: 'https://github.com/Vendicated/Vencord' }),
          getUpdates: async () => ({ ok: true, value: [] }),
          fetchUpdate: async () => ({ ok: true, value: false }),
          applyUpdate: async () => ({ ok: true, value: false }),
        },
        settings: {
          get: () => ipcRenderer.sendSync('crystaldiscord:vc-settings-get'),
          set: (settings) => inv('vc-settings-set', settings),
          openFolder: () => inv('vc-open-folder'),
        },
        quickCss: {
          get: () => inv('vc-quickcss-get'),
          set: (css) => inv('vc-quickcss-set', css),
          addChangeListener: () => {},
          addThemeChangeListener: () => {},
          openFile: () => inv('vc-open-folder'),
          openEditor: () => inv('vc-open-folder'),
          getEditorTheme: () => 'vs-dark',
        },
        native: {
          getVersions: () => ({ ...process.versions }),
          supportsWindowsMaterial: () => false,
          openExternal: (url) => inv('vc-open-external', url),
          getRendererCss: () => inv('vc-css'),
          onRendererCssUpdate: () => {},
        },
        csp: {
          isDomainAllowed: async () => false,
          removeOverride: async () => false,
          requestAddOverride: async () => 'cancelled',
        },
        pluginHelpers: {},
      });
      // Сборка начинается с "use strict";var Vencord=... — в строгом eval переменная Vencord осталась бы локальной,
      // а пропатченный код Discord обращается к глобальному Vencord (из-за этого в 1.21–1.22 был пустой экран).
      // Поэтому сразу после сборки делаем её глобальной и собираем ошибки для страховки.
      try { runMain('window.__crystalVCErrors=[];addEventListener("error",function(e){try{if(window.__crystalVCErrors.length<20)window.__crystalVCErrors.push(String(e.message)+" @"+String(e.filename||"").slice(-60)+":"+e.lineno)}catch(_){}});'); } catch {}
      try { runMain(boot.js + '\n;globalThis.Vencord=Vencord;\n//# sourceURL=CrystalDiscord/Vencord/renderer.js'); }
      catch (e) { try { ipcRenderer.send('crystaldiscord:log', 'vencord: ошибка запуска: ' + (e && (e.stack || e.message))); } catch {} }
      vcReal = true;
      try { ipcRenderer.send('crystaldiscord:log', 'vencord: запущена официальная сборка'); } catch {}
    }
  } catch (e) { try { ipcRenderer.send('crystaldiscord:log', 'vencord: мост не создан: ' + (e && e.message)); } catch {} }
  try {
    const vcCfg = ipcRenderer.sendSync('crystaldiscord:get-vencord') || {};
    try { runMain('(' + crystalVencordMain.toString() + ')(' + JSON.stringify(vcCfg) + ')'); }
    catch (e) { try { ipcRenderer.send('crystaldiscord:log', 'vencord inject failed: ' + (e && e.message)); } catch {} }
    // отчёт о патчах — в журнал мода
    let vcSent = 0;
    const vcFlush = () => webFrame.executeJavaScript('(()=>{const v=window.__crystalVC;return v?{r:v.report.slice(),a:v.applied,f:v.failed,p:v.pending(),b:v.blocked||0,m:v.mode}:null})()').then((v) => {
      if (!v) return;
      for (const line of v.r.slice(vcSent)) ipcRenderer.send('crystaldiscord:log', '[опт] ' + line);
      vcSent = v.r.length;
      window.__crystalVCState = v;
    }).catch(() => {});
    setTimeout(vcFlush, 8000); setTimeout(vcFlush, 30000); setInterval(vcFlush, 120000);
  } catch (e) { try { ipcRenderer.send('crystaldiscord:log', 'vencord start failed: ' + (e && e.message)); } catch {} }
  // Страховка: если через 25 с с Vencord интерфейс Discord так и не появился — выключаем сборку и перезагружаем окно
  if (vcReal) setTimeout(() => {
    const appPage = /^\/(app|channels|login|activity)/.test(location.pathname);
    const ui = document.querySelector('[class*="sidebar"], [class*="guilds"], nav[aria-label], [class*="authBox"], [class*="loginButton"]');
    if (!appPage || ui) return;
    webFrame.executeJavaScript('(()=>{try{return "Vencord="+(typeof window.Vencord)+"; ошибки: "+(window.__crystalVCErrors||[]).join(" | ")}catch(e){return e.message}})()')
      .catch(() => 'нет данных')
      .then((info) => {
        try { ipcRenderer.send('crystaldiscord:vc-failed', 'интерфейс не загрузился за 25 с; ' + info); } catch {}
        setTimeout(() => location.reload(), 500);
      });
  }, 25000);
  // Состояние настоящего Vencord — в журнал через 15 с
  if (vcReal) setTimeout(() => {
    webFrame.executeJavaScript('(()=>{try{const V=window.Vencord;if(!V)return "window.Vencord нет";const P=V.Plugins&&V.Plugins.plugins||{};const on=Object.keys(P).filter(n=>V.Plugins.isPluginEnabled&&V.Plugins.isPluginEnabled(n));return "работает, включено плагинов: "+on.length+" ("+on.join(", ")+")"+((window.__crystalVCErrors||[]).length?"; ошибки: "+window.__crystalVCErrors.join(" | "):"")}catch(e){return "ошибка: "+e.message}})()')
      .then((r) => ipcRenderer.send('crystaldiscord:log', 'vencord: ' + r)).catch(() => {});
  }, 15000);
  window.addEventListener('error', (e) => { try { if (/ResizeObserver loop/.test(String(e.message))) return; /* безобидное предупреждение браузера, только засоряет журнал */ ipcRenderer.send('crystaldiscord:log', 'page error: ' + e.message + ' @' + e.lineno); } catch {} });
  const VERSION = '1.43.0';
  const CRYSTAL_IMG = 'data:image/png;base64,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';

  // ---------- Настройки ----------
  const DEFAULTS = {
    mods: { readAll: true },
    opt: {},
    plugins: {},
    lang: 'ru',
    plugProfiles: {},
    look: { on: false, preset: '', deep: true, c: {} },
    gemAlways: true,
    eco: { freeze: false, mode: 'light', delay: 15, wake: 10, lowPriority: true, gc: true, throttle: 6 },
    textRules: '!shrug => ¯\\_(ツ)_/¯\n!tableflip => (╯°□°）╯︵ ┻━┻\n!unflip => ┬─┬ ノ( ゜-゜ノ)\n!lenny => ( ͡° ͜ʖ ͡°)',
    themes: {},
    customCss: '',
    safeMode: false,
    updateUrl: '',
    autoCheck: false,
    autoUpdate: true,
    profile: { accent: '', nameColor: '', nameGlow: false, avatarBorder: '', avatarShape: 'default', panelBg: '' },
    pluginData: {},
    rpc: true,
    typing: { font: true, fontId: 'crystal', caret: true, caretMs: 60, caretColor: '#ffffff', sound: true, vol: 35, style: 'soft' },
    boost: { freeMemory: true, lightRender: false, noAnimations: false },
  };
  let cfg = JSON.parse(JSON.stringify(DEFAULTS));
  let plugins = [];
  let themes = [];
  let updateInfo = null;
  let viewOn = false;
  let linkOn = false;
  let copyOn = false;

  // Патч сети в основном мире страницы: блокирует «печатает…» и запросы аналитики. Выполняется как текст в странице.
  function netPatch() {
    if (window.__crystalNet) return;
    window.__crystalNet = true;
    const F = (window.__crystalFlags = window.__crystalFlags || {});
    const typingRe = /\/api\/v\d+\/channels\/\d+\/typing(\?|$)/;
    const trackRe = /\/api\/v\d+\/(science|track)(\?|$)/;
    const sendRe = /\/api\/v\d+\/channels\/\d+\/messages(\?|$)/;
    const blocked = (u) => {
      u = String(u || '');
      return (F.silentTyping && typingRe.test(u)) || (F.noTrack && trackRe.test(u)) || (F.noCrash && /sentry\.io/.test(u));
    };
    const trackParam = /^(utm_[a-z_]+|fbclid|gclid|yclid|mc_eid|igshid|ref_src)$/i;
    const cleanLinks = (text) => text.replace(/https?:\/\/[^\s<>]+/g, (m) => {
      try {
        const u = new URL(m);
        let ch = false;
        for (const k of Array.from(u.searchParams.keys())) if (trackParam.test(k)) { u.searchParams.delete(k); ch = true; }
        return ch ? u.href : m;
      } catch (e) { return m; }
    });
    // Перепись тела отправляемого сообщения (только JSON-тело обычного сообщения)
    const rewrite = (url, method, body) => {
      try {
        if (String(method || 'GET').toUpperCase() !== 'POST' || typeof body !== 'string' || !sendRe.test(String(url))) return body;
        if (!(F.textRules || F.cleanUrls || F.noReplyPing)) return body;
        const o = JSON.parse(body);
        if (!o || typeof o !== 'object') return body;
        let ch = false;
        if (typeof o.content === 'string') {
          let c = o.content;
          if (F.textRules) c = c.split(/(\s+)/).map((t) => (Object.prototype.hasOwnProperty.call(F.textRules, t) ? F.textRules[t] : t)).join('');
          if (F.cleanUrls) c = cleanLinks(c);
          if (c !== o.content) { o.content = c; ch = true; }
        }
        if (F.noReplyPing && o.message_reference) {
          o.allowed_mentions = Object.assign({}, o.allowed_mentions, { replied_user: false });
          ch = true;
        }
        return ch ? JSON.stringify(o) : body;
      } catch (e) { return body; }
    };
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      try {
        const u = typeof input === 'string' ? input : (input && input.url) || String(input);
        if (blocked(u)) return Promise.resolve(new Response(null, { status: 204 }));
        if (init && typeof init.body === 'string') {
          const nb = rewrite(u, init.method, init.body);
          if (nb !== init.body) { init = Object.assign({}, init, { body: nb }); return origFetch.call(this, input, init); }
        }
      } catch (e) {}
      return origFetch.apply(this, arguments);
    };
    const xo = XMLHttpRequest.prototype.open, xs = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { this.__ecm = m; this.__ecu = u; return xo.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function (body) {
      if (blocked(this.__ecu)) {
        const x = this;
        setTimeout(function () {
          try {
            [['readyState', 4], ['status', 204], ['statusText', 'No Content'], ['responseText', ''], ['response', '']]
              .forEach(function (kv) { Object.defineProperty(x, kv[0], { value: kv[1], configurable: true }); });
            x.dispatchEvent(new Event('readystatechange'));
            x.dispatchEvent(new ProgressEvent('load'));
            x.dispatchEvent(new ProgressEvent('loadend'));
          } catch (e) {}
        }, 0);
        return;
      }
      return xs.call(this, rewrite(this.__ecu, this.__ecm, body));
    };
  }
  try { webFrame.executeJavaScript('(' + netPatch.toString() + ')()').catch(() => {}); } catch {}

  // Сверхэкономия: по сигналу загрузчика очищаем кэш картинок и стилей страницы
  let modUpdated = '';
  try {
    ipcRenderer.on('crystaldiscord:mod-updated', (_e, ver) => {
      modUpdated = String(ver || '');
      try { toast(tx('CrystalDiscord обновлён до ' + modUpdated + '. Перезапусти Discord, чтобы включить новую версию.', 'CrystalDiscord updated to ' + modUpdated + '. Restart Discord to use it.')); } catch {}
      try { render(); } catch {}
    });
  } catch {}

  // Перехват загрузчиков модулей Discord (webpack). Должен выполниться до скриптов Discord:
  // так косметика находит настоящие хранилища пользователей и запросы к магазину.
  function wreqHook() {
    if (window.__crystalWreqs) return;
    const list = (window.__crystalWreqs = []);
    try {
      // Если перехват уже поставил Vencord, не затираем его, а вызываем следом (иначе Vencord не увидит модули Discord).
      const prev = Object.getOwnPropertyDescriptor(Function.prototype, 'm');
      Object.defineProperty(Function.prototype, 'm', {
        configurable: true,
        enumerable: false,
        set(v) {
          if (prev && typeof prev.set === 'function') prev.set.call(this, v);
          else Object.defineProperty(this, 'm', { value: v, configurable: true, enumerable: true, writable: true });
          try { if (v && typeof v === 'object' && /exports/.test(Function.prototype.toString.call(this))) list.push(this); } catch (e) {}
        },
      });
    } catch (e) {}
  }
  try {
    if (contextBridge.executeInMainWorld) contextBridge.executeInMainWorld({ func: wreqHook });
    else webFrame.executeJavaScript('(' + wreqHook.toString() + ')()').catch(() => {});
  } catch { try { webFrame.executeJavaScript('(' + wreqHook.toString() + ')()').catch(() => {}); } catch {} }

  // Сервер синхронизации косметики, встроенный в мод: у всех, кто поставил CrystalDiscord, он один и тот же.
  // Впиши сюда адрес своего сервера (crystal-cos-server.js), например 'https://crystal-cos.onrender.com'.
  const COS_SERVER = 'https://crystal-cos-server.onrender.com';

  // Считает живые дорожки микрофона и экрана: по ним фоновый режим понимает, что идёт звонок
  function mediaPatch() {
    if (window.__crystalMedia) return;
    const live = new Set();
    const md = navigator.mediaDevices;
    if (!md) return;
    ['getUserMedia', 'getDisplayMedia'].forEach((k) => {
      const orig = md[k];
      if (typeof orig !== 'function') return;
      md[k] = function () {
        return orig.apply(this, arguments).then((st) => { try { st.getTracks().forEach((t) => live.add(t)); } catch (e) {} return st; });
      };
    });
    window.__crystalMedia = () => {
      let n = 0;
      Array.from(live).forEach((t) => { if (t.readyState === 'live') n++; else live.delete(t); });
      return n;
    };
  }
  try { webFrame.executeJavaScript('(' + mediaPatch.toString() + ')()').catch(() => {}); } catch {}

  function parseRules(txt) {
    const map = {};
    String(txt || '').split(/\r?\n/).forEach((line) => {
      const i = line.indexOf('=>');
      if (i < 1) return;
      const k = line.slice(0, i).trim(), v = line.slice(i + 2).trim();
      if (k && !/\s/.test(k)) map[k] = v;
    });
    return map;
  }

  let clockTimer = null;
  function tickClock(show) {
    let el = document.getElementById('ec-clock');
    if (!show) {
      if (el) el.remove();
      if (clockTimer) { clearInterval(clockTimer); clockTimer = null; }
      return;
    }
    if (!document.body) return;
    if (!el) { el = h('div', { id: 'ec-clock' }); document.body.append(el); }
    const upd = () => { el.textContent = new Date().toLocaleTimeString(cfg.lang === 'en' ? 'en-GB' : 'ru-RU', { hour: '2-digit', minute: '2-digit' }); };
    upd();
    if (!clockTimer) clockTimer = setInterval(upd, 15000);
  }

  function applyFeatures() {
    const off = !!cfg.safeMode;
    const on = (id) => !off && MODS.some((m) => m.id === id) && !!cfg.mods[id];
    viewOn = on('viewIcons'); linkOn = on('emojiLink'); copyOn = on('quickCopy');
    try {
      webFrame.executeJavaScript('window.__crystalFlags=Object.assign(window.__crystalFlags||{},' + JSON.stringify({
        silentTyping: on('silentTyping'), noTrack: on('noTrack'), noCrash: on('noCrashReports'),
        textRules: on('textReplace') ? parseRules(cfg.textRules) : null,
        cleanUrls: on('clearUrls'), noReplyPing: on('noReplyPing'),
      }) + ')').catch(() => {});
    } catch {}
    try { tickClock(on('clock')); } catch {}
    try { readAllButton(on('readAll')); } catch (e) { L('readAll: ' + (e && e.message)); }
    // Плагины могут оставить строку диагностики в <html data-cd-diag> — пишем её в журнал мода
    if (!window.__cdDiag) { window.__cdDiag = 1; let last = ''; setInterval(() => { const d = document.documentElement.getAttribute('data-cd-diag') || ''; if (d && d !== last) { last = d; L('diag: ' + d.slice(0, 6000)); } }, 2000); }
  }

  function merge(base, extra) {
    const out = { ...base };
    for (const k in extra) {
      const b = base[k];
      out[k] = b && typeof b === 'object' && !Array.isArray(b) ? merge(b, extra[k] || {}) : extra[k];
    }
    return out;
  }
  let saveTimer;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => ipcRenderer.invoke('crystaldiscord:set-config', cfg).catch(() => {}), 300);
  }

  // ---------- Стили ----------
  // Стили мода (и темы) живут в отдельном контейнере в конце <html>, ПОСЛЕ <head>. Discord всё время дописывает
  // в <head> свои файлы стилей (их сотни), и при равной силе правил побеждает то, что стоит в документе позже.
  // Раньше наши стили лежали в <head> и проигрывали Discord: у тем пропадал фон и часть оформления.
  function styleBox() {
    let box = document.getElementById('crystaldiscord-styles');
    const root = document.documentElement;
    if (!root) return null;
    if (!box) { box = document.createElement('crystaldiscord-styles'); box.id = 'crystaldiscord-styles'; box.style.display = 'none'; }
    if (box.parentNode !== root) root.appendChild(box);
    return box;
  }
  function setStyle(id, css) {
    const key = 'crystaldiscord-style-' + id;
    let el = document.getElementById(key);
    if (!css) { if (el) el.remove(); return; }
    const box = styleBox();
    if (!box) return;
    if (!el || el.parentNode !== box) {
      if (el) el.remove();
      el = document.createElement('style');
      el.id = key;
      box.appendChild(el);
    }
    el.textContent = css;
  }

  // API для плагинов (доступно как window.CrystalDiscord)
  contextBridge.exposeInMainWorld('CrystalDiscord', {
    version: VERSION,
    netFetch: (url, opts) => ipcRenderer.invoke('crystaldiscord:net-fetch', String(url), opts && typeof opts === 'object' ? JSON.parse(JSON.stringify(opts)) : {}),
    addStyle: (id, css) => setStyle('plugin-' + String(id), String(css)),
    removeStyle: (id) => setStyle('plugin-' + String(id), ''),
    // Данные плагинов: хранятся в config.json (cfg.pluginData[имя])
    getData: (name) => {
      const v = (cfg.pluginData || {})[String(name)];
      return v == null ? null : JSON.parse(JSON.stringify(v));
    },
    setData: (name, val) => {
      const s = JSON.stringify(val == null ? null : val);
      if (s.length > 200000) throw new Error('plugin data too big');
      if (!cfg.pluginData || typeof cfg.pluginData !== 'object') cfg.pluginData = {};
      cfg.pluginData[String(name)] = JSON.parse(s);
      save();
    },
    // Синхронизация косметики с друзьями (запрос делает loader.js, а не страница)
    cosServer: () => COS_SERVER,
    vipChanged: (v) => { try { const nv = !!v; if (isVip !== nv) { isVip = nv; render(); } } catch {} },
    cosSync: (op, payload) => ipcRenderer.invoke('crystaldiscord:cos-sync', String(op), payload && typeof payload === 'object' ? JSON.parse(JSON.stringify(payload)) : {}),
    // Свои аватары и баннеры: загрузка файла на хостинг и получение картинки (запросы делает loader.js)
    mediaUpload: (bytes, kind) => ipcRenderer.invoke('crystaldiscord:media-upload', new Uint8Array(bytes), String(kind)),
    mediaGet: (url) => ipcRenderer.invoke('crystaldiscord:media-get', String(url)),
    log: (...m) => { try { ipcRenderer.send('crystaldiscord:log', 'cos: ' + m.map(String).join(' ').slice(0, 480)); } catch {} },
  });

  // ---------- Встроенные моды и оптимизации ----------
  // 40 встроенных плагинов удалены в 1.21.0: вместо них — плагины Vencord (VC_PLUGINS ниже).
  const MODS = [
    { id: 'readAll', name: 'Прочитать всё', tag: 'Интерфейс', pop: true, css: '',
      desc: 'Кнопка «Прочитать всё» слева над списком серверов: одним нажатием отмечает прочитанными все сообщения на всех серверах, в ветках и в личных сообщениях.' },
  ];
  // для «Паузы анимаций вне фокуса»: отмечаем, когда окно Discord не в фокусе
  window.addEventListener('blur', () => { try { document.documentElement.classList.add('ec-unfocused'); } catch {} });
  window.addEventListener('focus', () => { try { document.documentElement.classList.remove('ec-unfocused'); } catch {} });



  // ---------- Плагин «Прочитать всё»: кнопка слева над списком серверов ----------
  // Сама отметка «прочитано» делается в основном мире страницы (readAllMain): там доступны хранилища Discord.
  // Кнопка и мод общаются через событие на document и атрибут data-cd-readall у <html>.
  let raTimer = null;
  const raText = () => (cfg.lang === 'en' ? 'Read all' : 'Прочитать всё');
  function readAllButton(enabled) {
    if (!enabled) {
      clearInterval(raTimer); raTimer = null;
      const old = document.getElementById('cd-readall'); if (old) old.remove();
      return;
    }
    const b0 = document.getElementById('cd-readall'); if (b0) { const t = b0.querySelector('span'); if (t && !b0.classList.contains('busy')) t.textContent = raText(); }
    if (raTimer) return;
    const place = () => {
      const home = document.querySelector('[data-list-item-id="guildsnav___home"]');
      const sc = home && home.closest('[class*="scroller"]');
      if (!sc) return;
      let top = home; while (top.parentElement && top.parentElement !== sc) top = top.parentElement;
      let el = document.getElementById('cd-readall');
      if (el && el.parentElement === sc && el.previousElementSibling === top) return;
      if (!el) {
        el = document.createElement('div'); el.id = 'cd-readall';
        const btn = document.createElement('button'); btn.type = 'button';
        const span = document.createElement('span'); span.textContent = raText(); btn.append(span);
        btn.addEventListener('click', () => readAllNow(el));
        el.append(btn);
      }
      sc.insertBefore(el, top.nextSibling);
    };
    place();
    raTimer = setInterval(place, 1500);
  }
  function readAllNow(el) {
    if (el.classList.contains('busy')) return;
    const span = el.querySelector('span');
    el.classList.add('busy'); span.textContent = '…';
    const root = document.documentElement; root.removeAttribute('data-cd-readall');
    document.dispatchEvent(new Event('crystal-readall'));
    const t0 = Date.now();
    const done = (ok, label) => { el.classList.remove('busy'); el.classList.toggle('done', ok); span.textContent = label; setTimeout(() => { el.classList.remove('done'); span.textContent = raText(); }, 1800); };
    const wait = setInterval(() => {
      const r = root.getAttribute('data-cd-readall');
      if (!r && Date.now() - t0 < 5000) return;
      clearInterval(wait);
      if (r && r.startsWith('ok:')) {
        const n = +r.slice(3) || 0;
        done(true, '✓');
        toast(n ? (cfg.lang === 'en' ? 'Marked as read: ' + n + ' channels' : 'Прочитано каналов: ' + n) : (cfg.lang === 'en' ? 'Everything is already read' : 'Всё уже прочитано'));
      } else {
        done(false, raText());
        L('readAll: ' + (r || 'нет ответа'));
        toast(cfg.lang === 'en' ? 'Could not mark messages as read' : 'Не удалось отметить сообщения прочитанными');
      }
    }, 100);
  }
  function readAllMain() {
    if (window.__crystalReadAll) return;
    window.__crystalReadAll = true;
    let legacy = null;
    const runtimes = () => {
      const out = (window.__crystalWreqs || []).filter((r) => typeof r === 'function' && r.c);
      if (!legacy) { const ch = window.webpackChunkdiscord_app; if (ch && ch.push) { try { ch.push([[Symbol('crystalReadAll')], {}, (r) => { legacy = r; }]); ch.pop(); } catch {} } }
      if (legacy && legacy.c && !out.includes(legacy)) out.push(legacy);
      return out;
    };
    const vals = (ex) => { const v = [ex]; if (ex && (typeof ex === 'object' || typeof ex === 'function')) for (const k of Object.getOwnPropertyNames(ex)) { try { const x = ex[k]; if (x && x !== ex) v.push(x); } catch {} } return v; };
    const WANT = ['ReadStateStore', 'GuildStore', 'GuildChannelStore', 'ChannelStore', 'ActiveJoinedThreadsStore'];
    let S = {};
    function find() {
      const got = {};
      for (const r of runtimes()) for (const id in r.c) {
        const ex = r.c[id] && r.c[id].exports;
        if (!ex || (typeof ex !== 'object' && typeof ex !== 'function')) continue;
        for (const v of vals(ex)) {
          try {
            if (v && typeof v === 'object' && typeof v.getName === 'function' && typeof v.addChangeListener === 'function') { const n = v.getName(); if (WANT.includes(n) && !got[n]) got[n] = v; }
            else if (!got.disp && v && typeof v === 'object' && typeof v.dispatch === 'function' && typeof v.subscribe === 'function' && typeof v.unsubscribe === 'function') got.disp = v;
          } catch {}
        }
      }
      if (!got.disp && got.ReadStateStore && got.ReadStateStore._dispatcher) got.disp = got.ReadStateStore._dispatcher;
      return got;
    }
    async function readAll() {
      if (!S.ReadStateStore || !S.disp || !S.GuildStore) S = find();
      const RS = S.ReadStateStore, GS = S.GuildStore, GCS = S.GuildChannelStore, CS = S.ChannelStore, AT = S.ActiveJoinedThreadsStore;
      if (!RS || !S.disp) throw new Error('не найдены хранилища Discord: ' + Object.keys(S).join(','));
      const ids = new Set();
      const add = (c) => { const id = c && ((c.channel && c.channel.id) || c.id); if (id) ids.add(String(id)); };
      if (GS && GCS) {
        for (const gid of Object.keys(GS.getGuilds() || {})) {
          const g = GCS.getChannels(gid) || {};
          for (const k of ['SELECTABLE', 'VOCAL']) (g[k] || []).forEach(add);
          if (AT && AT.getActiveJoinedThreadsForGuild) {
            const t = AT.getActiveJoinedThreadsForGuild(gid) || {};
            for (const per of Object.values(t)) for (const th of Object.values(per || {})) add(th && (th.channel || th));
          }
        }
      }
      if (CS && CS.getSortedPrivateChannels) (CS.getSortedPrivateChannels() || []).forEach(add);
      const channels = [];
      for (const id of ids) {
        try {
          if (!RS.hasUnread(id) && !(RS.getMentionCount && RS.getMentionCount(id))) continue;
          const m = RS.lastMessageId(id);
          if (m) channels.push({ channelId: id, messageId: m, readStateType: 0 });
        } catch {}
      }
      if (channels.length) await S.disp.dispatch({ type: 'BULK_ACK', context: 'APP', channels });
      return channels.length;
    }
    document.addEventListener('crystal-readall', () => {
      const root = document.documentElement;
      readAll().then((n) => root.setAttribute('data-cd-readall', 'ok:' + n)).catch((e) => root.setAttribute('data-cd-readall', 'err:' + String((e && e.message) || e).slice(0, 200)));
    });
  }

  // ---------- Профиль (только локально, видно лишь тебе) ----------
  const col = (v) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : '');
  function profileCss(p) {
    const own = 'section[class*="panels"]';
    const accent = col(p.accent), name = col(p.nameColor), border = col(p.avatarBorder), bg = col(p.panelBg);
    let css = '';
    if (accent) {
      css += `:root,.theme-dark,.theme-light,.theme-darker,.theme-midnight{--brand-500:${accent}!important;--brand-560:${accent}!important;--brand-experiment:${accent}!important;--brand-experiment-560:${accent}!important;--text-link:${accent}!important}`;
    }
    if (name) {
      css += `${own} [class*="nameTag"] *,${own} [class*="panelTitleContainer"] *{color:${name}!important}`;
      if (p.nameGlow) css += `${own} [class*="nameTag"] *,${own} [class*="panelTitleContainer"] *{text-shadow:0 0 8px ${name}!important}`;
    }
    const radius = { round: '50%', square: '4px', squircle: '30%' }[p.avatarShape];
    if (radius || border) {
      css += `${own} [class*="avatarWrapper"]{${radius ? `border-radius:${radius}!important;overflow:hidden!important;` : ''}${border ? `outline:2px solid ${border}!important;outline-offset:2px!important;` : ''}}`;
    }
    if (bg) css += `${own}{background:${bg}!important}`;
    return css;
  }

  // ---------- Встроенные темы (best-effort: Discord меняет имена переменных, поэтому покрываем и старые, и новые) ----------
  const THEMES_BUILTIN = []; // встроенные Ruby Black и AMOLED Black убраны: вместо них каталог тем с GitHub

  // ---------- Движок темы «как у Nitro»: красит весь Discord через его переменные ----------
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  function hex2rgb(x) {
    x = String(x || '').replace('#', '');
    if (x.length === 3) x = x.split('').map((c) => c + c).join('');
    const n = parseInt(x, 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const rgb2hex = (r, g, b) => '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  function rgb2hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    let hh = 0, sat = 0;
    const l = (mx + mn) / 2;
    if (mx !== mn) {
      const d = mx - mn;
      sat = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      hh = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
      hh /= 6;
    }
    return [hh, sat, l];
  }
  function hsl2rgb(hh, sat, l) {
    const f = (p, q, t) => {
      if (t < 0) t += 1; if (t > 1) t -= 1;
      return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
    };
    if (sat === 0) return [l * 255, l * 255, l * 255].map(Math.round);
    const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat, p = 2 * l - q;
    return [f(p, q, hh + 1 / 3), f(p, q, hh), f(p, q, hh - 1 / 3)].map((v) => Math.round(v * 255));
  }
  function shade(hex, dl) {
    const [r, g, b] = hex2rgb(hex);
    const [hh, sat, l] = rgb2hsl(r, g, b);
    return rgb2hex(...hsl2rgb(hh, sat, clamp(l + dl, 0, 1)));
  }
  function mixHex(a, b, t) {
    const x = hex2rgb(a), y = hex2rgb(b);
    return rgb2hex(x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t);
  }
  const lum = (hex) => { const [r, g, b] = hex2rgb(hex); return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; };
  const rgba = (hex, a) => { const [r, g, b] = hex2rgb(hex); return `rgba(${r},${g},${b},${a})`; };

  const LOOK_PRESETS = {
    'Crystal': { accent: '#9b7bf0', bg: '#0e0c13', side: '#09080d', deep: '#050408', card: '#15151a', text: '#ececf2' },
    'Discord': { accent: '#5865f2', bg: '#313338', side: '#2b2d31', deep: '#1e1f22', card: '#383a40', text: '#dbdee1' },
    'Полночь': { accent: '#7b9bff', bg: '#101528', side: '#0b1020', deep: '#070b17', card: '#172038', text: '#dfe6ff' },
    'Неон': { accent: '#ff2e93', bg: '#14081c', side: '#0e0614', deep: '#08030d', card: '#1f0f2b', text: '#ffe6f4' },
    'Лес': { accent: '#6fd49a', bg: '#101c15', side: '#0b150f', deep: '#070e0a', card: '#17271d', text: '#e0f2e6' },
    'Мягкая': { accent: '#c5a8ee', bg: '#25222f', side: '#1d1b26', deep: '#15141c', card: '#2e2b3a', text: '#e8e4f2' },
    'Океан': { accent: '#3fb8f0', bg: '#0b1b26', side: '#08141c', deep: '#050d13', card: '#112a3a', text: '#def2fb' },
    'Закат': { accent: '#ff8a5c', bg: '#1d1315', side: '#150d0f', deep: '#0e0809', card: '#2a1b1e', text: '#fbe9e2' },
    'Роза': { accent: '#f48fb1', bg: '#1d1a24', side: '#16131c', deep: '#0f0d14', card: '#28232f', text: '#f6e6ee' },
    'Моно': { accent: '#dcdcdc', bg: '#141414', side: '#0e0e0e', deep: '#080808', card: '#1e1e1e', text: '#eeeeee' },
    'Аметист': { accent: '#a56bff', bg: '#150f22', side: '#0f0a19', deep: '#090610', card: '#20172f', text: '#ece4fb' },
    'Золото': { accent: '#e6b84a', bg: '#17140e', side: '#100e09', deep: '#0a0906', card: '#231e14', text: '#f5ecd4' },
  };

  // Из нескольких выбранных цветов получаем все нужные оттенки
  function lookPalette(c) {
    c = c || {};
    const accent = c.accent || '#9b7bf0';
    const bg = c.bg || '#0e0c13';
    const dark = lum(bg) < 0.5;
    const side = c.side || shade(bg, dark ? -0.03 : -0.04);
    const deep = c.deep || shade(side, dark ? -0.03 : -0.04);
    const card = c.card || shade(bg, 0.045);
    const text = c.text || (dark ? '#e6e6ee' : '#1e1f22');
    const muted = c.muted || mixHex(text, bg, 0.45);
    const link = c.link || (lum(accent) < 0.25 ? shade(accent, 0.2) : accent);
    return { dark, accent, bg, side, deep, card, text, muted, link, strong: shade(text, dark ? 0.08 : -0.08), onAccent: lum(accent) > 0.55 ? '#111111' : '#ffffff' };
  }

  const LK_NAMES = {
    deep: 'background-tertiary background-base-lowest bg-base-tertiary',
    side: 'background-secondary background-secondary-alt background-base-lower bg-base-secondary background-mobile-secondary',
    bg: 'background-primary background-base-low bg-base-primary chat-background chat-background-default bg-overlay-chat background-mobile-primary',
    card: 'background-floating background-surface-high channeltextarea-background deprecated-quickswitcher-input-background input-background bg-surface-raised bg-surface-overlay background-modal',
    text: 'text-normal text-default text-primary header-primary interactive-hover interactive-active',
    muted: 'text-muted text-subtle header-secondary channels-default interactive-normal interactive-muted',
  };
  const LK_STATIC = new Set(['background-surface-higher', 'background-surface-highest', 'background-accent', 'text-strong', 'text-link', 'text-link-hover', 'brand-experiment', 'brand-500', 'brand-560', 'brand-530', 'brand-600', 'brand-400', 'brand-360',
    'background-modifier-hover', 'background-modifier-active', 'background-modifier-selected', 'background-modifier-accent', 'background-mod-subtle', 'background-mod-normal', 'background-mod-strong', 'bg-mod-faint', 'bg-mod-subtle', 'bg-mod-strong',
    'border-subtle', 'border-normal', 'border-strong', 'scrollbar-thin-thumb', 'scrollbar-auto-thumb', 'scrollbar-thin-track', 'scrollbar-auto-track', 'control-brand-foreground', 'control-brand-foreground-new', 'button-filled-brand-background', 'mention-foreground', 'mention-background']
    .concat(Object.values(LK_NAMES).join(' ').split(' ')).map((n) => '--' + n));

  // Дополнительные переменные, найденные в самом Discord (глубокий режим)
  let deepVars = null, deepTries = 0;
  const LK_SKIP = /brand|accent|danger|success|warning|positive|negative|critical|status|mention|link|green|red|yellow|orange|blue|purple|pink|teal|gradient|shadow|opacity|radius|font|size|spacing|width|height|index|elevation|stroke|badge|premium|nitro|boost|spotify|twitch|youtube|focus|scrim|backdrop|white|black|guild|avatar|custom-/i;
  function lkRole(n) {
    if (!/^--(background|bg|chat|input|channeltextarea|modal|card|embed|header|text|interactive|channels|border|popout|textarea|surface)/.test(n)) return null;
    if (/(modifier|mod-|hover|active|selected|pressed)/.test(n) && /(background|bg|interactive-background)/.test(n)) return 'mod';
    if (/^--border/.test(n)) return 'border';
    if (/^--(header-primary|text-(normal|default|strong|primary)|interactive-(normal|hover|active))/.test(n)) return 'text';
    if (/^--(header-secondary|text-(muted|subtle|secondary|tertiary|low)|channels-default|interactive-muted)/.test(n)) return 'muted';
    if (!/^--(background|bg|chat|input|channeltextarea|modal|card|embed|popout|textarea|surface)/.test(n)) return null;
    if (/(lowest|tertiary)/.test(n)) return 'deep';
    if (/(secondary|lower)/.test(n)) return 'side';
    if (/(floating|raised|overlay|high|elevated|input|textarea|popout|modal|card|embed)/.test(n)) return 'card';
    if (/(primary|low|base|chat|default)/.test(n)) return 'bg';
    return null;
  }
  function discoverVars() {
    if (deepVars) return deepVars;
    const root = document.documentElement;
    if (!root || !document.body) return null;
    const names = new Set();
    const stack = [];
    for (const sh of Array.from(document.styleSheets)) { try { stack.push(sh.cssRules); } catch {} }
    let guard = 0;
    while (stack.length && guard++ < 200000) {
      const list = stack.pop();
      for (const r of Array.from(list)) {
        if (r.cssRules && !r.selectorText) { stack.push(r.cssRules); continue; }
        const sel = r.selectorText;
        if (!r.style || !sel || !/(theme-|:root|^html)/.test(sel)) continue;
        for (let i = 0; i < r.style.length; i++) { const n = r.style[i]; if (n.startsWith('--')) names.add(n); }
      }
    }
    deepTries++;
    if (names.size < 40) { if (deepTries >= 4) deepVars = []; return null; }
    const st = document.getElementById('crystaldiscord-style-look');
    if (st) st.disabled = true;
    const cs = getComputedStyle(root);
    const probe = document.createElement('i');
    document.body.appendChild(probe);
    const out = [];
    for (const n of names) {
      if (LK_STATIC.has(n) || LK_SKIP.test(n)) continue;
      const role = lkRole(n);
      if (!role) continue;
      const raw = cs.getPropertyValue(n).trim();
      if (!raw) continue;
      probe.style.color = ''; probe.style.color = raw;
      if (!probe.style.color) continue;
      const m = getComputedStyle(probe).color.match(/rgba?\(([^)]+)\)/);
      if (!m) continue;
      const pr = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number);
      out.push({ n, role, a: pr.length > 3 ? pr[3] : 1 });
    }
    probe.remove();
    if (st) st.disabled = false;
    deepVars = out;
    return out;
  }

  function lookCss(c, deep) {
    const P = lookPalette(c);
    const v = {};
    const put = (names, val) => names.split(' ').forEach((n) => { if (n) v['--' + n] = val; });
    for (const role of Object.keys(LK_NAMES)) put(LK_NAMES[role], P[role]);
    put('background-surface-higher', shade(P.card, 0.02));
    put('background-surface-highest', shade(P.card, 0.045));
    put('background-accent', shade(P.card, 0.03));
    put('text-strong', P.strong);
    put('text-link text-link-hover', P.link);
    put('brand-experiment brand-500 control-brand-foreground control-brand-foreground-new button-filled-brand-background', P.accent);
    put('brand-560', shade(P.accent, -0.06)); put('brand-600', shade(P.accent, -0.1)); put('brand-530', shade(P.accent, -0.03));
    put('brand-400', shade(P.accent, 0.08)); put('brand-360', shade(P.accent, 0.14));
    put('mention-foreground', P.link); put('mention-background', rgba(P.accent, 0.18));
    put('background-modifier-hover background-mod-subtle bg-mod-faint', rgba(P.text, 0.05));
    put('background-modifier-active background-mod-normal bg-mod-subtle', rgba(P.text, 0.09));
    put('background-modifier-selected background-mod-strong bg-mod-strong', rgba(P.text, 0.13));
    put('background-modifier-accent border-subtle', rgba(P.text, 0.07));
    put('border-normal', rgba(P.text, 0.11)); put('border-strong', rgba(P.text, 0.17));
    const thumb = mixHex(P.accent, P.bg, 0.6);
    put('scrollbar-thin-thumb scrollbar-auto-thumb', thumb);
    put('scrollbar-thin-track scrollbar-auto-track', 'transparent');
    if (deep && deepVars) {
      for (const d of deepVars) {
        let val;
        if (d.role === 'mod') val = rgba(P.text, d.a < 1 ? clamp(d.a, 0.03, 0.2) : 0.08);
        else if (d.role === 'border') val = rgba(P.text, d.a < 1 ? clamp(d.a, 0.04, 0.2) : 0.1);
        else val = d.a < 0.99 ? rgba(P[d.role], d.a) : P[d.role];
        v[d.n] = val;
      }
    }
    const decl = Object.keys(v).map((k) => `${k}:${v[k]}!important`).join(';');
    return `:root,html,html[class],body,[class*="theme-"]{${decl};color-scheme:${P.dark ? 'dark' : 'light'}}` +
      `html,body,#app-mount{background:${P.deep}!important}` +
      `::selection{background:${rgba(P.accent, 0.35)}}`;
  }

  const cssThemeOn = () => themes.some((t) => cfg.themes[t.file]);
  function applyLook() {
    const L = cfg.look;
    // CSS-тема сама задаёт все цвета, поэтому «Цвета» на это время отключаются, иначе они перекрывают тему
    setStyle('look', !cfg.safeMode && L && L.on && !cssThemeOn() ? lookCss(L.c, L.deep !== false) : '');
  }
  function refreshDeep() {
    try { if (cfg.look && cfg.look.on && cfg.look.deep !== false && discoverVars()) applyLook(); } catch (e) { L('deep discover failed: ' + (e && e.message)); }
  }

  // Оптимизация: освобождать память в фоне — через 2 минуты после сворачивания очищаем кэш картинок
  let fmTimer = null;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(fmTimer);
    if (!document.hidden || cfg.safeMode || (cfg.boost || {}).freeMemory === false) return;
    fmTimer = setTimeout(() => { try { webFrame.clearCache(); L('оптимизация: кэш картинок очищен в фоне'); } catch {} }, 120000);
  });
  // Режим экономии памяти: каждые 3 минуты и через 30 секунд после сворачивания — уборка мусора JS и кэша картинок
  let msTimer = null, msHide = null;
  const memSweep = (why) => {
    try { webFrame.clearCache(); } catch {}
    try { webFrame.executeJavaScript('typeof gc==="function"&&gc()').catch(() => {}); } catch {}
    if (why) L('память: уборка (' + why + ')');
  };
  function applyMemSaver() {
    const on = !!cfg.memSaver && !cfg.safeMode;
    if (on && !msTimer) msTimer = setInterval(() => memSweep(''), 180000);
    if (!on && msTimer) { clearInterval(msTimer); msTimer = null; }
  }
  document.addEventListener('visibilitychange', () => {
    clearTimeout(msHide);
    if (document.hidden && cfg.memSaver && !cfg.safeMode) msHide = setTimeout(() => memSweep('Discord свёрнут'), 30000);
  });
  function applyStyles() {
    const off = !!cfg.safeMode;
    for (const m of MODS) setStyle('mod-' + m.id, !off && cfg.mods[m.id] ? m.css : '');
    for (const k of ['noAnimations', 'noBlur', 'noShadows', 'lazyMessages']) setStyle('opt-' + k, '');
    // Оптимизация: лёгкая отрисовка и режим без анимаций
    const B = cfg.boost || {};
    setStyle('boost-light', !off && B.lightRender ? '*,*::before,*::after{backdrop-filter:none!important;-webkit-backdrop-filter:none!important}'
      + '[class*="layer"],[class*="popout"],[class*="menu_"],[class*="modal"],[class*="tooltip"],[class*="elevation"]{box-shadow:none!important}' : '');
    setStyle('boost-noanim', !off && B.noAnimations ? '*,*::before,*::after{animation-duration:.001ms!important;animation-delay:0s!important;animation-iteration-count:1!important;transition-duration:.001ms!important;transition-delay:0s!important;scroll-behavior:auto!important}' : '');
    setStyle('profile', ''); // старое оформление панели профиля убрано
    for (const t of THEMES_BUILTIN) setStyle('theme-' + t.id, !off && cfg.themes[t.id] ? t.css : '');
    for (const t of themes) setStyle('theme-file-' + t.file, !off && cfg.themes[t.file] ? (t.built != null ? t.built : t.source) : '');
    setStyle('custom', !off && cfg.customCss ? cfg.customCss : '');
    applyLook();
    applyFeatures();
    applyTyping();
    try { applyMemSaver(); } catch {}
  }

  // ---------- Набор текста: шрифт как в Endcord, плавный курсор, звук клавиш ----------
  const EC_FONT = '"Barlow","Bahnschrift","Segoe UI",system-ui,sans-serif'; // тот же набор шрифтов, что у меню Endcord
  const TY = () => Object.assign({ font: true, fontId: 'crystal', caret: true, caretMs: 60, caretColor: '#ffffff', sound: true, vol: 35, style: 'soft' }, cfg.typing || {});
  // Шрифты на выбор. Встроенные — бесплатные шрифты с кириллицей (лицензия SIL OFL), скачиваются один раз.
  // Свои шрифты: файлы TTF/OTF/WOFF/WOFF2 в папке fonts, в списке они идут как 'file:имя'.
  const FONT_CHOICES = [
    ['crystal', 'CrystalDiscord', ''],
    ['discord', 'Обычный Discord', ''],
    ['pixel', 'Пиксельный (как в Minecraft)', 'PixelifySans.ttf'],
    ['epic', 'Эпичный (в стиле Dota 2)', 'Forum.ttf'],
    ['arcade', 'Аркадный (8-бит)', 'PressStart2P.ttf'],
    ['gamer', 'Геймерский (в стиле CS)', 'RussoOne.ttf'],
    ['glitch', 'Глитч', 'RubikGlitch.ttf'],
    ['soft', 'Мягкий и круглый', 'Comfortaa.ttf'],
  ];
  let fontFiles = [];
  const fontLoaded = new Map(); // id → 'ok' | 'loading' | 'fail'
  const fontFam = (id) => 'CDFont-' + id.replace(/[^\w-]/g, '_');
  function fontStack(T) {
    const id = T.font === false ? 'discord' : (T.fontId || 'crystal');
    if (id === 'discord') return '';
    if (id === 'crystal') return EC_FONT;
    if (fontLoaded.get(id) === 'ok') return '"' + fontFam(id) + '",' + EC_FONT;
    if (!fontLoaded.has(id)) loadFont(id);
    return fontLoaded.get(id) === 'fail' ? EC_FONT : '';
  }
  async function loadFont(id) {
    fontLoaded.set(id, 'loading');
    try {
      const b = FONT_CHOICES.find((x) => x[0] === id);
      const file = b ? b[2] : id.startsWith('file:') ? id.slice(5) : '';
      if (!file) throw new Error('нет файла');
      const bytes = await ipcRenderer.invoke('crystaldiscord:font-get', file, !!b);
      if (!bytes || !bytes.byteLength) throw new Error('файл не загрузился');
      // Шрифт из байтов: так его не блокирует защита страницы Discord (CSP)
      const ff = new FontFace(fontFam(id), bytes.buffer ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : bytes, { weight: '100 900' });
      await ff.load(); document.fonts.add(ff);
      fontLoaded.set(id, 'ok');
    } catch (e) { fontLoaded.set(id, 'fail'); L('шрифт ' + id + ': ' + (e && e.message)); try { toast('Шрифт не загрузился: ' + (e && e.message || e), true); } catch {} }
    applyTyping();
  }
  // Размер шрифта. Discord считает размеры текста от размера шрифта страницы (rem) и сам ставит его прямо на <html>,
  // поэтому ставим своё значение туда же с !important и возвращаем, если Discord его перезапишет.
  let fsWant = 100, fsObs = null, fsOrig = null;
  function fsPut() {
    const de = document.documentElement; if (!de) return;
    if (fsWant === 100) {
      if (fsOrig !== null) { if (fsOrig) de.style.setProperty('font-size', fsOrig.v, fsOrig.p); else de.style.removeProperty('font-size'); fsOrig = null; }
      return;
    }
    const want = (16 * fsWant / 100).toFixed(2) + 'px';
    if (fsOrig === null) { const v = de.style.getPropertyValue('font-size'); fsOrig = v ? { v, p: de.style.getPropertyPriority('font-size') } : ''; }
    if (de.style.getPropertyValue('font-size') !== want || de.style.getPropertyPriority('font-size') !== 'important') de.style.setProperty('font-size', want, 'important');
  }
  function applyFontSize(v) {
    fsWant = v; fsPut();
    if (!fsObs && document.documentElement) {
      fsObs = new MutationObserver(() => { if (fsWant !== 100) fsPut(); });
      fsObs.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    }
  }
  function applyTyping() {
    const T = TY(), off = !!cfg.safeMode;
    const FONT = off ? '' : fontStack(T);
    setStyle('typing-font', FONT
      ? `:root,.theme-dark,.theme-light,.theme-darker,.theme-midnight{--font-primary:${FONT}!important;--font-display:${FONT}!important;--font-headline:${FONT}!important}` +
        `body{font-family:${FONT}!important}`
      : '');
    // Меню мода всегда фирменным шрифтом, что бы ни было выбрано для Discord
    setStyle('menu-font', `#ec-root,#ec-root *:not(code):not(pre):not(.ec-ta):not(.ec-pre),#ec-set-panel,#ec-set-panel *:not(code):not(pre):not(.ec-ta):not(.ec-pre){font-family:${EC_FONT}!important}`);
    // Размер шрифта: весь Discord считает размеры от размера шрифта страницы (rem), поэтому меняем его
    applyFontSize(off ? 100 : Math.max(70, Math.min(160, Number(T.fontSize) || 100)));
    const ms = Math.max(0, Math.min(400, Number(T.caretMs) || 0));
    const col = /^#[0-9a-f]{6}$/i.test(T.caretColor || '') ? T.caretColor : '#ffffff';
    setStyle('typing-caret', !off && T.caret
      ? `#ec-caret{position:fixed;left:0;top:0;width:2px;border-radius:2px;background:${col};pointer-events:none;z-index:99999;display:none;will-change:transform;transition:transform ${ms}ms ease,height ${ms}ms ease}` +
        `#ec-caret.blink{animation:ec-caret-blink 1s ease-in-out infinite}@keyframes ec-caret-blink{0%,100%{opacity:1}50%{opacity:0}}` +
        `[data-slate-editor]{caret-color:transparent!important}`
      : '');
    if (off || !T.caret) { const c = document.getElementById('ec-caret'); if (c) c.style.display = 'none'; }
  }

  // Плавный курсор: свой курсор вместо системного, плавно «доезжает» до новой буквы (идея как у SmoothType в Endcord)
  let caretEl = null, caretRaf = 0, caretIdle = 0;
  function placeCaret() {
    caretRaf = 0;
    const T = TY();
    if (!document.body) return;
    if (!caretEl || !caretEl.isConnected) { caretEl = document.createElement('div'); caretEl.id = 'ec-caret'; document.body.appendChild(caretEl); }
    const c = caretEl;
    const ae = document.activeElement;
    const ed = ae && ae.closest ? ae.closest('[data-slate-editor]') : null;
    if (cfg.safeMode || !T.caret || !ed) { c.style.display = 'none'; return; }
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount) { c.style.display = 'none'; return; }
    const r = sel.getRangeAt(0).cloneRange(); r.collapse(false);
    let rect = r.getClientRects()[0], x;
    if (rect && rect.height) x = rect.right;
    else {
      const n = r.startContainer, e = n && (n.nodeType === 3 ? n.parentElement : n);
      rect = e && e.getBoundingClientRect ? e.getBoundingClientRect() : null;
      x = rect ? rect.left : 0;
    }
    if (!rect || !rect.height) { c.style.display = 'none'; return; }
    c.style.display = 'block';
    c.style.transform = 'translate(' + x + 'px,' + rect.top + 'px)';
    c.style.height = rect.height + 'px';
    c.classList.remove('blink');
    clearTimeout(caretIdle);
    caretIdle = setTimeout(() => c.classList.add('blink'), 700); // мигает, когда перестал печатать
  }
  const queueCaret = () => { if (!caretRaf) caretRaf = requestAnimationFrame(placeCaret); };
  for (const ev of ['selectionchange', 'focusin', 'focusout', 'input', 'keyup', 'click']) document.addEventListener(ev, queueCaret, true);
  window.addEventListener('scroll', queueCaret, true);
  window.addEventListener('resize', queueCaret);

  // Звук набора: мягкий щелчок генерируется на лету (WebAudio), без файлов
  let actx = null;
  function typeSound(kind, force) {
    const T = TY();
    if (!force && (cfg.safeMode || !T.sound)) return;
    const vol = Math.max(0, Math.min(100, Number(T.vol) || 0)) / 100;
    if (!vol) return;
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      if (actx.state === 'suspended') actx.resume();
      const t = actx.currentTime;
      const st = T.style;
      if (String(st).startsWith('file:')) { playFileSound(st.slice(5), vol); return; }
      if (st !== 'soft') { if (soundFiles.length) { playFileSound(soundFiles[0], vol); return; } }
      const mul = kind === 'space' ? 0.8 : kind === 'back' ? 0.7 : kind === 'enter' ? 0.6 : 1;
      const base = (st === 'bubble' ? 520 : st === 'key' ? 1700 : 330) * mul * (0.94 + Math.random() * 0.12);
      const o = actx.createOscillator(), g = actx.createGain(), lp = actx.createBiquadFilter();
      o.type = st === 'key' ? 'square' : 'sine';
      o.frequency.setValueAtTime(base, t);
      if (st === 'bubble') o.frequency.exponentialRampToValueAtTime(base * 1.8, t + 0.06);
      else o.frequency.exponentialRampToValueAtTime(base * 0.6, t + 0.05);
      lp.type = 'lowpass'; lp.frequency.value = st === 'key' ? 4000 : 2200;
      const peak = (st === 'key' ? 0.05 : 0.22) * vol, len = st === 'key' ? 0.035 : 0.09;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(lp); lp.connect(g); g.connect(actx.destination);
      o.start(t); o.stop(t + len + 0.03);
    } catch {}
  }
  // Свои звуки из папки sounds. 'file:*' — случайный из всех своих звуков на каждую букву
  let soundFiles = [];
  const sndCache = new Map(); // имя → AudioBuffer | 'loading' | 'fail'
  async function playFileSound(name, vol) {
    if (name === '*') { if (!soundFiles.length) return; name = soundFiles[Math.floor(Math.random() * soundFiles.length)]; }
    let b = sndCache.get(name);
    if (b === 'loading' || b === 'fail') return;
    if (!b) {
      sndCache.set(name, 'loading');
      try {
        const bytes = await ipcRenderer.invoke('crystaldiscord:sound-get', name);
        if (!bytes || !bytes.byteLength) throw new Error('файл не найден');
        b = await actx.decodeAudioData(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
        sndCache.set(name, b);
      } catch (e) { sndCache.set(name, 'fail'); try { toast('Звук «' + name + '» не открылся: ' + ((e && e.message) || e)); } catch {} return; }
    }
    const src = actx.createBufferSource(), g = actx.createGain();
    src.buffer = b; g.gain.value = vol * 1.6;
    src.connect(g); g.connect(actx.destination); src.start();
  }
  // Мемные звуки: все созданы на лету синтезом, похожи по духу на игровые, но это не записи из игр
  let noiseBuf = null;
  function noise(ctx) {
    if (!noiseBuf) { noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const n = ctx.createBufferSource(); n.buffer = noiseBuf; return n;
  }
  function env(ctx, t, peak, att, len) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + att); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(ctx.destination); return g;
  }
  function tone(ctx, t, type, f0, f1, peak, len, att, dest) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + len * 0.9);
    const g = env(ctx, t, peak, att || 0.003, len); if (dest) { g.disconnect(); g.connect(dest); }
    o.connect(g); o.start(t); o.stop(t + len + 0.05);
  }
  function burst(ctx, t, ftype, freq, q, peak, len, sweepTo) {
    const n = noise(ctx), f = ctx.createBiquadFilter(); f.type = ftype; f.frequency.setValueAtTime(freq, t); f.Q.value = q || 0.7;
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + len);
    const g = env(ctx, t, peak, 0.002, len); n.connect(f); f.connect(g); n.start(t, Math.random() * 0.5); n.stop(t + len + 0.05);
  }
  const rnd = (a) => 1 + (Math.random() - 0.5) * a;
  const MEME_GAIN = { awp: 0.3, hit: 0.6, crit: 0.7, coin: 2.2, headshot: 0.8, bonk: 0.8, boom: 0.2, horn: 1.8, quack: 2.2, buzzer: 1.1, ping: 0.8, slide: 1.1, bloop: 1, jump: 2, explode: 0.25 }; // чтобы все звуки были примерно одной громкости
  const MEME_SOUNDS = {
    // металлический «дзынь» хедшота
    headshot: (c, t, v) => { const p = rnd(0.06); tone(c, t, 'sine', 2350 * p, 0, 0.16 * v, 0.32); tone(c, t, 'sine', 3530 * p, 0, 0.07 * v, 0.22); tone(c, t, 'triangle', 5900 * p, 0, 0.03 * v, 0.1); burst(c, t, 'highpass', 3000, 0.7, 0.12 * v, 0.02); },
    // глухой удар, как по мобу в Minecraft
    hit: (c, t, v) => { const p = rnd(0.15); tone(c, t, 'sine', 190 * p, 70 * p, 0.45 * v, 0.13); burst(c, t, 'lowpass', 900 * p, 0.8, 0.35 * v, 0.07, 200); tone(c, t, 'square', 95 * p, 60 * p, 0.05 * v, 0.06); },
    // крит: удар + россыпь искр
    crit: (c, t, v) => { MEME_SOUNDS.hit(c, t, v * 0.8); for (let i = 0; i < 4; i++) { const tt = t + 0.02 + i * 0.025; tone(c, tt, 'sine', (2400 + i * 450) * rnd(0.1), 0, 0.05 * v, 0.06); } burst(c, t + 0.01, 'bandpass', 6000, 2, 0.1 * v, 0.12); },
    // выстрел снайперской винтовки (как АВП): хлопок, бас и короткое эхо
    awp: (c, t, v) => { burst(c, t, 'lowpass', 7000, 0.5, 0.55 * v, 0.35, 300); tone(c, t, 'sine', 120, 38, 0.6 * v, 0.4); burst(c, t + 0.09, 'lowpass', 1500, 0.5, 0.12 * v, 0.4, 250); burst(c, t, 'highpass', 2500, 0.7, 0.25 * v, 0.03); },
    // хитмаркер: короткий сухой тик
    hitmarker: (c, t, v) => { burst(c, t, 'bandpass', 3800 * rnd(0.1), 3, 0.5 * v, 0.03); tone(c, t, 'square', 1900 * rnd(0.05), 0, 0.03 * v, 0.025); },
    // пиу-пиу
    laser: (c, t, v) => { tone(c, t, 'sawtooth', 1700 * rnd(0.15), 220, 0.06 * v, 0.15); tone(c, t, 'sine', 1750 * rnd(0.15), 240, 0.12 * v, 0.15); },
    // монетка
    coin: (c, t, v) => { tone(c, t, 'square', 988, 0, 0.05 * v, 0.07); tone(c, t + 0.07, 'square', 1319, 0, 0.05 * v, 0.28); },
    // «боньк»
    bonk: (c, t, v) => { const p = rnd(0.1); tone(c, t, 'triangle', 620 * p, 300 * p, 0.3 * v, 0.18); burst(c, t, 'bandpass', 1200, 1.5, 0.15 * v, 0.03); },
    // глубокий «БУМ» в духе мемного vine boom
    boom: (c, t, v) => { tone(c, t, 'sine', 90, 42, 0.9 * v, 0.7, 0.005); tone(c, t, 'triangle', 180, 60, 0.25 * v, 0.35); burst(c, t, 'lowpass', 400, 0.7, 0.4 * v, 0.25, 80); },
    // дудка (эйрхорн)
    horn: (c, t, v) => { for (const f of [415, 523, 622]) { tone(c, t, 'sawtooth', f * rnd(0.02), f * 0.98, 0.05 * v, 0.28, 0.01); } },
    // кря
    quack: (c, t, v) => { const p = rnd(0.12); const o = c.createOscillator(), f = c.createBiquadFilter(), g = env(c, t, 0.25 * v, 0.01, 0.16); o.type = 'sawtooth'; o.frequency.setValueAtTime(520 * p, t); o.frequency.exponentialRampToValueAtTime(380 * p, t + 0.15); f.type = 'bandpass'; f.frequency.setValueAtTime(1100, t); f.frequency.exponentialRampToValueAtTime(700, t + 0.15); f.Q.value = 4; o.connect(f); f.connect(g); o.start(t); o.stop(t + 0.2); },
    // «неправильно!» — зуммер
    buzzer: (c, t, v) => { tone(c, t, 'square', 120, 0, 0.08 * v, 0.22, 0.005); tone(c, t, 'square', 127, 0, 0.06 * v, 0.22, 0.005); },
    // пинг-уведомление
    ping: (c, t, v) => { tone(c, t, 'sine', 1320 * rnd(0.04), 0, 0.2 * v, 0.35); tone(c, t + 0.05, 'sine', 1980 * rnd(0.04), 0, 0.08 * v, 0.3); },
    // свисток вверх
    slide: (c, t, v) => { tone(c, t, 'sine', 500 * rnd(0.2), 1600, 0.15 * v, 0.2, 0.01); },
    // пузырь «бульк»
    bloop: (c, t, v) => { tone(c, t, 'sine', 300 * rnd(0.2), 900, 0.3 * v, 0.08); },
    // ретро-прыжок
    jump: (c, t, v) => { tone(c, t, 'square', 260 * rnd(0.1), 780, 0.05 * v, 0.14); },
    // взрыв
    explode: (c, t, v) => { burst(c, t, 'lowpass', 2500, 0.5, 0.6 * v, 0.6, 60); tone(c, t, 'sine', 70, 30, 0.5 * v, 0.5); },
  };
  document.addEventListener('keydown', (e) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    const tg = e.target;
    if (!tg || !tg.closest || !tg.closest('[data-slate-editor]')) return; // только поле сообщений Discord
    const kind = e.key === ' ' ? 'space' : (e.key === 'Backspace' || e.key === 'Delete') ? 'back' : e.key === 'Enter' ? 'enter' : (e.key && e.key.length === 1 ? 'char' : null);
    if (kind) typeSound(kind);
  }, true);

  // ---------- Плагины из папки ----------
  // ---------- Запуск плагинов-файлов ----------
  // Поддерживаются два формата:
  //  1) плагины CrystalDiscord — обычный код с объектом CrystalDiscord (см. plugins/hello.js);
  //  2) плагины BetterDiscord (*.plugin.js) — module.exports = class { start(){} stop(){} } и вызовы BdApi.
  // Хост работает в основном мире страницы. BdApi здесь — упрощённая совместимая версия: стили, данные,
  // уведомления, Patcher, поиск модулей webpack, React. Плагины, которым нужны библиотеки
  // (ZeresPluginLibrary, BDFDB) или доступ к файлам, не запустятся — мод сообщит об этом.
  function crystalPluginHost() {
    if (window.__crystalPluginHost) return;
    const CD = window.CrystalDiscord || {};
    const running = {};

    // --- webpack ---
    const wreq = () => {
      try { const V = window.Vencord; if (V && V.Webpack && V.Webpack.wreq && V.Webpack.wreq.c) return V.Webpack.wreq; } catch {}
      const list = window.__crystalWreqs || [];
      let best = null;
      for (const r of list) if (r && r.c && (!best || Object.keys(r.c).length > Object.keys(best.c).length)) best = r;
      return best;
    };
    const exportsOf = (m) => { const e = m && m.exports; return e; };
    function getModule(filter, opts) {
      const o = Object.assign({ first: true, defaultExport: true, searchExports: false }, opts || {});
      const r = wreq(); if (!r) return o.first ? undefined : [];
      const out = [];
      for (const id in r.c) {
        const ex = exportsOf(r.c[id]);
        if (!ex || ex === window) continue;
        const cands = [];
        if (typeof ex === 'object' || typeof ex === 'function') {
          cands.push(ex);
          if (o.defaultExport && ex.default) cands.push(ex.default);
          if (o.searchExports && typeof ex === 'object') for (const k in ex) { try { const v = ex[k]; if (v && v !== ex) cands.push(v); } catch {} }
        }
        for (const c of cands) {
          let ok = false; try { ok = !!filter(c, r.c[id], id); } catch {}
          if (ok) { if (o.first) return c; out.push(c); break; }
        }
      }
      return o.first ? undefined : out;
    }
    const Filters = {
      byKeys: (...keys) => (m) => m && keys.every((k) => { try { return k in Object(m); } catch { return false; } }),
      byStrings: (...strs) => (m) => { try { const s = typeof m === 'function' ? Function.prototype.toString.call(m) : ''; return !!s && strs.every((x) => s.includes(x)); } catch { return false; } },
      byStoreName: (name) => (m) => { try { return m && typeof m.getName === 'function' && m.getName() === name; } catch { return false; } },
      byPrototypeKeys: (...keys) => (m) => { try { return m && m.prototype && keys.every((k) => k in m.prototype); } catch { return false; } },
      combine: (...fs) => (m, mod, id) => fs.every((f) => f(m, mod, id)),
      // исходный код модуля (как в BetterDiscord 1.11+): строки или регулярки должны найтись в коде фабрики модуля
      bySource: (...searches) => (m, mod, id) => { try { const r = wreq(); const src = r && r.m && r.m[id] ? Function.prototype.toString.call(r.m[id]) : ''; return !!src && searches.every((x) => (x instanceof RegExp ? x.test(src) : src.includes(x))); } catch { return false; } },
      byRegex: (re) => (m) => { try { return typeof m === 'function' && re.test(Function.prototype.toString.call(m)); } catch { return false; } },
      byDisplayName: (name) => (m) => !!m && m.displayName === name,
      byComponentType: (f) => (m) => { try { return !!m && f(m.type); } catch { return false; } },
      not: (f) => (...a) => !f(...a),
    };
    Filters.byProps = Filters.byKeys;
    Filters.byPrototypeFields = Filters.byPrototypeKeys;
    Filters.byCode = Filters.byStrings;
    const lastArgOpts = (args) => (args.length && typeof args[args.length - 1] === 'object' && !Array.isArray(args[args.length - 1]) ? [args.slice(0, -1), args[args.length - 1]] : [args, {}]);
    const Webpack = {
      Filters,
      getModule,
      getModules: (f, o) => getModule(f, Object.assign({}, o, { first: false })),
      getByKeys: (...a) => { const [k, o] = lastArgOpts(a); return getModule(Filters.byKeys(...k), o); },
      getByStrings: (...a) => { const [k, o] = lastArgOpts(a); return getModule(Filters.byStrings(...k), Object.assign({ searchExports: true }, o)); },
      getByPrototypeKeys: (...a) => { const [k, o] = lastArgOpts(a); return getModule(Filters.byPrototypeKeys(...k), o); },
      getStore: (name) => getModule(Filters.byStoreName(name), { searchExports: true }),
      getBulk: (...qs) => qs.map((q) => getModule(q.filter, q)),
      waitForModule: (filter, opts) => new Promise((res) => {
        let n = 0; const t = setInterval(() => { const m = getModule(filter, opts); if (m || ++n > 600) { clearInterval(t); res(m); } }, 100);
      }),
      get modules() { const r = wreq(); return r ? r.m : {}; },
      get require() { return wreq(); },
    };
    Webpack.getByProps = Webpack.getByKeys;
    Webpack.getAllByKeys = (...a) => { const [k, o] = lastArgOpts(a); return getModule(Filters.byKeys(...k), Object.assign({}, o, { first: false })); };
    Webpack.getAllByProps = Webpack.getAllByKeys;
    Webpack.getAllByStrings = (...a) => { const [k, o] = lastArgOpts(a); return getModule(Filters.byStrings(...k), Object.assign({ searchExports: true }, o, { first: false })); };
    Webpack.getByRegex = (re, o) => getModule(Filters.byRegex(re), Object.assign({ searchExports: true }, o));
    Webpack.getByDisplayName = (n, o) => getModule(Filters.byDisplayName(n), Object.assign({ searchExports: true }, o));
    // модуль по исходному коду — отдаём весь объект экспорта
    const toSourceFilter = (f) => (typeof f === 'function' ? f : Filters.bySource(...[].concat(f)));
    function moduleExportsBy(filter) {
      const r = wreq(); if (!r) return undefined;
      for (const id in r.c) { const ex = r.c[id] && r.c[id].exports; if (!ex || ex === window) continue; try { if (filter(ex, r.c[id], id)) return ex; } catch {} }
      return undefined;
    }
    Webpack.getBySource = (...a) => { const [srcs, o] = lastArgOpts(a); const strs = srcs.filter((x) => typeof x === 'string' || x instanceof RegExp); return moduleExportsBy(Filters.bySource(...strs)); };
    Webpack.getAllBySource = (...a) => { const [srcs] = lastArgOpts(a); const f = Filters.bySource(...srcs); const r = wreq(); const out = []; if (r) for (const id in r.c) { const ex = r.c[id] && r.c[id].exports; try { if (ex && f(ex, r.c[id], id)) out.push(ex); } catch {} } return out; };
    Webpack.getById = (id) => { const r = wreq(); return r && r.c[id] ? r.c[id].exports : undefined; };
    // getMangled: найти модуль и разложить его «перемешанные» экспорты по понятным именам
    Webpack.getMangled = (filter, mappers, opts) => {
      const ex = moduleExportsBy(toSourceFilter(filter));
      const out = {};
      if (!ex || !mappers) return out;
      const vals = typeof ex === 'object' || typeof ex === 'function' ? Object.keys(ex).map((k) => { try { return [k, ex[k]]; } catch { return [k, undefined]; } }) : [];
      for (const [name, f] of Object.entries(mappers)) {
        const hit = vals.find(([, v]) => { try { return v != null && f(v); } catch { return false; } });
        if (hit) { if (opts && opts.raw) out[name] = hit[0]; else Object.defineProperty(out, name, { enumerable: true, configurable: true, get: () => ex[hit[0]], set: (v) => { ex[hit[0]] = v; } }); }
      }
      return out;
    };
    // getWithKey: [объект, ключ], где лежит подходящая функция — удобно для Patcher
    Webpack.getWithKey = (filter, opts) => {
      const r = wreq(); if (!r) return [];
      const o = Object.assign({ target: null }, opts || {});
      for (const id in r.c) {
        const ex = r.c[id] && r.c[id].exports; if (!ex || ex === window || (typeof ex !== 'object' && typeof ex !== 'function')) continue;
        if (o.target && ex !== o.target) continue;
        for (const k of Object.keys(ex)) { let v; try { v = ex[k]; } catch { continue; } try { if (v && filter(v)) return [ex, k]; } catch {} }
      }
      return [];
    };
    Webpack.waitForModule = Webpack.waitForModule;
    Webpack.Stores = new Proxy({}, { get: (_, n) => (typeof n === 'string' ? Webpack.getStore(n) : undefined) });

    // --- Patcher ---
    const patches = {};
    function patch(caller, obj, method, cb, type) {
      if (!obj || typeof obj[method] !== 'function') return () => {};
      const orig = obj[method];
      const rec = { caller, obj, method, orig };
      const wrapped = function (...args) {
        if (type === 'before') { try { cb(this, args); } catch (e) { console.error('[CrystalDiscord] Patcher', caller, e); } return orig.apply(this, args); }
        if (type === 'instead') return cb(this, args, (...a) => orig.apply(this, a.length ? a : args));
        const ret = orig.apply(this, args);
        try { const r = cb(this, args, ret); return r === undefined ? ret : r; } catch (e) { console.error('[CrystalDiscord] Patcher', caller, e); return ret; }
      };
      Object.assign(wrapped, orig); try { wrapped.toString = () => orig.toString(); } catch {}
      obj[method] = wrapped; rec.wrapped = wrapped;
      (patches[caller] = patches[caller] || []).push(rec);
      return () => { if (obj[method] === wrapped) obj[method] = orig; const l = patches[caller] || []; const i = l.indexOf(rec); if (i >= 0) l.splice(i, 1); };
    }
    const Patcher = {
      before: (c, o, m, cb) => patch(c, o, m, cb, 'before'),
      after: (c, o, m, cb) => patch(c, o, m, cb, 'after'),
      instead: (c, o, m, cb) => patch(c, o, m, cb, 'instead'),
      getPatchesByCaller: (c) => (patches[c] || []).slice(),
      unpatchAll: (c) => { for (const p of (patches[c] || []).slice().reverse()) { if (p.obj[p.method] === p.wrapped) p.obj[p.method] = p.orig; } patches[c] = []; },
    };

    // --- DOM, данные, уведомления ---
    const DOM = {
      addStyle: (id, css) => { if (css === undefined) { css = id; id = 'anon'; } CD.addStyle && CD.addStyle('bd-' + id, css); },
      removeStyle: (id) => { CD.removeStyle && CD.removeStyle('bd-' + id); },
      createElement: (tag, props, ...kids) => { const el = document.createElement(tag); Object.assign(el, props || {}); el.append(...kids.flat().filter((k) => k != null)); return el; },
      parseHTML: (html) => { const t = document.createElement('template'); t.innerHTML = String(html); return t.content.childNodes.length === 1 ? t.content.firstChild : t.content; },
      onRemoved: (node, cb) => { const o = new MutationObserver(() => { if (!node.isConnected) { o.disconnect(); cb(); } }); o.observe(document.body, { childList: true, subtree: true }); return () => o.disconnect(); },
    };
    const Data = {
      load: (name, key) => { try { const d = (CD.getData && CD.getData('bd:' + name)) || {}; return d[key]; } catch { return undefined; } },
      save: (name, key, val) => { try { const d = (CD.getData && CD.getData('bd:' + name)) || {}; d[key] = val; CD.setData && CD.setData('bd:' + name, d); } catch (e) { console.error('[CrystalDiscord] Data.save', e); } },
      delete: (name, key) => { try { const d = (CD.getData && CD.getData('bd:' + name)) || {}; delete d[key]; CD.setData && CD.setData('bd:' + name, d); } catch {} },
    };
    function showToast(text, opts) {
      const t = (opts && opts.type) || '';
      const el = document.createElement('div');
      el.textContent = String(text);
      el.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:100001;padding:9px 14px;border-radius:10px;font:600 13px system-ui;color:#fff;box-shadow:0 8px 24px #0008;max-width:70vw;'
        + 'background:' + ({ error: '#c0392b', danger: '#c0392b', warning: '#b7791f', warn: '#b7791f', success: '#2f855a' }[t] || '#1e1f22');
      document.body.appendChild(el);
      setTimeout(() => el.remove(), (opts && opts.timeout) || 3500);
    }
    const UI = {
      showToast,
      alert: (title, content) => showToast((title ? title + ': ' : '') + (typeof content === 'string' ? content : '')),
      showConfirmationModal: (title, content, o) => { const ok = window.confirm((title || '') + '\n\n' + (typeof content === 'string' ? content : '')); try { ok ? o && o.onConfirm && o.onConfirm() : o && o.onCancel && o.onCancel(); } catch {} },
      showNotice: (content) => { showToast(typeof content === 'string' ? content : ''); return () => {}; },
      // Панель настроек как в BetterDiscord, только из обычных элементов страницы: switch, dropdown, text, slider, category
      buildSettingsPanel: ({ settings, onChange }) => {
        const mk = (t, cls, txt) => { const e = document.createElement(t); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
        const root = mk('div', 'cdbd-panel');
        const item = (st, catId, box) => {
          if (st.type === 'category') {
            const sec = mk('div', 'cdbd-cat'); sec.append(mk('div', 'cdbd-cat-t', st.name || ''));
            (st.settings || []).forEach((x) => item(x, st.id, sec)); box.append(sec); return;
          }
          const row = mk('div', 'cdbd-row'); const lab = mk('div', 'cdbd-lab'); lab.append(mk('b', '', st.name || st.id));
          if (st.note) lab.append(mk('span', '', st.note));
          let ctl; const fire = (v) => { try { onChange && onChange(catId || null, st.id, v); } catch (e) { console.error('[CrystalDiscord] settings', e); } };
          if (st.type === 'switch') { ctl = mk('div', 'cdbd-sw' + (st.value ? ' on' : '')); ctl.setAttribute('role', 'switch'); ctl.tabIndex = 0; ctl.onclick = () => { st.value = !st.value; ctl.classList.toggle('on', st.value); fire(st.value); }; ctl.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); ctl.click(); } }; }
          else if (st.type === 'dropdown') { ctl = mk('select', 'cdbd-in'); (st.options || []).forEach((o, i) => { const op = mk('option', '', o.label); op.value = String(i); if (o.value === st.value) op.selected = true; ctl.append(op); }); ctl.onchange = () => fire((st.options[+ctl.value] || {}).value); }
          else if (st.type === 'slider' || st.type === 'number') { ctl = mk('input', 'cdbd-in'); ctl.type = 'number'; ctl.value = st.value; if (st.min != null) ctl.min = st.min; if (st.max != null) ctl.max = st.max; ctl.onchange = () => fire(Number(ctl.value)); }
          else { ctl = mk('input', 'cdbd-in'); ctl.type = 'text'; ctl.value = st.value == null ? '' : st.value; ctl.onchange = () => fire(ctl.value); }
          row.append(lab, ctl); box.append(row);
        };
        (settings || []).forEach((x) => item(x, null, root));
        return root;
      },
    };
    const Logger = {
      log: (n, ...a) => console.log('[' + n + ']', ...a), info: (n, ...a) => console.info('[' + n + ']', ...a),
      warn: (n, ...a) => console.warn('[' + n + ']', ...a), error: (n, ...a) => console.error('[' + n + ']', ...a), debug: (n, ...a) => console.debug('[' + n + ']', ...a),
      stacktrace: (n, m, e) => console.error('[' + n + ']', m, e),
    };
    const ReactUtils = {
      get rootInstance() { const el = document.getElementById('app-mount'); return el && ReactUtils.getInternalInstance(el.firstElementChild); },
      getInternalInstance: (node) => { if (!node) return null; const k = Object.keys(node).find((x) => x.startsWith('__reactFiber$') || x.startsWith('__reactInternalInstance$')); return k ? node[k] : null; },
      getOwnerInstance: (node, opts) => { let f = ReactUtils.getInternalInstance(node); const inc = opts && opts.include, exc = (opts && opts.exclude) || ['Popout', 'Tooltip', 'Scroller', 'BackgroundFlash'];
        while (f) { const t = f.type; const n = t && (t.displayName || t.name); if (f.stateNode && typeof f.stateNode !== 'string' && !(f.stateNode instanceof Element) && (!inc || inc.includes(n)) && !exc.includes(n)) return f.stateNode; f = f.return; } return null; },
      wrapInHooks: (C) => C,
    };
    const Utils = {
      findInTree(tree, filter, { walkable = null, ignore = [] } = {}) {
        const seen = new Set();
        const walk = (n, d) => {
          if (!n || typeof n !== 'object' || seen.has(n) || d > 100) return undefined;
          seen.add(n);
          try { if (filter(n)) return n; } catch {}
          for (const k of walkable || Object.keys(n)) { if (ignore.includes(k)) continue; let v; try { v = n[k]; } catch { continue; } const r = walk(v, d + 1); if (r !== undefined) return r; }
          return undefined;
        };
        return walk(tree, 0);
      },
      debounce: (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; },
      escapeHTML: (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
      className: (...a) => a.flat().filter(Boolean).map((x) => (typeof x === 'object' ? Object.keys(x).filter((k) => x[k]).join(' ') : x)).join(' '),
      extend: (t, ...s) => Object.assign(t, ...s),
    };
    const unsupported = (what) => () => { throw new Error(what + ' не поддерживается в CrystalDiscord'); };
    const ContextMenu = { patch: () => () => {}, unpatch: () => {}, buildItem: () => null, buildMenu: () => null, buildMenuChildren: () => [], open: () => {}, close: () => {} };

    function makeApi(name) {
      const api = {
        version: '1.13.0',
        Webpack, Patcher: name ? {
          before: (o, m, cb) => Patcher.before(name, o, m, cb), after: (o, m, cb) => Patcher.after(name, o, m, cb), instead: (o, m, cb) => Patcher.instead(name, o, m, cb),
          unpatchAll: () => Patcher.unpatchAll(name), getPatchesByCaller: () => Patcher.getPatchesByCaller(name),
        } : Patcher,
        DOM: name ? Object.assign({}, DOM, { addStyle: (id, css) => (css === undefined ? DOM.addStyle(name, id) : DOM.addStyle(id, css)), removeStyle: (id) => DOM.removeStyle(id === undefined ? name : id) }) : DOM,
        Data: name ? { load: (k) => Data.load(name, k), save: (k, v) => Data.save(name, k, v), delete: (k) => Data.delete(name, k) } : Data,
        UI, Utils, ContextMenu, Net, Logger, ReactUtils,
        Plugins: { isEnabled: (n) => !!running[n], getAll: () => Object.keys(running).map((n) => running[n].meta), get: (n) => running[n] && running[n].meta, enable: unsupported('Plugins.enable'), disable: unsupported('Plugins.disable'), folder: '' },
        Themes: { isEnabled: () => false, getAll: () => [], folder: '' },
        Components: {},
        get React() { return Webpack.getByKeys('createElement', 'useState'); },
        get ReactDOM() { return Webpack.getByKeys('createPortal') || Webpack.getByKeys('createRoot'); },
        // старые функции BdApi
        injectCSS: (id, css) => DOM.addStyle(id, css), clearCSS: (id) => DOM.removeStyle(id),
        loadData: (n, k) => Data.load(n, k), saveData: (n, k, v) => Data.save(n, k, v), deleteData: (n, k) => Data.delete(n, k),
        getData: (n, k) => Data.load(n, k), setData: (n, k, v) => Data.save(n, k, v),
        showToast, alert: UI.alert, showConfirmationModal: UI.showConfirmationModal,
        findModule: (f) => getModule(f), findAllModules: (f) => getModule(f, { first: false }),
        findModuleByProps: (...p) => Webpack.getByKeys(...p), findModuleByDisplayName: (n) => getModule((m) => m && m.displayName === n),
        monkeyPatch: unsupported('monkeyPatch'), onRemoved: DOM.onRemoved, suppressErrors: (fn) => (...a) => { try { return fn(...a); } catch (e) { console.error(e); } },
        getPlugin: (n) => running[n] && running[n].instance,
      };
      return api;
    }
    // Сеть для плагинов: запросы к своим сайтам (GitHub и т.п.) Discord запрещает, поэтому их выполняет мод.
    const sameOrigin = (u) => { try { const x = new URL(u, location.href); return x.origin === location.origin || /(^|\.)(discord\.com|discordapp\.com|discordapp\.net)$/.test(x.hostname); } catch { return true; } };
    async function netFetch(input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || String(input);
      if (sameOrigin(url) || !CD.netFetch) return window.fetch(input, init);
      const o = init || {};
      let headers = {};
      try { headers = o.headers instanceof Headers ? Object.fromEntries(o.headers.entries()) : Object.assign({}, o.headers || {}); } catch {}
      const r = await CD.netFetch(new URL(url, location.href).href, { method: o.method || 'GET', headers, body: typeof o.body === 'string' ? o.body : undefined });
      const res = new Response(r.status === 204 || r.status === 304 || (o.method || '').toUpperCase() === 'HEAD' ? null : r.body, { status: r.status, statusText: r.statusText, headers: r.headers });
      try { Object.defineProperty(res, 'url', { value: r.url }); } catch {}
      return res;
    }
    const Net = { fetch: netFetch };
    const BdApi = function (name) { return makeApi(String(name)); };
    Object.assign(BdApi, makeApi(''));
    BdApi.Webpack = Webpack; BdApi.Patcher = Patcher;
    if (!window.BdApi) window.BdApi = BdApi;

    // --- ожидание готовности Discord: плагины BetterDiscord ждут загруженного webpack ---
    const ready = () => new Promise((res) => {
      let n = 0;
      const t = setInterval(() => {
        n++;
        const us = Webpack.getStore('UserStore');
        let me = null; try { me = us && us.getCurrentUser(); } catch {}
        if ((me && Webpack.getByKeys('createElement', 'useState')) || n > 300) { clearInterval(t); res(); }
      }, 100);
    });

    window.__crystalPluginHost = {
      async run(file, src, metaIn) {
        const meta = Object.assign({ name: file, file }, metaIn || {});
        if (running[file]) return { ok: true, kind: running[file].kind, already: true };
        if (/^\s*import\s.+from\s|definePlugin\s*\(/m.test(src) && /@vencord|definePlugin/.test(src))
          return { ok: false, error: 'Это исходник плагина для другого клиента (TypeScript), его нельзя запустить как готовый плагин. Готовые плагины Vencord включаются в настройках Discord → Vencord → Plugins.' };
        if (/ZeresPluginLibrary|ZLibrary|BDFDB_Global|0PluginLibrary/.test(src))
          return { ok: false, error: 'Плагину нужна библиотека ZeresPluginLibrary или BDFDB — в CrystalDiscord их нет. Найди версию плагина без библиотеки.' };
        const module = { exports: {} };
        const require = (m) => { throw new Error('require("' + m + '") не поддерживается: плагин просит доступ к Node.js'); };
        try {
          const fn = new Function('module', 'exports', 'require', 'BdApi', 'global', 'fetch', src + '\n//# sourceURL=CrystalDiscord/plugins/' + file);
          fn(module, module.exports, require, window.BdApi, window, netFetch);
        } catch (e) { return { ok: false, error: 'ошибка в коде: ' + (e && e.message) }; }
        let ex = module.exports;
        if (ex && typeof ex === 'object' && ex.default && !ex.start) ex = ex.default;
        const isBd = typeof ex === 'function' || (ex && typeof ex === 'object' && typeof ex.start === 'function');
        if (!isBd) { running[file] = { kind: 'crystal', meta }; return { ok: true, kind: 'crystal' }; }
        await ready();
        let inst;
        try {
          if (typeof ex === 'function') {
            try { inst = new ex(meta); } catch (e) { if (/not a constructor/i.test(String(e && e.message))) inst = ex(meta); else throw e; }
          } else inst = ex;
          if (inst && typeof inst.load === 'function') inst.load();
          if (inst && typeof inst.start === 'function') await inst.start();
        } catch (e) { try { Patcher.unpatchAll(meta.name); } catch {} return { ok: false, error: 'ошибка при запуске: ' + (e && e.message) }; }
        running[file] = { kind: 'bd', instance: inst, meta };
        return { ok: true, kind: 'bd' };
      },
      hasSettings(file) { const r = running[file]; return !!(r && r.kind === 'bd' && r.instance && typeof r.instance.getSettingsPanel === 'function'); },
      openSettings(file) {
        const r = running[file]; if (!r || !r.instance || typeof r.instance.getSettingsPanel !== 'function') return false;
        let panel; try { panel = r.instance.getSettingsPanel(); } catch (e) { showToast('Настройки плагина не открылись: ' + (e && e.message)); return false; }
        if (!(panel instanceof Node)) { if (typeof panel === 'string') { const d = document.createElement('div'); d.innerHTML = panel; panel = d; } else { showToast('Этот плагин рисует настройки через React — здесь они пока не открываются.'); return false; } }
        if (!document.getElementById('cdbd-style')) { const stl = document.createElement('style'); stl.id = 'cdbd-style'; stl.textContent = `
.cdbd-ov{position:fixed;inset:0;z-index:100000;background:#000a;display:grid;place-items:center}
.cdbd-box{width:min(560px,92vw);max-height:84vh;overflow:auto;background:#0e0c13;color:#e8e8f0;border:1px solid #ffffff14;border-radius:14px;padding:20px 20px 16px;font:14px system-ui;box-shadow:0 20px 60px #000a}
.cdbd-head{display:flex;align-items:center;gap:10px;margin:0 0 12px}.cdbd-head b{font-size:17px;flex:1}
.cdbd-x{border:0;background:#ffffff10;color:#ddd;width:32px;height:32px;border-radius:8px;font-size:18px;cursor:pointer}.cdbd-x:hover{background:#9b7bf0;color:#fff}
.cdbd-cat{margin:6px 0 12px}.cdbd-cat-t{font:700 12px system-ui;letter-spacing:.06em;text-transform:uppercase;color:#b49cff;margin:10px 0 6px}
.cdbd-row{display:flex;align-items:center;gap:14px;padding:9px 0;border-top:1px solid #ffffff0d}
.cdbd-lab{flex:1;min-width:0}.cdbd-lab b{display:block;font-weight:600}.cdbd-lab span{display:block;color:#9a9caa;font-size:12.5px;margin-top:2px}
.cdbd-sw{flex:none;width:40px;height:22px;border-radius:11px;background:#3a3742;position:relative;cursor:pointer;transition:background .15s}
.cdbd-sw::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .15s}
.cdbd-sw.on{background:#9b7bf0}.cdbd-sw.on::after{left:21px}.cdbd-sw:focus-visible{outline:2px solid #b49cff;outline-offset:2px}
.cdbd-in{flex:none;min-width:120px;max-width:220px;background:#17141f;color:#eee;border:1px solid #ffffff1a;border-radius:8px;padding:6px 8px;font:inherit}`; document.head.append(stl); }
        const ov = document.createElement('div'); ov.className = 'cdbd-ov';
        const box = document.createElement('div'); box.className = 'cdbd-box'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', r.meta.name);
        const head = document.createElement('div'); head.className = 'cdbd-head'; const t = document.createElement('b'); t.textContent = r.meta.name;
        const x = document.createElement('button'); x.className = 'cdbd-x'; x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', 'Закрыть');
        const close = () => { ov.remove(); document.removeEventListener('keydown', esc, true); };
        const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        x.onclick = close; ov.onclick = (e) => { if (e.target === ov) close(); }; document.addEventListener('keydown', esc, true);
        head.append(t, x); box.append(head, panel); ov.append(box); document.body.append(ov); x.focus();
        return true;
      },
      stop(file) {
        const r = running[file]; if (!r) return { ok: true };
        delete running[file];
        if (r.kind !== 'bd') return { ok: true, restart: true };
        try { if (r.instance && typeof r.instance.stop === 'function') r.instance.stop(); } catch (e) { return { ok: false, error: 'ошибка при остановке: ' + (e && e.message) }; }
        try { Patcher.unpatchAll(r.meta.name); } catch {}
        return { ok: true };
      },
    };
  }

  function parsePlugin(p) {
    const tag = (t) => ((new RegExp('@' + t + '\\s+(.+)')).exec(p.source) || [])[1];
    const name = tag('name'), desc = tag('description');
    return { ...p, name: (name || p.file).trim(), desc: (desc || '').trim(), version: (tag('version') || '').trim(), author: (tag('author') || '').trim(), status: null };
  }
  let hostReady = null;
  const ensureHost = () => hostReady || (hostReady = webFrame.executeJavaScript('(' + crystalPluginHost.toString() + ')()').catch((e) => { hostReady = null; throw e; }));
  async function runPlugin(p) {
    if (/\.tsx?$/.test(p.file)) {
      p.status = { ok: false, error: 'Это исходник плагина для другого клиента (TypeScript), его нельзя запустить как готовый плагин. Готовые плагины Vencord включаются в настройках Discord → Vencord → Plugins.' };
    } else {
      try {
        await ensureHost();
        const meta = { name: p.name, description: p.desc, version: p.version, author: p.author };
        p.status = await webFrame.executeJavaScript('window.__crystalPluginHost.run(' + JSON.stringify(p.file) + ',' + JSON.stringify(p.source) + ',' + JSON.stringify(meta) + ')');
      } catch (e) { p.status = { ok: false, error: (e && e.message) || String(e) }; }
    }
    const st = p.status || {};
    L('plugin ' + p.file + ': ' + (st.ok ? 'запущен (' + (st.kind === 'bd' ? 'BetterDiscord' : 'CrystalDiscord') + ')' : 'ОШИБКА: ' + st.error));
    try { if (rootEl && rootEl.classList.contains('open') && tab === 'plugins') render(); } catch {}
    return st;
  }
  async function stopPlugin(p) {
    try {
      await ensureHost();
      const r = await webFrame.executeJavaScript('window.__crystalPluginHost.stop(' + JSON.stringify(p.file) + ')');
      p.status = r && r.ok ? (r.restart ? { ok: true, stopped: true, restart: true } : { ok: true, stopped: true }) : r;
    } catch (e) { p.status = { ok: false, error: (e && e.message) || String(e) }; }
    L('plugin ' + p.file + ': остановлен' + (p.status && p.status.restart ? ' (нужен перезапуск Discord)' : ''));
    return p.status;
  }
  const pluginNote = (p) => {
    const st = p.status;
    if (!st) return '';
    if (!st.ok) return tx('⚠ Не работает: ', '⚠ Not working: ') + st.error;
    if (st.stopped) return st.restart ? tx('Выключен. Полностью отключится после перезапуска Discord.', 'Turned off. Fully stops after restarting Discord.') : '';
    return st.kind === 'bd' ? tx('Работает (плагин BetterDiscord).', 'Running (BetterDiscord plugin).') : tx('Работает.', 'Running.');
  };

  // ---------- Мини-хелперы для DOM ----------
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
    return el;
  }
  const toggle = (get, set) => {
    const el = h('div', { class: 'ec-toggle' + (get() ? ' on' : ''), role: 'switch' });
    el.onclick = () => { set(!get()); el.classList.toggle('on', get()); };
    return el;
  };
  const row = (title, desc, control) =>
    h('div', { class: 'ec-row' }, h('div', { class: 'ec-row-t' }, h('b', {}, title), desc && h('span', {}, desc)), control);
  // строка, где настройки стоят под заголовком на всю ширину (когда кнопок много)
  const rowWide = (title, desc, control) =>
    h('div', { class: 'ec-row wide' }, h('div', { class: 'ec-row-t' }, h('b', {}, title), desc && h('span', {}, desc)), control);
  const btn = (text, fn, ghost) => h('button', { class: 'ec-btn' + (ghost ? ' ghost' : ''), onclick: fn }, text);

  // ---------- UI ----------
  const PANEL_CSS = `
/* Прочитать всё */
#cd-readall{display:flex;justify-content:center;width:72px;margin:6px 0 2px}
#cd-readall button{width:62px;min-height:30px;padding:4px 2px;border:0;border-radius:12px;background:#ffffff10;color:#dbdee1;font:700 9.5px/1.15 'gg sans','Segoe UI',system-ui,sans-serif;letter-spacing:-.01em;cursor:pointer;transition:background .18s,color .18s,box-shadow .2s,transform .12s;word-break:normal;overflow-wrap:normal}
#cd-readall button:hover{background:#9b7bf0;color:#fff;box-shadow:0 0 14px #9b7bf077}
#cd-readall button:active{transform:scale(.94)}
#cd-readall button:focus-visible{outline:2px solid #b49cff;outline-offset:2px}
#cd-readall.busy button{opacity:.7;cursor:default}
#cd-readall.done button{background:#3ddc97;color:#08070c;box-shadow:0 0 14px #3ddc9766}

#ec-root{position:fixed;inset:0;z-index:99999;display:none;place-items:center;background:#000b}
#ec-root.open{display:grid}
.ec-win{width:min(900px,94vw);height:min(640px,90vh);display:flex;background:#09080d;color:#e8e8f0;border-radius:16px;overflow:hidden;font:14px system-ui;box-shadow:0 20px 60px #000a;border:1px solid #ffffff14}
.ec-side{width:226px;background:#050408;padding:18px 12px;display:flex;flex-direction:column;gap:4px}
.ec-logo{font:800 20px system-ui;background:linear-gradient(90deg,#b49cff,#7a5bd6);-webkit-background-clip:text;color:transparent;padding:0 10px 14px}
.ec-tab{padding:9px 12px;border-radius:8px;cursor:pointer;color:#a9a9bd}
.ec-tab:hover{background:#ffffff0d;color:#fff}
.ec-tab.on{background:#9b7bf033;color:#fff}
.ec-grow{flex:1}
.ec-main{flex:1;overflow:auto;padding:46px 26px 22px}
.ec-main h2{margin:0 0 4px;font-size:18px}
.ec-sub{color:#8c8ca3;margin:0 0 14px}
.ec-sec{margin:18px 0 6px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#8c8ca3}
.ec-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:11px 14px;background:#0e0c13;border-radius:10px;margin-bottom:6px}
.ec-row-t{display:flex;flex-direction:column;gap:2px}
.ec-row-t span{color:#8c8ca3;font-size:12px}
.ec-toggle{width:38px;height:22px;border-radius:11px;background:#2a2a33;position:relative;cursor:pointer;flex:none;transition:.15s}
.ec-toggle::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:.15s}
.ec-toggle.on{background:#9b7bf0}
.ec-toggle.on::after{left:19px}
.ec-btn{background:#9b7bf0;color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer;font:600 13px system-ui;margin:6px 8px 0 0}
.ec-btn.ghost{background:#15121c}
.ec-btn:hover{filter:brightness(1.15)}
.ec-note{color:#8c8ca3;font-size:12px;margin-top:10px;line-height:1.5}
.ec-ctl{display:flex;align-items:center;gap:8px}
.ec-row.wide{flex-direction:column;align-items:stretch;gap:10px}.ec-row.wide .ec-ctl{flex-wrap:wrap}.ec-row.wide .ec-sel{min-width:200px}.ec-row.wide .ec-sel.sm{min-width:0}.ec-row.wide .ec-btn{margin:0}.ec-row.wide .ec-ctl .ec-toggle{margin-left:auto}
input.ec-color{width:36px;height:26px;border:0;background:none;padding:0;cursor:pointer}
select.ec-sel{background:#15121c;color:#fff;border:0;border-radius:6px;padding:6px}
.ec-x{cursor:pointer;color:#8c8ca3}.ec-x:hover{color:#fff}
.ec-stat{font:700 22px system-ui;color:#fff}
.ec-ta{width:100%;min-height:130px;resize:vertical;background:#060509;color:#e8e8f0;border:1px solid #ffffff1a;border-radius:8px;padding:10px;font:12.5px/1.5 Consolas,monospace;outline:none;user-select:text}
.ec-ta:focus,.ec-in:focus{border-color:#9b7bf0}
.ec-in{background:#060509;color:#e8e8f0;border:1px solid #ffffff1a;border-radius:8px;padding:8px 10px;font:13px system-ui;outline:none;width:100%;box-sizing:border-box;user-select:text}
.ec-ok{color:#3ddc97}.ec-bad{color:#cdbdff}.ec-warn{color:#ffb84d}
.ec-hero{display:flex;align-items:center;gap:16px;margin-bottom:6px}
.ec-hero img{height:64px;image-rendering:auto}
.ec-badge{display:inline-block;padding:2px 10px;border-radius:99px;background:#9b7bf02e;color:#d5c8ff;font:700 12px system-ui;margin-left:8px}
.ec-chk{display:flex;justify-content:space-between;gap:12px;padding:8px 14px;background:#0e0c13;border-radius:8px;margin-bottom:4px;font-size:13px}
.ec-pre{white-space:pre-wrap;font:12px/1.5 Consolas,monospace;background:#060509;border:1px solid #ffffff14;border-radius:8px;padding:10px;max-height:160px;overflow:auto;user-select:text;color:#b9b9c8}
.ec-sep{height:1px;margin:8px 10px;background:var(--background-modifier-accent,#ffffff1f);border:0}
#ec-set-head{display:flex;align-items:center;gap:8px;padding:6px 20px 6px 18px;font:700 12px/16px system-ui;letter-spacing:.02em;color:#b49cff}
#ec-set-head img{height:18px;display:block}
.ec-set-item{display:flex;align-items:center;gap:12px;margin:1px 8px;padding:6px 10px;border-radius:4px;cursor:pointer;font:500 16px/20px system-ui;color:var(--interactive-normal,#b5bac1)}
.ec-set-item svg{width:20px;height:20px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ec-set-item img{width:20px;height:auto;flex:none}
.ec-set-item:hover{background:var(--background-modifier-hover,#ffffff10);color:var(--interactive-hover,#fff)}
.ec-set-item.on{background:#9b7bf033;color:#fff}
.ec-set-title{display:flex;align-items:center;gap:12px}
.ec-set-title img{height:34px}
#ec-gem{position:fixed;top:2px;right:232px;height:28px;z-index:99990;cursor:pointer;display:none;align-items:center;-webkit-app-region:no-drag;transition:transform .15s,filter .15s;filter:drop-shadow(0 0 4px #9b7bf066)}
#ec-gem.show{display:flex}
#ec-gem img{height:28px;display:block;pointer-events:none}
#ec-gem:hover{transform:translateY(-1px) scale(1.12);filter:drop-shadow(0 0 8px #9b7bf0)}
[data-ec-active] [role="tab"][aria-selected="true"]{background:transparent!important}
#ec-set-group{display:block;margin:0 0 4px;padding:0}
#ec-set-group>.ec-set-item{font-size:14px;line-height:18px;margin:1px 6px;padding:7px 10px;border-radius:8px}
#ec-set-group>#ec-set-head{padding:10px 16px 6px}
#ec-set-panel{position:absolute;inset:0;z-index:50;overflow:auto;background:#09080d;color:#e8e8f0;font:14px system-ui}
.ec-set-inner{max-width:760px;margin:0 auto;padding:60px 40px 40px}
.ec-set-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}
.ec-set-title{font:800 28px system-ui;background:linear-gradient(90deg,#b49cff,#7a5bd6);-webkit-background-clip:text;background-clip:text;color:transparent}
.ec-set-close{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;cursor:pointer;border:2px solid #ffffff30;color:#c9c9d6;font-size:15px}
.ec-set-close:hover{border-color:#9b7bf0;color:#fff}
.ec-stabs{display:flex;gap:24px;border-bottom:1px solid #ffffff14;margin-bottom:18px}
.ec-stab{padding-bottom:10px;cursor:pointer;color:#8c8ca3;font-weight:600;position:relative}
.ec-stab:hover{color:#d0d0dc}
.ec-stab.on{color:#fff}
.ec-stab.on::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;background:#9b7bf0;box-shadow:0 0 10px #9b7bf0}
.ec-in-set{padding:0!important;overflow:visible!important;flex:none!important}

.ec-tab{display:flex;align-items:center;gap:11px}
.ec-tab svg,.ec-qi svg,.ec-li svg,.ec-mem svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}
.ec-tab img{width:18px;height:auto;flex:none}
.ec-side .ec-sep{margin:8px 4px}
.ec-head{display:flex;align-items:center;gap:10px;padding:2px 8px 12px}
.ec-head img{height:36px;display:block}
.ec-head b{display:block;font:800 16px system-ui;color:#fff}
.ec-head span{font:12px Consolas,monospace;color:#8c8ca3}
.ec-quick{display:flex;align-items:center;gap:12px;padding:10px 12px;background:#0e0c13;border:1px solid #ffffff0d;border-radius:11px;margin-bottom:6px}
.ec-qi{width:34px;height:34px;border-radius:9px;display:grid;place-items:center;background:#9b7bf022;color:#bda8ff;flex:none}
.ec-qt{flex:1;font-weight:600}
.ec-sechead{display:flex;justify-content:space-between;align-items:center;margin:16px 2px 8px;font:700 12px system-ui;color:#8c8ca3}
.ec-link{color:#bda8ff;font-weight:700;cursor:pointer;background:none;border:0;font:700 12px system-ui;padding:0}
.ec-link:hover{color:#d5c8ff}
.ec-segs{display:flex;gap:6px;margin-bottom:14px}
.ec-seg{flex:1;height:8px;border-radius:4px;cursor:pointer;opacity:.4;transition:.15s;background:#2a2a33}
.ec-seg:hover{opacity:.8}
.ec-seg.on{opacity:1;box-shadow:0 0 12px currentColor}
.ec-mem{display:flex;align-items:center;gap:14px;padding:12px 14px;background:#0e0c13;border:1px solid #ffffff0d;border-radius:11px;margin-bottom:10px}
.ec-mem b{font-weight:700}
.ec-mem .v{margin-left:auto;font:700 14px Consolas,monospace;white-space:nowrap}.ec-mem svg{color:#8c8ca3}.ec-mem .ec-link{white-space:nowrap}
.ec-list{background:#0e0c13;border:1px solid #ffffff0d;border-radius:12px;overflow:hidden}
.ec-li{display:flex;align-items:center;gap:13px;padding:13px 14px;cursor:pointer;font-weight:600;color:#e8e8f0}
.ec-li+.ec-li{border-top:1px solid #ffffff0d}
.ec-li:hover{background:#ffffff0a}
.ec-li>svg:first-child{color:#8c8ca3}
.ec-li .m{margin-left:auto;font:12px Consolas,monospace;color:#8c8ca3}
.ec-li .m.warn{color:#ffb84d}.ec-li .m.ok{color:#3ddc97}
.ec-li .chev{width:14px;height:14px;opacity:.45;stroke-width:2.4}
.ec-more{margin-top:14px;padding-top:12px;border-top:1px solid #ffffff12;display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;color:#8c8ca3;font-size:12px}
.ec-more .ec-btn{margin:0}
.ec-news{padding:12px 14px;background:#0e0c13;border:1px solid #ffffff0d;border-radius:11px;margin-bottom:8px}
.ec-news b{color:#fff}.ec-news span{display:block;color:#8c8ca3;font-size:12.5px;margin-top:3px;line-height:1.5}
.ec-stats{display:grid;grid-template-columns:1.6fr 1fr 1fr;gap:10px;margin-bottom:12px}
.ec-stat-c{background:#0e0c13;border:1px solid #ffffff0d;border-radius:12px;padding:12px 14px}
.ec-stat-c small{display:flex;align-items:center;gap:8px;color:#8c8ca3;font:600 12px system-ui}
.ec-stat-c small svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ec-stat-c .n{font:800 28px Consolas,monospace;color:#fff;margin-top:2px}
.ec-stat-c.g .n{color:#3ddc97}
.ec-bar{height:6px;border-radius:3px;background:#1c1c24;margin-top:8px;overflow:hidden}
.ec-bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#5b3fae,#9b7bf0);border-radius:3px;transition:width .2s}
.ec-prof-h{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:10px 2px 6px;font:700 12px system-ui;color:#8c8ca3}
.ec-prof-h .ec-link{margin-left:14px}
.ec-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.ec-chip{display:inline-flex;align-items:center;gap:8px;padding:5px 11px;border-radius:99px;background:#15121c;border:1px solid #ffffff14;cursor:pointer;font:600 12.5px system-ui;color:#e8e8f0}
.ec-chip:hover{border-color:#9b7bf0}
.ec-chip .x{opacity:.5}.ec-chip .x:hover{opacity:1;color:#cdbdff}
.ec-formrow{display:flex;gap:8px;margin:8px 0;align-items:center}
.ec-formrow .ec-in{flex:1}.ec-formrow .ec-btn{margin:0}
.ec-bigrow{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;background:#0e0c13;border:1px solid #ffffff0d;border-radius:12px;cursor:pointer;margin:12px 0}
.ec-bigrow:hover{border-color:#9b7bf066}
.ec-bigrow b{display:block;font-weight:700}.ec-bigrow span{color:#8c8ca3;font-size:12px}
.ec-bigrow svg{width:18px;height:18px;fill:none;stroke:#8c8ca3;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round;flex:none}
.ec-filters{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:10px 0 14px}
.ec-filters .ec-in{grid-column:1 / -1}
.ec-filters select{background:#0e0c13;color:#e8e8f0;border:1px solid #ffffff14;border-radius:9px;padding:9px 10px;font:600 13px system-ui;outline:none}
.ec-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px;margin-bottom:6px}
.ec-card{background:#0e0c13;border:1px solid #ffffff10;border-radius:12px;padding:11px 12px;transition:border-color .15s}
.ec-card.on{border-color:#9b7bf055}
.ec-card-top{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;margin-bottom:6px}
.ec-card-name{font:700 13px Consolas,monospace;color:#fff;min-width:0;overflow-wrap:anywhere}
.ec-card-top .sp{flex:1;min-width:4px}
.ec-tagb{font:700 10px system-ui;padding:2px 7px;border-radius:5px;text-transform:uppercase;letter-spacing:.04em;background:#9b7bf026;color:#d5c8ff;white-space:nowrap}
.ec-tagb.own{background:#2a2a33;color:#c9c9d6}
.ec-card-i{width:18px;height:18px;cursor:pointer;color:#8c8ca3;flex:none;display:grid;place-items:center}
.ec-card-i svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ec-card-i:hover{color:#fff}
.ec-card-desc{color:#8c8ca3;font-size:12.5px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ec-card-desc.open{display:block;-webkit-line-clamp:unset}
.ec-lang{display:inline-flex;border:1px solid #ffffff1f;border-radius:8px;overflow:hidden;font:700 11.5px system-ui}
.ec-lang span{padding:5px 10px;cursor:pointer;color:#8c8ca3}
.ec-lang span:hover{color:#fff}
.ec-lang span.on{background:#9b7bf0;color:#fff}
.ec-win{position:relative}
.ec-win>.ec-lang{position:absolute;top:12px;right:14px;z-index:2}
.ec-set-right{display:flex;align-items:center;gap:12px}

#ec-root *::-webkit-scrollbar,#ec-set-panel::-webkit-scrollbar,#ec-set-panel *::-webkit-scrollbar,#ec-lightbox *::-webkit-scrollbar{width:5px!important;height:5px!important}
#ec-root *::-webkit-scrollbar-track,#ec-set-panel::-webkit-scrollbar-track,#ec-set-panel *::-webkit-scrollbar-track{background:transparent!important;border:0!important}
#ec-root *::-webkit-scrollbar-thumb,#ec-set-panel::-webkit-scrollbar-thumb,#ec-set-panel *::-webkit-scrollbar-thumb{background:#3b0f1a!important;border-radius:3px!important;border:0!important}
#ec-root *::-webkit-scrollbar-thumb:hover,#ec-set-panel::-webkit-scrollbar-thumb:hover,#ec-set-panel *::-webkit-scrollbar-thumb:hover{background:#9b7bf0!important}
#ec-root *::-webkit-scrollbar-corner,#ec-set-panel::-webkit-scrollbar-corner,#ec-set-panel *::-webkit-scrollbar-corner,#ec-root *::-webkit-scrollbar-button,#ec-set-panel *::-webkit-scrollbar-button{background:transparent!important;display:none!important}
#ec-lightbox{position:fixed;inset:0;z-index:100000;background:#000d;display:flex;align-items:center;justify-content:center;overflow:hidden;cursor:zoom-out}
#ec-lightbox img{max-width:88vw;max-height:84vh;transform-origin:center;cursor:grab;user-select:none;border-radius:6px;box-shadow:0 10px 50px #000}
.ec-lb-bar{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;gap:8px;align-items:center;background:#09080ddd;border:1px solid #ffffff1a;border-radius:10px;padding:6px 8px;font:12px system-ui;color:#c9c9d6;cursor:default;white-space:nowrap}
.ec-lb-bar .ec-btn{margin:0;padding:6px 10px}

.ec-ultra{display:flex;align-items:center;gap:16px;padding:16px 18px;margin:4px 0 14px;border-radius:14px;background:linear-gradient(135deg,#140d22,#0e0c13);border:1px solid #9b7bf040}
.ec-ultra.on{border-color:#9b7bf0;box-shadow:0 0 0 1px #9b7bf055 inset}
.ec-ultra-t{flex:1;display:flex;flex-direction:column;gap:6px}
.ec-ultra-t b{font:800 17px system-ui;color:#fff}
.ec-ultra-t span{font-size:12.5px;line-height:1.5;color:#b9b9c8}
.ec-ultra .ec-toggle{transform:scale(1.35);transform-origin:right center}
.ec-tgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;margin:6px 0 10px}
.ec-tcard{background:#0e0c13;border:1px solid #ffffff12;border-radius:12px;overflow:hidden}
.ec-tcard.on{border-color:#9b7bf0;box-shadow:0 0 0 1px #9b7bf055}
.ec-tprev{aspect-ratio:16/9;background:#141419}
.ec-tprev img{width:100%;height:100%;object-fit:cover;display:block}
.ec-tinfo{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px}
.ec-tinfo b{display:block;font-size:13px;color:#fff}.ec-tinfo span{display:block;font-size:11.5px;color:#8c8ca3;margin-top:2px}
.ec-tinfo .ec-btn{margin:0;padding:6px 12px;white-space:nowrap}
.ec-tprev{position:relative}.ec-tacts{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 10px}.ec-tacts .ec-btn{margin:0;padding:5px 10px;font-size:12px}
.ec-tmock{position:absolute;inset:0;display:flex;gap:4px;padding:6px;box-sizing:border-box}
.ec-tmock i{display:block;border-radius:5px}.ec-tmock .a{width:12%}.ec-tmock .b{width:24%}.ec-tmock .c{flex:1;display:flex;flex-direction:column;gap:5px;padding:8px;border-radius:5px}
.ec-tmock .c i{height:8px;border-radius:4px}.ec-tmock .d{width:18%}
.ec-tbadge{position:absolute;left:8px;top:8px;background:#000a;color:#fff;font:700 10px system-ui;padding:3px 7px;border-radius:99px}
.ec-terr{color:#ff8a8a;font-size:11px;padding:0 12px 10px;word-break:break-all}
.ec-main-top{display:flex;justify-content:flex-end;margin:-34px 0 8px}
input.ec-range{width:160px;accent-color:#9b7bf0;cursor:pointer}
.ec-volv{min-width:40px;text-align:right;font:700 13px system-ui;color:#fff}
#ec-clock{position:fixed;right:12px;bottom:8px;z-index:9998;padding:3px 9px;border-radius:8px;background:#09080dcc;border:1px solid #ffffff14;color:#c9c9d6;font:600 12px system-ui;pointer-events:none}
#ec-toast{position:fixed;left:50%;bottom:70px;transform:translateX(-50%);z-index:100001;padding:8px 14px;border-radius:10px;background:#09080dee;border:1px solid #9b7bf055;color:#fff;font:600 13px system-ui}
.ec-area{width:100%;min-height:96px;resize:vertical;box-sizing:border-box;background:#050408;border:1px solid #ffffff14;border-radius:8px;color:#e6e6ee;padding:8px 10px;font:12px ui-monospace,Consolas,monospace}

.ec-hero{display:flex;gap:18px;align-items:center;padding:16px;margin:6px 0 4px;border-radius:14px;background:linear-gradient(135deg,#140d22,#0e0c13);border:1px solid #9b7bf02e}
.ec-hero-thumb{flex:0 0 168px}.ec-hero-r{flex:1;min-width:0}.ec-hero-r p{margin:0 0 12px;font-size:13px;line-height:1.5;color:#d6d6e0}
.ec-hero-b{display:flex;gap:8px;flex-wrap:wrap}.ec-hero-b .ec-btn{margin:0}
.ec-thumb{position:relative;width:100%;aspect-ratio:7/5;border-radius:7px;overflow:hidden;border:1px solid #ffffff14}
.ec-presets{display:grid;grid-template-columns:repeat(auto-fill,minmax(128px,1fr));gap:10px;margin:6px 0 10px}
.ec-pcard{padding:6px;border-radius:10px;background:#0e0c13;border:1px solid #ffffff12;cursor:pointer;text-align:center;transition:border-color .12s,transform .12s}
.ec-pcard:hover{border-color:#9b7bf077;transform:translateY(-1px)}.ec-pcard.on{border-color:#9b7bf0;box-shadow:0 0 0 1px #9b7bf055}
.ec-pcard b{display:block;margin-top:6px;font-size:12px;color:#e6e6ee}
.ec-crow{display:flex;align-items:center;gap:14px;padding:10px 12px;margin:6px 0;border-radius:12px;background:#0e0c13;border:1px solid #ffffff10}
.ec-crow-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.ec-crow-t b{font-size:13px;color:#f0f0f6}.ec-crow-t span{font-size:12px;color:#8d8d9c}
.ec-crow .ec-btn{margin:0;padding:6px 12px}
input.ec-swatch{width:46px;height:46px;padding:0;border:1px solid #ffffff1f;border-radius:10px;background:none;cursor:pointer;flex:0 0 auto}
input.ec-swatch::-webkit-color-swatch-wrapper{padding:0}input.ec-swatch::-webkit-color-swatch{border:0;border-radius:9px}

/* ===== Оформление меню v2: крупнее и контрастнее шрифт, аккуратнее отступы ===== */
.ec-win{font-size:14.5px;background:radial-gradient(900px 420px at 85% -10%,#9b7bf014,transparent 60%),#09080d;border-color:#ffffff1a}
.ec-side{background:linear-gradient(180deg,#08070c,#050408);border-right:1px solid #ffffff0d;padding:20px 12px}
.ec-head{padding:2px 8px 16px}.ec-head b{font-size:17px;letter-spacing:.01em}.ec-head span{color:#bda8ff;font-weight:700}
.ec-tab{display:flex;align-items:center;gap:11px;padding:9px 12px;font-size:15px;font-weight:600;color:#b3b3c6;position:relative;transition:background .12s,color .12s}
.ec-tab.on{background:linear-gradient(90deg,#9b7bf03d,#9b7bf014);color:#fff}
.ec-tab.on::before{content:"";position:absolute;left:-12px;top:8px;bottom:8px;width:3px;border-radius:0 3px 3px 0;background:#ac92ff;box-shadow:0 0 10px #ac92ff}
.ec-main{padding:50px 30px 26px}
.ec-main h2{font-size:24px;font-weight:800;letter-spacing:.01em;margin-bottom:6px}
.ec-sub{color:#a3a3b8;font-size:13.5px;line-height:1.5;margin-bottom:16px}
.ec-sec{display:flex;align-items:center;gap:10px;margin:22px 0 8px;font-size:11.5px;font-weight:800;letter-spacing:.1em;color:#bda8ff}
.ec-sec::after{content:"";flex:1;height:1px;background:linear-gradient(90deg,#bda8ff55,transparent)}
.ec-row{background:#0f0f14;border:1px solid #ffffff0b;border-radius:12px;padding:13px 16px;margin-bottom:8px;transition:border-color .12s}
.ec-row:hover{border-color:#ffffff1c}
.ec-row-t{gap:3px}.ec-row-t b{font-size:15px;font-weight:700;color:#fff}.ec-row-t span{font-size:12.5px;line-height:1.45;color:#9a9ab0}
.ec-btn{border-radius:9px;font-weight:700;font-size:13px}
.ec-btn.ghost{background:#1a1a22;border:1px solid #ffffff12}
select.ec-sel{background:#1a1a22;border:1px solid #ffffff12;border-radius:8px;padding:7px 8px;font-size:13px}
.ec-stabs{gap:26px}.ec-stab{font-size:14.5px}
.ec-note{font-size:12.5px;color:#9a9ab0}
.ec-main-top{gap:10px;align-items:center}

/* ===== Новогодний режим ===== */
.ec-xmas{display:inline-flex;align-items:center;gap:7px;padding:3px 8px 3px 5px;border:1px solid #ffffff1f;border-radius:8px;cursor:pointer;user-select:none}
.ec-xmas:hover{border-color:#ffffff40}
.ec-xmas svg{width:20px;height:24px;display:block;image-rendering:pixelated;shape-rendering:crispEdges}
.ec-xmas .ec-toggle{transform:scale(.82);transform-origin:center}
.ec-xmas.on{border-color:#2ecc71aa;box-shadow:0 0 10px #2ecc7133 inset}
.ec-xfx{position:absolute;inset:0;pointer-events:none;z-index:3;overflow:hidden;border-radius:inherit}
#ec-set-panel>.ec-xfx-s{position:sticky;top:0;height:0;z-index:5;pointer-events:none}
#ec-set-panel>.ec-xfx-s>.ec-xfx{inset:auto;left:0;right:0;top:0}
.ec-snow{position:absolute;left:0;top:0;width:100%;height:100%}
.ec-garland{position:absolute;left:0;right:0;top:0;height:30px}
.ec-garland svg{position:absolute;left:0;top:0;width:100%;height:30px;overflow:visible}
.ec-garland svg{animation:ec-sway 3.2s ease-in-out infinite;transform-origin:50% 0}
@keyframes ec-sway{0%,100%{transform:translateY(0) scaleY(1)}50%{transform:translateY(1.5px) scaleY(1.12)}}
.ec-bulb{animation:ec-chase 2.2s linear infinite;opacity:.3}
.ec-bulb ellipse{transform-box:fill-box;transform-origin:50% 0;animation:ec-swing 1.6s ease-in-out infinite alternate}
@keyframes ec-chase{0%,100%{opacity:.3;filter:none}8%,22%{opacity:1;filter:drop-shadow(0 0 5px currentColor) drop-shadow(0 0 2px currentColor)}36%{opacity:.3;filter:none}}
@keyframes ec-swing{from{transform:rotate(-9deg)}to{transform:rotate(9deg)}}
html.ec-xmas-on .ec-head,html.ec-xmas-on .ec-set-title{position:relative}
html.ec-xmas-on .ec-side{padding-top:30px}
html.ec-xmas-on .ec-main-top{margin-top:-22px}
html.ec-xmas-on .ec-set-inner{padding-top:70px}
html.ec-xmas-on #ec-gem::before,html.ec-xmas-on .ec-head::before,html.ec-xmas-on .ec-set-title::before{content:"";position:absolute;background:url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 40 32'><path d='M6 24 C10 10 20 2 30 4 C34 5 36 10 35 15 C33 12 30 11 28 12 C26 16 26 20 27 24 Z' fill='%23d61f2c'/><path d='M14 9 C18 6 24 4 29 5' stroke='%23ff5a64' stroke-width='2' fill='none' stroke-linecap='round'/><rect x='3' y='22' width='28' height='8' rx='4' fill='%23ffffff'/><circle cx='35' cy='17' r='4.5' fill='%23ffffff'/></svg>") no-repeat center/contain;pointer-events:none;z-index:2}
html.ec-xmas-on #ec-gem{overflow:visible}
html.ec-xmas-on #ec-gem::before{width:20px;height:16px;left:1px;top:-6px;transform:rotate(-8deg)}
html.ec-xmas-on .ec-head::before{width:30px;height:24px;left:9px;top:-15px;transform:rotate(-6deg)}
html.ec-xmas-on .ec-set-title::before{width:30px;height:24px;left:1px;top:-16px;transform:rotate(-6deg)}
`;

  const PRESETS = {
    Ruby: { accent: '#e0115f', nameColor: '#ff5c8a', nameGlow: true, avatarBorder: '#e0115f', avatarShape: 'squircle', panelBg: '#120508' },
    Garnet: { accent: '#9b111e', nameColor: '#ff7a85', nameGlow: false, avatarBorder: '#9b111e', avatarShape: 'round', panelBg: '#0d0405' },
    Obsidian: { accent: '#c8102e', nameColor: '#f2f2f2', nameGlow: true, avatarBorder: '#c8102e', avatarShape: 'square', panelBg: '#050506' },
  };

  let tab = 'home';
  let rootEl, mainEl, sideEl, heapTimer;

  // ---------- Язык интерфейса (RU / EN) ----------
  const LBL = {
    ru: { home: 'Главная', plugins: 'Плагины', themes: 'Темы', opt: 'Оптимизация', profile: 'Профиль', cosmetics: 'Косметика', updater: 'Обновления', backup: 'Бэкап и восстановление', patch: 'Диагностика', news: 'Что нового' },
    en: { home: 'Home', plugins: 'Plugins', themes: 'Themes', opt: 'Optimization', profile: 'Profile', cosmetics: 'Cosmetics', updater: 'Updater', backup: 'Backup & Restore', patch: 'Patch Helper', news: "What's new" },
  };
  const labelOf = (id) => (LBL[cfg.lang] || LBL.ru)[id] || id;
  const headTitle = () => (cfg.lang === 'en' ? 'CrystalDiscord Settings' : 'Настройки CrystalDiscord');

  const EN = {"100% (обычный)": "100% (normal)", "Language / Язык": "Language / Язык", "Аркадный (8-бит)": "Arcade (8-bit)", "Быстро": "Fast", "Обычно": "Normal", "Плавно": "Smooth", "Очень плавно": "Very smooth", "Геймерский (в стиле CS)": "Gamer (CS style)", "Пиксельный (как в Minecraft)": "Pixel (Minecraft-like)", "Эпичный (в стиле Dota 2)": "Epic (Dota 2 style)", "Мягкий и круглый": "Soft and round", "Обычный Discord": "Default Discord", "Глитч": "Glitch", "Громкость звука набора": "Typing sound volume", "Добавить звук": "Add sound", "Загрузить тему": "Upload theme", "Звук набора": "Typing sound", "Картинка": "Picture", "Каталог тем": "Theme catalog", "Мои темы": "My themes", "Набор текста и шрифт": "Typing & font", "Звук на каждую букву в поле сообщения. «Добавить звук» — выбери MP3, WAV, OGG и др. (до 3 МБ), название файла станет названием звука.": "A sound for every letter in the message box. “Add sound” — pick an MP3, WAV, OGG etc. (up to 3 MB); the file name becomes the sound name.", "Курсор в поле сообщения плавно «доезжает» до каждой новой буквы, как SmoothType в Endcord.": "The cursor in the message box glides to each new letter, like SmoothType in Endcord.", "Меняется сразу во всём Discord (меню мода остаётся со своим шрифтом). Свои шрифты (TTF, OTF, WOFF, WOFF2) кидай в папку шрифтов и жми «Обновить».": "Changes all of Discord instantly (the mod menu keeps its own font). Drop your own fonts (TTF, OTF, WOFF, WOFF2) into the fonts folder and press “Refresh”.", "Готовые темы с GitHub: один клик — и тема скачана в папку тем и включена. Пока включена CSS-тема, свои цвета из вкладки «Цвета» не применяются, чтобы не перекрывать её.": "Ready-made themes from GitHub: one click and the theme is downloaded and enabled. While a CSS theme is on, your own colors from the Colors tab are paused so they don’t cover it.", "Если тема сломала внешний вид, выключи её здесь или включи «Безопасный режим» на главной странице.": "If a theme broke the look, turn it off here or enable Safe mode on the home page.", "Загрузи свою тему (.css, в том числе темы BetterDiscord). Мод сам скачает и вшьёт всё, что тема подгружает по ссылкам (@import, картинки), — иначе Discord их блокирует и тема не работает. Картинку для превью можно выбрать кнопкой «Картинка» или положить рядом с темой файл с тем же именем (.png/.jpg).": "Upload your own theme (.css, including BetterDiscord themes). The mod downloads and embeds everything the theme loads by link (@import, images) — otherwise Discord blocks them and the theme doesn’t work. Pick a preview with the “Picture” button or put a file with the same name (.png/.jpg) next to the theme.", "Если выключить, мод не будет ничего скачивать сам. Проверить можно кнопкой ниже.": "If turned off, the mod won’t download anything by itself. You can check with the button below.", "Мод обновляется сам: при запуске Discord и раз в 6 часов он проверяет новую версию в репозитории CrystalDiscord на GitHub, скачивает её и включает при следующем запуске Discord. Настройки, темы и плагины не трогаются.": "The mod updates itself: when Discord starts and every 6 hours it checks the CrystalDiscord repository on GitHub for a new version, downloads it and turns it on at the next Discord launch. Settings, themes and plugins are kept.", "Новогодний режим: гирлянда, снег и шапка на кристалле": "New Year mode: garland, snow and a hat on the crystal", "Обновить": "Refresh", "Обновлять автоматически": "Update automatically", "Оптимизация": "Optimization", "Отпусти ползунок, чтобы услышать.": "Release the slider to hear it.", "Папка звуков": "Sounds folder", "Папка шрифтов": "Fonts folder", "Пересобрать": "Rebuild", "Плавный курсор": "Smooth cursor", "Пример плагина CrystalDiscord": "CrystalDiscord example plugin", "Проверить": "Test", "Проверить сейчас": "Check now", "Размер текста": "Text size", "Случайный из моих": "Random from mine", "Стандартный щелчок": "Standard click", "Удалить": "Delete", "Установить": "Install", "Шрифт и размер текста": "Font and text size", "Шрифт, плавный курсор и звук при наборе сообщений.": "Font, smooth cursor and sound while typing.", "Вкладка «Косметика» теперь показывает настоящие украшения аватара, таблички имени и эффекты профиля из магазина Discord, а также значки и стиль ника. Видно друзьям с CrystalDiscord через сервер синхронизации.": "The Cosmetics tab now shows real avatar decorations, nameplates and profile effects from the Discord shop, plus badges and name style. Friends with CrystalDiscord see them via the sync server.", "Настоящая косметика из магазина Discord: украшения аватара, таблички имени, эффекты профиля, значки и стиль ника. Видна тебе и друзьям с CrystalDiscord.": "Real cosmetics from the Discord shop: avatar decorations, nameplates, profile effects, badges and name style. Visible to you and friends with CrystalDiscord.", "Так твой профиль выглядит с косметикой из мода. Ниже можно поменять имя, юзернейм и «Обо мне».": "This is how your profile looks with the mod’s cosmetics. Below you can change your name, username and About me.", "Это визуальная подмена: на аккаунте ничего не покупается и не меняется. Каталог загружается обычным запросом твоего Discord к магазину, только на чтение.": "It’s a visual swap: nothing is bought or changed on your account. The catalog is loaded with a normal read-only request from your Discord to the shop.", "Косметика из магазина Discord": "Cosmetics from the Discord shop", "Красивый фон и полупрозрачные панели.": "A beautiful background and translucent panels.", "ClearVision в красных тонах.": "ClearVision in red.", "ClearVision в синих тонах.": "ClearVision in blue.", "ClearVision в зелёных тонах.": "ClearVision in green.", "Прозрачный Discord поверх картинки.": "Transparent Discord over a picture.", "Discord в стиле Android (Material You).": "Discord in Android style (Material You).", "Discord в стиле Spotify.": "Discord in Spotify style.", "Мягкие цвета и фоновая картинка.": "Soft colors and a background picture.", "Панели «матовое стекло» поверх картинки.": "Frosted-glass panels over a picture.", "Полностью чёрная тема для AMOLED-экранов.": "A fully black theme for AMOLED screens.", "Приглушённые розово-сосновые тона.": "Muted rose-pine tones.", "Rosé Pine потемнее.": "A darker Rosé Pine.", "Светлая версия Rosé Pine.": "The light version of Rosé Pine.", "Тема загружена и включена": "Theme uploaded and enabled", "Темы загружены и включены": "Themes uploaded and enabled", "Тема удалена": "Theme deleted", "Звук добавлен": "Sound added", "Звуки добавлены": "Sounds added", "Звук удалён": "Sound deleted", "Шрифт и размер применены": "Font and size applied", "Скачиваю…": "Downloading…", "Собираю тему…": "Building theme…", 
    'Компактный чат': 'Compact chat', 'Меньше отступов между сообщениями': 'Less spacing between messages',
    'Скрыть Nitro / Магазин': 'Hide Nitro / Shop', 'Убирает вкладки Nitro и Магазин из списка ЛС': 'Removes the Nitro and Shop tabs from the DM list',
    'Тонкие скроллбары': 'Thin scrollbars', 'Узкие полосы прокрутки': 'Narrow scrollbars',
    'Скрыть кнопку подарка': 'Hide gift button', 'Убирает кнопку подарка в поле ввода сообщений': 'Removes the gift button from the message box',
    'Скрыть список участников': 'Hide member list', 'Освобождает место справа на серверах': 'Frees up space on the right in servers',
    'Плавная прокрутка': 'Smooth scrolling', 'Мягкая прокрутка списков и чата': 'Soft scrolling for lists and chat',
    'Отключить анимации': 'Disable animations', 'Убирает переходы и анимации интерфейса': 'Removes interface transitions and animations',
    'Отключить размытие': 'Disable blur', 'Выключает backdrop-filter: сильно разгружает видеокарту': 'Turns off backdrop-filter: greatly reduces GPU load',
    'Отключить тени': 'Disable shadows', 'Убирает box-shadow у элементов': 'Removes box-shadow from elements',
    'Скрыть панель «Активность»': 'Hide the "Activity" panel', 'Правая колонка на главной странице': 'The right column on the home page',
    'Рубиново-чёрная тема для всего Discord': 'Ruby-black theme for all of Discord',
    'Чисто чёрный фон (экономит энергию на OLED и снижает нагрузку)': 'Pure black background (saves power on OLED and lowers load)',
    'Приватность': 'Privacy', 'Утилиты': 'Utilities',
    'Alt + клик по аватару, баннеру, иконке сервера или картинке открывает её крупно, с зумом колесом. По мотивам ViewIcons и ImageZoom.': 'Alt + click an avatar, banner, server icon or image to open it large, with wheel zoom. Inspired by ViewIcons and ImageZoom.',
    'Тихий набор': 'Silent typing', 'Другие не видят, что ты печатаешь. По мотивам SilentTyping.': 'Others do not see that you are typing. Inspired by SilentTyping.',
    'Без телеметрии': 'No telemetry', 'Блокирует запросы аналитики Discord (science, track). Экспериментально. По мотивам NoTrack.': 'Blocks Discord analytics requests (science, track). Experimental. Inspired by NoTrack.',
    'Скрыть недоступные эмодзи': 'Hide unavailable emojis', 'Убирает из выбора эмодзи те, которыми нельзя пользоваться. Экспериментально. По мотивам BetterDiscord HideDisabledEmojis.': 'Removes emojis you cannot use from the picker. Experimental. Inspired by BetterDiscord HideDisabledEmojis.',
    'Новые плагины, тонкий скроллбар': 'New plugins, thin scrollbar', 'ViewIcons + ImageZoom, Тихий набор, Без телеметрии, Скрыть недоступные эмодзи. Скроллбар в цвет темы.': 'ViewIcons + ImageZoom, Silent typing, No telemetry, Hide unavailable emojis. Scrollbar in the theme color.',
    "Режим стримера": "Streamer mode", "Размывает сообщения, ники и аватары, при наведении показывает. Экспериментально.": "Blurs messages, names and avatars, reveals them on hover. Experimental.",
    "Скрыть кнопку стикеров": "Hide sticker button", "Убирает кнопку стикеров в поле ввода. Экспериментально.": "Removes the sticker button from the message box. Experimental.",
    "Скрыть кнопку GIF": "Hide GIF button", "Убирает кнопку GIF в поле ввода. Экспериментально.": "Removes the GIF button from the message box. Experimental.",
    "Скрыть кнопку эмодзи": "Hide emoji button", "Убирает кнопку эмодзи в поле ввода. Экспериментально.": "Removes the emoji button from the message box. Experimental.",
    "Скрыть кнопку приложений": "Hide apps button", "Убирает кнопку запуска приложений в поле ввода. Экспериментально.": "Removes the app launcher button from the message box. Experimental.",
    "Скрыть Входящие и Справку": "Hide Inbox and Help", "Убирает кнопки «Входящие» и «Справка» в верхней панели. Экспериментально.": "Removes the Inbox and Help buttons from the top bar. Experimental.",
    "Скрыть рамки аватаров": "Hide avatar decorations", "Убирает декоративные рамки вокруг аватаров. Экспериментально.": "Hides decorative frames around avatars. Experimental.",
    "Скрыть теги серверов": "Hide server tags", "Убирает значки с тегами серверов рядом с ником. Экспериментально.": "Hides server tag badges next to names. Experimental.",
    "Скрыть метки BOT": "Hide BOT tags", "Убирает метки BOT и APP рядом с ником. Экспериментально.": "Hides BOT and APP labels next to names. Experimental.",
    "Скрыть превью ссылок": "Hide link previews", "Не показывает встроенные карточки ссылок в чате. Экспериментально.": "Hides embedded link cards in chat. Experimental.",
    "Скрыть вложения": "Hide attachments", "Прячет картинки и файлы в сообщениях. По мотивам HideAttachments. Экспериментально.": "Hides images and files in messages. Inspired by HideAttachments. Experimental.",
    "Время всегда видно": "Always show timestamps", "Показывает время у каждого сообщения без наведения. Экспериментально.": "Shows the time on every message without hovering. Experimental.",
    "Квадратные аватары": "Square avatars", "Скругляет аватары как плитки вместо кругов. Экспериментально.": "Makes avatars rounded tiles instead of circles. Experimental.",
    "Крупный текст чата": "Larger chat text", "Увеличивает шрифт сообщений.": "Increases the message font size.",
    "Крупные эмодзи": "Larger emojis", "Делает эмодзи в сообщениях больше.": "Makes emojis in messages bigger.",
    "Скрыть реакции": "Hide reactions", "Прячет реакции под сообщениями.": "Hides reactions below messages.",
    "Скрыть «кто-то печатает»": "Hide typing indicator", "Убирает строку с индикатором набора. Экспериментально.": "Removes the typing indicator line. Experimental.",
    "Скрыть сообщения заблокированных": "Hide blocked messages", "Убирает серые плашки «заблокированные сообщения». Экспериментально.": "Removes the grey “blocked messages” bars. Experimental.",
    "Рубиновый акцент": "Ruby accent", "Перекрашивает фирменный цвет Discord в рубиновый. Экспериментально.": "Recolors Discord’s brand color to ruby. Experimental.",
    "Подсветка сообщения": "Message highlight", "Мягкая рубиновая подсветка сообщения под курсором. Экспериментально.": "Soft ruby highlight on the hovered message. Experimental.",
    "Скрыть кнопки звонков": "Hide call buttons", "Убирает кнопки голосового и видеозвонка в личных сообщениях. Экспериментально.": "Removes the voice and video call buttons in DMs. Experimental.",
    "Без подсветки упоминаний": "No mention highlight", "Убирает цветной фон у сообщений с упоминанием. Экспериментально.": "Removes the colored background from messages that mention you. Experimental.",
    "Скрыть «Добавить сервер» и «Найти»": "Hide Add server and Discover", "Убирает две кнопки внизу списка серверов. Экспериментально.": "Removes the two buttons at the bottom of the server list. Experimental.",
    "Без отчётов об ошибках": "No crash reports", "Блокирует отправку отчётов об ошибках в Sentry. Экспериментально.": "Blocks error reports sent to Sentry. Experimental.",
    "Автозамена текста": "Text replace", "Заменяет слова в отправляемых сообщениях по твоим правилам (внизу страницы). По мотивам TextReplace. Экспериментально.": "Replaces words in outgoing messages using your rules (at the bottom of the page). Inspired by TextReplace. Experimental.",
    "Чистые ссылки": "Clean links", "Вырезает трекеры (utm, fbclid, gclid) из ссылок в отправляемых сообщениях. По мотивам ClearURLs. Экспериментально.": "Strips trackers (utm, fbclid, gclid) from links in outgoing messages. Inspired by ClearURLs. Experimental.",
    "Ответ без пинга": "Reply without ping", "Ответы по умолчанию не упоминают автора. По мотивам NoReplyMention. Экспериментально.": "Replies do not ping the author by default. Inspired by NoReplyMention. Experimental.",
    "Эмодзи ссылкой": "Emoji as link", "Alt + Shift + клик по эмодзи или стикеру в чате копирует ссылку на картинку. Вставь её в сообщение, и Discord покажет картинку (идея FakeNitro). Экспериментально.": "Alt + Shift + click an emoji or sticker in chat to copy its image link. Paste it into a message and Discord shows the image (the FakeNitro idea). Experimental.",
    "Быстрое копирование текста": "Quick copy text", "Ctrl + Alt + клик по сообщению копирует его текст. Экспериментально.": "Ctrl + Alt + click a message to copy its text. Experimental.",
    "Часы в углу": "Corner clock", "Маленькие часы в правом нижнем углу окна.": "A small clock in the bottom right corner of the window.",
    "Автозамена: правила": "Text replace rules",
    "Одно правило на строку в виде «слово => замена». Работает, когда включён плагин «Автозамена текста».": "One rule per line as “word => replacement”. Works when the “Text replace” plugin is on.",
    "Копировано": "Copied",
    "Ссылка скопирована": "Link copied",
    "Текст скопирован": "Text copied",
    "Не удалось скопировать": "Could not copy",
    "Сорок плагинов": "Forty plugins",
    "30 новых плагинов: приватность, чат, интерфейс, автозамена, чистые ссылки, часы, эмодзи ссылкой. Новые правила в стартовых наборах.": "30 new plugins: privacy, chat, interface, text replace, clean links, clock, emoji as link. New starter sets.",
    "Стример": "Streamer",
    "Чистый чат": "Clean chat",
    "Цвета применяются ко всему Discord сразу, пока ты двигаешь выбор цвета. Сохранять ничего не нужно.": "Colors are applied to all of Discord instantly while you pick them. Nothing to save.",
    "Удиви меня": "Surprise me",
    "Вернуть вид Discord": "Restore Discord look",
    "Начни с готового вида": "Start from a ready look",
    "Цвета": "Colors",
    "Акцент": "Accent",
    "Кнопки, ссылки и переключатели.": "Buttons, links and switches.",
    "Фон чата": "Chat background",
    "Основная область сообщений.": "The main message area.",
    "Боковая панель": "Sidebar",
    "Список каналов и личных сообщений.": "Channel and DM list.",
    "Самый тёмный": "Darkest",
    "Список серверов и верхняя полоса.": "Server list and top bar.",
    "Карточки и поля": "Cards and fields",
    "Окна, меню и поле ввода.": "Windows, menus and the message box.",
    "Текст": "Text",
    "Основной цвет текста.": "Main text color.",
    "Приглушённый текст": "Muted text",
    "Подписи и неактивные значки.": "Captions and inactive icons.",
    "Ссылки": "Links",
    "Цвет ссылок и упоминаний.": "Link and mention color.",
    "Красить всё": "Paint everything",
    "Файлы и готовые CSS-темы": "Files and ready CSS themes",
    "Готовые темы, твои .css файлы и собственный CSS. Они накладываются поверх цветов выше.": "Ready themes, your .css files and custom CSS. They are layered over the colors above.",
    "Если тема сломала внешний вид, включи «Безопасный режим» на странице CrystalDiscord или нажми «Вернуть вид Discord».": "If a theme broke the look, turn on Safe mode on the CrystalDiscord page or press “Restore Discord look”.",
    "Сбросить": "Reset",
    "Полночь": "Midnight",
    "Неон": "Neon",
    "Лес": "Forest",
    "Мягкая": "Soft",
    "Океан": "Ocean",
    "Закат": "Sunset",
    "Роза": "Rose",
    "Моно": "Mono",
    "Аметист": "Amethyst",
    "Золото": "Gold",
    "Тема как у Nitro": "Nitro-style theme",
    "Редактор тем: 12 готовых видов, цвета с мгновенным применением, режим «Красить всё», кнопка «Удиви меня».": "Theme editor: 12 ready looks, instantly applied colors, a “Paint everything” mode and a “Surprise me” button.",
    "Ленивая отрисовка сообщений": "Lazy message rendering",
    "Не рисует сообщения вне экрана: длинные чаты листаются плавнее. Экспериментально.": "Skips drawing off-screen messages so long chats scroll smoother. Experimental.",
    "Без эффектов профиля": "No profile effects",
    "Убирает анимированные эффекты и рамки аватаров. Экспериментально.": "Removes animated profile effects and avatar frames. Experimental.",
    "Без свечения текста": "No text glow",
    "Убирает text-shadow и drop-shadow у текста и значков.": "Removes text-shadow and drop-shadow from text and icons.",
    "Фоновый режим (когда Discord свёрнут)": "Background mode (when Discord is minimized)",
    "Экономия в фоне": "Background saving",
    "Когда Discord свёрнут или спрятан в трей, он остаётся работать, но тратит гораздо меньше. Уведомления приходят, а во время звонка ничего не останавливается, так что ты слышишь друзей и они слышат тебя.": "When Discord is minimized or hidden in the tray it keeps running but uses far less. Notifications still arrive, and nothing is stopped during a call, so you hear your friends and they hear you.",
    "Режим": "Mode",
    "Лёгкий: страница замедляется, уведомления приходят сразу. Заморозка: страница стоит почти всё время и просыпается на пару секунд.": "Light: the page is slowed down, notifications arrive right away. Freeze: the page stands still most of the time and wakes up for a couple of seconds.",
    "Лёгкий": "Light",
    "Заморозка": "Freeze",
    "Включать через": "Turn on after",
    "Сколько ждать после сворачивания.": "How long to wait after minimizing.",
    "Сразу": "Immediately",
    "5 секунд": "5 seconds",
    "15 секунд": "15 seconds",
    "30 секунд": "30 seconds",
    "1 минута": "1 minute",
    "2 минуты": "2 minutes",
    "10 секунд": "10 seconds",
    "20 секунд": "20 seconds",
    "Просыпаться каждые": "Wake up every",
    "Только для заморозки. Так приходят уведомления и не пропадает соединение. Уведомление может задержаться на это время.": "Freeze mode only. This is how notifications arrive and the connection stays alive. A notification can be delayed by up to this time.",
    "Замедление в лёгком режиме": "Light mode slowdown",
    "Во сколько раз замедлить страницу, пока она свёрнута.": "How many times to slow the page down while minimized.",
    "2 раза": "2 times",
    "4 раза": "4 times",
    "6 раз": "6 times",
    "10 раз": "10 times",
    "Низкий приоритет в фоне": "Low priority in background",
    "Игры и другие программы получают больше процессора, пока Discord свёрнут.": "Games and other programs get more CPU while Discord is minimized.",
    "Очистка памяти при сворачивании": "Free memory on minimize",
    "Освобождает неиспользуемую память страницы, когда окно уходит в фон.": "Frees unused page memory when the window goes to the background.",
    "Состояние фонового режима": "Background mode status",
    "Обновить состояние": "Refresh status",
    "Освободить память сейчас": "Free memory now",
    "Режим «Заморозка» использует отладочный интерфейс Chromium. Если он не поддерживается, мод сам останется в лёгком режиме. Что именно произошло, видно в состоянии выше.": "Freeze mode uses Chromium’s debugging interface. If it is not supported the mod stays in light mode on its own. What exactly happened is shown in the status above.",
    "Фоновый режим": "Background mode", "Сверхэкономия в фоне": "Ultra background saving",
    "Кристалл всегда на месте": "Crystal always in place", "Кристалл в верхней панели больше не пропадает в чатах и на других страницах.": "The crystal in the top bar no longer disappears in chats and on other pages.",
    "Экономия при свёрнутом Discord: лёгкий режим и заморозка, которая не мешает звонкам и уведомлениям. Новые оптимизации.": "Savings while Discord is minimized: light mode and a freeze that does not interfere with calls and notifications. New optimizations.",
    "Косметика": "Cosmetics",
    "Нет": "None",
    "Украшения для аватара, имени и профиля. Их рисует мод, поэтому видны они только тебе на твоём экране, а другим людям твой профиль не меняется.": "Decorations for your avatar, name and profile. The mod draws them, so only you see them on your screen and your profile does not change for other people.",
    "Украшение аватара": "Avatar decoration",
    "Табличка имени": "Name plate",
    "Рамка профиля": "Profile frame",
    "Эффект профиля": "Profile effect",
    "Подсвечивает твоё имя в списке участников и в личных сообщениях.": "Highlights your name in the member list and in direct messages.",
    "Показывается вокруг карточки твоего профиля: нажми на свой аватар внизу слева.": "Shown around your profile card: click your avatar at the bottom left.",
    "Анимация поверх карточки твоего профиля.": "An animation over your profile card.",
    "Сбросить всё": "Reset all",
    "Украшения аватара работают, если у тебя свой аватар (не стандартный). Названия элементов в Discord меняются, поэтому в каких-то местах украшение может не появиться.": "Avatar decorations work if you have your own avatar (not the default one). Discord’s element names change, so in some places a decoration may not appear.",
    "Косметика профиля": "Profile cosmetics",
    "16 украшений аватара, 8 табличек имени, 6 рамок и 10 эффектов профиля. Видны только тебе.": "16 avatar decorations, 8 name plates, 6 frames and 10 profile effects. Only you see them.",
    "Рубиновое кольцо": "Ruby ring",
    "Кристальная корона": "Crystal crown",
    "Неоновое кольцо": "Neon ring",
    "Огненный круг": "Ring of fire",
    "Радуга": "Rainbow",
    "Ледяной круг": "Ice ring",
    "Золотое кольцо": "Gold ring",
    "Пунктир": "Dashed ring",
    "Нимб": "Halo",
    "Кошачьи ушки": "Cat ears",
    "Рожки": "Horns",
    "Звёздная пыль": "Stardust",
    "Пульс": "Pulse",
    "Глитч": "Glitch",
    "Крылья": "Wings",
    "Лавр": "Laurel",
    "Рубин": "Ruby",
    "Неон": "Neon",
    "Золото": "Gold",
    "Лёд": "Ice",
    "Лес": "Forest",
    "Закат": "Sunset",
    "Галактика": "Galaxy",
    "Моно": "Mono",
    "Рубиновая": "Ruby",
    "Неоновая": "Neon",
    "Золотая": "Gold",
    "Радужная": "Rainbow",
    "Огненная": "Fire",
    "Ледяная": "Ice",
    "Искры": "Embers",
    "Снег": "Snow",
    "Лепестки": "Petals",
    "Звёзды": "Stars",
    "Рубиновый дождь": "Ruby rain",
    "Пузыри": "Bubbles",
    "Матрица": "Matrix",
    "Светлячки": "Fireflies",
    "Конфетти": "Confetti",
    "Сердечки": "Hearts",
    "Снежный барс": "Snow leopard",
    "Тёмные розы": "Dark roses",
    "Тёмное сердце": "Dark heart",
    "Наборы": "Sets",
    "Один клик ставит аватар, табличку и рамку из одного набора.": "One click sets the avatar, name plate and frame from one set.",
    "Свои файлы": "Your own files",
    "Положи свои картинки (PNG, WebP, GIF, JPG, для эффектов ещё WebM, до 4 МБ) в папки avatar, plate, frame и effect внутри папки косметики, нажми «Обновить список», и они появятся в списках выше. Используй только то, на что у тебя есть права.": "Put your own images (PNG, WebP, GIF, JPG, plus WebM for effects, up to 4 MB) into the avatar, plate, frame and effect folders inside the cosmetics folder, press “Refresh list” and they will appear in the lists above. Use only files you have the rights to.",
    "Открыть папку косметики": "Open cosmetics folder",
    "Обновить список": "Refresh list",
    "Наборы Снежный барс, Тёмные розы, Тёмное сердце и свои файлы косметики.": "Sets Snow leopard, Dark roses, Dark heart, plus your own cosmetics files.",
    "Наборы и свои файлы": "Sets and your own files",
    'Прочитать всё': 'Read all', 'Кнопка «Прочитать всё» слева над списком серверов: одним нажатием отмечает прочитанными все сообщения на всех серверах, в ветках и в личных сообщениях.': 'A “Read all” button on the left above the server list: one click marks every message as read across all servers, threads and DMs.',
    'Чат': 'Chat', 'Интерфейс': 'Interface', 'Внешний вид': 'Appearance', 'Свои': 'Custom',
    'Популярное': 'Popular', 'Свой': 'Custom', 'Описание': 'Description',
    'Главная': 'Home', 'Что нового': "What's new", 'Плагины': 'Plugins', 'Темы': 'Themes', 'Диагностика': 'Diagnostics',
    'Включено': 'Enabled', 'Выключено': 'Disabled', 'Всего': 'Total', 'Профили': 'Profiles',
    'Сохранить текущие как профиль': 'Save current as profile', 'Стартовые наборы': 'Starter sets',
    'Сохрани включённые плагины как профиль, например «Игры» или «Работа», и переключайся между ними в один клик.': 'Save your enabled plugins as a profile, e.g. "Games" or "Work", and switch between them in one click.',
    'Название профиля': 'Profile name', 'Сохранить': 'Save', 'Минимальный': 'Minimal', 'Чистый интерфейс': 'Clean interface', 'Выключить всё': 'Turn everything off',
    'Папка плагинов': 'Plugins folder', 'Положи сюда .js файл, и он появится в списке': 'Drop a .js file here and it will appear in the list',
    'Поиск по плагинам…': 'Search plugins…', 'Показать все': 'Show all', 'Только включённые': 'Enabled only', 'Только выключенные': 'Disabled only',
    'Все теги': 'All tags', 'Ничего не найдено': 'Nothing found',
    'Открыть папку плагинов': 'Open plugins folder', 'Перезагрузить Discord': 'Reload Discord',
    'Включённые плагины запускаются сразу, а выключенные полностью отключаются после перезагрузки. Ставь только плагины, которым доверяешь: они получают полный доступ к странице Discord.': 'Enabled plugins start right away; disabled ones are fully turned off after a reload. Only install plugins you trust: they get full access to the Discord page.',
    'недоступно': 'unavailable', 'Снижают нагрузку на видеокарту и процессор, особенно на слабых ПК.': 'Reduce GPU and CPU load, especially on low-end PCs.',
    'Память страницы (JS)': 'Page memory (JS)', 'Использовано сейчас': 'Used now', 'Обновляется каждые 2 секунды': 'Updates every 2 seconds',
    'Настройки': 'Settings', 'Обслуживание': 'Maintenance', 'Очистить кэш': 'Clear cache', 'Кэш очищен.': 'Cache cleared.',
    'Сбросить': 'Reset', 'Как в Discord': 'Like Discord', 'Круг': 'Circle', 'Скруглённый': 'Rounded', 'Квадрат': 'Square',
    'Оформление твоей панели пользователя. Видно только тебе, на сервере Discord ничего не меняется.': 'Styling of your user panel. Only you can see it; nothing changes on the Discord server.',
    'Пресеты': 'Presets', 'Сбросить всё': 'Reset all', 'Цвета': 'Colors', 'Акцентный цвет': 'Accent color', 'Кнопки, ссылки и выделения': 'Buttons, links and highlights',
    'Цвет ника': 'Name color', 'В панели пользователя': 'In the user panel', 'Свечение ника': 'Name glow', 'Работает вместе с цветом ника': 'Works together with the name color',
    'Фон панели': 'Panel background', 'Панель пользователя внизу слева': 'The user panel at the bottom left', 'Аватар': 'Avatar',
    'Обводка аватара': 'Avatar outline', 'Цветная рамка вокруг аватара': 'A colored frame around the avatar', 'Форма аватара': 'Avatar shape', 'Только в твоей панели': 'Only in your panel',
    'Настоящий профиль (аватар, баннер, «обо мне») меняется в настройках самого Discord. Мод не обращается к API и не трогает твой токен.': 'Your real profile (avatar, banner, "about me") is changed in Discord\'s own settings. The mod does not call the API and never touches your token.',
    'Где меню': 'Where the menu is', 'Кристалл в верхней панели (на главной) и «Настройки мода» в настройках Discord': 'The crystal in the top bar (on the home page) and "Mod settings" in Discord settings',
    'Запасной вариант': 'Fallback', 'Если пункта в настройках нет, открой меню горячей клавишей': 'If the settings entry is missing, open the menu with the hotkey',
    'Папка мода': 'Mod folder', 'Настройки и плагины': 'Settings and plugins',
    'Сначала укажи ссылку на файл обновлений': 'Enter the update file link first', 'Нет': 'None',
    'Моды, темы, оптимизация и профиль для Discord.': 'Mods, themes, optimization and profile for Discord.',
    'Открой Updater, чтобы узнать подробности': 'Open Updater for details', 'Открыть Updater': 'Open Updater',
    'Значок VIP': 'VIP badge', 'Игровой режим': 'Game mode', 'Активность «Играет в CrystalDiscord» · VIP': 'Activity "Playing CrystalDiscord" · VIP', 'Активность «Играет в CrystalDiscord» · выключить можно с VIP': 'Activity "Playing CrystalDiscord" · VIP can turn it off', 'Безопасный режим': 'Safe mode', 'Оформление': 'Appearance', 'Настроить': 'Customize',
    'Память': 'Memory', 'Процессор': 'CPU', 'Discord сейчас': 'Discord now',
    'Все процессы Discord, как в диспетчере задач. Обновляется каждую секунду.': 'All Discord processes, like Task Manager. Updates every second.',
    'Нагрузка Discord на процессор, как в диспетчере задач.': 'Discord CPU load, like Task Manager.',
    'Пауза анимаций вне фокуса': 'Pause animations when unfocused', 'Без анимаций при наведении': 'No hover animations', 'Быстрый вывод текста': 'Fast text rendering', 'Без автозапуска GIF-превью': 'No GIF preview autoplay', 'Готово': 'Done', 'Ошибка': 'Error', 'Освободить': 'Free up', 'всё в порядке': 'all good', 'Другие действия': 'More actions',
    'Меню: кристалл вверху на главной или Ctrl + Shift + E. После обновления Discord мод может пропасть: запусти CrystalDiscord Setup и нажми «Починка».': 'Menu: the crystal at the top of the home page, or Ctrl + Shift + E. The mod may disappear after a Discord update: run CrystalDiscord Setup and press "Repair".',
    'История версий CrystalDiscord.': 'CrystalDiscord version history.',
    'Страница плагинов, язык': 'Plugins page, language', 'Новая страница плагинов со статистикой, профилями, поиском и фильтрами; переключатель языка RU / EN.': 'A new plugins page with stats, profiles, search and filters; RU / EN language switch.',
    'Новое меню': 'New menu', 'Быстрые переключатели, оформление, память, список разделов с разделителями, более тёмная тема.': 'Quick toggles, appearance, memory, a section list with dividers, a darker theme.',
    'Раздел CrystalDiscord Settings: плагины, темы, оптимизация, профиль, Updater, Backup & Restore, Patch Helper. Безопасный режим.': 'CrystalDiscord Settings section: plugins, themes, optimization, profile, Updater, Backup & Restore, Patch Helper. Safe mode.',
    'Кристалл': 'Crystal', 'Кристалл в верхней панели на главной странице, меню по клику.': 'A crystal in the top bar on the home page, with a menu on click.',
    'Настройки Discord': 'Discord settings', 'Пункт мода в настройках Discord, запасная горячая клавиша.': 'A mod entry in Discord settings and a fallback hotkey.',
    'Первый релиз': 'First release', 'Моды, оптимизация и профиль.': 'Mods, optimization and profile.',
    'Готовые темы, твои .css файлы и собственный CSS.': 'Ready-made themes, your .css files and custom CSS.',
    'Встроенные': 'Built-in', 'Твои темы (папка themes)': 'Your themes (themes folder)',
    'Тем пока нет. Положи .css файл в папку тем и нажми «Обновить список».': 'No themes yet. Put a .css file into the themes folder and press "Refresh list".',
    'Открыть папку тем': 'Open themes folder', 'Обновить список': 'Refresh list', '/* твой CSS, применяется сразу */': '/* your CSS, applied instantly */', 'Свой CSS': 'Custom CSS',
    'Если тема сломала внешний вид, включи «Безопасный режим» на странице CrystalDiscord.': 'If a theme broke the look, turn on "Safe mode" on the CrystalDiscord page.',
    'Открыть страницу загрузки': 'Open download page',
    'Проверка новых версий мода. Мод сам ничего не скачивает и не устанавливает: он только сообщает о новой версии.': 'Checks for new mod versions. The mod never downloads or installs anything by itself; it only tells you about a new version.',
    'Текущая версия': 'Current version', 'Ссылка на файл обновлений (JSON, https)': 'Update file link (JSON, https)',
    'Формат файла: {"version":"1.3.0","url":"https://твой-сайт/CrystalDiscord Setup.exe","notes":"Что нового"}': 'File format: {"version":"1.3.0","url":"https://your-site/CrystalDiscord Setup.exe","notes":"What\'s new"}',
    'Проверять при запуске': 'Check on startup', 'Один запрос к твоей ссылке при старте Discord': 'One request to your link when Discord starts',
    'Проверить обновления': 'Check for updates', 'Проверяю…': 'Checking…',
    'Чтобы обновить мод: скачай новый CrystalDiscord Setup.exe и нажми «Починка» или «Установка». Твои настройки и плагины сохранятся.': 'To update the mod: download the new CrystalDiscord Setup.exe and press "Repair" or "Install". Your settings and plugins are kept.',
    'Неверная ссылка': 'Invalid link', 'Нужна ссылка https://': 'An https:// link is required', 'В ответе нет поля version': 'The response has no "version" field',
    'Это не файл настроек CrystalDiscord': 'This is not a CrystalDiscord settings file', 'Не удалось прочитать файл': 'Could not read the file',
    'Снимок настроек': 'Settings snapshot', 'Восстановить': 'Restore', 'Настройки восстановлены': 'Settings restored', 'Снимок повреждён': 'The snapshot is corrupted',
    'Снимков пока нет.': 'No snapshots yet.', 'Сбросить все настройки': 'Reset all settings', 'Точно сбросить? Нажми ещё раз': 'Really reset? Press again',
    'Настройки сброшены (перед этим создан снимок)': 'Settings reset (a snapshot was created first)',
    'Сохрани настройки в файл, перенеси на другой ПК или откатись к снимку.': 'Save settings to a file, move them to another PC, or roll back to a snapshot.',
    'Файл настроек': 'Settings file', 'Экспорт в файл': 'Export to file', 'Не удалось сохранить': 'Could not save', 'Импорт из файла': 'Import from file',
    'Настройки импортированы': 'Settings imported', 'Снимки': 'Snapshots', 'Создать снимок сейчас': 'Create snapshot now', 'Снимок создан': 'Snapshot created', 'Сброс': 'Reset',
    'Боковая панель Discord': 'Discord sidebar', 'Панель пользователя (внизу слева)': 'User panel (bottom left)', 'Аватар в панели пользователя': 'Avatar in the user panel',
    'Список сообщений (только внутри чата)': 'Message list (inside a chat only)', 'Колонка «Активность» (только на главной)': '"Activity" column (home page only)',
    'Меню настроек Discord (только когда открыты)': 'Discord settings menu (only when open)',
    'Загружаю журнал…': 'Loading log…', '(журнал пуст)': '(log is empty)', '(не удалось прочитать)': '(could not read)',
    'Диагностика: показывает, что работает, а что сломалось после обновления Discord.': 'Diagnostics: shows what works and what broke after a Discord update.',
    'Проверка элементов Discord': 'Discord element check', 'не найдено': 'not found',
    'Если элемент «не найден» на нужной странице, значит Discord сменил вёрстку и связанный мод нужно обновить. Некоторые элементы видны только на своей странице.': 'If an element is "not found" on the right page, Discord changed its layout and the related mod needs updating. Some elements only appear on their own page.',
    'Отчёт для поддержки': 'Support report', 'Скопировать отчёт': 'Copy report', 'Скопировано': 'Copied', 'Выдели и скопируй вручную (Ctrl+C)': 'Select and copy manually (Ctrl+C)',
    'Обновить отчёт': 'Refresh report', 'Действия': 'Actions', 'Применить стили заново': 'Re-apply styles', 'Кэш очищен': 'Cache cleared',
    'Открыть папку мода': 'Open mod folder', 'Журнал загрузчика (последние строки)': 'Loader log (last lines)',
    'Закрыть': 'Close', 'Закрыть настройки (Esc)': 'Close settings (Esc)',
  };
  const EN_RULES = [
    [/^Версия (.+)$/, 'Version $1'], [/^Включено: (\d+)$/, 'Enabled: $1'], [/^исправить: (\d+)$/, 'fix: $1'], [/^найдено: (\d+)$/, 'found: $1'],
    [/^Доступна версия (.+) \(у тебя (.+)\)$/, 'Version $1 available (you have $2)'], [/^У тебя последняя версия \((.+)\)$/, 'You have the latest version ($1)'],
    [/^Доступно обновление (.+)$/, 'Update $1 available'], [/^Сохранено: (.+)$/, 'Saved: $1'], [/^(\d+) МБ$/, '$1 MB'],
    [/^Находит в Discord ещё больше цветов и перекрашивает их, чтобы тема покрыла всё окно\. Найдено цветов: (\d+)\.$/, 'Finds even more Discord colors and repaints them so the theme covers the whole window. Colors found: $1.'],
    [/^Сервер ответил (\d+)$/, 'Server replied $1'], [/^Не удалось проверить: (.+)$/, 'Check failed: $1'],
  ];
  const HAS_CYR = /[А-Яа-яЁё]/;
  function trEN(s) {
    if (EN[s] != null) return EN[s];
    const nv = /^(v[\d.]+) · (.+)$/.exec(s);
    if (nv) return nv[1] + ' · ' + trEN(nv[2]);
    for (const [re, to] of EN_RULES) if (re.test(s)) return s.replace(re, to);
    // «описание · автор · …» — переводим каждую часть отдельно
    if (s.includes(' · ')) { const parts = s.split(' · '); if (parts.length > 1) return parts.map((x) => trEN(x)).join(' · '); }
    let m;
    if ((m = /^автор (.+)$/.exec(s))) return 'by ' + m[1];
    if ((m = /^вшито: файлов (\d+), картинок (\d+)$/.exec(s))) return 'embedded: ' + m[1] + ' files, ' + m[2] + ' images';
    if ((m = /^Твои темы \((\d+)\) — во вкладке «Мои темы»\.$/.exec(s))) return 'Your themes (' + m[1] + ') are in the “My themes” tab.';
    if ((m = /^У тебя последняя версия \((.+)\)\.$/.exec(s))) return 'You have the latest version (' + m[1] + ').';
    if ((m = /^Свой: (.+)$/.exec(s))) return 'Custom: ' + m[1];
    return s;
  }
  function applyLang(root) {
    if (!root || cfg.lang !== 'en') return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const v = n.data, t = v.trim();
      if (!t || !HAS_CYR.test(t)) continue;
      const out = trEN(t);
      if (out !== t) n.data = v.replace(t, out);
    }
    root.querySelectorAll('[title],[placeholder]').forEach((el) => {
      for (const a of ['title', 'placeholder']) {
        const v = el.getAttribute(a);
        if (v && HAS_CYR.test(v)) { const out = trEN(v.trim()); if (out !== v.trim()) el.setAttribute(a, out); }
      }
    });
  }
  let langApplying = false;
  function watchLang(root) {
    if (!root || root._ecLang) return;
    root._ecLang = new MutationObserver(() => {
      if (langApplying || cfg.lang !== 'en') return;
      langApplying = true;
      try { applyLang(root); } finally { langApplying = false; }
    });
    root._ecLang.observe(root, { childList: true, subtree: true, characterData: true });
  }
  function langSwitch() {
    const mk = (l, label) => h('span', { 'data-l': l, class: cfg.lang === l ? 'on' : '', onclick: () => { if (cfg.lang === l) return; cfg.lang = l; save(); render(); try { applyFeatures(); } catch {} } }, label);
    return h('div', { class: 'ec-lang', title: 'Language / Язык' }, mk('ru', 'RU'), mk('en', 'EN'));
  }
  // ---------- Новогодний режим: гирлянда и снег в меню, шапка Санты на кристалле ----------
  const PX_Q = (() => {
    // пиксельный «?» в шапке Санты, сетка 10×12
    const px = [];
    const put = (x, y, c) => px.push(`<rect x="${x}" y="${y}" width="1" height="1" fill="${c}"/>`);
    const R1 = '#d61f2c', R2 = '#ff4a55', W = '#ffffff', Q = '#d5c8ff';
    [[4,0],[5,0],[3,1],[4,1],[5,1],[6,1],[2,2],[3,2],[4,2],[5,2],[6,2]].forEach(([x,y]) => put(x, y, y === 0 ? R2 : R1));
    put(7, 0, W); put(8, 1, W); put(7, 1, R1);
    for (let x = 1; x <= 7; x++) put(x, 3, W);
    [[3,5],[4,5],[5,5],[6,5],[2,6],[7,6],[7,7],[6,8],[5,8],[4,9],[4,11]].forEach(([x,y]) => put(x, y, Q));
    return `<svg viewBox="0 0 10 12" xmlns="http://www.w3.org/2000/svg">${px.join('')}</svg>`;
  })();
  function xmasSwitch() {
    const on = !!cfg.xmas;
    const box = h('div', { class: 'ec-xmas' + (on ? ' on' : ''), title: 'Новогодний режим: гирлянда, снег и шапка на кристалле' });
    const ic = document.createElement('span'); ic.innerHTML = PX_Q; // разметка своя, без чужих данных
    box.append(ic.firstChild, h('div', { class: 'ec-toggle' + (on ? ' on' : '') }));
    box.onclick = () => {
      cfg.xmas = !cfg.xmas; save();
      document.querySelectorAll('.ec-xmas').forEach((b) => { b.classList.toggle('on', cfg.xmas); const t = b.querySelector('.ec-toggle'); if (t) t.classList.toggle('on', cfg.xmas); });
      xmasSync();
    };
    return box;
  }
  const XFX = new WeakMap();
  function garlandEl() {
    const g = h('div', { class: 'ec-garland' });
    const W = 1000, n = 22, cols = ['#ff3b3b', '#ffd23b', '#3bff7a', '#3bb8ff', '#ff5cf0'];
    let path = 'M0 6', bulbs = '';
    for (let i = 0; i < n; i++) { const x0 = (i * W) / n, x1 = ((i + 1) * W) / n; path += ` Q ${(x0 + x1) / 2} 18 ${x1} 6`; }
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) * W) / n, c = cols[i % cols.length];
      bulbs += `<g class="ec-bulb" style="color:${c};animation-delay:${(i * 0.1).toFixed(2)}s"><rect x="${x - 2}" y="11" width="4" height="3" fill="#2b2b2b"/><ellipse cx="${x}" cy="19" rx="4" ry="6" fill="${c}" style="animation-delay:${(i % 4) * 0.4}s"/></g>`;
    }
    const wrap = document.createElement('div');
    wrap.innerHTML = `<svg viewBox="0 0 ${W} 30" preserveAspectRatio="none"><path d="${path}" stroke="#1f5a2e" stroke-width="2" fill="none"/>${bulbs}</svg>`;
    g.append(wrap.firstChild);
    return g;
  }
  function snowFx(host) {
    const fx = h('div', { class: 'ec-xfx' });
    const cv = h('canvas', { class: 'ec-snow' });
    fx.append(cv, garlandEl());
    const flakes = Array.from({ length: 35 }, () => ({ x: Math.random(), y: Math.random(), r: 0.8 + Math.random() * 2.2, v: 0.15 + Math.random() * 0.45, w: Math.random() * 6.28 }));
    let last = 0;
    const tick = (ts) => {
      if (!fx.isConnected || !cfg.xmas) return;
      requestAnimationFrame(tick);
      if (document.hidden || ts - last < 33) return; // ~30 кадров в секунду
      last = ts;
      const W = host.clientWidth, H = host.clientHeight;
      if (!W || !H) return;
      if (fx.parentElement && fx.parentElement.classList.contains('ec-xfx-s')) fx.style.height = H + 'px';
      if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
      const c = cv.getContext('2d'); c.clearRect(0, 0, W, H); c.fillStyle = '#ffffffcc';
      for (const f of flakes) {
        f.y += f.v / H * 2.4; f.w += 0.02; f.x += Math.sin(f.w) * 0.0006;
        if (f.y > 1.02) { f.y = -0.02; f.x = Math.random(); }
        c.beginPath(); c.arc(((f.x % 1) + 1) % 1 * W, f.y * H, f.r, 0, 6.283); c.fill();
      }
    };
    requestAnimationFrame(tick);
    return fx;
  }
  function xmasOn(host, sticky) {
    if (!host) return;
    const has = XFX.get(host);
    if (cfg.xmas && !cfg.safeMode) {
      if (has && has.isConnected) return;
      const fx = snowFx(host);
      let node = fx;
      if (sticky) { node = h('div', { class: 'ec-xfx-s' }); node.append(fx); }
      host.prepend(node); XFX.set(host, node);
    } else if (has) { has.remove(); XFX.delete(host); }
  }
  function xmasSync() {
    document.documentElement.classList.toggle('ec-xmas-on', !!cfg.xmas && !cfg.safeMode);
    try { xmasOn(rootEl && rootEl.querySelector('.ec-win'), false); } catch {}
    try { if (setPanel && setPanel.isConnected) xmasOn(setPanel, true); } catch {}
  }
  function syncLang() {
    document.querySelectorAll('.ec-lang span').forEach((el) => el.classList.toggle('on', el.dataset.l === cfg.lang));
    document.querySelectorAll('.ec-set-item .ec-lbl').forEach((el) => { el.textContent = labelOf(el.dataset.id); });
    const ht = document.getElementById('ec-set-head-t'); if (ht) ht.textContent = headTitle();
    const pt = document.querySelector('.ec-set-title span'); if (pt) pt.textContent = headTitle();
  }

  const GROUPS = [
    [['home']],
    [['plugins'], ['themes']],
    [['opt'], ['profile'], ['cosmetics']],
    [['updater'], ['backup'], ['patch'], ['news']],
  ];
  const TABS = GROUPS.flat();
  const PAGES = () => ({ home: tabHome, plugins: tabMods, themes: tabThemes, opt: tabOpt, profile: tabProfile, cosmetics: tabCosmetics, updater: tabUpdater, backup: tabBackup, patch: tabPatch, news: tabNews });

  const plugUi = { q: '', filter: 'all', tag: '', form: false, sets: false, name: '', codeForm: false, code: '', codeName: '' };
  const STARTER_SETS = {};

  // ---------- Плагины Vencord ----------
  const VC_PLUGINS = []; // плагины Vencord убраны вместе с Vencord (1.33.0)
  let vcState = {};
  try { vcState = ((ipcRenderer.sendSync('crystaldiscord:vc-settings-get') || {}).plugins) || {}; } catch {}
  let vcRestart = false;
  // Значение настройки плагина Vencord. Если запущен настоящий Vencord — меняем через него, иначе — через файл настроек.
  const vcGet = (pl, k, def) => { const o = vcState[pl] || {}; return o[k] === undefined ? def : o[k]; };
  const vcSet = (pl, k, v) => {
    vcState[pl] = Object.assign({}, vcState[pl], { [k]: v });
    vcRestart = true;
    if (vcReal) {
      webFrame.executeJavaScript('(()=>{try{const S=window.Vencord.Settings.plugins;S[' + JSON.stringify(pl) + '][' + JSON.stringify(k) + ']=' + JSON.stringify(v) + ';return true}catch(e){return e.message}})()')
        .then((r) => { if (r !== true) L('vencord: не удалось сохранить ' + pl + '.' + k + ': ' + r); }).catch(() => {});
    } else {
      try {
        const st = ipcRenderer.sendSync('crystaldiscord:vc-settings-get') || {};
        st.plugins = st.plugins || {}; st.plugins[pl] = Object.assign({}, st.plugins[pl], { [k]: v });
        ipcRenderer.invoke('crystaldiscord:vc-settings-set', st).catch(() => {});
      } catch {}
      // запасной движок читает настройки из cfg.vencord
      cfg.vencord = cfg.vencord || {}; cfg.vencord[pl] = Object.assign({}, cfg.vencord[pl], { [k]: v }); save();
    }
  };

  const BUILTIN_PLUGINS_ON = ['NitroBypass.plugin.js', 'VoiceFinder.plugin.js', 'RoleVoice.plugin.js'];
  const closeMenuForPlugin = () => { try { if (rootEl) rootEl.classList.remove('open'); } catch {} };
  function pluginItems() {
    const vc = VC_PLUGINS.map(([id, ru, en, dru, den]) => ({
      key: 'v:' + id, name: tx(ru, en), desc: tx(dru, den) + ' (' + id + ')', tag: 'Оптимизация', pop: false,
      get: () => vcGet(id, 'enabled', false) === true, set: (v) => { vcSet(id, 'enabled', !!v); render(); },
    }));
    const b = MODS.map((m) => ({
      key: 'b:' + m.id, name: m.name, desc: m.desc, tag: m.tag || 'Интерфейс', pop: !!m.pop,
      get: () => !!cfg.mods[m.id], set: (v) => { cfg.mods[m.id] = v; applyStyles(); applyFeatures(); save(); },
    }));
    const f = plugins.map((p) => ({
      key: 'p:' + p.file, name: p.name, desc: [p.desc || p.file, pluginNote(p)].filter(Boolean).join(' · '), tag: 'Свои', pop: false, own: true, bad: !!(p.status && !p.status.ok),
      get: () => !!cfg.plugins[p.file], set: (v) => { cfg.plugins[p.file] = v; save(); (v ? runPlugin(p) : stopPlugin(p)).then(() => render()).catch(() => {}); },
      settings: p.status && p.status.ok && p.status.kind === 'bd' && cfg.plugins[p.file] ? () => webFrame.executeJavaScript('window.__crystalPluginHost.openSettings(' + JSON.stringify(p.file) + ')').then((ok) => { if (ok) closeMenuForPlugin(); }).catch(() => {}) : null,
      del: () => removePlugin(p),
    }));
    return [...vc, ...b, ...f];
  }

  // Перечитать папку плагинов после установки/удаления и перерисовать список
  async function reloadFolderPlugins(enableFiles) {
    try { plugins = (await ipcRenderer.invoke('crystaldiscord:get-plugins')).map(parsePlugin); } catch {}
    for (const nm of (enableFiles || [])) {
      const p = plugins.find((x) => x.file === nm);
      if (p) { cfg.plugins[p.file] = true; if (!cfg.safeMode) runPlugin(p).catch(() => {}); }
    }
    save(); render();
  }
  async function installPluginFile() {
    const r = await ipcRenderer.invoke('crystaldiscord:install-plugin-file').catch((e) => ({ error: (e && e.message) || 'ошибка' }));
    if (!r || r.canceled) return;
    if (r.error) { toast(r.error, true); return; }
    const ok = (r.installed || []).filter((x) => x.file).map((x) => x.file);
    await reloadFolderPlugins(ok);
    if (ok.length) toast(tx('Установлено: ', 'Installed: ') + ok.join(', '));
    for (const er of (r.installed || []).filter((x) => x.error)) toast((er.name ? er.name + ': ' : '') + er.error, true);
  }
  async function installPluginText() {
    const src = plugUi.code.trim();
    if (!src) return;
    const r = await ipcRenderer.invoke('crystaldiscord:install-plugin-text', plugUi.codeName.trim(), src).catch((e) => ({ error: (e && e.message) || 'ошибка' }));
    if (r && r.error) { toast(r.error, true); return; }
    plugUi.code = ''; plugUi.codeName = ''; plugUi.codeForm = false;
    await reloadFolderPlugins(r && r.file ? [r.file] : []);
    if (r && r.file) toast(tx('Установлено: ', 'Installed: ') + r.file);
  }
  async function openBdImport() {
    plugUi.bdForm = !plugUi.bdForm;
    if (!plugUi.bdForm) { render(); return; }
    plugUi.bdList = 'loading'; plugUi.bdSel = new Set(); render();
    try { plugUi.bdList = await ipcRenderer.invoke('crystaldiscord:list-bd-plugins') || { plugins: [], dirs: [] }; }
    catch { plugUi.bdList = { plugins: [], dirs: [] }; }
    render();
  }
  async function doBdImport() {
    const want = [...(plugUi.bdSel || [])];
    if (!want.length) return;
    const r = await ipcRenderer.invoke('crystaldiscord:import-bd-plugins', want).catch((e) => ({ error: (e && e.message) || 'ошибка' }));
    if (r && r.error) { toast(r.error, true); return; }
    const ok = (r.installed || []).filter((x) => x.file).map((x) => x.file);
    plugUi.bdForm = false; plugUi.bdList = null;
    await reloadFolderPlugins(ok);
    if (ok.length) toast(tx('Импортировано: ', 'Imported: ') + ok.join(', '));
    for (const er of (r.installed || []).filter((x) => x.error)) toast((er.name ? er.name + ': ' : '') + er.error, true);
  }
  function removePlugin(p) {
    const yes = window.confirm(tx('Удалить плагин «' + p.name + '»? Файл будет удалён из папки.', 'Delete plugin "' + p.name + '"? The file will be removed from the folder.'));
    if (!yes) return;
    stopPlugin(p).catch(() => {});
    delete cfg.plugins[p.file];
    ipcRenderer.invoke('crystaldiscord:delete-plugin', p.file).then(() => reloadFolderPlugins()).catch(() => {});
  }

  function applyPluginSet(builtinIds, fileNames) {
    for (const m of MODS) cfg.mods[m.id] = builtinIds.includes(m.id);
    try { applyFeatures(); } catch {}
    for (const p of plugins) {
      const on = fileNames.includes(p.file);
      if (on && !cfg.plugins[p.file]) runPlugin(p);
      cfg.plugins[p.file] = on;
    }
    applyStyles(); save(); render();
  }

  function rulesBox() {
    const ta = h('textarea', { class: 'ec-area', spellcheck: 'false' });
    ta.value = cfg.textRules || '';
    ta.addEventListener('input', () => { cfg.textRules = ta.value; applyFeatures(); save(); });
    return ta;
  }

  function tabMods() {
    const items = pluginItems();
    const total = items.length;
    const nums = { on: h('div', { class: 'n' }, '0'), off: h('div', { class: 'n' }, '0'), all: h('div', { class: 'n' }, String(total)) };
    const bar = h('i', {});
    const updateStats = () => {
      const on = items.filter((i) => i.get()).length;
      nums.on.textContent = String(on); nums.off.textContent = String(total - on); nums.all.textContent = String(total);
      bar.style.width = (total ? Math.round(on / total * 100) : 0) + '%';
    };

    const grid = h('div', { class: 'ec-grid' });
    const renderGrid = () => {
      const q = plugUi.q.trim().toLowerCase();
      const list = items.filter((i) => {
        if (plugUi.filter === 'on' && !i.get()) return false;
        if (plugUi.filter === 'off' && i.get()) return false;
        if (plugUi.tag && i.tag !== plugUi.tag) return false;
        return !q || (i.name + ' ' + i.desc + ' ' + i.tag).toLowerCase().includes(q);
      });
      grid.replaceChildren(...(list.length ? list.map((i) => {
        let card, desc;
        const info = h('span', { class: 'ec-card-i', title: 'Описание', onclick: () => desc.classList.toggle('open') }, iconFor('info'));
        desc = h('div', { class: 'ec-card-desc' + (i.bad ? ' open' : ''), style: i.bad ? 'color:#ff8a8a' : '' }, i.desc);
        card = h('div', { class: 'ec-card' + (i.get() ? ' on' : '') },
          h('div', { class: 'ec-card-top' },
            h('b', { class: 'ec-card-name', title: i.name }, i.name),
            i.pop ? h('span', { class: 'ec-tagb' }, 'Популярное') : null,
            i.own ? h('span', { class: 'ec-tagb own' }, 'Свой') : null,
            h('span', { class: 'sp' }), i.settings ? h('span', { class: 'ec-card-i', title: tx('Настройки плагина', 'Plugin settings'), role: 'button', tabindex: '0', onclick: i.settings }, '⚙') : null,
            i.own && i.del ? h('span', { class: 'ec-card-i', title: tx('Удалить плагин', 'Delete plugin'), role: 'button', tabindex: '0', onclick: (e) => { e.stopPropagation(); i.del(); } }, '🗑') : null, info,
            toggle(i.get, (v) => { i.set(v); card.classList.toggle('on', v); updateStats(); })),
          desc);
        return card;
      }) : [h('div', { class: 'ec-note' }, 'Ничего не найдено')]));
      applyLang(grid);
    };

    // --- профили ---
    const profs = cfg.plugProfiles || (cfg.plugProfiles = {});
    const chips = h('div', { class: 'ec-chips' });
    for (const [name, set] of Object.entries(profs)) {
      chips.append(h('span', { class: 'ec-chip', onclick: () => applyPluginSet(set.builtin || [], set.files || []) }, name,
        h('span', { class: 'x', title: '✕', onclick: (e) => { e.stopPropagation(); delete profs[name]; save(); render(); } }, '✕')));
    }
    const extra = [];
    if (plugUi.form) {
      const inp = h('input', { class: 'ec-in', type: 'text', placeholder: 'Название профиля', maxlength: '40' });
      inp.value = plugUi.name;
      inp.addEventListener('input', () => { plugUi.name = inp.value; });
      const doSave = () => {
        const nm = inp.value.trim().slice(0, 40);
        if (!nm) return;
        profs[nm] = { builtin: MODS.filter((m) => cfg.mods[m.id]).map((m) => m.id), files: plugins.filter((p) => cfg.plugins[p.file]).map((p) => p.file) };
        plugUi.form = false; plugUi.name = ''; save(); render();
      };
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSave(); });
      extra.push(h('div', { class: 'ec-formrow' }, inp, btn('Сохранить', doSave)));
    }
    if (plugUi.sets) {
      extra.push(h('div', { class: 'ec-chips' }, Object.keys(STARTER_SETS).map((n) =>
        h('span', { class: 'ec-chip', onclick: () => applyPluginSet(STARTER_SETS[n], []) }, n))));
    }

    const tagSel = h('select', {}, h('option', { value: '' }, 'Все теги'), ...[...new Set(items.map((i) => i.tag))].map((t) => h('option', { value: t }, t)));
    tagSel.value = plugUi.tag;
    tagSel.onchange = () => { plugUi.tag = tagSel.value; renderGrid(); };
    const fSel = h('select', {}, h('option', { value: 'all' }, 'Показать все'), h('option', { value: 'on' }, 'Только включённые'), h('option', { value: 'off' }, 'Только выключенные'));
    fSel.value = plugUi.filter;
    fSel.onchange = () => { plugUi.filter = fSel.value; renderGrid(); };
    const search = h('input', { class: 'ec-in', type: 'text', placeholder: 'Поиск по плагинам…' });
    search.value = plugUi.q;
    search.addEventListener('input', () => { plugUi.q = search.value; renderGrid(); });

    updateStats(); renderGrid();
    return [
      h('h2', {}, labelOf('plugins')),
      h('div', { class: 'ec-note', style: 'margin:0 2px 10px' + (vcRestart ? ';color:#ffb86b' : '') }, vcRestart
        ? tx('Перезапусти Discord, чтобы изменения этих плагинов вступили в силу.', 'Restart Discord to apply these plugin changes.')
        : tx('Эти плагины включаются и выключаются после перезапуска Discord.', 'These plugins turn on and off after restarting Discord.')),
      h('div', { class: 'ec-stats' },
        h('div', { class: 'ec-stat-c g' }, h('small', {}, iconFor('power'), 'Включено'), nums.on, h('div', { class: 'ec-bar' }, bar)),
        h('div', { class: 'ec-stat-c' }, h('small', {}, iconFor('sleep'), 'Выключено'), nums.off),
        h('div', { class: 'ec-stat-c' }, h('small', {}, iconFor('grid'), 'Всего'), nums.all)),
      h('div', { class: 'ec-prof-h' }, h('span', {}, 'Профили'),
        h('span', {},
          h('button', { class: 'ec-link', onclick: () => { plugUi.form = !plugUi.form; render(); } }, 'Сохранить текущие как профиль'),
          Object.keys(STARTER_SETS).length ? h('button', { class: 'ec-link', onclick: () => { plugUi.sets = !plugUi.sets; render(); } }, 'Стартовые наборы') : null)),
      h('div', { class: 'ec-note', style: 'margin:0 2px 6px' }, 'Сохрани включённые плагины как профиль, например «Игры» или «Работа», и переключайся между ними в один клик.'),
      Object.keys(profs).length ? chips : null,
      ...extra,
      h('div', { class: 'ec-prof-h', style: 'margin-top:4px' }, h('span', {}, tx('Установить плагин', 'Install a plugin'))),
      h('div', { class: 'ec-note', style: 'margin:0 2px 6px' }, tx('Любой плагин BetterDiscord (.plugin.js) работает в CrystalDiscord. Выбери файл, вставь код или перенеси плагины из уже установленного BetterDiscord. Плагин появится в списке ниже.', 'Any BetterDiscord plugin (.plugin.js) works in CrystalDiscord. Pick a file, paste the code, or import plugins from an existing BetterDiscord install. The plugin will appear in the list below.')),
      h('div', { class: 'ec-formrow' },
        btn(tx('Выбрать файл…', 'Choose file…'), installPluginFile),
        btn(tx('Вставить код', 'Paste code'), () => { plugUi.codeForm = !plugUi.codeForm; render(); }, true),
        btn(tx('Из BetterDiscord', 'From BetterDiscord'), openBdImport, true),
        btn(tx('Папка плагинов', 'Plugins folder'), () => ipcRenderer.invoke('crystaldiscord:open-plugins'), true)),
      plugUi.bdForm ? (() => {
        plugUi.bdSel = plugUi.bdSel || new Set();
        const box = h('div', { style: 'margin:0 2px 6px' });
        if (plugUi.bdList === 'loading') { box.append(h('div', { class: 'ec-note' }, tx('Ищу плагины BetterDiscord…', 'Looking for BetterDiscord plugins…'))); return box; }
        const data = plugUi.bdList || { plugins: [], dirs: [] };
        if (!data.plugins.length) {
          box.append(h('div', { class: 'ec-note' }, (data.dirs && data.dirs.length)
            ? tx('В папке BetterDiscord плагинов не нашлось.', 'No plugins found in the BetterDiscord folder.')
            : tx('BetterDiscord на этом компьютере не найден (нет папки %APPDATA%\\BetterDiscord\\plugins).', 'BetterDiscord was not found on this computer (no %APPDATA%\\BetterDiscord\\plugins folder).')));
          return box;
        }
        const list = h('div', { class: 'ec-grid' }, data.plugins.map((p) => {
          if (p.installed) plugUi.bdSel.delete(p.file);
          const cb = h('input', { type: 'checkbox' });
          cb.checked = plugUi.bdSel.has(p.file) || p.installed;
          cb.disabled = p.installed;
          cb.onchange = () => { if (cb.checked) plugUi.bdSel.add(p.file); else plugUi.bdSel.delete(p.file); };
          return h('label', { class: 'ec-card', style: 'cursor:pointer;display:flex;gap:8px;align-items:flex-start' }, cb,
            h('div', { style: 'min-width:0' },
              h('b', { class: 'ec-card-name', title: p.name }, p.name + (p.version ? ' ' + p.version : '')),
              p.installed ? h('span', { class: 'ec-tagb' }, tx('уже стоит', 'installed')) : null,
              p.description ? h('div', { class: 'ec-card-desc open' }, p.description) : null));
        }));
        box.append(list, h('div', { class: 'ec-formrow' }, btn(tx('Импортировать выбранные', 'Import selected'), doBdImport)));
        return box;
      })() : null,
      plugUi.codeForm ? (() => {
        const nameIn = h('input', { class: 'ec-in', type: 'text', placeholder: tx('Название (необязательно)', 'Name (optional)'), maxlength: '80' });
        nameIn.value = plugUi.codeName;
        nameIn.addEventListener('input', () => { plugUi.codeName = nameIn.value; });
        const area = h('textarea', { class: 'ec-area', spellcheck: 'false', placeholder: '/**\n * @name MyPlugin\n */\nmodule.exports = class { start(){} stop(){} };' });
        area.value = plugUi.code;
        area.addEventListener('input', () => { plugUi.code = area.value; });
        return h('div', { style: 'margin:0 2px 6px' }, nameIn, area, h('div', { class: 'ec-formrow' }, btn(tx('Установить', 'Install'), installPluginText)));
      })() : null,
      h('div', { class: 'ec-filters' }, search, fSel, tagSel),
      grid,
      h('div', { class: 'ec-prof-h', style: 'margin-top:14px' }, h('span', {}, 'Автозамена: правила')),
      h('div', { class: 'ec-note', style: 'margin:0 2px 6px' }, 'Одно правило на строку в виде «слово => замена». Работает, когда включён плагин «Автозамена текста».'),
      rulesBox(),
      btn('Перезагрузить Discord', () => location.reload(), true),
      h('div', { class: 'ec-note' }, 'Включённые плагины запускаются сразу, а выключенные полностью отключаются после перезагрузки. Ставь только плагины, которым доверяешь: они получают полный доступ к странице Discord.'),
    ];
  }

  function tabOpt() {
    // Оптимизация CrystalDiscord. Настройки патчей хранятся в cfg.vencord (так их читает движок при запуске),
    // переключатели отрисовки и памяти — в cfg.boost и работают сразу.
    const V = cfg.vencord || (cfg.vencord = {});
    const B = cfg.boost || (cfg.boost = {});
    const get = (pl, k, def) => { const o = V[pl] || {}; return o[k] === undefined ? def : o[k]; };
    const set = (pl, k, v) => { V[pl] = Object.assign({}, V[pl], { [k]: v }); save(); restartNote.style.display = ''; };
    const bget = (k, def) => (B[k] === undefined ? def : B[k]);
    const bset = (k, v) => { B[k] = v; save(); applyStyles(); };
    const restartNote = h('div', { class: 'ec-note', style: 'display:none;color:#ffb86b' }, tx('Изменения вступят в силу после перезапуска Discord.', 'Changes take effect after restarting Discord.'));
    const st = window.__crystalVCState || null;
    const status = (pl) => {
      if (!st || st.m === 'vencord') return '';
      const a = (st.a || {})[pl] || 0, f = (st.f || {})[pl] || 0;
      return a ? tx('работает', 'active') : (f ? tx('не сработал на этой версии Discord', 'did not apply on this Discord version') : '');
    };
    const sec = (title) => h('div', { class: 'ec-sec' }, title);
    const main = (pl, title, desc) => row(title, desc + (status(pl) ? ' · ' + status(pl) : ''), toggle(() => get(pl, 'enabled', true), (v) => set(pl, 'enabled', v)));
    const opt = (pl, k, def, title, desc) => row(title, desc, toggle(() => get(pl, k, def), (v) => set(pl, k, v)));
    const blocked = st && st.b ? st.b : 0;
    return [
      h('h2', {}, labelOf('opt')),
      h('p', { class: 'ec-sub' }, tx('Оптимизация Discord от CrystalDiscord. Пункты, которые меняют код Discord, включаются после перезапуска Discord, остальные — сразу.',
        'Discord optimization by CrystalDiscord. Options that change Discord’s code apply after restarting Discord, the rest apply instantly.')),

      sec(tx('Память', 'Memory')),
      row(tx('Режим экономии памяти', 'Memory saver mode'),
        tx('Одна галочка: Chromium работает в режиме слабого компьютера (меньше кэши отрисовки и картинок), V8 бережёт память вместо скорости, нет запасного процесса страницы, а каждые 3 минуты и после сворачивания мод убирает мусор и кэш картинок. Полностью включится после перезапуска Discord. Discord может работать чуть медленнее, картинки иногда грузятся заново.',
          'One switch: Chromium runs in low-end device mode (smaller render and image caches), V8 favors memory over speed, no spare page process, and every 3 minutes and after minimizing the mod collects garbage and clears the image cache. Fully applies after restarting Discord. Discord may feel slightly slower and images may reload.'),
        toggle(() => !!cfg.memSaver, (v) => { cfg.memSaver = v; save(); applyMemSaver(); if (v) memSweep('включён режим'); restartNote.style.display = ''; })),
      (() => { const el = h('div', { class: 'ec-note' }, '…'); ipcRenderer.invoke('crystaldiscord:mem-usage').then((r) => { el.textContent = tx('Сейчас Discord занимает ', 'Discord now uses ') + (r && r.mb ? r.mb + tx(' МБ памяти', ' MB of memory') : '—') + (r && r.procs ? tx(' (процессов: ', ' (processes: ') + r.procs + ')' : '') + '.'; }).catch(() => { el.textContent = ''; }); return el; })(),

      sec(tx('Без слежки', 'No tracking')),
      row(tx('Отключить слежку Discord', 'Disable Discord tracking'), tx('Discord перестаёт собирать аналитику, метрики и отчёты об ошибках. Работает всегда.', 'Discord stops collecting analytics, metrics and crash reports. Always on.'), h('b', {}, tx('всегда', 'always'))),
      opt('NoTrack', 'blockRequests', true, tx('Блокировать запросы слежки', 'Block tracking requests'),
        tx('Запросы аналитики, метрик и отчётов об ошибках даже не уходят в сеть.', 'Analytics, metrics and crash report requests never leave your PC.') + (blocked ? ' · ' + tx('заблокировано с запуска: ', 'blocked since start: ') + blocked : '')),
      row(tx('Оставить события для значков', 'Still send badge events'), tx('События, нужные для значков «Время игры» и «Стриминг», всё равно отправляются.', 'Events needed for the “Play time” and “Streaming” badges are still sent.'), h('b', {}, tx('всегда', 'always'))),

      sec(tx('Меньше нагрузки', 'Less load')),
      main('NoTypingAnimation', tx('Без анимации «печатает…»', 'No “typing…” animation'), tx('Точки «печатает…» больше не анимируются и не грузят процессор.', 'The “typing…” dots stop animating and no longer load the CPU.')),
      row(tx('Лёгкая отрисовка', 'Light rendering'), tx('Убирает размытие фона и тени у окон и меню — меньше нагрузка на видеокарту. Работает сразу.', 'Removes background blur and shadows on popups and menus — less GPU load. Applies instantly.'),
        toggle(() => bget('lightRender', false), (v) => bset('lightRender', v))),
      row(tx('Без анимаций', 'No animations'), tx('Отключает анимации и плавные переходы во всём Discord. Работает сразу.', 'Turns off animations and transitions across Discord. Applies instantly.'),
        toggle(() => bget('noAnimations', false), (v) => bset('noAnimations', v))),
      row(tx('Освобождать память в фоне', 'Free memory in the background'), tx('Когда Discord свёрнут больше 2 минут, очищается кэш картинок. Ничего не замораживается, звонки и трансляции не трогаются.', 'When Discord has been minimized for 2 minutes, its image cache is cleared. Nothing is frozen; calls and streams are untouched.'),
        toggle(() => bget('freeMemory', true), (v) => bset('freeMemory', v))),

      sec(tx('Быстрые настройки', 'Fast settings')),
      main('BetterSettings', tx('Мгновенные настройки Discord', 'Instant Discord settings'), tx('Настройки открываются быстрее.', 'Settings open faster.')),
      opt('BetterSettings', 'disableFade', true, tx('Без анимации перехода', 'No crossfade'), tx('Настройки открываются и закрываются без плавных переходов и задержек.', 'Settings open and close without fades or delays.')),
      opt('BetterSettings', 'eagerLoad', true, tx('Без задержки при первом открытии', 'No first-open delay'), tx('Настройки заранее загружаются, поэтому открываются сразу.', 'Settings are preloaded, so they open immediately.')),

      sec(tx('Чистая консоль', 'Clean console')),
      main('ConsoleJanitor', tx('Убрать мусор из консоли', 'Remove console spam'), tx('Убирает лишние сообщения и ошибки Discord в консоли разработчика.', 'Removes Discord’s noisy messages and errors from the developer console.')),
      opt('ConsoleJanitor', 'disableLoggers', false, tx('Отключить журналы Discord', 'Disable Discord’s loggers'), tx('Глушит журналы Discord, кроме ошибок и важных журналов соединения.', 'Silences Discord’s loggers except errors and important connection logs.')),
      opt('ConsoleJanitor', 'disableSpotifyLogger', true, tx('Отключить журнал Spotify', 'Disable the Spotify logger'), tx('Он раскрывает данные аккаунта и токен доступа Spotify.', 'It leaks account information and the Spotify access token.')),

      sec(tx('Громкость выше 200%', 'Volume above 200%')),
      main('VolumeBooster', tx('Усилитель громкости', 'Volume booster'), tx('Ползунки громкости людей в голосовом канале и трансляций идут выше обычного максимума: правый клик по человеку → «Громкость».', 'Volume sliders for people in voice and for streams go past the usual maximum: right-click a person → “Volume”.')),
      row(tx('Максимум громкости', 'Maximum volume'), tx('Насколько можно усилить звук. Обычный максимум Discord — 200%.', 'How far the volume can go. Discord’s usual maximum is 200%.'),
        (() => { const sel = h('select', {}, ...[1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5].map((m) => h('option', { value: String(m) }, (200 * m) + '%'))); sel.value = String(get('VolumeBooster', 'multiplier', 2)); sel.onchange = () => set('VolumeBooster', 'multiplier', Number(sel.value)); return sel; })()),

      restartNote,
      btn(tx('Перезапустить Discord сейчас', 'Restart Discord now'), () => location.reload(), true),
      sec(tx('Обслуживание', 'Maintenance')),
      btn(tx('Очистить кэш', 'Clear cache'), async () => { await ipcRenderer.invoke('crystaldiscord:clear-cache'); }),
      h('div', { class: 'ec-note' }, tx('Часть кода оптимизации распространяется по лицензии GPL-3.0 (© Vendicated and contributors). CrystalDiscord распространяется по той же лицензии.', 'Part of the optimization code is licensed under GPL-3.0 (© Vendicated and contributors). CrystalDiscord is distributed under the same license.')),
    ];
  }

  function tabProfile() {
    const id = 'ec-pf-host';
    const host = h('div', { id });
    setTimeout(() => { try { webFrame.executeJavaScript('window.__crystalRC&&window.__crystalRC.mountProfile(' + JSON.stringify(id) + ')').catch(() => {}); } catch {} }, 0);
    return [
      h('h2', {}, labelOf('profile')),
      h('p', { class: 'ec-sub' }, 'Так твой профиль выглядит с косметикой из мода. Ниже можно поменять имя, юзернейм и «Обо мне».'),
      host,
    ];
  }

  function tabAbout() {
    return [
      h('h2', {}, 'CrystalDiscord'),
      h('p', { class: 'ec-sub' }, 'Версия ' + VERSION),
      row('Где меню', 'Кристалл в верхней панели (на главной) и «Настройки мода» в настройках Discord', h('b', {}, '\u2699')),
      row('Запасной вариант', 'Если пункта в настройках нет, открой меню горячей клавишей', h('b', {}, 'Ctrl + Shift + E')),
      row('Папка мода', 'Настройки и плагины', h('b', {}, '%APPDATA%\\CrystalDiscord')),
      h('div', { class: 'ec-note' }, 'После обновления Discord мод нужно переустановить через установщик CrystalDiscord. Это нормально: Discord пересоздаёт свои файлы при каждом обновлении.'),
    ];
  }

  // ---------- Страницы раздела «CrystalDiscord Settings» ----------
  const asText = (v) => String(v == null ? '' : v);
  const inv = (ch, ...a) => ipcRenderer.invoke('crystaldiscord:' + ch, ...a);
  inv('font-list').then((l) => { fontFiles = Array.isArray(l) ? l : []; }).catch(() => {});
  inv('sound-list').then((l) => { soundFiles = Array.isArray(l) ? l : []; }).catch(() => {});
  const verCmp = (a, b) => {
    const pa = asText(a).split('.').map((x) => parseInt(x, 10) || 0), pb = asText(b).split('.').map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
    return 0;
  };
  // Мета-строка тем BetterDiscord старого формата: //META{"name":"…","description":"…","author":"…"}*//
  const metaOf = (src, file) => {
    let j = {}; try { const m = /\/\/META\s*(\{.*?\})\s*\*\/\//.exec(src); if (m) j = JSON.parse(m[1]); } catch {}
    return {
      name: ((/@name\s+(.+)/.exec(src) || [])[1] || j.name || file.replace(/(\.theme)?\.css$/i, '')).trim().slice(0, 80),
      desc: ((/@description\s+(.+)/.exec(src) || [])[1] || j.description || '').trim().slice(0, 200),
      author: ((/@author\s+(.+)/.exec(src) || [])[1] || j.author || '').trim().slice(0, 60),
    };
  };
  const isCatalogTheme = (t) => THEME_CATALOG.some((x) => x.file === t.file);
  async function loadThemes() {
    const prev = new Map(themes.map((t) => [t.file, t]));
    try { themes = (await withTimeout(inv('get-themes'), 3000)).map((t) => {
      const o = prev.get(t.file);
      const keep = o && o.source === t.source ? { built: o.built, preview: o.preview, info: o.info, error: o.error } : {};
      return { ...t, ...metaOf(t.source, t.file), ...keep };
    }); } catch { themes = []; }
    // свои темы собираем: вшиваем @import и картинки, иначе Discord их не загрузит
    for (const t of themes) if (t.built == null && !t.building) buildTheme(t);
  }
  async function buildTheme(t, force) {
    t.building = true;
    try {
      const r = await inv('theme-build', t.file, !!force);
      if (r && r.ok) { t.built = r.css; t.preview = r.preview || ''; t.info = r.info || null; t.error = ''; }
      else t.error = (r && r.error) || 'ошибка';
    } catch (e) { t.error = String((e && e.message) || e); }
    t.building = false;
    if (cfg.themes[t.file]) applyStyles();
    try { if (themeSub === 'mine') render(); } catch {}
  }
  async function checkUpdate() {
    if (!cfg.updateUrl) return { ok: false, error: 'Сначала укажи ссылку на файл обновлений' };
    const r = await inv('check-update', cfg.updateUrl);
    if (r && r.ok) { r.newer = verCmp(r.version, VERSION) > 0; updateInfo = r; }
    return r;
  }
  function applyConfig(c) {
    cfg = merge(DEFAULTS, c || {});
    applyStyles(); save(); render();
  }

  let memTimer;

  function tabHome() {
    const p = cfg.profile;
    const quick = (icon, title, get, set) => h('div', { class: 'ec-quick' },
      h('div', { class: 'ec-qi' }, iconFor(icon)), h('div', { class: 'ec-qt' }, title), toggle(get, set));
    const segs = [['Нет', null, '#3a3a46'], ...Object.keys(PRESETS).map((n) => [n, n, PRESETS[n].accent])];
    const active = (n) => (n ? p.accent === PRESETS[n].accent && p.panelBg === PRESETS[n].panelBg : !p.accent && !p.panelBg);
    const mem = h('span', { class: 'v' }, '…');
    const memStatus = h('span', { class: 'ec-link', style: 'display:none' }, '');
    const updMem = async () => {
      if (!mem.isConnected) { clearInterval(memTimer); return; }
      if (document.hidden) return;
      try { const r = await inv('mem-usage'); mem.textContent = r.mb + ' MB · CPU ' + r.cpu + '%'; } catch { mem.textContent = '—'; }
    };
    clearInterval(memTimer); memTimer = setInterval(updMem, 1000); setTimeout(updMem, 0);
    const enabledMods = MODS.filter((m) => cfg.mods[m.id]).length + plugins.filter((x) => cfg.plugins[x.file]).length;
    const enabledThemes = THEMES_BUILTIN.filter((t) => cfg.themes[t.id]).length + themes.filter((t) => cfg.themes[t.file]).length;
    const core = ['[class*="sidebar"]', 'section[class*="panels"]'];
    const broken = core.filter((q) => !document.querySelector(q)).length;
    const li = (icon, title, meta, metaCls, to) => h('div', { class: 'ec-li', onclick: () => { tab = to; render(); } },
      iconFor(icon), h('span', {}, title), meta ? h('span', { class: 'm ' + (metaCls || '') }, meta) : h('span', { class: 'm' }), iconFor('chevron', 'chev'));
    return [
      h('div', { class: 'ec-hero' }, h('img', { src: CRYSTAL_IMG, alt: '' }),
        h('div', {}, h('h2', {}, 'CrystalDiscord', h('span', { class: 'ec-badge' }, 'v' + VERSION), isVip ? h('span', { class: 'ec-badge', style: 'background:#e6b84a33;color:#ffd76a' }, 'VIP') : null),
          h('p', { class: 'ec-sub', style: 'margin:0' }, 'Моды, темы, оптимизация и профиль для Discord.'))),
      updateInfo && updateInfo.newer
        ? row('Доступно обновление ' + updateInfo.version, updateInfo.notes || 'Открой Updater, чтобы узнать подробности', btn('Открыть Updater', () => { tab = 'updater'; render(); }))
        : null,
      quick('safe', 'Безопасный режим', () => !!cfg.safeMode, (v) => { cfg.safeMode = v; applyStyles(); save(); }),
      isVip ? quick('star', 'Значок VIP', () => myVipOn, (v) => {
        myVipOn = !!v;
        webFrame.executeJavaScript('window.__crystalRC&&window.__crystalRC.setMyVip(' + (v ? 'true' : 'false') + ')').catch(() => {});
        toast(v ? tx('Твой значок VIP снова виден всем', 'Your VIP badge is visible to everyone again') : tx('Твой значок VIP скрыт у всех пользователей мода', 'Your VIP badge is hidden for all mod users'));
      }) : null,
      quick('game', isVip ? 'Активность «Играет в CrystalDiscord» · VIP' : 'Активность «Играет в CrystalDiscord» · выключить можно с VIP',
        () => (isVip ? cfg.rpc !== false : true),
        (v) => {
          const apply = () => { cfg.rpc = v; save(); setRpc(v); render(); };
          if (isVip) { apply(); return; }
          // статус VIP мог ещё не дойти до меню: спрашиваем заново, прежде чем отказать
          webFrame.executeJavaScript('window.__crystalRC?window.__crystalRC.isVip():false').then((ok) => {
            isVip = !!ok;
            if (isVip) apply();
            else { toast(tx('Выключить активность могут только VIP-пользователи', 'Only VIP users can turn the activity off')); render(); }
          }).catch(() => { toast(tx('Выключить активность могут только VIP-пользователи', 'Only VIP users can turn the activity off')); render(); });
        }),
      h('div', { class: 'ec-mem' }, iconFor('chip'), h('b', {}, 'Память'), mem,
        h('button', { class: 'ec-link', onclick: async (e) => { e.target.textContent = '…'; try { await inv('clear-cache'); e.target.textContent = 'Готово'; } catch { e.target.textContent = 'Ошибка'; } setTimeout(() => { e.target.textContent = 'Освободить'; }, 1800); } }, 'Освободить')),
      h('div', { class: 'ec-list' },
        li('plugins', 'Плагины', 'Включено: ' + enabledMods, '', 'plugins'),
        li('themes', 'Темы', 'Включено: ' + enabledThemes, '', 'themes'),
        li('patch', 'Диагностика', broken ? 'исправить: ' + broken : 'всё в порядке', broken ? 'warn' : 'ok', 'patch'),
        li('news', 'Что нового', 'v' + VERSION, '', 'news')),
      h('div', { class: 'ec-more' }, h('span', {}, 'Другие действия'), h('span', { style: 'flex:1' }),
        btn('Перезагрузить Discord', () => location.reload(), true),
        btn('Папка мода', () => inv('open-data'), true)),
      h('div', { class: 'ec-note' }, 'Меню: кристалл вверху на главной или Ctrl + Shift + E. После обновления Discord мод может пропасть: запусти CrystalDiscord Setup и нажми «Починка».'),
    ];
  }

  function tabNews() {
    const e = (v, t, d) => h('div', { class: 'ec-news' }, h('b', {}, 'v' + v + ' · ' + t), h('span', {}, d));
    return [
      h('h2', {}, labelOf('news')),
      h('p', { class: 'ec-sub' }, 'История версий CrystalDiscord.'),
      e('1.12.0', 'Косметика из магазина Discord', 'Вкладка «Косметика» теперь показывает настоящие украшения аватара, таблички имени и эффекты профиля из магазина Discord, а также значки и стиль ника. Видно друзьям с CrystalDiscord через сервер синхронизации.'),
      e('1.11.0', 'Наборы и свои файлы', 'Наборы Снежный барс, Тёмные розы, Тёмное сердце и свои файлы косметики.'),
      e('1.10.0', 'Косметика профиля', '16 украшений аватара, 8 табличек имени, 6 рамок и 10 эффектов профиля. Видны только тебе.'),
      e('1.9.1', 'Кристалл всегда на месте', 'Кристалл в верхней панели больше не пропадает в чатах и на других страницах.'),
      e('1.9.0', 'Фоновый режим', 'Экономия при свёрнутом Discord: лёгкий режим и заморозка, которая не мешает звонкам и уведомлениям. Новые оптимизации.'),
      e('1.8.0', 'Тема как у Nitro', 'Редактор тем: 12 готовых видов, цвета с мгновенным применением, режим «Красить всё», кнопка «Удиви меня».'),
      e('1.7.0', 'Сорок плагинов', '30 новых плагинов: приватность, чат, интерфейс, автозамена, чистые ссылки, часы, эмодзи ссылкой. Новые правила в стартовых наборах.'),
      e('1.6.0', 'Новые плагины, тонкий скроллбар', 'ViewIcons + ImageZoom, Тихий набор, Без телеметрии, Скрыть недоступные эмодзи. Скроллбар в цвет темы.'),
      e('1.5.0', 'Страница плагинов, язык', 'Новая страница плагинов со статистикой, профилями, поиском и фильтрами; переключатель языка RU / EN.'),
      e('1.4.0', 'Новое меню', 'Быстрые переключатели, оформление, память, список разделов с разделителями, более тёмная тема.'),
      e('1.3.0', 'Settings', 'Раздел CrystalDiscord Settings: плагины, темы, оптимизация, профиль, Updater, Backup & Restore, Patch Helper. Безопасный режим.'),
      e('1.2.0', 'Кристалл', 'Кристалл в верхней панели на главной странице, меню по клику.'),
      e('1.1.0', 'Настройки Discord', 'Пункт мода в настройках Discord, запасная горячая клавиша.'),
      e('1.0.0', 'Первый релиз', 'Моды, оптимизация и профиль.'),
    ];
  }

  function thumb(c) {
    const P = lookPalette(c);
    const box = (st) => h('i', { style: 'position:absolute;' + st });
    return h('div', { class: 'ec-thumb', style: `background:${P.bg}` },
      box(`left:0;top:0;bottom:0;width:13%;background:${P.deep}`),
      box(`left:13%;top:0;bottom:0;width:27%;background:${P.side}`),
      box(`left:3.5%;top:10%;width:6%;height:9%;border-radius:50%;background:${P.accent}`),
      box(`left:3.5%;top:26%;width:6%;height:9%;border-radius:50%;background:${P.card}`),
      box(`left:50%;top:16%;width:34%;height:6%;border-radius:3px;background:${P.muted};opacity:.7`),
      box(`left:50%;top:30%;width:26%;height:6%;border-radius:3px;background:${P.muted};opacity:.45`),
      box(`right:6%;bottom:9%;width:24%;height:15%;border-radius:4px;background:${P.accent}`));
  }

  function randomLook() {
    const rnd = (a, b) => a + Math.random() * (b - a);
    const hh = Math.random(), ah = (hh + rnd(-0.12, 0.12) + 1) % 1, sat = rnd(0.18, 0.45);
    const hx = (x, y, z) => rgb2hex(...hsl2rgb(x, y, z));
    const l = rnd(0.07, 0.13);
    return {
      accent: hx(ah, rnd(0.7, 0.95), rnd(0.55, 0.64)), bg: hx(hh, sat, l), side: hx(hh, sat, l - 0.03), deep: hx(hh, sat, l - 0.06),
      card: hx(hh, sat, l + 0.05), text: hx(hh, 0.25, 0.92),
    };
  }

  // Каталог готовых тем с GitHub (refact0r: Midnight и System24 со своими вариантами). Файлы и превью проверены.
  // Каталог: темы, которые авторы поддерживают под нынешний Discord (проверено, декабрь 2026).
  // Ставится сам файл темы, а всё, что он подгружает (@import, картинки), мод вшивает при сборке.
  const GH = 'https://raw.githubusercontent.com/';
  const CV = GH + 'ClearVision/ClearVision-v7/master/';
  const THEME_CATALOG = [
    { file: 'cat-clearvision.css', name: 'ClearVision', by: 'ClearVision Team', desc: 'Красивый фон и полупрозрачные панели.', url: CV + 'ClearVision-v7-BetterDiscord.theme.css', img: CV + 'screenshots/treatment-3.jpg' },
    { file: 'cat-clearvision-ruby.css', name: 'ClearVision · Ruby', by: 'ClearVision Team', desc: 'ClearVision в красных тонах.', url: CV + 'presets/betterdiscord/ClearVision-v7-Ruby-BetterDiscord.theme.css', img: CV + 'screenshots/treatment-2.jpg' },
    { file: 'cat-clearvision-sapphire.css', name: 'ClearVision · Sapphire', by: 'ClearVision Team', desc: 'ClearVision в синих тонах.', url: CV + 'presets/betterdiscord/ClearVision-v7-Sapphire-BetterDiscord.theme.css', img: CV + 'screenshots/treatment-2.jpg' },
    { file: 'cat-clearvision-emerald.css', name: 'ClearVision · Emerald', by: 'ClearVision Team', desc: 'ClearVision в зелёных тонах.', url: CV + 'presets/betterdiscord/ClearVision-v7-Emerald-BetterDiscord.theme.css', img: CV + 'screenshots/treatment-2.jpg' },
    { file: 'cat-translucence.css', name: 'Translucence', by: 'CapnKitten', desc: 'Прозрачный Discord поверх картинки.', url: GH + 'CapnKitten/Translucence/master/Translucence.theme.css', img: GH + 'CapnKitten/Translucence/master/assets/preview.png' },
    { file: 'cat-material.css', name: 'Material Discord', by: 'CapnKitten', desc: 'Discord в стиле Android (Material You).', url: GH + 'CapnKitten/Material-Discord/master/Material-Discord.theme.css', img: GH + 'CapnKitten/Material-Discord/master/assets/preview.png' },
    { file: 'cat-spotify.css', name: 'Spotify Discord', by: 'CapnKitten', desc: 'Discord в стиле Spotify.', url: GH + 'CapnKitten/Spotify-Discord/master/Spotify-Discord.theme.css', img: GH + 'CapnKitten/Spotify-Discord/master/assets/preview.png' },
    { file: 'cat-softx.css', name: 'SoftX', by: 'DiscordStyles', desc: 'Мягкие цвета и фоновая картинка.', url: GH + 'DiscordStyles/SoftX/deploy/SoftX.theme.css', img: 'https://i.imgur.com/E57gF3L.png' },
    { file: 'cat-frosted-glass.css', name: 'Frosted Glass', by: 'DiscordStyles', desc: 'Панели «матовое стекло» поверх картинки.', url: GH + 'DiscordStyles/FrostedGlass/deploy/FrostedGlass.theme.css', img: 'https://i.imgur.com/sUlg8ff.png' },
    { file: 'cat-amoled-cord.css', name: 'AMOLED-Cord', by: 'LuckFire', desc: 'Полностью чёрная тема для AMOLED-экранов.', url: GH + 'LuckFire/amoled-cord/main/clients/amoled-cord.theme.css', img: 'https://discord-extensions.github.io/assets/banners/amoled-cord.png' },
    { file: 'cat-rose-pine.css', name: 'Rosé Pine', by: 'Rosé Pine', desc: 'Приглушённые розово-сосновые тона.', url: GH + 'rose-pine/discord/main/dist/rose-pine.css', img: GH + 'rose-pine/discord/main/assets/rose-pine.png' },
    { file: 'cat-rose-pine-moon.css', name: 'Rosé Pine · Moon', by: 'Rosé Pine', desc: 'Rosé Pine потемнее.', url: GH + 'rose-pine/discord/main/dist/rose-pine-moon.css', img: GH + 'rose-pine/discord/main/assets/rose-pine-moon.png' },
    { file: 'cat-rose-pine-dawn.css', name: 'Rosé Pine · Dawn', by: 'Rosé Pine', desc: 'Светлая версия Rosé Pine.', url: GH + 'rose-pine/discord/main/dist/rose-pine-dawn.css', img: GH + 'rose-pine/discord/main/assets/rose-pine-dawn.png' },
  ];
  // Темы из каталога, поставленные старой версией (там ломался @import шрифтов), один раз переустанавливаем сами
  async function repairCatalogThemes() {
    let fixed = 0;
    for (const t of themes) {
      const c = THEME_CATALOG.find((x) => x.file === t.file);
      if (!c || /@crystal 3/.test(t.source)) continue;
      const r = await inv('install-theme', { url: c.url, file: c.file, name: c.name }).catch(() => null);
      if (r && r.ok) fixed++;
    }
    if (fixed) { await loadThemes(); applyStyles(); try { render(); } catch {} }
  }
  const themePrev = new Map(); // превью грузятся один раз за сессию
  let themeSub = 'colors', themeBusy = '';

  function typingRows() {
    const T = cfg.typing || (cfg.typing = TY());
    const setT = (k, v) => { T[k] = v; applyTyping(); save(); };
    const sel = (opts, key, num) => {
      const el = h('select', { class: 'ec-sel' }, ...opts.map(([v, t]) => h('option', { value: String(v) }, t)));
      el.value = String(T[key]);
      el.onchange = () => setT(key, num ? Number(el.value) : el.value);
      return el;
    };
    const curFont = T.font === false ? 'discord' : (T.fontId || 'crystal');
    const fontSel = h('select', { class: 'ec-sel' },
      ...FONT_CHOICES.map(([v, t]) => h('option', { value: v }, t)),
      ...fontFiles.map((f) => h('option', { value: 'file:' + f }, 'Свой: ' + f.replace(/\.[^.]+$/, ''))));
    fontSel.value = curFont;
    if (fontSel.value !== curFont) fontSel.value = 'crystal';
    fontSel.onchange = () => { T.font = true; T.fontId = fontSel.value; if (fontLoaded.get(T.fontId) === 'fail') fontLoaded.delete(T.fontId); applyTyping(); save(); };
    const refreshFonts = async () => { fontFiles = (await inv('font-list').catch(() => [])) || []; for (const k of [...fontLoaded.keys()]) if (fontLoaded.get(k) === 'fail') fontLoaded.delete(k); T.fontId = fontSel.value; T.fontSize = Number(sizeSel.value); applyTyping(); save(); render(); toast('Шрифт и размер применены'); };
    const sizeSel = h('select', { class: 'ec-sel sm', title: 'Размер текста' }, ...[70, 80, 90, 100, 110, 120, 135, 150, 160].map((v) => h('option', { value: String(v) }, v + '%' + (v === 100 ? ' (обычный)' : ''))));
    sizeSel.value = String(T.fontSize || 100);
    sizeSel.onchange = () => setT('fontSize', Number(sizeSel.value));
    // Встроенный остался один — стандартный щелчок; остальное — свои звуки из папки sounds
    const SOUND_CHOICES = [['soft', 'Стандартный щелчок']];
    // свои звуки — первыми в списке, встроенные ниже
    const sndSel = h('select', { class: 'ec-sel' },
      soundFiles.length ? h('optgroup', { label: 'Мои звуки' }, ...soundFiles.map((f) => h('option', { value: 'file:' + f }, f.replace(/\.[^.]+$/, ''))), h('option', { value: 'file:*' }, 'Случайный из моих')) : null,
      h('optgroup', { label: 'Встроенные' }, ...SOUND_CHOICES.map(([v, t]) => h('option', { value: v }, t))));
    sndSel.value = T.style || 'soft';
    if (sndSel.value !== (T.style || 'soft')) sndSel.value = soundFiles.length ? 'file:' + soundFiles[0] : 'soft';
    sndSel.onchange = () => { setT('style', sndSel.value); typeSound('char', true); render(); };
    const addSound = async () => {
      const r = await inv('sound-import').catch(() => null);
      if (!r || r.canceled) return;
      soundFiles = (await inv('sound-list').catch(() => [])) || [];
      if (r.files && r.files.length) { T.style = 'file:' + r.files[0]; save(); toast(r.files.length > 1 ? 'Звуки добавлены' : 'Звук добавлен'); typeSound('char', true); }
      if (r.skipped && r.skipped.length) toast('Не добавлены (не звук или больше 3 МБ): ' + r.skipped.join(', '));
      render();
    };
    const curFile = String(T.style || '').startsWith('file:') && T.style !== 'file:*' ? T.style.slice(5) : '';
    const delSound = async () => {
      if (!curFile) return;
      if (await inv('sound-delete', curFile).catch(() => false)) {
        sndCache.delete(curFile);
        soundFiles = (await inv('sound-list').catch(() => [])) || [];
        T.style = soundFiles.length ? 'file:' + soundFiles[0] : 'soft'; save(); toast('Звук удалён'); render();
      }
    };
    const refreshSounds = async () => { soundFiles = (await inv('sound-list').catch(() => [])) || []; for (const k of [...sndCache.keys()]) if (sndCache.get(k) === 'fail') sndCache.delete(k); render(); };
    const color = h('input', { class: 'ec-color', type: 'color' });
    color.value = /^#[0-9a-f]{6}$/i.test(T.caretColor || '') ? T.caretColor : '#ffffff';
    color.addEventListener('input', () => setT('caretColor', color.value));
    const volVal = h('b', { class: 'ec-volv' }, String(T.vol ?? 35) + '%');
    const vol = h('input', { class: 'ec-range', type: 'range', min: '0', max: '100', step: '1' });
    vol.value = String(T.vol ?? 35);
    vol.addEventListener('input', () => { volVal.textContent = vol.value + '%'; T.vol = Number(vol.value); });
    vol.addEventListener('change', () => { setT('vol', Number(vol.value)); typeSound('char', true); });
    return [
      rowWide('Шрифт и размер текста', 'Меняется сразу во всём Discord (меню мода остаётся со своим шрифтом). Свои шрифты (TTF, OTF, WOFF, WOFF2) кидай в папку шрифтов и жми «Обновить».',
        h('div', { class: 'ec-ctl' }, fontSel, sizeSel, btn('Папка шрифтов', () => inv('open-fonts'), true), btn('Обновить', refreshFonts, true))),
      row('Плавный курсор', 'Курсор в поле сообщения плавно «доезжает» до каждой новой буквы, как SmoothType в Endcord.',
        h('div', { class: 'ec-ctl' }, sel([[30, 'Быстро'], [60, 'Обычно'], [100, 'Плавно'], [160, 'Очень плавно']], 'caretMs', true), color,
          toggle(() => T.caret !== false, (v) => setT('caret', v)))),
      rowWide('Звук набора', 'Звук на каждую букву в поле сообщения. «Добавить звук» — выбери MP3, WAV, OGG и др. (до 3 МБ), название файла станет названием звука.',
        h('div', { class: 'ec-ctl' }, sndSel, btn('Добавить звук', addSound), curFile ? btn('Удалить', delSound, true) : null, btn('Папка звуков', () => inv('open-sounds'), true), btn('Обновить', refreshSounds, true),
          toggle(() => T.sound !== false, (v) => setT('sound', v)))),
      row('Громкость звука набора', 'Отпусти ползунок, чтобы услышать.',
        h('div', { class: 'ec-ctl' }, vol, volVal, btn('Проверить', () => { typeSound('char', true); setTimeout(() => typeSound('char', true), 120); setTimeout(() => typeSound('space', true), 240); }, true))),
    ];
  }

  function tabThemes() {
    const subs = [['colors', 'Цвета'], ['typing', 'Набор текста и шрифт'], ['css', 'Каталог тем'], ['mine', 'Мои темы']];
    const head = [
      h('h2', {}, labelOf('themes')),
      h('div', { class: 'ec-stabs' }, subs.map(([id, t]) => h('div', { class: 'ec-stab' + (themeSub === id ? ' on' : ''), onclick: () => { themeSub = id; render(); } }, t))),
    ];
    if (themeSub === 'typing') return [...head, h('p', { class: 'ec-sub' }, 'Шрифт, плавный курсор и звук при наборе сообщений.'), ...typingRows()];
    if (themeSub === 'css') return [...head, ...cssThemesPage()];
    if (themeSub === 'mine') return [...head, ...myThemesPage()];

    const L = cfg.look || (cfg.look = { on: false, preset: '', deep: true, c: {} });
    if (!L.c) L.c = {};
    const heroSlot = h('div', { class: 'ec-hero-thumb' });
    const paintHero = () => heroSlot.replaceChildren(thumb(L.on ? L.c : LOOK_PRESETS.Discord));
    const commit = () => { L.on = true; L.preset = ''; applyLook(); save(); paintHero(); document.querySelectorAll('.ec-pcard.on').forEach((e) => e.classList.remove('on')); };
    const pick = (name) => { L.c = { ...LOOK_PRESETS[name] }; L.preset = name; L.on = true; applyLook(); save(); render(); };
    paintHero();
    const hero = h('div', { class: 'ec-hero' }, heroSlot,
      h('div', { class: 'ec-hero-r' },
        h('p', {}, 'Цвета применяются ко всему Discord сразу, пока ты двигаешь выбор цвета. Сохранять ничего не нужно.'),
        h('div', { class: 'ec-hero-b' },
          btn('Удиви меня', () => { L.c = randomLook(); L.preset = ''; L.on = true; applyLook(); save(); render(); }),
          btn('Вернуть вид Discord', () => { L.on = false; L.preset = ''; applyLook(); save(); render(); }, true))));
    const presets = h('div', { class: 'ec-presets' }, Object.keys(LOOK_PRESETS).map((n) =>
      h('div', { class: 'ec-pcard' + (L.on && L.preset === n ? ' on' : ''), onclick: () => pick(n) }, thumb(LOOK_PRESETS[n]), h('b', {}, n))));
    const P = lookPalette(L.on ? L.c : LOOK_PRESETS.Discord);
    const crow = (key, title, desc, eff) => {
      const input = h('input', { class: 'ec-swatch', type: 'color' });
      input.value = eff;
      input.addEventListener('input', () => { L.c[key] = input.value; commit(); });
      return h('div', { class: 'ec-crow' }, input, h('div', { class: 'ec-crow-t' }, h('b', {}, title), h('span', {}, desc)),
        h('button', { class: 'ec-btn ghost', onclick: () => { delete L.c[key]; if (L.on) { applyLook(); save(); } render(); } }, 'Сбросить'));
    };
    const found = deepVars ? deepVars.length : 0;
    setTimeout(refreshDeep, 50);
    return [
      ...head,
      cssThemeOn() ? h('div', { class: 'ec-note ec-warn' }, 'Сейчас включена CSS-тема, поэтому эти цвета не применяются. Выключи тему во вкладке «CSS-темы», чтобы вернуть свои цвета.') : null,
      hero,
      h('div', { class: 'ec-sec' }, 'Начни с готового вида'),
      presets,
      h('div', { class: 'ec-sec' }, 'Цвета'),
      crow('accent', 'Акцент', 'Кнопки, ссылки и переключатели.', P.accent),
      crow('bg', 'Фон чата', 'Основная область сообщений.', P.bg),
      crow('side', 'Боковая панель', 'Список каналов и личных сообщений.', P.side),
      crow('deep', 'Самый тёмный', 'Список серверов и верхняя полоса.', P.deep),
      crow('card', 'Карточки и поля', 'Окна, меню и поле ввода.', P.card),
      crow('text', 'Текст', 'Основной цвет текста.', P.text),
      crow('muted', 'Приглушённый текст', 'Подписи и неактивные значки.', P.muted),
      crow('link', 'Ссылки', 'Цвет ссылок и упоминаний.', P.link),
      row('Красить всё', 'Находит в Discord ещё больше цветов и перекрашивает их, чтобы тема покрыла всё окно. Найдено цветов: ' + found + '.',
        toggle(() => L.deep !== false, (v) => { L.deep = v; applyLook(); save(); if (v) refreshDeep(); })),
    ];
  }

  function cssThemesPage() {
    const installed = new Set(themes.map((t) => t.file));
    const cards = THEME_CATALOG.map((t) => {
      const img = h('img', { alt: '', decoding: 'async' });
      const has = installed.has(t.file);
      if (!t.img) img.style.display = 'none';
      else if (themePrev.has(t.img)) img.src = themePrev.get(t.img);
      else inv('theme-preview', t.img).then((r) => { if (r && r.ok) { themePrev.set(t.img, r.data); img.src = r.data; } }).catch(() => {});
      const on = has && !!cfg.themes[t.file];
      const action = themeBusy === t.file ? h('span', { class: 'ec-note', style: 'margin:0' }, 'Скачиваю…')
        : has ? toggle(() => !!cfg.themes[t.file], (v) => { if (v) for (const x of themes) if (x.file !== t.file) cfg.themes[x.file] = false; cfg.themes[t.file] = v; applyStyles(); save(); render(); })
          : btn('Установить', async () => {
            themeBusy = t.file; render();
            const r = await inv('install-theme', { url: t.url, file: t.file, name: t.name }).catch((e) => ({ ok: false, error: String(e && e.message || e) }));
            themeBusy = '';
            if (r && r.ok) {
              await loadThemes();
              const nt = themes.find((x) => x.file === t.file);
              if (nt) { themeBusy = t.file; render(); while (nt.building) await new Promise((res) => setTimeout(res, 300)); themeBusy = ''; }
              for (const x of themes) if (x.file !== t.file) cfg.themes[x.file] = false; // одна тема за раз, иначе они спорят друг с другом
              cfg.themes[t.file] = true; applyStyles(); save(); toast(tx('Тема установлена и включена', 'Theme installed and enabled'));
            } else toast(tx('Не удалось установить: ', 'Install failed: ') + ((r && r.error) || ''));
            render();
          });
      return h('div', { class: 'ec-tcard' + (on ? ' on' : '') },
        h('div', { class: 'ec-tprev', style: t.grad ? 'background:' + t.grad : '' }, img),
        h('div', { class: 'ec-tinfo' }, h('div', {}, h('b', {}, t.name), h('span', {}, t.desc + ' · ' + t.by)), action));
    });
    const own = themes.filter((t) => !THEME_CATALOG.some((x) => x.file === t.file));
    const ta = h('textarea', { class: 'ec-ta', spellcheck: 'false', placeholder: '/* твой CSS, применяется сразу */' });
    ta.value = cfg.customCss || '';
    ta.addEventListener('input', () => { cfg.customCss = ta.value; applyStyles(); save(); });
    return [
      h('p', { class: 'ec-sub' }, 'Готовые темы с GitHub: один клик — и тема скачана в папку тем и включена. Пока включена CSS-тема, свои цвета из вкладки «Цвета» не применяются, чтобы не перекрывать её.'),
      h('div', { class: 'ec-tgrid' }, cards),
      h('div', { class: 'ec-note' }, own.length ? 'Твои темы (' + own.length + ') — во вкладке «Мои темы».' : 'Свою тему можно загрузить во вкладке «Мои темы».'),
      h('div', { class: 'ec-sec' }, 'Свой CSS'), ta,
      h('div', { class: 'ec-note' }, 'Если тема сломала внешний вид, выключи её здесь или включи «Безопасный режим» на главной странице.'),
    ];
  }

  // ---------- Мои темы: загруженные человеком темы с картинкой-превью ----------
  function themeColors(src) {
    const out = [];
    for (const m of String(src || '').matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\([^)]{5,40}\)|hsla?\([^)]{5,40}\)/gi)) { if (!out.includes(m[0])) out.push(m[0]); if (out.length >= 6) break; }
    return out;
  }
  function themeMock(t) {
    const c = themeColors(t.source);
    const pick = (i, d) => c[i] || d;
    const chat = h('i', { class: 'c', style: 'background:' + pick(0, '#313338') },
      h('i', { style: 'width:70%;background:' + pick(2, '#ffffff33') }), h('i', { style: 'width:45%;background:' + pick(3, '#ffffff22') }),
      h('i', { style: 'width:60%;background:' + pick(2, '#ffffff33') }), h('i', { style: 'width:35%;background:' + pick(4, '#9b7bf0') }));
    return h('div', { class: 'ec-tmock', style: 'background:' + pick(5, '#111214') },
      h('i', { class: 'a', style: 'background:' + pick(1, '#1e1f22') }), h('i', { class: 'b', style: 'background:' + pick(1, '#2b2d31') }), chat,
      h('i', { class: 'd', style: 'background:' + pick(1, '#2b2d31') }));
  }
  function myThemesPage() {
    const own = themes.filter((t) => !isCatalogTheme(t));
    const reload = async () => { await loadThemes(); applyStyles(); render(); };
    const cards = own.map((t) => {
      const prev = h('div', { class: 'ec-tprev' });
      if (t.preview) prev.append(h('img', { alt: '', decoding: 'async', src: t.preview })); else prev.append(themeMock(t));
      if (t.building) prev.append(h('span', { class: 'ec-tbadge' }, 'Собираю тему…'));
      const on = !!cfg.themes[t.file];
      const sub = [t.desc, t.author ? 'автор ' + t.author : '', t.info && (t.info.imports || t.info.images) ? 'вшито: файлов ' + t.info.imports + ', картинок ' + t.info.images : ''].filter(Boolean).join(' · ') || t.file;
      return h('div', { class: 'ec-tcard' + (on ? ' on' : '') }, prev,
        h('div', { class: 'ec-tinfo' }, h('div', {}, h('b', {}, t.name), h('span', {}, sub)),
          toggle(() => !!cfg.themes[t.file], (v) => { cfg.themes[t.file] = v; applyStyles(); save(); render(); })),
        h('div', { class: 'ec-tacts' },
          btn('Картинка', async () => { const r = await inv('theme-set-preview', t.file).catch(() => null); if (r && r.ok) { t.preview = r.preview; render(); } }, true),
          btn('Пересобрать', () => { t.built = null; buildTheme(t, true); render(); }, true),
          btn('Удалить', async () => { if (await inv('theme-delete', t.file).catch(() => false)) { delete cfg.themes[t.file]; setStyle('theme-file-' + t.file, ''); save(); toast('Тема удалена'); await reload(); } }, true)),
        t.error ? h('div', { class: 'ec-terr' }, 'Не собралась: ' + t.error)
          : t.info && t.info.outdated ? h('div', { class: 'ec-terr' }, 'Тема сделана под старый Discord (до 2023 года): Discord с тех пор переименовал элементы, поэтому большая часть её стилей уже не действует. Это не исправить со стороны мода — возьми свежую тему из «Каталога тем».')
          : t.info && t.info.errors && t.info.errors.length && !t.info.ok ? h('div', { class: 'ec-terr' }, 'Ничего не скачалось: ' + t.info.errors[0]) : null);
    });
    return [
      h('p', { class: 'ec-sub' }, 'Загрузи свою тему (.css, в том числе темы BetterDiscord). Мод сам скачает и вшьёт всё, что тема подгружает по ссылкам (@import, картинки), — иначе Discord их блокирует и тема не работает. Картинку для превью можно выбрать кнопкой «Картинка» или положить рядом с темой файл с тем же именем (.png/.jpg).'),
      h('div', {},
        btn('Загрузить тему', async () => {
          const r = await inv('theme-import').catch(() => null);
          if (r && r.ok) { await loadThemes(); for (const f of r.files) cfg.themes[f] = true; applyStyles(); save(); toast(r.files.length > 1 ? 'Темы загружены и включены' : 'Тема загружена и включена'); render(); }
        }),
        btn('Открыть папку тем', () => inv('open-themes'), true), btn('Обновить список', reload, true)),
      own.length ? h('div', { class: 'ec-tgrid' }, cards) : h('div', { class: 'ec-note' }, 'Своих тем пока нет. Нажми «Загрузить тему».'),
      h('div', { class: 'ec-note' }, 'Если тема сломала внешний вид, выключи её здесь или включи «Безопасный режим» на главной странице.'),
    ];
  }

  function tabUpdater() {
    const status = h('div', { class: 'ec-note' }, '');
    const relaunch = h('div', {});
    const show = (st) => {
      relaunch.replaceChildren();
      if (!st) return;
      const fresh = modUpdated || st.installed;
      if (fresh) {
        status.className = 'ec-note ec-ok';
        status.textContent = 'Скачана версия ' + fresh + '. Перезапусти Discord, чтобы она включилась.';
        relaunch.append(btn('Перезапустить Discord', () => inv('relaunch')));
      } else if (st.error) { status.className = 'ec-note ec-bad'; status.textContent = 'Не удалось проверить: ' + st.error; }
      else if (st.checked) { status.className = 'ec-note ec-ok'; status.textContent = 'У тебя последняя версия (' + VERSION + ').'; }
      else { status.className = 'ec-note'; status.textContent = 'Ещё не проверялось. Первая проверка идёт через полминуты после запуска Discord.'; }
    };
    inv('mod-update-state').then(show).catch(() => {});
    return [
      h('h2', {}, labelOf('updater')),
      h('p', { class: 'ec-sub' }, 'Мод обновляется сам: при запуске Discord и раз в 6 часов он проверяет новую версию в репозитории CrystalDiscord на GitHub, скачивает её и включает при следующем запуске Discord. Настройки, темы и плагины не трогаются.'),
      row('Текущая версия', 'CrystalDiscord', h('b', {}, 'v' + VERSION)),
      row('Обновлять автоматически', 'Если выключить, мод не будет ничего скачивать сам. Проверить можно кнопкой ниже.',
        toggle(() => cfg.autoUpdate !== false, (v) => { cfg.autoUpdate = v; save(); })),
      btn('Проверить сейчас', async () => { status.className = 'ec-note'; status.textContent = 'Проверяю…'; show(await inv('mod-update', true).catch((e) => ({ error: String(e && e.message || e) }))); }),
      status, relaunch,
    ];
  }

  function tabBackup() {
    const status = h('div', { class: 'ec-note' }, '');
    const snaps = h('div', {});
    const say = (t, cls) => { status.className = 'ec-note ' + (cls || ''); status.textContent = t; };
    async function loadSnaps() {
      let list = []; try { list = await inv('list-snapshots'); } catch {}
      snaps.replaceChildren(...(list.length ? list.map((n) => row(n.replace(/^config-/, '').replace(/\.json$/, ''), 'Снимок настроек',
        btn('Восстановить', async () => { const c = await inv('restore-snapshot', n); if (c) { applyConfig(c); say('Настройки восстановлены', 'ec-ok'); } else say('Снимок повреждён', 'ec-bad'); }, true)))
        : [h('div', { class: 'ec-note' }, 'Снимков пока нет.')]));
    }
    let armed = false;
    const reset = btn('Сбросить все настройки', () => {
      if (!armed) { armed = true; reset.textContent = 'Точно сбросить? Нажми ещё раз'; setTimeout(() => { armed = false; reset.textContent = 'Сбросить все настройки'; }, 4000); return; }
      inv('make-snapshot').catch(() => {}); applyConfig({}); say('Настройки сброшены (перед этим создан снимок)', 'ec-ok');
    }, true);
    setTimeout(loadSnaps, 0);
    return [
      h('h2', {}, labelOf('backup')),
      h('p', { class: 'ec-sub' }, 'Сохрани настройки в файл, перенеси на другой ПК или откатись к снимку.'),
      h('div', { class: 'ec-sec' }, 'Файл настроек'),
      btn('Экспорт в файл', async () => { const r = await inv('export-config', cfg); say(r.ok ? 'Сохранено: ' + r.file : (r.canceled ? '' : 'Не удалось сохранить'), r.ok ? 'ec-ok' : 'ec-bad'); }),
      btn('Импорт из файла', async () => { const r = await inv('import-config'); if (r.ok) { applyConfig(r.config); say('Настройки импортированы', 'ec-ok'); } else if (!r.canceled) say(r.error || 'Ошибка', 'ec-bad'); }, true),
      status,
      h('div', { class: 'ec-sec' }, 'Снимки'),
      btn('Создать снимок сейчас', async () => { await inv('make-snapshot'); say('Снимок создан', 'ec-ok'); loadSnaps(); }),
      snaps,
      h('div', { class: 'ec-sec' }, 'Сброс'),
      reset,
    ];
  }

  const SELECTOR_CHECKS = [
    ['Боковая панель Discord', '[class*="sidebar"]'],
    ['Панель пользователя (внизу слева)', 'section[class*="panels"]'],
    ['Аватар в панели пользователя', 'section[class*="panels"] [class*="avatarWrapper"]'],
    ['Список сообщений (только внутри чата)', 'li[class*="messageListItem"]'],
    ['Колонка «Активность» (только на главной)', '[class*="nowPlayingColumn"]'],
    ['Меню настроек Discord (только когда открыты)', '[class*="sidebarRegion"] [role="tablist"]'],
  ];

  function buildReport() {
    const lines = [
      'CrystalDiscord ' + VERSION,
      'Electron ' + ((typeof process !== 'undefined' && process.versions && process.versions.electron) || '?') + ', Chrome ' + ((typeof process !== 'undefined' && process.versions && process.versions.chrome) || '?'),
      'Страница: ' + location.pathname,
      'Раздел в настройках встроен: ' + !!document.getElementById('ec-set-head'),
      'Кристалл в панели: ' + !!document.getElementById('ec-gem'),
      'Безопасный режим: ' + !!cfg.safeMode,
      'Тем в папке: ' + themes.length + ', плагинов в папке: ' + plugins.length,
      '--- Проверка селекторов ---',
      ...SELECTOR_CHECKS.map(([n, s]) => (document.querySelector(s) ? 'OK   ' : 'нет  ') + n),
    ];
    return lines.join('\n');
  }

  function tabPatch() {
    const logBox = h('div', { class: 'ec-pre' }, 'Загружаю журнал…');
    inv('read-log').then((t) => { logBox.textContent = t || '(журнал пуст)'; }).catch(() => { logBox.textContent = '(не удалось прочитать)'; });
    const report = h('textarea', { class: 'ec-ta', readonly: 'readonly', style: 'min-height:150px' });
    report.value = buildReport();
    const status = h('span', { class: 'ec-note' }, '');
    return [
      h('h2', {}, labelOf('patch')),
      h('p', { class: 'ec-sub' }, 'Диагностика: показывает, что работает, а что сломалось после обновления Discord.'),
      h('div', { class: 'ec-sec' }, 'Проверка элементов Discord'),
      SELECTOR_CHECKS.map(([name, sel]) => { const n = document.querySelectorAll(sel).length; return h('div', { class: 'ec-chk' }, h('span', {}, name), h('b', { class: n ? 'ec-ok' : 'ec-warn' }, n ? 'найдено: ' + n : 'не найдено')); }),
      h('div', { class: 'ec-note' }, 'Если элемент «не найден» на нужной странице, значит Discord сменил вёрстку и связанный мод нужно обновить. Некоторые элементы видны только на своей странице.'),
      h('div', { class: 'ec-sec' }, 'Отчёт для поддержки'),
      report,
      btn('Скопировать отчёт', async () => { try { await navigator.clipboard.writeText(report.value); status.textContent = ' Скопировано'; } catch { report.select(); status.textContent = ' Выдели и скопируй вручную (Ctrl+C)'; } }),
      btn('Обновить отчёт', () => { report.value = buildReport(); }, true),
      status,
      h('div', { class: 'ec-sec' }, 'Действия'),
      btn('Применить стили заново', () => { applyStyles(); try { injectSettings(); } catch {} status.textContent = ' Готово'; }),
      btn('Очистить кэш', async () => { await inv('clear-cache'); status.textContent = ' Кэш очищен'; }, true),
      btn('Открыть папку мода', () => inv('open-data'), true),
      btn('Перезагрузить Discord', () => location.reload(), true),
      h('div', { class: 'ec-sec' }, 'Журнал загрузчика (последние строки)'),
      logBox,
    ];
  }

  function renderOverlay() {
    const nodes = [h('div', { class: 'ec-head' }, h('img', { src: CRYSTAL_IMG, alt: '' }), h('div', {}, h('b', {}, 'CrystalDiscord'), h('span', {}, 'v' + VERSION)))];
    GROUPS.forEach((g, i) => {
      if (i) nodes.push(h('div', { class: 'ec-sep' }));
      for (const [id] of g) nodes.push(h('div', { class: 'ec-tab' + (tab === id ? ' on' : ''), onclick: () => { tab = id; render(); } }, iconFor(id), labelOf(id)));
    });
    nodes.push(h('div', { class: 'ec-grow' }), h('div', { class: 'ec-sep' }), h('div', { class: 'ec-tab', onclick: () => rootEl.classList.remove('open') }, 'Закрыть'));
    sideEl.replaceChildren(...nodes);
    const content = PAGES()[tab]();
    mainEl.replaceChildren(h('div', { class: 'ec-main-top' }, xmasSwitch(), langSwitch()), ...content.flat().filter(Boolean)); // язык — только вверху страницы
    mainEl.scrollTop = 0;
    applyLang(rootEl);
  }

  // Обновляет всё, что сейчас на экране: запасную панель и вкладку в настройках Discord
  function render() {
    if (rootEl && rootEl.classList.contains('open')) renderOverlay();
    renderSettings();
    syncLang();
    xmasSync();
  }

  // ---------- Вкладка CrystalDiscord в настройках Discord ----------
  let setPanel = null, setTabEl = null, setTl = null;

  function findSettings() {
    // Новое окно настроек Discord (с поиском и разделами): пункты — ссылки settings-sidebar___…, вкладок role="tab" нет
    const first = document.querySelector('[data-list-item-id^="settings-sidebar___"]');
    if (first) {
      const ids = [...document.querySelectorAll('[data-list-item-id^="settings-sidebar___"]')].map((x) => x.getAttribute('data-list-item-id'));
      if (!ids.some((i) => /(account|notifications|privacy|appearance|accessibility|keybind|voice|connections)/i.test(i))) return null; // не настройки пользователя
      const scroller = first.closest('[class*="navScroller"]') || first.closest('nav');
      const aside = scroller && (scroller.closest('aside') || scroller.closest('[class*="sidebar"]'));
      const content = aside && aside.nextElementSibling;
      if (scroller && content) return { tl: scroller, content };
    }
    const tl = document.querySelector('[class*="sidebarRegion"] [role="tablist"]') || document.querySelector('[class*="standardSidebarView"] [role="tablist"]');
    if (!tl) return null;
    const tabs = [...tl.querySelectorAll('[role="tab"]')];
    const ids = tabs.map((t) => t.getAttribute('data-list-item-id') || '');
    const hasIds = ids.some(Boolean);
    const isUser = hasIds ? ids.some((i) => /(account|appearance|accessibility|keybind|privacy|connections|billing)/i.test(i)) : tabs.length >= 15;
    if (!isUser) return null;
    const region = tl.closest('[class*="sidebarRegion"]') || tl.parentElement;
    const content = region && region.nextElementSibling;
    return content ? { tl, content } : null;
  }

  function closeDiscordSettings() {
    const btn = document.querySelector('[class*="closeButton"]');
    if (btn) btn.click();
    else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }));
  }

  let settingsContent = null;

  function buildPanel() {
    return h('div', { id: 'ec-set-panel' },
      h('div', { class: 'ec-set-inner' },
        h('div', { class: 'ec-set-top' },
          h('div', { class: 'ec-set-title' }, h('img', { src: CRYSTAL_IMG, alt: '' }), h('span', {}, headTitle())),
          h('div', { class: 'ec-set-right' }, xmasSwitch(), langSwitch(), h('div', { class: 'ec-set-close', title: 'Закрыть настройки (Esc)', onclick: closeDiscordSettings }, '\u2715'))),
        h('div', { class: 'ec-main ec-in-set' })));
  }

  function renderSettings() {
    const open = !!setPanel && setPanel.isConnected && setPanel.style.display !== 'none';
    document.querySelectorAll('.ec-set-item').forEach((el) => el.classList.toggle('on', open && el.dataset.page === tab));
    if (!open) return;
    const content = PAGES()[tab]();
    setPanel.querySelector('.ec-in-set').replaceChildren(...content.flat().filter(Boolean));
    watchLang(setPanel);
    applyLang(setPanel);
  }

  function showSettings(content) {
    if (!setPanel || !setPanel.isConnected) setPanel = buildPanel();
    if (getComputedStyle(content).position === 'static') content.style.position = 'relative';
    content.appendChild(setPanel);
    setPanel.style.display = 'block';
    setPanel.scrollTop = 0;
    if (setTl) setTl.setAttribute('data-ec-active', '1');
    renderSettings();
  }

  function hideSettings() {
    if (setPanel) setPanel.style.display = 'none';
    if (setTl) setTl.removeAttribute('data-ec-active');
    renderSettings();
  }

  // Свои простые иконки пунктов (контурные, в цвет текста)
  const NS = 'http://www.w3.org/2000/svg';
  const ICON_PATHS = {
    star: 'M12 2l3 6.5 7 .8-5.2 4.8 1.5 7L12 17.6 5.7 21.1l1.5-7L2 9.3l7-.8z',
    plugins: 'M4 8h4V6a2 2 0 1 1 4 0v2h4v4h-2a2 2 0 1 0 0 4h2v4H4z',
    themes: 'M12 3a9 9 0 1 0 0 18c1.6 0 2-1 1.5-2s0-2 1.5-2h2a4 4 0 0 0 4-4 9 9 0 0 0-9-10z',
    opt: 'M13 2L4 14h7l-1 8 9-12h-7z',
    profile: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0z',
    cosmetics: 'M12 3l2.1 5.2L20 9l-4.3 3.7L17 18.5 12 15.6 7 18.5l1.3-5.8L4 9l5.9-.8z',
    updater: 'M12 3v12M8 11l4 4 4-4M4 20h16',
    backup: 'M5 3h11l3 3v15H5zM8 3v5h7M8 21v-7h8v7',
    patch: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
    game: 'M7 6h10a4 4 0 0 1 4 4v4a4 4 0 0 1-4 4h-1l-2-2h-4l-2 2H7a4 4 0 0 1-4-4v-4a4 4 0 0 1 4-4zM8 10v4M6 12h4M15.5 11h.01M18 13h.01',
    safe: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM12 8v5M12 16h.01',
    compact: 'M4 6h16M4 11h16M4 16h16M4 21h10',
    chip: 'M7 7h10v10H7zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4',
    news: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
    chevron: 'M9 6l6 6-6 6',
    info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01',
    power: 'M12 3v8M6.4 6.4a8 8 0 1 0 11.2 0',
    sleep: 'M4 5h5L4 11h5M13 12h4l-4 5h4',
    grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  };
  function iconFor(id, cls) {
    if (id === 'home') return h('img', { src: CRYSTAL_IMG, alt: '' });
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    if (cls) svg.setAttribute('class', cls);
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', ICON_PATHS[id] || '');
    svg.appendChild(path);
    return svg;
  }

  function injectSettings() {
    const f = findSettings();
    if (!f || f.tl.querySelector('#ec-set-head')) return;
    setTl = f.tl;
    settingsContent = f.content;
    const nodes = [
      h('div', { class: 'ec-sep', id: 'ec-sep-top' }),
      h('div', { id: 'ec-set-head' }, h('img', { src: CRYSTAL_IMG, alt: '' }), h('span', { id: 'ec-set-head-t' }, headTitle())),
      ...GROUPS.flatMap((g, i) => [
        i ? h('div', { class: 'ec-sep ec-sep-in' }) : null,
        ...g.map(([id]) => h('div', { class: 'ec-set-item', 'data-page': id, role: 'button',
          onclick: (e) => { e.stopPropagation(); tab = id; showSettings(f.content); } }, iconFor(id), h('span', { class: 'ec-lbl', 'data-id': id }, labelOf(id)))),
      ]).filter(Boolean),
      h('div', { class: 'ec-sep', id: 'ec-sep-bottom' }),
    ];
    // В новом окне настроек колонка ставит большой отступ между всеми прямыми детьми — кладём свои пункты одним блоком
    if (f.tl.matches('[class*="navScroller"], nav')) f.tl.prepend(h('div', { id: 'ec-set-group' }, ...nodes.filter(Boolean)));
    else f.tl.prepend(...nodes);
    f.tl.addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('[role="tab"],[data-list-item-id^="settings-sidebar___"]')) hideSettings();
    }, true);
    L('settings: section injected');
  }

  let loggedMiss = false;
  function startSettingsWatcher() {
    let pending = false;
    const run = () => {
      pending = false;
      try {
        if (!loggedMiss && !document.getElementById('ec-set-head')) {
          const nv = document.querySelector('[data-list-item-id^="settings-sidebar___account"]');
          if (nv && !findSettings()) { loggedMiss = true; L('settings: new sidebar found but not matched'); }
        }
        injectSettings();
      } catch (e) { console.error('[CrystalDiscord] settings', e); } };
    new MutationObserver(() => { if (!pending) { pending = true; setTimeout(run, 250); } }) // не чаще 4 раз в секунду
      .observe(document.body, { childList: true, subtree: true });
    run();
  }

  // ---------- ViewIcons + ImageZoom: Alt + клик по картинке открывает её крупно ----------
  const IMG_RE = /^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\/(avatars|icons|banners|guilds|attachments|app-icons|role-icons|stickers|emojis)\//;
  const tx = (ru, en) => (cfg.lang === 'en' ? en : ru);

  function bigUrl(src) {
    const u = new URL(src);
    if (/\/(avatars|icons|banners|guilds|role-icons|app-icons)\//.test(u.pathname)) u.searchParams.set('size', '1024');
    else for (const k of ['width', 'height', 'format', 'quality']) u.searchParams.delete(k);
    return u.href;
  }

  function closeLightbox() {
    const el = document.getElementById('ec-lightbox');
    if (el) el.remove();
  }

  function openLightbox(url) {
    closeLightbox();
    let scale = 1, x = 0, y = 0, drag = null;
    const img = h('img', { src: url, alt: '', draggable: 'false' });
    const apply = () => { img.style.transform = `translate(${x}px,${y}px) scale(${scale})`; };
    const copied = h('span', {}, '');
    const bar = h('div', { class: 'ec-lb-bar' },
      h('span', {}, tx('Колесо: масштаб · перетаскивание: сдвиг · Esc: закрыть', 'Wheel: zoom · drag: move · Esc: close')),
      btn(tx('Открыть в браузере', 'Open in browser'), () => ipcRenderer.invoke('crystaldiscord:open-external', url), true),
      btn(tx('Копировать ссылку', 'Copy link'), async () => { try { await navigator.clipboard.writeText(url); copied.textContent = tx('Скопировано', 'Copied'); } catch { copied.textContent = tx('Не удалось', 'Failed'); } }, true),
      copied,
      btn('\u2715', closeLightbox, true));
    const box = h('div', { id: 'ec-lightbox' }, img, bar);
    box.addEventListener('mousedown', (e) => {
      if (e.target === box) { closeLightbox(); return; }
      if (e.target === img) { drag = { x: e.clientX - x, y: e.clientY - y }; e.preventDefault(); }
    });
    window.addEventListener('mousemove', function mv(e) {
      if (!box.isConnected) { window.removeEventListener('mousemove', mv); return; }
      if (drag) { x = e.clientX - drag.x; y = e.clientY - drag.y; apply(); }
    });
    window.addEventListener('mouseup', () => { drag = null; });
    box.addEventListener('wheel', (e) => {
      e.preventDefault();
      scale = Math.min(12, Math.max(0.2, scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
      apply();
    }, { passive: false });
    document.body.append(box);
  }

  function onViewClick(e) {
    if (!viewOn || !e.altKey || e.shiftKey || e.button !== 0) return;
    let found = null;
    for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
      if (el.closest && el.closest('#ec-lightbox, #ec-root, #ec-set-panel')) return;
      if (el.tagName === 'IMG' && IMG_RE.test(el.src)) { found = el; break; }
    }
    if (!found) return;
    e.preventDefault(); e.stopPropagation();
    try { openLightbox(bigUrl(found.src)); } catch (err) { L('viewIcons error: ' + (err && err.message)); }
  }

  function toast(msg) {
    let el = document.getElementById('ec-toast');
    if (el) el.remove();
    el = h('div', { id: 'ec-toast' }, msg);
    document.body.append(el);
    setTimeout(() => el.remove(), 1800);
  }
  async function copyText(t, okMsg) {
    try { await navigator.clipboard.writeText(t); toast(okMsg); } catch { toast(tx('Не удалось скопировать', 'Could not copy')); }
  }

  function emojiUrl(src) {
    try {
      const u = new URL(src);
      const m = u.pathname.match(/^\/(emojis|stickers)\/(\d+)\.(\w+)/);
      if (!m || !/(cdn\.discordapp\.com|media\.discordapp\.net)$/.test(u.hostname)) return null;
      const animated = u.searchParams.get('animated') === 'true' || m[3] === 'gif';
      const ext = m[1] === 'stickers' ? (m[3] === 'json' ? 'png' : m[3]) : (animated ? 'gif' : 'png');
      return 'https://cdn.discordapp.com/' + m[1] + '/' + m[2] + '.' + ext + (m[1] === 'emojis' ? '?size=64&quality=lossless' : '?size=160');
    } catch { return null; }
  }

  function onToolClick(e) {
    if (e.button !== 0 || (!linkOn && !copyOn)) return;
    const t = e.target;
    if (!t || !t.closest || t.closest('#ec-lightbox, #ec-root, #ec-set-panel')) return;
    if (linkOn && e.altKey && e.shiftKey) {
      const img = t.tagName === 'IMG' ? t : t.closest('img');
      const url = img && emojiUrl(img.src);
      if (url) { e.preventDefault(); e.stopPropagation(); copyText(url, tx('Ссылка скопирована', 'Link copied')); }
      return;
    }
    if (copyOn && e.ctrlKey && e.altKey) {
      const li = t.closest('li[id^="chat-messages-"]');
      const c = li && li.querySelector('[id^="message-content-"]');
      if (c && c.innerText.trim()) { e.preventDefault(); e.stopPropagation(); copyText(c.innerText.trim(), tx('Текст скопирован', 'Text copied')); }
    }
  }

  function toggleOverlay() {
    if (!rootEl) return;
    renderOverlay();
    rootEl.classList.toggle('open');
  }

  // ---------- Косметика из магазина Discord (выполняется в самой странице Discord) ----------
  // Подменяет украшение аватара, табличку имени, эффект профиля, значки и стиль ника.
  // Видно тебе и друзьям, у которых стоит CrystalDiscord с тем же сервером синхронизации.
  function realCosMain() {
    'use strict';
    if (window.__crystalRC) return;
    const CD = window.CrystalDiscord || {};
    const NAME = 'RealCosmetics';
    const CDN = 'https://cdn.discordapp.com';
    const log = (...a) => console.log('[CrystalDiscord cosmetics]', ...a);

    const randHex = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
    const S = { enabled: true, showOthers: true, me: {}, server: '', groupKey: '', secret: '', localUsername: '', platforms: true, vipBadges: true };
    const BUILTIN_SERVER = (() => { try { return String((CD.cosServer && CD.cosServer()) || ''); } catch { return ''; } })();
    const server = () => S.server || BUILTIN_SERVER;
    try { Object.assign(S, (CD.getData && CD.getData(NAME)) || {}); } catch (e) { log('getData', e); }
    if (!/^[a-f0-9]{64}$/.test(S.secret || '')) S.secret = randHex(32);
    const persist = () => { try { CD.setData && CD.setData(NAME, S); } catch (e) { log('setData', e); } };

    // Проверка данных: свои и чужие данные проходят через одну функцию
    const RE = { sku: /^\d{0,22}$/, asset: /^[\w\-/.]{1,160}$/, icon: /^[a-f0-9]{32}$/i, id: /^\d{1,22}$/ };
    const MEDIA_RE = /^https:\/\/(files\.catbox\.moe|i\.imgur\.com|cdn\.discordapp\.com|media\.discordapp\.net)\/[\w\-./%?=&~]{1,250}$/;
    const BADGE_URL_RE = /^https:\/\/(files\.catbox\.moe|i\.imgur\.com)\/[\w\-.%]{1,120}\.(png|gif|webp|jpe?g)$/i;
    const str = (v, n) => String(v == null ? '' : v).slice(0, n);
    function clean(d) {
      if (!d || typeof d !== 'object') return {};
      const o = {};
      if (d.deco && RE.asset.test(str(d.deco.asset, 200)) && RE.sku.test(str(d.deco.skuId, 30)))
        o.deco = { asset: str(d.deco.asset, 160), skuId: str(d.deco.skuId, 22) };
      if (d.plate && RE.asset.test(str(d.plate.asset, 200)) && RE.sku.test(str(d.plate.skuId, 30)))
        o.plate = { asset: str(d.plate.asset, 160), skuId: str(d.plate.skuId, 22), label: str(d.plate.label, 80), palette: str(d.plate.palette, 40).replace(/[^\w-]/g, '') };
      if (d.fx && RE.id.test(str(d.fx.id, 30)))
        o.fx = { id: str(d.fx.id, 22), skuId: RE.sku.test(str(d.fx.skuId, 30)) ? str(d.fx.skuId, 22) : '' };
      if (Array.isArray(d.badges)) {
        const b = d.badges.slice(0, 40).filter((x) => x && RE.icon.test(str(x.icon, 40)))
          .map((x) => {
            const o2 = { id: str(x.id, 40).replace(/[^\w-]/g, '') || 'crystal_' + str(x.icon, 8), description: str(x.description, 80), icon: str(x.icon, 32) };
            const su = str(x.simple_icon_url, 200);
            if (/^https:\/\/cdn\.discordapp\.com\/assets\/content\/[0-9a-f]{64}\.(svg|png)$/.test(su)) o2.simple_icon_url = su; // картинка новых значков (уровни)
            return o2;
          });
        if (b.length) o.badges = b;
      }
      // Отображаемое имя и «Обо мне» (видят все пользователи мода)
      const nick = str(d.nick, 64).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32);
      if (nick) o.nick = nick;
      if (typeof d.bio === 'string') { const bio = d.bio.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').slice(0, 190); if (bio.trim()) o.bio = bio; }
      if (d.nameStyle && typeof d.nameStyle === 'object') {
        const n = d.nameStyle, int = (v) => (Number.isInteger(+v) && +v >= 0 && +v < 2 ** 32 ? +v : null);
        const ns = { fontId: int(n.fontId), effectId: int(n.effectId), colors: (Array.isArray(n.colors) ? n.colors : []).slice(0, 2).map(int).filter((x) => x != null) };
        if (ns.fontId != null || ns.effectId != null || ns.colors.length) o.nameStyle = ns;
      }
      // Свой аватар и баннер: ссылка на картинку (png, jpg, webp или анимированный gif) на разрешённом хостинге
      if (MEDIA_RE.test(str(d.avatar, 300))) o.avatar = str(d.avatar, 300);
      if (MEDIA_RE.test(str(d.banner, 300))) o.banner = str(d.banner, 300);
      // VIP сам выключил свой значок (видят все пользователи мода)
      if (d.vipHidden === true) o.vipHidden = true;
      if (d.customBadge && typeof d.customBadge === 'object') {
        const label = str(d.customBadge.label, 64).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32);
        const url = str(d.customBadge.url, 200);
        if (label && BADGE_URL_RE.test(url)) o.customBadge = { label, url };
      }
      return o;
    }
    S.me = clean(S.me);
    persist();

    // Модули Discord (webpack). Discord держит несколько загрузчиков модулей:
    // берём все, что поймал перехватчик в начале загрузки, плюс тот, что доступен через массив чанков.
    let legacy = null;
    function runtimes() {
      const out = (window.__crystalWreqs || []).filter((r) => typeof r === 'function' && r.m);
      if (!legacy) {
        const ch = window.webpackChunkdiscord_app;
        if (ch && ch.push) { try { ch.push([[Symbol('crystal')], {}, (r) => { legacy = r; }]); ch.pop(); } catch (e) { log('webpack', e); } }
      }
      if (legacy && !out.includes(legacy)) out.push(legacy);
      return out;
    }
    // Ищем модуль по его исходному коду. Исходники не храним (это десятки МБ): один проход сразу по всем нужным словам,
    // в памяти остаются только найденные номера модулей.
    const WANT = ['displayName="UserStore"', 'displayName="UserProfileStore"', 'displayName="MessageStore"', 'displayName="CollectiblesCategoryStore"', 'type:"COLLECTIBLES_CATEGORIES_FETCH"'];
    const hitCache = new Map(); let hitCount = -1;
    function scan(terms) {
      const found = new Map(terms.map((t) => [t, []]));
      for (const r of runtimes()) {
        for (const id in r.m) {
          let s; try { s = Function.prototype.toString.call(r.m[id]); } catch { continue; }
          for (const t of terms) if (s.includes(t)) found.get(t).push([r, id]);
        }
      }
      return found;
    }
    function modulesWith(text) {
      const total = runtimes().reduce((a, r) => a + Object.keys(r.m).length, 0);
      if (total !== hitCount) { hitCache.clear(); hitCount = total; } // Discord догрузил модули — ищем заново
      if (!hitCache.has(text)) {
        const terms = WANT.includes(text) ? WANT.filter((t) => !hitCache.has(t)) : [text];
        for (const [t, hits] of scan(terms)) hitCache.set(t, hits);
      }
      return hitCache.get(text) || [];
    }
    function exportValues(ex) {
      const vals = [ex];
      if (ex && (typeof ex === 'object' || typeof ex === 'function')) for (const k of Object.getOwnPropertyNames(ex)) { try { const v = ex[k]; if (v && v !== ex) vals.push(v); } catch {} }
      return vals;
    }
    function findStore(name) {
      for (const [r, id] of modulesWith('displayName="' + name + '"')) {
        let ex; try { ex = r(id); } catch (e) { continue; }
        for (const v of exportValues(ex)) {
          try {
            if (v && typeof v === 'object' && v.constructor && v.constructor.displayName === name && (typeof v.emitChange === 'function' || typeof v.addChangeListener === 'function')) return v;
            if (v && typeof v.getName === 'function' && v.getName() === name && typeof v.addChangeListener === 'function') return v;
          } catch {}
        }
      }
      return null;
    }
    function findRest() {
      for (const r of runtimes()) {
        if (!r.c) continue;
        for (const id in r.c) {
          const ex = r.c[id] && r.c[id].exports;
          if (!ex || typeof ex !== 'object') continue;
          for (const v of exportValues(ex)) {
            try { if (v && typeof v === 'object' && ['get', 'post', 'put', 'patch', 'del'].every((k) => typeof v[k] === 'function') && !v.emitChange && !v.getName) return v; } catch {}
          }
        }
      }
      return null;
    }
    // Функция Discord, которой магазин загружает каталог (как при открытии магазина)
    function findCatalogFetch() {
      for (const [r, id] of modulesWith('type:"COLLECTIBLES_CATEGORIES_FETCH"')) {
        let ex; try { ex = r(id); } catch { continue; }
        for (const k of Object.getOwnPropertyNames(ex || {})) {
          try { const f = ex[k]; if (typeof f === 'function' && Function.prototype.toString.call(f).includes('type:"COLLECTIBLES_CATEGORIES_FETCH"')) return f; } catch {}
        }
      }
      return null;
    }

    // Подмена данных пользователей и профилей
    let UserStore = null, ProfileStore = null, MessageStore = null, meId = '', ready = false, bootError = '';
    let ver = 1;
    const others = new Map();
    const ORIG = new WeakMap();
    const U_FIELDS = ['avatarDecorationData', 'avatarDecoration', 'collectibles', 'displayNameStyles', 'globalName', 'username', 'avatar', 'banner'];
    const P_FIELDS = ['profileEffectId', 'profileEffect', 'badges', 'bio', 'collectibles', 'banner', 'premiumSince', 'premiumGuildSince'];
    // Свой аватар/баннер: Discord строит ссылку из «хеша» картинки. Ставим ему особый хеш, а картинки с таким хешем
    // на странице подменяем на свою (MEDIA_SWAP ниже). Начало a_ — чтобы Discord считал картинку анимированной.
    const h8 = (t) => { let x = 2166136261; for (let i = 0; i < t.length; i++) x = Math.imul(x ^ t.charCodeAt(i), 16777619) >>> 0; return x.toString(16).padStart(8, '0'); };
    const MEDIA_KEYS = new Map(); // «id:хеш» → ссылка на картинку
    function fakeHash(id, kind, url) { const hsh = 'a_crystal' + kind + h8(url); MEDIA_KEYS.set(id + ':' + hsh, url); if (kind === 'b') setTimeout(() => { try { watchBanners(); } catch {} }, 0); return hsh; }
    const isEmpty = (d) => !d || !Object.keys(d).length;
    function dataFor(id) {
      if (!S.enabled || !id) return null;
      if (id === meId) return S.me;
      return S.showOthers ? others.get(id) || null : null;
    }
    function setProp(o, k, v) {
      try { Object.defineProperty(o, k, { value: v, writable: true, configurable: true, enumerable: true }); } catch { try { o[k] = v; } catch {} }
    }
    function snapshot(o, fields) {
      const s = { ver: -1, vals: {} };
      for (const k of fields) s.vals[k] = { own: Object.prototype.hasOwnProperty.call(o, k), v: o[k] };
      return s;
    }
    function restore(o, s) {
      for (const k in s.vals) { const x = s.vals[k]; if (x.own) setProp(o, k, x.v); else { try { delete o[k]; } catch {} } }
    }
    function patchUser(u) {
      if (!u || typeof u !== 'object' || !u.id) return u;
      const d = dataFor(u.id) || {};
      // Юзернейм меняется только у тебя на экране: у других он остаётся настоящим, чтобы никто не мог выдать себя за другого
      const localU = u.id === meId && S.enabled ? S.localUsername || '' : '';
      let s = ORIG.get(u);
      if (isEmpty(d) && !localU) { if (s) { restore(u, s); ORIG.delete(u); } return u; }
      if (!s) { s = snapshot(u, U_FIELDS); ORIG.set(u, s); }
      if (s.ver === ver) return u;
      s.ver = ver;
      restore(u, s);
      if (d.deco) { const dd = { asset: d.deco.asset, skuId: d.deco.skuId, expiresAt: null }; setProp(u, 'avatarDecorationData', dd); setProp(u, 'avatarDecoration', dd); }
      if (d.plate) {
        const base = s.vals.collectibles.v && typeof s.vals.collectibles.v === 'object' ? s.vals.collectibles.v : {};
        setProp(u, 'collectibles', Object.assign({}, base, { nameplate: { skuId: d.plate.skuId, asset: d.plate.asset, label: d.plate.label, palette: d.plate.palette, expiresAt: null } }));
      }
      if (d.nameStyle) setProp(u, 'displayNameStyles', d.nameStyle);
      if (d.nick) setProp(u, 'globalName', d.nick);
      if (d.avatar) setProp(u, 'avatar', fakeHash(u.id, 'a', d.avatar));
      if (d.banner) setProp(u, 'banner', fakeHash(u.id, 'b', d.banner));
      if (localU) setProp(u, 'username', localU);
      return u;
    }

    // ---------- Значки как настоящие: подпись Discord, ссылка по клику, дата для Nitro и бустов ----------
    const TENURE_MONTHS = { premium_tenure_1_month_v2: 1, premium_tenure_3_month_v2: 3, premium_tenure_6_month_v2: 6, premium_tenure_12_month_v2: 12, premium_tenure_24_month_v2: 24, premium_tenure_36_month_v2: 36, premium_tenure_60_month_v2: 60, premium_tenure_72_month_v2: 72 };
    const BOOST_MONTHS = { guild_booster_lvl1: 1, guild_booster_lvl2: 2, guild_booster_lvl3: 3, guild_booster_lvl4: 6, guild_booster_lvl5: 9, guild_booster_lvl6: 12, guild_booster_lvl7: 15, guild_booster_lvl8: 18, guild_booster_lvl9: 24 };
    // Дата чуть раньше нужного срока, чтобы Discord точно показал этот уровень. Стабильна в течение суток.
    const monthsAgo = (m) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() - m); d.setDate(d.getDate() - 3); return d; };
    const uiLang = () => (String(document.documentElement.lang || navigator.language || 'en').toLowerCase().startsWith('ru') ? 'ru' : 'en');
    const fmtDate = (d) => { try { return d.toLocaleDateString(uiLang() === 'ru' ? 'ru-RU' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return d.toDateString(); } };
    const PREMIUM_LINK = 'https://discord.com/settings/premium';
    const REAL_BADGES = {
      staff: ['Сотрудник Discord', 'Discord Staff', 'https://discord.com/company'],
      partner: ['Владелец партнёрского сервера', 'Partnered Server Owner', 'https://discord.com/partners'],
      hypesquad: ['События HypeSquad', 'HypeSquad Events', 'https://discord.com/hypesquad'],
      bug_hunter_level_1: ['Охотник за багами Discord', 'Discord Bug Hunter', 'https://support.discord.com/hc/en-us/articles/360046057772-Discord-Bugs'],
      bug_hunter_level_2: ['Охотник за багами Discord', 'Discord Bug Hunter', 'https://support.discord.com/hc/en-us/articles/360046057772-Discord-Bugs'],
      certified_moderator: ['Выпускник программ модераторов', 'Moderator Programs Alumni', 'https://discord.com/safety'],
      early_supporter: ['Ранний сторонник', 'Early Supporter', PREMIUM_LINK],
      verified_developer: ['Верифицированный разработчик ботов, получивший статус одним из первых', 'Early Verified Bot Developer', ''],
      active_developer: ['Активный разработчик', 'Active Developer', 'https://support-dev.discord.com/hc/en-us/articles/10113997751447?ref=badge'],
      quest_completed: ['Выполнено задание', 'Completed a Quest', 'https://discord.com/discovery/quests'],
      hypesquad_house_1: ['HypeSquad Bravery', 'HypeSquad Bravery', 'https://discord.com/settings/hypesquad-online'],
      hypesquad_house_2: ['HypeSquad Brilliance', 'HypeSquad Brilliance', 'https://discord.com/settings/hypesquad-online'],
      hypesquad_house_3: ['HypeSquad Balance', 'HypeSquad Balance', 'https://discord.com/settings/hypesquad-online'],
    };
    function realBadge(b, uid) {
      const out = Object.assign({}, b);
      const ru = uiLang() === 'ru';
      const r = REAL_BADGES[b.id];
      if (r) { out.description = ru ? r[0] : r[1]; if (r[2]) out.link = r[2]; }
      if (b.id === 'premium' || TENURE_MONTHS[b.id]) {
        const since = monthsAgo(TENURE_MONTHS[b.id] || 1);
        out.description = (ru ? 'Подписчик с ' : 'Subscriber since ') + fmtDate(since);
        out.link = PREMIUM_LINK;
      }
      if (BOOST_MONTHS[b.id]) {
        out.description = (ru ? 'Бустит сервер с ' : 'Server boosting since ') + fmtDate(monthsAgo(BOOST_MONTHS[b.id]));
        out.link = PREMIUM_LINK;
      }
      if (b.id === 'legacy_username') {
        let name = '';
        try { const u = UserStore && UserStore.getUser(uid); name = u && u.username ? u.username : ''; } catch {}
        out.description = (ru ? 'Ранее известен как ' : 'Originally known as ') + (name || 'user') + '#' + String(uid || '0001').slice(-4);
      }
      return out;
    }
    function patchProfile(p, id) {
      if (!p || typeof p !== 'object') return p;
      const d = dataFor(id || p.userId);
      let s = ORIG.get(p);
      if (isEmpty(d) || !(d.fx || d.badges || d.bio || d.plate || d.banner || d.customBadge)) { if (s) { restore(p, s); ORIG.delete(p); } return p; }
      if (!s) { s = snapshot(p, P_FIELDS); ORIG.set(p, s); }
      if (s.ver === ver) return p;
      s.ver = ver;
      restore(p, s);
      if (d.bio) setProp(p, 'bio', d.bio);
      if (d.banner) setProp(p, 'banner', fakeHash(id || p.userId, 'b', d.banner));
      if (d.plate) {
        const base = s.vals.collectibles.v && typeof s.vals.collectibles.v === 'object' ? s.vals.collectibles.v : {};
        setProp(p, 'collectibles', Object.assign({}, base, { nameplate: { skuId: d.plate.skuId, asset: d.plate.asset, label: d.plate.label, palette: d.plate.palette, expiresAt: null } }));
      }
      if (d.fx) { setProp(p, 'profileEffectId', d.fx.id); setProp(p, 'profileEffect', { id: d.fx.id, skuId: d.fx.skuId || d.fx.id, expiresAt: null }); }
      if (d.badges) {
        // Значок, выбранный в моде, заменяет настоящий значок того же вида (например, Nitro на Nitro)
        const fams = new Set(d.badges.map((b) => badgeFamily(b.id)).filter(Boolean));
        const base = (Array.isArray(s.vals.badges.v) ? s.vals.badges.v : []).filter((b) => !(b && fams.has(badgeFamily(b.id))));
        const have = new Set(base.map((b) => b && b.icon));
        const mine = d.badges.filter((b) => !have.has(b.icon)).map((b) => realBadge(b, id || p.userId));
        setProp(p, 'badges', base.concat(mine));
        // Подсказка и анимация значка Nitro в Discord считаются по дате подписки — сдвигаем её под выбранный уровень
        const tenure = d.badges.map((b) => TENURE_MONTHS[b.id]).filter(Boolean);
        if (tenure.length) setProp(p, 'premiumSince', monthsAgo(Math.max(...tenure)));
        const boost = d.badges.map((b) => BOOST_MONTHS[b.id]).filter(Boolean);
        if (boost.length) setProp(p, 'premiumGuildSince', monthsAgo(Math.max(...boost)));
      }
      const uid = String(id || p.userId || '');
      if (d.customBadge && vipIds.has(uid) && !badgeBan.has(uid)) {
        const hsh = cbHash(uid, d.customBadge.url);
        badgeImg(hsh, d.customBadge.url);
        const cur = Array.isArray(p.badges) ? p.badges : [];
        setProp(p, 'badges', [{ id: 'crystal_custom', description: d.customBadge.label, icon: hsh }].concat(cur.filter((b) => !(b && b.id === 'crystal_custom'))));
      }
      return p;
    }
    const cbHash = (uid, url) => h8('1' + uid + url) + h8('2' + url + uid) + h8('3' + url) + h8('4' + uid);
    function badgeImg(hsh, url) {
      if (BADGE_IMG.has(hsh) || badgeLoading.has(hsh)) return;
      badgeLoading.add(hsh);
      mediaSrc(url).then((data) => { badgeLoading.delete(hsh); if (data) { BADGE_IMG.set(hsh, data); fixBadgeImgs(document.body); render(); } });
    }
    const badgeLoading = new Set();
    const cbDraft = { url: '', label: null };
    const FAMILIES = ['premium', 'guild_booster', 'game_variety', 'game_time', 'streaming', 'account_age', 'gifting', 'orb_void', 'orb_profile', 'hypesquad_house', 'bug_hunter'];
    function badgeFamily(id) { id = String(id || ''); return FAMILIES.find((f) => id === f || id.startsWith(f + '_') || id.startsWith(f)) || null; }

    // Discord перерисовывает часть интерфейса (например, панель аккаунта слева снизу) только когда получает НОВЫЙ объект
    // пользователя. Подмена меняет старый объект на месте, поэтому для изменённых пользователей отдаём копию,
    // которая обновляется только при изменении косметики — тогда панель перерисовывается с косметикой из меню.
    const CLONES = new WeakMap(), CLONE_SRC = new WeakMap();
    let cloneBroken = false;
    function fresh(u) {
      if (!u || typeof u !== 'object' || !ORIG.has(u)) return u;
      const c = CLONES.get(u);
      if (c && c.ver === ver) return c.obj;
      let obj;
      if (cloneBroken) return u;
      try {
        obj = Object.create(Object.getPrototypeOf(u), Object.getOwnPropertyDescriptors(u));
        // проверка: методы Discord должны работать и на копии (если нет — больше не копируем)
        if (typeof obj.getAvatarURL === 'function') obj.getAvatarURL(null, 80, false);
        if (typeof obj.toString === 'function') String(obj);
      } catch (e) { cloneBroken = true; log('копия пользователя не работает, панель слева может не обновляться', e); return u; }
      CLONES.set(u, { ver, obj }); CLONE_SRC.set(obj, u);
      return obj;
    }
    function wrap(obj, key, after) {
      const orig = obj && obj[key];
      if (typeof orig !== 'function' || orig.__crystal) return;
      const f = function (...a) { return after(orig.apply(this, a), a); };
      f.__crystal = true; f.__orig = orig;
      obj[key] = f;
    }
    const raw = (obj, key) => obj[key].__orig || obj[key];
    function refresh() {
      ver++;
      for (const st of [UserStore, ProfileStore, MessageStore]) { try { st && st.emitChange && st.emitChange(); } catch {} }
    }

    // Синхронизация с друзьями (запросы делает loader.js)
    const sync = { last: '', error: '', count: 0 };
    let lastSig = '';
    async function pull() {
      if (!server() || typeof CD.cosSync !== 'function') return;
      try {
        const r = await CD.cosSync('get', { server: server(), key: S.groupKey });
        if (!r || !r.ok) { sync.error = (r && r.error) || 'ошибка'; render(); return; }
        const prof = (r.data && r.data.profiles) || {};
        const vipList = Array.isArray(r.data && r.data.vip) ? r.data.vip.map(String).filter((x) => RE.id.test(x)) : [];
        const vipSig = vipList.slice().sort().join(',');
        if (vipSig !== [...vipIds].sort().join(',')) { vipIds = new Set(vipList); vipScan(true); }
        const vipNow = vipIds.has(meId);
        if (vipNow !== isVip) { isVip = vipNow; log('VIP', isVip); applyRpc(); }
        try { CD.vipChanged && CD.vipChanged(isVip); } catch {}
        badgeBan = new Set(Array.isArray(r.data && r.data.badgeBan) ? r.data.badgeBan.map(String).filter((x) => RE.id.test(x)) : []);
        const next = new Map();
        for (const id of Object.keys(prof).slice(0, 500)) if (RE.id.test(id) && id !== meId) { const c = clean(prof[id]); if (!isEmpty(c)) next.set(id, c); }
        const sig = JSON.stringify([...next]) + '|' + vipSig + '|' + [...badgeBan].sort().join(',');
        const changed = sig !== lastSig; lastSig = sig;
        others.clear(); for (const [k, v] of next) others.set(k, v);
        sync.error = ''; sync.count = others.size; sync.last = new Date().toLocaleTimeString();
        // Бесплатный сервер теряет данные, когда засыпает: если нашего профиля там нет, отправляем заново
        if (meId && !isEmpty(myPayload() || {}) && !prof[meId]) pushSoon();
        if (changed) refresh(); // без изменений Discord ничего не перерисовывает — экономия процессора
      } catch (e) { sync.error = String((e && e.message) || e); }
      render();
    }
    let pushTimer = 0;
    const pushSoon = () => { clearTimeout(pushTimer); pushTimer = setTimeout(push, 1500); };
    // Что уходит на сервер: косметика, а если она выключена — только отметка «значок VIP выключен»
    const myPayload = () => (S.enabled ? S.me : (S.me.vipHidden ? { vipHidden: true } : null));
    async function push() {
      if (!server() || !meId || typeof CD.cosSync !== 'function') return;
      try {
        const r = await CD.cosSync('put', { server: server(), key: S.groupKey, userId: meId, secret: S.secret, data: myPayload() });
        sync.error = r && r.ok ? '' : (r && r.error) || 'ошибка';
      } catch (e) { sync.error = String((e && e.message) || e); }
      render();
    }
    function setMe(patch) {
      const next = Object.assign({}, S.me, patch);
      for (const k of Object.keys(patch)) if (patch[k] == null) delete next[k];
      S.me = clean(next);
      persist(); refresh(); pushSoon(); render();
    }

    // Каталог магазина Discord
    const cat = { loaded: false, loading: false, error: '', decos: [], plates: [], fx: [] };
    async function loadCatalog() {
      if (cat.loading) return;
      cat.loading = true; cat.error = ''; render();
      const rest = findRest();
      let cats = null, effects = null;
      const fetchCats = findCatalogFetch();
      if (fetchCats) { try { await fetchCats({ includeBundles: true }); } catch (e) { log('загрузка каталога через Discord', e); } }
      if (rest) {
        const get = async (url) => { try { return (await rest.get({ url })).body; } catch (e) { try { return (await rest.get(url)).body; } catch (e2) { log('запрос', url, e2); return null; } } };
        cats = await get('/collectibles-categories');
        // старый адрес /user-profile-effects Discord больше не отдаёт: эффекты приходят вместе с каталогом магазина
      }
      if (!Array.isArray(cats) || !cats.length) {
        const st = findStore('CollectiblesCategoryStore');
        try { const c = st && st.categories; cats = c ? (typeof c.values === 'function' ? [...c.values()] : Object.values(c)) : null; } catch {}
      }
      const seen = new Set(), decos = [], plates = [], fx = new Map();
      for (const c of Array.isArray(cats) ? cats : []) {
        const cn = String(c.name || c.title || c.categoryName || 'Другое').slice(0, 80);
        const prods = c.products ? (Array.isArray(c.products) ? c.products : typeof c.products.values === 'function' ? [...c.products.values()] : Object.values(c.products)) : [];
        for (const p of prods) {
          for (const it of p.items || []) {
            const sku = String(it.sku_id || it.skuId || p.sku_id || p.skuId || '');
            const key = it.type + ':' + (it.asset || it.id || it.profileEffectId || sku); // у эффектов нет asset и id, поэтому ключ по skuId
            if (seen.has(key)) continue; seen.add(key);
            if (it.type === 0 && it.asset) decos.push({ asset: it.asset, skuId: sku, name: p.name || '', cat: cn });
            else if (it.type === 2 && it.asset) plates.push({ asset: it.asset, skuId: sku, label: it.label || p.name || '', palette: it.palette || '', name: p.name || '', cat: cn });
            else if (it.type === 1 && (it.id || it.profileEffectId || sku)) {
              // В новых версиях Discord у эффекта нет id: эффект определяется по skuId
              const fid = String(it.id || it.profileEffectId || sku);
              fx.set(fid, { id: fid, skuId: sku, name: it.title || p.name || '', thumb: it.thumbnailPreviewSrc || it.reducedMotionSrc || it.staticFrameSrc || '', cat: cn,
                still: it.reducedMotionSrc || it.staticFrameSrc || '', layers: Array.isArray(it.effects) ? it.effects.slice(0, 12) : [] });
            }
          }
        }
      }
      for (const e of (effects && (effects.profile_effect_configs || effects.profileEffectConfigs)) || []) {
        const id = String(e.id), old = fx.get(id) || {};
        fx.set(id, { id, skuId: String(e.sku_id || e.skuId || old.skuId || ''), name: e.title || old.name || '', thumb: e.thumbnailPreviewSrc || e.reducedMotionSrc || '', cat: old.cat || 'Эффекты профиля' });
      }
      cat.decos = decos.filter((x) => RE.asset.test(x.asset));
      cat.plates = plates.filter((x) => RE.asset.test(x.asset));
      cat.fx = [...fx.values()].filter((x) => RE.id.test(x.id));
      cat.loaded = true; cat.loading = false;
      log('каталог: функция Discord', !!fetchCats, 'запросы', !!rest, 'украшений', cat.decos.length, 'табличек', cat.plates.length, 'эффектов', cat.fx.length);
      if (!cat.decos.length && !cat.plates.length && !cat.fx.length) cat.error = 'Каталог не загрузился. Открой один раз Магазин в Discord и нажми «Обновить каталог».';
      render();
    }

    // Копирование значков и стиля ника с другого пользователя
    function copyFrom(id) {
      if (!RE.id.test(id)) return 'Нужен ID пользователя (правый клик по нику → «Копировать ID»).';
      if (!UserStore) return 'Discord ещё загружается.';
      const u = raw(UserStore, 'getUser').call(UserStore, id);
      if (!u) return 'Пользователь не загружен: открой его профиль или чат с ним.';
      const s = ORIG.get(u), val = (k) => (s ? s.vals[k].v : u[k]);
      const p = ProfileStore ? raw(ProfileStore, 'getUserProfile').call(ProfileStore, id) : null;
      const ps = p && ORIG.get(p), pval = (k) => (p ? (ps ? ps.vals[k].v : p[k]) : null);
      const deco = val('avatarDecorationData'), coll = val('collectibles'), np = coll && coll.nameplate;
      const got = {};
      if (deco && deco.asset) got.deco = { asset: deco.asset, skuId: String(deco.skuId || '') };
      if (np && np.asset) got.plate = { asset: np.asset, skuId: String(np.skuId || ''), label: np.label || '', palette: np.palette || '' };
      if (val('displayNameStyles')) got.nameStyle = val('displayNameStyles');
      if (pval('profileEffectId')) got.fx = { id: String(pval('profileEffectId')), skuId: '' };
      if (Array.isArray(pval('badges'))) got.badges = pval('badges');
      return got;
    }

    // Интерфейс: рисуется внутри вкладки «Косметика» меню CrystalDiscord
    const CSS = `
.rc-tabs{display:flex;gap:20px;border-bottom:1px solid #ffffff14;margin:4px 0 14px}
.rc-tab{padding:0 0 10px;cursor:pointer;color:#8c8ca3;font-weight:600}.rc-tab:hover{color:#d0d0dc}.rc-tab.on{color:#fff;box-shadow:inset 0 -2px #9b7bf0}
.rc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:10px;margin-top:6px}
.rc-card{background:#0e0c13;border:1px solid #ffffff12;border-radius:10px;padding:8px;cursor:pointer;text-align:center;transition:border-color .12s,transform .12s}
.rc-card:hover{border-color:#9b7bf077;transform:translateY(-1px)}.rc-card.on{border-color:#9b7bf0;box-shadow:0 0 0 1px #9b7bf055}
.rc-card img{width:100%;height:84px;object-fit:contain;display:block}
.rc-card span{display:block;margin-top:6px;font-size:12px;font-weight:600;color:#e6e6ee;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rc-plate img{height:44px;object-fit:cover;border-radius:6px;margin-top:20px;margin-bottom:20px}
.rc-none{height:84px;display:grid;place-items:center;color:#8c8ca3;font-size:20px}
.rc-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.rc-bar .ec-in{flex:1;min-width:180px}.rc-bar .ec-btn{margin:0}
.rc-ok{color:#3ddc97}.rc-bad{color:#cdbdff}
.rc-bgrid{grid-template-columns:repeat(auto-fill,minmax(104px,1fr))}
.rc-badge img{width:40px!important;height:40px!important;margin:6px auto 0;object-fit:contain}
.rc-badge span{white-space:normal!important;font-size:11px!important;line-height:1.3;height:2.6em;overflow:hidden}
.rc-group{display:flex;align-items:baseline;gap:8px;margin:18px 2px 2px;padding-bottom:6px;border-bottom:1px solid #ffffff12}
.rc-group b{font:700 14px system-ui;color:#fff}.rc-group span{font:600 12px system-ui;color:#8c8ca3}
.rc-sel{background:#0e0c13;color:#e8e8f0;border:1px solid #ffffff1a;border-radius:8px;padding:8px 10px;font:600 13px system-ui;max-width:240px;outline:none}
.rc-badges img{width:22px;height:22px;margin-right:4px;vertical-align:middle}
.rc-cur{display:flex;gap:10px;flex-wrap:wrap;margin:4px 0 12px}
.rc-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:99px;background:#15121c;border:1px solid #ffffff14;font:600 12px system-ui;color:#c9c9d6}
.rc-chip.on{border-color:#9b7bf077;color:#fff}
`;
    if (CD.addStyle) CD.addStyle('real-cosmetics', CSS);

    function el(tag, props, ...kids) {
      const e = document.createElement(tag);
      for (const [k, v] of Object.entries(props || {})) {
        if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
      }
      for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c);
      return e;
    }
    const toggle = (on, fn) => el('div', { class: 'ec-toggle' + (on ? ' on' : ''), role: 'switch', onclick: fn });
    const row = (title, desc, control) => el('div', { class: 'ec-row' }, el('div', { class: 'ec-row-t' }, el('b', {}, title), desc ? el('span', {}, desc) : null), control);
    const btn = (text, fn, ghost) => el('button', { class: 'ec-btn' + (ghost ? ' ghost' : ''), onclick: fn }, text);
    const decoUrl = (a) => CDN + '/avatar-decoration-presets/' + a + '.png?size=96&passthrough=true';
    const plateUrl = (a) => CDN + '/assets/collectibles/' + a + 'static.png';
    const badgeUrl = (i) => CDN + '/badge-icons/' + i + '.png';

    // Официальные значки Discord (картинки проверены на cdn.discordapp.com/badge-icons)
    const BADGES = [
      ['Discord', [
        ['staff', 'Сотрудник Discord', '5e74e9b61934fc1f67c65515d1f7e60d'],
        ['partner', 'Владелец сервера-партнёра', '3f9748e53446a137a052f3454e2de41e'],
        ['hypesquad', 'События HypeSquad', 'bf01d1073931f921909045f3a39fd264'],
        ['bug_hunter_level_1', 'Охотник за багами Discord', '2717692c7dca7289b35297368a940dd0'],
        ['bug_hunter_level_2', 'Охотник за багами Discord (золотой)', '848f79194d4be5ff5f81505cbd0ce1e6'],
        ['certified_moderator', 'Выпускник программ модераторов', 'fee1624003e2fee35cb398e125dc479b'],
        ['early_supporter', 'Ранний сторонник', '7060786766c9c840eb3019e725d2b358'],
        ['verified_developer', 'Ранний верифицированный разработчик ботов', '6df5892e0f35b051f8b61eace34f4967'],
        ['active_developer', 'Активный разработчик', '6bdc42827a38498929a4920da12695d9'],
        ['legacy_username', 'Ранее известен как…', '6de6d34650760ba5551a79732e98ed60'],
        ['quest_completed', 'Выполнил задание', '7d9ae358c8c5e118768335dbe68b4fb8'],
        ['orb_profile_badge', 'Сферы', '83d8a1eb09a8d64e59233eec5d4d5c2d'],
        ['bot_commands', 'Поддерживает команды', '6f9e37f9029ff57aef81db857890005e'],
        ['automod', 'Использует AutoMod', 'f2459b691ac7453ed6039bbcfaccbfcd'],
      ]],
      ['HypeSquad', [
        ['hypesquad_house_1', 'HypeSquad Bravery', '8a88d63823d8a71cd5e390baa45efa02'],
        ['hypesquad_house_2', 'HypeSquad Brilliance', '011940fd013da3f7fb926e4a1cd2e618'],
        ['hypesquad_house_3', 'HypeSquad Balance', '3aa41de486fa12454c3761e8e223442e'],
      ]],
      ['Nitro', [
        ['premium', 'Подписчик Nitro', '2ba85e8026a8614b640c2837bcdfe21b'],
        ['premium_tenure_1_month_v2', 'Nitro: бронза', '4f33c4a9c64ce221936bd256c356f91f'],
        ['premium_tenure_3_month_v2', 'Nitro: серебро', '4514fab914bdbfb4ad2fa23df76121a6'],
        ['premium_tenure_6_month_v2', 'Nitro: золото', '2895086c18d5531d499862e41d1155a6'],
        ['premium_tenure_12_month_v2', 'Nitro: платина', '0334688279c8359120922938dcb1d6f8'],
        ['premium_tenure_24_month_v2', 'Nitro: бриллиант', '0d61871f72bb9a33a7ae568c1fb4f20a'],
        ['premium_tenure_36_month_v2', 'Nitro: изумруд', '11e2d339068b55d3a506cff34d3780f3'],
        ['premium_tenure_60_month_v2', 'Nitro: рубин', 'cd5e2cfd9d7f27a8cdcd3e8a8d5dc9f4'],
        ['premium_tenure_72_month_v2', 'Nitro: опал', '5b154df19c53dce2af92c9b61e6be5e2'],
      ]],
      ["Разные игры", [
        ["game_variety_sampler", "Разные игры: Пробующий", "cbd75cae9bca1c49b35eb0d9c189af4c", "https://cdn.discordapp.com/assets/content/ed18d5976c01a4ea19f5a13af08f0547582405cbe48b098b0822e352b8e0a822.svg", "https://cdn.discordapp.com/assets/content/cbd75cae9bca1c49b35eb0d9c189af4c8604b4f69a1de17ae550db9f03cbd371.png"],
        ["game_variety_dabbler", "Разные игры: Интересующийся", "c9fe2cefaf224c0fb73a5fe114769879", "https://cdn.discordapp.com/assets/content/e450d5279537db06ee47a104af520b884adaa7ffc3ef2627157526bf1c58e840.svg", "https://cdn.discordapp.com/assets/content/c9fe2cefaf224c0fb73a5fe11476987930809fa307069deb8bbb2f0b99bac545.png"],
        ["game_variety_enthusiast", "Разные игры: Энтузиаст", "e016406cec55df228f6e4e7ee9ec5ac1", "https://cdn.discordapp.com/assets/content/158a9d91b8ca9e96d4afeee38cd640fc51483a8196edb9af0c26e44727acafae.svg", "https://cdn.discordapp.com/assets/content/e016406cec55df228f6e4e7ee9ec5ac10cf0ccd5037c5926da5c26c44e32d374.png"],
        ["game_variety_ranger", "Разные игры: Рейнджер", "7265bc6f9ff0a47962dafe01b6f9c8f7", "https://cdn.discordapp.com/assets/content/9e491942070007f64011ae4fc478926b96433698c07621fc43bafdd5efe83912.svg", "https://cdn.discordapp.com/assets/content/7265bc6f9ff0a47962dafe01b6f9c8f75927392aaf48d48c3619d123d2b584f5.png"],
        ["game_variety_explorer", "Разные игры: Исследователь", "ffd4938d41c57d27fec0f253a54756c4", "https://cdn.discordapp.com/assets/content/e25fc55814262150e154ddb1a2b55fc5ed8ed5ba2ff1a22a33d4a41e651e370a.svg", "https://cdn.discordapp.com/assets/content/ffd4938d41c57d27fec0f253a54756c40add56f761c5b1471b531d838e8669db.png"],
        ["game_variety_adventurer", "Разные игры: Искатель приключений", "dcfdce8dfc254b6e8fa9cfba5dcd918f", "https://cdn.discordapp.com/assets/content/542d5277e0001ea738d5eb57b247dcab9ce6e0c29493d5892203f6258fde55b9.svg", "https://cdn.discordapp.com/assets/content/dcfdce8dfc254b6e8fa9cfba5dcd918f027e27554c3aa2403fe01eb319cf2194.png"],
        ["game_variety_voyager", "Разные игры: Открыватель", "183d6521c3696b0b42f73dd9c3193074", "https://cdn.discordapp.com/assets/content/082e693cb9ce98b81af618978d449409efc6522b061bc0eac6e88a949fd888c6.svg", "https://cdn.discordapp.com/assets/content/183d6521c3696b0b42f73dd9c319307490982a5dffdc34a923b760d82b20916a.png"],
        ["game_variety_maverick", "Разные игры: Свободный дух", "84d4695cdcbb350ad5385c06e87caf06", "https://cdn.discordapp.com/assets/content/6fc242e9e8259c471a5e4599cd09af5476e622a572ff235883173913bf506103.svg", "https://cdn.discordapp.com/assets/content/84d4695cdcbb350ad5385c06e87caf06835872135625a8bff6bac300af858412.png"],
        ["game_variety_polymath", "Разные игры: Многосторонняя личность", "1d8d9e3254727d1a1c01b194f2d01ade", "https://cdn.discordapp.com/assets/content/be9a4d119b8e0d7fc1df7e5a12081332637cb9c978a90377cb9c930500b2fbe6.svg", "https://cdn.discordapp.com/assets/content/1d8d9e3254727d1a1c01b194f2d01ade4525dc8b85c39b877af09768eaf031be.png"],
        ["game_variety_universalist", "Разные игры: Универсал", "4731855cd51c1d45fd14dc088b80815e", "https://cdn.discordapp.com/assets/content/fcc34d343451505c642f3397cec2669a2de3a4a410fb968f794b3a1a0dcd1728.svg", "https://cdn.discordapp.com/assets/content/4731855cd51c1d45fd14dc088b80815ea0562a353b48db369092019fbcb44ec7.png"]
      ]],
      ["Возраст учётной записи", [
        ["account_age_one_year", "Возраст учётной записи: Зёрнышко", "8da9339b9d405f0194947e607c839b1b", "https://cdn.discordapp.com/assets/content/465f6cc202c60d0e250f986fa035ed461e275adddbf875106089527a2c16ef2c.svg", "https://cdn.discordapp.com/assets/content/8da9339b9d405f0194947e607c839b1bd43436211e5bf07fe7f4ce005578e9e4.png"],
        ["account_age_two_years", "Возраст учётной записи: Росток", "f12847ebadd9022c3d67e5b31b5f3608", "https://cdn.discordapp.com/assets/content/2f2f1d83c3abedbbd2346212343e3f45bd215ddd3d97fdf2272f3c3b4ea52dae.svg", "https://cdn.discordapp.com/assets/content/f12847ebadd9022c3d67e5b31b5f3608e1ff48a222528fb6059e0fd310fc71b7.png"],
        ["account_age_three_years", "Возраст учётной записи: Молодое дерево", "dccc28b53d39406e65e76541d6b940b2", "https://cdn.discordapp.com/assets/content/b9f15d9592f7a4fab4f7295e59bbc9cf45cc4787505eafc17e1586e499d4b64a.svg", "https://cdn.discordapp.com/assets/content/dccc28b53d39406e65e76541d6b940b23a9d31ef418100d77d6eb30c4adb9098.png"],
        ["account_age_four_years", "Возраст учётной записи: Бутон", "7c0a10981060861722c0216fd6c01a9f", "https://cdn.discordapp.com/assets/content/5a8088ae64ce072f086049e862b9c6fb94a34be8c1de85870cebd4a7db0596ff.svg", "https://cdn.discordapp.com/assets/content/7c0a10981060861722c0216fd6c01a9fd8b10accbd3d6a04dcde275896e82e8b.png"],
        ["account_age_five_years", "Возраст учётной записи: Цветок", "52c374af536a4621a65503b4350f7459", "https://cdn.discordapp.com/assets/content/6b236652251f52ab8d0183934bbcd2f3246ac531cecb8d86569d24cbdc8eb1f4.svg", "https://cdn.discordapp.com/assets/content/52c374af536a4621a65503b4350f7459e3d00f3ed4e3b941c3902c0d9af45f4a.png"],
        ["account_age_six_years", "Возраст учётной записи: Секвойя", "4a3f89677b6a5dbcface45d639af5621", "https://cdn.discordapp.com/assets/content/018ba2a1ebd7321265af6496af5f131d59002c4f90eadcf93d0da023dea486fa.svg", "https://cdn.discordapp.com/assets/content/4a3f89677b6a5dbcface45d639af5621a9e44a5258b961acc90701b97bb00cba.png"],
        ["account_age_seven_years", "Возраст учётной записи: Гигантская секвойя", "7c5a1b1ce27181145c7e37bf6ad32335", "https://cdn.discordapp.com/assets/content/2a598969188c36a8292855ca82a6acd953b7adab398721a65bfd360f55eed26a.svg", "https://cdn.discordapp.com/assets/content/7c5a1b1ce27181145c7e37bf6ad323353c14e8db201cfa3cb336292ad9a5d03d.png"],
        ["account_age_eight_years", "Возраст учётной записи: Сосна остистая", "53b3a2b4307df9dfc05a4c9da977baa4", "https://cdn.discordapp.com/assets/content/5dc6789b3102d1d63b3a4e257bc0067555702116f392d54cd3f83c0c137e6e11.svg", "https://cdn.discordapp.com/assets/content/53b3a2b4307df9dfc05a4c9da977baa4a6fd822f5a3d24843f949d1c93398322.png"],
        ["account_age_nine_years", "Возраст учётной записи: Строматолит", "d30993594816cc6035041941291dc7a5", "https://cdn.discordapp.com/assets/content/3251cbd59d4b048fc5ea83890cfb78fe2e092865ebbf8eff61dcd861af4b5fc7.svg", "https://cdn.discordapp.com/assets/content/d30993594816cc6035041941291dc7a5862e55676ce85eef91f89fd0c59f2931.png"],
        ["account_age_ten_years", "Возраст учётной записи: Ископаемое", "1930d04a8a1d0aba6f97b19b7e7b8715", "https://cdn.discordapp.com/assets/content/895ded0aa669176a4c45b41f18f992ea1a762a57d99edab380377162d54851e5.svg", "https://cdn.discordapp.com/assets/content/1930d04a8a1d0aba6f97b19b7e7b87158ab154ebffd5468d6ada66671285968b.png"]
      ]],
      ["Стриминг", [
        ["streaming_newcomer", "Стриминг: Начинающий", "571a6f607289dfc034d5735ea020bb53", "https://cdn.discordapp.com/assets/content/c56b451e3bf04181182c2529e9bd3659e569ea80f582858090007f0752401b38.svg", "https://cdn.discordapp.com/assets/content/571a6f607289dfc034d5735ea020bb53f29e9d53dcc54ee852f9f070538ff73a.png"],
        ["streaming_fledgling", "Стриминг: Любитель", "3e1ec0a72ca812e53ecd53d55c18c2d9", "https://cdn.discordapp.com/assets/content/2e25ba794f6f371ea0f52eb2d3c8fb2b04094a56f388515e13a9bd6d7949a018.svg", "https://cdn.discordapp.com/assets/content/3e1ec0a72ca812e53ecd53d55c18c2d9765cc89eee08b1e74f7e0bdbfe2e96a2.png"],
        ["streaming_breakout", "Стриминг: Активный", "443707ffced738635bb0ee5c054544c6", "https://cdn.discordapp.com/assets/content/4e847b4dca20fbf1c56d3a47cac3c9204f02113c9d5a270ebebdf12909c75848.svg", "https://cdn.discordapp.com/assets/content/443707ffced738635bb0ee5c054544c67ec9dfab63b03e661bc1295d5399cac7.png"],
        ["streaming_standout", "Стриминг: Инфлюэнсер", "522de4edcb75e0544633b9ccb55c58d6", "https://cdn.discordapp.com/assets/content/27d0e6939f13dcf113243fc9eac642b15e9764ad891e06c5ed78d45a17678582.svg", "https://cdn.discordapp.com/assets/content/522de4edcb75e0544633b9ccb55c58d672c4a2fa70a81231bd42bb56cd6555bd.png"],
        ["streaming_trendsetter", "Стриминг: Трендсеттер", "9482ad3a1104986a4cce2979291c733e", "https://cdn.discordapp.com/assets/content/af681483be2035f14b0f2bfe2e25a8944c97149172938888ca1008edbe037aad.svg", "https://cdn.discordapp.com/assets/content/9482ad3a1104986a4cce2979291c733eca0707f6218ddfb6ff36e32e3fd709e9.png"],
        ["streaming_headliner", "Стриминг: Кумир", "2cf2a4ab39800a963efdb900b823dc8c", "https://cdn.discordapp.com/assets/content/e69a0c86a476c9782ea1d3e7b5ba308eec3d9d6a3eae6ab8af3180f67d16b468.svg", "https://cdn.discordapp.com/assets/content/2cf2a4ab39800a963efdb900b823dc8ccb23464434f3e11d329851ae566cac22.png"],
        ["streaming_star", "Стриминг: Звезда", "20e0b4ff7fc63681efe95082a69f9bfe", "https://cdn.discordapp.com/assets/content/06b6206db966635cf626651bdb94eacce5a23ab05dc7f600f7d31aa482b2058c.svg", "https://cdn.discordapp.com/assets/content/20e0b4ff7fc63681efe95082a69f9bfe7259f1485fa6fa6cebaf709336f42b90.png"],
        ["streaming_sensation", "Стриминг: Сенсация", "7ceb7fc55dba1fd4c4c5a9acd8345e3b", "https://cdn.discordapp.com/assets/content/1a3b9120ecd64c342083c37980b225d29ebf4544da6ab546c9268f87904c9dfe.svg", "https://cdn.discordapp.com/assets/content/7ceb7fc55dba1fd4c4c5a9acd8345e3b74bca789bf8503445f3bf89109ae47a4.png"],
        ["streaming_visionary", "Стриминг: Визионер", "5fbabf24366e08c5f7a56219d7d39f29", "https://cdn.discordapp.com/assets/content/85f714b90ed3ceb1e00e1f2069bf3ebd564962fa940c92540061537a045e54ab.svg", "https://cdn.discordapp.com/assets/content/5fbabf24366e08c5f7a56219d7d39f29c41034b5bd091573600f07a904af0035.png"],
        ["streaming_phenomenon", "Стриминг: Феномен", "dd20ac476f0bb7ea9a553abc699c0d6b", "https://cdn.discordapp.com/assets/content/61331d04b7a9542b38bfa59583360c0b9b93c6496a04f99c0ab37fa1d83ec58a.svg", "https://cdn.discordapp.com/assets/content/dd20ac476f0bb7ea9a553abc699c0d6b9854a3f802187e3bf9bf2e45c37a766a.png"]
      ]],
      ["Время игры", [
        ["game_time_casual", "Время игры: Любитель", "c2844b37da74241525c1001c2ae5dd27", "https://cdn.discordapp.com/assets/content/b75fcc4dd1c65dfd4169a203e21023453fd6fe853c9b5c1fd839781fda98e80d.svg", "https://cdn.discordapp.com/assets/content/c2844b37da74241525c1001c2ae5dd2719beb0095af8f88dcb35a37ceb0e1892.png"],
        ["game_time_recreational", "Время игры: Энтузиаст", "157b789531c602542070e680c410d742", "https://cdn.discordapp.com/assets/content/68b84fae379e1370b3216b3fe1243b6d7c9d9ae631c5f7416d35d20d3ea0fa04.svg", "https://cdn.discordapp.com/assets/content/157b789531c602542070e680c410d74275e796b6c45cd717292f6d2a59593972.png"],
        ["game_time_dedicated", "Время игры: Увлечённый игрок", "d6ab0696aae97fca8e6b2b88d4117f09", "https://cdn.discordapp.com/assets/content/e0c82f41bcad94a2a52713800fbef7687d0d2c6a6066b09d5e5876156d086e1a.svg", "https://cdn.discordapp.com/assets/content/d6ab0696aae97fca8e6b2b88d4117f09f9ea895d4f0cebee770564369ff06873.png"],
        ["game_time_committed", "Время игры: Целеустремлённый игрок", "cc1edd8d955872cd9fbd9bafec80c973", "https://cdn.discordapp.com/assets/content/8e0ecf91470745aef93dc5b7bdce31b4e43c44632141a3d71da93bd89ca4db2d.svg", "https://cdn.discordapp.com/assets/content/cc1edd8d955872cd9fbd9bafec80c973287817560d0895587686e3e1671a698e.png"],
        ["game_time_serious", "Время игры: Серьёзный игрок", "4039caeef586467d50939f3154f87828", "https://cdn.discordapp.com/assets/content/ba26e83fa68189b41837184e38706f41c288dd29ffba266035d1a5ad9adbae22.svg", "https://cdn.discordapp.com/assets/content/4039caeef586467d50939f3154f87828645d6f1bd699b8f0c1da686b02cefe68.png"],
        ["game_time_devoted", "Время игры: Преданный игрок", "3d39b6cef7f00fe9e2d51f229034650b", "https://cdn.discordapp.com/assets/content/851b194288f1913ece6c8d99976519e48210580d6f42d994f21e37801611ad54.svg", "https://cdn.discordapp.com/assets/content/3d39b6cef7f00fe9e2d51f229034650b900481823af05d09e6537e912de30301.png"],
        ["game_time_seasoned", "Время игры: Опытный игрок", "46512ce94203c84d7919904acfbd07fc", "https://cdn.discordapp.com/assets/content/8b10f5c0c30abbd521be5afc2e0dd4ec6da18bfbc689f06d93a51d06577cd84a.svg", "https://cdn.discordapp.com/assets/content/46512ce94203c84d7919904acfbd07fc5a8316010a610b8fd6a1cc937e5ac75e.png"],
        ["game_time_ironclad", "Время игры: Страстный игрок", "9bff716e6bae2ef42dc959bac05a0dfc", "https://cdn.discordapp.com/assets/content/d705628490898f2cc22d669cf8b415bc03fed1ddaf98a2a8cbd97442a509293c.svg", "https://cdn.discordapp.com/assets/content/9bff716e6bae2ef42dc959bac05a0dfc480bf89484c111ed7fb4aa0332cb22d8.png"],
        ["game_time_unshakeable", "Время игры: Неостановимый игрок", "1f51d59934543176d8b585c4e5a62d77", "https://cdn.discordapp.com/assets/content/2bddcbc9f9959dab805eb7196c8112ce9dc68b09766c8193ab499b1870e44ac7.svg", "https://cdn.discordapp.com/assets/content/1f51d59934543176d8b585c4e5a62d77ca3677c6e26ae4da74b1b639f9091b5e.png"],
        ["game_time_eternal", "Время игры: Вечный игрок", "8a62ba720addf7584d3e7f82170104e6", "https://cdn.discordapp.com/assets/content/457ce4e657f0ced23197891cc3d75b7de29cafa065cdb8cbb81060ac0e63b07f.svg", "https://cdn.discordapp.com/assets/content/8a62ba720addf7584d3e7f82170104e6a2b35aea4aba5ffc7260cfd706f40c37.png"]
      ]],
      ["Бездна", [
        ["orb_void_1564699957682765824", "Бездна: Затмение", "c02b0163e8dc7c752b3f75d998af7098", "https://cdn.discordapp.com/assets/content/245254324ed396cba104b95281717ff3bcdb1da8a1f2f0c60f52a20ad9a7fa2f.svg", "https://cdn.discordapp.com/assets/content/c02b0163e8dc7c752b3f75d998af7098f172bd39d58c88776eac98007f2000e4.png"],
        ["orb_void_1564699957682765825", "Бездна: Метеорит", "046bd96084b2afee4e1e735fb56eab39", "https://cdn.discordapp.com/assets/content/9799b0a6cab8087d6fc324e6c1a5a5b76554abbeb9a2e5a7a695d2e56a7f5046.svg", "https://cdn.discordapp.com/assets/content/046bd96084b2afee4e1e735fb56eab39f609e292356d9f3f8d771744ed498816.png"],
        ["orb_void_1564699957682765826", "Бездна: Комета", "3b049ffebe197e1ad6964812922bb9fb", "https://cdn.discordapp.com/assets/content/e561cba47eeeae23469bc98813068d84a655188de455287b5f903bef075303c8.svg", "https://cdn.discordapp.com/assets/content/3b049ffebe197e1ad6964812922bb9fb814409c29095045e876acf4e07d34ff8.png"],
        ["orb_void_1564699957682765827", "Бездна: Космическое сияние", "ce62002ac0475430ca931747644c1b16", "https://cdn.discordapp.com/assets/content/c391143eb1a59bf70f0ecb84aef3c14f1f33453ecf48ea32d4017162ba90d457.svg", "https://cdn.discordapp.com/assets/content/ce62002ac0475430ca931747644c1b16c00c36527f6541287d1c7e124ad933e8.png"],
        ["orb_void_1564699957682765828", "Бездна: Протозвезда", "358a9cecb89eb975fd077f0dd7836b32", "https://cdn.discordapp.com/assets/content/931ecbd50f06c41df5e34873c223e05cd9663a9520081905a51c3cd3ca3c970b.svg", "https://cdn.discordapp.com/assets/content/358a9cecb89eb975fd077f0dd7836b32629ae9e87693c15f633aa52e1cc987a2.png"],
        ["orb_void_1564699957682765829", "Бездна: Сверхгигант", "bc51ec16c329c6201ada2255090f47e9", "https://cdn.discordapp.com/assets/content/113d215a211f126aa0438e82a2f63337d41bcabf39d2f779ae64f4fe234e3d2a.svg", "https://cdn.discordapp.com/assets/content/bc51ec16c329c6201ada2255090f47e982bf4a9176690ea4ef870a141f59badc.png"],
        ["orb_void_1564699957682765830", "Бездна: Туманность", "63aa67cb0dbdec72755b7473d3b6b8ab", "https://cdn.discordapp.com/assets/content/7740cdb7e58cf441911630d0e4c3988e0d85b52a7a8d7e2f4f178ca6e3f5a340.svg", "https://cdn.discordapp.com/assets/content/63aa67cb0dbdec72755b7473d3b6b8ab8b5b330182365d8dc6968aa107e61782.png"],
        ["orb_void_1564699957682765831", "Бездна: Магнитар", "7a002e639f51ac5ec123ae08ae1b96fe", "https://cdn.discordapp.com/assets/content/d84a2cdc598b3172bf9bc18d16a566bc3cd7b3d0b5b7dcf981ffaf63e0e08870.svg", "https://cdn.discordapp.com/assets/content/7a002e639f51ac5ec123ae08ae1b96fe5af00021447c206f8a23cea24784d4f6.png"],
        ["orb_void_1564699957682765832", "Бездна: Сверхновая", "06e53bb6f903b2d29b67a0be1787cf02", "https://cdn.discordapp.com/assets/content/6cccf2813576e5fd4be7e11bfd388377aac44b6925cb1237c7c546f91782eb83.svg", "https://cdn.discordapp.com/assets/content/06e53bb6f903b2d29b67a0be1787cf025068a693b0283f065576bb5fa660f40a.png"],
        ["orb_void_1564699957682765833", "Бездна: Квазар", "c37d60e27c9b11153634f17d39ab4ea5", "https://cdn.discordapp.com/assets/content/9da857d5fcba3c98fc10ac51f5be43bb6f8a33e6738d3739568c4e1f15498a6d.svg", "https://cdn.discordapp.com/assets/content/c37d60e27c9b11153634f17d39ab4ea50fcdf5beeab85b3516bfe92c119f02e6.png"]
      ]],
      ["Подарки", [
        ["gifting_1495878284498440192", "Подарки: Филантроп", "5a2c578f82445956549c6454a2d65f8b", "https://cdn.discordapp.com/assets/content/5a2c578f82445956549c6454a2d65f8ba35b53f59120a4aa55855098ce5a653d.png", "https://cdn.discordapp.com/assets/content/5a2c578f82445956549c6454a2d65f8ba35b53f59120a4aa55855098ce5a653d.png"],
        ["gifting_1495878348587536515", "Подарки: Чемпион", "ac865fd339fbaa75d77278cd695936f1", "https://cdn.discordapp.com/assets/content/ac865fd339fbaa75d77278cd695936f168cd9b88dbbd72fdaeb76174bc0039d3.png", "https://cdn.discordapp.com/assets/content/ac865fd339fbaa75d77278cd695936f168cd9b88dbbd72fdaeb76174bc0039d3.png"],
        ["gifting_1495878394632474785", "Подарки: Звезда", "35885be90179a2b4cc4e29aaf1285fe5", "https://cdn.discordapp.com/assets/content/35885be90179a2b4cc4e29aaf1285fe561c837f037aa805df40e921fd8db4867.png", "https://cdn.discordapp.com/assets/content/35885be90179a2b4cc4e29aaf1285fe561c837f037aa805df40e921fd8db4867.png"],
        ["gifting_1495878436579840091", "Подарки: Икона", "70b46c1ea400bc57e2d5ac937c70b7ef", "https://cdn.discordapp.com/assets/content/70b46c1ea400bc57e2d5ac937c70b7ef25599feb1c62d7817c257f19051f1460.png", "https://cdn.discordapp.com/assets/content/70b46c1ea400bc57e2d5ac937c70b7ef25599feb1c62d7817c257f19051f1460.png"],
        ["gifting_1506325197932990504", "Подарки: Герой", "779d517e251fd2f6c4d64b4bf5839ea2", "https://cdn.discordapp.com/assets/content/779d517e251fd2f6c4d64b4bf5839ea20cc5e061a2f971c7811ab2486ccf4553.png", "https://cdn.discordapp.com/assets/content/779d517e251fd2f6c4d64b4bf5839ea20cc5e061a2f971c7811ab2486ccf4553.png"],
        ["gifting_1506325268141314208", "Подарки: Легенда", "eb5ce89c01c7884a614b5be0ebadb0d8", "https://cdn.discordapp.com/assets/content/eb5ce89c01c7884a614b5be0ebadb0d86215b61b55c04a01d27cffb131b4a070.png", "https://cdn.discordapp.com/assets/content/eb5ce89c01c7884a614b5be0ebadb0d86215b61b55c04a01d27cffb131b4a070.png"]
      ]],
      ['Другие новые', [
        ["orb_profile_badge", "Orbs ур. «Ученик»", "d899474b7635326e96b66f7c923558af", "https://cdn.discordapp.com/assets/content/d899474b7635326e96b66f7c923558af6e21e41c13e18e6c1d402efb434a4098.png", "https://cdn.discordapp.com/assets/content/d899474b7635326e96b66f7c923558af6e21e41c13e18e6c1d402efb434a4098.png"],
        ["april_fools_2026", "Last Meadow", "ca105ad9cfc8580c765101d17bbb2323", "https://cdn.discordapp.com/assets/content/8027918b79231a73168d3763fe73bf585e38fcba2b0167c1695194719768e7c3.svg", ""],
      ]],
      ['Буст сервера', [
        ['guild_booster_lvl1', 'Буст сервера: 1 месяц', '51040c70d4f20a921ad6674ff86fc95c'],
        ['guild_booster_lvl2', 'Буст сервера: 2 месяца', '0e4080d1d333bc7ad29ef6528b6f2fb7'],
        ['guild_booster_lvl3', 'Буст сервера: 3 месяца', '72bed924410c304dbe3d00a6e593ff59'],
        ['guild_booster_lvl4', 'Буст сервера: 6 месяцев', 'df199d2050d3ed4ebf84d64ae83989f8'],
        ['guild_booster_lvl5', 'Буст сервера: 9 месяцев', '996b3e870e8a22ce519b3a50e6bdd52f'],
        ['guild_booster_lvl6', 'Буст сервера: 12 месяцев', '991c9f39ee33d7537d9f408c3e53141e'],
        ['guild_booster_lvl7', 'Буст сервера: 15 месяцев', 'cb3ae83c15e970e8f3d410bc62cb8b99'],
        ['guild_booster_lvl8', 'Буст сервера: 18 месяцев', '7142225d31238f6387d9f09efaa02759'],
        ['guild_booster_lvl9', 'Буст сервера: 24 месяца', 'ec92202290b48d0879b7413d2dde3bab'],
      ]],
    ];
    // Картинки новых значков: Discord рисует значок по адресу /badge-icons/<icon>.png,
    // а у уровней новых значков картинки лежат в /assets/content/. Подменяем адрес картинки на лету.
    const BADGE_IMG = new Map();
    for (const [, list] of BADGES) for (const [, , icon, svg, png] of list) if (png || svg) BADGE_IMG.set(icon, png || svg);
    const BADGE_RE = /\/badge-icons\/([0-9a-f]{32})\.png/;
    function fixBadgeImg(img) {
      try {
        const m = BADGE_RE.exec(img.getAttribute('src') || '');
        if (m && BADGE_IMG.has(m[1])) { img.src = BADGE_IMG.get(m[1]); img.removeAttribute('srcset'); }
      } catch {}
    }
    function fixBadgeImgs(root) {
      if (!root || !root.querySelectorAll) return;
      if (root.tagName === 'IMG') fixBadgeImg(root);
      root.querySelectorAll('img[src*="/badge-icons/"]').forEach(fixBadgeImg);
    }
    // Свои аватары и баннеры: картинка приходит от loader.js (Discord не даёт странице грузить чужие сайты) и кешируется
    const mediaData = new Map(); // ссылка → Promise<data: URI>
    function mediaSrc(url) {
      if (!mediaData.has(url)) {
        mediaData.set(url, Promise.resolve(CD.mediaGet ? CD.mediaGet(url) : null).then((r) => (r && r.ok && /^data:image\/(gif|png|jpeg|webp);base64,/.test(r.data) ? r.data : '')).catch(() => ''));
      }
      return mediaData.get(url);
    }
    const MEDIA_HASH_RE = /\/(avatars|banners)\/(\d{5,22})\/(a_crystal[ab][0-9a-f]{8})\b/;
    function fixMedia(node) {
      try {
        if (node.tagName === 'IMG') {
          const m = MEDIA_HASH_RE.exec(node.getAttribute('src') || '');
          const url = m && MEDIA_KEYS.get(m[2] + ':' + m[3]);
          if (url) { node.removeAttribute('srcset'); mediaSrc(url).then((d) => { if (d && MEDIA_HASH_RE.test(node.getAttribute('src') || '')) node.src = d; }); }
          return;
        }
        const st = node.getAttribute && node.getAttribute('style');
        if (!st || st.indexOf('a_crystal') < 0) return;
        const m = MEDIA_HASH_RE.exec(st);
        const url = m && MEDIA_KEYS.get(m[2] + ':' + m[3]);
        if (url) mediaSrc(url).then((d) => { if (d && node.style.backgroundImage.indexOf('a_crystal') >= 0) node.style.backgroundImage = 'url("' + d + '")'; });
      } catch {}
    }
    function fixMediaIn(root) {
      if (!root || !root.querySelectorAll) return;
      if (root.nodeType === 1) fixMedia(root);
      root.querySelectorAll('img[src*="a_crystal"],[style*="a_crystal"]').forEach(fixMedia);
    }
    // Наблюдатель лёгкий: следим только за src картинок и новыми элементами. За style (баннеры) следим отдельно и
    // только когда у кого-то есть свой баннер — Discord меняет style очень часто, и лишняя слежка тратит процессор.
    try {
      new MutationObserver((muts) => {
        for (const m of muts) {
          if (m.type === 'attributes') {
            fixBadgeImg(m.target);
            if (MEDIA_KEYS.size && (m.target.getAttribute('src') || '').indexOf('a_crystal') >= 0) fixMedia(m.target);
          } else m.addedNodes.forEach((n) => { fixBadgeImgs(n); if (MEDIA_KEYS.size) fixMediaIn(n); });
        }
      }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
    } catch (e) { log('значки: наблюдатель', e); }
    let bannerWatch = false;
    function watchBanners() {
      if (bannerWatch) return; bannerWatch = true;
      try {
        new MutationObserver((muts) => {
          if (document.hidden) return;
          for (const m of muts) { const st = m.target.getAttribute('style'); if (st && st.indexOf('a_crystal') >= 0) fixMedia(m.target); }
        }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['style'] });
      } catch {}
    }

    function toggleBadge(id, description, icon, svg) {
      const cur = (S.me.badges || []).slice();
      const i = cur.findIndex((b) => b.icon === icon);
      if (i >= 0) cur.splice(i, 1); else cur.push(svg ? { id, description, icon, simple_icon_url: svg } : { id, description, icon });
      setMe({ badges: cur.length ? cur : null });
    }

    let host = null, tab = 'deco', query = '', copyMsg = '', coll = '';
    const PAGE = 96; let shown = PAGE; // каталог рисуется порциями: меньше памяти и нагрузки

    function grid(list, isOn, pick, imgOf, nameOf, cls, clearKey) {
      const q = query.trim().toLowerCase();
      const all = list.filter((x) => (!coll || x.cat === coll) && (!q || ((nameOf(x) || '') + ' ' + (x.cat || '')).toLowerCase().includes(q)));
      const items = all.slice(0, shown);
      const none = el('div', { class: 'rc-card' + (S.me[clearKey] ? '' : ' on'), onclick: () => setMe({ [clearKey]: null }) }, el('div', { class: 'rc-none' }, '—'), el('span', {}, 'Нет'));
      if (!items.length) return [el('div', { class: 'rc-grid' }, none), el('div', { class: 'ec-note' }, cat.loading ? 'Загружаю каталог Discord…' : cat.loaded ? 'Ничего не найдено.' : '')];
      const card = (x) => {
        const img = el('img', { alt: '', loading: 'lazy', decoding: 'async' });
        const src = imgOf(x); if (src) img.src = src;
        return el('div', { class: 'rc-card ' + (cls || '') + (isOn(x) ? ' on' : ''), title: nameOf(x), onclick: () => pick(x) }, img, el('span', {}, nameOf(x) || '—'));
      };
      // Раскладываем по коллекциям магазина, в том порядке, в каком они идут в магазине
      const groups = new Map();
      for (const x of items) { const g = x.cat || 'Другое'; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(x); }
      const out = [el('div', { class: 'rc-grid' }, none)];
      for (const [g, arr] of groups) {
        out.push(el('div', { class: 'rc-group' }, el('b', {}, g), el('span', {}, String(arr.length))));
        out.push(el('div', { class: 'rc-grid' }, arr.map(card)));
      }
      if (all.length > items.length) out.push(el('div', { style: 'text-align:center;margin:14px 0' }, btn('Показать ещё (' + (all.length - items.length) + ')', () => { shown += PAGE * 2; render(); }, true)));
      return out;
    }
    function collSelect(list) {
      const names = [...new Set(list.map((x) => x.cat || 'Другое'))];
      const sel = el('select', { class: 'rc-sel' }, el('option', { value: '' }, 'Все коллекции (' + names.length + ')'), names.map((n) => el('option', { value: n }, n)));
      sel.value = names.includes(coll) ? coll : '';
      sel.addEventListener('change', () => { coll = sel.value; shown = PAGE; render(); });
      return sel;
    }

    function render() {
      try { renderProfile(); } catch (e) { log('профиль', e); }
      if (!host || !host.isConnected) return;
      const me = S.me;
      const search = el('input', { class: 'ec-in', type: 'text', placeholder: 'Поиск по названию…' });
      search.value = query;
      search.addEventListener('input', () => {
        query = search.value; shown = PAGE; const pos = search.selectionStart; render();
        const s2 = host.querySelector('.rc-bar .ec-in'); if (s2) { s2.focus(); s2.setSelectionRange(pos, pos); }
      });
      const curList = tab === 'deco' ? cat.decos : tab === 'plate' ? cat.plates : tab === 'fx' ? cat.fx : [];
      const bar = el('div', { class: 'rc-bar' }, search, curList.length ? collSelect(curList) : null, btn(cat.loading ? 'Загружаю…' : 'Обновить каталог', () => { cat.loaded = false; loadCatalog(); }, true));
      const err = cat.error ? el('div', { class: 'ec-note rc-bad' }, cat.error) : null;

      let body;
      if (tab === 'deco') {
        body = [bar, err, grid(cat.decos, (x) => me.deco && me.deco.asset === x.asset, (x) => setMe({ deco: { asset: x.asset, skuId: x.skuId } }), (x) => decoUrl(x.asset), (x) => x.name, '', 'deco')];
      } else if (tab === 'plate') {
        body = [bar, err, el('div', { class: 'ec-note' }, 'Табличка видна в списке участников и в списке личных сообщений.'),
          grid(cat.plates, (x) => me.plate && me.plate.asset === x.asset, (x) => setMe({ plate: { asset: x.asset, skuId: x.skuId, label: x.label, palette: x.palette } }), (x) => plateUrl(x.asset), (x) => x.name || x.label, 'rc-plate', 'plate')];
      } else if (tab === 'fx') {
        body = [bar, err, el('div', { class: 'ec-note' }, 'Эффект рисует сам Discord. Если он не появился в профиле, открой один раз эффекты профиля в Магазине, чтобы Discord их подгрузил.'),
          grid(cat.fx, (x) => me.fx && me.fx.id === x.id, (x) => setMe({ fx: { id: x.id, skuId: x.skuId } }), (x) => (/^https:\/\/cdn\.discordapp\.com\//.test(x.thumb) ? x.thumb : ''), (x) => x.name, '', 'fx')];
      } else if (tab === 'copy') {
        const inp = el('input', { class: 'ec-in', type: 'text', placeholder: 'ID пользователя' });
        const parts = ['badges', 'nameStyle', 'deco', 'plate', 'fx'];
        const labels = { deco: 'Украшение', plate: 'Табличку', fx: 'Эффект', badges: 'Значки', nameStyle: 'Стиль ника' };
        const take = (which) => {
          const got = copyFrom(inp.value.trim());
          if (typeof got === 'string') { copyMsg = got; render(); return; }
          const patch = {};
          for (const k of which) if (got[k]) patch[k] = got[k];
          copyMsg = Object.keys(patch).length ? 'Скопировано: ' + Object.keys(patch).map((k) => labels[k]).join(', ') : 'У этого пользователя нечего копировать, или его профиль ещё не открывали.';
          setMe(patch);
        };
        const have = new Set((me.badges || []).map((b) => b.icon));
        const badgeGroups = BADGES.map(([g, list]) => [
          el('div', { class: 'rc-group' }, el('b', {}, g), el('span', {}, String(list.length))),
          el('div', { class: 'rc-grid rc-bgrid' }, list.map(([id, d, icon, svg, png]) => el('div', { class: 'rc-card rc-badge' + (have.has(icon) ? ' on' : ''), title: d, onclick: () => toggleBadge(id, d, icon, svg) },
            el('img', { alt: '', src: png || svg || badgeUrl(icon) }), el('span', {}, d)))),
        ]);
        body = [
          el('div', { class: 'ec-note' }, 'Нажми на значок, чтобы добавить его в профиль, нажми ещё раз, чтобы убрать. Можно выбрать сколько угодно, порядок как ты нажимал.'),
          btn('Убрать все значки', () => setMe({ badges: null }), true),
          badgeGroups,
          el('div', { class: 'ec-sec' }, 'Скопировать у другого пользователя'),
          el('div', { class: 'ec-note' }, 'Стиль ника и редкие значки можно скопировать у любого пользователя. Сначала открой его профиль, затем вставь ID.'),
          inp,
          el('div', {}, btn('Скопировать всё', () => take(parts)), ...parts.map((k) => btn(labels[k], () => take([k]), true))),
          copyMsg ? el('div', { class: 'ec-note' }, copyMsg) : null,
          el('div', { class: 'ec-sec' }, 'Сейчас у тебя'),
          el('div', { class: 'ec-note rc-badges' }, me.badges ? me.badges.map((b) => el('img', { src: b.simple_icon_url || badgeUrl(b.icon), title: b.description })) : 'Значков нет', me.nameStyle ? ' · стиль ника задан' : ''),
          btn('Убрать значки', () => setMe({ badges: null }), true),
          btn('Убрать стиль ника', () => setMe({ nameStyle: null }), true),
        ];
      } else {
        body = [
          row('Вернуть всё как в Discord', 'Временно убирает всё, что меняет мод: косметику, значки, имя, юзернейм и «Обо мне». Выключи — и всё вернётся как было.',
            toggle(!S.enabled, () => { S.enabled = !S.enabled; persist(); refresh(); pushSoon(); render(); })),
          row('Показывать косметику других', 'Косметику видно у всех, кто пользуется CrystalDiscord, даже если вы не друзья. Выключи, чтобы видеть только свою.',
            toggle(S.showOthers, () => { S.showOthers = !S.showOthers; persist(); refresh(); render(); })),
          row('Значки устройств', 'Рядом с ником в списке участников и в чате видно, откуда сидит человек: компьютер, телефон, браузер или консоль. Цвет значка — статус на этом устройстве. Работает для всех пользователей Discord.',
            toggle(S.platforms !== false, () => { S.platforms = S.platforms === false; persist(); platScan(true); render(); })),
          row('Значки VIP', 'Круглые значки VIP рядом с никами: в чате, списке участников, личных сообщениях, панели внизу слева и профиле. Выключи, чтобы не видеть их.',
            toggle(S.vipBadges !== false, () => setBadges(S.vipBadges === false))),
        ];
      }

      const chip = (on, t) => el('span', { class: 'rc-chip' + (on ? ' on' : '') }, (on ? '✓ ' : '') + t);
      const tabs = [['deco', 'Украшение аватара'], ['plate', 'Табличка имени'], ['fx', 'Эффект профиля'], ['copy', 'Значки и ник'], ['sync', 'Прочее']];
      host.replaceChildren(...[
        !ready ? el('div', { class: 'ec-note rc-bad' }, bootError || 'Discord ещё загружается…') : null,
        row('Косметика включена', 'Выключи, чтобы вернуть свой обычный профиль.', toggle(S.enabled, () => { S.enabled = !S.enabled; persist(); refresh(); pushSoon(); render(); })),
        el('div', { class: 'rc-cur' }, chip(me.deco, 'Украшение'), chip(me.plate, 'Табличка'), chip(me.fx, 'Эффект'), chip(me.badges, 'Значки'), chip(me.nameStyle, 'Стиль ника')),
        btn('Снять всё', () => setMe({ deco: null, plate: null, fx: null, badges: null, nameStyle: null }), true),
        el('div', { class: 'rc-tabs' }, tabs.map(([id, t]) => el('div', { class: 'rc-tab' + (tab === id ? ' on' : ''), onclick: () => { tab = id; query = ''; coll = ''; shown = PAGE; render(); } }, t))),
        el('div', {}, body)].filter(Boolean));
    }

    // Активность «Играет в CrystalDiscord»: передаём Discord локальную активность, как это делают игры и CustomRPC
    let rpcWanted = null, rpcStart = Date.now();
    let isVip = false; // приходит с сервера мода; выключить активность могут только VIP
    function applyRpc() {
      if (!ready || rpcWanted === null) return;
      const d = UserStore && UserStore._dispatcher;
      if (!d || typeof d.dispatch !== 'function') { log('активность: нет диспетчера Discord'); return; }
      const on = rpcWanted || !isVip; // не-VIP: активность всегда включена
      const activity = on ? {
        application_id: '0', name: 'CrystalDiscord', type: 0, flags: 1,
        details: 'Мод для Discord', state: 'Версия ' + (CD.version || ''),
        timestamps: { start: rpcStart },
      } : null;
      try { d.dispatch({ type: 'LOCAL_ACTIVITY_UPDATE', socketId: 'CrystalDiscord', activity }); log('активность', on ? 'включена' : 'выключена'); }
      catch (e) { log('активность: ошибка', e); }
    }

    // ---------- Вкладка «Профиль»: предпросмотр и настройки ----------
    let pfHost = null;
    const PF_CSS = `
.pf-wrap{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px;align-items:start;margin:4px 0 18px}
@media (max-width:720px){.pf-wrap{grid-template-columns:1fr}}
.pf-card{position:relative;width:100%;border-radius:8px;overflow:hidden;background:#232428;box-shadow:0 4px 14px #0008;font-family:"gg sans","Noto Sans",system-ui,sans-serif}
.pf-card.theme{padding:4px;background:linear-gradient(var(--pf-a),var(--pf-b))}
.pf-card.theme .pf-in{border-radius:6px;background:linear-gradient(#0009,#0009),linear-gradient(var(--pf-a),var(--pf-b))}
.pf-in{position:relative;overflow:hidden}
.pf-banner{aspect-ratio:300/105;background:#5865f2 center/cover no-repeat}
.pf-card.theme .pf-banner{border-radius:4px 4px 0 0}
.pf-head{display:flex;align-items:flex-start;padding:0 12px 0 16px}
.pf-av{position:relative;flex:none;width:80px;height:80px;margin-top:-44px;z-index:2}
.pf-av .ring{width:92px;height:92px;margin:-6px;border-radius:50%;background:#232428;display:grid;place-items:center}
.pf-card.theme .pf-av .ring{background:var(--pf-a)}
.pf-av img.a{width:80px;height:80px;border-radius:50%;object-fit:cover;background:#1e1f22;display:block}
.pf-av img.d{position:absolute;left:-8px;top:-8px;width:96px;height:96px;pointer-events:none;z-index:3}
.pf-av .st{position:absolute;right:-2px;bottom:-2px;width:16px;height:16px;border-radius:50%;background:#23a55a;border:5px solid #232428;z-index:4}
.pf-card.theme .pf-av .st{border-color:var(--pf-a)}
.pf-badges{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:2px;margin:10px 0 0 auto;padding:3px;border-radius:8px;background:#111214;min-height:22px;max-width:calc(100% - 96px)}
.pf-badges img{width:22px;height:22px;display:block}
.pf-body{position:relative;margin:8px 12px 12px;padding:12px;border-radius:8px;background:#111214}
.pf-card.theme .pf-body{background:#0008}
.pf-name{font-weight:700;font-size:20px;line-height:24px;color:#f2f3f5;word-break:break-word}
.pf-user{font-size:14px;color:#dbdee1;margin-top:2px}
.pf-hr{height:1px;background:#ffffff14;margin:12px 0}
.pf-h{font-weight:700;font-size:12px;letter-spacing:.02em;text-transform:uppercase;color:#f2f3f5;margin-bottom:6px}
.pf-bio{font-size:14px;line-height:18px;color:#dbdee1;white-space:pre-wrap;word-break:break-word}
.pf-act{display:flex;gap:10px;align-items:center}
.pf-act i{width:60px;height:60px;border-radius:8px;flex:none;background:linear-gradient(135deg,#b49cff,#7a5bd6)}
.pf-act b{display:block;font-weight:600;font-size:14px;color:#f2f3f5}.pf-act span{display:block;font-size:12.5px;color:#b5bac1;line-height:16px}
.pf-fx{position:absolute;inset:0;pointer-events:none;z-index:5;overflow:hidden}
.pf-fx img{position:absolute;max-width:none}
.pf-side{min-width:0}
.pf-row{display:flex;align-items:center;gap:10px;width:100%;box-sizing:border-box;height:44px;padding:6px 8px;border-radius:6px;background:#2b2d31 center/cover no-repeat;margin:6px 0 14px}
.pf-row img{width:32px;height:32px;border-radius:50%;object-fit:cover}
.pf-row span{font-weight:600;font-size:15px;color:#f2f3f5;text-shadow:0 1px 3px #000}
.pf-form label{display:block;font:700 12px system-ui;color:#c9c9d6;margin:12px 0 4px}
.pf-form .ec-in{margin:0}
.pf-form textarea.ec-in{min-height:90px;resize:vertical;font:13px/1.4 system-ui}
.pf-hint{font:12px system-ui;color:#8c8ca3;margin-top:4px}
.pf-cb-prev{width:30px;height:30px;object-fit:contain;border-radius:6px;background:#0004;padding:2px}
.pf-count{float:right;font-weight:500;color:#8c8ca3}
@keyframes nsGrad{from{background-position:0% 50%}to{background-position:-200% 50%}}
@keyframes nsNeon{0%,100%{filter:drop-shadow(0 0 2px var(--nc)) drop-shadow(0 0 6px var(--nc))}50%{filter:drop-shadow(0 0 4px var(--nc)) drop-shadow(0 0 12px var(--nc))}92%{filter:drop-shadow(0 0 1px var(--nc))}}
@keyframes nsGlow{0%,100%{filter:drop-shadow(0 0 3px var(--nc2))}50%{filter:drop-shadow(0 0 9px var(--nc2))}}
@keyframes nsBounce{0%,100%{transform:translateY(0)}50%{transform:translateY(-2px)}}
@keyframes nsPop{0%,100%{filter:drop-shadow(1px 1px 0 var(--nc2))}50%{filter:drop-shadow(3px 3px 0 var(--nc2))}}
.ns-anim{display:inline-block}
.ns-GRADIENT,.ns-anim[style*="background-image"]{animation:nsGrad 3s linear infinite}
.ns-NEON{animation:nsNeon 2.4s ease-in-out infinite,nsGrad 3s linear infinite}
.ns-GLOW{animation:nsGlow 2.2s ease-in-out infinite,nsGrad 3s linear infinite}
.ns-TOON{-webkit-text-stroke:1px #000;animation:nsBounce 1.6s ease-in-out infinite,nsGrad 3s linear infinite}
.ns-POP{animation:nsPop 1.4s ease-in-out infinite,nsBounce 1.4s ease-in-out infinite,nsGrad 3s linear infinite}
@media (prefers-reduced-motion:reduce){.ns-anim{animation:none!important}}
.pf-ns{margin-top:16px;padding:14px;border-radius:10px;background:#0e0c13;border:1px solid #ffffff12}
.pf-ns .ec-sec{margin-top:0}
.pf-l{display:block;font:700 12px system-ui;color:#c9c9d6;margin:12px 0 6px}
.pf-chips{display:flex;flex-wrap:wrap;gap:6px}
.pf-chip{padding:7px 11px;border-radius:8px;border:1px solid #ffffff1a;background:#16161c;color:#e6e6ef;font-size:14px;cursor:pointer}
.pf-chip:hover{border-color:#ffffff40}.pf-chip.on{border-color:#9b7bf0;background:#9b7bf026;color:#fff}
.pf-pal{display:grid;grid-template-columns:repeat(9,minmax(0,1fr));gap:7px}
.pf-pal.g{grid-template-columns:repeat(6,minmax(0,1fr))}
.pf-sw{aspect-ratio:1;width:100%;border-radius:50%;border:0;cursor:pointer;padding:0;box-shadow:inset 0 0 0 1px #ffffff26;transition:transform .12s}
.pf-pal.g .pf-sw{border-radius:10px;aspect-ratio:1.6}
.pf-sw:hover{transform:scale(1.12)}
.pf-sw.on{box-shadow:0 0 0 2px #0e0c13,0 0 0 4px #fff}
.pf-custom{display:flex;align-items:center;gap:8px;margin-top:10px;font:600 12px system-ui;color:#8c8ca3}
.pf-cwrap{position:relative;width:34px;height:34px;border-radius:50%;overflow:hidden;box-shadow:inset 0 0 0 1px #ffffff40;cursor:pointer;background:conic-gradient(#ff4d4d,#ffe066,#3ddc97,#4dd8ff,#8b6cff,#ff6bd6,#ff4d4d)}
.pf-cin{position:absolute;inset:-6px;width:calc(100% + 12px);height:calc(100% + 12px);border:0;padding:0;cursor:pointer;opacity:.85}
.pv{position:relative;margin:12px 0 4px;padding:14px;border-radius:10px;background:#111214;border:1px solid #ffffff10;font-family:"gg sans","Noto Sans",system-ui,sans-serif}
.pv-tag{position:absolute;top:8px;right:10px;font:700 10px system-ui;letter-spacing:.04em;text-transform:uppercase;color:#6d6f78}
.pv-big{font-weight:700;font-size:24px;line-height:30px;color:#f2f3f5;display:inline-block;word-break:break-word}
.pv-chat{display:flex;gap:12px;margin-top:12px;padding:10px;border-radius:8px;background:#1a1b1e}
.pv-av{width:40px;height:40px;border-radius:50%;object-fit:cover;flex:none}
.pv-av.s{width:32px;height:32px}
.pv-cn{font-weight:600;font-size:15px;color:#f2f3f5}
.pv-time{font-size:11px;color:#949ba4;margin-left:8px}
.pv-msg{font-size:15px;color:#dbdee1;margin-top:2px}
.pv-list{display:flex;align-items:center;gap:10px;margin-top:8px;padding:6px 8px;border-radius:6px;background:#2b2d31}
.pv-ln{font-weight:600;font-size:15px;color:#f2f3f5}
`;
    if (CD.addStyle) CD.addStyle('real-cosmetics-profile', PF_CSS);

    function avatarUrl(u) {
      if (u && u.avatar) return CDN + '/avatars/' + u.id + '/' + u.avatar + (String(u.avatar).startsWith('a_') ? '.gif' : '.png') + '?size=160';
      let n = 0; try { n = Number((BigInt(u.id) >> 22n) % 6n); } catch {}
      return CDN + '/embed/avatars/' + n + '.png';
    }
    const hexOf = (n) => (Number.isInteger(n) ? '#' + n.toString(16).padStart(6, '0') : null);
    const safeCdn = (u) => (typeof u === 'string' && /^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\//.test(u) ? u : '');

    // Эффект профиля: те же анимированные слои, из которых его собирает Discord
    function effectLayer(id) {
      const f = cat.fx.find((x) => x.id === id);
      if (!f) return null;
      const box = el('div', { class: 'pf-fx' });
      const layers = (f.layers || []).filter((l) => l && safeCdn(l.src));
      if (layers.length) {
        // слои рассчитаны на свою ширину холста: масштабируем под ширину карточки
        const W = Math.max(...layers.map((l) => (l.position && l.position.x || 0) + (l.width || 0)), 1);
        box.dataset.w = String(W);
        for (const l of layers.sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0))) {
          const im = el('img', { alt: '', src: safeCdn(l.src), decoding: 'async' });
          im.dataset.g = JSON.stringify([(l.position && l.position.x) || 0, (l.position && l.position.y) || 0, l.width || 0, l.height || 0]);
          box.append(im);
        }
      } else if (safeCdn(f.still)) {
        const im = el('img', { alt: '', src: safeCdn(f.still) }); im.style.cssText = 'left:0;top:0;width:100%;height:100%;object-fit:cover'; box.append(im);
      } else return null;
      return box;
    }

    // Стиль ника как в Nitro: шрифты и эффекты берём из самого Discord (их номера меняются от версии к версии)
    let nsEnums = null;
    function nameStyleEnums() {
      if (nsEnums && (nsEnums.fonts.length || nsEnums.tries > 5)) return nsEnums;
      const out = { fonts: [], effects: [], tries: (nsEnums ? nsEnums.tries : 0) + 1 };
      const pick = (o, need) => {
        if (!o || typeof o !== 'object' || !need.every((k) => typeof o[k] === 'number')) return null;
        return Object.keys(o).filter((k) => /^[A-Z][A-Z0-9_]+$/.test(k) && typeof o[k] === 'number').map((k) => [k, o[k]]);
      };
      try {
        for (const [needF, needE, term] of [[['BANGERS', 'CHERRY_BOMB'], ['GRADIENT', 'NEON'], 'CHERRY_BOMB'], [null, ['GRADIENT', 'NEON'], 'NEON']]) {
          for (const [r, id] of modulesWith(term).slice(0, 40)) {
            let ex; try { ex = r(id); } catch { continue; }
            for (const v of exportValues(ex)) {
              if (needF && !out.fonts.length) { const f = pick(v, needF); if (f) out.fonts = f; }
              if (!out.effects.length) { const e = pick(v, needE); if (e) out.effects = e; }
            }
            if ((out.fonts.length || !needF) && out.effects.length) break;
          }
          if (out.effects.length) break;
        }
      } catch (e) { log('стиль ника: поиск', e); }
      nsEnums = out;
      return out;
    }
    const nice = (k) => k.toLowerCase().split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
    const EFFECT_RU = { SOLID: 'Сплошной', GRADIENT: 'Градиент', NEON: 'Неон', TOON: 'Мульт', POP: 'Поп', GLOW: 'Свечение' };
    const toHex = (n) => '#' + (Number(n) >>> 0 & 0xffffff).toString(16).padStart(6, '0');
    const fromHex = (h) => parseInt(String(h).slice(1), 16) >>> 0;
    // Шрифты стилей ника: Discord объявляет их сам (@font-face в своём CSS или через FontFace), ищем настоящее имя семейства
    let fontFams = [], fontScan = 0;
    const normF = (t) => String(t).toLowerCase().replace(/[^a-z0-9]/g, '');
    function knownFamilies() {
      if (fontFams.length && Date.now() - fontScan < 15000) return fontFams;
      fontScan = Date.now();
      const set = new Set();
      try { document.fonts.forEach((f) => set.add(String(f.family).replace(/^["']|["']$/g, ''))); } catch {}
      for (const sh of Array.from(document.styleSheets)) {
        let rules; try { rules = sh.cssRules; } catch { continue; }
        if (!rules) continue;
        for (const r of Array.from(rules)) if (r.type === 5 && r.style) { const f = r.style.getPropertyValue('font-family'); if (f) set.add(f.trim().replace(/^["']|["']$/g, '')); }
      }
      fontFams = [...set];
      return fontFams;
    }
    const famCache = new Map();
    let famLogged = false;
    function fontFamilyFor(key) {
      if (famCache.has(key)) return famCache.get(key);
      const want = normF(key.replace(/_/g, ''));
      const fam = knownFamilies().find((f) => normF(f) === want) || knownFamilies().find((f) => normF(f).includes(want)) || '';
      if (fam) { famCache.set(key, fam); try { document.fonts.load('700 20px "' + fam + '"').catch(() => {}); } catch {} }
      if (!famLogged) { famLogged = true; (CD.log || log)('шрифты ника: найдено семейств', knownFamilies().length, knownFamilies().filter((f) => !/gg sans|ginto|noto|abc|whitney|source/i.test(f)).slice(0, 40).join(' | ')); }
      return fam || nice(key);
    }
    function nameCss(ns, nameEl) {
      if (!ns || !nameEl) return;
      const E = nameStyleEnums();
      const font = (E.fonts.find(([, v]) => v === ns.fontId) || [])[0];
      const eff = (E.effects.find(([, v]) => v === ns.effectId) || [])[0] || '';
      if (font && !/DEFAULT|GG_SANS/.test(font)) nameEl.style.fontFamily = '"' + fontFamilyFor(font) + '","gg sans",sans-serif';
      const c = (ns.colors || []).map(toHex);
      // Анимации как у стилей имени в Nitro: градиент переливается, неон и свечение пульсируют, мульт и поп подпрыгивают
      nameEl.style.setProperty('--nc', c[0] || '#ffffff');
      nameEl.style.setProperty('--nc2', c[1] || c[0] || '#ffffff');
      nameEl.classList.remove('ns-GRADIENT', 'ns-NEON', 'ns-GLOW', 'ns-TOON', 'ns-POP', 'ns-anim');
      if (eff && eff !== 'SOLID') nameEl.classList.add('ns-anim', 'ns-' + eff);
      if (c.length > 1 && eff !== 'SOLID') {
        nameEl.style.backgroundImage = 'linear-gradient(90deg,' + c[0] + ',' + c[1] + ',' + c[0] + ')';
        nameEl.style.backgroundSize = '200% 100%';
        nameEl.style.webkitBackgroundClip = 'text'; nameEl.style.backgroundClip = 'text'; nameEl.style.color = 'transparent';
      } else if (c[0]) nameEl.style.color = c[0];
    }
    // Палитра: сплошные цвета и готовые градиенты
    const NS_SOLID = ['#ffffff', '#f2c4ce', '#ff6b8b', '#e0115f', '#ff4d4d', '#ff8a3d', '#ffb84d', '#ffe066', '#c6f36b', '#3ddc97', '#2ec4b6', '#4dd8ff', '#4d9dff', '#5865f2', '#8b6cff', '#c56bff', '#ff6bd6', '#b0b3c0'];
    const NS_GRAD = [['#ff6b8b', '#ffb84d'], ['#e0115f', '#8b6cff'], ['#4dd8ff', '#5865f2'], ['#3ddc97', '#4dd8ff'], ['#ffe066', '#ff6b8b'], ['#c56bff', '#ff6bd6'], ['#ff4d4d', '#ffe066'], ['#ffffff', '#4d9dff'], ['#8b6cff', '#4dd8ff'], ['#2ec4b6', '#c6f36b'], ['#ff8a3d', '#e0115f'], ['#f2c4ce', '#b0b3c0']];
    function nameStyleBox(me, u, display) {
      const E = nameStyleEnums();
      const ns = Object.assign({ fontId: null, effectId: null, colors: [] }, me.nameStyle || {});
      const fill = (n) => {
        if (n.fontId == null && E.fonts.length) n.fontId = (E.fonts.find(([k]) => /DEFAULT|GG_SANS/.test(k)) || E.fonts[0])[1];
        if (n.effectId == null && E.effects.length) n.effectId = (E.effects.find(([k]) => k === 'SOLID') || E.effects[0])[1];
        if (!n.colors || !n.colors.length) n.colors = [0xffffff];
        return n;
      };
      const set = (patch) => setMe({ nameStyle: fill(Object.assign({}, ns, patch)) });
      if (!E.fonts.length && !E.effects.length) return el('div', { class: 'pf-ns' }, el('div', { class: 'ec-sec' }, 'Стиль ника'), el('div', { class: 'pf-hint' }, 'Discord ещё загружается или в этой версии нет стилей ника. Открой вкладку чуть позже.'));
      const effName = (E.effects.find(([, v]) => v === ns.effectId) || [])[0] || 'SOLID';
      const two = effName !== 'SOLID';

      // Предпросмотр: как ник выглядит в профиле, в чате и в списке участников
      const pvName = el('div', { class: 'pv-big' }, display);
      const pvChatName = el('span', { class: 'pv-cn' }, display);
      const pvListName = el('span', { class: 'pv-ln' }, display);
      const av = (cls) => el('img', { class: cls, src: avatarUrl(u), alt: '' });
      const draw = (st) => {
        for (const n of [pvName, pvChatName, pvListName]) { n.removeAttribute('style'); nameCss(st, n); }
      };
      draw(fill(Object.assign({}, ns)));
      const preview = el('div', { class: 'pv' },
        el('div', { class: 'pv-tag' }, 'Предпросмотр'),
        pvName,
        el('div', { class: 'pv-chat' }, av('pv-av'), el('div', {}, el('div', {}, pvChatName, el('span', { class: 'pv-time' }, 'сегодня в 17:40')), el('div', { class: 'pv-msg' }, 'Как тебе мой новый ник?'))),
        el('div', { class: 'pv-list' }, av('pv-av s'), pvListName));

      const chips = (list, key, label) => el('div', { class: 'pf-chips' }, list.map(([k, v]) =>
        el('button', { class: 'pf-chip' + (ns[key] === v ? ' on' : ''), onclick: () => set({ [key]: v }), style: key === 'fontId' && !/DEFAULT|GG_SANS/.test(k) ? 'font-family:"' + fontFamilyFor(k) + '",sans-serif' : '' }, label(k))));
      const c1 = el('input', { class: 'pf-cin', type: 'color', title: 'Свой цвет' }); c1.value = toHex(ns.colors[0] != null ? ns.colors[0] : 0xffffff);
      const c2 = el('input', { class: 'pf-cin', type: 'color', title: 'Второй цвет' }); c2.value = toHex(ns.colors[1] != null ? ns.colors[1] : 0xe0115f);
      const cur = () => (two ? [fromHex(c1.value), fromHex(c2.value)] : [fromHex(c1.value)]);
      // пока двигаешь цвет — меняется только предпросмотр, сохраняется, когда отпустишь
      for (const c of [c1, c2]) {
        c.addEventListener('input', () => draw(fill(Object.assign({}, ns, { colors: cur() }))));
        c.addEventListener('change', () => set({ colors: cur() }));
      }
      const isCur = (arr) => (ns.colors || []).length === arr.length && arr.every((h, i) => ns.colors[i] === fromHex(h));
      const swatch = (arr) => el('button', {
        class: 'pf-sw' + (isCur(arr) ? ' on' : ''), title: arr.join(' → '),
        style: 'background:' + (arr.length > 1 ? 'linear-gradient(135deg,' + arr[0] + ',' + arr[1] + ')' : arr[0]),
        onclick: () => set({ colors: arr.map(fromHex) }),
        onmouseenter: () => draw(fill(Object.assign({}, ns, { colors: arr.map(fromHex) }))),
        onmouseleave: () => draw(fill(Object.assign({}, ns))),
      });
      const custom = el('div', { class: 'pf-custom' }, el('span', {}, 'Свой:'), el('label', { class: 'pf-cwrap' }, c1), two ? el('label', { class: 'pf-cwrap' }, c2) : null);
      return el('div', { class: 'pf-ns' },
        el('div', { class: 'ec-sec' }, 'Стиль ника'),
        el('div', { class: 'pf-hint' }, 'Как стили имени в Nitro: шрифт, эффект и цвет. Видят все пользователи CrystalDiscord.'),
        preview,
        E.fonts.length ? [el('label', { class: 'pf-l' }, 'Шрифт'), chips(E.fonts, 'fontId', (k) => (/DEFAULT|GG_SANS/.test(k) ? 'Обычный' : nice(k)))] : null,
        E.effects.length ? [el('label', { class: 'pf-l' }, 'Эффект'), chips(E.effects, 'effectId', (k) => EFFECT_RU[k] || nice(k))] : null,
        el('label', { class: 'pf-l' }, two ? 'Градиент' : 'Цвет'),
        el('div', { class: 'pf-pal' + (two ? ' g' : '') }, (two ? NS_GRAD : NS_SOLID.map((c) => [c])).map(swatch)),
        custom,
        el('div', { style: 'margin-top:12px' }, me.nameStyle ? btn('Убрать стиль ника', () => setMe({ nameStyle: null }), true) : null));
    }

    function renderProfile() {
      if (!pfHost || !pfHost.isConnected) return;
      const me = S.me;
      const u = ready && UserStore ? UserStore.getCurrentUser() : null; // уже с подменой мода
      const prof = u && ProfileStore ? ProfileStore.getUserProfile(u.id) : null;
      if (!u) { pfHost.replaceChildren(el('div', { class: 'ec-note' }, bootError || 'Discord ещё загружается…')); return; }
      const display = (S.enabled && me.nick) || u.globalName || u.username;
      const badges = prof && Array.isArray(prof.badges) ? prof.badges : me.badges || [];

      // баннер и цвета темы профиля — как в настоящем профиле
      const bannerHash = (prof && prof.banner) || u.banner;
      const theme = prof && Array.isArray(prof.themeColors) && prof.themeColors.length >= 2 ? prof.themeColors.map(hexOf) : null;
      const banner = el('div', { class: 'pf-banner' });
      if (bannerHash) banner.style.backgroundImage = 'url("' + CDN + '/banners/' + u.id + '/' + bannerHash + (String(bannerHash).startsWith('a_') ? '.gif' : '.png') + '?size=600")';
      else banner.style.backgroundColor = (theme && theme[0]) || hexOf(prof && prof.accentColor) || hexOf(u.accentColor) || '#5865f2';

      const inner = el('div', { class: 'pf-in' },
        banner,
        el('div', { class: 'pf-head' },
          el('div', { class: 'pf-av' },
            el('div', { class: 'ring' }, el('img', { class: 'a', src: avatarUrl(u), alt: '' })),
            S.enabled && me.deco ? el('img', { class: 'd', src: decoUrl(me.deco.asset), alt: '' }) : null,
            el('div', { class: 'st' })),
          badges.length ? el('div', { class: 'pf-badges' }, badges.map((b) => el('img', { src: BADGE_IMG.get(b.icon) || b.simple_icon_url || badgeUrl(b.icon), title: b.description || '' }))) : null),
        el('div', { class: 'pf-body' },
          (() => { const n = el('div', { class: 'pf-name' }, display); if (S.enabled && me.nameStyle) nameCss(me.nameStyle, n); return n; })(),
          el('div', { class: 'pf-user' }, u.username),
          (rpcWanted || !isVip) ? [el('div', { class: 'pf-hr' }), el('div', { class: 'pf-h' }, 'Играет'),
            el('div', { class: 'pf-act' }, el('i', {}), el('div', {}, el('b', {}, 'CrystalDiscord'), el('span', {}, 'Мод для Discord'), el('span', {}, 'Версия ' + (CD.version || ''))))] : null,
          (prof && prof.bio) ? [el('div', { class: 'pf-hr' }), el('div', { class: 'pf-h' }, 'Обо мне'), el('div', { class: 'pf-bio' }, prof.bio)] : null),
        S.enabled && me.fx ? effectLayer(me.fx.id) : null);
      const card = el('div', { class: 'pf-card' + (theme ? ' theme' : '') }, inner);
      if (theme) { card.style.setProperty('--pf-a', theme[0]); card.style.setProperty('--pf-b', theme[1]); }

      // табличка имени — как она выглядит в списке участников
      const row = el('div', { class: 'pf-row' }, el('img', { src: avatarUrl(u), alt: '' }), el('span', {}, display));
      if (S.enabled && me.plate) row.style.backgroundImage = 'url("' + plateUrl(me.plate.asset) + '")';

      // форма
      const nick = el('input', { class: 'ec-in', type: 'text', maxlength: '32', placeholder: (s0(u, 'globalName')) || 'Как в Discord' });
      nick.value = me.nick || '';
      const unameIn = el('input', { class: 'ec-in', type: 'text', maxlength: '32', placeholder: s0(u, 'username') || '' });
      unameIn.value = S.localUsername || '';
      const bio = el('textarea', { class: 'ec-in', maxlength: '190', placeholder: 'Расскажи о себе' });
      bio.value = me.bio || '';
      const cnt = el('span', { class: 'pf-count' }, bio.value.length + '/190');
      bio.addEventListener('input', () => { cnt.textContent = bio.value.length + '/190'; });
      const saveAll = () => {
        S.localUsername = unameIn.value.replace(/[^a-z0-9_.]/gi, '').toLowerCase().slice(0, 32);
        persist();
        setMe({ nick: nick.value.trim() || null, bio: bio.value.trim() ? bio.value : null });
      };
      // Свой аватар и баннер: файл с компьютера (загружается на catbox.moe) или ссылка на картинку
      const mediaRow = (kind, title, limitMb, hint) => {
        const key = kind === 'a' ? 'avatar' : 'banner';
        const status = el('div', { class: 'pf-hint' }, me[key] ? 'Сейчас стоит своя картинка.' : 'Сейчас как в Discord.');
        const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp', style: 'display:none' });
        file.addEventListener('change', async () => {
          const f = file.files && file.files[0];
          file.value = '';
          if (!f) return;
          if (f.size > limitMb * 1024 * 1024) { status.textContent = 'Файл больше ' + limitMb + ' МБ. Сожми его или выбери другой.'; return; }
          status.textContent = 'Загружаю ' + f.name + '…';
          try {
            const r = await CD.mediaUpload(new Uint8Array(await f.arrayBuffer()), kind);
            if (!r || !r.ok) { status.textContent = 'Не удалось загрузить: ' + ((r && r.error) || 'ошибка'); return; }
            setMe({ [key]: r.url });
          } catch (e) { status.textContent = 'Не удалось загрузить: ' + ((e && e.message) || e); }
        });
        const link = el('input', { class: 'ec-in', type: 'text', placeholder: 'или ссылка: https://files.catbox.moe/… , https://i.imgur.com/…' });
        link.value = me[key] || '';
        const useLink = () => {
          const v = link.value.trim();
          if (!v) { setMe({ [key]: null }); return; }
          if (!MEDIA_RE.test(v)) { status.textContent = 'Подходят ссылки на картинки с files.catbox.moe, i.imgur.com, cdn.discordapp.com и media.discordapp.net.'; return; }
          setMe({ [key]: v });
        };
        return [
          el('label', {}, title), file,
          el('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
            btn('Выбрать файл', () => file.click()), btn('По ссылке', useLink, true), me[key] ? btn('Убрать', () => setMe({ [key]: null }), true) : null),
          link, status, el('div', { class: 'pf-hint' }, hint),
        ];
      };
      const badgeRow = () => {
        const cb = me.customBadge || null;
        if (!isVip) return [el('label', {}, 'Свой значок · VIP'), el('div', { class: 'pf-hint' }, 'Доступно с VIP: своё название и картинка PNG или GIF. Значок видят все пользователи CrystalDiscord в твоём профиле.')];
        const url = () => cbDraft.url || (cb && cb.url) || '';
        const label = el('input', { class: 'ec-in', type: 'text', maxlength: '32', placeholder: 'Название значка, до 32 символов' });
        label.value = cbDraft.label != null ? cbDraft.label : (cb ? cb.label : '');
        label.addEventListener('input', () => { cbDraft.label = label.value; });
        const status = el('div', { class: 'pf-hint' }, cbDraft.url ? 'Картинка загружена, нажми «Сохранить значок».' : (cb ? 'Значок установлен.' : 'Значка пока нет.'));
        const prev = el('img', { class: 'pf-cb-prev', alt: '' });
        const showPrev = () => { const u = url(); prev.style.display = u ? '' : 'none'; if (u) mediaSrc(u).then((d) => { if (d) prev.src = d; }); };
        const file = el('input', { type: 'file', accept: 'image/png,image/gif,image/webp,image/jpeg', style: 'display:none' });
        file.addEventListener('change', async () => {
          const f = file.files && file.files[0];
          file.value = '';
          if (!f) return;
          if (f.size > 2 * 1024 * 1024) { status.textContent = 'Файл больше 2 МБ. Для значка хватит картинки поменьше.'; return; }
          status.textContent = 'Загружаю ' + f.name + '…';
          try {
            const r = await CD.mediaUpload(new Uint8Array(await f.arrayBuffer()), 'a');
            if (!r || !r.ok) { status.textContent = 'Не удалось загрузить: ' + ((r && r.error) || 'ошибка'); return; }
            if (!BADGE_URL_RE.test(r.url)) { status.textContent = 'Хостинг вернул неподходящую ссылку, попробуй ещё раз.'; return; }
            cbDraft.url = r.url;
            status.textContent = 'Картинка загружена, впиши название и нажми «Сохранить значок».';
            showPrev();
          } catch (e) { status.textContent = 'Не удалось загрузить: ' + ((e && e.message) || e); }
        });
        const save = () => {
          const l = label.value.replace(/[\u0000-\u001f\u007f]/g, '').trim();
          if (!url()) { status.textContent = 'Сначала выбери картинку PNG или GIF.'; return; }
          if (!l) { status.textContent = 'Впиши название значка.'; return; }
          const next = { label: l.slice(0, 32), url: url() };
          cbDraft.url = ''; cbDraft.label = null;
          setMe({ customBadge: next });
        };
        const remove = () => { cbDraft.url = ''; cbDraft.label = null; setMe({ customBadge: null }); };
        showPrev();
        return [
          el('label', {}, 'Свой значок · VIP'), file,
          el('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' },
            prev, btn('Выбрать PNG или GIF', () => file.click()), btn('Сохранить значок', save, true), cb ? btn('Убрать', remove, true) : null),
          label, status,
          el('div', { class: 'pf-hint' }, 'Название видно при наведении на значок. Его видят все пользователи CrystalDiscord в твоём профиле, пока у тебя есть VIP. Не ставь неприличные картинки: такой значок отключат.'),
        ];
      };
      const form = el('div', { class: 'pf-form' },
        mediaRow('a', 'Аватар', 8, 'PNG, JPG, WEBP или анимированный GIF до 8 МБ, лучше квадратный.'),
        mediaRow('b', 'Баннер', 10, 'PNG, JPG, WEBP или анимированный GIF до 10 МБ, примерно 600×240.'),
        el('div', { class: 'pf-hint' }, 'Видят все пользователи CrystalDiscord. Файл загружается на бесплатный хостинг catbox.moe и доступен по ссылке, поэтому не ставь личные фото. В обычном Discord у тебя остаются настоящие аватар и баннер.'),
        badgeRow(),
        el('label', {}, 'Отображаемое имя'), nick,
        el('div', { class: 'pf-hint' }, 'Видят все пользователи CrystalDiscord. Пусто — как в Discord.'),
        el('label', {}, 'Юзернейм'), unameIn,
        el('div', { class: 'pf-hint' }, 'Меняется только у тебя на экране. У других остаётся настоящий, чтобы никто не мог выдать себя за другого.'),
        el('label', {}, 'Обо мне ', cnt), bio,
        el('div', { class: 'pf-hint' }, 'Видят все пользователи CrystalDiscord. Пусто — как в Discord.'),
        el('div', { style: 'margin-top:12px' },
          btn('Сохранить', saveAll),
          btn('Вернуть как в Discord', () => { S.localUsername = ''; persist(); setMe({ nick: null, bio: null }); }, true)));
      pfHost.replaceChildren(
        el('div', { class: 'pf-wrap' }, el('div', {}, card, nameStyleBox(me, u, display)),
          el('div', { class: 'pf-side' }, el('div', { class: 'ec-sec' }, 'Табличка в списке участников'), row, form)));
      // эффект масштабируем под настоящую ширину карточки (слои Discord рассчитаны на свой размер холста)
      requestAnimationFrame(() => {
        const fx = card.querySelector('.pf-fx[data-w]');
        if (!fx) return;
        const k = card.clientWidth / Number(fx.dataset.w || 1);
        fx.querySelectorAll('img[data-g]').forEach((im) => {
          const [x, y, w, h] = JSON.parse(im.dataset.g);
          im.style.left = x * k + 'px'; im.style.top = y * k + 'px';
          if (w) im.style.width = w * k + 'px';
          if (h) im.style.height = h * k + 'px';
        });
      });
    }
    // настоящее значение поля (без подмены мода)
    function s0(u, k) { const o = CLONE_SRC.get(u) || u; const s = ORIG.get(o); return s && s.vals[k] ? s.vals[k].v : o[k]; }

    // ---------- Значки устройств (как PlatformIndicators в Vencord/Endcord) ----------
    // Откуда сидит пользователь, Discord хранит в PresenceStore (clientStatuses), для себя — в SessionsStore.
    const PLAT_ICONS = {
      desktop: ['0 0 24 24', 'M4 2.5c-1.103 0-2 .897-2 2v11c0 1.104.897 2 2 2h7v2H7v2h10v-2h-4v-2h7c1.103 0 2-.896 2-2v-11c0-1.103-.897-2-2-2H4Zm16 2v9H4v-9h16Z'],
      web: ['0 0 24 24', 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2Zm-1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93Zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39Z'],
      mobile: ['0 0 1000 1500', 'M 187 0 L 813 0 C 916.277 0 1000 83.723 1000 187 L 1000 1313 C 1000 1416.277 916.277 1500 813 1500 L 187 1500 C 83.723 1500 0 1416.277 0 1313 L 0 187 C 0 83.723 83.723 0 187 0 Z M 125 1000 L 875 1000 L 875 250 L 125 250 Z M 500 1125 C 430.964 1125 375 1180.964 375 1250 C 375 1319.036 430.964 1375 500 1375 C 569.036 1375 625 1319.036 625 1250 C 625 1180.964 569.036 1125 500 1125 Z'],
      embedded: ['0 0 50 50', 'M14.8 2.7 9 3.1V47h3.3c1.7 0 6.2.3 10 .7l6.7.6V2l-4.2.2c-2.4.1-6.9.3-10 .5zm1.8 6.4c1 1.7-1.3 3.6-2.7 2.2C12.7 10.1 13.5 8 15 8c.5 0 1.2.5 1.6 1.1zM16 33c0 6-.4 10-1 10s-1-4-1-10 .4-10 1-10 1 4 1 10zm15-8v23.3l3.8-.7c2-.3 4.7-.6 6-.6H43V3h-2.2c-1.3 0-4-.3-6-.6L31 1.7V25z'],
    };
    const PLAT_NAME = { desktop: 'Компьютер', web: 'Браузер', mobile: 'Телефон', embedded: 'Консоль', vr: 'VR' };
    const ST_COLOR = { online: '#23a55a', idle: '#f0b232', dnd: '#f23f43', streaming: '#593695' };
    const ST_NAME = { online: 'в сети', idle: 'неактивен', dnd: 'не беспокоить', streaming: 'стримит' };
    let PresenceStore = null, SessionsStore = null;
    if (CD.addStyle) CD.addStyle('crystal-platforms', '.cd-pi{display:inline-flex;gap:2px;align-items:center;vertical-align:middle;margin:0 4px;position:relative;top:-1px}.cd-pi svg{display:block}');
    function platStatuses(id) {
      try {
        if (id === meId && SessionsStore && typeof SessionsStore.getSessions === 'function') {
          const out = {};
          for (const ses of Object.values(SessionsStore.getSessions() || {})) {
            const c = ses && ses.clientInfo && ses.clientInfo.client;
            if (c && c !== 'unknown' && (!out[c] || ses.status === 'online')) out[c] = ses.status;
          }
          if (Object.keys(out).length) return out;
        }
        if (!PresenceStore) return null;
        if (typeof PresenceStore.getClientStatus === 'function') return PresenceStore.getClientStatus(id) || null;
        const st = PresenceStore.getState && PresenceStore.getState();
        return (st && st.clientStatuses && st.clientStatuses[id]) || null;
      } catch { return null; }
    }
    function platEl(stat, small) {
      const box = document.createElement('span');
      box.className = 'cd-pi';
      for (const [plat, status] of Object.entries(stat)) {
        const ic = PLAT_ICONS[plat] || PLAT_ICONS.desktop, sz = small ? 15 : 18;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', ic[0]); svg.setAttribute('width', plat === 'mobile' ? sz * 0.7 : sz); svg.setAttribute('height', sz);
        svg.setAttribute('fill', ST_COLOR[status] || '#80848e');
        const t = document.createElementNS('http://www.w3.org/2000/svg', 'title'); t.textContent = (PLAT_NAME[plat] || plat) + ' — ' + (ST_NAME[status] || status);
        const pth = document.createElementNS('http://www.w3.org/2000/svg', 'path'); pth.setAttribute('d', ic[1]);
        svg.append(t, pth); box.append(svg);
      }
      return box;
    }
    // id пользователя берём из внутренних данных React у элемента (так делают и другие моды)
    function fiberUserId(node) {
      try {
        const k = Object.keys(node).find((x) => x.startsWith('__reactFiber$'));
        let f = k && node[k];
        for (let i = 0; f && i < 25; i++, f = f.return) {
          const p = f.memoizedProps;
          if (!p) continue;
          const u = p.user || (p.message && p.message.author) || p.author;
          if (u && typeof u.id === 'string' && /^\d{5,22}$/.test(u.id)) return u.bot ? '' : u.id;
          const uid = p.userId || (p.displayProfile && p.displayProfile.userId);
          if (typeof uid === 'string' && /^\d{5,22}$/.test(uid)) return uid;
        }
      } catch {}
      return '';
    }
    // [где искать, маленькие значки, куда вставить]
    const PLAT_TARGETS = [
      ['[class*="member__"] [class*="nameAndDecorators"], [class*="member_"] [class*="nameAndDecorators"]', true, 'after'],
      ['h3[class*="header"] [class*="username_"]', false, 'after'],
      // мини-профиль (клик по аватарке) и полный профиль: значки устройств первыми в строке значков
      ['[class*="badgeList"]', false, 'prepend'],
      // список личных сообщений слева
      ['a[href^="/channels/@me/"] [class*="nameAndDecorators"], a[href^="/channels/@me/"] [class*="name__"]', true, 'after'],
    ];
    function platOne(node, small, mode) {
      if (node.closest('.cd-pi, #ec-root, #ec-set-panel')) return;
      if (/name__/.test(node.className) && node.parentElement && node.parentElement.closest('[class*="nameAndDecorators"]')) return; // уже есть значки у родителя
      const id = fiberUserId(node); // не кешируем: Discord переиспользует строки списка для разных людей
      const old = mode === 'prepend' ? node.querySelector(':scope > .cd-pi') : node.parentNode && node.parentNode.querySelector(':scope > .cd-pi');
      const stat = S.platforms !== false && id ? platStatuses(id) : null;
      const sig = stat ? JSON.stringify(stat) : '';
      const key = id + '|' + sig;
      if (node.dataset.cdpi === key && (!sig || old)) return;
      node.dataset.cdpi = key;
      if (old) old.remove();
      if (sig && Object.keys(stat).length) { const e = platEl(stat, small); if (mode === 'prepend') node.prepend(e); else node.after(e); }
    }
    let platPending = false;
    function platScan(all) {
      if (platPending && !all) return;
      platPending = true;
      setTimeout(() => {
        platPending = false;
        if (document.hidden) return;
        const done = new Set();
        for (const [sel, small, mode] of PLAT_TARGETS) document.querySelectorAll(sel).forEach((n) => { if (!done.has(n)) { done.add(n); platOne(n, small, mode); } });
        try { vipScan(); } catch (e) { log('VIP-значки', e); }
      }, all ? 0 : 400);
    }
    function platStart() {
      PresenceStore = findStore('PresenceStore');
      SessionsStore = findStore('SessionsStore');
      try { PresenceStore && PresenceStore.addChangeListener && PresenceStore.addChangeListener(() => platScan(false)); } catch {}
      try {
        new MutationObserver((muts) => { for (const m of muts) if (m.addedNodes.length) { platScan(false); return; } })
          .observe(document.body || document.documentElement, { childList: true, subtree: true });
      } catch {}
      platScan(true);
      log('значки устройств: присутствие', !!PresenceStore, 'сессии', !!SessionsStore);
    }

    // ---------- VIP-значок возле ника ----------
    // Список VIP приходит с сервера косметики (переменная VIP_IDS на Render), id человека берём так же, как для значков устройств.
    let vipIds = new Set();
    let badgeBan = new Set();
    // Владелец мода: значок Owner зашит в мод, поэтому его видят все, у кого стоит CrystalDiscord.
    const OWNER_IDS = new Set(['1155488376045195285']);
    // Администраторы: значок Admin тоже зашит в мод, не выключается и виден всем.
    const ADMIN_IDS = new Set(['847876903917453343']);
    if (CD.addStyle) CD.addStyle('crystal-vip', '.cd-rank{display:inline-flex;align-items:center;gap:3px;margin:0 2px 0 5px;vertical-align:middle;position:relative;top:-1px;flex:0 0 auto;user-select:none;cursor:default}'
      + '.cd-vip,.cd-owner,.cd-admin{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;height:20px;border:2px solid transparent;color:#fff;font:800 6.5px/1 system-ui,sans-serif;letter-spacing:.2px;white-space:nowrap}'
      + '.cd-vip{width:20px;border-radius:50%;background:linear-gradient(#130b20,#130b20) padding-box,conic-gradient(from 200deg,#9b7bf0,#c4b2ff,#efe9ff,#c4b2ff,#9b7bf0) border-box;box-shadow:0 0 6px #9b7bf080;text-shadow:0 0 3px #c4b2ff}'
      + '.cd-owner{padding:0 6px 0 5px;gap:3px;border-radius:10px;font-size:7.5px;letter-spacing:.6px;color:#ffe9a8;background:linear-gradient(#161004,#161004) padding-box,linear-gradient(110deg,#a8741a,#ffd76a 35%,#fff6d0 50%,#ffd76a 65%,#a8741a) border-box;background-size:100% 100%,250% 100%;box-shadow:0 0 7px #ffc83d70;text-shadow:0 0 4px #ffc83d;animation:cd-owner-shine 3.2s linear infinite}'
      + '.cd-admin{padding:0 6px 0 5px;gap:3px;border-radius:10px;font-size:7.5px;letter-spacing:.6px;color:#c9ffd9;background:linear-gradient(#04140a,#04140a) padding-box,linear-gradient(110deg,#127a3a,#3ddc78 35%,#d6ffe3 50%,#3ddc78 65%,#127a3a) border-box;background-size:100% 100%,250% 100%;box-shadow:0 0 7px #2ee06a70;text-shadow:0 0 4px #2ee06a;animation:cd-owner-shine 3.2s linear infinite}'
      + '.cd-admin svg{width:9px;height:9px;fill:#3ddc78;filter:drop-shadow(0 0 2px #2ee06a)}'
      + '.cd-owner svg{width:9px;height:9px;fill:#ffd76a;filter:drop-shadow(0 0 2px #ffc83d)}'
      + '@keyframes cd-owner-shine{from{background-position:0 0,100% 0}to{background-position:0 0,-150% 0}}'
      + '.cd-rank.big .cd-vip{width:26px;height:26px;font-size:8.5px;border-width:2.5px}.cd-rank.big .cd-owner{height:24px;font-size:9px;padding:0 8px 0 7px;border-radius:12px}.cd-rank.big .cd-owner svg{width:11px;height:11px}.cd-rank.big .cd-admin{height:24px;font-size:9px;padding:0 8px 0 7px;border-radius:12px}.cd-rank.big .cd-admin svg{width:11px;height:11px}');
    // [где искать, большой значок, чей id: '' — из React, 'me' — свой]
    const VIP_TARGETS = [
      ['h3[class*="header"] [class*="username_"]', false, ''],
      ['[class*="member__"] [class*="nameAndDecorators"] > :first-child, [class*="member_"] [class*="nameAndDecorators"] > :first-child', false, ''],
      ['a[href^="/channels/@me/"] [class*="nameAndDecorators"] > :first-child', false, ''],
      ['section[class*="panels"] [class*="panelTitleContainer"] > :first-child', false, 'me'],
      ['[class*="userPopout"] h1[class*="nickname"], [class*="user-profile-popout"] h1, [class*="userProfileOuter"] h1[class*="nickname"], [class*="userProfileModal"] h1[class*="nickname"]', true, ''],
    ];
    // Owner показывается всегда и не выключается; переключатель скрывает только значки VIP.
    // Свой значок VIP человек может выключить сам: тогда его не видит никто.
    const vipHiddenBy = (id) => (id === meId ? !!S.me.vipHidden : !!(others.get(id) || {}).vipHidden);
    const rankOf = (id) => (!id ? '' : (OWNER_IDS.has(id) ? 'o' : '') + (ADMIN_IDS.has(id) ? 'a' : '') + (S.vipBadges !== false && vipIds.has(id) && !vipHiddenBy(id) ? 'v' : ''));
    function rankEl(id, rank, big) {
      const box = document.createElement('span');
      box.className = 'cd-rank' + (big ? ' big' : '');
      box.dataset.rank = id + ':' + rank;
      if (rank.includes('o')) {
        const o = document.createElement('span');
        o.className = 'cd-owner'; o.title = 'Владелец CrystalDiscord';
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24');
        const pth = document.createElementNS('http://www.w3.org/2000/svg', 'path'); pth.setAttribute('d', 'M2 7l5 4 5-7 5 7 5-4-2 12H4L2 7zm2 14h16v2H4v-2z');
        svg.append(pth); o.append(svg, 'OWNER'); box.append(o);
      }
      if (rank.includes('a')) {
        const a = document.createElement('span');
        a.className = 'cd-admin'; a.title = 'Администратор CrystalDiscord';
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24');
        const pth = document.createElementNS('http://www.w3.org/2000/svg', 'path'); pth.setAttribute('d', 'M12 1l9 4v6c0 5.6-3.8 10.7-9 12-5.2-1.3-9-6.4-9-12V5l9-4zm-1.2 14.6l6.4-6.4-1.4-1.4-5 5-2.4-2.4-1.4 1.4 3.8 3.8z');
        svg.append(pth); a.append(svg, 'ADMIN'); box.append(a);
      }
      if (rank.includes('v')) { const v = document.createElement('span'); v.className = 'cd-vip'; v.title = 'CrystalDiscord VIP'; v.textContent = 'VIP'; box.append(v); }
      return box;
    }
    function vipOne(node, big, who) {
      if (node.closest('.cd-rank, .cd-pi, #ec-root, #ec-set-panel')) return;
      const id = who === 'me' ? meId : fiberUserId(node); // не кешируем: Discord переиспользует строки списка
      const rank = rankOf(id);
      const want = rank ? id + ':' + rank : '';
      const old = node.parentNode && node.parentNode.querySelector(':scope > .cd-rank');
      if ((old ? old.dataset.rank : '') === want) return;
      if (old) old.remove();
      if (want) node.after(rankEl(id, rank, big));
    }
    function vipScan(all) {
      if (document.hidden && !all) return;
      const done = new Set();
      VIP_TARGETS.forEach(([sel, big, who], ti) => {
        let list; try { list = document.querySelectorAll(sel); } catch { return; }
        list.forEach((n) => { if (!done.has(n)) { done.add(n); vipOne(n, big, who); if (ti === 1 || ti === 2) { try { plateOne(n); } catch {} } } });
      });
    }
    // Табличка имени у других пользователей мода (список участников и личные сообщения).
    // Discord рисует таблички в этих списках не из подменённого пользователя, поэтому рисуем её сами,
    // если у строки нет настоящей таблички Discord.
    if (CD.addStyle) CD.addStyle('crystal-plate', '.cd-np-host{isolation:isolate}'
      + '.cd-np{position:absolute;inset:0;z-index:-1;pointer-events:none;overflow:hidden;border-radius:inherit}'
      + '.cd-np img,.cd-np video{position:absolute;right:0;top:0;height:100%;width:100%;object-fit:cover;object-position:right center;-webkit-mask-image:linear-gradient(to left,#000 55%,transparent 100%);mask-image:linear-gradient(to left,#000 55%,transparent 100%)}'
      + '.cd-np video{opacity:0;transition:opacity .15s}.cd-np-host:hover .cd-np video{opacity:1}');
    const NATIVE_NP = 'img[src*="/collectibles/nameplates/"]:not(.cd-np *), video[src*="/collectibles/nameplates/"]:not(.cd-np *), [style*="/collectibles/nameplates/"]:not(.cd-np)';
    function plateOne(node) {
      const row = node.closest('[class*="member__"], [class*="member_"], [class*="interactive_"], a[href^="/channels/@me/"]');
      if (!row) return;
      const id = fiberUserId(node);
      const d = id && dataFor(id);
      const asset = d && d.plate && d.plate.asset ? d.plate.asset : '';
      const old = row.querySelector(':scope > .cd-np');
      const want = asset ? id + ':' + asset : '';
      if (want && row.querySelector(NATIVE_NP)) { if (old) old.remove(); return; } // Discord уже рисует табличку сам
      if ((old ? old.dataset.np : '') === want) return;
      if (old) old.remove();
      if (!want) return;
      const box = document.createElement('div'); box.className = 'cd-np'; box.dataset.np = want;
      const img = document.createElement('img'); img.src = CDN + '/assets/collectibles/' + asset + 'static.png'; img.alt = '';
      const vid = document.createElement('video'); vid.muted = true; vid.loop = true; vid.playsInline = true; vid.preload = 'none';
      vid.src = CDN + '/assets/collectibles/' + asset + 'asset.webm';
      box.append(img, vid);
      if (getComputedStyle(row).position === 'static') row.style.position = 'relative';
      row.classList.add('cd-np-host');
      if (!row.dataset.cdnpl) {
        row.dataset.cdnpl = '1';
        const v = () => row.querySelector(':scope > .cd-np video');
        row.addEventListener('mouseenter', () => { const x = v(); if (x) x.play().catch(() => {}); });
        row.addEventListener('mouseleave', () => { const x = v(); if (x) x.pause(); });
      }
      row.prepend(box);
    }
    function setBadges(on) { S.vipBadges = !!on; persist(); vipScan(true); render(); }
    function setMyVip(on) { setMe({ vipHidden: on ? null : true }); vipScan(true); }

    // Идёт ли сейчас трансляция экрана/игры (Go Live) или включена камера: тогда фоновый режим ничего не трогает,
    // иначе зрители перестают видеть картинку (захват и кодирование видео работают в процессах Discord).
    let streamStores = null;
    window.__crystalStreaming = () => {
      try {
        if (!streamStores) streamStores = { app: findStore('ApplicationStreamingStore'), media: findStore('MediaEngineStore') };
        const a = streamStores.app;
        if (a) {
          if (typeof a.getCurrentUserActiveStream === 'function' && a.getCurrentUserActiveStream()) return true;
          if (typeof a.getAllActiveStreams === 'function' && meId && a.getAllActiveStreams().some((x) => x && String(x.ownerId) === meId)) return true;
        }
        const m = streamStores.media;
        if (m && typeof m.isVideoEnabled === 'function' && m.isVideoEnabled()) return true;
      } catch {}
      return false;
    };

    window.__crystalRC = {
      mountProfile(id) { pfHost = document.getElementById(id); renderProfile(); },
      setRpc(on) { rpcWanted = !!on; applyRpc(); },
      isVip() { return isVip; },
      setBadges(on) { setBadges(on); },
      myVip() { return !S.me.vipHidden; },
      setMyVip(on) { setMyVip(!!on); },
      mount(id) {
        host = document.getElementById(id);
        if (!cat.loaded && !cat.loading) loadCatalog();
        render();
      },
    };

    // Запуск: ждём, пока Discord загрузит свои модули и аккаунт
    let tries = 0;
    (function boot() {
      try {
        UserStore = UserStore || findStore('UserStore');
        const cur = UserStore && raw(UserStore, 'getCurrentUser').call(UserStore);
        if (!cur) {
          if (++tries < 90) { setTimeout(boot, 2000); return; }
          bootError = 'Не нашёл модули Discord: косметика не работает в этой версии Discord.';
          log(bootError, 'загрузчиков', runtimes().length, (window.__crystalWreqs || []).map((r) => Object.keys(r.m || {}).length + '/' + Object.keys(r.c || {}).length).join(','));
          render(); return;
        }
        meId = cur.id;
        ProfileStore = findStore('UserProfileStore');
        MessageStore = findStore('MessageStore');
        wrap(UserStore, 'getUser', (r) => fresh(patchUser(r)));
        wrap(UserStore, 'getCurrentUser', (r) => fresh(patchUser(r)));
        if (ProfileStore) wrap(ProfileStore, 'getUserProfile', (r, a) => patchProfile(r, a[0]));
        if (MessageStore) wrap(MessageStore, 'getMessages', (r) => { try { r && typeof r.forEach === 'function' && r.forEach((m) => m && m.author && patchUser(m.author)); } catch {} return r; });
        ready = true;
        try { platStart(); } catch (e) { log('значки устройств', e); }
        refresh(); render();
        applyRpc();
        log('готово: загрузчиков', runtimes().length, 'профиль', !!ProfileStore, 'сообщения', !!MessageStore, 'запросы', !!findRest());
        pull(); pushSoon();
        setInterval(pull, 120000);
        setTimeout(() => { if (!cat.loaded && !cat.loading) loadCatalog(); }, 3000); // каталог загружается сразу при запуске Discord
      } catch (e) { bootError = 'Ошибка запуска косметики: ' + ((e && e.message) || e); log(e); render(); }
    })();
  }

  let isVip = false;
  let myVipOn = true;
  try { myVipOn = !((((cfg.pluginData || {}).RealCosmetics || {}).me || {}).vipHidden); } catch {}
  function refreshVip() {
    try {
      webFrame.executeJavaScript('window.__crystalRC?[window.__crystalRC.isVip(),window.__crystalRC.myVip?window.__crystalRC.myVip():true]:[false,true]').then((r) => {
        const v = !!(r && r[0]), mine = !(r && r[1] === false);
        if (isVip !== v || myVipOn !== mine) { isVip = v; myVipOn = mine; render(); }
      }).catch(() => {});
    } catch {}
  }
  setInterval(refreshVip, 30000);
  setTimeout(refreshVip, 8000);

  function setRpc(on) {
    try { webFrame.executeJavaScript('window.__crystalRC&&window.__crystalRC.setRpc(' + (on ? 'true' : 'false') + ')').catch(() => {}); } catch {}
  }

  function tabCosmetics() {
    const id = 'ec-rc-host';
    const host = h('div', { id });
    setTimeout(() => { try { webFrame.executeJavaScript('window.__crystalRC&&window.__crystalRC.mount(' + JSON.stringify(id) + ')').catch(() => {}); } catch {} }, 0);
    return [
      h('h2', {}, labelOf('cosmetics')),
      h('p', { class: 'ec-sub' }, 'Настоящая косметика из магазина Discord: украшения аватара, таблички имени, эффекты профиля, значки и стиль ника. Видна тебе и друзьям с CrystalDiscord.'),
      host,
      h('div', { class: 'ec-note' }, 'Это визуальная подмена: на аккаунте ничего не покупается и не меняется. Каталог загружается обычным запросом твоего Discord к магазину, только на чтение.'),
    ];
  }

  // ---------- Кристалл в верхней панели (по умолчанию виден везде; cfg.gemAlways=false вернёт показ только на главной) ----------
  function isHome() {
    // Главная / друзья: /channels/@me без id личного чата; также магазин и библиотека не показываем
    return /^\/channels\/@me\/?$/.test(location.pathname);
  }

  function mountGem() {
    const gem = h('div', { id: 'ec-gem', title: 'CrystalDiscord' }, h('img', { src: CRYSTAL_IMG, alt: 'CrystalDiscord' }));
    gem.addEventListener('click', (e) => { e.stopPropagation(); toggleOverlay(); });
    document.body.append(gem);
    let last = null;
    const tick = () => {
      if (document.hidden) return; // свёрнутому окну проверка не нужна
      const show = (cfg.gemAlways !== false || isHome()) && !!document.querySelector('[class*="sidebar"]');
      if (show !== last) { gem.classList.toggle('show', show); last = show; }
    };
    tick();
    setInterval(tick, 1000); // Discord меняет адрес без перезагрузки страницы, поэтому проверяем по таймеру (раз в секунду хватает)
  }

  function mountUI() {
    setStyle('ui', PANEL_CSS);
    sideEl = h('div', { class: 'ec-side' });
    mainEl = h('div', { class: 'ec-main' });
    rootEl = h('div', { id: 'ec-root' }, h('div', { class: 'ec-win' }, sideEl, mainEl));
    watchLang(rootEl);
    rootEl.addEventListener('mousedown', (e) => { if (e.target === rootEl) rootEl.classList.remove('open'); });
    const open = toggleOverlay;
    document.body.append(rootEl);
    document.addEventListener('click', onViewClick, true);
    document.addEventListener('click', onToolClick, true);
    mountGem();
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyE') { e.preventDefault(); open(); }
      else if (e.key === 'Escape') { rootEl.classList.remove('open'); closeLightbox(); }
    }, true);
  }

  // ---------- Старт ----------
  const whenDom = (fn) => (document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', fn, { once: true }) : fn());

  const L = (m) => { try { ipcRenderer.send('crystaldiscord:log', m); } catch {} };
  const withTimeout = (pr, ms) => Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + ms + 'ms')), ms))]);
  window.addEventListener('unhandledrejection', (e) => L('unhandled rejection: ' + (e.reason && e.reason.stack || e.reason)));

  (async function init() {
    L('init: start, readyState=' + document.readyState);
    try { cfg = merge(DEFAULTS, (await withTimeout(ipcRenderer.invoke('crystaldiscord:get-config'), 3000)) || {}); L('init: config loaded'); }
    catch (e) { L('init: config failed: ' + (e && e.message)); }
    if (cfg.cos) { delete cfg.cos; save(); } // старая самодельная косметика больше не используется
    await loadThemes();
    setTimeout(() => { repairCatalogThemes().catch(() => {}); }, 8000);
    try { applyStyles(); } catch (e) { L('init: applyStyles failed: ' + (e && e.stack)); }
    whenDom(async () => {
      L('dom ready, body=' + !!document.body);
      try { applyStyles(); } catch (e) { L('dom applyStyles failed: ' + (e && e.message)); }
      try { webFrame.executeJavaScript('(' + readAllMain.toString() + ')()').catch((e) => L('readAll inject failed: ' + (e && e.message))); } catch (e) { L('readAll inject failed: ' + (e && e.message)); }
      try { webFrame.executeJavaScript('(' + realCosMain.toString() + ')()').then(() => setRpc(cfg.rpc !== false)).catch((e) => L('cosmetics inject failed: ' + (e && e.message))); } catch (e) { L('cosmetics inject failed: ' + (e && e.message)); }
      setTimeout(refreshDeep, 3500); setTimeout(refreshDeep, 9000); setTimeout(refreshDeep, 20000);
      try { mountUI(); L('mountUI ok'); } catch (e) { L('mountUI FAILED: ' + (e && e.stack || e)); return; }
      try { startSettingsWatcher(); L('settings watcher ok'); } catch (e) { L('settings watcher FAILED: ' + (e && e.stack || e)); }
      try { plugins = (await withTimeout(ipcRenderer.invoke('crystaldiscord:get-plugins'), 3000)).map(parsePlugin); } catch (e) { L('plugins failed: ' + (e && e.message)); }
      for (const p of plugins) if (BUILTIN_PLUGINS_ON.includes(p.file) && cfg.plugins[p.file] === undefined) { cfg.plugins[p.file] = true; save(); }
      for (const p of plugins) if (!cfg.safeMode && cfg.plugins[p.file]) runPlugin(p);
      // Встроенные плагины мода (например, NitroBypass) ставятся один раз и включаются по умолчанию
      ipcRenderer.invoke('crystaldiscord:install-builtin-plugins').then(async () => {
        const list = await ipcRenderer.invoke('crystaldiscord:get-plugins').catch(() => null);
        if (!Array.isArray(list)) return;
        for (const raw of list) {
          if (plugins.some((x) => x.file === raw.file)) continue;
          const p = parsePlugin(raw); plugins.push(p);
          if (BUILTIN_PLUGINS_ON.includes(p.file) && cfg.plugins[p.file] === undefined) { cfg.plugins[p.file] = true; save(); }
          if (!cfg.safeMode && cfg.plugins[p.file]) runPlugin(p);
        }
      }).catch(() => {});
      if (cfg.autoCheck && cfg.updateUrl) checkUpdate().then(() => render()).catch(() => {});
      setTimeout(() => {
        const g = document.getElementById('ec-gem');
        const r = g && g.getBoundingClientRect();
        L('state: path=' + location.pathname + ' gem=' + !!g + ' shown=' + (g && g.classList.contains('show')) +
          ' rect=' + (r ? [r.x, r.y, r.width, r.height].map(Math.round).join(',') : 'none') +
          ' sidebar=' + !!document.querySelector('[class*="sidebar"]') + ' root=' + !!document.getElementById('ec-root'));
      }, 4000);
    });
  })();
})();
