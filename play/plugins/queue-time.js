Crystal.plugin({
  id: "queue-time",
  name: "Сколько осталось",
  icon: "⏳",
  description: "Показывает над очередью, сколько песен впереди и во сколько закончится музыка",
  inspired: "Queue Time для Spicetify",
  tags: ["Интерфейс"],
  defaultEnabled: true,
  start(api) {
    api.ui.css(".queue-time { margin-bottom: 14px; padding: 11px 14px; border-radius: 14px; background: var(--surface); color: var(--muted); font-size: 13px; line-height: 1.45; } .queue-time b { color: var(--text); }");
    const body = api.ui.$("#panelBody");
    const songs = n => `${n} ${n % 10 === 1 && n % 100 !== 11 ? "песня" : n % 10 > 1 && n % 10 < 5 && (n % 100 < 10 || n % 100 > 20) ? "песни" : "песен"}`;
    let shown = "";
    const paint = () => {
      const old = body.querySelector(".queue-time");
      const seen = api.state.tab === "queue" && Crystal.panel.isOpen();
      const { ids, index } = seen ? api.player.queue() : { ids: [] };
      if (!ids.length) { old?.remove(); return; }
      const rest = ids.slice(index + 1).map(id => api.lib.byId(id)).filter(Boolean);
      const now = api.player.current();
      const length = api.audio.duration || now?.duration || 0;
      const seconds = rest.reduce((sum, t) => sum + (t.duration || 0), Math.max(0, length - api.audio.currentTime));
      const hours = Math.floor(seconds / 3600);
      const minutes = Math.round((seconds % 3600) / 60);
      const end = new Date(Date.now() + seconds * 1000).toLocaleTimeString(Crystal.lang.locale, { hour: "2-digit", minute: "2-digit" });
      const text = `Впереди <b>${songs(rest.length)}</b>, осталось <b>${hours ? `${hours} ч ` : ""}${minutes} мин</b>. Музыка закончится в <b>${end}</b>`;
      if (old) { if (shown !== text) old.innerHTML = shown = text; return; }
      const el = document.createElement("div");
      el.className = "queue-time";
      el.innerHTML = shown = text;
      body.querySelector(".q-label")?.before(el);
    };
    api.onDispose(() => body.querySelector(".queue-time")?.remove());
    api.interval(paint, 5000);
    ["queue", "play", "pause"].forEach(name => api.on(name, paint));
    paint();
  }
});
