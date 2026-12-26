'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { preferences, placement, displayFor } = require('../desktop/layout');
const { frame, unavailable, petDisplay } = require('../desktop/frame');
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
  assert.deepEqual(options, { pinned: false, anonymous: true, x: -565, y: 88 });
  assert.equal(displayFor([primary, other], primary, options), other);
  assert.equal(displayFor([primary], primary, options), primary);
  assert.deepEqual(preferences(null), { pinned: true, anonymous: false });
  assert.deepEqual(preferences({ x: NaN, y: 10, anonymous: 'false' }), preferences());
});

const task = { key: 'F5A001', title: '整理日志', source: 'claude', status: 'input',
  startedAt: 100, statusAt: 200, project: '示例项目', body: 'SECRET_MESSAGE', path: 'ABSOLUTE_PATH' };
function create(tasks) {
  return frame({ at: 800, tasks, sources: { codex: { health: 'partial', private: 'DO_NOT_SEND' },
    claude: { health: 'ok' } } });
}

function petTest(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const frames = [];
  const display = petDisplay(next => frames.push(next), {
    rotationMinutes: 5,
    base: {
      zero: ['sleeping'], one: ['working-streaming'], two: ['coding'],
      three: ['working-context-full'], four: ['working-typing'], fivePlus: ['working-overheated']
    },
    special: { approval: 'security', input: 'confused', completed: 'trophy', parallelStart: 'rocket' }
  });
  t.after(() => display.close());
  function scene(...statuses) {
    const rows = statuses.map((status, i) => ({ key: String(i), status, startedAt: 100 + i }));
    display.send({ rows, at: 800 });
    return display.last.pet;
  }
  return { display, frames, scene };
}

test('起飞和举杯各持续 15 秒，刷新与切换匿名显示不重置计时', t => {
  const { display, scene } = petTest(t);
  for (const [a, b, expected, after] of [
    ['running', 'ready', 'working-streaming'],
    ['running', 'running', 'rocket', 'coding'],
    ['running', 'approval', 'security'],
    ['running', 'running', 'coding'],
    ['ready', 'running', 'trophy', 'working-streaming'],
    ['ready', 'input', 'confused'],
    ['ready', 'running', 'working-streaming'],
    ['ready', 'ready', 'trophy', 'sleeping']
  ]) {
    assert.equal(scene(a, b), expected);
    const rows = display.last.rows.toReversed().map(row => ({ ...row, title: '匿名', statusAt: 99 }));
    t.mock.timers.tick(14_999);
    display.send({ rows, at: 900 });
    assert.equal(display.last.pet, expected);
    t.mock.timers.tick(1);
    assert.equal(display.last.pet, after || expected);
    assert.deepEqual(display.last.rows, rows);
    assert.equal(scene(a, b), after || expected);
  }
});

test('已有任务继续运行时才起飞，连续加入的新任务从最后一次开始计满 15 秒', t => {
  const { scene, display } = petTest(t);
  assert.equal(scene('running'), 'working-streaming');
  assert.equal(scene('running', 'running'), 'rocket');
  t.mock.timers.tick(10_000);
  assert.equal(scene('running', 'running', 'running'), 'rocket');
  t.mock.timers.tick(5000);
  assert.equal(display.last.pet, 'rocket');
  t.mock.timers.tick(9999);
  assert.equal(scene('running', 'running', 'running'), 'rocket');
  t.mock.timers.tick(1);
  assert.equal(display.last.pet, 'working-context-full');
  assert.equal(scene('running', 'running', 'running'), 'working-context-full');
  const rows = display.last.rows.slice();
  rows[1] = { ...rows[1], startedAt: 120 };
  display.send({ rows });
  assert.equal(display.last.pet, 'rocket');
});

test('启动、任务减少、状态恢复和授权后继续都不会误触发起飞', t => {
  const { scene } = petTest(t);
  assert.equal(scene('running', 'running', 'running'), 'working-context-full');
  assert.equal(scene('running', 'running'), 'coding');
  assert.equal(scene('running', 'unknown'), 'working-streaming');
  assert.equal(scene('running', 'running'), 'coding');
  assert.equal(scene('running', 'approval'), 'security');
  assert.equal(scene('running', 'running'), 'coding');
  assert.equal(scene('running', 'input'), 'confused');
  assert.equal(scene('running', 'running'), 'coding');
});

