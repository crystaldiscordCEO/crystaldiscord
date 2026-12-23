Crystal.plugin({
  id: "zen",
  name: "Режим дзен",
  icon: "🧘",
  description: "Кнопка в плеере прячет боковые панели, остается только музыка. Escape возвращает все назад",
  inspired: "Hide Sidebar и Zen Mode для Spicetify",
  tags: ["Интерфейс"],
  defaultEnabled: false,
  start(api) {
    api.ui.css(`body.zen .app { grid-template-columns: 0 1fr 0; column-gap: 0; }
      body.zen .sidebar, body.zen .panel, body.zen .edge { visibility: hidden; opacity: 0; }`);
    const set = on => {
      btn.classList.toggle("on", on);
      Crystal.panel.move(() => document.body.classList.toggle("zen", on));
    };
    const btn = api.ui.addPlayerButton({
      title: "Режим дзен",
      icon: '<svg viewBox="0 0 24 24"><path d="M4 5h16v14H4zm2 2v10h12V7zm3 2h6v6H9z"/></svg>',
      onClick: () => set(!document.body.classList.contains("zen"))
    });
    const onKey = e => { if (e.key === "Escape" && document.body.classList.contains("zen") && !Crystal.card.isOpen()) set(false); };
    document.addEventListener("keydown", onKey);
    api.ui.addCommand({ title: "Режим дзен", run: () => set(!document.body.classList.contains("zen")) });
    api.onDispose(() => { document.removeEventListener("keydown", onKey); document.body.classList.remove("zen"); });
  }
});
