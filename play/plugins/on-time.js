Crystal.plugin({
  id: "on-time",
  name: "Музыка на время",
  icon: "⏰",
  description: "Скажи, сколько у тебя минут или к какому часу надо закончить, и плеер соберет любимые песни ровно под это время. Удобно в дорогу, на тренировку или перед сном",
  tags: ["Удобство"],
  defaultEnabled: true,
  start(api) {
    const { esc } = api.ui;
    const { norm, lead } = Crystal.artists;
    const SOURCE = "on-time";
    const MINUTES = [15, 30, 45, 60];
    const LONGEST = 5 * 3600;
    const SHORT = 60;
    const LONG = 480;
    const GAP = 1;
    const TAIL = 540;
    const EXACT = 3;
    const DRIFT = 10;
    const LAST = 45;
    const TRIES = 10;
    const WIDE = 220;
    const ENOUGH = 30;
    const FRIENDS = 8;
    const SETTLE = 1500;
    let plan = null;
    let busy = false;
    let timer = 0;

    const lengthOf = t => (Crystal.services?.edges?.length(t) || t.duration) + GAP;
    const speed = () => api.audio.playbackRate || 1;
    const endOf = t => Crystal.services?.edges?.end(t) || api.audio.duration || t.duration;
    const whoOf = t => norm(lead(t.artist));
    const total = list => list.reduce((sum, t) => sum + lengthOf(t), 0);
    const fits = t => t && !t.preview && !t.needsMatch && t.duration >= SHORT && t.duration <= LONG && !Crystal.picks.banned(t);
    const once = list => { const seen = new Set(); return list.filter(t => { const key = api.lib.trackKey(t); return !seen.has(key) && seen.add(key); }); };
    const mixed = list => list.map(t => [Math.random(), t]).sort((a, b) => a[0] - b[0]).map(([, t]) => t);

    const apart = list => {
      const left = [...list];
      const out = [];
      while (left.length) {
        const at = left.findIndex(t => !out.length || whoOf(t) !== whoOf(out.at(-1)));
        out.push(...left.splice(Math.max(0, at), 1));
      }
      return out;
    };

    const closing = (songs, seconds) => {
      const line = songs.slice(0, WIDE).map(t => ({ t, n: lengthOf(t) })).sort((a, b) => a.n - b.n);
      let best = { off: Math.abs(seconds), list: [] };
      const look = (list, sum) => { const off = Math.abs(seconds - sum); if (off < best.off) best = { off, list }; };
      const pair = (skip, base, more) => {
        let i = 0;
        let j = line.length - 1;
        while (i < j) {
          if (i === skip) { i++; continue; }
          if (j === skip) { j--; continue; }
          const sum = base + line[i].n + line[j].n;
          look([...more, line[i].t, line[j].t], sum);
          sum < seconds ? i++ : j--;
        }
      };
      line.forEach(x => look([x.t], x.n));
      pair(-1, 0, []);
      for (let k = 0; k < line.length && best.off > EXACT; k++) pair(k, line[k].n, [line[k].t]);
      return best;
    };

    const fit = (pool, seconds) => {
      let best = null;
      for (let i = 0; i < TRIES && !(best?.off <= EXACT); i++) {
        const rest = mixed(pool);
        const start = [];
        let left = seconds;
        while (rest.length && left > TAIL) { const t = rest.shift(); start.push(t); left -= lengthOf(t); }
        const end = closing(rest, left);
        if (!best || end.off < best.off) best = { off: end.off, list: [...start, ...end.list] };
      }
      return { off: best.off, list: apart(best.list) };
    };

    const own = () => once([
      ...api.state.tracks.filter(api.player.isLiked),
      ...api.lib.playlists().filter(p => p.mine).flatMap(p => api.lib.tracksFor(p.id)),
      ...api.state.tracks
    ].filter(fits));

    const wider = async () => {
      const taste = Crystal.services?.taste;
      const profile = taste?.profile() || {};
      const names = [...taste?.top(profile.artists, FRIENDS).map(([name]) => name) || [], ...(taste?.top(profile.genres, 2) || []).flatMap(([id]) => taste.byId[id]?.artists || [])];
      const found = await Promise.all([...new Set(names)].slice(0, FRIENDS).map(name => api.lib.searchIn("soundcloud", name)
        .then(list => list.filter(t => whoOf(t) === norm(name)).slice(0, 15), () => [])));
      return found.flat().map(t => api.lib.makeTrack({ ...t, provider: t.provider || "soundcloud" })).filter(fits);
    };

    const clock = at => new Date(at).toLocaleTimeString(Crystal.lang.locale, { hour: "2-digit", minute: "2-digit" });
    const ours = () => !!plan && api.player.queue().source === SOURCE;

    const begin = async seconds => {
      if (busy) return;
      busy = true;
      paint();
      try {
        const at = Date.now() + seconds * 1000;
        let pool = own();
        if (pool.length < ENOUGH || total(pool) < seconds * speed() * 1.5) pool = once([...pool, ...await wider()]);
        const left = (at - Date.now()) / 1000 * speed();
        const { list } = fit(pool, left);
        if (!list.length || total(list) < left - TAIL) {
          api.ui.toast("Не хватает песен на это время. Лайкни побольше и попробуй еще раз");
          return;
        }
        plan = { at, pool, used: new Set() };
        await api.player.playList(list, 0, { source: SOURCE, mix: "off", once: true });
        api.ui.toast(`Музыка закончится в ${clock(at)}`);
      } finally {
        busy = false;
        paint();
      }
    };

    const adjust = () => {
      if (!ours()) return;
      const { ids, index } = api.player.queue();
      const now = api.player.current();
      if (!now) return;
      const ahead = ids.slice(index + 1).map(id => api.lib.byId(id)).filter(Boolean);
      const passed = new Set(ids.slice(0, index + 1));
      passed.forEach(id => plan.used.add(id));
      const left = (plan.at - Date.now()) / 1000 * speed() - Math.max(0, endOf(now) + GAP - api.audio.currentTime);
      if (Math.abs(total(ahead) - left) <= DRIFT) return;
      if (left < LAST) { if (ahead.length) api.player.arrange([]); return; }
      const kept = [];
      for (const t of ahead) { if (total(kept) + lengthOf(t) > left - TAIL) break; kept.push(t); }
      const busyIds = new Set(kept.map(t => t.id));
      const fresh = plan.pool.filter(t => !plan.used.has(t.id) && !busyIds.has(t.id));
      const end = fit(fresh, left - total(kept));
      if (Math.abs(total([...kept, ...end.list]) - left) >= Math.abs(total(ahead) - left)) return;
      const list = [...kept, ...end.list];
      api.player.arrange(list.map(t => t.id), end.list);
    };
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => { adjust(); paint(); }, SETTLE); };

    const secondsTill = value => {
      const [h, m] = value.split(":").map(Number);
      if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
      const goal = new Date();
      goal.setHours(h, m, 0, 0);
      if (goal <= Date.now()) goal.setDate(goal.getDate() + 1);
      return (goal - Date.now()) / 1000;
    };

    api.ui.css(`.on-time { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px; margin: 10px 0 4px; padding: 14px 18px; border-radius: 20px; border: 1px solid var(--line); background: var(--surface); }
      .on-time > span { flex: 1 1 220px; min-width: 0; }
      .on-time b { display: block; font-size: 15px; }
      .on-time small { color: var(--muted); font-size: 13px; }
      .on-time div { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
      .on-time form { display: flex; align-items: center; gap: 6px; }
      .on-time input { width: 94px; padding: 6px 10px; border-radius: 999px; border: 1px solid var(--line); background: var(--surface); color: var(--text); font: inherit; font-size: 13px; color-scheme: dark; }
      body.pale .on-time input { color-scheme: light; }
      .on-time.busy { opacity: .6; pointer-events: none; }`);

    const card = document.createElement("section");
    card.className = "on-time";
    let shown = "";
    const paint = () => {
      const on = ours();
      const minutes = on ? Math.max(0, Math.round((plan.at - Date.now()) / 60000)) : 0;
      const face = busy ? "busy" : on ? `on|${minutes}|${plan.at}` : "off";
      card.classList.toggle("busy", busy);
      if (face === shown || busy && shown) return;
      shown = face;
      card.innerHTML = on
        ? `<span><b>Музыка закончится в ${esc(clock(plan.at))}</b><small>Осталось ${minutes} мин. Пропустишь песню, и плеер подберет другие под это же время</small></span><div><button class="chip" data-on>Играть дальше без остановки</button></div>`
        : `<span><b>Музыка на время</b><small>Любимые песни закончатся ровно, когда нужно</small></span><div>${MINUTES.map(n => `<button class="chip" data-min="${n}">${n} мин</button>`).join("")}<form><input type="time" aria-label="К какому часу закончить" required><button class="chip">К этому часу</button></form></div>`;
    };
    card.addEventListener("click", e => {
      const chosen = e.target.closest("[data-min]");
      if (chosen) begin(chosen.dataset.min * 60);
      if (!e.target.closest("[data-on]") || !plan) return;
      const { ids } = api.player.queue();
      const more = mixed(plan.pool.filter(t => !ids.includes(t.id)));
      plan = null;
      api.player.enqueue(apart(more));
      api.ui.toast("Музыка не остановится");
      paint();
    });
    card.addEventListener("submit", e => {
      e.preventDefault();
      const seconds = secondsTill(card.querySelector("input").value);
      if (seconds > LONGEST) api.ui.toast("Слишком далеко, можно не больше пяти часов");
      else if (seconds < SHORT * 3) api.ui.toast("Слишком близко, нужно хотя бы три минуты");
      else begin(seconds);
    });

    const place = () => {
      const top = api.ui.$("#homeTop");
      if (!top) return;
      const wave = top.querySelector(".wave-hero");
      wave ? wave.after(card) : top.prepend(card);
      paint();
    };
    api.on("home", place);
    api.on("trackchange", () => { if (plan && !ours()) plan = null; soon(); paint(); });
    api.on("play", soon);
    api.on("ended", () => {
      const { ids, index } = api.player.queue();
      if (!ours() || index < ids.length - 1) return;
      plan = null;
      paint();
    });
    api.interval(paint, 15000);
    api.onDispose(() => { clearTimeout(timer); card.remove(); });
    MINUTES.forEach(n => api.ui.addCommand({ title: `Музыка на ${n} мин`, run: () => begin(n * 60) }));
    Crystal.services = Crystal.services || {};
    Crystal.services.onTime = { fit, begin };
    api.onDispose(() => { delete Crystal.services.onTime; });
    if (api.state.view === "home") place();
  }
});
