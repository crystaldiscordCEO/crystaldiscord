Crystal.plugin({
  id: "volume-percent",
  name: "Точная громкость",
  icon: "🔊",
  description: "Показывает громкость в процентах. 100% это обычная громкость, 200% самая большая. Колесо мыши над плеером меняет ее на 5%, а клик по цифре выключает звук и включает обратно",
  inspired: "Volume Percentage для Spicetify",
  tags: ["Звук"],
  desktop: true,
  defaultEnabled: true,
  start(api) {
    api.ui.css(".vol-num { min-width: 40px; font-size: 12px; font-weight: 700; color: var(--muted); text-align: right; font-variant-numeric: tabular-nums; } .vol-num:hover { color: var(--text); }");
    const slider = api.ui.$("#volume");
    const el = api.ui.element('<button class="vol-num" title="Выключить звук"></button>', slider.parentElement);
    let before = 1;
    const paint = () => {
      const text = `${Math.round(+slider.value * 100)}%`;
      if (el.textContent !== text) el.textContent = text;
    };
    const set = v => {
      slider.value = v;
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    };
    el.addEventListener("click", () => {
      if (+slider.value > 0) { before = +slider.value; set(0); } else set(before);
    });
    const bar = document.querySelector("footer.player");
    const onWheel = e => {
      if (e.target === slider) return;
      e.preventDefault();
      api.player.louder(e.deltaY < 0);
    };
    api.on("volume", paint);
    bar.addEventListener("wheel", onWheel, { passive: false });
    api.onDispose(() => bar.removeEventListener("wheel", onWheel));
    paint();
  }
});
