'use strict';

const { statusNames } = require('../src/status');
const { DEFAULT_PET_CONFIG, normalizePetConfig } = require('./pet-config');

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

function baseKey(count) {
  if (count === 0) return 'zero';
  if (count === 1) return 'one';
  if (count === 2) return 'two';
  if (count === 3) return 'three';
  if (count === 4) return 'four';
  return 'fivePlus';
}

// Compare all pages and report only the launch transition. Base motions are
// selected from the configured pool in petDisplay, so a single long-running
// task can rotate without producing another task event.
function petTransition(previous, rows) {
  const active = rows.filter(t => t.status === 'running');
  if (!previous || !active.length) return null;

  const before = new Map(previous.rows.map(t => [t.key, t]));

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
  return null;
}

// Celebration motions use one deadline. A pending request cancels it,
// and stays visible until the latest snapshot has no such requests.
function petDisplay(publish, initialConfig = DEFAULT_PET_CONFIG) {
  let last, timer, rotationTimer;
  let config = normalizePetConfig(initialConfig);
  let pending = new Set();
  let blockingSpecial;
  let currentBaseKey, currentBaseMotion;

  function clearRotation() {
    clearTimeout(rotationTimer);
    rotationTimer = undefined;
  }

  function poolFor(rows) {
    const count = rows.filter(t => t.status === 'running').length;
    const key = baseKey(count);
    return { key, pool: config.base[key] };
  }

  function choose(pool, previous) {
    const options = pool.length > 1 ? pool.filter(motion => motion !== previous) : pool;
    return options[Math.floor(Math.random() * options.length)] || pool[0];
  }

  function scheduleRotation() {
    clearRotation();
    if (!last || blockingSpecial || timer) return;
    const { pool } = poolFor(last.rows);
    if (pool.length < 2) return;
    rotationTimer = setTimeout(() => {
      rotationTimer = undefined;
      if (!last || blockingSpecial || timer) return;
      const current = poolFor(last.rows);
      if (current.key !== currentBaseKey) return;
      currentBaseMotion = choose(current.pool, currentBaseMotion);
      last = { ...last, pet: currentBaseMotion };
      publish(last);
      scheduleRotation();
    }, config.rotationMinutes * 60_000);
  }

  function baseMotion(rows, force = false) {
    const current = poolFor(rows);
    if (force || current.key !== currentBaseKey || !current.pool.includes(currentBaseMotion)) {
      currentBaseKey = current.key;
      currentBaseMotion = choose(current.pool, currentBaseMotion);
    }
    return currentBaseMotion;
  }

  function publishBase(rows, force = false, at = last?.at) {
    clearRotation();
    last = { ...last, ...(at === undefined ? {} : { at }), rows, pet: baseMotion(rows, force) };
    publish(last);
    scheduleRotation();
  }

  function celebration(motion, rows, at) {
    blockingSpecial = undefined;
    clearRotation();
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (last) publishBase(last.rows, true, last.at);
    }, 15_000);
    last = { ...last, ...(at === undefined ? {} : { at }), rows, pet: motion };
    publish(last);
  }

  function persistent(motion, rows, at) {
    clearTimeout(timer);
    timer = undefined;
    clearRotation();
    blockingSpecial = motion;
    last = { ...last, ...(at === undefined ? {} : { at }), rows, pet: motion };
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
    const approval = next.rows.some(t => t.status === 'approval');
    const input = next.rows.some(t => t.status === 'input');
    if (approval) return persistent(config.special.approval, next.rows, next.at);
    if (input) return persistent(config.special.input, next.rows, next.at);

    const wasBlocking = !!blockingSpecial;
    blockingSpecial = undefined;
    if (wasBlocking && !completed) return publishBase(next.rows, true, next.at);

    if (completed) return celebration(config.special.completed, next.rows, next.at);
    const launch = petTransition(last, next.rows) === 'rocket';
    if (launch && last?.pet !== config.special.completed) {
      return celebration(config.special.parallelStart, next.rows, next.at);
    }
    if (timer) {
      last = { ...next, pet: last.pet };
      publish(last);
      return;
    }
    publishBase(next.rows, false, next.at);
  }

  function configure(nextConfig) {
    config = normalizePetConfig(nextConfig);
    currentBaseKey = undefined;
    currentBaseMotion = undefined;
    clearRotation();
    if (last && !blockingSpecial && !timer) publishBase(last.rows, true);
  }

  return {
    send, configure, get last() { return last; },
    close() { clearTimeout(timer); clearRotation(); }
  };
}

module.exports = { frame, unavailable, petDisplay };
