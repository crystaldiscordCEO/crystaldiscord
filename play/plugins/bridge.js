Crystal.plugin({
  id: "bridge",
  name: "Мост",
  icon: "🌉",
  description: "Назови двух любых артистов, и плеер проложит между ними дорогу из похожих артистов и общих плейлистов. Музыка плавно перейдет от одного к другому",
  tags: ["Веселье"],
  defaultEnabled: true,
  start(api) {
    const { esc } = api.ui;
    const { bridge, artists: { norm }, icons, lang } = Crystal;
    const { plural } = Crystal.explore;
    const NAMES = 7;
    const IDEAS = [["Кино", "Daft Punk"], ["Miyagi", "Billie Eilish"], ["Metallica", "PHARAOH"], ["Скриптонит", "Queen"]];
    const SWAP = '<svg viewBox="0 0 24 24"><path d="M7 7h10V4l4 4-4 4V9H7zm10 10H7v3l-4-4 4-4v3h10z"/></svg>';
    const catalog = () => Crystal.services?.catalog;
    let from = "";
    let to = "";
    let token = 0;
    let busy = false;
    let error = "";
    let seen = [];
    let looked = 0;
    let path = null;
    let stops = [];

    const songs = () => stops.flatMap(x => x.tracks);
    const shown = () => Crystal.state.view === "page" && Crystal.state.param === "bridge";
    const show = () => { if (shown()) api.ui.render(); };

    const gather = async () => {
      stops = await bridge.collect(path, id => catalog().topOf(id, 15), { skip: t => Crystal.picks.banned(t), keyOf: t => norm(t.title) });
      stops.forEach(x => { x.tracks = x.tracks.map(api.lib.makeTrack); });
    };

    const build = async () => {
      const mine = ++token;
      const now = () => mine === token;
      error = "";
      path = null;
      stops = [];
      seen = [];
      looked = 0;
      if (!catalog()) error = "Для моста нужен плагин «Deezer: каталог»";
      else if (!from.trim() || !to.trim()) error = "Впиши двух артистов";
      if (error) { busy = false; show(); return; }
      busy = true;
      show();
      try {
        const names = [from, to].map(x => x.trim());
        const ends = await Promise.all(names.map(name => catalog().who(Crystal.lib.aliasOf(name)?.artist || name)));
        if (!now()) return;
        const lost = ends.findIndex(x => !x);
        if (lost >= 0) error = `Не нашел артиста «${names[lost]}»`;
        else if (ends[0].id === ends[1].id) error = "Это один и тот же артист, выбери двух разных";
        else {
          [from, to] = ends.map(x => x.name);
          const found = await bridge.find(...ends, { near: catalog().kin, lists: catalog().listsOf, songs: catalog().castOf }, artist => {
            if (!now()) return;
            looked++;
            seen = [artist.name, ...seen].slice(0, NAMES);
            tick();
          });
          if (!now()) return;
          if (!found) error = "Между ними дороги не нашлось. Попробуй взять артиста побольше";
          else {
            path = found;
            await gather();
            if (!now()) return;
            if (!songs().length) { path = null; error = "Каталог сейчас не отвечает, попробуй чуть позже"; }
          }
        }
      } catch (e) {
        if (!now()) return;
        console.warn("bridge", e.message);
        path = null;
        error = "Каталог сейчас не отвечает, попробуй чуть позже";
      }
      busy = false;
      show();
    };

    let ticking = 0;
    const tick = () => {
      if (ticking) return;
      ticking = setTimeout(() => {
        ticking = 0;
        const box = document.querySelector(".bridge-look");
        if (!box || !busy) return;
        box.querySelector("b").textContent = plural(looked, "артист", "артиста", "артистов");
        box.querySelector("p").innerHTML = seen.map(name => `<span translate="no">${esc(name)}</span>`).join("");
      }, 120);
    };

    const link = x => (x.via ? `<small>вместе в плейлисте <span translate="no">«${esc(x.via)}»</span></small>` : "<small>похожие</small>");
    const road = () => `<div class="bridge-road">${path.map((x, i) => `${i ? `<div class="bridge-link">${link(x)}<i></i></div>` : ""}<div class="bridge-stop ${i && i < path.length - 1 ? "" : "end"}"><span class="cover" style="background:${esc(`${x.art ? `${api.lib.artCss(x.art, "tile")} no-repeat, ` : ""}var(--surface-2)`)}"></span><b translate="no">${esc(x.name)}</b></div>`).join("")}</div>`;
    const field = (name, value, label) => `<label><small>${label}</small><input class="field" data-end="${name}" value="${esc(value)}" maxlength="80" placeholder="Имя артиста" autocomplete="off" list="bridgeNames"></label>`;

    const render = view => {
      const now = api.player.current();
      if (!from && !to && now) from = Crystal.artists.lead(now.artist);
      const mine = Object.entries(Crystal.services?.taste?.profile()?.artists || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([name]) => name);
      const box = document.createElement("div");
      box.className = "bridge-page";
      box.innerHTML = `<h1>Мост</h1><div class="sub">От одного артиста к другому за несколько песен, даже если они совсем разные</div>
        <form class="bridge-form">${field("from", from, "Откуда")}<button type="button" class="icon" data-bridge-swap title="Поменять местами">${SWAP}</button>${field("to", to, "Куда")}<button class="btn" ${busy ? "disabled" : ""}>Построить мост</button></form>
        <datalist id="bridgeNames">${mine.map(name => `<option value="${esc(name)}"></option>`).join("")}</datalist>
        ${path || busy ? "" : `<div class="chips">${IDEAS.map(([a, b], i) => `<button class="chip" data-idea="${i}" translate="no">${esc(a)} → ${esc(b)}</button>`).join("")}</div>`}
        ${error ? `<div class="empty">${esc(error)}</div>` : ""}
        ${busy ? `<div class="bridge-look"><i class="pl-spin"></i><div><span>Ищу дорогу, уже проверил</span> <b>${plural(looked, "артист", "артиста", "артистов")}</b><p></p></div></div>` : ""}
        ${path && !busy ? `${road()}<div class="bridge-tools"><button class="btn" data-bridge-play>${icons.play}Слушать</button><button class="btn ghost" data-bridge-keep>Сохранить плейлистом</button><button class="btn ghost" data-bridge-more>Другие песни</button></div>${Crystal.ui.trackTable(songs(), "bridge")}` : ""}`;
      view.appendChild(box);
      const read = () => { from = box.querySelector("[data-end=from]").value; to = box.querySelector("[data-end=to]").value; };
      box.oninput = read;
      box.querySelector("form").onsubmit = e => { e.preventDefault(); read(); build(); };
      box.onclick = async e => {
        const idea = e.target.closest("[data-idea]");
        if (idea) { [from, to] = IDEAS[idea.dataset.idea]; build(); }
        else if (e.target.closest("[data-bridge-swap]")) { read(); [from, to] = [to, from]; if (path) build(); else api.ui.render(); }
        else if (e.target.closest("[data-bridge-play]")) api.player.playList(songs());
        else if (e.target.closest("[data-bridge-keep]")) Crystal.myPlaylists.keep(`${path[0].name} → ${path.at(-1).name}`, "", songs());
        else if (e.target.closest("[data-bridge-more]")) { await gather(); show(); }
      };
    };

    api.ui.addPage({
      id: "bridge",
      title: "Мост",
      icon: '<svg viewBox="0 0 24 24"><path d="M5 14a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm14 0a3 3 0 1 1 0 6 3 3 0 0 1 0-6zM4 12a8 8 0 0 1 16 0h-2a6 6 0 0 0-12 0z"/></svg>',
      render
    });
    api.ui.addCommand({ title: "Мост между артистами", run: () => api.ui.navigate("page", "bridge") });
    api.onDispose(() => { token++; });
  }
});
