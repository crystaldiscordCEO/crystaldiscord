"use strict";

(() => {
  const APPS = ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"];
  const CALLS = ["playVideo", "pauseVideo", "stopVideo", "seekTo", "setVolume", "cueVideoById"];
  const VARS = ["playsinline", "rel", "modestbranding", "listType", "list"];
  const VIDEO = /^[\w-]{11}$/;
  const BEAT = 250;
  let player = null;
  let wanted = null;
  let ready = false;
  let loaded = false;

  const tell = (event, data) => parent.postMessage({ crystalfy: 1, event, data }, "*");
  const open = () => {
    if (player || !wanted || !loaded) return;
    const { videoId, playerVars } = wanted;
    player = new YT.Player("player", {
      width: "100%",
      height: "100%",
      ...(VIDEO.test(videoId) ? { videoId } : {}),
      playerVars: Object.fromEntries(VARS.filter(k => playerVars?.[k] !== undefined).map(k => [k, playerVars[k]])),
      events: {
        onReady: () => { ready = true; tell("ready"); },
        onStateChange: e => { inform(); tell("state", e.data); },
        onError: e => tell("error", e.data)
      }
    });
  };
  const inform = () => {
    if (ready && player) tell("info", { at: player.getCurrentTime?.() || 0, of: player.getDuration?.() || 0, list: player.getPlaylist?.() || null });
  };

  window.onYouTubeIframeAPIReady = () => { loaded = true; open(); };
  window.addEventListener("message", e => {
    if (e.source !== parent || !APPS.includes(e.origin) || e.data?.crystalfy !== 1) return;
    const { call, args = [] } = e.data;
    if (call === "open") {
      wanted ||= args[0] || {};
      open();
    } else if (player && CALLS.includes(call) && (call !== "cueVideoById" || VIDEO.test(args[0]))) player[call](...args);
  });
  setInterval(inform, BEAT);

  const api = document.createElement("script");
  api.src = "https://www.youtube.com/iframe_api";
  document.head.append(api);
  tell("loaded");
})();
