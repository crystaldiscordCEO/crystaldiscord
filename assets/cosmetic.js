(() => {
  if (window.top !== window || window.__crystalCosmetic) return;
  window.__crystalCosmetic = 1;
  const hub = window.chrome && window.chrome.webview;
  if (!hub || !hub.postMessage) return;
  const seenClass = new Set();
  const seenId = new Set();
  let classes = [];
  let ids = [];
  let timer = 0;
  let first = true;
  const send = () => {
    timer = 0;
    if (!classes.length && !ids.length && !first) return;
    hub.postMessage({ crystalCosmetic: 1, first, classes, ids });
    first = false;
    classes = [];
    ids = [];
  };
  const note = el => {
    const id = el.id;
    if (id && typeof id === "string" && !seenId.has(id)) { seenId.add(id); ids.push(id); }
    const list = el.classList;
    if (list) for (const name of list) if (!seenClass.has(name)) { seenClass.add(name); classes.push(name); }
  };
  const scan = node => {
    if (node.nodeType !== 1) return;
    note(node);
    if (node.firstElementChild) for (const el of node.querySelectorAll("[id],[class]")) note(el);
  };
  const later = () => { if (!timer) timer = setTimeout(send, 150); };
  const start = () => {
    scan(document.documentElement);
    send();
    new MutationObserver(records => {
      for (const record of records) {
        if (record.type === "attributes") note(record.target);
        else for (const node of record.addedNodes) scan(node);
      }
      if (classes.length || ids.length) later();
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "id"] });
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
