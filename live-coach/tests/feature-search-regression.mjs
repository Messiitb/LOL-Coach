// feature-search-regression.mjs — 顶栏全局功能搜索（设置按钮旁，3.1 修订，静态回归）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(here, '..', 'public');
const root = path.join(here, '..', '..');
const read = p => fs.readFileSync(p, 'utf8');
let pass = 0, fail = 0;
function check(name, cond) { if (cond) { pass++; console.log('ok - ' + name); } else { fail++; console.log('FAIL - ' + name); } }

const js = read(path.join(pub, 'feature-search.js'));
const css = read(path.join(pub, 'feature-search.css'));
const index = read(path.join(pub, 'index.html'));
const assistant = read(path.join(pub, 'lol-assistant.html'));
const vod = read(path.join(pub, 'lol-vod.html'));
const overlay = read(path.join(pub, 'overlay.html'));
const hud = read(path.join(pub, 'hud.html'));
const shop = read(path.join(pub, 'shop.html'));
const app = read(path.join(pub, 'app.mjs'));
const settingsUi = read(path.join(pub, 'settings-ui.js'));
const settingsCore = read(path.join(pub, 'settings-core.js'));
const vodJs = read(path.join(pub, 'lol-vod.js'));
const assistantJs = read(path.join(pub, 'lol-assistant.js'));
const siteShellCss = read(path.join(pub, 'site-shell.css'));
const server = read(path.join(here, '..', 'server.mjs'));