test('起飞中有任务完成立即改为举杯，原倒计时不能打断庆祝', t => {
  const { scene, display, frames } = petTest(t);
  scene('running');
  scene('running', 'running');
  t.mock.timers.tick(12_000);
  assert.equal(scene('ready', 'running', 'running'), 'trophy');
  t.mock.timers.tick(3000);
  assert.equal(display.last.pet, 'trophy');
  t.mock.timers.tick(11_999);
  assert.equal(display.last.pet, 'trophy');
  t.mock.timers.tick(1);
  assert.deepEqual(frames.map(f => f.pet), ['working-streaming', 'rocket', 'trophy', 'coding']);
});

test('起飞期间转为待输入或没有任务运行时，旧计时不会覆盖新动作', t => {
  const { scene, display, frames } = petTest(t);
  scene('running');
  scene('running', 'running');
  assert.equal(scene('running', 'input'), 'confused');
  t.mock.timers.tick(15_000);
  assert.equal(display.last.pet, 'confused');
  assert.equal(scene('running', 'input', 'running'), 'confused');
  assert.equal(scene(), 'sleeping');
  t.mock.timers.tick(15_000);
  assert.equal(display.last.pet, 'sleeping');
  assert.equal(frames.length, 5);
});

test('启动时已有的待查看、任务消失、失败和读取中断都不触发庆祝', t => {
  const { scene } = petTest(t);
  assert.equal(scene('ready'), 'sleeping');
  assert.equal(scene('unknown'), 'sleeping');
  assert.equal(scene('ready'), 'sleeping');
  for (const state of ['unknown', 'failed', 'limited', 'interrupted']) {
    scene('running');
    assert.equal(scene(state), 'sleeping');
  }
  scene('running');
  assert.equal(scene(), 'sleeping');
  assert.equal(scene('ready'), 'sleeping');
  scene('approval');
  assert.equal(scene('running'), 'working-streaming');
  scene('input');
  assert.equal(scene('running'), 'working-streaming');
  scene('unknown');
  assert.equal(scene('running'), 'working-streaming');
});

test('其他页完成也会举杯，庆祝期间查看清除不会让旧任务重新出现', t => {
  const { scene, display } = petTest(t);
  const page = Array(6).fill('ready');
  assert.equal(scene(...page, 'running'), 'working-streaming');
  assert.equal(scene(...page, 'running', 'running'), 'rocket');
  assert.equal(scene(...page, 'running', 'input'), 'confused');
  scene(...page, 'running', 'running');
  assert.equal(scene(...page, 'running', 'ready'), 'trophy');
  t.mock.timers.tick(8000);
  assert.equal(scene(...page, 'running'), 'trophy');
  t.mock.timers.tick(7000);
  assert.equal(display.last.pet, 'working-streaming');
  assert.equal(display.last.rows.length, 7);
  scene('ready', 'input');
  assert.equal(scene('ready', 'running'), 'working-streaming');
  const active = display.last.rows[1];
  display.send({ rows: [active] });
  assert.equal(display.last.pet, 'working-streaming');
  display.send({ rows: [{ ...active, startedAt: 125 }] });
  assert.equal(display.last.pet, 'working-streaming');
});

test('连续完成从最后一次起重新计时，新的并行任务不会打断或延长庆祝', t => {
  const { scene, display } = petTest(t);
  scene('running', 'running', 'running');
  assert.equal(scene('ready', 'running', 'running'), 'trophy');
  t.mock.timers.tick(10_000);
  assert.equal(scene('ready', 'ready', 'running'), 'trophy');
  t.mock.timers.tick(5000);
  assert.equal(display.last.pet, 'trophy');
  assert.equal(scene('ready', 'ready', 'running', 'running'), 'trophy');
  t.mock.timers.tick(9999);
  assert.equal(display.last.pet, 'trophy');
  t.mock.timers.tick(1);
  assert.equal(display.last.pet, 'coding');
  assert.equal(scene('ready', 'ready', 'running', 'running', 'running'), 'rocket');
  assert.equal(scene('ready', 'ready', 'ready', 'ready', 'ready'), 'trophy');
  t.mock.timers.tick(15_000);
  assert.equal(display.last.pet, 'sleeping');
});

