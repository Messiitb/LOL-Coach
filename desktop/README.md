# LOL Coach · Windows 桌面版

`LoLCoach.exe` 是「LOL Coach · 局内 ADC 教练」的独立桌面外壳（v3.3.2）。它不重新实现教练逻辑，只负责：

> v3.3.2 修订（2027-01-01）：**版本号升至 3.3.2 并重新打包发布**。`ExpectedVersion` 由 `3.3.1` 改为 `3.3.2`，与 `server.mjs` `APP_VERSION` 等统一；本次安装包收录下面两条 v3.3.1 期间完成的桌面壳改动（原生导演器接管局内悬浮层与 BP 浮窗自动显隐、`overlay-director.html` 锚点与 WebView2 后台节流关闭）以及商店推荐同步向 `ShopOverlayForm` 发送 `shop-open:1/0`、隐藏时 `ApplyPreferredHeight(0)` 收起等改动。`--update-selftest`、启动自动检查更新、取消下载与「立即重启 / 稍后下次启动替换」逻辑保持不变。验证：`desktop/build.ps1` 重新编译 `LoLCoach.exe`，全量 48 套回归通过。
> v3.3.1 修订（2027-01-01）：**桌面壳状态同步接管局内与 BP 浮窗自动显隐（后台 / 最小化 / 托盘 / 非主页 / 游戏遮挡均正常出现）**。旧逻辑把 `overlay-show` / `overlay-hide` 与 `bp-window-open` / `bp-window-close` 放在主页 `public/app.mjs` 里，只有主窗口在前台且停在 01 主页时才稳定触发。现 `desktop/src/LoLCoachDesktop.cs` 新增导演器（`_overlayDirectorTimer` + `_directorView`）：
> - `InitializeUiAsync` 在 `CreateMainWebViewAsync()` 与服务就绪后调用 `StartOverlayDirectorAsync()`，再照常加载主页。`_directorView` 为 2×2 隐藏子控件，加载无脚本的 `public/overlay-director.html`（拦截非本机导航与弹窗，仅用于读取同源 `localStorage` 的 `live-coach-overlay-v1` 开关）。
> - WebView2 `CoreWebView2EnvironmentOptions` 附加 `--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows`，主 WebView 切后台/被遮挡也不再节流；导演器定时器本身是 WinForms `System.Windows.Forms.Timer`（750ms），原生 UI 线程计时不受浏览器节流影响。
> - 每次 tick 并发 `ExecuteScriptAsync` 读取开关偏好（500ms 超时，失败保持原值）与后台线程 GET `/api/state`（2.5s 超时、禁代理/KeepAlive）。请求失败只记日志直接返回、不修改任何窗口显隐（不闪窗）。
> - 局内透明悬浮层条件与 `app.mjs` `overlayShouldShow` 一致并受开关控制；若 `_lolOverlayOpen`（`LOL 悬浮窗` 已开）则只更新其 HUD 状态、不另开独立浮层。BP 浮窗为 `mode==='auto' && bp.active`；用户手动关窗（`OnBpClosed`）置 `_directorBpUserClosed` 本场选人不再重开，离开 `bp.active` 满 `DirectorBpCloseGraceMs`（3 秒）后才关窗并清零 `_directorBpActive`/`_directorBpUserClosed`/`_directorBpInactiveSinceUtc`。
> - `OnFormClosing` 停止并释放计时器，`OnFormClosed` 释放 `_directorView`。
> - 重新编译用 `desktop/build.ps1`（若 `LoLCoach.exe` 正在运行，先备份原 exe 再用相同 `csc.exe` 参数编译后替换）。回归测试：`live-coach/tests/overlay-director-regression.mjs`。

> v3.3.1 修订（2026-12-31）：**版本号升至 3.3.1 并重新打包发布**。`ExpectedVersion` 改为 `3.3.1`，与 `server.mjs` `APP_VERSION`、`lol-assistant-service.mjs`、`settings-ui.js` 及三个主页面版本号统一；本版收录 v3.3 之后未发布的四项续修：① 计分板点击计时补获快速点击（`OnHotkeyTick` 同时读取 `GetAsyncKeyState` 的 0x0001 按下过位，日志标记 `(fast tap)`）与 `overlay.js` 的 `sbClickQueue` 点击排队（最多 3 个）；② OP.GG 装备推荐按英雄真实分路取数据（`/api/prep?role=`、`coach-core.mjs`、`opgg-loadout.mjs` 的 `roleFromLivePosition`/`defaultRoleForChampion`）；③ 回线提示 20:00 截止（`live-assistant.mjs` 不再输出 `timerBoard.returns`）；④ `settings.css` 顶部全局 `[hidden]{display:none!important}` 修复 02/03/04 页设置弹窗空闲态误显隐藏的更新控件。`--update-selftest` 与自动更新逻辑保持不变，桌面壳按新的 3.3.1 常量重新编译并进入 `dist\LOL-Coach-v3.3.1-win-x64.zip` 发布。

> v3.3 修订（2026-12-31）：**启动自动检查更新 + 更新提醒 UI + 可取消下载 + 稍后安装**。`ExpectedVersion` 升级为 `3.3`；`UpdateManager` 常量 `UpdateManifestUrl` 默认 `https://github.com/Messiitb/LOL-Coach/releases/latest/download/update.json`，新增 `DesktopUpdateSettings`（`autoCheck` 默认 `true`、`ignoredVersion`、`lastCheckAt`、`lastResult`）持久化到 `live-coach-data\update\update-settings.json`，`PendingPath` 记录已解压的待安装更新 `live-coach-data\update\pending-update.json`（`version`/`stage`/`zip`/`createdAt`）。主窗口 `MainForm` 启动后通过 `StartAutoUpdateCheck()` 延迟约 10 秒在后台检查（`_closing`、`autoCheck`、`LastAutoCheckToday()` 按本地日期每天最多一次），失败静默不打扰、成功更新后落盘 `lastCheckAt`/`lastResult` 并推送页面；设置项开关由页面 `update-auto-check:1|0` 消息经 `SetAutoUpdateCheck` 持久化。消息桥新增：页面→壳 `update-query` / `update-check` / `update-install` / `update-cancel` / `update-ignore` / `update-later` / `update-restart` / `update-auto-check:<0|1>`；壳→页面 `update-state:<json>`（当前版本、autoCheck、ignoredVersion、lastCheckAt、laterAck、available、ready）、`update-result:<json>`（手动或自动检查结果，含 hasUpdate/ignored/latestVersion/title/notes/size/pageUrl/publishedAt/url/fileName/error）、`update-progress:<json>`（stage=downloading/verifying/extracting/ready/cancelled/later/error，含 percent/received/total/message）。下载支持 `CancellationToken`：`Download(url, dest, expectedSize, onProgress, token, out error)` 通过 `token.Register(req.Abort)` 与 `ReadWithCancellation` 取消读取，取消后写回「立即更新」状态、不显示错误。下载校验（大小 + SHA256）通过并解压定位程序根后进入「就绪」态：`update-restart` 调用 `UpdateManager.LaunchApply` 生成并启动 `live-coach-data\update\apply-update.ps1` 后退出应用；`update-later` 保留已解压更新与 `pending-update.json`，下次启动时 `UpdateManager.TryApplyPendingOnStartup(root)`（`Main` 中 `Application.Run` 之前）校验版本与暂存目录后自动执行替换并重启。`--update-selftest` 保留用于验证在线检查/下载校验全流程。浏览器模式（8768）不自动检查、无横幅、无下载，仅在「关于我们」手动检查本机更新清单。

