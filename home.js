{
  const feats = [
    ['Косметика из магазина', 'Больше 700 украшений аватара, около 300 табличек имени и больше 350 эффектов профиля из магазина Discord, разложенные по коллекциям. Каталог подгружается сам.'],
    ['Все значки', 'Больше 90 значков, старые и новые многоуровневые: «Разные игры», «Время игры», «Стриминг», «Возраст учётной записи», Nitro и бусты. Выбранный значок заменяет настоящий того же вида.'],
    ['Профиль', 'Свой аватар и баннер, в том числе анимированные GIF, своё имя и «Обо мне». Видят все пользователи мода, предпросмотр как в Discord.'],
    ['Темы', 'Свои цвета для всего Discord, каталог свежих тем в один клик, «Мои темы» с превью и любые темы BetterDiscord.'],
    ['Плавный набор', 'Курсор плавно доезжает до каждой буквы, шрифт и размер текста на выбор, свои звуки набора.'],
    ['Русский и английский', 'Всё меню мода на русском или английском, переключатель в правом верхнем углу.'],
  ];
  document.getElementById('feats').innerHTML = feats.map(([t, p]) => `<div class="feat"><dt>${t}</dt><dd>${p}</dd></div>`).join('');

  const vplug = [['NoTrack', 'без аналитики, метрик и Sentry'], ['NoTypingAnimation', 'без анимации «печатает…»'], ['ConsoleJanitor', 'без мусора в консоли'], ['BetterSettings', 'настройки без задержек']];
  document.getElementById('meter').innerHTML = vplug.map(([n, v]) => `<div class="row"><span>${n}</span><em>${v}</em></div>`).join('') +
    '<p class="note">Код плагинов взят из Vencord (GPL-3.0), © Vendicated and contributors.</p>';

  const qa = [
    ['Это безопасно для аккаунта?', 'Мод меняет только то, что видно в твоём клиенте, и не трогает твой токен. Но любые модификации клиента нарушают условия использования Discord, поэтому ставь мод на свой риск.'],
    ['Кто видит мою косметику?', 'Ты и все, у кого стоит CrystalDiscord, даже если вы не друзья. В обычном Discord у тебя остаётся настоящий профиль. На аккаунте ничего не покупается и не меняется.'],
    ['Почему в профиле «Играет в CrystalDiscord»?', 'Пока мод включён, в профиле показывается эта активность. Выключить её могут пользователи с VIP.'],
    ['Как получить VIP?', 'VIP стоит 99 ₽ в месяц. Способы оплаты скоро появятся в разделе «VIP». После оплаты VIP включится в течение 24 часов и будет действовать 30 дней. Роль на Discord-сервере выдаётся вместе с VIP.'],
    ['Что мод отправляет на сервер?', 'Только твой ID Discord и выбранную косметику, имя и «Обо мне», чтобы их видели другие пользователи мода. Пароль и токен мод не трогает.'],
    ['Мод пропал после обновления Discord', 'Это нормально: Discord пересоздаёт свои файлы при каждом обновлении. Запусти установщик ещё раз. Настройки сохранятся.'],
    ['Что-то сломалось во внешнем виде', 'Выключи тему или свой CSS в разделе «Темы». Если не помогло, отключи недавно включённые плагины.'],
  ];
  const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  document.getElementById('qa').innerHTML = qa.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('');

}

{
  const PAY_URL = '';
  const b = document.getElementById('vipBuy');
  const emailEl = document.getElementById('vipEmail');
  const live = /^https:\/\//.test(PAY_URL);
  const payUrl = () => {
    const u = new URL(PAY_URL);
    u.searchParams.set('email', emailEl.value.trim());
    const id = (document.getElementById('vipId').textContent || '').trim();
    if (id) u.searchParams.set('comment', id);
    return u.toString();
  };
  if (live) {
    b.addEventListener('click', (e) => {
      e.preventDefault();
      if (!emailEl.value.trim() || !emailEl.checkValidity()) { emailEl.reportValidity(); emailEl.focus(); return; }
      window.open(payUrl(), '_blank', 'noopener');
    });
  } else {
    b.textContent = 'Оплата скоро';
    b.setAttribute('aria-disabled', 'true');
    b.removeAttribute('target');
    b.addEventListener('click', (e) => e.preventDefault());
    document.getElementById('vipFine').textContent = 'Кнопка оплаты появится здесь в ближайшее время.';
  }
  window.__vipPayUrl = live ? PAY_URL : '';
  document.getElementById('vipCopy').onclick = async (e) => {
    try { await navigator.clipboard.writeText(document.getElementById('vipId').textContent); e.target.textContent = 'Скопировано'; } catch { e.target.textContent = 'Не вышло'; }
    setTimeout(() => { e.target.textContent = 'Копировать'; }, 1500);
  };
}

