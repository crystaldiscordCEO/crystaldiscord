"use strict";

Crystal.files = {
  plain(name) {
    if (/^[\w-][\w.-]{0,75}$/.test(name)) return name;
    return Crystal.phone.platform ? name.replace(/[^\w.-]+/g, "-").slice(-70).replace(/^[-.]+/, "") : "";
  },
  async save(name, blob) {
    const native = window.__TAURI__?.core;
    const plain = native && this.plain(name);
    if (plain) {
      const path = await native.invoke("save_file", new Uint8Array(await blob.arrayBuffer()), { headers: { name: plain } });
      Crystal.ui.toast(`Сохранил в ${Crystal.phone.platform === "ios" ? "Файлы" : "Загрузки"}: ${path.split(/[\\/]/).at(-1)}`);
      return;
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
};