> v3.2 修订（2026-12-31）：配合 Tab 经济面板的 Seraphine 风格中轴徽章，`LoLCoachDesktop.cs` 新增 `PostGeometry(width, height, globalScale, mirrored)` 向浮层推送 `overlay-geometry:<w>,<h>,<globalScale>,<mirrored>`（`PushOverlayState()` 时调用；按住 Tab 期间 2 秒节流重读 `game.cfg` 的 `HUD/GlobalScale` 与 `MirroredScoreboard`，`RefreshGameHudSettings` 变化时立即重推），使徽章在游戏原生计分板上保持对齐；版本号仍为 3.2，重新编译 `LoLCoach.exe` 并重启。

> v3.2 修订（2026-12-30）：版本号升至 **3.2**（`ExpectedVersion = "3.2"`）并重新编译 `LoLCoach.exe`；同步本工作树改动——删除 BP 阶段右下角对位分路独立小窗（保留 BP 侧浮窗）、BP 浮窗历史战绩展示当前对局除自己外九人、聊天区召唤师技能播报自动计时；3.1 的联网自动更新器（`UpdateManager`）保持不变。

> v3.1 修订（2026-12-30）：**应用内更新器（联网检查 GitHub Releases + 下载校验 + 自动覆盖重启）**。按用户要求「把软件内的更新按钮升级，使它可以在我上传新版本到 github 时能同步更新」，在 `LoLCoachDesktop.cs` 中新增 `UpdateManager` 类：`CheckForUpdate` 在后台线程用 `WebClient` 读取固定地址 `https://github.com/Messiitb/LOL-Coach/releases/latest/download/update.json`（HTTPS，`AllowAutoRedirect = true` 以跟随 GitHub 的 302 跳转，15 秒超时，JSON 上限 1 MB、notes 最多 12 条；可用环境变量 `LIVE_COACH_UPDATE_URL` 覆盖清单地址做本地测试），解析并校验 version / title / notes / url / pageUrl / sha256 / size / publishedAt，按版本号数值段比较判断是否有更新；`IsTrustedDownloadUrl` / `IsTrustedPageUrl` 只接受 `https://github.com/Messiitb/LOL-Coach/releases/download/` 前缀的安装包地址与本仓库页面地址（本地覆盖清单调试或自检时放宽为与清单同源），其余清空。安装流程 `InstallUpdate`：重新拉取清单 → 下载安装包到 `live-coach-data\update\download-v<版本>.zip`（先写 `.part`，30 秒超时，`DownloadProgressChanged` 回推百分比与已下载/总字节）→ 校验实际大小与 `size` 一致 → 计算 SHA256 与清单比对（失败删除半成品并报错）→ 解压到 `live-coach-data\update\staging-v<版本>`（拒绝绝对路径、盘符、`..` 与越界路径条目，并定位同时含 `runtime\node.exe` 与 `live-coach\server.mjs` 的程序根）→ 写 `live-coach-data\update\apply-update.ps1` 并以隐藏窗口启动后退出自身。脚本等待旧 `LoLCoach.exe` 退出（最长 120 秒）→ 结束安装目录内残留子进程 → `robocopy /E` 覆盖程序文件（排除 `live-coach-data`、`reports`、`lol-vod`、`downloads`、`dist`、`logs`、`.git`、`.agent-teams`；源码目录布局时还同步 `LoLCoach.exe` 与 WebView2 DLL 到 `desktop\`）→ 清理临时 zip 与 staging → 重新启动新版 `LoLCoach.exe`；日志写入 `live-coach-data\update\update.log`。**保留** `live-coach-data\` 全部个人数据（reports / lol-vod / voices / voice-pack 等）。WebView2 消息桥处理 `update-check` / `update-install` 并回推 `update-progress` / `update-result` 给页面；`--update-selftest <out.json> [manifestUrl]` 在后台线程运行自检后以退出码 0 退出；`ExpectedVersion` 同步改为 `3.1`。纯桌面壳改动，不改变任何游戏数据读取能力；`live-coach\tests\update-check-regression.mjs` 已覆盖 10 个自检运行时场景。

> v3.1 修订（2026-12-30）：**删除 BP 阶段右下角的「对位分路」独立小窗**。按用户要求删除 BP 阶段贴在屏幕右下角的对位信息窗口：删除 `BpLanesForm` 类（320×250、贴工作区右下角、跟随 `LeagueClientUx` 所在屏、`bp-lanes-close` 关闭消息）、`BpLanesUrl` 常量、`_bpLanes` 字段与 `OpenBpLanes` / `CloseBpLanes` / `OnBpLanesClosed`，`OpenBp` / `CloseBp` / `OnBpClosed` 不再联动该小窗；BP 侧浮窗（`?bpwin=1`，280×720）与主窗对位分路逻辑不变。`live-coach\public\app.mjs` 的 `?laneswin=1` 入口与 `renderBpLanes` 一并删除。已重新编译 `LoLCoach.exe`（版本 3.1）并重启程序生效。

> v2.1.0 起：所有局内 HUD 都是**同一张透明全屏浮层**上的块，不再分别开窗口。下面 1–14 条中提到的置顶小窗/商店小窗/单行独立悬浮窗口为历史行为（旧类仍在源码供参考，但正常路径不再实例化）；BP 独立教练仍为独立窗口。

1. 启动或复用 `..\live-coach\server.mjs` 提供的本机服务（仅 `127.0.0.1:8768`）。
2. 用 WinForms + WebView2 窗口加载 `http://127.0.0.1:8768/`，不打开系统浏览器。
3. 通过 WebView2 消息桥打开/关闭独立的置顶 HUD 小窗（`hud.html`）；小窗无任务栏、`TopMost`，数据仍来自同一个 `/api/state`。
4. 主窗口关闭时，结束由它启动的 Node 服务；如果 8768 上的服务原本就健康存在，则只复用它、不主动结束它。
5. v1.6.0 起，按页面发来的 `overlay-show` / `overlay-hide` 消息显示/隐藏独立透明「局内悬浮层」（`..\live-coach\public\overlay.html`，由 `GameOverlayForm` 承载）；v1.8.0 起改为在游戏窗口高度 80% 处水平居中的单行提醒，无提醒时窗口压成 1px 透明底。
6. v1.7.0 起，真实对局中按 P 打开游戏商店时，在屏幕右上角显示点击穿透的「装备推荐」小窗（`..\live-coach\public\shop.html`，由 `ShopOverlayForm` 承载）；再按 P、按 Esc、切出游戏或对局结束自动收起。演示中可用主窗口「预览商店推荐」按钮（`toggle-shop` 消息）预览。
7. v1.14.0 只保留「凯特琳 · 冷静女警」声线：`live-coach` 的 `public/caitlyn-voice.mjs` 提供唯一声音设计描述；`server.mjs` 启动 `..\voxcpm\voice_worker.py`，使用 `..\voxcpm\.venv` 与本地模型 `..\voxcpm\models\VoxCPM2` 合成 WAV，经 `/api/voice/say` 回传页面播放。模型缺失/失败时没有系统 TTS 回退，界面显示不可用且文字提醒照常；桌面宿主仍只提供窗口，不录音、不克隆英雄原声、不上传。
8. v1.11.0 的 BP 增强（双方预选/锁定汇总、对位好打候选、符文与双招）全部在 `live-coach` 的页面与本地数据中完成，桌面宿主只更新期望服务版本号。
9. v1.12.0 起 `LoLCoach.exe` 不包含 `..\voxcpm` 的 `.venv` 与约 5GB 模型；缺失时程序仍可运行，VoxCPM2 显示不可用（v1.14.0 起不再回退系统 TTS）。首次模型加载约 50–60 秒，非实时生成。
10. v1.13.0 的 4 位 ADC 非原声风格样例已按用户要求随 v1.14.0 移除（旧 `hero-style-voice.mjs` / `/api/voice/hero-say` 不再提供）；桌面宿主只同步期望服务版本号到 1.14.0。
11. v1.15.0 新增的「BP 模板预览」是 `..\live-coach\public\bp-templates.html` 的本地静态示例页（主页面顶部「05 BP 模板预览」进入；不读接口、不写设置、不联网）；桌面宿主只把期望服务版本号同步到 1.15.0，不新增任何读取或窗口能力。
12. v1.16.0 的局内三模板（装备与真眼提醒 / 对局计时 / Tab 经济对比）都在 `live-coach` 的页面与本机 API 中实现，桌面宿主只把期望服务版本号同步到 1.16.0，不新增窗口、全局热键或读取能力；Tab 对比是主窗口页面内的按住遮罩。
13. v1.17.0 的极简深蓝白 HUD 主题全部在 live-coach 的页面 CSS（主页面各 HUD + 独立小窗 + BP 模板预览）完成，桌面宿主只把期望服务版本号同步到 1.17.0；不新增窗口、热键或读取能力。
14. v1.18.0 新增「BP 实时教练」独立窗口（`BpCoachForm`）：主窗口在 BP 开始时通过 `bp-window-show` 消息让宿主打开 `/?bpwin=1` 窗口（始终置顶，默认 1180×900，可最小化/缩放）；BP 结束后 `bp-window-close` 自动关；页面上的「在独立窗口打开」按钮走同一条消息路径。已存在且最小化时会恢复并置前；主窗口关闭时一并清理。独立窗只收同一本机页面的 BP 视图，不新增读取能力、全局热键或游戏注入。

