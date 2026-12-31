// 运行：D:\LoL-ADC-Training\runtime\node.exe D:\LoL-ADC-Training\live-coach\tests\overlay-director-regression.mjs
// 3.3.2 修订（2027-01-01）：桌面宿主接管「局内悬浮层 + BP 浮窗」自动开关。
// 无论主窗口在前台/后台/最小化/收进托盘，也无论停留在 01 主页、02/03/04 子页，只要软件打开就应正常显隐。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const installRoot = path.resolve(root, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const readInstall = rel => fs.readFileSync(path.join(installRoot, rel), 'utf8');

const desktop = readInstall('desktop/src/LoLCoachDesktop.cs');
const server = read('server.mjs');
const app = read('public/app.mjs');
const directorHtml = read('public/overlay-director.html');
const docs = read('README.md');
const rootDocs = readInstall('README-使用说明.md');
const desktopDocs = readInstall('desktop/README.md');

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error('FAIL ' + name + (detail ? '：' + detail : ''));
  passed += 1;
  console.log('PASS ' + name);
}
function methodSlice(signature, nextSignature) {
  const start = desktop.indexOf(signature);
  if (start < 0) return '';
  const end = nextSignature ? desktop.indexOf(nextSignature, start + signature.length) : desktop.length;
  return desktop.slice(start, end > start ? end : start + 6000);
}

const tickBody = methodSlice('private async void OnOverlayDirectorTick(', 'private static Task<string> FetchDirectorStateAsync()');
const fetchBody = methodSlice('private static Task<string> FetchDirectorStateAsync()', 'private async Task<string> ReadDirectorOverlayPrefAsync()');
const prefBody = methodSlice('private async Task<string> ReadDirectorOverlayPrefAsync()', 'private void ApplyDirectorOverlayPref(');
const applyPrefBody = methodSlice('private void ApplyDirectorOverlayPref(', 'private void ApplyDirectorState(');
const applyBody = methodSlice('private void ApplyDirectorState(', 'private void SendHudState(');
const startBody = methodSlice('private async Task StartOverlayDirectorAsync()', 'private async void OnOverlayDirectorTick(');
const initUiBody = methodSlice('private async Task InitializeUiAsync()', 'private void');
const onBpClosedBody = methodSlice('private void OnBpClosed(', 'private async Task StartOverlayDirectorAsync()');
const formClosingBody = methodSlice('protected override void OnFormClosing(', 'protected override void OnFormClosed(');

check('版本保持 3.3.2', desktop.includes('ExpectedVersion = "3.3.2"') && server.includes("APP_VERSION = '3.3.2'") && docs.includes('版本：3.3.2'));

check('宿主新增导演器字段与独立常量（750ms 轮询、3 秒 BP 关窗宽限）',
  desktop.includes('private System.Windows.Forms.Timer _overlayDirectorTimer;') &&
  desktop.includes('private WebView2 _directorView;') &&
  desktop.includes('private bool _overlayDirectorTickRunning;') &&
  desktop.includes('private bool _directorOverlayEnabled = true;') &&
  desktop.includes('private bool _directorBpActive;') &&
  desktop.includes('private bool _directorBpUserClosed;') &&
  desktop.includes('private DateTime _directorBpInactiveSinceUtc = DateTime.MinValue;') &&
  desktop.includes('private const int DirectorBpCloseGraceMs = 3000;') &&
  desktop.includes('private const int DirectorTickIntervalMs = 750;'));

check('WebView2 关闭后台定时器/渲染器/遮挡节流（切后台、托盘、被游戏遮挡不卡顿）',
  desktop.includes('--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows') &&
  desktop.includes('new CoreWebView2EnvironmentOptions(chromiumArgs, null, null, false, null)'));

check('初始化顺序：主 WebView 创建与服务就绪后启动导演器，随后主窗照常加载首页',
  initUiBody.includes('await CreateMainWebViewAsync();') &&
  initUiBody.includes('await StartOverlayDirectorAsync();') &&
  initUiBody.indexOf('await serverTask;') < initUiBody.indexOf('await StartOverlayDirectorAsync();') &&
  initUiBody.indexOf('await StartOverlayDirectorAsync();') < initUiBody.indexOf('_webView.Source = new Uri(Program.BaseUrl);'));

check('导演器使用独立隐藏 2x2 WebView2 锚定本机源 localStorage，并限制导航与弹窗',
  startBody.includes('_directorView = new WebView2();') &&
  startBody.includes('_directorView.Width = 2;') &&
  startBody.includes('_directorView.Height = 2;') &&
  startBody.includes('Controls.Add(_directorView);') &&
  startBody.includes('await _directorView.EnsureCoreWebView2Async(_env);') &&
  startBody.includes('if (!IsLocalUri(ev.Uri)) ev.Cancel = true;') &&
  startBody.includes('ev.Handled = true;') &&
  startBody.includes('_directorView.CoreWebView2.Navigate(Program.BaseUrl + "overlay-director.html");'));

check('导演器计时器是 WinForms UI 计时器（不受 Chromium 后台节流影响）并启动即执行一次',
  startBody.includes('_overlayDirectorTimer = new System.Windows.Forms.Timer();') &&
  startBody.includes('_overlayDirectorTimer.Interval = DirectorTickIntervalMs;') &&
  startBody.includes('_overlayDirectorTimer.Tick += OnOverlayDirectorTick;') &&
  startBody.includes('_overlayDirectorTimer.Start();') &&
  startBody.includes('OnOverlayDirectorTick(this, EventArgs.Empty);'));

