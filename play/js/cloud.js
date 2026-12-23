"use strict";

Crystal.cloud = (() => {
  const { store, events, registry, ui, state: player } = Crystal;
  const { esc, toast } = ui;
  const { merge, same, keys } = Crystal.merge;
  const LIMIT = 2900000;
  const SOON = 12000;
  const LATER = 10 * 60000;
  const RETRY = [30000, 120000, 600000];
  const SLOW = new Set(["plugin.stats.data", "plugin.history.list", "plugin.taste.profile"]);
  const watched = new Set(keys);
  const CLOUD = '<svg viewBox="0 0 24 24"><path d="M7 19a5 5 0 0 1-.6-10A6 6 0 0 1 18 8.5a5.3 5.3 0 0 1-.5 10.5zm5-9.5-4 4 1.4 1.4 1.6-1.6V17h2v-3.7l1.6 1.6 1.4-1.4z"/></svg>';

  let on = store.get("cloud.on", false);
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

  const recall = async id => {
    if (held?.id === id) return held;
    try {
      const kept = await disk("readonly", s => s.get(id));
      held = kept ? { id, n: kept.n, data: await unpack(kept.content) } : null;
    } catch { held = null; }
    return held;
  };
  const remember = (id, { n, data, content }) => {
    const fresh = held?.id !== id || held.n !== n;
    held = { id, n, data };
    return fresh ? disk("readwrite", s => s.put({ n, content }, id)).catch(e => console.warn("cloud", e?.message)) : null;
  };

  const forget = id => {
    held = null;
    return disk("readwrite", s => s.delete(id)).catch(e => console.warn("cloud", e?.message));
  };

  const read = () => {
    events.emit("flush");
    const out = {};
    for (const k of keys) {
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
    const changed = new Set(Object.keys(next).filter(k => !same(next[k], mine[k])));
    if (!changed.size) return;
    quiet = true;
    const full = [...changed].filter(k => {
      if (!write(k, next[k])) return true;
      parsed.set(k, { raw: store.raw(k), value: next[k] });
      return false;
    });
    events.emit("restored", changed);
    quiet = false;
    if (["home", "library", "playlist", "album", "themes"].includes(player.view)) ui.render();
    else ui.renderSide();
    if (full.length) throw new Error("disk");
  };

  const linked = me => store.get("cloud.owner", me.id) === me.id;
  const ready = () => on && !!Crystal.account && Crystal.plus.active() && linked(Crystal.account);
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
  };

  const turn = async () => {
    const me = Crystal.account;
    show("busy");
    for (let i = 0; i < 6; i++) {
      const known = await recall(me.id);
      const head = await newest(me);
      const theirs = head === null ? null : head === known?.n ? known : await load(me, head);
      if (!ready() || Crystal.account !== me) return;
      if (head === null && known) {
        await forget(me.id);
        toast("Облако выключено: копии удалили на другом компьютере");
        turnOn(false);
        return;
      }
      const base = head === null ? null : known?.data || null;
      const mine = read();
      const next = merge(base, mine, theirs?.data, { copy: !base && !!store.get("cloud.owner", null) });
      apply(next, mine);
      let made = { ...theirs, data: next };
      if (head === null || keys.some(k => !same(next[k], theirs.data[k]))) {
        const content = await pack(next);
        if (content.length > LIMIT) throw new Error("big");
        const { data: n, error } = await me.client.rpc("cloud_save", { base: head, made_on: machine, content });
        if (error?.message === "moved") continue;
        if (error) throw error;
        made = { n, data: next, content };
        copies = null;
        channel?.tell();
      }
      await remember(me.id, made);
      write("cloud.owner", me.id);
      const at = Date.now();
      write("cloud.at", at);
      fails = 0;
      show("ok", { at });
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
      if (["disk", "big"].includes(e.message)) { show(e.message); return; }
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
    show(!Crystal.account ? "guest" : !Crystal.plus.active() ? "plus" : !on ? "off" : !linked(Crystal.account) ? "other" : status.kind);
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

  const wake = async () => {
    if (ready()) { connect(); sync(); return; }
    disconnect();
    copies = null;
    rest();
    const me = Crystal.account;
    if (!me) return;
    loadCopies();
    if (on || !Crystal.plus.active() || store.get("cloud.asked", "") === me.id) return;
    const head = await newest(me).catch(() => null);
    if (head !== null && Crystal.account === me && !on) offer(me);
  };

  const offer = me => {
    document.querySelector(".cloud-offer")?.remove();
    const card = document.createElement("div");
    card.className = "invite glass cloud-offer";
    card.innerHTML = '<div><b>В облаке есть твоя медиатека</b><span>Плейлисты, лайки и темы с другого компьютера</span></div><button class="btn" data-yes>Загрузить</button><button class="btn ghost" data-no>Потом</button>';
    card.onclick = e => {
      if (!e.target.closest("button")) return;
      card.remove();
      write("cloud.asked", me.id);
      if (e.target.closest("[data-yes]")) turnOn(true);
    };
    document.body.appendChild(card);
  };

  const turnOn = value => {
    if (value && !Crystal.account) { toast("Сначала войди в аккаунт"); ui.navigate("page", "account"); return; }
    if (value && !Crystal.plus.need("cloud")) return;
    on = value;
    write("cloud.on", on);
    if (Crystal.account) write("cloud.asked", Crystal.account.id);
    wake();
  };
  const erase = async () => {
    const me = Crystal.account;
    turnOn(false);
    await running;
    try {
      check(await me.client.from("clouds").delete().eq("id", me.id));
      await forget(me.id);
      toast("Копии из облака удалены, медиатека осталась на этом компьютере");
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

  const count = data => `Песен: ${data.saved?.length || 0}, плейлистов: ${(data.playlists?.length || 0) + (data["plugin.playlist-import.playlists"]?.length || 0)}`;
  const bring = data => {
    const mine = read();
    apply(merge(null, mine, data, { copy: true }), mine);
    toast(`Вернул. ${count(data)}`);
    if (ready()) sync();
  };
  const restore = async n => {
    try { bring((await load(Crystal.account, n)).data); } catch (e) {
      console.warn("cloud", e.message);
      toast(e.message === "disk" ? "На этом компьютере не хватает места" : "Не получилось загрузить копию, проверь интернет");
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
    } catch (e) { toast(e.message === "disk" ? "На этом компьютере не хватает места" : "Это не копия Crystalfy"); }
  };

  const page = () => document.querySelector(".cloud-page");
  const ago = at => {
    const min = Math.round((Date.now() - at) / 60000);
    return min < 1 ? "только что" : min < 60 ? `${min} мин назад` : new Date(at).toLocaleString("ru", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  };
  const TEXTS = {
    guest: () => ["Войди в аккаунт", "Облако привязано к нему", '<button class="btn" data-go-in>Войти</button>'],
    plus: () => ["Облако входит в Plus", status.at ? "Медиатека на этом компьютере никуда не денется, старые копии ниже тоже доступны" : "Плейлисты, лайки, темы и статистика на всех твоих компьютерах", '<button class="btn" data-go-plus>Открыть Plus</button>'],
    off: () => ["Облако выключено", "Включи, и медиатека сохранится сама"],
    other: () => ["Здесь медиатека другого аккаунта", "Чтобы не смешать ее с твоей, облако ждет", '<button class="btn" data-cloud-join>Объединить с моей</button>'],
    busy: () => ["Сохраняю", "Это пара секунд"],
    ok: () => ["Все сохранено", ago(status.at)],
    wait: () => ["Нет связи с облаком", "Попробую еще раз сам, на этом компьютере все цело", '<button class="btn ghost" data-cloud-now>Повторить</button>'],
    disk: () => ["На этом компьютере не хватает места", "Убери картинки из своих тем или удали лишние плейлисты", '<button class="btn ghost" data-cloud-now>Повторить</button>'],
    big: () => ["Медиатека не помещается в облако", "Обычно место занимают картинки в своих темах", '<button class="btn ghost" data-cloud-now>Повторить</button>']
  };
  const paintState = () => {
    const root = page();
    if (!root) return;
    const [title, text, button = ""] = TEXTS[status.kind]();
    root.querySelector("[data-cloud-state]").innerHTML = `<i class="cloud-mark ${status.kind}">${CLOUD}</i><div><b>${title}</b><span>${text}</span></div>${button}`;
    root.querySelector("[data-cloud-on]").checked = on && !!Crystal.account && Crystal.plus.active();
  };
  const paintCopies = () => {
    const list = page()?.querySelector("[data-copies]");
    if (!list) return;
    list.innerHTML = !copies?.length ? "" : `<h3>Копии по дням</h3><p class="hint">Вернутся удаленные песни и плейлисты, новое останется на месте</p>${copies.map(c => `<div class="cloud-copy"><b>${esc(new Date(c.made_at).toLocaleString("ru", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }))}</b><span>${esc(c.device || "Компьютер")}</span><button class="chip" data-copy-back="${Number(c.n)}">Вернуть</button></div>`).join("")}<button class="cloud-erase" data-cloud-erase>Удалить все копии и выключить облако</button>`;
  };

  const view = root => {
    root.innerHTML = `<div class="cloud-page"><h1>Облако ${Crystal.plus.tag}</h1><div class="sub">Одна медиатека на всех твоих компьютерах</div>
      <div class="soc-card cloud-main"><div class="cloud-state" data-cloud-state role="status"></div>
        <label class="row-toggle cloud-switch"><span>Хранить медиатеку в облаке</span><span class="switch"><input type="checkbox" data-cloud-on><i></i></span></label>
        <p class="hint">Хранятся лайки, плейлисты, темы, история, статистика и настройки плагинов. Ключи и пароли остаются на компьютере. Видишь это только ты.</p></div>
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
    if (!e.target.closest(".cloud-page")) return;
    const back = e.target.closest("[data-copy-back]");
    if (back) { if (ui.confirmInline(back, "Нажми еще раз, чтобы вернуть эту копию")) restore(+back.dataset.copyBack); return; }
    const wipe = e.target.closest("[data-cloud-erase]");
    if (wipe) { if (ui.confirmInline(wipe)) erase(); return; }
    if (e.target.closest("[data-file-save]")) saveFile();
    else if (e.target.closest("[data-cloud-now]")) sync();
    else if (e.target.closest("[data-cloud-join]")) join();
    else if (e.target.closest("[data-go-in]")) ui.navigate("page", "account");
    else if (e.target.closest("[data-go-plus]")) ui.navigate("page", "plus");
  });

  events.on("account", wake);
  events.on("plus", wake);
  window.addEventListener("online", () => { if (ready()) sync(); });
  setInterval(() => { if (ready()) sync(); }, LATER);
  window.__TAURI__?.core.invoke("device_name").then(name => { machine = String(name).slice(0, 60); }).catch(() => {});

  registry.pages.set("cloud", { title: "Облако", hidden: true, render: view });
  ui.addCommand({ title: "Облако и копии", hint: "Plus", run: () => ui.navigate("page", "cloud") });
  ui.addCommand({ title: "Сохранить копию медиатеки в файл", run: saveFile });
  Crystal.plus.addFeature({
    id: "cloud",
    title: "Облако",
    text: "Лайки, плейлисты и темы на всех компьютерах. Копии за последние дни, если что-то удалил.",
    picture: () => `<span class="plus-cloud">${CLOUD}</span>`,
    open: () => ui.navigate("page", "cloud")
  });

  return { sync, state: () => ({ ...status, on }) };
})();
