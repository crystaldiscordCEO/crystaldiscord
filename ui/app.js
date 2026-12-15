"use strict";
const $ = id => document.getElementById(id);
const send = (cmd, rest = {}) => window.ipc.postMessage(JSON.stringify({ cmd, ...rest }));
const address = $("address"), inner = $("inner");

let state = null, boot = { combos: [], engines: [], services: [], version: "" };
let editing = null, picked = -1, options = [], shownPage = null, dragged = 0, lastLayout = "";
let sources = null, settingsTab = "look", marksKey = "", popup = null, closed = { kind: "", at: 0 }, wantFocus = false, clock = 0;

function make(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
}

function glyph(path) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  line.setAttribute("d", path);
  svg.append(line);
  return svg;
}

const CROSS = "m4 4 8 8M12 4l-8 8";
const SOUND = "M3 6v4h2.5L9 13V3L5.5 6zM11.5 5.5a4 4 0 0 1 0 5";
const SILENT = "M3 6v4h2.5L9 13V3L5.5 6zM11 6l4 4M15 6l-4 4";
const NAMES = { "": "Новая вкладка", "crystal:welcome": "Добро пожаловать", "crystal:history": "История", "crystal:bookmarks": "Закладки", "crystal:downloads": "Загрузки", "crystal:settings": "Настройки" };

const current = () => state.tabs.find(t => t.id === state.active);
const internal = url => url === "" || url.startsWith("crystal:");
const nameOf = tab => tab.title || NAMES[tab.url] || tab.url;

function layout() {
  const box = node => {
    const r = node.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  };
  const message = { page: box($("slot")), ai: $("side").hidden ? null : box($("side")) };
  const key = JSON.stringify(message);
  if (key !== lastLayout) {
    lastLayout = key;
    send("layout", message);
  }
}

function tabIcon(tab) {
  if (tab.icon && !tab.loading) {
    const image = make("img", { className: "icon", src: tab.icon, alt: "", draggable: false });
    image.onerror = () => image.replaceWith(letter(tab));
    return image;
  }
  return letter(tab);
}

function letter(tab) {
  if (internal(tab.url)) return make("img", { className: "icon", src: "/icon.svg", alt: "", draggable: false });
  return make("b", { className: "icon", textContent: nameOf(tab).slice(0, 1).toUpperCase() });
}

function tabRow(tab) {
  const asleep = !tab.live && !internal(tab.url);
  const row = make("li", { className: "tab", draggable: true, title: nameOf(tab) + (asleep ? "\nСпит, проснётся по клику" : "") });
  row.classList.toggle("pinned", tab.pinned);
  row.classList.toggle("active", tab.id === state.active);
  row.classList.toggle("asleep", asleep);
  row.classList.toggle("loading", tab.loading);
  row.append(tabIcon(tab));
  if (!tab.pinned) row.append(make("span", { className: "name", textContent: nameOf(tab) }));
  if (!tab.pinned && (tab.playing || tab.muted)) {
    const sound = make("button", { title: tab.muted ? "Включить звук" : "Выключить звук" }, glyph(tab.muted ? SILENT : SOUND));
    sound.onmousedown = e => { e.stopPropagation(); send("mute", { id: tab.id }); };
    row.append(sound);
  }
  const shut = make("button", { className: "shut", title: "Закрыть, Ctrl+W" }, glyph(CROSS));
  shut.onmousedown = e => e.stopPropagation();
  shut.onclick = e => { e.stopPropagation(); send("close", { id: tab.id }); };
  if (!tab.pinned) row.append(shut);
  row.onmousedown = e => {
    if (e.button === 0) send("activate", { id: tab.id });
    if (e.button === 1) { e.preventDefault(); send("close", { id: tab.id }); }
  };
  row.oncontextmenu = e => {
    e.preventDefault();
    openPopup("tab", row, 200, () => ({ id: tab.id, pinned: tab.pinned, muted: tab.muted, awake: tab.awake, internal: internal(tab.url) }), true);
  };
  row.ondragstart = e => { dragged = tab.id; e.dataTransfer.effectAllowed = "move"; };
  row.ondragover = e => { if (dragged) { e.preventDefault(); row.classList.add("over"); } };
  row.ondragleave = () => row.classList.remove("over");
  row.ondrop = e => {
    e.preventDefault();
    const from = state.tabs.findIndex(t => t.id === dragged);
    const to = state.tabs.findIndex(t => t.id === tab.id);
    if (from >= 0 && from !== to) send("move", { id: dragged, to: from < to ? to - 1 : to });
    dragged = 0;
  };
  row.ondragend = () => { dragged = 0; renderTabs(); };
  return row;
}

let tabsKey = "", extensionsKey = "";
function renderMarks() {
  const bar = $("marks");
  if (!bar) return;
  const show = state.settings.marksBar && state.bar.length > 0;
  bar.hidden = !show;
  const key = JSON.stringify([show, state.bar]);
  if (key === marksKey) return;
  marksKey = key;
  if (!show) return bar.replaceChildren();
  bar.replaceChildren(...state.bar.slice(0, 40).map(b => {
    const letter = make("b", { textContent: (b.title || b.url).slice(0, 1).toUpperCase() });
    const link = make("a", { href: b.url, title: b.title || b.url }, letter, make("span", { textContent: b.title || b.url }));
    link.onclick = e => { e.preventDefault(); e.ctrlKey ? send("open", { url: b.url, background: true }) : send("go", { text: b.url }); };
    link.onauxclick = e => { if (e.button === 1) { e.preventDefault(); send("open", { url: b.url, background: true }); } };
    return link;
  }));
}
function renderTabs() {
  $("tabs").replaceChildren(...state.tabs.map(tabRow));
}

