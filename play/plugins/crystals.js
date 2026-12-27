Crystal.plugin({
  id: "crystals",
  name: "Кристаллы",
  icon: "💎",
  description: "Из каждой песни растет свой кристалл в цвете ее обложки. Чем дольше слушаешь, тем он больше, а порода у каждой песни своя. Всего пород шесть, самая редкая опал",
  tags: ["Интерфейс", "Веселье"],
  defaultEnabled: true,
  start(api) {
    const { esc } = api.ui;
    const { gems, store, events, state, lang, pace, pulse, icons } = Crystal;
    const { plural } = Crystal.explore;
    const PAGE = 48;
    const PLAIN = { hue: 225, depth: 40 };
    const WIDTH = 1080;
    const HEIGHT = 1350;
    const colors = new Map();
    const grown = new Map();
    let chosen = "";
    let kind = "";
    let most = PAGE;
    let known = new Map();

    const keyOf = r => api.lib.trackKey(r);
    const gemOf = r => {
      const name = `${keyOf(r)}|${gems.levelOf(r.sec)}`;
      if (!grown.has(name)) {
        if (grown.size > 400) grown.clear();
        grown.set(name, gems.grow(keyOf(r), gems.levelOf(r.sec)));
      }
      return grown.get(name);
    };
    const songs = () => {
      const { tracks = {} } = store.get("plugin.stats.data", {}) || {};
      return Object.values(tracks).filter(r => r.title && gems.levelOf(r.sec) >= 0).sort((a, b) => b.sec - a.sec);
    };
    const remember = () => {
      known = new Map();
      const add = t => { const key = keyOf(t); if (!known.has(key) || !known.get(key).art) known.set(key, t); };
      state.tracks.forEach(add);
      ["history", ...Crystal.registry.playlists.keys()].forEach(id => { const p = Crystal.registry.playlists.get(id); if (p && !p.smart) p.tracks().forEach(add); });
      const now = api.player.current();
      if (now) add(now);
    };
    const trackOf = r => known.get(keyOf(r)) || api.lib.makeTrack({ title: r.title, artist: r.artist, needsMatch: true });

    const colorOf = r => {
      const art = known.get(keyOf(r))?.art || "";
      if (!/^(https:|data:)/.test(art)) return Promise.resolve({ hue: api.lib.coverFor(r.artist + r.title).hue, depth: 62 });
      if (!colors.has(art)) colors.set(art, new Promise(done => {
        const img = new Image();
        img.crossOrigin = "anonymous";
        img.onload = () => {
          try {
            const c = document.createElement("canvas");
            c.width = c.height = 16;
            const g = c.getContext("2d", { willReadFrequently: true });
            g.drawImage(img, 0, 0, 16, 16);
            done(gems.colorOf(g.getImageData(0, 0, 16, 16).data));
          } catch { done(null); }
        };
        img.onerror = () => done(null);
        img.src = CRYSTALFY_ART(art, "row");
      }));
      return colors.get(art).then(found => found || { hue: api.lib.coverFor(r.artist + r.title).hue, depth: 62 });
    };

    const still = async (canvas, r) => {
      const look = await colorOf(r);
      if (!canvas.isConnected) return;
      const side = Math.round((canvas.clientWidth || 120) * Math.min(2, devicePixelRatio || 1));
      canvas.width = canvas.height = side;
      gems.paint(canvas.getContext("2d"), gemOf(r), { x: side / 2, y: side / 2, radius: side * .43, turn: .5, ...look, glow: .35 });
    };

    let frame = 0;
    const spin = async (canvas, r) => {
      cancelAnimationFrame(frame);
      let look = PLAIN;
      colorOf(r).then(found => { look = found; draw(performance.now()); });
      const gem = gemOf(r);
      const g = canvas.getContext("2d");
      const mine = () => { const t = api.player.current(); return !!t && !api.audio.paused && keyOf(t) === keyOf(r); };
      const draw = now => {
        const side = Math.round((canvas.clientWidth || 340) * Math.min(2, devicePixelRatio || 1));
        if (canvas.width !== side) canvas.width = canvas.height = side;
        const bass = mine() ? pulse.read(now).bass : 0;
        g.clearRect(0, 0, side, side);
        gems.paint(g, gem, { x: side / 2, y: side / 2, radius: side * (.42 + bass * .035), turn: now / 2600, ...look, glow: .55 + bass * .5 });
      };
      const loop = now => {
        if (!canvas.isConnected) return;
        frame = requestAnimationFrame(loop);
        if (!pace.away() && pace.due(now)) draw(now);
      };
      draw(0);
      if (!state.eco) frame = requestAnimationFrame(loop);
    };

    const minutes = sec => plural(Math.max(1, Math.round(sec / 60)), "минута", "минуты", "минут");
    const about = r => {
      const next = gems.nextOf(r.sec);
      const level = gems.LEVELS[gems.levelOf(r.sec)].name;
      return `<small class="gem-kind"><span>${gems.kindOf(keyOf(r)).name}</span> · <span>${level}</span></small>
        <h2 translate="no">${esc(r.title)}</h2><p translate="no">${esc(r.artist)}</p>
        <div class="gem-grow"><div class="bar"><i style="width:${next ? next.part * 100 : 100}%"></i></div><small>${next ? `<span>Дальше: ${next.name}</span><span>еще ${minutes(next.left)}</span>` : "<span>Вырос до конца</span>"}</small></div>
        <div class="gem-tools"><button class="btn" data-gem-play>${icons.play}Слушать</button><button class="btn ghost" data-gem-save>Сохранить картинку</button></div>`;
    };

    const picture = async r => {
      const c = document.createElement("canvas");
      c.width = WIDTH;
      c.height = HEIGHT;
      const g = c.getContext("2d");
      const look = await colorOf(r);
      const back = g.createLinearGradient(0, 0, 0, HEIGHT);
      back.addColorStop(0, `hsl(${look.hue} ${look.depth * .5}% 9%)`);
      back.addColorStop(1, "#050505");
      g.fillStyle = back;
      g.fillRect(0, 0, WIDTH, HEIGHT);
      gems.paint(g, gemOf(r), { x: WIDTH / 2, y: 540, radius: 390, turn: .5, ...look, glow: .8 });
      const font = getComputedStyle(document.body).fontFamily;
      const say = (text, y, size, weight, alpha) => {
        g.font = `${weight} ${size}px ${font}`;
        while (g.measureText(text).width > WIDTH - 140 && size > 34) g.font = `${weight} ${size -= 3}px ${font}`;
        if (g.measureText(text).width > WIDTH - 140) {
          while (g.measureText(`${text}…`).width > WIDTH - 140) text = text.slice(0, -1);
          text = `${text.trimEnd()}…`;
        }
        g.globalAlpha = alpha;
        g.fillText(text, WIDTH / 2, y);
      };
      g.textAlign = "center";
      g.fillStyle = "#fff";
      say(r.title, 1080, 74, 800, 1);
      say(r.artist, 1144, 42, 500, .75);
      say([gems.kindOf(keyOf(r)).name, gems.LEVELS[gems.levelOf(r.sec)].name, minutes(r.sec)].map(lang.say).join(" · "), 1224, 34, 600, .6);
      say("Crystalfy", 1296, 32, 800, .9);
      return new Promise((ok, no) => c.toBlob(b => (b ? ok(b) : no(new Error("picture"))), "image/png"));
    };

    const tile = r => `<button class="gem ${keyOf(r) === chosen ? "active" : ""}" data-gem="${esc(keyOf(r))}"><canvas aria-hidden="true"></canvas><b translate="no">${esc(r.title)}</b><small translate="no">${esc(r.artist)}</small></button>`;

    const render = view => {
      remember();
      events.emit("flush");
      const all = songs();
      const box = document.createElement("div");
      box.className = "gems-page";
      view.appendChild(box);
      const head = '<h1>Кристаллы</h1><div class="sub">Каждая песня растит свой кристалл, пока ты ее слушаешь</div>';
      if (!all.length) {
        box.innerHTML = `${head}<div class="empty"><b>Пока ни одного кристалла</b><br>${Crystal.plugins.isRunning("stats") ? "Послушай любую песню полминуты, и появится первый" : "Включи плагин «Статистика прослушиваний», по нему растут кристаллы"}</div>`;
        return;
      }
      const now = api.player.current();
      if (!all.some(r => keyOf(r) === chosen)) chosen = keyOf(all.find(r => now && keyOf(r) === keyOf(now)) || all[0]);
      const count = Object.fromEntries(gems.KINDS.map(k => [k.id, 0]));
      all.forEach(r => { count[gems.kindOf(keyOf(r)).id]++; });
      if (kind && !count[kind]) kind = "";
      const list = kind ? all.filter(r => gems.kindOf(keyOf(r)).id === kind) : all;
      const one = () => all.find(r => keyOf(r) === chosen);
      box.innerHTML = `${head}
        <div class="gem-hero"><canvas role="img" aria-label="Кристалл песни"></canvas><div class="gem-about">${about(one())}</div></div>
        <div class="chips gem-kinds"><button class="chip ${kind ? "" : "active"}" data-kind-of=""><span>Все</span> ${all.length}</button>${gems.KINDS.map(k => `<button class="chip ${kind === k.id ? "active" : ""}" data-kind-of="${k.id}" ${count[k.id] ? "" : "disabled"}><span>${k.name}</span> ${count[k.id] || ""}</button>`).join("")}</div>
        <div class="gem-grid">${list.slice(0, most).map(tile).join("")}</div>
        ${list.length > most ? '<button class="btn ghost gem-more" data-gem-more>Показать еще</button>' : ""}`;
      const fill = () => box.querySelectorAll("[data-gem]").forEach((b, i) => {
        const canvas = b.querySelector("canvas");
        if (!canvas.dataset.done) { canvas.dataset.done = "1"; still(canvas, list[i]); }
      });
      const hero = box.querySelector(".gem-hero canvas");
      fill();
      spin(hero, one());
      box.onclick = async e => {
        const pick = e.target.closest("[data-gem]");
        const part = e.target.closest("[data-kind-of]");
        if (pick) {
          chosen = pick.dataset.gem;
          box.querySelectorAll("[data-gem]").forEach(b => b.classList.toggle("active", b === pick));
          box.querySelector(".gem-about").innerHTML = about(one());
          spin(hero, one());
          view.scrollTo({ top: 0, behavior: state.eco ? "auto" : "smooth" });
        } else if (part) { kind = part.dataset.kindOf; most = PAGE; api.ui.render(); }
        else if (e.target.closest("[data-gem-more]")) { most += PAGE; api.ui.render(); }
        else if (e.target.closest("[data-gem-play]")) api.player.playList([trackOf(one())]);
        else if (e.target.closest("[data-gem-save]")) {
          try { await Crystal.files.save(`crystalfy-crystal-${gems.kindOf(chosen).id}.png`, await picture(one())); }
          catch (err) { console.warn("crystal", err); api.ui.toast("Не получилось, попробуй еще раз"); }
        }
      };
    };

    let watched = { key: "", level: -1 };
    api.interval(() => {
      const t = api.player.current();
      if (!t || api.audio.paused) return;
      const key = keyOf(t);
      const sec = songs().find(r => keyOf(r) === key)?.sec || 0;
      const level = gems.levelOf(sec);
      if (watched.key === key && level > watched.level) api.ui.toast(level ? `Кристалл вырос: ${gems.LEVELS[level].name}` : `Новый кристалл: ${gems.kindOf(key).name}`);
      watched = { key, level };
    }, 10000);

    api.onDispose(() => cancelAnimationFrame(frame));
    api.ui.addPage({
      id: "crystals",
      title: "Кристаллы",
      icon: '<svg viewBox="0 0 24 24"><path d="M12 2l5 6v8l-5 6-5-6V8zm0 3.1L9.3 8.4 12 9.6l2.7-1.2zM9 10.2v5.1l2 2.4v-6.6zm6 0-2 .9v6.6l2-2.4z"/></svg>',
      render
    });
    api.ui.addCommand({ title: "Кристаллы песен", run: () => api.ui.navigate("page", "crystals") });
  }
});
