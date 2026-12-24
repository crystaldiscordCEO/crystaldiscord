Crystal.plugin({
  id: "copy-song",
  name: "Скопировать песню",
  icon: "📋",
  description: "Кнопка в плеере копирует название, ссылку или готовое сообщение для друга",
  inspired: "Copy Song Info для Spicetify",
  tags: ["Удобство"],
  defaultEnabled: false,
  start(api) {
    const copy = async (text, what) => {
      try { await navigator.clipboard.writeText(text); api.ui.toast(`Скопировал ${what}`); }
      catch { api.ui.toast("Не получилось скопировать"); }
    };
    api.ui.addPlayerButton({
      title: "Скопировать песню",
      icon: '<svg viewBox="0 0 24 24"><path d="M8 3h11v13h-2V5H8zM5 7h10v14H5zm2 2v10h6V9z"/></svg>',
      onClick: b => {
        const t = api.player.current();
        if (!t) { api.ui.toast("Сначала включи песню"); return; }
        const name = `${t.artist} - ${t.title}`;
        api.ui.popover(b, [
          { label: "Артист и название", run: () => copy(name, "название") },
          ...(t.link ? [
            { label: "Ссылка", run: () => copy(t.link, "ссылку") },
            { label: "Сообщение другу", run: () => copy(Crystal.lang.say(`Послушай: ${name}\n${t.link}`), "сообщение") }
          ] : [])
        ], name, { own: true });
      }
    });
  }
});
