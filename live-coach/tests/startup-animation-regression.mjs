// 运行：D:\LoL-ADC-Training\runtime\node.exe D:\LoL-ADC-Training\live-coach\tests\startup-animation-regression.mjs
// v3.1：桌面启动加载界面使用 LOL Coach 透明 WebM 动画，只播放一次并停在最后一帧等待主界面就绪。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const loadDir = path.join(root, 'public', 'loading');
const html = read('public/loading/loading.html');
const js = read('public/loading/loading.js');
const css = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] || '';
const desktop = read('../desktop/src/LoLCoachDesktop.cs');
const readme = read('README.md');
const readmeTop = readme.slice(0, 16000);

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error('FAIL ' + name + (detail ? '：' + detail : ''));
  passed += 1;
  console.log('PASS ' + name);
}

const webm = fs.readFileSync(path.join(loadDir, 'logo.webm'));
const poster = fs.readFileSync(path.join(loadDir, 'logo-poster.png'));
check('启动动画资源已随 public/loading 一起打包（WebM + 最终帧 PNG）',
  webm.length > 100000 && poster.length > 100000
  && webm[0] === 0x1a && webm[1] === 0x45 && webm[2] === 0xdf && webm[3] === 0xa3
  && poster[0] === 0x89 && poster[1] === 0x50 && poster[2] === 0x4e && poster[3] === 0x47,
  'logo.webm / logo-poster.png 缺失或格式不符');
check('加载页只引用同目录动画资源，使用外链脚本以兼容服务端 CSP，不联网',
  html.includes('src="./logo.webm"') && html.includes('src="./logo-poster.png"')
  && html.includes('<script src="./loading.js" defer></script>')
  && !/<script(?![^>]*\bsrc=)/.test(html)
  && !/https?:\/\//i.test(html) && !/https?:\/\//i.test(js),
  '应使用 ./logo.webm、./logo-poster.png、外链 ./loading.js，且不含外网地址');
check('视频静音、行内播放、不循环、不显示控件，背景透明（小窗只露出 logo）',
  /<video\b[^>]*\bmuted\b/.test(html) && /\bplaysinline\b/.test(html)
  && /\bpreload="auto"/.test(html) && !/\bloop\b/.test(html) && !/\bcontrols\b/.test(html)
  && !/\bautoplay\b/.test(html)
  && /background:\s*transparent/.test(css) && /object-fit:\s*contain/.test(css) && /overflow:\s*hidden/.test(css),
  '视频属性或透明铺底不符合“只播一次、停在末帧”的要求');
check('加载脚本只播放一次，ended 后不重置/不循环，画面停在最后一帧',
  js.includes('video.play()') && js.includes("addEventListener('ended', notifyDone, { once: true })")
  && !js.includes('video.loop')
  && js.includes("classList.add('is-fallback')") && js.includes('timeupdate'),
  '脚本缺少单次播放或末帧保持逻辑');
check('动画结束（或失败兜底）通过 WebView2 消息通知桌面壳，且只通知一次',
  js.includes("window.chrome.webview.postMessage('loading-animation-done')")
  && js.includes('if (finished) return;') && js.includes('useFallback')
  && js.includes('video.addEventListener(\'error\', useFallback, { once: true })'),
  '缺少 loading-animation-done 一次性通知或失败兜底');
check('桌面壳用独立加载 WebView 播放动画，主 WebView 在后台就绪后再切换',
  desktop.includes('private async Task ShowStartupAnimationAsync()')
  && desktop.includes('private async Task CreateMainWebViewAsync()')
  && desktop.includes('_splashView = new WebView2();')
  && desktop.includes('SetVirtualHostNameToFolderMapping(')
  && desktop.includes('"lolcoach-loading.local"')
  && desktop.includes('"public", "loading"')
  && desktop.includes('_splashView.CoreWebView2.WebMessageReceived += OnSplashWebMessageReceived;')
  && desktop.includes('if (message == "loading-animation-done") MarkLoadingAnimationDone();')
  && desktop.includes('_webView.Source = new Uri(Program.BaseUrl);'),
  'C# 未接入独立加载 WebView 或未消费 loading-animation-done');
check('主界面就绪与动画结束两个条件都满足才显示主页面，末帧保持到主界面首帧绘制后再切换',
  desktop.includes('if (!_mainPageReady || !_loadingAnimationDone) return;')
  && desktop.includes('private void MarkLoadingAnimationDone()')
  && desktop.includes('private void MaybeRevealMain()')
  && desktop.includes('_mainPageReady = true;')
  && desktop.includes('_loadingAnimationDone = true;')
  && desktop.includes('_webView.Visible = true;')
  && desktop.includes('_revealDelayTimer.Interval = 500;')
  && desktop.includes('private void OnRevealDelayTick(object sender, EventArgs e)')
  && desktop.includes('private void CompleteReveal()')
  && desktop.includes('_splashView.Visible = false;')
  && desktop.includes('_splashView.Dispose();'),
  '双就绪门控 / 首帧绘制前末帧保持 / 释放加载页逻辑缺失');
