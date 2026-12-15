"use strict";
const $ = id => document.getElementById(id);
const send = (cmd, rest = {}) => window.ipc.postMessage(JSON.stringify({ cmd, ...rest }));
const address = $("address"), inner = $("inner");

let state = null, boot = { combos: [], engines: [], services: [], version: "" };
let editing = null, picked = -1, options = [], shownPage = null, dragged = 0, lastLayout = "";
let sources = null, popup = null, closed = { kind: "", at: 0 }, wantFocus = false, clock = 0;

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

function settingsPage() {
  const s = state.settings;
  const custom = make("input", { className: "text", type: "text", value: s.customEngine, placeholder: "https://site.com/?q=%s" });
  custom.onchange = () => change("customEngine", custom.value.trim());
  const refresh = make("button", { className: "plain", textContent: "Обновить списки", type: "button" });
  refresh.onclick = e => { e.preventDefault(); send("filters"); };
  const allowed = s.allowed.map(host => {
    const button = make("button", { className: "plain", textContent: "Снова блокировать" });
    button.onclick = () => change("allowed", state.settings.allowed.filter(h => h !== host));
    return make("li", {}, make("span", { className: "link", textContent: host }), button);
  });
  const parts = [
    sections("settings"),
    make("h1", { textContent: "Настройки" }),
    make("h2", { textContent: "Поиск и ИИ" }),
    setting("Поисковик", choice("engine", [...boot.engines, ["custom", "Свой"]])),
    s.engine === "custom" ? setting("Адрес поиска", custom, "На место %s встанет запрос.") : null,
    setting("ИИ-панель", choice("ai", boot.services), "Открывается по Ctrl+K или кнопкой рядом с расширениями."),
    make("h2", { textContent: "Блокировка рекламы" }),
    setting("Блокировать рекламу и трекеры", toggle("shield")),
    setting("Списки фильтров", refresh, FILTERS[state.filters]),
    allowed.length ? make("h2", { textContent: "Сайты, где реклама разрешена" }) : null,
    allowed.length ? make("ul", { className: "rows" }, ...allowed) : null,
    make("h2", { textContent: "Вкладки и вид" }),
    setting("Усыплять вкладки", choice("sleep", [[1, "через 1 минуту"], [5, "через 5 минут"], [15, "через 15 минут"], [60, "через час"], [0, "никогда"]], Number), "Вкладки со звуком, загрузкой или начатым текстом не засыпают."),
    setting("Возвращать вкладки после запуска", toggle("restore")),
    setting("Тема", choice("theme", [["system", "Как в Windows"], ["light", "Светлая"], ["dark", "Тёмная"]])),
    make("p", { className: "hint", textContent: "Crystal " + boot.version }),
  ];
  inner.replaceChildren(...parts.filter(Boolean));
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
    const { engine, allowed, customEngine } = state.settings;
    const mark = JSON.stringify([engine, allowed, customEngine, state.filters]);
    if (!same || inner.dataset.mark !== mark) settingsPage();
    inner.dataset.mark = mark;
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
function paint() {
  document.documentElement.classList.toggle("dark", isDark());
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
