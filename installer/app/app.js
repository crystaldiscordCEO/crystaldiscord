'use strict';
const TEXT = {
  ru: {
    title: 'Куда поставить мод?', sub: 'Выбери Discord и нажми кнопку. Во время установки он закроется и откроется снова.',
    install: 'Установить', update: 'Обновить мод', none: 'Выбери хотя бы один Discord', launch: 'Открыть Discord после установки',
    empty: 'Discord не найден. Установи его с discord.com или укажи папку, где он стоит.', folder: 'Указать папку Discord', removeLink: 'Удалить мод',
    clean: 'без мода', has: 'мод стоит', broken: 'мод слетел после обновления Discord', running: 'запущен', checking: 'Проверяю версию…', ready: (v) => 'Версия ' + v, offline: (v) => 'Нет интернета, поставлю версию ' + v,
    working: 'Устанавливаю', workingSub: 'Обычно это занимает меньше минуты.', removing: 'Удаляю мод',
    steps: { download: 'Скачиваю мод', files: 'Проверяю и копирую файлы', connect: 'Подключаю к Discord', remove: 'Отключаю от Discord' },
    done: 'Готово', doneSub: (v) => 'CrystalDiscord ' + v + ' установлен.', menu: 'Как открыть меню мода', menuText: 'Нажми на кристалл вверху окна Discord или', repair: 'Если мод пропадёт', repairText: 'Discord иногда стирает мод при обновлении. Запусти этот файл ещё раз.',
    removeTitle: 'Удалить мод', removeSub: 'Мод отключится от выбранных Discord. Сам Discord останется.', removeData: 'Удалить и мои настройки, темы, плагины', remove: 'Удалить', back: 'Назад', restore: 'Вернуть оригинальный файл Discord из копии', removed: 'Мод удалён', removedSub: 'Discord снова обычный.', close: 'Закрыть',
    failed: 'Не всё получилось', retry: 'Попробовать снова',
    errors: { 'not-found': 'Discord не найден. Возможно, его удалили или переместили.', 'write-failed': 'Windows не даёт изменить файл Discord. Закрой Discord полностью, в том числе в трее, и попробуй снова.', 'no-backup': 'Копии оригинального файла нет.', 'copy-failed': 'Не получилось скопировать файлы мода. Проверь, есть ли место на диске.', 'data-kept': 'Мод удалён, но часть настроек осталась: закрой Discord и удали папку %APPDATA%\\CrystalDiscord.', 'bad-folder': 'В этой папке нет Discord. Нужна папка, где лежат папки app-…' },
  },
  en: {
    title: 'Where to install the mod?', sub: 'Pick a Discord and press the button. It will close and open again during the installation.',
    install: 'Install', update: 'Update the mod', none: 'Pick at least one Discord', launch: 'Open Discord after installing',
    empty: 'Discord was not found. Install it from discord.com or choose the folder it is in.', folder: 'Choose the Discord folder', removeLink: 'Remove the mod',
    clean: 'no mod', has: 'mod installed', broken: 'mod lost after a Discord update', running: 'running', checking: 'Checking the version…', ready: (v) => 'Version ' + v, offline: (v) => 'No internet, will install version ' + v,
    working: 'Installing', workingSub: 'It usually takes less than a minute.', removing: 'Removing the mod',
    steps: { download: 'Downloading the mod', files: 'Checking and copying files', connect: 'Connecting to Discord', remove: 'Disconnecting from Discord' },
    done: 'Done', doneSub: (v) => 'CrystalDiscord ' + v + ' is installed.', menu: 'How to open the mod menu', menuText: 'Click the crystal at the top of the Discord window or press', repair: 'If the mod disappears', repairText: 'Discord sometimes removes the mod when it updates. Run this file again.',
    removeTitle: 'Remove the mod', removeSub: 'The mod will disconnect from the selected Discords. Discord itself stays.', removeData: 'Also delete my settings, themes and plugins', remove: 'Remove', back: 'Back', restore: 'Restore the original Discord file from the backup', removed: 'The mod is removed', removedSub: 'Discord is back to normal.', close: 'Close',
    failed: 'Something did not work', retry: 'Try again',
    errors: { 'not-found': 'Discord was not found. It may have been removed or moved.', 'write-failed': 'Windows does not allow changing the Discord file. Close Discord completely, including the tray, and try again.', 'no-backup': 'There is no backup of the original file.', 'copy-failed': 'Could not copy the mod files. Check that there is free disk space.', 'data-kept': 'The mod is removed, but some settings stayed: close Discord and delete the %APPDATA%\\CrystalDiscord folder.', 'bad-folder': 'There is no Discord in this folder. Choose the one that contains app-… folders.' },
  },
};
const CHECK = 'M3 8.5l3.2 3.2L13 4.8';
const screen = document.getElementById('screen');
const state = { lang: navigator.language.startsWith('ru') || navigator.language.startsWith('uk') || navigator.language.startsWith('be') ? 'ru' : 'en', view: 'home', clients: [], picked: new Set(), launch: true, wipe: false, original: false, latest: null, steps: [], step: '', outcome: null, notice: '' };
const t = () => TEXT[state.lang];

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'disabled') node.disabled = value;
    else node.setAttribute(key, value);
  }
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}
function tick() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  line.setAttribute('d', CHECK);
  svg.append(line);
  return svg;
}
const option = (text, key) => el('button', { class: 'option', role: 'switch', 'aria-checked': String(state[key]), onclick: () => { state[key] = !state[key]; draw(); } }, el('span', { class: 'switch' }), text);
const errorText = (code) => t().errors[String(code).split(' ')[0]] || String(code);

