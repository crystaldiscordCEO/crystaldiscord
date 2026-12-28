Crystal.plugin({
  id: "soundcloud",
  name: "SoundCloud",
  icon: "☁️",
  description: "Полные треки через официальный плеер SoundCloud. Ищет по всем открытым загрузкам: официальные релизы, ремиксы, каверы и песни обычных юзеров. Ключи и вход не нужны",
  inspired: "SoundCloud API и Widget API",
  tags: ["Поиск"],
  defaultEnabled: true,
  start(api) {
    ["clientId", "clientSecret", "token"].forEach(k => localStorage.removeItem("cf.plugin.soundcloud." + k));
    let widget = null;
    let iframe = null;
    let paused = true;
    let cur = 0;
    let dur = 0;
    let volume = api.audio.volume;
    let apiReady = null;

    const holder = api.ui.element('<div class="sc-holder" aria-hidden="true"></div>');
    api.ui.css(".sc-holder { position: fixed; left: 0; top: 0; width: 300px; height: 166px; opacity: 0; pointer-events: none; z-index: -1; }");

    const SERVER_WAIT = 60;
    const OLD_SERVER_WAIT = 86400;
    const SECOND_TRY = 1500;
    const MISSES = { search: 2, play: 1 };
    const rests = { search: 0, play: 0 };
    const misses = { search: 0, play: 0 };
    const resting = what => !window.CRYSTALFY_CONFIG?.supabaseUrl || Date.now() < rests[what];
    const callServer = async (what, body, tries = 2) => {
      if (resting(what)) return null;
      const { supabaseUrl, supabaseKey } = window.CRYSTALFY_CONFIG;
      let wait = SERVER_WAIT;
      let refused = false;
      try {
        const r = await api.lib.netFetch(`${supabaseUrl}/functions/v1/soundcloud`, { method: "POST", headers: { apikey: supabaseKey, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(9000) });
        const answer = await r.json();
        if (r.ok) { misses[what] = 0; return answer; }
        wait = answer.wait || (what === "play" && r.status === 400 ? OLD_SERVER_WAIT : SERVER_WAIT);
        refused = Boolean(answer.wait) || r.status < 500;
      } catch (e) {
        console.warn("[soundcloud]", e.message);
        if (navigator.onLine === false && tries < 2) return null;
      }
      if (!refused && tries > 1) {
        await new Promise(done => setTimeout(done, SECOND_TRY));
        return callServer(what, body, tries - 1);
      }
      if (!refused && ++misses[what] < MISSES[what]) return null;
      misses[what] = 0;
      rests[what] = Date.now() + wait * 1000;
      return null;
    };
    const askServer = async body => {
      const answer = await callServer("search", body);
      return answer && { list: (Array.isArray(answer.tracks) ? answer.tracks : []).filter(x => x?.title && x?.id).map(mapSound), next: answer.next };
    };

    const mapTrack = x => ({
      id: "sc_" + x.id,
      title: x.title,
      artist: x.user?.username || "SoundCloud",
      album: x.genre || "SoundCloud",
      genre: x.genre || "",
      tags: x.tag_list || "",
      plays: x.playback_count || 0,
      rank: Math.round(Math.log10((x.playback_count || 0) + 1) / 7.5 * 1e6),
      art: (x.artwork_url || x.user?.avatar_url || "").replace("-large", "-t500x500"),
      duration: (x.duration || 0) / 1000,
      engine: "soundcloud",
      ref: String(x.id),
      link: x.permalink_url || "",
      source: "soundcloud",
      provider: "soundcloud"
    });

    const mapSound = x => {
      const t = mapTrack(x);
      if (x.full_duration) t.duration = x.full_duration / 1000;
      if (x.policy === "SNIP") t.preview = true;
      if (x.policy === "BLOCK") Object.assign(t, { engine: undefined, ref: undefined, needsMatch: true });
      return t;
    };

    const collect = async (url, { total = 0, quiet: calm = 5000, max = 240000, onProgress = () => {}, until = () => false } = {}) => {
      await loadScript();
      const frame = document.createElement("iframe");
      frame.style.cssText = "position:fixed;left:0;top:0;width:300px;height:150px;opacity:0;pointer-events:none;z-index:-1";
      frame.src = `https://w.soundcloud.com/player/?auto_play=false&url=${encodeURIComponent(url)}`;
      document.body.appendChild(frame);
      try {
        const w = SC.Widget(frame);
        const wait = ms => new Promise(r => setTimeout(r, ms));
        const ready = await Promise.race([new Promise(r => w.bind(SC.Widget.Events.READY, () => r(true))), wait(9000)]);
        if (!ready) throw new Error("SoundCloud не отвечает, попробуй еще раз");
        const read = () => Promise.race([new Promise(r => w.getSounds(r)), wait(5000).then(() => [])]);
        let best = [];
        const started = Date.now();
        let quiet = started;
        while (Date.now() - quiet < calm && Date.now() - started < max && best.length < 5000) {
          const list = (await read()).filter(x => x?.title);
          if (list.length > best.length) {
            best = list;
            quiet = Date.now();
            onProgress(best.length, best.map(mapSound));
          }
          if (total && best.length >= total || until(best)) break;
          await wait(250);
        }
        const list = best.map(mapSound);
        keepSeen(list);
        return list;
      } finally {
        frame.remove();
      }
    };

    Crystal.services = Crystal.services || {};
    Crystal.services.soundcloud = {
      collect
    };
    api.onDispose(() => { delete Crystal.services.soundcloud; });

    const { norm, latin, lead, links, directory, finder, wider } = Crystal.artists;
    const MONTH = 30 * 24 * 60 * 60 * 1000;
    const profiles = api.storage.get("profiles", {});
    const catalogs = new Map();

    const artistsMap = directory("data/artists.txt", slug => "https://soundcloud.com/" + slug);

    const knownProfiles = async artist => {
      const key = norm(artist);
      const known = profiles[key];
      if (known?.picked) return known.urls;
      const near = (await artistsMap()).get(key);
      if (near) return near;
      return known && Date.now() - known.at < MONTH ? known.urls : null;
    };

    const guessProfiles = async artist => {
      const name = latin(artist);
      const joined = name.replace(/ /g, "");
      const dashed = name.replace(/ /g, "-");
      const slugs = [...new Set([joined, dashed, joined + "music", dashed + "-music", joined + "official", dashed + "-official"])].filter(x => /^[a-z0-9-]{3,40}$/.test(x));
      const hits = await Promise.all(slugs.map(async slug => {
        const url = `https://soundcloud.com/${slug}`;
        const r = await api.lib.netFetch(`https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`).catch(() => null);
        const j = r?.ok ? await r.json().catch(() => null) : null;
        return j && latin(j.title) === name ? url : null;
      }));
      return hits.filter(Boolean).slice(0, 3);
    };

    const profilesOf = async artist => {
      const known = await knownProfiles(artist);
      if (known) return known;
      const key = norm(artist);
      const guessed = await guessProfiles(artist);
      if (guessed.length) {
        profiles[key] = { at: Date.now(), urls: guessed };
        api.storage.set("profiles", profiles);
        return guessed;
      }
      const urls = (await links(artist)).map(u => u.replace("//www.", "//")).filter(u => /^https:\/\/soundcloud\.com\/[^/]+$/.test(u)).slice(0, 2);
      profiles[key] = { at: Date.now(), urls };
      api.storage.set("profiles", profiles);
      return urls;
    };

    const catalogOf = (url, onPart) => {
      let entry = catalogs.get(url);
      if (!entry) {
        if (catalogs.size > 40) catalogs.delete(catalogs.keys().next().value);
        entry = { watch: new Set() };
        entry.job = collect(url, { quiet: 2500, max: 24000, onProgress: (n, list) => entry.watch.forEach(fn => fn(list)) }).finally(() => entry.watch.clear());
        entry.job.then(list => { if (!list.length) catalogs.delete(url); }, () => catalogs.delete(url));
        catalogs.set(url, entry);
      }
      if (onPart) entry.watch.add(onPart);
      return entry.job;
    };

    const CLOSE = 3;
    const sameSong = (list, title, artist, seconds, gap = 12) => {
      const want = api.lib.songNames(title, artist);
      const who = norm(lead(artist));
      const same = list.filter(x => x.engine && !x.preview && (!seconds || Math.abs(x.duration - seconds) < gap) && api.lib.sameTake(x.title, title) && api.lib.songNames(x.title, artist).some(n => want.includes(n)));
      const guests = text => norm(text.match(/\b(?:feat|ft)\.?\s+([^)\]]+)/i)?.[1] || "");
      const known = ` ${norm(`${title} ${artist}`)} `;
      const stranger = x => { const [first] = guests(x.title).split(" "); return !!first && !known.includes(` ${first} `); };
      const rate = x => (norm(x.artist) === who ? 0 : 100) + (seconds ? Math.floor(Math.abs(x.duration - seconds) / CLOSE) : 0) + (stranger(x) ? 4 : 0);
      return same.reduce((best, x) => (best && rate(best) <= rate(x) ? best : x), null);
    };

    const slugOf = title => latin(title.replace(/\s*[([].*$/, "")).replace(/ /g, "-");
    const guessTrack = async (track, page) => {
      const link = `${page}/${slugOf(track.title)}`;
      const r = await api.lib.netFetch(`https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(link)}`);
      const j = r.ok ? await r.json() : null;
      const ref = j?.html?.match(/tracks(?:%2F|\/)(\d+)/)?.[1];
      if (!ref) return null;
      return { id: "sc_" + ref, title: track.title, artist: track.artist, album: "SoundCloud", art: j.thumbnail_url || track.art, duration: track.full || track.duration, engine: "soundcloud", ref, link, source: "soundcloud", provider: "soundcloud", plays: 0 };
    };

    const SEEN_LIMIT = 30000;
    const seen = new Map(api.storage.get("picks", []).map(t => [t.id, t]));
    const shelf = () => new Promise((resolve, reject) => {
      const r = indexedDB.open("crystalfy-soundcloud", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("seen");
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const shelfDo = async (mode, run) => {
      const db = await shelf();
      try {
        return await new Promise((resolve, reject) => {
          const job = run(db.transaction("seen", mode).objectStore("seen"));
          job.onsuccess = () => resolve(job.result);
          job.onerror = () => reject(job.error);
        });
      } finally { db.close(); }
    };
    const seenReady = shelfDo("readonly", box => box.get("tracks")).then(list => (list || []).forEach(t => { if (!seen.has(t.id)) seen.set(t.id, t); }), () => {});
    let keeping = 0;
    const keepSeen = list => {
      const before = seen.size;
      list.forEach(t => { if (t.engine === "soundcloud" && t.ref && !t.preview && !seen.has(t.id)) seen.set(t.id, t); });
      if (seen.size === before) return;
      clearTimeout(keeping);
      keeping = setTimeout(async () => {
        await seenReady;
        for (const id of seen.keys()) { if (seen.size <= SEEN_LIMIT) break; seen.delete(id); }
        shelfDo("readwrite", box => box.put([...seen.values()], "tracks")).catch(e => console.warn("soundcloud", e.message));
      }, 4000);
    };
    const nicks = new Map();
    const nickPages = name => {
      if (!nicks.has(name)) nicks.set(name, (async () => {
        const plainName = latin(name);
        const slugs = [...new Set([plainName.replace(/ /g, ""), plainName.replace(/ /g, "-"), plainName.replace(/ /g, "_")])].filter(x => /^[a-z0-9_-]{3,25}$/.test(x));
        const pages = await Promise.all(slugs.map(async slug => {
          const url = `https://soundcloud.com/${slug}`;
          const r = await api.lib.netFetch(`https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`).catch(() => null);
          return r?.ok ? url : null;
        }));
        return pages.filter(Boolean);
      })());
      return nicks.get(name);
    };
    const LINK = /^https?:\/\/(?:www\.|m\.)?soundcloud\.com\/([\w-]+)(?:\/([\w-]+))?/i;
    const find = finder({
      id: "soundcloud",
      directory: artistsMap,
      picked: name => profiles[name]?.picked ? profiles[name].urls : null,
      saved: () => [...seen.values()],
      nick: nickPages,
      known: knownProfiles,
      resolve: profilesOf,
      catalog: catalogOf,
      guess: guessTrack
    });
    const around = wider({ known: async artist => (await artistsMap()).get(norm(artist)) || null, catalog: catalogOf });
    const searchArtists = async (q, onPart = () => {}) => {
      const link = q.trim().match(LINK);
      if (!link) { await seenReady; return find(q, onPart); }
      const url = `https://soundcloud.com/${link[1]}${link[2] ? "/" + q.trim().split(/[?#]/)[0].split("/").slice(4).join("/") : ""}`;
      const found = await collect(url, { quiet: 2500, max: 14000, onProgress: (n, list) => onPart(list) });
      if (link[2] && found.length) catalogOf(`https://soundcloud.com/${link[1]}`).catch(() => {});
      return found;
    };

    const more = async track => {
      const page = track.link?.match(/^https:\/\/soundcloud\.com\/[\w-]+/)?.[0];
      const near = await Crystal.services.similar?.artists(track.artist).catch(() => []) || [];
      const pages = (await Promise.all(near.map(knownProfiles))).filter(u => u?.length).slice(0, 4).map(u => u[0]);
      const lists = await Promise.all([page, ...pages].filter(Boolean).map(url => catalogOf(url).catch(() => [])));
      const [own, ...others] = lists.map(list => list.filter(t => t.engine && !t.preview).sort((a, b) => b.plays - a.plays).slice(0, 14).sort(() => Math.random() - .5));
      const rest = others.flatMap(list => list.slice(0, 4)).sort(() => Math.random() - .5);
      const out = [];
      while (out.length < 24 && (own?.length || rest.length)) out.push(...(own || []).splice(0, 1), ...rest.splice(0, 1));
      return out;
    };

    const suggest = async q => {
      const urls = (await artistsMap()).get(norm(q));
      return urls ? (await catalogOf(urls[0])).filter(t => t.engine && !t.preview).slice(0, 12) : [];
    };

    const nextPages = new Map();
    const keepNext = (q, next) => {
      if (nextPages.size > 50) nextPages.delete(nextPages.keys().next().value);
      nextPages.set(q, next);
    };
    const bare = title => norm(title.replace(/[([][^)\]]*[)\]]/g, " "));
    const exactFirst = (q, list) => {
      const whole = norm(q);
      if (list.slice(0, 5).some(t => norm(t.artist) === whole)) return list;
      const from = whole.includes(" ") ? 0 : 3;
      const exact = new Set(list.slice(from).filter(t => [bare(t.title), bare(t.title.split(/\s+[-–—]\s+/).at(-1)), `${norm(t.artist)} ${bare(t.title)}`].includes(whole)));
      const rest = list.filter(t => !exact.has(t));
      return [...rest.slice(0, from), ...exact, ...rest.slice(from)];
    };
    const search = async (q, onPart = () => {}) => {
      const found = LINK.test(q.trim()) ? null : await askServer({ q: q.trim().slice(0, 200) });
      if (!found?.list.length) return searchArtists(q, onPart);
      keepNext(q, found.next);
      const list = exactFirst(q, found.list);
      const words = [...new Set(norm(q).split(" "))];
      const share = t => { const text = ` ${norm(t.artist)} ${norm(t.title)} `; return words.filter(w => text.includes(" " + w)).length / words.length; };
      if (list.some(t => share(t) === 1)) return list;
      if (words.length > 3) list.slice(0, 10).forEach(t => { t.lyric = share(t) < .5; });
      if (words.length > 4 && list.length > 3) return list;
      onPart(list);
      const named = (await searchArtists(q).catch(() => [])).filter(t => share(t) === 1);
      const have = new Set(named.map(t => t.id));
      return [...named, ...list.filter(t => !have.has(t.id))];
    };
    const nextPage = async (q, n) => {
      if (LINK.test(q.trim())) return null;
      if (!nextPages.has(q)) return around(q, n);
      const next = nextPages.get(q);
      const found = next && await askServer({ next });
      keepNext(q, found?.next || null);
      return found?.list || null;
    };

    const CLOUD = '<svg viewBox="0 0 24 24"><path d="M2 15.5h1v-4H2zm2 1h1v-6H4zm2 0h1V9H6zm2 0h1V8.5H8zm2 0h1V7.5h-1zm2 0h7.5a3 3 0 0 0 0-6 3.4 3.4 0 0 0-1 .2A5 5 0 0 0 12 6.8z"/></svg>';

    api.addSearchProvider({
      id: "soundcloud",
      name: "SoundCloud",
      short: "SoundCloud",
      color: "#ff5500",
      icon: CLOUD,
      outside: q => `https://soundcloud.com/search/sounds?q=${encodeURIComponent(q)}`,
      pure: true,
      more,
      priority: 0,
      trust: 2.8,
      pause: 400,
      empty: "Не нашел такого в SoundCloud. Если у тебя есть ссылка на трек, вставь ее в поиск",
      slow: () => true,
      suggest,
      search,
      note: items => items[0]?.lyric ? "Нашел по словам песни: они есть в описании трека" : "",
      pages: q => nextPages.has(q) ? 2 : 4,
      page: nextPage
    });

    const COPIES = 200;
    const copies = new Map();
    const copiesOf = t => {
      const artist = lead(t.artist);
      const who = norm(artist);
      const q = `${artist} ${t.title}`.slice(0, 200);
      if (!copies.has(q)) {
        if (copies.size >= COPIES) copies.delete(copies.keys().next().value);
        const job = askServer({ q }).then(found => {
          if (!found) throw new Error("поиск не отвечает");
          return found.list.filter(x => x.ref && !x.preview && ` ${norm(x.artist)} ${norm(x.title)} `.includes(` ${who} `)).sort((a, b) => (norm(b.artist) === who) - (norm(a.artist) === who));
        });
        copies.set(q, job);
        job.catch(() => copies.delete(q));
      }
      return copies.get(q);
    };

    Crystal.services.soundcloud.like = async ref => {
      const found = await askServer({ like: String(ref) });
      if (!found) throw new Error("поиск не отвечает");
      return found.list;
    };

    Crystal.services.soundcloud.twin = async t => {
      const near = await copiesOf(t);
      const hit = sameSong(near, t.title, t.artist, t.duration) || sameSong(near, t.title, t.artist, t.duration, 45);
      return hit && { engine: "soundcloud", ref: hit.ref, link: hit.link, src: null, provider: "soundcloud" };
    };

    api.addUpgrader({
      id: "soundcloud-all",
      order: 1,
      onPlay: true,
      async find(t) {
        const hit = sameSong(await copiesOf(t), t.title, t.artist, t.full || (t.duration > 31 ? t.duration : 0));
        return hit && { engine: "soundcloud", ref: hit.ref, link: hit.link, duration: hit.duration, src: null, provider: "soundcloud" };
      }
    });

    api.addUpgrader({
      id: "soundcloud-artist",
      order: 3,
      async find(t) {
        if (!t.artist || t.source === "soundcloud") return null;
        const seconds = t.full || (t.duration > 31 ? t.duration : 0);
        const urls = await profilesOf(lead(t.artist));
        const hit = await new Promise(done => {
          const check = list => { const x = sameSong(list, t.title, t.artist, seconds); if (x) done(x); };
          Promise.allSettled(urls.map(url => catalogOf(url, check).then(check))).then(() => done(null));
        });
        return hit && { engine: "soundcloud", ref: hit.ref, link: hit.link, duration: hit.duration, src: null, provider: "soundcloud" };
      }
    });


    const START = 9000;
    let pendingPlay = null;
    const manualPanel = () => {
      holder.classList.add("sc-manual");
      api.ui.toast("Нажми Play в официальном плеере SoundCloud");
    };
    const closeManual = () => holder.classList.remove("sc-manual");
    const finishPlay = value => {
      if (!pendingPlay) return;
      const { timer, resolve } = pendingPlay;
      pendingPlay = null;
      clearTimeout(timer);
      resolve(value);
    };
    api.ui.css(".sc-holder.sc-manual { left: auto; top: auto; right: 18px; bottom: 110px; width: min(420px, calc(100vw - 36px)); height: 210px; opacity: 1; pointer-events: auto; z-index: 10000; background: var(--surface); border: 1px solid var(--line); border-radius: 18px; overflow: hidden; box-shadow: 0 12px 40px #0008; }");

    const WIDGET = "https://w.soundcloud.com";
    const PATIENCE = 2000;
    const tone = { bands: [], listens: false, caught: false, deaf: false, since: 0 };
    const tune = () => { if (tone.listens) iframe.contentWindow.postMessage({ crystalfy: "tone", bands: tone.bands }, WIDGET); };
    const judge = deaf => {
      if (tone.deaf === deaf) return;
      tone.deaf = deaf;
      emit("tonechange");
    };
    const hear = e => {
      if (!iframe || e.origin !== WIDGET || e.source !== iframe.contentWindow || e.data?.crystalfy !== "tone") return;
      Object.assign(tone, { listens: true, caught: e.data.caught });
      if (tone.caught) judge(false);
      tune();
    };
    window.addEventListener("message", hear);
    api.onDispose(() => window.removeEventListener("message", hear));

    const trackUrl = ref => `https://w.soundcloud.com/player/?url=${encodeURIComponent("https://api.soundcloud.com/tracks/" + ref)}&auto_play=false&visual=true&show_comments=false&show_reposts=false&hide_related=true&show_teaser=false`;

    const loadScript = () => apiReady ||= new Promise((resolve, reject) => {
      if (window.SC?.Widget) { resolve(); return; }
      const s = document.createElement("script");
      const fail = () => { clearTimeout(timer); apiReady = null; s.remove(); reject(new Error("SoundCloud недоступен, проверь интернет")); };
      const timer = setTimeout(fail, 7000);
      s.src = "https://w.soundcloud.com/player/api.js";
      s.onload = () => { if (!window.SC?.Widget) { fail(); return; } clearTimeout(timer); resolve(); };
      s.onerror = fail;
      document.head.appendChild(s);
    });

    const fault = (kind, text) => Object.assign(new Error(text), { kind });
    const LOAD = 9000;
    let loadEpoch = 0;
    let loading = false;
    let cancelLoad = null;

    const bind = w => {
      const E = SC.Widget.Events;
      const on = (name, act) => w.bind(name, e => { if (widget === w && !loading) act(e); });
      on(E.PLAY, () => {
        paused = false;
        closeManual();
        finishPlay("playing");
        tone.since = Date.now();
        w.getDuration(ms => {
          if (widget !== w || !(ms > 0)) return;
          dur = ms / 1000;
          emit("loadedmetadata");
        });
        emit("play");
      });
      on(E.PAUSE, () => { paused = true; emit("pause"); });
      on(E.FINISH, () => { paused = true; closeManual(); emit("ended"); });
      on(E.PLAY_PROGRESS, e => {
        if (!Number.isFinite(e?.currentPosition)) return;
        cur = e.currentPosition / 1000;
        if (!tone.caught && Date.now() - tone.since > PATIENCE) judge(true);
        emit("timeupdate");
      });
      on(E.ERROR, () => { finishPlay("error"); closeManual(); emit("error"); });
    };

    const answered = (start, ms) => new Promise((resolve, reject) => {
      const end = (done, value) => { clearTimeout(timer); cancelLoad = null; done(value); };
      const timer = setTimeout(() => end(reject, fault("timeout", "SoundCloud не ответил вовремя")), ms);
      cancelLoad = () => end(reject, fault("cancelled", "Запрос отменён"));
      start(() => end(resolve), () => end(reject, fault("playback", "SoundCloud не разрешил или не смог открыть трек")));
    });

    const discardWidget = () => {
      const [old, frame] = [widget, iframe];
      cancelLoad?.();
      finishPlay("cancelled");
      closeManual();
      widget = iframe = null;
      loading = false;
      Object.assign(tone, { listens: false, caught: false, since: 0, deaf: false });
      try { old?.pause(); } catch {}
      frame?.remove();
    };

    const openFrame = async ref => {
      iframe = document.createElement("iframe");
      iframe.allow = "autoplay; encrypted-media";
      iframe.src = trackUrl(ref);
      iframe.title = "Официальный плеер SoundCloud";
      iframe.tabIndex = -1;
      iframe.style.cssText = "width:100%;height:100%;border:0";
      holder.appendChild(iframe);
      const w = widget = SC.Widget(iframe);
      await answered((ready, failed) => {
        w.bind(SC.Widget.Events.ERROR, failed);
        w.bind(SC.Widget.Events.READY, ready);
      }, LOAD);
      bind(w);
    };

    const nextSong = ref => answered(ready => widget.load(`https://api.soundcloud.com/tracks/${ref}`, { auto_play: false, visual: true, show_comments: false, hide_related: true, callback: ready }), LOAD / 2);

    const safariEngine = () => {
      const AHEAD = 6;
      const WARM_UP = 1500;
      const PATIENCE = 2500;
      const SILENCE = 15000;
      const QUIET = 10000;
      const FRESH = 30000;
      const windows = new Map();
      const barred = new Set();
      const speaker = new Audio();
      const ask = api.ui.element('<button class="btn sc-ask" hidden>Нажми, чтобы включить</button>');
      let now = null;
      let tap = false;
      let turns = 0;
      api.ui.css(`
        .sc-ask { position: fixed; left: 50%; bottom: calc(var(--dock, 0px) + var(--mini, 96px) + var(--low, 0px) + 22px); transform: translateX(-50%); z-index: 58; white-space: nowrap; background: var(--accent); box-shadow: 0 14px 40px -10px #000; }
        .sc-ask[hidden], body.card-open .sc-ask { display: none; }
      `);

      const open = ref => {
        if (windows.has(ref)) return windows.get(ref);
        const { READY, PLAY, PAUSE, FINISH, PLAY_PROGRESS, ERROR } = SC.Widget.Events;
        const frame = document.createElement("iframe");
        frame.allow = "autoplay; encrypted-media";
        frame.src = `${trackUrl(ref)}&single_active=false`;
        frame.tabIndex = -1;
        frame.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0";
        holder.append(frame);
        const widget = SC.Widget(frame);
        const w = { frame, widget, ready: false, free: false, starting: false, paused: true, at: 0, length: 0 };
        const mine = fn => e => { if (w === now) fn(e); };
        w.loaded = new Promise(done => { w.warm = () => { w.ready = true; done(); }; });
        widget.bind(READY, () => setTimeout(w.warm, WARM_UP));
        widget.bind(PLAY, () => {
          if (w !== now) { widget.pause(); return; }
          widget.isPaused(mine(idle => {
            if (idle) return;
            w.paused = false;
            widget.getDuration(mine(ms => { w.length = ms / 1000; emit("loadedmetadata"); }));
            emit("play");
          }));
        });
        widget.bind(PAUSE, mine(() => {
          if (w.starting) { refuse(w); return; }
          w.paused = true;
          emit("pause");
        }));
        widget.bind(PLAY_PROGRESS, e => {
          w.warm();
          if (w !== now) return;
          w.at = e.currentPosition / 1000;
          if (w.at) w.starting = false;
          emit("timeupdate");
        });
        widget.bind(FINISH, mine(() => { w.paused = true; emit("ended"); }));
        widget.bind(ERROR, mine(() => emit("error")));
        windows.set(ref, w);
        return w;
      };

      const close = ref => {
        const w = windows.get(ref);
        if (!w) return;
        if (w === now) now = null;
        w.frame.remove();
        windows.delete(ref);
      };

      const arrange = () => {
        const { ids, index } = api.player.queue();
        const refs = (from, to) => ids.slice(Math.max(0, from), to).map(api.lib.byId).filter(t => t?.engine === "soundcloud").map(t => t.ref);
        const next = refs(index + 1, index + 1 + AHEAD * 2).slice(0, AHEAD);
        const keep = [...refs(index - 1, index), ...next];
        [...windows.keys()].filter(ref => windows.get(ref) !== now && !keep.includes(ref)).forEach(close);
        if (resting("play")) next.forEach(open);
      };

      const invite = async () => {
        const w = now;
        await Promise.race([Promise.all([...windows.values()].map(x => x.loaded)), new Promise(done => setTimeout(done, PATIENCE))]);
        if (w && w === now && w.paused) ask.hidden = false;
      };

      const refuse = w => {
        w.starting = w.free = false;
        w.paused = true;
        emit("pause");
        invite();
      };

      const expect = w => setTimeout(() => {
        if (w !== now || !w.starting) return;
        if (document.hidden) { expect(w); return; }
        w.widget.pause();
        refuse(w);
      }, QUIET);

      const halt = () => {
        ask.hidden = true;
        if (!now) return;
        now.starting = false;
        now.widget.pause();
      };

      const own = {
        ready: true,
        free: true,
        widget: {
          play: () => speaker.play().catch(e => { if (own === now && e.name === "NotAllowedError") refuse(own); }),
          pause: () => speaker.pause(),
          seekTo: ms => { speaker.currentTime = ms / 1000; },
          setVolume: v => { speaker.volume = Math.min(1, v / 100); }
        }
      };

      const again = async () => {
        const { song, at } = own;
        const turn = turns + 1;
        await engine.load(song);
        if (turn !== turns || !now) return;
        if (at) engine.currentTime = at;
        engine.play();
      };

      const hear = (name, fn) => speaker.addEventListener(name, () => { if (own === now) fn(); });
      hear("play", () => { own.paused = false; emit("play"); });
      hear("pause", () => { own.paused = true; emit("pause"); });
      hear("loadedmetadata", () => { own.length = speaker.duration; emit("loadedmetadata"); });
      hear("timeupdate", () => { own.at = speaker.currentTime; emit("timeupdate"); });
      hear("ended", () => { own.paused = true; emit("ended"); });
      hear("error", () => {
        if (Date.now() - own.since < FRESH) {
          barred.add(own.song.ref);
          rests.play = Date.now() + SERVER_WAIT * 1000;
        }
        if (speaker.paused) own.since = 0;
        else again();
      });

      const touch = () => {
        tap = true;
        setTimeout(() => { tap = false; });
        if (!speaker.src) speaker.load();
        windows.forEach(w => {
          if (w === now || w.free || !w.ready) return;
          w.free = true;
          w.widget.play();
        });
      };

      const prepare = () => {
        if (own !== now && resting("play")) loadScript().then(arrange, e => console.warn("[soundcloud]", e.message));
      };

      ask.addEventListener("click", () => api.player.play());
      document.addEventListener("click", touch, true);
      api.onDispose(() => document.removeEventListener("click", touch, true));
      api.on("trackchange", prepare);
      api.on("matched", prepare);

      const engine = {
        get currentTime() { return now?.at || 0; },
        set currentTime(v) { if (now) { now.at = v; now.widget.seekTo(v * 1000); } },
        get duration() { return now?.length || 0; },
        get paused() { return now?.paused ?? true; },
        get volume() { return volume; },
        set volume(v) { volume = v; now?.widget.setVolume(v * 100); },
        async load(t) {
          halt();
          now = null;
          const turn = ++turns;
          const known = barred.has(t.ref) || windows.get(t.ref)?.free ? null : await callServer("play", { play: t.ref }, 2);
          if (turn !== turns) return;
          if (known?.url) {
            now = Object.assign(own, { song: t, since: Date.now(), at: 0, paused: true, length: t.duration });
            speaker.src = known.url;
            arrange();
            return;
          }
          if (navigator.onLine === false) throw new Error("Нет интернета");
          await loadScript();
          if (turn !== turns) return;
          const w = now = open(t.ref);
          if (w.at) w.widget.seekTo(0);
          Object.assign(w, { at: 0, paused: true, length: t.duration || w.length });
          arrange();
          const ready = await Promise.race([w.loaded.then(() => true), new Promise(done => setTimeout(done, SILENCE))]);
          if (!ready) { close(t.ref); throw new Error("SoundCloud не отвечает"); }
        },
        async play() {
          if (!now) return;
          if (!now.ready || !now.free && !tap) { invite(); return; }
          const w = now;
          ask.hidden = true;
          w.free = w.starting = true;
          if (w === own && Date.now() - own.since > Math.max(FRESH, own.length * 1000)) { again(); return; }
          w.widget.play();
          if (w !== own) expect(w);
        },
        pause: halt,
        stop() { turns++; halt(); now = null; },
        rest() { [...windows.keys()].forEach(close); }
      };
      return engine;
    };

    const widgetEngine = {
      get currentTime() { return cur; },
      set currentTime(v) { cur = v; widget?.seekTo(v * 1000); },
      get duration() { return dur; },
      get paused() { return paused; },
      get volume() { return volume; },
      set volume(v) { volume = v; widget?.setVolume(v * 100); },
      get deaf() { return tone.deaf; },
      tone(bands) { tone.bands = bands; tune(); },

      async load(t) {
        const epoch = ++loadEpoch;
        const fresh = () => { if (epoch !== loadEpoch) throw fault("cancelled", "Запрос отменён"); };
        const ref = String(t.ref || "");
        cancelLoad?.();
        finishPlay("cancelled");
        closeManual();
        cur = 0;
        dur = t.duration || 0;
        paused = true;
        if (!/^\d+$/.test(ref)) throw fault("playback", "Некорректный трек SoundCloud");
        if (navigator.onLine === false) throw fault("network", "Нет интернета");
        await loadScript();
        fresh();
        const reused = !!widget && !loading;
        loading = true;
        try {
          if (reused) {
            try { await nextSong(ref); } catch (e) {
              fresh();
              console.warn("[soundcloud]", e.message);
              discardWidget();
              loading = true;
              await openFrame(ref);
            }
          } else {
            discardWidget();
            loading = true;
            await openFrame(ref);
          }
          fresh();
          loading = false;
          widget.setVolume(volume * 100);
        } catch (e) {
          if (epoch === loadEpoch) discardWidget();
          throw e;
        }
      },
      play() {
        if (!widget) return Promise.reject(fault("network", "SoundCloud не готов к воспроизведению"));
        if (!paused) return Promise.resolve("playing");
        finishPlay("cancelled");
        return new Promise(resolve => {
          const timer = setTimeout(() => {
            if (paused) manualPanel();
            finishPlay("manual");
          }, START);
          pendingPlay = { resolve, timer };
          widget.play();
        });
      },
      pause() { finishPlay("cancelled"); closeManual(); widget?.pause(); },
      stop() {
        loadEpoch++;
        paused = true;
        if (loading) discardWidget();
        else { finishPlay("cancelled"); closeManual(); widget?.pause(); }
      },
      rest() { loadEpoch++; paused = true; discardWidget(); }
    };

    const engine = Crystal.phone.safari ? safariEngine() : widgetEngine;
    const emit = api.addEngine("soundcloud", engine);
    api.onDispose(() => engine.rest());
  }
});
