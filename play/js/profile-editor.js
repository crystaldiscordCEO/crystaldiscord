"use strict";

Crystal.profileEditor = (() => {
  const { ui, looks, badges, people, profile, plus, events, cropper, entrance, showcase } = Crystal;
  const { esc, toast } = ui;
  const TABS = { main: "Профиль", sets: "Образы", frame: "Рамка", nick: "Ник", card: "Карточка", social: "Чат и комнаты", badges: "Значки", account: "Аккаунт" };
  const SHOTS = {
    avatar: { title: "Аватарка", width: 256, height: 256, round: true, limit: 900 * 1024 },
    banner: { title: "Баннер", width: 680, height: 240, limit: 1600 * 1024 },
    mark: { title: "Свой значок", width: 64, height: 64, limit: 200 * 1024, type: "image/webp" }
  };
  const TINTS = ["#6b4fd8", "#2a6bd8", "#12a38b", "#3f9142", "#c98a1b", "#d8572a", "#c2255c", "#8a8a8a"];

  const el = document.createElement("div");
  el.className = "pro-page";
  el.innerHTML = '<div class="seg" data-tabs></div><div class="pro-edit"><div data-pane></div></div><aside><div data-preview></div><p class="hint">Так тебя видят в комнатах, в чате и в поиске</p><button class="btn ghost" data-whole>Открыть профиль целиком</button><div data-offer></div></aside>';
  const at = name => el.querySelector(`[data-${name}]`);
  const chooser = document.createElement("input");
  chooser.type = "file";
  chooser.accept = "image/*,video/mp4,video/webm";
  chooser.hidden = true;
  el.append(chooser);

  let tab = "main";
  let typed = {};
  let busy = false;

  const picture = (kind, title, note, show, has) => `<div class="pro-photo">${show}<div><b>${title}</b><small>${note}</small>
    <div class="soc-row"><button class="btn ghost" data-choose="${kind}">Выбрать</button>${has ? `<button class="btn ghost" data-drop="${kind}">Убрать</button>` : ""}</div></div></div>`;
  const picks = (kind, list, show, wide = "") => {
    const now = people.preview().look?.[kind] || "";
    return `<div class="look-list ${wide}">${Object.entries(list).map(([id, title]) => `<button class="look-pick ${now === id ? "active" : ""}" data-pick="${kind}" data-value="${id}" title="${esc(title)}" data-hover>${show(id)}<small>${esc(title)}</small></button>`).join("")}</div>`;
  };
  const kept = () => looks.clean(people.preview().look);
  const only = list => Object.fromEntries(Object.entries(looks.rings).filter(([id]) => list(id)));

  const shelf = () => {
    const slots = showcase.slots();
    return slots && `<h4>Витрина любимых песен${plus.active() ? "" : ` ${plus.tag}`}</h4>${slots}<p class="hint">До шести песен в твоем полном профиле. Друг нажимает на обложку, и она играет.</p>`;
  };

  const panes = {
    main() {
      const me = people.me;
      const text = { nickname: me.nickname, about: me.about, ...typed };
      const banner = people.movingOf(people.own(), "banner") || me.banner;
      return `<div class="pro-photos">${picture("avatar", "Аватарка", "Фото, GIF или короткое видео", profile.face({ ...me, look: null }, 72), me.avatar)}
          ${people.full ? picture("banner", "Баннер", "Картинка на верх карточки, можно GIF", `<span class="pro-strip">${banner ? `<img src="${esc(banner)}" alt="">` : ""}</span>`, me.banner) : ""}</div>
        <p class="hint">Фото бесплатно всем. Движение GIF и видео видно с Crystalfy Plus, без него сохранится первый кадр.</p>
        <form class="pro-form" data-text>
          <label><span>Ник</span><input class="field" data-nick maxlength="24" value="${esc(text.nickname)}" autocomplete="off" spellcheck="false"></label>
          ${people.full ? `<label><span>О себе <i data-left>${190 - text.about.length}</i></span><textarea class="field" data-about maxlength="190" rows="3" placeholder="Что слушаешь, кого искать на концертах">${esc(text.about)}</textarea></label>` : ""}
          <button class="btn" data-save-text ${changed() ? "" : "disabled"}>Сохранить</button></form>
        ${people.full ? `<h4>Любимый трек</h4><div class="soc-row"><button class="btn ghost" data-song-pick>${me.song ? "Выбрать другой" : "Выбрать"}</button>${me.song ? '<button class="btn ghost" data-song-drop>Убрать</button>' : ""}</div><p class="hint">Друзья увидят его в профиле и смогут включить.</p>` : ""}${shelf()}`;
    },
    sets() {
      const now = kept();
      const worn = look => Object.entries(look).every(([part, value]) => now[part] === value);
      const tile = s => `<button class="set ${worn(s.look) ? "active" : ""}" data-set="${s.id}" ${s.look.tint ? `style="--tint:${s.look.tint}"` : ""} data-hover>
          <img src="assets/scenes/${s.look.scene}.webp" alt="" loading="lazy"><cf-effect kind="${s.look.effect}" still></cf-effect>
          ${profile.face({ ...people.me, look: { ring: s.look.ring } }, 60)}<b>${looks.styled(people.me.nickname, s.look.nick)}</b><small>${esc(s.name)}</small></button>`;
      return `<div class="sets">${looks.sets.map(tile).join("")}</div>
        <div class="soc-row"><button class="btn ghost" data-random>Случайный образ</button><button class="btn ghost" data-plain>Снять оформление</button></div>`;
    },
    frame() {
      const ring = id => profile.face({ ...people.me, look: { ring: id } }, 72);
      return `<h4>Живые рамки</h4>${picks("ring", only(id => Object.hasOwn(Crystal.decor.frames, id)), ring, "rings")}<h4>Кольца</h4>${picks("ring", only(id => !Object.hasOwn(Crystal.decor.frames, id)), ring, "rings")}`;
    },
    nick() {
      const mark = looks.markOf(people.own().look, people.me.id);
      return `${picks("nick", looks.nicks, id => `<b>${looks.styled(people.me.nickname, id)}</b>`)}
        <h4>Свой значок рядом с ником</h4>${picture("mark", "Картинка или GIF", "Встанет вместо кристалла, размером с букву", `<span class="pro-mark">${mark || '<i class="gem"></i>'}</span>`, mark)}`;
    },
    card() {
      const tint = kept().tint;
      return `<h4>Живой баннер</h4>${picks("scene", looks.scenes, id => (id ? `<img src="assets/scenes/${id}.webp" alt="" loading="lazy">` : '<span class="pro-none"></span>'), "wide")}
        <h4>Эффект на карточке</h4>${picks("effect", looks.effects, id => `<span class="pro-none">${id ? `<cf-effect kind="${id}" still></cf-effect>` : ""}</span>`, "wide")}
        <h4>Цвет карточки</h4><div class="pro-tints"><button class="${tint ? "" : "active"}" data-color="" title="Без цвета"></button>${TINTS.map(c => `<button class="${tint === c ? "active" : ""}" data-color="${c}" style="--c:${c}" title="${c}"></button>`).join("")}<label class="${tint && !TINTS.includes(tint) ? "active" : ""}" title="Свой цвет"><input type="color" data-tint value="${tint || "#6b4fd8"}"></label></div>`;
    },
    social() {
      const door = id => (id ? `<span class="pro-none door-pick" style="--a:${entrance.kinds[id].colors[0]};--b:${entrance.kinds[id].colors[1]}"><cf-effect kind="${entrance.kinds[id].effect}" still></cf-effect></span>` : '<span class="pro-none"></span>');
      return `<h4>Вход в комнату</h4><p class="hint">Заходишь в комнату, и это видят все, кто в ней.</p>${picks("door", looks.doors, door, "wide")}
        <h4>Фон твоей комнаты</h4>${picks("room", looks.rooms, id => (id ? `<img src="assets/scenes/${id}.webp" alt="" loading="lazy">` : '<span class="pro-none"></span>'), "wide")}
        <h4>Твои сообщения</h4><p class="hint">Так их видят друзья в чате и в комнатах.</p>${picks("bubble", looks.bubbles, id => `<span class="dm-bubble${looks.bubble({ bubble: id })}">Привет</span>`, "bubbles")}`;
    },
    badges() {
      const me = people.own();
      const list = badges.list(me);
      const worn = badges.shown(me).length;
      const row = b => {
        const part = b.need ? Math.round(b.have / b.need * 100) : 0;
        return `<button class="bad ${b.got ? "" : "locked"} ${b.worn ? "worn" : ""}" ${b.got ? `data-wear="${b.id}" aria-pressed="${b.worn}"` : "disabled"}>${badges.art(b.id, 44)}<span><b>${esc(b.title)}${b.need ? `<i>${b.have} / ${b.need}</i>` : ""}</b><small>${esc(b.how)}</small>${b.need ? `<i class="bad-bar" style="--p:${part}%"></i>` : ""}${b.next && b.got ? `<em>Дальше: ${esc(b.next)}</em>` : ""}</span></button>`;
      };
      const special = list.filter(b => b.special);
      return `<p class="hint">Надето ${worn} из ${badges.most(me)}. Нажми на полученный значок, чтобы надеть его или снять.${plus.active() ? "" : " С Plus можно носить шесть."}</p>
        ${special.length ? `<h4>Особые</h4><div class="bad-list">${special.map(row).join("")}</div>` : ""}<h4>За музыку и друзей</h4><div class="bad-list">${list.filter(b => !b.special).map(row).join("")}</div>`;
    },
    account() {
      return `<p><b>${esc(people.me.email)}</b></p><p class="hint">Друзья находят тебя по нику, почту никто не видит.</p>
        <div class="soc-row"><button class="btn ghost" data-go="together">Слушать вместе</button><button class="btn ghost" data-go="cloud">Облако и копии</button><button class="btn ghost" data-go="plus">Crystalfy Plus</button><button class="btn ghost" data-logout>Выйти</button></div>`;
    }
  };

  const changed = () => ["nickname", "about"].some(k => typed[k] !== undefined && typed[k].trim() !== people.me[k]);

  const paintCard = () => {
    const me = people.preview();
    at("preview").innerHTML = profile.card({ ...me, nickname: typed.nickname?.trim() || me.nickname, about: typed.about ?? me.about });
    at("offer").innerHTML = plus.active() || !me.look ? "" : '<button class="btn" data-look-plus>Включить с Plus</button><p class="hint">Пока это видишь только ты.</p>';
  };
  const showTab = () => {
    const strip = at("tabs");
    const on = strip.querySelector(".active");
    if (on) strip.scrollLeft = on.offsetLeft - strip.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2;
  };
  const paintPane = () => {
    const shown = people.full ? TABS : Object.fromEntries(Object.entries(TABS).filter(([id]) => id !== "badges"));
    at("tabs").innerHTML = Object.entries(shown).map(([id, title]) => `<button class="${id === tab ? "active" : ""}" data-tab="${id}">${title}</button>`).join("");
    requestAnimationFrame(showTab);
    at("pane").dataset.pane = tab;
    if (tab === "main") showcase.load(people.me.id).then(fresh => { if (fresh) paint(); });
    at("pane").innerHTML = (["sets", "frame", "nick", "card", "social"].includes(tab) && !plus.active() ? `<p class="pro-note">${plus.tag} Примеряй сколько хочешь. Чтобы увидели друзья, нужен Plus.</p>` : "") + panes[tab]();
  };
  const paint = () => {
    if (!people.me || !el.isConnected) return;
    paintPane();
    paintCard();
  };

  const job = async (work, done) => {
    if (busy) return;
    busy = true;
    el.classList.add("busy");
    try {
      await work();
      if (done) toast(done);
    } catch (e) {
      toast(people.explain(e));
    } finally {
      busy = false;
      el.classList.remove("busy");
      paint();
    }
  };

  const saveText = () => {
    const nickname = (typed.nickname ?? people.me.nickname).trim();
    const about = (typed.about ?? people.me.about).trim();
    if (nickname.length < 3) { toast("Ник от 3 до 24 символов"); return; }
    const next = { ...(nickname !== people.me.nickname ? { nickname } : {}), ...(about !== people.me.about ? { about } : {}) };
    if (!Object.keys(next).length) return;
    job(async () => { await people.save(next); typed = {}; }, "Сохранено");
  };

  let wanted = "";
  const choose = kind => {
    if (kind === "mark" && !plus.need("profile")) return;
    wanted = kind;
    chooser.value = "";
    chooser.click();
  };
  const takeFile = async (kind, file) => {
    const made = await cropper.open(file, { ...SHOTS[kind], moving: plus.active() });
    if (made) job(() => people.put(kind, made), `${SHOTS[kind].title}: готово`);
  };

  const pick = change => {
    if (plus.active()) { job(() => people.choose(change)); return; }
    people.choose(change);
    paint();
  };

  const pickSong = anchor => showcase.pick(anchor, "Любимый трек", [], t => job(() => people.save({ song: people.songOf(t) }), "Любимый трек сохранен"));

  const wear = id => {
    const me = people.own();
    const badge = badges.list(me).find(b => b.id === id);
    const next = badge && badges.toggled(me, badge);
    if (!next) { toast(plus.active() ? "Больше шести значков не надеть, сними один" : "Без Plus можно надеть три значка, сними один"); return; }
    job(() => people.save({ badges: next }));
  };

  el.addEventListener("click", e => {
    const on = name => e.target.closest(`[data-${name}]`);
    const chosen = on("tab");
    if (chosen) { tab = chosen.dataset.tab; paintPane(); return; }
    const look = on("pick");
    if (look) {
      const { pick: part, value } = look.dataset;
      pick({ [part]: value });
      if (part === "door" && value) entrance.play({ ...people.own(), look: { ...people.preview().look, door: value } }, "так ты зайдешь в комнату");
      return;
    }
    const set = on("set");
    if (set) { pick(looks.sets.find(s => s.id === set.dataset.set).look); return; }
    if (on("random")) { pick(looks.random(kept())); return; }
    if (on("plain")) { pick({ ring: "", nick: "", effect: "", scene: "", tint: "" }); return; }
    const color = on("color");
    if (color) { pick({ tint: color.dataset.color }); return; }
    if (on("choose")) { choose(on("choose").dataset.choose); return; }
    if (on("wear")) { wear(on("wear").dataset.wear); return; }
    if (on("drop")) { job(() => people.drop(on("drop").dataset.drop), "Убрал"); return; }
    if (on("song-pick")) { pickSong(on("song-pick")); return; }
    if (on("song-drop")) { job(() => people.save({ song: null })); return; }
    if (on("case-slot")) { showcase.choose(on("case-slot"), +on("case-slot").dataset.caseSlot); return; }
    if (on("whole")) { profile.whole(people.me); return; }
    if (on("look-plus")) { plus.need(tab === "social" ? "rooms" : "profile"); return; }
    if (on("go")) ui.navigate("page", on("go").dataset.go);
  });
  el.addEventListener("submit", e => { e.preventDefault(); saveText(); });
  el.addEventListener("input", e => {
    const kind = e.target.matches("[data-nick]") ? "nickname" : e.target.matches("[data-about]") ? "about" : "";
    if (!kind) return;
    typed[kind] = e.target.value;
    if (kind === "about") at("left").textContent = 190 - e.target.value.length;
    at("save-text").disabled = !changed();
    paintCard();
  });
  el.addEventListener("change", e => {
    if (e.target.matches("[data-tint]")) pick({ tint: e.target.value });
    else if (e.target === chooser && chooser.files[0]) takeFile(wanted, chooser.files[0]);
  });

  ["profile", "showcase"].forEach(name => events.on(name, () => { if (!busy) paint(); }));
  events.on("profile-tab", next => { if (Object.hasOwn(TABS, next)) { tab = next; paint(); } });
  events.on("badges", fresh => {
    if (!people.me) return;
    const next = badges.raised(people.me, fresh);
    if (next) people.save({ badges: next }).catch(e => console.warn("badges", e.message));
    else if (tab === "badges") paint();
  });

  return { el, paint, reset() { typed = {}; tab = "main"; } };
})();
