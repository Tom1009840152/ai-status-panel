'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { listPetCatalog } = require('../desktop/pet-catalog');

test('桌宠目录使用官网五类筛选', () => {
  const catalog = listPetCatalog();
  assert.equal(catalog.length, 164);
  assert.deepEqual([...new Set(catalog.map(item => item.category))].sort(),
    ['Activities', 'Emotions', 'HTTP Status', 'Seasonal', 'Working'].sort());
  for (const [id, category] of [
    ['happy', 'Emotions'], ['coding', 'Activities'], ['working-streaming', 'Working'],
    ['christmas', 'Seasonal'], ['404', 'HTTP Status']
  ]) assert.equal(catalog.find(item => item.id === id)?.category, category);
});
