"use strict";

window.CRYSTALFY_LANG = (() => {
  const NAMES = { ru: "Русский", en: "English" };
  const RUSSIAN = /[а-яё]/i;
  const FOREIGN = /[а-яё\u2068]/i;
  const MARKED = /\u2068([^\u2069]*)\u2069/g;
  const NEAR = /^(ru|uk|be|kk|ky|uz|tg|tk|tt|az|hy|ka)\b/i;
  const PLACE = /\{([a-z])\}/gi;
  const EDGES = /^(?:\{[a-z]\}\s*)+|(?:\s*\{[a-z]\})+$/gi;
  const ICON_BEFORE = /^(?:\{[abc]\})+(?=\p{L})/u;
  const ICON_AFTER = /(\p{L})(?:\{[abc]\})+$/u;
  const TAIL = /^[,.;·]\s+/;
  const SEAMS = [" · ", ". ", ", ", ": ", "\n"];
  const SPOKEN = ["title", "placeholder", "aria-label", "alt", "label"];
  const WITH_WORDS = SPOKEN.map(name => `[${name}]`).join();
  const OWN = '[translate="no"]';
  const AS_IS = `${OWN}, textarea, script, style`;
  const NUMBER = "([\\d\\s.,:%+−-]*\\d[\\d\\s.,:%+−-]*?)";
  const KINDS = { n: NUMBER, m: NUMBER, e: "([^\\p{L}]+?)" };
  const MOST = 5000;

  const { language, userAgent, maxTouchPoints } = navigator;
  const phone = /Android|iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  const device = NEAR.test(language) ? "ru" : "en";
  const KEY = phone ? "cf.languageChoice" : "cf.language";
  const recall = key => { try { return localStorage.getItem(key); } catch { return null; } };
  const remember = code => { try { localStorage.setItem(KEY, JSON.stringify(code)); } catch {} };
  const forget = () => { try { localStorage.removeItem(KEY); } catch {} };
  const chosen = (recall(KEY) || "").replace(/"/g, "");
  const first = () => {
    if (phone) return device;
    if (recall("cf.appVersion")) return "ru";
    const site = recall("cd-lang");
    return NAMES[site] ? site : device;
  };
  const code = NAMES[chosen] ? chosen : first();
  if (!phone && code !== chosen) remember(code);
  const locale = code === "ru" ? "ru" : navigator.languages?.find(name => /^en/i.test(name)) || "en-GB";

  const words = new Map();
  const shapes = [];
  const heard = new Map();
  const said = new Set();
  const escaped = text => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

  const add = (from, to) => {
    if (!words.has(from)) words.set(from, to);
    if (TAIL.test(from)) add(from.replace(TAIL, ""), to.replace(TAIL, ""));
  };
  const shape = (from, to) => {
    const names = [];
    const own = new Set();
    const text = from.split(PLACE).map((part, i, all) => {
      if (i % 2 === 0) return escaped(part);
      names.push(part);
      if (part === part.toUpperCase() || all[i - 1].endsWith("«")) own.add(part);
      const mayBeEmpty = !all[i - 1] || i === all.length - 2 && !all[i + 1];
      return KINDS[part] || (mayBeEmpty ? "([\\s\\S]*?)" : "([\\s\\S]+?)");
    }).join("");
    shapes.push({ names, own, to, look: new RegExp(`^${text}$`, "u"), size: from.replace(PLACE, "").length });
  };
  const count = (forms, to) => {
    const [one, many] = to.split(" ");
    shapes.push({ look: new RegExp(`^${NUMBER} (?:${forms.replace(/ /g, "|")})$`), size: 0, put: ([, n]) => `${n} ${n.trim() === "1" ? one : many}` });
  };

  const fill = ({ names, own, to, put }, found) => put ? put(found) : to.replace(PLACE, (_, name) => {
    const text = found[names.indexOf(name) + 1];
    return own.has(name) ? text : tell(text);
  });
  const sentence = text => (words.has(`${text}.`) ? words.get(`${text}.`).replace(/\.$/, "") : tell(text));
  const joined = text => {
    for (const seam of SEAMS) {
      const parts = text.split(seam);
      const piece = (part, i) => (seam === ". " && i < parts.length - 1 ? sentence(part) : tell(part));
      const told = parts.length > 1 ? parts.map(piece) : parts;
      if (told.some((part, i) => part !== parts[i])) return told.join(seam);
    }
    return text;
  };
  const find = text => {
    if (words.has(text)) return words.get(text);
    for (const one of shapes) {
      const found = one.look.exec(text);
      if (found) return fill(one, found);
    }
    return joined(text);
  };
  const tell = text => {
    if (!RUSSIAN.test(text)) return text;
    if (!heard.has(text)) {
      if (heard.size > MOST) heard.clear();
      const [, before, core, after] = /^([ \n\t\r·]*)([\s\S]*?)([ \n\t\r·]*)$/.exec(text);
      const plain = core.replace(/[ \n\t\r]+/g, " ");
      const told = find(plain);
      heard.set(text, told === plain ? text : before + told + after);
    }
    return heard.get(text);
  };
  const say = text => {
    if (!words.size || !FOREIGN.test(text) || said.has(text)) return text;
    const names = [];
    const line = text.replace(MARKED, (_, name) => `\u2068${names.push(name) - 1}\u2069`);
    const told = tell(line).replace(MARKED, (_, i) => names[i]);
    if (said.size > MOST) said.clear();
    said.add(told);
    return told;
  };
  const own = name => (words.size ? `\u2068${name}\u2069` : name);

  const both = text => (words.size ? `${text} ${say(text)}` : text);

  const readText = node => {
    if (!FOREIGN.test(node.data) || node.parentElement?.closest(AS_IS)) return;
    const told = say(node.data);
    if (told !== node.data) node.data = told;
  };
  const readMark = (el, name) => {
    const text = el.getAttribute(name);
    if (!text || !FOREIGN.test(text) || el.closest(OWN)) return;
    const told = say(text);
    if (told !== text) el.setAttribute(name, told);
  };
  const read = node => {
    if (node.nodeType === 3) { readText(node); return; }
    if (node.nodeType !== 1) return;
    [node, ...node.querySelectorAll(WITH_WORDS)].forEach(el => SPOKEN.forEach(name => readMark(el, name)));
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) readText(walk.currentNode);
  };
  const hear = records => records.forEach(({ type, target, addedNodes, attributeName }) => {
    if (type === "childList") addedNodes.forEach(read);
    else if (type === "characterData") readText(target);
    else readMark(target, attributeName);
  });

  const watchers = [];
  const watch = root => {
    if (!words.size) return;
    const watcher = new MutationObserver(hear);
    watcher.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: SPOKEN });
    watchers.push(watcher);
    read(root);
  };
  const now = () => watchers.forEach(watcher => hear(watcher.takeRecords()));

  const learn = ({ phrases, counted }) => {
    const alone = text => text.replace(ICON_BEFORE, "").replace(ICON_AFTER, "$1");
    const all = Object.entries(phrases).map(pair => pair.map(alone));
    all.filter(([from]) => !from.includes("{")).forEach(([from, to]) => add(from, to));
    all.filter(([from]) => from.includes("{")).forEach(([from, to]) => {
      shape(from, to);
      if (TAIL.test(from)) shape(from.replace(TAIL, ""), to.replace(TAIL, ""));
      const bare = from.replace(EDGES, "");
      if (RUSSIAN.test(bare) && !bare.includes("{")) add(bare, to.replace(EDGES, ""));
    });
    Object.entries(counted).forEach(([forms, to]) => count(forms, to));
    shapes.sort((a, b) => b.size - a.size);
    watch(document.documentElement);
  };

  document.documentElement.lang = code;
  if (code === "en") document.write(`<script src="${document.currentScript.src.replace("lang.js", "english.js")}"><\/script>`);

  const set = next => {
    if (!NAMES[next] || next === code) return;
    if (phone && next === device) forget(); else remember(next);
    location.reload();
  };
  return { code, locale, names: NAMES, say, own, both, now, watch, learn, set };
})();