{
  const SB_URL = 'https://htqfxeaxrkkqlcfxfgoa.supabase.co';
  const SB_KEY = 'sb_publishable_WMVe99ulEe9f5tBDkALgbw_d9DWU-mr';
  const $ = (id) => document.getElementById(id);
  const sb = window.supabase ? window.supabase.createClient(SB_URL, SB_KEY) : null;
  fetch(SB_URL + '/auth/v1/settings', { headers: { apikey: SB_KEY } }).then((r) => r.ok ? r.json() : null).then((st) => {
    const ext = st && st.external; if (!ext) return;
    document.querySelectorAll('[data-provider]').forEach((b) => { if (ext[b.dataset.provider] === false) b.hidden = true; });
  }).catch(() => {});
  const back = location.origin + location.pathname + '?cabinet=1';
  const wantCab = () => location.hash === '#cabinet' || new URLSearchParams(location.search).has('cabinet');
  let mode = 'login', user = null, authReady = false;

  const say = (el, t, cls) => { el.textContent = t; el.className = 'msg' + (cls ? ' ' + cls : ''); };
  const ERR = [[/Invalid login credentials/i, 'Неверная почта или пароль.'], [/Email not confirmed/i, 'Почта не подтверждена: открой письмо и нажми ссылку.'], [/already registered/i, 'Такая почта уже зарегистрирована. Войди или восстанови пароль.'], [/provider is not enabled|Unsupported provider/i, 'Этот способ входа ещё настраивается. Попробуй другой.'], [/rate limit/i, 'Слишком много попыток. Подожди пару минут.'], [/Password should be/i, 'Пароль слишком простой: минимум 6 символов.']];
  const human = (e) => { const m = String((e && e.message) || e || ''); const f = ERR.find(([r]) => r.test(m)); return f ? f[1] : 'Ошибка: ' + m; };

  function setMode(m) {
    mode = m;
    $('tLogin').classList.toggle('on', m === 'login'); $('tSignup').classList.toggle('on', m === 'signup');
    $('authTitle').textContent = m === 'login' ? 'Вход' : 'Регистрация';
    $('authSub').textContent = m === 'login' ? 'Войди, чтобы открыть личный кабинет CrystalDiscord.' : 'Создай аккаунт CrystalDiscord. Лучше через Discord: тогда VIP сразу привяжется к твоему аккаунту.';
    $('aSubmit').textContent = m === 'login' ? 'Войти' : 'Создать аккаунт';
    $('pass2Wrap').hidden = m !== 'signup';
    $('aForgot').hidden = m !== 'login';
    $('aPass').autocomplete = m === 'login' ? 'current-password' : 'new-password';
    say($('aMsg'), '');
  }
  const open = (m) => { setMode(m); $('auth').classList.add('on'); setTimeout(() => $('aEmail').focus(), 50); };
  const close = () => $('auth').classList.remove('on');

  const discordOf = (u) => {
    const idn = (u && u.identities || []).find((i) => i.provider === 'discord');
    return idn ? String((idn.identity_data && (idn.identity_data.provider_id || idn.identity_data.sub)) || idn.id || '') : '';
  };
  const nameOf = (u) => { const m = (u && u.user_metadata) || {}; return m.custom_claims && m.custom_claims.global_name || m.full_name || m.name || m.user_name || (u.email || '').split('@')[0] || 'Пользователь'; };
  const avaOf = (u) => { const a = u && u.user_metadata && (u.user_metadata.avatar_url || u.user_metadata.picture); return /^https:\/\//.test(a || '') ? a : ''; };
  const avaEl = (u, size) => { const a = avaOf(u); if (a) { const i = document.createElement('img'); i.src = a; i.alt = ''; return i; } const i = document.createElement('i'); i.textContent = nameOf(u).slice(0, 1).toUpperCase(); return i; };

  function paint() {
    const acct = $('acct');
    acct.replaceChildren();
    if (user) {
      const me = document.createElement('a'); me.className = 'me'; me.href = '#cabinet';
      me.append(avaEl(user), document.createTextNode(nameOf(user)));
      acct.append(me);
    } else {
      const a = document.createElement('button'); a.className = 'btn alt'; a.type = 'button'; a.textContent = 'Войти'; a.onclick = () => open('login');
      const b = document.createElement('button'); b.className = 'btn main'; b.type = 'button'; b.textContent = 'Регистрация'; b.onclick = () => open('signup');
      acct.append(a, b);
    }
    const onCab = wantCab();
    if (user && new URLSearchParams(location.search).has('cabinet')) history.replaceState(null, '', location.pathname + '#cabinet');
    $('cabinet').classList.toggle('on', !!user && onCab);
    $('vipIdRow').hidden = true; $('vipId').textContent = '';
    if (!user) { if (onCab && sb && authReady) open('login'); return; }
    close();
    $('cabAva').replaceChildren(avaEl(user));
    $('cabName').textContent = nameOf(user);
    $('cabMail').textContent = user.email || '';
    const prov = [...new Set((user.identities || []).map((i) => ({ discord: 'Discord', google: 'Google', email: 'почта и пароль' }[i.provider] || i.provider)))];
    $('cabVia').textContent = prov.join(', ') || '-';
    const did = discordOf(user);
    $('cabDiscord').textContent = did || 'Не привязан';
    if (did) { $('vipId').textContent = did; $('vipIdRow').hidden = false; }
    $('cabLink').hidden = !!did;
    $('cabSince').textContent = user.created_at ? new Date(user.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) : '-';
    if (onCab) $('cabinet').scrollIntoView({ block: 'start' });
  }

  document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => open(b.dataset.open)));
  $('tLogin').onclick = () => setMode('login'); $('tSignup').onclick = () => setMode('signup');
  document.querySelector('[data-close]').onclick = close;
  $('auth').addEventListener('click', (e) => { if (e.target === $('auth')) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  window.addEventListener('hashchange', paint);

  document.querySelectorAll('[data-provider]').forEach((b) => b.addEventListener('click', async () => {
    if (!sb) return say($('aMsg'), 'Не загрузился модуль входа. Обнови страницу.', 'bad');
    say($('aMsg'), 'Открываю ' + (b.dataset.provider === 'discord' ? 'Discord' : 'Google') + '…');
    const { error } = await sb.auth.signInWithOAuth({ provider: b.dataset.provider, options: { redirectTo: back, scopes: b.dataset.provider === 'discord' ? 'identify email' : undefined } });
    if (error) say($('aMsg'), human(error), 'bad');
  }));

  $('authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!sb) return say($('aMsg'), 'Не загрузился модуль входа. Обнови страницу.', 'bad');
    const email = $('aEmail').value.trim(), pass = $('aPass').value;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return say($('aMsg'), 'Проверь почту.', 'bad');
    if (pass.length < 6) return say($('aMsg'), 'Нужен пароль минимум из 6 символов.', 'bad');
    if (mode === 'signup' && pass !== $('aPass2').value) return say($('aMsg'), 'Пароли не совпадают.', 'bad');
    $('aSubmit').disabled = true; say($('aMsg'), mode === 'login' ? 'Вхожу…' : 'Создаю аккаунт…');
    try {
      if (mode === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email, password: pass });
        if (error) throw error;
        close(); location.hash = '#cabinet';
      } else {
        const { data, error } = await sb.auth.signUp({ email, password: pass, options: { emailRedirectTo: back } });
        if (error) throw error;
        if (data.session) { close(); location.hash = '#cabinet'; }
        else say($('aMsg'), 'Готово! Мы отправили письмо на ' + email + '. Открой его и нажми ссылку, чтобы подтвердить почту.', 'ok');
      }
    } catch (err) { say($('aMsg'), human(err), 'bad'); }
    $('aSubmit').disabled = false;
  });
  $('aForgot').onclick = async () => {
    const email = $('aEmail').value.trim();
    if (!email) return say($('aMsg'), 'Впиши почту, и мы пришлём ссылку для нового пароля.', 'bad');
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: back });
    say($('aMsg'), error ? human(error) : 'Письмо со ссылкой отправлено на ' + email + '.', error ? 'bad' : 'ok');
  };
  $('cabOut').onclick = async () => { await sb.auth.signOut(); location.hash = '#top'; };
  $('cabLink').onclick = async () => {
    const { error } = await sb.auth.linkIdentity({ provider: 'discord', options: { redirectTo: back } });
    if (error) say($('cabMsg'), human(error), 'bad');
  };

  if (sb) {
    sb.auth.onAuthStateChange((_ev, session) => { user = session ? session.user : null; paint(); });
    sb.auth.getSession().then(({ data }) => { authReady = true; user = data.session ? data.session.user : null; paint(); });
  } else paint();
}

