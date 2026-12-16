'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { preferences, placement, displayFor } = require('../desktop/layout');
const { frame, unavailable, petMotion } = require('../desktop/frame');
const { Probe } = require('../src/probe');

const work = { x: 0, y: 0, width: 1920, height: 1032 };
const left = { x: -800, y: -100, width: 800, height: 1440 };
const primary = { workArea: work };
const other = { workArea: left };

test('主屏和外接竖屏保持 5:16，窗口不会越过任务栏', () => {
  assert.deepEqual(placement(work), { x: 1589, y: 12, width: 315, height: 1008 });
  assert.deepEqual(placement(left), { x: -416, y: -20, width: 400, height: 1280 });
  const saved = { x: -20, y: 1350 };
  assert.equal(displayFor([primary, other], primary, saved), primary);
  assert.deepEqual(placement(left, saved), { x: -400, y: 60, width: 400, height: 1280 });
  for (const area of [work, left, { x: 0, y: -768, width: 1366, height: 728 }]) {
    const pos = placement(area, { x: -3000, y: 4000 });
    assert.equal(pos.width * 16, pos.height * 5);
    assert.ok(pos.x >= area.x && pos.x + pos.width <= area.x + area.width);
    assert.ok(pos.y >= area.y && pos.y + pos.height <= area.y + area.height);
  }
});

test('拔掉外接屏可恢复位置，只保存坐标和明确的偏好开关', () => {
  const options = preferences({ pinned: false, anonymous: true, clay: true, x: -565, y: 88,
    title: 'private', tasks: [1, 2] });
  assert.deepEqual(options, { pinned: false, anonymous: true, clay: true, x: -565, y: 88 });
  assert.equal(displayFor([primary, other], primary, options), other);
  assert.equal(displayFor([primary], primary, options), primary);
  assert.deepEqual(preferences(null), { pinned: true, anonymous: false, clay: false });
  assert.deepEqual(preferences({ x: NaN, y: 10, anonymous: 'false' }), preferences());
});

const task = { key: 'F5A001', title: '整理日志', source: 'claude', status: 'input',
  startedAt: 100, statusAt: 200, project: '示例项目', body: 'SECRET_MESSAGE', path: 'ABSOLUTE_PATH' };
function create(tasks) {
  return frame({ at: 800, tasks, sources: { codex: { health: 'partial', private: 'DO_NOT_SEND' },
    claude: { health: 'ok' } } }, preferences());
}

function scene(previous, ...statuses) {
  const rows = statuses.map((status, i) => ({ key: String(i), status, startedAt: 100 + i }));
  return { rows, pet: petMotion(previous, rows) };
}

test('桌宠按预览中的八次任务变化切换，后续相同采样保持原动作', () => {
  let last;
  for (const [a, b, expected] of [
    ['running', 'ready', 'thinking'],
    ['running', 'running', 'confused'],
    ['running', 'approval', 'debugger'],
    ['running', 'running', 'building'],
    ['ready', 'running', 'typing'],
    ['ready', 'input', 'sleeping'],
    ['ready', 'running', 'typing'],
    ['ready', 'ready', 'sleeping']
  ]) {
    last = scene(last, a, b);
    assert.equal(last.pet, expected);
    const changedLabels = last.rows.toReversed().map(t => ({ ...t, title: '匿名', statusAt: 99 }));
    assert.equal(petMotion(last, changedLabels), expected);
  }
});

test('没有进行中任务就睡觉，等待授权或输入后单任务恢复也能唤醒', () => {
  const busy = scene(null, 'running');
  for (const state of ['ready', 'input', 'approval', 'unknown', 'failed', 'interrupted']) {
    assert.equal(scene(busy, state).pet, 'sleeping');
  }
  assert.equal(scene(busy).pet, 'sleeping');
  assert.equal(scene(null).pet, 'sleeping');
  assert.equal(scene(scene(busy, 'approval'), 'running').pet, 'building');
  assert.equal(scene(scene(busy, 'input'), 'running').pet, 'typing');
  assert.equal(scene(scene(busy, 'unknown'), 'running').pet, 'thinking');
});

test('所有页共同决定动作，查看清除、失败、任务消失都不冒充完成', () => {
  const page = Array(6).fill('ready');
  const seventh = scene(null, ...page, 'running');
  assert.equal(seventh.pet, 'thinking');
  const two = scene(seventh, ...page, 'running', 'running');
  assert.equal(two.pet, 'confused');
  assert.equal(scene(two, ...page, 'running', 'input').pet, 'debugger');
  assert.equal(scene(two, ...page, 'running', 'ready').pet, 'typing');
  assert.equal(scene(two, ...page, 'running', 'failed').pet, 'thinking');
  assert.equal(scene(two, ...page, 'running').pet, 'thinking');
  const typing = scene(scene(null, 'ready', 'input'), 'ready', 'running');
  assert.equal(petMotion(typing, [typing.rows[1]]), 'typing');
  assert.equal(petMotion(typing, [{ ...typing.rows[1], startedAt: 125 }]), 'thinking');
});

