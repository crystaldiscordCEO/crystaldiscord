"use strict";

Crystal.badges = (() => {
  const { store, state, events, ui } = Crystal;
  const { esc } = ui;
  const DAY = 86400000;
  const NONE = "none";
  const SUBSCRIPTION = "Подписка";
  const most = person => (person?.look ? 6 : 3);

  const ICONS = {
    note: "M9 17.500a2.800 2.800 0 1 1-2-2.700V5l11-2v11.500a2.800 2.800 0 1 1-2-2.700V7.400L9 8.700z",
    clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm1 4v4.600l3.200 3.200-1.400 1.400L11 12.400V7z",
    flame: "M12.500 2.500c.6 3.600 5.500 5.600 5.500 11a6 6 0 0 1-12 0c0-2.600 1.300-4.200 2.600-5.600.3 1.500.9 2.300 1.900 2.700-.5-3 .3-6 2-8.100z",
    heart: "M12 20.500C5.500 15.800 3 12.600 3 9a4.700 4.700 0 0 1 9-2 4.700 4.700 0 0 1 9 2c0 3.600-2.500 6.800-9 11.500z",
    compass: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm4.500 4.500-2.800 6.200-6.200 2.800 2.800-6.200z",
    loop: "M17 3l4 4-4 4V8.500H8.500a2 2 0 0 0-2 2V12H4v-2a4 4 0 0 1 4-4h9zM7 21l-4-4 4-4v2.500h8.500a2 2 0 0 0 2-2V12H20v2a4 4 0 0 1-4 4H7z",
    star: "m12 3 2.700 5.700 6.300.8-4.600 4.300 1.200 6.200-5.600-3.100L6.400 20l1.200-6.200L3 9.500l6.300-.8z",
    moon: "M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10z",
    sun: "M12 7.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9zM11 2h2v3.500h-2zm0 16.500h2V22h-2zM2 11h3.500v2H2zm16.500 0H22v2h-3.500zM5.600 4.200 8 6.600 6.600 8 4.200 5.600zM17.400 16l2.400 2.400-1.400 1.400-2.400-2.400zM4.200 18.400 6.600 16 8 17.400l-2.400 2.400zM16 6.600l2.400-2.400 1.400 1.400L17.400 8z",
    list: "M4 6h11v2H4zm0 4.500h9v2H4zM4 15h6v2H4zm13-4.500v5.200a2.300 2.300 0 1 0 1.800 2.200v-5.400H21v-2z",
    brush: "M20.500 3.500c-4 1.500-8 5-10 8.300l2.200 2.200c3.300-2 6.800-6 8.300-10zM9 13.500c-2.200 0-3.200 1.500-3.200 3.200 0 1.300-.8 2.100-2.300 2.300 1 1.200 2.500 1.700 4 1.700 2.600 0 4.200-1.700 4.200-4z",
    people: "M8.500 12a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zm7.500 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 19c0-3 2.900-5 6.500-5s6.500 2 6.500 5v1H2zm14.700 1v-1.200c0-1.600-.7-3-1.800-4l1.100-.1c3 0 6 1.600 6 4.300v1z",
    disc: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 5.500a3.500 3.500 0 1 1 0 7 3.500 3.500 0 0 1 0-7z",
    snow: "M11 2h2v5.300l2.300-2.300 1.400 1.400L13 10.100v.2l.1-.1 1.500-5 1.900.6-.8 2.900 4.500-2.700 1 1.700-4.500 2.700 2.900.8-.5 1.900-5.100-1.300.1.200 5.100-1.300.5 1.900-2.900.8 4.500 2.700-1 1.700-4.500-2.700.8 2.900-1.900.6-1.500-5-.1-.1v.2l3.700 3.700-1.400 1.400-2.300-2.300V22h-2v-5.300L8.700 19l-1.400-1.400L11 13.900v-.2l-.1.1-1.500 5-1.900-.6.8-2.900-4.500 2.700-1-1.700 4.500-2.700-2.900-.8.5-1.900 5.100 1.300-.1-.2-5.100 1.300-.5-1.900 2.900-.8-4.500-2.700 1-1.700 4.500 2.700-.8-2.900 1.900-.6 1.500 5 .1.100v-.2L7.300 6.400 8.700 5 11 7.300z",
    crown: "M3 8l4.500 3.500L12 5l4.500 6.500L21 8l-1.800 10.500H4.800z",
    shield: "M12 2.500 20 5.500v6c0 5-3.400 8.400-8 10-4.600-1.600-8-5-8-10v-6zm4.300 6.200-1.400-1.400-4 4.200-1.800-1.800-1.400 1.400 3.200 3.200z",
    flask: "M9 3h6v2h-1v4.500l5.200 8.700a1.900 1.900 0 0 1-1.700 2.800h-11a1.900 1.900 0 0 1-1.700-2.800L10 9.500V5H9z",
    bug: "M12 6a4 4 0 0 1 4 3.200l2.600-1.700 1 1.700-3.100 2V13H20v2h-3.500l-.4 1.700 2.900 1.900-1 1.700-2.900-1.900A4.500 4.500 0 0 1 12 20a4.500 4.500 0 0 1-3.100-1.600L6 20.300l-1-1.700 2.900-1.900-.4-1.700H4v-2h3.500v-1.800l-3.100-2 1-1.700L8 9.200A4 4 0 0 1 12 6zM9 3.500l1.400-1L12 4.600l1.600-2.100 1.400 1L13 6h-2z",
    mic: "M12 14.500a3.500 3.500 0 0 0 3.500-3.500V6a3.500 3.500 0 1 0-7 0v5a3.500 3.500 0 0 0 3.500 3.500zM6 11H4.200a7.800 7.800 0 0 0 6.800 7.700v2.800h2v-2.800a7.800 7.800 0 0 0 6.800-7.700H18a6 6 0 0 1-12 0z",
    one: "M10.200 5H14v14h-3.300V8.900L8 10.100V7z",
    gem: "M7 4h10l4 5.500L12 20.500 3 9.500zm1.200 2L6 9h12l-2.200-3z"
  };

  const HONORS = {
    owner: { title: "Создатель Crystalfy", icon: "crown", metal: "gold", how: "Автор этого плеера" },
    team: { title: "Команда Crystalfy", icon: "shield", metal: "crystal", how: "Делает плеер лучше каждый день" },
    tester: { title: "Тестировщик", icon: "flask", metal: "sky", how: "Пробует новые версии раньше всех" },
    bugs: { title: "Охотник за багами", icon: "bug", metal: "mint", how: "Помогает находить и чинить ошибки" },
    friend: { title: "Друг проекта", icon: "heart", metal: "rose", how: "Помогает Crystalfy расти" },
    artist: { title: "Музыкант", icon: "mic", metal: "night", how: "Пишет свою музыку" },
    first: { title: "Один из первых", icon: "one", metal: "silver", how: "Место в первой тысяче аккаунтов" },
    plus: { title: "Crystalfy Plus", icon: "gem", metal: "steel", kind: SUBSCRIPTION, how: "Поддерживает проект, а значок растет со временем" },
    "plus-1": { title: "Plus, 1 месяц", icon: "gem", metal: "silver", kind: SUBSCRIPTION, how: "Первый месяц вместе с Plus" },
    "plus-3": { title: "Plus, 3 месяца", icon: "gem", metal: "gold", kind: SUBSCRIPTION, how: "Три месяца вместе с Plus" },
    "plus-6": { title: "Plus, полгода", icon: "gem", metal: "crystal", kind: SUBSCRIPTION, how: "Полгода вместе с Plus" },
    "plus-12": { title: "Plus, год", icon: "gem", metal: "prism", kind: SUBSCRIPTION, how: "Целый год вместе с Plus" }
  };

  const stats = () => store.get("plugin.stats.data", null) || {};
  const sum = list => Object.values(list || {}).reduce((a, b) => a + (+b || 0), 0);
  const best = list => Object.values(list || {}).reduce((a, b) => Math.max(a, +b || 0), 0);
  const hoursOf = (data, from, to) => Object.values(data.months || {}).reduce((all, m) => all + (m.hours || []).slice(from, to).reduce((a, b) => a + b, 0), 0) / 3600;
  const run = days => {
    let top = 0;
    let now = 0;
    let last = 0;
    Object.keys(days || {}).filter(d => days[d] > 30).map(d => Date.parse(d + "T00:00:00Z")).sort((a, b) => a - b).forEach(d => {
      now = d - last === DAY ? now + 1 : 1;
      last = d;
      top = Math.max(top, now);
    });
    return top;
  };

  const LADDERS = [
    { id: "tracks", icon: "note", names: ["Слушатель", "Меломан", "Аудиофил"], goals: [100, 1000, 5000], how: ["100 включенных песен", "1000 включенных песен", "5000 включенных песен"], count: d => Object.values(d.tracks || {}).reduce((a, r) => a + (r.plays || 0), 0) },
    { id: "hours", icon: "clock", names: ["Сутки в музыке", "Неделя в музыке", "Месяц в музыке"], goals: [24, 168, 720], how: ["24 часа музыки", "168 часов музыки", "720 часов музыки"], count: d => Math.floor(sum(d.days) / 3600) },
    { id: "streak", icon: "flame", names: ["Разогрев", "Неделя подряд", "Месяц подряд"], goals: [3, 7, 30], how: ["3 дня подряд с музыкой", "7 дней подряд с музыкой", "30 дней подряд с музыкой"], count: d => run(d.days) },
    { id: "likes", icon: "heart", names: ["Есть вкус", "Коллекционер", "Хранитель"], goals: [25, 100, 500], how: ["25 любимых песен", "100 любимых песен", "500 любимых песен"], count: () => state.liked.size },
    { id: "artists", icon: "compass", names: ["Любопытный", "Исследователь", "Картограф"], goals: [25, 100, 500], how: ["25 разных артистов", "100 разных артистов", "500 разных артистов"], count: d => Object.keys(d.artists || {}).length }
  ];
  const METALS = ["steel", "silver", "gold"];
  const SINGLE = [
    { id: "repeat", title: "На репите", icon: "loop", metal: "rose", kind: "За музыку", goal: 25, how: "Одна песня 25 раз", count: d => Object.values(d.tracks || {}).reduce((a, r) => Math.max(a, r.plays || 0), 0) },
    { id: "fan", title: "Фанат", icon: "star", metal: "gold", kind: "За музыку", goal: 10, how: "10 часов одного артиста", count: d => Math.floor(best(d.artists) / 3600) },
    { id: "owl", title: "Сова", icon: "moon", metal: "night", kind: "За музыку", goal: 5, how: "5 часов музыки после полуночи", count: d => Math.floor(hoursOf(d, 0, 5)) },
    { id: "lark", title: "Жаворонок", icon: "sun", metal: "dawn", kind: "За музыку", goal: 5, how: "5 часов музыки с 5 до 9 утра", count: d => Math.floor(hoursOf(d, 5, 9)) },
    { id: "curator", title: "Куратор", icon: "list", metal: "sky", kind: "За творчество", goal: 5, how: "5 своих плейлистов", count: () => store.get("playlists", []).length },
    { id: "designer", title: "Дизайнер", icon: "brush", metal: "mint", kind: "За творчество", goal: 1, how: "Своя тема оформления", count: () => Crystal.customThemes?.list?.().length || 0 },
    { id: "friends", title: "В компании", icon: "people", metal: "sky", kind: "За компанию", goal: 1, how: "Музыка вместе с другом", count: () => marks().friends || 0 },
    { id: "dj", title: "Диджей", icon: "disc", metal: "night", kind: "За компанию", goal: 3, how: "3 гостя в своей комнате", count: () => marks().dj || 0 },
    { id: "winter-26", title: "Зима 2026", icon: "snow", metal: "crystal", kind: "Сезонный значок", goal: 1, how: "Песня с 20 декабря по 14 января", until: Date.UTC(2027, 0, 15), count: d => Object.keys(d.days || {}).filter(x => x >= "2026-12-20" && x <= "2027-01-14").length ? 1 : 0 }
  ];

  const EARNED = Object.fromEntries([
    ...LADDERS.flatMap(l => l.names.map((title, i) => [`${l.id}-${i + 1}`, { title, icon: l.icon, metal: METALS[i], kind: `Уровень ${i + 1} из ${l.names.length}`, how: l.how[i], goal: l.goals[i], count: l.count, ladder: l.id, level: i }])),
    ...SINGLE.map(b => [b.id, b])
  ]);
  const ALL = { ...HONORS, ...EARNED };

  const marks = () => store.get("badges", {}).marks || {};
  const earned = () => store.get("badges", {}).earned || {};
  const mark = (name, value) => {
    const kept = store.get("badges", {});
    if ((kept.marks?.[name] || 0) >= value) return;
    store.set("badges", { ...kept, marks: { ...kept.marks, [name]: value } });
    check();
  };

  const check = (quiet = false) => {
    const data = stats();
    const have = earned();
    const fresh = Object.entries(EARNED).filter(([id, b]) => !have[id] && b.count(data) >= b.goal).map(([id]) => id);
    if (!fresh.length) return;
    const kept = store.get("badges", {});
    store.set("badges", { ...kept, earned: { ...kept.earned, ...Object.fromEntries(fresh.map(id => [id, Date.now()])) } });
    events.emit("badges", fresh);
    if (!quiet) fresh.slice(-3).forEach((id, i) => setTimeout(() => celebrate(id), i * 1200));
  };

  const art = (id, size = 24) => {
    const b = Object.hasOwn(ALL, id) ? ALL[id] : null;
    if (!b) return "";
    return `<i class="badge m-${b.metal}" style="--b:${size}px" role="img" aria-label="${esc(b.title)}" data-badge="${id}"><svg viewBox="0 0 24 24"><path fill-rule="evenodd" d="${ICONS[b.icon]}"/></svg></i>`;
  };

  const about = id => {
    if (!Object.hasOwn(ALL, id)) return null;
    const { title, how, metal, kind = "Особый значок" } = ALL[id];
    return { title, text: how, kind, metal };
  };

  const celebrate = id => {
    document.querySelector(".badge-news")?.remove();
    const box = document.createElement("button");
    box.className = "badge-news glass";
    box.innerHTML = `${art(id, 58)}<span><small>Новый значок</small><b>${esc(ALL[id].title)}</b><em>${esc(ALL[id].how)}</em></span>`;
    box.onclick = () => { box.remove(); Crystal.profile?.edit("badges"); };
    document.body.appendChild(box);
    setTimeout(() => { box.classList.add("out"); setTimeout(() => box.remove(), 400); }, 6000);
  };

  const base = id => (id.startsWith("plus") ? "plus" : id);
  const shown = person => {
    const honors = person?.honors || [];
    const chosen = person?.badges || [];
    const wanted = chosen.map(id => (id === "plus" ? honors.find(h => h.startsWith("plus")) || "" : id)).filter(id => Object.hasOwn(EARNED, id) || (Object.hasOwn(HONORS, id) && honors.includes(id)));
    const all = wanted.length || chosen.includes(NONE) ? wanted : honors.filter(id => Object.hasOwn(HONORS, id));
    return [...new Set(all)].slice(0, most(person));
  };
  const toggled = (person, badge) => {
    const now = shown(person).map(base);
    const mine = badge.family || [base(badge.id)];
    const rest = now.filter(id => !mine.includes(id));
    if (rest.length < now.length) return rest.length ? rest : [NONE];
    return rest.length < most(person) ? [...rest, base(badge.id)] : null;
  };
  const raised = (person, fresh) => {
    const next = (person.badges || []).map(id => { const b = EARNED[id]; return b?.ladder ? fresh.filter(f => EARNED[f].ladder === b.ladder && EARNED[f].level > b.level).pop() || id : id; });
    return next.some((id, i) => id !== person.badges[i]) ? next : null;
  };

  const list = person => {
    const data = stats();
    const have = earned();
    const worn = new Set((person?.badges || []).concat(shown(person)));
    const honors = (person?.honors || []).filter(id => Object.hasOwn(HONORS, id)).map(id => ({ ...HONORS[id], id, got: true, special: true, worn: worn.has(id) }));
    const ladders = LADDERS.map(l => {
      const steps = l.names.map((_, i) => `${l.id}-${i + 1}`);
      const top = steps.findLastIndex(id => have[id] || worn.has(id));
      const id = steps[Math.max(0, top)];
      const next = steps[top + 1];
      return { ...EARNED[id], id, family: steps, got: top >= 0, worn: steps.some(x => worn.has(x)), ...(next ? { have: Math.min(l.count(data), EARNED[next].goal), need: EARNED[next].goal, next: EARNED[next].title } : {}) };
    });
    const single = SINGLE.filter(b => have[b.id] || worn.has(b.id) || !b.until || b.until > Date.now()).map(b => {
      const got = !!have[b.id] || worn.has(b.id);
      return { ...EARNED[b.id], id: b.id, got, worn: worn.has(b.id), ...(got ? {} : { have: Math.min(b.count(data), b.goal), need: b.goal }) };
    });
    return [...honors, ...ladders, ...single];
  };

  let timer = 0;
  const soon = () => { clearTimeout(timer); timer = setTimeout(check, 4000); };
  ["trackchange", "like", "restored"].forEach(name => events.on(name, soon));
  setInterval(check, 60000);
  setTimeout(() => check(!store.get("badges", null)), 2500);

  return { all: ALL, most, art, about, list, shown, toggled, raised, mark, check, earned, celebrate };
})();
