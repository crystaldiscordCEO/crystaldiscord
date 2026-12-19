"use strict";
const box = document.getElementById("box");
const send = (cmd, rest = {}) => window.ipc.postMessage(JSON.stringify({ cmd, ...rest }));
addEventListener("error", e => send("log", { text: `${e.message} ${e.filename || ""}:${e.lineno || 0}` }));
addEventListener("unhandledrejection", e => send("log", { text: String(e.reason) }));
let kind = "";
let current = null;

function make(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
}

function glyph(path, className) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  if (className) svg.setAttribute("class", className);
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}

const CROSS = "m4 4 8 8M12 4l-8 8";
const MASK = "M2 7.5h12M4 7.5l1.3-4h5.4l1.3 4M3.6 11.2a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0-3.8 0zM8.6 11.2a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0-3.8 0zM7.4 11.2h1.2";
const LENS = "M11.2 7a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 0 1 8.4 0zM10.2 10.2l3.3 3.3";
const PAGE = "M4 2.5h6l2.5 2.5v8.5H4z";
const STACK = "M2.5 5.5h11v8h-11zM4.5 3h7";
const BOLT = "M9 2 4 9h4l-1 5 5-7H8z";
const STAR = "M4.5 3h7v10L8 10.4 4.5 13z";
const CLOCK = "M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM8 5v3.2l2.2 1.5";
const size = bytes => bytes < 1048576 ? Math.max(1, Math.round(bytes / 1024)) + " КБ" : (bytes / 1048576).toFixed(1) + " МБ";

function fit() {
  const edges = box.offsetHeight - box.clientHeight;
  send("popupSize", { h: Math.ceil(box.scrollHeight + edges) });
}

const PIN = "M6 2.5h4l-.6 3.6 2.1 2.4H4.5l2.1-2.4zM8 8.5v5";
const UNPIN = "M6 2.5h4l-.6 3.6 2.1 2.4H4.5l2.1-2.4zM8 8.5v5M2.5 2.5l11 11";
const COPY = "M5.5 5.5h7v7h-7zM3.5 10.5v-7h7";
const LINK = "M7 9a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.8.8M9 7a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.8-.8";
const LOUD = "M3 6v4h2.5L9 13V3L5.5 6zM11.5 5.5a4 4 0 0 1 0 5";
const HUSH = "M3 6v4h2.5L9 13V3L5.5 6zM11 6.2l3.6 3.6M14.6 6.2 11 9.8";
const MOON = "M13 9.6A5.4 5.4 0 1 1 6.4 3a4.3 4.3 0 0 0 6.6 6.6z";
const OTHERS = "M5.5 2.5h8v8M2.5 5.5h8v8h-8zM4.9 8l3.2 3.2M8.1 8l-3.2 3.2";

function entry(path, text, run, { kbd = "", danger = false, keep = false } = {}) {
  const button = make("button", { className: "item" + (danger ? " danger" : "") },
    glyph(path, "glyph"), make("span", { textContent: text }), kbd ? make("kbd", { textContent: kbd }) : null);
  button.onclick = () => { if (!keep) send("popupClose"); run(button); };
  return button;
}

function copyText(text) {
  const fallback = () => {
    const area = make("textarea", { value: text });
    area.style.cssText = "position:fixed;opacity:0";
    document.body.append(area);
    area.select();
    try { document.execCommand("copy"); } catch {}
    area.remove();
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).catch(fallback);
  else fallback();
}

function tabHead({ title, url, icon, internal }) {
  let host = "";
  try { host = internal ? "Crystal" : new URL(url).host.replace(/^www\./, ""); } catch { host = url || ""; }
  const mark = icon && !internal
    ? make("img", { className: "fav", src: icon, alt: "" })
    : internal ? make("img", { className: "fav", src: "/icon.svg", alt: "" })
    : make("b", { className: "fav letter", textContent: (title || host || "?").slice(0, 1).toUpperCase() });
  if (mark.tagName === "IMG") mark.onerror = () => mark.replaceWith(make("b", { className: "fav letter", textContent: (title || host || "?").slice(0, 1).toUpperCase() }));
  return make("div", { className: "menuhead" }, mark, make("div", { className: "who" }, make("b", { textContent: title || host }), make("small", { textContent: host })));
}

