if (!window.__TAURI__?.event) Crystal.plugin({
  id: "mini-player",
  name: "Мини-плеер поверх окон",
  icon: "🪟",
  description: "Открывает маленькое окно с обложкой и кнопками, которое висит поверх всех программ. Удобно, когда играешь или работаешь",
  inspired: "Picture-in-Picture в Spotify",
  tags: ["Интерфейс", "Удобство"],
  desktop: true,
  defaultEnabled: true,
  start(api) {
    let win = null;

    const html = `<style>
      * { margin: 0; box-sizing: border-box; font-family: "Segoe UI", system-ui, sans-serif; }
      body { background: #0b0a10; color: #fff; height: 100vh; overflow: hidden; display: flex; align-items: center; gap: 14px; padding: 14px; user-select: none; }
      #bg { position: fixed; inset: -30%; filter: blur(40px); opacity: .55; z-index: -1; }
      #cover { width: 92px; height: 92px; border-radius: 12px; flex: none; box-shadow: 0 10px 30px #0009; }
      #meta { flex: 1; min-width: 0; }
      #t { font-weight: 700; font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      #a { opacity: .7; font-size: 12px; margin-top: 2px; }
      #c { display: flex; gap: 8px; margin-top: 10px; align-items: center; }
      button { background: #ffffff1a; border: 0; color: #fff; width: 34px; height: 34px; border-radius: 50%; cursor: pointer; font-size: 14px; }
      button:hover { background: #ffffff33; }
      #p { width: 42px; height: 42px; background: #fff; color: #000; font-size: 16px; }
      #bar { height: 4px; background: #ffffff30; border-radius: 4px; margin-top: 10px; overflow: hidden; }
      #bar i { display: block; height: 100%; background: #fff; width: 0; }
    </style>
    <div id="bg"></div><div id="cover"></div>
    <div id="meta"><div id="t"></div><div id="a"></div>
      <div id="c"><button id="pr">⏮</button><button id="p">▶</button><button id="nx">⏭</button></div>
      <div id="bar"><i></i></div></div>`;

    const update = () => {
      if (!win) return;
      const d = win.document;
      const t = api.player.current();
      d.getElementById("t").textContent = t ? t.title : Crystal.lang.say("Ничего не играет");
      d.getElementById("a").textContent = t ? t.artist : "Crystalfy";
      d.getElementById("cover").style.background = t ? t.cover.css : "#222";
      d.getElementById("bg").style.background = t ? t.cover.css : "#222";
      d.getElementById("p").textContent = api.audio.paused ? "▶" : "⏸";
    };
    const progress = () => {
      if (!win) return;
      const d = api.audio.duration || 1;
      win.document.querySelector("#bar i").style.width = (api.audio.currentTime / d) * 100 + "%";
    };

    const open = async () => {
      if (win) { win.close(); return; }
      if (!("documentPictureInPicture" in window)) { api.ui.toast("Мини-плеер работает в Chrome и Edge 116+"); return; }
      win = await documentPictureInPicture.requestWindow({ width: 360, height: 130 });
      win.document.body.innerHTML = html;
      const d = win.document;
      d.getElementById("p").onclick = () => api.player.toggle();
      d.getElementById("pr").onclick = () => api.player.prev();
      d.getElementById("nx").onclick = () => api.player.next();
      win.addEventListener("pagehide", () => { win = null; btn.classList.remove("on"); });
      btn.classList.add("on");
      update();
      progress();
    };

    const btn = api.ui.addPlayerButton({
      title: "Мини-плеер",
      icon: '<svg viewBox="0 0 24 24"><path d="M3 5h18v14H3zm2 2v10h14V7zm6 4h7v5h-7z"/></svg>',
      onClick: open
    });

    ["trackchange", "play", "pause"].forEach(e => api.on(e, update));
    api.on("time", progress);
    api.ui.addCommand({ title: "Мини-плеер поверх окон", run: open });
    api.onDispose(() => win?.close());
  }
});