test('又有任务开始时左右看，一项先完成时即使还有多项并行也敲键盘，全部结束后睡觉', () => {
  const one = scene(null, 'running');
  const two = scene(one, 'running', 'running');
  assert.equal(two.pet, 'confused');
  const three = scene(two, 'running', 'running', 'running');
  const firstDone = scene(three, 'ready', 'running', 'running');
  assert.equal(firstDone.pet, 'typing');
  const more = scene(firstDone, 'ready', 'running', 'running', 'running');
  assert.equal(more.pet, 'confused');
  assert.equal(scene(more, 'ready', 'ready', 'ready', 'ready').pet, 'sleeping');
});

test('同一采样有多个变化时按恢复授权、恢复输入、等待、完成、启动的顺序选择', () => {
  const before = scene(null, 'approval', 'input', 'running', 'running');
  const after = ['running', 'running', 'approval', 'ready', 'running'];
  assert.equal(scene(before, ...after).pet, 'building');
  after[0] = 'approval';
  assert.equal(scene(before, ...after).pet, 'typing');
  after[1] = 'input';
  assert.equal(scene(before, ...after).pet, 'debugger');
  after[2] = 'running';
  assert.equal(scene(before, ...after).pet, 'typing');
});

test('传给窗口的字段受限，状态变化不打乱开始时间', () => {
  const ready = { ...task, startedAt: 20, title: '任务二', status: 'ready', key: '52AAFF' };
  const data = create([task, ready]);
  assert.deepEqual(data.rows.map(t => t.label), ['待查看', '待输入']);
  assert.deepEqual(data.rows.map(t => t.key), create([{ ...task, status: 'approval' }, ready]).rows.map(t => t.key));
  assert.equal(data.codex, 'partial');
  assert.equal(data.claude, 'ok');
  assert.doesNotMatch(JSON.stringify(data), /SECRET_MESSAGE|ABSOLUTE_PATH|DO_NOT_SEND/);
  assert.equal(create([{ ...task, status: 'not-a-status' }]).rows[0].label, '未知');
});

test('截断后可能相同的长标题保留各自短号', () => {
  const data = create([{ ...task, title: '检查前端页面适配暗色主题' },
    { ...task, key: 'AA1023', title: '检查前端页面适配浅色主题' }]);
  assert.deepEqual(data.rows.map(t => t.suffix).sort(), ['AA10', 'F5A0']);
  assert.equal(create([{ ...task, title: '同名任务 · E0BA' }]).rows[0].suffix, 'E0BA');
});

test('采集器中断时保留已有行，重复断开不重置计时或制造完成', () => {
  const source = create([task, { ...task, status: 'ready', key: 'F20001' }]);
  const first = unavailable(source, 1500, preferences());
  const second = unavailable(first, 4000, preferences());
  assert.equal(second.codex, 'unavailable');
  assert.equal(second.claude, 'unavailable');
  assert.deepEqual(second.rows.map(t => t.status), ['unknown', 'unknown']);
  assert.deepEqual(second.rows.map(t => t.statusAt), [1500, 1500]);
  assert.deepEqual(source.rows.map(t => t.status).sort(), ['input', 'ready']);
});

test('只有 Codex 的有效单周记录可在窗口显示无限，恢复 5 小时读数后移除标志', () => {
  const row = { fiveHour: null, weekly: 57, weeklyOnly: true };
  const data = { tasks: [], sources: { codex: {}, claude: {} }, quotas: { codex: row, claude: row } };
  const first = frame(data, preferences());
  assert.equal(first.quotas.codex.weeklyOnly, true);
  assert.equal(first.quotas.claude.weeklyOnly, undefined);
  assert.equal(unavailable(first, 20, preferences()).quotas.codex, null);
  row.fiveHour = 0;
  assert.deepEqual(frame(data, preferences()).quotas.codex, { fiveHour: 0, weekly: 57, stale: false });
});

test('额度只向窗口发送显示字段，断开后不显示旧值', () => {
  const quotas = { codex: { fiveHour: null, weekly: 58, stale: false, credits: 'PRIVATE' },
    claude: { fiveHour: 100, weekly: 0, stale: true, org: 'PRIVATE' }, other: 'PRIVATE' };
  const snapshot = { tasks: [], sources: { codex: {}, claude: {} }, quotas };
  const next = frame(snapshot, preferences());
  assert.deepEqual(next.quotas, { codex: { fiveHour: null, weekly: 58, stale: false },
    claude: { fiveHour: 100, weekly: 0, stale: true } });
  assert.doesNotMatch(JSON.stringify(next), /PRIVATE/);
  assert.deepEqual(unavailable(next, 5, preferences()).quotas, { codex: null, claude: null });
  quotas.codex = { fiveHour: -1, weekly: '100' };
  quotas.claude = { fiveHour: 1.5, weekly: 101 };
  assert.deepEqual(frame(snapshot, preferences()).quotas, { codex: null, claude: null });
});

test('切换匿名模式保持采集器实例、会话代号和未读证据', () => {
  const p = new Probe({ labels: true });
  const first = p.code('test');
  const state = { turn: { id: 'test', receipt: 'r1' } };
  p.sources.codex.tracked.set('test', state);
  for (const enabled of [false, true]) {
    p.setLabels(enabled);
    assert.equal(p.code('test'), first);
    assert.equal(p.sources.codex.tracked.get('test'), state);
    assert.equal(p.sources.codex.labels, enabled);
    assert.equal(p.sources.claude.labels, enabled);
  }
});
