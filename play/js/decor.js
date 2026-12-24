"use strict";

Crystal.decor = (() => {
  const { state, audio, events } = Crystal;
  const TAU = Math.PI * 2;
  const REACH = 1.6;
  const QUIET = { bands: new Float32Array(12), bass: 0, high: 0, drive: 0 };

  const rnd = n => { const v = Math.sin(n * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
  const spread = i => (i * .618034 + .13) % 1;
  const turn = (a, r) => [Math.cos(a) * r, Math.sin(a) * r];
  const wave = x => .5 - .5 * Math.cos(x * TAU);
  const sprites = new Map();
  const glow = (g, x, y, r, color, alpha = 1) => {
    let sprite = sprites.get(color);
    if (!sprite) {
      sprite = document.createElement("canvas");
      sprite.width = sprite.height = 64;
      const s = sprite.getContext("2d");
      const light = s.createRadialGradient(32, 32, 0, 32, 32, 32);
      light.addColorStop(0, color);
      light.addColorStop(.35, color + "9e");
      light.addColorStop(1, color + "00");
      s.fillStyle = light;
      s.fillRect(0, 0, 64, 64);
      sprites.set(color, sprite);
    }
    g.globalAlpha = Math.max(0, Math.min(1, alpha));
    g.drawImage(sprite, x - r, y - r, r * 2, r * 2);
    g.globalAlpha = 1;
  };
  const circle = (g, r, width, color, alpha = 1) => {
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.arc(0, 0, r, 0, TAU);
    g.stroke();
    g.globalAlpha = 1;
  };
  const behind = (g, draw) => {
    g.save();
    g.beginPath();
    g.rect(-2, -2, 4, 4);
    g.arc(0, 0, .985, 0, TAU, true);
    g.clip();
    draw();
    g.restore();
  };
  const placed = (g, x, y, angle, size, draw) => {
    g.save();
    g.translate(x, y);
    g.rotate(angle);
    g.scale(size, size);
    draw();
    g.restore();
  };
  const sparkle = (g, x, y, size, color, alpha = 1) => placed(g, x, y, 0, size, () => {
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, -1);
    g.quadraticCurveTo(.12, -.12, 1, 0);
    g.quadraticCurveTo(.12, .12, 0, 1);
    g.quadraticCurveTo(-.12, .12, -1, 0);
    g.quadraticCurveTo(-.12, -.12, 0, -1);
    g.fill();
    g.globalAlpha = 1;
  });
  const petal = (g, x, y, angle, size, flat, alpha = 1) => placed(g, x, y, angle, size, () => {
    g.scale(1, flat);
    g.globalAlpha = alpha;
    const tone = g.createLinearGradient(0, -1, 0, 1);
    tone.addColorStop(0, "#ffe6f1");
    tone.addColorStop(1, "#ff8cbc");
    g.fillStyle = tone;
    g.beginPath();
    g.moveTo(0, 1);
    g.bezierCurveTo(-1, .3, -.8, -.9, -.18, -1);
    g.lineTo(0, -.78);
    g.lineTo(.18, -1);
    g.bezierCurveTo(.8, -.9, 1, .3, 0, 1);
    g.fill();
    g.globalAlpha = 1;
  });
  const heart = (g, x, y, angle, size, color, alpha = 1) => placed(g, x, y, angle, size, () => {
    g.globalAlpha = alpha;
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(0, 1);
    g.bezierCurveTo(-1.5, 0, -1, -1.15, 0, -.45);
    g.bezierCurveTo(1, -1.15, 1.5, 0, 0, 1);
    g.fill();
    g.globalAlpha = 1;
  });
  const note = (g, x, y, angle, size, color, alpha, pair) => placed(g, x, y, angle, size, () => {
    g.globalAlpha = alpha;
    g.fillStyle = g.strokeStyle = color;
    g.lineWidth = .16;
    const head = hx => { g.beginPath(); g.ellipse(hx, .72, .34, .25, -.35, 0, TAU); g.fill(); };
    const stem = sx => { g.beginPath(); g.moveTo(sx, .66); g.lineTo(sx, -.9); g.stroke(); };
    if (pair) {
      head(-.62);
      head(.5);
      stem(-.34);
      stem(.78);
      g.beginPath();
      g.moveTo(-.42, -.95);
      g.lineTo(.86, -1.15);
      g.lineTo(.86, -.72);
      g.lineTo(-.42, -.52);
      g.fill();
    } else {
      head(0);
      stem(.28);
      g.beginPath();
      g.moveTo(.2, -.95);
      g.bezierCurveTo(.4, -.45, 1, -.4, .72, .22);
      g.bezierCurveTo(.78, -.2, .4, -.3, .2, -.4);
      g.fill();
    }
    g.globalAlpha = 1;
  });

  const FRAMES = {
    crystals: { name: "Кристаллы", pose: 1.1, draw(g, t, b) {
      const light = t * .9;
      behind(g, () => {
        for (let i = 0; i < 25; i++) {
          const a = i / 25 * TAU + (rnd(i) - .5) * .14;
          const long = (.15 + rnd(i + 4) ** 2 * .36) * (1 + b.bass * .45);
          const half = .1 + rnd(i + 8) * .05;
          const shine = Math.max(0, Math.cos(a - light)) ** 6;
          placed(g, 0, 0, a, 1, () => {
            const left = g.createLinearGradient(.96, 0, 1.02 + long, 0);
            left.addColorStop(0, `rgba(${150 + shine * 105},${168 + shine * 87},${190 + shine * 65},.95)`);
            left.addColorStop(1, `rgba(255,255,255,${.75 + shine * .25})`);
            g.fillStyle = left;
            g.beginPath();
            g.moveTo(.95, -half);
            g.lineTo(1 + long * .72, -half * .5);
            g.lineTo(1.02 + long, 0);
            g.lineTo(.95, half * .15);
            g.fill();
            g.fillStyle = `rgba(${58 + shine * 160},${70 + shine * 160},${92 + shine * 150},.95)`;
            g.beginPath();
            g.moveTo(.95, half * .15);
            g.lineTo(1.02 + long, 0);
            g.lineTo(1 + long * .66, half * .7);
            g.lineTo(.95, half);
            g.fill();
          });
        }
      });
      circle(g, 1, .035, "#eef4ff", .9);
      for (let i = 0; i < 4; i++) {
        const s = wave(t * .45 + i / 4);
        const [x, y] = turn(rnd(i + Math.floor(t * .45 + i / 4) * 7) * TAU, 1.22);
        sparkle(g, x, y, .2 * s, "#ffffff", s);
      }
    } },
    phones: { name: "Наушники", pose: .4, draw(g, t, b) {
      const hit = audio.paused ? wave(t * .8) * .5 : b.bass;
      [-1, 1].forEach(side => {
        for (let i = 0; i < 3; i++) {
          const life = (t * .8 + i / 3) % 1;
          g.globalAlpha = (1 - life) * (.35 + hit * .65);
          g.strokeStyle = "#ffffff";
          g.lineWidth = .035;
          g.beginPath();
          g.arc(side * 1.02, .12, .24 + life * .34, side > 0 ? -.8 : Math.PI - .8, side > 0 ? .8 : Math.PI + .8);
          g.stroke();
        }
      });
      g.globalAlpha = 1;
      const band = g.createLinearGradient(-1, -1, 1, -1);
      ["#5e5e5e", "#ffffff", "#9b9b9b", "#ffffff", "#5e5e5e"].forEach((c, i) => band.addColorStop(i / 4, c));
      g.lineCap = "round";
      g.strokeStyle = "#0b0b0b";
      g.lineWidth = .2;
      g.beginPath();
      g.arc(0, .02, 1.13, Math.PI * 1.02, Math.PI * 1.98);
      g.stroke();
      g.strokeStyle = band;
      g.lineWidth = .13;
      g.stroke();
      [-1, 1].forEach(side => placed(g, side * 1.05, .14, side * .06, 1 + hit * .05, () => {
        const cup = g.createLinearGradient(0, -.42, 0, .42);
        cup.addColorStop(0, "#fafafa");
        cup.addColorStop(.5, "#a9a9a9");
        cup.addColorStop(1, "#5b5b5b");
        g.fillStyle = "#0b0b0b";
        g.beginPath();
        g.roundRect(side > 0 ? -.27 : -.05, -.4, .32, .8, .15);
        g.fill();
        g.fillStyle = cup;
        g.beginPath();
        g.roundRect(side > 0 ? -.12 : -.16, -.42, .28, .84, .14);
        g.fill();
        glow(g, side * .03, 0, .2 + hit * .16, "#ffffff", .5 + hit * .5);
      }));
      g.lineCap = "butt";
    } },
    fire: { name: "Пламя", pose: 3.1, draw(g, t, b) {
      const hot = 1 + b.bass * .55;
      behind(g, () => {
        g.globalCompositeOperation = "lighter";
        glow(g, 0, -.1, 1.5, "#ff5a14", .5 * hot);
        for (let i = 0; i < 120; i++) {
          const base = i % 40;
          const life = (t * (.8 + rnd(base) * .45) + i / 120 * 3 + rnd(i)) % 1;
          const a = base / 40 * TAU;
          const [x, y] = turn(a, 1);
          const lift = life * (.34 + rnd(base + 3) * .3 + Math.max(0, -Math.sin(a)) * .12) * hot;
          const size = (.21 + rnd(i + 5) * .05) * (1 - life) ** .8 + .02;
          glow(g, x * (1 + .05 * (1 - life)) + Math.sin(t * 5 + base * 1.9) * .06 * life, y * (1 + .05 * (1 - life)) - lift, size, life < .25 ? "#ffd977" : life < .55 ? "#ff8a26" : "#e2380f", (1 - life) * .62);
        }
        g.globalCompositeOperation = "source-over";
      });
      circle(g, 1, .05, "#ff9a3d", .85);
      circle(g, 1, .02, "#fff0c2", .9);
    } },
    bolt: { name: "Молния", pose: .33, draw(g, t, b) {
      circle(g, 1.06, .16, "#2f8cff", .13 + b.bass * .15);
      circle(g, 1.04, .03, "#8fdcff", .55);
      g.lineJoin = "round";
      for (let k = 0; k < 5; k++) {
        const seed = Math.floor(t * 11 + k * .37) * 5 + k * 131;
        const from = rnd(seed) * TAU;
        const long = .45 + rnd(seed + 1) * (1 + b.bass);
        const points = Array.from({ length: 13 }, (_, i) => turn(from + long * i / 12, 1.09 + (rnd(seed + i * 7 + 2) - .5) * .3 * Math.sin(Math.PI * i / 12)));
        const spike = turn(from + long * .55, 1.36 + rnd(seed + 3) * .18);
        const path = new Path2D();
        points.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
        path.moveTo(...points[6]);
        path.lineTo((points[6][0] + spike[0]) / 2 + (rnd(seed + 5) - .5) * .12, (points[6][1] + spike[1]) / 2 + (rnd(seed + 6) - .5) * .12);
        path.lineTo(...spike);
        [["#2f8cff", .15, .3], ["#7fd6ff", .065, .75], ["#ffffff", .026, 1]].forEach(([color, width, alpha]) => {
          g.globalAlpha = alpha;
          g.strokeStyle = color;
          g.lineWidth = width;
          g.stroke(path);
        });
      }
      g.globalAlpha = 1;
    } },
    stardust: { name: "Звездная пыль", pose: 2, draw(g, t, b) {
      for (let i = 0; i < 90; i++) {
        const [x, y] = turn(rnd(i) * TAU + t * (.1 + rnd(i + 2) * .16), 1.05 + (rnd(i + 5) + rnd(i + 6) - 1) * .13 + rnd(i + 7) ** 5 * .3);
        glow(g, x, y, .025 + rnd(i + 8) * .035, i % 3 ? "#ffffff" : "#ffd98a", .35 + .65 * wave(t * (.4 + rnd(i + 3)) + rnd(i + 4)));
      }
      for (let i = 0; i < 7; i++) {
        const phase = t * .4 + i / 7;
        const s = wave(phase);
        const [x, y] = turn(rnd(i * 3 + Math.floor(phase) * 11) * TAU, 1.12 + rnd(i + 20) * .14);
        glow(g, x, y, .26 * s, i % 2 ? "#ffd98a" : "#ffffff", s * .5);
        sparkle(g, x, y, (.17 + rnd(i) * .1 + b.bass * .08) * s, i % 2 ? "#ffe9b8" : "#ffffff", s);
      }
    } },
    sakura: { name: "Сакура", pose: 1.6, draw(g, t) {
      circle(g, 1.01, .035, "#ffb3d1", .9);
      const flower = (x, y, size, angle) => {
        for (let k = 0; k < 5; k++) {
          const a = angle + k / 5 * TAU;
          petal(g, x + Math.sin(a) * size * .8, y - Math.cos(a) * size * .8, a, size * .78, 1);
        }
        glow(g, x, y, size * .7, "#ff5f97", .55);
        for (let k = 0; k < 6; k++) { const [px, py] = turn(k / 6 * TAU + angle, size * .34); glow(g, x + px, y + py, size * .16, "#fff3b0"); }
      };
      const sway = Math.sin(t * .9) * .06;
      flower(...turn(-2.42 + sway * .2, 1.06), .27, sway);
      flower(...turn(-2.92 + sway * .2, 1.12), .18, .6 - sway);
      flower(...turn(-2.02 + sway * .2, 1.12), .16, 1.1 + sway);
      for (let i = 0; i < 9; i++) {
        const life = (t * (.13 + rnd(i) * .07) + rnd(i + 30)) % 1;
        const a = -2.1 + life * (2.7 + rnd(i + 2)) * (i % 2 ? 1 : -1);
        const [x, y] = turn(a, 1.1 + Math.sin(t * 1.4 + i) * .1 + life * .22);
        petal(g, x, y, t * (1 + rnd(i)) + i, .085 + rnd(i + 5) * .04, .45 + .55 * Math.abs(Math.sin(t * 1.7 + i)), Math.min(1, life * 6, (1 - life) * 4));
      }
    } },
    vinyl: { name: "Пластинка", pose: .5, draw(g, t, b) {
      behind(g, () => {
        const disc = g.createRadialGradient(0, 0, .9, 0, 0, 1.5);
        disc.addColorStop(0, "#1b1b1b");
        disc.addColorStop(.12, "#050505");
        disc.addColorStop(1, "#161616");
        g.fillStyle = disc;
        g.beginPath();
        g.arc(0, 0, 1.5, 0, TAU);
        g.fill();
        for (let r = 1.1; r < 1.47; r += .038) circle(g, r, .008, "#ffffff", .1 + .08 * rnd(r * 90));
        circle(g, 1.29, .022, "#000000");
        const sheen = g.createConicGradient(.6 + Math.sin(t * .5) * .25, 0, 0);
        [[0, 0], [.07, .5 + b.bass * .3], [.14, 0], [.5, 0], [.57, .36 + b.bass * .25], [.64, 0], [1, 0]].forEach(([p, v]) => sheen.addColorStop(p, `rgba(255,255,255,${v})`));
        g.fillStyle = sheen;
        g.beginPath();
        g.arc(0, 0, 1.49, 0, TAU);
        g.fill();
        const [x, y] = turn(t * 2.2, 1.29);
        glow(g, x, y, .07, "#ffffff", .7);
        circle(g, 1.495, .02, "#ffffff", .35);
      });
      circle(g, 1, .045, "#ffffff", .92);
    } },
    eq: { name: "Эквалайзер", pose: .9, draw(g, t, b) {
      const bars = 56;
      g.lineCap = "round";
      g.lineWidth = .052;
      for (let i = 0; i < bars; i++) {
        const half = i <= bars / 2 ? i : bars - i;
        const spot = half / (bars / 2) * 11;
        const low = Math.floor(spot);
        const tone = audio.paused ? .28 + .72 * wave(t * .55 + half * .061) * wave(t * .31 + half * .13) : b.bands[low] * (1 - spot + low) + (b.bands[low + 1] ?? b.bands[low]) * (spot - low);
        const a = i / bars * TAU - Math.PI / 2;
        const top = 1.1 + .05 + Math.min(1, tone) * .36;
        const tint = g.createLinearGradient(...turn(a, 1.08), ...turn(a, 1.5));
        tint.addColorStop(0, "#8c8c8c");
        tint.addColorStop(1, "#ffffff");
        g.strokeStyle = tint;
        g.beginPath();
        g.moveTo(...turn(a, 1.1));
        g.lineTo(...turn(a, top));
        g.stroke();
      }
      g.lineCap = "butt";
      circle(g, 1.01, .025, "#ffffff", .75);
    } },
    saturn: { name: "Сатурн", pose: 1.2, draw(g, t, b) {
      const tilt = -.36;
      const bands = [[1.24, "#8d7a5a", .05], [1.33, "#e8d3a4", .09], [1.43, "#bfa273", .05], [1.51, "#fff1cf", .035]];
      const half = front => placed(g, 0, 0, tilt, 1, () => {
        bands.forEach(([r, color, width]) => {
          g.strokeStyle = color;
          g.lineWidth = width;
          g.beginPath();
          g.ellipse(0, 0, r, r * .3, 0, front ? 0 : Math.PI, front ? Math.PI : TAU);
          g.stroke();
        });
        for (let i = 0; i < 26; i++) {
          const a = rnd(i) * TAU + t * (.5 + rnd(i + 2) * .25);
          if (Math.sin(a) > 0 !== front) continue;
          const r = 1.22 + rnd(i + 4) * .3;
          glow(g, Math.cos(a) * r, Math.sin(a) * r * .3, .035, "#ffffff", .8);
        }
        const a = t * .8;
        if (Math.sin(a) > 0 === front) {
          glow(g, Math.cos(a) * 1.46, Math.sin(a) * .5, .2, "#ffe3a3", .5 + b.bass * .5);
          glow(g, Math.cos(a) * 1.46, Math.sin(a) * .5, .1, "#ffffff");
        }
      });
      for (let i = 0; i < 12; i++) { const [x, y] = turn(rnd(i + 60) * TAU, 1.15 + rnd(i + 70) * .4); glow(g, x, y, .03, "#ffffff", wave(t * .5 + rnd(i))); }
      behind(g, () => half(false));
      circle(g, 1, .03, "#e8d3a4", .8);
      half(true);
    } },
    neon: { name: "Неон", pose: 1, draw(g, t, b) {
      const flick = Math.sin(t * 2.1) > -.92 || Math.sin(t * 61) > 0 ? 1 : .35;
      g.globalCompositeOperation = "lighter";
      [["#ff2f9e", -.045, -.02, 1], ["#19d8ff", .045, .02, flick]].forEach(([color, x, y, on]) => {
        g.save();
        g.translate(x, y);
        [[.34, .1], [.2, .16], [.1, .32]].forEach(([width, alpha]) => circle(g, 1.09, width, color, alpha * on * (1 + b.bass)));
        circle(g, 1.09, .05, color, on);
        g.restore();
      });
      g.globalCompositeOperation = "source-over";
      circle(g, 1.075, .018, "#ffffff", .85 * flick);
    } },
    comet: { name: "Кометы", pose: .7, draw(g, t, b) {
      circle(g, 1.1, .012, "#ffffff", .25);
      g.globalCompositeOperation = "lighter";
      [0, Math.PI].forEach((start, k) => {
        const head = start + t * 1.5;
        for (let i = 46; i >= 0; i--) {
          const back = i / 46;
          const [x, y] = turn(head - back * 1.9, 1.1);
          glow(g, x, y, .035 + (1 - back) ** 2 * .1, k ? "#9fd4ff" : "#ffffff", (1 - back) ** 1.6);
        }
        for (let i = 0; i < 9; i++) {
          const life = (t * 1.1 + rnd(i + k * 20)) % 1;
          const [x, y] = turn(head - life * 1.3 - .05, 1.1 + (rnd(i + 4 + k * 9) - .5) * .5 * life);
          glow(g, x, y, .035 * (1 - life) + .008, "#ffffff", 1 - life);
        }
        const [x, y] = turn(head, 1.1);
        glow(g, x, y, .25 + b.bass * .12, k ? "#6cb8ff" : "#cfe6ff", .75);
        glow(g, x, y, .1, "#ffffff");
      });
      g.globalCompositeOperation = "source-over";
    } },
    garland: { name: "Гирлянда", pose: .6, draw(g, t, b) {
      const spot = a => turn(a, 1.09 + .035 * Math.sin(a * 9));
      g.strokeStyle = "#1f5a38";
      g.lineWidth = .045;
      g.beginPath();
      for (let i = 0; i <= 120; i++) g.lineTo(...spot(i / 120 * TAU));
      g.stroke();
      const colors = ["#ff4b4b", "#ffd24a", "#48e08a", "#4aa8ff"];
      for (let i = 0; i < 20; i++) {
        const a = (i + .5) / 20 * TAU;
        const [x, y] = spot(a);
        const on = .3 + .7 * wave(t * .5 + i % 4 / 4) + b.bass * .3;
        glow(g, x, y, .24, colors[i % 4], on * .75);
        placed(g, ...turn(a, 1.15), a - Math.PI / 2, 1, () => {
          g.globalAlpha = .55 + on * .45;
          g.fillStyle = colors[i % 4];
          g.beginPath();
          g.ellipse(0, .02, .048, .075, 0, 0, TAU);
          g.fill();
          g.globalAlpha = 1;
        });
        glow(g, ...turn(a, 1.16), .045, "#ffffff", on * .8);
      }
      const heaps = [[-2.5, .1], [-2.27, .15], [-2, .19], [-1.7, .21], [-1.4, .2], [-1.12, .16], [-.88, .11]];
      const cap = (color, drop) => {
        g.fillStyle = color;
        heaps.forEach(([a, r]) => {
          const [x, y] = turn(a, 1.07);
          g.beginPath();
          g.arc(x, y + drop, r, 0, TAU);
          g.fill();
        });
      };
      cap("#b9cfe8", .035);
      cap("#ffffff", 0);
      [[-2.12, .12], [-1.55, .17], [-1.2, .1]].forEach(([a, long]) => {
        const [x, y] = turn(a, .93);
        g.beginPath();
        g.roundRect(x - .045, y - .1, .09, .1 + long, .045);
        g.fill();
      });
      for (let i = 0; i < 10; i++) {
        const life = (t * .22 + rnd(i)) % 1;
        glow(g, (rnd(i + 5) - .5) * 2.9 + Math.sin(t + i) * .08, -1.5 + life * 3, .045, "#ffffff", Math.min(1, (1 - life) * 3));
      }
    } },
    crown: { name: "Корона", pose: 1.35, draw(g, t, b) {
      circle(g, 1.01, .05, "#d9a53a", .95);
      circle(g, 1.01, .016, "#fff0bd", .9);
      placed(g, -.3, -1.06 - Math.abs(Math.sin(t * 1.3)) * .025 - b.bass * .05, -.27, 1, () => {
        const gold = g.createLinearGradient(-.6, 0, .6, 0);
        ["#a86f13", "#ffe08a", "#d99a25", "#fff4c8", "#c5841c"].forEach((c, i) => gold.addColorStop(i / 4, c));
        g.fillStyle = gold;
        g.strokeStyle = "#7a4d08";
        g.lineWidth = .025;
        g.lineJoin = "round";
        g.beginPath();
        [[-.56, .2], [-.64, -.24], [-.33, -.02], [-.2, -.36], [0, -.06], [.2, -.36], [.33, -.02], [.64, -.24], [.56, .2]].forEach(([x, y]) => g.lineTo(x, y));
        g.closePath();
        g.fill();
        g.stroke();
        g.fillStyle = "#8f5c0e";
        g.fillRect(-.56, .09, 1.12, .025);
        [[-.64, -.26, "#ff5f7e"], [-.2, -.38, "#6cc4ff"], [.2, -.38, "#6cc4ff"], [.64, -.26, "#ff5f7e"]].forEach(([x, y, color]) => {
          g.fillStyle = color;
          g.beginPath();
          g.arc(x, y, .055, 0, TAU);
          g.fill();
          glow(g, x - .015, y - .02, .03, "#ffffff", .9);
        });
        const glint = (t * .35) % 1 * 2.6 - 1.3;
        g.globalCompositeOperation = "source-atop";
        glow(g, glint, -.05, .3, "#ffffff", .85);
        g.globalCompositeOperation = "source-over";
      });
      for (let i = 0; i < 4; i++) {
        const phase = t * .5 + i / 4;
        const s = wave(phase);
        sparkle(g, -.3 + (rnd(i + Math.floor(phase) * 5) - .5) * 1.7, -1.28 + (rnd(i + 9 + Math.floor(phase) * 3) - .5) * .5, .15 * s, "#fff6d5", s);
      }
    } },
    hearts: { name: "Сердца", pose: 2.2, draw(g, t, b) {
      circle(g, 1.01, .04, "#ff7aa8", .9);
      for (let i = 0; i < 15; i++) {
        const life = (t * (.2 + rnd(i) * .12) + rnd(i + 40)) % 1;
        const side = i % 2 ? 1 : -1;
        const a = Math.PI / 2 - side * (.25 + life * 2.3);
        const [x, y] = turn(a, 1.12 + rnd(i + 2) * .2 + Math.sin(t * 2 + i) * .04);
        const size = (.07 + rnd(i + 6) * .07) * (1 + b.bass * .4) * Math.min(1, life * 5);
        glow(g, x, y, size * 2.2, "#ff3d7f", .35 * (1 - life));
        heart(g, x, y, Math.sin(t * 1.6 + i) * .35, size, i % 3 ? "#ff5c93" : "#ffc1d6", Math.min(1, (1 - life) * 3));
      }
    } }
  };

  const EFFECTS = {
    snow: { name: "Снегопад", draw(g, w, h, t) {
      for (let i = 0; i < 70; i++) {
        const deep = rnd(i + 3);
        const y = ((t * (.045 + deep * .07) + rnd(i)) % 1) * (h + 30) - 15;
        glow(g, spread(i) * w + Math.sin(t * (.5 + deep) + i) * 14, y, 1.6 + deep * 4.4, "#ffffff", .35 + deep * .6);
      }
    } },
    petals: { name: "Лепестки", draw(g, w, h, t) {
      for (let i = 0; i < 20; i++) {
        const life = (t * (.06 + rnd(i) * .06) + rnd(i + 11)) % 1;
        petal(g, (spread(i) * 1.3 - life * .3) * w + Math.sin(t * .9 + i) * 16, life * (h + 40) - 20, t * (.6 + rnd(i + 2)) + i, 5 + rnd(i + 8) * 5, .35 + .65 * Math.abs(Math.sin(t * 1.3 + i * 2)), .9);
      }
    } },
    embers: { name: "Искры", draw(g, w, h, t, b) {
      g.globalCompositeOperation = "lighter";
      for (let i = 0; i < 46; i++) {
        const life = (t * (.1 + rnd(i) * .16) + rnd(i + 21)) % 1;
        const x = spread(i) * w + Math.sin(t * 1.4 + i * 1.7) * 12 + Math.sin(life * 6 + i) * 9;
        const size = (1.2 + rnd(i + 8) * 2.6) * (1 - life * .6) * (1 + b.bass * .6);
        glow(g, x, h + 10 - life * h * (.7 + rnd(i + 3) * .5), size * 3, i % 3 ? "#ff7a2a" : "#ffc861", (1 - life) * .55);
        glow(g, x, h + 10 - life * h * (.7 + rnd(i + 3) * .5), size, "#fff1cf", 1 - life);
      }
      glow(g, w / 2, h + 40, w * .7, "#ff5a1f", .22 + b.bass * .25);
      g.globalCompositeOperation = "source-over";
    } },
    rain: { name: "Дождь", draw(g, w, h, t) {
      g.lineCap = "round";
      for (let i = 0; i < 60; i++) {
        const deep = .4 + rnd(i + 3) * .6;
        const life = (t * (.9 + deep * .7) + rnd(i)) % 1;
        const x = spread(i) * (w + 60) - life * 26;
        const y = life * (h + 60) - 30;
        g.globalAlpha = .12 + deep * .3;
        g.strokeStyle = "#cfe4ff";
        g.lineWidth = deep * 1.4;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + 5 * deep, y - 20 * deep);
        g.stroke();
      }
      for (let i = 0; i < 9; i++) {
        const life = (t * .9 + rnd(i + 30)) % 1;
        const n = Math.floor(t * .9 + rnd(i + 30));
        g.globalAlpha = (1 - life) * .5;
        g.lineWidth = 1;
        g.beginPath();
        g.ellipse(rnd(i + n * 13) * w, h - 6 - rnd(i + n * 5) * 26, 3 + life * 16, 1 + life * 4.5, 0, 0, TAU);
        g.stroke();
      }
      g.globalAlpha = 1;
      g.lineCap = "butt";
    } },
    notes: { name: "Ноты", draw(g, w, h, t, b) {
      for (let i = 0; i < 15; i++) {
        const life = (t * (.07 + rnd(i) * .07) + rnd(i + 13)) % 1;
        note(g, spread(i) * w + Math.sin(t * .8 + i) * 18, h + 20 - life * (h + 50), Math.sin(t * .9 + i) * .4, (7 + rnd(i + 2) * 7) * (1 + b.bass * .35), "#ffffff", Math.min(1, life * 5, (1 - life) * 2.4) * .8, i % 2);
      }
    } },
    bubbles: { name: "Пузыри", draw(g, w, h, t) {
      for (let i = 0; i < 22; i++) {
        const life = (t * (.06 + rnd(i) * .08) + rnd(i + 17)) % 1;
        const r = 4 + rnd(i + 2) ** 2 * 17;
        const x = spread(i) * w + Math.sin(t * 1.1 + i) * 9;
        const y = h + 25 - life * (h + 60);
        const alpha = Math.min(1, (1 - life) * 4);
        g.globalAlpha = alpha * .6;
        g.strokeStyle = "#ffffff";
        g.lineWidth = 1;
        g.beginPath();
        g.arc(x, y, r, 0, TAU);
        g.stroke();
        glow(g, x + r * .25, y + r * .3, r * .9, "#9fd8ff", alpha * .16);
        glow(g, x - r * .4, y - r * .42, r * .3, "#ffffff", alpha * .95);
      }
    } },
    meteors: { name: "Звездопад", draw(g, w, h, t, b) {
      for (let i = 0; i < 60; i++) glow(g, spread(i) * w, rnd(i + 90) * h, 1.2 + rnd(i + 4) * 2, "#dfeaff", .2 + .8 * wave(t * (.2 + rnd(i + 6) * .4) + rnd(i + 2)));
      g.lineCap = "round";
      for (let i = 0; i < 6; i++) {
        const phase = t * (.3 + b.bass * .02) + i / 6;
        const k = (phase % 1) / .55;
        const n = Math.floor(phase) + i * 17;
        if (k > 1) continue;
        const light = Math.sin(Math.PI * k);
        const long = 70 + rnd(n + 2) * 70;
        const x = (.35 + spread(n)) * w - k * w * .9;
        const y = rnd(n + 5) * h * .5 - 30 + k * w * .55;
        const tail = g.createLinearGradient(x, y, x + long, y - long * .61);
        tail.addColorStop(0, `rgba(255,255,255,${light})`);
        tail.addColorStop(.3, `rgba(168,204,255,${light * .6})`);
        tail.addColorStop(1, "rgba(120,160,255,0)");
        g.strokeStyle = tail;
        g.lineWidth = 2.4;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + long, y - long * .61);
        g.stroke();
        glow(g, x, y, 13, "#a9ccff", light * .8);
        glow(g, x, y, 5, "#ffffff", light);
      }
      g.lineCap = "butt";
    } },
    fireworks: { name: "Салют", draw(g, w, h, t) {
      const colors = ["#ffd24a", "#ff5f7e", "#5ad1ff", "#7dffb0", "#fff1d0", "#c79bff"];
      g.globalCompositeOperation = "lighter";
      g.lineCap = "round";
      for (let k = 0; k < 4; k++) {
        const phase = t * .42 + k / 4;
        const life = phase % 1;
        const n = Math.floor(phase) * 7 + k * 31;
        const x = (.15 + spread(n) * .7) * w;
        const top = (.14 + rnd(n + 1) * .38) * h;
        if (life < .2) {
          const y = h - (h - top) * (1 - (1 - life / .2) ** 2);
          for (let i = 0; i < 9; i++) glow(g, x + Math.sin(i + t * 9) * .6, y + i * 6, 4.2 - i * .4, i ? "#ffb65c" : "#ffffff", 1 - i / 9);
          continue;
        }
        const out = (life - .2) / .8;
        const color = colors[n % colors.length];
        const size = Math.min(w, h) * (.3 + rnd(n + 2) * .16);
        const far = part => 1 - (1 - Math.max(0, part)) ** 3.4;
        const fade = (1 - out) ** 1.25;
        if (out < .16) glow(g, x, top, size, color, (1 - out / .16) * .9);
        for (let i = 0; i < 64; i++) {
          const a = i / 64 * TAU + rnd(i + n) * .4;
          const reach = size * (.35 + rnd(i * 3 + n) * .65);
          const at = part => [x + Math.cos(a) * reach * far(part), top + Math.sin(a) * reach * far(part) + part * part * h * .09];
          const head = at(out);
          const blink = out > .45 ? .35 + .65 * wave(t * 5 + rnd(i)) : 1;
          g.globalAlpha = fade * .75 * blink;
          g.strokeStyle = color;
          g.lineWidth = 1.5;
          g.beginPath();
          g.moveTo(...at(out - .13));
          g.lineTo(...head);
          g.stroke();
          glow(g, ...head, 3.4, i % 3 ? color : "#ffffff", fade * blink);
        }
      }
      g.lineCap = "butt";
      g.globalAlpha = 1;
      g.globalCompositeOperation = "source-over";
    } },
    confetti: { name: "Конфетти", draw(g, w, h, t) {
      const colors = ["#ffd24a", "#ff5f7e", "#5ad1ff", "#7dffb0", "#c79bff", "#ffffff"];
      for (let i = 0; i < 64; i++) {
        const life = (t * (.12 + rnd(i) * .12) + rnd(i + 31)) % 1;
        const x = spread(i) * w + Math.sin(t * (1 + rnd(i + 4)) + i) * 22;
        placed(g, x, life * (h + 40) - 20, t * (1 + rnd(i + 6) * 2) + i, 3 + rnd(i + 9) * 3.4, () => {
          g.scale(1, Math.cos(t * (2.4 + rnd(i + 2) * 3) + i));
          g.globalAlpha = Math.min(1, (1 - life) * 4);
          g.fillStyle = colors[i % colors.length];
          g.fillRect(-1, -.55, 2, 1.1);
        });
      }
      g.globalAlpha = 1;
    } },
    dust: { name: "Золотая пыль", draw(g, w, h, t, b) {
      g.globalCompositeOperation = "lighter";
      for (let i = 0; i < 54; i++) {
        const life = (t * (.04 + rnd(i) * .06) + rnd(i + 41)) % 1;
        const x = spread(i) * w + Math.sin(t * .7 + i * 1.3) * 20;
        const y = h + 10 - life * (h + 20);
        const on = Math.min(1, life * 5, (1 - life) * 3) * (.25 + .75 * wave(t * (.4 + rnd(i + 5) * .8) + rnd(i)));
        const size = (1.2 + rnd(i + 7) * 2.6) * (1 + b.bass * .5);
        glow(g, x, y, size * 3.2, "#ffb52e", on * .4);
        glow(g, x, y, size, "#fff3c9", on);
        if (i % 9 === 0) sparkle(g, x, y, size * 3.4, "#fff3c9", on);
      }
      g.globalCompositeOperation = "source-over";
    } },
    fireflies: { name: "Светлячки", draw(g, w, h, t, b) {
      g.globalCompositeOperation = "lighter";
      for (let i = 0; i < 22; i++) {
        const x = w * (.5 + .48 * Math.sin(t * (.11 + rnd(i) * .13) + rnd(i + 5) * TAU));
        const y = h * (.5 + .48 * Math.sin(t * (.09 + rnd(i + 2) * .14) + rnd(i + 8) * TAU));
        const on = wave(t * (.16 + rnd(i + 3) * .2) + rnd(i)) * (1 + b.bass * .4);
        glow(g, x, y, 15, "#c8ff6a", on * .4);
        glow(g, x, y, 3, "#fbffdf", on);
      }
      g.globalCompositeOperation = "source-over";
    } },
    hearts: { name: "Сердечки", draw(g, w, h, t, b) {
      for (let i = 0; i < 18; i++) {
        const life = (t * (.07 + rnd(i) * .08) + rnd(i + 19)) % 1;
        const x = spread(i) * w + Math.sin(t * 1.1 + i) * 14;
        const y = h + 15 - life * (h + 40);
        const size = (5 + rnd(i + 2) * 7) * (1 + b.bass * .35);
        const alpha = Math.min(1, life * 6, (1 - life) * 2.2);
        glow(g, x, y, size * 2.4, "#ff3d7f", alpha * .3);
        heart(g, x, y, Math.sin(t * 1.3 + i) * .3, size, i % 3 ? "#ff5c93" : "#ffd0e0", alpha * .9);
      }
    } }
  };

  const alive = new Set();
  let raf = 0;

  const tick = now => {
    raf = 0;
    if (!alive.size || Crystal.pace.away() || state.eco) return;
    raf = requestAnimationFrame(tick);
    if (!Crystal.pace.due(now)) return;
    const sound = audio.paused ? QUIET : Crystal.pulse.read(now);
    alive.forEach(el => { if (el.seen) el.paint(now / 1000, sound); });
  };
  const wake = () => { if (!raf && alive.size) raf = requestAnimationFrame(tick); };
  events.on("seen", wake);
  events.on("setting", ({ key }) => { if (key === "eco") wake(); });
  const watcher = new IntersectionObserver(list => list.forEach(e => { e.target.seen = e.isIntersecting; }));

  class Drawn extends HTMLElement {
    connectedCallback() {
      if (this.canvas) this.canvas.remove();
      this.canvas = document.createElement("canvas");
      this.append(this.canvas);
      this.seen = true;
      this.hover = this.closest("[data-hover]");
      if (this.hasAttribute("still")) {
        this.enter = () => this.live(true);
        this.quit = () => this.live(false);
        this.hover?.addEventListener("pointerenter", this.enter);
        this.hover?.addEventListener("pointerleave", this.quit);
      }
      this.fit();
      this.live(!this.hasAttribute("still"));
    }
    disconnectedCallback() {
      alive.delete(this);
      watcher.unobserve(this);
      this.hover?.removeEventListener("pointerenter", this.enter);
      this.hover?.removeEventListener("pointerleave", this.quit);
    }
    live(on) {
      this.paint(this.pose(), QUIET);
      if (on) { alive.add(this); watcher.observe(this); wake(); } else { alive.delete(this); watcher.unobserve(this); }
    }
  }

  customElements.define("cf-deco", class extends Drawn {
    pose() { return FRAMES[this.getAttribute("kind")]?.pose || 1; }
    fit() {
      this.size = +this.getAttribute("size") * .82 * REACH;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      this.canvas.width = this.canvas.height = Math.ceil(this.size * dpr);
    }
    paint(t, sound) {
      const frame = FRAMES[this.getAttribute("kind")];
      if (!frame) return;
      const g = this.canvas.getContext("2d");
      const px = this.canvas.width;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, px, px);
      const k = px / 2 / REACH;
      g.setTransform(k, 0, 0, k, px / 2, px / 2);
      frame.draw(g, t, sound);
    }
  });

  customElements.define("cf-effect", class extends Drawn {
    pose() { return 7.3; }
    fit() {}
    paint(t, sound) {
      const effect = EFFECTS[this.getAttribute("kind")];
      const zoom = +this.getAttribute("zoom") || 1;
      const w = this.clientWidth / zoom;
      const h = this.clientHeight / zoom;
      if (!effect || !w || !h) return;
      const dpr = Math.min(devicePixelRatio || 1, 1.5) * zoom;
      const pw = Math.round(w * dpr);
      const ph = Math.round(h * dpr);
      if (this.canvas.width !== pw || this.canvas.height !== ph) { this.canvas.width = pw; this.canvas.height = ph; }
      const g = this.canvas.getContext("2d");
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      effect.draw(g, w, h, t, sound);
    }
  });

  const names = list => Object.fromEntries(Object.entries(list).map(([id, x]) => [id, x.name]));
  return { frames: names(FRAMES), effects: names(EFFECTS), reach: REACH };
})();
