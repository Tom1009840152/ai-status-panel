'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { visibleState, codexLine } = require('../src/turn');
const { checkRead } = require('../src/codex');
const { Requests, inspect, localSession } = require('../src/claude');
const { parseLogLine } = require('../src/parsers');
const { short } = require('../src/probe');
const { options } = require('../src/cli');

const base = Date.parse('2026-12-01T10:00:00Z');
const ts = n => base + n * 1000;
function send(state, n, type, fields = {}, category = 'event_msg') {
  const event = { timestamp: new Date(ts(n)).toISOString(), type: category, payload: { type, ...fields } };
  codexLine(state, Buffer.from(JSON.stringify(event)));
}
function begin() {
  const state = {};
  send(state, 0, 'task_started', { turn_id: 'one' });
  return state;
}

test('重试、子任务结果、非本轮结束都不重置时长或误报完成', () => {
  const s = begin();
  send(s, 2, 'error', { message: 'retry' });
  send(s, 2, 'task_started', { turn_id: 'child', root_turn_id: 'one' });
  send(s, 3, 'task_complete', { turn_id: 'child', last_agent_message: 'test' });
  send(s, 4, 'task_complete', { last_agent_message: 'test' });
  assert.deepEqual(visibleState(s.turn, ts(5)), { status: 'running', since: ts(0) });
  assert.equal(visibleState(s.turn, ts(3700)).status, 'unknown');
  send(s, 5, 'turn_aborted', { turn_id: 'one' });
  send(s, 6, 'task_complete', { turn_id: 'one', last_agent_message: 'test' });
  assert.equal(visibleState(s.turn, ts(7)).status, 'interrupted');
});

test('只有匹配当前轮次且有结果的完成事件才显示待查看，普通问句不触发待输入', () => {
  const s = begin();
  send(s, 1, 'task_complete', { turn_id: 'one', last_agent_message: '继续吗？' });
  assert.equal(s.turn.phase, 'ready');
  send(s, 2, 'task_started', { turn_id: 'two' });
  send(s, 3, 'task_complete', { turn_id: 'one', last_agent_message: 'late' });
  assert.equal(s.turn.phase, 'running');
  send(s, 4, 'task_complete', { turn_id: 'two' });
  assert.equal(s.turn.phase, 'unknown');
  send(s, 5, 'task_started', { turn_id: 'three' });
  send(s, 6, 'task_failed', { turn_id: 'three' });
  assert.equal(s.turn.phase, 'failed');
});

test('Codex 仅从本轮终止事件识别额度用尽，其他失败不根据错误文本猜原因', () => {
  const s = begin();
  const error = { codex_error_info: 'usage_limit_exceeded', message: 'PRIVATE_ERROR' };
  send(s, 1, 'error', { turn_id: 'one', error });
  send(s, 2, 'task_complete', { turn_id: 'child', error });
  assert.equal(visibleState(s.turn, ts(2)).status, 'running');
  send(s, 3, 'task_complete', { turn_id: 'one', last_agent_message: null, error });
  assert.equal(s.turn.phase, 'failed');
  assert.deepEqual(visibleState(s.turn, ts(4)), { status: 'limited', since: ts(3) });
  assert.doesNotMatch(JSON.stringify(s), /PRIVATE_ERROR/);
  send(s, 5, 'task_started', { turn_id: 'two' });
  send(s, 6, 'task_complete', { turn_id: 'two', last_agent_message: '部分输出',
    error: { message: 'usage_limit_exceeded', codex_error_info: 'other' } });
  assert.equal(visibleState(s.turn, ts(7)).status, 'failed');
  send(s, 8, 'task_started', { turn_id: 'three' });
  send(s, 9, 'task_complete', { turn_id: 'three', last_agent_message: '完成', error: null });
  assert.equal(visibleState(s.turn, ts(10)).status, 'ready');
});

test('Codex 同一轮授权优先于异步提问，只消除已回复的请求', () => {
  const s = begin();
  send(s, 1, 'exec_approval_request', { call_id: 'p' });
  send(s, 2, 'item_completed', { item: { type: 'AgentMessage', id: 'q', questions: [{}, {}] } });
  const reply = i => ({ item: { type: 'UserMessage', content: [{ text:
    '<send_user_message_question_reply>' + JSON.stringify([{ questionItemId:
      JSON.stringify(['request_user_input_async', 'q', i]) }]) + '</send_user_message_question_reply>' }] } });
  send(s, 3, 'item_completed', reply(1));
  assert.deepEqual(visibleState(s.turn, ts(3)), { status: 'approval', since: ts(1) });
  send(s, 4, 'exec_command_begin', { call_id: 'other' });
  assert.equal(visibleState(s.turn, ts(4)).status, 'approval');
  send(s, 5, 'exec_command_begin', { call_id: 'p' });
  assert.deepEqual(visibleState(s.turn, ts(5)), { status: 'input', since: ts(2) });
  send(s, 6, 'item_completed', reply(0));
  assert.deepEqual(visibleState(s.turn, ts(6)), { status: 'running', since: ts(6) });
});

