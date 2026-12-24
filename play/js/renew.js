"use strict";

(() => {
  const { store, ui, news, knock, phone, version } = Crystal;
  if (!phone.platform || phone.safari && !navigator.standalone) return;
  const shell = window.CrystalShell;
  const PERIOD = 30 * 60000;
  const SOON = 4000;
  const GUIDE = "https://crystalapps.org/music.html#ipa";
  const ICON = '<svg viewBox="0 0 24 24"><path d="M12 3v10.2l3.6-3.6L17 11l-5 5-5-5 1.4-1.4 3.6 3.6V3zM5 18h14v2H5z"/></svg>';
  let last = 0;
  let named = version;

  const greet = () => {
    const before = store.get("appVersion", "");
    if (before && before !== version && !news.show(version, before)) ui.toast(`Crystalfy обновлен до ${version}`);
    store.set("appVersion", version);
  };

  const look = async () => {
    if (Date.now() - last < PERIOD) return;
    last = Date.now();
    const found = await shell.call("fresh").catch(() => null);
    if (!found || found.version === named) return;
    named = found.version;
    knock.show({
      key: "renew",
      icon: ICON,
      title: `Вышла Crystalfy ${found.version}`,
      text: found.file ? "Ее нужно поставить с компьютера" : "Уже скачана, перезапуск займет пару секунд",
      yes: found.file ? "Как поставить" : "Перезапустить",
      run: () => (found.file ? shell.call("open", { url: GUIDE }) : shell.call("renew")).catch(e => console.warn("renew", e))
    });
  };

  document.addEventListener("DOMContentLoaded", greet);
  if (shell?.platform !== "ios") return;
  document.addEventListener("DOMContentLoaded", () => {
    shell.call("ready").catch(() => {});
    setTimeout(look, SOON);
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) look(); });
})();
