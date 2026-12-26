'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');
const { Probe } = require('../src/probe');
const { query, tail } = require('../src/io');
const { format } = require('../src/cli');
const { replay } = require('../src/replay');

const start = Date.parse('2026-12-04T12:40:00Z');
const at = s => start + 1000 * s;
const line = obj => JSON.stringify(obj) + '\n';
const payload = 'PRIVATE_MESSAGE_FIXTURE';
const cwd = 'D:\\private-project';
const event = (type, turn, s, extra) => line({ timestamp: new Date(at(s)).toISOString(),
  type: 'event_msg', payload: { type, turn_id: turn, ...extra } });

function fixture(t) {
  const tmp = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tmp, 'ai-panel-test-'));
  const sessions = path.join(root, 'sessions');
  const claude = path.join(root, 'cc');
  const dir = path.join(claude, 'account', 'org');
  const log = path.join(root, 'main.log');
  const file = path.join(root, 'state_5.sqlite');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(sessions);
  fs.writeFileSync(log, '');
  const db = new DatabaseSync(file);
  const global = new DatabaseSync(path.join(root, '.codex-global-state.sqlite'));
  t.after(() => {
    db.close();
    global.close();
    const target = fs.realpathSync.native(root);
    assert.equal(path.dirname(target), tmp);
    assert.match(path.basename(target), /^ai-panel-test-[\w-]+$/);
    fs.rmSync(target, { recursive: true, force: true });
  });
  db.exec('CREATE TABLE threads(id TEXT PRIMARY KEY,rollout_path TEXT,updated_at INTEGER,archived INTEGER,' +
    'source TEXT,thread_source TEXT,originator TEXT,title TEXT,first_user_message TEXT,preview TEXT,name TEXT);' +
    'CREATE TABLE thread_read_receipts(thread_id TEXT PRIMARY KEY, first_unread_turn TEXT, revision TEXT, last_published_turn TEXT)');
  global.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)');
  function unread(ids, identity = 'account') {
    const value = { version: 1, unreadByIdentity: { [identity]: { 'local:fixture': ids } } };
    global.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run('electron-thread-read-state-v1', JSON.stringify(value));
  }
  unread([]);
  const files = {};
  function codex(id, s, extra = {}) {
    const f = files[id] = path.join(sessions, 'rollout-' + id + '.jsonl');
    const header = { id, cwd, source: 'vscode', thread_source: 'user', originator: 'Codex Desktop', ...extra };
    fs.writeFileSync(f, line({ type: 'session_meta', payload: header }) + event('task_started', id + '_1', s));
    db.prepare('INSERT INTO threads VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(id, f, at(s) / 1000, 0,
      'vscode', 'user', 'Codex Desktop', payload, payload, payload, id === 'raw' ? payload : '整理项目');
  }
  function receipt(id, unread, revision) {
    db.prepare('INSERT OR REPLACE INTO thread_read_receipts VALUES(?,?,?,?)')
      .run(id, unread ? id + '_1' : null, revision, id + '_1');
  }
  function cc(id, s, extra = {}) {
    const file = path.join(dir, 'local_' + id + '.json');
    const o = { recordKind: 'ccd', sessionId: 'local_' + id, cliSessionId: 'cli_' + id,
      cwd, isArchived: false, title: '整理项目', titleSource: 'auto', turnOpenAt: at(s),
      lastActivityAt: at(s), latestUserFrameAt: at(s), lastTurnEdgeAt: at(s), ...extra };
    fs.writeFileSync(file, JSON.stringify(o));
    return file;
  }
  function append(id, text) { fs.appendFileSync(files[id], text); }
  function logAt(s, message) {
    const date = new Date(at(s));
    const stamp = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
    fs.appendFileSync(log, stamp + ' ' + date.toTimeString().slice(0, 8) + ' [info] ' + message + '\n');
  }
  return { root, config: { codex: root, claude, logs: [log] }, db, global, file, codex, cc, unread, receipt, append, logAt, files };
}

