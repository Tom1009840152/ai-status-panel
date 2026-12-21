'use strict';

const { turnIdOf, answeredQuestions } = require('./parsers');
const { HOUR } = require('./io');
const { codexQuota } = require('./quota');

function wait(turn, id, kind, at) {
  if (id && !turn.asks.has(id)) turn.asks.set(id, { kind, at });
}

function resolve(turn, id, at) {
  if (turn.asks.delete(id) && !turn.asks.size) turn.since = at;
}

function currentWait(asks) {
  const all = [...asks.values()];
  return all.find(a => a.kind === 'approval') || all[0];
}

function codexEvent(state, entry) {
  const p = entry.payload;
  const at = Date.parse(entry.timestamp);
  if (!p || !Number.isFinite(at)) return;
  const id = turnIdOf(p);
  if (id && p.root_turn_id && p.root_turn_id !== id) return;
  const t = state.turn;
  if (entry.type === 'event_msg' && p.type === 'task_started') {
    const start = p.started_at * 1000 || at;
    if (!id || (t && (id === t.id || start < t.start || at < t.beganAt || (t.end && at < t.end)))) return;
    state.turn = { id, start, since: start, beganAt: at, last: at, phase: 'running', asks: new Map() };
    return;
  }
  if (!t || t.end || (id && id !== t.id) || at < t.beganAt) return;
  t.last = Math.max(t.last, at);
  const key = p.call_id || p.request_id || p.id;
  if (entry.type === 'response_item') {
    if (p.type === 'function_call' && p.name === 'request_user_input') wait(t, key, 'input', at);
    if (p.type === 'function_call_output') resolve(t, key, at);
    return;
  }
  if (entry.type !== 'event_msg') return;
  switch (p.type) {
    case 'task_complete':
    case 'turn_aborted':
    case 'task_failed':
      // A terminal event without a matching primary turn cannot close another turn.
      if (id !== t.id) return;
      t.end = Math.max(t.start, p.completed_at * 1000 || at);
      t.observedEnd = at;
      t.since = t.end;
      // task_complete can carry a terminal error, even with partial output.
      // Keep only the specific flag needed by the panel, never the raw error.
      if (p.type === 'turn_aborted') t.phase = 'interrupted';
      else if (p.type === 'task_failed' || p.error) {
        t.phase = 'failed';
        t.usageLimitExceeded = p.error?.codex_error_info === 'usage_limit_exceeded';
      } else {
        t.phase = typeof p.last_agent_message === 'string' && p.last_agent_message.trim() ? 'ready' : 'unknown';
      }
      t.asks.clear();
      break;
    case 'exec_approval_request':
    case 'apply_patch_approval_request':
      wait(t, key, 'approval', at);
      break;
    case 'request_user_input':
    case 'elicitation_request':
      wait(t, key, 'input', at);
      break;
    case 'exec_command_begin':
    case 'patch_apply_begin':
    case 'request_user_input_response':
    case 'approval_response':
    case 'request_cancelled':
      resolve(t, key, at);
      break;
    case 'item_completed':
      if (p.item?.type === 'AgentMessage' && p.item.id && Array.isArray(p.item.questions)) {
        p.item.questions.forEach((_, i) => wait(t,
          JSON.stringify(['request_user_input_async', p.item.id, i]), 'input', at));
      }
      if (p.item?.type === 'UserMessage') {
        for (const q of answeredQuestions(p.item.content)) resolve(t, q, at);
      }
      break;
    // A generic error may be retried. Only a terminal failure closes the turn.
  }
}

function codexLine(state, bytes, now = Date.now()) {
  const prefix = bytes.toString('utf8', 0, 240);
  if (!/"type"\s*:\s*"(event_msg|response_item)"/.test(prefix)) return;
  if (prefix.includes('"token_count"') && prefix.includes('"event_msg"')) {
    try {
      const sample = codexQuota(JSON.parse(bytes.toString('utf8')), now);
      if (sample && (!state.quota || sample.at >= state.quota.at)) state.quota = sample;
    } catch { /* An invalid usage record is not a broken task. */ }
  }
  if (!/task_started|task_complete|turn_aborted|task_failed|item_completed|approval_request|request_user_input|elicitation_request|exec_command_begin|patch_apply_begin|approval_response|request_cancelled|function_call_output/.test(prefix)) {
    if (state.turn && !state.turn.end) {
      const stamp = Date.parse(/"timestamp"\s*:\s*"([^"]+)"/.exec(prefix)?.[1]);
      if (Number.isFinite(stamp)) state.turn.last = Math.max(state.turn.last, stamp);
    }
    return;
  }
  let entry;
  try { entry = JSON.parse(bytes.toString('utf8')); }
  catch { state.corrupt = true; return; }
  codexEvent(state, entry);
}

function visibleState(t, now) {
  const ask = currentWait(t.asks);
  if (ask) return { status: ask.kind, since: ask.at };
  if (t.phase === 'running' && now - t.last >= HOUR) return { status: 'unknown', since: t.last + HOUR };
  return { status: t.usageLimitExceeded ? 'limited' : t.phase, since: t.since };
}

module.exports = { codexEvent, codexLine, visibleState, currentWait };
