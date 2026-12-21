'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { HOUR, readJson } = require('./io');

// A provider's two windows are one observation. Never splice an absent window
// from another session, account, or older plan into the current observation.
const durations = { fiveHour: 5 * HOUR, weekly: 7 * 24 * HOUR };
const staleAfter = HOUR / 2;

function validTime(at, now) {
  return Number.isSafeInteger(at) && at > 0 && at <= now;
}

function reading(used, resetSeconds) {
  if (!Number.isFinite(used) || used < 0 || used > 100) return null;
  if (resetSeconds != null && (!Number.isSafeInteger(resetSeconds) || resetSeconds <= 0)) return null;
  return { remaining: Math.round(100 - used), resetAt: resetSeconds == null ? null : resetSeconds * 1000 };
}

function codexQuota(entry, now) {
  if (entry?.type !== 'event_msg' || entry.payload?.type !== 'token_count') return null;
  const limits = entry.payload.rate_limits;
  const at = Date.parse(entry.timestamp);
  if (!validTime(at, now) || !limits || (limits.limit_id != null && limits.limit_id !== 'codex')) return null;
  const sample = { at, fiveHour: null, weekly: null };
  // A weekly-only account can report its 7-day window in primary.
  for (const window of [limits.primary, limits.secondary]) {
    if (window?.window_minutes === 300) sample.fiveHour = reading(window.used_percent, window.resets_at);
    if (window?.window_minutes === 10080) sample.weekly = reading(window.used_percent, window.resets_at);
  }
  // Only an explicitly absent second window distinguishes a weekly-only plan
  // from a missing, malformed or expired five-hour reading.
  if (sample.weekly && (limits.primary === null || limits.secondary === null)) sample.weeklyOnly = true;
  return sample;
}

function claudeQuota(history, now, activity) {
  if (history?.version !== 2 || !Array.isArray(history.samples)) return null;
  let latest;
  for (const row of history.samples) {
    if (validTime(row?.t, now) && (!latest || row.t >= latest.t)) latest = row;
  }
  if (!latest || !latest.u) return null;
  // If Code has since moved to another organization, wait for its own poll.
  if (activity && activity.at > latest.t && latest.org && activity.org !== latest.org) return null;
  return { at: latest.t, fiveHour: reading(latest.u.fh), weekly: reading(latest.u.sd) };
}

function readClaudeQuota(sessionsRoot, now, activity) {
  try {
    const file = path.join(path.dirname(sessionsRoot), 'plan-usage-history.json');
    if (!fs.lstatSync(file).isFile()) return null;
    return claudeQuota(readJson(file), now, activity);
  } catch {
    // Optional history can be absent, locked or mid-write. Never fail task sampling.
    return null;
  }
}

function quotaView(sample, now) {
  if (!sample || !validTime(sample.at, now)) return null;
  const age = now - sample.at;
  function remaining(key) {
    const value = sample[key];
    if (!value || age >= durations[key] || (value.resetAt != null && now >= value.resetAt)) return null;
    return value.remaining;
  }
  const fiveHour = remaining('fiveHour');
  const weekly = remaining('weekly');
  if (fiveHour === null && weekly === null) return null;
  const view = { fiveHour, weekly, stale: age >= staleAfter };
  if (sample.weeklyOnly && weekly !== null && fiveHour === null) view.weeklyOnly = true;
  const reset = sample.weekly?.resetAt;
  if (weekly !== null && Number.isSafeInteger(reset) && reset > now && reset <= sample.at + durations.weekly) {
    view.weeklyResetAt = reset;
  }
  return view;
}

module.exports = { codexQuota, claudeQuota, readClaudeQuota, quotaView };
