"use strict";

Crystal.plus = (() => {
  const { store, events, registry, ui } = Crystal;
  const { esc, toast } = ui;

  const DAY = 86400000;
  const TERMS = "https://crystaldiscordceo.github.io/crystaldiscord/plus-terms.html";
  const DOLLARS = { month: "около 2 $", year: "около 15 $" };
  const GEM = '<svg viewBox="0 0 24 24"><path d="M7 3h10l5 6-10 12L2 9zm1 2L5.2 8.4h4.2L11 5zm5 0 1.6 3.4h4.2L16 5zm-3.4 5.4H5.3l5.2 6.2zm2.2 0L12 18l.2-7.6zm1.6 6.2 5.3-6.2h-4.3z"/></svg>';
  const CHECK = '<svg viewBox="0 0 24 24"><path d="m9.5 17.5-5-5 1.7-1.7 3.3 3.3 8.3-8.3 1.7 1.7z"/></svg>';
  const REASONS = {
    signin: "Сначала войди в аккаунт",
    tried: "Пробный период уже был на этом аккаунте",
    active: "Plus уже включен",
    unknown: "Такого кода нет, проверь буквы и цифры",
    spent: "Этот код уже использован или закончился",
    again: "Ты уже активировал этот код",
    closed: "Оплата скоро откроется",
    friend: "Подарить можно только другу из твоего списка",
    busy: "Слишком часто, подожди минуту"
  };

  const features = new Map();
  let mine = store.get("plus", null);
  let offer = { open: false, month: 100, year: 750, bot: null };
  let asking = null;
  let plan = "year";
  let busy = false;
  let wish = "";
  let waiting = 0;
  let scene = null;
  let shown = "";

  const ends = () => (mine?.until ? Date.parse(mine.until) + (mine.renews ? DAY : 0) : 0);
  const active = () => ends() > Date.now();
  const state = () => ({ until: null, source: null, renews: false, tried: false, ...mine, active: active() });
  const dateOf = time => new Date(time).toLocaleDateString(Crystal.lang.locale, { day: "numeric", month: "long", year: "numeric" });
  const explain = e => REASONS[e?.message] || "Сервер не отвечает, попробуй позже";

  const keep = next => {
    const was = JSON.stringify(mine) + shown;
    mine = next;
    shown = active() ? "on" : "off";
    store.set("plus", mine);
    if (was === JSON.stringify(mine) + shown) return;
    paintNav();
    events.emit("plus", state());
    if (onPage()) ui.render();
  };

  const refresh = async () => {
    const me = Crystal.account;
    if (!me) return state();
    const { data, error } = await me.client.rpc("plus_state");
    if (error) throw error;
    if (Crystal.account?.id === me.id) keep({ id: me.id, until: data.until, source: data.source, renews: data.renews, tried: data.tried });
    return state();
  };

  const ask = async body => {
    const me = Crystal.account;
    if (!me) throw new Error("signin");
    const { data, error } = await me.client.functions.invoke("plus", { body });
    if (!error) return data;
    const why = await error.context?.json?.().catch(() => null);
    throw new Error(why?.error || "down");
  };

  const loadOffer = () => asking ||= (async () => {
    const { supabaseUrl: url, supabaseKey: key } = window.CRYSTALFY_CONFIG || {};
    if (!url) return;
    try {
      const r = await fetch(`${url}/functions/v1/plus`, { method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: '{"act":"offer"}', signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error(r.status);
      offer = { ...offer, ...await r.json() };
      if (onPage()) paintPay();
    } catch (e) {
      console.warn("plus offer", e.message);
      asking = null;
    }
  })();

  const signInFor = what => {
    wish = what;
    toast("Сначала войди или создай аккаунт, это минута");
    ui.navigate("page", "account");
  };

  const act = async job => {
    if (busy) return;
    busy = true;
    paintPay();
    try { await job(); } catch (e) { toast(explain(e)); } finally {
      busy = false;
      if (onPage()) paintPay();
    }
  };

  const call = async (name, args) => {
    const { error } = await Crystal.account.client.rpc(name, args);
    if (error) throw error;
    await refresh();
  };

  const start = () => {
    if (!Crystal.account) { signInFor("try"); return; }
    act(async () => {
      await call("plus_try");
      toast("Plus включен на 14 дней, пробуй все");
    });
  };

  const redeem = code => {
    if (!code.trim()) return;
    if (!Crystal.account) { signInFor(""); return; }
    act(async () => {
      await call("plus_redeem", { given: code });
      toast(`Код принят, Plus до ${dateOf(mine.until)}`);
    });
  };

  const buy = () => {
    if (!Crystal.account) { signInFor("buy"); return; }
    act(async () => {
      const { url } = await ask({ act: "buy", plan });
      window.open(url, "_blank", "noopener");
      watch();
    });
  };

  const watch = () => {
    clearInterval(waiting);
    const before = mine?.until || "";
    const deadline = Date.now() + 15 * 60000;
    waiting = setInterval(async () => {
      if (Date.now() > deadline) { clearInterval(waiting); waiting = 0; paintPay(); return; }
      await refresh().catch(() => {});
      if ((mine?.until || "") === before) return;
      clearInterval(waiting);
      waiting = 0;
      paintPay();
      toast(`Оплата прошла, Plus до ${dateOf(mine.until)}. Спасибо!`);
    }, 4000);
    paintPay();
  };

  const need = feature => {
    if (active()) return true;
    ui.navigate("page", "plus").then(() => {
      const card = document.querySelector(`[data-feature="${feature}"]`);
      card?.scrollIntoView({ block: "center" });
      card?.classList.add("wanted");
    });
    toast("Это часть Crystalfy Plus");
    return false;
  };

  const page = () => document.querySelector(".plus-page");
  const onPage = () => Crystal.state.view === "page" && Crystal.state.param === "plus";

  const nav = document.createElement("button");
  nav.className = "nav-item plus-nav";
  nav.dataset.page = "plus";
  document.querySelector(".side-bottom").prepend(nav);
  const paintNav = () => {
    nav.innerHTML = `${GEM}<span>Crystalfy Plus</span>${active() ? "<em>вкл</em>" : ""}`;
    nav.classList.toggle("active", onPage());
  };

  const status = () => {
    if (active()) return `<b>Plus включен до ${dateOf(mine.until)}</b><span>${mine.renews ? "Продлевается сам каждые 30 дней, отключить можно в Telegram" : mine.source === "trial" ? "Это пробный период, сам в платный он не превратится" : "Сам не продлевается, лишнего не спишется"}</span>`;
    if (mine?.until) return `<b>Plus закончился ${dateOf(mine.until)}</b><span>Твои плейлисты, копии и настройки на месте</span>`;
    return "";
  };

  const heroButtons = () => active()
    ? '<button class="btn" data-go="themes">Выбрать живую тему</button><button class="btn ghost" data-go="account">Оформить профиль</button>'
    : `${mine?.tried ? "" : '<button class="btn" data-try>Попробовать 14 дней бесплатно</button>'}<button class="btn ghost" data-to-pay>Посмотреть цену</button>`;

  const paintPay = () => {
    const box = page()?.querySelector("[data-pay]");
    if (!box) return;
    const typed = box.querySelector("[data-code] input")?.value || "";
    const year = plan === "year";
    const saved = Math.round((1 - offer.year / (offer.month * 12)) * 100);
    box.innerHTML = `<div class="plus-price">
        <div class="seg"><button class="${year ? "active" : ""}" data-plan="year">Год${saved > 0 ? ` · дешевле на ${saved}%` : ""}</button><button class="${year ? "" : "active"}" data-plan="month">Месяц</button></div>
        <div class="plus-sum" data-price><b>${offer[plan]}</b><span>звезд Telegram<small>${DOLLARS[plan]} за ${year ? "год" : "месяц"}</small></span></div>
        <button class="btn" data-buy ${!offer.open || busy ? "disabled" : ""}>${busy ? "Секунду…" : active() ? "Продлить" : "Оформить Plus"}</button>
        <p class="hint">${waiting ? "Жду оплату. Заплати в Telegram и вернись сюда, Plus включится сам." : offer.open ? year ? "Один платеж на 365 дней, сам не продлевается." : "Продлевается каждые 30 дней, отключить можно в Telegram в любой момент." : "Оплата скоро откроется. Пока можно взять пробный период или ввести код."}</p>
      </div>
      <div class="plus-side">
        <h3>Есть код?</h3>
        <form class="key-field" data-code><input class="field" maxlength="24" placeholder="ABCD-EFGH-2345" autocomplete="off" spellcheck="false" value="${esc(typed)}" aria-label="Код Plus"><button class="btn ghost" ${busy ? "disabled" : ""}>Активировать</button></form>
        <p class="hint">Если передумаешь в первые 14 дней после оплаты, вернем звезды. ${offer.bot ? `Вопросы по оплате: <a href="https://t.me/${esc(offer.bot)}" target="_blank" rel="noopener">@${esc(offer.bot)}</a>.` : ""} <a href="${TERMS}" target="_blank" rel="noopener">Условия</a></p>
      </div>`;
  };

  const FREE = ["Поиск по всем площадкам", "Песни целиком", "Плейлисты и их перенос", "Лайки и плейлисты на всех устройствах", "Тексты песен", "Все темы и плагины, что есть сейчас", "Комнаты с друзьями", "Статус в Discord", "Копия медиатеки в файл"];

  const view = root => {
    scene?.stop();
    root.innerHTML = `<div class="plus-page">
      <section class="plus-hero ${active() ? "on" : ""}"><canvas></canvas>
        <div class="plus-lead"><small>${GEM}Crystalfy Plus</small><h1>${active() ? "Ты в Plus" : "Больше красоты и ничего лишнего"}</h1>
        <p>${active() ? "Спасибо, что поддерживаешь Crystalfy." : "Живые темы, умные плейлисты, копии медиатеки по дням и профиль, который заметят."}</p>
        <div class="plus-status">${status()}</div><div class="plus-buttons">${heroButtons()}</div></div></section>
      <div class="plus-features">${[...features.values()].map(f => `<button class="plus-card" data-feature="${f.id}"><i class="plus-pic">${f.picture?.() || ""}</i><b>${esc(f.title)}</b><span>${esc(f.text)}</span></button>`).join("")}</div>
      <section class="plus-pay" data-pay></section>
      ${Crystal.gift?.strip() || ""}
      <section class="plus-free"><h3>Остается бесплатным</h3><p>За музыку и поиск мы денег не берем: они одинаковые у всех.</p><ul>${FREE.map(x => `<li>${CHECK}${x}</li>`).join("")}</ul></section>
    </div>`;
    paintPay();
    loadOffer();
    scene = Crystal.scenes.play(root.querySelector(".plus-hero canvas"), "chrome", ["#050505", "#8a8a8a", "#3a3a3a", "#ffffff"], { density: 1, limit: 1100, awake: () => !Crystal.state.eco && onPage(), sound: false });
  };

  document.addEventListener("click", e => {
    if (!onPage() || !e.target.closest(".plus-page")) return;
    const t = e.target;
    if (t.closest("[data-try]")) { start(); return; }
    if (t.closest("[data-to-pay]")) { page().querySelector("[data-pay]").scrollIntoView({ behavior: "smooth", block: "center" }); return; }
    if (t.closest("[data-buy]")) { buy(); return; }
    const chosen = t.closest("[data-plan]");
    if (chosen) { plan = chosen.dataset.plan; paintPay(); return; }
    const go = t.closest("[data-go]");
    if (go) { go.dataset.go === "account" ? ui.navigate("page", "account") : ui.navigate(go.dataset.go); return; }
    const card = t.closest("[data-feature]");
    if (card) features.get(card.dataset.feature)?.open?.();
  });
  document.addEventListener("submit", e => {
    if (!e.target.matches("[data-code]")) return;
    e.preventDefault();
    redeem(e.target.querySelector("input").value);
  });

  events.on("account", me => {
    if (!me) { clearInterval(waiting); waiting = 0; keep(null); return; }
    if (mine && mine.id !== me.id) keep(null);
    const next = wish;
    wish = "";
    if (next) ui.navigate("page", "plus");
    refresh().catch(e => console.warn("plus", e.message)).then(() => {
      if (next === "try" && !active() && !mine?.tried) start();
      if (next === "buy") buy();
    });
  });
  events.on("render", () => {
    nav.classList.toggle("active", onPage());
    if (!onPage() && scene) { scene.stop(); scene = null; }
  });
  setInterval(() => {
    if (mine && shown !== (active() ? "on" : "off")) keep({ ...mine });
  }, 30000);
  setInterval(() => refresh().catch(() => {}), 6 * 3600000);

  shown = active() ? "on" : "off";
  paintNav();
  registry.pages.set("plus", { title: "Crystalfy Plus", hidden: true, render: view });
  ui.addCommand({ title: "Crystalfy Plus", hint: "Подписка", run: () => ui.navigate("page", "plus") });

  return { active, state, refresh, need, redeem, ask, explain, terms: TERMS, dollars: DOLLARS, offer: async () => { await loadOffer(); return offer; }, tag: '<span class="plus-tag">Plus</span>', addFeature: f => features.set(f.id, f) };
})();
