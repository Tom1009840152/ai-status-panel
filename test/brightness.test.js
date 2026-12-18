'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { brightnessMenu, setBrightness } = require('../desktop/brightness');

function setup(onSend = async () => {}) {
  const sent = [], errors = [];
  const menu = brightnessMenu({ buildFromTemplate: items => ({ items }) },
    msg => errors.push(msg), level => { sent.push(level); return onSend(level); });
  const { items } = menu.submenu;
  const marked = () => items.filter(i => i.checked).map(i => i.label);
  function choose(level) {
    const item = items.find(i => i.label === level + '%');
    item.checked = !item.checked;
    return item.click(item);
  }
  return { menu, items, sent, errors, marked, choose };
}

test('创建微雪屏菜单不发送亮度，选中的档位只在写入成功后标记', async () => {
  const { menu, items, sent, marked, choose } = setup();
  assert.equal(menu.label, '微雪屏亮度');
  assert.deepEqual(items.map(i => i.label), ['10%', '20%', '30%', '40%', '50%', '60%', '70%', '80%', '90%', '100%']);
  assert.deepEqual(sent, []);
  assert.deepEqual(marked(), []);
  for (const level of [10, 70, 70, 100]) {
    await choose(level);
    assert.deepEqual(marked(), [level + '%']);
  }
  assert.deepEqual(sent, [10, 70, 70, 100]);
  assert.deepEqual(setup().marked(), []);
});

test('USB 断开、多个设备、型号不符和组件错误均有提示，失败不冒充成功', async () => {
  for (const [code, hint] of [[3, 'USB'], [4, '多个'], [5, '不匹配'], ['ENOENT', '组件'], [6, '重试']]) {
    const { errors, marked, choose } = setup(async level => {
      if (level === 60) throw Object.assign(new Error('test'), { code });
    });
    await choose(30);
    await choose(60);
    assert.deepEqual(marked(), ['30%']);
    assert.equal(errors.length, 1);
    assert.ok(errors[0].includes(hint));
    await choose(50);
    assert.deepEqual(marked(), ['50%']);
  }
});

test('两次快速点击不会交错发送同一设备的控制指令', async () => {
  const pending = Promise.withResolvers();
  const { sent, choose, marked } = setup(() => pending.promise);
  const first = choose(40);
  await choose(80);
  assert.deepEqual(sent, [40]);
  assert.deepEqual(marked(), []);
  pending.resolve();
  await first;
  assert.deepEqual(marked(), ['40%']);
});

test('拒绝熄屏、越界、字符串及非菜单档位，调用前就校验', async () => {
  for (const value of [0, -10, 110, 55, '70', null, undefined, NaN]) {
    await assert.rejects(setBrightness(value), RangeError);
  }
});
