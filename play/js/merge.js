"use strict";

Crystal.merge = (() => {
  const HISTORY = 500;
  const stable = v => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
  const same = (a, b) => a === b || stable(a) === stable(b);
  const isMap = v => !!v && typeof v === "object" && !Array.isArray(v);
  const isId = v => typeof v === "string" || typeof v === "number";
  const own = (o, k) => (isMap(o) && Object.hasOwn(o, k) ? o[k] : undefined);

  const one = (b, m, t) => {
    if (m === undefined || t === undefined) return m === undefined ? t : m;
    if (b === undefined) return t;
    return same(m, b) ? t : m;
  };

  const weave = (lead, other, kept) => {
    const after = new Map([[null, []]]);
    let near = null;
    for (const k of other) {
      if (!kept.has(k)) continue;
      if (lead.has(k)) near = k;
      else after.has(near) ? after.get(near).push(k) : after.set(near, [k]);
    }
    const out = [...after.get(null)];
    for (const k of lead.keys()) if (kept.has(k)) out.push(k, ...(after.get(k) || []));
    return out;
  };

  const isItem = x => isMap(x) && isId(x.id);
  const items = (mix, { key = x => x.id, sense = x => x } = {}) => (b, m, t) => {
    const [was, here, there] = [b, m, t].map(list => new Map((list || []).map(x => [key(x), x])));
    const kept = new Map();
    for (const k of new Set([...here.keys(), ...there.keys()])) {
      const [x, y, z] = [was.get(k), here.get(k), there.get(k)];
      if (y !== undefined && z !== undefined) kept.set(k, mix(x, y, z));
      else if (x === undefined || !same(sense(x), sense(y ?? z))) kept.set(k, y ?? z);
    }
    if (b === undefined) return [...kept.values()];
    const calm = same([...here.keys()].filter(k => was.has(k)), [...was.keys()].filter(k => here.has(k)));
    return (calm ? weave(there, here.keys(), kept) : weave(here, there.keys(), kept)).map(k => kept.get(k));
  };

  const maps = mix => (b, m, t) => {
    const out = {};
    for (const k of new Set([...Object.keys(m || {}), ...Object.keys(t || {})])) {
      if (k === "__proto__") continue;
      const [x, y, z] = [own(b, k), own(m, k), own(t, k)];
      if (y !== undefined && z !== undefined) out[k] = same(y, z) && mix === one ? y : mix(x, y, z);
      else if (x === undefined || !same(x, y ?? z)) out[k] = y ?? z;
    }
    return out;
  };

  const things = items(one);
  const tracks = items(one, { sense: () => 0 });
  const picks = items((x, y) => y, { key: x => x });
  const named = maps(one);
  const box = (b, m, t) => {
    const [was, here, there] = [b, m, t].map(x => plain(x?.gone));
    return {
      ...named({ ...b, tracks: undefined }, { ...m, tracks: undefined }, { ...t, tracks: undefined }),
      ...(here && there ? { gone: picks(was, here, there) } : {}),
      tracks: tracks(b?.tracks, m.tracks, t.tracks)
    };
  };
  const lists = items(box, { sense: x => [{ ...x, tracks: 0 }, x.tracks.map(s => s.id)] });
  const marks = items(one, { key: x => `${x.track.id}@${Math.round(x.at)}` });
  const history = (b, m, t) => items((x, y, z) => ((z.at || 0) > (y.at || 0) ? z : y), { sense: x => x.at })(b, m, t).sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, HISTORY);

  const statsBy = add => {
    const sums = maps(add);
    const pair = (b, m, t) => [0, 1].map(i => add(b?.[i], m[i], t[i]));
    const common = (b, m, t) => ({ ...t, ...m, sec: add(b?.sec, m.sec, t.sec), plays: add(b?.plays, m.plays, t.plays) });
    const song = (b, m, t) => ({ ...common(b, m, t), ...(m.at || t.at ? { at: Math.max(m.at || 0, t.at || 0) } : {}) });
    const month = (b, m, t) => ({
      ...common(b, m, t),
      tracks: maps(pair)(b?.tracks, m.tracks, t.tracks),
      artists: sums(b?.artists, m.artists, t.artists),
      hours: Array.from({ length: 24 }, (_, i) => add(b?.hours?.[i], m.hours?.[i], t.hours?.[i]))
    });
    return (b, m, t) => ({
      tracks: maps(song)(b?.tracks, m.tracks, t.tracks),
      artists: sums(b?.artists, m.artists, t.artists),
      days: sums(b?.days, m.days, t.days),
      ...(m.months || t.months ? { months: maps(month)(b?.months, m.months, t.months) } : {})
    });
  };
  const sum = (b, m, t) => Math.max(0, (+t || 0) + (+m || 0) - (+b || 0));
  const most = (b, m, t) => Math.max(+m || 0, +t || 0);
  const least = (b, m, t) => Math.min(+m || Infinity, +t || Infinity);
  const widest = (b, m, t) => (Math.abs(+t || 0) > Math.abs(+m || 0) ? +t || 0 : +m || 0);
  const drift = (b, m, t) => Math.max(-20, (+t || 0) + (+m || 0) - (+b || 0));
  const tasteBy = add => (b, m, t) => (m && t ? { ...t, ...m, done: !!(m.done || t.done), updated: Math.max(m.updated || 0, t.updated || 0), genres: maps(add)(b?.genres, m.genres, t.genres), artists: maps(add)(b?.artists, m.artists, t.artists) } : one(b, m, t));
  const badges = (b, m, t) => ({ earned: maps(least)(null, m.earned, t.earned), marks: maps(most)(null, m.marks, t.marks) });

  const some = good => v => (!Array.isArray(v) ? undefined : v.every(good) ? v : v.filter(good));
  const songs = some(isItem);
  const plain = some(isId);
  const isBox = x => isItem(x) && Array.isArray(x.tracks);
  const boxes = v => (Array.isArray(v) && v.every(x => isBox(x) && x.tracks.every(isItem)) ? v : some(isBox)(v)?.map(x => ({ ...x, tracks: x.tracks.filter(isItem) })));
  const dict = v => (isMap(v) ? v : undefined);
  const numbers = v => (!isMap(v) || [v.tracks, v.artists, v.days].every(isMap) ? dict(v) : { ...v, tracks: dict(v.tracks) || {}, artists: dict(v.artists) || {}, days: dict(v.days) || {} });
  const profile = v => (v === null || isMap(v) && isMap(v.genres) && isMap(v.artists) ? v : undefined);
  const any = v => v;
  const RULES = {
    saved: [songs, tracks],
    likedIds: [plain, picks],
    playlists: [boxes, lists],
    "plugin.playlist-import.playlists": [boxes, lists],
    smartLists: [songs, things],
    customThemes: [songs, things],
    hiddenSources: [plain, picks],
    lyricsOffsets: [dict, named],
    ownLyrics: [dict, named],
    "plugins.enabled": [dict, named],
    "plugin.history.list": [songs, history],
    "plugin.stats.data": [numbers, statsBy(sum), statsBy(most)],
    "plugin.taste.profile": [profile, tasteBy(drift), tasteBy(widest)],
    "plugin.trash.data": [dict, maps(named)],
    "plugin.bookmarks.marks": [some(x => isId(x?.track?.id)), marks],
    "plugin.wave.banned": [plain, picks],
    "plugin.edges.songs": [dict, named],
    badges: [dict, badges]
  };
  ["theme", "calmTheme", "dynAccent", "viz", "recapLook", "plugin.wave.mood", "plugin.wave.sources", "plugin.wave.tongue", "plugin.skip-words.words", "plugin.equalizer.gains", "plugin.equalizer.preset", "plugin.discord.enabled", "plugin.discord.showLyrics", "plugin.discord.showJoin", "plugin.discord.showLink", "plugin.discord.joinText", "plugin.discord.joinUrl"].forEach(key => { RULES[key] = [any, one]; });

  const merge = (base, mine, theirs, { copy = false } = {}) => {
    const out = {};
    for (const [key, [read, mix, mixCopy]] of Object.entries(RULES)) {
      const [b, m, t] = [base, mine, theirs].map(o => { const v = own(o, key); return v === undefined ? v : read(v); });
      const settled = m === undefined ? [t] : t === undefined || (b !== undefined && same(t, b)) || same(m, t) ? [m] : b !== undefined && same(m, b) ? [t] : null;
      const value = settled ? settled[0] : (copy && mixCopy || mix)(b, m, t);
      if (value !== undefined) out[key] = value;
    }
    return out;
  };

  return { merge, same, keys: Object.keys(RULES) };
})();
