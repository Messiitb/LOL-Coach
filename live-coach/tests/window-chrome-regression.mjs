// v3.1 修订回归：无边框主窗 + 自绘标题栏控制（window-chrome.css/js + WebView2 桥 + C# 窗口消息）。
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

const PUB = path.join(LC, 'public');
const js = read(path.join(PUB, 'window-chrome.js'));
const css = read(path.join(PUB, 'window-chrome.css'));
const shellCss = read(path.join(PUB, 'site-shell.css'));
const desktop = read(path.join(ROOT, 'desktop', 'src', 'LoLCoachDesktop.cs'));
const server = read(path.join(LC, 'server.mjs'));
const hexCss = read(path.join(PUB, 'hextech.css'));
const pages = {
  'index.html': read(path.join(PUB, 'index.html')),
  'lol-assistant.html': read(path.join(PUB, 'lol-assistant.html')),
  'lol-vod.html': read(path.join(PUB, 'lol-vod.html')),
};
const darkPages = ['overlay.html', 'hud.html', 'shop.html'].map((n) => read(path.join(PUB, n)));
const liveReadme = read(path.join(LC, 'README.md'));
const rootReadme = read(path.join(ROOT, 'README-使用说明.md'));
const desktopReadme = read(path.join(ROOT, 'desktop', 'README.md'));
const handoff = read(path.join(ROOT, '交接提示词-新对话.md'));