15. v2.1.0 的「教练中心」完全在 `live-coach` 的页面与 `GET /api/archive` 中实现，桌面宿主只把期望服务版本号同步到 2.0.0；`/api/archive` 只读本机 `live-coach-data\reports`，悬浮窗入口复用现有 `toggle-hud` / `toggle-shop` / `bp-window-show` 消息桥，不新增全局热键或窗口能力。

16. v2.1.0 把局内 HUD 合到**一张透明浮层**：`GameOverlayForm` 铺满游戏窗口客户区，`overlay.html/overlay.js` 在同一张浮层里定位六块（常驻简报、顶部装备与真眼提醒、右上对局计时、按 P 商店推荐、按住 Tab 经济对比、底部单行重点）；`MiniHudForm` / `ShopOverlayForm` 旧类保留但正常路径不再实例化，P/Esc 与 Tab 轮询直接切同一张浮层内的块。`toggle-hud` 现在只开关左上常驻简报；`overlay-ready` 后宿主会补推三块状态。网页版保留主界面局内助手。

17. v2.2.0 的「07 LOL 助手」是 `..\live-coach\public\lol-assistant.html` 页面 + 本机只读 `GET /api/lol-assistant`（适配 `wdzx-hub/lol-assistant-app` 的选人分析 / 对局分析 / 扩展接口思路；数据只来自现有 LCU/Live Client 公开接口与本地 Mock）。桌面宿主新增两条消息：`toggle-lol-overlay` 在现有全屏浮层上单独开关 LOL 助手顶部提示块（`lol-overlay:1|0` 回传状态，`lol-overlay-query` 查询），`minimize-game-window` 只最小化英雄联盟窗口（不最小化 LoLCoach 与浮层）；消息失败只影响这个按钮，不新增读取游戏能力、全局热键或注入。

18. v2.4.0 的「08 VOD 复盘台」完全在 live-coach 的本地页面与服务中：`public\lol-vod.html/.css/.js` + `src\lol-vod.mjs` + `vendor\lol-ai-coach` + `vendor\ffmpeg\venv`；桌面宿主只把期望服务版本号同步到 2.4.0，不新增读取、窗口或全局热键能力。VOD 页不联网、不接大模型；视频/记录/输出只在本机 `live-coach-data\lol-vod`。

19. 2.4.0 同版透明毛玻璃更新：主窗口 `MainForm` 与「BP 实时教练」独立窗 `BpCoachForm` 使用 DWM 扩展透明帧 + `SetWindowCompositionAttribute` 的 `ACCENT_ENABLE_ACRYLICBLURBEHIND` 毛玻璃（`NativeMethods.ApplyGlassBackdrop(form, 0x662A180A)`），WebView2 的 `DefaultBackgroundColor=Transparent`，注入 `html.glass-window` 后由 `live-coach\public\window-glass.css` 把五个主页面的背景改为透明/半透明。普通浏览器不加类，仍是不透明深色主题。Acrylic 仅影响窗口外观，不改任何 API、数据读取、全局热键或游戏窗口；系统关闭透明效果时页面仍有不透明底色可读。

20. v2.5.0 的商店推荐改用你自己 LoL 游戏里的「打开商店」快捷键：`MainForm` 启动及每 2.5 秒（限频）读取游戏目录下 `PersistedSettings.json` 的 `evtOpenShop`（或 `input.ini` 的 `evtOpenShop=`），优先最新可解析文件；支持 Ctrl/Alt/Shift 组合键、多绑定、功能键/数字键/鼠标侧键，读不到时回退 P。`OnHotkeyTick` 用 `IsShopHotkeyDown()` + `_shopHotkeyWasDown` 的按下沿触发商店推荐，旧 `_pWasDown` 与硬编码 `0x50` 热键已移除；Esc 关闭与按住 Tab 经济对比不变。只在游戏前台并已开浮层时响应，只读按键状态（`GetAsyncKeyState`），**不注册全局热键、不拦键、不注入**。当前本机配置读到的实际键是 V（`[v]`，vk 86）。`/api/hotkeys` 与 `/api/state.hotkeys` 向界面同步键名；鼠标点开商店或刚改键有最多约 2.5 秒延迟。

21. v2.6.0 只改局内 Tab 经济对比的浮层版式：`live-coach\public\overlay.js` 删除全屏 `.ov-econ-scrim`，`styles.css` 把 `.ov-econ-panel` 缩到 `clamp(280px,16.5vw,340px)` 并右贴计分板左缘外 8px；`overlay.html` 仍由同一个 `GameOverlayForm` 承载，Tab 仍由原 `OnHotkeyTick` 按住轮询，不新增窗口/热键/读取能力。

22. v2.7.0 只调局内浮层的尺寸与内容：常驻简报去掉双方存活（`ov-hud-alive` 删除），宽度 300→248px；Tab 经济对比宽度 316.8→268.8px；无新增窗口、全局热键或读取能力。

