"use strict";

Crystal.sparks = (() => {
  const { ui, state, plus } = Crystal;
  const { esc } = ui;
  const LASTS = 3600;
  const FEW = 3;
  const KINDS = {
    confetti: ["Конфетти", "🎉", "🎊", "🥳"],
    hearts: ["Сердечки", "❤️", "💖", "💕", "💘"],
    embers: ["Искры", "🔥"],
    fireworks: ["Салют", "🎆", "🎇"],
    snow: ["Снегопад", "❄️", "⛄"],
    petals: ["Лепестки", "🌸", "🌺", "🌷"],
    notes: ["Ноты", "🎵", "🎶"],
    meteors: ["Звездопад", "🌠", "⭐"],
    dust: ["Золотая пыль", "✨", "👑"],
    rain: ["Дождь", "🌧️", "☔"],
    bubbles: ["Пузыри", "💧"]
  };
  const bare = text => String(text ?? "").replace(/\uFE0F/g, "").trim();
  const signs = Object.entries(KINDS).flatMap(([kind, [, ...marks]]) => marks.map(mark => [bare(mark), kind]));
  const list = Object.entries(KINDS).map(([kind, [name, emoji]]) => ({ kind, name, emoji }));
  const split = text => [...new Intl.Segmenter("ru", { granularity: "grapheme" }).segment(text)].map(s => s.segment);

  const of = text => {
    const clean = bare(text);
    return signs.find(([mark]) => clean.endsWith(mark))?.[1] || "";
  };
  const big = text => {
    const parts = split(String(text ?? "").trim());
    return parts.length > 0 && parts.length <= FEW && parts.every(p => /^(\p{Extended_Pictographic}|\p{Regional_Indicator})/u.test(p));
  };
  const html = (text, live) => {
    const kind = live && of(text);
    if (!kind) return esc(text);
    const whole = text.trimEnd();
    const mark = split(whole).at(-1);
    return `${esc(whole.slice(0, -mark.length))}<button type="button" class="spark" data-spark="${kind}" title="${Crystal.lang.say("Показать еще раз")}">${mark}</button>`;
  };

  const burst = (host, kind) => {
    if (!host || !kind || state.eco || Crystal.pace.away()) return;
    host.querySelector(":scope > .burst")?.remove();
    const show = document.createElement("cf-effect");
    show.className = "burst";
    show.setAttribute("kind", kind);
    host.append(show);
    setTimeout(() => show.remove(), LASTS);
  };

  const OPEN = '<button type="button" class="icon spark-open" data-spark-open title="Живые эмодзи" aria-label="Живые эмодзи"><svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2a8 8 0 1 1 0 16 8 8 0 0 1 0-16zM8.5 8.5A1.5 1.5 0 1 0 8.5 11.5a1.5 1.5 0 0 0 0-3zm7 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM7 13.5a5 5 0 0 0 10 0z"/></svg></button>';
  const row = () => `<div class="spark-row"><div>${list.map(s => `<button type="button" data-spark-add="${s.kind}" title="${s.name}">${s.emoji}</button>`).join("")}</div><small>${plus.active() ? "Эмодзи в конце сообщения оживает у вас обоих" : `${plus.tag} Попробуй. Чтобы эффект увидел и друг, нужен Plus`}</small></div>`;

  const put = (input, emoji) => {
    const text = input.value.trimEnd();
    const room = input.maxLength > 0 ? input.maxLength - text.length : Infinity;
    if (room <= emoji.length) return;
    input.value = text ? `${text} ${emoji}` : emoji;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
  };

  document.addEventListener("click", e => {
    const on = name => e.target.closest?.(`[data-${name}]`);
    const again = on("spark");
    if (again) { burst(again.closest("[data-stage]"), again.dataset.spark); return; }
    const form = e.target.closest?.("form");
    if (on("spark-open")) {
      const opened = form.previousElementSibling?.matches(".spark-row") && form.previousElementSibling;
      if (opened) opened.remove(); else form.insertAdjacentHTML("beforebegin", row());
      form.classList.toggle("sparkling", !opened);
      return;
    }
    const added = on("spark-add");
    if (!added) return;
    const stage = added.closest("[data-stage]");
    put(stage.querySelector("form textarea, form input"), KINDS[added.dataset.sparkAdd][1]);
    burst(stage, added.dataset.sparkAdd);
  });

  return { list, of, big, html, burst, open: OPEN };
})();
