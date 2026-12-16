'use strict';

// Forked under the bundled runtime. No server, socket listener or app commands.
const { Probe } = require('../src/probe');
const { frame } = require('./frame');

const probe = new Probe();
let prefs;
let timer;
function tick() {
  clearTimeout(timer);
  const start = performance.now();
  try {
    const snapshot = probe.snapshot();
    if (process.connected) process.send({ frame: frame(snapshot, prefs), anonymous: prefs.anonymous });
  } catch {
    if (process.connected) process.send({ failed: true });
  }
  timer = setTimeout(tick, Math.max(50, 1000 - (performance.now() - start)));
}

process.on('message', options => {
  prefs = { anonymous: options.anonymous === true, clay: options.clay === true };
  probe.setLabels(!prefs.anonymous);
  tick();
});
process.on('disconnect', () => process.exit(0));