const dlRows = new Map();
const celebrated = new Map();
const RING = 2 * Math.PI * 15;
const SVG = "http://www.w3.org/2000/svg";

function vector(tag, attrs) {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function orb() {
  const svg = vector("svg", { viewBox: "0 0 36 36", class: "orb" });
  svg.append(
    vector("circle", { class: "track", cx: 18, cy: 18, r: 15 }),
    vector("circle", { class: "arc", cx: 18, cy: 18, r: 15, "stroke-dasharray": RING.toFixed(2), "stroke-dashoffset": RING.toFixed(2) }),
    vector("path", { class: "arrow", d: "M18 11.5v11M13.8 18.6 18 22.8l4.2-4.2" }),
    vector("path", { class: "tick", d: "M11.6 18.6l4.4 4.4 8.6-9.2" }),
    vector("path", { class: "bang", d: "M18 11.5v8M18 24.2v.1" }));
  return svg;
}

function folderIcon() {
  const svg = vector("svg", { viewBox: "0 0 16 16", class: "folder" });
  svg.append(
    vector("path", { class: "back", d: "M1.6 4.1c0-.8.6-1.4 1.4-1.4h3.1c.4 0 .7.1 1 .4l1 1.1h5c.8 0 1.4.6 1.4 1.4v6.7c0 .8-.6 1.4-1.4 1.4H3c-.8 0-1.4-.6-1.4-1.4z" }),
    vector("path", { class: "flap", d: "M1.6 6.9c0-.8.6-1.4 1.4-1.4h10c.8 0 1.4.6 1.4 1.4v4.9c0 .8-.6 1.4-1.4 1.4H3c-.8 0-1.4-.6-1.4-1.4z" }),
    vector("path", { class: "shine", d: "M3.4 7.4h4" }));
  return svg;
}

function dlRow(d, fresh) {
  let r = dlRows.get(d.id);
  if (!r) {
    const ring = orb();
    const name = make("b");
    const info = make("small");
    const open = make("button", { className: "open", textContent: "Открыть" });
    open.onclick = e => { e.stopPropagation(); send("openFile", { id: d.id }); send("popupClose"); };
    const folder = make("button", { className: "nest", title: "Показать в папке" }, folderIcon());
    folder.onclick = e => { e.stopPropagation(); send("reveal", { id: d.id }); send("popupClose"); };
    const confirm = make("button", { className: "confirm", textContent: "Подтвердить", title: "Открыть окно проверки Windows и нажать «Сохранить»" });
    confirm.onclick = e => { e.stopPropagation(); send("confirmDownload"); send("popupClose"); };
    const stop = make("button", { className: "act", title: "Отменить" }, glyph(CROSS));
    stop.onclick = e => { e.stopPropagation(); send("cancel", { id: d.id }); };
    const row = make("div", { className: "dl" }, ring, make("div", { className: "meta" }, name, info), make("div", { className: "acts" }, open, folder, confirm, stop));
    row.onclick = () => { if (row.classList.contains("done")) { send("openFile", { id: d.id }); send("popupClose"); } };
    r = { row, ring, name, info };
    dlRows.set(d.id, r);
  }
  const part = d.total > 0 ? Math.min(1, d.received / d.total) : 0;
  const hold = d.state === "active" && (!!d.waiting || (!!d.native && d.received === 0));
  const waiting = d.state === "active" && !hold && !(d.total > 0);
  r.name.textContent = d.name || "Файл";
  r.info.textContent = hold ? (d.native ? "Подтверди в окне Windows" : "Ждёт подтверждения") : d.state === "active"
    ? (d.total > 0 ? `${size(d.received)} из ${size(d.total)}, ${Math.floor(part * 100)}%` : `${size(d.received)}, скачивается`)
    : d.state === "done" ? `${size(d.received)}, загружено` : "Не скачалось";
  r.info.className = d.state === "failed" ? "bad" : "";
  const offset = d.state === "active" ? RING * (1 - (waiting ? 0.28 : Math.max(part, 0.02))) : 0;
  r.ring.querySelector(".arc").setAttribute("stroke-dashoffset", offset.toFixed(2));
  if (d.state === "done" && fresh && !celebrated.has(d.id)) celebrated.set(d.id, Date.now() + 1500);
  if (d.state === "done" && !celebrated.has(d.id)) celebrated.set(d.id, 0);
  const cheer = d.state === "done" && Date.now() < (celebrated.get(d.id) || 0);
  r.row.className = "dl " + d.state + (waiting ? " wait" : "") + (hold ? " hold" : "") + (cheer ? " fresh" : "");
  r.row.title = d.state === "done" ? "Открыть файл" : "";
  return r.row;
}

function item(text, run, props = {}) {
  const button = make("button", { className: "item", ...props }, make("span", { textContent: text }));
  button.onclick = () => { send("popupClose"); run(); };
  return button;
}

const COMMANDS = [
  ["newTab", "Новая вкладка", "Ctrl+T", "new tab"],
  ["incognito", "Новое окно инкогнито", "Ctrl+Shift+N", "incognito private инкогнито приватный скрытый"],
  ["reopen", "Вернуть закрытую вкладку", "Ctrl+Shift+T", "reopen undo"],
  ["closeTab", "Закрыть вкладку", "Ctrl+W", "close"],
  ["pin", "Закрепить или открепить вкладку", "", "pin"],
  ["mute", "Звук вкладки", "Ctrl+M", "mute sound audio"],
  ["bookmark", "Добавить в закладки", "Ctrl+D", "bookmark star"],
  ["notes", "Заметки к сайту", "Ctrl+Shift+E", "notes заметка"],
  ["focus", "Режим фокуса", "Ctrl+Shift+F", "focus zen фокус"],
  ["screenshot", "Снимок страницы", "Ctrl+Shift+S", "screenshot capture скриншот"],
  ["ai", "ИИ-панель", "Ctrl+K", "ai chat gpt"],
  ["saveSet", "Сохранить вкладки как набор", "", "save set workspace набор"],
  ["theme", "Переключить светлую и тёмную тему", "", "theme dark light тема"],
  ["vpn", "VPN: включить или выключить", "", "vpn впн warp прокси proxy"],
  ["settings", "Настройки", "Ctrl+,", "settings options"],
  ["history", "История", "Ctrl+H", "history"],
  ["bookmarks", "Все закладки", "Ctrl+Shift+O", "bookmarks"],
  ["downloads", "Загрузки", "Ctrl+J", "downloads"],
  ["fullscreen", "Во весь экран", "F11", "fullscreen"],
  ["print", "Печать", "Ctrl+P", "print"],
  ["hardReload", "Обновить без кэша", "Ctrl+F5", "reload cache"],
  ["devtools", "Инструменты разработчика", "F12", "devtools console"],
  ["allow", "Реклама на этом сайте: разрешить или блокировать", "", "ads adblock реклама"],
  ["filters", "Обновить списки фильтров", "", "filters adblock"],
];

const palette = { text: "", found: { tabs: [], sets: [], sites: [] }, items: [], picked: 0, naming: false, input: null, list: null };

function matches(text, ...hay) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const all = hay.join(" ").toLowerCase();
  return words.every(w => all.includes(w));
}

