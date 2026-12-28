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
  const CROWD = 3;
  const REST = 4;
  const LATELY = 12;
  const MAPPED = 8;
  const STRANGER = -.45;
  const STAGE = /[([\s](live|acoustic|demo|commentary|unplugged)\b|концерт|акустик|живьем|живьём/i;
  const ECHO = .3;
  const LOOSE = .12;
  const CYRILLIC = /[а-яёіїєґ]/i;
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
    const locals = new Set([...songs.values()].filter(x => CYRILLIC.test(x.track.title + x.track.artist)).map(x => whoOf(x.track)));
    return { artists, loved, songs: own, locals, altered: own.length > 7 && odd / Math.min(60, own.length) > .3, love: t => artists.get(whoOf(t))?.love ?? 0 };
  };

  const speaks = (taste, tongue, { title = "", artist = "", name = artist }, around = null) => {
    if (!tongue || tongue === "any") return true;
    const who = norm(lead(name));
    const local = CYRILLIC.test(title + name) || !!taste.locals?.has(who) || !!around?.has(who);
    return tongue === "ru" ? local : !local;
  };

  const narrow = (taste, tongue) => {
    if (!tongue || tongue === "any") return taste;
    const loved = taste.loved.filter(a => speaks(taste, tongue, { name: a.name }));
    const songs = taste.songs.filter(x => speaks(taste, tongue, x.track));
    return { ...taste, loved, songs };
  };

  const kinship = (taste, near = {}) => {
    const ties = new Map(Object.entries(near).map(([who, names]) => [who, new Set(names.map(name => norm(lead(name))))]));
    const found = new Map();
    taste.loved.forEach(a => (near[a.who] || []).forEach((name, i) => {
      const who = norm(lead(name));
      if (!who || who === a.who) return;
      const old = found.get(who) || { who, name, score: 0, by: new Set() };
      old.score += a.love / (1 + i / 12);
      old.by.add(a.who);
      found.set(who, old);
    }));
    const pull = who => 1 - Math.exp(-(found.get(who)?.score || 0));
    const shared = (a, b, most) => { let n = 0; for (const x of a) if (b.has(x)) n++; return Math.min(1, n / most); };
    const close = (a, b) => {
      if (!a || !b) return 0;
      if (a === b || ties.get(a)?.has(b) || ties.get(b)?.has(a)) return 1;
      const [mine, theirs] = [ties.get(a), ties.get(b)];
      const [one, two] = [found.get(a)?.by, found.get(b)?.by];
      return Math.max(
        mine && theirs ? shared(mine, theirs, 4) * .8 : 0,
        one && two ? shared(one, two, 2) * .7 : 0,
        mine && two ? shared(two, mine, 2) * .6 : 0,
        theirs && one ? shared(one, theirs, 2) * .6 : 0
      );
    };
    return {
      size: taste.loved.filter(a => ties.has(a.who)).length,
      pull,
      close,
      friends: who => [...ties.get(who) || []],
      strangers: [...found.values()].filter(x => !(taste.artists.get(x.who)?.love)).sort((a, b) => b.score - a.score)
    };
  };
  const ALONE = kinship({ loved: [], artists: new Map() });

  const session = ({ home = null } = {}) => {
    const mood = new Map();
    const cold = new Map();
    const good = [];
    const visited = [];
    let kin = ALONE;
    const push = (who, by) => mood.set(who, Math.max(-1, Math.min(1, (mood.get(who) || 0) + by)));
    const shift = (t, by) => {
      const who = whoOf(t);
      push(who, by);
      kin.friends(who).forEach(friend => push(friend, by * ECHO));
    };
    const warmth = t => mood.get(whoOf(t)) || 0;
    const tired = why => (cold.get(why) || 0) >= STRIKES;
    return {
      home,
      visited,
      knows(map) { kin = map; },
      visit(who) {
        visited.push(who);
        if (visited.length > REST) visited.shift();
      },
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

  const centerOf = (taste, now, { kin = ALONE, chance = Math.random } = {}) => {
    const last = now.anchor() ? whoOf(now.anchor()) : now.visited.at(-1);
    const free = taste.loved.slice(0, 40).filter(a => !now.visited.includes(a.who) && now.warmth({ title: "", artist: a.name }) > COOL);
    return draw(free, 1, a => a.love * (.35 + (last ? kin.close(last, a.who) : 0)), chance)[0] || null;
  };

  const seedsOf = (taste, mood, now, { idols = [], chance = Math.random, kin = ALONE, center = null } = {}) => {
    const near = who => (center && kin.size ? LOOSE + kin.close(center.who, who) : 1);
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
    if (now.home) {
      const { artist } = now.home;
      song(now.home, 2.5);
      if (now.anchor()) song(now.anchor(), 1.5);
      add("near", lead(artist), whoOf(now.home), 1.2, lead(artist));
      add("artist", lead(artist), whoOf(now.home), .8, lead(artist));
      return seeds;
    }
    const anchor = plan.songs ? now.anchor() : null;
    if (anchor && (!center || near(whoOf(anchor)) > LOOSE)) song(anchor, 2);
    if (center && plan.artists) add("artist", center.name, center.who, 1.4, center.name);
    if (center && plan.near) add("near", center.name, center.who, 1.4, center.name);
    some("song", draw(taste.songs, plan.songs * 4, x => x.weight * near(whoOf(x.track)), chance), plan.songs, x => song(x.track, 1.5));
    some("artist", draw(taste.loved, plan.artists * 2, a => a.love ** 1.5 * near(a.who), chance), plan.artists, a => add("artist", a.name, a.who, 1 + a.love * .4, a.name));
    some("near", draw(taste.loved.slice(0, 40), plan.near * 2, a => a.love * near(a.who), chance), plan.near, a => add("near", a.name, a.who, mood === "discover" ? 1.6 : 1, a.name));
    if (seeds.length < ENOUGH) draw(idols.filter(name => taste.love({ title: "", artist: name }) > DISLIKE), ENOUGH, () => 1, chance).forEach(name => add("genre", name, norm(name), .8, name));
    return seeds;
  };

  const evenly = (list, known) => {
    const first = !!list.length && known(list[0]);
    const sides = [list.filter(x => known(x) === first), list.filter(x => known(x) !== first)];
    const out = [];
    while (sides.some(side => side.length)) sides.forEach(side => out.push(...side.splice(0, 1)));
    return out;
  };

  const choose = (lists, { taste, mood, now, tongue = "any", heard, banned, queued, kin = ALONE, lately = [], genre = () => 0, chance = Math.random, limit = 24 }) => {
    const locals = new Set(tongue === "any" ? [] : lists.flatMap(list => list.tracks).filter(t => CYRILLIC.test(t.title + t.artist)).map(whoOf));
    const by = new Map(lists.map(x => [x.why, x.by]));
    const rested = new Set(taste.loved.length < ENOUGH ? [] : lately.slice(-REST));
    const near = new Set(lately);
    const mapped = kin.size >= MAPPED;
    const mine = new Set(taste.songs.map(x => x.key));
    const titles = new Set(taste.songs.map(x => nameOf(x.track).plain));
    const picked = rank(lists.filter(x => !now.tired(x.why)), {
      altered: taste.altered,
      chance,
      limit,
      skip: (t, key) => {
        if (!t.title || !t.artist || banned(t) || heard.has(key) || queued.has(key)) return true;
        if (rested.has(whoOf(t))) return true;
        const love = taste.love(t);
        if (love <= DISLIKE || now.warmth(t) <= COOL || !speaks(taste, tongue, t, locals)) return true;
        if (now.home) return key === nameOf(now.home).key;
        if (mood === "discover" && love > 0) return true;
        return mood !== "favorite" && (mine.has(key) || titles.has(nameOf(t).plain));
      },
      love: t => {
        const who = whoOf(t);
        const pull = taste.love(t) || kin.pull(who);
        return Math.max(-.8, pull * .7 + genre(t) * .25 + now.warmth(t) * .5 - (near.has(who) ? .5 : 0) + (mapped && !pull ? STRANGER : 0) - (STAGE.test(t.title) ? .4 : 0));
      }
    }).map(({ track, why }) => ({ track, why, by: by.get(why) }));
    return mood === "mix" && !now.home ? evenly(picked, x => taste.love(x.track) > 0) : picked;
  };

  const favorites = (taste, { now, recent, banned, queued, kin = ALONE, center = null, lately = [], chance = Math.random, limit = 6 }) => {
    const people = new Set(taste.loved.length < ENOUGH ? [] : lately.slice(-REST));
    const near = t => (center && kin.size ? LOOSE + kin.close(center.who, whoOf(t)) : 1);
    return draw(taste.songs.filter(x => !recent.has(x.key) && !queued.has(x.key) && !banned(x.track) && now.warmth(x.track) > COOL), limit * 4, x => x.weight * near(x.track), chance)
      .filter(x => { const who = whoOf(x.track); return !people.has(who) && people.add(who); }).slice(0, limit).map(x => ({ track: x.track, why: "own|", by: whoOf(x.track) }));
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

  const flow = (list, before = [], kin = ALONE) => {
    const left = list.map((x, i) => ({ ...x, i, who: whoOf(x.track) }));
    const line = before.map(t => ({ who: whoOf(t) }));
    const out = [];
    const close = (a, b) => Math.max(kin.close(a.who, b.who), .8 * kin.close(a.by, b.who), .8 * kin.close(a.who, b.by), .6 * kin.close(a.by, b.by));
    while (left.length) {
      const last = line.at(-1);
      const back = who => { const at = line.slice(-LATELY).reverse().findIndex(x => x.who === who); return at < 0 ? 0 : 1 / (1 + at); };
      const crowd = who => left.filter(x => x.who === who).length * 2 > left.length;
      const value = x => (last ? close(last, x) : 0) - 4 * back(x.who) - x.i / (left.length + 4)
        + (crowd(x.who) && x.who !== last?.who ? 8 : 0)
        - (x.why === "own|" && last?.why === "own|" ? .8 : 0);
      const best = left.reduce((a, b) => (value(b) > value(a) ? b : a));
      left.splice(left.indexOf(best), 1);
      line.push(best);
      out.push({ track: best.track, why: best.why, by: best.by });
    }
    return out;
  };

  const prepare = async (list, find, { want = Infinity, going = () => true, ready = () => {} } = {}) => {
    const found = [];
    let at = 0;
    let got = 0;
    let deaf = 0;
    const work = async () => {
      while (at < list.length && got < want && going()) {
        const n = at++;
        const hit = await Promise.resolve(find(list[n].track)).catch(() => null);
        if (hit === null) deaf++;
        if (!hit || got >= want) continue;
        got++;
        found[n] = list[n];
        ready(list[n]);
      }
    };
    await Promise.all(Array.from({ length: CROWD }, work));
    return { list: found.filter(Boolean), deaf: !got && deaf > 0 };
  };

  const lineUp = (batch, { before = [], after = [], heard = [] } = {}) => {
    const past = new Set(heard);
    const own = new Set(batch.map(x => x.track.id));
    const others = list => list.filter(t => !own.has(t.id));
    return [...others(before), ...batch.map(x => x.track).filter(t => !past.has(t.id)), ...others(after)];
  };

  return { learn, kinship, session, centerOf, seedsOf, choose, favorites, blend, flow, prepare, lineUp, narrow, speaks, draw, whoOf };
})();
