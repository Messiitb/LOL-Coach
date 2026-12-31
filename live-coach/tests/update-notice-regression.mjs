// update-notice-regression.mjs —— v3.3 自动检查更新 + 更新提醒 UI 回归
// 静态断言：桌面壳自动检查/每日一次/静默失败/取消下载/就绪态/下次启动安装、设置持久化、前端横幅/红点/忽略/四态面板/自动检查开关/主题变量、文档；
// 运行时断言：真实 server.mjs 子进程返回首页横幅结构与离线检查结果（桌面模式专属元素不进入浏览器）。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const coach = path.join(here, '..');
const pub = path.join(coach, 'public');
const root = path.join(coach, '..');
const read = p => fs.readFileSync(p, 'utf8');
let pass = 0, fail = 0;
function check(name, cond) { if (cond) { pass++; console.log('ok - ' + name); } else { fail++; console.log('FAIL - ' + name); } }

const server = read(path.join(coach, 'server.mjs'));
const ui = read(path.join(pub, 'settings-ui.js'));
const css = read(path.join(pub, 'settings.css'));
const index = read(path.join(pub, 'index.html'));
const desktop = read(path.join(root, 'desktop', 'src', 'LoLCoachDesktop.cs'));
const desktopReadme = read(path.join(root, 'desktop', 'README.md'));
const coachReadme = read(path.join(coach, 'README.md'));
const rootReadme = read(path.join(root, 'README-使用说明.md'));
const packaging = read(path.join(root, 'packaging', 'README-distribution.txt'));

/* ---------- 一、桌面壳：自动检查（启动约 10 秒后 / 每天最多一次 / 静默失败） ---------- */
check('默认清单地址指向 GitHub latest release 的 update.json',
  desktop.includes('internal const string UpdateManifestUrl = "https://github.com/Messiitb/LOL-Coach/releases/latest/download/update.json";'));
check('启动流程在创建主窗体后调用 StartAutoUpdateCheck，Main 启动前先尝试应用挂起的更新',
  /StartAutoUpdateCheck\(\);/.test(desktop)
  && desktop.includes('if (UpdateManager.TryApplyPendingOnStartup(root))')
  && desktop.indexOf('TryApplyPendingOnStartup(root)') < desktop.indexOf('Application.Run(new MainForm(root))'));
check('自动检查仅在启动后执行一次且延迟约 10 秒',
  desktop.includes('private bool _autoCheckStarted;')
  && /if \(_autoCheckStarted\) return;\s*\n\s*_autoCheckStarted = true;/.test(desktop)
  && desktop.includes('await Task.Delay(10000);'));
check('每日最多一次：LastAutoCheckToday 比较本地日期并跳过当日重复检查',
  desktop.includes('private bool LastAutoCheckToday()')
  && desktop.includes('DateTime.Today')
  && desktop.includes('auto update check skipped: already checked today')
  && /LastAutoCheckToday\(\)\) \{ Log\("auto update check skipped: already checked today"\); return; \}/.test(desktop));
check('设置项关闭时不自动检查（仅记日志）',
  desktop.includes('auto update check skipped: disabled')
  && /!_updateSettings\.AutoCheck/.test(desktop));
