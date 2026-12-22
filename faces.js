{
  const SETS = {
    ring: { crystals: ['Кристаллы', 'Crystals'], phones: ['Наушники', 'Headphones'], fire: ['Пламя', 'Flame'], bolt: ['Молния', 'Lightning'], stardust: ['Звёздная пыль', 'Stardust'], sakura: ['Сакура', 'Sakura'], vinyl: ['Пластинка', 'Vinyl'], eq: ['Эквалайзер', 'Equalizer'], saturn: ['Сатурн', 'Saturn'], neon: ['Неон', 'Neon'], comet: ['Кометы', 'Comets'], garland: ['Гирлянда', 'Garland'], crown: ['Корона', 'Crown'], hearts: ['Сердца', 'Hearts'] },
    effect: { snow: ['Снегопад', 'Snowfall'], petals: ['Лепестки', 'Petals'], embers: ['Искры', 'Embers'], rain: ['Дождь', 'Rain'], notes: ['Ноты', 'Notes'], bubbles: ['Пузыри', 'Bubbles'], meteors: ['Звездопад', 'Shooting stars'], fireworks: ['Салют', 'Fireworks'], fireflies: ['Светлячки', 'Fireflies'], hearts: ['Сердечки', 'Hearts'] },
    nick: { chrome: ['Хром', 'Chrome'], gold: ['Золото', 'Gold'], aurora: ['Сияние', 'Aurora'], sunset: ['Закат', 'Sunset'], ocean: ['Океан', 'Ocean'], candy: ['Сирень', 'Lilac'], fire: ['Огонь', 'Fire'], mint: ['Мята', 'Mint'], ice: ['Лёд', 'Ice'], lava: ['Лава', 'Lava'], rainbow: ['Радуга', 'Rainbow'], holo: ['Голограмма', 'Hologram'], neon: ['Неон', 'Neon'], glitch: ['Глитч', 'Glitch'], wave: ['Волна', 'Wave'], spark: ['Искры', 'Sparks'] },
    scene: { chrome: ['Жидкий хром', 'Liquid chrome'], aurora: ['Северное сияние', 'Northern lights'], space: ['Туманность', 'Nebula'], rain: ['Дождь на стекле', 'Rain on glass'], silk: ['Чёрный шёлк', 'Black silk'], lava: ['Лава', 'Lava'], neon: ['Неоновый горизонт', 'Neon horizon'], ink: ['Тушь', 'Ink'] },
    badge: {
      tracks: { metal: 'gold', name: ['Аудиофил', 'Audiophile'], how: ['Включить 5000 песен', 'Play 5000 songs'], icon: 'M9 17.500a2.800 2.800 0 1 1-2-2.700V5l11-2v11.500a2.800 2.800 0 1 1-2-2.700V7.400L9 8.700z' },
      hours: { metal: 'silver', name: ['Неделя в музыке', 'A week of music'], how: ['168 часов музыки', '168 hours of music'], icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm1 4v4.600l3.200 3.200-1.400 1.400L11 12.400V7z' },
      streak: { metal: 'gold', name: ['Месяц подряд', 'A month in a row'], how: ['Слушать 30 дней подряд', 'Listen 30 days in a row'], icon: 'M12.500 2.500c.6 3.600 5.500 5.600 5.500 11a6 6 0 0 1-12 0c0-2.600 1.300-4.200 2.600-5.600.3 1.500.9 2.300 1.900 2.700-.5-3 .3-6 2-8.100z' },
      likes: { metal: 'gold', name: ['Хранитель', 'Keeper'], how: ['500 любимых песен', '500 liked songs'], icon: 'M12 20.500C5.500 15.800 3 12.600 3 9a4.700 4.700 0 0 1 9-2 4.700 4.700 0 0 1 9 2c0 3.600-2.500 6.800-9 11.500z' },
      artists: { metal: 'gold', name: ['Картограф', 'Cartographer'], how: ['500 разных артистов', '500 different artists'], icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm4.500 4.500-2.800 6.200-6.200 2.800 2.800-6.200z' },
      repeat: { metal: 'rose', name: ['На репите', 'On repeat'], how: ['Включить одну песню 25 раз', 'Play one song 25 times'], icon: 'M17 3l4 4-4 4V8.500H8.500a2 2 0 0 0-2 2V12H4v-2a4 4 0 0 1 4-4h9zM7 21l-4-4 4-4v2.500h8.500a2 2 0 0 0 2-2V12H20v2a4 4 0 0 1-4 4H7z' },
      fan: { metal: 'gold', name: ['Фанат', 'Fan'], how: ['10 часов одного артиста', '10 hours of one artist'], icon: 'm12 3 2.700 5.700 6.300.8-4.600 4.300 1.200 6.200-5.600-3.100L6.400 20l1.200-6.200L3 9.500l6.300-.8z' },
      owl: { metal: 'night', name: ['Сова', 'Night owl'], how: ['5 часов музыки после полуночи', '5 hours of music after midnight'], icon: 'M19.500 14.500A8 8 0 0 1 9.500 4.500a8 8 0 1 0 10 10z' },
      lark: { metal: 'dawn', name: ['Жаворонок', 'Early bird'], how: ['5 часов музыки с 5 до 9 утра', '5 hours of music from 5 to 9 am'], icon: 'M12 7.500a4.500 4.500 0 1 0 0 9 4.500 4.500 0 0 0 0-9zM11 2h2v3.500h-2zm0 16.500h2V22h-2zM2 11h3.500v2H2zm16.500 0H22v2h-3.500zM5.600 4.200 8 6.600 6.600 8 4.200 5.600zM17.400 16l2.400 2.400-1.400 1.400-2.400-2.400zM4.200 18.400 6.600 16 8 17.400l-2.400 2.400zM16 6.600l2.400-2.400 1.400 1.400L17.400 8z' },
      curator: { metal: 'sky', name: ['Куратор', 'Curator'], how: ['Собрать 5 плейлистов', 'Make 5 playlists'], icon: 'M4 6h11v2H4zm0 4.500h9v2H4zM4 15h6v2H4zm13-4.500v5.200a2.300 2.300 0 1 0 1.800 2.200v-5.400H21v-2z' },
      designer: { metal: 'mint', name: ['Дизайнер', 'Designer'], how: ['Сделать свою тему', 'Make your own theme'], icon: 'M20.500 3.500c-4 1.500-8 5-10 8.300l2.200 2.200c3.300-2 6.800-6 8.300-10zM9 13.500c-2.200 0-3.200 1.500-3.200 3.200 0 1.300-.8 2.100-2.300 2.300 1 1.200 2.500 1.700 4 1.700 2.600 0 4.200-1.700 4.200-4z' },
      friends: { metal: 'sky', name: ['В компании', 'In company'], how: ['Послушать музыку вместе', 'Listen together'], icon: 'M8.500 12a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7zm7.500 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 19c0-3 2.900-5 6.500-5s6.500 2 6.500 5v1H2zm14.700 1v-1.200c0-1.600-.7-3-1.800-4l1.100-.1c3 0 6 1.600 6 4.300v1z' },
      dj: { metal: 'night', name: ['Диджей', 'DJ'], how: ['3 гостя в твоей комнате', '3 guests in your room'], icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 5.500a3.500 3.500 0 1 1 0 7 3.500 3.500 0 0 1 0-7z' },
      winter: { metal: 'crystal', name: ['Зима 2026', 'Winter 2026'], how: ['Песня с 20 декабря по 14 января', 'A song between December 20 and January 14'], icon: 'M11 2h2v5.300l2.300-2.300 1.400 1.400L13 10.100v.2l.1-.1 1.500-5 1.900.6-.8 2.900 4.500-2.700 1 1.700-4.500 2.700 2.900.8-.5 1.900-5.100-1.300.1.200 5.100-1.300.5 1.900-2.900.8 4.500 2.700-1 1.700-4.500-2.700.8 2.900-1.900.6-1.500-5-.1-.1v.2l3.700 3.700-1.400 1.400-2.300-2.300V22h-2v-5.300L8.700 19l-1.400-1.400L11 13.900v-.2l-.1.1-1.500 5-1.900-.6.8-2.900-4.500 2.700-1-1.700 4.500-2.700-2.900-.8.5-1.900 5.100 1.300-.1-.2-5.100 1.300-.5-1.900 2.900-.8-4.500-2.700 1-1.700 4.500 2.700-.8-2.900 1.900-.6 1.500 5 .1.100v-.2L7.300 6.400 8.700 5 11 7.300z' },
    },
  };
  const TINT = { aurora: '#0f8f70', space: '#6741d9', rain: '#1f5f9e', lava: '#d8572a', neon: '#9c36b5' };
  const LOOKS = [
    ['crystals', 'chrome', 'snow', 'chrome', ''], ['sakura', 'candy', 'petals', 'silk', '#c2255c'], ['fire', 'lava', 'embers', 'lava', '#d8572a'],
    ['stardust', 'aurora', 'fireflies', 'aurora', '#12a38b'], ['neon', 'neon', 'fireworks', 'neon', '#8a3ffc'], ['bolt', 'ice', 'rain', 'rain', '#2a6bd8'],
    ['saturn', 'holo', 'meteors', 'space', '#6b4fd8'], ['phones', 'wave', 'notes', 'silk', ''], ['garland', 'gold', 'snow', 'aurora', '#3f9142'],
    ['crown', 'gold', 'fireflies', 'silk', '#c98a1b'], ['vinyl', 'spark', 'notes', 'ink', ''], ['hearts', 'sunset', 'hearts', 'space', '#c2255c'],
  ];
  const MOST = 6;
  const NICK = 'crystal';
  const root = document.documentElement;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const face = document.getElementById('face');
  const card = face.querySelector('.pro');
  const banner = card.querySelector('.pro-banner');
  const grid = face.querySelector('.fgrid');
  const tabs = [...face.querySelectorAll('.ftabs button')];
  const look = { ring: '', effect: '', nick: '', scene: '' };
  const worn = [];
  let tab = 'ring';
  let near = false;
  let film = null;

  const say = (pair) => pair[root.lang === 'en' ? 1 : 0];
  const styled = (id, text) => `<span class="nick nick-${id}"${id === 'glitch' ? ` data-text="${text}"` : ''}>${id === 'wave' ? [...text].map((c, i) => `<i style="--i:${i}">${c === ' ' ? '&nbsp;' : c}</i>`).join('') : text}</span>`;
  const badge = (id, size) => `<i class="badge m-${SETS.badge[id].metal}" style="--b:${size}px" title="${say(SETS.badge[id].name)}: ${say(SETS.badge[id].how)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="${SETS.badge[id].icon}"/></svg></i>`;
  const TILES = {
    ring: (id) => `<span class="framed" style="--s:76px"><span class="ava"><img src="music-180.png" alt=""></span><cf-deco kind="${id}" size="76" still></cf-deco></span>`,
    effect: (id) => `<span class="tile"><cf-effect kind="${id}" still></cf-effect></span>`,
    scene: (id) => `<img class="shot" src="live-${id}.webp" alt="">`,
    badge: (id) => badge(id, 72),
  };

  const shade = (color) => {
    card.classList.toggle('tinted', !!color);
    card.style.setProperty('--tint', color || '');
  };
  const roll = (id) => {
    const poster = document.createElement('img');
    poster.alt = '';
    poster.src = `live-${id}.webp`;
    const canvas = document.createElement('canvas');
    film?.stop();
    banner.replaceChildren(poster, canvas);
    film = Crystal.scenes.play(canvas, id, Crystal.live[id].colors, { density: 1, limit: 700, sound: false, awake: () => near && !calm });
    if (!film) canvas.remove();
    shade(TINT[id]);
  };
  const DRESS = {
    ring: (id) => { const spot = card.querySelector('.framed'); spot.querySelector('cf-deco')?.remove(); spot.insertAdjacentHTML('beforeend', `<cf-deco kind="${id}" size="130"></cf-deco>`); },
    effect: (id) => { card.querySelector(':scope > cf-effect')?.remove(); banner.insertAdjacentHTML('afterend', `<cf-effect kind="${id}"></cf-effect>`); },
    nick: (id) => { card.querySelector('.nick').outerHTML = styled(id, NICK); },
    scene: roll,
  };
  const wear = (kind, id) => { if (look[kind] !== id) { look[kind] = id; DRESS[kind](id); } };
  const pin = () => { card.querySelector('.pro-badges').innerHTML = worn.map((id) => badge(id, 26)).join(''); };
  const mark = () => grid.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', tab === 'badge' ? worn.includes(b.dataset.id) : look[tab] === b.dataset.id));
  const draw = () => {
    grid.dataset.kind = tab;
    grid.innerHTML = Object.entries(SETS[tab]).map(([id, x]) => (tab === 'nick'
      ? `<button type="button" data-id="${id}">${styled(id, say(x))}</button>`
      : `<button type="button" data-id="${id}" data-hover${tab === 'badge' ? ` title="${say(x.how)}"` : ''}>${TILES[tab](id)}<span>${say(x.name || x)}</span></button>`)).join('');
    tabs.forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === tab));
    mark();
  };

  tabs.forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; draw(); }));
  grid.addEventListener('click', (e) => {
    const id = e.target.closest('button')?.dataset.id;
    if (!id) return;
    if (tab !== 'badge') wear(tab, id);
    else if (worn.includes(id)) worn.splice(worn.indexOf(id), 1);
    else { if (worn.length === MOST) worn.shift(); worn.push(id); }
    if (tab === 'badge') pin();
    mark();
  });
  const mixed = (list) => list.map((x) => [Math.random(), x]).sort(([a], [b]) => a - b).map(([, x]) => x);
  let queue = [];
  face.querySelector('.dice').addEventListener('click', () => {
    if (!queue.length) queue = mixed(LOOKS.filter(([ring]) => ring !== look.ring));
    const [ring, nick, effect, scene, tint] = queue.pop();
    Object.entries({ ring, nick, effect, scene }).forEach(([kind, id]) => wear(kind, id));
    shade(tint);
    worn.splice(0, MOST, ...mixed(Object.keys(SETS.badge)).slice(0, MOST));
    pin();
    mark();
  });

  let ready = false;
  new IntersectionObserver(([x]) => {
    near = x.isIntersecting;
    if (!near) return;
    if (!ready) {
      ready = true;
      Object.entries({ ring: 'crystals', effect: 'snow', nick: 'chrome', scene: 'chrome' }).forEach(([kind, id]) => wear(kind, id));
      worn.push('tracks', 'streak', 'owl', 'friends', 'winter');
      pin();
      draw();
      new MutationObserver(() => { pin(); draw(); }).observe(root, { attributeFilter: ['lang'] });
    }
    film?.wake();
  }, { rootMargin: '200px' }).observe(face);
}
