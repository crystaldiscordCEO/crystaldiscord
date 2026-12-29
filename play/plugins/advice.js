Crystal.plugin({
  id: "advice",
  name: "Crystalfy советует",
  icon: "💿",
  description: "Песни от Crystalfy на главной странице. Меняются сами, обновлять плеер для этого не нужно",
  inspired: "рекомендации редакции в музыкальных сервисах",
  tags: ["Интерфейс"],
  defaultEnabled: true,
  start(api) {
    const SOURCE = "https://raw.githubusercontent.com/crystaldiscordCEO/crystalfy/main/home.json";
    const HOUR = 60 * 60 * 1000;
    const PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
    const PAUSE = '<svg viewBox="0 0 24 24"><path d="M7 5h3.6v14H7zm6.4 0H17v14h-3.6z"/></svg>';
    const { esc, fmt } = api.ui;
    const box = document.createElement("section");
    box.className = "advices";
    box.hidden = true;
    let songs = [];
    let asked = 0;

    api.ui.css(`
      .advices { display: flex; flex-wrap: wrap; gap: 10px; margin: 14px 0 0; }
      .advices[hidden] { display: none; }
      .advice { position: relative; display: grid; grid-template-columns: 88px minmax(0, 1fr) 52px; flex: 1 1 100%; min-width: 0; gap: 20px; align-items: center; padding: 14px 22px 14px 14px; border-radius: 24px; background: var(--surface); border: 1px solid var(--line); color: inherit; text-align: left; transition: border-color .25s var(--ease), background .25s var(--ease); }
      .advice:hover { background: var(--surface-2); }
      .advice .cover { width: 88px; height: 88px; border-radius: 14px; }
      .advice small { display: block; margin-bottom: 4px; text-transform: uppercase; letter-spacing: 1.6px; font-size: 11px; font-weight: 800; color: var(--accent); }
      .advice b { display: block; font-size: 24px; line-height: 1.25; letter-spacing: -.6px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .advice p { margin-top: 5px; color: var(--muted); font-size: 14px; }
      .advice i { display: grid; place-items: center; width: 52px; height: 52px; border-radius: 50%; background: var(--accent); color: var(--on-accent, #000); }
      .advice i svg { width: 24px; height: 24px; fill: currentColor; }
      .advice.on { border-color: var(--accent); }
      .advice.also { grid-template-columns: 52px minmax(0, 1fr) 36px; flex-basis: 260px; gap: 14px; padding: 10px 14px 10px 10px; border-radius: 18px; }
      .advice.also .cover { width: 52px; height: 52px; border-radius: 10px; }
      .advice.also b { font-size: 16px; letter-spacing: -.2px; }
      .advice.also p { margin-top: 3px; font-size: 13px; }
      .advice.also i { width: 36px; height: 36px; background: var(--surface-2); color: inherit; }
      .advice.also.on i { background: var(--accent); color: var(--on-accent, #000); }
      .advice.also i svg { width: 18px; height: 18px; }
      @media (max-width: 760px) {
        .advice:not(.also) { grid-template-columns: 68px minmax(0, 1fr) 44px; gap: 14px; padding: 12px 14px 12px 12px; }
        .advice:not(.also) .cover { width: 68px; height: 68px; border-radius: 12px; }
        .advice:not(.also) small { font-size: 10px; letter-spacing: 1.2px; margin-bottom: 4px; }
        .advice:not(.also) b { font-size: 18px; letter-spacing: -.3px; }
        .advice:not(.also) p { font-size: 13px; margin-top: 3px; }
        .advice:not(.also) i { width: 44px; height: 44px; }
      }
    `);

    const own = (address, start) => (String(address).startsWith(start) ? address : "");
    const read = song => {
      const { ref, title, artist, duration, art, link } = song || {};
      if (!/^\d+$/.test(ref) || !title || !artist) return null;
      return api.lib.byId(`sc_${ref}`) || api.lib.makeTrack({
        id: `sc_${ref}`,
        ref,
        title: String(title),
        artist: String(artist),
        album: "SoundCloud",
        duration: Number(duration) || 0,
        art: own(art, "https://i1.sndcdn.com/"),
        link: own(link, "https://soundcloud.com/"),
        engine: "soundcloud",
        source: "soundcloud",
        provider: "soundcloud"
      });
    };

    const chosen = song => api.player.current()?.id === song.id;
    const paint = () => songs.forEach((song, i) => {
      const card = box.children[i];
      const sounds = chosen(song) && !api.audio.paused;
      card.classList.toggle("on", chosen(song));
      card.setAttribute("aria-label", `${sounds ? "Пауза" : "Слушать"}: ${song.title}, ${song.artist}`);
      card.innerHTML = `<div class="cover" style="background:${song.cover.tile}"></div>
        <div>${i ? "" : "<small>Crystalfy советует</small>"}<b translate="no">${esc(song.title)}</b><p>${esc(song.artist)}${song.duration ? ` · ${fmt(song.duration)}` : ""}</p></div>
        <i>${sounds ? PAUSE : PLAY}</i>`;
    });

    const cardOf = (song, i) => {
      const card = document.createElement("button");
      card.className = i ? "advice also" : "advice";
      card.addEventListener("click", () => { chosen(song) ? api.player.toggle() : api.player.playList(songs, i); });
      return card;
    };
    const show = file => {
      songs = [file?.song].concat(file?.more).map(read).filter(Boolean);
      box.replaceChildren(...songs.map(cardOf));
      box.hidden = !songs.length;
      paint();
    };
    const ask = async () => {
      if (Date.now() - asked < HOUR) return;
      asked = Date.now();
      try {
        const answer = await fetch(SOURCE, { cache: "no-cache" });
        if (!answer.ok) throw new Error(answer.status);
        const file = await answer.json();
        api.storage.set("file", file);
        show(file);
      } catch (e) {
        asked = 0;
        console.warn("[advice]", e.message);
      }
    };

    ["play", "pause", "trackchange"].forEach(name => api.on(name, paint));
    api.on("home", () => {
      api.ui.$("#homeTop").append(box);
      ask();
    });
    api.onDispose(() => box.remove());
    show(api.storage.get("file", null));
    ask();
  }
});