function openPopup(kind, anchor, width, data, focus) {
  const r = anchor.getBoundingClientRect();
  const x = Math.max(5, Math.min(kind === "tab" || kind === "suggestions" ? r.left : r.right - width, innerWidth - width - 6));
  popup = { kind, anchor, width, data };
  send("popup", { kind, focus, rect: { x, y: r.bottom + 5, w: width, h: 10 }, data: { ...data(), dark: isDark() } });
}

function togglePopup(kind, anchor, width, data) {
  if (closed.kind === kind && performance.now() - closed.at < 250) return;
  openPopup(kind, anchor, width, data, true);
}

function closePopup() {
  if (popup) send("popupClose");
}

function stopEditing() {
  editing = null;
  options = [];
  picked = -1;
  closePopup();
  address.value = shownAddress();
}

function readable(url) {
  try { return decodeURI(url); } catch { return url; }
}

function shownAddress() {
  const url = state ? current().url : "";
  if (internal(url)) return "";
  try { return new URL(url).host.replace(/^www\./, "") || readable(url); } catch { return url; }
}

function showSuggestions() {
  const field = editing.closest(".field");
  openPopup("suggestions", field, field.getBoundingClientRect().width, () => ({ options, picked }), false);
}

function go(text, ai) {
  const input = editing;
  stopEditing();
  if (input) input.blur();
  send(ai ? "ask" : "go", { text });
}

function bindField(input, gem) {
  input.onfocus = () => {
    editing = input;
    if (input === address && !internal(current().url)) input.value = readable(current().url);
    input.select();
  };
  input.onblur = () => setTimeout(() => { if (editing === input && document.activeElement !== input) stopEditing(); }, 150);
  input.oninput = () => {
    if (input.value.trim()) return send("suggest", { text: input.value });
    options = [];
    closePopup();
  };
  input.onkeydown = e => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && options.length) {
      e.preventDefault();
      picked = (picked + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
      showSuggestions();
    } else if (e.key === "Escape") {
      stopEditing();
      input.blur();
      send("focusPage");
    } else if (e.key === "Enter") {
      e.preventDefault();
      const option = options[picked];
      const text = !e.ctrlKey && option ? option.text || option.url : input.value;
      if (text.trim()) go(text, e.ctrlKey);
    }
  };
  gem.onmousedown = e => e.preventDefault();
  gem.onclick = () => go(editing === input ? input.value : "", true);
}
bindField(address, $("askBar"));

$("star").onclick = () => {
  const tab = current();
  if (!internal(tab.url)) send("bookmark", { url: tab.url, title: tab.title });
};
$("reload").onclick = () => send(current().loading ? "stop" : "reload");
$("shield").onclick = () => send("shield");
for (const node of document.querySelectorAll("[data-cmd]")) node.onclick = () => send(node.dataset.cmd);
const CODES = { bookmarks: 0x4F * 8 + 3, history: 0x48 * 8 + 1, downloads: 0x4A * 8 + 1, settings: 0xBC * 8 + 1 };
const openPage = name => send("key", { code: CODES[name] });
$("settings").onclick = () => openPage("settings");
$("downloads").onclick = () => openPage("downloads");
$("models").onclick = () => togglePopup("models", $("models"), 230, () => ({ services: boot.services, current: state.settings.ai, open: state.ai }));
$("extensions").onclick = () => togglePopup("extensions", $("extensions"), 360, () => ({ list: state.extensions, note: state.extensionNote, windows: state.windows }));
$("bar").onmousedown = e => {
  if (e.button !== 0 || e.target.closest("button, .tab, .field")) return;
  send(e.detail === 2 ? "maximize" : "drag");
};
for (const edge of document.querySelectorAll("[data-edge]")) {
  edge.onmousedown = e => { if (e.button === 0) send("resize", { edge: edge.dataset.edge }); };
}
addEventListener("contextmenu", e => { if (e.target.tagName !== "INPUT") e.preventDefault(); });
addEventListener("keydown", e => {
  if (e.key === "Escape" && state && document.body.classList.contains("settings")) {
    send("close", { id: state.active });
    return;
  }
  const code = e.keyCode * 8 + (e.ctrlKey ? 1 : 0) + (e.shiftKey ? 2 : 0) + (e.altKey ? 4 : 0);
  if (boot.combos.includes(code)) {
    e.preventDefault();
    send("key", { code });
  }
});

$("grip").onpointerdown = e => {
  e.target.setPointerCapture(e.pointerId);
  const right = document.querySelector(".stage").getBoundingClientRect().right;
  e.target.onpointermove = move => {
    const width = Math.max(280, Math.min(right - move.clientX, innerWidth * 0.6));
    $("side").style.setProperty("--side", width + "px");
    layout();
  };
  e.target.onpointerup = () => {
    e.target.onpointermove = null;
    try { localStorage.side = $("side").style.getPropertyValue("--side"); } catch {}
  };
};

function link(entry, remove, time) {
  const open = make("button", { className: "link" },
    make("span", { textContent: entry.title || entry.url }),
    make("small", { textContent: entry.url }));
  open.onclick = e => e.ctrlKey ? send("open", { url: entry.url, background: true }) : send("go", { text: entry.url });
  open.onauxclick = e => { if (e.button === 1) send("open", { url: entry.url, background: true }); };
  const row = make("li", {}, open, time ? make("time", { textContent: time }) : null);
  if (remove) {
    const button = make("button", { className: "plain", textContent: "Удалить" });
    button.onclick = () => { remove(entry); row.remove(); };
    row.append(button);
  }
  return row;
}

