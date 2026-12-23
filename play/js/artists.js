"use strict";

Crystal.artists = (() => {
  const { netFetch, aliasOf, aliases, searchIn, untwin } = Crystal.lib;
  const FEW = 12;
  const COMMON = ["mix", "микс", "remix", "ремикс", "music", "музыка", "песни", "треки", "song", "songs", "playlist", "плейлист", "для", "the"];
  const MONTH = 30 * 24 * 60 * 60 * 1000;
  const norm = s => untwin((s || "").toLowerCase()).replace(/ё/g, "е").replace(/(?<=\p{L})!(?=\p{L})/gu, "i").replace(/\$/g, "s").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const LATIN = { а: "a", б: "b", в: "v", г: "g", ґ: "g", д: "d", е: "e", є: "e", ж: "zh", з: "z", и: "i", і: "i", ї: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya" };
  const latin = s => norm(s).replace(/[а-яіїєґ]/g, c => LATIN[c] ?? c);
  const lead = artist => (artist || "").split(/,\s|\s&\s|\sfeat|\sx\s/i)[0].trim();

  const queue = [];
  let busy = false;
  const nextQuery = async () => {
    if (busy || !queue.length) return;
    busy = true;
    const { path, resolve, reject } = queue.pop();
    try {
      const load = () => netFetch(`https://musicbrainz.org/ws/2/${path}&fmt=json`);
      let r = await load();
      if (r.status === 503) {
        await new Promise(done => setTimeout(done, 1200));
        r = await load();
      }
      if (!r.ok) throw new Error(`MusicBrainz: ${r.status}`);
      resolve(await r.json());
    } catch (e) { reject(e); }
    setTimeout(() => { busy = false; nextQuery(); }, 1100);
  };
  const musicBrainz = path => new Promise((resolve, reject) => {
    queue.push({ path, resolve, reject });
    if (queue.length > 6) queue.shift().reject(new Error("MusicBrainz: устаревший запрос"));
    nextQuery();
  });

  const saved = Crystal.store.get("artistLinks", {});
  const asking = new Map();
  const askLinks = async artist => {
    const key = norm(artist);
    const found = await musicBrainz(`artist?query=${encodeURIComponent(`artist:"${artist.replace(/["\\]/g, " ")}"`)}&limit=6`);
    const same = (found.artists || []).filter(a => [a.name, a["sort-name"], ...(a.aliases || []).map(x => x.name)].some(n => norm(n) === key)).slice(0, 2);
    let urls = [];
    for (const a of same) {
      const full = await musicBrainz(`artist/${a.id}?inc=url-rels`);
      urls = (full.relations || []).filter(x => !x.ended).map(x => (x.url?.resource || "").replace(/^http:/, "https:").replace(/\/$/, "")).filter(u => /^https:\/\/(www\.|music\.)?(soundcloud|youtube)\.com\//.test(u));
      if (urls.length) break;
    }
    saved[key] = { at: Date.now(), urls };
    Crystal.store.set("artistLinks", saved);
    return urls;
  };
  const links = artist => {
    const key = norm(artist);
    const known = saved[key];
    if (known && Date.now() - known.at < MONTH) return Promise.resolve(known.urls);
    if (!asking.has(key)) asking.set(key, askLinks(artist).finally(() => asking.delete(key)));
    return asking.get(key);
  };

  const directory = (file, toUrl) => {
    let job = null;
    return () => job ||= fetch(file).then(r => r.text()).then(text => {
      const map = new Map();
      text.split("\n").forEach(line => {
        const [name, ids, also] = line.split("|");
        if (!ids) return;
        const urls = ids.split(",").map(toUrl);
        [name, ...(also || "").split(",")].forEach(n => { const k = norm(n); if (k && !map.has(k)) map.set(k, urls); });
      });
      return map;
    }).catch(() => { job = null; return new Map(); });
  };

  const namedIn = async (words, source) => {
    const map = await source.directory();
    const out = [];
    for (let size = Math.min(4, words.length); size; size--) {
      for (let i = 0; i + size <= words.length; i++) {
        const name = words.slice(i, i + size).join(" ");
        const urls = source.picked?.(name) || map.get(name);
        if (urls) out.push({ urls, rest: words.filter((_, n) => n < i || n >= i + size) });
      }
    }
    if (!out.length) {
      const also = Object.entries(aliases).map(([name, full]) => [name, map.get(norm(full))]).filter(x => x[1]);
      for (let i = 0; i < words.length && !out.length; i++) {
        const start = words.slice(i).join(" ");
        if (start.length < 3) break;
        const seen = new Set();
        for (const [name, urls] of [...also, ...map]) {
          if (!name.startsWith(start) || seen.has(urls[0])) continue;
          seen.add(urls[0]);
          out.push({ urls, rest: words.slice(0, i), partial: true });
          if (out.length === 3) break;
        }
      }
    }
    return out.slice(0, 3);
  };

  const finder = source => async (q, onPart = () => {}) => {
    const alias = aliasOf(q);
    const words = norm(alias?.full || q).split(" ").filter(Boolean);
    const found = new Map();
    const has = (t, w) => ` ${norm(t.title)} ${norm(t.artist)}`.includes(" " + w);
    const mine = words.length ? (source.saved?.(words) || []).filter(t => words.every(w => has(t, w))).sort((a, b) => b.plays - a.plays).slice(0, 100) : [];
    const ranked = () => {
      const list = [...found.values()].sort((a, b) => a.rank - b.rank || b.track.plays - a.track.plays).slice(0, 500).map(x => x.track);
      return [...mine, ...list.filter(t => !mine.some(s => s.id === t.id))];
    };
    if (mine.length) onPart(mine);
    const add = (list, rest, titles) => {
      list.filter(t => t.engine).forEach(t => {
        const exact = rest.every(w => has(t, w));
        if (!exact && !titles.some(x => x.length > 2 && norm(t.title).includes(x))) return;
        const extra = rest.length ? norm(t.title).split(" ").filter(w => !words.includes(w)).length : 0;
        found.set(t.id, { track: t, rank: (exact ? 0 : 100) + extra });
      });
      return ranked();
    };
    const pull = (urls, rest, titles) => Promise.all(urls.map(url => source.catalog(url, list => {
      const now = add(list, rest, titles);
      if (now.length) onPart(now);
    }).then(list => add(list, rest, titles)).catch(e => console.warn(source.id, e.message))));
    const byMood = async () => {
      const topics = words.filter(w => w.length > 2 && !COMMON.includes(w));
      const names = await Crystal.services.similar?.mood(topics.join(" ") || q).catch(() => []) || [];
      const known = (await Promise.all(names.map(source.known))).filter(urls => urls?.length).slice(0, 8);
      const take = list => {
        const live = list.filter(t => t.engine && !t.preview);
        const near = live.filter(t => topics.some(w => ` ${norm(t.title)} ${norm(t.genre)} ${norm(t.tags)}`.includes(" " + w)));
        (near.length ? near : live).sort((a, b) => b.plays - a.plays).slice(0, 8).forEach((t, i) => { if (!found.has(t.id)) found.set(t.id, { track: t, rank: 200 + i }); });
        onPart(ranked());
      };
      await Promise.all(known.map(urls => source.catalog(urls[0]).then(take, () => {})));
    };
    const byNick = async () => {
      const cuts = [1, 2, 3].filter(n => n < words.length).flatMap(n => [[words.slice(0, n), words.slice(n)], [words.slice(-n), words.slice(0, -n)]]);
      const pages = await Promise.all(cuts.map(([name, rest]) => source.nick(name.join(" ")).then(urls => ({ urls, rest }), () => ({ urls: [], rest }))));
      await Promise.all(pages.filter(x => x.urls.length).map(x => pull(x.urls, x.rest, [])));
    };
    const loose = () => ranked().map(t => ({ ...t, loose: true }));

    let owner = null;
    let named = await namedIn(words, source);
    if (named.some(x => x.partial)) {
      const real = await searchIn("deezer", q).catch(() => []);
      if (real.some(t => norm(lead(t.artist)) === words.join(" "))) named = [];
    }
    const direct = Promise.all(named.map(x => pull(x.urls, x.rest, [])));
    await Promise.race([direct, new Promise(r => setTimeout(r, 1500))]);
    if (found.size || alias) await direct;
    if (!found.size && named.length && alias) {
      await pull(named[0].urls, [], []);
      return loose();
    }
    if (!found.size && source.nick && words.length > 1) await byNick();
    if (!found.size && words.join("").length > 2) {
      const every = await searchIn("deezer", q).catch(() => []);
      const catalog = every.filter(t => words.every(w => has(t, w)));
      const topics = words.filter(w => !COMMON.includes(w));
      const names = [...new Set(every.map(t => lead(t.artist)))].filter(a => {
        const own = norm(a).split(" ").filter(Boolean);
        return own.length && own.length < topics.length && ` ${words.join(" ")} `.includes(` ${own.join(" ")} `);
      });
      owner = names.sort((a, b) => b.length - a.length)[0] || null;
      const who = [...new Map(catalog.map(t => lead(t.artist)).map(a => [norm(a), a])).values()].slice(0, 10);
      const known = await Promise.all(who.map(async artist => ({ artist, urls: await source.known(artist) })));
      const pullArtist = (artist, urls) => {
        if (!urls.length) return null;
        const own = norm(artist).split(" ");
        const songs = catalog.filter(t => norm(t.artist).startsWith(norm(artist)));
        const titles = songs.map(t => norm(t.title));
        const rest = words.filter(w => !own.includes(w));
        if (source.guess) songs.slice(0, 2).forEach(async t => {
          const hit = await source.guess(t, urls[0]).catch(() => null);
          if (!hit || found.has(hit.id)) return;
          const list = add([hit], rest, titles);
          if (list.length) onPart(list);
        });
        return pull(urls.slice(0, 2), rest, titles);
      };
      const near = known.filter(x => x.urls?.length).slice(0, 4);
      const far = known.filter(x => !x.urls).slice(0, 4);
      await Promise.all([
        ...near.map(x => pullArtist(x.artist, x.urls)),
        ...far.map(async x => pullArtist(x.artist, await source.resolve(x.artist).catch(() => [])))
      ]);
    }
    if (!found.size && named.length) {
      await pull(named[0].urls, [], []);
      return loose();
    }
    if (!found.size && owner) {
      const urls = await source.resolve(owner).catch(() => []);
      if (urls.length) await pull(urls.slice(0, 1), [], []);
      if (found.size) return loose();
    }
    if (found.size < FEW && !named.length && !owner && words.join("").length > 2) await byMood();
    return ranked();
  };

  const NEAR = 3;
  const wider = source => async (q, n) => {
    const words = norm(aliasOf(q)?.full || q).split(" ").filter(w => w && !COMMON.includes(w));
    if (!words.length) return [];
    const count = new Map();
    (await searchIn("deezer", q).catch(() => [])).forEach(t => { const name = lead(t.artist); count.set(name, (count.get(name) || 0) + 1); });
    const names = [...count].sort((a, b) => b[1] - a[1]).map(x => x[0]).slice(0, 80);
    const pages = [...new Set((await Promise.all(names.map(source.known))).filter(urls => urls?.length).map(urls => urls[0]))].slice((n - 1) * NEAR, n * NEAR);
    if (!pages.length) return null;
    const songs = (await Promise.all(pages.map(url => source.catalog(url).catch(() => [])))).flat();
    return songs.filter(t => {
      const text = ` ${norm(t.title)} ${norm(t.artist)} ${norm(t.genre)} ${norm(t.tags)}`;
      return t.engine && !t.preview && words.every(w => text.includes(" " + w));
    });
  };

  return { norm, latin, lead, links, directory, finder, wider };
})();
