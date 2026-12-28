Crystal.plugin({
  id: "youtube",
  name: "YouTube",
  icon: "▶️",
  description: "Полные треки почти любых артистов. Без ключа ищет на каналах артистов и лейблов, с бесплатным ключом от Google показывает весь YouTube списком. Играет через официальный плеер, который по правилам YouTube должен оставаться видимым. Если свернуть окошко, песня продолжится с той же секунды на SoundCloud, когда она там есть",
  inspired: "YouTube IFrame API",
  tags: ["Поиск"],
  defaultEnabled: true,
  start(api) {
    const { esc } = api.ui;
    const { links, directory, finder, lead } = Crystal.artists;
    let player = null;
    let active = null;
    let ready = null;
    let paused = true;
    let volume = api.audio.volume;
    let timer = 0;
    let pending = null;
    let wanted = false;
    let idle = false;
    let starting = false;

    const FOLD = '<svg viewBox="0 0 24 24"><path d="M10.4 12.2H4v-2h3L2.7 5.9l1.4-1.4 4.3 4.3v-3h2zm3.2-.4H20v2h-3l4.3 4.3-1.4 1.4-4.3-4.3v3h-2z"/></svg>';
    const GROW = '<svg viewBox="0 0 24 24"><path d="M20 4h-6.4v2h3l-4.3 4.3 1.4 1.4L18 7.4v3h2zM4 20h6.4v-2h-3l4.3-4.3-1.4-1.4L6 16.6v-3H4z"/></svg>';
    const VIDEO_ICON = '<svg viewBox="0 0 24 24"><path d="M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm0 2v12h16V6zm5.5 2.6 6 3.4-6 3.4z"/></svg>';
    const card = api.ui.element(`<div class="yt-card" hidden>
      <div class="yt-bar"><span>Видео с YouTube</span><button class="icon" data-video-fold></button></div>
      <div class="yt-box"><div id="ytMount"></div></div></div>`);
    const foldBtn = card.querySelector("[data-video-fold]");
    const videoBtn = api.ui.addPlayerButton({ icon: VIDEO_ICON, title: "", onClick: () => fold(!folded) });
    videoBtn.dataset.video = "";
    videoBtn.hidden = true;
    let folded = api.storage.get("folded", Crystal.phone.any());

    const SLIDE = { duration: 380, easing: "cubic-bezier(.32, .72, 0, 1)" };
    const still = () => api.state.eco || matchMedia("(prefers-reduced-motion: reduce)").matches;
    let flight = null;
    const fly = () => {
      const from = card.getBoundingClientRect();
      const to = videoBtn.getBoundingClientRect();
      const x = to.width ? to.left + to.width / 2 - from.left - from.width / 2 : 0;
      const y = to.width ? to.top + to.height / 2 - from.top - from.height / 2 : 40;
      return [{ transform: `translate(${x}px, ${y}px) scale(${to.width ? 0.1 : 0.9})`, opacity: 0 }, { transform: "none", opacity: 1 }];
    };
    const shift = on => {
      document.body.classList.toggle("video", on);
      api.ui.syncLyrics(true);
    };
    const show = () => {
      if (!card.hidden && !flight) return;
      flight?.cancel();
      flight = null;
      card.hidden = false;
      shift(true);
      if (!still()) card.animate(fly(), SLIDE);
    };
    const hide = () => {
      if (card.hidden || flight) return;
      const done = () => { flight = null; card.hidden = true; shift(false); };
      if (still()) { done(); return; }
      flight = card.animate(fly().reverse(), { ...SLIDE, fill: "forwards" });
      flight.onfinish = () => { flight.cancel(); done(); };
    };

    let settling = 0;
    const shape = () => {
      clearTimeout(settling);
      const quick = still() || card.hidden;
      if (!folded) {
        card.classList.remove("small");
        void card.offsetWidth;
      }
      card.classList.toggle("fold", folded);
      if (folded) settling = setTimeout(() => card.classList.add("small"), quick ? 0 : 400);
      foldBtn.innerHTML = folded ? GROW : FOLD;
      foldBtn.title = folded ? "Развернуть окошко" : "Свернуть окошко";
      videoBtn.title = folded ? "Показать видео с YouTube" : "Свернуть окошко YouTube";
      videoBtn.classList.toggle("on", !folded);
    };

    const twins = new Map();
    const twinOf = t => {
      if (!twins.has(t.id)) twins.set(t.id, Promise.resolve(Crystal.services.soundcloud?.twin?.(t)).catch(() => { twins.delete(t.id); return null; }));
      return twins.get(t.id);
    };
    const isMine = t => t?.engine === "youtube";
    const hint = why => { if (Date.now() - (hint.at || 0) > 60000 || !why) api.ui.toast(why || "Окошко свернуто: эта песня есть на SoundCloud, играю ее оттуда"); hint.at = Date.now(); };
    const slip = async t => {
      const via = await twinOf({ ...t, duration: active === t.ref ? engine.duration : 0 });
      if (!folded || api.player.current() !== t || api.state.via) return;
      if (!via) { hint("Окошко стало маленьким. Совсем спрятать его нельзя: YouTube играет только с видимым видео, а на SoundCloud этой песни нет"); return; }
      if (starting) { api.player.load(true); return; }
      if (api.audio.paused) { api.player.park(api.audio.currentTime); hide(); return; }
      if (await api.player.passTo(via)) hint();
    };
    const fold = on => {
      folded = on;
      api.storage.set("folded", on);
      shape();
      const t = api.player.current();
      if (!isMine(t)) return;
      if (on) slip(t);
      else if (api.state.via) api.audio.paused ? api.player.load(false, api.audio.currentTime) : api.player.passTo(null);
      else show();
    };
    foldBtn.addEventListener("click", () => fold(!folded));
    api.storage.watch("folded", on => { folded = on; shape(); });
    api.on("nowplaying", t => { videoBtn.hidden = !isMine(t); });
    api.on("trackchange", t => {
      if (!folded) return;
      const { ids, index } = api.player.queue();
      const ahead = api.lib.byId(ids[index + 1]);
      if (isMine(ahead)) twinOf(ahead);
      if (isMine(t) && !api.state.via) slip(t);
    });

    const decode = s => { const t = document.createElement("textarea"); t.innerHTML = s; return t.value; };

    const iso = d => {
      const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(d || "") || [];
      return (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
    };

    const split = (title, channel) => {
      const clean = title.replace(/\s*[([](official|music|lyric|audio|video|hd|4k|клип|премьера|mood|visual)[^)\]]*[)\]]/gi, "").trim();
      const m = clean.split(/\s+[-\u2013\u2014]\s+/);
      if (m.length > 1) return { artist: m[0].trim(), title: m.slice(1).join(" - ").trim() };
      return { artist: channel.replace(/\s*-\s*Topic$/i, "").replace(/VEVO$/i, "").trim(), title: clean };
    };

    const searchYouTube = async (q, limit = 15) => {
        const key = api.storage.get("key", "");
        if (!key) throw Object.assign(new Error("вставь бесплатный API ключ в настройках плагина YouTube"), { needsKey: true });
        const base = "https://www.googleapis.com/youtube/v3";
        const r = await fetch(`${base}/search?part=snippet&type=video&videoEmbeddable=true&videoCategoryId=10&maxResults=${limit}&q=${encodeURIComponent(q)}&key=${encodeURIComponent(key)}`);
        const j = await r.json();
        if (!r.ok) throw new Error(j.error?.message || `ошибка ${r.status}`);
        const items = j.items || [];
        const ids = items.map(i => i.id.videoId).join(",");
        const durations = {};
        if (ids) {
          const d = await fetch(`${base}/videos?part=contentDetails&id=${ids}&key=${encodeURIComponent(key)}`).then(x => x.json()).catch(() => ({}));
          (d.items || []).forEach(v => { durations[v.id] = iso(v.contentDetails?.duration); });
        }
        return items.map(i => {
          const sn = i.snippet;
          const names = split(decode(sn.title), decode(sn.channelTitle));
          return {
            id: "yt_" + i.id.videoId,
            title: names.title,
            artist: names.artist,
            album: "YouTube",
            art: sn.thumbnails?.high?.url || sn.thumbnails?.medium?.url || "",
            duration: durations[i.id.videoId] || 0,
            engine: "youtube",
            ref: i.id.videoId,
            link: "https://www.youtube.com/watch?v=" + i.id.videoId,
            source: "youtube"
          };
        }).filter(t => !t.duration || t.duration < 1200);
    };

    const ORIGIN = location.protocol.startsWith("http") ? { origin: location.origin } : {};
    const framed = location.protocol === "tauri:";
    const makePlayer = (place, options) => (framed ? new Crystal.YouTubeFrame(place, options) : new YT.Player(place, options));
    const hasKey = () => !!api.storage.get("key", "");
    let loading = null;
    const script = () => loading ||= new Promise((resolve, reject) => {
      if (framed || window.YT?.Player) { resolve(); return; }
      const fail = () => { loading = null; reject(new Error("YouTube недоступен")); };
      const timer = setTimeout(fail, 12000);
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { clearTimeout(timer); prev?.(); resolve(); };
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.onerror = fail;
      document.head.appendChild(s);
    });

    const DAY = 24 * 60 * 60 * 1000;
    const lists = api.storage.get("lists", {});
    const reading = new Map();
    let slots = 3;
    const waiting = [];
    const inSlot = async job => {
      if (slots) slots--;
      else await new Promise(go => waiting.push(go));
      try { return await job(); } finally { waiting.length ? waiting.pop()() : slots++; }
    };

    const readList = async list => {
      await script();
      return new Promise(resolve => {
        const box = document.createElement("div");
        box.style.cssText = "position:fixed;left:0;top:0;width:200px;height:200px;opacity:0;pointer-events:none;z-index:-1";
        box.appendChild(document.createElement("div"));
        document.body.appendChild(box);
        let reader = null;
        let poll = 0;
        const done = ids => {
          clearInterval(poll);
          clearTimeout(limit);
          try { reader?.destroy(); } catch {}
          box.remove();
          resolve(ids);
        };
        const limit = setTimeout(() => done([]), 9000);
        reader = makePlayer(box.firstChild, {
          width: "200",
          height: "200",
          playerVars: { listType: "playlist", list, ...ORIGIN },
          events: {
            onReady: () => { poll = setInterval(() => { const ids = reader.getPlaylist?.(); if (ids?.length) done(ids); }, 150); },
            onError: () => setTimeout(() => done(reader.getPlaylist?.() || []), 600)
          }
        });
      });
    };

    const EMPTY_REST = 10 * 60 * 1000;
    const empty = new Map();
    const listOf = (list, age = 7 * DAY) => {
      const known = lists[list];
      if (known && Date.now() - known.at < age) return Promise.resolve(known.ids);
      if (Date.now() - (empty.get(list) ?? -Infinity) < EMPTY_REST) return Promise.resolve(known?.ids || []);
      if (!reading.has(list)) reading.set(list, inSlot(() => readList(list)).then(ids => {
        if (!ids.length) {
          if (navigator.onLine !== false) empty.set(list, Date.now());
          return known?.ids || [];
        }
        empty.delete(list);
        lists[list] = { at: Date.now(), ids: ids.slice(0, 150) };
        Object.keys(lists).sort((a, b) => lists[b].at - lists[a].at).slice(60).forEach(k => delete lists[k]);
        api.storage.set("lists", lists);
        return lists[list].ids;
      }).finally(() => reading.delete(list)));
      return reading.get(list);
    };

    const names = new Map(api.storage.get("names", []));
    let saving = 0;
    const saveNames = () => {
      clearTimeout(saving);
      saving = setTimeout(() => api.storage.set("names", [...names].slice(-5000)), 1500);
    };
    const nameOf = async id => {
      if (names.has(id)) return names.get(id);
      const r = await api.lib.netFetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
      if (!r.ok && ![400, 401, 403, 404].includes(r.status)) throw new Error(`YouTube: ${r.status}`);
      const j = r.ok ? await r.json() : null;
      names.set(id, j ? [j.title, j.author_name, (j.author_url || "").replace(/^https?:\/\/www\.youtube\.com/, "")] : 0);
      saveNames();
      return names.get(id);
    };

    const videoTrack = (id, name, plays = 0) => ({
      id: "yt_" + id,
      ...split(name[0], name[1]),
      album: "YouTube",
      art: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      duration: 0,
      engine: "youtube",
      ref: id,
      link: "https://www.youtube.com/watch?v=" + id,
      source: "youtube",
      provider: "youtube",
      plays
    });

    const named = async (ids, { max = 120, onPart = () => {}, until = () => false } = {}) => {
      const pickIds = ids.slice(0, max);
      const out = new Array(pickIds.length);
      let at = 0;
      let stop = false;
      let told = 0;
      const ready = () => out.filter(Boolean);
      await Promise.all(Array.from({ length: 18 }, async () => {
        while (at < pickIds.length && !stop) {
          const i = at++;
          const name = await nameOf(pickIds[i]).catch(() => null);
          if (!name) continue;
          out[i] = videoTrack(pickIds[i], name, ids.length - i);
          if (until(out[i])) stop = true;
          if (Date.now() - told > 250) { told = Date.now(); onPart(ready()); }
        }
      }));
      return ready();
    };

    const channelVideos = async (channel, opts) => {
      if (!channel) return [];
      const popular = await listOf("UULP" + channel);
      return named(popular.length ? popular : await listOf("UU" + channel), opts);
    };

    const directoryMap = directory("data/youtube.txt", id => id);
    const channels = api.storage.get("channels", {});
    const knownChannels = async artist => {
      const key = Crystal.artists.norm(artist);
      return (await directoryMap()).get(key) || (channels[key] && Date.now() - channels[key].at < 30 * DAY ? channels[key].ids : null);
    };
    const channelAt = async page => {
      const direct = page.match(/\/channel\/UC([\w-]{22})/)?.[1];
      if (direct) return direct;
      const r = await api.lib.netFetch(page.replace("//youtube", "//www.youtube").replace("//music.", "//www."));
      return r.ok ? (await r.text()).match(/"(?:externalId|browseId)":"UC([\w-]{22})"/)?.[1] : null;
    };
    const pages = api.storage.get("pages", {});
    const pageId = async page => {
      pages[page] ||= await channelAt("https://www.youtube.com" + page);
      api.storage.set("pages", pages);
      return pages[page];
    };
    const saveChannels = (artist, ids) => {
      channels[Crystal.artists.norm(artist)] = { at: Date.now(), ids };
      api.storage.set("channels", channels);
      return ids;
    };

    const mix = (ref, max = 30, onPart) => listOf("RD" + ref, 3 * DAY).then(ids => named(ids, { max, onPart }));
    const sings = (t, artist) => ` ${Crystal.artists.norm(t.artist)} `.includes(` ${Crystal.artists.norm(artist)} `);
    const spotted = new Map();
    const lookAround = async (artist, { found, watch }) => {
      const take = list => {
        const before = found.size;
        list.filter(t => sings(t, artist)).forEach(t => found.set(t.ref, t));
        if (found.size > before) watch.forEach(fn => fn([...found.values()]));
      };
      const mixes = (ids, max) => Promise.all(ids.map(id => mix(id, max, take).then(take)));
      const own = (await knownChannels(artist))?.[0];
      const near = await Crystal.services.similar?.artists(artist).catch(() => []) || [];
      const start = [...new Set((await Promise.all(near.map(async name => (await knownChannels(name))?.[0]))).filter(Boolean))].filter(id => id !== own).slice(0, own ? 1 : 3);
      const tops = async () => (await Promise.all(start.map(id => listOf("UULP" + id)))).map(ids => ids[0]).filter(Boolean);
      await (own ? mixes((await listOf("UULP" + own)).slice(0, 3), 50) : mixes(await tops(), 26));
      const hosts = new Map();
      [...found.keys()].forEach(ref => { const page = names.get(ref)?.[2]; if (page) hosts.set(page, (hosts.get(page) || 0) + 1); });
      const labels = [...hosts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]);
      const read = async page => {
        const id = await pageId(page).catch(() => null);
        if (id && id !== own) take(await channelVideos(id, { max: 150, onPart: take }));
      };
      await Promise.all([own ? null : mixes([...found.keys()].slice(0, 2), 50), ...labels.map(read)]);
      const page = [...found.keys()].map(ref => names.get(ref)).find(n => n?.[2] && Crystal.artists.norm(n[1].replace(/\s*(-\s*topic|vevo|official)\s*$/i, "")) === Crystal.artists.norm(artist));
      const id = !own && page && await pageId(page[2]).catch(() => null);
      if (id) saveChannels(artist, [id]);
    };
    const songsAround = (artist, { onPart, until } = {}) => {
      const key = Crystal.artists.norm(artist);
      let entry = spotted.get(key);
      if (!entry) {
        entry = { found: new Map(), watch: new Set() };
        entry.job = lookAround(artist, entry).catch(e => console.warn("youtube", e.message)).then(() => [...entry.found.values()]);
        spotted.set(key, entry);
      }
      if (!onPart && !until) return entry.job;
      return new Promise(done => {
        const look = list => {
          onPart?.(list);
          if (until && list.some(until)) finish(list);
        };
        const finish = list => { entry.watch.delete(look); done(list); };
        entry.watch.add(look);
        look([...entry.found.values()]);
        entry.job.then(finish);
      });
    };

    const channelsOf = async artist => {
      const known = await knownChannels(artist);
      if (known) return known;
      const urls = (await links(artist)).filter(u => u.includes("youtube.com/"));
      const ids = (await Promise.all(urls.slice(0, 3).map(url => channelAt(url).catch(() => null)))).filter(Boolean);
      return saveChannels(artist, [...new Set(ids)].slice(0, 2));
    };
    const cataloged = async artist => {
      const around = "@" + artist;
      const ids = await knownChannels(artist);
      if (ids?.length) return [ids[0], around];
      const linked = channelsOf(artist).catch(() => []);
      const songs = await Promise.race([songsAround(artist, { until: () => true }), linked.then(found => found.length ? [] : songsAround(artist, { until: () => true }))]);
      if (songs.length) return [around];
      return [...await linked, around];
    };
    const catalog = (id, opts = {}) => id.startsWith("@") ? songsAround(id.slice(1), opts) : channelVideos(id, opts);

    const byChannels = finder({
      id: "youtube",
      directory: directoryMap,
      known: async artist => (await knownChannels(artist))?.length ? cataloged(artist) : null,
      resolve: cataloged,
      catalog: (id, onPart) => catalog(id, { onPart })
    });

    const around = Crystal.artists.wider({ known: async artist => (await directoryMap()).get(Crystal.artists.norm(artist)) || null, catalog: id => channelVideos(id) });

    const VIDEO = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/)|youtu\.be\/)([\w-]{11})/;
    const oneVideo = async id => {
      const name = await nameOf(id);
      if (!name) throw new Error("автор закрыл это видео для других плееров");
      return videoTrack(id, name);
    };
    const find = async (q, onPart) => {
      const id = q.match(VIDEO)?.[1];
      return id ? [await oneVideo(id)] : byChannels(q, onPart);
    };

    const more = async track => {
      return (await mix(track.ref)).filter(t => t.ref !== track.ref);
    };


    api.addSearchProvider({
      id: "youtube",
      name: "YouTube",
      short: "YouTube",
      color: "#ff3b30",
      icon: '<svg viewBox="0 0 24 24"><path d="M21.6 7.2a2.6 2.6 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4a2.6 2.6 0 0 0-1.8 1.8A27 27 0 0 0 2 12a27 27 0 0 0 .4 4.8 2.6 2.6 0 0 0 1.8 1.8c1.6.4 7.8.4 7.8.4s6.2 0 7.8-.4a2.6 2.6 0 0 0 1.8-1.8A27 27 0 0 0 22 12a27 27 0 0 0-.4-4.8zM10 15V9l5.2 3z"/></svg>',
      priority: 1,
      trust: 2,
      get pause() { return hasKey() ? 900 : 300; },
      pure: true,
      outside: q => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
      empty: "Не нашел такого на YouTube. Если есть ссылка на видео, вставь ее в поиск. С бесплатным ключом Google в настройках плагина поиск идет по всему YouTube",
      more,
      suggest: async q => hasKey() ? searchYouTube(q) : (await channelVideos((await directoryMap()).get(Crystal.artists.norm(q))?.[0], { max: 24 })).slice(0, 12),
      search: async (q, onPart) => {
        if (!hasKey() || VIDEO.test(q)) return find(q, onPart);
        try { return await searchYouTube(q); } catch (e) {
          console.warn("youtube", e.message);
          return find(q, onPart);
        }
      },
      heavy: true,
      pages: () => 3,
      page: (q, n) => VIDEO.test(q) ? null : around(q, n)
    });

    api.addUpgrader({
      id: "youtube",
      order: 6,
      costly: true,
      ready: hasKey,
      async find(t) {
        const list = await searchYouTube(`${t.artist} ${t.title}`, 5);
        const hit = list.find(x => x.duration > 60) || list[0];
        if (!hit) return null;
        return { engine: "youtube", ref: hit.ref, link: hit.link, duration: hit.duration, src: null, provider: "youtube" };
      }
    });

    api.addUpgrader({
      id: "youtube-channel",
      order: 5,
      async find(t) {
        if (!t.artist || !t.title || t.source === "youtube") return null;
        const want = api.lib.songNames(t.title, t.artist);
        const fits = x => !t.badRefs?.includes(x.ref) && api.lib.sameTake(x.title, t.title) && api.lib.songNames(x.title, t.artist).some(n => want.includes(n));
        const list = [...new Set([lead(t.artist), ...t.artist.split(/,\s|\s&\s/)])].slice(0, 3);
        const take = hit => hit && { engine: "youtube", ref: hit.ref, link: hit.link, duration: t.full || t.duration, src: null, provider: "youtube" };
        for (const artist of list) {
          for (const id of await cataloged(artist)) {
            const hit = (await catalog(id, { until: fits })).find(fits);
            if (hit) return take(hit);
          }
        }
        return null;
      }
    });

    const wikidata = async (artist, title) => {
      const text = s => JSON.stringify(s);
      const query = `SELECT ?s ?v (GROUP_CONCAT(DISTINCT ?name; separator="\\n") AS ?names) WHERE {
        SERVICE wikibase:mwapi { bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "Search"; mwapi:srsearch ${text(`${title.replace(/["\\:]/g, " ")} haswbstatement:P1651`)}; mwapi:srlimit "20". ?s wikibase:apiOutputItem mwapi:title. }
        ?s wdt:P1651 ?v; wdt:P175 ?p; wdt:P31 ?kind. ?p rdfs:label|skos:altLabel ?who. FILTER(LCASE(STR(?who)) = ${text(artist.toLowerCase())}) FILTER(?kind != wd:Q482994)
        ?s rdfs:label|skos:altLabel ?name } GROUP BY ?s ?v LIMIT 20`;
      const r = await api.lib.netFetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`);
      if (!r.ok) throw new Error(`Wikidata: ${r.status}`);
      return (await r.json()).results.bindings.map(x => ({ video: x.v.value, names: x.names.value.split("\n") }));
    };

    api.addUpgrader({
      id: "youtube-clip",
      order: 4.5,
      async find(t) {
        if (!t.artist || !t.title || t.source === "youtube") return null;
        const artist = t.artist.split(/,\s|\s&\s|\sfeat/i)[0];
        const want = api.lib.songNames(t.title, t.artist);
        const hits = (await wikidata(artist, want[0] || t.title)).filter(x => !t.badRefs?.includes(x.video) && x.names.some(n => api.lib.sameTake(n, t.title) && api.lib.songNames(n, t.artist).some(y => want.includes(y))));
        const alive = await Promise.all(hits.slice(0, 4).map(x => api.lib.netFetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${x.video}`)}`).then(r => r.ok, () => false)));
        const hit = hits.find((x, i) => alive[i]);
        return hit ? { engine: "youtube", ref: hit.video, link: `https://www.youtube.com/watch?v=${hit.video}`, duration: t.full || t.duration, src: null, provider: "youtube" } : null;
      }
    });

    const loadApi = () => {
      if (ready) return ready;
      ready = script().then(() => new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("YouTube не отвечает")), 12000);
        idle = !active;
        player = makePlayer("ytMount", {
          width: "316",
          height: "200",
          videoId: active || "",
          playerVars: { playsinline: 1, rel: 0, modestbranding: 1, ...ORIGIN },
          events: {
            onReady: () => { clearTimeout(timer); player.setVolume(whole(volume)); resolve(); },
            onStateChange: onState,
            onError: onError
          }
        });
      }));
      ready.catch(() => { ready = null; });
      return ready;
    };

    const whole = v => (v ? Math.max(1, Math.round(v * 100)) : 0);
    const tick = () => emit("timeupdate");
    const onState = e => {
      if (e.data === 5 && wanted) {
        wanted = false;
        player.playVideo();
      } else if (e.data === 1) {
        wanted = starting = paused = false;
        clearInterval(timer);
        timer = setInterval(tick, 250);
        emit("loadedmetadata");
        emit("play");
        pending?.();
        pending = null;
      } else if (e.data === 2) {
        paused = true;
        clearInterval(timer);
        emit("pause");
      } else if (e.data === 0) {
        paused = true;
        clearInterval(timer);
        emit("ended");
      }
    };

    const onError = e => {
      const msg = { 2: "неверная ссылка", 5: "ошибка плеера", 100: "видео удалено", 101: "автор запретил встраивание", 150: "автор запретил встраивание", 153: "нужен запуск как приложение" }[e.data] || "ошибка " + e.data;
      paused = true;
      clearInterval(timer);
      if (!active) return;
      active = null;
      console.warn("youtube", msg);
      emit("error");
    };

    const engine = {
      get currentTime() { return player?.getCurrentTime?.() || 0; },
      set currentTime(v) { player?.seekTo?.(v, true); },
      get duration() { return player?.getDuration?.() || 0; },
      get paused() { return paused; },
      get volume() { return volume; },
      set volume(v) { volume = v; player?.setVolume?.(whole(v)); },
      instead: t => (folded ? Promise.race([twinOf(t), new Promise(done => setTimeout(done, 1800))]) : null),
      refuse: t => twins.set(t.id, Promise.resolve(null)),
      async load(t) {
        videoBtn.hidden = false;
        show();
        active = t.ref;
        wanted = starting = false;
        await loadApi();
        paused = true;
        if (active) player.cueVideoById(active);
      },
      play() {
        if (!player) return Promise.resolve();
        wanted = starting = true;
        if (idle && active) player.loadVideoById(active);
        else player.playVideo();
        idle = false;
        return new Promise(r => { pending = r; setTimeout(r, 3000); });
      },
      pause() {
        wanted = starting = false;
        player?.pauseVideo?.();
      },
      stop() {
        clearInterval(timer);
        wanted = starting = false;
        paused = true;
        active = null;
        player?.stopVideo?.();
        hide();
      },
      rest() {
        player?.destroy();
        player = ready = null;
        card.querySelector(".yt-box").innerHTML = '<div id="ytMount"></div>';
      }
    };

    if (Crystal.phone.safari) {
      const prepare = () => loadApi().catch(e => console.warn("youtube", e.message));
      delete engine.rest;
      document.addEventListener("click", prepare, { capture: true, once: true });
      api.onDispose(() => document.removeEventListener("click", prepare, true));
    }

    const emit = api.addEngine("youtube", engine);
    shape();
    api.onDispose(() => { clearInterval(timer); clearTimeout(settling); player?.destroy?.(); document.body.classList.remove("video"); });

    this.settings = el => {
      const key = api.storage.get("key", "");
      el.innerHTML = `<div class="key-field"><input class="field" type="password" placeholder="YouTube Data API ключ" value="${esc(key)}"><button class="btn ghost">Сохранить</button></div>
        <div class="hint">Как получить ключ за 2 минуты: зайди в <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">Google Cloud Console</a>, включи YouTube Data API v3, затем Credentials, Create credentials, API key. Бесплатно хватает примерно на 100 поисков в день. Ключ хранится только на твоем устройстве.</div>`;
      el.querySelector("button").onclick = () => {
        api.storage.set("key", el.querySelector("input").value.trim());
        api.ui.toast("Ключ сохранен");
        Crystal.ui.searchAgain();
      };
    };
  }
});
