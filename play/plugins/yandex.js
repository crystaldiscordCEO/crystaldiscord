Crystal.plugin({
  id: "yandex",
  name: "Яндекс Музыка: поиск",
  icon: "🟡",
  description: "Поиск по Яндекс Музыке в списке плеера, без ключей и входа. Полную версию песни плеер находит на YouTube, SoundCloud или Audius. Если Яндекс не работает в твоей стране, показывает общий каталог релизов",
  inspired: "Яндекс Музыка",
  tags: ["Поиск"],
  defaultEnabled: true,
  start(api) {
    let closed = false;

    api.addSearchProvider({
      id: "yandex",
      name: "Яндекс Музыка",
      short: "Яндекс",
      color: "#fc3f1d",
      icon: '<svg viewBox="0 0 24 24"><path d="M12 1.5l2 6.6 6.2-3.1-3.2 6.2 6.5 2-6.5 1.8 3.3 5.9-6.3-3L12 23.5l-2-5.6-6.3 3L7 15 .5 13.2l6.5-2L3.8 5l6.2 3.1z"/></svg>',
      priority: 1.7,
      trust: 2,
      mixed: true,
      solo: true,
      note: () => closed ? "Яндекс Музыка не отвечает из твоей страны, поэтому здесь общий каталог релизов из Deezer" : "",
      outside: q => `https://music.yandex.ru/search?text=${encodeURIComponent(q)}&type=tracks`,
      async more(t) {
        const near = t.source === "yandex" ? await Crystal.services.yandex?.similar(t.ref).catch(() => []) || [] : [];
        return near.length ? near : Crystal.services.similar?.tracks(t.artist);
      },
      pages: () => 6,
      page: async (q, n) => {
        const list = closed ? await Crystal.registry.search.get("deezer")?.page(q, n) : await Crystal.services.yandex?.search(q, n);
        return list?.length ? list : null;
      },
      async search(q) {
        try {
          if (!Crystal.services.yandex) throw Object.assign(new Error("включи плагин «Перенос плейлистов»"), { closed: true });
          const list = await Crystal.services.yandex.search(q);
          closed = false;
          return list;
        } catch (e) {
          if (!e.closed) throw e;
          closed = true;
          return api.lib.searchIn("deezer", q);
        }
      }
    });
  }
});
