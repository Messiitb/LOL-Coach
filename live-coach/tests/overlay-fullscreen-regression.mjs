// 运行：D:\LoL-ADC-Training\runtime\node.exe D:\LoL-ADC-Training\live-coach\tests\overlay-fullscreen-regression.mjs
// v3.2：局内 HUD 全部进入一张游戏画面大小的透明点击穿透浮层（不是多个窗口）。
import fs from 'node:fs';

const read = rel => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const overlayJs = read('../public/overlay.js');
const overlayHtml = read('../public/overlay.html');
const app = read('../public/app.mjs');
const indexHtml = read('../public/index.html');
const styles = read('../public/styles.css');
const desktop = read('../../desktop/src/LoLCoachDesktop.cs');
const server = read('../server.mjs');
const liveReadme = read('../README.md');
const rootReadme = read('../../README-使用说明.md');
const desktopReadme = read('../../desktop/README.md');

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error('FAIL ' + name + (detail ? '：' + detail : ''));
  passed += 1;
  console.log('PASS ' + name);
}

check('overlay 只有一张 gameOverlayRoot 作为全部 HUD 容器', overlayHtml.includes('id="gameOverlayRoot"') && overlayHtml.split('gameOverlayRoot').length === 2 && overlayJs.includes("getElementById('gameOverlayRoot')"));
check('同一张浮层里包含五块 HUD：对局计时/装备与真眼/商店/经济对比徽章/单行重点（左上 LOL Coach 常驻简报已移除）', ['ov-timers', 'ov-alert', 'ov-shop', 'ov-econ-badge', 'go-brief'].every(k => overlayJs.includes(k)) && !overlayJs.includes('ov-hud') && !overlayJs.includes('hudHtml'));
check('overlay 不再使用浏览器画中画、独立窗口或旧的尺寸回报协议', !/documentPictureInPicture|window\.open\s*\(|overlay-size|shop-size/.test(overlayJs));
check('overlay 处理 shop/economy 与 overlay-hud 消息（浮窗设置控制各块显示）', ['overlay-shop:1', 'overlay-shop:0', 'overlay-economy:1', 'overlay-economy:0', 'overlay-hud:1', 'overlay-hud:0'].every(k => overlayJs.includes(k)) && overlayJs.includes('briefVisible') && overlayJs.includes('S.getOverlayEnabled()'));
check('overlay 就绪后向桌面壳回报 overlay-ready', overlayJs.includes("bridge.postMessage('overlay-ready')"));
check('浮层模块用绝对定位摆放，不随内容缩放整体窗口', styles.includes('.ov-timers, .ov-shop {') && styles.includes('.ov-alert { position: absolute;') && styles.includes('.ov-econ-layer { position: absolute; inset: 0;'));
check('C# 把 GameOverlayForm 铺满游戏客户区', desktop.includes('Bounds = new Rectangle(game.Left, game.Top, game.Width, game.Height)'));
check('C# 不再新建 MiniHudForm/ShopOverlayForm（旧类保留作回滚/历史）', !/new\s+MiniHudForm\s*\(/.test(desktop) && !/new\s+ShopOverlayForm\s*\(/.test(desktop));
check('C# 接收 overlay-ready 并重推三块状态', desktop.includes('internal event Action Ready') && desktop.includes('overlay-ready') && desktop.includes('overlay-hud:') && desktop.includes('overlay-shop:') && desktop.includes('overlay-economy:'));
check('C# 用用户游戏商店键的按下沿开商店、Esc 关闭、按住 Tab 显示经济对比（不再硬编码 P）', !desktop.includes('_pWasDown') && desktop.includes('IsShopHotkeyDown()') && desktop.includes('_shopHotkeyWasDown') && desktop.includes('0x1B') && desktop.includes('0x09') && desktop.includes('bool wantEconomy'));
check('C# 保留原有点击穿透样式且浮层不需要激活', desktop.includes('0x00000020 | 0x00000080 | 0x08000000 | 0x00080000') && desktop.includes('ShowWithoutActivation'));
check('app 已移除常驻简报按钮与 toggle-hud 协议，且不再走画中画', !app.includes('hudPopoutBtn') && !app.includes("postMessage('toggle-hud')") && !app.includes('documentPictureInPicture'));
check('主页面 HUD 开关说明所有局内 HUD 一张透明浮层', app.includes('所有局内 HUD 都在游戏画面上的一张透明浮层里'));
check('版本号统一为 3.1', server.includes("const APP_VERSION = '3.3.1';") && indexHtml.includes('<b>v3.3.1</b>') && desktop.includes('ExpectedVersion = "3.3.1"'));
check('三份 README 与代码版本同步到 3.1', liveReadme.includes('版本：3.3.1') && liveReadme.includes('同一张透明浮层') && rootReadme.includes('v3.3.1') && rootReadme.includes('同一张透明浮层') && desktopReadme.includes('（v3.3.1）') && desktopReadme.includes('一张透明浮层'));
check('v2.1 截图在 docs 中', ['preview-v2.1-overlay-hud.png', 'preview-v2.1-overlay-shop.png', 'preview-v2.1-overlay-economy.png', 'preview-v2.1-overlay-brief.png'].every(f => fs.existsSync(new URL('../docs/' + f, import.meta.url))));


check('Tab 经济对比没有全屏暗幕（不压暗屏幕）', !overlayJs.includes('ov-econ-scrim') && !styles.includes('.ov-econ-scrim'));
check('Tab 经济对比改为计分板中轴徽章：旧左侧小窗已移除，行位复用原生计分板几何，HUD 设置由桌面壳推送', styles.includes('.ov-econ-layer { position: absolute; inset: 0; z-index: 8; pointer-events: none; background: transparent; }') && styles.includes('.ov-econ-badge {') && !styles.includes('--ov-econ-w') && !overlayJs.includes('ov-econ-panel') && overlayJs.includes("from './economy-badges.mjs'") && overlayJs.includes('buildEconomyBadges(e, {') && overlayJs.includes('parseOverlayGeometryMessage(message)') && !overlayJs.includes('ov-econ-scrim'));
check('局内左上常驻简报（LOL Coach 卡片）不再渲染', !overlayJs.includes('ov-hud') && !overlayJs.includes('hudVisible') && !app.includes('hudPopoutBtn') && !app.includes('hudNativeOpen'));
check('v2.7 紧凑版预览截图在 docs 中', ['preview-v2.7-hud-compact.png', 'preview-v2.7-economy-compact.png'].every(f => fs.existsSync(new URL('../docs/' + f, import.meta.url))));
check('v2.6 左侧小窗预览截图在 docs 中', fs.existsSync(new URL('../docs/preview-v2.6-economy-left.png', import.meta.url)));
check('对局计时常驻：无数据也输出带空态的 .ov-timers，有数据时照常逐行显示', overlayJs.includes('const hasTimers = rows.length > 0;') && overlayJs.includes('ov-timers-empty') && overlayJs.includes('暂无倒计时') && overlayJs.includes('常驻 · 估算') && !overlayJs.includes("if (!rows.length) return '';"));
  check('常驻计时保留（无简报开关依赖），并有紧凑空态样式', overlayJs.includes('const timers = timerRows(a, state.flash, state.snapshot);') && !overlayJs.includes('hudVisible') && styles.includes('.ov-timers-empty {') && styles.includes('.ov-timers-empty b {'));
check('v2.8 常驻计时预览截图在 docs 中', ['preview-v2.8-timers-always.png', 'preview-v2.8-timers-no-hud.png'].every(f => fs.existsSync(new URL('../docs/' + f, import.meta.url))));
check('v2.9 计时卡片宽度锁死为右侧栏原宽（292/268），空态与 1-2 条计时不横跳', styles.includes('.ov-timers { width: 100%; min-width: 0; flex: 0 0 auto; box-sizing: border-box; }') && styles.includes('.ov-right { position: absolute; top: 20px; right: 20px; width: 292px;') && styles.includes('.ov-right { width: 268px;') && styles.includes('font-variant-numeric: tabular-nums;'));

console.log('OVERLAY_FULLSCREEN_REGRESSION ' + passed + '/' + passed + ' PASS');
