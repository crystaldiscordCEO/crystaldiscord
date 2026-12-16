import fs from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../assets/youtube.js", import.meta.url), "utf8");

function sandbox(hostname) {
  const styles = [];
  const ticks = [];
  const player = { classList: new Set(), querySelector: () => video, querySelectorAll: () => buttons };
  player.classList.contains = player.classList.has;
  const clicks = [];
  const buttons = [{ click: () => clicks.push(1) }];
  const video = { muted: false, duration: 30, currentTime: 2, paused: false, play: () => Promise.resolve() };
  const root = { append: node => styles.push(node) };
  const document = {
    documentElement: root,
    head: null,
    body: null,
    getElementById: id => styles.find(s => s.id === id) || null,
    createElement: () => ({}),
    querySelector: selector => (selector === ".html5-video-player" ? player : null),
    querySelectorAll: () => [],
    addEventListener() {},
  };
  class Response { async json() { return { playerAds: [1], adPlacements: [2], videoDetails: { id: "x" } }; } }
  const window = {};
  const context = {
    window, document, location: { hostname }, JSON: { parse: JSON.parse }, Response,
    MutationObserver: class { observe() {} }, setInterval: f => { ticks.push(f); return 0; }, requestAnimationFrame: f => f(),
    Number, Object, Array, Promise, RegExp,
  };
  window.window = window;
  Object.setPrototypeOf(window, context);
  vm.createContext(window);
  for (const key of Object.keys(context)) window[key] = context[key];
  vm.runInContext(source, window);
  return { window, styles, player, video, clicks, Response, ticks };
}

const yt = sandbox("www.youtube.com");
const big = JSON.stringify({ adPlacements: [{}], playerAds: [{}], adSlots: [], videoDetails: { title: "a".repeat(300) }, playerResponse: { adPlacements: [1] } });
const parsed = yt.window.JSON.parse(big);
assert.equal(parsed.adPlacements, undefined);
assert.equal(parsed.playerAds, undefined);
assert.equal(parsed.adSlots, undefined);
assert.equal(parsed.playerResponse.adPlacements, undefined);
assert.equal(parsed.videoDetails.title.length, 300);
assert.deepEqual(yt.window.JSON.parse('{"a":1}'), { a: 1 });
const list = yt.window.JSON.parse(JSON.stringify([{ playerResponse: { playerAds: [1], x: "y".repeat(250) } }]));
assert.equal(list[0].playerResponse.playerAds, undefined);

vm.runInContext('var ytInitialPlayerResponse = { adPlacements: [1], playerAds: [2], streamingData: { ok: true } };', yt.window);
assert.equal(yt.window.ytInitialPlayerResponse.adPlacements, undefined);
assert.equal(yt.window.ytInitialPlayerResponse.streamingData.ok, true);

const fetched = await new yt.Response().json();
assert.equal(fetched.playerAds, undefined);
assert.equal(fetched.videoDetails.id, "x");

assert.equal(yt.styles.length, 1);
assert.match(yt.styles[0].textContent, /ytd-ad-slot-renderer/);

yt.player.classList.add("ad-showing");
yt.ticks[0]();
assert.equal(yt.video.muted, true);
assert.equal(yt.video.currentTime, 30);
assert.equal(yt.clicks.length, 1);
yt.player.classList.delete("ad-showing");
yt.ticks[0]();
assert.equal(yt.video.muted, false);

const other = sandbox("example.com");
assert.equal(other.styles.length, 0);
assert.equal(other.window.JSON.parse, JSON.parse);
const music = sandbox("music.youtube.com");
assert.equal(music.styles.length, 1);
console.log("youtube script: all checks passed");