const when = seconds => new Date(seconds * 1000).toLocaleString("ru", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const size = bytes => bytes < 1048576 ? Math.max(1, Math.round(bytes / 1024)) + " КБ" : (bytes / 1048576).toFixed(1) + " МБ";

function sections(active) {
  const names = { settings: "Настройки", history: "История", bookmarks: "Закладки", downloads: "Загрузки" };
  return make("nav", { className: "sections" }, ...Object.entries(names).map(([key, text]) => {
    const button = make("button", { textContent: text, className: key === active ? "picked" : "" });
    button.onclick = () => send("go", { text: "crystal:" + key });
    return button;
  }));
}

function tick() {
  clearTimeout(clock);
  const face = $("clock");
  if (!face) return;
  const now = new Date();
  face.textContent = now.toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
  const day = now.toLocaleDateString("ru", { weekday: "long", day: "numeric", month: "long" });
  $("date").textContent = day[0].toUpperCase() + day.slice(1);
  clock = setTimeout(tick, 60000 - now % 60000 + 50);
}

const LENS = "M11.2 7a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 0 1 8.4 0zM10.2 10.2l3.3 3.3";
const GEM = "M5 2.5h6l3 4L8 14 2 6.5zM2 6.5h12M5 2.5 8 14l3-11.5";
const CLOCK = "M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM8 5v3.2l2.2 1.5";
const PLUS = "M8 3v10M3 8h10";

function engineButtons(group, options, key) {
  return make("div", { className: "pills" }, ...options.map(([value, text]) => {
    const button = make("button", { className: "pill" + (state.settings[key] === value ? " picked" : ""), textContent: text });
    button.onclick = () => change(key, value);
    return button;
  }));
}

function importRow(src) {
  const marks = make("label", { className: "pick" }, make("input", { type: "checkbox", checked: src.bookmarks > 0, disabled: !src.bookmarks }), `Закладки (${src.bookmarks})`);
  const hist = make("label", { className: "pick" }, make("input", { type: "checkbox", checked: src.history > 0, disabled: !src.history }), `История (${src.history})`);
  const run = make("button", { className: "plain", textContent: "Перенести" });
  run.onclick = () => {
    const bookmarks = marks.querySelector("input").checked;
    const history = hist.querySelector("input").checked;
    if (bookmarks || history) {
      run.textContent = "Переношу...";
      send("import", { id: src.id, name: src.name, bookmarks, history });
    }
  };
  return make("div", { className: "source" }, make("b", { textContent: src.name }), marks, hist, run);
}

function renderSources() {
  const box = $("sources");
  if (!box) return;
  if (sources === null) return box.replaceChildren(make("p", { className: "hint", textContent: "Ищу установленные браузеры..." }));
  if (!sources.length) return box.replaceChildren(make("p", { className: "hint", textContent: "Другие браузеры не найдены. Можно пропустить этот шаг." }));
  box.replaceChildren(...sources.map(importRow));
}

function welcomePage() {
  sources = null;
  const theme = make("div", { className: "block" }, make("h2", { textContent: "Тема" }),
    engineButtons("theme", [["dark", "Тёмная"], ["light", "Светлая"], ["system", "Как в Windows"]], "theme"));
  const engineSel = make("select", {}, ...[...boot.engines].map(([v, t]) => make("option", { value: v, textContent: t })));
  engineSel.value = state.settings.engine;
  engineSel.onchange = () => change("engine", engineSel.value);
  const search = make("div", { className: "block" }, make("h2", { textContent: "Поиск" }), make("div", { className: "setting" }, make("span", { textContent: "Поисковик по умолчанию" }), engineSel));
  const note = make("p", { className: "hint note", id: "welcomeNote" });
  const pass = make("p", { className: "hint", textContent: "Пароли Crystal не переносит: это небезопасно. Храни их в менеджере (Bitwarden, KeePassXC) и поставь его расширением через кнопку расширений." });
  const done = make("button", { className: "big", textContent: "Готово" });
  done.onclick = () => send("finishWelcome");
  inner.replaceChildren(
    make("h1", { textContent: "Добро пожаловать в Crystal" }),
    make("p", { className: "hint", textContent: "Настрой вид и перенеси закладки с историей из браузера, которым пользуешься." }),
    theme, search,
    make("div", { className: "block" }, make("h2", { textContent: "Перенос из другого браузера" }), make("div", { id: "sources" }), pass, note),
    done,
  );
  renderSources();
  send("sources");
}

function homePage() {
  const past = make("button", { className: "past" }, glyph(CLOCK), "История");
  past.onclick = () => openPage("history");
  const input = make("input", { id: "home", type: "text", autocomplete: "off", spellcheck: false, placeholder: "Поиск или адрес" });
  input.setAttribute("aria-label", "Поиск или адрес");
  const gem = make("button", { className: "gem", title: "Спросить ИИ, Ctrl+Enter" }, glyph(GEM));
  bindField(input, gem);
  inner.replaceChildren(past, make("div", { className: "clock", id: "clock" }), make("div", { className: "date", id: "date" }),
    make("div", { className: "field" }, glyph(LENS), input, gem), make("div", { className: "tiles", id: "tiles" }));
  tick();
  send("data", { kind: "home", text: "" });
}

function tileNode(tile) {
  const letterOf = () => tile.title.slice(0, 1).toUpperCase();
  const face = make("button", { className: "face", title: tile.url });
  if (tile.icon) {
    const image = make("img", { src: tile.icon, alt: "" });
    image.onerror = () => image.replaceWith(letterOf());
    face.append(image);
  } else face.append(letterOf());
  face.onclick = e => e.ctrlKey ? send("open", { url: tile.url, background: true }) : send("go", { text: tile.url });
  face.onauxclick = e => { if (e.button === 1) send("open", { url: tile.url, background: true }); };
  const drop = make("button", { className: "drop", title: "Убрать" }, glyph(CROSS));
  drop.onclick = () => send("untile", { url: tile.url });
  return make("div", { className: "tile" }, face, make("span", { textContent: tile.title }), drop);
}

function addTile() {
  const old = document.querySelector(".adder");
  if (old) return old.remove();
  const input = make("input", { className: "text", type: "text", placeholder: "Адрес сайта" });
  const save = make("button", { className: "plain", textContent: "Добавить" });
  const done = () => { if (input.value.trim()) send("tile", { text: input.value }); };
  save.onclick = done;
  input.onkeydown = e => { if (e.key === "Enter") done(); if (e.key === "Escape") form.remove(); };
  const form = make("div", { className: "filter adder" }, input, save);
  inner.append(form);
  input.focus();
}

function listPage(kind, title, empty, extra) {
  const search = make("input", { className: "text", type: "text", placeholder: "Найти" });
  search.setAttribute("aria-label", "Найти");
  search.oninput = () => send("data", { kind, text: search.value });
  const rows = make("ul", { className: "rows", id: "rows" });
  rows.dataset.empty = empty;
  inner.replaceChildren(sections(kind), make("h1", { textContent: title }), make("div", { className: "filter" }, search, extra), rows);
  send("data", { kind, text: "" });
}

function fillRows(nodes) {
  const rows = $("rows");
  if (rows) rows.replaceChildren(...(nodes.length ? nodes : [make("p", { className: "hint", textContent: rows.dataset.empty })]));
}

function downloadRow(item) {
  const notes = {
    active: item.total > 0 ? `${size(item.received)} из ${size(item.total)}` : size(item.received),
    done: size(item.received),
    failed: "Не скачалось",
  };
  const button = make("button", { className: "plain", textContent: item.state === "active" ? "Отменить" : "Показать в папке" });
  button.onclick = () => send(item.state === "active" ? "cancel" : "reveal", { id: item.id });
  return make("li", {},
    make("div", { className: "link" },
      make("span", { textContent: item.name }),
      make("small", { className: item.state === "failed" ? "bad" : "", textContent: notes[item.state] })),
    item.state === "failed" ? null : button);
}

function setting(label, control, hint) {
  const row = make("label", { className: "setting" }, make("span", { textContent: label }), control);
  if (hint) row.append(make("small", { textContent: hint }));
  return row;
}

function change(key, value) {
  send("settings", { value: { ...state.settings, [key]: value } });
}

function choice(key, pairs, cast = String) {
  const select = make("select", {}, ...pairs.map(([value, text]) => make("option", { value, textContent: text })));
  select.value = state.settings[key];
  select.onchange = () => change(key, cast(select.value));
  return select;
}

function toggle(key) {
  const box = make("input", { type: "checkbox", checked: state.settings[key] });
  box.onchange = () => change(key, box.checked);
  return box;
}

const FILTERS = {
  ready: "Списки загружены и обновляются сами.",
  building: "Списки скачиваются.",
  failed: "Списки не скачались. Проверь интернет и нажми «Обновить списки».",
  none: "Списков пока нет.",
};

const ACCENTS = ["#7c7cf0", "#2f74d0", "#30b06a", "#c56a3a", "#e0ad2e", "#e06aa0", "#e9edf1"];
const PRESETS = [
  { id: "grafit", name: "Графит", mode: "dark", accent: "#2f74d0", oled: false, bg: "#191c21", fg: "#3b424b" },
  { id: "bumaga", name: "Бумага", mode: "light", accent: "#2f74d0", oled: false, bg: "#f4f6f8", fg: "#c8ced4" },
  { id: "moh", name: "Мох", mode: "dark", accent: "#30b06a", oled: false, bg: "#111f19", fg: "#2b3c33" },
  { id: "pesok", name: "Песок", mode: "light", accent: "#c56a3a", oled: false, bg: "#f3ece1", fg: "#d9cab4" },
  { id: "pustota", name: "Пустота", mode: "dark", accent: "#e9edf1", oled: true, bg: "#000000", fg: "#232830" },
  { id: "sumerki", name: "Сумерки", mode: "dark", accent: "#9a7cf0", oled: false, bg: "#16131f", fg: "#2e2740" },
];
const ENGINE_NOTE = "Без слежки и персональной выдачи";
const ICONS = {
  look: "M5 2.5h3.2a1.8 1.8 0 1 1 3.6 0H13.5v3.2a1.7 1.7 0 1 0 0 3.3V13.5H3z",
  layout: "M2.5 3.5h11v9h-11zM2.5 7h11M6 7v5.5",
  search: "M6.5 3 7.8 6.7 11.5 8 7.8 9.3 6.5 13 5.2 9.3 1.5 8l3.7-1.3zM12.5 2v3.4M10.8 3.7h3.4",
  memory: "M4 5.5h8v5H4zM6 3.5v2M10 3.5v2M6 10.5v2M10 10.5v2M2 7h2M2 9h2M12 7h2M12 9h2",
  data: "M3 4.5c0-1 2.2-1.8 5-1.8s5 .8 5 1.8-2.2 1.8-5 1.8-5-.8-5-1.8zM3 4.5v7c0 1 2.2 1.8 5 1.8s5-.8 5-1.8v-7",
  ext: "M3 5h3.2a1.8 1.8 0 1 1 3.6 0H12.5v3.2a1.7 1.7 0 1 1 0 3.3V13.5H3z",
  security: "M8 2 3 4v4c0 3 2 5 5 6 3-1 5-3 5-6V4z",
  system: "M2.5 3.5h11v7h-11zM6 13.5h4M8 10.5v3",
  keys: "M2.5 4.5h11v7h-11zM4.5 7h.01M7 7h.01M9.5 7h.01M5 9.5h6",
};
const SECTIONS = [
  ["look", "Внешний вид"], ["layout", "Раскладка"], ["search", "Поиск и ИИ"],
  ["memory", "Память"], ["data", "Данные"], ["ext", "Расширения"],
  ["security", "Безопасность"], ["system", "Система"], ["keys", "Клавиши"],
];

function swt(on, run) {
  const sw = make("div", { className: "switch" + (on ? " on" : ""), role: "switch", tabIndex: 0 });
  sw.setAttribute("aria-checked", String(on));
  const act = () => run(!on);
  sw.onclick = act;
  sw.onkeydown = e => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); act(); } };
  return sw;
}
function seg(options, value, run) {
  return make("div", { className: "seg" }, ...options.map(([v, t]) =>
    Object.assign(make("button", { className: v === value ? "picked" : "", textContent: t }), { onclick: () => run(v) })));
}
function slider(key, min, max, step, unit) {
  const input = make("input", { className: "slider", type: "range", min, max, step, value: state.settings[key] });
  const val = make("span", { className: "val", textContent: state.settings[key] + (unit || "") });
  input.oninput = () => (val.textContent = input.value + (unit || ""));
  input.onchange = () => change(key, Number(input.value));
  return make("div", { className: "control" }, input, val);
}
function srow(label, hint, control) {
  return make("div", { className: "row" },
    make("div", { className: "label" }, make("b", { textContent: label }), hint ? make("small", { textContent: hint }) : null),
    make("div", { className: "control" }, control));
}
function toggleRow(label, hint, key) {
  return srow(label, hint, swt(state.settings[key], v => change(key, v)));
}
function set(patch) {
  send("settings", { value: { ...state.settings, ...patch } });
}

