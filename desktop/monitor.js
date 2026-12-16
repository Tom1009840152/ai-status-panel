'use strict';

const { fork } = require('node:child_process');
const path = require('node:path');
const { unavailable, petMotion } = require('./frame');

function monitor(prefs, publish) {
  let child, retry, last, received;
  let closed = false;
  function send(next) {
    last = { ...next, pet: petMotion(last, next.rows) };
    publish(last);
  }
  function offline() { send(unavailable(last, Date.now(), prefs)); }
  function configure() {
    if (prefs.anonymous && last) {
      // Scrub immediately even if the child is busy or unavailable.
      send({ ...last, clay: prefs.clay, rows: last.rows.map(t =>
        ({ ...t, title: '任务 ' + t.key, suffix: '', project: '匿名项目' })) });
    }
    if (child?.connected) {
      child.send({ anonymous: prefs.anonymous, clay: prefs.clay }, error => {
        if (error && !closed) offline();
      });
    }
  }
  function launch() {
    if (closed) return;
    received = Date.now();
    const worker = fork(path.join(__dirname, 'sampler.js'), [], {
      execPath: process.execPath, execArgv: ['--disable-warning=ExperimentalWarning'],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    });
    child = worker;
    worker.on('message', msg => {
      if (closed || worker !== child) return;
      received = Date.now();
      if (msg.failed) return offline();
      if (msg.anonymous === prefs.anonymous && msg.frame) send({ ...msg.frame, clay: prefs.clay });
    });
    function lost() {
      if (closed || worker !== child) return;
      child = null;
      offline();
      retry = setTimeout(launch, 3000);
    }
    worker.once('exit', lost);
    worker.once('error', lost);
    configure();
  }
  const watchdog = setInterval(() => {
    const age = Date.now() - received;
    if (age > 6000 && child) offline();
    if (age > 30000 && child) child.kill();
  }, 2000);
  launch();
  return {
    configure,
    close() {
      closed = true;
      clearTimeout(retry);
      clearInterval(watchdog);
      if (child?.connected) child.disconnect();
      if (child && !child.killed) child.kill();
      child = null;
    }
  };
}

module.exports = { monitor };
