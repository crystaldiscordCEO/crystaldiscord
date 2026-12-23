Crystal.plugin({
  id: "vinyl",
  name: "Виниловая пластинка",
  icon: "💿",
  description: "Обложка превращается в пластинку и крутится, пока играет музыка. На паузе плавно замирает",
  inspired: "тема Turntable для Spicetify",
  tags: ["Интерфейс"],
  defaultEnabled: false,
  start(api) {
    api.ui.css(`
      .np-cover, .fs-cover { border-radius: 50% !important; }
      .fs-cover::before, .np-cover::before { content: ""; position: absolute; inset: 0; border-radius: 50%; background: radial-gradient(circle, var(--bg) 0 7%, #fff6 7.4% 8%, transparent 8.4%), repeating-radial-gradient(circle, transparent 0 3px, #0003 3px 4px); }
      .np-cover { position: relative; }
      .fs-cover::after { border-radius: 50%; }
    `);
    const discs = ["#npCover", "#fsCover"].map(s => api.ui.$(s)).filter(Boolean);
    const TURN = 9000;
    let raf = 0;
    let last = 0;
    let speed = 0;
    let angle = 0;
    const spin = now => {
      raf = 0;
      const goal = api.audio.paused || api.state.eco || Crystal.pace.away() ? 0 : 1;
      if (goal || speed > .01) raf = requestAnimationFrame(spin);
      if (raf && !Crystal.pace.due(now)) return;
      const passed = Math.min(100, now - (last || now));
      last = raf && now;
      speed = raf ? speed + (goal - speed) * Math.min(1, passed / 270) : 0;
      angle = (angle + passed / TURN * 360 * speed) % 360;
      discs.forEach(el => { el.style.rotate = `${angle.toFixed(2)}deg`; });
    };
    const kick = () => { if (!raf) raf = requestAnimationFrame(spin); };
    ["play", "pause", "seen", "setting"].forEach(name => api.on(name, kick));
    api.onDispose(() => {
      cancelAnimationFrame(raf);
      discs.forEach(el => { el.style.rotate = ""; });
    });
    kick();
  }
});
