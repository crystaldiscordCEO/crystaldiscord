Crystal.plugin({
  id: "shuffle-plus",
  name: "Честное перемешивание",
  icon: "🎲",
  description: "Обычный случайный порядок часто ставит одного артиста три раза подряд. Этот плагин разводит песни одного артиста подальше друг от друга",
  inspired: "Shuffle+ для Spicetify",
  tags: ["Удобство"],
  defaultEnabled: true,
  start(api) {
    const spread = tracks => {
      const groups = new Map();
      tracks.forEach(t => {
        const key = (t.artist || "").toLowerCase().split(/,\s|\s&\s|\sfeat/)[0];
        groups.set(key, [...(groups.get(key) || []), t]);
      });
      const placed = [];
      groups.forEach(list => {
        const gap = 1 / list.length;
        const start = Math.random() * gap;
        list.forEach((t, i) => placed.push({ t, at: start + gap * (i + (Math.random() - 0.5) * 0.4) }));
      });
      return placed.sort((a, b) => a.at - b.at).map(x => x.t);
    };
    api.on("shuffled", on => {
      if (!on) return;
      const { ids, index } = api.player.queue();
      const rest = ids.slice(index + 1).map(id => api.lib.byId(id)).filter(Boolean);
      api.player.reorder(spread(rest).map(t => t.id));
    });
  }
});
