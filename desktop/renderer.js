'use strict';

(() => {
  const byId = id => document.getElementById(id);
  const list = byId('rows');
  const pad = n => String(n).padStart(2, '0');
  const clock = d => pad(d.getHours()) + ':' + pad(d.getMinutes());
  const weekdays = '日一二三四五六';
  const resetNote = byId('weekly-reset');
  const health = { ok: '可读', partial: '部分可读', unavailable: '不可读' };
  const pageSize = 6;
  const pageTime = 8000;
  const pet = byId('pet-motion');
  const motions = {
    thinking: '思考', rocket: '火箭起飞', security: '待授权，举盾提醒', confused: '待输入，问号提醒',
    building: '敲锤子', typing: '敲键盘', trophy: '举杯庆祝', sleeping: '趴下睡觉'
  };
  let frame;
  let page = 0;
  let pages = 1;
  let switched = performance.now();
  const accounts = ['codex', 'claude'].map(source => {
    const row = byId(source);
    const brand = row.querySelector('.brand').firstChild.textContent;
    const meters = Object.entries({ fiveHour: '5 小时', weekly: '本周' }).map(([key, period]) => {
      const meter = byId('quota-template').content.firstElementChild.cloneNode(true);
      meter.querySelector('.period').textContent = period;
      row.append(meter);
      return { meter, key, period, value: meter.querySelector('.value'), fill: meter.querySelector('.fill') };
    });
    return { source, row, brand, meters, note: row.querySelector('small') };
  });
  const slots = Array.from({ length: pageSize }, () => {
    const li = byId('template').content.firstElementChild.cloneNode(true);
    li.hidden = true;
    list.append(li);
    const get = name => li.querySelector('.' + name);
    return { li, start: li.querySelector('.start time'), title: get('title'), suffix: get('suffix'),
      status: get('status'), project: get('project'), app: get('app'), duration: get('duration') };
  });

  function set(node, value) {
    if (node.textContent !== value) node.textContent = value;
  }

  function showPet(loaded) {
    pet.hidden = !loaded;
    pet.parentElement.setAttribute('aria-label', loaded ? 'Clawd · ' + motions[pet.dataset.motion] : 'Clawd');
  }

  pet.addEventListener('load', () => showPet(true));
  pet.addEventListener('error', () => showPet(false));

  function renderPet(motion) {
    // Only one local SVG is active. Reassigning src on each tick would
    // restart it and prevent longer animations from completing a cycle.
    if (!Object.hasOwn(motions, motion) || pet.dataset.motion === motion) return;
    pet.dataset.motion = motion;
    const file = ['thinking', 'building', 'typing'].includes(motion) ? 'working-' + motion : motion;
    pet.src = '../third_party/clawd-pet/clawd-' + file + '.svg';
  }

  function duration(s) {
    if (s >= 86400) return Math.floor(s / 86400) + 'd' + pad(Math.floor(s / 3600) % 24) + 'h';
    if (s >= 3600) return Math.floor(s / 3600) + 'h' + pad(Math.floor(s / 60) % 60) + 'm';
    return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
  }

  function quotaLevel(remaining) {
    if (remaining == null) return 'none';
    if (remaining > 50) return 'green';
    return remaining >= 20 ? 'yellow' : 'red';
  }

  function renderQuotas(next) {
    const reset = new Date(next.quotas?.codex?.weeklyResetAt);
    resetNote.hidden = !(reset > Date.now());
    set(resetNote, resetNote.hidden ? '' :
      pad(reset.getMonth() + 1) + '/' + pad(reset.getDate()) + ' 周' + weekdays[reset.getDay()] + ' ' + clock(reset) + ' 重置');
    for (const { source, row, brand, meters, note } of accounts) {
      const quota = next.quotas?.[source];
      row.dataset.health = next[source];
      row.setAttribute('aria-label', brand + '，会话来源' + health[next[source]]);
      note.hidden = !quota?.stale;
      for (const { meter, key, period, value, fill } of meters) {
        const remaining = quota?.[key];
        const unlimited = key === 'fiveHour' && quota?.weeklyOnly === true;
        const numeric = remaining != null;
        meter.dataset.level = unlimited ? 'green' : quotaLevel(remaining);
        meter.dataset.state = unlimited ? 'unlimited' : !numeric ? 'empty' : quota.stale ? 'stale' : 'current';
        set(value, unlimited ? '∞' : numeric ? remaining + '%' : '—');
        fill.style.width = (remaining ?? 0) + '%';
        meter.setAttribute('role', numeric ? 'meter' : 'img');
        const label = unlimited ? '无单独限额' : numeric ? '剩余额度' : '暂无数据';
        meter.setAttribute('aria-label', brand + ' ' + period + label + (quota?.stale ? '，待更新' : ''));
        if (numeric) meter.setAttribute('aria-valuenow', remaining);
        else meter.removeAttribute('aria-valuenow');
      }
    }
  }

  function render() {
    const now = new Date();
    set(byId('clock'), clock(now));
    set(byId('day'), (now.getMonth() + 1) + '月' + now.getDate() + '日');
    set(byId('weekday'), '星期' + weekdays[now.getDay()]);
    if (!frame) return;
    const t = performance.now();
    const count = Math.max(1, Math.ceil(frame.rows.length / pageSize));
    if (pages !== count) { page = 0; pages = count; switched = t; }
    if (pages > 1 && t - switched >= pageTime) { page = (page + 1) % pages; switched = t; }
    byId('pager').hidden = pages < 2;
    set(byId('pager'), (page + 1) + ' / ' + pages);
    const empty = byId('empty');
    empty.hidden = !!frame.rows.length;
    set(empty, frame.codex === 'unavailable' && frame.claude === 'unavailable' ? '数据源不可用'
      : frame.codex !== 'ok' || frame.claude !== 'ok' ? '部分数据不可用' : '暂无任务');
    for (let i = 0; i < slots.length; i++) {
      const ui = slots[i];
      const task = frame.rows[page * pageSize + i];
      ui.li.hidden = !task;
      if (!task) {
        // Do not leave real titles in a hidden row after a privacy-mode change.
        for (const el of [ui.title, ui.suffix, ui.project, ui.app, ui.duration, ui.start, ui.status]) set(el, '');
        ui.li.removeAttribute('data-status');
        continue;
      }
      ui.li.dataset.status = task.status;
      set(ui.start, clock(new Date(task.startedAt)));
      set(ui.title, task.title);
      set(ui.suffix, task.suffix);
      set(ui.status, task.label);
      set(ui.project, task.project);
      set(ui.app, task.source === 'codex' ? 'Codex' : 'Claude Code');
      set(ui.duration, duration(Math.max(0, Math.floor((now.getTime() - task.statusAt) / 1000))));
    }
  }

  window.panel.listen(next => { frame = next; renderPet(next.pet); renderQuotas(next); render(); });
  render();
  setInterval(render, 1000);
})();
