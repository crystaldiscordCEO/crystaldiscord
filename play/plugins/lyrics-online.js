Crystal.plugin({
  id: "lyrics-online",
  name: "Тексты песен из интернета",
  icon: "🎤",
  description: "Сам находит текст для любого трека и подсвечивает его построчно, как караоке. Сверяет длительность, чтобы не перепутать версии. Если текст отстает, его можно сдвинуть кнопками ±0.5с или вставить свой",
  inspired: "Lyrics Plus и Beautiful Lyrics для Spicetify",
  tags: ["Поиск", "Интерфейс"],
  defaultEnabled: true,
  start(api) {
    const cache = new Map();

    const SLOW = /slowed|замедл/i;
    const FAST = /sped|speed ?up|nightcore|найткор|ускорен/i;
    const TEMPO = /(?:^|[\s([{\-–—,|/+&]+)(?:(?:super|ultra|extra|very|perfectly|slightly)\s+)?(?:slowed|sped ?up|speed ?up|nightcore|найткор|замедл\p{L}*|ускорен\p{L}*)(?:\s*(?:down|version|ver\.?|n|and|to|perfection|reverb(?:ed)?|bass ?boosted|[+&,x/])(?![\p{L}\p{N}]))*[)\]}]?/giu;
    const wait = ms => new Promise(done => setTimeout(done, ms));

    const cleanTitle = s => s
      .replace(/\s*[([][^)\]]*(feat|ft\.|prod|remix|official|video|audio|lyric|клип|премьера|mood|visual|hd|4k)[^)\]]*[)\]]/gi, "")
      .replace(TEMPO, " ")
      .replace(/\s+(feat|ft|prod)\.?\s.*$/i, "")
      .replace(/["«»“”]/g, "")
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
      .replace(/\s+/g, " ")
      .trim() || s;

    const cleanArtist = s => s
      .replace(/\s*-\s*Topic$/i, "")
      .replace(/VEVO$/i, "")
      .split(/\s*(?:,|&|\sx\s|\sfeat\.?\s|\sft\.?\s|\sи\s)\s*/i)[0]
      .trim();

    const norm = s => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

    const get = async (url, tries = 2) => {
      const r = await fetch(url, { signal: AbortSignal.timeout(12000) });
      if (r.status === 429 && tries) {
        await wait(Math.min(8, Number(r.headers?.get("retry-after")) || 3) * 1000);
        return get(url, tries - 1);
      }
      if (r.status === 404) return null;
      if (!r.ok) throw new Error("lrclib " + r.status);
      return r.json();
    };

    const pace = t => (SLOW.test(t.title) ? 1 : FAST.test(t.title) ? -1 : 0);

    const usual = (list, title) => {
      const same = list.filter(x => x.syncedLyrics && x.duration && norm(x.trackName || "") === norm(title)).map(x => x.duration).sort((a, b) => a - b);
      return same[same.length >> 1] || 0;
    };

    const pick = (list, t, title, artist) => {
      if (!list?.length) return null;
      const dur = t.preview ? 0 : pace(t) ? usual(list, title) : t.duration;
      const nt = norm(title);
      const na = norm(artist);
      const score = x => {
        let sc = 0;
        if (!x.syncedLyrics) sc += t.preview ? 0 : 400;
        if (!x.syncedLyrics && !x.plainLyrics) sc += 5000;
        if (x.instrumental) sc += 3000;
        if (dur && x.duration) sc += Math.min(600, Math.abs(x.duration - dur) * 12);
        if (!norm(x.trackName || "").includes(nt) && !nt.includes(norm(x.trackName || ""))) sc += 800;
        if (na && !norm(x.artistName || "").includes(na)) sc += 500;
        return sc;
      };
      const best = [...list].sort((a, b) => score(a) - score(b))[0];
      return score(best) < 2500 ? best : null;
    };

    const search = async (t, title, artist) => {
      if (!t.preview && t.duration && !pace(t)) {
        const exact = await get(`https://lrclib.net/api/get?${new URLSearchParams({ track_name: title, artist_name: artist, duration: Math.round(t.duration) })}`).catch(() => null);
        if (exact && (exact.syncedLyrics || exact.plainLyrics)) return exact;
      }
      const a = await get(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: title, artist_name: artist })}`);
      const hit = pick(a, t, title, artist);
      if (hit) return hit;
      const b = await get(`https://lrclib.net/api/search?${new URLSearchParams({ q: `${artist} ${title}` })}`);
      return pick(b, t, title, artist) || pick(b, t, title, "");
    };

    const find = async t => {
      const told = [cleanTitle(t.title), cleanArtist(t.artist)];
      const { title, performer } = Crystal.mixing.nameOf(t);
      const real = [cleanTitle(title), cleanArtist(performer)];
      const split = norm(real.join(" ")) !== norm(told.join(" "));
      return split && await search(t, ...real) || search(t, ...told);
    };

    const stretch = (t, hit) => {
      const way = pace(t);
      if (!way) return 1;
      const times = t.duration / hit.duration;
      if (Math.abs(times - 1) < 0.03) return times;
      const fits = way > 0 ? times > 0.99 && times < 1.8 : times > 0.55 && times < 1.01;
      return fits ? times : 0;
    };

    const apply = (t, hit) => {
      const times = stretch(t, hit);
      if (hit.syncedLyrics && !t.preview && times) {
        t.lyrics = api.lib.parseLrc(hit.syncedLyrics).map(x => ({ ...x, t: x.t * times }));
        t.lyricsPlain = false;
      } else {
        const text = hit.plainLyrics || (hit.syncedLyrics || "").replace(/\[[^\]]*\]/g, "");
        t.lyrics = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean).map(text => ({ t: 0, text }));
        t.lyricsPlain = true;
      }
      t.lyricsSource = `LRCLIB · ${hit.artistName} - ${hit.trackName}`;
    };

    const run = async (t, force) => {
      if (!t || t.lyricsSource === "твой текст") return;
      if (t.lyrics.length && !force) return;
      const k = api.lib.trackKey(t) + "|" + Math.round(t.preview ? 0 : t.duration || 0);
      if (force) { cache.delete(k); t.lyrics = []; }
      t.lyricsStatus = "loading";
      api.ui.refreshLyrics();
      let hit = cache.get(k);
      if (hit === undefined) {
        try { cache.set(k, hit = await find(t)); } catch (e) {
          console.warn("[lyrics]", e.message);
          hit = null;
        }
      }
      t.lyricsStatus = hit ? "ok" : "none";
      if (hit) apply(t, hit);
      if (api.player.current() === t) api.ui.refreshLyrics();
      if (force) api.ui.toast(hit ? "Текст обновлен" : "Текст не нашелся");
    };

    api.on("trackchange", t => run(t));
    Crystal.registry.lyricsFinder = run;
    api.onDispose(() => { Crystal.registry.lyricsFinder = null; });
  }
});
