(() => {
  const tauri = window.__TAURI__;
  const call = tauri?.core?.invoke;
  if (!call || !tauri.app) return;
  const { store, ui } = Crystal;
  const btn = document.getElementById("updateBtn");
  const label = btn.querySelector("span");
  const PERIOD = 15 * 60 * 1000;
  const FOCUS_GAP = 60 * 1000;
  const LAST = /Linux/.test(navigator.userAgent) ? "Устанавливаю" : "Перезапускаю";
  let version = "";
  let offer = null;
  let last = 0;
  let busy = false;
  let checking = null;

  const paint = (text, part = 0) => {
    label.textContent = text;
    btn.style.setProperty("--part", part);
  };

  const hint = () => {
    btn.title = offer ? `Crystalfy ${offer.version}${offer.notes && Crystal.lang.code === "ru" ? "\n" + offer.notes : ""}` : `У тебя Crystalfy ${version}. Нажми, чтобы проверить, есть ли новая версия`;
  };

  const check = () => checking ||= call("update_check").then(found => {
    last = Date.now();
    offer = found;
    btn.classList.toggle("fresh", !!offer);
    if (!busy) paint(offer ? `Обновить до ${offer.version}` : "Обновить");
    hint();
    return offer;
  }).finally(() => { checking = null; });

  const quiet = () => { if (!busy) check().catch(e => { console.warn("update", e); setTimeout(quiet, 60 * 1000); }); };
  const onFocus = () => { if (Date.now() - last > FOCUS_GAP) quiet(); };

  const update = async () => {
    if (busy) return;
    busy = true;
    btn.classList.add("busy");
    paint("Проверяю");
    try {
      if (!await check()) {
        ui.toast(`У тебя последняя версия${version ? " " + version : ""}`);
        return;
      }
      await install();
    } catch (e) {
      console.warn("update", e);
      ui.toast(`Не получилось обновить: ${e?.message || e}`);
    } finally {
      busy = false;
      btn.classList.remove("busy");
      paint(offer ? `Обновить до ${offer.version}` : "Обновить");
    }
  };

  const install = async () => {
    paint("Скачиваю 0%");
    const off = await tauri.event.listen("update-progress", e => {
      paint(e.payload < 1 ? `Скачиваю ${Math.floor(e.payload * 100)}%` : LAST, e.payload);
    });
    try { await call("update_install"); } finally { off(); }
  };

  btn.addEventListener("click", update);

  tauri.app.getVersion().then(now => {
    version = now;
    hint();
    const before = store.get("appVersion", "");
    if (before && before !== version && !Crystal.news.show(version, before)) ui.toast(`Crystalfy обновлен до ${version}`);
    store.set("appVersion", version);
  });

  ui.addCommand({ title: "Проверить обновления", hint: "Crystalfy", run: update });
  addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) onFocus(); });
  tauri.event.listen("tauri://focus", onFocus);
  setTimeout(quiet, 1500);
  setInterval(quiet, PERIOD);
})();
