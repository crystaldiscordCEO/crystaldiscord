"use strict";

Crystal.uploads = (() => {
  const { ui, lib, player, plus, people, registry, events, artists } = Crystal;
  const { esc, toast } = ui;
  const PAGE = "uploads";
  const ID = "crystalfy";
  const HEAVY = 20 * 1048576;
  const ROOM = 100 * 1048576;
  const MOST = 20;
  const SHORTEST = 10;
  const LONGEST = 1200;
  const HEARD = 30;
  const NEAR = 4;
  const COVER = 480;
  const FILE = /\/tracks\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.(?:mp3|m4a)$/;
  const KINDS = { mp3: "audio/mpeg", m4a: "audio/mp4" };
  const UP = '<svg viewBox="0 0 24 24"><path d="M11 16V7.8L7.9 10.9 6.5 9.5 12 4l5.5 5.5-1.4 1.4L13 7.8V16zM5 18h14v2H5z"/></svg>';
  const BIN = '<svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4zM6 9h12l-1 12H7z"/></svg>';
  const PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
  const REASONS = { rights: "Это чужая музыка", bad: "Оскорбления или жестокость", spam: "Спам или шум вместо песни" };
  const TROUBLES = {
    signin: "Сначала войди в аккаунт",
    plus: "Загрузка треков работает с Crystalfy Plus",
    track: "Проверь название и длину трека",
    many: "Уже загружено 20 треков, удали один, чтобы добавить новый",
    full: "Твои 100 МБ закончились, удали старый трек",
    space: "На сервере кончилось место, попробуй позже",
    banned: "Загрузка закрыта: три твоих трека сняты по жалобам",
    kind: "Подойдет только MP3 или M4A, их играют все устройства",
    heavy: "Файл больше 20 МБ, сохрани его как MP3",
    long: "Трек должен длиться от 10 секунд до 20 минут",
    broken: "Этот файл не открылся, попробуй сохранить его заново",
    stopped: "Загрузка отменена"
  };

  let root = null;
  let sort = "new";
  let shelf = [];
  let mine = null;
  let reported = [];
  let current = null;

  const explain = e => TROUBLES[e?.message] || "Не получилось, проверь интернет и попробуй еще раз";
  const base = () => window.CRYSTALFY_CONFIG.supabaseUrl;
  const here = () => Crystal.state.view === "page" && Crystal.state.param === PAGE;
  const pathOf = (t, kind = t.kind) => `${t.owner}/${t.id}.${kind}`;
  const linkOf = (t, kind) => `${base()}/storage/v1/object/public/tracks/${pathOf(t, kind)}`;
  const idOf = track => {
    const src = track?.src || "";
    const [, owner, id] = src.startsWith(base()) && FILE.exec(src) || [];
    return id ? { owner, id } : null;
  };
  const toTrack = t => ({
    id: `cf_${t.id}`,
    title: t.title,
    artist: t.artist,
    art: t.art ? linkOf(t, "jpg") : "",
    duration: t.seconds,
    src: linkOf(t),
    source: ID,
    provider: ID
  });

  const open = async (name, args = {}) => {
    const key = window.CRYSTALFY_CONFIG.supabaseKey;
    const r = await fetch(`${base()}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: JSON.stringify(args), signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw new Error(`Crystalfy ответил ${r.status}`);
    return r.json();
  };
  const call = async (name, args) => {
    if (!Crystal.account) throw new Error("signin");
    const { data, error } = await Crystal.account.client.rpc(name, args);
    if (error) throw error;
    return data;
  };
  const files = () => Crystal.account.client.storage.from("tracks");
  const wipe = async t => {
    const { error } = await files().remove(["mp3", "m4a", "jpg"].map(kind => pathOf(t, kind)));
    if (error) throw error;
  };

  const textOf = (bytes, coding) => new TextDecoder(["windows-1251", "utf-16", "utf-16be", "utf-8"][coding] || "utf-8").decode(bytes).split("\0")[0].trim();
  const tagsOf = bytes => {
    const tags = {};
    if (String.fromCharCode(...bytes.subarray(0, 3)) !== "ID3" || bytes[3] < 3) return tags;
    const seven = at => bytes[at] << 21 | bytes[at + 1] << 14 | bytes[at + 2] << 7 | bytes[at + 3];
    const whole = at => (bytes[at] << 24 | bytes[at + 1] << 16 | bytes[at + 2] << 8 | bytes[at + 3]) >>> 0;
    const end = Math.min(bytes.length, 10 + seven(6));
    let at = 10;
    while (at + 10 < end && bytes[at]) {
      const name = String.fromCharCode(...bytes.subarray(at, at + 4));
      const size = bytes[3] === 4 ? seven(at + 4) : whole(at + 4);
      const field = { TIT2: "title", TPE1: "artist" }[name];
      if (field && at + 10 + size <= end) tags[field] = textOf(bytes.subarray(at + 11, at + 10 + size), bytes[at + 10]);
      at += 10 + size;
    }
    return tags;
  };
  const kindOf = bytes => {
    if (String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp") return "m4a";
    if (String.fromCharCode(...bytes.subarray(0, 3)) === "ID3") return "mp3";
    return bytes[0] === 0xff && (bytes[1] & 0xe6) === 0xe2 ? "mp3" : null;
  };
  const lengthOf = file => new Promise((resolve, reject) => {
    const sound = new Audio();
    const url = URL.createObjectURL(file);
    const end = (finish, value) => { clearTimeout(timer); URL.revokeObjectURL(url); finish(value); };
    const timer = setTimeout(() => end(reject, new Error("broken")), 15000);
    sound.preload = "metadata";
    sound.onloadedmetadata = () => end(resolve, sound.duration);
    sound.onerror = () => end(reject, new Error("broken"));
    sound.src = url;
  });

  const inspect = async file => {
    if (file.size > HEAVY) throw new Error("heavy");
    const bytes = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
    const kind = kindOf(bytes);
    if (!kind) throw new Error("kind");
    const seconds = Math.round(await lengthOf(new Blob([file], { type: KINDS[kind] })));
    if (!(seconds >= SHORTEST && seconds <= LONGEST)) throw new Error("long");
    const tags = tagsOf(bytes);
    const name = file.name.replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
    return { file, kind, seconds, name, artist: tags.artist || "", title: (tags.title || name).slice(0, 120) };
  };

  const knownSong = async (song, title) => {
    if (people.own().honors?.includes("artist") || !registry.search.has("deezer")) return null;
    const { norm } = artists;
    const words = new Set(norm(`${song.artist} ${song.name} ${song.title} ${title}`).split(" "));
    const asks = new Set([`${song.artist} ${song.title}`.trim(), song.name, title]);
    const lists = await Promise.all([...asks].map(q => lib.searchIn("deezer", q).catch(() => [])));
    return lists.flat().find(t => {
      const name = norm(`${artists.lead(t.artist)} ${t.title.replace(/[([].*?[)\]]/g, "")}`).split(" ");
      return Math.abs((t.full || 0) - song.seconds) <= NEAR && name.every(w => words.has(w));
    }) || null;
  };

  const send = async (path, blob, type, job, onPart) => {
    const { data } = await Crystal.account.client.auth.getSession();
    if (job.stopped) throw new Error("stopped");
    await new Promise((resolve, reject) => {
      const ask = new XMLHttpRequest();
      job.stop = () => ask.abort();
      ask.open("POST", `${base()}/storage/v1/object/tracks/${path}`);
      ask.setRequestHeader("apikey", window.CRYSTALFY_CONFIG.supabaseKey);
      ask.setRequestHeader("Authorization", `Bearer ${data.session?.access_token}`);
      ask.setRequestHeader("Content-Type", type);
      ask.setRequestHeader("Cache-Control", "max-age=31536000");
      ask.upload.onprogress = e => onPart?.(e.loaded / e.total);
      ask.onload = () => (ask.status < 300 ? resolve() : reject(new Error(`upload ${ask.status}`)));
      ask.onerror = () => reject(new Error("upload"));
      ask.onabort = () => reject(new Error("stopped"));
      ask.send(blob);
    });
  };

  const publish = async (song, title, cover, job, onPart) => {
    const id = await call("track_start", { name: title, file_kind: song.kind, long: song.seconds });
    const t = { id, owner: Crystal.account.id, kind: song.kind };
    try {
      if (cover) await send(pathOf(t, "jpg"), cover, "image/jpeg", job);
      await send(pathOf(t), song.file, KINDS[song.kind], job, onPart);
      return await call("track_done", { which: id });
    } catch (e) {
      await wipe(t).then(() => call("track_drop", { which: id })).catch(x => console.warn("uploads", x.message));
      throw e;
    }
  };

  const chooser = document.createElement("input");
  chooser.type = "file";
  chooser.accept = ".mp3,.m4a,audio/mpeg,audio/mp4,audio/x-m4a";
  chooser.hidden = true;
  document.body.append(chooser);

  const begin = () => {
    if (!Crystal.account) {
      toast(TROUBLES.signin);
      ui.navigate("page", "account");
      return;
    }
    if (!plus.need("uploads")) return;
    chooser.value = "";
    chooser.click();
  };

  const form = song => {
    let cover = null;
    let job = null;
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.innerHTML = `<form class="modal-card glass pl-edit up-form" role="dialog" aria-modal="true" aria-label="Новый трек">
      <button type="button" class="pl-photo" data-photo title="Выбрать картинку"><i style="background:${lib.coverFor(song.title).css}"></i><span>${UP}Выбрать обложку</span></button>
      <div class="pl-fields"><h2>Новый трек</h2>
        <input class="field" maxlength="120" required placeholder="Название трека" value="${esc(song.title)}" aria-label="Название трека">
        <p class="hint">Артист: <bdi translate="no">${esc(people.me.nickname)}</bdi></p>
        <label class="up-own"><input type="checkbox" required><span>Это моя музыка, или автор разрешил мне ее выложить</span></label>
        <p class="hint">Трек услышат все в Crystalfy. Чужие песни снимаем по жалобе, после трех загрузка закрывается.</p>
        <div class="up-line" role="progressbar" aria-label="Загрузка" aria-valuemin="0" aria-valuemax="100" hidden><i></i></div>
        <div class="pl-buttons"><button type="button" class="btn ghost" data-x>Отмена</button><button class="btn" data-go>Выложить</button></div></div>
      <input type="file" accept="image/*" hidden></form>`;
    document.body.append(modal);
    const find = s => modal.querySelector(s);
    const [title, picture, line, go] = [".field", "[type=file]", ".up-line", "[data-go]"].map(find);
    const close = () => {
      if (job) { job.stopped = true; job.stop?.(); }
      modal.remove();
      document.removeEventListener("keydown", onKey, true);
    };
    const onKey = e => { if (e.code === "Escape") { e.stopPropagation(); e.preventDefault(); close(); } };
    const show = part => {
      const percent = Math.round(part * 100);
      line.firstElementChild.style.width = `${percent}%`;
      line.setAttribute("aria-valuenow", percent);
    };
    document.addEventListener("keydown", onKey, true);
    picture.onchange = async () => {
      if (!picture.files[0]) return;
      try {
        const url = await Crystal.myPlaylists.squareImage(picture.files[0], { size: COVER, type: "image/jpeg" });
        cover = await (await fetch(url)).blob();
        find(".pl-photo i").style.background = lib.artCss(url);
        find(".pl-photo").classList.add("has");
      } catch {
        toast("Не получилось открыть картинку");
      }
    };
    modal.addEventListener("click", e => {
      if (e.target.closest("[data-x]") || e.target === modal && !job) close();
      else if (e.target.closest("[data-photo]") && !job) picture.click();
    });
    find("form").onsubmit = async e => {
      e.preventDefault();
      const name = title.value.trim();
      if (job || !name) return;
      job = {};
      go.disabled = title.disabled = true;
      line.hidden = false;
      show(0);
      try {
        const twin = await knownSong(song, name);
        if (job.stopped) return;
        if (twin) {
          toast(`Похоже на «${twin.title}», ${twin.artist}. Чужие песни загружать нельзя. Если это твоя песня, попроси у команды значок музыканта`);
          return;
        }
        const made = await publish(song, name, cover, job, show);
        job = null;
        close();
        toast(`«${made.title}» уже в Crystalfy`);
        refresh();
      } catch (x) {
        if (x.message === "plus") plus.refresh().catch(() => {});
        toast(explain(x));
      } finally {
        job = null;
        go.disabled = title.disabled = false;
        line.hidden = true;
      }
    };
    title.focus();
  };

  chooser.addEventListener("change", async () => {
    const [file] = chooser.files;
    if (!file) return;
    try { form(await inspect(file)); } catch (e) { toast(TROUBLES[e.message] || TROUBLES.broken); }
  });

  const STATES = { waiting: "Не догрузился, удали и попробуй снова", hidden: "Скрыт по жалобам, команда проверит", removed: "Снят по жалобам" };
  const size = bytes => (bytes / 1048576).toFixed(bytes && bytes < 10485760 ? 1 : 0);
  const row = (t, note, buttons) => {
    const track = lib.makeTrack(toTrack(t));
    return `<div class="up-row"><button class="up-play" data-up-play="${t.id}" title="Слушать" ${["live", "hidden"].includes(t.state) ? "" : "disabled"}><span class="cover" style="background:${esc(track.cover.row)}"></span>${PLAY}</button>
      <span class="up-name"><b translate="no">${esc(t.title)}</b><small>${note}</small></span>${buttons}</div>`;
  };
  const own = t => row(t, STATES[t.state] || `Слушали: ${t.plays}`, t.state === "removed" ? "" : `<button class="icon" data-up-drop="${t.id}" title="Удалить трек">${BIN}</button>`);
  const guilty = t => row(t, `<bdi translate="no">${esc(t.artist)}</bdi> · <span>Жалоб: ${t.reports}</span> · ${t.why.map(w => `<span>${REASONS[w]}</span>`).join(", ")}`,
    `<button class="btn ghost" data-up-keep="${t.id}">Оставить</button><button class="btn" data-up-ban="${t.id}">Снять</button>`);

  const paint = () => {
    if (!root?.isConnected) return;
    const left = mine?.tracks.filter(t => t.state !== "removed").length || 0;
    const songs = shelf.map(toTrack).map(lib.makeTrack);
    ui.setList(songs, ID);
    root.innerHTML = `<h1>Музыка слушателей</h1><div class="sub">Свои треки сюда выкладывают люди с Crystalfy Plus, а слушают все</div>
      <button class="btn up-new" data-up-new>${UP}Загрузить свой трек${plus.active() ? "" : ` ${plus.tag}`}</button>
      <p class="hint">MP3 или M4A до 20 МБ. Трек появится в поиске под твоим ником.</p>
      ${reported.length ? `<h3>Жалобы</h3><div class="up-list">${reported.map(guilty).join("")}</div>` : ""}
      ${mine?.tracks.length ? `<div class="rec-head"><h3>Твои треки</h3><small>${left} из ${MOST} · ${size(mine.bytes)} из ${size(ROOM)} МБ</small></div><div class="up-list">${mine.tracks.map(own).join("")}</div>` : ""}
      <div class="rec-head"><h3>Слушать</h3><div class="seg"><button class="${sort === "new" ? "active" : ""}" data-up-sort="new">Новые</button><button class="${sort === "top" ? "active" : ""}" data-up-sort="top">Популярные</button></div></div>
      ${songs.length ? ui.trackTable(songs, "uploads", { source: ID }) : '<div class="empty"><b>Здесь пока тихо</b><br>Стань первым, кто выложит свой трек</div>'}`;
  };

  const refresh = async () => {
    const who = Crystal.account?.id;
    const wanted = sort;
    const [list, me] = await Promise.all([open("track_shelf", { sort: wanted }), who ? call("track_mine") : null].map(job => Promise.resolve(job).catch(e => { console.warn("uploads", e.message); return undefined; })));
    const cases = me?.keeper ? await call("track_reported").catch(() => []) : [];
    if (Crystal.account?.id !== who || wanted !== sort) return;
    if (list) shelf = list;
    if (me !== undefined) mine = me;
    reported = cases;
    paint();
  };

  const act = async job => {
    try { await job(); } catch (e) { toast(explain(e)); }
    refresh();
  };
  const judge = (id, keep) => act(async () => {
    const t = reported.find(x => x.id === id);
    await call("track_judge", { which: id, keep });
    if (!keep) await wipe(t);
    toast(keep ? "Трек оставлен" : "Трек снят");
  });
  const drop = id => act(async () => {
    await wipe(mine.tracks.find(t => t.id === id));
    await call("track_drop", { which: id });
    toast("Трек удален");
  });

  document.addEventListener("click", e => {
    if (!here() || !root?.contains(e.target)) return;
    const on = name => e.target.closest(`[data-up-${name}]`);
    if (on("new")) { begin(); return; }
    const kind = on("sort");
    if (kind) { sort = kind.dataset.upSort; paint(); refresh(); return; }
    const play = on("play");
    if (play) {
      const t = [...(mine?.tracks || []), ...reported].find(x => x.id === play.dataset.upPlay);
      player.playList([lib.makeTrack(toTrack(t))], 0, { source: ID });
      return;
    }
    const [bin, keep, ban] = ["drop", "keep", "ban"].map(on);
    if (bin && ui.confirmInline(bin)) drop(bin.dataset.upDrop);
    if (keep) judge(keep.dataset.upKeep, true);
    if (ban && ui.confirmInline(ban, "Нажми еще раз, чтобы снять трек навсегда")) judge(ban.dataset.upBan, false);
  });

  const offer = (track, anchor) => {
    const file = idOf(track);
    if (!file || !Crystal.account || file.owner === Crystal.account.id) return [];
    const report = why => call("track_report", { which: file.id, reason: why }).then(() => toast("Спасибо, команда проверит трек"), e => toast(explain(e)));
    return [{ label: "Пожаловаться на трек", run: () => setTimeout(() => ui.popover(anchor, Object.entries(REASONS).map(([why, label]) => ({ label, run: () => report(why) })), "Что не так?")) }];
  };

  events.on("trackchange", t => {
    const file = idOf(t);
    current = file && { id: file.id, left: Math.min(HEARD, Math.floor(t.duration / 2) || HEARD) };
  });
  setInterval(() => {
    if (!current || Crystal.audio.paused || --current.left > 0) return;
    const { id } = current;
    current = null;
    if (Crystal.account) call("track_heard", { which: id }).catch(e => console.warn("uploads", e.message));
  }, 1000);

  registry.search.set(ID, {
    id: ID,
    name: "Crystalfy",
    short: "Crystalfy",
    color: "#8f8f8f",
    icon: '<svg viewBox="0 0 24 24"><path d="M7 3h10l5 6-10 12L2 9z"/></svg>',
    priority: 3,
    pure: true,
    search: async q => (await open("track_find", { words: q })).map(toTrack),
    more: async () => (await open("track_shelf", { sort: "top" })).map(toTrack)
  });

  registry.pages.set(PAGE, {
    title: "Музыка слушателей",
    icon: UP,
    render: el => {
      root = document.createElement("div");
      root.className = "up-page";
      el.append(root);
      paint();
    }
  });
  let shown = false;
  events.on("render", () => {
    if (here() && !shown) refresh();
    shown = here();
  });
  events.on("account", () => { mine = null; reported = []; if (here()) refresh(); });
  events.on("plus", () => { if (here()) paint(); });
  ui.addCommand({ title: "Загрузить свой трек", hint: "Crystalfy Plus", run: () => ui.navigate("page", PAGE) });

  plus.addFeature({
    id: "uploads",
    title: "Свои треки",
    text: "Выложи до двадцати своих песен. Они появятся в поиске под твоим ником, и слушать их смогут все.",
    picture: () => `<span class="up-pic">${UP}</span>`,
    open: () => ui.navigate("page", PAGE)
  });

  return { offer, tagsOf, kindOf, idOf };
})();
