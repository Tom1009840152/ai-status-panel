'use strict';

(() => {
  const labels = {
    zero: '0 个任务进行中', one: '1 个任务进行中', two: '2 个任务进行中',
    three: '3 个任务进行中', four: '4 个任务进行中', fivePlus: '5 个或以上任务进行中'
  };
  const specialLabels = {
    approval: ['待授权', '有任务等待授权时显示', '直到所有待授权处理完'],
    input: ['待输入', '有问题等待回答时显示', '直到所有待输入处理完'],
    completed: ['任务完成', '任务刚完成并转为待查看', '15 秒'],
    parallelStart: ['新任务加入', '已有任务继续运行，同时新任务加入', '15 秒']
  };
  const categoryFilters = [
    ['All', '✦'], ['Emotions', '♡'], ['Activities', '⚡'], ['Working', '⌨'],
    ['Seasonal', '🍂'], ['HTTP Status', '⟨/⟩']
  ];
  const imagePath = id => '../third_party/clawd-pet/clawd-' + id + '.svg';
  let config, defaults, catalog, pickerTarget, filter = 'All';

  const byId = id => document.getElementById(id);
  const clone = value => JSON.parse(JSON.stringify(value));

  function pet(id) { return catalog.find(item => item.id === id) || { id, label: id }; }
  function chips(actions) {
    return actions.map(id => `<span>${pet(id).label}</span>`).join('');
  }
  function chip(id, key) {
    return `<div class="pet-chip"><img src="${imagePath(id)}" alt=""><span>${pet(id).label}</span><button type="button" data-remove="${key}" data-id="${id}" aria-label="移除 ${pet(id).label}">×</button></div>`;
  }

  function renderBase() {
    byId('base-list').innerHTML = Object.keys(labels).map(key => {
      const actions = config.base[key];
      return `<details class="card"><summary><span class="summary-title">${labels[key]}</span><span class="summary-pool">${chips(actions)}</span></summary><div class="details-body"><div class="pool-list">${actions.map(id => chip(id, key)).join('')}</div><button type="button" class="add-button" data-add="${key}">＋ 添加动作</button></div></details>`;
    }).join('');
  }

  function renderSpecial() {
    byId('special-list').innerHTML = Object.keys(specialLabels).map(key => {
      const [name, detail, duration] = specialLabels[key];
      const id = config.special[key];
      return `<details class="card"><summary><span class="summary-title">${name}</span><span class="summary-pool"><span>${pet(id).label}</span></span></summary><div class="details-body"><div class="special-line"><div class="special-copy"><strong>${name}</strong><small>${detail} · ${duration}</small></div><div class="special-action"><img src="${imagePath(id)}" alt=""><button type="button" class="choose-button" data-special="${key}">${pet(id).label}　⌄</button></div></div></div></details>`;
    }).join('');
  }

  function render() {
    byId('rotation-minutes').value = config.rotationMinutes;
    renderBase();
    renderSpecial();
    bindActions();
  }

  function openPicker(target) {
    pickerTarget = target;
    byId('search').value = '';
    filter = 'All';
    renderPicker();
    byId('picker').showModal();
    byId('search').focus();
  }

  function renderPicker() {
    byId('filters').innerHTML = categoryFilters.map(([item, emoji]) => `<button type="button" class="filter ${item === filter ? 'active' : ''}" data-filter="${item}">${emoji} ${item}</button>`).join('');
    const query = byId('search').value.trim().toLowerCase();
    const items = catalog.filter(item => (filter === 'All' || item.category === filter) &&
      (!query || item.label.toLowerCase().includes(query) || item.id.includes(query)));
    byId('pet-grid').innerHTML = items.length ? items.map(item => `<button type="button" class="pet-option" data-pet="${item.id}"><img src="${imagePath(item.id)}" alt=""><span>${item.label}</span></button>`).join('') : '<p class="empty">没有匹配的动作</p>';
    for (const button of byId('pet-grid').querySelectorAll('[data-pet]')) button.addEventListener('click', () => selectPet(button.dataset.pet));
    for (const button of byId('filters').querySelectorAll('[data-filter]')) button.addEventListener('click', () => { filter = button.dataset.filter; renderPicker(); });
  }

  function selectPet(id) {
    if (pickerTarget.kind === 'base') {
      if (!config.base[pickerTarget.key].includes(id)) config.base[pickerTarget.key].push(id);
    } else config.special[pickerTarget.key] = id;
    byId('picker').close();
    render();
  }

  function bindActions() {
    for (const button of document.querySelectorAll('[data-add]')) button.addEventListener('click', () => openPicker({ kind: 'base', key: button.dataset.add }));
    for (const button of document.querySelectorAll('[data-remove]')) button.addEventListener('click', () => {
      const actions = config.base[button.dataset.remove];
      if (actions.length <= 1) return;
      config.base[button.dataset.remove] = actions.filter(id => id !== button.dataset.id);
      render();
    });
    for (const button of document.querySelectorAll('[data-special]')) button.addEventListener('click', () => openPicker({ kind: 'special', key: button.dataset.special }));
  }

  async function save() {
    config.rotationMinutes = Math.min(60, Math.max(1, Math.round(Number(byId('rotation-minutes').value) || 5)));
    config = await window.petSettings.save(config);
    byId('message').textContent = '已保存';
    setTimeout(() => { byId('message').textContent = ''; }, 2200);
  }

  byId('save').addEventListener('click', save);
  byId('cancel').addEventListener('click', () => window.petSettings.close());
  byId('reset').addEventListener('click', () => {
    if (!defaults) return;
    config = clone(defaults);
    render();
    byId('message').textContent = '已恢复默认，点击保存后生效';
  });
  byId('search').addEventListener('input', renderPicker);
  window.petSettings.load().then(loaded => {
    config = clone(loaded.config);
    defaults = clone(loaded.defaults);
    catalog = loaded.catalog;
    render();
  }).catch(() => { byId('message').textContent = '无法读取桌宠配置'; });
})();
