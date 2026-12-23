"use strict";

window.CRYSTALFY_LOUDNESS = (() => {
  const MOST = 2;
  const USUAL = 0.1;
  const BELOW = 1.25;
  const ABOVE = Math.log2(1 / USUAL);
  const inside = (x, top) => Math.max(0, Math.min(top, x));
  const gain = level => {
    const x = inside(level, MOST);
    return x === MOST ? 1 : USUAL * x ** (x < 1 ? BELOW : ABOVE);
  };
  const level = gain => {
    const times = inside(gain, 1) / USUAL;
    return inside(times ** (1 / (times < 1 ? BELOW : ABOVE)), MOST);
  };
  const first = (kept, version) => {
    if (kept === null) return version ? 0.8 : gain(1);
    return version === "1.1.3" ? gain(MOST * kept ** 0.25) : kept;
  };
  return { MOST, gain, level, first };
})();
