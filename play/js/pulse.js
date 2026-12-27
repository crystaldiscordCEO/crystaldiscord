"use strict";

Crystal.pulse = (() => {
  const { audio: media, graph, events, state } = Crystal;
  const COUNT = 12;
  const EDGES = [40, 90, 150, 250, 400, 650, 1000, 1600, 2500, 4000, 6300, 9500, 15000];
  const tauri = window.__TAURI__?.core;
  const bands = new Float32Array(COUNT);
  const tops = new Float32Array(COUNT).fill(40);
  const usual = new Float32Array(COUNT);
  let burst = 0;
  let peak = 0;
  const sound = { bands, bass: 0, high: 0, level: 0, drive: 0, real: false };
  let spectrum = null;
  let native = null;
  let nativeAt = 0;
  let unread = false;
  let listening = false;
  let refused = 0;
  let last = 0;
  let calm = 0;
  let voiced = 0;
  let woken = 0;
  const SILENCE = 1500;
  const WAKE = 8000;
  const TRIES = 3;

  const listen = async on => {
    if (!tauri?.Channel || refused >= TRIES || on === listening) return;
    listening = on;
    if (!on) { tauri.invoke("level_stop").catch(() => {}); return; }
    voiced = performance.now();
    const channel = new tauri.Channel();
    channel.onmessage = list => {
      native = unread ? list.map((v, i) => Math.max(v, native[i])) : list;
      nativeAt = performance.now();
      if (list.some(v => v > 0)) voiced = nativeAt;
      unread = true;
    };
    try { await tauri.invoke("level_start", { out: channel }); } catch (e) {
      console.warn("level", e);
      refused++;
      listening = false;
    }
  };
  const sync = () => listen(!!media.engine && !media.paused && !Crystal.pace.away() && !state.eco);
  ["play", "pause", "trackchange", "seen"].forEach(name => events.on(name, sync));

  const wake = now => {
    if (now - woken < WAKE) return;
    woken = now;
    listen(false).then(sync);
  };

  const fromGraph = () => {
    const { analyser, ctx } = graph;
    if (media.engine || !analyser) return false;
    if (spectrum?.length !== analyser.frequencyBinCount) spectrum = new Float32Array(analyser.frequencyBinCount);
    analyser.getFloatFrequencyData(spectrum);
    const width = ctx.sampleRate / analyser.fftSize;
    const quietest = analyser.minDecibels + 20 * Math.log10(Math.max(media.volume, 1e-4));
    const range = analyser.maxDecibels - analyser.minDecibels;
    let any = 0;
    for (let i = 0; i < COUNT; i++) {
      const from = Math.max(1, Math.round(EDGES[i] / width));
      const to = Math.max(from + 1, Math.round(EDGES[i + 1] / width));
      let loudest = -Infinity;
      for (let k = from; k < to; k++) loudest = Math.max(loudest, spectrum[k]);
      const peak = Math.max(0, Math.min(255, (loudest - quietest) / range * 255));
      any += peak;
      tops[i] = Math.max(peak, tops[i] * .998, 40);
      bands[i] = (peak / tops[i]) ** 1.6;
    }
    return any > 0;
  };

  const fromNative = now => {
    if (!native || now - nativeAt > 400) return false;
    if (now - voiced > SILENCE) { wake(now); return false; }
    unread = false;
    for (let i = 0; i < COUNT; i++) bands[i] = native[i] ? Math.max(0, 1 + Math.log10(native[i] / 255) * .42) ** 1.6 : 0;
    return true;
  };

  const made = time => {
    const beat = time * 2 % 1;
    const half = time * 4 % 1;
    for (let i = 0; i < COUNT; i++) bands[i] = i < 4 ? Math.exp(-beat * 4) * .8 : .16 + Math.exp(-half * 6) * .3 * (.6 + .4 * Math.sin(time * 1.7 + i));
  };

  const read = now => {
    if (now === last) return sound;
    const passed = Math.min(100, now - last);
    last = now;
    if (media.paused) {
      bands.fill(0);
      sound.real = false;
    } else {
      sound.real = fromGraph() || fromNative(now);
      if (!sound.real) made(media.currentTime);
    }
    const low = (bands[0] + bands[1] + bands[2]) / 3;
    const high = (bands[6] + bands[7] + bands[8] + bands[9]) / 4;
    calm += (low - calm) * Math.min(1, passed / 900);
    const hit = Math.max(0, Math.min(1, low * .35 + Math.max(0, low - calm) * 1.8));
    sound.bass += (hit - sound.bass) * Math.min(1, passed / (hit > sound.bass ? 22 : 130));
    sound.high += (high - sound.high) * Math.min(1, passed / (high > sound.high ? 28 : 110));
    let jump = 0;
    for (let i = 0; i < COUNT; i++) {
      jump += Math.max(0, bands[i] - usual[i]) / COUNT;
      usual[i] += (bands[i] - usual[i]) * Math.min(1, passed / 260);
    }
    burst += (jump - burst) * Math.min(1, passed / 1800);
    peak = Math.max(jump, peak * Math.exp(-passed / 1500));
    const pace = media.paused ? 0 : sound.real ? Math.min(1, Math.max(0, (burst - .025) * 14 + (peak - .04) * 4)) : .4;
    sound.drive += (pace - sound.drive) * Math.min(1, passed / 700);
    sound.level = Math.min(1, sound.bass * .75 + sound.high * .35);
    return sound;
  };

  return { read };
})();
