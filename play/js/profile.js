"use strict";

Crystal.profile = (() => {
  const { ui, looks, badges, people, player, events } = Crystal;
  const { esc } = ui;
  const PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.500v13l10.500-6.500z"/></svg>';
  const CALENDAR = '<svg viewBox="0 0 24 24"><path d="M7 2h2v2h6V2h2v2h3a1 1 0 0 1 1 1v15a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3zm12 8H5v9h14z"/></svg>';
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
    return `<button class="pro-song" data-pro-song title="Включить"><span class="pro-cover">${art ? `<img src="${esc(art)}" alt="">` : ""}${PLAY}</span><span><small>Любимый трек</small><b>${esc(people.clip(p.song.title, 120))}</b><em>${esc(people.clip(p.song.artist, 120))}</em></span></button>`;
  };

  const monthOf = time => new Date(time).toLocaleDateString("ru", { day: "numeric", month: "long", year: "numeric" }).replace(/^\d+ | г\.$/g, "");

  const card = (p, buttons = "") => {
    const look = p.look;
    const worn = badges.shown(p);
    return `<article class="pro ${look?.tint ? "tinted" : ""}" style="${look?.tint ? `--tint:${look.tint}` : ""}" data-hover>
      <div class="pro-banner">${banner(p)}</div>
      ${look?.effect ? `<cf-effect kind="${look.effect}"></cf-effect>` : ""}
      <div class="pro-top"><span class="pro-face">${face(p, 92, true)}</span>${worn.length ? `<span class="pro-badges">${worn.map(id => badges.art(id, 26)).join("")}</span>` : ""}</div>
      <div class="pro-body"><h3>${looks.name(people.clip(p.nickname, 24), look, { id: p.id })}</h3>
        ${p.about ? `<p>${esc(p.about)}</p>` : ""}${song(p)}
        ${p.since ? `<small class="pro-since">${CALENDAR}В Crystalfy с ${monthOf(p.since)}</small>` : ""}${buttons ? `<div class="pro-buttons">${buttons}</div>` : ""}</div></article>`;
  };

  const close = () => {
    shown?.el.remove();
    shown = null;
  };

  const place = (el, anchor) => {
    const r = anchor.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const right = r.right + 14 + box.width < innerWidth ? r.right + 14 : r.left - 14 - box.width;
    el.style.left = Math.max(12, Math.min(innerWidth - box.width - 12, right)) + "px";
    el.style.top = Math.max(12, Math.min(innerHeight - box.height - 12, r.top - 40)) + "px";
  };

  const open = (person, anchor, buttons = () => "") => {
    close();
    const el = document.createElement("div");
    el.className = "pro-pop";
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "Профиль");
    const draw = () => {
      el.innerHTML = card(people.of(person), buttons(people.of(person)) + (Crystal.friends?.profileButtons(people.of(person)) || ""));
      if (anchor.isConnected) place(el, anchor);
    };
    shown = { el, id: person.id, draw };
    document.body.appendChild(el);
    draw();
    people.load([person]).then(got => { if (got && shown?.el === el) draw(); });
    return el;
  };

  const edit = tab => {
    ui.navigate("page", "account").then(() => events.emit("profile-tab", tab));
  };

  document.addEventListener("pointerdown", e => { if (shown && !e.target.closest(".pro-pop")) close(); }, true);
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !shown) return;
    e.stopPropagation();
    close();
  }, true);
  document.addEventListener("click", e => {
    if (!e.target.closest("[data-pro-song]")) return;
    const p = e.target.closest(".pro-pop") ? people.of({ id: shown?.id }) : people.preview();
    if (p.song) player.playList([people.unpack(p.song)], 0);
  });
  events.on("profile", () => { if (shown && shown.id === people.me?.id) shown.draw(); });
  events.on("render", close);

  const swap = (e, name) => {
    const box = e.target.closest?.("[data-hover]");
    if (!box || box.contains(e.relatedTarget)) return;
    box.querySelectorAll("img[data-live]").forEach(img => { img.src = img.dataset[name]; });
  };
  document.addEventListener("pointerover", e => swap(e, "live"));
  document.addEventListener("pointerout", e => swap(e, "still"));

  return { avatar, nameOf, face, card, open, close, edit, monthOf };
})();
