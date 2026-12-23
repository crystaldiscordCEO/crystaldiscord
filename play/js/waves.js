"use strict";

(() => {
  const LINES = 7;

  function paint(canvas, { time, energy, color, height = 0.32, spread = 0, thick = 1, fade = false }) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, w > 900 ? 1.25 : 2);
    const cw = Math.round(w * dpr);
    const ch = Math.round(h * dpr);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = color;
    if (fade) {
      const line = ctx.createLinearGradient(0, 0, w, 0);
      line.addColorStop(0.4, color);
      line.addColorStop(0.62, `color-mix(in srgb, ${color} 33%, transparent)`);
      ctx.strokeStyle = line;
    }
    for (let i = 0; i < LINES; i++) {
      const k = i / (LINES - 1);
      const shift = (k - 0.5) * spread * h;
      ctx.beginPath();
      ctx.lineWidth = (i === 3 ? 2 : 1) * thick;
      ctx.globalAlpha = 0.12 + (1 - Math.abs(k - 0.5) * 2) * 0.55;
      for (let x = 0; x <= w + 6; x += 6) {
        const u = x / w;
        const env = Math.sin(Math.PI * Math.min(1, u)) ** 2;
        const pulse = 1 + 0.25 * Math.sin(time * 4.2) * energy;
        const swing = Math.sin(u * 7 + time * (0.9 + k) + k * 2.2) * 0.7 + Math.sin(u * 13 - time * 1.6 + k) * 0.3;
        const y = h / 2 + env * (shift + pulse * energy * h * height * swing * (0.4 + k * 0.6));
        x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  Crystal.waves = { paint };
})();