{
  const EN = {
      "Наш Discord-сервер": "Our Discord server",
      "Поддержка": "Support",
      "Выбери, где тебе удобнее задать вопрос.": "Pick where it’s easiest for you to ask.",
      "Сервер CrystalDiscord: канал #support, новости и бета-версии.": "The CrystalDiscord server: the #support channel, news and betas.",
      "CrystalDiscord в Telegram: вопросы и новости.": "CrystalDiscord on Telegram: questions and news.",
      "Сообщить об ошибке": "Report a bug",
      "Задача на GitHub с описанием проблемы.": "Open a GitHub issue describing the problem.",
      "Discord-сервер": "Discord server",
      "Шрифт и звуки": "Font & sounds",
      "Новый год": "New Year",
      "Разделы меню": "Menu sections",
      "Меню CrystalDiscord": "CrystalDiscord menu",
      "Предыдущий скриншот": "Previous screenshot",
      "Следующий скриншот": "Next screenshot",
      "Оптимизация": "Optimization",
      "Мои темы": "My themes",
      "Плагины": "Plugins",
      "Главная": "Home", "Браузер": "Browser", "Браузер Crystal": "Crystal browser", "Музыка": "Music", "Музыка Crystalfy": "Crystalfy music",
      "Темы": "Themes",
      "Косметика из магазина, значки, темы, плагины и оптимизация. Бесплатно.": "Shop cosmetics, badges, themes, plugins and optimization. Free.",
      "Скачать для Windows": "Download for Windows",
      "скачиваний": "downloads",
      "Темы и плагины": "Themes and plugins",
      "Смотреть темы": "Browse themes",
      "Загрузка, превью, сборка темы целиком": "Upload, preview, whole-theme build",
      "Звук набора": "Typing sound",
      "Свои звуки: тап, капля, крит…": "Your own sounds: tap, drop, crit…",
      "Последние обновления": "Recent updates",
      "Загружаю…": "Loading…",
      "Всегда свежий": "Always up to date",
      "Мод сам проверяет обновления при запуске Discord и раз в 6 часов, скачивает новую версию и включает её при следующем запуске. Ничего переустанавливать не нужно.": "The mod checks for updates when Discord starts and every 6 hours, downloads the new version and turns it on at the next launch. No reinstalling.",
      "Репозиторий": "Repository",
      "Косметика видна всем": "Everyone sees your cosmetics",
      "Что умеет мод": "What the mod does",
      "Сервер мода": "Mod server",
      "Ты": "You",
      "Друзья": "Friends",
      "Сообщество": "Community",
      "Про VIP": "About VIP",
      "Открытый код": "Open source",
      "Весь код мода лежит на GitHub под лицензией GPL-3.0. Можно посмотреть, что именно делает мод.": "All of the mod's code is on GitHub under GPL-3.0, so you can see exactly what it does.",
      "Без слежки": "No tracking",
      "Подробнее": "Learn more",
      "Исходный код": "Source code",
      "Список обновлений на GitHub": "Update list on GitHub",
      "Свои цвета для всего Discord, каталог свежих тем в один клик, «Мои темы» с превью и любые темы BetterDiscord.": "Your own colors for all of Discord, a catalog of fresh themes in one click, “My themes” with previews and any BetterDiscord theme.",
      "Курсор плавно доезжает до каждой буквы, шрифт и размер текста на выбор, свои звуки набора.": "The cursor glides to every letter, pick any font and text size, your own typing sounds.",
      "Меню CrystalDiscord: раздел «Косметика» с украшениями аватара из магазина Discord": "CrystalDiscord menu: the Cosmetics section with avatar decorations from the Discord shop",
      "Возможности": "Features",
      "VIP": "VIP",
      "Установка": "Install",
      "Вопросы": "FAQ",
      "Скачать": "Download",
      "Войти": "Log in",
      "Регистрация": "Sign up",
      "Вход": "Log in",
      "Войди, чтобы открыть личный кабинет CrystalDiscord.": "Log in to open your CrystalDiscord account.",
      "Через Discord": "With Discord",
      "Через Google": "With Google",
      "или по почте": "or with email",
      "Почта": "Email",
      "Пароль": "Password",
      "Пароль ещё раз": "Repeat password",
      "Забыли пароль?": "Forgot password?",
      "Личный кабинет": "My account",
      "Вход через": "Signed in with",
      "Не привязан": "Not linked",
      "Аккаунт создан": "Account created",
      "Выключение активности, эксклюзивный значок VIP, бета-версии раньше всех и роль на Discord-сервере. VIP привязывается к твоему Discord ID.": "Turn off the activity, an exclusive VIP badge, early beta access and a role on the Discord server. VIP is linked to your Discord ID.",
      "Подробнее и купить": "Learn more and buy",
      "Привязать Discord": "Link Discord",
      "Выйти": "Log out",
      "Что умеет": "What it does",
      "украшений аватара": "avatar decorations",
      "значков": "badges",
      "тем в один клик": "one-click themes",
      "Всё, что хочется поменять в Discord, в одном меню": "Everything you want to change in Discord, in one menu",
      "Меню открывается кристаллом в верхней панели Discord или в его настройках. Всё переключается сразу, без перезапуска.": "Open the menu with the crystal in Discord’s top bar or from its settings. Everything switches instantly, no restart needed.",
      "Косметика из магазина": "Shop cosmetics",
      "Больше 700 украшений аватара, около 300 табличек имени и больше 350 эффектов профиля из магазина Discord, разложенные по коллекциям. Каталог подгружается сам.": "Over 700 avatar decorations, about 300 nameplates and over 350 profile effects from the Discord shop, sorted into collections. The catalog loads by itself.",
      "Все значки": "All badges",
      "Профиль": "Profile",
      "Свой аватар и баннер, в том числе анимированные GIF, своё имя и «Обо мне». Видят все пользователи мода, предпросмотр как в Discord.": "Your own avatar and banner, animated GIFs included, your own name and “About me”. All mod users see them, with a preview just like in Discord.",
      "Свои цвета для всего Discord, девять готовых тем с GitHub в один клик с превью и шрифт CrystalDiscord.": "Your own colors for all of Discord, nine ready-made GitHub themes in one click with previews, and the CrystalDiscord font.",
      "Плавный набор": "Smooth typing",
      "Курсор плавно доезжает до каждой буквы, а мягкий звук набора настраивается по громкости и виду.": "The caret glides smoothly to every letter, and a soft typing sound can be tuned in volume and style.",
      "Русский и английский": "Russian and English",
      "Всё меню мода на русском или английском, переключатель в правом верхнем углу.": "The whole mod menu in Russian or English, with a switch in the top-right corner.",
      "Выключить «Играет в CrystalDiscord»": "Turn off “Playing CrystalDiscord”",
      "Пока мод включён, у всех в профиле видна активность «Играет в CrystalDiscord». С VIP её можно выключить одним переключателем в меню мода.": "While the mod is on, everyone’s profile shows the “Playing CrystalDiscord” activity. With VIP you can turn it off with one switch in the mod menu.",
      "Эксклюзивный значок VIP": "Exclusive VIP badge",
      "Круглый значок VIP рядом с твоим ником: в чате, в списке участников, в личных сообщениях и в профиле. Его видят все, у кого стоит CrystalDiscord.": "A round VIP badge next to your name: in chat, in the member list, in DMs and in your profile. Everyone with CrystalDiscord sees it.",
      "Свои значки": "Custom badges",
      "скоро": "soon",
      "Создавай собственные значки со своей картинкой и подписью и показывай их рядом с ником всем пользователям мода.": "Create your own badges with your own picture and caption and show them next to your name to every mod user.",
      "Ранний доступ к бета-версиям": "Early access to betas",
      "Пробуй новые функции CrystalDiscord раньше всех, пока они ещё в разработке, и влияй на то, какими они станут.": "Try new CrystalDiscord features before anyone else while they are still in development, and help shape them.",
      "Роль VIP на Discord-сервере": "VIP role on the Discord server",
      "Особая роль на сервере CrystalDiscord: тебя сразу видно в списке участников сервера.": "A special role on the CrystalDiscord server: you stand out in the server’s member list.",
      "Твой Discord ID:": "Your Discord ID:",
      "Копировать": "Copy",
      "Скопировано": "Copied",
      "Не вышло": "Failed",
      "Узнай свой Discord ID: войди на сайт через Discord или в Discord включи «Режим разработчика» и нажми правой кнопкой на себя → «Копировать ID».": "Find your Discord ID: log in to this site with Discord, or turn on “Developer Mode” in Discord, right-click yourself → “Copy User ID”.",
      "Оплата скоро": "Payment coming soon",
      "Кнопка оплаты появится здесь в ближайшее время.": "The payment button will appear here soon.",
      "Установка за минуту": "Install in a minute",
      "Нужен обычный Discord для Windows. Мод живёт в папке": "You need the regular Discord for Windows. The mod lives in the",
      ", настройки и плагины переживают обновления.": " folder, and your settings and plugins survive updates.",
      "Скачай установщик": "Download the installer",
      "Файл": "Get",
      "по кнопке «Скачать».": "with the “Download” button.",
      "Закрой Discord": "Close Discord",
      "Через значок в трее → «Выйти», чтобы установщик мог подключить мод.": "Use the tray icon → “Quit” so the installer can attach the mod.",
      "Запусти установщик": "Run the installer",
      "Если Windows покажет «Система Windows защитила ваш компьютер», нажми «Подробнее» → «Выполнить в любом случае». Установщик сам найдёт Discord и подключит мод.": "If Windows shows “Windows protected your PC”, click “More info” → “Run anyway”. The installer finds Discord and attaches the mod by itself.",
      "Открой Discord": "Open Discord",
      "После обновления Discord": "After a Discord update",
      "Если мод пропал, просто запусти установщик ещё раз.": "If the mod is gone, just run the installer again.",
      "Частые вопросы": "FAQ",
      "Это безопасно для аккаунта?": "Is it safe for my account?",
      "Мод меняет только то, что видно в твоём клиенте, и не трогает твой токен. Но любые модификации клиента нарушают условия использования Discord, поэтому ставь мод на свой риск.": "The mod only changes what you see in your own client and never touches your token. But any client modification breaks Discord’s Terms of Service, so install it at your own risk.",
      "Кто видит мою косметику?": "Who sees my cosmetics?",
      "Ты и все, у кого стоит CrystalDiscord, даже если вы не друзья. В обычном Discord у тебя остаётся настоящий профиль. На аккаунте ничего не покупается и не меняется.": "You and everyone with CrystalDiscord, even if you are not friends. In regular Discord your real profile stays as it is. Nothing is bought or changed on your account.",
      "Почему в профиле «Играет в CrystalDiscord»?": "Why does my profile say “Playing CrystalDiscord”?",
      "Пока мод включён, в профиле показывается эта активность. Выключить её могут пользователи с VIP.": "While the mod is on, your profile shows this activity. VIP users can turn it off.",
      "Как получить VIP?": "How do I get VIP?",
      "Что мод отправляет на сервер?": "What does the mod send to the server?",
      "Только твой ID Discord и выбранную косметику, имя и «Обо мне», чтобы их видели другие пользователи мода. Пароль и токен мод не трогает.": "Only your Discord ID and your chosen cosmetics, name and “About me”, so other mod users can see them. The mod never touches your password or token.",
      "Мод пропал после обновления Discord": "The mod disappeared after a Discord update",
      "Это нормально: Discord пересоздаёт свои файлы при каждом обновлении. Запусти установщик ещё раз. Настройки сохранятся.": "That’s normal: Discord recreates its files on every update. Run the installer again. Your settings are kept.",
      "Что-то сломалось во внешнем виде": "Something looks broken",
      "Выключи тему или свой CSS в разделе «Темы». Если не помогло, отключи недавно включённые плагины.": "Turn off the theme or your custom CSS in the “Themes” section. If that doesn’t help, disable recently enabled plugins.",
      "Скачать CrystalDiscord": "Download CrystalDiscord",
      "Бесплатно, для Windows 10 и 11. Один файл": "Free, for Windows 10 and 11. A single file,",
      ". Дальше мод обновляется сам.": ". After that the mod updates itself.",
      "Скачать .exe": "Download .exe",
      "Скачать CrystalCord": "Download CrystalCord",
      "Бета": "Beta",
      "Отдельная программа: мод уже внутри, обычный Discord не нужен.": "A standalone app: the mod is built in, no regular Discord needed.",
      "Лёгкая программа на Rust со встроенным модом. Установщик весит 3 МБ, обычный Discord ставить не нужно. Это первая тестовая версия: оверлея в играх пока нет, возможны ошибки. Полностью закрой обычный Discord перед запуском.": "A light Rust app with the mod built in. The installer is 3 MB and you don’t need the regular Discord. This is the first test version: no in-game overlay yet, and there may be bugs. Fully close the regular Discord before you start it.",
      "Как установить": "How to install",
      "Закрыть": "Close",
      "не меньше 6 символов": "at least 6 characters",
      "Раздел «Косметика» в меню CrystalDiscord: украшения аватара из магазина Discord": "The “Cosmetics” section of the CrystalDiscord menu: avatar decorations from the Discord shop",
      "Купить VIP": "Buy VIP",
      "Впиши почту, и мы пришлём ссылку для нового пароля.": "Enter your email and we’ll send you a link to set a new password.",
      "Вхожу…": "Logging in…",
      "Не загрузился модуль входа. Обнови страницу.": "The login module didn’t load. Refresh the page.",
      "Неверная почта или пароль.": "Wrong email or password.",
      "Пароли не совпадают.": "Passwords don’t match.",
      "Пароль слишком простой: минимум 6 символов.": "Password is too weak: at least 6 characters.",
      "Пользователь": "User",
      "Почта не подтверждена: открой письмо и нажми ссылку.": "Email not confirmed: open the email and click the link.",
      "Проверь почту.": "Check your email.",
      "Слишком много попыток. Подожди пару минут.": "Too many attempts. Wait a couple of minutes.",
      "Создать аккаунт": "Create account",
      "Создаю аккаунт…": "Creating account…",
      "Такая почта уже зарегистрирована. Войди или восстанови пароль.": "This email is already registered. Log in or reset your password.",
      "Этот способ входа ещё настраивается. Попробуй другой.": "This login method is still being set up. Try another one.",
      "Способы оплаты скоро появятся здесь.": "Payment methods will appear here soon.",
      "Мод для Discord: косметика из магазина, значки, темы и оптимизация": "A Discord mod: shop cosmetics, badges, themes and optimization",
      "Ставишь любое украшение аватара, табличку, эффект профиля и значки. Их видят все, у кого стоит CrystalDiscord. А оптимизация отключает слежку Discord и лишнюю нагрузку.": "Put on any avatar decoration, nameplate, profile effect and badges. Everyone with CrystalDiscord sees them. And the optimization turns off Discord’s tracking and extra load.",
      "Плагины оптимизации прямо в меню мода: отключают слежку Discord, метрики и отчёты Sentry, тяжёлую анимацию «печатает…», мусор в консоли и задержки в настройках.": "Optimization plugins right in the mod menu: they turn off Discord’s tracking, metrics and Sentry reports, the heavy “typing…” animation, console spam and settings delays.",
      "без аналитики, метрик и Sentry": "no analytics, metrics or Sentry",
      "без анимации «печатает…»": "no “typing…” animation",
      "без мусора в консоли": "no console spam",
      "настройки без задержек": "settings without delays",
      "Всё, чего не хватало в Discord, в одном моде.": "Everything Discord was missing, in one mod.",
      "Больше 100 тем и 200 плагинов из каталога BetterDiscord прямо на сайте. Скачай и загрузи в меню мода: «Мои темы» сами подтянут всё, что нужно теме.": "100+ themes and 200+ plugins from the BetterDiscord catalog right on the site. Download one and load it in the mod menu: “My themes” fetches everything the theme needs.",
      "Украшения аватара, таблички, эффекты профиля и значки синхронизируются через сервер мода. Их видит каждый, у кого стоит CrystalDiscord.": "Avatar decorations, nameplates, profile effects and badges sync through the mod server. Everyone with CrystalDiscord sees them.",
      "Новости, бета-версии и помощь на Discord-сервере CrystalDiscord. VIP получают там отдельную роль.": "News, betas and help on the CrystalDiscord Discord server. VIPs get their own role there.",
      "Оптимизация блокирует аналитику, метрики и отчёты Sentry, которые Discord отправляет о тебе. Счётчик заблокированного есть прямо в меню.": "Optimization blocks the analytics, metrics and Sentry reports Discord sends about you. A blocked-requests counter is right in the menu.",
      "Неофициальный мод для Discord. Не связан с Discord Inc. Название Discord является товарным знаком Discord Inc.": "Unofficial Discord mod. Not affiliated with Discord Inc. Discord is a trademark of Discord Inc.",
      "Больше 90 значков, старые и новые многоуровневые: «Разные игры», «Время игры», «Стриминг», «Возраст учётной записи», Nitro и бусты. Выбранный значок заменяет настоящий того же вида.": "Over 90 badges, both legacy and new tiered ones: “Different games”, “Play time”, “Streaming”, “Account age”, Nitro and boosts. A chosen badge replaces your real one of the same kind.",
      "Мод бесплатный и останется бесплатным. VIP поддерживает проект, а взамен ты получаешь привилегии.": "The mod is free and will stay free. VIP supports the project, and you get privileges in return.",
      "VIP включится в течение 24 часов и будет действовать 30 дней. Перезапусти Discord, и значок появится сам. Чтобы продлить, просто оплати ещё раз.": "VIP turns on within 24 hours and lasts 30 days. Restart Discord and the badge appears by itself. To renew, just pay again.",
      "Вверху появится кристалл, а в настройках раздел CrystalDiscord.": "A crystal appears at the top, and a CrystalDiscord section appears in settings.",
      "Нужен пароль минимум из 6 символов.": "Password must be at least 6 characters.",
      "Создай аккаунт CrystalDiscord. Лучше через Discord: тогда VIP сразу привяжется к твоему аккаунту.": "Create a CrystalDiscord account. Discord is best: VIP then links to your Discord account right away.",
      "Код плагинов взят из Vencord (GPL-3.0), © Vendicated and contributors.": "Plugin code is from Vencord (GPL-3.0), © Vendicated and contributors.",
      "И это ещё не всё": "And there’s more",
      "Почему CrystalDiscord": "Why CrystalDiscord",
      "Все обновления": "All updates",
      "VIP за 99 ₽ в месяц": "VIP for 99 ₽ a month",
      "за 30 дней VIP": "for 30 days of VIP",
      "Купить VIP за 99 ₽": "Buy VIP for 99 ₽",
      "Для Windows 10 и 11. Мод обновляется сам.": "For Windows 10 and 11. The mod updates itself.",
      "VIP стоит 99 ₽ в месяц. Способы оплаты скоро появятся в разделе «VIP». После оплаты VIP включится в течение 24 часов и будет действовать 30 дней. Роль на Discord-сервере выдаётся вместе с VIP.": "VIP costs 99 ₽ a month. Payment methods will appear in the “VIP” section soon. After payment, VIP turns on within 24 hours and lasts 30 days. The Discord server role comes with VIP.",
      "Личная поддержка": "Personal support",
      "По оплате и VIP пиши в личную поддержку. Остальное удобно спросить в сообществе.": "For payments and VIP, write to personal support. For everything else, ask the community.",
      "Напиши напрямую в Telegram: @crystaldiscrod": "Message directly on Telegram: @crystaldiscrod",
      "Соглашение": "Terms",
      "Конфиденциальность": "Privacy",
      "Поддержка:": "Support:",
      "Почта для чека (обязательно)": "Email for the receipt (required)",
      "На почту придёт чек об оплате. Автосписаний нет, доступ продлевается вручную.": "The payment receipt goes to this email. No auto-renewal: you extend access manually.",
      "Загляни внутрь": "Look inside",
      "Так выглядит меню мода. Листай разделы.": "This is the mod menu. Flip through its sections.",
      "Привилегии": "Privileges",
      "Язык сайта": "Site language",
      "Всё меню, все темы и плагины доступны без оплаты.": "The whole menu, all themes and plugins are available for free."
  };
  const RX = [
    [new RegExp("^Готово! Мы отправили письмо на (.+)\\. Открой его и нажми ссылку, чтобы подтвердить почту\\.$"), "Done! We sent an email to $1. Open it and click the link to confirm your email."],
    [new RegExp("^Письмо со ссылкой отправлено на (.+)\\.$"), "A link was sent to $1."],
    [new RegExp("^Открываю (.+)…$"), "Opening $1…"],
    [new RegExp("^Ошибка: (.*)$"), "Error: $1"],
    [new RegExp("^(\\d{1,2}) (января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря) (\\d{4})( г\\.)?$"), (m, d, mo, y) => ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"].indexOf(mo)] + " " + d + ", " + y],
  ];
  const PART = [["почта и пароль", "email and password"]];
  const ATTRS = ['placeholder', 'aria-label', 'title', 'alt'];
  const orig = new WeakMap();
  let lang = 'ru';
  try { lang = localStorage.getItem('cd-lang') || ((navigator.language || '').toLowerCase().startsWith('ru') || (navigator.language || '').toLowerCase().startsWith('uk') ? 'ru' : 'en'); } catch {}
  if (lang !== 'en') lang = 'ru';
  const toEn = (s) => {
    const t = s.trim();
    if (!t || !/[а-яё]/i.test(t)) return null;
    let e = EN[t];
    if (e == null) for (const [r, x] of RX) { if (r.test(t)) { e = typeof x === 'function' ? t.replace(r, x) : t.replace(r, x); break; } }
    if (e == null) { let c = t; for (const [a, b] of PART) c = c.split(a).join(b); if (c !== t) e = c; }
    return e == null ? null : s.replace(t, e);
  };
  function doText(n) {
    let rec = orig.get(n);
    if (!rec || n.nodeValue !== rec.out) { rec = { ru: n.nodeValue, out: n.nodeValue }; orig.set(n, rec); }
    const next = lang === 'en' ? (toEn(rec.ru) ?? rec.ru) : rec.ru;
    if (n.nodeValue !== next) n.nodeValue = next;
    rec.out = next;
  }
  function doAttrs(el) {
    let recs = orig.get(el); if (!recs) { recs = {}; orig.set(el, recs); }
    for (const a of ATTRS) {
      const v = el.getAttribute(a); if (v == null) continue;
      let rec = recs[a];
      if (!rec || v !== rec.out) rec = recs[a] = { ru: v, out: v };
      const next = lang === 'en' ? (toEn(rec.ru) ?? rec.ru) : rec.ru;
      if (v !== next) el.setAttribute(a, next);
      rec.out = next;
    }
  }
  function walk(root) {
    if (root.nodeType === 3) { if (!root.parentElement || !root.parentElement.closest('script,style')) doText(root); return; }
    if (root.nodeType !== 1 || root.closest('script,style')) return;
    doAttrs(root);
    root.querySelectorAll('[placeholder],[aria-label],[title],[alt]').forEach(doAttrs);
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement && n.parentElement.closest('script,style') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    let n; while ((n = w.nextNode())) doText(n);
  }
  const titleRu = document.title;
  let busy = false;
  function apply() {
    busy = true;
    try {
      document.documentElement.lang = lang;
      document.title = lang === 'en' ? 'CrystalDiscord, a Discord mod' : titleRu;
      walk(document.body);
      document.querySelectorAll('#langSw button').forEach((b) => { const on = b.dataset.l === lang; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    } finally { busy = false; }
  }
  new MutationObserver((muts) => {
    if (busy) return;
    busy = true;
    try {
      for (const m of muts) {
        if (m.type === 'childList') m.addedNodes.forEach(walk);
        else if (m.type === 'characterData') doText(m.target);
        else if (m.type === 'attributes') doAttrs(m.target);
      }
    } finally { busy = false; }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  document.querySelectorAll('#langSw button').forEach((b) => b.addEventListener('click', () => {
    if (lang === b.dataset.l) return;
    lang = b.dataset.l;
    try { localStorage.setItem('cd-lang', lang); } catch {}
    apply();
  }));
  window.__cdLang = () => lang;
  apply();
}

{
  const SB_URL = 'https://htqfxeaxrkkqlcfxfgoa.supabase.co', SB_KEY = 'sb_publishable_WMVe99ulEe9f5tBDkALgbw_d9DWU-mr';
  const fmt = (n) => Number(n).toLocaleString('ru-RU');
  const cnt = document.getElementById('dlCount');
  const show = (v) => { if (!cnt || !v) return; cnt.textContent = fmt(v); cnt.closest('.dlc').hidden = false; };
  fetch(SB_URL + '/rest/v1/site_counters?key=eq.downloads&select=value', { headers: { apikey: SB_KEY } })
    .then((r) => r.ok ? r.json() : []).then((a) => show(a[0] ? a[0].value : 0)).catch(() => {});
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('[data-dl]'); if (!a) return;
    fetch(SB_URL + '/rest/v1/rpc/hit_counter', { method: 'POST', keepalive: true, headers: { apikey: SB_KEY, 'content-type': 'application/json' }, body: '{"k":"downloads"}' })
      .then((r) => r.ok ? r.json() : null).then(show).catch(() => {});
  });
  fetch('https://raw.githubusercontent.com/crystaldiscordCEO/crystaldiscord/main/mod/manifest.json').then((r) => r.json())
    .then((m) => document.querySelectorAll('.ver').forEach((e) => { e.textContent = 'v' + m.version; })).catch(() => {});
  const list = document.getElementById('commitList');
  if (list) fetch('https://api.github.com/repos/crystaldiscordCEO/crystaldiscord/commits?per_page=6').then((r) => r.ok ? r.json() : Promise.reject())
    .then((cs) => {
      const ago = (d) => { const m = Math.round((Date.now() - new Date(d)) / 60000); return m < 60 ? m + ' мин назад' : m < 1440 ? Math.round(m / 60) + ' ч назад' : Math.round(m / 1440) + ' дн назад'; };
      list.replaceChildren(...cs.map((c) => { const li = document.createElement('li'); const b = document.createElement('b'); b.textContent = c.commit.message.split('\n')[0]; const sp = document.createElement('span'); sp.textContent = ago(c.commit.author.date); li.append(b, sp); return li; }));
    }).catch(() => { list.innerHTML = '<li><b>Список обновлений на GitHub</b></li>'; });
}

{
  const nav = document.querySelector('nav');
  let prevY = 0;
  const onScroll = () => { const y = window.scrollY; nav.classList.toggle('hide', y > 120 && y > prevY); nav.classList.toggle('solid', y > 40); prevY = y; };
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();
  const tabs = [...document.querySelectorAll('#gal .gtabs button')], img = document.getElementById('galImg');
  let cur = 0;
  const lang = () => (document.querySelector('#langSw button.on') || {}).dataset ? document.querySelector('#langSw button.on').dataset.l : 'ru';
  const stage = img.parentElement;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let token = 0;
  const swap = (src, dir) => {
    const my = ++token;
    const pre = new Image();
    pre.onload = pre.onerror = () => {
      if (my !== token) return;
      if (calm || !img.animate || !dir) { img.src = src; return; }
      stage.querySelectorAll('.ghost').forEach((g) => g.remove());
      const ghost = img.cloneNode(); ghost.removeAttribute('id'); ghost.classList.add('ghost'); ghost.alt = '';
      stage.appendChild(ghost);
      img.src = src;
      const ease = 'cubic-bezier(.22,.8,.24,1)';
      ghost.animate([
        { transform: 'none', opacity: 1 },
        { transform: `translateX(${-dir * 9}%) scale(.96)`, opacity: 0 },
      ], { duration: 420, easing: ease, fill: 'forwards' }).onfinish = () => ghost.remove();
      img.animate([
        { transform: `translateX(${dir * 12}%) scaleX(1.06)`, opacity: 0 },
        { transform: `translateX(${-dir * 0.8}%) scaleX(.995)`, opacity: 1, offset: .72 },
        { transform: 'none', opacity: 1 },
      ], { duration: 560, easing: ease });
    };
    pre.src = src;
  };
  const show = (i, dir) => {
    const next = (i + tabs.length) % tabs.length;
    if (dir === undefined) dir = next === cur ? 0 : (next > cur ? 1 : -1);
    cur = next;
    tabs.forEach((b, k) => b.classList.toggle('on', k === cur));
    const src = 'shot-' + (lang() === 'en' ? 'en' : 'ru') + '-' + tabs[cur].dataset.s + '.jpg';
    if (img.getAttribute('src') === src) return;
    swap(src, dir);
  };
  tabs.forEach((b, k) => b.addEventListener('click', () => show(k)));
  document.querySelector('#gal .prev').onclick = () => show(cur - 1, -1);
  document.querySelector('#gal .next').onclick = () => show(cur + 1, 1);
  let tx = null, ty = 0;
  stage.addEventListener('touchstart', (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (tx === null) return;
    const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; tx = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) show(cur + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
  }, { passive: true });
  document.getElementById('gal').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { show(cur + 1, 1); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { show(cur - 1, -1); e.preventDefault(); }
  });
  document.querySelectorAll('#langSw button').forEach((b) => b.addEventListener('click', () => setTimeout(() => show(cur, 0), 0)));
  setTimeout(() => show(cur, 0), 0);
}
