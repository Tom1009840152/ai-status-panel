'use strict';

// Packaged self-test runs only with --self-test. Capture synthetic rows only.
// The live check writes counts, source health and availability only, never usage values.
const fs = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { execFileSync } = require('node:child_process');
const { brightnessMenu } = require('./brightness');
const { createPanel } = require('./window');
const { monitor } = require('./monitor');
const { frame, petDisplay } = require('./frame');
const { statusNames } = require('../src/status');
const { placement, preferences } = require('./layout');
const { screen, Menu } = require('electron');

function ensure(condition, detail) {
  if (!condition) throw new Error('Check failed: ' + detail);
}

function sample(count) {
  const data = [
    ['排查订单超时', '订单中心', 'codex', 'ready', 750, 37],
    ['调整优惠规则', '订单中心', 'claude', 'input', 581, 41],
    ['补齐接口示例', '文档站', 'claude', 'running', 317, 317],
    ['修复退款金额', '订单中心', 'codex', 'ready', 279, 8],
    ['升级构建依赖', '文档站', 'codex', 'approval', 177, 12],
    ['适配移动端首页', '商城前端', 'codex', 'running', 98, 98],
    ['同步设计文档', '文档站', 'claude', 'running', 76, 76]
  ];
  const at = Date.now();
  const reset = new Date(at);
  reset.setDate(reset.getDate() + 1);
  reset.setHours(11, 25, 30, 0);
  return frame({ at, sources: { codex: { health: 'ok' }, claude: { health: 'ok' } },
    quotas: { codex: { fiveHour: null, weekly: 49, weeklyOnly: true, weeklyResetAt: reset.getTime() },
      claude: { fiveHour: 15, weekly: 51 } },
    tasks: data.slice(0, count).map(([title, project, source, status, started, age], i) =>
      ({ key: 'A00' + i + 'EE', source, title, project, status, startedAt: at - started * 1000, statusAt: at - age * 1000 })) });
}

