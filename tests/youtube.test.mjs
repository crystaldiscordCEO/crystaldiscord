import fs from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const source = ["youtube.js", "youtube-look.js"].map(name => fs.readFileSync(new URL(`../assets/${name}`, import.meta.url), "utf8")).join("\n");
const HOUR = 3_600_000;

function open(address, answers = {}) {
  const url = new URL(address);
  const styles = [];
  const loads = [];
  const asked = [];
  const player = {
    classList: { contains: () => false },
    querySelector: () => null,
    querySelectorAll: () => [],
    loadVideoById: (...values) => loads.push(values),
  };
  const document = {
    head: { append: node => styles.push(node) },
    documentElement: {},
    getElementById: id => (id === "movie_player" ? player : styles.find(node => node.id === id) ?? null),
    createElement: () => ({}),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  const page = vm.createContext({
    document,
    location: { hostname: url.hostname, pathname: url.pathname, search: url.search, href: url.href },
    performance: { now: () => 0 },
    setTimeout: () => 0,
    URLSearchParams,
    Response,
    MutationObserver: class { observe() {} },
    fetch: async input => {
      asked.push(String(input.url ?? input));
      return new Response(JSON.stringify(answers[new URL(String(input.url ?? input), url).pathname] ?? {}));
    },
  });
  vm.runInContext("var window = globalThis;", page);
  const native = vm.runInContext("JSON.stringify", page);
  vm.runInContext(source, page);
  return { page, styles, loads, asked, native, run: code => vm.runInContext(code, page) };
}

const watch = open("https://www.youtube.com/watch?v=abc&t=1m5s");
const request = `({ context: { client: { clientName: "WEB" } }, videoId: "abc", playbackContext: { contentPlaybackContext: { lactMilliseconds: "12", vis: 0 }, adPlaybackContext: { a: 1 } } })`;
const plain = JSON.parse(watch.run(`JSON.stringify(${request})`));
assert.ok(Number(plain.playbackContext.contentPlaybackContext.lactMilliseconds) >= 2 * HOUR);
assert.equal(plain.playbackContext.contentPlaybackContext.vis, 0);
assert.deepEqual(plain.playbackContext.adPlaybackContext, { a: 1 });
const nested = JSON.parse(watch.run(`JSON.stringify({ context: { client: {} }, playerRequest: ${request} })`));
assert.ok(Number(nested.playerRequest.playbackContext.contentPlaybackContext.lactMilliseconds) >= 2 * HOUR);
assert.equal(watch.run(`const body = ${request}; JSON.stringify(body); body.playbackContext.contentPlaybackContext.lactMilliseconds`), "12");
assert.equal(watch.run(`JSON.stringify({ lactMilliseconds: "12" })`), `{"lactMilliseconds":"12"}`);
assert.equal(watch.run(`JSON.stringify([1, { a: undefined, b: 2 }], null, 1)`), JSON.stringify([1, { b: 2 }], null, 1));
assert.equal(watch.run("JSON.stringify.toString()"), Function.prototype.toString.call(watch.native));

watch.run(`var ytInitialPlayerResponse = { adSlots: [{}], adPlacements: [{}], playerAds: [{}], videoDetails: { videoId: "abc" }, streamingData: { ok: true } };`);
assert.deepEqual(Object.keys(watch.run("ytInitialPlayerResponse")), ["videoDetails", "streamingData"]);
assert.deepEqual(watch.loads, [["abc", 65]]);

const calm = open("https://www.youtube.com/watch?v=abc");
calm.run(`var ytInitialPlayerResponse = { videoDetails: { videoId: "abc" } };`);
assert.deepEqual(calm.loads, []);

await assert.rejects(watch.run(`fetch("/youtubei/v1/player/ad_break?prettyPrint=false", { method: "POST" })`), { name: "TypeError" });
await watch.run(`fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")`);
assert.deepEqual(watch.asked, ["https://www.youtube.com/youtubei/v1/player?prettyPrint=false"]);

const short = isAd => ({ command: { reelWatchEndpoint: isAd ? { adClientParams: { isAd } } : { videoId: "x" } } });
const shorts = open("https://www.youtube.com/shorts/x", { "/youtubei/v1/reel/reel_watch_sequence": { entries: [short(false), short(true), short(false)] } });
const feed = await (await shorts.run(`fetch("https://www.youtube.com/youtubei/v1/reel/reel_watch_sequence")`)).json();
assert.deepEqual(feed.entries, [short(false), short(false)]);

assert.equal(watch.styles.length, 1);
assert.match(watch.styles[0].textContent, /ytd-ad-slot-renderer/);
assert.equal(open("https://music.youtube.com/watch?v=abc").styles.length, 1);

const other = open("https://example.com/watch?v=abc");
assert.equal(other.styles.length, 0);
assert.equal(other.run("JSON.stringify"), other.native);

console.log("youtube script: all checks passed");
