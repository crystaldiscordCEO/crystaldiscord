"use strict";

Crystal.explore = (() => {
  const { store, registry, state, player, ui, lib, icons, lang } = Crystal;
  const { esc } = ui;
  const PLAY = '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>';
  const BACK = '<svg viewBox="0 0 24 24"><path d="M14.5 5.5 8 12l6.5 6.5L16 17l-5-5 5-5z"/></svg>';
  const KINDS = [["all", "Все"], ["tracks", "Треки"], ["artists", "Артисты"], ["albums", "Альбомы"], ["playlists", "Плейлисты"], ["versions", "Ремиксы"]];
  const NAMES = { artist: "Артист", album: "Альбом", playlist: "Плейлист" };
  const TOP = 4;
  const RETRY = 5000;
  const norm = s => Crystal.artists.norm(s);
  const catalog = () => Crystal.services?.catalog;
  const empty = () => ({ artists: [], albums: [], playlists: [] });

  let kind = "all";
  let found = { q: "", ...empty() };
  let recent = store.get("recentSearches", []);
  const cards = new Map();
  const pages = new Map();
  const places = new Map();
  const addPlace = (type, place) => { places.set(type, place); };
  let origin = { view: "search", top: 0 };

  const plural = (n, one, few, many) => `${n.toLocaleString(Crystal.lang.locale)} ${n % 10 === 1 && n % 100 !== 11 ? one : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? few : many}`;

  const look = q => {
    if (found.q === q) return;
    found = { q, ...empty() };
    if (!q || /^https?:/i.test(q) || !catalog()) return;
    catalog().find(lib.aliasOf(q)?.artist || q, q).then(result => {
      if (found.q !== q) return;
      found = { q, ...result };
      ui.renderOnline();
    }).catch(e => console.warn("[explore]", e.message));
  };

  const remember = q => {
    q = q.trim();
    if (q.length < 2 || /^https?:/i.test(q)) return;
    recent = [q, ...recent.filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 10);
    store.set("recentSearches", recent);
  };

  const paper = (x, size) => {
    const art = x.arts?.length === 4 ? "" : x.art || x.arts?.[0];
    const cover = art ? `${lib.artCss(art, size)} no-repeat, ` : x.arts?.length === 4 ? `${lib.collage(x.arts)}, ` : "";
    return cover + (x.tone || "var(--surface-2)");
  };
  const label = x => (x.label ? `<em>${esc(x.label)}</em>` : "");
  const foreign = x => (x.type === "mix" ? "" : ' translate="no"');
  const nameOf = x => (x.type === "mix" ? lang.say(x.title).replace(/[\u2068\u2069]/g, "") : x.title);
  const tone = x => (x.tone ? `;--tone:${x.tone}` : "");

  const card = x => {
    const key = `${x.type}:${x.id}`;
    cards.set(key, x);
    if (cards.size > 600) cards.delete(cards.keys().next().value);
    return `<button class="card ${x.type === "artist" ? "round" : ""}" data-open="${esc(key)}"><div class="cover ${x.label ? "mix-cover" : ""}" style="background:${esc(paper(x, "tile") + tone(x))}">${label(x)}</div><b${foreign(x)}>${esc(x.title)}</b><span>${esc(x.sub)}</span><span class="fab" title="Слушать">${PLAY}</span></button>`;
  };

  const shelf = (title, list, all) => list.length ? `<div class="rec-row"><div class="rec-head"><h3>${title}</h3>${all ? `<button class="chip" data-kind="${all}">Показать все</button>` : ""}</div><div class="rec-scroll">${list.map(card).join("")}</div></div>` : "";

  const bestArtist = q => {
    const words = norm(lib.aliasOf(q)?.artist || q);
    return found.artists.find(a => norm(a.title) === words) || found.artists.find(a => words.length > 3 && norm(a.title).startsWith(words)) || null;
  };

  const best = (q, items) => {
    const artist = bestArtist(q);
    if (artist) {
      cards.set(`artist:${artist.id}`, artist);
      return `<button class="best round" data-open="artist:${esc(artist.id)}"><canvas class="hero-bg" data-soft="${esc(lib.artCss(artist.art))}"></canvas><div class="cover" style="background:${esc(lib.artCss(artist.art, "tile"))} no-repeat, var(--surface-2)"></div><b translate="no">${esc(artist.title)}</b><span>${esc(artist.sub)}</span><span class="fab" title="Слушать">${PLAY}</span></button>`;
    }
    const t = items[0];
    return `<button class="best" data-best><canvas class="hero-bg" data-soft="${esc(t.cover.css)}"></canvas><div class="cover" style="background:${esc(t.cover.tile)}"></div><b translate="no">${esc(t.title)}</b><span><bdi translate="no">${esc(t.artist)}</bdi>${t.lyric ? " · нашел по словам песни" : ""}</span><span class="fab" title="Слушать">${PLAY}</span></button>`;
  };

  const songs = n => plural(n, "трек", "трека", "треков");
  const total = (items, versions) => kind === "versions" ? versions.length : items.length;

  const everything = ({ q, items, loading, versions, status, rows }) => {
    if (kind === "versions" && !versions.length && !loading) kind = "all";
    const count = id => id === "tracks" ? items.length : id === "versions" ? versions.length : found[id]?.length || 0;
    const kinds = KINDS.filter(([id]) => id !== "versions" || versions.length);
    const bar = `<div class="chips kinds">${kinds.map(([id, name]) => `<button class="chip ${id === kind ? "active" : ""}" data-kind="${id}">${name}${count(id) ? `<em>${count(id)}</em>` : ""}</button>`).join("")}</div>`;
    const wait = `<div class="skel-list" role="status" aria-label="Ищу">${"<i></i>".repeat(7)}</div>`;
    const none = loading ? wait : `<div class="empty">${esc(status)}</div>`;
    const list = (title, tracks, key, from = 0) => `<div class="rec-head more-tracks"><h3>${title}</h3><small>${songs(tracks.length)}${loading ? ", ищу еще" : ""}</small></div>${ui.trackTable(tracks, key, { from, to: from + rows })}`;
    if (kind === "tracks") return bar + (items.length ? list("Треки", items, "online") : none);
    if (kind === "versions") return bar + (versions.length ? list("Ремиксы и другие версии", versions, "versions") : none);
    if (kind !== "all") return bar + (found[kind].length ? `<div class="cards ${kind}">${found[kind].map(card).join("")}</div>` : none);
    const shelves = () => shelf("Артисты", found.artists.slice(0, 8), "artists") + shelf("Альбомы и синглы", found.albums.slice(0, 10), "albums") + shelf("Плейлисты", found.playlists.slice(0, 10), "playlists");
    if (!items.length) {
      const near = shelves();
      return bar + (near && !loading ? "" : none) + near;
    }
    return `${bar}<div class="top-grid"><div><h3>Лучший результат</h3>${best(q, items)}</div><div class="top-tracks"><h3>Треки</h3>${ui.trackTable(items, "online", { to: TOP })}</div></div>
      ${items.length > TOP ? list("Все треки", items, "online", TOP) : ""}`;
  };

  const history = () => recent.length ? `<div class="rec-head"><h3>Ты искал</h3><button class="chip" data-recent-clear>Очистить</button></div><div class="chips recents">${recent.map(q => `<button class="chip" data-recent="${esc(q)}" translate="no">${esc(q)}</button>`).join("")}</div>` : "";

  const pageOf = key => {
    const known = pages.get(key);
    if (known && !(known.failed && Date.now() - known.failed > RETRY)) return known;
    const [type, id] = key.split(":");
    const place = places.get(type);
    const page = { status: "loading", type, id, info: cards.get(key) || { type, id, title: "", sub: "", art: "" }, tracks: [], albums: [], artists: [], source: "top", extra: new Map() };
    if (pages.size > 30) pages.delete(pages.keys().next().value);
    pages.set(key, page);
    page.job = (place ? place.open(id) : catalog() ? catalog().open(type, id) : Promise.reject(new Error("Включи плагин «Deezer: каталог», из него берутся страницы артистов и альбомов"))).then(data => {
      Object.assign(page, data, { status: "ok", info: { ...page.info, ...data.info }, tracks: data.tracks.map(lib.makeTrack) });
    }, e => {
      Object.assign(page, { status: "error", error: e.message, failed: Date.now() });
    }).finally(() => refresh(key));
    return page;
  };

  const refresh = key => { if (state.view === "explore" && state.param === key) ui.render(); };

  const pickFrom = (key, id) => {
    const page = pages.get(key);
    if (!page) return;
    page.source = id;
    if (id !== "top" && !page.extra.has(id)) {
      const put = (list, status) => {
        page.extra.set(id, { status, tracks: list.filter(t => t.engine || t.src || t.needsMatch).map(t => lib.makeTrack({ ...t, provider: t.provider || id })) });
        refresh(key);
      };
      page.extra.set(id, { status: "loading", tracks: [] });
      lib.searchIn(id, page.info.title, list => put(list, "loading")).then(list => put(list, "ok"), () => { put([], "ok"); page.extra.delete(id); });
    }
    refresh(key);
  };

  const shownTracks = page => page.source === "top" ? page.tracks : page.extra.get(page.source)?.tracks || [];

  const view = el => {
    const key = state.param;
    const page = pageOf(key);
    const { info, type } = page;
    const tracks = shownTracks(page);
    const from = page.source === "top" ? "auto" : page.source;
    const busy = page.status === "loading" || page.source !== "top" && page.extra.get(page.source)?.status === "loading";
    ui.setList(tracks, from);
    const sources = type === "artist" ? [["top", "Популярное"], ...["soundcloud", "youtube", "yandex"].filter(id => registry.search.has(id)).map(id => [id, registry.search.get(id).name])] : [];
    el.innerHTML = `<button class="chip back" data-explore-back>${BACK}${origin.view === "home" ? "Главная" : state.query ? `Поиск: ${esc(state.query)}` : "Поиск"}</button>
      <div class="pl-hero ${type === "artist" ? "round" : ""}"><canvas class="hero-bg" data-soft="${esc(paper({ ...info, arts: [] }))}"></canvas><div class="pl-cover big ${info.label ? "mix-cover" : ""}" style="background:${esc(paper(info) + tone(info))}">${label(info)}</div>
      <div><small>${places.get(type)?.name || NAMES[type]}</small><h2 class="${info.title.length > 32 ? "long" : ""}"${foreign(info)}>${esc(info.title)}</h2><p>${esc(info.about || info.sub)}</p>
      <div class="pl-actions">${tracks.length ? `<button class="btn" data-play-list="1">${PLAY}Слушать</button><button class="btn ghost" data-play-shuffle>${icons.shuffle}Перемешать</button><button class="btn ghost" data-explore-keep>${icons.plus}В мои плейлисты</button>` : ""}</div></div></div>
      ${sources.length ? `<div class="chips">${sources.map(([id, name]) => `<button class="chip ${id === page.source ? "active" : ""}" data-explore-from="${id}">${esc(name)}</button>`).join("")}</div>` : ""}
      ${page.status === "error" ? `<div class="empty">${esc(page.error)}</div>` : tracks.length ? ui.trackTable(tracks, "explore", { source: from }) : busy ? `<div class="skel-list" role="status" aria-label="Загружаю">${"<i></i>".repeat(7)}</div>` : '<div class="empty">Здесь ничего не нашлось</div>'}
      ${shelf("Альбомы и синглы", page.albums)}
      ${shelf("Похожие артисты", page.artists)}`;
  };

  const listen = async key => {
    const page = pageOf(key);
    await page.job;
    if (page.status === "ok" && page.tracks.length) player.playList(page.tracks, 0, { source: "auto" });
    else ui.toast(page.error || "Здесь нечего включить");
  };

  const type = q => {
    const input = ui.$("#search");
    input.value = q;
    input.dispatchEvent(new Event("input"));
    input.focus();
  };

  document.addEventListener("click", e => {
    const at = name => e.target.closest(`[data-${name}]`);
    const open = at("open");
    if (open) {
      if (state.view === "search") remember(state.query);
      if (state.view !== "explore") origin = { view: state.view === "home" ? "home" : "search", top: ui.$("#view").scrollTop };
      if (e.target.closest(".fab")) listen(open.dataset.open);
      else ui.navigate("explore", open.dataset.open);
      return;
    }
    if (at("best")) {
      remember(state.query);
      ui.$("#onlineResults tr.row .row-play")?.click();
      return;
    }
    const pick = at("kind");
    if (pick) {
      kind = pick.dataset.kind;
      ui.renderOnline();
      ui.$("#view").scrollTo({ top: 0 });
      return;
    }
    const old = at("recent");
    if (old) { type(old.dataset.recent); return; }
    if (at("recent-clear")) {
      recent = [];
      store.set("recentSearches", recent);
      ui.renderOnline();
      return;
    }
    const from = at("explore-from");
    if (from) { pickFrom(state.param, from.dataset.exploreFrom); return; }
    if (at("explore-back")) {
      const { view, top } = origin;
      ui.navigate(view).then(() => { ui.$("#view").scrollTop = top; });
      return;
    }
    if (at("explore-keep")) {
      const page = pages.get(state.param);
      Crystal.myPlaylists.keep(nameOf(page.info), page.info.art || "", shownTracks(page));
      return;
    }
    if (state.view === "search" && e.target.closest("#onlineResults tr.row")) remember(state.query);
  });

  return { card, addPlace, from: () => origin.view, look, type, remember, everything, total, history, view, plural, reset: () => { kind = "all"; } };
})();