check('window-chrome.js / css 存在且非空', js.length > 4000 && css.length > 3000);
check('只通过 WebView2 桥或 ?chromePreview=1 启用', js.includes("window.chrome.webview") && js.includes("params.get('chromePreview') === '1'") && js.includes('if (!bridge && !preview) return;'));
check('BP 侧浮窗（?bpwin=1 / body.bp-standalone）不接管', js.includes("params.get('bpwin') === '1'") && js.includes("body.classList.contains('bp-standalone')"));
check('普通浏览器预览带窗壳时不调用真实窗口动作', js.includes('win-chrome-preview') && js.includes("if (preview && action === 'maximize') applyMaximized") && js.includes('if (!bridge) {') && js.includes("else if (action === 'close') send('window-close')"));
check('顶栏选择覆盖两类页面（.topbar / .cc-top），不再包含已删除的 bpv 页', js.includes("document.querySelector('.cc-top') || document.querySelector('.topbar')") && !js.includes('bpv-header') && !js.includes("'bpv'"));
check('自绘三按钮：关闭 / 最小化 / 最大化·还原，含 aria 与 title', js.includes('data-win-action="close"') && js.includes('data-win-action="minimize"') && js.includes('data-win-action="maximize"') && js.includes("'aria-label'") && js.includes("'aria-pressed'"));
const iClose = js.indexOf('data-win-action="close"');
const iMin = js.indexOf('data-win-action="minimize"');
const iMax = js.indexOf('data-win-action="maximize"');
check('窗口按钮按 macOS 顺序（关闭 / 最小化 / 最大化·还原），三色圆点齐备', iClose > 0 && iClose < iMin && iMin < iMax && js.includes('win-chrome-close') && js.includes('win-chrome-min') && js.includes('win-chrome-max') && ['#FF5F57', '#FEBC2E', '#28C840'].every((c) => css.includes(c)));
check('按钮含 SVG 图标与还原双框切换', js.includes('ICON_MIN') && js.includes('ICON_MAX') && js.includes('ICON_RESTORE') && js.includes('ICON_CLOSE') && js.includes('ic-restore'));
check('按钮容器标记 data-no-drag 且 role=group', js.includes("controls.setAttribute('role', 'group')") && js.includes("controls.setAttribute('data-no-drag', '')"));
check('消息协议：页面 → 壳 6 种消息齐全', ['window-drag', 'window-minimize', 'window-maximize-toggle', 'window-close', 'window-state-query', "'window-resize:'"].every((m) => js.includes(m)));
check('消息协议：壳 → 页面 window-state:maximized / normal', js.includes("data === 'window-state:maximized'") && js.includes("data === 'window-state:normal'") && js.includes("send('window-state-query')"));
check('最大化状态同步：win-maximized 类、aria-label 与 title、aria-pressed', js.includes("body.classList.toggle('win-maximized', on)") && js.includes("var label = on ? '还原窗口' : '最大化窗口'") && js.includes("maxBtn.setAttribute('title', label)") && js.includes("maxBtn.setAttribute('aria-pressed', on ? 'true' : 'false')"));
check('顶栏空白处 pointerdown 拖动（左键/主指针、排除顶边 5px、最大化时禁用）', js.includes("header.addEventListener('pointerdown'") && js.includes('e.isPrimary === false') && js.includes('e.pointerType === \'mouse\' && e.button !== 0') && js.includes('e.clientY < 5') && js.includes("body.classList.contains('win-maximized')") && js.includes("send('window-drag')"));
check('拖动排除交互元素（button/a/input/select/textarea/label/data-no-drag/win-chrome/role=button/contenteditable）', ['button, a, input, select, textarea, label, [data-no-drag], .win-chrome, [role="button"], [contenteditable="true"]'].every((s) => js.includes(s)) && js.includes('e.preventDefault()'));
check('顶栏空白双击切换最大化/还原', js.includes("header.addEventListener('dblclick'") && js.includes("send('window-maximize-toggle')"));
check('四边四角 resize 命中区：8 个边缘名 + data-win-resize + 最大化禁用', ['top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'].every((e) => js.includes("'" + e + "'")) && js.includes("zone.getAttribute('data-win-resize')") && js.includes("send('window-resize:'") && js.includes("if (body.classList.contains('win-maximized')) return;"));
check('resize 命中区只在真实桌面壳创建（预览不拦截页面边缘点击）', js.includes("if (bridge && !document.querySelector('.win-resize-zones'))"));
check('关闭按钮在预览无壳时不执行窗口动作', js.includes("if (preview && action === 'maximize') applyMaximized(!body.classList.contains('win-maximized'))") && js.includes("else if (action === 'close') send('window-close')"));
check('window-chrome.css：作用域绑定 body.win-chrome-on（无 bpv 残留）', css.includes('body.win-chrome-on .topbar') && css.includes('body.win-chrome-on .cc-top') && css.includes('body.win-chrome-on .win-chrome') && !css.includes('bpv-header') && !css.includes('settings-entry-bpv') && !css.includes('win-chrome-page-bpv'));
check('window-chrome.css：按钮 hover/active/focus-visible 与三色悬停态', css.includes('.win-chrome-btn:hover') && css.includes('.win-chrome-btn:focus-visible') && css.includes('.win-chrome-btn.win-chrome-close:hover') && css.includes('#E2463F') && css.includes('.win-chrome-btn.win-chrome-min:hover') && css.includes('.win-chrome-btn.win-chrome-max:hover'));
check('window-chrome.css：三色圆点固定左上角（方案 C top 18px），默认隐藏符号、悬停/聚焦浮现', css.includes('body.win-chrome-on .win-chrome') && css.includes('left: 16px;') && css.includes('top: 18px;') && css.includes('top: 34px;') && css.includes('opacity: 0;') && css.includes('.win-chrome:hover .win-chrome-btn svg') && css.includes('.win-chrome-btn:focus-visible svg'));
check('site-shell.css：顶栏 Logo 去外框 B1（44×44 透明槽位 + 40px 纯准星 svg / 22px 字）', shellCss.includes('html body header.site-topbar .site-brand-mark') && shellCss.includes('width: 44px !important;') && shellCss.includes('height: 44px !important;') && shellCss.includes('width: 40px !important;') && shellCss.includes('height: 40px !important;') && shellCss.includes('border: 0 !important;') && shellCss.includes('background: transparent !important;') && shellCss.includes('box-shadow: none !important;') && !shellCss.includes('border-radius: 13px !important;') && shellCss.includes('font-size: 22px !important;'));
const logoPages = {
  'index.html': pages['index.html'],
  'lol-assistant.html': pages['lol-assistant.html'],
  'lol-vod.html': pages['lol-vod.html'],
  'clean/index.html': read(path.join(PUB, 'clean', 'index.html')),
};
const logoSvgMatch = (h) => (h.match(/<span class="brand-mark site-brand-mark"[^>]*>(<svg[^>]*>[\s\S]*?<\/svg>)<\/span>/) || [])[1] || '';
check('四页（01/02/03/04）顶栏 Logo SVG 均无内外两层框且用 --hx-ink 随深浅主题切换', Object.values(logoPages).length === 4 && Object.values(logoPages).every((h) => { const s = logoSvgMatch(h); return s.startsWith('<svg viewBox="64 64 384 384">') && !s.includes('<rect') && !s.includes('#F4EFE4') && !s.includes('fill="#000"') && s.includes('stroke="var(--hx-ink)"') && s.includes('fill="var(--hx-ink)"'); }));
check('window-chrome.css：设置入口两页统一固定贴右上角（36px 圆形）', ['body.win-chrome-on .topbar .settings-icon-btn', 'body.win-chrome-on .cc-top .settings-entry'].every((s) => css.includes(s)) && css.includes('right: 16px;') && css.includes('width: 36px;') && css.includes('height: 36px;') && css.includes('font-size: 0;'));
check('window-chrome.css：最大化时隐藏最大化图标/恢复图标按类切换', css.includes('body.win-chrome-on.win-maximized .win-chrome-btn .ic-max') && css.includes('body.win-chrome-on.win-maximized .win-chrome-btn .ic-restore') && css.includes('display: none'));
check('window-chrome.css：resize 层 pointer-events none 外层 + 边角 auto + 8 个光标', css.includes('pointer-events: none;') && css.includes('pointer-events: auto;') && ['ns-resize', 'ew-resize', 'nwse-resize', 'nesw-resize'].every((c) => css.includes(c)) && css.includes('body.win-chrome-on.win-maximized .win-resize-zones'));
check('三个主页面都引用了 window-chrome.css 与 window-chrome.js', Object.values(pages).length === 3 && Object.values(pages).every((h) => h.includes('window-chrome.css') && h.includes('window-chrome.js')));
check('window-chrome 在 hextech-theme.js 之后加载（覆盖层顺序）', Object.values(pages).every((h) => { const a = h.indexOf('hextech-theme.js'); const w = h.indexOf('window-chrome.js'); return a >= 0 && w > a; }));
check('局内 overlay.html / hud.html / shop.html 不引用 window-chrome', darkPages.every((h) => !h.includes('window-chrome.css') && !h.includes('window-chrome.js')));
check('C# 主窗/BP窗等仍保持 FormBorderStyle.None', (desktop.match(/FormBorderStyle = FormBorderStyle\.None;/g) || []).length >= 4);
check('C# OnWebMessageReceived 接入 window-drag / resize / minimize / maximize-toggle / close / state-query', desktop.includes('private void OnWebMessageReceived(') && desktop.includes('message.StartsWith("window-resize:", StringComparison.Ordinal)') && desktop.includes('case "window-drag":') && desktop.includes('case "window-minimize":') && desktop.includes('case "window-maximize-toggle":') && desktop.includes('case "window-close":') && desktop.includes('case "window-state-query":'));
check('C# BeginWindowDrag：ReleaseCapture + WM_NCLBUTTONDOWN(HTCAPTION)', desktop.includes('private void BeginWindowDrag()') && desktop.includes('NativeMethods.ReleaseCapture();') && desktop.includes('NativeMethods.SendMessage(Handle, NativeMethods.WM_NCLBUTTONDOWN, (IntPtr)NativeMethods.HTCAPTION, IntPtr.Zero);'));
check('C# BeginWindowResize：8 个 HT 命中码 + ReleaseCapture + WM_NCLBUTTONDOWN', desktop.includes('private void BeginWindowResize(string edge)') && ['HTTOP', 'HTBOTTOM', 'HTLEFT', 'HTRIGHT', 'HTTOPLEFT', 'HTTOPRIGHT', 'HTBOTTOMLEFT', 'HTBOTTOMRIGHT'].every((e) => desktop.includes('hit = NativeMethods.' + e + ';')) && desktop.includes('NativeMethods.SendMessage(Handle, NativeMethods.WM_NCLBUTTONDOWN, (IntPtr)hit, IntPtr.Zero);'));
check('C# P/Invoke：ReleaseCapture / SendMessage / WM_NCLBUTTONDOWN=0x00A1 / HTCAPTION=2', desktop.includes('internal static extern bool ReleaseCapture();') && desktop.includes('internal static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);') && desktop.includes('internal const int WM_NCLBUTTONDOWN = 0x00A1;') && desktop.includes('internal const int HTCAPTION = 2;'));
check('C# ToggleMaximize：最大化↔还原 + 回传状态；OnResize 同步', desktop.includes('private void ToggleMaximize()') && desktop.includes('WindowState = FormWindowState.Normal;') && desktop.includes('WindowState = FormWindowState.Maximized;') && desktop.includes('private void SendWindowState()') && desktop.includes('"window-state:" + (WindowState == FormWindowState.Maximized ? "maximized" : "normal")') && desktop.includes('protected override void OnResize(EventArgs e)') && desktop.includes('SendWindowState();'));
check('C# 自绘关闭走 Close()（复用 OnFormClosing 清理服务）', desktop.includes('case "window-close":') && /case "window-close":\s*\n\s*Close\(\);/.test(desktop));
check('DWM tint 两处改为极简配色（浅色 0xE6EDF6FA / 深色 0xE6080707，主窗 + BP 窗）', desktop.includes('ApplyGlassBackdrop(this, 0xE6EDF6FA)') && desktop.includes('NativeMethods.ApplyGlassBackdrop(this, 0xE6EDF6FA)') && desktop.includes('0xE6080707') && !desktop.includes('0x662A180A') && !desktop.includes('0xE6F7F5F5'));
check('hextech.css 玻璃态用半透明深/浅底与纯黑顶栏', hexCss.includes('html.glass-window body') && hexCss.includes('var(--hx-glass)') && hexCss.includes('rgba(7, 7, 8, .90)') && hexCss.includes('rgba(250, 246, 237, .92)') && hexCss.includes('var(--hx-top-alpha, var(--hx-top))') && hexCss.includes('--hx-top: #000000;'));
const exe = path.join(ROOT, 'desktop', 'LoLCoach.exe');
const backup = path.join(ROOT, 'desktop', 'LoLCoach.exe.pre-window-chrome');
const exeSize = fs.existsSync(exe) ? fs.statSync(exe).size : 0;
const backupSize = fs.existsSync(backup) ? fs.statSync(backup).size : 0;
check('LoLCoach.exe 已重建且大小合理（新图标 ICO 约 17 KB，exe 约 75 KB；旧版备份仍保留）', exeSize > 0 && exeSize !== backupSize && exeSize >= 50000 && backupSize >= 50000);
let exeHasProto = false;
try {
  const buf = fs.readFileSync(exe);
  const s = buf.toString('utf16le') + '\n' + buf.toString('utf16le', 1) + '\n' + buf.toString('latin1');
  exeHasProto = s.includes('window-resize:') && s.includes('window-maximize-toggle') && s.includes('window-drag');
} catch { exeHasProto = false; }
check('新 exe 内含 window-chrome 协议字符串（window-drag / window-resize: / window-maximize-toggle）', exeHasProto);
check('server.mjs 无临时部署路由、desktop 目录无 staged 残留', !server.includes('/api/__win_shell') && !fs.existsSync(path.join(ROOT, 'desktop', 'LoLCoach.new.exe')));
check('四份文档同步无边框 + 自绘标题栏修订', liveReadme.includes('自绘标题栏') && liveReadme.includes('window-chrome.js') && rootReadme.includes('无边框') && rootReadme.includes('window-chrome.js') && desktopReadme.includes('FormBorderStyle.None') && desktopReadme.includes('window-maximize-toggle') && desktopReadme.includes('0xE6E2EDF2') && handoff.includes('window-chrome.js') && handoff.includes('无边框'));
check('四份文档保留 3.2 且无替换字符 U+FFFD', [liveReadme, rootReadme, desktopReadme, handoff].every((t) => t.includes('3.3.2') && !t.includes('\uFFFD')));
check('window-glass 回归断言同步更新为新 tint', read(path.join(here, 'window-glass-regression.mjs')).includes('ApplyGlassBackdrop(this, 0xE6EDF6FA)'));
check('版本号未升：server APP_VERSION = 3.1', server.includes("const APP_VERSION = '3.3.2'"));

if (fail) { console.log('FAIL WINDOW_CHROME_REGRESSION ' + pass + '/' + (pass + fail)); process.exit(1); }
console.log('WINDOW_CHROME_REGRESSION ' + pass + '/' + (pass + fail) + ' PASS');
