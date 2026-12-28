Crystal.plugin({
  id: "wave",
  name: "Моя волна",
  icon: "🌊",
  description: "Бесконечное радио по твоему вкусу. Смотрит на лайки, плейлисты и прослушанное из аккаунта, сразу замечает пропуски и объясняет, почему выбрала песню",
  inspired: "Моя волна в Яндекс Музыке и Spotify Radio",
  tags: ["Поиск", "Удобство"],
  defaultEnabled: true,
  start(api) {
    const { esc } = api.ui;
    const ICON = {
      play: '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z"/></svg>',
      pause: '<svg viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zm6.5 0H17v14h-3.5z"/></svg>',
      gear: '<svg viewBox="0 0 24 24"><path d="m19.4 13 .1-1-.1-1 2.1-1.6-2-3.5-2.5 1a7 7 0 0 0-1.7-1L15 3.3h-4l-.4 2.6a7 7 0 0 0-1.7 1l-2.5-1-2 3.5L6.5 11l-.1 1 .1 1-2.1 1.6 2 3.5 2.5-1c.5.4 1.1.7 1.7 1l.4 2.6h4l.4-2.6c.6-.3 1.2-.6 1.7-1l2.5 1 2-3.5zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/></svg>',
      ban: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 2a7 7 0 0 1 5.6 11.2L7.8 6.4A7 7 0 0 1 12 5zM6.4 7.8l9.8 9.8A7 7 0 0 1 6.4 7.8z"/></svg>'
    };
    const SOURCES = [
      { id: "soundcloud", name: "SoundCloud", hint: "полные треки" },
      { id: "audius", name: "Audius", hint: "полные треки" },
      { id: "deezer", name: "Deezer", hint: "умные похожие артисты" },
      { id: "lastfm", name: "Last.fm", hint: "похожие артисты, нужен ключ" },
      { id: "youtube", name: "YouTube", hint: "полные треки с каналов артистов" }
    ];
    const MOODS = [
      { id: "mix", name: "Всё сразу" },
      { id: "favorite", name: "Любимое" },
      { id: "discover", name: "Незнакомое" },
      { id: "popular", name: "Популярное" }
    ];
    const COMMON = ["pop", "rap", "electronic"];
    const WHY = { song: "похоже на", artist: "ты любишь", near: "рядом с" };
    const BATCH = 8;
    const POOL = 16;
    const PATIENCE = 4000;
    const DEADLINE = 12000;
    const JUST = 60;
    const NEAR = 3;
    const LATELY = 12;
    const AHEAD = 4;
    const MONTH = 30 * 24 * 3600 * 1000;
    const MAPPED = 32;
    const TIES = 30;
    const MAP_WAIT = 1200;
    const MAP_PACE = 300;
    const TOP = 40;
    const FANS = 300;
    const PLAYS = 100000;

    const sources = () => api.storage.get("sources", ["soundcloud", "audius", "deezer"]);
    const TONGUES = [{ id: "any", name: "Любой" }, { id: "ru", name: "Русский" }, { id: "foreign", name: "Иностранный" }];
    const tongue = () => api.storage.get("tongue", "any");
    const mood = () => api.storage.get("mood", "mix");
    const picks = Crystal.picks;
    const { learn, session, seedsOf, choose, favorites, blend, flow, kinship, centerOf, prepare, lineUp, narrow, speaks, draw: sample, whoOf } = Crystal.myWave;
    const { nameOf } = Crystal.mixing;
    const { norm, lead } = Crystal.artists;
    const whys = new Map();
    let now = session();
    let active = false;
    let loading = false;
    let filling = null;
    let settingsOpen = false;
    let banBtn = null;

    const taste = () => Crystal.services?.taste;
    const shop = () => Crystal.services?.catalog;
    const cloud = () => Crystal.services?.soundcloud;
    const has = id => sources().includes(id);
    const wait = ms => new Promise(done => setTimeout(done, ms));

    const lastfm = async (method, about) => {
      const key = api.storage.get("lastfmKey", "");
      if (!key) return {};
      const query = new URLSearchParams({ format: "json", api_key: key, method, autocorrect: 1, limit: 25, ...about });
      return (await fetch(`https://ws.audioscrobbler.com/2.0/?${query}`)).json();
    };
    const lastfmTracks = list => (list || []).map(t => ({
      id: "lf_" + `${t.artist?.name}_${t.name}`.replace(/[^\p{L}\p{N}]+/gu, "_"),
      title: t.name,
      artist: t.artist?.name || "",
      needsMatch: true,
      link: t.url,
      source: "lastfm"
    }));

    const songsBy = async (source, name) => {
      if (source === "deezer") {
        if (!shop()) return [];
        if (mood() === "popular") return shop().top(name, 8);
        const best = (await shop().top(name, TOP)).map((track, i) => ({ track, i }));
        return sample(best, TOP >> 1, x => 1 / (1 + x.i / 10), Math.random).map(x => x.track);
      }
      if (source === "soundcloud" && shop() && has("deezer")) return [];
      if (source === "lastfm") return lastfmTracks((await lastfm("artist.gettoptracks", { artist: name })).toptracks?.track);
      const place = Crystal.registry.search.get(source);
      if (!place) return [];
      const list = place.suggest ? await place.suggest(name) : (await place.search(name)).filter(t => t.verified && norm(lead(t.artist)) === norm(name));
      return list.map(t => ({ ...t, provider: t.provider || source }));
    };

    const songsLike = async t => {
      if (!cloud()) return [];
      const ref = t.engine === "soundcloud" ? t.ref : (await cloud().twin({ ...t, duration: t.preview && t.full || t.duration }))?.ref;
      return ref ? (await cloud().like(ref)).filter(t => !(t.plays < PLAYS)) : [];
    };

    const FULL = "soundcloud-all";
    const findWhole = async t => {
      if (!t.preview && !t.needsMatch) return true;
      const place = Crystal.registry.upgraders.find(u => u.id === FULL);
      if (!place) return null;
      const hit = await place.find(t);
      if (hit) Object.assign(t, hit, { preview: false, needsMatch: false, duration: t.full || hit.duration || t.duration, home: t.home || t.link, upgradedFrom: t.provider || t.source, matchedBy: FULL });
      return !!hit;
    };

    const EXTRA = 12;
    const CHECKED = 400;
    const RETRY = 1200;
    const answers = new Map();
    const again = ask => ask().catch(() => wait(RETRY).then(ask));
    const lookUp = async ({ track, why, by }) => {
      if (track.source !== "soundcloud" || !shop()) return { track, why, by };
      const { performer, title, who } = nameOf(track);
      const star = await again(() => shop().artist(performer));
      if (!star || star.fans < FANS) return null;
      const names = api.lib.songNames(title, performer);
      const songs = await api.lib.searchIn("deezer", `${performer} ${title}`).catch(() => null);
      if (!songs) return { why, by, track: { ...track, artist: star.title, title } };
      const real = songs.find(x => norm(lead(x.artist)) === who && api.lib.songNames(x.title, x.artist).some(name => names.includes(name)) && Math.abs((x.full || x.duration) - track.duration) <= EXTRA);
      return real ? { why, by, track: { ...track, artist: real.artist, title: real.title, album: real.album, art: real.art || track.art } } : null;
    };
    const genuine = async x => {
      const key = `${x.track.id}|${Math.round(x.track.duration || 0)}`;
      if (!answers.has(key)) {
        const found = await lookUp(x).catch(() => undefined);
        if (found === undefined) return null;
        if (answers.size >= CHECKED) answers.delete(answers.keys().next().value);
        answers.set(key, found?.track || null);
      }
      const track = answers.get(key);
      return track && { ...x, track: { ...track } };
    };
    const verify = async list => {
      const out = [];
      for (let i = 0; i < list.length && out.length < POOL; i += POOL) out.push(...(await Promise.all(list.slice(i, i + POOL).map(genuine))).filter(Boolean));
      return out.slice(0, POOL);
    };

    const ties = api.storage.get("kin", {});
    let mapping = null;
    let kin = kinship({ loved: [], artists: new Map() });
    const stale = who => !(ties[who]?.at > Date.now() - MONTH);
    const relate = mine => {
      kin = kinship(mine, Object.fromEntries(Object.entries(ties).map(([who, x]) => [who, x.names])));
      now.knows(kin);
      return kin;
    };
    const explore = mine => {
      if (mapping || !shop() || !has("deezer")) return mapping;
      const left = mine.loved.slice(0, MAPPED).filter(a => stale(a.who));
      if (!left.length) return null;
      const job = (async () => {
        for (const { name, who } of left) {
          if (!active && !loading) break;
          const names = await shop()?.near(name, TIES).catch(() => null);
          if (names) ties[who] = { at: Date.now(), names };
          await wait(MAP_PACE);
        }
        const most = Object.entries(ties).sort((a, b) => b[1].at - a[1].at).slice(0, MAPPED * 3);
        api.storage.set("kin", Object.fromEntries(most));
      })().finally(() => { if (mapping === job) mapping = null; });
      mapping = job;
      return job;
    };

    const neighbours = async (name, mine) => {
      const known = [...ties[norm(lead(name))]?.names || await shop()?.near(name).catch(() => []) || []];
      if (!known.length && has("lastfm")) known.push(...((await lastfm("artist.getsimilar", { artist: name })).similarartists?.artist || []).map(a => a.name));
      const open = known.filter(near => { const love = mine.love({ title: "", artist: near }); return mood() === "discover" ? love === 0 : love >= 0; });
      return sample(open, NEAR, near => .15 + kin.pull(norm(lead(near))), Math.random);
    };

    const jobsOf = (seed, mine) => {
      const by = seed.kind === "song" ? whoOf(seed.value) : norm(lead(seed.value));
      const list = (job, share = 1) => ({ job, weight: seed.weight * share, why: seed.why, by });
      const radio = name => (has("deezer") ? [list(() => Crystal.services?.similar?.radio(name) || [], .7)] : []);
      if (seed.kind === "song") {
        const { artist, title } = seed.value;
        return [
          ...(has("soundcloud") ? [list(() => songsLike(seed.value))] : []),
          ...(has("lastfm") ? [list(async () => lastfmTracks((await lastfm("track.getsimilar", { artist: lead(artist), track: title })).similartracks?.track))] : []),
          ...radio(artist)
        ];
      }
      if (seed.kind !== "near") return sources().map(source => list(() => songsBy(source, seed.value)));
      const names = neighbours(seed.value, mine);
      return [...radio(seed.value), ...sources().flatMap(source => Array.from({ length: NEAR }, (_, i) => list(async () => { const name = (await names)[i]; return name ? songsBy(source, name) : []; })))];
    };

    const gather = async (seeds, mine) => {
      const lists = [];
      const jobs = seeds.flatMap(seed => jobsOf(seed, mine)).map(async ({ job, weight, why, by }) => {
        try {
          const tracks = await job();
          if (tracks?.length) lists.push({ weight, why, by, tracks });
        } catch (e) { console.warn("[wave]", e.message); }
      });
      const all = Promise.all(jobs);
      await Promise.race([all, wait(PATIENCE)]);
      if (new Set(lists.map(x => x.why)).size < 2) await Promise.race([all, wait(DEADLINE - PATIENCE)]);
      return [...lists];
    };

    const known = () => learn({
      liked: api.lib.tracksFor("liked"),
      lists: [...Crystal.store.get("playlists", []), ...Crystal.store.get("plugin.playlist-import.playlists", [])].map(p => (p?.tracks || []).filter(t => t?.title && t.artist)),
      stats: Crystal.store.get("plugin.stats.data", {}),
      profile: taste()?.profile()
    });

    const own = t => api.lib.byId(t.id) || api.lib.makeTrack({ ...t });
    const around = () => {
      const mine = narrow(known(), tongue());
      const tz = taste();
      const genres = tz ? tz.top(tz.profile()?.genres, 4) : [];
      const most = genres[0]?.[1] || 1;
      const idols = (genres.length ? genres.map(([id]) => id) : COMMON).flatMap(id => tz?.byId[id]?.artists || []).filter(name => speaks(mine, tongue(), { name }));
      const history = Crystal.store.get("plugin.history.list", []).filter(t => t?.title && t.artist);
      const past = [...history.map(t => nameOf(t).key).reverse(), ...picks.past().map(t => nameOf(t).key)];
      const queued = new Set(api.player.queue().ids.map(id => api.lib.byId(id)).filter(Boolean).map(t => nameOf(t).key));
      const lately = [...past.slice(-LATELY).map(key => key.split("|")[0]), ...upcoming().map(whoOf)];
      const line = { taste: mine, lately, mood: mood(), tongue: tongue(), now, banned: picks.banned, queued, genre: t => (tz?.profile()?.genres?.[tz.genreOf(t)] || 0) / most };
      return { mine, idols, past, line };
    };

    const lovedOnes = ({ mine, line, past }, center = null) => (now.home ? [] : favorites(mine, { ...line, kin, center, recent: new Set(past.slice(-Math.min(JUST, mine.songs.length >> 1))) }));

    const candidates = async (scene = around()) => {
      const { mine, idols, past, line } = scene;
      relate(mine);
      const learning = explore(mine);
      if (learning) {
        await Promise.race([learning, wait(MAP_WAIT)]);
        relate(mine);
      }
      let center = now.home ? null : centerOf(mine, now, { kin });
      if (center) now.visit(center.who);
      let fresh = [];
      for (const heard of [new Set(past), new Set(past.slice(-JUST))]) {
        const lists = await gather(seedsOf(mine, mood(), now, { idols, kin, center }), mine);
        fresh = await verify(choose(lists, { ...line, kin, heard, limit: POOL * 2 }));
        fresh.forEach(x => line.queued.add(nameOf(x.track).key));
        if (fresh.length > 3) break;
        center = null;
      }
      const { ids, index } = api.player.queue();
      const before = ids.slice(Math.max(0, index + 1 - LATELY)).map(id => api.lib.byId(id)).filter(Boolean);
      return flow(blend(fresh, lovedOnes(scene, center), mood()), before, kin).map(x => ({ ...x, track: own(x.track) }));
    };

    let ours = false;
    const playOwn = (list, i) => {
      ours = true;
      const job = api.player.playList(list, i, { mix: "off" });
      ours = false;
      return job;
    };

    const upcoming = () => {
      const { ids, index } = api.player.queue();
      return ids.slice(index + 1).filter(id => whys.has(id)).map(id => api.lib.byId(id)).filter(Boolean);
    };

    const homes = new Map();
    const arrivals = [];
    const arrive = () => arrivals.splice(0).forEach(done => done());
    const join = x => {
      if (api.player.queue().ids.includes(x.track.id) || now.unfit(x.track, x.why)) return;
      whys.set(x.track.id, x.why);
      homes.set(x.track.id, x.by);
      api.player.enqueue([x.track]);
      arrive();
      paint();
    };

    const settle = (list, place) => {
      const { ids, index } = api.player.queue();
      let line = lineUp(list.filter(x => !now.unfit(x.track, x.why)), { [place]: upcoming(), heard: ids.slice(0, index + 1) });
      list.forEach(x => {
        if (!line.includes(x.track)) return;
        whys.set(x.track.id, x.why);
        homes.set(x.track.id, x.by);
      });
      if (place === "after") line = flow(line.map(t => ({ track: t, why: whys.get(t.id), by: homes.get(t.id) })), [api.player.current()].filter(Boolean), kin).map(x => x.track);
      api.player.dequeue(line.map(t => t.id));
      api.player.enqueue(line);
      arrive();
    };
    api.onDispose(api.player.setFeeder(() => {
      if (!active) return undefined;
      const { ids, index } = api.player.queue();
      if (index < ids.length - 1) return null;
      return Promise.race([refill(), new Promise(done => arrivals.push(done))]);
    }));

    const refill = async () => {
      if (filling || upcoming().length >= AHEAD) return filling;
      const mine = now;
      const going = () => mine === now && filling === job && active;
      const job = candidates().then(async list => {
        if (!going()) return;
        const whole = await prepare(list, findWhole, { want: BATCH, going, ready: x => { if (going()) join(x); } });
        if (going()) settle(whole.deaf ? list.slice(0, BATCH) : whole.list, "before");
      }).catch(e => console.warn("[wave]", e.message)).finally(() => {
        if (filling === job) filling = null;
        paint();
      });
      filling = job;
      return job;
    };

    const turn = () => {
      const gone = upcoming().filter(t => now.unfit(t, whys.get(t.id))).map(t => t.id);
      gone.forEach(id => whys.delete(id));
      if (gone.length) api.player.dequeue(gone);
    };

    const OPENERS = { mix: 3, favorite: 3 };
    const start = async ({ home = null } = {}) => {
      if (active && !home) { api.player.toggle(); return; }
      if (loading) return;
      if (!sources().length) { api.ui.toast("Выбери, откуда брать треки"); settingsOpen = true; paint(); return; }
      loading = true;
      const mine = now = session({ home });
      const stays = home && api.player.current()?.id === home.id;
      const going = () => mine === now;
      filling = null;
      let opened = null;
      let opening = null;
      const open = x => {
        if (opened || !going()) return;
        opened = x;
        whys.clear();
        whys.set(x.track.id, x.why);
        active = true;
        if (stays) {
          const { ids, index } = api.player.queue();
          api.player.dequeue(ids.slice(index + 1));
          if (api.audio.paused) api.player.play();
          return;
        }
        loading = false;
        opening = playOwn([x.track], 0);
        paint();
      };
      const other = x => nameOf(x.track).key !== nameOf(opened.track).key;
      const follow = x => {
        if (!opened) open(x);
        else if (going() && active && other(x)) join(x);
      };
      if (stays) open({ track: home, why: "home|" });
      paint();
      let job = null;
      try {
        const scene = around();
        const soon = prepare(lovedOnes(scene).slice(0, OPENERS[mood()] || 0).map(x => ({ ...x, track: own(x.track) })), findWhole, { going, ready: follow });
        job = filling = candidates(scene).then(async list => {
          if (!going()) return;
          const whole = await prepare(list, findWhole, { want: BATCH, going, ready: follow });
          await soon;
          if (!going()) return;
          list = whole.deaf ? list.slice(0, BATCH) : whole.list;
          if (!opened && list.length) open(list[0]);
          if (!opened) { api.ui.toast("Не нашлось треков. Добавь источник или проверь интернет"); return; }
          if (!active) return;
          settle(list.filter(other), "after");
        });
        await job;
        await opening;
      } finally {
        const mineStill = going() && filling === job;
        if (mineStill) filling = null;
        loading = false;
        active = whys.has(api.player.current()?.id);
        paint();
        if (mineStill && active) refill();
      }
    };

    const startFrom = track => track && start({ home: { ...track } });

    Crystal.services = Crystal.services || {};
    Crystal.services.wave = { start: () => start(), from: startFrom };
    api.onDispose(() => { delete Crystal.services.wave; });

    const SPARK = '<svg viewBox="0 0 24 24"><path d="M4 11h2v2H4zm3.5-4h2v10h-2zM11 4h2v16h-2zm3.5 4h2v8h-2zM18 11h2v2h-2z"/></svg>';
    const card = api.ui.element(`<section class="wave-hero" hidden>
      <div class="wave-glow"></div>
      <canvas class="wave-canvas"></canvas>
      <button class="wave-gear" data-wave-gear title="Настроить волну">${ICON.gear}</button>
      <div class="wave-core">
        <div class="wave-title"><h2>Моя волна</h2><p data-wave-sub></p><small class="wave-why" data-wave-why hidden></small></div>
        <div class="wave-keys">
          <button class="wave-key" data-wave-no title="Не предлагать этот трек">${ICON.ban}</button>
          <button class="wave-play" data-wave-play title="Включить мою волну"></button>
          <button class="wave-key" data-wave-yes title="Нравится"></button>
        </div>
        <div class="seg wave-moods" data-wave-moods></div>
      </div>
      <button class="chip wave-from" data-wave-from hidden></button>
      <div class="wave-settings" data-wave-settings></div>
      <div class="wave-list" data-wave-list></div>
    </section>`);
    const canvas = card.querySelector("canvas");
    const ctx = canvas.getContext("2d");
    const beating = card.querySelectorAll(".wave-glow, .wave-play");

    const says = t => {
      const [kind, ...name] = (whys.get(t.id) || "own|").split("|");
      if (kind === "near" && whoOf(t) === norm(lead(name.join("|")))) return `${WHY.artist} ${name.join("|")}`;
      if (kind === "artist" && !norm(t.artist).includes(norm(lead(name.join("|"))))) return `${WHY.near} ${name.join("|")}`;
      return kind === "home" ? "с этой песни началась волна" : WHY[kind] ? `${WHY[kind]} ${name.join("|")}` : kind === "genre" ? "твой жанр" : "из твоих любимых";
    };

    const paint = () => {
      kick();
      if (banBtn) banBtn.hidden = !active;
      const playing = active && !api.audio.paused;
      card.classList.toggle("live", playing);
      card.classList.toggle("loading", loading);
      card.querySelector("[data-wave-play]").innerHTML = playing ? ICON.pause : ICON.play;
      const cur = active && api.player.current();
      card.querySelector("[data-wave-sub]").textContent = loading ? "Подбираю музыку под тебя…" : cur ? `${cur.artist} · ${cur.title}` : "Музыка по твоему вкусу без конца";
      card.classList.toggle("on", !!cur);
      const heart = card.querySelector("[data-wave-yes]");
      const liked = !!cur && api.player.isLiked(cur);
      heart.classList.toggle("on", liked);
      heart.innerHTML = liked ? Crystal.icons.heart : Crystal.icons.heartLine;
      card.querySelector("[data-wave-moods]").innerHTML = MOODS.map(m => `<button class="${mood() === m.id ? "active" : ""}" data-wave-mood="${m.id}">${m.name}</button>`).join("");
      const from = card.querySelector("[data-wave-from]");
      const sample = api.player.current();
      from.hidden = loading || !(active && now.home) && (active || !sample);
      from.innerHTML = from.hidden ? "" : active ? `${SPARK}<span>Волна по песне</span><b translate="no">${esc(now.home.title)}</b><i>✕</i>` : `${SPARK}<span>Волна по песне</span><b translate="no">${esc(sample.title)}</b>`;
      const why = card.querySelector("[data-wave-why]");
      why.hidden = !cur || !whys.has(cur.id) || loading;
      why.textContent = why.hidden ? "" : says(cur);
      const set = card.querySelector("[data-wave-settings]");
      set.classList.toggle("open", settingsOpen);
      set.innerHTML = `<div><div class="wave-label">Язык песен</div>
        <div class="seg">${TONGUES.map(x => `<button class="${tongue() === x.id ? "active" : ""}" data-wave-tongue="${x.id}">${x.name}</button>`).join("")}</div>
        <div class="wave-label">Откуда брать треки</div>
        <div class="wave-src">${SOURCES.map(s => `<button class="chip ${sources().includes(s.id) ? "active" : ""}" data-wave-src="${s.id}" title="${esc(s.hint)}"><i></i>${s.name}</button>`).join("")}</div>
        ${sources().includes("lastfm") ? `<div class="key-field"><input class="field" data-wave-lastfm placeholder="Last.fm API key" value="${esc(api.storage.get("lastfmKey", ""))}"></div>` : ""}</div>`;
      const ups = active ? upcoming().slice(0, 4) : [];
      card.querySelector("[data-wave-list]").innerHTML = ups.length ? `<div class="wave-label">В волне</div>${ups.map(t => `<div class="wave-row" data-wave-go="${esc(t.id)}">
          <div class="cover" style="background:${t.cover.row}"></div>
          <div class="wave-meta"><b translate="no">${esc(t.title)}</b><span translate="no">${esc(t.artist)}</span><small class="wave-why">${esc(says(t))}</small></div>
          <button class="icon ${api.player.isLiked(t) ? "on" : ""}" data-wave-like="${esc(t.id)}" title="Нравится">${api.player.isLiked(t) ? Crystal.icons.heart : Crystal.icons.heartLine}</button>
          <button class="icon" data-wave-ban="${esc(t.id)}" title="Не предлагать">${ICON.ban}</button>
        </div>`).join("")}` : "";
    };

    let raf = 0;
    let lastFrame = 0;
    let energy = 0.25;
    let phase = 0;
    let color = "#ffffff";
    const readColor = () => { color = getComputedStyle(card).getPropertyValue("--wave").trim() || "#ffffff"; };
    api.on("accent", () => { readColor(); kick(); });
    const draw = now => {
      raf = 0;
      if (!card.isConnected) return;
      const idle = Crystal.pace.away() || !(active && !api.audio.paused) && !loading && Math.abs(energy - 0.25) < 0.01;
      if (!idle) raf = requestAnimationFrame(draw);
      if (!idle && !Crystal.pace.due(now)) return;
      const passed = Math.min(100, now - lastFrame);
      lastFrame = now;
      const target = active && !api.audio.paused ? 1 : loading ? 0.6 : 0.25;
      energy += (target - energy) * (1 - Math.exp(-passed / 650));
      const sound = active && !api.audio.paused ? Crystal.pulse.read(now) : null;
      const beat = sound?.bass || 0;
      phase += passed / 1000 * (sound ? .7 + sound.drive * .9 + beat * 1.1 : .6);
      Crystal.waves.paint(canvas, { time: phase, energy: energy * (sound ? .55 + beat * .95 + sound.high * .25 : 1), color, height: .2 });
      beating.forEach(el => el.style.setProperty("--beat", beat.toFixed(3)));
    };
    function kick() { if (card.isConnected) readColor(); if (!raf) raf = requestAnimationFrame(draw); }
    kick();
    api.on("seen", kick);
    const sized = new ResizeObserver(kick);
    sized.observe(canvas);
    api.onDispose(() => {
      cancelAnimationFrame(raf);
      sized.disconnect();
    });

    api.on("home", () => {
      card.hidden = false;
      api.ui.$("#homeTop").prepend(card);
      paint();
    });

    let listened = 0;
    let clock = null;
    let last = null;
    api.on("time", at => {
      if (!api.audio.paused && clock !== null && at > clock && at - clock < 2) listened += at - clock;
      clock = at;
    });
    api.on("ended", t => {
      if (!t || !whys.has(t.id)) return;
      now.good(t, whys.get(t.id));
      last = null;
    });
    api.on("trackchange", t => {
      if (!t) return;
      const { index } = api.player.queue();
      const inside = whys.has(t.id);
      if (inside && last && last.t !== t && listened < 15 && index > last.index) {
        now.skip(last.t, whys.get(last.t.id));
        turn();
      }
      listened = 0;
      clock = null;
      last = inside ? { t, index } : null;
      active = inside;
      if (inside) {
        picks.hear(t);
        refill();
      }
      paint();
    });
    api.on("list", () => {
      if (ours) return;
      whys.clear();
      now = session();
    });
    api.on("play", paint);
    api.on("pause", paint);
    api.on("matched", paint);
    api.on("like", ({ track, liked }) => {
      if (active && liked && whys.has(track.id)) now.good(track, whys.get(track.id), true);
      paint();
    });

    const onClick = e => {
      const el = e.target;
      if (!card.contains(el)) return;
      if (el.closest("[data-wave-play]")) { start(); return; }
      if (el.closest("[data-wave-gear]")) { settingsOpen = !settingsOpen; paint(); return; }
      if (el.closest("[data-wave-from]")) {
        const home = !active && api.player.current();
        active = false;
        start({ home: home ? { ...home } : null });
        return;
      }
      const cur = active && api.player.current();
      if (el.closest("[data-wave-yes]")) { if (cur) api.player.toggleLike(cur); return; }
      if (el.closest("[data-wave-no]")) { refuse(); return; }
      const m = el.closest("[data-wave-mood], [data-wave-tongue]");
      if (m) {
        if (m.dataset.waveMood) api.storage.set("mood", m.dataset.waveMood);
        else api.storage.set("tongue", m.dataset.waveTongue);
        if (active) {
          const ids = upcoming().map(t => t.id);
          ids.forEach(id => whys.delete(id));
          filling = null;
          api.player.dequeue(ids);
          refill();
        }
        paint();
        return;
      }
      const s = el.closest("[data-wave-src]");
      if (s) {
        const set = new Set(sources());
        set.has(s.dataset.waveSrc) ? set.delete(s.dataset.waveSrc) : set.add(s.dataset.waveSrc);
        api.storage.set("sources", [...set]);
        paint();
        return;
      }
      const like = el.closest("[data-wave-like]");
      if (like) { const t = api.lib.byId(like.dataset.waveLike); if (t) api.player.toggleLike(t); return; }
      const ban = el.closest("[data-wave-ban]");
      if (ban) {
        const t = api.lib.byId(ban.dataset.waveBan);
        if (!t) return;
        picks.ban(t);
        now.skip(t, whys.get(t.id));
        whys.delete(t.id);
        api.player.dequeue([t.id]);
        turn();
        api.ui.toast("Больше не предложу этот трек");
        refill().then(paint);
        paint();
        return;
      }
      const go = el.closest("[data-wave-go]");
      if (go) {
        const list = upcoming();
        const i = list.findIndex(t => t.id === go.dataset.waveGo);
        if (i >= 0) playOwn(list, i);
      }
    };
    const onInput = e => {
      if (e.target.matches("[data-wave-lastfm]")) api.storage.set("lastfmKey", e.target.value.trim());
    };
    document.addEventListener("click", onClick);
    document.addEventListener("change", onInput);
    api.onDispose(() => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("change", onInput);
      card.remove();
    });

    const refuse = () => {
      const t = api.player.current();
      if (!t || !active) return;
      picks.ban(t);
      now.skip(t, whys.get(t.id));
      last = null;
      turn();
      api.player.next();
    };
    banBtn = api.ui.addPlayerButton({
      title: "Не предлагать этот трек",
      icon: ICON.ban,
      onClick: refuse
    });
    api.ui.addCommand({ title: "Волна по этой песне", run: () => startFrom(api.player.current()) });
    api.ui.addCommand({ title: "Включить мою волну", run: () => { if (!active) start(); else api.player.play(); } });
  }
});
