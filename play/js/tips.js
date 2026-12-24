"use strict";

Crystal.tips = (() => {
  const { badges, events, ui } = Crystal;
  const { esc } = ui;
  const CARDS = "[data-badge], .gem, .mark";
  const QUIET = ".bad, .badge-news, .plus-page";
  const CARD_WAIT = 90;
  const WORDS_WAIT = 420;
  const WARM = 350;
  const TOUCHED = 2600;
  const SIZE = 52;
  const EDGE = 10;
  const GAP = 10;
  const WIDE = 240;
  const held = new Map();
  let owner = null;
  let tip = null;
  let timer = 0;
  let pointer = 0;
  let closed = -WARM;

  const parts = text => {
    const [, before, key] = /^(.+) \((F|P|Esc|Пробел|Space)\)$/.exec(text) || [];
    return key ? { text: before, key } : { text, key: "" };
  };
  const words = title => {
    const { text, key } = parts(title);
    return `<span>${esc(text)}</span>${key ? `<kbd>${esc(key)}</kbd>` : ""}`;
  };
  const isCard = el => el.matches(CARDS);
  const cardOf = el => {
    if (el.dataset.badge) return { ...badges.about(el.dataset.badge), picture: badges.art(el.dataset.badge, SIZE) };
    if (el.matches(".mark")) return { title: el.alt, text: "Личный значок рядом с ником", kind: "Crystalfy Plus", metal: "crystal", picture: `<img src="${esc(el.src)}" alt="">` };
    return { ...badges.about("plus"), text: "Поддерживает проект подпиской", metal: "crystal", picture: badges.art("plus-6", SIZE) };
  };

  const keep = () => {
    for (let el = owner; el; el = el.parentElement) {
      if (!el.hasAttribute("title")) continue;
      held.set(el, el.getAttribute("title").trim());
      el.removeAttribute("title");
    }
  };
  const watch = new MutationObserver(() => {
    if (!owner?.hasAttribute("title")) return;
    keep();
    if (tip) draw();
  });

  const quiet = () => {
    clearTimeout(timer);
    if (tip) closed = performance.now();
    tip?.remove();
    tip = null;
  };
  const leave = () => {
    quiet();
    watch.disconnect();
    held.forEach((text, el) => { if (!el.hasAttribute("title")) el.setAttribute("title", text); });
    held.clear();
    owner = null;
  };

  const place = () => {
    Crystal.lang.now();
    const at = owner.getBoundingClientRect();
    const middle = at.width > WIDE ? pointer : at.left + at.width / 2;
    const left = Math.max(EDGE, Math.min(innerWidth - tip.offsetWidth - EDGE, middle - tip.offsetWidth / 2));
    const under = at.top - tip.offsetHeight - GAP < EDGE;
    tip.classList.toggle("under", under);
    tip.style.left = left + "px";
    tip.style.top = Math.min(innerHeight - tip.offsetHeight - EDGE, under ? at.bottom + GAP : at.top - tip.offsetHeight - GAP) + "px";
    tip.style.setProperty("--x", middle - left + "px");
  };
  const draw = () => {
    if (isCard(owner)) {
      const { title, text, kind, metal, picture } = cardOf(owner);
      tip.className = `tip badge-tip m-${metal}`;
      tip.innerHTML = `${picture}<span><small>${esc(kind)}</small><b>${esc(title)}</b><em>${esc(text)}</em></span>`;
    } else {
      const text = held.get(owner);
      if (!text) { quiet(); return; }
      tip.className = "tip";
      tip.innerHTML = words(text);
    }
    place();
  };
  const show = () => {
    if (!owner?.isConnected) { leave(); return; }
    tip = document.createElement("div");
    tip.setAttribute("role", "tooltip");
    document.body.append(tip);
    draw();
  };

  const targetOf = el => {
    const card = el.closest?.(CARDS);
    if (card && !card.closest(QUIET)) return card;
    for (let at = el; at; at = at.parentElement) if (held.has(at) || at.hasAttribute?.("title")) return at;
    return null;
  };
  document.addEventListener("pointerover", e => {
    if (Crystal.phone?.platform && e.pointerType !== "touch") return;
    const next = targetOf(e.target);
    if (owner && next === owner) return;
    if (owner) leave();
    if (!next || (e.buttons && e.pointerType !== "touch")) return;
    const card = isCard(next);
    if (e.pointerType === "touch" && !card) return;
    owner = next;
    pointer = e.clientX;
    keep();
    watch.observe(owner, { attributes: true, attributeFilter: ["title"] });
    timer = setTimeout(show, card || performance.now() - closed < WARM ? CARD_WAIT : WORDS_WAIT);
    if (e.pointerType === "touch") setTimeout(() => { if (owner === next) leave(); }, TOUCHED);
  });
  document.addEventListener("pointerout", e => {
    if (owner && !e.relatedTarget && e.pointerType !== "touch") leave();
  });
  document.addEventListener("pointerdown", e => {
    if (owner && !(e.pointerType === "touch" && owner.contains(e.target))) quiet();
  }, true);
  ["wheel", "keydown"].forEach(name => document.addEventListener(name, quiet, { capture: true, passive: true }));
  document.addEventListener("scroll", e => { if (owner && e.target.contains(owner)) quiet(); }, { capture: true, passive: true });
  events.on("render", () => { if (owner && !owner.isConnected) leave(); });

  return { parts, words };
})();
