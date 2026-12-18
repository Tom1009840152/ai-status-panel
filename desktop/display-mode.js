'use strict';

const { placement } = require('./layout');

function pinWindow(win, pinned, fullscreen = false) {
  win.setAlwaysOnTop(pinned, fullscreen ? 'pop-up-menu' : 'floating');
  // Electron places a floating window behind the taskbar. If Windows has
  // lowered that taskbar for a fullscreen app, this can also clear topmost.
  if (pinned && !fullscreen && !win.isAlwaysOnTop()) win.setAlwaysOnTop(true, 'pop-up-menu');
}

// Keep the last windowed position while the native window covers a whole
// display. Windows can send "moved" events for both entry and exit.
function displayMode(win, screen, prefs, persist) {
  const fullscreen = () => prefs.fullscreenDisplayId !== undefined;
  const target = () => screen.getAllDisplays().find(d => d.id === prefs.fullscreenDisplayId);
  const current = () => screen.getDisplayMatching(win.getBounds());

  function save() {
    if (win.isDestroyed() || win.isMinimized()) return;
    if (!fullscreen()) {
      const { x, y } = win.getBounds();
      Object.assign(prefs, { x, y });
    }
    persist();
  }

  function pin() {
    // A pinned status panel stays above this display's taskbar even when
    // the user is working on another screen.
    pinWindow(win, prefs.pinned, fullscreen());
  }

  function position(display, point) {
    const bounds = win.getBounds();
    const next = placement(display.workArea, point);
    if (Object.keys(next).some(k => next[k] !== bounds[k])) win.setBounds(next);
  }

  function enter(display) {
    const { x, y } = win.getBounds();
    Object.assign(prefs, { x, y, fullscreenDisplayId: display.id });
    win.setMovable(false);
    win.setFullScreen(true);
    pin();
    save();
  }

  function leave(display, point) {
    if (win.isFullScreen()) win.setFullScreen(false);
    delete prefs.fullscreenDisplayId;
    win.setMovable(true);
    pin();
    position(display, point);
    save();
  }

  function toggle() {
    if (win.isMinimized()) win.restore();
    if (fullscreen()) leave(target() || screen.getPrimaryDisplay(), prefs);
    else enter(current());
  }

  function place(primary = false) {
    if (win.isDestroyed() || win.isMinimized()) return;
    if (primary) return leave(screen.getPrimaryDisplay(), null);
    if (fullscreen()) {
      const display = target();
      if (!display) return leave(screen.getPrimaryDisplay(), null);
      const bounds = win.getBounds();
      if (win.isFullScreen() && Object.keys(display.bounds).every(k => bounds[k] === display.bounds[k])) return;
      // The target changed DPI, position or orientation, or this is startup.
      if (win.isFullScreen()) win.setFullScreen(false);
      position(display, prefs);
      return enter(display);
    }
    position(current(), win.getBounds());
    save();
  }

  function onInput(event, input) {
    if (input.type !== 'keyDown' || !['F11', 'Escape'].includes(input.key)) return;
    event.preventDefault();
    if (input.isAutoRepeat) return;
    if (input.key === 'Escape' && !fullscreen()) win.close();
    else toggle();
  }

  return { fullscreen, toggle, place, pin, save, onInput };
}

module.exports = { displayMode, pinWindow };
