{
  const T = {
    ru: { sup: 'Поддержка', supSub: 'Выбери, где тебе удобнее задать вопрос.', supDc: 'Сервер CrystalDiscord: канал #support, новости и бета-версии.', supTg: 'CrystalDiscord в Telegram: вопросы и новости.', supBug: 'Сообщить об ошибке', supBugP: 'Задача на GitHub с описанием проблемы.', nHome: 'Главная', nBrowser: 'Браузер', nMusic: 'Музыка',  nFaq: 'Вопросы', dl: 'Скачать', h1: 'Красивый интерфейс, мощные моды для Discord.', lead: 'Темы и плагины из каталога BetterDiscord. Скачай файл и загрузи его в меню CrystalDiscord.', totalLbl: 'тем и плагинов', all: 'Всё', themes: 'Темы', plugins: 'Плагины', byDl: 'Популярные', byLk: 'По лайкам', byNew: 'Новые', byAz: 'По названию', results: 'результатов', more: 'Показать ещё', search: 'Поиск тем и плагинов…', foot: 'Темы и плагины созданы их авторами, взяты из каталога BetterDiscord (betterdiscord.app). CrystalDiscord не связан с Discord Inc.', theme: 'тема', plugin: 'плагин', get: 'Скачать', page: 'Страница', by: 'от', empty: 'Ничего не нашлось.', loadErr: 'Не удалось загрузить каталог. Обнови страницу.',
      howT: '<b>Как поставить тему:</b> скачай файл .theme.css → в Discord открой меню CrystalDiscord → «Темы» → «Мои темы» → «Загрузить тему». Мод сам скачает всё, что подгружает тема. Старые темы (до 2023 года) могут не работать с нынешним Discord.',
      howP: '<b>Как поставить плагин:</b> скачай файл .plugin.js → в меню CrystalDiscord открой «Плагины» → папку плагинов и положи туда файл. Плагинам, которым нужны библиотеки (например BDFDB от DevilBro), нужна и сама библиотека; часть сложных плагинов BetterDiscord может не запуститься.' },
    en: { sup: 'Support', supSub: 'Pick where it’s easiest for you to ask.', supDc: 'The CrystalDiscord server: the #support channel, news and betas.', supTg: 'CrystalDiscord on Telegram: questions and news.', supBug: 'Report a bug', supBugP: 'Open a GitHub issue describing the problem.', nHome: 'Home', nBrowser: 'Browser', nMusic: 'Music',  nFaq: 'FAQ', dl: 'Download', h1: 'Beautiful UI, powerful mods for Discord.', lead: 'Themes and plugins from the BetterDiscord catalog. Download a file and load it in the CrystalDiscord menu.', totalLbl: 'themes & plugins', all: 'All', themes: 'Themes', plugins: 'Plugins', byDl: 'Popular', byLk: 'Most liked', byNew: 'Newest', byAz: 'By name', results: 'results', more: 'Show more', search: 'Search themes & plugins…', foot: 'Themes and plugins are the work of their authors from the BetterDiscord catalog (betterdiscord.app). CrystalDiscord is not affiliated with Discord Inc.', theme: 'theme', plugin: 'plugin', get: 'Download', page: 'Page', by: 'by', empty: 'Nothing found.', loadErr: 'Could not load the catalog. Refresh the page.',
      howT: '<b>How to install a theme:</b> download the .theme.css file → open the CrystalDiscord menu in Discord → Themes → My themes → Upload theme. The mod fetches everything the theme loads. Old themes (before 2023) may not work with today’s Discord.',
      howP: '<b>How to install a plugin:</b> download the .plugin.js file → in the CrystalDiscord menu open Plugins → plugin folder and drop the file there. Plugins that need a library (e.g. DevilBro’s BDFDB) need the library too; some complex BetterDiscord plugins may not start.' },
  };
  let lang = 'ru';
  try { lang = localStorage.getItem('cd-lang') || ((navigator.language || '').toLowerCase().match(/^(ru|uk)/) ? 'ru' : 'en'); } catch {}
  if (lang !== 'en') lang = 'ru';
  const t = (k) => T[lang][k];
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const st = { type: params.get('type') === 'p' ? 'p' : params.get('type') === 't' ? 't' : '', q: '', sort: 'dl', limit: 48 };
  let items = [];
  const fmt = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1).replace('.0', '') + 'k' : String(n);
  const ICON = {
    heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
    down: '<svg viewBox="0 0 24 24"><path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  };
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function card(x) {
    const c = el('div', 'item');
    const th = el('div', 'thumb');
    th.append(el('div', 'ph', x.name.replace(/[^A-Za-zА-Яа-я0-9]/g, '').slice(0, 2).toUpperCase() || '?'));
    if (x.thumb) {
      const img = new Image(); img.loading = 'lazy'; img.decoding = 'async'; img.alt = ''; img.referrerPolicy = 'no-referrer';
      img.onload = () => th.querySelector('.ph') && th.querySelector('.ph').remove();
      img.onerror = () => img.remove();
      img.src = 'https://betterdiscord.app/image/' + x.thumb; th.append(img);
    }
    th.append(el('span', 'badge ' + x.type, x.type === 't' ? t('theme') : t('plugin')));
    const b = el('div', 'body');
    b.append(el('h3', '', x.name), el('p', '', x.desc));
    const m = el('div', 'meta');
    const lk = el('span'); lk.innerHTML = ICON.heart; lk.append(fmt(x.likes));
    const dl = el('span'); dl.innerHTML = ICON.down; dl.append(fmt(x.downloads));
    m.append(lk, dl, el('span', 'by', t('by') + ' ' + x.author));
    b.append(m);
    const a = el('div', 'acts');
    const g = el('a', 'dl'); g.innerHTML = ICON.down; g.append(t('get')); g.href = 'https://betterdiscord.app/download?id=' + x.id; g.rel = 'noopener';
    const p = el('a', 'pg', t('page')); p.href = 'https://betterdiscord.app/' + (x.type === 't' ? 'themes/' : 'plugins/') + encodeURIComponent(x.name); p.target = '_blank'; p.rel = 'noopener';
    a.append(g, p);
    c.append(th, b, a);
    return c;
  }
  function list() {
    const q = st.q.trim().toLowerCase();
    let r = items.filter((x) => (!st.type || x.type === st.type) && (!q || (x.name + ' ' + x.desc + ' ' + x.author).toLowerCase().includes(q)));
    const S = { dl: (a, b) => b.downloads - a.downloads, lk: (a, b) => b.likes - a.likes, new: (a, b) => b.id - a.id, az: (a, b) => a.name.localeCompare(b.name) };
    return r.sort(S[st.sort]);
  }
  function render() {
    const r = list();
    $('shown').textContent = r.length;
    const g = $('grid');
    g.replaceChildren(...(r.length ? r.slice(0, st.limit).map(card) : [el('div', 'empty', t('empty'))]));
    $('moreBtn').hidden = r.length <= st.limit;
    document.querySelectorAll('#seg button').forEach((b) => b.classList.toggle('on', b.dataset.t === st.type));
    $('lnT').classList.toggle('on', st.type !== 'p'); $('lnP').classList.toggle('on', st.type === 'p');
    $('howText').innerHTML = st.type === 'p' ? t('howP') : t('howT');
  }
  function applyLang() {
    document.documentElement.lang = lang;
    document.querySelectorAll('[data-i]').forEach((e) => { e.textContent = t(e.dataset.i); });
    $('q').placeholder = t('search');
    document.querySelectorAll('#langSw button').forEach((b) => b.classList.toggle('on', b.dataset.l === lang));
    render();
  }
  document.querySelectorAll('#langSw button').forEach((b) => b.onclick = () => { lang = b.dataset.l; try { localStorage.setItem('cd-lang', lang); } catch {} applyLang(); });
  document.querySelectorAll('#seg button').forEach((b) => b.onclick = () => { st.type = b.dataset.t; st.limit = 48; history.replaceState(null, '', st.type ? '?type=' + st.type : location.pathname); render(); });
  $('q').addEventListener('input', (e) => { st.q = e.target.value; st.limit = 48; render(); });
  $('sort').onchange = (e) => { st.sort = e.target.value; render(); };
  $('moreBtn').onclick = () => { st.limit += 48; render(); };

  fetch('addons.txt').then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); }).then((txt) => {
    items = txt.split('\n').filter(Boolean).map((l) => { const f = l.split('|'); return { id: +f[0], type: f[1], name: f[2], desc: f[3], downloads: +f[4], likes: +f[5], thumb: +f[6], author: (f[7] || '').trim() }; }).filter((x) => x.id && x.name);
    $('total').textContent = items.length;
    render();
  }).catch(() => { $('grid').replaceChildren(el('div', 'empty', t('loadErr'))); });
  applyLang();

  fetch('https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/main/mod/manifest.json').then((r) => r.json()).then((m) => document.querySelectorAll('.ver').forEach((e) => { e.textContent = 'v' + m.version; })).catch(() => {});
  document.addEventListener('click', (e) => {
    if (!e.target.closest('[data-dl]')) return;
    fetch('https://htqfxeaxrkkqlcfxfgoa.supabase.co/rest/v1/rpc/hit_counter', { method: 'POST', keepalive: true, headers: { apikey: 'sb_publishable_WMVe99ulEe9f5tBDkALgbw_d9DWU-mr', 'content-type': 'application/json' }, body: '{"k":"downloads"}' }).catch(() => {});
  });
  const nav = document.querySelector('nav');
  let prevY = 0;
  window.addEventListener('scroll', () => {
    const y = window.scrollY;
    nav.classList.toggle('hide', y > 120 && y > prevY);
    prevY = y;
  }, { passive: true });
}
