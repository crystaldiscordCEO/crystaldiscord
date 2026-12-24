"use strict";

(() => {
  const { ui, events, registry, chime, plus, people } = Crystal;
  const { esc, toast } = ui;
  const PAGE = "sounds";
  const HEAVY = 12 * 1024 * 1024;
  const PLAY = '<svg viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
  const TROUBLES = { "no sound": "Звук сейчас занят, попробуй еще раз", silence: "В этом файле тишина", full: "Не хватило места, выбери файл покороче" };
  let whose = "mine";
  let root = null;

  const chooser = document.createElement("input");
  chooser.type = "file";
  chooser.accept = "audio/*";
  chooser.hidden = true;
  document.body.append(chooser);

  const here = () => Crystal.state.view === "page" && Crystal.state.param === PAGE;
  const chosen = () => (whose === "mine" ? chime.settings().voice : people.own?.()?.look?.voice || "");
  const wave = id => {
    const notes = id === "own" ? [] : chime.score(id, "message");
    const bars = Array.from({ length: 18 }, (_, i) => {
      const t = i / 18 * 0.5;
      const loud = notes.reduce((sum, n) => sum + (t >= n.at - 0.02 && t < n.at + n.long ? n.loud * (1 - Math.max(0, t - n.at) / n.long) : 0), 0);
      return Math.round(12 + Math.min(1, id === "own" ? Math.abs(Math.sin(i * 1.7)) : loud) * 88);
    });
    return `<i class="snd-wave">${bars.map(h => `<b style="height:${h}%"></b>`).join("")}</i>`;
  };
  const tile = (id, name, note, active) => `<button class="snd ${active ? "active" : ""}" data-voice="${id}" aria-pressed="${active}">${wave(id)}<span><b>${esc(name)}</b><small>${note}</small></span></button>`;

  const mine = now => `${chime.voices.map(v => tile(v.id, v.name, v.plus && !plus.active() ? "Plus" : "", now === v.id)).join("")}
      ${chime.ownName() ? tile("own", chime.ownName(), "Твой файл", now === "own") : ""}
      <button class="snd add" data-own><i class="snd-wave">+</i><span><b>${chime.ownName() ? "Другой файл" : "Свой звук"}</b><small>Первые 3 секунды${plus.active() ? "" : " · Plus"}</small></span></button>`;
  const theirs = now => `${tile("", "Обычный", "У каждого свой", !now)}${chime.voices.map(v => tile(v.id, v.name, "", now === v.id)).join("")}`;

  const paint = () => {
    if (!root?.isConnected) return;
    const my = chime.settings();
    root.innerHTML = `<h1>Звуки</h1><div class="sub">Слышно, когда тебе пишут, зовут в комнату или добавляют в друзья</div>
      <div class="settings-list snd-set">
        <label class="row-set"><span><b>Звук уведомлений</b><small>Играет, даже если плеер свернут</small></span><span class="switch"><input type="checkbox" data-snd-on ${my.on ? "checked" : ""}><i></i></span></label>
        <label class="row-set"><span><b>Громкость</b><small>Подстраивается под громкость музыки</small></span><span class="snd-level"><input type="range" min="10" max="200" step="5" value="${Math.round(my.level * 100)}" style="--p:${(my.level * 100 - 10) / 1.9}%" data-snd-level aria-label="Громкость уведомлений"><em>${Math.round(my.level * 100)}%</em></span></label>
        <label class="row-set"><span><b>Звуки друзей</b><small>Если друг с Plus выбрал свой звук, ты услышишь его</small></span><span class="switch"><input type="checkbox" data-snd-theirs ${my.theirs ? "checked" : ""}><i></i></span></label>
      </div>
      <div class="snd-head"><div class="seg"><button class="${whose === "mine" ? "active" : ""}" data-whose="mine">Слышу я</button><button class="${whose === "theirs" ? "active" : ""}" data-whose="theirs">Слышат друзья ${plus.active() ? "" : plus.tag}</button></div>
        <p class="hint">${whose === "mine" ? "Нажми, чтобы послушать и выбрать." : "С этим звуком к друзьям приходят твои сообщения и приглашения."}</p></div>
      <div class="snds ${my.on || whose === "theirs" ? "" : "off"}">${whose === "mine" ? mine(my.voice) : theirs(chosen())}</div>`;
  };

  const pick = async id => {
    chime.play(id || "crystal", "message");
    if (whose === "mine") {
      if (!chime.open(id)) { plus.need("sounds"); return; }
      chime.set({ voice: id });
      return;
    }
    if (!Crystal.account) { toast("Сначала войди в аккаунт"); return; }
    if (!plus.need("sounds")) return;
    try {
      await people.choose({ voice: id });
      paint();
    } catch (e) {
      toast(people.explain(e));
    }
  };

  document.addEventListener("click", e => {
    if (!here() || !root?.contains(e.target)) return;
    const on = name => e.target.closest(`[data-${name}]`);
    if (on("whose")) { whose = on("whose").dataset.whose; paint(); return; }
    if (on("own")) {
      if (!plus.need("sounds")) return;
      chooser.value = "";
      chooser.click();
      return;
    }
    const voice = on("voice");
    if (voice) pick(voice.dataset.voice);
  });
  document.addEventListener("change", e => {
    if (e.target === chooser && chooser.files[0]) { takeFile(chooser.files[0]); return; }
    if (!here()) return;
    if (e.target.matches("[data-snd-on]")) { chime.set({ on: e.target.checked }); if (e.target.checked) chime.play(chime.settings().voice); }
    if (e.target.matches("[data-snd-theirs]")) chime.set({ theirs: e.target.checked });
    if (e.target.matches("[data-snd-level]")) chime.play(chime.settings().voice);
  });
  document.addEventListener("input", e => {
    if (!here() || !e.target.matches("[data-snd-level]")) return;
    const level = +e.target.value;
    e.target.style.setProperty("--p", `${(level - 10) / 1.9}%`);
    e.target.nextElementSibling.textContent = level + "%";
    chime.set({ level: level / 100 }, true);
  });

  const takeFile = async file => {
    if (file.size > HEAVY) { toast("Файл слишком большой, возьми до 12 МБ"); return; }
    try {
      await chime.take(file);
      chime.play("own");
      toast("Готово, теперь это твой звук");
    } catch (e) {
      toast(TROUBLES[e.message] || "Этот файл не открылся, попробуй mp3, wav или ogg");
    }
  };

  registry.pages.set(PAGE, { title: "Звуки", hidden: true, render: el => { root = document.createElement("div"); root.className = "sounds-page"; el.append(root); paint(); } });
  ui.addCommand({ title: "Звуки уведомлений", hint: "Сообщения и приглашения", run: () => ui.navigate("page", PAGE) });
  ["chime", "plus", "profile"].forEach(name => events.on(name, () => { if (here()) paint(); }));

  plus.addFeature({
    id: "sounds",
    title: "Свой звук",
    text: "Двенадцать звуков уведомлений или твой файл. И фирменный звук, с которым твои сообщения приходят к друзьям.",
    picture: () => `<span class="plus-waves">${["harp", "bass", "bits"].map(id => wave(id)).join("")}</span>`,
    open: () => ui.navigate("page", PAGE)
  });
})();
