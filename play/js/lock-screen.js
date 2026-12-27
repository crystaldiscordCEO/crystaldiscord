"use strict";

(() => {
  const { audio: media, events, phone, player } = Crystal;
  const card = navigator.mediaSession;
  if (phone.platform !== "ios" || !card) return;

  const LINGER = 20000;
  const AWAKE = 10 * 60000;
  const DRIFT = 1.5;
  const TURN = 800;
  const REMIND = 5000;

  const [awake, hush] = [0, 1].map(() => new Audio("assets/silence.m4a"));
  const silences = [awake, hush];

  let told = { at: 0, time: 0, duration: 0 };
  let resting = 0;
  let turning = 0;
  let free = false;

  const wanted = () => !media.paused && player.playing()?.engine !== "youtube";
  const length = () => media.duration || player.playing()?.duration || 0;
  const broken = x => x.error || x.duration < 1;

  const buttons = {
    play: player.play,
    pause: player.pause,
    nexttrack: player.next,
    previoustrack: player.prev,
    seekto: e => { player.seek(e.seekTime); tell(); },
    seekforward: null,
    seekbackward: null
  };

  const tell = () => {
    const { currentTime: time, paused, engine, playbackRate } = media;
    const duration = length();
    Object.entries(buttons).forEach(([name, press]) => card.setActionHandler(name, press));
    card.playbackState = paused ? "paused" : "playing";
    told = { at: Date.now(), time, duration };
    if (duration > 0 && isFinite(duration)) card.setPositionState({ duration, position: Math.min(duration, time), playbackRate: engine ? 1 : playbackRate });
  };

  const sound = on => {
    if (turning) return tell();
    silences.forEach(x => {
      const lost = !x.paused && broken(x);
      x.loop = true;
      if (broken(x)) x.load();
      if (on || lost) x.play().catch(() => {});
    });
    if (!on) hush.pause();
    if (player.playing()?.engine === "youtube") awake.pause();
    tell();
  };

  const renew = () => {
    if (hush.paused || !hush.duration) return;
    if (silences.some(broken)) return sound(wanted());
    hush.loop = false;
    hush.currentTime = hush.duration - .2;
  };

  const turned = () => {
    if (!turning) return;
    turning = clearTimeout(turning);
    sound(wanted());
  };

  silences.forEach(x => x.addEventListener("seeked", tell));
  hush.addEventListener("seeked", () => { if (!hush.seeking) turned(); });
  hush.addEventListener("ended", () => {
    turning = setTimeout(turned, TURN);
    hush.currentTime = 0;
  });
  hush.addEventListener("error", () => { if (!hush.loop) sound(wanted()); });

  [[hush, LINGER], [awake, AWAKE]].forEach(([x, limit]) => {
    let idle = 0;
    x.addEventListener("timeupdate", () => {
      if (wanted()) idle = 0;
      else if (!idle) idle = Date.now();
      else if (Date.now() - idle > limit) x.pause();
    });
  });

  if (window.CrystalShell) {
    const hold = () => window.CrystalShell.call("playing", { playing: !awake.paused }).catch(() => {});
    ["play", "pause"].forEach(name => awake.addEventListener(name, hold));
    setInterval(() => { if (!awake.paused) hold(); }, REMIND);
    hold();
  }

  document.addEventListener("click", () => {
    silences.forEach(x => { if (!free || !x.readyState) x.load(); });
    free = true;
    [300, 600, 900].forEach(ms => setTimeout(() => sound(wanted() || !hush.paused), ms));
  }, true);

  events.on("play", () => {
    clearTimeout(resting);
    if (hush.paused || hush.error || !wanted()) sound(wanted());
    else { tell(); renew(); }
  });
  events.on("pause", () => { tell(); clearTimeout(resting); resting = setTimeout(renew, 300); });
  events.on("ended", () => clearTimeout(resting));
  events.on("time", time => {
    const passed = media.paused ? 0 : (Date.now() - told.at) / 1000;
    if (Math.abs(time - told.time - passed) > DRIFT || Math.abs(length() - told.duration) > DRIFT) tell();
  });
})();
