"use strict";

(() => {
  const ios = window.webkit?.messageHandlers?.crystal;
  const android = window.CrystalAndroid;
  if (!ios && !android) return;

  const waiting = new Map();
  const listeners = new Set();
  let turn = 0;

  if (android) {
    android.onmessage = e => {
      const { id, value, error } = JSON.parse(e.data);
      const job = waiting.get(id);
      if (!job) return;
      waiting.delete(id);
      error ? job.reject(new Error(error)) : job.resolve(value);
    };
  }

  const call = (cmd, args = {}) => {
    if (ios) return ios.postMessage({ cmd, args });
    return new Promise((resolve, reject) => {
      const id = ++turn;
      waiting.set(id, { resolve, reject });
      android.postMessage(JSON.stringify({ id, cmd, args }));
    });
  };

  const toBase64 = bytes => {
    let text = "";
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(text);
  };

  const KNOWN = {
    net_fetch: ({ req }) => call("fetch", req),
    save_file: (bytes, { headers }) => call("save", { name: headers.name, data: toBase64(bytes) }),
    device_name: () => call("device")
  };

  window.CrystalShell = {
    platform: ios ? "ios" : "android",
    away: false,
    call,
    on(fn) { listeners.add(fn); },
    emit(name, value) {
      if (name === "hidden" || name === "shown") this.away = name === "hidden";
      listeners.forEach(fn => fn(name, value));
    }
  };

  window.__TAURI__ = {
    core: {
      invoke: (cmd, args, options) => KNOWN[cmd]?.(args, options) ?? Promise.reject(new Error(`${cmd} is not available here`))
    }
  };
})();
