"use strict";

Crystal.gift = (() => {
  const { ui, events, profile, people, plus, sparks, chime, knock } = Crystal;
  const { esc, toast } = ui;
  const BEAT = 4000;
  const CALM = 5000;
  const PATIENCE = 15 * 60000;
  const SPANS = { month: "месяц", year: "год" };
  const SHUT = '<button type="button" class="icon gift-shut" data-x title="Закрыть" aria-label="Закрыть"><svg viewBox="0 0 24 24"><path d="m12 10.6 5-5L18.4 7l-5 5 5 5-1.4 1.4-5-5-5 5L5.6 17l5-5-5-5L7 5.6z"/></svg></button>';
  const box = (state = "") => `<svg class="gift-box ${state}" viewBox="0 0 160 150" aria-hidden="true"><ellipse class="gift-shade" cx="80" cy="139" rx="58" ry="6"/>
    <g class="gift-gem"><path d="M61 42h38l15 18-34 38-34-38z"/><path d="M46 60h68M61 42l7 18 12 38 12-38 7-18M68 60l12-18 12 18"/></g>
    <rect class="gift-side" x="32" y="72" width="96" height="64" rx="9"/><rect class="gift-band" x="72" y="72" width="16" height="64"/>
    <g class="gift-lid"><rect class="gift-side" x="25" y="54" width="110" height="24" rx="7"/><rect class="gift-band" x="72" y="54" width="16" height="24"/><path class="gift-band" d="M80 55C72 31 44 25 42 39c-2 12 20 17 38 16zm0 0c8-24 36-30 38-16 2 12-20 17-38 16z"/></g></svg>`;

  let shown = null;
  let hope = null;
  let queue = [];
  let known = new Set();
  let planned = 0;
  let looked = 0;

  const spanOf = days => (days >= 365 ? SPANS.year : SPANS.month);
  const giverOf = g => (g.from ? { id: g.from, nickname: g.name || "" } : null);
  const friends = () => Crystal.friends?.list() || [];

  const choose = () => {
    const list = friends();
    return list.length
      ? `<h2>Кому подарить Plus?</h2><div class="gift-friends">${list.map(p => `<button type="button" data-gift-to="${esc(p.id)}">${profile.avatar(p, 36)}<b>${profile.nameOf(p)}</b></button>`).join("")}</div>`
      : `${box()}<h2>Подарок другу</h2><p>Подарить Plus можно другу из твоего списка. Добавь его по нику, это быстро.</p><button type="button" class="btn" data-gift-find>Найти друга</button>`;
  };

  const give = ({ friend, plan, busy, offer }) => {
    const saved = Math.round((1 - offer.year / (offer.month * 12)) * 100);
    const waits = hope?.to === friend.id;
    const tab = (id, text) => `<button type="button" data-gift-plan="${id}" class="${plan === id ? "active" : ""}">${text}</button>`;
    return `${box()}<h2>Подарок для ${profile.nameOf(friend)}</h2>
      <p>Plus включится у друга сразу после оплаты, а в плеере он откроет коробку с твоим ником.</p>
      <div class="seg">${tab("month", "Месяц")}${tab("year", `Год${saved > 0 ? ` · дешевле на ${saved}%` : ""}`)}</div>
      <div class="plus-sum"><b>${offer[plan]}</b><span>звезд Telegram<small>${plus.dollars[plan]} за ${SPANS[plan]}</small></span></div>
      ${waits ? '<button type="button" class="btn ghost" data-gift-again>Открыть оплату еще раз</button>' : `<button type="button" class="btn" data-gift-pay ${!offer.open || busy ? "disabled" : ""}>${busy ? "Секунду…" : "Подарить"}</button>`}
      <small class="hint">${waits ? "Жду оплату. Заплати в Telegram и вернись сюда, я увижу сам." : offer.open ? `Один платеж, сам не продлевается. Если у друга уже есть Plus, дни прибавятся. <a href="${plus.terms}" target="_blank" rel="noopener">Условия</a>` : "Оплата скоро откроется."}</small>`;
  };

  const thanks = ({ friend, done }) => `${box("gone")}<h2>Подарок у ${profile.nameOf(friend)}</h2>
    <p>Crystalfy Plus на ${spanOf(done.days)} уже включен. Спасибо, что делишься!</p><button type="button" class="btn" data-x>Готово</button>`;

  const present = ({ gift, open }) => {
    const giver = giverOf(gift);
    const from = giver && `<span class="gift-from">${profile.avatar(giver, 30, true)}<b>${profile.nameOf(giver)}</b></span>`;
    if (!open) return `${box("shake")}<h2>Тебе подарок</h2>${from ? `<p>от</p>${from}` : ""}<button type="button" class="btn" data-gift-unbox>Открыть</button>`;
    const pal = giver && friends().some(p => p.id === giver.id);
    return `${box("open")}<h2>Crystalfy Plus на ${spanOf(gift.days)}</h2>
      <p>Живой профиль, свой вход в комнату, стили сообщений, звуки и живые темы теперь твои.</p>${from || ""}
      <div class="gift-buttons"><button type="button" class="btn" data-gift-dress>Оформить профиль</button>${pal ? '<button type="button" class="btn ghost" data-gift-thanks>Сказать спасибо</button>' : ""}</div>`;
  };

  const draw = () => {
    if (!shown) return;
    const { card, gift, friend, done } = shown;
    card.innerHTML = SHUT + (gift ? present(shown) : done ? thanks(shown) : friend ? give(shown) : choose());
  };
  const onKey = e => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    e.preventDefault();
    aside();
  };
  const show = what => {
    const el = document.createElement("div");
    const card = document.createElement("div");
    el.className = "modal gift-stage";
    card.className = "modal-card glass gift";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-label", "Подарок");
    card.setAttribute("tabindex", "-1");
    shown = { ...what, el, card };
    el.append(card);
    el.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey, true);
    document.body.append(el);
    draw();
    card.focus?.();
  };
  const close = () => {
    shown?.el.remove();
    shown = null;
    document.removeEventListener("keydown", onKey, true);
  };
  const next = () => {
    if (shown || !queue.length) return;
    const gift = queue.shift();
    show({ gift, open: false });
    chime.ring("friend");
    knock.flash();
    const giver = giverOf(gift);
    if (giver) people.load([giver]).then(got => { if (got && shown?.gift === gift) draw(); });
  };
  const aside = () => {
    if (shown?.gift && !shown.open) queue = [];
    close();
    next();
  };
  const leave = () => {
    queue = [];
    close();
  };

  const read = async () => {
    const me = Crystal.account;
    if (!me) return null;
    looked = Date.now();
    const { data, error } = await me.client.rpc("plus_gifts");
    return error || !data || Crystal.account !== me ? null : data;
  };
  const rest = () => {
    clearInterval(hope?.timer);
    hope = null;
  };
  const arrived = given => {
    const mine = hope && given.find(g => g.to === hope.to && !hope.before.has(g.id));
    if (!mine) return;
    rest();
    if (shown?.friend?.id !== mine.to) { toast(`Подарок у ${mine.name}. Друг увидит его в плеере`); return; }
    shown.done = mine;
    draw();
    sparks.burst(shown.card, "confetti");
  };
  const look = async () => {
    if (hope && Date.now() > hope.until) { rest(); draw(); }
    const data = await read().catch(() => null);
    if (!data) return;
    arrived(data.given);
    const fresh = data.got.filter(g => !known.has(g.id));
    if (!fresh.length) return;
    fresh.forEach(g => known.add(g.id));
    queue.push(...fresh);
    plus.refresh().catch(() => {});
    next();
  };
  const hear = () => {
    if (planned) return;
    planned = setTimeout(() => {
      planned = 0;
      look();
    }, Math.max(0, looked + CALM - Date.now()));
  };

  const pay = async () => {
    const mine = shown;
    const { friend, plan } = mine;
    mine.busy = true;
    draw();
    try {
      const [{ url }, now] = await Promise.all([plus.ask({ act: "gift", plan, to: friend.id }), read()]);
      if (shown !== mine) return;
      rest();
      hope = { to: friend.id, url, before: new Set((now?.given || []).map(g => g.id)), until: Date.now() + PATIENCE, timer: setInterval(look, BEAT) };
      window.open(url, "_blank", "noopener");
    } catch (e) {
      toast(plus.explain(e));
    } finally {
      mine.busy = false;
      if (shown === mine) draw();
    }
  };
  const unbox = () => {
    shown.open = true;
    draw();
    sparks.burst(shown.card, "confetti");
    Crystal.account?.client.rpc("plus_gift_seen", { ids: [shown.gift.id] }).then(({ error }) => { if (error) console.warn("gift", error.message); });
    plus.refresh().catch(() => {});
  };

  const actions = {
    giftPlan: d => { shown.plan = d.giftPlan; draw(); },
    giftPay: pay,
    giftAgain: () => { if (hope) window.open(hope.url, "_blank", "noopener"); },
    giftTo: d => { shown.friend = friends().find(p => p.id === d.giftTo) || null; draw(); },
    giftFind: () => { leave(); ui.navigate("page", "friends"); },
    giftUnbox: unbox,
    giftDress: () => { leave(); profile.edit("sets"); },
    giftThanks: () => { const { from } = shown.gift; leave(); Crystal.friends.chat(from); }
  };
  const onClick = e => {
    if (e.target === shown?.el || e.target.closest("[data-x]")) { aside(); return; }
    const name = Object.keys(actions).find(k => e.target.closest(`[data-${k.replace(/[A-Z]/g, c => "-" + c.toLowerCase())}]`));
    if (name) actions[name](e.target.closest(`[data-${name.replace(/[A-Z]/g, c => "-" + c.toLowerCase())}]`).dataset);
  };

  const open = async (friend = null) => {
    if (!Crystal.account) {
      toast("Сначала войди или создай аккаунт, это минута");
      ui.navigate("page", "account");
      return;
    }
    profile.close?.();
    const offer = await plus.offer();
    if (!shown) show({ friend, plan: "month", offer });
  };

  const strip = () => `<section class="plus-gift">${box()}<div><h3>Plus можно подарить</h3><p>Месяц или год для друга, одним платежом и без продления. В плеере он откроет коробку с твоим ником.</p></div><button class="btn" data-gift-start>Выбрать друга</button></section>`;
  document.addEventListener("click", e => { if (e.target.closest?.("[data-gift-start]")) open(); });

  events.on("account", me => {
    rest();
    leave();
    known = new Set();
    if (me) look();
  });
  events.on("gift", hear);
  events.on("plus", hear);

  return { open, strip };
})();
