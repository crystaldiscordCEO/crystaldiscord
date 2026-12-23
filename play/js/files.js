"use strict";

Crystal.files = {
  async save(name, blob) {
    const native = window.__TAURI__?.core;
    if (native) {
      const path = await native.invoke("save_file", new Uint8Array(await blob.arrayBuffer()), { headers: { name } });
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
