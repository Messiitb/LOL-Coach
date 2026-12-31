// 运行：D:\LoL-ADC-Training\runtime\node.exe D:\LoL-ADC-Training\live-coach\tests\shop-hotkey-regression.mjs
// v3.2：商店推荐浮层按用户游戏内 evtOpenShop 热键（当前 V）显示，而不是固定 P。
import fs from 'node:fs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseKeyToken, parseShopBinding, parseShopBindings, extractShopFromPersisted, extractShopFromIni,
  discoverLeagueConfigDirs, detectShopHotkey, defaultShopHotkey,
} from '../src/lol-hotkeys.mjs';

const read = rel => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const app = read('../public/app.mjs');
const indexHtml = read('../public/index.html');
const overlayJs = read('../public/overlay.js');
const shopJs = read('../public/shop.js');
const server = read('../server.mjs');
const desktop = read('../../desktop/src/LoLCoachDesktop.cs');
const liveReadme = read('../README.md');
const rootReadme = read('../../README-使用说明.md');
const desktopReadme = read('../../desktop/README.md');

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error('FAIL ' + name + (detail ? '：' + detail : ''));
  passed += 1;
  console.log('PASS ' + name);
}

// ---- 解析（与 C# 的 ShopParseBindings/ShopExtractFrom* 对齐） ----
const v = parseShopBinding('[v]');
check('真实键位 [v] → V / 86', v && v.vk === 86 && v.key === 'V' && v.label === 'V' && v.raw === '[v]');
const combo = parseShopBinding('[Ctrl][Shift][Q]');
check('组合键 Ctrl+Shift+Q → vk 81 + 修饰标志', combo && combo.vk === 81 && combo.ctrl && combo.shift && !combo.alt && combo.label === 'Ctrl + Shift + Q');
check('多绑定（含括号内逗号）可拆分', parseShopBindings('[v],[b]').bindings.length === 2 && parseShopBindings('[v],[b]').label === 'V / B' && parseShopBindings('[,]').bindings.length === 1);
check('<Unbound> 不产生可触发绑定', parseShopBindings('<Unbound>').bindings.length === 0);
check('命名键/功能键解析', parseKeyToken('space').vk === 0x20 && parseKeyToken('F5').vk === 0x74 && parseKeyToken('mousebutton4').vk === 0x05 && parseKeyToken('num7').vk === 0x67);
check('未知键名返回 null，不误匹配', parseKeyToken('NotAKey') === null && parseShopBinding('[]') === null);
check('PersistedSettings.json：name=evtOpenShop 后读 value', extractShopFromPersisted('{"settings":[{"name":"evtOpenShop","value":"[v]"}]}') === '[v]' && extractShopFromPersisted('{"name":"evtMove","value":"[b]"}') === null);
check('input.ini：evtOpenShop= 行读取', extractShopFromIni('[General]\nevtshop=1\nevtOpenShop=[Ctrl][Q]\n') === '[Ctrl][Q]');
check('读不到设置时回退默认 P', defaultShopHotkey().label === 'P' && defaultShopHotkey().defaulted === true && defaultShopHotkey().available === false);

// ---- 本机真实游戏配置 ----
const configured = detectShopHotkey();
const dirs = discoverLeagueConfigDirs();
check('找到本机 LoL 键位配置目录', dirs.some(d => /Game[\\/]Config/i.test(d)), JSON.stringify(dirs));
check('读到当前游戏商店键 V（evtOpenShop）', configured.available && configured.label === 'V' && configured.bindings.length === 1 && configured.bindings[0].vk === 86, JSON.stringify(configured));
check('检测结果带来源文件与可诊断信息', ['PersistedSettings.json', 'input.ini'].includes(configured.source) && !!configured.sourcePath && configured.defaulted === false);

// ---- 临时配置：覆盖 prioritization；空目录回退 ----
const tmp = mkdtempSync(join(tmpdir(), 'lol-hotkey-test-'));
try {
  writeFileSync(join(tmp, 'input.ini'), '[General]\nevtOpenShop=[Ctrl][Q]\n', 'utf8');
  const fromIni = detectShopHotkey({ configDirs: [tmp] });
  check('显式配置目录 input.ini 生效（组合键）', fromIni.available && fromIni.label === 'Ctrl + Q' && fromIni.source === 'input.ini' && fromIni.bindings[0].ctrl && fromIni.bindings[0].vk === 0x51);
  const empty = mkdtempSync(join(tmpdir(), 'lol-hotkey-empty-'));
  try {
    const fallback = detectShopHotkey({ configDirs: [empty] });
    check('无配置目录时回退 P 并标记 defaulted', fallback.defaulted === true && fallback.label === 'P' && fallback.available === false);
  } finally { rmSync(empty, { recursive: true, force: true }); }
} finally { rmSync(tmp, { recursive: true, force: true }); }

