Crystal.plugin({
  id: "snowfall",
  name: "Новогодний снег",
  icon: "❄️",
  description: "Снегопад поверх интерфейса. Перерисовывает весь экран, поэтому грузит видеокарту сильнее других и по умолчанию выключен. В фоне замирает",
  inspired: "Новогодний режим CrystalDiscord",
  tags: ["Веселье"],
  defaultEnabled: false,
  start(api) {
    const c = api.ui.element('<canvas style="position:fixed;inset:0;pointer-events:none;z-index:45"></canvas>');
    const g = c.getContext("2d");
    let flakes = [];
    let raf = 0;
    let last = 0;

    const resize = () => {
      c.width = innerWidth;
      c.height = innerHeight;
      const n = Math.round((innerWidth * innerHeight) / 22000);
      flakes = Array.from({ length: n }, () => ({ x: Math.random() * c.width, y: Math.random() * c.height, r: 0.8 + Math.random() * 2.2, s: 0.3 + Math.random() * 0.9, d: Math.random() * Math.PI * 2 }));
    };

    const loop = ts => {
      raf = requestAnimationFrame(loop);
      if (!Crystal.pace.due(ts)) return;
      const step = Math.min(3, (ts - (last || ts)) / 33);
      last = ts;
      g.clearRect(0, 0, c.width, c.height);
      g.fillStyle = "rgba(255,255,255,.75)";
      g.beginPath();
      for (const f of flakes) {
        f.d += 0.01 * step;
        f.y += f.s * step;
        f.x += Math.sin(f.d) * 0.4 * step;
        if (f.y > c.height + 5) { f.y = -5; f.x = Math.random() * c.width; }
        g.moveTo(f.x, f.y);
        g.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      }
      g.fill();
    };

    const sync = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
      if (api.state.eco) g.clearRect(0, 0, c.width, c.height);
      else if (!Crystal.pace.away()) raf = requestAnimationFrame(loop);
    };

    resize();
    sync();
    addEventListener("resize", resize);
    api.on("seen", sync);
    api.on("setting", sync);
    api.onDispose(() => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", resize);
    });
  }
});
