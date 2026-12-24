Crystal.plugin({
  id: "discord",
  name: "Статус в Discord",
  icon: "🎮",
  description: "Показывает в профиле Discord, что ты слушаешь: песню, артиста, обложку, строку текста прямо сейчас, полосу времени и площадку. Работает в приложении Crystalfy, когда Discord открыт",
  inspired: "Spotify в Discord",
  tags: ["Интерфейс"],
  desktop: true,
  defaultEnabled: true,
  start(api) {
    const { esc } = api.ui;
    const { plus } = Crystal;
    const native = window.__TAURI__?.core;
    const TEXT_LIMIT = 32;
    const web = url => (/^https:\/\//.test(url || "") ? url : null);
    const link = typed => {
      try {
        const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(typed) ? typed : "https://" + typed);
        return url.protocol === "https:" && url.hostname.includes(".") && url.href.length <= 256 ? url.href : null;
      } catch { return null; }
    };
    const SITE = web(window.CRYSTALFY_CONFIG?.siteUrl);
    const ICONS = "https://raw.githubusercontent.com/crystaldiscordCEO/crystalfy/main/discord-assets/";
    const WITH_ICON = ["soundcloud", "youtube", "audius", "deezer"];
    const GAP = 4500;
    let timer = 0;
    let idle = 0;
    let last = "";
    let sentAt = 0;
    let lastPos = 0;
    let line = "";
    let start = 0;

    const ownId = () => api.storage.get("appId", "").trim();
    const appId = () => ownId() || window.CRYSTALFY_CONFIG?.discordAppId || "";
    const flag = name => api.storage.get(name, true);
    const button = () => (plus.active() ? { text: api.storage.get("joinText", "") || null, url: web(api.storage.get("joinUrl", "")) } : { text: null, url: null });

    const push = presence => {
      const body = JSON.stringify(presence);
      if (body === last || !native) return;
      last = body;
      sentAt = Date.now();
      native.invoke("discord_update", { presence }).catch(() => {});
    };

    const build = () => {
      const t = api.player.playing();
      if (!t || !appId() || !flag("enabled")) return null;
      const paused = api.audio.paused;
      const dur = api.audio.duration || t.duration || 0;
      const began = Date.now() - api.audio.currentTime * 1000;
      if (Math.abs(began - start) > 1500) start = Math.round(began / 1000) * 1000;
      const key = t.provider || t.source;
      const mine = button();
      return {
        appId: appId(),
        title: t.title || Crystal.lang.say("Без названия"),
        artist: t.artist || Crystal.lang.say("Неизвестный артист"),
        line: flag("showLyrics") && !paused && line && line !== "♪" ? line : null,
        source: Crystal.lang.say(Crystal.ui.sourceName(t)),
        sourceArt: WITH_ICON.includes(key) ? `${ICONS}${key}.png` : null,
        paused,
        english: Crystal.lang.code === "en",
        art: web(t.art),
        link: flag("showLink") ? web(t.link) : null,
        join: flag("showJoin") ? mine.url || SITE : null,
        joinText: mine.text,
        startMs: paused || !dur ? null : start,
        endMs: paused || !dur ? null : start + Math.round(dur) * 1000
      };
    };

    const sync = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = 0;
        clearTimeout(idle);
        const p = build();
        push(p);
        if (p?.paused) idle = setTimeout(() => push(null), 5 * 60 * 1000);
      }, Math.max(300, GAP - (Date.now() - sentAt)));
    };

    api.on("trackchange", () => { line = ""; sync(); });
    ["play", "pause", "ended", "matched", "plus"].forEach(name => api.on(name, sync));
    ["enabled", "showLyrics", "showJoin", "showLink", "joinText", "joinUrl"].forEach(name => api.storage.watch(name, sync));
    api.on("lyric", text => { line = text; sync(); });
    api.on("time", now => {
      if (Math.abs(now - lastPos) > 3) sync();
      lastPos = now;
    });
    api.onDispose(() => {
      clearTimeout(timer);
      clearTimeout(idle);
      if (native) native.invoke("discord_update", { presence: null }).catch(() => {});
    });
    sync();

    const STATE = {
      online: "Подключено: статус виден в твоем профиле Discord",
      offline: "Не вижу Discord. Открой приложение Discord на этом компьютере, версия в браузере не подойдет",
      idle: "Включи трек, и статус появится в профиле"
    };

    this.settings = el => {
      const toggle = (key, text) => `<label class="row-toggle"><span>${text}</span><span class="switch"><input type="checkbox" data-flag="${key}" ${flag(key) ? "checked" : ""}><i></i></span></label>`;
      el.innerHTML = `<div class="hint" data-state role="status">${native ? "" : "Статус работает только в установленном приложении Crystalfy, в браузере Discord его не видит."}</div>
        ${toggle("enabled", "Показывать, что я слушаю")}
        ${toggle("showLyrics", "Строка текста прямо сейчас")}
        ${toggle("showJoin", "Кнопка «Присоединиться» на сайт Crystal")}
        ${toggle("showLink", "Кнопка «Открыть трек» для друзей")}
        <div class="own-button"><b>Своя кнопка ${plus.tag}</b>
          <div class="hint">Вместо «Присоединиться» друзья увидят твой текст, а нажатие откроет твою ссылку</div>
          <input class="field" data-k="joinText" maxlength="${TEXT_LIMIT}" placeholder="Текст, например: Мой канал" aria-label="Текст кнопки" value="${esc(api.storage.get("joinText", ""))}">
          <div class="key-field"><input class="field" data-k="joinUrl" inputmode="url" placeholder="Ссылка: https://t.me/…" aria-label="Ссылка кнопки" value="${esc(api.storage.get("joinUrl", ""))}"><button class="btn ghost" data-own>Сохранить</button></div></div>
        <div class="key-field"><input class="field" data-k="appId" inputmode="numeric" placeholder="Свой Application ID, если хочешь другое имя" value="${esc(ownId())}"><button class="btn ghost" data-id>Сохранить</button></div>
        <div class="hint">${window.CRYSTALFY_CONFIG?.discordAppId ? "Поле можно не трогать, статус работает и без него." : 'Нужен один раз: открой <a href="https://discord.com/developers/applications" target="_blank" rel="noopener">discord.com/developers/applications</a>, нажми New Application, назови Crystalfy и вставь Application ID сюда.'}</div>`;
      const info = el.querySelector("[data-state]");
      const check = async () => {
        if (!native || !info.isConnected) return;
        const now = await native.invoke("discord_state").catch(() => "idle");
        info.textContent = !appId() ? "Осталось вставить Application ID" : !flag("enabled") ? "Статус выключен" : STATE[now] || STATE.idle;
        setTimeout(check, 2000);
      };
      setTimeout(check);
      el.querySelector("[data-own]").onclick = () => {
        if (!plus.need("discord")) return;
        const text = el.querySelector('[data-k="joinText"]').value.trim();
        const typed = el.querySelector('[data-k="joinUrl"]').value.trim();
        const url = typed && link(typed);
        if (new TextEncoder().encode(text).length > TEXT_LIMIT) { api.ui.toast("Слишком длинно: Discord пропускает 16 русских букв или 32 английские"); return; }
        if (typed && !url) { api.ui.toast("Нужна ссылка, которая начинается с https://"); return; }
        api.storage.set("joinText", text);
        api.storage.set("joinUrl", url);
        sync();
        api.ui.toast(text || url ? "Сохранил, друзья уже видят твою кнопку" : "Вернул обычную кнопку");
      };
      el.querySelector("[data-id]").onclick = () => {
        const v = el.querySelector('[data-k="appId"]').value.replace(/\D/g, "");
        api.storage.set("appId", v);
        sync();
        api.ui.toast(v ? "Сохранил. Включи трек и посмотри в профиль Discord" : "Свой Application ID убран");
      };
      el.querySelectorAll("[data-flag]").forEach(box => {
        box.onchange = () => { api.storage.set(box.dataset.flag, box.checked); sync(); };
      });
    };
  }
});

Crystal.plus.addFeature({
  id: "discord",
  title: "Своя кнопка в Discord",
  text: "Твой текст и твоя ссылка в статусе: канал, сервер или страница вместо «Присоединиться».",
  picture: () => '<span class="plus-discord"><img src="assets/scenes/chrome.webp" alt=""><span><i></i><i></i><i></i></span><em>Мой канал</em></span>',
  open: () => Crystal.plugins.open("discord")
});