check('轮询防重入、关闭态短路、并发读取开关偏好与 /api/state',
  tickBody.includes('if (_closing || IsDisposed || _overlayDirectorTickRunning) return;') &&
  tickBody.includes('_overlayDirectorTickRunning = true;') &&
  tickBody.includes('Task<string> prefTask = ReadDirectorOverlayPrefAsync();') &&
  tickBody.includes('string json = await FetchDirectorStateAsync();') &&
  tickBody.includes('string prefRaw = await prefTask;') &&
  tickBody.includes('ApplyDirectorOverlayPref(prefRaw);') &&
  tickBody.includes('_overlayDirectorTickRunning = false;'));

check('拉取 /api/state 走后台线程且 2.5s 超时、禁用代理与 KeepAlive',
  fetchBody.includes('Task.Run(delegate') &&
  fetchBody.includes('Program.BaseUrl + "api/state"') &&
  fetchBody.includes('req.Proxy = null;') &&
  fetchBody.includes('req.KeepAlive = false;') &&
  fetchBody.includes('req.Timeout = 2500;') &&
  fetchBody.includes('req.ReadWriteTimeout = 2500;'));

check('网络/接口瞬时失败不改窗口显隐（只记日志直接 return，不闪窗）',
  tickBody.includes('if (string.IsNullOrEmpty(json))') &&
  tickBody.includes('_directorStateFailCount % 20 == 1') &&
  tickBody.includes('return;') &&
  tickBody.indexOf('if (string.IsNullOrEmpty(json))') < tickBody.indexOf('ApplyDirectorState(json);'));

check('悬浮层开关偏好读取 localStorage live-coach-overlay-v1 且仅 "1"/"0" 生效（失败保持原值）',
  prefBody.includes("window.localStorage.getItem('live-coach-overlay-v1')==='0'?'0':'1'") &&
  prefBody.includes('Task.WhenAny(exec, Task.Delay(500))') &&
  applyPrefBody.includes('if (value != "0" && value != "1") return;') &&
  applyPrefBody.includes('_directorOverlayEnabled = value == "1";'));

check('局内悬浮层显隐条件与 app.mjs 一致并受开关控制，正确处理 LOL 悬浮窗共存',
  app.includes("return Boolean(state?.snapshot) && (state.status === 'connected' || (state.mode === 'demo' && state.status === 'demo'));") &&
  app.includes('const want = Boolean(overlayEnabled && overlayShouldShow(state));') &&
  applyBody.includes('bool overlayShouldShow = hasSnapshot && (status == "connected" || (mode == "demo" && status == "demo"));') &&
  applyBody.includes('bool wantOverlay = _directorOverlayEnabled && overlayShouldShow;') &&
  applyBody.includes('if (!_overlayDesired)') &&
  applyBody.includes('(_overlay == null || _overlay.IsDisposed) && !_lolOverlayOpen') &&
  applyBody.includes('else if (_overlayDesired)') &&
  applyBody.includes('HideOverlay();'));

check('BP 浮窗逻辑：auto + bp.active 才开、3 秒宽限后关、超时重置手动关闭抑制',
  applyBody.includes('bool bpNow = mode == "auto" && bpActive;') &&
  applyBody.includes('if (!_directorBpUserClosed && (_bp == null || _bp.IsDisposed))') &&
  applyBody.includes('OpenBp();') &&
  applyBody.includes('_directorBpInactiveSinceUtc = DateTime.UtcNow;') &&
  applyBody.includes('TotalMilliseconds >= DirectorBpCloseGraceMs') &&
  applyBody.includes('_directorBpActive = false;') &&
  applyBody.includes('_directorBpUserClosed = false;') &&
  applyBody.includes('CloseBp();'));

check('BP 选人中途用户手动关闭不再反复重开（OnBpClosed 记录抑制标记）',
  onBpClosedBody.includes('if (_directorBpActive) _directorBpUserClosed = true;'));

check('退出时停止并释放导演器计时器与隐藏 WebView',
  formClosingBody.includes('_overlayDirectorTimer.Stop(); _overlayDirectorTimer.Dispose(); _overlayDirectorTimer = null;') &&
  desktop.includes('if (!_directorView.IsDisposed) _directorView.Dispose();'));

check('public/overlay-director.html 是无脚本轻量同源锚点（不额外发轮询、不占 UI）',
  directorHtml.includes('<meta charset="utf-8">') &&
  directorHtml.includes('<body></body>') &&
  !/<script\b/i.test(directorHtml) &&
  !/<iframe\b/i.test(directorHtml) &&
  !/<link\b/i.test(directorHtml));

check('server.mjs 静态目录 PUBLIC_DIR 直接提供 .html（overlay-director.html 开箱可访问）',
  server.includes("const MIME = { '.html': 'text/html; charset=utf-8'") &&
  server.includes('const file = resolve(PUBLIC_DIR, relative);') &&
  server.includes('function serveStatic('));

for (const [name, text] of [['live-coach/README.md', docs], ['README-使用说明.md', rootDocs], ['desktop/README.md', desktopDocs]]) {
  check(`${name} 记录桌面壳接管浮窗自动显隐修订`, text.includes('桌面壳状态同步接管局内与 BP 浮窗自动显隐') && text.includes('overlay-director.html'));
}
check('live-coach/README.md 引用新增回归脚本名', docs.includes('overlay-director-regression.mjs'));

console.log(`\nALL ${passed} overlay-director checks passed`);
