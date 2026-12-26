Crystal.plugin({
  id: "history",
  name: "История",
  icon: "🕘",
  description: "Плейлист «Недавно слушал»: каждая песня, которую ты включил, самое свежее сверху. Хранит 500 последних песен",
  inspired: "History in Sidebar для Spicetify",
  tags: ["Удобство"],
  defaultEnabled: true,
  start(api) {
    const LIMIT = 500;
    let list = api.storage.get("list", []);
    const track = x => api.lib.byId(x.id) || api.lib.makeTrack({ ...x });
    const put = t => {
      if (!t) return;
      list = [{ ...api.lib.packTrack(t), at: Date.now() }, ...list.filter(x => x.id !== t.id)].slice(0, LIMIT);
      api.storage.set("list", list);
    };
    api.storage.watch("list", next => { list = next; });
    api.on("trackchange", put);
    api.on("matched", t => {
      if (!list.some(x => x.id === t.id)) return;
      list = list.map(x => x.id === t.id ? { ...api.lib.packTrack(t), at: x.at } : x);
      api.storage.set("list", list);
    });
    api.ui.addPlaylist({
      id: "history",
      name: "Недавно слушал",
      color: "linear-gradient(135deg, #8e8e8e, #2b2b2b)",
      tracks: () => list.map(track),
      remove: (t, at) => Crystal.drop.out(t, at, () => list, next => { list = next; api.storage.set("list", list); api.ui.render(); }),
      onDelete: () => { list = []; api.storage.set("list", list); api.ui.toast("История очищена"); api.ui.navigate("home"); }
    });
  }
});
