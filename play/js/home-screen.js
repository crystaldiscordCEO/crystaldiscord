"use strict";

(() => {
  if (!Crystal.phone.safari || navigator.standalone || matchMedia("(display-mode: standalone)").matches) return;

  const agent = navigator.userAgent;
  const version = +(/Version\/(\d+)/.exec(agent)?.[1] || 0);
  const native = version && !/CriOS|FxiOS|EdgiOS|YaBrowser|OPT\//.test(agent);
  const pad = !/iPhone|iPod/.test(agent);
  const fresh = version >= 26;

  const SHARE = '<svg viewBox="0 0 24 24"><path d="M12 2.6 7.6 7 9 8.4l2-2V15h2V6.4l2 2L16.4 7zM5 10h3v2H7v8h10v-8h-1v-2h3v12H5z"/></svg>';
  const DOTS = '<svg viewBox="0 0 24 24"><path d="M5 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/></svg>';
  const PLUS = '<svg viewBox="0 0 24 24"><path d="M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm1 2v14h14V5zm6 3h2v3h3v2h-3v3h-2v-3H8v-2h3z"/></svg>';
  const CHECK = '<svg viewBox="0 0 24 24"><path d="m9.5 16.2-4.2-4.2-1.5 1.4 5.7 5.8L20.6 8l-1.4-1.4z"/></svg>';
  const LINK = '<svg viewBox="0 0 24 24"><path d="M9 3h11v13h-2V5H9zM4 8h11v13H4zm2 2v9h7v-9z"/></svg>';
  const GLOBE = '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm4.6 3.4-2.9 6.3-6.3 2.9 2.9-6.3z"/></svg>';

  const share = pad ? "Нажми «Поделиться» вверху экрана" : fresh ? `Нажми <b>${DOTS}</b> внизу экрана, потом «Поделиться»` : "Нажми «Поделиться» внизу экрана";
  const steps = native
    ? [[SHARE, share], [PLUS, `Пролистай вниз и выбери «${fresh ? "Добавить на экран" : "На экран"} „Домой“»`], [CHECK, "Нажми «Добавить» и открой Crystalfy с экрана"]]
    : [[LINK, "Скопируй ссылку кнопкой ниже"], [GLOBE, "Открой Safari и вставь ее в адресную строку"]];

  const sheet = document.createElement("div");
  sheet.className = "modal home-screen";
  sheet.innerHTML = `<div class="modal-card glass" role="dialog" aria-modal="true" aria-label="Crystalfy на экран «Домой»">
    <img src="assets/icon-180.png" width="72" height="72" alt="">
    <h2>${native ? "Поставь Crystalfy на iPhone" : "Открой эту страницу в Safari"}</h2>
    <div class="sub">${native ? "Это отдельное приложение: свой значок и свое окно без вкладок. Файл и компьютер не нужны" : "Приложение на iPhone отсюда ставит только Safari"}</div>
    <ol>${steps.map(([icon, text]) => `<li><i>${icon}</i><span>${text}</span></li>`).join("")}</ol>
    ${native ? "" : '<button class="btn" data-copy>Скопировать ссылку</button>'}
  </div>`;
  sheet.querySelector("[data-copy]")?.addEventListener("click", e => {
    navigator.clipboard.writeText(location.origin + location.pathname).then(() => { e.target.textContent = "Скопировал"; }, () => Crystal.ui.toast("Не получилось скопировать, возьми ссылку из адресной строки"));
  });
  document.body.append(sheet);
})();
