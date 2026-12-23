"use strict";
const $ = id => document.getElementById(id);
const send = (cmd, rest = {}) => window.ipc.postMessage(JSON.stringify({ cmd, ...rest }));
addEventListener("error", e => send("log", { text: `${e.message} ${e.filename || ""}:${e.lineno || 0}` }));
addEventListener("unhandledrejection", e => send("log", { text: String(e.reason) }));
const address = $("address"), inner = $("inner");

let state = null, boot = { combos: [], engines: [], services: [], version: "" };
let editing = null, picked = -1, options = [], lookup = null, shownPage = null, dragged = 0, lastLayout = "";
let sources = null, settingsTab = "look", popup = null, closed = { kind: "", at: 0 }, wantFocus = false, clock = 0;
let tabsKey = "", marksKey = "", extensionsKey = "", vpnPopupKey = "", vpnDraft = "", vpnHad = false;
let preview = {}, currentVars = {}, lastCss = null, cssRev = 0;
let toastId = 0, toastTimer = 0, peekTimer = 0;
let notesData = null, notesTab = "site", notesHost = null, notesTimer = 0;
let installingExt = "";

const MANAGERS = [
  { id: "nngceckbapebfimnlniiiahkandclblb", name: "Bitwarden", note: "Открытый код, бесплатно, синхронизация между устройствами" },
  { id: "ghmbeldphafepmbegfdlkpapadhbakde", name: "Proton Pass", note: "От Proton, открытый код, бесплатно" },
];
const PICKS = [
  { id: "eimadpbcbfnmbkopoojfekhnkhdbieeh", name: "Dark Reader", note: "Тёмная тема для любого сайта, с настройкой яркости и контраста" },
  { id: "mnjggcdmjocbbbhaepdhchncahnbgone", name: "SponsorBlock", note: "Пропускает рекламные вставки блогеров и заставки в роликах YouTube" },
  { id: "gebbhagfogifgggkldgodflihgfeippi", name: "Return YouTube Dislike", note: "Возвращает счётчик дизлайков под видео на YouTube" },
];

function managerCard(list = MANAGERS, title = "Менеджеры паролей") {
  if (!state.windows) {
    return make("div", { className: "card" }, srow(title, "Расширения работают только в Windows", make("span")));
  }
  const busy = state.extensionNote === "Скачивается";
  const rows = list.map(m => {
    const has = state.extensions.some(e => e.id === m.id);
    let text = "Установить", disabled = false, accent = true;
    if (has) { text = "Установлено"; disabled = true; accent = false; }
    else if (busy && installingExt === m.id) { text = "Ставится…"; disabled = true; accent = false; }
    else if (busy) disabled = true;
    const btn = make("button", { className: "plain" + (accent ? " accent" : ""), textContent: text, disabled });
    btn.onclick = () => { installingExt = m.id; send("extensionAdd", { link: m.id }); };
    return srow(m.name, m.note, btn);
  });
  return make("div", { className: "card" }, ...rows);
}
const importChoices = {};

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
const CHECK = "M3.5 8.5 6.5 11.5 12.5 4.5";
const SOUND = "M3 6v4h2.5L9 13V3L5.5 6zM11.5 5.5a4 4 0 0 1 0 5";
const SILENT = "M3 6v4h2.5L9 13V3L5.5 6zM11 6l4 4M15 6l-4 4";
const LENS = "M11.2 7a4.2 4.2 0 1 1-8.4 0 4.2 4.2 0 0 1 8.4 0zM10.2 10.2l3.3 3.3";
const GEM = "M5 2.5h6l3 4L8 14 2 6.5zM2 6.5h12M5 2.5 8 14l3-11.5";
const MASK = "M2 7.5h12M4 7.5l1.3-4h5.4l1.3 4M3.6 11.2a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0-3.8 0zM8.6 11.2a1.9 1.9 0 1 0 3.8 0a1.9 1.9 0 1 0-3.8 0zM7.4 11.2h1.2";
const CLOCK = "M13.5 8a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM8 5v3.2l2.2 1.5";
const PLUS = "M8 3v10M3 8h10";
const NAMES = { "": "Новая вкладка", "crystal:welcome": "Добро пожаловать", "crystal:history": "История", "crystal:bookmarks": "Закладки", "crystal:downloads": "Загрузки", "crystal:settings": "Настройки" };

const current = () => state.tabs.find(t => t.id === state.active) || state.tabs[0];
const internal = url => url === "" || url.startsWith("crystal:");
const armored = url => url.startsWith("chrome-extension://nmaofjcghjjdkblkohopjoeffnblkjcl/");
const nameOf = tab => tab.title || NAMES[tab.url] || tab.url;
const motion = () => state ? look().motion : true;
const zen = () => document.body.classList.contains("zen");

const FONT_STACKS = {
  system: '"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif',
  segoe: '"Segoe UI", system-ui, sans-serif',
  bahnschrift: 'Bahnschrift, "Segoe UI", system-ui, sans-serif',
  georgia: 'Georgia, "Times New Roman", serif',
  trebuchet: '"Trebuchet MS", "Segoe UI", sans-serif',
  consolas: 'Consolas, "Cascadia Mono", monospace',
};

const INCOGNITO_LOOK = { theme: "dark", sat: 0, hue: 0, accent: "#e9e9e9", oled: false, backdrop: "none", textColor: "", tabColor: "", fieldColor: "" };

function look() {
  return state && state.private ? { ...state.settings, ...preview, ...INCOGNITO_LOOK } : { ...state.settings, ...preview };
}

const systemDark = matchMedia("(prefers-color-scheme: dark)");
function isDark() {
  const theme = state ? look().theme : "dark";
  return theme === "dark" || (theme === "system" && systemDark.matches);
}

