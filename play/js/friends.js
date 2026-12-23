"use strict";

// The account/rooms plugin supplies the same authenticated Supabase client.
// This module keeps private conversation data only in the current session.
Crystal.friends = (() => {
  const { ui, profile, people } = Crystal;
  const { esc } = ui;
  const ICON = '<svg viewBox="0 0 24 24"><path d="M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm7-1a3.5 3.5 0 0 0 0-7h-1a6 6 0 0 1 0 7zm-7 3c-4.4 0-7 2-7 5v3h14v-3c0-3-2.6-5-7-5zm8 0c-.5 0-1 .1-1.5.2A6.4 6.4 0 0 1 18 18v3h4v-3c0-3-2-5-5-5z"/></svg>';
  const PAGE = 50;
  const empty = () => ({ friends: [], incoming: [], outgoing: [] });
  const person = p => ({ ...p, avatar: p.avatar_url });
  const messageOrder = (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);
  const errors = {
    signin: "Войди в аккаунт снова", friend_not_found: "Пользователь не найден", friend_self: "Нельзя добавить самого себя",
    friend_already: "Вы уже друзья", friend_pending: "Заявка между вами уже есть", friend_request_missing: "Заявка уже обработана",
    friend_required: "Сообщения можно отправлять только друзьям", message_invalid: "Сообщение должно содержать от 1 до 2000 символов",
    friend_migration: "Система друзей пока не настроена на сервере", PGRST202: "Система друзей пока не настроена на сервере",
    friend_network: "Сервер не отвечает. Проверь интернет", friend_bad_server: "Не удалось подключиться к серверу",
    room_unavailable: "Друг уже вышел из комнаты или отключил статус", room_request_pending: "Запрос уже отправлен. Подожди ответа",
    room_request_missing: "Запрос уже обработан или истёк", room_invalid: "Неверный код комнаты"
  };
  const explain = err => errors[err?.code] || errors[err?.message || err] || "Не получилось выполнить действие. Попробуй ещё раз";
  let live = null;

  // Native Tauri uses the fixed RPC commands; browser/mobile uses the same
  // Supabase RPCs directly. A failed write is never silently repeated.
  const rpc = async (account, config, name, args = {}) => {
    const { url, key } = config();
    const invoke = window.__TAURI__?.core?.invoke;
    if (invoke && /^https:\/\/[a-z0-9-]+\.supabase\.co\/?$/.test(url)) {
      const { data, error } = await account.client.auth.getSession();
      if (error || !data.session || data.session.user.id !== account.id || Crystal.account !== account) throw new Error("signin");
      return invoke(name, { session: { url, key, accessToken: data.session.access_token }, args });
    }
    if (Crystal.account !== account) throw new Error("signin");
    const { data, error } = await account.client.rpc(name, args);
    if (error) throw error;
    return data;
  };

  const profileButtons = p => {
    if (!live || !Crystal.account || Crystal.account.id === p.id || !p.id) return "";
    const list = live.list();
    if (list.friends.some(x => x.id === p.id)) return `<button class="btn" data-friend-profile-chat="${esc(p.id)}">Написать сообщение</button>`;
    if (list.incoming.some(x => x.id === p.id)) return '<button class="btn ghost" data-friend-profile-open>Входящая заявка</button>';
    if (list.outgoing.some(x => x.id === p.id)) return '<button class="btn ghost" disabled>Заявка отправлена</button>';
    return `<button class="btn" data-friend-profile-add="${esc(p.id)}">Добавить в друзья</button>`;
  };

  const start = (api, config, roomApi = null) => {
    const root = document.createElement("div");
    root.className = "soc friends-page";
    let account = null, list = empty(), chat = null, listTicket = 0, historyTicket = 0;
    let listError = "", loading = false, disposed = false, polling = false, mutating = false, sending = false;
    let listSignature = "";
    let activity = { activity: [], incoming: [], outgoing: [] }, activityError = "";
    let sharing = false, publishing = null, publishAgain = false, lastPublished = "", lastPublishTime = 0, suppressSharing = false;
    const knownIncoming = new Set(), knownAccepted = new Set();
    const top = document.querySelector("#socialTop");
    let navButton = null;
    if (top) {
      navButton = document.createElement("button");
      navButton.className = "nav-item friend-top";
      navButton.dataset.page = "friends";
      navButton.title = "Друзья";
      navButton.innerHTML = ICON + "<span>Друзья</span>";
      top.prepend(navButton);
    }
    const activityRpc = async (a, name, args = {}) => {
      if (!current(a)) throw new Error("signin");
      const { data, error } = await a.client.rpc(name, args);
      if (error) throw error;
      return data;
    };
    const activityOf = id => activity.activity.find(p => p.id === id);
    const outgoingOf = id => activity.outgoing.find(r => r.receiver_id === id);
    const trackLabel = p => [p.title, p.artist].filter(Boolean).join(" — ");
    const storageKey = a => "shareListening." + a.id;
    const activityPayload = () => {
      const t = api.player.current();
      const playing = t && !api.audio.paused;
      return { share_activity: sharing && !suppressSharing, title: playing ? String(t.title || "").slice(0,200) : null,
        artist: playing ? String(t.artist || "").slice(0,200) : null, live_room: roomApi.code() };
    };
    const publishActivity = async (force = false) => {
      if (!roomApi || !account || disposed || (!sharing && !force)) return;
      if (publishing) { publishAgain = true; return publishing; }
      const a = account, payload = activityPayload();
      if (!payload.share_activity) { payload.title = null; payload.artist = null; payload.live_room = null; }
      const signature = JSON.stringify(payload);
      if (!force && signature === lastPublished && Date.now() - lastPublishTime < 25000) return;
      publishing = (async () => {
        try {
          await activityRpc(a, "friend_activity_update", payload);
          if (current(a)) { lastPublished = signature; lastPublishTime = Date.now(); }
        } catch { /* Refresh will show an unavailable feature; retry the heartbeat. */ }
      })();
      try { await publishing; } finally {
        publishing = null;
        if (publishAgain) { publishAgain = false; await publishActivity(true); }
      }
    };
    const clearActivity = async () => {
      if (!roomApi || !account || (!sharing && !lastPublished)) return;
      suppressSharing = true;
      if (publishing) await publishing;
      await publishActivity(true);
    };
    const roomChanged = () => { if (sharing && !suppressSharing) publishActivity(); };
    const refreshActivity = async (a, ticket) => {
      if (!roomApi || !a) return;
      try {
        const data = await activityRpc(a, "friend_activity_list");
        if (!current(a) || ticket !== listTicket) return;
        activity = { activity: data?.activity || [], incoming: data?.incoming || [], outgoing: data?.outgoing || [] };
        activityError = "";
        for (const r of activity.incoming) if (!knownIncoming.has(r.id)) {
          knownIncoming.add(r.id);
          const p = list.friends.find(p => p.id === r.sender_id);
          ui.toast((p?.nickname || "Друг") + " просит присоединиться к комнате. Открой «Друзья»");
        }
        for (const r of activity.outgoing) if (r.status === "accepted" && !knownAccepted.has(r.id)) {
          knownAccepted.add(r.id); ui.toast("Друг принял запрос. Войди в комнату через «Друзья»");
        }
      } catch (e) {
        if (current(a) && ticket === listTicket) { activity = { activity: [], incoming: [], outgoing: [] }; activityError = e?.code === "PGRST202" ? "Статус музыки пока не настроен на сервере" : "Не удалось обновить статус музыки"; }
      }
    };
    const roomButtons = p => {
      if (!roomApi) return "";
      const req = outgoingOf(p.id);
      if (req?.status === "pending") return '<small>Запрос отправлен</small>';
      if (req?.status === "accepted") return `<button class="chip" data-room-claim="${esc(req.id)}">Войти в комнату</button>`;
      if (req?.status === "rejected") return '<small>Запрос отклонён</small>';
      if (activityOf(p.id)?.in_room) return `<button class="chip" data-room-request="${esc(p.id)}">Запросить вход</button>`;
      return "";
    };
    const find = sel => root.querySelector(sel);
    const visible = () => api.state.view === "page" && api.state.param === "friends" && !document.hidden;
    const current = a => !disposed && account === a && Crystal.account === a;
    const run = (a, name, args) => rpc(a, config, name, args);
    const count = n => n > 99 ? "99+" : String(n);
    const unread = p => Number(p.unread) || 0;
    const navBadge = () => {
      const nav = document.querySelector('.nav-item[data-page="friends"]');
      if (!nav) return;
      const n = list.incoming.length + activity.incoming.length + activity.outgoing.filter(r => r.status === "accepted").length + list.friends.reduce((sum, p) => sum + unread(p), 0);
      let badge = nav.querySelector(".friends-badge");
      if (!badge) { badge = document.createElement("em"); badge.className = "friends-badge"; nav.append(badge); }
      badge.hidden = !n;
      badge.textContent = n ? count(n) : "";
      if (n) nav.setAttribute("aria-label", `Друзья: ${n} новых заявок и сообщений`);
      else nav.setAttribute("aria-label", "Друзья");
    };
    const row = (p, buttons, showActivity = false) => {
      const a = showActivity ? activityOf(p.id) : null;
      const label = a?.title ? trackLabel(a) : a ? "Сейчас не слушает" : "Статус скрыт или не в сети";
      return `<div class="person friend-row ${chat?.id === p.id ? "chosen" : ""}">
      <button class="friend-person" data-friend-person="${esc(p.id)}" title="Открыть профиль">${profile.avatar(person(p), 38)}<span class="friend-meta"><b>${profile.nameOf(person(p))}</b>${showActivity && roomApi ? `<small class="friend-activity ${a?.title ? "playing" : ""}">${esc(label)}</small>${a?.in_room ? '<small class="friend-activity-room">В комнате</small>' : ""}` : ""}</span></button><div class="friend-room-actions">${buttons}</div></div>`;
    };
    const section = (title, items, render, note) => `<section class="soc-card friends-list"><h3>${title} <small>${items.length}</small></h3>${items.length ? items.map(render).join("") : `<div class="hint">${note}</div>`}</section>`;
    const paintList = () => {
      navBadge();
      const el = find("[data-friend-list]");
      if (!el) return;
      const signature = JSON.stringify([list, listError, loading, chat?.id, activity, activityError]);
      if (signature === listSignature) return;
      listSignature = signature;
      const status = listError ? `<div class="friend-status" role="status">${esc(listError)} <button class="chip" data-friend-refresh>Повторить</button></div>` : loading ? '<div class="hint" role="status">Загружаю список…</div>' : "";
      const incomingRooms = activity.incoming.map(r => ({ ...list.friends.find(p => p.id === r.sender_id), request_id: r.id })).filter(p => p.id);
      el.innerHTML = status + (activityError ? `<div class="hint" role="status">${esc(activityError)}</div>` : "") +
        (incomingRooms.length ? section("Запросы на вход в комнату", incomingRooms, p => row(p, `<small>Хочет слушать вместе</small><button class="chip" data-room-accept="${esc(p.request_id)}">Принять</button><button class="chip" data-room-reject="${esc(p.request_id)}">Отклонить</button>`), "") : "") +
        section("Друзья", list.friends, p => row(p, `<button class="chip" data-friend-chat="${esc(p.id)}">Написать${unread(p) ? ` <span class="friends-badge">${count(unread(p))}</span>` : ""}</button><button class="chip friend-remove" aria-label="Удалить из друзей" title="Удалить из друзей" data-friend-remove="${esc(p.id)}">×</button>${roomButtons(p)}`, true), "Пока нет друзей. Добавь кого-нибудь по нику.")
        + section("Входящие заявки", list.incoming, p => row(p, `<button class="chip" data-friend-accept="${esc(p.request_id)}">Принять</button><button class="chip" data-friend-reject="${esc(p.request_id)}">Отклонить</button>`), "Нет новых заявок")
        + section("Отправленные", list.outgoing, p => row(p, '<small>Ожидает ответа</small>'), "Нет отправленных заявок");
    };
    const clockOf = value => new Date(value).toLocaleString("ru", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    const paintHistory = (scroll = false, older = false) => {
      const el = find("[data-friend-history]");
      if (!el || !chat) return;
      const nearEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 70;
      const before = el.scrollHeight, top = el.scrollTop;
      const signature = JSON.stringify([chat.id, chat.rows, chat.more, chat.loading, chat.error]);
      if (el.dataset.signature === signature) return;
      el.dataset.signature = signature;
      el.innerHTML = `${chat.more ? '<button class="chip friend-older" data-friend-older>Загрузить предыдущие</button>' : ""}${chat.error ? `<div class="hint" role="status">${esc(chat.error)}</div>` : ""}${chat.loading && !chat.rows.length ? '<div class="hint">Загружаю переписку…</div>' : !chat.rows.length ? '<div class="empty">Сообщений пока нет. Напиши первым!</div>' : ""}` + chat.rows.map(m => {
        const mine = m.sender_id === account.id;
        return `<div class="dm-line ${mine ? "mine" : ""}"><div class="dm-bubble"><div class="dm-text">${esc(m.body)}</div><small>${esc(clockOf(m.created_at))}${mine ? (m.read_at ? " · Прочитано" : " · Отправлено") : ""}</small></div></div>`;
      }).join("");
      if (older) el.scrollTop = top + el.scrollHeight - before;
      else if (scroll || nearEnd) el.scrollTop = el.scrollHeight;
    };
    const paintChat = () => {
      const el = find("[data-friend-chat-panel]");
      if (!el) return;
      root.classList.toggle("friend-chat-open", !!chat);
      if (!chat) { el.innerHTML = '<div class="empty">Выбери друга, чтобы открыть личную переписку.</div>'; return; }
      const p = list.friends.find(p => p.id === chat.id);
      if (!p) { chat = null; root.classList.remove("friend-chat-open"); el.innerHTML = '<div class="empty">Переписка доступна с друзьями.</div>'; return; }
      if (el.dataset.chat !== chat.id || !el.querySelector("[data-friend-compose]")) {
        el.dataset.chat = chat.id;
        el.innerHTML = `<header class="friend-chat-head"><button class="friend-person" data-friend-person="${esc(p.id)}">${profile.avatar(person(p), 42)}<b>${profile.nameOf(person(p))}</b></button><button class="icon" data-friend-close aria-label="Закрыть переписку" title="Закрыть переписку">×</button></header>
          <div class="friend-history" data-friend-history role="log" aria-label="История сообщений"></div>
          <form class="friend-compose" data-friend-compose><label class="friend-msg-label"><span class="sr-only">Сообщение</span><textarea class="field" name="message" placeholder="Написать сообщение…" maxlength="2000" rows="2" required></textarea></label><button class="btn" type="submit">Отправить</button></form><div class="hint friend-keyboard-hint">Enter — отправить, Shift + Enter — новая строка</div>`;
      }
      paintHistory(true);
    };
    const paint = () => {
      listSignature = "";
      if (!account) {
        root.classList.remove("friend-chat-open");
        root.innerHTML = '<h1>Друзья</h1><p class="sub">Добавляй друзей по нику и переписывайся лично.</p><div class="soc-card"><div>Войди в аккаунт, чтобы добавить друзей.</div><button class="btn" data-friend-login>Войти</button></div>';
        navBadge();
        return;
      }
      root.innerHTML = `<h1>Друзья</h1><div class="sub">Добавляй друзей по нику, отправляй личные сообщения и слушай музыку вместе.</div>
        ${roomApi ? `<label class="soc-card friend-sharing"><span><b>Показывать друзьям, что я слушаю</b><small>Песня и наличие комнаты видны только друзьям. Код комнаты отправляется после твоего согласия.</small></span><span class="switch"><input type="checkbox" data-activity-share ${sharing ? "checked" : ""}><i></i></span></label>` : ""}
        <form class="soc-card friend-add" data-friend-add><label for="friendNick">Ник пользователя</label><div><input class="field" id="friendNick" name="nickname" placeholder="Введи точный ник" minlength="3" maxlength="24" required autocomplete="off"><button class="btn" type="submit">Добавить в друзья</button></div></form>
        <div class="friends-layout"><div data-friend-list></div><section class="soc-card friends-chat" data-friend-chat-panel aria-label="Личные сообщения"></section></div>`;
      paintList(); paintChat();
    };
    const refreshList = async () => {
      const a = account;
      if (!a) return;
      const ticket = ++listTicket;
      try {
        const result = await run(a, "friends_list");
        if (!current(a) || ticket !== listTicket) return;
        list = { friends: result?.friends || [], incoming: result?.incoming || [], outgoing: result?.outgoing || [] };
        listError = "";
        await refreshActivity(a, ticket);
        if (!current(a) || ticket !== listTicket) return;
        if (chat && !list.friends.some(p => p.id === chat.id)) { chat = null; paintChat(); }
      } catch (e) {
        if (current(a) && ticket === listTicket) listError = explain(e);
      } finally {
        if (current(a) && ticket === listTicket) { loading = false; paintList(); }
      }
    };
    const mark = async (a, c) => {
      if (!current(a) || chat !== c || !visible()) return;
      const ids = c.rows.filter(m => m.receiver_id === a.id && !m.read_at).slice(-100).map(m => m.id);
      if (!ids.length) return;
      try {
        await run(a, "message_read", { other_id: c.id, message_ids: ids });
        if (!current(a) || chat !== c) return;
        const read = new Set(ids);
        c.rows = c.rows.map(m => read.has(m.id) ? { ...m, read_at: new Date().toISOString() } : m);
        paintHistory(); await refreshList();
      } catch { /* Retry at the next refresh. Do not mark anything locally on failure. */ }
    };
    const refreshHistory = async (older = false, scroll = false) => {
      const a = account, c = chat;
      if (!a || !c || (older && (!c.more || !c.rows.length))) return;
      const ticket = ++historyTicket;
      c.loading = true;
      if (!c.rows.length) paintHistory();
      try {
        const rows = await run(a, "message_history", { other_id: c.id, before_id: older ? c.rows[0].id : null, page_size: PAGE });
        if (!current(a) || chat !== c || ticket !== historyTicket) return;
        const latest = new Map(c.rows.map(m => [m.id, m]));
        const gap = !older && rows.length === PAGE && latest.size && !rows.some(m => latest.has(m.id));
        if (gap) latest.clear();
        for (const m of rows) latest.set(m.id, m);
        if (older || !c.loaded || gap) c.more = rows.length === PAGE;
        c.loaded = true;
        c.rows = [...latest.values()].sort(messageOrder);
        c.error = "";
      } catch (e) { if (current(a) && chat === c && ticket === historyTicket) c.error = explain(e); }
      finally {
        if (current(a) && chat === c && ticket === historyTicket) {
          c.loading = false; paintHistory(scroll, older); await mark(a, c);
        }
      }
    };
    const openChat = async id => {
      if (!account || !list.friends.some(p => p.id === id)) { ui.toast("Сначала добавь пользователя в друзья"); return; }
      if (chat?.id !== id) { chat = { id, rows: [], more: false, loaded: false, loading: false, error: "" }; historyTicket++; }
      profile.close();
      await api.ui.navigate("page", "friends");
      paintChat(); paintList(); await refreshHistory(false, true);
    };
    const mutate = async (name, args, success) => {
      const a = account;
      if (!a || mutating) return false;
      mutating = true;
      try {
        await run(a, name, args);
        if (!current(a)) return false;
        ui.toast(success); await refreshList();
        return true;
      } catch (e) { if (current(a)) ui.toast(explain(e)); return false; }
      finally { mutating = false; }
    };
    const sync = () => {
      const next = Crystal.account;
      if (account === next) return;
      listTicket++; historyTicket++;
      account = next; list = empty(); chat = null; listError = ""; loading = !!account;
      activity = { activity: [], incoming: [], outgoing: [] }; activityError = "";
      knownIncoming.clear(); knownAccepted.clear(); lastPublished = ""; lastPublishTime = 0; suppressSharing = false;
      sharing = !!(roomApi && account && api.storage.get(storageKey(account), false));
      if (sharing) publishActivity(true);
      paint(); if (account) refreshList();
    };
    const poll = async () => {
      sync();
      if (!account || polling || document.hidden) return;
      polling = true;
      try { await refreshList(); if (visible() && chat && !chat.loading && !sending) await refreshHistory(); }
      finally { polling = false; }
    };
    root.addEventListener("change", async e => {
      if (!roomApi || !account || !e.target.matches("[data-activity-share]")) return;
      sharing = e.target.checked;
      suppressSharing = false;
      api.storage.set(storageKey(account), sharing);
      await publishActivity(true);
      await refreshList();
    });
    const roomAction = async (name, args, success) => {
      const a = account;
      if (!a || mutating) return;
      mutating = true;
      try {
        const result = await activityRpc(a, name, args);
        if (!current(a)) return;
        if (success) ui.toast(success);
        await refreshList();
        return result;
      } catch (e) { if (current(a)) ui.toast(explain(e)); }
      finally { mutating = false; }
    };
    root.addEventListener("submit", async e => {
      const add = e.target.closest("[data-friend-add]");
      const compose = e.target.closest("[data-friend-compose]");
      if (!add && !compose) return;
      e.preventDefault();
      if (add) {
        const input = add.elements.nickname;
        const nickname = input.value.trim();
        if (nickname.length < 3 || nickname.length > 24) { ui.toast("Ник от 3 до 24 символов"); return; }
        if (await mutate("friend_request", { wanted_nickname: nickname, target_id: null }, "Заявка отправлена")) input.value = "";
        return;
      }
      const a = account, c = chat, input = compose.elements.message;
      const body = input.value.trim();
      if (!a || !c || sending || !body || body.length > 2000) return;
      sending = true;
      const button = compose.querySelector("button"); button.disabled = true;
      try {
        await run(a, "message_send", { other_id: c.id, message_body: body });
        if (!current(a) || chat !== c) return;
        if (input.value.trim() === body) input.value = "";
        await refreshHistory(false, true);
      } catch (err) { if (current(a) && chat === c) ui.toast(explain(err)); }
      finally { sending = false; button.disabled = false; }
    });
    root.addEventListener("keydown", e => {
      if (!Crystal.phone?.small() && e.key === "Enter" && !e.shiftKey && !e.isComposing && e.target.matches("[data-friend-compose] textarea")) {
        e.preventDefault(); e.target.form.requestSubmit();
      }
    });
    const closeChat = () => {
      if (!chat) return false;
      chat = null; historyTicket++; paintChat(); paintList();
      return true;
    };
    root.addEventListener("click", async e => {
      const b = e.target.closest("button"); if (!b) return;
      const d = b.dataset;
      if ("friendLogin" in d) api.ui.navigate("page", "account");
      else if ("friendRefresh" in d) poll();
      else if (d.friendPerson) {
        const p = [...list.friends, ...list.incoming, ...list.outgoing].find(x => x.id === d.friendPerson);
        if (p) profile.open(person(p), b);
      } else if (d.friendChat) openChat(d.friendChat);
      else if (d.roomRequest) roomAction("room_join_request", { other_id: d.roomRequest }, "Запрос отправлен");
      else if (d.roomAccept || d.roomReject) {
        if (d.roomAccept && !roomApi?.code()) { ui.toast("Ты уже вышел из комнаты"); return; }
        roomAction("room_join_respond", { request_id: d.roomAccept || d.roomReject, accept_request: !!d.roomAccept, live_room: d.roomAccept ? roomApi.code() : null }, d.roomAccept ? "Вход разрешён" : "Запрос отклонён");
      } else if (d.roomClaim) {
        if (roomApi?.code() && !window.confirm("Выйти из текущей комнаты и присоединиться к другу?")) return;
        const a = account;
        const code = await roomAction("room_join_claim", { request_id: d.roomClaim });
        if (current(a) && /^[A-Z0-9]{8}$/.test(code || "")) roomApi.join(code);
      }
      else if (d.friendAccept) mutate("friend_respond", { request_id: d.friendAccept, accept_request: true }, "Друг добавлен");
      else if (d.friendReject) mutate("friend_respond", { request_id: d.friendReject, accept_request: false }, "Заявка отклонена");
      else if (d.friendRemove && window.confirm("Удалить пользователя из друзей? История сообщений останется на сервере.")) mutate("friend_remove", { other_id: d.friendRemove }, "Друг удалён");
      else if ("friendOlder" in d && !chat?.loading) refreshHistory(true);
      else if ("friendClose" in d) closeChat();
    });
    const profileClick = async e => {
      const b = e.target.closest("[data-friend-profile-add], [data-friend-profile-chat], [data-friend-profile-open]");
      if (!b || !account) return;
      if (b.dataset.friendProfileAdd) {
        if (await mutate("friend_request", { wanted_nickname: null, target_id: b.dataset.friendProfileAdd }, "Заявка отправлена")) profile.close();
      } else if (b.dataset.friendProfileChat) openChat(b.dataset.friendProfileChat);
      else { profile.close(); closeChat(); api.ui.navigate("page", "friends"); }
    };
    const onShow = () => { if (!document.hidden) { roomChanged(); poll(); } };
    document.addEventListener("click", profileClick);
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("online", poll);
    api.on("account", sync);
    api.on("render", navBadge);
    api.ui.addPage({ id: "friends", title: "Друзья", hidden: !!top, icon: ICON, render: el => { el.append(root); if (!root.firstChild) paint(); navBadge(); poll(); } });
    api.interval(() => { if (account && visible()) poll(); }, 10000);
    api.interval(() => { if (account && !visible()) poll(); }, 10000);
    if (roomApi) {
      api.on("trackchange", roomChanged);
      api.on("play", roomChanged);
      api.on("pause", roomChanged);
      api.interval(roomChanged, 25000);
    }
    api.onDispose(() => {
      clearActivity(); navButton?.remove(); disposed = true; account = null; list = empty(); chat = null; live = null;
      document.removeEventListener("click", profileClick);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("online", poll); root.remove();
    });
    live = { list: () => list, closeChat };
    sync();
    return { roomChanged, clear: clearActivity };
  };

  return { start, profileButtons, rpc, explain, closeChat: () => live?.closeChat() || false };
})();
