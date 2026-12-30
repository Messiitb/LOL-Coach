// v3.2 透明毛玻璃桌面窗口回归：DWM Acrylic + window-glass.css + 页面挂载 + 文档。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const LC = path.resolve(here, '..');
const ROOT = path.resolve(LC, '..');
const read = (p) => fs.readFileSync(p, 'utf8');
let pass = 0;
let fail = 0;
function check(name, ok) {
  if (ok) { pass++; console.log('ok - ' + name); }
  else { fail++; console.error('FAIL - ' + name); }
}

const glass = read(path.join(LC, 'public', 'window-glass.css'));
const hexCss = read(path.join(LC, 'public', 'hextech.css'));
const desktop = read(path.join(ROOT, 'desktop', 'src', 'LoLCoachDesktop.cs'));
const liveReadme = read(path.join(LC, 'README.md'));
const rootReadme = read(path.join(ROOT, 'README-使用说明.md'));
const desktopReadme = read(path.join(ROOT, 'desktop', 'README.md'));
const pages = {
  'index.html': read(path.join(LC, 'public', 'index.html')),
  'lol-assistant.html': read(path.join(LC, 'public', 'lol-assistant.html')),
  'lol-vod.html': read(path.join(LC, 'public', 'lol-vod.html')),
};
const server = read(path.join(LC, 'server.mjs'));
const screenshot = path.join(LC, 'docs', 'preview-v2.4-glass-window.png');
const logFile = path.join(ROOT, 'live-coach-data', 'desktop.log');

