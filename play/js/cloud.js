"use strict";

Crystal.cloud = (() => {
  const { store, events, registry, ui, state: player } = Crystal;
  const { esc, toast } = ui;
  const { merge, same, keys } = Crystal.merge;
  const LIMIT = 2900000;
  const FREE_LIMIT = 1000000;
  const SOON = 12000;
  const LATER = 10 * 60000;
  const RETRY = [30000, 120000, 600000];
  const SLOW = new Set(["plugin.stats.data", "plugin.history.list", "plugin.taste.profile"]);
  const FREE = ["saved", "likedIds", "playlists", "plugin.playlist-import.playlists", "plugin.taste.profile", "plugin.wave.banned"];
  const watched = new Set(keys);
  const tight = new Set();
  const CLOUD = '<svg viewBox="0 0 24 24"><path d="M7 19a5 5 0 0 1-.6-10A6 6 0 0 1 18 8.5a5.3 5.3 0 0 1-.5 10.5zm5-9.5-4 4 1.4 1.4 1.6-1.6V17h2v-3.7l1.6 1.6 1.4-1.4z"/></svg>';

  let on = store.get("cloud.on", true);
  let status = { kind: "off", at: store.get("cloud.at", 0) };
  let copies = null;
  let running = null;
  let again = false;
  let timer = 0;
  let due = 0;
  let fails = 0;
  let quiet = false;
  let channel = null;
  let machine = "";
  let held = null;
  const parsed = new Map();

  const box = new Promise((ok, no) => {
    const open = indexedDB.open("crystalfy", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("cloud");
    open.onsuccess = () => ok(open.result);
    open.onerror = () => no(open.error);
  });
  box.catch(e => console.warn("cloud", e?.message));
  const disk = async (mode, job) => {
    const db = await box;
    return new Promise((ok, no) => {
      const act = db.transaction("cloud", mode);
      const ask = job(act.objectStore("cloud"));
      act.oncomplete = () => ok(ask.result);
      act.onabort = act.onerror = () => no(act.error);
    });
  };

  const pack = async data => {
    const zipped = await new Response(new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
    return new Promise((ok, no) => {
      const reader = new FileReader();
      reader.onload = () => ok(reader.result.slice(reader.result.indexOf(",") + 1));
      reader.onerror = () => no(reader.error);
      reader.readAsDataURL(new Blob([zipped]));
    });
  };
  const unpack = async text => {
    const bytes = Uint8Array.from(atob(text), c => c.charCodeAt(0));
    return JSON.parse(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
  };

  const pick = (data, list) => Object.fromEntries(list.filter(k => data?.[k] !== undefined).map(k => [k, data[k]]));
  const carried = () => (Crystal.plus.active() ? keys : FREE).filter(k => !tight.has(k));
  const markOf = (n, list) => `${n} ${list}`;

  const recall = async id => {
    if (held?.id === id) return held;
    try {
      const kept = await disk("readonly", s => s.get(id));
      const data = kept && await unpack(kept.content);
      const list = kept?.list || keys;
      held = kept ? { id, n: kept.n, data, base: { ...kept.old, ...pick(data, list) }, mark: markOf(kept.n, list) } : null;
    } catch { held = null; }
    return held;
  };
  const remember = async (id, { n, data, content }, list) => {
    const old = pick(held?.id === id ? held.base : null, keys.filter(k => !list.includes(k)));
    const mark = markOf(n, list);
    const fresh = held?.id !== id || held.mark !== mark;
    held = { id, n, data, base: { ...old, ...pick(data, list) }, mark };
    if (!fresh) return;
    const packed = content || await pack(data);
    await disk("readwrite", s => s.put({ n, content: packed, list, old }, id)).catch(e => console.warn("cloud", e?.message));
  };

  const forget = id => {
    held = null;
    return disk("readwrite", s => s.delete(id)).catch(e => console.warn("cloud", e?.message));
  };

  const read = (list = keys) => {
    events.emit("flush");
    const out = {};
    for (const k of list) {
      const raw = store.raw(k);
      if (raw === null) continue;
      if (parsed.get(k)?.raw !== raw) parsed.set(k, { raw, value: store.get(k) });
      out[k] = parsed.get(k).value;
    }
    return out;
  };

  const write = store.set;
  store.set = (k, v) => {
    const ok = write(k, v);
    if (ok && !quiet && watched.has(k) && ready()) plan(SLOW.has(k) ? LATER : SOON);
    return ok;
  };

  const apply = (next, mine) => {
    const changed = new Set();
    const full = [];
    quiet = true;
    Object.keys(next).filter(k => !same(next[k], mine[k])).forEach(k => {
      if (!write(k, next[k])) { full.push(k); return; }
      parsed.set(k, { raw: store.raw(k), value: next[k] });
      changed.add(k);
    });
    if (changed.size) events.emit("restored", changed);
    quiet = false;
    if (changed.size) ["home", "library", "playlist", "album", "themes"].includes(player.view) ? ui.render() : ui.renderSide();
    return full;
  };

  const linked = me => store.get("cloud.owner", me.id) === me.id;
  const ready = () => on && !!Crystal.account && linked(Crystal.account);
  const check = ({ data, error }) => { if (error) throw error; return data; };
  const rowsOf = (me, columns, more = q => q) => more(me.client.from("clouds").select(columns)).then(check);
  const newest = async me => (await rowsOf(me, "n", q => q.order("n", { ascending: false }).limit(1)))[0]?.n ?? null;
  const load = async (me, n) => {
    const content = (await rowsOf(me, "data", q => q.eq("n", n)))[0].data;
    return { n, content, data: await unpack(content) };
  };

  const show = (kind, more = {}) => {
    status = { ...status, ...more, kind };
    paintState();
    hint();
  };

  const songsIn = data => FREE.some(k => data?.[k]?.length);
  const count = data => `Песен: ${data.saved?.length || 0}, плейлистов: ${(data.playlists?.length || 0) + (data["plugin.playlist-import.playlists"]?.length || 0)}`;
  const device = () => machine || { ios: "iPhone", android: "Android" }[Crystal.phone?.platform] || "";

  const save = async (me, base, data) => {
    const content = await pack(data);
    if (content.length > (Crystal.plus.active() ? LIMIT : FREE_LIMIT)) throw new Error("big");
    const { data: n, error } = await me.client.rpc("cloud_save", { base, made_on: device(), content });
    if (error) throw error;
    return { n, data, content };
  };

  const turn = async () => {
    const me = Crystal.account;
    const newcomer = !store.get("cloud.owner", null);
    show("busy");
    for (let i = 0; i < 8; i++) {
      const known = await recall(me.id);
      const head = await newest(me);
      const theirs = head === null ? null : head === known?.n ? known : await load(me, head);
      if (!ready() || Crystal.account !== me) return;
      if (head === null && known) {
        await forget(me.id);
        toast("Облако выключено: копии удалили на другом устройстве");
        turnOn(false);
        return;
      }
      const list = carried();
      const base = known && pick(known.base, list);
      const mine = read(list);
      const next = merge(base, mine, pick(theirs?.data, list), { copy: !base && !newcomer });
      const full = apply(next, mine);
      full.forEach(k => tight.add(k));
      if (theirs) await remember(me.id, theirs, carried());
      if (full.length) continue;
      let made = { ...theirs, data: { ...theirs?.data, ...next } };
      if (head === null ? songsIn(next) : list.some(k => !same(next[k], theirs.data[k]))) {
        const sent = await save(me, head, made.data)
          .catch(e => { if (e.message !== "big" || Crystal.plus.active()) throw e; return save(me, head, next); })
          .catch(e => { if (e.message !== "moved") throw e; });
        if (!sent) continue;
        made = sent;
        copies = null;
        channel?.tell();
      }
      if (made.n) await remember(me.id, made, list);
      write("cloud.owner", me.id);
      if (newcomer && songsIn(theirs?.data)) toast(`Твоя медиатека здесь. ${count(next)}`);
      else if (newcomer && made.n) toast("Медиатека теперь в аккаунте и появится везде, где ты войдешь");
      const at = Date.now();
      write("cloud.at", at);
      fails = 0;
      show(tight.size ? "disk" : "ok", { at });
      loadCopies();
      return;
    }
    throw new Error("moved");
  };

  const sync = () => {
    if (running) { again = true; return running; }
    if (!ready()) { rest(); return Promise.resolve(); }
    clearTimeout(timer);
    timer = 0;
    running = turn().catch(e => {
      console.warn("cloud", e.message);
      if (e.message === "big") { show("big"); return; }
      show("wait");
      plan(RETRY[Math.min(fails++, RETRY.length - 1)]);
    }).finally(() => {
      running = null;
      if (!again) return;
      again = false;
      plan(500);
    });
    return running;
  };
  const plan = wait => {
    const at = Date.now() + wait;
    if (timer && due <= at) return;
    clearTimeout(timer);
    due = at;
    timer = setTimeout(() => { timer = 0; sync(); }, wait);
  };

  const rest = () => {
    clearTimeout(timer);
    timer = 0;
    show(!Crystal.account ? (store.raw("auth") ? "enter" : "guest") : !on ? "off" : !linked(Crystal.account) ? "other" : status.kind);
  };
  const connect = () => {
    const me = Crystal.account;
    if (channel?.owner === me.id) return;
    disconnect();
    const line = me.client.channel("cloud:" + me.id, { config: { broadcast: { self: false } } })
      .on("broadcast", { event: "saved" }, () => plan(700))
      .subscribe();
    channel = { owner: me.id, tell: () => line.send({ type: "broadcast", event: "saved", payload: {} }), off: () => me.client.removeChannel(line) };
  };
  const disconnect = () => { channel?.off(); channel = null; };

  const wake = () => {
    document.querySelector(".cloud-offer")?.remove();
    if (ready()) { connect(); sync(); return; }
    disconnect();
    copies = null;
    rest();
    const me = Crystal.account;
    if (!me) return;
    loadCopies();
    if (on && store.get("cloud.asked", "") !== me.id) offer(me);
  };

  const offer = me => {
    const card = document.createElement("div");
    card.className = "invite glass cloud-offer";
    card.innerHTML = '<div><b>Здесь песни другого аккаунта</b><span>Объединить их с твоей медиатекой?</span></div><button class="btn" data-yes>Объединить</button><button class="btn ghost" data-no>Нет</button>';
    card.onclick = e => {
      if (!e.target.closest("button")) return;
      card.remove();
      write("cloud.asked", me.id);
      if (e.target.closest("[data-yes]")) join();
    };
    document.body.appendChild(card);
  };

  const turnOn = value => {
    if (value && !Crystal.account) { toast("Сначала войди в аккаунт"); ui.navigate("page", "account"); return; }
    on = value;
    write("cloud.on", on);
    wake();
  };
  const erase = async () => {
    const me = Crystal.account;
    turnOn(false);
    await running;
    try {
      check(await me.client.from("clouds").delete().eq("id", me.id));
      await forget(me.id);
      toast("Копии из облака удалены, медиатека осталась на этом устройстве");
    } catch (e) {
      console.warn("cloud", e.message);
      toast("Не получилось удалить копии, проверь интернет");
    }
    loadCopies();
  };
  const join = () => { write("cloud.owner", Crystal.account.id); wake(); };

  const loadCopies = async () => {
    const me = Crystal.account;
    if (!me || !page()) return;
    try {
      const list = await rowsOf(me, "n, made_at, device", q => q.order("n", { ascending: false }));
      if (Crystal.account !== me) return;
      copies = list;
    } catch { copies = []; }
    paintCopies();
  };

  const bring = data => {
    const mine = read();
    if (apply(merge(null, mine, data, { copy: true }), mine).length) throw new Error("disk");
    toast(`Вернул. ${count(data)}`);
    if (ready()) sync();
  };
  const restore = async n => {
    try { bring((await load(Crystal.account, n)).data); } catch (e) {
      console.warn("cloud", e.message);
      toast(e.message === "disk" ? "На этом устройстве не хватает места" : "Не получилось загрузить копию, проверь интернет");
    }
  };

  const saveFile = () => {
    const now = new Date();
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    return Crystal.files.save(`crystalfy-copy-${day}.json`, new Blob([JSON.stringify({ crystalfyCopy: 1, made: now.toISOString(), data: read() })], { type: "application/json" })).catch(e => { console.warn("copy", e); toast("Не получилось сохранить файл"); });
  };
  const openFile = async file => {
    try {
      const copy = JSON.parse(await file.text());
      if (copy?.crystalfyCopy !== 1 || !copy.data) throw new Error("shape");
      bring(copy.data);
    } catch (e) { toast(e.message === "disk" ? "На этом устройстве не хватает места" : "Это не копия Crystalfy"); }
  };

  const page = () => document.querySelector(".cloud-page");
  const ago = at => {
    const min = Math.round((Date.now() - at) / 60000);
    return min < 1 ? "только что" : min < 60 ? `${min} мин назад` : new Date(at).toLocaleString(Crystal.lang.locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  };
  const AGAIN = '<button class="btn ghost" data-cloud-now>Повторить</button>';
  const ENTER = '<button class="btn" data-go-in>Войти</button>';
  const TEXTS = {
    guest: () => ["Войди в аккаунт", "И твои лайки с плейлистами будут на всех устройствах", ENTER],
    enter: () => ["Вхожу в аккаунт", "Медиатека появится, как только будет интернет"],
    off: () => ["Медиатека только на этом устройстве", "Включи, и она появится везде, где ты вошел в аккаунт"],
    other: () => ["Здесь медиатека другого аккаунта", "Чтобы не смешать ее с твоей, облако ждет", '<button class="btn" data-cloud-join>Объединить с моей</button>'],
    busy: () => ["Сохраняю", "Это пара секунд"],
    ok: () => ["Все сохранено", ago(status.at)],
    wait: () => ["Нет связи с облаком", "Попробую еще раз сам, на этом устройстве все цело", AGAIN],
    disk: () => ["На этом устройстве не хватает места", "Поместилось не все, но в аккаунте все цело", AGAIN],
    big: () => Crystal.plus.active() ? ["Медиатека не помещается в облако", "Обычно место занимают картинки в своих темах", AGAIN] : ["Медиатека не помещается в аккаунт", "С Plus места в три раза больше", '<button class="btn" data-go-plus>Открыть Plus</button>']
  };
  const EMPTY = "Найди песню в поиске и лайкни ее.";
  const HINTS = {
    guest: () => ["Здесь пока пусто", `${EMPTY} А если песни уже есть в твоем аккаунте, войди, и они появятся здесь`, ENTER],
    off: () => ["Здесь пока пусто", "Медиатека на этом устройстве отдельная. Включи хранение в аккаунте, и появятся песни с других устройств", '<button class="btn" data-cloud-start>Включить</button>'],
    busy: () => (status.at ? HINTS.ok() : ["Загружаю твои песни", "Это пара секунд"]),
    ok: () => ["Здесь пока пусто", `${EMPTY} Песни с других устройств придут сами, когда откроешь там новый Crystalfy`]
  };
  const hint = () => {
    const box = player.view === "library" && !player.tracks.length && document.querySelector("#view .empty");
    if (!box) return;
    const [title, text, button = ""] = (HINTS[status.kind] || TEXTS[status.kind])();
    box.classList.add("cloud-hint");
    box.innerHTML = `<b>${title}</b><br>${text}${button && `<br><br>${button}`}`;
  };
  const paintState = () => {
    const root = page();
    if (!root) return;
    const [title, text, button = ""] = TEXTS[status.kind]();
    root.querySelector("[data-cloud-state]").innerHTML = `<i class="cloud-mark ${status.kind}">${CLOUD}</i><div><b>${title}</b><span>${text}</span></div>${button}`;
    root.querySelector("[data-cloud-on]").checked = on && !!Crystal.account;
  };
  const paintCopies = () => {
    const list = page()?.querySelector("[data-copies]");
    if (!list) return;
    const plus = Crystal.plus.active();
    list.innerHTML = !copies?.length ? "" : `<h3>${plus || copies.length > 1 ? "Копии по дням" : "Копия в аккаунте"}</h3><p class="hint">Вернутся удаленные песни и плейлисты, новое останется на месте</p>${copies.map(c => `<div class="cloud-copy"><b>${esc(new Date(c.made_at).toLocaleString(Crystal.lang.locale, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }))}</b><span>${esc(c.device || "Компьютер")}</span><button class="chip" data-copy-back="${Number(c.n)}">Вернуть</button></div>`).join("")}<button class="cloud-erase" data-cloud-erase>Удалить все копии и выключить облако</button>`;
  };

  const view = root => {
    root.innerHTML = `<div class="cloud-page"><h1>Облако</h1><div class="sub">Одна медиатека на всех твоих устройствах</div>
      <div class="soc-card cloud-main"><div class="cloud-state" data-cloud-state role="status"></div>
        <label class="row-toggle cloud-switch"><span>Хранить медиатеку в аккаунте</span><span class="switch"><input type="checkbox" data-cloud-on><i></i></span></label>
        <p class="hint">${Crystal.plus.active() ? "Хранятся лайки, плейлисты, темы, история, статистика и настройки плагинов. Ключи и пароли остаются на устройстве." : "Хранятся лайки, плейлисты и твой вкус. С Plus еще темы, история, статистика, настройки плагинов и копии по дням."} Видишь это только ты.</p></div>
      <div data-copies></div>
      <h3>Копия в файл</h3><p class="hint">Бесплатно и без аккаунта</p>
      <div class="cloud-files"><button class="btn ghost" data-file-save>Сохранить файл</button><label class="btn ghost">Восстановить из файла<input type="file" accept=".json" hidden data-file-open></label></div></div>`;
    if (status.kind === "off" || !ready()) rest();
    paintState();
    paintCopies();
    loadCopies();
  };

  document.addEventListener("change", e => {
    if (e.target.matches("[data-cloud-on]")) { turnOn(e.target.checked); paintState(); }
    if (e.target.matches("[data-file-open]") && e.target.files[0]) { openFile(e.target.files[0]); e.target.value = ""; }
  });
  document.addEventListener("click", e => {
    if (!e.target.closest(".cloud-page, .cloud-hint")) return;
    const back = e.target.closest("[data-copy-back]");
    if (back) { if (ui.confirmInline(back, "Нажми еще раз, чтобы вернуть эту копию")) restore(+back.dataset.copyBack); return; }
    const wipe = e.target.closest("[data-cloud-erase]");
    if (wipe) { if (ui.confirmInline(wipe)) erase(); return; }
    if (e.target.closest("[data-file-save]")) saveFile();
    else if (e.target.closest("[data-cloud-now]")) { tight.clear(); sync(); }
    else if (e.target.closest("[data-cloud-start]")) turnOn(true);
    else if (e.target.closest("[data-cloud-join]")) join();
    else if (e.target.closest("[data-go-in]")) ui.navigate("page", "account");
    else if (e.target.closest("[data-go-plus]")) ui.navigate("page", "plus");
  });

  events.on("account", wake);
  events.on("plus", wake);
  events.on("render", () => { if (ready()) hint(); else if (!running) rest(); });
  window.addEventListener("online", () => { if (ready()) sync(); });
  document.addEventListener("visibilitychange", () => {
    if (!ready()) return;
    if (!document.hidden) plan(300);
    else if (timer && due - Date.now() <= SOON) sync();
  });
  setInterval(() => { if (ready()) sync(); }, LATER);
  window.__TAURI__?.core.invoke("device_name").then(name => { machine = String(name).slice(0, 60); }).catch(() => {});

  registry.pages.set("cloud", { title: "Облако", hidden: true, render: view });
  ui.addCommand({ title: "Облако и копии", run: () => ui.navigate("page", "cloud") });
  ui.addCommand({ title: "Сохранить копию медиатеки в файл", run: saveFile });
  Crystal.plus.addFeature({
    id: "cloud",
    title: "Облако",
    text: "Темы, история и статистика на всех устройствах. Копии за последние дни, если что-то удалил.",
    picture: () => `<span class="plus-cloud">${CLOUD}</span>`,
    open: () => ui.navigate("page", "cloud")
  });

  return { sync, state: () => ({ ...status, on }) };
})();
