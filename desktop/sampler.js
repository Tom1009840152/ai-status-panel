'use strict';

// Forked under the bundled runtime. No server, socket listener or app commands.
const { Probe } = require('../src/probe');
const { frame } = require('./frame');

const probe = new Probe();
let anonymous;
let timer;
function tick() {
  clearTimeout(timer);
  const start = performance.now();
  try {
    if (process.connected) process.send({ frame: frame(probe.snapshot()), anonymous });
  } catch {
    if (process.connected) process.send({ failed: true });
  }
  timer = setTimeout(tick, Math.max(50, 1000 - (performance.now() - start)));
}

process.on('message', options => {
  anonymous = options.anonymous === true;
  probe.setLabels(!anonymous);
  tick();
});
process.on('disconnect', () => process.exit(0));