check('window-glass.css 存在且是完整的透明层', glass.length > 400 && glass.includes('html.glass-window'));
check('透明层只在 html.glass-window 下清空 html/body/cc-body 背景（无 bpv-body 残留）', glass.includes('html.glass-window { background: transparent !important; }') && glass.includes('html.glass-window body,') && glass.includes('html.glass-window body.cc-body {') && !glass.includes('bpv') && glass.includes('background-image: none !important;'));
check('window-glass.css 隐藏旧 aurora 装饰背景（无 bpv-bg 残留）', glass.includes('html.glass-window .bg-aurora,') && !glass.includes('bpv-bg') && glass.includes('display: none !important;'));
check('hextech.css M 段提供半透明深/浅底（深色 rgba(7,7,8,.90) / 浅色 rgba(250,246,237,.92)）', hexCss.includes('--hx-glass: rgba(7, 7, 8, .90);') && hexCss.includes('--hx-glass: rgba(250, 246, 237, .92);') && hexCss.includes('background: var(--hx-glass) !important;'));
check('hextech.css M 段保留半透明顶栏与侧栏/面板层级', hexCss.includes('var(--hx-top-alpha, var(--hx-top)) !important') && hexCss.includes('html.glass-window .settings-modal') && hexCss.includes('html.glass-window .cc-side'));
check('window-glass.css 不再写死旧深蓝半透明渐变', !glass.includes('rgba(5, 13, 25') && !glass.includes('rgba(4, 14, 29') && !glass.includes('rgba(8, 20, 38'));
check('hextech.css 在 3 个主页面位于 window-glass.css 之后（覆盖生效）', Object.values(pages).every((html) => { const g = html.indexOf('window-glass.css'); const h = html.indexOf('href="/hextech.css"'); return g > 0 && h > g; }));
check('三个主页面都引用了 window-glass.css', Object.values(pages).length === 3 && Object.values(pages).every((html) => html.includes('window-glass.css')));
check('window-glass.css 位于主样式之后（覆盖生效）', Object.entries(pages).every(([name, html]) => { const g = html.indexOf('window-glass.css'); const s = html.indexOf('<link rel="stylesheet"'); if (g < 0) return false; if (name === 'index.html') return g > html.indexOf('styles.css'); if (name === 'lol-assistant.html' || name === 'lol-vod.html') return g > html.indexOf('coach-center.css') && g > html.indexOf('lol-vod.css') && g > html.indexOf('lol-assistant.css'); return true; }));
check('C# 增加 DWM 扩展帧 P/Invoke', desktop.includes('DwmExtendFrameIntoClientArea') && desktop.includes('struct MARGINS'));
check('C# 增加 SetWindowCompositionAttribute / AccentPolicy', desktop.includes('SetWindowCompositionAttribute') && desktop.includes('struct AccentPolicy') && desktop.includes('ACCENT_ENABLE_ACRYLICBLURBEHIND = 4'));
check('C# 使用暗色窗口 / 圆角 / 去边框属性', desktop.includes('DWMWA_USE_IMMERSIVE_DARK_MODE = 20') && desktop.includes('DWMWA_WINDOW_CORNER_PREFERENCE = 33') && desktop.includes('DWMWA_BORDER_COLOR = 34'));
check('ApplyGlassBackdrop 同时做扩展帧、毛玻璃与回退返回', desktop.includes('internal static string ApplyGlassBackdrop(Form form, uint tintAbgr)') && desktop.includes('DwmExtendFrameIntoClientArea(form.Handle, ref margins)') && desktop.includes('SetAccent(form.Handle, ACCENT_ENABLE_ACRYLICBLURBEHIND, tintAbgr)') && desktop.includes('return "acrylic=" + acrylic + "; hr=" + hr;'));
check('主窗口调用玻璃方法（浅色暖白 tint 0xE6EDF6FA）并注入玻璃类', desktop.includes('EnableGlassBackdrop()') && desktop.includes('ApplyGlassBackdrop(this, 0xE6EDF6FA)') && desktop.includes('glass-window'));
check('BP 独立窗同样调用玻璃方法（浅色 tint 0xE6EDF6FA）', desktop.includes('NativeMethods.ApplyGlassBackdrop(this, 0xE6EDF6FA)') && desktop.includes('CoreWebView2NavigationCompletedEventArgs'));
check('主窗与 BP 窗 WebView2 默认背景都设为透明', (desktop.match(/DefaultBackgroundColor = Color\.Transparent/g) || []).length >= 3);
check('AddScript 对文档创建时机做了 DOMContentLoaded 回退', (desktop.match(/document\.addEventListener\('DOMContentLoaded',g,\{once:true\}\)/g) || []).length >= 2);
check('导航完成再补加 glass-window（主窗与 BP 窗）', (desktop.match(/ExecuteScriptAsync\("try\{document\.documentElement\.classList\.add\('glass-window'\);\}catch\(e\)\{\}"\)/g) || []).length >= 2);
check('没有用 Form.Opacity 假透明（毛玻璃走 DWM）', !/Opacity\s*=/.test(desktop));
check('desktop.log 记录到 acrylic 成功', fs.existsSync(logFile) && /window acrylic=True; hr=0/.test(read(logFile)));
check('文档描述了透明毛玻璃窗口', liveReadme.includes('透明毛玻璃') && liveReadme.includes('window-glass.css') && liveReadme.includes('preview-v2.4-glass-window.png'));
check('三份 README 版本/说明已同步 3.1', liveReadme.includes('版本：3.3.1') && rootReadme.includes('v3.3.1') && desktopReadme.includes('v3.3.1') && desktopReadme.includes('透明毛玻璃'));
check('全屏证据截图存在且不是空白', fs.existsSync(screenshot) && fs.statSync(screenshot).size > 300000);
check('服务端和三个主页面版本到 3.1', server.includes("const APP_VERSION = '3.3.1'") && pages['index.html'].includes('v3.3.1') && pages['lol-assistant.html'].includes('v3.3.1') && pages['lol-vod.html'].includes('v3.3.1'));
check('文档写明验收边界', liveReadme.includes('实际全屏截图验证了主页面') && liveReadme.includes('BP 独立窗的透明调用走同一 C# 方法且已静态检查'));

if (fail) { console.log(`FAIL WINDOW_GLASS_REGRESSION ${pass}/${pass + fail}`); process.exit(1); }
console.log(`WINDOW_GLASS_REGRESSION ${pass}/${pass + fail} PASS`);
