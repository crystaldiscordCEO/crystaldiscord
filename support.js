(() => {
  const m = document.getElementById('supM'); let back = null;
  const open = (e) => { back = e && e.currentTarget; m.classList.add('on'); document.body.style.overflow = 'hidden'; m.querySelector('.opt').focus(); };
  const close = () => { m.classList.remove('on'); document.body.style.overflow = ''; if (back) back.focus(); };
  document.querySelectorAll('[data-sup]').forEach((b) => b.addEventListener('click', open));
  m.querySelector('[data-supx]').addEventListener('click', close);
  m.addEventListener('click', (e) => { if (e.target === m) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && m.classList.contains('on')) close(); });
  if (location.hash === '#support') open();
})();