test('Codex 工具输出须按调用 ID 配对，参数含提权字样不代表待授权', () => {
  const s = begin();
  send(s, 1, 'function_call', { name: 'exec_command', arguments: 'require_escalated' }, 'response_item');
  assert.equal(s.turn.asks.size, 0);
  send(s, 2, 'function_call', { name: 'request_user_input', call_id: 'q' }, 'response_item');
  send(s, 3, 'function_call_output', { call_id: 'x' }, 'response_item');
  assert.equal(visibleState(s.turn, ts(3)).status, 'input');
  send(s, 4, 'function_call_output', { call_id: 'q' }, 'response_item');
  assert.equal(visibleState(s.turn, ts(4)).status, 'running');
});

test('Codex 未读必须在完成后建立，切账号、快照中断和旧标识都不清除', () => {
  const s = begin();
  const row = { id: 'thread' };
  const snap = (flag, scope = 'a') => ({ scope, ids: new Set(flag ? [row.id] : []) });
  checkRead(s, row, snap(true));
  send(s, 1, 'task_complete', { turn_id: 'one', last_agent_message: 'done' });
  checkRead(s, row, snap(true));
  checkRead(s, row, snap(false));
  assert.ok(!s.turn.viewed);
  checkRead(s, row, snap(true));
  checkRead(s, row, snap(false, 'b'));
  assert.ok(!s.turn.viewed);
  checkRead(s, row, snap(true, 'b'));
  checkRead(s, row, null);
  checkRead(s, row, snap(false, 'b'));
  assert.ok(!s.turn.viewed);
  checkRead(s, row, snap(true, 'b'));
  checkRead(s, row, snap(false, 'b'));
  assert.equal(s.turn.viewed, true);
  send(s, 2, 'task_started', { turn_id: 'two' });
  assert.ok(!s.turn.viewed);
});

test('已经观察到未读回执时仍要求同轮修订号变化', () => {
  const s = begin();
  send(s, 1, 'task_complete', { turn_id: 'one', last_agent_message: 'done' });
  const receipt = (first, revision, id = 'one') =>
    ({ id: 'x', last_published_turn: id, first_unread_turn: first, revision });
  checkRead(s, receipt(null, 'a'));
  checkRead(s, receipt('one', 'b'));
  checkRead(s, receipt(null, 'b'));
  checkRead(s, receipt(null, 'c', 'other'));
  assert.ok(!s.turn.viewed);
  checkRead(s, receipt(null, 'd'));
  assert.equal(s.turn.viewed, true);
});

test('已读确认必须连续、同修订、同账号，不能跨断连或绕过未读标记', () => {
  const s = begin();
  const read = { id: 'x', last_published_turn: 'one', first_unread_turn: null, revision: 'a' };
  const snap = { scope: 'original', ids: new Set() };
  checkRead(s, { id: 'x' }, snap);
  send(s, 1, 'task_complete', { turn_id: 'one', last_agent_message: 'done' });
  checkRead(s, read, snap);
  checkRead(s, read, null);
  checkRead(s, read, snap);
  checkRead(s, { ...read, revision: 'b' }, snap);
  checkRead(s, read, snap);
  for (let i = 0; i < 3; i++) checkRead(s, read, { scope: 'different', ids: new Set() });
  for (let i = 0; i < 3; i++) checkRead(s, read, { scope: 'original', ids: new Set(['x']) });
  assert.ok(!s.turn.viewed);
  checkRead(s, read, snap);
  assert.ok(!s.turn.viewed);
  checkRead(s, read, snap);
  assert.equal(s.turn.viewed, true);
});

test('较晚写入的未读回执可以纠正提前确认的已读，同版本空值不能再次撤下', () => {
  const s = begin();
  send(s, 1, 'task_complete', { turn_id: 'one', last_agent_message: 'done' });
  const row = { id: 'x', last_published_turn: 'one', first_unread_turn: null, revision: 'a' };
  const snap = { scope: 'test', ids: new Set() };
  checkRead(s, row, snap);
  checkRead(s, row, snap);
  assert.equal(s.turn.viewed, true);
  checkRead(s, { ...row, first_unread_turn: 'one', revision: 'b' }, snap);
  assert.ok(!s.turn.viewed);
  for (let i = 0; i < 3; i++) checkRead(s, { ...row, revision: 'b' }, snap);
  assert.ok(!s.turn.viewed);
  checkRead(s, { ...row, revision: 'c' }, snap);
  assert.equal(s.turn.viewed, true);
});

const closed = { sessionId: 'local_abc', latestUserFrameAt: ts(0), lastTurnEdgeAt: ts(5),
  lastAssistantUuid: 'result', postTurnSummaryFor: 'result',
  postTurnSummary: { summarizes_uuid: 'result', status_category: 'completed' } };
