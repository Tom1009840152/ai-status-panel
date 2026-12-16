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
  if (source === 'codex' && row.weeklyOnly === true && row.fiveHour === null && weekly !== null) {
    view.weeklyOnly = true;
  }
  return view;
}

// Only the display fields may reach the sandboxed renderer. Diagnostics stay in the sampler.
function frame(snapshot, prefs) {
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
  return { at: snapshot.at, rows, clay: prefs.clay,
    quotas: { codex: displayQuota(snapshot.quotas?.codex, 'codex'), claude: displayQuota(snapshot.quotas?.claude, 'claude') },
    codex: health(snapshot.sources.codex.health), claude: health(snapshot.sources.claude.health) };
}

function unavailable(previous, now, prefs) {
  return { at: now, codex: 'unavailable', claude: 'unavailable', clay: prefs.clay,
    quotas: { codex: null, claude: null },
    rows: (previous?.rows || []).map(t => ({ ...t, status: 'unknown', label: statusNames.unknown,
      statusAt: t.status === 'unknown' ? t.statusAt : now })) };
}

// Compare the complete snapshots, before pagination. The pet represents an
// observed transition, not a guess about the contents of an ongoing task.
function petMotion(previous, rows) {
  const active = rows.filter(t => t.status === 'running');
  if (!active.length) return 'sleeping';

  const before = new Map(previous?.rows.map(t => [t.key, t]));
  const resumed = status => active.some(t => before.get(t.key)?.status === status);
  const stopped = status => rows.some(t => t.status === status && before.get(t.key)?.status === 'running');

  // Resuming a wait is more specific than starting another concurrent task.
  if (resumed('approval')) return 'building';
  if (resumed('input')) return 'typing';
  if (stopped('approval') || stopped('input')) return 'debugger';
  if (stopped('ready')) return 'carrying';

  const started = active.some(t => {
    const prior = before.get(t.key);
    return prior?.status !== 'running' || prior.startedAt !== t.startedAt;
  });
  // A disappeared row or a lost signal isn't evidence that a result arrived.
  const changedCount = previous?.rows.filter(t => t.status === 'running').length !== active.length;
  if (started || changedCount || !previous?.pet) return active.length > 1 ? 'juggling' : 'thinking';
  return previous.pet;
}

module.exports = { frame, unavailable, petMotion };
