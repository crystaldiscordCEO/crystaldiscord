Crystal.plugin({
  id: "live-background",
  name: "Живой фон",
  icon: "🌈",
  description: "Фон окна медленно переливается цветами обложки, а когда музыка на паузе, замирает. Рисуется маленькой картинкой несколько раз в секунду, поэтому почти не грузит видеокарту",
  inspired: "Apple Music и Beautiful Lyrics",
  tags: ["Интерфейс"],
  defaultEnabled: true,
  start(api) {
    api.ui.css(`
      .live-bg { position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 0; }
      body.flowing .backdrop { display: none; }
      .app { z-index: 1; }
    `);
    const WIDE = 160;
    const EVERY = 5;
    const TURN = Math.PI * 2;
    const MOTION = [[26, 8, 6, 0], [32, -7, 8, 2], [40, 6, -9, 4]];
    const canvas = api.ui.element('<canvas class="live-bg" aria-hidden="true"></canvas>');
    document.body.prepend(canvas);
    const backdrop = api.ui.$("#backdrop");
    const g = canvas.getContext("2d", { alpha: false });
    const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    probe.canvas.width = probe.canvas.height = 1;
    let base = "#000000";
    let spots = [];
    let time = 0;
    let last = 0;
    let tick = 0;

    const inks = color => {
      probe.fillStyle = "#000000";
      probe.fillStyle = color;
      probe.fillRect(0, 0, 1, 1);
      const [red, green, blue] = probe.getImageData(0, 0, 1, 1).data;
      return alpha => `rgb(${red} ${green} ${blue} / ${alpha})`;
    };

    const spot = (x, y, wide, tall, [from, to], end = 1) => {
      g.setTransform(wide, 0, 0, tall, x, y);
      const light = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      light.addColorStop(0, from);
      light.addColorStop(end, to);
      g.fillStyle = light;
      g.fillRect(-1, -1, 2, 2);
    };

    const paint = () => {
      const { width, height } = canvas;
      const vw = width / 100;
      const vh = height / 100;
      const vmax = Math.max(vw, vh);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = base;
      g.fillRect(0, 0, width, height);
      const places = [
        [15 * vmax, 10 * vmax, 35 * vmax],
        [width - 10 * vmax, height - 5 * vmax, 35 * vmax],
        [30 * vw + 22.5 * vmax, 20 * vh + 22.5 * vmax, 22.5 * vmax]
      ];
      places.forEach(([x, y, size], i) => {
        const [period, dx, dy, phase] = MOTION[i];
        const a = time / period * TURN + phase;
        const r = size * (1 + Math.sin(a * 2) * 0.08);
        spot(x + Math.sin(a) * dx * vw, y + Math.cos(a) * dy * vh, r, r, spots[i]);
      });
      spot(0, 0, 60 * vw, 50 * vh, spots[3], 0.7);
      spot(width, height, 50 * vw, 50 * vh, spots[4], 0.7);
    };

    const mix = () => {
      const look = getComputedStyle(document.body);
      const of = name => inks(look.getPropertyValue(name).trim());
      const [one, two] = [of("--glow-1"), of("--glow-2")];
      const share = api.state.theme === "light" ? 0.35 : 0.55;
      const t = api.player.current();
      const [h1, h2] = t ? [t.cover.hue, t.cover.hue2] : [260, 220];
      const sat = api.lib.isMono() ? 0 : 80;
      const three = api.lib.isThemed()
        ? [[one, 0.6], [two, 0.6], [of("--accent-base"), 0.14]]
        : [[inks(`hsl(${h1} ${sat}% 45%)`), 0.55], [inks(`hsl(${h2} ${sat}% 40%)`), 0.5], [inks(`hsl(${(h1 + 60) % 360} ${sat}% 50%)`), 0.25]];
      base = of("--bg")(1);
      spots = [...three.map(([ink, alpha]) => [ink(alpha * share), ink(0)]), [one(0.18), one(0)], [two(0.14), two(0)]];
    };

    const refresh = () => {
      const picture = /url\(/.test(getComputedStyle(backdrop).backgroundImage);
      document.body.classList.toggle("flowing", !picture);
      canvas.hidden = picture;
      if (picture) return;
      mix();
      paint();
    };

    const fit = () => {
      const height = Math.max(20, Math.round(WIDE * innerHeight / Math.max(1, innerWidth)));
      if (canvas.width === WIDE && canvas.height === height) return;
      canvas.width = WIDE;
      canvas.height = height;
      if (spots.length) paint();
    };

    fit();
    refresh();
    addEventListener("resize", fit);
    api.on("trackchange", refresh);
    api.on("theme", refresh);
    api.on("frame", () => {
      if (++tick % EVERY || canvas.hidden || document.body.matches(".scened, .card-open")) return;
      const now = performance.now();
      time += Math.min(400, now - last) / 1000;
      last = now;
      paint();
    });
    api.onDispose(() => {
      removeEventListener("resize", fit);
      document.body.classList.remove("flowing");
    });
  }
});
