// 运行：D:\LoL-ADC-Training\runtime\node.exe D:\LoL-ADC-Training\live-coach\tests\lol-assistant-regression.mjs
// v3.2：LOL 助手仅保留状态条与 LOL 悬浮窗 / 只最小化游戏窗口快捷操作 + 独立 LOL 悬浮窗。
import fs from 'node:fs';
import {
  LOL_ASSISTANT_INFO, evaluatePlayer, parsePlayerStats, analyzeLiveGame,
  buildMockScout, buildMockLive, summarizeScout, normalizePosition,
} from '../src/lol-assistant-core.mjs';

const read = rel => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const exists = rel => fs.existsSync(new URL(rel, import.meta.url));
const html = read('../public/lol-assistant.html');
const css = read('../public/lol-assistant.css');
const js = read('../public/lol-assistant.js');
const featureSearch = read('../public/feature-search.js');
const overlay = read('../public/overlay.js');
const core = read('../src/lol-assistant-core.mjs');
const service = read('../src/lol-assistant-service.mjs');
const server = read('../server.mjs');
const index = read('../public/index.html');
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

check('LOL 助手三件套存在且为本地页面', exists('../public/lol-assistant.html') && exists('../public/lol-assistant.css') && exists('../public/lol-assistant.js') && html.includes('LOL 助手 · LOL Coach') && css.length > 5000 && js.length > 1500 && html.includes('site-toolrail'));
check('LOL 助手移除侧栏与选人分析 / 对局分析 / 扩展接口三个子项', ['data-lola-tab', 'data-lola-panel', 'laNav', 'class="cc-side"', '选人分析', '对局分析', '扩展接口'].every(s => !html.includes(s)) && ['renderScout', 'renderLive', 'renderAdapters', 'currentTab', 'data-lola-tab'].every(s => !js.includes(s)));
check('主页面顶部 02 LOL 助手入口存在，教练中心入口已移除', index.includes('id="tabLolAssistant"') && index.includes('href="/lol-assistant.html"') && index.includes('02</span>LOL 助手') && !index.includes('tabCoachCenter'));
check('源码注释保留开源来源与 MIT 许可', js.includes('wdzx-hub/lol-assistant-app') && js.includes('b7a1db2') && (html + js + core).includes('MIT'));
check('来源常量与原项目 commit 一致', LOL_ASSISTANT_INFO.repo.includes('wdzx-hub/lol-assistant-app') && LOL_ASSISTANT_INFO.commit === 'b7a1db21ce518b9b13a4999f1b2f88d041003682' && LOL_ASSISTANT_INFO.license.includes('MIT'));
check('页面无外部脚本/图片资源，前端只读本机接口', !/<(?:script|img|link)[^>]+(?:src|href)=["']https?:/i.test(html) && js.includes("fetch('/api/lol-assistant'") && !/fetch\(['"]https?:/.test(js));
check('LOL 助手页面只保留状态条与两个独立窗口快捷按钮', ['laTopConnection', 'laOverlayState', 'laOverlayBtn', 'laMinGameBtn', '本地只读 · 无云端账号'].every(s => html.includes(s)) && ['打开 LOL 悬浮窗', '只最小化游戏窗口'].every(s => html.includes(s)) && !html.includes('laRefreshBtn') && !html.includes('Mock'));
check('全局功能搜索移除已删除的助学子项入口', ['la-scout', 'la-live', 'la-teamfight', 'la-build', 'la-enemy', 'la-adapters', 'la-refresh'].every(id => !featureSearch.includes(`'${id}'`)) && featureSearch.includes("add('la-overlay'") && featureSearch.includes("add('la-min-game'"));
check('评价口径为 KDA 50% + 胜率 50%，少于 3 场数据不足', (() => { const x = evaluatePlayer({ wins: 2, losses: 0, winRate: 100, kda: 8 }); return x.label === '数据不足' && x.tier === 'unknown'; })());
check('评分阈值：高数据为小代，普通为本地人/菜鸡', evaluatePlayer({ wins: 9, losses: 1, winRate: 90, kda: 10 }).tier === 'booster' && evaluatePlayer({ wins: 5, losses: 5, winRate: 50, kda: 4 }).tier === 'local' && evaluatePlayer({ wins: 1, losses: 9, winRate: 10, kda: 1 }).tier === 'noob');
check('parsePlayerStats 按 puuid 匹配并汇总胜率/KDA/最多英雄', (() => {
  const ctx = { champsById: new Map([['222', { id: '222', name: '金克丝' }]]) };
  const raw = { games: { gameCount: 1, games: [{ participantIdentities: [{ participantId: 1, player: { puuid: 'abc' } }], participants: [{ participantId: 1, championId: 222, timeline: { lane: 'BOTTOM' }, stats: { win: true, kills: 5, deaths: 2, assists: 3 } }] }] } };
  const s = parsePlayerStats(raw, 'abc', ctx);
  return s.wins === 1 && s.losses === 0 && s.kda === 4 && s.winRate === 100 && s.topChampionName === '金克丝' && s.games.length === 1;
})(), 'parsePlayerStats 汇总不符');
check('位置规范化与展示顺序对应 LCU', normalizePosition('BOTTOM') === 'bottom' && normalizePosition('UTILITY') === 'utility' && normalizePosition('mid') === 'middle');
check('对局建议按装备参考差/阵亡/敌方伤害结构给规则', (() => {
  const res = analyzeLiveGame({ gameTime: 1200, myTeam: { kills: 5, deaths: 2, assists: 4, gold: 20000, avgLevel: 10, champions: [{ roles: ['射手'] }] }, theirTeam: { kills: 5, deaths: 3, assists: 3, gold: 17000, avgLevel: 10, champions: [{ roles: ['法师'] }, { roles: ['法师'] }, { roles: ['法师'] }] }, enemyItems: [] });
  return res.available && res.goldDiff === 3000 && res.teamfightAdvice.some(t => t.includes('装备参考值领先')) && res.buildAdvice.some(t => t.includes('魔抗')) && res.buildAdvice.some(t => t.includes('顺风'));
})());
check('Mock 示例与资源助手函数可调用，不冒充真实数据', typeof buildMockScout === 'function' && typeof buildMockLive === 'function' && typeof summarizeScout === 'function' && (() => { const s = buildMockScout({ champsById: new Map() }); const sum = summarizeScout(s); return s.source === 'mock' && s.myTeam.length === 5 && s.theirTeam.length === 5 && sum.myTeam.count === 5 && sum.theirTeam.count === 5; })());
check('服务端新增只读 GET /api/lol-assistant，路由不提供 POST', server.includes("from './src/lol-assistant-service.mjs'") && server.includes("path === '/api/lol-assistant' && req.method === 'GET'") && !server.includes("'/api/lol-assistant' && req.method === 'POST'") && server.includes('lolAssistant.payload('));
check('LCU 取数白名单：选人/召唤师/对局历史，去掉未使用的路径', service.includes('/lol-champ-select/v1/session') && service.includes('/lol-summoner/v1/summoners/') && service.includes('/lol-match-history/v1/products/lol/') && service.includes('summonerId') && !service.includes('/lol-ranked'));
check('悬浮窗接入 LOL 助手：独立开关+顶部块+只读接口', overlay.includes("message === 'overlay-lol:1'") && overlay.includes("message === 'overlay-lol:0'") && overlay.includes('function lolTipHtml()') && overlay.includes("fetch('/api/lol-assistant'") && overlay.includes('ov-lol-tip'));
check('LOL 助手页有 LOL 悬浮窗 / 只最小化游戏窗口按钮并走桌面消息桥', ['laOverlayBtn', 'laMinGameBtn', 'laOverlayState'].every(id => html.includes(`id="${id}"`)) && js.includes("postMessage('toggle-lol-overlay')") && js.includes("postMessage('minimize-game-window')") && js.includes("data.indexOf('lol-overlay:')") && js.includes("postMessage('lol-overlay-query')"));
check('桌面宿主实现 lol 浮层开关、查询、状态回传与只最小化游戏窗口', desktop.includes('private bool _lolOverlayOpen;') && desktop.includes('case "toggle-lol-overlay":') && desktop.includes('case "lol-overlay-query":') && desktop.includes('case "minimize-game-window":') && desktop.includes('SendLolOverlayState()') && desktop.includes('"lol-overlay:" + (_lolOverlayOpen ? "1" : "0")') && desktop.includes('private void ToggleLolOverlay()') && desktop.includes('private void MinimizeGameWindow()') && desktop.includes('PostState(bool hud, bool shop, bool economy, bool lol)'));
check('版本统一 3.1（server/index/lol/desktop）且文档同步', server.includes("const APP_VERSION = '3.3.2'") && index.includes('v3.3.2') && html.includes('v3.3.2') && desktop.includes('ExpectedVersion = "3.3.2"') && liveReadme.includes('版本：3.3.2') && rootReadme.includes('v3.3.2') && desktopReadme.includes('（v3.3.2）'));
check('README 文档包含 LOL 助手 / 独立悬浮窗 / 只最小化游戏窗口说明', liveReadme.includes('07 LOL 助手') && liveReadme.includes('LOL 悬浮窗') && liveReadme.includes('只最小化游戏窗口') && rootReadme.includes('07 LOL 助手') && rootReadme.includes('只最小化游戏窗口') && desktopReadme.includes('toggle-lol-overlay') && desktopReadme.includes('minimize-game-window'));
check('4 张 2.2 预览图存在', ['scout', 'live', 'adapters', 'mobile'].every(n => exists(`../docs/preview-v2.2-lol-assistant-${n}.png`)));
check('版本 3.1 不改动 2.1 全屏浮层六块与 2.1 核心边界', overlay.includes('gameOverlayRoot') && overlay.includes('ov-timers') && overlay.includes('ov-econ') && desktop.includes('GameOverlayForm') && html.includes('本地只读'));
check('局内浮窗设置已迁到 04 页（/clean/index.html）：总开关 / 五个逐块开关 / 独立浮窗入口与脚本，LOL 助手页只留本区战绩', (() => { const fp = read('../public/clean/index.html'); return fp.includes('id="laFloatSettings"') && fp.includes('局内浮窗设置') && ['setOverlayEnabled', 'setFxBrief', 'setFxTimers', 'setFxAlerts', 'setFxShop', 'setFxEconomy', 'fxOpenBp', 'setLolOverlay', 'fxLolBadge', 'laFxToast'].every(id => fp.includes(`id="${id}"`)) && fp.includes('src="/floating-settings.js"') && read('../public/floating-settings.js').includes('window.LiveCoachSettings') && !html.includes('id="laFloatSettings"') && !html.includes('/floating-settings.js'); })());
check('设置弹窗不再有浮窗设置页签，旧 ?settings=floating 跳转到局内浮窗设置页', (() => { const ui = read('../public/settings-ui.js'); return !ui.includes("['floating', '浮窗设置']") && !ui.includes('function floatingHtml') && ui.includes("location.replace('/clean/index.html#laFloatSettings')"); })());
check('功能搜索的浮窗设置入口改为在局内浮窗设置页定位', featureSearch.includes('function assistantFloat(selector)') && featureSearch.includes("assistantFloat('#setOverlayEnabled')") && featureSearch.includes("location.href = '/clean/index.html?fs='") && featureSearch.includes("'page-clean', '页面导航', '局内浮窗设置'") && !featureSearch.includes("settingsOpen('floating'"));
check('本区战绩作为 LOL 助手子集：页面含面板与详情弹窗，脚本只读本机接口', (() => {
  const hist = read('../public/lol-assistant-history.js');
  return html.includes('id="laHistory"') && html.includes('id="laHistoryForm"') && html.includes('id="laHistoryDialog"') && html.includes('本区战绩') && html.includes('src="/lol-assistant-history.js"')
    && hist.includes("fetch('/api/clean/call'") && hist.includes("'x-live-coach': '1'") && ['getState', 'getCatalog', 'searchSummoner', 'getHistory', 'getMatch'].every(m => hist.includes(`invoke('${m}'`))
    && hist.includes("'/clean/' + path") && !/fetch\(['"]https?:/.test(hist) && !/https?:\/\//.test(hist);
})());
check('本区战绩样式随 LOL 助手加载（表格 / 弹窗 / 深色兼容变量）', ['lola-hi-table', 'lola-hi-dialog', 'lola-hi-search', 'lola-hi-portrait', 'var(--hx-panel)', 'var(--hx-red)'].every(s => css.includes(s)));
check('纯净助手已移除本区战绩页，功能搜索指向 LOL 助手', !read('../public/clean/index.html').includes('data-page="history"') && !read('../public/clean/index.html').includes('本区战绩')
  && !['historyHtml', 'historyResultsHtml', 'loadHistory', 'searchHistory', "'history-form'", 'my-history', 'player-history'].some(s => read('../public/clean/app.js').includes(s))
  && featureSearch.includes("add('la-history', 'LOL 助手'") && featureSearch.includes('function assistantHistory(selector)') && !featureSearch.includes('对局看板、本区战绩、英雄推荐'));

console.log(`LOL_ASSISTANT_REGRESSION ${passed}/${passed} PASS`);