23. v2.8.0 只改局内浮层的对局计时：它改为常驻的小浮窗，开局没有资源/回线/闪现计时行时也显示「对局计时 · 常驻 · 估算」和一行占位（资源 · 回线 · 闪现 暂无倒计时）。它仍由 `GameOverlayForm` 承载，只受对局状态控制；关掉常驻简报仍保留计时。无新增窗口/热键/读取能力。
24. v2.9.0 只把对局计时常驻浮窗的宽度锁死在 `.ov-right` 的固定宽度（1080p 292px / 窄屏 268px），空态、1 条、2 条、多条计时同宽不横跳；计时数字使用等宽数字。仍由同一张 `GameOverlayForm` 浮层承载，无新增窗口、热键或读取能力。
25. v2.10.0 的**小地图侦察**是 `live-coach` 页面/服务在本机完成的可选能力：屏幕识读共享游戏画面后，前端裁 285×285 小地图，OpenCV 模板匹配敌方打野头像，`/api/minimap` 给状态、`/api/screen/observe.minimap` 传裁剪图；桌面宿主不新增窗口、热键或读取游戏的手段。

26. v2.11.0 的**小地图多英雄识别**完全在 live-coach 与本地 Python/ONNX worker 中：`minimap_worker.py` 用 `vendor\minimap\minimap_champions_best.onnx` 做多目标检测，`minimap-sighting.mjs` 做公开敌方名单过滤/13 区/2 帧确认，`server.mjs` 的 `/api/minimap` 与 `/api/screen/observe.minimap` 传同一条裁剪图链路。桌面宿主只把期望版本同步到 2.11.0，不新增窗口、热键或游戏读取方式；旧 OpenCV 模板仍在模型不可用时兜底。

27. v2.12.0 的**自动屏幕共享**由 live-coach 服务端 src/auto-screen.mjs 完成：进入真实对局（mode=auto,status=connected）后，GET /api/screen/capture 通过本机守卫 / 游戏状态守卫才调用本机 bundled ffmpeg 的 gdigrab 抓当前桌面一帧 PNG（1920×1080），public/screen.mjs 自动开始裁剪/OCR/ONNX 识别。用户不必再点「共享游戏屏幕」；没有对局不采集，手动停止后本场不再自动重启，进下一局重新开始；原手动共享作回退。桌面宿主未新增窗口、热键或额外读取游戏的方式；仍不保存/上传画面、不读内存/不注入。

28. v2.13.0 的**实时经济估算**在 live-coach 的 `src/live-assistant.mjs`、页面与浮层内完成：按公开补刀、击杀、助攻、游戏时间估算五路及全队实时经济（起始 500 + 补刀×21.5 + 击杀×300 + 助攻×150 + 被动工资 1:05 后 2.04/秒、15:00 后 2.4/秒），取代 Tab 经济卡/浮窗原先只合计装备参考值的展示；官方接口只公开自己的未花金币，本估算不是官方总经济、未计防御塔/悬赏等团队奖励。桌面宿主只把期望版本同步到 2.13.0，不新增窗口、热键、截屏或读取方式。

29. v2.14.0：BP 独立窗改为侧浮窗。
    - `BpCoachForm` 改为无边框窄窗：默认 340×720、最小 280×480，`TopMost = true`、`ShowInTaskbar = false`、`MinimizeBox = false`、`MaximizeBox = false`；由 `SnapToLeagueClient()` 读取英雄联盟客户端窗口的可见客户区边界（DWM 扩展框，失败回退 `GetWindowRect`），取客户端左缘与屏幕可用区之间空位：宽 280–420px、高不超过客户端，并随客户端移动/缩放（300ms 轮询）；找不到客户端时回退屏幕左上角 340×720。
    - 主窗 BP 页按钮改文案为「打开 BP 侧浮窗」；浏览器降级 `window.open('/?bpwin=1','live-coach-bp','popup=yes,width=340,height=720')`。
    - BP 开始时仍通过既有 `bp-window-show` 消息打开窄窗，离开英雄选择 `bp-window-close` 自动关闭；旧 `?bpwin=1` 页面/大窗渲染保留兼容。
    - 页面只显示窄布局（`renderBpCompact`）：当前该做什么、五路分路、我方英雄/符文/双招/核心装、3 名备选 ADC；不挂语音、局内浮层、屏幕识读。
    - 仍未在真实客户端英雄选择里实测自动弹出和贴靠/跟随；窄窗内容用 312/420 宽与 720 高下 headless 验证，未新增读取游戏的方式。

30. v2.15.0 的对局计时口径更新在 live-coach 的 `src/coach-core.mjs` / `src/live-assistant.mjs` / 前端页面与浮层完成：首条小龙 05:00、男爵 20:00 开局起表；`ChampionKill` 按死亡瞬间等级 + 游戏时间估算复活（不再 +18 秒回线）；所有已报点的召唤师技能及英雄关键技能按基础冷却进入计时板并显示本地图标；无阵亡事件时仍用公开 `respawnTimer` 兜底。桌面宿主只把 `ExpectedVersion` 同步到 2.15.0，无新增窗口、热键或读取游戏方式；浮窗仍是同一张 `GameOverlayForm`。

31. v2.16.0 的凯特琳声线切换到本机 VoiceStudio（OmniVoice）：`live-coach` 的 `src/voicestudio-voice.mjs` 调用本机 VoiceStudio 桌面程序（`D:\VoiceStudio\app`）的后端 `127.0.0.1:3900`（`/health` 与 `/v1/audio/speech`），旧的 `..\voxcpm` worker、模块与缓存已删除；桌面宿主只把 `ExpectedVersion` 同步到 2.16.0，无新增窗口、热键或读取游戏方式。使用语音前需先启动 VoiceStudio；未启动或模型未就绪时只显示不可用提示，文字提醒照常。

