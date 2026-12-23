"use strict";

Crystal.pace = (() => {
  const { state, events } = Crystal;
  const SCREEN = 60;
  const win = window.__TAURI__?.window?.getCurrentWindow?.();
  const shell = window.CrystalShell;
  const isAway = () => document.hidden || (shell ? shell.away : !active && !document.hasFocus());
  let active = false;
  let away = isAway();
  let at = 0;
  let turn = 0;
  let gap = 1000 / SCREEN;
  let spare = 1;

  const count = now => {
    if (now === at) return turn;
    const passed = now - at;
    if (passed > 0 && passed < 50) gap += (passed - gap) * 0.05;
    at = now;
    return ++turn;
  };

  const due = (now, times = 1) => {
    const extra = Math.max(1, Math.floor(1000 / gap / SCREEN + 0.3));
    return count(now) % (extra * (state.smooth ? 1 : 2) * spare * times) === 0;
  };

  const mark = () => document.body.classList.toggle("unseen", away);
  const check = () => {
    const next = isAway();
    if (next === away) return;
    away = next;
    mark();
    events.emit("seen", !away);
  };
  const hear = value => { active = value; check(); };
  const ask = () => { win?.isFocused?.().then(hear, () => {}); };

  document.addEventListener("visibilitychange", check);
  ["focus", "blur"].forEach(name => addEventListener(name, check));
  setInterval(() => { check(); ask(); }, 1000);
  win?.onFocusChanged?.(({ payload }) => hear(payload));
  ask();
  events.on("lite", () => { spare = 2; });
  mark();

  return { due, away: () => away };
})();
