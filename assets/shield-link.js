(() => {
  "use strict";
  const hub = window.chrome && window.chrome.webview;
  if (!hub || window.top !== window) return;
  const post = hub.postMessage.bind(hub);
  const tell = document.dispatchEvent.bind(document);
  const Letter = CustomEvent;
  const { parse, stringify } = JSON;
  document.addEventListener("KEY", event => { post({ crystalShield: parse(event.detail) }); });
  hub.addEventListener("message", ({ data }) => {
    if (data && data.crystalShield) tell(new Letter("KEY?", { detail: stringify(data.crystalShield) }));
  });
})();