function run(id, arg = "") {
  send("popupClose");
  send("run", { id, arg: String(arg) });
}

function paletteEntries() {
  const text = palette.text.trim();
  const entries = [];
  if (palette.naming) {
    entries.push({ group: "Новый набор", label: text ? `Сохранить как «${text}»` : "Введи название набора", icon: STACK, act: () => text && run("saveSet", text) });
    return entries;
  }
  for (const tab of palette.found.tabs) {
    entries.push({ group: "Вкладки", label: tab.title || tab.url || "Новая вкладка", note: tab.active ? "открыта сейчас" : tab.url.replace(/^https?:\/\/(www\.)?/, ""), icon: PAGE, img: tab.icon, act: () => run("tab", tab.id) });
  }
  const commands = COMMANDS.filter(c => !text || matches(text, c[1], c[3]));
  for (const [id, name, keys] of commands.slice(0, text ? 8 : 6)) {
    entries.push({ group: "Команды", label: name, keys, icon: BOLT, act: () => {
      if (id === "saveSet") { palette.naming = true; palette.input.value = ""; palette.text = ""; palette.input.placeholder = "Название набора, например «Работа»"; render(); return; }
      run(id);
    } });
  }
  for (const set of palette.found.sets) {
    entries.push({ group: "Наборы вкладок", label: `Открыть «${set.name}»`, note: `вкладок: ${set.count}`, icon: STACK, act: () => run("openSet", set.name), remove: () => { send("run", { id: "deleteSet", arg: set.name }); send("palette", { text: palette.text }); } });
  }
  for (const site of palette.found.sites) {
    entries.push({ group: "Сайты", label: site.title || site.url, note: site.url.replace(/^https?:\/\/(www\.)?/, ""), icon: site.bookmark ? STAR : CLOCK, act: () => run("go", site.url) });
  }
  if (text && !palette.naming) {
    entries.push({ group: "Поиск", label: `Найти «${text}»`, icon: LENS, act: () => run("go", text) });
  }
  return entries;
}