test('跨会话只用最新的 Codex 额度，已读任务撤下后仍可显示，附加限额和 CLI 不混入', t => {
  const f = fixture(t);
  const limits = (s, short, week, id = 'codex') => event('token_count', undefined, s, {
    rate_limits: { limit_id: id, primary: short == null
      ? { window_minutes: 10080, used_percent: week }
      : { window_minutes: 300, used_percent: short },
      secondary: short == null ? null : { window_minutes: 10080, used_percent: week },
      credits: { balance: payload } }
  });
  f.codex('a', 1);
  f.codex('b', 2);
  f.codex('cli', 3, { source: 'cli', originator: 'CLI' });
  f.append('a', limits(6, 24, 42) + limits(5, 90, 90));
  f.append('b', limits(4, 31, 20));
  f.append('cli', limits(8, 99, 99));
  const p = new Probe(f.config);
  const first = p.snapshot(at(9));
  assert.deepEqual(first.quotas.codex, { fiveHour: 76, weekly: 58, stale: false });
  assert.equal(first.quotas.claude, null);
  assert.ok(!JSON.stringify(first).includes(payload));
  const text = limits(10, null, 43);
  f.append('b', text.slice(0, -1));
  assert.deepEqual(p.snapshot(at(11)).quotas.codex, first.quotas.codex);
  f.append('b', '\n' + limits(12, 12, 23, 'other') +
    event('task_complete', 'b_1', 13, { last_agent_message: '完成' }));
  f.receipt('b', true, 'r1');
  const updated = p.snapshot(at(14));
  assert.deepEqual(updated.quotas.codex, { fiveHour: null, weekly: 57, stale: false, weeklyOnly: true });
  assert.deepEqual(updated.tasks.map(x => x.status), ['running', 'ready']);
  f.receipt('b', false, 'r2');
  const cleared = p.snapshot(at(15));
  assert.deepEqual(cleared.tasks.map(x => x.status), ['running']);
  assert.deepEqual(cleared.quotas, updated.quotas);
  f.unread([], 'second');
  assert.equal(p.snapshot(at(16)).quotas.codex, null);
  f.append('a', limits(17, 2, 1));
  assert.deepEqual(p.snapshot(at(18)).quotas.codex, { fiveHour: 98, weekly: 99, stale: false });
});

test('Claude 历史损坏或缺失不影响会话，恢复后读到新配额，不透传组织或原始数据', t => {
  const f = fixture(t);
  const file = path.join(f.root, 'plan-usage-history.json');
  f.cc('work', 1);
  const p = new Probe(f.config);
  for (const bad of ['{', 'null', JSON.stringify({ version: 2, samples: [] })]) {
    fs.writeFileSync(file, bad);
    const current = p.snapshot(at(3));
    assert.equal(current.quotas.claude, null);
    assert.equal(current.sources.claude.health, 'ok');
    assert.equal(current.tasks[0].status, 'running');
  }
  const sample = { t: at(4), org: 'PRIVATE_TEAM', u: { fh: 11, sd: 51, details: payload } };
  const write = () => fs.writeFileSync(file, JSON.stringify({ version: 2, samples: [sample] }));
  write();
  const live = p.snapshot(at(5));
  assert.deepEqual(live.quotas.claude, { fiveHour: 89, weekly: 49, stale: false });
  assert.doesNotMatch(JSON.stringify(live), /PRIVATE_TEAM|PRIVATE_MESSAGE_FIXTURE/);
  sample.t = at(6);
  sample.u.fh = 100;
  write();
  assert.deepEqual(p.snapshot(at(7)).quotas.claude, { fiveHour: 0, weekly: 49, stale: false });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).samples, [sample]);
  fs.unlinkSync(file);
  assert.equal(p.snapshot(at(8)).quotas.claude, null);
});