function sectionLook() {
  const presets = make("div", { className: "cards" }, ...PRESETS.map(p => {
    const picked = state.settings.theme === p.mode && state.settings.accent === p.accent && state.settings.oled === p.oled;
    const demo = make("div", { className: "demo", style: `background:${p.bg}` },
      make("i", { style: `width:36%;background:${p.accent}` }),
      make("i", { style: `width:78%;background:${p.fg}` }),
      make("i", { style: `width:58%;background:${p.fg}` }),
      make("span", { className: "dot", style: `background:${p.accent}` }));
    const card = make("button", { className: "theme" + (picked ? " picked" : "") }, demo, make("b", { textContent: p.name }));
    card.onclick = () => set({ theme: p.mode, accent: p.accent, oled: p.oled });
    return card;
  }));
  const swatches = make("div", { className: "swatches" }, ...ACCENTS.map(hex => {
    const dot = make("button", { className: "swatch" + (state.settings.accent === hex ? " picked" : ""), style: `background:${hex}` });
    dot.title = "Акцент";
    dot.onclick = () => change("accent", hex);
    return dot;
  }));
  return [
    make("h1", { textContent: "Внешний вид" }),
    make("p", { className: "lede", textContent: "Тема, акцент и форма. Всё меняется сразу." }),
    make("div", { className: "group", textContent: "ТЕМЫ" }), presets,
    make("div", { className: "group", textContent: "ЦВЕТ" }),
    make("div", { className: "card" },
      srow("Режим", "Как в Windows при «Авто»", seg([["dark", "Тёмный"], ["light", "Светлый"], ["system", "Авто"]], state.settings.theme, v => change("theme", v))),
      srow("Акцент", "Кнопки, ссылки, выделение", swatches),
      toggleRow("Чистый чёрный", "Для OLED-экранов", "oled")),
  ];
}

