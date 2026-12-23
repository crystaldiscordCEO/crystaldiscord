"use strict";

(() => {
  const { audio: media, events, phone, player } = Crystal;
  const card = navigator.mediaSession;
  if (!phone.safari || !card) return;

  const LINGER = 20000;
  const DRIFT = 1.5;

  const hush = new Audio("assets/silence.mp3");

  let told = { at: 0, time: 0, duration: 0 };
  let resting = 0;
  let idle = 0;

  const wanted = () => !media.paused && player.playing()?.engine !== "youtube";
  const length = () => media.duration || player.playing()?.duration || 0;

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
    hush.loop = true;
    if (hush.error) hush.load();
    if (on) hush.play().catch(() => {});
    else hush.pause();
    tell();
  };

  const renew = () => {
    if (hush.paused || !hush.duration) return;
    hush.loop = false;
    hush.currentTime = hush.duration - .2;
  };

  hush.addEventListener("ended", () => sound(wanted()));
  hush.addEventListener("error", () => { if (!hush.loop) sound(wanted()); });
  hush.addEventListener("timeupdate", () => {
    if (wanted()) idle = 0;
    else if (!idle) idle = Date.now();
    else if (Date.now() - idle > LINGER) hush.pause();
  });

  document.addEventListener("click", () => {
    if (!hush.readyState) hush.load();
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
