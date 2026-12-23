"use strict";

Crystal.picks = (() => {
  const { store, events, lib } = Crystal;
  const HEARD = "plugin.wave.played";
  const BANNED = "plugin.wave.banned";
  const heard = new Set(store.get(HEARD, []));
  const banned = new Set(store.get(BANNED, []));

  const keep = (box, name, most, t) => {
    const key = lib.trackKey(t);
    box.delete(key);
    box.add(key);
    store.set(name, [...box].slice(-most));
  };

  events.on("restored", keys => {
    if (!keys.has(BANNED)) return;
    banned.clear();
    store.get(BANNED, []).forEach(key => banned.add(key));
  });

  return {
    heard: t => heard.has(lib.trackKey(t)),
    hear: t => keep(heard, HEARD, 400, t),
    banned: t => banned.has(lib.trackKey(t)),
    ban(t) {
      keep(banned, BANNED, 500, t);
      Crystal.services?.taste?.bump(t, -4);
    },
    past: () => [...heard].map(key => { const [title, artist = ""] = key.split("\u0001"); return { title, artist, source: "soundcloud" }; })
  };
})();
