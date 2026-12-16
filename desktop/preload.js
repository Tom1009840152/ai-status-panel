'use strict';

const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('panel', {
  listen(callback) {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('panel:frame', (_event, frame) => callback(frame));
  }
});
