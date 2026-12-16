'use strict';

const path = require('node:path');
const { randomBytes, createHmac } = require('node:crypto');
const { defaults } = require('./io');
const { Codex } = require('./codex');
const { Claude } = require('./claude');
const { quotaView } = require('./quota');

const { statusNames } = require('./status');

function short(value, length) {
  if (typeof value !== 'string' || value.length > 100 || /[\p{Cc}\p{Cf}]/u.test(value) ||
    /[\\/<>{}=\x60]|https?:|@|(?:password|token|secret|api[_-]?key|密钥|密码)|[a-z0-9_-]{30,}/i.test(value)) return '';
  const text = value.trim().replace(/\s+/g, ' ');
  return [...text].length > length ? [...text].slice(0, length - 1).join('') + '…' : text;
}

class Probe {
  constructor(options = {}) {
    const config = { ...defaults(), ...options };
    this.labels = config.labels === true;
    this.salt = randomBytes(32);
    this.sources = { codex: new Codex(config), claude: new Claude(config) };
  }

  code(value) {
    return createHmac('sha256', this.salt).update(value).digest('hex').slice(0, 6).toUpperCase();
  }

  setLabels(enabled) {
    this.labels = enabled === true;
    for (const source of Object.values(this.sources)) source.labels = this.labels;
  }

  snapshot(now = Date.now()) {
    const began = performance.now();
    const tasks = [];
    const sources = {};
    const quotas = {};
    for (const [source, monitor] of Object.entries(this.sources)) {
      const begin = performance.now();
      const result = monitor.scan(now);
      quotas[source] = quotaView(result.quota, now);
      sources[source] = { ...result.info, ms: Math.round(performance.now() - begin) };
      for (const t of result.tasks) {
        const key = this.code(source + '/' + t.id);
        const normalized = path.win32.normalize(t.cwd || '.').replace(/^\\\\\?\\/, '').replace(/\\$/, '').toLowerCase();
        const name = this.labels && short(path.win32.basename(t.cwd || ''), 14);
        const project = name || '项目 ' + this.code(normalized);
        const title = this.labels && short(t.label, 22);
        // Explicit allowlist. Internal ids, paths, raw log lines and request data never cross this boundary.
        tasks.push({ source, key, project, title: title || '任务 ' + key, status: t.status,
          startedAt: t.start, statusAt: t.since, seconds: Math.floor(Math.max(0, now - t.since) / 1000) });
      }
    }
    const seen = new Map();
    for (const t of tasks) seen.set(t.title, (seen.get(t.title) || 0) + 1);
    for (const t of tasks) if (seen.get(t.title) > 1) t.title += ' · ' + t.key.slice(0, 4);
    tasks.sort((a, b) => a.startedAt - b.startedAt || a.key.localeCompare(b.key));
    return { at: now, elapsedMs: Math.round(performance.now() - began), sources, tasks, quotas };
  }
}

module.exports = { Probe, statusNames, short };
