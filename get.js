{
  const agent = navigator.userAgent;
  const apple = /iphone|ipad|ipod/i.test(agent) || (/macintosh/i.test(agent) && navigator.maxTouchPoints > 1);
  const mine = /android/i.test(agent) ? 'android' : apple ? 'iphone' : /linux/i.test(agent) ? 'linux' : 'win';
  const install = document.getElementById('install');
  const tabs = [...install.querySelectorAll('.ostabs button')];

  const show = (box, os) => box.querySelectorAll('[data-for]').forEach((el) => { el.hidden = !el.dataset.for.split(' ').includes(os); });
  const pick = (os) => {
    tabs.forEach((b) => {
      b.classList.toggle('on', b.dataset.os === os);
      b.setAttribute('aria-pressed', b.dataset.os === os);
    });
    show(install, os);
  };
  tabs.forEach((b) => b.addEventListener('click', () => pick(b.dataset.os)));

  document.querySelectorAll('.gets').forEach((box) => {
    const first = box.querySelector(`[data-os=${mine}]`);
    box.querySelectorAll('[data-os]').forEach((a) => {
      a.classList.toggle('main', a === first);
      a.classList.toggle('alt', a !== first);
    });
    box.prepend(first);
  });
  const own = document.querySelector(`.gets [data-os=${mine}]`);
  document.querySelectorAll('[data-mine]').forEach((a) => {
    a.href = own.href;
    a.toggleAttribute('download', own.hasAttribute('download'));
    a.dataset.os = mine;
  });
  if (mine === 'iphone') {
    document.querySelectorAll('a[data-os=iphone]').forEach((a) => {
      a.href = 'play/';
      a.removeAttribute('download');
    });
    install.querySelectorAll('[data-far]').forEach((el) => el.remove());
    install.querySelector('[data-near]').hidden = false;
  }
  document.querySelectorAll('a[data-os]').forEach((a) => a.addEventListener('click', () => {
    if (a.dataset.os === 'iphone' && mine === 'iphone') return;
    pick(a.dataset.os);
    if (a.dataset.os !== 'win') install.scrollIntoView({ behavior: 'instant' });
  }));
  show(document.querySelector('.getit'), mine);
  pick(mine);

  if (location.hash === '#ipa') {
    const file = document.getElementById('ipa');
    pick('iphone');
    file.open = true;
    file.scrollIntoView({ behavior: 'instant' });
  }
}
