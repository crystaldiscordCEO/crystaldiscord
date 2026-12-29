if (window.__TAURI__?.event) Crystal.plugin({
  id: "island",
  name: "Островок",
  icon: "🏝️",
  description: "Маленький плеер поверх всех окон: обложка, название, кнопки и строчки песни в такт. Кнопками плюс и минус он становится больше или меньше, а мышкой его можно перетащить куда угодно",
  inspired: "Dynamic Island на iPhone",
  tags: ["Интерфейс", "Удобство"],
  defaultEnabled: true,
  start(api) {
    const { core, event } = window.__TAURI__;
    const { player, audio, storage } = api;
    const BEAT = 1000;
    let on = storage.get("on", false);
    let awake = false;
    let opening = false;
    let sent = { at: 0, stamp: 0, rate: 1, paused: true, long: 0 };
    let shown = null;

    const tell = news => { if (awake) event.emitTo("island", "island-news", news).catch(() => {}); };

    const song = () => {
      const t = player.current();
      return t && { title: t.title, artist: t.artist, cover: t.cover.tile || t.cover.css, liked: player.isLiked(t) };
    };
    const words = () => {
      const t = player.current();
      return { lines: t?.lyrics || [], plain: !!t?.lyricsPlain, shift: t?.lyricsOffset || 0, status: t?.lyricsStatus || "" };
    };
    const pin = (at, paused, long) => (sent = { at, stamp: Date.now(), rate: Crystal.audioElement.playbackRate || 1, paused, long });
    const clock = () => pin(audio.currentTime || 0, audio.paused, audio.duration || player.current()?.duration || 0);
    const look = () => ({ shape: storage.get("shape", "mid"), scale: storage.get("scale", 1), calm: !!api.state.eco, accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() });

    const everything = () => tell({ look: look(), song: song(), words: words(), clock: clock() });
    const onTime = () => {
      if (!awake) return;
      const passed = (Date.now() - sent.stamp) / 1000;
      const guess = sent.paused ? sent.at : sent.at + passed * sent.rate;
      if (sent.paused !== audio.paused || passed * 1000 > BEAT || Math.abs(guess - audio.currentTime) > 0.4) tell({ clock: clock() });
    };

    const paint = () => {
      btn.classList.toggle("on", on);
      btn.setAttribute("aria-pressed", on);
      btn.title = on ? "Выключить островок" : "Включить островок поверх окон";
    };
    const open = asked => {
      if (!on || opening) return;
      opening = true;
      core.invoke("island_open", { seat: storage.get("seat", null) }).then(() => {
        opening = false;
        if (!on) close();
        else if (asked) api.ui.toast("Островок включен. Выключить его можно крестиком на нем или этой же кнопкой");
      }, e => {
        opening = false;
        console.warn("[island]", e);
        api.ui.toast("Островок не открылся");
        set(false);
      });
    };
    const close = () => { awake = false; return core.invoke("island_close").catch(() => false); };
    const set = value => {
      on = value;
      storage.set("on", on);
      paint();
      on ? open(true) : close();
    };
    const turn = value => {
      set(value);
      if (!value) api.ui.toast("Островок выключен. Вернуть его можно кнопкой рядом с громкостью");
    };

    const DO = {
      ready: () => { awake = true; everything(); },
      toggle: () => player.toggle(),
      next: () => player.next(),
      prev: () => player.prev(),
      like: () => player.toggleLike(),
      seek: at => { player.seek(at); tell({ clock: clock() }); },
      look: ({ shape, scale }) => { storage.set("shape", shape); storage.set("scale", scale); },
      close: () => turn(false)
    };
    const hear = (name, fn) => {
      const off = event.listen(name, fn);
      api.onDispose(() => off.then(stop => stop()));
    };
    hear("island-do", ({ payload: { what, value } }) => DO[what]?.(value));
    hear("island-seat", ({ payload }) => storage.set("seat", payload));

    const btn = api.ui.addPlayerButton({
      title: "Включить островок поверх окон",
      icon: '<svg viewBox="0 0 24 24"><path d="M7 7h10a5 5 0 0 1 0 10H7A5 5 0 0 1 7 7zm0 2a3 3 0 0 0 0 6h10a3 3 0 0 0 0-6zm0 1.5a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3zm4 .75h6v1.5h-6z"/></svg>',
      onClick: () => turn(!on)
    });
    api.ui.addCommand({ title: "Островок поверх окон", run: () => turn(!on) });

    api.on("nowplaying", t => {
      const fresh = t.id !== shown;
      shown = t.id;
      tell({ song: song(), words: words(), clock: fresh ? pin(0, true, t.duration || 0) : clock() });
    });
    api.on("trackchange", () => tell({ song: song(), clock: clock() }));
    api.on("words", () => tell({ words: words() }));
    api.on("like", () => tell({ song: song() }));
    api.on("accent", () => tell({ look: look() }));
    api.on("setting", ({ key }) => { if (key === "eco") tell({ look: look() }); });
    api.on("play", () => { if (awake) tell({ clock: clock() }); else open(); });
    api.on("pause", () => tell({ clock: clock() }));
    api.on("time", onTime);
    api.onDispose(close);

    this.settings = el => {
      el.innerHTML = `<label class="row-toggle"><span>Показывать островок</span><span class="switch"><input type="checkbox" data-on ${on ? "checked" : ""}><i></i></span></label>
        <div class="hint">Колесико мыши над островком меняет его размер, а нажатие на обложку открывает Crystalfy.</div>
        <button class="btn ghost" data-home>Вернуть наверх экрана</button>`;
      el.querySelector("[data-on]").onchange = e => turn(e.target.checked);
      el.querySelector("[data-home]").onclick = async () => {
        storage.set("seat", null);
        await close();
        open();
      };
    };

    paint();
    close().then(was => { if (was) open(); });
  }
});
