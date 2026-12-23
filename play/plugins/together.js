Crystal.plugin({
  id: "together",
  name: "Аккаунт и комнаты",
  icon: "🎧",
  description: "Аккаунт с ником и аватаркой и совместное прослушивание: создай комнату, позови друзей по коду или нику, слушайте один трек одновременно и переписывайтесь",
  inspired: "Spotify Jam и Discord",
  tags: ["Удобство"],
  defaultEnabled: true,
  start(api) {
    const { esc } = api.ui;
    const { people, profile, badges } = Crystal;
    const { clip, safeUrl, explain } = people;
    const { avatar, nameOf } = profile;
    const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    const REACTIONS = ["🔥", "❤️", "😂", "💀", "🎧", "👏"];
    const DRIFT = 2.5;
    const ICON = {
      user: '<svg viewBox="0 0 24 24"><path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2c-4.4 0-8 2.4-8 5.5V21h16v-1.5c0-3.1-3.6-5.5-8-5.5z"/></svg>',
      room: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 0 0-9 9v6a3 3 0 0 0 3 3h2v-8H5v-1a7 7 0 0 1 14 0v1h-3v8h2a3 3 0 0 0 3-3v-6a9 9 0 0 0-9-9z"/></svg>'
    };

    const config = () => ({
      url: (api.storage.get("url", "") || window.CRYSTALFY_CONFIG?.supabaseUrl || "").trim(),
      key: (api.storage.get("key", "") || window.CRYSTALFY_CONFIG?.supabaseKey || "").trim()
    });
    const configured = () => /^https:\/\//.test(config().url) && !!config().key;

    let disposed = false;
    let client = null;
    let clientReady = null;
    let me = null;
    let inbox = null;
    let room = null;
    let friendActivity = null;
    let authMode = "login";
    let busy = false;
    let returning = false;
    let missed = false;
    let retry = 0;
    let found = [];

    const accountRoot = document.createElement("div");
    const roomRoot = document.createElement("div");
    accountRoot.className = "soc";
    roomRoot.className = "soc";

    const loadClient = () => clientReady ||= new Promise((resolve, reject) => {
      const make = () => {
        const { url, key } = config();
        client = window.supabase.createClient(url, key, { auth: { storageKey: "cf.auth", persistSession: true, autoRefreshToken: true } });
        resolve(client);
      };
      if (window.supabase?.createClient) { make(); return; }
      const s = document.createElement("script");
      s.src = "vendor/supabase.js";
      s.onload = make;
      s.onerror = () => { clientReady = null; reject(new Error("Не загрузился модуль аккаунтов")); };
      document.head.appendChild(s);
    });

    const chip = api.ui.element('<button class="nav-item me-chip" data-hover></button>');
    document.querySelector("#socialTop")?.append(chip);
    chip.setAttribute("aria-label", "Профиль");
    chip.onclick = () => api.ui.navigate("page", "account");
    const paintChip = () => {
      chip.innerHTML = me ? `${avatar(me, 26)}<span class="me-name">${nameOf(me)}</span>` : `${ICON.user}<span>Войти</span>`;
    };

    const tell = () => {
      Crystal.account = me ? { id: me.id, client } : null;
      Crystal.events.emit("account", Crystal.account);
    };

    const enter = async user => {
      const mine = await people.enter(client, user);
      if (disposed) return;
      people.settle(mine);
      me = people.me;
      openInbox();
      paintAll();
      tell();
    };

    const openInbox = () => {
      if (inbox) client.removeChannel(inbox);
      inbox = client.channel("inbox:" + me.id, { config: { broadcast: { self: false } } })
        .on("broadcast", { event: "invite" }, ({ payload }) => showInvite(payload))
        .subscribe();
    };

    const showInvite = p => {
      const code = cleanCode(p?.code);
      if (!code || room?.code === code) return;
      document.querySelector(".invite")?.remove();
      const from = { id: p.id, nickname: p.nickname, avatar: p.avatar };
      const el = api.ui.element('<div class="invite glass"></div>');
      const draw = () => {
        el.innerHTML = `${avatar(from, 44, true)}<div><b>${nameOf(from)}</b><span>зовет слушать вместе</span></div>
          <button class="btn" data-yes>Зайти</button><button class="btn ghost" data-no>Потом</button>`;
      };
      draw();
      people.load([from]).then(got => { if (got) draw(); });
      const timer = setTimeout(() => el.remove(), 30000);
      el.onclick = e => {
        if (!e.target.closest("[data-yes], [data-no]")) return;
        clearTimeout(timer);
        el.remove();
        if (e.target.closest("[data-yes]")) { join(code, false); api.ui.navigate("page", "together"); }
      };
    };

    const signOut = async () => {
      leave();
      await friendActivity?.clear();
      if (inbox) { client.removeChannel(inbox); inbox = null; }
      await client.auth.signOut();
      me = null;
      people.leave();
      Crystal.profileEditor.reset();
      paintAll();
      tell();
    };

    const submitAuth = async form => {
      const email = form.querySelector("[name=email]").value.trim();
      const password = form.querySelector("[name=password]").value;
      const nickname = form.querySelector("[name=nickname]")?.value.trim();
      if (authMode === "register" && !validNick(nickname)) { api.ui.toast("Ник от 3 до 24 символов"); return; }
      if (authMode === "register" && password.length < 8) { api.ui.toast("Пароль хотя бы 8 символов"); return; }
      busy = true;
      paintAccount();
      try {
        await loadClient();
        const res = authMode === "register"
          ? await client.auth.signUp({ email, password, options: { data: { nickname } } })
          : await client.auth.signInWithPassword({ email, password });
        if (res.error) throw res.error;
        if (!res.data.session) {
          authMode = "login";
          api.ui.toast("Письмо отправлено. Подтверди почту и войди");
        } else await enter(res.data.user);
      } catch (err) {
        api.ui.toast(explain(err));
      } finally {
        busy = false;
        paintAccount();
      }
    };

    const validNick = v => { const n = (v || "").trim().length; return n >= 3 && n <= 24; };

    const cleanCode = v => {
      const c = String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
      return c.length === 8 ? c : "";
    };
    const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map(n => CODE_CHARS[n % CODE_CHARS.length]).join("");

    const keyOf = t => api.lib.trackKey(t);
    const hostOf = r => [...r.members.values()].sort((a, b) => (b.creator - a.creator) || (a.joinedAt - b.joinedAt) || (a.id < b.id ? -1 : 1))[0]?.id;
    const isHost = () => !!room && room.host === me?.id;
    const canControl = () => isHost() || room?.mode === "all";

    const presence = () => ({ id: me.id, nickname: me.nickname, avatar: me.avatar || "", looked: me.looked, joinedAt: room.joinedAt, creator: room.creator });
    const announce = () => { if (room?.live) room.ch.track(presence()); };
    const send = (event, payload) => { if (room?.live) room.ch.send({ type: "broadcast", event, payload }); };

    const target = s => s.position + (s.paused ? 0 : (Date.now() - s.got) / 1000);

    const localState = () => {
      const t = api.player.current();
      if (!t) return null;
      return { key: keyOf(t), track: people.pack(t), position: api.audio.currentTime || 0, paused: api.audio.paused, by: me.id };
    };

    const matches = (a, b) => a && b && a.key === b.key && a.paused === b.paused && Math.abs(a.position - target(b)) < DRIFT;

    const share = force => {
      if (!room?.live || !canControl()) return;
      const s = localState();
      if (!s || (!force && matches(s, room.state))) return;
      room.state = { ...s, got: Date.now() };
      room.follow = true;
      send("state", s);
      paintRoom();
    };

    const welcome = () => {
      if (!isHost()) return;
      send("mode", { mode: room.mode, by: me.id });
      share(true);
    };

    const apply = async () => {
      const s = room?.state;
      if (!s || !room.follow || s.by === me.id) return;
      if (s.track.local) return;
      const cur = api.player.current();
      if (!cur || keyOf(cur) !== s.key) {
        room.wantSeek = true;
        room.applying = s.key;
        const t = people.unpack(s.track);
        room.applying = keyOf(t);
        await api.player.playList([t], 0, { mix: "off" });
        if (room?.state?.paused) api.player.pause();
        return;
      }
      if (s.paused && !api.audio.paused) api.player.pause();
      if (!s.paused && api.audio.paused) await api.player.play();
      if (Math.abs((api.audio.currentTime || 0) - target(s)) > DRIFT) api.player.seek(target(s));
    };

    const onState = p => {
      if (!room || !p?.track || typeof p.key !== "string") return;
      const sender = room.members.get(p.by);
      if (!sender || (p.by !== room.host && room.mode !== "all")) return;
      const position = Number(p.position);
      const changed = room.state?.key !== p.key;
      room.state = { key: p.key, track: p.track, position: isFinite(position) ? Math.max(0, position) : 0, paused: !!p.paused, by: p.by, got: Date.now() };
      if (changed && p.track.local) api.ui.toast("Хост включил файл со своего компьютера, его у тебя нет");
      apply();
      paintRoom();
    };

    const onPresence = () => {
      if (!room) return;
      const before = room.members;
      room.members = new Map();
      for (const list of Object.values(room.ch.presenceState())) {
        const p = list[list.length - 1];
        if (!p?.id) continue;
        room.members.set(p.id, { id: p.id, nickname: clip(p.nickname, 24), avatar: safeUrl(p.avatar), looked: Number(p.looked) || 0, joinedAt: Number(p.joinedAt) || 0, creator: p.creator ? 1 : 0 });
      }
      if (before.size) room.members.forEach((m, id) => { if (!before.has(id) && id !== me.id) api.ui.toast(`${m.nickname} теперь в комнате`); });
      if (room.members.size > 1) badges.mark("friends", 1);
      if (room.creator) badges.mark("dj", room.members.size - 1);
      const host = hostOf(room);
      const promoted = room.host && room.host !== me.id && host === me.id;
      const foundHost = host && host !== room.host && host !== me.id;
      room.host = host;
      if (foundHost) send("hello", { by: me.id });
      if (promoted) api.ui.toast("Теперь ты хост комнаты");
      welcome();
      paintRoom();
      people.load([...room.members.values()]).then(got => { if (got && room) { paintRoom(); paintChat(); } });
    };

    const addChat = p => {
      const from = room?.members.get(p?.by);
      const text = clip(p?.text, 300).trim();
      if (!from || !text) return;
      room.chat.push({ nickname: from.nickname, avatar: from.avatar, id: from.id, text });
      room.chat = room.chat.slice(-100);
      paintChat();
      if (from.id !== me.id && !roomRoot.isConnected) api.ui.toast(`${from.nickname}: ${clip(text, 60)}`);
    };

    const floatReaction = emoji => {
      if (!REACTIONS.includes(emoji)) return;
      const el = document.createElement("div");
      el.className = "float-react";
      el.textContent = emoji;
      el.style.left = 30 + Math.random() * 40 + "vw";
      el.onanimationend = () => el.remove();
      document.body.appendChild(el);
    };

    const join = async (code, creator) => {
      if (!me) { api.ui.toast("Сначала войди в аккаунт"); api.ui.navigate("page", "account"); return; }
      leave();
      const ch = client.channel("room:" + code, { config: { broadcast: { self: false }, presence: { key: me.id } } });
      const mine = room = { code, ch, creator: creator ? 1 : 0, joinedAt: Date.now(), live: false, members: new Map(), host: null, mode: "host", chat: [], state: null, follow: true, applying: null, wantSeek: false };
      const here = fn => msg => { if (room === mine) fn(msg?.payload); };
      ch.on("presence", { event: "sync" }, here(onPresence))
        .on("broadcast", { event: "state" }, here(onState))
        .on("broadcast", { event: "hello" }, here(welcome))
        .on("broadcast", { event: "chat" }, here(addChat))
        .on("broadcast", { event: "react" }, here(p => floatReaction(p?.emoji)))
        .on("broadcast", { event: "mode" }, here(p => {
          if (p?.by !== room.host) return;
          room.mode = p.mode === "all" ? "all" : "host";
          paintRoom();
        }))
        .subscribe(async status => {
          if (room !== mine) return;
          if (status === "SUBSCRIBED") {
            mine.live = true;
            friendActivity?.roomChanged();
            await ch.track(presence());
            paintRoom();
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            mine.live = false;
            friendActivity?.roomChanged();
            api.ui.toast("Связь с комнатой прервалась, переподключаюсь");
            paintRoom();
          }
        });
      paintRoom();
      if (!creator) setTimeout(() => {
        if (room === mine && mine.live && mine.members.size < 2) api.ui.toast("В комнате никого нет, проверь код");
      }, 4000);
    };

    const leave = () => {
      if (!room) return;
      const { ch } = room;
      room = null;
      friendActivity?.roomChanged();
      client?.removeChannel(ch);
      paintRoom();
    };

    const searchPeople = async q => {
      const text = q.trim().replace(/[%_\\]/g, "\\$&");
      if (text.length < 2) { found = []; paintPeople(); return; }
      const { data, error } = await client.from("profiles").select("id, nickname, avatar_url").ilike("nickname", `%${text}%`).neq("id", me.id).limit(8);
      if (error) { api.ui.toast(explain(error)); return; }
      found = data.map(p => ({ id: p.id, nickname: p.nickname, avatar: p.avatar_url, looked: people.looked(p.id) }));
      paintPeople();
      if (await people.load(found)) paintPeople();
    };

    const invite = id => {
      const ch = client.channel("inbox:" + id, { config: { broadcast: { self: false, ack: true } } });
      const code = room.code;
      ch.subscribe(async status => {
        if (status !== "SUBSCRIBED") return;
        const res = await ch.send({ type: "broadcast", event: "invite", payload: { code, id: me.id, nickname: me.nickname, avatar: me.avatar || "" } });
        api.ui.toast(res === "ok" ? "Приглашение отправлено. Друг увидит его, если Crystalfy открыт" : "Не получилось отправить приглашение");
        client.removeChannel(ch);
      });
    };

    const showPerson = anchor => {
      const id = anchor.dataset.who;
      const person = room?.members.get(id) || found.find(p => p.id === id) || room?.chat.findLast(m => m.id === id);
      if (person) profile.open(person, anchor, () => (id === me.id ? '<button class="btn ghost" data-pro-edit>Оформить профиль</button>' : room && !room.members.has(id) ? `<button class="btn" data-pro-invite="${esc(id)}">Позвать в комнату</button>` : ""));
    };
    const popClick = e => {
      if (e.target.closest("[data-pro-edit]")) profile.edit("main");
      const guest = e.target.closest("[data-pro-invite]");
      if (guest && room) { invite(guest.dataset.proInvite); profile.close(); }
    };
    document.addEventListener("click", popClick);

    const setupNote = () => `<div class="empty"><b>Аккаунты еще не подключены</b><br>Владельцу программы нужно один раз создать бесплатный проект Supabase и вписать его адрес и публичный ключ. Инструкция в файле ACCOUNTS.md, поля для проверки есть в настройках плагина «Аккаунт и комнаты».</div>`;

    const paintAccount = () => {
      if (!configured()) { accountRoot.innerHTML = `<h1>Аккаунт</h1>${setupNote()}`; return; }
      if (!me) {
        const reg = authMode === "register";
        accountRoot.innerHTML = `<h1>${reg ? "Создать аккаунт" : "Вход"}</h1><div class="sub">С ним лайки и плейлисты есть на всех устройствах, а друзья могут слушать вместе с тобой. Музыка играет и без него</div>
          <form class="soc-card auth">
            <div class="seg"><button type="button" class="${reg ? "" : "active"}" data-auth="login">Вход</button><button type="button" class="${reg ? "active" : ""}" data-auth="register">Регистрация</button></div>
            ${reg ? '<input class="field" name="nickname" placeholder="Ник" maxlength="24" autocomplete="nickname" required>' : ""}
            <input class="field" name="email" type="email" placeholder="Почта" autocomplete="email" required>
            <input class="field" name="password" type="password" placeholder="Пароль" autocomplete="${reg ? "new-password" : "current-password"}" required>
            <button class="btn" ${busy ? "disabled" : ""}>${busy ? "Секунду…" : reg ? "Создать" : "Войти"}</button>
          </form>`;
        return;
      }
      if (!accountRoot.contains(Crystal.profileEditor.el)) {
        accountRoot.innerHTML = "<h1>Профиль</h1>";
        accountRoot.append(Crystal.profileEditor.el);
      }
      Crystal.profileEditor.paint();
    };

    const paintPeople = () => {
      const box = roomRoot.querySelector("[data-found]");
      if (box) box.innerHTML = found.map(p => `<div class="person" data-who="${esc(p.id)}" data-hover>${avatar(p, 34)}<b>${nameOf(p)}</b><button class="chip" data-invite="${esc(p.id)}">Позвать</button></div>`).join("");
    };

    const paintChat = () => {
      const box = roomRoot.querySelector("[data-chat]");
      if (!box) return;
      box.innerHTML = room.chat.length ? room.chat.map(m => `<div class="msg ${m.id === me.id ? "mine" : ""}" data-hover><button data-who="${esc(m.id)}">${avatar(m, 28)}</button><div><small>${nameOf(m)}</small><p>${esc(m.text)}</p></div></div>`).join("") : '<div class="hint">Пока тихо. Напиши первым</div>';
      box.scrollTop = box.scrollHeight;
    };

    const paintRoom = () => {
      if (!configured() || !me) {
        roomRoot.dataset.kind = "";
        roomRoot.innerHTML = `<h1>Слушать вместе</h1>${configured() ? '<div class="empty"><b>Нужен аккаунт</b><br>Чтобы друзья видели, кто ты<br><br><button class="btn" data-go-account>Войти</button></div>' : setupNote()}`;
        return;
      }
      if (!room) {
        roomRoot.dataset.kind = "";
        roomRoot.innerHTML = `<h1>Слушать вместе</h1><div class="sub">Один трек, одна секунда, все в одной комнате</div>
          <div class="soc-grid"><div class="soc-card"><h3>Создать комнату</h3><p>Ты хост: что играет у тебя, играет у всех.</p><button class="btn" data-create>Создать</button></div>
          <div class="soc-card"><h3>Зайти по коду</h3><p>Код дает тот, кто создал комнату.</p><form class="key-field" data-join><input class="field code" maxlength="9" placeholder="ABCD2345" autocomplete="off"><button class="btn">Зайти</button></form></div></div>`;
        return;
      }
      if (roomRoot.dataset.kind !== room.code) {
        roomRoot.dataset.kind = room.code;
        roomRoot.innerHTML = `<div class="room-head"><div><small>Комната</small><h1 data-copy title="Скопировать код">${room.code}</h1></div><button class="btn ghost" data-leave>Выйти</button></div>
          <div data-status></div>
          <div class="soc-grid"><div class="soc-card"><h3>В комнате</h3><div data-members></div><div data-mode></div>
            <h3>Позвать по нику</h3><input class="field" data-people placeholder="Начни вводить ник" autocomplete="off"><div data-found></div></div>
          <div class="soc-card chat"><h3>Чат</h3><div class="msgs" data-chat></div>
            <div class="reacts">${REACTIONS.map(r => `<button data-react="${r}">${r}</button>`).join("")}</div>
            <form class="key-field" data-say><input class="field" maxlength="300" placeholder="Сообщение" autocomplete="off"><button class="btn">Отправить</button></form></div></div>`;
        paintChat();
        paintPeople();
      }
      const s = room.state;
      roomRoot.querySelector("[data-status]").innerHTML = `<div class="soc-card now">${!room.live ? "<b>Подключаюсь…</b>" : s ? `<div><small>${s.paused ? "На паузе" : "Сейчас слушаете"}</small><b>${esc(clip(s.track.title, 200))}</b><span>${esc(clip(s.track.artist, 200))}</span></div>` : "<b>Включи любой трек, и он заиграет у всех</b>"}
        ${room.follow ? "" : '<button class="btn" data-follow>Вернуться к комнате</button>'}</div>`;
      roomRoot.querySelector("[data-members]").innerHTML = [...room.members.values()].map(m => `<div class="person" data-who="${esc(m.id)}">${avatar(m, 38, true)}<b>${nameOf(m)}</b>${m.id === room.host ? "<em>хост</em>" : ""}</div>`).join("");
      roomRoot.querySelector("[data-mode]").innerHTML = isHost()
        ? `<label class="row-toggle"><span>Музыку могут включать все</span><span class="switch"><input type="checkbox" data-all ${room.mode === "all" ? "checked" : ""}><i></i></span></label>`
        : `<div class="hint">${room.mode === "all" ? "Музыку могут включать все" : "Музыкой управляет хост"}</div>`;
    };

    const paintAll = () => { paintChip(); paintAccount(); paintRoom(); };

    const mount = root => view => {
      const focused = lastFocus?.isConnected === false && root.contains(lastFocus) ? lastFocus : null;
      view.appendChild(root);
      focused?.focus();
      if (root === roomRoot) paintChat();
      else if (me) {
        Crystal.profileEditor.paint();
        people.renew().catch(e => console.warn("profile", e.message));
      }
    };
    let lastFocus = null;
    const trackFocus = e => { lastFocus = e.target; };
    const dropFocus = e => { if (e.target.isConnected && document.contains(e.target)) setTimeout(() => { if (e.target.isConnected && document.activeElement !== e.target && lastFocus === e.target) lastFocus = null; }); };
    [accountRoot, roomRoot].forEach(r => {
      r.addEventListener("focusin", trackFocus);
      r.addEventListener("focusout", dropFocus);
    });

    accountRoot.addEventListener("submit", e => {
      if (!e.target.matches(".auth")) return;
      e.preventDefault();
      if (!busy) submitAuth(e.target);
    });
    accountRoot.addEventListener("click", e => {
      const mode = e.target.closest("[data-auth]");
      if (mode) { authMode = mode.dataset.auth; paintAccount(); }
      else if (e.target.closest("[data-logout]")) signOut();
    });

    let peopleTimer = 0;
    roomRoot.addEventListener("input", e => {
      if (!e.target.matches("[data-people]")) return;
      clearTimeout(peopleTimer);
      const q = e.target.value;
      peopleTimer = setTimeout(() => { if (room) searchPeople(q); }, 350);
    });
    roomRoot.addEventListener("submit", e => {
      e.preventDefault();
      const input = e.target.querySelector("input");
      if (e.target.matches("[data-join]")) {
        const code = cleanCode(input.value);
        if (code) join(code, false);
        else api.ui.toast("В коде 8 букв и цифр");
      } else if (e.target.matches("[data-say]") && room && input.value.trim()) {
        const p = { by: me.id, text: input.value.trim() };
        send("chat", p);
        addChat(p);
        input.value = "";
      }
    });
    roomRoot.addEventListener("change", e => {
      if (!e.target.matches("[data-all]") || !isHost()) return;
      room.mode = e.target.checked ? "all" : "host";
      send("mode", { mode: room.mode, by: me.id });
      paintRoom();
    });
    roomRoot.addEventListener("click", async e => {
      const t = e.target;
      if (t.closest("[data-create]")) { await join(newCode(), true); return; }
      if (t.closest("[data-go-account]")) { api.ui.navigate("page", "account"); return; }
      if (t.closest("[data-leave]")) { leave(); return; }
      if (t.closest("[data-follow]")) { room.follow = true; apply(); paintRoom(); return; }
      const react = t.closest("[data-react]");
      if (react) { send("react", { emoji: react.dataset.react }); floatReaction(react.dataset.react); return; }
      const inv = t.closest("[data-invite]");
      if (inv) { invite(inv.dataset.invite); return; }
      const who = t.closest("[data-who]");
      if (who) { showPerson(who); return; }
      if (t.closest("[data-copy]")) {
        await navigator.clipboard.writeText(room.code).catch(() => {});
        api.ui.toast("Код скопирован, отправь его другу");
      }
    });

    api.on("trackchange", t => {
      if (!room || !t) return;
      if (canControl()) { if (room.applying !== keyOf(t)) share(); }
      else if (room.state && keyOf(t) !== room.state.key && room.applying !== keyOf(t)) {
        room.follow = false;
        api.ui.toast("Ты включил свое. Вернуться можно на странице «Слушать вместе»");
        paintRoom();
      }
    });
    const settle = () => { if (room && canControl() && !room.wantSeek) share(); };
    api.on("play", settle);
    api.on("pause", settle);
    let lastTime = 0;
    api.on("time", now => {
      const jumped = Math.abs(now - lastTime) > 1.5;
      lastTime = now;
      if (!room) return;
      const cur = api.player.current();
      if (room.wantSeek && room.state && cur && keyOf(cur) === room.state.key && api.audio.duration > 0) {
        room.wantSeek = false;
        room.applying = null;
        if (Math.abs(now - target(room.state)) > 1) api.player.seek(target(room.state));
        return;
      }
      if (jumped) settle();
    });
    api.on("profile", () => { announce(); paintAll(); });
    api.interval(() => { if (isHost() && room.members.size > 1 && !room.wantSeek) welcome(); }, 5000);

    api.ui.addPage({ id: "together", title: "Слушать вместе", icon: ICON.room, render: mount(roomRoot) });
    api.ui.addPage({ id: "account", title: "Аккаунт", hidden: true, icon: ICON.user, render: mount(accountRoot) });
    friendActivity = Crystal.friends?.start(api, config, {
      code: () => room?.live ? room.code : null,
      join: code => { if (!cleanCode(code)) return; join(code, false); api.ui.navigate("page", "together"); }
    });
    api.ui.addCommand({ title: "Создать комнату и слушать вместе", run: () => { api.ui.navigate("page", "together"); if (me && !room) join(newCode(), true); } });

    this.settings = el => {
      el.innerHTML = `<div class="key-field"><input class="field" data-k="url" placeholder="https://xxxx.supabase.co" value="${esc(api.storage.get("url", ""))}"></div>
        <div class="key-field"><input class="field" data-k="key" placeholder="Публичный ключ (publishable или anon)" value="${esc(api.storage.get("key", ""))}"><button class="btn ghost">Сохранить</button></div>
        <div class="hint">Нужно только для проверки. Для всех пользователей адрес и ключ вписываются один раз в файл app/js/config.js. Секретный ключ service_role сюда вставлять нельзя.</div>`;
      el.querySelector("button").onclick = () => {
        el.querySelectorAll("[data-k]").forEach(i => api.storage.set(i.dataset.k, i.value.trim()));
        api.ui.toast("Сохранено, перезапускаю");
        setTimeout(() => location.reload(), 700);
      };
    };

    const comeBack = async () => {
      if (me || busy || returning || disposed || !configured() || !localStorage.getItem("cf.auth")) return;
      returning = true;
      clearTimeout(retry);
      try {
        const { data } = await (await loadClient()).auth.getSession();
        if (data.session && !disposed && !me) await enter(data.session.user);
      } catch (err) {
        if (!missed) api.ui.toast(explain(err));
        missed = true;
      } finally {
        returning = false;
        if (!me) retry = api.timeout(comeBack, 30000);
      }
    };
    const onShow = () => { if (!document.hidden) comeBack(); };
    window.addEventListener("online", comeBack);
    document.addEventListener("visibilitychange", onShow);

    paintAll();
    comeBack();

    api.onDispose(() => {
      disposed = true;
      window.removeEventListener("online", comeBack);
      document.removeEventListener("visibilitychange", onShow);
      Crystal.account = null;
      document.removeEventListener("click", popClick);
      profile.close();
      leave();
      people.leave();
      if (inbox) client.removeChannel(inbox);
      client?.auth.stopAutoRefresh();
      chip.remove();
      accountRoot.remove();
      roomRoot.remove();
      document.querySelector(".invite")?.remove();
    });
  }
});
