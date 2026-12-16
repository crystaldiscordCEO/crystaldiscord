(() => {
  "use strict";
  const host = location.hostname;
  if (!/(^|\.)(youtube|youtube-nocookie)\.com$/.test(host)) return;
  if (window.__crystalTube) return;
  Object.defineProperty(window, "__crystalTube", { value: true });

  const KEYS = ["adPlacements", "adSlots", "playerAds", "adBreakHeartbeatParams", "adBreakParams"];
  const SHELLS = ["playerResponse", "playerAds"];

  const strip = node => {
    if (!node || typeof node !== "object") return false;
    let changed = false;
    for (const key of KEYS) {
      if (Object.prototype.hasOwnProperty.call(node, key)) {
        delete node[key];
        changed = true;
      }
    }
    return changed;
  };

  const prune = value => {
    if (!value || typeof value !== "object") return value;
    const list = Array.isArray(value) ? value : [value];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      strip(item);
      for (const shell of SHELLS) strip(item[shell]);
      if (item.response) strip(item.response.playerResponse);
    }
    return value;
  };

  const looksLikeAds = text => typeof text === "string" && text.length > 200 && /"(adPlacements|adSlots|playerAds)"/.test(text);

  const parse = JSON.parse;
  const parsed = function (text, reviver) {
    const value = parse.call(this, text, reviver);
    return looksLikeAds(text) ? prune(value) : value;
  };
  Object.defineProperty(parsed, "toString", { value: () => parse.toString() });
  JSON.parse = parsed;

  const json = Response.prototype.json;
  const responseJson = function () {
    return json.call(this).then(prune);
  };
  Object.defineProperty(responseJson, "toString", { value: () => json.toString() });
  Response.prototype.json = responseJson;

  for (const name of ["ytInitialPlayerResponse", "playerResponse"]) {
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

  const skip = () => {
    const player = document.querySelector(".html5-video-player");
    if (!player) return;
    const video = player.querySelector("video");
    const ad = player.classList.contains("ad-showing") || player.classList.contains("ad-interrupting");
    if (ad && video) {
      if (muted === null) muted = video.muted;
      video.muted = true;
      if (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.1) {
        video.currentTime = video.duration;
      }
      for (const button of player.querySelectorAll(".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-ad-skip-button-container button")) {
        button.click();
      }
    } else if (!ad && muted !== null && video) {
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
    document.body && document.body.style.removeProperty("overflow");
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
