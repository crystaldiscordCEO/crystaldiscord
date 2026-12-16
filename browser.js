{
  const ATTRS = ['aria-label', 'title', 'alt'];
  const EN_ATTRS = {
    'Наш Discord-сервер': 'Our Discord server',
    'Поддержка': 'Support',
    'Язык сайта': 'Site language',
    'Экраны браузера': 'Browser screens',
    'Предыдущий скриншот': 'Previous screenshot',
    'Следующий скриншот': 'Next screenshot',
    'Закрыть': 'Close',
    'Новая вкладка Crystal': 'Crystal new tab',
  };
  const TITLE = { ru: 'Crystal, браузер для Windows', en: 'Crystal, a browser for Windows' };
  const texts = [...document.querySelectorAll('[data-en]')].map((el) => ({ el, ru: el.innerHTML, en: el.dataset.en }));
  const attrs = [];
  document.querySelectorAll(ATTRS.map((a) => '[' + a + ']').join(',')).forEach((el) => {
    ATTRS.forEach((a) => {
      const v = el.getAttribute(a);
      if (v && EN_ATTRS[v]) attrs.push({ el, a, ru: v, en: EN_ATTRS[v] });
    });
  });
  let lang = 'ru';
  try { lang = localStorage.getItem('cd-lang') || (/^(ru|uk|be)/i.test(navigator.language || '') ? 'ru' : 'en'); } catch {}
  if (lang !== 'en') lang = 'ru';
  const apply = () => {
    document.documentElement.lang = lang;
    document.title = TITLE[lang];
    texts.forEach((t) => { t.el.innerHTML = lang === 'en' ? t.en : t.ru; });
    attrs.forEach((t) => t.el.setAttribute(t.a, lang === 'en' ? t.en : t.ru));
    document.querySelectorAll('#langSw button').forEach((b) => {
      const on = b.dataset.l === lang;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    });
  };
  document.querySelectorAll('#langSw button').forEach((b) => b.addEventListener('click', () => {
    if (lang === b.dataset.l) return;
    lang = b.dataset.l;
    try { localStorage.setItem('cd-lang', lang); } catch {}
    apply();
  }));
  apply();
}

{
  const nav = document.querySelector('nav');
  let prevY = 0;
  const onScroll = () => {
    const y = window.scrollY;
    nav.classList.toggle('hide', y > 120 && y > prevY);
    nav.classList.toggle('solid', y > 40);
    prevY = y;
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

{
  const gal = document.getElementById('gal');
  const tabs = [...gal.querySelectorAll('.gtabs button')];
  const img = document.getElementById('galImg');
  const stage = img.parentElement;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ease = 'cubic-bezier(.22,.8,.24,1)';
  let cur = 0;
  let token = 0;
  const swap = (src, dir) => {
    const my = ++token;
    const pre = new Image();
    pre.onload = pre.onerror = () => {
      if (my !== token) return;
      if (calm || !img.animate || !dir) { img.src = src; return; }
      stage.querySelectorAll('.ghost').forEach((g) => g.remove());
      const ghost = img.cloneNode();
      ghost.removeAttribute('id');
      ghost.classList.add('ghost');
      ghost.alt = '';
      stage.appendChild(ghost);
      img.src = src;
      ghost.animate([
        { transform: 'none', opacity: 1 },
        { transform: `translateX(${-dir * 9}%) scale(.96)`, opacity: 0 },
      ], { duration: 420, easing: ease, fill: 'forwards' }).onfinish = () => ghost.remove();
      img.animate([
        { transform: `translateX(${dir * 12}%) scaleX(1.06)`, opacity: 0 },
        { transform: `translateX(${-dir * 0.8}%) scaleX(.995)`, opacity: 1, offset: 0.72 },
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
    const src = 'br-' + tabs[cur].dataset.s + '.jpg';
    if (img.getAttribute('src') !== src) swap(src, dir);
  };
  tabs.forEach((b, k) => b.addEventListener('click', () => show(k)));
  gal.querySelector('.prev').onclick = () => show(cur - 1, -1);
  gal.querySelector('.next').onclick = () => show(cur + 1, 1);
  let tx = null;
  let ty = 0;
  stage.addEventListener('touchstart', (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (tx === null) return;
    const dx = e.changedTouches[0].clientX - tx;
    const dy = e.changedTouches[0].clientY - ty;
    tx = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) show(cur + (dx < 0 ? 1 : -1), dx < 0 ? 1 : -1);
  }, { passive: true });
  gal.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') { show(cur + 1, 1); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { show(cur - 1, -1); e.preventDefault(); }
  });
  [1, 2, 3, 4].forEach((k) => { const p = new Image(); p.src = 'br-' + tabs[k].dataset.s + '.jpg'; });
}
