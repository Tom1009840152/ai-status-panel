# AI 桌面状态屏

<img align="right" src="./docs/panel-pet-preview.png" width="174" alt="模拟数据截图，六个任务按时间排列，底部显示两行剩余额度和举盾提醒待授权的 Clawd">

**Windows x64 · v0.4.10**　[界面大图](./docs/panel-pet-preview.png) · [开源项目与致谢](#开源项目与致谢) · [开发与验证](#开发与验证)

同时在 Codex 和 Claude Code 里跑几个任务时，扫一眼屏幕边上的小窗口，就能看到哪些任务还在运行、哪些需要你回复或授权、哪些结果已经可以查看。

面板静音、默认置顶，适合放在主屏一侧或 400 × 1280 的竖向副屏上。它只展示状态。回复、授权和查看结果都在原应用完成。

## 快速开始

### 使用 Windows 便携版

1. 完整解压 `AI-Status-Panel-0.4.10-win-x64.zip`，保留整个 `AI-Status-Panel` 文件夹。
2. 双击其中的 `AI-Status-Panel.exe`。便携版已带运行环境，无需另装 Node.js、填写 API 密钥或配置钩子。
3. 在 **Codex 桌面版** 或 **Claude 桌面版的 Code 会话** 里发起本机任务。面板约每秒检查一次本地记录。

两个客户端可以单独使用。当前范围不含网页版、独立命令行会话、Claude 普通聊天、WSL 和 SSH。

### 从源码启动

在 Windows x64 上安装 Node.js 24 或更高版本及 npm。在项目根目录打开 PowerShell，运行以下命令即可构建并打开桌面窗口。

```powershell
npm.cmd run desktop
```

项目没有需要单独安装的 npm 依赖。首次构建可能需要联网下载 Electron。`npm.cmd start` 启动的是终端监视器。

<br clear="right">

## 日常使用

- **移动窗口**　拖动顶部黑色时钟条。窗口按 5∶16 的比例适应可用高度，记住上次位置。使用副屏时，先在 Windows 显示设置里选择「扩展」。
- **全屏显示**　把窗口拖到副屏，点击面板正文后按 `F11`，或右击正文选「全屏显示」。按 `Esc` 或再次按 `F11` 返回原来的窗口位置。重启时会在同一块屏上恢复全屏。若该屏已拔掉，面板会以普通窗口回到主屏。
- **微雪屏亮度**　右击面板正文或系统托盘图标，展开「微雪屏亮度」，选择 10% 到 100% 中的一档。勾选代表本次运行中最后成功发送的档位。屏幕不回报当前亮度，手动按键调光后勾选不会同步。打开菜单、启动程序和重连屏幕都不会改动亮度。
- **托盘操作**　左键单击托盘图标显示窗口，右键可切换全屏、置顶和匿名显示，也可选「移回主屏」退出全屏。再次启动会显示已有窗口。
- **退出应用**　选择托盘里的「退出状态屏」，或在窗口获得焦点时按 `Ctrl+Q` 或 `Alt+F4`。在普通窗口下也能按 `Esc` 退出应用。

### 微雪屏接线和调光

7.9 英寸长条屏通过 HDMI 接收画面，USB 数据线要接电脑。接到充电器只能供电。程序只在你选择亮度时调用本地调光组件，核对 `Waveshare -079-HD`、USB 设备编号 `0712:000A` 及厂商 HID 接口的报文格式。找不到匹配设备、检测到多个候选设备或接口不匹配时，程序会提示原因并停止发送。

调光采用[微雪公布的 USB HID 指令格式](https://files.waveshare.com/wiki/common/HID_brightness.py)，不需要另装驱动。切换亮度时背光可能短暂闪动。也可按[微雪 7.9 英寸屏的 PC 使用说明](https://docs.waveshare.net/7.9inch_Touch_Monitor/User-Guide-PC/)长按屏幕侧边的电源键调整背光。

### 任务与提醒

任务按开始时间从上到下排列，状态变化不会把行移到顶部。每页最多六条，超过六条时每八秒换页。右侧时长表示**进入当前状态后经过的时间**。

| 面板状态 | 含义与处理 |
| --- | --- |
| 进行中 | 原应用还在处理本轮任务。 |
| 待输入 | Claude Code 在本轮结束时留下的追问，查看对应会话后就会撤下，无需回复。任务执行中弹出的提问会保留到你处理、请求撤回或本轮结束。 |
| 待授权 | 有权限请求等待决定。请在原应用中处理。 |
| 待查看 | 本轮已有结果。面板收到该会话的已读证据后自动撤下这一条。 |
| 额度用尽 | Codex 明确报告本轮因达到用量上限而停止。该标签反映任务结束时的情况，底部额度可能已经更新。 |
| 已中断 | 原应用报告本轮中断。面板从中断时刻起显示 30 秒。 |
| 出错 | 原应用报告本轮失败。回到会话核对原因。 |
| 未知 | 可用记录不足、来源读取失败，或任务已一小时没有可确认的活动。 |

**为什么看过了还有提醒？** 面板要确认你查看了对应会话。Codex 使用本轮已读回执和同一账号的未读记录。「额度用尽」「出错」和已结束但缺少结果的「未知」也会在确认已读后撤下。仅切换账号或更新会话设置不会清除提醒。

Codex 中断时可能没有本轮回执。面板确认同一账号下没有未读标记后，会撤下已中断满 30 秒的任务，重启也不会重新计时。计时撤下不计入已读次数。有未读标记时，提醒保留到确认已读。未读标记延迟写入时，提醒会重新出现。

Claude Code 的中断记录没有可用的同轮已读回执，也会在中断满 30 秒后撤下。新的轮次开始后会重新显示。未知表示缺少可靠的结束证据，会继续保留，不按倒计时清除。

Claude Code 的「待查看」和本轮结束时的「待输入」都以该会话在本轮结束后获得焦点为准。仅切回应用可能没有产生新记录。缺少证据时会保留提醒，不会按倒计时清除。

<details>
<summary>查看 Codex 快速已读的判定规则</summary>

若你在两次采样之间就查看了结果，面板可能从未看到未读标记。这时需在同一账号下连续两次确认本轮已发布、回执版本一致、未读字段为空，且全局未读列表均不含该会话。后续若再收到本轮未读信号，面板会恢复提醒。开始新一轮后，旧结果也不会继续占用这一行。

</details>

### 剩余额度

底部两行分别对应 Codex 和 Claude，每行左侧是 5 小时窗口，右侧是本周窗口。显示的是**剩余百分比**。例如，Claude 显示本周已用 51%，面板就显示剩余 49%。

Codex 的本周进度条下方用灰字显示下次重置时间，例如「12/25 周五 11:25 重置」。时间按电脑本地时区显示。当前样本没有提供有效时间或周额度已经到期时，这一行会自动隐藏。

| 显示 | 含义 |
| --- | --- |
| 绿色 / 黄色 / 红色 | 剩余量大于 50% 为绿色，20% 到 50%（含两端）为黄色，低于 20% 为红色。 |
| `∞` | Codex 有有效周额度，且明确没有单独的 5 小时窗口。仍受周额度约束。 |
| `—` 和灰色虚线 | 缺少有效读数或读数已过期。额度用尽会明确显示 `0%`。 |
| 斜纹和「待更新」 | 距离上次采样已满 30 分钟。 |

每秒检查的是本地文件。客户端写入新样本后，面板才会更新读数，不会每秒向服务商请求额度。到达已知重置时间或样本达到对应窗口时长后，该项会暂时隐藏，直到读到新样本。Claude 长时间未更新时，可尝试打开一次 Claude 的系统托盘菜单。

### 桌宠动作

Clawd 会关注**所有页面**的任务。有待授权的请求就举盾，有问题等你回答就显示问号。**待授权优先于待输入**，即使两个请求来自同一个会话。处理完最后一项授权后，若还有问题未答，盾牌会切换成问号。

盾牌和问号跟随列表中的提醒。查看 Claude Code 本轮结束时的追问后，如果没有其他待输入的问题，问号也会消失。提醒会打断起飞和举杯，期间发生的启动或完成事件仍会更新列表，之后不会补播。

没有待授权或待输入时，Clawd 会按照进行中的任务数量选择基础动作。0 个任务时从趴下睡觉、打哈欠、横向走路、耍酷和离开中随机选择，每 5 分钟轮换。1 个任务时从 Working Streaming 和 Coffee 中随机选择，每 5 分钟轮换。2 个任务显示 Coding，3 个任务显示 Working Context Full，4 个任务显示 Working Typing，5 个或以上任务显示 Working Overheated。

有任务完成并转为待查看就**举杯 15 秒**，已有任务继续运行时又有新任务加入就**起飞 15 秒**。举杯优先于起飞。计时结束后回到当前任务数量对应的基础动作。动作配置可以从托盘菜单的「桌宠设置」打开，轮换间隔和每个状态的动作池都可以修改。

启动时已有的待授权和待输入会立即提醒，已有的并行任务和待查看结果不会触发起飞或举杯。翻页、切换匿名显示和刷新额度都不会打断动作。「待查看」仍按原应用的已读记录清除。

| 任务状态或变化 | 动作（点击查看原图） |
| --- | --- |
| 有待授权的请求 | [举盾提醒（Security）](./third_party/clawd-pet/clawd-security.svg) |
| 没有待授权，仍有待输入的问题 | [头顶问号（Confused）](./third_party/clawd-pet/clawd-confused.svg) |
| 有任务刚完成并转为待查看 | [举杯庆祝 15 秒（Trophy）](./third_party/clawd-pet/clawd-trophy.svg) |
| 0 个任务进行中 | [趴下睡觉、打哈欠、横向走路、耍酷或离开](./third_party/clawd-pet/clawd-sleeping.svg) |
| 1 个任务进行中 | [Working Streaming 或 Coffee](./third_party/clawd-pet/clawd-working-streaming.svg) |
| 2 个任务进行中 | [Coding](./third_party/clawd-pet/clawd-coding.svg) |
| 3 个任务进行中 | [Working Context Full](./third_party/clawd-pet/clawd-working-context-full.svg) |
| 4 个任务进行中 | [Working Typing](./third_party/clawd-pet/clawd-working-typing.svg) |
| 5 个或以上任务进行中 | [Working Overheated](./third_party/clawd-pet/clawd-working-overheated.svg) |

多种变化同时出现时，按表格从上到下取第一个匹配项。动作只表示任务状态变化，无法据此判断模型正在编译还是调试。Clawd 始终以彩色显示。动图随程序离线提供，每次只加载当前动作。动图加载失败时，会显示彩色静态桌宠。

## 开源项目与致谢

感谢下列开源项目的作者和维护者。便携版已包含所需的解析代码、动图和运行环境，无需单独下载这些项目。

### 直接复用的代码与素材

| 项目与固定版本 | 在本项目中的用途 | 作者与许可 |
| --- | --- | --- |
| [Ttokttok Pet](https://github.com/hyukjunlim/ttokttok-pet/tree/7d94a71a465c183d6d7e4a96cbd51c00d3def109) · `7d94a71` | [src/parsers.js](./src/parsers.js) 改编了上游 [rollout.js](https://github.com/hyukjunlim/ttokttok-pet/blob/7d94a71a465c183d6d7e4a96cbd51c00d3def109/src/rollout.js) 的 Codex 轮次标识、结构化提问回复解析，以及 [sessions.js](https://github.com/hyukjunlim/ttokttok-pet/blob/7d94a71a465c183d6d7e4a96cbd51c00d3def109/src/sessions.js) 的 Claude 主日志事件解析。修正了不足三位的小数秒处理。 | © 2026 hyukjunlim · [MIT 原文](./third_party/ttokttok-pet/LICENSE) |
| [Clawd Pets](https://github.com/abderrahimghazali/clawd-pet) · `b208f0c` / `0abf2ef` | 从[动画库](https://clawd-pet.vercel.app/)选用特殊提醒动作和按任务数量切换的基础动作。完整本地 SVG 动画库保存在 [third_party/clawd-pet](./third_party/clawd-pet/)，配置页面可搜索和预览这些动作。 | © 2026 Abderrahim GHAZALI · [MIT 原文](./third_party/clawd-pet/LICENSE) |

本项目实现了桌面会话筛选、只读采集、已读判断、额度换算、界面布局和动作切换规则。两份上游许可及版权声明随便携版保存在 `resources/app/third_party/` 下各自的项目目录里。

### 运行环境与底层组件

| 项目 | 用途 | 许可与说明 |
| --- | --- | --- |
| [Electron 40.8.0](https://releases.electronjs.org/release/v40.8.0) | 创建 Windows 桌面窗口、托盘、隔离的渲染环境和进程通信通道 | [MIT](https://github.com/electron/electron/blob/v40.8.0/LICENSE) |
| [Node.js 24.14.0](https://github.com/nodejs/node/tree/v24.14.0) | Electron 内置的主进程和采集进程运行环境。源码命令行工具也使用 Node.js 内置模块 | [MIT 及所含组件声明](https://github.com/nodejs/node/blob/v24.14.0/LICENSE) |
| [Chromium](https://www.chromium.org/) 和 [V8](https://v8.dev/) | 由 Electron 提供，分别负责界面渲染和 JavaScript 执行 | 主体代码采用 BSD 三条款许可，详见 [Chromium](https://github.com/chromium/chromium/blob/144.0.7559.236/LICENSE) 和 [V8](https://github.com/v8/v8/blob/14.4.258.32/LICENSE) 的声明 |
| [SQLite](https://www.sqlite.org/) | 通过 Node.js 内置的 `node:sqlite` 以只读方式查询 Codex 索引和未读记录 | [公共领域声明](https://www.sqlite.org/copyright.html) |

便携版根目录的 `LICENSE` 是 Electron 的许可，`LICENSES.chromium.html` 收录了运行时所含第三方组件的声明。项目根目录目前没有为本项目原创部分指定许可证。

## 数据来源与隐私

| 来源 | 读取位置 | 用途 |
| --- | --- | --- |
| Codex | `%CODEX_HOME%`，未设置时使用 `%USERPROFILE%\.codex` | 读取 `state_*.sqlite`、`.codex-global-state.sqlite` 和 `sessions` 下的会话记录，识别轮次、请求、已读状态和 `token_count.rate_limits`。 |
| Claude Code | `%APPDATA%\Claude\claude-code-sessions`，以及 `%LOCALAPPDATA%` 或 `%APPDATA%` 下的 `Claude\logs\main.log` | 读取桌面会话索引、聚焦时间和请求事件。 |
| Claude 额度 | `%APPDATA%\Claude\plan-usage-history.json` | 从同一次采样提取 5 小时与周用量，再换算为剩余百分比。 |

采集器用只读连接和 `PRAGMA query_only` 查询 SQLite，按增量读取日志。解析时可能接触含会话正文的记录。面板只接收显示所需字段，不上传或另存原始记录，不注册钩子，不修改客户端设置，也不调用模型 API。

桌面端默认显示项目目录短名和筛选后的任务标题，仍可能包含敏感信息。**共享屏幕前可在托盘打开「匿名显示」**，项目和任务名会换成本次运行的代号，状态与额度仍然可见。窗口位置、全屏显示器标识、置顶和匿名偏好保存在 `%APPDATA%\AI-Status-Panel\window.json`。Electron 另有自己的运行时文件。

<details>
<summary>采集范围和已知限制</summary>

- 启动时通常只检查最近 24 小时更新的本机桌面会话。Codex 首次读取每个未压缩会话文件末尾最多 32 MiB，Claude 主日志末尾最多 8 MiB。之后按字节位置增量读取。超大文件缺少本轮开始记录时，部分状态可能无法还原。
- 两端的本地记录格式可能随客户端升级变化。「可读」只说明面板能读取文件，不能证明原应用当前在线。客户端写入延迟也会影响提醒时间。
- [阶段一采集验证记录](./阶段一验证记录.md) 和 [阶段二桌面验证记录](./阶段二验证记录.md) 记录了早期测试环境、观察结果和当时的限制。

</details>

## 开发与验证

在项目根目录用 PowerShell 运行下列命令。命令行默认匿名，持续监视时按 `Ctrl+C` 退出。

| 命令 | 用途 |
| --- | --- |
| `npm.cmd run desktop` | 构建并启动桌面窗口。 |
| `npm.cmd run build` | 仅生成 `dist\AI-Status-Panel` 便携目录。 |
| `npm.cmd test` | 用独立临时数据运行自动化测试。 |
| `npm.cmd start` 或双击 [启动验证.cmd](./启动验证.cmd) | 在终端持续查看匿名状态。 |
| `.\启动验证.cmd --watch --labels` | 在本机终端显示筛选后的项目和任务名称。 |
| `npm.cmd run probe` | 输出一次匿名 JSON 快照，检查来源、任务与额度。 |
| `.\启动验证.cmd --samples 10 --json` | 连续采样十次，每次输出一行 JSON。 |
| `npm.cmd run replay` | 回放近期本地记录，只输出事件统计。Codex 单文件读取上限为 128 MiB。 |

[构建脚本](./tools/build.ps1) 优先复用已验证的 Electron 运行环境或本机缓存。也可把环境变量 `ELECTRON_ZIP` 指向 `electron-v40.8.0-win32-x64.zip`。本机没有可用压缩包时，脚本从官方发布页下载，解压前核对[官方 SHA-256 清单](https://github.com/electron/electron/releases/download/v40.8.0/SHASUMS256.txt)中的固定值。

### 桌面自检

构建时使用 Windows 自带的 .NET Framework 4.x 编译器生成 `WaveshareBrightness.exe`。自检通过 `--preview` 在内存中核对全部十档指令，不向硬件写入。如需单独确认 USB 连接，可运行 `.\dist\AI-Status-Panel\resources\app\desktop\WaveshareBrightness.exe --probe`，该命令只检查设备识别和访问权限。

构建后执行以下命令。隐藏窗口用模拟数据检查窄屏和宽屏全屏布局、八个彩色动作、跨页授权优先级、彩色静态图回退、额度和分页，再匿名检查三次本机采集结果。自检会实际等待三次 15 秒，验证起飞后敲键盘，以及举杯后敲键盘或睡觉。截图只包含模拟任务。自检成功后可查看 `result.json`，失败时查看 `dist\checks\failure.txt`。

```powershell
$panel = Start-Process -FilePath .\dist\AI-Status-Panel\AI-Status-Panel.exe -ArgumentList '--self-test' -WindowStyle Hidden -PassThru -Wait
if ($panel.ExitCode -eq 0) {
    Get-Content -Raw -Encoding UTF8 -LiteralPath .\dist\checks\result.json
} else {
    Get-Content -Raw -Encoding UTF8 -LiteralPath .\dist\checks\failure.txt
}
```

### 排查提醒缺失或额度空白

列表为空时，面板会区分「暂无任务」「部分数据不可用」和「数据源不可用」。要定位到具体客户端，可运行 `npm.cmd run probe`，再检查对应字段。

| 字段 | 如何判断 |
| --- | --- |
| `sources.codex.catalog` | 为 `false` 时无法读取会话库，只尝试从今天和昨天的日志恢复任务，暂停 Codex 已读清除。 |
| `sources.claude.log` | 为 `false` 时无法读取 Claude 主日志，可能缺少输入或授权提醒。 |
| `tasks` 和 `sources` | `tasks` 是当前提醒。各来源的 `cleared` 是本次新确认的查看次数，`claude.logEvents` 是扫描范围内的累计事件数。 |
| `quotas.codex`、`quotas.claude` | `fiveHour`、`weekly` 是剩余百分比，`stale` 表示待更新。缺失值为 `null`。Codex 仅有周限额时另有 `weeklyOnly: true`，可选的 `weeklyResetAt` 是周额度重置的 Unix 毫秒时间戳。 |
| `elapsedMs` | 本次采样耗时，不包含原客户端写入所需的时间。 |

### 源码入口

| 模块 | 职责 |
| --- | --- |
| [main.js](./desktop/main.js) · [window.js](./desktop/window.js) · [layout.js](./desktop/layout.js) · [display-mode.js](./desktop/display-mode.js) | 窗口、托盘、单实例、全屏切换、屏幕适配和沙箱隔离 |
| [brightness.js](./desktop/brightness.js) · [WaveshareBrightness.cs](./desktop/WaveshareBrightness.cs) | 微雪屏亮度菜单、接口校验和 Windows USB HID 调光 |
| [monitor.js](./desktop/monitor.js) · [sampler.js](./desktop/sampler.js) · [frame.js](./desktop/frame.js) | 采集进程、断连处理、显示字段和桌宠动作选择 |
| [panel.html](./desktop/panel.html) · [panel.css](./desktop/panel.css) · [renderer.js](./desktop/renderer.js) | 任务列表、分页、额度和桌宠渲染 |
| [codex.js](./src/codex.js) · [turn.js](./src/turn.js) · [claude.js](./src/claude.js) | 桌面会话筛选、轮次、待答请求和已读判断 |
| [io.js](./src/io.js) · [quota.js](./src/quota.js) · [probe.js](./src/probe.js) | 只读访问、额度计算、匿名化和多来源合并 |
| [cli.js](./src/cli.js) · [replay.js](./src/replay.js) · [self-check.js](./desktop/self-check.js) | 命令行监视、事件回放与桌面自检 |
