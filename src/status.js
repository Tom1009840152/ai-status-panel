'use strict';

const statusNames = Object.freeze({ running: '进行中', ready: '待查看', input: '待输入',
  approval: '待授权', interrupted: '已中断', failed: '出错', limited: '额度用尽', unknown: '未知' });

module.exports = { statusNames };
