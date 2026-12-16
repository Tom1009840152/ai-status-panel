'use strict';

const { Probe, statusNames } = require('./probe');

const help = [
  'AI 桌面状态屏 · 只读验证程序',
  'node src/cli.js [--once | --watch | --samples 10] [--json] [--labels]',
  '默认只采样一次，任务和项目使用本次运行的匿名代号。',
  '--watch 每秒采样，按 Ctrl+C 退出。--samples N 采样 N 次后自动退出。',
  '--json 每次输出一行 JSON。--labels 在本机显示可用的项目名和短标题，可能包含敏感信息。'
].join('\n');

function options(args) {
  const o = { labels: false, json: false, samples: 1 };
  let mode;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') return { help: true };
    if (arg === '--labels') o.labels = true;
    else if (arg === '--json') o.json = true;
    else if (!mode && ['--watch', '--once', '--samples'].includes(arg)) {
      mode = arg;
      if (arg === '--watch') o.samples = Infinity;
      if (arg === '--samples') {
        const n = Number(args[++i]);
        if (!Number.isInteger(n) || n < 1 || n > 86400) return null;
        o.samples = n;
      }
    } else return null;
  }
  return o;
}

const clock = ms => new Date(ms).toTimeString().slice(0, 8);
const health = { ok: '可读', partial: '部分可读', unavailable: '不可读' };
function duration(n) {
  if (n < 60) return n + '秒';
  if (n < 3600) return Math.floor(n / 60) + '分' + n % 60 + '秒';
  return Math.floor(n / 3600) + '小时' + Math.floor(n / 60) % 60 + '分';
}

function format(s) {
  const { codex, claude } = s.sources;
  const rows = ['AI 桌面状态屏    ' + clock(s.at) + '    采样 ' + s.elapsedMs + ' ms',
    'Codex ' + health[codex.health] + '    Claude Code ' + health[claude.health]];
  if (!codex.catalog) rows.push('Codex 会话库不可读，尝试读取近两天的日志，自动清除暂停。');
  if (!claude.log) rows.push('Claude Code 请求日志不可读，输入和授权提醒可能不完整。');
  rows.push('');
  for (const t of s.tasks) {
    const app = t.source === 'codex' ? 'Codex' : 'Claude Code';
    rows.push([clock(t.startedAt), t.title, t.project, app, statusNames[t.status], duration(t.seconds)].join('   '));
  }
  if (!s.tasks.length) rows.push('当前可读范围内没有提醒。');
  return rows.join('\n');
}

function run(args) {
  const config = options(args);
  if (!config || config.help) {
    console.log(help);
    if (!config) process.exitCode = 2;
    return;
  }
  const probe = new Probe({ labels: config.labels });
  let remaining = config.samples;
  const tick = () => {
    try {
      const snapshot = probe.snapshot();
      if (config.json) console.log(JSON.stringify(snapshot));
      else {
        if (config.samples > 1 && process.stdout.isTTY) console.clear();
        console.log(format(snapshot));
      }
      if (--remaining > 0) setTimeout(tick, Math.max(0, 1000 - snapshot.elapsedMs));
    } catch {
      console.error('采样异常，已停止。为保护隐私，未输出原始记录或路径。');
      process.exitCode = 1;
    }
  };
  tick();
}

if (require.main === module) run(process.argv.slice(2));
module.exports = { options, format };
