"use strict";
const $ = id => document.getElementById(id);
const send = (cmd, rest = {}) => window.ipc.postMessage(JSON.stringify({ cmd, ...rest }));
const address = $("address"), drawer = $("drawer"), menu = $("menu"), inner = $("inner");

let state = null, boot = { combos: [], engines: [], services: [], version: "" };
let editing = false, picked = -1, options = [], shownPage = null, dragged = 0, lastLayout = "";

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
const NAMES = { "": "Новая вкладка", "crystal:history": "История", "crystal:bookmarks": "Закладки", "crystal:downloads": "Загрузки", "crystal:settings": "Настройки" };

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
  return make("b", { className: "icon", textContent: internal(tab.url) ? "" : nameOf(tab).slice(0, 1).toUpperCase() });
}

function tabRow(tab) {
  const asleep = !tab.live && !internal(tab.url);
  const row = make("li", { className: "tab", draggable: true, title: nameOf(tab) + (asleep ? "\nСпит, проснётся по клику" : "") });
  row.classList.toggle("active", tab.id === state.active);
  row.classList.toggle("asleep", asleep);
  row.classList.toggle("loading", tab.loading);
  row.append(tabIcon(tab), make("span", { className: "name", textContent: nameOf(tab) }));
  if (tab.playing || tab.muted) {
    const sound = make("button", { title: tab.muted ? "Включить звук" : "Выключить звук" }, glyph(tab.muted ? SILENT : SOUND));
    sound.onmousedown = e => { e.stopPropagation(); send("mute", { id: tab.id }); };
    row.append(sound);
  }
  const shut = make("button", { className: "shut", title: "Закрыть, Ctrl+W" }, glyph(CROSS));
  shut.onmousedown = e => e.stopPropagation();
  shut.onclick = e => { e.stopPropagation(); send("close", { id: tab.id }); };
  row.append(shut);
  row.onmousedown = e => {
    if (e.button === 0) send("activate", { id: tab.id });
    if (e.button === 1) { e.preventDefault(); send("close", { id: tab.id }); }
  };
  row.oncontextmenu = e => { e.preventDefault(); openMenu(e, tab); };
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

let tabsKey = "";
function renderTabs() {
  const list = $("tabs");
  const top = list.scrollTop;
  list.replaceChildren(...state.tabs.map(tabRow));
  list.scrollTop = top;
}

function openMenu(event, tab) {
  const items = [
    ["Дублировать", () => send("duplicate", { id: tab.id })],
    [tab.muted ? "Включить звук" : "Выключить звук", () => send("mute", { id: tab.id })],
    [tab.awake ? "Разрешить сон" : "Не усыплять", () => send("awake", { id: tab.id })],
    ["Закрыть остальные", () => send("closeOthers", { id: tab.id })],
    ["Закрыть", () => send("close", { id: tab.id })],
  ];
  menu.replaceChildren(...items.map(([text, run]) => {
    const item = make("button", { textContent: text });
    item.onclick = () => { menu.hidden = true; run(); };
    return item;
  }));
  menu.hidden = false;
  const width = document.querySelector(".rail").clientWidth;
  menu.style.left = Math.max(4, Math.min(event.clientX, width - menu.offsetWidth - 4)) + "px";
  menu.style.top = Math.min(event.clientY, innerHeight - menu.offsetHeight - 4) + "px";
  menu.firstChild.focus();
}

function closeDrawer() {
  if (!drawer.hidden) {
    drawer.hidden = true;
    layout();
  }
  options = [];
  picked = -1;
}

function stopEditing() {
  editing = false;
  closeDrawer();
  address.value = shownAddress();
}

function shownAddress() {
  const url = state ? current().url : "";
  if (internal(url)) return "";
  try { return decodeURI(url); } catch { return url; }
}

function renderDrawer() {
  $("suggestions").replaceChildren(...options.map((option, i) => {
    const row = make("li", { className: i === picked ? "picked" : "" },
      make("span", { textContent: option.title || option.url }),
      make("span", { textContent: option.note || option.url.replace(/^https?:\/\/(www\.)?/, "") }));
    row.onmousedown = e => { e.preventDefault(); go(option.text || option.url, e.ctrlKey); };
    return row;
  }));
}

function go(text, ai) {
  editing = false;
  closeDrawer();
  address.blur();
  send(ai ? "ask" : "go", { text });
}

address.onfocus = () => { editing = true; address.select(); };
address.onblur = () => setTimeout(() => { if (document.activeElement !== address) stopEditing(); }, 0);
address.oninput = () => {
  if (address.value.trim()) send("suggest", { text: address.value });
  else closeDrawer();
};
address.onkeydown = e => {
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && options.length) {
    e.preventDefault();
    picked = (picked + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
    renderDrawer();
  } else if (e.key === "Escape") {
    stopEditing();
    address.blur();
    send("focusPage");
  } else if (e.key === "Enter") {
    e.preventDefault();
    const option = options[picked];
    const text = !e.ctrlKey && option ? option.text || option.url : address.value;
    if (text.trim()) go(text, e.ctrlKey);
  }
};
$("form").onsubmit = e => e.preventDefault();

$("star").onclick = () => {
  const tab = current();
  if (!internal(tab.url)) send("bookmark", { url: tab.url, title: tab.title });
};
$("reload").onclick = () => send(current().loading ? "stop" : "reload");
$("shield").onclick = () => send("shield");
for (const node of document.querySelectorAll("[data-cmd]")) node.onclick = () => send(node.dataset.cmd);
for (const node of document.querySelectorAll("[data-page]")) {
  const codes = { bookmarks: 0x4F * 8 + 3, history: 0x48 * 8 + 1, downloads: 0x4A * 8 + 1, settings: 0xBC * 8 + 1 };
  node.onclick = () => send("key", { code: codes[node.dataset.page] });
}

addEventListener("mousedown", e => { if (!menu.contains(e.target)) menu.hidden = true; });
addEventListener("blur", () => { menu.hidden = true; });
addEventListener("contextmenu", e => { if (e.target.tagName !== "INPUT") e.preventDefault(); });
addEventListener("keydown", e => {
  if (e.key === "Escape") menu.hidden = true;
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

function listPage(kind, title, empty, extra) {
  const search = make("input", { className: "text", type: "text", placeholder: "Найти" });
  search.setAttribute("aria-label", "Найти");
  search.oninput = () => send("data", { kind, text: search.value });
  const rows = make("ul", { className: "rows", id: "rows" });
  rows.dataset.empty = empty;
  inner.replaceChildren(make("h1", { textContent: title }), make("div", { className: "filter" }, search, extra), rows);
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
    make("h1", { textContent: "Настройки" }),
    make("h2", { textContent: "Поиск и ИИ" }),
    setting("Поисковик", choice("engine", [...boot.engines, ["custom", "Свой"]])),
    s.engine === "custom" ? setting("Адрес поиска", custom, "На место %s встанет запрос.") : null,
    setting("ИИ-панель", choice("ai", boot.services), "Открывается по Ctrl+K."),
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
  if (key === null) return inner.replaceChildren();
  if (url === "crystal:settings") {
    const { engine, allowed, customEngine } = state.settings;
    const mark = JSON.stringify([engine, allowed, customEngine, state.filters]);
    if (!same || inner.dataset.mark !== mark) settingsPage();
    inner.dataset.mark = mark;
  } else if (url === "crystal:downloads") {
    const list = state.downloads.slice().reverse();
    inner.replaceChildren(make("h1", { textContent: "Загрузки" }), list.length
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
  } else if (!same) {
    inner.replaceChildren();
    send("data", { kind: "home", text: "" });
  }
}

const system = matchMedia("(prefers-color-scheme: dark)");
function paint() {
  const theme = state ? state.settings.theme : "system";
  document.documentElement.classList.toggle("dark", theme === "dark" || (theme === "system" && system.matches));
}
system.onchange = paint;

window.crystal = {
  boot(value) { boot = value; },
  focus() { address.focus(); address.select(); },
  state(next) {
    const before = state && state.active + current().url;
    state = next;
    const tab = current();
    paint();
    const key = JSON.stringify([state.active, state.tabs.map(t => [t.id, nameOf(t), t.icon, t.loading, t.playing, t.muted, t.live, t.awake])]);
    if (key !== tabsKey && !dragged) { tabsKey = key; renderTabs(); }
    if (before !== state.active + tab.url) {
      const typing = editing && tab.url === "" && before !== null;
      closeDrawer();
      address.value = shownAddress();
      if (!typing && document.activeElement === address && tab.url !== "") address.blur();
      editing = typing;
      const row = document.querySelector(".tab.active");
      if (row) row.scrollIntoView({ block: "nearest" });
    }
    if (!editing) address.value = shownAddress();
    $("back").disabled = !tab.back;
    $("forward").disabled = !tab.forward;
    $("reload").disabled = internal(tab.url);
    $("reload").classList.toggle("loading", tab.loading);
    $("star").hidden = internal(tab.url);
    $("star").classList.toggle("on", state.bookmarked);
    const shield = $("shield");
    shield.hidden = !state.host;
    shield.disabled = !state.settings.shield;
    shield.classList.toggle("on", state.guarded);
    shield.title = !state.settings.shield ? "Блокировка выключена в настройках"
      : state.guarded ? `Реклама на ${state.host} блокируется. Нажми, чтобы разрешить`
      : `Реклама на ${state.host} разрешена. Нажми, чтобы блокировать`;
    $("blocked").textContent = state.guarded ? tab.blocked : "выкл";
    $("ai").classList.toggle("on", state.ai);
    $("side").hidden = $("grip").hidden = !state.ai;
    const active = state.downloads.filter(d => d.state === "active");
    $("downloads").classList.toggle("busy", active.length > 0);
    const total = active.reduce((sum, d) => sum + Math.max(d.total, 0), 0);
    $("downloads").style.setProperty("--part", total ? active.reduce((sum, d) => sum + d.received, 0) / total : 0.1);
    document.body.classList.toggle("full", state.fullscreen);
    renderPage();
    layout();
  },
  suggest(text, found, search) {
    if (!editing || text !== address.value) return;
    options = [{ text, url: text, title: text, note: search ? "Искать" : "Открыть адрес" }, ...found.slice(0, 5)];
    picked = 0;
    drawer.hidden = false;
    renderDrawer();
    layout();
  },
  data(kind, data) {
    const url = current().url;
    if (kind === "history" && url === "crystal:history") {
      fillRows(data.map(v => link(v, e => send("forget", { url: e.url }), when(v.time))));
    } else if (kind === "bookmarks" && url === "crystal:bookmarks") {
      fillRows(data.map(b => link(b, e => send("bookmark", { url: e.url, title: e.title }))));
    } else if (kind === "home" && url === "") {
      const sites = data.top.map(site => {
        const tile = make("button", { className: "site", title: site.url },
          make("b", { textContent: site.title.slice(0, 1).toUpperCase() }),
          make("span", { textContent: site.title }));
        tile.onclick = e => e.ctrlKey ? send("open", { url: site.url, background: true }) : send("go", { text: site.url });
        return tile;
      });
      inner.replaceChildren(...[
        make("h2", { textContent: "Частые сайты" }),
        sites.length ? make("div", { className: "sites" }, ...sites)
          : make("p", { className: "hint", textContent: "Введи адрес или запрос в строке сверху. Сайты, куда ты заходишь чаще всего, соберутся здесь." }),
        data.bookmarks.length ? make("h2", { textContent: "Последние закладки" }) : null,
        data.bookmarks.length ? make("ul", { className: "rows" }, ...data.bookmarks.map(b => link(b))) : null,
      ].filter(Boolean));
    }
  },
};

try { if (localStorage.side) $("side").style.setProperty("--side", localStorage.side); } catch {}
new ResizeObserver(layout).observe($("slot"));
paint();
send("ready");