function sectionLayout() {
  return [
    make("h1", { textContent: "Раскладка" }),
    make("p", { className: "lede", textContent: "Где живут вкладки и сколько воздуха вокруг." }),
    make("div", { className: "group", textContent: "ПАНЕЛЬ" }),
    make("div", { className: "card" },
      srow("Где панель", "Вкладки и адрес у верхнего или нижнего края", seg([["top", "Сверху"], ["bottom", "Снизу"]], state.settings.panel, v => change("panel", v)))),
    make("div", { className: "group", textContent: "ФОРМА" }),
    make("div", { className: "card" },
      srow("Скругления", null, slider("radius", 0, 18, 1, "")),
      srow("Отступы", "0: страница во всё окно", slider("spacing", 0, 16, 1, ""))),
    make("div", { className: "group", textContent: "ЭЛЕМЕНТЫ" }),
    make("div", { className: "card" },
      toggleRow("Кнопки навигации", "Назад, вперёд, обновить", "nav"),
      toggleRow("Кнопка ИИ", "Панель моделей, Ctrl+K", "aiButton"),
      toggleRow("Панель закладок", "Под адресной строкой, когда есть закладки", "marksBar")),
  ];
}

function sectionSearch() {
  const pills = make("div", { className: "pills" }, ...[...boot.engines, ["custom", "Свой адрес"]].map(([id, name]) => {
    const pill = make("button", { className: "pill" + (state.settings.engine === id ? " picked" : "") }, state.settings.engine === id ? glyph("M3.5 8.5 6.5 11.5 12.5 4.5") : null, name);
    pill.onclick = () => change("engine", id);
    return pill;
  }));
  const parts = [
    make("h1", { textContent: "Поиск и ИИ" }),
    make("p", { className: "lede", textContent: "Поисковая система и ИИ-модель сбоку." }),
    make("div", { className: "group", textContent: "ПОИСКОВАЯ СИСТЕМА" }),
    make("div", { className: "card" }, srow("Поисковик", ENGINE_NOTE, pills)),
  ];
  if (state.settings.engine === "custom") {
    const custom = make("input", { className: "text", type: "text", value: state.settings.customEngine, placeholder: "https://site.com/?q=%s", style: "width:320px" });
    custom.onchange = () => change("customEngine", custom.value.trim());
    parts.push(make("div", { className: "card" }, srow("Адрес поиска", "На место %s встанет запрос", custom)));
  }
  const service = make("select", {}, ...boot.services.map(([id, name]) => make("option", { value: id, textContent: name })));
  service.value = state.settings.ai;
  service.onchange = () => change("ai", service.value);
  parts.push(
    make("div", { className: "group", textContent: "ПАНЕЛЬ ИИ" }),
    make("div", { className: "card" },
      srow("Модель", "Открывается по Ctrl+K или кнопкой с искрой", service),
      srow("Ширина панели", "Или потяни за край панели", slider("aiWidth", 300, 720, 10, ""))));
  return parts;
}

