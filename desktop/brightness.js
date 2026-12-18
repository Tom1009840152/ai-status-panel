'use strict';

const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const run = promisify(execFile);
const helper = path.join(__dirname, 'WaveshareBrightness.exe');
const levels = Array.from({ length: 10 }, (_, i) => (i + 1) * 10);

async function setBrightness(percent) {
  if (!levels.includes(percent)) throw new RangeError('Invalid backlight level');
  await run(helper, ['--set', String(percent)], { windowsHide: true, timeout: 5000 });
}

function failureMessage(error) {
  switch (error.code) {
    case 3: return '没有找到微雪屏的 USB 接口。请用支持数据传输的 USB 线把小屏连到电脑。';
    case 4: return '检测到多个相同的 USB 控制器。请只连接一块微雪屏的 USB 数据线后重试。';
    case 5: return '这块屏的型号或 USB 控制接口不匹配，未发送调光指令。';
    case 'ENOENT': return '找不到调光组件。请重新解压完整的状态屏便携版。';
    default: return '无法确认调光指令已发送。请检查 USB 连接后重试，也可以长按小屏侧面的电源键调光。';
  }
}

function brightnessMenu(Menu, notify, send = setBrightness) {
  // The protocol has no brightness readback. Do not invent a current value
  // or reapply a previous session's choice on startup or USB reconnect.
  let lastSent = null;
  let busy = false;
  const submenu = Menu.buildFromTemplate(levels.map(level => ({
    type: 'checkbox', label: level + '%', checked: false,
    async click(item) {
      // Electron toggles the native checkbox before calling us.
      item.checked = level === lastSent;
      if (busy) return;
      busy = true;
      try {
        await send(level);
        lastSent = level;
        submenu.items.forEach((entry, i) => { entry.checked = levels[i] === lastSent; });
      } catch (error) {
        notify(failureMessage(error));
      } finally {
        busy = false;
      }
    }
  })));
  return { label: '微雪屏亮度', submenu };
}

module.exports = { brightnessMenu, setBrightness };
