"use strict";

(() => {
  const { core, event } = window.__TAURI__;
  const { say } = CRYSTALFY_LANG;
  const $ = id => document.getElementById(id);
  const body = document.body;
  const box = $("island");
  const ORDER = ["small", "mid", "big"];
  const SIZES = { small: [264, 44], mid: [344, 124], big: [344, 392] };
  const MORPH = 460;
  const LEAST = 0.8;
  const MOST = 1.6;
  const LEAD = 0.15;
  const DRAG = 4;
  const NOTCH = 50;

  let shape = "mid";
  let scale = 1;
  let calm = false;
  let shown = false;
  let song = null;
  let words = { lines: [], plain: false, shift: 0, status: "" };
  let clock = { at: 0, stamp: Date.now(), rate: 1, paused: true, long: 0 };
  let line = -1;
  let held = [0, 0];
  let turn = 0;
  let ticking = 0;
  let scrub = null;

  const act = (what, value = null) => event.emitTo("main", "island-do", { what, value });
  const wait = ms => new Promise(done => setTimeout(done, ms));
  const time = () => (clock.paused ? clock.at : clock.at + Math.max(0, Date.now() - clock.stamp) / 1000 * clock.rate);
  const pretty = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, "0")}`;
  const synced = () => words.lines.length > 0 && !words.plain;

  const goal = () => SIZES[shape].map(side => side * scale);
  const fit = async size => {
    held = size;
    const low = await core.invoke("island_fit", { size: { width: size[0], height: size[1] } });
    body.classList.toggle("low", low);
  };
  const paint = () => {
    document.documentElement.style.fontSize = `${16 * scale}px`;
    box.dataset.shape = shape;
    roll(true);
    progress();
  };
  const enter = async () => {
    shown = true;
    paint();
    await fit(goal());
    box.classList.add("enter");
  };
  const settle = async (instant = calm) => {
    const mine = ++turn;
    const want = goal();
    const room = want.map((side, i) => Math.max(side, held[i]));
    if (instant) body.classList.add("instant");
    if (room.some((side, i) => side > held[i])) await fit(room);
    if (mine !== turn) return;
    paint();
    await wait(instant ? 30 : MORPH);
    if (mine !== turn) return;
    body.classList.remove("instant");
    if (want.some((side, i) => side !== held[i])) await fit(want);
  };
  const keep = () => act("look", { shape, scale });
  const step = by => {
    const next = ORDER[ORDER.indexOf(shape) + by];
    if (!next) return;
    shape = next;
    settle();
    keep();
  };

  const roll = (instant = false) => {
    const p = $("roll").children[Math.max(0, line)];
    if (words.plain && words.lines.length) { $("roll").style.transform = ""; return; }
    if (instant) $("roll").style.transition = "none";
    const room = $("words").clientHeight;
    const pad = p ? parseFloat(getComputedStyle(p).paddingBottom) : 0;
    $("roll").style.transform = p ? `translateY(${(room - p.offsetHeight + pad) / 2 - p.offsetTop}px)` : "";
    if (instant) { $("roll").offsetHeight; $("roll").style.transition = ""; }
  };
  const mark = () => {
    $("words").classList.toggle("before", line < 0);
    [...$("roll").children].forEach((p, i) => {
      p.classList.toggle("on", i === Math.max(0, line));
      p.classList.toggle("past", i < line);
    });
  };
  const sing = () => {
    const p = $("roll").children[line];
    if (!p || !synced()) return;
    const from = words.lines[line].t;
    const to = words.lines[line + 1]?.t ?? from + 4;
    p.style.animationDuration = `${Math.max(0.3, to - from) / clock.rate}s`;
    const move = p.getAnimations().find(x => x.animationName === "sing");
    if (move) move.currentTime = Math.max(0, time() + LEAD + words.shift - from) / clock.rate * 1000;
  };
  const tick = () => {
    clearTimeout(ticking);
    if (!synced()) return;
    const now = time() + LEAD + words.shift;
    const next = words.lines.findIndex(x => x.t > now);
    const at = (next < 0 ? words.lines.length : next) - 1;
    if (at !== line) {
      line = at;
      mark();
      roll();
    }
    sing();
    if (!clock.paused && next >= 0) ticking = setTimeout(tick, Math.max(20, Math.min(5000, (words.lines[next].t - now) / clock.rate * 1000)));
  };
  const write = () => {
    line = -1;
    const some = words.lines.length > 0;
    const said = !song ? "" : words.status === "loading" ? "Ищу текст песни..." : "Текст не нашелся";
    const lines = some ? words.lines.map(x => x.text) : [say(said)];
    if (some && words.plain) lines.unshift(say("У этого текста нет таймкодов, он целиком в большом островке"));
    $("words").className = `words ${some ? words.plain ? "plain" : "" : "none"}`;
    $("roll").replaceChildren(...lines.map((text, i) => {
      const p = document.createElement("p");
      p.setAttribute("translate", "no");
      p.dataset.line = i;
      p.textContent = text;
      return p;
    }));
    mark();
    roll(true);
    tick();
  };

  const length = () => (song && clock.long) || 0;
  const progress = () => {
    if (shape === "small") return;
    const at = scrub ?? Math.min(time(), length());
    $("done").style.setProperty("--done", `${length() ? at / length() * 100 : 0}%`);
    if (shape !== "big") return;
    $("now").textContent = pretty(at);
    $("long").textContent = pretty(length());
  };

  const HEAR = {
    look(look) {
      body.classList.toggle("calm", calm = look.calm);
      if (look.accent) box.style.setProperty("--accent", look.accent);
      if (shown) return;
      shape = SIZES[look.shape] ? look.shape : "mid";
      scale = Math.min(MOST, Math.max(LEAST, +look.scale || 1));
      enter();
    },
    song(next) {
      song = next;
      $("title").textContent = song ? song.title : say("Ничего не играет");
      $("artist").textContent = song ? song.artist : "Crystalfy";
      [$("cover"), $("glow")].forEach(el => { el.style.background = song?.cover || ""; });
      $("like").classList.toggle("on", !!song?.liked);
      progress();
    },
    words(next) {
      words = next;
      write();
    },
    clock(next) {
      const was = time();
      const fresh = next.paused !== clock.paused || next.rate !== clock.rate;
      clock = next;
      const drift = time() - was;
      if (!fresh && Math.abs(drift) < 0.25) clock = { ...clock, at: clock.at - drift * 0.8 };
      body.classList.toggle("rest", clock.paused);
      tick();
      progress();
    }
  };

  const DO = {
    less: () => step(-1),
    more: () => step(1),
    player: () => core.invoke("island_player")
  };

  const part = e => {
    const rail = $("seek").getBoundingClientRect();
    return Math.min(1, Math.max(0, (e.clientX - rail.left) / rail.width)) * length();
  };
  let press = null;
  let dropped = -Infinity;
  let moving = null;
  const carry = (grip, end) => core.invoke("island_drag", { grip, end });
  const follow = () => { moving ??= carry(press.grip, false).finally(() => { moving = null; }); };
  box.addEventListener("pointerdown", e => {
    if (e.button) return;
    if (e.target.closest("#seek") && length()) {
      scrub = part(e);
      box.setPointerCapture(e.pointerId);
      progress();
      return;
    }
    press = { x: e.screenX, y: e.screenY, grip: [e.clientX * devicePixelRatio, e.clientY * devicePixelRatio], far: false };
  });
  box.addEventListener("pointermove", e => {
    if (scrub !== null) { scrub = part(e); progress(); return; }
    if (!press) return;
    if (press.far) { follow(); return; }
    if (Math.hypot(e.screenX - press.x, e.screenY - press.y) < DRAG) return;
    press.far = true;
    box.setPointerCapture(e.pointerId);
    follow();
  });
  const release = async e => {
    if (scrub !== null) {
      act("seek", part(e));
      clock = { ...clock, at: scrub, stamp: Date.now() };
      scrub = null;
      tick();
      progress();
      return;
    }
    const last = press;
    press = null;
    if (!last?.far) return;
    dropped = performance.now();
    await moving;
    await carry(last.grip, true);
    fit(goal());
  };
  box.addEventListener("pointerup", release);
  box.addEventListener("pointercancel", release);

  box.addEventListener("click", e => {
    if (performance.now() - dropped < 250) return;
    const button = e.target.closest("[data-do]");
    if (button) {
      const what = button.dataset.do;
      DO[what] ? DO[what]() : act(what);
      return;
    }
    const p = e.target.closest("p[data-line]");
    if (p && shape === "big" && synced()) { act("seek", Math.max(0, words.lines[p.dataset.line].t - words.shift)); return; }
    if (shape === "small") step(1);
  });

  let resting = 0;
  let turned = 0;
  addEventListener("wheel", e => {
    if (shape === "big" && words.plain && e.target.closest("#words")) return;
    turned = Math.sign(turned) === Math.sign(e.deltaY) ? turned + e.deltaY : e.deltaY;
    if (Math.abs(turned) < NOTCH) return;
    const next = Math.min(MOST, Math.max(LEAST, Math.round((scale - Math.sign(turned) * 0.05) * 100) / 100));
    turned = 0;
    if (next === scale) return;
    scale = next;
    settle(true);
    clearTimeout(resting);
    resting = setTimeout(keep, 400);
  }, { passive: true });

  addEventListener("contextmenu", e => e.preventDefault());
  addEventListener("dragstart", e => e.preventDefault());
  setInterval(() => { if (!clock.paused && scrub === null) progress(); }, 250);

  event.listen("island-news", ({ payload }) => ["song", "words", "clock", "look"].forEach(key => { if (key in payload) HEAR[key](payload[key]); })).then(() => act("ready"));
})();
