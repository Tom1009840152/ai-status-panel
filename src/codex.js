'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { children, query, under, firstRecord, tail, localPath, WINDOW } = require('./io');
const { codexLine, visibleState } = require('./turn');

const desktop = /^(Codex Desktop|codex_work_desktop)$/i;
const validId = /^[\w-]{1,100}$/;
const digest = value => createHash('sha256').update(value).digest('hex');
const INTERRUPTED_DISPLAY_MS = 30_000;

function catalog(root, labels) {
  const names = children(root, 'file').filter(f => /^state_\d+\.sqlite$/.test(f));
  const version = f => Number(f.match(/\d+/)[0]);
  const file = names.sort((a, b) => version(b) - version(a))[0];
  if (!file) throw new Error('NO_CATALOG');
  return query(path.join(root, file), db => {
    const receipts = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='thread_read_receipts'").get();
    const title = labels ? "CASE WHEN trim(t.name) NOT IN (trim(COALESCE(t.first_user_message,''))," +
      "trim(COALESCE(t.preview,'')),trim(COALESCE(t.title,''))) THEN t.name END" : 'NULL';
    const cols = receipts ? ', r.first_unread_turn, r.revision, r.last_published_turn' : '';
    const join = receipts ? ' LEFT JOIN thread_read_receipts r ON r.thread_id=t.id' : '';
    const rows = db.prepare('SELECT t.id, t.rollout_path AS file, t.updated_at*1000 AS updated, ' +
      title + ' AS label' + cols + ' FROM threads t' + join +
      " WHERE t.archived=0 AND t.source='vscode' AND t.thread_source='user'" +
      " AND lower(t.originator) IN ('codex desktop','codex_work_desktop')").all();
    return { rows, receipts };
  });
}

