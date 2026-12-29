"use strict";

const lang = window.CRYSTALFY_LANG;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const store = {
  get(k, d) { try { const v = localStorage.getItem("cf." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  raw(k) { try { return localStorage.getItem("cf." + k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem("cf." + k, JSON.stringify(v)); return true; } catch { return false; } }
};

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const fmt = sec => {
  if (!isFinite(sec) || sec < 0) return "0:00";
  return `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
};

const THEMES = [
  { id: "crystal", name: "Crystal Mono", note: "Фирменная, черно-белая", mono: true, c: ["#050505", "#111111", "#ffffff", "#5a5a5a"] },
  { id: "paper", name: "Paper", note: "Белая с черным", mono: true, c: ["#f2f2f2", "#ffffff", "#0a0a0a", "#9a9a9a"] },
  { id: "amethyst", name: "Amethyst", note: "Фиолетовая", c: ["#08070c", "#14121b", "#9b7bf0", "#2a6bd8"] },
  { id: "obsidian", name: "Obsidian Gold", note: "Черный и золото", c: ["#050505", "#101010", "#e8d9b0", "#3a3a3a"] },
  { id: "midnight", name: "Midnight Green", note: "В духе Spotify", c: ["#000000", "#0d0d0d", "#1ed760", "#0f5c2e"] },
  { id: "apple", name: "Cupertino", note: "В духе Apple Music", c: ["#111113", "#1c1c1e", "#fa2d48", "#3b0f4f"] },
  { id: "cloud", name: "Orange Cloud", note: "В духе SoundCloud", c: ["#0b0908", "#161210", "#ff5500", "#8a2e00"] },
  { id: "sakura", name: "Sakura", note: "Розовый вечер", c: ["#120b10", "#1e1219", "#ff8fc7", "#5a2a6a"] },
  { id: "nord", name: "Nord", note: "Холодный север", c: ["#1d222b", "#2a303b", "#88c0d0", "#a3be8c"] },
  { id: "retro", name: "Synthwave", note: "Неон 80-х", c: ["#08011a", "#150535", "#ff2fd3", "#00f0ff"] },
  { id: "light", name: "Daylight", note: "Светлая", c: ["#eceaf3", "#ffffff", "#6b4fd8", "#2a6bd8"] }
];

const events = (() => {
  const map = new Map();
  return {
    on(name, fn) { if (!map.has(name)) map.set(name, new Set()); map.get(name).add(fn); return () => map.get(name)?.delete(fn); },
    emit(name, data) { map.get(name)?.forEach(fn => { try { fn(data); } catch (e) { console.error(`[event ${name}]`, e); } }); }
  };
})();

const state = {
  tracks: [],
  queue: [],
  index: -1,
  shuffle: store.get("shuffle", false),
  repeat: store.get("repeat", 0),
  liked: new Set(store.get("likedIds", [])),
  view: "home",
  param: null,
  tab: "lyrics",
  query: "",
  theme: store.get("theme", "crystal"),
  dynAccent: store.get("dynAccent", true),
  viz: store.get("viz", true),
  smooth: store.get("smooth", false),
  eco: store.get("eco", false),
  lyricIndex: -1,
  via: null
};

const audio = new Audio();
audio.preload = "metadata";
const { MOST, gain, level } = CRYSTALFY_LOUDNESS;
store.set("volume", CRYSTALFY_LOUDNESS.first(store.get("volume", null), store.get("appVersion", "")));
audio.volume = store.get("volume");

const engines = new Map();
let bands = [];
const tone = list => { bands = list; engines.forEach(e => e.tone?.(bands)); };
const remote = new Map();

const media = {
  engine: null,
  get el() { return this.engine || audio; },
  get currentTime() { return this.el.currentTime || 0; },
  set currentTime(v) { this.el.currentTime = v; },
  get duration() {
    const heard = this.el.duration;
    return heard === Infinity ? current()?.duration || heard : heard;
  },
  get paused() { return this.el.paused; },
  get src() { return this.engine ? "engine" : audio.getAttribute("src"); },
  get volume() { return audio.volume; },
  set volume(v) { audio.volume = v; engines.forEach(e => { e.volume = v; }); },
  get level() { return level(audio.volume); },
  set level(x) { this.volume = gain(x); },
  get playbackRate() { return audio.playbackRate; },
  set playbackRate(v) { audio.playbackRate = v; },
  get preservesPitch() { return audio.preservesPitch; },
  set preservesPitch(v) { audio.preservesPitch = v; },
  play() { return this.el.play(); },
  pause() { return this.el.pause(); }
};

const forgetsVolume = navigator.userAgent.includes("Linux") && !/Chrome|Firefox/.test(navigator.userAgent);

const volumeNode = ctx => {
  const node = ctx.createGain();
  const follow = () => { node.gain.value = audio.muted ? 0 : audio.volume; };
  audio.addEventListener("volumechange", follow);
  follow();
  return node;
};

const graph = {
  ctx: null,
  source: null,
  analyser: null,
  filters: [],
  ensure() {
    if (this.ctx) return this.ctx;
    this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "playback" });
    this.source = this.ctx.createMediaElementSource(audio);
    if (forgetsVolume) this.source = this.source.connect(volumeNode(this.ctx));
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.55;
    this.analyser.connect(this.ctx.destination);
    this.rebuild();
    events.emit("graph", this.ctx);
    return this.ctx;
  },
  addFilter(input, output = input, order = 0) {
    const f = { input, output, order };
    this.filters.push(f);
    this.filters.sort((a, b) => a.order - b.order);
    this.rebuild();
    return () => {
      this.filters = this.filters.filter(x => x !== f);
      try { f.output.disconnect(); } catch {}
      this.rebuild();
    };
  },
  rebuild() {
    if (!this.ctx) return;
    try { this.source.disconnect(); } catch {}
    this.filters.forEach(f => { try { f.output.disconnect(); } catch {} });
    let node = this.source;
    this.filters.forEach(f => { node.connect(f.input); node = f.output; });
    node.connect(this.analyser);
  }
};

const registry = {
  lyricsFinder: null,
  upgraders: [],
  search: new Map(),
  pages: new Map(),
  tabs: new Map(),
  commands: new Set(),
  playlists: new Map()
};

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}

function coverFor(key) {
  const h = hash(key);
  const a = h % 360;
  const b = (a + 40 + (h >> 9) % 120) % 360;
  const ang = (h >> 3) % 360;
  return { hue: a, hue2: b, css: `linear-gradient(${ang}deg, hsl(${a} 80% 60%), hsl(${b} 75% 32%))` };
}

const artUrl = (art, size) => `url('${String(size ? CRYSTALFY_ART(String(art), size) : art).replace(/['"\\\s<>()]/g, c => "%" + c.charCodeAt(0).toString(16).padStart(2, "0"))}')`;
const artCss = (art, size) => `${artUrl(art, size)} center/${/i\.ytimg\.com\/vi\/.*\/hqdefault/.test(art) ? "auto 134%" : "cover"}`;

function softPaint(canvas, css) {
  if (canvas.softCss === css) return;
  canvas.softCss = css;
  const art = css.match(/url\(['"]?([^'")]+)/)?.[1];
  canvas.width = canvas.height = 1;
  canvas.classList.toggle("photo", !!art);
  canvas.style.background = art ? css.slice(css.indexOf("no-repeat,") + 10) : css;
  if (!art) return;
  const img = new Image();
  img.onload = () => {
    if (canvas.softCss !== css) return;
    const tiny = document.createElement("canvas");
    tiny.width = tiny.height = 7;
    const t = tiny.getContext("2d");
    t.imageSmoothingQuality = "high";
    t.drawImage(img, 0, 0, 7, 7);
    canvas.width = canvas.height = 64;
    const g = canvas.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(tiny, 0, 0, 64, 64);
  };
  img.src = CRYSTALFY_ART(art, "row");
}

function makeTrack(data) {
  const id = data.id || "t" + Math.random().toString(36).slice(2, 10);
  const cover = coverFor((data.album || "") + data.artist);
  const plain = cover.css;
  const paint = size => (data.art ? `${artCss(data.art, size)} no-repeat, ${plain}` : plain);
  Object.assign(cover, { css: paint(), tile: paint("tile"), row: paint("row") });
  return { lyrics: [], src: null, duration: 0, album: "", ...data, id, cover };
}

const PROXY_HOSTS = ["api.soundcloud.com", "secure.soundcloud.com", "soundcloud.com", "on.soundcloud.com", "open.spotify.com", "spotify.link", "music.apple.com", "musicbrainz.org", "www.youtube.com"];
const native = window.__TAURI__?.core;
const netFault = (kind, message, status = null) => Object.assign(new Error(message), { kind, status });
const faultKind = e => {
  if ([401, 403, 451].includes(e?.status)) return "access";
  if (e?.status === 429) return "rate-limit";
  if (e?.kind && ["timeout", "network", "access", "rate-limit", "invalid-response", "cancelled", "playback"].includes(e.kind)) return e.kind;
  return e?.name === "AbortError" ? "cancelled" : e?.name === "TimeoutError" ? "timeout" : "playback";
};
function playbackDiagnostic(stage, provider, e, started = null) {
  const item = {
    stage, provider: /^[a-z0-9_-]+$/i.test(provider || "") ? provider : "unknown",
    kind: e ? faultKind(e) : "ok", status: Number.isInteger(e?.status) ? e.status : null,
    ms: started === null ? null : Math.max(0, Math.round(performance.now() - started))
  };
  state.lastPlaybackDiagnostic = item;
  events.emit("playbackdiagnostic", item);
  if (e) console.warn("[playback]", item);
  return item;
}
async function nativeFetch(url, opts) {
  const headers = Object.fromEntries(new Headers(opts.headers || {}));
  let r;
  try { r = await native.invoke("net_fetch", { req: { url, method: opts.method || "GET", headers, body: opts.body ? String(opts.body) : "" } }); }
  catch { throw netFault("network", "Сервис не отвечает, проверь интернет"); }
  const h = { "Content-Type": r.contentType || "text/plain" };
  if (r.retryAfter) h["Retry-After"] = r.retryAfter;
  const res = new Response([204, 205, 304].includes(r.status) ? null : r.body, { status: r.status, headers: h });
  return Object.assign(res, { finalUrl: r.url || url });
}
const within = (job, ms, message = "Сервис не отвечает, проверь интернет", signal = null) => {
  if (signal?.aborted) { Promise.resolve(job).catch(() => {}); return Promise.reject(netFault("cancelled", "Запрос отменён")); }
  let timer, abort;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(netFault("timeout", message)), Math.max(1, ms));
    abort = () => reject(netFault("cancelled", "Запрос отменён"));
    signal?.addEventListener("abort", abort, { once: true });
  });
  return Promise.race([job, limit]).finally(() => { clearTimeout(timer); signal?.removeEventListener("abort", abort); });
};
async function netFetch(url, opts = {}) {
  const host = new URL(url).host;
  if (host === "api.music.yandex.net") throw netFault("access", "Закрытый API Яндекс Музыки недоступен. Используй официальный плеер.", 403);
  const proxied = PROXY_HOSTS.includes(host);
  const { signal, timeoutMs = 15000, ...req } = opts;
  const deadline = Math.min(15000, Math.max(1, timeoutMs));
  const began = performance.now();
  if (signal?.aborted) throw netFault("cancelled", "Запрос отменён");
  if (native && proxied) return within(nativeFetch(url, req), deadline, undefined, signal);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, deadline);
  try {
    try { return await fetch(url, { ...req, signal: controller.signal }); }
    catch {
      if (signal?.aborted) throw netFault("cancelled", "Запрос отменён");
      if (controller.signal.aborted) throw netFault("timeout", "Сервис не отвечает, проверь интернет");
      const headers = new Headers(req.headers || {});
      if (host === "api.music.yandex.net" || headers.has("Authorization") || headers.has("Cookie") || !location.protocol.startsWith("http") || !proxied)
        throw netFault("network", "Сервис не отвечает, проверь интернет");
      const remaining = deadline - (performance.now() - began);
      if (remaining <= 0) throw netFault("timeout", "Сервис не отвечает, проверь интернет");
      const r = await fetch("/proxy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, method: req.method || "GET", headers: req.headers || {}, body: req.body || "" }), signal: controller.signal });
      if (r.status === 404 || r.status === 405) throw netFault("network", Crystal.phone?.safari ? "Safari сюда не пускает. Сделай это в Crystalfy на компьютере или Android" : "Запусти Crystalfy как приложение");
      return r;
    }
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}

const shelf = { list: null, size: 0, tracks: new Map() };
const byId = id => {
  if (shelf.list !== state.tracks || shelf.size !== state.tracks.length) Object.assign(shelf, { list: state.tracks, size: state.tracks.length, tracks: new Map(state.tracks.map(t => [t.id, t])) });
  return shelf.tracks.get(id) || remote.get(id) || null;
};

const SAVE_FIELDS = ["id", "title", "artist", "album", "art", "duration", "src", "engine", "ref", "source", "link", "preview", "genre", "provider", "needsMatch", "full", "home", "tried", "badRefs", "matchedBy", "upgradedFrom"];
const transientStream = src => {
  if (!src || !/^https?:/.test(src)) return false;
  try {
    const u = new URL(src);
    return !!(u.username || u.password) || [...u.searchParams.keys()].some(k =>
      /^(?:token|access_token|auth|authorization|signature|sig|expires|expire|policy|key-pair-id|x-amz-.+|x-goog-.+)$/i.test(k));
  } catch { return false; }
};
const packTrack = t => {
  const packed = Object.fromEntries(SAVE_FIELDS.map(k => [k, t[k]]));
  if (transientStream(packed.src)) Object.assign(packed, { src: null, engine: null, needsMatch: true, tried: null, matchedBy: null });
  return packed;
};
const reuse = (list, old, more = {}) => {
  const known = new Map(old.map(t => [t.id, t]));
  return list.map(d => (known.has(d.id) ? Object.assign(known.get(d.id), d) : makeTrack({ ...d, ...more })));
};
function saveRemoteLibrary() {
  store.set("saved", state.tracks.filter(t => t.remote).map(packTrack));
}
function restoreRemoteLibrary() {
  const seen = new Set();
  store.get("saved", []).forEach(d => {
    if (seen.has(d.id)) return;
    seen.add(d.id);
    state.tracks.push(makeTrack({ ...d, ...(transientStream(d.src) ? { src: null, engine: null, needsMatch: true, tried: null, matchedBy: null } : {}), remote: true }));
  });
  if (store.get("likedIds", null)) return;
  store.get("liked", []).forEach(key => {
    const same = state.tracks.filter(t => trackKey(t) === key);
    const one = same.findLast(t => !t.preview) || same.at(-1);
    if (one) state.liked.add(one.id);
  });
  store.set("likedIds", [...state.liked]);
}

const trackKey = t => t.title + "\u0001" + t.artist;
const isLiked = t => state.liked.has(t.id);
const sameTrack = (a, b) => !!a && !!b && (a.id === b.id || !!a.link && a.link === b.link);

function parseLrc(text) {
  const out = [];
  text.split(/\r?\n/).forEach(line => {
    const tags = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    const body = line.replace(/\[[^\]]*\]/g, "").trim();
    tags.forEach(m => out.push({ t: +m[1] * 60 + +m[2], text: body || "♪" }));
  });
  return out.sort((a, b) => a.t - b.t);
}

async function addFiles(files) {
  const list = [...files];
  for (const f of list.filter(f => /\.plugin\.js$/i.test(f.name))) events.emit("plugin-file", f);
  for (const f of list.filter(f => /\.crystaltheme\.json$/i.test(f.name))) Crystal.customThemes?.importTheme(f);
  for (const f of list.filter(f => /\.(csv|txt|xml)$/i.test(f.name))) events.emit("playlist-file", f);
  const lrcs = new Map();
  for (const f of list.filter(f => /\.lrc$/i.test(f.name))) lrcs.set(f.name.replace(/\.lrc$/i, "").toLowerCase(), await f.text());
  if (lrcs.size && current()) {
    current().lyrics = parseLrc([...lrcs.values()][0]);
    current().lyricsPlain = false;
    state.lyricIndex = -1;
    events.emit("words", current());
    renderPanel();
    renderFsLyrics();
    toast("Текст песни подключен");
  } else if (list.some(f => f.type.startsWith("audio/"))) toast("Песни теперь только из поиска. Сюда можно бросить плагин, тему, .lrc или файл плейлиста");
}

const current = () => byId(state.queue[state.index]);

function tracksFor(id) {
  const custom = registry.playlists.get(id);
  if (custom) return custom.tracks();
  if (id === "liked") return state.tracks.filter(isLiked);
  return state.tracks;
}

const ICONS = {
  play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.5-9.3C1.2 8.4 3.3 5 6.8 5c2 0 3.4 1.1 4.2 2.3h2C13.8 6.1 15.2 5 17.2 5c3.5 0 5.6 3.4 4.3 6.7C19.5 16.4 12 21 12 21z"/></svg>',
  heartLine: '<svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.5-9.3C1.2 8.4 3.3 5 6.8 5c2 0 3.4 1.1 4.2 2.3h2C13.8 6.1 15.2 5 17.2 5c3.5 0 5.6 3.4 4.3 6.7C19.5 16.4 12 21 12 21zm0-2.4c2.3-1.6 6.3-4.6 7.6-7.6.8-2-.4-4-2.4-4-1.4 0-2.4.9-3 2.3h-4.4C9.2 7.9 8.2 7 6.8 7c-2 0-3.2 2-2.4 4 1.3 3 5.3 6 7.6 7.6z"/></svg>',
  note: '<svg viewBox="0 0 24 24"><path d="M9 3h12v12.5a3.5 3.5 0 1 1-2-3.2V7h-8v10.5A3.5 3.5 0 1 1 9 14.3z"/></svg>',
  repeat: '<svg viewBox="0 0 24 24"><path d="M7 7h10V4l4 4-4 4V9H7v3H5V9a2 2 0 0 1 2-2zm10 10H7v3l-4-4 4-4v3h10v-3h2v3a2 2 0 0 1-2 2z"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M3 5h14v2H3zm0 6h14v2H3zm0 6h9v2H3zm16-4 4 3-4 3z"/></svg>',
  shuffle: '<svg viewBox="0 0 24 24"><path d="M17 4l4 4-4 4V9h-2.6l-7 9H3v-2h3.4l7-9H17zM3 7h4.4l2 2.6-1.3 1.6L6.4 9H3zm12.4 8H17v-3l4 4-4 4v-3h-2.6l-2.1-2.7 1.3-1.6z"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 16.5 15.5 5 19 8.5 7.5 20H4zM17 3.5l3.5 3.5-1 1L16 4.5z"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>',
  smart: '<svg viewBox="0 0 24 24"><path d="M10 3l1.9 5.1L17 10l-5.1 1.9L10 17l-1.9-5.1L3 10l5.1-1.9zM18 14l1 2.6 2.6 1L19 18.6 18 21.2l-1-2.6-2.6-1 2.6-1z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4zM6 9h12l-1 12H7z"/></svg>'
};

const collage = arts => arts.map((art, i) => `${artUrl(art, "row")} ${["left top", "right top", "left bottom", "right bottom"][i]}/50% 50% no-repeat`).join(", ");

function playlistCover(p, tracks) {
  if (p.art) return artCss(p.art, "tile");
  const arts = tracks.filter(t => t.art).slice(0, 4);
  if (!p.icon && arts.length >= 4) return collage(arts.map(t => t.art));
  if (!p.icon && arts.length) return arts[0].cover.tile;
  return p.color;
}

function playlists() {
  const base = [
    { id: "liked", name: "Любимые треки", color: "linear-gradient(135deg, #ff4f7b, #7b2ff7)", icon: ICONS.heart, fixed: true }
  ];
  registry.playlists.forEach((p, id) => base.push({ ...p, id, icon: p.icon || null }));
  return base.map(p => {
    const tracks = tracksFor(p.id);
    return { ...p, mine: !!p.edit, n: tracks.length, coverCss: playlistCover(p, tracks), dur: tracks.reduce((a, t) => a + (t.duration || 0), 0) };
  });
}

const TILES = 6;
const ownName = p => (p.mine ? ' translate="no"' : "");
const quickLists = (most = Infinity) => `<div class="quick" style="margin-top:0">${playlists().slice(0, most).map(p => `<button class="quick-item" data-pl="${p.id}"${ownName(p)}>${plCover(p)}${esc(p.name)}</button>`).join("")}</div>`;
const plCover = (p, cls = "") => `<span class="pl-cover ${cls}" style="background:${esc(p.coverCss)}">${p.icon && !p.art ? p.icon : ""}</span>`;

function shuffleArr(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const QUEUE_LOW = 3;
const EXTEND_WAIT = 12000;
let origin = { source: null, mix: "in", playlist: null };
let extending = null;
const feeders = [];
let straight = null;
const originId = t => (origin.source === "auto" ? t?.source : origin.source);

const admit = list => {
  list.forEach(t => { if (!state.tracks.includes(t)) remote.set(t.id, t); });
  return list.map(t => t.id);
};

function matchAhead() {
  const reach = Crystal.phone?.safari ? 6 : 1;
  state.queue.slice(state.index + 1, state.index + 1 + reach).map(byId).forEach(t => { if (t && worthMatching(t, true)) matchTrack(t, true); });
}

const IDLE = 180000;
const idle = new Map();
const wanted = engine => media.engine === engine || !state.via && state.queue.slice(state.index + 1, state.index + 4).some(id => engines.get(byId(id)?.engine) === engine);

function restLater(engine) {
  clearTimeout(idle.get(engine));
  idle.set(engine, setTimeout(() => { wanted(engine) ? restLater(engine) : engine.rest(); }, IDLE));
}

function watchIdle(engine) {
  const { load, stop } = engine;
  engine.load = t => { clearTimeout(idle.get(engine)); return load.call(engine, t); };
  engine.stop = () => { stop.call(engine); restLater(engine); };
}

function grow(job) {
  extending = job;
  job.finally(() => { if (extending === job) extending = null; });
  return job;
}

function extendQueue() {
  if (extending) return extending;
  let fed;
  for (const feed of feeders) if ((fed = feed()) !== undefined) break;
  if (fed) return grow(fed);
  const t = current();
  const id = originId(t);
  const provider = registry.search.get(id);
  if (fed === null || !provider?.more || state.queue.length - state.index - 1 > QUEUE_LOW) return null;
  const mine = origin;
  return grow(Promise.resolve().then(() => provider.more(t)).then(items => {
    if (origin !== mine) return;
    const names = new Set(state.queue.map(byId).filter(Boolean).map(songKey));
    const fresh = (items || []).map(x => makeTrack({ ...x, provider: x.provider || id })).filter(x => !(provider.pure && (x.preview || x.needsMatch)) && !names.has(songKey(x)) && names.add(songKey(x)));
    enqueue(fresh);
    matchAhead();
  }).catch(e => playbackDiagnostic("more", id, e)));
}

async function playList(list, i = 0, { source = null, mix = "in", playlist = null, once = false } = {}) {
  if (!list.length) return;
  if (registry.search.get(source)?.pure) {
    const first = list[i];
    list = list.filter(t => t === first || !t.preview && !t.needsMatch);
    i = list.indexOf(first);
  }
  origin = { source, mix, playlist, once };
  extending = null;
  straight = null;
  state.queue = admit(list);
  if (state.shuffle) i = mingle(i);
  state.index = i;
  events.emit("list");
  if (state.shuffle) events.emit("shuffled", true);
  await load(true);
}

function mingle(i) {
  straight = [...state.queue];
  const first = state.queue.splice(i, 1)[0];
  shuffleArr(state.queue).unshift(first);
  return 0;
}

function straighten() {
  if (!straight) return;
  const now = state.queue[state.index];
  const own = new Set(straight);
  const kept = new Set(state.queue);
  const rest = state.queue.slice(state.index + 1).filter(id => !own.has(id));
  const line = straight.filter(id => kept.has(id));
  if (!own.has(now)) line.splice(line.indexOf(state.queue.slice(0, state.index).findLast(id => own.has(id))) + 1, 0, now);
  state.queue = [...line, ...rest];
  state.index = line.indexOf(now);
  straight = null;
}

function setShuffle(on) {
  if (on === state.shuffle) return;
  state.shuffle = on;
  store.set("shuffle", on);
  $("#shuffleBtn").classList.toggle("on", on);
  if (state.queue.length) {
    if (on) state.index = mingle(state.index);
    else straighten();
  }
  events.emit("shuffled", on);
  if (state.tab === "queue") renderPanel();
}

function flipShuffle() {
  setShuffle(!state.shuffle);
  toast(state.shuffle ? "Перемешивание включено" : "Перемешивание выключено, очередь снова по порядку");
}

function setAhead(ids) {
  state.queue = [...state.queue.slice(0, state.index + 1), ...ids];
  if (state.tab === "queue") renderPanel();
}

function dequeue(ids) {
  const drop = new Set(ids);
  setAhead(state.queue.slice(state.index + 1).filter(id => !drop.has(id)));
}

function enqueue(list) {
  const known = new Set(state.queue);
  setAhead([...state.queue.slice(state.index + 1), ...admit(list).filter(id => !known.has(id) && known.add(id))]);
}

function reorder(ids) {
  const rest = state.queue.slice(state.index + 1);
  const own = new Set(rest);
  if (ids.length === rest.length && ids.every(id => own.has(id))) setAhead(ids);
}

function arrange(ids, fresh = []) {
  admit(fresh);
  setAhead(ids);
  matchAhead();
}

function relay(ids, index) {
  state.queue = ids;
  state.index = index;
  if (state.tab === "queue") renderPanel();
  matchAhead();
}

function restore(list, i, { source = null, mix, playlist = null } = {}) {
  origin = { source, mix: mix === "after" ? mix : "in", playlist };
  straight = null;
  state.queue = admit(list);
  state.index = i;
  park();
  updateNowPlaying();
  if (state.tab === "queue") renderPanel();
}

const queueInfo = () => ({ ids: [...state.queue], index: state.index, ...origin });

const FALLBACK = 8;
const MATCH_LIMIT = 15000;
const MATCH_ATTEMPT = 8000;
const MATCH_PATIENCE = 2500;
const RETRY_AFTER = 5 * 60 * 1000;
const matching = new Map();
const matchFailures = new WeakMap();
const failedMatchers = new WeakMap();

function failedProviders(t) {
  const recent = failedMatchers.get(t);
  return recent && Date.now() - recent.at < RETRY_AFTER ? recent.ids : new Set();
}
const matchers = (t, costly) => registry.upgraders
  .filter(u => u.order < FALLBACK && !failedProviders(t).has(u.id) && (!u.costly || costly && u.ready()) && (!u.onPlay || costly))
  .sort((a, b) => a.order - b.order);

const officialOnly = t => t.source === "yandex" && !t.engine && !t.src && !!Crystal.services?.yandexPlayback?.link(t);
const worthMatching = (t, costly = false) => {
  if (String(t.id).startsWith("ya_link_") || !t.preview && !t.needsMatch && !officialOnly(t)) return false;
  const list = matchers(t, costly);
  const fresh = t.tried && Date.now() - t.tried.at < RETRY_AFTER;
  return list.length > 0 && !(fresh && list.every(u => t.tried.by.includes(u.id)));
};

async function findFull(t, costly, signal = null) {
  const list = matchers(t, costly);
  const free = list.filter(u => !u.costly);
  const tried = [];
  const hits = new Map();
  const began = performance.now(), deadline = began + MATCH_LIMIT;
  const remain = () => deadline - performance.now();
  const look = async u => {
    if (remain() <= 0 || signal?.aborted) return null;
    const controller = new AbortController();
    try {
      const found = await within(Promise.resolve().then(() => u.find(t, { signal: controller.signal })), Math.min(MATCH_ATTEMPT, remain()), "Источник не ответил вовремя", signal);
      tried.push(u.id);
      if (found && !found.preview && !t.badRefs?.includes(found.ref)) return { ...found, matchedBy: u.id };
      return null;
    } catch (e) {
      if (signal?.aborted) return null;
      matchFailures.set(t, faultKind(e));
      playbackDiagnostic("match", u.id, e, began);
      return null;
    } finally { controller.abort(); }
  };
  const jobs = free.map(u => look(u).then(hit => { hits.set(u.id, hit); return hit; }));
  for (const [i, job] of jobs.entries()) {
    let poll;
    const other = new Promise(done => {
      poll = setInterval(() => {
        if (signal?.aborted || remain() <= 0 || performance.now() - began > MATCH_PATIENCE && free.slice(i + 1).some(u => hits.get(u.id))) done(null);
      }, 100);
    });
    let hit;
    try { hit = await Promise.race([job, other]); } finally { clearInterval(poll); }
    if (hit) return { hit, tried };
    if (signal?.aborted || remain() <= 0) break;
  }
  for (const u of list.filter(u => u.costly)) {
    if (signal?.aborted || remain() <= 0) break;
    const hit = await look(u);
    if (hit) return { hit, tried };
  }
  return { hit: null, tried };
}

function applyMatch(t, found) {
  const art = t.art;
  if (found.preview && t.duration > 31) t.full ||= t.duration;
  t.home ||= t.link || "";
  Object.assign(t, { preview: false, needsMatch: false }, found, { upgradedFrom: t.provider || t.source, provider: found.provider });
  if (t.art !== art) t.cover = makeTrack({ ...t }).cover;
  if (t.remote) saveRemoteLibrary();
  events.emit("matched", t);
}

async function findPreview(t, token, signal) {
  const deadline = performance.now() + MATCH_ATTEMPT;
  for (const u of registry.upgraders.filter(u => u.order >= FALLBACK && !failedProviders(t).has(u.id)).sort((a, b) => a.order - b.order)) {
    const remaining = deadline - performance.now();
    if (signal?.aborted || remaining <= 0 || token !== loadToken) return;
    const controller = new AbortController();
    try {
      const found = await within(Promise.resolve().then(() => u.find(t, { signal: controller.signal })), remaining, "Источник не ответил вовремя", signal);
      if (signal?.aborted || token !== loadToken) return;
      if (found) return applyMatch(t, { ...found, matchedBy: u.id });
    } catch (e) { if (!signal?.aborted) { matchFailures.set(t, faultKind(e)); playbackDiagnostic("preview", u.id, e); } }
    finally { controller.abort(); }
  }
}

function matchTrack(t, costly = false) {
  const key = `${t.id}|${costly}`;
  if (matching.has(key)) return matching.get(key);
  const job = findFull(t, costly).then(({ hit, tried }) => {
    if (hit) applyMatch(t, hit);
    else {
      const previous = t.tried && Date.now() - t.tried.at < RETRY_AFTER ? t.tried.by : [];
      if (tried.length) t.tried = { at: Date.now(), by: [...new Set([...previous, ...tried])] };
      if (t.remote) saveRemoteLibrary();
      events.emit("matched", t);
    }
    refreshBadges(t);
    return !!hit;
  }).finally(() => matching.delete(key));
  matching.set(key, job);
  return job;
}

function retryElsewhere(t) {
  if (!t.matchedBy) return false;
  const ids = failedProviders(t);
  if (ids.has(t.matchedBy) || ids.size >= 6) return false;
  ids.add(t.matchedBy);
  failedMatchers.set(t, { at: Date.now(), ids });
  media.engine?.stop();
  Object.assign(t, { engine: null, ref: null, src: null, needsMatch: true, preview: false, tried: null, matchedBy: null, link: t.home || t.link, provider: t.upgradedFrom });
  if (t.remote) saveRemoteLibrary();
  events.emit("matched", t);
  load(true);
  return true;
}

let sweeping = null;
async function sweep(id) {
  if (sweeping) { sweeping.next = id; return; }
  const run = sweeping = { id, next: null };
  const skip = new Set();
  const worker = async () => {
    while (registry.playlists.has(run.id) || run.id === "liked") {
      const t = tracksFor(run.id).find(x => !skip.has(x.id) && worthMatching(x));
      if (!t) break;
      skip.add(t.id);
      await matchTrack(t);
      paintFull();
      if (run.next && run.next !== run.id) { Object.assign(run, { id: run.next, next: null }); skip.clear(); }
    }
  };
  paintFull();
  await Promise.all([worker(), worker()]);
  sweeping = null;
  paintFull();
}

function paintFull() {
  const el = $("#plFull");
  if (!el || state.view !== "playlist") return;
  const all = tracksFor(state.param);
  const short = all.filter(t => t.preview || t.needsMatch).length;
  const busy = sweeping?.id === state.param;
  el.hidden = !short && !busy;
  const key = registry.upgraders.some(u => u.costly && u.ready());
  el.innerHTML = `<span>${busy ? '<i class="pl-spin"></i>' : ""}Целиком играют ${all.length - short} из ${all.length}${busy ? ", ищу остальные" : ""}</span>${!busy && short && !key ? '<button class="chip" data-view-go="plugins" data-focus-plugin="youtube">Добрать остальные через YouTube</button>' : ""}`;
}

function refreshBadges(t) {
  $$("table.tracks[data-list]").forEach(table => {
    const list = lists[table.dataset.list] || [];
    $$("tr.row", table).forEach(row => {
      const x = list[+row.dataset.i];
      if (x?.id !== t.id) return;
      $(".t-album", row).innerHTML = albumCell(x);
      row.lastElementChild.textContent = lengthOf(x);
    });
  });
}

const wait = ms => new Promise(done => setTimeout(done, ms));
const playing = () => (state.via ? { ...current(), ...state.via } : current());
const outside = () => { const id = playing()?.engine; return id ? registry.search.get(id)?.name || id : ""; };
const deaf = () => { const engine = engines.get(playing()?.engine); return !!engine && (engine.deaf ?? true); };

let loadToken = 0;
let goal = 0;
let playbackWatch = 0;
let failedToken = -1;
let skipTimer = 0;
let playbackStarted = null;
let playRequest = 0;
let loadController = null;
const stopPlaybackWatch = () => { clearInterval(playbackWatch); playbackWatch = 0; };
const clearSkip = () => { clearTimeout(skipTimer); skipTimer = 0; };
function skipFailed(token) {
  clearSkip();
  skipTimer = setTimeout(() => {
    if (token !== loadToken) return;
    if (state.index + 1 < state.queue.length) {
      state.index++;
      load(true);
    } else if (state.repeat !== 1 && extendQueue()) awaitMore(true);
  }, 1200);
}
const LOST = 3;
let lost = 0;
function noNetwork(token, kind, at) {
  lost = kind === "timeout" || kind === "network" ? lost + 1 : 0;
  const offline = navigator.onLine === false;
  if (!offline && lost < LOST) return false;
  lost = 0;
  const again = () => { if (token === loadToken) load(true, at); };
  if (offline) addEventListener("online", () => setTimeout(again, 1500), { once: true });
  toast(offline ? "Нет интернета. Включу песню, когда он появится" : "Похоже, пропал интернет. Включи песню, когда он вернется");
  return true;
}
function reportFailure(token, e, stage = "playback") {
  if (token !== loadToken || failedToken === token) return;
  const t = current();
  if (!t) return;
  failedToken = token;
  stopPlaybackWatch();
  playbackDiagnostic(stage, playing()?.provider || t.provider || t.source, e, playbackStarted);
  const gone = noNetwork(token, faultKind(e), media.currentTime || goal);
  if (!gone && faultKind(e) !== "access" && (leaveVia(t) || retryElsewhere(t))) return;
  try { media.pause(); } catch {}
  write("#npArtist", t.artist);
  setPlayIcon();
  if (gone) return;
  toast(faultKind(e) === "access" ? "Источник не разрешает воспроизведение" :
    faultKind(e) === "timeout" ? "Источник не ответил вовремя" : "Не удалось воспроизвести трек");
  skipFailed(token);
}
const STALL = 10000;
const LULL = 30000;
const NAP = 2000;
const patience = ms => (Crystal.phone?.any() ? ms * 2.5 : ms);
function startPlaybackWatch(token) {
  stopPlaybackWatch();
  let last = media.currentTime, changed = performance.now(), seen = changed, sounded = false;
  playbackWatch = setInterval(() => {
    if (token !== loadToken) { stopPlaybackWatch(); return; }
    const at = media.currentTime, now = performance.now();
    const moved = Math.abs(at - last) > .04;
    const asleep = now - seen > NAP || navigator.onLine === false;
    seen = now;
    if (moved) { sounded = true; lost = 0; }
    if (media.paused || moved || asleep) { last = at; changed = now; }
    else if (now - changed > (sounded ? LULL : patience(STALL))) reportFailure(token, netFault("timeout", "Источник не ответил вовремя"), "no-progress");
  }, 250);
}
async function load(autoplay, at = 0) {
  const t = current();
  if (!t) return;
  const token = ++loadToken;
  loadController?.abort();
  const controller = loadController = new AbortController();
  const request = ++playRequest;
  stopPlaybackWatch(); clearSkip();
  playbackStarted = performance.now();
  matchFailures.delete(t);
  parked = null;
  state.via = null;
  state.lyricIndex = -1;
  applySavedLyrics(t);
  updateNowPlaying();
  showTime(at);
  showLength(t.duration);
  Crystal.services?.yandexPlayback?.close();
  if (officialOnly(t) && worthMatching(t, true)) {
    media.pause();
    $("#npArtist").textContent = lang.say("Ищу полную версию...");
    await matchTrack(t, true);
    if (token !== loadToken) return;
  }
  if (officialOnly(t)) {
    media.engine?.stop(); media.engine = null;
    audio.pause(); audio.removeAttribute("src"); audio.load();
    write("#npArtist", t.artist); setPlayIcon();
    if (autoplay && request === playRequest) Crystal.services.yandexPlayback.open(t);
    return;
  }
  if (t.preview || t.needsMatch) {
    media.pause();
    if (worthMatching(t, true)) {
      $("#npArtist").textContent = lang.say("Ищу полную версию...");
      await matchTrack(t, true);
      if (controller.signal.aborted || token !== loadToken) return;
    }
    if (t.preview || t.needsMatch) await findPreview(t, token, controller.signal);
    if (controller.signal.aborted || token !== loadToken) return;
  }
  if (t.needsMatch) {
    failedToken = token;
    media.engine?.stop(); media.engine = null;
    audio.removeAttribute("src"); audio.load();
    write("#npArtist", t.artist);
    const kind = matchFailures.get(t);
    if (noNetwork(token, kind, at)) return;
    toast(kind === "timeout" ? "Источник не ответил вовремя" : kind === "access" ? "Источник не разрешает воспроизведение" : `Не нашел «${t.title}» ни на одной площадке, включаю следующий`);
    skipFailed(token);
    return;
  }
  if (token !== loadToken) return;
  let via = null;
  try { via = await within(Promise.resolve(engines.get(t.engine)?.instead?.(t)), 2500, "Источник не ответил вовремя", controller.signal); }
  catch (e) { if (!controller.signal.aborted) playbackDiagnostic("alternate", t.provider || t.source, e); }
  if (token !== loadToken) return;
  state.via = via || null;
  updateNowPlaying();
  write("#npArtist", t.artist);
  const from = playing();
  const engine = from.engine ? engines.get(from.engine) : null;
  goal = at;
  if (media.engine && media.engine !== engine) media.engine.stop();
  if (engine) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    media.engine = engine;
    engine.volume = goal ? 0 : audio.volume;
    try { await within(Promise.resolve().then(() => engine.load(from)), patience(12000), "Источник не ответил вовремя", controller.signal); }
    catch (e) { if (!controller.signal.aborted) reportFailure(token, e, "engine-load"); return; }
    if (token !== loadToken) return;
  } else {
    media.engine = null;
    if (!t.src) { reportFailure(token, netFault("playback", "Трек не содержит доступного источника"), "no-source"); return; }
    if (/^https?:/.test(t.src)) audio.crossOrigin = "anonymous";
    else audio.removeAttribute("crossorigin");
    audio.src = t.src;
  }
  showTime(at);
  drawWave();
  events.emit("trackchange", t);
  if (autoplay && request === playRequest) await play();
  refreshView();
  if (token !== loadToken) return;
  extendQueue();
  matchAhead();
}

function reachGoal() {
  if (!goal || !media.duration) return;
  const to = goal;
  goal = 0;
  if (media.duration > to + 3) seek(to);
  if (media.engine) media.engine.volume = audio.volume;
}

function leaveVia(t) {
  if (!state.via) return false;
  engines.get(t.engine)?.refuse?.(t);
  load(true, media.currentTime);
  return true;
}

async function passTo(via) {
  const t = current();
  const token = loadToken;
  const old = media.engine;
  const from = via ? { ...t, ...via } : t;
  const next = engines.get(from?.engine);
  if (!next || !old || next === old) return false;
  const mine = () => token === loadToken && media.engine === old && !old.paused;
  const drop = () => {
    if (media.engine !== next) next.stop();
    next.volume = audio.volume;
    return false;
  };
  next.volume = 0;
  try { await within(next.load(from), 9000); } catch { return drop(); }
  if (!mine()) return drop();
  try { await within(Promise.resolve().then(() => next.play()), 9000); } catch { return drop(); }
  for (let i = 0; i < 80 && mine() && !next.currentTime; i++) await wait(100);
  if (!mine() || !next.currentTime) return drop();
  for (let i = 0; i < 5; i++) {
    next.currentTime = old.currentTime + 0.1;
    await wait(300);
    if (!mine()) return drop();
    if (Math.abs(next.currentTime - old.currentTime) < 1.2) break;
  }
  media.engine = next;
  state.via = via || null;
  old.stop();
  next.volume = audio.volume;
  mediaHandlers.loadedmetadata();
  updateNowPlaying();
  events.emit("matched", t);
  return true;
}

let parked = null;
const park = (at = 0) => { parked = { at }; };

async function play() {
  if (parked) return load(true, parked.at);
  if (failedToken === loadToken && current()) return load(true);
  if (!media.src) {
    if (current()) return load(true);
    const all = tracksFor("all");
    if (all.length) return playList(all, 0);
    if (Crystal.services?.wave) return Crystal.services.wave.start();
    $("#search").focus();
    return toast("Сначала найди трек в поиске");
  }
  const token = loadToken;
  const request = ++playRequest;
  clearSkip();
  failedToken = -1;
  playbackStarted = performance.now();
  if (!media.engine && Crystal.phone?.platform !== "ios") {
    try {
      const ctx = graph.ensure();
      if (ctx.state === "suspended") await within(ctx.resume(), 3000, "Аудиодвижок не ответил");
    } catch (e) { if (request === playRequest) reportFailure(token, e, "audio-context"); return; }
  }
  if (token !== loadToken || request !== playRequest) return;
  let allow = true;
  events.emit("beforeplay", { prevent: () => { allow = false; } });
  if (!allow) return;
  startPlaybackWatch(token);
  try { const result = await within(Promise.resolve().then(() => media.play()), patience(10000), "Источник не ответил вовремя"); if (result === "manual" && token === loadToken && request === playRequest) stopPlaybackWatch(); }
  catch (e) { if (token === loadToken && request === playRequest) reportFailure(token, e, "play"); }
}

let pauseHook = null;
function pause() {
  ++playRequest;
  stopPlaybackWatch(); clearSkip();
  if (pauseHook && !media.engine) return pauseHook();
  media.pause();
}

const toggle = () => (media.paused ? play() : pause());

function next(auto) {
  if (!state.queue.length) return;
  if (auto && state.repeat === 2) { media.currentTime = 0; play(); return; }
  if (state.index < state.queue.length - 1) state.index++;
  else if (state.repeat !== 1 && extendQueue()) { awaitMore(auto); return; }
  else if (state.repeat === 1 && !origin.once || !auto) state.index = 0;
  else { media.pause(); return; }
  load(true);
}

async function awaitMore(auto) {
  const token = loadToken;
  toast("Подбираю, что включить дальше");
  await Promise.race([extending, new Promise(done => setTimeout(done, EXTEND_WAIT))]);
  if (token !== loadToken) return;
  if (state.index < state.queue.length - 1) state.index++;
  else if (auto) { media.pause(); return; }
  else state.index = 0;
  load(true);
}

function prev() {
  if (media.currentTime > 3) { media.currentTime = 0; return; }
  if (!state.queue.length) return;
  state.index = (state.index - 1 + state.queue.length) % state.queue.length;
  load(true);
}

function seek(sec) {
  if (!isFinite(media.duration) || !media.duration) return;
  media.currentTime = Math.max(0, Math.min(media.duration - 0.05, sec));
  if (media.engine) onSeeked();
}

function accentFor(t) {
  const light = state.theme === "light";
  return `hsl(${t.cover.hue} 85% ${light ? 48 : 68}%)`;
}

const isPale = hex => parseInt(hex.slice(3, 5), 16) > 150;
const isThemed = () => !!THEMES.find(t => t.id === state.theme)?.catalog;
const isMono = () => !!THEMES.find(t => t.id === state.theme)?.mono;

function applyAccent() {
  const t = current();
  const root = document.documentElement.style;
  document.body.classList.toggle("mono", isMono());
  document.body.classList.toggle("pale", isPale(getComputedStyle(document.body).getPropertyValue("--bg").trim()));
  if (state.dynAccent && t && !isMono() && !isThemed()) root.setProperty("--accent", accentFor(t));
  else root.setProperty("--accent", getComputedStyle(document.body).getPropertyValue("--accent-base").trim());
  readColors();
  drawWave();
  events.emit("accent", colors.accent);
}

const SOURCE_NAMES = { soundcloud: "SoundCloud", youtube: "YouTube", audius: "Audius", apple: "Apple Music", deezer: "Deezer", spotify: "Spotify", yandex: "Яндекс Музыка", lastfm: "Last.fm" };
const sourceName = t => {
  const id = t.provider || t.source;
  return SOURCE_NAMES[id] || registry.search.get(id)?.name || "Crystalfy";
};

function paintSource(el, t) {
  const from = t === current() ? playing() : t;
  el.hidden = !from.link;
  if (!from.link) return;
  el.href = from.link;
  el.textContent = `${sourceName(from)} ↗`;
  el.title = `Открыть страницу трека: ${sourceName(from)}`;
}

function replay(el, name) {
  el.classList.remove(name);
  requestAnimationFrame(() => el.classList.add(name));
}

function write(place, text) {
  const el = $(place);
  el.setAttribute("translate", "no");
  el.textContent = text;
}

let painted = null;
function updateNowPlaying() {
  const t = current();
  if (!t) return;
  if (painted !== t.id) {
    painted = t.id;
    ["#npCover", "#npTitle", ".np-line"].forEach(s => replay($(s), "swap"));
  }
  write("#npTitle", t.title);
  write("#npArtist", t.artist);
  ["#npCover", "#fsCover"].forEach(s => { $(s).style.background = t.cover.css; });
  softPaint($("#fsBg"), t.cover.css);
  write("#fsTitle", t.title);
  write("#fsArtist", t.artist);
  $("#likeBtn").classList.toggle("on", isLiked(t));
  $("#likeBtn").innerHTML = isLiked(t) ? ICONS.heart : ICONS.heartLine;
  paintSource($("#npSource"), t);
  document.title = `${t.title} · ${t.artist}`;
  applyAccent();
  renderPanel();
  renderFsLyrics();
  events.emit("nowplaying", t);
  showOutside(t);
}

function showOutside(t) {
  if (!("mediaSession" in navigator)) return;
  const about = { title: t.title, artist: t.artist, album: t.album };
  try { navigator.mediaSession.metadata = new MediaMetadata({ ...about, artwork: t.art ? [{ src: t.art }] : [] }); }
  catch { navigator.mediaSession.metadata = new MediaMetadata(about); }
}

function setPlayIcon() {
  const path = media.paused ? '<path d="M7 4.5v15l13-7.5z"/>' : '<path d="M6 4h4v16H6zm8 0h4v16h-4z"/>';
  $("#playIcon").innerHTML = path;
  $$(".fs-play-ico").forEach(el => { el.innerHTML = path; });
}

const clock = { at: 0, time: 0, shown: 0 };
function exactTime() {
  const time = media.currentTime || 0;
  const now = performance.now();
  if (time !== clock.time || media.paused) Object.assign(clock, { time, at: now });
  const guess = media.paused ? time : time + Math.min(0.6, (now - clock.at) / 1000) * (audio.playbackRate || 1);
  const drift = guess - clock.shown;
  clock.shown = drift < -0.4 || drift > 0.4 ? guess : Math.max(clock.shown, guess);
  return clock.shown;
}

const colors = {};
function readColors() {
  const root = getComputedStyle(document.documentElement);
  colors.accent = root.getPropertyValue("--accent").trim();
  colors.idle = getComputedStyle(document.body).getPropertyValue("--surface-2").trim();
}

const lively = () => !media.paused && !state.eco && !!Crystal.pulse && !Crystal.pace.away();

const PAST = 240;
const line = { past: new Float32Array(PAST), at: 0, rise: 0, soft: 0, carry: 0, last: 0, phase: 0, grow: 0, want: 0, head: 0, tall: 0 };

function moveLine(now) {
  const passed = Math.min(64, now - line.last);
  line.last = now;
  line.grow += (line.want - line.grow) * Math.min(1, passed / 90);
  const sound = lively() ? Crystal.pulse.read(now) : null;
  const loud = sound ? sound.level : 0;
  line.head += ((sound ? sound.bass : 0) - line.head) * Math.min(1, passed / 45);
  line.tall += ((sound ? 1 : 0) - line.tall) * Math.min(1, passed / 220);
  if (line.tall < 0.004) line.tall = 0;
  line.phase += passed * 0.0052 * line.tall;
  line.carry += passed;
  while (line.carry >= 16) {
    line.carry -= 16;
    line.at = (line.at + 1) % PAST;
    line.rise += (loud - line.rise) * 0.24;
    line.soft += (line.rise - line.soft) * 0.24;
    line.past[line.at] = line.soft;
  }
}

function drawWave(force = true) {
  const c = $("#wave");
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (force || !drawWave.w) Object.assign(drawWave, { w: Math.round(c.clientWidth * dpr), h: Math.round(c.clientHeight * dpr) });
  const { w, h } = drawWave;
  if (!w || !h) return;
  if (force || !colors.accent) readColors();
  moveLine(performance.now());
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext("2d");
  const dur = media.duration || current()?.duration || 0;
  const thick = (4 + line.grow * 1.5) * dpr;
  const knob = (6 + line.grow * 1.5 + line.head * 2.5) * dpr;
  const from = thick / 2;
  const to = w - knob - dpr;
  const start = knob + dpr;
  const x = start + (dur ? Math.min(1, (scrub ?? exactTime()) / dur) : 0) * (to - start);
  const mid = h / 2;
  g.clearRect(0, 0, w, h);
  g.lineCap = g.lineJoin = "round";
  g.lineWidth = thick;
  g.strokeStyle = colors.idle;
  g.beginPath();
  g.moveTo(x, mid);
  g.lineTo(w - thick / 2, mid);
  g.stroke();
  g.strokeStyle = colors.accent;
  g.beginPath();
  g.moveTo(from, mid);
  if (line.tall) {
    const room = (h - thick) / 2 - dpr;
    const step = 3 * dpr;
    for (let px = from + step; px < x; px += step) {
      const back = (x - px) / dpr;
      const slot = back / 1.7;
      const i = Math.floor(slot);
      const older = i + 1 < PAST ? line.past[(line.at - i - 1 + PAST) % PAST] : 0;
      const loud = i < PAST ? line.past[(line.at - i + PAST) % PAST] * (1 - slot + i) + older * (slot - i) : 0;
      const edge = Math.min(1, back / 26) * Math.min(1, (px - from) / (30 * dpr));
      const tall = (0.1 + loud * 1.15 * Math.max(0.25, 1 - back / 420)) * edge * line.tall * room;
      g.lineTo(px, mid + Math.sin(back / 9.5 - line.phase) * tall);
    }
  }
  g.lineTo(x, mid);
  g.stroke();
  g.fillStyle = colors.accent;
  g.globalAlpha = 0.22 * line.head;
  g.beginPath();
  g.arc(x, mid, knob * 1.7, 0, Math.PI * 2);
  g.fill();
  g.globalAlpha = 1;
  g.beginPath();
  g.arc(x, mid, knob, 0, Math.PI * 2);
  g.fill();
}

let settling = 0;
function settle() {
  if (settling) return;
  const step = () => {
    settling = 0;
    if (liveRaf) return;
    drawWave(false);
    if (line.tall || Math.abs(line.want - line.grow) > 0.01 || line.head > 0.01) settling = requestAnimationFrame(step);
  };
  settling = requestAnimationFrame(step);
}

let liveRaf = 0;
const pace = { last: 0, slow: 0, total: 0 };
function watchPace(now) {
  const gap = now - pace.last;
  pace.last = now;
  if (gap > 250) return;
  pace.total++;
  if (gap > 26) pace.slow++;
  if (pace.total < 180) return;
  if (pace.slow > 90 && !document.body.classList.contains("lite")) {
    document.body.classList.add("lite");
    events.emit("lite");
  }
  pace.total = pace.slow = 0;
}

function live(now) {
  liveRaf = 0;
  if (!lively()) {
    if (media.paused || state.eco) clearViz();
    settle();
    return;
  }
  liveRaf = requestAnimationFrame(live);
  watchPace(now);
  if (!Crystal.pace.due(now)) return;
  if (!Crystal.card.isOpen()) {
    drawWave(false);
    drawViz(now);
    drawBars(now);
  }
  syncLyrics();
  events.emit("frame", exactTime());
}
const startLive = () => { if (!liveRaf) liveRaf = requestAnimationFrame(live); };

const eqIcons = document.getElementsByClassName("eq-ico");
const EQ_BANDS = [1, 4, 8];
function drawBars(now) {
  if (!eqIcons.length) return;
  const { bands } = Crystal.pulse.read(now);
  const tall = EQ_BANDS.map((band, i) => 0.22 + Math.min(1, bands[band]) * 0.43 + (1 + Math.sin(now / 143 + i * 2.1)) * 0.175);
  for (const icon of eqIcons) tall.forEach((size, i) => { icon.children[i].style.transform = `scaleY(${size.toFixed(2)})`; });
}

let scrub = null;
let vizOn = false;
const slim = matchMedia("(max-width: 1180px)");
function drawViz(now) {
  const sound = state.viz && !slim.matches ? Crystal.pulse.read(now) : null;
  if (!sound || media.paused) { clearViz(); return; }
  vizOn = true;
  const c = $("#viz");
  const g = c.getContext("2d");
  g.clearRect(0, 0, c.width, c.height);
  if (!colors.accent) readColors();
  g.fillStyle = colors.accent;
  const bars = 12;
  const bw = c.width / bars;
  for (let i = 0; i < bars; i++) {
    const bh = Math.max(2, sound.bands[i] * c.height);
    g.fillRect(i * bw + 1, (c.height - bh) / 2, bw - 2.5, bh);
  }
}
function clearViz() {
  if (!vizOn) return;
  vizOn = false;
  const c = $("#viz");
  c.getContext("2d").clearRect(0, 0, c.width, c.height);
}

const lineShare = (t, idx, time) => {
  const start = t.lyrics[idx].t;
  const end = t.lyrics[idx + 1]?.t ?? start + 4;
  return Math.max(0, Math.min(100, ((time - start) / Math.max(0.3, end - start)) * 100)).toFixed(1) + "%";
};

function syncLyrics(force, jump) {
  const t = current();
  if (!t || !t.lyrics.length || t.lyricsPlain) return;
  const time = exactTime() + 0.15 + (t.lyricsOffset || 0);
  let idx = -1;
  for (let i = 0; i < t.lyrics.length; i++) if (t.lyrics[i].t <= time) idx = i;
  if (idx === state.lyricIndex && !force) {
    if (idx >= 0) $$(".lyrics p.active, #fsLyrics p.active").forEach(p => p.style.setProperty("--lp", lineShare(t, idx, time)));
    return;
  }
  const boxes = [$("#panelBody .lyrics"), $("#fsLyrics")].filter(Boolean);
  if (idx >= 0) {
    const share = lineShare(t, idx, time);
    boxes.forEach(box => box.querySelectorAll("p")[idx]?.style.setProperty("--lp", share));
  }
  state.lyricIndex = idx;
  events.emit("lyric", idx < 0 ? "" : t.lyrics[idx].text);
  boxes.forEach(box => {
    const lines = $$("p", box);
    lines.forEach((p, i) => {
      p.classList.toggle("active", i === idx);
      p.classList.toggle("past", i < idx);
      if (i !== idx) p.style.removeProperty("--lp");
    });
    const el = lines[idx];
    if (el && box.offsetParent !== null) {
      const scroller = box.id === "fsLyrics" ? box : $("#panelBody");
      const sr = scroller.getBoundingClientRect();
      const er = el.getBoundingClientRect();
      scroller.scrollTo({ top: scroller.scrollTop + er.top - sr.top - scroller.clientHeight / 2 + er.height / 2, behavior: state.eco || jump ? "auto" : "smooth" });
    }
  });
}

function shiftLyrics(delta) {
  const t = current();
  if (!t) return;
  t.lyricsOffset = delta === 0 ? 0 : Math.round(((t.lyricsOffset || 0) + delta) * 10) / 10;
  const offs = store.get("lyricsOffsets", {});
  offs[trackKey(t)] = t.lyricsOffset;
  store.set("lyricsOffsets", offs);
  const b = $("#lyrOffset");
  if (b) b.textContent = offsetLabel(t);
  syncLyrics(true);
  events.emit("words", t);
}

const offsetLabel = t => (t.lyricsOffset ? (t.lyricsOffset > 0 ? "+" : "") + t.lyricsOffset.toFixed(1) + "с" : "0.0с");

function pasteLyrics() {
  const t = current();
  if (!t) return;
  const modal = document.createElement("div");
  modal.className = "modal";
  modal.innerHTML = `<div class="modal-card glass" style="padding:22px;display:flex;flex-direction:column;gap:12px">
    <h2>Свой текст</h2><div class="hint">Вставь обычный текст или LRC с таймкодами вида [01:23.45]. Сохранится для этого трека</div>
    <textarea class="field" rows="12" style="resize:vertical;font:inherit">${esc(t.lyrics.map(l => l.text).join("\n"))}</textarea>
    <div style="display:flex;gap:8px;justify-content:flex-end"><button class="btn ghost" data-x>Отмена</button><button class="btn" data-ok>Сохранить</button></div></div>`;
  document.body.appendChild(modal);
  const close = () => modal.remove();
  modal.addEventListener("click", e => {
    if (e.target === modal || e.target.closest("[data-x]")) close();
    if (e.target.closest("[data-ok]")) {
      const text = modal.querySelector("textarea").value;
      const synced = parseLrc(text);
      t.lyrics = synced.length ? synced : text.split(/\r?\n/).map(x => x.trim()).filter(Boolean).map(x => ({ t: 0, text: x }));
      t.lyricsPlain = !synced.length;
      t.lyricsSource = "твой текст";
      const own = store.get("ownLyrics", {});
      own[trackKey(t)] = text;
      store.set("ownLyrics", own);
      close();
      Crystal.ui.refreshLyrics();
      toast("Текст сохранен");
    }
  });
}

function applySavedLyrics(t) {
  const off = store.get("lyricsOffsets", {})[trackKey(t)];
  if (off) t.lyricsOffset = off;
  const own = store.get("ownLyrics", {})[trackKey(t)];
  if (own && !t.lyrics.length) {
    const synced = parseLrc(own);
    t.lyrics = synced.length ? synced : own.split(/\r?\n/).map(x => x.trim()).filter(Boolean).map(x => ({ t: 0, text: x }));
    t.lyricsPlain = !synced.length;
    t.lyricsSource = "твой текст";
  }
}

function lyricsLines(t) {
  return t.lyrics.map((l, i) => `<p data-t="${l.t}" class="${i === state.lyricIndex ? "active" : ""}" translate="no">${esc(l.text)}</p>`).join("");
}

function renderFsLyrics() {
  const t = current();
  const box = $("#fsLyrics");
  const has = !!t?.lyrics.length;
  box.classList.toggle("plain", !!t?.lyricsPlain);
  box.classList.toggle("bare", !has);
  box.innerHTML = has ? lyricsLines(t)
    : t?.lyricsStatus === "loading" ? '<div class="fs-wait"><i></i><i></i><i></i><i></i></div>'
    : '<div class="fs-empty"><b>Текст не нашелся</b><span>Можно вставить свой, он сохранится для этого трека</span><button class="btn" data-lyr="paste">Вставить текст</button></div>';
}

function coreTabs() {
  registry.tabs.set("lyrics", {
    title: "Текст",
    render(el) {
      const t = current();
      if (!t) { el.innerHTML = '<div class="empty">Включи трек, и здесь появится текст</div>'; return; }
      const bar = `<div class="lyr-bar">
        ${t.lyrics.length && !t.lyricsPlain ? `<button class="chip" data-lyr="-0.5" title="Текст раньше">−0.5с</button><span class="lyr-off" id="lyrOffset">${offsetLabel(t)}</span><button class="chip" data-lyr="0.5" title="Текст позже">+0.5с</button>` : ""}
        <span style="flex:1"></span>
        ${registry.lyricsFinder ? '<button class="chip" data-lyr="find" title="Искать текст заново">↻</button>' : ""}
        <button class="chip" data-lyr="paste" title="Вставить свой текст">✎</button></div>`;
      let body;
      if (t.lyricsStatus === "loading" && !t.lyrics.length) body = '<div class="empty">Ищу текст песни...</div>';
      else if (!t.lyrics.length) body = '<div class="empty"><b>Текст не нашелся</b><br>Нажми ✎ и вставь свой' + (Crystal.phone.any() ? "" : ", или перетащи в окно .lrc файл") + "</div>";
      else body = `<div class="lyrics ${t.lyricsPlain ? "plain" : ""}">${lyricsLines(t)}</div>${t.lyricsSource ? `<div class="lyr-src">Текст: ${esc(t.lyricsSource)}${t.lyricsPlain ? " · без синхронизации" : ""}</div>` : ""}`;
      el.innerHTML = bar + body;
    }
  });
  registry.tabs.set("queue", {
    title: "Очередь",
    render(el) {
      const first = state.index + 1;
      el.innerHTML = (current() ? `<div class="q-label">Сейчас играет</div>${queueItems(state.index, first)}` : '<div class="empty">Очередь пуста</div>') +
        (state.queue.length > first ? `<div class="q-label" style="margin-top:20px">Далее</div>${queueItems(first, first + shown.rows)}<div class="q-more"></div>` : "");
      countMore(el);
      events.emit("queue", el);
    }
  });
}

const QUEUE_ROWS = 60;
const shown = { tab: "", id: "", rows: QUEUE_ROWS };

const queueItems = (from, to) => state.queue.slice(from, to).map((id, n) => {
  const t = byId(id);
  return t ? `<div class="q-item ${from + n === state.index ? "now" : ""}" data-qi="${from + n}"><div class="cover" style="background:${t.cover.row}"></div><div><b translate="no">${esc(t.title)}</b><small translate="no">${esc(t.artist)}</small></div></div>` : "";
}).join("");

function countMore(el) {
  const more = $(".q-more", el);
  const left = state.queue.length - state.index - 1 - shown.rows;
  if (left > 0) more.textContent = `И еще ${left.toLocaleString(lang.locale)}`;
  else more?.remove();
}

function growQueue() {
  const body = $("#panelBody");
  const more = $(".q-more", body);
  if (!more || body.scrollTop + body.clientHeight < body.scrollHeight - 900) return;
  const from = state.index + 1 + shown.rows;
  shown.rows += QUEUE_ROWS;
  more.insertAdjacentHTML("beforebegin", queueItems(from, from + QUEUE_ROWS));
  countMore(body);
  events.emit("queue", body);
}

function renderPanel() {
  if (!registry.tabs.has(state.tab)) state.tab = "lyrics";
  const body = $("#panelBody");
  const same = shown.tab === state.tab && shown.id === current()?.id;
  const top = same ? body.scrollTop : 0;
  Object.assign(shown, { tab: state.tab, id: current()?.id, rows: same ? shown.rows : QUEUE_ROWS });
  body.innerHTML = "";
  if (!Crystal.panel.isOpen()) return;
  $("#tabs").innerHTML = [...registry.tabs].map(([id, t]) => `<button class="tab ${id === state.tab ? "active" : ""}" data-tab="${id}">${esc(t.title)}</button>`).join("");
  registry.tabs.get(state.tab).render(body);
  body.scrollTop = top;
}

function openPanel() {
  renderPanel();
  state.lyricIndex = -1;
  syncLyrics(true, true);
}

const lists = {};

const albumOf = t => badge(t) && t.album === registry.search.get(t.provider)?.name ? "" : t.album;

const albumCell = t => `${badge(t)}<bdi translate="no">${esc(albumOf(t))}</bdi>`;

function badge(t) {
  const p = t.provider && registry.search.get(t.provider);
  if (!p) return "";
  return `<span class="src-badge" style="--b:${p.color || "var(--muted)"}">${esc(p.short || p.name)}${t.preview && (t.tried || !matchers(t, true).length) ? " · 30с" : ""}</span>`;
}

const lengthOf = t => { const n = t.preview && t.full || t.duration; return n ? fmt(n) : ""; };

function rowPlay(t, i, playing) {
  const on = playing && !media.paused;
  const num = on ? '<span class="eq-ico"><i></i><i></i><i></i></span>' : i + 1;
  return `<button class="row-play" title="${on ? "Пауза" : "Слушать"}: ${esc(t.title)}"><span class="num">${num}</span>${on ? ICONS.pause : ICONS.play}</button>`;
}

const listFrom = {};

const FIRST_ROWS = 60;
const ROW_TALL = 60;

function tableRows(list, from, to, loose) {
  const cur = current();
  return list.slice(from, to).map((t, n) => {
    const i = from + n;
    const playing = cur && cur.id === t.id;
    return `<tr class="row ${playing ? "playing" : ""}" data-i="${i}"${loose ? ` data-song="${esc(t.id)}"` : ""}><td>${rowPlay(t, i, playing)}</td>
        <td><div class="t-main"><div class="cover" style="background:${t.cover.row}"></div><div><b translate="no">${esc(t.title)}</b><small translate="no">${esc(t.artist)}</small></div></div></td>
        <td class="t-album">${albumCell(t)}</td>
        <td class="like-cell"><button class="row-like ${isLiked(t) ? "on" : ""}" data-like-row="${i}" title="Нравится">${isLiked(t) ? ICONS.heart : ICONS.heartLine}</button><button class="row-like" data-add-row="${i}" title="В плейлист">${ICONS.plus}</button>${loose ? `<button class="row-like" data-drop-row="${i}" title="Убрать из плейлиста">${ICONS.trash}</button>` : ""}</td><td>${lengthOf(t)}</td></tr>`;
  }).join("");
}

function trackTable(list, key = "main", { from = 0, to = 0, source = null, drop = "" } = {}) {
  lists[key] = list;
  listFrom[key] = source;
  if (!list.length) return '<div class="empty"><b>Здесь пока пусто</b><br>Найди трек в поиске, лайкни его или добавь плюсиком в плейлист</div>';
  const end = to || Math.min(list.length, from + FIRST_ROWS);
  const left = to ? 0 : list.length - end;
  return `<table class="tracks${drop ? " loose" : ""}" data-list="${key}"${drop ? ` data-drop="${esc(drop)}"` : ""}><thead><tr><th>#</th><th>Название</th><th>Альбом</th><th></th><th style="text-align:right">Время</th></tr></thead><tbody>${tableRows(list, from, end, !!drop)}</tbody></table>` +
    (left ? `<div class="rows-rest" data-next="${end}" style="height:${left * ROW_TALL}px"></div>` : "");
}

function growRows() {
  const view = $("#view");
  $$(".rows-rest", view).forEach(rest => {
    const near = view.getBoundingClientRect().bottom + 900 - rest.getBoundingClientRect().top;
    if (near <= 0) return;
    const table = rest.previousElementSibling;
    const list = lists[table.dataset.list];
    const from = +rest.dataset.next;
    const to = Math.min(list.length, from + Math.max(FIRST_ROWS, Math.ceil(near / ROW_TALL)));
    table.tBodies[0].insertAdjacentHTML("beforeend", tableRows(list, from, to, !!table.dataset.drop));
    rest.dataset.next = to;
    rest.style.height = (list.length - to) * ROW_TALL + "px";
    rest.classList.toggle("rows-rest", to < list.length);
  });
}

const PLAY_SVG = '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>';
let currentList = [];
let currentFrom = null;
const setList = (list, source = null) => { currentList = list; currentFrom = source; };

const ALBUMS = 12;
const MORE_ALBUMS = 60;
const SITES = ["SoundCloud", "YouTube", "Audius"];
let albums = [];
function albumsOf(tracks) {
  const found = new Map();
  for (const t of tracks.toReversed()) {
    if (!t.album) continue;
    if (!found.has(t.album)) found.set(t.album, { t, songs: 0, real: t.album !== t.genre && !SITES.includes(t.album) });
    found.get(t.album).songs++;
  }
  return [...found.values()].sort((a, b) => b.real - a.real || b.songs - a.songs).map(x => x.t);
}
const albumCards = (from, to) => albums.slice(from, to).map(a => `<button class="card" data-album="${esc(a.album)}"><div class="cover" style="background:${a.cover.tile}"></div><b translate="no">${esc(a.album)}</b><span translate="no">${esc(a.artist)}</span><span class="fab">${PLAY_SVG}</span></button>`).join("");
const albumsLeft = from => `Показать еще ${Math.min(MORE_ALBUMS, albums.length - from)} из ${albums.length - from}`;

const coreViews = {
  home(view) {
    const hour = new Date().getHours();
    const hi = hour < 6 ? "Доброй ночи" : hour < 12 ? "Доброе утро" : hour < 18 ? "Добрый день" : "Добрый вечер";
    albums = albumsOf(state.tracks);
    currentList = tracksFor("all");
    const lists = playlists().length;
    view.innerHTML = `<h1>${hi}</h1><div class="sub">Миксы, альбомы и плейлисты под твой вкус</div>
      <div id="homeTop"></div>
      <div class="rec-row"><div class="rec-head"><h3>Твои плейлисты</h3>${lists > TILES ? `<button class="chip" data-lists-all>Показать все: ${lists}</button>` : ""}</div>${quickLists(TILES)}</div>
      <div id="homeExtra"></div>
      ${albums.length ? `<h3>Альбомы из твоей медиатеки</h3>
      <div class="cards">${albumCards(0, ALBUMS)}</div>${albums.length > ALBUMS ? `<button class="btn ghost more-albums" data-albums-more="${ALBUMS}">${albumsLeft(ALBUMS)}</button>` : ""}` : ""}`;
  },
  search(view) {
    const q = state.query.trim().toLowerCase();
    currentList = q ? state.tracks.filter(t => (t.title + " " + t.artist + " " + t.album).toLowerCase().includes(q)) : [];
    const sources = [...registry.search.values()];
    view.innerHTML = `<h1>Поиск</h1><div class="sub">${q ? `По запросу «${esc(state.query)}»` : sources.length ? "Впиши артиста, название или слова из песни и выбери, где искать" : "Включи плагины поиска, чтобы искать треки в интернете"}</div>
      ${currentList.length ? `<h3>В медиатеке</h3>${trackTable(currentList, "local")}` : ""}
      <div id="onlineResults"></div>`;
    renderOnline();
  },
  library(view) {
    const all = tracksFor("all");
    const { shown, html } = Crystal.sift.block(all, trackTable);
    currentList = shown;
    view.innerHTML = `<h1>Медиатека</h1><div class="sub">${countSongs(all.length)}</div>${Crystal.phone?.small() ? `${quickLists()}<h3>Все треки</h3>` : ""}${html}`;
  },
  playlist(view) {
    const p = playlists().find(x => x.id === state.param) || playlists()[0];
    const all = tracksFor(p.id);
    const mins = Math.round(p.dur / 60);
    const pr = registry.playlists.get(p.id);
    const { shown, html } = Crystal.sift.block(all, list => trackTable(list, "main", { drop: pr?.remove ? p.id : "" }));
    currentList = shown;
    view.innerHTML = `<div class="pl-hero"><canvas class="hero-bg" data-soft="${esc(p.coverCss)}"></canvas>${pr?.edit ? `<button class="pl-change" data-pl-edit="${esc(p.id)}" title="Изменить название и аватарку">${plCover(p, "big")}<span>${ICONS.edit}Изменить</span></button>` : plCover(p, "big")}
      <div><small>${esc(p.source ? "Плейлист · из " + p.source : p.kind || "Плейлист")}</small><h2 class="${p.name.length > 32 ? "long" : ""}"${ownName(p)}>${esc(p.name)}</h2>
      <p>${countSongs(p.n)}${mins ? ` · ${mins >= 60 ? Math.floor(mins / 60) + " ч " + (mins % 60) + " мин" : mins + " мин"}` : ""}</p>
      <div class="pl-actions">${p.n ? `<button class="btn" data-play-list="1">${PLAY_SVG}Слушать</button><button class="btn ghost" data-play-shuffle>${ICONS.shuffle}Перемешать</button>` : ""}${pr?.edit ? `<button class="btn ghost" data-pl-edit="${esc(p.id)}">${ICONS.edit}Изменить</button>` : ""}${pr?.onDelete ? `<button class="icon" data-pl-delete="${esc(p.id)}" title="Удалить плейлист">${ICONS.trash}</button>` : ""}${Crystal.shared?.button(p.id) || ""}</div><div class="pl-full" id="plFull" role="status" hidden></div></div></div>
      ${html}`;
    paintFull();
    if (all.some(t => worthMatching(t))) sweep(p.id);
  },
  explore(view) {
    Crystal.explore.view(view);
  },
  album(view) {
    currentList = state.tracks.filter(t => t.album === state.param);
    const a = currentList[0];
    view.innerHTML = `<div class="hero"><canvas class="hero-bg" data-soft="${esc(a.cover.css)}"></canvas><div class="cover" style="background:${a.cover.css}"></div>
      <div><small>Альбом</small><h2 translate="no">${esc(a.album)}</h2><p><span translate="no">${esc(a.artist)}</span> · ${countSongs(currentList.length)}</p><button class="btn" data-play-list="1">${PLAY_SVG}Слушать</button></div></div>
      <h3>Треки</h3>${trackTable(currentList)}`;
  },
  plugins(view) {
    Crystal.ui.pluginsView(view);
  },
  themes(view) {
    view.innerHTML = `<h1>Оформление</h1><div class="sub">Темы применяются мгновенно и сохраняются</div>
      <div class="settings-list">
        <div class="row-set"><span><b>Язык</b><small>Меню и кнопки. Песни, тексты и сообщения остаются как есть</small></span><div class="seg" translate="no">${Object.entries(lang.names).map(([id, name]) => `<button data-language="${id}" class="${id === lang.code ? "active" : ""}">${name}</button>`).join("")}</div></div>
      </div>
      <div id="liveThemes"></div>
      <h3>Обычные темы</h3><div class="theme-grid">${THEMES.filter(t => !t.custom && !t.catalog).map(t => `<button class="theme-card ${t.id === state.theme ? "active" : ""}" data-theme="${t.id}" style="background:${t.c[1]};color:${isPale(t.c[1]) ? "#111" : "#fff"}">
        <div class="mock" style="background:${t.c[0]}"><i style="background:${t.c[1]}"></i><i style="background:linear-gradient(135deg, ${t.c[2]}, ${t.c[3]})"></i></div><b>${t.name}</b><small>${t.note}</small></button>`).join("")}</div>
      <div id="customThemes"></div>
      <h3>Настройки</h3>
      <div class="settings-list">
        ${settingRow("dynAccent", "Акцент из обложки", "Цвет интерфейса подстраивается под трек. В черно-белых темах и темах из Spicetify не действует")}
        ${settingRow("viz", "Визуализатор", "Маленький спектр рядом с громкостью")}
        ${settingRow("smooth", "60 кадров для круга и волн", "Двигаются плавнее, но видеокарта занята почти вдвое сильнее. В фоне все равно замирают")}
        ${settingRow("eco", "Эко-режим", "Выключает анимации, размытие и визуализатор. Для слабых устройств")}
        <button class="row-set" data-page="sounds"><span><b>Звуки уведомлений</b><small>Громкость и мелодия сообщений, приглашений и заявок</small></span><em>Открыть</em></button>
        <button class="row-set" data-page="icon"><span><b>Значок плеера</b><small>Кристалл в меню, на панели задач и возле часов</small></span><em>Открыть</em></button>
      </div>`;
    events.emit("themes-view", $("#customThemes"));
  }
};

const ALIASES = {
  "фараон": "PHARAOH", "кизару": "kizaru", "мияги": "Miyagi", "моргенштерн": "MORGENSHTERN", "макан": "MACAN",
  "биг бейби тейп": "Big Baby Tape", "оксимирон": "Oxxxymiron", "оксксимирон": "Oxxxymiron", "джони": "JONY",
  "ог буда": "OG Buda", "майот": "MAYOT", "буда": "OG Buda", "инстасамка": "INSTASAMKA", "бульвар депо": "Boulevard Depo",
  "тревис скотт": "Travis Scott", "травис скотт": "Travis Scott", "трэвис скотт": "Travis Scott", "дрейк": "Drake", "эминем": "Eminem", "канье вест": "Kanye West",
  "кендрик ламар": "Kendrick Lamar", "плейбой карти": "Playboi Carti", "лил пип": "Lil Peep", "лил памп": "Lil Pump",
  "викенд": "The Weeknd", "уикнд": "The Weeknd", "билли айлиш": "Billie Eilish", "дуа липа": "Dua Lipa", "рианна": "Rihanna",
  "скриллекс": "Skrillex", "рамштайн": "Rammstein", "металлика": "Metallica", "нирвана": "Nirvana", "линкин парк": "Linkin Park"
};
const aliasOf = q => {
  const text = ` ${q.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  const name = Object.keys(ALIASES).sort((a, b) => b.length - a.length).find(k => text.includes(` ${k} `));
  if (!name) return null;
  const rest = text.replace(` ${name} `, " ").trim();
  return { artist: ALIASES[name], full: `${ALIASES[name]} ${rest}`.trim() };
};

const ROWS = 60;
const online = { rows: ROWS, order: null, q: "", results: new Map(), paged: new Map(), versions: [], filter: store.get("searchSource", "all"), timer: 0, token: 0, hidden: new Set(store.get("hiddenSources", [])), extras: store.get("searchExtras", true), shown: new Map() };
const searchMemo = new Map();

function searchIn(id, q, onPart) {
  const provider = registry.search.get(id);
  if (!provider || provider.locked?.()) return Promise.resolve([]);
  const key = id + "|" + q.trim().toLowerCase();
  const known = searchMemo.get(key);
  if (known && Date.now() - known.at < 10 * 60 * 1000) return known.job;
  if (searchMemo.size > 120) searchMemo.delete(searchMemo.keys().next().value);
  const job = within(Promise.resolve().then(() => provider.search(q, onPart)), 15000, "Источник не ответил вовремя");
  searchMemo.set(key, { at: Date.now(), job });
  job.then(list => { if (!list.length) searchMemo.delete(key); }, () => searchMemo.delete(key));
  return job;
}

const shownSources = () => [...registry.search].filter(([id]) => !online.hidden.has(id)).sort((a, b) => (a[1].priority || 0) - (b[1].priority || 0));
const activeSource = () => {
  if (registry.search.has("yandex") && !online.hidden.has("yandex") && Crystal.services?.yandexPlayback?.parse(online.q)) return "yandex";
  return registry.search.has(online.filter) && !online.hidden.has(online.filter) ? online.filter : "all";
};

const SEARCH_LIMIT = 9000;

function searchSource(id, wait = 0) {
  const { q, token } = online;
  const p = registry.search.get(id);
  if (!p || online.results.has(id) || p.locked?.()) return;
  let late = false;
  const ready = items => items.map(t => makeTrack({ ...t, provider: p.mixed && t.provider || id }));
  const settle = result => {
    if (token !== online.token) return;
    online.results.set(id, result);
    renderOnline();
  };
  online.paged.delete(id);
  online.results.set(id, { status: "loading", items: [] });
  const limit = setTimeout(() => {
    late = true;
    if (token === online.token) settle({ status: "ok", items: online.results.get(id)?.items || [], slow: true });
  }, wait + SEARCH_LIMIT);
  new Promise(r => setTimeout(r, wait))
    .then(() => token === online.token ? searchIn(id, q, items => settle({ status: late ? "ok" : "loading", items: ready(items) })) : [])
    .then(items => {
      settle({ status: "ok", items: ready(items) });
      if (token === online.token) morePages(id, token);
    })
    .catch(e => settle({ status: "error", items: [], error: e?.message || "Ошибка" }))
    .finally(() => clearTimeout(limit));
}

const PAGE_REST = 700;

async function morePages(id, token) {
  const p = registry.search.get(id);
  if (!p?.page) return;
  const { q } = online;
  const last = p.heavy && activeSource() === "all" ? 0 : p.pages(q);
  if (online.paged.get(id) >= last) return;
  const from = (online.paged.get(id) || 0) + 1;
  online.paged.set(id, last);
  for (let n = from; n <= last; n++) {
    await new Promise(r => setTimeout(r, PAGE_REST));
    if (token !== online.token) return;
    const list = await Promise.resolve().then(() => p.page(q, n)).catch(e => { console.warn(`[page ${id}]`, e.message); return null; });
    if (token !== online.token || !list) return;
    const now = online.results.get(id);
    const have = new Set(now.items.map(t => t.id));
    const fresh = list.filter(t => !have.has(t.id) && have.add(t.id)).map(t => makeTrack({ ...t, provider: p.mixed && t.provider || id }));
    if (!fresh.length) continue;
    online.results.set(id, { ...now, items: [...now.items, ...fresh] });
    renderOnline();
  }
}

function growList() {
  growRows();
  if (state.view !== "search" || !online.q) return;
  const view = $("#view");
  if (view.scrollTop > 150 && !online.order) online.order = new Map(mergeResults("all").map((t, i) => [textOf(t).key, i]));
  if (view.scrollTop + view.clientHeight < view.scrollHeight - 900 || online.rows >= online.total) return;
  online.rows += ROWS;
  renderOnline();
}

const LINKS = { yandex: /^(?:https:\/\/)?music\.yandex\.ru\//i, soundcloud: /soundcloud\.com\//i, youtube: /youtu\.?be/i, spotify: /spotify\.com\//i };
const fits = (id, p) => /^https?:/i.test(online.q) ? !!LINKS[id]?.test(online.q) : !p.solo;

function searchSources() {
  const picked = activeSource();
  if (picked === "all") {
    Crystal.explore.look(online.q);
    shownSources().filter(([id, p]) => fits(id, p)).forEach(([id, p]) => searchSource(id, p.pause || 0));
    if (online.extras && online.versionsFor !== online.token) searchVersions();
  } else searchSource(picked);
  warmUp();
}

let warming = 0;
function warmUp() {
  clearTimeout(warming);
  const { token } = online;
  warming = setTimeout(async () => {
    for (const t of mergeResults(activeSource()).slice(0, 4)) {
      if (token !== online.token || state.view !== "search") return;
      if (worthMatching(t)) await matchTrack(t);
    }
  }, 3000);
}

function pickSource(id) {
  online.filter = id;
  online.rows = ROWS;
  online.order = null;
  $("#view").scrollTop = 0;
  store.set("searchSource", id);
  if (online.q) searchSources();
  if (online.results.get(id)?.status === "ok") morePages(id, online.token);
  renderOnline();
  $("#search").focus({ preventScroll: true });
}

function searchAgain() {
  online.results = new Map();
  online.paged.clear();
  online.token++;
  online.versions = [];
  if (online.q) searchSources();
  renderOnline();
}

function searchSettings(anchor) {
  const flip = (set, id) => { set.has(id) ? set.delete(id) : set.add(id); };
  const again = () => { searchAgain(); setTimeout(() => searchSettings(anchor)); };
  popover(anchor, [
    ...[...registry.search].sort((a, b) => (a[1].priority || 0) - (b[1].priority || 0)).map(([id, p]) => ({
      label: p.name, active: !online.hidden.has(id), hint: online.hidden.has(id) ? "выключен" : "✓",
      run: () => { flip(online.hidden, id); store.set("hiddenSources", [...online.hidden]); again(); }
    })),
    { label: "Вкладка «Ремиксы» в «Везде»", active: online.extras, hint: online.extras ? "✓" : "выключены", run: () => { online.extras = !online.extras; store.set("searchExtras", online.extras); again(); } }
  ], "Где искать");
}

function searchVersions() {
  const { q, token } = online;
  online.versionsFor = token;
  const words = [...new Set(plain(aliasOf(q)?.full || q).split(" ").filter(Boolean))];
  online.versions = [];
  if (!words.length || /^https?:/i.test(q.trim())) return;
  const show = items => {
    if (token !== online.token) return;
    online.versions = items.filter(t => VERSION.test(t.title));
    renderOnline();
  };
  setTimeout(() => { if (token === online.token) findVersions(aliasOf(q)?.full || q, { words, onPart: show }); }, 500);
}

function renderSources() {
  const box = $("#sources");
  const picked = activeSource();
  const list = [["all", { name: "Везде", icon: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm6.9 6h-2.8a15 15 0 0 0-1.3-3.3A8 8 0 0 1 18.9 8zM12 4.1c.8 1.1 1.5 2.4 1.9 3.9h-3.8c.4-1.5 1.1-2.8 1.9-3.9zM4.3 14a8 8 0 0 1 0-4h3.3a17 17 0 0 0 0 4zm.8 2h2.8a15 15 0 0 0 1.3 3.3A8 8 0 0 1 5.1 16zm2.8-8H5.1a8 8 0 0 1 4.1-3.3A15 15 0 0 0 7.9 8zM12 19.9c-.8-1.1-1.5-2.4-1.9-3.9h3.8a12 12 0 0 1-1.9 3.9zM14.3 14H9.7a15 15 0 0 1 0-4h4.6a15 15 0 0 1 0 4zm.5 5.3a15 15 0 0 0 1.3-3.3h2.8a8 8 0 0 1-4.1 3.3zm1.6-5.3a17 17 0 0 0 0-4h3.3a8 8 0 0 1 0 4z"/></svg>' }],
    ...shownSources()];
  const shape = list.map(([id]) => id).join();
  if (box.dataset.shape !== shape) {
    box.dataset.shape = shape;
    box.innerHTML = '<i class="src-pill"></i>' + list.map(([id, p]) => `<button class="src-tab" data-online-filter="${esc(id)}" aria-pressed="false">${p.icon || ""}<span>${esc(p.short || p.name)}</span><em></em></button>`).join("") + '<button class="src-tab src-more" data-src-setup title="Настроить площадки" aria-label="Настроить площадки"><svg viewBox="0 0 24 24"><path d="M4 7h8.2a3 3 0 0 1 5.6 0H20v2h-2.2a3 3 0 0 1-5.6 0H4zm0 8h2.2a3 3 0 0 1 5.6 0H20v2h-8.2a3 3 0 0 1-5.6 0H4z"/></svg></button>';
  }
  list.forEach(([id, p]) => {
    const tab = box.querySelector(`[data-online-filter="${CSS.escape(id)}"]`);
    const r = online.q ? online.results.get(id) : null;
    const locked = !!p.locked?.();
    tab.classList.toggle("active", id === picked);
    tab.classList.toggle("loading", r?.status === "loading");
    tab.classList.toggle("locked", locked);
    tab.setAttribute("aria-pressed", id === picked);
    tab.title = locked ? `${p.name}: нужен бесплатный ключ` : id === "all" ? "Искать на всех площадках" : `Искать только в ${p.name}`;
    tab.querySelector("em").textContent = locked ? "ключ" : r?.items.length || r?.status === "ok" ? r.items.length : r?.status === "error" ? "!" : "";
  });
  lang.now();
  const on = box.querySelector(".src-tab.active");
  const pill = box.querySelector(".src-pill");
  if (on.offsetWidth) {
    pill.style.width = on.offsetWidth + "px";
    pill.style.transform = `translateX(${on.offsetLeft}px)`;
    if (on.offsetLeft < box.scrollLeft || on.offsetLeft + on.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollTo({ left: on.offsetLeft - 60, behavior: "smooth" });
  }
}

function runOnlineSearch(q) {
  clearTimeout(online.timer);
  q = q.trim();
  if (q === online.q) return;
  online.timer = setTimeout(() => {
    online.q = q;
    online.results = new Map();
    online.paged.clear();
    online.token++;
    online.versions = [];
    online.shown.clear();
    online.rows = ROWS;
    online.order = null;
    Crystal.explore.reset();
    if (q) searchSources();
    renderOnline();
  }, 280);
}

const TWINS = { a: "а", c: "с", e: "е", o: "о", p: "р", x: "х", y: "у", k: "к", m: "м", t: "т", b: "в", h: "н", i: "і" };
const untwin = s => s.replace(/[\p{L}\p{N}]*[а-яіїєґ][\p{L}\p{N}]*/gu, w => /[a-z]/.test(w) ? w.replace(/[aceopxykmtbhi]/g, c => TWINS[c]) : w);
const plain = s => untwin(s.toLowerCase()).replace(/ё/g, "е").replace(/(?<=\p{L})!(?=\p{L})/gu, "i").replace(/\$/g, "s").replace(/\s*[([](official|music|lyric|audio|video|hd|4k|клип)[^)\]]*[)\]]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const songKey = t => plain(t.artist) + "|" + plain(t.title);

const songNames = (title, artist) => {
  const bare = title.replace(/\([^()]*\)(?=[^()]*\))/g, " ").replace(/\s*[([](feat|ft|prod|with|при уч|from|remaster|\d{4} remaster)[^)\]]*[)\]]/gi, "").replace(/\s+-\s+(\d{4}\s+)?(remaster(ed)?|single version|radio edit|album version|from\b).*$/i, "").replace(/\s+(feat|ft|prod)\.?\s.*$/i, "");
  const names = [plain(bare)];
  const parts = bare.split(/\s+[-–—]\s+/);
  const who = artist.split(/,\s|\s&\s|\sfeat/i).map(plain).filter(Boolean);
  if (parts.length > 1 && who.some(w => ` ${plain(parts[0])} `.includes(` ${w} `))) names.push(plain(parts.slice(1).join(" - ")));
  who.forEach(w => { if (names[0].startsWith(w + " ")) names.push(names[0].slice(w.length + 1)); });
  return [...new Set(names)].filter(Boolean);
};

const VERSION = /remix|rmx|ремикс|slowed|sped|speed ?up|nightcore|reverb|\bedit\b|\bmix\b|bootleg|mashup|мэшап|cover|кавер|\blive\b|acoustic|акустик|instrumental|минус|phonk|фонк|bass|\bversion\b|версия|flip|vip/i;
const REWORK = /remix|rmx|ремикс|slowed|sped|speed ?up|nightcore|найткор|reverb|bootleg|mash ?up|мэшап|\bcover\b|кавер|\blive\b|концерт|acoustic|акустик|instrumental|инструментал|karaoke|караоке|phonk|фонк|\bflip\b|\b8d\b|tribute|\bedit\b|\bmix\b|orchestra|оркестр|\bpiano\b|пианино|\bguitar\b|\bviolin|перепел|пародия|parody|type ?beat|\bloop\b|\b(1|one) hour\b|8.?bit/i;
const USUAL = /(radio|single|album) edit|original mix|(official|music) (video|audio)/gi;
const sameTake = (a, b) => REWORK.test(a.replace(USUAL, "")) === REWORK.test(b.replace(USUAL, ""));
const VARIANTS = ["", "remix", "slowed", "sped up"];

function songOf(t) {
  const artist = t.artist.split(/,\s|\s&\s|\sfeat|\s\/\s|\sx\s/i)[0];
  const title = t.title.replace(/\s*[([][^)\]]*[)\]]/g, " ").replace(/\s-\s.*$/, m => VERSION.test(m) ? "" : m).replace(/\b(super\s+)?(slowed|sped up|speed up|nightcore|reverb|remix)\b/gi, " ").replace(/\s+/g, " ").trim() || t.title;
  const own = plain(title).includes(plain(artist));
  const query = own ? title : `${artist} ${title}`;
  return { query, words: [...new Set(plain(query).split(" ").filter(Boolean))] };
}

async function findVersions(query, { words, sources = ["deezer", "audius"], onPart = () => {} }) {
  const found = new Map();
  const take = (id, items) => {
    items.forEach(x => {
      const text = ` ${plain(x.artist)} ${plain(x.title)} `;
      if (!words.every(w => text.includes(` ${w} `))) return;
      const t = makeTrack({ ...x, provider: id });
      const old = found.get(songKey(t));
      if (!old || old.preview && !t.preview) found.set(songKey(t), t);
    });
    if (found.size) onPart(sorted());
  };
  const sorted = () => [...found.values()].sort((a, b) => VERSION.test(b.title) - VERSION.test(a.title));
  await Promise.allSettled(sources.flatMap(id => (id === "soundcloud" ? [""] : VARIANTS).map(v => searchIn(id, `${query} ${v}`.trim()).then(items => take(id, items)))));
  return sorted();
}

const mergeKey = t => plain(Crystal.artists.lead(t.artist)) + "|" + (songNames(t.title, t.artist).at(-1) || plain(t.title));

const texts = new WeakMap();
const textOf = t => {
  let known = texts.get(t);
  if (!known) texts.set(t, known = { artist: plain(t.artist), title: plain(t.title), key: mergeKey(t), altered: VERSION.test(t.title) });
  return known;
};

function mergeResults(picked) {
  if (picked !== "all") return [...online.results.get(picked)?.items || []].sort((a, b) => !!(a.preview || a.needsMatch) - !!(b.preview || b.needsMatch));
  const words = [...new Set(plain(aliasOf(online.q)?.full || online.q).split(" ").filter(Boolean))];
  const plainQuery = !VERSION.test(online.q);
  const scored = [...online.results].flatMap(([id, r]) => {
    const p = registry.search.get(id);
    return r.items.map((t, i) => {
      const { artist, title, key, altered: version } = textOf(t);
      const text = ` ${artist} ${title} `;
      const hit = t.lyric ? 1 : words.filter(w => text.includes(" " + w)).length / (words.length || 1);
      const rest = t.lyric ? 0 : title.replace(artist + " ", "").split(" ").filter(w => !words.includes(w)).length;
      const own = ` ${words.join(" ")} `.includes(` ${artist} `) ? 2 : 0;
      const near = artist.split(" ").some(w => words.includes(w)) ? 1.2 : 0;
      const altered = plainQuery && version ? 1.2 : 0;
      return { t, key, score: hit * 4 + own + near - altered + (p?.trust || 0) + (t.preview ? 0 : 1) - (t.loose ? 1.5 : 0) - Math.min(rest, 5) * 0.25 - Math.min(i, 30) * 0.05 + Math.min((t.rank || 0) / 1e6, 1) * 1.5, seen: new Set([id]) };
    });
  });
  const best = new Map();
  scored.forEach(x => {
    const old = best.get(x.key);
    if (!old) { best.set(x.key, x); return; }
    const lead = old.t.preview && !x.t.preview ? x : !old.t.preview && x.t.preview ? old : x.score > old.score ? x : old;
    const other = lead === x ? old : x;
    if (!lead.t.duration) lead.t.duration = other.t.full || other.t.duration;
    const seen = new Set([...old.seen, ...x.seen]);
    best.set(x.key, { ...lead, seen, score: Math.max(old.score, x.score) });
  });
  const total = x => x.score + Math.min(x.seen.size - 1, 2) * 0.6;
  const sorted = [...best.values()].sort((a, b) => total(b) - total(a));
  if (online.order) {
    const at = x => online.order.get(x.key) ?? Infinity;
    sorted.sort((a, b) => at(a) === at(b) ? 0 : at(a) - at(b));
    sorted.forEach(x => { if (!online.order.has(x.key)) online.order.set(x.key, online.order.size); });
  }
  return sorted.map(x => x.t);
}

function renderOnline() {
  renderSources();
  const box = $("#onlineResults");
  if (!box) return;
  const picked = activeSource();
  const provider = registry.search.get(picked);
  if (provider?.locked?.()) {
    if (box.querySelector(".src-setup")) return;
    box.innerHTML = `<div class="src-setup"><b>${esc(provider.name)} без ключа не дает искать</b><div></div></div>`;
    provider.setup?.(box.querySelector(".src-setup div"));
    return;
  }
  if (!online.q || !registry.search.size) { box.innerHTML = Crystal.explore.history(); return; }
  const wanted = [...online.results].filter(([id]) => picked === "all" || picked === id);
  const errors = wanted.filter(([, r]) => r.status === "error").map(([id, r]) => `${esc(registry.search.get(id)?.name)}: ${esc(r.error)}`);
  const loading = wanted.some(([, r]) => r.status === "loading");
  const items = mergeResults(picked);
  const shown = new Set(items.map(songKey));
  const fresh = list => list.filter(t => !shown.has(songKey(t)) && shown.add(songKey(t)));
  const versions = provider || !online.extras ? [] : [...items.filter(t => VERSION.test(t.title)), ...fresh(online.versions)];
  online.total = provider ? items.length : Crystal.explore.total(items, versions);
  const slow = wanted.some(([, r]) => r.slow);
  const note = provider?.note?.(items) || (provider && !loading && items.length && items.every(t => t.loose) ? "Точного совпадения нет, вот другие песни этого артиста" : "");
  const outside = !loading && items.length < 4 && provider?.outside?.(online.q);
  const status = slow ? "Площадка отвечает долго. Песни появятся здесь, как только придут" : provider?.empty || "Ничего не нашлось";
  const problems = errors.length && (provider || !items.length) ? `<div class="sub" style="font-size:13px">${errors.join("<br>")}</div>` : "";
  box.innerHTML = !provider ? problems + Crystal.explore.everything({ q: online.q, items, loading, versions, status, rows: online.rows }) : `<div class="rec-head"><h3>${esc(provider.name)}</h3>${items.length ? `<small>${Crystal.explore.plural(items.length, "трек", "трека", "треков")}</small>` : ""}</div>${problems}
    ${note ? `<div class="src-note">${esc(note)}</div>` : ""}${picked === "yandex" && outside && !items.length ? `<a class="chip cf-yandex-search-link" href="${esc(outside)}" target="_blank" rel="noopener noreferrer">Открыть официальный поиск Яндекс Музыки ↗</a>` : ""}
    ${items.length ? trackTable(items, "online", { to: online.rows }) : loading ? `<div class="skel-list" role="status" aria-label="Ищу">${"<i></i>".repeat(7)}</div>` : `<div class="empty">${esc(status)}</div>`}
    ${outside && (picked !== "yandex" || items.length) ? `<a class="chip src-out" href="${esc(outside)}" target="_blank" rel="noopener">Открыть этот поиск на сайте ${esc(provider.name)} ↗</a>` : ""}`;
  $$("canvas[data-soft]", box).forEach(c => softPaint(c, c.dataset.soft));
  let late = 0;
  $$("tr.row", box).forEach(row => {
    const t = lists[row.closest("table").dataset.list][+row.dataset.i];
    if (!online.shown.has(t.id)) online.shown.set(t.id, performance.now() + Math.min(late++, 14) * 28);
    const wait = online.shown.get(t.id) - performance.now();
    if (wait < -500) return;
    row.style.setProperty("--late", Math.round(wait) + "ms");
    row.classList.add("fresh");
  });
}

function settingRow(key, title, hint) {
  return `<label class="row-set"><span><b>${title}</b><small>${hint}</small></span><span class="switch"><input type="checkbox" data-setting="${key}" ${state[key] ? "checked" : ""}><i></i></span></label>`;
}

function renderSide() {
  document.body.classList.toggle("searching", state.view === "search");
  $$(".nav-item[data-view]").forEach(b => b.classList.toggle("active", b.dataset.view === (state.view === "explore" ? Crystal.explore.from() : state.view)));
  $$(".nav-item[data-page]").forEach(b => b.classList.toggle("active", state.view === "page" && b.dataset.page === state.param));
  $("#playlists").innerHTML = playlists().map(p => `<button class="pl-item ${state.view === "playlist" && state.param === p.id ? "active" : ""}" data-pl="${p.id}">${plCover(p)}<span><bdi${ownName(p)}>${esc(p.name)}</bdi><small>${p.source ? esc(p.source) + " · " : "Плейлист · "}${p.n}</small></span></button>`).join("");
  const pages = [...registry.pages].filter(([, p]) => !p.hidden);
  $("#pluginPagesTitle").hidden = !pages.length;
  $("#pluginPages").innerHTML = pages.map(([id, p]) => `<button class="nav-item ${state.view === "page" && state.param === id ? "active" : ""}" data-page="${id}">${p.icon || ""}<span>${esc(p.title)}</span></button>`).join("");
}

const place = { view: "", param: null };
function render() {
  const view = $("#view");
  const same = place.view === state.view && place.param === state.param;
  const top = same ? view.scrollTop : 0;
  Object.assign(place, { view: state.view, param: state.param });
  renderSide();
  if (state.view === "page") {
    const page = registry.pages.get(state.param);
    if (page) { view.innerHTML = ""; page.render(view); }
    else { state.view = "home"; coreViews.home(view); }
  } else (coreViews[state.view] || coreViews.home)(view);
  if (state.view === "home" && $("#homeExtra")) events.emit("home", $("#homeExtra"));
  renderPanel();
  events.emit("render", state.view);
  $$("canvas[data-soft]", view).forEach(c => softPaint(c, c.dataset.soft));
  if (top && view.scrollTop !== top) view.scrollTop = top;
  growRows();
}

function refreshView() {
  if (["playlist", "album"].includes(state.view)) { render(); return; }
  renderSide();
  refreshRows();
}

const WEBKIT_GTK = location.protocol === "tauri:" && navigator.userAgent.includes("Linux");
if (WEBKIT_GTK) document.startViewTransition = undefined;

function navigate(viewName, param = null) {
  const same = state.view === viewName && state.param === param;
  state.view = viewName;
  state.param = param;
  const turn = () => {
    if (!same) $("#view").scrollTop = 0;
    render();
  };
  if (same || state.eco) { turn(); return Promise.resolve(); }
  if (!document.startViewTransition) {
    turn();
    $("#view").animate({ opacity: [0, 1], transform: ["translateY(8px)", "none"] }, { duration: 280, easing: "cubic-bezier(.2, .8, .2, 1)" });
    return Promise.resolve();
  }
  const move = document.startViewTransition(turn);
  move.ready.catch(() => {});
  return move.updateCallbackDone;
}

function toast(text, icon = "", action = null) {
  const el = document.createElement("div");
  let timer = 0;
  el.className = "toast";
  el.innerHTML = `${icon}<span>${esc(text)}</span>${action ? `<button class="btn">${esc(action.label)}</button>` : ""}`;
  $("#toasts").appendChild(el);
  const close = () => {
    clearTimeout(timer);
    el.classList.add("out");
    setTimeout(() => el.remove(), 300);
  };
  const stay = () => {
    clearTimeout(timer);
    timer = setTimeout(() => (el.matches(":hover") ? stay() : close()), action ? 7000 : 2600);
  };
  if (action) $(".btn", el).addEventListener("click", () => { close(); action.run(); }, { once: true });
  stay();
  return {
    get open() { return !el.classList.contains("out"); },
    say(next) { $("span", el).textContent = next; stay(); },
    close
  };
}

let openPop = null;
function popover(anchor, items, title, { own = false } = {}) {
  const as = mine => (mine ? ' translate="no"' : "");
  closePopover();
  const el = document.createElement("div");
  el.className = "popover glass";
  el.innerHTML = (title ? `<div class="pop-title"${as(own)}>${esc(title)}</div>` : "") + items.map((it, i) => `<button data-i="${i}" class="${it.active ? "active" : ""}"><span${as(it.own)}>${esc(it.label)}</span><span style="color:var(--muted)"${as(it.ownHint)}>${esc(it.hint || "")}</span></button>`).join("");
  document.body.appendChild(el);
  lang.now();
  const r = anchor.getBoundingClientRect();
  const pr = el.getBoundingClientRect();
  el.style.left = Math.min(window.innerWidth - pr.width - 12, Math.max(12, r.left + r.width / 2 - pr.width / 2)) + "px";
  el.style.top = (r.top < window.innerHeight / 2 || r.top - pr.height - 10 < 12 ? Math.min(r.bottom + 10, window.innerHeight - pr.height - 12) : r.top - pr.height - 10) + "px";
  el.addEventListener("click", e => {
    const b = e.target.closest("button[data-i]");
    if (!b) return;
    items[+b.dataset.i].run();
    closePopover();
  });
  setTimeout(() => { openPop = el; });
  return el;
}
function closePopover() { openPop?.remove(); openPop = null; }

function confirmInline(btn, text = "Нажми еще раз, чтобы удалить") {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = "1";
  btn.classList.add("armed");
  toast(text);
  setTimeout(() => { delete btn.dataset.armed; btn.classList.remove("armed"); }, 3000);
  return false;
}

function setTheme(id) {
  state.theme = id;
  document.body.dataset.theme = id;
  store.set("theme", id);
  applyAccent();
  events.emit("theme", id);
  drawWave();
  if (state.view === "themes") render();
}

function setSetting(key, value) {
  state[key] = value;
  store.set(key, value);
  if (key === "eco") document.body.classList.toggle("eco", value);
  if (key === "dynAccent") { applyAccent(); drawWave(); }
  startLive();
  events.emit("setting", { key, value });
}

function setVolumeUi() {
  const v = $("#volume");
  v.value = media.level;
  v.style.setProperty("--p", +(media.level / MOST * 100).toFixed(2) + "%");
  events.emit("volume", media.level);
}

function setLevel(to) {
  media.level = Math.abs(to - 1) < 0.035 ? 1 : to;
  store.set("volume", media.volume);
  setVolumeUi();
}

function louder(up) {
  const now = Math.round(media.level * 100) / 5;
  setLevel((up ? Math.floor(now + 1) : Math.ceil(now - 1)) / 20);
}

function paintLike() {
  const b = $("#likeBtn");
  const isOn = !!current() && isLiked(current());
  b.classList.toggle("on", isOn);
  b.innerHTML = isOn ? ICONS.heart : ICONS.heartLine;
  return b;
}

events.on("restored", keys => {
  if (keys.has("saved") || keys.has("likedIds")) {
    state.tracks = [...state.tracks.filter(t => !t.remote), ...reuse(store.get("saved", []), state.tracks, { remote: true })];
    state.liked = new Set(store.get("likedIds", []));
    paintLike();
  }
  if (keys.has("hiddenSources")) online.hidden = new Set(store.get("hiddenSources", []));
  ["dynAccent", "viz"].forEach(k => { if (keys.has(k)) setSetting(k, store.get(k, state[k])); });
  const theme = store.get("theme", "crystal");
  if (keys.has("theme") && theme !== state.theme) setTheme(theme);
});

function toggleLike(track) {
  const t = track || current();
  if (!t) return;
  const liked = !isLiked(t);
  liked ? state.liked.add(t.id) : state.liked.delete(t.id);
  store.set("likedIds", [...state.liked]);
  if (liked && !state.tracks.some(x => x.id === t.id)) {
    t.remote = true;
    state.tracks.push(t);
    remote.delete(t.id);
    toast("Добавлено в любимые");
  } else if (!liked) {
    state.tracks.filter(x => x.id === t.id).forEach(x => remote.set(x.id, x));
    state.tracks = state.tracks.filter(x => x.id !== t.id);
    toast("Убрано из любимых");
  }
  saveRemoteLibrary();
  const b = paintLike();
  b.classList.remove("pop");
  void b.offsetWidth;
  b.classList.add("pop");
  events.emit("like", { track: t, liked });
  render();
}

const countSongs = n => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "трек" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "трека" : "треков"}`;

function updateStats() {
  const text = countSongs(state.tracks.length);
  if ($("#stats").textContent !== text) $("#stats").textContent = text;
}

function refreshRows() {
  const cur = current();
  $$("table.tracks[data-list]").forEach(table => {
    const list = lists[table.dataset.list] || [];
    $$("tr.row", table).forEach(row => {
      const t = list[+row.dataset.i];
      const on = !!cur && !!t && t.id === cur.id;
      if (!on && !row.classList.contains("playing")) return;
      row.classList.toggle("playing", on);
      row.firstElementChild.innerHTML = t ? rowPlay(t, +row.dataset.i, on) : "";
    });
  });
  renderPanel();
  syncLyrics(true);
}

function showTime(seconds) { $("#curTime").textContent = fmt(seconds); }
function showLength(seconds = media.duration || current()?.duration) { $("#durTime").textContent = fmt(seconds); }

function onSeeked() { drawWave(); syncLyrics(true); }

const mediaHandlers = {
  timeupdate() { reachGoal(); if (scrub === null) showTime(media.currentTime); if (!liveRaf) { drawWave(false); syncLyrics(); } events.emit("time", media.currentTime); },
  seeked: onSeeked,
  durationchange() { showLength(); },
  loadedmetadata() {
    showLength();
    const t = current();
    if (t && isFinite(media.duration) && (!t.duration || t.preview)) { t.duration = media.duration; refreshBadges(t); }
  },
  play() { if (media.engine && !playbackWatch) startPlaybackWatch(loadToken); setPlayIcon(); replay($("#playBtn"), "beat"); startLive(); refreshRows(); events.emit("play"); },
  pause() { setPlayIcon(); settle(); refreshRows(); events.emit("pause"); },
  tonechange() { events.emit("tonechange"); },
  ended() { stopPlaybackWatch(); events.emit("ended", current()); next(true); },
  error() {
    const t = current();
    if (!t || !media.engine && !audio.getAttribute("src")) return;
    if (!media.engine && audio.crossOrigin && !graph.ctx && /^https?:/.test(t.src || "") && !t.corsRetry) {
      t.corsRetry = true;
      audio.removeAttribute("crossorigin");
      audio.src = t.src;
      play();
      return;
    }
    reportFailure(loadToken, netFault("playback", "Не удалось воспроизвести трек"), "media-error");
  }
};

function dispatchMedia(engine, name) {
  if (media.engine === engine) mediaHandlers[name]?.();
}

function bindCore() {
  document.addEventListener("click", e => {
    if (openPop && !openPop.contains(e.target)) closePopover();
    const t = e.target;
    const nav = t.closest("[data-view]");
    if (nav) { navigate(nav.dataset.view); if (nav.dataset.view === "search") $("#search").focus(); return; }
    const go = t.closest("[data-view-go]");
    if (go) {
      navigate(go.dataset.viewGo);
      if (go.dataset.focusPlugin) setTimeout(() => $(`[data-settings="${go.dataset.focusPlugin}"]`)?.closest("article, .plugin-card, .plugin")?.scrollIntoView({ block: "center" }), 450);
      return;
    }
    const spoken = t.closest("[data-language]");
    if (spoken) { lang.set(spoken.dataset.language); return; }
    const pg = t.closest("[data-page]");
    if (pg) { navigate("page", pg.dataset.page); return; }
    const pl = t.closest("[data-pl]");
    if (pl) { navigate("playlist", pl.dataset.pl); return; }
    const pid = t.closest("[data-play-id]");
    if (pid) { const tr = state.tracks.find(x => x.id === pid.dataset.playId); if (current() === tr) toggle(); else playList([tr], 0); return; }
    const from = state.view === "explore" ? { source: currentFrom } : { playlist: $("#view .loose")?.dataset.drop };
    if (t.closest("[data-play-list]")) { playList(currentList, 0, from); return; }
    if (t.closest("[data-play-shuffle]")) { setShuffle(true); playList(currentList, Math.floor(Math.random() * currentList.length), from); return; }
    const pd = t.closest("[data-pl-delete]");
    if (pd) { const pr = registry.playlists.get(pd.dataset.plDelete); if (pr?.onDelete && confirmInline(pd)) { pr.onDelete(); navigate("home"); } return; }
    const lr = t.closest("[data-like-row]");
    if (lr) {
      const list = lists[lr.closest("table").dataset.list] || currentList;
      const tr = list[+lr.dataset.likeRow];
      if (tr) { toggleLike(tr); }
      return;
    }
    const ar = t.closest("[data-add-row]");
    if (ar) {
      const tr = (lists[ar.closest("table").dataset.list] || currentList)[+ar.dataset.addRow];
      if (tr) Crystal.myPlaylists.chooser(ar, tr);
      return;
    }
    const dr = t.closest("[data-drop-row]");
    if (dr) {
      const { list, drop } = dr.closest("table").dataset;
      const i = +dr.dataset.dropRow;
      Crystal.drop.song(drop, lists[list][i], i);
      const table = $("#view .loose");
      table?.classList.add("busy");
      setTimeout(() => table?.classList.remove("busy"), 240);
      if (!e.detail) $(`#view [data-drop-row="${i}"]`)?.focus({ preventScroll: true });
      return;
    }
    const pe = t.closest("[data-pl-edit]");
    if (pe) {
      if (registry.playlists.get(pe.dataset.plEdit)?.smart) Crystal.smart.editor(pe.dataset.plEdit);
      else Crystal.myPlaylists.editor({ id: pe.dataset.plEdit });
      return;
    }
    const rest = t.closest("[data-lists-all]");
    if (rest) {
      rest.closest(".rec-row").querySelector(".quick").outerHTML = quickLists();
      rest.remove();
      return;
    }
    const more = t.closest("[data-albums-more]");
    if (more) {
      const from = +more.dataset.albumsMore;
      const to = from + MORE_ALBUMS;
      more.previousElementSibling.insertAdjacentHTML("beforeend", albumCards(from, to));
      more.dataset.albumsMore = to;
      more.textContent = albumsLeft(to);
      if (to >= albums.length) more.remove();
      return;
    }
    const album = t.closest("[data-album]");
    if (album) {
      if (t.closest(".fab")) { playList(state.tracks.filter(x => x.album === album.dataset.album), 0); return; }
      navigate("album", album.dataset.album); return;
    }
    const of = t.closest("[data-online-filter]");
    if (of) { pickSource(of.dataset.onlineFilter); return; }
    const setup = t.closest("[data-src-setup]");
    if (setup) { searchSettings(setup); return; }
    const row = t.closest("tr.row");
    if (row) {
      const name = row.closest("table").dataset.list;
      const found = name === "online" || name === "versions";
      const from = found ? { source: name === "online" && activeSource() !== "all" ? activeSource() : "auto", mix: "after" } : { source: listFrom[name] || null, playlist: row.closest("table").dataset.drop };
      const list = lists[row.closest("table").dataset.list] || currentList;
      const tr = list[+row.dataset.i];
      const same = current()?.id === tr.id;
      if (t.closest(".row-play")) { same ? toggle() : playList(list, +row.dataset.i, from); return; }
      if (!same) playList(list, +row.dataset.i, from);
      else if (media.paused && Crystal.phone?.small()) play();
      Crystal.card.open($(".t-main .cover", row));
      return;
    }
    const q = t.closest("[data-qi]");
    if (q) { state.index = +q.dataset.qi; load(true); return; }
    const ly = t.closest("[data-lyr]");
    if (ly) {
      const v = ly.dataset.lyr;
      if (v === "paste") pasteLyrics();
      else if (v === "find") registry.lyricsFinder?.(current(), true);
      else shiftLyrics(+v);
      return;
    }
    const lp = t.closest(".lyrics p[data-t]");
    if (lp) { if (current()?.lyricsPlain) return; seek(+lp.dataset.t); if (media.paused) play(); return; }
    const tab = t.closest(".tab");
    if (tab) { state.tab = tab.dataset.tab; renderPanel(); syncLyrics(true); return; }
    const th = t.closest(".theme-card[data-theme], .theme-hit[data-theme], .live-card[data-theme]");
    if (th) { setTheme(th.dataset.theme); return; }
    const act = t.closest("[data-act]");
    if (act) { ({ prev, next: () => next(false), toggle })[act.dataset.act](); }
  });

  document.addEventListener("change", e => {
    const s = e.target.closest("[data-setting]");
    if (s) setSetting(s.dataset.setting, s.checked);
  });

  $("#playBtn").onclick = toggle;
  $("#nextBtn").onclick = () => next(false);
  $("#prevBtn").onclick = prev;
  $("#shuffleBtn").classList.toggle("on", state.shuffle);
  $("#shuffleBtn").onclick = () => (Crystal.services?.mix ? Crystal.services.mix.turn() : flipShuffle());
  const repeatUi = () => {
    const b = $("#repeatBtn");
    b.classList.toggle("on", state.repeat > 0);
    b.title = ["Повтор выключен", "Повтор очереди", "Повтор трека"][state.repeat];
    b.dataset.one = state.repeat === 2 ? "1" : "";
  };
  $("#repeatBtn").insertAdjacentHTML("beforeend", '<b class="one">1</b>');
  $("#repeatBtn").onclick = () => { state.repeat = (state.repeat + 1) % 3; store.set("repeat", state.repeat); repeatUi(); toast($("#repeatBtn").title); };
  repeatUi();
  $("#likeBtn").onclick = () => toggleLike();

  $("#volume").oninput = e => setLevel(+e.target.value);
  $("#volume").addEventListener("wheel", e => { e.preventDefault(); louder(e.deltaY < 0); }, { passive: false });

  const wave = $("#waveWrap");
  const hold = e => {
    const r = wave.getBoundingClientRect();
    scrub = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (media.duration || 0);
    showTime(scrub);
    drawWave(false);
  };
  const letGo = there => {
    if (scrub === null) return;
    const to = scrub;
    scrub = null;
    if (there) seek(to);
    showTime(there ? to : media.currentTime);
    drawWave(false);
  };
  wave.onpointerdown = e => {
    if (e.button !== 0) return;
    let allow = true;
    events.emit("wavepointer", { event: e, prevent: () => { allow = false; } });
    if (!allow) return;
    wave.setPointerCapture(e.pointerId);
    hold(e);
  };
  wave.onpointermove = e => { if (scrub !== null) hold(e); };
  wave.onpointerup = () => letGo(true);
  wave.onpointercancel = () => letGo(false);
  wave.onpointerenter = () => { line.want = 1; settle(); };
  wave.onpointerleave = () => { line.want = 0; settle(); };

  Object.entries(mediaHandlers).forEach(([name, fn]) => audio.addEventListener(name, () => { if (!media.engine) fn(); }));


  $("#newPlaylist").onclick = () => Crystal.myPlaylists.editor();

  let dragDepth = 0;
  window.addEventListener("dragenter", e => { e.preventDefault(); dragDepth++; $("#drop").classList.add("show"); });
  window.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; $("#drop").classList.remove("show"); } });
  window.addEventListener("dragover", e => e.preventDefault());
  window.addEventListener("drop", e => { e.preventDefault(); dragDepth = 0; $("#drop").classList.remove("show"); addFiles(e.dataTransfer.files); });

  $("#search").oninput = e => {
    state.query = e.target.value;
    if (state.view !== "search") navigate("search"); else coreViews.search($("#view"));
    runOnlineSearch(state.query);
  };
  $("#search").onfocus = () => { if (state.view !== "search") navigate("search"); };
  $("#view").addEventListener("scroll", growList, { passive: true });
  $("#panelBody").addEventListener("scroll", growQueue, { passive: true });
  $("#sources").onmousedown = e => e.preventDefault();
  const refit = () => { if (state.view === "search") renderSources(); };
  addEventListener("resize", refit);
  events.on("panel", refit);
  $("#search").onkeydown = e => { if (e.key === "Enter") { Crystal.explore.remember(state.query); searchMemo.clear(); online.q = null; runOnlineSearch(state.query); } };

  ["#fullBtn", "#npCover", "#npTitle"].forEach(s => { $(s).onclick = () => Crystal.card.open(); });

  document.addEventListener("keydown", e => {
    if (e.defaultPrevented) return;
    const typing = (e.target.tagName === "INPUT" && e.target.type !== "range" && e.target.type !== "checkbox") || ["TEXTAREA", "SELECT"].includes(e.target.tagName);
    if (typing) { if (e.code === "Escape") e.target.blur(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === "Space") { e.preventDefault(); toggle(); }
    else if (e.code === "ArrowRight") e.shiftKey ? next(false) : seek(media.currentTime + 5);
    else if (e.code === "ArrowLeft") e.shiftKey ? prev() : seek(media.currentTime - 5);
    else if (e.code === "ArrowUp" || e.code === "ArrowDown") { e.preventDefault(); louder(e.code === "ArrowUp"); }
    else if (e.code === "KeyF") Crystal.card.isOpen() ? Crystal.card.close() : Crystal.card.open();
    else if (e.code === "KeyL") toggleLike();
    else if (e.code === "KeyP") Crystal.panel.toggle();
    else if (e.code === "Escape") openPop ? closePopover() : Crystal.card.isOpen() ? Crystal.card.close() : Crystal.panel.leave();
  });

  events.on("seen", seen => {
    if (seen) drawWave();
    startLive();
  });
  let rt = 0;
  window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(drawWave, 120); });

  if ("mediaSession" in navigator) {
    navigator.mediaSession.setActionHandler("play", play);
    navigator.mediaSession.setActionHandler("pause", pause);
    navigator.mediaSession.setActionHandler("nexttrack", () => next(false));
    navigator.mediaSession.setActionHandler("previoustrack", prev);
  }
}

function addCommand(cmd) { registry.commands.add(cmd); return () => registry.commands.delete(cmd); }

function coreCommands() {
  [
    { title: "Играть или пауза", hint: "Пробел", run: toggle },
    { title: "Следующий трек", hint: "Shift →", run: () => next(false) },
    { title: "Предыдущий трек", hint: "Shift ←", run: prev },
    { title: "Мне нравится", hint: "L", run: toggleLike },
    { title: "Карточка трека", hint: "F", run: () => Crystal.card.open() },
    { title: "Перемешать очередь", run: flipShuffle },
    { title: "Открыть плагины", run: () => navigate("plugins") },
    { title: "Открыть оформление", run: () => navigate("themes") },
    { title: "Эко-режим вкл/выкл", run: () => { setSetting("eco", !state.eco); toast(state.eco ? "Эко-режим включен" : "Эко-режим выключен"); } },
    ...THEMES.map(t => ({ title: `Тема: ${t.name}`, hint: t.note, run: () => setTheme(t.id) }))
  ].forEach(addCommand);
}

window.Crystal = {
  version: "1.9.4",
  lang, state, audio: media, audioElement: audio, graph, events, registry, store,
  engines: {
    register(name, engine) {
      if (engine.rest) watchIdle(engine);
      engines.set(name, engine);
      engine.tone?.(bands);
      return () => {
        if (media.engine === engine) { engine.stop(); media.engine = null; }
        clearTimeout(idle.get(engine));
        idle.delete(engine);
        engines.delete(name);
      };
    },
    dispatch: dispatchMedia,
    tone
  },
  player: { toggleLike, play, pause, toggle, next: () => next(false), prev, seek, louder, current, playing, outside, deaf, passTo, park, playList, enqueue, dequeue, reorder, arrange, relay, setShuffle, restore, queue: queueInfo, isLiked, load, setFeeder: fn => { feeders.unshift(fn); return () => { const at = feeders.indexOf(fn); if (at >= 0) feeders.splice(at, 1); }; }, setPauseHook: fn => { pauseHook = fn; return () => { if (pauseHook === fn) pauseHook = null; }; } },
  icons: ICONS,
  ui: { trackTable, growRows, countSongs, setList, searchAgain, confirmInline, pasteLyrics, shiftLyrics, refreshLyrics: () => { state.lyricIndex = -1; if (state.tab === "lyrics") renderPanel(); renderFsLyrics(); syncLyrics(true); events.emit("words", current()); }, renderOnline, render, renderSide, navigate, toast, popover, closePopover, renderPanel, openPanel, syncLyrics, drawWave, setTheme, setSetting, openFullscreen: () => Crystal.card.open(), paintSource, sourceName, addCommand, $, $$, esc, fmt },
  lib: { netFetch, searchIn, aliasOf, makeTrack, reuse, parseLrc, byId, saveRemoteLibrary, isMono, isThemed, tracksFor, playlists, trackKey, sameTrack, packTrack, songOf, songNames, sameTake, untwin, matchTrack, findVersions, aliases: ALIASES, coverFor, artCss, collage, addFiles, accentFor },
  THEMES,
  _boot() {
    restoreRemoteLibrary();
    coreTabs();
    coreCommands();
    document.body.dataset.theme = state.theme;
    document.body.classList.toggle("eco", state.eco);
    bindCore();
    setVolumeUi();
    applyAccent();
    Crystal.panel.start();
    render();
    drawWave();
    updateStats();
    setInterval(updateStats, 3000);
  }
};
