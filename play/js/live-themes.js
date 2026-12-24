"use strict";

Crystal.liveThemes = (() => {
  const { events, store, state, audio, THEMES, ui } = Crystal;
  const { esc, toast } = ui;

  const TRY = 60;
  const LIST = [
    { id: "live-chrome", scene: "chrome", name: "Жидкий хром", note: "Металл, который течет под музыку", colors: ["#060606", "#8a8a8a", "#3a3a3a", "#ffffff"], bg: "#060606", panel: "#101010", text: "#f5f5f5", accent: "#ffffff", glass: 80, mono: true },
    { id: "live-aurora", scene: "aurora", name: "Северное сияние", note: "Ленты света в ночном небе", colors: ["#030a12", "#12b886", "#3b5bdb", "#6df2c0"], bg: "#030a12", panel: "#0a1620", text: "#eafff6", accent: "#6df2c0", glass: 76 },
    { id: "live-space", scene: "space", name: "Туманность", note: "Звезды и цветной газ", colors: ["#05030d", "#5f3dc4", "#c2255c", "#c9a6ff"], bg: "#05030d", panel: "#110d1e", text: "#f3eeff", accent: "#c9a6ff", glass: 74 },
    { id: "live-rain", scene: "rain", name: "Дождь на стекле", note: "Капли и огни ночного города", colors: ["#070b12", "#ff5d8f", "#1c3f6e", "#ffb86b"], bg: "#070b12", panel: "#101722", text: "#eaf2ff", accent: "#ffb86b", glass: 76 },
    { id: "live-silk", scene: "silk", name: "Черный шелк", note: "Мягкие складки с золотым краем", colors: ["#070709", "#4a4a58", "#1c1c24", "#e8d9b0"], bg: "#070709", panel: "#121216", text: "#f4f1ec", accent: "#e8d9b0", glass: 74 },
    { id: "live-lava", scene: "lava", name: "Лава", note: "Раскаленные трещины в камне", colors: ["#0d0503", "#ff4d1c", "#7a1f0b", "#ffd08a"], bg: "#0d0503", panel: "#1c0e0a", text: "#fff1e8", accent: "#ffb454", glass: 80 },
    { id: "live-neon", scene: "neon", name: "Неоновый горизонт", note: "Закат и сетка в духе 80-х", colors: ["#0a0418", "#00e5ff", "#6a1bb3", "#ff4fd8"], bg: "#0a0418", panel: "#170b2c", text: "#fdf0ff", accent: "#ff4fd8", glass: 80 },
    { id: "live-ink", scene: "ink", name: "Тушь", note: "Чернила в воде, светлая тема", colors: ["#f4f3ef", "#1a1a1a", "#cfcfcf", "#111111"], bg: "#f4f3ef", panel: "#ffffff", text: "#101010", accent: "#111111", glass: 82, mono: true }
  ];
  const find = id => LIST.find(t => t.id === id);

  const style = document.createElement("style");
  style.textContent = LIST.map(t => Crystal.customThemes.cssFor({ ...t, glow1: t.colors[1], glow2: t.colors[2], radius: 20, image: "", css: find(t.id).scene === "ink" ? "color-scheme: light;" : "" })).join("\n");
  document.head.appendChild(style);
  THEMES.push(...LIST.map(t => ({ id: t.id, name: t.name, note: t.note, catalog: true, live: true, mono: !!t.mono, c: [t.bg, t.panel, t.accent, t.colors[1]] })));

  let scene = null;
  let canvas = null;
  let shown = "";
  let showing = 0;
  let bar = null;
  let clock = 0;

  const awake = () => !state.eco && (!audio.paused || performance.now() < showing);

  const clear = () => {
    scene?.stop();
    canvas?.remove();
    scene = canvas = null;
    shown = "";
    document.body.classList.remove("scened");
  };

  const show = theme => {
    if (shown === theme.id) return;
    clear();
    canvas = document.createElement("canvas");
    canvas.className = "scene";
    document.body.prepend(canvas);
    showing = performance.now() + 9000;
    try {
      scene = Crystal.scenes.play(canvas, theme.scene, theme.colors, { awake });
    } catch (e) { console.error(e); }
    if (!scene) { canvas.remove(); canvas = null; return; }
    shown = theme.id;
    document.body.classList.add("scened");
  };

  const calmTheme = () => {
    const id = store.get("calmTheme", "crystal");
    return THEMES.some(t => t.id === id && !t.live) ? id : "crystal";
  };

  const drop = () => {
    clearInterval(clock);
    bar?.remove();
    bar = null;
  };

  const finish = () => {
    drop();
    if (find(state.theme)) ui.setTheme(calmTheme());
  };

  const tryOn = theme => {
    drop();
    let left = TRY;
    bar = document.createElement("div");
    bar.className = "try-bar glass";
    bar.innerHTML = `<div><b>Примеряешь тему «${esc(Crystal.lang.say(theme.name))}»</b><span>Вернется обычная через <i>${left}</i> с</span></div><button class="btn" data-plus>Оставить с Plus</button><button class="btn ghost" data-back>Вернуть</button>`;
    bar.querySelector("[data-back]").onclick = finish;
    bar.querySelector("[data-plus]").onclick = () => ui.navigate("page", "plus");
    document.body.appendChild(bar);
    clock = setInterval(() => {
      left -= 1;
      if (left > 0) { bar.querySelector("i").textContent = left; return; }
      finish();
      toast("Понравилось? Живые темы входят в Crystalfy Plus");
    }, 1000);
  };

  const apply = id => {
    const theme = find(id);
    if (!theme) {
      drop();
      clear();
      store.set("calmTheme", id);
      return;
    }
    show(theme);
    if (Crystal.plus.active()) { drop(); return; }
    store.set("theme", calmTheme());
    tryOn(theme);
  };

  events.on("theme", apply);
  events.on("plus", plus => {
    if (!find(state.theme)) return;
    if (plus.active) { drop(); store.set("theme", state.theme); return; }
    if (bar) return;
    finish();
    toast("Plus закончился, вернул твою обычную тему");
  });
  events.on("play", () => scene?.wake());
  events.on("setting", ({ key }) => { if (key === "eco") scene?.wake(); });

  events.on("themes-view", () => {
    const box = document.querySelector("#liveThemes");
    if (!box) return;
    const free = !Crystal.plus.active();
    box.innerHTML = `<h3>Живые темы ${Crystal.plus.tag}</h3><div class="live-grid">${LIST.map(t => `<button class="live-card ${t.id === state.theme ? "active" : ""}" data-theme="${t.id}"><img src="assets/scenes/${t.scene}.webp" alt="" loading="lazy" decoding="async"><b>${esc(t.name)}</b><small>${esc(t.note)}</small>${free ? "<em>Примерить на минуту</em>" : ""}</button>`).join("")}</div>`;
  });

  if (find(state.theme)) {
    if (Crystal.plus.active()) show(find(state.theme));
    else { state.theme = calmTheme(); store.set("theme", state.theme); }
  } else store.set("calmTheme", state.theme);

  Crystal.plus.addFeature({ id: "themes", title: "Живые темы", text: "Восемь фонов, которые двигаются в такт музыке: хром, сияние, туманность, дождь на стекле.", picture: () => '<img src="assets/scenes/aurora.webp" alt="">', open: () => ui.navigate("themes") });

  return { list: LIST, finish, calm: () => { showing = 0; } };
})();