test('六个会话按开始时间排列，只查看一个结果不改变其余提醒、顺序或计时', t => {
  const f = fixture(t);
  f.codex('left', 1);
  f.codex('right', 2);
  f.cc('ask', 3);
  f.cc('approve', 4);
  f.codex('raw', 5);
  f.codex('last', 6);
  f.codex('other', 0, { source: 'cli', originator: 'CLI' });
  f.codex('child', 0, { source: { subagent: {} } });
  f.cc('archive', 0, { isArchived: true });
  const p = new Probe(f.config);
  const first = p.snapshot(at(7));
  assert.equal(first.sources.codex.health, 'ok');
  assert.equal(first.sources.claude.health, 'ok');
  assert.equal(first.tasks.length, 6);
  assert.deepEqual(first.tasks.map(x => x.startedAt), [1, 2, 3, 4, 5, 6].map(at));
  assert.equal(new Set(first.tasks.map(x => x.project)).size, 1);
  for (const id of ['left', 'right']) {
    f.append(id, event('task_complete', id + '_1', 8, { last_agent_message: payload }));
    f.receipt(id, true, 'new');
  }
  f.logAt(8, 'Emitted tool permission request req1 for AskUserQuestion in session local_ask');
  f.logAt(9, 'Emitted tool permission request req2 for Edit in session local_approve');
  const second = p.snapshot(at(10));
  assert.deepEqual(second.tasks.map(x => x.status), ['ready', 'ready', 'input', 'approval', 'running', 'running']);
  assert.deepEqual(second.tasks.map(x => x.key), first.tasks.map(x => x.key));
  f.cc('ask', 3, { lastFocusedAt: at(11) });
  f.cc('approve', 4, { lastFocusedAt: at(11) });
  f.receipt('left', false, 'seen');
  const third = p.snapshot(at(12));
  assert.equal(third.sources.codex.cleared, 1);
  assert.deepEqual(third.tasks.map(x => x.key), first.tasks.slice(1).map(x => x.key));
  assert.deepEqual(third.tasks.map(x => x.status), ['ready', 'input', 'approval', 'running', 'running']);
  assert.deepEqual(third.tasks.map(x => x.seconds), [4, 4, 3, 7, 6]);
  f.logAt(13, 'Received permission response for req1');
  f.append('right', event('task_started', 'right_2', 13) + event('task_complete', 'right_1', 14, { last_agent_message: payload }));
  const fourth = p.snapshot(at(15));
  assert.deepEqual(fourth.tasks.map(x => x.status), ['running', 'approval', 'running', 'running', 'running']);
  assert.equal(fourth.tasks.at(-1).startedAt, at(13));
  assert.equal(fourth.tasks[0].statusAt, at(13));
  const output = JSON.stringify(second) + format(third);
  for (const s of [payload, 'private-pro', '整理项目', 'req1', 'local_ask', 'left_1', f.root]) assert.ok(!output.includes(s));
  const withNames = new Probe({ ...f.config, labels: true }).snapshot(at(16));
  assert.ok(withNames.tasks.some(x => x.title.startsWith('整理项目 · ')));
  assert.ok(withNames.tasks.every(x => x.project === 'private-proje…'));
  assert.ok(!JSON.stringify(withNames).includes(payload));
});