async function verify(dir) {
  const report = { layouts: [] };
  // Use a real native submenu but route every click to --preview. It exits
  // before enumerating USB devices, even on a machine with a connected LCD.
  const previews = [];
  const brightness = brightnessMenu(Menu, msg => { throw new Error(msg); }, level => {
    const out = execFileSync(path.join(__dirname, 'WaveshareBrightness.exe'), ['--preview', String(level)],
      { windowsHide: true, encoding: 'utf8', timeout: 5000 });
    const hex = n => n.toString(16).toUpperCase().padStart(2, '0');
    const raw = Math.floor(level * 255 / 100);
    const packet = '09-08-F7-' + hex(raw) + '-' + hex(255 - raw);
    ensure(out.trim().split(/\r?\n/).join(',') === ['09-08-F7-00-FF', packet, packet].join(','), 'brightness packets');
    previews.push(level);
  });
  const items = brightness.submenu.items;
  ensure(items.length === 10 && items.every(item => !item.checked) && !previews.length, 'no automatic brightness');
  for (const item of items) {
    item.click();
    await delay(0);
    ensure(item.checked && items.filter(entry => entry.checked).length === 1, 'brightness checkbox');
  }
  ensure(previews.join() === '10,20,30,40,50,60,70,80,90,100', 'brightness menu levels');
  report.brightnessPreview = previews;
  const prefs = preferences({ anonymous: true });
  const realBounds = placement(screen.getPrimaryDisplay().workArea);
  report.defaultSize = [realBounds.width, realBounds.height];
  const win = await createPanel(realBounds, prefs, true);
  const wc = win.webContents;
  const exec = js => wc.executeJavaScript(js);
  const display = petDisplay(next => wc.send('panel:frame', next), {
    rotationMinutes: 5,
    base: {
      zero: ['sleeping'], one: ['working-streaming'], two: ['coding'],
      three: ['working-context-full'], four: ['working-typing'], fivePlus: ['working-overheated']
    },
    special: { approval: 'security', input: 'confused', completed: 'trophy', parallelStart: 'rocket' }
  });
  const send = async data => {
    display.send(data);
    await delay(160);
  };
  const capture = async name => {
    const image = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No offscreen paint')), 4000);
      wc.once('paint', (_event, _dirty, bitmap) => {
        clearTimeout(timer);
        resolve(bitmap);
      });
      wc.invalidate();
    });
    ensure(!image.isEmpty(), 'empty synthetic capture');
    fs.writeFileSync(path.join(dir, name + '.png'), image.toPNG());
  };
  const inspect = async () => exec('(' + function () {
    const q = selector => document.querySelector(selector);
    const rect = el => el.getBoundingClientRect();
    const visible = [...document.querySelectorAll('.task:not([hidden])')];
    const pet = rect(q('.ep-clawd')), balance = rect(q('#quotas'));
    const sprite = q('#pet-motion');
    const meters = [...document.querySelectorAll('.meter')];
    const reset = q('#weekly-reset');
    const within = (a, b) => a.left >= b.left - 1 && a.right <= b.right + 1 &&
      a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
    return {
      size: [innerWidth, innerHeight], count: visible.length,
      petTop: Math.round(pet.top), pet: sprite.dataset.motion,
      page: q('#pager').hidden ? null : q('#pager').textContent,
      statuses: visible.map(el => el.dataset.status),
      noOverlap: visible.every(el => {
        const r = cls => rect(el.querySelector('.' + cls));
        return r('name').right < r('status').left && r('meta').right < r('duration').left &&
          r('duration').bottom < balance.top && within(r('data'), rect(el)) &&
          el.querySelector('.status').scrollWidth <= el.querySelector('.status').clientWidth + 1 &&
          el.querySelector('.duration').scrollWidth <= el.querySelector('.duration').clientWidth + 1;
      }) && !q('footer') && meters.length === 4 && meters.every(el => {
        const r = cls => rect(el.querySelector('.' + cls));
        return within(rect(el), balance) && r('period').right < r('value').left &&
          r('value').bottom < r('track').top && r('track').bottom < pet.top &&
          el.scrollWidth <= el.clientWidth + 1 && rect(el.parentNode.querySelector('.brand')).right < rect(el).left;
      }) && (reset.hidden || (within(rect(reset), rect(q('#codex'))) &&
        rect(reset).top > rect(q('#codex .meter:last-child .track')).bottom &&
        Math.abs(rect(reset).right - rect(q('#codex .meter:last-child .track')).right) < 1)) &&
        rect(q('#codex')).bottom < rect(q('#claude')).top &&
        rect(q('.accounts')).bottom < pet.top && pet.bottom < innerHeight &&
        rect(q('#clock')).right < rect(q('.date')).left,
      inert: !q('button, input, a, [contenteditable]') && !document.getAnimations().length,
      petLoaded: sprite.naturalWidth > 0 && sprite.src.startsWith('file:') &&
        sprite.getClientRects().length === 1 && !q('#pet-fallback').getClientRects().length &&
        getComputedStyle(sprite).filter === 'none',
      safe: typeof require === 'undefined' && typeof process === 'undefined' && Object.keys(window.panel).join() === 'listen',
      empty: !q('#empty').hidden, health: [q('#codex').dataset.health, q('#claude').dataset.health]
    };
  }.toString() + ')()');
  async function verifyPets() {
    await send(sample(0));
    const example = sample(2);
    const box = await exec(`(() => {
      const r = document.querySelector('.ep-clawd').getBoundingClientRect();
      return { x: Math.ceil(r.left), y: Math.ceil(r.top), width: Math.floor(r.width), height: Math.floor(r.height) };
    })()`);
    report.pets = [];
    report.afterTrophy = [];
    for (const [left, right, motion, after] of [
      ['running', 'ready', 'working-streaming'], ['running', 'running', 'rocket', 'coding'],
      ['running', 'approval', 'security'], ['running', 'running', 'coding'],
      ['ready', 'running', 'trophy', 'working-streaming'], ['ready', 'input', 'confused'],
      ['ready', 'running', 'working-streaming'], ['ready', 'ready', 'trophy', 'sleeping'],
      ['ready', 'ready', 'sleeping']
    ]) {
      const rows = example.rows.map((row, i) => {
        const status = i ? right : left;
        return { ...row, status, label: statusNames[status] };
      });
      const started = performance.now();
      await send({ ...example, rows });
      const view = await inspect();
      ensure(view.petLoaded && view.pet === motion && view.noOverlap, 'local pet: ' + motion);
      const initial = await wc.capturePage(box);
      ensure(!initial.isEmpty(), 'pet capture');
      let changed = false;
      for (const ms of [320, 480, 620, 1000]) {
        await delay(ms);
        const later = await wc.capturePage(box);
        if (!later.isEmpty() && !initial.toBitmap().equals(later.toBitmap())) {
          changed = true;
          break;
        }
      }
      ensure(changed, 'motion pixels: ' + motion);
      report.pets.push(motion);
      fs.writeFileSync(path.join(dir, 'pet-' + motion + '.png'), initial.toPNG());
      if (after) {
        if (after === 'working-streaming') await capture(motion);
        // Check each path against the real timer, including a late refresh
        // and expiry without another sample from the worker.
        await delay(Math.max(0, 14_000 - (performance.now() - started)));
        await send({ ...example, rows, at: Date.now() });
        ensure((await inspect()).pet === motion, motion + ' ended early');
        await delay(Math.max(0, 15_400 - (performance.now() - started)));
        const ended = await inspect();
        ensure(ended.petLoaded && ended.pet === after && ended.statuses.join() === [left, right].join(),
          motion + ' expiry: ' + after);
        if (motion === 'rocket') report.afterRocket = ended.pet;
        else report.afterTrophy.push(ended.pet);
      }
    }
    await exec(`(() => {
      const sprite = document.querySelector('#pet-motion');
      window.petReloads = 0;
      const observer = new MutationObserver(changes => { window.petReloads += changes.length; });
      observer.observe(sprite, { attributes: true, attributeFilter: ['src'] });
      window.petObserver = observer;
    })()`);
    await send({ ...display.last, quotas: { codex: null, claude: null } });
    ensure(await exec('window.petObserver.disconnect(); window.petReloads === 0'), 'same motion was restarted');
    ensure((await inspect()).petLoaded, 'color pet after quota refresh');
    ensure(await exec(`(() => {
      const sprite = document.querySelector('#pet-motion');
      sprite.dispatchEvent(new Event('error'));
      const fallback = document.querySelector('#pet-fallback');
      return !sprite.getClientRects().length && fallback.getClientRects().length === 1 &&
        getComputedStyle(fallback.querySelector('path')).fill === 'rgb(215, 119, 87)';
    })()`), 'missing asset fallback');
    report.petFallback = true;
  }
  async function verifyQuotas(quotas, levels) {
    const note = await exec("document.querySelector('#weekly-reset').innerText");
    const reset = quotas.codex?.weeklyResetAt;
    if (reset) {
      const d = new Date(reset);
      const day = d.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
      const time = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
      ensure(note === day + ' 周' + '日一二三四五六'[d.getDay()] + ' ' + time + ' 重置', 'weekly reset label');
    } else ensure(!note, 'old weekly reset label');
    const actual = await exec('(' + function () {
      return [...document.querySelectorAll('.meter')].map(m => ({
        text: m.querySelector('.value').textContent, state: m.dataset.state,
        role: m.getAttribute('role'), current: m.getAttribute('aria-valuenow'), label: m.getAttribute('aria-label'),
        level: m.dataset.level, textColor: getComputedStyle(m.querySelector('.value')).color,
        barColor: getComputedStyle(m.querySelector('.fill')).backgroundColor,
        striped: getComputedStyle(m.querySelector('.fill')).backgroundImage !== 'none',
        fill: m.querySelector('.fill').getBoundingClientRect().width / m.querySelector('.track').getBoundingClientRect().width,
        note: !m.parentNode.querySelector('small').hidden
      }));
    }.toString() + ')()');
    const expected = [quotas.codex, quotas.claude].flatMap(q => [q?.fiveHour, q?.weekly].map(n =>
      ({ text: n == null ? '—' : n + '%', fill: (n ?? 0) / 100, note: !!q?.stale,
        state: n == null ? 'empty' : q.stale ? 'stale' : 'current' })));
    if (quotas.codex?.weeklyOnly) {
      expected[0].text = '∞';
      expected[0].state = 'unlimited';
      ensure(actual[0].role === 'img' && actual[0].current === null && actual[0].label.includes('无单独限额'),
        'unlimited is not a percentage');
    }
    ensure(actual.length === expected.length && actual.every((meter, i) =>
      meter.text === expected[i].text && meter.note === expected[i].note &&
      meter.state === expected[i].state && meter.striped === (meter.state === 'stale') &&
      Math.abs(meter.fill - expected[i].fill) < .002), 'quota rendering');
    if (levels) {
      ensure(actual.every((m, i) => m.level === levels[i]), 'quota thresholds');
      for (const property of ['textColor', 'barColor']) {
        ensure(actual.every((m, i) => actual.every((other, j) =>
          (m[property] === other[property]) === (levels[i] === levels[j]))), 'quota ' + property);
      }
    }
  }
  try {
    report.pinned = win.isAlwaysOnTop();
    report.muted = wc.isAudioMuted();
    ensure(report.pinned, 'window is not pinned');
    ensure(report.muted, 'web contents are not muted');
    ensure(!win.isVisible(), 'offscreen window is visible');
    const first = sample(6);
    await send(first);
    await verifyQuotas(first.quotas, ['green', 'yellow', 'red', 'green']);
    const actual = await inspect();
    ensure(actual.size[0] === realBounds.width && actual.size[1] === realBounds.height &&
      actual.noOverlap && actual.count === 6 && actual.petLoaded && actual.pet === 'security', 'actual work area');
    await capture('desktop');
    const quotaBounds = await exec(`(() => {
      const box = document.querySelector('#quotas').getBoundingClientRect();
      return { x: 0, y: Math.floor(box.top), width: innerWidth, height: Math.floor(box.height) };
    })()`);
    const quotaExample = await wc.capturePage(quotaBounds);
    ensure(!quotaExample.isEmpty(), 'quota example');
    fs.writeFileSync(path.join(dir, 'quota-weekly-only.png'), quotaExample.toPNG());
    report.weeklyOnly = true;
    const boundaries = sample(6);
    boundaries.quotas = { codex: { fiveHour: 19, weekly: 20 }, claude: { fiveHour: 50, weekly: 51 } };
    await send(boundaries);
    await verifyQuotas(boundaries.quotas, ['red', 'yellow', 'yellow', 'green']);
    report.weeklyReset = true;
    report.quotaColors = true;
    report.layouts.push(actual);
    await verifyPets();
    // The host display may be shorter than the target panel. Exercise the full
    // 400 x 1280 logical viewport even on a 1080p laptop.
    win.setContentSize(400, 1280);
    await delay(120);
    const native = await inspect();
    if (native.size[0] !== 400 || native.size[1] !== 1280) {
      const scale = realBounds.width / 400;
      win.setContentSize(realBounds.width, realBounds.height);
      wc.setZoomFactor(scale);
    }
    const waiting = sample(6);
    await send(waiting);
    const full = await inspect();
    report.layouts.push(full);
    await delay(520);
    await capture('six');
    ensure(full.safe && full.inert && full.noOverlap && full.petLoaded && full.count === 6 && !full.empty &&
      full.pet === 'security' && full.size[0] === 400 && full.size[1] === 1280, 'six rows ' + JSON.stringify(full));
    const resume = status => send({ ...display.last, rows: display.last.rows.map(row => row.status === status
      ? { ...row, status: 'running', label: statusNames.running, statusAt: Date.now() } : row) });
    await resume('approval');
    const question = await inspect();
    ensure(question.pet === 'confused' && question.petLoaded && question.noOverlap, 'question after approval');
    await capture('six-input');
    await resume('input');
    const answered = await inspect();
    ensure(answered.pet === 'working-typing' && answered.petLoaded, 'all requests answered');
    report.waitSequence = [full.pet, question.pet, answered.pet];
    await send(sample(0));
    const empty = await inspect();
    ensure(empty.count === 0 && empty.empty && empty.petTop === full.petTop &&
      empty.pet === 'sleeping' && empty.petLoaded, 'empty state');
    await capture('empty');
    wc.setZoomFactor(1);
    // The native window is exercised separately on Windows. Verify the same
    // border and column layout on a landscape display without covering it.
    win.setContentSize(1280, 720);
    wc.send('panel:fullscreen', true);
    await send(waiting);
    const wide = await inspect();
    const column = await exec(`(() => {
      const r = document.body.getBoundingClientRect();
      return { width: r.width, center: r.left + r.width / 2,
        border: getComputedStyle(document.body).borderTopWidth };
    })()`);
    ensure(wide.noOverlap && wide.count === 6 && column.border === '0px' &&
      Math.abs(column.width - wide.size[1] * 5 / 16) < 1 &&
      Math.abs(column.center - wide.size[0] / 2) < 1, 'fullscreen column: ' + JSON.stringify(column));
    report.fullscreenColumn = column;
    wc.send('panel:fullscreen', false);
    for (const width of [realBounds.width, 200]) {
      win.setContentSize(width, width * 16 / 5);
      const stress = sample(6);
      stress.rows[0].title = '校验多端工作流中的超长标题是否能被正确截断';
      stress.rows[0].project = 'production-platform-integration';
      stress.rows[0].suffix = '3F40';
      Object.assign(stress.rows[0], { status: 'limited', label: statusNames.limited });
      stress.rows[1].statusAt = Date.now() - 8120000;
      stress.rows[2].statusAt = Date.now() - 86400000 * 2;
      stress.codex = 'partial';
      stress.claude = 'unavailable';
      stress.quotas.codex.weekly = 0;
      delete stress.quotas.codex.weeklyOnly;
      stress.quotas.claude = { fiveHour: 100, weekly: 51, stale: true };
      await send(stress);
      await verifyQuotas(stress.quotas, ['none', 'red', 'green', 'green']);
      const narrow = await inspect();
      report.layouts.push(narrow);
      await capture('compact-' + width);
      ensure(narrow.noOverlap && narrow.petLoaded && narrow.pet === 'security' && narrow.count === 6 &&
        narrow.size[0] === width, 'compact ' + JSON.stringify(narrow));
    }
    const overflow = sample(7);
    // The only approval is on page two, while page one contains a question.
    Object.assign(overflow.rows[4], { status: 'running', label: statusNames.running });
    Object.assign(overflow.rows[6], { status: 'approval', label: statusNames.approval });
    await send({ ...overflow, rows: overflow.rows.slice(0, 6) });
    ensure((await inspect()).pet === 'confused', 'question before second page');
    await send(overflow);
    const pageOne = await inspect();
    ensure(pageOne.page === '1 / 2' && pageOne.noOverlap && pageOne.pet === 'security', 'overflow page 1');
    await delay(8900);
    let page = await inspect();
    if (page.page === '1 / 2') { await delay(400); page = await inspect(); }
    ensure(page.count === 1 && page.page === '2 / 2' && page.pet === pageOne.pet, 'overflow page 2');
    report.pagination = true;
    const hidden = sample(2);
    hidden.rows.splice(0, 1);
    await send(hidden);
    const onlyInput = await inspect();
    ensure(onlyInput.statuses.join() === 'input' && onlyInput.pet === 'confused', 'selective removal');
    report.singleRemoval = true;
    const disconnected = sample(0);
    disconnected.codex = disconnected.claude = 'unavailable';
    disconnected.quotas = { codex: null, claude: null };
    await send(disconnected);
    await verifyQuotas(disconnected.quotas, ['none', 'none', 'none', 'none']);
    ensure(await exec("document.querySelector('#empty').textContent === '数据源不可用'"), 'no data vs disconnected');
    report.disconnected = true;
    // Do not capture or persist any real labels or session identifiers.
    let collector, lastQuotas, lastMotion;
    try {
      const samples = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for sampler')), 15000);
        const values = [];
        collector = monitor(prefs, next => {
          wc.send('panel:frame', next);
          lastQuotas = next.quotas;
          lastMotion = next.pet;
          values.push({ codex: next.codex, claude: next.claude, count: next.rows.length,
            windows: [next.quotas.codex, next.quotas.claude].map(q => [q?.fiveHour != null, q?.weekly != null]),
            masked: next.rows.every(t => /^任务 [A-F0-9]{6}$/.test(t.title) && /^项目 [A-F0-9]{6}$/.test(t.project)) });
          if (values.length >= 3) { clearTimeout(timer); resolve(values); }
        });
      });
      ensure(samples.every(s => s.masked), 'anonymous output');
      report.live = samples;
      await delay(200);
      const live = await inspect();
      ensure(live.count === Math.min(6, samples.at(-1).count), 'live count');
      ensure(live.health.join() === [samples.at(-1).codex, samples.at(-1).claude].join(), 'live health');
      ensure(live.petLoaded && live.pet === lastMotion, 'live pet');
      report.livePetRendered = true;
      await verifyQuotas(lastQuotas);
      report.quotasRendered = true;
      report.liveRendered = true;
    } finally { collector?.close(); }
    fs.writeFileSync(path.join(dir, 'result.json'), JSON.stringify(report, null, 2));
    const previousFailure = path.join(dir, 'failure.txt');
    if (fs.existsSync(previousFailure)) fs.unlinkSync(previousFailure);
  } finally { display.close(); win.destroy(); }
}

module.exports = { verify };
