"use strict";

Crystal.gems = (() => {
  const KINDS = [
    { id: "quartz", name: "Кварц", share: 36, sides: 6, wide: .3, body: .62, tip: .42, root: .12, wild: .16 },
    { id: "tourmaline", name: "Турмалин", share: 24, sides: 9, wide: .17, body: .86, tip: .2, root: .1, wild: .1 },
    { id: "fluorite", name: "Флюорит", share: 18, sides: 4, wide: .56, body: 0, tip: .72, root: .72, wild: .06 },
    { id: "topaz", name: "Топаз", share: 12, sides: 8, wide: .42, body: .34, tip: .36, root: .3, wild: .08 },
    { id: "diamond", name: "Алмаз", share: 7, sides: 10, wide: .62, body: .06, tip: .24, root: .74, wild: 0, table: .56 },
    { id: "opal", name: "Опал", share: 3, sides: 7, wide: .4, body: .42, tip: .34, root: .34, wild: .2, rainbow: true }
  ];
  const LEVELS = [
    { name: "Искра", from: 30, size: .62, shoots: 0 },
    { name: "Осколок", from: 5 * 60, size: .74, shoots: 1 },
    { name: "Кристалл", from: 20 * 60, size: .86, shoots: 3 },
    { name: "Друза", from: 60 * 60, size: .94, shoots: 5 },
    { name: "Жеода", from: 180 * 60, size: 1, shoots: 8 }
  ];
  const WHOLE = KINDS.reduce((sum, k) => sum + k.share, 0);
  const LIGHT = [-.46, .62, .64];
  const SHINE = [-.25, .34, .91];
  const LEAN = .26;
  const FULL = Math.PI * 2;

  const seedOf = text => [...text].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619), 2166136261) >>> 0;
  const dice = seed => () => {
    seed = seed + 0x6d2b79f5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };

  const kindOf = key => {
    let left = dice(seedOf(key))() * WHOLE;
    return KINDS.find(k => (left -= k.share) < 0) || KINDS[0];
  };
  const levelOf = sec => LEVELS.findLastIndex(l => sec >= l.from);
  const nextOf = sec => {
    const at = levelOf(sec);
    const next = LEVELS[at + 1];
    if (!next) return null;
    const from = LEVELS[at]?.from || 0;
    return { name: next.name, left: next.from - sec, part: Math.max(0, Math.min(1, (sec - from) / (next.from - from))) };
  };

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
  const middle = points => [0, 1, 2].map(i => points.reduce((sum, p) => sum + p[i], 0) / points.length);

  const shard = (kind, chance) => {
    const spread = FULL / kind.sides;
    const wide = Array.from({ length: kind.sides }, () => kind.wide * (1 + (chance() - .5) * kind.wild * 2));
    const ring = (y, part) => wide.map((r, i) => [Math.cos(i * spread) * r * part, y, Math.sin(i * spread) * r * part]);
    const low = ring(-kind.body / 2, .94);
    const high = ring(kind.body / 2, 1);
    const sway = kind.wild * .5;
    const root = [0, -kind.body / 2 - kind.root, 0];
    const top = [(chance() - .5) * sway, kind.body / 2 + kind.tip, (chance() - .5) * sway];
    const table = kind.table ? ring(kind.body / 2 + kind.tip, kind.table) : null;
    const faces = [];
    for (let i = 0; i < kind.sides; i++) {
      const j = (i + 1) % kind.sides;
      if (kind.body) faces.push([low[i], low[j], high[j], high[i]]);
      faces.push([root, low[j], low[i]]);
      if (table) faces.push([high[i], high[j], table[j]], [high[i], table[j], table[i]]);
      else faces.push([high[i], high[j], top]);
    }
    if (table) faces.push(table);
    return faces;
  };

  const place = (faces, size, tilt, turn, [x, y, z]) => {
    const [ct, st, cr, sr] = [Math.cos(tilt), Math.sin(tilt), Math.cos(turn), Math.sin(turn)];
    return faces.map(points => points.map(([a, b, c]) => {
      const lx = (a * ct + b * st) * size;
      const ly = (b * ct - a * st) * size;
      const lz = c * size;
      return [lx * cr - lz * sr + x, ly + y, lx * sr + lz * cr + z];
    }));
  };

  const outward = (points, centre) => {
    const mid = middle(points);
    const face = unit(cross(minus(points[1], points[0]), minus(points[2], points[0])));
    return dot(face, minus(mid, centre)) < 0 ? face.map(v => -v) : face;
  };

  const grow = (key, level) => {
    const kind = kindOf(key);
    const chance = dice(seedOf(key) ^ 0x51ed27);
    const { size, shoots } = LEVELS[Math.max(0, level)];
    const foot = -(kind.body / 2 + kind.root) * size;
    const parts = [place(shard(kind, chance), size, 0, chance() * FULL, [0, 0, 0])];
    const begin = chance() * FULL;
    for (let i = 0; i < shoots; i++) {
      const turn = begin + i * 2.399 + (chance() - .5) * .4;
      const small = size * (.34 + chance() * .28);
      const tilt = .5 + chance() * .5;
      const reach = (kind.body / 2 + kind.root * .5) * small;
      const away = kind.wide * size * .55 + Math.sin(tilt) * reach;
      parts.push(place(shard(kind, chance), small, tilt, turn, [Math.cos(turn) * away, foot * .62 + Math.cos(tilt) * reach, Math.sin(turn) * away]));
    }
    const faces = parts.flatMap(part => {
      const centre = middle(part.flat());
      return part.map(points => ({ points, normal: outward(points, centre), hue: (chance() - .5) * 26, rainbow: chance() * 300 }));
    });
    const most = Math.max(...faces.flatMap(f => f.points.map(p => Math.hypot(...p))));
    return { kind, faces, most };
  };

  const paint = (g, gem, { x, y, radius, turn = 0, hue = 260, depth = 70, glow = .5 }) => {
    const scale = radius / gem.most;
    const [cy, sy, cx, sx] = [Math.cos(turn), Math.sin(turn), Math.cos(LEAN), Math.sin(LEAN)];
    const spin = ([a, b, c]) => {
      const px = a * cy - c * sy;
      const pz = a * sy + c * cy;
      return [px, b * cx - pz * sx, b * sx + pz * cx];
    };
    const halo = g.createRadialGradient(x, y, 0, x, y, radius * 1.16);
    halo.addColorStop(0, `hsl(${hue} ${depth}% 62% / ${.5 * glow})`);
    halo.addColorStop(1, `hsl(${hue} ${depth}% 50% / 0)`);
    g.fillStyle = halo;
    g.fillRect(x - radius * 1.2, y - radius * 1.2, radius * 2.4, radius * 2.4);
    g.lineJoin = "round";
    g.lineWidth = Math.max(.6, radius / 130);
    gem.faces.map(f => {
      const points = f.points.map(spin);
      return { f, points, normal: spin(f.normal), far: middle(points)[2] };
    }).sort((a, b) => a.far - b.far).forEach(({ f, points, normal }) => {
      const front = normal[2] > 0;
      const lit = Math.max(0, dot(normal, LIGHT));
      const shine = Math.max(0, dot(normal, SHINE)) ** 22;
      const tone = gem.kind.rainbow ? hue + f.rainbow + normal[0] * 60 : hue + f.hue;
      const light = front ? 17 + lit * 44 + shine * 40 + glow * 5 : 13 + lit * 18;
      const flat = points.map(p => [x + p[0] * scale, y - p[1] * scale]);
      g.beginPath();
      flat.forEach(([a, b], i) => (i ? g.lineTo(a, b) : g.moveTo(a, b)));
      g.closePath();
      const from = flat[0];
      const to = flat[Math.floor(flat.length / 2) + (flat.length > 3 ? 0 : 1)];
      const fill = g.createLinearGradient(from[0], from[1], to[0], to[1]);
      fill.addColorStop(0, `hsl(${tone} ${depth}% ${light}% / ${front ? .86 : .5})`);
      fill.addColorStop(1, `hsl(${tone + 16} ${depth}% ${Math.min(96, light + 13)}% / ${front ? .7 : .4})`);
      g.fillStyle = fill;
      g.fill();
      g.strokeStyle = `hsl(${tone} ${Math.min(100, depth + 10)}% 90% / ${front ? .5 : .12})`;
      g.stroke();
    });
  };

  const toHsl = (r, g, b) => {
    [r, g, b] = [r / 255, g / 255, b / 255];
    const top = Math.max(r, g, b);
    const span = top - Math.min(r, g, b);
    if (!span) return { hue: 230, vivid: 0 };
    const turn = top === r ? ((g - b) / span + 6) % 6 : top === g ? (b - r) / span + 2 : (r - g) / span + 4;
    return { hue: Math.round(turn * 60), vivid: span / top * top ** .5 };
  };
  const colorOf = pixels => {
    const sum = Array.from({ length: 12 }, () => [0, 0, 0, 0]);
    let grey = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const { hue, vivid } = toHsl(pixels[i], pixels[i + 1], pixels[i + 2]);
      const weight = vivid * vivid;
      grey += vivid;
      const box = sum[Math.floor(hue / 30) % 12];
      [pixels[i], pixels[i + 1], pixels[i + 2]].forEach((v, n) => { box[n] += v * weight; });
      box[3] += weight;
    }
    const best = sum.reduce((a, b) => (b[3] > a[3] ? b : a));
    const calm = grey / (pixels.length / 4);
    if (!best[3]) return { hue: 225, depth: 12 };
    return { hue: toHsl(best[0] / best[3], best[1] / best[3], best[2] / best[3]).hue, depth: Math.round(12 + 82 * Math.min(1, Math.max(0, (calm - .02) / .3)) ** .5) };
  };

  return { KINDS, LEVELS, kindOf, levelOf, nextOf, grow, paint, colorOf };
})();
