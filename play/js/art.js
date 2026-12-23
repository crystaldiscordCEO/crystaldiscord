"use strict";

window.CRYSTALFY_ART = (() => {
  const upTo = sizes => (url, size) => url.replace(/(\d+)x\1(?=[^/]*$)/, (same, wide) => (+wide > sizes[size] ? `${sizes[size]}x${sizes[size]}` : same));
  const HOSTS = [
    [/^https:\/\/i\d\.sndcdn\.com\//, (url, size) => url.replace(/-t500x500(?=\.\w+$)/, { row: "-large", tile: "-t300x300" }[size])],
    [/^https:\/\/i\.ytimg\.com\/vi\//, (url, size) => (size === "row" ? url.replace(/\/hqdefault\.jpg$/, "/default.jpg") : url)],
    [/^https:\/\/[\w-]+\.dzcdn\.net\//, upTo({ row: 250, tile: 250 })],
    [/^https:\/\/[\w-]+\.mzstatic\.com\//, upTo({ row: 100, tile: 300 })],
    [/^https:\/\/avatars\.yandex\.net\//, upTo({ row: 100, tile: 300 })],
    [/^https:\/\/.+\/content\/\w+\/(480x480|1000x1000)\.jpg$/, upTo({ row: 150, tile: 480 })]
  ];
  return (url, size) => HOSTS.find(([host]) => host.test(url))?.[1](url, size) || url;
})();
