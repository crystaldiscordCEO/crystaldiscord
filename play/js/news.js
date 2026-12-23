"use strict";

Crystal.news = (() => {
  const { ui, plus } = Crystal;
  const { esc } = ui;
  const MOST = 6;
  const NEWS = {
    "1.1.7": [
      ["page:friends", "Музыка друзей", "Друзья и профиль теперь справа вверху. Включи статус музыки и принимай запросы на вход в комнату"]
    ],
    "1.1.6": [
      ["page:friends", "Друзья и личные сообщения", "Добавляй друзей по нику и переписывайся прямо в плеере. История и непрочитанные сообщения сохраняются в аккаунте"]
    ],
    "1.1.5": [
      ["page:cloud", "Медиатека в аккаунте", "Лайки и плейлисты сами появятся на телефоне и на другом компьютере, где ты вошел. Бесплатно у всех"]
    ],
    "1.1.4": [
      ["", "Тихие проценты снова слышно", "100 % звучит в полтора раза громче, чем в 1.1.3, а на 30 % музыка тихо играет, а не пропадает"]
    ],
    "1.1.3": [
      ["", "Громкость до 200 %", "100 % теперь обычная громкость для фона, а выше есть запас. Музыка звучит как до обновления, поменялось только число"],
      ["panel:eq", "Эквалайзер честно объясняет", "Плееры SoundCloud и YouTube менять звук не дают, и теперь это написано прямо в нем. На песнях из Audius он работает"]
    ],
    "1.1.2": [
      ["", "Стрелка у правой панели", "Она на левом краю панели. Свернешь панель, и стрелка останется у края окна, чтобы открыть ее обратно"]
    ],
    "1.1.1": [
      ["library", "Памяти нужно меньше", "В большой медиатеке до двух раз: обложки в списках теперь маленькие, а ненужные окна YouTube и SoundCloud закрываются сами"],
      ["home", "Альбомы на главной", "Сначала 12 самых твоих, остальные по кнопке «Показать еще»"]
    ],
    "1.1.0": [
      ["themes", "Видеокарта отдыхает", "Фон, круг и волны нагружают ее в несколько раз меньше, а когда окно не активно, замирают совсем"],
      ["panel:queue", "Умный микс", "После каждых трех твоих песен играет новая, похожая на твой вкус. Включается вторым нажатием на кнопку перемешивания"],
      ["panel:lyrics", "Правая панель сворачивается", "Кнопка у вкладок или клавиша P. Плеер запомнит, как ты ее оставил"],
      ["", "Окошко YouTube тоже", "Песня продолжится с той же секунды на SoundCloud, если она там есть"],
      ["library", "Большая медиатека без тормозов", "Тысячи песен открываются сразу и почти не грузят процессор"]
    ],
    "1.0.1": [
      ["profile:sets", "Готовые образы", "Рамка, ник, баннер и эффект одним кликом. Двенадцать на выбор и кнопка «Случайный»", true]
    ],
    "1.0.0": [
      ["profile:main", "Карточка профиля", "Баннер, пара слов о себе и любимый трек. Нажми на друга в комнате и увидишь его карточку"],
      ["profile:main", "GIF и видео на аватарке", "Обрезаешь прямо в плеере, а файл он сожмет сам", true],
      ["profile:frame", "14 живых рамок", "Пламя, сакура, пластинка, корона. Двигаются в такт музыке", true],
      ["profile:card", "Эффекты на карточке", "Снегопад, салют, искры и живой баннер", true],
      ["profile:badges", "Значки", "За песни, дни подряд и музыку с друзьями. Зимний можно получить до 14 января"]
    ],
    "0.9.9": [
      ["themes", "Живые темы", "Фон движется в такт музыке: хром, сияние, дождь на стекле", true],
      ["page:cloud", "Облако", "Лайки, плейлисты и темы на всех твоих компьютерах", true],
      ["page:recap", "Итоги месяца", "Картинки с твоими минутами и артистами для сторис"],
      ["page:account", "Заметный профиль", "Цветной ник, рамка и GIF вместо фото", true],
      ["page:cloud", "Копия в файл", "Вся медиатека одним файлом, бесплатно"]
    ]
  };

  const number = version => version.split(".").reduce((all, part) => all * 1000 + (+part || 0), 0);
  const since = (from, to) => Object.entries(NEWS)
    .filter(([v]) => number(v) > number(from) && number(v) <= number(to))
    .sort(([a], [b]) => number(b) - number(a))
    .flatMap(([, list]) => list)
    .slice(0, MOST);

  const show = (version, before) => {
    const list = since(before, version);
    if (!list.length) return false;
    const box = document.createElement("div");
    box.className = "news glass";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-label", "Что нового");
    box.innerHTML = `<div class="news-top"><div><small>Crystalfy ${esc(version)}</small><b>Что нового</b></div><button class="icon" data-news-close title="Закрыть"><svg viewBox="0 0 24 24"><path d="M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z"/></svg></button></div>
      ${list.map(([to, title, text, paid]) => `<button class="news-line" data-news="${to}"><b>${title}${paid ? plus.tag : ""}</b><span>${text}</span></button>`).join("")}
      ${plus.active() ? "" : '<button class="btn" data-news="page:plus">Попробовать Plus бесплатно</button>'}`;
    const close = () => { box.remove(); document.removeEventListener("keydown", onKey, true); };
    const onKey = e => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    box.onclick = e => {
      const line = e.target.closest("[data-news]");
      if (!line && !e.target.closest("[data-news-close]")) return;
      close();
      const [place, name] = line?.dataset.news.split(":") || [];
      if (place === "profile") Crystal.profile.edit(name);
      else if (place === "panel") Crystal.panel.show(name);
      else if (place) ui.navigate(place, name);
    };
    document.addEventListener("keydown", onKey, true);
    document.body.appendChild(box);
    return true;
  };

  return { since, show };
})();
