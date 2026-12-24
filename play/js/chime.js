"use strict";

Crystal.chime = (() => {
  const { store, events, plus } = Crystal;
  const GAP = 1200;
  const LAST = 1.6;
  const SOFT = 0.4;
  const PATIENCE = 400;
  const OWN = "own";
  const OWN_RATE = 22050;
  const OWN_LAST = 3;
  const RANK = { enter: 0, message: 1, friend: 2, call: 3 };
  const TUNES = {
    message: [[0, 0], [5, 0.1]],
    call: [[0, 0], [4, 0.14], [7, 0.28], [12, 0.42]],
    friend: [[0, 0], [7, 0.12], [12, 0.24]],
    enter: [[7, 0], [0, 0.12]]
  };

  const stack = (parts, more = {}) => (hz, at) => parts.map(([times, loud, long]) => ({ at, hz: hz * times, loud, long, ...more }));
  const VOICES = {
    crystal: { name: "Кристалл", base: 1046, tone: stack([[1, 0.6, 0.55], [2.01, 0.2, 0.36], [3.93, 0.1, 0.2], [6.2, 0.05, 0.1]]) },
    drop: { name: "Капля", trim: 1.2, base: 640, tone: (hz, at) => [{ at, hz: hz * 0.6, to: hz * 1.8, loud: 0.9, long: 0.17 }] },
    kalimba: { name: "Калимба", plus: true, base: 523, tone: stack([[1, 0.7, 0.6], [2.98, 0.16, 0.12], [5.6, 0.1, 0.05]]) },
    glass: { name: "Бокал", plus: true, trim: 0.9, base: 1568, tone: stack([[1, 0.42, 0.95], [1.006, 0.3, 0.95], [2.32, 0.12, 0.6], [4.25, 0.05, 0.3]], { rise: 0.012 }) },
    harp: {
      name: "Арфа", plus: true, trim: 1.7, base: 440, tone: stack([[1, 0.6, 0.6], [2, 0.2, 0.3], [3, 0.08, 0.18]], { wave: "triangle" }),
      tunes: { message: [[0, 0], [4, 0.05], [7, 0.1], [12, 0.15]], call: [[0, 0], [4, 0.07], [7, 0.14], [12, 0.21], [16, 0.28], [19, 0.35], [24, 0.42]], friend: [[0, 0], [7, 0.06], [12, 0.12], [16, 0.18], [19, 0.24]], enter: [[12, 0], [7, 0.06], [4, 0.12], [0, 0.18]] }
    },
    bits: {
      name: "8 бит", plus: true, trim: 1.25, base: 659, tone: stack([[1, 0.5, 0.09]], { wave: "square", cut: 5200 }),
      tunes: { message: [[0, 0], [12, 0.075]], call: [[0, 0], [4, 0.08], [7, 0.16], [12, 0.24], [7, 0.32], [12, 0.4], [16, 0.48]], friend: [[0, 0], [5, 0.075], [12, 0.15]], enter: [[12, 0], [0, 0.075]] }
    },
    neon: { name: "Ретровейв", plus: true, trim: 1.9, base: 392, tone: stack([[1, 0.34, 0.42], [1.008, 0.34, 0.42], [0.5, 0.2, 0.42]], { wave: "sawtooth", cut: 1900, rise: 0.012 }) },
    bass: {
      name: "Бас", plus: true, trim: 2, base: 98, tone: (hz, at) => [{ at, hz: hz * 2.2, to: hz, loud: 0.8, long: 0.42 }, { at, hz: hz * 8, to: hz * 3, loud: 0.14, long: 0.05, wave: "triangle" }],
      tunes: { message: [[0, 0], [7, 0.16]], call: [[0, 0], [0, 0.17], [7, 0.34], [12, 0.51]], friend: [[0, 0], [12, 0.16]], enter: [[7, 0]] }
    },
    bubble: {
      name: "Пузырьки", plus: true, trim: 1.3, base: 520, tone: (hz, at) => [{ at, hz: hz * 0.7, to: hz * 2.1, loud: 0.8, long: 0.075 }],
      tunes: { message: [[0, 0], [7, 0.07], [3, 0.13]], call: [[0, 0], [7, 0.07], [3, 0.14], [10, 0.21], [5, 0.34], [12, 0.41], [8, 0.48]], friend: [[0, 0], [5, 0.07], [12, 0.14], [17, 0.21]], enter: [[7, 0], [0, 0.08]] }
    },
    spark: {
      name: "Искра", plus: true, trim: 1.9, base: 1760, tone: (hz, at) => [{ at, hz: hz * 2.6, to: hz, loud: 0.5, long: 0.13, wave: "triangle" }, { at, hz: 7200, to: 3000, loud: 0.34, long: 0.1, wave: "noise" }],
      tunes: { message: [[0, 0], [7, 0.09]], call: [[0, 0], [3, 0.09], [7, 0.18], [12, 0.27], [15, 0.36]], friend: [[0, 0], [12, 0.1]], enter: [[12, 0]] }
    },
    vinyl: {
      name: "Скретч", plus: true, trim: 3.6, base: 900, tone: (hz, at) => [{ at, hz, to: hz * 2.8, loud: 0.8, long: 0.13, wave: "noise", rise: 0.02 }],
      tunes: { message: [[0, 0], [9, 0.12]], call: [[0, 0], [9, 0.12], [0, 0.24], [12, 0.34], [4, 0.46], [14, 0.56]], friend: [[0, 0], [5, 0.12], [12, 0.22]], enter: [[12, 0]] }
    },
    heart: {
      name: "Сердце", plus: true, trim: 2.4, base: 84, tone: (hz, at) => [{ at, hz: hz * 2, to: hz, loud: 0.62, long: 0.2, rise: 0.006 }, { at, hz: hz * 4.6, to: hz * 3, loud: 0.3, long: 0.09, rise: 0.006 }],
      tunes: { message: [[0, 0], [-4, 0.17]], call: [[0, 0], [-4, 0.17], [0, 0.6], [-4, 0.77]], friend: [[0, 0], [-4, 0.17], [5, 0.42]], enter: [[0, 0]] }
    }
  };
  const voices = Object.entries(VOICES).map(([id, v]) => ({ id, name: v.name, plus: !!v.plus }));
  const known = id => typeof id === "string" && Object.hasOwn(VOICES, id);
  const open = id => (id === OWN ? plus.active() && !!store.get("chimeOwn", null) : known(id) && (!VOICES[id].plus || plus.active()));

  const fit = notes => {
    const steps = Array.from({ length: Math.ceil(LAST * 200) }, (_, i) => i / 200);
    const over = t => notes.reduce((sum, n) => sum + (t >= n.at && t < n.at + n.long ? n.loud * (1 - (t - n.at) / n.long) : 0), 0);
    const top = Math.max(...steps.map(over), ...notes.map(n => over(n.at)));
    return notes.map(n => ({ ...n, loud: n.loud / Math.max(1, top * 1.02) }));
  };
  const score = (id, kind) => {
    const voice = VOICES[known(id) ? id : "crystal"];
    const tune = (voice.tunes || TUNES)[kind] || TUNES.message;
    return fit(tune.flatMap(([step, at]) => voice.tone(voice.base * 2 ** (step / 12), at)));
  };

  const inside = (x, low, high) => Math.min(high, Math.max(low, x));
  const gain = (level, music) => inside(level, 0, 2) * inside(2.4 * music, 0.07, 0.42);

  const settings = () => {
    const kept = { on: true, level: 1, voice: "crystal", theirs: true, ...store.get("chime", {}) };
    return { ...kept, voice: open(kept.voice) ? kept.voice : "crystal" };
  };
  const set = (change, quiet = false) => {
    store.set("chime", { ...store.get("chime", {}), ...change });
    if (!quiet) events.emit("chime", settings());
  };
  const pick = theirs => (settings().theirs && known(theirs) ? theirs : settings().voice);

  let ctx = null;
  let hiss = null;
  let rest = 0;
  let last = 0;
  let rank = 0;
  let own = null;

  const awake = async () => {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "interactive" });
    if (ctx.state === "running") return true;
    await Promise.race([ctx.resume(), new Promise(done => setTimeout(done, PATIENCE))]);
    return ctx.state === "running";
  };
  const noise = () => {
    if (hiss) return hiss;
    hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = hiss.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return hiss;
  };

  const strike = (note, start, out) => {
    const at = start + note.at;
    const end = at + note.long;
    const glide = param => {
      param.setValueAtTime(note.hz, at);
      if (note.to) param.exponentialRampToValueAtTime(note.to, end);
    };
    const body = ctx.createGain();
    body.gain.setValueAtTime(0.0001, at);
    body.gain.linearRampToValueAtTime(note.loud, at + (note.rise || 0.004));
    body.gain.exponentialRampToValueAtTime(0.0001, end);
    let source;
    let from;
    if (note.wave === "noise") {
      source = ctx.createBufferSource();
      source.buffer = noise();
      from = ctx.createBiquadFilter();
      from.type = "bandpass";
      from.Q.value = 2.4;
      glide(from.frequency);
      source.connect(from);
    } else {
      from = source = ctx.createOscillator();
      source.type = note.wave || "sine";
      glide(source.frequency);
      if (note.cut) {
        from = ctx.createBiquadFilter();
        from.type = "lowpass";
        from.frequency.value = note.cut;
        source.connect(from);
      }
    }
    from.connect(body);
    body.connect(out);
    source.start(at);
    source.stop(end + 0.02);
  };

  const ownSound = () => {
    const kept = store.get("chimeOwn", null);
    if (!kept) return null;
    if (own?.data === kept.data) return own.sound;
    const bytes = Uint8Array.from(atob(kept.data), c => c.charCodeAt(0));
    const samples = new Int16Array(bytes.buffer);
    const sound = ctx.createBuffer(1, samples.length, OWN_RATE);
    const out = sound.getChannelData(0);
    for (let i = 0; i < samples.length; i++) out[i] = samples[i] / 32768;
    own = { data: kept.data, sound };
    return sound;
  };

  const perform = async (id, kind, part = 1) => {
    if (!await awake()) return;
    const out = ctx.createGain();
    out.gain.value = Math.min(0.95, gain(settings().level, Crystal.audio.volume) * part * (VOICES[id]?.trim || 1));
    out.connect(ctx.destination);
    const start = ctx.currentTime + 0.02;
    const sound = id === OWN && ownSound();
    if (sound) {
      const source = ctx.createBufferSource();
      source.buffer = sound;
      source.connect(out);
      source.start(start);
    } else score(id, kind).forEach(note => strike(note, start, out));
    clearTimeout(rest);
    rest = setTimeout(() => ctx.suspend(), ((sound ? OWN_LAST : LAST) + 0.4) * 1000);
  };
  const play = (id, kind = "message", part = 1) => { perform(id, kind, part).catch(e => console.warn("chime", e.message)); };

  const ring = (kind, { voice = "", soft = false } = {}) => {
    const now = Date.now();
    if (!settings().on || now - last < GAP && RANK[kind] <= rank) return false;
    last = now;
    rank = RANK[kind];
    play(pick(voice), kind, soft ? SOFT : 1);
    return true;
  };

  const take = async file => {
    if (!await awake()) throw new Error("no sound");
    const ready = await ctx.decodeAudioData(await file.arrayBuffer());
    const long = Math.min(OWN_LAST, ready.duration);
    const room = new OfflineAudioContext(1, Math.ceil(long * OWN_RATE), OWN_RATE);
    const source = room.createBufferSource();
    const fade = room.createGain();
    source.buffer = ready;
    fade.gain.setValueAtTime(1, Math.max(0, long - 0.25));
    fade.gain.linearRampToValueAtTime(0, long);
    source.connect(fade).connect(room.destination);
    source.start();
    const samples = (await room.startRendering()).getChannelData(0);
    const top = samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
    if (top < 0.001) throw new Error("silence");
    const bytes = new Uint8Array(Int16Array.from(samples, x => x / top * 0.9 * 32767).buffer);
    let text = "";
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    if (!store.set("chimeOwn", { name: file.name.replace(/\.[^.]+$/, "").slice(0, 40), data: btoa(text) })) throw new Error("full");
    set({ voice: OWN });
  };
  const drop = () => {
    store.set("chimeOwn", null);
    set({ voice: "crystal" });
  };

  return { voices, score, gain, settings, set, pick, ring, play, take, drop, open, known, ownName: () => store.get("chimeOwn", null)?.name || "" };
})();
