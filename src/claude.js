'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { HOUR, WINDOW, readJson, tail, localPath, children } = require('./io');
const { parseLogLine } = require('./parsers');
const { currentWait } = require('./turn');
const { readClaudeQuota } = require('./quota');

const time = t => Number.isSafeInteger(t) && t > 0 ? t : 0;
const cleanId = /^local_[\w-]+$/;
const INTERRUPTED_DISPLAY_MS = 30_000;

function sessionFiles(root) {
  const files = [];
  for (const account of children(root, 'dir')) {
    const base = path.join(root, account);
    for (const org of children(base, 'dir')) {
      const dir = path.join(base, org);
      for (const name of children(dir, 'file')) {
        if (/^local_[\w-]+\.json$/.test(name)) files.push(path.join(dir, name));
      }
    }
  }
  return files;
}

function localSession(o, stem) {
  return o?.sessionId === stem && cleanId.test(stem) && !!o.cliSessionId &&
    (!o.recordKind || o.recordKind === 'ccd') && o.isArchived === false &&
    !o.isRemote && !o.remoteHost && !o.sshHost && !o.wslDistro && !o.parentSessionId &&
    !!o.cwd && localPath(o.cwd) && !(process.platform === 'win32' && o.cwd.startsWith('/'));
}

class Requests {
  constructor() {
    this.pending = new Map();
    this.counts = { input: 0, approval: 0, answered: 0 };
    this.resumed = new Map();
  }

  line(line) {
    const event = parseLogLine(line);
    if (!event || !Number.isFinite(event.at)) return;
    const { kind, sessionId, requestId, at } = event;
    if (kind === 'ask' && !this.pending.has(requestId)) {
      const type = event.tool === 'AskUserQuestion' ? 'input' : 'approval';
      this.pending.set(requestId, { sessionId, at, kind: type });
      this.counts[type]++;
    } else if (kind === 'answer') {
      const prior = this.pending.get(requestId);
      if (prior && at >= prior.at) {
        this.resumed.set(prior.sessionId, at);
        this.pending.delete(requestId);
        this.counts.answered++;
      }
    } else if (kind === 'end') {
      for (const [key, ask] of this.pending) {
        if (ask.sessionId === sessionId && at >= ask.at) this.pending.delete(key);
      }
    }
  }

  find(id, start) {
    const match = [...this.pending.values()].filter(r => r.sessionId === id && r.at >= start - 999);
    return currentWait(new Map(match.map((r, i) => [i, r])));
  }
}

function sameResult(previous, turn) {
  return previous?.start === turn.start && previous.end === turn.end && previous.assistant === turn.assistant;
}

function inspect(o, req, previous, now) {
  const open = time(o.turnOpenAt);
  const start = open || time(o.latestUserFrameAt);
  if (!start) return null;
  const edge = time(o.lastTurnEdgeAt);
  const focus = time(o.lastFocusedAt);
  const result = o.lastAssistantUuid;
  const same = previous?.start === start;
  const priorResult = same ? previous.priorResult
    : previous?.assistant || (open && o.postTurnSummaryFor === result ? result : null);
  const base = { start, assistant: result, since: start, status: 'unknown', end: 0, priorResult,
    receipt: same ? previous.receipt : null,
    expired: same ? previous.expired === true : false,
    focusWhileOpen: Math.max(same ? previous.focusWhileOpen || 0 : 0, open ? focus : 0) };
  if (open) {
    const ask = req.find(o.sessionId, start);
    if (ask) return { ...base, status: ask.kind, since: Math.max(start, ask.at) };
    const since = Math.max(start, req.resumed.get(o.sessionId) || 0);
    const last = Math.max(since, time(o.lastActivityAt));
    if (now - last >= HOUR) return { ...base, since: last + HOUR };
    return { ...base, status: 'running', since };
  }
  if (!edge || edge < start) return base;
  base.end = base.since = edge;
  if (o.lastTurnCutShort === true) {
    return { ...base, status: 'interrupted',
      expired: base.expired || now - edge >= INTERRUPTED_DISPLAY_MS };
  }
  const summary = o.postTurnSummary;
  const linked = !!result && !!summary &&
    (summary.summarizes_uuid || o.postTurnSummaryFor) === result &&
    (!o.postTurnSummaryFor || o.postTurnSummaryFor === result);
  if (!linked || priorResult === result) return base;
  const category = summary.status_category;
  if (category === 'failed' || category === 'error') return { ...base, status: 'failed' };
  const question = summary.asks_user === true || (o.answerBox?.afterUuid === result && o.answerBox.ask);
  if (!question && !['completed', 'review_ready', 'blocked'].includes(category)) return base;
  // A follow-up in a finished turn can be read without replying. Live requests
  // are handled above and still need a response, withdrawal or end of turn.
  // Retain the receipt across a temporarily missing summary. A replacement
  // message needs a newer focus even if the turn timestamps are identical.
  if (focus > edge && focus > base.focusWhileOpen && focus > (base.receipt?.focus || 0) && focus <= now) {
    base.receipt = { start, end: edge, assistant: result, focus };
  }
  return { ...base, status: question ? 'input' : 'ready', viewed: sameResult(base.receipt, base) };
}

