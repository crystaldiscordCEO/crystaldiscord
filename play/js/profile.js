"use strict";

Crystal.profile = (() => {
  const { ui, lang, looks, badges, people, player, events, state } = Crystal;
  const { esc } = ui;
  const PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
  const CALENDAR = '<svg viewBox="0 0 24 24"><path d="M7 2h2v2h6V2h2v2h3a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3zm12 8H5v9h14z"/></svg>';
  const SHUT = '<svg viewBox="0 0 24 24"><path d="m12 10.6 5-5L18.4 7l-5 5 5 5-1.4 1.4-5-5-5 5L5.6 17l5-5-5-5L7 5.6z"/></svg>';
  const EDGE = 12;
  let shown = null;

  const face = (p, size, live = false) => {
    const moving = people.movingOf(p, "avatar");
    const still = people.photo(p, "avatar");
    const src = live && moving ? moving : still;
    const swap = !live && moving ? ` data-live="${esc(moving)}" data-still="${esc(still)}"` : "";
    const letter = esc((people.clip(p.nickname, 24).trim()[0] || "?").toUpperCase());
    return looks.frame(`<span class="ava" style="--s:${size}px">${src ? `<img src="${esc(src)}" alt=""${swap}>` : letter}</span>`, p.look, size, live);
  };
  const avatar = (p, size, live) => face(people.of(p), size, live);
  const nameOf = p => { const x = people.of(p); return looks.name(people.clip(x.nickname, 24), x.look, { id: x.id }); };

  const banner = p => {
    if (p.look?.scene) return `<cf-scene kind="${p.look.scene}"></cf-scene>`;
    const src = people.movingOf(p, "banner") || people.photo(p, "banner");
    return src ? `<img src="${esc(src)}" alt="">` : "";
  };

  const song = p => {
    if (!p.song) return "";
    const art = people.safeUrl(p.song.art);
    return `<button class="pro-song" data-pro-song title="Включить"><span class="pro-cover">${art ? `<img src="${esc(art)}" alt="">` : ""}${PLAY}</span><span><small>Любимый трек</small><b translate="no">${esc(people.clip(p.song.title, 120))}</b><em translate="no">${esc(people.clip(p.song.artist, 120))}</em></span></button>`;
  };

  const monthOf = time => (lang.code === "ru"
    ? new Date(time).toLocaleDateString("ru", { day: "numeric", month: "long", year: "numeric" }).replace(/^\d+ | г\.$/g, "")
    : new Date(time).toLocaleDateString(lang.locale, { month: "long", year: "numeric" }));

  const SIZES = { "": 92, mini: 72, big: 124 };
  const deck = buttons => (buttons ? `<div class="pro-buttons">${buttons}</div>` : "");
  const title = p => `<h3>${looks.name(people.clip(p.nickname, 24), p.look, { id: p.id })}</h3>`;
  const since = p => (p.since ? `<small class="pro-since">${CALENDAR}В Crystalfy с ${monthOf(p.since)}</small>` : "");
  const about = p => (p.about ? `<p translate="no">${esc(p.about)}</p>` : "");
  const shell = (p, kind, top, body, last = "") => {
    const look = p.look;
    return `<article class="pro ${kind} ${look?.tint ? "tinted" : ""}" style="${look?.tint ? `--tint:${look.tint}` : ""}" data-hover>
      <div class="pro-banner">${banner(p)}</div>
      ${look?.effect ? `<cf-effect kind="${look.effect}"></cf-effect>` : ""}
      <div class="pro-top"><span class="pro-face">${face(p, SIZES[kind], true)}</span>${top}</div>
      <div class="pro-body">${body}</div>${last}</article>`;
  };
  const pins = (p, size) => {
    const worn = badges.shown(p);
    return worn.length ? `<span class="pro-badges">${worn.map(id => badges.art(id, size)).join("")}</span>` : "";
  };

  const card = p => shell(p, "", pins(p, 26), title(p) + about(p) + song(p) + since(p));
  const mini = (p, { buttons, now, corner }) => shell(p, "mini", pins(p, 22), title(p) + about(p) + now + deck(buttons), corner);
  const big = (p, { buttons, now }) => {
    const worn = badges.shown(p).map(id => [id, badges.about(id)]);
    return shell(p, "big", deck(buttons), `${title(p)}${about(p)}${now}${song(p)}<div class="pro-case" data-case>${Crystal.showcase?.view(p.id) || ""}</div>
      ${worn.length ? `<div class="pro-worn">${worn.map(([id, b]) => `<span>${badges.art(id, 40)}<span><b>${esc(b.title)}</b><small>${esc(b.text)}</small></span></span>`).join("")}</div>` : ""}${since(p)}`, `<button class="icon pro-shut" data-pro-shut title="Закрыть" aria-label="Закрыть">${SHUT}</button>`);
  };

  const close = () => {
    shown?.el.remove();
    shown = null;
  };

  const place = (el, anchor) => {
    lang.now();
    const r = anchor.getBoundingClientRect();
    const box = { width: el.offsetWidth, height: el.offsetHeight };
    const video = document.querySelector(".yt-card:not([hidden])")?.getBoundingClientRect();
    const within = (at, size, limit) => Math.max(EDGE, Math.min(limit - size - EDGE, at));
    const sides = [r.right + 14, r.left - 14 - box.width].filter(x => x >= 0 && x + box.width < innerWidth);
    if (!sides.length) sides.push(r.right + 14);
    const tops = video ? [r.top - 40, video.top - EDGE - box.height] : [r.top - 40];
    const spots = tops.flatMap(y => sides.map(x => [x, y]));
    if (video) spots.push([video.left - EDGE - box.width, r.top - 40]);
    const fitted = spots.map(([x, y]) => [within(x, box.width, innerWidth), within(y, box.height, innerHeight)]);
    const apart = ([x, y]) => !video || x + box.width <= video.left || x >= video.right || y + box.height <= video.top || y >= video.bottom;
    const [x, y] = fitted.find(apart) || fitted[0];
    el.style.left = x + "px";
    el.style.top = y + "px";
  };

  const show = (person, kind, draw) => {
    close();
    const el = document.createElement("div");
    el.className = kind;
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "Профиль");
    shown = { el, person, id: person.id, view: state.view, param: state.param, draw: () => draw(el, people.of(person)) };
    document.body.appendChild(el);
    shown.draw();
    people.load([person]).then(got => { if (got && shown?.el === el) shown.draw(); });
    return el;
  };
  const social = (p, whole) => ({ buttons: Crystal.friends?.profileButtons(p, whole) || "", now: Crystal.friends?.profileNow(p) || "", corner: Crystal.friends?.profileCorner(p) || "" });
  const open = (person, anchor, buttons = () => "") => show(person, "pro-pop", (el, p) => {
    const { buttons: more, ...rest } = social(p, false);
    el.innerHTML = mini(p, { buttons: buttons(p) + more, ...rest });
    if (anchor.isConnected) place(el, anchor);
  });
  const whole = person => {
    const el = show(person, "pro-whole", (box, p) => { box.innerHTML = big(p, social(p, true)); });
    Crystal.showcase?.load(person.id).then(fresh => { if (fresh && shown?.el === el) el.querySelector("[data-case]").innerHTML = Crystal.showcase.view(person.id); });
  };

  const edit = tab => {
    ui.navigate("page", "account").then(() => events.emit("profile-tab", tab));
  };

  document.addEventListener("pointerdown", e => { if (shown && !e.target.closest(".pro, .popover, .tip")) close(); }, true);
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !shown) return;
    e.stopPropagation();
    close();
  }, true);
  document.addEventListener("click", e => {
    if (e.target.closest("[data-pro-shut]")) { close(); return; }
    if (shown && e.target.closest("[data-pro-look]")) { whole(shown.person); return; }
    if (!e.target.closest("[data-pro-song]")) return;
    const p = e.target.closest(".pro-pop, .pro-whole") ? people.of({ id: shown?.id }) : people.preview();
    if (p.song) player.playList([people.unpack(p.song)], 0);
  });
  events.on("profile", () => { if (shown && shown.id === people.me?.id) shown.draw(); });
  events.on("render", () => { if (shown && (shown.view !== state.view || shown.param !== state.param)) close(); });

  const swap = (e, name) => {
    const box = e.target.closest?.("[data-hover]");
    if (!box || box.contains(e.relatedTarget)) return;
    box.querySelectorAll("img[data-live]").forEach(img => { img.src = img.dataset[name]; });
  };
  document.addEventListener("pointerover", e => swap(e, "live"));
  document.addEventListener("pointerout", e => swap(e, "still"));

  return { avatar, nameOf, face, card, open, whole, close, edit, monthOf };
})();
