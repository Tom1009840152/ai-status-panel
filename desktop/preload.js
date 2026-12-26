'use strict';

const { contextBridge, ipcRenderer } = require('electron');
ipcRenderer.on('panel:fullscreen', (_event, active) => {
  document.documentElement.classList.toggle('fullscreen', active === true);
});
ipcRenderer.on('panel:theme', (_event, theme) => {
  const dark = theme?.dark === true;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
});
contextBridge.exposeInMainWorld('panel', {
  listen(callback) {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('panel:frame', (_event, frame) => callback(frame));
  }
});
