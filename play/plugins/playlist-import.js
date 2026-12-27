Crystal.plugin({
  id: "playlist-import",
  name: "Перенос плейлистов",
  icon: "📥",
  description: "Переносит списки треков и поддерживаемые ссылки. Яндекс Музыка: копирование треков, CSV/TXT или ссылка на оригинальную коллекцию.",
  inspired: "Soundiiz и TuneMyMusic",
  tags: ["Поиск", "Удобство"],
  defaultEnabled: true,
  start(api) {
    const { esc } = api.ui;
    const SRC = {
      spotify: { name: "Spotify", color: "#1ed760", icon: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.6 14.4a.6.6 0 0 1-.9.2c-2.4-1.5-5.4-1.8-9-1a.6.6 0 1 1-.2-1.2c3.9-.9 7.3-.5 10 1.1.3.2.4.6.1.9zm1.2-2.7a.8.8 0 0 1-1 .3c-2.7-1.7-6.9-2.2-10.2-1.2a.8.8 0 1 1-.4-1.5c3.7-1.1 8.3-.6 11.4 1.4.3.2.4.7.2 1zm.1-2.8C14.6 9 9.3 8.8 6.2 9.7a.9.9 0 1 1-.5-1.8c3.5-1 9.3-.8 13.1 1.4a.9.9 0 0 1-.9 1.6z"/></svg>' },
      soundcloud: { name: "SoundCloud", color: "#ff5500", icon: '<svg viewBox="0 0 24 24"><path d="M2 15.5h1v-4H2zm2 1h1v-6H4zm2 0h1V9H6zm2 0h1V8.5H8zm2 0h1V7.5h-1zm2 0h7.5a3 3 0 0 0 0-6 3.4 3.4 0 0 0-1 .2A5 5 0 0 0 12 6.8z"/></svg>' },
      apple: { name: "Apple Music", color: "#fa2d48", icon: '<svg viewBox="0 0 24 24"><path d="M16.4 12.6c0-2.5 2-3.6 2.1-3.7-1.2-1.7-3-1.9-3.6-2-1.5-.2-3 .9-3.8.9-.8 0-2-.9-3.3-.8a4.9 4.9 0 0 0-4.1 2.5c-1.8 3.1-.5 7.6 1.2 10.1.8 1.2 1.8 2.6 3.1 2.5 1.3 0 1.7-.8 3.3-.8s2 .8 3.3.8c1.4 0 2.2-1.2 3-2.4a10 10 0 0 0 1.4-2.8c-.1 0-2.6-1-2.6-4.3zM14 5.2A3.9 3.9 0 0 0 14.9 2a4 4 0 0 0-2.6 1.4 3.7 3.7 0 0 0-.9 3.1c1 .1 2-.5 2.6-1.3z"/></svg>' },
      yandex: { name: "Яндекс Музыка", from: "Яндекс Музыки", color: "#fc3f1d", icon: '<svg viewBox="0 0 24 24"><path d="M12 1.5l2 6.6 6.2-3.1-3.2 6.2 6.5 2-6.5 1.8 3.3 5.9-6.3-3L12 23.5l-2-5.6-6.3 3L7 15 .5 13.2l6.5-2L3.8 5l6.2 3.1z"/></svg>' },
      text: { name: "Списком", color: "#888888", icon: '<svg viewBox="0 0 24 24"><path d="M3 5h14v2H3zm0 6h14v2H3zm0 6h9v2H3zm16-4 4 3-4 3z"/></svg>' }
    };

    let saved = api.storage.get("playlists", []);
    const objects = new Map();
    let saveTimer = 0;

    const write = () => {
      clearTimeout(saveTimer);
      saveTimer = 0;
      saved = saved.map(p => ({ ...p, tracks: (objects.get(p.id) || []).map(api.lib.packTrack) }));
      if (!api.storage.set("playlists", saved)) api.ui.toast("Не хватает места для плейлистов");
    };
    const persist = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(write, 800);
    };
    const settle = () => { if (saveTimer) write(); };
    api.on("flush", settle);

    const songKey = t => t.home || t.link || api.lib.trackKey(t);
    const isPart = p => p.total - (p.gone?.length || 0) > p.tracks.length;
    const without = (list, x) => list.toSpliced(list.lastIndexOf(x), list.includes(x) ? 1 : 0);
    const setGone = (id, change) => { saved = saved.map(p => p.id === id ? { ...p, gone: change(p.gone || []) } : p); };

    const refresh = id => {
      const p = saved.find(x => x.id === id);
      show(p);
      persist();
      api.ui.render();
    };

    const register = p => {
      const named = p.tracks.map((t, i) => ({ ...t, id: t.id || `im_${p.id}_${i}`, importId: p.id }));
      objects.set(p.id, api.lib.reuse(named, objects.get(p.id) || []));
      show(p);
    };

    const show = p => {
      const entry = {
        id: p.id,
        name: p.name,
        art: p.art || "",
        color: `linear-gradient(135deg, ${SRC[p.source]?.color || "#888"}, #111)`,
        icon: p.art ? null : SRC[p.source]?.icon,
        source: SRC[p.source]?.from || SRC[p.source]?.name,
        tracks: () => objects.get(p.id) || [],
        edit: patch => {
          saved = saved.map(x => x.id === p.id ? { ...x, ...patch, touched: true } : x);
          refresh(p.id);
        },
        add: t => {
          objects.get(p.id).push(api.lib.makeTrack({ ...api.lib.packTrack(t), importId: p.id }));
          refresh(p.id);
        },
        remove: (t, at) => {
          const back = Crystal.drop.out(t, at, () => objects.get(p.id), next => { objects.set(p.id, next); refresh(p.id); });
          if (!back) return null;
          const key = songKey(t);
          setGone(p.id, gone => [...gone, key]);
          return () => { setGone(p.id, gone => without(gone, key)); back(); };
        },
        onDelete: () => {
          saved = saved.filter(x => x.id !== p.id);
          objects.delete(p.id);
          Crystal.registry.playlists.delete(p.id);
          api.storage.set("playlists", saved);
          api.ui.toast(`Плейлист «${p.name}» удален`);
        }
      };
      if (Crystal.registry.playlists.has(p.id)) Crystal.registry.playlists.set(p.id, entry);
      else api.ui.addPlaylist(entry);
    };

    saved.forEach(register);
    api.storage.watch("playlists", next => {
      const left = new Set(next.map(p => p.id));
      saved.filter(p => !left.has(p.id)).forEach(p => { objects.delete(p.id); Crystal.registry.playlists.delete(p.id); });
      saved = next;
      saved.forEach(register);
    });
    api.on("matched", t => { if (t.importId) persist(); });

    const create = (name, source, tracks, art = "", extra = {}) => {
      if (!tracks.length) throw new Error("В плейлисте не нашлось треков");
      settle();
      const old = saved.find(p => (extra.from && p.from === extra.from) || p.id === extra.replaceId);
      if (old && extra.total > tracks.length && old.tracks.length + (old.gone?.length || 0) > tracks.length) {
        const fresh = new Set(tracks.map(t => t.link));
        tracks = [...tracks, ...old.tracks.filter(t => !fresh.has(t.home || t.link))];
      }
      const gone = extra.whole || !old?.tracks.length ? [] : old.gone || [];
      const all = tracks;
      let unwanted = gone;
      tracks = all.filter(t => {
        const left = without(unwanted, songKey(t));
        const wanted = left.length === unwanted.length;
        unwanted = left;
        return wanted;
      });
      const hidden = all.length - tracks.length;
      const before = new Map((old?.tracks || []).map((t, i) => [songKey(t), t.id || `im_${old.id}_${i}`]));
      const stamp = Date.now().toString(36) + "_" + Math.random().toString(36).slice(2,9);
      let count = 0;
      const keyOf = t => {
        const known = before.get(songKey(t));
        before.delete(songKey(t));
        return known || `im_${stamp}_${count++}`;
      };
      const p = {
        id: old?.id || "pl_" + stamp,
        name: old?.touched ? old.name : name || old?.name || "Плейлист",
        touched: old?.touched,
        source,
        art: old?.touched ? old.art : art || old?.art || tracks.find(t => t.art)?.art || "",
        from: extra.from || old?.from || "",
        total: extra.total || all.length, externalOnly: extra.externalOnly === true,
        gone,
        tracks: tracks.map(t => ({ needsMatch: !t.engine && !t.src, ...t, id: keyOf(t), source: t.source || source }))
      };
      saved = old ? saved.map(x => x === old ? p : x) : [...saved, p];
      if (!api.storage.set("playlists", saved)) api.ui.toast("Не хватает места, плейлист пропадет после перезапуска");
      register(p);
      api.ui.toast(p.externalOnly ? `Сохранена ссылка: «${p.name}». Треки не импортированы.` : `${old ? "Обновлено" : "Перенесено"}: «${p.name}», треков: ${p.tracks.length}`, "", hidden ? {
        label: `Вернуть убранные: ${hidden}`,
        run: () => create(name, source, all, art, { ...extra, whole: true })
      } : null);
      if (!isPart(p)) api.ui.navigate("playlist", p.id);
      return p;
    };

    const parseCsv = text => {
      const rows = [];
      let row = [];
      let cell = "";
      let q = false;
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (q) {
          if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
          else if (c === '"') q = false;
          else cell += c;
        } else if (c === '"') q = true;
        else if (c === "," || c === ";" && !text.slice(0, 400).includes(",")) { row.push(cell); cell = ""; }
        else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
        else cell += c;
      }
      if (cell || row.length) { row.push(cell); rows.push(row); }
      return rows.filter(r => r.some(x => x.trim()));
    };

    const pickCol = (head, names) => head.findIndex(h => names.includes(h.trim().toLowerCase()));


    const ymParse=raw=>Crystal.services?.yandexPlayback?.parse(raw)||null;
    const cleanLabel=s=>String(s||"").replace(/\s+/g," ").trim().slice(0,250);
    const ymTrack=(link,title="",artist="")=>({
      title:cleanLabel(title)||("Трек Яндекс Музыки #"+link.trackId),
      artist:cleanLabel(artist)||"Яндекс Музыка",album:"",
      link:link.url,ref:link.trackId,source:"yandex",provider:"yandex",needsMatch:false
    });
    const textTrack=line=>{
      const text=line.replace(/^\s*\d+[.)]\s*/,"").trim();
      const p=text.split(/\s+[-–—]\s+|\t/);
      return p.length>1?{artist:cleanLabel(p[0]),title:cleanLabel(p.slice(1).join(" - ")),album:""}:{artist:"",title:cleanLabel(text),album:""};
    };
    const ymRows=text=>{
      if(typeof text!=="string"||text.length>1_000_000)throw new Error("Список слишком большой: переноси частями");
      const tracks=[],seen=new Set();let collection=null;
      const add=t=>{if(!t.title)return;const key=t.link||"text:"+t.artist+"|"+t.title;if(seen.has(key))return;seen.add(key);tracks.push(t);};
      for(const row of text.split(/\r?\n/)){
        const line=row.trim();if(!line)continue;
        const urls=[...line.matchAll(/(?:https:\/\/)?music\.yandex\.[a-z]+\/[^\s<>"'|]+/gi)];
        let valid=0;
        for(const m of urls){
          const raw=m[0].replace(/[),.;]+$/,""),p=ymParse(raw);if(!p)continue;
          valid++;
          if(p.kind==="track"){
            const label=urls.length===1?line.slice(0,m.index).replace(/[|\t\s]+$/,"").trim():"";
            const fields=textTrack(label);add(ymTrack(p,fields.title,fields.artist));
          }else if(!collection)collection=p;
        }
        if(!valid&&!urls.length&&!/https?:\/\//i.test(line)&&!/^<iframe\b/i.test(line)){
          const p=textTrack(line);if(p.title)add({...p,artist:p.artist||"Неизвестный артист",source:"text",needsMatch:true});
        }
        if(tracks.length>2500)throw new Error("За один раз можно перенести до 2500 треков. Вставь оставшиеся позже с той же ссылкой плейлиста.");
      }
      return {tracks,collection};
    };
    const ymClipboard=(html,hint="")=>{
      let origin="";
      for(const row of String(hint).slice(0,20000).split(/\r?\n/)){const p=ymParse(row);if(p){origin=new URL(p.url).origin;break;}}
      if(typeof html!=="string"||html.length>2_000_000||(!origin&&!html.includes("music.yandex.")))return "";
      const verified=raw=>{try{return origin?new URL(raw,origin).href:raw;}catch{return "";}};
      // Parse only explicitly pasted HTML in an inert template. Do not mount
      // elements, execute scripts, load URLs or read the clipboard in background.
      const template=document.createElement("template");template.innerHTML=html;
      const rows=[],seen=new Set();
      for(const a of template.content.querySelectorAll("a[href]")){
        const p=ymParse(verified(a.getAttribute("href")));if(p?.kind!=="track"||seen.has(p.url))continue;
        seen.add(p.url);
        const title=cleanLabel(a.textContent||a.getAttribute("aria-label"));
        const parent=a.closest("li,tr,[role=row],[role=listitem]")||a.parentElement?.parentElement;
        let artist="";
        if(parent){for(const x of parent.querySelectorAll("a[href]")){try{const u=new URL(verified(x.getAttribute("href")));if(u.origin===new URL(p.url).origin&&/^\/artist\/\d+\/?$/.test(u.pathname)){artist=cleanLabel(x.textContent);if(artist)break;}}catch{}}}
        const label=[artist,title].filter(Boolean).join(" - ");
        rows.push((label?label+" | ":"")+p.url);
        if(rows.length>=2500)break;
      }
      return rows.join("\n");
    };
    function createYandexCopy(input,name=""){
      settle();
      const {tracks,collection}=ymRows(input);
      const from=collection?"ym-copy:"+collection.url:"";
      const old=from?saved.find(p=>p.from===from):null;
      if(tracks.length){
        // Re-importing a collection appends new rows, never replaces an existing
        // imported set with a single link or drops previously pasted songs.
        const combined=new Map(),existing=old&&!old.externalOnly?old.tracks:[];
        const previousByKey=new Map(existing.map(t=>[songKey(t),t]));
        const incoming=new Set(tracks.map(songKey));
        if(!existing.every(t=>incoming.has(songKey(t))))existing.forEach(t=>combined.set(songKey(t),t));
        tracks.forEach(t=>{const key=songKey(t),previous=previousByKey.get(key);if(previous&&t.source==="yandex"&&t.title===`Трек Яндекс Музыки #${t.ref}`){combined.set(key,{...t,title:previous.title,artist:previous.artist||t.artist});}else combined.set(key,t);});
        return create(name||old?.name||"Яндекс Музыка","yandex",[...combined.values()],"",{from,whole:old?.externalOnly===true,externalOnly:false});
      }
      if(collection){
        if(old){api.ui.navigate("playlist",old.id);api.ui.toast(old.externalOnly?"Открывается сохранённая ссылка. Треки нужно скопировать отдельно.":"Этот плейлист уже сохранён");return old;}
        return create(name||"Яндекс Музыка · ссылка","yandex",[{title:"Открыть оригинальный "+(collection.kind==="album"?"альбом":"плейлист"),artist:"Список треков не импортирован",link:collection.url,source:"yandex",provider:"yandex",needsMatch:false}],"",{from,externalOnly:true});
      }
      throw new Error("Яндекс не разрешает импорт по этой ссылке. Вставь скопированный список треков или CSV с официальными ссылками.");
    }
    function createFileRows(name,source,tracks){
      if(tracks.some(t=>t.source==="yandex")){
        const unique=new Map();tracks.forEach(t=>{if(t.title)unique.set(songKey(t),t.source==="yandex"?t:{...t,source:"text",needsMatch:true});});
        return create(name,"yandex",[...unique.values()]);
      }
      return create(name,source,tracks);
    }

    const fromTable = rows => {
      if(!Array.isArray(rows)||!rows[0]?.length)throw new Error("Файл списка пуст"); const head = rows[0].map(h => String(h||"").toLowerCase());
      const ti = pickCol(head, ["track name", "track_name", "title", "name", "song", "track", "song name", "название"]);
      const ai = pickCol(head, ["artist name(s)", "artist name", "artist", "artists", "artist_name", "исполнитель"]);
      const al = pickCol(head, ["album name", "album", "album_name", "альбом"]);
      const di = pickCol(head, ["duration (ms)", "track duration (ms)", "duration_ms"]);
      const tm = pickCol(head, ["time", "duration", "длительность"]);
      const im = pickCol(head, ["album image url", "artwork url", "image"]);
      const li=pickCol(head,["url","link","track url","track_url","track link","ссылка","ссылка на трек","yandex url","yandex_url"]);
      if (ti<0&&li<0) throw new Error("Не нашел колонку с названием или ссылкой на трек");
      return rows.slice(1).map(r => {
        const artists = String(ai >= 0 ? r[ai] || "" : "").split(/\s*[,;]\s*/).filter(Boolean);
        const time = tm >= 0 ? r[tm] : "";
        const secs = di >= 0 ? +r[di] / 1000 : /^\d+:\d+$/.test(time) ? +time.split(":")[0] * 60 + +time.split(":")[1] : +time || 0;
        const track={title:(r[ti]||"").trim(),artist:artists.slice(0,2).join(", ")||"Неизвестный артист",album:al>=0?r[al]||"":"",duration:secs||0,art:im>=0?r[im]||"":""};
        const link=li>=0?ymParse(r[li]):null;
        return link?.kind==="track"?{...track,...ymTrack(link,track.title,artists.slice(0,2).join(", ")),duration:track.duration,art:""}:track;
      }).filter(t => t.title);
    };

    const fromAppleXml = text => {
      const doc = new DOMParser().parseFromString(text, "application/xml");
      const dictToObj = dict => {
        const o = {};
        const kids = [...dict.children];
        for (let i = 0; i < kids.length; i += 2) {
          const k = kids[i]?.textContent;
          const v = kids[i + 1];
          if (!v) continue;
          o[k] = v.tagName === "dict" ? v : v.tagName === "array" ? v : v.tagName === "true" ? true : v.tagName === "false" ? false : v.textContent;
        }
        return o;
      };
      const root = dictToObj(doc.querySelector("plist > dict"));
      const tracksDict = root.Tracks ? dictToObj(root.Tracks) : {};
      const byId = {};
      Object.entries(tracksDict).forEach(([id, d]) => {
        const o = dictToObj(d);
        byId[id] = { title: o.Name || "", artist: o.Artist || o["Album Artist"] || "Неизвестный артист", album: o.Album || "", duration: (+o["Total Time"] || 0) / 1000 };
      });
      const lists = root.Playlists ? [...root.Playlists.children].map(dictToObj).filter(p => !p.Master && !p["Distinguished Kind"] && p["Playlist Items"]) : [];
      const pl = lists[lists.length - 1];
      const ids = pl ? [...pl["Playlist Items"].children].map(d => dictToObj(d)["Track ID"]) : Object.keys(byId);
      return { name: pl?.Name, tracks: ids.map(id => byId[id]).filter(t => t?.title) };
    };

    const decode = buf => {
      const b = new Uint8Array(buf);
      if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(buf);
      if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(buf);
      return new TextDecoder("utf-8").decode(buf);
    };

    const fromText = text => text.split(/\r?\n/).map(l => l.replace(/^\s*\d+[.)]\s*/, "").trim()).filter(Boolean).map(l => {
      const m = l.split(/\s+[-–—]\s+|\t/);
      return m.length > 1 ? { artist: m[0].trim(), title: m.slice(1).join(" - ").trim(), album: "" } : { artist: "", title: l, album: "" };
    }).map(t => ({ ...t, artist: t.artist || "Неизвестный артист" }));

    const importFile = async file => {
      const base = file.name.replace(/\.(csv|txt|xml)$/i, "");
      const text = decode(await file.arrayBuffer());
      if (/\.xml$/i.test(file.name) || text.trimStart().startsWith("<?xml")) {
        const r = fromAppleXml(text);
        return create(r.name || base, "apple", r.tracks);
      }
      if (/\.txt$/i.test(file.name) && text.split(/\r?\n/)[0].includes("\t")) {
        return createFileRows(base, "apple", fromTable(text.split(/\r?\n/).filter(Boolean).map(l => l.split("\t"))));
      }
      if (/\.csv$/i.test(file.name)) return createFileRows(base, "spotify", fromTable(parseCsv(text)));
      if (/music\.yandex\.[a-z]+\//i.test(text)) return createYandexCopy(text,base); return create(base, "text", fromText(text));
    };

    api.on("playlist-file", f => importFile(f).catch(e => api.ui.toast(e.message)));

    const pause = ms => new Promise(r => setTimeout(r, ms));

    const pool = async (items, size, work) => {
      const out = new Array(items.length);
      let at = 0;
      await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
        while (at < items.length) {
          const i = at++;
          out[i] = await work(items[i], i).catch(() => null);
        }
      }));
      return out;
    };

    const readBody = async (job, deadline) => {
      let timer;
      const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error("Источник не ответил вовремя"), { kind: "timeout" })), Math.max(1, deadline - performance.now()));
      });
      try { return await Promise.race([job, limit]); } finally { clearTimeout(timer); }
    };
    const getPage = async url => {
      const deadline = performance.now() + 15000;
      let r;
      for (let attempt = 0; attempt < 3; attempt++) {
        const remaining = deadline - performance.now();
        if (remaining <= 0) throw Object.assign(new Error("Источник не ответил вовремя"), { kind: "timeout" });
        r = await api.lib.netFetch(url, { timeoutMs: remaining });
        if ((r.status === 429 || r.status >= 500) && attempt < 2) {
          const delay = retryDelay(r.headers?.get?.("Retry-After"), attempt);
          if (delay <= 2000 && delay < deadline - performance.now()) { await pause(delay); continue; }
        }
        break;
      }
      return { ok: r.ok, status: r.status, url: r.finalUrl || url, html: await readBody(r.text(), deadline) };
    };

    const pageDoc = html => new DOMParser().parseFromString(html, "text/html");

    const cleanArtists = text => text.replace(/\u00a0/g, " ").split(/\s*,\s*/).filter(Boolean).slice(0, 2).join(", ");

    const biggest = list => [...(list || [])].sort((a, b) => (b.maxWidth || b.width || 0) - (a.maxWidth || a.width || 0))[0]?.url || "";

    const spotifyEntity = async (kind, id) => {
      const { html } = await getPage(`https://open.spotify.com/embed/${kind}/${id}`);
      const raw = pageDoc(html).getElementById("__NEXT_DATA__")?.textContent;
      return raw ? JSON.parse(raw).props?.pageProps?.state?.data?.entity || null : null;
    };

    const spotifyTrack = async id => {
      const e = await spotifyEntity("track", id);
      if (!e?.title) return null;
      return {
        title: e.title,
        artist: (e.artists || []).map(a => a.name).slice(0, 2).join(", ") || "Неизвестный артист",
        album: "",
        art: biggest(e.visualIdentity?.image),
        duration: (e.duration || 0) / 1000,
        link: `https://open.spotify.com/track/${id}`
      };
    };

    Crystal.services = Crystal.services || {};
    const topOf = async uri => ((await spotifyEntity("artist", uri.split(":").pop()))?.trackList || []).filter(t => t.title && t.uri);
    const spotifyMore = async track => {
      const id = track.link?.match(/track\/(\w+)/)?.[1];
      if (!id) return [];
      const first = (await spotifyEntity("track", id))?.artists || [];
      const own = (await Promise.all(first.slice(0, 2).map(a => topOf(a.uri).catch(() => [])))).flat();
      const guests = own.filter(t => /,/.test(t.subtitle || "")).sort(() => Math.random() - .5).slice(0, 4);
      const seen = new Set(first.map(a => a.uri));
      const near = (await Promise.all(guests.map(t => spotifyEntity("track", t.uri.split(":").pop()).catch(() => null)))).flatMap(e => e?.artists || []).filter(a => !seen.has(a.uri) && seen.add(a.uri)).slice(0, 4);
      const other = (await Promise.all(near.map(a => topOf(a.uri).catch(() => [])))).flatMap(list => list.slice(0, 4));
      const ids = [...new Set([...own.slice(0, 10), ...other].map(t => t.uri.split(":").pop()))].filter(x => x !== id).sort(() => Math.random() - .5).slice(0, 14);
      return (await pool(ids, 4, async x => ({ ...await spotifyTrack(x), id: "sp_" + x, needsMatch: true, source: "spotify", provider: "spotify" }))).filter(t => t.title);
    };
    Crystal.services.spotify = { track: spotifyTrack, more: spotifyMore };
    api.onDispose(() => { delete Crystal.services.spotify; });

    const spotifyTracks = async ids => {
      let done = 0;
      const list = await pool(ids, 6, async id => {
        const t = await spotifyTrack(id);
        done++;
        status(`Spotify: ${done} из ${ids.length}`, done / ids.length);
        return t;
      });
      return list;
    };

    const spotifyTotal = async (kind, id) => {
      const { html } = await getPage(`https://open.spotify.com/${kind}/${id}`);
      return +pageDoc(html).querySelector('meta[name="music:song_count"]')?.content || 0;
    };

    const importSpotify = async (kind, id) => {
      status("Читаю плейлист Spotify");
      const [e, known] = await Promise.all([spotifyEntity(kind, id), kind === "playlist" ? spotifyTotal(kind, id).catch(() => 0) : 0]);
      if (!e?.trackList?.length) throw new Error("Spotify не показывает этот плейлист: он закрыт или удален. Открой его в Spotify, нажми Ctrl+A, Ctrl+C и вставь список сюда");
      const art = biggest(e.coverArt?.sources) || biggest(e.visualIdentity?.image);
      const tracks = e.trackList.filter(t => t.title).map(t => ({
        title: t.title,
        artist: cleanArtists(t.subtitle || "") || "Неизвестный артист",
        album: kind === "album" ? e.name : "",
        art: kind === "album" ? art : "",
        duration: (t.duration || 0) / 1000,
        link: `https://open.spotify.com/track/${t.uri.split(":").pop()}`
      }));
      if (kind === "playlist") {
        const full = await spotifyTracks(tracks.map(t => t.link.split("/").pop()));
        full.forEach((t, i) => { if (t?.art) tracks[i].art = t.art; });
      }
      return create(e.name || e.title, "spotify", tracks, art, { from: `spotify:${kind}:${id}`, total: Math.max(known, tracks.length) });
    };

    const importSpotifyLinks = async ids => {
      const list = (await spotifyTracks(ids)).filter(Boolean);
      if (!list.length) throw new Error("Spotify не ответил, попробуй еще раз через минуту");
      const links = new Set(list.map(t => t.link));
      const partial = saved.find(p => p.source === "spotify" && isPart(p) && p.tracks.filter(t => links.has(t.home || t.link)).length > p.tracks.length * 0.8);
      const missed = ids.length - list.length;
      const p = create(partial?.name || "Любимое из Spotify", "spotify", list, partial?.art, partial ? { replaceId: partial.id, from: partial.from } : {});
      if (missed) api.ui.toast(`Не прочитались треков: ${missed}`);
      return p;
    };

    const importApple = async url => {
      status("Читаю страницу Apple Music");
      const page = await getPage(url);
      const raw = pageDoc(page.html).getElementById("serialized-server-data")?.textContent;
      const sections = raw ? JSON.parse(raw).data?.[0]?.data?.sections || [] : [];
      const head = sections.find(s => s.itemKind === "containerDetailHeaderLockup")?.items?.[0] || {};
      const image = art => (art?.dictionary?.url || "").replace("{w}x{h}bb.{f}", "600x600bb.jpg").replace("{w}x{h}{c}.{f}", "600x600bb.jpg").replace("{w}", "600").replace("{h}", "600").replace("{f}", "jpg");
      const cover = image(head.artwork);
      const owner = (head.subtitleLinks || []).map(l => l.title).filter(Boolean).slice(0, 2).join(", ");
      const isAlbum = /\/album\//.test(url);
      const tracks = sections.filter(s => s.itemKind === "trackLockup").flatMap(s => s.items || []).filter(t => t.title).map(t => ({
        title: t.title,
        artist: t.artistName || (t.subtitleLinks || []).map(l => l.title).join(", ") || owner || "Неизвестный артист",
        album: isAlbum ? head.title || "" : t.tertiaryLinks?.[0]?.title || "",
        art: image(t.artwork) || (isAlbum ? cover : ""),
        duration: (t.duration || 0) / 1000,
        link: t.contentDescriptor?.url || ""
      }));
      if (!tracks.length) throw new Error("Apple Music не показывает этот плейлист. Открой к нему доступ: «Поделиться», затем «Скопировать ссылку»");
      return create(head.title, "apple", tracks, cover, { from: page.url.split("?")[0], total: Math.max(head.trackCount || 0, tracks.length) });
    };

    const importSoundCloud = async url => {
      const sc = Crystal.services?.soundcloud;
      if (!sc) throw new Error("Включи плагин SoundCloud, без него треки не заиграют");
      if (/\/you\//.test(url)) throw new Error("Эту страницу видишь только ты. Открой в SoundCloud свой профиль и скопируй его адрес, лайки заберу по нему");
      status("Читаю SoundCloud");
      const page = await getPage(url);
      const raw = /__sc_hydration\s*=\s*(\[.*?\]);<\/script>/s.exec(page.html)?.[1];
      const data = Object.fromEntries((raw ? JSON.parse(raw) : []).map(h => [h.hydratable, h.data]));
      const real = page.url.split("?")[0].replace(/\/$/, "");
      const parts = new URL(real).pathname.split("/").filter(Boolean);
      const list = data.playlist || data.systemPlaylist;
      let target = real;
      let name = list?.title || data.sound?.title;
      let art = list?.artwork_url || "";
      let total = list?.track_count || 0;
      if (data.user && (parts.length === 1 || parts[1] === "likes")) {
        target = `https://api.soundcloud.com/users/${data.user.id}/favorites`;
        name = `Лайки ${data.user.username}`;
        art = data.user.avatar_url || "";
      } else if (data.user && parts[1] === "tracks") {
        target = `https://api.soundcloud.com/users/${data.user.id}/tracks`;
        name = data.user.username;
        art = data.user.avatar_url || "";
      } else if (!list && !data.sound) {
        throw new Error("SoundCloud не показывает этот плейлист: он закрыт или удален");
      }
      const tracks = await sc.collect(target, { total, onProgress: n => status(total ? `SoundCloud: ${n} из ${total}` : `SoundCloud: нашел треков ${n}`, total ? n / total : 0) });
      if (!tracks.length) throw new Error(target.includes("/favorites") ? "В этом профиле нет открытых лайков" : "SoundCloud не отдал треки из этого плейлиста");
      return create(name, "soundcloud", tracks, art.replace("-large", "-t500x500"), { from: real, total: Math.max(total, tracks.length) });
    };

    const YANDEX = /music\.yandex\.[a-z]{2,3}\//i;
    const LINK = /https?:\/\/[^\s<>"]+/g;

    const serviceOf = text => {
      if (/spotify\.(com|link)|spotify:(playlist|album|track):/i.test(text)) return "spotify";
      if (/soundcloud\.com/i.test(text)) return "soundcloud";
      if (/music\.apple\.com/i.test(text)) return "apple";
      if (YANDEX.test(text)) return "yandex";
      return text.trim() ? "text" : "";
    };

    const importAny = async (input, name = "") => {
      let text = input.trim();
      if (!text) throw new Error("Вставь ссылку на плейлист");
      const service = serviceOf(text);
      const first = (text.match(LINK) || [])[0] || (/^[\w.]*((spotify|soundcloud|apple)\.com|yandex\.[a-z]{2,3})\//i.test(text) ? "https://" + text.split(/\s/)[0] : "");
      if (service === "spotify") {
        if (/spotify\.link/i.test(first)) {
          const page = await getPage(first);
          text = page.url + " " + (/https:\/\/open\.spotify\.com\/(?:playlist|album)\/[A-Za-z0-9]+/.exec(page.html)?.[0] || "");
        }
        const list = /(playlist|album)[/:]([A-Za-z0-9]{16,})/.exec(text);
        if (list) return importSpotify(list[1], list[2]);
        const ids = [...new Set([...text.matchAll(/track[/:]([A-Za-z0-9]{16,})/g)].map(m => m[1]))];
        if (ids.length) return importSpotifyLinks(ids);
        if (/collection/.test(text)) throw new Error("Любимое видно только тебе. Открой его в Spotify на компьютере, нажми Ctrl+A, Ctrl+C и вставь сюда");
        throw new Error("Нужна ссылка на плейлист или альбом Spotify");
      }
      if (service === "soundcloud") {
        const link = first.replace("//m.soundcloud.com", "//soundcloud.com").replace("//www.soundcloud.com", "//soundcloud.com");
        return importSoundCloud(link);
      }
      if (service === "apple") {
        if (/\/library\//.test(first)) throw new Error("Это личная медиатека. Нажми у плейлиста «Поделиться», затем «Скопировать ссылку»");
        if (!/\/(playlist|album)\//.test(first)) throw new Error("Нужна ссылка на плейлист или альбом Apple Music");
        return importApple(first);
      }
      if (service === "yandex") return createYandexCopy(text,name);
      if (first) throw new Error("Понимаю ссылки Spotify, SoundCloud, Apple Music и Яндекс Музыки");
      return create(name || Crystal.lang.say("Мой плейлист"), "text", fromText(text));
    };

    let status = () => {};
    let note = null;
    let draft = "";
    let busy = false;

    const run = async (text, name) => {
      if (busy) return;
      busy = true;
      note = null;
      status("Открываю ссылку");
      try {
        const p = await importAny(text, name);
        draft = "";
        if (isPart(p)) {
          note = `«${p.name}» уже в плейлистах, но там ${p.tracks.length} треков из ${p.total}: больше ${SRC[p.source]?.name || "сервис"} по ссылке не показывает.`;
          if (p.source === "spotify") note += " Чтобы добрать остальное, открой плейлист в Spotify на компьютере, нажми Ctrl+A, Ctrl+C и вставь сюда. Плейлист дополнится сам.";
          if (p.source === "apple") note += " Остальное можно забрать файлом: в приложении Apple Music на компьютере выбери Файл, Медиатека, Экспортировать плейлист.";
          api.ui.navigate("page", "import");
        }
      } catch (e) {
        note = e.message;
        api.ui.toast(e.message);
      }
      busy = false;
      status(note || "");
    };

    const how = (id, text) => `<div class="imp-how"><span class="imp-ico" style="background:${SRC[id].color}">${SRC[id].icon}</span><div><b>${SRC[id].name}</b><p>${text}</p></div></div>`;

    api.ui.css(`
      .imp-box { position: relative; padding: 22px; border-radius: 24px; background: var(--surface); border: 1px solid var(--line); display: flex; flex-direction: column; gap: 14px; margin-bottom: 26px; }
      .imp-line { display: flex; gap: 12px; align-items: flex-start; }
      .imp-line textarea { flex: 1; min-height: 52px; max-height: 220px; resize: none; padding: 15px 16px; font: inherit; font-size: 15px; line-height: 22px; border-radius: 16px; }
      .imp-line .btn { height: 52px; padding: 0 24px; border-radius: 16px; }
      .imp-line .imp-ico { width: 52px; height: 52px; border-radius: 16px; flex: none; transition: background .25s; }
      .imp-line .imp-ico svg { width: 26px; height: 26px; }
      .imp-line .imp-ico.idle { background: var(--surface-2) !important; color: var(--muted) !important; }
      .imp-bar { height: 4px; border-radius: 4px; background: var(--surface-2); overflow: hidden; }
      .imp-bar i { display: block; height: 100%; width: 100%; transform-origin: left; background: var(--text); transition: transform .3s; }
      .imp-bar.wait i { transform: none !important; animation: imp-wait 1.2s infinite ease-in-out; }
      @keyframes imp-wait { from { translate: -100% 0; } to { translate: 100% 0; } }
      .imp-note { line-height: 1.5; font-size: 14px; }
      .imp-title { margin: 0 0 18px; }
      .imp-hows { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 22px; }
      .imp-how { display: flex; gap: 14px; }
      .imp-how .imp-ico { flex: none; }
      .imp-how p { margin: 4px 0 0; color: var(--muted); font-size: 13px; line-height: 1.55; }
      .imp-file { background: none; border: 0; padding: 0; font: inherit; color: var(--text); text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
    `);

    api.ui.addPage({
      id: "import",
      title: "Перенос плейлистов",
      icon: '<svg viewBox="0 0 24 24"><path d="M11 4h2v9l3.5-3.5 1.4 1.4L12 16.8l-5.9-5.9 1.4-1.4L11 13zM5 18h14v2H5z"/></svg>',
      render(view) {
        view.innerHTML = `<h1>Перенос плейлистов</h1><div class="sub">${Crystal.phone?.safari ? "Safari не дает читать плейлисты по ссылке. Перенеси их в Crystalfy на компьютере или Android, там открой «Облако», нажми «Сохранить файл», а здесь в том же разделе открой этот файл" : "Вставь ссылку, список треков или файл. Для воспроизведения применяются правила музыкальных сервисов."}</div>
          <div class="imp-box">
            <div class="imp-line">
              <span class="imp-ico idle"></span>
              <textarea class="field" rows="1" spellcheck="false" aria-label="Ссылка на плейлист" placeholder="Ссылка на плейлист, альбом или профиль"></textarea>
              <button class="btn" data-go>Перенести</button>
            </div>
            <input class="field" data-name placeholder="Название плейлиста" hidden>
            <div data-ym-import-help hidden><a class="chip" target="_blank" rel="noopener noreferrer" data-ym-open>Открыть плейлист на Яндексе ↗</a><p class="sub" style="font-size:12px;margin:6px 0 0">Выдели только строки треков на официальном сайте, скопируй и вставь после ссылки выше. Если скопировались ссылки, они сохранятся вместе с песнями.</p></div>
            <div class="imp-bar" hidden><i></i></div>
            <div class="imp-note" role="status" hidden></div>
          </div>
          <h2 class="imp-title">Где взять ссылку и как забрать лайки</h2>
          <div class="imp-hows">
            ${how("spotify", `Плейлист: «Поделиться», затем «Копировать ссылку». ${Crystal.phone?.any() ? "Любимые треки перенеси в Crystalfy на компьютере." : "Любимые треки: открой их в Spotify на компьютере, нажми Ctrl+A, Ctrl+C и вставь сюда."}`)}
            ${how("soundcloud", "Плейлист: скопируй его адрес. Лайки: вставь ссылку на свой профиль, заберу все открытые лайки. Играть будут сразу целиком.")}
            ${how("apple", "Плейлист: «Поделиться», затем «Скопировать ссылку». Любимые песни: добавь их в обычный плейлист и поделись им.")}
            ${how("yandex", "Ссылка на плейлист сохраняется как доступ к оригиналу. Чтобы перенести сами треки, скопируй выделенный список из Яндекс Музыки и вставь сюда, или загрузи CSV с названием, исполнителем и ссылкой (url). API каталога недоступен.")}
            ${how("text", 'Можно вставить и простой список строками «Артист - Название» или <button class="imp-file" data-file>загрузить файл</button> .csv, .txt, .xml.')}
          </div>
          <input type="file" id="impFile" accept=".csv,.txt,.xml" hidden>`;
        const area = view.querySelector("textarea");
        const ico = view.querySelector(".imp-line .imp-ico");
        const go = view.querySelector("[data-go]");
        const title = view.querySelector("[data-name]");
        const bar = view.querySelector(".imp-bar");
        const text = view.querySelector(".imp-note");
        const sync = () => {
          draft = area.value;
          const id = serviceOf(draft);
          const src = SRC[id] || SRC.text;
          ico.classList.toggle("idle", !id);
          ico.style.background = src.color;
          ico.innerHTML = src.icon;
          title.hidden = !(id === "yandex" || (id === "text" && draft.includes("\n")));
          const help=view.querySelector("[data-ym-import-help]"),collection=ymParse(draft.split(/\r?\n/,1)[0]);
          help.hidden=!(collection&&collection.kind!=="track");
          if(!help.hidden)help.querySelector("[data-ym-open]").href=collection.url;
          area.style.height = "auto";
          area.style.height = Math.min(220, area.scrollHeight + 2) + "px";
        };
        status = (msg, part = 0) => {
          go.disabled = busy;
          text.hidden = !msg;
          text.textContent = msg;
          bar.hidden = !busy;
          bar.classList.toggle("wait", !part);
          bar.firstElementChild.style.transform = `scaleX(${Math.min(1, part)})`;
        };
        area.value = draft;
        sync();
        status(note || "");
        area.oninput = sync;
        area.onpaste = e => {
          const copied=ymClipboard(e.clipboardData?.getData("text/html")||"",area.value);
          if(copied){e.preventDefault();const before=area.value.slice(0,area.selectionStart),after=area.value.slice(area.selectionEnd);area.setRangeText((before&&!before.endsWith("\n")?"\n":"")+copied+(after&&!after.startsWith("\n")?"\n":""),area.selectionStart,area.selectionEnd,"end");sync();status("Ссылки из скопированного списка готовы. Нажми «Перенести».");}
        };
        area.onkeydown = e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); go.click(); } };
        go.onclick = () => run(area.value, title.value.trim());
        if (!Crystal.phone?.any()) area.focus();
        view.querySelector("[data-file]").onclick = () => view.querySelector("#impFile").click();
        view.querySelector("#impFile").onchange = e => { const f = e.target.files[0]; if (f) importFile(f).catch(err => api.ui.toast(err.message)); };
      }
    });

    const onPaste = e => {
      if (busy || e.target.closest?.("input, textarea, [contenteditable]")) return;
      const text = ymClipboard(e.clipboardData?.getData("text/html")||"") || e.clipboardData?.getData("text/plain") || "";
      if (!["spotify", "soundcloud", "apple", "yandex"].includes(serviceOf(text))) return;
      draft = text;
      api.ui.navigate("page", "import");
      if(serviceOf(text)!=="yandex")run(text);
    };
    document.addEventListener("paste", onPaste);
    api.onDispose(() => document.removeEventListener("paste", onPaste));

    api.ui.addCommand({ title: "Перенести плейлист", hint: "Spotify, SoundCloud, Apple, Яндекс", run: () => api.ui.navigate("page", "import") });
  }
});