32. v2.17.0 的语音改为本机离线语音包「御姐教练」：`live-coach` 删除 `src/voicestudio-voice.mjs`、`src/voice-bank.mjs`、`public/caitlyn-voice.mjs` 与 `scripts/warm-voicestudio-cache.mjs`，新增 `src/voice-pack.mjs`（只读并校验 `live-coach-data\voice-pack\` 的 `manifest.json` 与预合成 WAV，零网络零合成）、`public/coach-voice.mjs`、`public/coach-voice-lines.mjs` 与 `scripts/build-voice-pack.mjs`；运行时不再调用本机 VoiceStudio（`127.0.0.1:3900`），也不需要先启动 VoiceStudio。桌面宿主只把 `ExpectedVersion` 同步到 2.17.0，无新增窗口、热键或读取游戏方式；未就绪时只显示不可用提示，文字提醒照常。

33. v2.18.0 的 BP 教练改版在 live-coach 页面与规则内完成：主 BP 页与 BP 侧浮窗去掉「现在该做什么 / 现在该干什么」提示，置顶显示按双方已亮阵容与对线英雄排序的「推荐人选」（最多 3 名，含对位与阵容标签/理由）；侧浮窗不再单列底部备选列表。桌面宿主只把 `ExpectedVersion` 同步到 2.18.0，无新增窗口、热键或读取游戏方式；仍只读公开选人信息，未亮不猜。

34. 2.18.0 修订（2026-12-29）**无边框窗口 + 自绘标题栏控制**：`MainForm` 保持 `FormBorderStyle.None`，不再依赖系统标题栏。`live-coach\public\window-chrome.css` 与 `window-chrome.js` 在五个主页面（index / coach-center / lol-assistant / lol-vod / bp-templates）加载，通过 WebView2 桥在顶栏右侧绘制最小化 / 最大化·还原 / 关闭三枚按钮（深色顶栏白色图标、浅色顶栏深色图标，关闭悬停红），顶栏空白处按住拖动窗口（排除按钮、链接、输入框、标签、`[role=button]`、`[data-no-drag]` 与 `.win-chrome`），双击空白切换最大化；四边 3px / 四角 8px `data-win-resize` 命中区拖拽缩放（最大化时隐藏）。页面 → 壳消息：`window-drag`、`window-resize:<top|bottom|left|right|top-left|top-right|bottom-left|bottom-right>`、`window-minimize`、`window-maximize-toggle`、`window-close`、`window-state-query`；壳 → 页面：`window-state:maximized|normal`（同步 `win-maximized` 类、`aria-label`「最大化窗口 / 还原窗口」、`aria-pressed` 与双图标切换）。`MainForm.OnWebMessageReceived` 新增这些分支，分别走 `BeginWindowDrag()`（`ReleaseCapture` + `WM_NCLBUTTONDOWN/HTCAPTION`）、`BeginWindowResize(edge)`（`HT*` 命中码）、`ToggleMaximize()`、`SendWindowState()`；自绘关闭按钮调用 `Close()`，继续走原有 `OnFormClosing` 停止自有 Node 服务并写 `desktop exit`。普通浏览器（无 `window.chrome.webview` 桥、非 `?chromePreview=1`）、`?bpwin=1` 的 BP 侧浮窗与局内 overlay/hud/shop 页面不启用。DWM 毛玻璃 tint 由 `0x662A180A` 改为浅色羊皮纸 `0xE6F7F5F5`（第 19 条所述方法不变，主窗与 BP 独立窗同用；日志仍为 `window acrylic=True; hr=0`），`apple.css` 在 `html.glass-window` 下使用半透明 `rgba(245,245,247,.88)` 底 + 纯黑顶栏。`LoLCoach.exe` 已重新编译：106,496 B（旧版备份 `LoLCoach.exe.pre-window-chrome` 104,448 B）；版本号仍 2.18.0。验证：`tests\window-chrome-regression.mjs` + 更新后的 `tests\window-glass-regression.mjs`（旧 0x66 tint 断言改为 0xE6F7F5F5），实机窗口 9701398（1400×900）无系统标题栏；UIA 触发自绘最大化 → 1920×1032，还原 → 1400×900 并同步标签；自绘关闭按钮优雅关闭，`desktop.log` 记录 `stopping owned server` 与 `desktop exit`、8768 释放；重开后新 node 进程健康、`/api/state` 等待对局。拖动与缩放命中区通过源码/静态测试覆盖，未以真实鼠标手动实测（自动化合成指针无法驱动 Windows 模态移动循环）。

35. 2.18.0 修订（桌面启动动画 · 透明 WebM 只播一次并停在最后一帧）：`MainForm` 不再先展示「正在启动 LOL Coach…」文字标签，而是在创建环境后立即用独立的加载 WebView2（`_splashView`）打开虚拟主机 `https://lolcoach-loading.local/loading.html`（映射到 `live-coach\public\loading`，仅本机资源、禁用右键/开发者工具/缩放/新窗口）播放 `logo.webm`（1920×1080、60fps、3.6 秒、VP9+Alpha，静音、`playsinline`、无 `loop`），`loading.js` 在 `ended` 或到达末帧时只发一次 `loading-animation-done`，之后停在最后一帧不循环；播放失败/自动播放被拒时显示最终帧 poster 并继续。服务启动（`EnsureServerAsync`）与隐藏的主 WebView2（`_webView`）创建/加载并行；`MaybeRevealMain` 以 `_mainPageReady && _loadingAnimationDone` 为门控：动画结束早于页面则停在末帧等待，页面先就绪也播完动画再显示主界面，显示后停并释放加载 WebView2；另有 9 秒兜底定时器、资源缺失时保留纯深色底、加载页导航失败与主页面加载失败分别回退到文字提示。加载页固定深色 `#070708`（与软件深色主题一致，不随浅色主题变化），不改变读取范围、全局热键、窗口能力，版本号仍 2.18.0。`LoLCoach.exe` 已用新源码重新编译（92,160 字节；旧版备份 `LoLCoach.exe.pre-startup-animation`）；主 WebView 先在下层绘制首帧，加载页在动画末帧再保持 500ms 后切换（`_revealDelayTimer` / `CompleteReveal`），避免首帧黑闪。`live-coach\tests\startup-animation-regression.mjs` 覆盖资源、单次播放/末帧、就绪门控与回退；headless Edge 验证 0.7s 已播、3.6s `ended` 且只发一次消息、4.7s/5.9s 保持末帧，失败回退截图验证通过；2026-12-30 02:42 已真实重启 LoLCoach.exe 实拍验证，日志显示加载页就绪、主页面已加载、动画结束后无黑帧直接显示主页。

36. 2.18.0 修订（2026-12-30，启动动画去窗口边框并缩小动画）：按用户要求「播放动画的时候不要显示软件的窗口边框，并把动画调小一些」，`MainForm` 新增 `_splashMode` / `_normalBounds`，在 `OnLoad` 中记录原窗口尺寸并进入启动全屏：`StartPosition=Manual`、`TopMost=true`、`Bounds=Screen.FromControl(this).Bounds`，`NativeMethods.ApplySplashChrome` 将 DWM 角设为 `DWMWCP_DONOTROUND` 并把边框颜色设为 `#070708`；`EnableGlassBackdrop` 与 `ApplyThemeTint` 在启动阶段跳过毛玻璃/圆角（主题延迟应用）。`CompleteReveal` 先隐藏加载页，再经 `ExitSplashMode` 恢复 `_normalBounds`、取消 TopMost、恢复当前主题的 Acrylic 与圆角后显示主界面。`live-coach\public\loading\loading.html` 的视频/兜底图改为 `min(58vw,1120px) × min(58vh,630px)`。`LoLCoach.exe` 重新编译为 93,184 字节（备份 `LoLCoach.exe.pre-splash-fullscreen`）；`startup-animation-regression.mjs` 12 项通过，全量 36 套通过。2026-12-30 02:46 真实重启验证：日志 `window splash borderless` → `startup splash fullscreen 1920x1080` → `startup animation page ready` → `main page loaded` → `startup animation finished` → `window acrylic=True; hr=0` → `startup window restored 1400x900` → `startup main page revealed`；实拍 1920×1080 全屏动画缩小无圆角、恢复 1400×900 主界面且无黑帧。版本号仍 2.18.0。

