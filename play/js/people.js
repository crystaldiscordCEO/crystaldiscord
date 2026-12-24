"use strict";

Crystal.people = (() => {
  const { events, lib, looks, plus } = Crystal;
  const ID = /^[0-9a-f-]{36}$/;
  const COLUMNS = { avatar: "avatar_url", banner: "banner_url" };
  const VERSIONS = { avatar: ["moving", "v"], banner: ["banner", "bv"], mark: ["mark", "mv"] };
  const SONG_BYTES = 1400;

  const known = new Map();
  let client = null;
  let me = null;
  let full = true;
  let draft = null;
  let photos = "";

  const clip = (v, n) => String(v ?? "").slice(0, n);
  const safeUrl = u => (/^https:\/\/[^\s"'<>()\\]+$/.test(u || "") ? u : "");
  const words = (list, n) => (Array.isArray(list) ? list.filter(x => typeof x === "string").slice(0, n) : []);
  const versionOf = url => +(/[?&]v=(\d+)/.exec(url || "")?.[1] || 0);

  const explain = err => {
    const m = String(err?.message || err);
    if (/invalid login/i.test(m)) return "Неверная почта или пароль";
    if (/already registered/i.test(m)) return "Такая почта уже зарегистрирована";
    if (/not confirmed/i.test(m)) return "Подтверди почту по ссылке из письма";
    if (/password/i.test(m)) return "Пароль слишком простой, нужно хотя бы 8 символов";
    if (/duplicate|unique/i.test(m)) return "Этот ник уже занят";
    if (/rate limit/i.test(m)) return "Слишком много попыток, подожди немного";
    if (/fetch|network/i.test(m)) return "Сервер не отвечает, проверь интернет";
    return m;
  };

  const pack = t => ({
    title: t.title,
    artist: t.artist,
    album: t.album,
    art: safeUrl(t.art),
    duration: t.duration,
    src: safeUrl(t.src) || null,
    engine: t.engine || null,
    ref: t.ref || null,
    link: safeUrl(t.link),
    provider: t.provider || null,
    source: t.source || null,
    preview: !!t.preview,
    needsMatch: !!t.needsMatch,
    local: !t.engine && !t.needsMatch && !safeUrl(t.src)
  });

  const unpack = s => lib.makeTrack({
    id: "room_" + encodeURIComponent(`${clip(s.artist, 80)}_${clip(s.title, 80)}`).replace(/%/g, ""),
    title: clip(s.title, 200),
    artist: clip(s.artist, 200),
    album: clip(s.album, 200),
    art: safeUrl(s.art),
    duration: Number(s.duration) || 0,
    src: safeUrl(s.src) || null,
    engine: ["youtube", "soundcloud"].includes(s.engine) ? s.engine : null,
    ref: s.ref,
    link: safeUrl(s.link),
    provider: s.provider ? clip(s.provider, 20) : null,
    source: s.source ? clip(s.source, 20) : null,
    preview: !!s.preview,
    needsMatch: !!s.needsMatch
  });

  const songOf = track => {
    const { local, preview, ...song } = pack(track);
    const short = { ...song, title: clip(song.title, 120), artist: clip(song.artist, 120), album: clip(song.album, 80), duration: Math.round(song.duration) || 0 };
    return new TextEncoder().encode(JSON.stringify(short)).length <= SONG_BYTES ? short : { ...short, art: "", album: "" };
  };

  const read = row => ({
    id: row.id,
    nickname: clip(row.nickname, 24),
    avatar: safeUrl(row.avatar_url),
    banner: safeUrl(row.banner_url),
    about: clip(row.about, 190),
    badges: words(row.badges, 8),
    song: row.song?.title ? row.song : null,
    since: Date.parse(row.since) || 0,
    honors: words(row.honors, 12),
    look: row.look ? looks.clean(row.look) : null
  });

  const fullOf = async ids => {
    if (!full) return null;
    const { data, error } = await client.rpc("people_of", { ids });
    if (!error) return data.map(read);
    if (error.code !== "PGRST202") throw error;
    full = false;
    return null;
  };

  const ask = async ids => {
    const rows = await fullOf(ids);
    if (rows) return rows;
    const { data, error } = await client.rpc("looks_of", { ids });
    if (error) throw error;
    return data.map(row => ({ id: row.id, look: looks.clean(row.look) }));
  };

  const load = async people => {
    const fresh = people.filter(p => ID.test(p?.id) && p.id !== me?.id && known.get(p.id)?.at !== (p.looked || 0));
    if (!fresh.length || !client) return false;
    fresh.forEach(p => known.set(p.id, { ...known.get(p.id), at: p.looked || 0 }));
    try {
      const rows = new Map((await ask(fresh.map(p => p.id))).map(row => [row.id, row]));
      fresh.forEach(p => { if (known.has(p.id)) known.get(p.id).person = rows.get(p.id) || { look: null }; });
      return true;
    } catch (e) {
      console.warn("people", e.message);
      fresh.forEach(p => { if (known.has(p.id)) known.get(p.id).at = null; });
      return false;
    }
  };

  const own = () => ({ ...me, look: plus.active() ? me.look : null });
  const of = p => (p?.id && p.id === me?.id ? own() : { look: null, ...p, ...known.get(p?.id)?.person });
  const preview = () => ({ ...me, look: plus.active() ? me.look : draft && looks.clean(draft) });

  const touch = () => {
    me.looked = Date.now();
    events.emit("profile", me);
  };

  const find = async text => {
    const q = text.trim();
    if (!client || !me || q.length < 2) return [];
    const safe = q.replace(/[%_\\]/g, "\\$&");
    const ask = (pattern, n) => client.from("profiles").select("id, nickname, avatar_url").ilike("nickname", pattern).neq("id", me.id).limit(n);
    const answers = await Promise.all([ask(safe, 1), ask(`${safe}%`, 8), ask(`%${safe}%`, 8)]);
    const broken = answers.find(a => a.error);
    if (broken) throw broken.error;
    const rows = answers.flatMap(a => a.data).map(p => [p.id, { id: p.id, nickname: p.nickname, avatar: p.avatar_url, looked: known.get(p.id)?.at }]);
    return [...new Map(rows).values()].slice(0, 8);
  };

  const loadLook = async who => {
    const { data, error } = await client.from("looks").select("look").eq("id", who).limit(1);
    if (error) throw error;
    return looks.clean(data[0]?.look);
  };

  const profileOf = async id => {
    const row = (await fullOf([id]))?.[0];
    if (row) return row;
    const { data, error } = await client.from("profiles").select("nickname, avatar_url").eq("id", id).single();
    if (error) throw error;
    return read({ id, ...data });
  };

  const enter = async (api, user) => {
    client = api;
    [photos, looks.files] = ["avatars", "avatars-plus"].map(bucket => client.storage.from(bucket).getPublicUrl("x").data.publicUrl.slice(0, -2));
    const [profile, look] = await Promise.all([profileOf(user.id), loadLook(user.id).catch(e => { console.warn("look", e.message); return null; })]);
    return { ...profile, email: user.email, look, looked: Date.now() };
  };
  const settle = person => { me = person; draft = null; };
  const leave = () => { me = null; draft = null; };

  const reload = async () => {
    const who = me;
    if (!who) return;
    const row = await profileOf(who.id);
    if (me !== who) return;
    const { look, ...rest } = row;
    Object.assign(me, rest);
    touch();
  };

  const renew = async () => {
    if (full || !me) return;
    const { error } = await client.rpc("people_of", { ids: [me.id] });
    if (error) return;
    full = true;
    known.clear();
    await reload();
  };

  const save = async change => {
    const row = Object.fromEntries(Object.entries(change).map(([k, v]) => [COLUMNS[k] || k, COLUMNS[k] ? v || null : v]));
    const { error } = await client.from("profiles").update({ ...row, updated_at: new Date().toISOString() }).eq("id", me.id);
    if (error) throw error;
    Object.assign(me, change);
    touch();
  };

  const saveLook = async change => {
    const look = looks.clean({ ...(me.look || await loadLook(me.id)), ...change });
    const { error } = await client.from("looks").upsert({ id: me.id, look, updated_at: new Date().toISOString() });
    if (error) throw error;
    me.look = look;
    touch();
  };

  const choose = async change => {
    if (plus.active()) { await saveLook(change); return true; }
    draft = { ...draft, ...change };
    return false;
  };

  const put = async (kind, { still, moving }) => {
    const v = Date.now();
    const send = async (bucket, name, blob) => {
      const store = client.storage.from(bucket);
      const { error } = await store.upload(`${me.id}/${name}`, blob, { upsert: true, contentType: blob.type, cacheControl: "31536000" });
      if (error) throw error;
      return `${store.getPublicUrl(`${me.id}/${name}`).data.publicUrl}?v=${v}`;
    };
    const url = kind === "mark" ? "" : await send("avatars", `${kind}.jpg`, still);
    const live = kind === "mark" ? moving || still : moving;
    if (live) await send("avatars-plus", `${kind}.webp`, live);
    if (url) await save({ [kind]: url });
    const [type, version] = VERSIONS[kind];
    if (live || (kind === "banner" && plus.active())) await saveLook({ [type]: live ? "webp" : "", [version]: v, ...(kind === "banner" ? { scene: "" } : {}) });
  };

  const drop = async kind => {
    if (kind !== "mark") await save({ [kind]: "" });
    if (plus.active()) await saveLook({ [VERSIONS[kind][0]]: "" });
    await Promise.all([["avatars", `${kind}.jpg`], ["avatars-plus", `${kind}.webp`]].map(([bucket, name]) => client.storage.from(bucket).remove([`${me.id}/${name}`])));
  };

  const photo = (p, kind) => {
    const url = safeUrl(p[kind]);
    return photos && url.startsWith(`${photos}/${p.id}/`) ? url : "";
  };
  const movingOf = (p, kind) => {
    const [type, version] = VERSIONS[kind];
    const newest = p.look?.[type] && p[kind] && p.look[version] >= versionOf(p[kind]);
    return newest ? looks.fileOf(p.id, kind, p.look[type], p.look[version]) : "";
  };

  events.on("plus", () => {
    if (!me) return;
    const chosen = plus.active() ? draft : null;
    draft = null;
    if (chosen) saveLook(chosen).catch(e => console.warn("look", e.message));
    else reload().catch(e => console.warn("profile", e.message));
  });

  return { clip, safeUrl, explain, pack, unpack, songOf, load, find, of, own, preview, enter, settle, leave, reload, renew, save, choose, put, drop, photo, movingOf, get me() { return me; }, get full() { return full; }, looked: id => known.get(id)?.at };
})();