// If the database is locked we can still observe recent desktop rollouts. Never infer
// a read transition from filenames, disappearing files or an incomplete catalog.
function recentFiles(root, now) {
  const rows = [];
  for (let i = 0; i <= 1; i++) {
    const day = new Date(now - i * WINDOW);
    const dir = path.join(root, 'sessions', String(day.getFullYear()),
      String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'));
    if (!fs.existsSync(dir)) continue;
    for (const name of children(dir, 'file')) {
      const match = /^rollout-.*-([a-f0-9]{8}-[a-f0-9-]{27})\.jsonl$/i.exec(name);
      if (match) rows.push({ file: path.join(dir, name), id: match[1], updated: now });
    }
  }
  return rows;
}

function unreadSnapshot(root) {
  const rows = query(path.join(root, '.codex-global-state.sqlite'), db =>
    db.prepare("SELECT value FROM settings WHERE key='electron-thread-read-state-v1'").all());
  if (rows.length !== 1) return null;
  const value = JSON.parse(rows[0].value);
  if (value?.version !== 1 || !value.unreadByIdentity) return null;
  const domains = [];
  for (const [account, hosts] of Object.entries(value.unreadByIdentity)) {
    for (const [host, ids] of Object.entries(hosts || {})) {
      if (!host.startsWith('local:')) continue;
      if (!account || !Array.isArray(ids) || ids.some(i => typeof i !== 'string' || !validId.test(i))) return null;
      domains.push({ scope: digest(JSON.stringify([account, host])), ids: new Set(ids) });
    }
  }
  return domains.length === 1 ? domains[0] : null;
}

// Keep the thread-level unread edge separate from the exact turn receipt.
// The client can publish and acknowledge a turn between two sampler ticks.
function checkRead(state, row, global, startup, now = Date.now()) {
  const t = state.turn;
  const flag = global?.ids.has(row.id);
  const previous = state.snapshot;
  state.snapshot = global ? { scope: global.scope, flag } : null;
  if (global) t.readScope ??= global.scope;
  if (!t.end) return;
  const matched = row.last_published_turn === t.id && !!row.revision;
  const unread = matched && !!row.first_unread_turn;
  const sameScope = global && previous?.scope === global.scope;
  const originalScope = global && global.scope === t.readScope;
  // A late positive signal overrides a read inferred from settled snapshots.
  if (t.settledRead && (unread || (originalScope && flag))) {
    t.viewed = false;
    t.settledRead = false;
  }
  if (!sameScope) t.globalArmed = false;
  // A shared catalog may repeat the same unread row after an account switch.
  // Keep the revision and scope together until the original account returns.
  const sameReceiptScope = !t.receiptScope || t.receiptScope === global?.scope;
  if (sameReceiptScope && t.receipt && matched && row.first_unread_turn === null &&
      row.revision !== t.receipt) t.viewed = true;
  if (sameReceiptScope && unread) {
    t.receipt = row.revision;
    t.receiptScope ??= global?.scope ?? t.readScope;
  }
  if (global && flag && ((sameScope && previous.flag === false) || startup || (!previous && !t.checked))) {
    t.globalArmed = true;
  }
  t.checked = true;
  if (sameScope && previous.flag && !flag && t.globalArmed && !unread) t.viewed = true;
  // Aborts often leave the previous turn's receipt in place or publish none.
  // Expire only the display, never infer a read. A late unread can bring it back.
  if (t.phase === 'interrupted' && !t.receipt && !t.globalArmed) {
    if (flag || row.first_unread_turn) t.baseline = 'pending';
    else if (originalScope && now - t.end >= INTERRUPTED_DISPLAY_MS) t.baseline = 'quiet';
    return;
  }
  if (startup) {
    // Do not replay results already read before launch as new notifications.
    t.baseline = unread || flag ? 'pending' : matched && row.first_unread_turn === null ? 'quiet' : 'uncertain';
  }
  if (unread || t.globalArmed) t.baseline = 'pending';
  // Without an observed unread receipt, require two consecutive, identical
  // acknowledgements for this turn and no global unread flag on either poll.
  // A missing/corrupt snapshot cannot contribute to the pair.
  if (!t.viewed && !t.receipt && t.baseline !== 'quiet' && originalScope && !flag &&
      matched && row.first_unread_turn === null) {
    state.snapshot.readTurn = t.id;
    state.snapshot.readRevision = row.revision;
    if (sameScope && previous.readTurn === t.id && previous.readRevision === row.revision) {
      t.viewed = true;
      t.settledRead = true;
    }
  }
}

function meta(file, id) {
  const entry = firstRecord(file);
  const m = entry.payload;
  if (entry.type !== 'session_meta' || m?.id !== id || m.source !== 'vscode' ||
      m.thread_source !== 'user' || !desktop.test(m.originator) || !localPath(m.cwd)) return null;
  return { cwd: m.cwd };
}

class Codex {
  constructor(options) {
    this.root = options.codex;
    this.labels = options.labels;
    this.tracked = new Map();
  }

  scan(now) {
    this.started ??= now;
    const info = { catalog: false, receipts: false, global: false, scanned: 0, errors: 0,
      partial: 0, matched: 0, unread: 0, cleared: 0 };
    let rows, global, quota;
    try {
      const result = catalog(this.root, this.labels);
      rows = result.rows;
      info.catalog = true;
      info.receipts = result.receipts;
    } catch {
      try { rows = recentFiles(this.root, now); } catch { rows = []; info.errors++; }
    }
    if (info.catalog) {
      try { global = unreadSnapshot(this.root); info.global = !!global; } catch { /* optional */ }
    }
    if (global) {
      if (this.scope && global.scope !== this.scope) this.quotaSince = now;
      this.scope = global.scope;
    }
    const tasks = [];
    const found = new Set();
    for (const row of rows) {
      const id = row.id;
      if (!validId.test(id) || typeof row.file !== 'string' || !row.file.endsWith('.jsonl')) continue;
      let state = this.tracked.get(id);
      if (!state && row.updated < this.started - WINDOW) continue;
      try {
        if (!under(path.join(this.root, 'sessions'), row.file)) continue;
        const fresh = !state || state.file !== row.file;
        if (fresh) state = { file: row.file };
        const previous = state.turn;
        state.cursor = tail(row.file, state.cursor, clipped => {
          const header = meta(row.file, id);
          state.excluded = !header;
          state.cwd = header?.cwd;
          state.clipped = clipped;
          state.corrupt = false;
          state.turn = null;
          state.quota = null;
        }, bytes => { if (!state.excluded) codexLine(state, bytes, now); });
        if (state.excluded) continue;
        if (fresh) this.tracked.set(id, state);
        info.scanned++;
        if (state.quota && state.quota.at >= (this.quotaSince || 0) &&
            (!quota || state.quota.at > quota.at)) quota = state.quota;
        const t = state.turn;
        if (!t || state.corrupt) {
          if (state.clipped || state.corrupt) info.partial++;
          continue;
        }
        if (t.id === previous?.id && t !== previous) {
          for (const k of ['receipt', 'receiptScope', 'readScope', 'viewed', 'settledRead', 'baseline', 'globalArmed', 'checked']) {
            t[k] = previous[k];
          }
        }
        found.add(id);
        if (t.end) {
          if (row.last_published_turn === t.id) info.matched++;
          if ((row.last_published_turn === t.id && row.first_unread_turn) || global?.ids.has(id)) info.unread++;
        }
        const viewed = t.viewed;
        const startup = !previous && t.observedEnd && t.observedEnd < this.started;
        checkRead(state, row, global, startup, now);
        if (!viewed && t.viewed) info.cleared++;
        state.display = null;
        if (t.viewed || t.baseline === 'quiet' || (t.end && t.end < this.started - WINDOW)) continue;
        const status = visibleState(t, now);
        if (t.phase === 'ready' && t.baseline === 'uncertain') status.status = 'unknown';
        state.display = { id, cwd: state.cwd, label: row.label, start: t.start, ...status };
        tasks.push(state.display);
      } catch { info.errors++; }
    }
    for (const [id, state] of this.tracked) {
      if (found.has(id)) continue;
      state.snapshot = null;
      if (state.display) {
        if (state.display.status !== 'unknown') state.display = { ...state.display, status: 'unknown', since: now };
        tasks.push(state.display);
        info.partial++;
      }
    }
    const health = !info.catalog && !info.scanned ? 'unavailable'
      : !info.catalog || !(info.receipts || info.global) || info.errors || info.partial ? 'partial' : 'ok';
    return { tasks, quota, info: { health, ...info } };
  }
}

module.exports = { Codex, catalog, unreadSnapshot, checkRead, meta, recentFiles };
