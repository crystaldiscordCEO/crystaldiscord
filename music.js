{
  const root = document.documentElement;
  const $ = (id) => document.getElementById(id);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const { themes } = window.CRYSTALFY;
  const FRESH = new Set(['shuffle-plus', 'trash', 'skip-words', 'bookmarks', 'queue-time', 'history', 'vinyl', 'dancer', 'copy-song', 'resume', 'zen', 'volume-percent']);
  const plugins = [...window.CRYSTALFY.plugins].sort((a, b) => FRESH.has(b.id) - FRESH.has(a.id));
  const STEP = 5;
  const HOUSE = { id: '', name: 'Crystal Night', note: 'Цвета этого сайта', en: 'The colors of this site' };
  const T = {
    ru: { title: 'Crystalfy, музыка на компьютере и телефоне', themes: 'Темы', plugins: 'Плагины', find: 'Найти тему или плагин', none: 'Ничего не нашлось. Попробуй другое слово.', more: 'Показать все', now: 'Сейчас на странице', fresh: 'новый', by: 'идея: ', play: 'Листать темы', stop: 'Остановить', own: 'Crystalfy' },
    en: { title: 'Crystalfy, music on your computer and phone', themes: 'Themes', plugins: 'Plugins', find: 'Find a theme or plugin', none: 'Nothing found. Try another word.', more: 'Show all', now: 'On this page now', fresh: 'new', by: 'idea: ', play: 'Play through themes', stop: 'Stop', own: 'Crystalfy' },
  };
  const ATTRS = {
    'Наш Discord-сервер': 'Our Discord server',
    'Поддержка': 'Support',
    'Язык сайта': 'Site language',
    'Экраны плеера': 'Player screens',
    'Живые темы': 'Live themes',
    'Устройство': 'Device',
    'Карточка профиля': 'Profile card',
    'Оформление карточки': 'Card look',
    'Случайный образ': 'Random look',
    'Предыдущий скриншот': 'Previous screenshot',
    'Следующий скриншот': 'Next screenshot',
    'Предыдущая тема': 'Previous theme',
    'Следующая тема': 'Next theme',
    'Закрыть': 'Close',
    'Окно Crystalfy': 'The Crystalfy window',
  };

  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const save = (key, value) => { try { localStorage.setItem(key, value); } catch {} };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  let lang = read('cd-lang') || (/^(ru|uk|be)/i.test(navigator.language || '') ? 'ru' : 'en');
  if (lang !== 'en') lang = 'ru';
  const t = (key) => T[lang][key];

  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const mix = (a, b, k) => hex(rgb(a).map((v, i) => v * (1 - k) + rgb(b)[i] * k));
  const light = (c) => {
    const [r, g, b] = rgb(c).map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [x, y] = [light(a), light(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  };
  const readable = (color, back, need) => {
    const goal = light(back) > 0.35 ? '#000000' : '#ffffff';
    let out = color;
    for (let k = 0; k <= 1 && contrast(out, back) < need; k += 0.08) out = mix(color, goal, k);
    return out;
  };
  const tone = (color) => {
    const [r, g, b] = rgb(color).map((v) => v / 255);
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    if (d < 0.04) return { hue: 0, sat: 0 };
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { hue: h * 60, sat: d / max };
  };

  const VARS = ['--night', '--velvet', '--plum', '--amethyst', '--orchid', '--ivory', '--mute', '--gold', '--gold2', '--line', '--edge', '--accent', '--on', '--glow', '--shade', '--hue', '--sat', '--lum'];
  let worn = HOUSE;
  let paint = '#ecd3a4';
  const wear = (theme) => {
    worn = theme;
    if (!theme.id) {
      VARS.forEach((v) => root.style.removeProperty(v));
      root.style.colorScheme = '';
    } else {
      const pale = light(theme.bg) > 0.35;
      const ink = readable(theme.text, theme.bg, 9);
      const { hue, sat } = tone(theme.accent);
      const accent = readable(theme.accent, theme.bg, 4.6);
      const values = {
        '--night': theme.bg,
        '--velvet': theme.panel,
        '--plum': mix(theme.panel, theme.accent, 0.16),
        '--amethyst': theme.accent,
        '--orchid': accent,
        '--ivory': ink,
        '--mute': readable(mix(ink, theme.bg, 0.36), theme.bg, 4.8),
        '--gold': accent,
        '--gold2': mix(accent, theme.bg, 0.4),
        '--line': ink + '24',
        '--edge': ink + '52',
        '--accent': theme.accent,
        '--on': contrast('#000000', theme.accent) > contrast('#ffffff', theme.accent) ? '#000000' : '#ffffff',
        '--glow': mix(theme.glow1, theme.bg, pale ? 0.3 : 0.1),
        '--shade': mix(theme.bg, theme.glow1, 0.16),
        '--hue': Math.round(hue - 272) + 'deg',
        '--sat': Math.min(1, sat * 1.3).toFixed(2),
        '--lum': pale ? '1.25' : '1.05',
      };
      Object.entries(values).forEach(([k, v]) => root.style.setProperty(k, v));
      root.style.colorScheme = pale ? 'light' : 'dark';
    }
    paint = theme.id ? readable(theme.accent, theme.bg, 3) : '#ecd3a4';
    save('cf-theme', theme.id);
    rest();
    $('deckName').textContent = theme.name;
    $('deckNote').textContent = lang === 'en' ? theme.en : theme.note;
    document.querySelectorAll('.skin').forEach((el) => el.setAttribute('aria-pressed', el.dataset.id === theme.id));
  };

  const shape = (id) => {
    let h = 7;
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    return Array.from({ length: 26 }, (_, i) => {
      h = (h * 1103515245 + 12345) >>> 0;
      return Math.round(24 + (h >>> 16) % 60 * Math.sin((i + 1) / 27 * Math.PI) + 10);
    });
  };
  const skin = (s) => `<button type="button" class="skin" data-id="${s.id}" aria-pressed="${s.id === worn.id}" style="--sb:${s.panel};--st:${readable(s.text, s.panel, 6)};--sa:${s.accent};--sg:${s.glow1}">
    <span class="top"><span class="art"></span><span><b>${esc(s.name)}</b><small>${esc(lang === 'en' ? s.en : s.note)}</small></span></span>
    <span class="bars">${shape(s.id).map((h, i) => `<i${i < 11 ? ' class="f"' : ''} style="--h:${Math.min(100, h)}%"></i>`).join('')}</span>
    <span class="src">${esc(s.src ? s.src.replace('Catppuccin', 'Catppuccin, Spicetify') : t('own'))}</span>
  </button>`;
  const plug = (p) => `<article class="plug"><span class="ic" aria-hidden="true">${p.icon}</span><h3>${esc(lang === 'en' ? p.enName : p.name)}${FRESH.has(p.id) ? `<span class="new">${t('fresh')}</span>` : ''}</h3><p>${esc(lang === 'en' ? p.enText : p.text)}.</p><span class="from">${t('by')}${esc(lang === 'en' ? p.enFrom : p.from)}</span></article>`;

  const LIMIT = { themes: 24, plugins: 12 };
  const view = { tab: 'themes', all: false, q: '' };
  const found = (list, keys) => {
    const words = view.q.toLowerCase().replace(/ё/g, 'е').split(/\s+/).filter(Boolean);
    return list.filter((x) => {
      const text = keys.map((k) => x[k] || '').join(' ').toLowerCase().replace(/ё/g, 'е');
      return words.every((w) => text.includes(w));
    });
  };
  const draw = () => {
    const hits = {
      themes: found(themes, ['name', 'note', 'en', 'src']),
      plugins: found(plugins, ['name', 'text', 'from', 'enName', 'enText', 'tag']),
    };
    const list = hits[view.tab];
    const shown = view.all || view.q ? list : list.slice(0, LIMIT[view.tab]);
    document.querySelectorAll('.ctabs button').forEach((b) => {
      const on = b.dataset.t === view.tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
      b.innerHTML = `${t(b.dataset.t)}<small>${hits[b.dataset.t].length}</small>`;
    });
    $('cfind').placeholder = t('find');
    $('cfind').setAttribute('aria-label', t('find'));
    const box = $('clist');
    box.className = view.tab === 'themes' ? 'tgrid' : 'plist';
    box.innerHTML = shown.map(view.tab === 'themes' ? skin : plug).join('');
    $('cnone').hidden = !!list.length;
    $('cnone').textContent = t('none');
    $('cmore').hidden = shown.length === list.length;
    $('cmore').firstElementChild.textContent = t('more');
  };
  document.querySelectorAll('.ctabs button').forEach((b) => b.addEventListener('click', () => { view.tab = b.dataset.t; view.all = false; draw(); }));
  $('cfind').addEventListener('input', (e) => { view.q = e.target.value.trim(); draw(); });
  $('cmore').firstElementChild.addEventListener('click', () => { view.all = true; draw(); });
  $('clist').addEventListener('click', (e) => {
    const el = e.target.closest('.skin');
    if (el) { wear(themes.find((x) => x.id === el.dataset.id)); restart(); }
  });

  const texts = [...document.querySelectorAll('[data-en]')].map((el) => ({ el, ru: el.innerHTML, en: el.dataset.en }));
  const attrs = [];
  document.querySelectorAll('[aria-label],[title],[alt]').forEach((el) => ['aria-label', 'title', 'alt'].forEach((a) => {
    const v = el.getAttribute(a);
    if (ATTRS[v]) attrs.push({ el, a, ru: v, en: ATTRS[v] });
  }));
  const speak = () => {
    root.lang = lang;
    document.title = t('title');
    texts.forEach((x) => { x.el.innerHTML = x[lang]; });
    attrs.forEach((x) => x.el.setAttribute(x.a, x[lang]));
    document.querySelectorAll('#langSw button').forEach((b) => {
      b.classList.toggle('on', b.dataset.l === lang);
      b.setAttribute('aria-pressed', b.dataset.l === lang);
    });
    draw();
    wear(worn);
    label();
  };
  document.querySelectorAll('#langSw button').forEach((b) => b.addEventListener('click', () => { lang = b.dataset.l; save('cd-lang', lang); speak(); }));

  const reel = [HOUSE, ...themes];
  const deck = $('deck');
  let playing = false;
  let since = 0;
  const label = () => { $('deckGo').setAttribute('aria-label', t(playing ? 'stop' : 'play')); $('deckGo').title = t(playing ? 'stop' : 'play'); };
  const restart = () => { since = performance.now(); };
  const turn = (dir) => { wear(reel[(reel.findIndex((x) => x.id === worn.id) + dir + reel.length) % reel.length]); restart(); };
  $('deckPrev').onclick = () => turn(-1);
  $('deckNext').onclick = () => turn(1);
  $('deckGo').onclick = () => { playing = !playing; deck.classList.toggle('play', playing); restart(); label(); rest(); wake(); };

  const fit = (canvas) => {
    const scale = Math.min(devicePixelRatio || 1, 1.5);
    const w = Math.round(canvas.clientWidth * scale);
    const h = Math.round(canvas.clientHeight * scale);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return [canvas.getContext('2d'), w, h];
  };
  const beat = (time) => Math.exp(-((time * 1.75) % 1) * 3.2);
  const level = (i, time) => {
    const swell = 0.5 + 0.5 * Math.sin(i * 0.31 + time * 1.3) * Math.sin(i * 0.12 - time * 0.7);
    const grain = 0.5 + 0.5 * Math.sin(i * 2.17 + time * 3.1);
    return 0.16 + swell * (0.34 + 0.5 * grain) * (0.62 + 0.38 * beat(time));
  };

  const ring = $('ring');
  const SPOKES = 180;
  const drawRing = (time) => {
    const [g, w, h] = fit(ring);
    const r = w * 0.335;
    const reach = w * 0.13;
    g.clearRect(0, 0, w, h);
    g.strokeStyle = paint;
    g.lineCap = 'round';
    g.lineWidth = Math.max(1.5, w * 0.0034);
    [[0, 0.34], [1, 0.62], [2, 0.95]].forEach(([band, alpha]) => {
      g.globalAlpha = alpha;
      g.beginPath();
      for (let i = 0; i < SPOKES; i++) {
        const side = i < SPOKES / 2 ? i : SPOKES - i;
        const v = level(side, time);
        if ((v > 0.62 ? 2 : v > 0.36 ? 1 : 0) !== band) continue;
        const a = (i / SPOKES) * Math.PI * 2 - Math.PI / 2;
        const x = Math.cos(a);
        const y = Math.sin(a);
        g.moveTo(w / 2 + x * r, h / 2 + y * r);
        g.lineTo(w / 2 + x * (r + reach * v), h / 2 + y * (r + reach * v));
      }
      g.stroke();
    });
    g.globalAlpha = 0.28;
    g.lineWidth = 1;
    g.beginPath();
    [0.972, 0.944, 0.916].forEach((k) => { g.moveTo(w / 2 + r * k, h / 2); g.arc(w / 2, h / 2, r * k, 0, Math.PI * 2); });
    g.stroke();
  };

  const wave = $('deckWave');
  const drawWave = (time, share) => {
    if (!wave.clientWidth) return;
    const [g, w, h] = fit(wave);
    const n = 54;
    const gap = w / n;
    const bars = shape(worn.id || 'house');
    g.clearRect(0, 0, w, h);
    g.fillStyle = paint;
    for (let i = 0; i < n; i++) {
      const v = bars[i % bars.length] / 100 * (playing ? 0.72 + 0.4 * level(i, time) : 0.8);
      const bh = Math.max(2, Math.min(h, h * v));
      g.globalAlpha = i / n < share ? 1 : 0.28;
      g.fillRect(i * gap, (h - bh) / 2, gap * 0.56, bh);
    }
  };

  const rest = () => { if (!playing) drawWave(0, (reel.findIndex((x) => x.id === worn.id) + 1) / reel.length); };
  addEventListener('resize', rest);

  const lines = [...document.querySelectorAll('.sing span')];
  const drawLines = (time) => {
    const at = time % (lines.length * 2.6 + 1.2);
    lines.forEach((el, i) => el.style.setProperty('--p', Math.max(-9, Math.min(100, ((at - i * 2.6) / 2.4) * 100)).toFixed(1) + '%'));
  };

  const seen = new Set();
  let raf = 0;
  const frame = (ms) => {
    raf = 0;
    const time = ms / 1000;
    if (seen.has(ring)) drawRing(time);
    if (seen.has(lines[0].parentElement)) drawLines(time);
    const passed = playing ? (ms - since) / 1000 / STEP : 0;
    if (passed >= 1) turn(1);
    if (playing) drawWave(time, Math.min(1, passed));
    wake();
  };
  const wake = () => {
    if (raf || document.hidden || (calm && !playing)) return;
    if (seen.size || playing) raf = requestAnimationFrame(frame);
  };
  const watch = new IntersectionObserver((items) => { items.forEach((x) => (x.isIntersecting ? seen.add(x.target) : seen.delete(x.target))); wake(); });
  [ring, lines[0].parentElement].forEach((el) => watch.observe(el));
  document.addEventListener('visibilitychange', () => { restart(); wake(); });

  worn = themes.find((x) => x.id === read('cf-theme')) || HOUSE;
  speak();
  if (calm) {
    const still = () => { drawRing(1.1); lines.forEach((el, i) => el.style.setProperty('--p', i ? '-9%' : '100%')); };
    still();
    addEventListener('resize', still);
  }

  const nav = document.querySelector('nav');
  let prevY = 0;
  const onScroll = () => {
    const y = scrollY;
    nav.classList.toggle('hide', y > 120 && y > prevY);
    nav.classList.toggle('solid', y > 40);
    prevY = y;
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const gal = $('gal');
  const tabs = [...gal.querySelectorAll('.gtabs button')];
  const img = $('galImg');
  const stage = img.parentElement;
  let cur = 0;
  let token = 0;
  const show = (i, dir) => {
    const next = (i + tabs.length) % tabs.length;
    if (next === cur) return;
    const way = dir || (next > cur ? 1 : -1);
    cur = next;
    tabs.forEach((b, k) => b.classList.toggle('on', k === cur));
    const mine = ++token;
    const src = `cf-${tabs[cur].dataset.s}.webp`;
    const pre = new Image();
    pre.onload = pre.onerror = () => {
      if (mine !== token) return;
      if (calm) { img.src = src; return; }
      stage.querySelectorAll('.ghost').forEach((x) => x.remove());
      const ghost = img.cloneNode();
      ghost.removeAttribute('id');
      ghost.classList.add('ghost');
      ghost.alt = '';
      stage.appendChild(ghost);
      img.src = src;
      const easing = 'cubic-bezier(.22,.8,.24,1)';
      ghost.animate([{ transform: 'none', opacity: 1 }, { transform: `translateX(${-way * 9}%) scale(.96)`, opacity: 0 }], { duration: 420, easing, fill: 'forwards' }).onfinish = () => ghost.remove();
      img.animate([{ transform: `translateX(${way * 12}%)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 520, easing });
    };
    pre.src = src;
  };
  tabs.forEach((b, k) => b.addEventListener('click', () => show(k)));
  gal.querySelector('.prev').onclick = () => show(cur - 1, -1);
  gal.querySelector('.next').onclick = () => show(cur + 1, 1);
  let start = null;
  stage.addEventListener('touchstart', (e) => { start = [e.touches[0].clientX, e.touches[0].clientY]; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start[0];
    const dy = e.changedTouches[0].clientY - start[1];
    start = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) show(cur + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
  }, { passive: true });
}