test('Claude 会话聚焦互不影响，旧结果和上一轮快照不清除新任务', t => {
  const f = fixture(t);
  const p = new Probe(f.config);
  f.cc('a', 1);
  f.cc('b', 2);
  p.snapshot(at(3));
  const result = { turnOpenAt: null, lastTurnEdgeAt: at(5), lastAssistantUuid: 'msg',
    postTurnSummaryFor: 'msg', postTurnSummary: { status_category: 'completed', summarizes_uuid: 'msg' } };
  f.cc('a', 1, result);
  f.cc('b', 2, result);
  const both = p.snapshot(at(6));
  assert.deepEqual(both.tasks.map(x => x.status), ['ready', 'ready']);
  f.cc('b', 2, { ...result, lastFocusedAt: at(7) });
  const one = p.snapshot(at(8));
  assert.deepEqual(one.tasks.map(x => x.key), [both.tasks[0].key]);
  assert.equal(one.sources.claude.cleared, 1);
  f.cc('a', 9, { lastFocusedAt: at(8) });
  assert.equal(p.snapshot(at(10)).tasks[0].status, 'running');
  f.cc('a', 1, { ...result, lastFocusedAt: at(11) });
  const late = p.snapshot(at(12));
  assert.equal(late.tasks.length, 1);
  assert.equal(late.tasks[0].status, 'unknown');
  assert.equal(late.sources.claude.cleared, 0);
});

test('Claude 只撤下查看过的轮末追问，重启不重复提醒，新一轮正常显示', t => {
  const f = fixture(t);
  const p = new Probe(f.config);
  f.cc('a', 1, { lastFocusedAt: at(5) });
  p.snapshot(at(6));
  const question = { turnOpenAt: null, lastTurnEdgeAt: at(4), lastAssistantUuid: 'msg',
    postTurnSummary: { status_category: 'blocked', summarizes_uuid: 'msg', asks_user: true },
    answerBox: { afterUuid: 'msg', ask: true } };
  // The focus observed while running cannot also acknowledge the final question.
  f.cc('a', 1, { ...question, lastFocusedAt: at(5) });
  f.cc('b', 2, question);
  const both = p.snapshot(at(7));
  assert.deepEqual(both.tasks.map(t => t.status), ['input', 'input']);
  f.cc('a', 1, { ...question, lastFocusedAt: at(8) });
  const seen = p.snapshot(at(9));
  assert.deepEqual(seen.tasks.map(t => t.key), [both.tasks[1].key]);
  assert.equal(seen.sources.claude.cleared, 1);
  assert.equal(p.snapshot(at(10)).sources.claude.cleared, 0);
  const restarted = new Probe(f.config).snapshot(at(11));
  assert.deepEqual(restarted.tasks.map(t => t.startedAt), [at(2)]);
  assert.equal(restarted.sources.claude.cleared, 0);
  f.cc('a', 12, { lastFocusedAt: at(8) });
  assert.deepEqual(p.snapshot(at(13)).tasks.map(t => t.status), ['input', 'running']);
});

test('Claude 已中断从结束起显示 30 秒，重启不重计，新轮次重新显示', t => {
  const f = fixture(t);
  const p = new Probe(f.config);
  f.cc('a', 1, { turnOpenAt: null, lastTurnEdgeAt: at(2), lastFocusedAt: at(2),
    lastTurnCutShort: true, lastAssistantUuid: 'interrupted' });
  assert.equal(p.snapshot(at(3)).tasks[0].status, 'interrupted');
  assert.equal(p.snapshot(at(31)).tasks[0].status, 'interrupted');
  assert.equal(p.snapshot(at(32)).tasks.length, 0);
  assert.equal(new Probe(f.config).snapshot(at(33)).tasks.length, 0);
  f.cc('a', 34);
  assert.equal(p.snapshot(at(35)).tasks[0].status, 'running');
});

test('Claude 同一轮换成新的追问消息，不能沿用上一条消息的查看记录', t => {
  const f = fixture(t);
  const p = new Probe(f.config);
  const followUp = (id, focus) => f.cc('a', 1, { turnOpenAt: null, lastTurnEdgeAt: at(3),
    lastAssistantUuid: id, lastFocusedAt: focus,
    postTurnSummary: { status_category: 'blocked', summarizes_uuid: id, asks_user: true } });
  followUp('first', at(4));
  assert.deepEqual(p.snapshot(at(5)).tasks, []);
  followUp('second', at(4));
  for (const n of [6, 7]) assert.equal(p.snapshot(at(n)).tasks[0].status, 'input');
  followUp('second', at(8));
  const seen = p.snapshot(at(9));
  assert.deepEqual(seen.tasks, []);
  assert.equal(seen.sources.claude.cleared, 1);
  followUp('third', undefined);
  assert.equal(p.snapshot(at(10)).tasks[0].status, 'input');
});

