"use strict";

(() => {
  const { ui, player, audio, events, state } = Crystal;
  const { $ } = ui;
  const shell = window.CrystalShell;
  const body = document.body;
  const small = matchMedia("(max-width: 760px), (max-height: 520px) and (pointer: coarse)");

  const safari = !shell && (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));

  Crystal.phone = { small: () => small.matches, safari, platform: shell?.platform || (safari ? "ios" : null), any: () => small.matches || safari || !!shell };

  const HOME = '<svg viewBox="0 0 24 24"><path d="M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z"/></svg>';
  const FIND = '<svg viewBox="0 0 24 24"><path d="M10 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm6.3 10.9 4.4 4.4-1.4 1.4-4.4-4.4z"/></svg>';
  const BOOKS = '<svg viewBox="0 0 24 24"><path d="M4 3h2v18H4zm5 0h2v18H9zm5.2.6 1.9-.6 5 17.4-1.9.6z"/></svg>';
  const FRIENDS = '<svg viewBox="0 0 24 24"><path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm7-1a3.5 3.5 0 0 0 0-7h-1a6 6 0 0 1 0 7zm-7 3c-4.4 0-7 2-7 5v3h14v-3c0-3-2.6-5-7-5zm8 0c-.5 0-1 .1-1.5.2A6.4 6.4 0 0 1 18 18v3h4v-3c0-3-2-5-5-5z"/></svg>';
  const MORE = '<svg viewBox="0 0 24 24"><path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z"/></svg>';
  const QUEUE = '<svg viewBox="0 0 24 24"><path d="M4 6h16v2H4zm0 5h10v2H4zm0 5h10v2H4zm12-4 6 3.5-6 3.5z"/></svg>';

  const make = html => {
    const box = document.createElement("template");
    box.innerHTML = html.trim();
    return box.content.firstElementChild;
  };

  const dock = make(`<nav class="dock" aria-label="Разделы">
    <button class="nav-item" data-view="home">${HOME}<span>Главная</span></button>
    <button class="nav-item" data-view="search">${FIND}<span>Поиск</span></button>
    <button class="nav-item" data-view="library">${BOOKS}<span>Медиатека</span></button>
    <button class="nav-item" data-page="friends" hidden>${FRIENDS}<span>Друзья</span></button>
    <button class="nav-item" data-more aria-expanded="false">${MORE}<span>Еще</span></button></nav>`);
  const line = make('<i class="mini-line"></i>');
  const queueChip = make(`<button class="fs-chip phone-only">${QUEUE}<span>Очередь</span></button>`);
  const extras = make('<div class="fs-extras phone-only"></div>');
  $(".app").append(dock);
  $(".player").append(line);
  $(".fs-actions").append(queueChip);
  $(".fs-left").append(extras);

  const moreBtn = $("[data-more]", dock);
  // The account plugin owns this page. Do not expose a dead tab if it is disabled.
  const dockFriends = $('[data-page="friends"]', dock);
  events.on("render", () => {
    dockFriends.hidden = !document.querySelector('.sidebar [data-page="friends"]');
    dock.classList.toggle("with-friends", !dockFriends.hidden);
  });
  const sheet = open => {
    body.classList.toggle("more-open", open);
    moreBtn.classList.toggle("active", open);
    moreBtn.setAttribute("aria-expanded", open);
  };
  const sheetOpen = () => body.classList.contains("more-open");

  const homes = ["#shuffleBtn", "#repeatBtn", "#pluginButtons"].map(name => {
    const el = $(name);
    const mark = document.createComment(name);
    el.before(mark);
    return { el, mark };
  });
  const place = () => {
    const on = small.matches;
    const [shuffle, repeat, buttons] = homes;
    body.classList.toggle("phone", on);
    if (on) {
      $(".fs-controls").prepend(shuffle.el);
      $(".fs-controls").append(repeat.el);
      extras.append(buttons.el);
    } else {
      homes.forEach(({ el, mark }) => mark.after(el));
      sheet(false);
    }
  };
  small.addEventListener("change", place);
  place();

  dock.addEventListener("click", e => {
    if (e.target.closest("[data-more]")) { sheet(!sheetOpen()); return; }
    sheet(false);
    Crystal.panel.leave();
  });
  $(".sidebar").addEventListener("click", e => { if (e.target.closest("button")) sheet(false); });
  queueChip.addEventListener("click", () => {
    Crystal.card.close();
    Crystal.panel.show("queue");
  });
  $(".player").addEventListener("click", e => {
    if (small.matches && !e.target.closest("button, a") && player.current()) Crystal.card.open();
  });

  const swipe = (el, away) => {
    let from = null;
    el.addEventListener("touchstart", e => {
      const scroller = e.target.closest(".fs-lyrics, .fs-versions, .fs-seek, .panel-body, .fs-extras");
      from = small.matches && e.touches.length === 1 && !scroller && !$(".fs-inner").scrollTop ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    }, { passive: true });
    el.addEventListener("touchend", e => {
      if (!from) return;
      const dx = e.changedTouches[0].clientX - from.x;
      const dy = e.changedTouches[0].clientY - from.y;
      from = null;
      away(dx, dy);
    }, { passive: true });
  };
  swipe($("#fullscreen"), (dx, dy) => {
    if (dy > 90 && dy > Math.abs(dx) * 1.5) Crystal.card.close();
    else if (Math.abs(dx) > 90 && Math.abs(dx) > Math.abs(dy) * 1.5) dx < 0 ? player.next() : player.prev();
  });
  swipe($("#panel"), (dx, dy) => { if (dy > 70 && dy > Math.abs(dx)) Crystal.panel.leave(); });

  const back = () => {
    const modal = [...document.querySelectorAll(".modal")].at(-1);
    if (document.querySelector(".popover")) ui.closePopover();
    else if (modal) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    else if (Crystal.card.isOpen()) Crystal.card.close();
    else if (sheetOpen()) sheet(false);
    else if (small.matches && Crystal.panel.isOpen()) Crystal.panel.leave();
    else if (state.view === "page" && state.param === "friends" && Crystal.friends?.closeChat()) {}
    else if (state.view !== "home") ui.navigate("home");
    else return false;
    return true;
  };
  Crystal.phone.back = back;

  const paintLine = () => {
    const total = audio.duration || player.current()?.duration || 0;
    line.style.transform = `scaleX(${total ? Math.min(1, audio.currentTime / total) : 0})`;
  };
  events.on("time", () => { if (small.matches) paintLine(); });
  events.on("trackchange", paintLine);

  if (!shell && !safari) return;
  body.classList.add("shell", Crystal.phone.platform);
  audio.level = CRYSTALFY_LOUDNESS.MOST;
  document.addEventListener("contextmenu", e => { if (!e.target.closest("input, textarea, [contenteditable]")) e.preventDefault(); });
  if (!shell) {
    const sound = Crystal.audioElement;
    document.addEventListener("click", () => { if (!sound.getAttribute("src")) sound.load(); }, { capture: true, once: true });
    return;
  }

  const openUrl = url => { if (/^https?:\/\//.test(url)) shell.call("open", { url }).catch(() => {}); };
  window.open = url => { openUrl(String(url)); return null; };
  document.addEventListener("click", e => {
    const a = e.target.closest("a[href]");
    if (!a || !/^https?:/.test(a.href) || a.closest(".yt-card")) return;
    e.preventDefault();
    openUrl(a.href);
  });

  const report = () => {
    const t = player.current();
    if (!t) return;
    shell.call("playing", {
      title: t.title,
      artist: t.artist,
      art: /^https:/.test(t.art || "") ? t.art : "",
      duration: audio.duration || t.duration || 0,
      position: audio.currentTime || 0,
      playing: !audio.paused
    }).catch(e => console.warn("playing", e));
  };
  let soon = 0;
  const later = () => { clearTimeout(soon); soon = setTimeout(report, 150); };
  ["nowplaying", "trackchange", "play", "pause", "matched", "seeked"].forEach(name => events.on(name, later));
  setInterval(() => { if (!audio.paused) report(); }, 5000);

  const paintBars = () => {
    const color = getComputedStyle(body).getPropertyValue("--bg").trim();
    if (/^#[\da-f]{6}$/i.test(color)) shell.call("bars", { color, light: body.classList.contains("pale") }).catch(() => {});
  };
  events.on("accent", paintBars);
  addEventListener("load", paintBars);

  let away = false;
  let paused = false;
  const isVideo = () => (state.via || player.current())?.engine === "youtube";
  const leave = () => {
    if (away) return;
    away = true;
    if (isVideo() && !audio.paused) { paused = true; player.pause(); }
  };
  const comeBack = () => {
    if (!away) return;
    away = false;
    if (paused) { paused = false; player.play(); }
  };
  document.addEventListener("visibilitychange", () => (document.hidden ? leave() : comeBack()));
  events.on("play", () => {
    if (away && isVideo()) { paused = true; player.pause(); }
  });

  const DO = {
    play: () => { paused = false; if (!away || !isVideo()) player.play(); },
    pause: () => { paused = false; player.pause(); },
    toggle: () => (audio.paused ? DO.play() : DO.pause()),
    next: () => player.next(),
    prev: () => player.prev(),
    hidden: leave,
    shown: comeBack,
    seek: to => { player.seek(+to); later(); },
    back: () => { if (!back()) shell.call("leave").catch(() => {}); }
  };
  shell.on((name, value) => DO[name]?.(value));
})();
