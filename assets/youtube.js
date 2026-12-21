(() => {
  "use strict";
  const host = location.hostname;
  if (!/(^|\.)(youtube|youtube-nocookie|youtubekids)\.com$/.test(host)) return;
  if (window.__crystalTube) return;
  Object.defineProperty(window, "__crystalTube", { value: true });

  const KEYS = ["adPlacements", "adSlots", "playerAds", "adBreakHeartbeatParams"];
  const SHELLS = ["playerResponse", "playerAds"];
  const ENDPOINT = /\/youtubei\/v1\/(player|get_watch|next|reel\/reel_watch_sequence)(\?|$)|\/(watch|playlist)\?|\/get_video_info\?/;
  const REEL = /reel_watch_sequence/;
  const MARKED = /"(adPlacements|adSlots|playerAds|adBreakHeartbeatParams)"\s*:/g;

  const disguise = (fake, real) => {
    try { Object.defineProperty(fake, "toString", { value: () => Function.prototype.toString.call(real) }); } catch {}
    try { Object.defineProperty(fake, "name", { value: real.name }); } catch {}
    return fake;
  };

  const strip = node => {
    if (!node || typeof node !== "object") return;
    for (const key of KEYS) {
      if (Object.prototype.hasOwnProperty.call(node, key)) delete node[key];
    }
  };

  const isAd = entry => {
    try { return !!entry.command.reelWatchEndpoint.adClientParams.isAd; } catch { return false; }
  };

  const prune = value => {
    if (!value || typeof value !== "object") return value;
    const list = Array.isArray(value) ? value : [value];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      strip(item);
      for (const shell of SHELLS) strip(item[shell]);
      if (item.response) strip(item.response.playerResponse);
      if (Array.isArray(item.entries)) item.entries = item.entries.filter(entry => !isAd(entry));
      if (item.reelWatchSequenceResponse && Array.isArray(item.reelWatchSequenceResponse.entries)) {
        item.reelWatchSequenceResponse.entries = item.reelWatchSequenceResponse.entries.filter(entry => !isAd(entry));
      }
    }
    return value;
  };

  const clean = (text, url) => {
    if (typeof text !== "string" || !text) return text;
    let out = text.replace(MARKED, '"no_ads":');
    if (REEL.test(url) && out.includes('"isAd"')) {
      try { out = JSON.stringify(prune(JSON.parse(out))); } catch {}
    }
    return out;
  };

  const guard = node => {
    if (node.nodeName !== "SCRIPT" || node.src) return;
    const text = node.textContent || "";
    if (text.includes('window,"fetch"') || text.includes("window, \"fetch\"")) {
      node.setAttribute("type", "text/plain");
      node.remove();
    }
  };
  new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeName === "SCRIPT") guard(node);
        else if (node.nodeType === 1 && node.firstElementChild) for (const inner of node.querySelectorAll("script:not([src])")) guard(inner);
      }
    }
  }).observe(document, { childList: true, subtree: true });

  const timeout = window.setTimeout;
  window.setTimeout = disguise(function (callback, delay, ...rest) {
    if (delay === 17000 && typeof callback === "function" && String(callback).includes("[native code]")) delay = 17;
    return timeout.call(window, callback, delay, ...rest);
  }, timeout);

  const embedded = () => location.pathname.startsWith("/embed/");
  const premium = () => {
    try {
      if (window.ytInitialData.topbar.desktopTopbarRenderer.logo.topbarLogoRenderer.iconImage.iconType === "YOUTUBE_PREMIUM_LOGO") return true;
    } catch {}
    const masthead = document.getElementById("masthead");
    return !!masthead && masthead.getAttribute("logo-type") === "YOUTUBE_PREMIUM_LOGO";
  };
  const plans = () => embedded() ? ["channel", "eafg"] : ["channel", "oaeb", "eafg"];
  let queue = plans();
  let plan = null;

  const edit = body => {
    if (!plan || !body || typeof body !== "object" || Array.isArray(body)) return;
    const context = body.context;
    const client = context && context.client;
    if (!client) return;
    const player = !!body.attestationRequest;
    const embed = !!body.serializedThirdPartyEmbedConfig;
    const thirdParty = !!(context.thirdParty && context.thirdParty.embeddedPlayerContext);
    if (!player && !embed && !thirdParty) return;
    if (plan === "channel" && ((player && client.clientName === "WEB") || (embed && client.clientName === "WEB_EMBEDDED_PLAYER"))) client.clientScreen = "CHANNEL";
    if (plan === "oaeb" && player) body.params = "oAEBogYBLg";
    if (plan === "eafg" && (player || embed)) body.params = "eAFgAQ";
    if (player || thirdParty) {
      const playback = body.playbackContext && body.playbackContext.contentPlaybackContext;
      if (playback) {
        const referer = String(playback.referer || location.href);
        if (!referer.endsWith("#reloadxhr")) playback.referer = referer.replace(/#.*$/, "") + "#reloadxhr";
      }
    }
  };

  const stringify = JSON.stringify;
  JSON.stringify = disguise(function (value, replacer, space) {
    if (plan) {
      try { edit(value); } catch {}
    }
    return stringify.call(this, value, replacer, space);
  }, stringify);

  const checked = new WeakMap();
  const harmless = function () {};
  const then = Promise.prototype.then;
  Promise.prototype.then = disguise(function (done, failed) {
    if (typeof done === "function") {
      let bad = checked.get(done);
      if (bad === undefined) {
        try { bad = Function.prototype.toString.call(done).includes("onAbnormalityDetected"); } catch { bad = false; }
        checked.set(done, bad);
      }
      if (bad) done = harmless;
    }
    return then.call(this, done, failed);
  }, then);

  const address = input => {
    try {
      if (typeof input === "string") return input;
      if (input instanceof Request) return input.url;
      if (input && input.href) return String(input.href);
      return String(input);
    } catch {
      return "";
    }
  };

  const rewrite = async (response, url) => {
    try {
      if (!response || !response.ok || response.type === "opaque") return response;
      const text = await response.clone().text();
      const out = clean(text, url);
      if (out === text) return response;
      const copy = new Response(out, { status: response.status, statusText: response.statusText, headers: response.headers });
      Object.defineProperties(copy, {
        url: { value: response.url },
        redirected: { value: response.redirected },
        type: { value: response.type },
      });
      return copy;
    } catch {
      return response;
    }
  };

  const fetch = window.fetch;
  window.fetch = disguise(function (input, init) {
    const pending = fetch.apply(this, arguments);
    const url = address(input);
    if (!ENDPOINT.test(url)) return pending;
    return pending.then(response => rewrite(response, url));
  }, fetch);

  const urls = new WeakMap();
  const cache = new WeakMap();
  const proto = XMLHttpRequest.prototype;
  const open = proto.open;
  proto.open = disguise(function (method, url) {
    try { urls.set(this, String(url)); } catch {}
    return open.apply(this, arguments);
  }, open);

  for (const name of ["responseText", "response"]) {
    const native = Object.getOwnPropertyDescriptor(proto, name);
    if (!native || !native.get) continue;
    Object.defineProperty(proto, name, {
      configurable: true,
      enumerable: native.enumerable,
      get: disguise(function () {
        const value = native.get.call(this);
        const url = urls.get(this);
        if (!url || this.readyState !== 4 || !ENDPOINT.test(url)) return value;
        if (value && typeof value === "object" && name === "response") return prune(value);
        if (typeof value !== "string") return value;
        const held = cache.get(this);
        if (held && held.source === value) return held.out;
        const out = clean(value, url);
        cache.set(this, { source: value, out });
        return out;
      }, native.get),
    });
  }

  for (const name of ["ytInitialPlayerResponse", "playerResponse", "ytInitialReelWatchSequenceResponse"]) {
    let held;
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        get: () => held,
        set: value => { held = prune(value); },
      });
    } catch {}
  }

  const css = [
    "#masthead-ad", "#player-ads", "#panels > ytd-ads-engagement-panel-content-renderer",
    "ytd-ad-slot-renderer", "ytd-in-feed-ad-layout-renderer", "ytd-banner-promo-renderer",
    "ytd-statement-banner-renderer", "ytd-promoted-sparkles-web-renderer", "ytd-promoted-video-renderer",
    "ytd-display-ad-renderer", "ytd-compact-promoted-video-renderer", "ytd-action-companion-ad-renderer",
    "ytd-player-legacy-desktop-watch-ads-renderer", "ytd-merch-shelf-renderer", "ytd-search-pyv-renderer",
    "ytd-rich-item-renderer:has(ytd-ad-slot-renderer)", "ytd-rich-section-renderer:has(ytd-statement-banner-renderer)",
    "ytd-reel-video-renderer:has(ytd-ad-slot-renderer)", "ytd-engagement-panel-section-list-renderer[target-id='engagement-panel-ads']",
    ".ytp-ad-overlay-container", ".ytp-ad-image-overlay", ".ytp-ad-text-overlay", ".ytp-featured-product", ".ytp-suggested-action",
    "ytm-promoted-sparkles-web-renderer", "ytm-companion-ad-renderer", "ad-slot-renderer", "ytm-ad-slot-renderer",
    "tp-yt-paper-dialog:has(ytd-enforcement-message-view-model)", "ytd-enforcement-message-view-model",
  ].join(",\n") + " { display: none !important; }";

  const style = () => {
    if (document.getElementById("crystal-tube")) return;
    const node = document.createElement("style");
    node.id = "crystal-tube";
    node.textContent = css;
    (document.head || document.documentElement).append(node);
  };

  let muted = null;
  let stuckSince = 0;
  let tries = new Map();

  const read = () => {
    const player = document.getElementById("movie_player");
    if (!player) return {};
    const call = name => { try { return typeof player[name] === "function" ? player[name]() : undefined; } catch { return undefined; } };
    return { player, response: call("getPlayerResponse"), stats: call("getStatsForNerds"), progress: call("getProgressState"), state: call("getPlayerStateObject") };
  };

  const black = (state, stats) => !!state && state.isBuffering && !!stats && stats.buffer_health_seconds === "0.00 s" && stats.resolution === "0x0";

  const reload = (player, response) => {
    const details = response && response.videoDetails;
    const id = details && details.videoId;
    if (!id || typeof player.loadVideoById !== "function") return;
    const count = (tries.get(id) || 0) + 1;
    if (count > 3) return;
    tries.set(id, count);
    const query = new URLSearchParams(location.search);
    const start = (response.playerConfig && response.playerConfig.playbackStartConfig && response.playerConfig.playbackStartConfig.startSeconds) || parseInt(query.get("t") || "0", 10) || 0;
    stuckSince = 0;
    player.loadVideoById(id, start);
  };

  const advance = (player, response) => {
    const edited = (() => {
      try { return response.playbackTracking.videostatsPlaybackUrl.baseUrl.includes("reloadxhr"); } catch { return false; }
    })();
    if (edited && plan) queue = queue.slice(1);
    plan = queue[0] || null;
    if (plan) reload(player, response);
  };

  const rescue = () => {
    const watching = location.pathname === "/watch" || embedded();
    if (!watching) {
      queue = plans();
      stuckSince = 0;
      return;
    }
    if (premium()) return;
    const { player, response, stats, progress, state } = read();
    if (!player) return;
    if (stats && typeof stats.debug_info === "string" && stats.debug_info.startsWith("SSAP, AD")) {
      if (progress && progress.duration > 0 && typeof player.seekTo === "function") player.seekTo(progress.duration);
      return;
    }
    const status = response && response.playabilityStatus;
    if (status && status.status === "UNPLAYABLE") {
      const screen = status.errorScreen;
      const runs = screen && stringify.call(JSON, (screen.playerErrorMessageRenderer && screen.playerErrorMessageRenderer.subreason) || screen.playerInterstitialRenderer || "");
      if (runs && runs.includes("answer/3037019") && !(screen.playerErrorMessageRenderer && screen.playerErrorMessageRenderer.playerCaptchaViewModel)) {
        advance(player, response);
        return;
      }
    }
    if (black(state, stats)) {
      if (!stuckSince) stuckSince = Date.now();
      if (Date.now() - stuckSince > 3000) advance(player, response);
    } else {
      stuckSince = 0;
    }
  };

  const skip = () => {
    const player = document.querySelector(".html5-video-player");
    if (!player) return;
    const video = player.querySelector("video");
    if (!video) return;
    const ad = player.classList.contains("ad-showing") || player.classList.contains("ad-interrupting");
    if (ad) {
      if (muted === null) muted = video.muted;
      video.muted = true;
      for (const button of player.querySelectorAll(".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-container button")) {
        button.click();
      }
    } else if (muted !== null) {
      video.muted = muted;
      muted = null;
    }
  };

  const unblock = () => {
    const wall = document.querySelector("ytd-enforcement-message-view-model");
    if (!wall) return;
    const dialog = wall.closest("tp-yt-paper-dialog");
    (dialog || wall).remove();
    for (const backdrop of document.querySelectorAll("tp-yt-iron-overlay-backdrop")) backdrop.remove();
    if (document.body) document.body.style.removeProperty("overflow");
    const video = document.querySelector(".html5-video-player video");
    if (video && video.paused) video.play().catch(() => {});
  };

  let queued = false;
  const check = () => {
    queued = false;
    style();
    skip();
    unblock();
  };
  const soon = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(check);
    }
  };

  const watch = () => {
    style();
    new MutationObserver(soon).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    setInterval(() => {
      check();
      try { rescue(); } catch {}
    }, 700);
  };
  if (document.documentElement) watch();
  else document.addEventListener("readystatechange", watch, { once: true });
})();
