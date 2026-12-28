Crystal.plugin({
  id: "sleep-timer",
  name: "Таймер сна",
  icon: "🌙",
  description: "Плавно убавляет звук и ставит паузу через заданное время или в конце трека. Кнопка с луной в плеере",
  inspired: "Sleep Timer для Spicetify",
  tags: ["Удобство"],
  defaultEnabled: true,
  start(api) {
    let endAt = 0;
    let endOfTrack = false;
    let baseVolume = 1;
    let fading = false;

    const btn = api.ui.addPlayerButton({
      title: "Таймер сна",
      icon: '<svg viewBox="0 0 24 24"><path d="M14.5 2.5A9.5 9.5 0 1 0 21.5 15 8 8 0 0 1 14.5 2.5z"/></svg>',
      onClick: b => {
        const set = min => () => { cancel(); endAt = Date.now() + min * 60000; btn.classList.add("on"); api.ui.toast(`Таймер сна: ${min} мин`); };
        const left = endAt ? Math.ceil((endAt - Date.now()) / 60000) : 0;
        api.ui.popover(b, [
          { label: "5 минут", run: set(5) },
          { label: "15 минут", run: set(15) },
          { label: "30 минут", run: set(30) },
          { label: "1 час", run: set(60) },
          { label: "В конце трека", active: endOfTrack, run: () => { cancel(); endOfTrack = true; btn.classList.add("on"); api.ui.toast("Остановлю после этого трека"); } },
          ...(endAt || endOfTrack ? [{ label: "Выключить таймер", hint: endAt ? `осталось ${left} мин` : "", run: () => { cancel(); api.ui.toast("Таймер выключен"); } }] : [])
        ], "Таймер сна");
      }
    });

    const cancel = () => {
      if (fading) api.audio.volume = baseVolume;
      endAt = 0;
      endOfTrack = false;
      fading = false;
      btn.classList.remove("on");
      btn.title = "Таймер сна";
    };

    api.interval(() => {
      if (!endAt) return;
      const left = endAt - Date.now();
      btn.title = `Таймер сна: ${Math.ceil(left / 60000)} мин`;
      if (left <= 10000 && !fading) { fading = true; baseVolume = api.audio.volume; }
      if (fading) api.audio.volume = Math.max(0, baseVolume * (left / 10000));
      if (left <= 0) { api.audio.pause(); api.audio.volume = baseVolume; cancel(); api.ui.toast("Спокойной ночи 🌙"); }
    }, 500);

    const SOON = 45000;
    let stopNext = 0;
    api.on("ended", () => {
      if (!endOfTrack) return;
      cancel();
      stopNext = Date.now() + SOON;
      api.ui.toast("Спокойной ночи 🌙");
    });
    api.on("beforeplay", e => {
      const stop = Date.now() < stopNext;
      stopNext = 0;
      if (stop) e.prevent();
    });
    api.onDispose(cancel);
  }
});