function sectionMemory() {
  return [
    make("h1", { textContent: "Память" }),
    make("p", { className: "lede", textContent: "Вкладки засыпают, чтобы не занимать оперативку." }),
    make("div", { className: "card" },
      srow("Усыплять вкладки", "Вкладки со звуком, загрузкой или начатым текстом не засыпают",
        seg([[1, "1 мин"], [5, "5 мин"], [15, "15 мин"], [60, "час"], [0, "никогда"]].map(([v, t]) => [String(v), t]), String(state.settings.sleep), v => change("sleep", Number(v)))),
      toggleRow("Возвращать вкладки после запуска", null, "restore")),
    make("p", { className: "hint", style: "margin-top:16px", textContent: "Под нагрузкой (мало свободной памяти) фоновые вкладки засыпают через минуту." }),
  ];
}

function sectionData() {
  const clearBtn = (text, cmd, extra) => {
    const b = make("button", { className: "plain", textContent: text });
    b.onclick = () => { if (b.dataset.sure) { send(cmd, extra || {}); b.textContent = "Готово"; } else { b.dataset.sure = 1; b.textContent = "Точно?"; } };
    return b;
  };
  return [
    make("h1", { textContent: "Данные" }),
    make("p", { className: "lede", textContent: "История, закладки и данные сайтов хранятся на этом компьютере." }),
    make("div", { className: "card" },
      srow("История", "Открыть раздел истории", Object.assign(make("button", { className: "plain", textContent: "Открыть" }), { onclick: () => send("go", { text: "crystal:history" }) })),
      srow("Очистить историю", null, clearBtn("Очистить", "forgetAll")),
      srow("Очистить закладки", null, clearBtn("Очистить", "forgetBookmarks")),
      srow("Данные сайтов", "Cookie, кэш и вход на сайты", clearBtn("Очистить", "clearSiteData"))),
  ];
}

function sectionExt() {
  const openStore = make("button", { className: "plain", textContent: "Открыть Chrome Web Store" });
  openStore.onclick = () => send("open", { url: "https://chromewebstore.google.com/", background: false });
  const folder = make("button", { className: "plain", textContent: "Загрузить из папки" });
  folder.onclick = () => send("extensionFolder");
  const list = state.extensions.length
    ? make("div", { className: "card" }, ...state.extensions.map(e => {
        const check = swt(e.enabled, v => send("extensionSwitch", { id: e.id, on: v }));
        const remove = make("button", { className: "plain", textContent: "Удалить" });
        remove.onclick = () => { if (remove.dataset.sure) send("extensionRemove", { id: e.id }); else { remove.dataset.sure = 1; remove.textContent = "Точно?"; } };
        return srow(e.name, e.page && e.enabled ? "Есть окно, откроется кнопкой расширений" : null, make("div", { className: "control" }, check, remove));
      }))
    : make("p", { className: "hint", textContent: state.windows ? "Расширений пока нет. Вставь ссылку из магазина в окне кнопки расширений или загрузи из папки." : "Расширения работают только в Windows." });
  return [
    make("h1", { textContent: "Расширения" }),
    make("p", { className: "lede", textContent: "Расширения и менеджеры паролей из магазина Chrome." }),
    make("div", { className: "filter" }, openStore, folder),
    list,
    state.extensionNote ? make("p", { className: "hint", textContent: state.extensionNote }) : null,
  ];
}

function sectionSecurity() {
  const allowed = state.settings.allowed.map(host => {
    const btn = make("button", { className: "plain", textContent: "Снова блокировать" });
    btn.onclick = () => change("allowed", state.settings.allowed.filter(h => h !== host));
    return srow(host, null, btn);
  });
  const refresh = make("button", { className: "plain", textContent: "Обновить списки" });
  refresh.onclick = () => send("filters");
  return [
    make("h1", { textContent: "Безопасность" }),
    make("p", { className: "lede", textContent: "Блокировка рекламы и трекеров по EasyList, EasyPrivacy и RuAdList." }),
    make("div", { className: "card" },
      toggleRow("Блокировать рекламу и трекеры", null, "shield"),
      srow("Списки фильтров", FILTERS[state.filters], refresh)),
    allowed.length ? make("div", { className: "group", textContent: "РЕКЛАМА РАЗРЕШЕНА НА САЙТАХ" }) : null,
    allowed.length ? make("div", { className: "card" }, ...allowed) : null,
  ];
}

