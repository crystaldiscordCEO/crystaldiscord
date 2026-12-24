"use strict";

(() => {
  const { ui, player, events } = Crystal;
  const { $ } = ui;
  const { small, back } = Crystal.phone;
  const START = 8;
  const FAR = 110;
  const ASIDE = 70;
  const FLICK = 0.45;
  const EDGE = 24;
  const card = $("#fullscreen");
  const panel = $("#panel");
  const view = $("#view");

  const wayOf = (x, y) => (Math.abs(x) > Math.abs(y) ? (x > 0 ? "right" : "left") : y > 0 ? "down" : "up");

  const follow = (el, pick) => {
    let touch = null;
    el.addEventListener("touchstart", e => {
      const at = e.touches[0];
      touch = small() && e.touches.length === 1 ? { x: at.clientX, y: at.clientY, target: e.target, act: null, trace: [] } : null;
    }, { passive: true });
    el.addEventListener("touchmove", e => {
      if (!touch) return;
      const x = e.touches[0].clientX - touch.x;
      const y = e.touches[0].clientY - touch.y;
      const act = touch.act || pick(wayOf(x, y), touch);
      if (!act) { touch = null; return; }
      if (e.cancelable) e.preventDefault();
      if (!touch.act && Math.hypot(x, y) < START) return;
      if (!touch.act) act.start?.();
      touch.act = act;
      touch.trace.push({ x, y, at: e.timeStamp });
      if (touch.trace.length > 5) touch.trace.shift();
      act.move(x, y);
    }, { passive: false });
    const end = e => {
      const { act, trace } = touch || {};
      touch = null;
      if (!act) return;
      const first = trace[0];
      const last = e.type === "touchend" ? trace.at(-1) : { x: 0, y: 0 };
      const ms = Math.max(1, e.timeStamp - first.at);
      act.end(last.x, last.y, { x: (last.x - first.x) / ms, y: (last.y - first.y) / ms });
    };
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
  };

  const hold = (el, transform) => {
    el.style.transition = "none";
    el.style.transform = transform;
  };
  const release = (el, change) => {
    void el.offsetWidth;
    el.style.transition = "";
    change?.();
    el.style.transform = "";
  };
  const resting = (from, root) => {
    for (let el = from; el && el !== root; el = el.parentElement) if (el.scrollTop > 0) return false;
    return !root.scrollTop;
  };

  const lower = (el, close) => ({
    move: (x, y) => hold(el, `translateY(${Math.max(0, y)}px)`),
    end: (x, y, speed) => release(el, y > FAR || speed.y > FLICK ? close : null)
  });
  const raise = () => ({
    start: () => { hold(card, "translateY(100%)"); Crystal.card.open(); },
    move: (x, y) => hold(card, `translateY(${Math.max(0, innerHeight - 90 + y)}px)`),
    end: (x, y, speed) => release(card, y < -FAR || speed.y < -FLICK ? null : Crystal.card.close)
  });
  const turn = el => ({
    move: x => { hold(el, `translateX(${x * .8}px)`); el.style.opacity = Math.max(.2, 1 - Math.abs(x) / 320); },
    end: (x, y, speed) => {
      const way = x < -ASIDE || speed.x < -FLICK ? 1 : x > ASIDE || speed.x > FLICK ? -1 : 0;
      if (way) {
        way > 0 ? player.next() : player.prev();
        hold(el, `translateX(${way * 70}px)`);
        el.style.opacity = 0;
      }
      release(el, () => { el.style.opacity = ""; });
    }
  });

  follow(card, (way, { target }) => {
    if (way === "down") return resting(target, card) && !target.closest(".fs-seek") ? lower(card, Crystal.card.close) : null;
    if (way === "up" || !target.closest(".fs-left") || target.closest(".fs-seek, .fs-actions, .fs-extras")) return null;
    return turn($("#fsStage"));
  });

  follow(panel, (way, { target }) => (way === "down" && resting(target, panel) ? lower(panel, Crystal.panel.leave) : null));

  follow($(".player"), way => {
    if (!player.current() || way === "down") return null;
    return way === "up" ? raise() : turn($(".np"));
  });

  follow(document, (way, { x, target }) => {
    const box = target.closest?.(".modal-card");
    if (box) {
      const modal = box.closest(".modal");
      if (way !== "down" || modal.matches(".home-screen, .middle") || target.closest("input[type=range], canvas") || !resting(target, box)) return null;
      return lower(box, () => {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
      });
    }
    const drawer = target.closest?.(".dm, .pro-pop, .pro-whole > .pro");
    if (drawer) {
      if (way !== "down" || !resting(target, drawer)) return null;
      return lower(drawer, drawer.matches(".dm") ? Crystal.friends.closeChat : Crystal.profile.close);
    }
    if (way !== "right" || x > EDGE || document.body.dataset.place !== "deep") return null;
    if (target.closest?.(".player, .dock, .popover, .modal") || Crystal.card.isOpen() || Crystal.panel.isOpen()) return null;
    return {
      move: x => { hold(view, `translateX(${Math.max(0, x)}px)`); view.style.opacity = Math.max(.15, 1 - x / innerWidth); },
      end: (x, y, speed) => {
        if (x > ASIDE || speed.x > FLICK) back();
        else release(view, () => { view.style.opacity = ""; });
      }
    };
  });
  events.on("render", () => { view.style.transition = view.style.transform = view.style.opacity = ""; });

  document.addEventListener("gesturestart", e => { if (small()) e.preventDefault(); });

  const settle = rules => {
    for (const rule of rules) {
      if (rule.selectorText?.includes(":hover")) rule.selectorText = rule.selectorText.replaceAll(":hover", ":not(*, .hover)");
      if (rule.cssRules) settle(rule.cssRules);
    }
  };
  if (matchMedia("(hover: none)").matches) document.addEventListener("DOMContentLoaded", () => { for (const sheet of document.styleSheets) settle(sheet.cssRules); });
})();
