Crystal.plugin({
  id: "beat-ring",
  name: "Круг под бит",
  icon: "⭕",
  description: "Большой круг на фоне плеера и вокруг обложки в карточке. Лучи повторяют звук песни: в спокойной он дышит медленно и мягко, в агрессивной бьет резко и пускает волны",
  inspired: "Сайт CrystalDiscord",
  tags: ["Интерфейс"],
  defaultEnabled: true,
  start(api) {
    const SPOKES = 180;
    const HALF = SPOKES / 2;
    const LAYERS = [[.3, .34], [.62, .62], [9, .95]];
    api.ui.css(`
      .beat-ring { position: absolute; z-index: -1; pointer-events: none; opacity: 0; transition: opacity 1.2s; }
      .beat-ring.on { opacity: .27; }
      .fullscreen .beat-ring { z-index: 0; }
      .fullscreen .beat-ring.on { opacity: .8; }
      body.eco .beat-ring { display: none; }
    `);
    const main = api.ui.element('<canvas class="beat-ring" aria-hidden="true"></canvas>', api.ui.$("#main"));
    const card = api.ui.element('<canvas class="beat-ring" aria-hidden="true"></canvas>', api.ui.$("#fullscreen"));
    api.ui.$("#fsWave").after(card);
    const stage = api.ui.$("#fsStage");
    const room = api.ui.$("#main");
    const spokes = new Float32Array(HALF + 1);
    const grain = Float32Array.from({ length: HALF + 1 }, (_, i) => .5 + .5 * Math.sin(i * 12.9898) * Math.cos(i * 4.1414));
    let shocks = [];
    let turn = 0;
    let last = 0;
    let armed = true;
    let raf = 0;
    let color = "#ffffff";

    const move = (now, sound) => {
      const passed = Math.min(64, now - last);
      last = now;
      const { drive, bands, bass } = sound;
      turn += passed * (.00004 + drive * .00034 + bass * drive * .0009);
      const sharp = Math.min(1, passed / (70 - drive * 48));
      const fall = Math.min(1, passed / (420 - drive * 270));
      for (let i = 0; i <= HALF; i++) {
        const at = i / HALF * (bands.length - 1);
        const k = Math.floor(at);
        const part = (1 - Math.cos((at - k) * Math.PI)) / 2;
        const tone = bands[k] * (1 - part) + (bands[k + 1] ?? bands[k]) * part;
        const calm = .5 + .5 * Math.sin(i * .16 + now * .0011);
        const want = .07 + tone * (.2 + drive * .8) * (1 - drive * .5 + drive * .5 * grain[i] * 1.6) + calm * .1 * (1 - drive);
        spokes[i] += (want - spokes[i]) * (want > spokes[i] ? sharp : fall);
      }
      if (bass < .3) armed = true;
      if (armed && bass > .55 && drive > .35) {
        armed = false;
        shocks.push({ age: 0, power: drive });
      }
      shocks = shocks.filter(s => (s.age += passed / 900) < 1);
    };

    const place = (canvas, x, y, half) => {
      const at = [x - half, y - half, half * 2].map(Math.round);
      if (canvas.place === at.join()) return;
      canvas.place = at.join();
      Object.assign(canvas.style, { left: at[0] + "px", top: at[1] + "px", width: at[2] + "px", height: at[2] + "px" });
      canvas.width = canvas.height = at[2];
    };

    const paint = (canvas, x, y, r, half, sound, long = 1) => {
      if (half < 20) return;
      place(canvas, x, y, half);
      const g = canvas.getContext("2d");
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, canvas.width, canvas.height);
      g.translate(half, half);
      g.strokeStyle = color;
      g.lineCap = "round";
      const size = r * (1 + sound.bass * (.015 + sound.drive * .07));
      const reach = r * (.3 + sound.drive * .22) * long;
      shocks.forEach(s => {
        g.globalAlpha = (1 - s.age) ** 2 * .5 * s.power;
        g.lineWidth = 1 + (1 - s.age) * 3;
        g.beginPath();
        g.arc(0, 0, size * (1 + s.age * .75), 0, Math.PI * 2);
        g.stroke();
      });
      g.rotate(turn);
      g.lineWidth = Math.max(1.6, r * .0105);
      let low = 0;
      LAYERS.forEach(([high, alpha]) => {
        g.globalAlpha = alpha;
        g.beginPath();
        for (let i = 0; i < SPOKES; i++) {
          const v = spokes[i <= HALF ? i : SPOKES - i];
          if (v < low || v >= high) continue;
          const a = i / SPOKES * Math.PI * 2 - Math.PI / 2;
          const cx = Math.cos(a);
          const cy = Math.sin(a);
          g.moveTo(cx * size, cy * size);
          g.lineTo(cx * (size + reach * v), cy * (size + reach * v));
        }
        g.stroke();
        low = high;
      });
      g.globalAlpha = .28;
      g.lineWidth = 1;
      g.beginPath();
      [.972, .944, .916].forEach(k => { g.moveTo(size * k, 0); g.arc(0, 0, size * k, 0, Math.PI * 2); });
      g.stroke();
    };

    const fadeUnder = (canvas, top, from, to) => {
      const g = canvas.getContext("2d");
      const veil = g.createLinearGradient(0, from - top, 0, to - top);
      veil.addColorStop(0, "#000000");
      veil.addColorStop(1, "#00000026");
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = "destination-in";
      g.fillStyle = veil;
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.globalCompositeOperation = "source-over";
    };

    const draw = now => {
      const sound = Crystal.pulse.read(now);
      move(now, sound);
      if (Crystal.card.isOpen()) {
        const c = stage.getBoundingClientRect();
        const r = c.width * .75;
        paint(card, c.left + c.width / 2, c.top + c.height / 2, r, r * 1.6, sound, .55);
        fadeUnder(card, card.offsetTop, innerHeight * .54, innerHeight * .66);
      } else {
        const w = room.clientWidth;
        const h = room.clientHeight;
        const least = Math.min(w, h);
        paint(main, w / 2, h / 2, least * .33, least / 2, sound);
      }
    };
    const readColor = () => { color = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#ffffff"; };
    const show = on => [main, card].forEach(c => c.classList.toggle("on", on));

    let until = 0;
    const fade = now => {
      raf = 0;
      if (!api.audio.paused || now > until) return;
      raf = requestAnimationFrame(fade);
      if (Crystal.pace.due(now)) draw(now);
    };
    api.on("frame", () => draw(performance.now()));
    api.on("accent", readColor);
    api.on("play", () => { readColor(); last = performance.now(); show(true); });
    api.on("pause", () => {
      show(false);
      until = performance.now() + 1300;
      if (!raf && !api.state.eco) raf = requestAnimationFrame(fade);
    });
    api.onDispose(() => cancelAnimationFrame(raf));
    readColor();
    show(!api.audio.paused);
  }
});