// ---- 服务端把解析结果送进 state 与 /api/hotkeys ----
check('server 引入 lol-hotkeys 并暴露 /api/hotkeys', server.includes("from './src/lol-hotkeys.mjs'") && server.includes("'/api/hotkeys'") && server.includes('hotkeys: shopHotkeys'));
check('server 在 state 中给 hotkeys，并定期刷新', server.includes('hotkeys: shopHotkeys') && server.includes('hotkeyTick') && server.includes('refreshShopHotkeys()'));

// ---- C# 动态热键：不再 _pWasDown / 硬编码 0x50 热键边沿 ----
const tickStart = desktop.indexOf('private void OnHotkeyTick');
const tickEnd = desktop.indexOf('private sealed class ShopHotkeyBinding', tickStart);
const tick = tickStart >= 0 && tickEnd > tickStart ? desktop.slice(tickStart, tickEnd) : '';
check('OnHotkeyTick 使用 IsShopHotkeyDown + _shopHotkeyWasDown 边沿（不再 _pWasDown）', tick.length > 0 && tick.includes('IsShopHotkeyDown()') && tick.includes('_shopHotkeyWasDown') && tick.includes('RefreshShopHotkeys(false)') && !tick.includes('0x50') && !tick.includes('_pWasDown'));
check('C# 实现读 evtOpenShop 与多绑定解析', desktop.includes('evtOpenShop') && desktop.includes('ShopExtractFromPersisted') && desktop.includes('ShopExtractFromIni') && desktop.includes('ShopParseBindings'));
check('C# 支持配置目录/环境变量并在启动/周期读取', desktop.includes('LOLCOACH_LOL_CONFIG_DIR') && desktop.includes('RefreshShopHotkeys(true)') && desktop.includes('RefreshShopHotkeys(false)'));
check('C# 保留默认 P 回退与组合键匹配', desktop.includes('new ShopHotkeyBinding(0x50, false, false, false, "[p]")') && desktop.includes('ctrl == b.Ctrl && alt == b.Alt && shift == b.Shift'));
check('C# 仍只在游戏前台响应商店键，Tab/Esc 不变', tick.includes('inGame') && tick.includes('0x1B') && tick.includes('0x09') && tick.includes('GameOverlayForm.IsGameForeground'));

// ---- 前端/文档文案不再写死 P ----
check('app 动态取 state.hotkeys.label 并注入提示', app.includes('function shopHotkeyLabel()') && app.includes('serverState?.hotkeys?.label') && app.includes('esc(shopHotkeyLabel())') && app.includes('已阅读你的游戏内商店键') === false && app.includes('已读取你的游戏内商店键') && app.includes('打开游戏商店时'));
check('主页面/商店浮层文案不再硬写按 P', !/按 P/.test(indexHtml) && !/按 P/.test(app) && !/按 P/.test(shopJs) && !/按 P/.test(overlayJs));
check('商店浮层说明“按你的游戏商店键”弹出（首页已精简）', overlayJs.includes('按你的游戏商店键') && app.includes('esc(shopHotkeyLabel())'));
check('三份 README 与版本同步到 3.1 并写清热键来源', liveReadme.includes('版本：3.3.2') && liveReadme.includes('evtOpenShop') && liveReadme.includes('当前') && liveReadme.includes('V') && rootReadme.includes('v3.3.2') && rootReadme.includes('evtOpenShop') && desktopReadme.includes('（v3.3.2）') && desktopReadme.includes('evtOpenShop'));
check('服务端/主页面/桌面壳版本 3.1', server.includes("APP_VERSION = '3.3.2'") && indexHtml.includes('v3.3.2') && desktop.includes('ExpectedVersion = "3.3.2"'));

console.log('SHOP_HOTKEY_REGRESSION ' + passed + '/' + passed + ' PASS');
