"use strict";

Crystal.myWave = (() => {
  const { norm, lead } = Crystal.artists;
  const { rank, nameOf } = Crystal.mixing;
  const DAY = 24 * 3600 * 1000;
  const FRESH_LIKES = 40;
  const PER_LIST = 8;
  const WORST = -20;
  const DISLIKE = -.35;
  const COOL = -.6;
  const STRIKES = 2;
  const ENOUGH = 4;
  const RACE = 3;
  const STEP = 1500;
  const PATIENCE = 10000;
  const MOODS = {
    mix: { songs: 3, artists: 2, near: 1, own: 3 },
    favorite: { songs: 0, artists: 4, near: 0, own: 2 },
    discover: { songs: 2, artists: 0, near: 4, own: 0 },
    popular: { songs: 0, artists: 3, near: 2, own: 0 }
  };

  const whoOf = t => nameOf(t).who || norm(lead(t.artist));

  const draw = (list, n, weightOf, chance) => list
    .map(x => [Math.max(1e-6, chance()) ** (1 / Math.max(.01, weightOf(x))), x])
    .sort((a, b) => b[0] - a[0]).slice(0, n).map(([, x]) => x);

  const named = ({ title, artist }) => ({ id: "st_" + `${artist}_${title}`.replace(/[^\p{L}\p{N}]+/gu, "_"), title, artist, needsMatch: true });

  const learn = ({ liked = [], lists = [], stats = {}, profile = {}, now = Date.now() } = {}) => {
    const raw = new Map();
    const songs = new Map();
    const add = (name, points) => {
      const who = norm(lead(name));
      if (!who) return;
      const old = raw.get(who) || { name: lead(name), points: 0 };
      old.points += points;
      raw.set(who, old);
    };
    const song = (track, weight) => {
      if (!track.title || !track.artist) return;
      const { key } = nameOf(track);
      const old = songs.get(key);
      if (!old) { songs.set(key, { track, key, weight }); return; }
      old.weight += weight;
      if (!old.track.engine && track.engine) old.track = track;
    };

    liked.forEach((t, i) => {
      const fresh = i >= liked.length - FRESH_LIKES;
      add(t.artist, fresh ? 5 : 3);
      song(t, fresh ? 3 : 2);
    });
    lists.forEach(tracks => {
      const times = new Map();
      tracks.forEach(t => {
        const who = whoOf(t);
        const n = (times.get(who) || 0) + 1;
        times.set(who, n);
        if (n <= PER_LIST) add(t.artist, 1);
        song(t, 1);
      });
    });
    Object.values(stats.tracks || {}).forEach(r => {
      const age = r.at ? Math.max(0, now - r.at) / DAY : 90;
      const recent = .4 + Math.exp(-age / 30);
      add(r.artist || "", Math.min(12, (r.sec || 0) / 240) * recent);
      if (r.sec >= 90 && r.plays >= 2) song(named(r), Math.min(3, Math.log2(r.plays)) * recent);
    });
    Object.entries(profile?.artists || {}).forEach(([name, love]) => add(name, love < 0 ? love * 1.5 : Math.min(15, love)));

    const most = Math.max(1, ...[...raw.values()].map(x => x.points));
    const artists = new Map([...raw].map(([who, { name, points }]) => [who, {
      name, who, love: points < 0 ? Math.max(WORST, points) / 10 : Math.log1p(points) / Math.log1p(most)
    }]));
    const loved = [...artists.values()].filter(a => a.love > 0).sort((a, b) => b.love - a.love);
    const own = [...songs.values()].filter(x => (artists.get(whoOf(x.track))?.love ?? 0) > DISLIKE).sort((a, b) => b.weight - a.weight);
    const odd = own.slice(0, 60).filter(x => nameOf(x.track).altered).length;
    return { artists, loved, songs: own, altered: own.length > 7 && odd / Math.min(60, own.length) > .3, love: t => artists.get(whoOf(t))?.love ?? 0 };
  };

  const session = () => {
    const mood = new Map();
    const cold = new Map();
    const good = [];
    const shift = (t, by) => { const who = whoOf(t); mood.set(who, Math.max(-1, Math.min(1, (mood.get(who) || 0) + by))); };
    const warmth = t => mood.get(whoOf(t)) || 0;
    const tired = why => (cold.get(why) || 0) >= STRIKES;
    return {
      good(t, why, strong = false) {
        shift(t, strong ? .5 : .2);
        cold.delete(why);
        const { key } = nameOf(t);
        const at = good.findIndex(x => nameOf(x).key === key);
        if (at >= 0) good.splice(at, 1);
        good.push(t);
        if (good.length > 6) good.shift();
      },
      skip(t, why) {
        shift(t, -.35);
        if (why) cold.set(why, (cold.get(why) || 0) + 1);
      },
      unfit: (t, why) => warmth(t) <= COOL || tired(why),
      tired,
      warmth,
      anchor: () => good.at(-1) || null
    };
  };

  const seedsOf = (taste, mood, now, { idols = [], chance = Math.random } = {}) => {
    const plan = MOODS[mood] || MOODS.mix;
    const seeds = [];
    const met = new Set();
    const add = (kind, value, who, weight, name) => {
      const why = `${kind}|${name}`;
      if (!met.has(`${kind}|${who}`) && !now.tired(why)) seeds.push({ kind, value, weight, why });
      met.add(`${kind}|${who}`);
    };
    const count = kind => seeds.filter(s => s.kind === kind).length;
    const some = (kind, list, n, put) => list.forEach(x => { if (count(kind) < n) put(x); });
    const song = (track, weight) => add("song", track, whoOf(track), weight, nameOf(track).title);
    const anchor = plan.songs ? now.anchor() : null;
    if (anchor) song(anchor, 2);
    some("song", draw(taste.songs, plan.songs * 4, x => x.weight, chance), plan.songs, x => song(x.track, 1.5));
    some("artist", draw(taste.loved, plan.artists * 2, a => a.love ** 1.5, chance), plan.artists, a => add("artist", a.name, a.who, 1 + a.love * .4, a.name));
    some("near", draw(taste.loved.slice(0, 25), plan.near * 2, a => a.love, chance), plan.near, a => add("near", a.name, a.who, mood === "discover" ? 1.6 : 1, a.name));
    if (seeds.length < ENOUGH) draw(idols.filter(name => taste.love({ title: "", artist: name }) > DISLIKE), ENOUGH, () => 1, chance).forEach(name => add("genre", name, norm(name), .8, name));
    return seeds;
  };

  const choose = (lists, { taste, mood, now, heard, banned, queued, genre = () => 0, chance = Math.random, limit = 24 }) => {
    const mine = new Set(taste.songs.map(x => x.key));
    const titles = new Set(taste.songs.map(x => nameOf(x.track).plain));
    return rank(lists.filter(x => !now.tired(x.why)), {
      altered: taste.altered,
      chance,
      limit,
      skip: (t, key) => {
        if (!t.title || !t.artist || banned(t) || heard.has(key) || queued.has(key)) return true;
        const love = taste.love(t);
        if (love <= DISLIKE || now.warmth(t) <= COOL || mood === "discover" && love > 0) return true;
        return mood !== "favorite" && (mine.has(key) || titles.has(nameOf(t).plain));
      },
      love: t => Math.max(-.7, taste.love(t) * .7 + genre(t) * .25 + now.warmth(t) * .5)
    }).map(({ track, why }) => ({ track, why }));
  };

  const favorites = (taste, { now, recent, banned, queued, chance = Math.random, limit = 6 }) => {
    const people = new Set();
    return draw(taste.songs.filter(x => !recent.has(x.key) && !queued.has(x.key) && !banned(x.track) && now.warmth(x.track) > COOL), limit * 4, x => x.weight, chance)
      .filter(x => { const who = whoOf(x.track); return !people.has(who) && people.add(who); }).slice(0, limit).map(x => ({ track: x.track, why: "own|" }));
  };

  const blend = (fresh, own, mood) => {
    const every = (MOODS[mood] || MOODS.mix).own;
    const out = [];
    const spare = [...own];
    fresh.forEach((x, i) => {
      out.push(x);
      if (every && (i + 1) % every === 0 && spare.length) out.push(spare.shift());
    });
    return every ? [...out, ...spare] : out;
  };

  const spread = (list, before = []) => {
    const left = [...list];
    const out = [];
    const line = before.map(whoOf);
    while (left.length) {
      const far = n => { const near = line.slice(-n); return left.findIndex(x => !near.includes(whoOf(x.track))); };
      const crowd = who => left.filter(x => whoOf(x.track) === who).length;
      const pressed = left.findIndex(x => { const who = whoOf(x.track); return who !== line.at(-1) && crowd(who) * 2 > left.length; });
      const at = Math.max(0, [pressed, far(2), far(1)].find(i => i >= 0) ?? 0);
      const [x] = left.splice(at, 1);
      line.push(whoOf(x.track));
      out.push(x);
    }
    return out;
  };

  const opener = async (list, find, { step = STEP, patience = PATIENCE } = {}) => {
    const first = list.find(x => !x.track.preview && !x.track.needsMatch) || await new Promise(done => {
      const line = [...list];
      let asked = 0;
      const end = x => {
        line.length = 0;
        clearInterval(more);
        clearTimeout(late);
        done(x);
      };
      const ask = async () => {
        const x = line.shift();
        if (!x) {
          if (!asked) end();
          return;
        }
        asked++;
        const found = await Promise.resolve(find(x.track)).catch(() => false);
        asked--;
        if (found) end(x);
        else ask();
      };
      const more = setInterval(ask, step);
      const late = setTimeout(end, patience);
      for (let i = 0; i < RACE; i++) ask();
    });
    return first ? [first, ...list.filter(x => x !== first)] : list;
  };

  return { learn, session, seedsOf, choose, favorites, blend, spread, opener, draw, whoOf };
})();
