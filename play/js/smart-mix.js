"use strict";

Crystal.mixing = (() => {
  const { norm, lead } = Crystal.artists;
  const GAP = 3;
  const REACH = 12;
  const ROW = 8;
  const LOW = 4;
  const SHORTEST = 60;
  const LONGEST = 600;
  const UPLOADS = ["soundcloud", "youtube", "audius"];
  const TAIL = /\s+[-–—]\s+(\d{4}\s+)?(remaster(ed)?|single version|radio edit|album version|from\b).*$/i;
  const GUESTS = /\s+(feat|ft|prod)\.?\s.*$/i;
  const ALTERED = /slowed|sped|speed ?up|nightcore|найткор|reverb|\b8d\b|bass ?boost|karaoke|караоке|instrumental|инструментал|\bcover\b|кавер|type ?beat|тайп ?бит|mash ?up|мэшап|tik ?tok|re-?record|tribute|432 ?hz/i;

  const split = t => {
    const clean = t.title.replace(TAIL, "").replace(/\s*[([][^)\]]*[)\]]/g, " ").replace(GUESTS, "").replace(/\s+/g, " ").trim() || t.title;
    const [left, ...rest] = clean.split(/\s+[-–—]\s+/);
    const right = rest.join(" - ");
    if (!UPLOADS.includes(t.source) || !norm(left) || !norm(right.replace(ALTERED, ""))) return { performer: lead(t.artist), title: clean };
    const by = norm(lead(t.artist));
    const signs = part => ` ${norm(part)} `.includes(` ${by} `);
    return signs(right) && !signs(left) ? { performer: lead(t.artist), title: left } : { performer: lead(left), title: right };
  };

  const names = new WeakMap();
  const nameOf = t => {
    if (!names.has(t)) {
      const { performer, title } = split(t);
      const who = norm(performer);
      const plain = norm(title);
      names.set(t, { who, performer, title, plain, key: `${who}|${plain}`, altered: ALTERED.test(t.title) });
    }
    return names.get(t);
  };

  const fits = t => {
    const length = t.preview && t.full || t.duration;
    return !length || length >= SHORTEST && length <= LONGEST;
  };

  const lacking = n => (n < LOW ? ROW - n : 0);

  const weave = (ahead, { mixed, fresh = [], since = 0, lead: searched = false, endless = true }) => {
    const own = ahead.filter(id => !mixed.has(id));
    const spare = [...ahead.filter(id => mixed.has(id)), ...fresh];
    if (searched) return { ids: [...spare, ...own], missing: lacking(spare.length) };
    const ids = [];
    let run = since;
    let missing = 0;
    own.forEach(id => {
      if (run >= GAP) {
        run = 0;
        if (spare.length) ids.push(spare.shift());
        else if (ids.length + missing < REACH) missing++;
      }
      ids.push(id);
      run++;
    });
    if (endless && own.length < GAP) missing += lacking(spare.length);
    return { ids: [...ids, ...spare], missing };
  };

  const rank = (lists, { skip = () => false, love = () => 0, altered = false, chance = Math.random, limit = 40 } = {}) => {
    const found = new Map();
    lists.forEach(({ weight, why, tracks }) => tracks.forEach((track, i) => {
      const name = nameOf(track);
      if (!fits(track) || name.altered && !altered || skip(track, name.key)) return;
      const points = weight / (1 + i / 12);
      const old = found.get(name.key);
      if (!old) { found.set(name.key, { track, why, weight, best: points, score: points }); return; }
      old.score += points;
      if (points > old.best) Object.assign(old, { why, weight, best: points });
      if (old.track.preview && !track.preview) old.track = track;
    }));
    const turns = new Map();
    const left = [...found.values()]
      .map(x => ({ ...x, score: x.score * (1 + love(x.track)) * (0.8 + chance() * 0.4) }))
      .sort((a, b) => b.score - a.score)
      .map(x => {
        const { who } = nameOf(x.track);
        turns.set(who, (turns.get(who) || 0) + 1);
        return { ...x, turn: turns.get(who) };
      });
    const share = new Map(lists.map(x => [x.why, 0]));
    const titles = new Set();
    const out = [];
    while (left.length && out.length < limit) {
      const best = left.reduce((a, b) => (b.turn - a.turn || share.get(b.why) - share.get(a.why) || a.score - b.score) < 0 ? b : a);
      left.splice(left.indexOf(best), 1);
      const { plain } = nameOf(best.track);
      if (titles.has(plain)) continue;
      titles.add(plain);
      share.set(best.why, share.get(best.why) + 1 / best.weight);
      out.push(best);
    }
    return out;
  };

  const some = (list, n) => [...list].sort(() => Math.random() - 0.5).slice(0, n);

  const seedsOf = ({ now, anchor = now, own = [], liked = [], artists = [] }, pick = some) => {
    const seeds = [];
    const song = (track, weight) => {
      if (!track || seeds.some(s => s.track && nameOf(s.track).key === nameOf(track).key)) return;
      seeds.push({ track, weight, why: nameOf(track).title });
    };
    const performer = (artist, weight) => {
      if (!norm(artist) || seeds.some(s => s.artist && norm(s.artist) === norm(artist))) return;
      seeds.push({ artist, weight, why: artist });
    };
    song(anchor, 3);
    if (now !== anchor) song(now, 1.5);
    pick(own, 2).forEach(t => song(t, 2));
    pick(liked, 2).forEach(t => song(t, 1.5));
    if (anchor) performer(split(anchor).performer, 2);
    pick(artists, 2).forEach(name => performer(name, 1.2));
    return seeds;
  };

  return { weave, rank, seedsOf, nameOf };
})();
