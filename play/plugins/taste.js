Crystal.plugin({
  id: "taste",
  name: "Мой вкус и рекомендации",
  icon: "🧠",
  description: "При первом запуске спрашивает, что ты любишь, и строит рекомендации на главной. Дальше сам учится: что дослушиваешь и лайкаешь, того становится больше, что пропускаешь, того меньше",
  inspired: "Spotify Daily Mix и Apple Music For You",
  tags: ["Поиск", "Интерфейс"],
  defaultEnabled: true,
  start(api) {
    const { esc } = api.ui;

    const GENRES = [
      { id: "ru-rap", name: "Русский рэп", emoji: "🎤", color: "#d7263d", q: ["русский рэп", "новый русский рэп"], words: ["русский рэп", "russian rap"], artists: ["PHARAOH", "Скриптонит", "Miyagi & Andy Panda", "OG Buda", "Kizaru", "Платина", "MAYOT", "Big Baby Tape", "Boulevard Depo", "Oxxxymiron"] },
      { id: "rap", name: "Хип-хоп", emoji: "🧢", color: "#f46036", q: ["hip hop hits", "rap new"], words: ["hip-hop", "hip hop", "rap", "trap", "рэп"], artists: ["Travis Scott", "Kendrick Lamar", "Drake", "Playboi Carti", "Future", "21 Savage", "Metro Boomin"] },
      { id: "phonk", name: "Фонк", emoji: "🚗", color: "#5b2a86", q: ["phonk", "drift phonk"], words: ["phonk", "фонк"], artists: ["Kordhell", "INTERWORLD", "DVRST", "Pastel Ghost", "Ghostface Playa"] },
      { id: "pop", name: "Поп", emoji: "✨", color: "#e84393", q: ["pop hits", "pop 2026"], words: ["pop", "поп"], artists: ["The Weeknd", "Dua Lipa", "Billie Eilish", "Taylor Swift", "Sabrina Carpenter", "Harry Styles"] },
      { id: "ru-pop", name: "Русский поп", emoji: "💃", color: "#ff7eb6", q: ["русский поп", "хиты русский поп"], words: ["русский поп", "russian pop"], artists: ["Zivert", "Мот", "Artik & Asti", "Ёлка", "Клава Кока", "Jony"] },
      { id: "electronic", name: "Электроника", emoji: "🎛️", color: "#00a8e8", q: ["electronic", "edm"], words: ["electronic", "edm", "dance", "электрон"], artists: ["Daft Punk", "Fred again..", "Skrillex", "Disclosure", "Justice", "Calvin Harris"] },
      { id: "house", name: "Хаус и техно", emoji: "🪩", color: "#3a86ff", q: ["deep house", "techno"], words: ["house", "techno", "tech house", "хаус", "техно"], artists: ["Peggy Gou", "Fisher", "Charlotte de Witte", "Black Coffee", "Bicep"] },
      { id: "lofi", name: "Лоу-фай", emoji: "☕", color: "#8d6e63", q: ["lofi hip hop", "lofi chill"], words: ["lo-fi", "lofi", "chill", "лоу"], artists: ["Nujabes", "Jinsang", "potsu", "idealism", "Kupla"] },
      { id: "rock", name: "Рок", emoji: "🎸", color: "#6a040f", q: ["rock hits", "alternative rock"], words: ["rock", "alternative", "рок"], artists: ["Arctic Monkeys", "Linkin Park", "Nirvana", "Muse", "The Killers", "Кино"] },
      { id: "metal", name: "Метал", emoji: "🤘", color: "#2b2d42", q: ["metal", "metalcore"], words: ["metal", "metalcore", "метал"], artists: ["Metallica", "Bring Me The Horizon", "Slipknot", "System of a Down", "Rammstein"] },
      { id: "rnb", name: "R&B и соул", emoji: "🌙", color: "#9c6644", q: ["r&b", "soul"], words: ["r&b", "rnb", "soul"], artists: ["SZA", "Frank Ocean", "Daniel Caesar", "Brent Faiyaz", "Bruno Mars"] },
      { id: "indie", name: "Инди", emoji: "🌿", color: "#2a9d8f", q: ["indie", "indie pop"], words: ["indie", "инди"], artists: ["Tame Impala", "Mac DeMarco", "Clairo", "Cigarettes After Sex", "Молчат Дома"] },
      { id: "kpop", name: "K-pop", emoji: "💜", color: "#b5179e", q: ["kpop", "k-pop hits"], words: ["k-pop", "kpop"], artists: ["BTS", "BLACKPINK", "Stray Kids", "NewJeans", "aespa"] },
      { id: "jazz", name: "Джаз", emoji: "🎷", color: "#bc6c25", q: ["jazz", "smooth jazz"], words: ["jazz", "джаз"], artists: ["Miles Davis", "Norah Jones", "Chet Baker", "Kamasi Washington"] },
      { id: "classical", name: "Классика", emoji: "🎻", color: "#6c757d", q: ["classical piano", "classical"], words: ["classical", "классик", "piano"], artists: ["Ludovico Einaudi", "Hans Zimmer", "Chopin", "Max Richter"] },
      { id: "hyperpop", name: "Хайперпоп", emoji: "⚡", color: "#38b000", q: ["hyperpop", "digicore"], words: ["hyperpop", "digicore"], artists: ["100 gecs", "Charli xcx", "glaive", "ericdoa", "Пошлая Молли"] }
    ];
    const byId = Object.fromEntries(GENRES.map(g => [g.id, g]));

    let profile = api.storage.get("profile", null);
    const save = () => api.storage.set("profile", profile);

    const top = (obj, n) => Object.entries(obj || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, n);

    const genreOf = t => {
      if (t.tasteGenre) return t.tasteGenre;
      const text = `${t.genre || ""} ${t.album || ""}`.toLowerCase();
      const cyr = /[а-яё]/i.test(t.title + t.artist);
      for (const g of GENRES) if (g.words.some(w => text.includes(w))) {
        if (g.id === "rap" && cyr) return "ru-rap";
        if (g.id === "pop" && cyr) return "ru-pop";
        return g.id;
      }
      for (const g of GENRES) if (g.artists.some(a => a.toLowerCase() === t.artist.toLowerCase())) return g.id;
      return null;
    };

    const bump = (t, amount) => {
      if (!profile || !t) return;
      const before = top(profile.genres, 1)[0]?.[0];
      profile.artists[t.artist] = Math.max(-20, (profile.artists[t.artist] || 0) + amount);
      const g = genreOf(t);
      if (g) profile.genres[g] = Math.max(0, (profile.genres[g] || 0) + amount * 0.6);
      profile.updated = Date.now();
      save();
      const after = top(profile.genres, 1)[0]?.[0];
      if (after && before && after !== before) {
        recCache.clear();
        api.ui.toast(`Твой вкус сместился: теперь больше ${byId[after].name.toLowerCase()}`);
      }
    };

    let listened = 0;
    let lastTime = null;
    let currentTrack = null;
    api.on("time", now => {
      if (api.audio.paused) { lastTime = now; return; }
      const d = lastTime === null ? 0 : now - lastTime;
      lastTime = now;
      if (d > 0 && d < 2) listened += d;
    });
    api.on("trackchange", t => {
      if (currentTrack && currentTrack !== t) {
        if (listened < 15 && !currentTrack.ended) bump(currentTrack, -2);
        else if (listened >= 30) bump(currentTrack, Math.min(6, listened / 30));
      }
      currentTrack = t;
      listened = 0;
      lastTime = null;
    });
    api.on("ended", t => { if (t) { t.ended = true; bump(t, 2); } });
    api.on("like", ({ track, liked }) => bump(track, liked ? 6 : -4));

    const providers = () => [...Crystal.registry.search.values()].filter(p => p.id !== "youtube" && !p.solo && !p.slow?.());
    const recCache = new Map();
    const LS_TTL = 6 * 3600 * 1000;
    const MIN_ROW = 4;

    const norm = s => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
    const isCyrillic = s => /[а-яёіїєґ]/i.test(s);
    const isBy = name => t => {
      if (isCyrillic(name)) return true;
      const wanted = norm(name);
      const raw = String(t.artist || "");
      return norm(raw) === wanted
        || raw.split(/\s*(?:,|&|\/|\bfeat\.?|\bft\.?)\s*/i).some(part => norm(part) === wanted)
        || norm(raw.slice(0, name.length)) === wanted && /^\s*[,&]/.test(raw.slice(name.length));
    };

    const interleave = lists => {
      const out = [];
      const max = Math.max(0, ...lists.map(l => l.length));
      for (let i = 0; i < max; i++) lists.forEach(l => { if (l[i]) out.push(l[i]); });
      return out;
    };

    const find = async (q, { from = providers(), keep = () => true } = {}) => {
      let failed = 0;
      const res = await Promise.all(from.map(p => Promise.resolve().then(() => p.search(q)).then(found => found.filter(keep).slice(0, 10).map(t => ({ ...t, provider: p.id }))).catch(() => { failed++; return []; })));
      const items = interleave(res);
      if (!items.length && failed) throw new Error("Каталог не отвечает");
      return items;
    };

    const genreTracks = async r => {
      const open = providers();
      const jobs = [
        ...r.artists.map(a => find(a, { keep: isBy(a) }).then(list => list.slice(0, 5))),
        ...(open.length ? [find(r.q, { from: open }).then(list => list.slice(0, 5))] : [])
      ];
      const done = await Promise.allSettled(jobs);
      const items = interleave(done.map(d => d.value || []));
      if (items.length >= MIN_ROW) return items;
      return [...items, ...await find(r.q)];
    };

    const rowTracks = r => {
      const key = [r.q, ...(r.artists || [])].join("|");
      if (!recCache.has(key)) recCache.set(key, loadRow(key, r).catch(e => { recCache.delete(key); throw e; }));
      return recCache.get(key);
    };

    const loadRow = async (key, r) => {
      const stored = api.storage.get("rc." + key, null);
      let items;
      if (stored && Date.now() - stored.at < LS_TTL && !stored.items.some(t => t.source === "apple")) items = stored.items;
      else {
        items = r.artists ? await genreTracks(r) : await find(r.q, { keep: isBy(r.q) });
        const seen = new Set();
        items = items.filter(t => { const k = norm(t.artist + " " + t.title); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 14);
        if (items.length >= MIN_ROW) api.storage.set("rc." + key, { at: Date.now(), items });
      }
      return items.map(t => api.lib.makeTrack({ ...t, tasteGenre: r.genre }));
    };

    const rotate = (list, n, seed) => Array.from({ length: Math.min(n, list.length) }, (_, i) => list[(seed + i) % list.length]);

    const rows = () => {
      const out = [];
      const gs = top(profile.genres, 3);
      const as = top(profile.artists, 3);
      const daySeed = new Date().getDate();
      if (gs[0]) { const g = byId[gs[0][0]]; out.push({ title: `${g.emoji} ${g.name} для тебя`, hint: "Твой главный жанр", q: g.q[daySeed % g.q.length], artists: rotate(g.artists, 3, daySeed), genre: g.id }); }
      if (as[0]) out.push({ title: `Потому что ты слушаешь ${as[0][0]}`, hint: "Похожее и лучшее", q: as[0][0], genre: null });
      if (gs[1]) { const g = byId[gs[1][0]]; out.push({ title: `${g.emoji} Микс: ${g.name}`, hint: "Второй любимый жанр", q: g.q[(daySeed + 1) % g.q.length], artists: rotate(g.artists, 3, daySeed), genre: g.id }); }
      if (as[1]) out.push({ title: `Еще от ${as[1][0]}`, hint: "Из твоих артистов", q: as[1][0], genre: null });
      if (gs[0]) {
        const g = byId[gs[0][0]];
        const fresh = g.artists.filter(a => !(a in profile.artists));
        if (fresh.length) { const a = fresh[daySeed % fresh.length]; out.push({ title: `Открытие дня: ${a}`, hint: `Еще не слушал, но в духе ${g.name.toLowerCase()}`, q: a, genre: g.id }); }
      }
      if (gs[2]) { const g = byId[gs[2][0]]; out.push({ title: `${g.emoji} Немного ${g.name.toLowerCase()}`, hint: "Для разнообразия", q: g.q[0], artists: rotate(g.artists, 3, daySeed), genre: g.id }); }
      return out;
    };

    const PLAY = '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5z"/></svg>';
    const lists = new Map();

    const renderHome = el => {
      if (!profile?.done) {
        el.innerHTML = `<div class="rec-row"><div class="empty"><b>Расскажи, что ты любишь</b><br>Подберу музыку под твой вкус<br><br><button class="btn" data-taste-start>Выбрать вкус</button></div></div>`;
        return;
      }
      if (!providers().length) { el.innerHTML = ""; return; }
      const rs = rows();
      el.innerHTML = rs.map((r, i) => `<div class="rec-row"><div class="rec-head"><div><h3>${esc(r.title)}</h3><small>${esc(r.hint)}</small></div>${i === 0 ? '<button class="chip" data-taste-refresh>Обновить</button>' : ""}</div>
        <div class="rec-scroll" data-rec="${i}">${'<div class="rec-skel"></div>'.repeat(6)}</div></div>`).join("");
      rs.forEach(async (r, i) => {
        const tracks = await rowTracks(r).catch(() => null);
        const box = el.querySelector(`[data-rec="${i}"]`);
        if (!box) return;
        if (!tracks) {
          box.outerHTML = '<div class="empty">Каталог сейчас не отвечает. Нажми «Обновить» чуть позже</div>';
          return;
        }
        if (!tracks.length) {
          box.closest(".rec-row").remove();
          return;
        }
        lists.set(String(i), tracks);
        box.innerHTML = tracks.map((t, j) => `<button class="card" data-rec-play="${i}:${j}"><div class="cover" style="background:${t.cover.tile}"></div><b translate="no">${esc(t.title)}</b><span translate="no">${esc(t.artist)}</span><span class="fab">${PLAY}</span></button>`).join("");
      });
    };

    api.on("home", renderHome);

    Crystal.services = Crystal.services || {};
    Crystal.services.taste = { profile: () => profile, genres: GENRES, byId, top, genreOf, bump };
    api.onDispose(() => { delete Crystal.services.taste; });

    const onClick = e => {
      const p = e.target.closest("[data-rec-play]");
      if (p) {
        const [i, j] = p.dataset.recPlay.split(":");
        const list = lists.get(i);
        if (list) api.player.playList(list, +j);
        return;
      }
      if (e.target.closest("[data-taste-start]")) { onboarding(); return; }
      if (e.target.closest("[data-taste-refresh]")) {
        recCache.clear();
        Object.keys(localStorage).filter(k => k.startsWith("cf.plugin.taste.rc.")).forEach(k => localStorage.removeItem(k));
        api.ui.render();
      }
    };
    document.addEventListener("click", onClick);
    api.onDispose(() => document.removeEventListener("click", onClick));

    let modal = null;
    const onboarding = () => {
      if (modal) return;
      const picked = new Set(top(profile?.genres, 20).map(([g]) => g));
      const artists = new Set(top(profile?.artists, 30).map(([a]) => a));
      let step = 1;
      modal = api.ui.element('<div class="modal middle"><div class="modal-card glass onb"></div></div>');
      const card = modal.querySelector(".onb");
      const draw = () => {
        if (step === 1) {
          card.innerHTML = `<img src="assets/crystal.png" alt="" style="width:46px;margin-bottom:8px"><h2>Что ты слушаешь?</h2><div class="sub">Выбери хотя бы один жанр. Потом вкус будет подстраиваться сам</div>
            ${profile || Crystal.store.raw("auth") || !Crystal.registry.pages.has("account") ? "" : '<button class="onb-enter" data-enter>У меня уже есть аккаунт</button>'}
            <div class="genre-grid">${GENRES.map(g => `<button class="genre ${picked.has(g.id) ? "on" : ""}" data-g="${g.id}" style="background:linear-gradient(135deg, ${g.color}, #111)">${g.name}<span>${g.emoji}</span></button>`).join("")}</div>
            <div class="onb-foot"><span class="hint">Выбрано: ${picked.size}</span><button class="btn" data-next ${picked.size ? "" : "disabled style=\"opacity:.4\""}>Дальше</button></div>`;
        } else {
          const sugg = [...new Set([...picked].flatMap(g => byId[g].artists))];
          card.innerHTML = `<h2>Любимые артисты</h2><div class="sub">Отметь, кого любишь, или впиши своих. Можно пропустить</div>
            <div class="key-field"><input class="field" enterkeyhint="done" placeholder="${Crystal.phone.any() ? "Впиши артиста" : "Впиши артиста и нажми Enter"}"></div>
            <div class="artist-chips">${[...new Set([...artists, ...sugg])].map(a => `<button class="chip ${artists.has(a) ? "on" : ""}" data-a="${esc(a)}" translate="no">${esc(a)}</button>`).join("")}</div>
            <div class="onb-foot"><button class="btn ghost" data-back>Назад</button><button class="btn" data-done>Готово, собрать рекомендации</button></div>`;
          const input = card.querySelector("input");
          input.onkeydown = e => {
            if (e.key !== "Enter" || !input.value.trim()) return;
            artists.add(input.value.trim());
            draw();
            card.querySelector("input").focus();
          };
        }
      };
      card.addEventListener("click", e => {
        const g = e.target.closest("[data-g]");
        if (g) { picked.has(g.dataset.g) ? picked.delete(g.dataset.g) : picked.add(g.dataset.g); draw(); return; }
        const a = e.target.closest("[data-a]");
        if (a) { artists.has(a.dataset.a) ? artists.delete(a.dataset.a) : artists.add(a.dataset.a); a.classList.toggle("on"); return; }
        if (e.target.closest("[data-enter]")) { close(); api.ui.navigate("page", "account"); return; }
        if (e.target.closest("[data-next]") && picked.size) { step = 2; draw(); return; }
        if (e.target.closest("[data-back]")) { step = 1; draw(); return; }
        if (e.target.closest("[data-done]")) {
          const old = profile || { genres: {}, artists: {} };
          profile = { done: true, created: old.created || Date.now(), updated: Date.now(), genres: {}, artists: {} };
          picked.forEach(gid => { profile.genres[gid] = Math.max(10, old.genres[gid] || 0); });
          artists.forEach(a => { profile.artists[a] = Math.max(8, old.artists[a] || 0); });
          save();
          recCache.clear();
          close();
          api.ui.toast("Готово! Рекомендации на главной");
          api.ui.navigate("home");
        }
      });
      draw();
    };
    const close = () => { modal?.remove(); modal = null; };
    api.onDispose(close);

    api.ui.addPage({
      id: "taste",
      title: "Мой вкус",
      icon: '<svg viewBox="0 0 24 24"><path d="M12 21s-7.5-4.6-9.5-9.3C1.2 8.4 3.3 5 6.8 5c2 0 3.4 1.1 4.2 2.3h2C13.8 6.1 15.2 5 17.2 5c3.5 0 5.6 3.4 4.3 6.7C19.5 16.4 12 21 12 21z"/></svg>',
      render(view) {
        if (!profile?.done) { view.innerHTML = '<h1>Мой вкус</h1><div class="empty"><b>Вкус еще не выбран</b><br><br><button class="btn" data-taste-start>Выбрать</button></div>'; return; }
        const gs = top(profile.genres, 8);
        const as = top(profile.artists, 10);
        const mg = gs[0]?.[1] || 1;
        const ma = as[0]?.[1] || 1;
        const bar = (v, m) => `<div class="bar"><i style="width:${(v / m) * 100}%"></i></div>`;
        view.innerHTML = `<h1>Мой вкус</h1><div class="sub">Меняется сам: дослушал или лайкнул, значит нравится, пропустил за 15 секунд, значит нет</div>
          <div style="display:flex;gap:8px;margin-bottom:18px"><button class="btn" data-taste-start>Изменить вкус</button><button class="btn ghost" data-taste-reset>Сбросить</button></div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:18px">
            <div><h3>Жанры</h3><div class="taste-bars">${gs.map(([g, v]) => `<div class="stat"><small>${byId[g].emoji} ${esc(byId[g].name)}</small>${bar(v, mg)}</div>`).join("")}</div></div>
            <div><h3>Артисты</h3><div class="taste-bars">${as.map(([a, v]) => `<div class="stat"><small>${esc(a)}</small>${bar(v, ma)}</div>`).join("") || '<div class="empty">Послушай что-нибудь</div>'}</div></div>
          </div>`;
        view.querySelector("[data-taste-reset]").onclick = () => { profile = null; api.storage.set("profile", null); recCache.clear(); onboarding(); };
      }
    });

    api.ui.addCommand({ title: "Изменить мой вкус", run: onboarding });

    if (!profile?.done) api.timeout(onboarding, 600);
    api.storage.watch("profile", next => {
      profile = next;
      recCache.clear();
      if (profile?.done) close();
    });
  }
});