function hexRgb(hex) {
  let digits = String(hex || "#000").slice(1);
  if (digits.length === 3) digits = [...digits].map(c => c + c).join("");
  const n = parseInt(digits, 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function onColor(hex) {
  const lin = c => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
  const [r, g, b] = hexRgb(hex);
  return .2126 * lin(r) + .7152 * lin(g) + .0722 * lin(b) > .42 ? "#0b0d10" : "#ffffff";
}

function rgba(hex, alpha) {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const hsl = (h, s, l) => `hsl(${h} ${Math.max(0, Math.min(100, s)).toFixed(1)}% ${l}%)`;

function backdrop(s, shell) {
  if (s.backdrop === "color") return s.backdropColor;
  if (s.backdrop === "gradient") return `linear-gradient(135deg, ${s.backdropColor}, ${s.backdropColor2})`;
  if (s.backdrop === "image" && s.wallpaperType) {
    const tint = `color-mix(in srgb, ${shell} ${s.wallDim}%, transparent)`;
    return `linear-gradient(${tint}, ${tint}) fixed, url("/wallpaper?v=${s.wallpaperRev}") center / cover no-repeat fixed, ${shell}`;
  }
  return shell;
}

function computeVars(s, dark) {
  const h = s.hue, k = s.sat;
  const v = dark ? {
    "--shell": hsl(h, k * .8, 3.5), "--page": hsl(h, k, 6), "--lift": hsl(h, k, 10), "--hover": hsl(h, k, 15),
    "--edge": hsl(h, k * .9, 21), "--ink": hsl(h, Math.min(k, 12), 94), "--mute": hsl(h, k * .5 + 6, 62),
    "--shadow": "0, 0, 0", "--shine": "255, 255, 255",
  } : {
    "--shell": hsl(h, k, 88), "--page": hsl(h, k * .6, 97.5), "--lift": hsl(h, k * .4, 100), "--hover": hsl(h, k, 83),
    "--edge": hsl(h, k, 76), "--ink": hsl(h, 25, 11), "--mute": hsl(h, 10, 38),
    "--shadow": "30, 40, 55", "--shine": "255, 255, 255",
  };
  if (dark && s.oled) Object.assign(v, { "--shell": "#000", "--page": "#000", "--lift": hsl(h, k, 6), "--hover": hsl(h, k, 11), "--edge": hsl(h, k * .9, 17) });
  const accent = s.accent || (dark ? "#6ea8ff" : "#1f62c9");
  v["--flash"] = accent;
  v["--on-flash"] = onColor(accent);
  v["--glow"] = rgba(accent, dark ? .18 : .14);
  if (s.textColor) v["--ink"] = s.textColor;
  v["--tab"] = s.tabColor || v["--hover"];
  v["--tab-ink"] = s.tabColor ? onColor(s.tabColor) : v["--ink"];
  v["--field"] = s.fieldColor || v["--lift"];
  v["--field-ink"] = s.fieldColor ? onColor(s.fieldColor) : v["--ink"];
  v["--radius"] = s.radius + "px";
  v["--pad"] = s.spacing + "px";
  v["--depth"] = String(s.depth / 10);
  v["--font"] = FONT_STACKS[s.font] || FONT_STACKS.system;
  v["--size"] = s.fontSize + "px";
  v["--backdrop"] = backdrop(s, v["--shell"]);
  return v;
}

function applyLook() {
  if (!state) return;
  const s = look();
  const dark = isDark();
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.classList.toggle("light", !dark);
  currentVars = computeVars(s, dark);
  for (const [name, value] of Object.entries(currentVars)) root.style.setProperty(name, value);
  const art = s.backdrop === "gradient" || s.backdrop === "color" || (s.backdrop === "image" && !!s.wallpaperType);
  document.body.classList.toggle("art", art);
  document.body.classList.toggle("wallhome", art && s.wallHome);
  document.body.classList.toggle("bottom", s.panel === "bottom");
  document.body.classList.toggle("calm", !s.motion);
  $("side").style.setProperty("--side", s.aiWidth + "px");
  if (state.settings.css !== lastCss) {
    lastCss = state.settings.css;
    $("usercss").href = "/user.css?v=" + (++cssRev);
  }
}
systemDark.onchange = applyLook;

function layout() {
  const box = node => {
    const r = node.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  };
  const message = { page: box($("slot")), ai: state && state.ai && !$("side").hidden ? box($("side")) : null };
  const key = JSON.stringify(message);
  if (key !== lastLayout) {
    lastLayout = key;
    send("layout", message);
  }
}

function letter(tab) {
  if (internal(tab.url)) return make("img", { className: "icon", src: "/icon.svg", alt: "", draggable: false });
  return make("b", { className: "icon", textContent: nameOf(tab).slice(0, 1).toUpperCase() });
}

function tabIcon(tab) {
  if (tab.icon && !tab.loading) {
    const image = make("img", { className: "icon", src: tab.icon, alt: "", draggable: false });
    image.onerror = () => image.replaceWith(letter(tab));
    return image;
  }
  return letter(tab);
}

const rows = new Map();
let firstTabs = true;

function closeTab(id) {
  send("close", { id });
}

function iconKey(tab) {
  return [tab.icon, tab.loading, internal(tab.url), nameOf(tab).slice(0, 1)].join("|");
}

function buildRow(id) {
  const get = () => state.tabs.find(t => t.id === id);
  const row = make("li", { className: "tab", draggable: true });
  const name = make("span", { className: "name" });
  const sound = make("button", { className: "sound" });
  sound.onmousedown = e => { e.stopPropagation(); send("mute", { id }); };
  const shut = make("button", { className: "shut", title: "Закрыть, Ctrl+W" }, glyph(CROSS));
  shut.onmousedown = e => e.stopPropagation();
  shut.onclick = e => { e.stopPropagation(); closeTab(id); };
  row.append(make("span", { className: "ic" }), name, sound, shut, make("i", { className: "dot" }));
  row.onmousedown = e => {
    if (e.button === 0) send("activate", { id });
    if (e.button === 1) { e.preventDefault(); closeTab(id); }
  };
  row.oncontextmenu = e => {
    e.preventDefault();
    const tab = get();
    if (tab) openPopup("tab", row, 270, () => ({ id, pinned: tab.pinned, muted: tab.muted, awake: tab.awake, internal: internal(tab.url), title: nameOf(tab), url: tab.url, icon: tab.icon || "", active: id === state.active, incognito: !!state.private }), true);
  };
  row.ondragstart = e => { dragged = id; e.dataTransfer.effectAllowed = "move"; };
  row.ondragover = e => { if (dragged) { e.preventDefault(); row.classList.add("over"); } };
  row.ondragleave = () => row.classList.remove("over");
  row.ondrop = e => {
    e.preventDefault();
    row.classList.remove("over");
    const from = state.tabs.findIndex(t => t.id === dragged);
    const to = state.tabs.findIndex(t => t.id === id);
    if (from >= 0 && from !== to) send("move", { id: dragged, to: from < to ? to - 1 : to });
    dragged = 0;
  };
  row.ondragend = () => { dragged = 0; tabsKey = ""; renderTabs(); };
  return row;
}

function updateRow(row, tab) {
  const asleep = !tab.live && !internal(tab.url);
  row.title = nameOf(tab) + (asleep ? "\nСпит, проснётся по клику" : "");
  row.classList.toggle("pinned", tab.pinned);
  row.classList.toggle("active", tab.id === state.active);
  row.classList.toggle("asleep", asleep);
  row.classList.toggle("loading", tab.loading);
  row.classList.toggle("playing", tab.playing && !tab.muted);
  const key = iconKey(tab);
  if (row.dataset.icon !== key) {
    row.dataset.icon = key;
    row.firstChild.replaceChildren(tabIcon(tab));
  }
  const name = row.children[1];
  if (name.textContent !== nameOf(tab)) name.textContent = nameOf(tab);
  const sound = row.children[2];
  const audio = tab.playing || tab.muted;
  sound.hidden = !audio;
  const look = tab.muted ? "muted" : "playing";
  if (audio && sound.dataset.look !== look) {
    sound.dataset.look = look;
    sound.title = tab.muted ? "Включить звук" : "Выключить звук";
    sound.replaceChildren(glyph(tab.muted ? SILENT : SOUND));
  }
}

function renderTabs() {
  const list = $("tabs");
  list.classList.toggle("compact", state.settings.tabStyle === "compact");
  const live = new Set(state.tabs.map(t => t.id));
  for (const [id, row] of rows) {
    if (live.has(id)) continue;
    rows.delete(id);
    if (motion()) {
      row.classList.add("gone");
      setTimeout(() => row.remove(), 360);
    } else row.remove();
  }
  let previous = null;
  for (const tab of state.tabs) {
    let row = rows.get(tab.id);
    const fresh = !row;
    if (fresh) {
      row = buildRow(tab.id);
      rows.set(tab.id, row);
      if (!firstTabs && motion()) row.classList.add("born");
    }
    updateRow(row, tab);
    let anchor = previous ? previous.nextSibling : list.firstChild;
    while (anchor && anchor.classList.contains("gone")) anchor = anchor.nextSibling;
    if (row !== anchor) list.insertBefore(row, anchor);
    if (fresh && row.classList.contains("born")) requestAnimationFrame(() => requestAnimationFrame(() => row.classList.remove("born")));
    previous = row;
  }
  firstTabs = false;
}

function renderMarks() {
  const bar = $("marks");
  const show = state.settings.marksBar && state.bar.length > 0;
  bar.hidden = !show;
  const key = JSON.stringify([show, state.bar]);
  if (key === marksKey) return;
  marksKey = key;
  if (!show) return bar.replaceChildren();
  bar.replaceChildren(...state.bar.slice(0, 40).map(b => {
    const link = make("a", { href: b.url, title: b.title || b.url },
      make("b", { textContent: (b.title || b.url).replace(/^https?:\/\/(www\.)?/, "").slice(0, 1).toUpperCase() }),
      make("span", { textContent: b.title || b.url }));
    link.onclick = e => { e.preventDefault(); e.ctrlKey ? send("open", { url: b.url, background: true }) : send("go", { text: b.url }); };
    link.onauxclick = e => { if (e.button === 1) { e.preventDefault(); send("open", { url: b.url, background: true }); } };
    return link;
  }));
}

function openPopup(kind, anchor, width, data, focus) {
  const r = anchor.getBoundingClientRect();
  let x, y = r.bottom + 6;
  if (kind === "palette") {
    x = r.left + (r.width - width) / 2;
    y = r.top + 56;
  } else if (kind === "tab" || kind === "suggestions") x = r.left;
  else x = r.right - width;
  x = Math.max(6, Math.min(x, innerWidth - width - 6));
  popup = { kind, anchor, width, data };
  send("popup", { kind, focus, rect: { x, y, w: width, h: 10 }, data: { ...data(), dark: isDark(), vars: currentVars, calm: !motion() } });
}

function togglePopup(kind, anchor, width, data) {
  if (popup && popup.kind === kind) return closePopup();
  if (closed.kind === kind && performance.now() - closed.at < 250) return;
  openPopup(kind, anchor, width, data, true);
}

function closePopup() {
  if (popup) send("popupClose");
}

function openPalette() {
  if (popup && popup.kind === "palette") return closePopup();
  openPopup("palette", $("slot"), Math.min(620, innerWidth - 40), () => ({}), true);
}

let seenDownloads = null, downloadsTimer = 0, downloadsShown = "", finTimer = 0;
const dlStates = new Map(), justDone = new Map();

function downloadsData() {
  const now = Date.now();
  const fresh = [...justDone].filter(([, at]) => now - at < 5000).map(([id]) => id);
  return { list: state.downloads.slice(-4).reverse(), fresh, again: !!(popup && popup.kind === "downloads") };
}

function trackDownloads() {
  const first = dlStates.size === 0 && seenDownloads === null;
  let finished = false;
  for (const d of state.downloads) {
    const was = dlStates.get(d.id);
    if (d.state === "done" && was !== "done" && !(first && was === undefined)) { justDone.set(d.id, Date.now()); finished = true; }
    dlStates.set(d.id, d.state);
  }
  const active = state.downloads.filter(d => d.state === "active");
  const sum = active.reduce((a, d) => [a[0] + Math.max(0, d.received), a[1] + Math.max(0, d.total)], [0, 0]);
  const button = $("downloads");
  button.style.setProperty("--p", active.length ? (sum[1] > 0 ? Math.min(100, sum[0] / sum[1] * 100).toFixed(1) : 25) : 0);
  if (finished && !active.length) {
    button.classList.remove("fin");
    void button.offsetWidth;
    button.classList.add("fin");
    clearTimeout(finTimer);
    finTimer = setTimeout(() => button.classList.remove("fin"), 1600);
  }
}

function watchDownloads() {
  const list = state.downloads;
  if (seenDownloads === null) {
    seenDownloads = new Set(list.map(d => d.id));
    return;
  }
  const fresh = list.some(d => !seenDownloads.has(d.id) && !d.native);
  list.forEach(d => seenDownloads.add(d.id));
  const open = popup && popup.kind === "downloads";
  if (!fresh && !open) return;
  if (fresh && !open && (state.fullscreen || document.body.classList.contains("zen"))) return;
  const shown = JSON.stringify(list.slice(-4));
  if (shown !== downloadsShown || fresh) {
    downloadsShown = shown;
    const auto = fresh && !open ? true : popup.auto;
    openPopup("downloads", $("downloads"), 390, downloadsData, false);
    popup.auto = auto;
  }
  clearTimeout(downloadsTimer);
  if (popup.auto && !list.some(d => d.state === "active")) {
    downloadsTimer = setTimeout(() => { if (popup && popup.kind === "downloads" && popup.auto) closePopup(); }, 10000);
  }
}

function stopEditing() {
  editing = null;
  lookup = null;
  options = [];
  picked = -1;
  if (popup && popup.kind === "suggestions") closePopup();
  address.value = shownAddress();
}

function readable(url) {
  try { return decodeURI(url); } catch { return url; }
}

function shownAddress() {
  const url = state ? current().url : "";
  if (internal(url)) return "";
  if (armored(url)) return "Crystal Shield";
  try { return new URL(url).host.replace(/^www\./, "") || readable(url); } catch { return url; }
}

function buildOptions() {
  const { text, found, search, remote } = lookup;
  const typed = { text, url: text, title: text, note: search ? "Искать" : "Открыть адрес", typed: true, address: !search };
  const phrases = remote.slice(0, 5).map(p => ({ text: p, url: p, title: p, search: true }));
  options = [typed, ...phrases, ...found.slice(0, phrases.length ? 3 : 5)];
  picked = Math.min(picked, options.length - 1);
  showSuggestions();
}

function showSuggestions() {
  const field = editing.closest(".field");
  const again = !!(popup && popup.kind === "suggestions");
  openPopup("suggestions", field, field.getBoundingClientRect().width, () => ({ options, picked, again }), false);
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
    hideToast(true);
    if (input === address && !internal(current().url)) input.value = readable(current().url);
    input.select();
  };
  input.onblur = () => setTimeout(() => { if (editing === input && document.activeElement !== input) stopEditing(); }, 150);
  input.oninput = () => {
    if (input.value.trim()) {
      if (options.length) options[0] = { ...options[0], text: input.value, url: input.value, title: input.value };
      return send("suggest", { text: input.value });
    }
    lookup = null;
    options = [];
    if (popup && popup.kind === "suggestions") closePopup();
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
      const text = !e.ctrlKey && option && picked > 0 ? option.text || option.url : input.value;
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
const CODES = { bookmarks: 0x4F * 8 + 3, history: 0x48 * 8 + 1, downloads: 0x4A * 8 + 1, settings: 0xBC * 8 + 1, notes: 0x45 * 8 + 3 };
const openPage = name => send("key", { code: CODES[name] });
$("settings").onclick = () => openPage("settings");
$("updateBtn").onclick = () => { $("updateBtn").disabled = true; send("update"); };
$("downloads").onclick = () => {
  downloadsShown = "";
  togglePopup("downloads", $("downloads"), 390, downloadsData);
};
$("notesBtn").onclick = () => openPage("notes");
$("vpnBtn").onclick = () => {
  if (!state.vpn.configured) return send("openVpn");
  togglePopup("vpn", $("vpnBtn"), 270, () => state.vpn);
};
$("models").onclick = () => togglePopup("models", $("models"), 240, () => ({ services: boot.services, current: state.settings.ai, open: state.ai }));
$("extensions").onclick = () => togglePopup("extensions", $("extensions"), 370, () => ({ list: state.extensions, note: state.extensionNote, windows: state.windows }));
$("bar").onmousedown = e => {
  if (e.button !== 0 || e.target.closest("button, .tab, .field")) return;
  send(e.detail === 2 ? "maximize" : "drag");
};
for (const edge of document.querySelectorAll("[data-edge]")) {
  edge.onmousedown = e => { if (e.button === 0) send("resize", { edge: edge.dataset.edge }); };
  if (edge.dataset.edge.includes("n")) edge.onmouseenter = () => { if (zen() && !document.body.classList.contains("peek")) { peek(true); endPeek(2500); } };
}

addEventListener("contextmenu", e => { if (!e.target.matches("input, textarea")) e.preventDefault(); });
addEventListener("keydown", e => {
  if (e.key === "Escape" && state && document.body.classList.contains("settings") && !e.target.matches("input, textarea, select")) {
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
  const right = $("stage").getBoundingClientRect().right;
  let width = state.settings.aiWidth;
  e.target.onpointermove = move => {
    width = Math.round(Math.max(280, Math.min(right - move.clientX, innerWidth * .6, 900)));
    $("side").style.setProperty("--side", width + "px");
    layout();
  };
  e.target.onpointerup = () => {
    e.target.onpointermove = null;
    change("aiWidth", width);
  };
};

function peek(on) {
  document.body.classList.toggle("peek", on);
  layout();
}

function endPeek(delay) {
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => {
    if (!editing && !popup && zen()) peek(false);
    else if (zen()) endPeek(900);
  }, delay);
}
$("reveal").onmouseenter = () => { peek(true); endPeek(2500); };
$("chrome").onmouseenter = () => clearTimeout(peekTimer);
$("chrome").onmouseleave = () => { if (zen()) endPeek(650); };

function hideToast(now) {
  const el = $("toast");
  clearTimeout(toastTimer);
  if (el.hidden) return;
  if (now || !motion()) { el.hidden = true; return; }
  el.classList.add("leaving");
  setTimeout(() => { el.hidden = true; el.classList.remove("leaving"); }, 200);
}

function showToast(toast) {
  if (!toast || toast.id === toastId) return;
  toastId = toast.id;
  const el = $("toast");
  $("toastText").textContent = toast.text;
  const action = $("toastAction");
  action.hidden = !toast.action;
  action.textContent = { revealShot: "Показать", update: "Перезапустить", restart: "Перезапустить", confirmDownload: "Открыть" }[toast.action] || "";
  action.onclick = e => { e.stopPropagation(); send(toast.action); hideToast(); };
  el.onmousedown = e => { if (e.target !== action) { e.preventDefault(); hideToast(true); address.focus(); } };
  el.classList.remove("leaving");
  el.hidden = false;
  if (zen()) { peek(true); endPeek(4300); }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => hideToast(), 4000);
}

function saveNotes() {
  clearTimeout(notesTimer);
  notesTimer = 0;
  const area = $("noteText");
  if (!area || !notesData) return;
  const key = notesTab === "site" ? notesData.host : "";
  if (notesTab === "site" && !key) return;
  if (notesTab === "site") notesData.site = area.value; else notesData.general = area.value;
  send("notesSet", { key, text: area.value });
  const foot = $("noteState");
  if (foot) foot.textContent = "Сохранено";
}

function fillNotes() {
  const area = $("noteText");
  if (!area) return;
  const host = notesData ? notesData.host : "";
  if (!host && notesTab === "site") notesTab = "general";
  const seg = $("noteSeg");
  seg.replaceChildren(...[["site", host || "Этот сайт"], ["general", "Общие"]].map(([id, text]) => {
    const button = make("button", { className: id === notesTab ? "picked" : "", textContent: text, disabled: id === "site" && !host, title: id === "site" ? "Заметки видны только на этом сайте" : "Заметки видны на любом сайте" });
    button.onclick = () => { if (notesTimer) saveNotes(); notesTab = id; fillNotes(); $("noteText").focus(); };
    return button;
  }));
  area.value = notesData ? (notesTab === "site" ? notesData.site : notesData.general) : "";
  area.placeholder = notesTab === "site" ? `Заметки про ${host}. Они откроются снова, когда ты вернёшься на этот сайт.` : "Общие заметки: списки, мысли, ссылки.";
  $("noteState").textContent = notesData ? "Сохраняется само" : "Загружаю";
}

function renderSide() {
  const side = $("side");
  const show = state.ai || state.notes;
  side.hidden = $("grip").hidden = !show;
  if (!state.notes) {
    if (side.dataset.mode === "notes") {
      if (notesTimer) saveNotes();
      side.replaceChildren();
    }
    side.dataset.mode = state.ai ? "ai" : "";
    notesHost = null;
    return;
  }
  if (side.dataset.mode !== "notes") {
    side.dataset.mode = "notes";
    const area = make("textarea", { id: "noteText", spellcheck: true });
    area.oninput = () => {
      $("noteState").textContent = "Сохраняю";
      clearTimeout(notesTimer);
      notesTimer = setTimeout(saveNotes, 450);
    };
    area.onblur = () => { if (notesTimer) saveNotes(); };
    const shut = make("button", { className: "key", title: "Закрыть заметки" }, glyph(CROSS));
    shut.onclick = () => openPage("notes");
    side.replaceChildren(make("div", { className: "notes" },
      make("header", {}, make("div", { className: "seg", id: "noteSeg" }), shut),
      area,
      make("footer", {}, make("span", { id: "noteState" }), make("span", { textContent: "Ctrl+Shift+E" }))));
    notesData = null;
    notesTab = "site";
    fillNotes();
  }
  if (state.host !== notesHost) {
    if (notesTimer) saveNotes();
    notesHost = state.host;
    notesTab = state.host ? "site" : "general";
    send("notesGet");
  }
}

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

function privateHome() {
  const input = make("input", { id: "home", type: "text", autocomplete: "off", spellcheck: false, placeholder: "Поиск или адрес" });
  input.setAttribute("aria-label", "Поиск или адрес");
  const gem = make("button", { className: "gem", title: "Спросить ИИ, Ctrl+Enter" }, glyph(GEM));
  bindField(input, gem);
  const point = (title, text) => make("div", { className: "point" }, make("b", { textContent: title }), make("span", { textContent: text }));
  inner.replaceChildren(
    make("div", { className: "incog-mark rise" }, glyph(MASK)),
    make("h1", { className: "incog-title rise", style: "animation-delay:.03s", textContent: "Инкогнито" }),
    make("p", { className: "incog-lede rise", style: "animation-delay:.05s", textContent: "Crystal не запомнит это окно. Когда закроешь его, всё, что здесь было, исчезнет." }),
    make("div", { className: "field rise", style: "animation-delay:.07s" }, glyph(LENS), input, gem),
    make("div", { className: "incog-points rise", style: "animation-delay:.1s" },
      point("Удалится при закрытии", "История, cookies, входы в аккаунты, данные сайтов и кэш"),
      point("Останется", "Скачанные файлы в папке загрузок"),
      point("Всё равно видят", "Сайты, на которые ты входишь, и провайдер. Адрес скроет VPN")));
}

function homePage() {
  if (state.private) return privateHome();
  const past = make("button", { className: "past" }, glyph(CLOCK), "История");
  past.onclick = () => openPage("history");
  const input = make("input", { id: "home", type: "text", autocomplete: "off", spellcheck: false, placeholder: "Поиск или адрес" });
  input.setAttribute("aria-label", "Поиск или адрес");
  const gem = make("button", { className: "gem", title: "Спросить ИИ, Ctrl+Enter" }, glyph(GEM));
  bindField(input, gem);
  const field = make("div", { className: "field rise", style: "animation-delay:.06s" }, glyph(LENS), input, gem);
  const tip = make("p", { className: "hint tip rise", style: "animation-delay:.1s" }, make("kbd", { textContent: "Ctrl+Shift+A" }), " вкладки, команды и наборы вкладок");
  inner.replaceChildren(past,
    make("img", { className: "mark rise", src: "/icon.svg", alt: "" }),
    make("div", { className: "clock rise", id: "clock" }),
    make("div", { className: "date rise", id: "date", style: "animation-delay:.03s" }),
    field, tip, make("div", { className: "tiles", id: "tiles" }));
  tick();
  send("data", { kind: "home", text: "" });
}

function tileNode(tile, i) {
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
  const node = make("div", { className: "tile" }, face, make("span", { textContent: tile.title }), drop);
  node.style.setProperty("--i", i);
  return node;
}

function addTile() {
  const old = document.querySelector(".adder");
  if (old) return old.remove();
  const input = make("input", { className: "text", type: "text", placeholder: "Адрес сайта" });
  const save = make("button", { className: "plain accent", textContent: "Добавить" });
  const form = make("div", { className: "filter adder" }, input, save);
  const done = () => { if (input.value.trim()) send("tile", { text: input.value }); };
  save.onclick = done;
  input.onkeydown = e => { if (e.key === "Enter") done(); if (e.key === "Escape") form.remove(); };
  inner.append(form);
  input.focus();
}

function listPage(kind, title, empty, extra) {
  const search = make("input", { className: "text", type: "text", placeholder: "Найти" });
  search.setAttribute("aria-label", "Найти");
  search.oninput = () => send("data", { kind, text: search.value });
  const rows = make("ul", { className: "rows", id: "rows" });
  rows.dataset.empty = empty;
  inner.replaceChildren(sections(kind), make("h1", { className: "rise", textContent: title }), make("div", { className: "filter" }, search, extra), rows);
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

function change(key, value) {
  send("settings", { value: { ...state.settings, [key]: value } });
}

function set(patch) {
  send("settings", { value: { ...state.settings, ...patch } });
}

const FILTERS = {
  ready: "Списки загружены и обновляются сами раз в 4 дня.",
  building: "Списки скачиваются.",
  failed: "Списки не скачались. Проверь интернет и нажми «Обновить списки».",
  none: "Списков пока нет.",
};

const ACCENTS = ["#8b8cf5", "#2f74d0", "#4cc38a", "#c5683a", "#e0ad2e", "#ec6fa5", "#eef2f5"];
const PRESETS = [
  { name: "Графит", theme: "dark", accent: "", oled: false, hue: 215, sat: 10, bg: "#15181d", fg: "#30363f", dot: "#6ea8ff" },
  { name: "Бумага", theme: "light", accent: "#1f62c9", oled: false, hue: 210, sat: 12, bg: "#f3f5f8", fg: "#c9d0d8", dot: "#1f62c9" },
  { name: "Мох", theme: "dark", accent: "#4cc38a", oled: false, hue: 150, sat: 22, bg: "#0f1d17", fg: "#25382e", dot: "#4cc38a" },
  { name: "Песок", theme: "light", accent: "#c5683a", oled: false, hue: 34, sat: 34, bg: "#f2ebdf", fg: "#dbcab1", dot: "#c5683a" },
  { name: "Пустота", theme: "dark", accent: "#eef2f5", oled: true, hue: 215, sat: 0, bg: "#000000", fg: "#22262c", dot: "#eef2f5" },
  { name: "Сумерки", theme: "dark", accent: "#a78bfa", oled: false, hue: 262, sat: 24, bg: "#15111f", fg: "#2d2540", dot: "#a78bfa" },
];
const THEME_KEYS = ["theme", "accent", "oled", "radius", "spacing", "hue", "sat", "backdrop", "backdropColor", "backdropColor2", "depth", "tabColor", "fieldColor", "textColor", "font", "fontSize", "css", "motion", "panel", "wallDim", "wallHome", "tabStyle"];
const ICONS = {
  look: "M8 2.5a5.5 5.5 0 1 0 0 11c.9 0 1.3-.6 1.3-1.2 0-.8-.6-1-.6-1.7 0-.6.5-1 1.1-1h1.3a2.4 2.4 0 0 0 2.4-2.4C13.5 4.5 11.1 2.5 8 2.5zM5 8h.01M6.5 5.5h.01M9.5 5.5h.01",
  layout: "M2.5 3.5h11v9h-11zM2.5 7h11M6 7v5.5",
  search: "M6.5 3 7.8 6.7 11.5 8 7.8 9.3 6.5 13 5.2 9.3 1.5 8l3.7-1.3zM12.5 2v3.4M10.8 3.7h3.4",
  memory: "M4 5.5h8v5H4zM6 3.5v2M10 3.5v2M6 10.5v2M10 10.5v2M2 7h2M2 9h2M12 7h2M12 9h2",
  data: "M3 4.5c0-1 2.2-1.8 5-1.8s5 .8 5 1.8-2.2 1.8-5 1.8-5-.8-5-1.8zM3 4.5v7c0 1 2.2 1.8 5 1.8s5-.8 5-1.8v-7",
  ext: "M3 5h3.2a1.8 1.8 0 1 1 3.6 0H12.5v3.2a1.7 1.7 0 1 1 0 3.3V13.5H3z",
  security: "M8 2 3 4v4c0 3 2 5 5 6 3-1 5-3 5-6V4z",
  sites: "M2.5 3.5h11v9h-11zM2.5 6h11M4.5 4.75h.01M6.3 4.75h.01M5 8.5h4M5 10.5h6",
  vpn: "M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2zM2 8h12M8 2c1.8 1.8 2.6 3.8 2.6 6S9.8 12.2 8 14c-1.8-1.8-2.6-3.8-2.6-6S6.2 3.8 8 2z",
  system: "M2.5 3.5h11v7h-11zM6 13.5h4M8 10.5v3",
  keys: "M2.5 4.5h11v7h-11zM4.5 7h.01M7 7h.01M9.5 7h.01M5 9.5h6",
};
const SECTIONS = [
  ["look", "Внешний вид"], ["layout", "Раскладка"], ["search", "Поиск и ИИ"],
  ["memory", "Память"], ["data", "Данные"], ["ext", "Расширения"],
  ["sites", "Сайты"], ["security", "Безопасность"], ["vpn", "VPN"], ["system", "Система"], ["keys", "Клавиши"],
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

function slider(key, min, max, step, unit, extra = "") {
  const value = look()[key];
  const input = make("input", { className: "slider " + extra, type: "range", min, max, step, value });
  const val = make("span", { className: "val", textContent: value + unit });
  input.oninput = () => {
    val.textContent = input.value + unit;
    preview[key] = Number(input.value);
    applyLook();
    layout();
  };
  input.onchange = () => change(key, Number(input.value));
  return make("div", { className: "control" }, input, val);
}

function colorControl(key, fallback) {
  const value = state.settings[key];
  const chip = make("span", { className: "chip" });
  if (value) chip.style.background = value;
  const input = make("input", { type: "color", value: value || fallback });
  input.oninput = () => { chip.style.background = input.value; preview[key] = input.value; applyLook(); };
  input.onchange = () => change(key, input.value);
  const parts = [make("span", { textContent: value ? value.toUpperCase() : "Как в теме" }), make("label", { className: "color" }, chip, input)];
  if (value) {
    const reset = make("button", { className: "plain", textContent: "Сбросить" });
    reset.onclick = () => change(key, "");
    parts.push(reset);
  }
  return make("div", { className: "control" }, ...parts);
}

function srow(label, hint, control, stack) {
  return make("div", { className: "row" + (stack ? " stack" : "") },
    make("div", { className: "label" }, make("b", { textContent: label }), hint ? make("small", { textContent: hint }) : null),
    make("div", { className: "control" }, control));
}

function toggleRow(label, hint, key) {
  return srow(label, hint, swt(state.settings[key], v => change(key, v)));
}

function presetCards(compact) {
  const s = state.settings;
  return make("div", { className: "cards" }, ...PRESETS.map(p => {
    const chosen = s.theme === p.theme && s.accent === p.accent && s.oled === p.oled && s.hue === p.hue && s.sat === p.sat;
    const demo = make("div", { className: "demo", style: `background:${p.bg}` },
      make("i", { style: `width:36%;background:${p.dot}` }),
      make("i", { style: `width:78%;background:${p.fg}` }),
      make("i", { style: `width:58%;background:${p.fg}` }),
      make("span", { className: "dot", style: `background:${p.dot}` }));
    if (compact) demo.style.height = "58px";
    const card = make("button", { className: "theme" + (chosen ? " picked" : "") }, demo, make("b", {}, p.name, chosen ? glyph(CHECK) : null));
    card.onclick = () => set({ theme: p.theme, accent: p.accent, oled: p.oled, hue: p.hue, sat: p.sat });
    return card;
  }));
}

function shrink(dataUrl, type) {
  return new Promise(resolve => {
    if (type === "image/gif") return resolve(dataUrl);
    const image = new Image();
    image.onload = () => {
      const limit = Math.min(3840, Math.round(Math.max(screen.width, screen.height) * (devicePixelRatio || 1)));
      const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
      if (scale === 1 && dataUrl.length < 2000000) return resolve(dataUrl);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/jpeg", 0.9));
    };
    image.onerror = () => resolve(dataUrl);
    image.src = dataUrl;
  });
}

function pickWallpaper() {
  const input = make("input", { type: "file", accept: "image/png,image/jpeg,image/webp,image/gif,image/avif" });
  input.onchange = () => {
    const file = input.files[0];
    if (!file) return;
    const note = $("wallNote");
    if (file.size > 40 * 1024 * 1024) { if (note) note.textContent = "Файл больше 40 МБ, выбери поменьше"; return; }
    if (note) note.textContent = "Готовлю картинку";
    const reader = new FileReader();
    reader.onload = async () => send("wallpaper", { data: await shrink(reader.result, file.type) });
    reader.onerror = () => { if (note) note.textContent = "Не получилось прочитать файл"; };
    reader.readAsDataURL(file);
  };
  input.click();
}

function themeTools() {
  const note = make("p", { className: "note" });
  const copy = make("button", { className: "plain", textContent: "Скопировать тему" });
  const paste = make("button", { className: "plain", textContent: "Вставить тему" });
  const reset = make("button", { className: "plain", textContent: "Сбросить всё" });
  const holder = make("div");
  copy.onclick = async () => {
    const theme = Object.fromEntries(THEME_KEYS.map(k => [k, state.settings[k]]));
    const text = JSON.stringify({ crystal: 1, ...theme }, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      note.textContent = "Тема скопирована. Отправь её кому угодно или вставь в другом Crystal.";
    } catch {
      const area = make("textarea", { className: "text", rows: 8, value: text, readOnly: true });
      holder.replaceChildren(area);
      area.select();
      note.textContent = "Скопируй текст темы вручную: Ctrl+C.";
    }
  };
  paste.onclick = () => {
    const area = make("textarea", { className: "text", rows: 7, placeholder: "Вставь сюда текст темы" });
    const apply = make("button", { className: "plain accent", textContent: "Применить" });
    apply.onclick = () => {
      try {
        const theme = JSON.parse(area.value);
        const patch = Object.fromEntries(THEME_KEYS.filter(k => k in theme).map(k => [k, theme[k]]));
        if (!Object.keys(patch).length) throw new Error();
        set(patch);
        holder.replaceChildren();
        note.textContent = "Тема применена.";
      } catch {
        note.textContent = "Это не похоже на тему Crystal.";
      }
    };
    holder.replaceChildren(area, make("div", { className: "filter", style: "margin-top:8px" }, apply));
    area.focus();
  };
  reset.onclick = () => {
    if (reset.dataset.sure) { preview = {}; send("resetLook"); note.textContent = "Вид сброшен."; delete reset.dataset.sure; reset.textContent = "Сбросить всё"; }
    else { reset.dataset.sure = 1; reset.textContent = "Точно сбросить?"; }
  };
  return make("div", {}, holder, make("div", { className: "filter", style: "margin:10px 0 0" }, copy, paste, reset), note);
}

function sectionLook() {
  const s = state.settings;
  const known = ACCENTS.includes(s.accent);
  const swatches = make("div", { className: "swatches" }, ...ACCENTS.map(hex => {
    const dot = make("button", { className: "swatch" + (s.accent === hex ? " picked" : ""), style: `background:${hex}`, title: hex });
    dot.onclick = () => change("accent", hex);
    return dot;
  }));
  const custom = make("label", { className: "swatch custom" + (s.accent && !known ? " picked" : ""), title: "Свой цвет" });
  const pickerInput = make("input", { type: "color", value: s.accent || "#6ea8ff" });
  pickerInput.oninput = () => { preview.accent = pickerInput.value; applyLook(); };
  pickerInput.onchange = () => change("accent", pickerInput.value);
  custom.append(pickerInput);
  swatches.append(custom);

  const back = seg([["theme", "Как в теме"], ["color", "Цвет"], ["gradient", "Градиент"], ["image", "Картинка"]], s.backdrop, v => {
    if (v === "image" && !s.wallpaperType) return pickWallpaper();
    change("backdrop", v);
  });
  const backRows = [srow("Фон", "Виден за вкладками и адресной строкой, в отступах вокруг страницы и на новой вкладке. Сами сайты не меняются.", back, true)];
  if (s.backdrop === "color") backRows.push(srow("Цвет фона", null, colorControl("backdropColor", "#1c2533")));
  if (s.backdrop === "gradient") backRows.push(srow("Начало градиента", null, colorControl("backdropColor", "#1c2533")), srow("Конец градиента", null, colorControl("backdropColor2", "#3b2a5c")));
  if (s.backdrop === "image" || state.notice) {
    const choose = make("button", { className: "plain", textContent: s.wallpaperType ? "Заменить" : "Выбрать картинку" });
    choose.onclick = pickWallpaper;
    const parts = [];
    if (s.wallpaperType) parts.push(make("img", { className: "thumb", src: `/wallpaper?v=${s.wallpaperRev}`, alt: "" }));
    parts.push(choose);
    if (s.wallpaperType) {
      const drop = make("button", { className: "icon-btn", title: "Убрать картинку" }, glyph("M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.7 9h5.6l.7-9M7 7v4.5M9 7v4.5"));
      drop.onclick = () => send("wallpaperRemove");
      parts.push(drop);
    }
    backRows.push(srow("Картинка", "Файл с компьютера. Crystal уменьшает его до размера экрана и хранит у себя, в сеть картинка не уходит.", make("div", { className: "control" }, ...parts)));
    if (s.wallpaperType) backRows.push(srow("Затемнение", "Фон тонет в цвете темы, текст на нём читается лучше", slider("wallDim", 0, 85, 1, "%")));
  }
  if (s.backdrop !== "theme") backRows.push(srow("Фон на новой вкладке", "Вместо свечения сам фон, чёткий", swt(s.wallHome, v => change("wallHome", v))));

  backRows.push(make("p", { className: "note bad", id: "wallNote", textContent: state.notice || "" }));

  const css = make("textarea", { className: "text", rows: 6, spellcheck: false, value: s.css, placeholder: ".tab.active { box-shadow: inset 0 -2px var(--flash) }" });
  let cssTimer = 0;
  css.oninput = () => { clearTimeout(cssTimer); cssTimer = setTimeout(() => change("css", css.value), 700); };

  return [
    make("h1", { textContent: "Внешний вид" }),
    make("p", { className: "lede", textContent: "Тема, цвета, фон и шрифт. Всё меняется сразу." }),
    make("div", { className: "group", textContent: "ТЕМЫ" }), presetCards(false),
    make("div", { className: "group", textContent: "ЦВЕТ" }),
    make("div", { className: "card" },
      srow("Режим", "«Авто» следует за Windows", seg([["dark", "Тёмный"], ["light", "Светлый"], ["system", "Авто"]], s.theme, v => change("theme", v))),
      srow("Акцент", "Кнопки, ссылки, выделение", swatches),
      srow("Оттенок фона", null, slider("hue", 0, 360, 1, "°", "hue")),
      srow("Насыщенность фона", "0: чистый серый", slider("sat", 0, 60, 1, "")),
      toggleRow("Чистый чёрный", "Для OLED-экранов, в тёмном режиме", "oled")),
    make("div", { className: "group", textContent: "ФОН ОКНА" }),
    make("div", { className: "card" }, ...backRows),
    make("div", { className: "group", textContent: "ОБЪЁМ" }),
    make("div", { className: "card" }, srow("Объём", "0: плоско. Больше: тени, блик и обводка у вкладки, адресной строки и страницы", slider("depth", 0, 10, 1, ""))),
    make("div", { className: "group", textContent: "ЦВЕТА ЧАСТЕЙ" }),
    make("div", { className: "card" },
      srow("Открытая вкладка", "Текст на ней сам станет чёрным или белым", colorControl("tabColor", "#2a3240")),
      srow("Адресная строка", "И поле поиска на новой вкладке", colorControl("fieldColor", "#1a2029")),
      srow("Текст", "Подписи, вкладки, меню", colorControl("textColor", "#eef2f5"))),
    make("div", { className: "group", textContent: "САЙТЫ" }),
    make("div", { className: "card" },
      srow("Тема сайтов", "Сайты с тёмной темой, например GitHub и YouTube, подстроятся сами", seg([["auto", "Как у браузера"], ["dark", "Тёмная"], ["light", "Светлая"]], s.sitesTheme, v => change("sitesTheme", v))),
      srow("Тёмные сайты принудительно", "Затемняет и сайты без своей тёмной темы. Применится после перезапуска Crystal", swt(s.forceDark, v => change("forceDark", v)))),
    make("div", { className: "group", textContent: "ТЕКСТ" }),
    make("div", { className: "card" },
      srow("Шрифт", null, (() => {
        const select = make("select", {}, ...(state.fonts || []).map(([id, name]) => make("option", { value: id, textContent: name })));
        select.value = s.font;
        select.onchange = () => change("font", select.value);
        return select;
      })()),
      srow("Размер текста", null, slider("fontSize", 11, 17, .5, "px"))),
    make("div", { className: "group", textContent: "ДВИЖЕНИЕ" }),
    make("div", { className: "card" }, toggleRow("Анимации", "Плавное появление вкладок, меню, разделов и подсказок", "motion")),
    make("div", { className: "group", textContent: "СВОЙ CSS" }),
    make("div", { className: "card", style: "padding:16px 20px" }, css, themeTools()),
  ];
}

function sectionLayout() {
  return [
    make("h1", { textContent: "Раскладка" }),
    make("p", { className: "lede", textContent: "Где живут вкладки и сколько воздуха вокруг." }),
    make("div", { className: "group", textContent: "ПАНЕЛЬ" }),
    make("div", { className: "card" },
      srow("Где панель", "Вкладки и адрес у верхнего или нижнего края", seg([["top", "Сверху"], ["bottom", "Снизу"]], state.settings.panel, v => change("panel", v))),
      srow("Неактивные вкладки", "Значками экономят место: открытая вкладка показывает название, прошлая плавно сворачивается", seg([["compact", "Значки"], ["full", "С названием"]], state.settings.tabStyle, v => change("tabStyle", v)))),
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
    const on = state.settings.engine === id;
    const pill = make("button", { className: "pill" + (on ? " picked" : "") }, on ? glyph(CHECK) : null, name);
    pill.onclick = () => change("engine", id);
    return pill;
  }));
  const parts = [
    make("h1", { textContent: "Поиск и ИИ" }),
    make("p", { className: "lede", textContent: "Поисковая система и ИИ-модель сбоку." }),
    make("div", { className: "group", textContent: "ПОИСКОВАЯ СИСТЕМА" }),
    make("div", { className: "card" }, srow("Поисковик", "Без слежки и персональной выдачи", pills, true)),
    make("div", { className: "card", style: "margin-top:12px" }, toggleRow("Подсказки поисковика", "Варианты запросов под адресной строкой. Пока включён VPN, текст поисковику не отправляется", "suggest")),
  ];
  if (state.settings.engine === "custom") {
    const custom = make("input", { className: "text", type: "text", value: state.settings.customEngine, placeholder: "https://site.com/?q=%s", style: "width:320px" });
    custom.onchange = () => change("customEngine", custom.value.trim());
    parts.push(make("div", { className: "card", style: "margin-top:12px" }, srow("Адрес поиска", "На место %s встанет запрос", custom)));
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

let memoryAsked = 0;

function sectionMemory() {
  const m = state.memory;
  if (state.windows && Date.now() - memoryAsked > 4000) { memoryAsked = Date.now(); setTimeout(() => send("memory"), 0); }
  const web = state.tabs.filter(t => t.url && !t.url.startsWith("crystal:"));
  const awake = web.filter(t => t.live).length;
  const figure = m ? m.mb.toLocaleString("ru") : state.windows ? "…" : String(awake);
  const unit = m || state.windows ? "МБ" : "в памяти";
  const meter = make("div", { className: "meter" },
    make("div", { className: "meter-num" }, make("b", { textContent: figure }), make("span", { textContent: unit })),
    make("div", { className: "meter-facts" },
      make("span", { textContent: m ? `Столько сейчас занимает Crystal: ${m.processes} процессов вместе с движком страниц` : state.windows ? "Считаю, сколько занимает Crystal" : "Точный объём памяти показывается в Windows" }),
      make("span", { textContent: `Вкладок с сайтами ${web.length}: работают ${awake}, спят ${web.length - awake}` })));
  return [
    make("h1", { textContent: "Память" }),
    make("p", { className: "lede", textContent: "Вкладки засыпают, чтобы не занимать оперативку." }),
    make("div", { className: "card" }, meter),
    make("div", { className: "card", style: "margin-top:12px" },
      toggleRow("Экономный режим", "Для слабых компьютеров: меньше процессов и памяти, но тяжёлые сайты могут работать чуть медленнее. Применится после перезапуска Crystal", "lite")),
    make("div", { className: "group", textContent: "ВКЛАДКИ" }),
    make("div", { className: "card" },
      srow("Усыплять вкладки", "Вкладки со звуком, загрузкой или начатым текстом не засыпают",
        seg([[1, "1 мин"], [5, "5 мин"], [15, "15 мин"], [60, "час"], [0, "никогда"]].map(([v, t]) => [String(v), t]), String(state.settings.sleep), v => change("sleep", Number(v)))),
      toggleRow("Возвращать вкладки после запуска", null, "restore")),
    make("p", { className: "note", textContent: "Фоновые вкладки сразу отдают лишнюю память, а когда Crystal свёрнут, это делает и открытая вкладка. Когда свободной памяти мало, фоновые вкладки засыпают через минуту. Открытые наборы вкладок тоже спят, пока на них не нажмёшь." }),
  ];
}

function sectionData() {
  const clearBtn = (text, cmd) => {
    const b = make("button", { className: "plain", textContent: text });
    b.onclick = () => { if (b.dataset.sure) { send(cmd); b.textContent = "Готово"; b.disabled = true; } else { b.dataset.sure = 1; b.textContent = "Точно?"; } };
    return b;
  };
  const sets = state.sets.length
    ? make("div", { className: "card" }, ...state.sets.map(set => {
        const open = make("button", { className: "plain", textContent: "Открыть" });
        open.onclick = () => { send("run", { id: "openSet", arg: set.name }); send("close", { id: state.active }); };
        const del = make("button", { className: "plain", textContent: "Удалить" });
        del.onclick = () => send("run", { id: "deleteSet", arg: set.name });
        return srow(set.name, `Вкладок: ${set.count}`, make("div", { className: "control" }, open, del));
      }))
    : make("p", { className: "note", textContent: "Наборов пока нет. Открой нужные сайты, нажми Ctrl+Shift+A и выбери «Сохранить вкладки как набор»." });
  return [
    make("h1", { textContent: "Данные" }),
    make("p", { className: "lede", textContent: "История, закладки, наборы вкладок и данные сайтов хранятся на этом компьютере." }),
    make("div", { className: "card" },
      srow("История", "Открыть раздел истории", Object.assign(make("button", { className: "plain", textContent: "Открыть" }), { onclick: () => send("go", { text: "crystal:history" }) })),
      srow("Очистить историю", null, clearBtn("Очистить", "forgetAll")),
      srow("Очистить закладки", null, clearBtn("Очистить", "forgetBookmarks")),
      srow("Данные сайтов", "Cookie, кэш и вход на сайты", clearBtn("Очистить", "clearSiteData"))),
    make("div", { className: "group", textContent: "НАБОРЫ ВКЛАДОК" }),
    sets,
  ];
}

function sectionExt() {
  const openStore = make("button", { className: "plain accent", textContent: "Открыть Chrome Web Store" });
  openStore.onclick = () => { send("open", { url: "https://chromewebstore.google.com/", background: false }); };
  const folder = make("button", { className: "plain", textContent: "Загрузить из папки" });
  folder.onclick = () => send("extensionFolder");
  const list = state.extensions.length
    ? make("div", { className: "card" }, ...state.extensions.map(e => {
        const check = swt(e.enabled, v => send("extensionSwitch", { id: e.id, on: v }));
        const remove = make("button", { className: "plain", textContent: "Удалить" });
        remove.onclick = () => { if (remove.dataset.sure) send("extensionRemove", { id: e.id }); else { remove.dataset.sure = 1; remove.textContent = "Точно?"; } };
        return srow(e.name, e.page && e.enabled ? "Есть своё окно, откроется кнопкой расширений" : null, make("div", { className: "control" }, check, remove));
      }))
    : make("div", { className: "card" }, srow(state.windows ? "Расширений пока нет" : "Расширения работают только в Windows", state.windows ? "Вставь ссылку из магазина в окне кнопки расширений или загрузи распакованное из папки" : null, make("span")));
  return [
    make("h1", { textContent: "Расширения" }),
    make("p", { className: "lede", textContent: "Расширения и менеджеры паролей из магазина Chrome." }),
    make("div", { className: "filter" }, openStore, folder),
    list,
    make("div", { className: "group", textContent: "СОВЕТУЕМ" }),
    managerCard(PICKS, "Полезные расширения"),
    state.extensionNote ? make("p", { className: "note", textContent: state.extensionNote }) : null,
  ];
}

function sectionSites() {
  const s = state.settings;
  const zoom = seg([[80, "80%"], [90, "90%"], [100, "100%"], [110, "110%"], [125, "125%"], [150, "150%"]].map(([v, t]) => [String(v), t]), String(s.zoom), v => change("zoom", Number(v)));
  return [
    make("h1", { textContent: "Сайты" }),
    make("p", { className: "lede", textContent: "Как сайты выглядят и что им разрешено." }),
    make("div", { className: "card" },
      srow("Масштаб страниц", "Для всех сайтов. Ctrl+колесо мыши меняет масштаб одной вкладки", zoom),
      toggleRow("Не давать сайтам просить уведомления", "Окна «Разрешить уведомления?» больше не появляются, все такие запросы отклоняются", "quietPrompts"),
      toggleRow("Не включать видео со звуком без клика", "Ролики и реклама не начнут играть сами. Применится после перезапуска Crystal", "noAutoplay")),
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
  const tune = make("button", { className: "plain", textContent: "Настроить" });
  tune.onclick = () => send("shieldOptions");
  const armor = state.armor;
  return [
    make("h1", { textContent: "Безопасность" }),
    make("p", { className: "lede", textContent: armor
      ? "Рекламу, слежку, всплывающие окна и опасные сайты блокирует встроенный Crystal Shield."
      : "Блокировка рекламы и трекеров по спискам EasyList, EasyPrivacy, RuAdList и uBlock." }),
    make("div", { className: "card" },
      toggleRow("Блокировать рекламу и трекеры", "Сетевые запросы рекламы режутся, а пустые рекламные блоки на странице скрываются", "shield"),
      toggleRow("Скрывать окна про cookie", "Убирает баннеры «Мы используем cookie» на большинстве сайтов", "cookieBanners"),
      armor
        ? srow("Crystal Shield", `Правил: ${armor.toLocaleString("ru")}. Обновляются сами раз в день. В настройках можно включить другие списки, добавить свои правила и вернуть скрытые элементы`, make("div", { className: "control" }, refresh, tune))
        : srow("Списки фильтров", state.filters === "ready" && state.rules ? `EasyList, EasyPrivacy, RuAdList и uBlock: ${state.rules.toLocaleString("ru")} правил скрытия. Обновляются сами раз в 4 дня` : FILTERS[state.filters], refresh)),
    allowed.length ? make("div", { className: "group", textContent: "РЕКЛАМА РАЗРЕШЕНА НА САЙТАХ" }) : null,
    allowed.length ? make("div", { className: "card" }, ...allowed) : null,
    make("div", { className: "group", textContent: "МЕНЕДЖЕР ПАРОЛЕЙ" }),
    make("p", { className: "lede", textContent: "Пароли безопаснее держать в менеджере паролей, а не в браузере. Поставь его в один клик, и вход на сайты станет одной кнопкой." }),
    managerCard(),
    state.extensionNote && state.extensionNote !== "Скачивается" ? make("p", { className: "note", textContent: state.extensionNote }) : null,
  ];
}

const mb = bytes => bytes < 1048576 ? (bytes / 1024).toFixed(0) + " КБ" : bytes < 1073741824 ? (bytes / 1048576).toFixed(1) + " МБ" : (bytes / 1073741824).toFixed(2) + " ГБ";

function sectionVpn() {
  const vpn = state.vpn;
  const status = make("small", { className: "state-text " + vpn.state, textContent: vpn.text });
  const main = srow("VPN", null, vpn.configured && !vpn.restart ? swt(vpn.on, () => send("vpnToggle")) : make("span"));
  main.querySelector(".label").append(status);
  const rows = [main];
  if (vpn.configured) {
    rows.push(srow("Сервер", vpn.kind === "warp" ? "Бесплатная сеть Cloudflare" : "Твой сервер WireGuard", make("span", { className: "val", textContent: vpn.host || "" })));
    if (vpn.on && (vpn.sent || vpn.received)) rows.push(srow("Трафик через VPN", null, make("span", { className: "val", textContent: `↑ ${mb(vpn.sent)}   ↓ ${mb(vpn.received)}` })));
  }
  if (vpn.restart) {
    const again = make("button", { className: "plain accent", textContent: "Перезапустить" });
    again.onclick = () => send("restart");
    rows.push(srow("Нужен перезапуск", "VPN включается в Crystal один раз при первом запуске. Crystal закроется и сразу откроется с теми же вкладками", again));
  }
  const warp = make("button", { className: "plain" + (vpn.configured ? "" : " accent"), textContent: vpn.busy ? "Подключаю" : vpn.kind === "warp" ? "Получить новый доступ" : "Подключить WARP", disabled: vpn.busy });
  warp.onclick = () => send("vpnWarp");
  const conf = make("textarea", { className: "text", rows: 6, spellcheck: false, value: vpnDraft, placeholder: "[Interface]\nPrivateKey = ...\nAddress = 10.0.0.2/32\n\n[Peer]\nPublicKey = ...\nEndpoint = сервер:51820" });
  const save = make("button", { className: "plain", textContent: "Сохранить" });
  conf.oninput = () => (vpnDraft = conf.value);
  save.onclick = () => { if (conf.value.trim()) send("vpnImport", { text: conf.value }); };
  const file = make("button", { className: "plain", textContent: "Выбрать файл .conf" });
  file.onclick = () => {
    const input = make("input", { type: "file", accept: ".conf,text/plain" });
    input.onchange = () => {
      const picked = input.files[0];
      if (!picked) return;
      if (picked.size > 64 * 1024) return;
      picked.text().then(text => { conf.value = vpnDraft = text; send("vpnImport", { text }); });
    };
    input.click();
  };
  const ways = [
    srow("Cloudflare WARP", "Бесплатно и без регистрации. Трафик шифруется и идёт через сеть Cloudflare", warp),
    srow("Свой сервер WireGuard", "Вставь конфиг .conf своего сервера или WARP-конфиг, сделанный программой wgcf", make("div", { className: "control" }, file, save), true),
  ];
  const confRow = make("div", { className: "row stack" }, conf);
  ways.push(confRow);
  if (vpn.configured) {
    const remove = make("button", { className: "plain", textContent: "Удалить" });
    remove.onclick = () => { if (remove.dataset.sure) send("vpnRemove"); else { remove.dataset.sure = 1; remove.textContent = "Точно удалить?"; } };
    ways.push(srow("Удалить настройки VPN", "Ключи и адрес сервера сотрутся с этого компьютера", remove));
  }
  return [
    make("h1", { textContent: "VPN" }),
    make("p", { className: "lede", textContent: "Шифрованный туннель для всего, что открывается в Crystal. Остальные программы на компьютере он не трогает." }),
    make("div", { className: "card" }, ...rows),
    vpn.error ? make("p", { className: "note bad", textContent: vpn.error }) : null,
    make("div", { className: "group", textContent: "ПОДКЛЮЧЕНИЕ" }),
    make("div", { className: "card" }, ...ways),
    make("p", { className: "note", textContent: "Если связь с сервером пропадёт, сайты не откроются, пока VPN не переподключится: ничего не уйдёт в обход. Сайты по адресу localhost открываются напрямую." }),
  ];
}

function sectionSystem() {
  const up = state.update || {};
  const check = make("button", { className: "plain", textContent: up.busy ? "Проверяю…" : "Проверить", disabled: !!up.busy });
  check.onclick = () => send("checkUpdates");
  const status = up.ready
    ? `Скачана версия ${up.ready}. Она установится при перезапуске`
    : up.error ? `Последняя проверка не удалась: ${up.error}` : "Crystal проверяет обновления сам: при запуске и каждый час";
  const versionRow = srow("Версия", status, make("span", { className: "val", textContent: "Crystal " + boot.version }));
  const updateRow = up.ready
    ? srow("Обновление готово", null, (() => { const b = make("button", { className: "plain accent", textContent: "Перезапустить и обновить" }); b.onclick = () => send("update"); return b; })())
    : srow("Проверить обновления", null, check);
  const startup = state.startup === null || state.startup === undefined
    ? srow("Запускать вместе с Windows", "Работает только в Windows", make("span"))
    : srow("Запускать вместе с Windows", "Crystal откроется свёрнутым, когда ты войдёшь в Windows, и первое окно появится мгновенно. Это же переключается в Диспетчере задач, вкладка «Автозагрузка»", swt(state.startup, v => send("startup", { on: v })));
  const defaults = make("button", { className: "plain", textContent: "Открыть параметры Windows" });
  defaults.onclick = () => send("defaultBrowser");
  return [
    make("h1", { textContent: "Система" }),
    make("p", { className: "lede", textContent: "О браузере, обновлениях и файлах." }),
    make("div", { className: "card" },
      versionRow,
      updateRow,
      toggleRow("Обновляться автоматически", "Новая версия скачивается в фоне. Ставится кнопкой «Обновить» вверху или сама, когда закроешь браузер", "updates")),
    make("div", { className: "group", textContent: "ЗАПУСК" }),
    make("div", { className: "card" }, startup),
    make("div", { className: "group", textContent: "БРАУЗЕР ПО УМОЛЧАНИЮ" }),
    make("div", { className: "card" },
      srow("Сделать Crystal главным", "Windows разрешает выбрать браузер по умолчанию только в своих параметрах. Там нажми «Сделать по умолчанию» у Crystal", defaults)),
    make("div", { className: "card", style: "margin-top:12px" },
      srow("Движок", "Страницы рисует системный WebView2", make("span", { className: "val", textContent: "WebView2" })),
      srow("Данные", "Папка профиля", make("span", { className: "val", textContent: "%LOCALAPPDATA%\\Crystal" })),
      srow("Снимки страниц", "Сохраняются в папку «Изображения», раздел Crystal", make("span", { className: "val", textContent: "Ctrl+Shift+S" }))),
  ];
}

function sectionKeys() {
  const rows = [
    ["Командная палитра: вкладки, команды, наборы", ["Ctrl+Shift+A"]],
    ["Открыть, закрыть, вернуть вкладку", ["Ctrl+T", "Ctrl+W", "Ctrl+Shift+T"]],
    ["Новое окно инкогнито", ["Ctrl+Shift+N"]],
    ["Переключить вкладку", ["Ctrl+Tab", "Ctrl+1..9"]],
    ["Адресная строка", ["Ctrl+L"]],
    ["Спросить ИИ из адреса", ["Ctrl+Enter"]],
    ["Панель ИИ-модели", ["Ctrl+K"]],
    ["Заметки к сайту", ["Ctrl+Shift+E"]],
    ["Режим фокуса", ["Ctrl+Shift+F"]],
    ["Снимок страницы", ["Ctrl+Shift+S"]],
    ["Закладка, все закладки", ["Ctrl+D", "Ctrl+Shift+O"]],
    ["История, загрузки", ["Ctrl+H", "Ctrl+J"]],
    ["Звук вкладки", ["Ctrl+M"]],
    ["Поиск, печать", ["Ctrl+F", "Ctrl+P"]],
    ["Обновить, весь экран, инструменты", ["F5", "F11", "F12"]],
  ];
  const table = make("table", { className: "kbd-table" }, ...rows.map(([text, keys]) =>
    make("tr", {}, make("td", { textContent: text }), make("td", {}, ...keys.map(k => make("kbd", { textContent: k }))))));
  return [make("h1", { textContent: "Клавиши" }), make("p", { className: "lede", textContent: "Горячие клавиши Crystal." }), make("div", { className: "card", style: "padding:6px 20px" }, table)];
}

const RENDERERS = { sites: sectionSites, vpn: sectionVpn, look: sectionLook, layout: sectionLayout, search: sectionSearch, memory: sectionMemory, data: sectionData, ext: sectionExt, security: sectionSecurity, system: sectionSystem, keys: sectionKeys };

let settingsQuery = "";
const norm = text => text.toLowerCase().replace(/ё/g, "е");
const ALIASES = [["сон", "усып"], ["спящ", "усып"], ["засып", "усып"], ["adblock", "реклам"], ["адблок", "реклам"], ["блокировщ", "реклам"], ["впн", "vpn"], ["куки", "cookie"], ["обои", "фон"], ["горяч", "клавиш"], ["хоткей", "клавиш"], ["тема", "тем"], ["язык", "поиск"], ["нейрос", "ии"], ["ai", "ии"], ["приватн", "безопасн"], ["инкогн", "инкогнито"], ["incognito", "инкогнито"], ["пароли", "парол"], ["оперативк", "памят"], ["ram", "памят"], ["озу", "памят"], ["экономи", "экономн"], ["автозап", "запуска"], ["автозагр", "запуска"], ["старт", "запуска"], ["винд", "windows"]];

function hits(hay, query) {
  return norm(query).split(/\s+/).filter(Boolean).every(word => {
    if (hay.includes(word)) return true;
    const alias = ALIASES.find(([key]) => word.startsWith(key));
    if (alias && hay.includes(alias[1])) return true;
    return word.length >= 5 && hay.includes(word.slice(0, Math.max(4, word.length - 4)));
  });
}

function settingsSearch(query) {
  const groups = [];
  for (const [id, name] of SECTIONS) {
    let nodes;
    try { nodes = RENDERERS[id]().filter(Boolean); } catch { continue; }
    const holder = make("div", {}, ...nodes);
    const lede = holder.querySelector(".lede");
    const rows = [...holder.querySelectorAll(".row")].filter(row => hits(norm(name + " " + row.textContent), query));
    const whole = hits(norm(name + " " + (lede ? lede.textContent : "")), query);
    if (rows.length || whole) groups.push({ id, name, rows, lede: lede ? lede.textContent : "" });
  }
  return groups;
}

function openSetting(id, label) {
  settingsQuery = "";
  const search = document.querySelector(".config .navsearch");
  if (search) search.value = "";
  for (const b of document.querySelectorAll(".config .nav > button[data-sec]")) b.hidden = false;
  settingsTab = id;
  fillSection(true);
  if (!label) return;
  const row = [...document.querySelectorAll("#cfgbody .row")].find(r => { const b = r.querySelector(".label b"); return b && b.textContent === label; });
  if (row) {
    row.scrollIntoView({ block: "center", behavior: document.body.classList.contains("calm") ? "auto" : "smooth" });
    row.classList.add("flash");
    setTimeout(() => row.classList.remove("flash"), 1800);
  }
}

function searchPage(groups) {
  const found = groups.reduce((n, g) => n + g.rows.length, 0);
  const parts = [
    make("h1", { textContent: "Поиск по настройкам" }),
    make("p", { className: "lede", textContent: groups.length ? `Нашлось: ${found || groups.length}. Настройки можно менять прямо здесь.` : "Ничего не нашлось. Попробуй другое слово, например «вкладки», «реклама» или «тема»." }),
  ];
  for (const g of groups) {
    const go = make("button", { className: "plain", textContent: "Открыть раздел" });
    const first = g.rows[0] && g.rows[0].querySelector(".label b");
    go.onclick = () => openSetting(g.id, first ? first.textContent : "");
    parts.push(make("div", { className: "found-head" }, glyph(ICONS[g.id]), make("b", { textContent: g.name }), go));
    if (g.rows.length) parts.push(make("div", { className: "card" }, ...g.rows));
    else parts.push(make("p", { className: "note", textContent: g.lede }));
  }
  return parts;
}

function fillSection(animate) {
  const body = $("cfgbody");
  if (!body) return;
  const top = body.scrollTop;
  const groups = settingsQuery ? settingsSearch(settingsQuery) : null;
  if (groups) for (const b of document.querySelectorAll(".config .nav > button[data-sec]")) b.hidden = !groups.some(g => g.id === b.dataset.sec);
  const notice = state.private ? make("p", { className: "incog-note" }, glyph(MASK), make("span", { textContent: "Это окно инкогнито: изменения работают только в нём и пропадут, когда закроешь окно. Чтобы сохранить настройки, меняй их в обычном окне Crystal." })) : null;
  const page = make("div", { className: "page" }, ...[notice, ...(groups ? searchPage(groups) : RENDERERS[settingsTab]())].filter(Boolean));
  if (!animate) page.style.animation = "none";
  const shut = make("button", { className: "close", title: "Закрыть, Esc" }, glyph(CROSS));
  shut.onclick = () => send("close", { id: state.active });
  body.replaceChildren(shut, page);
  body.scrollTop = animate ? 0 : top;
  for (const b of document.querySelectorAll(".config .nav > button[data-sec]")) b.classList.toggle("picked", !groups && b.dataset.sec === settingsTab);
}

function settingsPage() {
  const nav = make("aside", { className: "nav" });
  settingsQuery = "";
  const search = make("input", { className: "navsearch", type: "search", placeholder: "Найти настройку" });
  search.setAttribute("aria-label", "Найти настройку");
  const buttons = SECTIONS.map(([id, name]) => {
    const b = make("button", { className: id === settingsTab ? "picked" : "" }, glyph(ICONS[id]), make("span", { textContent: name }));
    b.dataset.sec = id;
    b.onclick = () => { if (settingsQuery || settingsTab !== id) openSetting(id, ""); };
    return b;
  });
  let typing = 0;
  search.oninput = () => {
    clearTimeout(typing);
    typing = setTimeout(() => {
      const next = search.value.trim();
      if (next === settingsQuery) return;
      settingsQuery = next;
      if (!next) for (const b of buttons) b.hidden = false;
      fillSection(true);
    }, 90);
  };
  search.onkeydown = e => {
    if (e.key === "Escape" && search.value) { e.stopPropagation(); search.value = ""; settingsQuery = ""; for (const b of buttons) b.hidden = false; fillSection(true); }
    if (e.key === "Enter") {
      const groups = settingsQuery ? settingsSearch(settingsQuery) : [];
      const first = groups[0];
      if (first) { const b = first.rows[0] && first.rows[0].querySelector(".label b"); openSetting(first.id, b ? b.textContent : ""); }
    }
  };
  nav.append(
    make("div", { className: "brand" }, make("img", { src: "/icon.svg", alt: "" }), make("div", {}, make("b", { textContent: "Настройки" }), make("small", { textContent: "Crystal" }))),
    search, ...buttons,
    make("div", { className: "foot" }, make("kbd", { textContent: "Esc" }), "закрыть"));
  inner.replaceChildren(make("div", { className: "config" }, nav, make("section", { className: "body", id: "cfgbody" })));
  fillSection(true);
}

function importRow(src) {
  const status = (state.imports || {})[src.id];
  const choice = importChoices[src.id] || (importChoices[src.id] = { bookmarks: src.bookmarks > 0, history: src.history > 0 });
  const box = (key, count, label) => {
    const input = make("input", { type: "checkbox", checked: choice[key] && count > 0, disabled: !count });
    input.onchange = () => (choice[key] = input.checked);
    return make("label", { className: "pick" }, input, `${label} (${count})`);
  };
  const running = status && status.state === "running";
  const done = status && status.state === "done";
  const button = make("button", { className: "plain" + (done ? "" : " accent"), disabled: running || done },
    done ? glyph(CHECK) : null, running ? "Переношу" : done ? "Перенесено" : status ? "Повторить" : "Перенести");
  button.style.display = "inline-flex";
  button.style.alignItems = "center";
  button.style.gap = "6px";
  button.onclick = () => {
    if (choice.bookmarks || choice.history) send("import", { id: src.id, name: src.name, bookmarks: choice.bookmarks && src.bookmarks > 0, history: choice.history && src.history > 0 });
  };
  const row = make("div", { className: "source" }, make("b", { textContent: src.name }), box("bookmarks", src.bookmarks, "Закладки"), box("history", src.history, "История"), button);
  if (status && status.text) row.append(make("div", { className: "status " + status.state, textContent: status.text }));
  return row;
}

function renderSources() {
  const box = $("sources");
  if (!box) return;
  if (sources === null) return box.replaceChildren(make("p", { className: "hint", textContent: "Ищу установленные браузеры" }));
  if (!sources.length) return box.replaceChildren(make("p", { className: "hint", textContent: "Другие браузеры не найдены. Этот шаг можно пропустить." }));
  box.replaceChildren(...sources.map(importRow));
}

function welcomePage() {
  sources = null;
  const engineSel = make("select", {}, ...boot.engines.map(([v, t]) => make("option", { value: v, textContent: t })));
  engineSel.value = state.settings.engine;
  engineSel.onchange = () => change("engine", engineSel.value);
  const done = make("button", { className: "big", textContent: "Начать" });
  done.onclick = () => send("finishWelcome");
  inner.replaceChildren(
    make("img", { className: "mark rise", src: "/icon.svg", alt: "", style: "width:46px;height:46px;margin-bottom:16px" }),
    make("h1", { className: "rise", textContent: "Добро пожаловать в Crystal" }),
    make("p", { className: "hint rise", textContent: "Выбери тему и перенеси закладки с историей из браузера, которым пользуешься. Всё это можно поменять потом в настройках." }),
    make("div", { className: "block rise", style: "animation-delay:.05s" }, make("h2", { textContent: "Тема" }), make("div", { id: "welcomeThemes" })),
    make("div", { className: "block rise", style: "animation-delay:.1s" }, make("h2", { textContent: "Поиск" }),
      make("div", { className: "card" }, srow("Поисковик по умолчанию", null, engineSel))),
    make("div", { className: "block rise", style: "animation-delay:.15s" }, make("h2", { textContent: "Перенос из другого браузера" }), make("div", { id: "sources" }),
      make("p", { className: "note", textContent: "Пароли Crystal не переносит: для этого пришлось бы расшифровывать чужое хранилище. Лучше держать их в менеджере паролей." })),
    make("div", { className: "block rise", style: "animation-delay:.2s" }, make("h2", { textContent: "Менеджер паролей" }),
      make("div", { id: "managers" }),
      make("p", { className: "note", textContent: "Пароли безопаснее хранить в менеджере, а не в браузере. Поставь его сейчас или потом в настройках, раздел «Безопасность»." })),
    done);
  renderWelcomeThemes();
  renderSources();
  renderManagers();
  send("sources");
}

function renderWelcomeThemes() {
  const holder = $("welcomeThemes");
  if (holder) holder.replaceChildren(presetCards(true));
}

function renderManagers() {
  const holder = $("managers");
  if (holder) holder.replaceChildren(managerCard());
}

function renderPage() {
  const url = current().url;
  const key = internal(url) ? state.active + url : null;
  const same = key === shownPage;
  shownPage = key;
  $("slot").classList.toggle("blank", url === "");
  inner.classList.toggle("home", url === "");
  if (key === null) {
    if (inner.firstChild) inner.replaceChildren();
    return;
  }
  if (url === "crystal:welcome") {
    if (!same) welcomePage();
    else {
      const mark = JSON.stringify([state.settings.theme, state.settings.accent, state.settings.hue, state.settings.sat, state.settings.oled, state.imports, state.extensions, state.extensionNote]);
      if (inner.dataset.mark !== mark) { renderWelcomeThemes(); renderSources(); renderManagers(); }
      inner.dataset.mark = mark;
    }
  } else if (url === "crystal:settings") {
    const { css, ...rest } = state.settings;
    const mark = JSON.stringify([rest, state.filters, state.armor, state.extensions, state.extensionNote, state.notice, state.sets, state.fonts, settingsTab === "vpn" ? state.vpn : state.vpn.state]);
    if (!same) { settingsPage(); inner.dataset.mark = mark; }
    else if (inner.dataset.mark !== mark) {
      inner.dataset.mark = mark;
      const active = document.activeElement;
      if (!(active && active.matches("textarea") && active.closest(".config"))) fillSection(false);
    }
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

function focusField() {
  wantFocus = false;
  if (zen()) { peek(true); endPeek(3000); }
  const input = $("home") || address;
  input.focus();
  input.select();
}

window.crystal = {
  boot(value) { boot = value; },
  focus() {
    wantFocus = true;
    setTimeout(() => { if (wantFocus && state) focusField(); }, 60);
  },
  palette() { if (state) openPalette(); },
  popupClosed() {
    if (popup) closed = { kind: popup.kind, at: performance.now() };
    popup = null;
    if (zen() && !editing) endPeek(500);
  },
  state(next) {
    const before = state && state.active + current().url;
    state = next;
    if (state.section) {
      settingsTab = state.section;
      if (document.querySelector(".config")) fillSection(true);
    }
    for (const key of Object.keys(preview)) if (state.settings[key] === preview[key]) delete preview[key];
    const tab = current();
    applyLook();
    document.body.classList.toggle("zen", !!state.focus);
    if (!state.focus) document.body.classList.remove("peek");
    const key = JSON.stringify([state.active, state.settings.tabStyle, state.tabs.map(t => [t.id, nameOf(t), t.icon, t.loading, t.playing, t.muted, t.live, t.awake, t.pinned, t.url === "" || t.url.startsWith("crystal:")])]);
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
    $("star").hidden = internal(tab.url) || armored(tab.url);
    $("star").classList.toggle("on", state.bookmarked);
    const shield = $("shield");
    shield.hidden = !state.host;
    const secure = /^https:/.test(tab.url);
    $("lock").hidden = !secure;
    $("lens").hidden = secure;
    shield.disabled = !state.settings.shield;
    shield.classList.toggle("off", !state.guarded);
    shield.title = !state.settings.shield ? "Блокировка выключена в настройках"
      : state.guarded ? `Реклама на ${state.host} блокируется. Нажми, чтобы разрешить`
      : `Реклама на ${state.host} разрешена. Нажми, чтобы блокировать`;
    const badge = $("blocked");
    const count = state.guarded ? tab.blocked : 0;
    badge.hidden = count === 0;
    const label = count > 99 ? "99+" : String(count);
    if (badge.textContent !== label) badge.textContent = label;
    $("models").classList.toggle("on", state.ai);
    $("notesBtn").classList.toggle("on", state.notes);
    if (state.vpn.configured && !vpnHad) vpnDraft = "";
    vpnHad = state.vpn.configured;
    const vpnButton = $("vpnBtn");
    vpnButton.className = "key vpn " + (state.vpn.on || state.vpn.busy ? state.vpn.state : "");
    vpnButton.title = "VPN: " + state.vpn.text.toLowerCase();
    const vpnKey = JSON.stringify([state.vpn.state, state.vpn.on, state.vpn.text, state.vpn.name, state.vpn.restart]);
    if (vpnKey !== vpnPopupKey) {
      vpnPopupKey = vpnKey;
      if (popup && popup.kind === "vpn") openPopup("vpn", popup.anchor, popup.width, popup.data, false);
    }
    const extensions = JSON.stringify([state.extensions, state.extensionNote]);
    if (extensions !== extensionsKey) {
      extensionsKey = extensions;
      if (popup && popup.kind === "extensions") openPopup(popup.kind, popup.anchor, popup.width, popup.data, false);
    }
    document.body.classList.toggle("settings", tab.url === "crystal:settings");
    $("back").hidden = $("forward").hidden = $("reload").hidden = !state.settings.nav;
    $("models").hidden = !state.settings.aiButton;
    renderMarks();
    document.body.classList.toggle("maximized", state.maximized);
    $("maximize").title = state.maximized ? "Свернуть в окно" : "Развернуть";
    const active = state.downloads.filter(d => d.state === "active");
    $("downloads").hidden = !state.downloads.length;
    $("downloads").classList.toggle("busy", active.length > 0);
    const ready = state.update && state.update.ready;
    const upd = $("updateBtn");
    if (upd.hidden !== !ready) { upd.hidden = !ready; layout(); }
    if (ready) upd.title = `Установить Crystal ${ready}: браузер перезапустится с теми же вкладками`;
    trackDownloads();
    watchDownloads();
    document.body.classList.toggle("full", state.fullscreen);
    document.body.classList.toggle("incognito", !!state.private);
    if ($("incog").hidden !== !state.private) { $("incog").hidden = !state.private; layout(); }
    renderSide();
    renderPage();
    showToast(state.toast);
    layout();
    if (wantFocus) focusField();
  },
  sources(list) {
    sources = list;
    renderSources();
  },
  suggest(text, found, search) {
    if (!editing || text !== editing.value) return;
    const remote = lookup && text.startsWith(lookup.text) ? lookup.remote.filter(p => p.toLowerCase().startsWith(text.trim().toLowerCase())) : [];
    lookup = { text, found, search, remote };
    picked = 0;
    buildOptions();
  },
  remote(text, list) {
    if (!editing || !lookup || text !== editing.value || lookup.text !== text) return;
    lookup.remote = list;
    buildOptions();
  },
  notes(data) {
    if (!state || !state.notes || data.host !== state.host) return;
    notesData = data;
    if (!data.host) notesTab = "general";
    fillNotes();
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
      const tiles = data.tiles.map(tileNode);
      const plus = make("div", { className: "tile" }, add, make("span", { textContent: "Добавить" }));
      plus.style.setProperty("--i", tiles.length);
      $("tiles").replaceChildren(...tiles, plus);
    }
  },
};

new ResizeObserver(layout).observe($("slot"));
new ResizeObserver(layout).observe($("side"));
send("ready");