37. 2.18.0 修订（2026-12-30，启动动画改为屏幕中央的小透明窗，主窗口后台隐藏，并再缩小一档）：按用户要求「点击软件时在后台运行、动画期间屏幕上不显示软件窗口，动画结束后再显示窗口；动画不要全屏，在屏幕中央缩小播放，并再缩小一点」，`MainForm` 删除旧全屏 `ApplySplashChrome` / `SetSplashInputTransparent`，新增顶层 `StartupSplashForm`（无边框、TopMost、`ShowInTaskbar=false`、`ShowWithoutActivation` + `WS_EX_TRANSPARENT/TOOLWINDOW/NOACTIVATE/LAYERED` 点击穿透不抢焦点、品红 `TransparencyKey` 透明）承载 `_splashView`；窗口尺寸 `SplashWidth=480` / `SplashHeight=300`，由 `StartupSplashBounds()` 在当前屏居中。`OnLoad` 记录 `_normalBounds` 后把主窗移到 `(-32000,-32000)` 且隐藏任务栏，`OnShown` 仍负责托盘/主题/本机服务启动与主 WebView 的隐藏加载。`CompleteReveal` 先把主 WebView 设为可见并置前（主窗此时仍在屏幕外，内容可先绘制），再经 `ExitSplashMode` 关闭小窗、恢复 1400×900 Bounds、`ShowInTaskbar=true`、恢复当前主题毛玻璃并置前，避免露出主窗底色造成黑帧/品红闪屏。动画源按用户要求取 `dist/logo-animation/LOL-Coach-logo-animation-transparent.mov`（ProRes 4444 + Alpha）；WebView2/Chromium 不能直接解码 ProRes，已用 ffmpeg 从该 .mov 转码为透明 VP9 + Alpha 的 `live-coach\public\loading\logo.webm`（193,803 B，1920×1080、60fps、3.6s），`loading.html` 改为透明、视频 `100vw×100vh`、`object-fit:contain`，仍只播一次、末帧等主页面就绪、9 秒兜底与失败 poster。`LoLCoach.exe` 重新编译为 94,720 B（运行中不能用 build.ps1 拷贝 DLL 时用 csc 编译到临时目录、停 shell 后替换）；`startup-animation-regression.mjs` 更新为 12 项并随全量 36 套通过。2026-12-30 03:04 真实重启验证：`desktop.log` 记录 `startup main window hidden 1400x900` → `window hidden during startup animation` → `startup animation loading` → `startup animation page ready` → `main page loaded` → `startup animation finished` → `window acrylic=True; hr=0` → `startup window restored 1400x900` → `startup main page revealed`；每 500ms 全屏连拍确认仅约 115px 的 logo 居中透明叠在桌面上，无全屏底/窗口、无主窗口、无品红/黑闪；动画末帧后恢复 1400×900 主窗并正常渲染。版本号仍 2.18.0。

## 文件

- `LoLCoach.exe`、`app.ico`、`app.manifest`
- `Microsoft.Web.WebView2.Core.dll`、`Microsoft.Web.WebView2.WinForms.dll`、`WebView2Loader.dll`
- `src\LoLCoachDesktop.cs`：全部桌面宿主源码（C# 5 / .NET Framework 4.8，可用系统自带 `csc.exe` 编译），内含 `MainForm`、`BpCoachForm`、`MiniHudForm`、`GameOverlayForm` 与 `ShopOverlayForm`
- `build.ps1`：构建脚本
- `vendor\webview2-1.0.4402.50\`：构建时使用的 WebView2 SDK 包解压目录

## 游戏内透明悬浮层：只在需要提醒时出现一句（v1.6.0 起；v1.8.0 改版）

- `GameOverlayForm` 是一个独立的无边框 WinForms + WebView2 窗口：`TopMost`、`ShowInTaskbar=false`、`ShowWithoutActivation`，并带 `WS_EX_TOOLWINDOW`、`WS_EX_NOACTIVATE`、`WS_EX_LAYERED`、`WS_EX_TRANSPARENT` 扩展样式与 `TransparencyKey` 色键透明背景，因此鼠标点击会穿透到下面的游戏窗口，不抢焦点/任务栏。
- 它加载 `http://127.0.0.1:8768/overlay.html`（只允许本机地址），由 `overlay.js` 每 700ms 轮询同一份 `/api/state`，`overlay-core.mjs` 决定当前是否显示以及显示哪一句（`nowPlan.title`）。页面只用一行 `.go-brief` 短句，不再显示数据面板、长理由或步骤；内容高度用 `overlay-size:<px>` 报给宿主，0 表示隐藏。
- 位置：`GameOverlayForm.PositionOverlay()` 把窗口水平居中，窗口底边放在游戏窗口高度约 80% 处（角色技能条上方）；未找到游戏窗口时用主屏。窗口宽 460px；有提醒时高度由这一行内容决定（约 41px），无提醒时 `ApplyPreferredHeight(0)` 会压成 1px 透明底并继续轮询，不显示等待卡片。仅真实对局 `connected` 或合成演示 `demo` 时启用；`demo-ended`/等待或主窗口关闭时隐藏/关闭。
- 只在需要时出现：`urgent`（低血/低蓝等保命提醒）持续到条件解除，`alert` 约 6.5 秒自动收起，`steady` 普通阶段不显示；同 key 不反复弹、回普通阶段才重置。详细数字与步骤仍在主窗口。
- 它只呈现已有的公开数据与本地规则结果：**不读内存、不注入、不自动操作、不截屏**，也不读取对手真实冷却或迷雾内信息。
- 限制：这是独立顶层窗口覆盖，不是游戏内嵌 UI；独占全屏模式可能让它不可见，请用无边框/窗口模式。已在 speed1 合成演示中实测：urgent 时窗口 460×41 位于 (730,823)（底边 864=1080×0.8、水平居中），DOM 只显示「立刻脱离：生命只剩 28%」；steady 时 DOM 为空、窗口压到 460×2（1px 客户区加边框）；透明背景与点击穿透沿用 1.6.0 验证。未在真实召唤师峡谷对局中实测，也未覆盖超宽/多屏/高 DPI 组合。

## 装备推荐小窗与 P 键（v1.7.0）

- 真实对局中主窗口不显示“商店推荐”按钮；只有按 P 打开游戏商店时，宿主才打开 `ShopOverlayForm`，加载 `http://127.0.0.1:8768/shop.html`（只允许本机地址）。演示对局中可用主窗口「预览商店推荐」按钮（发送 `toggle-shop`）预览。小窗无边框、置顶、点击穿透，位置在游戏窗口的右上角（右 16px、上 16px，宽 300px，最小高 64px，高度由 `shop.js` 按内容上报 `shop-size:<px>` 自动适配）。
- 小窗**只显示推荐装备图标**：下一件较高、白框，可先买浅蓝框，可选白框，差金币灰显（v1.17.0 起；旧版为金/青）；名称只在 `aria-label`/`title` 里，不显示文字、金币、价格或差额。内容全部是 `/api/state` 的 `snapshot.shop` 公开数据与本地价格，不读取商店界面，也不代买。按 P、按 Esc、切出游戏或对局结束时自动关闭。
- P/Esc 由 `MainForm` 的 50ms 定时器轮询 `GetAsyncKeyState(VK_P / VK_ESCAPE)` 实现：只有游戏窗口在前台、且当前处于显示悬浮层状态（`overlayDesired`）时，P 才切换小窗；由 P 打开的小窗（`_shopGameLinked`）若按 Esc、切出游戏前台或离开对局会自动关闭，演示预览不受前台变化影响、仍由预览按钮或退出演示关闭；不注册全局热键、不吞键。官方接口没有商店开关状态，因此这是按默认商店键 P 的近似同步——鼠标点开商店或改过键位时可能无法跟随。演示预览走主窗口按钮 → `toggle-shop` 消息 → 同一个 `ToggleShop()`。代码路径已编译，本轮自动化只验证了演示按钮；未在真实游戏前台完整手动按 P 验证。

## BP 实时教练独立窗（v1.18.0）

