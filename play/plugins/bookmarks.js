Crystal.plugin({
  id: "bookmarks",
  name: "Закладки в песнях",
  icon: "🔖",
  description: "Запоминает любимый момент: дроп, припев или куплет. Потом одним кликом включает песню сразу с этого места",
  inspired: "Bookmark для Spicetify",
  tags: ["Удобство"],
  defaultEnabled: false,
  start(api) {
    let marks = api.storage.get("marks", []);
    let jump = null;
    const save = () => api.storage.set("marks", marks);
    api.storage.watch("marks", next => { marks = next; });

    const open = async m => {
      const t = api.player.current();
      if (t && t.id === m.track.id) { api.player.seek(m.at); if (api.audio.paused) api.player.play(); return; }
      jump = m;
      await api.player.playList([api.lib.byId(m.track.id) || api.lib.makeTrack({ ...m.track })], 0);
    };

    api.on("time", now => {
      if (!jump || api.player.current()?.id !== jump.track.id || !api.audio.duration) return;
      const { at } = jump;
      jump = null;
      if (Math.abs(now - at) > 2) api.player.seek(at);
    });

    api.ui.addPlayerButton({
      title: "Закладки",
      icon: '<svg viewBox="0 0 24 24"><path d="M6 3h12v18l-6-4.5L6 21z"/></svg>',
      onClick: b => {
        const t = api.player.current();
        const now = api.audio.currentTime;
        const items = t ? [{ label: "Запомнить этот момент", hint: api.ui.fmt(now), run: () => { marks = [{ track: api.lib.packTrack(t), at: now }, ...marks].slice(0, 60); save(); api.ui.toast(`Закладка: ${t.title}, ${api.ui.fmt(now)}`); } }] : [];
        marks.slice(0, 12).forEach(m => items.push({ label: `${m.track.artist} - ${m.track.title}`, own: true, hint: api.ui.fmt(m.at), run: () => open(m) }));
        if (marks.length) items.push({ label: "Удалить последнюю закладку", run: () => { marks.shift(); save(); api.ui.toast("Удалил последнюю закладку"); } });
        if (!items.length) { api.ui.toast("Закладок пока нет. Включи песню"); return; }
        api.ui.popover(b, items, "Закладки");
      }
    });
  }
});
