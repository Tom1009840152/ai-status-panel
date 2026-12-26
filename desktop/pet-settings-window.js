'use strict';

const { BrowserWindow } = require('electron');
const path = require('node:path');

async function createPetSettingsWindow() {
  const win = new BrowserWindow({
    width: 760, height: 860, minWidth: 620, minHeight: 620,
    show: false, title: '桌宠设置', backgroundColor: '#191b18',
    webPreferences: {
      preload: path.join(__dirname, 'settings-preload.js'),
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      webSecurity: true, spellcheck: false, devTools: false
    }
  });
  win.removeMenu();
  await win.loadFile(path.join(__dirname, 'settings.html'));
  win.show();
  return win;
}

module.exports = { createPetSettingsWindow };
