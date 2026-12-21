'use strict';

const { statusNames } = require('../src/status');

function health(value) {
  return ['ok', 'partial'].includes(value) ? value : 'unavailable';
}

function displayQuota(row, source) {
  const percent = n => Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;
  const fiveHour = percent(row?.fiveHour);
  const weekly = percent(row?.weekly);
  if (fiveHour === null && weekly === null) return null;
  const view = { fiveHour, weekly, stale: row.stale === true };
  if (source === 'codex' && weekly !== null) {
    if (row.weeklyOnly === true && row.fiveHour === null) view.weeklyOnly = true;
    if (Number.isSafeInteger(row.weeklyResetAt)) view.weeklyResetAt = row.weeklyResetAt;
  }
  return view;
}

// Only the display fields may reach the sandboxed renderer. Diagnostics stay in the sampler.
function frame(snapshot) {
  const rows = snapshot.tasks.map(task => {
    const status = Object.hasOwn(statusNames, task.status) ? task.status : 'unknown';
    const match = / · ([A-F0-9]{4})$/.exec(task.title);
    return { key: task.key, title: match ? task.title.slice(0, -match[0].length) : task.title,
      suffix: match?.[1] || '', project: task.project, source: task.source,
      status, label: statusNames[status], startedAt: task.startedAt, statusAt: task.statusAt };
  }).sort((a, b) => a.startedAt - b.startedAt || a.key.localeCompare(b.key));
  // Preserve a visible difference if long titles begin with the same characters.
  const prefixes = new Map();
  for (const t of rows) {
    const prefix = [...t.title].slice(0, 7).join('');
    const other = prefixes.get(prefix);
    if (other) {
      t.suffix = t.key.slice(0, 4);
      other.suffix = other.key.slice(0, 4);
    } else prefixes.set(prefix, t);
  }
  return { at: snapshot.at, rows,
    quotas: { codex: displayQuota(snapshot.quotas?.codex, 'codex'), claude: displayQuota(snapshot.quotas?.claude, 'claude') },
    codex: health(snapshot.sources.codex.health), claude: health(snapshot.sources.claude.health) };
}

function unavailable(previous, now) {
  return { at: now, codex: 'unavailable', claude: 'unavailable',
    quotas: { codex: null, claude: null },
    rows: (previous?.rows || []).map(t => ({ ...t, status: 'unknown', label: statusNames.unknown,
      statusAt: t.status === 'unknown' ? t.statusAt : now })) };
}

// Compare all pages. A null transition keeps the motion and its original deadline.
function petTransition(previous, rows) {
  const active = rows.filter(t => t.status === 'running');
  if (!active.length) return 'sleeping';
  const baseline = active.length > 1 ? 'typing' : 'thinking';
  if (!previous) return baseline;

  const before = new Map(previous.rows.map(t => [t.key, t]));
  const resumed = status => active.some(t => before.get(t.key)?.status === status);

  // Resuming a wait is more specific than starting another concurrent task.
  if (resumed('approval')) return 'building';
  if (resumed('input')) return 'typing';

  // One turn must still be running when a new one joins it. A cold start,
  // a missing task, or recovery from an unknown state isn't a launch.
  const continuing = active.some(t => {
    const prior = before.get(t.key);
    return prior?.status === 'running' && prior.startedAt === t.startedAt;
  });
  const started = active.some(t => {
    const prior = before.get(t.key);
    return !prior || prior.startedAt !== t.startedAt ||
      (prior.status !== 'running' && prior.status !== 'unknown');
  });
  if (continuing && started) return 'rocket';
  // A request can disappear without its task resuming (cancellation or removal).
  if (previous.pet === 'security' || previous.pet === 'confused') return baseline;
  if (started || previous.rows.filter(t => t.status === 'running').length !== active.length) return baseline;
  return null;
}

// The two timed motions share one timer. A pending request cancels it,
// and stays visible until the latest snapshot has no such requests.
function petDisplay(publish) {
  let last, timer;
  let pending = new Set();

  function finish() {
    timer = undefined;
    const working = last.rows.some(t => t.status === 'running');
    last = { ...last, pet: working ? 'typing' : 'sleeping' };
    publish(last);
  }

  function send(next) {
    const unfinished = new Set();
    let completed = false;
    for (const t of next.rows) {
      // A Claude summary can arrive a sample after the turn closes. Keep
      // tracking that task across 'unknown', without arming old unread rows.
      if (t.status === 'running' || t.status === 'input' || t.status === 'approval' ||
          (t.status === 'unknown' && pending.has(t.key))) unfinished.add(t.key);
      if (t.status === 'ready' && (pending.has(t.key) ||
          (last && t.startedAt > last.at && t.startedAt <= t.statusAt && t.statusAt <= next.at))) {
        completed = true;
      }
    }
    pending = unfinished;
    let motion = null;
    if (next.rows.some(t => t.status === 'approval')) motion = 'security';
    else if (next.rows.some(t => t.status === 'input')) motion = 'confused';
    else if (completed) motion = 'trophy';
    else if (last?.pet !== 'trophy') motion = petTransition(last, next.rows);
    if (motion) {
      clearTimeout(timer);
      timer = motion === 'rocket' || motion === 'trophy' ? setTimeout(finish, 15_000) : undefined;
    }
    last = { ...next, pet: motion ?? last.pet };
    publish(last);
  }

  return { send, get last() { return last; }, close() { clearTimeout(timer); } };
}

module.exports = { frame, unavailable, petDisplay };
