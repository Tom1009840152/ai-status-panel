'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petSettings', {
  load: () => ipcRenderer.invoke('pet-settings:load'),
  save: config => ipcRenderer.invoke('pet-settings:save', config),
  close: () => ipcRenderer.send('pet-settings:close')
});
