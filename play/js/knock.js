"use strict";

Crystal.knock = (() => {
  const { ui, profile, people, pace } = Crystal;
  const { esc } = ui;
  const LIFE = 40;
  const LONGEST = 600000;
  const MOST = 3;
  const frame = window.__TAURI__?.window;
  const open = new Map();
  let box = null;
  let clock = 0;

  const close = key => {
    const card = open.get(key);
    if (!card) return;
    open.delete(key);
    card.el.classList.add("out");
    setTimeout(() => card.el.remove(), 260);
    if (open.size) return;
    clearInterval(clock);
    clock = 0;
  };

  const tick = () => {
    for (const [key, card] of open) {
      if (!pace.away()) card.left--;
      if (card.left <= 0 || Date.now() - card.at > LONGEST) close(key);
    }
  };

  const flash = () => {
    if (!frame || !pace.away()) return;
    frame.getCurrentWindow().requestUserAttention(frame.UserAttentionType.Informational).catch(() => {});
  };

  const show = ({ key, who = null, icon = "", title = "", text, yes, no = "Потом", run, skip, life = LIFE }) => {
    open.get(key)?.el.remove();
    open.delete(key);
    while (open.size >= MOST) {
      const [oldest, card] = open.entries().next().value;
      card.el.remove();
      open.delete(oldest);
    }
    if (!box) {
      box = document.createElement("div");
      box.className = "knocks";
      document.body.append(box);
    }
    const el = document.createElement("div");
    el.className = "knock glass";
    el.setAttribute("role", "alertdialog");
    const draw = () => {
      el.innerHTML = `${who ? profile.avatar(who, 40, true) : `<i class="knock-icon">${icon}</i>`}<div><b>${who ? profile.nameOf(who) : esc(title)}</b><span>${esc(text)}</span></div><p><button class="btn" data-yes>${esc(yes)}</button><button class="btn ghost" data-no>${esc(no)}</button></p>`;
    };
    draw();
    el.addEventListener("click", e => {
      const agreed = e.target.closest("[data-yes]");
      if (!agreed && !e.target.closest("[data-no]")) return;
      close(key);
      (agreed ? run : skip)?.();
    });
    box.prepend(el);
    open.set(key, { el, at: Date.now(), left: life });
    clock ||= setInterval(tick, 1000);
    if (who) people.load([who]).then(got => { if (got && open.get(key)?.el === el) draw(); });
    flash();
  };

  const clear = () => [...open.keys()].forEach(close);

  return { show, close, clear, flash };
})();
