# LOL Coach

**本机只读的 ADC 对局教练 · Windows 桌面软件**

LOL Coach 是一款面向英雄联盟 ADC 玩家的本地对局辅助与复盘软件：选人阶段给 BP 建议，对线期读取你这台电脑的公开对局信息与屏幕画面给出提示，赛后用 VOD 复盘台生成报告。所有数据都在你自己的电脑上处理——不读游戏内存、不读战争迷雾、不读真实敌方冷却、不发送游戏指令、不碰键鼠。

当前版本：**v3.3.2** ｜ 平台：Windows 10 / 11 x64（需安装 WebView2 Runtime，Win11 通常自带） ｜ 安装包约 220 MB

![LOL Coach 设置界面](live-coach/docs/preview-v3.0-settings-update-check.png)

## v3.3.2 更新

- **版本号升至 v3.3.2 并重新打包发布**：收录 v3.3.1 发布后的七项续修并统一所有版本常量为 **3.3.2**（桌面壳 `ExpectedVersion`、`server.mjs` `APP_VERSION`、LOL 助手服务与前端常量、首页/LOL 助手/VOD 页版本号、测试与文档），历史 3.3.1 / 3.3 / 3.2 更新记录保留。
- **浮窗自动显隐由桌面壳原生接管**：新增原生导演器（750ms 轮询 + 2×2 隐藏锚点 `public/overlay-director.html` 读取开关 + 关闭 WebView2 后台/遮挡节流），软件切后台、最小化、收进托盘、停留在 02/03/04 子页或被游戏遮挡时，局内悬浮层与 BP 浮窗都能正常弹出/收起；手动关 BP 窗本场不再自动重开，离开选人 3 秒宽限后关窗。
- **商店只推「非鞋大件」**：排除鞋子与散件小件，从 OP.GG 15 套核心路线按已出大件锚定原顺序，只显示还没出的大件；买完大件移除已出，只买小件不重选，非鞋大件满 3 件或路线出完即完全关闭（卖掉恢复），语音只提醒够钱合成大件。
- **四页「方向推页」保活切换不卡不闪**：新增 `public/page-transitions.js`，01～04 切页不再整页重载或截图过渡，页面 DOM/状态保留在 `#spaStage`，用 GPU 位移+透明度推页，空闲预热、支持前进后退；VOD 内页签与 BP 浮窗页签也统一方向推页。
- **界面与 BP 看板优化**：顶栏 Logo 去掉内外两层外框、放大并随深浅主题自动变色，左上角三圆点上移；BP 浮窗「03 对局看板」只显示我方四人（不含自己）近期战绩，并修复选人期间看板闪动/断联。
- **自动检查更新不变**：启动约 10 秒后每天最多自动读取 GitHub `update.json` 一次（可关），首页横幅与齿轮红点提醒，支持忽略版本、取消下载、立即重启或稍后下次启动替换；v3.3 / v3.3.1 可直接通过应用内更新升到 v3.3.2。全量 **48 套** Node 回归通过。
## v3.3.1 更新

- **版本号升至 v3.3.1 并重新打包发布**：把 v3.3 之后的四项续修一并收进发布包——① 装备推荐按英雄实际分路取 OP.GG 出装（辅助锤石不再显示 ADC 装备）；② 对局回线提示在 20:00 截止；③ 修复原生计分板快速点击「按了没反应」（补获 0x0001 按下位 + 点击排队）；④ 修复 02 LOL 助手 / 03 VOD 复盘台 / 04 局内浮窗设置页空闲态误显隐藏更新控件（`settings.css` 顶部 `[hidden]{display:none!important}` 兜底）。
- **版本统一**：桌面壳 `ExpectedVersion`、`server.mjs` 的 `APP_VERSION`、`lol-assistant-service.mjs`、`settings-ui.js` 与首页 / LOL 助手 / VOD 复盘台版本号全部为 **3.3.1**；桌面壳、全部测试断言与文档同步更新，历史 3.3 / 3.2 修订记录保留。
- **自动更新兼容三段版本号**：v3.3 及更早版本内置的检查逻辑按版本段比较（缺失段视为 0），可正确识别 `3.3.1` 为更新；更新清单 `update.json` 指向 `LOL-Coach-v3.3.1-win-x64.zip` 与 GitHub Releases v3.3.1。
- 重建发布包 `dist\LOL-Coach-v3.3.1-win-x64.zip`、`dist\update.json`、`dist\SHA256SUMS.txt` 并发布 GitHub Releases v3.3.1；全量 45 套 Node 回归 45/45 通过。

