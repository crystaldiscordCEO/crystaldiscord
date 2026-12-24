"use strict";

(() => {
  const { ui, store, state, events } = Crystal;
  const root = document.documentElement;
  const body = document.body;
  const btn = document.getElementById("panelBtn");
  const fold = document.getElementById("panelFold");
  const edge = document.getElementById("panelEdge");
  const narrow = matchMedia("(max-width: 1180px)");
  const quiet = matchMedia("(prefers-reduced-motion: reduce)");
  let wide = store.get("panel", true);
  let over = false;
  let sliding = null;

  const isOpen = () => (narrow.matches ? over : wide);

  const move = change => {
    if (state.eco || quiet.matches || Crystal.phone?.small() || !document.startViewTransition) { change(); return; }
    root.classList.add("folding");
    const job = document.startViewTransition(change);
    sliding = job;
    job.ready.catch(() => {});
    job.finished.finally(() => {
      if (sliding !== job) return;
      sliding = null;
      root.classList.remove("folding");
    });
  };

  const paint = () => {
    const open = isOpen();
    body.classList.toggle("panel-shut", !open);
    btn.classList.toggle("on", open);
    for (const b of [btn, edge]) {
      b.setAttribute("aria-expanded", open);
      b.title = open ? "Свернуть правую панель (P)" : "Показать текст и очередь (P)";
    }
    ui.openPanel();
    events.emit("panel", open);
  };

  const set = open => {
    if (open === isOpen()) return;
    if (narrow.matches) over = open;
    else store.set("panel", wide = open);
    move(paint);
  };
  const toggle = () => set(!isOpen());
  const show = tab => {
    state.tab = tab;
    if (isOpen()) ui.openPanel();
    else set(true);
  };

  btn.addEventListener("click", toggle);
  edge.addEventListener("click", toggle);
  fold.addEventListener("click", () => set(false));
  narrow.addEventListener("change", () => { over = false; paint(); });
  events.on("restored", keys => { if (keys.has("panel")) { wide = store.get("panel", true); paint(); } });
  ui.addCommand({ title: "Правая панель: свернуть или показать", hint: "P", run: toggle });

  Crystal.panel = { isOpen, set, show, toggle, move, leave: () => { if (narrow.matches) set(false); }, start: paint };
})();
