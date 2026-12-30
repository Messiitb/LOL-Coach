// v3.1 修订（Hextech 极简视觉系统重设计 · 英雄联盟主题）回归：
// hextech.css 组件层 + hextech-theme.js 运行时调色层 + 页面挂载 + 局内深色隔离 + 桌面 tint + 文档同步。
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

const pub = path.join(LC, 'public');
const hexCss = read(path.join(pub, 'hextech.css'));
const themeJs = read(path.join(pub, 'hextech-theme.js'));
const settingsCss = read(path.join(pub, 'settings.css'));
const settingsCore = read(path.join(pub, 'settings-core.js'));
const glassCss = read(path.join(pub, 'window-glass.css'));
const server = read(path.join(LC, 'server.mjs'));
const readme = read(path.join(LC, 'README.md'));
const rootReadme = read(path.join(ROOT, 'README-使用说明.md'));
const handoff = read(path.join(ROOT, '交接提示词-新对话.md'));
const desktopReadme = read(path.join(ROOT, 'desktop', 'README.md'));
const desktop = read(path.join(ROOT, 'desktop', 'src', 'LoLCoachDesktop.cs'));
const pages = {};
for (const name of ['index.html', 'lol-assistant.html', 'lol-vod.html', 'overlay.html', 'hud.html', 'shop.html']) {
  pages[name] = read(path.join(pub, name));
}
const lightPages = ['index.html', 'lol-assistant.html', 'lol-vod.html'];
const darkPages = ['overlay.html', 'hud.html', 'shop.html'];

