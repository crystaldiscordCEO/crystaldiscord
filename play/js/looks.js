"use strict";

Crystal.looks = (() => {
  const { esc } = Crystal.ui;
  const NICKS = { "": "Обычный", chrome: "Хром", gold: "Золото", aurora: "Сияние", sunset: "Закат", ocean: "Океан", candy: "Сирень", fire: "Огонь", mint: "Мята", ice: "Лед", lava: "Лава", rainbow: "Радуга", holo: "Голограмма", neon: "Неон", glitch: "Глитч", wave: "Волна", spark: "Искры" };
  const RINGS = { "": "Без рамки", chrome: "Хром", facets: "Грани", aurora: "Сияние", sunset: "Закат", halo: "Свечение", orbit: "Орбита", pulse: "Пульс", dash: "Пунктир" };
  const FRAMES = { "": RINGS[""], ...Crystal.decor.frames, ...RINGS };
  const EFFECTS = { "": "Без эффекта", ...Crystal.decor.effects };
  const SCENES = { "": "Без движения", ...Object.fromEntries(Crystal.liveThemes.list.map(t => [t.scene, t.name])) };
  const DOORS = { "": "Без эффекта", ...Crystal.entrance.names };
  const ROOMS = { ...SCENES, "": "Обычная" };
  const BUBBLES = { "": "Обычные", chrome: "Хром", gold: "Золото", ice: "Лед", lava: "Лава", aurora: "Сияние", sunset: "Закат", candy: "Сирень", mint: "Мята", neon: "Неон", glass: "Стекло", night: "Ночь" };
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
    mt: String(look?.mt || "").slice(0, 24),
    voice: Crystal.chime.known(look?.voice) ? look.voice : "",
    door: own(DOORS, look?.door),
    room: own(SCENES, look?.room),
    bubble: own(BUBBLES, look?.bubble)
  });
  const bubble = look => (own(BUBBLES, look?.bubble) ? ` bub bub-${look.bubble}` : "");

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
    return src ? `<img class="mark" src="${esc(src)}" alt="${esc(look.mt || "Свой значок")}"${look.mt ? ' translate="no"' : ""}>` : "";
  };

  const styled = (nickname, style) => {
    const text = esc(nickname);
    if (!style) return `<bdi translate="no">${text}</bdi>`;
    const body = style === "wave" ? [...nickname].map((c, i) => `<i style="--i:${i}">${c === " " ? "&nbsp;" : esc(c)}</i>`).join("") : text;
    return `<span class="nick nick-${style}" translate="no"${style === "glitch" ? ` data-text="${text}"` : ""}>${body}</span>`;
  };

  const name = (nickname, look, { badge = true, id = "" } = {}) =>
    styled(nickname, look?.nick) + (look && badge ? markOf(look, id) || `<i class="gem" role="img" aria-label="Crystalfy Plus">${GEM}</i>` : "");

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
    picture: () => `<span class="plus-people">${[["crystals", "chrome", "asd"], ["phones", "holo", "mira"], ["fire", "lava", "kai"]].map(([ring, nick, n]) => `<span data-hover>${frame(`<span class="ava" style="--s:58px">${n[0].toUpperCase()}</span>`, { ring }, 58)}<span class="lively">${styled(n, nick)}</span></span>`).join("")}</span>`,
    open: () => Crystal.ui.navigate("page", "account")
  });
  Crystal.plus.addFeature({
    id: "rooms",
    title: "Твой выход и твоя комната",
    text: "Двенадцать эффектных входов, которые видят все в комнате. А у твоей комнаты будет имя и живой фон.",
    picture: () => `<span class="plus-room"><img src="assets/scenes/aurora.webp" alt=""><b>Ночной эфир</b><span>${[["crystals", "k"], ["phones", "m"], ["fire", "l"], ["neon", "s"]].map(([ring, n]) => frame(`<span class="ava" style="--s:34px">${n.toUpperCase()}</span>`, { ring }, 34)).join("")}</span></span>`,
    open: () => Crystal.profile.edit("social")
  });
  Crystal.plus.addFeature({
    id: "chat",
    title: "Сообщения с характером",
    text: "Одиннадцать стилей для твоих сообщений и живые эмодзи: поставь сердце в конце, и оно разлетится по чату друга.",
    picture: () => `<span class="plus-chat">${[["aurora", "Слышал этот трек?"], ["gold", "Залетай ко мне ✨"], ["neon", "Уже бегу 🔥"]].map(([id, text]) => `<span class="dm-bubble${bubble({ bubble: id })}">${text}</span>`).join("")}</span>`,
    open: () => Crystal.profile.edit("social")
  });

  return { nicks: NICKS, rings: FRAMES, effects: EFFECTS, scenes: SCENES, doors: DOORS, rooms: ROOMS, bubbles: BUBBLES, sets: SETS, random, clean, bubble, name, styled, frame, fileOf, markOf, set files(url) { files = url; } };
})();
