"use strict";

Crystal.bridge = (() => {
  const NEAR = 8;
  const LISTS = 8;
  const FAR = 3;
  const FAR_LISTS = 5;
  const CROWD = 3;

  const side = artist => ({ start: artist, seen: new Map([[artist.id, { artist, from: null, via: "" }]]), fresh: [artist] });
  const steps = (one, id) => {
    const out = [];
    for (let now = one.seen.get(id); now; now = one.seen.get(now.from)) out.push(now);
    return out;
  };

  const join = (a, b, id) => {
    const left = steps(a, id).reverse();
    const right = steps(b, id);
    const path = left.map(({ artist, via }) => ({ ...artist, via }));
    right.slice(1).forEach(({ artist }, i) => path.push({ ...artist, via: right[i].via }));
    return path;
  };

  const choose = (a, b) => {
    const meet = [...a.seen.keys()].filter(id => b.seen.has(id));
    const paths = meet.map(id => join(a, b, id)).filter(path => new Set(path.map(x => x.id)).size === path.length);
    const loose = path => path.filter(x => x.via).length;
    const times = path => path.reduce((sum, x) => sum + ((a.seen.get(x.id)?.times || 0) + (b.seen.get(x.id)?.times || 0)), 0);
    return paths.sort((x, y) => loose(x) - loose(y) || Math.abs(x.length - 5) - Math.abs(y.length - 5) || times(y) - times(x))[0] || null;
  };

  const find = async (from, to, { near, lists, songs }, onLook = () => {}) => {
    if (from.id === to.id) return [{ ...from, via: "" }];
    const a = side(from);
    const b = side(to);
    let answered = 0;
    let failed = null;
    const soft = async job => { try { const list = await job; answered++; return list; } catch (e) { failed = e; return []; } };
    const add = (one, artist, parent, via) => {
      const old = one.seen.get(artist.id);
      if (old) { if (old.via) old.times++; return; }
      one.seen.set(artist.id, { artist, from: parent, via, times: 1 });
      one.fresh.push(artist);
      onLook(artist);
    };
    const relatives = async (one, most) => {
      const wave = one.fresh.slice(0, most);
      one.fresh = [];
      await Promise.all(wave.map(async x => (await soft(near(x.id))).forEach(r => add(one, r, x.id, ""))));
    };
    const neighbours = async (one, artist, most) => {
      const found = await soft(lists(artist.id, most));
      await Promise.all(found.map(async p => {
        const count = new Map();
        (await soft(songs(p.id))).forEach(x => {
          const times = (count.get(x.id) || 0) + 1;
          count.set(x.id, times);
          if (times <= CROWD) add(one, x, artist.id, p.title);
        });
      }));
    };
    const both = run => Promise.all([run(a), run(b)]);
    const waves = [
      () => both(one => relatives(one, 1)),
      () => both(one => relatives(one, NEAR)),
      () => both(one => neighbours(one, one.start, LISTS)),
      () => both(one => Promise.all([...one.seen.values()].filter(x => x.from !== null && !x.via).map(x => x.artist).sort((x, y) => y.fans - x.fans).slice(0, FAR).map(x => neighbours(one, x, FAR_LISTS))))
    ];
    for (const wave of waves) {
      await wave();
      const path = choose(a, b);
      if (path) return path;
    }
    if (!answered && failed) throw failed;
    return null;
  };

  const collect = async (path, top, { each = 3, chance = Math.random, skip = () => false, keyOf = t => t.id } = {}) => {
    const used = new Set();
    const lists = await Promise.all(path.map(x => top(x.id).catch(() => [])));
    return lists.map((list, i) => {
      const fresh = list.filter(t => !skip(t) && !used.has(keyOf(t)));
      const picked = fresh.map((t, n) => [n + chance() * 5, t]).sort((a, b) => a[0] - b[0]).slice(0, each).map(([, t]) => t);
      picked.forEach(t => used.add(keyOf(t)));
      return { artist: path[i], tracks: picked };
    });
  };

  return { find, collect };
})();
