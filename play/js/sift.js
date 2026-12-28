"use strict";

Crystal.sift = (() => {
  const { ui, lib, state, events, lang } = Crystal;
  const { esc } = ui;
  const ENOUGH = 10;
  const PAUSE = 120;
  const LAST = 1e9;
  const NEAR = 25;
  const ORDERS = {
    own: "По порядку",
    fresh: "Сначала новые",
    title: "По названию",
    artist: "По артисту",
    short: "Сначала короткие",
    long: "Сначала длинные"
  };
  const LENS = '<svg viewBox="0 0 24 24"><path d="M10.5 3a7.5 7.5 0 0 1 5.9 12.1l4.3 4.2-1.4 1.4-4.2-4.3A7.5 7.5 0 1 1 10.5 3zm0 2a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11z"/></svg>';
  const chosen = new Map();
  const EMPTY = { words: "", order: "own", twins: false };

  const flat = text => lib.untwin(String(text || "").toLowerCase()).replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const long = t => t.full || t.duration || 0;
  const keyOf = t => {
    const { title, performer } = Crystal.mixing.nameOf(t);
    const [name] = lib.songNames(title, performer);
    const version = lib.sameTake(t.title, "") ? "" : flat(t.title);
    return name ? [Crystal.artists.norm(Crystal.artists.lead(performer)), name, version].join("|") : "";
  };

  const twinsOf = list => {
    const met = new Map();
    list.forEach(t => {
      const key = keyOf(t);
      if (key) met.set(key, [...(met.get(key) || []), t]);
    });
    const near = (a, b) => !long(a) || !long(b) || Math.abs(long(a) - long(b)) <= NEAR;
    return [...met.values()].flatMap(same => same.filter(t => same.some(x => x !== t && near(x, t))));
  };

  const byText = pick => {
    const { compare } = new Intl.Collator([lang.code, "ru", "en"], { numeric: true, sensitivity: "base" });
    return (a, b) => compare(pick(a), pick(b));
  };
  const SORT = {
    own: list => list,
    fresh: list => list.toReversed(),
    title: list => list.toSorted(byText(t => t.title)),
    artist: list => list.toSorted(byText(t => `${t.artist} ${t.title}`)),
    short: list => list.toSorted((a, b) => (long(a) || LAST) - (long(b) || LAST)),
    long: list => list.toSorted((a, b) => long(b) - long(a))
  };

  const place = () => `${state.view}|${state.param || ""}`;
  const now = () => chosen.get(place()) || EMPTY;
  const pick = (list, { words, order, twins }) => {
    const wanted = flat(words).split(" ").filter(Boolean);
    const some = twins ? twinsOf(list) : SORT[order](list);
    if (!wanted.length) return some;
    return some.filter(t => { const text = ` ${flat(`${t.title} ${t.artist} ${t.album}`)}`; return wanted.every(w => text.includes(` ${w}`)); });
  };

  const note = (shown, all) => {
    const { words, twins } = now();
    if (!shown.length) return "Ничего не нашлось";
    if (twins) return "Одна и та же песня из разных мест. Лишнюю можно убрать";
    return words.trim() ? `Нашлось ${shown.length} из ${all.length}` : "";
  };

  let whole = [];
  let typing = null;
  let table = null;

  const block = (list, draw) => {
    const field = document.activeElement;
    typing = field?.id === "siftWords" ? { at: place(), from: field.selectionStart, to: field.selectionEnd } : null;
    whole = list;
    table = draw;
    if (list.length < ENOUGH) return { shown: list, html: draw(list) };
    const shown = pick(list, now());
    const { words, order, twins } = now();
    return {
      shown,
      html: `<div class="sift"><label class="sift-find">${LENS}<input class="field" id="siftWords" type="search" autocomplete="off" spellcheck="false" placeholder="Найти в этом списке" aria-label="Найти в этом списке" value="${esc(words)}"></label>
        <select class="field" id="siftOrder" aria-label="Порядок песен"${twins ? " disabled" : ""}>${Object.entries(ORDERS).map(([id, name]) => `<option value="${id}"${id === order ? " selected" : ""}>${name}</option>`).join("")}</select>
        <button class="chip${twins ? " active" : ""}" id="siftTwins" aria-pressed="${twins}">Повторы</button></div>
        <div class="sift-note" id="siftNote" role="status">${note(shown, list)}</div><div id="siftList">${shown.length ? draw(shown) : ""}</div>`
    };
  };

  const redraw = () => {
    const box = document.querySelector("#siftList");
    if (!box) return;
    const shown = pick(whole, now());
    ui.setList(shown);
    box.innerHTML = shown.length ? table(shown) : "";
    document.querySelector("#siftNote").textContent = note(shown, whole);
    ui.growRows();
  };
  const change = more => {
    const next = { ...now(), ...more };
    if (next.words || next.twins || next.order !== "own") chosen.set(place(), next);
    else chosen.delete(place());
  };

  let timer = 0;
  document.addEventListener("input", e => {
    if (e.target.id !== "siftWords") return;
    change({ words: e.target.value });
    clearTimeout(timer);
    timer = setTimeout(redraw, PAUSE);
  });
  document.addEventListener("change", e => {
    if (e.target.id !== "siftOrder") return;
    change({ order: e.target.value });
    redraw();
  });
  document.addEventListener("click", e => {
    const button = e.target.closest?.("#siftTwins");
    if (!button) return;
    const twins = !now().twins;
    change({ twins });
    button.classList.toggle("active", twins);
    button.setAttribute("aria-pressed", twins);
    document.querySelector("#siftOrder").disabled = twins;
    redraw();
  });
  events.on("render", view => {
    if (view === "home") chosen.clear();
    const field = typing?.at === place() && document.querySelector("#siftWords");
    if (field && field !== document.activeElement) {
      field.focus({ preventScroll: true });
      field.setSelectionRange(typing.from, typing.to);
    }
    typing = null;
  });

  return { block, pick, twinsOf };
})();
