"use strict";

Crystal.drop = (() => {
  const { registry, player, events, state, ui, lang } = Crystal;
  const GLIDE = 240;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const gone = new Map();
  let last = null;

  const out = (t, at, read, write) => {
    const list = read() || [];
    const i = list[at]?.id === t.id ? at : list.findIndex(x => x.id === t.id);
    if (i < 0) return null;
    const one = list[i];
    write(list.toSpliced(i, 1));
    return () => {
      const now = read();
      if (now) write(now.toSpliced(i, 0, one));
    };
  };

  const leave = () => {
    const { ids, index, playlist } = player.queue();
    const dropped = gone.get(playlist);
    if (!dropped) return;
    const kept = new Set(registry.playlists.get(playlist)?.tracks().map(t => t.id));
    const stays = (id, i) => i === index || kept.has(id) || !dropped.has(id);
    const left = ids.filter(stays);
    if (left.length < ids.length) player.relay(left, ids.slice(0, index).filter(stays).length);
  };

  const rejoin = (was, id) => {
    const { ids, index, playlist } = player.queue();
    if (playlist !== was.playlist || ids.includes(id) || !was.ids.includes(id)) return;
    const later = new Set(was.ids.slice(was.ids.indexOf(id) + 1));
    const next = ids.findIndex(x => later.has(x));
    const at = next < 0 ? ids.length : next;
    player.relay(ids.toSpliced(at, 0, id), index + (at <= index ? 1 : 0));
  };

  const places = () => {
    const met = new Map();
    return [...document.querySelectorAll("#view .loose .row")].map(row => {
      const { song } = row.dataset;
      met.set(song, (met.get(song) || 0) + 1);
      return { row, name: `${song} ${met.get(song)}`, top: row.getBoundingClientRect().top };
    });
  };

  const glide = work => {
    const before = new Map(places().map(({ name, top }) => [name, top]));
    work();
    if (state.eco || calm.matches) return;
    places().filter(({ name, top }) => top < innerHeight && before.get(name) !== top).forEach(({ row, name, top }) => {
      const from = before.get(name);
      row.animate(from === undefined ? { opacity: [0, 1] } : { translate: [`0 ${from - top}px`, "0 0"] }, { duration: GLIDE, easing: "cubic-bezier(.2, .8, .2, 1)" });
    });
  };

  const song = (id, t, at) => {
    const list = registry.playlists.get(id);
    const line = player.queue();
    let back = null;
    glide(() => { back = list?.remove?.(t, at); });
    if (!back) return;
    if (!gone.has(id)) gone.set(id, new Set());
    gone.get(id).add(t.id);
    leave();
    const open = last?.id === id && last.note.open;
    const undo = open ? last.undo : [];
    undo.push(() => { back(); rejoin(line, t.id); });
    const name = list.edit ? list.name : lang.say(list.name);
    const text = undo.length > 1 ? `Убрано из «${name}»: ${ui.countSongs(undo.length)}` : `Убрано из «${name}»`;
    if (open) last.note.say(text);
    else last = { id, undo, note: ui.toast(text, "", { label: "Вернуть", run: () => glide(() => undo.splice(0).reverse().forEach(one => one())) }) };
  };

  events.on("trackchange", leave);

  return { song, out };
})();