- 当 /api/state 的 bp.active 变为真时，页面发送 bp-window-show，MainForm.OpenBp() 创建并显示 BpCoachForm（http://127.0.0.1:8768/?bpwin=1）；BP 结束页面发送 bp-window-close，主窗口关闭时也会清理 _bp。主窗 BP 页的「在独立窗口打开」按钮发送同一条 bp-window-show 消息。
- 独立窗置顶、可最小化/缩放、默认 1180×900，标题「LOL Coach · BP 实时教练」；只允许本机 URI。已有窗口最小化时，再次 OpenBp() 会先恢复 WindowState = Normal，再 Show/Activate/BringToFront。
- 独立窗页面处于 body.bp-standalone：隐藏 .topbar、.tabs 与 .site-foot，只显示 BP 视图与 #bpStandaloneBar（品牌字、关闭窗口）；会跳过语音、局内悬浮层、屏幕识读和其它页签切换，也不显示「在独立窗口打开」按钮。等待态下对主窗才有意义的 BP 操作按钮（进入实战指挥/准备赛前预案）隐藏。
- 浏览器版没有桌面桥时，按钮尝试 window.open('/?bpwin=1', 'live-coach-bp', 'popup=yes,width=1180,height=900')，是否允许由浏览器弹窗设置决定；独立窗的关闭按钮在无桌面桥时尝试 window.close()，不行则回主页面。

## 重新构建

在本目录执行（PowerShell 5 默认执行策略会拦 .ps1，显式 Bypass）：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File D:\LoL-ADC-Training\desktop\build.ps1
```

需要：Windows 自带的 .NET Framework `csc.exe`、`vendor\webview2-1.0.4402.50\lib\net462` 内的两个托管 DLL 和 `runtimes\win-x64\native\WebView2Loader.dll`，以及 `..\live-coach\public\assets\app-icon.ico`。运行时需要系统已安装 WebView2 Runtime（本机已安装）。

## 说明

- 桌面版没有新增任何读取游戏的手段：它只承载原有页面、原有本机 API 和原有公开数据边界。
- 顶层 `D:\LoL-ADC-Training\Start-LOL-Coach.cmd` 和桌面的 **LOL Coach** 快捷方式默认启动本程序。
- 测试用的可选环境变量 `LOLCOACH_WEBVIEW_EXTRA_ARGS` 只用于给 WebView2 传调试参数（正常启动不设置）；不会写入设置或上传。

## 2.18.0 修订（2026-12-29）：托盘 + 关闭到托盘 + 主题 tint 同步（源码）
- `LoLCoachDesktop.cs` 新增 `NotifyIcon` 托盘图标（`EnsureTray` 在 `OnShown` 创建；菜单「显示 LOL Coach」「退出 LOL Coach」；双击显示主窗口）。`_closeToTray` 默认 true；`OnFormClosing` 在 `_closeToTray && !_exiting` 时 `e.Cancel = true; HideToTray()` 隐藏到托盘，真正退出（托盘菜单调用 `ExitApplication` 设 `_exiting = true` 后 `Close()`）才清理 `_hud/_shop/_bp/_overlay`、释放 `_webView`、停止自有 Node 服务、释放托盘图标并写 `desktop exit`。
- WebView2 消息：`tray-preference:<0|1>` 同步「关闭到托盘」；`hud-preference:<0|1>` 设置 `_hudPreference` 并在悬浮层内应用常驻简报开关；`theme-tint:light|dark` 通过 `ApplyThemeTint` 重调 DWM Acrylic（浅色 `0xE6F7F5F5`，深色 `0xE61E1C1C`）；`window-state-query` 等原有自绘标题栏协议不变。
- 设置来源为 `live-coach\public\settings-core.js` 写入的 localStorage（`live-coach-close-tray-v1`、`live-coach-hud-v1` 等）；页面加载后通过桥发上述消息。局内 `overlay/hud/shop` 页面仍保持深色，不加载设置脚本。
- **构建/部署（已完成，2026-12-29 20:14:39）**：新程序 109,056 B（.NET Framework `csc` 编译，0 error，SHA256 `000B9D4B553DD3B5635E31FED8B3A6A334068740FDBC2DE58623DB7E50615FB7`）已由项目根目录的 `安装新版教练.cmd` / `deploy-new-coach.ps1` 部署成功并重启：`desktop\LoLCoach.exe` 现为 **109,056 B**（备份 `LoLCoach.exe.pre-settings-tray` 106,496 B、`LoLCoach.exe.pre-window-chrome` 104,448 B）；`live-coach-data\deploy-new-coach.log` 记录 `source=...\LoLCoach-new.exe size=109056`、`backup size=106496`、`deployed=...\LoLCoach.exe size=109056 sha256=000B9D4B...`、`started pid=24560`、`health_ok=True`、`DONE`；`/api/health` 返回 `{"ok":true,"app":"live-coach","version":"2.18.0","mode":"auto"}`，node 服务进程 22376（20:14:44 启动）；`live-coach-data\desktop.log` 20:14:45 记录 `window acrylic=True; hr=0`、`theme tint=dark`、`tray preference=on`、`hud preference=on`，网页资产 `settings-ui.js`、`settings.css`、`window-chrome.js`、`apple.css`、`apple-theme.js` 均为 200。部署脚本为纯 ASCII 的 Windows PowerShell 5.1 脚本（原因：UTF-8 无 BOM 含中文会被 5.1 误解析；`D:\deepseek` 目录带 Low 强制标签，其下编译的程序无法写项目目录，必须由项目目录内 Medium 标签的脚本执行拷贝）。**实机交互验证待用户完成**：程序当前已隐藏到系统托盘/任务栏最小化（窗口句柄 1510282，pid 24560；本会话 CUA 与 wincu 均无法交互 elevated 托盘），请在通知区域托盘图标（右键菜单「显示 LOL Coach」/「退出 LOL Coach」）或重新打开程序恢复窗口，验证：设置弹窗五个页签、浅色/深色切换与持久、关闭窗口→留在托盘（悬浮层继续工作）、托盘右键「退出 LOL Coach」→`desktop exit` 并停止 8768。自动验证边界：无法在实机点击托盘，托盘逻辑由源码 + `tests\settings-theme-regression.mjs` / `window-chrome-regression.mjs` 静态断言覆盖。**用户实机验证（20:17）**：`desktop.log` 记录 20:17:27 `main window hidden to tray`、20:17:33 `exit requested from tray` → `stopping owned server pid=22376` → `desktop exit`，证明关闭到托盘与托盘菜单「退出 LOL Coach」均正常、退出时释放 8768；当前程序已按用户选择退出，需使用时重新打开桌面图标 / `Start-LOL-Coach.cmd`。

## 2.18.0 修订（2026-12-29 21:20）：Hextech 配色 DWM tint 与玻璃层简化
- 按用户「极简 + 英雄联盟主题」重设计要求，`LoLCoachDesktop.cs` 的 DWM Acrylic tint 从 Apple 浅色羊皮纸 `0xE6F7F5F5` / 深色炭黑 `0xE61E1C1C` 改为 Hextech 配色：浅色羊皮纸 `0xE6E2EDF2`、深色深海蓝底 `0xE6130A01`（ABGR）。改动位置：`EnableGlassBackdrop()`（主窗初始）、`ApplyThemeTint(string mode)`（`theme-tint:` 消息）与 `BpCoachForm.OnShownHandler`（BP 独立窗初始），三处均改为浅色 `0xE6E2EDF2` / 深色 `0xE6130A01`；页面默认仍按 Windows 外观发 `theme-tint:light|dark`。
- `live-coach\public\window-glass.css` 简化为透明层（只清空 `html.glass-window` 的 html/body/cc-body/bpv-body 背景并隐藏 `.bg-aurora`/`.bpv-bg` 装饰），不再写死旧深蓝半透明渐变；半透明海克斯底色（深色 `rgba(1,10,19,.88)`、浅色 `rgba(242,237,226,.9)`）、顶栏/侧栏/设置弹窗面板改由 `live-coach\public\hextech.css` M 段统一。`window-chrome.css` 的关闭悬停红改为 `#B3261E`，按钮聚焦金色 `#C8AA6E`。
- `desktop\LoLCoach.exe` 已用 `desktop\build.ps1` 重新编译：109,056 B（2026-12-29 21:16:23，SHA256 `C3FD36159558AA1D9312099576D1FED62AF4885324330360F78061AAD9A187C3`）；旧备份 `LoLCoach.exe.pre-window-chrome`（104,448 B）与 `LoLCoach.exe.pre-settings-tray`（106,496 B）保留。版本保持 2.18.0。本次仅静态编译与文档/测试验证，未启动新 exe 实测实机毛玻璃；旧记录 `0xE6F7F5F5`、`0xE61E1C1C`、`0x662A180A` 均为历史值。