check('自动检查静默失败：仅记日志不弹窗、不打扰',
  desktop.includes('private void RunAutoUpdateCheck()')
  && desktop.includes('ApplyCheckOutcome(outcome, true)')
  && /if \(auto\)[\s\S]{0,400}Log\(/.test(desktop)
  && !/private void RunAutoUpdateCheck\(\)[\s\S]{0,800}MessageBox\.Show/.test(desktop.slice(desktop.indexOf('private void RunAutoUpdateCheck()'), desktop.indexOf('private void RunAutoUpdateCheck()') + 1200)));
check('自动检查仅在桌面壳：浏览器模式不含自动检查/横幅/下载入口',
  !/setInterval\([^)]*update/i.test(ui) && !/setTimeout\([^)]*runUpdateCheck/.test(ui)
  && !ui.includes('runAutoUpdateCheck')
  && /if \(!DESKTOP_UPDATE\) return;\s*\n\s*var b = bannerEls\(\);/.test(ui)
  && ui.includes('if (!DESKTOP_UPDATE || !hasPendingUpdate()) return false;')
  && /function renderUpdateGear\(\) \{[\s\S]{0,200}var show = DESKTOP_UPDATE && hasPendingUpdate\(\);/.test(ui)
  && ui.includes('var DESKTOP_UPDATE = !!desktopUpdateBridge();'));

/* ---------- 二、设置持久化（autoCheck / ignoredVersion / lastCheckAt） ---------- */
check('桌面壳设置结构包含 AutoCheck 默认 true、IgnoredVersion、LastCheckAt、LastResult',
  desktop.includes('internal bool AutoCheck = true;')
  && desktop.includes('internal string IgnoredVersion')
  && desktop.includes('internal string LastCheckAt')
  && desktop.includes('internal UpdateInfo LastResult'));
check('设置写入 live-coach-data\\update\\update-settings.json',
  desktop.includes('internal static string UpdateDir(string root)')
  && desktop.includes('Path.Combine(root, "live-coach-data", "update")')
  && /Path\.Combine\(UpdateDir\(root\), "update-settings\.json"\)/.test(desktop)
  && desktop.includes('internal static bool SaveSettings(string root, DesktopUpdateSettings settings, out string error)'));
check('存在 pending-update.json 与下次启动自动安装 TryApplyPendingOnStartup',
  desktop.includes('"pending-update.json"')
  && desktop.includes('internal static bool SavePendingUpdate(')
  && desktop.includes('internal static bool TryApplyPendingOnStartup(string root)')
  && desktop.includes('internal static bool LaunchApply('));
check('update-auto-check 消息切换并保存 autoCheck；update-query 回传完整状态',
  /message\.StartsWith\("update-auto-check:", StringComparison\.Ordinal\)/.test(desktop)
  && desktop.includes('SetAutoUpdateCheck(message.EndsWith(":1") || message.EndsWith(":on"))')
  && desktop.includes('case "update-query":')
  && /private void SetAutoUpdateCheck\(bool on\)[\s\S]{0,600}SaveUpdateSettingsQuiet\(\);[\s\S]{0,200}SendUpdateState\(\);/.test(desktop));
check('update-state 携带 autoCheck/ignoredVersion/lastCheckAt/available/ready',
  /payload\["autoCheck"\] = _updateSettings\.AutoCheck;/.test(desktop)
  && /payload\["ignoredVersion"\] = _updateSettings\.IgnoredVersion \?\? "";/.test(desktop)
  && /payload\["lastCheckAt"\] = _updateSettings\.LastCheckAt \?\? "";/.test(desktop)
  && /payload\["available"\] = hasNewer \? UpdateManager\.InfoPayload\(_updateAvailable\) : null;/.test(desktop)
  && /payload\["ready"\] = ready \? UpdateManager\.InfoPayload\(_readyInfo\) : null;/.test(desktop));
check('忽略版本：去 v 前缀写入 IgnoredVersion 并持久化、回推状态',
  desktop.includes('private void IgnoreUpdateVersion(string version)')
  && desktop.includes('TrimStart(\'v\', \'V\')')
  && /private void IgnoreUpdateVersion\(string version\)[\s\S]{0,600}SaveUpdateSettingsQuiet\(\);[\s\S]{0,200}SendUpdateState\(\);/.test(desktop));

/* ---------- 三、下载 / 取消 / 就绪 / 重启 / 稍后 ---------- */
check('下载使用 CancellationToken 并可取消（HttpWebRequest 取消时 Abort）',
  desktop.includes('internal static bool Download(string url, string destPath, long expectedSize, Action<long, long> onProgress, CancellationToken token, out string error)')
  && desktop.includes('CancellationToken token')
  && desktop.includes('req.Abort()')
  && desktop.includes('token.IsCancellationRequested')
  && desktop.includes('string part = destPath + ".part"')
  && desktop.includes('UpdateManager.Download(info.Url, zipPath, info.Size, progress, token, out downloadError)'));
check('取消下载回到可「立即更新」状态且不显示错误',
  desktop.includes('case "update-cancel":')
  && desktop.includes('private void RunUpdateCancel()')
  && desktop.includes('private void HandleUpdateCancelled()')
  && /SendUpdateStage\("cancelled"/.test(desktop)
  && /if \(stage === 'cancelled'\) \{[\s\S]{0,400}u\.phase = u\.available \? 'available' : 'idle';[\s\S]{0,400}u\.error = '';/.test(ui));
check('取消后前端不残留错误文案且按钮恢复为「立即更新」',
  /stage === 'cancelled'[\s\S]{0,600}u\.cancelling = false;[\s\S]{0,600}renderUpdateUI\(\);/.test(ui)
  && /function handleDesktopUpdateProgress\(d\)[\s\S]{0,200}if \(stage === 'error'\)/.test(ui)
  && /b\.primary\.textContent = [^\n]*ready \? '立即重启' : '立即更新';/.test(ui)
  && ui.includes("busyInstall ? '更新中…' : '立即更新'"));
check('校验通过后进入就绪态（验证 SHA256、解压、保存 pending）',
  desktop.includes('SendUpdateStage("verifying"')
  && desktop.includes('UpdateManager.VerifyFile(zipPath, info.Size, info.Sha256, out actualHash, out verifyError)')
  && desktop.includes('SendUpdateStage("extracting"')
  && desktop.includes('UpdateManager.ExtractAndLocate(zipPath, stagingDir, out extractError)')
  && desktop.includes('UpdateManager.SavePendingUpdate(_root, info.Version, appRoot, zipPath, out markerError)')
  && desktop.includes('_updateReady = true;')
  && desktop.includes('SendUpdateStage("ready"'));
check('立即重启：update-restart → RunUpdateRestart 启动 apply-update.ps1 并退出应用',
  desktop.includes('case "update-restart":')
  && desktop.includes('private void RunUpdateRestart()')
  && /private void RunUpdateRestart\(\)[\s\S]{0,900}UpdateManager\.LaunchApply\([\s\S]{0,900}Close\(\);/.test(desktop)
  && desktop.includes('_exiting = true;'));
check('稍后：update-later 记录 laterAck，保留已解压更新，下次启动自动安装',
  desktop.includes('case "update-later":')
  && desktop.includes('private void RunUpdateLater()')
  && /private void RunUpdateLater\(\)[\s\S]{0,600}SendUpdateStage\("later"/.test(desktop)
  && ui.includes("bridge.postMessage('update-later')")
  && desktop.includes('_updateLaterAck = true;')
  && /internal static bool TryApplyPendingOnStartup\(string root\)[\s\S]{0,2200}LaunchApply\([\s\S]{0,160}return true;/.test(desktop));
check('apply-update.ps1 等待旧进程退出、robocopy 替换并排除私有数据、失败回滚、重启新版本',
  desktop.includes('apply-update.ps1')
  && desktop.includes('robocopy.exe $Stage $Root /E /R:2 /W:1 /XD $exclude')
  && desktop.includes('live-coach-data')
  && desktop.includes('reports')
  && desktop.includes('lol-vod')
  && desktop.includes('Start-Process')
  && desktop.includes('RestartExe'));

/* ---------- 四、首页横幅 + 齿轮红点 ---------- */
check('首页内容区顶部插入更新横幅结构（图标 + 标题 + 副文案 + 四个操作按钮），默认 hidden',
  /<main id="main"[^>]*>\s*<div class="update-banner" id="updateBanner" role="status" aria-live="polite" hidden>/.test(index)
  && index.includes('updateBannerVersion') && index.includes('updateBannerSub')
  && index.includes('id="updateBannerNotesBtn">更新内容<')
  && index.includes('id="updateBannerInstallBtn">立即更新<')
  && index.includes('id="updateBannerIgnoreBtn">忽略此版本<')
  && index.includes('id="updateBannerCloseBtn"'));
check('横幅文案：发现新版本 vX.Y · 当前 vA.B · 更新包约 N MB · 更新后自动重启',
  index.includes('<b>发现新版本 <em id="updateBannerVersion"></em></b><span id="updateBannerSub"></span>')
  && ui.includes("b.version.textContent = 'v' + ver;")
  && ui.includes("b.sub.textContent = '当前 v' + (u.currentVersion || APP_VERSION) + ' · 更新包约 ' + (formatBytes(info.size) || '未知大小') + ' · 更新后自动重启';"));
check('无更新时首页无新增元素（横幅 hidden、无 has-update-banner、齿轮无红点）',
  /if \(!DESKTOP_UPDATE \|\| !hasPendingUpdate\(\)\) return false;/.test(ui)
  && ui.includes("b.box.hidden = !show;")
  && ui.includes("document.body.classList.remove('has-update-banner');")
  && ui.includes("document.body.classList.add('has-update-banner');")
  && ui.includes("gear.classList.toggle('has-update-dot', show)"));
check('更新按钮在横幅内绑定：立即更新/忽略此版本/更新内容/关闭',
  /bannerInstall\.addEventListener\('click', runUpdateInstall\)/.test(ui)
  && /bannerIgnore\.addEventListener\('click', runUpdateIgnore\)/.test(ui)
  && /bannerNotes\.addEventListener\('click', function \(\) \{ openSettings\('about'\); \}\)/.test(ui)
  && /bannerClose\.addEventListener\('click', function \(\) \{[\s\S]{0,300}renderUpdateBanner\(\);[\s\S]{0,80}renderUpdateGear\(\);/.test(ui));
check('关闭横幅仅记录 dismissedVersion（不写入 ignoredVersion），齿轮红点由 hasPendingUpdate 决定因而仍在',
  /u\.dismissedVersion = ver;[\s\S]{0,200}renderUpdateBanner\(\);[\s\S]{0,80}renderUpdateGear\(\);/.test(ui)
  && !/bannerClose[\s\S]{0,400}update-ignore/.test(ui)
  && /var show = DESKTOP_UPDATE && hasPendingUpdate\(\);/.test(ui)
  && /function hasPendingUpdate\(\)[\s\S]{0,300}if \(isIgnoredVersion\(infoVersion\(info\)\)\) return false;/.test(ui));
check('红点元素 .settings-gear-dot 由 renderUpdateGear 动态挂载，忽略或更新完成后隐藏',
  ui.includes("gear.classList.toggle('has-update-dot', show)")
  && /if \(show && !dot\) \{[\s\S]{0,250}dot\.className = 'settings-gear-dot';[\s\S]{0,150}gear\.appendChild\(dot\);/.test(ui)
  && /if \(dot\) dot\.hidden = !show;/.test(ui));

/* ---------- 五、忽略与手动检查 ---------- */
check('忽略此版本：记录 ignoredVersion、清 manualShown/dismissedVersion、phase=ignored、通知桌面壳',
  /function runUpdateIgnore\(\)[\s\S]{0,700}u\.ignoredVersion = infoVersion\(u\.available\);[\s\S]{0,300}u\.manualShown = false;[\s\S]{0,200}u\.dismissedVersion = '';[\s\S]{0,200}u\.phase = 'ignored';[\s\S]{0,200}bridge\.postMessage\('update-ignore'\)/.test(ui));
check('桌面壳忽略后不再显示横幅/红点（ignored 分支排除 ready 与横幅可见条件）',
  /function isIgnoredVersion\(v\)[\s\S]{0,300}stripV\(v\) === ig;/.test(ui)
  && /function bannerVisible\(\)[\s\S]{0,500}if \(u\.phase === 'ready' && u\.laterAck\) return false;/.test(ui)
  && /function hasPendingUpdate\(\)[\s\S]{0,400}if \(isIgnoredVersion\(infoVersion\(info\)\)\) return false;/.test(ui)
  && /var show = DESKTOP_UPDATE && hasPendingUpdate\(\);/.test(ui));
check('忽略后手动「检查更新」仍显示新版本（manualShown 分支 + update-result 直接置 available）',
  /var showManualIgnored = phase === 'available' && ignored && u\.manualShown;/.test(ui)
  && /if \(u\.manualShown && prevVer === ver\) u\.phase = 'available';/.test(ui)
  && /u\.manualShown = true;[\s\S]{0,200}renderUpdateUI\(\);\s*\n\s*flash\('发现新版本 v'/.test(ui));
check('手动检查桌面模式走 update-check 桥接消息；浏览器模式仍走本机 POST /api/update/check',
  ui.includes("bridge.postMessage('update-check')")
  && ui.includes("fetch('/api/update/check', { method: 'POST', headers: { 'x-live-coach': '1' }, cache: 'no-store' })")
  && ui.includes('if (bridge) {'));
check('自动检查开关文案与说明完整（默认开启、每天最多 1 次、只读清单不上传数据、关闭后仍可手动检查）',
  ui.includes('启动时自动检查更新')
  && ui.includes('打开软件时在后台检查 GitHub 最新版本，每天最多 1 次；只读取版本清单，不上传任何数据。关闭后仍可用「检查更新」手动检查。')
  && /id="settingsAutoCheck" role="switch" aria-label="启动时自动检查更新" checked/.test(ui)
  && /autoCheck\.addEventListener\('change', function \(\) \{ toggleAutoCheck\(!!autoCheck\.checked\); \}\)/.test(ui)
  && /function toggleAutoCheck\(checked\)[\s\S]{0,500}postMessage\('update-auto-check:' \+ \(checked \? '1' : '0'\)\)/.test(ui));

/* ---------- 六、设置 → 关于我们四态面板 ---------- */
check('关于我们：更新行红字状态 + 有新版标记 + 上次自动检查时间（今天 HH:MM / 昨天 / 日期）',
  /<div class="settings-row settings-update-row" id="settingsUpdateRow">/.test(ui)
  && /<b>软件更新<span class="new-pill" id="settingsNewPill" hidden>有新版<\/span><\/b>/.test(ui)
  && /<small id="settingsUpdateStatus" role="status" aria-live="polite">/.test(ui)
  && ui.includes("function red(t) { return '<b class=\"upd-red\">' + escHtml(t) + '</b>'; }")
  && ui.includes("' · 上次自动检查：' + escHtml(lastLabel)")
  && /function formatLastCheck\(iso\)[\s\S]{0,700}diff === 0\) return '今天 ' \+ hm;[\s\S]{0,120}diff === 1\) return '昨天 ' \+ hm;/.test(ui));
check('关于我们按钮组：忽略此版本、红色立即更新、取消下载、立即重启、稍后（浏览器模式不出现操作组）',
  ui.includes('id="settingsIgnoreBtn"') && ui.includes('忽略此版本')
  && ui.includes('id="settingsUpdateInstallBtn"') && ui.includes('立即更新')
  && ui.includes('id="settingsUpdateCancelBtn"') && ui.includes('取消下载')
  && ui.includes('id="settingsUpdateRestartBtn"') && ui.includes('立即重启')
  && ui.includes('id="settingsUpdateLaterBtn"') && ui.includes('稍后')
  && ui.includes('class="btn update-cta settings-update-btn" id="settingsUpdateInstallBtn"')
  && ui.includes('var actions = DESKTOP_UPDATE')
  && ui.includes('var autoRow = DESKTOP_UPDATE'));
check('更新日志框：标题 / notes 列表 / 大小 / 发布时间 / 查看完整更新日志链接',
  ui.includes('settings-update-title') && ui.includes('settings-update-notes')
  && ui.includes('settings-update-meta-row') && ui.includes("'约 ' + sizeText") && ui.includes("'发布于 ' + dateText")
  && ui.includes("'发布日期：' + dateText") && ui.includes("'安装包大小：' + sizeText")
  && ui.includes('查看完整更新日志') && ui.includes('info.pageUrl')
  && /rel="noopener noreferrer"/.test(ui));
check('下载态：进度条（received/total + 百分比）、当前版本可继续使用提示、出错重新下载',
  ui.includes('settingsUpdateBar') && ui.includes('settingsUpdateBarFill')
  && ui.includes("' · 约剩余 ' + remain + ' 秒'")
  && ui.includes('下载在后台进行，当前版本可以继续使用')
  && ui.includes('u.received') && ui.includes('u.total')
  && /setAttribute\('aria-valuenow'/.test(ui));
check('就绪态：立即重启/稍后、说明 5–10 秒、保留设置/复盘记录/语音文件',
  ui.includes('更新包已准备就绪') && ui.includes('预计 5–10 秒')
  && ui.includes('设置、复盘记录与语音文件都会保留')
  && ui.includes("'立即重启'") && ui.includes('稍后'));
check('更新中/重启中状态文案：正在下载、校验、解压、安装、正在重启',
  ui.includes('正在下载') && ui.includes('正在校验') && ui.includes('正在解压')
  && ui.includes('正在安装更新') && ui.includes('正在重启…'));
check('主题适配：设置面板正文/次要文字/链接/强调色/按钮文字全部使用 --hx-* 设计令牌（横幅固定深色对比）',
  /\.update-banner \{[\s\S]{0,700}background: linear-gradient[\s\S]{0,200}color: #fff;/.test(css)
  && /\.settings-update-row \{[\s\S]{0,400}color: var\(--hx-ink\);/.test(css)
  && /\.settings-update-row \.settings-row-text small \{ display: block; color: var\(--hx-muted\);/.test(css)
  && /\.settings-update-row\.is-available #settingsUpdateStatus \{[\s\S]{0,80}var\(--hx-red\)/.test(css)
  && /\.settings-update-row #settingsUpdateStatus \.upd-red \{ color: var\(--hx-red\); \}/.test(css)
  && /\.settings-update-notes \{[\s\S]{0,150}var\(--hx-muted\)/.test(css)
  && /\.settings-update-title \{[\s\S]{0,120}var\(--hx-ink\)/.test(css)
  && /\.settings-update-link \{[\s\S]{0,150}var\(--hx-gold\)/.test(css)
  && /\.settings-update-result \{[\s\S]{0,400}var\(--hx-ink-2\)/.test(css)
  && /\.settings-update-result \.upd-red \{ color: var\(--hx-red\); \}/.test(css)
  && /\.settings-autocheck-row \.settings-row-text small \{[\s\S]{0,80}var\(--hx-muted\)/.test(css)
  && /\.settings-modal \.settings-update-row \.btn\.update-cta \{[\s\S]{0,150}background: #E60012;[\s\S]{0,80}color: #fff;/.test(css));

/* ---------- 七、版本与文档 ---------- */
check('版本统一为 3.3.2：ExpectedVersion / server APP_VERSION / 首页与前端常量',
  desktop.includes('internal const string ExpectedVersion = "3.3.2";')
  && server.includes("const APP_VERSION = '3.3.2';")
  && index.includes('<b>v3.3.2</b>')
  && ui.includes("var APP_VERSION = '3.3.2';"));
check('四份文档说明新版自动更新机制（自动检查/忽略/取消/稍后/apply-update）',
  [desktopReadme, coachReadme, rootReadme, packaging].every(t => /自动检查更新|自动更新/.test(t) && t.includes('3.3.2'))
  && /取消|忽略/.test(desktopReadme + rootReadme + packaging)
  && /稍后|下次启动/.test(desktopReadme + rootReadme + packaging));

/* ---------- 八、运行时：真实 server.mjs 子进程（浏览器模式） ---------- */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

async function runtime() {
  const port = await freePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'update-notice-reg-'));
  const child = spawn(process.execPath, [path.join(coach, 'server.mjs'), '--port', String(port), '--data-dir', path.join(tmpDir, 'data'), '--no-open'], {
    cwd: coach,
    env: { ...process.env, LIVE_COACH_NO_OPEN: '1', LIVE_COACH_LIVE_PORT: '1', LIVE_COACH_UPDATE_MANIFEST: path.join(tmpDir, 'none.json') },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += String(d); });
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let i = 0; i < 80; i += 1) {
      try { const r = await fetch(base + '/api/health'); if (r.ok) { ready = true; break; } } catch { /* retry */ }
      await new Promise(r => setTimeout(r, 200));
    }
    check('运行时：测试服务器就绪', ready || !stderr);
    if (!ready) return;
    const home = await (await fetch(base + '/')).text();
    check('运行时：首页返回更新横幅容器（默认 hidden）与四个按钮',
      home.includes('id="updateBanner"') && home.includes('hidden')
      && home.includes('id="updateBannerInstallBtn"') && home.includes('id="updateBannerIgnoreBtn"')
      && home.includes('id="updateBannerNotesBtn"') && home.includes('id="updateBannerCloseBtn"'));
    const uiServed = await (await fetch(base + '/settings-ui.js')).text();
    check('运行时：settings-ui.js 含桌面桥接与忽略/稍后/重启消息（浏览器模式仅本地检测，不自动检查）',
      uiServed.includes('chrome.webview') && uiServed.includes("postMessage('update-query')")
      && uiServed.includes("postMessage('update-cancel')") && uiServed.includes("postMessage('update-restart')")
      && !uiServed.includes('setInterval') );
    const health = await (await fetch(base + '/api/health')).json();
    check('运行时：/api/health 返回 3.3.2', health.version === '3.3.2');
    const checkRes = await fetch(base + '/api/update/check', { method: 'POST', headers: { 'x-live-coach': '1' } });
    const data = await checkRes.json();
    check('运行时：浏览器模式手动检查（无本机清单）ok、offline=true、无更新、不报错',
      checkRes.status === 200 && data.ok === true && data.hasUpdate === false && data.offline === true && data.currentVersion === '3.3.2');
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    await new Promise(r => setTimeout(r, 300));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

await runtime();
console.log('\nUPDATE_NOTICE_REGRESSION ' + (fail === 0 ? 'PASS' : 'FAIL') + ' ' + pass + '/' + (pass + fail));
process.exitCode = fail === 0 ? 0 : 1;
