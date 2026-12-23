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
      if (typeof originalFactory !== 'function') return originalFactory;
      if (!patches.length) return expose(moduleId, originalFactory);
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
      return expose(moduleId, patchedFactory);
    }

    const COMPAT = CFG.__compat || {};
    VC.compat = !!COMPAT.on;
    VC.declarations = !!COMPAT.declarations;
    VC.listeners = new Set();
    const parseDeclarations = COMPAT.declarations ? (0, eval)(CFG.__parser) : null;
    function withDeclarations(moduleId, factory) {
      let text = String(factory);
      const head = /^(.*?)\(/.exec(text);
      if (head && head[1] && !head[1].includes('=>') && !/^function\b/.test(head[1])) text = 'function' + text.slice(head[1].length);
      const start = text.startsWith('(') || text.startsWith('function') ? text.indexOf('{', text.indexOf(')')) + 1 : 0;
      if (!start) return factory;
      const names = [...new Set(parseDeclarations(text))].filter((name) => /^[\w$]+$/.test(name) && name !== 'arguments');
      const fields = names.map((name) => 'get ' + name + '(){return ' + name + '},set ' + name + '(_v){' + name + '=_v}').join(',');
      const arg = (/^(?:function)?\s*[\w$]*\(\s*([\w$]+)/.exec(text) || [])[1];
      if (!arg) return factory;
      return (0, eval)('0,' + text.slice(0, start) + arg + '.declarations=Object.seal({__proto__:null,' + fields + '});' + text.slice(start) + '\n//# sourceURL=file:///WebpackModule' + String(moduleId));
    }
    function expose(moduleId, factory) {
      if (!VC.compat || typeof factory !== 'function' || factory.__crystalWrapped) return factory;
      let real = null;
      const wrapped = function (module, exports, require) {
        if (!real) {
          real = factory;
          if (parseDeclarations) { try { real = withDeclarations(moduleId, factory); } catch (e) { say('объявления модуля ' + String(moduleId) + ' не прочитаны: ' + (e && e.message)); } }
        }
        try { return real.call(this, module, exports, require); }
        finally { for (const listener of VC.listeners) { try { listener(module); } catch {} } }
      };
      wrapped.toString = () => String(factory);
      wrapped.__crystalWrapped = true;
      return wrapped;
    }
    function openExports(instance) {
      if (!VC.compat) return;
      let original = instance.d;
      const opened = function (exports, ...rest) {
        const draft = {};
        original.call(this, draft, ...rest);
        for (const key of Reflect.ownKeys(draft)) {
          if (Object.hasOwn(exports, key)) continue;
          const field = Object.getOwnPropertyDescriptor(draft, key);
          if (field.get) {
            const read = field.get;
            let changed = false, value;
            Object.defineProperty(exports, key, { enumerable: field.enumerable, configurable: true, get: () => (changed ? value : read()), set: (v) => { changed = true; value = v; } });
          } else Object.defineProperty(exports, key, { ...field, configurable: true, writable: true });
        }
      };
      Object.defineProperty(instance, 'd', { configurable: true, enumerable: true, get: () => (typeof original === 'function' ? opened : undefined), set(v) { original = v; } });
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
            openExports(instance);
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
      openExports(r);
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
  let compatBoot = {};
  const BD_PARSER = "(function(){\"use strict\";var x=(()=>{var h=Object.defineProperty;var E=Object.getOwnPropertyDescriptor;var w=Object.getOwnPropertyNames;var D=Object.prototype.hasOwnProperty;var P=(e,c)=>{for(var r in c)h(e,r,{get:c[r],enumerable:!0})},Q=(e,c,r,n)=>{if(c&&typeof c==\"object\"||typeof c==\"function\")for(let s of w(c))!D.call(e,s)&&s!==r&&h(e,s,{get:()=>c[s],enumerable:!(n=E(c,s))||n.enumerable});return e};var Z=e=>Q(h({},\"__esModule\",{value:!0}),e);var v={};P(v,{default:()=>p});var L=[\"function \",\"async function \",\"class \"],W=[\"let\",\"var\",\"const\"];function p(e,c=1){let r=0,n=!1,s=0,a=[];for(let t=0;t<e.length;t++){let i=e.charCodeAt(t);e:switch(i){case 123:case 40:case 91:r++;break;case 125:case 41:case 93:r--,r>=c&&r<c+s&&(s=r-c);break;case 34:case 39:t=B(e,t+1,i);break;case 96:t=A(e,t+1);break;case 47:{let l=e.charCodeAt(t-1);(!u(l)||e.startsWith(\"return\",t-6))&&l!==41&&l!==93&&(t=b(e,t+1));break}default:{if(r<c||r>c+s)break;if(!n){for(let l of L){if(!e.startsWith(l,t))continue;let o=e.charCodeAt(t-1);if(o===61||o===33)continue;let[f]=k(e,t+l.length);a.push(f),t+=f.length+l.length-1;break e}for(let l of W){if(!e.startsWith(l,t))continue;let o=e.charCodeAt(t+l.length);if(o===32)t++;else if(o!==123&&o!==91)continue;let[f,C,O]=k(e,t+l.length);r+=C,s+=C,a.push(f),t+=l.length+O-1,n=!0;break e}break}if(i===59){n=!1;break}if(i===44){let[l,o,f]=k(e,t+1);r+=o,s+=o,a.push(l),t+=f}}}}return a}function k(e,c){let r=c,n=0,s=!0;for(let a=c;a<e.length;a++){let t=e.charCodeAt(a);if(s&&(t===123||t===91))n++,c=a+1;else if(s=!1,t===58)c=a+1,s=!0;else if(e.startsWith(\"...\",a))c=a+3,a+=2;else if(!u(t))return[e.slice(c,a),n,a-r]}return[e.slice(c),0,e.length-r]}function B(e,c,r){let n=!1;for(let s=c;s<e.length;s++){let a=e.charCodeAt(s);if(a===r&&!n)return s;a===92?n=!n:n=!1}return e.length}function b(e,c){let r=!1,n=!1;for(let s=c;s<e.length;s++){let a=e.charCodeAt(s);if(r)a===93&&!n&&(r=!1);else{if(a===47&&!n)return s;a===91&&!n&&(r=!0)}a===92?n=!n:n=!1}return e.length}function A(e,c){let r=0,n=0,s=!1;for(let a=c;a<e.length;a++){let t=e.charCodeAt(a);if(r===0){if(t===96&&!s)return a;t===123&&n===36&&!s&&r++,t===92?s=!s:t!==36&&(s=!1)}else switch(t){case 123:r++;break;case 125:r--;break;case 34:case 39:a=B(e,a+1,t);break;case 96:a=A(e,a+1);break;case 47:{let i=e.charCodeAt(a-1);(!u(i)||e.startsWith(\"return\",a-6))&&i!==41&&i!==93&&(a=b(e,a+1));break}}n=t}return e.length}function u(e){return e>=97&&e<=122||e>=65&&e<=90||e>=48&&e<=57||e===95||e===36}return Z(v);})();\nreturn x.default})()";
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
    if (vcCfg.__compat && vcCfg.__compat.declarations) vcCfg.__parser = BD_PARSER;
    compatBoot = vcCfg.__compat || {};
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
  const VERSION = '1.44.3';
  const BD_RUNTIME = "(function(__CRYSTAL__){(()=>{var __create=Object.create;var __defProp=Object.defineProperty;var __getOwnPropDesc=Object.getOwnPropertyDescriptor;var __getOwnPropNames=Object.getOwnPropertyNames;var __getProtoOf=Object.getPrototypeOf,__hasOwnProp=Object.prototype.hasOwnProperty;var __esm=(fn,res)=>function(){return fn&&(res=(0,fn[__getOwnPropNames(fn)[0]])(fn=0)),res};var __commonJS=(cb,mod)=>function(){return mod||(0,cb[__getOwnPropNames(cb)[0]])((mod={exports:{}}).exports,mod),mod.exports};var __export=(target,all)=>{for(var name in all)__defProp(target,name,{get:all[name],enumerable:!0})},__copyProps=(to,from,except,desc)=>{if(from&&typeof from==\"object\"||typeof from==\"function\")for(let key of __getOwnPropNames(from))!__hasOwnProp.call(to,key)&&key!==except&&__defProp(to,key,{get:()=>from[key],enumerable:!(desc=__getOwnPropDesc(from,key))||desc.enumerable});return to};var __toESM=(mod,isNodeMode,target)=>(target=mod!=null?__create(__getProtoOf(mod)):{},__copyProps(isNodeMode||!mod||!mod.__esModule?__defProp(target,\"default\",{value:mod,enumerable:!0}):target,mod));var require_base64_js=__commonJS({\"node_modules/base64-js/index.js\"(exports){\"use strict\";init_buffer_global();exports.byteLength=byteLength;exports.toByteArray=toByteArray;exports.fromByteArray=fromByteArray;var lookup=[],revLookup=[],Arr=typeof Uint8Array<\"u\"?Uint8Array:Array,code=\"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/\";for(i=0,len=code.length;i<len;++i)lookup[i]=code[i],revLookup[code.charCodeAt(i)]=i;var i,len;revLookup[45]=62;revLookup[95]=63;function getLens(b64){var len2=b64.length;if(len2%4>0)throw new Error(\"Invalid string. Length must be a multiple of 4\");var validLen=b64.indexOf(\"=\");validLen===-1&&(validLen=len2);var placeHoldersLen=validLen===len2?0:4-validLen%4;return[validLen,placeHoldersLen]}function byteLength(b64){var lens=getLens(b64),validLen=lens[0],placeHoldersLen=lens[1];return(validLen+placeHoldersLen)*3/4-placeHoldersLen}function _byteLength(b64,validLen,placeHoldersLen){return(validLen+placeHoldersLen)*3/4-placeHoldersLen}function toByteArray(b64){var tmp,lens=getLens(b64),validLen=lens[0],placeHoldersLen=lens[1],arr=new Arr(_byteLength(b64,validLen,placeHoldersLen)),curByte=0,len2=placeHoldersLen>0?validLen-4:validLen,i2;for(i2=0;i2<len2;i2+=4)tmp=revLookup[b64.charCodeAt(i2)]<<18|revLookup[b64.charCodeAt(i2+1)]<<12|revLookup[b64.charCodeAt(i2+2)]<<6|revLookup[b64.charCodeAt(i2+3)],arr[curByte++]=tmp>>16&255,arr[curByte++]=tmp>>8&255,arr[curByte++]=tmp&255;return placeHoldersLen===2&&(tmp=revLookup[b64.charCodeAt(i2)]<<2|revLookup[b64.charCodeAt(i2+1)]>>4,arr[curByte++]=tmp&255),placeHoldersLen===1&&(tmp=revLookup[b64.charCodeAt(i2)]<<10|revLookup[b64.charCodeAt(i2+1)]<<4|revLookup[b64.charCodeAt(i2+2)]>>2,arr[curByte++]=tmp>>8&255,arr[curByte++]=tmp&255),arr}function tripletToBase64(num){return lookup[num>>18&63]+lookup[num>>12&63]+lookup[num>>6&63]+lookup[num&63]}function encodeChunk(uint8,start2,end){for(var tmp,output=[],i2=start2;i2<end;i2+=3)tmp=(uint8[i2]<<16&16711680)+(uint8[i2+1]<<8&65280)+(uint8[i2+2]&255),output.push(tripletToBase64(tmp));return output.join(\"\")}function fromByteArray(uint8){for(var tmp,len2=uint8.length,extraBytes=len2%3,parts=[],maxChunkLength=16383,i2=0,len22=len2-extraBytes;i2<len22;i2+=maxChunkLength)parts.push(encodeChunk(uint8,i2,i2+maxChunkLength>len22?len22:i2+maxChunkLength));return extraBytes===1?(tmp=uint8[len2-1],parts.push(lookup[tmp>>2]+lookup[tmp<<4&63]+\"==\")):extraBytes===2&&(tmp=(uint8[len2-2]<<8)+uint8[len2-1],parts.push(lookup[tmp>>10]+lookup[tmp>>4&63]+lookup[tmp<<2&63]+\"=\")),parts.join(\"\")}}});var require_ieee754=__commonJS({\"node_modules/ieee754/index.js\"(exports){init_buffer_global();exports.read=function(buffer,offset,isLE,mLen,nBytes){var e,m,eLen=nBytes*8-mLen-1,eMax=(1<<eLen)-1,eBias=eMax>>1,nBits=-7,i=isLE?nBytes-1:0,d=isLE?-1:1,s=buffer[offset+i];for(i+=d,e=s&(1<<-nBits)-1,s>>=-nBits,nBits+=eLen;nBits>0;e=e*256+buffer[offset+i],i+=d,nBits-=8);for(m=e&(1<<-nBits)-1,e>>=-nBits,nBits+=mLen;nBits>0;m=m*256+buffer[offset+i],i+=d,nBits-=8);if(e===0)e=1-eBias;else{if(e===eMax)return m?NaN:(s?-1:1)*(1/0);m=m+Math.pow(2,mLen),e=e-eBias}return(s?-1:1)*m*Math.pow(2,e-mLen)};exports.write=function(buffer,value,offset,isLE,mLen,nBytes){var e,m,c,eLen=nBytes*8-mLen-1,eMax=(1<<eLen)-1,eBias=eMax>>1,rt=mLen===23?Math.pow(2,-24)-Math.pow(2,-77):0,i=isLE?0:nBytes-1,d=isLE?1:-1,s=value<0||value===0&&1/value<0?1:0;for(value=Math.abs(value),isNaN(value)||value===1/0?(m=isNaN(value)?1:0,e=eMax):(e=Math.floor(Math.log(value)/Math.LN2),value*(c=Math.pow(2,-e))<1&&(e--,c*=2),e+eBias>=1?value+=rt/c:value+=rt*Math.pow(2,1-eBias),value*c>=2&&(e++,c/=2),e+eBias>=eMax?(m=0,e=eMax):e+eBias>=1?(m=(value*c-1)*Math.pow(2,mLen),e=e+eBias):(m=value*Math.pow(2,eBias-1)*Math.pow(2,mLen),e=0));mLen>=8;buffer[offset+i]=m&255,i+=d,m/=256,mLen-=8);for(e=e<<mLen|m,eLen+=mLen;eLen>0;buffer[offset+i]=e&255,i+=d,e/=256,eLen-=8);buffer[offset+i-d]|=s*128}}});var require_buffer=__commonJS({\"node_modules/buffer/index.js\"(exports){\"use strict\";init_buffer_global();var base64=require_base64_js(),ieee754=require_ieee754(),customInspectSymbol=typeof Symbol==\"function\"&&typeof Symbol.for==\"function\"?Symbol.for(\"nodejs.util.inspect.custom\"):null;exports.Buffer=Buffer3;exports.SlowBuffer=SlowBuffer;exports.INSPECT_MAX_BYTES=50;var K_MAX_LENGTH=2147483647;exports.kMaxLength=K_MAX_LENGTH;Buffer3.TYPED_ARRAY_SUPPORT=typedArraySupport();!Buffer3.TYPED_ARRAY_SUPPORT&&typeof console<\"u\"&&typeof console.error==\"function\"&&console.error(\"This browser lacks typed array (Uint8Array) support which is required by `buffer` v5.x. Use `buffer` v4.x if you require old browser support.\");function typedArraySupport(){try{let arr=new Uint8Array(1),proto={foo:function(){return 42}};return Object.setPrototypeOf(proto,Uint8Array.prototype),Object.setPrototypeOf(arr,proto),arr.foo()===42}catch{return!1}}Object.defineProperty(Buffer3.prototype,\"parent\",{enumerable:!0,get:function(){if(Buffer3.isBuffer(this))return this.buffer}});Object.defineProperty(Buffer3.prototype,\"offset\",{enumerable:!0,get:function(){if(Buffer3.isBuffer(this))return this.byteOffset}});function createBuffer(length){if(length>K_MAX_LENGTH)throw new RangeError('The value \"'+length+'\" is invalid for option \"size\"');let buf=new Uint8Array(length);return Object.setPrototypeOf(buf,Buffer3.prototype),buf}function Buffer3(arg,encodingOrOffset,length){if(typeof arg==\"number\"){if(typeof encodingOrOffset==\"string\")throw new TypeError('The \"string\" argument must be of type string. Received type number');return allocUnsafe(arg)}return from(arg,encodingOrOffset,length)}Buffer3.poolSize=8192;function from(value,encodingOrOffset,length){if(typeof value==\"string\")return fromString(value,encodingOrOffset);if(ArrayBuffer.isView(value))return fromArrayView(value);if(value==null)throw new TypeError(\"The first argument must be one of type string, Buffer, ArrayBuffer, Array, or Array-like Object. Received type \"+typeof value);if(isInstance(value,ArrayBuffer)||value&&isInstance(value.buffer,ArrayBuffer)||typeof SharedArrayBuffer<\"u\"&&(isInstance(value,SharedArrayBuffer)||value&&isInstance(value.buffer,SharedArrayBuffer)))return fromArrayBuffer(value,encodingOrOffset,length);if(typeof value==\"number\")throw new TypeError('The \"value\" argument must not be of type number. Received type number');let valueOf=value.valueOf&&value.valueOf();if(valueOf!=null&&valueOf!==value)return Buffer3.from(valueOf,encodingOrOffset,length);let b=fromObject(value);if(b)return b;if(typeof Symbol<\"u\"&&Symbol.toPrimitive!=null&&typeof value[Symbol.toPrimitive]==\"function\")return Buffer3.from(value[Symbol.toPrimitive](\"string\"),encodingOrOffset,length);throw new TypeError(\"The first argument must be one of type string, Buffer, ArrayBuffer, Array, or Array-like Object. Received type \"+typeof value)}Buffer3.from=function(value,encodingOrOffset,length){return from(value,encodingOrOffset,length)};Object.setPrototypeOf(Buffer3.prototype,Uint8Array.prototype);Object.setPrototypeOf(Buffer3,Uint8Array);function assertSize(size){if(typeof size!=\"number\")throw new TypeError('\"size\" argument must be of type number');if(size<0)throw new RangeError('The value \"'+size+'\" is invalid for option \"size\"')}function alloc(size,fill,encoding){return assertSize(size),size<=0?createBuffer(size):fill!==void 0?typeof encoding==\"string\"?createBuffer(size).fill(fill,encoding):createBuffer(size).fill(fill):createBuffer(size)}Buffer3.alloc=function(size,fill,encoding){return alloc(size,fill,encoding)};function allocUnsafe(size){return assertSize(size),createBuffer(size<0?0:checked(size)|0)}Buffer3.allocUnsafe=function(size){return allocUnsafe(size)};Buffer3.allocUnsafeSlow=function(size){return allocUnsafe(size)};function fromString(string,encoding){if((typeof encoding!=\"string\"||encoding===\"\")&&(encoding=\"utf8\"),!Buffer3.isEncoding(encoding))throw new TypeError(\"Unknown encoding: \"+encoding);let length=byteLength(string,encoding)|0,buf=createBuffer(length),actual=buf.write(string,encoding);return actual!==length&&(buf=buf.slice(0,actual)),buf}function fromArrayLike(array){let length=array.length<0?0:checked(array.length)|0,buf=createBuffer(length);for(let i=0;i<length;i+=1)buf[i]=array[i]&255;return buf}function fromArrayView(arrayView){if(isInstance(arrayView,Uint8Array)){let copy=new Uint8Array(arrayView);return fromArrayBuffer(copy.buffer,copy.byteOffset,copy.byteLength)}return fromArrayLike(arrayView)}function fromArrayBuffer(array,byteOffset,length){if(byteOffset<0||array.byteLength<byteOffset)throw new RangeError('\"offset\" is outside of buffer bounds');if(array.byteLength<byteOffset+(length||0))throw new RangeError('\"length\" is outside of buffer bounds');let buf;return byteOffset===void 0&&length===void 0?buf=new Uint8Array(array):length===void 0?buf=new Uint8Array(array,byteOffset):buf=new Uint8Array(array,byteOffset,length),Object.setPrototypeOf(buf,Buffer3.prototype),buf}function fromObject(obj){if(Buffer3.isBuffer(obj)){let len=checked(obj.length)|0,buf=createBuffer(len);return buf.length===0||obj.copy(buf,0,0,len),buf}if(obj.length!==void 0)return typeof obj.length!=\"number\"||numberIsNaN(obj.length)?createBuffer(0):fromArrayLike(obj);if(obj.type===\"Buffer\"&&Array.isArray(obj.data))return fromArrayLike(obj.data)}function checked(length){if(length>=K_MAX_LENGTH)throw new RangeError(\"Attempt to allocate Buffer larger than maximum size: 0x\"+K_MAX_LENGTH.toString(16)+\" bytes\");return length|0}function SlowBuffer(length){return+length!=length&&(length=0),Buffer3.alloc(+length)}Buffer3.isBuffer=function(b){return b!=null&&b._isBuffer===!0&&b!==Buffer3.prototype};Buffer3.compare=function(a,b){if(isInstance(a,Uint8Array)&&(a=Buffer3.from(a,a.offset,a.byteLength)),isInstance(b,Uint8Array)&&(b=Buffer3.from(b,b.offset,b.byteLength)),!Buffer3.isBuffer(a)||!Buffer3.isBuffer(b))throw new TypeError('The \"buf1\", \"buf2\" arguments must be one of type Buffer or Uint8Array');if(a===b)return 0;let x=a.length,y=b.length;for(let i=0,len=Math.min(x,y);i<len;++i)if(a[i]!==b[i]){x=a[i],y=b[i];break}return x<y?-1:y<x?1:0};Buffer3.isEncoding=function(encoding){switch(String(encoding).toLowerCase()){case\"hex\":case\"utf8\":case\"utf-8\":case\"ascii\":case\"latin1\":case\"binary\":case\"base64\":case\"ucs2\":case\"ucs-2\":case\"utf16le\":case\"utf-16le\":return!0;default:return!1}};Buffer3.concat=function(list,length){if(!Array.isArray(list))throw new TypeError('\"list\" argument must be an Array of Buffers');if(list.length===0)return Buffer3.alloc(0);let i;if(length===void 0)for(length=0,i=0;i<list.length;++i)length+=list[i].length;let buffer=Buffer3.allocUnsafe(length),pos=0;for(i=0;i<list.length;++i){let buf=list[i];if(isInstance(buf,Uint8Array))pos+buf.length>buffer.length?(Buffer3.isBuffer(buf)||(buf=Buffer3.from(buf)),buf.copy(buffer,pos)):Uint8Array.prototype.set.call(buffer,buf,pos);else if(Buffer3.isBuffer(buf))buf.copy(buffer,pos);else throw new TypeError('\"list\" argument must be an Array of Buffers');pos+=buf.length}return buffer};function byteLength(string,encoding){if(Buffer3.isBuffer(string))return string.length;if(ArrayBuffer.isView(string)||isInstance(string,ArrayBuffer))return string.byteLength;if(typeof string!=\"string\")throw new TypeError('The \"string\" argument must be one of type string, Buffer, or ArrayBuffer. Received type '+typeof string);let len=string.length,mustMatch=arguments.length>2&&arguments[2]===!0;if(!mustMatch&&len===0)return 0;let loweredCase=!1;for(;;)switch(encoding){case\"ascii\":case\"latin1\":case\"binary\":return len;case\"utf8\":case\"utf-8\":return utf8ToBytes(string).length;case\"ucs2\":case\"ucs-2\":case\"utf16le\":case\"utf-16le\":return len*2;case\"hex\":return len>>>1;case\"base64\":return base64ToBytes(string).length;default:if(loweredCase)return mustMatch?-1:utf8ToBytes(string).length;encoding=(\"\"+encoding).toLowerCase(),loweredCase=!0}}Buffer3.byteLength=byteLength;function slowToString(encoding,start2,end){let loweredCase=!1;if((start2===void 0||start2<0)&&(start2=0),start2>this.length||((end===void 0||end>this.length)&&(end=this.length),end<=0)||(end>>>=0,start2>>>=0,end<=start2))return\"\";for(encoding||(encoding=\"utf8\");;)switch(encoding){case\"hex\":return hexSlice(this,start2,end);case\"utf8\":case\"utf-8\":return utf8Slice(this,start2,end);case\"ascii\":return asciiSlice(this,start2,end);case\"latin1\":case\"binary\":return latin1Slice(this,start2,end);case\"base64\":return base64Slice(this,start2,end);case\"ucs2\":case\"ucs-2\":case\"utf16le\":case\"utf-16le\":return utf16leSlice(this,start2,end);default:if(loweredCase)throw new TypeError(\"Unknown encoding: \"+encoding);encoding=(encoding+\"\").toLowerCase(),loweredCase=!0}}Buffer3.prototype._isBuffer=!0;function swap(b,n,m){let i=b[n];b[n]=b[m],b[m]=i}Buffer3.prototype.swap16=function(){let len=this.length;if(len%2!==0)throw new RangeError(\"Buffer size must be a multiple of 16-bits\");for(let i=0;i<len;i+=2)swap(this,i,i+1);return this};Buffer3.prototype.swap32=function(){let len=this.length;if(len%4!==0)throw new RangeError(\"Buffer size must be a multiple of 32-bits\");for(let i=0;i<len;i+=4)swap(this,i,i+3),swap(this,i+1,i+2);return this};Buffer3.prototype.swap64=function(){let len=this.length;if(len%8!==0)throw new RangeError(\"Buffer size must be a multiple of 64-bits\");for(let i=0;i<len;i+=8)swap(this,i,i+7),swap(this,i+1,i+6),swap(this,i+2,i+5),swap(this,i+3,i+4);return this};Buffer3.prototype.toString=function(){let length=this.length;return length===0?\"\":arguments.length===0?utf8Slice(this,0,length):slowToString.apply(this,arguments)};Buffer3.prototype.toLocaleString=Buffer3.prototype.toString;Buffer3.prototype.equals=function(b){if(!Buffer3.isBuffer(b))throw new TypeError(\"Argument must be a Buffer\");return this===b?!0:Buffer3.compare(this,b)===0};Buffer3.prototype.inspect=function(){let str=\"\",max=exports.INSPECT_MAX_BYTES;return str=this.toString(\"hex\",0,max).replace(/(.{2})/g,\"$1 \").trim(),this.length>max&&(str+=\" ... \"),\"<Buffer \"+str+\">\"};customInspectSymbol&&(Buffer3.prototype[customInspectSymbol]=Buffer3.prototype.inspect);Buffer3.prototype.compare=function(target,start2,end,thisStart,thisEnd){if(isInstance(target,Uint8Array)&&(target=Buffer3.from(target,target.offset,target.byteLength)),!Buffer3.isBuffer(target))throw new TypeError('The \"target\" argument must be one of type Buffer or Uint8Array. Received type '+typeof target);if(start2===void 0&&(start2=0),end===void 0&&(end=target?target.length:0),thisStart===void 0&&(thisStart=0),thisEnd===void 0&&(thisEnd=this.length),start2<0||end>target.length||thisStart<0||thisEnd>this.length)throw new RangeError(\"out of range index\");if(thisStart>=thisEnd&&start2>=end)return 0;if(thisStart>=thisEnd)return-1;if(start2>=end)return 1;if(start2>>>=0,end>>>=0,thisStart>>>=0,thisEnd>>>=0,this===target)return 0;let x=thisEnd-thisStart,y=end-start2,len=Math.min(x,y),thisCopy=this.slice(thisStart,thisEnd),targetCopy=target.slice(start2,end);for(let i=0;i<len;++i)if(thisCopy[i]!==targetCopy[i]){x=thisCopy[i],y=targetCopy[i];break}return x<y?-1:y<x?1:0};function bidirectionalIndexOf(buffer,val,byteOffset,encoding,dir){if(buffer.length===0)return-1;if(typeof byteOffset==\"string\"?(encoding=byteOffset,byteOffset=0):byteOffset>2147483647?byteOffset=2147483647:byteOffset<-2147483648&&(byteOffset=-2147483648),byteOffset=+byteOffset,numberIsNaN(byteOffset)&&(byteOffset=dir?0:buffer.length-1),byteOffset<0&&(byteOffset=buffer.length+byteOffset),byteOffset>=buffer.length){if(dir)return-1;byteOffset=buffer.length-1}else if(byteOffset<0)if(dir)byteOffset=0;else return-1;if(typeof val==\"string\"&&(val=Buffer3.from(val,encoding)),Buffer3.isBuffer(val))return val.length===0?-1:arrayIndexOf(buffer,val,byteOffset,encoding,dir);if(typeof val==\"number\")return val=val&255,typeof Uint8Array.prototype.indexOf==\"function\"?dir?Uint8Array.prototype.indexOf.call(buffer,val,byteOffset):Uint8Array.prototype.lastIndexOf.call(buffer,val,byteOffset):arrayIndexOf(buffer,[val],byteOffset,encoding,dir);throw new TypeError(\"val must be string, number or Buffer\")}function arrayIndexOf(arr,val,byteOffset,encoding,dir){let indexSize=1,arrLength=arr.length,valLength=val.length;if(encoding!==void 0&&(encoding=String(encoding).toLowerCase(),encoding===\"ucs2\"||encoding===\"ucs-2\"||encoding===\"utf16le\"||encoding===\"utf-16le\")){if(arr.length<2||val.length<2)return-1;indexSize=2,arrLength/=2,valLength/=2,byteOffset/=2}function read(buf,i2){return indexSize===1?buf[i2]:buf.readUInt16BE(i2*indexSize)}let i;if(dir){let foundIndex=-1;for(i=byteOffset;i<arrLength;i++)if(read(arr,i)===read(val,foundIndex===-1?0:i-foundIndex)){if(foundIndex===-1&&(foundIndex=i),i-foundIndex+1===valLength)return foundIndex*indexSize}else foundIndex!==-1&&(i-=i-foundIndex),foundIndex=-1}else for(byteOffset+valLength>arrLength&&(byteOffset=arrLength-valLength),i=byteOffset;i>=0;i--){let found=!0;for(let j=0;j<valLength;j++)if(read(arr,i+j)!==read(val,j)){found=!1;break}if(found)return i}return-1}Buffer3.prototype.includes=function(val,byteOffset,encoding){return this.indexOf(val,byteOffset,encoding)!==-1};Buffer3.prototype.indexOf=function(val,byteOffset,encoding){return bidirectionalIndexOf(this,val,byteOffset,encoding,!0)};Buffer3.prototype.lastIndexOf=function(val,byteOffset,encoding){return bidirectionalIndexOf(this,val,byteOffset,encoding,!1)};function hexWrite(buf,string,offset,length){offset=Number(offset)||0;let remaining=buf.length-offset;length?(length=Number(length),length>remaining&&(length=remaining)):length=remaining;let strLen=string.length;length>strLen/2&&(length=strLen/2);let i;for(i=0;i<length;++i){let parsed=parseInt(string.substr(i*2,2),16);if(numberIsNaN(parsed))return i;buf[offset+i]=parsed}return i}function utf8Write(buf,string,offset,length){return blitBuffer(utf8ToBytes(string,buf.length-offset),buf,offset,length)}function asciiWrite(buf,string,offset,length){return blitBuffer(asciiToBytes(string),buf,offset,length)}function base64Write(buf,string,offset,length){return blitBuffer(base64ToBytes(string),buf,offset,length)}function ucs2Write(buf,string,offset,length){return blitBuffer(utf16leToBytes(string,buf.length-offset),buf,offset,length)}Buffer3.prototype.write=function(string,offset,length,encoding){if(offset===void 0)encoding=\"utf8\",length=this.length,offset=0;else if(length===void 0&&typeof offset==\"string\")encoding=offset,length=this.length,offset=0;else if(isFinite(offset))offset=offset>>>0,isFinite(length)?(length=length>>>0,encoding===void 0&&(encoding=\"utf8\")):(encoding=length,length=void 0);else throw new Error(\"Buffer.write(string, encoding, offset[, length]) is no longer supported\");let remaining=this.length-offset;if((length===void 0||length>remaining)&&(length=remaining),string.length>0&&(length<0||offset<0)||offset>this.length)throw new RangeError(\"Attempt to write outside buffer bounds\");encoding||(encoding=\"utf8\");let loweredCase=!1;for(;;)switch(encoding){case\"hex\":return hexWrite(this,string,offset,length);case\"utf8\":case\"utf-8\":return utf8Write(this,string,offset,length);case\"ascii\":case\"latin1\":case\"binary\":return asciiWrite(this,string,offset,length);case\"base64\":return base64Write(this,string,offset,length);case\"ucs2\":case\"ucs-2\":case\"utf16le\":case\"utf-16le\":return ucs2Write(this,string,offset,length);default:if(loweredCase)throw new TypeError(\"Unknown encoding: \"+encoding);encoding=(\"\"+encoding).toLowerCase(),loweredCase=!0}};Buffer3.prototype.toJSON=function(){return{type:\"Buffer\",data:Array.prototype.slice.call(this._arr||this,0)}};function base64Slice(buf,start2,end){return start2===0&&end===buf.length?base64.fromByteArray(buf):base64.fromByteArray(buf.slice(start2,end))}function utf8Slice(buf,start2,end){end=Math.min(buf.length,end);let res=[],i=start2;for(;i<end;){let firstByte=buf[i],codePoint=null,bytesPerSequence=firstByte>239?4:firstByte>223?3:firstByte>191?2:1;if(i+bytesPerSequence<=end){let secondByte,thirdByte,fourthByte,tempCodePoint;switch(bytesPerSequence){case 1:firstByte<128&&(codePoint=firstByte);break;case 2:secondByte=buf[i+1],(secondByte&192)===128&&(tempCodePoint=(firstByte&31)<<6|secondByte&63,tempCodePoint>127&&(codePoint=tempCodePoint));break;case 3:secondByte=buf[i+1],thirdByte=buf[i+2],(secondByte&192)===128&&(thirdByte&192)===128&&(tempCodePoint=(firstByte&15)<<12|(secondByte&63)<<6|thirdByte&63,tempCodePoint>2047&&(tempCodePoint<55296||tempCodePoint>57343)&&(codePoint=tempCodePoint));break;case 4:secondByte=buf[i+1],thirdByte=buf[i+2],fourthByte=buf[i+3],(secondByte&192)===128&&(thirdByte&192)===128&&(fourthByte&192)===128&&(tempCodePoint=(firstByte&15)<<18|(secondByte&63)<<12|(thirdByte&63)<<6|fourthByte&63,tempCodePoint>65535&&tempCodePoint<1114112&&(codePoint=tempCodePoint))}}codePoint===null?(codePoint=65533,bytesPerSequence=1):codePoint>65535&&(codePoint-=65536,res.push(codePoint>>>10&1023|55296),codePoint=56320|codePoint&1023),res.push(codePoint),i+=bytesPerSequence}return decodeCodePointsArray(res)}var MAX_ARGUMENTS_LENGTH=4096;function decodeCodePointsArray(codePoints){let len=codePoints.length;if(len<=MAX_ARGUMENTS_LENGTH)return String.fromCharCode.apply(String,codePoints);let res=\"\",i=0;for(;i<len;)res+=String.fromCharCode.apply(String,codePoints.slice(i,i+=MAX_ARGUMENTS_LENGTH));return res}function asciiSlice(buf,start2,end){let ret=\"\";end=Math.min(buf.length,end);for(let i=start2;i<end;++i)ret+=String.fromCharCode(buf[i]&127);return ret}function latin1Slice(buf,start2,end){let ret=\"\";end=Math.min(buf.length,end);for(let i=start2;i<end;++i)ret+=String.fromCharCode(buf[i]);return ret}function hexSlice(buf,start2,end){let len=buf.length;(!start2||start2<0)&&(start2=0),(!end||end<0||end>len)&&(end=len);let out=\"\";for(let i=start2;i<end;++i)out+=hexSliceLookupTable[buf[i]];return out}function utf16leSlice(buf,start2,end){let bytes=buf.slice(start2,end),res=\"\";for(let i=0;i<bytes.length-1;i+=2)res+=String.fromCharCode(bytes[i]+bytes[i+1]*256);return res}Buffer3.prototype.slice=function(start2,end){let len=this.length;start2=~~start2,end=end===void 0?len:~~end,start2<0?(start2+=len,start2<0&&(start2=0)):start2>len&&(start2=len),end<0?(end+=len,end<0&&(end=0)):end>len&&(end=len),end<start2&&(end=start2);let newBuf=this.subarray(start2,end);return Object.setPrototypeOf(newBuf,Buffer3.prototype),newBuf};function checkOffset(offset,ext,length){if(offset%1!==0||offset<0)throw new RangeError(\"offset is not uint\");if(offset+ext>length)throw new RangeError(\"Trying to access beyond buffer length\")}Buffer3.prototype.readUintLE=Buffer3.prototype.readUIntLE=function(offset,byteLength2,noAssert){offset=offset>>>0,byteLength2=byteLength2>>>0,noAssert||checkOffset(offset,byteLength2,this.length);let val=this[offset],mul=1,i=0;for(;++i<byteLength2&&(mul*=256);)val+=this[offset+i]*mul;return val};Buffer3.prototype.readUintBE=Buffer3.prototype.readUIntBE=function(offset,byteLength2,noAssert){offset=offset>>>0,byteLength2=byteLength2>>>0,noAssert||checkOffset(offset,byteLength2,this.length);let val=this[offset+--byteLength2],mul=1;for(;byteLength2>0&&(mul*=256);)val+=this[offset+--byteLength2]*mul;return val};Buffer3.prototype.readUint8=Buffer3.prototype.readUInt8=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,1,this.length),this[offset]};Buffer3.prototype.readUint16LE=Buffer3.prototype.readUInt16LE=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,2,this.length),this[offset]|this[offset+1]<<8};Buffer3.prototype.readUint16BE=Buffer3.prototype.readUInt16BE=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,2,this.length),this[offset]<<8|this[offset+1]};Buffer3.prototype.readUint32LE=Buffer3.prototype.readUInt32LE=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,4,this.length),(this[offset]|this[offset+1]<<8|this[offset+2]<<16)+this[offset+3]*16777216};Buffer3.prototype.readUint32BE=Buffer3.prototype.readUInt32BE=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,4,this.length),this[offset]*16777216+(this[offset+1]<<16|this[offset+2]<<8|this[offset+3])};Buffer3.prototype.readBigUInt64LE=defineBigIntMethod(function(offset){offset=offset>>>0,validateNumber(offset,\"offset\");let first=this[offset],last=this[offset+7];(first===void 0||last===void 0)&&boundsError(offset,this.length-8);let lo=first+this[++offset]*2**8+this[++offset]*2**16+this[++offset]*2**24,hi=this[++offset]+this[++offset]*2**8+this[++offset]*2**16+last*2**24;return BigInt(lo)+(BigInt(hi)<<BigInt(32))});Buffer3.prototype.readBigUInt64BE=defineBigIntMethod(function(offset){offset=offset>>>0,validateNumber(offset,\"offset\");let first=this[offset],last=this[offset+7];(first===void 0||last===void 0)&&boundsError(offset,this.length-8);let hi=first*2**24+this[++offset]*2**16+this[++offset]*2**8+this[++offset],lo=this[++offset]*2**24+this[++offset]*2**16+this[++offset]*2**8+last;return(BigInt(hi)<<BigInt(32))+BigInt(lo)});Buffer3.prototype.readIntLE=function(offset,byteLength2,noAssert){offset=offset>>>0,byteLength2=byteLength2>>>0,noAssert||checkOffset(offset,byteLength2,this.length);let val=this[offset],mul=1,i=0;for(;++i<byteLength2&&(mul*=256);)val+=this[offset+i]*mul;return mul*=128,val>=mul&&(val-=Math.pow(2,8*byteLength2)),val};Buffer3.prototype.readIntBE=function(offset,byteLength2,noAssert){offset=offset>>>0,byteLength2=byteLength2>>>0,noAssert||checkOffset(offset,byteLength2,this.length);let i=byteLength2,mul=1,val=this[offset+--i];for(;i>0&&(mul*=256);)val+=this[offset+--i]*mul;return mul*=128,val>=mul&&(val-=Math.pow(2,8*byteLength2)),val};Buffer3.prototype.readInt8=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,1,this.length),this[offset]&128?(255-this[offset]+1)*-1:this[offset]};Buffer3.prototype.readInt16LE=function(offset,noAssert){offset=offset>>>0,noAssert||checkOffset(offset,2,this.length);let val=this[offset]|this[offset+1]<<8;return val&32768?val|4294901760:val};Buffer3.prototype.readInt16BE=function(offset,noAssert){offset=offset>>>0,noAssert||checkOffset(offset,2,this.length);let val=this[offset+1]|this[offset]<<8;return val&32768?val|4294901760:val};Buffer3.prototype.readInt32LE=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,4,this.length),this[offset]|this[offset+1]<<8|this[offset+2]<<16|this[offset+3]<<24};Buffer3.prototype.readInt32BE=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,4,this.length),this[offset]<<24|this[offset+1]<<16|this[offset+2]<<8|this[offset+3]};Buffer3.prototype.readBigInt64LE=defineBigIntMethod(function(offset){offset=offset>>>0,validateNumber(offset,\"offset\");let first=this[offset],last=this[offset+7];(first===void 0||last===void 0)&&boundsError(offset,this.length-8);let val=this[offset+4]+this[offset+5]*2**8+this[offset+6]*2**16+(last<<24);return(BigInt(val)<<BigInt(32))+BigInt(first+this[++offset]*2**8+this[++offset]*2**16+this[++offset]*2**24)});Buffer3.prototype.readBigInt64BE=defineBigIntMethod(function(offset){offset=offset>>>0,validateNumber(offset,\"offset\");let first=this[offset],last=this[offset+7];(first===void 0||last===void 0)&&boundsError(offset,this.length-8);let val=(first<<24)+this[++offset]*2**16+this[++offset]*2**8+this[++offset];return(BigInt(val)<<BigInt(32))+BigInt(this[++offset]*2**24+this[++offset]*2**16+this[++offset]*2**8+last)});Buffer3.prototype.readFloatLE=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,4,this.length),ieee754.read(this,offset,!0,23,4)};Buffer3.prototype.readFloatBE=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,4,this.length),ieee754.read(this,offset,!1,23,4)};Buffer3.prototype.readDoubleLE=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,8,this.length),ieee754.read(this,offset,!0,52,8)};Buffer3.prototype.readDoubleBE=function(offset,noAssert){return offset=offset>>>0,noAssert||checkOffset(offset,8,this.length),ieee754.read(this,offset,!1,52,8)};function checkInt(buf,value,offset,ext,max,min){if(!Buffer3.isBuffer(buf))throw new TypeError('\"buffer\" argument must be a Buffer instance');if(value>max||value<min)throw new RangeError('\"value\" argument is out of bounds');if(offset+ext>buf.length)throw new RangeError(\"Index out of range\")}Buffer3.prototype.writeUintLE=Buffer3.prototype.writeUIntLE=function(value,offset,byteLength2,noAssert){if(value=+value,offset=offset>>>0,byteLength2=byteLength2>>>0,!noAssert){let maxBytes=Math.pow(2,8*byteLength2)-1;checkInt(this,value,offset,byteLength2,maxBytes,0)}let mul=1,i=0;for(this[offset]=value&255;++i<byteLength2&&(mul*=256);)this[offset+i]=value/mul&255;return offset+byteLength2};Buffer3.prototype.writeUintBE=Buffer3.prototype.writeUIntBE=function(value,offset,byteLength2,noAssert){if(value=+value,offset=offset>>>0,byteLength2=byteLength2>>>0,!noAssert){let maxBytes=Math.pow(2,8*byteLength2)-1;checkInt(this,value,offset,byteLength2,maxBytes,0)}let i=byteLength2-1,mul=1;for(this[offset+i]=value&255;--i>=0&&(mul*=256);)this[offset+i]=value/mul&255;return offset+byteLength2};Buffer3.prototype.writeUint8=Buffer3.prototype.writeUInt8=function(value,offset,noAssert){return value=+value,offset=offset>>>0,noAssert||checkInt(this,value,offset,1,255,0),this[offset]=value&255,offset+1};Buffer3.prototype.writeUint16LE=Buffer3.prototype.writeUInt16LE=function(value,offset,noAssert){return value=+value,offset=offset>>>0,noAssert||checkInt(this,value,offset,2,65535,0),this[offset]=value&255,this[offset+1]=value>>>8,offset+2};Buffer3.prototype.writeUint16BE=Buffer3.prototype.writeUInt16BE=function(value,offset,noAssert){return value=+value,offset=offset>>>0,noAssert||checkInt(this,value,offset,2,65535,0),this[offset]=value>>>8,this[offset+1]=value&255,offset+2};Buffer3.prototype.writeUint32LE=Buffer3.prototype.writeUInt32LE=function(value,offset,noAssert){return value=+value,offset=offset>>>0,noAssert||checkInt(this,value,offset,4,4294967295,0),this[offset+3]=value>>>24,this[offset+2]=value>>>16,this[offset+1]=value>>>8,this[offset]=value&255,offset+4};Buffer3.prototype.writeUint32BE=Buffer3.prototype.writeUInt32BE=function(value,offset,noAssert){return value=+value,offset=offset>>>0,noAssert||checkInt(this,value,offset,4,4294967295,0),this[offset]=value>>>24,this[offset+1]=value>>>16,this[offset+2]=value>>>8,this[offset+3]=value&255,offset+4};function wrtBigUInt64LE(buf,value,offset,min,max){checkIntBI(value,min,max,buf,offset,7);let lo=Number(value&BigInt(4294967295));buf[offset++]=lo,lo=lo>>8,buf[offset++]=lo,lo=lo>>8,buf[offset++]=lo,lo=lo>>8,buf[offset++]=lo;let hi=Number(value>>BigInt(32)&BigInt(4294967295));return buf[offset++]=hi,hi=hi>>8,buf[offset++]=hi,hi=hi>>8,buf[offset++]=hi,hi=hi>>8,buf[offset++]=hi,offset}function wrtBigUInt64BE(buf,value,offset,min,max){checkIntBI(value,min,max,buf,offset,7);let lo=Number(value&BigInt(4294967295));buf[offset+7]=lo,lo=lo>>8,buf[offset+6]=lo,lo=lo>>8,buf[offset+5]=lo,lo=lo>>8,buf[offset+4]=lo;let hi=Number(value>>BigInt(32)&BigInt(4294967295));return buf[offset+3]=hi,hi=hi>>8,buf[offset+2]=hi,hi=hi>>8,buf[offset+1]=hi,hi=hi>>8,buf[offset]=hi,offset+8}Buffer3.prototype.writeBigUInt64LE=defineBigIntMethod(function(value,offset=0){return wrtBigUInt64LE(this,value,offset,BigInt(0),BigInt(\"0xffffffffffffffff\"))});Buffer3.prototype.writeBigUInt64BE=defineBigIntMethod(function(value,offset=0){return wrtBigUInt64BE(this,value,offset,BigInt(0),BigInt(\"0xffffffffffffffff\"))});Buffer3.prototype.writeIntLE=function(value,offset,byteLength2,noAssert){if(value=+value,offset=offset>>>0,!noAssert){let limit=Math.pow(2,8*byteLength2-1);checkInt(this,value,offset,byteLength2,limit-1,-limit)}let i=0,mul=1,sub=0;for(this[offset]=value&255;++i<byteLength2&&(mul*=256);)value<0&&sub===0&&this[offset+i-1]!==0&&(sub=1),this[offset+i]=(value/mul>>0)-sub&255;return offset+byteLength2};Buffer3.prototype.writeIntBE=function(value,offset,byteLength2,noAssert){if(value=+value,offset=offset>>>0,!noAssert){let limit=Math.pow(2,8*byteLength2-1);checkInt(this,value,offset,byteLength2,limit-1,-limit)}let i=byteLength2-1,mul=1,sub=0;for(this[offset+i]=value&255;--i>=0&&(mul*=256);)value<0&&sub===0&&this[offset+i+1]!==0&&(sub=1),this[offset+i]=(value/mul>>0)-sub&255;return offset+byteLength2};Buffer3.prototype.writeInt8=function(value,offset,noAssert){return value=+value,offset=offset>>>0,noAssert||checkInt(this,value,offset,1,127,-128),value<0&&(value=255+value+1),this[offset]=value&255,offset+1};Buffer3.prototype.writeInt16LE=function(value,offset,noAssert){return value=+value,offset=offset>>>0,noAssert||checkInt(this,value,offset,2,32767,-32768),this[offset]=value&255,this[offset+1]=value>>>8,offset+2};Buffer3.prototype.writeInt16BE=function(value,offset,noAssert){return value=+value,offset=offset>>>0,noAssert||checkInt(this,value,offset,2,32767,-32768),this[offset]=value>>>8,this[offset+1]=value&255,offset+2};Buffer3.prototype.writeInt32LE=function(value,offset,noAssert){return value=+value,offset=offset>>>0,noAssert||checkInt(this,value,offset,4,2147483647,-2147483648),this[offset]=value&255,this[offset+1]=value>>>8,this[offset+2]=value>>>16,this[offset+3]=value>>>24,offset+4};Buffer3.prototype.writeInt32BE=function(value,offset,noAssert){return value=+value,offset=offset>>>0,noAssert||checkInt(this,value,offset,4,2147483647,-2147483648),value<0&&(value=4294967295+value+1),this[offset]=value>>>24,this[offset+1]=value>>>16,this[offset+2]=value>>>8,this[offset+3]=value&255,offset+4};Buffer3.prototype.writeBigInt64LE=defineBigIntMethod(function(value,offset=0){return wrtBigUInt64LE(this,value,offset,-BigInt(\"0x8000000000000000\"),BigInt(\"0x7fffffffffffffff\"))});Buffer3.prototype.writeBigInt64BE=defineBigIntMethod(function(value,offset=0){return wrtBigUInt64BE(this,value,offset,-BigInt(\"0x8000000000000000\"),BigInt(\"0x7fffffffffffffff\"))});function checkIEEE754(buf,value,offset,ext,max,min){if(offset+ext>buf.length)throw new RangeError(\"Index out of range\");if(offset<0)throw new RangeError(\"Index out of range\")}function writeFloat(buf,value,offset,littleEndian,noAssert){return value=+value,offset=offset>>>0,noAssert||checkIEEE754(buf,value,offset,4,34028234663852886e22,-34028234663852886e22),ieee754.write(buf,value,offset,littleEndian,23,4),offset+4}Buffer3.prototype.writeFloatLE=function(value,offset,noAssert){return writeFloat(this,value,offset,!0,noAssert)};Buffer3.prototype.writeFloatBE=function(value,offset,noAssert){return writeFloat(this,value,offset,!1,noAssert)};function writeDouble(buf,value,offset,littleEndian,noAssert){return value=+value,offset=offset>>>0,noAssert||checkIEEE754(buf,value,offset,8,17976931348623157e292,-17976931348623157e292),ieee754.write(buf,value,offset,littleEndian,52,8),offset+8}Buffer3.prototype.writeDoubleLE=function(value,offset,noAssert){return writeDouble(this,value,offset,!0,noAssert)};Buffer3.prototype.writeDoubleBE=function(value,offset,noAssert){return writeDouble(this,value,offset,!1,noAssert)};Buffer3.prototype.copy=function(target,targetStart,start2,end){if(!Buffer3.isBuffer(target))throw new TypeError(\"argument should be a Buffer\");if(start2||(start2=0),!end&&end!==0&&(end=this.length),targetStart>=target.length&&(targetStart=target.length),targetStart||(targetStart=0),end>0&&end<start2&&(end=start2),end===start2||target.length===0||this.length===0)return 0;if(targetStart<0)throw new RangeError(\"targetStart out of bounds\");if(start2<0||start2>=this.length)throw new RangeError(\"Index out of range\");if(end<0)throw new RangeError(\"sourceEnd out of bounds\");end>this.length&&(end=this.length),target.length-targetStart<end-start2&&(end=target.length-targetStart+start2);let len=end-start2;return this===target&&typeof Uint8Array.prototype.copyWithin==\"function\"?this.copyWithin(targetStart,start2,end):Uint8Array.prototype.set.call(target,this.subarray(start2,end),targetStart),len};Buffer3.prototype.fill=function(val,start2,end,encoding){if(typeof val==\"string\"){if(typeof start2==\"string\"?(encoding=start2,start2=0,end=this.length):typeof end==\"string\"&&(encoding=end,end=this.length),encoding!==void 0&&typeof encoding!=\"string\")throw new TypeError(\"encoding must be a string\");if(typeof encoding==\"string\"&&!Buffer3.isEncoding(encoding))throw new TypeError(\"Unknown encoding: \"+encoding);if(val.length===1){let code=val.charCodeAt(0);(encoding===\"utf8\"&&code<128||encoding===\"latin1\")&&(val=code)}}else typeof val==\"number\"?val=val&255:typeof val==\"boolean\"&&(val=Number(val));if(start2<0||this.length<start2||this.length<end)throw new RangeError(\"Out of range index\");if(end<=start2)return this;start2=start2>>>0,end=end===void 0?this.length:end>>>0,val||(val=0);let i;if(typeof val==\"number\")for(i=start2;i<end;++i)this[i]=val;else{let bytes=Buffer3.isBuffer(val)?val:Buffer3.from(val,encoding),len=bytes.length;if(len===0)throw new TypeError('The value \"'+val+'\" is invalid for argument \"value\"');for(i=0;i<end-start2;++i)this[i+start2]=bytes[i%len]}return this};var errors={};function E(sym,getMessage,Base){errors[sym]=class extends Base{constructor(){super(),Object.defineProperty(this,\"message\",{value:getMessage.apply(this,arguments),writable:!0,configurable:!0}),this.name=`${this.name} [${sym}]`,this.stack,delete this.name}get code(){return sym}set code(value){Object.defineProperty(this,\"code\",{configurable:!0,enumerable:!0,value,writable:!0})}toString(){return`${this.name} [${sym}]: ${this.message}`}}}E(\"ERR_BUFFER_OUT_OF_BOUNDS\",function(name){return name?`${name} is outside of buffer bounds`:\"Attempt to access memory outside buffer bounds\"},RangeError);E(\"ERR_INVALID_ARG_TYPE\",function(name,actual){return`The \"${name}\" argument must be of type number. Received type ${typeof actual}`},TypeError);E(\"ERR_OUT_OF_RANGE\",function(str,range,input){let msg=`The value of \"${str}\" is out of range.`,received=input;return Number.isInteger(input)&&Math.abs(input)>2**32?received=addNumericalSeparator(String(input)):typeof input==\"bigint\"&&(received=String(input),(input>BigInt(2)**BigInt(32)||input<-(BigInt(2)**BigInt(32)))&&(received=addNumericalSeparator(received)),received+=\"n\"),msg+=` It must be ${range}. Received ${received}`,msg},RangeError);function addNumericalSeparator(val){let res=\"\",i=val.length,start2=val[0]===\"-\"?1:0;for(;i>=start2+4;i-=3)res=`_${val.slice(i-3,i)}${res}`;return`${val.slice(0,i)}${res}`}function checkBounds(buf,offset,byteLength2){validateNumber(offset,\"offset\"),(buf[offset]===void 0||buf[offset+byteLength2]===void 0)&&boundsError(offset,buf.length-(byteLength2+1))}function checkIntBI(value,min,max,buf,offset,byteLength2){if(value>max||value<min){let n=typeof min==\"bigint\"?\"n\":\"\",range;throw byteLength2>3?min===0||min===BigInt(0)?range=`>= 0${n} and < 2${n} ** ${(byteLength2+1)*8}${n}`:range=`>= -(2${n} ** ${(byteLength2+1)*8-1}${n}) and < 2 ** ${(byteLength2+1)*8-1}${n}`:range=`>= ${min}${n} and <= ${max}${n}`,new errors.ERR_OUT_OF_RANGE(\"value\",range,value)}checkBounds(buf,offset,byteLength2)}function validateNumber(value,name){if(typeof value!=\"number\")throw new errors.ERR_INVALID_ARG_TYPE(name,\"number\",value)}function boundsError(value,length,type){throw Math.floor(value)!==value?(validateNumber(value,type),new errors.ERR_OUT_OF_RANGE(type||\"offset\",\"an integer\",value)):length<0?new errors.ERR_BUFFER_OUT_OF_BOUNDS:new errors.ERR_OUT_OF_RANGE(type||\"offset\",`>= ${type?1:0} and <= ${length}`,value)}var INVALID_BASE64_RE=/[^+/0-9A-Za-z-_]/g;function base64clean(str){if(str=str.split(\"=\")[0],str=str.trim().replace(INVALID_BASE64_RE,\"\"),str.length<2)return\"\";for(;str.length%4!==0;)str=str+\"=\";return str}function utf8ToBytes(string,units){units=units||1/0;let codePoint,length=string.length,leadSurrogate=null,bytes=[];for(let i=0;i<length;++i){if(codePoint=string.charCodeAt(i),codePoint>55295&&codePoint<57344){if(!leadSurrogate){if(codePoint>56319){(units-=3)>-1&&bytes.push(239,191,189);continue}else if(i+1===length){(units-=3)>-1&&bytes.push(239,191,189);continue}leadSurrogate=codePoint;continue}if(codePoint<56320){(units-=3)>-1&&bytes.push(239,191,189),leadSurrogate=codePoint;continue}codePoint=(leadSurrogate-55296<<10|codePoint-56320)+65536}else leadSurrogate&&(units-=3)>-1&&bytes.push(239,191,189);if(leadSurrogate=null,codePoint<128){if((units-=1)<0)break;bytes.push(codePoint)}else if(codePoint<2048){if((units-=2)<0)break;bytes.push(codePoint>>6|192,codePoint&63|128)}else if(codePoint<65536){if((units-=3)<0)break;bytes.push(codePoint>>12|224,codePoint>>6&63|128,codePoint&63|128)}else if(codePoint<1114112){if((units-=4)<0)break;bytes.push(codePoint>>18|240,codePoint>>12&63|128,codePoint>>6&63|128,codePoint&63|128)}else throw new Error(\"Invalid code point\")}return bytes}function asciiToBytes(str){let byteArray=[];for(let i=0;i<str.length;++i)byteArray.push(str.charCodeAt(i)&255);return byteArray}function utf16leToBytes(str,units){let c,hi,lo,byteArray=[];for(let i=0;i<str.length&&!((units-=2)<0);++i)c=str.charCodeAt(i),hi=c>>8,lo=c%256,byteArray.push(lo),byteArray.push(hi);return byteArray}function base64ToBytes(str){return base64.toByteArray(base64clean(str))}function blitBuffer(src,dst,offset,length){let i;for(i=0;i<length&&!(i+offset>=dst.length||i>=src.length);++i)dst[i+offset]=src[i];return i}function isInstance(obj,type){return obj instanceof type||obj!=null&&obj.constructor!=null&&obj.constructor.name!=null&&obj.constructor.name===type.name}function numberIsNaN(obj){return obj!==obj}var hexSliceLookupTable=function(){let alphabet=\"0123456789abcdef\",table2=new Array(256);for(let i=0;i<16;++i){let i16=i*16;for(let j=0;j<16;++j)table2[i16+j]=alphabet[i]+alphabet[j]}return table2}();function defineBigIntMethod(fn){return typeof BigInt>\"u\"?BufferBigIntNotDefined:fn}function BufferBigIntNotDefined(){throw new Error(\"BigInt not supported\")}}});var import_buffer,init_buffer_global=__esm({\"shims/buffer-global.ts\"(){import_buffer=__toESM(require_buffer(),1)}});init_buffer_global();init_buffer_global();init_buffer_global();init_buffer_global();init_buffer_global();var LogTypes={err:\"error\",error:\"error\",dbg:\"debug\",debug:\"debug\",log:\"log\",warn:\"warn\",info:\"info\"},Logger=class _Logger{static stacktrace(module,message,error){console.error(`%c[${module}]%c ${message}\n\n%c`,\"color: #3a71c1; font-weight: 700;\",\"color: red; font-weight: 700;\",\"color: red;\",error)}static err(module,...message){_Logger._log(module,message,\"error\")}static error(module,...message){_Logger._log(module,message,\"error\")}static warn(module,...message){_Logger._log(module,message,\"warn\")}static info(module,...message){_Logger._log(module,message,\"info\")}static debug(module,...message){_Logger._log(module,message,\"debug\")}static log(module,...message){_Logger._log(module,message)}static _log(module,message,type=\"log\"){let parsedType=_Logger.parseType(type);Array.isArray(message)||(message=[message]),console[parsedType](`%c[BetterDiscord]%c [${module}]%c`,\"color: #3E82E5; font-weight: 700;\",\"color: #3a71c1;\",\"\",...message)}static parseType(type){return LogTypes[type]||\"log\"}};init_buffer_global();var nameOf=value=>{let token=value.split(\" \",1)[0],cut=token.length-7;return cut>0&&token[cut]===\"_\"&&/^[\\w-]+$/.test(token)?token.slice(0,cut):\"\"};function restoreClassNames(exports){if(!exports||typeof exports!=\"object\"||Array.isArray(exports))return;let fields=Object.values(Object.getOwnPropertyDescriptors(exports));if(!fields.length||typeof fields[0].value!=\"string\")return;let values=fields.map(field=>field.value);if(values.every(value=>typeof value==\"string\"))for(let value of values){let name=nameOf(value);if(!(!name||name in exports))try{Object.defineProperty(exports,name,{value,configurable:!0,writable:!0,enumerable:!1})}catch{return}}}var webpackRequire=__CRYSTAL__.webpack(),lazyListeners=new Set;for(let id in webpackRequire.c)restoreClassNames(webpackRequire.c[id]?.exports);var notify=module=>{restoreClassNames(module.exports);for(let listener of[...lazyListeners])try{listener(module.exports,module,module.id)}catch(error){Logger.stacktrace(\"Webpack\",\"Listener failed\",error)}},early=window.__crystalVC;if(early?.compat)early.listeners.add(notify);else{let known=new Set(Object.keys(webpackRequire.c));setInterval(()=>{if(!document.hidden)for(let id in webpackRequire.c)known.has(id)||(known.add(id),notify(webpackRequire.c[id]))},400)}var allModulesLoaded=new Promise(done=>{requestIdleCallback(()=>done(),{timeout:8e3})}),modules=new Proxy({},{ownKeys:()=>Object.keys(webpackRequire.m),getOwnPropertyDescriptor:()=>({enumerable:!0,configurable:!0}),get:(_,key)=>webpackRequire.m[key],set(){throw new Error(\"Setting modules is not allowed.\")}});var FORWARD=Symbol.for(\"react.forward_ref\"),MEMO=Symbol.for(\"react.memo\"),FILTER=Symbol.for(\"BetterDiscord.Filter\"),PROBES_OLD=/\\.\\s*(render|type)\\b/,CANDIDATES_TTL=3e3,TIME_BUDGET=4e3,originalOf=filter=>filter?.__originalFilter??filter,detailsOf=filter=>originalOf(filter)?.[FILTER]??{},passes=(filter,value)=>{try{return!!filter(value)}catch{return!1}};function adapter(fn){let render=(props,ref)=>fn(ref?{...props,ref}:props);return render.toString=()=>String(fn),render}function forwardView(owner,key,fn){let base2=adapter(fn),current=base2;return{$$typeof:FORWARD,get render(){return current},set render(next){current=next,owner[key]=next===base2?fn:Object.assign(props=>next(props,props?.ref??null),{toString:()=>String(fn)})}}}function memoView(owner,key,fn){let current=fn;return{$$typeof:MEMO,compare:null,get type(){return current},set type(next){current=next,owner[key]=next}}}var isPlainFunction=value=>typeof value==\"function\"&&!value.prototype?.isReactComponent,cached=[],cachedAt=0;function candidates(){if(Date.now()-cachedAt<CANDIDATES_TTL)return cached;cached=[];for(let id in webpackRequire.c){let exports=webpackRequire.c[id]?.exports;if(!(!exports||typeof exports!=\"object\"||exports===window))for(let key of Object.keys(exports)){let value;try{value=exports[key]}catch{continue}(isPlainFunction(value)||value?.$$typeof===MEMO&&isPlainFunction(value.type))&&cached.push({owner:exports,key,value})}}return cachedAt=Date.now(),cached}function viewFor(filter,{owner,key,value}){if(typeof value!=\"function\")return passes(filter,{type:{render:value.type}})?{$$typeof:MEMO,compare:value.compare,type:forwardView(value,\"type\",value.type)}:void 0;if(passes(filter,{render:value}))return forwardView(owner,key,value);if(passes(filter,{type:value}))return memoView(owner,key,value);if(passes(filter,{type:{render:value}}))return{$$typeof:MEMO,compare:null,type:forwardView(owner,key,value)}}function findComponents(queries){let found=new Map,open=queries.filter(({filter,options})=>!options.map&&!options.raw&&!options.withKey&&!options.declarationFilter&&PROBES_OLD.test(String(originalOf(filter))));if(!open.length)return found;for(let candidate of candidates()){for(let query of open){if(found.has(query))continue;let view=viewFor(originalOf(query.filter),candidate);view&&found.set(query,view)}if(found.size===open.length)break}return found}var exported=test=>{for(let id in webpackRequire.c){let exports=webpackRequire.c[id]?.exports;if(!(!exports||typeof exports!=\"object\"||exports===window))for(let key of Object.keys(exports))try{if(test(exports[key]))return exports[key]}catch{continue}}},bySourceText=(value,...parts)=>typeof value==\"function\"&&parts.every(part=>String(value).includes(part)),el=(...args)=>window.BdApi.React.createElement(...args),TONES={info:\"#7c9cff\",warn:\"#ffb84d\",danger:\"#ff7a7a\",positive:\"#7fe0b4\"},AlertTypes={INFO:\"info\",WARNING:\"warn\",WARN:\"warn\",ERROR:\"danger\",POSITIVE:\"positive\"},Alert=({messageType=\"info\",children,className})=>el(\"div\",{className,style:{padding:\"12px 14px\",borderRadius:8,borderInlineStart:`3px solid ${TONES[messageType]??TONES.info}`,background:\"var(--background-base-lowest, #00000033)\",color:\"var(--text-default)\"}},children),Badge=({type})=>el(\"span\",{style:{padding:\"2px 8px\",borderRadius:999,fontSize:12,fontWeight:600,background:\"var(--brand-500, #5865f2)\",color:\"#fff\"}},typeof type==\"string\"?type:type?.text),same=(list,...parts)=>Array.isArray(list)&&parts.every(part=>list.includes(part)),KNOWN=[[d=>same(d.searches,\"messageType\",'\"warn\"'),()=>({Alert,AlertTypes})],[d=>same(d.searches,'\"eyebrow\"',\"EARLY_ACCESS\"),()=>({Badge})],[d=>same(d.strings,\"checked\",\".controlId\"),()=>exported(value=>bySourceText(value,\"switchIconsEnabled\",\"hasIcon\"))],[d=>same(d.props,\"VIEW_THREAD\",\"VIEW_MOD_REPORT\"),()=>{let types=exported(value=>value&&typeof value==\"object\"&&\"VIEW_MOD_REPORT\"in value&&\"VIEW_CHANNEL\"in value);return types&&{...types,VIEW_THREAD:types.VIEW_CHANNEL}}]];function richestMap(query,match){let best,size=0;for(let id in webpackRequire.c){let mapped=match(webpackRequire.c[id],query.filter,query.options),count=mapped?Object.keys(mapped).length:0;if(count>size&&([best,size]=[mapped,count]),size===Object.keys(query.options.map).length)break}return best}var attempted=new Set;function loadBySource(filter){let{searches}=detailsOf(filter);if(!Array.isArray(searches))return;let signature=searches.map(String).join(`\n`);if(attempted.has(signature))return;attempted.add(signature);let hits=[];for(let id in webpackRequire.m){if(webpackRequire.c[id])continue;let source=String(webpackRequire.m[id]);if(searches.every(part=>typeof part==\"string\"?source.includes(part):part.test(source))&&(hits.push(id),hits.length>1))return}if(hits.length)try{return webpackRequire(hits[0]),webpackRequire.c[hits[0]]}catch{return}}var spent=0,isIncomplete=(options,value)=>!!options.map&&Object.keys(options.map).some(key=>value?.[key]===void 0);function legacyBulk(queries,match){let results=new Map;if(!queries.length||spent>TIME_BUDGET)return results;let started=performance.now(),rest=[];for(let query of queries){let details=detailsOf(query.filter),value=KNOWN.find(([test])=>test(details))?.[1]()??(query.options.map?richestMap(query,match):void 0)??(()=>{let module=loadBySource(query.filter);return module&&match(module,query.filter,query.options)})();value?results.set(query,value):rest.push(query)}for(let[query,view]of findComponents(rest))results.set(query,view);return spent+=performance.now()-started,results}function legacyMatch(filter,options,match){let query={filter,options};return legacyBulk([query],match).get(query)}function safeReact(React2){let reported=new Set;return Object.freeze({...React2,createElement:(type,props,...children)=>{if(type!=null)return React2.createElement(type,props,...children);let place=String(new Error().stack).split(`\n`)[2]??\"\";reported.has(place)||(reported.add(place),console.warn(\"[CrystalDiscord] плагин рисует компонент, которого больше нет в Discord\",place.trim()));let visible=(children.length?children:[props?.children]).flat().filter(child=>typeof child!=\"function\");return React2.createElement(React2.Fragment,props?.key===void 0?null:{key:props.key},...visible)}})}init_buffer_global();init_buffer_global();init_buffer_global();var isSlash=c=>c===\"/\"||c===\"\\\\\";function split(input){let drive=/^[a-z]:/i.exec(input)?.[0]??\"\",rest=input.slice(drive.length),rooted=!!rest&&isSlash(rest[0]);return{drive,rooted,parts:rest.split(/[\\\\/]+/).filter(Boolean)}}function collapse(parts,rooted){let out=[];for(let part of parts)if(part!==\".\"){if(part===\"..\"){out.length&&out[out.length-1]!==\"..\"?out.pop():rooted||out.push(\"..\");continue}out.push(part)}return out}var sep=\"\\\\\",delimiter=\";\";function normalize(input){let{drive,rooted,parts}=split(String(input)),tail=/[\\\\/]$/.test(input)&&parts.length?sep:\"\";return drive+(rooted?sep:\"\")+collapse(parts,rooted).join(sep)+tail||\".\"}var isAbsolute=input=>split(String(input)).rooted,join=(...parts)=>normalize(parts.filter(Boolean).join(sep)||\".\");function resolve(...parts){let result=\"\";for(let part of[window.__crystalCwd??\"C:\\\\\",...parts]){if(!part)continue;let next=split(part);next.rooted?result=(next.drive||split(result).drive)+part.slice(next.drive.length):result=result+sep+part.slice(next.drive.length)}let full=normalize(result);return full.length>3?full.replace(/[\\\\/]+$/,\"\"):full}function basename(input,suffix=\"\"){let name=split(String(input)).parts.pop()??\"\";return suffix&&name!==suffix&&name.endsWith(suffix)?name.slice(0,-suffix.length):name}function dirname(input){let{drive,rooted,parts}=split(String(input));return parts.pop(),drive+(rooted?sep:\"\")+parts.join(sep)||\".\"}function extname(input){let name=basename(input),dot=name.lastIndexOf(\".\");return dot>0?name.slice(dot):\"\"}function relative(from,to){let a=split(resolve(from)),b=split(resolve(to));if(a.drive.toLowerCase()!==b.drive.toLowerCase())return resolve(to);let same2=0;for(;same2<a.parts.length&&same2<b.parts.length&&a.parts[same2].toLowerCase()===b.parts[same2].toLowerCase();)same2++;return[...a.parts.slice(same2).map(()=>\"..\"),...b.parts.slice(same2)].join(sep)}function parse(input){let{drive,rooted}=split(input),base2=basename(input),ext=extname(input);return{root:drive+(rooted?sep:\"\"),dir:dirname(input),base:base2,ext,name:ext?base2.slice(0,-ext.length):base2}}function format(value){let base2=value.base??(value.name??\"\")+(value.ext??\"\");return value.dir?value.dir===value.root?value.dir+base2:value.dir+sep+base2:(value.root??\"\")+base2}var path={sep,delimiter,normalize,isAbsolute,join,resolve,basename,dirname,extname,relative,parse,format};path.win32=path;path.posix=path;path.default=path;var path_default=path;init_buffer_global();var Store=class{initialize(){}#listeners=new Set;addChangeListener(callback){return this.#listeners.add(callback),()=>this.removeChangeListener(callback)}removeChangeListener(callback){this.#listeners.delete(callback)}emitChange(){for(let listener of this.#listeners)listener()}};Object.freeze(Store);Object.freeze(Store.prototype);var ConfigStore=class extends Store{data={branch:\"main\",commit:\"crystal\",build:\"production\",version:\"1.14.6\",appPath:\"\",userData:\"\",bdPath:__CRYSTAL__.dataPath,dataPath:path_default.join(__CRYSTAL__.dataPath,\"data\"),pluginsPath:path_default.join(__CRYSTAL__.dataPath,\"plugins\"),themesPath:path_default.join(__CRYSTAL__.dataPath,\"themes\"),channelPath:path_default.join(__CRYSTAL__.dataPath,\"data\",window?.DiscordNative?.app?.getReleaseChannel?.()??\"stable\")};get(id){return this.data[id]}set(id,value){this.data[id]=value,this.emitChange()}get isDevelopment(){return this.data.build!==\"production\"}get isCanary(){return this.data.branch!==\"main\"}},config_default=new ConfigStore;init_buffer_global();var AddonList=class extends Store{addonList=[];state={};addonFolder;prefix;constructor(prefix,folder2){super(),this.prefix=prefix,this.addonFolder=folder2}resolveAddon(value){return value&&typeof value==\"object\"?value:this.addonList.find(item=>item.id===value||item.name===value||item.filename===value||item.filename===value+\".plugin.js\")}isLoaded(value){return!!this.resolveAddon(value)}isEnabled(value){let addon=this.resolveAddon(value);return!!addon&&!!this.state[addon.id]}enableAddon(value){this.#toggle(value,!0)}disableAddon(value){this.#toggle(value,!1)}toggleAddon(value){this.#toggle(value,!this.isEnabled(value))}async reloadAddon(value){let addon=this.resolveAddon(value);addon&&await __CRYSTAL__.bridge.reload(this.prefix,addon.filename)}trigger(){}#toggle(value,on){let addon=this.resolveAddon(value);addon&&__CRYSTAL__.bridge.toggle(this.prefix,addon.filename,on)}put(addon,on){this.addonList=this.addonList.filter(item=>item.filename!==addon.filename).concat(addon),this.state[addon.id]=on,this.emitChange()}};var pluginmanager_default=new AddonList(\"plugin\",config_default.get(\"pluginsPath\"));init_buffer_global();var thememanager_default=new AddonList(\"theme\",config_default.get(\"themesPath\"));init_buffer_global();init_buffer_global();init_buffer_global();function wrapFunction(func){return function(...args){return func(...args)}}init_buffer_global();function debounce(executor,delay){let timeout;return function(...args){clearTimeout(timeout),timeout=setTimeout(()=>executor(...args),delay)}}init_buffer_global();function cloneArray(array){let clone=[];for(let a=0;a<array.length;a++){let element=array[a];typeof element!=\"object\"||element===null?clone[a]=element:Array.isArray(element)?clone[a]=cloneArray(element):clone[a]=extend({},element)}return clone}function shouldSkip(obj){if(typeof obj!=\"object\"||obj===null||Array.isArray(obj))return!0}function extend(target,...extenders){if(extenders.length<1)throw new Error(\"Needs at least 1 extenders\");for(let e=0;e<extenders.length;e++){let ext=extenders[e];if(!shouldSkip(ext))for(let key in ext){if(!(key in ext))continue;let source=target[key],value=ext[key];value!==target&&(typeof value!=\"object\"||value===null?target[key]=value:Array.isArray(value)?target[key]=cloneArray(value):typeof source!=\"object\"||source===null||Array.isArray(source)?target[key]=extend({},value):target[key]=extend(source,value))}}return target}init_buffer_global();function findInTree(tree,searchFilter,{walkable=null,ignore:ignore2=[]}={}){if(typeof searchFilter==\"string\"){if(tree?.hasOwnProperty(searchFilter))return tree[searchFilter]}else if(searchFilter(tree))return tree;if(typeof tree!=\"object\"||tree==null)return;let tempReturn;if(tree instanceof Array){for(let value of tree)if(tempReturn=findInTree(value,searchFilter,{walkable,ignore:ignore2}),typeof tempReturn<\"u\")return tempReturn}else{let toWalk=walkable??Object.keys(tree);for(let key of toWalk)if(!(typeof tree[key]>\"u\"||ignore2.includes(key))&&(tempReturn=findInTree(tree[key],searchFilter,{walkable,ignore:ignore2}),typeof tempReturn<\"u\"))return tempReturn}return tempReturn}init_buffer_global();function formatString(string,values){for(let val in values){let replacement=values[val];typeof replacement==\"function\"&&(replacement=replacement()),replacement!==void 0&&(replacement===null&&(replacement=\"null\"),Array.isArray(replacement)&&(replacement=JSON.stringify(replacement)),typeof replacement==\"object\"&&replacement!==null&&(replacement=replacement.toString()),string=string.replace(new RegExp(`{{${val}}}`,\"g\"),replacement?.toString()??\"null\"))}return string}init_buffer_global();function memoizeObject(object){let proxy=new Proxy(object,{get:function(obj,mod){if(typeof mod==\"symbol\")return null;if(Object.prototype.hasOwnProperty.call(obj,mod)){if(Object.getOwnPropertyDescriptor(obj,mod)?.get){let value=obj[mod];delete obj[mod],obj[mod]=value}return obj[mod]}},set:function(obj,mod,value){return typeof mod==\"symbol\"||Object.prototype.hasOwnProperty.call(obj,mod)?!1:(obj[mod]=value,!0)}});return Object.defineProperty(proxy,\"hasOwnProperty\",{value:function(prop){return this[prop]!==void 0}}),proxy}init_buffer_global();function getNestedProp(object,path2,skipLast){if(!path2)return object;let split2=path2.split(\".\");return skipLast&&split2.pop(),split2.reduce((acc,curr)=>acc&&acc[curr],object)}init_buffer_global();init_buffer_global();var filter_exports={};__export(filter_exports,{byDestructure:()=>byDestructure,byDisplayName:()=>byDisplayName,byKeys:()=>byKeys,byPrototypeKeys:()=>byPrototypeKeys,byRegex:()=>byRegex,bySource:()=>bySource,byStoreName:()=>byStoreName,byStrings:()=>byStrings,combine:()=>combine,not:()=>not});init_buffer_global();function assign(filter,args){return Object.assign(filter,{[Symbol.for(\"BetterDiscord.Filter\")]:args})}function byKeys(props,filter=m=>m){return assign(module=>{if(!module||typeof module!=\"object\"&&typeof module!=\"function\")return!1;let component=filter(module);if(!component)return!1;for(let p=0;p<props.length;p++)if(!(props[p]in component))return!1;return!0},{props,filter})}function byPrototypeKeys(fields,filter=m=>m){return assign(module=>{if(!module||typeof module!=\"object\"&&typeof module!=\"function\")return!1;let component=filter(module);if(!component||!component.prototype)return!1;for(let f=0;f<fields.length;f++)if(!(fields[f]in component.prototype))return!1;return!0},{fields,filter})}function byRegex(search,filter=m=>m){return assign(module=>{let method=filter(module);if(!method)return!1;let methodString=\"\";try{methodString=method.toString([])}catch{methodString=method.toString()}return methodString.search(search)!==-1},{search,filter})}function bySource(...searches){let moduleCache=webpackRequire.m;return assign((_,module)=>{let id=module?.id;if(!id)return!1;let source;try{source=moduleCache[id].toString()}catch{return!1}if(!source)return!1;for(let i=0;i<searches.length;i++){let search=searches[i];if(typeof search==\"string\"){if(!source.includes(search))return!1}else if(!search.test(source))return!1}return!0},{searches})}function byStrings(...strings){return assign(module=>{if(typeof module!=\"function\")return!1;try{let str=String(module);for(let s of strings)if(!str.includes(s))return!1;return!0}catch{return!1}},{strings})}function byDisplayName(name){return assign(module=>module&&module.displayName===name,{name})}function byStoreName(name){return assign(module=>module?._dispatchToken&&module?.getName?.()===name,{name})}function byDestructure(...properties){return assign(module=>{if(typeof module!=\"function\")return!1;let str=String(module),end=str.indexOf(\"}=\");for(;end!==-1;){let start2=str.lastIndexOf(\"{\",end);if(start2!==-1){let names=str.substring(start2+1,end).split(\",\").map(p=>p.split(\":\")[0].split(\"=\")[0].trim());if(properties.every(p=>names.includes(p)))return!0}end=str.indexOf(\"}=\",end+2)}return!1},{properties})}function combine(...filters){return assign((exports,module,id)=>filters.every(filter=>filter(exports,module,id)),{filters})}function not(filter){return assign((exports,module,id)=>!filter(exports,module,id),{filter})}init_buffer_global();init_buffer_global();var hasThrown=new WeakSet,wrapModuleFilter=filter=>Object.assign((exports,module,moduleId)=>{try{return exports instanceof Window||exports?.default?.remove&&exports?.default?.set&&exports?.default?.clear&&exports?.default?.get&&!exports?.default?.sort||exports.remove&&exports.set&&exports.clear&&exports.get&&!exports.sort||exports?.default?.getToken||exports?.default?.getEmail||exports?.default?.showToken||exports.getToken||exports.getEmail||exports.showToken?!1:filter(exports,module,moduleId)}catch(error){return hasThrown.has(filter)||Logger.warn(\"WebpackModules~getModule\",\"Module filter threw an exception.\",error,{filter,module}),hasThrown.add(filter),!1}},{__originalFilter:filter}),wrapDeclarationFilter=filter=>Object.assign(value=>{try{return filter(value)}catch(error){return hasThrown.has(filter)||Logger.warn(\"WebpackModules~getModule\",\"Declaration filter threw an exception.\",error,{filter}),hasThrown.add(filter),!1}},{__originalFilter:filter});function getDeclaration(module,filter,withKey){let wrappedFilter=wrapDeclarationFilter(filter);for(let name in module.declarations)if(wrappedFilter(module.declarations[name]))return withKey?[module.declarations,name]:module.declarations[name];for(let name of Object.keys(module.exports??{}))if(wrappedFilter(module.exports[name]))return withKey?[module.exports,name]:module.exports[name]}var TypedArray=Object.getPrototypeOf(Uint8Array);function shouldSkipModule(exports){return!!(!(typeof exports==\"object\"||typeof exports==\"function\")||!exports||exports.TypedArray||exports===window||exports===document.documentElement||exports[Symbol.toStringTag]===\"DOMTokenList\"||exports===Symbol||exports instanceof Window||exports instanceof TypedArray||exports.$$loader&&exports.$$baseObject||exports.Z?.$$loader&&exports.Z?.$$baseObject)}function getDefaultKey(module){if(\"A\"in module.exports)return\"A\";if(\"Ay\"in module.exports)return\"Ay\";if(module.exports.__esModule&&\"default\"in module.exports)return\"default\"}var makeException=()=>new Error(\"Module search failed!\");init_buffer_global();var data=new Map,WebpackCache=class{static get(id){return data.get(id)}static set(id,moduleId){data.set(id,moduleId)}static getIdFromStack(){}};init_buffer_global();init_buffer_global();init_buffer_global();function mapObject(...args){let mappers=args.pop(),modules2=args,mapped=Object.create(null),mapperKeys=Object.keys(mappers);for(let i=0;i<modules2.length;i++){let module=modules2[i],moduleKeys=Object.keys(module??{});for(let j=0;j<moduleKeys.length;j++){let searchKey=moduleKeys[j];if(Object.prototype.hasOwnProperty.call(module,searchKey))for(let k=0;k<mapperKeys.length;k++){let key=mapperKeys[k];Object.prototype.hasOwnProperty.call(mappers,key)&&(Object.prototype.hasOwnProperty.call(mapped,key)||mappers[key](module[searchKey])&&Object.defineProperty(mapped,key,{get(){return module[searchKey]},set(value){module[searchKey]=value},enumerable:!0,configurable:!1}))}}}for(let i=0;i<mapperKeys.length;i++){let key=mapperKeys[i];Object.prototype.hasOwnProperty.call(mapped,key)||Object.defineProperty(mapped,key,{value:void 0,enumerable:!0,configurable:!1})}return Object.defineProperty(mapped,Symbol(\"betterdiscord.mapObject\"),{value:{modules:modules2,mappers},configurable:!1}),mapped}init_buffer_global();function cache(factory){let value={count:0},cacher=()=>{if(value.count++>limit-1&&cacher.reset(),\"current\"in value)return value.current;let current=factory();return value.current=current,current};cacher.hasValue=()=>\"current\"in value,cacher.reset=()=>{\"current\"in value&&delete value.current,value.count=0};let limit=1/0;return cacher.CALL_LIMIT=limit,Object.defineProperty(cacher,\"CALL_LIMIT\",{get:()=>limit,set:v=>{if(typeof v!=\"number\"||isNaN(v)||v<=0||Math.round(v)!==v)throw new Error(\"Unable to set max call threshold. Value is not a positive int\");limit=v,cacher.reset()}}),cacher.get=void 0,Object.defineProperty(cacher,\"get\",{get:()=>cacher()}),cacher}cache.proxy=(factory,typeofIsObject=!1,CALL_LIMIT=1/0)=>{let handlers={},cFactory=cache(factory);cFactory.CALL_LIMIT=CALL_LIMIT;let cacheFactory=()=>{if(!cFactory.hasValue())return cFactory();let cached2=cFactory();return cached2 instanceof Object?cached2:(cFactory.reset(),cFactory())};for(let key of Object.getOwnPropertyNames(Reflect)){let handler=Reflect[key];if(key===\"get\"){handlers.get=(_,prop,r2)=>prop===\"prototype\"?cacheFactory().prototype??Function.prototype:prop===Symbol.for(\"betterdiscord.cache.proxy\")?cFactory:Reflect.get(cacheFactory(),prop,r2);continue}if(key===\"ownKeys\"){handlers.ownKeys=()=>{let keys2=Reflect.ownKeys(cacheFactory());return!typeofIsObject&&!keys2.includes(\"prototype\")&&keys2.push(\"prototype\"),keys2};continue}handlers[key]=function(target,...args){return handler.apply(this,[cacheFactory(),...args])}}return new Proxy(Object.assign(typeofIsObject?{}:function(){},{[Symbol.for(\"betterdiscord.cache.proxy\")]:cFactory}),handlers)};function*getWithKey(filter,{target=null,...rest}={}){yield target??=getModule(exports=>Object.values(exports).some(filter),rest),yield target&&Object.keys(target).find(k=>filter(target[k]))}function getById(id,options={}){let{raw,fatal}=options,module=webpackRequire.c[id];if(!shouldSkipModule(module?.exports))return raw?module:module.exports;if(fatal)throw makeException()}function getMangled(filter,mappers,options={}){typeof filter==\"string\"||filter instanceof RegExp?filter=bySource(filter):Array.isArray(filter)&&(filter=bySource(...filter)),options.raw??=options.mapDeclarations??!1;let module=typeof filter==\"number\"?getById(filter,options):getModule(filter,options);return module?(options.raw&&(module=module[options.mapDeclarations?\"declarations\":\"exports\"]),mapObject(module,mappers)):{}}function getBulk(...queries){let returnedModules=Array(queries.length);if(queries.length===0)return returnedModules;let shouldExitEarly=!0;queries=queries.map((query,i)=>(query.all&&(shouldExitEarly=!1),{...query,filter:wrapModuleFilter(query.filter),cacheId:query.cacheId||(query.cacheId===null?void 0:WebpackCache.getIdFromStack(i))}));let count=0,shouldExit=()=>shouldExitEarly&&count===queries.length;for(let i=0;i<queries.length;i++){let{firstId,filter}=queries[i];if(!firstId)continue;let module=webpackRequire.c[firstId];if(!module)continue;let matched=getMatched(module,filter,queries[i]);matched&&(count++,returnedModules[i]=matched)}if(shouldExit())return returnedModules;for(let i=0;i<queries.length;i++){if(i in returnedModules)continue;let{all,cacheId,filter}=queries[i];if(all||!cacheId)continue;let id=WebpackCache.get(cacheId);if(!id)continue;let module=webpackRequire.c[id];if(!module)continue;let matched=getMatched(module,filter,queries[i]);matched&&(count++,returnedModules[i]=matched)}if(shouldExit())return returnedModules;let keys2=Object.keys(webpackRequire.c);webpack:for(let i=0;i<keys2.length;i++){let module=webpackRequire.c[keys2[i]];if(!shouldSkipModule(module.exports))for(let index=0;index<queries.length;index++){let{all=!1,cacheId,filter}=queries[index];if(!all&&index in returnedModules)continue;let matched=getMatched(module,filter,queries[index]);if(matched){if(!all){if(count++,returnedModules[index]=matched,cacheId&&WebpackCache.set(cacheId,keys2[i]),shouldExit())break webpack;continue}returnedModules[index]??=[],returnedModules[index].push(matched)}}}if(!isFromLazySearch()){let missing=queries.map((options,index)=>({filter:options.filter,options,index})).filter(({options,index})=>!options.all&&(!(index in returnedModules)||isIncomplete(options,returnedModules[index])));for(let[query,value]of legacyBulk(missing,getMatched)){let index=query.index;(!isIncomplete(query.options,value)||!(index in returnedModules))&&(returnedModules[index]=value)}for(let index=0;index<queries.length;index++){let query=queries[index],exists2=index in returnedModules;if(query.map){if(!exists2){if(query.fatal)throw makeException();returnedModules[index]={}}}else if(query.all){if((!exists2||returnedModules[index].length===0)&&query.fatal)throw makeException();exists2||(returnedModules[index]=[])}else if(!exists2&&query.fatal)throw makeException()}}return returnedModules}function getBulkKeyed(queries){let modules2=getBulk(...Object.values(queries));return Object.fromEntries(Object.keys(queries).map((key,index)=>[key,modules2[index]]))}function getProxy(filter,options={}){return cache.proxy(()=>getModule(filter,{...options,fatal:!0}),options.typeofIsObject)}function getMangledProxy(filter,mappers,options={}){return cache.proxy(()=>getMangled(filter,mappers,{...options,fatal:!0}))}var ChunkIdRegex=/.{1}\\.e\\(\"(\\d+)\"\\)/g,FinalModuleIdRegex=/.{1}\\.bind\\(.{1},\\s*(\\d+)\\s*\\)/g,CreatePromiseId=/createPromise:\\s*\\(\\)\\s*=>\\s*([^}]+)\\.then\\(.{1}\\.bind\\(.{1},\\s*(\\d+)\\)\\)/g,LazyChunkRegex=/Promise\\.all\\(\\[((?:\\w\\.e\\(\"?\\d+\"?\\),?)+)\\]\\)\\.then\\(\\w(?:\\.\\w)?\\.bind\\(\\w,\\s*\"?(\\d+)\"?\\)\\)/g,ContentCache=new Map,queue={isFlushing:!1,_scheduled:!1,_queue:[],_flushSync(){if(this._queue.length===0){this._scheduled=!1;return}if(this.isFlushing=!0,this._queue.length===1){let[{resolve:resolve2,query:{filter,...options}}]=this._queue;resolve2({state:\"resolved\",value:getModule(filter,options)}),this._queue.length=0,this._scheduled=!1,this.isFlushing=!1;return}let result=getBulk(...this._queue.map(x=>x.query));for(let index=0;index<this._queue.length;index++)this._queue[index].resolve({state:\"resolved\",value:result[index]});this._queue.length=0,this._scheduled=!1,this.isFlushing=!1},_scheduleFlush(){this._scheduled||(this._scheduled=!0,queueMicrotask(()=>this._flushSync()))},enqueue(filter,options){if(options?.signal?.aborted)return options?.fatal?Promise.reject(makeException()):Promise.resolve({state:\"aborted\"});let{promise,resolve:resolve2,reject}=Promise.withResolvers(),onAbort=()=>{options?.fatal?reject(makeException()):resolve2({state:\"aborted\"}),options.signal.removeEventListener(\"abort\",onAbort);let index=this._queue.indexOf(lazyQueue);index!==-1&&this._queue.splice(index,1)};options?.signal?.addEventListener(\"abort\",onAbort);let lazyQueue={query:{...options,fatal:!1,filter},resolve:value=>{options?.signal?.removeEventListener(\"abort\",onAbort),resolve2(value)}};return this._queue.push(lazyQueue),this._scheduleFlush(),promise}};function isFromLazySearch(){return queue.isFlushing}async function getLazy(filter,options={}){let{signal:abortSignal,fatal=!1}=options;options.cacheId||(options.cacheId=null);let state=await queue.enqueue(filter,options);if(state.state===\"resolved\"&&typeof state.value<\"u\")return state.value;if(state.state===\"aborted\"){if(fatal)throw makeException();return}return filter=wrapModuleFilter(filter),new Promise((resolve2,reject)=>{let cancel=()=>void lazyListeners.delete(listener),onAbort=()=>{cancel(),abortSignal?.removeEventListener(\"abort\",onAbort),fatal?reject(makeException()):resolve2(void 0)},listener=(_,module)=>{let match=getMatched(module,filter,options);match&&(resolve2(match),cancel())};lazyListeners.add(listener),abortSignal?.addEventListener(\"abort\",onAbort)})}async function forceLoad(id){if(typeof webpackRequire.m[id]>\"u\")return[];let text=String(webpackRequire.m[id]),loadedModules=[],match;for(;(match=CreatePromiseId.exec(text))!==null;){let promiseBody=match[1],bindId=match[2],chunkIds2=[],chunkMatches=promiseBody.matchAll(ChunkIdRegex);for(let chunkMatch2 of chunkMatches)chunkIds2.push(chunkMatch2[1]);let finalId=parseInt(bindId,10);await Promise.all(chunkIds2.map(cid=>webpackRequire.e(cid)));let loadedModule=webpackRequire(finalId);loadedModules.push(loadedModule)}let chunkIds=[],chunkMatch;for(;(chunkMatch=ChunkIdRegex.exec(text))!==null;)chunkIds.push(chunkMatch[1]);let bindMatches=text.matchAll(FinalModuleIdRegex);for(let bindMatch of bindMatches){await Promise.all(chunkIds.map(cid=>webpackRequire.e(cid)));let loadedModule=webpackRequire(bindMatch[1]);loadedModules.push(loadedModule)}return loadedModules}var strip=str=>str.replace(/\\s+/g,\"\");async function loadEntry(string){if(!string)return null;let start2=String(string);if(!start2)return null;let end=strip(start2),chunks=Array.from(end.matchAll(LazyChunkRegex));if(chunks.length===0)return null;let entries=[];return await Promise.all(chunks.map(async([,rawChunkIds,entryPoint])=>{let chunkIds=Array.from(rawChunkIds.matchAll(ChunkIdRegex),m=>m[1]);chunkIds.length!==0&&(await Promise.all(chunkIds.map(async id=>{let path2=webpackRequire.u(id);if(!(path2==null||path2.includes(\"undefined.js\")))try{if(await ContentCache.getOrInsertComputed(id,()=>fetch(webpackRequire.p+path2).then(r2=>r2.text()).then(text=>/importScripts\\(|self\\.postMessage/.test(text))))return;await webpackRequire.e(id)}catch(e){Logger.error(e)}})),webpackRequire.m[entryPoint]&&(webpackRequire(entryPoint),entries.push(entryPoint)))})),entries.map(x=>webpackRequire(x))}function getMatched(module,filter,options){let{defaultExport=!0,searchExports=!1,searchDefault=!0,raw=!1,withKey=!1,map,mapDeclarations=!1,mapExports=!1}=options;if(shouldSkipModule(module.exports))return;if(filter(module.exports,module,module.id))return options.declarationFilter?getDeclaration(module,options.declarationFilter,withKey):map?mapObject(mapDeclarations?mapExports?[module.exports,module.declarations]:module.declarations:module.exports,map):raw?module:withKey?[module,\"exports\"]:module.exports;if(!searchExports&&!searchDefault)return;let defaultKey,searchKeys=[];searchExports?searchKeys.push(...Object.keys(module.exports)):searchDefault&&(defaultKey=getDefaultKey(module))&&searchKeys.push(defaultKey);for(let i=0;i<searchKeys.length;i++){let key=searchKeys[i],exported2=module.exports[key];if(!shouldSkipModule(exported2)&&filter(exported2,module,module.id))return options.declarationFilter?getDeclaration(module,options.declarationFilter,withKey):map?mapObject(raw?module.exports:mapDeclarations?mapExports?[exported2,module.declarations]:module.declarations:exported2,map):raw?module:!defaultExport&&defaultKey===key?withKey?[module,\"exports\"]:module.exports:withKey?[module.exports,key]:exported2}}function getModule(filter,options={}){if(filter=wrapModuleFilter(filter),options.firstId){let module=webpackRequire.c[options.firstId];if(module){let matched=getMatched(module,filter,options);if(matched)return matched}}let cacheId=options.cacheId;if(!cacheId&&cacheId!==null&&(cacheId=WebpackCache.getIdFromStack()),cacheId){let id=WebpackCache.get(cacheId),module=webpackRequire.c[id];if(module){let matched=getMatched(module,filter,options);if(matched)return matched}}let keys2=Object.keys(webpackRequire.c);for(let i=0;i<keys2.length;i++){let module=webpackRequire.c[keys2[i]],matched=getMatched(module,filter,options);if(matched)return cacheId&&WebpackCache.set(cacheId,keys2[i]),matched}let legacy=isFromLazySearch()?void 0:legacyMatch(filter,options,getMatched);if(legacy)return legacy;if(options.fatal)throw makeException()}function getAllModules(filter,options={}){let{defaultExport=!0,searchExports=!1,searchDefault=!0,raw=!1,fatal=!1,withKey=!1,map,mapDeclarations,mapExports}=options;filter=wrapModuleFilter(filter);let modules2=[],webpackModules=Object.values(webpackRequire.c);for(let i=0;i<webpackModules.length;i++){let module=webpackModules[i];if(shouldSkipModule(module.exports))continue;if(filter(module.exports,module,module.id))if(options.declarationFilter){let declared=getDeclaration(module,options.declarationFilter,withKey);declared&&modules2.push(declared)}else map?modules2.push(mapObject(mapDeclarations?mapExports?[module.exports,module.declarations]:module.declarations:module.exports,map)):modules2.push(raw?module:withKey?[module,\"exports\"]:module.exports);if(!searchExports&&!searchDefault)continue;let defaultKey,searchKeys=[];searchExports?searchKeys.push(...Object.keys(module.exports)):searchDefault&&(defaultKey=getDefaultKey(module))&&searchKeys.push(defaultKey);for(let j=0;j<searchKeys.length;j++){let key=searchKeys[j],exported2=module.exports[key];if(!shouldSkipModule(exported2)&&filter(exported2,module,module.id)){if(options.declarationFilter){let declared=getDeclaration(module,options.declarationFilter,withKey);declared&&modules2.push(declared);continue}if(!defaultExport&&defaultKey===key){map?modules2.push(mapObject(mapDeclarations?mapExports?[module.exports,module.declarations]:module.declarations:module.exports,map)):modules2.push(withKey?[module,\"exports\"]:module.exports);continue}map?modules2.push(mapObject(raw?module.exports:mapDeclarations?mapExports?[exported2,module.declarations]:module.declarations:exported2,map)):modules2.push(raw?module:withKey?[module.exports,key]:exported2)}}}if(fatal&&modules2.length===0)throw makeException();return modules2}init_buffer_global();function getByKeys(keys2,options={}){return getModule(byKeys(keys2),options)}function getLazyByKeys(keys2,options={}){return getLazy(byKeys(keys2),options)}function getByStrings(strings,options={}){return getModule(byStrings(...strings),options)}function getBySource(sources,options={}){return getModule(bySource(...sources),options)}init_buffer_global();var Flux;function getStore(name){return Flux||(Flux=getModule(m=>m.Store?.getAll,{firstId:311907,cacheId:\"core-stores-Flux\"})),Flux?Flux.Store.getAll().find(store=>store.getName()===name):getModule(filter_exports.byStoreName(name))}var Stores=new Proxy({},{ownKeys(){return Flux||(Flux=getModule(m=>m.Store?.getAll,{firstId:311907,cacheId:\"core-stores-Flux\"})),Flux?[...new Set(Flux.Store.getAll().map(store=>store.getName()).filter(m=>m.length>3))]:[]},getOwnPropertyDescriptor(){return{enumerable:!0,configurable:!0}},get(target,key){return typeof target[key]>\"u\"?target[key]=getStore(key):target[key]},set(){throw new Error(\"[WebpackModules~Stores] Setting stores is not allowed.\")}});Object.entries(Stores);var SyncModules=getBulkKeyed({React:{filter:filter_exports.byKeys([\"createElement\",\"cloneElement\"]),firstId:483362,cacheId:\"core-React\"},ReactSpring:{filter:filter_exports.byKeys([\"useTransition\",\"animated\"]),firstId:429783,cacheId:\"core-ReactSpring\"},SimpleMarkdown:{filter:filter_exports.byKeys([\"defaultReactOutput\"]),firstId:791332,searchExports:!0,cacheId:\"core-SimpleMarkdown\"},Dispatcher:{filter:filter_exports.byKeys([\"dispatch\",\"subscribe\",\"register\"]),searchExports:!0,firstId:570140,cacheId:\"core-Dispatcher\"},Tooltip:{filter:filter_exports.byPrototypeKeys([\"renderTooltip\"]),searchExports:!0,firstId:481060,cacheId:\"core-Tooltip\"},AccessibilityContext:{filter:m=>m?._currentValue?.reducedMotion,searchExports:!0,firstId:159691,cacheId:\"core-AccessibilityContext\"},ChannelActions:{filter:filter_exports.byKeys([\"selectPrivateChannel\"]),firstId:287734,cacheId:\"core-ChannelActions\"},LayerProvider:{filter:filter_exports.bySource('.Ay)(\"App\")'),firstId:750506,searchExports:!0,cacheId:\"core-LayerProvider\",map:{AppLayerContainer:m=>m.displayName==\"AppLayerContainer\",AppLayerProvider:m=>m.displayName==\"AppLayerProvider\",AppLayer:m=>m.displayName==\"AppLayer\"}},ReactConciler:{filter:filter_exports.bySource(\".errorRecoveryDisabledLanes|=\"),cacheId:\"core-ReactConciler\",map:{stack:filter_exports.byStrings(\"value:\",\".set\"),errorStack:filter_exports.byStrings(\"react.dev/errors/\"),enqueueConcurrentRenderForLane:filter_exports.byRegex(/\\((\\w+),(\\w+)\\)\\{return \\w+\\(\\1,null,null,\\2\\),\\w+\\(\\1\\)\\}$/),scheduleUpdateOnFiber:filter_exports.byStrings(\".cancelPendingCommit)&&(\")},mapDeclarations:!0}});SyncModules.Tooltip??=props=>props.children?.({})??null;var MemoModules=memoizeObject({get InviteActions(){return getByKeys([\"createInvite\"],{firstId:846293,cacheId:\"core-InviteActions\"})},get SimpleMarkdownWrapper(){return getByKeys([\"reactParserFor\"],{firstId:46054,cacheId:\"core-SimpleMarkdownWrapper\"})},get promptToUpload(){return getByStrings([\"getUploadCount\",\".UPLOAD_FILE_LIMIT_ERROR\"],{searchExports:!0,firstId:518960,cacheId:\"core-promptToUpload\"})},get RemoteModule(){return getByKeys([\"setBadge\"],{firstId:837921,cacheId:\"core-RemoteModule\"})},get UserAgentInfo(){return getByKeys([\"os\",\"layout\"],{firstId:214958,cacheId:\"core-UserAgentInfo\"})},get MessageUtils(){return getByKeys([\"sendMessage\"],{firstId:843472,cacheId:\"core-MessageUtils\"})},get LinkParser(){return getModule(m=>m.html&&m.requiredFirstCharacters?.[0]===\"[\",{firstId:694403,cacheId:\"core-LinkParser\"})},get DiscordMarkdown(){return getModule(m=>m?.prototype?.render&&m.rules,{firstId:558179,cacheId:\"core-DiscordMarkdown\"})},get Layout(){return getBySource([\"$Root\",\"buildLayout\"],{searchDefault:!1,firstId:419954,cacheId:\"core-Layout\"})},get NoticesBaseClasses(){return getByKeys([\"container\",\"base\",\"sidebar\"],{cacheId:\"core-NoticesBaseClasses\"})},get NoticesPageClasses(){return getByKeys([\"errorPage\"],{cacheId:\"core-NoticesPageClasses\"})},get ViewClasses(){return getByKeys([\"standardSidebarView\"],{cacheId:\"core-ViewClasses\"})}}),DiscordModules=Object.assign(MemoModules,SyncModules),discordmodules_default=DiscordModules;init_buffer_global();init_buffer_global();init_buffer_global();var en_us_default={Panels:{plugins:\"Plugins\",themes:\"Themes\",customcss:\"Custom CSS\",updates:\"Updates\"},Collections:{settings:{name:\"Settings\",general:{name:\"General\",voiceDisconnect:{name:\"Voice Disconnect\",note:\"Disconnect from voice server when closing Discord\"},showToasts:{name:\"Show Toasts\",note:\"Shows a small notification for important information\"},mediaKeys:{name:\"Disable Media Keys\",note:\"Prevents Discord from hijacking your media keys after playing a video.\"},themeAttributes:{name:\"Theme Attributes\",note:\"Adds attributes to various elements to assist in theming.\"},notificationPosition:{name:\"Notification\",note:\"Lets you choose where you want notifications to popup.\"},notificationEnabled:{name:\"Show Notifications\",note:\"Prevents or allows notifications to be shown on screen.\"}},store:{name:\"Addon Store\",alwaysEnable:{name:\"Always Enable\",note:\"When enabled by default addons downloaded via the addon store will be enabled.\"},addonEmbeds:{name:\"Addon Embeds\",note:\"Embeds the addon store cards into chat.\"}},window:{name:\"Window Preferences\",removeMinimumSize:{name:\"Remove Minimum Size\",note:\"Removes Discord's forced minimum window size of 800x500\"},transparency:{name:\"Enable Transparency\",note:\"Enables the main window to be see-through (requires restart)\"},frame:{name:\"Window Frame\",note:\"Adds the native os window frame to the main window\"},roundedCorners:{name:\"Rounded Corners\",note:\"Whether a frameless window should have rounded corners\"},acceptFirstMouse:{name:\"Accept First Mouse Click\",note:\"Whether clicking an inactive window will also click through to the web contents\"},vibrancy:{name:\"Vibrancy\",note:\"Add a type of vibrancy effect to the window\",options:{none:\"None\",titlebar:\"Titlebar\",selection:\"Selection\",menu:\"Menu\",popover:\"Popover\",sidebar:\"Sidebar\",header:\"Header\",sheet:\"Sheet\",window:\"Window\",hud:\"Hud\",\"fullscreen-ui\":\"Fullscreen UI\",tooltip:\"Tooltip\",content:\"Content\",\"under-window\":\"Under Window\",\"under-page\":\"Under Page\"}},visualEffectState:{name:\"Visual Effect State\",note:\"Specify how the material appearance should reflect window activity state\",options:{followWindow:\"Follow Window\",active:\"Active\",inactive:\"Inactive\"}},backgroundMaterial:{name:\"Background Material\",note:\"Set the window's system-drawn background material, including behind the non-client area\",options:{auto:\"Auto\",none:\"None\",mica:\"Mica\",acrylic:\"Acrylic\",tabbed:\"Tabbed\"}}},addons:{name:\"Addon Manager\",addonErrors:{name:\"Show Addon Errors\",note:\"Shows a modal with plugin/theme errors\"},editAction:{name:\"Edit Action\",note:\"Where plugins & themes appear when editing\",options:{detached:\"Detached Window\",external:\"External Window\",system:\"System Editor\"}},checkForUpdates:{name:\"Automatically Check For Updates\",note:\"Periodically checks for updates to your addons and core BD\"},updateInterval:{name:\"Update Check Interval\",note:\"How often to check for addon/core updates\"}},customcss:{name:\"Custom CSS\",customcss:{name:\"Custom CSS\",note:\"Enables the Custom CSS tab\"},liveUpdate:{name:\"Live Update\",note:\"Updates the css as you type\"},startDetached:{name:\"Start Detached\",note:\"Clicking the Custom CSS tab opens the editor in a separate window\"},nativeOpen:{name:\"Open in Native Editor\",note:\"Clicking the Custom CSS tab opens your custom css in your native editor\"},openAction:{name:\"Editor Location\",note:\"Where Custom CSS should open by default\",options:{settings:\"Settings Menu\",detached:\"Detached Window\",external:\"External Window\",system:\"System Editor\"}}},developer:{name:\"Developer Options\",debuggerHotkey:{name:\"Debugger Hotkey\",note:\"Allows activating debugger when pressing F8 with DevTools open\"},reactDevTools:{name:\"React Developer Tools\",note:\"Injects your local installation of React Developer Tools into Discord\"},inspectElement:{name:\"Inspect Element Hotkey\",note:\"Enables the inspect element hotkey (ctrl + shift + c) that is common in most browsers\"},devToolsWarning:{name:\"Stop DevTools Warning\",note:'Stops Discord from printing out their \"Hold Up!\" message'},debugLogs:{name:\"Debug Logs\",note:\"Outputs everything from the console into the debug.log file in the BetterDiscord folder\"},devTools:{name:\"DevTools\",note:\"Enables toggling DevTools with ctrl+shift+i (cmd+option+i on macOS)\"},webpackSourceViewer:{name:\"Webpack Source Viewer\",note:\"Quickly view webpack modules in developer tools\"}},editor:{name:\"Editor Options\",theme:{name:\"Theme\",note:\"The theme for the code editor\",options:{system:\"System\",\"vs-dark\":\"Dark\",vs:\"Light\",\"hc-black\":\"High Contrast Black\",\"hc-light\":\"High Contrast Light\"}},lineNumbers:{name:\"Line Numbers\",note:\"Enables showing line numbers on the side of the editor\"},fontSize:{name:\"Font Size\",note:\"Size of the font (pt) to use in the editor\"},minimap:{name:\"Minimap\",note:\"Enables showing the code minimap on the side of the editor\"},hover:{name:\"Reference Tooltips\",note:\"Enables showing the reference tooltips when hovering rules and selectors\"},quickSuggestions:{name:\"Quick Suggestions\",note:\"Enables showing the autocomplete suggestions as you type\"},insertSpaces:{name:\"Insert Spaces\",note:\"Insert spaces instead of tabs\"},tabSize:{name:\"Tab Size\",note:\"The number of spaces a tab is equal to\"},renderWhitespace:{name:\"Show Whitespace\",note:\"When whitespace should be shown by the editor\",options:{all:\"Always\",none:\"Never\",selection:\"Selection\"}},alwaysOnTop:{name:\"Always On Top\",note:\"Make the editor window always be on top\"}}}},Addons:{title:\"{{name}} v{{version}} by {{author}}\",byline:\"by {{author}}\",openFolder:{plugin:\"Open Plugin Folder\",theme:\"Open Theme Folder\"},openStore:{plugin:\"Open Plugin Store\",theme:\"Open Theme Store\"},storeMessage:{plugin:\"Browse and install official community plugins\",theme:\"Browse and install official community themes\"},store:\"Store\",viewInstalled:{plugin:\"View Installed Plugins\",theme:\"View Installed Themes\"},reload:\"Reload\",addonSettings:\"Settings\",website:\"Website\",source:\"Source\",invite:\"Support Server\",donate:\"Donate\",patreon:\"Patreon\",name:\"Name\",author:\"Author\",version:\"Version\",added:\"Date Added\",modified:\"Date Modified\",releaseDate:\"Release Date\",lastUpdated:\"Last Update\",isEnabled:\"Enabled\",popularity:\"Popularity\",isInstalled:\"Installed\",downloads:\"Downloads\",likes:\"Likes\",listView:\"List View\",gridView:\"Grid View\",enableAll:\"Enable All\",disableAll:\"Disable All\",enableAllWarning:{plugin:`Enabling all plugins can cause temporary lag and unexpected errors.\n\n(Hold shift while clicking to skip this prompt!)`,theme:`Enabling all themes can cause temporary lag and unexpected errors.\n\n(Hold shift while clicking to skip this prompt!)`},search:{plugin:{zero:\"No plugins to search\",one:\"Search one plugin\",other:\"Search {{count}} plugins\"},theme:{zero:\"No themes to search\",one:\"Search one theme\",other:\"Search {{count}} themes\"}},results:{zero:\"No Results\",one:\"{{count}} Result\",other:\"{{count}} Results\"},editAddon:\"Edit\",deleteAddon:\"Delete\",downloadAddon:\"Download\",confirmDelete:\"Are you sure you want to delete {{name}}?\",confirmationText:\"You have unsaved changes to {{name}}. Closing this window will lose all those changes.\",enabled:\"{{name}} has been enabled.\",disabled:\"{{name}} has been disabled.\",couldNotEnable:\"{{name}} could not be enabled.\",couldNotDisable:\"{{name}} could not be disabled.\",couldNotStart:\"{{name}} could not be started.\",couldNotStop:\"{{name}} could not be stopped.\",settingsError:\"Could not open settings for {{name}}\",methodError:\"{{method}} could not be fired.\",unknownAuthor:\"Unknown Author\",noDescription:\"Description not provided.\",noSettings:\"{{name}} does not have a settings panel.\",isDisabled:\"{{name}} is disabled.\",alreadyExists:{plugin:\"There is already a plugin with name {{name}}\",theme:\"There is already a theme with name {{name}}\"},metaError:\"META could not be parsed.\",missingNameData:\"META missing name data.\",metaNotFound:\"META was not found.\",compileError:\"Could not be compiled. See console for details.\",wasUnloaded:\"{{name}} was unloaded.\",blankSlateHeader:{plugin:\"You don't have any plugins!\",theme:\"You don't have any themes!\"},blankSlateMessage:{plugin:\"Grab some from [our website]({{link}}) and add them to your plugin folder.\",theme:\"Grab some from [our website]({{link}}) and add them to your theme folder.\"},blankSlateHeaderGeneric:\"You don't have anything!\",blankSlateMessageGeneric:\"You should probably get some.\",wasLoaded:\"{{name}} v{{version}} was loaded.\",failedToDownload:{plugin:\"Failed to download plugin {{name}}\",theme:\"Failed to download theme {{name}}\"},successfullyDownload:\"Successfully downloaded {{name}}\",alreadyInstalled:\"{{name}} is already installed\",failedToFetch:\"Unable to get addons\",new:\"New\",updated:\"Updated\",downloadCount:{one:\"{{count}} Download\",other:\"{{count}} Downloads\"},likeCount:{one:\"{{count}} Like\",other:\"{{count}} Likes\"},tags:\"Tags\",preview:\"Preview\",official:\"Official\",manyEnabled:{plugin:{one:\"One plugin has been enabled.\",other:\"{{count}} plugins have been enabled.\"},theme:{one:\"One theme has been enabled.\",other:\"{{count}} themes have been enabled.\"}}},CustomCSS:{confirmationText:\"You have unsaved changes to your Custom CSS. Closing this window will lose all those changes.\",update:\"Update\",save:\"Save\",openNative:\"Open in System Editor\",openDetached:\"Detach Window\",settings:\"Editor Settings\",editorTitle:\"Custom CSS Editor\",cssInstallSuccess:\"CSS was successfully added into CustomCSS.\",cssInstalled:\"CSS installed!\",cssInstallError:\"CSS failed to be added into CustomCSS.\",cssReverted:\"CSS was reverted.\",cssReverting:\"Changes will be reverted in 10 seconds\",cssKept:\"CSS changes kept permanently\",cssIsDetached:\"Editor is detached\"},Modals:{confirmAction:\"Are You Sure?\",installCss:\"Are you sure you want to add this CSS to your Custom CSS?\",addonCrashed:\"This plugin has been disabled to prevent crashes. Please report this issue to the developer.\",okay:\"Okay\",done:\"Done\",cancel:\"Cancel\",nevermind:\"Nevermind\",close:\"Close\",name:\"Name\",message:\"Message\",error:\"Error\",addonErrors:\"Addon Errors\",restartRequired:\"Restart Required\",restartNow:\"Restart Now\",restartLater:\"Restart Later\",additionalInfo:\"Additional Info\",restartPrompt:\"In order to take effect, Discord needs to be restarted. Do you want to restart now?\",changelog:\"Changelog\",debuglog:\"Your debug log file has exceeded 100MB, would you like to clear the log?\",automaticallyEnable:\"Automatically Enable\"},Sorting:{sortBy:\"Sort By\",order:\"Order\",ascending:\"Ascending\",descending:\"Descending\"},WindowPrefs:{enabledInfo:`This option requires a transparent theme in order to work properly. On Windows this may break your aero snapping and maximizing.\n\nIn order to take effect, Discord needs to be restarted. Do you want to restart now?`,disabledInfo:\"In order to take effect, Discord needs to be restarted. Do you want to restart now?\"},Toasts:{recoveryFailed:\"Recovery incomplete. Some actions failed to complete.\"},Updater:{updateFailed:\"Update Failed!\",updateFailedMessage:\"BetterDiscord failed to update. Please download the latest version of the installer from our website (https://betterdiscord.app/) and reinstall.\",updateSuccessful:\"Update Successful!\",updateAvailable:\"BetterDiscord has a new update (v{{version}})\",viewUpdates:\"View Updates\",addonUpdaterNotificationTitle:\"Addon Updater\",addonUpdatesAvailable:{plugin:{one:\"One plugin has an update!\",other:\"{{count}} plugins have updates!\"},theme:{one:\"One theme has an update!\",other:\"{{count}} themes have updates!\"}},addonUpdated:\"{{name}} has been updated to version {{version}}!\",addonUpdateFailed:\"Failed to update {{name}}. Please try again later.\",checking:\"Checking for updates!\",finishedChecking:\"Finished checking for updates!\",checkForUpdates:\"Check For Updates!\",updateAll:\"Update All!\",noUpdatesAvailable:\"No updates available.\",versionAvailable:\"Version {{version}} now available!\",upToDateBlankslate:{plugin:\"All of your plugins seem to be up to date!\",theme:\"All of your themes seem to be up to date!\"},updateButton:\"Update!\"},Settings:{customColor:\"Custom Color\",resetSettings:\"Reset Settings\",resetSettingsWarning:\"Resetting your settings returns them all to the original state, this cannot be undone.\"},Socials:{twitter:\"Follow Us!\",github:\"Star Us!\"},Paginator:{back:\"Back\",next:\"Next\"},Recovery:{button:\"Attempt Recovery\",suspect:\"Suspected Addon\",report:\"Report on Github\",safeMode:\"Relaunch in Safe Mode\",joinSupport:\"Join Support Server!\"},ErrorBoundary:{title:\"Something went wrong\",description:{default:\"This component couldn't be shown. Click this message to open the console for details.\",named:\"This component from {{name}} couldn't be shown. Click this message to open the console for details.\",keybind:\"This component couldn't be shown. Click this message or press {{keybind}} to open the console for details.\",namedKeybind:\"This component from {{name}} couldn't be shown. Click this message or press {{keybind}} to open the console for details.\"},short:{default:\"Something ran into an error\",named:\"{{name}} ran into an error\"},retry:\"Try Again\",copy:\"Copy Error\",copied:\"Copied\"},KeyboardShortcut:{command:\"Command\",option:\"Option\",shift:\"Shift\",control:\"Control\"},Table:{search:\"Search\",noMatches:\"No matches\",none:\"None\",duplicate:\"Duplicate\",delete:\"Delete\",emptyTitle:\"Nothing here yet\",emptyBody:\"Add a row to get started.\",add:\"Add\",rowActions:\"Row actions\",reorder:\"Reorder row {{index}}\",actionsFor:\"Actions for row {{index}}\",remove:\"Remove {{name}}\",count:\"{{count}} {{name}}\",item:{one:\"item\",other:\"items\"},selected:{one:\"{{count}} selected\",other:\"{{count}} selected\"}}};var ru_default={Panels:{plugins:\"Плагины\",themes:\"Тем\",customcss:\"Быстрый CSS\",updates:\"Обновления\"},Collections:{settings:{name:\"Настройки\",general:{name:\"Основные\",voiceDisconnect:{name:\"Отключение голосового чата\",note:\"Отключает от голосового чата, когда Discord закрыт\"},showToasts:{name:\"Показывать уведомления\",note:\"Показывает небольшие уведомления с важной информацией\"},mediaKeys:{name:\"Отключить медиа кнопки\",note:\"Предотвращает перехват мультимедийных кнопок Discord'ом после воспроизведения видео.\"},themeAttributes:{name:\"Атрибуты для тем\",note:\"Добавляет атрибуты к различным элементам для помощи в оформлении.\"},notificationPosition:{name:\"Уведомление\",note:\"Позволяет вам выбрать место показа уведомлений.\"},notificationEnabled:{name:\"Отображать уведомления\",note:\"Запрещает или позволяет отображать уведомления на экране.\"}},store:{name:\"Магазин расширений\",alwaysEnable:{name:\"Всегда включено\",note:\"При включении этой опции все плагины и темы, скачанные из магазина, будут автоматически активированы после установки.\"},addonEmbeds:{name:\"Встраивание карточек дополнений\",note:\"Встраивает карточки из магазина дополнений прямо в чат.\"}},window:{name:\"Настройки окна\",removeMinimumSize:{name:\"Удалить минимальные размеры\",note:\"Удаляет минимальный размер окна Discord'а 800x500\"},transparency:{name:\"Включить прозрачность\",note:\"Делает основное окно прозрачным (нужна перезагрузка)\"},frame:{name:\"Шапка окна\",note:\"Добавляет встроенную шапку окна системы к основному окну\"},roundedCorners:{name:\"\",note:\"\"},acceptFirstMouse:{name:\"Принять первый клик мыши\",note:\"Нажатие на неактивное окно также нажимает на веб содержимое\"},vibrancy:{name:\"Вибрация\",note:\"Добавить эффект вибрации в окно\",options:{none:\"Не задано\",titlebar:\"Заголовок\",selection:\"Выбор\",menu:\"Меню\",popover:\"Всплывать\",sidebar:\"Боковая панель\",header:\"Заголовок\",sheet:\"Лист\",window:\"Окно\",hud:\"Hud\",\"fullscreen-ui\":\"Полноэкранный интерфейс\",tooltip:\"Всплывающая подсказка\",content:\"Материал\",\"under-window\":\"Под окном\",\"under-page\":\"Под страницей\"}},visualEffectState:{name:\"Состояние визуального эффекта\",note:\"Указать, как материал должен отражать состояние оконной активности\",options:{followWindow:\"Перейти к окну\",active:\"Активен\",inactive:\"Неактивен\"}},backgroundMaterial:{name:\"Фоновый материал\",note:\"Установите рисунок фона окна в фоновом режиме, в том числе за пределами области\",options:{auto:\"Авто\",none:\"Не задано\",mica:\"Непрозрачный\",acrylic:\"Полупрозрачный\",tabbed:\"Размытый\"}}},addons:{name:\"Менеджер дополнений\",addonErrors:{name:\"Показывать ошибки расширений\",note:\"Скрывает модальные окна с ошибками плагина/темы\"},editAction:{name:\"Действие редактирования\",note:\"Где показывать плагины и темы при редактировании\",options:{detached:\"Отдельное окно\",external:\"Внешнее окно\",system:\"Системный редактор\"}},checkForUpdates:{name:\"Автоматически проверять наличие обновлений\",note:\"Проверять обновления автоматически\"},updateInterval:{name:\"Интервал проверки обновлений\",note:\"Как часто проверять наличие обновлений дополнения/ядра\"}},customcss:{name:\"Пользовательский CSS\",customcss:{name:\"Пользовательский CSS\",note:\"Включить кнопку быстрого CSS\"},liveUpdate:{name:\"Обновление в прямом эфире\",note:\"Обновляет ваш CSS, когда вы пишите\"},startDetached:{name:\"Открыть отдельно\",note:\"При нажатии на вкладку Быстрый CSS редактор открывается в отдельном окне\"},nativeOpen:{name:\"Открыть во встроенном редакторе\",note:\"Нажатие по вкладке Быстрый CSS открывает ваш быстрый CSS в вашем встроенном редакторе\"},openAction:{name:\"Положение редактора\",note:\"Где ваш Быстрый CSS должен быть открыт по умолчанию\",options:{settings:\"Настройки меню\",detached:\"Отдельное окно\",external:\"Внешнее окно\",system:\"Системный редактор\"}}},developer:{name:\"Настройки разработчика\",debuggerHotkey:{name:\"Горячая кнопка отладчика\",note:\"Активирует отладку при нажатии F8 при открытым меню разработчика\"},reactDevTools:{name:\"Инструменты React разработчика\",note:\"Внедряет вашу локальную установку React Developer Tools в Discord\"},inspectElement:{name:\"Горячая кнопка инспектора элементов\",note:\"Включает поведение комбинации клавиш инспектора элементов (ctrl + shift + c), как в большинстве браузеров\"},devToolsWarning:{name:\"Убрать предупреждение в консоли\",note:'Останавливает отправку сообщения \"Hold Up!\"'},debugLogs:{name:\"Журнал отладки\",note:\"Записывает весь вывод из консоли в файл debug.log в папке BetterDiscord\"},devTools:{name:\"Меню разработчика\",note:\"Включает возможность открыть меню разработчика при нажатии ctrl+shift+i\"},webpackSourceViewer:{name:\"Просмотр исходного кода Webpack\",note:\"Быстрый просмотр модулей webpack в инструментах разработчика\"}},editor:{name:\"Редактор настроек\",theme:{name:\"Тема\",note:\"Тема для редактора кода\",options:{system:\"Система\",\"vs-dark\":\"Тёмная\",vs:\"Светлая\",\"hc-black\":\"Чёрный с высоким контрастом\",\"hc-light\":\"Светлый с высоким контрастом\"}},lineNumbers:{name:\"Номер строк\",note:\"Включить показатель строк в стороне редактора\"},fontSize:{name:\"Размер шрифта\",note:\"Размер шрифта (в пикселях) в редакторе\"},minimap:{name:\"Мини карта\",note:\"Включает показ кода в мини карте в стороне редактора\"},hover:{name:\"Справочные подсказки\",note:\"Включает показ справочных подсказок при наведении мыши над правилами и переключателями\"},quickSuggestions:{name:\"Предложения\",note:\"Включает подсказки автодополнения прямо во время набора текста\"},insertSpaces:{name:\"Вставлять пробелы\",note:\"Подставлять пробелы вместо табуляции\"},tabSize:{name:\"Размер табуляции\",note:\"Сколько пробелов ставить вместо одного нажатия Tab\"},renderWhitespace:{name:\"Показывать пробелы\",note:\"Когда пробел должен быть показан редактором\",options:{all:\"Всегда\",none:\"Никогда\",selection:\"Выбор\"}},alwaysOnTop:{name:\"Всегда сверху\",note:\"Сделать окно редактора всегда поверх него\"}}}},Addons:{title:\"{{name}} v{{version}} от {{author}}\",byline:\"от {{author}}\",openFolder:{plugin:\"Открыть папку плагинов\",theme:\"Открыть папку тем\"},openStore:{plugin:\"Открыть магазин плагинов\",theme:\"Открыть магазин тем\"},storeMessage:{plugin:\"Официальные плагины\",theme:\"Официальные темы\"},store:\"Магазин\",viewInstalled:{plugin:\"Посмотреть установленные плагины\",theme:\"Посмотреть установленные темы\"},reload:\"Перезагрузить\",addonSettings:\"Настройки\",website:\"Сайт\",source:\"Источник\",invite:\"Сервер поддержки\",donate:\"Донат\",patreon:\"Patreon\",name:\"Имя\",author:\"Автор\",version:\"Версия\",added:\"Дата добавления\",modified:\"Дата изменения\",releaseDate:\"Дата выхода\",lastUpdated:\"Последнее обновление\",isEnabled:\"Включено\",popularity:\"Популярность\",isInstalled:\"Установленные\",downloads:\"Загрузки\",likes:\"Лайки\",listView:\"Список\",gridView:\"Сетка\",enableAll:\"Включить все\",disableAll:\"Отключить все\",enableAllWarning:{plugin:`Включение всех плагинов может привести к временным задержкам и неожиданным ошибкам.\n\n(Удерживайте shift при нажатии, чтобы пропустить эту подсказку!)`,theme:`Включение всех тем может привести к временным задержкам и неожиданным ошибкам.\n\n(Удерживайте shift при нажатии, чтобы пропустить эту подсказку!)`},search:{plugin:{one:\"{{count}} Плагин\",few:\"{{count}} Плагина\",many:\"{{count}} Плагинов\",other:\"{{count}} Плагинов\"},theme:{one:\"{{count}} Тема\",few:\"{{count}} Темы\",many:\"{{count}} Тем\",other:\"{{count}} Тем\"}},results:{one:\"{{count}} Результат\",few:\"{{count}} Результата\",many:\"{{count}} Результатов\",other:\"{{count}} Результатов\"},editAddon:\"Редактировать\",deleteAddon:\"Удалить\",downloadAddon:\"Скачать\",confirmDelete:\"Вы уверены, что хотите удалить {{name}}?\",confirmationText:\"У вас есть несохраненные изменения в {{name}}. При закрытии этого окна все изменения будут потеряны.\",enabled:\"{{name}} включён.\",disabled:\"{{name}} выключен.\",couldNotEnable:\"{{name}} не может быть включён.\",couldNotDisable:\"{{name}} не может быть отключён.\",couldNotStart:\"{{name}} не может быть запущен.\",couldNotStop:\"{{name}} не может быть остановлен.\",settingsError:\"Не удалось открыть настройки для {{name}}\",methodError:\"{{method}} не может быть уволен.\",unknownAuthor:\"Неизвестный автор\",noDescription:\"Нету описания.\",noSettings:\"{{name}} не имеет панели настроек.\",isDisabled:\"{{name}} выключен.\",alreadyExists:{plugin:\"Уже существует плагин с именем {{name}}\",theme:\"Уже существует тема с именем {{name}}\"},metaError:\"Не удалось проанализировать метаданные.\",missingNameData:\"В метаданных отсутствуют данные об имени.\",metaNotFound:\"Метаданные не найдены.\",compileError:\"Не удалось скомпилировать. Посмотрите в консоле для дополнительной информации.\",wasUnloaded:\"{{name}} был выгружен.\",blankSlateHeader:{plugin:\"У вас нет плагинов!\",theme:\"У вас нет тем!\"},blankSlateMessage:{plugin:\"Скачай плагин с нашего [сайта]({{link}}) и закинь в папку с плагинами.\",theme:`Скачай тему с нашего [сайта]({{link}}) и закинь в папку с темами.\n`},blankSlateHeaderGeneric:\"У тебя пока ничего нет!\",blankSlateMessageGeneric:\"Надо бы чего-нибудь скачать.\",wasLoaded:\"{{name}} v{{version}} был загружен.\",failedToDownload:{plugin:\"Не удалось скачать плагин {{name}}\",theme:\"Не удалось скачать тему {{name}}\"},successfullyDownload:\"{{name}} Успешно загружен\",alreadyInstalled:\"{{name}} Уже установлен\",failedToFetch:\"Не удалось загрузить дополнения\",new:\"Новый\",updated:\"Обновлено\",downloadCount:{one:\"{{count}} Загрузка\",few:\"{{count}} Загрузки\",many:\"{{count}} Загрузок\",other:\"{{count}} Загрузок\"},likeCount:{one:\"{{count}} Лайк\",few:\"{{count}} Лайка\",many:\"{{count}} Лайков\",other:\"{{count}} Лайков\"},tags:\"Теги\",preview:\"Предпросмотр\",official:\"Официальный\",manyEnabled:{plugin:{one:\"{{count}} Плагин включён\",few:\"{{count}} Плагина включено\",many:\"{{count}} Плагинов включено\",other:\"{{count}} Плагинов включено\"},theme:{one:\"{{count}} Тема включена\",few:\"{{count}} Темы включено\",many:\"{{count}} Тем включено\",other:\"{{count}} Тем включено\"}}},CustomCSS:{confirmationText:\"У вас есть не сохраненные изменения в быстром CSS.  При закрытии этого окна все изменения будут потеряны.\",update:\"Обновить\",save:\"Сохранить\",openNative:\"Открыть в системном редакторе\",openDetached:\"Отдельное окно\",settings:\"Настройки редактора\",editorTitle:\"Редактор быстрого CSS\",cssInstallSuccess:\"CSS успешно добавлен в пользовательский CSS.\",cssInstalled:\"CSS установлен!\",cssInstallError:\"Не удалось добавить CSS в пользовательский CSS.\",cssReverted:\"CSS отменён.\",cssReverting:\"Изменения будут отменены через 10 секунд\",cssKept:\"Изменения CSS сохранены навсегда\",cssIsDetached:\"Редактор отсоединён\"},Modals:{confirmAction:\"Ты уверен?\",installCss:\"Ты уверен, что хочешь добавить этот CSS в свой пользовательский CSS?\",addonCrashed:\"Этот плагин отключён во избежание вылетов. Сообщите об этой проблеме разработчику.\",okay:\"Ок\",done:\"Готово\",cancel:\"Отмена\",nevermind:\"Забей\",close:\"Закрыть\",name:\"Имя\",message:\"Сообщение\",error:\"Ошибка\",addonErrors:\"Ошибки расширений\",restartRequired:\"Требуется перезагрузка\",restartNow:\"Перезагрузить сейчас\",restartLater:\"Перезагрузить позже\",additionalInfo:\"Дополнительная информация\",restartPrompt:\"Чтобы изменения вступили в силу, необходимо перезапустить Discord. Перезапустить сейчас?\",changelog:\"Журнал изменений\",debuglog:\"Файл лога отладки превысил 100 МБ. Очистить лог?\",automaticallyEnable:\"Включать автоматически\"},Sorting:{sortBy:\"Сортировать по\",order:\"Порядок\",ascending:\"По возрастанию\",descending:\"По убыванию\"},WindowPrefs:{enabledInfo:`Для правильной работы этой опции требуется прозрачная тема.  В Windows это может нарушить вашу aero snapping и максимизацию.\n\n\n\nЧтобы изменения вступили в силу, необходимо перезапустить Discord.  Вы хотите перезапустить сейчас?`,disabledInfo:\"Чтобы изменения вступили в силу, необходимо перезапустить Discord.  Вы хотите перезапустить сейчас?\"},Toasts:{recoveryFailed:\"Восстановление не завершено. Некоторые действия не удалось выполнить.\"},Updater:{updateFailed:\"Ошибка обновления\",updateFailedMessage:\"Не удалось обновить BetterDiscord. Пожалуйста скачайте последнюю версию загрузчика с нашего сайта (https://betterdiscord.app/) и переустановите программу.\",updateSuccessful:\"Обновление успешно!\",updateAvailable:\"BetterDiscord имеет обновление (v{{version}})\",viewUpdates:\"Посмотреть обновления\",addonUpdaterNotificationTitle:\"Обновление дополнений\",addonUpdatesAvailable:{plugin:{one:\"{{count}} Плагин требует обновления!\",few:\"{{count}} Плагина требуют обновления!\",many:\"{{count}} Плагинов требуют обновления!\",other:\"{{count}} Плагинов требуют обновления!\"},theme:{one:\"{{count}} Тема требует обновления!\",few:\"{{count}} Темы требуют обновления!\",many:\"{{count}} Тем требуют обновления!\",other:\"{{count}} Тем требуют обновления!\"}},addonUpdated:\"{{name}} был обновлен до версии {{version}}\",addonUpdateFailed:\"Не удалось обновить {{name}}. Попробуй позже.\",checking:\"Проверить обновления!\",finishedChecking:\"Проверка обновлений завершена!\",checkForUpdates:\"Проверить обновления!\",updateAll:\"Обновить всё!\",noUpdatesAvailable:\"Нету доступных обновлений.\",versionAvailable:\"Версия {{version}} доступна!\",upToDateBlankslate:{plugin:\"Похоже, все твои плагины уже обновлены!\",theme:\"Похоже, все твои темы уже обновлены!\"},updateButton:\"Обновить!\"},Settings:{customColor:\"Свой цвет\",resetSettings:\"Сбросить настройки\",resetSettingsWarning:\"Сброс настроек вернёт всё к исходным значениям. Отменить это нельзя.\"},Socials:{twitter:\"Подпишитесь на нас!\",github:\"Поставь нам звезду!\"},Paginator:{back:\"Назад\",next:\"Далее\"},Recovery:{button:\"Попытаться восстановить\",suspect:\"Подозреваемый аддон\",report:\"Сообщить об ошибке на GitHub\",safeMode:\"Перезапустить в безопасном режиме\",joinSupport:\"Присоединиться к Серверу Поддержки!\"},ErrorBoundary:{title:\"\",description:{default:\"\",named:\"\",keybind:\"\",namedKeybind:\"\"},short:{default:\"\",named:\"\"},retry:\"\",copy:\"\",copied:\"\"},KeyboardShortcut:{command:\"\",option:\"\",shift:\"\",control:\"\"},Table:{search:\"Поиск\",noMatches:\"Нет совпадений\",none:\"Не задано\",duplicate:\"Дубликат\",delete:\"Удалить\",emptyTitle:\"Здесь ещё ничего нет\",emptyBody:\"Добавьте строку, чтобы начать.\",add:\"Добавить\",rowActions:\"Действия строк\",reorder:\"Изменить порядок строки {{index}}\",actionsFor:\"Действия для строки {{index}}\",remove:\"Удалить {{name}}\",count:\"{{count}} {{name}}\",item:{one:\"объект\",few:\"объекты\",many:\"объекты\",other:\"объекты\"},selected:{one:\"{{count}} выбран\",few:\"{{count}} выбрано\",many:\"{{count}} выбрано\",other:\"{{count}} выбрано\"}}};var uk_default={Panels:{plugins:\"Плагіни\",themes:\"Теми\",customcss:\"Кастомний CSS\",updates:\"Оновлення\"},Collections:{settings:{name:\"Налаштування\",general:{name:\"Загальні\",voiceDisconnect:{name:\"Відключення голосового чату\",note:\"Від’єднується від голосового чату сервера при закритті Discord\"},showToasts:{name:\"Показувати сповіщення\",note:\"Показує маленькі сповіщення з важливою інформацією\"},mediaKeys:{name:\"Вимкнути медіаклавіші\",note:\"Не дозволяє Discord перехоплювати медіаклавіші після відтворення відео.\"},themeAttributes:{name:\"Атрибути теми\",note:\"Додає атрибути до різних елементів для полегшення створення тем.\"},notificationPosition:{name:\"Сповіщення\",note:\"Дозволяє вибрати, де саме мають з’являтися сповіщення.\"},notificationEnabled:{name:\"Показувати сповіщення\",note:\"Забороняє або дозволяє показувати сповіщення на екрані.\"}},store:{name:\"Магазин доповнень\",alwaysEnable:{name:\"Завжди увімкнено\",note:\"Якщо за замовчуванням увімкнено, доповнення, завантажені через магазин доповнень, будуть увімкнені.\"},addonEmbeds:{name:\"Вбудовані доповнення\",note:\"Вбудовує картки магазину доповнень у чат.\"}},window:{name:\"Налаштування вікна\",removeMinimumSize:{name:\"Прибрати мінімальний розмір\",note:\"Прибирає примусовий мінімальний розмір вікна 800x500\"},transparency:{name:\"Увімкнути прозорість\",note:\"Дозволяє зробити головне вікно прозорим (потрібне перезавантаження)\"},frame:{name:\"Віконна рамка\",note:\"Використовує системну рамку операційної системи для головного вікна\"},roundedCorners:{name:\"\",note:\"\"},acceptFirstMouse:{name:\"\",note:\"\"},vibrancy:{name:\"\",note:\"\",options:{none:\"\",titlebar:\"\",selection:\"\",menu:\"\",popover:\"\",sidebar:\"\",header:\"\",sheet:\"\",window:\"\",hud:\"\",\"fullscreen-ui\":\"\",tooltip:\"\",content:\"\",\"under-window\":\"\",\"under-page\":\"\"}},visualEffectState:{name:\"\",note:\"\",options:{followWindow:\"\",active:\"\",inactive:\"\"}},backgroundMaterial:{name:\"\",note:\"\",options:{auto:\"\",none:\"\",mica:\"\",acrylic:\"\",tabbed:\"\"}}},addons:{name:\"Керування доповненнями\",addonErrors:{name:\"Показувати помилки доповнень\",note:\"Показує діалогове вікно з помилками плагінів/тем\"},editAction:{name:\"Дія при редагуванні\",note:\"Де відображаються плагіни та теми під час редагування\",options:{detached:\"Окреме вікно\",external:\"Зовнішнє вікно\",system:\"Системний редактор\"}},checkForUpdates:{name:\"Автоматична перевірка наявності оновлень\",note:\"Періодично перевіряє наявність оновлень для ваших доповнень та основної версії BD\"},updateInterval:{name:\"Інтервал перевірки оновлень\",note:\"Як часто перевіряти наявність оновлень для доповнень та ядра\"}},customcss:{name:\"Кастомний CSS\",customcss:{name:\"Редактор кастомних CSS\",note:\"Увімкнути вкладку кастомного CSS\"},liveUpdate:{name:\"Оновлення в режимі реального часу\",note:\"Оновлює CSS під час введення тексту\"},startDetached:{name:\"Редактор в окремому вікні\",note:\"При натисканні на вкладку «Кастомний CSS» редактор відкривається в окремому вікні\"},nativeOpen:{name:\"Відкрити у вбудованому редакторі\",note:\"При натисканні на вкладку «Кастомний CSS» ваш власний CSS відкриється у вбудованому редакторі\"},openAction:{name:\"Розташування редактора\",note:\"Де має відкриватися «Кастомний CSS» за замовчуванням?\",options:{settings:\"Меню налаштувань\",detached:\"В окремому вікні\",external:\"Зовнішнє вікно\",system:\"Системний редактор\"}}},developer:{name:\"Налаштування розробника\",debuggerHotkey:{name:\"Гаряча клавіша налагоджувача\",note:\"Дозволяє активувати налагоджувач при натисканні клавіші F8\"},reactDevTools:{name:\"Інструменти розробника React\",note:\"Інтегрує вашу локальну інсталяцію React Developer Tools у Discord\"},inspectElement:{name:\"Гаряча клавіша перевірки елементу\",note:\"Вмикає гарячу клавішу перевірки елементу (ctrl+shift+c), яка використовується у більшості браузерів\"},devToolsWarning:{name:\"Припинити відображати попередження в DevTools\",note:\"Запобігає відображенню попередження «Hold Up!» у Discord\"},debugLogs:{name:\"Журнали налагодження\",note:\"Виводить все з консолі у файл debug.log в теці BetterDiscord\"},devTools:{name:\"Інструменти розробника\",note:`Дозволяє перемикати \"Інструменти розробника\" за\nдопомогою ctrl+shift+i`},webpackSourceViewer:{name:\"\",note:\"\"}},editor:{name:\"Параметри редактора\",theme:{name:\"Теми\",note:\"Тема для редактора коду\",options:{system:\"Системна\",\"vs-dark\":\"Темна\",vs:\"Світла\",\"hc-black\":\"Чорний з високим контрастом\",\"hc-light\":\"Світлий з високим контрастом\"}},lineNumbers:{name:\"Нумерація рядків\",note:`Дозволяє відображати нумерацію рядків\nзбоку редактора`},fontSize:{name:\"Розмір шрифту\",note:\"Розмір шрифту (в пікселях pt), для використовування в редакторі\"},minimap:{name:\"Міні-карта\",note:\"Увімкнути відображення міні-карти коду збоку від редактора\"},hover:{name:\"Довідкові підказки\",note:\"Увімкнути відображення довідкових підказок при наведенні курсору на правила та селектори\"},quickSuggestions:{name:\"Швидкі пропозиції\",note:\"Увімкнути відображення пропозицій автозавершення під час введення тексту\"},insertSpaces:{name:\"Вставляти пробіли\",note:\"Вставляє пробіли замість табуляцій\"},tabSize:{name:\"Розмір табуляції\",note:\"Кількість пробілів, якій дорівнює табуляція\"},renderWhitespace:{name:\"Показати пробіли\",note:\"Коли редактор повинен відображати пробіли\",options:{all:\"Завжди\",none:\"Ніколи\",selection:\"Під час виділення\"}},alwaysOnTop:{name:\"\",note:\"\"}}}},Addons:{title:\"{{name}} у{{version}} від {{author}}\",byline:\"від {{author}}\",openFolder:{plugin:\"Відкрити папку з плагінами\",theme:\"Відкрити папку з темами\"},openStore:{plugin:\"Відкрити магазин плагінів\",theme:\"Відкрити магазин тем\"},storeMessage:{plugin:\"Переглядайте та встановлюйте офіційні плагіни спільноти\",theme:\"Переглядайте та встановлюйте офіційні теми спільноти\"},store:\"Магазин\",viewInstalled:{plugin:\"Переглянути встановлені плагіни\",theme:\"Переглянути встановлені теми\"},reload:\"Перезавантажити\",addonSettings:\"Налаштування\",website:\"Сайт\",source:\"Вихідний код\",invite:\"Сервер підтримки\",donate:\"Пожертвувати\",patreon:\"Патреон\",name:\"Ім'я\",author:\"Автор\",version:\"Версія\",added:\"Дата додавання\",modified:\"Дата зміни\",releaseDate:\"Дата виходу\",lastUpdated:\"Останнє оновлення\",isEnabled:\"Увімкнено\",popularity:\"Популярність\",isInstalled:\"Встановлено\",downloads:\"Завантаження\",likes:\"Вподобання\",listView:\"Список\",gridView:\"Табличний\",enableAll:\"Увімкнути все\",disableAll:\"Вимкнути все\",enableAllWarning:{plugin:`Увімкнення всіх плагінів може спричинити тимчасові затримки та несподівані помилки.\n\n(Утримуйте клавішу Shift під час натискання, щоб пропустити це повідомлення!)`,theme:`Увімкнення всіх тем може спричинити тимчасові затримки та несподівані помилки.\n\n(Утримуйте клавішу Shift під час натискання, щоб пропустити це повідомлення!)`},search:{plugin:{one:\"Пошук одного плагіна\",few:\"Пошук {{count}} плагінів\",many:\"Пошук {{count}} плагінів\",other:\"Пошук {{count}} плагіна\"},theme:{one:\"Пошук одної теми\",few:\"Пошук {{count}} тем\",many:\"Пошук {{count}} тем\",other:\"Пошук {{count}} теми\"}},results:{one:\"{{count}} Результат\",few:\"{{count}} Результати\",many:\"{{count}} Результатів\",other:\"{{count}} Результату\"},editAddon:\"Редагувати\",deleteAddon:\"Вилучити\",downloadAddon:\"Завантажити\",confirmDelete:\"Ти впевнений, що хочеш вилучити {{name}}?\",confirmationText:\"У вас є незбережені зміни в {{name}}. Закриття цього вікна призведе до їх втрати.\",enabled:\"{{name}} увімкнено.\",disabled:\"{{name}} вимкнено.\",couldNotEnable:\"Не вдалося увімкнути {{name}}.\",couldNotDisable:\"Не вдалося вимкнути {{name}}.\",couldNotStart:\"Не вдалося запустити {{name}}\",couldNotStop:\"Не вдалося зупинити {{name}}\",settingsError:\"Не вдалося відкрити налаштування {{name}}\",methodError:\"Не вдалося викликати {{method}}\",unknownAuthor:\"Невідомий автор\",noDescription:\"Опис не надано.\",noSettings:\"\",isDisabled:\"\",alreadyExists:{plugin:\"Плагін з назвою {{name}} вже існує\",theme:\"Тема з назвою {{name}} вже існує\"},metaError:\"META не може бути проаналізована.\",missingNameData:\"Відсутні META-дані імен.\",metaNotFound:\"META не знайдена.\",compileError:\"Не вдалося виконати компіляцію. Детальнішу інформацію дивіться у консолі.\",wasUnloaded:\"{{name}} було вивантажено.\",blankSlateHeader:{plugin:\"У вас немає жодних плагінів!\",theme:\"У вас немає жодної теми!\"},blankSlateMessage:{plugin:\"Завантажте їх з [нашого веб-сайту]({{link}}) і додайте до папки з плагінами.\",theme:\"Завантажте їх з [нашого веб-сайту]({{link}}) і додайте до папки своєї теми.\"},blankSlateHeaderGeneric:\"У тебе нічого немає!\",blankSlateMessageGeneric:\"Варто, мабуть, щось встановити.\",wasLoaded:\"{{name}} v{{version}} було завантажено.\",failedToDownload:{plugin:\"Не вдалося завантажити плагін {{name}}\",theme:\"Не вдалося завантажити тему {{name}}\"},successfullyDownload:\"Файл {{name}} успішно завантажено\",alreadyInstalled:\"{{name}} вже встановлено\",failedToFetch:\"Не вдається завантажити аддон\",new:\"Нові\",updated:\"Оновлено\",downloadCount:{one:\"{{count}} завантаження\",few:\"{{count}} завантаження\",many:\"{{count}} завантажень\",other:\"{{count}} завантаження\"},likeCount:{one:\"{{count}} вподобання\",few:\"{{count}} вподобання\",many:\"{{count}} вподобань\",other:\"{{count}} вподобання\"},tags:\"Теги\",preview:\"Попередній перегляд\",official:\"Офіційний\",manyEnabled:{plugin:{one:\"Увімкнено один плагін.\",few:\"Увімкнено {{count}} плагіни.\",many:\"Увімкнено {{count}} плагінів.\",other:\"Увімкнено {{count}} плагіна.\"},theme:{one:\"Увімкнено одна тема.\",few:\"Увімкнено {{count}} теми.\",many:\"Увімкнено {{count}} тем.\",other:\"Увімкнено {{count}} теми.\"}}},CustomCSS:{confirmationText:\"У тебе є незбережені зміни у кастомному CSS. Закриття цього вікна призведе до їх втрати.\",update:\"Оновити\",save:\"Зберегти\",openNative:\"Відкрити в системному редакторі\",openDetached:\"Відкрити у вбудованому вікні\",settings:\"Налаштування редактора\",editorTitle:\"Редактор кастомного CSS\",cssInstallSuccess:\"CSS було успішно додано до CustomCSS.\",cssInstalled:\"CSS встановлено!\",cssInstallError:\"CSS не вдалося додати до CustomCSS.\",cssReverted:\"CSS було відновлено до попереднього стану.\",cssReverting:\"Зміни будуть скасовані через 10 секунд\",cssKept:\"Зміни в CSS зберігаються назавжди\",cssIsDetached:\"\"},Modals:{confirmAction:\"Ти впевнений?\",installCss:\"Ви впевнені, що хочете додати цей CSS до свого Custom CSS?\",addonCrashed:\"Цей плагін було вимкнено, щоб запобігти збою роботи програми. Будь ласка, повідомте про цю проблему розробнику.\",okay:\"Гаразд\",done:\"Готово\",cancel:\"Скасувати\",nevermind:\"Не звертати уваги\",close:\"Закрити\",name:\"Ім'я\",message:\"Повідомлення\",error:\"Помилка\",addonErrors:\"Помилка доповнення\",restartRequired:\"Потрібний перезапуск\",restartNow:\"Перезапустити зараз\",restartLater:\"Перезапустити пізніше\",additionalInfo:\"Додаткова інформація\",restartPrompt:\"Щоб зміни набрали чинності, потрібно перезапустити Discord. Бажаєш зробити це зараз?\",changelog:\"Журнал змін\",debuglog:\"Розмір вашого файлу журналу налагодження перевищив 100 МБ. Чи бажаєте ви очистити журнал?\",automaticallyEnable:\"Увімкнути автоматично\"},Sorting:{sortBy:\"Сортувати за\",order:\"За порядком\",ascending:\"Зростання\",descending:\"Спадання\"},WindowPrefs:{enabledInfo:`Для правильної роботи цієї опції потрібна прозора тема. У Windows це може призвести до порушення прив'язки та максимізації Aero.\n\nЩоб зміни набули чинності, необхідно перезапустити Discord. Бажаєш зробити це зараз?`,disabledInfo:\"Щоб зміни набули чинності, необхідно перезапустити Discord. Бажаєш зробити це зараз?\"},Toasts:{recoveryFailed:\"Відновлення не завершено. Деякі дії не вдалося виконати.\"},Updater:{updateFailed:\"Оновлення не вдалося!\",updateFailedMessage:\"Оновлення BetterDiscord не вдалося. Будь ласка, завантажте останню версію інсталятора з нашого веб-сайту (https://betterdiscord.app/) і переінсталюйте програму.\",updateSuccessful:\"Оновлення успішне!\",updateAvailable:\"Для BetterDiscord вийшло нове оновлення (v{{version}})\",viewUpdates:\"Переглянути оновлення\",addonUpdaterNotificationTitle:\"Оновлення доповнень\",addonUpdatesAvailable:{plugin:{one:\"Один плагін отримав оновлення!\",few:\"Для {{count}} плагінів доступні оновлення!\",many:\"Для {{count}} плагінів доступні оновлення!\",other:\"Для {{count}} плагінів доступні оновлення!\"},theme:{one:\"Одна тема отримала оновлення!\",few:\"{{count}} теми мають оновлення!\",many:\"{{count}} тем мають оновлення!\",other:\"{{count}} теми мають оновлення!\"}},addonUpdated:\"{{name}} оновлено до версії {{version}}!\",addonUpdateFailed:\"Не вдалося оновити {{name}}. Спробуйте пізніше.\",checking:\"Перевірка наявності оновлень!\",finishedChecking:\"Перевірка оновлень завершена!\",checkForUpdates:\"Перевірити наявність оновлень!\",updateAll:\"Оновити все!\",noUpdatesAvailable:\"Оновлень немає.\",versionAvailable:\"Версія {{version}} вже доступна!\",upToDateBlankslate:{plugin:\"Схоже, всі ваші плагіни оновлені!\",theme:\"Схоже, усі ваші теми оновлені!\"},updateButton:\"Оновити!\"},Settings:{customColor:\"Власний колір\",resetSettings:\"Скинути налаштування\",resetSettingsWarning:\"Скидання налаштувань повертає їх усі до початкового стану; цю дію неможливо скасувати.\"},Socials:{twitter:\"Слідуйте за нами!\",github:\"Поставте нам зірку!\"},Paginator:{back:\"Назад\",next:\"Далі\"},Recovery:{button:\"\",suspect:\"\",report:\"\",safeMode:\"\",joinSupport:\"\"},ErrorBoundary:{title:\"\",description:{default:\"\",named:\"\",keybind:\"\",namedKeybind:\"\"},short:{default:\"\",named:\"\"},retry:\"\",copy:\"\",copied:\"\"},KeyboardShortcut:{command:\"\",option:\"\",shift:\"\",control:\"\"},Table:{search:\"\",noMatches:\"\",none:\"\",duplicate:\"\",delete:\"\",emptyTitle:\"\",emptyBody:\"\",add:\"\",rowActions:\"\",reorder:\"\",actionsFor:\"\",remove:\"\",count:\"\",item:{one:\"\",few:\"\",many:\"\",other:\"\"},selected:{one:\"\",few:\"\",many:\"\",other:\"\"}}};var locales_default={\"en-US\":en_us_default,\"en-GB\":en_us_default,ru:ru_default,uk:uk_default};function isValidPlural(value){return typeof value!=\"object\"||value===null?!1:Object.entries(value).some(([k,v])=>[\"zero\",\"one\",\"two\",\"few\",\"many\",\"other\"].includes(k)&&v)}function isValidTranslation(value){return typeof value==\"string\"&&value!==\"\"||isValidPlural(value)}function isValidLocale(locale){return Object.keys(locales_default).includes(locale)}var ruleCache=new Map,currentLocale,currentFallback,currentTranslations,i18n={get locale(){return currentLocale},get rules(){return ruleCache.get(i18n.locale)},get supportedLocales(){return currentTranslations?Object.keys(currentTranslations):[]},isSupported(abbr){return currentTranslations?Object.keys(currentTranslations).includes(abbr):!1},init(options){let{locale,fallback=\"en-US\",translations}=options;if(!isValidLocale(fallback))throw new Error(`Invalid fallback locale: ${fallback}`);currentFallback=fallback,currentTranslations=translations,i18n.setLocale(locale??fallback)},setLocale(locale){i18n.isSupported(locale)||(Logger.warn(\"i18n\",`Locale ${locale} is not supported, falling back to ${currentFallback}`),locale=currentFallback),currentLocale=locale,!ruleCache.has(currentLocale)&&ruleCache.set(currentLocale,new Intl.PluralRules(currentLocale))},pluralize(target,count){if(typeof target==\"string\")return target;if(typeof count!=\"number\"||isNaN(count))return Logger.warn(\"i18n\",`Invalid count provided for pluralization: ${count}. Returning 'other' form.`),target.other||target.one||\"Translation error\";let selection=\"zero\"in target&&count===0?\"zero\":i18n.rules?.select(count);return selection?selection in target&&target[selection]?target[selection]:target.other||target.one||`Missing plural form: ${selection}`:(Logger.warn(\"i18n\",`No plural selection for ${currentLocale} with count ${count}`),target.other||target.one||\"Translation error\")},context(key,context){let contextKey=`${key}.${context}`,defaultKey=`${key}.default`,target=context?getNestedProp(currentTranslations[currentLocale],contextKey):null;if(isValidTranslation(target)||(target=getNestedProp(currentTranslations[currentLocale],defaultKey)),isValidTranslation(target)||(target=context?getNestedProp(currentTranslations[currentFallback],contextKey):null,isValidTranslation(target)||(target=getNestedProp(currentTranslations[currentFallback],defaultKey)),isValidTranslation(target)))return target},t(key,replacements,formatters){let target=i18n.context(key,replacements?.context);if(isValidTranslation(target)||(target=getNestedProp(currentTranslations[currentLocale],key)),isValidTranslation(target)||(target=getNestedProp(currentTranslations[currentFallback],key)),!isValidTranslation(target))return\"String not found!\";if(isValidPlural(target)&&(target=i18n.pluralize(target,replacements?.count)),replacements){let formatted={...replacements};for(let fkey in formatters)if(!(!formatted[fkey]||typeof formatters[fkey]!=\"function\"))try{formatted[fkey]=formatters[fkey](formatted[fkey].toString())}catch(error){Logger.stacktrace(\"i18n\",`Error formatting ${fkey} in ${key}:`,error),formatted[fkey]=formatted[fkey].toString()}target=formatString(target,formatted)}return typeof target!=\"string\"?\"String not found!\":target},ns(prefix){return{t:(key,replacements,formatters)=>{let fullKey=`${prefix}.${key}`;return i18n.t(fullKey,replacements,formatters)},ns:subPrefix=>i18n.ns(`${prefix}.${subPrefix}`),getFullKey:key=>`${prefix}.${key}`}}};i18n.init({translations:locales_default});var i18n_default=i18n,t=i18n.t;init_buffer_global();init_buffer_global();init_buffer_global();var DefaultSettings=[{type:\"category\",id:\"general\",collapsible:!0,settings:[{type:\"switch\",id:\"voiceDisconnect\",value:!1},{type:\"switch\",id:\"showToasts\",value:!0},{type:\"switch\",id:\"mediaKeys\",value:!1},{type:\"switch\",id:\"themeAttributes\",value:!0},{type:\"position\",id:\"notificationPosition\",value:\"top-right\",inline:!1,enableWith:\"notificationEnabled\"},{type:\"switch\",id:\"notificationEnabled\",value:!0}]},{type:\"category\",id:\"addons\",collapsible:!0,shown:!1,settings:[{type:\"switch\",id:\"addonErrors\",value:!0},{type:\"dropdown\",id:\"editAction\",value:\"detached\",options:[{value:\"detached\"},{value:\"external\"},{value:\"system\"}]},{type:\"switch\",id:\"checkForUpdates\",value:!0},{type:\"slider\",id:\"updateInterval\",value:4,min:2,max:12,step:1,markers:[2,4,6,8,10,12],units:\"hrs\",enableWith:\"checkForUpdates\"}]},{type:\"category\",id:\"store\",collapsible:!0,shown:!1,settings:[{type:\"switch\",id:\"alwaysEnable\",value:!0},{type:\"switch\",id:\"addonEmbeds\",value:!0}]},{type:\"category\",id:\"customcss\",collapsible:!0,shown:!1,settings:[{type:\"switch\",id:\"customcss\",value:!0},{type:\"switch\",id:\"liveUpdate\",value:!0,enableWith:\"customcss\"},{type:\"dropdown\",id:\"openAction\",value:\"settings\",options:[{value:\"settings\"},{value:\"detached\"},{value:\"external\"},{value:\"system\"}],enableWith:\"customcss\"}]},{type:\"category\",id:\"editor\",collapsible:!0,shown:!1,settings:[{type:\"dropdown\",id:\"theme\",value:\"system\",options:[{value:\"system\"},{value:\"vs-dark\"},{value:\"vs\"},{value:\"hc-black\"},{value:\"hc-light\"}]},{type:\"switch\",id:\"lineNumbers\",value:!0},{type:\"switch\",id:\"minimap\",value:!0},{type:\"switch\",id:\"hover\",value:!0},{type:\"switch\",id:\"quickSuggestions\",value:!0},{type:\"switch\",id:\"insertSpaces\",value:!1},{type:\"number\",id:\"tabSize\",min:1,value:4},{type:\"number\",id:\"fontSize\",min:2,value:14},{type:\"dropdown\",id:\"renderWhitespace\",value:\"selection\",options:[{value:\"none\"},{value:\"all\"},{value:\"selection\"}]},{type:\"switch\",id:\"alwaysOnTop\",value:!1}]},{type:\"category\",id:\"window\",collapsible:!0,shown:!1,settings:[{type:\"switch\",id:\"transparency\",value:!1},{type:\"switch\",id:\"removeMinimumSize\",value:!1},{type:\"switch\",id:\"frame\",value:!1,enableWith:\"roundedCorners\"},{type:\"switch\",id:\"roundedCorners\",value:!0,disableWith:\"frame\",hidden:!1},{type:\"switch\",id:\"acceptFirstMouse\",value:!1,hidden:!0},{type:\"dropdown\",id:\"vibrancy\",hidden:!0,value:\"none\",options:[{value:\"none\"},{value:\"titlebar\"},{value:\"selection\"},{value:\"menu\"},{value:\"popover\"},{value:\"sidebar\"},{value:\"header\"},{value:\"sheet\"},{value:\"window\"},{value:\"hud\"},{value:\"fullscreen-ui\"},{value:\"tooltip\"},{value:\"content\"},{value:\"under-window\"},{value:\"under-page\"}]},{type:\"dropdown\",id:\"visualEffectState\",hidden:!0,value:\"followWindow\",options:[{value:\"followWindow\"},{value:\"active\"},{value:\"inactive\"}]},{type:\"dropdown\",id:\"backgroundMaterial\",hidden:!1,value:\"auto\",options:[{value:\"auto\"},{value:\"none\"},{value:\"mica\"},{value:\"acrylic\"},{value:\"tabbed\"}]}]},{type:\"category\",id:\"developer\",collapsible:!0,shown:!1,settings:[{type:\"switch\",id:\"debugLogs\",value:!1},{type:\"switch\",id:\"devTools\",value:!1},{type:\"switch\",id:\"debuggerHotkey\",value:!1,enableWith:\"devTools\"},{type:\"switch\",id:\"reactDevTools\",value:!1,enableWith:\"devTools\"},{type:\"switch\",id:\"inspectElement\",value:!1,enableWith:\"devTools\"},{type:\"switch\",id:\"devToolsWarning\",value:!1,enableWith:\"devTools\"},{type:\"switch\",id:\"webpackSourceViewer\",value:!0,enableWith:\"devTools\"},{type:\"switch\",id:\"canary\",value:config_default.isCanary,hidden:!0}]}];config_default.isDevelopment&&DefaultSettings.push({type:\"category\",id:\"debug\",name:\"Debug\",collapsible:!0,shown:!0,settings:[{name:\"Text test\",note:\"Just testing it\",type:\"text\",id:\"texttest\",value:\"\"},{name:\"Slider test\",note:\"Just testing it\",type:\"slider\",id:\"slidertest\",value:30,min:20,max:50,step:10,units:\"em\",markers:[{label:\"max\",value:50},30,{label:\"min\",value:20},{label:\"anything\",value:40}]},{name:\"Radio test\",note:\"Just testing it\",type:\"radio\",id:\"radiotest\",value:\"test\",options:[{name:\"First\",value:30,description:\"little hint\"},{name:\"IDK\",value:\"test\",description:\"who cares\"},{name:\"Something\",value:666,description:\"something else\"},{name:\"Last\",value:\"last\",description:\"nothing more to add\"}]},{type:\"slider\",id:\"maxWidth\",name:\"Notification Width\",note:\"Maximum width of notifications\",value:370,min:100,max:400,markers:[100,200,300,400],units:\"px\",defaultValue:370,stickToMarkers:!1},{name:\"Keybind test\",note:\"Just testing it\",type:\"keybind\",id:\"keybindtest\",value:[\"Control\",\"H\"]},{name:\"Color test\",note:\"Just testing it\",type:\"color\",id:\"colortest\",value:\"#ff0000\",defaultColor:\"#ffffff\"},{name:\"Table test\",note:\"Just testing it\",type:\"table\",id:\"tabletest\",value:[{keyword:\"test\",mode:\"test\",ids:[\"test1\",\"test2\",\"test3\"],exactMatch:!0,enabled:!0}],columns:{keyword:{type:\"string\",label:\"Keyword\"},mode:{type:\"dropdown\",label:\"Mode\",options:[{label:\"Blacklist\",value:\"Blacklist\"},{label:\"Whitelist\",value:\"Whitelist\"}]},bool1:{type:\"boolean\",label:\"Boolean 1\"},bool2:{type:\"boolean\",label:\"Boolean 2\"},action:{type:\"dropdown\",label:\"Action\",options:[{label:\"Toast\",value:\"Toast\"},{label:\"Log\",value:\"Log\"},{label:\"Ignore\",value:\"Ignore\"}],enableWith:\"enabled\"},actions:{type:\"multiselect\",label:\"Actions\",options:[{label:\"Toast\",value:\"Toast\"},{label:\"Log\",value:\"Log\"},{label:\"Ignore\",value:\"Ignore\"}],enableWith:\"enabled\"},enabled:{type:\"switch\",label:\"Enabled\"}}}]});var settings_default=DefaultSettings;init_buffer_global();init_buffer_global();init_buffer_global();var bridge=__CRYSTAL__.bridge,call=(op,...args)=>{let result=bridge.fs(op,args);if(!result||result.error)throw Object.assign(new Error(result?.error??\"fs: no answer\"),{code:result?.code});return result.value},encodingOf=options=>typeof options==\"string\"?options:options?.encoding,toBytes=content=>content instanceof Uint8Array?new Uint8Array(content):content instanceof ArrayBuffer?new Uint8Array(content):new TextEncoder().encode(String(content)),statsOf=raw=>({...raw,atime:new Date(raw.atimeMs),mtime:new Date(raw.mtimeMs),ctime:new Date(raw.ctimeMs),birthtime:new Date(raw.birthtimeMs),isFile:()=>raw.kind===\"file\",isDirectory:()=>raw.kind===\"dir\",isSymbolicLink:()=>raw.kind===\"link\"}),filesystem={readFile(file,options=\"utf8\"){let bytes=call(\"read\",file),encoding=encodingOf(options);return encoding?import_buffer.Buffer.from(bytes).toString(encoding):import_buffer.Buffer.from(bytes)},writeFile(file,content,options){return call(\"write\",file,toBytes(content),options?.flag===\"a\")},readDirectory(dir,options){let list=call(\"readdir\",dir);return options?.withFileTypes?list.map(item=>({name:item.name,parentPath:dir,isFile:()=>item.kind===\"file\",isDirectory:()=>item.kind===\"dir\",isSymbolicLink:()=>item.kind===\"link\"})):list.map(item=>item.name)},createDirectory:(dir,options)=>call(\"mkdir\",dir,!!options?.recursive),deleteDirectory:(dir,options)=>call(\"rm\",dir,!!options?.recursive,!1),rmSync:(file,options)=>call(\"rm\",file,!!options?.recursive,!!options?.force),unlinkSync:file=>call(\"rm\",file,!1,!1),renameSync:(from,to)=>call(\"rename\",from,to),exists(file){try{return call(\"exists\",file)}catch{return!1}},getRealPath:file=>path_default.resolve(file),getStats:(file,options)=>{try{return statsOf(call(\"stat\",file))}catch(error){if(options?.throwIfNoEntry===!1)return;throw error}},watch(target,options,listener){let callback=typeof options==\"function\"?options:listener,stop=bridge.watch(target,(event,name)=>{try{callback?.(event,name)}catch(error){console.error(\"[CrystalDiscord] fs.watch\",error)}});return{close:()=>stop?.(),on(){return this}}},createWriteStream(file){let chunks=[],done=[];return{write(chunk){return chunks.push(toBytes(chunk)),!0},end(chunk){chunk&&typeof chunk!=\"function\"&&chunks.push(toBytes(chunk)),call(\"write\",file,new Uint8Array(import_buffer.Buffer.concat(chunks)),!1);for(let callback of done)callback()},on(event,callback){return(event===\"finish\"||event===\"close\")&&done.push(callback),this}}}};async function nativeFetch(request2){let body;if(request2.body){let chunks=[];for(;;){let{done,value}=await request2.body.read();if(done)break;chunks.push(value)}body=new Uint8Array(import_buffer.Buffer.concat(chunks))}let answer=await bridge.net(request2.url,{method:request2.method,headers:request2.headers,body,timeout:request2.timeout??void 0}),empty=[101,204,205,304].includes(answer.status),sent=!1;return{url:answer.url,status:answer.status,statusText:answer.statusText,headers:answer.headers,redirected:answer.url!==request2.url,body:empty?null:{async read(){return sent||!answer.body.length?{done:!0,value:void 0}:(sent=!0,{done:!1,value:new Uint8Array(answer.body)})},async cancel(){}}}}function send(method){return(url2,options,callback)=>{typeof options==\"function\"&&(callback=options,options={});let controller=new AbortController,body=options?.form?new URLSearchParams(options.form).toString():options?.body??(options?.formData?String(options.formData):void 0),headers={...options?.headers};return options?.form&&(headers[\"content-type\"]??=\"application/x-www-form-urlencoded\"),bridge.net(String(url2),{method:(method??options?.method??\"GET\").toUpperCase(),headers,body:body===void 0?void 0:toBytes(body)}).then(answer=>{controller.signal.aborted||callback?.(null,{statusCode:answer.status,statusMessage:answer.statusText,headers:answer.headers,url:answer.url,aborted:!1,complete:!0},answer.body)}).catch(error=>callback?.(error)),{abort:()=>controller.abort(),end(){},on(){return this}}}}var https={request:send(null),get:send(\"GET\"),put:send(\"PUT\"),post:send(\"POST\"),delete:send(\"DELETE\"),head:send(\"HEAD\"),createServer(){throw new Error(\"https.createServer is not available\")}},electron={shell:{openExternal:url2=>bridge.openExternal(String(url2)),openPath:target=>bridge.openPath(String(target)),showItemInFolder:target=>bridge.openPath(path_default.dirname(String(target)))},clipboard:{writeText:text=>void navigator.clipboard.writeText(String(text)),readText:()=>\"\"},ipcRenderer:{send(){},sendSync(){},sendToHost(){},invoke:async()=>{},on(){return this},off(){return this},once(){return this},removeListener(){return this}},webUtils:{getPathForFile:()=>\"\"},remote:{}},crypto2={randomBytes:length=>globalThis.crypto.getRandomValues(new Uint8Array(length)),randomUUID:()=>globalThis.crypto.randomUUID(),getRandomValues:array=>globalThis.crypto.getRandomValues(array),webcrypto:globalThis.crypto,createHash(algorithm){let chunks=[];return{update(chunk){return chunks.push(toBytes(chunk)),this},digest(encoding){let hash=import_buffer.Buffer.from(bridge.hash(algorithm,new Uint8Array(import_buffer.Buffer.concat(chunks))));return encoding?hash.toString(encoding):hash}}}},vm={compileFunction(code,params){try{return new Function(...params,code)}catch(error){return{message:error.message,stack:error.stack}}}},os={platform:()=>\"win32\",type:()=>\"Windows_NT\",release:()=>\"10.0.0\",arch:()=>\"x64\",homedir:()=>\"C:\\\\\",tmpdir:()=>\"C:\\\\\",hostname:()=>\"localhost\",cpus:()=>Array.from({length:navigator.hardwareConcurrency||4},()=>({model:\"\",speed:0})),totalmem:()=>8*2**30,freemem:()=>4*2**30,uptime:()=>performance.now()/1e3,EOL:`\\r\n`},remote_default={filesystem,https,electron,crypto:crypto2,vm,nativeFetch,path:path_default,os,net:{},editor:{}};function wrapFunctionWithCallback(func){return function(...args){let params=args.slice(0,-1),callback=args[args.length-1];try{let result=func(...params);callback(null,result)}catch(error){callback(error,null)}}}var readFileSync=wrapFunction(remote_default.filesystem.readFile),writeFileSync=wrapFunction(remote_default.filesystem.writeFile),readdirSync=wrapFunction(remote_default.filesystem.readDirectory),mkdirSync=wrapFunction(remote_default.filesystem.createDirectory),rmdirSync=wrapFunction(remote_default.filesystem.deleteDirectory),existsSync=wrapFunction(remote_default.filesystem.exists),statSync=wrapFunction(remote_default.filesystem.getStats),renameSync=wrapFunction(remote_default.filesystem.renameSync),rmSync=wrapFunction(remote_default.filesystem.rmSync),realpathSync=wrapFunction(remote_default.filesystem.getRealPath),unlinkSync=wrapFunction(remote_default.filesystem.unlinkSync),watch=wrapFunction(remote_default.filesystem.watch),createWriteStream=wrapFunction(remote_default.filesystem.createWriteStream),rmdir=wrapFunctionWithCallback(remote_default.filesystem.deleteDirectory),rm=wrapFunctionWithCallback(remote_default.filesystem.rmSync),rename=wrapFunctionWithCallback(remote_default.filesystem.renameSync),unlink=wrapFunctionWithCallback(remote_default.filesystem.unlinkSync),readFile=wrapFunctionWithCallback(remote_default.filesystem.readFile),readdir=wrapFunctionWithCallback(remote_default.filesystem.readDirectory),mkdir=wrapFunctionWithCallback(remote_default.filesystem.createDirectory),exists=wrapFunctionWithCallback(remote_default.filesystem.exists),stat=wrapFunctionWithCallback(remote_default.filesystem.getStats),realpath=wrapFunctionWithCallback(remote_default.filesystem.getRealPath),writeFile=function(path2,data2,options,callback){typeof options==\"function\"&&(callback=options,options=void 0);try{remote_default.filesystem.writeFile(path2,data2,options),callback?.(null)}catch(error){callback?.(error)}},lstat=stat,lstatSync=statSync,fs_default={readFile,exists,existsSync,lstat,lstatSync,mkdir,mkdirSync,readFileSync,readdir,readdirSync,realpath,realpathSync,rename,renameSync,rm,rmSync,rmdir,rmdirSync,stat,statSync,unlink,unlinkSync,watch,writeFile,writeFileSync,createWriteStream};init_buffer_global();var React=discordmodules_default.React,react_default=React,{Children,Component,Fragment,cloneElement,createContext,createElement,createRef,forwardRef,lazy,memo,startTransition,useCallback,useContext,useDebugValue,useDeferredValue,useEffect,useId,useImperativeHandle,useInsertionEffect,useLayoutEffect,useMemo,useReducer,useRef,useState,useSyncExternalStore,useTransition}=React;var JsonStore=class extends Store{cache={settings:void 0,plugins:void 0,themes:void 0,misc:void 0,\"addon-store\":void 0};pluginCache={};pluginListeners=new Map;get(file,key){return this.cache[file]=this.#ensureData(file),typeof key>\"u\"?this.cache[file]??{}:this.cache[file][key]??\"\"}set(file,key,value){if(this.cache[file]=this.#ensureData(file),typeof value>\"u\"){if(typeof key==\"string\")throw new Error(\"Cannot save string as JSON\");this.cache[file]=key}else{if(typeof key!=\"string\")throw new Error(\"Cannot use object as key\");this.cache[file][key]=value}this.#save(file)}delete(file,key){this.cache[file]=this.#ensureData(file),delete this.cache[file][key],this.#save(file)}#ensureData(file){if(typeof this.cache[file]<\"u\")return this.cache[file];let data2;try{data2=JSON.parse(fs_default.readFileSync(path_default.resolve(config_default.get(\"channelPath\"),`${file}.json`)).toString())}catch{data2={}}return data2}#save(file){fs_default.writeFileSync(path_default.resolve(config_default.get(\"channelPath\"),`${file}.json`),JSON.stringify(this.cache[file],null,4)),this.emitChange()}#getPluginFile(pluginName){return path_default.resolve(config_default.get(\"pluginsPath\"),pluginName+\".config.json\")}#ensurePluginData(pluginName){if(!(typeof this.pluginCache[pluginName]<\"u\")){if(!fs_default.existsSync(this.#getPluginFile(pluginName)))return this.pluginCache[pluginName]={};try{this.pluginCache[pluginName]=JSON.parse(fs_default.readFileSync(this.#getPluginFile(pluginName)).toString())}catch{return this.pluginCache[pluginName]={}}}}recache(pluginName){this.#ensurePluginData(pluginName);let before=this.pluginCache[pluginName];try{return this.pluginCache[pluginName]=JSON.parse(fs_default.readFileSync(this.#getPluginFile(pluginName)).toString()),this.emitChange(),!0}catch(err){return Logger.err(\"JsonStore\",\"recache: \",err),!1}finally{let after=this.pluginCache[pluginName],beforeKeys=Object.keys(before),afterKeys=Object.keys(after),beforeSet=new Set(beforeKeys),afterSet=new Set(afterKeys),result={deleted:[],changed:[]};for(let k of beforeSet)afterSet.has(k)?result.changed.push(k):result.deleted.push(k);for(let k of afterSet)beforeSet.has(k)||result.changed.push(k);for(let key of result.changed)this.emitPluginChangeListeners(pluginName,key,after[key]);for(let key of result.deleted)this.emitPluginChangeListeners(pluginName,key)}}#savePluginData(pluginName){fs_default.writeFileSync(this.#getPluginFile(pluginName),JSON.stringify(this.pluginCache[pluginName],null,4)),this.emitChange()}getData(pluginName,key){return this.#ensurePluginData(pluginName),this.pluginCache[pluginName][key]}useData(pluginName,key){let[state,setState]=useState(()=>this.getData(pluginName,key));return useInsertionEffect(()=>{let listener=()=>setState(()=>this.getData(pluginName,key));return listener(),this.addPluginChangeListener(pluginName,listener,key)},[]),state}setData(pluginName,key,value){value!==void 0&&(this.#ensurePluginData(pluginName),this.pluginCache[pluginName][key]=value,this.#savePluginData(pluginName),this.emitPluginChangeListeners(pluginName,key,value))}deleteData(pluginName,key){this.#ensurePluginData(pluginName),delete this.pluginCache[pluginName][key],this.#savePluginData(pluginName),this.emitPluginChangeListeners(pluginName,key)}emitPluginChangeListeners(pluginName,key,newData){if(!this.pluginListeners.has(pluginName))return;let pluginListeners=this.pluginListeners.get(pluginName);for(let element of pluginListeners.all)arguments.length===3?element(key,newData):element(key);if(!pluginListeners.keys.has(key))return;let listeners=pluginListeners.keys.get(key);for(let element of listeners)arguments.length===3?element(newData):element()}addPluginChangeListener(pluginName,callback,key){this.pluginListeners.has(pluginName)||this.pluginListeners.set(pluginName,{keys:new Map,all:new Set});let listeners=this.pluginListeners.get(pluginName);if(typeof key==\"string\"){listeners.keys.has(key)||listeners.keys.set(key,new Set);let keyListeners=listeners.keys.get(key);return keyListeners.add(callback),()=>void keyListeners.delete(callback)}return listeners.all.add(callback),()=>void listeners.all.delete(callback)}removePluginChangeListener(pluginName,callback,key){if(!this.pluginListeners.has(pluginName))return;let listeners=this.pluginListeners.get(pluginName);if(typeof key==\"string\"){if(!listeners.keys.has(key))return;listeners.keys.get(key).delete(callback);return}listeners.all.delete(callback)}},json_default=new JsonStore;init_buffer_global();init_buffer_global();var EventEmitter=class _EventEmitter{static get EventEmitter(){return _EventEmitter}static get default(){return _EventEmitter}static defaultMaxListeners=10;static once(emitter,event){return new Promise(resolve2=>emitter.once(event,(...args)=>resolve2(args)))}#events=new Map;#add(event,callback,run,first=!1){let list=this.#events.get(event)??[];return first?list.unshift({callback,run}):list.push({callback,run}),this.#events.set(event,list),this}#once(event,callback,first=!1){let run=(...args)=>(this.off(event,callback),callback.apply(this,args));return this.#add(event,callback,run,first)}on(event,callback){return this.#add(event,callback,callback)}addListener(event,callback){return this.on(event,callback)}prependListener(event,callback){return this.#add(event,callback,callback,!0)}once(event,callback){return this.#once(event,callback)}prependOnceListener(event,callback){return this.#once(event,callback,!0)}off(event,callback){let list=this.#events.get(event)??[],index=list.findIndex(item=>item.callback===callback);if(index>=0){let next=list.filter((_,i)=>i!==index);next.length?this.#events.set(event,next):this.#events.delete(event)}return this}removeListener(event,callback){return this.off(event,callback)}removeAllListeners(event){return event===void 0?this.#events.clear():this.#events.delete(event),this}emit(event,...args){let list=this.#events.get(event);if(!list?.length)return!1;for(let{run}of[...list])try{run.apply(this,args)}catch(error){console.error(\"[CrystalDiscord] event\",event,error)}return!0}listeners(event){return(this.#events.get(event)??[]).map(item=>item.callback)}rawListeners(event){return(this.#events.get(event)??[]).map(item=>item.run)}listenerCount(event){return this.#events.get(event)?.length??0}eventNames(){return[...this.#events.keys()]}setMaxListeners(){return this}getMaxListeners(){return 0}};var BDEvents=class extends EventEmitter{constructor(){super(),this.setMaxListeners(20)}dispatch(eventName,...args){this.emit(eventName,...args)}},emitter_default=new BDEvents;init_buffer_global();init_buffer_global();init_buffer_global();var toKebabCase=string=>string.replace(/([a-z0-9])([A-Z])/g,\"$1-$2\").toLowerCase(),mergeClasses=(...classes)=>classes.filter((className,index,array)=>!!className&&className.trim()!==\"\"&&array.indexOf(className)===index).join(\" \").trim();init_buffer_global();init_buffer_global();var defaultAttributes={xmlns:\"http://www.w3.org/2000/svg\",width:24,height:24,viewBox:\"0 0 24 24\",fill:\"none\",stroke:\"currentColor\",strokeWidth:2,strokeLinecap:\"round\",strokeLinejoin:\"round\"};var Icon=forwardRef(({color=\"currentColor\",size=24,strokeWidth=2,absoluteStrokeWidth,className=\"\",children,iconNode,...rest},ref)=>createElement(\"svg\",{ref,...defaultAttributes,width:size,height:size,stroke:color,strokeWidth:absoluteStrokeWidth?Number(strokeWidth)*24/Number(size):strokeWidth,className:mergeClasses(\"lucide\",className),...rest},[...iconNode.map(([tag,attrs])=>createElement(tag,attrs)),...Array.isArray(children)?children:[children]]));var createLucideIcon=(iconName,iconNode)=>{let Component2=forwardRef(({className,...props},ref)=>createElement(Icon,{ref,iconNode,className:mergeClasses(`lucide-${toKebabCase(iconName)}`,className),...props}));return Component2.displayName=`${iconName}`,Component2};init_buffer_global();var __iconNode=[[\"path\",{d:\"M20 6 9 17l-5-5\",key:\"1gmf2c\"}]],Check=createLucideIcon(\"Check\",__iconNode);init_buffer_global();var __iconNode2=[[\"path\",{d:\"m6 9 6 6 6-6\",key:\"qrunsl\"}]],ChevronDown=createLucideIcon(\"ChevronDown\",__iconNode2);init_buffer_global();var __iconNode3=[[\"path\",{d:\"m9 18 6-6-6-6\",key:\"mthhwq\"}]],ChevronRight=createLucideIcon(\"ChevronRight\",__iconNode3);init_buffer_global();var __iconNode4=[[\"circle\",{cx:\"12\",cy:\"12\",r:\"10\",key:\"1mglay\"}],[\"line\",{x1:\"12\",x2:\"12\",y1:\"8\",y2:\"12\",key:\"1pkeuh\"}],[\"line\",{x1:\"12\",x2:\"12.01\",y1:\"16\",y2:\"16\",key:\"4dfq90\"}]],CircleAlert=createLucideIcon(\"CircleAlert\",__iconNode4);init_buffer_global();var __iconNode5=[[\"circle\",{cx:\"12\",cy:\"12\",r:\"10\",key:\"1mglay\"}],[\"path\",{d:\"m9 12 2 2 4-4\",key:\"dzmm74\"}]],CircleCheck=createLucideIcon(\"CircleCheck\",__iconNode5);init_buffer_global();var __iconNode6=[[\"circle\",{cx:\"12\",cy:\"12\",r:\"1\",key:\"41hilf\"}],[\"circle\",{cx:\"12\",cy:\"5\",r:\"1\",key:\"gxeob9\"}],[\"circle\",{cx:\"12\",cy:\"19\",r:\"1\",key:\"lyex9k\"}]],EllipsisVertical=createLucideIcon(\"EllipsisVertical\",__iconNode6);init_buffer_global();var __iconNode7=[[\"path\",{d:\"M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4\",key:\"tonef\"}],[\"path\",{d:\"M9 18c-4.51 2-5-2-7-2\",key:\"9comsn\"}]],Github=createLucideIcon(\"Github\",__iconNode7);init_buffer_global();var __iconNode8=[[\"circle\",{cx:\"9\",cy:\"12\",r:\"1\",key:\"1vctgf\"}],[\"circle\",{cx:\"9\",cy:\"5\",r:\"1\",key:\"hp0tcf\"}],[\"circle\",{cx:\"9\",cy:\"19\",r:\"1\",key:\"fkjjf6\"}],[\"circle\",{cx:\"15\",cy:\"12\",r:\"1\",key:\"1tmaij\"}],[\"circle\",{cx:\"15\",cy:\"5\",r:\"1\",key:\"19l28e\"}],[\"circle\",{cx:\"15\",cy:\"19\",r:\"1\",key:\"f4zoj3\"}]],GripVertical=createLucideIcon(\"GripVertical\",__iconNode8);init_buffer_global();var __iconNode9=[[\"circle\",{cx:\"12\",cy:\"12\",r:\"10\",key:\"1mglay\"}],[\"path\",{d:\"M12 16v-4\",key:\"1dtifu\"}],[\"path\",{d:\"M12 8h.01\",key:\"e9boi3\"}]],Info=createLucideIcon(\"Info\",__iconNode9);init_buffer_global();var __iconNode10=[[\"path\",{d:\"M10 8h.01\",key:\"1r9ogq\"}],[\"path\",{d:\"M12 12h.01\",key:\"1mp3jc\"}],[\"path\",{d:\"M14 8h.01\",key:\"1primd\"}],[\"path\",{d:\"M16 12h.01\",key:\"1l6xoz\"}],[\"path\",{d:\"M18 8h.01\",key:\"emo2bl\"}],[\"path\",{d:\"M6 8h.01\",key:\"x9i8wu\"}],[\"path\",{d:\"M7 16h10\",key:\"wp8him\"}],[\"path\",{d:\"M8 12h.01\",key:\"czm47f\"}],[\"rect\",{width:\"20\",height:\"16\",x:\"2\",y:\"4\",rx:\"2\",key:\"18n3k1\"}]],Keyboard=createLucideIcon(\"Keyboard\",__iconNode10);init_buffer_global();var __iconNode11=[[\"path\",{d:\"M8 3H5a2 2 0 0 0-2 2v3\",key:\"1dcmit\"}],[\"path\",{d:\"M21 8V5a2 2 0 0 0-2-2h-3\",key:\"1e4gt3\"}],[\"path\",{d:\"M3 16v3a2 2 0 0 0 2 2h3\",key:\"wsl5sc\"}],[\"path\",{d:\"M16 21h3a2 2 0 0 0 2-2v-3\",key:\"18trek\"}]],Maximize=createLucideIcon(\"Maximize\",__iconNode11);init_buffer_global();var __iconNode12=[[\"path\",{d:\"M5 12h14\",key:\"1ays0h\"}]],Minus=createLucideIcon(\"Minus\",__iconNode12);init_buffer_global();var __iconNode13=[[\"circle\",{cx:\"13.5\",cy:\"6.5\",r:\".5\",fill:\"currentColor\",key:\"1okk4w\"}],[\"circle\",{cx:\"17.5\",cy:\"10.5\",r:\".5\",fill:\"currentColor\",key:\"f64h9f\"}],[\"circle\",{cx:\"8.5\",cy:\"7.5\",r:\".5\",fill:\"currentColor\",key:\"fotxhn\"}],[\"circle\",{cx:\"6.5\",cy:\"12.5\",r:\".5\",fill:\"currentColor\",key:\"qy21gx\"}],[\"path\",{d:\"M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z\",key:\"12rzf8\"}]],Palette=createLucideIcon(\"Palette\",__iconNode13);init_buffer_global();var __iconNode14=[[\"path\",{d:\"m2 22 1-1h3l9-9\",key:\"1sre89\"}],[\"path\",{d:\"M3 21v-3l9-9\",key:\"hpe2y6\"}],[\"path\",{d:\"m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z\",key:\"196du1\"}]],Pipette=createLucideIcon(\"Pipette\",__iconNode14);init_buffer_global();var __iconNode15=[[\"path\",{d:\"M12 22v-5\",key:\"1ega77\"}],[\"path\",{d:\"M9 8V2\",key:\"14iosj\"}],[\"path\",{d:\"M15 8V2\",key:\"18g5xt\"}],[\"path\",{d:\"M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z\",key:\"osxo6l\"}]],Plug=createLucideIcon(\"Plug\",__iconNode15);init_buffer_global();var __iconNode16=[[\"path\",{d:\"M5 12h14\",key:\"1ays0h\"}],[\"path\",{d:\"M12 5v14\",key:\"s699le\"}]],Plus=createLucideIcon(\"Plus\",__iconNode16);init_buffer_global();var __iconNode17=[[\"circle\",{cx:\"11\",cy:\"11\",r:\"8\",key:\"4ej97u\"}],[\"path\",{d:\"m21 21-4.3-4.3\",key:\"1qie3q\"}]],Search=createLucideIcon(\"Search\",__iconNode17);init_buffer_global();var __iconNode18=[[\"path\",{d:\"M3 6h18\",key:\"d0wm0j\"}],[\"path\",{d:\"M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6\",key:\"4alrt4\"}],[\"path\",{d:\"M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2\",key:\"v07s0e\"}],[\"line\",{x1:\"10\",x2:\"10\",y1:\"11\",y2:\"17\",key:\"1uufr5\"}],[\"line\",{x1:\"14\",x2:\"14\",y1:\"11\",y2:\"17\",key:\"xtxkd\"}]],Trash2=createLucideIcon(\"Trash2\",__iconNode18);init_buffer_global();var __iconNode19=[[\"path\",{d:\"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3\",key:\"wmoenq\"}],[\"path\",{d:\"M12 9v4\",key:\"juzpu7\"}],[\"path\",{d:\"M12 17h.01\",key:\"p32p05\"}]],TriangleAlert=createLucideIcon(\"TriangleAlert\",__iconNode19);init_buffer_global();var __iconNode20=[[\"path\",{d:\"M22 4s-.7 2.1-2 3.4c1.6 10-9.4 17.3-18 11.6 2.2.1 4.4-.6 6-2C3 15.5.5 9.6 3 5c2.2 2.6 5.6 4.1 9 4-.9-4.2 4-6.6 7-3.8 1.1 0 3-1.2 3-1.2z\",key:\"pff0z6\"}]],Twitter=createLucideIcon(\"Twitter\",__iconNode20);init_buffer_global();var __iconNode21=[[\"path\",{d:\"M18 6 6 18\",key:\"1bl5f8\"}],[\"path\",{d:\"m6 6 12 12\",key:\"d8bk6v\"}]],X=createLucideIcon(\"X\",__iconNode21);var SettingsManager=class extends Store{state={};collections=[];panels=[];initialize(){this.registerCollection(\"settings\",\"Settings\",settings_default)}registerCollection(id,name,settings){if(this.collections.find(c=>c.id==id))return Logger.error(\"Settings\",\"Already have a collection with id \"+id);this.collections.push({type:\"collection\",id,name,settings}),this.setupCollection(id),this.loadCollection(id),this.emitChange()}removeCollection(id){let location2=this.collections.findIndex(c=>c.id==id);if(location2<0)return Logger.error(\"Settings\",\"No collection with id \"+id);this.collections.splice(location2,1),this.emitChange()}registerPanel(id,name,options){if(this.panels.find(p=>p.id==id))return Logger.error(\"Settings\",\"Already have a panel with id \"+id);let{element,onClick,order=1,type=\"settings\"}=options,section={id,type,order,get label(){return t(`Panels.${id}`)||name},section:id,icon:options.icon,searchable:options.searchable};options.manager&&(section.manager=options.manager),onClick&&(section.clickListener=onClick),element&&(section.element=element instanceof discordmodules_default.React.Component?()=>discordmodules_default.React.createElement(element,{}):typeof element==\"function\"?element:()=>element),this.panels.push(section),this.emitChange()}registerAddonPanel(manager){let plural=manager.prefix+\"s\",title=t(`Panels.${plural}`);this.registerPanel(plural,title,{order:manager.order,type:\"addon\",manager,icon:manager.prefix===\"plugin\"?Plug:Palette,searchable:()=>manager.addonList.flatMap(addon=>[addon.name,addon.filename])})}removePanel(id){let location2=this.panels.findIndex(c=>c.id==id);if(location2<0)return Logger.error(\"Settings\",\"No collection with id \"+id);this.panels.splice(location2,1),this.emitChange()}getPath(path2,collectionId=\"\",categoryId=\"\"){let collection=path2.length==3?path2[0]:collectionId,category=path2.length==3?path2[1]:path2.length==2?path2[0]:categoryId,setting=path2[path2.length-1];return{collection,category,setting}}setupCollection(id){let collection=this.collections.find(c=>c.id==id);if(!collection)return;this.state[collection.id]||(this.state[collection.id]={});let collectionName=collection.name;Object.defineProperty(collection,\"name\",{enumerable:!0,get:()=>t(`Collections.${collection.id}.name`)||collectionName});let categories=collection.settings;for(let cc=0;cc<categories.length;cc++){let category=categories[cc];this.state[collection.id].hasOwnProperty(category.id)||(this.state[collection.id][category.id]={});let categoryName=category.name;Object.defineProperty(category,\"name\",{enumerable:!0,get:()=>t(`Collections.${collection.id}.${category.id}.name`)||categoryName});for(let s=0;s<category.settings.length;s++){let setting=category.settings[s];this.state[collection.id][category.id].hasOwnProperty(setting.id)||(this.state[collection.id][category.id][setting.id]=setting.value),setting.defaultValue=setting.value;let settingName=setting.name,settingNote=setting.note;if(Object.defineProperties(setting,{name:{enumerable:!0,get:()=>t(`Collections.${collection.id}.${category.id}.${setting.id}.name`)||settingName},note:{enumerable:!0,get:()=>t(`Collections.${collection.id}.${category.id}.${setting.id}.note`)||settingNote}}),setting.options)for(let opt of setting.options){let optLabel=opt.label;Object.defineProperty(opt,\"label\",{enumerable:!0,get:()=>t(`Collections.${collection.id}.${category.id}.${setting.id}.options.${opt.id??opt.value}`)||optLabel})}if(Object.hasOwn(setting,\"disabled\")||!setting.enableWith&&!setting.disableWith)continue;let pathString=setting.enableWith??setting.disableWith,path2=this.getPath(pathString.split(\".\"),collection.id,category.id);Object.defineProperty(setting,\"disabled\",{enumerable:!0,get:()=>{let other=this.state[path2.collection][path2.category][path2.setting];return setting.enableWith?!other:other}})}}}saveSettings(){for(let collection in this.state)this.saveCollection(collection)}loadSettings(){for(let collection in this.state)this.loadCollection(collection)}saveCollection(collection){json_default.set(collection,this.state[collection])}loadCollection(id){let previousState=json_default.get(id);if(!previousState)return this.saveCollection(id);for(let category in this.state[id]){previousState[category]||Object.assign(previousState,{[category]:this.state[id][category]});for(let setting in this.state[id][category]){if(previousState[category][setting]==null)continue;let settingObj=this.getSetting(id,category,setting);switch(settingObj?.type){case\"radio\":case\"dropdown\":{settingObj.options.some(o=>o.value==previousState[category][setting])&&(this.state[id][category][setting]=previousState[category][setting]);break}default:this.state[id][category][setting]=previousState[category][setting]}}}this.saveCollection(id)}resetCollection(id){let collection=this.collections.find(c=>c.id==id);if(!collection)return;let categories=collection.settings;for(let cc=0;cc<categories.length;cc++){let category=categories[cc];for(let s=0;s<category.settings.length;s++){let setting=category.settings[s];this.get(collection.id,category.id,setting.id)!=setting.defaultValue&&this.set(collection.id,category.id,setting.id,setting.defaultValue)}}}onSettingChange(collection,category,id,value){this.state[collection][category][id]=value,emitter_default.dispatch(\"setting-updated\",collection,category,id,value),this.emitChange(),this.saveCollection(collection)}getSetting(collection,category,id){return arguments.length==2&&(id=category,category=collection,collection=\"settings\"),this.collections.find(c=>c.id==collection)?.settings.find(c=>c.id==category)?.settings.find(s=>s.id==id)}get(collection,category,id){return arguments.length==2&&(id=category,category=collection,collection=\"settings\"),!this.state[collection]||!this.state[collection][category]?!1:this.state[collection][category][id]}set(collection,category,id,value){return arguments.length==3&&(value=id,id=category,category=collection,collection=\"settings\"),this.onSettingChange(collection,category,id,value)}on(collection,category,identifier,callback){let handler=(col,cat,id,value)=>{col!==collection||cat!==category||id!==identifier||callback(value)};return emitter_default.on(\"setting-updated\",handler),()=>{emitter_default.off(\"setting-updated\",handler)}}},settings_default2=new SettingsManager;var Toasts=class extends Store{_toasts=[];toastKey=0;get shouldShowToasts(){return settings_default2.get(\"settings\",\"general\",\"showToasts\")}addToast(toast){this._toasts=[...this._toasts,toast],this.emitChange(),setTimeout(()=>{this.removeToast(toast.key)},toast.timeout)}removeToast(key){this._toasts=this._toasts.filter(toast=>toast.key!==key),this.emitChange()}get toasts(){return this._toasts}show(content,options={}){try{let{type=\"default\",icon=!0,timeout=3e3,forceShow=!1}=options;if(!this.shouldShowToasts&&!forceShow)return;this.addToast({key:this.toastKey++,content,type,icon,timeout})}catch(err){Logger.stacktrace(\"Toasts\",\"Unable to show toast\",err)}}default(content,options={}){return this.show(content,{...options,type:\"default\"})}info(content,options={}){return this.show(content,{...options,type:\"info\"})}success(content,options={}){return this.show(content,{...options,type:\"success\"})}warning(content,options={}){return this.show(content,{...options,type:\"warning\"})}error(content,options={}){return this.show(content,{...options,type:\"error\"})}},toasts_default=new Toasts;init_buffer_global();var AddonSettingsRoute=class extends Store{prefix=null;id=null;pendingStore=null;open(prefix,id){this.prefix=prefix,this.id=id,this.pendingStore=null,this.emitChange()}close(){!this.prefix&&!this.id||(this.prefix=null,this.id=null,this.emitChange())}openStore(prefix){this.prefix=null,this.id=null,this.pendingStore=prefix,this.emitChange()}consumeStore(prefix){this.pendingStore===prefix&&(this.pendingStore=null,this.emitChange())}},addonsettings_default=new AddonSettingsRoute;init_buffer_global();var settingsui_default={initialize(){},openSettingsPage(){},openSettingsModal(){}};var AddonAPI=class{#manager;constructor(manager){this.#manager=manager}get folder(){return this.#manager.addonFolder}isEnabled(idOrFile){return this.#manager.isEnabled(idOrFile)}enable(idOrFile){return this.#manager.enableAddon(idOrFile)}disable(idOrFile){return this.#manager.disableAddon(idOrFile)}toggle(idOrFile){return this.#manager.toggleAddon(idOrFile)}reload(idOrFile){return this.#manager.reloadAddon(idOrFile)}get(idOrFile){return this.#manager.resolveAddon(idOrFile)}getAll(){return this.#manager.addonList.map(a=>this.#manager.resolveAddon(a.id))}openSettings(idOrFile){let addon=this.#manager.resolveAddon(idOrFile);return addon?this.#manager.isEnabled(addon.id)?typeof addon.instance?.getSettingsPanel!=\"function\"?(toasts_default.warning(t(\"Addons.noSettings\",{name:addon.name})),!1):(addonsettings_default.open(this.#manager.prefix,addon.id),settingsui_default.openSettingsPage(this.#manager.prefix+\"s\"),!0):(toasts_default.warning(t(\"Addons.isDisabled\",{name:addon.name})),!1):!1}};Object.freeze(AddonAPI);Object.freeze(AddonAPI.prototype);var addonapi_default=AddonAPI;init_buffer_global();init_buffer_global();init_buffer_global();function getInternalInstance(node){if(node.__reactFiber$)return node.__reactFiber$;let key=Object.keys(node).find(k=>k.startsWith(\"__reactInternalInstance\")||k.startsWith(\"__reactFiber\"));return key?node[key]:null}function getOwnerInstance(node,{include,exclude=[\"Popout\",\"Tooltip\",\"Scroller\",\"BackgroundFlash\"],filter=()=>!0}={}){if(!node)return null;let excluding=include===void 0,nameFilter=excluding?exclude:include;function getDisplayName(owner){let type=owner.type;return type&&(type.displayName||type.name)||null}function classFilter(owner){let name=getDisplayName(owner);return name!==null&&nameFilter?.includes(name)!==excluding}let curr=getInternalInstance(node);for(;curr&&curr.return;){curr=curr.return;let owner=curr.stateNode;if(owner&&!(owner instanceof HTMLElement)&&classFilter(curr)&&filter(owner))return owner}return null}function wrapElement(element){return class extends react_default.Component{element;state;ref=react_default.createRef();constructor(props){super(props),this.element=element,this.state={hasError:!1}}componentDidCatch(){this.setState({hasError:!0})}componentDidMount(){let refElement=this.ref?.current;refElement&&(Array.isArray(this.element)?this.element.forEach(el2=>refElement.appendChild(el2)):refElement.appendChild(this.element))}render(){return this.state.hasError?null:discordmodules_default.React.createElement(\"div\",{className:\"react-wrapper\",ref:this.ref})}}}var exoticComponents={memo:Symbol.for(\"react.memo\"),forwardRef:Symbol.for(\"react.forward_ref\"),lazy:Symbol.for(\"react.lazy\")};function getType(elementType){for(;;)switch(elementType.$$typeof){case exoticComponents.memo:elementType=elementType.type;break;case exoticComponents.forwardRef:elementType=elementType.render;break;case exoticComponents.lazy:{let _payload=elementType._payload;_payload._status===1?elementType=_payload._result.default:elementType=()=>{};break}default:return elementType}}var USE_ERR_MSG=\"Minified React error #460; visit https://react.dev/errors/460 for the full message or use the non-minified dev environment for full errors and additional helpful warnings.\",NO_RESOLVE=Symbol(\"no-resolve\"),patchedReactHooks={use(usable){if(typeof usable.then==\"function\"){let value=NO_RESOLVE;if(usable.then(ret=>{value=ret}),value===NO_RESOLVE)throw new Error(USE_ERR_MSG);return value}return usable._currentValue},useFormState(_action,initialState,_permalink){return[initialState,()=>{},!1]},readContext(context){return context._currentValue},useOptimistic(passthrough){return[passthrough,()=>{}]},useMemo(factory){return factory()},useState(initial){return typeof initial==\"function\"?[initial(),()=>{}]:[initial,()=>{}]},useReducer(_reducer,initial){return[initial,()=>{}]},useRef(value=null){return{current:value}},useCallback(callback){return callback},useContext(context){return context._currentValue},useEffect(){},useLayoutEffect(){},useImperativeHandle(){},useTransition(){return[!1,callback=>callback()]},useActionState(_action,initialState,_permalink){return[initialState,()=>{},!1]},useInsertionEffect(){},useDebugValue(){},useDeferredValue(value){return value},useSyncExternalStore(_subscribe,getSnapshot){return getSnapshot()},useId(){return Math.random().toString(36).substr(2,9)}};function wrapInHooks(functionComponent,customPatches={}){let FC=getType(functionComponent);return function(props){let reactDispatcher=react_default.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE.H,originalDispatcher={...reactDispatcher};Object.assign(reactDispatcher,patchedReactHooks,customPatches);try{return FC(props)}catch(error){if(error instanceof Error&&error.message===USE_ERR_MSG)return;throw error}finally{Object.assign(reactDispatcher,originalDispatcher)}}}var SYNC_LANE=2,FORCE_UPDATE_FLAG=131072;function forceUpdateFiber(fiber){let reconciler=discordmodules_default.ReactConciler;if(!reconciler?.enqueueConcurrentRenderForLane||!reconciler.scheduleUpdateOnFiber)return;fiber.flags|=FORCE_UPDATE_FLAG,fiber.alternate&&(fiber.alternate.flags|=FORCE_UPDATE_FLAG);let root=reconciler.enqueueConcurrentRenderForLane(fiber,SYNC_LANE);root&&reconciler.scheduleUpdateOnFiber(root,fiber,SYNC_LANE)}function getOriginalFunction(component){return component?.__originalFunction??component}function getRootFiber(){let container=document.getElementById(\"app-mount\");if(!container)return;let key=Object.keys(container).find(k=>k.startsWith(\"__reactContainer$\"));if(!key)return;let root=container[key];return root.stateNode?.current??root}function rerenderComponent(component,filter){Array.isArray(component)&&(component=component[0]?.[component[1]]);let original=getOriginalFunction(component);if(typeof original!=\"function\")return;let stack=[getRootFiber()];for(;stack.length;){let fiber=stack.pop();if(fiber&&(stack.push(fiber.sibling,fiber.child),!(getOriginalFunction(fiber.type)!==original||filter&&!filter(fiber)))){for(let instance of[fiber,fiber.alternate])instance&&(instance.elementType===instance.type&&(instance.elementType=component),instance.type=component);forceUpdateFiber(fiber)}}}var NodePatcher=class{#id=Symbol(\"BetterDiscord.NodePatcher\");#cache=new WeakMap;#destroyed=!1;patch(node,callback){if(this.#destroyed)return;let isDestroyed=()=>this.#destroyed,type=node.type;if(this.#cache.has(type)){node.type=this.#cache.get(type);return}if(type[this.#id]){node.type=type[this.#id];return}if(type.prototype?.isReactComponent){class ComponentType extends type{render(){let res=super.render();if(isDestroyed())return res;let ret=callback(this.props,res,this);return typeof ret>\"u\"?res:ret}}this.#cache.set(type,ComponentType),this.#cache.set(ComponentType,ComponentType),ComponentType[this.#id]=ComponentType,node.type=ComponentType;return}let FC=getType(type);function FunctionType(...args){let res=FC(...args),props=args.length===1?args[0]:Object.assign({ref:args[1]},args[0]);if(res instanceof Promise)return res.then(awaited=>{if(isDestroyed())return awaited;let ret2=callback(props,awaited);return typeof ret2>\"u\"?awaited:ret2});if(isDestroyed())return res;let ret=callback(props,res);return typeof ret>\"u\"?res:ret}let newType=FunctionType;if(typeof type==\"object\"){let t2=type;t2.type?newType=react_default.memo(t2.type?.render?react_default.forwardRef(newType):newType,t2.compare):t2.render?newType=react_default.forwardRef(newType):t2._payload&&(newType=react_default.lazy(()=>{let out=t2._init(t2._payload),handle=component=>{let fNode={type:component};return this.patch(fNode,callback),fNode.type};return out instanceof Promise?out.catch(err=>({default:handle(err.default)})):Promise.resolve({default:handle(out)})}))}for(let propName of[\"defaultProps\",\"displayName\",\"propTypes\"]){let descriptor=Object.getOwnPropertyDescriptor(type,propName);descriptor&&Object.defineProperty(newType,propName,descriptor)}this.#cache.set(type,newType),this.#cache.set(newType,newType),newType[this.#id]=newType,node.type=newType}destroy(){this.#destroyed=!0}};var ReactUtils=class{constructor(){}get rootInstance(){return document.getElementById(\"app-mount\")?._reactRootContainer?._internalRoot?.current}getInternalInstance=getInternalInstance;getOwnerInstance=getOwnerInstance;wrapElement=wrapElement;wrapInHooks=wrapInHooks;getType=getType;rerenderComponent=rerenderComponent;createNodePatcher(){return new NodePatcher}};Object.freeze(ReactUtils);Object.freeze(ReactUtils.prototype);var reactutils_default=ReactUtils;init_buffer_global();init_buffer_global();var ignore=()=>{},ipc_default=new Proxy({openDialog:async()=>({error:\"openDialog недоступно в CrystalDiscord\"}),allowPreloadOverride:{get:async()=>!1,set:async()=>{},toggle:async()=>{}}},{get:(target,key)=>target[key]??ignore});init_buffer_global();init_buffer_global();var base=getByKeys([\"createPortal\"],{firstId:340287,cacheId:\"core-reactdom-base\"}),client=getByKeys([\"createRoot\"],{firstId:507240,cacheId:\"core-reactdom-client\"}),ReactDOM=Object.assign({},base,client),reactdom_default=ReactDOM;init_buffer_global();var TEST_PLUGIN_REGEX=/betterdiscord:\\/\\/plugins\\/(.*?\\.plugin\\.js)/,Patcher=class{static _patches=[];static get patches(){return this._patches||(this._patches=[])}static getPatchesByCaller(name){if(!name)return[];let patches=[];for(let patch of this.patches)for(let childPatch of patch.children)childPatch.caller===name&&patches.push(childPatch);return patches}static unpatchAll(patches){typeof patches==\"string\"&&(patches=this.getPatchesByCaller(patches));for(let patch of patches)patch.unpatch()}static resolveModule(module){return!module||typeof module==\"function\"||typeof module==\"object\"&&!Array.isArray(module)?module:typeof module==\"string\"?discordmodules_default[module]:Array.isArray(module)?getByKeys(module):null}static makeOverride(patch){return function(...args){let returnValue;if(!patch.children||!patch.children.length)return patch.originalFunction.apply(this,args);for(let superPatch of patch.children.filter(c=>c.type===\"before\"))try{superPatch.callback(this,args)}catch(err){Logger.err(\"Patcher\",`Could not fire before callback of ${patch.functionName} for ${superPatch.caller}`,err)}let insteads=patch.children.filter(c=>c.type===\"instead\");if(!insteads.length)returnValue=patch.originalFunction.apply(this,args);else{let getPatch=index=>{let insteadPatch=insteads[index];return insteadPatch?function(...innerArgs){try{let tempReturn=insteadPatch.callback(this,innerArgs,getPatch(index+1));typeof tempReturn<\"u\"&&(returnValue=tempReturn)}catch(err){Logger.err(\"Patcher\",`Could not fire instead callback of ${patch.functionName} for ${insteadPatch.caller}`,err)}return returnValue}:function(...innerArgs){return typeof returnValue>\"u\"?returnValue=patch.originalFunction.apply(this,innerArgs):patch.originalFunction.apply(this,innerArgs)}};getPatch(0).apply(this,args)}for(let slavePatch of patch.children.filter(c=>c.type===\"after\"))try{let tempReturn=slavePatch.callback(this,args,returnValue);typeof tempReturn<\"u\"&&(returnValue=tempReturn)}catch(err){Logger.err(\"Patcher\",`Could not fire after callback of ${patch.functionName} for ${slavePatch.caller}`,err)}return returnValue}}static rePatch(patch){let override=this.makeOverride(patch);patch.proxyFunction=override,patch.module[patch.functionName]=override}static makePatch(module,functionName,name){let patch={name,module,functionName,originalFunction:module[functionName],proxyFunction:void 0,revert:()=>{patch.module[patch.functionName]=patch.originalFunction,patch.proxyFunction=void 0,patch.children=[]},counter:0,children:[]};return patch.proxyFunction=module[functionName]=this.makeOverride(patch),Object.assign(module[functionName],patch.originalFunction),module[functionName].__originalFunction=patch.originalFunction,module[functionName].toString=()=>patch.originalFunction.toString(),this.patches.push(patch),patch}static before(caller,moduleToPatch,functionName,callback,options={}){return this.pushChildPatch(caller,moduleToPatch,functionName,callback,Object.assign(options,{type:\"before\"}))}static after(caller,moduleToPatch,functionName,callback,options={}){return this.pushChildPatch(caller,moduleToPatch,functionName,callback,Object.assign(options,{type:\"after\"}))}static instead(caller,moduleToPatch,functionName,callback,options={}){return this.pushChildPatch(caller,moduleToPatch,functionName,callback,Object.assign(options,{type:\"instead\"}))}static pushChildPatch(caller,moduleToPatch,functionName,callback,options={}){let{type=\"after\",forcePatch=!0}=options,module=this.resolveModule(moduleToPatch);if(!module||(!module[functionName]&&forcePatch&&(module[functionName]=function(){}),!(module[functionName]instanceof Function)))return null;typeof moduleToPatch==\"string\"&&(options.displayName=moduleToPatch);let patchId=`${options.displayName||module.displayName||module.name||module.constructor?.displayName||module.constructor?.name||\"anonymous\"}.${functionName}`,patch=this.patches.find(p=>p.module==module&&p.functionName==functionName)||this.makePatch(module,functionName,patchId);patch.proxyFunction||this.rePatch(patch);let child={caller,pluginSource:new Error().stack?.match(TEST_PLUGIN_REGEX)?.[1]||null,type,id:patch.counter,callback,unpatch:()=>{let index=patch.children.findIndex(cpatch=>cpatch.id===child.id&&cpatch.type===type);if(index!==-1&&(patch.children.splice(index,1),patch.children.length<=0)){let patchNum=this.patches.findIndex(p=>p.module==module&&p.functionName==functionName);if(patchNum<0)return;this.patches[patchNum].revert(),this.patches.splice(patchNum,1)}}};return patch.children.push(child),patch.counter++,child.unpatch}static getPatches(item){return this.patches.find(x=>x.originalFunction===item||x.proxyFunction===item)}};init_buffer_global();var DOMManager=class{static get screenWidth(){return Math.max(document.documentElement.clientWidth,window.innerWidth||0)}static get screenHeight(){return Math.max(document.documentElement.clientHeight,window.innerHeight||0)}static get bdHead(){return this.getElement(\"bd-head\")}static get bdBody(){return this.getElement(\"bd-body\")}static get bdScripts(){return this.getElement(\"bd-scripts\")}static get bdStyles(){return this.getElement(\"bd-styles\")}static get bdThemes(){return this.getElement(\"bd-themes\")}static get bdCustomCSS(){return this.getElement(\"style#customcss\")}static escapeID(id){return CSS.escape(id)}static getElement(e,baseElement=document.documentElement){return e instanceof Node?e:baseElement.querySelector(e)}static createElement(type,options={},...children){let element=document.createElement(type);Object.assign(element,options);let flatChildren=Array.prototype.flat.call(children,1/0).filter(c=>c!=null);return element.append(...flatChildren),options.target&&(Logger.warn(\"DOM.createElement\",'Usage of the \"target\" option has been deprecated and will be removed in the next version.'),(typeof options.target==\"string\"?document.querySelector(options.target):options.target)?.append(element)),element}static parseHTML(html,fragment=!1){let template=document.createElement(\"template\");template.innerHTML=html.trim();let node=template.content.cloneNode(!0);return fragment?node:node.childNodes.length>1?node.childNodes:node.childNodes[0]}static removeStyle(id){id=this.escapeID(id);let exists2=document.getElementById(id);exists2&&exists2.remove()}static injectStyle(id,css){id=this.escapeID(id);let style=document.getElementById(id)||this.createElement(\"style\",{id});style.textContent=css,this.bdStyles.append(style)}static unlinkStyle(id){return this.removeStyle(id)}static linkStyle(id,url2,{documentHead=!1}={}){return id=this.escapeID(id),new Promise(resolve2=>{let link=document.getElementById(id)||this.createElement(\"link\",{id});link.rel=\"stylesheet\",link.href=url2,link.onload=resolve2,(documentHead?document.head:this.bdStyles).append(link)})}static removeTheme(id){id=this.escapeID(id);let exists2=document.getElementById(id);exists2&&exists2.remove()}static injectTheme(id,css){id=this.escapeID(id);let style=document.getElementById(id)||this.createElement(\"style\",{id});style.textContent=css,this.bdThemes.append(style)}static updateCustomCSS(css){this.bdCustomCSS.textContent=css}static removeScript(id){id=this.escapeID(id);let exists2=document.getElementById(id);exists2&&exists2.remove()}static injectScript(id,url2){return id=this.escapeID(id),new Promise((resolve2,reject)=>{let script=document.getElementById(id)||this.createElement(\"script\",{id});script.src=url2,script.onload=resolve2,script.onerror=reject,this.bdScripts.append(script)})}static animate({timing=_=>_,update,duration}){let start2=performance.now(),id=requestAnimationFrame(function animate(time){let timeFraction=(time-start2)/duration;timeFraction>1&&(timeFraction=1);let progress=timing(timeFraction);update(progress),timeFraction<1&&(id=requestAnimationFrame(animate))});return()=>cancelAnimationFrame(id)}static onAdded(selector,callback){if(document.body.querySelector(selector))return callback(document.body.querySelector(selector));let observer2=new MutationObserver(mutations=>{for(let m=0;m<mutations.length;m++)for(let i=0;i<mutations[m].addedNodes.length;i++){let mutation=mutations[m].addedNodes[i];if(mutation.nodeType!==1)continue;let directMatch=mutation.matches(selector)&&mutation,childrenMatch=mutation.querySelector(selector);if(directMatch||childrenMatch)return observer2.disconnect(),callback(directMatch||childrenMatch)}});return observer2.observe(document.body,{subtree:!0,childList:!0}),()=>{observer2.disconnect()}}static onRemoved(node,callback){let observer2=new MutationObserver(mutations=>{for(let m=0;m<mutations.length;m++){let mutation=mutations[m],nodes=Array.from(mutation.removedNodes),directMatch=nodes.indexOf(node)>-1,parentMatch=nodes.some(parent=>parent.contains(node));(directMatch||parentMatch)&&(observer2.disconnect(),callback())}});return observer2.observe(document.body,{subtree:!0,childList:!0}),()=>{observer2.disconnect()}}};DOMManager.createElement(\"bd-head\",{target:document.body});DOMManager.createElement(\"bd-body\",{target:document.body});DOMManager.createElement(\"bd-scripts\",{target:DOMManager.bdHead});DOMManager.createElement(\"bd-styles\",{target:DOMManager.bdHead});DOMManager.createElement(\"bd-themes\",{target:DOMManager.bdHead});DOMManager.createElement(\"style\",{id:\"customcss\",target:DOMManager.bdHead});init_buffer_global();init_buffer_global();init_buffer_global();function r(e){var t2,f,n=\"\";if(typeof e==\"string\"||typeof e==\"number\")n+=e;else if(typeof e==\"object\")if(Array.isArray(e)){var o=e.length;for(t2=0;t2<o;t2++)e[t2]&&(f=r(e[t2]))&&(n&&(n+=\" \"),n+=f)}else for(f in e)e[f]&&(n&&(n+=\" \"),n+=f);return n}function clsx(){for(var e,t2,f=0,n=\"\",o=arguments.length;f<o;f++)(e=arguments[f])&&(t2=r(e))&&(n&&(n+=\" \"),n+=t2);return n}var clsx_default=clsx;var TextColors=Object.freeze({STANDARD:\"bd-text-normal\",MUTED:\"bd-text-muted\",ERROR:\"bd-text-error\",BRAND:\"bd-text-brand\",LINK:\"bd-text-link\",HEADER_PRIMARY:\"bd-header-primary\",HEADER_SECONDARY:\"bd-header-secondary\",STATUS_YELLOW:\"bd-text-yellow\",STATUS_GREEN:\"bd-text-green\",STATUS_RED:\"bd-text-red\",ALWAYS_WHITE:\"bd-text-white\",CUSTOM:null}),TextSizes=Object.freeze({SIZE_10:\"bd-text-10\",SIZE_12:\"bd-text-12\",SIZE_14:\"bd-text-14\",SIZE_16:\"bd-text-16\",SIZE_20:\"bd-text-20\",SIZE_24:\"bd-text-24\",SIZE_32:\"bd-text-32\"});function Text(props){let{tag:Tag=\"div\",className=\"\",children=null,color=TextColors.STANDARD,size=TextSizes.SIZE_14,selectable,strong,style,...rest}=props;return react_default.createElement(Tag,{className:clsx_default(color,size,className,{\"bd-selectable\":selectable,\"bd-text-strong\":strong}),style,...rest},children)}Text.Colors=TextColors;Text.Sizes=TextSizes;init_buffer_global();init_buffer_global();var AccessibilityContext=discordmodules_default.AccessibilityContext||react_default.createContext({reducedMotion:{enabled:!1}}),SpinnerType=Spinner.Type=Object.freeze({WANDERING_CUBES:\"wandering-cubes\",CHASING_DOTS:\"chasing-dots\",PULSING_ELLIPSIS:\"pulsing-ellipsis\",SPINNING_CIRCLE:\"spinning-circle\",SPINNING_CIRCLE_SIMPLE:\"spinning-circle-simple\",LOW_MOTION:\"low-motion\"});function Spinner(props){let{reducedMotion}=react_default.useContext(AccessibilityContext),{animated=!0}=props,type=react_default.useMemo(()=>{let spinnerType=props.type||SpinnerType.WANDERING_CUBES;if(!reducedMotion?.enabled)return spinnerType;switch(spinnerType){case SpinnerType.WANDERING_CUBES:case SpinnerType.CHASING_DOTS:return SpinnerType.LOW_MOTION;default:return spinnerType}},[props.type,reducedMotion?.enabled]),className=react_default.useMemo(()=>clsx_default({\"bd-spinner-stopAnimation\":!animated},\"bd-spinner\",`bd-spinner-${type}`,props.className),[props.className,animated,type]),itemClassName=react_default.useMemo(()=>clsx_default(\"bd-spinner-path\",props.itemClassName),[props.itemClassName]);switch(type){case SpinnerType.SPINNING_CIRCLE:case SpinnerType.SPINNING_CIRCLE_SIMPLE:return react_default.createElement(\"div\",{className,role:\"img\",\"aria-label\":props[\"aria-label\"],...props},react_default.createElement(\"div\",{className:\"bd-spinner-inner\"},react_default.createElement(\"svg\",{className:\"bd-spinner-circular\",viewBox:\"25 25 50 50\"},type===SpinnerType.SPINNING_CIRCLE&&react_default.createElement(react_default.Fragment,null,react_default.createElement(\"circle\",{cx:50,cy:50,r:20,className:itemClassName}),react_default.createElement(\"circle\",{cx:50,cy:50,r:20,className:itemClassName})),react_default.createElement(\"circle\",{cx:50,cy:50,r:20,className:itemClassName}))));default:return react_default.createElement(\"span\",{className,role:\"img\",\"aria-label\":props[\"aria-label\"],...props},react_default.createElement(\"span\",{className:\"bd-spinner-inner\"},react_default.createElement(\"span\",{className:itemClassName}),react_default.createElement(\"span\",{className:itemClassName}),(type===SpinnerType.PULSING_ELLIPSIS||type===SpinnerType.LOW_MOTION)&&react_default.createElement(\"span\",{className:itemClassName})))}}var spinner_default=Object.freeze(Spinner);var{useCallback:useCallback2}=react_default,ButtonLooks=Object.freeze({FILLED:\"bd-button-filled\",OUTLINED:\"bd-button-outlined\",LINK:\"bd-button-link\",BLANK:\"bd-button-blank\"}),ButtonColors=Object.freeze({BRAND:\"bd-button-color-brand\",BLURPLE:\"bd-button-color-blurple\",RED:\"bd-button-color-red\",GREEN:\"bd-button-color-green\",YELLOW:\"bd-button-color-yellow\",PRIMARY:\"bd-button-color-primary\",LINK:\"bd-button-color-link\",WHITE:\"bd-button-color-white\",TRANSPARENT:\"bd-button-color-transparent\",CUSTOM:\"\"}),ButtonSizes=Object.freeze({NONE:\"\",TINY:\"bd-button-tiny\",SMALL:\"bd-button-small\",MEDIUM:\"bd-button-medium\",LARGE:\"bd-button-large\",ICON:\"bd-button-icon\"});function Button(props){let{className,children,onClick,onKeyDown,buttonRef,disabled=!1,type=\"button\",look=ButtonLooks.FILLED,color=ButtonColors.BRAND,size=ButtonSizes.MEDIUM,grow=!0,submitting=!1,...others}=props,handleClick=useCallback2(event=>{event.preventDefault(),event.stopPropagation(),onClick?.(event)},[onClick]);return react_default.createElement(\"button\",{...others,className:clsx_default(\"bd-button\",className,look,color,size,grow?\"bd-button-grow\":\"\"),ref:buttonRef,type:type===\"button\"?void 0:type,onClick:disabled?()=>{}:handleClick,onKeyDown:disabled?()=>{}:onKeyDown,disabled},react_default.createElement(\"div\",{className:\"bd-button-content\"},submitting?react_default.createElement(spinner_default,{type:SpinnerType.PULSING_ELLIPSIS}):children))}Button.Looks=ButtonLooks;Button.Colors=ButtonColors;Button.Sizes=ButtonSizes;init_buffer_global();var FlexDirection=Object.freeze({VERTICAL:\"bd-flex-vertical\",HORIZONTAL:\"bd-flex-horizontal\",HORIZONTAL_REVERSE:\"bd-flex-reverse\"}),FlexJustify=Object.freeze({START:\"bd-flex-justify-start\",END:\"bd-flex-justify-end\",CENTER:\"bd-flex-justify-center\",BETWEEN:\"bd-flex-justify-between\",AROUND:\"bd-flex-justify-around\"}),FlexAlign=Object.freeze({START:\"bd-flex-align-start\",END:\"bd-flex-align-end\",CENTER:\"bd-flex-align-center\",STRETCH:\"bd-flex-align-stretch\",BASELINE:\"bd-flex-align-baseline\"}),FlexWrap=Object.freeze({NO_WRAP:\"bd-flex-no-wrap\",WRAP:\"bd-flex-wrap\",WRAP_REVERSE:\"bd-flex-wrap-reverse\"});function FlexChild(props){return react_default.createElement(Flex,{...props,className:clsx_default(props.className,\"bd-flex-child\")})}function Flex(props){let{children,className,style,shrink=1,grow=1,basis=\"auto\",direction=FlexDirection.HORIZONTAL,align=FlexAlign.STRETCH,justify=FlexJustify.START,wrap=FlexWrap.NO_WRAP,...rest}=props;return react_default.createElement(\"div\",{...rest,className:clsx_default(\"bd-flex\",direction,justify,align,wrap,className),style:Object.assign({flexShrink:shrink,flexGrow:grow,flexBasis:basis},style)},children)}Flex.Child=FlexChild;Flex.Direction=FlexDirection;Flex.Align=FlexAlign;Flex.Justify=FlexJustify;Flex.Wrap=FlexWrap;init_buffer_global();var divider_default=({className,...props})=>react_default.createElement(\"hr\",{...props,className:clsx_default(\"bd-divider\",className)});init_buffer_global();function Header({id,className,children,justify}){return react_default.createElement(Flex,{id,className:clsx_default(\"bd-modal-header\",className),grow:0,shrink:0,direction:Flex.Direction.HORIZONTAL,justify:justify??Flex.Justify.START,align:Flex.Align.CENTER,wrap:Flex.Wrap.NO_WRAP},children)}init_buffer_global();function Content({id,className,children,scroller=!0}){return react_default.createElement(\"div\",{id,className:clsx_default(\"bd-modal-content\",{\"bd-scroller-base bd-scroller-thin\":scroller},className)},children)}init_buffer_global();var Anims=getByKeys([\"Easing\"],{firstId:615300,cacheId:\"core-modalroot-anims\"}),ModalSizes=Object.freeze({SMALL:\"bd-modal-small\",MEDIUM:\"bd-modal-medium\",LARGE:\"bd-modal-large\",DYNAMIC:\"\"}),ModalStyles=Object.freeze({STANDARD:\"bd-modal-standard\",CUSTOM:\"\"}),ReactFocusRings=getProxy(filter_exports.bySource(\"focus-rings-ring\"),{cacheId:\"core-react-focus-rings\",map:{FocusRing:filter_exports.byStrings(\"FocusRing was given a focusTarget\"),FocusRingScope:filter_exports.byStrings(\".current),\",\".Provider,{value:\",\".current.setThemeOptions\"),FocusRingManager:x=>typeof x==\"object\"}}),FocusLock=getBySource([\"containerElementRef\"],{map:{useFocusLock:filter_exports.byStrings(\"containerElementRef\")},firstId:315710,cacheId:\"core-modalroot-focuslock\"}),useFocusLock=FocusLock?.useFocusLock??(()=>{});function ModalRoot({className,transitionState,children,size=ModalSizes.DYNAMIC,style=ModalStyles.CUSTOM}){let ref=react_default.useRef(null);useFocusLock(ref);let visible=transitionState==0||transitionState==1,reducedMotion=react_default.useContext(discordmodules_default.AccessibilityContext??{})?.reducedMotion?.enabled??document.documentElement?.classList.contains(\"reduce-motion\"),springStyles=discordmodules_default.ReactSpring.useSpring({opacity:visible?1:0,transform:visible||reducedMotion?\"scale(1)\":\"scale(0.7)\",config:{duration:visible?300:100,easing:visible?Anims.Easing.inOut(Anims.Easing.back()):Anims.Easing.quad,clamp:!0}});return react_default.createElement(ReactFocusRings.FocusRingScope,{containerRef:ref},react_default.createElement(discordmodules_default.ReactSpring.animated.div,{ref,role:\"dialog\",\"aria-modal\":!0,tabIndex:-1,className:clsx_default(\"bd-modal-root\",size,className,style),style:springStyles},children))}ModalRoot.Sizes=ModalSizes;ModalRoot.Styles=ModalStyles;init_buffer_global();function Footer({id,className,children,justify,direction,align,wrap}){return react_default.createElement(Flex,{id,className:clsx_default(\"bd-modal-footer\",className),grow:0,shrink:0,direction:direction??Flex.Direction.HORIZONTAL_REVERSE,justify:justify??Flex.Justify.START,align:align??Flex.Align.STRETCH,wrap:wrap??Flex.Wrap.NO_WRAP},children)}init_buffer_global();init_buffer_global();var getOwnPropertyNames=Object.getOwnPropertyNames,getOwnPropertySymbols=Object.getOwnPropertySymbols,hasOwnProperty=Object.prototype.hasOwnProperty;function combineComparators(comparatorA,comparatorB){return function(a,b,state){return comparatorA(a,b,state)&&comparatorB(a,b,state)}}function createIsCircular(areItemsEqual){return function(a,b,state){if(!a||!b||typeof a!=\"object\"||typeof b!=\"object\")return areItemsEqual(a,b,state);var cache2=state.cache,cachedA=cache2.get(a),cachedB=cache2.get(b);if(cachedA&&cachedB)return cachedA===b&&cachedB===a;cache2.set(a,b),cache2.set(b,a);var result=areItemsEqual(a,b,state);return cache2.delete(a),cache2.delete(b),result}}function getStrictProperties(object){return getOwnPropertyNames(object).concat(getOwnPropertySymbols(object))}var hasOwn=Object.hasOwn||function(object,property){return hasOwnProperty.call(object,property)};function sameValueZeroEqual(a,b){return a===b||!a&&!b&&a!==a&&b!==b}var PREACT_VNODE=\"__v\",PREACT_OWNER=\"__o\",REACT_OWNER=\"_owner\",getOwnPropertyDescriptor=Object.getOwnPropertyDescriptor,keys=Object.keys;function areArraysEqual(a,b,state){var index=a.length;if(b.length!==index)return!1;for(;index-- >0;)if(!state.equals(a[index],b[index],index,index,a,b,state))return!1;return!0}function areDatesEqual(a,b){return sameValueZeroEqual(a.getTime(),b.getTime())}function areErrorsEqual(a,b){return a.name===b.name&&a.message===b.message&&a.cause===b.cause&&a.stack===b.stack}function areFunctionsEqual(a,b){return a===b}function areMapsEqual(a,b,state){var size=a.size;if(size!==b.size)return!1;if(!size)return!0;for(var matchedIndices=new Array(size),aIterable=a.entries(),aResult,bResult,index=0;(aResult=aIterable.next())&&!aResult.done;){for(var bIterable=b.entries(),hasMatch=!1,matchIndex=0;(bResult=bIterable.next())&&!bResult.done;){if(matchedIndices[matchIndex]){matchIndex++;continue}var aEntry=aResult.value,bEntry=bResult.value;if(state.equals(aEntry[0],bEntry[0],index,matchIndex,a,b,state)&&state.equals(aEntry[1],bEntry[1],aEntry[0],bEntry[0],a,b,state)){hasMatch=matchedIndices[matchIndex]=!0;break}matchIndex++}if(!hasMatch)return!1;index++}return!0}var areNumbersEqual=sameValueZeroEqual;function areObjectsEqual(a,b,state){var properties=keys(a),index=properties.length;if(keys(b).length!==index)return!1;for(;index-- >0;)if(!isPropertyEqual(a,b,state,properties[index]))return!1;return!0}function areObjectsEqualStrict(a,b,state){var properties=getStrictProperties(a),index=properties.length;if(getStrictProperties(b).length!==index)return!1;for(var property,descriptorA,descriptorB;index-- >0;)if(property=properties[index],!isPropertyEqual(a,b,state,property)||(descriptorA=getOwnPropertyDescriptor(a,property),descriptorB=getOwnPropertyDescriptor(b,property),(descriptorA||descriptorB)&&(!descriptorA||!descriptorB||descriptorA.configurable!==descriptorB.configurable||descriptorA.enumerable!==descriptorB.enumerable||descriptorA.writable!==descriptorB.writable)))return!1;return!0}function arePrimitiveWrappersEqual(a,b){return sameValueZeroEqual(a.valueOf(),b.valueOf())}function areRegExpsEqual(a,b){return a.source===b.source&&a.flags===b.flags}function areSetsEqual(a,b,state){var size=a.size;if(size!==b.size)return!1;if(!size)return!0;for(var matchedIndices=new Array(size),aIterable=a.values(),aResult,bResult;(aResult=aIterable.next())&&!aResult.done;){for(var bIterable=b.values(),hasMatch=!1,matchIndex=0;(bResult=bIterable.next())&&!bResult.done;){if(!matchedIndices[matchIndex]&&state.equals(aResult.value,bResult.value,aResult.value,bResult.value,a,b,state)){hasMatch=matchedIndices[matchIndex]=!0;break}matchIndex++}if(!hasMatch)return!1}return!0}function areTypedArraysEqual(a,b){var index=a.length;if(b.length!==index)return!1;for(;index-- >0;)if(a[index]!==b[index])return!1;return!0}function areUrlsEqual(a,b){return a.hostname===b.hostname&&a.pathname===b.pathname&&a.protocol===b.protocol&&a.port===b.port&&a.hash===b.hash&&a.username===b.username&&a.password===b.password}function isPropertyEqual(a,b,state,property){return(property===REACT_OWNER||property===PREACT_OWNER||property===PREACT_VNODE)&&(a.$$typeof||b.$$typeof)?!0:hasOwn(b,property)&&state.equals(a[property],b[property],property,property,a,b,state)}var ARGUMENTS_TAG=\"[object Arguments]\",BOOLEAN_TAG=\"[object Boolean]\",DATE_TAG=\"[object Date]\",ERROR_TAG=\"[object Error]\",MAP_TAG=\"[object Map]\",NUMBER_TAG=\"[object Number]\",OBJECT_TAG=\"[object Object]\",REG_EXP_TAG=\"[object RegExp]\",SET_TAG=\"[object Set]\",STRING_TAG=\"[object String]\",URL_TAG=\"[object URL]\",isArray=Array.isArray,isTypedArray=typeof ArrayBuffer==\"function\"&&ArrayBuffer.isView?ArrayBuffer.isView:null,assign2=Object.assign,getTag=Object.prototype.toString.call.bind(Object.prototype.toString);function createEqualityComparator(_a){var areArraysEqual2=_a.areArraysEqual,areDatesEqual2=_a.areDatesEqual,areErrorsEqual2=_a.areErrorsEqual,areFunctionsEqual2=_a.areFunctionsEqual,areMapsEqual2=_a.areMapsEqual,areNumbersEqual2=_a.areNumbersEqual,areObjectsEqual2=_a.areObjectsEqual,arePrimitiveWrappersEqual2=_a.arePrimitiveWrappersEqual,areRegExpsEqual2=_a.areRegExpsEqual,areSetsEqual2=_a.areSetsEqual,areTypedArraysEqual2=_a.areTypedArraysEqual,areUrlsEqual2=_a.areUrlsEqual;return function(a,b,state){if(a===b)return!0;if(a==null||b==null)return!1;var type=typeof a;if(type!==typeof b)return!1;if(type!==\"object\")return type===\"number\"?areNumbersEqual2(a,b,state):type===\"function\"?areFunctionsEqual2(a,b,state):!1;var constructor=a.constructor;if(constructor!==b.constructor)return!1;if(constructor===Object)return areObjectsEqual2(a,b,state);if(isArray(a))return areArraysEqual2(a,b,state);if(isTypedArray!=null&&isTypedArray(a))return areTypedArraysEqual2(a,b,state);if(constructor===Date)return areDatesEqual2(a,b,state);if(constructor===RegExp)return areRegExpsEqual2(a,b,state);if(constructor===Map)return areMapsEqual2(a,b,state);if(constructor===Set)return areSetsEqual2(a,b,state);var tag=getTag(a);return tag===DATE_TAG?areDatesEqual2(a,b,state):tag===REG_EXP_TAG?areRegExpsEqual2(a,b,state):tag===MAP_TAG?areMapsEqual2(a,b,state):tag===SET_TAG?areSetsEqual2(a,b,state):tag===OBJECT_TAG?typeof a.then!=\"function\"&&typeof b.then!=\"function\"&&areObjectsEqual2(a,b,state):tag===URL_TAG?areUrlsEqual2(a,b,state):tag===ERROR_TAG?areErrorsEqual2(a,b,state):tag===ARGUMENTS_TAG?areObjectsEqual2(a,b,state):tag===BOOLEAN_TAG||tag===NUMBER_TAG||tag===STRING_TAG?arePrimitiveWrappersEqual2(a,b,state):!1}}function createEqualityComparatorConfig(_a){var circular=_a.circular,createCustomConfig=_a.createCustomConfig,strict=_a.strict,config={areArraysEqual:strict?areObjectsEqualStrict:areArraysEqual,areDatesEqual,areErrorsEqual,areFunctionsEqual,areMapsEqual:strict?combineComparators(areMapsEqual,areObjectsEqualStrict):areMapsEqual,areNumbersEqual,areObjectsEqual:strict?areObjectsEqualStrict:areObjectsEqual,arePrimitiveWrappersEqual,areRegExpsEqual,areSetsEqual:strict?combineComparators(areSetsEqual,areObjectsEqualStrict):areSetsEqual,areTypedArraysEqual:strict?areObjectsEqualStrict:areTypedArraysEqual,areUrlsEqual};if(createCustomConfig&&(config=assign2({},config,createCustomConfig(config))),circular){var areArraysEqual$1=createIsCircular(config.areArraysEqual),areMapsEqual$1=createIsCircular(config.areMapsEqual),areObjectsEqual$1=createIsCircular(config.areObjectsEqual),areSetsEqual$1=createIsCircular(config.areSetsEqual);config=assign2({},config,{areArraysEqual:areArraysEqual$1,areMapsEqual:areMapsEqual$1,areObjectsEqual:areObjectsEqual$1,areSetsEqual:areSetsEqual$1})}return config}function createInternalEqualityComparator(compare2){return function(a,b,_indexOrKeyA,_indexOrKeyB,_parentA,_parentB,state){return compare2(a,b,state)}}function createIsEqual(_a){var circular=_a.circular,comparator2=_a.comparator,createState=_a.createState,equals=_a.equals,strict=_a.strict;if(createState)return function(a,b){var _a2=createState(),_b=_a2.cache,cache2=_b===void 0?circular?new WeakMap:void 0:_b,meta=_a2.meta;return comparator2(a,b,{cache:cache2,equals,meta,strict})};if(circular)return function(a,b){return comparator2(a,b,{cache:new WeakMap,equals,meta:void 0,strict})};var state={cache:void 0,equals,meta:void 0,strict};return function(a,b){return comparator2(a,b,state)}}var deepEqual=createCustomEqual(),strictDeepEqual=createCustomEqual({strict:!0}),circularDeepEqual=createCustomEqual({circular:!0}),strictCircularDeepEqual=createCustomEqual({circular:!0,strict:!0}),shallowEqual=createCustomEqual({createInternalComparator:function(){return sameValueZeroEqual}}),strictShallowEqual=createCustomEqual({strict:!0,createInternalComparator:function(){return sameValueZeroEqual}}),circularShallowEqual=createCustomEqual({circular:!0,createInternalComparator:function(){return sameValueZeroEqual}}),strictCircularShallowEqual=createCustomEqual({circular:!0,createInternalComparator:function(){return sameValueZeroEqual},strict:!0});function createCustomEqual(options){options===void 0&&(options={});var _a=options.circular,circular=_a===void 0?!1:_a,createCustomInternalComparator=options.createInternalComparator,createState=options.createState,_b=options.strict,strict=_b===void 0?!1:_b,config=createEqualityComparatorConfig(options),comparator2=createEqualityComparator(config),equals=createCustomInternalComparator?createCustomInternalComparator(comparator2):createInternalEqualityComparator(comparator2);return createIsEqual({circular,comparator:comparator2,createState,equals,strict})}function useStateFromStores(stores,factory,deps,isStateEqual=(oldState,newState)=>oldState===newState){let[,forceUpdate]=useForceUpdate(),state=useRef(void 0),factoryRef=useRef(void 0),compareStates=useRef(null);compareStates.current=isStateEqual===!0?shallowEqual:isStateEqual,factoryRef.current===void 0&&(factoryRef.current=factory,state.current=factory());let prevDeps=useRef(void 0);if(deps&&prevDeps.current){if(deps.length!==prevDeps.current.length)throw new Error(\"Dependency List Size Changed!\");for(let index=0;index<deps.length;index++){if(Object.is(deps[index],prevDeps.current[index]))continue;factoryRef.current=factory;let newState=factory();compareStates.current(state.current,newState)||(state.current=newState);break}}else factoryRef.current=factory;return prevDeps.current=deps,useInsertionEffect(()=>{let $stores=Array.isArray(stores)?stores:[stores];function listener(){let newState=factoryRef.current();compareStates.current(state.current,newState)||(state.current=newState,forceUpdate())}for(let store of $stores)store.addChangeListener(listener);return()=>{for(let store of $stores)store.removeChangeListener(listener)}},[]),state.current}function useForceUpdate(){return useReducer(num=>num+1,0)}function useCallbackRef(callback){let ref=useRef(callback);return ref.current=callback,useMemo(()=>{let handler={get[Symbol.for(\"callback\")](){return ref.current}};for(let key of Reflect.ownKeys(Reflect))typeof Reflect[key]==\"function\"&&(handler[key]=(_,...args)=>Reflect[key](ref.current,...args));return new Proxy(ref.current,handler)},[])}init_buffer_global();var AddonErrorsStore=class extends Store{pluginErrors=[];themeErrors=[];addPluginError(error){this.pluginErrors.push(error),this.emitChange()}addThemeError(error){this.themeErrors.push(error),this.emitChange()}clearErrors(){this.pluginErrors=[],this.themeErrors=[],this.emitChange()}},addonerrors_default=new AddonErrorsStore;var{useState:useState2,useCallback:useCallback3,useMemo:useMemo2}=react_default;function AddonError({err,index}){let[expanded,setExpanded]=useState2(!1),toggle=useCallback3(()=>setExpanded(!expanded),[expanded]);function renderErrorBody(){let defaultRules=(discordmodules_default.SimpleMarkdownWrapper||discordmodules_default.SimpleMarkdown)?.defaultRules,stack=err?.error?.stack??err.stack;return!expanded||!stack?null:react_default.createElement(\"div\",{className:\"bd-addon-error-body\"},react_default.createElement(divider_default,null),react_default.createElement(\"div\",{className:\"bd-addon-error-stack\"},defaultRules?defaultRules.codeBlock.react?.({content:stack,lang:\"js\"},null,{}):stack))}return react_default.createElement(\"details\",{key:`${err.type}-${index}`,className:clsx_default(\"bd-addon-error\",expanded?\"expanded\":\"collapsed\")},react_default.createElement(\"summary\",{className:\"bd-addon-error-header\",onClick:toggle},react_default.createElement(\"div\",{className:\"bd-addon-error-icon\"},err.type==\"plugin\"?react_default.createElement(Plug,null):react_default.createElement(Palette,null)),react_default.createElement(\"div\",{className:\"bd-addon-error-header-inner\"},react_default.createElement(Text,{tag:\"h3\",size:Text.Sizes.SIZE_16,color:Text.Colors.HEADER_PRIMARY,strong:!0},err.name),react_default.createElement(\"div\",{className:\"bd-addon-error-details\"},react_default.createElement(Info,{className:\"bd-addon-error-details-icon\",size:\"16px\"}),react_default.createElement(Text,{color:Text.Colors.HEADER_SECONDARY,size:Text.Sizes.SIZE_12},err.message))),react_default.createElement(ChevronRight,{className:\"bd-addon-error-expander\",size:\"24px\"})),renderErrorBody())}function generateTab(id,errors){return{id,errors,name:t(`Panels.${id}`)}}function AddonErrorModal({transitionState,onClose}){let pluginErrors=useStateFromStores(addonerrors_default,()=>[...addonerrors_default.pluginErrors]),themeErrors=useStateFromStores(addonerrors_default,()=>[...addonerrors_default.themeErrors]),tabs=useMemo2(()=>[pluginErrors.length&&generateTab(\"plugins\",pluginErrors),themeErrors.length&&generateTab(\"themes\",themeErrors)].filter(e=>e),[pluginErrors,themeErrors]),[tabId,setTab]=useState2(tabs[0]?.id),switchToTab=useCallback3(id=>setTab(id),[]),selectedTab=tabs.find(e=>e.id===tabId);return react_default.createElement(ModalRoot,{transitionState,className:\"bd-error-modal\",size:ModalRoot.Sizes.MEDIUM},react_default.createElement(Header,{className:\"bd-error-modal-header\"},react_default.createElement(Flex,{direction:Flex.Direction.VERTICAL},react_default.createElement(Text,{tag:\"h1\",size:Text.Sizes.SIZE_14,color:Text.Colors.HEADER_PRIMARY,strong:!0,style:{textTransform:\"uppercase\",marginBottom:\"8px\"}},t(\"Modals.addonErrors\")),react_default.createElement(\"div\",{className:\"bd-tab-bar\"},tabs.map(tab=>react_default.createElement(\"div\",{onClick:()=>{switchToTab(tab.id)},className:clsx_default(\"bd-tab-item\",tab.id===selectedTab?.id&&\"selected\")},tab.name))))),react_default.createElement(Content,{className:\"bd-error-modal-content\"},react_default.createElement(\"div\",{className:\"bd-addon-errors\"},selectedTab?.errors.map((error,index)=>react_default.createElement(AddonError,{index,err:error})))),react_default.createElement(Footer,{className:\"bd-error-modal-footer\"},react_default.createElement(Button,{onClick:onClose},t(\"Modals.okay\"))))}init_buffer_global();init_buffer_global();init_buffer_global();var SYMBOLS=Object.freeze({\"⌘\":\"command\",\"⌥\":\"option\",\"⇧\":\"shift\",\"⌃\":\"control\"});function KeyboardShortcut({keys:keys2,className}){return react_default.createElement(\"kbd\",{className:clsx_default(\"bd-keyboard-shortcut\",className)},keys2.map(key=>react_default.createElement(\"kbd\",{key},SYMBOLS[key]?react_default.createElement(\"span\",{className:\"bd-keyboard-shortcut-symbol\",role:\"img\",\"aria-label\":t(`KeyboardShortcut.${SYMBOLS[key]}`)},key):key)))}var{useEffect:useEffect2,useState:useState3}=react_default,STACK_FRAMES=2,KEYBIND_PLACEHOLDER=\"{{keybind}}\",CONSOLE_KEYS=[\"Ctrl\",\"Shift\",\"I\"];function getShortStack(error){if(!(error instanceof Error))return String(error);let frames=(error.stack?.split(`\n`)??[]).filter(line=>line.trimStart().startsWith(\"at \")).slice(0,STACK_FRAMES).map(line=>line.replace(/[^\\s()]*\\/([^/\\s()]+:\\d+:\\d+)/g,\"$1\"));return[`${error.name}: ${error.message}`,...frames].join(`\n`)}function Description({name}){let context=useStateFromStores(settings_default2,()=>settings_default2.get(\"settings\",\"developer\",\"devTools\"),[])?name?\"namedKeybind\":\"keybind\":name?\"named\":void 0,parts=t(\"ErrorBoundary.description\",{context,name}).split(KEYBIND_PLACEHOLDER);return react_default.createElement(react_default.Fragment,null,parts[0],parts.length>1&&react_default.createElement(KeyboardShortcut,{keys:CONSOLE_KEYS}),parts[1])}function CopyErrorButton({id,name,error}){let[copied,setCopied]=useState3(!1);useEffect2(()=>{if(!copied)return;let timeout=setTimeout(()=>setCopied(!1),1e3);return()=>clearTimeout(timeout)},[copied]);let copy=()=>{DiscordNative?.clipboard?.copy([`${name??\"Unknown\"} (${id??\"Unknown\"})`,`BetterDiscord v${config_default.get(\"version\")}`,error.stack??String(error)].join(`\n`)),setCopied(!0)};return react_default.createElement(Button,{size:Button.Sizes.SMALL,color:copied?Button.Colors.GREEN:Button.Colors.PRIMARY,onClick:copy},t(copied?\"ErrorBoundary.copied\":\"ErrorBoundary.copy\"))}function Fallback({id,name,error,showStackTrace,showCopy,showRetry,onRetry,style}){return react_default.createElement(\"div\",{className:\"bd-error-boundary\",style,role:\"alert\"},react_default.createElement(\"div\",{className:\"bd-error-boundary-content\"},react_default.createElement(Text,{tag:\"h3\",size:Text.Sizes.SIZE_16,color:Text.Colors.HEADER_PRIMARY,strong:!0},t(\"ErrorBoundary.title\")),react_default.createElement(Text,{tag:\"button\",type:\"button\",className:\"bd-error-boundary-description\",color:Text.Colors.MUTED,onClick:()=>ipc_default.openDevTools()},react_default.createElement(Description,{name})),showStackTrace&&error&&react_default.createElement(\"code\",{className:\"bd-error-boundary-details\"},id&&`[${id}] `,getShortStack(error))),(showCopy||showRetry)&&react_default.createElement(\"div\",{className:\"bd-error-boundary-actions\"},showCopy&&error&&react_default.createElement(CopyErrorButton,{id,name,error}),showRetry&&react_default.createElement(Button,{size:Button.Sizes.SMALL,onClick:onRetry},t(\"ErrorBoundary.retry\"))))}init_buffer_global();init_buffer_global();function ErrorIcon(props){return react_default.createElement(\"svg\",{viewBox:\"0 0 24 24\",width:\"24\",height:\"24\",\"aria-hidden\":\"true\",...props},react_default.createElement(\"path\",{fill:\"currentColor\",fillRule:\"evenodd\",d:\"M12 1a11 11 0 1 0 0 22a11 11 0 1 0 0-22zM10.75 6.5a1.25 1.25 0 0 1 2.5 0v7a1.25 1.25 0 0 1-2.5 0zM12 16a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z\"}))}function MiniFallback({name,style}){let label=t(\"ErrorBoundary.short\",{context:name&&\"named\",name});return react_default.createElement(\"span\",{className:\"bd-error-boundary-mini\",style,role:\"img\",\"aria-label\":label,title:label},react_default.createElement(ErrorIcon,{width:\"1em\",height:\"1em\"}))}init_buffer_global();function SmallFallback({name,style}){return react_default.createElement(\"span\",{className:\"bd-error-boundary-small\",style,role:\"status\"},react_default.createElement(ErrorIcon,{width:\"1.15em\",height:\"1.15em\"}),t(\"ErrorBoundary.short\",{context:name&&\"named\",name}))}var ErrorBoundarySizes=Object.freeze({FULL:\"full\",SMALL:\"small\",MINI:\"mini\"}),ErrorBoundaryButtons=Object.freeze({COPY_ERROR:\"copy-error\",TRY_AGAIN:\"try-again\"}),ErrorBoundary=class extends react_default.Component{static Sizes=ErrorBoundarySizes;static Buttons=ErrorBoundaryButtons;constructor(props){super(props),this.state={hasError:!1,error:null},this.retry=this.retry.bind(this)}componentDidCatch(error){this.setState({hasError:!0,error}),Logger.stacktrace(\"ErrorBoundary\",`React error detected for {name: ${this.props.name??\"Unknown\"}, id: ${this.props.id??\"Unknown\"}}`,error),typeof this.props.onError==\"function\"&&this.props.onError(error)}retry(){this.setState({hasError:!1,error:null})}render(){if(!this.state.hasError)return this.props.children;if(this.props.fallback)return this.props.fallback;if(this.props.hideError)return null;let{id,name,size=ErrorBoundarySizes.FULL,showStackTrace=!0,showButtons=!0,style}=this.props;return size===ErrorBoundarySizes.MINI?react_default.createElement(MiniFallback,{name,style}):size===ErrorBoundarySizes.SMALL?react_default.createElement(SmallFallback,{name,style}):react_default.createElement(Fallback,{id,name,error:this.state.error,showStackTrace,showCopy:showButtons===!0||showButtons===ErrorBoundaryButtons.COPY_ERROR,showRetry:showButtons===!0||showButtons===ErrorBoundaryButtons.TRY_AGAIN,onRetry:this.retry,style})}},originalRender=ErrorBoundary.prototype.render;Object.defineProperty(ErrorBoundary.prototype,\"render\",{enumerable:!1,configurable:!1,set:function(){Logger.warn(\"ErrorBoundary\",\"Addon policy for plugins https://docs.betterdiscord.app/plugins/publishing/guidelines#scope\")},get:()=>originalRender});init_buffer_global();var{useRef:useRef2,useEffect:useEffect3,useLayoutEffect:useLayoutEffect2}=react_default;function ConfirmationModal({transitionState,onClose,onCloseCallback,className,size=ModalRoot.Sizes.SMALL,header,children,danger=!1,onCancel=()=>{},onConfirm=()=>{},cancelText=t(\"Modals.cancel\"),confirmText=t(\"Modals.okay\")}){let buttonRef=useRef2(null);return useEffect3(()=>{setTimeout(()=>buttonRef?.current?.focus?.(),0)},[]),useLayoutEffect2(()=>{onCloseCallback?.()},[onCloseCallback]),react_default.createElement(ModalRoot,{transitionState,size,className},react_default.createElement(Header,null,react_default.createElement(Text,{tag:\"h1\",size:Text.Sizes.SIZE_20,color:Text.Colors.HEADER_PRIMARY,strong:!0},header)),react_default.createElement(Content,null,children),react_default.createElement(Footer,null,confirmText&&react_default.createElement(Button,{type:\"submit\",buttonRef,color:danger?Button.Colors.RED:Button.Colors.BRAND,onClick:()=>{onConfirm?.(),onClose?.()}},confirmText),cancelText&&react_default.createElement(Button,{type:\"button\",look:Button.Looks.LINK,color:Button.Colors.PRIMARY,onClick:()=>{onCancel?.(),onClose?.()}},cancelText)))}init_buffer_global();init_buffer_global();function CloseButton({onClick}){return react_default.createElement(Button,{className:\"bd-close-button\",size:Button.Sizes.ICON,look:Button.Looks.BLANK,color:Button.Colors.TRANSPARENT,onClick},react_default.createElement(X,{size:\"24px\"}))}init_buffer_global();var SimpleMarkdownExt=class{static _parse;static _renderer;static parseToReact(str,inline=!0){return this._parse||this._initialize(),this._renderer(this._parse(str,{inline}))}static _initialize(){if(discordmodules_default.SimpleMarkdownWrapper){this._parse=s=>discordmodules_default.SimpleMarkdownWrapper.parse(s,!0,{allowLinks:!0}),this._renderer=o=>o;return}if(!discordmodules_default.SimpleMarkdown){this._parse=s=>s,this._renderer=o=>o;return}let SMD=discordmodules_default.SimpleMarkdown,originalLink=SMD.defaultRules.link.react,newRules=extend({},SMD.defaultRules,{link:{react:function(e,t2,n){let original=Reflect.apply(originalLink,this,[e,t2,n]);return original.props.className=\"bd-link\",original.props.target=\"_blank\",original.props.rel=\"noopener noreferrer\",original}}});for(let type in newRules)newRules[type].requiredFirstCharacters&&(newRules[type].requiredFirstCharacters=Object.values(newRules[type].requiredFirstCharacters));this._parse=SMD.parserFor(newRules),this._renderer=SMD.reactFor(SMD.ruleOutput(newRules,\"react\"))}};var{useMemo:useMemo3}=react_default,AnchorClasses=getByKeys([\"anchorUnderlineOnHover\"],{firstId:820162,cacheId:\"core-changelog-anchorClasses\"})||{anchor:\"anchor-3Z-8Bb\",anchorUnderlineOnHover:\"anchorUnderlineOnHover-2ESHQB\"},joinSupportServer=click=>{click.preventDefault(),click.stopPropagation(),Modals.showGuildJoinModal(\"pwXhuRkmgy\"),discordmodules_default.Dispatcher?.dispatch({type:\"LAYER_POP\"})},toggleAllowingOtherClientMods=async click=>{click.detail===3&&(click.preventDefault(),click.stopPropagation(),await ipc_default.allowPreloadOverride.toggle(),ipc_default.relaunch())},supportLink=react_default.createElement(\"a\",{className:`${AnchorClasses.anchor} ${AnchorClasses.anchorUnderlineOnHover}`,onClick:joinSupportServer},\"Join our Discord Server.\"),defaultFooter=react_default.createElement(Text,null,react_default.createElement(\"span\",{onClick:toggleAllowingOtherClientMods},\"Need support?\"),\" \",supportLink),twitter=react_default.createElement(discordmodules_default.Tooltip,{color:\"primary\",position:\"top\",text:t(\"Socials.twitter\")},p=>react_default.createElement(\"a\",{...p,className:\"bd-social\",href:\"https://x.com/_BetterDiscord_\",rel:\"noopener noreferrer\",target:\"_blank\"},react_default.createElement(Twitter,{size:\"18px\"}))),github=react_default.createElement(discordmodules_default.Tooltip,{color:\"primary\",position:\"top\",text:t(\"Socials.github\")},p=>react_default.createElement(\"a\",{...p,className:\"bd-social\",href:\"https://github.com/BetterDiscord/BetterDiscord\",rel:\"noopener noreferrer\",target:\"_blank\"},react_default.createElement(Github,{size:\"18px\"})));function YoutubeEmbed({src}){return react_default.createElement(\"iframe\",{src,title:\"YouTube video player\",frameBorder:\"0\",allow:\"accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share\",allowFullScreen:!0})}function Video({src,poster}){return src.toLowerCase().includes(\"youtube.com\")?react_default.createElement(YoutubeEmbed,{src}):react_default.createElement(\"video\",{src,poster,controls:!0,className:\"bd-changelog-poster\"})}function ChangelogModal({transitionState,footer,title,subtitle,onClose,video,poster,banner,blurb,changes}){let ChangelogHeader=useMemo3(()=>react_default.createElement(Header,{justify:Flex.Justify.BETWEEN},react_default.createElement(Flex,{direction:Flex.Direction.VERTICAL},react_default.createElement(Text,{tag:\"h1\",size:Text.Sizes.SIZE_20,strong:!0},title),react_default.createElement(Text,{size:Text.Sizes.SIZE_12,color:Text.Colors.MUTED},subtitle)),react_default.createElement(CloseButton,{onClick:onClose})),[title,subtitle,onClose]),ChangelogFooter=useMemo3(()=>react_default.createElement(Footer,{justify:Flex.Justify.BETWEEN,direction:Flex.Direction.HORIZONTAL},react_default.createElement(Flex.Child,{grow:\"1\",shrink:\"1\"},footer||defaultFooter),!footer&&react_default.createElement(Flex.Child,{grow:\"0\",shrink:\"0\"},twitter,github)),[footer]),changelogItems=useMemo3(()=>{let items=[];video?items.push(react_default.createElement(Video,{src:video,poster})):banner&&items.push(react_default.createElement(\"img\",{src:banner,className:\"bd-changelog-poster\"})),blurb&&items.push(react_default.createElement(\"p\",null,SimpleMarkdownExt.parseToReact(blurb)));for(let c=0;c<(changes?.length??0);c++){let entry=changes[c],type=\"bd-changelog-\"+entry.type,margin=c==0?\" bd-changelog-first\":\"\";items.push(react_default.createElement(\"h1\",{className:`bd-changelog-title ${type}${margin}`},entry.title)),entry.blurb&&items.push(react_default.createElement(\"p\",null,SimpleMarkdownExt.parseToReact(entry.blurb)));let list=react_default.createElement(\"ul\",null,entry.items.map(i=>react_default.createElement(\"li\",null,SimpleMarkdownExt.parseToReact(i))));items.push(list)}return items},[blurb,video,banner,poster,changes]);return react_default.createElement(ModalRoot,{className:\"bd-changelog-modal\",transitionState,size:ModalRoot.Sizes.MEDIUM,style:ModalRoot.Styles.STANDARD},ChangelogHeader,react_default.createElement(Content,null,changelogItems),(footer||title===\"BetterDiscord\")&&ChangelogFooter)}init_buffer_global();init_buffer_global();var Spring=discordmodules_default.ReactSpring;function Backdrop({isVisible,className,onClick}){return Spring.useTransition(isVisible,{keys:e=>e?\"backdrop\":\"empty\",config:{duration:300},from:{opacity:0,background:\"var(--black-500)\"},enter:{opacity:.85,background:\"var(--black-500)\"},leave:{opacity:0,background:\"var(--black-500)\"}})((styles2,visible)=>visible?react_default.createElement(Spring.animated.div,{className:clsx_default(\"bd-modal-backdrop\",className),style:styles2,onClick}):null)}var{Fragment:Fragment2,useState:useState4,useCallback:useCallback4,useEffect:useEffect4}=react_default,TransitionGroup=getModule(x=>x.defaultProps?.transitionAppear,{searchExports:!0,cacheId:\"bd-core-modal-TransitionGroup\"})||function(){},ModalLayer=class extends react_default.Component{constructor(props){super(props),this.state={transitionState:null}}componentWillEnter(finish){this.setState({transitionState:0}),setTimeout(()=>{this.setState({transitionState:1}),finish()},300)}componentWillLeave(finish){this.setState({transitionState:2}),setTimeout(()=>{this.setState({transitionState:3}),finish()},300)}render(){return react_default.createElement(\"div\",{className:\"bd-modal-layer\"},this.props.render({transitionState:this.state.transitionState,onClose:this.props.onClose}))}},modalKey=0,generateKey=key=>key?`${key}-${modalKey++}`:modalKey++;function ModalStack(){let[modals,setModals]=useState4([]),addModal=useCallback4((render,props={})=>{setModals(m=>[...m,{...props,render}])},[]),removeModal=useCallback4(key=>{setModals(mods=>mods.filter(m=>(m.modalKey===key&&m.onClose&&m.onClose(),m.modalKey!==key)))},[]);return useEffect4(()=>(emitter_default.on(\"open-modal\",addModal),()=>{emitter_default.off(\"open-modal\",addModal)}),[addModal]),react_default.createElement(TransitionGroup,{component:Fragment2},react_default.createElement(Backdrop,{isVisible:!!modals.length,onClick:()=>removeModal(modals[modals.length-1].modalKey)}),!!modals.length&&react_default.createElement(ModalLayer,{key:modals[modals.length-1].modalKey,...modals[modals.length-1],onClose:()=>removeModal(modals[modals.length-1].modalKey)}))}init_buffer_global();var queue2=[],Modals=class{static get shouldShowAddonErrors(){return settings_default2.get(\"settings\",\"addons\",\"addonErrors\")}static get hasModalOpen(){return!!document.getElementsByClassName(\"bd-modal\").length}static get ModalQueue(){return queue2}static _ModalActions;static get ModalActions(){return this._ModalActions??=getBySource([\"?.stackNextByDefault\"],{map:{openModal:filter_exports.byStrings(\"?.stackNextByDefault\"),closeModal:filter_exports.byStrings(\".setState\",\".getState()[\"),closeAllModals:filter_exports.byStrings(\".key,\",\"getState();\")},firstId:192308,cacheId:\"betterdiscord-modals\"})}static default(title,content,buttons=[]){let modal=DOMManager.parseHTML(`<div class=\"bd-modal-wrapper theme-dark\">\n                <div class=\"bd-backdrop backdrop-1wrmKB\"></div>\n                <div class=\"bd-modal modal-1UGdnR\">\n                    <div class=\"bd-modal-inner inner-1JeGVc\">\n                        <div class=\"header header-1R_AjF\">\n                            <div class=\"title\">${title}</div>\n                        </div>\n                        <div class=\"bd-modal-body\">\n                            <div class=\"scroller-wrap fade\">\n                                <div class=\"scroller\"></div>\n                            </div>\n                        </div>\n                        <div class=\"footer footer-2yfCgX footer-3rDWdC footer-2gL1pp\"></div>\n                    </div>\n                </div>\n            </div>`),handleClose=()=>{modal.classList.add(\"closing\"),setTimeout(()=>{modal.remove();let next=this.ModalQueue.shift();next&&next()},300)};buttons.length||buttons.push({label:t(\"Modals.okay\"),action:handleClose});let buttonContainer=modal.querySelector(\".footer\");for(let button of buttons){let buttonEl=Object.assign(document.createElement(\"button\"),{onclick:e=>{try{button.action(e)}catch(error){Logger.stacktrace(\"Modals\",\"Could not fire button listener\",error)}handleClose()},type:\"button\",className:\"bd-button\"});button.danger&&buttonEl.classList.add(\"bd-button-danger\"),buttonEl.append(button.label),buttonContainer.appendChild(buttonEl)}if(Array.isArray(content)?content.every(el2=>react_default.isValidElement(el2)):react_default.isValidElement(content)){let container=modal.querySelector(\".scroller\"),root=reactdom_default.createRoot(container);try{root.render(content)}catch(error){container.append(DOMManager.parseHTML('<span style=\"color: red\">There was an unexpected error. Modal could not be rendered.</span>')),Logger.stacktrace(\"Modals\",\"Could not render modal\",error)}DOMManager.onRemoved(container,()=>{root.unmount()})}else modal.querySelector(\".scroller\").append(content);modal.querySelector(\".footer button\").addEventListener(\"click\",handleClose),modal.querySelector(\".bd-backdrop\").addEventListener(\"click\",handleClose);let handleOpen=()=>document.getElementById(\"app-mount\").append(modal);this.hasModalOpen?this.ModalQueue.push(handleOpen):handleOpen()}static alert(title,content){this.showConfirmationModal(title,content,{cancelText:null})}static showConfirmationModal(title,content,options={}){let emptyFunction=()=>{},{onClose=emptyFunction,onConfirm=emptyFunction,onCancel=emptyFunction,confirmText=t(\"Modals.okay\"),cancelText=t(\"Modals.cancel\"),danger=!1,key=void 0,size=ModalRoot.Sizes.SMALL}=options;if(!this.ModalActions)return this.default(title,content,[confirmText&&{label:confirmText,action:onConfirm},cancelText&&{label:cancelText,action:onCancel,danger}].filter(Boolean));let contentArray=Array.isArray(content)?content:[content];contentArray=contentArray.map(c=>typeof c==\"string\"?SimpleMarkdownExt.parseToReact(c):c);let modalKey2=this.openModal(props=>react_default.createElement(ErrorBoundary,{onError:()=>{setTimeout(()=>{this.ModalActions?.closeModal(modalKey2),this.default(title,contentArray,[confirmText&&{label:confirmText,action:onConfirm},cancelText&&{label:cancelText,action:onCancel,danger}].filter(Boolean))})}},react_default.createElement(ConfirmationModal,Object.assign({header:title,danger,confirmText,cancelText,onConfirm,onCancel,className:size,onCloseCallback:()=>{props?.transitionState===2&&onClose?.()}},props),react_default.createElement(ErrorBoundary,{id:\"showConfirmationModal\",name:\"Modals\"},contentArray))),{modalKey:key});return modalKey2}static addonErrorsOpen=!1;static showAddonError(error){this.shouldShowAddonErrors&&(error.type===\"theme\"?addonerrors_default.addThemeError(error):addonerrors_default.addPluginError(error),!this.addonErrorsOpen&&(this.addonErrorsOpen=!0,this.ModalActions?.openModal(props=>react_default.createElement(ErrorBoundary,{id:\"showAddonErrors\",name:\"Modals\"},react_default.createElement(AddonErrorModal,{...props})),{onCloseCallback:()=>{this.addonErrorsOpen=!1,addonerrors_default.clearErrors()}})))}static showChangelogModal(options={}){return this.openModal(props=>react_default.createElement(ErrorBoundary,{id:\"showChangelogModal\",name:\"Modals\"},react_default.createElement(ChangelogModal,Object.assign({},options,props))))}static async showGuildJoinModal(code){let tester=/\\.gg\\/(.*)$/;tester.test(code)&&(code=code.match(tester)[1]);let{invite}=await discordmodules_default.InviteActions?.resolveInvite(code)??{invite:null};if(!invite){Logger.debug(\"Utilities\",\"Failed to resolve invite:\",code);return}let minimize=Patcher.instead(\"BetterDiscord~showGuildJoinModal\",discordmodules_default.RemoteModule,\"minimize\",()=>{}),focus=Patcher.instead(\"BetterDiscord~showGuildJoinModal\",discordmodules_default.RemoteModule,\"focus\",()=>{});try{await discordmodules_default.Dispatcher?.dispatch({type:\"INVITE_MODAL_OPEN\",invite,code,context:\"APP\"})}finally{minimize(),focus()}}static createAddonSettingsContent(panel){let child=panel;if(panel instanceof Node||typeof panel==\"string\"){let element=panel;child=class extends react_default.Component{elementRef;constructor(props){super(props),this.elementRef=react_default.createRef(),this.state={hasError:!1}}componentDidCatch(){this.setState({hasError:!0})}componentDidMount(){element instanceof Node&&this.elementRef.current?.appendChild(element)}render(){return this.state.hasError?react_default.createElement(Text,{color:Text.Colors.STATUS_RED},t(\"Addons.settingsError\")):react_default.createElement(\"div\",{className:\"bd-addon-settings-wrap\",ref:this.elementRef,dangerouslySetInnerHTML:typeof element==\"string\"?{__html:element}:void 0})}}}return typeof child==\"function\"?react_default.createElement(child):child}static showAddonSettingsModal(name,panel){let child=this.createAddonSettingsContent(panel),options={className:\"bd-addon-modal\",size:ModalRoot.Sizes.MEDIUM,header:`${name} Settings`,cancelText:null,confirmText:t(\"Modals.done\")};return this.openModal(props=>react_default.createElement(ErrorBoundary,{id:\"showAddonSettingsModal\",name:\"Modals\"},react_default.createElement(ConfirmationModal,Object.assign(options,props),child)))}static hasInitialized=!1;static makeStack(){let div=DOMManager.parseHTML('<div id=\"bd-modal-container\">');DOMManager.bdBody.append(div),reactdom_default.createRoot(div).render([react_default.createElement(ErrorBoundary,{id:\"makeStack\",name:\"Modals\",hideError:!0},react_default.createElement(ModalStack))]),this.hasInitialized=!0}static openModal(render,options={}){return typeof this.ModalActions?.openModal==\"function\"?this.ModalActions?.openModal(render):(this.hasInitialized||this.makeStack(),options.modalKey=generateKey(options.modalKey),emitter_default.emit(\"open-modal\",render,options),options.modalKey)}};Modals.makeStack();init_buffer_global();var Notices=class{static __baseClass;static __errorPageClass;static get baseClass(){return this.__baseClass??=discordmodules_default.NoticesBaseClasses?.base}static get errorPageClass(){return this.__errorPageClass??=discordmodules_default.NoticesPageClasses?.errorPage}static info(content,options={}){return this.show(content,Object.assign({},options,{type:\"info\"}))}static warn(content,options={}){return this.show(content,Object.assign({},options,{type:\"warning\"}))}static error(content,options={}){return this.show(content,Object.assign({},options,{type:\"error\"}))}static success(content,options={}){return this.show(content,Object.assign({},options,{type:\"success\"}))}static createElement(type,options={},...children){let element=document.createElement(type);Object.assign(element,options);let filteredChildren=children.filter(n=>n);return filteredChildren.length>0&&element.append(...filteredChildren),element}static show(content,options={}){let{type,buttons=[],timeout=0,onClose=()=>{}}=options;if(!this.ensureContainer())return;let closeNotification=function(immediately=!1){if(onClose?.(),immediately)return noticeElement.remove();noticeElement.classList.add(\"bd-notice-closing\"),setTimeout(()=>{noticeElement.remove()},300)},noticeElement=this.createElement(\"div\",{className:clsx_default(\"bd-notice\",type&&`bd-notice-${type}`)},this.createElement(\"div\",{className:\"bd-notice-close\",onclick:closeNotification.bind(null,!1)}),this.createElement(\"span\",{className:\"bd-notice-content\"},content),...buttons.map(button=>!button||!button.label||typeof button.onClick!=\"function\"?null:this.createElement(\"button\",{className:\"bd-notice-button\",onclick:button.onClick.bind(null,closeNotification)},button.label)));return document.getElementById(\"bd-notices\").appendChild(noticeElement),timeout>0&&setTimeout(closeNotification,timeout),closeNotification}static ensureContainer(){if(document.getElementById(\"bd-notices\"))return!0;let container=document.querySelector(`.${this.baseClass}`);if(!container)return!1;let noticeContainer=this.createElement(\"div\",{id:\"bd-notices\"});return container.prepend(noticeContainer),DOMManager.onRemoved(container,async()=>{if(!this.errorPageClass)return;(await new Promise(res=>DOMManager.onAdded(`.${this.errorPageClass}`,res))).prepend(noticeContainer)}),!0}};init_buffer_global();var toPx=function(value){return`${value}px`},styles=[\"primary\",\"info\",\"success\",\"warn\",\"danger\"],sides=[\"top\",\"right\",\"bottom\",\"left\"],Tooltip=class _Tooltip{node;label;style;side;preventFlip;disabled;active;element;tooltipElement;labelElement;observer;constructor(node,text,options={}){let{style=\"primary\",side=\"top\",preventFlip=!1,disabled=!1}=options;if(this.node=node,this.label=text,this.style=style,this.side=side,this.preventFlip=preventFlip,this.disabled=disabled,this.active=!1,!sides.includes(this.side))throw new Error(`Tooltip - Side ${this.side} does not exist.`);if(!styles.includes(this.style))throw new Error(`Tooltip - Style ${this.style} does not exist.`);this.element=DOMManager.parseHTML('<div class=\"bd-layer\">'),this.tooltipElement=DOMManager.parseHTML('<div class=\"bd-tooltip\"><div class=\"bd-tooltip-pointer\"></div><div class=\"bd-tooltip-content\"></div></div>'),this.tooltipElement.classList.add(`bd-tooltip-${this.style}`),this.labelElement=this.tooltipElement.childNodes[1],text instanceof HTMLElement?this.labelElement.append(text):this.labelElement.textContent=text,this.element.append(this.tooltipElement),this.node.addEventListener(\"mouseenter\",()=>{this.disabled||this.show()}),this.node.addEventListener(\"mouseleave\",()=>{this.hide()})}static create(node,text,options={}){return new _Tooltip(node,text,options)}get container(){return document.querySelector(\"#app-mount\")}get canShowAbove(){return this.node.getBoundingClientRect().top-this.element.offsetHeight>=0}get canShowBelow(){return this.node.getBoundingClientRect().top+this.node.offsetHeight+this.element.offsetHeight<=DOMManager.screenHeight}get canShowLeft(){return this.node.getBoundingClientRect().left-this.element.offsetWidth>=0}get canShowRight(){return this.node.getBoundingClientRect().left+this.node.offsetWidth+this.element.offsetWidth<=DOMManager.screenWidth}hide(){this.active&&(this.active=!1,this.element.remove())}show(){this.active||(this.active=!0,this.container.append(this.element),this.side==\"top\"&&(this.canShowAbove||!this.canShowAbove&&this.preventFlip?this.showAbove():this.showBelow()),this.side==\"bottom\"&&(this.canShowBelow||!this.canShowBelow&&this.preventFlip?this.showBelow():this.showAbove()),this.side==\"left\"&&(this.canShowLeft||!this.canShowLeft&&this.preventFlip?this.showLeft():this.showRight()),this.side==\"right\"&&(this.canShowRight||!this.canShowRight&&this.preventFlip?this.showRight():this.showLeft()),!this.observer&&(this.observer=new MutationObserver(mutations=>{mutations.forEach(mutation=>{let nodes=Array.from(mutation.removedNodes),directMatch=nodes.indexOf(this.node)>-1,parentMatch=nodes.some(parent=>parent.contains(this.node));(directMatch||parentMatch)&&(this.hide(),this.observer?.disconnect())})}),this.observer.observe(document.body,{subtree:!0,childList:!0})))}showAbove(){this.tooltipElement.classList.add(\"bd-tooltip-top\"),this.element.style.setProperty(\"top\",toPx(this.node.getBoundingClientRect().top-this.element.offsetHeight-10)),this.centerHorizontally()}showBelow(){this.tooltipElement.classList.add(\"bd-tooltip-bottom\"),this.element.style.setProperty(\"top\",toPx(this.node.getBoundingClientRect().top+this.node.offsetHeight+10)),this.centerHorizontally()}showLeft(){this.tooltipElement.classList.add(\"bd-tooltip-left\"),this.element.style.setProperty(\"left\",toPx(this.node.getBoundingClientRect().left-this.element.offsetWidth-10)),this.centerVertically()}showRight(){this.tooltipElement.classList.add(\"bd-tooltip-right\"),this.element.style.setProperty(\"left\",toPx(this.node.getBoundingClientRect().left+this.node.offsetWidth+10)),this.centerVertically()}centerHorizontally(){let nodecenter=this.node.getBoundingClientRect().left+this.node.offsetWidth/2;this.element.style.setProperty(\"left\",toPx(nodecenter-this.element.offsetWidth/2))}centerVertically(){let nodecenter=this.node.getBoundingClientRect().top+this.node.offsetHeight/2;this.element.style.setProperty(\"top\",toPx(nodecenter-this.element.offsetHeight/2))}};init_buffer_global();init_buffer_global();init_buffer_global();var{useCallback:useCallback5}=react_default,basicClass=\"bd-settings-title\",groupClass=\"bd-settings-title bd-settings-group-title\";function SettingsTitle({isGroup=!1,className=\"\",button=void 0,onClick=void 0,text,children=[]}){let click=useCallback5(event=>{event.stopPropagation(),event.preventDefault(),button?.onClick?.(event)},[button]),baseClass=isGroup?groupClass:basicClass,titleClass=className?`${baseClass} ${className}`:baseClass;return react_default.createElement(\"h2\",{className:titleClass,onClick:()=>{onClick?.()}},text,button&&react_default.createElement(Button,{className:\"bd-button-title\",onClick:click,size:Button.Sizes.NONE},button.title),children)}var{useState:useState5,useCallback:useCallback6,useRef:useRef3}=react_default,baseClassName=\"bd-settings-group\";function Drawer({name,collapsible,shown=!0,showDivider,children,titleChildren,onDrawerToggle}){let container=useRef3(null),[collapsed,setCollapsed]=useState5(!!collapsible&&!shown),toggleCollapse=useCallback6(()=>{let drawer=container.current,timeout=collapsed?168:1;drawer.style.setProperty(\"height\",drawer.scrollHeight+\"px\"),drawer.classList.add(\"animating\"),onDrawerToggle&&onDrawerToggle(collapsed),setCollapsed(!collapsed),setTimeout(()=>{drawer.style.setProperty(\"height\",\"\"),drawer.classList.remove(\"animating\")},timeout)},[collapsed,onDrawerToggle]),groupClass2=`${baseClassName} ${collapsible?`collapsible ${collapsed?\"collapsed\":\"expanded\"}`:\"\"}`;return react_default.createElement(\"div\",{className:groupClass2},react_default.createElement(SettingsTitle,{text:name,onClick:toggleCollapse,isGroup:!0},titleChildren),react_default.createElement(\"div\",{className:\"bd-settings-container\",ref:container},children),showDivider&&react_default.createElement(divider_default,null))}init_buffer_global();init_buffer_global();init_buffer_global();var none=Symbol(\"betterdiscord.none\"),SettingsContext=createContext({value:none,disabled:!1,fail:!0});function useSettingsContext(){return useContext(SettingsContext)}function useItemProps(props,convertValue=x=>x){let ctx=useSettingsContext(),[usesDefaultValue]=useState(()=>!(\"value\"in props)),[internalState,setState]=useState(props.defaultValue),[original]=useState(()=>ctx.fail?usesDefaultValue?props.defaultValue:props.value:ctx.value),change=useCallbackRef((value,stateOnly)=>{if(ctx.fail?props.disabled:ctx.disabled)return;let out=convertValue(value,ctx.fail?usesDefaultValue?internalState:props.value:ctx.value);stateOnly||props.onChange?.(out),setState(out)});return ctx.fail?{original,disabled:props.disabled,state:usesDefaultValue?internalState:props.value,setState:change}:{original,disabled:ctx.disabled,state:ctx.value,setState:change}}function Switch(props){let{state,setState:toggle,disabled}=useItemProps(props,(_,bool)=>!bool);return react_default.createElement(\"div\",{className:clsx_default(\"bd-switch\",{\"bd-switch-disabled\":disabled,\"bd-switch-checked\":state})},react_default.createElement(\"input\",{id:props.id,type:\"checkbox\",\"aria-label\":props.ariaLabel,disabled,checked:state,onChange:toggle}),react_default.createElement(\"div\",{className:\"bd-switch-body\"},react_default.createElement(\"svg\",{className:\"bd-switch-slider\",viewBox:\"0 0 28 20\",preserveAspectRatio:\"xMinYMid meet\"},react_default.createElement(\"rect\",{className:\"bd-switch-handle\",fill:\"white\",x:\"4\",y:\"0\",height:\"20\",width:\"20\",rx:\"10\"}),react_default.createElement(\"svg\",{className:\"bd-switch-symbol\",viewBox:\"0 0 20 20\",fill:\"none\"},react_default.createElement(\"path\",null),react_default.createElement(\"path\",null)))))}init_buffer_global();function useAnchorPopover(buttonRef,popoverRef){useLayoutEffect(()=>{let button=buttonRef.current,popover=popoverRef.current;if(!button||!popover)return;button.popoverTargetElement=popover,button.popoverTargetAction=\"toggle\";let observer2=new IntersectionObserver(([entry])=>{entry.isIntersecting||popover.togglePopover(!1)});return observer2.observe(button),()=>observer2.disconnect()},[buttonRef,popoverRef])}function optionIcon(icon){let src=icon?.trim();return!src||!src.toLowerCase().startsWith(\"https://\")?null:react_default.createElement(\"img\",{className:\"bd-select-option-icon\",src,alt:\"\"})}function pinChosen(list,chosen){return[...list.filter(chosen),...list.filter(option=>!chosen(option))]}function OptionContent({option}){return react_default.createElement(\"span\",{className:\"bd-select-option-label\"},optionIcon(option.icon),react_default.createElement(\"span\",null,option.label))}function Select(props){let{options,style,search,multiple,className,ariaLabel}=props,{state,setState,disabled}=useItemProps(props),selectRef=useRef(null),optionsRef=useRef(null),selectedRef=useRef(null),searchRef=useRef(null),listRef=useRef(null),[isOpen,setIsOpen]=useState(!1),[query,setQuery]=useState(\"\"),[ordered,setOrdered]=useState(options),valueRef=useRef(null),[summarizedKey,setSummarizedKey]=useState(null),picked=multiple&&Array.isArray(state)?state:[],chosen=multiple?options.filter(option=>picked.some(value=>value==option.value)):[],chosenKey=chosen.map(option=>String(option.value)).join(\"\\0\"),summarize=summarizedKey===chosenKey,change=useCallbackRef(val=>{setState(val),multiple||optionsRef.current?.togglePopover(!1)});if(useAnchorPopover(selectRef,optionsRef),useLayoutEffect(()=>{if(!multiple||summarize||chosen.length<2)return;let box=valueRef.current;box&&box.scrollWidth>box.clientWidth&&setSummarizedKey(chosenKey)},[multiple,summarize,chosen.length,chosenKey]),useLayoutEffect(()=>{isOpen&&(search&&searchRef.current?.focus(),multiple?listRef.current?.scrollTo({top:0}):selectedRef.current?.scrollIntoView({block:\"center\",behavior:\"instant\"}))},[isOpen,search,multiple]),!options.length)return null;let selected=options.find(option=>option.value==state)??options[0],longest=options.reduce((best,option)=>option.label.length>best.length?option.label:best,\"\"),needle=query.trim().toLowerCase(),source=multiple?ordered:options,shown=search&&needle?source.filter(option=>option.label.toLowerCase().includes(needle)):source,choose=option=>{if(!multiple){change(option.value);return}let next=picked.some(value=>value==option.value)?picked.filter(value=>value!=option.value):[...picked,option.value];change(options.filter(item=>next.some(value=>value==item.value)).map(item=>item.value))};return react_default.createElement(react_default.Fragment,null,react_default.createElement(\"button\",{ref:selectRef,type:\"button\",className:clsx_default(\"bd-select\",className,multiple&&\"bd-select-multiple\",disabled&&\"bd-select-disabled\",style==\"transparent\"&&\"bd-select-transparent\",isOpen&&\"is-open\",multiple&&!chosen.length&&\"is-empty\"),disabled,\"aria-label\":ariaLabel},react_default.createElement(\"span\",{className:clsx_default(\"bd-select-value\",multiple&&\"bd-select-values\"),title:summarize?chosen.map(option=>option.label).join(\", \"):void 0},react_default.createElement(\"span\",{className:\"bd-select-sizer\"},longest),react_default.createElement(\"span\",{ref:valueRef,className:\"bd-select-current\"},multiple&&!chosen.length&&react_default.createElement(\"span\",null,t(\"Table.none\")),multiple&&chosen.length>0&&summarize&&react_default.createElement(\"span\",null,t(\"Table.selected\",{count:chosen.length})),multiple&&chosen.length>0&&!summarize&&chosen.map(option=>react_default.createElement(OptionContent,{key:String(option.value),option})),!multiple&&selected&&react_default.createElement(OptionContent,{option:selected}))),react_default.createElement(ChevronDown,{size:\"16px\",className:\"bd-select-arrow\"})),react_default.createElement(\"div\",{ref:optionsRef,popover:\"auto\",onToggle:event=>{let open=event.newState===\"open\";setIsOpen(open),open&&multiple&&setOrdered(pinChosen(options,option=>Array.isArray(state)&&state.some(value=>value==option.value))),open||setQuery(\"\")},className:clsx_default(\"bd-select-options\",\"bd-scroller-thin\",search&&\"bd-select-options-search\")},search&&react_default.createElement(\"input\",{ref:searchRef,className:\"bd-select-search\",type:\"text\",placeholder:t(\"Table.search\"),\"aria-label\":t(\"Table.search\"),value:query,spellCheck:!1,autoComplete:\"off\",onChange:event=>setQuery(event.currentTarget.value),onKeyDown:event=>{event.key===\"Enter\"&&event.preventDefault()}}),react_default.createElement(\"ul\",{ref:listRef,className:clsx_default(\"bd-select-list\",search&&\"bd-scroller-thin\"),role:\"listbox\",\"aria-multiselectable\":multiple||void 0},shown.map(option=>{let isSelected=multiple?picked.some(value=>value==option.value):selected?.value==option.value;return react_default.createElement(\"li\",{key:option.id??String(option.value),ref:isSelected?selectedRef:null,className:clsx_default(\"bd-select-option\",isSelected&&\"selected\"),role:\"option\",\"aria-selected\":isSelected,onClick:()=>choose(option)},react_default.createElement(OptionContent,{option}),isSelected&&multiple&&react_default.createElement(Check,{size:\"12px\",strokeWidth:3,className:\"bd-select-check\"}))}),search&&needle&&!shown.length&&react_default.createElement(\"li\",{className:\"bd-select-empty\"},t(\"Table.noMatches\")))))}init_buffer_global();function Number2(props){let{min,max,step=1}=props,{state,setState,disabled}=useItemProps(props,newValue=>typeof newValue==\"object\"?newValue.currentTarget.valueAsNumber:newValue),increment=useCallback(()=>{let incrementedValue=(typeof state==\"number\"?state:parseFloat(state))+step;max!==void 0&&incrementedValue>max||setState(incrementedValue)},[max,setState,state,step]),decrement=useCallback(()=>{let decrementedValue=(typeof state==\"number\"?state:parseFloat(state))-step;min!==void 0&&decrementedValue<min||setState(decrementedValue)},[state,step,min,setState]);return react_default.createElement(\"div\",{className:`bd-number-input-wrapper${disabled?\" bd-number-input-disabled\":\"\"}`},react_default.createElement(Button,{size:Button.Sizes.ICON,look:Button.Looks.FILLED,color:Button.Colors.PRIMARY,className:\"bd-number-input-decrement\",onClick:decrement},react_default.createElement(Minus,{size:\"24px\"})),react_default.createElement(\"input\",{onChange:setState,type:\"number\",className:\"bd-number-input\",min,max,step,value:state,disabled}),react_default.createElement(Button,{size:Button.Sizes.ICON,look:Button.Looks.FILLED,color:Button.Colors.PRIMARY,className:\"bd-number-input-increment\",onClick:increment},react_default.createElement(Plus,{size:\"24px\"})))}init_buffer_global();function SettingItem(props){let{id,name,note,inline,children,divider=!0}=props;return react_default.createElement(\"div\",{className:\"bd-setting-item\"+(inline?\" inline\":\"\")},react_default.createElement(\"div\",{className:\"bd-setting-header\"},react_default.createElement(\"label\",{htmlFor:id,className:\"bd-setting-title\"},name),inline&&children),react_default.createElement(\"div\",{className:\"bd-setting-note\"},note),!inline&&children,divider&&react_default.createElement(divider_default,{className:\"bd-setting-divider\"}))}init_buffer_global();function Textbox(props){let{maxLength,placeholder,onKeyDown,ariaLabel}=props,{state,setState,disabled}=useItemProps(props,e=>e.currentTarget.value);return react_default.createElement(\"input\",{onChange:setState,onKeyDown,type:\"text\",className:\"bd-text-input\",placeholder,\"aria-label\":ariaLabel,maxLength,value:state,disabled})}init_buffer_global();function Slider(props){let{min,max,step,units=\"\",markers=[]}=props,{state,setState,disabled}=useItemProps(props,e=>typeof e==\"object\"?e.currentTarget.valueAsNumber:e),inputRef=useRef(null),percent=useCallback(val=>(val-min)*100/(max-min),[min,max]),labelOffset=useMemo(()=>{let slope=-37.5/(max-min),offset=state*slope+-25;return offset<-62.5?-62.5:offset},[state,min,max]),trackClick=useCallback(e=>{let bounds=e.currentTarget.getBoundingClientRect(),newValue=(e.clientX-bounds.left)/bounds.width*(max-min)+min;inputRef.current.value=newValue.toString(),setState(inputRef.current.valueAsNumber)},[max,min,setState]);return react_default.createElement(\"div\",{className:`bd-slider-wrap ${disabled?\"bd-slider-disabled\":\"\"} ${markers.length>0?\"bd-slider-markers\":\"\"}`},react_default.createElement(\"input\",{onChange:setState,type:\"range\",className:\"bd-slider-input\",min,max,step,value:state,disabled,ref:inputRef}),react_default.createElement(\"div\",{className:\"bd-slider-label\",style:{left:`${percent(state)}%`,transform:`translateX(${labelOffset}%)`}},state,units),react_default.createElement(\"div\",{className:\"bd-slider-track\",style:{backgroundSize:percent(state)+\"% 100%\"},onClick:trackClick}),markers?.length>0&&react_default.createElement(\"div\",{className:\"bd-slider-marker-container\"},markers.map(m=>{let markerValue=typeof m==\"number\"?m:m.value,markerLabel=typeof m==\"number\"?m:m?.label,showUnits=units&&typeof m==\"number\";return react_default.createElement(\"div\",{className:\"bd-slider-marker\",style:{left:percent(markerValue)+\"%\"},onClick:()=>setState(markerValue)},markerLabel,showUnits&&units)})))}init_buffer_global();function RadioIndicator({checked}){return react_default.createElement(\"svg\",{className:\"bd-radio-indicator\",width:\"24\",height:\"24\",viewBox:\"0 0 24 24\"},react_default.createElement(\"circle\",{cx:\"12\",cy:\"12\",r:\"12\",strokeWidth:\"2\",fill:\"none\",className:\"bd-radio-icon\"}),checked&&react_default.createElement(\"circle\",{cx:\"12\",cy:\"12\",r:\"5\",fill:\"#fff\"}))}function Radio(props){let{name,options}=props,{state,setState,disabled}=useItemProps(props),index=useMemo(()=>options.findIndex(o=>o.value===state),[state,options]);return react_default.createElement(\"div\",{className:`bd-radio-group${disabled?\" bd-radio-disabled\":\"\"}`},options.map((opt,i)=>{let isSelected=index===i;return react_default.createElement(\"label\",{key:i,className:\"bd-radio-option\"+(isSelected?\" bd-radio-selected\":\"\"),style:{borderColor:opt.color??\"transparent\"}},react_default.createElement(\"input\",{onChange:setState.bind(null,opt.value,!1),type:\"radio\",name,checked:isSelected,value:i,disabled}),react_default.createElement(RadioIndicator,{checked:isSelected}),react_default.createElement(\"div\",{className:\"bd-radio-label-wrap\"},react_default.createElement(\"div\",{className:\"bd-radio-label\"},opt.name),react_default.createElement(\"div\",{className:\"bd-radio-description\"},opt.description)))}))}init_buffer_global();function Keybind(props){let{max=4,clearable=!1}=props,{state,setState,disabled}=useItemProps(props),[isRecording,setRecording]=useState(!1),accum=useRef([]),dispatch=useCallback(()=>{setRecording(!1);try{setState(accum.current.concat())}finally{accum.current.length=0}},[setState]),keyDownHandler=useCallbackRef(event=>{isRecording&&(event.stopImmediatePropagation(),event.stopPropagation(),event.preventDefault(),!(event.repeat||accum.current.includes(event.key))&&(accum.current.push(event.key),accum.current.length>=max&&dispatch()))}),keyUpHandler=useCallbackRef(event=>{isRecording&&(event.stopImmediatePropagation(),event.stopPropagation(),event.preventDefault(),event.key===accum.current[0]&&dispatch())});useEffect(()=>(window.addEventListener(\"keydown\",keyDownHandler,!0),window.addEventListener(\"keyup\",keyUpHandler,!0),()=>{window.removeEventListener(\"keydown\",keyDownHandler,!0),window.removeEventListener(\"keyup\",keyUpHandler,!0)}),[keyDownHandler,keyUpHandler]);let clearKeybind=useCallback(event=>{event.stopPropagation(),event.preventDefault(),!disabled&&dispatch()},[disabled,dispatch]),onClick=useCallback(e=>{if(!disabled){if(e.currentTarget?.className?.includes?.(\"bd-keybind-clear\")||e.currentTarget?.closest(\".bd-button\")?.className?.includes(\"bd-keybind-clear\"))return clearKeybind(e);accum.current.length=0,setRecording(v=>!v)}},[disabled,clearKeybind]),displayValue=state.length?state.map(k=>k===\"Control\"?\"Ctrl\":k).join(\" + \"):\"\";return react_default.createElement(\"div\",{className:\"bd-keybind-wrap\"+(isRecording?\" recording\":\"\")+(disabled?\" bd-keybind-disabled\":\"\"),onClick},react_default.createElement(Button,{size:Button.Sizes.ICON,look:Button.Looks.FILLED,color:isRecording?Button.Colors.RED:Button.Colors.PRIMARY,className:\"bd-keybind-record\",onClick},react_default.createElement(Keyboard,{size:\"24px\"})),react_default.createElement(\"input\",{readOnly:!0,type:\"text\",className:\"bd-keybind-input\",value:displayValue,placeholder:\"No keybind set\",disabled}),clearable&&react_default.createElement(Button,{size:Button.Sizes.ICON,look:Button.Looks.BLANK,onClick:clearKeybind,className:\"bd-keybind-clear\"},react_default.createElement(X,{size:\"24px\"})))}init_buffer_global();var defaultColors=[1752220,3066993,3447003,10181046,15277667,15844367,15105570,15158332,9807270,6323595,1146986,2067276,2123412,7419530,11342935,12745742,11027200,10038562,9936031,5533306];function resolveColor(color,hex=!0){switch(typeof color){case(hex&&\"number\"):return`#${color.toString(16)}`;case(!hex&&\"string\"):return Number.parseInt(color.replace(\"#\",\"\"),16);case(!hex&&\"number\"):return color;case(hex&&\"string\"):return color;default:return color}}var getRGB=color=>{let result=/rgb\\(\\s*([0-9]{1,3})\\s*,\\s*([0-9]{1,3})\\s*,\\s*([0-9]{1,3})\\s*\\)/.exec(color);if(result)return[parseInt(result[1]),parseInt(result[2]),parseInt(result[3])];if(result=/rgb\\(\\s*([0-9]+(?:\\.[0-9]+)?)%\\s*,\\s*([0-9]+(?:\\.[0-9]+)?)%\\s*,\\s*([0-9]+(?:\\.[0-9]+)?)%\\s*\\)/.exec(color),result)return[parseFloat(result[1])*2.55,parseFloat(result[2])*2.55,parseFloat(result[3])*2.55];if(result=/#([a-fA-F0-9]{2})([a-fA-F0-9]{2})([a-fA-F0-9]{2})/.exec(color),result)return[parseInt(result[1],16),parseInt(result[2],16),parseInt(result[3],16)];if(result=/#([a-fA-F0-9])([a-fA-F0-9])([a-fA-F0-9])/.exec(color),result)return[parseInt(result[1]+result[1],16),parseInt(result[2]+result[2],16),parseInt(result[3]+result[3],16)]},luma=color=>{let rgb=typeof color==\"string\"?getRGB(color):color;return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]},getContrastColor=color=>luma(color)>=150?\"#000\":\"#fff\";function ColorPicker(props){let{colors=defaultColors,defaultColor}=props,{state,setState,disabled}=useItemProps(props,e=>resolveColor(typeof e==\"object\"?e.currentTarget.value:e)),intValue=resolveColor(state,!1),hexValue=resolveColor(state,!0);return react_default.createElement(\"div\",{className:`bd-color-picker-container${disabled?\" bd-color-picker-disabled\":\"\"}`},react_default.createElement(\"div\",{className:\"bd-color-picker-controls\"},defaultColor&&react_default.createElement(discordmodules_default.Tooltip,{text:\"Default\",position:\"bottom\"},tooltipProps=>react_default.createElement(\"div\",{...tooltipProps,className:\"bd-color-picker-default\",style:{backgroundColor:resolveColor(defaultColor)},onClick:()=>setState(defaultColor)},intValue===resolveColor(defaultColor,!1)?react_default.createElement(Check,{size:\"25px\",color:getContrastColor(resolveColor(defaultColor,!0))}):null)),react_default.createElement(discordmodules_default.Tooltip,{text:t(\"Settings.customColor\"),position:\"bottom\"},tooltipProps=>react_default.createElement(\"div\",{className:\"bd-color-picker-custom\"},react_default.createElement(Pipette,{size:\"14px\",color:getContrastColor(hexValue)}),react_default.createElement(\"input\",{...tooltipProps,style:{backgroundColor:hexValue},type:\"color\",className:\"bd-color-picker\",value:hexValue,onChange:setState,disabled})))),colors?.length>0&&react_default.createElement(\"div\",{className:\"bd-color-picker-swatch\"},colors.map((int,index)=>react_default.createElement(\"div\",{key:index,className:\"bd-color-picker-swatch-item\",style:{backgroundColor:resolveColor(int)},onClick:()=>setState(int)},intValue===int?react_default.createElement(Check,{size:\"16px\",color:getContrastColor(hexValue)}):null))))}init_buffer_global();init_buffer_global();var{webUtils,shell,clipboard,ipcRenderer}=remote_default.electron,electron_default=remote_default.electron;var{useRef:useRef4,useCallback:useCallback7,useEffect:useEffect5}=react_default;function Filepicker({multiple,accept,clearable,onChange,disabled,actions}){let inputRef=useRef4(null),change=useCallback7(e=>{if(disabled)return;let files=[];for(let file of e.target.files)files.push(webUtils.getPathForFile(file));onChange?.(multiple===!0?files:files[0])},[onChange,disabled,multiple]),clear=useCallback7(()=>{inputRef.current.value=\"\",onChange?.(multiple===!0?[]:\"\")},[onChange,multiple]);useEffect5(()=>{actions&&(actions.clear=clear)},[clear,actions]);let onClick=useCallback7(()=>{inputRef.current?.click()},[]);return react_default.createElement(\"div\",{className:`bd-file-input-wrap ${disabled?\"bd-file-input-disabled\":\"\"}`},react_default.createElement(Button,{size:Button.Sizes.ICON,look:Button.Looks.FILLED,color:Button.Colors.PRIMARY,className:\"bd-file-input-browse\",onClick},\"Browse\"),react_default.createElement(\"input\",{onChange:change,type:\"file\",className:\"bd-file-input\",multiple,accept,disabled,ref:inputRef}),clearable&&react_default.createElement(Button,{size:Button.Sizes.ICON,look:Button.Looks.BLANK,onClick:clear,className:\"bd-file-input-clear\"},react_default.createElement(X,{size:\"24px\"})))}init_buffer_global();var positions=[\"top-left\",\"top-right\",\"bottom-left\",\"bottom-right\"],Position=props=>{let{state,setState,disabled}=useItemProps(props),getBoxClassName=position=>`bd-box${disabled?\"-disabled\":\"\"} ${position} ${state===position?\"selected\":\"\"}`;return react_default.createElement(\"div\",{className:\"position-wrapper\"},react_default.createElement(\"div\",{className:`bd-container${disabled?\"-disabled\":\"\"}`},positions.map(position=>react_default.createElement(\"button\",{key:position,className:getBoxClassName(position),onClick:()=>setState(position),role:\"radio\",\"aria-checked\":state===position,\"aria-label\":`Select ${position} position`,disabled,tabIndex:disabled?-1:0}))),react_default.createElement(\"div\",{className:\"bd-position-info\"},state?react_default.createElement(react_default.Fragment,null,react_default.createElement(Text,null,\"Selected Position:\"),react_default.createElement(Text,null,state.replace(/-/g,\" \").toUpperCase())):react_default.createElement(Text,null,\"Click a box to select position\")))},position_default=Position;init_buffer_global();init_buffer_global();function CheckBox(props){let{state,setState:toggle,disabled}=useItemProps(props,(_,bool)=>!bool);return react_default.createElement(Flex,{className:clsx_default(\"bd-checkbox\",props.className,{\"bd-checkbox-disabled\":disabled,\"bd-checkbox-has-label\":props.label,\"bd-checkbox-reverse\":props.reverse}),align:Flex.Align.CENTER,grow:props.grow,shrink:props.shrink,direction:props.reverse?Flex.Direction.HORIZONTAL_REVERSE:Flex.Direction.HORIZONTAL,onClick:toggle},react_default.createElement(\"input\",{type:\"checkbox\",checked:state,id:props.id,disabled,\"aria-label\":props.ariaLabel,className:clsx_default(\"bd-checkbox-input\",props.inputClassName)}),react_default.createElement(\"div\",{className:clsx_default(\"bd-checkbox-box\",props.iconClassName)},react_default.createElement(Check,{size:\"18px\"})),props.label&&react_default.createElement(\"div\",{className:clsx_default(\"bd-checkbox-label\",props.labelClassName)},props.label))}var columnTypes=new Set([\"string\",\"array\",\"boolean\",\"switch\",\"dropdown\",\"multiselect\"]),cellContext={value:none,disabled:!1,fail:!0};function listColumns(columns){if(!columns||typeof columns!=\"object\")throw new Error(\"Table setting missing columns\");let list=Array.isArray(columns)?columns.map(column=>{if(!column?.id||!column.type)throw new Error(\"Table column missing id or type\");return column}):Object.entries(columns).map(([id,column])=>{if(!column?.type)throw new Error(`Table column ${id} missing type`);return{...column,id}});for(let column of list){if(!columnTypes.has(column.type))throw new Error(`Table column ${column.id} has unknown type ${column.type}`);if((column.type===\"dropdown\"||column.type===\"multiselect\")&&!Array.isArray(column.options))throw new Error(`Table column ${column.id} missing options`)}if(!list.length)throw new Error(\"Table setting missing columns\");return list}function asText(value){return typeof value==\"string\"?value:typeof value==\"number\"?String(value):\"\"}function asList(value){return Array.isArray(value)?value.map(item=>String(item)):typeof value==\"string\"&&value.trim()?value.split(\",\").map(part=>part.trim()).filter(Boolean):[]}function choiceValue(value){return typeof value==\"string\"||typeof value==\"number\"?value:\"\"}function choiceList(value){return Array.isArray(value)?value.filter(item=>typeof item==\"string\"||typeof item==\"number\"):[]}function createRow(columns){let row={};for(let column of columns){if(column.default!==void 0){row[column.id]=Array.isArray(column.default)?[...column.default]:column.default;continue}switch(column.type){case\"string\":row[column.id]=\"\";break;case\"boolean\":case\"switch\":row[column.id]=!1;break;case\"array\":case\"multiselect\":row[column.id]=[];break;case\"dropdown\":row[column.id]=column.options[0]?.value??\"\";break}}return row}function columnTrack(column){return column.width?column.width:column.type===\"string\"?\"160px\":column.type===\"array\"?\"220px\":\"max-content\"}function columnAlign(column){return column.align?column.align:column.type===\"boolean\"||column.type===\"switch\"?\"center\":\"start\"}function countLabel(count,itemName){let name=t(\"Table.item\",{count});return Array.isArray(itemName)?name=(count===1?itemName[0]:itemName[1])||name:typeof itemName==\"string\"&&itemName&&(name=itemName),t(\"Table.count\",{count,name})}function copyRow(row){let next={};for(let[id,value]of Object.entries(row))next[id]=Array.isArray(value)?[...value]:value;return next}function ArrayCell({column,value,disabled,onChange}){let list=asList(value),[draft,setDraft]=useState(\"\"),commit=raw=>{let parts=raw.split(/[\\s,]+/).map(part=>part.trim()).filter(Boolean);if(setDraft(\"\"),!parts.length)return;let add=parts.filter((item,index)=>!list.includes(item)&&parts.indexOf(item)===index);add.length&&onChange([...list,...add])};return react_default.createElement(\"div\",{className:clsx_default(\"bd-table-tags\",disabled&&\"is-disabled\")},list.map((item,index)=>{let valid=!column.validate||column.validate(item);return react_default.createElement(\"span\",{key:`${item}-${index}`,className:clsx_default(\"bd-table-tag\",!valid&&\"is-invalid\"),title:valid?void 0:column.invalidHint},react_default.createElement(\"span\",{className:\"bd-table-tag-label\"},item),react_default.createElement(\"button\",{type:\"button\",className:\"bd-table-tag-x\",\"aria-label\":t(\"Table.remove\",{name:item}),disabled,onClick:()=>onChange(list.filter((_,itemIndex)=>itemIndex!==index))},react_default.createElement(X,{size:\"10px\"})))}),react_default.createElement(\"input\",{className:\"bd-table-tag-input\",type:\"text\",\"aria-label\":column.label,disabled,spellCheck:!1,autoComplete:\"off\",placeholder:list.length?column.placeholderFilled||t(\"Table.add\"):column.placeholder||\"\",value:draft,onChange:event=>{let next=event.currentTarget.value;/[\\s,]/.test(next)?commit(next):setDraft(next)},onKeyDown:event=>{event.key===\"Enter\"?(event.preventDefault(),commit(event.currentTarget.value)):event.key===\"Backspace\"&&!event.currentTarget.value&&list.length&&onChange(list.slice(0,-1))},onBlur:event=>{event.currentTarget.value&&commit(event.currentTarget.value)}}))}function RowMenu({disabled,label,onDuplicate,onDelete}){let buttonRef=useRef(null),menuRef=useRef(null),over=useRef(!1),[remove,setRemove]=useState(!1);useAnchorPopover(buttonRef,menuRef),useEffect(()=>{let key=event=>{event.key===\"Shift\"&&setRemove(over.current&&event.type===\"keydown\"&&!buttonRef.current?.disabled)};return window.addEventListener(\"keydown\",key),window.addEventListener(\"keyup\",key),()=>{window.removeEventListener(\"keydown\",key),window.removeEventListener(\"keyup\",key)}},[]);let choose=action=>{action(),menuRef.current?.togglePopover(!1)};return react_default.createElement(react_default.Fragment,null,react_default.createElement(\"button\",{ref:buttonRef,type:\"button\",className:clsx_default(\"bd-table-more\",remove&&\"is-delete\"),\"aria-label\":remove?t(\"Table.delete\"):label,title:remove?t(\"Table.delete\"):t(\"Table.rowActions\"),disabled,onMouseEnter:event=>{over.current=!0,setRemove(event.shiftKey&&!disabled)},onMouseLeave:()=>{over.current=!1,setRemove(!1)},onClick:event=>{!event.shiftKey||disabled||(event.preventDefault(),event.stopPropagation(),menuRef.current?.togglePopover(!1),onDelete())}},remove?react_default.createElement(Trash2,{size:\"14px\"}):react_default.createElement(EllipsisVertical,{size:\"14px\"})),react_default.createElement(\"div\",{ref:menuRef,popover:\"auto\",className:\"bd-select-options\"},react_default.createElement(\"ul\",{role:\"menu\",className:\"bd-select-list\"},react_default.createElement(\"li\",{className:\"bd-select-option\",onClick:()=>choose(onDuplicate)},t(\"Table.duplicate\")),react_default.createElement(\"li\",{className:\"bd-select-option bd-select-option-danger\",onClick:()=>choose(onDelete)},t(\"Table.delete\")))))}function Cell({column,value,disabled,onChange}){switch(column.type){case\"string\":return react_default.createElement(Textbox,{value:asText(value),disabled,ariaLabel:column.label,placeholder:column.placeholder,onChange});case\"array\":return react_default.createElement(ArrayCell,{column,value,disabled,onChange});case\"boolean\":return react_default.createElement(CheckBox,{grow:0,shrink:0,value:value===!0,disabled,ariaLabel:column.label,onChange});case\"switch\":return react_default.createElement(Switch,{value:value===!0,disabled,ariaLabel:column.label,onChange:next=>onChange(next===!0)});case\"dropdown\":return react_default.createElement(Select,{options:column.options,value:choiceValue(value),disabled,ariaLabel:column.label,search:column.search,onChange});case\"multiselect\":return react_default.createElement(Select,{multiple:!0,options:column.options,value:choiceList(value),disabled,ariaLabel:column.label,search:column.search,onChange})}}function Table(props){let{state,setState,disabled}=useItemProps(props),rows=Array.isArray(state)?state:[],[rowKeys,setRowKeys]=useState(()=>rows.map(()=>crypto.randomUUID())),columns=listColumns(props.columns),wrapRef=useRef(null),dragging=useRef(!1),[drag,setDrag]=useState(null),[overflowing,setOverflowing]=useState(!1),tracks=[overflowing?\"42px\":\"22px\",...columns.map(columnTrack),\"34px\"].join(\" \");useLayoutEffect(()=>{let wrap=wrapRef.current;if(!wrap)return;let check=()=>{let next=wrap.scrollWidth-wrap.clientWidth>1;setOverflowing(current=>current===next?current:next)};check();let observer2=new ResizeObserver(check);return observer2.observe(wrap),wrap.firstElementChild&&observer2.observe(wrap.firstElementChild),()=>observer2.disconnect()},[tracks,rows.length]);let keys2=rows.map((_,index)=>rowKeys[index]??`row-${index}`),updateCell=(index,id,value)=>{setState(rows.map((row,rowIndex)=>rowIndex===index?{...row,[id]:value}:row))},removeRow=index=>{setRowKeys(keys2.filter((_,keyIndex)=>keyIndex!==index)),setState(rows.filter((_,rowIndex)=>rowIndex!==index))},duplicateRow=index=>{let next=rows.slice();next.splice(index+1,0,copyRow(rows[index]));let copy=keys2.slice();copy.splice(index+1,0,crypto.randomUUID()),setRowKeys(copy),setState(next)},addRow=()=>{setRowKeys([...keys2,crypto.randomUUID()]),setState([...rows,createRow(columns)])},reorder=(fromKey,toKey,pos)=>{if(fromKey===toKey)return;let order=keys2.slice(),from=order.indexOf(fromKey);if(from<0)return;let nextRows=rows.slice(),[row]=nextRows.splice(from,1);order.splice(from,1);let to=order.indexOf(toKey);to<0||(pos===\"after\"&&(to+=1),nextRows.splice(to,0,row),order.splice(to,0,fromKey),setRowKeys(order),setState(nextRows))},moveBy=(key,delta)=>{let index=keys2.indexOf(key),target=index+delta;index<0||target<0||target>=keys2.length||reorder(key,keys2[target],delta<0?\"before\":\"after\")};return react_default.createElement(SettingsContext,{value:cellContext},react_default.createElement(\"div\",{ref:wrapRef,className:clsx_default(\"bd-table-wrap\",disabled&&\"bd-table-disabled\")},react_default.createElement(\"div\",{className:\"bd-table\",role:\"table\",style:{gridTemplateColumns:tracks}},react_default.createElement(\"div\",{className:\"bd-table-grid bd-table-head\",role:\"row\"},react_default.createElement(\"div\",{role:\"columnheader\"},react_default.createElement(\"span\",{className:\"bd-table-sr\"},\"Order\")),columns.map(column=>react_default.createElement(\"div\",{key:column.id,role:\"columnheader\",className:\"bd-table-heading\",title:column.label},column.label)),react_default.createElement(\"div\",{role:\"columnheader\"},react_default.createElement(\"span\",{className:\"bd-table-sr\"},\"Actions\"))),rows.map((row,index)=>{let key=keys2[index],rowClass=clsx_default(\"bd-table-grid\",\"bd-table-row\",drag?.key===key&&\"is-dragging\",drag?.key&&drag.overKey===key&&drag.key!==key&&(drag.pos===\"before\"?\"drop-before\":\"drop-after\"));return react_default.createElement(\"div\",{key,role:\"row\",\"data-row\":\"\",className:rowClass,onDragStart:event=>{dragging.current=!0,event.dataTransfer.effectAllowed=\"move\",event.dataTransfer.setData(\"text/plain\",key),setDrag({key,overKey:null,pos:null})},onDragOver:event=>{if(!drag||disabled)return;event.preventDefault();let rect=event.currentTarget.getBoundingClientRect(),pos=event.clientY<rect.top+rect.height/2?\"before\":\"after\";(drag.overKey!==key||drag.pos!==pos)&&setDrag({key:drag.key,overKey:key,pos})},onDrop:event=>{event.preventDefault(),drag&&drag.pos&&reorder(drag.key,key,drag.pos),setDrag(null)},onDragEnd:event=>{dragging.current=!1,event.currentTarget.draggable=!1,setDrag(null)}},react_default.createElement(\"div\",{role:\"cell\",className:clsx_default(\"bd-table-cell\",overflowing&&\"bd-table-lead\")},react_default.createElement(\"button\",{type:\"button\",className:\"bd-table-handle\",title:t(\"Table.reorder\",{index:index+1}),\"aria-label\":t(\"Table.reorder\",{index:index+1}),disabled,onMouseDown:event=>{let rowNode=event.currentTarget.closest(\"[data-row]\");rowNode&&(rowNode.draggable=!0)},onMouseUp:event=>{if(dragging.current)return;let rowNode=event.currentTarget.closest(\"[data-row]\");rowNode&&(rowNode.draggable=!1)},onKeyDown:event=>{event.key===\"ArrowUp\"?(event.preventDefault(),moveBy(key,-1)):event.key===\"ArrowDown\"&&(event.preventDefault(),moveBy(key,1))}},react_default.createElement(GripVertical,{size:\"12px\"})),overflowing&&react_default.createElement(RowMenu,{disabled,label:t(\"Table.actionsFor\",{index:index+1}),onDuplicate:()=>duplicateRow(index),onDelete:()=>removeRow(index)})),columns.map(column=>{let locked=!!disabled||!!(column.enableWith&&row[column.enableWith]!==!0);return react_default.createElement(\"div\",{key:column.id,role:\"cell\",className:clsx_default(\"bd-table-cell\",columnAlign(column)===\"center\"&&\"is-center\",locked&&\"is-locked\")},react_default.createElement(Cell,{column,value:row[column.id],disabled:locked,onChange:value=>updateCell(index,column.id,value)}))}),react_default.createElement(\"div\",{role:\"cell\",className:\"bd-table-cell is-center\"},react_default.createElement(RowMenu,{disabled,label:t(\"Table.actionsFor\",{index:index+1}),onDuplicate:()=>duplicateRow(index),onDelete:()=>removeRow(index)})))}),rows.length===0&&react_default.createElement(\"div\",{className:\"bd-table-empty\"},react_default.createElement(\"strong\",null,t(\"Table.emptyTitle\")),react_default.createElement(\"span\",null,t(\"Table.emptyBody\"))),react_default.createElement(\"div\",{className:\"bd-table-footer\"},react_default.createElement(\"button\",{type:\"button\",className:\"bd-table-add\",disabled,onClick:addRow},react_default.createElement(Plus,{size:\"12px\"}),props.addLabel||t(\"Table.add\")),react_default.createElement(\"span\",{className:\"bd-table-count\"},countLabel(rows.length,props.itemName))))))}function SettingsProvider({collection,category,id,children}){let getSettingState=useCallback(()=>{let setting=settings_default2.getSetting(collection,category,id);return{value:settings_default2.get(collection,category,id),disabled:setting?.disabled??!1}},[collection,category,id]),settingState=useStateFromStores(settings_default2,getSettingState),context=react_default.useMemo(()=>settingState,[settingState]);return react_default.createElement(SettingsContext,{value:context},children)}function Group(props){let{onChange,id,name=\"\",shown,onDrawerToggle,showDivider=!1,collapsible,settings,children=null,collection}=props,change=useCallback((settingId,value)=>{id?onChange?.(id,settingId,value):onChange?.(settingId,value)},[id,onChange]);return react_default.createElement(Drawer,{collapsible,name,shown,onDrawerToggle,showDivider},settings?.length>0&&settings.filter(s=>!s.hidden).map(setting=>{let settingItem=buildSetting({...setting,onChange:value=>{setting?.onChange?.(value),change(setting.id,value)}});return collection?react_default.createElement(SettingsProvider,{collection,category:id,id:setting.id},settingItem):settingItem}),children)}function buildSetting(setting){let $setting=setting,children=null;return $setting.type===\"dropdown\"&&(children=react_default.createElement(Select,{...$setting})),$setting.type===\"number\"&&(children=react_default.createElement(Number2,{...$setting})),$setting.type===\"switch\"&&(children=react_default.createElement(Switch,{...$setting})),$setting.type===\"text\"&&(children=react_default.createElement(Textbox,{...$setting})),$setting.type===\"file\"&&(children=react_default.createElement(Filepicker,{...$setting})),$setting.type===\"slider\"&&(children=react_default.createElement(Slider,{...$setting})),$setting.type===\"radio\"&&(children=react_default.createElement(Radio,{...$setting})),$setting.type===\"keybind\"&&(children=react_default.createElement(Keybind,{...$setting})),$setting.type===\"color\"&&(children=react_default.createElement(ColorPicker,{...$setting})),$setting.type===\"button\"&&(children=react_default.createElement(Button,{...$setting})),$setting.type===\"position\"&&(children=react_default.createElement(position_default,{...$setting})),$setting.type===\"table\"&&(children=react_default.createElement(Table,{...$setting})),$setting.type===\"custom\"&&(children=$setting.children),children?react_default.createElement(SettingItem,{id:$setting.id,inline:$setting.hasOwnProperty(\"inline\")?$setting.inline:$setting.type!==\"radio\"&&$setting.type!==\"table\",key:$setting.id,name:$setting.name,note:$setting.note},children):null}init_buffer_global();init_buffer_global();var notificationMetaData=new WeakMap,Notifications=class extends Store{notificationsArray=[];show(notification){let notificationData=typeof notification.id==\"string\"?this.notificationsArray.find(notif=>notif.id===notification.id):void 0;notificationData||(notificationData=notification,this.notificationsArray=[...this.notificationsArray,notification],this.emitChange());let unique=notificationMetaData.getOrInsertComputed(notificationData,()=>Symbol());return{id:notificationData.id,isVisible:()=>this.notifications.findIndex(notif=>notificationMetaData.get(notif)===unique)!==-1,close:()=>{let index=this.notifications.findIndex(notif=>notificationMetaData.get(notif)===unique);index!==-1&&(this.notificationsArray=this.notificationsArray.toSpliced(index,1))}}}hide(notification){let notificationData;if(typeof notification==\"string\"?notificationData=this.notificationsArray.find(notif=>notif.id===notification):notificationData=notification,!notificationData)return;let unique=notificationMetaData.get(notificationData),index=this.notifications.findIndex(notif=>notificationMetaData.get(notif)===unique);index!==-1&&(this.notificationsArray=this.notificationsArray.toSpliced(index,1),this.emitChange())}get notifications(){return this.notificationsArray}},notifications_default=new Notifications;var spring=discordmodules_default.ReactSpring,Icon2=({type})=>{switch(type){case\"warning\":return react_default.createElement(TriangleAlert,{color:\"var(--status-warning)\",size:\"18px\"});case\"error\":return react_default.createElement(CircleAlert,{color:\"var(--status-danger)\",size:\"18px\"});case\"info\":return react_default.createElement(Info,{color:\"#3B82F6\",size:\"18px\"});case\"success\":return react_default.createElement(CircleCheck,{color:\"var(--status-positive)\",size:\"18px\"});default:return null}},PersistentNotificationContainer=()=>{let notifications=useStateFromStores(notifications_default,()=>notifications_default.notifications.concat(),[],!0),position=useStateFromStores(settings_default2,()=>settings_default2.get(\"settings\",\"general\",\"notificationPosition\"));return react_default.createElement(\"div\",{id:\"bd-notifications-root\",className:`bd-notification-${position}`},notifications.map(notification=>react_default.createElement(NotificationItem,{key:notification.id,notification})))},NotificationItem=({notification})=>{let{title=\"\",content=\"\",type=\"info\",duration=5e3,actions=[]}=notification,[isPaused,setIsPaused]=react_default.useState(!1),isCustom=!!notification.render,progressProps=spring.useSpring({width:\"0%\",from:{width:\"100%\"},config:{duration},pause:isPaused||isCustom,onChange:({width})=>{width===\"0%\"&&handleClose()}}),handleClose=()=>{notifications_default.hide(notification),notification.onClose?.()};return react_default.createElement(spring.animated.div,{onMouseEnter:()=>setIsPaused(!0),onMouseLeave:()=>setIsPaused(!1),className:`bd-notification bd-notification-${type}`},notification.render?react_default.createElement(ErrorBoundary,null,react_default.createElement(notification.render,{notification})):react_default.createElement(react_default.Fragment,null,react_default.createElement(\"div\",{className:\"bd-notification-content\"},react_default.createElement(\"div\",{className:\"bd-notification-header\"},react_default.createElement(\"div\",{className:\"bd-notification-icon\"},react_default.createElement(\"div\",{className:\"bd-notification-icon\"},notification.icon?react_default.createElement(ErrorBoundary,null,react_default.createElement(notification.icon,null)):react_default.createElement(Icon2,{type}))),title&&react_default.createElement(\"div\",{className:\"bd-notification-title\"},title)),content&&react_default.createElement(\"div\",{className:\"bd-notification-body\"},react_default.createElement(\"div\",{className:\"bd-notification-content-text\"},content&&react_default.createElement(\"div\",{className:\"bd-notification-body\"},react_default.createElement(\"div\",{className:\"bd-notification-content-text\"},react_default.createElement(ErrorBoundary,null,Children.map(content,child=>typeof child==\"string\"?SimpleMarkdownExt.parseToReact(child):child))))))),actions.length>0&&react_default.createElement(\"div\",{className:\"bd-notification-footer\"},actions.map((action,index)=>{let color=ButtonColors[action?.color?.toUpperCase()]?`bd-button-color-${action?.color}`:Button.Colors.PRIMARY,look=ButtonLooks[action?.look?.toUpperCase()]?`bd-button-${action?.look}`:Button.Looks.FILLED;return react_default.createElement(Button,{...action,key:index,grow:!1,color,look,onClick:e=>{e.stopPropagation(),action.onClick?.(e),!action.dontClose&&!(action.dontCloseOnActionIfHoldingShiftKey&&e.shiftKey)&&handleClose()},className:\"bd-notification-action\"},action?.label)})),react_default.createElement(Text,{onClick:e=>{e.stopPropagation(),handleClose()},className:\"bd-notification-close\"},\"✕\"),react_default.createElement(spring.animated.div,{className:\"bd-notification-progress\",style:{...isCustom?null:progressProps,backgroundColor:{success:\"var(--status-positive)\",error:\"var(--status-danger)\",warning:\"var(--status-warning)\",info:\"var(--bd-brand)\"}[type]}})))};function initNotificationUI(){let containerId=\"bd-notifications-container\",container=document.getElementById(containerId);container||(container=document.createElement(\"div\"),container.id=containerId,DOMManager.bdBody.appendChild(container)),reactdom_default.createRoot(container).render(react_default.createElement(PersistentNotificationContainer,null))}init_buffer_global();init_buffer_global();init_buffer_global();var{useState:useState6,useCallback:useCallback8,useEffect:useEffect6,useRef:useRef5}=react_default;function confirmClose(confirmationText){return new Promise(resolve2=>{Modals.showConfirmationModal(t(\"Modals.confirmAction\"),confirmationText,{danger:!0,confirmText:t(\"Modals.close\"),onConfirm:()=>{resolve2(!0)},onCancel:()=>{resolve2(!1)}})})}var Screen=class{static get width(){return Math.max(document.documentElement.clientWidth,window.innerWidth||0)}static get height(){return Math.max(document.documentElement.clientHeight,window.innerHeight||0)}};function FloatingWindow({id,title,resizable,children,className,center,top:initialTop=0,left:initialLeft=0,width:initialWidth=410,height:initialHeight=470,minX=0,minY=0,maxX=-1,maxY=-1,onResize,onClose,confirmClose:doConfirmClose,confirmationText}){let[modalOpen,setOpen]=useState6(!1),max=useRef5({x:maxX,y:maxY});max.current.x=maxX,max.current.y=maxY;let positioning=useRef5({offset:{x:0,y:0},size:{width:0,height:0},max:{get x(){return max.current.x===-1?Screen.width:max.current.x},get y(){return max.current.y===-1?Screen.height:max.current.y}},min:{x:minX,y:minY},position:{x:0,y:0},isDragging:!1});positioning.current.min.x=minX,positioning.current.min.y=minY;let titlebar=useRef5(null),window2=useRef5(null),onResizeStart=useCallback8(()=>{positioning.current.size.width=window2.current.offsetWidth,positioning.current.size.height=window2.current.offsetHeight},[window2]),onDrag=useCallback8(e=>{if(!positioning.current.isDragging)return;let newTop=e.clientY-positioning.current.offset.y;newTop<=positioning.current.min.y&&(newTop=positioning.current.min.y),newTop+positioning.current.size.height>=positioning.current.max.y&&(newTop=positioning.current.max.y-positioning.current.size.height);let newLeft=e.clientX-positioning.current.offset.x;newLeft<=positioning.current.min.x&&(newLeft=positioning.current.min.x),newLeft+positioning.current.size.width>=positioning.current.max.x&&(newLeft=positioning.current.max.x-positioning.current.size.width),positioning.current.position.x=newLeft,positioning.current.position.y=newTop,window2.current.style.left=`${newLeft}px`,window2.current.style.top=`${newTop}px`},[]),onDragStart=useCallback8(e=>{let div=window2.current;positioning.current.offset.x=e.clientX-div.offsetLeft,positioning.current.offset.y=e.clientY-div.offsetTop,positioning.current.isDragging=!0},[window2]),onDragStop=useCallback8(()=>{positioning.current.isDragging=!1;let width=window2.current.offsetWidth,height=window2.current.offsetHeight;if(width!=positioning.current.size.width||height!=positioning.current.size.height){onResize&&onResize();let left=parseInt(window2.current.style.left),top=parseInt(window2.current.style.top);left+width>=positioning.current.max.x&&(window2.current.style.width=positioning.current.max.x-left+\"px\"),top+height>=positioning.current.max.y&&(window2.current.style.height=positioning.current.max.y-top+\"px\")}positioning.current.size.width=width,positioning.current.size.height=height,window2.current.style.left=`${positioning.current.position.x}px`,window2.current.style.top=`${positioning.current.position.y}px`},[window2,onResize]);useEffect6(()=>{let winRef=window2.current,titleRef=titlebar.current;return winRef.addEventListener(\"mousedown\",onResizeStart,!1),titleRef.addEventListener(\"mousedown\",onDragStart,!1),document.addEventListener(\"mouseup\",onDragStop,!1),document.addEventListener(\"mousemove\",onDrag,!0),()=>{document.removeEventListener(\"mouseup\",onDragStop,!1),document.removeEventListener(\"mousemove\",onDrag,!0),winRef.removeEventListener(\"mousedown\",onResizeStart,!1),titleRef.removeEventListener(\"mousedown\",onDragStart,!1)}},[titlebar,window2,onDragStart,onDragStop,onDrag,onResizeStart]);let maximize=useCallback8(()=>{window2.current.style.width=\"100%\",window2.current.style.height=\"100%\",onResize&&onResize();let width=window2.current.offsetWidth,height=window2.current.offsetHeight,left=parseInt(window2.current.style.left),top=parseInt(window2.current.style.top),right=left+width;top+height>positioning.current.max.y&&(window2.current.style.top=positioning.current.max.y-height+\"px\"),right>positioning.current.max.x&&(window2.current.style.left=positioning.current.max.x-width+\"px\");let newLeft=parseInt(window2.current.style.left),newTop=parseInt(window2.current.style.top);if(newTop<positioning.current.min.y){let difference=positioning.current.min.y-newTop;window2.current.style.top=positioning.current.min.y+\"px\",window2.current.style.height=height-difference+\"px\"}if(newLeft<positioning.current.min.x){let difference=positioning.current.min.x-newLeft;window2.current.style.left=positioning.current.min.x+\"px\",window2.current.style.width=width-difference+\"px\"}},[window2,onResize]),close=useCallback8(async()=>{let shouldClose=!0;(typeof doConfirmClose==\"function\"?doConfirmClose():doConfirmClose)&&(setOpen(!0),shouldClose=await confirmClose(confirmationText),setOpen(!1)),onClose&&shouldClose&&onClose()},[confirmationText,onClose,doConfirmClose]),finalClassname=`floating-window${className?` ${className}`:\"\"}${resizable?\" resizable\":\"\"}${modalOpen?\" modal-open\":\"\"}`;return useLayoutEffect(()=>{window2.current.style.height=`${initialHeight}px`,window2.current.style.width=`${initialWidth}px`,positioning.current.position.x=center?Screen.width/2-initialWidth/2:initialLeft,positioning.current.position.y=center?Screen.height/2-initialHeight/2:initialTop,window2.current.style.left=`${positioning.current.position.x}px`,window2.current.style.top=`${positioning.current.position.y}px`},[center,initialHeight,initialLeft,initialTop,initialWidth]),react_default.createElement(\"div\",{id,className:finalClassname,ref:window2},react_default.createElement(\"div\",{className:\"floating-window-titlebar\",ref:titlebar},react_default.createElement(\"span\",{className:\"title\"},title),react_default.createElement(\"div\",{className:\"floating-window-buttons\"},resizable&&react_default.createElement(\"div\",{className:\"button maximize-button\",onClick:maximize},react_default.createElement(Maximize,{size:\"16px\"})),react_default.createElement(\"div\",{className:\"button close-button\",onClick:close},react_default.createElement(X,{size:\"16px\"})))),react_default.createElement(\"div\",{className:\"floating-window-content\"},children))}function FloatingWindowContainer(){return useStateFromStores(floatingwindows_default,()=>floatingwindows_default.windows,[],!0).map(window2=>react_default.createElement(FloatingWindow,{...window2,onClose:()=>floatingwindows_default.close(window2.id),key:window2.id},window2.children))}var FloatingWindows=class extends Store{hasInitialized=!1;initialize(){if(this.hasInitialized)return;this.hasInitialized=!0;let div=document.createElement(\"div\");div.id=\"floating-windows-layer\",DOMManager.bdBody.append(div),reactdom_default.createRoot(div).render(react_default.createElement(FloatingWindowContainer,null))}windows=[];open(window2){this.initialize(),this.windows.findIndex(win=>win.id===window2.id)===-1&&(this.windows=[...this.windows,window2]),this.emitChange()}close(id){this.windows=this.windows.filter(window2=>window2.id===id?(typeof window2.onClose==\"function\"&&window2.onClose(),!1):!0),this.emitChange()}isOpened(id){return this.windows.findIndex(window2=>window2.id===id)!==-1}},floatingwindows_default=new FloatingWindows;function SettingsBuilderUI({settings,onChange,onDrawerToggle,getDrawerState}){let[switchStates,setSwitchStates]=useState(()=>{let state={};for(let index=0;index<settings.length;index++){let setting=settings[index];if(setting.type===\"switch\"&&(state[setting.id]=setting.value),setting.type===\"category\"){let parent=state[setting.id]={};for(let i=0;i<setting.settings.length;i++){let element=setting.settings[i];element.type===\"switch\"&&(parent[element.id]=element.value)}}}return state});return react_default.createElement(ErrorBoundary,{id:\"buildSettingsPanel\",name:\"BdApi.UI\"},settings.map(setting=>{if(!setting.id||!setting.type)throw new Error(\"Setting item missing id or type\");if(setting.type===\"category\"){let shownByDefault=Object.hasOwn(setting,\"shown\")?setting.shown:!0;return react_default.createElement(Group,{...setting,settings:setting.settings.map(({value:value2,...x2})=>{let subgroup=switchStates[setting.id],disabled2=!1;return typeof x2.disabled==\"boolean\"&&(disabled2=x2.disabled),x2.enableWith&&(disabled2=subgroup[x2.enableWith]),x2.disableWith&&(disabled2=!subgroup[x2.disableWith]),{...x2,defaultValue:value2,onChange(newValue){x2.type===\"switch\"&&setSwitchStates(v=>({...v,[setting.id]:{...v[setting.id],[x2.id]:newValue}})),x2.onChange?.(newValue),onChange?.(setting.id,x2.id,newValue)},disabled:disabled2}}),onChange,onDrawerToggle:state=>onDrawerToggle?.(setting.id,state),shown:getDrawerState?.(setting.id,shownByDefault)??shownByDefault})}let disabled=!1;typeof setting.disabled==\"boolean\"&&(disabled=setting.disabled),setting.enableWith&&(disabled=!switchStates[setting.enableWith]),setting.disableWith&&(disabled=!!switchStates[setting.disableWith]);let{value,...x}=setting;return buildSetting({...x,disabled,defaultValue:value,onChange:newValue=>{setting.type===\"switch\"&&setSwitchStates(v=>({...v,[setting.id]:newValue})),setting?.onChange?.(newValue),onChange?.(null,setting.id,newValue)}})}))}var UI=class{constructor(){}alert(title,content){Modals.alert(title,content)}showNotification(options){if(!settings_default2.get(\"settings\",\"general\",\"notificationEnabled\"))return;let finalNotification={...{title:\"\",content:\"\",type:\"info\",duration:5e3,actions:[]},...options};return notifications_default.show(finalNotification)}createTooltip(node,content,options={}){return Tooltip.create(node,content,options)}showConfirmationModal(title,content,options={}){return Modals.showConfirmationModal(title,content,options)}showChangelogModal(options){return Modals.showChangelogModal(options)}showInviteModal(inviteCode){return Modals.showGuildJoinModal(inviteCode)}showToast(content,options={}){toasts_default.show(content,options)}showNotice(content,options={}){return Notices.show(content,options)}async openDialog(options){let data2=await ipc_default.openDialog(options);if(data2.error)throw new Error(data2.error);return data2}buildSettingItem(setting){let{value,...x}=setting;return buildSetting({...x,defaultValue:value})}buildSettingsPanel({settings,onChange,onDrawerToggle,getDrawerState}){if(!settings?.length)throw new Error(\"No settings provided!\");return react_default.createElement(SettingsBuilderUI,{settings,onChange,onDrawerToggle,getDrawerState})}openFloatingWindow(window2){if(typeof window2.id!=\"string\")throw new Error(\"Floating window requires id\");return floatingwindows_default.open(window2),{close(){floatingwindows_default.close(window2.id)},isOpened(){return floatingwindows_default.isOpened(window2.id)}}}};Object.freeze(UI);Object.freeze(UI.prototype);var ui_default=UI;init_buffer_global();init_buffer_global();var regex=/^(0|[1-9]\\d*)\\.(0|[1-9]\\d*)\\.(0|[1-9]\\d*)(?:-((?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\\.(?:0|[1-9]\\d*|\\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\\+([0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*))?$/,numeric=/^[0-9]+$/;function compare(a,b){let anum=numeric.test(a.toString()),bnum=numeric.test(b.toString());return anum&&bnum&&(a=+a,b=+b),a===b?0:anum&&!bnum?-1:bnum&&!anum?1:a<b?-1:1}function tokenize(pre){return pre.split(\".\").map(id=>{if(!numeric.test(id))return id;let num=+id;return num>=0&&num<Number.MAX_SAFE_INTEGER?num:id})}function compareTokens(a,b){let atokens=tokenize(a),btokens=tokenize(b);for(let index=0;;index++){let x=atokens[index],y=btokens[index];if(x===void 0&&y===void 0)return 0;if(y===void 0)return 1;if(x===void 0)return-1;if(x===y)continue;return compare(x,y)}}function preCompare(a,b){return a.length&&!b.length?-1:!a.length&&b.length?1:!a.length&&!b.length?0:compareTokens(a,b)}function comparator(currentVersion,remoteVersion){let current=regex.exec(currentVersion),remote=regex.exec(remoteVersion);if(!current||!remote)return 0;let versionCompare=compare(remote[1],current[1])||compare(remote[2],current[2])||compare(remote[3],current[3]),prereleaseCompare=preCompare(remote[4]??\"\",current[4]??\"\");return versionCompare||prereleaseCompare}var Utils=class{constructor(){}findInTree=findInTree;forceLoad=forceLoad;loadEntry=loadEntry;extend=extend;debounce=debounce;escapeHTML(html){let textNode=document.createTextNode(\"\"),spanElement=document.createElement(\"span\");return spanElement.append(textNode),textNode.nodeValue=html,spanElement.innerHTML}className=clsx_default;getNestedValue(object,path2){return getNestedProp(object,path2)}semverCompare=comparator;mapObject=mapObject;Store=Store;cache=Object.freeze(Object.assign(factory=>cache(factory),{proxy:(factory,typeofIsObject,CALL_LIMIT)=>cache.proxy(factory,typeofIsObject,CALL_LIMIT)}))};Object.freeze(Utils);Object.freeze(Utils.prototype);var utils_default=Utils;init_buffer_global();var getOptions=(args,defaultOptions={})=>(args.length>1&&typeof args[args.length-1]==\"object\"&&!Array.isArray(args[args.length-1])&&args[args.length-1]!==null&&Object.assign(defaultOptions,args.pop()),[args,defaultOptions]);function getModuleWithFirst(filter,options={}){return options.first===!1?getAllModules(filter,options):getModule(filter,options)}var Webpack=class{constructor(){}modules=modules;Stores=Stores;Filters={byKeys(...keys2){return filter_exports.byKeys(keys2)},byPrototypeKeys(...props){return filter_exports.byPrototypeKeys(props)},byRegex(regex2){return filter_exports.byRegex(regex2)},bySource(...searches){return filter_exports.bySource(...searches)},byStrings(...strings){return filter_exports.byStrings(...strings)},byDisplayName(name){return filter_exports.byDisplayName(name)},byStoreName(name){return filter_exports.byStoreName(name)},byDestructure(...properties){return filter_exports.byDestructure(...properties)},combine(...filters){return filter_exports.combine(...filters)},not(filter){return filter_exports.not(filter)},byComponentType(filter){return exports=>{let component=getType(exports);return typeof component==\"function\"&&filter(component)}}};getWithKey(filter,options={}){return\"first\"in options?Logger.error(\"BdApi.Webpack~getWithKey\",\"Unsupported option first.\"):\"defaultExport\"in options&&typeof options.defaultExport!=\"boolean\"?Logger.error(\"BdApi.Webpack~getWithKey\",\"Invalid type for options.defaultExport\",options.defaultExport,\"Expected: boolean\"):\"searchExports\"in options&&typeof options.searchExports!=\"boolean\"?Logger.error(\"BdApi.Webpack~getWithKey\",\"Invalid type for options.searchExports\",options.searchExports,\"Expected: boolean\"):\"raw\"in options&&typeof options.raw!=\"boolean\"?Logger.error(\"BdApi.Webpack~getWithKey\",\"Invalid type for options.raw\",options.raw,\"Expected: boolean\"):getWithKey(filter,options)}getModule(filter,options={}){return\"first\"in options&&typeof options.first!=\"boolean\"?Logger.error(\"BdApi.Webpack~get\",\"Invalid type for options.first\",options.first,\"Expected: boolean\"):\"defaultExport\"in options&&typeof options.defaultExport!=\"boolean\"?Logger.error(\"BdApi.Webpack~getModule\",\"Invalid type for options.defaultExport\",options.defaultExport,\"Expected: boolean\"):\"searchExports\"in options&&typeof options.searchExports!=\"boolean\"?Logger.error(\"BdApi.Webpack~getModule\",\"Invalid type for options.searchExports\",options.searchExports,\"Expected: boolean\"):\"raw\"in options&&typeof options.raw!=\"boolean\"?Logger.error(\"BdApi.Webpack~getModule\",\"Invalid type for options.raw\",options.raw,\"Expected: boolean\"):\"fatal\"in options&&typeof options.fatal!=\"boolean\"?Logger.error(\"BdApi.Webpack~getModule\",\"Invalid type for options.fatal\",options.fatal,\"Expected: boolean\"):getModuleWithFirst(filter,options)}getModules(filter,options={}){return\"defaultExport\"in options&&typeof options.defaultExport!=\"boolean\"?Logger.error(\"BdApi.Webpack~getModules\",\"Invalid type for options.defaultExport\",options.defaultExport,\"Expected: boolean\"):\"searchExports\"in options&&typeof options.searchExports!=\"boolean\"?Logger.error(\"BdApi.Webpack~getModules\",\"Invalid type for options.searchExports\",options.searchExports,\"Expected: boolean\"):\"raw\"in options&&typeof options.raw!=\"boolean\"?Logger.error(\"BdApi.Webpack~getModules\",\"Invalid type for options.raw\",options.raw,\"Expected: boolean\"):getAllModules(filter,options)}getBulk(...queries){return getBulk(...queries)}getBulkKeyed(queries){return getBulkKeyed(queries)}waitForModule(filter,options={}){return\"defaultExport\"in options&&typeof options.defaultExport!=\"boolean\"?Logger.error(\"BdApi.Webpack~waitForModule\",\"Invalid type for options.defaultExport\",options.defaultExport,\"Expected: boolean\"):\"signal\"in options&&!(options.signal instanceof AbortSignal)?Logger.error(\"BdApi.Webpack~waitForModule\",\"Invalid type for options.signal\",options.signal,\"AbortSignal expected.\"):\"searchExports\"in options&&typeof options.searchExports!=\"boolean\"?Logger.error(\"BdApi.Webpack~waitForModule\",\"Invalid type for options.searchExports\",options.searchExports,\"Expected: boolean\"):\"raw\"in options&&typeof options.raw!=\"boolean\"?Logger.error(\"BdApi.Webpack~waitForModule\",\"Invalid type for options.raw\",options.raw,\"Expected: boolean\"):\"fatal\"in options&&typeof options.fatal!=\"boolean\"?Logger.error(\"BdApi.Webpack~waitForModule\",\"Invalid type for options.fatal\",options.fatal,\"Expected: boolean\"):getLazy(filter,options)}getByRegex(regex2,options={}){return getModuleWithFirst(filter_exports.byRegex(regex2),options)}getAllByRegex(regex2,options={}){return getModuleWithFirst(filter_exports.byRegex(regex2),Object.assign({},options,{first:!1}))}getMangled(filter,mangled,options={}){let{defaultExport=!1,searchExports=!1,raw=!1,fatal=!1}=options;return typeof defaultExport!=\"boolean\"?Logger.error(\"BdApi.Webpack~getMangled\",\"Invalid type for options.defaultExport\",defaultExport,\"Expected: boolean\"):typeof searchExports!=\"boolean\"?Logger.error(\"BdApi.Webpack~getMangled\",\"Invalid type for options.searchExports\",searchExports,\"Expected: boolean\"):typeof raw!=\"boolean\"?Logger.error(\"BdApi.Webpack~getMangled\",\"Invalid type for options.raw\",raw,\"Expected: boolean\"):typeof fatal!=\"boolean\"?Logger.error(\"BdApi.Webpack~getMangled\",\"Invalid type for options.fatal\",fatal,\"Expected: boolean\"):getMangled(filter,mangled,options)}getByPrototypeKeys(...prototypes){let[keys2,options]=getOptions(prototypes);return getModuleWithFirst(filter_exports.byPrototypeKeys(keys2),options)}getAllByPrototypeKeys(...prototypes){let[keys2,options]=getOptions(prototypes);return getModuleWithFirst(filter_exports.byPrototypeKeys(keys2),Object.assign({},options,{first:!1}))}getByKeys(...props){let[keys2,options]=getOptions(props);return getModuleWithFirst(filter_exports.byKeys(keys2),options)}getAllByKeys(...props){let[keys2,options]=getOptions(props);return getModuleWithFirst(filter_exports.byKeys(keys2),Object.assign({},options,{first:!1}))}getByStrings(...strings){let[keys2,options]=getOptions(strings);return getModuleWithFirst(filter_exports.byStrings(...keys2),options)}getAllByStrings(...strings){let[keys2,options]=getOptions(strings);return getModuleWithFirst(filter_exports.byStrings(...keys2),Object.assign({},options,{first:!1}))}getBySource(...searches){let[keys2,options]=getOptions(searches);return getModuleWithFirst(filter_exports.bySource(...keys2),options)}getAllBySource(...searches){let[keys2,options]=getOptions(searches);return getModuleWithFirst(filter_exports.bySource(...keys2),Object.assign({},options,{first:!1}))}getStore(name){return getStore(name)}getById(id,options={}){return\"raw\"in options&&typeof options.raw!=\"boolean\"?Logger.error(\"BdApi.Webpack~getById\",\"Invalid type for options.raw\",options.raw,\"Expected: boolean\"):\"fatal\"in options&&typeof options.fatal!=\"boolean\"?Logger.error(\"BdApi.Webpack~getById\",\"Invalid type for options.fatal\",options.fatal,\"Expected: boolean\"):getById(id,options)}getProxy(filter,options={}){return\"defaultExport\"in options&&typeof options.defaultExport!=\"boolean\"?Logger.error(\"BdApi.Webpack~getProxy\",\"Invalid type for options.defaultExport\",options.defaultExport,\"Expected: boolean\"):\"searchExports\"in options&&typeof options.searchExports!=\"boolean\"?Logger.error(\"BdApi.Webpack~getProxy\",\"Invalid type for options.searchExports\",options.searchExports,\"Expected: boolean\"):\"raw\"in options&&typeof options.raw!=\"boolean\"?Logger.error(\"BdApi.Webpack~getProxy\",\"Invalid type for options.raw\",options.raw,\"Expected: boolean\"):\"fatal\"in options&&typeof options.fatal!=\"boolean\"?Logger.error(\"BdApi.Webpack~getProxy\",\"Invalid type for options.fatal\",options.fatal,\"Expected: boolean\"):getProxy(filter,options)}getMangledProxy(filter,mangled,options={}){let{defaultExport=!1,searchExports=!1,raw=!1,fatal=!1}=options;return typeof defaultExport!=\"boolean\"?Logger.error(\"BdApi.Webpack~getMangledProxy\",\"Invalid type for options.defaultExport\",defaultExport,\"Expected: boolean\"):typeof searchExports!=\"boolean\"?Logger.error(\"BdApi.Webpack~getMangledProxy\",\"Invalid type for options.searchExports\",searchExports,\"Expected: boolean\"):typeof raw!=\"boolean\"?Logger.error(\"BdApi.Webpack~getMangledProxy\",\"Invalid type for options.raw\",raw,\"Expected: boolean\"):typeof fatal!=\"boolean\"?Logger.error(\"BdApi.Webpack~getMangledProxy\",\"Invalid type for options.fatal\",fatal,\"Expected: boolean\"):getMangledProxy(filter,mangled,options)}};Object.freeze(Webpack);Object.freeze(Webpack.prototype);var webpack_default=Webpack;init_buffer_global();var startupComplete=!1,ModulesBundle=getByKeys([\"MenuItem\",\"Menu\"],{cacheId:\"core-contextmenu-ModulesBundle\"}),MenuComponents={Separator:ModulesBundle?.MenuSeparator,CheckboxItem:ModulesBundle?.MenuCheckboxItem,RadioItem:ModulesBundle?.MenuRadioItem,ControlItem:ModulesBundle?.MenuControlItem,Group:ModulesBundle?.MenuGroup,Item:ModulesBundle?.MenuItem,Menu:ModulesBundle?.Menu};startupComplete=Object.values(MenuComponents).every(v=>v);if(!startupComplete){let REGEX=/(([$_\\p{ID_Start}][$\\u200c\\u200d\\p{ID_Continue}]*):function\\((.{1,3})?\\)\\{return null\\},?){5}|(function .{1,3}\\(.{1,3}\\)\\{return null\\}){5}/u,EXTRACT_REGEX=/\\.type===.{1,3}\\.(.{1,3})\\)return .{1,3}\\.push\\((?:null!=.{1,3}\\.props\\..+?)?{type:\"(.+?)\",/g,EXTRACT_GROUP_REGEX=/\\.type===.{1,3}\\.(.{1,3})\\){.+{type:\"groupstart\"/,EXTRACT_GROUP_ITEM_REGEX=/\\.type===.{1,3}\\.(.{1,3})\\){.+{type:\"(groupstart|customitem)\".+\\.type===.{1,3}\\.(.{1,3})\\){.+?{type:\"(groupstart|customitem)\"/,menuItemsId,menuParser=\"\";for(let key in webpackRequire.m)if(Object.prototype.hasOwnProperty.call(webpackRequire.m,key)&&REGEX.test(webpackRequire.m[key].toString())){menuItemsId=key;break}for(let key in webpackRequire.m)if(Object.prototype.hasOwnProperty.call(webpackRequire.m,key)){let string=webpackRequire.m[key].toString();if(string.includes(menuItemsId)&&string.includes(\"Menu API only allows Items and groups of Items as children\")){menuParser=string;break}}let contextMenuComponents=menuItemsId?webpackRequire(menuItemsId):{};for(let[,key,type]of menuParser.matchAll(EXTRACT_REGEX))switch(type){case\"separator\":MenuComponents.Separator??=contextMenuComponents[key];break;case\"radio\":MenuComponents.RadioItem??=contextMenuComponents[key];break;case\"checkbox\":MenuComponents.CheckboxItem??=contextMenuComponents[key];break;case\"compositecontrol\":case\"control\":MenuComponents.ControlItem??=contextMenuComponents[key];break;case\"customitem\":case\"item\":MenuComponents.Item??=contextMenuComponents[key];break}let matchA=menuParser.match(EXTRACT_GROUP_REGEX);matchA&&(MenuComponents.Group??=contextMenuComponents[matchA[1]]);let matchB=menuParser.match(EXTRACT_GROUP_ITEM_REGEX);matchB&&(MenuComponents.Group??=contextMenuComponents[matchB[matchB[2]===\"groupstart\"?1:3]],MenuComponents.Item??=contextMenuComponents[matchB[matchB[2]===\"customitem\"?1:3]]),MenuComponents.Menu??=getModule(filter_exports.byStrings(\"getContainerProps()\",\".keyboardModeEnabled&&null!=\"),{searchExports:!0,firstId:397927,cacheId:\"core-contextmenu-menu\"})}startupComplete=Object.values(MenuComponents).every(v=>v);var ContextMenuActions=(()=>{let out={};try{Object.assign(out,getBySource([\"new DOMRect\",\"CONTEXT_MENU_CLOSE\"],{searchDefault:!1,cacheId:\"core-contextmenu-Actions\",map:{closeContextMenu:filter_exports.byStrings(\"CONTEXT_MENU_CLOSE\"),openContextMenu:filter_exports.byStrings(\"renderLazy\")}})),startupComplete&&=typeof out.closeContextMenu==\"function\"&&typeof out.openContextMenu==\"function\"}catch(error){startupComplete=!1,Logger.stacktrace(\"ContextMenu~Components\",\"Fatal startup error:\",error),Object.assign(out,{closeContextMenu:()=>{},openContextMenu:()=>{}})}return out})();function globToRegExp(glob){let out=\"^\";for(let i=0;i<glob.length;i++){let c=glob[i];if(c===\"*\"){out+=\".*\";continue}\"\\\\^$+?.()|{}[]\".includes(c)&&(out+=\"\\\\\"),out+=c}return out+=\"$\",new RegExp(out)}var nodePatcher=new NodePatcher,MenuPatcher=class _MenuPatcher{static async contextMenuFixForLucide(){let menuClasses=await getLazyByKeys([\"colorDefault\",\"focused\"],{cacheId:\"core-contextmenu-classes\"});DOMManager.injectStyle(\"bd-lucide-context-menu-fix\",`\n            :where(.${menuClasses.colorDefault}, .${menuClasses.colorDanger}).${menuClasses.focused}:not(.${menuClasses.checkboxContainer}) .lucide:not(.lucide-betterdiscord) path {\n                fill: revert;\n            }\n        `)}static MAX_PATCH_ITERATIONS=10;static patches={named:{},regex:[]};static handleRender(Component2){let fNode={type:Component2};return nodePatcher.patch(fNode,(props,node,instance)=>(react_default.isValidElement(node)&&(node.props.navId?_MenuPatcher.runPatches(node.props.navId,node,props,instance):node.type&&typeof node.type!=\"string\"&&_MenuPatcher.patchRecursive(node)),node)),fNode.type}static initialize(){if(!startupComplete)return Logger.warn(\"ContextMenu~Patcher\",\"Startup wasn't successful, aborting initialization.\");this.contextMenuFixForLucide(),discordmodules_default.Dispatcher.addInterceptor(event=>{if(event.type===\"CONTEXT_MENU_OPEN\")if(event.contextMenu.renderLazy){let renderLazy=event.contextMenu.renderLazy;event.contextMenu.renderLazy=async()=>{let render=await renderLazy();return this.handleRender(render)}}else event.contextMenu.render=this.handleRender(event.contextMenu.render)})}static patchRecursive(target,iteration=0){if(iteration>=this.MAX_PATCH_ITERATIONS)return;let depth=++iteration;nodePatcher.patch(target,(props,res,instance)=>{if(react_default.isValidElement(res)){let nodeProps=res.props;if(nodeProps?.navId??nodeProps?.children?.props?.navId)_MenuPatcher.runPatches(nodeProps.navId??nodeProps?.children?.props?.navId,res,props,instance);else if(typeof res.props?.children==\"function\"){let children=res.props.children;res=react_default.cloneElement(res,{children:(...args)=>{let child=children(...args);if(react_default.isValidElement(child)){let cProps=child.props,layer=typeof cProps?.children==\"object\"?cProps.children:child;cProps?.navId??cProps?.children?.props?.navId?_MenuPatcher.runPatches(cProps.navId??cProps?.children?.props?.navId,child,props,instance):layer?.type&&typeof layer.type!=\"string\"&&_MenuPatcher.patchRecursive(layer,depth)}return child}})}else{let layer=typeof nodeProps?.children==\"object\"?nodeProps.children:res;layer?.type&&typeof layer.type!=\"string\"&&_MenuPatcher.patchRecursive(layer,depth)}}return res})}static runPatches(id,res,props,instance){if(this.patches.named[id])for(let patch of this.patches.named[id])try{patch(res,props,instance)}catch(error){Logger.error(\"ContextMenu~runPatches\",`Could not run ${id} patch for`,patch,error)}for(let element of this.patches.regex)if(element.regex.test(id))for(let patch of element.patches)try{patch(res,props,instance)}catch(error){Logger.error(\"ContextMenu~runPatches\",`Could not run ${id} patch for`,patch,error)}}static patch(id,callback){if(typeof id==\"string\"&&id.includes(\"*\")&&(id=globToRegExp(id)),typeof id==\"object\"){let index=this.patches.regex.findIndex(patch=>patch.regex.flags===id.flags&&patch.regex.source===id.source);index!==-1?this.patches.regex[index].patches.add(callback):this.patches.regex.push({regex:id,patches:new Set([callback])});return}this.patches.named[id]??=new Set,this.patches.named[id].add(callback)}static unpatch(id,callback){if(typeof id==\"string\"&&id.includes(\"*\")&&(id=globToRegExp(id)),typeof id==\"object\"){let index=this.patches.regex.findIndex(patch=>patch.regex.flags===id.flags&&patch.regex.source===id.source);index!==-1&&(this.patches.regex[index].patches.delete(callback),this.patches.regex[index].patches.size===0&&this.patches.regex.splice(index,1));return}this.patches.named[id]?.delete(callback),this.patches.named[id]?.size===0&&delete this.patches.named[id]}},ContextMenu=class{constructor(){}patch(navId,callback){return MenuPatcher.patch(navId,callback),()=>MenuPatcher.unpatch(navId,callback)}unpatch(navId,callback){MenuPatcher.unpatch(navId,callback)}buildItem(props){let{type}=props;if(type===\"separator\")return react_default.createElement(MenuComponents.Separator);if(type===\"group\")return react_default.createElement(MenuComponents.Group,null,this.buildMenuChildren(props.items));let Component2=MenuComponents.Item;if(type===\"submenu\"){if(!props.children){let children=props.render||props.items;children&&(props.children=this.buildMenuChildren(children))}}else type===\"toggle\"||type===\"radio\"?(Component2=type===\"toggle\"?MenuComponents.CheckboxItem:MenuComponents.RadioItem,props.active&&(props.checked=props.active)):type===\"control\"&&(Component2=MenuComponents.ControlItem);if(!props.id){let label=typeof props.label==\"string\"?props.label:\"\";props.id=`${label.replace(/^[^a-z]+|[^\\w-]+/gi,\"-\")}`}if(props.type!==\"control\"&&(props.danger&&(props.color=\"danger\"),props.onClick&&!props.action&&(props.action=props.onClick),props.extended=!0),type===\"toggle\"){let[active,doToggle]=react_default.useState(props.checked||!1),originalAction=props.action;props.checked=active,props.action=function(ev){originalAction?.(ev),ev.defaultPrevented||doToggle(!active)}}return react_default.createElement(Component2,props)}buildMenuChildren(setup){let mapper=s=>s.type===\"group\"?buildGroup(s):this.buildItem(s),buildGroup=function(group){let items=group.items.map(mapper).filter(i=>i);return react_default.createElement(MenuComponents.Group,null,items)};return setup.map(mapper).filter(i=>i)}buildMenu(setup){return props=>react_default.createElement(MenuComponents.Menu,props,this.buildMenuChildren(setup))}open(event,menuComponent,config){return ContextMenuActions.openContextMenu(event,function(props){return react_default.createElement(menuComponent,Object.assign({},props,{onClose:ContextMenuActions.closeContextMenu}))},config)}close(){ContextMenuActions.closeContextMenu()}Separator=MenuComponents.Separator;CheckboxItem=MenuComponents.CheckboxItem;RadioItem=MenuComponents.RadioItem;ControlItem=MenuComponents.ControlItem;Group=MenuComponents.Group;Item=MenuComponents.Item;Menu=MenuComponents.Menu};Object.freeze(ContextMenu);Object.freeze(ContextMenu.prototype);try{MenuPatcher.initialize()}catch(error){Logger.error(\"ContextMenu~Patcher\",\"Fatal error:\",error)}try{Object.defineProperty(document,\"ownerDocument\",{value:document})}catch{}var contextmenu_default=ContextMenu;init_buffer_global();init_buffer_global();init_buffer_global();function dryReadableStream(stream){let reader=new Response(stream).body.getReader();return{read:()=>reader.read(),cancel:()=>reader.cancel()}}function hydrateReadableStream(stream){return new ReadableStream({async start(controller){for(;;){let{done,value}=await stream.read();if(done){controller.close();break}else controller.enqueue(value)}},type:\"bytes\"})}var MAX_DEFAULT_REDIRECTS=20,methods=new Set([\"GET\",\"PUT\",\"POST\",\"DELETE\",\"PATCH\",\"OPTIONS\",\"HEAD\",\"CONNECT\",\"TRACE\"]);function dryAbortSignal(signal){return{aborted:()=>signal.aborted,reason:()=>signal.reason,addListener:onAbort=>{if(signal.aborted)try{onAbort()}finally{return()=>{}}let listener=()=>onAbort();return signal.addEventListener(\"abort\",listener,{once:!0}),()=>void signal.removeEventListener(\"abort\",listener)}}}var HydratingResponse=class extends Response{#dried;constructor(dried){super(dried.body?hydrateReadableStream(dried.body):null,{headers:dried.headers,status:dried.status,statusText:dried.statusText}),this.#dried=dried}get url(){return this.#dried.url}get redirected(){return this.#dried.redirected}};async function fetch2(input,init){let request2;input instanceof URL?request2=new Request(input.href,init):request2=new Request(input,init);let headers=request2.headers;init?.headers&&(headers=new Headers(init.headers));let driedResponse=await remote_default.nativeFetch({url:request2.url,body:request2.body?dryReadableStream(request2.body):null,headers:Object.fromEntries(headers),keepalive:request2.keepalive,method:methods.has(request2.method)?request2.method:\"GET\",redirect:request2.redirect,signal:request2.signal?dryAbortSignal(request2.signal):null,timeout:init?.timeout,maxRedirects:init?.maxRedirects??MAX_DEFAULT_REDIRECTS,rejectUnauthorized:init?.rejectUnauthorized??!0});return new HydratingResponse(driedResponse)}var Net=class{constructor(){}async fetch(input,init){return fetch2(input,init)}};Object.freeze(Net);Object.freeze(Net.prototype);var net_default=Net;init_buffer_global();init_buffer_global();function Search2(props){let{className,onKeyDown,placeholder,max=50}=props,{state,setState,disabled}=useItemProps(props,e=>typeof e==\"object\"?e.currentTarget.value:e),input=useRef(null),reset=useCallback(()=>{disabled||(setState(\"\"),input.current?.focus())},[disabled,setState]);return useEffect(()=>{disabled||input.current?.focus()},[disabled]),react_default.createElement(\"div\",{className:clsx_default(\"bd-search-wrapper\",disabled&&\"bd-search-disabled\",className)},react_default.createElement(\"input\",{autoFocus:!0,disabled,onChange:setState,onKeyDown,type:\"text\",className:\"bd-search\",placeholder,maxLength:max,value:state,ref:input}),!state&&react_default.createElement(Search,{size:\"18px\"}),state&&react_default.createElement(Button,{look:Button.Looks.BLANK,color:Button.Colors.TRANSPARENT,size:Button.Sizes.NONE,onClick:reset},react_default.createElement(X,{size:\"16px\"})))}init_buffer_global();var{useLayoutEffect:useLayoutEffect3,useState:useState7}=react_default,SIZE_MAP={sm:ModalRoot.Sizes.SMALL,md:ModalRoot.Sizes.MEDIUM,lg:ModalRoot.Sizes.LARGE,dy:ModalRoot.Sizes.DYNAMIC},COLOR_MAP={default:Button.Colors.PRIMARY,brand:Button.Colors.BRAND,danger:Button.Colors.RED,success:Button.Colors.GREEN},Icon3=({type=\"info\"})=>{switch(type){case\"warning\":return react_default.createElement(TriangleAlert,{color:\"var(--status-warning)\",size:\"18px\"});case\"critical\":return react_default.createElement(CircleAlert,{color:\"var(--status-danger)\",size:\"18px\"});case\"info\":return react_default.createElement(Info,{color:\"#3B82F6\",size:\"18px\"});case\"positive\":return react_default.createElement(CircleCheck,{color:\"var(--status-positive)\",size:\"18px\"});default:return null}};function resolveMapped(value,map,fallback){return typeof value==\"string\"&&value.startsWith(\"bd-\")?value:map[value]??fallback}function resolveSize(size){return resolveMapped(size,SIZE_MAP,ModalRoot.Sizes.MEDIUM)}function resolveColor2(color){return resolveMapped(color,COLOR_MAP,Button.Colors.PRIMARY)}function Modal({size,transitionState,className,title,subtitle,children,actions=[],notice,onClose,onCloseCallback,checkboxProps}){let[pendingIndex,setPendingIndex]=useState7(null),[checked,setChecked]=useState7(checkboxProps?.defaultValue??!1),handleAction=useCallback(async(action,index)=>{setPendingIndex(index);let result;try{result=await action.onClick?.()}catch(err){Logger.err(err);return}finally{setPendingIndex(null)}result!==!1&&action.closeOnClick!==!1&&onClose?.()},[onClose]);return useLayoutEffect3(()=>{onCloseCallback?.({checked})},[checked,onCloseCallback]),react_default.createElement(ErrorBoundary,{name:\"Modal\",id:\"Components.Modal\"},react_default.createElement(ModalRoot,{transitionState,size:resolveSize(size),className},react_default.createElement(Header,null,react_default.createElement(Flex,{direction:Flex.Direction.VERTICAL},react_default.createElement(Text,{tag:\"h1\",size:Text.Sizes.SIZE_20,color:Text.Colors.HEADER_PRIMARY,strong:!0},title),subtitle&&react_default.createElement(Text,{tag:\"h1\",size:Text.Sizes.SIZE_16,color:Text.Colors.HEADER_SECONDARY},subtitle),notice?.message&&react_default.createElement(\"div\",{className:`bd-modal-notice-story-container bd-modal-notice-${notice.type}`},react_default.createElement(\"div\",{className:\"bd-modal-notice-story-container-inner\"},notice.icon?react_default.createElement(\"div\",{className:\"bd-modal-icon-holder\"},react_default.createElement(notice.icon,null)):react_default.createElement(\"div\",{className:\"bd-modal-icon-holder\"},notice.type&&react_default.createElement(Icon3,{type:notice.type})),react_default.createElement(Flex,{align:\"bd-flex-align-center\"},react_default.createElement(Text,{size:Text.Sizes.SIZE_14},notice.message)))))),react_default.createElement(Content,{className:\"bd-text-muted\"},children),checkboxProps&&react_default.createElement(\"div\",{className:\"bd-checkbox-note-group\"},react_default.createElement(CheckBox,{label:checkboxProps.note,value:checked,onChange:newValue=>{setChecked(newValue),checkboxProps?.onChange?.(newValue)}})),actions.length>0&&react_default.createElement(Footer,{className:\"bd-modal-footer-buttons\"},actions.map((action,index)=>react_default.createElement(Button,{key:`${action.label}-${index}`,type:\"button\",look:action.look??Button.Looks.FILLED,color:resolveColor2(action.color),disabled:action.disabled||pendingIndex!==null,submitting:pendingIndex===index,onClick:()=>handleAction(action,index)},action.label)))))}var Components=class{constructor(){}Tooltip=discordmodules_default.Tooltip;SettingItem=SettingItem;ColorInput=ColorPicker;DropdownInput=Select;KeybindInput=Keybind;NumberInput=Number2;RadioInput=Radio;SearchInput=Search2;SliderInput=Slider;SwitchInput=Switch;TextInput=Textbox;SettingGroup=Group;Checkbox=CheckBox;TableInput=Table;ErrorBoundary=ErrorBoundary;Text=Text;Flex=Flex;Button=Button;KeyboardShortcut=KeyboardShortcut;Spinner=spinner_default;Modal=Modal};Object.freeze(Components);Object.freeze(Components.prototype);var components_default=Components;init_buffer_global();var LogTypes2={error:\"error\",debug:\"debug\",log:\"log\",warn:\"warn\",info:\"info\"},parseType=type=>LogTypes2[type]||\"log\",Logger2=class{#nameStyle=\"color: #3a71c1; font-weight: 700;\";#messageStyle=\"\";constructor(){}stacktrace(pluginName,message,error){console.error(`%c[${pluginName}]%c ${message}\n\n%c`,this.#nameStyle,\"color: red; font-weight: 700;\",\"color: red;\",error)}error(pluginName,...messages){this.#_log(pluginName,messages,\"error\")}warn(pluginName,...messages){this.#_log(pluginName,messages,\"warn\")}info(pluginName,...messages){this.#_log(pluginName,messages,\"info\")}debug(pluginName,...messages){this.#_log(pluginName,messages,\"debug\")}log(pluginName,...messages){this.#_log(pluginName,messages)}#_log(pluginName,messages,type=\"log\"){type=parseType(type),console[type](`%c[${pluginName}]%c`,this.#nameStyle,this.#messageStyle,...messages)}},BoundLogger=class{#pluginName=\"\";#nameStyle=\"color: #3a71c1; font-weight: 700;\";#messageStyle=\"\";constructor(pluginName){this.#pluginName=pluginName}stacktrace(message,error){console.error(`%c[${this.#pluginName}]%c ${message}\n\n%c`,this.#nameStyle,\"color: red; font-weight: 700;\",\"color: red;\",error)}error(...messages){this.#_log(messages,\"error\")}warn(...messages){this.#_log(messages,\"warn\")}info(...messages){this.#_log(messages,\"info\")}debug(...messages){this.#_log(messages,\"debug\")}log(...messages){this.#_log(messages)}#_log(messages,type=\"log\"){type=parseType(type),console[type](`%c[${this.#pluginName}]%c`,this.#nameStyle,this.#messageStyle,...messages)}};Object.freeze(Logger2);Object.freeze(Logger2.prototype);init_buffer_global();init_buffer_global();init_buffer_global();init_buffer_global();init_buffer_global();init_buffer_global();init_buffer_global();var CommandTypes={CHAT_INPUT:1,USER:2,MESSAGE:3},InputTypes={BUILT_IN:0,TEXT:1,SEARCH:2,BOT:3,PLACEHOLDER:4},OptionTypes={SUB_COMMAND:1,SUB_COMMAND_GROUP:2,STRING:3,INTEGER:4,BOOLEAN:5,USER:6,CHANNEL:7,ROLE:8,MENTIONABLE:9,NUMBER:10,ATTACHMENT:11},MessageEmbedTypes={IMAGE:\"image\",VIDEO:\"video\",LINK:\"link\",ARTICLE:\"article\",TWEET:\"tweet\",RICH:\"rich\",GIFV:\"gifv\",APPLICATION_NEWS:\"application_news\",AUTO_MODERATION_MESSAGE:\"auto_moderation_message\",AUTO_MODERATION_NOTIFICATION:\"auto_moderation_notification\",TEXT:\"text\",POST_PREVIEW:\"post_preview\",GIFT:\"gift\",SAFETY_POLICY_NOTICE:\"safety_policy_notice\",SAFETY_SYSTEM_NOTIFICATION:\"safety_system_notification\",VOICE_CHANNEL:\"voice_channel\",GAMING_PROFILE:\"gaming_profile\"};var iconClasses={...getModule(x=>x.wrapper&&x.icon&&x.selected&&x.selectable&&!x.mask,{firstId:60090,cacheId:\"core-commandmanager-iconClasses\"}),builtInSeparator:getModule(x=>x.builtInSeparator,{firstId:681755,cacheId:\"core-commandmanager-builtInSeparatorClasses\"})?.builtInSeparator},getAcronym=input=>input?.replace(/'s /g,\" \").match(/\\b\\w/g)?.join(\"\").slice(0,2)??\"\",isValidImageUrl=url2=>{try{let validatedUrl=new URL(url2);return validatedUrl.protocol===\"data:\"&&validatedUrl.pathname.startsWith(\"image/\")||validatedUrl.protocol===\"https:\"}catch{return!1}},CommandManager=class _CommandManager{static#commands=new Map;static#sections=new Map;static User=getByStrings([\"hasHadPremium(){\"],{firstId:427157,cacheId:\"core-commandmanager-user\"});static createBotMessage=getByStrings(['username:\"Clyde\"'],{searchExports:!0,firstId:963852,cacheId:\"core-commandmanager-createBotMessage\"});static MessagesModule=getByKeys([\"receiveMessage\"],{firstId:843472,cacheId:\"core-commandmanager-messages\"});static IconsModule=getByKeys([\"BOT_AVATARS\"],{firstId:820883,cacheId:\"core-commandmanager-icons\"});static localBDBot;static initialize(){this.#patchCommandSystem()}static#patchCommandSystem(){this.localBDBot=new this.User({avatar:\"betterdiscord\",id:\"676620914632294467\",bot:!0,username:\"BetterDiscord\",system:!0}),this.#patchSidebarModule(),this.#patchQuery(),this.#patchApplicationIcons(),this.#patchIndexStore(),this.#patchAuthorizer(),this.IconsModule.BOT_AVATARS.betterdiscord=\"https://github.com/BetterDiscord.png\"}static#patchSidebarModule(){let SidebarModule=getByStrings([\".BUILT_IN?\",\"categoryListRef:\"],{defaultExport:!1});Patcher.after(\"CommandManager\",SidebarModule,\"A\",(_,[props],res)=>{if(!this.#sections.size)return;let child=res.props.children;child.props?.__bdPatched||(res.props.children=react_default.cloneElement(child,{renderCategoryListItem:(...args)=>{let ret=child.props.renderCategoryListItem(...args);return!props.sections[args[1]-1]?.isBD&&props.sections[args[1]].isBD?react_default.cloneElement(ret,{children:[react_default.createElement(\"hr\",{className:iconClasses.builtInSeparator}),...ret.props.children]}):ret},__bdPatched:!0}))})}static#patchIndexStore(){let[mod,key]=getByStrings([\".getScoreWithoutLoadingLatest\"],{withKey:!0,searchExports:!0,firstId:264322,cacheId:\"core-commandmanager-indexstore\"});Patcher.after(\"CommandManager\",mod,key,(_,args,res)=>{if(!args[2].commandTypes.includes(CommandTypes.CHAT_INPUT))return res;for(let sectionedCommand of res.sectionedCommands)sectionedCommand.section.id===\"-1\"&&(sectionedCommand.data=sectionedCommand.data.filter(m=>!m.isBD));let descriptorsIndex=res.descriptors.findIndex(value=>value.id===\"-1\"),sectionedCommandsIndex=res.sectionedCommands.findIndex(value=>value.section.id===\"-1\");for(let section of this.#sections.values()){let commands=this.getCommandsByCaller(section.id);commands.length>0&&(res.sectionedCommands.splice(sectionedCommandsIndex++,0,{section,data:commands}),res.descriptors.splice(descriptorsIndex++,0,section),res.commands.push(...commands))}return res})}static#patchQuery(){let ApplicationCommandIndexStore=getStore(\"ApplicationCommandIndexStore\");Patcher.after(\"CommandManager\",ApplicationCommandIndexStore,\"query\",(_,args,res)=>{if(!args[1].commandTypes.includes(CommandTypes.CHAT_INPUT))return res;let text=args[1].text||\"\";for(let sectionedCommand of res.sectionedCommands)sectionedCommand.section.id===\"-1\"&&(sectionedCommand.data=sectionedCommand.data.filter(m=>!m.isBD));for(let section of this.#sections.values()){let commands=this.getCommandsByCaller(section.id).filter(cmd=>cmd.name.includes(text)||cmd.description.includes(text));commands.length>0&&(res.sectionedCommands.push({section,data:commands}),res.descriptors.push(section),res.commands.unshift(...commands))}})}static#patchApplicationIcons(){let[mod,key]=getByStrings([\".type===\",\".BUILT_IN?\"],{withKey:!0,searchExports:!0,firstId:826298,cacheId:\"core-commandmanager-appIcons\"});Patcher.after(\"CommandManager\",mod,key,(_,[{id}],res)=>{let iconUrl=(()=>{let metadataIcon=pluginmanager_default.resolveAddon(id)?.icon||pluginmanager_default.resolveAddon(id)?.instance?.icon||null,sectionIcon=this.#sections.has(id)?this.#sections.get(id)?.icon:null;return metadataIcon||sectionIcon})(),acronym=getAcronym(id),Logo=({width,height,padding=0,className,isSelected,selectable})=>{let wrapperClasses=[selectable&&iconClasses.selectable,isSelected&&iconClasses.selected,iconClasses.wrapper,iconClasses.icon,className].filter(Boolean).join(\" \"),iconStyle={width,height,padding},renderImageIcon=()=>react_default.createElement(\"img\",{src:iconUrl,alt:acronym,style:{width:\"100%\",height:\"100%\"}}),renderAcronymIcon=()=>react_default.createElement(\"span\",{style:{display:\"flex\",alignItems:\"center\",justifyContent:\"center\",fontSize:Math.min(width,height)/1.2,backgroundColor:\"transparent\",borderRadius:\"50%\",width:\"100%\",fontWeight:\"bold\",height:\"100%\"}},acronym),renderIcon=()=>typeof iconUrl==\"function\"?react_default.createElement(iconUrl):typeof iconUrl==\"string\"&&isValidImageUrl(iconUrl)?renderImageIcon():renderAcronymIcon();return react_default.createElement(\"div\",{style:iconStyle,className:wrapperClasses},renderIcon())};return this.#sections.has(id)?Logo:res})}static#patchAuthorizer(){let[module,key]=getByStrings([\"openOAuth2Modal\",\"Promise.resolve\",\"commandIntegrationTypes\"],{searchExports:!0,withKey:!0,firstId:972995,cacheId:\"core-commandmanager-authorizer\"});Patcher.instead(\"CommandManager\",module,key,(that,args,original)=>this.#sections.has(args[0]?.applicationId)?Promise.resolve({isAuthorized:!0}):original.apply(that,args))}static registerCommand(caller,command){if(!caller||!command?.name||!command?.execute)throw new Error(\"Command must have a caller, name, and execute function\");let pluginCommands=this.#commands.get(caller)||new Map,commandId=`bd-${caller}-${command.id}`;if(pluginCommands.has(commandId))throw new Error(`Command with id ${commandId} is already registered`);let formattedCommand=this.#formatCommand(caller,command,commandId);return pluginCommands.set(commandId,formattedCommand),this.#commands.set(caller,pluginCommands),this.#ensureSection(caller),()=>this.unregisterCommand(caller,command.id)}static#formatCommand(caller,command,commandId){let self=this;return{integrationType:0,integrationTitle:caller,inputType:InputTypes.BUILT_IN,get id(){return commandId},get __registerId(){return commandId},get applicationId(){return caller},get displayName(){return command.name||\"\"},get target(){return CommandTypes.CHAT_INPUT},get name(){return command.name||\"\"},get description(){return command.description||\"\"},get displayDescription(){return command.description||\"\"},get options(){return _CommandManager.#formatOptions(command.options)},execute:this.#patchExecuteFunction(command),get section(){return self.#ensureSection(caller),self.#sections.get(caller)},isBD:!0,__proto__:command}}static optionsMap=new WeakMap;static#formatOptions(options){if(!options)return[];if(this.optionsMap.has(options))return this.optionsMap.get(options);let opts=options.map(option=>({get name(){return option.name},get description(){return option.description},get displayDescription(){return option.description},type:option.type,get required(){return option.required||!1},get choices(){return option.choices?.map(choice=>({...choice,get name(){return choice.name},get displayName(){return choice.name}}))},get displayName(){return option.name},__proto__:option}));return this.optionsMap.set(options,opts),opts}static#ensureSection(caller){this.#sections.has(caller)||this.#sections.set(caller,{id:caller,name:caller,type:1,key:\"1\",icon:caller===\"BetterDiscord\"?\"https://github.com/BetterDiscord.png\":null,isBD:!0})}static#patchExecuteFunction(command){return(data2,{channel,guild})=>{try{let result=command.execute(data2,{channel,guild});return(!(\"inputType\"in command)||command.inputType===InputTypes.BUILT_IN)&&this.sendBotMessage(result,{channel,guild}),result}catch(error){Logger.stacktrace(\"CommandManager\",`Failed to run execute() for command ${command.name}`,error)}}}static async sendBotMessage(result,{channel}){try{result=await result}catch(error){return Logger.stacktrace(\"CommandManager\",\"Failed to get result of execute()\",error)}if(!(result!==null&&typeof result==\"object\"&&!Array.isArray(result)))return;let loadingMessage=this.createBotMessage({channelId:channel.id,content:typeof result.content==\"string\"?result.content:void 0,loggingName:void 0,type:20});typeof result.embeds==\"object\"&&result.embeds!==null&&(loadingMessage.embeds=Array.isArray(result.embeds)?result.embeds:[result.embeds],loadingMessage.embeds=loadingMessage.embeds.map(embed=>({...embed,type:embed.type||\"rich\"}))),Object.assign(loadingMessage,{author:this.localBDBot}),(loadingMessage.content||Array.isArray(loadingMessage.embeds)&&loadingMessage.embeds.length>0)&&this.MessagesModule.receiveMessage(channel.id,loadingMessage,!0)}static unregisterCommand(caller,commandId){let fullCommandId=`bd-${caller}-${commandId}`,pluginCommands=this.#commands.get(caller);pluginCommands?.delete(fullCommandId)&&pluginCommands.size===0&&(this.#commands.delete(caller),this.#sections.delete(caller))}static unregisterAll(caller){this.#commands.delete(caller),this.#sections.delete(caller)}static getCommandsByCaller(caller){return Array.from(this.#commands.get(caller)?.values()||[])}},commandmanager_default=CommandManager;function validateRegistration(caller,command){if(caller===\"BetterDiscord\")throw new Error(\"Plugins cannot register commands as BetterDiscord\");return typeof caller==\"string\"&&typeof command==\"object\"&&command?.id&&command?.name&&command?.execute}function validateUnregistration(caller,commandId){return typeof caller==\"string\"&&(!commandId||typeof commandId==\"string\")}var Types={OptionTypes,CommandTypes,InputTypes,MessageEmbedTypes},CommandAPI=class{Types=Types;constructor(){}register(caller,command){if(validateRegistration(caller,command))return commandmanager_default.registerCommand(caller,command)}unregister(caller,commandId){validateUnregistration(caller,commandId)&&commandmanager_default.unregisterCommand(caller,commandId)}unregisterAll(caller){commandmanager_default.unregisterAll(caller)}getCommandsByCaller(caller){return commandmanager_default.getCommandsByCaller(caller)}},BoundCommandAPI=class{#callerName;constructor(callerName){this.#callerName=callerName}Types=Types;register(command){if(validateRegistration(this.#callerName,command))return commandmanager_default.registerCommand(this.#callerName,command)}unregister(commandId){validateUnregistration(this.#callerName,commandId)&&commandmanager_default.unregisterCommand(this.#callerName,commandId)}unregisterAll(){commandmanager_default.unregisterAll(this.#callerName)}getCommandsByCaller(){return commandmanager_default.getCommandsByCaller(this.#callerName)}};Object.freeze(CommandAPI);Object.freeze(CommandAPI.prototype);Object.freeze(CommandAPI.prototype.Types);Object.freeze(CommandAPI.constructor);init_buffer_global();var BaseDOM=class{constructor(){}get screenWidth(){return Math.max(document.documentElement.clientWidth,window.innerWidth||0)}get screenHeight(){return Math.max(document.documentElement.clientHeight,window.innerHeight||0)}onRemoved(node,callback){return DOMManager.onRemoved(node,callback)}onAdded(selector,callback){return DOMManager.onAdded(selector,callback)}animate(update,duration,options={}){return DOMManager.animate({update,duration,timing:options.timing})}createElement(tag,options={},...children){return DOMManager.createElement(tag,options,...children)}parseHTML(html,fragment=!1){return DOMManager.parseHTML(html,fragment)}},DOM=class extends BaseDOM{constructor(){super()}addStyle(id,css){if(!css)throw new Error(\"No css provided\");DOMManager.injectStyle(id,css)}removeStyle(id){if(!id)throw new Error(\"No id provided\");DOMManager.removeStyle(id)}},BoundDOM=class extends BaseDOM{#callerName;constructor(callerName){super(),this.#callerName=callerName}addStyle(id,css){if(!css)if(this.#callerName)css=id,id=this.#callerName;else throw new Error(\"No css provided\");DOMManager.injectStyle(id,css)}removeStyle(id){if(id??=this.#callerName,!id)throw new Error(\"No id provided\");DOMManager.removeStyle(id)}};Object.freeze(DOM);Object.freeze(DOM.prototype);init_buffer_global();var Data=class{constructor(){}save(pluginName,key,data2){json_default.setData(pluginName,key,data2)}load(pluginName,key){return json_default.getData(pluginName,key)}async recache(pluginName){return json_default.recache(pluginName)}delete(pluginName,key){json_default.deleteData(pluginName,key)}},BoundData=class{#pluginName;constructor(pluginName){this.#pluginName=pluginName}save(key,data2){json_default.setData(this.#pluginName,key,data2)}load(key){return json_default.getData(this.#pluginName,key)}async recache(){return json_default.recache(this.#pluginName)}delete(key){return json_default.deleteData(this.#pluginName,key)}};Object.freeze(Data);Object.freeze(Data.prototype);init_buffer_global();function isModuleInvalid(moduleToPatch){return typeof moduleToPatch!=\"object\"&&typeof moduleToPatch!=\"function\"&&moduleToPatch!==null}var Patcher2=class{constructor(){}before(caller,moduleToPatch,functionName,callback){if(typeof callback!=\"function\")throw new Error(\"4th parameter should be function\");if(typeof functionName!=\"string\")throw new Error(\"3rd parameter should be function name\");if(isModuleInvalid(moduleToPatch))throw new Error(\"2nd parameter should be module\");if(typeof caller!=\"string\")throw new Error(\"1st parameter should be string\");return Patcher.pushChildPatch(caller,moduleToPatch,functionName,callback,{type:\"before\"})}instead(caller,moduleToPatch,functionName,callback){if(typeof callback!=\"function\")throw new Error(\"4th parameter should be function\");if(typeof functionName!=\"string\")throw new Error(\"3rd parameter should be function name\");if(isModuleInvalid(moduleToPatch))throw new Error(\"2nd parameter should be module\");if(typeof caller!=\"string\")throw new Error(\"1st parameter should be string\");return Patcher.pushChildPatch(caller,moduleToPatch,functionName,callback,{type:\"instead\"})}after(caller,moduleToPatch,functionName,callback){if(typeof callback!=\"function\")throw new Error(\"4th parameter should be function\");if(typeof functionName!=\"string\")throw new Error(\"3rd parameter should be function name\");if(isModuleInvalid(moduleToPatch))throw new Error(\"2nd parameter should be module\");if(typeof caller!=\"string\")throw new Error(\"1st parameter should be string\");return Patcher.pushChildPatch(caller,moduleToPatch,functionName,callback,{type:\"after\"})}getPatchesByCaller(caller){return typeof caller!=\"string\"?Logger.err(\"BdApi.Patcher\",\"Parameter 0 of getPatchesByCaller must be a string representing the caller\"):Patcher.getPatchesByCaller(caller)}unpatchAll(caller){if(typeof caller!=\"string\")return Logger.err(\"BdApi.Patcher\",\"Parameter 0 of unpatchAll must be a string representing the caller\");Patcher.unpatchAll(caller)}},BoundPatcher=class{#callerName;constructor(callerName){this.#callerName=callerName}before(moduleToPatch,functionName,callback){if(typeof callback!=\"function\")throw new Error(\"3rd parameter should be function\");if(typeof functionName!=\"string\")throw new Error(\"2nd parameter should be function name\");if(isModuleInvalid(moduleToPatch))throw new Error(\"1st parameter should be module\");return Patcher.pushChildPatch(this.#callerName,moduleToPatch,functionName,callback,{type:\"before\"})}instead(moduleToPatch,functionName,callback){if(typeof callback!=\"function\")throw new Error(\"3rd parameter should be function\");if(typeof functionName!=\"string\")throw new Error(\"2nd parameter should be function name\");if(isModuleInvalid(moduleToPatch))throw new Error(\"1st parameter should be module\");return Patcher.pushChildPatch(this.#callerName,moduleToPatch,functionName,callback,{type:\"instead\"})}after(moduleToPatch,functionName,callback){if(typeof callback!=\"function\")throw new Error(\"3rd parameter should be function\");if(typeof functionName!=\"string\")throw new Error(\"2nd parameter should be function name\");if(isModuleInvalid(moduleToPatch))throw new Error(\"1st parameter should be module\");return Patcher.pushChildPatch(this.#callerName,moduleToPatch,functionName,callback,{type:\"after\"})}getPatchesByCaller(){return Patcher.getPatchesByCaller(this.#callerName)}unpatchAll(){Patcher.unpatchAll(this.#callerName)}};Object.freeze(Patcher2);Object.freeze(Patcher2.prototype);Object.freeze(BoundPatcher);Object.freeze(BoundPatcher.prototype);init_buffer_global();var BaseHooks=class{constructor(){}useStateFromStores=useStateFromStores;useForceUpdate=useForceUpdate},Hooks=class extends BaseHooks{constructor(){super()}useData(caller,key){return json_default.useData(caller,key)}},BoundHooks=class extends BaseHooks{#callerName;constructor(callerName){super(),this.#callerName=callerName}useData(key){return json_default.useData(this.#callerName,key)}};Object.freeze(Hooks);Object.freeze(Hooks.prototype);var bounded=new Map,pluginReact=safeReact(discordmodules_default.React),ReactUtilsInstance=new reactutils_default,UIInstance=new ui_default,UtilsInstance=new utils_default,WebpackInstance=new webpack_default,ComponentsInstance=new components_default,PluginAPI=new addonapi_default(pluginmanager_default),ThemeAPI=new addonapi_default(thememanager_default),PatcherAPI=new Patcher2,DataAPI=new Data,DOMAPI=new DOM,ContextMenuAPI=new contextmenu_default,CommandsAPI=new CommandAPI,HooksAPI=new Hooks,DefaultLogger=new Logger2,NetInstance=new net_default,version=config_default.get(\"version\"),BdApi=class _BdApi{get React(){return pluginReact}static React=pluginReact;get ReactDOM(){return reactdom_default}static ReactDOM=reactdom_default;get version(){return version}static version=version;get Components(){return ComponentsInstance}static Components=ComponentsInstance;get Net(){return NetInstance}static Net=NetInstance;get Webpack(){return WebpackInstance}static Webpack=WebpackInstance;get Plugins(){return PluginAPI}static Plugins=PluginAPI;get Themes(){return ThemeAPI}static Themes=ThemeAPI;get Utils(){return UtilsInstance}static Utils=UtilsInstance;get UI(){return UIInstance}static UI=UIInstance;get ReactUtils(){return ReactUtilsInstance}static ReactUtils=ReactUtilsInstance;get ContextMenu(){return ContextMenuAPI}static ContextMenu=ContextMenuAPI;get Patcher(){return PatcherAPI}static Patcher=PatcherAPI;get Data(){return DataAPI}static Data=DataAPI;get DOM(){return DOMAPI}static DOM=DOMAPI;get Logger(){return DefaultLogger}static Logger=DefaultLogger;get Commands(){return CommandsAPI}static Commands=CommandsAPI;get Hooks(){return HooksAPI}static Hooks=HooksAPI;constructor(pluginName){if(!pluginName)return _BdApi;if(bounded.has(pluginName))return bounded.get(pluginName);if(typeof pluginName!=\"string\")return Logger.error(\"BdApi\",\"Plugin name not a string, returning generic API!\"),_BdApi;let ScopedPatcher=new BoundPatcher(pluginName),ScopedData=new BoundData(pluginName),ScopedDOM=new BoundDOM(pluginName),ScopedLogger=new BoundLogger(pluginName),ScopedCommands=new BoundCommandAPI(pluginName),ScopedHooks=new BoundHooks(pluginName);Object.defineProperties(this,{Patcher:{get:()=>ScopedPatcher},Data:{get:()=>ScopedData},DOM:{get:()=>ScopedDOM},Logger:{get:()=>ScopedLogger},Commands:{get:()=>ScopedCommands},Hooks:{get:()=>ScopedHooks}}),bounded.set(pluginName,this)}};Object.freeze(BdApi);Object.freeze(BdApi.prototype);init_buffer_global();var localemanager_default=new class{get discordLocale(){return Stores.LocaleStore?.locale??this.defaultLocale}get defaultLocale(){return\"en-US\"}initialize(){i18n_default.setLocale(this.discordLocale),Stores.LocaleStore?.addChangeListener(()=>i18n_default.setLocale(this.discordLocale))}};init_buffer_global();init_buffer_global();function ToastIcon({type}){switch(type){case\"info\":return react_default.createElement(Info,{size:\"24px\"});case\"success\":return react_default.createElement(CircleCheck,{size:\"24px\"});case\"warning\":return react_default.createElement(TriangleAlert,{size:\"24px\"});case\"error\":return react_default.createElement(CircleAlert,{size:\"24px\"});default:return null}}var ReactSpring=discordmodules_default.ReactSpring;function Toast({content,type,icon,style}){return react_default.createElement(ReactSpring.animated.div,{className:clsx_default(\"bd-toast\",`toast-${type}`),style},icon&&react_default.createElement(ToastIcon,{type}),react_default.createElement(\"span\",null,content))}function ToastContainer(){let toasts=useStateFromStores(toasts_default,()=>toasts_default.toasts),transition=ReactSpring.useTransition(toasts,{keys:toast=>toast.key,from:{opacity:0,transform:\"translateY(100%)\"},enter:{opacity:1,transform:\"translateY(0px)\"},leave:{opacity:0,transform:\"translateY(100%)\"},config:ReactSpring.config.stiff});return react_default.createElement(Fragment,null,transition((style,item)=>react_default.createElement(Toast,{key:item.key,content:item.content,type:item.type,icon:item.icon,style})))}var Toasts2=class _Toasts{static root;static initialize(){let container=document.createElement(\"div\");container.id=\"bd-toasts\",DOMManager.bdBody.appendChild(container),_Toasts.root=reactdom_default.createRoot(container),_Toasts.root.render(react_default.createElement(ToastContainer))}};init_buffer_global();var styles_default=`#bd-editor-panel{display:flex;flex-direction:column;background:var(--bd-editor-background, var(--background-base-lower))}#bd-editor-controls{display:flex;align-items:center;justify-content:space-between;background:var(--background-secondary-alt);color:var(--text-default);border:none;box-shadow:var(--elevation-low);padding:5px;z-index:10}.editor-wrapper{display:flex}.bd-custom-css-page-scroller{overflow:hidden!important;scrollbar-gutter:unset;display:flex}.bd-custom-css-page-panel{margin:0;width:100%;height:100%;max-width:none;padding:0;max-height:unset}.bd-custom-css-page-full{position:absolute;inset:0}.bd-custom-css-page-full .editor-wrapper{flex:1 0 auto}.editor{box-sizing:border-box;height:calc(100vh - 250px);font-size:14px;width:100%}.controls-section{display:flex;align-items:center}.controls-section.controls-right{gap:15px}.monaco-editor:not(.rename-box),.monaco-editor .overflow-guard,.monaco-editor .editor-scrollable,.monaco-editor .minimap-shadow-visible,.monaco-editor .decorationsOverviewRuler{height:100%!important}.monaco-editor:not(.rename-box),.monaco-editor .overflow-guard,.monaco-editor .overlayWidgets,#bd-customcss-editor>div>.overflow-guard>div:nth-child(3){width:100%!important}.monaco-editor .minimap{right:14px;left:unset!important;height:100%!important}.monaco-editor .editor-scrollable{width:calc(100% - 64px)!important}.monaco-editor .view-overlays .current-line{width:1e6px!important}.bd-fallback-editor{height:100%;width:100%;resize:none;overflow:auto;white-space:nowrap}#bd-editor-controls button{margin:0 5px 0 0;background:none;color:var(--interactive-text-default);height:26px;font-weight:600;border-radius:3px;display:flex;align-items:center}#bd-editor-controls button:hover{background:var(--interactive-background-hover);color:var(--interactive-text-hover)}#bd-editor-controls button:active{background:var(--interactive-background-active)}.bd-reload{cursor:pointer;vertical-align:top;fill:#dcddde}.bd-reload:hover{fill:#fff}.bd-reload-header{margin-left:5px}.bd-reload-card{margin-right:5px}.bd-controls,.bd-controls-basic,.bd-controls-advanced{display:flex}.bd-addon-list{user-select:text}.bd-addon-list.bd-grid-view{display:grid;grid-template-columns:1fr 1fr;column-gap:10px;row-gap:10px}.bd-addon-list .bd-addon-card{display:flex;flex-direction:column;margin-bottom:20px;border-radius:var(--radius-sm);overflow:hidden;background:var(--background-mod-subtle);border:1px solid var(--border-subtle);box-shadow:var(--shadow-low)}.bd-addon-list.bd-grid-view .bd-addon-card{margin-bottom:0}.bd-addon-list .bd-addon-header{color:var(--text-strong);background:var(--background-mod-subtle);border-bottom:1px solid var(--border-subtle);border-radius:var(--radius-sm) var(--radius-sm) 0 0;padding:16px;font-size:14px;line-height:20px;font-weight:600;display:flex;align-items:center;justify-content:space-between;overflow:hidden}.bd-addon-header .bd-icon{margin-right:8px;color:var(--text-strong)}.bd-grid-view .bd-addon-header .bd-icon{width:24px;height:24px;margin-right:12px}.disabled .bd-addon-header .bd-icon{color:red}.bd-title,.bd-name,.bd-meta{display:inline;line-height:normal}.bd-title{flex:1;min-width:0}.bd-meta{color:var(--channels-default);font-weight:500}.bd-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:inline-flex;gap:4px}.bd-name:after,.bd-version:after{display:inline;content:\" \"}.bd-grid-view .bd-title{display:flex;flex-direction:column}.bd-grid-view .bd-meta{font-size:12px}.bd-description-wrap{flex:1;padding:8px 16px 0}.bd-description-wrap .banner{padding:5px;border:2px solid gray;background:#26191e;color:#fff;font-weight:700px;border-radius:5px;font-size:16px;display:flex;align-items:center}.banner.banner-danger{border-color:#f04747;background:#473c41}.banner .bd-icon{fill:#fff;margin-right:5px;height:16px!important}.banner-danger .bd-icon{color:#f04747;fill:none}.bd-addon-list .bd-description{word-break:break-word;margin-bottom:5px;padding:5px 0;overflow-y:auto;max-height:175px;font-size:14px;line-height:18px;-webkit-line-clamp:3;color:var(--text-default)}.bd-description em{font-style:italic}.bd-description code{padding:.2em;margin:-.2em 0;border-radius:3px;font-size:85%;line-height:1.125rem;white-space:pre-wrap;background:var(--background-base-lowest)}.bd-addon-list .scroller::-webkit-scrollbar-track-piece,.bd-addon-list .scroller::-webkit-scrollbar-thumb{border-radius:0!important;border-color:transparent}.bd-addon-list .bd-footer{display:flex;align-items:center;justify-content:space-between;padding:8px 16px 16px;overflow:hidden}.bd-controls>.bd-addon-button{border-radius:0;padding:4px 6px}.bd-links .bd-addon-button:not(:first-child){margin-left:10px}.bd-controls>.bd-addon-button svg{color:var(--interactive-text-active)}.bd-controls>.bd-addon-button:first-of-type{border-radius:3px 0 0 3px}.bd-controls>.bd-addon-button:last-of-type{border-radius:0 3px 3px 0}.bd-controls>.bd-addon-button:only-child{border-radius:3px}.bd-controls+.bd-addon-list{margin-top:10px}.bd-addon-controls{align-items:center;justify-content:space-between;flex-wrap:wrap}.bd-settings-title .bd-search{font-size:13px;margin:0;width:200px}.bd-addon-dropdowns{display:flex}.settings-open .bd-close{cursor:pointer;float:right}.bd-addon-modal-settings{padding:0 16px 16px}.bd-addon-modal-footer .bd-button{background-color:var(--bd-brand)}.bd-addon-modal-footer .bd-button:hover{background-color:#3875ce}.bd-addon-modal-footer .bd-button:active{background-color:#3268b7}.bd-addon-views{display:flex;margin-left:10px}.bd-addon-controls .bd-button{background-color:transparent;padding:3px 4px}.bd-addon-controls .bd-button svg{color:var(--interactive-text-default)}.bd-addon-controls .bd-button.selected svg{color:#fff}.bd-addon-controls .bd-button:hover{background-color:var(--interactive-background-selected)}.bd-addon-controls .bd-button:active{background-color:var(--app-frame-border)}.bd-addon-controls .bd-button.selected{background-color:var(--bd-brand)}.bd-addon-controls .bd-button+.bd-button{margin-left:5px}.bd-controls-basic .bd-button:active svg{color:#fff}.bd-controls-basic .bd-button:active{background-color:var(--bd-brand)}.bd-addon-list .bd-footer .bd-links,.bd-addon-list .bd-footer .bd-links a,.bd-addon-list .bd-footer .bd-addon-button{display:flex;align-items:center}.bd-addon-list .bd-footer .bd-link{color:var(--interactive-text-default)}.bd-addon-list .bd-footer .bd-link:hover{color:var(--interactive-text-hover)}.bd-addon-list .bd-footer .bd-link:active{color:var(--interactive-text-active)}.bd-addon-list .bd-footer .bd-link svg{color:var(--interactive-text-default)}.bd-addon-list .bd-footer .bd-links .bd-addon-button{height:24px}.bd-store-card{padding:16px 24px 16px 16px;display:flex;flex-direction:row;align-items:center;justify-content:center;background-color:var(--card-background-default);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);cursor:pointer;margin:10px 0}.bd-store-card:hover{background-color:var(--interactive-background-hover)}.bd-store-card-icon{border-radius:50%;flex-grow:0;flex-shrink:0;display:flex;flex-direction:row;justify-content:center;align-items:center;background:var(--background-base-low);color:var(--interactive-text-default);padding:8px}.bd-store-card-body{flex-grow:1;flex-shrink:1;display:flex;flex-direction:column;justify-content:flex-start;align-items:flex-start;margin-left:12px}.bd-store-card-caret{color:var(--interactive-text-default)}.bd-addon-store-card{display:flex;flex-direction:column;width:100%;overflow:hidden;border-radius:8px;position:relative;background:var(--bg-surface-raised);max-width:320px;min-height:320px}.theme-dark .bd-addon-store-card{background:var(--bg-surface-raised)}.theme-dark .bd-addon-store-card:hover,.theme-dark .bd-addon-store-card:hover .bd-addon-store-card-author-mask{background-color:var(--bg-surface-overlay-tmp)}.full-motion .bd-addon-store-card{transition:box-shadow .2s ease-out,transform .2s ease-out,background .2s ease-out,opacity .2s ease-in}.full-motion .bd-addon-store-card:hover{transform:translateY(-1px);box-shadow:var(--elevation-high)}.bd-addon-store-card-author{position:absolute;bottom:-21px;left:12px}.bd-addon-store-card-author-mask{padding:4px;background-color:var(--bg-surface-raised)}.theme-dark .bd-addon-store-card-author-mask{background-color:var(--bg-surface-raised)}.full-motion .bd-addon-store-card-author-mask{transition:box-shadow .2s ease-out,transform .2s ease-out,background .2s ease-out}.bd-addon-store-card-info{display:flex;align-items:center;gap:16px;margin-bottom:8px}.bd-addon-store-card-actions{display:flex;gap:8px;align-items:center}.bd-addon-store-card-spacer{flex:1 1 auto}.bd-addon-store-card-downloads,.bd-addon-store-card-likes{display:flex;align-items:center;gap:4px;min-width:0;color:var(--text-default);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-family:var(--font-primary);font-size:12px;line-height:1.3333333333333333;font-weight:400}.bd-addon-store-card-dot{border-radius:50%;width:8px;height:8px;flex-shrink:0;background-color:var(--green-360)}.bd-addon-store-card-downloads .bd-addon-store-card-dot{background-color:var(--primary-300)}.bd-addon-store-card-author-svg{contain:paint}.bd-addon-store-card-author-img{width:100%;height:100%}.bd-addon-store-card-splash{height:143px;position:relative;display:block;overflow:visible;margin-bottom:32px}.bd-addon-store-card-preview{display:block;position:absolute;top:0;left:0;width:100%;height:100%}.bd-addon-store-card-preview-img{width:100%;height:100%;object-fit:cover}.bd-addon-store-card-body{flex:1 1 auto;position:relative;display:flex;flex-direction:column;align-content:stretch;padding:0 16px 16px;overflow:hidden}.bd-addon-store-card-name{display:flex;align-items:center;width:100%;font-weight:600;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--text-strong);font-family:var(--font-display);font-size:16px;line-height:1.25;gap:4px}.bd-addon-store-card-description{color:var(--text-default);overflow:hidden;margin:4px 0 8px;-webkit-line-clamp:4;-webkit-box-orient:vertical;font-family:var(--font-primary);font-size:14px;line-height:1.2857142857142858;font-weight:400;user-select:text}.bd-addon-store-card-tags{margin-bottom:16px;display:flex;flex-wrap:wrap;user-select:none;gap:4px}.bd-addon-store-card-tag{color:var(--interactive-text-default);background:var(--background-mod-subtle);border:1px solid var(--bg-surface-raised);padding:2px 5px;border-radius:8px;transition:border-color .2s linear,color .2s linear;cursor:pointer}.bd-addon-store-card-tag:hover{color:var(--interactive-text-hover)}.bd-addon-store-card-tag-selected,.bd-addon-store-card-tag:hover:active{border-color:var(--brand-500);color:var(--interactive-text-active)}button.bd-addon-store-card-button{color:var(--interactive-text-default)}.bd-addon-store-card-button:hover{color:var(--interactive-text-hover)}.bd-addon-store-card-button:hover:active{color:var(--interactive-text-active)}.bd-addon-store-card .bd-button.bd-button-filled svg{color:var(--interactive-text-hover)}.bd-addon-store-card .bd-button.bd-button-filled.bd-color-red{padding:8px}.bd-addon-store-card-badge{position:absolute;right:8px;top:8px;padding:0 6px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;border-radius:8px;box-sizing:border-box;height:16px;min-width:16px;min-height:16px;color:var(--white);background:var(--red-400);text-align:center;flex:0 0 auto;font-family:var(--font-display);font-size:12px;line-height:1.3333333333333333;font-weight:700;text-transform:uppercase;letter-spacing:.02em;user-select:none}.bd-addon-store{display:grid;grid-template-columns:1fr 1fr;gap:20px clamp(8px,2vw,20px);margin:10px 0}.bd-addon-store-warning{background:var(--info-warning-background);border:1px solid var(--background-feedback-warning);padding:6px;border-radius:6px;color:var(--info-warning-text);display:flex;gap:6px;align-items:center;margin-top:10px}.bd-addon-store-card-loading{padding:4px;border-radius:50%;background-color:var(--bg-surface-raised)}.bd-addon-store-card:last-child:nth-child(odd):not(.bd-addon-store-card-embed){margin-left:calc(50% + 10px)}.bd-addon-title{display:flex;align-items:center}.bd-addon-title[data-showing-store=true]>span:first-child{cursor:pointer}.bd-addon-title[data-showing-store=true]>span:first-child:hover{background:var(--interactive-background-hover)}.bd-addon-title>span{padding:2px 4px;border-radius:3px}.bd-flower-star{color:var(--green-360);display:inline-flex;align-items:center;justify-content:center;overflow:hidden}.bd-addon-settings-host{box-sizing:border-box;flex:1 1 auto;align-self:stretch;width:auto;min-width:0;max-width:none;margin-left:0;margin-right:0}.bd-addon-title>.bd-addon-title-current{display:inline-flex;align-items:center;min-width:0;padding:0}.bd-addon-title>.bd-addon-title-current>svg{flex:none;color:var(--interactive-icon-default, var(--header-secondary))}.bd-addon-title>.bd-addon-title-current>span{padding:2px 4px;border-radius:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bd-addon-title[data-showing-settings=true]>span:first-child{cursor:pointer}.bd-addon-title[data-showing-settings=true]>span:first-child:hover{background:var(--interactive-background-hover)}.bd-addon-settings{display:flex;flex-direction:column;align-items:stretch;gap:28px;width:100%;min-width:0;max-width:none;padding-bottom:32px}.bd-addon-settings-intro{display:flex;flex-direction:column;align-items:flex-start;gap:2px;width:auto;max-width:640px;min-width:0}.bd-addon-settings-heading{display:flex;flex-wrap:wrap;align-items:baseline;gap:8px;color:var(--header-secondary, var(--text-muted));font-size:12px;font-weight:500;line-height:16px}.bd-addon-settings-name{color:var(--header-primary, var(--text-default));font-size:16px;font-weight:700;line-height:20px}.bd-addon-settings-version{color:var(--text-default);font-weight:600}.bd-addon-settings-description{color:var(--text-muted);font-size:13px;line-height:18px;word-break:break-word}.bd-addon-settings-description p{margin:0}.bd-addon-settings-panel,.bd-addon-settings-wrap{width:100%;min-width:0}.theme-dark .bd-social-logo path{fill:#adadad}.theme-light .bd-social-logo path{fill:#b9bbbe}.bd-social-link:hover .bd-social-logo{opacity:1}.bd-social-link:hover .bd-social-logo path:first-of-type{fill:var(--bd-brand)}.bd-button-title{margin-left:10px}.bd-select-wrapper{color:var(--text-default);font-size:13px;display:flex;align-items:center}.bd-select-wrapper+.bd-select-wrapper{margin-left:10px}.bd-select-wrapper label{margin-right:5px}.bd-select{position:relative;cursor:pointer;color:var(--interactive-text-default);display:flex;align-items:center;justify-content:space-between;background-color:var(--input-background-default);border:1px solid var(--input-border-default);border-radius:var(--radius-sm);padding:8px 12px;transition:.15s ease border-color;font-family:var(--font-primary);font-size:16px;font-weight:500;line-height:1.25;text-overflow:ellipsis;white-space:nowrap}.bd-select.bd-select-disabled{cursor:not-allowed;opacity:.5}.bd-select.bd-select-transparent{align-items:flex-start;background:none;border:none;padding:0}.bd-select-arrow{margin-left:10px;color:var(--interactive-text-default)}.bd-select-options{position:fixed;position-anchor:auto;inset-block-start:anchor(end);inset-inline-start:anchor(start);background:var(--background-surface-higher);font-family:var(--font-primary);color:var(--text-default);border-radius:var(--radius-sm);max-height:300px;min-width:anchor-size(width);margin-top:4px;overflow:auto;border:1px solid var(--input-border-default)}.bd-select-option{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;cursor:pointer;white-space:pre}.bd-select-option:hover{background:var(--interactive-background-hover);color:var(--interactive-text-hover)}.bd-select-option.selected{background:var(--interactive-background-selected);color:var(--interactive-text-active)}.bd-select.is-open .bd-select-arrow{transform:rotate(180deg)}.bd-select-options-search:popover-open{display:flex;flex-direction:column;overflow:hidden}.bd-select-options-search .bd-select-list{min-height:0;overflow:auto}.bd-select-list{margin:0;padding:0;list-style:none}.bd-select-search{box-sizing:border-box;width:calc(100% - 8px);height:32px;margin:4px;padding:0 8px;border:none;border-radius:var(--radius-sm);background:var(--input-background-default);color:var(--text-default);font:inherit;font-size:14px}.bd-select-search:focus{outline:none;box-shadow:0 0 0 2px var(--text-link)}.bd-select-option-label{display:flex;align-items:center;gap:8px;min-width:0}.bd-select-option-icon{width:16px;height:16px;flex:none;border-radius:50%;object-fit:cover}.bd-select-check{flex:none;color:var(--brand-500)}.bd-select-values{display:flex;flex:1 1 auto;flex-flow:row nowrap;align-items:center;gap:6px;min-width:0;overflow:hidden}.bd-select-values .bd-select-option-label{display:inline-flex;flex:0 0 auto}.bd-select-empty{padding:8px 12px;color:var(--text-muted)}.bd-select-option.bd-select-option-danger,.bd-select-option.bd-select-option-danger:hover{color:var(--status-danger)}.bd-select.is-empty .bd-select-value{color:var(--text-muted)}.bd-setting-item .bd-select{min-width:200px}.bd-setting-item{display:flex;flex-direction:column;margin-bottom:20px}.bd-setting-header{display:flex;justify-content:space-between;align-items:center}.bd-setting-header label{font-weight:500;overflow:hidden;word-wrap:break-word;font-size:16px;line-height:24px;color:var(--text-strong)}.bd-setting-note{color:var(--text-default);margin-top:4px;font-size:14px;line-height:20px;font-weight:400}.bd-setting-item:not(.inline) .bd-setting-note{margin-bottom:10px}.bd-divider.bd-setting-divider{margin-top:20px}.bd-settings-container{height:auto;overflow:hidden;transition:height 168ms cubic-bezier(.47,0,.745,.715)}.bd-settings-group.collapsed .bd-settings-container{height:0}.bd-settings-group.expanded .bd-settings-container:not(.animating){overflow:visible}.bd-settings-title{justify-content:space-between;color:var(--text-strong, var(--text-default));display:flex;font-weight:600;cursor:default;flex:1}.bd-settings-title:not(.bd-settings-group-title){margin-bottom:20px;font-size:20px;line-height:24px}.bd-settings-group.collapsible .bd-settings-title{display:flex;justify-content:space-between;align-items:center;order:1}.bd-settings-group.collapsible .bd-settings-title:before{content:\"\";background-color:var(--app-frame-border);height:2px;order:2;flex:1;margin:0 10px 0 15px}.bd-settings-group.collapsible .bd-settings-title:after{content:\"\";-webkit-mask:url(data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0idXRmLTgiPz4NCjwhLS0gR2VuZXJhdG9yOiBBZG9iZSBJbGx1c3RyYXRvciAxOS4wLjAsIFNWRyBFeHBvcnQgUGx1Zy1JbiAuIFNWRyBWZXJzaW9uOiA2LjAwIEJ1aWxkIDApICAtLT4NCjxzdmcgdmVyc2lvbj0iMS4xIiBpZD0iQ2FscXVlXzEiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgeG1sbnM6eGxpbms9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGxpbmsiIHg9IjBweCIgeT0iMHB4Ig0KCSB2aWV3Qm94PSItOTUwIDUzMiAxOCAxOCIgc3R5bGU9ImVuYWJsZS1iYWNrZ3JvdW5kOm5ldyAtOTUwIDUzMiAxOCAxODsiIHhtbDpzcGFjZT0icHJlc2VydmUiPg0KPHN0eWxlIHR5cGU9InRleHQvY3NzIj4NCgkuc3Qwe2ZpbGw6bm9uZTt9DQoJLnN0MXtmaWxsOm5vbmU7c3Ryb2tlOiNGRkZGRkY7c3Ryb2tlLXdpZHRoOjEuNTtzdHJva2UtbWl0ZXJsaW1pdDoxMDt9DQo8L3N0eWxlPg0KPHBhdGggY2xhc3M9InN0MCIgZD0iTS05MzIsNTMydjE4aC0xOHYtMThILTkzMnoiLz4NCjxwb2x5bGluZSBjbGFzcz0ic3QxIiBwb2ludHM9Ii05MzYuNiw1MzguOCAtOTQxLDU0My4yIC05NDUuNCw1MzguOCAiLz4NCjwvc3ZnPg0K) center/contain no-repeat;mask:url(data:image/svg+xml;base64,PD94bWwgdmVyc2lvbj0iMS4wIiBlbmNvZGluZz0idXRmLTgiPz4NCjwhLS0gR2VuZXJhdG9yOiBBZG9iZSBJbGx1c3RyYXRvciAxOS4wLjAsIFNWRyBFeHBvcnQgUGx1Zy1JbiAuIFNWRyBWZXJzaW9uOiA2LjAwIEJ1aWxkIDApICAtLT4NCjxzdmcgdmVyc2lvbj0iMS4xIiBpZD0iQ2FscXVlXzEiIHhtbG5zPSJodHRwOi8vd3d3LnczLm9yZy8yMDAwL3N2ZyIgeG1sbnM6eGxpbms9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkveGxpbmsiIHg9IjBweCIgeT0iMHB4Ig0KCSB2aWV3Qm94PSItOTUwIDUzMiAxOCAxOCIgc3R5bGU9ImVuYWJsZS1iYWNrZ3JvdW5kOm5ldyAtOTUwIDUzMiAxOCAxODsiIHhtbDpzcGFjZT0icHJlc2VydmUiPg0KPHN0eWxlIHR5cGU9InRleHQvY3NzIj4NCgkuc3Qwe2ZpbGw6bm9uZTt9DQoJLnN0MXtmaWxsOm5vbmU7c3Ryb2tlOiNGRkZGRkY7c3Ryb2tlLXdpZHRoOjEuNTtzdHJva2UtbWl0ZXJsaW1pdDoxMDt9DQo8L3N0eWxlPg0KPHBhdGggY2xhc3M9InN0MCIgZD0iTS05MzIsNTMydjE4aC0xOHYtMThILTkzMnoiLz4NCjxwb2x5bGluZSBjbGFzcz0ic3QxIiBwb2ludHM9Ii05MzYuNiw1MzguOCAtOTQxLDU0My4yIC05NDUuNCw1MzguOCAiLz4NCjwvc3ZnPg0K) center/contain no-repeat;background:var(--text-default);height:20px;width:20px;display:inline-block;vertical-align:bottom;transition:transform .3s ease;transform:rotate(0);order:3}.bd-settings-group.collapsed .bd-settings-title:after{transition:transform .3s ease;transform:rotate(90deg)}.bd-settings-group~.bd-settings-group .bd-settings-title{margin-top:30px;transition:margin-top 168ms ease}.bd-settings-group.collapsed+.bd-settings-group .bd-settings-title{margin-top:0}.bd-settings-title.bd-settings-group-title{margin-bottom:10px;text-transform:uppercase;font-size:14px;color:var(--interactive-text-default)}.checkbox-item{display:flex}.checkbox-item .checkbox-label{margin-right:8px}.bd-changelog-modal iframe,.bd-changelog-modal video,.bd-changelog-modal img{width:100%;border-radius:5px;outline:none}.bd-changelog-modal code{padding:0 .2em;margin:-.2em 0;border-radius:4px;font-size:85%;line-height:1.125rem;white-space:pre-wrap;background:var(--background-base-lower);border:1px solid var(--background-base-lowest)}.bd-changelog-modal .bd-modal-content{font-size:16px;line-height:20px}.bd-changelog-modal .bd-modal-content .emoji{object-fit:contain;width:22px;height:22px}.bd-changelog-modal .bd-modal-content h1{line-height:20px;font-size:16px}.bd-changelog-modal .bd-modal-content h1,.bd-changelog-modal .bd-modal-content h2,.bd-changelog-modal .bd-modal-content strong{font-weight:700}.bd-changelog-modal .bd-modal-content em,.bd-changelog-modal .bd-modal-content i{font-style:italic}.bd-changelog-modal .bd-modal-content p+p{margin-top:10px}.bd-changelog-modal .bd-modal-content ol{margin:16px 0 16px 16px}.bd-changelog-modal .bd-modal-content ol li{list-style-type:decimal;margin-bottom:8px;margin-left:20px}.bd-changelog-modal .bd-modal-content ul{margin:20px 0 8px 20px}.bd-changelog-modal .bd-modal-content ul ul{margin-top:8px}.bd-changelog-modal .bd-modal-content ul li{position:relative;list-style:none;margin-bottom:8px;user-select:text}.bd-changelog-modal .bd-modal-content ul li:last-child{margin-bottom:0}.bd-changelog-modal .bd-modal-content ul li:before{content:\"\";position:absolute;top:10px;left:-15px;width:6px;height:6px;margin-top:-4px;margin-left:-3px;border-radius:50%;opacity:.3}.bd-changelog-modal .bd-modal-content ul li li:before{top:12px;height:2px;border-radius:0}.bd-changelog-modal .bd-modal-content img,.bd-changelog-modal .bd-modal-content video,.bd-changelog-modal .bd-modal-content iframe{width:100%}.bd-changelog-modal .bd-modal-content iframe{height:346px}.bd-changelog-modal .bd-modal-content a{color:hsl(200,calc(var(--saturation-factor, 1) * 100%),49.4%);transition:.05s;text-decoration:none}.bd-changelog-modal .bd-modal-content a:hover{text-decoration:underline}.theme-dark .bd-changelog-modal .bd-modal-content ol,.theme-dark .bd-changelog-modal .bd-modal-content p,.theme-dark .bd-changelog-modal .bd-modal-content ul li{color:hsl(210,calc(var(--saturation-factor, 1) * 9.3%),78.8%)}.theme-dark .bd-changelog-modal .bd-modal-content ul li:before{background-color:hsl(216,calc(var(--saturation-factor, 1) * 9.8%),90%)}.theme-light .bd-changelog-modal .bd-modal-content ol,.theme-light .bd-changelog-modal .bd-modal-content p,.theme-light .bd-changelog-modal .bd-modal-content ul li{color:hsl(223,calc(var(--saturation-factor, 1) * 5.8%),52.9%)}.theme-light .bd-changelog-modal .bd-modal-content ul li:before{background-color:hsl(223,calc(var(--saturation-factor, 1) * 5.8%),52.9%)}.bd-changelog-title{font-weight:700;font-size:16px;line-height:20px;text-transform:uppercase}.bd-changelog-title{display:flex;align-items:center;margin-top:40px}.bd-changelog-title.bd-changelog-first{margin-top:20px}.bd-changelog-title:after{content:\"\";height:1px;flex:1 1 auto;margin-left:4px;opacity:.6}.bd-changelog-added{color:var(--text-feedback-positive)}.bd-changelog-added:after{background-color:var(--background-feedback-positive)}.bd-changelog-fixed{color:hsl(359,calc(var(--saturation-factor, 1)*87.3%),59.8%)}.bd-changelog-fixed:after{background-color:hsl(359,calc(var(--saturation-factor, 1)*87.3%),59.8%)}.bd-changelog-progress{color:var(--text-feedback-warning)}.bd-changelog-progress:after{background-color:var(--background-feedback-warning)}.bd-changelog-improved{color:hsl(235,calc(var(--saturation-factor, 1)*85.6%),64.7%)}.bd-changelog-improved:after{background-color:hsl(235,calc(var(--saturation-factor, 1)*85.6%),64.7%)}.theme-dark .bd-changelog-improved{color:hsl(235,calc(var(--saturation-factor, 1)*86.1%),77.5%)}.theme-dark .bd-changelog-improved:after{background-color:hsl(235,calc(var(--saturation-factor, 1)*86.1%),77.5%)}.bd-social{opacity:.7;transition:.17s ease opacity}.bd-social:hover{opacity:1}.bd-changelog-modal .bd-social:not(:first-child){margin-left:10px}.bd-checkbox{position:relative;-webkit-user-select:none;-moz-user-select:none;user-select:none;gap:8px;cursor:pointer}.bd-checkbox.bd-checkbox-has-label{flex:1 1 auto;font-size:16px;max-width:100%}.bd-checkbox-input{width:24px;height:24px;cursor:pointer;position:absolute;top:0;left:0;opacity:0;margin:0;padding:0;-webkit-appearance:none;-moz-appearance:none;appearance:none;z-index:1}.bd-checkbox-box{width:24px;height:24px;border-color:var(--primary-400);display:flex;justify-content:center;align-items:center;flex:0 0 auto;border-width:1px;border-style:solid;box-sizing:border-box;border-radius:6px;color:var(--interactive-text-active)}.bd-checkbox-input:checked+.bd-checkbox-box{border-color:var(--bd-brand);background-color:var(--bd-brand)}.bd-checkbox-input:not(:checked)+.bd-checkbox-box>svg{display:none}.bd-checkbox-label{flex:1 1 auto;min-width:0}.bd-checkbox.bd-checkbox-disabled{opacity:.6;cursor:not-allowed}.bd-color-picker-container{display:flex;justify-content:center}.bd-color-picker-container.bd-color-picker-disabled{cursor:not-allowed;opacity:.5}.bd-color-picker-container.bd-color-picker-disabled>.bd-color-picker-controls,.bd-color-picker-container.bd-color-picker-disabled>.bd-color-picker-swatch{pointer-events:none}.bd-color-picker-controls{padding-left:1px;padding-top:2px;display:flex}.bd-color-picker-default{cursor:pointer;width:75px;height:60px;border-radius:4px;margin-right:9px;display:flex;align-items:center;justify-content:center;margin-top:1px}.bd-color-picker-custom{position:relative;display:inline-table}.bd-color-picker-custom svg{position:absolute;top:5px;right:5px;pointer-events:none}.bd-color-picker{outline:none;width:75px;border:none;height:60px;margin-top:1px;border-radius:4px;cursor:pointer}.bd-color-picker::-webkit-color-swatch{border:none}.bd-color-picker-swatch{display:flex;flex-wrap:wrap;align-content:flex-start;margin-left:5px!important;max-width:330px}.bd-color-picker-swatch-item{cursor:pointer;border-radius:4px;width:15px;height:15px;margin:4px;display:flex;align-items:center;justify-content:center}.bd-setting-item.inline .bd-color-picker-swatch{max-width:220px;margin-top:1px}.bd-setting-item.inline .bd-color-picker-default,.bd-setting-item.inline .bd-color-picker{width:50px;height:40px}.bd-setting-item.inline .bd-color-picker-swatch-item{height:18px;width:18px;margin:2px}.bd-error-boundary{display:flex;flex-wrap:wrap;align-items:center;gap:12px 16px;padding:12px 16px;border:1px solid var(--status-danger);border-radius:8px;background-color:color-mix(in oklab,var(--status-danger) 8%,transparent)}.bd-error-boundary-actions{display:flex;flex:1 0 auto;flex-direction:column;gap:8px;min-width:140px}.bd-error-boundary-content{display:flex;flex:999 1 320px;flex-direction:column;gap:2px;min-width:0}.bd-error-boundary-description{align-self:flex-start;margin:0 -4px;padding:0 4px;border:none;border-radius:4px;outline:none;background:none;font-family:inherit;font-weight:inherit;text-align:start;cursor:pointer}.bd-error-boundary-description:focus-visible{box-shadow:0 0 0 2px var(--border-focus)}.bd-error-boundary-details{margin-top:4px;overflow-wrap:anywhere;color:var(--text-muted);font-family:var(--font-code);font-size:12px;white-space:pre-wrap;user-select:text}.bd-error-boundary-mini{display:inline-flex;color:var(--status-danger);vertical-align:text-bottom}.bd-error-boundary-small{display:inline-flex;align-items:center;gap:4px;color:var(--text-default);font-size:inherit;line-height:inherit;vertical-align:text-bottom}.bd-error-boundary-small svg{flex-shrink:0;color:var(--status-danger)}.bd-error-modal-header{flex-direction:column;align-items:flex-start}.bd-addon-errors{margin-top:16px}.bd-addon-error{position:relative;border-radius:5px;padding:0;margin-bottom:16px;background:var(--deprecated-card-editable-bg);border:1px solid}.theme-dark .bd-addon-error{border-color:var(--background-base-lower)}.theme-light .bd-addon-error{border-color:var(--background-base-lowest)}.bd-addon-error-header{display:flex;align-items:center;border-radius:5px;padding:20px 16px;cursor:pointer;outline:none}.bd-addon-error-header:focus-visible{box-shadow:0 0 0 4px var(--border-focus)}.bd-addon-error-icon{display:flex;align-items:center;justify-content:center;align-self:flex-start;background-color:var(--background-base-lowest);width:48px;height:48px;border-radius:50%;margin-right:10px}.bd-addon-error-icon svg{color:var(--interactive-text-default);width:24px!important;height:24px!important}.bd-addon-error-expander{transform:none;color:var(--interactive-text-default);transition:transform .2s ease}.bd-addon-error-expander,.bd-addon-error-icon{flex:0 0 auto}.bd-addon-error[open] .bd-addon-error-expander{transform:rotate(90deg)}.bd-addon-error-header-inner{display:flex;flex-direction:column;flex:1 1 auto}.bd-addon-error-body{padding:0 16px 24px}.bd-addon-error-body .bd-divider{margin-bottom:24px}.bd-addon-error-stack code{user-select:text;font-size:.875rem;line-height:1.125rem;text-indent:0;white-space:pre-wrap;scrollbar-width:thin;scrollbar-color:var(--background-base-lowest) var(--background-base-lower);background:var(--background-base-lower);border:1px solid var(--background-base-lowest)}.bd-addon-error-stack pre{position:relative}.bd-addon-error-stack pre [class*=codeActions]{position:absolute;display:none;right:4px;top:8px;color:var(--text-default)}.bd-addon-error-stack pre:hover [class*=codeActions]{display:block}.bd-addon-error-details{display:flex;flex-grow:0;justify-content:flex-start;margin-top:4px}.bd-addon-error-details-icon{margin-right:4px;color:var(--interactive-text-default)}.bd-file-input-wrap{display:flex;align-items:center;gap:5px;position:relative;min-width:250px;box-sizing:border-box;border-radius:var(--radius-sm);background-color:var(--input-background-default);border:1px solid var(--input-border-default);padding:0 4px;height:40px}.bd-file-input-wrap:hover{border-color:var(--bd-brand)}.bd-setting-item.inline .bd-file-input-wrap{max-width:300px}.bd-file-input{flex:1;outline:none;color:var(--text-default);font-size:16px;font-weight:600;width:100%;cursor:pointer}.bd-file-input::-webkit-file-upload-button{height:0;width:0;padding:0!important;margin:0;visibility:hidden;user-select:none;pointer-events:none}.bd-file-input-wrap .bd-file-input-browse{padding:7px 16px}.bd-file-input-wrap .bd-file-input-clear{margin-left:5px;opacity:.5;padding-right:4px!important}.bd-file-input-wrap .bd-file-input-clear:hover{opacity:1}.bd-file-input-wrap .bd-file-input-clear svg{width:18px!important;height:18px!important}.bd-file-input-wrap.bd-file-input-disabled{cursor:not-allowed;opacity:.5}.bd-file-input-wrap.bd-file-input-disabled .bd-file-input-browse,.bd-file-input-wrap.bd-file-input-disabled .bd-file-input,.bd-file-input-wrap.bd-file-input-disabled .bd-file-input-clear{pointer-events:none}.bd-flex{display:flex}.bd-flex-align-start{align-items:flex-start}.bd-flex-align-end{align-items:flex-end}.bd-flex-align-center{align-items:center}.bd-flex-align-stretch{align-items:stretch}.bd-flex-align-baseline{align-items:baseline}.bd-flex-justify-start{justify-content:flex-start}.bd-flex-justify-end{justify-content:flex-end}.bd-flex-justify-center{justify-content:center}.bd-flex-justify-around{justify-content:space-around}.bd-flex-justify-between{justify-content:space-between}.bd-flex-no-wrap{flex-wrap:nowrap}.bd-flex-wrap{flex-wrap:wrap}.bd-flex-wrap-reverse{flex-wrap:wrap-reverse}.bd-flex-horizontal{flex-direction:row}.bd-flex-reverse{flex-direction:row-reverse}.bd-flex-vertical{flex-direction:column}.spacer-2upayl{flex:1;overflow:hidden}.bd-flex-horizontal>.spacer-2upayl,.bd-flex-reverse>.spacer-2upayl,.bd-flex-vertical>.spacer-2upayl{min-height:1px}.bd-flex-horizontal>.bd-flex,.bd-flex-horizontal>.bd-flex-child{margin-left:10px;margin-right:10px}.bd-flex-horizontal>.bd-flex:first-child,.bd-flex-horizontal>.bd-flex-child:first-child{margin-left:0}.bd-flex-horizontal>.bd-flex:last-child,.bd-flex-horizontal>.bd-flex-child:last-child{margin-right:0}.bd-flex-reverse>.bd-flex,.bd-flex-reverse>.bd-flex-child{margin-left:10px;margin-right:10px}.bd-flex-reverse>.bd-flex:first-child,.bd-flex-reverse>.bd-flex-child:first-child{margin-right:0}.bd-flex-reverse>.bd-flex:last-child,.bd-flex-reverse>.bd-flex-child:last-child{margin-left:0}@keyframes open-window{0%{transform:scale(.9)}to{transform:none}}.floating-window{animation:open-window .2s ease;min-width:200px;min-height:300px;box-shadow:0 2px 10px #0003;display:flex;flex-direction:column;-webkit-app-region:no-drag;position:fixed;z-index:1002;box-sizing:border-box}.floating-window.modal-open{z-index:999}.floating-window.resizable{overflow:auto;resize:both;padding-bottom:10px;background:var(--bd-editor-background, var(--background-base-lowest))}.floating-window-titlebar{width:100%;height:28px;display:flex;justify-content:space-between;align-items:center;color:#fff;background:var( --background-base-lowest )}.floating-window-content{display:flex;flex-direction:column;background:var(--bd-editor-background, var(--background-base-lower));color:#fff;flex:1;overflow:hidden}.floating-window-titlebar .title{font-size:.85em;font-weight:600;color:var(--text-default);flex:1;padding:0 8px}.floating-window-buttons{display:flex}.floating-window-buttons .button{cursor:pointer;height:28px;width:30px;display:flex;align-items:center;justify-content:center;color:var(--interactive-text-default)}.floating-window-buttons .button svg,.floating-window-buttons .button .fill{fill:currentColor}.floating-window-buttons .maximize-button:hover{background:var(--interactive-background-hover)}.floating-window-buttons .maximize-button:active{background:var(--interactive-background-active)}.floating-window-buttons .close-button:hover{background:#f04747;color:#fff}.floating-window-content #bd-editor-panel{display:flex;flex-direction:column;flex:1;height:100%;overflow:hidden}.editor-wrapper{position:relative}.floating-window .editor-wrapper{flex:1;overflow:hidden}.floating-window .editor{height:auto;flex:1}.floating-window #bd-editor-controls{z-index:10;height:auto;background:var(--background-base-lower);border:none;box-shadow:var(--elevation-low)}#floating-editor-window{min-width:340px;min-height:280px;max-height:900px;max-width:750px}.floating-addon-window{min-width:535px;min-height:605px;max-height:90%;max-width:90%}.bd-editor-footer{color:var(--bd-editor-foreground);border-top:1px solid var(--bd-editor-divider);display:flex;justify-content:space-between;align-items:center}.bd-editor-footer-left,.bd-editor-footer-right{display:flex}.bd-editor-footer-item{align-items:center;cursor:pointer;display:flex;height:100%;outline-width:0;overflow:hidden;padding:0 5px;text-overflow:ellipsis;white-space:pre;margin-left:3px;margin-right:3px;line-height:22px;font-variant-numeric:tabular-nums;font-size:12px}.bd-editor-problems{position:absolute;overflow:hidden scroll;left:0;top:0;height:100%;width:100%;background:var(--bd-editor-background, var(--background-base-lowest));z-index:5}.bd-editor-problem{color:var(--bd-editor-foreground, var(--text-default));display:inline-flex;gap:8px;padding:3px 4px 0}.bd-editor-problem.bd-editor-severity-8 svg{color:var(--background-feedback-critical)}.bd-editor-problem.bd-editor-severity-4 svg{color:var(--background-feedback-info)}.bd-editor-problem.bd-editor-severity-2 svg,.bd-editor-problem.bd-editor-severity-1 svg{color:var(--background-feedback-info)}.bd-editor-problem>:nth-child(2)~span{opacity:.7}.bd-editor-no-problems{color:var(--bd-editor-foreground, var(--text-default));padding:4px}.bd-editor-footer-right .codicon{align-items:center;cursor:pointer;display:flex;height:100%;outline-width:0;overflow:hidden;text-overflow:ellipsis;white-space:pre;padding:0 3px}.bd-install-modal-guild{--guild-size: 32px;border-radius:6px;width:var(--guild-size);height:var(--guild-size);display:flex;align-items:center;justify-content:center;background-color:var(--background-base-low);transition:background-color .15s ease-out,color .15s ease-out;overflow:hidden;position:relative;font-weight:500;line-height:1.2em;white-space:nowrap}.bd-install-modal-guild img{width:var(--guild-size);height:var(--guild-size)}.bd-install-modal-item:hover .bd-install-modal-guild{color:var(--white);background-color:var(--background-brand)}.bd-install-modal-header{margin:0 20px;align-items:center;gap:8px;display:flex}.bd-install-modal-items{margin:20px;background:var(--background-base-lower);padding:12px;border-radius:8px}.bd-install-modal-item{padding:12px;color:var(--text-default);gap:12px}.bd-install-modal-items>.bd-install-modal-item:not(:last-child){border-bottom:1px solid var(--border-subtle)}.bd-install-modal-item-leading{max-width:24px;min-width:24px;display:flex}.bd-install-modal-item-trailing{display:flex}.bd-install-modal-item-content{width:100%}.bd-install-modal-clickable{cursor:pointer;border-radius:3px;background-color:transparent;transition:background-color ease .1s}.bd-install-modal-clickable:hover{color:var(--interactive-text-hover);background:var(--bg-overlay-hover, var(--interactive-background-hover))}.bd-install-modal-author-svg{contain:paint}.bd-install-modal-author-img{width:100%;height:100%}.bd-install-modal-splash{height:197px;position:relative;display:block;overflow:visible;margin-bottom:32px}.bd-install-modal-preview{display:block;position:absolute;top:0;left:0;width:100%;height:100%}.bd-install-modal-preview-img{width:100%;height:100%;object-fit:cover;border-radius:3px 3px 0 0}.bd-install-modal-author{position:absolute;bottom:-21px;left:12px}.bd-install-modal-author-mask{padding:4px;background-color:var(--background-base-low)}.bd-keybind-wrap{display:flex;align-items:center;gap:5px;position:relative;min-width:250px;box-sizing:border-box;border-radius:var(--radius-sm);background-color:var(--input-background-default);border:1px solid var(--input-border-default);padding:0 4px;height:40px;cursor:pointer}.bd-keybind-wrap.bd-keybind-disabled{cursor:not-allowed;opacity:.5}.bd-keybind-wrap.bd-keybind-disabled .bd-keybind-record,.bd-keybind-wrap.bd-keybind-disabled .bd-keybind-clear,.bd-keybind-wrap.bd-keybind-disabled .bd-keybind-input{pointer-events:none}.bd-keybind-wrap input{flex:1;outline:none;border:none;pointer-events:none;color:var(--text-default);background:none;font-size:16px;text-transform:uppercase;font-weight:600}.bd-keybind-wrap input::placeholder{text-transform:capitalize}.bd-keybind-wrap.recording,.bd-keybind-wrap:not(.bd-keybind-disabled):hover{border-color:hsl(var(--red-400-hsl)/.3)}.bd-keybind-wrap.recording{box-shadow:0 0 6px hsl(var(--red-400-hsl)/.3)}.bd-keybind-wrap.recording input{color:var(--status-danger)}.bd-keybind-wrap .bd-keybind-record{padding:3px 8px}.bd-keybind-wrap .bd-keybind-record.bd-button-color-red svg{color:var(--interactive-text-active)}.bd-keybind-clear{margin-left:5px;opacity:.5;padding-right:4px!important}.bd-keybind-clear:hover{opacity:1}.bd-keybind-clear svg{width:18px!important;height:18px!important}.bd-modal-wrapper{position:absolute;z-index:1000;width:100vw;height:100vh}.bd-backdrop{width:100%;height:100%;background:#0009;position:absolute}.bd-modal{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:33%}.bd-modal-inner{background:var(--background-base-low);border-radius:var(--radius-md);overflow:hidden;animation:bd-modal-open ease-out;animation-duration:.3s}.bd-modal-wrapper.closing .bd-modal-inner{animation:bd-modal-close ease-in;animation-duration:.3s}.bd-modal .footer{display:flex;justify-content:flex-end;padding:15px;background:var(--background-base-lower)}.bd-modal-body{padding:0 15px 20px}.bd-modal .header{padding:15px}.bd-modal .title{font-size:22px;color:#fff;font-weight:600}.bd-modal-body{color:#fff}.bd-modal .footer .bd-button{min-width:80px;height:38px}@keyframes bd-modal-close{to{transform:scale(.7)}}@keyframes bd-modal-open{0%{transform:scale(.7)}}.bd-modal-root{display:flex;flex-direction:column;background-color:var(--modal-background);border-radius:var(--radius-md);border:1px solid var(--border-normal);pointer-events:all;position:relative;max-height:100%;color:var(--custom-message-content-color,var(--text-default))}.bd-close-button{height:26px;padding:4px;transition:opacity .2s ease-in-out;opacity:.5;cursor:pointer;border-radius:3px;color:var(--interactive-text-default);box-sizing:content-box}.bd-close-button:hover{opacity:1;color:var(--interactive-text-hover)}.bd-modal-small{width:440px;max-height:720px;min-height:200px}.bd-modal-standard{font-size:13px;white-space:pre-wrap;word-wrap:break-word;width:490px;max-height:min(800px,60vh)}.bd-modal-medium{width:600px;max-height:min(800px,60vh);min-height:400px}.bd-modal-large{width:800px;max-height:min(960px,70vh);min-height:400px}.bd-addon-modal{min-height:0}.bd-modal-header,.bd-modal-footer{position:relative;flex:0 0 auto;padding:16px;z-index:1;overflow-x:hidden}.bd-modal-header{border-radius:var(--radius-md) var(--radius-md) 0 0;padding:var(--space-10);transition:box-shadow .1s ease-out;word-wrap:break-word}.bd-modal-footer{border-radius:0 0 var(--radius-md) var(--radius-md);background-color:var(--modal-footer-background);overflow:hidden}.bd-modal-content{position:relative;padding:var(--space-10);z-index:0;border-radius:var(--radius-md) var(--radius-md) 0 0;padding-left:16px;overflow-x:hidden;font-size:16px;line-height:20px;overflow:hidden scroll;padding-right:8px;color:var(--text-default)}.bd-modal-backdrop{position:fixed;top:0;right:var(--devtools-sidebar-width, 0);bottom:0;left:0;transform:translateZ(0);pointer-events:all}#bd-modal-container{position:absolute;top:0;left:0;right:var(--devtools-sidebar-width, 0);bottom:0;background:none!important;pointer-events:none;z-index:1002}.bd-modal-layer{position:absolute;inset:0}.bd-modal-layer{-webkit-box-align:center;-ms-flex-align:center;align-items:center;display:box;display:flexbox;display:flex;-webkit-box-pack:center;-ms-flex-pack:center;justify-content:center;-webkit-box-orient:vertical;-webkit-box-direction:normal;flex-direction:column;min-height:0;padding-top:40px;padding-bottom:40px}.bd-modal-notice-story{background:var(--background-surface-high);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);contain:layout;container-type:inline-size;padding:var(--space-24)}.bd-modal-notice-story-container-inner{display:flex;min-height:0;opacity:1;overflow:hidden;transition-delay:var(--expand-structural-duration);transition-duration:var(--expand-fade-duration);transition-property:opacity;transition-timing-function:var(--expand-easing-function)}.bd-modal-notice-story-container{margin-top:var(--space-16, --space-16);border-radius:var(--radius-sm);box-sizing:border-box;display:grid;font-weight:500;grid-template-rows:1fr;padding:8px;transition-delay:0s,0s,0s,0s,0s;transition-duration:var(--expand-structural-duration),var(--expand-structural-duration),var(--expand-structural-duration),var(--expand-structural-duration),0s;transition-property:grid-template-rows,padding-bottom,padding-top,border-width,visibility;transition-timing-function:var(--expand-easing-function);visibility:visible;width:100%}.bd-modal-notice-info{background:var(--background-feedback-info);border:1px solid var(--icon-feedback-info);color:var(--text-feedback-info)}.bd-modal-notice-warning{background:var(--background-feedback-warning);border:1px solid var(--icon-feedback-warning);color:var(--text-feedback-warning)}.bd-modal-notice-critical{background:var(--background-feedback-critical);border:1px solid var(--icon-feedback-critical);color:var(--text-feedback-critical)}.bd-modal-notice-positive{background:var(--background-feedback-positive);border:1px solid var(--icon-feedback-positive);color:var(--text-feedback-positive)}.bd-modal-icon-holder{display:flex;padding:var(--space-4)}.bd-modal-footer-buttons{gap:var(--space-8);padding:var(--space-0)}.bd-checkbox-note-group{display:flex;padding:var(--space-16)}.bd-notice-success{--color: #3BA55D}.bd-notice-error{--color: #ED4245}.bd-notice-info{--color: #4A8FE1}.bd-notice-warning{--color: #FAA81A}.bd-notice-closing{transition:height .4s ease;height:0!important}@keyframes bd-open-notice{0%{height:0}}#bd-notices{grid-area:notice}.bd-notice{animation:bd-open-notice .4s ease;overflow:hidden;height:36px;font-size:14px;line-height:36px;font-weight:500;text-align:center;position:relative;padding-left:4px;padding-right:28px;z-index:101;flex-shrink:0;flex-grow:0;box-shadow:var(--elevation-low);color:#fff;background:var(--color, var(--brand-experiment-600, #3C45A5))}.bd-notice:first-child{border-radius:8px 0 0}.bd-notice-close{position:absolute;top:0;right:0;width:36px;height:36px;background:url(https://discord.com/assets/7731c77d99babca1a8faec204d98c380.svg) no-repeat;background-position:50% 55%;background-size:10px 10px;opacity:.5;transition:opacity .2s;cursor:pointer;-webkit-app-region:no-drag}.bd-notice-button{font-size:14px;font-weight:500;position:relative;top:6px;border:1px solid;color:#fff;border-radius:3px;height:24px;padding:0 10px;box-sizing:border-box;display:inline-block;vertical-align:top;margin-left:10px;line-height:22px;transition:background-color .2s ease,color .2s ease,border-color .2s ease;-webkit-app-region:no-drag;border-color:#fff;background:transparent}.bd-notice-button:hover{color:var(--color, var(--background-mobile-secondary));background:#fff}.bd-notice-close:hover{opacity:1}#bd-notifications-root{position:fixed;display:flex;padding:16px;z-index:9999;pointer-events:none;gap:20px}.bd-notification-container{position:fixed;display:flex;flex-direction:column;gap:8px;z-index:3002}.bd-notification{pointer-events:auto;background-color:var(--card-background-default);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);box-shadow:var(--shadow-medium);display:flex;flex-direction:column;position:relative;width:350px}.bd-notification-top-left{top:16px;left:16px;flex-direction:column}.bd-notification-top-right{top:16px;right:16px;flex-direction:column}.bd-notification-bottom-right{bottom:16px;right:16px;flex-direction:column-reverse}.bd-notification-bottom-left{bottom:16px;left:16px;flex-direction:column-reverse}.bd-notification-content{border-radius:8px 8px 0 0;display:flex;flex-direction:column;padding:16px 40px 0 16px}.bd-notification-icon{filter:saturate(var(--saturation-factor, 1));margin-right:6px;flex-shrink:0;color:var(--text-default)}.bd-notification-topbar{display:inline-flex;justify-content:space-between;align-items:center;align-content:center;font-size:16px;font-weight:700;padding:10px 10px 0;margin-left:3px}.bd-notification-header{display:flex;align-items:flex-start}.bd-notification-body{margin-top:4px}.bd-notification-title{color:var(--text-default);font-family:var(--font-display);font-size:16px;font-weight:600;line-height:1.25;flex:1;word-wrap:break-word;word-break:break-word;overflow-wrap:break-word}.bd-notification-content-text{color:var(--text-default);font-family:var(--font-display);font-size:14px;font-weight:400;line-height:1.2857142857142858;word-wrap:break-word;word-break:break-word;overflow-wrap:break-word}.bd-notification-close{color:var(--interactive-text-default);cursor:pointer;opacity:.5;position:absolute;right:12px;top:12px;padding:10px;margin:-10px}.bd-notification-close:hover{color:var(--interactive-text-hover)}.bd-notification-updates-list{margin-top:8px;margin-bottom:0}.bd-notification-footer{background-color:var(--card-background-default);border-radius:0 0 8px 8px;display:flex;flex-wrap:wrap;gap:8px;padding:10px 16px 0}.bd-notification-footer button{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bd-notification-action{background-color:var(--control-secondary-background-default);color:var(--control-secondary-text-default);border:none;border-radius:8px;padding:8px 16px;font-size:14px;cursor:pointer;transition:background-color .2s ease-in-out;white-space:nowrap;flex:1 1 auto!important;width:auto!important;min-width:0!important;max-width:none!important}.bd-notification-action:hover{background-color:var(--control-secondary-background-hover)}.bd-notification-progress{height:4px;transition:width .1s linear;border-bottom-left-radius:12px;border-bottom-right-radius:12px;margin-top:14px}.bd-notification-enter{animation:slide-in .5s ease-out forwards}.bd-notification-exit{animation:slide-out .5s ease-in forwards}@keyframes slide-in{0%{opacity:0;transform:translate(100%)}to{opacity:1;transform:translate(0)}}@keyframes slide-out{0%{opacity:1;transform:translate(0)}to{opacity:0;transform:translate(100%)}}.bd-container{background:var(--background-base-lower);border:3px solid var(--brand-500);border-radius:8px;color:var(--text-default);position:relative;width:500px;height:300px;margin:50px auto}.bd-container-disabled{background:var(--background-base-lower);border:3px solid var(--red-400);border-radius:8px;color:var(--text-default);position:relative;width:500px;height:300px;margin:50px auto}.position-wrapper{width:500px}.bd-box{background-color:var(--primary-400);border-radius:3px;width:150px;height:80px;margin:6px;position:absolute;cursor:pointer;transition:background-color .3s}.bd-box:hover{background-color:var(--brand-500);opacity:.8}.bd-box.selected{background-color:var(--brand-500)}.bd-box-disabled{background-color:var(--primary-400);border-radius:3px;width:150px;height:80px;margin:6px;position:absolute;cursor:not-allowed!important;opacity:.5;transition:background-color .3s}.bd-box-disabled:hover{background-color:var(--brand-500);opacity:.8}.bd-box-disabled.selected{background-color:var(--brand-500)}.bd-center-svg{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:100px;height:100px}.top-left{top:0;left:0}.top-right{top:0;right:0}.bottom-left{bottom:0;left:0}.bottom-right{bottom:0;right:0}.bd-center-text{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);text-align:center}.bd-text{margin:0;color:var(--text-default)}.bd-p{margin:10px 0 0;color:var(--text-default)}.bd-number-input-wrapper{display:flex}.bd-number-input::-webkit-inner-spin-button,.bd-number-input::-webkit-outer-spin-button{display:none}.bd-number-input{box-sizing:border-box;padding:8px 12px;background-color:var(--input-background-default);border:1px solid var(--input-border-default);color:var(--text-default);text-align:center;font-size:16px}.bd-number-input:focus-within{border-color:var(--bd-brand)}.bd-number-input:not([min][max]){width:65px}.bd-button.bd-number-input-decrement{border-right:unset;border-radius:var(--radius-sm) 0 0 var(--radius-sm)}.bd-button.bd-number-input-increment{border-left:unset;border-radius:0 var(--radius-sm) var(--radius-sm) 0}.bd-number-input-wrapper.bd-number-input-disabled{cursor:not-allowed;opacity:.5}.bd-number-input-wrapper.bd-number-input-disabled .bd-number-input,.bd-number-input-wrapper.bd-number-input-disabled .bd-button.bd-number-input-decrement,.bd-number-input-wrapper.bd-number-input-disabled .bd-button.bd-number-input-increment{pointer-events:none}.bd-paginator{display:flex;align-items:center;margin:auto;justify-content:space-between}.bd-paginator-bubbles{display:flex;align-items:center;justify-content:center}.bd-paginator-back,.bd-paginator-next{padding:0 12px 0 8px}.bd-paginator-back,.bd-paginator-next,.bd-paginator-bubble{font-weight:600;box-sizing:border-box;display:flex;align-items:center;justify-content:center;height:28px;min-height:28px;width:min-content;min-width:28px;padding:6px;margin:4px;color:var(--text-strong)}.bd-paginator-back:hover,.bd-paginator-next:hover{color:var(--interactive-text-hover);background-color:var(--background-base-lower)}.bd-paginator-bubble:where([data-selected=true],:hover){color:var(--white-500);background-color:var(--brand-500)}.bd-paginator-bubble{min-width:28px;border-radius:14px;cursor:pointer}.bd-radio-group{min-width:300px}.bd-radio-option{display:flex;gap:8px;align-items:center;border-left:3px solid transparent;padding:12px 16px;margin-bottom:4px;cursor:pointer;user-select:none;border-radius:var(--radius-sm);color:var(--text-primary)}.bd-radio-group.bd-radio-disabled{cursor:not-allowed;opacity:.5}.bd-radio-group.bd-radio-disabled .bd-radio-option{pointer-events:none}.bd-radio-option:hover{background-color:var(--background-mod-subtle);color:var(--interactive-text-hover)}.bd-radio-option.bd-radio-selected{background-color:var(--background-mod-subtle);color:var(--interactive-text-active)}.bd-radio-option input{position:absolute;opacity:0;cursor:pointer;height:0;width:0}.bd-radio-indicator{border-radius:50%}.bd-radio-icon{stroke:var(--checkbox-border-default)}.bd-radio-selected .bd-radio-icon{stroke:var(--bd-brand);fill:var(--bd-brand)}.bd-radio-label-wrap{display:flex;flex-direction:column}.bd-radio-label{font-family:var(--font-primary);font-size:16px;line-height:20px;font-weight:500}.bd-radio-description{font-family:var(--font-primary);font-size:14px;line-height:18px;font-weight:400}.bd-scroller-base{position:relative;box-sizing:border-box;min-height:0;flex:1 1 auto}@supports not selector(::-webkit-scrollbar){.bd-scroller-thin{scrollbar-width:thin;scrollbar-color:var(--scrollbar-thin-thumb) var(--scrollbar-thin-track)}}.bd-scroller-thin::-webkit-scrollbar-track{border-color:var(--scrollbar-thin-track);background-color:var(--scrollbar-thin-track);border:2px solid var(--scrollbar-thin-track)}.bd-scroller-thin::-webkit-scrollbar{width:8px;height:8px}.bd-scroller-thin::-webkit-scrollbar-corner{background-color:transparent}.bd-scroller-thin::-webkit-scrollbar-thumb{background-clip:padding-box;border:2px solid transparent;border-radius:4px;background-color:var(--scrollbar-thin-thumb);min-height:40px}.bd-sidebar-header{display:flex;justify-content:space-between;align-items:center}.bd-sidebar-header h2{padding:6px 10px;box-sizing:border-box;color:#96989d;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;flex-shrink:0;display:flex;font-weight:700;text-transform:uppercase;letter-spacing:.02em;font-size:12px}.bd-sidebar-header .bd-changelog-button{height:16px;padding:0}.bd-sidebar-header .bd-icon{cursor:pointer;color:var(--interactive-text-default)}.bd-sidebar-header .bd-changelog-button:hover .bd-icon{color:var(--interactive-text-hover)}.bd-setting-item:not(.inline) .bd-slider-wrap{margin-top:10px}.bd-slider-wrap{display:flex;flex-direction:column;justify-content:center;color:var(--text-default);align-items:center;position:relative;margin:0 10px}.bd-slider-wrap.bd-slider-markers{padding-bottom:10px;margin-bottom:10px}.bd-slider-wrap.bd-slider-disabled{cursor:not-allowed;opacity:.5}.bd-slider-wrap.bd-slider-disabled>.bd-slider-input,.bd-slider-wrap.bd-slider-disabled>.bd-slider-label,.bd-slider-wrap.bd-slider-disabled>.bd-slider-track,.bd-slider-wrap.bd-slider-disabled>.bd-slider-marker-container,.bd-slider-wrap.bd-slider-disabled>.bd-slider-input::-webkit-slider-thumb{pointer-events:none}.bd-slider-label{background:#000;font-weight:700;padding:5px 7px;border-radius:5px;opacity:0;pointer-events:none;position:absolute;top:-45px}.bd-slider-input:hover+.bd-slider-label{opacity:1}.bd-slider-input{appearance:none;outline:none;pointer-events:none;position:absolute;background:none;width:100%;z-index:2}.bd-slider-input::-webkit-slider-thumb{appearance:none;width:10px;height:24px;top:50%;border-radius:3px;background-color:hsl(0,calc(var(--saturation-factor, 1)*0%),100%);border:1px solid hsl(210,calc(var(--saturation-factor, 1)*2.9%),86.7%);-webkit-box-shadow:0 3px 1px 0 hsla(0,calc(var(--saturation-factor, 1)*0%),0%,.05),0 2px 2px 0 hsla(0,calc(var(--saturation-factor, 1)*0%),0%,.1),0 3px 3px 0 hsla(0,calc(var(--saturation-factor, 1)*0%),0%,.05);box-shadow:0 3px 1px hsla(0,calc(var(--saturation-factor, 1)*0%),0%,.05),0 2px 2px hsla(0,calc(var(--saturation-factor, 1)*0%),0%,.1),0 3px 3px hsla(0,calc(var(--saturation-factor, 1)*0%),0%,.05);cursor:ew-resize;pointer-events:all}.bd-slider-track{height:8px;min-width:350px;border-radius:5px;background:hsl(217,calc(var(--saturation-factor, 1)*7.6%),33.5%);transition:opacity .2s;background-image:linear-gradient(var(--bd-brand),var(--bd-brand));background-size:70% 100%;background-repeat:no-repeat;cursor:pointer;width:100%;z-index:1}.bd-slider-marker-container{display:flex;width:98%;justify-content:space-between;position:absolute;bottom:0}.bd-slider-marker{position:absolute;transform:translate(-50%);font-size:12px;cursor:pointer}.bd-slider-marker:before{content:\"\";position:absolute;width:2px;height:24px;background:#fff3;top:-26px;left:calc(50% - 1px);z-index:-1}.bd-setting-item.inline:first-child:has(.bd-slider-wrap){padding-top:50px}.bd-switch{position:relative;transition:.25s cubic-bezier(0,.3,.7,1) filter,.25s cubic-bezier(0,.3,.7,1) opacity}.bd-switch-body{--switch-color: rgb(114, 118, 125);--symbol1path: path(\"M5.13231 6.72963L6.7233 5.13864L14.855 13.2704L13.264 14.8614L5.13231 6.72963Z\");--symbol2path: path(\"M13.2704 5.13864L14.8614 6.72963L6.72963 14.8614L5.13864 13.2704L13.2704 5.13864Z\");border-radius:14px;width:40px;height:24px;background-color:var(--switch-color);transition:.25s cubic-bezier(0,.3,.7,1) background-color;position:relative}.bd-switch input:active+.bd-switch-body{--switch-color: var(--bd-brand)}.bd-switch input:checked+.bd-switch-body{--switch-color: var(--bd-brand);--symbol1path: path(\"M7.89561 14.8538L6.30462 13.2629L14.3099 5.25755L15.9009 6.84854L7.89561 14.8538Z\");--symbol2path: path(\"M4.08643 11.0903L5.67742 9.49929L9.4485 13.2704L7.85751 14.8614L4.08643 11.0903Z\")}.full-motion .bd-switch input:active+.bd-switch-body{--symbol1path: path(\"M6.56666 11.0013L6.56666 8.96683L13.5667 8.96683L13.5667 11.0013L6.56666 11.0013Z\");--symbol2path: path(\"M13.5582 8.96683L13.5582 11.0013L6.56192 11.0013L6.56192 8.96683L13.5582 8.96683Z\")}.bd-switch input:checked:active+.bd-switch-body{--switch-color: var(--bd-brand)}.full-motion .bd-switch input:checked:active+.bd-switch-body{--symbol1path: path(\"M6.56666 11.0013L6.56666 8.96683L13.5667 8.96683L13.5667 11.0013L6.56666 11.0013Z\");--symbol2path: path(\"M13.5582 8.96683L13.5582 11.0013L6.56192 11.0013L6.56192 8.96683L13.5582 8.96683Z\")}.bd-switch .bd-switch-symbol path{fill:var(--switch-color);transition:.25s cubic-bezier(0,.3,.7,1)}.bd-switch .bd-switch-symbol path:first-child{d:var(--symbol1path)}.bd-switch .bd-switch-symbol path:last-child{d:var(--symbol2path)}.bd-switch input{position:absolute;z-index:1;opacity:0;margin:0;width:100%;height:100%;border-radius:100px;cursor:pointer}.bd-switch-body .bd-switch-slider{display:block;position:absolute;left:-3px;width:28px;height:18px;margin:3px;transition:.25s cubic-bezier(0,.3,.7,1)}.bd-switch input:active+.bd-switch-body .bd-switch-slider{left:1px}.bd-switch input:checked+.bd-switch-body .bd-switch-slider{left:12px}.bd-switch input:active:checked+.bd-switch-body .bd-switch-slider{left:8px}.bd-switch-body .bd-switch-slider .bd-switch-handle{transition:.25s cubic-bezier(0,.3,.7,1);position:relative}.bd-switch input:active+.bd-switch-body .bd-switch-handle{width:28px;height:18px;y:1;x:0}.bd-switch input:checked:active+.bd-switch-body .bd-switch-handle{x:0}.bd-switch-disabled{opacity:.5;filter:grayscale(1)}.bd-switch-disabled input{cursor:not-allowed}.bd-table-wrap{width:max-content;max-width:100%;overflow:auto hidden;border:1px solid var(--border-subtle);border-radius:8px;background:var(--background-base-low);color:var(--text-default);scrollbar-color:var(--scrollbar-thin-thumb) transparent;scrollbar-width:thin}.bd-table-wrap::-webkit-scrollbar{height:8px}.bd-table-wrap::-webkit-scrollbar-track{background:transparent}.bd-table-wrap::-webkit-scrollbar-thumb{border-radius:4px;background-color:var(--scrollbar-thin-thumb)}.bd-table-wrap.bd-table-disabled{opacity:.5}.bd-table{display:grid;column-gap:10px;width:100%;min-width:max-content;padding:0 10px;box-sizing:border-box}.bd-table-grid{display:grid;grid-template-columns:subgrid;grid-column:1 / -1;align-items:center;column-gap:10px;min-width:0}.bd-table-head{height:32px;border-bottom:1px solid var(--border-subtle)}.bd-table-heading{display:flex;align-items:center;justify-content:center;min-width:0;font-size:11px;line-height:14px;font-weight:700;letter-spacing:.02em;text-align:center;text-transform:uppercase;color:var(--header-secondary, var(--text-muted));overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bd-table-row{min-height:42px;padding-top:6px;padding-bottom:6px;border-bottom:1px solid color-mix(in srgb,var(--border-subtle) 70%,transparent)}.bd-table-row:hover{background:var(--background-modifier-hover, var(--background-mod-subtle))}.bd-table-row.is-dragging{opacity:.4}.bd-table-row.drop-before{box-shadow:inset 0 2px 0 var(--brand-500)}.bd-table-row.drop-after{box-shadow:inset 0 -2px 0 var(--brand-500)}.bd-table-cell{min-width:0;max-width:100%;display:flex;align-items:center}.bd-table-cell.is-center{justify-content:center}.bd-table-cell.is-locked{opacity:.45}.bd-table-lead{gap:2px}.bd-table .bd-text-input,.bd-table .bd-select{width:100%;min-width:0;max-width:100%;height:32px;padding:4px 8px;font-size:14px;font-weight:400}.bd-table .bd-select{width:max-content;max-width:270px;overflow:hidden}.bd-table .bd-select-value{position:relative;display:inline-block;flex:none;min-width:0}.bd-select-sizer{display:none}.bd-table .bd-select-sizer{visibility:hidden;display:block;max-width:270px;overflow:hidden;white-space:nowrap}.bd-table .bd-select-current{position:absolute;inset:0;display:flex;align-items:center;gap:6px;overflow:hidden;white-space:nowrap}.bd-table .bd-switch,.bd-table .bd-checkbox{flex:none}.bd-table-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}.bd-table-empty{grid-column:1 / -1;padding:40px 24px;display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center}.bd-table-empty strong{font-size:16px;line-height:20px;font-weight:600;color:var(--header-primary, var(--text-strong))}.bd-table-empty span{color:var(--text-muted)}.bd-table .bd-select-current>.bd-select-option-label>span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bd-table-tags{box-sizing:border-box;width:100%;min-width:0;max-width:100%;min-height:32px;padding:4px;border-radius:var(--radius-sm);background:var(--input-background-default);border:1px solid var(--input-border-default);display:flex;flex-wrap:wrap;align-items:center;gap:4px}.bd-table-tags:focus-within{border-color:var(--bd-brand)}.bd-table-tag{display:inline-flex;align-items:center;gap:2px;min-width:0;max-width:100%;height:18px;padding:0 2px 0 6px;border-radius:3px;background:var(--background-mod-strong, #3F4147);color:var(--text-default);font-size:11px;font-weight:500;font-variant-numeric:tabular-nums}.bd-table-tag-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bd-table-tag.is-invalid{background:color-mix(in srgb,var(--status-danger) 18%,transparent);color:var(--text-feedback-critical, var(--status-danger))}.bd-table-tag-x{flex:none;width:16px;height:16px;margin:0;padding:0;border:none;border-radius:2px;background:transparent;color:var(--text-muted);font-family:inherit;letter-spacing:normal;text-decoration:none;text-transform:none;display:grid;place-items:center;cursor:pointer}.bd-table-tag-x:hover{color:var(--text-strong, var(--header-primary));background:#ffffff14}.bd-table-tag-input{flex:1;width:auto;min-width:4ch;height:18px;margin:0;padding:0 4px;border:none;background:transparent;color:var(--text-default);font:inherit;font-size:14px}.bd-table-tag-input:focus{outline:none}.bd-table-handle{width:18px;height:24px;margin:0;padding:0;border:none;border-radius:4px;background:transparent;color:var(--primary-400, #80848E);font-family:inherit;letter-spacing:normal;text-decoration:none;text-transform:none;display:grid;place-items:center;cursor:grab}.bd-table-handle:hover{color:var(--text-default)}.bd-table-handle:active{cursor:grabbing}.bd-table-more{width:22px;height:22px;margin:0;padding:0;border:none;border-radius:4px;background:transparent;color:var(--text-muted);font-family:inherit;letter-spacing:normal;text-decoration:none;text-transform:none;display:grid;place-items:center;cursor:pointer}.bd-table-more:hover{color:var(--text-default);background:var(--background-modifier-hover, var(--background-mod-subtle))}.bd-table-more.is-delete,.bd-table-more.is-delete:hover{color:var(--status-danger)}.bd-table-footer{grid-column:1 / -1;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px;border-top:1px solid var(--border-subtle)}.bd-table-count{font-size:11px;line-height:14px;color:var(--text-muted)}.bd-table-add{height:24px;margin:0;padding:0 12px;border:none;border-radius:4px;background:var(--brand-500);color:var(--white, #FFFFFF);font-family:inherit;font-size:13px;font-weight:500;letter-spacing:normal;text-decoration:none;text-transform:none;display:inline-flex;align-items:center;gap:6px;cursor:pointer}.bd-table-add:hover{background:var(--brand-560, var(--brand-600, #4752C4))}.bd-table-tag-input:disabled,.bd-table-tag-x:disabled,.bd-table-handle:disabled,.bd-table-more:disabled,.bd-table-add:disabled{cursor:not-allowed}.bd-tab-bar{display:flex;flex-direction:row}.bd-tab-item{justify-content:center;align-items:center;text-align:center;min-width:40px;display:flex;border-radius:4px;margin-right:16px;padding:2px 8px;-webkit-app-region:no-drag;cursor:pointer;position:relative;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;color:var(--interactive-text-default);flex-shrink:0;font-weight:500;font-size:16px;line-height:20px}.bd-tab-item:last-child{margin:0}.bd-tab-item:hover,.bd-tab-item.selected{color:var(--interactive-text-active)}.bd-tab-item.selected{cursor:default;background-color:var(--interactive-background-selected)}.bd-tab-item:hover{background-color:var(--interactive-background-hover)}.bd-tab-item:active{background-color:var(--interactive-background-active)}.bd-text-input{min-width:250px;font-size:16px;box-sizing:border-box;border-radius:var(--radius-sm);color:var(--text-default);background-color:var(--input-background-default);border:1px solid var(--input-border-default);padding:10px;height:40px}.bd-text-input:focus-within{border-color:var(--bd-brand)}.bd-text-input:disabled{cursor:not-allowed;opacity:.5}#bd-toasts{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;pointer-events:none;z-index:1003;position:absolute;padding-bottom:40px;gap:10px;inset:0}.bd-toast{--toast-bg: hsl(218, calc(var(--saturation-factor, 1)* 14%), 15%);--toast-fg: var(--text-default);display:flex;align-items:center;pointer-events:none;user-select:none;overflow:hidden;flex-shrink:0;background-color:var(--toast-bg);border-radius:var(--radius-xl);box-shadow:var(--shadow-high);color:var(--toast-fg);font-size:16px;font-weight:500;padding:5px}.bd-toast span,.bd-toast svg{padding:5px}.bd-toast svg{width:20px;height:20px;stroke:var(--toast-fg);padding-right:unset}.bd-toast.toast-info{--toast-bg: hsl(219, calc(var(--saturation-factor, 1)* 29%), 13%);--toast-fg: hsl(216, calc(var(--saturation-factor, 1)* 76%), 57%)}.bd-toast.toast-success{--toast-bg: hsl(168, calc(var(--saturation-factor, 1)* 24%), 12%);--toast-fg: hsl(145, calc(var(--saturation-factor, 1)* 54%), 49%)}.bd-toast.toast-warning{--toast-bg: hsl(37, calc(var(--saturation-factor, 1)* 22%), 14%);--toast-fg: hsl(43, calc(var(--saturation-factor, 1)* 96%), 56%)}.bd-toast.toast-error{--toast-bg: hsl(337, calc(var(--saturation-factor, 1)* 21%), 12%);--toast-fg: hsl(0, calc(var(--saturation-factor, 1)* 54%), 60%)}.bd-layer{position:absolute}.bd-tooltip{position:relative;border-radius:5px;font-weight:500;font-size:14px;line-height:16px;max-width:190px;box-sizing:border-box;word-wrap:break-word;z-index:1002;will-change:opacity,transform;box-shadow:var(--elevation-high);color:var(--text-strong)}.bd-tooltip-content{padding:8px 12px;overflow:hidden}.bd-tooltip-pointer{pointer-events:none;width:0;height:0;border:5px solid transparent}.bd-tooltip-primary{background-color:var(--background-base-low);color:var(--text-default)}.bd-tooltip-primary .bd-tooltip-pointer{border-top-color:var(--background-base-lowest)}.bd-tooltip-info{background-color:#4a90e2}.bd-tooltip-info .bd-tooltip-pointer{border-top-color:#4a90e2}.bd-tooltip-success{background-color:#43b581}.bd-tooltip-success .bd-tooltip-pointer{border-top-color:#43b581}.bd-tooltip-danger{background-color:#f04747}.bd-tooltip-danger .bd-tooltip-pointer{border-top-color:#f04747}.bd-tooltip-warn{background-color:#ffa600}.bd-tooltip-warn .bd-tooltip-pointer{border-top-color:#ffa600}.bd-tooltip-top .bd-tooltip-pointer{position:absolute;top:100%;left:50%;margin-left:-5px}.bd-tooltip-bottom .bd-tooltip-pointer{position:absolute;bottom:100%;left:50%;margin-left:-5px;transform:rotate(180deg)}.bd-tooltip-right .bd-tooltip-pointer{position:absolute;right:100%;top:50%;margin-top:-5px;border-left-width:5px;transform:rotate(90deg)}.bd-tooltip-left .bd-tooltip-pointer{position:absolute;left:100%;top:50%;margin-top:-5px;border-left-width:5px;transform:rotate(270deg)}.bd-filled-checkmark{background:#43b581;border-radius:50%;display:flex;justify-content:center;align-items:center;padding:3px;margin-right:4px;color:var(--interactive-text-active)}.bd-empty-updates{display:flex;flex-direction:column;justify-content:center;align-items:center;color:var(--text-strong);font-weight:500;font-size:16px}.bd-empty-updates svg{color:#43b581;margin-bottom:20px}.bd-button.bd-button-icon svg{color:var(--interactive-text-default)}.bd-button.bd-button-icon:hover svg{color:var(--interactive-text-hover)}.bd-button.bd-button-icon.animate{animation:.5s linear infinite bd-update-spin}.bd-button.bd-button-icon.no-animate{animation:none!important}.bd-settings-group-title .bd-button-icon{margin-left:3px;margin-right:-8px}@keyframes bd-update-spin{0%{transform:rotate(0)}50%{transform:rotate(180deg)}to{transform:rotate(360deg)}}.bd-empty-image-container{max-width:340px;display:flex;flex-direction:column;align-items:center;margin:150px auto 0}.bd-empty-image-title{color:var(--text-strong);font-size:24px;font-weight:600;text-align:center;margin:16px 0 8px}.bd-empty-image-message{color:var(--text-default);margin-bottom:16px;text-align:center}.bd-empty-results{display:flex;flex-direction:column;align-items:center;color:var(--text-default);font-size:16px;line-height:24px;margin-top:100px}.bd-empty-results-text{width:280px;margin-top:40px;text-align:center}.bd-button{position:relative;display:flex;justify-content:center;align-items:center;box-sizing:border-box;background:none;border:none;border-radius:var(--radius-sm);font-size:14px;font-weight:500;line-height:16px;padding:2px 16px;user-select:none}.bd-button:disabled{cursor:not-allowed;opacity:.5}.bd-button .bd-button-content{--button--underline-color: transparent;background-image:linear-gradient(0deg,transparent,transparent 1px,var(--button--underline-color) 0,var(--button--underline-color) 2px,transparent 0);display:flex;justify-content:center;align-items:center}.bd-button:disabled .bd-button-content{background-image:none!important}.bd-button-outlined:disabled{background-color:transparent!important}.bd-button-tiny{width:52px;height:24px;min-width:52px;min-height:24px}.bd-button-small{width:60px;height:32px;min-width:60px;min-height:32px}.bd-button-medium{width:96px;height:38px;min-width:96px;min-height:38px}.bd-button-large{width:130px;height:44px;min-width:130px;min-height:44px}.bd-button-xlarge{width:148px;height:50px;min-width:148px;min-height:50px;font-size:16px;line-height:normal;padding:2px 20px}.bd-button-icon{height:auto;padding:4px}.bd-button-grow,.bd-button-icon{width:auto}.bd-button-filled{-webkit-transition:background-color .17s ease,color .17s ease;transition:background-color .17s ease,color .17s ease}.bd-button-outlined{-webkit-transition:color .17s ease,background-color .17s ease,border-color .17s ease;transition:color .17s ease,background-color .17s ease,border-color .17s ease;border-width:1px;border-style:solid}.bd-button-blank{background:transparent;color:currentColor;border:0;margin:0}.bd-button-filled .bd-button-content,.bd-button-link .bd-button-content,.bd-button-outlined .bd-button-content{margin:0 auto;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}.bd-button-filled.bd-button-color-brand{color:var(--white-500);background-color:var(--bd-brand)}.bd-button-filled.bd-button-color-brand:hover{background-color:var(--bd-brand-hover)}.bd-button-filled.bd-button-color-brand:active{background-color:var(--bd-brand-active)}.bd-button-filled.bd-button-color-brand:disabled{background-color:var(--bd-brand);opacity:.4}.bd-button-outlined.bd-button-color-brand{color:var(--control-secondary-text-default);border-color:var(--control-secondary-border-default)}.bd-button-outlined.bd-button-color-brand:hover{background-color:var(--button-outline-brand-background-hover);border-color:var(--control-secondary-border-hover);color:var(--control-secondary-text-hover)}.bd-button-outlined.bd-button-color-brand:active{background-color:var(--control-secondary-background-active);border-color:var(--button-outline-brand-border-active);color:var(--control-secondary-text-active)}.bd-button-link.bd-button-color-brand{color:var(--bd-brand)}.bd-button-link.bd-button-color-brand:hover .bd-button-content{--button--underline-color: var(--bd-brand)}.bd-button-filled.bd-button-color-blurple{color:var(--white-500);background-color:var(--brand-experiment)}.bd-button-filled.bd-button-color-blurple:hover{background-color:var(--brand-experiment-560)}.bd-button-filled.bd-button-color-blurple:active{background-color:var(--brand-experiment-600)}.bd-button-filled.bd-button-color-blurple:disabled{background-color:var(--brand-experiment)}.bd-button-outlined.bd-button-color-blurple{color:var(--control-secondary-text-default);border-color:var(--control-secondary-border-default)}.bd-button-outlined.bd-button-color-blurple:hover{background-color:var(--button-outline-brand-background-hover);border-color:var(--control-secondary-border-hover);color:var(--control-secondary-text-hover)}.bd-button-outlined.bd-button-color-blurple:active{background-color:var(--control-secondary-background-active);border-color:var(--button-outline-brand-border-active);color:var(--control-secondary-text-active)}.bd-button-link.bd-button-color-blurple{color:var(--brand-experiment)}.bd-button-link.bd-button-color-blurple:hover .bd-button-content{--button--underline-color: var(--brand-experiment) }.bd-button-filled.bd-button-color-yellow{color:var(--white-500);background-color:var(--status-warning)}.bd-button-filled.bd-button-color-yellow:active,.bd-button-filled.bd-button-color-yellow:hover{background-color:null}.bd-button-filled.bd-button-color-yellow:disabled{background-color:var(--status-warning)}.bd-button-outlined.bd-button-color-yellow{color:var(--status-warning);border-color:var(--status-warning)}.bd-button-outlined.bd-button-color-yellow:active{background-color:hsl(var(--yellow-300-hsl)/.1)}.bd-button-link.bd-button-color-yellow{color:var(--status-warning)}.bd-button-link.bd-button-color-yellow:hover .bd-button-content{--button--underline-color: var(--status-warning) }.bd-button-filled.bd-button-color-link{color:var(--white-500);background-color:var(--text-link)}.bd-button-filled.bd-button-color-link:active,.bd-button-filled.bd-button-color-link:hover{background-color:null}.bd-button-filled.bd-button-color-link:disabled{background-color:var(--text-link)}.bd-button-outlined.bd-button-color-link{color:var(--text-link);border-color:var(--text-link)}.bd-button-outlined.bd-button-color-link:active{background-color:hsl(var(--text-link-hsl)/.1)}.bd-button-link.bd-button-color-link{color:var(--text-link)}.bd-button-link.bd-button-color-link:hover .bd-button-content{--button--underline-color: var(--text-link) }.bd-button-filled.bd-button-color-white{color:var(--primary-500);background-color:var(--white-500)}.bd-button-filled.bd-button-color-white:active,.bd-button-filled.bd-button-color-white:hover{background-color:null}.bd-button-filled.bd-button-color-white:disabled{background-color:var(--white-500)}.bd-button-outlined.bd-button-color-white{color:var(--white-500);border-color:var(--white-500)}.bd-button-outlined.bd-button-color-white:active{background-color:hsl(var(--white-500-hsl)/.1)}.bd-button-link.bd-button-color-white{color:var(--white-500)}.bd-button-link.bd-button-color-white:hover .bd-button-content{--button--underline-color: var(--white-500) }.bd-button-filled.bd-button-color-red{color:var(--white-500);background-color:var(--control-critical-primary-background-default)}.bd-button-filled.bd-button-color-red:hover{background-color:var(--control-critical-primary-background-hover)}.bd-button-filled.bd-button-color-red:active{background-color:var(--control-critical-primary-background-active)}.bd-button-outlined.bd-button-color-red{color:var(--control-critical-secondary-text-default);border-color:var(--control-critical-secondary-border-default)}.bd-button-outlined.bd-button-color-red:hover{background-color:var(--control-critical-secondary-border-hover);border-color:var(--control-critical-secondary-border-hover);color:var(--control-critical-secondary-border-hover)}.bd-button-outlined.bd-button-color-red:active{background-color:var(--control-critical-secondary-background-active);border-color:var(--control-critical-secondary-border-active);color:var(--control-critical-secondary-text-active)}.bd-button-link.bd-button-color-red{color:var(--text-danger)}.bd-button-link.bd-button-color-red:hover .bd-button-content{--button--underline-color: var(--text-danger) }.bd-button-filled.bd-button-color-green{color:var(--white-500);background-color:var(--control-connected-background-default)}.bd-button-filled.bd-button-color-green:hover{background-color:var(--control-connected-background-hover)}.bd-button-filled.bd-button-color-green:active{background-color:var(--control-connected-background-active)}.bd-button-outlined.bd-button-color-green{color:var(--control-primary-text-default);border-color:var(--control-connected-border-default)}.bd-button-outlined.bd-button-color-green:hover{background-color:var(--control-connected-background-hover);border-color:var(--control-connected-border-hover);color:var(--control-primary-text-hover)}.bd-button-outlined.bd-button-color-green:active{background-color:var(--control-connected-background-active);border-color:var(--control-connected-border-active);color:var(--control-primary-text-active)}.bd-button-link.bd-button-color-green{color:var(--green-360)}.bd-button-link.bd-button-color-green:hover .bd-button-content{--button--underline-color: var(--green-360) }.bd-button-outlined.bd-button-color-primary{color:var(--button-outline-primary-text);border-color:var(--control-secondary-border-default)}.bd-button-outlined.bd-button-color-primary:hover{background-color:var(--control-secondary-background-hover);border-color:var(--control-secondary-border-hover);color:var(--control-secondary-text-hover)}.bd-button-outlined.bd-button-color-primary:active{background-color:var(--control-secondary-background-active);border-color:var(--control-secondary-border-active);color:var(--control-secondary-text-active)}.bd-button-filled.bd-button-color-primary{color:var(--text-default);background-color:var(--control-secondary-background-default)}.bd-button-filled.bd-button-color-primary:hover{background-color:var(--control-secondary-background-hover)}.bd-button-filled.bd-button-color-primary:active{background-color:var(--control-secondary-background-active)}.theme-dark .bd-button-link.bd-button-color-primary{color:var(--white-500)}.theme-dark .bd-button-link.bd-button-color-primary:hover .bd-button-content{--button--underline-color: var(--white-500) }.theme-light .bd-button-link.bd-button-color-primary{color:var(--primary-400)}.theme-light .bd-button-link.bd-button-color-primary:hover .bd-button-content{--button--underline-color: var(--primary-400) }.theme-dark .bd-button-filled.bd-button-color-transparent{color:var(--primary-100);background-color:hsl(var(--white-500-hsl)/.1)}.theme-dark .bd-button-filled.bd-button-color-transparent:hover{background-color:hsl(var(--white-500-hsl)/.05)}.theme-dark .bd-button-filled.bd-button-color-transparent:active{background-color:hsl(var(--white-500-hsl)/.01)}.theme-dark .bd-button-filled.bd-button-color-transparent:disabled{background-color:hsl(var(--white-500-hsl)/.1)}.theme-dark .bd-button-outlined.bd-button-color-transparent{color:var(--primary-200);border-color:var(--primary-200)}.theme-dark .bd-button-outlined.bd-button-color-transparent:active{background-color:hsl(var(--primary-200-hsl)/.1)}.theme-dark .bd-button-link.bd-button-color-transparent{color:var(--primary-200)}.theme-dark .bd-button-link.bd-button-color-transparent:hover .bd-button-content{--button--underline-color: var(--primary-200) }.theme-light .bd-button-filled.bd-button-color-transparent{color:var(--primary-400);background-color:hsl(var(--primary-400-hsl)/.01)}.theme-light .bd-button-filled.bd-button-color-transparent:hover{background-color:hsl(var(--primary-400-hsl)/.2)}.theme-light .bd-button-filled.bd-button-color-transparent:active{background-color:hsl(var(--primary-400-hsl)/.25)}.theme-light .bd-button-filled.bd-button-color-transparent:disabled{background-color:hsl(var(--primary-400-hsl)/.01)}.theme-light .bd-button-outlined.bd-button-color-transparent{color:var(--primary-400);border-color:var(--primary-400)}.theme-light .bd-button-outlined.bd-button-color-transparent:active{background-color:hsl(var(--primary-400-hsl)/.1)}.theme-light .bd-button-link.bd-button-color-transparent{color:var(--primary-400)}.theme-light .bd-button-link.bd-button-color-transparent:hover .bd-button-content{--button--underline-color: var(--primary-400) }.bd-keyboard-shortcut{display:inline-flex;gap:2px;margin:0 2px;font-family:inherit;vertical-align:text-bottom}.bd-keyboard-shortcut kbd{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-width:18px;height:18px;padding:0 5px 1px;border:1px solid var(--border-strong);border-radius:4px;background-color:var(--background-mod-strong);box-shadow:inset 0 -2px 0 0 var(--background-mod-normal);color:var(--text-default);font-family:inherit;font-size:12px;font-weight:600;line-height:1;text-transform:uppercase}.bd-keyboard-shortcut-symbol{font-family:system-ui,sans-serif}.bd-spinner{display:flex;justify-content:center;align-items:center}.bd-spinner-inner{position:relative;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;contain:paint}.bd-spinner-spinning-circle,.bd-spinner-spinning-circle-simple{width:100%}:where(.bd-spinner-spinning-circle,.bd-spinner-spinning-circle-simple) .bd-spinner-inner{transform:rotate(280deg)}.bd-spinner-circular{animation:bd-spinner-spinning-circle-rotate 2s linear infinite;height:100%;width:100%}.bd-spinner-circular .bd-spinner-path{animation:bd-spinner-spinning-circle-dash 2s ease-in-out infinite;stroke-dasharray:1,200;stroke-dashoffset:0;fill:none;stroke-width:6;stroke-miterlimit:10;stroke-linecap:round;stroke:var(--brand-500)}.bd-spinner-circular .bd-spinner-path:nth-last-child(3){animation-delay:.23s;stroke:var(--text-brand)}.bd-spinner-circular .bd-spinner-path:nth-last-child(2){animation-delay:.15s;stroke:var(--text-brand);opacity:.6}.bd-spinner-low-motion .bd-spinner-path{animation:bd-spinner-low-motion 1.4s infinite ease-in-out;width:6px;height:6px;margin-right:2px;background-color:var(--interactive-text-normal);border-radius:3px;display:inline-block;opacity:.3}.bd-spinner-low-motion .bd-spinner-path:nth-child(2){animation-delay:.2s}.bd-spinner-low-motion .bd-spinner-path:nth-child(3){animation-delay:.4s}.bd-spinner-chasing-dots .bd-spinner-inner{animation:bd-spinner-chasing-dots-rotate 2s infinite linear}.bd-spinner-chasing-dots .bd-spinner-path{width:60%;height:60%;display:inline-block;position:absolute;top:0;background-color:var(--brand-500);border-radius:100%;animation:bd-spinner-chasing-dots-bounce 2s infinite ease-in-out}.bd-spinner-chasing-dots .bd-spinner-path:last-child{top:auto;bottom:0;animation-delay:-1s}.bd-spinner-wandering-cubes .bd-spinner-path{background-color:var(--brand-400);width:10px;height:10px;position:absolute;top:0;left:0;animation:bd-spinner-wandering-cubes 1.8s infinite ease-in-out}.bd-spinner-wandering-cubes .bd-spinner-path:last-child{animation-delay:.9s}.bd-spinner-pulsing-ellipsis .bd-spinner-inner{height:auto;width:28px;display:flex;justify-content:center;position:relative}.bd-spinner-pulsing-ellipsis .bd-spinner-path{animation:bd-spinner-pulsing-ellipsis 1.4s infinite ease-in-out;width:6px;height:6px;margin-right:2px;background-color:var(--primary-100);border-radius:3px;display:inline-block;opacity:.3}.bd-spinner-pulsing-ellipsis .bd-spinner-path:nth-child(2){animation-delay:.2s}.bd-spinner-pulsing-ellipsis .bd-spinner-path:nth-child(3){animation-delay:.4s}@keyframes bd-spinner-low-motion{0%{opacity:1}50%{opacity:.6}to{opacity:1}}@keyframes bd-spinner-spinning-circle-rotate{to{transform:rotate(360deg)}}@keyframes bd-spinner-spinning-circle-dash{0%{stroke-dasharray:1,200;stroke-dashoffset:0}50%{stroke-dasharray:130,200}to{stroke-dasharray:130,200;stroke-dashoffset:-124}}@keyframes bd-spinner-chasing-dots-rotate{to{transform:rotate(360deg)}}@keyframes bd-spinner-chasing-dots-bounce{0%,to{transform:scale(0)}50%{transform:scale(1)}}@keyframes bd-spinner-wandering-cubes{25%{transform:translate(22px) rotate(-90deg) scale(.5)}50%{transform:translate(22px) translateY(22px) rotate(-180deg)}75%{transform:translate(0) translateY(22px) rotate(-270deg) scale(.5)}to{transform:rotate(-360deg)}}@keyframes bd-spinner-pulsing-ellipsis{0%{transform:scale(1);opacity:1}50%{transform:scale(.8);opacity:.3}to{transform:scale(1);opacity:1}}.bd-search-wrapper{padding:3px;border-radius:3px;outline:none;border:0;background-color:var(--background-base-lowest);color:var(--text-default);display:flex;align-items:center}.bd-search-disabled{cursor:not-allowed;opacity:.5}.bd-search-disabled>*{pointer-events:none}.bd-search{padding:2px 3px;background:none;border:0;color:var(--text-default);flex:1}.bd-search::-webkit-input-placeholder{color:var(--text-default)}.bd-search-wrapper>svg{margin-right:2px;color:var(--interactive-text-default)}.bd-search-wrapper>.bd-button{margin-right:2px;background:none;padding:0}.bd-search-wrapper>.bd-button>svg .fill{fill:var(--interactive-text-default)}.bd-search-wrapper>.bd-button:hover>svg .fill{fill:var(--interactive-text-hover)}.bd-text-normal{color:var(--text-default)}.bd-text-muted{color:var(--text-muted)}.bd-text-error{color:var(--red-400)}.bd-text-brand{color:var(--text-brand)}.bd-text-link{color:var(--text-link)}.bd-header-primary{color:var(--text-strong)}.bd-header-secondary{color:var(--text-default)}.bd-text-yellow{color:var(--text-feedback-warning)}.bd-text-green{color:var(--text-feedback-positive)}.bd-text-red{color:var(--status-danger)}.bd-text-white{color:var(--white-500)}.bd-text-10{font-size:10px;line-height:12px}.bd-text-12{font-size:12px;line-height:16px}.bd-text-14{font-size:14px;line-height:18px}.bd-text-16{font-size:16px;line-height:20px}.bd-text-20{font-size:20px;line-height:24px}.bd-text-24{font-size:24px;line-height:30px}.bd-text-32{font-size:32px;line-height:40px}.bd-text-strong{font-weight:600}.bd-selectable{user-select:text}.bd-recovery-container{margin-top:6px;padding:12px;background:var(--background-base-lowest);width:100%;max-width:min(max(70vw,100%),1000px);border-radius:var(--radius-sm);box-sizing:border-box}.bd-recovery-header{align-items:center;justify-content:space-between;gap:8px}.bd-recovery-toggle{display:flex;align-items:center;gap:6px;padding:4px 0;background:none;border:0;color:var(--text-default);font:inherit;font-weight:600;cursor:pointer}.bd-recovery-toggle:hover{color:var(--text-strong, var(--text-default))}.bd-recovery-suspect{display:flex;align-items:center;gap:8px;margin-top:10px;padding-top:10px;border-top:1px solid var(--border-subtle, rgb(255 255 255 / 8%))}.bd-suspected-label{font-size:12px;font-weight:700;letter-spacing:.02em;text-transform:uppercase;color:var(--text-muted)}.bd-suspected-plugin{display:inline-flex;align-items:center;gap:6px;padding:2px 8px;border-radius:var(--radius-xs, 3px);background:var(--background-feedback-warning);color:var(--text-feedback-warning);font-size:13px;line-height:18px;font-weight:700}.bd-suspected-version{font-weight:500;opacity:.75}.bd-recovery-details{margin-top:10px}.bd-recovery-stack{max-height:320px;overflow:auto}.bd-recovery-stack>pre>div>div{display:none}.bd-recovery-links{display:flex;align-items:center;gap:4px;margin-left:auto}.bd-recovery-link{cursor:pointer}:root{--bd-brand: #3E82E5;--bd-brand-hover: #3875CE;--bd-brand-active: #3268B7}.bd-chat-badge{vertical-align:bottom;line-height:1.375rem;display:inline-block;height:1.25rem}.bd-member-badge{height:15px;margin-left:4px}.bd-link{text-decoration:none}.bd-link:hover{text-decoration:underline}.bd-divider{width:100%;height:1px;margin:0;border:none;border-top:thin solid var(--border-subtle)}.bd-version-info{cursor:pointer}.bd-settings-title-extend{width:100%}.bd-settings-page-title-children{margin-left:auto;margin-right:12px}\n`;init_buffer_global();init_buffer_global();var methods2=[\"get\",\"put\",\"post\",\"delete\",\"head\"],aliases={del:\"delete\"};function parseArguments(...args){let url2,options,callback;for(let arg of args)switch(typeof arg){case(arg!==null&&\"object\"):options=arg,\"url\"in arg&&(url2=arg.url);break;case(!url2&&\"string\"):url2=arg;break;case(!callback&&\"function\"):callback=arg;break}return{url:url2,options,callback}}function validUrl(url2){return typeof url2==\"string\"}function validCallback(callback){return typeof callback==\"function\"}function isArrayHeaders(headers){return Array.isArray(headers)}function fixBuffer(options,callback){return(error,res,body)=>{try{let contentType;if(options.headers)if(isArrayHeaders(options.headers))contentType=options.headers.find(([k])=>k.toLowerCase()===\"content-type\")?.[1];else{let key=Object.keys(options.headers).find(k=>k.toLowerCase()===\"content-type\");contentType=key?options.headers[key]:void 0}String(contentType)!==\"text/plain\"?body=import_buffer.Buffer.from(body):body=import_buffer.Buffer.from(body).toString()}catch(err){Logger.debug(\"BetterDiscordPreload\",\"Failed to convert response body to buffer\",{catchError:err,options,error,res,body})}finally{callback(error,res,body)}}}function request(...args){let{url:url2,options={},callback}=parseArguments.apply(this,args);if(!validUrl(url2)||!validCallback(callback))return null;if(options.method&&methods2.indexOf(options.method.toLowerCase())>=0){let methodName=options.method.toLowerCase();return remote_default.https[methodName](url2,options,fixBuffer(options,callback))}return remote_default.https.request(url2,options,fixBuffer(options,callback))}Object.assign(request,Object.fromEntries(methods2.concat(Object.keys(aliases)).map(method=>[method,function(...args){let{url:url2,options={},callback}=parseArguments.apply(this,args);if(!validUrl(url2)||!validCallback(callback))return null;let methodName=aliases[method]||method;return remote_default.https[methodName](url2,options,fixBuffer(options,callback))}])));var request_default=request;init_buffer_global();init_buffer_global();var EventEmitter2=class _EventEmitter{static get EventEmitter(){return _EventEmitter}events={};setMaxListeners(){}on(event,callback){this.events[event]||(this.events[event]=new Set),this.events[event].add(callback)}emit(event,...args){if(this.events[event])for(let[index,listener]of this.events[event].entries())try{listener(...args)}catch(error){Logger.error(\"Emitter\",`Cannot fire listener for event ${event} at position ${index}:`,error)}}off(event,callback){if(this.events[event])return this.events[event].delete(callback)}};function get(url2,options={},callback){typeof options==\"function\"&&(callback=options,options=null);let emitter=new EventEmitter2;return callback(emitter),remote_default.https.get(url2,options??{},(error,res,body)=>{if(error)return emitter.emit(\"error\",error);emitter.emit(\"data\",body),emitter.emit(\"end\",res)}),emitter}var https_default={get};init_buffer_global();var crypto_default={...remote_default.crypto,randomBytes(length){return import_buffer.Buffer.from(remote_default.crypto.randomBytes(length))}};init_buffer_global();var compileFunction=function(code,params=[],options={}){let returned=remote_default.vm.compileFunction(code,params,options);if(typeof returned==\"function\")return returned;let syntaxError=new SyntaxError(returned.message);throw syntaxError.stack=returned.stack,syntaxError},vm_default={compileFunction};var import_buffer2=__toESM(require_buffer()),inspect=value=>{try{return typeof value==\"string\"?value:JSON.stringify(value,null,2)??String(value)}catch{return String(value)}},format2=(first,...rest)=>typeof first!=\"string\"?[first,...rest].map(inspect).join(\" \"):[first.replace(/%[sdifjoO%]/g,mark=>mark===\"%%\"?\"%\":rest.length?mark===\"%s\"?String(rest.shift()):/%[dif]/.test(mark)?String(Number(rest.shift())):inspect(rest.shift()):mark),...rest.map(inspect)].join(\" \"),util={inspect,format:format2,promisify:fn=>(...args)=>new Promise((resolve2,reject)=>fn(...args,(error,value)=>error?reject(error):resolve2(value))),inherits(child,parent){Object.setPrototypeOf(child.prototype,parent.prototype),child.super_=parent},deprecate:fn=>fn,isDeepStrictEqual:(a,b)=>inspect(a)===inspect(b),types:{isPromise:v=>v instanceof Promise,isRegExp:v=>v instanceof RegExp,isDate:v=>v instanceof Date},TextEncoder,TextDecoder},url={URL,URLSearchParams,parse:value=>{let u=new URL(value,location.href);return{href:u.href,protocol:u.protocol,host:u.host,hostname:u.hostname,port:u.port,pathname:u.pathname,search:u.search,query:u.search.slice(1),hash:u.hash,path:u.pathname+u.search}},format:value=>value?.href??String(value),resolve:(from,to)=>new URL(to,from).href,fileURLToPath:value=>decodeURIComponent(new URL(value).pathname.slice(1)).replace(/\\//g,\"\\\\\"),pathToFileURL:value=>new URL(\"file:///\"+value.replace(/\\\\/g,\"/\"))},querystring={parse:value=>Object.fromEntries(new URLSearchParams(value)),stringify:value=>new URLSearchParams(value).toString(),escape:encodeURIComponent,unescape:decodeURIComponent},blocked=name=>new Proxy({},{get:(_,key)=>typeof key==\"symbol\"||key===\"default\"||key===\"__esModule\"||key===\"then\"?void 0:()=>{throw new Error(`${name}.${String(key)}() недоступно в CrystalDiscord`)}}),fsPromises=Object.fromEntries(Object.entries(fs_default).filter(([key])=>key.endsWith(\"Sync\")).map(([key,fn])=>[key.slice(0,-4),async(...args)=>fn(...args)])),fsModule={...fs_default,appendFileSync:(file,data2)=>remote_default.filesystem.writeFile(file,data2,{flag:\"a\"}),accessSync(file){if(!remote_default.filesystem.exists(file))throw Object.assign(new Error(\"ENOENT: \"+file),{code:\"ENOENT\"})},copyFileSync:(from,to)=>remote_default.filesystem.writeFile(to,remote_default.filesystem.readFile(from,null)),readFileSync:(file,options)=>remote_default.filesystem.readFile(file,options??null),readFile(file,options,callback){typeof options==\"function\"&&(callback=options,options=null);try{callback(null,remote_default.filesystem.readFile(file,options))}catch(error){callback(error)}},promises:fsPromises,constants:{F_OK:0,R_OK:4,W_OK:2}};fsPromises.readFile=async(file,options)=>fsModule.readFileSync(file,options);var processShim={platform:\"win32\",arch:\"x64\",pid:0,argv:[],versions:{electron:\"0\",node:\"20.0.0\",chrome:navigator.userAgent.match(/Chrome\\/([\\d.]+)/)?.[1]??\"0\"},version:\"v20.0.0\",env:{NODE_ENV:\"production\",APPDATA:\"\",HOME:\"\",USERPROFILE:\"\",BETTERDISCORD_DATA_PATH:\"\"},cwd:()=>\"C:\\\\\",nextTick:(fn,...args)=>queueMicrotask(()=>fn(...args)),hrtime:()=>[performance.now()/1e3|0,0],uptime:()=>performance.now()/1e3,on(){return this},off(){return this},once(){return this},emit(){return!1},exit(){},memoryUsage:()=>({heapUsed:0,heapTotal:0,rss:0,external:0})},table={events:EventEmitter,path:path_default,util,url,querystring,vm:vm_default,os:remote_default.os,process:processShim,electron:remote_default.electron,fs:fsModule,\"original-fs\":fsModule,\"fs/promises\":fsPromises,request:request_default,https:https_default,http:https_default,crypto:{...crypto_default,...remote_default.crypto,randomBytes:crypto_default.randomBytes},buffer:{Buffer:import_buffer2.Buffer,kMaxLength:import_buffer2.kMaxLength,Blob,File},timers:{setTimeout,setInterval,clearTimeout,clearInterval,setImmediate:(fn,...args)=>setTimeout(fn,0,...args)},assert:Object.assign((ok,message)=>{if(!ok)throw new Error(message??\"Assertion failed\")},{ok(value){if(!value)throw new Error(\"Assertion failed\")}}),module:{},child_process:blocked(\"child_process\"),net:blocked(\"net\"),tls:blocked(\"tls\"),dgram:blocked(\"dgram\"),worker_threads:blocked(\"worker_threads\"),zlib:blocked(\"zlib\"),stream:blocked(\"stream\"),\"@electron/remote\":blocked(\"@electron/remote\")},createRequire=base2=>{let cache2={};return Object.assign(name=>{let id=String(name).replace(/^node:/,\"\");if(Object.hasOwn(table,id))return table[id];if(/^\\.{0,2}[\\\\/]|^[a-z]:[\\\\/]/i.test(id)){let file=path_default.resolve(base2,id);if(remote_default.filesystem.exists(file)||(file=[file+\".js\",file+\".json\"].find(x=>remote_default.filesystem.exists(x))??file),cache2[file])return cache2[file].exports;let text=remote_default.filesystem.readFile(file,\"utf8\"),module=cache2[file]={exports:{},filename:file};return file.endsWith(\".json\")?module.exports=JSON.parse(text):new Function(\"require\",\"module\",\"exports\",\"__filename\",\"__dirname\",text)(createRequire(path_default.dirname(file)),module,module.exports,file,path_default.dirname(file)),module.exports}throw Object.assign(new Error(`Cannot find module '${name}'`),{code:\"MODULE_NOT_FOUND\"})},{cache:cache2,resolve:name=>path_default.resolve(base2,name)})},polyfill_default=createRequire(\".\");init_buffer_global();var FIXES=[{name:\"BetterAnimations\",version:\"2.1.15\",edits:[[\"const autoRef = (0, react.useRef)(toPositionAlign(floating.props.placement));\",`const original = floating.props;\n\t\tconst autoRef = (0, react.useRef)(toPositionAlign(original.placement));`],[\"children: ({ ref, ...props }) => floating.props.children({\",\"children: ({ ref, ...props }) => original.children({\"],[\"return floating.props.renderLayer(props);\",\"return original.renderLayer(props);\"],['if (typeof moduleToPatch !== \"object\" || typeof functionName !== \"string\") throw new Error(\"Module received by Patcher is unresolved or invalid\");','if (!moduleToPatch || typeof moduleToPatch !== \"object\" || typeof functionName !== \"string\") return void console.warn(\"[BetterAnimations] пропущена анимация: \" + moduleId + \" / \" + functionName);']]}];function fixSource(meta,source){let fix=FIXES.find(item=>item.name===meta.name&&item.version===meta.version);return fix?fix.edits.reduce((text,[from,to])=>text.split(from).join(to),source):source}var bridge2=__CRYSTAL__.bridge,attempt=(name,fn)=>{try{return fn()}catch(error){bridge2.log(`bd ${name}: ${error?.message}`)}};attempt(\"i18n\",()=>i18n_default.init({locale:\"en-US\",translations:locales_default}));attempt(\"styles\",()=>DOMManager.injectStyle(\"bd-stylesheet\",String(styles_default)));attempt(\"locale\",()=>localemanager_default.initialize());attempt(\"settings\",()=>settings_default2.initialize());attempt(\"commands\",()=>commandmanager_default.initialize());attempt(\"floating\",()=>floatingwindows_default.initialize());attempt(\"toasts\",()=>Toasts2.initialize());attempt(\"notifications\",()=>initNotificationUI());var folder=config_default.get(\"pluginsPath\");processShim.env.BETTERDISCORD_DATA_PATH=config_default.get(\"bdPath\");processShim.env.APPDATA=path_default.dirname(config_default.get(\"bdPath\"));window.BdApi=BdApi;window.global??=window;var sameOrigin=url2=>{try{let target=new URL(url2,location.href);return!/^https?:$/.test(target.protocol)||target.origin===location.origin||/(^|\\.)(discord\\.com|discordapp\\.com|discordapp\\.net)$/.test(target.hostname)}catch{return!0}},pluginFetch=(input,init)=>{let url2=typeof input==\"string\"?input:input?.url??String(input);return sameOrigin(url2)?window.fetch(input,init):BdApi.Net.fetch(input,init)},running=new Map,observers=new Set,observer=null,syncObserver=()=>{observers.size&&!observer?(observer=new MutationObserver(list=>{for(let mutation of list)for(let instance of observers)attempt(\"observer\",()=>instance.observer(mutation))}),observer.observe(document,{childList:!0,subtree:!0})):!observers.size&&observer&&(observer.disconnect(),observer=null)};window.navigation?.addEventListener?.(\"navigatesuccess\",()=>{for(let{instance}of running.values())typeof instance?.onSwitch==\"function\"&&attempt(\"onSwitch\",()=>instance.onSwitch())});var describe=error=>String(error?.message??error),metaOf=(source,file)=>{let meta={},block=/\\/\\*\\*([\\s\\S]*?)\\*\\//.exec(source)?.[1]??\"\",key=\"\";for(let line of block.split(/\\r?\\n/)){let text=line.replace(/^\\s*\\*\\s?/,\"\").trim(),tag=/^@(\\S+)\\s*(.*)$/.exec(text);tag?(key=tag[1],meta[key]=tag[2].trim()):key&&text&&(meta[key]+=\" \"+text)}return meta.name||=file.replace(/\\.plugin\\.js$/i,\"\"),meta.author||=\"\",meta.description||=\"\",meta.version||=\"1.0.0\",meta};function migrate(name){let file=path_default.join(folder,name+\".config.json\");if(remote_default.filesystem.exists(file))return;let old=bridge2.legacyData(name);old&&Object.keys(old).length&&remote_default.filesystem.writeFile(file,JSON.stringify(old,null,4))}var chain=Promise.resolve();async function start(file,source){if(running.has(file))return{ok:!0,kind:running.get(file).kind};let meta=metaOf(source,file),filename=path_default.join(folder,file),module={exports:{},filename};attempt(\"migrate\",()=>migrate(meta.name));try{new Function(\"BdApi\",\"process\",\"Buffer\",\"global\",\"fetch\",\"return (function(require,module,exports,__filename,__dirname){\"+fixSource(meta,source)+`\n})\n//# sourceURL=CrystalDiscord/plugins/`+encodeURIComponent(file))(BdApi,processShim,import_buffer.Buffer,window,pluginFetch).call(window,createRequire(folder),module,module.exports,filename,folder)}catch(error){return console.error(\"[CrystalDiscord]\",file,error),{ok:!1,error:\"ошибка в коде: \"+describe(error),stack:String(error?.stack??\"\").slice(0,600)}}let exported2=module.exports?.default??module.exports;if(typeof exported2!=\"function\"&&typeof exported2?.start!=\"function\"&&(exported2=window[meta.name],typeof exported2!=\"function\"))return running.set(file,{kind:\"crystal\",meta}),{ok:!0,kind:\"crystal\"};let addon={...meta,id:meta.name,filename,filename_:file,added:Date.now(),modified:Date.now(),size:source.length,exports:exported2};addon.filename=file;let instance;try{if(instance=typeof exported2==\"function\"?exported2.prototype?new exported2(addon):exported2(addon):exported2,typeof instance?.start!=\"function\")throw new Error(\"у плагина нет функции start()\");addon.instance=instance,pluginmanager_default.put(addon,!0),typeof instance.load==\"function\"&&await instance.load(),await instance.start()}catch(error){return console.error(\"[CrystalDiscord]\",file,error),attempt(\"stop\",()=>instance?.stop?.()),attempt(\"unpatch\",()=>BdApi.Patcher.unpatchAll(meta.name)),pluginmanager_default.put(addon,!1),{ok:!1,error:\"ошибка при запуске: \"+describe(error),stack:String(error?.stack??\"\").slice(0,600)}}return typeof instance.observer==\"function\"&&observers.add(instance),syncObserver(),running.set(file,{kind:\"bd\",meta,instance,addon}),{ok:!0,kind:\"bd\"}}var host={run(file,source){let result=chain.then(()=>start(file,source));return chain=result.catch(()=>{}),result},async stop(file){let item=running.get(file);if(!item)return{ok:!0};if(running.delete(file),item.kind!==\"bd\")return{ok:!0,restart:!0};observers.delete(item.instance),syncObserver(),pluginmanager_default.put(item.addon,!1);try{await item.instance.stop?.()}catch(error){return{ok:!1,error:\"ошибка при остановке: \"+describe(error)}}finally{attempt(\"unpatch\",()=>BdApi.Patcher.unpatchAll(item.meta.name))}return{ok:!0}},hasSettings:file=>typeof running.get(file)?.instance?.getSettingsPanel==\"function\",openSettings(file){let item=running.get(file);if(typeof item?.instance?.getSettingsPanel!=\"function\")return!1;try{let panel=item.instance.getSettingsPanel();return panel&&Modals.showAddonSettingsModal(item.meta.name,panel),!0}catch(error){return BdApi.UI.showToast(\"Настройки плагина не открылись: \"+describe(error),{type:\"error\"}),!1}}};__CRYSTAL__.resolve(host);})();\n\n})\n//# sourceURL=CrystalDiscord/bd-compat.js";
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
    boost: { freeMemory: true, lightRender: false, noAnimations: false, calmThemes: true },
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
    if (on && !msTimer) msTimer = setInterval(() => { if (document.hidden) memSweep(''); }, 180000);
    if (!on && msTimer) { clearInterval(msTimer); msTimer = null; }
  }
  document.addEventListener('visibilitychange', () => {
    clearTimeout(msHide);
    if (document.hidden && cfg.memSaver && !cfg.safeMode) msHide = setTimeout(() => memSweep('Discord свёрнут'), 30000);
  });
  const HASHED_CLASS = /\.([A-Za-z][\w-]*?)([_-])([\w-]{6})(?![\w-])/g;
  const ATTR_CLASS = /(\[class(?:Name)?\s*[*^$~|]?=\s*)(["']?)([^\]"']+)\2(\s*[is]?\])/g;
  const looksHashed = (hash) => /[A-Z0-9_-]/.test(hash);
  const ROOTS = ':root,html,html[class],.theme-dark,.theme-light,.theme-darker,.theme-midnight';
  const RENAMED_VARS = {
    'background-base-lower': ['background-primary', 'bg-base-primary', 'bg-overlay-chat'],
    'background-base-low': ['background-secondary', 'bg-base-secondary'],
    'background-base-lowest': ['background-tertiary', 'bg-base-tertiary', 'bg-overlay-app-frame'],
    'background-surface-high': ['background-secondary-alt', 'background-secondary'],
    'background-surface-higher': ['background-floating', 'bg-surface-overlay', 'background-secondary-alt'],
    'background-surface-highest': ['background-floating', 'bg-surface-overlay'],
    'modal-background': ['background-floating', 'background-primary'],
    'card-background-default': ['deprecated-card-bg', 'background-secondary-alt', 'background-secondary'],
    'background-mod-subtle': ['background-modifier-hover'],
    'background-mod-normal': ['background-modifier-active'],
    'background-mod-strong': ['background-modifier-selected'],
    'interactive-background-hover': ['background-modifier-hover'],
    'interactive-background-selected': ['background-modifier-selected'],
    'border-subtle': ['background-modifier-accent'],
    'input-background-default': ['channeltextarea-background', 'input-background'],
    'text-default': ['text-normal'],
    'text-strong': ['header-primary', 'text-normal'],
    'text-subtle': ['header-secondary', 'text-muted'],
    'interactive-text-default': ['interactive-normal'],
    'interactive-text-hover': ['interactive-hover'],
    'interactive-text-active': ['interactive-active'],
    'icon-default': ['interactive-normal'],
    'icon-strong': ['interactive-active', 'header-primary'],
    'brand-500': ['brand-experiment'],
    'background-brand': ['brand-experiment', 'brand-500'],
  };
  function renamedVars(css) {
    const defined = new Set([...css.matchAll(/(?:^|[{;\s])--([\w-]+)\s*:/g)].map((m) => m[1]));
    const used = new Set([...css.matchAll(/var\(\s*--([\w-]+)/g)].map((m) => m[1]));
    const lines = [];
    for (const [now, before] of Object.entries(RENAMED_VARS)) {
      const source = before.find((name) => defined.has(name));
      if (source && !defined.has(now) && !used.has(now)) lines.push('--' + now + ':var(--' + source + ')!important');
      if (!source) for (const name of before) if (used.has(name) && !defined.has(name) && !defined.has(now) && name !== now) lines.push('--' + name + ':var(--' + now + ')');
    }
    return lines.length ? '\n' + ROOTS + '{' + [...new Set(lines)].join(';') + '}' : '';
  }
  function classGroups(css) {
    const groups = {};
    for (const [, name, mark, hash] of css.matchAll(HASHED_CLASS)) {
      if (!looksHashed(hash)) continue;
      const key = mark === '_' ? hash : name + '-' + hash;
      (groups[key] || (groups[key] = new Set())).add(name);
    }
    return Object.fromEntries(Object.entries(groups).map(([key, names]) => [key, [...names]]));
  }
  function classMapMain(groups) {
    const runtimes = (window.__crystalWreqs || []).filter((r) => r && r.m);
    let count = 0;
    for (const r of runtimes) count += Object.keys(r.m).length;
    const cache = window.__crystalClasses && window.__crystalClasses.count === count ? window.__crystalClasses : null;
    const sheets = cache ? cache.sheets : new Map();
    if (!cache) {
      for (const r of runtimes) {
        for (const id in r.m) {
          const source = String(r.m[id]);
          if (source.length > 20000 || !source.includes('exports={')) continue;
          for (const [, name, hash] of source.matchAll(/"([A-Za-z][\w-]*?)_([\w-]{6})(?=[" ])/g)) {
            if (!sheets.has(hash)) sheets.set(hash, new Set());
            sheets.get(hash).add(name);
          }
        }
      }
      window.__crystalClasses = { count, sheets };
    }
    if (sheets.size < 500) return null;
    const result = {};
    for (const [key, names] of Object.entries(groups)) {
      if (sheets.has(key)) continue;
      let best = 0, found = [];
      for (const [hash, known] of sheets) {
        const score = names.reduce((sum, name) => sum + known.has(name), 0);
        if (!score || score < best) continue;
        if (score > best) { best = score; found = []; }
        found.push(hash);
      }
      const unsure = names.length >= 3 && best / names.length < 0.5;
      if (!found.length || unsure || found.length > (names.length === 1 ? 2 : 3)) continue;
      result[key] = names.reduce((map, name) => { const now = found.filter((hash) => sheets.get(hash).has(name)).map((hash) => name + '_' + hash); if (now.length) map[name] = now; return map; }, {});
    }
    return result;
  }
  function renameClasses(css, map) {
    const nowOf = (name, mark, hash) => (map[mark === '_' ? hash : name + '-' + hash] || {})[name];
    return css
      .replace(HASHED_CLASS, (all, name, mark, hash) => {
        const now = looksHashed(hash) ? nowOf(name, mark, hash) : null;
        if (!now) return all;
        return now.length === 1 ? '.' + now[0] : ':is(' + now.map((x) => '.' + x).join(',') + ')';
      })
      .replace(ATTR_CLASS, (all, head, quote, value, tail) => {
        const full = /^([A-Za-z][\w-]*?)([_-])([\w-]{6})$/.exec(value.trim());
        const now = full && looksHashed(full[3]) ? nowOf(full[1], full[2], full[3]) : null;
        const text = now ? now[0] : /[a-zA-Z](?:-|__)$/.test(value) ? value.replace(/(?:-|__)$/, '_') : value;
        return head + '"' + text + '"' + tail;
      });
  }

  const CLASS_RETRY = [2500, 6000, 12000, 25000];
  async function mapClasses(t, attempt = 0) {
    const groups = classGroups(t.built);
    if (!Object.keys(groups).length) return;
    const build = t.built;
    const map = await webFrame.executeJavaScript('(' + classMapMain.toString() + ')(' + JSON.stringify(groups) + ')').catch(() => null);
    if (t.built !== build) return;
    const before = JSON.stringify(t.classes || {});
    if (map) t.classes = map;
    if (map && JSON.stringify(map) !== before) { L('тема ' + t.file + ': обновлено групп классов ' + Object.keys(map).length + ' из ' + Object.keys(groups).length); t.veil = null; setStyle('theme-back-' + t.file, ''); applyStyles(); }
    if (attempt < CLASS_RETRY.length) setTimeout(() => { if (cfg.themes[t.file] && t.built === build) mapClasses(t, attempt + 1); }, CLASS_RETRY[attempt]);
  }
  function releaseTheme(t) {
    for (const url of t.urls || []) URL.revokeObjectURL(url);
    for (const face of t.faces || []) document.fonts.delete(face);
    t.urls = null; t.faces = null; t.classes = null; t.shown = ''; t.veil = null;
  }
  function openTheme(t) {
    t.urls = (t.assets || []).map(({ mime, data }) => URL.createObjectURL(new Blob([data], { type: mime })));
    t.faces = [];
    for (const font of t.fonts || []) {
      const asset = t.assets[font.asset];
      if (!asset || !font.family) continue;
      const bytes = asset.data;
      try {
        const face = new FontFace(font.family, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), { weight: font.weight || 'normal', style: font.style || 'normal', ...(font.unicodeRange ? { unicodeRange: font.unicodeRange } : {}) });
        t.faces.push(face);
        face.load().then(() => { if (t.faces && t.faces.includes(face)) document.fonts.add(face); }).catch((e) => L('тема ' + t.file + ': шрифт ' + font.family + ': ' + (e && e.message)));
      } catch (e) { L('тема ' + t.file + ': шрифт ' + font.family + ': ' + (e && e.message)); }
    }
    t.assets = null;
    mapClasses(t);
  }
  function showTheme(t, on) {
    if (!on) {
      if (t.urls) { releaseTheme(t); t.built = null; }
      setStyle('theme-file-' + t.file, ''); setStyle('theme-back-' + t.file, '');
      return;
    }
    if (t.built == null) { if (!t.building && !t.error) buildTheme(t); return; }
    if (!t.urls) openTheme(t);
    const key = JSON.stringify([t.classes, (cfg.boost || {}).calmThemes]);
    if (t.shown === key && document.getElementById('crystaldiscord-style-theme-file-' + t.file)) return;
    t.shown = key;
    const css = calmCss(renameClasses(t.built, t.classes || {}) + renamedVars(t.built)).replace(/crystal-asset:(\d+)/g, (_, i) => t.urls[i] || '');
    setStyle('theme-file-' + t.file, css);
    watchBackground();
  }

  const BACK_POINTS = [[0.3, 0.3], [0.5, 0.3], [0.7, 0.3], [0.3, 0.55], [0.5, 0.55], [0.7, 0.55], [0.5, 0.75], [0.08, 0.5], [0.9, 0.5]];
  const VEIL = 0.62;
  const alphaOf = (color) => {
    if (!color || color === 'transparent') return 0;
    const slash = /\/\s*([\d.]+)(%?)\s*\)$/.exec(color);
    if (slash) return slash[2] ? slash[1] / 100 : Number(slash[1]);
    const rgba = /^rgba\(.*,\s*([\d.]+)\s*\)$/.exec(color);
    return rgba ? Number(rgba[1]) : 1;
  };
  const carries = (el, url) => ['', '::before', '::after'].some((part) => getComputedStyle(el, part || null).backgroundImage.includes(url));
  function backgroundState(url) {
    const own = '#ec-root,#ec-set-panel,#ec-gem,#ec-toast,#ec-lightbox';
    const wide = (el) => { if (el === document.body || el === document.documentElement) return true; const box = el.getBoundingClientRect(); return box.width * box.height > innerWidth * innerHeight * 0.5; };
    const layers = [document.documentElement, ...[...document.querySelectorAll('body, #app-mount, #app-mount *')].slice(0, 400)].filter((el) => wide(el) && carries(el, url));
    const carrier = layers.length > 0;
    const inline = layers.map((el) => el.style.pointerEvents);
    layers.forEach((el) => { el.style.pointerEvents = 'auto'; });
    let seen = 0;
    const tops = new Set(), under = new Set();
    for (const [x, y] of BACK_POINTS) {
      const stack = document.elementsFromPoint(innerWidth * x, innerHeight * y).filter((el) => !el.closest(own));
      const blockers = [];
      let open = false;
      for (const el of stack) {
        if (layers.includes(el)) { open = !blockers.length; break; }
        if (alphaOf(getComputedStyle(el).backgroundColor) >= 0.9) blockers.push(el);
      }
      if (open) seen++;
      blockers.forEach((el, i) => { const box = el.getBoundingClientRect(); if (box.width * box.height > innerWidth * innerHeight * 0.04) (i ? under : tops).add(el); });
    }
    layers.forEach((el, i) => { el.style.pointerEvents = inline[i]; });
    return { carrier, seen, tops, under };
  }
  const selectorOf = (el) => {
    if (el === document.documentElement) return 'html';
    if (el === document.body) return 'body';
    if (el.id === 'app-mount') return '#app-mount';
    const hashed = [...el.classList].find((name) => /_[\w-]{6}$/.test(name));
    return hashed ? '.' + CSS.escape(hashed) : '';
  };
  function ensureBackground() {
    if (document.hidden || cfg.safeMode || document.querySelector('[class*="backdrop_"], #ec-root.open')) return;
    for (const t of themes) {
      if (!cfg.themes[t.file] || !t.urls || !(t.background >= 0)) continue;
      const url = t.urls[t.background];
      const state = backgroundState(url);
      if (state.carrier && state.seen >= 3) continue;
      const veil = t.veil || (t.veil = { carrier: false, rules: new Map() });
      const missing = !state.carrier && !veil.carrier;
      if (missing) veil.carrier = true;
      const paint = (el, value) => {
        const selector = selectorOf(el);
        if (!selector || veil.rules.get(selector) === value) return false;
        if (veil.rules.has(selector) && value === 'transparent') return false;
        veil.rules.set(selector, value);
        return true;
      };
      let changed = missing;
      for (const el of state.under) if (!state.tops.has(el)) changed = paint(el, 'transparent') || changed;
      for (const el of state.tops) {
        const selector = selectorOf(el);
        if (!selector || veil.rules.has(selector)) continue;
        const base = ['html', 'body', '#app-mount'].includes(selector);
        changed = paint(el, base ? 'transparent' : 'color-mix(in srgb,' + getComputedStyle(el).backgroundColor + ' ' + VEIL * 100 + '%,transparent)') || changed;
      }
      if (!changed) continue;
      const rules = [...veil.rules].map(([selector, value]) => (['html', 'body', '#app-mount'].includes(selector) ? selector : 'html ' + selector) + '{background-color:' + value + '!important}');
      const carrier = veil.carrier ? 'html body{background:url("' + url + '") center/cover no-repeat fixed!important}' : '';
      setStyle('theme-back-' + t.file, carrier + rules.join(''));
      L('тема ' + t.file + ': фон ' + (veil.carrier ? 'поставлен модом' : 'открыт') + ', слоёв ' + veil.rules.size);
      watchBackground();
    }
  }
  let backTimer = 0;
  function watchBackground() { clearTimeout(backTimer); backTimer = setTimeout(ensureBackground, 1500); }
  if (window.navigation) window.navigation.addEventListener('navigatesuccess', watchBackground);
  addEventListener('resize', watchBackground);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) watchBackground(); });

  const calmCss = (css) => ((cfg.boost || {}).calmThemes === false ? css : css.replace(/(animation(?:-iteration-count)?\s*:[^;}]*?)\binfinite\b/gi, (_, head) => head + '1'));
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
    for (const t of themes) showTheme(t, !off && !!cfg.themes[t.file]);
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
    // Размер шрифта: весь Discord считает размеры от размера шрифта страницы (rem), поэтому меняем его
    applyFontSize(off ? 100 : Math.max(70, Math.min(160, Number(T.fontSize) || 100)));
    const ms = Math.max(0, Math.min(400, Number(T.caretMs) || 0));
    const col = /^#[0-9a-f]{6}$/i.test(T.caretColor || '') ? T.caretColor : '#ffffff';
    setStyle('typing-caret', !off && T.caret
      ? `#ec-caret{position:fixed;left:0;top:0;width:2px;border-radius:2px;background:${col};pointer-events:none;z-index:99999;display:none;will-change:transform;transition:transform ${ms}ms ease,height ${ms}ms ease}` +
        `#ec-caret.blink{animation:ec-caret-blink 1.1s steps(1) infinite}@keyframes ec-caret-blink{0%,100%{opacity:1}50%{opacity:0}}` +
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
      bySource: (...searches) => (m, mod, id) => { try { const r = wreq(); const src = r && r.m && r.m[id] ? String(r.m[id]) : ''; return !!src && searches.every((x) => (x instanceof RegExp ? x.test(src) : src.includes(x))); } catch { return false; } },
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
          return { ok: false, error: 'Плагину нужна библиотека ZeresPluginLibrary или BDFDB: в CrystalDiscord их нет. Найди версию плагина без библиотеки.' };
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
        if (!(panel instanceof Node)) { if (typeof panel === 'string') { const d = document.createElement('div'); d.innerHTML = panel; panel = d; } else { showToast('Этот плагин рисует настройки через React: здесь они пока не открываются.'); return false; } }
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
  const BUILTIN_FILES = new Set(['NitroBypass.plugin.js', 'VoiceFinder.plugin.js', 'RoleVoice.plugin.js', 'MessageLogger.plugin.js', 'ServerPresence.plugin.js', 'AutoStream.plugin.js', 'FakeMute.plugin.js']);
  let hostReady = null;
  const ensureHost = () => hostReady || (hostReady = webFrame.executeJavaScript('(' + crystalPluginHost.toString() + ')()').catch((e) => { hostReady = null; throw e; }));
  const isBuiltinPlugin = (file) => BUILTIN_FILES.has(file);
  const TS_ERROR = 'Это исходник плагина для другого клиента (TypeScript). Нужен готовый файл .plugin.js.';
  const LIBS = {
    BDFDB: { file: '0BDFDB.plugin.js', test: /BDFDB_Global|0BDFDB/ },
    ZeresPluginLibrary: { file: '0PluginLibrary.plugin.js', test: /ZeresPluginLibrary|0PluginLibrary|ZLibrary/ },
  };
  const isLibrary = (file) => Object.values(LIBS).some((x) => x.file === file);
  const needsLibrary = (p) => (isLibrary(p.file) ? [] : Object.keys(LIBS).filter((name) => LIBS[name].test.test(p.source)));
  const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
  const watchCallbacks = new Map();
  let watchId = 0, folderTimer = 0;
  try { ipcRenderer.send('crystaldiscord:bd-reset'); } catch {}
  ipcRenderer.on('crystaldiscord:bd-watch-event', (_e, id, event, name) => { const cb = watchCallbacks.get(id); if (cb) { try { cb(event, name); } catch {} } });

  const bdBridge = {
    fs: (op, args) => {
      const answer = ipcRenderer.sendSync('crystaldiscord:bd-fs', String(op), args);
      if (!answer.error && ['write', 'rename', 'rm'].includes(op) && args.some((x) => typeof x === 'string' && /\.plugin\.js$/i.test(x))) {
        clearTimeout(folderTimer);
        folderTimer = setTimeout(() => syncPluginFolder().catch(() => {}), 700);
      }
      return answer;
    },
    hash: (algorithm, bytes) => {
      const answer = ipcRenderer.sendSync('crystaldiscord:bd-hash', String(algorithm), bytes);
      if (answer.error) throw new Error(answer.error);
      return answer.value;
    },
    watch: (target, callback) => {
      const id = ++watchId;
      watchCallbacks.set(id, callback);
      ipcRenderer.send('crystaldiscord:bd-watch', id, String(target));
      return () => { watchCallbacks.delete(id); ipcRenderer.send('crystaldiscord:bd-unwatch', id); };
    },
    net: (url, opts) => ipcRenderer.invoke('crystaldiscord:net-fetch', String(url), opts || {}),
    openExternal: (url) => { ipcRenderer.invoke('crystaldiscord:open-external', String(url)).catch(() => {}); },
    openPath: (target) => { ipcRenderer.invoke('crystaldiscord:open-path', String(target)).catch(() => {}); },
    legacyData: (name) => { const v = (cfg.pluginData || {})['bd:' + name]; return v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : null; },
    toggle: (kind, file, on) => { if (kind === 'plugin') togglePlugin(String(file), !!on).catch(() => {}); },
    reload: async (kind, file) => {
      const p = kind === 'plugin' && plugins.find((x) => x.file === file);
      if (p) { await stopPlugin(p); await runPlugin(p); }
    },
    log: (text) => L(String(text).slice(0, 400)),
  };

  function compatBootMain(code, bridge, key, dataPath) {
    if (window.__crystalBd) return;
    const runtimes = () => {
      const VC = window.__crystalVC || {};
      const list = [VC.wreqIsFallback ? null : VC.wreq, ...(VC.runtimes || []), ...(window.__crystalWreqs || []), VC.wreq].filter((r) => r && r.c && r.m);
      return list.sort((a, b) => Object.keys(b.c).length - Object.keys(a.c).length)[0] || null;
    };
    const find = (test) => {
      const r = runtimes();
      if (!r) return null;
      for (const id in r.c) {
        const ex = r.c[id] && r.c[id].exports;
        if (!ex || (typeof ex !== 'object' && typeof ex !== 'function') || ex === window) continue;
        let values = [ex];
        try { values = values.concat(Object.keys(ex).map((k) => { try { return ex[k]; } catch { return null; } })); } catch {}
        for (const v of values) { try { if (v && test(v)) return v; } catch {} }
      }
      return null;
    };
    let host = null, fail = null;
    const waiting = new Promise((done) => {
      let tries = 0;
      const timer = setInterval(() => {
        tries += 1;
        const react = find((m) => m.createElement && m.useState && m.cloneElement);
        const store = react && find((m) => m._dispatchToken && typeof m.getName === 'function' && m.getName() === 'UserStore');
        let me = null;
        try { me = store && store.getCurrentUser(); } catch {}
        if (!me && tries < 240) return;
        clearInterval(timer);
        if (!react) { fail = 'модули Discord не найдены'; done(); return; }
        try {
          (0, eval)(code)({ bridge, dataPath, webpack: runtimes, resolve: (h) => { host = h; } });
        } catch (e) { fail = String((e && e.stack) || e).slice(0, 500); }
        done();
      }, 250);
    });
    const guard = (name) => async (pass, ...args) => {
      if (pass !== key) throw new Error('доступ закрыт');
      await waiting;
      if (!host) return { ok: false, error: 'движок плагинов не запустился: ' + fail };
      return host[name](...args);
    };
    Object.defineProperty(window, '__crystalBd', { value: Object.freeze({ run: guard('run'), stop: guard('stop'), openSettings: guard('openSettings') }) });
  }
  let compatReady = false;
  function ensureCompat() {
    if (compatReady) return;
    const dir = ipcRenderer.sendSync('crystaldiscord:bd-paths').dir;
    if (contextBridge.executeInMainWorld) {
      contextBridge.executeInMainWorld({ func: compatBootMain, args: [BD_RUNTIME, bdBridge, token, dir] });
    } else {
      const name = '__crystal_' + token;
      contextBridge.exposeInMainWorld(name, bdBridge);
      webFrame.executeJavaScript('(' + compatBootMain.toString() + ')(' + [BD_RUNTIME].map((x) => JSON.stringify(x)) + ',window[' + JSON.stringify(name) + '],' + JSON.stringify(token) + ',' + JSON.stringify(dir) + ')').catch((e) => L('bd: ' + (e && e.message)));
    }
    compatReady = true;
  }
  const compatCall = (name, ...args) => {
    ensureCompat();
    return webFrame.executeJavaScript('window.__crystalBd.' + name + '(' + [token, ...args].map((x) => JSON.stringify(x)).join(',') + ')');
  };
  const pluginHostCall = (name, p, ...args) => {
    if (!isBuiltinPlugin(p.file)) return compatCall(name, p.file, ...args);
    return ensureHost().then(() => webFrame.executeJavaScript('window.__crystalPluginHost.' + name + '(' + [p.file, ...args].map((x) => JSON.stringify(x)).join(',') + ')'));
  };

  async function startPlugin(p) {
    await loaderReady;
    if (loaderStale() && !isBuiltinPlugin(p.file)) return { ok: true, waiting: true };
    if (/\.tsx?$/.test(p.file) || (/^\s*import\s.+from\s|definePlugin\s*\(/m.test(p.source) && /@vencord|definePlugin/.test(p.source) && !/module\.exports/.test(p.source))) return { ok: false, error: TS_ERROR };
    if (isBuiltinPlugin(p.file)) return pluginHostCall('run', p, p.source, { name: p.name, description: p.desc, version: p.version, author: p.author });
    for (const name of needsLibrary(p)) {
      const lib = plugins.find((x) => x.file === LIBS[name].file);
      if (!lib) return { ok: false, lib: name, error: tx('нужна библиотека ', 'needs the library ') + name };
      if (!cfg.plugins[lib.file]) { cfg.plugins[lib.file] = true; save(); }
      if (!lib.status || lib.status.stopped) await (lib.starting || (lib.starting = runPlugin(lib).finally(() => { lib.starting = null; })));
      if (!lib.status.ok) return { ok: false, error: tx('библиотека ' + name + ' не запустилась: ', 'library ' + name + ' failed: ') + lib.status.error };
    }
    if (/declarationFilter|mapDeclarations|\.declarations\b/.test(p.source) && !compatBoot.declarations) return { ok: true, restart: true, waiting: true };
    const result = await pluginHostCall('run', p, p.source);
    return result && result.ok && !compatBoot.on ? { ...result, restart: true } : result;
  }
  const GUARD_DELAY = 6000;
  async function guardedStart(p) {
    if (isBuiltinPlugin(p.file)) return startPlugin(p);
    ipcRenderer.send('crystaldiscord:guard-begin', p.file);
    try { return await startPlugin(p); }
    finally { setTimeout(() => ipcRenderer.send('crystaldiscord:guard-end', p.file), GUARD_DELAY); }
  }
  let heldPlugins = { all: false, files: [] };
  function startEnabledPlugin(p) {
    if (cfg.safeMode || !cfg.plugins[p.file]) return;
    if (!isBuiltinPlugin(p.file) && (heldPlugins.all || heldPlugins.files.includes(p.file))) {
      p.status = { ok: false, held: true, error: '' };
      L('plugin ' + p.file + ': не запущен после зависания');
      return;
    }
    runPlugin(p);
  }
  async function runPlugin(p) {
    try { p.status = await guardedStart(p); }
    catch (e) { p.status = { ok: false, error: (e && e.message) || String(e) }; }
    const st = p.status || (p.status = { ok: false, error: 'нет ответа' });
    L('plugin ' + p.file + ': ' + (st.waiting ? 'ждёт перезапуска Discord' : st.ok ? 'запущен (' + (st.kind === 'bd' ? 'BetterDiscord' : 'CrystalDiscord') + ')' : 'ОШИБКА: ' + st.error + (st.stack ? ' | ' + st.stack.replace(/\s+/g, ' ').slice(0, 300) : '')));
    try { if (tab === 'plugins') render(); } catch {}
    return st;
  }
  async function stopPlugin(p) {
    try {
      const r = p.status && p.status.waiting ? { ok: true } : await pluginHostCall('stop', p);
      p.status = r && r.ok ? (r.restart ? { ok: true, stopped: true, restart: true } : { ok: true, stopped: true }) : r;
    } catch (e) { p.status = { ok: false, error: (e && e.message) || String(e) }; }
    L('plugin ' + p.file + ': остановлен' + (p.status && p.status.restart ? ' (нужен перезапуск Discord)' : ''));
    return p.status;
  }
  async function togglePlugin(file, on) {
    const p = plugins.find((x) => x.file === file);
    if (!p) return;
    cfg.plugins[file] = on;
    save();
    await (on ? runPlugin(p) : stopPlugin(p));
    render();
  }
  async function syncPluginFolder() {
    const fresh = (await ipcRenderer.invoke('crystaldiscord:get-plugins')).map(parsePlugin);
    const before = plugins;
    plugins = fresh.map((p) => {
      const old = before.find((x) => x.file === p.file);
      return old && old.source === p.source ? old : p;
    });
    for (const p of plugins) {
      const old = before.find((x) => x.file === p.file);
      if (old === p || isBuiltinPlugin(p.file) || cfg.safeMode) continue;
      if (!old && isLibrary(p.file) && cfg.plugins[p.file] === undefined) cfg.plugins[p.file] = true;
      if (!cfg.plugins[p.file]) continue;
      if (old) await stopPlugin(old);
      await runPlugin(p);
    }
    save();
    render();
  }
  async function installLibrary(name) {
    const r = await ipcRenderer.invoke('crystaldiscord:install-library', name).catch((e) => ({ error: (e && e.message) || 'ошибка' }));
    if (!r || r.error) { toast(tx('Библиотека не скачалась: ', 'Library download failed: ') + (r && r.error)); return; }
    await syncPluginFolder();
    for (const p of plugins) if (cfg.plugins[p.file] && p.status && p.status.lib === name) await runPlugin(p);
    toast(tx('Библиотека установлена: ', 'Library installed: ') + name);
  }
  let loaderVersion = VERSION;
  const loaderStale = () => loaderVersion !== VERSION;
  const loaderReady = ipcRenderer.invoke('crystaldiscord:loader-version').then((v) => { loaderVersion = String(v || ''); }, () => { loaderVersion = ''; })
    .then(() => { if (loaderStale()) L('фоновая часть мода старее меню: ' + (loaderVersion || 'без номера') + ' и ' + VERSION); });
  async function restartDiscord() {
    clearTimeout(saveTimer);
    try { await ipcRenderer.invoke('crystaldiscord:set-config', JSON.parse(JSON.stringify(cfg))); } catch {}
    if (!loaderStale()) { location.reload(); return; }
    ipcRenderer.invoke('crystaldiscord:relaunch').catch(() => toast(tx('Закрой Discord через трей: правый клик по значку у часов, «Выйти из Discord». Потом открой снова.', 'Quit Discord from the tray: right-click its icon near the clock and choose "Quit Discord". Then open it again.'), true));
  }
  function staleNotice() {
    if (!loaderStale()) return null;
    return h('div', { class: 'ec-state warn ec-stale' }, h('div', {}, h('b', {}, tx('Мод обновился не до конца', 'The mod update is not finished')),
      h('div', {}, tx('Нужен полный перезапуск Discord, обычной перезагрузки окна мало. До него часть функций не работает.', 'Discord needs a full restart, reloading the window is not enough. Some features do not work until then.')),
      h('div', { class: 'ec-acts' }, h('button', { class: 'ec-btn sm', onclick: restartDiscord }, tx('Перезапустить Discord', 'Restart Discord')))));
  }
  function explainPluginError(st) {
    const text = String(st.error || '');
    if (st.lib) return tx('Этому плагину нужна библиотека ' + st.lib + '.', 'This plugin needs the ' + st.lib + ' library.');
    if (/^(библиотека|library) /.test(text)) return tx('Плагин зависит от библиотеки, а она сейчас не запускается.', 'The plugin depends on a library that does not start right now.');
    if (/Cannot (read propert|convert undefined|destructure)|is not a function|is not iterable|is undefined|of undefined|of null/i.test(text)) return tx('Плагин не нашёл нужную часть Discord. Обычно это значит, что его версия устарела: поищи свежую у автора.', 'The plugin could not find a part of Discord it needs. Usually its version is outdated: look for a newer one from the author.');
    if (/require\(|Node/i.test(text)) return tx('Плагину нужен доступ к системе, который мод не даёт ради безопасности.', 'The plugin needs system access that the mod does not grant for safety.');
    if (/Unexpected|SyntaxError/i.test(text)) return tx('В файле плагина ошибка: он скачан не полностью или это не плагин.', 'The plugin file is broken: it was not fully downloaded or it is not a plugin.');
    return tx('Плагин остановился с ошибкой.', 'The plugin stopped with an error.');
  }
  function pluginState(p) {
    const st = p.status;
    if (!st) return null;
    const restart = { text: tx('Перезапустить Discord', 'Restart Discord'), run: restartDiscord };
    if (st.held) return { kind: 'bad', text: tx('Не запущен: в прошлый раз Discord завис с этим плагином.', 'Not started: Discord froze with this plugin last time.'), acts: [{ text: tx('Всё равно запустить', 'Start anyway'), run: () => runPlugin(p).then(() => render()) }] };
    if (!st.ok) {
      const acts = st.lib && LIBS[st.lib] ? [{ text: tx('Скачать библиотеку', 'Download the library'), run: () => installLibrary(st.lib) }] : [{ text: tx('Запустить снова', 'Try again'), run: () => runPlugin(p).then(() => render()) }];
      return { kind: 'bad', text: explainPluginError(st), details: st.error, acts };
    }
    if (st.waiting && loaderStale()) return { kind: 'warn', text: tx('Включится после полного перезапуска Discord.', 'Will turn on after a full Discord restart.'), acts: [] };
    if (st.waiting) return { kind: 'warn', text: tx('Включится после перезапуска Discord.', 'Will turn on after restarting Discord.'), acts: [restart] };
    if (st.stopped) return st.restart ? { kind: 'warn', text: tx('Полностью выключится после перезапуска Discord.', 'Will fully turn off after restarting Discord.'), acts: [restart] } : null;
    if (st.restart) return { kind: 'warn', text: tx('Работает. Для полной совместимости перезапусти Discord один раз.', 'Running. Restart Discord once for full compatibility.'), acts: [restart] };
    return { kind: 'ok', text: tx('Работает', 'Running'), acts: [] };
  }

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
  const press = (fn) => ({ onclick: fn, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(e); } } });
  const toggle = (get, set) => {
    const sync = () => { el.classList.toggle('on', !!get()); el.setAttribute('aria-checked', String(!!get())); };
    const el = h('div', { class: 'ec-toggle', role: 'switch', tabindex: '0', ...press(() => { set(!get()); sync(); }) });
    sync();
    return el;
  };
  const row = (title, desc, control) =>
    h('div', { class: 'ec-row' }, h('div', { class: 'ec-row-t' }, h('b', {}, title), desc && h('span', {}, desc)), control);
  // строка, где настройки стоят под заголовком на всю ширину (когда кнопок много)
  const rowWide = (title, desc, control) =>
    h('div', { class: 'ec-row wide' }, h('div', { class: 'ec-row-t' }, h('b', {}, title), desc && h('span', {}, desc)), control);
  const btn = (text, fn, ghost) => h('button', { class: 'ec-btn' + (ghost ? ' ghost' : ''), onclick: fn }, text);

  // ---------- UI ----------
  const TITLE_FONT = [
    ['U+0-2FF,U+2000-206F', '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'],
    ['U+400-4FF,U+2116', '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'],
  ];
  function loadTitleFont() {
    for (const [unicodeRange, data] of TITLE_FONT) {
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const face = new FontFace('Crystal Prata', bytes.buffer, { unicodeRange });
      face.load().then(() => document.fonts.add(face)).catch((e) => L('title font: ' + (e && e.message)));
    }
  }
  const PANEL_CSS = `
/* Прочитать всё */
#cd-readall{display:flex;justify-content:center;width:72px;margin:6px 0 2px}
#cd-readall button{width:62px;min-height:30px;padding:4px 2px;border:0;border-radius:12px;background:#ffffff10;color:#dbdee1;font:700 9.5px/1.15 'gg sans','Segoe UI',system-ui,sans-serif;letter-spacing:-.01em;cursor:pointer;transition:background .18s,color .18s,box-shadow .2s,transform .12s;word-break:normal;overflow-wrap:normal}
#cd-readall button:hover{background:var(--ec-main);color:#fff;box-shadow:0 0 14px #9b7bf077}
#cd-readall button:active{transform:scale(.94)}
#cd-readall button:focus-visible{outline:2px solid #b49cff;outline-offset:2px}
#cd-readall.busy button{opacity:.7;cursor:default}
#cd-readall.done button{background:#3ddc97;color:#08070c;box-shadow:0 0 14px #3ddc9766}

#ec-root{position:fixed;inset:0;z-index:99999;display:none;place-items:center;background:#000b}
#ec-root.open{display:grid}
.ec-win{width:min(900px,94vw);height:min(640px,90vh);display:flex;background:var(--ec-bg);color:var(--ec-ink);border-radius:16px;overflow:hidden;font:14px var(--ec-body);box-shadow:0 20px 60px #000a;border:1px solid #ffffff14}
.ec-side{width:226px;background:var(--ec-deep);padding:18px 12px;display:flex;flex-direction:column;gap:4px}
.ec-logo{font:800 20px var(--ec-body);background:linear-gradient(90deg,#b49cff,#7a5bd6);-webkit-background-clip:text;color:transparent;padding:0 10px 14px}
.ec-tab{padding:9px 12px;border-radius:8px;cursor:pointer;color:var(--ec-mute)}
.ec-tab:hover{background:#ffffff0d;color:#fff}
.ec-tab.on{background:#9b7bf033;color:#fff}
.ec-grow{flex:1}
.ec-main{flex:1;overflow:auto;padding:46px 26px 22px}
.ec-main h2{margin:0 0 4px;font-size:18px}
.ec-sub{color:var(--ec-mute);margin:0 0 14px}
.ec-sec{margin:18px 0 6px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--ec-mute)}
.ec-row{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:11px 14px;background:var(--ec-card);border-radius:10px;margin-bottom:6px}
.ec-row-t{display:flex;flex-direction:column;gap:2px}
.ec-row-t span{color:var(--ec-mute);font-size:12px}
.ec-toggle{width:38px;height:22px;border-radius:11px;background:#2a2a33;position:relative;cursor:pointer;flex:none;transition:.15s}
.ec-toggle::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:.15s}
.ec-toggle.on{background:var(--ec-main)}
.ec-toggle.on::after{left:19px}
.ec-btn{background:var(--ec-main);color:#fff;border:0;border-radius:8px;padding:8px 14px;cursor:pointer;font:600 13px var(--ec-body);margin:6px 8px 0 0}
.ec-btn.ghost{background:var(--ec-lift)}
.ec-btn:hover{filter:brightness(1.15)}
.ec-note{color:var(--ec-mute);font-size:12px;margin-top:10px;line-height:1.5}
.ec-ctl{display:flex;align-items:center;gap:8px}
.ec-row.wide{flex-direction:column;align-items:stretch;gap:10px}.ec-row.wide .ec-ctl{flex-wrap:wrap}.ec-row.wide .ec-sel{min-width:200px}.ec-row.wide .ec-sel.sm{min-width:0}.ec-row.wide .ec-btn{margin:0}.ec-row.wide .ec-ctl .ec-toggle{margin-left:auto}
input.ec-color{width:36px;height:26px;border:0;background:none;padding:0;cursor:pointer}
select.ec-sel{background:var(--ec-lift);color:#fff;border:0;border-radius:6px;padding:6px}
.ec-x{cursor:pointer;color:var(--ec-mute)}.ec-x:hover{color:#fff}
.ec-stat{font:700 22px var(--ec-body);color:#fff}
.ec-ta{width:100%;min-height:130px;resize:vertical;background:var(--ec-deep);color:var(--ec-ink);border:1px solid #ffffff1a;border-radius:8px;padding:10px;font:12.5px/1.5 Consolas,monospace;outline:none;user-select:text}
.ec-ta:focus,.ec-in:focus{border-color:var(--ec-main)}
.ec-in{background:var(--ec-deep);color:var(--ec-ink);border:1px solid #ffffff1a;border-radius:8px;padding:8px 10px;font:13px var(--ec-body);outline:none;width:100%;box-sizing:border-box;user-select:text}
.ec-ok{color:#3ddc97}.ec-bad{color:#cdbdff}.ec-warn{color:#ffb84d}
.ec-hero{display:flex;align-items:center;gap:16px;margin-bottom:6px}
.ec-hero img{height:64px;image-rendering:auto}
.ec-badge{display:inline-block;padding:2px 10px;border-radius:99px;background:#9b7bf02e;color:var(--ec-lilac);font:700 12px var(--ec-body);margin-left:8px}
.ec-chk{display:flex;justify-content:space-between;gap:12px;padding:8px 14px;background:var(--ec-card);border-radius:8px;margin-bottom:4px;font-size:13px}
.ec-pre{white-space:pre-wrap;font:12px/1.5 Consolas,monospace;background:var(--ec-deep);border:1px solid #ffffff14;border-radius:8px;padding:10px;max-height:160px;overflow:auto;user-select:text;color:#b9b9c8}
.ec-sep{height:1px;margin:8px 10px;background:var(--background-modifier-accent,#ffffff1f);border:0}
#ec-set-head{display:flex;align-items:center;gap:8px;padding:6px 20px 6px 18px;font:700 12px/16px var(--ec-body);letter-spacing:.02em;color:#b49cff}
#ec-set-head img{height:18px;display:block}
.ec-set-item{display:flex;align-items:center;gap:12px;margin:1px 8px;padding:6px 10px;border-radius:4px;cursor:pointer;font:500 16px/20px var(--ec-body);color:var(--interactive-normal,#b5bac1)}
.ec-set-item svg{width:20px;height:20px;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ec-set-item img{width:20px;height:auto;flex:none}
.ec-set-item:hover{background:var(--background-modifier-hover,#ffffff10);color:var(--interactive-hover,#fff)}
.ec-set-item.on{background:#9b7bf033;color:#fff}
.ec-set-title{display:flex;align-items:center;gap:12px}
.ec-set-title img{height:34px}
#ec-gem{position:fixed;top:2px;right:232px;height:28px;z-index:99990;cursor:pointer;display:none;align-items:center;-webkit-app-region:no-drag;transition:transform .15s,filter .15s;filter:drop-shadow(0 0 4px #9b7bf066)}
#ec-gem.show{display:flex}
#ec-gem img{height:28px;display:block;pointer-events:none}
#ec-gem:hover{transform:translateY(-1px) scale(1.12);filter:drop-shadow(0 0 8px var(--ec-main))}
[data-ec-active] [role="tab"][aria-selected="true"]{background:transparent!important}
#ec-set-group{display:block;margin:0 0 4px;padding:0}
#ec-set-group>.ec-set-item{font-size:14px;line-height:18px;margin:1px 6px;padding:7px 10px;border-radius:8px}
#ec-set-group>#ec-set-head{padding:10px 16px 6px}
#ec-set-panel{position:absolute;inset:0;z-index:50;overflow:auto;background:var(--ec-bg);color:var(--ec-ink);font:14px var(--ec-body)}
.ec-set-inner{max-width:760px;margin:0 auto;padding:60px 40px 40px}
.ec-set-top{display:flex;align-items:center;justify-content:space-between;margin-bottom:16px}
.ec-set-title{font:800 28px var(--ec-body);background:linear-gradient(90deg,#b49cff,#7a5bd6);-webkit-background-clip:text;background-clip:text;color:transparent}
.ec-set-close{width:34px;height:34px;border-radius:50%;display:grid;place-items:center;cursor:pointer;border:2px solid #ffffff30;color:#c9c9d6;font-size:15px}
.ec-set-close:hover{border-color:var(--ec-main);color:#fff}
.ec-stabs{display:flex;gap:24px;border-bottom:1px solid #ffffff14;margin-bottom:18px}
.ec-stab{padding-bottom:10px;cursor:pointer;color:var(--ec-mute);font-weight:600;position:relative}
.ec-stab:hover{color:#d0d0dc}
.ec-stab.on{color:#fff}
.ec-stab.on::after{content:"";position:absolute;left:0;right:0;bottom:-1px;height:2px;background:var(--ec-main);box-shadow:0 0 10px var(--ec-main)}
.ec-in-set{padding:0!important;overflow:visible!important;flex:none!important}

.ec-tab{display:flex;align-items:center;gap:11px}
.ec-tab svg,.ec-qi svg,.ec-li svg,.ec-mem svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex:none}
.ec-tab img{width:18px;height:auto;flex:none}
.ec-side .ec-sep{margin:8px 4px}
.ec-head{display:flex;align-items:center;gap:10px;padding:2px 8px 12px}
.ec-head img{height:36px;display:block}
.ec-head b{display:block;font:800 16px var(--ec-body);color:#fff}
.ec-head span{font:12px Consolas,monospace;color:var(--ec-mute)}
.ec-quick{display:flex;align-items:center;gap:12px;padding:10px 12px;background:var(--ec-card);border:1px solid #ffffff0d;border-radius:11px;margin-bottom:6px}
.ec-qi{width:34px;height:34px;border-radius:9px;display:grid;place-items:center;background:#9b7bf022;color:var(--ec-lilac);flex:none}
.ec-qt{flex:1;font-weight:600}
.ec-sechead{display:flex;justify-content:space-between;align-items:center;margin:16px 2px 8px;font:700 12px var(--ec-body);color:var(--ec-mute)}
.ec-link{color:var(--ec-lilac);font-weight:700;cursor:pointer;background:none;border:0;font:700 12px var(--ec-body);padding:0}
.ec-link:hover{color:var(--ec-lilac)}
.ec-segs{display:flex;gap:6px;margin-bottom:14px}
.ec-seg{flex:1;height:8px;border-radius:4px;cursor:pointer;opacity:.4;transition:.15s;background:#2a2a33}
.ec-seg:hover{opacity:.8}
.ec-seg.on{opacity:1;box-shadow:0 0 12px currentColor}
.ec-mem{display:flex;align-items:center;gap:14px;padding:12px 14px;background:var(--ec-card);border:1px solid #ffffff0d;border-radius:11px;margin-bottom:10px}
.ec-mem b{font-weight:700}
.ec-mem .v{margin-left:auto;font:700 14px Consolas,monospace;white-space:nowrap}.ec-mem svg{color:var(--ec-mute)}.ec-mem .ec-link{white-space:nowrap}
.ec-list{background:var(--ec-card);border:1px solid #ffffff0d;border-radius:12px;overflow:hidden}
.ec-li{display:flex;align-items:center;gap:13px;padding:13px 14px;cursor:pointer;font-weight:600;color:var(--ec-ink)}
.ec-li+.ec-li{border-top:1px solid #ffffff0d}
.ec-li:hover{background:#ffffff0a}
.ec-li>svg:first-child{color:var(--ec-mute)}
.ec-li .m{margin-left:auto;font:12px Consolas,monospace;color:var(--ec-mute)}
.ec-li .m.warn{color:#ffb84d}.ec-li .m.ok{color:#3ddc97}
.ec-li .chev{width:14px;height:14px;opacity:.45;stroke-width:2.4}
.ec-more{margin-top:14px;padding-top:12px;border-top:1px solid #ffffff12;display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;color:var(--ec-mute);font-size:12px}
.ec-more .ec-btn{margin:0}
.ec-news{padding:12px 14px;background:var(--ec-card);border:1px solid #ffffff0d;border-radius:11px;margin-bottom:8px}
.ec-news b{color:#fff}.ec-news span{display:block;color:var(--ec-mute);font-size:12.5px;margin-top:3px;line-height:1.5}
.ec-stats{display:grid;grid-template-columns:1.6fr 1fr 1fr;gap:10px;margin-bottom:12px}
.ec-stat-c{background:var(--ec-card);border:1px solid #ffffff0d;border-radius:12px;padding:12px 14px}
.ec-stat-c small{display:flex;align-items:center;gap:8px;color:var(--ec-mute);font:600 12px var(--ec-body)}
.ec-stat-c small svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ec-stat-c .n{font:800 28px Consolas,monospace;color:#fff;margin-top:2px}
.ec-stat-c.g .n{color:#3ddc97}
.ec-bar{height:6px;border-radius:3px;background:#1c1c24;margin-top:8px;overflow:hidden}
.ec-bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#5b3fae,var(--ec-main));border-radius:3px;transition:width .2s}
.ec-prof-h{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;margin:10px 2px 6px;font:700 12px var(--ec-body);color:var(--ec-mute)}
.ec-prof-h .ec-link{margin-left:14px}
.ec-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.ec-chip{display:inline-flex;align-items:center;gap:8px;padding:5px 11px;border-radius:99px;background:var(--ec-lift);border:1px solid #ffffff14;cursor:pointer;font:600 12.5px var(--ec-body);color:var(--ec-ink)}
.ec-chip:hover{border-color:var(--ec-main)}
.ec-chip .x{opacity:.5}.ec-chip .x:hover{opacity:1;color:#cdbdff}
.ec-formrow{display:flex;gap:8px;margin:8px 0;align-items:center}
.ec-formrow .ec-in{flex:1}.ec-formrow .ec-btn{margin:0}
.ec-bigrow{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;background:var(--ec-card);border:1px solid #ffffff0d;border-radius:12px;cursor:pointer;margin:12px 0}
.ec-bigrow:hover{border-color:#9b7bf066}
.ec-bigrow b{display:block;font-weight:700}.ec-bigrow span{color:var(--ec-mute);font-size:12px}
.ec-bigrow svg{width:18px;height:18px;fill:none;stroke:var(--ec-mute);stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round;flex:none}
.ec-filters{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:10px 0 14px}
.ec-filters .ec-in{grid-column:1 / -1}
.ec-filters select{background:var(--ec-card);color:var(--ec-ink);border:1px solid #ffffff14;border-radius:9px;padding:9px 10px;font:600 13px var(--ec-body);outline:none}
.ec-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px;margin-bottom:6px}
.ec-card{background:var(--ec-card);border:1px solid #ffffff10;border-radius:12px;padding:11px 12px;transition:border-color .15s}
.ec-card.on{border-color:#9b7bf055}
.ec-card-top{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;margin-bottom:6px}
.ec-card-name{font:700 13px Consolas,monospace;color:#fff;min-width:0;overflow-wrap:anywhere}
.ec-card-top .sp{flex:1;min-width:4px}
.ec-tagb{font:700 10px var(--ec-body);padding:2px 7px;border-radius:5px;text-transform:uppercase;letter-spacing:.04em;background:#9b7bf026;color:var(--ec-lilac);white-space:nowrap}
.ec-tagb.own{background:#2a2a33;color:#c9c9d6}
.ec-card-i{width:18px;height:18px;cursor:pointer;color:var(--ec-mute);flex:none;display:grid;place-items:center}
.ec-card-i svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ec-card-i:hover{color:#fff}
.ec-card-desc{color:var(--ec-mute);font-size:12.5px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ec-card-desc.open{display:block;-webkit-line-clamp:unset}
.ec-lang{display:inline-flex;border:1px solid #ffffff1f;border-radius:8px;overflow:hidden;font:700 11.5px var(--ec-body)}
.ec-lang span{padding:5px 10px;cursor:pointer;color:var(--ec-mute)}
.ec-lang span:hover{color:#fff}
.ec-lang span.on{background:var(--ec-main);color:#fff}
.ec-win{position:relative}
.ec-win>.ec-lang{position:absolute;top:12px;right:14px;z-index:2}
.ec-set-right{display:flex;align-items:center;gap:12px}

#ec-root *::-webkit-scrollbar,#ec-set-panel::-webkit-scrollbar,#ec-set-panel *::-webkit-scrollbar,#ec-lightbox *::-webkit-scrollbar{width:5px!important;height:5px!important}
#ec-root *::-webkit-scrollbar-track,#ec-set-panel::-webkit-scrollbar-track,#ec-set-panel *::-webkit-scrollbar-track{background:transparent!important;border:0!important}
#ec-root *::-webkit-scrollbar-thumb,#ec-set-panel::-webkit-scrollbar-thumb,#ec-set-panel *::-webkit-scrollbar-thumb{background:#3a2f4f!important;border-radius:3px!important;border:0!important}
#ec-root *::-webkit-scrollbar-thumb:hover,#ec-set-panel::-webkit-scrollbar-thumb:hover,#ec-set-panel *::-webkit-scrollbar-thumb:hover{background:var(--ec-main)!important}
#ec-root *::-webkit-scrollbar-corner,#ec-set-panel::-webkit-scrollbar-corner,#ec-set-panel *::-webkit-scrollbar-corner,#ec-root *::-webkit-scrollbar-button,#ec-set-panel *::-webkit-scrollbar-button{background:transparent!important;display:none!important}
#ec-lightbox{position:fixed;inset:0;z-index:100000;background:#000d;display:flex;align-items:center;justify-content:center;overflow:hidden;cursor:zoom-out}
#ec-lightbox img{max-width:88vw;max-height:84vh;transform-origin:center;cursor:grab;user-select:none;border-radius:6px;box-shadow:0 10px 50px #000}
.ec-lb-bar{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;gap:8px;align-items:center;background:#100c18dd;border:1px solid #ffffff1a;border-radius:10px;padding:6px 8px;font:12px var(--ec-body);color:#c9c9d6;cursor:default;white-space:nowrap}
.ec-lb-bar .ec-btn{margin:0;padding:6px 10px}

.ec-ultra{display:flex;align-items:center;gap:16px;padding:16px 18px;margin:4px 0 14px;border-radius:14px;background:linear-gradient(135deg,#140d22,var(--ec-card));border:1px solid #9b7bf040}
.ec-ultra.on{border-color:var(--ec-main);box-shadow:0 0 0 1px #9b7bf055 inset}
.ec-ultra-t{flex:1;display:flex;flex-direction:column;gap:6px}
.ec-ultra-t b{font:800 17px var(--ec-body);color:#fff}
.ec-ultra-t span{font-size:12.5px;line-height:1.5;color:#b9b9c8}
.ec-ultra .ec-toggle{transform:scale(1.35);transform-origin:right center}
.ec-tgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px;margin:6px 0 10px}
.ec-tcard{background:var(--ec-card);border:1px solid #ffffff12;border-radius:12px;overflow:hidden}
.ec-tcard.on{border-color:var(--ec-main);box-shadow:0 0 0 1px #9b7bf055}
.ec-tprev{aspect-ratio:16/9;background:#141419}
.ec-tprev img{width:100%;height:100%;object-fit:cover;display:block}
.ec-tinfo{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px}
.ec-tinfo b{display:block;font-size:13px;color:#fff}.ec-tinfo span{display:block;font-size:11.5px;color:var(--ec-mute);margin-top:2px}
.ec-tinfo .ec-btn{margin:0;padding:6px 12px;white-space:nowrap}
.ec-tprev{position:relative}.ec-tacts{display:flex;flex-wrap:wrap;gap:6px;padding:0 12px 10px}.ec-tacts .ec-btn{margin:0;padding:5px 10px;font-size:12px}
.ec-tmock{position:absolute;inset:0;display:flex;gap:4px;padding:6px;box-sizing:border-box}
.ec-tmock i{display:block;border-radius:5px}.ec-tmock .a{width:12%}.ec-tmock .b{width:24%}.ec-tmock .c{flex:1;display:flex;flex-direction:column;gap:5px;padding:8px;border-radius:5px}
.ec-tmock .c i{height:8px;border-radius:4px}.ec-tmock .d{width:18%}
.ec-tbadge{position:absolute;left:8px;top:8px;background:#000a;color:#fff;font:700 10px var(--ec-body);padding:3px 7px;border-radius:99px}
.ec-terr{color:#ff8a8a;font-size:11px;padding:0 12px 10px;word-break:break-all}
.ec-main-top{display:flex;justify-content:flex-end;margin:-34px 0 8px}
input.ec-range{width:160px;accent-color:var(--ec-main);cursor:pointer}
.ec-volv{min-width:40px;text-align:right;font:700 13px var(--ec-body);color:#fff}
#ec-clock{position:fixed;right:12px;bottom:8px;z-index:9998;padding:3px 9px;border-radius:8px;background:#100c18cc;border:1px solid #ffffff14;color:#c9c9d6;font:600 12px var(--ec-body);pointer-events:none}
#ec-toast{position:fixed;left:50%;bottom:70px;transform:translateX(-50%);z-index:100001;padding:8px 14px;border-radius:10px;background:#100c18ee;border:1px solid #9b7bf055;color:#fff;font:600 13px var(--ec-body)}
.ec-area{width:100%;min-height:96px;resize:vertical;box-sizing:border-box;background:var(--ec-deep);border:1px solid #ffffff14;border-radius:8px;color:var(--ec-ink);padding:8px 10px;font:12px ui-monospace,Consolas,monospace}

.ec-hero{display:flex;gap:18px;align-items:center;padding:16px;margin:6px 0 4px;border-radius:14px;background:linear-gradient(135deg,#140d22,var(--ec-card));border:1px solid #9b7bf02e}
.ec-hero-thumb{flex:0 0 168px}.ec-hero-r{flex:1;min-width:0}.ec-hero-r p{margin:0 0 12px;font-size:13px;line-height:1.5;color:#d6d6e0}
.ec-hero-b{display:flex;gap:8px;flex-wrap:wrap}.ec-hero-b .ec-btn{margin:0}
.ec-thumb{position:relative;width:100%;aspect-ratio:7/5;border-radius:7px;overflow:hidden;border:1px solid #ffffff14}
.ec-presets{display:grid;grid-template-columns:repeat(auto-fill,minmax(128px,1fr));gap:10px;margin:6px 0 10px}
.ec-pcard{padding:6px;border-radius:10px;background:var(--ec-card);border:1px solid #ffffff12;cursor:pointer;text-align:center;transition:border-color .12s,transform .12s}
.ec-pcard:hover{border-color:#9b7bf077;transform:translateY(-1px)}.ec-pcard.on{border-color:var(--ec-main);box-shadow:0 0 0 1px #9b7bf055}
.ec-pcard b{display:block;margin-top:6px;font-size:12px;color:var(--ec-ink)}
.ec-crow{display:flex;align-items:center;gap:14px;padding:10px 12px;margin:6px 0;border-radius:12px;background:var(--ec-card);border:1px solid #ffffff10}
.ec-crow-t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}.ec-crow-t b{font-size:13px;color:#f0f0f6}.ec-crow-t span{font-size:12px;color:var(--ec-mute)}
.ec-crow .ec-btn{margin:0;padding:6px 12px}
input.ec-swatch{width:46px;height:46px;padding:0;border:1px solid #ffffff1f;border-radius:10px;background:none;cursor:pointer;flex:0 0 auto}
input.ec-swatch::-webkit-color-swatch-wrapper{padding:0}input.ec-swatch::-webkit-color-swatch{border:0;border-radius:9px}

#ec-root,#ec-set-panel,#ec-lightbox,#ec-toast,#ec-set-head,.ec-set-item{--ec-bg:#0e0a15;--ec-deep:#09060e;--ec-card:#171122;--ec-lift:#221a31;--ec-main:#8e6bf2;--ec-lilac:#cbb9ff;--ec-gold:#dcbd8f;--ec-ink:#f1ecf8;--ec-mute:#a79dba;--ec-line:#ffffff12;--ec-body:"gg sans","Noto Sans","Segoe UI",system-ui,sans-serif;--ec-title:"Crystal Prata","gg sans",Georgia,serif}
#ec-root button,#ec-root input,#ec-root select,#ec-set-panel button,#ec-set-panel input,#ec-set-panel select{font-family:var(--ec-body)}
#ec-root{background:#06040acc}
#ec-root.open .ec-win{animation:ec-in .22s cubic-bezier(.2,.8,.3,1)}
@keyframes ec-in{from{opacity:0;transform:scale(.985)}to{opacity:1;transform:none}}
.ec-win{width:min(1080px,95vw);height:min(740px,92vh);border-radius:22px;font:15px/1.4 var(--ec-body);background:radial-gradient(760px 380px at 88% -12%,#8e6bf22e,transparent 70%),radial-gradient(520px 300px at 34% 108%,#dcbd8f14,transparent 70%),var(--ec-bg);border:1px solid #dcbd8f33;box-shadow:0 40px 120px #000c,inset 0 1px 0 #ffffff14}
.ec-side{width:238px;padding:24px 14px 16px;background:#09060e99;border-right:1px solid var(--ec-line);overflow-y:auto}
.ec-head{gap:12px;padding:0 10px 22px}
.ec-head img{height:42px;filter:drop-shadow(0 6px 14px #8e6bf266)}
.ec-head b{font:400 18px/22px var(--ec-title)}
.ec-head span{font:500 12.5px var(--ec-body);color:var(--ec-gold)}
.ec-tab{gap:12px;padding:10px 12px;border-radius:11px;font-size:15px;font-weight:500;color:#bdb3cd;transition:background .14s,color .14s}
.ec-tab svg{width:19px;height:19px;stroke-width:1.7}
.ec-tab:hover{background:#ffffff0b;color:var(--ec-ink)}
.ec-tab.on{background:linear-gradient(90deg,#8e6bf24d,#8e6bf21a);color:#fff;box-shadow:inset 0 0 0 1px #cbb9ff2e}
.ec-tab.on svg{color:var(--ec-gold)}
.ec-tab:focus-visible,.ec-btn:focus-visible,.ec-link:focus-visible,.ec-toggle:focus-visible,.ec-tile:focus-visible,.ec-card-i:focus-visible,.ns-chip:focus-visible,.pf-sw:focus-visible{outline:2px solid var(--ec-gold);outline-offset:2px}
.ec-side .ec-sep{margin:10px 12px;background:var(--ec-line)}
.ec-main{padding:24px 36px 36px;scrollbar-gutter:stable}
.ec-main-top{margin:0 0 14px;gap:10px;align-items:center}
.ec-main h2{font:400 30px/38px var(--ec-title);letter-spacing:0;margin:0 0 6px;color:#fff}
.ec-sub{font-size:15px;line-height:1.5;margin:0 0 20px;max-width:64ch}
.ec-sec{display:block;margin:28px 0 10px;font:400 18px/24px var(--ec-title);letter-spacing:0;text-transform:none;color:var(--ec-ink)}
.ec-row{background:var(--ec-card);border:1px solid var(--ec-line);border-radius:14px;padding:15px 18px;margin-bottom:8px;gap:20px;transition:border-color .14s,background .14s}
.ec-row:hover,.ec-quick:hover{border-color:#cbb9ff33}
.ec-row-t{gap:4px}.ec-row-t b{font-size:15px;font-weight:600;color:#fff}.ec-row-t span{font-size:13.5px;line-height:1.45}
.ec-toggle{width:46px;height:26px;border-radius:13px;background:#3a3149;box-shadow:inset 0 1px 3px #0008;transition:background .18s}
.ec-toggle::after{top:3px;left:3px;width:20px;height:20px;background:#cfc6dc;box-shadow:0 2px 5px #0007;transition:left .18s cubic-bezier(.3,1.3,.5,1),background .18s}
.ec-toggle.on{background:linear-gradient(90deg,#7450e0,#a487ff)}
.ec-toggle.on::after{left:23px;background:linear-gradient(160deg,#fff3dd,#dcbd8f)}
.ec-btn{padding:10px 17px;border-radius:11px;font:600 14px var(--ec-body);background:linear-gradient(180deg,#9c7bfb,#7651e2);box-shadow:inset 0 1px 0 #ffffff40,0 6px 18px #5b36c955;transition:filter .14s,transform .08s}
.ec-btn:active{transform:translateY(1px)}
.ec-btn.ghost{background:var(--ec-lift);color:var(--ec-ink);box-shadow:inset 0 0 0 1px #ffffff14}
.ec-btn.gold{background:linear-gradient(180deg,#f0d9b2,#cfa96f);color:#2a1c08;box-shadow:inset 0 1px 0 #ffffff80}
.ec-btn.sm{margin:0;padding:7px 12px;font-size:13px;border-radius:9px}
.ec-link{font:600 13.5px var(--ec-body)}
.ec-in,.ec-ta,.ec-area{border-radius:11px;padding:11px 14px;font-size:14px;border-color:#ffffff1f}
.ec-in{font-family:var(--ec-body)}
.ec-in:focus,.ec-ta:focus,.ec-area:focus{border-color:var(--ec-main);box-shadow:0 0 0 3px #8e6bf233;outline:none}
select.ec-sel,.ec-filters select{background:var(--ec-lift);border:1px solid #ffffff1a;border-radius:10px;padding:10px 12px;font:500 14px var(--ec-body);color:var(--ec-ink)}
.ec-note{font-size:13.5px;line-height:1.5}
.ec-lang{border-radius:10px;border-color:#ffffff1f;font:600 12.5px var(--ec-body)}
.ec-lang span{padding:6px 11px}.ec-lang span.on{background:#8e6bf24d;color:#fff}
.ec-hero{position:relative;padding:22px 24px;margin:0 0 14px;gap:24px;border-radius:20px;border:1px solid #dcbd8f3d;background:radial-gradient(420px 220px at 12% 40%,#8e6bf24a,transparent 72%),linear-gradient(120deg,#22163a,#150f20 62%,#1d1620)}
.ec-home-hero{padding:30px 32px;gap:32px}
.ec-home-hero>img{height:128px;filter:drop-shadow(0 16px 34px #7a52f088)}
.ec-home-hero h2{font-size:38px;line-height:46px;margin:0}
.ec-home-hero .ec-sub{margin:4px 0 14px}
.ec-vers{display:flex;gap:8px;flex-wrap:wrap}
.ec-badge{margin:0;padding:5px 12px;font:600 13px var(--ec-body);background:#ffffff12;color:var(--ec-ink)}
.ec-badge.vip{background:linear-gradient(180deg,#f0d9b2,#cfa96f);color:#2a1c08}
.ec-tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:14px 0}
.ec-tile{display:flex;align-items:center;gap:14px;padding:16px 18px;border-radius:16px;background:var(--ec-card);border:1px solid var(--ec-line);color:var(--ec-ink);font:inherit;text-align:left;cursor:pointer;min-width:0;transition:border-color .14s,background .14s}
.ec-tile:hover{border-color:#dcbd8f66;background:#1d162b}
.ec-tile>svg{width:24px;height:24px;flex:none;fill:none;stroke:var(--ec-gold);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.ec-tile b{display:block;font-size:15.5px;font-weight:600;color:#fff}
.ec-tile span{display:block;font-size:13.5px;color:var(--ec-mute);margin-top:1px}
.ec-tile .warn{color:#ffb84d}.ec-tile .ok{color:#7fe0b4}
.ec-quick,.ec-mem{padding:14px 18px;gap:14px;border-radius:0;margin:0;background:none;border:0;border-top:1px solid var(--ec-line)}
.ec-group{border:1px solid var(--ec-line);border-radius:16px;background:var(--ec-card);overflow:hidden}
.ec-group>:first-child{border-top:0}
.ec-qi{width:auto;height:auto;background:none;color:var(--ec-lilac)}
.ec-qi svg{width:21px;height:21px;stroke-width:1.7}
.ec-qt{font-weight:500}
.ec-mem .v{font:600 14px var(--ec-body);font-variant-numeric:tabular-nums;color:var(--ec-ink)}
.ec-more{border:0;margin-top:16px;padding:0;font-size:13.5px}
.ec-stats{gap:10px}.ec-stat-c{border-radius:16px;padding:15px 18px;border-color:var(--ec-line)}
.ec-stat-c small{font:500 13.5px var(--ec-body)}
.ec-stat-c .n{font:400 32px/40px var(--ec-title);font-variant-numeric:lining-nums}
.ec-stat-c.g .n{color:var(--ec-gold)}
.ec-bar i{background:linear-gradient(90deg,#7450e0,#dcbd8f)}
.ec-prof-h{font:400 18px/24px var(--ec-title);color:var(--ec-ink);align-items:baseline;margin:26px 0 8px}
.ec-formrow{flex-wrap:wrap}
.ec-grid{grid-template-columns:repeat(auto-fill,minmax(290px,1fr));align-items:start}
.ec-card{border-radius:16px;padding:16px 18px;border-color:var(--ec-line)}
.ec-card:hover{border-color:#cbb9ff33}
.ec-card.on{border-color:#8e6bf27a;background:linear-gradient(160deg,#22183a,#171122 70%)}
.ec-card.bad{border-color:#ff8a8a59}
.ec-card-top{flex-wrap:nowrap;gap:8px;margin-bottom:8px}
.ec-card-name{font:600 15.5px/20px var(--ec-body)}
.ec-card-desc{font-size:13.5px;line-height:1.5}
.ec-card-tags{display:flex;gap:6px;margin-top:10px;flex-wrap:wrap}
.ec-tagb{font:500 12px var(--ec-body);text-transform:none;letter-spacing:0;border-radius:7px;padding:3px 9px}
.ec-tagb.own{background:#dcbd8f26;color:var(--ec-gold)}
.ec-state{display:flex;gap:9px;align-items:flex-start;margin-top:12px;padding:10px 12px;border-radius:11px;background:#ffffff0a;font-size:13px;line-height:1.45;color:var(--ec-ink)}
.ec-state::before{content:"";width:8px;height:8px;border-radius:50%;flex:none;margin-top:5px;background:#7fe0b4}
.ec-state.warn::before{background:#ffb84d}.ec-state.bad::before{background:#ff8a8a}
.ec-state code{display:block;margin-top:6px;font:12px/1.5 Consolas,monospace;color:var(--ec-mute);white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;max-height:140px;overflow:auto}
.ec-state code[hidden]{display:none}
.ec-acts{display:flex;gap:8px;flex-wrap:wrap;margin-top:10px}
.ec-list,.ec-bigrow,.ec-news,.ec-chk,.ec-ultra,.ec-tcard,.ec-pcard,.ec-crow{border-radius:16px;border-color:var(--ec-line)}
.ec-news{padding:18px 20px;margin-bottom:10px}.ec-news b{font:400 17px/24px var(--ec-title)}.ec-news span{font-size:14px;line-height:1.55}
.ec-ultra{background:linear-gradient(120deg,#22163a,#171122);border-color:#dcbd8f3d}
.ec-ultra-t b{font:400 20px/26px var(--ec-title)}.ec-ultra-t span{font-size:14px;color:var(--ec-mute)}
.ec-tcard.on,.ec-pcard.on{border-color:var(--ec-gold);box-shadow:0 0 0 1px #dcbd8f66}
.ec-tinfo b{font-size:15px}.ec-tinfo span{font-size:13px}
.ec-chip{font:500 13.5px var(--ec-body);padding:7px 14px;background:var(--ec-lift)}
.ec-stabs{gap:28px;margin-bottom:20px}.ec-stab{font-size:15px;padding-bottom:12px}
.ec-stab.on::after{background:var(--ec-gold);box-shadow:none}
#ec-set-panel{font:15px/1.4 var(--ec-body);background:radial-gradient(760px 380px at 80% -8%,#8e6bf22b,transparent 70%),var(--ec-bg)}
.ec-set-inner{max-width:820px}
.ec-set-top{margin-bottom:26px;gap:16px}
.ec-set-title{font:400 25px/32px var(--ec-title);background:none;color:#fff}
.ec-set-title img{height:38px}
#ec-set-head{color:var(--ec-gold)}
.ec-set-item.on{background:#8e6bf23d}
#ec-root .ec-find,#ec-set-panel .ec-find{position:relative;flex:1;max-width:340px;margin-right:auto;z-index:6}
.ec-find .ec-in{padding:9px 14px}
.ec-find-list{position:absolute;left:0;right:0;top:calc(100% + 6px);padding:6px;border-radius:14px;background:var(--ec-lift);border:1px solid #dcbd8f59;box-shadow:0 18px 44px #000b}
.ec-find-list[hidden]{display:none}
.ec-find-list .ec-note{margin:8px}
.ec-find-item{display:flex;align-items:center;gap:11px;width:100%;padding:9px 10px;border:0;border-radius:9px;background:none;color:var(--ec-ink);text-align:left;cursor:pointer}
.ec-find-item.on,.ec-find-item:hover{background:#8e6bf240}
.ec-find-item svg{width:17px;height:17px;flex:none;fill:none;stroke:var(--ec-gold);stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.ec-find-item img{height:17px}
.ec-find-item b{flex:1;min-width:0;font-size:14px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ec-find-item span{font-size:12.5px;color:var(--ec-mute)}
.ec-found{border-color:var(--ec-gold)!important;box-shadow:0 0 0 3px #dcbd8f40}
.ec-chip.on{background:#8e6bf24d;border-color:var(--ec-lilac);color:#fff}
.ec-chips button.ec-chip{font:500 13.5px var(--ec-body)}
.ec-by{color:var(--ec-mute);font-weight:500;font-size:12.5px}
.ec-card-top .ec-btn{white-space:nowrap;flex:none}
.ec-btn[disabled]{opacity:.6;cursor:default}
.ec-stale{margin:0 0 16px;padding:14px 16px;border:1px solid #ffb84d59}
.ec-stale b{color:#fff}
.ec-modes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:4px 0 8px}
.ec-mode{display:flex;flex-direction:column;align-items:flex-start;gap:4px;padding:16px 18px;border-radius:16px;border:1px solid var(--ec-line);background:var(--ec-card);color:var(--ec-ink);text-align:left;cursor:pointer}
.ec-mode:hover{border-color:#cbb9ff33}
.ec-mode.on{border-color:var(--ec-gold);background:linear-gradient(160deg,#2a2036,#171122 75%)}
.ec-mode svg{width:22px;height:22px;margin-bottom:6px;fill:none;stroke:var(--ec-gold);stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.ec-mode b{font-size:15.5px;font-weight:600;color:#fff}.ec-mode span{font-size:13px;line-height:1.4;color:var(--ec-mute)}
.ec-mode:focus-visible,.ec-find-item:focus-visible{outline:2px solid var(--ec-gold);outline-offset:2px}
@media (max-width:820px){.ec-modes{grid-template-columns:1fr}}
#ec-toast{font:500 14px var(--ec-body);padding:12px 18px;border-radius:13px;border-color:#dcbd8f59;box-shadow:0 14px 40px #000a}
@media (max-width:820px){.ec-side{width:190px}.ec-main{padding:20px 22px 28px}.ec-tiles,.ec-stats{grid-template-columns:1fr}.ec-home-hero{flex-direction:column;align-items:flex-start}}
@media (prefers-reduced-motion:reduce){#ec-root.open .ec-win{animation:none}.ec-toggle,.ec-toggle::after,.ec-btn,.ec-tab{transition:none}}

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
html.ec-xmas-on .ec-main-top{margin-top:18px}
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

  const EN = {"100% (обычный)": "100% (normal)", "Language / Язык": "Language / Язык", "Аркадный (8-бит)": "Arcade (8-bit)", "Быстро": "Fast", "Обычно": "Normal", "Плавно": "Smooth", "Очень плавно": "Very smooth", "Геймерский (в стиле CS)": "Gamer (CS style)", "Пиксельный (как в Minecraft)": "Pixel (Minecraft-like)", "Эпичный (в стиле Dota 2)": "Epic (Dota 2 style)", "Мягкий и круглый": "Soft and round", "Обычный Discord": "Default Discord", "Глитч": "Glitch", "Громкость звука набора": "Typing sound volume", "Добавить звук": "Add sound", "Загрузить тему": "Upload theme", "Звук набора": "Typing sound", "Картинка": "Picture", "Каталог тем": "Theme catalog", "Мои темы": "My themes", "Набор текста и шрифт": "Typing & font", "Звук на каждую букву в поле сообщения. «Добавить звук»: выбери MP3, WAV, OGG и др. (до 3 МБ), название файла станет названием звука.": "A sound for every letter in the message box. “Add sound”: pick an MP3, WAV, OGG etc. (up to 3 MB); the file name becomes the sound name.", "Курсор в поле сообщения плавно «доезжает» до каждой новой буквы, как SmoothType в Endcord.": "The cursor in the message box glides to each new letter, like SmoothType in Endcord.", "Меняется сразу во всём Discord (меню мода остаётся со своим шрифтом). Свои шрифты (TTF, OTF, WOFF, WOFF2) кидай в папку шрифтов и жми «Обновить».": "Changes all of Discord instantly (the mod menu keeps its own font). Drop your own fonts (TTF, OTF, WOFF, WOFF2) into the fonts folder and press “Refresh”.", "Готовые темы с GitHub: один клик, и тема скачана в папку тем и включена. Пока включена CSS-тема, свои цвета из вкладки «Цвета» не применяются, чтобы не перекрывать её.": "Ready-made themes from GitHub: one click and the theme is downloaded and enabled. While a CSS theme is on, your own colors from the Colors tab are paused so they don’t cover it.", "Если тема сломала внешний вид, выключи её здесь или включи «Безопасный режим» на главной странице.": "If a theme broke the look, turn it off here or enable Safe mode on the home page.", "Загрузи свою тему (.css, в том числе темы BetterDiscord). Мод сам скачает и вшьёт всё, что тема подгружает по ссылкам (@import, картинки, шрифты), иначе Discord их блокирует и тема не работает. Картинку для превью можно выбрать кнопкой «Картинка» или положить рядом с темой файл с тем же именем (.png/.jpg).": "Upload your own theme (.css, including BetterDiscord themes). The mod downloads and embeds everything the theme loads by link (@import, images); otherwise Discord blocks them and the theme doesn’t work. Pick a preview with the “Picture” button or put a file with the same name (.png/.jpg) next to the theme.", "Если выключить, мод не будет ничего скачивать сам. Проверить можно кнопкой ниже.": "If turned off, the mod won’t download anything by itself. You can check with the button below.", "Мод обновляется сам: при запуске Discord и раз в 6 часов он проверяет новую версию в репозитории CrystalDiscord на GitHub, скачивает её и включает при следующем запуске Discord. Настройки, темы и плагины не трогаются.": "The mod updates itself: when Discord starts and every 6 hours it checks the CrystalDiscord repository on GitHub for a new version, downloads it and turns it on at the next Discord launch. Settings, themes and plugins are kept.", "Новогодний режим: гирлянда, снег и шапка на кристалле": "New Year mode: garland, snow and a hat on the crystal", "Обновить": "Refresh", "Обновлять автоматически": "Update automatically", "Оптимизация": "Optimization", "Отпусти ползунок, чтобы услышать.": "Release the slider to hear it.", "Папка звуков": "Sounds folder", "Папка шрифтов": "Fonts folder", "Пересобрать": "Rebuild", "Плавный курсор": "Smooth cursor", "Пример плагина CrystalDiscord": "CrystalDiscord example plugin", "Проверить": "Test", "Проверить сейчас": "Check now", "Размер текста": "Text size", "Случайный из моих": "Random from mine", "Стандартный щелчок": "Standard click", "Удалить": "Delete", "Установить": "Install", "Шрифт и размер текста": "Font and text size", "Шрифт, плавный курсор и звук при наборе сообщений.": "Font, smooth cursor and sound while typing.", "Вкладка «Косметика» теперь показывает настоящие украшения аватара, таблички имени и эффекты профиля из магазина Discord, а также значки и стиль ника. Видно друзьям с CrystalDiscord через сервер синхронизации.": "The Cosmetics tab now shows real avatar decorations, nameplates and profile effects from the Discord shop, plus badges and name style. Friends with CrystalDiscord see them via the sync server.", "Настоящая косметика из магазина Discord: украшения аватара, таблички имени, эффекты профиля, значки и стиль ника. Видна тебе и друзьям с CrystalDiscord.": "Real cosmetics from the Discord shop: avatar decorations, nameplates, profile effects, badges and name style. Visible to you and friends with CrystalDiscord.", "Так твой профиль выглядит с косметикой из мода. Ниже можно поменять имя, юзернейм и «Обо мне».": "This is how your profile looks with the mod’s cosmetics. Below you can change your name, username and About me.", "Это визуальная подмена: на аккаунте ничего не покупается и не меняется. Каталог загружается обычным запросом твоего Discord к магазину, только на чтение.": "It’s a visual swap: nothing is bought or changed on your account. The catalog is loaded with a normal read-only request from your Discord to the shop.", "Косметика из магазина Discord": "Cosmetics from the Discord shop", "Красивый фон и полупрозрачные панели.": "A beautiful background and translucent panels.", "ClearVision в красных тонах.": "ClearVision in red.", "ClearVision в синих тонах.": "ClearVision in blue.", "ClearVision в зелёных тонах.": "ClearVision in green.", "Прозрачный Discord поверх картинки.": "Transparent Discord over a picture.", "Discord в стиле Android (Material You).": "Discord in Android style (Material You).", "Discord в стиле Spotify.": "Discord in Spotify style.", "Мягкие цвета и фоновая картинка.": "Soft colors and a background picture.", "Панели «матовое стекло» поверх картинки.": "Frosted-glass panels over a picture.", "Полностью чёрная тема для AMOLED-экранов.": "A fully black theme for AMOLED screens.", "Приглушённые розово-сосновые тона.": "Muted rose-pine tones.", "Rosé Pine потемнее.": "A darker Rosé Pine.", "Светлая версия Rosé Pine.": "The light version of Rosé Pine.", "Тема загружена и включена": "Theme uploaded and enabled", "Темы загружены и включены": "Themes uploaded and enabled", "Тема удалена": "Theme deleted", "Звук добавлен": "Sound added", "Звуки добавлены": "Sounds added", "Звук удалён": "Sound deleted", "Шрифт и размер применены": "Font and size applied", "Скачиваю…": "Downloading…", "Собираю тему…": "Building theme…", 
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
    'Discord ещё загружается. Стили появятся здесь сами через несколько секунд.': 'Discord is still loading. Styles will appear here in a few seconds.', 'Те же шрифты и эффекты, что Discord даёт с Nitro. Видят все пользователи CrystalDiscord.': 'The same fonts and effects Discord gives with Nitro. Visible to all CrystalDiscord users.', 'личные сообщения': 'direct messages', 'чат сервера': 'server chat', 'Эффект виден сразу, при наведении двигается': 'The effect is visible, and moves on hover', 'Здесь Discord показывает шрифт и цвет роли': 'Here Discord shows the font and the role color', 'Минимализм': 'Solid', 'Мультфильм': 'Toon', 'Выделение': 'Pop', 'Гамми': 'Gummy', 'Призма': 'Prism', 'Свой цвет': 'Custom color', 'Свои цвета': 'Custom colors',
    "Играет": "Playing", "Мод для Discord": "A mod for Discord", "Стиль ника": "Name style", "Шрифт": "Font", "Эффект": "Effect", "Градиент": "Gradient", "Цвет": "Color", "Табличка в списке участников": "Nameplate in the member list", "Выбрать файл": "Choose file", "По ссылке": "By link", "Сейчас как в Discord.": "Currently as in Discord.", "Сейчас стоит своя картинка.": "A custom image is set.", "PNG, JPG, WEBP или анимированный GIF до 8 МБ, лучше квадратный.": "PNG, JPG, WEBP or animated GIF up to 8 MB, preferably square.", "PNG, JPG, WEBP или анимированный GIF до 10 МБ, примерно 600×240.": "PNG, JPG, WEBP or animated GIF up to 10 MB, about 600×240.", "Баннер": "Banner", "Видят все пользователи CrystalDiscord. Файл загружается на бесплатный хостинг catbox.moe и доступен по ссылке, поэтому не ставь личные фото. В обычном Discord у тебя остаются настоящие аватар и баннер.": "Visible to all CrystalDiscord users. The file is uploaded to the free catbox.moe host and anyone with the link can open it, so do not use private photos. In regular Discord your real avatar and banner stay.", "Свой значок · VIP": "Custom badge · VIP", "Доступно с VIP: своё название и картинка PNG или GIF. Значок видят все пользователи CrystalDiscord в твоём профиле.": "Available with VIP: your own title and a PNG or GIF image. All CrystalDiscord users see the badge in your profile.", "Отображаемое имя": "Display name", "Видят все пользователи CrystalDiscord. Пусто: как в Discord.": "Visible to all CrystalDiscord users. Empty means as in Discord.", "Юзернейм": "Username", "Меняется только у тебя на экране. У других остаётся настоящий, чтобы никто не мог выдать себя за другого.": "Changes only on your screen. Others see the real one, so nobody can impersonate someone else.", "Обо мне": "About me", "Вернуть как в Discord": "Restore Discord defaults", "Косметика включена": "Cosmetics enabled", "Выключи, чтобы вернуть свой обычный профиль.": "Turn off to get your regular profile back.", "Украшение": "Decoration", "Табличка": "Nameplate", "Значки": "Badges", "Снять всё": "Remove all", "Значки и ник": "Badges and name", "Прочее": "Other", "Обновить каталог": "Refresh catalog", "Каталог не загрузился. Открой один раз Магазин в Discord и нажми «Обновить каталог».": "The catalog did not load. Open the Discord Shop once and press \"Refresh catalog\".", "Ничего не найдено.": "Nothing found.", "Загружаю каталог Discord…": "Loading the Discord catalog…", "Убрать стиль ника": "Remove name style", "Убрать все значки": "Remove all badges", "Discord ещё загружается…": "Discord is still loading…", "Discord ещё загружается.": "Discord is still loading.", "Показывать косметику других": "Show cosmetics of others", "Косметику видно у всех, кто пользуется CrystalDiscord, даже если вы не друзья. Выключи, чтобы видеть только свою.": "You see cosmetics of everyone who uses CrystalDiscord, even if you are not friends. Turn off to see only your own.", "VIP-значки": "VIP badges", "Значки устройств": "Device badges", "Вернуть всё как в Discord": "Restore everything to Discord defaults", "Ещё не проверялось. Первая проверка идёт через полминуты после запуска Discord.": "Not checked yet. The first check runs half a minute after Discord starts.", "Скопировать всё": "Copy all", "Скопировать у другого пользователя": "Copy from another user", "Картинка загружена, нажми «Сохранить значок».": "Image uploaded, press \"Save badge\".", "Сохранить значок": "Save badge", "Значка пока нет.": "No badge yet.",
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
    if ((m = /^Твои темы \((\d+)\): во вкладке «Мои темы»\.$/.exec(s))) return 'Your themes (' + m[1] + ') are in the “My themes” tab.';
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

  const plugUi = { q: '', filter: 'all', tag: '', form: false, sets: false, name: '', codeForm: false, code: '', codeName: '', page: 'mine', category: '' };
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
      key: 'p:' + p.file, name: p.name, desc: p.desc || p.file, tag: 'Свои', pop: false, own: true, state: pluginState(p),
      get: () => !!cfg.plugins[p.file], set: (v) => { togglePlugin(p.file, v).catch(() => {}); },
      settings: p.status && p.status.ok && !p.status.stopped && !p.status.waiting && p.status.kind === 'bd' && cfg.plugins[p.file] ? () => pluginHostCall('openSettings', p).then((ok) => { if (ok) closeMenuForPlugin(); else toast(tx('У этого плагина нет настроек', 'This plugin has no settings')); }).catch((e) => toast(tx('Настройки не открылись: ', 'Settings did not open: ') + (e && e.message), true)) : null,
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

  const CATALOG_CATEGORIES = [['', 'Все', 'All'], ['look', 'Вид', 'Look'], ['chat', 'Чат', 'Chat'], ['people', 'Люди', 'People'], ['voice', 'Голос', 'Voice'], ['media', 'Медиа', 'Media']];
  const shop = { state: 'idle', items: [], error: '', busy: new Set() };
  async function loadShop(force) {
    if (shop.state === 'loading') return;
    shop.state = 'loading';
    const r = await ipcRenderer.invoke('crystaldiscord:catalog-get', !!force).catch((e) => ({ ok: false, error: e && e.message }));
    Object.assign(shop, r && r.ok ? { state: 'ready', items: r.plugins, error: '' } : { state: 'failed', error: (r && r.error) || '' });
    if (tab === 'plugins') render();
  }
  async function installFromShop(item) {
    if (shop.busy.has(item.id)) return;
    shop.busy.add(item.id); render();
    try {
      const needs = item.library && LIBS[item.library];
      if (needs && !plugins.some((p) => p.file === needs.file)) {
        const lib = await ipcRenderer.invoke('crystaldiscord:install-library', item.library);
        if (lib.error) throw new Error(item.library + ': ' + lib.error);
      }
      const r = await ipcRenderer.invoke('crystaldiscord:catalog-install', item.id);
      if (r.error) throw new Error(r.error);
      cfg.plugins[r.file] = true; save();
      await syncPluginFolder();
      const p = plugins.find((x) => x.file === r.file);
      const st = p && p.status;
      toast(st && !st.ok ? tx('Установлен, но не запустился: ', 'Installed, but did not start: ') + item.id : tx('Установлен: ', 'Installed: ') + item.id, !!(st && !st.ok));
    } catch (e) { toast(tx('Не установился ', 'Could not install ') + item.id + ': ' + ((e && e.message) || e), true); }
    shop.busy.delete(item.id); render();
  }
  function shopCard(item) {
    const mine = plugins.find((p) => p.file === item.file);
    const outdated = mine && verCmp(item.version, mine.version) > 0;
    const busy = shop.busy.has(item.id);
    const state = mine ? pluginState(mine) : null;
    const button = busy ? h('button', { class: 'ec-btn sm', disabled: '' }, tx('Ставлю…', 'Installing…'))
      : !mine ? h('button', { class: 'ec-btn sm', onclick: () => installFromShop(item) }, tx('Установить', 'Install'))
        : outdated ? h('button', { class: 'ec-btn gold sm', onclick: () => installFromShop(item) }, tx('Обновить до ', 'Update to ') + item.version)
          : h('button', { class: 'ec-btn ghost sm', onclick: () => { Object.assign(plugUi, { page: 'mine', q: mine.name, filter: 'all', tag: '' }); render(); } }, tx('Установлен', 'Installed'));
    return h('div', { class: 'ec-card' + (mine ? ' on' : '') },
      h('div', { class: 'ec-card-top' }, h('b', { class: 'ec-card-name' }, item.id), h('span', { class: 'sp' }), button),
      h('div', { class: 'ec-card-desc open' }, tx(item.ru, item.en)),
      h('div', { class: 'ec-card-tags' },
        item.tested ? h('span', { class: 'ec-tagb' }, tx('Проверен с модом', 'Tested with the mod')) : null,
        h('button', { class: 'ec-link ec-by', title: item.source, onclick: () => ipcRenderer.invoke('crystaldiscord:vc-open-external', item.source) }, item.author + ', ' + item.version)),
      state && state.kind === 'bad' ? h('div', { class: 'ec-state bad' }, h('div', {}, state.text)) : null);
  }
  function tabShop() {
    if (loaderStale()) return [h('div', { class: 'ec-note' }, tx('Каталог откроется после полного перезапуска Discord.', 'The catalog will open after a full Discord restart.'))];
    if (shop.state === 'idle') loadShop();
    if (shop.state === 'failed') return [h('div', { class: 'ec-state bad' }, h('div', {}, tx('Каталог не загрузился. Проверь интернет и попробуй ещё раз.', 'The catalog did not load. Check your connection and try again.'), shop.error ? h('code', {}, shop.error) : null, h('div', { class: 'ec-acts' }, h('button', { class: 'ec-btn sm', onclick: () => { loadShop(true); render(); } }, tx('Загрузить снова', 'Load again')))))];
    if (!shop.items.length) return [h('div', { class: 'ec-note' }, tx('Загружаю каталог…', 'Loading the catalog…'))];
    const grid = h('div', { class: 'ec-grid' });
    const search = h('input', { class: 'ec-in', type: 'search', placeholder: tx('Поиск по каталогу', 'Search the catalog') });
    const chips = h('div', { class: 'ec-chips' });
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      const list = shop.items.filter((x) => (!plugUi.category || x.category === plugUi.category) && (!q || [x.id, x.ru, x.en, x.author].join(' ').toLowerCase().includes(q)));
      grid.replaceChildren(...(list.length ? list.map(shopCard) : [h('div', { class: 'ec-note' }, tx('Ничего не нашлось', 'Nothing found'))]));
      chips.replaceChildren(...CATALOG_CATEGORIES.map(([id, ru, en]) => h('button', { class: 'ec-chip' + (plugUi.category === id ? ' on' : ''), onclick: () => { plugUi.category = id; draw(); } }, tx(ru, en))));
    };
    search.addEventListener('input', draw);
    draw();
    return [search, chips, grid,
      h('div', { class: 'ec-note' }, tx('Плагины пишут другие авторы. Каждая версия закреплена: мод ставит только файл с той же контрольной суммой, что в каталоге. Плагины без метки «Проверен с модом» мы ещё не проверили в деле.', 'Plugins are made by other authors. Every version is pinned: the mod only installs a file with the same checksum as in the catalog. Plugins without the "Tested with the mod" label have not been tried yet.'))];
  }
  function tabMods() {
    const pages = [['mine', tx('Мои плагины', 'My plugins')], ['shop', tx('Каталог', 'Catalog')]];
    const head = [
      h('h2', {}, labelOf('plugins')),
      h('div', { class: 'ec-stabs' }, pages.map(([id, title]) => h('div', { class: 'ec-stab' + (plugUi.page === id ? ' on' : ''), role: 'button', tabindex: '0', ...press(() => { plugUi.page = id; render(); }) }, title))),
    ];
    return plugUi.page === 'shop' ? [...head, ...tabShop()] : [...head, ...tabMine()];
  }
  function tabMine() {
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
        const desc = h('div', { class: 'ec-card-desc', title: i.desc, onclick: () => desc.classList.toggle('open') }, i.desc);
        const icon = (id, title, fn) => h('span', { class: 'ec-card-i', title, role: 'button', tabindex: '0', ...press((e) => { e.stopPropagation(); fn(); }) }, iconFor(id));
        const st = i.state;
        const details = st && st.details && st.details !== st.text ? h('code', { hidden: '' }, st.details) : null;
        const card = h('div', { class: 'ec-card' + (i.get() ? ' on' : '') + (st && st.kind === 'bad' ? ' bad' : '') },
          h('div', { class: 'ec-card-top' },
            h('b', { class: 'ec-card-name', title: i.name }, i.name),
            h('span', { class: 'sp' }),
            i.settings ? icon('gear', tx('Настройки плагина', 'Plugin settings'), i.settings) : null,
            i.own && i.del ? icon('trash', tx('Удалить плагин', 'Delete plugin'), i.del) : null,
            toggle(i.get, (v) => { i.set(v); card.classList.toggle('on', v); updateStats(); })),
          desc,
          i.pop ? h('div', { class: 'ec-card-tags' }, h('span', { class: 'ec-tagb' }, 'Популярное')) : null,
          st && i.get() || st && st.acts.length && st.kind === 'warn' ? h('div', { class: 'ec-state ' + st.kind }, h('div', {}, st.text, details)) : null,
          st && (i.get() || st.kind === 'warn') && (st.acts.length || details) ? h('div', { class: 'ec-acts' },
            st.acts.map((x) => h('button', { class: 'ec-btn sm', onclick: x.run }, x.text)),
            details ? h('button', { class: 'ec-btn ghost sm', onclick: () => { details.hidden = !details.hidden; } }, tx('Подробности', 'Details')) : null) : null);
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
      h('p', { class: 'ec-sub' }, tx('Включай то, что нужно, и добавляй свои плагины BetterDiscord.', 'Turn on what you need and add your own BetterDiscord plugins.')),
      vcRestart ? h('div', { class: 'ec-state warn', style: 'margin:0 0 14px' }, h('div', {}, tx('Плагины оптимизации изменятся после перезапуска Discord.', 'Optimization plugins will change after restarting Discord.'), h('div', { class: 'ec-acts' }, h('button', { class: 'ec-btn sm', onclick: restartDiscord }, tx('Перезапустить Discord', 'Restart Discord'))))) : null,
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
      h('div', { class: 'ec-note', style: 'margin:0 2px 6px' }, tx('Подходят плагины BetterDiscord (.plugin.js). Выбери файл, вставь код или перенеси плагины из установленного BetterDiscord. Если плагин не запустится, в его карточке будет написано почему.', 'BetterDiscord plugins (.plugin.js) are supported. Pick a file, paste the code, or import plugins from an existing BetterDiscord install. If a plugin does not start, its card will say why.')),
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

  const LOAD_MODES = [
    { id: 'beauty', icon: 'themes', name: ['Красота', 'Beauty'], desc: ['Все анимации, размытие и эффекты тем', 'All animations, blur and theme effects'], set: { lightRender: false, noAnimations: false, calmThemes: false } },
    { id: 'balance', icon: 'patch', name: ['Баланс', 'Balance'], desc: ['Красиво, но без бесконечных анимаций', 'Looks good, without endless animations'], set: { lightRender: false, noAnimations: false, calmThemes: true } },
    { id: 'speed', icon: 'opt', name: ['Скорость', 'Speed'], desc: ['Без размытия, теней и анимаций', 'No blur, shadows or animations'], set: { lightRender: true, noAnimations: true, calmThemes: true } },
  ];
  function loadModes(boost) {
    const isOn = (mode) => Object.entries(mode.set).every(([k, v]) => (boost[k] === undefined ? DEFAULTS.boost[k] : boost[k]) === v);
    return h('div', { class: 'ec-modes' }, LOAD_MODES.map((mode) => h('button', {
      class: 'ec-mode' + (isOn(mode) ? ' on' : ''), 'aria-pressed': String(isOn(mode)),
      onclick: () => { Object.assign(boost, mode.set); save(); applyStyles(); render(); },
    }, iconFor(mode.icon), h('b', {}, tx(...mode.name)), h('span', {}, tx(...mode.desc)))));
  }

  const SEARCH_LIMIT = 8;
  const SEARCH_PAGES = ['opt', 'plugins', 'updater', 'backup'];
  const SEARCH_STATIC = [
    ['home', 'Безопасный режим', 'Safe mode'], ['home', 'Память', 'Memory'], ['themes', 'Цвета', 'Colors'], ['themes', 'Шрифт и набор текста', 'Font and typing'],
    ['shop', 'Каталог плагинов', 'Plugin catalog'], ['themes', 'Каталог тем', 'Theme catalog'], ['themes', 'Мои темы', 'My themes'], ['profile', 'Стиль ника', 'Name style'], ['profile', 'Аватар и баннер', 'Avatar and banner'],
    ['profile', 'Отображаемое имя', 'Display name'], ['profile', 'Обо мне', 'About me'], ['cosmetics', 'Украшение аватара', 'Avatar decoration'], ['cosmetics', 'Табличка имени', 'Nameplate'],
    ['cosmetics', 'Эффект профиля', 'Profile effect'], ['cosmetics', 'Значки', 'Badges'], ['patch', 'Журнал и диагностика', 'Log and diagnostics'], ['news', 'История версий', 'Version history'],
  ];
  function searchIndex() {
    const items = SEARCH_STATIC.map(([page, ru, en]) => ({ page, title: tx(ru, en), text: (ru + ' ' + en).toLowerCase() }));
    for (const page of SEARCH_PAGES) {
      const box = h('div', {}, (page === 'plugins' ? tabMine() : PAGES()[page]()).flat().filter(Boolean));
      applyLang(box);
      for (const node of box.querySelectorAll('.ec-row, .ec-card')) {
        const title = (node.querySelector('b') || node).textContent.trim();
        if (title) items.push({ page, title, text: node.textContent.toLowerCase() });
      }
    }
    return items;
  }
  function openResult(item) {
    if (item.page === 'shop') { plugUi.page = 'shop'; tab = 'plugins'; render(); return; }
    if (item.page === 'plugins') Object.assign(plugUi, { page: 'mine', q: '', filter: 'all', tag: '' });
    tab = item.page;
    render();
    const inMenu = rootEl && rootEl.classList.contains('open');
    const place = inMenu ? mainEl : setPanel;
    const hit = place && [...place.querySelectorAll('.ec-row, .ec-card')].find((n) => (n.querySelector('b') || n).textContent.trim() === item.title);
    if (!hit) return;
    hit.scrollIntoView({ block: 'center' });
    hit.classList.add('ec-found');
    setTimeout(() => hit.classList.remove('ec-found'), 1800);
  }
  function searchBox() {
    let index = null, picked = 0, shown = [];
    const list = h('div', { class: 'ec-find-list', hidden: '' });
    const input = h('input', { class: 'ec-in', type: 'search', placeholder: tx('Найти настройку или плагин', 'Find a setting or plugin'), 'aria-label': tx('Поиск по меню', 'Search the menu') });
    const draw = () => {
      const words = input.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      if (words.length) index = index || searchIndex();
      const score = (item) => (item.title.toLowerCase().startsWith(words[0]) ? 0 : item.title.toLowerCase().includes(words[0]) ? 1 : 2);
      shown = words.length ? index.filter((item) => words.every((w) => item.text.includes(w))).sort((a, b) => score(a) - score(b)).slice(0, SEARCH_LIMIT) : [];
      picked = Math.min(picked, Math.max(0, shown.length - 1));
      list.hidden = !words.length;
      list.replaceChildren(...(shown.length ? shown.map((item, i) => h('button', {
        class: 'ec-find-item' + (i === picked ? ' on' : ''), onmousedown: (e) => e.preventDefault(), onclick: () => openResult(item),
      }, iconFor(item.page === 'shop' ? 'plugins' : item.page), h('b', {}, item.title), h('span', {}, labelOf(item.page === 'shop' ? 'plugins' : item.page)))) : [h('div', { class: 'ec-note' }, tx('Ничего не нашлось. Попробуй другое слово.', 'Nothing found. Try another word.'))]));
    };
    input.addEventListener('input', () => { picked = 0; draw(); });
    input.addEventListener('blur', () => { list.hidden = true; });
    input.addEventListener('focus', draw);
    input.addEventListener('keydown', (e) => {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step && shown.length) { e.preventDefault(); picked = (picked + step + shown.length) % shown.length; draw(); }
      else if (e.key === 'Enter' && shown[picked]) openResult(shown[picked]);
      else if (e.key === 'Escape' && input.value) { e.stopPropagation(); input.value = ''; draw(); }
    });
    return h('div', { class: 'ec-find' }, input, list);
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
      h('p', { class: 'ec-sub' }, tx('Оптимизация Discord от CrystalDiscord. Пункты, которые меняют код Discord, включаются после перезапуска Discord, остальные: сразу.',
        'Discord optimization by CrystalDiscord. Options that change Discord’s code apply after restarting Discord, the rest apply instantly.')),

      loadModes(B),
      sec(tx('Память', 'Memory')),
      row(tx('Режим экономии памяти', 'Memory saver mode'),
        tx('Одна галочка: Chromium работает в режиме слабого компьютера (меньше кэши отрисовки и картинок), V8 бережёт память вместо скорости, нет запасного процесса страницы, а каждые 3 минуты и после сворачивания мод убирает мусор и кэш картинок. Полностью включится после перезапуска Discord. Discord может работать чуть медленнее, картинки иногда грузятся заново.',
          'One switch: Chromium runs in low-end device mode (smaller render and image caches), V8 favors memory over speed, no spare page process, and every 3 minutes and after minimizing the mod collects garbage and clears the image cache. Fully applies after restarting Discord. Discord may feel slightly slower and images may reload.'),
        toggle(() => !!cfg.memSaver, (v) => { cfg.memSaver = v; save(); applyMemSaver(); if (v) memSweep('включён режим'); restartNote.style.display = ''; })),
      (() => { const el = h('div', { class: 'ec-note' }, '…'); ipcRenderer.invoke('crystaldiscord:mem-usage').then((r) => { el.textContent = tx('Сейчас Discord занимает ', 'Discord now uses ') + (r && r.mb ? r.mb + tx(' МБ памяти', ' MB of memory') : '-') + (r && r.procs ? tx(' (процессов: ', ' (processes: ') + r.procs + ')' : '') + '.'; }).catch(() => { el.textContent = ''; }); return el; })(),

      sec(tx('Без слежки', 'No tracking')),
      row(tx('Отключить слежку Discord', 'Disable Discord tracking'), tx('Discord перестаёт собирать аналитику, метрики и отчёты об ошибках. Работает всегда.', 'Discord stops collecting analytics, metrics and crash reports. Always on.'), h('b', {}, tx('всегда', 'always'))),
      opt('NoTrack', 'blockRequests', true, tx('Блокировать запросы слежки', 'Block tracking requests'),
        tx('Запросы аналитики, метрик и отчётов об ошибках даже не уходят в сеть.', 'Analytics, metrics and crash report requests never leave your PC.') + (blocked ? ' · ' + tx('заблокировано с запуска: ', 'blocked since start: ') + blocked : '')),
      row(tx('Оставить события для значков', 'Still send badge events'), tx('События, нужные для значков «Время игры» и «Стриминг», всё равно отправляются.', 'Events needed for the “Play time” and “Streaming” badges are still sent.'), h('b', {}, tx('всегда', 'always'))),

      sec(tx('Меньше нагрузки', 'Less load')),
      main('NoTypingAnimation', tx('Без анимации «печатает…»', 'No “typing…” animation'), tx('Точки «печатает…» больше не анимируются и не грузят процессор.', 'The “typing…” dots stop animating and no longer load the CPU.')),
      row(tx('Спокойные темы', 'Calm themes'), tx('Бесконечные анимации тем проигрываются один раз и останавливаются. Без этого видеокарта работает, даже когда ты ничего не делаешь.', 'Endless theme animations play once and stop. Otherwise the GPU keeps working even when you do nothing.'),
        toggle(() => bget('calmThemes', true), (v) => bset('calmThemes', v))),
      row(tx('Лёгкая отрисовка', 'Light rendering'), tx('Убирает размытие фона и тени у окон и меню: меньше нагрузка на видеокарту. Работает сразу.', 'Removes background blur and shadows on popups and menus: less GPU load. Applies instantly.'),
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
      row(tx('Максимум громкости', 'Maximum volume'), tx('Насколько можно усилить звук. Обычный максимум Discord: 200%.', 'How far the volume can go. Discord’s usual maximum is 200%.'),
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
      const keep = o && o.source === t.source ? o : {};
      return Object.assign(keep, t, metaOf(t.source, t.file));
    }); } catch { themes = []; }
    // свои темы собираем: вшиваем @import и картинки, иначе Discord их не загрузит
    for (const [file, old] of prev) if (old.urls && !themes.includes(old)) { releaseTheme(old); setStyle('theme-file-' + file, ''); setStyle('theme-back-' + file, ''); }
    for (const t of themes) if (!t.building && t.built == null && (cfg.themes[t.file] || !t.info)) buildTheme(t, false, !cfg.themes[t.file]);
  }
  async function buildTheme(t, force, light) {
    if (force) { releaseTheme(t); t.built = null; }
    t.building = true; t.error = '';
    try {
      const r = await inv('theme-build', t.file, !!force, !!light);
      if (!r || !r.ok) t.error = (r && r.error) || 'ошибка';
      else if (light) { t.preview = r.preview || t.preview || ''; t.info = r.info || t.info || null; }
      else { releaseTheme(t); Object.assign(t, { built: r.css, assets: r.assets, fonts: r.fonts, background: r.background, preview: r.preview || '', info: r.info || null }); }
    } catch (e) { t.error = String((e && e.message) || e); }
    t.building = false;
    if (cfg.themes[t.file]) applyStyles();
    try { if (tab === 'themes') render(); } catch {}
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
      try { const r = await inv('mem-usage'); mem.textContent = r.mb + ' MB · CPU ' + r.cpu + '%'; } catch { mem.textContent = '-'; }
    };
    clearInterval(memTimer); memTimer = setInterval(updMem, 1000); setTimeout(updMem, 0);
    const enabledMods = MODS.filter((m) => cfg.mods[m.id]).length + plugins.filter((x) => cfg.plugins[x.file]).length;
    const enabledThemes = THEMES_BUILTIN.filter((t) => cfg.themes[t.id]).length + themes.filter((t) => cfg.themes[t.file]).length;
    const core = ['[class*="sidebar"]', 'section[class*="panels"]'];
    const broken = core.filter((q) => !document.querySelector(q)).length;
    const tile = (icon, title, meta, kind, to) => h('button', { class: 'ec-tile', onclick: () => { tab = to; render(); } },
      iconFor(icon), h('div', {}, h('b', {}, title), h('span', { class: kind }, meta)));
    return [
      h('div', { class: 'ec-hero ec-home-hero' }, h('img', { src: CRYSTAL_IMG, alt: '' }),
        h('div', {}, h('h2', {}, 'CrystalDiscord'),
          h('p', { class: 'ec-sub' }, 'Моды, темы, оптимизация и профиль для Discord.'),
          h('div', { class: 'ec-vers' }, h('span', { class: 'ec-badge' }, tx('Версия ', 'Version ') + VERSION), isVip ? h('span', { class: 'ec-badge vip' }, 'VIP') : null))),
      updateInfo && updateInfo.newer
        ? row('Доступно обновление ' + updateInfo.version, updateInfo.notes || 'Открой Updater, чтобы узнать подробности', btn('Открыть Updater', () => { tab = 'updater'; render(); }))
        : null,
      h('div', { class: 'ec-tiles' },
        tile('plugins', 'Плагины', 'Включено: ' + enabledMods, '', 'plugins'),
        tile('themes', 'Темы', 'Включено: ' + enabledThemes, '', 'themes'),
        tile('patch', 'Диагностика', broken ? 'исправить: ' + broken : 'всё в порядке', broken ? 'warn' : 'ok', 'patch'),
        tile('news', 'Что нового', 'v' + VERSION, '', 'news')),
      h('div', { class: 'ec-group' },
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
        h('button', { class: 'ec-link', onclick: async (e) => { e.target.textContent = '…'; try { await inv('clear-cache'); e.target.textContent = 'Готово'; } catch { e.target.textContent = 'Ошибка'; } setTimeout(() => { e.target.textContent = 'Освободить'; }, 1800); } }, 'Освободить'))),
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
      e('1.44.0', tx('Новое меню, плагины BetterDiscord и стили ника', 'New menu, BetterDiscord plugins and name styles'), tx('Темы снова показывают фон, работают и со старыми классами Discord, а своя тема ставится вместе с картинками и шрифтами из её папки. Меню в новом оформлении. Плагины BetterDiscord снова работают после обновления Discord, появился каталог плагинов и поиск по меню. Если плагин вешает Discord, мод предложит запуск без него. Стили ника используют шрифты и эффекты самого Discord и видны во всём Discord.', 'Themes show their background again and work even with old Discord classes; your own theme is added together with the images and fonts from its folder. The menu has a new look. BetterDiscord plugins work again after the Discord update, with a plugin catalog and menu search. If a plugin freezes Discord, the mod offers to start without it. Name styles use Discord fonts and effects and show up across Discord.')),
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
      rowWide('Звук набора', 'Звук на каждую букву в поле сообщения. «Добавить звук»: выбери MP3, WAV, OGG и др. (до 3 МБ), название файла станет названием звука.',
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
      h('p', { class: 'ec-sub' }, 'Готовые темы с GitHub: один клик, и тема скачана в папку тем и включена. Пока включена CSS-тема, свои цвета из вкладки «Цвета» не применяются, чтобы не перекрывать её.'),
      h('div', { class: 'ec-tgrid' }, cards),
      h('div', { class: 'ec-note' }, own.length ? 'Твои темы (' + own.length + '): во вкладке «Мои темы».' : 'Свою тему можно загрузить во вкладке «Мои темы».'),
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
          btn('Пересобрать', () => { buildTheme(t, true); render(); }, true),
          btn('Удалить', async () => { if (await inv('theme-delete', t.file).catch(() => false)) { delete cfg.themes[t.file]; setStyle('theme-file-' + t.file, ''); save(); toast('Тема удалена'); await reload(); } }, true)),
        t.error ? h('div', { class: 'ec-terr' }, 'Не собралась: ' + t.error)
          : t.info && t.info.errors && t.info.errors.length ? h('div', { class: 'ec-terr', title: t.info.errors.join('\n') }, (t.info.errors.length > 1 ? tx('Не скачалось файлов: ', 'Files not downloaded: ') + t.info.errors.length + '. ' : '') + tx('Автор темы ссылается на то, чего уже нет: ', 'The theme links to something that no longer exists: ') + t.info.errors[0]) : null);
    });
    return [
      h('p', { class: 'ec-sub' }, 'Загрузи свою тему (.css, в том числе темы BetterDiscord). Мод сам скачает и вшьёт всё, что тема подгружает по ссылкам (@import, картинки, шрифты), иначе Discord их блокирует и тема не работает. Картинку для превью можно выбрать кнопкой «Картинка» или положить рядом с темой файл с тем же именем (.png/.jpg).'),
      h('div', {},
        btn('Загрузить тему', async () => {
          const r = await inv('theme-import').catch(() => null);
          if (r && r.ok) { await loadThemes(); for (const x of themes) cfg.themes[x.file] = r.files.includes(x.file); applyStyles(); save(); toast(r.files.length > 1 ? 'Темы загружены и включены' : 'Тема загружена и включена'); render(); }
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

  let shownTab = '';
  function renderOverlay() {
    const keep = mainEl.scrollTop;
    const nodes = [h('div', { class: 'ec-head' }, h('img', { src: CRYSTAL_IMG, alt: '' }), h('div', {}, h('b', {}, 'CrystalDiscord'), h('span', {}, 'v' + VERSION)))];
    GROUPS.forEach((g, i) => {
      if (i) nodes.push(h('div', { class: 'ec-sep' }));
      for (const [id] of g) nodes.push(h('div', { class: 'ec-tab' + (tab === id ? ' on' : ''), role: 'button', tabindex: '0', ...press(() => { tab = id; render(); }) }, iconFor(id), labelOf(id)));
    });
    nodes.push(h('div', { class: 'ec-grow' }), h('div', { class: 'ec-sep' }), h('div', { class: 'ec-tab', role: 'button', tabindex: '0', ...press(() => rootEl.classList.remove('open')) }, iconFor('close'), 'Закрыть'));
    sideEl.replaceChildren(...nodes);
    const content = PAGES()[tab]();
    mainEl.replaceChildren(h('div', { class: 'ec-main-top' }, searchBox(), xmasSwitch(), langSwitch()), ...[staleNotice()].filter(Boolean), ...content.flat().filter(Boolean)); // язык — только вверху страницы
    mainEl.scrollTop = shownTab === tab ? keep : 0;
    shownTab = tab;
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
          h('div', { class: 'ec-set-right' }, searchBox(), xmasSwitch(), langSwitch(), h('div', { class: 'ec-set-close', title: 'Закрыть настройки (Esc)', onclick: closeDiscordSettings }, '\u2715'))),
        h('div', { class: 'ec-main ec-in-set' })));
  }

  function renderSettings() {
    const open = !!setPanel && setPanel.isConnected && setPanel.style.display !== 'none';
    document.querySelectorAll('.ec-set-item').forEach((el) => el.classList.toggle('on', open && el.dataset.page === tab));
    if (!open) return;
    const content = PAGES()[tab]();
    setPanel.querySelector('.ec-in-set').replaceChildren(...[staleNotice(), ...content.flat()].filter(Boolean));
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
    close: 'M6 6l12 12M18 6L6 18',
    gear: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4zM9 14.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4z',
    trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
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
    new MutationObserver(() => { if (!pending && !document.hidden) { pending = true; setTimeout(run, 400); } })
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
    window.__crystalRealCos = true;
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
        const ns = { fontId: int(n.fontId), effectId: int(n.effectId), colors: (Array.isArray(n.colors) ? n.colors : []).slice(0, 5).map(int).filter((x) => x != null && x <= 0xffffff) };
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
    const WANT = ['displayName="UserStore"', 'displayName="UserProfileStore"', 'displayName="MessageStore"', 'displayName="CollectiblesCategoryStore"', 'type:"COLLECTIBLES_CATEGORIES_FETCH"',
      'displayName="GuildMemberStore"', 'CHERRY_BOMB', '="GRADIENT"', 'data-username-with-effects', '.createRoot=function', '.createElement=function'];
    const hitCache = new Map(); let hitCount = -1;
    function scan(terms) {
      const found = new Map(terms.map((t) => [t, []]));
      for (const r of runtimes()) {
        for (const id in r.m) {
          let s; try { s = String(r.m[id]); } catch { continue; }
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
    let UserStore = null, ProfileStore = null, MessageStore = null, MemberStore = null, meId = '', ready = false, bootError = '';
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
    const MEMBERS = new WeakMap();
    function patchMember(m, id) {
      const d = m && typeof m === 'object' ? dataFor(String(id || '')) : null;
      if (!d || !d.nameStyle) return m;
      const c = MEMBERS.get(m);
      if (c && c.style === d.nameStyle) return c.obj;
      const obj = Object.create(Object.getPrototypeOf(m), Object.getOwnPropertyDescriptors(m));
      setProp(obj, 'displayNameStyles', d.nameStyle);
      MEMBERS.set(m, { style: d.nameStyle, obj });
      return obj;
    }
    const raw = (obj, key) => obj[key].__orig || obj[key];
    function refresh() {
      ver++;
      for (const st of [UserStore, MemberStore, ProfileStore, MessageStore]) { try { st && st.emitChange && st.emitChange(); } catch {} }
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
        if (changed) { others.clear(); for (const [k, v] of next) others.set(k, v); }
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
.ec-main .ec-formrow{gap:8px}
.rc-tabs{display:flex;gap:20px;border-bottom:1px solid #ffffff14;margin:4px 0 14px}
.rc-tab{padding:0 0 10px;cursor:pointer;color:var(--ec-mute);font-weight:600}.rc-tab:hover{color:#d0d0dc}.rc-tab.on{color:#fff;box-shadow:inset 0 -2px var(--ec-gold)}
.rc-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(118px,1fr));gap:10px;margin-top:6px}
.rc-card{background:var(--ec-card);border:1px solid #ffffff12;border-radius:14px;padding:10px;cursor:pointer;text-align:center;transition:border-color .12s,transform .12s}
.rc-card:hover{border-color:#9b7bf077;transform:translateY(-1px)}.rc-card.on{border-color:var(--ec-gold);box-shadow:0 0 0 1px #dcbd8f66}
.rc-card img{width:100%;height:84px;object-fit:contain;display:block}
.rc-card span{display:block;margin-top:6px;font-size:12px;font-weight:600;color:#e6e6ee;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rc-plate img{height:44px;object-fit:cover;border-radius:6px;margin-top:20px;margin-bottom:20px}
.rc-none{height:84px;display:grid;place-items:center;color:var(--ec-mute);font-size:20px}
.rc-bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.rc-bar .ec-in{flex:1;min-width:180px}.rc-bar .ec-btn{margin:0}
.rc-ok{color:#3ddc97}.rc-bad{color:#cdbdff}
.rc-bgrid{grid-template-columns:repeat(auto-fill,minmax(104px,1fr))}
.rc-badge img{width:40px!important;height:40px!important;margin:6px auto 0;object-fit:contain}
.rc-badge span{white-space:normal!important;font-size:11px!important;line-height:1.3;height:2.6em;overflow:hidden}
.rc-group{display:flex;align-items:baseline;gap:8px;margin:18px 2px 2px;padding-bottom:6px;border-bottom:1px solid #ffffff12}
.rc-group b{font:700 14px var(--ec-body);color:#fff}.rc-group span{font:600 12px var(--ec-body);color:var(--ec-mute)}
.rc-sel{background:var(--ec-card);color:#e8e8f0;border:1px solid #ffffff1a;border-radius:8px;padding:8px 10px;font:600 13px var(--ec-body);max-width:240px;outline:none}
.rc-badges img{width:22px;height:22px;margin-right:4px;vertical-align:middle}
.rc-cur{display:flex;gap:10px;flex-wrap:wrap;margin:4px 0 12px}
.rc-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:99px;background:var(--ec-lift);border:1px solid #ffffff14;font:600 12px var(--ec-body);color:#c9c9d6}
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
      const none = el('div', { class: 'rc-card' + (S.me[clearKey] ? '' : ' on'), onclick: () => setMe({ [clearKey]: null }) }, el('div', { class: 'rc-none' }, '-'), el('span', {}, 'Нет'));
      if (!items.length) return [el('div', { class: 'rc-grid' }, none), el('div', { class: 'ec-note' }, cat.loading ? 'Загружаю каталог Discord…' : cat.loaded ? 'Ничего не найдено.' : '')];
      const card = (x) => {
        const img = el('img', { alt: '', loading: 'lazy', decoding: 'async' });
        const src = imgOf(x); if (src) img.src = src;
        return el('div', { class: 'rc-card ' + (cls || '') + (isOn(x) ? ' on' : ''), title: nameOf(x), onclick: () => pick(x) }, img, el('span', {}, nameOf(x) || '-'));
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
          row('Вернуть всё как в Discord', 'Временно убирает всё, что меняет мод: косметику, значки, имя, юзернейм и «Обо мне». Выключи, и всё вернётся как было.',
            toggle(!S.enabled, () => { S.enabled = !S.enabled; persist(); refresh(); pushSoon(); render(); })),
          row('Показывать косметику других', 'Косметику видно у всех, кто пользуется CrystalDiscord, даже если вы не друзья. Выключи, чтобы видеть только свою.',
            toggle(S.showOthers, () => { S.showOthers = !S.showOthers; persist(); refresh(); render(); })),
          row('Значки устройств', 'Рядом с ником в списке участников и в чате видно, откуда сидит человек: компьютер, телефон, браузер или консоль. Цвет значка: статус на этом устройстве. Работает для всех пользователей Discord.',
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
.pf-form label{display:block;font:600 14px var(--ec-body);color:var(--ec-ink);margin:12px 0 4px}
.pf-form .ec-in{margin:0}
.pf-form textarea.ec-in{min-height:90px;resize:vertical;font:13px/1.4 var(--ec-body)}
.pf-hint{font:13.5px/1.45 var(--ec-body);color:var(--ec-mute);margin-top:4px}
.pf-cb-prev{width:30px;height:30px;object-fit:contain;border-radius:6px;background:#0004;padding:2px}
.pf-count{float:right;font-weight:500;color:var(--ec-mute)}
.ns-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:8px}
.ns-chip{display:flex;flex-direction:column;align-items:center;gap:6px;padding:12px 8px 9px;border-radius:12px;border:1px solid #ffffff14;background:var(--ec-lift);color:#e6e6ef;cursor:pointer;min-width:0}
.ns-chip:hover{border-color:#ffffff38}
.ns-chip.on{border-color:#d9b98a;background:#2a2036}
.ns-sample{font-size:24px;line-height:30px;font-weight:600}
.ns-name{max-width:100%;font:500 11.5px var(--ec-body);color:var(--ec-mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pf-ns{margin-top:16px;padding:20px;border-radius:18px;background:var(--ec-card);border:1px solid var(--ec-line)}
.pf-ns .ec-sec{margin-top:0}
.pf-l{display:block;font:600 14px var(--ec-body);color:var(--ec-ink);margin:18px 0 8px}
.pf-pal{display:grid;grid-template-columns:repeat(9,minmax(0,1fr));gap:7px}
.pf-pal.g{grid-template-columns:repeat(6,minmax(0,1fr))}
.pf-sw{aspect-ratio:1;width:100%;border-radius:50%;border:0;cursor:pointer;padding:0;box-shadow:inset 0 0 0 1px #ffffff26;transition:transform .12s}
.pf-pal.g .pf-sw{border-radius:10px;aspect-ratio:1.6}
.pf-sw:hover{transform:scale(1.12)}
.pf-sw.on{box-shadow:0 0 0 2px var(--ec-card),0 0 0 4px #fff}
.pf-custom{display:flex;align-items:center;gap:8px;margin-top:10px;font:600 12px var(--ec-body);color:var(--ec-mute)}
.pf-cwrap{position:relative;width:34px;height:34px;border-radius:50%;overflow:hidden;box-shadow:inset 0 0 0 1px #ffffff40;cursor:pointer;background:conic-gradient(#ff4d4d,#ffe066,#3ddc97,#4dd8ff,#8b6cff,#ff6bd6,#ff4d4d)}
.pf-cin{position:absolute;inset:-6px;width:calc(100% + 12px);height:calc(100% + 12px);border:0;padding:0;cursor:pointer;opacity:.85}
.pv{position:relative;margin:12px 0 4px;padding:14px;border-radius:10px;background:#111214;border:1px solid #ffffff10;font-family:"gg sans","Noto Sans",system-ui,sans-serif}
.pv-big{font-weight:700;font-size:24px;line-height:30px;color:#f2f3f5;display:inline-block;word-break:break-word}
.pv-chat{display:flex;gap:12px;margin-top:12px;padding:10px;border-radius:8px;background:#1a1b1e}
.pv-av{width:40px;height:40px;border-radius:50%;object-fit:cover;flex:none}
.pv-cn{font-weight:600;font-size:15px;color:#f2f3f5}
.pv-time{font-size:11px;color:#949ba4;margin-left:8px}
.pv-msg{font-size:15px;color:#dbdee1;margin-top:2px}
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

    const NAME_PLAIN = 0, NAME_STATIC = 1, NAME_ANIMATED = 2;
    const isInts = (v) => Array.isArray(v) && v.length > 0 && v.every(Number.isInteger);
    const isPalette = (v) => Array.isArray(v) && v.length > 0 && v.every(isInts);
    const nice = (k) => k.toLowerCase().split('_').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
    const EFFECT_NAMES = { SOLID: 'Минимализм', GRADIENT: 'Градиент', NEON: 'Неон', TOON: 'Мультфильм', POP: 'Выделение', GLOW: 'Свечение', GUMMY: 'Гамми', PRISM: 'Призма' };
    let nsKit = null, nsTried = 0;

    function findIntl(r) {
      for (const id in r.c) {
        const ex = r.c[id] && r.c[id].exports;
        if (!ex || typeof ex !== 'object' || !Object.prototype.hasOwnProperty.call(ex, 'intl')) continue;
        try { if (ex.intl && typeof ex.intl.string === 'function') return ex.intl; } catch {}
      }
      return null;
    }

    function buildNameKit(r) {
      const load = (term) => modulesWith(term).filter(([x, id]) => x === r && r.c[id]).map(([, id]) => { try { return exportValues(r(id)); } catch { return []; } });
      const enumWith = (groups, keys) => groups.flat().find((v) => v && typeof v === 'object' && keys.every((k) => Number.isInteger(v[k])));
      const fontModules = load('CHERRY_BOMB');
      const F = enumWith(fontModules, ['DEFAULT', 'CHERRY_BOMB']);
      const E = enumWith(load('="GRADIENT"'), ['SOLID', 'GRADIENT', 'NEON']);
      if (!F || !E) return null;
      const holdsFonts = (v) => isInts(v) && v.includes(F.DEFAULT) && v.includes(F.CHERRY_BOMB);
      const holdsEffects = (v) => isInts(v) && [E.SOLID, E.GRADIENT, E.NEON].every((x) => v.includes(x));
      const offer = fontModules.find((vals) => vals.some(holdsFonts) && vals.some(holdsEffects));
      if (!offer) return null;
      const palettes = offer.find((v) => { try { return typeof v === 'function' && isPalette(v(E.GRADIENT)); } catch { return false; } });
      const Name = load('data-username-with-effects').flat().find((v) => v && v.$$typeof && typeof v.type === 'function');
      const React = load('.createElement=function').flat().find((v) => v && typeof v.createElement === 'function' && typeof v.useState === 'function');
      const Dom = load('.createRoot=function').flat().find((v) => v && typeof v.createRoot === 'function');
      if (!palettes || !Name || !React || !Dom) return null;
      const keyOf = (map, id) => Object.keys(map).find((k) => map[k] === id) || String(id);
      const info = fontModules.flat().find((v) => typeof v === 'function' && /^function [\w$]+\([\w$]+\)\{return\{name:[^;]+className:/.test(Function.prototype.toString.call(v)));
      const intl = info ? findIntl(r) : null;
      const fontName = (id) => { try { return intl.string(info(id).name) || nice(keyOf(F, id)); } catch { return nice(keyOf(F, id)); } };
      return {
        Name, React, Dom, palettes,
        plain: F.DEFAULT, solid: E.SOLID,
        fonts: offer.find(holdsFonts).map((id) => ({ id, name: fontName(id) })),
        effects: offer.find(holdsEffects).map((id) => ({ id, name: EFFECT_NAMES[keyOf(E, id)] || nice(keyOf(E, id)) })),
      };
    }

    function nameKit() {
      if (nsKit || Date.now() - nsTried < 4000) return nsKit;
      nsTried = Date.now();
      for (const r of runtimes()) {
        if (!r.c) continue;
        try { nsKit = buildNameKit(r); } catch (e) { log('стиль ника', e); }
        if (nsKit) break;
      }
      if (!nsKit) log('стиль ника: компонент Discord не найден');
      return nsKit;
    }

    function fitStyle(kit, style) {
      const s = style || {};
      const fontId = kit.fonts.some((f) => f.id === s.fontId) ? s.fontId : kit.plain;
      const effectId = kit.effects.some((e) => e.id === s.effectId) ? s.effectId : kit.solid;
      const base = kit.palettes(effectId)[0];
      const colors = Array.isArray(s.colors) ? s.colors : [];
      return { fontId, effectId, colors: colors.length >= base.length ? colors.slice(0, base.length) : base.slice() };
    }

    const nameRoots = new Map();
    function sweepNames() {
      for (const [node, root] of nameRoots) if (!node.isConnected) { nameRoots.delete(node); try { root.unmount(); } catch {} }
    }
    function drawName(node, text, style, type) {
      const kit = nameKit();
      if (!kit || !style) { node.textContent = text; return; }
      let root = nameRoots.get(node);
      if (!root) {
        root = kit.Dom.createRoot(node, { onUncaughtError: (e) => { nameRoots.delete(node); node.textContent = text; log('стиль ника', e); } });
        nameRoots.set(node, root);
      }
      root.render(kit.React.createElement(kit.Name, { userName: text, displayNameStyles: style, effectDisplayType: type, loop: true, inProfile: type === NAME_ANIMATED }));
    }

    const toHex = (n) => '#' + (Number(n) >>> 0 & 0xffffff).toString(16).padStart(6, '0');
    const fromHex = (h) => parseInt(String(h).slice(1), 16) >>> 0;
    const NS_SOLID = [0xffffff, 0xff6b8b, 0xe0115f, 0xff8a3d, 0xffe066, 0x3ddc97, 0x4dd8ff, 0x5865f2, 0x8b6cff, 0xff6bd6, 0xd9b98a, 0xb0b3c0];
    const NS_GRAD = [[0xff6b8b, 0xffb84d], [0xe0115f, 0x8b6cff], [0x4dd8ff, 0x5865f2], [0x3ddc97, 0x4dd8ff], [0xc56bff, 0xff6bd6], [0xffffff, 0xd9b98a], [0x2ec4b6, 0xc6f36b]];
    const swatchCss = (colors) => (colors.length > 1 ? 'linear-gradient(135deg,' + colors.map(toHex).join(',') + ')' : toHex(colors[0]));

    function nameStyleBox(me, u, display) {
      const kit = nameKit();
      const title = el('div', { class: 'ec-sec' }, 'Стиль ника');
      if (!kit) {
        setTimeout(() => { if (nameKit()) renderProfile(); }, 4500);
        return el('div', { class: 'pf-ns' }, title, el('div', { class: 'pf-hint' }, 'Discord ещё загружается. Стили появятся здесь сами через несколько секунд.'));
      }
      const ns = fitStyle(kit, me.nameStyle || u.displayNameStyles);
      const set = (patch) => setMe({ nameStyle: fitStyle(kit, Object.assign({}, ns, patch)) });

      const big = el('div', { class: 'pv-big' });
      const dm = el('span', { class: 'pv-cn' });
      const server = el('span', { class: 'pv-cn' });
      const av = () => el('img', { class: 'pv-av', src: avatarUrl(u), alt: '' });
      const draw = (st) => {
        drawName(big, display, st, NAME_ANIMATED);
        drawName(dm, display, st, NAME_STATIC);
        drawName(server, display, { fontId: st.fontId, effectId: kit.solid, colors: [0xf2f3f5] }, NAME_PLAIN);
      };
      draw(ns);
      const line = (place, node, note) => el('div', { class: 'pv-chat' }, av(), el('div', {}, el('div', {}, node, el('span', { class: 'pv-time' }, place)), el('div', { class: 'pv-msg' }, note)));
      const preview = el('div', { class: 'pv' }, big,
        line('личные сообщения', dm, 'Эффект виден сразу, при наведении двигается'),
        line('чат сервера', server, 'Здесь Discord показывает шрифт и цвет роли'));

      const chip = (item, key, style) => {
        const sample = el('span', { class: 'ns-sample' });
        drawName(sample, 'Gg', style, NAME_STATIC);
        return el('button', { class: 'ns-chip' + (ns[key] === item.id ? ' on' : ''), title: item.name, onclick: () => set(key === 'effectId' ? { effectId: item.id, colors: [] } : { [key]: item.id }) }, sample, el('span', { class: 'ns-name' }, item.name));
      };
      const fonts = el('div', { class: 'ns-grid' }, kit.fonts.map((f) => chip(f, 'fontId', { fontId: f.id, effectId: kit.solid, colors: [0xffffff] })));
      const effects = el('div', { class: 'ns-grid' }, kit.effects.map((e) => chip(e, 'effectId', { fontId: ns.fontId, effectId: e.id, colors: kit.palettes(e.id)[0] })));

      const count = ns.colors.length;
      const own = count === 1 ? NS_SOLID.map((c) => [c]) : count === 2 ? NS_GRAD : [];
      const same = (colors) => colors.every((c, i) => c === ns.colors[i]);
      const swatches = kit.palettes(ns.effectId).concat(own).map((colors) => el('button', {
        class: 'pf-sw' + (same(colors) ? ' on' : ''), title: colors.map(toHex).join(' '), style: 'background:' + swatchCss(colors),
        onclick: () => set({ colors }),
        onmouseenter: () => draw(Object.assign({}, ns, { colors })),
        onmouseleave: () => draw(ns),
      }));
      const inputs = ns.colors.map((c, i) => {
        const input = el('input', { class: 'pf-cin', type: 'color', title: 'Цвет ' + (i + 1) });
        input.value = toHex(c);
        return input;
      });
      const picked = () => inputs.map((i) => fromHex(i.value));
      for (const input of inputs) {
        input.addEventListener('input', () => draw(Object.assign({}, ns, { colors: picked() })));
        input.addEventListener('change', () => set({ colors: picked() }));
      }
      return el('div', { class: 'pf-ns' }, title,
        el('div', { class: 'pf-hint' }, 'Те же шрифты и эффекты, что Discord даёт с Nitro. Видят все пользователи CrystalDiscord.'),
        preview,
        el('label', { class: 'pf-l' }, 'Шрифт'), fonts,
        el('label', { class: 'pf-l' }, 'Эффект'), effects,
        el('label', { class: 'pf-l' }, count > 1 ? 'Цвета' : 'Цвет'),
        el('div', { class: 'pf-pal' + (count > 1 ? ' g' : '') }, swatches),
        el('div', { class: 'pf-custom' }, el('span', {}, count > 1 ? 'Свои цвета' : 'Свой цвет'), inputs.map((i) => el('label', { class: 'pf-cwrap' }, i))),
        me.nameStyle ? el('div', { style: 'margin-top:12px' }, btn('Убрать стиль ника', () => setMe({ nameStyle: null }), true)) : null);
    }

    function renderProfile() {
      setTimeout(sweepNames, 0);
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
          (() => { const n = el('div', { class: 'pf-name' }); drawName(n, display, u.displayNameStyles, NAME_ANIMATED); return n; })(),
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
        el('div', { class: 'pf-hint' }, 'Видят все пользователи CrystalDiscord. Пусто: как в Discord.'),
        el('label', {}, 'Юзернейм'), unameIn,
        el('div', { class: 'pf-hint' }, 'Меняется только у тебя на экране. У других остаётся настоящий, чтобы никто не мог выдать себя за другого.'),
        el('label', {}, 'Обо мне ', cnt), bio,
        el('div', { class: 'pf-hint' }, 'Видят все пользователи CrystalDiscord. Пусто: как в Discord.'),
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
        const t = document.createElementNS('http://www.w3.org/2000/svg', 'title'); t.textContent = (PLAT_NAME[plat] || plat) + ': ' + (ST_NAME[status] || status);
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
    const SCAN_GAP = 400, FULL_GAP = 4000, MAX_ROOTS = 80;
    const SCAN_OWN = /^cd-(pi|rank|np)\b/;
    const scanRoots = new Set();
    let scanTimer = 0, scanFull = false, lastFull = 0;
    const within = (root, sel) => {
      const list = [...root.querySelectorAll(sel)];
      if (root.nodeType === 1 && root.matches(sel)) list.unshift(root);
      return list;
    };
    function runScan() {
      scanTimer = 0;
      if (document.hidden) { scanRoots.clear(); scanFull = true; return; }
      const full = scanFull && Date.now() - lastFull >= FULL_GAP;
      const roots = full ? [document] : [...scanRoots].filter((n) => n.isConnected);
      scanRoots.clear();
      if (full) { scanFull = false; lastFull = Date.now(); }
      const seen = new Set();
      for (const root of roots) {
        for (const [sel, small, mode] of PLAT_TARGETS) for (const n of within(root, sel)) if (!seen.has(n)) { seen.add(n); platOne(n, small, mode); }
      }
      try { vipScan(false, roots); } catch (e) { log('VIP-значки', e); }
      if (scanFull) planScan(Math.max(SCAN_GAP, FULL_GAP - (Date.now() - lastFull)));
    }
    function planScan(delay) {
      if (!scanTimer) scanTimer = setTimeout(() => requestIdleCallback(runScan, { timeout: 500 }), delay);
    }
    function scanAdded(muts) {
      if (document.hidden) { scanFull = true; return; }
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType !== 1 || SCAN_OWN.test(n.className)) continue;
        if (scanRoots.size < MAX_ROOTS) scanRoots.add(n); else scanFull = true;
      }
      if (scanRoots.size) planScan(SCAN_GAP);
    }
    function platScan(all) {
      scanFull = true;
      if (all) { lastFull = 0; clearTimeout(scanTimer); scanTimer = 0; }
      planScan(all ? 0 : SCAN_GAP);
    }
    function platStart() {
      PresenceStore = findStore('PresenceStore');
      SessionsStore = findStore('SessionsStore');
      try { PresenceStore && PresenceStore.addChangeListener && PresenceStore.addChangeListener(() => platScan(false)); } catch {}
      try {
        new MutationObserver(scanAdded)
          .observe(document.body || document.documentElement, { childList: true, subtree: true });
      } catch {}
      setInterval(() => { if (!document.hidden) platScan(false); }, 8000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) platScan(false); });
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
    const ADMIN_IDS = new Set(['847876903917453343', '422831999867158539']);
    if (CD.addStyle) CD.addStyle('crystal-vip', '.cd-rank{display:inline-flex;align-items:center;gap:3px;margin:0 2px 0 5px;vertical-align:middle;position:relative;top:-1px;flex:0 0 auto;user-select:none;cursor:default}'
      + '.cd-vip,.cd-owner,.cd-admin{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;height:20px;border:2px solid transparent;color:#fff;font:800 6.5px/1 system-ui,sans-serif;letter-spacing:.2px;white-space:nowrap}'
      + '.cd-vip{width:20px;border-radius:50%;background:linear-gradient(#130b20,#130b20) padding-box,conic-gradient(from 200deg,#9b7bf0,#c4b2ff,#efe9ff,#c4b2ff,#9b7bf0) border-box;box-shadow:0 0 6px #9b7bf080;text-shadow:0 0 3px #c4b2ff}'
      + '.cd-owner{padding:0 6px 0 5px;gap:3px;border-radius:10px;font-size:7.5px;letter-spacing:.6px;color:#ffe9a8;background:linear-gradient(#161004,#161004) padding-box,linear-gradient(110deg,#a8741a,#ffd76a 35%,#fff6d0 50%,#ffd76a 65%,#a8741a) border-box;background-size:100% 100%,250% 100%;box-shadow:0 0 7px #ffc83d70;text-shadow:0 0 4px #ffc83d;background-position:0 0,42% 0}'
      + '.cd-admin{padding:0 6px 0 5px;gap:3px;border-radius:10px;font-size:7.5px;letter-spacing:.6px;color:#c9ffd9;background:linear-gradient(#04140a,#04140a) padding-box,linear-gradient(110deg,#127a3a,#3ddc78 35%,#d6ffe3 50%,#3ddc78 65%,#127a3a) border-box;background-size:100% 100%,250% 100%;box-shadow:0 0 7px #2ee06a70;text-shadow:0 0 4px #2ee06a;background-position:0 0,42% 0}'
      + '.cd-admin svg{width:9px;height:9px;fill:#3ddc78;filter:drop-shadow(0 0 2px #2ee06a)}'
      + '.cd-owner svg{width:9px;height:9px;fill:#ffd76a;filter:drop-shadow(0 0 2px #ffc83d)}'
      + '.cd-owner:hover,.cd-admin:hover{animation:cd-owner-shine 3.2s linear infinite}'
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
    function vipScan(all, roots = [document]) {
      if (document.hidden && !all) return;
      const done = new Set();
      VIP_TARGETS.forEach(([sel, big, who], ti) => {
        const list = roots.flatMap((root) => within(root, sel));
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
        MemberStore = findStore('GuildMemberStore');
        wrap(UserStore, 'getUser', (r) => fresh(patchUser(r)));
        wrap(UserStore, 'getCurrentUser', (r) => fresh(patchUser(r)));
        if (MemberStore) wrap(MemberStore, 'getMember', (r, a) => patchMember(r, a[1]));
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
    try { loadTitleFont(); } catch (e) { L('title font: ' + (e && e.message)); }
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
      else if (e.ctrlKey && e.code === 'KeyF' && rootEl.classList.contains('open')) { e.preventDefault(); e.stopPropagation(); mainEl.querySelector('.ec-find input').focus(); }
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
      heldPlugins = await ipcRenderer.invoke('crystaldiscord:guard-state').catch(() => heldPlugins);
      await loaderReady;
      for (const p of plugins) startEnabledPlugin(p);
      if (loaderStale()) toast(tx('Мод обновился. Открой меню мода и нажми «Перезапустить Discord».', 'The mod was updated. Open the mod menu and press "Restart Discord".'));
      if (plugins.some((p) => p.status && p.status.held)) toast(tx('После зависания Discord запущен без части плагинов. Подробности во вкладке «Плагины».', 'After the freeze Discord started without some plugins. See the Plugins tab.'));
      // Встроенные плагины мода (например, NitroBypass) ставятся один раз и включаются по умолчанию
      ipcRenderer.invoke('crystaldiscord:install-builtin-plugins').then(async () => {
        const list = await ipcRenderer.invoke('crystaldiscord:get-plugins').catch(() => null);
        if (!Array.isArray(list)) return;
        for (const raw of list) {
          if (plugins.some((x) => x.file === raw.file)) continue;
          const p = parsePlugin(raw); plugins.push(p);
          if (BUILTIN_PLUGINS_ON.includes(p.file) && cfg.plugins[p.file] === undefined) { cfg.plugins[p.file] = true; save(); }
          startEnabledPlugin(p);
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
