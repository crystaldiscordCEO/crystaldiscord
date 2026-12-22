(() => {
  "use strict";
  if (!/(^|\.)(youtube|youtube-nocookie|youtubekids)\.com$/.test(location.hostname)) return;
  const ID = "crystal-tube";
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
    if (document.getElementById(ID)) return;
    const node = document.createElement("style");
    node.id = ID;
    node.textContent = css;
    (document.head || document.documentElement).append(node);
  };

  const watch = () => {
    style();
    new MutationObserver(style).observe(document.documentElement, { childList: true });
    document.addEventListener("DOMContentLoaded", style, { once: true });
  };
  if (document.documentElement) watch();
  else document.addEventListener("readystatechange", watch, { once: true });
})();