function render() {
  palette.items = paletteEntries();
  palette.picked = Math.min(palette.picked, Math.max(0, palette.items.length - 1));
  let group = "";
  const nodes = [];
  palette.items.forEach((entry, i) => {
    if (entry.group !== group) {
      group = entry.group;
      nodes.push(make("div", { className: "heading", textContent: group }));
    }
    const row = make("div", { className: "item" + (i === palette.picked ? " picked" : "") });
    if (entry.img) {
      const image = make("img", { src: entry.img, alt: "" });
      image.onerror = () => image.replaceWith(glyph(entry.icon, "glyph"));
      row.append(image);
    } else row.append(glyph(entry.icon, "glyph"));
    row.append(make("span", { textContent: entry.label }));
    if (entry.note) row.append(make("small", { textContent: entry.note }));
    if (entry.keys) row.append(make("kbd", { textContent: entry.keys }));
    if (entry.remove) {
      const x = make("button", { className: "x", title: "Удалить набор" }, glyph(CROSS));
      x.onmousedown = e => { e.preventDefault(); e.stopPropagation(); entry.remove(); };
      row.append(x);
    }
    row.onmousemove = () => { if (palette.picked !== i) { palette.picked = i; mark(); } };
    row.onmousedown = e => { e.preventDefault(); entry.act(); };
    nodes.push(row);
  });
  if (!nodes.length) nodes.push(make("p", { className: "hint", textContent: "Ничего не нашлось" }));
  palette.list.replaceChildren(...nodes);
  fit();
}

function mark() {
  palette.list.querySelectorAll(".item").forEach((row, i) => row.classList.toggle("picked", i === palette.picked));
  const row = palette.list.querySelectorAll(".item")[palette.picked];
  if (row) row.scrollIntoView({ block: "nearest" });
}