function sectionSystem() {
  return [
    make("h1", { textContent: "Система" }),
    make("p", { className: "lede", textContent: "О браузере и файлах." }),
    make("div", { className: "card" },
      srow("Версия", null, make("span", { className: "val", textContent: "Crystal " + boot.version })),
      srow("Движок", "Страницы рисует системный WebView2", make("span", { className: "val", textContent: "WebView2" })),
      srow("Данные", "Папка профиля", make("span", { className: "val", textContent: "%LOCALAPPDATA%\\Crystal" }))),
    make("p", { className: "hint", style: "margin-top:16px", textContent: "Браузером по умолчанию Crystal пока не становится автоматически, выбери его в параметрах Windows." }),
  ];
}

function sectionKeys() {
  const rows = [
    ["Открыть, закрыть, вернуть вкладку", ["Ctrl+T", "Ctrl+W", "Ctrl+Shift+T"]],
    ["Переключить вкладку", ["Ctrl+Tab", "Ctrl+1..9"]],
    ["Адресная строка", ["Ctrl+L"]],
    ["Спросить ИИ из адреса", ["Ctrl+Enter"]],
    ["Панель ИИ-модели", ["Ctrl+K"]],
    ["Закладка, все закладки", ["Ctrl+D", "Ctrl+Shift+O"]],
    ["История, загрузки", ["Ctrl+H", "Ctrl+J"]],
    ["Звук вкладки", ["Ctrl+M"]],
    ["Поиск, печать", ["Ctrl+F", "Ctrl+P"]],
    ["Обновить, весь экран, инструменты", ["F5", "F11", "F12"]],
  ];
  const table = make("table", { className: "kbd-table" }, ...rows.map(([text, keys]) =>
    make("tr", {}, make("td", { textContent: text }), make("td", {}, ...keys.map(k => make("kbd", { textContent: k }))))));
  return [make("h1", { textContent: "Клавиши" }), make("p", { className: "lede", textContent: "Горячие клавиши Crystal." }), make("div", { className: "card", style: "padding:6px 18px" }, table)];
}

const RENDERERS = { look: sectionLook, layout: sectionLayout, search: sectionSearch, memory: sectionMemory, data: sectionData, ext: sectionExt, security: sectionSecurity, system: sectionSystem, keys: sectionKeys };

function fillSection() {
  const body = $("cfgbody");
  if (!body) return;
  const top = body.scrollTop;
  body.replaceChildren(make("button", { className: "close", title: "Закрыть, Esc" }, glyph(CROSS)), ...RENDERERS[settingsTab]().filter(Boolean));
  body.querySelector(".close").onclick = () => send("close", { id: state.active });
  body.scrollTop = top;
  for (const b of document.querySelectorAll(".config .nav > button[data-sec]")) b.classList.toggle("picked", b.dataset.sec === settingsTab);
}

function settingsPage() {
  const nav = make("aside", { className: "nav" });
  const search = make("input", { className: "navsearch text", type: "text", placeholder: "Найти настройку", "aria-label": "Найти настройку" });
  const buttons = SECTIONS.map(([id, name]) => {
    const b = make("button", { "data-sec": id, className: id === settingsTab ? "picked" : "" }, glyph(ICONS[id]), make("span", { textContent: name }));
    b.onclick = () => { settingsTab = id; fillSection(); };
    return b;
  });
  search.oninput = () => {
    const q = search.value.toLowerCase();
    buttons.forEach(b => (b.hidden = q && !b.textContent.toLowerCase().includes(q)));
  };
  nav.append(
    make("div", { className: "brand" }, make("img", { src: "/icon.svg", alt: "" }), make("div", {}, make("b", { textContent: "Настройки" }), make("small", { textContent: "Crystal" }))),
    search, ...buttons,
    make("div", { className: "foot" }, make("kbd", { textContent: "Esc" }), "закрыть"));
  inner.replaceChildren(make("div", { className: "config" }, nav, make("section", { className: "body", id: "cfgbody" })));
  fillSection();
}

function renderPage() {
  const url = current().url;
  const key = internal(url) ? state.active + url : null;
  const same = key === shownPage;
  shownPage = key;
  inner.classList.toggle("home", url === "");
  if (key === null) return inner.replaceChildren();
  if (url === "crystal:welcome") {
    if (!same) welcomePage();
    const note = $("welcomeNote");
    if (note) note.textContent = state.welcomeNote || "";
  } else if (url === "crystal:settings") {
    const mark = JSON.stringify([state.settings, state.filters, state.extensions, state.extensionNote]);
    if (!same) { settingsPage(); inner.dataset.mark = mark; }
    else if (inner.dataset.mark !== mark) { fillSection(); inner.dataset.mark = mark; }
  } else if (url === "crystal:downloads") {
    const list = state.downloads.slice().reverse();
    inner.replaceChildren(sections("downloads"), make("h1", { textContent: "Загрузки" }), list.length
      ? make("ul", { className: "rows" }, ...list.map(downloadRow))
      : make("p", { className: "hint", textContent: "Здесь появятся файлы, скачанные в этом сеансе." }));
  } else if (!same && url === "crystal:history") {
    const clear = make("button", { className: "plain", textContent: "Очистить историю" });
    clear.onclick = () => {
      if (clear.dataset.sure) { send("forgetAll"); fillRows([]); delete clear.dataset.sure; clear.textContent = "Очистить историю"; }
      else { clear.dataset.sure = 1; clear.textContent = "Точно очистить?"; }
    };
    listPage("history", "История", "Здесь ничего нет.", clear);
  } else if (!same && url === "crystal:bookmarks") {
    listPage("bookmarks", "Закладки", "Закладок нет. Открой сайт и нажми Ctrl+D.");
  } else if (url === "") {
    const mark = JSON.stringify([state.settings.tiles, state.settings.hidden]);
    if (!same) homePage();
    else if (inner.dataset.tiles !== mark) {
      const adder = document.querySelector(".adder");
      if (adder) adder.remove();
      send("data", { kind: "home", text: "" });
    }
    inner.dataset.tiles = mark;
  }
}

