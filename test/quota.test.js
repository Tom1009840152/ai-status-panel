'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { HOUR } = require('../src/io');
const { codexQuota, claudeQuota, quotaView } = require('../src/quota');

const now = Date.parse('2026-12-16T03:00:00Z');
const windowOf = (minutes, used, resetsAt) => ({
  window_minutes: minutes, used_percent: used, resets_at: resetsAt
});
const usage = (primary, secondary, id = 'codex') => ({
  type: 'event_msg', timestamp: new Date(now).toISOString(),
  payload: { type: 'token_count', rate_limits: { limit_id: id, primary, secondary } }
});
const view = event => quotaView(codexQuota(event, now), now);

test('Codex 按窗口分钟数识别额度，周额度在 primary 也不会误填到 5 小时', () => {
  const week = windowOf(10080, 43);
  const short = windowOf(300, 23.75);
  const both = { fiveHour: 76, weekly: 57, stale: false };
  assert.deepEqual(view(usage(short, week)), both);
  assert.deepEqual(view(usage(week, short)), both);
  assert.deepEqual(view(usage(week, null)), { ...both, fiveHour: null, weeklyOnly: true });
  assert.deepEqual(view(usage(null, short, null)), { ...both, weekly: null });
  assert.equal(view(usage(short, week, 'other-model')), null);
  assert.equal(view(usage(windowOf(1440, 90), null)), null);
  assert.equal(view({ ...usage(short, week), type: 'response_item' }), null);
});

test('只有明确的 Codex 单周窗口才能标为无 5 小时限制，不能把坏数据或重置当成无限', () => {
  const week = windowOf(10080, 100, now / 1000 + 10);
  const sample = codexQuota(usage(null, week), now);
  const expected = { fiveHour: null, weekly: 0, weeklyResetAt: now + 10000, stale: false };
  assert.deepEqual(quotaView(sample, now), { ...expected, weeklyOnly: true });
  assert.equal(quotaView(sample, now + 10000), null);
  for (const other of [undefined, {}, windowOf(300, null), windowOf(300, 4, now / 1000), windowOf(60, 20)]) {
    assert.deepEqual(view(usage(week, other)), expected);
  }
  const claude = claudeQuota({ version: 2, samples: [{ t: now, u: { sd: 15 } }] }, now);
  assert.deepEqual(quotaView(claude, now), { fiveHour: null, weekly: 85, stale: false });
});

test('仅使用当前周窗口的重置时间，到期后不借用 5 小时窗口或推算下次时间', () => {
  const short = windowOf(300, 20, now / 1000 + 7200);
  const week = windowOf(10080, 62, now / 1000 + 3600);
  const both = { fiveHour: 80, weekly: 38, stale: false };
  const sample = codexQuota(usage(short, week), now);
  assert.deepEqual(quotaView(sample, now), { ...both, weeklyResetAt: now + HOUR });
  assert.deepEqual(quotaView(sample, now + HOUR), { fiveHour: 80, weekly: null, stale: true });
  assert.deepEqual(view(usage(short, windowOf(10080, 62))), both);
});

test('Codex 重置时间从样本时刻算起，异常日期不会随样本变旧而重新出现', () => {
  const sample = days => codexQuota(usage(windowOf(10080, 62, now / 1000 + days * 86400), null), now);
  const later = now + 24 * HOUR;
  assert.equal(quotaView(sample(7), later).weeklyResetAt, now + 168 * HOUR);
  const invalid = sample(8);
  for (const at of [now, later, later + HOUR]) {
    const row = quotaView(invalid, at);
    assert.equal(row.weekly, 38);
    assert.equal(row.weeklyResetAt, undefined);
  }
});

test('零用量和用尽都可显示，非法用量、错误时长和未来数据不伪造百分比', () => {
  assert.deepEqual(view(usage(windowOf(300, 0), windowOf(10080, 100))),
    { fiveHour: 100, weekly: 0, stale: false });
  for (const used of [null, undefined, -1, 101, '23', false, NaN, Infinity]) {
    assert.equal(view(usage(windowOf(300, used), null)), null);
  }
  assert.equal(view(usage(windowOf('300', 0), null)), null);
  assert.equal(view(usage(windowOf(300, 10, 'invalid'), null)), null);
  assert.equal(view({ ...usage(windowOf(300, 10)), timestamp: new Date(now + HOUR).toISOString() }), null);
});

test('额度独立过期，已过重置点不补满，旧样本标记待更新并限制最长显示时间', () => {
  const event = usage(windowOf(300, 9, now / 1000 + 30), windowOf(10080, 53));
  const sample = codexQuota(event, now);
  assert.equal(quotaView(sample, now + 29999).fiveHour, 91);
  assert.deepEqual(quotaView(sample, now + 30000), { fiveHour: null, weekly: 47, stale: false });
  assert.equal(quotaView(sample, now + HOUR / 2 - 1).stale, false);
  assert.equal(quotaView(sample, now + HOUR / 2).stale, true);
  assert.equal(quotaView(sample, now + HOUR * 168), null);
  const other = claudeQuota({ version: 2, samples: [{ t: now, u: { fh: 20, sd: 60 } }] }, now);
  assert.deepEqual(quotaView(other, now + HOUR * 5), { fiveHour: null, weekly: 40, stale: true });
});

test('Claude 取最新有效时刻的整个样本，不拼接不同组织或不同时刻的窗口', () => {
  const history = { version: 2, samples: [
    { t: now - 100, org: 'current', u: { fh: 11, sd: 51 } },
    { t: now - 150, org: 'old', u: { fh: 95, sd: 33 } },
    { t: now + 100, org: 'future', u: { fh: 99, sd: 98 } }, null
  ] };
  const read = activity => quotaView(claudeQuota(history, now, activity), now);
  assert.deepEqual(read({ at: now, org: 'current' }), { fiveHour: 89, weekly: 49, stale: false });
  assert.equal(read({ at: now, org: 'new-team' }), null);
  history.samples.push({ t: now, org: 'new-team', u: { fh: 0 } });
  assert.deepEqual(read(), { fiveHour: 100, weekly: null, stale: false });
  history.version = 3;
  assert.equal(read(), null);
  for (const bad of [null, {}, { version: 2, samples: {} }, { version: 2, samples: [null] }]) {
    assert.equal(claudeQuota(bad, now), null);
  }
});
