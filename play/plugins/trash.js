Crystal.plugin({
  id: "trash",
  name: "Корзина",
  icon: "🗑️",
  description: "Кнопка в плеере убирает надоевшую песню или всего артиста. Они больше не заиграют ни в плейлистах, ни в волне, пока не вернешь",
  inspired: "Trashbin для Spicetify",
  tags: ["Удобство"],
  defaultEnabled: false,
  start(api) {
    const data = api.storage.get("data", { songs: {}, artists: {} });
    const save = () => api.storage.set("data", data);
    api.storage.watch("data", next => { data.songs = next.songs || {}; data.artists = next.artists || {}; });
    const artistOf = t => (t.artist || "").split(/,\s|\s&\s|\sfeat/i)[0];
    const banned = t => !!(data.songs[api.lib.trackKey(t)] || data.artists[artistOf(t).toLowerCase()]);
    let jumps = 0;

    const btn = api.ui.addPlayerButton({
      title: "Корзина",
      icon: '<svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4zM6 9h12l-1 12H7zm4 2v8h1.5v-8zm3 0v8h1.5v-8z"/></svg>',
      onClick: b => {
        const t = api.player.current();
        const items = [];
        if (t) {
          items.push({ label: "Больше не играть эту песню", run: () => { data.songs[api.lib.trackKey(t)] = `${t.artist} - ${t.title}`; save(); skip(t); } });
          items.push({ label: `Больше не играть артиста ${artistOf(t)}`, run: () => { data.artists[artistOf(t).toLowerCase()] = artistOf(t); save(); skip(t); } });
        }
        const back = (box, key) => ({ label: `Вернуть: ${box[key]}`, run: () => { const name = box[key]; delete box[key]; save(); api.ui.toast(`Вернул: ${name}`); } });
        Object.keys(data.artists).slice(-6).reverse().forEach(k => items.push(back(data.artists, k)));
        Object.keys(data.songs).slice(-8).reverse().forEach(k => items.push(back(data.songs, k)));
        if (!items.length) { api.ui.toast("Корзина пуста. Включи песню, чтобы убрать ее"); return; }
        api.ui.popover(b, items, "Корзина");
      }
    });

    const skip = t => {
      const { ids, index } = api.player.queue();
      if (index >= ids.length - 1 || jumps > ids.length) { jumps = 0; api.audio.pause(); return; }
      jumps++;
      api.ui.toast(`Пропускаю: ${t.title}`);
      api.player.next();
    };

    api.on("trackchange", t => {
      btn.classList.toggle("on", banned(t));
      if (!banned(t)) { jumps = 0; return; }
      api.timeout(() => { if (api.player.current() === t) skip(t); }, 0);
    });
  }
});
