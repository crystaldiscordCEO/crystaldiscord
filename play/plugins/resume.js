Crystal.plugin({
  id: "resume",
  name: "Продолжить с того же места",
  icon: "▶️",
  description: "После перезапуска плеер помнит песню, очередь и секунду, на которой ты остановился. Нажми play, и музыка продолжится",
  inspired: "Remember Position для Spicetify",
  tags: ["Удобство"],
  defaultEnabled: true,
  start(api) {
    let at = 0;
    let savedAt = 0;
    let line = "";
    const BEHIND = 5;
    const AHEAD = 200;
    const mark = () => {
      const t = api.player.current();
      if (t) api.storage.set("spot", { id: t.id, time: at || api.audio.currentTime });
      savedAt = Date.now();
    };
    const save = () => {
      const { ids, index, source, mix, playlist } = api.player.queue();
      const t = api.player.current();
      if (!t) return;
      mark();
      const from = Math.max(0, index - BEHIND);
      const near = ids.slice(from, index + AHEAD);
      const now = [t.id, ...near].join();
      if (now === line) return;
      line = now;
      const queue = near.map(id => api.lib.byId(id)).filter(Boolean).map(api.lib.packTrack);
      api.storage.set("last", { queue, id: t.id, time: at || api.audio.currentTime, source, mix, playlist });
    };
    const last = api.storage.get("last", null);
    const spot = api.storage.get("spot", null);
    if (last && spot?.id === last.id) last.time = spot.time;
    if (last?.queue?.length && !api.player.queue().ids.length) {
      const list = last.queue.map(x => api.lib.byId(x.id) || api.lib.makeTrack({ ...x }));
      const index = Math.max(0, list.findIndex(t => t.id === last.id));
      api.player.restore(list, index, last);
      at = last.time > 5 ? last.time : 0;
    }
    api.on("trackchange", t => { if (!last || t.id !== last.id) at = 0; save(); });
    api.on("time", now => {
      if (at) {
        const goal = at;
        at = 0;
        if (api.audio.duration > goal + 5) api.player.seek(goal);
        return;
      }
      if (Date.now() - savedAt > 5000) save();
    });
    api.on("pause", save);
  }
});
