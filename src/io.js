'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const MB = 1024 * 1024;
const HOUR = 3600_000;
const WINDOW = 24 * HOUR;

function defaults() {
  const home = os.homedir();
  const roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const roots = new Set([process.env.LOCALAPPDATA, path.join(home, 'AppData', 'Local'), roaming]);
  return {
    codex: process.env.CODEX_HOME || path.join(home, '.codex'),
    claude: path.join(roaming, 'Claude', 'claude-code-sessions'),
    logs: [...roots].filter(Boolean).map(r => path.join(r, 'Claude', 'logs', 'main.log')),
  };
}

function children(dir, kind) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(e => !e.isSymbolicLink() && (kind === 'dir' ? e.isDirectory() : e.isFile()))
    .map(e => e.name);
}

function localPath(s) {
  return typeof s === 'string' && !/^(?:\\\\(?:\?\\UNC\\|[^?])|\/\/|(?:ssh|wsl|https?):)/i.test(s);
}

function under(root, file) {
  if (!localPath(file) || !path.isAbsolute(file)) return false;
  const relative = path.relative(fs.realpathSync.native(root), fs.realpathSync.native(file));
  return !!relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function query(file, fn) {
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false, timeout: 200 });
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY');
    return fn(db);
  } finally {
    db.close();
  }
}

function readJson(file) {
  if (fs.statSync(file).size > 4 * MB) throw new Error('OVERSIZE');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function firstRecord(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const data = Buffer.allocUnsafe(1024 * 1024);
    const n = fs.readSync(fd, data, 0, data.length, 0);
    const end = data.subarray(0, n).indexOf(10);
    if (end < 0) throw new Error('NO_HEADER');
    return JSON.parse(data.toString('utf8', 0, end));
  } finally {
    fs.closeSync(fd);
  }
}

// A cursor contains byte positions only. Re-read an incomplete line on the next tick.
// Revalidate file identity, size and a small checksum to detect replacement / copy-truncate.
function tail(file, cursor, onReset, consume, limit = 32 * MB) {
  const fd = fs.openSync(file, 'r');
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    const size = Number(stat.size);
    const identity = stat.dev + '/' + stat.ino + '/' + stat.birthtimeNs;
    const mark = pos => {
      const n = Math.min(pos, 64);
      const buf = Buffer.allocUnsafe(n);
      if (fs.readSync(fd, buf, 0, n, pos - n) !== n) throw new Error('SHORT_READ');
      return createHash('sha256').update(buf).digest('hex');
    };
    const reset = !cursor || cursor.identity !== identity || cursor.pos > size ||
      size - cursor.pos > limit || mark(cursor.pos) !== cursor.mark;
    let pos = reset ? Math.max(0, size - limit) : cursor.pos;
    if (reset) onReset(pos > 0);
    if (!reset && pos === size) return cursor;
    let skip = reset ? pos > 0 : cursor.skip;
    const buf = Buffer.allocUnsafe(Math.min(512 * 1024, size - pos));
    let carry = Buffer.alloc(0);
    while (pos < size) {
      const n = fs.readSync(fd, buf, 0, Math.min(buf.length, size - pos), pos);
      if (n === 0) throw new Error('SHORT_READ');
      pos += n;
      let offset = 0;
      while (offset < n) {
        const end = buf.subarray(0, n).indexOf(10, offset);
        const part = buf.subarray(offset, end < 0 ? n : end);
        if (!skip && part.length + carry.length > 4 * MB) {
          skip = true;
          carry = Buffer.alloc(0);
        }
        if (end < 0) {
          if (!skip) carry = Buffer.concat([carry, part]);
          break;
        }
        if (!skip) consume(carry.length ? Buffer.concat([carry, part]) : part);
        carry = Buffer.alloc(0);
        skip = false;
        offset = end + 1;
      }
    }
    pos -= carry.length;
    return { identity, pos, skip, mark: mark(pos) };
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { defaults, children, localPath, under, query, readJson, firstRecord, tail, HOUR, WINDOW };