const system = matchMedia("(prefers-color-scheme: dark)");
function isDark() {
  const theme = state ? state.settings.theme : "dark";
  return theme === "dark" || (theme === "system" && system.matches);
}
function applyVars() {
  const root = document.documentElement.style;
  const s = state ? state.settings : null;
  if (!s) return;
  if (s.accent) root.setProperty("--flash", s.accent); else root.removeProperty("--flash");
  root.setProperty("--radius", (s.radius ?? 10) + "px");
  root.setProperty("--pad", (s.spacing ?? 6) + "px");
  document.documentElement.classList.toggle("oled", !!s.oled);
  document.body.classList.toggle("bottom", s.panel === "bottom");
}
function paint() {
  document.documentElement.classList.toggle("dark", isDark());
  applyVars();
}
function focusField() {
  wantFocus = false;
  const input = $("home") || address;
  input.focus();
  input.select();
}
system.onchange = paint;

window.crystal = {
  boot(value) { boot = value; },
  focus() {
    wantFocus = true;
    setTimeout(() => { if (wantFocus && state) focusField(); }, 60);
  },
  popupClosed() {
    if (popup) closed = { kind: popup.kind, at: performance.now() };
    popup = null;
  },
  state(next) {
    const before = state && state.active + current().url;
    state = next;
    const tab = current();
    paint();
    const key = JSON.stringify([state.active, state.tabs.map(t => [t.id, nameOf(t), t.icon, t.loading, t.playing, t.muted, t.live, t.awake, t.pinned])]);
    if (key !== tabsKey && !dragged) { tabsKey = key; renderTabs(); }
    if (before !== state.active + tab.url) {
      if (document.activeElement === address) address.blur();
      stopEditing();
      const row = document.querySelector(".tab.active");
      if (row) row.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    if (editing !== address) address.value = shownAddress();
    $("back").disabled = !tab.back;
    $("forward").disabled = !tab.forward;
    $("reload").disabled = internal(tab.url);
    $("reload").classList.toggle("loading", tab.loading);
    $("star").hidden = internal(tab.url);
    $("star").classList.toggle("on", state.bookmarked);
    const shield = $("shield");
    shield.hidden = !state.host;
    $("lens").hidden = !!state.host;
    shield.disabled = !state.settings.shield;
    shield.classList.toggle("on", state.guarded);
    shield.title = !state.settings.shield ? "Блокировка выключена в настройках"
      : state.guarded ? `Реклама на ${state.host} блокируется. Нажми, чтобы разрешить`
      : `Реклама на ${state.host} разрешена. Нажми, чтобы блокировать`;
    $("blocked").textContent = state.guarded ? tab.blocked : "выкл";
    $("models").classList.toggle("on", state.ai);
    const extensions = JSON.stringify([state.extensions, state.extensionNote]);
    if (extensions !== extensionsKey) {
      extensionsKey = extensions;
      if (popup && popup.kind === "extensions") openPopup(popup.kind, popup.anchor, popup.width, popup.data, false);
    }
    document.body.classList.toggle("settings", current().url === "crystal:settings");
    $("back").hidden = $("forward").hidden = $("reload").hidden = !state.settings.nav;
    $("models").hidden = !state.settings.aiButton;
    renderMarks();
    document.body.classList.toggle("maximized", state.maximized);
    $("maximize").title = state.maximized ? "Свернуть в окно" : "Развернуть";
    $("downloads").hidden = !state.downloads.length;
    $("side").hidden = $("grip").hidden = !state.ai;
    const active = state.downloads.filter(d => d.state === "active");
    $("downloads").classList.toggle("busy", active.length > 0);
    document.body.classList.toggle("full", state.fullscreen);
    renderPage();
    layout();
    if (wantFocus) focusField();
  },
  sources(list) {
    sources = list;
    renderSources();
  },
  suggest(text, found, search) {
    if (!editing || text !== editing.value) return;
    options = [{ text, url: text, title: text, note: search ? "Искать" : "Открыть адрес" }, ...found.slice(0, 5)];
    picked = 0;
    showSuggestions();
  },
  data(kind, data) {
    const url = current().url;
    if (kind === "history" && url === "crystal:history") {
      fillRows(data.map(v => link(v, e => send("forget", { url: e.url }), when(v.time))));
    } else if (kind === "bookmarks" && url === "crystal:bookmarks") {
      fillRows(data.map(b => link(b, e => send("bookmark", { url: e.url, title: e.title }))));
    } else if (kind === "home" && $("tiles")) {
      const add = make("button", { className: "face add", title: "Добавить сайт" }, glyph(PLUS));
      add.onclick = addTile;
      $("tiles").replaceChildren(...data.tiles.map(tileNode), make("div", { className: "tile" }, add, make("span", { textContent: "Добавить" })));
    }
  },
};

try { if (localStorage.side) $("side").style.setProperty("--side", localStorage.side); } catch {}
new ResizeObserver(layout).observe($("slot"));
paint();
send("ready");
