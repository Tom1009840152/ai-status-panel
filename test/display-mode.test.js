'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { displayMode, pinWindow } = require('../desktop/display-mode');
const { placement, preferences, displayFor } = require('../desktop/layout');

function display(id, x, width, height) {
  const bounds = { x, y: 0, width, height };
  return { id, bounds, workArea: { ...bounds, height: height - 40 } };
}

function setup(saved = {}) {
  const main = display(1, 0, 1920, 1080);
  const panel = display(3, 1920, 400, 1280);
  const displays = [main, panel, display(2, 2320, 1920, 1080)];
  const prefs = preferences({ x: 1934, y: 20, ...saved });
  const screen = {
    getPrimaryDisplay: () => main, getAllDisplays: () => displays,
    getDisplayMatching: bounds => displayFor(displays, main, bounds)
  };
  const win = {
    bounds: placement(displayFor(displays, main, prefs).workArea, prefs),
    isDestroyed: () => false, isMinimized: () => false,
    isFullScreen() { return !!this.full; },
    getBounds() { return this.bounds; },
    isAlwaysOnTop() { return this.pinned; },
    setBounds(b) { this.bounds = b; },
    setMovable(movable) { this.movable = movable; },
    setAlwaysOnTop(pinned, level) { this.pinned = pinned; this.level = level; },
    setFullScreen(value) {
      this.full = value;
      if (value) {
        this.restoreBounds = this.bounds;
        this.bounds = screen.getDisplayMatching(this.bounds).bounds;
      } else this.bounds = this.restoreBounds;
    },
    close() { this.closed = true; }
  };
  const mode = displayMode(win, screen, prefs, () => { win.saved = preferences(prefs); });
  function press(key, isAutoRepeat = false) {
    let handled = false;
    mode.onInput({ preventDefault() { handled = true; } }, { type: 'keyDown', key, isAutoRepeat });
    return handled;
  }
  return { mode, win, main, panel, displays, press, prefs };
}

test('F11 铺满当前屏，延迟的移动事件和重复按键不会重设原来的窗口位置', () => {
  const { win, panel, mode, press } = setup();
  const original = win.bounds;
  assert.equal(press('F5'), false);
  assert.equal(press('F11'), true);
  mode.place();
  press('F11', true);
  assert.deepEqual(win.bounds, panel.bounds);
  assert.equal(win.movable, false);
  assert.equal(win.level, 'pop-up-menu');
  assert.equal(win.saved.fullscreenDisplayId, panel.id);
  assert.deepEqual([win.saved.x, win.saved.y], [original.x, original.y]);
  press('Escape');
  press('Escape', true);
  assert.deepEqual(win.bounds, original);
  assert.ok(win.movable && !win.closed && !mode.fullscreen());
  assert.equal(win.saved.fullscreenDisplayId, undefined);
  press('Escape');
  assert.ok(win.closed);
});

test('重启用显示器 ID 还原全屏，屏幕换位或改变尺寸时重新适配该屏', () => {
  const { win, displays, mode } = setup({ fullscreenDisplayId: 3, x: 12, y: 15, pinned: false });
  mode.place();
  assert.deepEqual(win.bounds, displays[1].bounds);
  assert.equal(win.pinned, false);
  displays[1] = display(3, -320, 320, 1024);
  mode.place();
  assert.deepEqual(win.bounds, displays[1].bounds);
  mode.toggle();
  assert.equal(win.pinned, false);
  assert.equal(win.full, false);
  assert.ok(win.bounds.x < 0 && win.bounds.x + win.bounds.width <= 0);
});

test('拔掉副屏、启动时找不到副屏或选择移回主屏，均退出全屏', () => {
  for (const reason of ['unplug', 'startup', 'move']) {
    const { win, mode, displays, main } = setup({ fullscreenDisplayId: 3 });
    if (reason !== 'startup') mode.place();
    if (reason !== 'move') displays.splice(1, 1);
    mode.place(reason === 'move');
    assert.equal(win.isFullScreen(), false);
    assert.deepEqual(win.bounds, placement(main.workArea));
    assert.equal(win.saved.fullscreenDisplayId, undefined);
    assert.ok(win.movable);
  }
});

test('全屏偏好允许有效的数值 ID，忽略异常值', () => {
  for (const id of [-1, '3', null, 0.5, Infinity]) {
    assert.equal(preferences({ fullscreenDisplayId: id }).fullscreenDisplayId, undefined);
  }
  assert.equal(preferences({ fullscreenDisplayId: 0 }).fullscreenDisplayId, 0);
});

test('任务栏降级导致普通窗口丢失置顶时恢复置顶，关闭置顶时不干预', () => {
  const levels = [];
  const win = {
    setAlwaysOnTop(pinned, level) { levels.push([pinned, level]); },
    isAlwaysOnTop() { return false; }
  };
  pinWindow(win, true);
  pinWindow(win, false);
  assert.deepEqual(levels, [[true, 'floating'], [true, 'pop-up-menu'], [false, 'floating']]);
});
