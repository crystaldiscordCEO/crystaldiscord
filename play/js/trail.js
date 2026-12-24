"use strict";

function CrystalTrail(roots) {
  const MOST = 50;
  const past = [];
  let now = null;
  let coming = null;
  const same = (a, b) => a.view === b.view && a.param === b.param;

  return {
    visit(view, param = null, menu = false) {
      const next = { view, param, top: 0, tab: view, menu: false };
      const expected = coming;
      coming = null;
      if (expected && same(expected, next)) {
        past.pop();
        now = expected;
        return "pop";
      }
      if (now && same(now, next)) return "stay";
      if (!now || roots.includes(view)) {
        past.length = 0;
        now = next;
        return "tab";
      }
      now.menu = menu;
      past.push(now);
      if (past.length > MOST) past.splice(1, 1);
      next.tab = menu ? "more" : now.tab;
      now = next;
      return "push";
    },
    back: () => (coming = past.at(-1) || null),
    scrolled(top) { if (now) now.top = top; },
    deep: () => past.length > 0,
    tab: () => now?.tab || "",
    here: () => now
  };
}
