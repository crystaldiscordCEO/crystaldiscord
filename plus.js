{
  const LIVE = Crystal.live = {
    chrome: { colors: ['#060606', '#8a8a8a', '#3a3a3a', '#ffffff'], text: '#f5f5f5' },
    aurora: { colors: ['#030a12', '#12b886', '#3b5bdb', '#6df2c0'], text: '#eafff6' },
    space: { colors: ['#05030d', '#5f3dc4', '#c2255c', '#c9a6ff'], text: '#f3eeff' },
    rain: { colors: ['#070b12', '#ff5d8f', '#1c3f6e', '#ffb86b'], text: '#eaf2ff' },
    silk: { colors: ['#070709', '#4a4a58', '#1c1c24', '#e8d9b0'], text: '#f4f1ec' },
    lava: { colors: ['#0d0503', '#ff4d1c', '#7a1f0b', '#ffd08a'], text: '#fff1e8' },
    neon: { colors: ['#0a0418', '#00e5ff', '#6a1bb3', '#ff4fd8'], text: '#fdf0ff' },
    ink: { colors: ['#f4f3ef', '#1a1a1a', '#cfcfcf', '#111111'], text: '#101010' },
  };
  const SERVER = 'https://lnijaxzpveuarksbntii.supabase.co/functions/v1/plus';
  const KEY = 'sb_publishable_14X7MxSH1vpd5Bv1KBtiiA_crZTjFbP';
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stage = document.getElementById('live');
  const poster = stage.querySelector('img');
  const picks = [...stage.querySelectorAll('[data-live]')];
  let shown = '';
  let now = null;
  let near = false;

  const show = (name) => {
    if (shown === name) return;
    shown = name;
    const { colors, text } = LIVE[name];
    picks.forEach((b) => b.setAttribute('aria-pressed', b.dataset.live === name));
    stage.style.setProperty('--lt', text);
    stage.style.setProperty('--lb', colors[0]);
    poster.src = `live-${name}.webp`;
    const old = now;
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    poster.after(canvas);
    if (old) old.canvas.after(canvas);
    const scene = Crystal.scenes.play(canvas, name, colors, { density: 1, limit: 1000, sound: false, awake: () => near && !calm });
    now = scene ? { canvas, scene } : null;
    if (!scene) canvas.remove();
    const drop = () => { old?.scene.stop(); old?.canvas.remove(); };
    if (!old || !scene || calm) { drop(); return; }
    canvas.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: 'ease-out' }).onfinish = drop;
  };
  picks.forEach((b) => b.addEventListener('click', () => show(b.dataset.live)));

  const price = async () => {
    const r = await fetch(SERVER, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: '{"act":"offer"}' });
    if (!r.ok) return;
    const offer = await r.json();
    document.querySelector('[data-stars=month]').textContent = offer.month;
    document.querySelector('[data-stars=year]').textContent = offer.year;
    document.getElementById('plusLater').hidden = offer.open;
  };

  let asked = false;
  new IntersectionObserver(([x]) => {
    near = x.isIntersecting;
    if (!near) return;
    if (!shown) show('chrome');
    now?.scene.wake();
    if (!asked) { asked = true; price().catch(() => {}); }
  }, { rootMargin: '200px' }).observe(stage);
}
