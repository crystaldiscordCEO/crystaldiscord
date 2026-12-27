"use strict";

(() => {
  const agent = navigator.userAgent;
  const pad = !/iPhone|iPod/.test(agent);
  const added = navigator.standalone || matchMedia("(display-mode: standalone)").matches;
  if (!Crystal.phone.safari || added && pad) return;

  const BARS = 100;
  const SETTLE = 700;
  const version = +(/Version\/(\d+)/.exec(agent)?.[1] || 0);
  const native = version && !/CriOS|FxiOS|EdgiOS|YaBrowser|OPT\//.test(agent);
  const fresh = version >= 26;

  const SHARE = '<svg viewBox="0 0 24 24"><path d="M12 2.6 7.6 7 9 8.4l2-2V15h2V6.4l2 2L16.4 7zM5 10h3v2H7v8h10v-8h-1v-2h3v12H5z"/></svg>';
  const DOTS = '<svg viewBox="0 0 24 24"><path d="M5 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/></svg>';
  const PLUS = '<svg viewBox="0 0 24 24"><path d="M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zm1 2v14h14V5zm6 3h2v3h3v2h-3v3h-2v-3H8v-2h3z"/></svg>';
  const CHECK = '<svg viewBox="0 0 24 24"><path d="m9.5 16.2-4.2-4.2-1.5 1.4 5.7 5.8L20.6 8l-1.4-1.4z"/></svg>';
  const LINK = '<svg viewBox="0 0 24 24"><path d="M9 3h11v13h-2V5H9zM4 8h11v13H4zm2 2v9h7v-9z"/></svg>';
  const GLOBE = '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20zm0 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm4.6 3.4-2.9 6.3-6.3 2.9 2.9-6.3z"/></svg>';

  const show = (title, about, steps, button = "") => {
    const sheet = document.createElement("div");
    sheet.className = "modal home-screen";
    sheet.innerHTML = `<div class="modal-card glass" role="dialog" aria-modal="true" aria-label="Crystalfy на экран «Домой»">
      <img src="assets/icon-180.png" width="72" height="72" alt="">
      <h2>${title}</h2>
      <div class="sub">${about}</div>
      <ol>${steps.map(([icon, text]) => `<li><i>${icon}</i><span>${text}</span></li>`).join("")}</ol>
      ${button}
    </div>`;
    sheet.querySelector("[data-copy]")?.addEventListener("click", e => {
      navigator.clipboard.writeText(location.origin + location.pathname).then(() => { e.target.textContent = "Скопировал"; }, () => Crystal.ui.toast("Не получилось скопировать, возьми ссылку из адресной строки"));
    });
    document.body.append(sheet);
  };

  if (added) {
    const barred = () => innerWidth < innerHeight && screen.height - innerHeight > BARS;
    addEventListener("load", () => setTimeout(() => {
      if (barred()) show("Добавь Crystalfy заново", "Сайт переехал на crystalapps.org, и старый значок открывает браузер вместо приложения", [
        [GLOBE, "Нажми компас внизу справа, откроется Safari"],
        [PLUS, "Там добавь Crystalfy на экран «Домой» и войди в аккаунт"],
        [CHECK, "Старый значок удали, открывай новый"]
      ]);
    }, SETTLE));
    return;
  }

  const share = pad ? "Нажми «Поделиться» вверху экрана" : fresh ? `Нажми <b>${DOTS}</b> внизу экрана, потом «Поделиться»` : "Нажми «Поделиться» внизу экрана";
  if (native) show("Поставь Crystalfy на iPhone", "Это отдельное приложение: свой значок и свое окно без вкладок. Файл и компьютер не нужны", [
    [SHARE, share],
    [PLUS, fresh ? "Пролистай вниз и выбери «Добавить на экран „Домой“»" : "Пролистай вниз и выбери «На экран „Домой“»"],
    [CHECK, "Нажми «Добавить» и открой Crystalfy с экрана"]
  ]);
  else show("Открой эту страницу в Safari", "Приложение на iPhone отсюда ставит только Safari", [
    [LINK, "Скопируй ссылку кнопкой ниже"],
    [GLOBE, "Открой Safari и вставь ее в адресную строку"]
  ], '<button class="btn" data-copy>Скопировать ссылку</button>');
})();
