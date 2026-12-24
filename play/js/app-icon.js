"use strict";

Crystal.appIcon = (() => {
  const { ui, store, events, registry, plus } = Crystal;
  const { esc, toast } = ui;
  const PAGE = "icon";
  const SOURCE = "assets/crystal.png";
  const USUAL = "assets/crystal-64.png";
  const SIDE = 128;
  const SMALL = 64;
  const TRIAL = 20000;
  const KINDS = {
    "": { name: "Хром" },
    gold: { name: "Золото", colors: ["#2a1500", "#b9780f", "#ffd97a", "#fffbe6"] },
    ruby: { name: "Рубин", colors: ["#26000a", "#a80f33", "#ff5f77", "#ffe9eb"] },
    ice: { name: "Лед", colors: ["#04182f", "#2a78d6", "#9bd8ff", "#ffffff"] },
    emerald: { name: "Изумруд", colors: ["#001d12", "#0b8a56", "#6ff0b0", "#f0fff7"] },
    amethyst: { name: "Аметист", colors: ["#150428", "#6a2bc4", "#c69bff", "#fbf5ff"] },
    sunset: { name: "Закат", colors: ["#2a0536", "#c2255c", "#ff9a52", "#fff0c9"] },
    neon: { name: "Неон", colors: ["#0b0424", "#d81f9b", "#46d9ff", "#f4feff"] },
    toxic: { name: "Кислота", colors: ["#0b1700", "#5f9c00", "#c6ff3d", "#fbffe6"] },
    night: { name: "Ночь", colors: ["#050507", "#26262e", "#5b5b6b", "#d9d9e6"] }
  };
  const invoke = window.__TAURI__?.core?.invoke;
  const known = id => (typeof id === "string" && Object.hasOwn(KINDS, id) ? id : "");
  const parse = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  let shown = "";
  let trial = 0;
  let trying = "";
  let source = null;
  let root = null;

  const paint = (data, { colors }) => {
    const stops = colors.map(parse);
    for (let i = 0; i < data.length; i += 4) {
      const light = (data[i] * .299 + data[i + 1] * .587 + data[i + 2] * .114) / 255 * (stops.length - 1);
      const from = Math.min(stops.length - 2, Math.floor(light));
      for (let c = 0; c < 3; c++) data[i + c] = Math.round(stops[from][c] + (stops[from + 1][c] - stops[from][c]) * (light - from));
    }
    return data;
  };

  const load = () => source ||= new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => { source = null; reject(new Error("icon")); };
    img.src = SOURCE;
  });

  const draw = async (id, side = SIDE) => {
    const img = await load();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = side;
    const g = canvas.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.drawImage(img, 0, 0, side, side);
    const image = g.getImageData(0, 0, side, side);
    if (KINDS[id].colors) paint(image.data, KINDS[id]);
    g.putImageData(image, 0, 0);
    return { src: canvas.toDataURL(), pixels: image.data };
  };

  const wear = async id => {
    if (shown === id) return;
    shown = id;
    const [{ src }, { pixels }] = id ? [await draw(id), await draw(id, SMALL)] : [{ src: USUAL }, { pixels: [] }];
    if (shown !== id) return;
    const logo = document.querySelector(".brand img");
    if (logo) logo.src = src;
    await invoke?.("set_app_icon", new Uint8Array(pixels)).catch(e => console.warn("icon", e));
  };

  const kept = () => known(store.get("appIcon", ""));
  const settle = () => {
    clearTimeout(trial);
    trying = "";
    wear(plus.active() ? kept() : "").catch(e => console.warn("icon", e.message));
    if (root?.isConnected) show();
  };

  const choose = async id => {
    if (!Object.hasOwn(KINDS, id)) return;
    clearTimeout(trial);
    if (plus.active()) {
      store.set("appIcon", id);
      await wear(id);
    } else {
      trying = id;
      await wear(id);
      if (id) toast("Примерь: значок останется на 20 секунд. Навсегда он с Plus");
      trial = setTimeout(settle, TRIAL);
    }
    if (root?.isConnected) show();
  };

  const show = async () => {
    const now = plus.active() ? kept() : trying;
    root.innerHTML = `<h1>Значок плеера</h1><div class="sub">Кристалл в меню, на панели задач и возле часов</div>
      ${plus.active() ? "" : `<p class="pro-note">${plus.tag} Нажми, чтобы примерить. Оставить значок можно с Plus.</p>`}
      <div class="icons">${Object.entries(KINDS).map(([id, k]) => `<button class="icon-pick ${id === now ? "active" : ""}" data-icon="${id}" aria-pressed="${id === now}"><span><img alt="" data-kind="${id}"></span><b>${esc(k.name)}</b></button>`).join("")}</div>
      ${plus.active() ? "" : '<button class="btn" data-icon-plus>Включить с Plus</button>'}`;
    for (const img of root.querySelectorAll("img[data-kind]")) img.src = (await draw(img.dataset.kind)).src;
  };

  const icons = { kinds: KINDS, paint, choose };
  if (Crystal.phone?.any()) return icons;

  document.addEventListener("click", e => {
    if (!root?.isConnected || !root.contains(e.target)) return;
    if (e.target.closest("[data-icon-plus]")) { plus.need("icon"); return; }
    const pick = e.target.closest("[data-icon]");
    if (pick) choose(pick.dataset.icon).catch(() => toast("Не получилось сменить значок"));
  });
  events.on("plus", settle);

  registry.pages.set(PAGE, { title: "Значок плеера", hidden: true, render: el => { root = document.createElement("div"); el.append(root); show(); } });
  ui.addCommand({ title: "Значок плеера", hint: "Десять кристаллов", run: () => ui.navigate("page", PAGE) });
  plus.addFeature({
    id: "icon",
    title: "Свой значок плеера",
    text: "Десять кристаллов: золотой, рубиновый, неоновый и другие. Меняется в меню, на панели задач и возле часов.",
    picture: () => `<span class="plus-icons">${["ruby", "gold", "ice"].map(id => `<img alt="" data-plus-icon="${id}">`).join("")}</span>`,
    open: () => ui.navigate("page", PAGE)
  });
  events.on("render", () => document.querySelectorAll("img[data-plus-icon]:not([src])").forEach(async img => { img.src = (await draw(img.dataset.plusIcon)).src; }));

  settle();
  return icons;
})();
