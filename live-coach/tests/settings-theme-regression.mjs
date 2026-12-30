// settings-theme-regression.mjs — 统一设置弹窗 / 明暗主题 / 关闭到托盘（3.1 修订，静态回归）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(here, '..', 'public');
const root = path.join(here, '..', '..');
const read = p => fs.readFileSync(p, 'utf8');
let pass = 0, fail = 0;
function check(name, cond) { if (cond) { pass++; console.log('ok - ' + name); } else { fail++; console.log('FAIL - ' + name); } }

const core = read(path.join(pub, 'settings-core.js'));
const ui = read(path.join(pub, 'settings-ui.js'));
const scss = read(path.join(pub, 'settings.css'));
const hcss = read(path.join(pub, 'hextech.css'));
const theme = read(path.join(pub, 'hextech-theme.js'));
const overlay = read(path.join(pub, 'overlay.js'));
const app = read(path.join(pub, 'app.mjs'));
const index = read(path.join(pub, 'index.html'));
const desktop = read(path.join(root, 'desktop', 'src', 'LoLCoachDesktop.cs'));
const server = read(path.join(here, '..', 'server.mjs'));

check('settings-core 单一设置源：主题/托盘/悬浮层/置顶摘要/语音/音量/浮窗逐块键', ['live-coach-theme-v1', 'live-coach-close-tray-v1', 'live-coach-overlay-v1', 'live-coach-hud-v1', 'live-coach-voice-v1', 'live-coach-voice-volume-v1', 'live-coach-ov-timers-v1', 'live-coach-ov-alerts-v1', 'live-coach-ov-shop-v1', 'live-coach-ov-econ-v1'].every(k => core.includes(k)));
check('settings-core 默认跟随系统主题且可持久切换', core.includes("matchMedia('(prefers-color-scheme: dark)')") && core.includes('setTheme') && core.includes("data-theme") && core.includes('resolvedTheme'));
check('settings-core 通过 WebView2 桥发送托盘/置顶摘要/主题 tint 消息', ['tray-preference:', 'hud-preference:', 'theme-tint:'].every(k => core.includes(k)));
check('settings-core 提供恢复默认与跨页 storage 同步', core.includes('resetDefaults') && core.includes("addEventListener('storage'") && core.includes('overlayPage'));
check('settings-ui 五页签：外观/常规/对局助手/语音/关于（浮窗设置已迁出设置弹窗）', ['appearance', 'general', 'assistant', 'voice', 'about'].every(k => ui.includes(`['${k}',`)) && ['外观设置', '常规设置', '对局助手设置', '语音设置', '关于我们'].every(t => ui.includes(t)) && !/\['floating',/.test(ui) && !ui.includes('floatingHtml') && ui.includes("location.replace('/clean/index.html#laFloatSettings')"));
check('04 局内浮窗设置页（/clean/index.html）含总开关、五个逐块开关、独立浮窗入口与脚本', read(path.join(pub, 'clean', 'index.html')).includes('id="laFloatSettings"') && ['setOverlayEnabled', 'setFxBrief', 'setFxTimers', 'setFxAlerts', 'setFxShop', 'setFxEconomy', 'fxOpenBp', 'setLolOverlay'].every(k => read(path.join(pub, 'clean', 'index.html')).includes(`id="${k}"`)) && read(path.join(pub, 'clean', 'index.html')).includes('src="/floating-settings.js"') && !read(path.join(pub, 'lol-assistant.html')).includes('id="laFloatSettings"'));
check('floating-settings.js 读写 LiveCoachSettings 浮窗键并桥接 BP 浮窗 / LOL 助手悬浮窗', (() => { const fjs = read(path.join(pub, 'floating-settings.js')); return ['getOverlayEnabled', 'setOverlayEnabled', 'getHudEnabled', 'setHudEnabled', 'getOvTimersEnabled', 'setOvTimersEnabled', 'getOvAlertsEnabled', 'getOvShopEnabled', 'getOvEconomyEnabled', 'onChange', "postMessage('bp-window-show')", "postMessage('toggle-lol-overlay')", "postMessage('lol-overlay-query')", 'lol-overlay:'].every(k => fjs.includes(k)); })());
check('settings-ui 首页复用 voiceLabBackdrop 并把语音库搬入语音页签', ui.includes("getElementById('voiceLabBackdrop')") && ui.includes("getElementById('voiceLabTemplate')") && ui.includes('settingsVoiceMount') && ui.includes('mountInlineVoiceLibrary'));
check('settings-ui 其余主页面注入 settingsOpenBtn 并支持 ?settings= 直达', ui.includes("id = 'settingsOpenBtn'") && ui.includes("params.get('settings')") && ui.includes('settingsClose'));
check('settings.css 使用真实结构类与 Hextech 风格开关', scss.includes('.settings-layout') && scss.includes('.settings-tabs') && scss.includes('.settings-body') && scss.includes('.settings-pane') && scss.includes('input[type="checkbox"].settings-switch') && scss.includes('.theme-option') && scss.includes('var(--hx-'));
check('hextech.css 同时提供玄夜深色与暖白亮色主题令牌', hcss.includes('html[data-theme="light"]') && hcss.includes('--hx-bg: #070708;') && hcss.includes('--hx-gold: #FF4D55;') && hcss.includes('--hx-ink: #F4F4F2;') && hcss.includes('--hx-bg: #FAF6ED;') && hcss.includes('--hx-gold: #1B4FD6;') && hcss.includes('--hx-ink: #111111;') && hcss.includes('--hx-teal: #1E7A4B;'));
check('hextech-theme.js 双模式 + 跳过 settings.css 且局内三页不做浅色映射', theme.includes('restoreAll()') && theme.includes("'settings.css'") && theme.includes('/\\/(overlay|hud|shop)\\.html$/i') && theme.includes("win.__hexThemeMode = initialMode") && theme.includes('mapGradientValue'));
check('三个主页面都加载 settings.css / settings-core.js / settings-ui.js / hextech-theme.js', ['index.html', 'lol-assistant.html', 'lol-vod.html'].every(f => { const h = read(path.join(pub, f)); return h.includes('settings.css') && h.includes('settings-core.js') && h.includes('settings-ui.js') && h.includes('hextech-theme.js'); }));
check('三个局内页面保持深色：不加载 settings.css / settings-ui.js', ['overlay.html', 'hud.html', 'shop.html'].every(f => { const h = read(path.join(pub, f)); return !h.includes('settings.css') && !h.includes('settings-ui.js'); }));
check('overlay 加载 settings-core 读取浮窗设置，hud/shop 不加载', read(path.join(pub, 'overlay.html')).includes('src="/settings-core.js"') && !read(path.join(pub, 'hud.html')).includes('settings-core.js') && !read(path.join(pub, 'shop.html')).includes('settings-core.js'));
check('settings-core 提供浮窗总开关与逐块开关读写接口', ['getOverlayEnabled', 'setOverlayEnabled', 'getHudEnabled', 'setHudEnabled', 'getOvTimersEnabled', 'getOvAlertsEnabled', 'getOvShopEnabled', 'getOvEconomyEnabled'].every(fn => core.includes(fn)));
check('overlay 按浮窗设置总开关与逐块开关渲染并响应设置变化', ['S.getOverlayEnabled()', 'S.getHudEnabled()', 'S.getOvTimersEnabled()', 'S.getOvAlertsEnabled()', 'S.getOvShopEnabled()', 'S.getOvEconomyEnabled()', 'S.onChange'].every(k => overlay.includes(k)));
check('首页顶栏设置按钮只保留图标与无障碍标签，且与 app.mjs 绑定', index.includes('id="voiceLabBtn"') && index.includes('class="voice-btn settings-icon-btn"') && index.includes('data-ui-icon="settings"') && index.includes('aria-label="设置"') && app.includes("$('voiceLabBtn')?.addEventListener('click', openVoiceLab)"));
check('app.mjs 接入 LiveSettings：悬浮/语音/音量同步（常驻简报开关已移除）', app.includes('LiveSettings.getVolume()') && app.includes('LiveSettings.getOverlayEnabled()') && app.includes('LiveSettings.getVoiceEnabled()') && !app.includes('LiveSettings.getHudEnabled()') && !app.includes('hudPopoutBtn') && app.includes('LiveSettings.setOverlayEnabled') && app.includes('LiveSettings.setVoiceEnabled') && app.includes('audio.volume'));
check('首页精简为等待对局板块（内联应用图标 SVG 后仍 < 15500 字符）', index.includes('正在等待你的对局') && index.includes('进入召唤师峡谷后自动开始读取') && !index.includes('how-grid') && index.length < 15500);
check('桌面壳增加系统托盘与关闭到托盘（NotifyIcon / HideToTray / ExitApplication）', desktop.includes('NotifyIcon') && desktop.includes('HideToTray') && desktop.includes('ExitApplication') && desktop.includes('EnsureTray') && desktop.includes('_closeToTray') && desktop.includes('_exiting') && desktop.includes('e.Cancel = true'));
check('桌面壳新增 tray-preference / hud-preference / theme-tint 分支', desktop.includes('"tray-preference:"') && desktop.includes('"hud-preference:"') && desktop.includes('"theme-tint:"') && desktop.includes('ApplyThemeTint') && desktop.includes('ApplyHudPreference'));
check('桌面壳两套 tint：浅色暖白 0xE6EDF6FA / 深色玄黑 0xE6080707', desktop.includes('ApplyGlassBackdrop(this, 0xE6EDF6FA)') && desktop.includes('0xE6080707') && desktop.includes('ApplyThemeTint'));
check('版本号保持 3.1 不升版', server.includes("const APP_VERSION = '3.3.1';") && index.includes('v3.3.1'));
check('settings.css 兜底 [hidden] 隐藏（02/03/04 页不加载 styles.css，避免更新按钮/新版胶囊被 .btn/.new-pill 的 display 覆盖而全部露出）', /(^|\n)\[hidden\]\s*\{[^}]*display:\s*none\s*!important/.test(scss) && ui.includes('id="settingsUpdateInstallBtn"') && ui.includes('id="settingsUpdateRestartBtn"') && ui.includes('id="settingsUpdateCancelBtn"') && ui.includes('id="settingsUpdateLaterBtn"') && ui.includes('id="settingsIgnoreBtn"') && ui.includes('id="settingsNewPill" hidden'));
check('文档同步设置/主题/托盘修订', read(path.join(root, 'README-使用说明.md')).includes('统一设置弹窗') && read(path.join(here, '..', 'README.md')).includes('统一设置弹窗') && read(path.join(root, 'desktop', 'README.md')).includes('0xE6130A01') && read(path.join(root, '交接提示词-新对话.md')).includes('settings-ui.js'));

console.log('\nSETTINGS_THEME_REGRESSION ' + (fail === 0 ? 'PASS' : 'FAIL') + ' ' + pass + '/' + (pass + fail));
process.exitCode = fail === 0 ? 0 : 1;
