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

  const parse = JSON.parse;
  JSON.parse = disguise(function (text, reviver) {
    const value = parse.call(this, text, reviver);
    return typeof text === "string" && text.length > 200 && /"(adPlacements|adSlots|playerAds|isAd)"/.test(text) ? prune(value) : value;
  }, parse);

  const json = Response.prototype.json;
  Response.prototype.json = disguise(function () {
    return json.call(this).then(prune);
  }, json);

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

  let saved = null;

  const skip = () => {
    const player = document.querySelector(".html5-video-player");
    if (!player) return;
    const video = player.querySelector("video");
    if (!video) return;
    const ad = player.classList.contains("ad-showing") || player.classList.contains("ad-interrupting");
    if (ad) {
      if (!saved) saved = { muted: video.muted, rate: video.playbackRate || 1 };
      video.muted = true;
      if (video.playbackRate < 16) video.playbackRate = 16;
      if (video.paused && video.readyState > 2) video.play().catch(() => {});
      for (const button of player.querySelectorAll(".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-container button")) {
        button.click();
      }
    } else if (saved) {
      video.muted = saved.muted;
      video.playbackRate = saved.rate;
      saved = null;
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
    setInterval(check, 500);
  };
  if (document.documentElement) watch();
  else document.addEventListener("readystatechange", watch, { once: true });
})();