test('运行时首个完整回执已读，连续确认后只清除对应轮次，保留并行未读会话', t => {
  const f = fixture(t);
  f.codex('fast', 1);
  f.codex('other', 2);
  const p = new Probe(f.config);
  const before = p.snapshot(at(3));
  for (const id of ['fast', 'other']) {
    f.append(id, event('task_complete', id + '_1', 4, { last_agent_message: payload }));
  }
  // The client finished and acknowledged one turn between two sampler ticks.
  f.receipt('fast', false, 'seen');
  f.receipt('other', true, 'pending');
  assert.deepEqual(p.snapshot(at(5)).tasks.map(t => t.status), ['ready', 'ready']);
  const confirmed = p.snapshot(at(6));
  assert.equal(confirmed.sources.codex.cleared, 1);
  assert.deepEqual(confirmed.tasks.map(t => t.key), [before.tasks[1].key]);
  const later = p.snapshot(at(870));
  assert.equal(later.sources.codex.cleared, 0);
  assert.deepEqual(later.tasks.map(t => t.key), [before.tasks[1].key]);
  f.append('fast', event('task_started', 'fast_2', 871) +
    event('task_complete', 'fast_2', 872, { last_agent_message: payload }));
  for (const s of [873, 874, 875]) assert.equal(p.snapshot(at(s)).tasks.length, 2);
});

test('Codex 无未读标记的中断从结束起显示 30 秒，重启不重计，也不算已读', t => {
  const f = fixture(t);
  f.codex('previous', 1);
  f.codex('first', 2);
  f.codex('active', 3);
  f.receipt('previous', false, 'old');
  f.append('previous', event('task_started', 'previous_2', 4));
  const p = new Probe(f.config);
  p.snapshot(at(5));
  f.append('previous', event('turn_aborted', 'previous_2', 6));
  f.append('first', event('turn_aborted', 'first_1', 8));
  const before = p.snapshot(at(36) - 1);
  assert.deepEqual(before.tasks.map(x => x.status), ['interrupted', 'running', 'interrupted']);
  assert.equal(before.tasks[2].statusAt, at(6));
  const expired = p.snapshot(at(36));
  assert.deepEqual(expired.tasks.map(x => x.startedAt), [at(2), at(3)]);
  assert.equal(expired.sources.codex.cleared, 0);
  const restarted = new Probe(f.config);
  assert.deepEqual(restarted.snapshot(at(37)).tasks.map(x => x.status), ['interrupted', 'running']);
  assert.deepEqual(restarted.snapshot(at(38)).tasks.map(x => x.status), ['running']);
  assert.deepEqual(new Probe(f.config).snapshot(at(72000)).tasks.map(x => x.startedAt), [at(3)]);
  f.append('first', event('task_started', 'first_2', 39));
  assert.deepEqual(p.snapshot(at(40)).tasks.map(x => x.startedAt), [at(3), at(39)]);
});

test('Codex 中断时仍有未读标记则保留，迟到的未读可恢复提醒，查看后按会话撤下', t => {
  const f = fixture(t);
  for (const id of ['receipt', 'global', 'late']) {
    f.codex(id, 1);
    f.append(id, event('turn_aborted', id + '_1', 2));
  }
  f.receipt('receipt', true, 'pending');
  f.unread(['global']);
  const p = new Probe(f.config);
  const pending = p.snapshot(at(100));
  assert.deepEqual(pending.tasks.map(x => x.status), ['interrupted', 'interrupted']);
  f.unread(['global', 'late']);
  assert.equal(p.snapshot(at(101)).tasks.length, 3);
  f.receipt('receipt', false, 'seen');
  f.unread(['late']);
  const remaining = p.snapshot(at(102));
  assert.equal(remaining.sources.codex.cleared, 2);
  assert.equal(remaining.tasks.length, 1);
  assert.ok(!pending.tasks.some(x => x.key === remaining.tasks[0].key));
  f.unread([]);
  assert.deepEqual(p.snapshot(at(103)).tasks, []);
});

