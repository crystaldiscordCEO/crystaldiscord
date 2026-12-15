"use strict";
const box = document.getElementById("box");
const send = (cmd, rest = {}) => window.ipc.postMessage(JSON.stringify({ cmd, ...rest }));
let kind = "";

function make(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
}

function item(text, run, props = {}) {
  const button = make("button", { className: "item", ...props }, make("span", { textContent: text }));
  button.onclick = () => { send("popupClose"); run(); };
  return button;
}

const VIEWS = {
  suggestions({ options, picked }) {
    return options.map((option, i) => {
      const row = make("div", { className: "item" + (i === picked ? " picked" : "") },
        make("span", { textContent: option.title || option.url }),
        make("small", { textContent: option.note || option.url.replace(/^https?:\/\/(www\.)?/, "") }));
      row.onmousedown = e => {
        e.preventDefault();
        send(e.ctrlKey ? "ask" : "go", { text: option.text || option.url });
        send("popupClose");
      };
      return row;
    });
  },
  models({ services, current, open }) {
    const rows = services.map(([id, name]) => {
      const row = item(name, () => send("model", { id }));
      if (id === current) {
        row.classList.add("picked");
        row.append(make("small", { textContent: "выбрана" }));
      }
      return row;
    });
    return [make("p", { className: "title", textContent: "ИИ-модель" }), ...rows, make("hr"),
      item(open ? "Закрыть панель" : "Открыть панель", () => send("ai"))];
  },
  extensions({ list, note, windows }) {
    const draft = box.querySelector("input[type=text]");
    const link = make("input", { type: "text", className: "text", placeholder: "Ссылка из магазина Chrome", value: draft ? draft.value : "" });
    const add = make("button", { className: "plain", textContent: "Установить" });
    const install = () => { if (link.value.trim()) { send("extensionAdd", { link: link.value }); link.value = ""; } };
    add.onclick = install;
    link.onkeydown = e => { if (e.key === "Enter") install(); };
    const rows = list.map(e => {
      const check = make("input", { type: "checkbox", checked: e.enabled, title: e.enabled ? "Выключить" : "Включить" });
      check.onchange = () => send("extensionSwitch", { id: e.id, on: check.checked });
      const remove = make("button", { className: "plain", textContent: "Удалить" });
      remove.onclick = () => {
        if (remove.dataset.sure) send("extensionRemove", { id: e.id });
        else { remove.dataset.sure = 1; remove.textContent = "Точно?"; }
      };
      const open = make("button", { className: "plain", textContent: "Открыть", hidden: !e.page || !e.enabled });
      open.onclick = () => { send("popupClose"); send("extensionOpen", { id: e.id }); };
      return make("div", { className: "extension" }, check, make("span", { textContent: e.name }), open, remove);
    });
    const folder = make("button", { className: "item", textContent: "Загрузить из папки" });
    folder.onclick = () => { send("popupClose"); send("extensionFolder"); };
    return [
      make("p", { className: "title", textContent: "Расширения" }),
      ...(rows.length ? rows : [make("p", { className: "hint", textContent: windows ? "Расширений пока нет." : "Расширения работают только в Windows." })]),
      note ? make("p", { className: "hint note", textContent: note }) : null,
      make("hr"),
      make("div", { className: "filter" }, link, add),
      folder,
    ];
  },
  tab({ id, pinned, muted, awake, internal }) {
    return [
      item(pinned ? "Открепить" : "Закрепить", () => send("pin", { id })),
      item("Дублировать", () => send("duplicate", { id })),
      internal ? null : item(muted ? "Включить звук" : "Выключить звук", () => send("mute", { id })),
      internal ? null : item(awake ? "Разрешить сон" : "Не усыплять", () => send("awake", { id })),
      make("hr"),
      item("Закрыть остальные", () => send("closeOthers", { id })),
      item("Закрыть", () => send("close", { id })),
    ];
  },
};

window.popup = {
  show(next) {
    kind = next.kind;
    document.documentElement.classList.toggle("dark", next.data.dark);
    box.className = kind;
    box.replaceChildren(...VIEWS[kind](next.data).filter(Boolean));
    send("popupSize", { h: Math.ceil(box.getBoundingClientRect().height) });
  },
};

addEventListener("blur", () => { if (kind !== "suggestions") send("popupClose"); });
addEventListener("contextmenu", e => { if (e.target.tagName !== "INPUT") e.preventDefault(); });
addEventListener("keydown", e => {
  if (e.key === "Escape") { send("popupClose"); send("focusPage"); }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const all = [...box.querySelectorAll("button, input")].filter(n => !n.hidden);
    const at = all.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : -1);
    e.preventDefault();
    all[(at + all.length) % all.length].focus();
  }
});
send("popupReady");