check('桌面端保持只读本机边界：加载页与动画不访问游戏接口或外网',
  desktop.includes('private static bool IsLoadingUri(string uri)')
  && desktop.includes('u.Host == "lolcoach-loading.local"')
  && desktop.includes('settings.AreDevToolsEnabled = false;')
  && !/lolcoach-loading\.local[\s\S]{0,600}(fetch\(|https?:\/\/(?!lolcoach-loading\.local))/.test(desktop),
  '加载页导航白名单或本地资源边界缺失');
check('启动动画为 3.6 秒单次播放，配套 9 秒兜底定时器，失败时回退到文字加载页',
  desktop.includes('_splashFallbackTimer.Interval = 9000;')
  && desktop.includes('OnSplashFallbackTick')
  && desktop.includes('ShowStartupFailure')
  && desktop.includes('ShowMainLoadFailure')
  && desktop.includes('if (!File.Exists(Path.Combine(loadingDir, "loading.html")))'),
  '缺少 9s 兜底、错误回退或资源缺失兜底');
check('启动失败与页面加载失败不再显示旧“正在打开 LOL Coach 界面”初始文案，异常仍可见',
  desktop.includes('_loading.Text = "";') && desktop.includes('ShowStartupFailure("启动失败：')
  && desktop.includes('页面加载失败'),
  '旧加载文案或错误提示不符合预期');
check('启动动画在屏幕中央的小透明窗播放，主窗口离屏隐藏，动画结束后才恢复圆角主窗口',
  desktop.includes('private bool _splashMode;')
  && desktop.includes('private Rectangle _normalBounds = Rectangle.Empty;')
  && desktop.includes('protected override void OnLoad(EventArgs e)')
  && desktop.includes('internal sealed class StartupSplashForm : Form')
  && desktop.includes('internal const int SplashWidth = 480;')
  && desktop.includes('internal const int SplashHeight = 300;')
  && desktop.includes('TopMost = true;')
  && desktop.includes('BackColor = Color.FromArgb(255, 0, 255);')
  && desktop.includes('TransparencyKey = Color.FromArgb(255, 0, 255);')
  && desktop.includes('protected override bool ShowWithoutActivation { get { return true; } }')
  && desktop.includes('cp.ExStyle |= 0x00000020 | 0x00000080 | 0x08000000 | 0x00080000;')
  && desktop.includes('_splashForm = new StartupSplashForm(StartupSplashBounds());')
  && desktop.includes('_splashForm.Controls.Add(_splashView);')
  && desktop.includes('_splashForm.Show();')
  && desktop.includes('Location = new Point(-32000, -32000);')
  && desktop.includes('ShowInTaskbar = false;')
  && desktop.includes('Screen.FromRectangle(_normalBounds).Bounds')
  && desktop.includes('screen.Left + (screen.Width - width) / 2')
  && desktop.includes('screen.Top + (screen.Height - height) / 2')
  && desktop.includes('private void ExitSplashMode()')
  && desktop.includes('if (!_normalBounds.IsEmpty) Bounds = _normalBounds;')
  && desktop.includes('ShowInTaskbar = true;')
  && desktop.includes('UpdateMaximizedBounds();')
  && desktop.includes('ExitSplashMode();')
  && /if \(_webView != null && !_webView\.IsDisposed\)\s*\n\s*\{\s*\n\s*_webView\.Visible = true;[\s\S]{0,260}_loading\.Visible = false;\s*\n\s*ExitSplashMode\(\);/.test(desktop)
  && /width:\s*100vw/.test(css) && /height:\s*100vh/.test(css)
  && !/58vw/.test(css) && !/58vh/.test(css),
  '缺少居中小透明启动窗、主窗口离屏隐藏、动画结束后恢复主窗口或缩小动画的逻辑');
check('README 已记录启动动画与验证边界，版本号保持 3.2',
  readmeTop.includes('启动动画') && readmeTop.includes('loading.html') && readmeTop.includes('停在最后一帧')
  && readmeTop.includes('startup-animation-regression')
  && readmeTop.includes('transparent.mov') && readmeTop.includes('小透明窗')
  && desktop.includes('internal const string ExpectedVersion = "3.3.2";')
  && readmeTop.includes('版本：3.3.2'),
  'README 或版本号未同步');

console.log('STARTUP_ANIMATION_REGRESSION ' + passed + '/' + passed + ' PASS');
