Crystal.plugin({
  id: "skip-words",
  name: "Пропуск версий",
  icon: "⏭️",
  description: "Сам пропускает песни, в названии которых есть слова из твоего списка: live, slowed, nightcore, karaoke и любые другие",
  inspired: "Auto Skip для Spicetify",
  tags: ["Удобство"],
  defaultEnabled: false,
  start(api) {
    const words = () => api.storage.get("words", "live, karaoke, slowed").toLowerCase().split(",").map(w => w.trim()).filter(Boolean);
    let jumps = 0;
    api.on("trackchange", t => {
      const title = ` ${t.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
      const word = words().find(w => title.includes(` ${w} `));
      const { ids, index } = api.player.queue();
      if (!word || index >= ids.length - 1 || jumps >= 20) { jumps = 0; return; }
      jumps++;
      api.timeout(() => {
        if (api.player.current() !== t) return;
        api.ui.toast(`Пропускаю «${t.title}»: в названии есть ${word}`);
        api.player.next();
      }, 0);
    });
    this.settings = el => {
      el.innerHTML = `<div class="key-field"><input class="field" value="${api.ui.esc(api.storage.get("words", "live, karaoke, slowed"))}" placeholder="Слова через запятую"><button class="btn ghost">Сохранить</button></div>`;
      el.querySelector("button").onclick = () => {
        api.storage.set("words", el.querySelector("input").value);
        api.ui.toast("Список слов сохранен");
      };
    };
  }
});
