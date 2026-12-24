Crystal.plugin({
  id: "ab-loop",
  name: "Повтор отрезка A-B",
  icon: "🔁",
  description: "Shift + клик по волне ставит точку A, второй клик ставит точку B, и плеер крутит только этот кусок. Третий клик сбрасывает. Удобно разучивать песни",
  inspired: "Loopy Loop для Spicetify",
  tags: ["Удобство"],
  defaultEnabled: true,
  desktop: true,
  start(api) {
    let a = null;
    let b = null;
    const wrap = api.ui.$("#waveWrap");
    const mark = api.ui.element('<div class="ab-mark" hidden></div>', wrap);

    const draw = () => {
      const d = api.audio.duration;
      if (a === null || !d) { mark.hidden = true; return; }
      mark.hidden = false;
      const end = b ?? a;
      mark.style.left = (a / d) * 100 + "%";
      mark.style.width = Math.max(0.3, ((end - a) / d) * 100) + "%";
    };

    const reset = msg => { a = b = null; draw(); if (msg) api.ui.toast(msg); };

    api.on("wavepointer", ({ event, prevent }) => {
      if (!event.shiftKey) return;
      prevent();
      const r = wrap.getBoundingClientRect();
      const t = ((event.clientX - r.left) / r.width) * (api.audio.duration || 0);
      if (a === null) { a = t; api.ui.toast(`Точка A: ${api.ui.fmt(a)}. Shift + клик для точки B`); }
      else if (b === null) {
        b = Math.max(a + 0.5, t);
        if (t < a) { b = a; a = t; }
        api.player.seek(a);
        api.ui.toast(`Повтор ${api.ui.fmt(a)} - ${api.ui.fmt(b)}`);
      } else reset("Повтор отрезка выключен");
      draw();
    });

    api.on("time", now => { if (a !== null && b !== null && now >= b) api.player.seek(a); });
    api.on("trackchange", () => reset());
    api.ui.addCommand({ title: "Сбросить повтор A-B", run: () => reset("Повтор отрезка выключен") });
  }
});
