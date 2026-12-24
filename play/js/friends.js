"use strict";

Crystal.friends = (() => {
  const { ui, profile, people, knock, chime, pace, sparks, friendsView: view } = Crystal;
  const { esc, toast } = ui;
  const { cards, ICON } = view;
  const PAGE = 50;
  const FRESH = 10 * 60000;
  const AGAIN = 60000;
  const BEAT = 25000;
  const GATHER = 1500;
  const BRIEF = 12;
  const CLOSING = 220;
  const empty = () => ({ friends: [], incoming: [], outgoing: [] });
  const unread = p => Number(p.unread) || 0;
  const circle = list => list.friends.map(p => p.id).join();
  const inOrder = (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
  const errors = {
    signin: "Войди в аккаунт снова",
    friend_not_found: "Такого пользователя нет",
    friend_self: "Это твой ник",
    friend_already: "Вы уже друзья",
    friend_pending: "Заявка между вами уже есть",
    friend_request_missing: "На эту заявку уже ответили",
    friend_required: "Писать и звать можно только друзей",
    message_invalid: "В сообщении может быть до 2000 символов",
    friend_migration: "Друзья пока не настроены на сервере",
    PGRST202: "Друзья пока не настроены на сервере",
    friend_network: "Сервер не отвечает, проверь интернет",
    friend_bad_server: "Не получилось подключиться к серверу",
    room_unavailable: "Комната уже закрыта",
    room_request_missing: "Запрос уже закончился"
  };
  const explain = e => errors[e?.code] || errors[e?.message || e] || "Не получилось, попробуй еще раз";
  let live = null;

  const rpc = async (account, config, name, args = {}) => {
    const { url, key } = config();
    const invoke = window.__TAURI__?.core?.invoke;
    if (invoke && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)) {
      const { data, error } = await account.client.auth.getSession();
      if (error || !data.session || data.session.user.id !== account.id || Crystal.account !== account) throw new Error("signin");
      return invoke(name, { session: { url, key, accessToken: data.session.access_token }, args });
    }
    return direct(account, name, args);
  };
  const direct = async (account, name, args = {}) => {
    if (Crystal.account !== account) throw new Error("signin");
    const { data, error } = await account.client.rpc(name, args);
    if (error) throw error;
    return data;
  };

  const profileButtons = (p, whole = false) => {
    if (!live || !Crystal.account || !p.id || Crystal.account.id === p.id) return "";
    const { kind, request } = live.relation(p.id);
    const id = esc(p.id);
    if (kind === "friend") return live.actions(p.id, whole);
    const look = whole ? "" : view.look;
    if (kind === "incoming") return `${look}<button class="btn" data-friend-profile-accept="${esc(request)}">${ICON.sent}<span>Принять заявку</span></button>`;
    if (kind === "outgoing") return `${look}<button class="btn ghost" disabled>${ICON.clock}<span>Заявка отправлена</span></button>`;
    return `${look}<button class="btn" data-friend-profile-add="${id}">${ICON.add}<span>Добавить в друзья</span></button>`;
  };
  const profileNow = p => (live && live.relation(p.id).kind === "friend" ? view.now(live.activity(p.id)) : "");
  const profileCorner = p => (live && live.relation(p.id).kind === "friend" ? view.gift(p.id) : "");

  const start = (api, config, rooms = null) => {
    const root = document.createElement("div");
    root.className = "soc friends-page";
    const desk = document.createElement("section");
    desk.className = "dm glass";
    desk.setAttribute("aria-label", "Личные сообщения");
    desk.dataset.stage = "";
    let account = null;
    let list = empty();
    let activity = new Map();
    let tab = "all";
    let chat = null;
    let query = "";
    let matches = [];
    let listError = "";
    let loading = false;
    let disposed = false;
    let mutating = false;
    let sending = false;
    let polling = null;
    let again = false;
    let listTicket = 0;
    let historyTicket = 0;
    let searchTicket = 0;
    let searchTimer = 0;
    let signal = 0;
    let signalled = 0;
    let sharing = false;
    let suppressed = false;
    let offered = false;
    let publishing = null;
    let publishAgain = false;
    let published = "";
    let publishedAt = 0;
    let counts = null;
    let leaving = 0;
    let doors = new Set();
    const heard = new Set();
    const sent = new Map();
    const calling = new Set();
    const drafts = new Map();
    const written = new WeakMap();

    const slot = document.querySelector("#socialTop");
    let button = null;
    if (slot) {
      button = document.createElement("button");
      button.className = "nav-item friend-top";
      button.dataset.page = "friends";
      button.innerHTML = ICON.people + "<span>Друзья</span>";
      slot.prepend(button);
    }

    const find = sel => root.querySelector(sel) || desk.querySelector(sel);
    const put = (sel, html) => {
      const el = find(sel);
      if (!el || written.get(el) === html) return false;
      written.set(el, html);
      el.innerHTML = html;
      return true;
    };
    const visible = () => api.state.view === "page" && api.state.param === "friends" && !document.hidden;
    const current = a => !disposed && account === a && Crystal.account === a;
    const run = (a, name, args) => rpc(a, config, name, args);
    const friendOf = id => list.friends.find(p => p.id === id);
    const activityOf = id => activity.get(id);
    const inside = id => !!rooms?.code() && rooms.has(id);
    const talking = id => chat?.id === id && !pace.away();
    const watching = () => visible() || !!chat && !document.hidden;
    const lookOf = id => people.of({ id }).look;
    const voiceOf = id => lookOf(id)?.voice || "";
    const enliven = (id, body) => { if (lookOf(id)) sparks.burst(desk, sparks.of(body)); };
    const storageKey = a => "shareListening." + a.id;
    const relation = id => {
      if (friendOf(id)) return { kind: "friend" };
      const wants = list.incoming.find(p => p.id === id);
      if (wants) return { kind: "incoming", request: wants.request_id };
      return { kind: list.outgoing.some(p => p.id === id) ? "outgoing" : "" };
    };

    const navBadge = () => {
      const nav = document.querySelector('.nav-item[data-page="friends"]');
      if (!nav) return;
      const n = list.incoming.length + list.friends.reduce((sum, p) => sum + unread(p), 0);
      let badge = nav.querySelector(".friends-badge");
      if (!badge) {
        badge = document.createElement("em");
        badge.className = "friends-badge";
        nav.append(badge);
      }
      badge.hidden = !n;
      badge.textContent = n ? view.count(n) : "";
      nav.setAttribute("aria-label", n ? `Друзья, нового: ${n}` : "Друзья");
    };

    const paintHead = () => {
      root.querySelectorAll?.(".seg [data-friend-tab]").forEach(b => {
        b.classList.toggle("active", b.dataset.friendTab === tab);
        b.setAttribute("aria-selected", b.dataset.friendTab === tab);
      });
      put("[data-friend-count]", list.friends.length ? String(list.friends.length) : "");
      put("[data-friend-new]", view.badge(list.incoming.length));
      const share = find("[data-activity-share]");
      if (share) share.checked = sharing;
      put("[data-friend-sound]", chime.settings().on ? ICON.bell : ICON.mute);
    };
    const paintList = () => {
      navBadge();
      paintHead();
      put("[data-friend-room-line]", rooms?.code() ? view.line(rooms.size()) : "");
      const trouble = listError ? `<div class="fr-none">${esc(listError)}<button class="chip" data-friend-refresh>Повторить</button></div>` : "";
      put("[data-friend-list]", trouble + (list.friends.length ? view.friends(list.friends, { activityOf, inside }) : trouble ? "" : loading ? '<div class="fr-none">Загружаю</div>' : view.nobody));
      put("[data-friend-requests]", view.requests(list));
      paintFound();
      paintTop();
    };
    const paintFound = () => put("[data-friend-found]", view.found(matches, { query, relation }));
    const paintTop = () => {
      const p = chat && friendOf(chat.id);
      if (p) put("[data-friend-top]", view.top(p, { activityOf, inside }));
    };
    const paintHistory = (scroll = false, older = false) => {
      const el = find("[data-friend-history]");
      if (!el || !chat) return;
      const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 70;
      const height = el.scrollHeight;
      const from = el.scrollTop;
      if (!put("[data-friend-history]", view.history(chat, { me: account.id, room: rooms?.code() || "", lookOf })) && !scroll) return;
      if (older) el.scrollTop = from + el.scrollHeight - height;
      else if (scroll || atEnd) el.scrollTop = el.scrollHeight;
    };
    const paintChat = () => {
      root.classList.toggle("friend-chat-open", !!chat);
      if (!chat) {
        desk.classList.add("out");
        leaving = setTimeout(() => desk.remove(), CLOSING);
        return;
      }
      clearTimeout(leaving);
      desk.classList.remove("out");
      if (desk.dataset.chat !== chat.id || !desk.innerHTML) {
        desk.dataset.chat = chat.id;
        desk.innerHTML = view.chat;
        const input = find("[name=message]");
        if (input) input.value = drafts.get(chat.id) || "";
      }
      if (!desk.isConnected) document.body.append(desk);
      paintTop();
      paintHistory(true);
    };
    const paint = () => {
      root.innerHTML = account ? view.frame({ tab, rooms: !!rooms, nick: people.me?.nickname || "" }) : view.door;
      paintList();
    };
    const turn = next => {
      if (tab === next) return;
      tab = next;
      query = "";
      matches = [];
      paint();
      if (tab !== "add") return;
      list.incoming.forEach(p => knock.close("friend:" + p.id));
      find("[data-friend-find]")?.focus();
    };

    const payload = () => {
      const t = api.player.current();
      const playing = t && !api.audio.paused;
      const open = sharing && !suppressed;
      return {
        share_activity: open,
        title: open && playing ? String(t.title || "").slice(0, 200) : null,
        artist: open && playing ? String(t.artist || "").slice(0, 200) : null,
        live_room: open ? rooms.code() : null
      };
    };
    const publish = async (force = false) => {
      if (!rooms || !account || disposed || (!sharing && !force)) return;
      if (publishing) { publishAgain = true; return publishing; }
      const a = account;
      const what = payload();
      const signature = JSON.stringify(what);
      if (!force && signature === published && Date.now() - publishedAt < BEAT) return;
      publishing = direct(a, "friend_activity_update", what).then(() => {
        if (!current(a)) return;
        published = signature;
        publishedAt = Date.now();
      }, () => {});
      await publishing;
      publishing = null;
      if (publishAgain) { publishAgain = false; await publish(true); }
    };
    const share = async on => {
      if (!account) return;
      sharing = on;
      suppressed = false;
      api.storage.set(storageKey(account), on);
      paintHead();
      await publish(true);
    };
    const clear = async () => {
      if (!rooms || !account || (!sharing && !published)) return;
      suppressed = true;
      if (publishing) await publishing;
      await publish(true);
    };
    const offerSharing = () => {
      if (!rooms || !account || offered || !list.friends.length || api.audio.paused || !api.player.current()) return;
      if (api.storage.get(storageKey(account), null) !== null) return;
      offered = true;
      knock.show({ key: "share", icon: ICON.people, title: "Показать друзьям, что играет?", text: "Песню и комнату увидят только они", yes: "Показывать", no: "Не надо", run: () => share(true), skip: () => share(false) });
    };
    const roomChanged = () => {
      if (sharing && !suppressed) publish();
      paintList();
      if (chat) paintHistory();
    };

    const markRead = async (a, id, ids) => {
      try {
        await run(a, "message_read", { other_id: id, message_ids: ids });
        if (current(a)) await refreshList();
      } catch { return; }
    };
    const write = async (a, id, body) => {
      await run(a, "message_send", { other_id: id, message_body: body });
      rooms?.nudge(id);
      if (current(a) && chat?.id === id) await refreshHistory(false, true);
    };
    const pressed = (kind, id) => Date.now() - (sent.get(kind + id) || 0) < AGAIN;
    const reach = async (id, work) => {
      const a = account;
      if (!rooms || !a || calling.has(id)) return;
      calling.add(id);
      try {
        await work(a);
      } catch (e) {
        if (current(a)) toast(explain(e));
      } finally {
        calling.delete(id);
      }
    };
    const call = (id, answer = false) => reach(id, async a => {
      if (!answer && pressed("invite", id)) { toast("Приглашение уже у друга, подожди ответа"); return; }
      const code = await rooms.open();
      if (!current(a)) return;
      if (!code) { toast("Не получилось открыть комнату, попробуй еще раз"); return; }
      await write(a, id, cards.invite(code));
      sent.set("invite" + id, Date.now());
      toast(answer ? "Комната открыта для друга" : "Приглашение отправлено");
    });
    const ask = id => reach(id, async a => {
      if (pressed("ask", id)) { toast("Запрос уже у друга, подожди ответа"); return; }
      await write(a, id, cards.ask);
      sent.set("ask" + id, Date.now());
      toast("Запрос отправлен. Когда друг пустит, музыка включится сама");
    });
    const enter = (id, code) => {
      knock.close("room:" + id);
      sent.delete("ask" + id);
      rooms.join(code);
    };

    const answerDoor = async (request, yes) => {
      const a = account;
      if (yes && !rooms.code()) { toast("Ты уже вышел из комнаты"); return; }
      try {
        await direct(a, "room_join_respond", { request_id: request, accept_request: yes, live_room: yes ? rooms.code() : null });
      } catch (e) {
        if (current(a)) toast(explain(e));
      }
    };
    const hearDoors = incoming => {
      const now = new Set(incoming.map(r => r.id));
      doors.forEach(id => { if (!now.has(id)) knock.close("door:" + id); });
      incoming.forEach(r => {
        const who = friendOf(r.sender_id);
        if (doors.has(r.id) || !who) return;
        chime.ring("call", { voice: voiceOf(who.id) });
        knock.show({ key: "door:" + r.id, who: view.person(who), text: "просится в комнату", yes: "Пустить", no: "Не сейчас", run: () => answerDoor(r.id, true), skip: () => answerDoor(r.id, false) });
      });
      doors = now;
    };
    const hearCard = (a, p, m) => {
      const card = cards.read(m.body);
      const at = rooms.code();
      const seen = () => markRead(a, p.id, [m.id]);
      if (card.kind === "invite") {
        if (at === card.code) { seen(); return; }
        if (!at && Date.now() - (sent.get("ask" + p.id) || 0) < FRESH) {
          enter(p.id, card.code);
          toast(`${p.nickname} пускает тебя в комнату`);
          seen();
          return;
        }
      }
      chime.ring("call", { voice: voiceOf(p.id), soft: talking(p.id) });
      if (talking(p.id)) return;
      const words = card.kind === "invite"
        ? { text: at ? "зовет к себе, из этой комнаты ты выйдешь" : "зовет слушать вместе", yes: "Зайти", run: () => { enter(p.id, card.code); rooms.show(); seen(); } }
        : { text: at ? "просится в комнату" : "хочет слушать вместе", yes: at ? "Пустить" : "Позвать", no: "Не сейчас", run: () => { call(p.id, true); seen(); } };
      knock.show({ key: "room:" + p.id, who: view.person(p), skip: seen, ...words });
    };
    const hearMessages = async (a, p, first) => {
      const rows = await run(a, "message_history", { other_id: p.id, before_id: null, page_size: Math.min(PAGE, unread(p) + 5) });
      if (!current(a)) return;
      const fresh = rows.filter(m => m.receiver_id === a.id && !m.read_at && !heard.has(m.id));
      fresh.forEach(m => heard.add(m.id));
      const card = rooms && fresh.findLast(m => cards.read(m.body) && (!first || Date.now() - new Date(m.created_at) < FRESH));
      if (card) hearCard(a, p, card);
      const last = fresh.at(-1);
      if (!first && last && !cards.read(last.body)) hearWords(p, last);
    };
    const hearWords = (p, m) => {
      chime.ring("message", { voice: voiceOf(p.id), soft: talking(p.id) });
      if (chat?.id === p.id) { knock.flash(); enliven(p.id, m.body); return; }
      knock.show({ key: "msg:" + p.id, who: view.person(p), text: people.clip(m.body, 90), yes: "Ответить", run: () => openChat(p.id), life: BRIEF });
    };
    const hearRequests = (a, before) => {
      const known = new Set(before.incoming.map(p => p.request_id));
      const fresh = visible() && tab === "add" ? [] : list.incoming.filter(p => !known.has(p.request_id));
      const befriended = before.outgoing.filter(p => friendOf(p.id));
      if (fresh.length || befriended.length) chime.ring("friend", { voice: voiceOf((fresh[0] || befriended[0]).id) });
      fresh.forEach(p => knock.show({ key: "friend:" + p.id, who: view.person(p), text: "хочет добавить тебя в друзья", yes: "Принять", run: () => respond(p.request_id, true) }));
      befriended.forEach(p => toast(`Теперь вы друзья: ${p.nickname}`));
    };
    const hearNews = async (a, before) => {
      const first = !counts;
      const known = counts || new Map();
      counts = new Map(list.friends.map(p => [p.id, unread(p)]));
      if (!first) hearRequests(a, before);
      await Promise.all(list.friends.filter(p => unread(p) && unread(p) !== known.get(p.id)).map(p => hearMessages(a, p, first).catch(() => counts?.delete(p.id))));
    };

    const refreshActivity = async (a, ticket) => {
      if (!rooms) return;
      let data = null;
      try { data = await direct(a, "friend_activity_list"); } catch { data = null; }
      if (!current(a) || ticket !== listTicket) return;
      activity = new Map((data?.activity || []).map(x => [x.id, x]));
      if (data) hearDoors(data.incoming || []);
    };
    const refreshList = async () => {
      const a = account;
      if (!a) return;
      const ticket = ++listTicket;
      try {
        const result = await run(a, "friends_list");
        if (!current(a) || ticket !== listTicket) return;
        const before = list;
        list = { friends: result?.friends || [], incoming: result?.incoming || [], outgoing: result?.outgoing || [] };
        listError = "";
        loading = false;
        if (circle(before) !== circle(list)) rooms?.listed();
        await refreshActivity(a, ticket);
        if (!current(a) || ticket !== listTicket) return;
        if (chat && !friendOf(chat.id)) { chat = null; paintChat(); }
        await hearNews(a, before);
        offerSharing();
        people.load([...list.friends, ...list.incoming, ...list.outgoing].map(view.person)).then(got => { if (got && current(a)) { written.delete(find("[data-friend-list]")); paintList(); paintHistory(); } });
      } catch (e) {
        if (current(a) && ticket === listTicket) listError = explain(e);
      } finally {
        if (current(a) && ticket === listTicket) { loading = false; paintList(); }
      }
    };
    const markShown = async (a, c) => {
      if (!current(a) || chat !== c || !talking(c.id)) return;
      const ids = c.rows.filter(m => m.receiver_id === a.id && !m.read_at).slice(-100).map(m => m.id);
      if (!ids.length) return;
      ids.forEach(id => heard.add(id));
      await markRead(a, c.id, ids);
      if (!current(a) || chat !== c) return;
      const read = new Set(ids);
      c.rows = c.rows.map(m => (read.has(m.id) ? { ...m, read_at: m.read_at || new Date().toISOString() } : m));
      paintHistory();
    };
    const refreshHistory = async (older = false, scroll = false) => {
      const a = account;
      const c = chat;
      if (!a || !c || (older && (!c.more || !c.rows.length))) return;
      const ticket = ++historyTicket;
      const first = !c.loaded;
      const mine = () => current(a) && chat === c && ticket === historyTicket;
      c.loading = true;
      if (!c.rows.length) paintHistory();
      try {
        const rows = await run(a, "message_history", { other_id: c.id, before_id: older ? c.rows[0].id : null, page_size: PAGE });
        if (!mine()) return;
        const fresh = c.loaded && !older && rows.filter(m => m.receiver_id === a.id && !m.read_at && !heard.has(m.id));
        if (fresh?.length) {
          fresh.forEach(m => heard.add(m.id));
          const last = fresh.at(-1);
          const p = friendOf(c.id);
          if (p && !cards.read(last.body)) hearWords(p, last);
        }
        const all = new Map(c.rows.map(m => [m.id, m]));
        const gap = !older && rows.length === PAGE && all.size && !rows.some(m => all.has(m.id));
        if (gap) all.clear();
        rows.forEach(m => all.set(m.id, m));
        if (older || !c.loaded || gap) c.more = rows.length === PAGE;
        c.loaded = true;
        c.rows = [...all.values()].sort(inOrder);
        c.error = "";
      } catch (e) {
        if (mine()) c.error = explain(e);
      }
      if (!mine()) return;
      c.loading = false;
      paintHistory(scroll, older);
      const waiting = first && c.rows.findLast(m => m.receiver_id === a.id && !m.read_at);
      if (waiting) enliven(c.id, waiting.body);
      await markShown(a, c);
    };
    const openChat = async id => {
      if (!friendOf(id)) { toast("Сначала добавь этого человека в друзья"); return; }
      if (chat?.id !== id) {
        chat = { id, rows: [], more: false, loaded: false, loading: false, error: "" };
        historyTicket++;
      }
      profile.close();
      ["room:", "msg:"].forEach(kind => knock.close(kind + id));
      paintChat();
      find("[name=message]")?.focus();
      await refreshHistory(false, true);
    };
    const closeChat = () => {
      if (!chat) return false;
      chat = null;
      historyTicket++;
      paintChat();
      return true;
    };

    const mutate = async (name, args, done, other = "") => {
      const a = account;
      if (!a || mutating) return false;
      mutating = true;
      try {
        await run(a, name, args);
        if (!current(a)) return false;
        if (other) rooms?.nudge(other);
        toast(done);
        await refreshList();
        return true;
      } catch (e) {
        if (current(a)) toast(explain(e));
        return false;
      } finally {
        mutating = false;
      }
    };
    const add = id => mutate("friend_request", { wanted_nickname: null, target_id: id }, "Заявка отправлена", id);
    const respond = (request, yes) => {
      const who = list.incoming.find(p => p.request_id === request)?.id || "";
      knock.close("friend:" + who);
      return mutate("friend_respond", { request_id: request, accept_request: yes }, yes ? "Теперь вы друзья" : "Заявка отклонена", yes ? who : "");
    };
    const search = async () => {
      const ticket = ++searchTicket;
      const text = query;
      try {
        const got = await people.find(text);
        if (ticket !== searchTicket) return;
        matches = got;
        paintFound();
        if (await people.load(got) && ticket === searchTicket) { written.delete(find("[data-friend-found]")); paintFound(); }
      } catch (e) {
        if (ticket === searchTicket) toast(people.explain(e));
      }
    };

    const poll = async (force = false) => {
      sync();
      if (!account || (document.hidden && !force)) return;
      if (polling) { again ||= force; return polling; }
      polling = (async () => {
        await refreshList();
        if (watching() && chat && !chat.loading && !sending) await refreshHistory();
      })();
      try { await polling; } finally { polling = null; }
      if (again) { again = false; await poll(true); }
    };
    const ping = () => {
      if (signal || !account) return;
      signal = api.timeout(() => {
        signal = 0;
        signalled = Date.now();
        poll(true);
      }, Math.max(150, signalled + GATHER - Date.now()));
    };
    const sync = () => {
      const next = Crystal.account;
      if (account === next) return;
      listTicket++;
      historyTicket++;
      searchTicket++;
      knock.clear();
      account = next;
      list = empty();
      activity = new Map();
      chat = null;
      tab = "all";
      query = "";
      matches = [];
      listError = "";
      loading = !!account;
      counts = null;
      doors = new Set();
      offered = false;
      suppressed = false;
      published = "";
      publishedAt = 0;
      [heard, sent, drafts].forEach(x => x.clear());
      sharing = !!(rooms && account && api.storage.get(storageKey(account), false));
      if (sharing) publish(true);
      desk.remove();
      root.classList.remove("friend-chat-open");
      paint();
      if (account) refreshList();
    };

    const part = (anchor, id) => {
      const p = friendOf(id);
      if (!p) return;
      ui.popover(anchor, [
        { label: "Удалить", hint: "переписка останется", run: () => { profile.close(); mutate("friend_remove", { other_id: id }, "Больше не в друзьях", id); } },
        { label: "Оставить", run() {} }
      ], `Удалить из друзей: ${p.nickname}`);
    };
    const anyone = id => [...list.friends, ...list.incoming, ...list.outgoing, ...matches].find(x => x.id === id);

    root.addEventListener("change", e => {
      if (rooms && e.target.matches("[data-activity-share]")) return share(e.target.checked);
    });
    root.addEventListener("input", e => {
      if (!e.target.matches("[data-friend-find]")) return;
      query = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(search, 300);
    });
    desk.addEventListener("input", e => { if (chat && e.target.name === "message") drafts.set(chat.id, e.target.value); });
    desk.addEventListener("submit", async e => {
      e.preventDefault();
      if (!e.target.matches("[data-friend-compose]")) return;
      const a = account;
      const c = chat;
      const input = e.target.elements.message;
      const body = input.value.trim();
      if (!a || !c || sending || !body || body.length > 2000) return;
      sending = true;
      try {
        await run(a, "message_send", { other_id: c.id, message_body: body });
        rooms?.nudge(c.id);
        if (!current(a)) return;
        if ((drafts.get(c.id) || "").trim() === body) drafts.delete(c.id);
        if (chat !== c) return;
        if (input.value.trim() === body) input.value = "";
        await refreshHistory(false, true);
        enliven(a.id, body);
      } catch (err) {
        if (current(a) && chat === c) toast(explain(err));
      } finally {
        sending = false;
      }
    });
    desk.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeChat();
        return;
      }
      if (e.key !== "Enter" || e.isComposing || e.shiftKey || !e.target.matches("textarea") || Crystal.phone?.small()) return;
      e.preventDefault();
      e.target.form.requestSubmit();
    });
    root.addEventListener("keydown", e => {
      if (e.key !== "Enter" || !e.target.matches("[data-friend-find]")) return;
      const exact = matches.find(p => p.nickname.toLowerCase() === query.trim().toLowerCase());
      if (exact && !relation(exact.id).kind) add(exact.id);
    });
    const actions = {
      friendLogin: () => api.ui.navigate("page", "account"),
      friendRefresh: () => poll(true),
      friendTab: d => turn(d.friendTab),
      friendChat: d => openChat(d.friendChat),
      friendClose: closeChat,
      friendOlder: () => { if (!chat?.loading) refreshHistory(true); },
      friendAdd: d => add(d.friendAdd),
      friendAccept: d => respond(d.friendAccept, true),
      friendReject: d => respond(d.friendReject, false),
      friendSound: () => api.ui.navigate("page", "sounds"),
      friendToRoom: () => rooms.show(),
      friendPerson: (d, b) => {
        const p = anyone(d.friendPerson);
        if (p) profile.open(view.person(p), b);
      },
      roomLet: d => call(d.roomLet, true),
      roomJoin: d => { enter(chat.id, d.roomJoin); rooms.show(); }
    };
    const onClick = e => {
      const b = e.target.closest("button");
      const name = b && Object.keys(actions).find(k => k in b.dataset);
      if (name) actions[name](b.dataset, b);
    };
    [root, desk].forEach(el => el.addEventListener("click", onClick));
    const fromProfile = {
      friendProfileChat: d => openChat(d.friendProfileChat),
      friendProfileCall: d => { profile.close(); call(d.friendProfileCall); },
      friendProfileAsk: d => { profile.close(); ask(d.friendProfileAsk); },
      friendProfilePart: (d, b) => part(b, d.friendProfilePart),
      friendProfileGift: d => Crystal.gift.open(view.person(friendOf(d.friendProfileGift))),
      friendToRoom: () => { profile.close(); rooms.show(); },
      friendSong: d => { profile.close(); Crystal.explore.type(d.friendSong); },
      friendProfileAccept: d => { profile.close(); respond(d.friendProfileAccept, true); },
      friendProfileAdd: async d => { if (await add(d.friendProfileAdd)) profile.close(); }
    };
    const onProfile = e => {
      const b = account && e.target.closest(".pro-pop button, .pro-whole button");
      const name = b && Object.keys(fromProfile).find(k => k in b.dataset);
      if (name) fromProfile[name](b.dataset, b);
    };
    const onShow = () => { if (!document.hidden) { roomChanged(); poll(); } };
    const online = () => poll();
    document.addEventListener("click", onProfile);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("online", online);

    api.on("account", sync);
    api.on("render", navBadge);
    api.on("chime", paintHead);
    api.on("seen", seen => { if (seen && chat) refreshHistory(); });
    api.ui.addPage({ id: "friends", title: "Друзья", hidden: !!slot, icon: ICON.people, render: el => { el.append(root); if (!root.firstChild) paint(); poll(); } });
    api.interval(() => { if (watching()) poll(); }, 10000);
    api.interval(() => { if (!watching()) poll(); }, 30000);
    ["trackchange", "play", "pause"].forEach(name => api.on(name, () => { if (sharing && !suppressed) publish(); offerSharing(); }));
    api.interval(() => { if (sharing && !suppressed) publish(); }, BEAT);
    api.onDispose(() => {
      clear();
      button?.remove();
      disposed = true;
      account = null;
      list = empty();
      chat = null;
      live = null;
      clearTimeout(searchTimer);
      document.removeEventListener("click", onProfile);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("online", online);
      clearTimeout(leaving);
      desk.remove();
      root.remove();
    });
    live = { relation, openChat, closeChat, list: () => list.friends.map(view.person), activity: activityOf, actions: (id, whole) => view.actions(friendOf(id), { rooms: !!rooms, here: inside(id), activity: activityOf(id), whole }) };
    sync();
    return { roomChanged, clear, ping, call, ask, list: () => list.friends, has: id => !!friendOf(id) };
  };

  return { start, profileButtons, profileNow, profileCorner, rpc, explain, list: () => live?.list() || [], chat: id => live?.openChat(id), closeChat: () => live?.closeChat() || false };
})();