## 2.18.0 修订（2026-12-29 22:00）：极简配色 DWM tint 与玻璃层

- 按用户「浅色暖白为主、黑色为辅、蓝色为强调；深色黑色为主、透白为辅、正红为强调」要求，`LoLCoachDesktop.cs` 的 DWM Acrylic tint 改为浅色暖白 `0xE6EDF6FA` / 深色玄黑 `0xE6080707`（ABGR），改动位置：`EnableGlassBackdrop()`、`ApplyThemeTint(string mode)`、`BpCoachForm.OnShownHandler` 三处主窗/BP 窗/`theme-tint:` 消息同步。页面透明玻璃底（`live-coach\public\window-glass.css` 只清空背景，半透明底色由 `live-coach\public\hextech.css` M 段统一）随新配色改为浅色 `rgba(250,246,237,.92)`、深色 `rgba(7,7,8,.90)`；`window-chrome.css` 关闭悬停红 `#E60012`、按下 `#C9000F`、按钮聚焦 `var(--hx-gold)`。
- 编译与部署：检查时旧 `desktop\LoLCoach.exe`（78,848 B，2026-12-29 21:42:45）正在运行并占用 `Microsoft.Web.WebView2.*.dll`，`build.ps1` 的 `Copy-Item` 因此失败，未覆盖也未重启旧进程。改用 `csc.exe` 按 `build.ps1` 相同参数直接编译到新文件，并移到项目根目录 `LoLCoach-new.exe`（78,848 B，2026-12-29 21:57:41，SHA256 `3C838E92FA11614C8ED59115D7E97F4905AB15A90B5A11097AAA923A2790288A`，二进制内已确认含 `0xE6EDF6FA` 与 `0xE6080707` 立即数，不含旧 Hextech tint）。`deploy-new-coach.ps1` 已同步：源改为项目根 `LoLCoach-new.exe`（回退 `desktop\LoLCoach-new.exe`）、期望大小 78,848、旧 exe 备份名 `LoLCoach.exe.pre-palette`。用户运行 `安装新版教练.cmd` 即可替换并重启生效（会关闭当前窗口和 8768 服务）；在此之前当前窗口刷新已能看到新页面配色，仅标题栏 DWM tint 为旧值。
- 版本保持 2.18.0；本次为静态编译、二进制常量检查与文档/测试验证，未启动新 exe 实测实机毛玻璃。旧记录 `0xE6E2EDF2`、`0xE6130A01`、`0xE6F7F5F5`、`0xE61E1C1C` 均为历史值。

35. 2.18.0 修订（2026-12-30）：**移除 BP 模板预览**。按要求删除 BP 模板预览页面、顶栏与教练中心入口，`/bp-templates.html` 不再提供（404）；主页面导航先变为 `01 主页 / 02 教练中心 / 03 LOL 助手 / 04 VOD 复盘台`（随后教练中心页面亦已移除，当前主导航为 `01 主页 / 02 LOL 助手 / 03 VOD 复盘台`）。`window-chrome.js` 的顶栏选择改为 `.cc-top / .topbar` 两类，不再包含 bpv 页；桌面壳 C# 原本不引用该模板页，无需改动；发布包已重新生成。

36. 2.18.0 修订（2026-12-30）：**移除教练中心页面**。按用户要求「删掉教练中心页面板块」删除 coach-center.html / coach-center.js 及 coach-center-regression.mjs，当前主导航为 `01 主页 / 02 LOL 助手 / 03 VOD 复盘台`，`/coach-center.html` 不再提供（404）；桌面壳无需改动，发布包已重新生成。

## 2.18.0 修订（2026-12-30）：局内 Tab 计分板召唤师技能点击计时（点击观察，不遮挡计分板）
- 局内按住 Tab（既有 `OnHotkeyTick` 50ms `GetAsyncKeyState(0x09)` 轮询，另用同一轮询读 `GetAsyncKeyState(0x01/0x02)` 观察鼠标左右键，无新增全局监听库、不拦键、不吞点击）且游戏在前台时，浮层保持 `WS_EX_TRANSPARENT` 鼠标穿透，不再绘制任何计分板遮挡面板，也不切换窗口样式；游戏原生计分板正常显示与点击。`MainForm` 仅在左/右键按下的边沿把浮层内点击坐标、浮层宽高与 `Config\game.cfg` 的 `[HUD] GlobalScale / MirroredScoreboard` 通过 `overlay-scoreboard-click:<l|r>:<x>,<y>,<w>,<h>,<scale>,<mirror>` 发给 `overlay.js`（`PostScoreboardClick`）；`game.cfg` 读取失败时退回 `scale=0, mirror=0`，不阻断点击观察。
- `public/native-scoreboard.mjs` 按原生 TAB 计分板几何（`unit=min(h/1080,w/1920)`、`growth=1+0.52×GlobalScale`、行高 `66.4×growth×unit`、底部 `h/2+152.8×unit`、队伍 5 行按上单/打野/中单/下路/辅助；蓝队在左、红队在右，`MirroredScoreboard` 只镜像左队行内排列）计算每名敌方两个召唤师技能图标的命中框；左键命中原生计分板图标即通过 `POST /api/flash`（`action: report_flash`、`source: 'scoreboard'`、`enemyId`、`spellKey`、`x-live-coach: 1`、会话 `sessionId`）按 `gameData.gameTime` 开始该技能独立冷却计时；右键命中已计时图标发 `clear_flash` 清除；再次左键已计时图标只提示、不重置。浮层只显示 2.6 秒的小提示条（`.ov-sb-toast`，`pointer-events: none`），不新增窗口或热键。主界面「敌方召唤师技能冷却估算」面板同步支持选择任意召唤师技能、游戏时钟提示与按 `gameData.gameTime` 的倒计时。
- 限制：需要游戏保持**无边框窗口**模式（独占全屏下透明浮层可能不可见/无法交互）；该功能为玩家手动上报的估算，不是自动检测。主界面与浮层均显示此提示。