test('Codex 缺失未读快照或切账号不触发中断超时，撤下后断连不重现', t => {
  const f = fixture(t);
  f.codex('a', 1);
  const p = new Probe(f.config);
  p.snapshot(at(2));
  f.append('a', event('turn_aborted', 'a_1', 3));
  f.global.exec("UPDATE settings SET value='invalid'");
  assert.equal(p.snapshot(at(34)).tasks[0].status, 'interrupted');
  f.unread([], 'other');
  assert.equal(p.snapshot(at(35)).tasks[0].status, 'interrupted');
  f.unread([]);
  assert.deepEqual(p.snapshot(at(36)).tasks, []);
  f.global.exec("UPDATE settings SET value='invalid'");
  assert.deepEqual(p.snapshot(at(37)).tasks, []);
});

test('Codex 已读的额度错误不因启动或会话设置更新重现，未读时标出原因', t => {
  const f = fixture(t);
  f.codex('limit', 1);
  f.append('limit', event('task_complete', 'limit_1', 3, { last_agent_message: null,
    error: { codex_error_info: 'usage_limit_exceeded', message: payload } }));
  f.receipt('limit', false, 'seen');
  const p = new Probe(f.config);
  assert.deepEqual(p.snapshot(at(5)).tasks, []);
  f.append('limit', event('thread_settings_applied', undefined, 200000));
  f.db.prepare('UPDATE threads SET updated_at=?').run(at(200000) / 1000);
  assert.deepEqual(p.snapshot(at(200001)).tasks, []);
  f.receipt('limit', true, 'new');
  const unread = p.snapshot(at(200002));
  assert.equal(unread.tasks[0].status, 'limited');
  assert.equal(unread.tasks[0].statusAt, at(3));
  assert.match(format(unread), /额度用尽/);
  assert.ok(!JSON.stringify(unread).includes(payload));
  f.receipt('limit', false, 'read');
  assert.deepEqual(p.snapshot(at(200003)).tasks, []);
  const report = replay(f.config, at(200003));
  assert.equal(report.codex.failed, 1);
  assert.equal(report.codex.unknown, 0);
});

test('Codex 切账号时重复读到同一未读回执，不会把原账号的失败提醒交给新账号清除', t => {
  const f = fixture(t);
  f.codex('failed', 1);
  const p = new Probe(f.config);
  p.snapshot(at(2));
  f.append('failed', event('task_complete', 'failed_1', 3, { error: { message: payload } }));
  f.receipt('failed', true, 'pending');
  assert.equal(p.snapshot(at(4)).tasks[0].status, 'failed');
  f.unread([], 'second');
  p.snapshot(at(5));
  f.receipt('failed', false, 'seen');
  for (const n of [6, 7]) assert.equal(p.snapshot(at(n)).tasks[0].status, 'failed');
  f.unread([]);
  const original = p.snapshot(at(8));
  assert.equal(original.sources.codex.cleared, 1);
  assert.deepEqual(original.tasks, []);
});

test('Codex 失败和空结果可由本轮连续回执撤下，超时的进行中任务仍保留', t => {
  const f = fixture(t);
  for (const id of ['failure', 'empty', 'idle']) f.codex(id, 1);
  const p = new Probe(f.config);
  p.snapshot(at(2));
  f.append('failure', event('task_complete', 'failure_1', 3, { error: { message: payload } }));
  f.append('empty', event('task_complete', 'empty_1', 3, { last_agent_message: null }));
  const before = new Probe(f.config).snapshot(at(4));
  assert.deepEqual(before.tasks.map(t => t.status).sort(), ['failed', 'running', 'unknown']);
  for (const id of ['failure', 'empty', 'idle']) f.receipt(id, false, 'seen');
  assert.equal(p.snapshot(at(3700)).tasks.length, 3);
  const after = p.snapshot(at(3701));
  assert.equal(after.sources.codex.cleared, 2);
  assert.deepEqual(after.tasks.map(t => t.status), ['unknown']);
  assert.equal(after.tasks[0].statusAt, at(3601));
});

