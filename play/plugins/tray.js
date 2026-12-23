Crystal.plugin({
  id: "tray",
  name: "Трей Windows",
  icon: "🖥️",
  description: "Иконка Crystalfy возле часов: пауза, следующий и предыдущий трек из меню, название трека в подсказке. Крестик сворачивает плеер в трей, чтобы музыка не обрывалась",
  inspired: "Spotify и AIMP",
  tags: ["Удобство"],
  desktop: true,
  defaultEnabled: true,
  start(api) {
    const tauri = window.__TAURI__;
    const native = tauri?.core;
    const call = (cmd, args) => native?.invoke(cmd, args).catch(() => {});
    const closeToTray = () => api.storage.get("closeToTray", true);

    call("set_close_to_tray", { on: closeToTray() });
    if (tauri?.event) {
      const off = tauri.event.listen("tray", e => {
        if (e.payload === "toggle") api.player.toggle();
        else if (e.payload === "next") api.player.next();
        else if (e.payload === "prev") api.player.prev();
      });
      api.onDispose(() => off.then(fn => fn()));
    }

    const tooltip = () => {
      const t = api.player.current();
      call("set_tray_tooltip", { text: t ? `${t.title} · ${t.artist}${api.audio.paused ? " (пауза)" : ""}` : "Crystalfy" });
    };
    api.on("trackchange", tooltip);
    api.on("play", tooltip);
    api.on("pause", tooltip);
    api.onDispose(() => {
      call("set_close_to_tray", { on: false });
      call("set_tray_tooltip", { text: "Crystalfy" });
    });

    this.settings = el => {
      el.innerHTML = `${native ? "" : `<div class="hint">Работает только в установленном приложении.</div>`}
        <label class="row-toggle"><span>Крестик сворачивает в трей, а не закрывает</span><span class="switch"><input type="checkbox" data-flag ${closeToTray() ? "checked" : ""}><i></i></span></label>
        <div class="hint">Полностью закрыть плеер можно через «Выйти» в меню иконки возле часов.</div>`;
      el.querySelector("[data-flag]").onchange = e => {
        api.storage.set("closeToTray", e.target.checked);
        call("set_close_to_tray", { on: e.target.checked });
      };
    };
  }
});
