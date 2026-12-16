'use strict';

// Aggregate-only diagnostics using exactly the same parsers as the live monitor.
const path = require('node:path');
const { defaults, under, tail, WINDOW } = require('./io');
const { catalog, recentFiles, meta } = require('./codex');
const { codexLine } = require('./turn');
const { Claude } = require('./claude');

function replay(config = defaults(), now = Date.now()) {
  const codex = { catalog: true, files: 0, clipped: 0, errors: 0, started: 0, ready: 0,
    interrupted: 0, failed: 0, unknown: 0, input: 0, approval: 0, resolved: 0, expired: 0 };
  let files;
  try { files = catalog(config.codex, false).rows; }
  catch {
    codex.catalog = false;
    try { files = recentFiles(config.codex, now); } catch { files = []; codex.errors++; }
  }
  for (const row of files) {
    if (row.updated < now - WINDOW || !row.file?.endsWith('.jsonl')) continue;
    try {
      if (!under(path.join(config.codex, 'sessions'), row.file) || !meta(row.file, row.id)) continue;
      const state = {};
      tail(row.file, null, clipped => { if (clipped) codex.clipped++; }, bytes => {
        const previous = state.turn;
        const wasOpen = previous && !previous.end;
        const pending = previous?.asks.size || 0;
        codexLine(state, bytes);
        const t = state.turn;
        if (!t) return;
        if (previous !== t) { codex.started++; codex.expired += pending; }
        if (wasOpen && previous === t && t.end) {
          codex[t.phase]++;
          codex.expired += pending;
        } else if (t.asks.size > pending) {
          const newest = [...t.asks.values()].at(-1);
          codex[newest.kind] += t.asks.size - pending;
        } else if (previous === t && t.asks.size < pending) {
          codex.resolved += pending - t.asks.size;
        }
      }, 128 * 1024 * 1024);
      if (state.corrupt) codex.errors++;
      codex.files++;
    } catch { codex.errors++; }
  }
  const cc = new Claude(config);
  let log = false;
  try { log = cc.readLog(); } catch { /* No raw errors in diagnostics. */ }
  return { codex, claude: { log, ...cc.requests.counts, pending: cc.requests.pending.size } };
}

if (require.main === module) {
  try { console.log(JSON.stringify(replay(), null, 2)); }
  catch { console.error('回放失败，已省略路径和原始记录。'); process.exitCode = 1; }
}
module.exports = { replay };