function clientCard(client) {
  const status = [client.installed ? t().has : client.lost ? t().broken : t().clean, client.running ? t().running : ''].filter(Boolean).join(', ');
  const picked = state.picked.has(client.key);
  const flip = () => { if (picked) state.picked.delete(client.key); else state.picked.add(client.key); draw(); };
  return el('button', { class: 'client', role: 'checkbox', 'aria-checked': String(picked), onclick: flip }, el('span', { class: 'mark' }, tick()), el('div', {}, el('b', {}, client.name), el('small', client.installed ? { class: 'ok' } : {}, status)));
}

function homeView() {
  const chosen = state.clients.filter((c) => state.picked.has(c.key));
  const label = !chosen.length ? t().none : chosen.every((c) => c.installed) ? t().update : t().install;
  return [
    el('h2', {}, t().title), el('p', { class: 'sub' }, state.notice || t().sub),
    state.clients.length ? el('div', { class: 'list' }, state.clients.map(clientCard)) : el('div', { class: 'empty' }, t().empty),
    state.clients.length > 0 && option(t().launch, 'launch'),
    el('button', { class: 'go', disabled: !chosen.length, onclick: install }, label),
    el('div', { class: 'links' }, el('button', { class: 'link', onclick: addFolder }, t().folder), state.clients.some((c) => c.installed) && el('button', { class: 'link', onclick: () => open('remove') }, t().removeLink)),
  ];
}
function removeView() {
  const list = state.clients.filter((c) => c.installed);
  const chosen = list.filter((c) => state.picked.has(c.key));
  return [
    el('h2', {}, t().removeTitle), el('p', { class: 'sub' }, t().removeSub),
    el('div', { class: 'list' }, list.map(clientCard)),
    option(t().removeData, 'wipe'),
    chosen.some((c) => c.backup) && option(t().restore, 'original'),
    el('button', { class: 'go danger', disabled: !chosen.length, onclick: () => remove(chosen) }, t().remove),
    el('div', { class: 'links' }, el('button', { class: 'link', onclick: () => open('home') }, t().back)),
  ];
}
function workView() {
  const now = state.steps.indexOf(state.step);
  return [
    el('h2', {}, state.steps[0] === 'remove' ? t().removing : t().working), el('p', { class: 'sub' }, t().workingSub),
    el('ul', { class: 'steps', 'aria-live': 'polite' }, state.steps.map((id, i) => el('li', { class: i < now ? 'done' : i === now ? 'now' : '' }, el('i', {}, tick()), t().steps[id]))),
  ];
}
function resultView() {
  const { kind, version, results } = state.outcome;
  const failed = results.filter((r) => !r.ok);
  if (failed.length) return [
    el('h2', {}, t().failed), el('p', { class: 'sub' }, ''),
    el('div', { class: 'tips' }, failed.map((r) => el('div', { class: 'tip bad' }, el('b', {}, r.name), el('span', {}, errorText(r.msg))))),
    el('button', { class: 'go', onclick: () => refresh().then(() => open(kind === 'remove' ? 'remove' : 'home')) }, t().retry),
  ];
  if (kind === 'remove') return [el('h2', {}, t().removed), el('p', { class: 'sub' }, t().removedSub), el('div', { class: 'tips' }), el('button', { class: 'go', onclick: () => api.close() }, t().close)];
  return [
    el('h2', {}, t().done), el('p', { class: 'sub' }, t().doneSub(version)),
    el('div', { class: 'tips' },
      el('div', { class: 'tip' }, el('b', {}, t().menu), el('span', {}, t().menuText + ' ', el('kbd', {}, 'Ctrl + Shift + E'))),
      el('div', { class: 'tip' }, el('b', {}, t().repair), el('span', {}, t().repairText))),
    el('button', { class: 'go', onclick: () => api.close() }, t().close),
  ];
}

