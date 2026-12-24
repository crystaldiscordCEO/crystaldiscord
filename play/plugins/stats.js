Crystal.plugin({
  id: "stats",
  name: "Статистика прослушиваний",
  icon: "📊",
  description: "Считает, сколько ты слушаешь: топ треков и артистов, минуты за неделю, серия дней подряд. Добавляет плейлист «На повторе». Все хранится только у тебя",
  inspired: "Spicetify Stats и Spotify Wrapped",
  tags: ["Интерфейс"],
  defaultEnabled: true,
  start(api) {
    const { esc } = api.ui;
    let data = api.storage.get("data", { tracks: {}, artists: {}, days: {} });
    api.storage.watch("data", next => { data = next; dirty = false; });
    [["Неоновый дождь", "Crystal Waves"], ["Северное сияние", "Aurora Kid"], ["Полночный экспресс", "Synth Rider"], ["Кристальная пыль", "Lumen"]].forEach(([title, artist]) => {
      const key = api.lib.trackKey({ title, artist });
      const old = data.tracks[key];
      if (!old) return;
      delete data.tracks[key];
      data.artists[artist] = (data.artists[artist] || 0) - old.sec;
      if (data.artists[artist] < 1) delete data.artists[artist];
    });
    let last = null;
    let dirty = false;

    const two = n => String(n).padStart(2, "0");
    const day = (d = new Date()) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

    const squeeze = m => {
      const best = (list, n, weight) => Object.fromEntries(Object.entries(list).sort((a, b) => weight(b[1]) - weight(a[1])).slice(0, n));
      m.songs = m.songs || Object.keys(m.tracks).length;
      m.people = m.people || Object.keys(m.artists).length;
      m.tracks = best(m.tracks, 40, v => v[0]);
      m.artists = best(m.artists, 20, v => v);
    };
    const month = () => {
      const id = day().slice(0, 7);
      if (data.months?.[id]) return data.months[id];
      const first = !data.months;
      data.months ||= {};
      Object.values(data.months).forEach(squeeze);
      const made = data.months[id] = { sec: 0, plays: 0, tracks: {}, artists: {}, hours: Array(24).fill(0) };
      const days = Object.keys(data.days);
      if (first && days.length && days.every(d => d.startsWith(id))) {
        made.sec = Object.values(data.days).reduce((a, b) => a + b, 0);
        made.artists = { ...data.artists };
        Object.entries(data.tracks).forEach(([k, r]) => { made.tracks[k] = [r.sec, r.plays]; made.plays += r.plays; });
      }
      return made;
    };
    month();

    api.on("time", now => {
      const t = api.player.current();
      if (!t || api.audio.paused) { last = now; return; }
      const delta = last === null ? 0 : now - last;
      last = now;
      if (delta <= 0 || delta > 2) return;
      const k = api.lib.trackKey(t);
      const m = month();
      (m.tracks[k] ||= [0, 0])[0] += delta;
      m.artists[t.artist] = (m.artists[t.artist] || 0) + delta;
      m.hours[new Date().getHours()] += delta;
      m.sec += delta;
      const rec = data.tracks[k] ||= { title: t.title, artist: t.artist, sec: 0, plays: 0 };
      rec.sec += delta;
      data.artists[t.artist] = (data.artists[t.artist] || 0) + delta;
      data.days[day()] = (data.days[day()] || 0) + delta;
      dirty = true;
    });
    api.on("trackchange", t => {
      last = null;
      const k = api.lib.trackKey(t);
      const m = month();
      (m.tracks[k] ||= [0, 0])[1]++;
      m.plays++;
      const rec = data.tracks[k] ||= { title: t.title, artist: t.artist, sec: 0, plays: 0 };
      rec.plays++;
      rec.at = Date.now();
      dirty = true;
    });
    const save = () => { if (dirty) { api.storage.set("data", data); dirty = false; } };
    api.interval(save, 10000);
    api.on("flush", save);
    api.onDispose(save);

    const streak = () => {
      let n = 0;
      const d = new Date();
      while (data.days[day(d)] > 30) { n++; d.setDate(d.getDate() - 1); }
      return n;
    };

    const top = () => Object.values(data.tracks).sort((a, b) => b.sec - a.sec);

    api.ui.addPlaylist({
      id: "on-repeat",
      name: "На повторе",
      color: "linear-gradient(135deg, #ff6b6b, #f7b733)",
      tracks: () => top().slice(0, 10).map(r => api.state.tracks.find(t => t.title === r.title && t.artist === r.artist)).filter(Boolean)
    });

    api.ui.addPage({
      id: "stats",
      title: "Статистика",
      icon: '<svg viewBox="0 0 24 24"><path d="M4 20V10h3v10zm6.5 0V4h3v16zM17 20v-7h3v7z"/></svg>',
      render(view) {
        save();
        const total = Object.values(data.days).reduce((a, b) => a + b, 0);
        const tracks = top().slice(0, 8);
        const maxT = tracks[0]?.sec || 1;
        const artists = Object.entries(data.artists).sort((a, b) => b[1] - a[1]).slice(0, 6);
        const maxA = artists[0]?.[1] || 1;
        const week = [...Array(7)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); return { label: d.toLocaleDateString(Crystal.lang.locale, { weekday: "short" }), v: data.days[day(d)] || 0 }; });
        const maxW = Math.max(60, ...week.map(w => w.v));
        const bar = (v, max) => `<div class="bar"><i style="width:${(v / max) * 100}%"></i></div>`;
        view.innerHTML = `<div class="stat-head"><div><h1>Статистика</h1><div class="sub">Считается на этом устройстве</div></div><button class="btn" data-recap>Итоги месяца</button></div>
          <div class="stat-cards">
            <div class="stat on"><small>Минут прослушано</small><b>${total < 600 ? (total / 60).toFixed(1) : Math.round(total / 60)}</b></div>
            <div class="stat"><small>Разных треков</small><b>${Object.keys(data.tracks).length}</b></div>
            <div class="stat"><small>Дней подряд</small><b>${streak()} 🔥</b></div>
          </div>
          <h3>Эта неделя</h3>
          <div style="display:flex;gap:10px;align-items:flex-end;height:140px;background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:16px">
            ${week.map(w => `<div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end"><div style="width:100%;max-width:38px;border-radius:8px;background:linear-gradient(180deg,var(--accent),color-mix(in srgb,var(--accent) 30%,transparent));height:${Math.max(4, (w.v / maxW) * 100)}%"></div><small style="color:var(--muted)">${w.label}</small></div>`).join("")}
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
            <div><h3>Топ треков</h3>${tracks.map((t, i) => `<div class="stat" style="margin-bottom:8px;padding:12px 14px"><small>${i + 1}. ${esc(t.artist)} · ${Math.round(t.sec / 60)} мин</small><b style="font-size:15px;margin-top:2px" translate="no">${esc(t.title)}</b>${bar(t.sec, maxT)}</div>`).join("") || '<div class="empty">Послушай что-нибудь</div>'}</div>
            <div><h3>Топ артистов</h3>${artists.map(([a, s], i) => `<div class="stat" style="margin-bottom:8px;padding:12px 14px"><small>${i + 1}. ${Math.round(s / 60)} мин</small><b style="font-size:15px;margin-top:2px" translate="no">${esc(a)}</b>${bar(s, maxA)}</div>`).join("") || '<div class="empty">Пока пусто</div>'}</div>
          </div>`;
        view.querySelector("[data-recap]").onclick = () => api.ui.navigate("page", "recap");
      }
    });
  }
});
