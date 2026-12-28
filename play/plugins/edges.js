Crystal.plugin({
  id: "edges",
  name: "Сразу к музыке",
  icon: "✂️",
  description: "Замечает, если ты дважды перемотал одно и то же вступление или ушел с песни на одном и том же месте, и предлагает запомнить. Дальше песня сама начинается и заканчивается там, где нравится тебе",
  tags: ["Удобство"],
  defaultEnabled: true,
  start(api) {
    const { fmt } = api.ui;
    const KEPT = 500;
    const TWICE = 2;
    const CLOSE = 6;
    const JUMP = 2.5;
    const FASTEST = 2.1;
    const CALM = 5000;
    const HUSH = 4000;
    const EARLY = 3;
    const INTRO = { from: 60, least: 6, most: 180, share: .4 };
    const OUTRO = { least: 8, most: 90, share: .6 };
    const wrap = api.ui.$("#waveWrap");
    const cuts = [0, 1].map(() => api.ui.element('<div class="edge-cut" hidden></div>', wrap));
    api.ui.css(".edge-cut { position: absolute; top: 0; bottom: 0; pointer-events: none; background: repeating-linear-gradient(115deg, transparent 0 4px, color-mix(in srgb, var(--muted) 34%, transparent) 4px 5px); border-radius: 4px; }");

    let edges = api.storage.get("songs", {});
    let habits = api.storage.get("habits", {});
    let play = null;
    let first = true;
    api.storage.watch("songs", next => { edges = next || {}; draw(); });

    const guest = () => Crystal.services?.rooms?.guest() || !!play?.t.preview;
    const keyOf = t => (t.engine && t.ref ? `${t.engine}|${t.ref}` : t.id);
    const newest = box => Object.fromEntries(Object.entries(box).sort((a, b) => b[1].at - a[1].at).slice(0, KEPT));
    const edgeOf = t => (t && edges[keyOf(t)]) || null;
    const lengthNow = t => api.audio.duration || t.duration || 0;

    const draw = () => {
      const t = api.player.current();
      const edge = edgeOf(t);
      const length = t ? lengthNow(t) : 0;
      const put = (el, from, to) => {
        el.hidden = !(length && to > from);
        if (el.hidden) return;
        el.style.left = `${from / length * 100}%`;
        el.style.width = `${(to - from) / length * 100}%`;
      };
      put(cuts[0], 0, edge?.start || 0);
      put(cuts[1], edge?.end || length, length);
    };

    const set = (t, change) => {
      const key = keyOf(t);
      const next = { ...edges[key], ...change, at: Date.now() };
      if (next.start && next.end && next.end < next.start + 20) { api.ui.toast("Между началом и концом слишком мало"); return false; }
      edges = newest({ ...edges, [key]: next });
      if (!next.start && !next.end) delete edges[key];
      delete habits[key];
      api.storage.set("songs", edges);
      api.storage.set("habits", habits);
      draw();
      return true;
    };

    const learn = (t, side, at) => {
      const key = keyOf(t);
      if (edges[key]?.[side]) return;
      const habit = { start: [], end: [], ...habits[key], at: Date.now() };
      const same = habit[side].filter(x => Math.abs(x - at) <= CLOSE);
      habit[side] = [...habit[side], at].slice(-4);
      habits = newest({ ...habits, [key]: habit });
      if (same.length + 1 >= TWICE && !habit.asked?.includes(side)) {
        habit.asked = [...habit.asked || [], side];
        const spot = side === "start" ? Math.max(0, Math.min(...same, at)) : Math.max(...same, at);
        const text = side === "start" ? `Всегда начинать «${t.title}» с ${fmt(spot)}?` : `Всегда заканчивать «${t.title}» на ${fmt(spot)}?`;
        api.ui.toast(text, "", { label: "Да", run: () => { if (set(t, { [side]: spot })) api.ui.toast("Запомнил"); } });
      }
      api.storage.set("habits", habits);
    };

    const fresh = t => ({ t, last: null, wall: 0, landed: null, open: !first, armed: !first, quiet: 0, over: false, ended: false });
    const jump = goal => {
      play.quiet = Date.now() + HUSH;
      play.last = null;
      api.player.seek(goal);
    };

    const leave = () => {
      if (!play || play.ended || play.last === null || guest()) return;
      const { t, last, length } = play;
      if (length && last > length * OUTRO.share && length - last > OUTRO.least && length - last < OUTRO.most) learn(t, "end", Math.round(last));
    };

    api.on("trackchange", t => {
      leave();
      play = fresh(t);
      first = false;
      draw();
    });
    api.on("matched", t => { if (t === play?.t) draw(); });
    api.on("ended", () => { if (play) play = { ...fresh(play.t), ended: true }; });

    api.on("time", now => {
      const t = api.player.current();
      if (!play || !t || play.t.id !== t.id) return;
      const length = api.audio.duration;
      if (!length) return;
      const wall = Date.now();
      if (play.length !== length) { play.length = length; draw(); }
      const edge = edgeOf(t);
      if (play.armed) {
        play.armed = false;
        play.ended = false;
        if (edge?.start && !guest() && now < EARLY && api.audio.currentTime < EARLY && edge.start < length - 20) { jump(edge.start); return; }
      }
      if (edge?.end && !guest() && !play.over && now >= edge.end && now < edge.end + EARLY && edge.end < length - 1) {
        play.over = true;
        play.ended = true;
        jump(length - .4);
        return;
      }
      const { last } = play;
      const passed = (wall - play.wall) / 1000;
      play.last = now;
      play.wall = wall;
      if (last === null || wall < play.quiet || guest()) return;
      const step = now - last;
      if (step - passed * FASTEST > JUMP) {
        if (play.open && last < INTRO.from || play.landed) play.landed = { at: now, wall };
      } else if (step < -1) {
        if (play.landed) play.landed = now > INTRO.least ? { at: now, wall } : null;
      } else if (play.landed && wall - play.landed.wall > CALM) {
        const { at } = play.landed;
        play.landed = null;
        play.open = false;
        if (at >= INTRO.least && at <= Math.min(INTRO.most, length * INTRO.share)) learn(t, "start", Math.round(at));
      }
    });

    const button = api.ui.addPlayerButton({
      title: "Начало и конец песни",
      icon: '<svg viewBox="0 0 24 24"><path d="M4 4h2v16H4zm14 0h2v16h-2zM8 11h5V8l4 4-4 4v-3H8z"/></svg>',
      onClick: b => {
        const t = api.player.current();
        const length = api.audio.duration;
        if (!t || !length) { api.ui.toast("Сначала включи песню"); return; }
        const now = Math.round(api.audio.currentTime);
        const edge = edgeOf(t);
        api.ui.popover(b, [
          { label: "Начинать отсюда", hint: fmt(now), active: !!edge?.start, run: () => { if (now < length - 20 && set(t, { start: now })) api.ui.toast(`Теперь песня начинается с ${fmt(now)}`); } },
          { label: "Заканчивать здесь", hint: fmt(now), active: !!edge?.end, run: () => { if (now > 20 && set(t, { end: now })) { play.over = true; api.ui.toast(`Теперь песня заканчивается на ${fmt(now)}`); } } },
          ...(edge ? [{ label: "Играть целиком", hint: `${fmt(edge.start || 0)} - ${fmt(edge.end || length)}`, run: () => { set(t, { start: 0, end: 0 }); api.ui.toast("Песня снова играет целиком"); } }] : [])
        ], "Начало и конец песни");
      }
    });
    button.classList.add("edge-button");

    Crystal.services = Crystal.services || {};
    Crystal.services.edges = {
      end: t => edgeOf(t)?.end || 0,
      length: t => { const edge = edgeOf(t); return edge ? (edge.end || t.duration || 0) - (edge.start || 0) : t.duration || 0; }
    };
    api.onDispose(() => { delete Crystal.services.edges; });
  }
});
