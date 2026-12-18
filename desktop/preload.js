'use strict';

const { contextBridge, ipcRenderer } = require('electron');
ipcRenderer.on('panel:fullscreen', (_event, active) => {
  document.documentElement.classList.toggle('fullscreen', active === true);
});
contextBridge.exposeInMainWorld('panel', {
  listen(callback) {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('panel:frame', (_event, frame) => callback(frame));
  }
});
