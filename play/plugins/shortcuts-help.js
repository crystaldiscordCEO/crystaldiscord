Crystal.plugin({
  id: "shortcuts-help",
  name: "Шпаргалка клавиш",
  icon: "⌨️",
  description: "Нажми ? и увидишь все горячие клавиши. Плеером можно управлять вообще без мышки",
  inspired: "Keyboard Shortcuts для Spicetify",
  tags: ["Удобство"],
  desktop: true,
  defaultEnabled: true,
  start(api) {
    const KEYS = [
      ["Пробел", "Играть или пауза"], ["← →", "Перемотка на 5 секунд"], ["Shift ← →", "Предыдущий или следующий трек"],
      ["↑ ↓", "Громкость"], ["L", "Мне нравится"], ["F", "Полноэкранный режим с текстом"], ["P", "Свернуть или показать правую панель"], ["Ctrl K", "Командная палитра"],
      ["Shift + клик по волне", "Повтор отрезка A-B"], ["Колесико на громкости", "Точная громкость"], ["?", "Эта шпаргалка"], ["Esc", "Закрыть окно"]
    ];
    let modal = null;
    const close = () => { modal?.remove(); modal = null; };
    const open = () => {
      if (modal) return close();
      modal = api.ui.element(`<div class="modal"><div class="modal-card glass" style="padding:24px">
        <h2 style="margin-bottom:16px">Горячие клавиши</h2>
        ${KEYS.map(([k, d]) => `<div class="row-set" style="padding:9px 0;border-bottom:1px solid var(--line)"><span>${d}</span><kbd style="font-size:12px">${k}</kbd></div>`).join("")}
      </div></div>`);
      modal.addEventListener("click", e => { if (e.target === modal) close(); });
    };
    const onKey = e => {
      if (e.target.tagName === "INPUT" && e.target.type === "text") return;
      if (e.key === "?") open();
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    api.onDispose(() => { document.removeEventListener("keydown", onKey); close(); });
    api.ui.addCommand({ title: "Горячие клавиши", hint: "?", run: open });
  }
});