test('Codex 全局快照只接受有效的同账号变化，归档和损坏不能算查看', t => {
  const f = fixture(t);
  f.codex('a', 1);
  const p = new Probe(f.config);
  p.snapshot(at(2));
  f.append('a', event('task_complete', 'a_1', 3, { last_agent_message: payload }));
  f.unread(['a']);
  assert.equal(p.snapshot(at(4)).tasks[0].status, 'ready');
  f.global.exec("UPDATE settings SET value='invalid'");
  assert.equal(p.snapshot(at(5)).tasks[0].status, 'ready');
  f.unread([], 'other');
  assert.equal(p.snapshot(at(6)).tasks[0].status, 'ready');
  f.unread(['a'], 'other');
  p.snapshot(at(7));
  f.db.exec('UPDATE threads SET archived=1');
  f.unread([], 'other');
  const lost = p.snapshot(at(8));
  assert.equal(lost.sources.codex.cleared, 0);
  assert.equal(lost.tasks[0].status, 'unknown');
  f.db.exec('UPDATE threads SET archived=0');
  assert.equal(p.snapshot(at(9)).tasks[0].status, 'ready');
  f.unread(['a'], 'other');
  p.snapshot(at(10));
  f.unread([], 'other');
  const fresh = p.snapshot(at(11));
  assert.equal(fresh.tasks.length, 0);
  assert.equal(fresh.sources.codex.cleared, 1);
});

test('只读数据库阻止写入，反复采样不修改任何模拟来源文件', t => {
  const f = fixture(t);
  f.codex('a', 1);
  f.cc('b', 2);
  assert.throws(() => query(f.file, db => db.exec('DELETE FROM threads')), /readonly/i);
  const contents = () => fs.readdirSync(f.root, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile()).map(e => fs.readFileSync(path.join(e.parentPath, e.name)));
  const before = contents();
  const probe = new Probe(f.config);
  for (let i = 0; i < 10; i++) probe.snapshot(at(i + 3));
  assert.deepEqual(contents(), before);
});

test('JSONL 半行、跨字节写入和日志截断均不会丢掉下一次完整事件', t => {
  const f = fixture(t);
  f.codex('a', 1);
  const p = new Probe(f.config);
  const body = Buffer.from(event('task_complete', 'a_1', 3, { last_agent_message: '已完成' }));
  const split = body.indexOf(Buffer.from('已')) + 1;
  f.append('a', body.subarray(0, split));
  assert.equal(p.snapshot(at(2)).tasks[0].status, 'running');
  f.append('a', body.subarray(split));
  assert.equal(p.snapshot(at(4)).tasks[0].status, 'ready');
  const log = f.config.logs[0];
  const lines = [];
  const read = cursor => tail(log, cursor, () => { lines.length = 0; }, bytes => lines.push(bytes.toString()));
  fs.writeFileSync(log, 'first\n');
  const c = read();
  fs.writeFileSync(log, 'other\nmore\n');
  const c2 = read(c);
  read(c2);
  assert.deepEqual(lines, ['other', 'more']);
});