const VIEWS = {
  palette() {
    palette.text = "";
    palette.naming = false;
    palette.picked = 0;
    palette.found = { tabs: [], sets: [], sites: [] };
    palette.input = make("input", { type: "text", placeholder: "Вкладки, команды, наборы и сайты", autocomplete: "off", spellcheck: false });
    palette.input.setAttribute("aria-label", "Командная палитра");
    palette.list = make("div", { className: "list" });
    palette.input.oninput = () => {
      palette.text = palette.input.value;
      palette.picked = 0;
      if (!palette.naming) send("palette", { text: palette.text });
      render();
    };
    palette.input.onkeydown = e => {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (!palette.items.length) return;
        palette.picked = (palette.picked + (e.key === "ArrowDown" ? 1 : -1) + palette.items.length) % palette.items.length;
        mark();
      } else if (e.key === "Enter") {
        e.preventDefault();
        const entry = palette.items[palette.picked];
        if (entry) entry.act();
      } else if (e.key === "Escape" && palette.naming) {
        e.stopPropagation();
        palette.naming = false;
        palette.input.placeholder = "Вкладки, команды, наборы и сайты";
        palette.input.value = palette.text = "";
        send("palette", { text: "" });
        render();
      }
    };
    send("palette", { text: "" });
    setTimeout(() => palette.input.focus(), 0);
    const nodes = [make("div", { className: "ask" }, glyph(BOLT), palette.input), palette.list];
    queueMicrotask(render);
    return nodes;
  },
  suggestions({ options, picked }) {
    return options.map((option, i) => {
      const icon = option.search ? LENS : option.typed ? (option.address ? PAGE : LENS) : option.bookmark ? STAR : CLOCK;
      const note = option.search ? "" : option.note || option.url.replace(/^https?:\/\/(www\.)?/, "");
      const row = make("div", { className: "item" + (i === picked ? " picked" : "") + (option.search ? " phrase" : "") },
        glyph(icon, "glyph"),
        make("span", { textContent: option.title || option.url }),
        note ? make("small", { textContent: note }) : null);
      row.onmousedown = e => {
        e.preventDefault();
        send(e.ctrlKey ? "ask" : "go", { text: option.text || option.url });
        send("popupClose");
      };
      return row;
    });
  },
  downloads({ list, fresh = [] }) {
    const alive = new Set(list.map(d => d.id));
    for (const id of dlRows.keys()) if (!alive.has(id)) dlRows.delete(id);
    const rows = list.map(d => dlRow(d, fresh.includes(d.id)));
    return [make("p", { className: "title", textContent: "Загрузки" }), ...rows, make("hr"), item("Все загрузки", () => send("run", { id: "downloads", arg: "" }))];
  },
  models({ services, current: chosen, open }) {
    const rows = services.map(([id, name]) => {
      const row = item(name, () => send("model", { id }));
      if (id === chosen) {
        row.classList.add("picked");
        row.append(make("small", { textContent: "выбрана" }));
      }
      return row;
    });
    return [make("p", { className: "title", textContent: "ИИ-модель" }), ...rows, make("hr"),
      item(open ? "Закрыть панель" : "Открыть панель", () => send("ai"))];
  },
  extensions({ list, note, windows }) {
    const draft = box.querySelector("input[type=text]");
    const link = make("input", { type: "text", className: "text", placeholder: "Ссылка из магазина Chrome", value: draft ? draft.value : "" });
    const add = make("button", { className: "plain accent", textContent: "Установить" });
    const install = () => { if (link.value.trim()) { send("extensionAdd", { link: link.value }); link.value = ""; } };
    add.onclick = install;
    link.onkeydown = e => { if (e.key === "Enter") install(); };
    const rows = list.map(e => {
      const check = make("input", { type: "checkbox", checked: e.enabled, title: e.enabled ? "Выключить" : "Включить" });
      check.onchange = () => send("extensionSwitch", { id: e.id, on: check.checked });
      const remove = make("button", { className: "plain", textContent: "Удалить" });
      remove.onclick = () => {
        if (remove.dataset.sure) send("extensionRemove", { id: e.id });
        else { remove.dataset.sure = 1; remove.textContent = "Точно?"; }
      };
      const open = make("button", { className: "plain", textContent: "Открыть", hidden: !e.page || !e.enabled });
      open.onclick = () => { send("popupClose"); send("extensionOpen", { id: e.id }); };
      return make("div", { className: "extension" }, check, make("span", { textContent: e.name }), open, remove);
    });
    const folder = make("button", { className: "item", textContent: "Загрузить из папки" });
    folder.onclick = () => { send("popupClose"); send("extensionFolder"); };
    return [
      make("p", { className: "title", textContent: "Расширения" }),
      ...(rows.length ? rows : [make("p", { className: "hint", textContent: windows ? "Расширений пока нет." : "Расширения работают только в Windows." })]),
      note ? make("p", { className: "hint", textContent: note }) : null,
      make("hr"),
      make("div", { className: "filter" }, link, add),
      folder,
    ];
  },
  vpn(vpn) {
    const orb = make("span", { className: "orb " + vpn.state }, glyph("M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM2 8h12M8 2c1.8 1.8 2.6 3.8 2.6 6S9.8 12.2 8 14c-1.8-1.8-2.6-3.8-2.6-6S6.2 3.8 8 2z"));
    const nodes = [make("div", { className: "vpnhead" }, orb, make("div", {}, make("b", { textContent: vpn.name || "VPN" }), make("small", { textContent: vpn.text })))];
    if (vpn.restart) {
      nodes.push(item("Перезапустить Crystal", () => send("restart")));
    } else {
      const toggle = make("button", { className: "plain accent", textContent: vpn.on ? "Выключить VPN" : "Включить VPN" });
      toggle.onclick = () => send("vpnToggle");
      toggle.style.width = "calc(100% - 8px)";
      toggle.style.margin = "2px 4px 6px";
      nodes.push(toggle);
    }
    nodes.push(make("hr"), item("Настройки VPN", () => send("openVpn")));
    return nodes;
  },
  tab(data) {
    const { id, pinned, muted, awake, internal, url, active, incognito } = data;
    const copy = entry(LINK, "Копировать адрес", button => {
      copyText(url);
      button.classList.add("done");
      button.querySelector("span").textContent = "Адрес скопирован";
      setTimeout(() => send("popupClose"), 650);
    }, { keep: true });
    const rows = [
      tabHead(data),
      make("div", { className: "sect" },
        entry(pinned ? UNPIN : PIN, pinned ? "Открепить" : "Закрепить", () => send("pin", { id })),
        entry(COPY, "Дублировать", () => send("duplicate", { id })),
        internal ? null : copy,
        internal || incognito ? null : entry(MASK, "Открыть в инкогнито", () => send("incognito", { url }), { kbd: "" })),
      internal ? null : make("div", { className: "sect" },
        entry(muted ? LOUD : HUSH, muted ? "Включить звук" : "Выключить звук", () => send("mute", { id }), { kbd: active ? "Ctrl+M" : "" }),
        entry(awake ? MOON : BOLT, awake ? "Разрешить сон" : "Не усыплять", () => send("awake", { id }))),
      make("div", { className: "sect" },
        entry(OTHERS, "Закрыть остальные", () => send("closeOthers", { id })),
        entry(CROSS, "Закрыть вкладку", () => send("close", { id }), { kbd: active ? "Ctrl+W" : "", danger: true })),
    ].filter(Boolean);
    rows.forEach((row, i) => row.style.setProperty("--i", i));
    return rows;
  },
};

