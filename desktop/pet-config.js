'use strict';

const DEFAULT_PET_CONFIG = Object.freeze({
  rotationMinutes: 5,
  base: Object.freeze({
    zero: Object.freeze(['sleeping', 'yawning', 'crab-walking', 'cool', 'going-away']),
    one: Object.freeze(['working-streaming', 'coffee']),
    two: Object.freeze(['coding']),
    three: Object.freeze(['working-context-full']),
    four: Object.freeze(['working-typing']),
    fivePlus: Object.freeze(['working-overheated'])
  }),
  special: Object.freeze({
    approval: 'security',
    input: 'confused',
    completed: 'trophy',
    parallelStart: 'rocket'
  })
});

const BASE_KEYS = Object.freeze(['zero', 'one', 'two', 'three', 'four', 'fivePlus']);
const SPECIAL_KEYS = Object.freeze(['approval', 'input', 'completed', 'parallelStart']);

function uniqueStrings(value) {
  return [...new Set(Array.isArray(value) ? value.filter(item => typeof item === 'string') : [])];
}

function normalizePetConfig(data, catalog) {
  const available = new Set(Array.isArray(catalog) ? catalog : []);
  const valid = value => !available.size || available.has(value);
  const pool = (key, fallback) => {
    const selected = uniqueStrings(data?.base?.[key]).filter(valid);
    const result = selected.length ? selected : fallback.filter(valid);
    return result.length ? result : [...fallback];
  };
  const minutes = Number(data?.rotationMinutes);
  const rotationMinutes = Number.isFinite(minutes) ? Math.min(60, Math.max(1, Math.round(minutes))) : 5;
  const special = {};
  for (const key of SPECIAL_KEYS) {
    const value = data?.special?.[key];
    special[key] = typeof value === 'string' && valid(value) ? value : DEFAULT_PET_CONFIG.special[key];
  }
  return {
    rotationMinutes,
    base: Object.fromEntries(BASE_KEYS.map(key => [key, pool(key, DEFAULT_PET_CONFIG.base[key])])),
    special
  };
}

module.exports = { DEFAULT_PET_CONFIG, BASE_KEYS, SPECIAL_KEYS, normalizePetConfig };
