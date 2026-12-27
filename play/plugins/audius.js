Crystal.plugin({
  id: "audius",
  name: "Audius",
  icon: "🎧",
  description: "Поиск и полные треки с Audius бесплатно и легально, без ключей и регистрации. Там в основном независимые артисты: электроника, хип-хоп, ремиксы, лоу-фай",
  inspired: "Audius API",
  tags: ["Поиск"],
  defaultEnabled: true,
  start(api) {
    let host = null;

    const getHost = async () => {
      if (host) return host;
      const r = await fetch("https://api.audius.co");
      if (!r.ok) throw new Error("Audius сейчас недоступен");
      const list = (await r.json()).data || [];
      if (!list.length) throw new Error("Audius сейчас недоступен");
      host = list[Math.floor(Math.random() * list.length)];
      return host;
    };

    const toTrack = (t, h) => ({
      id: "au_" + t.id,
      title: t.title,
      artist: t.user?.name || "Audius",
      album: t.genre || "Audius",
      genre: t.genre || "",
      verified: !!t.user?.is_verified,
      mood: t.mood || "",
      art: t.artwork?.["480x480"] || t.artwork?.["150x150"] || "",
      duration: t.duration || 0,
      src: `${h}/v1/tracks/${t.id}/stream?app_name=Crystalfy`,
      link: t.permalink ? "https://audius.co" + t.permalink : "",
      source: "audius",
      provider: "audius"
    });

    const PAGE = 100;
    const songs = async (q, n) => {
      const h = await getHost();
      const r = await fetch(`${h}/v1/tracks/search?query=${encodeURIComponent(q)}&app_name=Crystalfy&limit=${PAGE}&offset=${n * PAGE}`);
      if (!r.ok) { host = null; throw new Error(`сервер ответил ${r.status}`); }
      const data = (await r.json()).data || [];
      return data.length ? data.filter(t => t.is_streamable !== false).map(t => toTrack(t, h)) : null;
    };

    api.addSearchProvider({
      id: "audius",
      name: "Audius",
      short: "Audius",
      color: "#cc0fe0",
      icon: '<svg viewBox="0 0 24 24"><path d="M12 3.5 22 20.5h-5.1L12 12.2 7.1 20.5H2z"/></svg>',
      priority: 2,
      pure: true,
      async more(track) {
        const h = await getHost();
        const genre = track.genre ? `&genre=${encodeURIComponent(track.genre)}` : "";
        const r = await fetch(`${h}/v1/tracks/trending?time=month${genre}&app_name=Crystalfy&limit=60`);
        const data = r.ok ? (await r.json()).data || [] : [];
        return data.filter(t => t.is_streamable !== false).sort(() => Math.random() - .5).slice(0, 24).map(t => toTrack(t, h));
      },
      pages: () => 3,
      page: async (q, n) => {
        const { norm } = Crystal.artists;
        const words = norm(api.lib.aliasOf(q)?.full || q).split(" ");
        return (await songs(q, n))?.filter(t => words.every(w => ` ${norm(t.title)} ${norm(t.artist)} ${norm(t.genre)}`.includes(" " + w)));
      },
      search: async q => await songs(q, 0) || []
    });

    const norm = s => (s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    api.addUpgrader({
      id: "audius",
      order: 4,
      async find(t) {
        if (t.source === "audius" || !t.artist || !t.title) return null;
        const seconds = t.full || (t.duration > 31 ? t.duration : 0);
        const list = await api.lib.searchIn("audius", `${t.artist} ${t.title}`);
        const hit = list.find(x => norm(x.artist) === norm(t.artist) && norm(x.title) === norm(t.title) && (!seconds || Math.abs(x.duration - seconds) < 12));
        return hit ? { src: hit.src, engine: null, duration: hit.duration, link: hit.link, provider: "audius" } : null;
      }
    });
  }
});