check('hextech.css 存在且是完整的分区覆盖层', hexCss.length > 50000 && hexCss.includes('HEXTECH') && ['A 设计令牌 / 基础', 'B 顶栏 / 标签导航', 'C 通用控件', 'D 首页 Hero / 引导', 'E 赛前预案 / 本局复盘 / 屏幕识读', 'F 选择器 / 语音 / 提示', 'G 教练中心系统', 'H LOL 助手', 'I BP 独立窗口', 'J 局内悬浮层 / 记分板 / 装备推荐', 'K 实战页装备卡 / 可读性微调', 'L 亮色 · 暖白', 'M 窗口玻璃 / 响应式'].every((s) => hexCss.includes(s)));
check('hextech-theme.js 存在且是运行时 CSSOM 调色层', themeJs.length > 8000 && themeJs.includes('运行时调色层（暗 / 亮双主题）') && themeJs.includes('function mapFg') && themeJs.includes('function mapBg') && themeJs.includes('function mapBorder') && themeJs.includes('function transformStyle'));
check('hextech.css 花括号成对平衡', (hexCss.match(/\{/g) || []).length === (hexCss.match(/\}/g) || []).length && (hexCss.match(/\{/g) || []).length > 700);
check('设计 token：玄夜深色（黑底 / 透白辅色 / 正红强调 / 2px 圆角）', ['--hx-bg: #070708;', '--hx-panel: #0E0E10;', '--hx-line: rgba(255, 255, 255, .10);', '--hx-gold: #FF4D55;', '--hx-gold-bright: #FF7A80;', '--hx-gold-fill: #E60012;', '--hx-ink: #F4F4F2;', '--hx-teal: #6FD69C;', '--hx-on-gold: #FFFFFF;', '--hx-radius: 2px;'].every((s) => hexCss.includes(s)));
check('旧深色变量统一映射为海克斯语义令牌', ['--bg: var(--hx-bg);', '--panel: var(--hx-panel);', '--ink: var(--hx-ink);', '--gold: var(--hx-gold);', '--teal: var(--hx-teal);', '--red: var(--hx-red);', '--cc-bg: var(--hx-bg);', '--lola-panel: var(--hx-panel);'].every((s) => hexCss.includes(s)));
check('设计 token：暖白亮色（暖白底 / 黑色辅色 / 蓝色强调）', ['html[data-theme="light"]', '--hx-bg: #FAF6ED;', '--hx-panel: #FFFDF8;', '--hx-gold: #1B4FD6;', '--hx-gold-fill: #1B4FD6;', '--hx-ink: #111111;', '--hx-teal: #1E7A4B;', '--hx-top: #0B0B0C;', '--hx-glass: rgba(250, 246, 237, .92);'].every((s) => hexCss.includes(s)));
check('字体使用本地衬线 + 系统中文，不加载外链字体', hexCss.includes('--hx-font-display: "Palatino Linotype"') && hexCss.includes('"Microsoft YaHei UI"') && !/@import/.test(hexCss) && !hexCss.includes('fonts.googleapis'));
check('首页极简：纹章水印改到 hero::after，移除功能卡图标与页签预览圆点', hexCss.includes('.hero::after {') && hexCss.includes('data:image/svg+xml') && hexCss.includes('%23FF4D55') && /\.how-icon\s*\{[^}]*display:\s*none/.test(hexCss) && /\.tab-preview::before\s*\{[^}]*display:\s*none/.test(hexCss) && !pages['index.html'].includes('hero-visual') && !pages['index.html'].includes('how-icon'));
check('主按钮使用金色斜切角，去掉装饰性大圆角与光晕', /clip-path:\s*polygon\(/.test(hexCss) && hexCss.includes('--hx-gold-fill') && hexCss.includes('box-shadow: none'));
check('hextech-theme.js 跳过 hextech.css / window-glass.css / window-chrome.css / settings.css / 自身', themeJs.includes("var SKIP_SHEETS = ['hextech.css', 'window-glass.css', 'window-chrome.css', 'settings.css', 'hextech-theme'];") && themeJs.includes('if (href.indexOf(SKIP_SHEETS[i]) !== -1) return false;'));
check('hextech-theme.js 只处理可读颜色，跳过变量/渐变并抹掉旧 text-shadow/box-shadow', themeJs.includes('var SKIP_RE = /^(--|content|animation|transition|font|grid|') && themeJs.includes("if (prop === 'background-image')") && themeJs.includes("if (prop === 'box-shadow' || prop === 'text-shadow' || prop === '-webkit-box-shadow')") && themeJs.includes("style.setProperty(prop, 'none', prio);"));
check('hextech-theme.js 对 overlay / hud / shop 三个深色页不做浅色映射并标记 data-hextech-theme=off', /if \(\/\\\/\(overlay\|hud\|shop\)\\\.html\$\/i\.test\(location\.pathname \|\| ''\)\)/.test(themeJs) && themeJs.includes("doc.documentElement.setAttribute('data-hextech-theme', 'off');") && themeJs.includes('win.__hexThemeSheets = 0;') && themeJs.includes("win.__hexThemeMode = 'dark';"));
check('hextech-theme.js 正常页面完成后标记 data-hextech-theme=on 并记录处理表数量', themeJs.includes("doc.documentElement.setAttribute('data-hextech-theme', 'on');") && themeJs.includes('win.__hexThemeSheets = count;') && themeJs.includes('win.__hexTheme = {'));
check('6 个页面都引用了 hextech.css 与 hextech-theme.js，且不再引用 Apple 文件', Object.entries(pages).every(([, html]) => html.includes('href="/hextech.css"') && html.includes('src="/hextech-theme.js"') && !html.includes('apple.css') && !html.includes('apple-theme.js')));
check('3 个主页面 window-glass.css → hextech.css → hextech-theme.js 顺序正确', lightPages.every((name) => { const h = pages[name]; const g = h.indexOf('window-glass.css'); const a = h.indexOf('href="/hextech.css"'); const j = h.indexOf('src="/hextech-theme.js"'); return g > 0 && a > g && j > a; }));
check('3 个局内深色页面不引用 window-glass.css、只追加 hextech.css + hextech-theme.js', darkPages.every((name) => { const h = pages[name]; return !h.includes('window-glass.css') && !h.includes('settings.css') && !h.includes('window-chrome.js') && h.includes('href="/hextech.css"') && h.indexOf('src="/hextech-theme.js"') > h.indexOf('href="/hextech.css"'); }));
check('settings.css 重写为统一设置弹窗（保留五页签结构与自绘开关）', settingsCss.includes('极简配色统一设置弹窗') && settingsCss.length > 15000 && ['.settings-layout', '.settings-tabs', '.settings-body', '.settings-pane', 'input[type="checkbox"].settings-switch', '.theme-option', 'var(--hx-panel', 'var(--hx-gold'].every((s) => settingsCss.includes(s)) && !settingsCss.includes('--a-blue') && !settingsCss.includes('#0066cc'));
check('settings-core 只对接 __hexTheme，仍默认跟随系统主题且可恢复默认', settingsCore.includes('window.__hexTheme') && settingsCore.includes("matchMedia('(prefers-color-scheme: dark)')") && settingsCore.includes('resetDefaults') && settingsCore.includes('theme-tint:') && !settingsCore.includes('__appleTheme'));
check('window-glass.css 简化为透明层（让出 DWM 底层并隐藏旧装饰背景）', glassCss.length > 400 && glassCss.length < 3000 && glassCss.includes('html.glass-window { background: transparent !important; }') && glassCss.includes('html.glass-window body,') && glassCss.includes('display: none !important;') && glassCss.includes('.bg-aurora') && !glassCss.includes('bpv'));
check('hextech.css M 段统一玻璃态：半透明深/浅底与顶栏/侧栏/弹窗面板', hexCss.includes('--hx-glass: rgba(7, 7, 8, .90);') && hexCss.includes('--hx-glass: rgba(250, 246, 237, .92);') && hexCss.includes('background: var(--hx-glass) !important;') && hexCss.includes('var(--hx-top-alpha, var(--hx-top)) !important') && hexCss.includes('html.glass-window .settings-modal') && hexCss.includes('html.glass-window .cc-side'));
check('桌面壳 DWM tint 改为极简配色：浅色暖白 0xE6EDF6FA / 深色玄黑 0xE6080707', desktop.includes('ApplyGlassBackdrop(this, 0xE6EDF6FA)') && desktop.includes('NativeMethods.ApplyGlassBackdrop(this, 0xE6EDF6FA)') && desktop.includes('uint tint = _themeMode == "dark" ? 0xE6080707 : 0xE6EDF6FA;') && desktop.includes('ApplyThemeTint') && !desktop.includes('0xE6F7F5F5') && !desktop.includes('0xE61E1C1C'));
check('Apple 视觉层已删除（apple.css / apple-theme.js / apple-theme-regression.mjs）', !fs.existsSync(path.join(pub, 'apple.css')) && !fs.existsSync(path.join(pub, 'apple-theme.js')) && !fs.existsSync(path.join(LC, 'tests', 'apple-theme-regression.mjs')));
check('版本号保持 3.1（server.mjs 与页面均未升版）', server.includes("const APP_VERSION = '3.3.1'") && pages['index.html'].includes('v3.3.1'));
check('后端模块没有因视觉改版而改动（coach-core 仍保留回线口径与回线秒数）', fs.existsSync(path.join(LC, 'src', 'coach-core.mjs')) && read(path.join(LC, 'src', 'coach-core.mjs')).includes('_trackLaneRespawns') && read(path.join(LC, 'src', 'live-assistant.mjs')).includes('LANE_RETURN_SECONDS'));
check('live-coach/README.md 记录了极简配色视觉系统重设计（2026-12-29 2.18.0 修订）', readme.includes('极简配色视觉系统重设计') && readme.includes('hextech.css') && readme.includes('hextech-theme.js') && readme.includes('hextech-theme-regression.mjs') && readme.includes('hero::after'));
check('README-使用说明.md 同步了极简配色重设计说明', rootReadme.includes('极简配色视觉系统重设计') && rootReadme.includes('hextech.css') && rootReadme.includes('hextech-theme.js'));
check('交接提示词-新对话.md 同步了极简配色重设计状态', handoff.includes('极简配色视觉系统') && handoff.includes('hextech.css') && handoff.includes('hextech-theme-regression.mjs'));
check('desktop/README.md 同步了极简配色 DWM tint 与玻璃层说明', desktopReadme.includes('极简配色 DWM tint') && desktopReadme.includes('0xE6EDF6FA') && desktopReadme.includes('0xE6080707'));
check('四份文档无替换字符 U+FFFD', [readme, rootReadme, handoff, desktopReadme].every((t) => !t.includes('\uFFFD')));
check('设置入口保留，实战指挥页仅剩等待对局板块', pages['index.html'].includes('id="voiceLabBtn"') && pages['index.html'].includes('data-ui-icon="settings"') && pages['index.html'].includes('id="realStatus"') && pages['index.html'].includes('正在等待你的对局') && !pages['index.html'].includes('how-grid') && !pages['index.html'].includes('safety-strip') && pages['index.html'].includes('settings-ui.js'));
check('BP 模板预览与教练中心已删除：页面 / 脚本 / 测试不存在，导航仅剩 3 项', !fs.existsSync(path.join(pub, 'bp-templates.html')) && !fs.existsSync(path.join(pub, 'bp-templates.css')) && !fs.existsSync(path.join(pub, 'bp-templates.js')) && !fs.existsSync(path.join(LC, 'tests', 'bp-templates-regression.mjs')) && !fs.existsSync(path.join(pub, 'coach-center.html')) && !fs.existsSync(path.join(pub, 'coach-center.js')) && !fs.existsSync(path.join(LC, 'tests', 'coach-center-regression.mjs')) && !/bpv-|\.hc-|bpvMount/.test(hexCss) && !themeJs.includes('.bpv-mount') && Object.values(pages).every((html) => !html.includes('bp-templates.html') && !html.includes('tabBpPreview') && !html.includes('BP 模板预览') && !html.includes('coach-center.html') && !html.includes('tabCoachCenter') && !html.includes('教练中心')) && ['index.html', 'lol-assistant.html', 'lol-vod.html'].every((name) => pages[name].includes('id="tabLolAssistant"') && pages[name].includes('<span class="tab-num">02</span>LOL 助手') && pages[name].includes('id="tabLolVod"') && pages[name].includes('<span class="tab-num">03</span>VOD 复盘台')));

if (fail) { console.log(`FAIL HEXTECH_THEME_REGRESSION ${pass}/${pass + fail}`); process.exit(1); }
console.log(`HEXTECH_THEME_REGRESSION ${pass}/${pass + fail} PASS`);
