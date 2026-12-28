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
      if (!t) return;
      profile ||= { done: false, created: Date.now(), genres: {}, artists: {} };
      const before = top(profile.genres, 1)[0]?.[0];
      profile.artists[t.artist] = Math.max(-20, (profile.artists[t.artist] || 0) + amount);
      const g = genreOf(t);
      if (g) profile.genres[g] = Math.max(0, (profile.genres[g] || 0) + amount * 0.6);
      profile.updated = Date.now();
      save();
      const after = top(profile.genres, 1)[0]?.[0];
      if (profile.done && after && before && after !== before) {
        shelves.forget();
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
      if (t) t.ended = false;
      listened = 0;
      lastTime = null;
    });
    api.on("ended", t => { if (t) { t.ended = true; bump(t, 2); } });
    api.on("like", ({ track, liked }) => bump(track, liked ? 6 : -4));

    const { shelves, explore } = Crystal;
    const SKELETONS = '<div class="rec-skel"></div>'.repeat(6);
    const ARROW = '<svg viewBox="0 0 24 24"><path d="M9.5 5.5 16 12l-6.5 6.5L8 17l5-5-5-5z"/></svg>';
    const ARROWS = `<button class="icon" data-shelf-go="-1" title="Листать влево">${ARROW}</button><button class="icon" data-shelf-go="1" title="Листать вправо">${ARROW}</button>`;
    const places = new Map();
    let watch = null;
    api.onDispose(() => watch?.disconnect());

    const fill = (el, box, row, cards) => {
      const seen = new Set([...el.querySelectorAll("[data-open]")].map(x => x.dataset.open));
      const fresh = (cards || []).filter(x => !seen.has(`${x.type}:${x.id}`));
      const line = box.querySelector(".rec-scroll");
      if (fresh.length) line.innerHTML = fresh.map(explore.card).join("");
      else if (cards && row.none?.()) line.outerHTML = `<div class="empty">${row.none()}</div>`;
      else box.remove();
      if (!el.querySelector(".rec-row")) el.innerHTML = '<div class="rec-row"><div class="empty">Каталог сейчас не отвечает<br><br><button class="btn ghost" data-taste-refresh>Обновить</button></div></div>';
    };
    const settle = box => {
      const line = box.querySelector(".rec-scroll");
      box.classList.toggle("short", !line || line.scrollWidth <= line.clientWidth);
      if (line) line.scrollLeft = places.get(box.dataset.shelf) || 0;
    };

    const renderHome = el => {
      watch?.disconnect();
      if (!profile?.done) {
        el.innerHTML = `<div class="rec-row"><div class="empty"><b>Расскажи, что ты любишь</b><br>Подберу музыку под твой вкус<br><br><button class="btn" data-taste-start>Выбрать вкус</button></div></div>`;
        return;
      }
      const rows = new Map(shelves.rows().map(row => [row.id, row]));
      el.innerHTML = [...rows.values()].map((r, i) => `<div class="rec-row" data-shelf="${r.id}"><div class="rec-head"><div><h3>${esc(r.title)}</h3><small>${esc(r.hint)}</small></div><div class="rec-tools">${i ? "" : '<button class="chip" data-taste-refresh>Обновить</button>'}${ARROWS}</div></div><div class="rec-scroll">${SKELETONS}</div></div>`).join("");
      watch = new IntersectionObserver(list => list.filter(x => x.isIntersecting).forEach(async ({ target: box }) => {
        watch.unobserve(box);
        const row = rows.get(box.dataset.shelf);
        const cards = await row.load().catch(e => { console.warn(`[shelf ${row.id}]`, e.message); return null; });
        if (!box.isConnected) return;
        fill(el, box, row, cards);
        settle(box);
      }), { root: api.ui.$("#view"), rootMargin: "500px 0px" });
      const boxes = [...el.querySelectorAll("[data-shelf]")].map(box => [box, rows.get(box.dataset.shelf)]);
      const known = boxes.filter(([, row]) => row.cards);
      known.forEach(([box, row]) => fill(el, box, row, row.cards));
      known.forEach(([box]) => settle(box));
      boxes.filter(([, row]) => !row.cards).forEach(([box]) => watch.observe(box));
    };

    Object.keys(localStorage).filter(k => k.startsWith("cf.plugin.taste.rc.")).forEach(k => localStorage.removeItem(k));
    api.on("home", renderHome);

    Crystal.services = Crystal.services || {};
    Crystal.services.taste = { profile: () => profile, genres: GENRES, byId, top, genreOf, bump };
    api.onDispose(() => { delete Crystal.services.taste; });

    const onClick = e => {
      if (e.target.closest("[data-taste-start]")) { onboarding(); return; }
      if (e.target.closest("[data-taste-refresh]")) {
        shelves.forget(1);
        places.clear();
        api.ui.render();
        return;
      }
      const go = e.target.closest("[data-shelf-go]");
      if (!go) return;
      const line = go.closest(".rec-row").querySelector(".rec-scroll");
      line.scrollBy({ left: go.dataset.shelfGo * line.clientWidth * 0.85, behavior: api.state.eco ? "auto" : "smooth" });
    };
    const onSlide = e => {
      const shelf = e.target.closest?.("[data-shelf]");
      if (shelf) places.set(shelf.dataset.shelf, e.target.scrollLeft);
    };
    api.ui.$("#view").addEventListener("scroll", onSlide, { capture: true, passive: true });
    api.onDispose(() => api.ui.$("#view").removeEventListener("scroll", onSlide, { capture: true }));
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
            ${profile?.done || Crystal.store.raw("auth") || !Crystal.registry.pages.has("account") ? "" : '<button class="onb-enter" data-enter>У меня уже есть аккаунт</button>'}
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
          shelves.forget();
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
        view.querySelector("[data-taste-reset]").onclick = () => { profile = null; api.storage.set("profile", null); shelves.forget(); onboarding(); };
      }
    });

    api.ui.addCommand({ title: "Изменить мой вкус", run: onboarding });

    if (!profile?.done) api.timeout(onboarding, 600);
    api.storage.watch("profile", next => {
      if (!profile?.done) shelves.forget();
      profile = next;
      if (profile?.done) close();
    });
  }
});
