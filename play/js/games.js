"use strict";

Crystal.games = (() => {
  const { events, audio, player, registry } = Crystal;
  const ROUNDS = 10;
  const CHOICES = 4;
  const CLIP = 12;
  const TOP = 1000;
  const FLOOR = 300;
  const SILENCE = "data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==";
  const { norm, lead } = Crystal.artists;

  const snippet = (() => {
    let sound = null;
    let done = null;
    let token = 0;
    const stop = () => {
      token++;
      sound?.pause();
      const end = done;
      done = null;
      end?.();
    };
    const prime = () => {
      if (sound) return;
      sound = new Audio(SILENCE);
      sound.play().catch(() => {});
    };
    const play = async (src, onEnd = null) => {
      stop();
      const mine = token;
      if (!audio.paused) player.pause();
      sound ||= new Audio();
      sound.src = src;
      sound.volume = Math.max(0, Math.min(1, audio.volume));
      sound.onended = stop;
      done = onEnd;
      try { await sound.play(); } catch (e) {
        if (mine !== token) return false;
        done = null;
        throw e;
      }
      return mine === token;
    };
    events.on("play", stop);
    return { play, prime, stop, busy: () => !!sound && !sound.paused };
  })();

  const sample = async t => {
    const from = registry.upgraders.find(u => u.id === "deezer");
    if (!from) return "";
    const found = await from.find({ ...t, id: "", preview: false, needsMatch: true });
    return found?.src || "";
  };

  const shuffled = (list, chance) => list.map(x => [chance(), x]).sort((a, b) => a[0] - b[0]).map(([, x]) => x);
  const plainTitle = t => norm(t.title.replace(/\s*[([].*$/, "").replace(/\s+[-–—]\s+.*$/, "")) || norm(t.title);

  const quiz = (tracks, chance = Math.random, rounds = ROUNDS) => {
    const titles = new Set();
    const pool = shuffled(tracks, chance).filter(t => {
      const title = plainTitle(t);
      return t.src && !titles.has(title) && titles.add(title);
    });
    if (pool.length < CHOICES) return [];
    const by = new Map();
    pool.forEach(t => { const who = norm(lead(t.artist)); by.set(who, [...(by.get(who) || []), t]); });
    const line = [];
    const stacks = shuffled([...by.values()], chance);
    for (let i = 0; line.length < Math.min(rounds, pool.length); i++) stacks.forEach(stack => { if (stack[i] && line.length < rounds) line.push(stack[i]); });
    return line.map(answer => {
      const same = by.get(norm(lead(answer.artist))).filter(t => t !== answer);
      const near = shuffled(same, chance).slice(0, 1);
      const rest = shuffled(pool.filter(t => t !== answer && !near.includes(t)), chance);
      const wrong = [...near, ...rest].slice(0, CHOICES - 1);
      return { answer, choices: shuffled([answer, ...wrong], chance) };
    });
  };
  const points = (sec, row) => Math.round((FLOOR + (TOP - FLOOR) * Math.max(0, 1 - sec / CLIP)) * (1 + Math.min(row, 5) * .1));

  const cup = (tracks, chance = Math.random) => {
    const size = tracks.length >= 16 ? 16 : tracks.length >= 8 ? 8 : tracks.length >= 4 ? 4 : 0;
    if (!size) return null;
    let now = shuffled(tracks.slice(0, size), chance);
    let won = [];
    const out = [];
    let lost = [];
    const done = () => now.length === 1 && !won.length;
    return {
      size,
      done,
      left: () => now.length + won.length,
      pair: () => (done() ? null : now.slice(0, 2)),
      at: () => ({ match: won.length + 1, of: won.length + now.length / 2 }),
      pick(i) {
        if (done()) return;
        const [a, b] = now.splice(0, 2);
        won.push(i ? b : a);
        lost.push(i ? a : b);
        if (now.length) return;
        out.unshift(...lost);
        [now, won, lost] = [won, [], []];
      },
      ranks: () => [...now, ...won, ...out]
    };
  };

  return { ROUNDS, CLIP, snippet, sample, quiz, points, cup };
})();
