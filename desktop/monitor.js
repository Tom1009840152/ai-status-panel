'use strict';

const { fork } = require('node:child_process');
const path = require('node:path');
const { unavailable, petDisplay } = require('./frame');

function monitor(prefs, publish, petConfig) {
  let child, retry, received;
  let closed = false;
  const display = petDisplay(publish, petConfig);
  function offline() { display.send(unavailable(display.last, Date.now())); }
  function configure() {
    const last = display.last;
    if (prefs.anonymous && last) {
      // Scrub immediately even if the child is busy or unavailable.
      display.send({ ...last, rows: last.rows.map(t =>
        ({ ...t, title: '任务 ' + t.key, suffix: '', project: '匿名项目' })) });
    }
    if (child?.connected) {
      child.send({ anonymous: prefs.anonymous }, error => {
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
      if (msg.anonymous === prefs.anonymous && msg.frame) display.send(msg.frame);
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
    configurePet(config) { display.configure(config); },
    close() {
      closed = true;
      display.close();
      clearTimeout(retry);
      clearInterval(watchdog);
      if (child?.connected) child.disconnect();
      if (child && !child.killed) child.kill();
      child = null;
    }
  };
}

module.exports = { monitor };
