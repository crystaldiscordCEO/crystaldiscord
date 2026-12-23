"use strict";

Crystal.looks = (() => {
  const { esc } = Crystal.ui;
  const NICKS = { "": "Обычный", chrome: "Хром", gold: "Золото", aurora: "Сияние", sunset: "Закат", ocean: "Океан", candy: "Сирень", fire: "Огонь", mint: "Мята", ice: "Лед", lava: "Лава", rainbow: "Радуга", holo: "Голограмма", neon: "Неон", glitch: "Глитч", wave: "Волна", spark: "Искры" };
  const RINGS = { "": "Без рамки", chrome: "Хром", facets: "Грани", aurora: "Сияние", sunset: "Закат", halo: "Свечение", orbit: "Орбита", pulse: "Пульс", dash: "Пунктир" };
  const FRAMES = { "": RINGS[""], ...Crystal.decor.frames, ...RINGS };
  const EFFECTS = { "": "Без эффекта", ...Crystal.decor.effects };
  const SCENES = { "": "Без движения", ...Object.fromEntries(Crystal.liveThemes.list.map(t => [t.scene, t.name])) };
  const SHADES = { aurora: "#12a38b", space: "#6b4fd8", rain: "#2a6bd8", lava: "#d8572a", neon: "#8a3ffc" };
  const SETS = [
    ["crystal", "Кристалл", "crystals", "chrome", "snow", "chrome", ""],
    ["sakura", "Сакура", "sakura", "candy", "petals", "silk", "#c2255c"],
    ["inferno", "Пекло", "fire", "lava", "embers", "lava", "#d8572a"],
    ["polar", "Полярная ночь", "stardust", "aurora", "fireflies", "aurora", "#12a38b"],
    ["retro", "Ретровейв", "neon", "neon", "fireworks", "neon", "#8a3ffc"],
    ["storm", "Гроза", "bolt", "ice", "rain", "rain", "#2a6bd8"],
    ["orbit", "Орбита", "saturn", "holo", "meteors", "space", "#6b4fd8"],
    ["studio", "Студия", "phones", "wave", "notes", "silk", ""],
    ["holiday", "Новый год", "garland", "gold", "snow", "aurora", "#3f9142"],
    ["royal", "Корона", "crown", "gold", "fireflies", "silk", "#c98a1b"],
    ["vinyl", "Винил", "vinyl", "spark", "notes", "ink", ""],
    ["love", "Сердцебиение", "hearts", "sunset", "hearts", "space", "#c2255c"]
  ].map(([id, name, ring, nick, effect, scene, tint]) => ({ id, name, look: { ring, nick, effect, scene, tint } }));
  const MOVING = ["gif", "webp"];
  const GEM = '<svg viewBox="0 0 24 24"><path d="M7 3h10l5 6-10 12L2 9z"/></svg>';
  const own = (list, key) => (typeof key === "string" && key && Object.hasOwn(list, key) ? key : "");
  const kind = value => (MOVING.includes(value) ? value : "");
  let files = "";

  const clean = look => ({
    nick: own(NICKS, look?.nick),
    ring: own(FRAMES, look?.ring),
    effect: own(EFFECTS, look?.effect),
    scene: own(SCENES, look?.scene),
    tint: /^#[0-9a-f]{6}$/i.test(look?.tint || "") ? look.tint : "",
    moving: kind(look?.moving),
    v: Number(look?.v) || 0,
    banner: kind(look?.banner),
    bv: Number(look?.bv) || 0,
    mark: kind(look?.mark),
    mv: Number(look?.mv) || 0,
    mt: String(look?.mt || "").slice(0, 24)
  });

  const random = now => {
    const other = (list, part) => {
      const all = Object.keys(list).filter(Boolean);
      const rest = all.filter(id => id !== now?.[part]);
      const from = rest.length ? rest : all;
      return from[Math.floor(Math.random() * from.length)];
    };
    const scene = other(SCENES, "scene");
    return { ring: other(FRAMES, "ring"), nick: other(NICKS, "nick"), effect: other(EFFECTS, "effect"), scene, tint: SHADES[scene] || "" };
  };

  const fileOf = (id, name, type, v) => (/^[0-9a-f-]{36}$/.test(id || "") && files && type ? `${files}/${id}/${name}.${type}?v=${v}` : "");
  const markOf = (look, id) => {
    const src = fileOf(id, "mark", look?.mark, look?.mv);
    return src ? `<img class="mark" src="${esc(src)}" alt="" title="${esc(look.mt || "Свой значок")}">` : "";
  };

  const styled = (nickname, style) => {
    const text = esc(nickname);
    if (!style) return text;
    const body = style === "wave" ? [...nickname].map((c, i) => `<i style="--i:${i}">${c === " " ? "&nbsp;" : esc(c)}</i>`).join("") : text;
    return `<span class="nick nick-${style}"${style === "glitch" ? ` data-text="${text}"` : ""}>${body}</span>`;
  };

  const name = (nickname, look, { badge = true, id = "" } = {}) =>
    styled(nickname, look?.nick) + (look && badge ? markOf(look, id) || `<i class="gem" title="Crystalfy Plus">${GEM}</i>` : "");

  const frame = (html, look, size, live = true) => {
    const ring = look?.ring;
    if (!ring) return html;
    const drawn = Object.hasOwn(Crystal.decor.frames, ring);
    return `<span class="framed ${drawn ? "drawn" : `ring-${ring}`}" style="--s:${size}px">${html}${drawn ? `<cf-deco kind="${ring}" size="${size}"${live ? "" : " still"}></cf-deco>` : ""}</span>`;
  };

  customElements.define("cf-scene", class extends HTMLElement {
    connectedCallback() {
      const theme = Crystal.liveThemes.list.find(t => t.scene === this.getAttribute("kind"));
      if (!theme) return;
      const canvas = document.createElement("canvas");
      this.replaceChildren(canvas);
      this.scene = Crystal.scenes.play(canvas, theme.scene, theme.colors, { density: 1, limit: 700, awake: () => !Crystal.state.eco });
    }
    disconnectedCallback() {
      this.scene?.stop();
      this.scene = null;
    }
  });

  Crystal.plus.addFeature({
    id: "profile",
    title: "Живой профиль",
    text: "GIF на аватарке и баннере, 22 рамки, 16 стилей ника, эффекты на карточке и свой значок рядом с ником.",
    picture: () => `<span class="plus-people">${[["crystals", "chrome", "asd"], ["phones", "holo", "мира"], ["fire", "lava", "kai"]].map(([ring, nick, n]) => `<span data-hover>${frame(`<span class="ava" style="--s:58px">${n[0].toUpperCase()}</span>`, { ring }, 58)}<span class="lively">${styled(n, nick)}</span></span>`).join("")}</span>`,
    open: () => Crystal.ui.navigate("page", "account")
  });

  return { nicks: NICKS, rings: FRAMES, effects: EFFECTS, scenes: SCENES, sets: SETS, random, clean, name, styled, frame, fileOf, markOf, set files(url) { files = url; } };
})();
