"use strict";

(() => {
  const { store, registry, events, ui, lib, icons } = Crystal;
  const { esc, toast } = ui;
  const SIZE = 400;
  const PLUS = '<svg viewBox="0 0 24 24"><path d="M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z"/></svg>';
  const CAMERA = '<svg viewBox="0 0 24 24"><path d="M9 4h6l1.5 2.5H21V20H3V6.5h4.5zm3 4.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zm0 2a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z"/></svg>';

  let saved = store.get("playlists", []);
  const objects = new Map();

  const persist = () => {
    saved = saved.map(p => ({ ...p, tracks: (objects.get(p.id) || []).map(lib.packTrack) }));
    if (!store.set("playlists", saved)) toast("Не хватает места, плейлист пропадет после перезапуска");
  };

  const squareImage = (file, { size: most = SIZE, type = "image/webp" } = {}) => new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const size = Math.min(most, side);
      const c = document.createElement("canvas");
      c.width = c.height = size;
      c.getContext("2d").drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL(type, 0.84));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("image")); };
    img.src = url;
  });

  const register = p => {
    if (!objects.has(p.id)) objects.set(p.id, p.tracks.map(t => lib.makeTrack({ ...t, remote: true })));
    registry.playlists.set(p.id, {
      id: p.id,
      name: p.name,
      art: p.art || "",
      icon: p.art || p.tracks.length ? null : icons.note,
      color: lib.coverFor(p.id).css,
      tracks: () => objects.get(p.id) || [],
      edit: patch => {
        Object.assign(p, patch);
        saved = saved.map(x => x.id === p.id ? { ...x, ...patch } : x);
        persist();
        sync(p.id);
      },
      add: t => {
        objects.get(p.id).push(lib.makeTrack({ ...lib.packTrack(t), remote: true }));
        persist();
        sync(p.id);
      },
      remove: (t, at) => Crystal.drop.out(t, at, () => objects.get(p.id), next => {
        objects.set(p.id, next);
        persist();
        sync(p.id);
      }),
      onDelete: () => {
        saved = saved.filter(x => x.id !== p.id);
        objects.delete(p.id);
        registry.playlists.delete(p.id);
        persist();
        toast(`Плейлист «${p.name}» удален`);
      }
    });
  };

  const sync = id => {
    const p = saved.find(x => x.id === id);
    if (p) register(p);
    ui.render();
  };

  const create = (name, art, first) => {
    const p = { id: "my_" + Date.now().toString(36), name, art, tracks: first ? [lib.packTrack(first)] : [] };
    saved.push(p);
    register(p);
    persist();
    return p.id;
  };

  const editor = ({ id = null, track = null } = {}) => {
    const entry = id ? registry.playlists.get(id) : null;
    const shown = id ? lib.playlists().find(p => p.id === id) : null;
    let art = entry?.art || "";
    const modal = document.createElement("div");
    modal.className = "modal";
    modal.innerHTML = `<form class="modal-card glass pl-edit" role="dialog" aria-modal="true" aria-label="${entry ? "Изменить плейлист" : "Новый плейлист"}">
      <button type="button" class="pl-photo" data-photo title="Выбрать картинку"><i></i><span>${CAMERA}Выбрать аватарку</span></button>
      <div class="pl-fields"><h2>${entry ? "Изменить плейлист" : "Новый плейлист"}</h2>
        <input class="field" maxlength="80" placeholder="Название плейлиста" value="${esc(entry?.name || "")}" aria-label="Название плейлиста">
        <button type="button" class="pl-noart" data-noart>Убрать аватарку</button>
        ${entry || track ? "" : `<button type="button" class="pl-noart" data-smart>Собрать по условиям ${Crystal.plus.tag}</button>`}
        <div class="pl-buttons"><button type="button" class="btn ghost" data-x>Отмена</button><button class="btn">${entry ? "Сохранить" : "Создать"}</button></div></div>
      <input type="file" accept="image/*" hidden></form>`;
    document.body.appendChild(modal);
    const form = modal.querySelector("form");
    const input = modal.querySelector(".field");
    const file = modal.querySelector("[type=file]");
    const paint = () => {
      const auto = shown && !entry.art ? shown.coverCss : lib.coverFor(id || "new").css;
      modal.querySelector(".pl-photo i").style.background = art ? lib.artCss(art) : auto;
      modal.querySelector(".pl-photo").classList.toggle("has", !!art);
      modal.querySelector("[data-noart]").hidden = !art;
    };
    const take = f => squareImage(f).then(data => { art = data; paint(); }).catch(() => toast("Не получилось открыть картинку"));
    const close = () => { modal.remove(); document.removeEventListener("keydown", onKey, true); };
    const onKey = e => { if (e.code === "Escape") { e.stopPropagation(); e.preventDefault(); close(); } };
    document.addEventListener("keydown", onKey, true);
    file.onchange = () => { if (file.files[0]) take(file.files[0]); file.value = ""; };
    modal.addEventListener("click", e => {
      if (e.target === modal || e.target.closest("[data-x]")) close();
      else if (e.target.closest("[data-photo]")) file.click();
      else if (e.target.closest("[data-smart]")) { close(); Crystal.smart.editor(); }
      else if (e.target.closest("[data-noart]")) { art = ""; paint(); }
    });
    form.onsubmit = e => {
      e.preventDefault();
      const name = input.value.trim() || entry?.name || Crystal.lang.say(`Мой плейлист ${saved.length + 1}`);
      close();
      if (entry) {
        entry.edit({ name, art });
        toast("Плейлист сохранен");
        return;
      }
      const made = create(name, art, track);
      if (track) { ui.render(); toast(`Добавлено в «${name}»`); }
      else ui.navigate("playlist", made);
    };
    paint();
    input.focus();
    input.select();
  };

  const chooser = (anchor, track) => {
    const lists = [...registry.playlists.values()].filter(p => p.add);
    const items = [{ label: "Новый плейлист", hint: "+", run: () => editor({ track }) }, ...lists.map(p => {
      const inside = p.tracks().find(t => lib.sameTrack(t, track));
      return {
        label: p.name,
        own: true,
        hint: inside ? "✓" : "",
        active: !!inside,
        run: () => {
          if (inside) { Crystal.drop.song(p.id, inside); return; }
          p.add(track);
          toast(`Добавлено в «${p.name}»`);
        }
      };
    }), ...(Crystal.showcase?.offer(track) || []), ...(Crystal.uploads?.offer(track, anchor) || [])];
    ui.popover(anchor, items, "В плейлист");
  };

  events.on("matched", t => {
    let touched = false;
    objects.forEach(list => list.forEach(x => {
      if (x === t) touched = true;
      else if (x.id === t.id) { Object.assign(x, lib.packTrack(t)); touched = true; }
    }));
    if (touched) persist();
  });

  events.on("restored", keys => {
    if (!keys.has("playlists")) return;
    const next = store.get("playlists", []);
    const left = new Set(next.map(p => p.id));
    saved.filter(p => !left.has(p.id)).forEach(p => { objects.delete(p.id); registry.playlists.delete(p.id); });
    saved = next;
    saved.forEach(p => { objects.set(p.id, lib.reuse(p.tracks, objects.get(p.id) || [], { remote: true })); register(p); });
  });

  saved.forEach(register);
  ui.addCommand({ title: "Создать плейлист", run: () => editor() });
  const keep = (name, art, tracks) => {
    const p = { id: "my_" + Date.now().toString(36), name, art, tracks: tracks.map(lib.packTrack) };
    saved.push(p);
    register(p);
    persist();
    toast(`Плейлист «${name}» сохранен, треков: ${tracks.length}`);
    ui.render();
  };

  Crystal.myPlaylists = { editor, chooser, keep, squareImage, PLUS };
})();
