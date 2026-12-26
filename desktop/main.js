'use strict';

const { app, screen, Menu, Tray, BrowserWindow, ipcMain, powerMonitor, dialog, nativeTheme } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { createPanel, makeIcon } = require('./window');
const { monitor } = require('./monitor');
const { placement, displayFor, preferences } = require('./layout');
const { displayMode } = require('./display-mode');
const { brightnessMenu } = require('./brightness');
const { createPetSettingsWindow } = require('./pet-settings-window');
const { listPetCatalog } = require('./pet-catalog');
const { DEFAULT_PET_CONFIG, normalizePetConfig } = require('./pet-config');

const check = process.argv.includes('--self-test');
if (check) app.disableHardwareAcceleration();
const checkDir = path.resolve(path.dirname(process.execPath), '..', 'checks');
const userData = check ? path.join(checkDir, 'profile') : path.join(app.getPath('appData'), 'AI-Status-Panel');
fs.mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);
app.setAppUserModelId('local.ai-status-panel');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
const prefsFile = path.join(userData, 'window.json');
const petPrefsFile = path.join(userData, 'pet.json');
const petCatalog = listPetCatalog();
const petIds = petCatalog.map(item => item.id);
let win, tray, collector, prefs, mode, menu;
let settingsWin, petConfig;
let repositionTimer;
let quitting = false;

const themeLabels = { light: '白天', dark: '黑夜', system: '随系统' };
const themeColors = { light: '#e9e9e1', dark: '#191b18' };
function selectedTheme() { return ['light', 'dark', 'system'].includes(prefs?.theme) ? prefs.theme : 'system'; }
function syncTheme() {
  if (!win || win.isDestroyed()) return;
  win.setBackgroundColor(themeColors[nativeTheme.shouldUseDarkColors ? 'dark' : 'light']);
  win.webContents.send('panel:theme', { mode: selectedTheme(), dark: nativeTheme.shouldUseDarkColors });
}
function applyTheme(theme) {
  prefs.theme = theme;
  nativeTheme.themeSource = theme;
  syncTheme();
}

function loadPreferences() {
  try { return preferences(JSON.parse(fs.readFileSync(prefsFile, 'utf8'))); }
  catch { return preferences(); }
}
function loadPetConfig() {
  try { return normalizePetConfig(JSON.parse(fs.readFileSync(petPrefsFile, 'utf8')), petIds); }
  catch { return normalizePetConfig(DEFAULT_PET_CONFIG, petIds); }
}
function persistPetConfig() {
  try { fs.writeFileSync(petPrefsFile, JSON.stringify(petConfig, null, 2), 'utf8'); }
  catch { /* The panel also works with a read-only profile. */ }
}
function persist() {
  if (menu) menu.getMenuItemById('fullscreen').checked = mode.fullscreen();
  try { fs.writeFileSync(prefsFile, JSON.stringify(preferences(prefs)), 'utf8'); }
  catch { /* The panel also works with a read-only profile. */ }
}
function delayedPlacement() {
  clearTimeout(repositionTimer);
  repositionTimer = setTimeout(() => mode.place(), 180);
}
function show() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.showInactive();
}
function trayMenu() {
  const toggle = (label, key, action) => ({ label, type: 'checkbox', checked: prefs[key],
    click(item) {
      prefs[key] = item.checked;
      action();
      mode.save();
    } });
  return Menu.buildFromTemplate([
    { label: '显示状态屏', click: show },
    { label: '桌宠设置', click: () => showPetSettings() },
    { id: 'fullscreen', label: '全屏显示 (F11)', type: 'checkbox', checked: mode.fullscreen(), click: mode.toggle },
    { id: 'theme-menu', label: '显示主题', submenu: ['light', 'dark', 'system'].map(theme => ({
      id: 'theme-' + theme, label: themeLabels[theme], type: 'radio',
      checked: selectedTheme() === theme,
      click() {
        applyTheme(theme);
        persist();
      }
    })) },
    brightnessMenu(Menu, detail => {
      if (!quitting && win && !win.isDestroyed()) {
        dialog.showMessageBox(win, { type: 'warning', title: '微雪屏亮度', message: '未能调节亮度',
          detail, buttons: ['知道了'] });
      }
    }),
    { label: '移回主屏', click() { show(); mode.place(true); } },
    { type: 'separator' },
    toggle('窗口置顶', 'pinned', mode.pin),
    toggle('匿名显示', 'anonymous', () => collector.configure()),
    { type: 'separator' },
    { label: '退出状态屏', click: () => app.quit() }
  ]);
}

async function showPetSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = await createPetSettingsWindow();
  settingsWin.on('closed', () => { settingsWin = null; });
}

ipcMain.handle('pet-settings:load', () => ({
  config: petConfig || normalizePetConfig(DEFAULT_PET_CONFIG, petIds),
  defaults: normalizePetConfig(DEFAULT_PET_CONFIG, petIds),
  catalog: petCatalog
}));
ipcMain.handle('pet-settings:save', (_event, data) => {
  petConfig = normalizePetConfig(data, petIds);
  persistPetConfig();
  collector?.configurePet(petConfig);
  return petConfig;
});
ipcMain.on('pet-settings:close', event => BrowserWindow.fromWebContents(event.sender)?.close());

async function start() {
  Menu.setApplicationMenu(null);
  if (check) {
    await require('./self-check').verify(checkDir);
    return app.exit(0);
  }
  prefs = loadPreferences();
  petConfig = loadPetConfig();
  nativeTheme.themeSource = selectedTheme();
  nativeTheme.on('updated', syncTheme);
  const display = displayFor(screen.getAllDisplays(), screen.getPrimaryDisplay(), prefs);
  win = await createPanel(placement(display.workArea, prefs), prefs);
  syncTheme();
  mode = displayMode(win, screen, prefs, persist);
  win.webContents.on('before-input-event', mode.onInput);
  win.on('moved', delayedPlacement);
  win.on('restore', delayedPlacement);
  win.on('close', mode.save);
  win.on('closed', () => { win = null; app.quit(); });
  screen.on('display-removed', delayedPlacement);
  screen.on('display-metrics-changed', delayedPlacement);
  powerMonitor.on('resume', () => { delayedPlacement(); collector?.configure(); });
  win.webContents.on('render-process-gone', () => {
    if (!quitting && win && !win.isDestroyed()) win.reload();
  });
  collector = monitor(prefs, frame => {
    if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame()) return;
    win.webContents.send('panel:frame', frame);
  }, petConfig);
  tray = new Tray(makeIcon());
  tray.setToolTip('AI 状态屏');
  menu = trayMenu();
  tray.setContextMenu(menu);
  win.webContents.on('context-menu', () => menu.popup({ window: win }));
  tray.on('click', show);
  show();
  // The initial height can be clamped to the primary display's work area
  // until Windows has placed the new window on the taller panel.
  mode.place();
}

if (!check && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', show);
  app.on('before-quit', () => {
    if (quitting) return;
    quitting = true;
    clearTimeout(repositionTimer);
    collector?.close();
    tray?.destroy();
  });
  app.whenReady().then(start).catch(error => {
    if (check) {
      const message = String(error?.stack || error).replaceAll(__dirname, '<app>').slice(0, 900);
      fs.writeFileSync(path.join(checkDir, 'failure.txt'), message);
    }
    app.exit(1);
  });
}
