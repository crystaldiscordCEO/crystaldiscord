(() => {
  const items = [...document.querySelectorAll('[data-suite-en]')].map(el => [el, el.textContent, el.dataset.suiteEn]);
  function sync() { const en = document.documentElement.lang === 'en'; for (const [el, ru, english] of items) { const text = en ? english : ru; if (el.textContent !== text) el.textContent = text; } }
  new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  sync();
})();
