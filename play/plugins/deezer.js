Crystal.plugin({
  id: "deezer",
  name: "Deezer: каталог",
  icon: "💜",
  description: "Поиск по каталогу Deezer: почти те же релизы, что в Spotify. Ключ не нужен. Сам Deezer дает послушать 30 секунд, а полную версию плеер ищет при запуске",
  inspired: "Deezer API",
  tags: ["Поиск"],
  defaultEnabled: true,
  start(api) {
    const jsonp = path => new Promise((resolve, reject) => {
      const cb = "cfdz" + Math.random().toString(36).slice(2);
      const s = document.createElement("script");
      const cleanup = () => { clearTimeout(timer); delete window[cb]; s.remove(); };
      const timer = setTimeout(() => { cleanup(); reject(new Error("Deezer не отвечает")); }, 9000);
      window[cb] = d => { cleanup(); d?.error ? reject(new Error("Deezer просит подождать")) : resolve(d); };
      s.onerror = () => { cleanup(); reject(new Error("Deezer недоступен")); };
      s.src = `https://api.deezer.com/${path}${path.includes("?") ? "&" : "?"}output=jsonp&callback=${cb}`;
      document.head.appendChild(s);
    });

    const toTrack = t => ({
      id: "dz_" + t.id,
      title: t.title,
      artist: t.artist?.name || "Неизвестный артист",
      album: t.album?.title || "",
      art: t.album?.cover_xl || t.album?.cover_big || "",
      duration: 30,
      full: t.duration || 0,
      rank: t.rank || 0,
      preview: true,
      src: t.preview,
      ref: String(t.id),
      link: t.link || "",
      source: "deezer",
      provider: "deezer"
    });

    const artistId = async artist => (await jsonp(`search/artist?q=${encodeURIComponent(Crystal.artists.lead(artist))}&limit=1`)).data?.[0]?.id;
    const radioOf = async id => ((await jsonp(`artist/${id}/radio`)).data || []).filter(t => t.preview).map(toTrack);
    const FANS = 300;
    const similar = {
      radio: async artist => {
        const { norm } = Crystal.artists;
        const found = (await jsonp(`search/artist?q=${encodeURIComponent(artist)}&limit=5`)).data || [];
        const same = found.find(a => norm(a.name) === norm(artist) && a.nb_fan > FANS);
        return same ? radioOf(same.id) : [];
      },
      mood: async q => {
        const lists = (await jsonp(`search/playlist?q=${encodeURIComponent(q)}&limit=5`)).data || [];
        const songs = await Promise.all(lists.map(p => jsonp(`playlist/${p.id}/tracks?limit=60`).then(r => r.data || [], () => [])));
        const count = new Map();
        songs.flat().forEach(t => { const name = t.artist?.name; if (name) count.set(name, (count.get(name) || 0) + 1); });
        return [...count].sort((a, b) => b[1] - a[1]).map(x => x[0]).slice(0, 60);
      },
      artists: async artist => {
        const id = await artistId(artist);
        return id ? ((await jsonp(`artist/${id}/related?limit=12`)).data || []).map(a => a.name) : [];
      },
      tracks: async artist => {
        const id = await artistId(artist);
        return id ? radioOf(id) : [];
      }
    };
    Crystal.services = Crystal.services || {};
    Crystal.services.similar = similar;

    const { plural } = Crystal.explore;
    const fans = n => plural(n, "поклонник", "поклонника", "поклонников");
    const songs = n => plural(n, "трек", "трека", "треков");
    const KIND = { album: "Альбом", single: "Сингл", ep: "EP", compile: "Сборник" };
    const toArtist = a => ({ type: "artist", id: a.id, title: a.name, sub: a.nb_fan ? fans(a.nb_fan) : "Артист", art: a.picture_xl || a.picture_big || "", fans: a.nb_fan || 0 });
    const toAlbum = a => ({ type: "album", id: a.id, title: a.title, sub: [a.artist?.name && Crystal.lang.own(a.artist.name), a.release_date?.slice(0, 4), KIND[a.record_type]].filter(Boolean).join(" · "), art: a.cover_xl || a.cover_big || "" });
    const toList = p => ({ type: "playlist", id: p.id, title: p.title, sub: songs(p.nb_tracks || 0), art: p.picture_xl || p.picture_big || "", size: p.nb_tracks || 0 });
    const unique = list => { const seen = new Set(); return list.filter(x => { const key = Crystal.artists.norm(x.title + " " + x.sub); return !seen.has(key) && seen.add(key); }); };
    const playable = list => (list || []).filter(t => t.title && t.artist).map(t => ({ ...toTrack(t), src: t.preview || "" }));
    const rows = path => jsonp(path).then(r => r.data || []);
    const soft = path => rows(path).catch(() => []);
    const PACE = 150;
    const LISTS = 18;
    const FAMOUS = 10000;
    let free = 0;
    const calmly = async path => {
      const at = Math.max(Date.now(), free);
      free = at + PACE;
      await new Promise(done => setTimeout(done, at - Date.now()));
      return jsonp(path);
    };
    const calmRows = path => calmly(path).then(r => r.data || []);
    const kept = (most, make) => {
      const jobs = new Map();
      return key => {
        if (!jobs.has(key)) {
          if (jobs.size >= most) jobs.delete(jobs.keys().next().value);
          const job = make(key);
          jobs.set(key, job);
          job.catch(() => jobs.delete(key));
        }
        return jobs.get(key);
      };
    };
    const knownArtist = kept(300, async name => {
      const { norm, latin } = Crystal.artists;
      const found = (await rows(`search/artist?q=${encodeURIComponent(name)}&limit=6`)).sort((a, b) => b.nb_fan - a.nb_fan);
      const wanted = norm(name);
      return found.find(a => norm(a.name) === wanted) || found.find(a => latin(a.name) === latin(name))
        || found.find(a => wanted.length > 4 && a.nb_fan > FAMOUS && norm(a.name).endsWith(` ${wanted}`)) || null;
    });
    const artistOf = name => knownArtist(Crystal.artists.lead(name));
    const about = async (name, path, ask = rows) => {
      const a = await artistOf(name);
      return a ? ask(`artist/${a.id}/${path}`) : [];
    };
    const CROWDS = /^(various artists|разные артисты|разные исполнители)$/i;
    const person = a => ({ id: a.id, name: a.name, art: a.picture_big || (a.id ? `https://api.deezer.com/artist/${a.id}/image?size=big` : ""), fans: a.nb_fan || 0 });
    const toRelease = (a, by = "") => ({ id: a.id, title: a.title, artist: a.artist?.name || by, date: a.release_date || "", kind: a.record_type || "album", fans: a.fans || 0, art: a.cover_big || "" });
    const releases = kept(60, async name => {
      const a = await artistOf(name);
      return a ? (await calmRows(`artist/${a.id}/albums?limit=60`)).map(x => toRelease(x, a.name)) : [];
    });

    Crystal.services.catalog = {
      artist: async name => { const a = await artistOf(name); return a && { ...toArtist(a), art: a.picture_big || "" }; },
      albumsBy: releases,
      near: async name => (await about(name, "related?limit=12")).map(a => a.name),
      top: async (name, n) => playable(await about(name, `top?limit=${n}`)),
      who: async name => { const a = await artistOf(name); return a && person(a); },
      kin: async id => (await calmRows(`artist/${id}/related?limit=25`)).map(person),
      listsOf: async (id, n) => (await calmRows(`artist/${id}/playlists?limit=${n}`)).map(p => ({ id: p.id, title: p.title })),
      castOf: async id => (await calmRows(`playlist/${id}/tracks?limit=100`)).map(t => t.artist).filter(a => a?.id && a.name && !CROWDS.test(a.name)).map(person),
      topOf: async (id, n) => playable(await calmRows(`artist/${id}/top?limit=${n}`)),
      chart: async () => (await calmRows("chart/0/albums?limit=20")).map(a => toRelease(a)),
      listsWith: async names => {
        const all = await Promise.all(names.map(name => about(name, "playlists?limit=12", calmRows).catch(() => [])));
        const longest = Math.max(0, ...all.map(x => x.length));
        const mixed = Array.from({ length: longest }, (_, i) => all.map(x => x[i]).filter(Boolean)).flat();
        const found = [...new Map(mixed.map(p => [p.id, p])).values()].slice(0, LISTS);
        const full = await Promise.all(found.map(p => calmly(`playlist/${p.id}?limit=1`).catch(() => null)));
        return unique(full.filter(p => p && p.nb_tracks >= 15 && p.nb_tracks <= 400).sort((a, b) => b.fans - a.fans).map(p => ({ ...toList(p), art: p.picture_big || "", sub: p.fans ? fans(p.fans) : songs(p.nb_tracks) })));
      },
      find: async (name, q) => {
        const text = encodeURIComponent(q);
        const [artists, albums, lists] = await Promise.all([soft(`search/artist?q=${encodeURIComponent(name)}&limit=20`), soft(`search/album?q=${text}&limit=30`), soft(`search/playlist?q=${text}&limit=20`)]);
        const same = Crystal.artists.norm(name);
        const real = list => list.map(toArtist).filter(a => a.fans > 20 && a.art && !a.art.includes("/artist//"));
        let known = real(artists);
        if (!known.length) {
          const ids = [...new Set((await soft(`search?q=${text}&limit=4`)).map(t => t.artist?.id).filter(Boolean))];
          known = real((await Promise.all(ids.map(id => jsonp(`artist/${id}`).catch(() => null)))).filter(Boolean));
        }
        return {
          artists: known.sort((a, b) => (Crystal.artists.norm(b.title) === same) - (Crystal.artists.norm(a.title) === same) || b.fans - a.fans),
          albums: unique(albums.map(toAlbum)),
          playlists: lists.map(toList).filter(p => p.size > 4)
        };
      },
      open: async (type, id) => {
        if (type === "artist") {
          const [info, top, albums, near] = await Promise.all([jsonp(`artist/${id}`), rows(`artist/${id}/top?limit=50`), soft(`artist/${id}/albums?limit=60`), soft(`artist/${id}/related?limit=12`)]);
          return { info: toArtist(info), tracks: playable(top), albums: unique(albums.sort((a, b) => (b.release_date || "").localeCompare(a.release_date || "")).map(toAlbum)), artists: near.map(toArtist) };
        }
        const [info, list] = await Promise.all([jsonp(`${type}/${id}`), rows(`${type}/${id}/tracks?limit=200`)]);
        if (type === "playlist") return { info: { ...toList(info), about: `${songs(info.nb_tracks || list.length)}${info.creator?.name ? " · собрал " + Crystal.lang.own(info.creator.name) : ""}` }, tracks: playable(list) };
        const tracks = playable(list.map(t => ({ ...t, album: info })));
        return { info: { ...toAlbum(info), about: `${toAlbum(info).sub} · ${songs(tracks.length)}` }, tracks };
      }
    };
    api.onDispose(() => { delete Crystal.services.similar; delete Crystal.services.catalog; });

    const PAGE = 100;
    const songList = async (q, n) => {
      const list = await rows(`search?q=${encodeURIComponent(q)}&limit=${PAGE}&index=${n * PAGE}`);
      return list.length ? list.filter(t => t.preview).map(toTrack) : null;
    };

    api.addSearchProvider({
      id: "deezer",
      name: "Deezer",
      short: "Deezer",
      color: "#a238ff",
      icon: '<svg viewBox="0 0 24 24"><path d="M3 17h4v2H3zm5 0h4v2H8zm5 0h4v2h-4zm5 0h4v2h-4zm-5-3h4v2h-4zm5 0h4v2h-4zm-10 0h4v2H8zm10-3h4v2h-4zm-5 0h4v2h-4zm5-3h4v2h-4zm0-3h4v2h-4z"/></svg>',
      priority: 5,
      trust: 2,
      more: t => similar.tracks(t.artist),
      pages: () => 3,
      page: (q, n) => songList(api.lib.aliasOf(q)?.full || q, n),
      async search(q) {
        const alias = api.lib.aliasOf(q);
        const lists = await Promise.all([...new Set(alias ? [alias.full, alias.artist] : [q])].map(x => songList(x, 0)));
        const seen = new Set();
        return lists.flatMap(list => list || []).filter(t => !seen.has(t.id) && seen.add(t.id));
      }
    });

    api.addUpgrader({
      id: "deezer",
      order: 8,
      async find(t) {
        if (t.preview && t.id.startsWith("dz_")) {
          const d = await jsonp(`track/${t.id.slice(3)}`);
          return d.preview ? { src: d.preview, preview: true, provider: "deezer" } : null;
        }
        if (!t.needsMatch) return null;
        const { norm, lead } = Crystal.artists;
        const names = api.lib.songNames(t.title, t.artist);
        const hit = (await api.lib.searchIn("deezer", `${lead(t.artist)} ${t.title}`)).find(x => norm(lead(x.artist)) === norm(lead(t.artist)) && api.lib.songNames(x.title, x.artist).some(n => names.includes(n)));
        return hit ? { src: hit.src, preview: true, needsMatch: false, duration: 30, full: hit.full, art: t.art || hit.art, link: t.link || hit.link, provider: "deezer" } : null;
      }
    });
  }
});
