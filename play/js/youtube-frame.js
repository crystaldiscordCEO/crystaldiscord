"use strict";

Crystal.YouTubeFrame = (() => {
  const PAGE = "https://crystaldiscordceo.github.io/crystaldiscord/youtube-frame.html";
  const VIDEO = /^[\w-]{11}$/;
  const CALLS = ["playVideo", "pauseVideo", "stopVideo", "setVolume", "cueVideoById"];

  return class YouTubeFrame {
    constructor(place, { videoId, playerVars, events = {} }) {
      const frame = document.createElement("iframe");
      this.frame = frame;
      this.at = this.of = this.got = 0;
      this.playing = false;
      this.list = null;
      this.home = "";
      this.hear = e => {
        if (e.source !== frame.contentWindow || !e.origin.startsWith("https://") || e.data?.crystalfy !== 1) return;
        const { event, data } = e.data;
        if (event === "loaded" && !this.home) {
          this.home = e.origin;
          this.send("open", [{ videoId, playerVars }]);
        }
        if (e.origin !== this.home) return;
        if (event === "ready") events.onReady?.({ target: this });
        else if (event === "error") events.onError?.({ target: this, data });
        else if (event === "state") {
          this.move(this.getCurrentTime(), data === 1);
          events.onStateChange?.({ target: this, data });
        } else if (event === "info") {
          this.of = Number(data.of) || 0;
          this.list = Array.isArray(data.list) ? data.list.filter(id => VIDEO.test(id)) : null;
          this.move(Number(data.at) || 0, this.playing);
        }
      };
      window.addEventListener("message", this.hear);
      frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
      frame.title = "Видео YouTube";
      frame.src = PAGE;
      const spot = typeof place === "string" ? document.getElementById(place) : place;
      if (spot.id) frame.id = spot.id;
      spot.replaceWith(frame);
    }
    move(at, playing) {
      this.at = at;
      this.playing = playing;
      this.got = performance.now();
    }
    send(call, args = []) {
      if (this.home) this.frame.contentWindow?.postMessage({ crystalfy: 1, call, args }, this.home);
    }
    seekTo(at, now) {
      this.move(at, this.playing);
      this.send("seekTo", [at, now]);
    }
    getCurrentTime() {
      const gone = this.playing ? (performance.now() - this.got) / 1000 : 0;
      return this.of ? Math.min(this.of, this.at + gone) : this.at + gone;
    }
    getDuration() { return this.of; }
    getPlaylist() { return this.list; }
    destroy() {
      window.removeEventListener("message", this.hear);
      this.frame.remove();
    }
    static { CALLS.forEach(name => { this.prototype[name] = function (...args) { this.send(name, args); }; }); }
  };
})();