const VIEWS = { home: homeView, remove: removeView, work: workView, result: resultView };
function draw() {
  document.documentElement.lang = state.lang;
  for (const button of document.querySelectorAll('[data-lang]')) button.classList.toggle('on', button.dataset.lang === state.lang);
  document.getElementById('version').textContent = !state.latest ? t().checking : state.latest.ok ? t().ready(state.latest.version) : t().offline(state.latest.version);
  const focused = [...screen.querySelectorAll('button')].indexOf(document.activeElement);
  screen.replaceChildren(...VIEWS[state.view]().filter(Boolean));
  if (focused >= 0) screen.querySelectorAll('button')[focused]?.focus({ preventScroll: true });
}
function open(view) { state.view = view; state.notice = ''; draw(); }

async function refresh() {
  state.clients = await api.list();
  const known = new Set(state.clients.map((c) => c.key));
  state.picked = new Set([...state.picked].filter((key) => known.has(key)));
  if (!state.picked.size && state.clients[0]) state.picked.add(state.clients[0].key);
}
async function run(kind, steps, work) {
  Object.assign(state, { steps, step: steps[0] });
  open('work');
  try { state.outcome = { kind, version: '', ...(await work()) }; }
  catch (e) { state.outcome = { kind, results: [{ name: 'CrystalDiscord', ok: false, msg: e.message }] }; }
  open('result');
}
const install = () => run('install', ['download', 'files', 'connect'], () => api.install([...state.picked], { launch: state.launch }));
const remove = (clients) => run('remove', ['remove'], async () => {
  const keys = clients.map((c) => c.key);
  if (state.original) await api.restore(clients.filter((c) => c.backup).map((c) => c.key));
  return api.uninstall(keys, { removeData: state.wipe });
});
async function addFolder() {
  const r = await api.addCustom(t().folder);
  if (r.canceled) return;
  await refresh();
  state.notice = r.ok ? '' : errorText(r.error);
  draw();
}

api.onStep((step) => { if (state.steps.includes(step)) { state.step = step; draw(); } });
document.getElementById('min').onclick = () => api.minimize();
document.getElementById('close').onclick = () => api.close();
for (const button of document.querySelectorAll('[data-lang]')) button.onclick = () => { state.lang = button.dataset.lang; draw(); };
draw();
refresh().then(draw);
api.latest().then((r) => { state.latest = r; draw(); });
