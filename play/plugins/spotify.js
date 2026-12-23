Crystal.plugin({
  id: "spotify",
  name: "Spotify: каталог",
  icon: "🟢",
  description: "Песни, которые есть в Spotify, списком в самом плеере. Поиск Spotify закрыт для сторонних программ, поэтому релизы берутся из каталога Deezer: туда артисты выкладывают то же самое. По ссылке на трек Spotify включается именно он",
  inspired: "Spotify",
  tags: ["Поиск"],
  defaultEnabled: true,
  start(api) {
    const LINK = /open\.spotify\.com\/(?:intl-\w+\/)?track\/(\w+)/;

    api.addSearchProvider({
      id: "spotify",
      name: "Spotify",
      short: "Spotify",
      color: "#1ed760",
      icon: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.6 14.4a.6.6 0 0 1-.9.2c-2.4-1.5-5.4-1.8-9-1a.6.6 0 1 1-.2-1.2c3.9-.9 7.3-.5 10 1.1.3.2.4.6.1.9zm1.2-2.7a.8.8 0 0 1-1 .3c-2.7-1.7-6.9-2.2-10.2-1.2a.8.8 0 1 1-.4-1.5c3.7-1.1 8.3-.6 11.4 1.4.3.2.4.7.2 1zm.1-2.8C14.6 9 9.3 8.8 6.2 9.7a.9.9 0 1 1-.5-1.8c3.5-1 9.3-.8 13.1 1.4a.9.9 0 0 1-.9 1.6z"/></svg>',
      priority: 1.5,
      mixed: true,
      solo: true,
      note: () => "Релизы, которые есть и в Spotify. Список собран из каталога Deezer, потому что свой поиск Spotify другим программам не дает",
      outside: q => `https://open.spotify.com/search/${encodeURIComponent(q)}/tracks`,
      more: t => t.source === "spotify" ? Crystal.services.spotify?.more(t) : Crystal.services.similar?.tracks(t.artist),
      pages: () => 3,
      page: (q, n) => LINK.test(q) ? null : Crystal.registry.search.get("deezer")?.page(q, n) || null,
      async search(q) {
        const id = q.match(LINK)?.[1];
        if (id) {
          const found = await Crystal.services.spotify?.track(id);
          return found ? [{ ...found, id: "sp_" + id, needsMatch: true, source: "spotify", provider: "spotify" }] : [];
        }
        return api.lib.searchIn("deezer", q);
      }
    });
  }
});
