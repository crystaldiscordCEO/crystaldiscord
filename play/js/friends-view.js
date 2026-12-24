"use strict";

Crystal.friendsView = (() => {
  const { ui, profile, looks, sparks } = Crystal;
  const { esc } = ui;
  const NEAR = 5 * 60000;
  const LIVES = 3 * 3600000;
  const DAY = 86400000;
  const icon = d => `<svg viewBox="0 0 24 24"><path d="${d}"/></svg>`;
  const ICON = {
    people: icon("M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm7-1a3.5 3.5 0 0 0 0-7h-1a6 6 0 0 1 0 7zm-7 3c-4.4 0-7 2-7 5v3h14v-3c0-3-2.6-5-7-5zm8 0c-.5 0-1 .1-1.5.2A6.4 6.4 0 0 1 18 18v3h4v-3c0-3-2-5-5-5z"),
    room: icon("M12 3a9 9 0 0 0-9 9v6a3 3 0 0 0 3 3h2v-8H5v-1a7 7 0 0 1 14 0v1h-3v8h2a3 3 0 0 0 3-3v-6a9 9 0 0 0-9-9z"),
    door: icon("M13 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6v-2h6V5h-6zM10.5 7.5 15 12l-4.5 4.5-1.4-1.4 2.1-2.1H3v-2h8.2L9.1 8.9z"),
    find: icon("M10 3a7 7 0 1 1 0 14 7 7 0 0 1 0-14zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm6.3 10.9 4.4 4.4-1.4 1.4-4.4-4.4z"),
    chat: icon("M5 3h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-6.2L7 22v-4H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zm0 2a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h4v2.3L12.2 16H19a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1zm2 3h10v2H7zm0 3.5h7v2H7z"),
    person: icon("M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2c-4.4 0-8 2.4-8 5.5V21h16v-1.5c0-3.1-3.6-5.5-8-5.5z"),
    part: icon("M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-4.4 0-7.5 2.2-7.5 5v3h15v-3c0-2.8-3.1-5-7.5-5zm6-6h6v2h-6z"),
    add: icon("M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm0 2c-4.4 0-7.5 2.2-7.5 5v3h15v-3c0-2.8-3.1-5-7.5-5zm8-9h2v3h3v2h-3v3h-2V9h-3V7h3z"),
    clock: icon("M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zm-1 3v6l5 3 1-1.7-4-2.3V7z"),
    bell: icon("M12 2a1.5 1.5 0 0 1 1.5 1.5v.7A6 6 0 0 1 18 10v4.5l2 2.5v1H4v-1l2-2.5V10a6 6 0 0 1 4.5-5.8v-.7A1.5 1.5 0 0 1 12 2zM9.5 19.5h5a2.5 2.5 0 0 1-5 0z"),
    mute: icon("M3.4 2 22 20.6 20.6 22l-4-4H4v-1l2-2.5V10c0-.9.2-1.7.5-2.4L2 3.4zM12 2a1.5 1.5 0 0 1 1.5 1.5v.7A6 6 0 0 1 18 10v4.2L8.5 5a6 6 0 0 1 2-.8v-.7A1.5 1.5 0 0 1 12 2zM9.5 19.5h5a2.5 2.5 0 0 1-5 0z"),
    more: icon("M5 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm7 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"),
    send: icon("M3.4 20.4 21 12 3.4 3.6 3.3 10l11 2-11 2z"),
    shut: icon("m12 10.6 5-5L18.4 7l-5 5 5 5-1.4 1.4-5-5-5 5L5.6 17l5-5-5-5L7 5.6z"),
    sent: icon("m9.5 16.2-4.2-4.2-1.4 1.4 5.6 5.6L20.3 8.2l-1.4-1.4z"),
    gift: icon("M20 7h-2.3c.2-.4.3-.9.3-1.4A2.6 2.6 0 0 0 15.4 3C13.9 3 12.8 4 12 5.4 11.2 4 10.1 3 8.6 3A2.6 2.6 0 0 0 6 5.6c0 .5.1 1 .3 1.4H4a1 1 0 0 0-1 1v4h1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8h1V8a1 1 0 0 0-1-1zm-4.6-2c.3 0 .6.3.6.7C16 6.5 15.3 7 13.4 7c.6-1.3 1.2-2 2-2zM8 5.7c0-.4.3-.7.6-.7.8 0 1.4.7 2 2C8.7 7 8 6.5 8 5.7zM11 19H6v-7h5zm0-9H5V9h6zm7 9h-5v-7h5zm1-9h-6V9h6z"),
    seen: icon("m6.9 16.2-4.2-4.2-1.4 1.4 5.6 5.6.7-.7zM17.7 6.8 8.3 16.2l1.4 1.4 9.4-9.4zm3.6 0L11.9 16.2l-1.5-1.5-1.4 1.4 2.9 2.9L22.7 8.2z")
  };

  const cards = {
    invite: code => `Зову слушать вместе. Код комнаты: ${code}`,
    ask: "Можно к тебе в комнату? Хочу слушать вместе",
    read(body) {
      if (body === cards.ask) return { kind: "ask" };
      const code = /^Зову слушать вместе\. Код комнаты: ([A-Z0-9]{8})$/.exec(body || "")?.[1];
      return code ? { kind: "invite", code } : null;
    }
  };

  const person = p => ({ ...p, avatar: p.avatar ?? p.avatar_url });
  const count = n => (n > 99 ? "99+" : String(n));
  const badge = n => (n ? `<em class="friends-badge">${count(n)}</em>` : "");
  const song = a => Crystal.lang.own([a.title, a.artist].filter(Boolean).join(" · "));
  const stateOf = (a, here) => {
    if (here) return ["on", "Слушает с тобой"];
    if (a?.title) return ["on song", song(a)];
    if (a?.in_room) return ["on", "В комнате"];
    return a ? ["", "Сейчас не слушает"] : ["", "Статус не виден", "Друг не в сети или не показывает, что слушает"];
  };
  const about = (p, size, a, here) => {
    const [tone, text, why = text] = stateOf(a, here);
    return `<span class="fr-face ${a ? "live" : ""}">${profile.avatar(person(p), size)}</span><span class="fr-text"><b>${profile.nameOf(person(p))}</b><small class="${tone}" title="${esc(why)}">${esc(text)}</small></span>`;
  };
  const plainRow = (p, buttons) => `<div class="fr-row"><button class="fr-open" data-friend-person="${esc(p.id)}" title="Открыть профиль">${profile.avatar(person(p), 36)}<span class="fr-text"><b>${profile.nameOf(person(p))}</b></span></button>${buttons}</div>`;
  const answer = id => `<button class="chip strong" data-friend-accept="${esc(id)}">Принять</button><button class="icon" data-friend-reject="${esc(id)}" title="Отклонить" aria-label="Отклонить">${ICON.shut}</button>`;

  const order = (list, activityOf) => {
    const place = p => (Number(p.unread) ? 0 : activityOf(p.id)?.title ? 1 : activityOf(p.id) ? 2 : 3);
    return list.map((p, i) => [p, place(p), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map(([p]) => p);
  };

  const friends = (list, { activityOf, inside }) => order(list, activityOf).map(p => {
    const a = activityOf(p.id);
    return `<button class="fr-row fr-open" data-friend-person="${esc(p.id)}">${about(p, 42, a, inside(p.id))}${a?.in_room ? `<i class="fr-here" title="Слушает в комнате">${ICON.room}</i>` : ""}${badge(Number(p.unread))}</button>`;
  }).join("");

  const top = (p, { activityOf, inside }) => `<button class="fr-open" data-friend-person="${esc(p.id)}" title="Открыть профиль">${about(p, 34, activityOf(p.id), inside(p.id))}</button>
      <button class="icon" data-friend-close title="Закрыть чат" aria-label="Закрыть чат">${ICON.shut}</button>`;

  const look = `<button class="btn ghost" data-pro-look>${ICON.person}<span>Профиль</span></button>`;
  const actions = (p, { rooms, here, activity, whole = false }) => {
    const id = esc(p.id);
    const tile = (what, icon, text, hint = "", more = "") => `<button class="btn ghost ${more}" data-friend-profile-${what}="${id}"${hint ? ` title="${hint}"` : ""}>${icon}<span>${text}</span>`;
    return `${tile("chat", ICON.chat, "Открыть чат", "", "first")}${badge(Number(p.unread))}</button>${whole ? "" : look}${!rooms ? "" : here
      ? `<button class="btn ghost wide" data-friend-to-room>${ICON.room}<span>Слушаете вместе</span></button>`
      : `${tile("call", ICON.room, "Позвать", "Позвать к себе в комнату")}</button>${tile("ask", ICON.door, "Присоединиться", "Друг получит запрос и пустит тебя", activity?.in_room ? "strong" : "")}</button>`}${whole ? `${tile("gift", ICON.gift, "Подарить Plus")}</button><button class="icon" data-friend-profile-part="${id}" title="Удалить из друзей" aria-label="Удалить из друзей">${ICON.part}</button>` : ""}`;
  };
  const gift = id => `<button class="icon pro-gift" data-friend-profile-gift="${esc(id)}" title="Подарить Plus" aria-label="Подарить Plus">${ICON.gift}</button>`;
  const now = a => (a?.title ? `<button class="pro-now" data-friend-song="${esc([a.artist, a.title].filter(Boolean).join(" "))}" title="Найти эту песню"><i></i><span><small>Сейчас слушает</small><b translate="no">${esc(a.title)}</b>${a.artist ? `<em translate="no">${esc(a.artist)}</em>` : ""}</span>${ICON.find}</button>` : "");

  const chat = `<header class="fr-top" data-friend-top></header>
    <div class="friend-history" data-friend-history role="log" aria-label="История сообщений"></div>
    <form class="friend-compose" data-friend-compose>${sparks.open}<textarea class="field" name="message" placeholder="Сообщение" aria-label="Сообщение" title="Enter отправит, Shift+Enter перенесет строку" maxlength="2000" rows="1" required></textarea><button class="fr-send" type="submit" title="Отправить" aria-label="Отправить">${ICON.send}</button></form>`;

  const dayName = (date, now = new Date()) => {
    const start = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const ago = Math.round((start(now) - start(date)) / DAY);
    if (ago === 0) return "Сегодня";
    if (ago === 1) return "Вчера";
    return date.toLocaleDateString(Crystal.lang.locale, { day: "numeric", month: "long", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) });
  };
  const clock = date => date.toLocaleTimeString(Crystal.lang.locale, { hour: "2-digit", minute: "2-digit" });

  const cardOf = (m, card, { mine, open, room }) => {
    const words = card.kind === "invite" ? ["Зовет слушать вместе", "Приглашение в комнату"] : ["Просится в комнату", "Запрос в комнату к другу"];
    const here = card.kind === "invite" && !mine && card.code === room;
    const button = !open || here ? "" : card.kind === "invite"
      ? `<button class="chip strong" data-room-join="${card.code}">Зайти</button>`
      : `<button class="chip strong" data-room-let="${esc(m.sender_id)}">Пустить</button>`;
    return `<span class="dm-room">${card.kind === "invite" ? ICON.room : ICON.door}<b>${words[+mine]}</b>${here ? "<em>Ты уже здесь</em>" : button}</span>`;
  };

  const history = ({ rows, more, loading, error }, { me, room = "", now = new Date(), lookOf = () => null }) => {
    const read = rows.map(m => cards.read(m.body));
    const newest = rows.findLastIndex((m, i) => m.sender_id !== me && read[i]);
    const answered = rows.some((m, i) => i > newest && m.sender_id === me && read[i]?.kind === "invite");
    let day = "";
    let last = null;
    const lines = rows.map((m, i) => {
      const at = new Date(m.created_at);
      const mine = m.sender_id === me;
      const turned = at.toDateString() !== day;
      const near = !turned && last?.sender_id === m.sender_id && at - new Date(last.created_at) < NEAR;
      day = at.toDateString();
      last = m;
      const open = i === newest && !(read[i].kind === "ask" && answered) && now - at < LIVES;
      const look = lookOf(m.sender_id);
      const big = !read[i] && sparks.big(m.body);
      const body = read[i] ? cardOf(m, read[i], { mine, open, room }) : `<span class="dm-text" translate="no">${sparks.html(m.body, !!look)}</span>`;
      const mark = mine ? `<span class="${m.read_at ? "seen" : ""}" title="${m.read_at ? "Прочитано" : "Отправлено"}">${m.read_at ? ICON.seen : ICON.sent}</span>` : "";
      return `${turned ? `<div class="dm-day">${dayName(at, now)}</div>` : ""}<div class="dm-line${mine ? " mine" : ""}${near ? " near" : ""}"><div class="dm-bubble${big ? " dm-big" : looks.bubble(look)}">${body}<small>${clock(at)}${mark}</small></div></div>`;
    }).join("");
    const nothing = rows.length || error ? "" : loading ? '<div class="fr-none">Загружаю переписку</div>' : '<div class="fr-none">Сообщений пока нет. Напиши первым</div>';
    return `${more ? '<button class="chip friend-older" data-friend-older>Показать раньше</button>' : ""}${error ? `<div class="fr-none">${esc(error)}</div>` : ""}${nothing}${lines}`;
  };

  const found = (list, { query, relation }) => {
    if (!list.length) return query.trim().length < 2 ? "" : '<div class="fr-none">Никого не нашел. Проверь ник</div>';
    return list.map(p => {
      const { kind, request } = relation(p.id);
      const id = esc(p.id);
      return plainRow(p, kind === "friend" ? `<button class="chip" data-friend-chat="${id}">Написать</button>` : kind === "incoming" ? answer(request) : kind === "outgoing" ? "<small>Заявка отправлена</small>" : `<button class="chip strong" data-friend-add="${id}">Добавить</button>`);
    }).join("");
  };

  const requests = ({ incoming, outgoing }) => `<h3>Заявки ${badge(incoming.length)}</h3>${incoming.map(p => plainRow(p, answer(p.request_id))).join("") || '<div class="fr-none">Новых заявок нет</div>'}
    ${outgoing.length ? `<h3>Ждут ответа</h3>${outgoing.map(p => plainRow(p, "")).join("")}` : ""}`;

  const frame = ({ tab, rooms, nick }) => `<header class="fr-head"><h1>Друзья</h1>
      <div class="seg" role="tablist"><button role="tab" data-friend-tab="all">Все <em data-friend-count></em></button><button role="tab" data-friend-tab="add">Добавить <em data-friend-new></em></button></div>
      <span class="fr-tools">${rooms ? '<label class="fr-share" title="Песню и комнату видят только друзья"><span>Показывать, что я слушаю</span><span class="switch"><input type="checkbox" data-activity-share><i></i></span></label>' : ""}<button class="icon" data-friend-sound title="Звук уведомлений" aria-label="Звук уведомлений"></button></span></header>
    ${tab === "add"
      ? `<div class="fr-add"><section><h3>Найти друга</h3><label class="fr-find">${ICON.find}<input class="field" data-friend-find placeholder="Ник" aria-label="Ник друга" maxlength="24" autocomplete="off" spellcheck="false"></label><div data-friend-found></div><p class="hint">Тебя друзья найдут по нику <b translate="no">${esc(nick)}</b></p></section><section data-friend-requests></section></div>`
      : '<div class="fr-box fr-list"><div data-friend-room-line></div><div class="fr-all" data-friend-list></div></div>'}`;

  const door = `<h1>Друзья</h1><div class="empty"><b>Нужен аккаунт</b><br>С ним можно добавить друзей, писать им и звать в комнату<br><br><button class="btn" data-friend-login>Войти</button></div>`;
  const nobody = '<div class="fr-none">Пока никого. Добавь друга по нику<button class="chip strong" data-friend-tab="add">Добавить</button></div>';
  const line = size => `<button class="fr-line" data-friend-to-room>${ICON.room}<span>${size > 1 ? "Слушаете вместе" : "Комната открыта"}</span><em>${size}</em></button>`;

  return { ICON, cards, person, count, badge, order, friends, look, actions, gift, now, top, chat, dayName, history, found, requests, frame, door, nobody, line };
})();