test('Claude 只在结果之后本会话获得新焦点时撤下，旧摘要、中断和缺失焦点均不误清', () => {
  const req = new Requests();
  const row = inspect({ ...closed, lastFocusedAt: ts(5) }, req, null, ts(6));
  assert.equal(row.status, 'ready');
  assert.ok(!row.viewed);
  const after = inspect({ ...closed, lastFocusedAt: ts(7) }, req, row, ts(8));
  assert.ok(after.viewed);
  assert.equal(inspect({ ...closed, lastTurnCutShort: true }, req, row, ts(7)).status, 'interrupted');
  assert.equal(inspect({ ...closed, lastAssistantUuid: 'new' }, req, null, ts(6)).status, 'unknown');
  assert.equal(inspect({ ...closed, lastTurnEdgeAt: undefined }, req, null, ts(6)).status, 'unknown');
  const another = inspect({ ...closed, lastFocusedAt: ts(2) }, req, row, ts(8));
  assert.ok(!another.viewed);
});

test('Claude 本轮结束后的追问在查看后撤下，无需回复，旧焦点和未来时间无效', () => {
  const req = new Requests();
  for (const question of [
    { postTurnSummary: { status_category: 'blocked', asks_user: true } },
    { answerBox: { afterUuid: 'result', ask: true } }
  ]) {
    const session = { ...closed, ...question };
    for (const lastFocusedAt of [undefined, ts(4), ts(5), ts(12)]) {
      const row = inspect({ ...session, lastFocusedAt }, req, null, ts(11));
      assert.equal(row.status, 'input');
      assert.ok(!row.viewed);
    }
    const seen = inspect({ ...session, lastFocusedAt: ts(10) }, req, null, ts(11));
    assert.ok(seen.viewed);
    assert.ok(inspect(session, req, seen, ts(12)).viewed);
    const gap = inspect({ ...session, postTurnSummary: null }, req, seen, ts(13));
    assert.ok(inspect(session, req, gap, ts(14)).viewed);
  }
});

test('Claude 普通 blocked 摘要和旧消息的答题框只提示查看', () => {
  const session = { ...closed, postTurnSummary: { status_category: 'blocked' },
    answerBox: { afterUuid: 'older', ask: true } };
  assert.equal(inspect(session, new Requests(), null, ts(6)).status, 'ready');
});

test('Claude 同一会话先提问再申请授权，授权处理完后仍保留原问题', () => {
  const req = new Requests();
  const line = (n, s) => '2026-12-01 12:00:0' + n + '.4 [info] ' + s;
  const start = parseLogLine(line(0, 'Sending message to session local_abc')).at;
  req.line(line(1, 'Emitted tool permission request aaa for AskUserQuestion in session local_abc'));
  req.line(line(2, 'Emitted tool permission request bbb for Edit in session local_abc'));
  assert.equal(req.find('local_abc', start).kind, 'approval');
  req.line(line(3, 'Received permission response for bbb'));
  assert.equal(req.find('local_abc', start).kind, 'input');
  assert.equal(req.find('local_abc', start).at, start + 1000);
  req.line(line(4, 'Received permission response for aaa'));
  assert.equal(req.find('local_abc', start), undefined);
});

test('Claude 日志将两个并发请求分别匹配回复和撤回，毫秒按实际位数解析', () => {
  const req = new Requests();
  const line = (n, s) => '2026-12-01 12:00:0' + n + '.4 [info] ' + s;
  const start = parseLogLine(line(0, 'Sending message to session local_abc')).at;
  assert.equal(start % 1000, 400);
  req.line(line(1, 'Emitted tool permission request aaa for AskUserQuestion in session local_abc'));
  req.line(line(2, 'Emitted tool permission request bbb for Edit in session local_def'));
  assert.equal(req.find('local_abc', start).kind, 'input');
  assert.equal(req.find('local_def', start).kind, 'approval');
  req.line(line(3, 'Received permission response for aaa'));
  assert.equal(req.find('local_abc', start), undefined);
  assert.equal(req.find('local_def', start).kind, 'approval');
  req.line(line(4, 'Permission request bbb for Edit aborted'));
  assert.equal(req.pending.size, 0);
  assert.deepEqual(req.counts, { input: 1, approval: 1, answered: 2 });
});

test('过滤远程、普通聊天、归档、子会话和危险标题', () => {
  const valid = { sessionId: 'local_abc', recordKind: 'ccd', cliSessionId: 'a', cwd: 'C:\\demo', isArchived: false };
  assert.ok(localSession(valid, valid.sessionId));
  for (const patch of [{ recordKind: 'chat' }, { isArchived: true }, { isRemote: true },
    { parentSessionId: 'b' }, { cwd: '\\\\wsl$\\project' }]) {
    assert.ok(!localSession({ ...valid, ...patch }, valid.sessionId));
  }
  for (const value of ['ab\x1b[2J', 'test\nnext', 'C:\\secret', 'http://example.test', 'token:1234']) {
    assert.equal(short(value, 14), '');
  }
  assert.equal(short('测试屏幕', 3), '测试…');
});

test('命令行默认单次匿名采集，限制样本数和非法组合', () => {
  assert.deepEqual(options([]), { labels: false, json: false, samples: 1 });
  assert.equal(options(['--watch', '--once']), null);
  assert.equal(options(['--samples', '0']), null);
  assert.equal(options(['--samples', '10', '--json']).samples, 10);
});