## v3.3 更新

- **启动自动检查更新**：桌面版启动约 10 秒后在后台读取 GitHub Releases 最新 `update.json`（`https://github.com/Messiitb/LOL-Coach/releases/latest/download/update.json`），每天最多一次（按本机日期判断），失败静默不打扰。设置项「启动时自动检查更新」默认开启，可在「设置 → 关于我们」关闭；关闭后仍可手动「检查更新」。配置与上次检查时间保存在 `live-coach-data\update\update-settings.json`（含 `autoCheck`、`ignoredVersion`、`lastCheckAt`、`lastResult`）。浏览器直接打开 8768 时不会自动检查。
- **首页更新横幅**：发现新版本且未被忽略时，首页内容区顶部显示「发现新版本 vX.Y · 当前 vA.B · 更新包约 N MB · 更新后自动重启」横幅，带 [更新内容] [立即更新] [忽略此版本] [×] 按钮；设置齿轮同时显示红点（关闭横幅后红点仍在，直到更新完成或忽略该版本）。无更新时首页无新增元素；忽略后该版本不再显示横幅与红点，但手动「检查更新」仍会显示新版本。
- **设置 → 关于我们改造**：更新状态红字提示 + 「有新版」标记 + 上次自动检查时间（今天 HH:MM / 昨天 / 具体日期）；「忽略此版本」与红色「立即更新」按钮；更新日志框（标题 / notes / 大小 / 发布时间 / 查看完整更新日志链接）；新增「启动时自动检查更新」开关（说明：打开软件时在后台检查 GitHub 最新版本，每天最多 1 次；只读取版本清单，不上传任何数据。关闭后仍可用「检查更新」手动检查）。
- **下载与就绪**：下载中显示进度条、已下载 / 总大小、约剩余时间与「取消下载」，当前版本可继续使用；取消下载后回到可「立即更新」状态且不显示错误。下载并校验大小与 SHA256 通过后显示「立即重启 / 稍后」：点「立即重启」自动关闭当前版本、替换程序文件并重启（预计 5–10 秒，设置 / 复盘记录 / 语音文件保留）；点「稍后」保留已解压的更新，下次启动时由桌面壳自动完成替换并重启。
- 桌面壳 `LoLCoachDesktop.cs`、`server.mjs`、`lol-assistant-service.mjs`、各页面与文档版本统一升级到 **v3.3**；`live-coach\tests\update-check-regression.mjs` 及新增的更新提醒 UI 回归覆盖新逻辑。

## v3.2 更新

- **删除 BP 阶段右下角的「对位分路」独立小窗**：只保留 BP 侧浮窗内的「02 对位分路」页签，屏幕更干净。
- **BP 浮窗「03 历史战绩」展示当前对局除自己外其余九人**：队友 4 人 + 敌方 5 人，每人近 10 局胜负/胜率/KDA 汇总与逐场摘要（默认展示最多 5 场）；隐藏、匿名或未连接时各有明确提示，仍只读本机客户端已公开数据。
- **聊天播报自动计时召唤师技能**：屏幕识读识别到「XX 使用了闪现」等聊天播报时，自动在「对局计时 → 双招」栏开始对应敌方英雄的技能倒计时；同一播报重复识读不会重复计时，60 秒内同一英雄同一技能不重置，可手动撤销。不读内存、不注入。
- 桌面壳重新编译、版本号同步升级到 3.2，应用内自动更新与全部既有功能保持不变。

## 功能特性