test('只有待处理任务时持续提醒，全部授权处理完才轮到提问', t => {
  const { scene, display, frames } = petTest(t);
  assert.equal(scene('input'), 'confused');
  t.mock.timers.tick(60_000);
  assert.equal(display.last.pet, 'confused');
  assert.equal(scene('input', 'approval', 'approval'), 'security');
  t.mock.timers.tick(60_000);
  assert.equal(display.last.pet, 'security');
  assert.equal(scene('input', 'running', 'approval'), 'security');
  assert.equal(scene('input', 'running', 'running'), 'confused');
  assert.equal(scene('running', 'running', 'running'), 'working-context-full');
  assert.equal(frames.length, 5);
});

test('跨页授权优先于提问、起飞和完成，等待中不补播过去的动作', t => {
  const { scene, display } = petTest(t);
  const firstPage = ['input', 'running', 'running', 'ready', 'ready', 'ready'];
  assert.equal(scene(...firstPage, 'approval'), 'security');
  firstPage[1] = 'ready';
  assert.equal(scene(...firstPage, 'approval', 'running'), 'security');
  display.send({ ...display.last, rows: display.last.rows.toReversed() });
  assert.equal(display.last.pet, 'security');
  assert.equal(scene(...firstPage, 'running', 'running'), 'confused');
  firstPage[0] = 'running';
  assert.equal(scene(...firstPage, 'running', 'running'), 'working-typing');
});

test('待授权立即替代举杯，旧计时到期后仍显示未处理的请求', t => {
  const { scene, display, frames } = petTest(t);
  scene('running', 'running');
  assert.equal(scene('ready', 'running'), 'trophy');
  t.mock.timers.tick(14_000);
  assert.equal(scene('ready', 'approval'), 'security');
  t.mock.timers.tick(30_000);
  assert.equal(display.last.pet, 'security');
  assert.equal(frames.length, 3);
  assert.equal(scene('ready', 'running'), 'working-streaming');
});

test('等待撤回或消失后及时清除提醒，继续运行、结束和空列表都正确切换', t => {
  const { scene, display } = petTest(t);
  assert.equal(scene('running', 'approval'), 'security');
  assert.equal(scene('running'), 'working-streaming');
  assert.equal(scene('running', 'running', 'input'), 'confused');
  assert.equal(scene('running', 'running', 'interrupted'), 'coding');
  assert.equal(scene('approval'), 'security');
  assert.equal(scene('input'), 'confused');
  assert.equal(scene('ready'), 'trophy');
  t.mock.timers.tick(15_000);
  assert.equal(display.last.pet, 'sleeping');
  assert.equal(scene('input'), 'confused');
  assert.equal(scene(), 'sleeping');
});

test('延迟到达的完成摘要和两次采样之间完成的短任务各提醒一次', t => {
  const { scene, display } = petTest(t);
  scene('running');
  scene('unknown');
  assert.equal(scene('ready'), 'trophy');
  t.mock.timers.tick(15_000);
  assert.equal(scene('ready'), 'sleeping');
  const rows = [{ key: 'short', startedAt: 810, statusAt: 850, status: 'ready' }];
  display.send({ at: 900, rows });
  assert.equal(display.last.pet, 'trophy');
  t.mock.timers.tick(15_000);
  display.send({ at: 1000, rows });
  assert.equal(display.last.pet, 'sleeping');
});

test('庆祝中关闭面板会取消计时，不再推送画面', t => {
  const { scene, display, frames } = petTest(t);
  scene('running');
  scene('ready');
  display.close();
  t.mock.timers.tick(20_000);
  assert.deepEqual(frames.map(f => f.pet), ['working-streaming', 'trophy']);
});

test('基础动作按进行中任务数量选择，单任务和空闲动作每 5 分钟轮换', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const config = {
    rotationMinutes: 5,
    base: {
      zero: ['sleeping', 'yawning'], one: ['working-streaming', 'coffee'], two: ['coding'],
      three: ['working-context-full'], four: ['working-typing'], fivePlus: ['working-overheated']
    },
    special: { approval: 'security', input: 'confused', completed: 'trophy', parallelStart: 'rocket' }
  };
  const base = count => {
    const display = petDisplay(() => {}, config);
    display.send({ at: 800, rows: Array.from({ length: count }, (_, i) =>
      ({ key: String(i), status: 'running', startedAt: 100 + i })) });
    const motion = display.last.pet;
    display.close();
    return motion;
  };
  assert.ok(['sleeping', 'yawning'].includes(base(0)));
  assert.ok(['working-streaming', 'coffee'].includes(base(1)));
  assert.equal(base(2), 'coding');
  assert.equal(base(3), 'working-context-full');
  assert.equal(base(4), 'working-typing');
  assert.equal(base(5), 'working-overheated');

  const frames = [];
  const display = petDisplay(next => frames.push(next.pet), config);
  display.send({ at: 800, rows: [{ key: 'one', status: 'running', startedAt: 100 }] });
  const first = display.last.pet;
  t.mock.timers.tick(299_999);
  assert.equal(display.last.pet, first);
  t.mock.timers.tick(1);
  assert.ok(['working-streaming', 'coffee'].includes(display.last.pet));
  assert.notEqual(display.last.pet, first);
  assert.equal(frames.length, 2);
  display.close();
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
  assert.equal(create([{ ...task, source: 'codex', status: 'limited' }]).rows[0].label, '额度用尽');
});

