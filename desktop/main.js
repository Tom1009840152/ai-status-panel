'use strict';

const { app, screen, Menu, Tray, powerMonitor } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { createPanel, makeIcon } = require('./window');
const { monitor } = require('./monitor');
const { placement, displayFor, preferences } = require('./layout');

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
let win, tray, collector, prefs;
let repositionTimer;
let quitting = false;

function loadPreferences() {
  try { return preferences(JSON.parse(fs.readFileSync(prefsFile, 'utf8'))); }
  catch { return preferences(); }
}
function save() {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  const { x, y } = win.getBounds();
  try { fs.writeFileSync(prefsFile, JSON.stringify(preferences({ ...prefs, x, y })), 'utf8'); }
  catch { /* The panel also works with a read-only profile. */ }
}
function place(primary = false) {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  const bounds = win.getBounds();
  const display = primary ? screen.getPrimaryDisplay() : screen.getDisplayMatching(bounds);
  const next = placement(display.workArea, primary ? null : bounds);
  if (Object.keys(next).some(k => next[k] !== bounds[k])) win.setBounds(next);
  save();
}
function delayedPlacement() {
  clearTimeout(repositionTimer);
  repositionTimer = setTimeout(() => place(), 180);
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
      save();
    } });
  return Menu.buildFromTemplate([
    { label: '显示状态屏', click: show },
    { label: '移回主屏', click() { show(); place(true); } },
    { type: 'separator' },
    toggle('窗口置顶', 'pinned', () => win.setAlwaysOnTop(prefs.pinned)),
    toggle('匿名显示', 'anonymous', () => collector.configure()),
    toggle('陶土橙桌宠', 'clay', () => collector.configure()),
    { type: 'separator' },
    { label: '退出状态屏', click: () => app.quit() }
  ]);
}

async function start() {
  Menu.setApplicationMenu(null);
  if (check) {
    await require('./self-check').verify(checkDir);
    return app.exit(0);
  }
  prefs = loadPreferences();
  const display = displayFor(screen.getAllDisplays(), screen.getPrimaryDisplay(), prefs);
  win = await createPanel(placement(display.workArea, prefs), prefs);
  win.on('moved', delayedPlacement);
  win.on('close', save);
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
  });
  tray = new Tray(makeIcon());
  tray.setToolTip('AI 状态屏');
  tray.setContextMenu(trayMenu());
  tray.on('click', show);
  show();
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
