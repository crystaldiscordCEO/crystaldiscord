"use strict";

(() => {
  const { store, events, THEMES, ui } = Crystal;
  const { $, esc, toast } = ui;

  const DEFAULT = { name: "Моя тема", bg: "#0a0a0f", panel: "#16161f", text: "#f2f2f7", accent: "#ffffff", glow1: "#3a3a55", glow2: "#1c1c28", glass: 80, image: "", blur: 18, dim: 45, radius: 20, mono: false, css: "" };

  let customs = store.get("customThemes", []);
  const styleEl = document.createElement("style");
  styleEl.id = "customThemesCss";
  document.head.appendChild(styleEl);
  const draftEl = document.createElement("style");
  document.head.appendChild(draftEl);

  const hex = (h, a) => {
    const n = parseInt(h.slice(1), 16);
    return `rgba(${n >> 16 & 255}, ${n >> 8 & 255}, ${n & 255}, ${a})`;
  };
  const lum = h => {
    const n = parseInt(h.slice(1), 16);
    const c = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const safeColor = v => (/^#[0-9a-f]{6}$/i.test(v) ? v : "#000000");
  const cleanCss = css => String(css || "").replace(/<\/?style[^>]*>/gi, "");

  const cssFor = t => {
    const sel = `body[data-theme="${t.id}"]`;
    const text = safeColor(t.text);
    const light = lum(safeColor(t.bg)) > 0.5;
    let out = `${sel} { --bg: ${safeColor(t.bg)}; --glow-1: ${safeColor(t.glow1)}; --glow-2: ${safeColor(t.glow2)}; --glass: ${hex(safeColor(t.panel), (t.glass / 100).toFixed(2))}; --surface: ${hex(text, light ? 0.05 : 0.04)}; --surface-2: ${hex(text, light ? 0.09 : 0.08)}; --text: ${text}; --muted: ${hex(text, 0.58)}; --line: ${hex(text, 0.08)}; --accent-base: ${safeColor(t.accent)}; --accent-2: ${safeColor(t.accent)}; --on-accent: ${lum(safeColor(t.accent)) > 0.45 ? "#000" : "#fff"}; --radius: ${Math.max(0, Math.min(32, +t.radius || 20))}px; }\n`;
    if (t.image) {
      const url = t.image.replace(/['"\\\s<>()]/g, c => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"));
      out += `${sel} .backdrop { inset: -${t.blur * 2 + 10}px; background: linear-gradient(${hex(safeColor(t.bg), (t.dim / 100).toFixed(2))}, ${hex(safeColor(t.bg), (t.dim / 100).toFixed(2))}), url('${url}') center/cover no-repeat; filter: blur(${+t.blur}px); opacity: 1; }\n`;
    }
    if (t.css) out += `${sel} {\n${cleanCss(t.css)}\n}\n`;
    return out;
  };

  const PLAIN = { glass: 82, image: "", blur: 0, dim: 0, css: "" };
  const catalog = (window.CRYSTALFY_THEMES || []).map(t => ({ ...PLAIN, ...t }));
  const catalogCss = document.createElement("style");
  catalogCss.textContent = catalog.map(cssFor).join("\n");
  document.head.insertBefore(catalogCss, styleEl);
  THEMES.push(...catalog.map(t => ({ id: t.id, name: t.name, note: t.note, catalog: true, c: [t.bg, t.panel, t.accent, t.glow1] })));
  let find = "";

  const paintCatalog = box => {
    const q = find.trim().toLowerCase();
    const list = catalog.filter(t => `${t.name} ${t.note} ${t.from}`.toLowerCase().includes(q));
    box.innerHTML = list.map(t => `<button class="theme-card ${t.id === Crystal.state.theme ? "active" : ""}" data-theme="${t.id}" title="${esc(t.from)}" style="background:${t.panel};color:${t.text}">
      <div class="mock" style="background:linear-gradient(135deg, ${t.glow1}, ${t.bg} 70%)"><i style="background:${t.panel}"></i><i style="background:linear-gradient(135deg, ${t.accent}, ${t.glow1})"></i></div>
      <b>${esc(t.name)}</b><small>${esc(t.note)}</small></button>`).join("") || '<div class="empty">Такой темы нет</div>';
  };

  const sync = () => {
    for (let i = THEMES.length - 1; i >= 0; i--) if (THEMES[i].custom) THEMES.splice(i, 1);
    customs.forEach(t => THEMES.push({ id: t.id, name: t.name, note: "Своя тема", custom: true, mono: !!t.mono, c: [t.bg, t.panel, t.accent, t.glow1] }));
    styleEl.textContent = customs.map(cssFor).join("\n");
  };

  const save = () => {
    if (!store.set("customThemes", customs)) { toast("Не хватает места: картинка фона слишком большая"); return false; }
    sync();
    return true;
  };

  const compressImage = file => new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.8));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("img")); };
    img.src = url;
  });

  const download = (name, data) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const exportTheme = t => {
    const { id, ...rest } = t;
    download(`${t.name.replace(/[^\p{L}\p{N}]+/gu, "-")}.crystaltheme.json`, { crystalfyTheme: 1, ...rest });
  };

  const importTheme = async file => {
    try {
      const data = JSON.parse(await file.text());
      if (!data.crystalfyTheme) throw new Error();
      const t = { ...DEFAULT, ...data, id: "custom-" + Date.now().toString(36) };
      delete t.crystalfyTheme;
      customs.push(t);
      if (save()) { Crystal.ui.setTheme(t.id); toast(`Тема «${t.name}» установлена`); Crystal.ui.render(); }
    } catch { toast("Это не файл темы Crystalfy"); }
  };

  const editor = base => {
    const prevTheme = Crystal.state.theme;
    const draft = { ...DEFAULT, ...(base || {}), id: base?.id || "custom-" + Date.now().toString(36) };
    const isNew = !base;
    const preview = () => {
      draftEl.textContent = cssFor({ ...draft, id: "__draft" });
      document.body.dataset.theme = "__draft";
      document.body.classList.toggle("mono", !!draft.mono);
      document.documentElement.style.setProperty("--accent", draft.accent);
    };
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.style.cssText = "place-items:center;padding-top:0;background:transparent;pointer-events:none";
    const color = (k, label) => `<label class="te-color"><input type="color" data-k="${k}" value="${safeColor(draft[k])}"><span>${label}</span></label>`;
    const range = (k, label, min, max, unit) => `<label class="te-range"><span>${label}</span><input type="range" data-k="${k}" min="${min}" max="${max}" value="${draft[k]}"><em>${draft[k]}${unit}</em></label>`;
    modal.innerHTML = `<div class="modal-card glass te" style="pointer-events:auto">
      <div class="te-head"><input class="field te-name" data-k="name" value="${esc(draft.name)}" maxlength="40"><button class="icon" data-x title="Закрыть"><svg viewBox="0 0 24 24"><path d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z"/></svg></button></div>
      <div class="te-colors">${color("bg", "Фон")}${color("panel", "Панели")}${color("text", "Текст")}${color("accent", "Акцент")}${color("glow1", "Свечение 1")}${color("glow2", "Свечение 2")}</div>
      ${range("glass", "Прозрачность панелей", 30, 100, "%")}
      ${range("radius", "Скругление", 0, 32, "px")}
      <div class="te-img"><button class="btn ghost" data-img>${draft.image ? "Сменить картинку фона" : "Картинка на фон"}</button>${draft.image ? '<button class="chip" data-noimg>Убрать</button>' : ""}<input type="file" accept="image/*" hidden></div>
      ${draft.image ? range("blur", "Размытие фона", 0, 40, "px") + range("dim", "Затемнение фона", 0, 90, "%") : ""}
      <label class="row-set"><span>Черно-белые обложки</span><span class="switch"><input type="checkbox" data-k="mono" ${draft.mono ? "checked" : ""}><i></i></span></label>
      <details ${draft.css ? "open" : ""}><summary>Свой CSS, как в Spicetify</summary><textarea class="field te-css" data-k="css" rows="6" placeholder=".np-title { letter-spacing: 2px; }&#10;.card { border-radius: 4px; }">${esc(draft.css)}</textarea></details>
      <div class="te-foot">${isNew ? "" : '<button class="btn ghost" data-export>Экспорт</button>'}<span style="flex:1"></span><button class="btn ghost" data-x>Отмена</button><button class="btn" data-save>Сохранить</button></div>
    </div>`;
    document.body.appendChild(modal);
    const card = modal.querySelector(".te");
    preview();

    const close = restore => {
      modal.remove();
      draftEl.textContent = "";
      if (restore) Crystal.ui.setTheme(prevTheme);
    };

    card.addEventListener("input", e => {
      const k = e.target.dataset.k;
      if (!k) return;
      draft[k] = e.target.type === "checkbox" ? e.target.checked : e.target.type === "range" ? +e.target.value : e.target.value;
      const em = e.target.parentElement.querySelector("em");
      if (em) em.textContent = draft[k] + (e.target.max === "32" ? "px" : k === "blur" ? "px" : "%");
      preview();
    });
    card.addEventListener("change", e => {
      if (e.target.type === "file" && e.target.files[0]) {
        compressImage(e.target.files[0]).then(data => {
          draft.image = data;
          close(false);
          editor({ ...draft, id: isNew ? undefined : draft.id, _keepNew: isNew });
        }).catch(() => toast("Не получилось открыть картинку"));
      }
    });
    card.addEventListener("click", e => {
      if (e.target.closest("[data-x]")) { close(true); return; }
      if (e.target.closest("[data-img]")) { card.querySelector("input[type=file]").click(); return; }
      if (e.target.closest("[data-noimg]")) { draft.image = ""; close(false); editor(isNew ? { ...draft, id: undefined } : draft); return; }
      if (e.target.closest("[data-export]")) { exportTheme(draft); return; }
      if (e.target.closest("[data-save]")) {
        const t = { ...draft };
        delete t._keepNew;
        if (!t.id || t.id === "__draft") t.id = "custom-" + Date.now().toString(36);
        const i = customs.findIndex(x => x.id === t.id);
        if (i >= 0) customs[i] = t; else customs.push(t);
        if (!save()) return;
        close(false);
        Crystal.ui.setTheme(t.id);
        Crystal.ui.render();
        toast(`Тема «${t.name}» сохранена`);
      }
    });
  };

  events.on("themes-view", box => {
    if (!box) return;
    box.innerHTML = `<h3>Свои темы</h3><div class="theme-grid">
      ${customs.map(t => `<div class="theme-card custom ${t.id === Crystal.state.theme ? "active" : ""}" style="background:${safeColor(t.panel)};color:${safeColor(t.text)}">
        <button class="theme-hit" data-theme="${t.id}"></button>
        <div class="mock" style="background:${t.image ? `linear-gradient(#0005,#0005), url('${t.image.replace(/['"\\\s<>()]/g, "")}') center/cover` : safeColor(t.bg)}"><i style="background:${safeColor(t.panel)}"></i><i style="background:linear-gradient(135deg, ${safeColor(t.accent)}, ${safeColor(t.glow1)})"></i></div>
        <b>${esc(t.name)}</b><small>Своя тема</small>
        <div class="tc-actions"><button class="chip" data-edit-theme="${t.id}">Изменить</button><button class="chip" data-export-theme="${t.id}">Экспорт</button><button class="chip" data-del-theme="${t.id}">Удалить</button></div>
      </div>`).join("")}
      <button class="theme-card new-theme" data-new-theme><span>+</span><b>Создать тему</b><small>Цвета, фон, свой CSS</small></button>
      <button class="theme-card new-theme" data-import-theme><span>⤓</span><b>Установить тему</b><small>Файл .crystaltheme.json</small></button>
    </div><input type="file" id="themeFile" accept=".json" hidden>
    <h3>Из Spicetify</h3><div class="sub" style="font-size:13px">${catalog.length} тем. Цвета взяты из открытых тем Spicetify и Catppuccin с лицензией MIT, оформление под Crystalfy наше</div>
    <div class="toolbar"><input class="field" id="themeSearch" placeholder="Найти тему..." value="${esc(find)}"></div>
    <div class="theme-grid" id="themeCatalog"></div>`;
    paintCatalog(box.querySelector("#themeCatalog"));
    box.querySelector("#themeSearch").oninput = e => { find = e.target.value; paintCatalog(box.querySelector("#themeCatalog")); };
    box.querySelector("#themeFile").onchange = e => { if (e.target.files[0]) importTheme(e.target.files[0]); };
  });

  document.addEventListener("click", e => {
    if (e.target.closest("[data-new-theme]")) { editor(null); return; }
    if (e.target.closest("[data-import-theme]")) { $("#themeFile")?.click(); return; }
    const ed = e.target.closest("[data-edit-theme]");
    if (ed) { editor(customs.find(t => t.id === ed.dataset.editTheme)); return; }
    const ex = e.target.closest("[data-export-theme]");
    if (ex) { exportTheme(customs.find(t => t.id === ex.dataset.exportTheme)); return; }
    const del = e.target.closest("[data-del-theme]");
    if (del && ui.confirmInline(del)) {
      customs = customs.filter(t => t.id !== del.dataset.delTheme);
      save();
      if (Crystal.state.theme === del.dataset.delTheme) Crystal.ui.setTheme("crystal");
      Crystal.ui.render();
    }
  });

  events.on("restored", keys => {
    if (!keys.has("customThemes")) return;
    customs = store.get("customThemes", []);
    sync();
  });

  Crystal.customThemes = { importTheme, editor, cssFor, list: () => customs };
  sync();
})();
