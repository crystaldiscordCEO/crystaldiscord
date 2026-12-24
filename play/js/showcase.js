"use strict";

Crystal.showcase = (() => {
  const { ui, lib, people, plus, player, state, events } = Crystal;
  const { esc, toast } = ui;
  const MOST = 6;
  const CHOICES = 40;
  const FRESH = 60000;
  const PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
  const ADD = '<svg viewBox="0 0 24 24"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>';
  const MORE = '<svg viewBox="0 0 24 24"><circle cx="6" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18" cy="12" r="1.8"/></svg>';

  let known = new Map();
  let missing = false;
  let saving = false;

  const clean = list => (Array.isArray(list) ? list.filter(s => s?.title).slice(0, MOST) : []);
  const songs = id => known.get(id)?.songs || [];
  const mine = () => songs(people.me?.id);
  const same = (s, t) => (s.link ? s.link === t.link : s.title === people.clip(t.title, 120) && s.artist === people.clip(t.artist, 120));
  const placeOf = track => mine().findIndex(s => same(s, track));

  const load = id => {
    const me = Crystal.account;
    const entry = known.get(id) || { songs: [], at: -Infinity, asking: null };
    if (!me || !id || missing || Date.now() - entry.at < FRESH) return entry.asking || Promise.resolve(false);
    known.set(id, entry);
    entry.at = Date.now();
    entry.asking = me.client.rpc("showcase_of", { who: id }).then(({ data, error }) => {
      if (error) throw error;
      const next = clean(data);
      const fresh = JSON.stringify(next) !== JSON.stringify(entry.songs);
      entry.songs = next;
      return fresh;
    }).catch(e => {
      entry.at = -Infinity;
      missing = e.code === "PGRST202";
      console.warn("showcase", e.message);
      return false;
    }).finally(() => { entry.asking = null; });
    return entry.asking;
  };

  const put = async (list, done) => {
    const me = Crystal.account;
    if (!me || saving) return;
    saving = true;
    try {
      const { error } = await me.client.rpc("showcase_save", { list });
      if (error) throw error;
      known.set(me.id, { songs: list, at: Date.now(), asking: null });
      if (done) toast(done);
      events.emit("showcase", me.id);
    } catch (e) {
      const lapsed = e.message === "plus";
      if (lapsed) plus.refresh().catch(() => {});
      toast(lapsed ? "Plus закончился, витрина дождется его" : "Не сохранилось, проверь интернет");
    } finally {
      saving = false;
    }
  };

  const add = async (track, done = "") => {
    if (!plus.need("showcase")) return;
    if (people.pack(track).local) { toast("Эта песня есть только у тебя, друзья ее не услышат"); return; }
    const { id } = people.me;
    await load(id);
    if (!(known.get(id)?.at > 0)) { toast("Витрина не загрузилась, попробуй еще раз"); return; }
    if (placeOf(track) >= 0) { toast("Эта песня уже в витрине"); return; }
    if (mine().length >= MOST) { toast("В витрине уже шесть песен, сначала убери одну"); return; }
    await put([...mine(), people.songOf(track)], done);
  };
  const drop = (i, done = "") => put(mine().filter((_, n) => n !== i), done);

  const choices = (taken = []) => {
    const now = player.current();
    const liked = state.tracks.filter(t => state.liked.has(t.id));
    return [...(now ? [now] : []), ...liked.filter(t => t.id !== now?.id)].filter(t => !people.pack(t).local && !taken.some(s => same(s, t))).slice(0, CHOICES)
      .map(t => ({ track: t, label: t.title, hint: t === now ? "сейчас играет" : t.artist, own: true, ownHint: t !== now }));
  };
  const pick = (anchor, title, taken, run) => {
    const list = choices(taken);
    if (!list.length) { toast("Включи песню или поставь лайк, и она появится здесь"); return; }
    ui.popover(anchor, list.map(({ track, ...line }) => ({ ...line, run: () => run(track) })), title);
  };

  const choose = (anchor, i) => {
    if (!plus.need("showcase")) return;
    const list = mine();
    const song = list[i];
    if (!song) { pick(anchor, "В витрину", list, track => add(track)); return; }
    const swap = track => put(list.map((s, n) => (n === i ? people.songOf(track) : s)));
    ui.popover(anchor, [
      ...(i ? [{ label: "Поставить первой", run: () => put([song, ...list.filter(s => s !== song)]) }] : []),
      { label: "Заменить", run: () => setTimeout(() => pick(anchor, "Вместо нее", list, swap)) },
      { label: "Убрать", run: () => drop(i) }
    ], song.title, { own: true });
  };

  const offer = track => {
    if (missing || !people.me || !plus.active() || people.pack(track).local) return [];
    const at = placeOf(track);
    return [{ label: "Витрина профиля", hint: at < 0 ? "" : "✓", active: at >= 0, run: () => (at < 0 ? add(track, "Песня в витрине") : drop(at, "Убрал из витрины")) }];
  };

  const tile = (s, what, icon) => {
    const art = people.safeUrl(s.art);
    const [title, artist] = [s.title, s.artist].map(x => people.clip(x, 120));
    return `<button class="case-song" ${what} title="${esc(`${Crystal.lang.own(`${title}, ${artist}`)} · ${ui.sourceName(s)}`)}"><span class="pro-cover" style="background:${lib.coverFor((s.album || "") + s.artist).css}">${art ? `<img src="${esc(CRYSTALFY_ART(art, "tile"))}" alt="" loading="lazy">` : ""}${icon}</span><b translate="no">${esc(title)}</b><small translate="no">${esc(artist)}</small></button>`;
  };
  const view = id => {
    const list = id === people.me?.id && !plus.active() ? [] : songs(id);
    return list.length ? `<h4>Витрина</h4><div class="case-songs">${list.map((s, i) => tile(s, `data-case-song="${i}" data-case-of="${esc(id)}"`, PLAY)).join("")}</div>` : "";
  };
  const slots = () => {
    if (missing || !people.me) return "";
    const list = mine();
    const blank = i => `<button class="case-song blank" data-case-slot="${i}" title="Добавить песню" aria-label="Добавить песню"><span class="pro-cover">${ADD}</span></button>`;
    return `<div class="case-songs">${Array.from({ length: MOST }, (_, i) => (list[i] ? tile(list[i], `data-case-slot="${i}"`, MORE) : blank(i))).join("")}</div>`;
  };

  document.addEventListener("click", e => {
    const song = e.target.closest("[data-case-song]");
    if (song) player.playList(songs(song.dataset.caseOf).map(people.unpack), +song.dataset.caseSong);
  });
  events.on("account", me => {
    known = new Map();
    if (me && plus.active()) load(me.id);
  });

  plus.addFeature({
    id: "showcase",
    title: "Витрина любимых песен",
    text: "Шесть обложек в твоем профиле. Друг нажимает на любую, и песня играет.",
    picture: () => `<span class="plus-case">${["aurora", "lava", "space", "neon", "silk", "ink"].map(id => `<img src="assets/scenes/${id}.webp" alt="">`).join("")}</span>`,
    open: () => Crystal.profile.edit("main")
  });

  return { songs, load, view, slots, choose, add, offer, pick };
})();
