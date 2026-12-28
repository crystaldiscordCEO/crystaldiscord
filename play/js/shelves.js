"use strict";

Crystal.shelves = (() => {
  const { store, state, lib, explore, lang, mixing, artists: { norm, lead } } = Crystal;
  const KEPT = "shelves";
  const HALF_DAY = 12 * 3600 * 1000;
  const DAY = 24 * 3600 * 1000;
  const FRESH_DAYS = 180;
  const ROW = 14;
  const SONGS = 50;
  const LIKED = 10;
  const VOICES = 6;
  const RADAR_DAYS = 60;
  const RADAR_ARTISTS = 24;
  const RADAR_RELEASES = 30;
  const RADAR_FROM_ALBUM = 3;
  const VIOLET = "#7b5cff";
  const KIND = { single: "Сингл", ep: "EP" };

  const catalog = () => Crystal.services?.catalog;
  const taste = () => Crystal.services?.taste;
  const today = () => { const now = new Date(); return Math.floor((now - now.getTimezoneOffset() * 60000) / DAY); };
  const once = (list, keyOf) => { const seen = new Set(); return list.filter(x => { const key = keyOf(x); return !seen.has(key) && seen.add(key); }); };

  const basis = () => {
    const old = store.get(KEPT, null);
    const day = today();
    if (old?.day === day && old.lang === lang.code && Date.now() - old.at < HALF_DAY) return old;
    const { profile, top } = taste();
    const { genres, artists } = profile();
    const next = {
      at: Date.now(), day, lang: lang.code, spin: old?.day === day ? old.spin : 0, rows: {},
      genres: top(genres, 4).map(([id]) => id),
      artists: once(top(artists, 16).map(([name]) => name), norm).slice(0, 12)
    };
    store.set(KEPT, next);
    return next;
  };
  const moment = () => { const { day, spin } = basis(); return day + spin; };
  const likes = () => { const { genres, artists } = basis(); return { genres: genres.map(id => taste().byId[id]).filter(Boolean), artists }; };
  const forget = (spin = 0) => {
    const old = store.get(KEPT, null);
    if (old) store.set(KEPT, { ...old, at: 0, rows: {}, spin: old.spin + spin });
  };

  let losses = 0;
  const jobs = new Map();
  const remember = (id, make) => {
    const { at, rows } = basis();
    if (rows[id]) return Promise.resolve(rows[id]);
    const key = `${at}|${id}`;
    const before = losses;
    if (!jobs.has(key)) jobs.set(key, make().then(list => {
      const cards = once(list, x => x.id).slice(0, ROW);
      const now = basis();
      if (cards.length && now.at === at && losses === before) store.set(KEPT, { ...now, rows: { ...now.rows, [id]: cards } });
      return cards;
    }).finally(() => jobs.delete(key)));
    return jobs.get(key);
  };

  const dice = seed => () => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
  const seedOf = text => [...text].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619), 2166136261);
  const shuffled = (list, chance) => list.map(x => [chance(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  const turn = (list, n) => Array.from({ length: Math.min(n, list.length) }, (_, i) => list[(moment() + i) % list.length]);
  const each = async (list, run) => {
    const done = await Promise.all(list.map(async x => { try { return await run(x); } catch { losses++; return []; } }));
    return done.filter(x => x.length);
  };
  const braid = lists => Array.from({ length: Math.max(0, ...lists.map(l => l.length)) }, (_, i) => lists.map(l => l[i]).filter(Boolean)).flat();

  const known = async names => (await each(names, async name => (await catalog().artist(name) ? [name] : []))).flat();
  const circle = n => {
    const { genres, artists } = likes();
    return once([...artists, ...genres.slice(0, 2).flatMap(g => turn(g.artists, 4))], norm).slice(0, n);
  };
  const near = async () => (await known(circle(9))).slice(0, 6);

  const byFans = (a, b) => b.fans - a.fans;
  const sameAlbum = a => norm(`${a.artist} ${a.title.replace(/\s*[([].*$/, "")}`);
  const albumCard = a => ({ type: "album", id: a.id, title: a.title, sub: [a.artist && lang.own(a.artist), a.date.slice(0, 4), KIND[a.kind]].filter(Boolean).join(" · "), art: a.art });
  const albumsBy = names => each(names, name => catalog().albumsBy(name));
  const best = list => once(list.filter(a => a.kind === "album").sort(byFans), sameAlbum).slice(0, 4);

  const loved = async names => braid((await albumsBy(names)).map(best)).map(albumCard);
  const popular = async names => once((await albumsBy(names)).flatMap(best).sort(byFans), sameAlbum).map(albumCard);
  const newest = async names => {
    const from = Date.now() - FRESH_DAYS * DAY;
    const out = (await albumsBy(names)).flat().filter(a => Date.parse(a.date) > from && Date.parse(a.date) <= Date.now());
    return once(out.sort((a, b) => b.date.localeCompare(a.date)), sameAlbum).map(albumCard);
  };

  const voices = genre => {
    const { profile, genreOf } = taste();
    const mine = Object.entries(profile().artists).filter(([name, love]) => love > 0 && genreOf({ title: "", artist: name }) === genre.id).sort((a, b) => b[1] - a[1]).map(([name]) => name);
    return once([...mine.slice(0, 2), ...turn(genre.artists, VOICES)], norm).slice(0, VOICES);
  };

  const mixes = async () => {
    const { genres, artists: all } = likes();
    const artists = catalog() ? await known(all) : [];
    const list = [];
    const shown = new Set();
    const face = names => { const name = names.find(n => !shown.has(norm(n))) || names[0] || ""; shown.add(norm(name)); return name; };
    const add = (kind, { value = "", title, label = title, sub, who = "", tone }) => list.push({ who, card: { type: "mix", id: `${kind}~${moment()}~${encodeURIComponent(value)}`, title, label, sub, tone, art: "" } });
    if (catalog()) {
      if (artists.length || genres.length) add("day", { title: "Кристалл дня", sub: "Все любимое понемногу", who: face([...artists, ...(genres[0]?.artists || [])]), tone: VIOLET });
      if (artists.length) add("radar", { title: "Радар новинок", sub: "Что вышло у твоих артистов", who: face(artists.toReversed()), tone: "#ff8a3d" });
      genres.forEach(g => { const names = voices(g); add("genre", { value: g.id, title: `Микс: ${g.name}`, label: g.name, sub: names.slice(0, 3).map(lang.own).join(", "), who: face(names), tone: g.color }); });
      turn(artists.slice(0, 6), 3).forEach(name => add("artist", { value: name, title: `В духе ${lang.own(name)}`, label: lang.own(name), sub: "И похожие артисты", who: name, tone: lib.coverFor(name).css.match(/hsl\([^)]+\)/)?.[0] || VIOLET }));
      if (genres.length) add("new", { title: "Открытия", sub: "Артисты, которых ты еще не включал", who: face(genres[0].artists.toReversed()), tone: "#00a884" });
    }
    if (state.liked.size >= LIKED) add("liked", { title: "Снова любимое", sub: "Из твоих лайков, каждый день по-новому", tone: "#ff4f7b" });
    await each(list.filter(x => x.who), async x => { x.card.art = (await catalog().artist(x.who))?.art || ""; return []; });
    return list.map(x => x.card);
  };

  const topOf = (name, weight = 1) => catalog().top(name, 25).then(tracks => ({ weight, why: name, tracks }));
  const nearTo = (name, weight = 1) => Crystal.services.similar.radio(lead(name)).then(tracks => ({ weight, why: `~${name}`, tracks }));
  const strangers = async names => {
    const met = new Set(Object.keys(taste().profile().artists).map(norm));
    return once(braid(await each(names, name => catalog().near(name))), norm).filter(name => !met.has(norm(name)));
  };

  const gather = {
    day: ({ genres, artists }) => [...artists.slice(0, 5).map(a => topOf(a, 2)), ...turn(artists, 2).map(a => nearTo(a)), ...genres.slice(0, 2).flatMap(g => turn(g.artists, 2)).map(a => topOf(a))],
    genre: (_, id) => { const names = voices(taste().byId[id]); return [...names.map(a => topOf(a)), ...names.slice(0, 2).map(a => nearTo(a))]; },
    artist: async (_, name) => {
      const close = await catalog().near(name).catch(() => []);
      return [topOf(name, 2), nearTo(name, 2), ...close.slice(0, 4).map(a => topOf(a))];
    },
    new: async ({ genres, artists }) => (await strangers([...artists.slice(0, 3), ...genres.slice(0, 2).flatMap(g => turn(g.artists, 1))])).slice(0, 10).map(a => topOf(a))
  };

  const freshSongs = async () => {
    const { profile, top } = taste();
    const own = once(top(profile().artists, RADAR_ARTISTS * 2).map(([name]) => name), norm);
    const close = own.length < RADAR_ARTISTS / 2 ? braid(await each(own.slice(0, 4), name => catalog().near(name))) : [];
    const names = once([...own, ...close], norm).slice(0, RADAR_ARTISTS);
    const from = Date.now() - RADAR_DAYS * DAY;
    const before = losses;
    const fresh = once((await albumsBy(names)).flat()
      .filter(a => a.kind !== "compile" && Date.parse(a.date) > from && Date.parse(a.date) <= Date.now())
      .sort((a, b) => b.date.localeCompare(a.date)), sameAlbum).slice(0, RADAR_RELEASES);
    const songs = await each(fresh, async a => {
      const { tracks } = await catalog().open("album", a.id);
      return a.kind === "album" ? [...tracks].sort((x, y) => (y.rank || 0) - (x.rank || 0)).slice(0, RADAR_FROM_ALBUM) : tracks.slice(0, 1);
    });
    if (!songs.length && losses > before) throw new Error("Каталог сейчас не отвечает, попробуй чуть позже");
    return once(songs.flat().filter(t => !Crystal.picks.banned(t)), lib.trackKey).slice(0, SONGS);
  };

  const about = tracks => `${explore.plural(tracks.length, "трек", "трека", "треков")} · завтра будет новый`;
  const page = tracks => ({ info: { about: about(tracks) }, tracks, albums: [], artists: [] });

  const open = async id => {
    const [kind, , value] = id.split("~");
    const chance = dice(seedOf(id));
    if (kind === "liked") return page(shuffled(state.tracks.filter(t => state.liked.has(t.id)), chance).slice(0, SONGS));
    if (!catalog() || !taste()?.profile()) throw new Error("Для миксов нужны плагины «Deezer: каталог» и «Мой вкус»");
    if (kind === "radar") {
      const tracks = await freshSongs();
      if (!tracks.length) throw new Error("За два месяца у твоих артистов ничего не вышло. Загляни позже");
      return { ...page(tracks), info: { about: `${explore.plural(tracks.length, "трек", "трека", "треков")} · вышли за последние два месяца, свежие первые` } };
    }
    const done = await Promise.allSettled(await gather[kind](likes(), decodeURIComponent(value)));
    const loves = taste().profile().artists;
    const tracks = mixing.rank(done.filter(x => x.status === "fulfilled").map(x => x.value), {
      skip: t => Crystal.picks.banned(t) || kind === "new" && Crystal.picks.heard(t),
      love: t => Math.min(1, Math.max(0, loves[t.artist] || 0) / 20),
      chance,
      limit: SONGS
    }).map(x => x.track);
    if (!tracks.length) throw new Error("Каталог сейчас не отвечает, попробуй чуть позже");
    return page(tracks);
  };

  explore.addPlace("mix", { name: "Микс Crystalfy", open });

  const rows = () => {
    const { genres: [first, second], artists } = likes();
    const others = (first?.artists || []).filter(name => !artists.some(a => norm(a) === norm(name)));
    const voiced = others.length > 2 ? others : first?.artists || [];
    const ready = basis().rows;
    const row = (id, title, hint, make) => ({ id, title, hint, cards: ready[id], load: () => remember(id, make) });
    return [
      row("mixes", "Кристальные миксы", "Собраны под твой вкус, каждый день новые", mixes),
      { id: "shared", title: "Плейлисты слушателей", hint: "Их показали всем сами слушатели, сначала самые прослушиваемые", cards: Crystal.shared.known(), none: () => (Crystal.shared.ready() ? "Пока никто не показал свой плейлист. Стань первым: открой любой свой и нажми «Показать всем»" : ""), load: () => Crystal.shared.top() },
      ...(!catalog() ? [] : [
        row("albums", "Альбомы в твоем вкусе", "Самые любимые у твоих и похожих артистов", async () => loved(await near())),
        row("lists", "Популярные плейлисты", "С твоими и похожими артистами, у первых больше всего поклонников", async () => catalog().listsWith(await near())),
        row("new", "Новинки", "У твоих и похожих артистов за последние полгода", () => newest(circle(14))),
        first && row("popular", `Популярные альбомы: ${first.name}`, "У первых больше всего поклонников", () => popular(turn(voiced, VOICES))),
        second && row("more", `Плейлисты: ${second.name}`, "Тоже твой жанр", () => catalog().listsWith(turn(second.artists, VOICES))),
        row("chart", "Сейчас слушают в мире", "Альбомы из чарта Deezer", async () => (await catalog().chart()).map(albumCard))
      ].filter(Boolean))
    ];
  };

  return { rows, open, forget };
})();
