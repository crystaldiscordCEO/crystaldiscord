'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  list: () => ipcRenderer.invoke('list'),
  latest: () => ipcRenderer.invoke('latest'),
  install: (keys, opts) => ipcRenderer.invoke('install', keys, opts),
  uninstall: (keys, opts) => ipcRenderer.invoke('uninstall', keys, opts),
  restore: (keys) => ipcRenderer.invoke('restore', keys),
  addCustom: (title) => ipcRenderer.invoke('add-custom', title),
  onStep: (fn) => ipcRenderer.on('step', (_e, step, name) => fn(step, name)),
  minimize: () => ipcRenderer.send('win:min'),
  close: () => ipcRenderer.send('win:close'),
});