class Claude {
  constructor(options) {
    this.root = options.claude;
    this.logs = options.logs;
    this.labels = options.labels;
    this.requests = new Requests();
    this.tracked = new Map();
    this.inactive = new Map();
  }

  readLog() {
    let newest, mtime = -1;
    for (const file of this.logs) {
      try {
        const stat = fs.statSync(file);
        if (stat.isFile() && stat.mtimeMs > mtime) { newest = file; mtime = stat.mtimeMs; }
      } catch { /* May be in Local or Roaming, depending on the app version. */ }
    }
    if (!newest) return false;
    this.logCursor = tail(newest, newest === this.log ? this.logCursor : null,
      () => { this.requests = new Requests(); },
      bytes => this.requests.line(bytes.toString('utf8')), 8 * 1024 * 1024);
    this.log = newest;
    return true;
  }

  scan(now) {
    this.started ??= now;
    const info = { index: false, log: false, scanned: 0, errors: 0, cleared: 0 };
    const tasks = [];
    let activity;
    const found = new Set();
    try { info.log = this.readLog(); } catch { info.errors++; }
    info.logEvents = { ...this.requests.counts };
    let files = [];
    try { files = sessionFiles(this.root); info.index = true; } catch { info.errors++; }
    for (const file of files) {
      try {
        const previous = this.tracked.get(file);
        // Avoid reopening every old account session once per second. Never cache
        // the raw JSON. A changed file is eligible immediately, even after archive.
        const stat = !previous && fs.statSync(file);
        const old = this.inactive.get(file);
        if (old && old.mtime === stat.mtimeMs && old.size === stat.size && now < old.until) continue;
        const o = readJson(file);
        const id = path.basename(file, '.json');
        if (!localSession(o, id) || (!previous &&
            Math.max(time(o.lastActivityAt), time(o.turnOpenAt), time(o.lastTurnEdgeAt)) < this.started - WINDOW)) {
          if (!previous) this.inactive.set(file, { mtime: stat.mtimeMs, size: stat.size, until: now + 60000 });
          continue;
        }
        this.inactive.delete(file);
        const at = Math.max(time(o.lastActivityAt), time(o.turnOpenAt), time(o.lastTurnEdgeAt));
        if (at <= now && (!activity || at > activity.at)) activity = { at, org: path.basename(path.dirname(file)) };
        const turn = inspect(o, this.requests, previous, now);
        if (!turn) continue;
        info.scanned++;
        if (previous && turn.start < previous.start) continue;
        found.add(file);
        if (turn.viewed && previous?.viewed === false && sameResult(previous, turn)) info.cleared++;
        this.tracked.set(file, turn);
        if (turn.viewed || turn.expired) continue;
        const label = this.labels && ['auto', 'tool'].includes(o.titleSource) ? o.title : null;
        turn.display = { id, cwd: localPath(o.originCwd) && o.originCwd || o.cwd,
          label, start: turn.start, status: turn.status, since: turn.since };
        tasks.push(turn.display);
      } catch { info.errors++; }
    }
    for (const [file, turn] of this.tracked) {
      if (found.has(file) || !turn.display) continue;
      if (turn.display.status !== 'unknown') turn.display = { ...turn.display, status: 'unknown', since: now };
      tasks.push(turn.display);
      info.errors++;
    }
    const health = !info.index ? 'unavailable' : info.errors || !info.log ? 'partial' : 'ok';
    return { tasks, quota: readClaudeQuota(this.root, now, activity), info: { health, ...info } };
  }
}

module.exports = { Claude, Requests, inspect, localSession };
