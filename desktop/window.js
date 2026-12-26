'use strict';

const { BrowserWindow, nativeImage, nativeTheme } = require('electron');
const path = require('node:path');
const { pinWindow } = require('./display-mode');

function makeIcon() {
  // Opaque pixel icon for the Windows notification area on light and dark taskbars.
  const image = Buffer.alloc(32 * 32 * 4);
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const i = (y * 32 + x) * 4;
    const u = Math.floor(x / 2), v = Math.floor(y / 2) - 3;
    const ink = v >= 0 && v < 10 &&
      ((u >= 2 && u < 14 && v < 8) || v === 4 || v === 5 || [3, 5, 10, 12].includes(u)) &&
      !([4, 11].includes(u) && (v === 2 || v === 3));
    const border = Math.min(x, y, 31 - x, 31 - y) < 1;
    const color = ink || border ? [24, 26, 24, 255] : [225, 233, 233, 255];
    image.set(color, i);
  }
  return nativeImage.createFromBitmap(image, { width: 32, height: 32 });
}

async function createPanel(bounds, prefs, test = false) {
  const win = new BrowserWindow({
    ...bounds, show: false, frame: false, resizable: false, maximizable: false, fullscreenable: true,
    thickFrame: false, alwaysOnTop: prefs.pinned,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#191b18' : '#e9e9e1',
    icon: makeIcon(), title: 'AI 状态屏', skipTaskbar: test,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'), partition: 'ink-readonly', offscreen: test,
      sandbox: true, webSecurity: true, contextIsolation: true, nodeIntegration: false,
      backgroundThrottling: false, spellcheck: false, devTools: false, autoplayPolicy: 'document-user-activation-required'
    }
  });
  win.removeMenu();
  const wc = win.webContents;
  // Electron's native F11 mode does not change the page's CSS display-mode.
  win.on('enter-full-screen', () => wc.send('panel:fullscreen', true));
  win.on('leave-full-screen', () => wc.send('panel:fullscreen', false));
  wc.on('did-finish-load', () => wc.send('panel:fullscreen', win.isFullScreen()));
  wc.setAudioMuted(true);
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', event => event.preventDefault());
  wc.on('will-attach-webview', event => event.preventDefault());
  wc.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  wc.session.setPermissionCheckHandler(() => false);
  wc.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, callback) => callback({ cancel: true }));
  wc.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.control && input.key.toLowerCase() === 'q') win.close();
    if (input.control && ['+', '=', '-', '0', 'r', 'R'].includes(input.key)) event.preventDefault();
  });
  await win.loadFile(path.join(__dirname, 'panel.html'));
  if (prefs.pinned !== win.isAlwaysOnTop()) pinWindow(win, prefs.pinned);
  return win;
}

module.exports = { makeIcon, createPanel };
