"use strict";

Crystal.smart = (() => {
  const { store, registry, events, ui, lib, state, icons } = Crystal;
  const { esc, toast } = ui;
  const DAY = 86400000;
  const FRESH = 4000;
  const MAX = 500;

  const plain = s => String(s || "").toLowerCase().replaceAll("ё", "е");
  const words = v => plain(v).split(",").map(x => x.trim()).filter(Boolean);
  const count = v => Math.max(0, Number(v) || 0);

  let facts = null;
  const gather = () => {
    if (facts && Date.now() - facts.at < FRESH) return facts;
    const tracks = new Map();
    const lists = new Map();
    const put = t => { if (t && !tracks.has(t.id)) tracks.set(t.id, t); };
    state.tracks.forEach(put);
    registry.playlists.forEach((p, id) => {
      if (p.smart) return;
      const inside = p.tracks();
      inside.forEach(put);
      lists.set(id, new Set(inside.map(t => t.id)));
    });
    facts = { at: Date.now(), tracks: [...tracks.values()], lists, plays: store.get("plugin.stats.data", {})?.tracks || {} };
    return facts;
  };
  const past = t => facts.plays[lib.trackKey(t)] || { plays: 0, at: 0 };
  const daysAgo = t => (Date.now() - (past(t).at || 0)) / DAY;

  const TEXT = { has: "содержит", not: "не содержит" };
  const MORE = { more: "больше", less: "меньше" };
  const inText = (text, op, value) => {
    const list = words(value);
    const found = list.some(w => plain(text).includes(w));
    return !list.length ? null : op === "has" ? found : !found;
  };
  const compare = (n, op, value) => (op === "more" ? n > count(value) : n < count(value));

  const FIELDS = {
    artist: { title: "Исполнитель", ops: TEXT, kind: "text", hint: "Можно несколько через запятую", test: (t, op, v) => inText(t.artist, op, v) },
    title: { title: "Название", ops: TEXT, kind: "text", hint: "Слово или несколько через запятую", test: (t, op, v) => inText(t.title, op, v) },
    source: { title: "Площадка", ops: { is: "это", isnt: "не это" }, choices: () => ({ soundcloud: "SoundCloud", youtube: "YouTube", spotify: "Spotify", yandex: "Яндекс Музыка", audius: "Audius", deezer: "Deezer", apple: "Apple Music" }), test: (t, op, v) => ((t.provider || t.source) === v || t.source === v) === (op === "is") },
    liked: { title: "Лайк", ops: { is: "" }, choices: () => ({ yes: "стоит", no: "не стоит" }), test: (t, op, v) => state.liked.has(t.id) === (v === "yes") },
    plays: { title: "Включал раз", ops: MORE, kind: "number", start: 5, test: (t, op, v) => compare(past(t).plays || 0, op, v) },
    heard: { title: "Слушал", ops: { within: "за последние", before: "давнее, чем" }, kind: "number", unit: "дней", start: 30, test: (t, op, v) => (op === "within" ? daysAgo(t) <= count(v) : daysAgo(t) > count(v)) },
    length: { title: "Длина", ops: MORE, kind: "number", unit: "минут", start: 4, test: (t, op, v) => (t.duration ? compare(t.duration / 60, op, v) : false) },
    list: { title: "Плейлист", ops: { in: "есть в", out: "нет в" }, choices: () => Object.fromEntries([...registry.playlists].filter(([, p]) => !p.smart).map(([id, p]) => [id, p.name])), test: (t, op, v) => !!facts.lists.get(v)?.has(t.id) === (op === "in") }
  };
  const daily = id => {
    let h = Math.floor(Date.now() / DAY);
    for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
    return h >>> 0;
  };
  const SORTS = {
    plays: { title: "Сначала частые", by: (a, b) => (past(b).plays || 0) - (past(a).plays || 0) },
    heard: { title: "Сначала забытые", by: (a, b) => (past(a).at || 0) - (past(b).at || 0) },
    added: { title: "Как в медиатеке", by: null },
    title: { title: "По названию", by: (a, b) => a.title.localeCompare(b.title, "ru") },
    mix: { title: "Вперемешку, каждый день по-новому", by: (a, b) => daily(a.id) - daily(b.id) }
  };
  const LIMITS = { 25: "25 треков", 50: "50 треков", 100: "100 треков", 0: "Все, что подходит" };
  const has = (list, key) => typeof key === "string" && Object.hasOwn(list, key);

  const clean = p => ({
    id: String(p.id || "smart_" + Date.now().toString(36)),
    name: String(p.name || "Умный плейлист").slice(0, 80),
    art: typeof p.art === "string" ? p.art : "",
    match: p.match === "any" ? "any" : "all",
    rules: (Array.isArray(p.rules) ? p.rules : []).filter(r => has(FIELDS, r?.field) && has(FIELDS[r.field].ops, r.op) && ["string", "number"].includes(typeof r.value)).slice(0, 12).map(({ field, op, value }) => ({ field, op, value })),
    sort: has(SORTS, p.sort) ? p.sort : "plays",
    limit: has(LIMITS, String(p.limit)) ? +p.limit : 100
  });

  const pick = list => {
    const { tracks } = gather();
    const rules = list.rules.filter(r => FIELDS[r.field].kind !== "text" || words(r.value).length);
    if (!rules.length) return [];
    const fits = t => rules[list.match === "any" ? "some" : "every"](r => FIELDS[r.field].test(t, r.op, r.value));
    const names = new Set();
    const found = tracks.filter(t => fits(t) && !names.has(plain(lib.trackKey(t))) && names.add(plain(lib.trackKey(t))));
    const { by } = SORTS[list.sort] || SORTS.title;
    if (by) found.sort(by);
    return found.slice(0, list.limit || MAX);
  };

  let saved = store.get("smartLists", []).map(clean);
  const ready = new Map();
  const forget = () => { facts = null; ready.clear(); };
  ["like", "matched", "trackchange"].forEach(name => events.on(name, forget));

  const tracksOf = p => {
    const old = ready.get(p.id);
    if (old && Date.now() - old.at < FRESH) return old.tracks;
    const tracks = pick(p);
    ready.set(p.id, { at: Date.now(), tracks });
    return tracks;
  };

  const persist = () => {
    if (!store.set("smartLists", saved)) toast("Не хватает места, плейлист пропадет после перезапуска");
  };

  const register = p => registry.playlists.set(p.id, {
    id: p.id,
    name: p.name,
    art: p.art,
    smart: true,
    kind: "Умный плейлист",
    icon: p.art ? null : icons.smart,
    color: lib.coverFor(p.id).css,
    tracks: () => tracksOf(p),
    edit: () => editor(p.id),
    onDelete: () => {
      saved = saved.filter(x => x.id !== p.id);
      registry.playlists.delete(p.id);
      persist();
      toast(`Плейлист «${p.name}» удален`);
    }
  });

  const keep = list => {
    const p = clean(list);
    const i = saved.findIndex(x => x.id === p.id);
    if (i < 0) saved.push(p); else saved[i] = p;
    forget();
    register(p);
    persist();
    return p;
  };

  const IDEAS = {
    forgotten: { title: "Лайкнул и забыл", list: { rules: [{ field: "liked", op: "is", value: "yes" }, { field: "heard", op: "before", value: 30 }], sort: "heard", limit: 50 } },
    often: { title: "Чаще всего", list: { rules: [{ field: "plays", op: "more", value: 3 }], sort: "plays", limit: 50 } },
    fresh: { title: "Еще не слушал", list: { rules: [{ field: "plays", op: "less", value: 1 }], sort: "mix", limit: 50 } },
    short: { title: "Короткие", list: { rules: [{ field: "length", op: "less", value: 2.5 }], sort: "mix", limit: 100 } },
    cloud: { title: "Только SoundCloud", list: { rules: [{ field: "source", op: "is", value: "soundcloud" }], sort: "plays", limit: 0 } }
  };
  const starter = field => {
    const f = FIELDS[field];
    return { field, op: Object.keys(f.ops)[0], value: f.choices ? Object.keys(f.choices())[0] || "" : f.start ?? "" };
  };

  let draft = null;
  const many = n => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "трек" : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? "трека" : "треков"}`;
  const options = (list, chosen) => Object.entries(list).map(([id, title]) => `<option value="${esc(id)}" ${String(chosen) === id ? "selected" : ""}>${esc(title)}</option>`).join("");

  const editor = (id = null) => {
    const old = saved.find(p => p.id === id);
    const list = clean(old ? structuredClone(old) : { name: "", ...structuredClone(IDEAS.often.list) });
    if (!old) list.name = "";
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.innerHTML = `<form class="modal-card glass smart-edit" role="dialog" aria-modal="true" aria-label="Умный плейлист">
      <div class="smart-head"><button type="button" class="pl-photo" data-photo title="Выбрать картинку"><i></i><span>Аватарка</span></button>
        <div><h2>Умный плейлист ${Crystal.plus.tag}</h2><p class="hint">Собирается сам по условиям и обновляется, пока ты слушаешь.</p>
        <input class="field" data-name maxlength="80" placeholder="Название" value="${esc(list.name)}" aria-label="Название"></div></div>
      ${old ? "" : `<div class="smart-ideas">${Object.entries(IDEAS).map(([k, x]) => `<button type="button" class="chip" data-idea="${k}">${x.title}</button>`).join("")}</div>`}
      <label class="smart-match">Трек подходит, если верно <select class="field" data-top="match">${options({ all: "каждое условие", any: "хотя бы одно условие" }, list.match)}</select></label>
      <div class="smart-rules"></div>
      <button type="button" class="chip" data-add-rule>+ Условие</button>
      <div class="smart-foot"><label>Порядок <select class="field" data-top="sort"></select></label><label>Сколько <select class="field" data-top="limit"></select></label></div>
      <div class="smart-found" data-found aria-live="polite"></div>
      <div class="pl-buttons"><button type="button" class="btn ghost" data-x>Отмена</button><button type="submit" class="btn">${old ? "Сохранить" : "Создать"}</button></div>
      <input type="file" accept="image/*" hidden></form>`;
    document.body.appendChild(modal);
    const form = modal.querySelector("form");
    const file = modal.querySelector("[type=file]");

    const paintRules = () => {
      modal.querySelector("[data-top=sort]").innerHTML = options(Object.fromEntries(Object.entries(SORTS).map(([k, s]) => [k, s.title])), list.sort);
      modal.querySelector("[data-top=limit]").innerHTML = options(LIMITS, list.limit);
      modal.querySelector(".smart-rules").innerHTML = list.rules.map((r, i) => {
        const f = FIELDS[r.field];
        const ops = Object.keys(f.ops);
        const value = f.choices ? `<select class="field" data-k="value">${options(f.choices(), r.value)}</select>`
          : `<input class="field" data-k="value" ${f.kind === "number" ? 'type="number" min="0" step="any"' : `maxlength="200" placeholder="${f.hint}"`} value="${esc(r.value)}">${f.unit ? `<em>${f.unit}</em>` : ""}`;
        return `<div class="smart-rule" data-i="${i}"><select class="field" data-k="field">${options(Object.fromEntries(Object.entries(FIELDS).map(([k, x]) => [k, x.title])), r.field)}</select>${ops.length > 1 ? `<select class="field" data-k="op">${options(f.ops, r.op)}</select>` : "<span></span>"}<span class="smart-value">${value}</span><button type="button" class="icon" data-drop title="Убрать условие">${icons.trash}</button></div>`;
      }).join("");
    };
    const paintFound = () => {
      forget();
      const tracks = pick(list);
      modal.querySelector("[data-found]").innerHTML = tracks.length
        ? `<span class="smart-covers">${tracks.slice(0, 5).map(t => `<i style="background:${esc(t.cover.row)}"></i>`).join("")}</span><b>${many(tracks.length)}</b><span>${esc(tracks.slice(0, 3).map(t => t.title).join(", "))}</span>`
        : `<b>Пока ничего не подходит</b><span>${list.rules.length ? "Поменяй условия или послушай что-нибудь" : "Добавь условие"}</span>`;
      modal.querySelector(".pl-photo i").style.background = list.art ? lib.artCss(list.art) : tracks[0]?.cover.css || lib.coverFor(list.id).css;
      modal.querySelector(".pl-photo").classList.toggle("has", !!list.art);
    };
    const paint = () => { paintRules(); paintFound(); };
    const close = () => { modal.remove(); document.removeEventListener("keydown", onKey, true); };
    const onKey = e => { if (e.code === "Escape") { e.stopPropagation(); e.preventDefault(); close(); } };
    document.addEventListener("keydown", onKey, true);

    const change = e => {
      const top = e.target.dataset.top;
      if (top) list[top] = top === "limit" ? +e.target.value : e.target.value;
      const row = e.target.closest(".smart-rule");
      const k = e.target.dataset.k;
      if (row && k === "field") { list.rules[+row.dataset.i] = starter(e.target.value); paint(); return; }
      if (row && k) list.rules[+row.dataset.i][k] = e.target.type === "number" ? count(e.target.value) : e.target.value;
      if (top || row) paintFound();
    };
    form.addEventListener("input", change);
    file.onchange = () => {
      if (file.files[0]) Crystal.myPlaylists.squareImage(file.files[0]).then(data => { list.art = data; paintFound(); }).catch(() => toast("Не получилось открыть картинку"));
      file.value = "";
    };
    modal.addEventListener("click", e => {
      const idea = e.target.closest("[data-idea]");
      const drop = e.target.closest("[data-drop]");
      if (e.target === modal || e.target.closest("[data-x]")) close();
      else if (e.target.closest("[data-photo]")) file.click();
      else if (e.target.closest("[data-add-rule]")) { list.rules.push(starter("artist")); paint(); }
      else if (drop) { list.rules.splice(+drop.closest(".smart-rule").dataset.i, 1); paint(); }
      else if (idea) {
        const { title, list: ready } = IDEAS[idea.dataset.idea];
        Object.assign(list, { match: "all" }, structuredClone(ready));
        const name = modal.querySelector("[data-name]");
        if (!name.value || Object.values(IDEAS).some(x => x.title === name.value)) name.value = title;
        paint();
      }
    });
    form.onsubmit = e => {
      e.preventDefault();
      list.name = modal.querySelector("[data-name]").value.trim() || old?.name || "Умный плейлист";
      close();
      if (!Crystal.plus.active()) { draft = list; Crystal.plus.need("smart"); return; }
      const made = keep(list);
      if (old) { ui.render(); toast("Плейлист сохранен"); } else ui.navigate("playlist", made.id);
    };
    paint();
    modal.querySelector("[data-name]").focus();
  };

  events.on("plus", plus => {
    if (!plus.active || !draft) return;
    const made = keep(draft);
    draft = null;
    toast(`Плейлист «${made.name}» готов`);
    ui.render();
  });

  events.on("restored", keys => {
    forget();
    if (!keys.has("smartLists")) return;
    saved.forEach(p => registry.playlists.delete(p.id));
    saved = store.get("smartLists", []).map(clean);
    saved.forEach(register);
  });

  saved.forEach(register);
  ui.addCommand({ title: "Создать умный плейлист", hint: "Plus", run: () => editor() });
  Crystal.plus.addFeature({
    id: "smart",
    title: "Умные плейлисты",
    text: "Собираются сами: лайкнул и забыл, чаще всего, только длинные, только с одной площадки.",
    picture: () => `<span class="plus-rules">${["Лайк стоит", "Слушал давнее, чем 30 дней", "Длина больше 3 минут"].map(x => `<span>${x}</span>`).join("")}</span>`,
    open: () => editor()
  });

  return { editor, pick: list => { forget(); return pick(list); } };
})();