function paint(data) {
  const root = document.documentElement;
  root.classList.toggle("dark", !!data.dark);
  root.classList.toggle("light", !data.dark);
  for (const [name, value] of Object.entries(data.vars || {})) root.style.setProperty(name, value);
  document.body.classList.toggle("calm", !!data.calm);
}

window.popup = {
  show(next) {
    const again = next.kind === kind && next.data && next.data.again;
    kind = next.kind;
    current = next.data;
    paint(next.data);
    box.className = "k-" + kind;
    if (!again) {
      box.style.animation = "none";
      void box.offsetHeight;
      box.style.animation = "";
    }
    box.replaceChildren(...VIEWS[kind](next.data).filter(Boolean));
    fit();
  },
  found(data) {
    if (kind !== "palette" || data.text !== palette.text || palette.naming) return;
    palette.found = data;
    render();
  },
};

addEventListener("blur", () => { if (kind !== "suggestions") send("popupClose"); });
addEventListener("contextmenu", e => { if (e.target.tagName !== "INPUT") e.preventDefault(); });
addEventListener("keydown", e => {
  if (e.key === "Escape") { send("popupClose"); send("focusPage"); }
  if (kind !== "palette" && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
    const all = [...box.querySelectorAll("button, input")].filter(n => !n.hidden);
    if (!all.length) return;
    const at = all.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1);
    e.preventDefault();
    all[(at + all.length) % all.length].focus();
  }
});
send("popupReady");
