(() => {
  const tauri = window.__TAURI__;
  if (!tauri?.window) return;
  const win = tauri.window.getCurrentWindow();
  const bar = document.getElementById("titlebar");
  document.body.classList.add("native");
  bar.hidden = false;
  bar.addEventListener("click", e => {
    const b = e.target.closest("[data-win]");
    if (!b) return;
    if (b.dataset.win === "min") win.minimize();
    else if (b.dataset.win === "max") win.toggleMaximize();
    else win.close();
  });
  const sync = async () => document.body.classList.toggle("maximized", await win.isMaximized());
  win.onResized(sync);
  sync();
  const openUrl = url => tauri.opener?.openUrl(url);
  window.open = url => {
    if (/^https?:\/\//.test(String(url))) openUrl(String(url));
    return null;
  };
  document.addEventListener("click", e => {
    const a = e.target.closest("a[href]");
    if (!a || !/^https?:\/\//.test(a.href) || a.closest(".yt-card")) return;
    e.preventDefault();
    openUrl(a.href);
  });
  document.addEventListener("contextmenu", e => {
    if (!e.target.closest("input, textarea, [contenteditable]")) e.preventDefault();
  });
  document.addEventListener("keydown", e => {
    if (e.key === "F5" || (e.ctrlKey && e.key.toLowerCase() === "r")) e.preventDefault();
  });
})();
