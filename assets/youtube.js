(() => {
  "use strict";
  if (!/(^|\.)(youtube|youtube-nocookie|youtubekids)\.com$/.test(location.hostname)) return;
  const mark = Symbol.for("crystal.youtube");
  if (window[mark]) return;
  Object.defineProperty(window, mark, { value: true });

  const AD_PARTS = ["adSlots", "adPlacements", "playerAds"];
  const SHORTS_FEED = /\/youtubei\/v1\/reel\/reel_watch_sequence\b/;
  const AD_BREAK = /\/youtubei\/v1\/player\/ad_break\b/;
  const SKIP_BUTTONS = ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern";
  const WALL = "ytd-enforcement-message-view-model";
  const HOUR = 3_600_000;
  const idle = String(Math.floor((2 + Math.random() * 3) * HOUR));
  const later = window.setTimeout.bind(window);
  const describe = Function.prototype.call.bind(Function.prototype.toString);

  const wrap = (owner, name, apply) => {
    const native = owner[name];
    if (typeof native !== "function") return;
    const text = describe(native);
    owner[name] = new Proxy(native, {
      apply,
      get: (target, key) => (key === "toString" ? () => text : Reflect.get(target, key)),
    });
  };

  const calm = body => {
    const nested = body.playerRequest && typeof body.playerRequest === "object";
    const request = nested ? body.playerRequest : body;
    const playback = request.playbackContext;
    if (!request.videoId || !playback || !playback.contentPlaybackContext) return body;
    const quiet = {
      ...request,
      playbackContext: { ...playback, contentPlaybackContext: { ...playback.contentPlaybackContext, lactMilliseconds: idle } },
    };
    return nested ? { ...body, playerRequest: quiet } : quiet;
  };

  wrap(JSON, "stringify", (native, self, args) => {
    const body = args[0];
    if (body && typeof body === "object" && body.context && body.context.client) {
      try { args[0] = calm(body); } catch {}
    }
    return Reflect.apply(native, self, args);
  });

  const isAdShort = entry => {
    try { return entry.command.reelWatchEndpoint.adClientParams.isAd === true; } catch { return false; }
  };

  const withoutAds = async response => {
    try {
      if (!response.ok) return response;
      const data = await response.clone().json();
      const holder = data.reelWatchSequenceResponse || data;
      if (!Array.isArray(holder.entries) || !holder.entries.some(isAdShort)) return response;
      holder.entries = holder.entries.filter(entry => !isAdShort(entry));
      const copy = new Response(JSON.stringify(data), { status: response.status, statusText: response.statusText, headers: response.headers });
      Object.defineProperty(copy, "url", { value: response.url });
      return copy;
    } catch {
      return response;
    }
  };

  const addressOf = input => {
    try { return typeof input === "string" ? input : input.url || String(input); } catch { return ""; }
  };

  wrap(window, "fetch", (native, self, args) => {
    const address = addressOf(args[0]);
    if (AD_BREAK.test(address)) return Promise.reject(new TypeError("Failed to fetch"));
    const pending = Reflect.apply(native, self, args);
    return SHORTS_FEED.test(address) ? pending.then(withoutAds) : pending;
  });

  const startOf = response => {
    const known = response.playerConfig && response.playerConfig.playbackStartConfig && response.playerConfig.playbackStartConfig.startSeconds;
    if (known > 0) return known;
    const query = new URLSearchParams(location.search);
    const parts = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(query.get("t") || query.get("start") || "");
    return parts ? Number(parts[1] || 0) * 3600 + Number(parts[2] || 0) * 60 + Number(parts[3] || 0) : 0;
  };

  const reload = response => {
    const id = response.videoDetails && response.videoDetails.videoId;
    const address = location.href;
    if (!id || !/^\/(watch|live)\b/.test(location.pathname)) return;
    const start = startOf(response);
    const limit = performance.now() + 10_000;
    const attempt = () => {
      if (location.href !== address) return;
      const player = document.getElementById("movie_player");
      if (player && typeof player.loadVideoById === "function") {
        if (start) player.loadVideoById(id, start);
        else player.loadVideoById(id);
      } else if (performance.now() < limit) {
        later(attempt, 20);
      }
    };
    attempt();
  };

  let initial;
  try {
    Object.defineProperty(window, "ytInitialPlayerResponse", {
      configurable: true,
      enumerable: true,
      get: () => initial,
      set: value => {
        initial = value;
        if (!value || typeof value !== "object") return;
        const held = Array.isArray(value.adSlots) && value.adSlots.length > 0;
        for (const part of AD_PARTS) delete value[part];
        if (held) reload(value);
      },
    });
  } catch {}

  let sound = null;
  let watched = null;

  const pass = player => {
    const video = player.querySelector("video");
    if (!video) return;
    const details = typeof player.getPlayerResponse === "function" && player.getPlayerResponse();
    const length = Number(details && details.videoDetails && details.videoDetails.lengthSeconds);
    const separate = length > 0 && video.duration > 0 && Math.abs(video.duration - length) > 1.5;
    if (!player.classList.contains("ad-showing") || (length > 0 && video.duration > 0 && !separate)) {
      if (sound !== null) video.muted = sound;
      sound = null;
      return;
    }
    if (sound === null) sound = video.muted;
    video.muted = true;
    for (const button of player.querySelectorAll(SKIP_BUTTONS)) button.click();
    if (separate && Number.isFinite(video.duration) && video.duration - video.currentTime > 0.3) video.currentTime = video.duration - 0.05;
    later(() => pass(player), 250);
  };

  const dismiss = () => {
    const wall = document.querySelector(WALL);
    if (!wall) return;
    (wall.closest("tp-yt-paper-dialog") || wall).remove();
    for (const shade of document.querySelectorAll("tp-yt-iron-overlay-backdrop")) shade.remove();
    const video = document.querySelector("#movie_player video");
    if (video && video.paused) video.play().catch(() => {});
  };

  const guard = () => {
    const player = document.getElementById("movie_player");
    if (player && player !== watched) {
      watched = player;
      new MutationObserver(() => {
        if (sound === null && player.classList.contains("ad-showing")) pass(player);
      }).observe(player, { attributes: true, attributeFilter: ["class"] });
      if (player.classList.contains("ad-showing")) pass(player);
    }
    dismiss();
    later(guard, 1000);
  };
  guard();
})();
