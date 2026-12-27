"use strict";

Crystal.shared = (() => {
  const { store, registry, events, ui, people, player, state, explore, lang } = Crystal;
  const { esc, toast } = ui;
  const LEAST = 3;
  const MOST = 200;
  const HEARD = 30;
  const FRESH = 5 * 60 * 1000;
  const LOOK = 15000;
  const ENTRY = 15000;
  const KEPT = ["playlists", "plugin.playlist-import.playlists"];
  const SENT = "sharedSent";
  const GLOBE = '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm6.9 8h-3a14 14 0 0 0-1.3-5.2A7 7 0 0 1 18.9 11zM12 5c.8 1 1.7 3.1 1.9 6h-3.8c.2-2.9 1.1-5 1.9-6zM9.4 5.8A14 14 0 0 0 8.1 11h-3a7 7 0 0 1 4.3-5.2zM5.1 13h3c.1 2 .6 3.8 1.3 5.2A7 7 0 0 1 5.1 13zm6.9 6c-.8-1-1.7-3.1-1.9-6h3.8c-.2 2.9-1.1 5-1.9 6zm2.6-.8c.7-1.4 1.2-3.2 1.3-5.2h3a7 7 0 0 1-4.3 5.2z"/></svg>';

  let mine = new Map();
  let missing = false;
  let turn = Promise.resolve();
  let checking = false;
  let best = { at: -Infinity, job: null, cards: null };
  let now = null;
  let clock = null;
  const sent = store.get(SENT, {});
  const opened = new Map();

  const songs = n => explore.plural(n, "трек", "трека", "треков");
  const plays = n => explore.plural(n, "прослушивание", "прослушивания", "прослушиваний");

  const call = async (name, args) => {
    const me = Crystal.account;
    if (!me) throw new Error("account");
    const { data, error } = await me.client.rpc(name, args);
    if (Crystal.account?.id !== me.id) throw new Error("account");
    if (!error) return data;
    if (error.code === "PGRST202") missing = true;
    throw error;
  };
  const quietly = job => job.catch(e => console.warn("[shared]", e.message));
  const inTurn = run => (turn = turn.then(run, run));

  const songOf = t => {
    const song = people.songOf(t);
    return t.preview || t.needsMatch ? { ...song, src: null, engine: null, ref: null, needsMatch: true, duration: Math.round(t.full || (t.preview ? 0 : t.duration) || 0) } : song;
  };
  const pack = list => {
    const out = [];
    for (const t of list) {
      if (out.length === MOST) break;
      if (t.title && !people.pack(t).local) out.push(songOf(t));
    }
    return out;
  };
  const signOf = (name, list) => [...JSON.stringify([name, list.map(s => [s.title, s.artist])])].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619), 2166136261);
  const note = (id, sign) => {
    if (sign === undefined) delete sent[id];
    else sent[id] = sign;
    store.set(SENT, sent);
  };
  const forget = () => { best = { at: -Infinity, job: null, cards: null }; };

  const save = async (id, name, list) => {
    await call("shared_save", { place: id, title: people.clip(name, 80), list });
    note(id, signOf(name, list));
    forget();
  };
  const drop = async id => {
    await call("shared_drop", { place: id });
    mine.delete(id);
    note(id);
    forget();
  };
  const redraw = () => { if (state.view === "playlist") ui.render(); };

  const can = p => !!p?.edit && !p.smart && /^[\w-]{1,60}$/.test(p.id);
  const button = id => {
    if (missing || !can(registry.playlists.get(id))) return "";
    const open = mine.has(id);
    return `<button class="btn ghost ${open ? "on" : ""}" data-share-list="${esc(id)}" aria-pressed="${open}">${GLOBE}${open ? "Виден всем" : "Показать всем"}</button>${open ? `<span class="share-plays">${plays(mine.get(id))}</span>` : ""}`;
  };

  const toggle = async btn => {
    const id = btn.dataset.shareList;
    const p = registry.playlists.get(id);
    if (!p) return;
    if (!Crystal.account) {
      toast("Войди в аккаунт, чтобы показать плейлист всем");
      ui.navigate("page", "account");
      return;
    }
    const open = mine.has(id);
    const list = pack(p.tracks());
    if (!open && list.length < LEAST) { toast("Для общего плейлиста нужно хотя бы три песни"); return; }
    if (!ui.confirmInline(btn, open ? "Плейлист пропадет у всех вместе с прослушиваниями. Нажми еще раз, чтобы скрыть" : "Плейлист увидят все слушатели, рядом будет твой ник. Нажми еще раз, чтобы показать")) return;
    btn.disabled = true;
    try {
      await inTurn(async () => {
        if (open) { await drop(id); return; }
        await save(id, p.name, list);
        mine.set(id, 0);
      });
      toast(open ? "Плейлист снова видишь только ты" : `Готово, плейлист видят все: ${songs(list.length)}`);
    } catch (e) {
      toast(e.message === "many" ? "Можно показать не больше 20 плейлистов" : "Не получилось, проверь интернет");
    } finally {
      btn.disabled = false;
      redraw();
    }
  };

  const gone = id => !KEPT.some(key => (store.raw(key) || "").includes(JSON.stringify(id)));

  const check = async () => {
    for (const id of [...mine.keys()]) {
      const p = registry.playlists.get(id);
      if (!p) {
        if (id in sent && gone(id)) await drop(id);
        continue;
      }
      const list = pack(p.tracks());
      const sign = signOf(p.name, list);
      if (!(id in sent)) note(id, sign);
      if (sent[id] === sign) continue;
      if (list.length >= LEAST) { await save(id, p.name, list); continue; }
      await drop(id);
      toast(`В «${lang.own(p.name)}» меньше трех песен, теперь его видишь только ты`);
      redraw();
    }
  };
  const follow = async () => {
    if (checking || !Crystal.account || !mine.size) return;
    checking = true;
    await quietly(inTurn(check));
    checking = false;
  };

  const cardOf = l => ({ type: "shared", id: l.id, title: l.name, sub: `${lang.own(l.author)} · ${l.plays ? plays(l.plays) : songs(l.size)}`, art: "", arts: (Array.isArray(l.arts) ? l.arts : []).map(people.safeUrl).filter(Boolean) });

  const ready = () => !missing && !!Crystal.account;
  const entered = () => new Promise(done => {
    if (Crystal.account || !store.raw("auth")) { done(); return; }
    const off = events.on("account", () => { off(); done(); });
    setTimeout(done, ENTRY);
  });

  const top = async () => {
    await entered();
    if (!ready()) return [];
    if (Date.now() - best.at >= FRESH) {
      const next = { at: Date.now(), cards: null };
      next.job = call("shared_top", { most: 20 }).then(list => (next.cards = list.map(cardOf)));
      next.job.catch(() => { if (best === next) forget(); });
      best = next;
    }
    return best.job;
  };
  const known = () => (ready() && Date.now() - best.at < FRESH ? best.cards : null);

  const open = async id => {
    if (!Crystal.account) throw new Error("Войди в аккаунт, чтобы слушать плейлисты других");
    const [list] = await call("shared_open", { which: id });
    if (!list) throw new Error("Автор больше не показывает этот плейлист");
    const tracks = list.songs.filter(s => s?.title).map(people.unpack);
    opened.delete(id);
    opened.set(id, new Set(tracks.map(t => t.id)));
    const arts = [...new Set(tracks.map(t => t.art).filter(Boolean))].slice(0, 4);
    return { info: { title: list.name, art: arts[0] || "", arts, about: `${lang.own(list.author)} · ${songs(tracks.length)}${list.plays ? ` · ${plays(list.plays)}` : ""}` }, tracks, albums: [], artists: [] };
  };

  explore.addPlace("shared", { name: "Плейлист слушателя", open });

  events.on("list", () => {
    const ids = new Set(state.queue);
    const from = [...opened].findLast(([, inside]) => inside.size === ids.size && [...ids].every(id => inside.has(id)));
    now = from ? { id: from[0], inside: from[1], heard: 0 } : null;
  });
  events.on("trackchange", () => { clock = null; });
  events.on("time", at => {
    const passed = clock === null ? 0 : at - clock;
    clock = at;
    if (!now || passed <= 0 || passed > 2 || !now.inside.has(player.current()?.id)) return;
    now.heard += passed;
    if (now.heard < HEARD) return;
    quietly(call("shared_played", { which: now.id }));
    now = null;
  });

  events.on("account", me => {
    mine = new Map();
    forget();
    if (!me) return;
    quietly(call("shared_mine").then(list => {
      mine = new Map(list.map(l => [l.local, l.plays]));
      follow();
      redraw();
    }));
  });
  setInterval(follow, LOOK);

  document.addEventListener("click", e => {
    const btn = e.target.closest("[data-share-list]");
    if (btn) toggle(btn);
  });

  return { top, known, open, ready, button, follow };
})();