test('空会话库和完全断开可区分，重启前的已读基线不产生新提醒', t => {
  const f = fixture(t);
  const empty = new Probe(f.config).snapshot(at(1));
  assert.equal(empty.sources.codex.health, 'ok');
  assert.equal(empty.sources.claude.health, 'ok');
  assert.equal(empty.tasks.length, 0);
  const missing = path.join(f.root, 'absent');
  const lost = new Probe({ codex: missing, claude: missing, logs: [] }).snapshot(at(1));
  assert.equal(lost.sources.codex.health, 'unavailable');
  assert.equal(lost.sources.claude.health, 'unavailable');
  f.codex('a', 2);
  f.append('a', event('task_complete', 'a_1', 3, { last_agent_message: payload }));
  f.receipt('a', false, 'seen');
  assert.equal(new Probe(f.config).snapshot(at(5)).tasks.length, 0);
  f.receipt('a', true, 'unread');
  assert.equal(new Probe(f.config).snapshot(at(5)).tasks[0].status, 'ready');
});

test('回放仅导出计数，已回复请求与随轮次结束失效的请求分开计算', t => {
  const f = fixture(t);
  f.codex('a', 1);
  f.append('a', event('request_user_input', 'a_1', 2, { request_id: 'private_id' }));
  f.append('a', event('request_user_input_response', 'a_1', 3, { request_id: 'private_id' }));
  f.append('a', event('apply_patch_approval_request', 'a_1', 4, { call_id: 'key' }));
  f.append('a', event('task_complete', 'a_1', 5, { last_agent_message: payload }));
  f.logAt(1, 'Emitted tool permission request foo for AskUserQuestion in session local_ask');
  f.logAt(2, 'Received permission response for foo');
  const report = replay(f.config, at(6));
  assert.deepEqual(report.codex, { catalog: true, files: 1, clipped: 0, errors: 0, started: 1,
    ready: 1, interrupted: 0, failed: 0, unknown: 0, input: 1, approval: 1, resolved: 1, expired: 1 });
  assert.deepEqual(report.claude, { log: true, input: 1, approval: 0, answered: 1, pending: 0 });
  for (const s of ['private_id', payload, 'local_ask', cwd]) assert.ok(!JSON.stringify(report).includes(s));
});

test('缓存的旧 Claude 会话恢复后立即出现，旧摘要不能复用到下一轮', t => {
  const f = fixture(t);
  const p = new Probe(f.config);
  const last = { lastAssistantUuid: 'prior', postTurnSummaryFor: 'prior',
    postTurnSummary: { status_category: 'completed', summarizes_uuid: 'prior' } };
  f.cc('a', -90000, { ...last, turnOpenAt: null });
  assert.equal(p.snapshot(at(1)).tasks.length, 0);
  f.cc('a', 2, { ...last, lastFocusedAt: at(2) });
  assert.equal(p.snapshot(at(3)).tasks[0].status, 'running');
  f.cc('a', 2, { ...last, turnOpenAt: null, lastTurnEdgeAt: at(4) });
  for (const n of [5, 6]) assert.equal(p.snapshot(at(n)).tasks[0].status, 'unknown');
  f.cc('a', 2, { turnOpenAt: null, lastTurnEdgeAt: at(4), lastAssistantUuid: 'new',
    postTurnSummary: { status_category: 'completed', summarizes_uuid: 'new' } });
  assert.equal(p.snapshot(at(7)).tasks[0].status, 'ready');
});

test('已在运行中看到的 Claude 焦点时间不能在完成后重复使用', t => {
  const f = fixture(t);
  const p = new Probe(f.config);
  f.cc('a', 1, { lastFocusedAt: at(4) });
  p.snapshot(at(5));
  const closed = { turnOpenAt: null, lastTurnEdgeAt: at(3), lastFocusedAt: at(4),
    lastAssistantUuid: 'new', postTurnSummary: { status_category: 'completed', summarizes_uuid: 'new' } };
  f.cc('a', 1, closed);
  for (const n of [6, 7]) assert.equal(p.snapshot(at(n)).tasks[0].status, 'ready');
  f.cc('a', 1, { ...closed, lastFocusedAt: at(8) });
  assert.equal(p.snapshot(at(9)).tasks.length, 0);
});