test('截断后可能相同的长标题保留各自短号', () => {
  const data = create([{ ...task, title: '检查前端页面适配暗色主题' },
    { ...task, key: 'AA1023', title: '检查前端页面适配浅色主题' }]);
  assert.deepEqual(data.rows.map(t => t.suffix).sort(), ['AA10', 'F5A0']);
  assert.equal(create([{ ...task, title: '同名任务 · E0BA' }]).rows[0].suffix, 'E0BA');
});

test('采集器中断时保留已有行，重复断开不重置计时或制造完成', () => {
  const source = create([task, { ...task, status: 'ready', key: 'F20001' }]);
  const first = unavailable(source, 1500);
  const second = unavailable(first, 4000);
  assert.equal(second.codex, 'unavailable');
  assert.equal(second.claude, 'unavailable');
  assert.deepEqual(second.rows.map(t => t.status), ['unknown', 'unknown']);
  assert.deepEqual(second.rows.map(t => t.statusAt), [1500, 1500]);
  assert.deepEqual(source.rows.map(t => t.status).sort(), ['input', 'ready']);
});

test('只有 Codex 的有效单周记录可在窗口显示无限，恢复 5 小时读数后移除标志', () => {
  const row = { fiveHour: null, weekly: 57, weeklyOnly: true };
  const data = { tasks: [], sources: { codex: {}, claude: {} }, quotas: { codex: row, claude: row } };
  const first = frame(data);
  assert.equal(first.quotas.codex.weeklyOnly, true);
  assert.equal(first.quotas.claude.weeklyOnly, undefined);
  assert.equal(unavailable(first, 20).quotas.codex, null);
  row.fiveHour = 0;
  assert.deepEqual(frame(data).quotas.codex, { fiveHour: 0, weekly: 57, stale: false });
});

test('仅 Codex 周额度有效时向窗口传递重置时间', () => {
  const row = { fiveHour: 80, weekly: 38, weeklyResetAt: 3600000 };
  const data = { at: 1000, tasks: [], sources: { codex: {}, claude: {} }, quotas: { codex: row, claude: row } };
  const { quotas } = frame(data);
  assert.equal(quotas.codex.weeklyResetAt, row.weeklyResetAt);
  assert.equal(quotas.claude.weeklyResetAt, undefined);
  row.weeklyResetAt = 'invalid';
  assert.equal(frame(data).quotas.codex.weeklyResetAt, undefined);
  row.weeklyResetAt = 3600000;
  row.weekly = null;
  assert.equal(frame(data).quotas.codex.weeklyResetAt, undefined);
});

test('额度只向窗口发送显示字段，断开后不显示旧值', () => {
  const quotas = { codex: { fiveHour: null, weekly: 58, stale: false, credits: 'PRIVATE' },
    claude: { fiveHour: 100, weekly: 0, stale: true, org: 'PRIVATE' }, other: 'PRIVATE' };
  const snapshot = { tasks: [], sources: { codex: {}, claude: {} }, quotas };
  const next = frame(snapshot);
  assert.deepEqual(next.quotas, { codex: { fiveHour: null, weekly: 58, stale: false },
    claude: { fiveHour: 100, weekly: 0, stale: true } });
  assert.doesNotMatch(JSON.stringify(next), /PRIVATE/);
  assert.deepEqual(unavailable(next, 5).quotas, { codex: null, claude: null });
  quotas.codex = { fiveHour: -1, weekly: '100' };
  quotas.claude = { fiveHour: 1.5, weekly: 101 };
  assert.deepEqual(frame(snapshot).quotas, { codex: null, claude: null });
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