/* ---------- 文件与接入 ---------- */
check('feature-search 资源存在且无外部依赖（无 import/require/fetch/storage）', js.length > 12000 && css.length > 6000 && !/(^|\n)\s*import\s/.test(js) && !/\brequire\s*\(/.test(js) && !/\bfetch\s*\(/.test(js) && !/localStorage|sessionStorage/.test(js));
check('主页加载搜索样式与脚本，且脚本延迟到页面解析后执行', index.includes('<link rel="stylesheet" href="/feature-search.css">') && index.includes('<script src="/feature-search.js" defer></script>') && (index.match(/feature-search\.css/g) || []).length === 1 && (index.match(/feature-search\.js/g) || []).length === 1);
check('LOL 助手页加载搜索样式与脚本（各一次）', assistant.includes('<link rel="stylesheet" href="/feature-search.css">') && assistant.includes('<script src="/feature-search.js" defer></script>') && (assistant.match(/feature-search\.(css|js)/g) || []).length === 2);
check('VOD 复盘台加载搜索样式与脚本（各一次）', vod.includes('<link rel="stylesheet" href="/feature-search.css">') && vod.includes('<script src="/feature-search.js" defer></script>') && (vod.match(/feature-search\.(css|js)/g) || []).length === 2);
check('搜索样式在 site-shell.css 之后、脚本在 site-shell.js 与 ui-icons/settings-ui 之后', [index, assistant, vod].every(html => html.indexOf('/feature-search.css') > html.indexOf('/site-shell.css') && html.indexOf('/feature-search.js') > html.indexOf('/site-shell.js') && html.indexOf('/feature-search.js') > html.indexOf('/assets/ui-icons.js')));
check('局内隔层 overlay / hud / shop 不加载功能搜索', [overlay, hud, shop].every(html => !html.includes('feature-search')));
check('BP / 对位分路独立浮窗（?bpwin=1 / ?laneswin=1）不注入搜索框', js.includes("params.get('bpwin') === '1'") && js.includes("params.get('laneswin') === '1'") && /if \(params\.get\('bpwin'\) === '1' \|\| params\.get\('laneswin'\) === '1'\) return;/.test(js));

/* ---------- 顶栏挂载（设置按钮旁） ---------- */
check('搜索框注入到顶栏动作区并插在设置按钮之前', js.includes("header.site-topbar .site-top-actions") && js.includes('actions.insertBefore(root, settingsBtn)') && js.includes('#voiceLabBtn, #appSettingsBtn, #settingsOpenBtn, .settings-icon-btn'));
check('搜索框结构：角色 search / combobox / listbox 与无障碍属性', js.includes('id = \'featureSearch\'') && js.includes("root.setAttribute('role', 'search')") && js.includes('data-no-drag') && js.includes('role="combobox"') && js.includes('aria-autocomplete="list"') && js.includes('aria-controls="fsPanel"') && js.includes('role="listbox"') && js.includes('aria-activedescendant'));
check('搜索框含放大镜图标、Ctrl K 提示与清空按钮', js.includes("iconSvg('search')") && js.includes('Ctrl K') && js.includes('id="fsClearBtn"') && js.includes('清空搜索'));
check('复用公开图标接口 window.LOLIcons.svg 并带降级', js.includes('window.LOLIcons') && js.includes('window.LOLIcons.svg') && js.includes('return \'\';'));

/* ---------- 键盘与交互 ---------- */
check('支持 Ctrl/⌘+K 与 / 聚焦搜索框', js.includes("(e.ctrlKey || e.metaKey)") && js.includes("e.key === 'k' || e.key === 'K'") && js.includes("e.key === '/'") && js.includes('focusSearch()'));
check('面板支持上下方向键、回车执行、Esc 关闭', js.includes("'ArrowDown'") && js.includes("'ArrowUp'") && js.includes("'Enter'") && js.includes("'Escape'") && js.includes('is-active') && js.includes('fs-empty'));
check('搜索支持标题/描述/拼音关键词与关键词高亮 <mark>', js.includes('kw') && js.includes('<mark>') && js.includes('fs-item-title') && js.includes('fs-item-desc'));
check('定位高亮在 2.8s / 2s 后自动淡出并尊重减少动效', js.includes('fs-hit') && js.includes('2800') && js.includes('2000') && js.includes('setTimeout') && css.includes('prefers-reduced-motion'));
check('轻提示 fsToast 自动隐藏且为只读展示', js.includes('fsToast') && js.includes('is-show') && js.includes("role', 'status'") && css.includes('.fs-toast.is-show'));

/* ---------- 功能目录 ---------- */
const addIds = [...js.matchAll(/^\s*add\('([\w-]+)'/gm)].map(m => m[1]);
check('功能目录 ≥ 40 个可搜索功能（当前 45 个）', addIds.length >= 40 && new Set(addIds).size === addIds.length);
check('六大分组：页面导航 / 设置 / 浮窗与悬浮层 / 语音 / LOL 助手 / VOD 复盘台', ['页面导航', '设置', '浮窗与悬浮层', '语音', 'LOL 助手', 'VOD 复盘台'].every(g => js.includes(`'${g}'`)) && js.includes("GROUP_ORDER = ['页面导航', '设置', '浮窗与悬浮层', '语音', 'LOL 助手', 'VOD 复盘台']"));
check('页面导航三项：主页 / LOL 助手 / VOD 复盘台', ['page-home', 'page-assistant', 'page-vod'].every(id => addIds.includes(id)));
check('设置项涵盖各设置页与迁到 LOL 助手页的浮窗设置入口', ['settings-appearance', 'settings-theme-light', 'settings-theme-dark', 'settings-general', 'settings-tray', 'settings-reset', 'settings-assistant', 'settings-voice-alert', 'settings-floating', 'settings-overlay', 'settings-fx-brief', 'settings-fx-timers', 'settings-fx-alerts', 'settings-fx-shop', 'settings-fx-economy', 'settings-bp', 'settings-voice', 'settings-volume', 'settings-about'].every(id => addIds.includes(id)));
check('浮窗设置搜索项改为定位 LOL 助手页的 #laFloatSettings（不再打开设置弹窗 floating 页签）', js.includes('function assistantFloat(selector)') && js.includes("document.getElementById('laFloatSettings')") && js.includes("assistantFloat('#setOverlayEnabled')") && js.includes("assistantFloat('#setFxBrief')") && js.includes("assistantFloat('#fxBpRow')") && !js.includes("settingsOpen('floating'"));
check('浮窗与语音入口：BP 浮窗 / 导入语音包 / 试听 / 语音库', ['float-bp', 'voice-import', 'voice-audition', 'voice-library'].every(id => addIds.includes(id)));
check('LOL 助手仅保留现有能力（悬浮窗 / 只最小化游戏窗口），已删除旧子项不再出现', ['la-overlay', 'la-min-game'].every(id => addIds.includes(id)) && ['la-scout', 'la-live', 'la-teamfight', 'la-build', 'la-enemy', 'la-adapters', 'la-refresh'].every(id => !js.includes(`'${id}'`)));
check('VOD 功能覆盖四个页签与关键按钮', ['vod-frames', 'vod-records', 'vod-stats', 'vod-method', 'vod-new-record', 'vod-save', 'vod-delete', 'vod-schema', 'vod-recompute', 'vod-chart'].every(id => addIds.includes(id)));
check('中文 + 拼音关键词可直接搜索（浮窗/语音/托盘/主页）', js.includes('fuchuang') && js.includes('yuyin') && js.includes('tuopan') && js.includes('zhuye') && js.includes('shezhi'));

/* ---------- 跨页深链 ---------- */
check('跨页跳转使用 ?fs=<功能id> 并在加载后清理参数', js.includes("location.href = '/?fs='") && js.includes("'/lol-assistant.html?fs='") && js.includes("'/lol-vod.html?fs='") && js.includes("params.get('fs')") && js.includes("searchParams.delete('fs')") && js.includes('history.replaceState'));
check('设置项直达复用 window.LiveCoachSettingsUI.open(tab)', js.includes('LiveCoachSettingsUI') && js.includes('.open(') && settingsUi.includes('window.LiveCoachSettingsUI'));
check('设置直达把 search 参数交给设置弹窗（?settings=）', js.includes("location.href = '/?settings='"));
check('VOD 页签切换使用 data-lovod-tab、助手页使用 data-lola-tab', js.includes("'data-lovod-tab'") && js.includes("'data-lola-tab'") && vod.includes('data-lovod-tab="frames"') && vod.includes('data-lovod-tab="stats"'));

/* ---------- 引用的 DOM id 必须真实存在（防止入口指向已删除/拼错的功能） ---------- */
const sources = [index, assistant, vod, app, settingsUi, settingsCore, vodJs, assistantJs, js].join('\n');
const referenced = new Set();
for (const re of [/document\.getElementById\('([\w-]+)'\)/g, /spotlight\('#([\w-]+)'/g, /click:\s*'#([\w-]+)'/g, /querySelector\('#([\w-]+)'/g]) {
  for (const m of js.matchAll(re)) referenced.add(m[1]);
}
for (const m of js.matchAll(/targets:\s*\[([^\]]*)\]/g)) {
  for (const idm of m[1].matchAll(/#([\w-]+)/g)) referenced.add(idm[1]);
}
const missing = [...referenced].filter(id => {
  if (id.startsWith('settingsPane-') && settingsUi.includes("'settingsPane-'")) return false;
  return !(sources.includes(`id="${id}"`) || sources.includes(`id='${id}'`) || sources.includes(`#${id}`) || sources.includes(`getElementById('${id}')`) || sources.includes(`getElementById("${id}")`));
});
check(`功能搜索引用的 ${referenced.size} 个 DOM id 均存在（缺失：${missing.length ? missing.join(',') : '无'}）`, referenced.size >= 20 && missing.length === 0);

/* ---------- 视觉样式 ---------- */
check('样式使用 Hextech 主题变量并定义搜索框/面板/结果项/高亮/轻提示', ['var(--hx-', '.fs-search', '.fs-search-input', '.fs-panel', '.fs-group-title', '.fs-item', '.fs-item.is-active', '.fs-empty', '.fs-hit', '@keyframes fs-pulse', '.fs-toast'].every(k => css.includes(k)));
check('桌面版窗口控制条下为右上角齿轮预留空间（padding-right 52px）', css.includes('body.win-chrome-on header.site-topbar .site-top-actions') && css.includes('padding-right: 52px !important'));
check('窄屏（≤640px）隐藏搜索框避免挤压顶栏', css.includes('@media (max-width: 640px)') && /\.fs-search\s*\{\s*display:\s*none\s*!important;\s*\}/.test(css));
check('输入框聚焦态使用主题强调色与柔和光环', css.includes('--hx-gold-line') && css.includes('--hx-gold-soft') && css.includes(':focus'));

/* ---------- 既有约束保持不变 ---------- */
check('首页仍保持精简（< 15500 字符）', index.length < 15500);
check('版本号保持 3.1 不升版', server.includes("APP_VERSION = '3.1'") && index.includes('v3.1') && assistant.includes('v3.1') && vod.includes('v3.1'));
check('不改动原有页面逻辑（app.mjs 仍以 voiceLabBtn 打开设置、设置页仍复用 voiceLabBackdrop）', app.includes("$('voiceLabBtn')") && app.includes('openVoiceLab') && settingsUi.includes("getElementById('voiceLabBackdrop')"));
check('site-shell.css 仍保留顶栏三栏栅格与页面切换过渡', siteShellCss.includes('grid-template-columns') && siteShellCss.includes('.site-top-actions'));

console.log(`\nFEATURE_SEARCH_REGRESSION ${fail === 0 ? 'PASS' : 'FAIL'} ${pass}/${pass + fail}`);
process.exitCode = fail === 0 ? 0 : 1;