- **实时对局教练**：BP 选人阶段按本局位置给出推荐禁用 3 人 + 推荐人选 3 人（BP 侧浮窗分「01 推荐BP / 02 对位分路 / 03 历史战绩」三页签）；对线期提示（补刀 / 换血 / 回城 / 召唤师技能计时等）。
- **局内透明浮层**：一张可点击穿透的透明全屏浮层承载对局计时、重点提醒、装备与真眼提醒、商店推荐、Tab 经济估算与常驻简报；按住 Tab 时在原生计分板图标上左键计时、右键清除。
- **LOL 助手**：版本数据、英雄与对位信息、快捷查询，以及局内浮窗设置面板。
- **VOD 复盘台**：导入本地录屏，自动识别关键事件，生成可回看的复盘报告（时间轴 + 事件 + 建议）。
- **离线语音教练**：默认「御姐教练」离线语音包（120 句），可在设置里启用、停用或逐句管理；语音只在本机按文本哈希播放预合成 WAV，不联网、不实时合成。
- **极简 Hextech 界面**：浅色暖白·黑·蓝 / 深色黑·透白·正红两套主题，设置（外观 / 常规 / 对局助手 / 语音 / 关于我们）集中管理。
- **一键在线更新**：桌面版启动后每天至多一次自动读取 GitHub Releases 最新 `update.json`（可在设置关闭），发现新版本在首页顶部显示更新横幅与设置齿轮红点；「设置 → 关于我们 → 检查更新」可随时手动检查，点「立即更新」自动下载（可取消）、校验大小与 SHA256，就绪后立即重启或稍后（下次启动自动替换），保留个人数据。
- **安全边界**：只读官方接口与玩家屏幕信息，不读内存、不读战争迷雾、不读真实敌方冷却，不发送游戏指令、不碰键鼠；冷却/回线时间与经济参考值均为估算。

## 下载与安装

