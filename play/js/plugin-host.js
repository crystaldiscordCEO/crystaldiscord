"use strict";

(() => {
  const { store, events, graph, registry, ui } = Crystal;
  const { $, esc } = ui;

  const plugins = new Map();
  const running = new Map();
  let enabled = store.get("plugins.enabled", null);
  let customCode = store.get("plugins.custom", []);
  let installing = null;
  let filter = { q: "", tag: "Все" };

  const TAGS = ["Все", "Поиск", "Звук", "Интерфейс", "Удобство", "Веселье", "Свои"];

  function isEnabled(p) {
    if (enabled && p.id in enabled) return enabled[p.id];
    return !!p.defaultEnabled;
  }

  function saveEnabled() { store.set("plugins.enabled", enabled); }

  function makeApi(p) {
    const disposers = [];
    const keep = fn => { disposers.push(fn); return fn; };
    const prefix = `plugin.${p.id}.`;
    const api = {
      id: p.id,
      player: Crystal.player,
      audio: Crystal.audio,
      state: Crystal.state,
      lib: Crystal.lib,
      storage: {
        get: (k, d) => store.get(prefix + k, d),
        set: (k, v) => store.set(prefix + k, v),
        watch: (k, fn) => keep(events.on("restored", keys => { if (keys.has(prefix + k)) fn(store.get(prefix + k)); }))
      },
      on(name, fn) { return keep(events.on(name, fn)); },
      onDispose(fn) { keep(fn); },
      addSearchProvider(provider) {
        registry.search.set(provider.id, provider);
        keep(() => { registry.search.delete(provider.id); });
      },
      addUpgrader(up) {
        const u = { order: 0, ...up };
        registry.upgraders.push(u);
        keep(() => { registry.upgraders = registry.upgraders.filter(x => x !== u); });
      },
      addEngine(name, engine) {
        const off = Crystal.engines.register(name, engine);
        keep(off);
        return (event) => Crystal.engines.dispatch(engine, event);
      },
      interval(fn, ms) { const id = setInterval(fn, ms); keep(() => clearInterval(id)); return id; },
      timeout(fn, ms) { const id = setTimeout(fn, ms); keep(() => clearTimeout(id)); return id; },
      audioGraph: {
        ready(fn) {
          if (graph.ctx) fn(graph.ctx);
          else keep(events.on("graph", fn));
        },
        addFilter(input, output, order) { return keep(graph.addFilter(input, output, order)); },
        tone(bands) { Crystal.engines.tone(bands); }
      },
      ui: {
        toast: ui.toast,
        refreshLyrics: ui.refreshLyrics,
        syncLyrics: ui.syncLyrics,
        popover: ui.popover,
        navigate: ui.navigate,
        render: ui.render,
        $, $$: ui.$$, esc, fmt: ui.fmt,
        css(text) {
          const el = document.createElement("style");
          el.dataset.plugin = p.id;
          el.textContent = text;
          document.head.appendChild(el);
          keep(() => el.remove());
          return el;
        },
        element(html, parent = document.body) {
          const tpl = document.createElement("template");
          tpl.innerHTML = html.trim();
          const el = tpl.content.firstElementChild;
          parent.appendChild(el);
          keep(() => el.remove());
          return el;
        },
        addPlayerButton({ icon, title, onClick }) {
          const b = document.createElement("button");
          b.className = "icon";
          b.title = title;
          b.dataset.plugin = p.id;
          b.innerHTML = icon;
          b.addEventListener("click", e => onClick(b, e));
          $("#pluginButtons").appendChild(b);
          keep(() => b.remove());
          return b;
        },
        addPage(page) {
          registry.pages.set(page.id, page);
          keep(() => {
            registry.pages.delete(page.id);
            if (Crystal.state.view === "page" && Crystal.state.param === page.id) Crystal.state.view = "home";
            ui.render();
          });
          ui.render();
        },
        addTab(tab) {
          registry.tabs.set(tab.id, tab);
          keep(() => { registry.tabs.delete(tab.id); ui.renderPanel(); });
          ui.renderPanel();
        },
        addCommand(cmd) { return keep(ui.addCommand(cmd)); },
        addPlaylist(pl) {
          registry.playlists.set(pl.id, pl);
          keep(() => { registry.playlists.delete(pl.id); ui.render(); });
          ui.render();
        }
      }
    };
    return { api, dispose: () => { while (disposers.length) { try { disposers.pop()(); } catch (e) { console.error(e); } } } };
  }

  function start(p) {
    if (running.has(p.id)) return;
    const ctx = makeApi(p);
    try {
      p.start?.(ctx.api);
      running.set(p.id, ctx);
    } catch (e) {
      ctx.dispose();
      console.error(`[plugin ${p.id}]`, e);
      ui.toast(`Плагин «${p.name}» упал при запуске`);
    }
  }

  function stop(p) {
    const ctx = running.get(p.id);
    if (!ctx) return;
    try { p.stop?.(ctx.api); } catch (e) { console.error(e); }
    ctx.dispose();
    running.delete(p.id);
  }

  function setEnabled(id, on) {
    const p = plugins.get(id);
    if (!p) return;
    enabled = { ...(enabled || {}), [id]: on };
    saveEnabled();
    on ? start(p) : stop(p);
    refreshCount();
  }

  function register(def) {
    if (!def || !def.id || !def.name) { console.error("Плагину нужны id и name", def); return; }
    if (def.desktop && Crystal.phone.any() || def.graph && Crystal.phone.platform === "ios") return;
    const p = { tags: [], icon: "🧩", author: "Crystalfy", ...def, custom: !!installing || def.custom };
    if (plugins.has(p.id)) stop(plugins.get(p.id));
    plugins.set(p.id, p);
    if (booted && isEnabled(p)) start(p);
    refreshCount();
    if (installing) installing.resolve(p);
  }

  function refreshCount() {
    const el = document.getElementById("pluginCount");
    if (el) el.textContent = running.size;
    if (Crystal.state.view === "plugins") renderPage($("#view"));
  }

  function runCustom(code) {
    return new Promise((resolve, reject) => {
      const blob = new Blob([code], { type: "text/javascript" });
      const url = URL.createObjectURL(blob);
      const s = document.createElement("script");
      installing = { resolve };
      s.src = url;
      s.onload = () => { URL.revokeObjectURL(url); s.remove(); installing = null; resolve(null); };
      s.onerror = () => { URL.revokeObjectURL(url); s.remove(); installing = null; reject(new Error("load")); };
      document.head.appendChild(s);
    });
  }

  async function installFile(file) {
    const code = await file.text();
    const p = await runCustom(code).catch(() => null);
    if (!p) { ui.toast("Не получилось загрузить плагин. Он должен вызывать Crystal.plugin({...})"); return; }
    customCode = customCode.filter(c => c.id !== p.id).concat({ id: p.id, code });
    store.set("plugins.custom", customCode);
    setEnabled(p.id, true);
    ui.toast(`Плагин «${p.name}» установлен`);
    ui.navigate("plugins");
  }

  function uninstall(id) {
    const p = plugins.get(id);
    if (!p) return;
    stop(p);
    plugins.delete(id);
    customCode = customCode.filter(c => c.id !== id);
    store.set("plugins.custom", customCode);
    ui.toast(`Плагин «${p.name}» удален`);
    refreshCount();
  }

  function renderPage(view) {
    const all = [...plugins.values()];
    const on = all.filter(p => running.has(p.id)).length;
    const q = filter.q.toLowerCase();
    const list = all.filter(p => {
      if (filter.tag === "Свои" && !p.custom) return false;
      if (filter.tag !== "Все" && filter.tag !== "Свои" && !p.tags.includes(filter.tag)) return false;
      return !q || [p.name, p.description, ...p.tags].map(Crystal.lang.both).join(" ").toLowerCase().includes(q);
    });
    view.innerHTML = `<h1>Плагины</h1><div class="sub">Включаются мгновенно, без перезапуска.${Crystal.phone.any() ? "" : " Свой плагин можно просто перетащить в окно"}</div>
      <div class="stat-cards">
        <div class="stat on"><small><svg viewBox="0 0 24 24"><path d="M11 2h2v10h-2zm-4.2 3.3 1.4 1.4A7 7 0 1 0 15.8 6.7l1.4-1.4A9 9 0 1 1 6.8 5.3z"/></svg>Включено</small><b>${on}</b><div class="bar"><i style="width:${all.length ? (on / all.length) * 100 : 0}%"></i></div></div>
        <div class="stat"><small><svg viewBox="0 0 24 24"><path d="M4 4h6v2H7.4L10 9v1H4V8h2.6L4 5zm10 6h6v2h-3.6L20 16v2h-6v-2h3.6L14 12z"/></svg>Выключено</small><b>${all.length - on}</b></div>
        <div class="stat"><small><svg viewBox="0 0 24 24"><path d="M4 4h7v7H4zm9 0h7v7h-7zM4 13h7v7H4zm9 0h7v7h-7z"/></svg>Всего</small><b>${all.length}</b></div>
      </div>
      <div class="toolbar">
        <input class="field" id="pluginSearch" placeholder="Поиск по плагинам..." value="${esc(filter.q)}">
        <button class="btn ghost" id="pluginInstall"><svg viewBox="0 0 24 24"><path d="M11 4h2v9l3.5-3.5 1.4 1.4L12 16.8l-5.9-5.9 1.4-1.4L11 13zM5 18h14v2H5z"/></svg>Установить из файла</button>
        <button class="btn ghost" id="pluginTemplate">Шаблон плагина</button>
      </div>
      <div class="chips">${TAGS.map(t => `<button class="chip ${filter.tag === t ? "active" : ""}" data-chip="${t}">${t}</button>`).join("")}</div>
      <div class="plugin-grid">${list.map(card).join("") || '<div class="empty">Ничего не нашлось</div>'}</div>
      <input type="file" id="pluginFile" accept=".js" hidden>`;

    list.forEach(p => {
      if (!running.has(p.id) || !p.settings) return;
      const box = view.querySelector(`[data-settings="${CSS.escape(p.id)}"]`);
      if (box) p.settings(box, running.get(p.id).api);
    });

    const search = $("#pluginSearch", view);
    search.oninput = e => {
      filter.q = e.target.value;
      const pos = e.target.selectionStart;
      renderPage(view);
      const s = $("#pluginSearch", view);
      s.focus();
      s.setSelectionRange(pos, pos);
    };
    $("#pluginInstall", view).onclick = () => $("#pluginFile", view).click();
    $("#pluginFile", view).onchange = e => { if (e.target.files[0]) installFile(e.target.files[0]); };
    $("#pluginTemplate", view).onclick = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([TEMPLATE], { type: "text/javascript" }));
      a.download = "my-first.plugin.js";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    view.onclick = e => {
      const chip = e.target.closest("[data-chip]");
      if (chip) { filter.tag = chip.dataset.chip; renderPage(view); return; }
      const del = e.target.closest("[data-uninstall]");
      if (del) { uninstall(del.dataset.uninstall); }
    };
    view.onchange = e => {
      const sw = e.target.closest("[data-plugin-toggle]");
      if (sw) setEnabled(sw.dataset.pluginToggle, sw.checked);
    };
  }

  function card(p) {
    const on = running.has(p.id);
    return `<div class="plugin ${on ? "on" : ""}">
      <div class="plugin-head">
        <div class="plugin-ico">${p.icon}</div>
        <div class="plugin-name"><b>${esc(p.name)} ${p.custom ? '<span class="tag custom">свой</span>' : ""}</b><small>${esc(p.author)}${p.inspired ? ` · идея из ${esc(p.inspired)}` : ""}</small></div>
        <label class="switch"><input type="checkbox" data-plugin-toggle="${esc(p.id)}" ${on ? "checked" : ""}><i></i></label>
      </div>
      <p>${esc(p.description)}</p>
      <div class="plugin-foot">${p.tags.map(t => `<span>${esc(t)}</span>`).join("")}${p.custom ? `<span style="cursor:pointer;color:#ff6b81" data-uninstall="${esc(p.id)}">Удалить</span>` : ""}</div>
      ${on && p.settings ? `<div class="plugin-settings" data-settings="${esc(p.id)}"></div>` : ""}
    </div>`;
  }

  const TEMPLATE = `Crystal.plugin({
  id: "my-first",
  name: "Мой первый плагин",
  icon: "✨",
  description: "Показывает уведомление при смене трека и добавляет кнопку в плеер",
  author: "Ты",
  tags: ["Удобство"],
  start(api) {
    api.on("trackchange", track => api.ui.toast("Сейчас играет: " + track.title));
    api.ui.addPlayerButton({
      title: "Привет",
      icon: '<svg viewBox="0 0 24 24"><path d="M12 2 15 9l7 .6-5.3 4.6L18.2 21 12 17.3 5.8 21l1.5-6.8L2 9.6 9 9z"/></svg>',
      onClick: () => api.ui.toast("Привет из плагина!")
    });
  }
});
`;

  function open(id) {
    if (!plugins.has(id)) return;
    filter.q = "";
    filter.tag = "Все";
    if (!running.has(id)) setEnabled(id, true);
    ui.navigate("plugins").then(() => document.querySelector(`[data-settings="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center" }));
  }

  let booted = false;

  Crystal.plugin = register;
  $("#pluginButtons").addEventListener("wheel", e => {
    const strip = e.currentTarget;
    if (strip.scrollWidth <= strip.clientWidth) return;
    e.preventDefault();
    e.stopPropagation();
    strip.scrollLeft += e.deltaY || e.deltaX;
  }, { passive: false });

  Crystal.plugins = {
    list: () => [...plugins.values()],
    isRunning: id => running.has(id),
    open,
    setEnabled,
    installFile,
    async boot() {
      for (const c of customCode) await runCustom(c.code).catch(() => null);
      booted = true;
      plugins.forEach(p => { if (isEnabled(p)) start(p); });
      refreshCount();
    }
  };

  events.on("plugin-file", installFile);
  events.on("restored", keys => {
    if (!keys.has("plugins.enabled")) return;
    enabled = store.get("plugins.enabled", null);
    plugins.forEach(p => {
      if (isEnabled(p) === running.has(p.id)) return;
      running.has(p.id) ? stop(p) : start(p);
    });
    refreshCount();
  });
  Crystal.ui.pluginsView = renderPage;
})();
