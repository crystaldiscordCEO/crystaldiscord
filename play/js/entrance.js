"use strict";

Crystal.entrance = (() => {
  const { state } = Crystal;
  const HOLDS = 3400;
  const FADES = 500;
  const WAITING = 3;
  const KINDS = {
    gold: { name: "Золотой выход", shape: "rays", effect: "dust", colors: ["#ffe9a8", "#c98a1b"] },
    ice: { name: "Лед", shape: "shards", effect: "snow", colors: ["#e8f6ff", "#6fb4ff"] },
    blaze: { name: "Из огня", shape: "bloom", effect: "embers", colors: ["#ffb65c", "#ff4b1f"] },
    storm: { name: "Гроза", shape: "flash", effect: "rain", colors: ["#e6efff", "#4a6bff"] },
    stage: { name: "Занавес", shape: "gates", effect: "notes", colors: ["#ffffff", "#8a8a8a"] },
    party: { name: "Праздник", shape: "rays", effect: "confetti", colors: ["#fff1d0", "#ff5f7e"] },
    neon: { name: "Неон", shape: "rings", effect: "bubbles", colors: ["#ff4fd8", "#00d5ff"] },
    sakura: { name: "Сакура", shape: "bloom", effect: "petals", colors: ["#ffd0e0", "#ff6fa8"] },
    cosmos: { name: "Космос", shape: "rings", effect: "meteors", colors: ["#cfe0ff", "#6b4fd8"] },
    love: { name: "Сердца", shape: "bloom", effect: "hearts", colors: ["#ffd0e0", "#ff3d7f"] },
    salute: { name: "Салют", shape: "flash", effect: "fireworks", colors: ["#fff1d0", "#ffb347"] },
    crystal: { name: "Кристаллы", shape: "shards", effect: "dust", colors: ["#ffffff", "#7d7d7d"] }
  };
  const names = Object.fromEntries(Object.entries(KINDS).map(([id, k]) => [id, k.name]));
  const SHARDS = [[4, 38, -9], [13, 62, -5], [23, 46, 4], [33, 30, -3], [44, 22, 2], [56, 24, -2], [66, 34, 5], [76, 52, -4], [86, 66, 6], [95, 42, 10]];
  const shapes = {
    shards: () => SHARDS.map(([left, tall, tilt], i) => `<i style="--x:${left}%;--h:${tall}%;--r:${tilt}deg;--d:${i * 37 % 100 * 3}ms"></i>`).join(""),
    gates: () => "<i></i><i></i>",
    rings: () => "<i></i><i></i><i></i>"
  };
  const queue = [];
  let shown = null;

  const next = () => {
    const visit = queue.shift();
    shown = null;
    if (!visit) return;
    const { person, words, small } = visit;
    const kind = KINDS[person.look.door];
    const { esc } = Crystal.ui;
    const el = document.createElement("div");
    el.className = `door door-${kind.shape}${small ? " small" : ""}`;
    el.setAttribute("role", "status");
    el.style.setProperty("--a", kind.colors[0]);
    el.style.setProperty("--b", kind.colors[1]);
    el.innerHTML = `<span class="door-dim"></span><span class="door-light"></span><span class="door-shape">${shapes[kind.shape]?.() || ""}</span>
      <cf-effect kind="${kind.effect}" zoom="${small ? 1 : 1.7}"></cf-effect>
      <div class="door-who">${Crystal.profile.avatar(person, 108, true)}<b>${Crystal.looks.styled(person.nickname, person.look.nick)}</b><small>${esc(words)}</small></div>`;
    document.body.append(el);
    shown = el;
    setTimeout(() => {
      el.classList.add("out");
      setTimeout(() => { el.remove(); next(); }, FADES);
    }, HOLDS);
  };

  const still = matchMedia("(prefers-reduced-motion: reduce)");

  const play = (person, words = "теперь в комнате", small = false) => {
    if (!Object.hasOwn(KINDS, person.look?.door || "") || state.eco || still.matches || Crystal.pace.away() || queue.length >= WAITING) return false;
    queue.push({ person, words, small });
    if (!shown) next();
    return true;
  };

  return { kinds: KINDS, names, play };
})();
