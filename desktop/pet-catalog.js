'use strict';

const fs = require('node:fs');
const path = require('node:path');

const WORKING = /^working-/;
const HTTP = /^(?:200|201|204|301|302|304|400|401|402|403|404|408|409|410|418|422|429|451|500|502|503|504)$/;
const EMOTIONS = new Set([
  'angry', 'bored', 'celebrating', 'cool', 'crying', 'dizzy', 'facepalm', 'happy',
  'laughing', 'love', 'mindblown', 'praying', 'scared', 'shrug', 'sad', 'sick',
  'smile', 'evil', 'surprised', 'yawning', 'embarrassed', 'confused', 'grumpy',
  'hopeful', 'jealous', 'hallucinating', 'skeptical'
]);
const SEASONAL = new Set([
  'valentine', 'halloween', 'christmas', 'new-year', 'spring', 'summer', 'autumn',
  'winter', 'thanksgiving'
]);

function title(id) {
  return id.split('-').map(word => word ? word[0].toUpperCase() + word.slice(1) : word).join(' ');
}

function category(id) {
  if (WORKING.test(id)) return 'Working';
  if (HTTP.test(id)) return 'HTTP Status';
  if (EMOTIONS.has(id)) return 'Emotions';
  if (SEASONAL.has(id)) return 'Seasonal';
  return 'Activities';
}

function listPetCatalog(directory = path.join(__dirname, '..', 'third_party', 'clawd-pet')) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && /^clawd-.+\.svg$/i.test(entry.name))
    .map(entry => entry.name.replace(/^clawd-|\.svg$/gi, ''))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .map(id => ({ id, label: title(id), category: category(id) }));
}

module.exports = { listPetCatalog };
