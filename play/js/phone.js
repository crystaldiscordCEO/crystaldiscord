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
  const MORE = '<svg viewBox="0 0 24 24"><path d="M4 6h16v2H4zm0 5h16v2H4zm0 5h16v2H4z"/></svg>';
  const ARROW = '<svg viewBox="0 0 24 24"><path d="M14.6 4.2 16 5.6 9.6 12l6.4 6.4-1.4 1.4L6.8 12z"/></svg>';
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
    <button class="nav-item" data-more aria-expanded="false">${MORE}<span>Еще</span></button></nav>`);
  const line = make('<i class="mini-line"></i>');
  const queueChip = make(`<button class="fs-chip phone-only">${QUEUE}<span>Очередь</span></button>`);
  const extras = make('<div class="fs-extras phone-only"></div>');
  $(".app").append(dock);
  $(".player").append(line);
  $(".fs-actions").append(queueChip);
  $(".fs-left").append(extras);

  const view = $("#view");
  const bar = $(".app > .topbar");
  const barBack = make(`<button class="icon bar-back phone-only" aria-label="Назад">${ARROW}</button>`);
  const barTitle = make('<b class="bar-title phone-only" aria-hidden="true"></b>');
  bar.prepend(barBack, barTitle);

  const moreBtn = $("[data-more]", dock);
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
  $("#socialTop").addEventListener("click", e => { if (e.target.closest("button")) { sheet(false); Crystal.panel.leave(); } });
  let fromMenu = false;
  const hidden = (menu, page = menu) => {
    fromMenu = menu;
    document.documentElement.toggleAttribute("data-menu", menu);
    document.documentElement.toggleAttribute("data-over", page);
  };
  document.addEventListener("click", () => {
    const menu = sheetOpen();
    hidden(menu, menu || small.matches && (Crystal.card.isOpen() || Crystal.panel.isOpen() || !!document.querySelector(".modal")));
  }, true);
  document.addEventListener("keydown", e => {
    const field = e.target;
    if (e.key === "Enter" && !e.isComposing && !e.defaultPrevented && small.matches && field.matches?.("input") && field.value) field.blur();
  });
  $(".sidebar").addEventListener("click", e => { if (e.target.closest("button")) sheet(false); });
  queueChip.addEventListener("click", () => {
    Crystal.card.close();
    Crystal.panel.show("queue");
  });
  $(".player").addEventListener("click", e => {
    if (small.matches && !e.target.closest("button, a") && player.current()) Crystal.card.open();
  });

  const trail = CrystalTrail(["home", "search", "library"]);
  const paintBar = () => {
    const head = view.querySelector("h1, h2");
    const gone = !!head && head.getBoundingClientRect().bottom < bar.getBoundingClientRect().bottom - 6;
    body.classList.toggle("scrolled", view.scrollTop > 6);
    body.classList.toggle("titled", gone);
    if (gone) barTitle.textContent = (state.view === "page" && Crystal.registry.pages.get(state.param)?.title) || head.textContent;
  };
  view.addEventListener("scroll", () => {
    trail.scrolled(view.scrollTop);
    if (small.matches) paintBar();
  }, { passive: true });
  events.on("render", () => {
    const way = trail.visit(state.view, state.param, fromMenu);
    if (way === "stay") return;
    document.documentElement.dataset.way = way;
    body.dataset.place = trail.deep() ? "deep" : state.view;
    dock.dataset.tab = trail.tab();
    if (way === "pop") {
      view.scrollTop = trail.here().top;
      if (trail.here().menu) sheet(true);
    }
    if (small.matches) paintBar();
  });
  const paintQuiet = () => body.classList.toggle("quiet", !player.current());
  ["nowplaying", "trackchange"].forEach(name => events.on(name, paintQuiet));
  paintQuiet();

  const back = () => {
    const modal = [...document.querySelectorAll(".modal")].at(-1);
    if (document.querySelector(".popover")) ui.closePopover();
    else if (document.querySelector(".pro-pop, .pro-whole")) Crystal.profile.close();
    else if (modal) document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }));
    else if (Crystal.friends?.closeChat()) return true;
    else if (Crystal.card.isOpen()) Crystal.card.close();
    else if (sheetOpen()) sheet(false);
    else if (small.matches && Crystal.panel.isOpen()) Crystal.panel.leave();
    else if (trail.deep()) {
      const to = trail.back();
      hidden(to.menu);
      ui.navigate(to.view, to.param);
    } else if (state.view !== "home") ui.navigate("home");
    else return false;
    return true;
  };
  barBack.addEventListener("click", back);
  Crystal.phone.back = back;

  const paintLine = () => {
    const total = audio.duration || player.current()?.duration || 0;
    line.style.transform = `scaleX(${total ? Math.min(1, audio.currentTime / total) : 0})`;
  };
  events.on("time", () => { if (small.matches) paintLine(); });
  events.on("trackchange", paintLine);

  if (!shell && !safari) return;
  body.classList.add("shell", Crystal.phone.platform);
  if (shell || navigator.standalone) $('meta[name="viewport"]').content += ", maximum-scale=1, user-scalable=no";
  audio.level = CRYSTALFY_LOUDNESS.MOST;
  document.addEventListener("contextmenu", e => { if (!e.target.closest("input, textarea, [contenteditable]")) e.preventDefault(); });
  if (Crystal.phone.platform === "ios") {
    const sound = Crystal.audioElement;
    document.addEventListener("click", () => {
      if (!sound.getAttribute("src")) sound.load();
      Crystal.chime.play("crystal", "message", 0);
    }, { capture: true, once: true });
  }
  if (!shell) return;

  const PRESSED = ".dock button, .play, .row-like, .like, .fs-chip, .bar-back, .popover button, input[type=checkbox]";
  if (shell.platform === "ios") document.addEventListener("click", e => { if (e.target.closest(PRESSED)) shell.call("tap").catch(() => {}); }, true);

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
    if (!t || shell.platform === "ios") return;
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