前往 [Releases](https://github.com/Messiitb/LOL-Coach/releases/latest) 页面下载最新的 `LOL-Coach-vX.Y-win-x64.zip`：

1. 将 zip **完整解压** 到一个目录（不要直接在压缩包里运行）；
2. 双击 `Start-LOL-Coach.cmd` 或 `LoLCoach.exe` 启动；
3. 首次运行会在同目录生成 `live-coach-data/` 用于保存设置、语音、报告与缓存；如需迁移或备份，整体拷贝这个目录即可。

> 便携包已内置 Node 运行时、便携 Python、ffmpeg、ONNX 模型、离线语音包和桌面壳，无需另外安装 Node / Python。

![界面预览](live-coach/docs/preview-v1.6-overlay.png)

## 更新与发布（GitHub Releases）

本项目以 **GitHub Releases** 作为唯一的同步更新通道：作者在 GitHub 发布新版本后，所有用户都可以通过同一条通道获取同步更新。

- 每个 Release 附带的资产：
  - `LOL-Coach-vX.Y-win-x64.zip`：完整便携安装包
  - `SHA256SUMS.txt`：安装包校验值
  - `update.json`：更新清单（版本号、标题、更新说明、下载地址、Release 页面、SHA256、文件大小、发布时间）
- 应用内入口：**设置 → 关于我们 → 检查更新**。
  - 桌面版（`LoLCoach.exe`，v3.1 起）联网读取 `https://github.com/Messiitb/LOL-Coach/releases/latest/download/update.json`（HTTPS，跟随 302 跳转，15 秒超时），发现新版本后显示更新说明与 **「立即更新」** 按钮：桌面壳把安装包下载到 `live-coach-data/update/download-v<版本>.zip`（先写 `.part`，显示下载进度），校验实际大小与 SHA256 后解压到 `live-coach-data/update/staging-v<版本>`（拒绝绝对路径、盘符与 `..` 路径穿越），再把应用脚本写到 `live-coach-data/update/apply-update.ps1` 并在窗口外重启自身、用 `robocopy /E` 覆盖程序文件后重新打开软件；日志写入 `live-coach-data/update/update.log`，个人数据目录 `live-coach-data/` 完整保留。
  - 桌面壳只接受 `https://github.com/Messiitb/LOL-Coach/releases/download/` 前缀的安装包地址与本仓库的 `pageUrl`；可用环境变量 `LIVE_COACH_UPDATE_URL` 覆盖清单地址做本地测试（此时放宽为与清单同源）。`LoLCoach.exe --update-selftest <out.json> [manifestUrl]` 可无副作用自检。
  - 直接用浏览器打开 `http://127.0.0.1:8768` 时仍为离线清单检查（读取本机 `update.json` / `manifest.json`，不联网）。
  - 更新包只替换程序文件；`live-coach-data/reports`、`lol-vod`、`downloads`、`dist`、`logs`、`.git`、`.agent-teams` 等目录不会被覆盖。
- 发布新版本的步骤（维护者，使用 GitHub CLI）：
  1. 修改版本号（`live-coach/server.mjs` 的 `APP_VERSION`、桌面壳的 `ExpectedVersion` 等）并提交推送到 `main`；
  2. 写本次更新说明到 `release-notes.md`（Markdown，列表会转成 `update.json` 的 `notes`）；
  3. 执行一键发布脚本（自动重建发布包、生成 `dist/update.json` 与更新说明，并上传到 GitHub Releases）：

     ```powershell
     powershell.exe -NoProfile -ExecutionPolicy Bypass -File release-github.ps1 -NotesFile .\release-notes.md
     ```

     脚本会创建标签 `vX.Y` 的 Release，上传 zip、`update.json`、`SHA256SUMS.txt`，并标记为 Latest；旧版本用户在应用内点击「检查更新」即可看到新版本，点「立即更新」完成自动更新并重启。
  - `update.json` 字段：`version`、`title`、`notes`、`url`（安装包下载地址）、`pageUrl`（Release 页面地址）、`sha256`、`size`、`publishedAt`。

## 仓库结构

```
.
├─ live-coach/           网页界面 + 本机 Node 服务
│  ├─ public/            前端页面与静态资源（主页 / LOL 助手 / VOD 复盘台 / 局内浮层）
│  ├─ src/               服务端业务模块（BP 建议、对线教练、VOD 分析等）
│  ├─ tests/             Node 回归测试（tests/*-regression.mjs）
│  ├─ tools/  scripts/   资源与工具脚本
│  ├─ vendor/            第三方源码与模型（英雄数据、小地图识别等）
│  └─ docs/              界面预览截图
├─ desktop/              C# WinForms + WebView2 桌面壳（无 Electron）
├─ packaging/            启动器与打包辅助文件
├─ build-release.ps1     一键生成便携发布包
├─ release-github.ps1    一键发布到 GitHub Releases（zip + update.json + SHA256SUMS.txt）
├─ Start-LOL-Coach.cmd   便携包 / 本地启动入口
└─ README-使用说明.md    完整使用说明书（功能、玩法、常见问题）
```

> 便携运行时与第三方大文件（`runtime/`、`live-coach/vendor/python/`、`live-coach/vendor/ffmpeg/`、`desktop/vendor/`、模型文件）不入库，由 Releases 安装包提供；本机用户数据 `live-coach-data/` 已被 `.gitignore` 排除，不会上传。

## 本地开发

- 启动本机服务（需要 Node.js 22+）：在 `live-coach/` 下执行 `node server.mjs`，默认端口 8768；加 `--no-open` 可不自动打开浏览器。
- 运行回归测试：在 `live-coach/` 下逐个执行 `node tests\*-regression.mjs`（或使用 `runtime\node.exe`）；测试需要临时目录时可设置 `TEMP`/`TMP` 到可写路径。
- 生成发布包：在仓库根目录执行
  `powershell.exe -NoProfile -ExecutionPolicy Bypass -File build-release.ps1`
  产物输出到 `dist/`。
- 桌面壳编译：`desktop/build.ps1`（依赖 .NET Framework 4.8 自带的 `csc.exe` 与 `desktop/vendor/` 中的 WebView2 SDK）。

## 数据与隐私

- 软件完全在本机运行；对局报告、语音文件、缓存均保存在 `live-coach-data/`，不随仓库分发。
- 本仓库不包含任何账号、密钥或令牌。
- 桌面版在开启「启动时自动检查更新」（默认开启）时，启动约 10 秒后会访问 GitHub Releases 读取 `update.json`，每天最多 1 次；关闭后只有在你点击「检查更新」或「立即更新」时才会访问 GitHub Releases（读取 `update.json`、下载安装包）。两种方式都不上传任何本机数据；浏览器版检查更新只读本机清单。

## 许可

本项目目前未附带开源许可证（默认保留所有权利）。如希望以开源方式分发，请先添加合适的 `LICENSE` 文件。
