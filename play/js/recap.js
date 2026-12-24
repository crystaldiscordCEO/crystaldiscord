"use strict";

Crystal.recap = (() => {
  const { store, registry, events, ui, lang, lib, state } = Crystal;
  const { esc, toast } = ui;
  const WIDTH = 1080;
  const HEIGHT = 1920;
  const SMALL = .4;
  const EDGE = 84;
  const LOCK = '<svg viewBox="0 0 24 24"><path d="M12 2a5 5 0 0 1 5 5v3h2v12H5V10h2V7a5 5 0 0 1 5-5zm0 2a3 3 0 0 0-3 3v3h6V7a3 3 0 0 0-3-3z"/></svg>';

  const num = n => Math.round(n).toLocaleString(lang.locale);
  const word = (n, one, few, many) => {
    const v = Math.round(n);
    return v % 10 === 1 && v % 100 !== 11 ? one : [2, 3, 4].includes(v % 10) && ![12, 13, 14].includes(v % 100) ? few : many;
  };
  const minutes = sec => `${num(sec / 60)} ${word(sec / 60, "минута", "минуты", "минут")}`;
  const monthName = id => (id === "all" ? "за все время" : new Date(+id.slice(0, 4), +id.slice(5) - 1).toLocaleDateString(lang.locale, { month: "long", year: "numeric" }).replace(" г.", ""));

  const stats = () => {
    events.emit("flush");
    return store.get("plugin.stats.data", {}) || {};
  };
  const collect = id => {
    const { tracks = {}, artists = {}, days = {}, months = {} } = stats();
    const m = id === "all"
      ? { sec: Object.values(days).reduce((a, b) => a + b, 0), plays: Object.values(tracks).reduce((a, r) => a + r.plays, 0), tracks: Object.fromEntries(Object.entries(tracks).map(([k, r]) => [k, [r.sec, r.plays]])), artists, hours: Object.values(months).reduce((sum, x) => sum.map((v, i) => v + (x.hours?.[i] || 0)), Array(24).fill(0)) }
      : months[id];
    if (!m || m.sec < 30) return null;
    return {
      id,
      sec: m.sec,
      plays: m.plays,
      hours: m.hours,
      songs: m.songs || Object.keys(m.tracks).length,
      people: m.people || Object.keys(m.artists).length,
      days: Object.entries(days).filter(([d]) => id === "all" || d.startsWith(id)),
      top: Object.entries(m.tracks).sort((a, b) => b[1][0] - a[1][0]).slice(0, 5).map(([k, [sec, plays]]) => { const [title, artist] = k.split("\u0001"); return { title, artist, sec, plays }; }),
      artists: Object.entries(m.artists).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, sec]) => ({ name, sec }))
    };
  };

  const pictures = new Map();
  const artOf = song => {
    const key = lib.trackKey(song);
    const known = t => t.art && lib.trackKey(t) === key;
    let t = state.tracks.find(known);
    if (!t) for (const p of registry.playlists.values()) if (!p.smart && (t = p.tracks().find(known))) break;
    return /^https:/.test(t?.art || "") ? t.art : "";
  };
  const loadArt = src => {
    if (!pictures.has(src)) pictures.set(src, new Promise(done => {
      const img = new Image();
      const timer = setTimeout(() => done(null), 5000);
      const end = ok => { clearTimeout(timer); done(ok ? img : null); };
      img.crossOrigin = "anonymous";
      img.onload = () => end(true);
      img.onerror = () => end(false);
      img.src = src;
    }));
    return pictures.get(src);
  };

  const LOOKS = Crystal.liveThemes.list;
  let look = LOOKS.find(t => t.scene === store.get("recapLook", "chrome")) || LOOKS[0];
  let period = "";
  const logo = loadArt("assets/crystal.png");

  const pen = (g, font) => {
    const face = (size, weight = 400) => { g.font = `${weight} ${size}px ${font}`; };
    const tint = alpha => { g.globalAlpha = alpha; };
    const say = (text, x, y, size, { weight = 400, alpha = 1, align = "left", color = look.text, max = WIDTH - EDGE * 2, own = false } = {}) => {
      face(size, weight);
      g.textAlign = align;
      g.fillStyle = color;
      tint(alpha);
      let line = own ? String(text) : lang.say(String(text));
      if (g.measureText(line).width > max) {
        while (line && g.measureText(line + "…").width > max) line = line.slice(0, -1);
        line = line.trimEnd() + "…";
      }
      g.fillText(line, x, y);
      tint(1);
    };
    const fit = (words, x, y, from, to, options = {}) => {
      const text = options.own ? words : lang.say(String(words));
      const max = options.max || WIDTH - EDGE * 2;
      let size = from;
      face(size, options.weight || 800);
      while (size > to && g.measureText(text).width > max) { size -= 6; face(size, options.weight || 800); }
      say(text, x, y, size, { weight: 800, ...options });
      return size;
    };
    const box = (x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, r); };
    const picture = (img, song, x, y, side, r) => {
      g.save();
      box(x, y, side, side, r);
      g.clip();
      if (look.mono) g.filter = "grayscale(1)";
      if (img) {
        const s = Math.min(img.naturalWidth, img.naturalHeight);
        g.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, x, y, side, side);
      } else {
        const { hue, hue2 } = lib.coverFor(song.artist + song.title);
        const fill = g.createLinearGradient(x, y, x + side, y + side);
        fill.addColorStop(0, `hsl(${hue} 70% 58%)`);
        fill.addColorStop(1, `hsl(${hue2} 70% 30%)`);
        g.fillStyle = fill;
        g.fillRect(x, y, side, side);
        g.filter = "none";
        say((song.artist || song.title || "?")[0].toUpperCase(), x + side / 2, y + side * .66, side * .46, { weight: 800, align: "center", color: "#fff", alpha: .92, max: side });
      }
      g.restore();
    };
    return { say, fit, box, picture };
  };

  const KINDS = [
    {
      id: "minutes",
      say: d => `${minutes(d.sec)} музыки, ${d.songs} ${word(d.songs, "песня", "песни", "песен")}`,
      async draw(g, d, { say, fit, box }) {
        const total = Math.round(d.sec / 60);
        say(d.id === "all" ? "Всего ты слушал музыку" : "Ты слушал музыку", EDGE, 606, 54, { alpha: .8 });
        fit(num(total), EDGE - 8, 900, 330, 160);
        say(word(total, "минуту", "минуты", "минут"), EDGE, 1030, 104, { weight: 800 });
        const hours = Math.round(d.sec / 3600);
        say(`${hours > 1 ? `Это ${num(hours)} ${word(hours, "час", "часа", "часов")}. ` : ""}Дней с музыкой: ${d.days.length}`, EDGE, 1120, 44, { alpha: .75 });
        if (d.id === "all") return;
        const count = new Date(+d.id.slice(0, 4), +d.id.slice(5), 0).getDate();
        const by = Object.fromEntries(d.days.map(([day, sec]) => [+day.slice(8), sec]));
        const top = Math.max(1, ...Object.values(by));
        const step = (WIDTH - EDGE * 2) / count;
        for (let i = 1; i <= count; i++) {
          const tall = by[i] ? Math.max(18, by[i] / top * 300) : 8;
          g.globalAlpha = by[i] ? 1 : .25;
          g.fillStyle = by[i] === top ? look.accent : look.text;
          if (by[i] && by[i] !== top) g.globalAlpha = .6;
          box(EDGE + (i - 1) * step, 1600 - tall, step * .62, tall, step * .31);
          g.fill();
        }
        say("1", EDGE, 1650, 30, { alpha: .6 });
        say(count, WIDTH - EDGE, 1650, 30, { alpha: .6, align: "right" });
      }
    },
    {
      id: "artist",
      say: d => `Главный артист: ${d.artists[0].name}, ${minutes(d.artists[0].sec)} вместе`,
      async draw(g, d, { say, fit, picture }) {
        const [first, ...rest] = d.artists;
        const song = d.top.find(t => t.artist === first.name) || { title: "", artist: first.name };
        const art = artOf(song);
        const side = 600;
        g.save();
        g.shadowColor = "#000000aa";
        g.shadowBlur = 90;
        g.shadowOffsetY = 40;
        g.beginPath();
        g.arc(WIDTH / 2, 590, side / 2 - 2, 0, 7);
        g.fill();
        g.restore();
        picture(art && await loadArt(art), song, (WIDTH - side) / 2, 290, side, side / 2);
        say("Главный артист", EDGE, 1040, 48, { alpha: .8 });
        fit(first.name, EDGE - 4, 1170, 150, 72, { own: true });
        say(`${minutes(first.sec)} вместе`, EDGE, 1250, 50, { alpha: .85, color: look.accent });
        rest.slice(0, 4).forEach((a, i) => {
          const y = 1390 + i * 86;
          say(i + 2, EDGE, y, 44, { weight: 700, alpha: .5 });
          say(a.name, EDGE + 70, y, 46, { weight: 600, max: 610, own: true });
          say(`${num(a.sec / 60)} мин`, WIDTH - EDGE, y, 40, { alpha: .65, align: "right" });
        });
      }
    },
    {
      id: "songs",
      say: d => `Главные песни: ${d.top.map(t => `${t.title}, ${t.artist}`).join("; ")}`,
      async draw(g, d, { say, picture }) {
        const arts = await Promise.all(d.top.map(t => { const src = artOf(t); return src ? loadArt(src) : null; }));
        say("Твои песни", EDGE, 400, 124, { weight: 800 });
        d.top.forEach((t, i) => {
          const y = 520 + i * 236;
          picture(arts[i], t, EDGE, y, 184, 34);
          say(t.title, EDGE + 224, y + 86, 52, { weight: 700, max: 690, own: true });
          say(t.artist, EDGE + 224, y + 146, 40, { alpha: .7, max: 480, own: true });
          if (t.plays) say(`${num(t.plays)} ${word(t.plays, "раз", "раза", "раз")}`, WIDTH - EDGE, y + 146, 38, { alpha: .7, align: "right" });
        });
      }
    },
    {
      id: "hours",
      say: d => { const h = peak(d); return h === null ? "Час, когда ты слушаешь музыку, появится позже" : `Любимый час: ${h}:00, ${persona(h)[0]}`; },
      async draw(g, d, { say, fit }) {
        const h = peak(d);
        const x = WIDTH / 2;
        const y = 800;
        const top = Math.max(1, ...d.hours);
        g.lineCap = "round";
        d.hours.forEach((sec, i) => {
          const a = i / 24 * Math.PI * 2 - Math.PI / 2;
          const from = 262;
          const to = from + 10 + sec / top * 170;
          g.beginPath();
          g.moveTo(x + Math.cos(a) * from, y + Math.sin(a) * from);
          g.lineTo(x + Math.cos(a) * to, y + Math.sin(a) * to);
          g.lineWidth = 34;
          g.globalAlpha = i === h ? 1 : .2 + sec / top * .5;
          g.strokeStyle = i === h ? look.accent : look.text;
          g.stroke();
        });
        g.globalAlpha = 1;
        say(h === null ? "?" : `${h}:00`, x, y + 28, 140, { weight: 800, align: "center" });
        say("твой час", x, y + 96, 42, { alpha: .7, align: "center" });
        const [name, about] = persona(h);
        fit(name, x, 1470, 130, 70, { align: "center" });
        say(about, x, 1556, 44, { alpha: .78, align: "center" });
      }
    },
    {
      id: "all",
      say: d => `Все вместе: ${minutes(d.sec)}, артист ${d.artists[0].name}, песня ${d.top[0].title}`,
      async draw(g, d, { say, fit, box, picture }) {
        const arts = await Promise.all(d.top.slice(0, 3).map(t => { const src = artOf(t); return src ? loadArt(src) : null; }));
        fit(nickname() || lang.say("Моя музыка"), EDGE - 4, 400, 140, 80, { own: true });
        d.top.slice(0, 3).forEach((t, i) => picture(arts[i], t, EDGE + i * 310, 480, 292, 40));
        const cells = [["Минут", num(d.sec / 60)], ["Включений", num(d.plays)], ["Песен", num(d.songs)], ["Артистов", num(d.people)]];
        cells.forEach(([name, value], i) => {
          const x = EDGE + (i % 2) * 466;
          const y = 830 + Math.floor(i / 2) * 226;
          g.fillStyle = look.text;
          g.globalAlpha = .1;
          box(x, y, 446, 206, 40);
          g.fill();
          fit(value, x + 40, y + 112, 92, 50, { max: 370 });
          say(name, x + 40, y + 166, 38, { alpha: .7 });
        });
        say("Главный артист", EDGE, 1370, 40, { alpha: .7 });
        fit(d.artists[0].name, EDGE, 1450, 76, 46, { own: true });
        say("Главная песня", EDGE, 1550, 40, { alpha: .7 });
        fit(d.top[0].title, EDGE, 1630, 76, 46, { own: true });
      }
    }
  ];

  const peak = d => { const top = Math.max(...d.hours); return top < 1 ? null : d.hours.indexOf(top); };
  const persona = h => (h === null ? ["Скоро узнаем", "Послушай еще немного"]
    : h >= 22 || h < 5 ? ["Полуночник", "Лучшая музыка начинается ночью"]
      : h < 11 ? ["Жаворонок", "День начинается с песни"]
        : h < 17 ? ["Дневной слушатель", "Музыка держит в темпе"]
          : ["Вечерний слушатель", "После дел время для музыки"]);
  const nickname = () => document.querySelector(".me-chip .me-name")?.textContent.trim() || "";

  const paper = (name, colors, width, height) => {
    const picture = Crystal.scenes.still(name, colors, width, height);
    if (picture) return picture;
    const flat = document.createElement("canvas");
    flat.width = width;
    flat.height = height;
    const g = flat.getContext("2d");
    const fill = g.createLinearGradient(0, 0, width, height);
    colors.slice(0, 3).forEach((c, i) => fill.addColorStop(i / 2, c));
    g.fillStyle = fill;
    g.fillRect(0, 0, width, height);
    return flat;
  };

  const render = async (kind, data, canvas, scale, back) => {
    canvas.width = Math.round(WIDTH * scale);
    canvas.height = Math.round(HEIGHT * scale);
    const g = canvas.getContext("2d");
    const mark = await logo;
    g.drawImage(back, 0, 0, canvas.width, canvas.height);
    g.scale(scale, scale);
    const shade = g.createLinearGradient(0, 0, 0, HEIGHT);
    [[0, "99"], [.2, "40"], [.45, "8c"], [1, "d9"]].forEach(([at, alpha]) => shade.addColorStop(at, look.bg + alpha));
    g.fillStyle = shade;
    g.fillRect(0, 0, WIDTH, HEIGHT);
    const tools = pen(g, getComputedStyle(document.body).fontFamily);
    if (mark) g.drawImage(mark, EDGE - 10, 92, 76, 76);
    tools.say("Crystalfy", EDGE + 78, 148, 46, { weight: 800 });
    tools.say(monthName(data.id), WIDTH - EDGE, 147, 40, { alpha: .8, align: "right" });
    await kind.draw(g, data, tools);
    const site = String(window.CRYSTALFY_CONFIG?.siteUrl || "").replace(/^https:\/\//, "").replace(/\/$/, "");
    tools.say(nickname(), EDGE, 1810, 40, { weight: 700, max: 320 });
    tools.say(site, WIDTH - EDGE, 1810, 30, { alpha: .6, align: "right", max: 640 });
  };

  const open = kind => Crystal.plus.active() || kind.id === "minutes";
  const full = async kind => {
    const canvas = document.createElement("canvas");
    await render(kind, collect(period), canvas, 1, paper(look.scene, look.colors, WIDTH, HEIGHT));
    return new Promise((ok, no) => canvas.toBlob(b => (b ? ok(b) : no(new Error("picture"))), "image/png"));
  };

  let turn = 0;
  const paint = async root => {
    const mine = ++turn;
    const data = collect(period);
    root.querySelectorAll("[data-recap-month]").forEach(b => b.classList.toggle("active", b.dataset.recapMonth === period));
    root.querySelectorAll("[data-recap-look]").forEach(b => b.classList.toggle("active", b.dataset.recapLook === look.scene));
    const row = root.querySelector(".recap-row");
    if (!data || !data.artists.length || !data.top.length) {
      row.innerHTML = '<div class="empty"><b>Здесь пока пусто</b><br>Послушай что-нибудь, и появятся итоги</div>';
      return;
    }
    if (!row.querySelector("canvas")) row.innerHTML = KINDS.map(k => `<div class="recap-card" data-kind="${k.id}"><div class="recap-face"><canvas role="img"></canvas><button class="recap-lock">${LOCK}<span>Открыть с Plus</span></button></div><div class="recap-tools"><button class="btn ghost" data-save>Сохранить</button><button class="btn ghost" data-copy>Копировать</button></div></div>`).join("");
    const back = paper(look.scene, look.colors, Math.round(WIDTH * SMALL), Math.round(HEIGHT * SMALL));
    for (const kind of KINDS) {
      const card = row.querySelector(`[data-kind=${kind.id}]`);
      card.classList.toggle("locked", !open(kind));
      const canvas = card.querySelector("canvas");
      canvas.setAttribute("aria-label", kind.say(data));
      const fresh = document.createElement("canvas");
      await render(kind, data, fresh, SMALL, back);
      if (mine !== turn) return;
      canvas.width = fresh.width;
      canvas.height = fresh.height;
      canvas.getContext("2d").drawImage(fresh, 0, 0);
    }
  };

  const view = root => {
    const months = Object.keys(stats().months || {}).sort().reverse();
    if (!period || (period !== "all" && !months.includes(period))) period = months.find(id => collect(id)) || "all";
    root.innerHTML = `<div class="recap-page"><h1>Итоги ${Crystal.plus.tag}</h1><div class="sub">Картинки для сторис и чатов. Сохрани или скопируй и вставь друзьям</div>
      <div class="recap-bar"><div class="chips">${[...months, "all"].map(id => `<button class="chip" data-recap-month="${id}">${monthName(id)}</button>`).join("")}</div>
      <div class="recap-looks">${LOOKS.map(t => `<button data-recap-look="${t.scene}" title="${esc(t.name)}"><img src="assets/scenes/${t.scene}.webp" alt="${esc(t.name)}"></button>`).join("")}</div></div>
      <div class="recap-row"></div></div>`;
    const box = root.querySelector(".recap-page");
    box.addEventListener("click", async e => {
      const month = e.target.closest("[data-recap-month]");
      const next = e.target.closest("[data-recap-look]");
      const card = e.target.closest(".recap-card");
      if (month) { period = month.dataset.recapMonth; paint(box); return; }
      if (next) { look = LOOKS.find(t => t.scene === next.dataset.recapLook); store.set("recapLook", look.scene); paint(box); return; }
      if (!card) return;
      if (card.classList.contains("locked")) { Crystal.plus.need("recap"); return; }
      const kind = KINDS.find(k => k.id === card.dataset.kind);
      try {
        if (e.target.closest("[data-save]")) await Crystal.files.save(`crystalfy-${period}-${kind.id}.png`, await full(kind));
        if (e.target.closest("[data-copy]")) {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": full(kind) })]);
          toast("Картинка скопирована, вставь ее в чат");
        }
      } catch (err) { console.warn("recap", err); toast("Не получилось, попробуй еще раз"); }
    });
    paint(box);
  };

  registry.pages.set("recap", { title: "Итоги", hidden: true, render: view });
  ui.addCommand({ title: "Итоги месяца", hint: "Plus", run: () => ui.navigate("page", "recap") });
  events.on("plus", () => { if (state.view === "page" && state.param === "recap") ui.render(); });
  Crystal.plus.addFeature({
    id: "recap",
    title: "Итоги месяца",
    text: "Пять картинок с твоими минутами, артистами и песнями. Готовы для сторис.",
    picture: () => '<span class="plus-cards"><i></i><i><b>1 284</b>минуты</i><i></i></span>',
    open: () => ui.navigate("page", "recap")
  });

  const remind = () => {
    const now = new Date();
    if (now.getDate() > 7) return;
    const before = new Date(now.getFullYear(), now.getMonth() - 1);
    const id = `${before.getFullYear()}-${String(before.getMonth() + 1).padStart(2, "0")}`;
    if (store.get("recapSeen", "") === id || (collect(id)?.sec || 0) < 1800) return;
    store.set("recapSeen", id);
    const card = document.createElement("div");
    card.className = "invite glass";
    card.innerHTML = `<div><b>Итоги готовы</b><span>${esc(monthName(id))}: ${minutes(collect(id).sec)}</span></div><button class="btn">Посмотреть</button><button class="btn ghost">Потом</button>`;
    const [yes, no] = card.querySelectorAll("button");
    yes.onclick = () => { card.remove(); period = id; ui.navigate("page", "recap"); };
    no.onclick = () => card.remove();
    document.body.appendChild(card);
  };
  setTimeout(remind, 6000);

  return { collect };
})();
