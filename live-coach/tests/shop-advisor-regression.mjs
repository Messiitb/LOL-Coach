// 运行：runtime\node.exe live-coach\tests\shop-advisor-regression.mjs
// 装备进度推荐回归（Item Progression Guide，移植自 LoL-desktop-overlay）：
// 核心路线只由英雄本命出装决定（不按位置/对局/鞋子/局势改路线），展示每件是否已拥有、
// 以及下一件该买什么（缺哪个组件、还差多少金）；已拥有整件与组件按商店合成价全额抵扣；核心三件齐了进入完成态。
// 用真实本机数据（champions/builds/shop）+ 脱敏 fixture 快照，不需要游戏客户端。
import fs from 'node:fs';
import { buildContext, normalizeLiveSnapshot, CoachSession } from '../src/coach-core.mjs';
import { buildShopAdvisor } from '../src/decision-engine.mjs';
import { computeItemProgression } from '../src/item-progression.mjs';

const dataset = JSON.parse(fs.readFileSync(new URL('../public/assets/data/champions.json', import.meta.url), 'utf8'));
const builds = JSON.parse(fs.readFileSync(new URL('../public/assets/data/builds.json', import.meta.url), 'utf8'));
const shopData = JSON.parse(fs.readFileSync(new URL('../public/assets/data/shop.json', import.meta.url), 'utf8'));
const ITEMS = shopData.items;
const ctx = buildContext(dataset, builds, {});
ctx.shop = shopData;
const publicRoot = new URL('../public/', import.meta.url);

let passed = 0;
function ok(condition, message) {
  if (!condition) throw new Error('FAIL: ' + message);
  passed += 1;
  console.log(`PASS ${message}`);
}
function eq(actual, expected, message) {
  ok(JSON.stringify(actual) === JSON.stringify(expected), `${message}（实际 ${JSON.stringify(actual)}）`);
}

const STD = [['德莱厄斯', 'TOP'], ['李青', 'JUNGLE'], ['阿狸', 'MIDDLE'], ['凯特琳', 'BOTTOM'], ['蕾欧娜', 'UTILITY']];
const MAGIC = [['德莱厄斯', 'TOP'], ['李青', 'JUNGLE'], ['阿狸', 'MIDDLE'], ['吉格斯', 'BOTTOM'], ['拉克丝', 'UTILITY']];
function rawSnapshot({ position = 'BOTTOM', gold = 0, items = [], enemies = STD, own = '金克丝', gameTime = 600 } = {}) {
  const all = [{ summonerName: '我', championName: own, team: 'ORDER', position, level: 9, scores: { kills: 1, deaths: 0, assists: 0, creepScore: 70, wardScore: 3 }, items }];
  all.push({ summonerName: '友辅', championName: '蕾欧娜', team: 'ORDER', position: 'UTILITY', level: 6, scores: { kills: 0, deaths: 0, assists: 1, creepScore: 5, wardScore: 4 }, items: [] });
  for (const [name, pos] of enemies) all.push({ summonerName: '敌' + name, championName: name, team: 'CHAOS', position: pos, level: 8, scores: { kills: 1, deaths: 1, assists: 0, creepScore: 50, wardScore: 0 }, items: [] });
  return {
    gameData: { gameTime, gameMode: 'CLASSIC', mapNumber: 11 },
    activePlayer: { summonerName: '我', championName: own, championStats: {}, level: 9, currentGold: gold, isDead: false, respawnTimer: 0 },
    allPlayers: all,
  };
}
function shopFor(options, nowMs = 3_000_000) {
  const snap = normalizeLiveSnapshot(rawSnapshot(options), ctx, { mode: 'live', nowMs });
  return { snap, shop: snap.shop };
}
const pathIds = shop => shop.build_path.map(p => p.id);
const nextId = shop => shop.next_recommended_buy ? shop.next_recommended_buy.item_id : null;
const JINX_PATH = ['2523', '3085', '3031'];
const REST = ['picks', 'lane', 'starter', 'deviation', 'nextTarget', 'secondTarget', 'gold', 'goldText', 'canPurchaseAdvice'];

// 1) 默认下路：核心路线 3 件（无鞋子）、下一件按 Item Progression 给缺失组件与金币缺口。
{
  const { shop } = shopFor({});
  ok(shop.available === true, '标准对局返回可用推荐');
  eq(shop.championName, '金克丝', '推荐带英雄名');
  eq(shop.currentGold, 0, '当前金币透传');
  eq(pathIds(shop), JINX_PATH, '核心路线 = 海克斯镜片 C44 → 卢安娜的飓风 → 无尽之刃');
  eq(shop.build_path.map(p => [p.name, p.price, p.owned]), [
    ['海克斯镜片 C44', 2800, false], ['卢安娜的飓风', 2650, false], ['无尽之刃', 3500, false],
  ], '路线每项带名称/合成价/是否已拥有（首件金克丝样本）');
  ok(shop.build_path.every(p => String(p.icon).startsWith('/assets/build-icons/items/') && fs.existsSync(new URL('.' + p.icon, publicRoot))), '路线每项都有真实存在的装备图标');
  eq([shop.next_recommended_buy.item_id, shop.next_recommended_buy.item_name, shop.next_recommended_buy.gold_needed, shop.next_recommended_buy.is_completed_item], ['1036', '长剑', 350, false], '0 金时下一件买长剑（还差 350，非整件）');
  ok(shop.next_recommended_buy.price === 350 && shop.next_recommended_buy.icon === '/assets/build-icons/items/1036.png', '下一件带价格与图标');
  eq([shop.next_recommended_buy.target_id, shop.next_recommended_buy.target_name], ['2523', '海克斯镜片 C44'], '下一件指向当前核心目标');
  eq([shop.target.id, shop.target.name, shop.target.price, shop.target.remaining, shop.target.ownedValue], ['2523', '海克斯镜片 C44', 2800, 2800, 0], 'target 汇总当前核心目标与缺口');
  eq(shop.target.missing.map(m => [m.id, m.price]), [['1037', 875], ['6670', 1300], ['1036', 350]], 'target.missing 列出缺失组件与价格');
  ok(shop.available === true && shop.complete === false && String(shop.note).includes('Item Progression'), 'note 标明 Item Progression 规则');
  ok(REST.every(k => !(k in shop)), '已彻底移除旧字段（picks/lane/starter/deviation/nextTarget 等）');
  eq(shop.next_recommended_buy.item_id, '1036', '无鞋子占位：下一目标直接是路线组件');
  ok(shop.next_recommended_buy.item_name !== '狂战士胫甲' && shop.next_recommended_buy.item_name !== '鞋子', '推荐里不出现鞋子');
}

// 2) 金币阈值：够哪个缺失组件就给哪个，组件优先按价格升序买；够整件合成价时给出整件。
{
  eq([nextId(shopFor({ gold: 349 }).shop), shopFor({ gold: 349 }).shop.next_recommended_buy.gold_needed], ['1036', 1], '349 金：下一件长剑，还差 1 金');
  eq([nextId(shopFor({ gold: 350 }).shop), shopFor({ gold: 350 }).shop.next_recommended_buy.gold_needed, shopFor({ gold: 350 }).shop.next_recommended_buy.is_completed_item], ['1036', 0, false], '350 金：够买长剑（组件），不是整件');
  eq(nextId(shopFor({ gold: 874 }).shop), '1036', '874 金：仍优先买最便宜的长剑（Item Progression 取排序首件可买组件）');
  eq([nextId(shopFor({ gold: 875 }).shop), shopFor({ gold: 875 }).shop.next_recommended_buy.price, shopFor({ gold: 875 }).shop.next_recommended_buy.gold_needed], ['1037', 875, 0], '875 金：够买十字镐');
  eq(nextId(shopFor({ gold: 1299 }).shop), '1037', '1299 金：十字镐');
  eq([nextId(shopFor({ gold: 1300 }).shop), shopFor({ gold: 1300 }).shop.next_recommended_buy.is_completed_item], ['6670', false], '1300 金：够买正午箭袋');
  eq(nextId(shopFor({ gold: 2799 }).shop), '6670', '2799 金（离整件差 1 金）：仍买正午箭袋');
  const rich = shopFor({ gold: 2800 }).shop;
  eq([rich.next_recommended_buy.item_id, rich.next_recommended_buy.item_name, rich.next_recommended_buy.gold_needed, rich.next_recommended_buy.is_completed_item], ['2523', '海克斯镜片 C44', 0, true], '2800 金：够合成整件海克斯镜片 C44');
  eq(rich.target.remaining, 2800, '整件够钱时 target 缺口标记为可合成');
}

// 3) 已拥有整件 / 组件按商店合成价全额抵扣（不重复计算同一组件）。
{
  const own = shopFor({ items: [{ itemID: 1037 }] }).shop;
  eq([own.target.ownedValue, own.target.remaining, nextId(own), own.next_recommended_buy.gold_needed], [875, 1925, '1036', 350], '已拥有十字镐：抵扣 875，还差 1925，下一组件长剑还差 350');
  const ready = shopFor({ items: [{ itemID: 1037 }], gold: 1925 }).shop;
  eq([nextId(ready), ready.next_recommended_buy.is_completed_item, ready.next_recommended_buy.gold_needed], ['2523', true, 0], '已有十字镐 + 1925 金：可合成海克斯镜片 C44');
  const two = shopFor({ items: [{ itemID: 1037 }], gold: 1500 }).shop;
  eq([nextId(two), two.next_recommended_buy.gold_needed], ['6670', 0], '已有十字镐 + 1500 金：下一件正午箭袋');
  const picked = shopFor({ items: [{ itemID: 6670 }], gold: 875 }).shop;
  eq([picked.target.ownedValue, picked.target.remaining, nextId(picked), picked.next_recommended_buy.gold_needed], [1300, 1500, '1037', 0], '已拥有正午箭袋：抵扣 1300，下一件买十字镐');
  const allParts = shopFor({ items: [{ itemID: 6670 }, { itemID: 1037 }, { itemID: 1036 }] }).shop;
  eq([allParts.target.ownedValue, allParts.target.remaining, allParts.target.missing.length, nextId(allParts), allParts.next_recommended_buy.gold_needed, allParts.next_recommended_buy.is_completed_item], [2525, 275, 0, '2523', 275, true], '组件全齐但钱不够：下一件直接提示合成海克斯镜片 C44，还差 275');
  const recompute = computeItemProgression({
    route: [{ id: '9999', name: '测试合成装', gold: 3000 }],
    items: {
      9999: { name: '测试合成装', gold: 3000, from: ['a', 'b', 'a'] },
      a: { name: '组件A', gold: 500, from: [] },
      b: { name: '组件B', gold: 300, from: [] },
    },
    owned: [{ id: 'a', count: 2 }],
    gold: 0,
  });
  eq([recompute.target.ownedValue, recompute.target.remaining, recompute.next_recommended_buy.item_id, recompute.next_recommended_buy.gold_needed], [1000, 2000, 'b', 300], '合成表重复列出的组件只按实际槽位抵扣一次（a×2=1000）');
}

// 4) 每买一件自动切到下一件：核心路线逐件勾选，买完核心进入完成态。
{
  const first = shopFor({ items: [{ itemID: 2523 }] }).shop;
  eq([first.complete, pathIds(first), first.build_path.map(p => p.owned)], [false, JINX_PATH, [true, false, false]], '已拥有海克斯镜片：路线勾掉首件');
  eq([nextId(first), first.next_recommended_buy.gold_needed, first.next_recommended_buy.target_id, first.target.remaining], ['3144', 600, '3085', 2650], '买完首件自动切到第二件卢安娜的飓风（下一件先买斥候弹弓，还差 600）');
  const second = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }] }).shop;
  eq([nextId(second), second.next_recommended_buy.gold_needed, second.next_recommended_buy.target_id, second.target.remaining], ['1018', 600, '3031', 3500], '买完第二件自动切到第三件无尽之刃（下一件灵巧披风，还差 600）');
  const full = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }, { itemID: 3031 }] }).shop;
  eq([full.complete, full.next_recommended_buy, nextId(full), full.build_path.map(p => p.owned), full.currentGold], [true, null, null, [true, true, true], 0], '核心三件齐：完成态，无下一件');
  ok(String(full.note).includes('核心出装已完成'), '完成态 note 提示核心出装已完成');
  const fullBonus = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }, { itemID: 3031 }, { itemID: 3036 }, { itemID: 3026 }, { itemID: 3072 }], gold: 5000 }).shop;
  eq([fullBonus.complete, fullBonus.next_recommended_buy, fullBonus.currentGold], [true, null, 5000], '额外成装与金币不影响核心路线完成态（不再强行推下一件）');
}

// 5) 已出鞋（含草鞋）不再推荐鞋子，也不改变核心路线与下一件。
{
  const boot = shopFor({ items: [{ itemID: 3006 }] }).shop;
  eq([pathIds(boot), nextId(boot), boot.next_recommended_buy.gold_needed, boot.next_recommended_buy.item_id], [JINX_PATH, '1036', 350, '1036'], '已拥有狂战士胫甲：路线仍是大件路线，下一件长剑（不显示鞋）');
  const boot2 = shopFor({ items: [{ itemID: 3006 }, { itemID: 2523 }], gold: 2800 }).shop;
  eq([nextId(boot2), boot2.next_recommended_buy.is_completed_item, boot2.next_recommended_buy.gold_needed, boot2.next_recommended_buy.target_id], ['3085', true, 0, '3085'], '已出鞋且买完首件：直接可合成第二件卢安娜的飓风（无鞋子推荐位）');
  const basicBoot = shopFor({ items: [{ itemID: 1001 }] }).shop;
  eq([pathIds(basicBoot), nextId(basicBoot)], [JINX_PATH, '1036'], '只有草鞋：同样不显示/不推荐鞋子');
  ok(!('isBoot' in basicBoot.next_recommended_buy) && !('isBoot' in boot.next_recommended_buy), '下一件推荐不带鞋子槽位字段');
  const bootBuy = shopFor({ items: [{ itemID: 2523 }], gold: 5000 }).shop;
  eq(nextId(bootBuy), '3085', '未出鞋但金币充足：仍按核心路线推进，不插入鞋子');
}

// 6) 位置 / 敌方阵容 / 局势不再影响装备推荐（仅呈现本命路线）。
{
  const base = shopFor({});
  for (const [label, options] of [['上路', { position: 'TOP' }], ['敌方全法', { enemies: MAGIC }], ['无位置信息', { position: '' }]]) {
    const { shop } = shopFor(options);
    eq([pathIds(shop), nextId(shop), shop.next_recommended_buy.gold_needed], [pathIds(base.shop), nextId(base.shop), base.shop.next_recommended_buy.gold_needed], `${label}：核心路线与下一件同下路默认（不按位置/对局重算）`);
    ok(!('lane' in shop), `${label}：推荐不再包含对线/局势字段`);
  }
  const noEnemy = shopFor({ enemies: [['德莱厄斯', 'TOP'], ['盖伦', 'TOP'], ['李青', 'JUNGLE'], ['阿狸', 'MIDDLE'], ['奥莉安娜', 'MIDDLE']] }).shop;
  eq([pathIds(noEnemy), nextId(noEnemy)], [JINX_PATH, '1036'], '敌方无下路英雄时路线仍正常');
  const top = shopFor({ position: 'TOP' }).shop;
  eq([pathIds(top), nextId(top)], [JINX_PATH, '1036'], '非下路位置也复用本命核心路线');
}

// 7) 没有推荐路线的健壮性。
{
  const empty = buildShopAdvisor({ gold: 500, items: [] }, { championName: '测试英雄', build: { core: [] } }, shopData);
  ok(empty.available === false && Array.isArray(empty.build_path) && empty.build_path.length === 0 && empty.next_recommended_buy === null, '空核心路线：available false，无路线无下一件');
  eq([empty.routeEmpty, empty.complete, empty.note], [true, false, '该英雄暂无推荐出装路线。'], '空路线给出可解释提示');
  const noBuild = buildShopAdvisor({ gold: 0, items: [] }, { championName: '测试英雄', build: null }, shopData);
  ok(noBuild.available === false && noBuild.next_recommended_buy === null, 'build 缺失时安全降级');
  const raw = buildShopAdvisor({ gold: 0, items: [] }, { build: { core: { items: [{ id: '2523', name: '海克斯镜片 C44', gold: 2800 }, { id: '3085', name: '卢安娜的飓风', gold: 2650 }, { id: '3031', name: '无尽之刃', gold: 3500 }] } } }, shopData);
  eq([pathIds(raw), nextId(raw)], [JINX_PATH, '1036'], '兼容 loadout 原始 core.items 形状');
  const unknownItem = computeItemProgression({
    route: [{ id: '8888', name: '未知装备', gold: 3200 }],
    items: { 7777: { name: '未知组件', gold: 900, from: [] } },
    owned: [],
    gold: 0,
  });
  eq([unknownItem.target.price, unknownItem.target.remaining, unknownItem.next_recommended_buy.item_id, unknownItem.next_recommended_buy.gold_needed], [3200, 3200, '8888', 3200], '商店缺该装备条目时仍按路线价格兜底（缺组件清单时指向整件）');
}

// 8) normalizeLiveSnapshot / 前端签名接入。
{
  const { snap } = shopFor({ gold: 2800 });
  eq([snap.rec.championName, snap.shop.currentGold, snap.shop.next_recommended_buy.item_id, snap.shop.next_recommended_buy.is_completed_item], ['金克丝', 2800, '2523', true], 'normalizeLiveSnapshot 输出新版 shop 结构');
  const { snap: zero } = shopFor({});
  eq([zero.shop.available, zero.shop.currentGold, zero.shop.next_recommended_buy.item_id, zero.shop.next_recommended_buy.gold_needed], [true, 0, '1036', 350], '0 金快照：下一件长剑');
  ok(!('nextTarget' in zero.shop) && !('picks' in zero.shop) && !('starter' in zero.shop), '快照中不再携带旧装备推荐字段');
}

// 9) 前端 / 样式静态接线：主窗口商店卡、主浮层、独立商店小窗统一“路线清单 + 下一件购买”，并受商店开关/完成态控制显隐。
{
  const project = new URL('../', import.meta.url);
  const read = rel => fs.readFileSync(new URL(rel, project), 'utf8');
  const app = read('public/app.mjs');
  for (const needle of ['shop.build_path', 'shop.next_recommended_buy', 'Item Progression', '下一件购买', 'NEXT PURCHASE', '可合成整件', '可买下组件', '还差', 'shop-wallet-row', 'state.snapshot.shop?.build_path', 'state.snapshot.shop?.currentGold', 'shop-open:1', 'shop-open:0', 'showShopCard', 'let shopOpen = false', 'shopOpen && shop.available && !shop.complete']) {
    ok(app.includes(needle), `主窗口接入 ${needle}`);
  }
  ok(!app.includes('shop.picks') && !app.includes('secondTarget') && !app.includes('shop.starter') && !app.includes('出门装推荐') && !app.includes('第二件 · 鞋子'), '主窗口清除旧推荐位（picks/secondTarget/出门装/第二件鞋子）');
  ok(!app.includes('核心出装已完成') && !app.includes('shop-prog-done'), '主窗口不再显示「核心出装已完成」，完成后完全隐藏推荐板块');
  const overlay = read('public/overlay.js');
  for (const needle of ['function shopTiles', 'shop.build_path', 'shop.next_recommended_buy', '下一件购买', 'NEXT PURCHASE', '还差', 'shop-owned-mark', "if (!shop.available || shop.complete) return '';"]) {
    ok(overlay.includes(needle), `主浮层接入 ${needle}`);
  }
  ok(!overlay.includes('shop.picks') && !overlay.includes('鞋子：') && !overlay.includes('下下件：') && !overlay.includes("isBoot"), '主浮层清除旧 picks/鞋子前缀/下下件');
  ok(!overlay.includes('核心出装已完成') && !overlay.includes('shop-prog-done'), '主浮层在核心出装完成后完全隐藏推荐板块');
  const shopWin = read('public/shop.js');
  for (const needle of ['shop.build_path', 'shop.next_recommended_buy', '下一件购买', 'shop-prog-row', 'Item Progression', 'shop.complete']) {
    ok(shopWin.includes(needle), `独立商店小窗接入 ${needle}`);
  }
  ok(!shopWin.includes('shop.picks') && !shopWin.includes('鞋子：') && !shopWin.includes('下下件：'), '独立商店小窗清除旧 picks/鞋子前缀/下下件');
  ok(!shopWin.includes('核心出装已完成') && !shopWin.includes('shop-prog-done'), '独立商店小窗在核心出装完成后完全隐藏推荐板块');
  const desktop = read('../desktop/src/LoLCoachDesktop.cs');
  ok(desktop.includes('private void SendShopState()') && desktop.includes('PostWebMessageAsString("shop-open:"'), '桌面宿主向主窗口同步商店开关状态');
  ok(/case "desktop-ready":\s*\n\s*SendHudState\([^\n]*\);\s*\n\s*SendShopState\(\);/.test(desktop) && desktop.includes('SendShopState();\n            GameOverlayForm hiding') && desktop.includes('SendShopState();\n                Log("overlay closed")'), 'desktop-ready / HideOverlay / OnOverlayClosed 都会补发商店状态');
  const css = read('public/styles.css');
  for (const needle of ['.shop-prog-row', '.shop-prog-next', '.shop-path-icon', '.shop-owned-mark']) ok(css.includes(needle), `styles.css 含 ${needle}`);
  const hex = read('public/hextech.css');
  ok(hex.includes('v2.19 装备进度推荐'), 'hextech.css 含 v2.19 装备进度推荐主题覆盖');
  const engine = read('src/decision-engine.mjs');
  ok(engine.includes("from './item-progression.mjs'") && !engine.includes('build-engine/'), 'decision-engine 已切换到 item-progression 引擎且不依赖旧 build-engine');
  const oldFiles = ['src/build-engine/config.mjs', 'src/build-engine/knowledge.mjs', 'src/build-engine/archetypes.mjs', 'src/build-engine/scoring.mjs', 'src/build-engine/index.mjs'];
  ok(oldFiles.every(f => fs.existsSync(new URL(f, project))), '旧 build-engine 模块保持原样（未删除）');
}

// 10) 金币提醒（_stateAdvice）改读 Item Progression 字段。
{
  const { snap } = shopFor({ gold: 350, items: [{ itemID: 1037 }], gameTime: 600 });
  const coach = new CoachSession('live');
  coach._stateAdvice(snap, null, false);
  const alert = coach.feed.find(f => String(f.title).includes('可考虑回城更新'));
  ok(Boolean(alert), '够买下一件组件/整件时推送“可考虑回城更新”');
  ok(alert && alert.text.includes('下一件购买「长剑」'), '金币提醒文案引用 next_recommended_buy 的下一件（实际 ' + (alert && alert.text) + '）');
  ok(coach.lastBuildSuggestion && coach.lastBuildSuggestion.item_id === '1036', 'lastBuildSuggestion 记录下一件购买');

  const { snap: snap2 } = shopFor({ items: [{ itemID: 1037 }], gold: 1925, gameTime: 600 });
  const readyCoach = new CoachSession('live');
  readyCoach._stateAdvice(snap2, null, false);
  const readyAlert = readyCoach.feed.find(f => String(f.title).includes('可考虑回城更新'));
  ok(readyAlert && readyAlert.text.includes('下一件购买「海克斯镜片 C44」') && readyAlert.text.includes('合成'), '够合成整件时提醒文案区分整件合成');
  ok(readyCoach.lastBuildSuggestion && readyCoach.lastBuildSuggestion.is_completed_item === true, 'lastBuildSuggestion 带整件标记');

  const [idleBuy] = [shopFor({ gold: 1300, gameTime: 600 }).shop];
  eq([nextId(idleBuy), idleBuy.next_recommended_buy.gold_needed], ['6670', 0], '1300 金刚好够买正午箭袋（不再有“够组件却提示闲置”的误报）');
  const [idleSnap] = [shopFor({ gold: 1300, gameTime: 600 }).snap];
  const idleCoach = new CoachSession('live');
  idleCoach._stateAdvice(idleSnap, null, false);
  ok(idleCoach.feed.some(f => f.title === '身上 1300 金币：可考虑回城更新'), '1300 金 → 提醒回城买正午箭袋而非“金币闲置”');

  const poor = new CoachSession('live');
  poor._stateAdvice(shopFor({ gold: 200, gameTime: 600 }).snap, null, false);
  ok(!poor.feed.some(f => f.category === 'build'), '200 金（下一件长剑还差 150）：不推送金币/装备提醒');

  const quiet = new CoachSession('live');
  quiet._stateAdvice(shopFor({ gold: 0, gameTime: 600 }).snap, null, false);
  ok(!quiet.feed.some(f => f.category === 'build') && !quiet.lastBuildSuggestion, '0 金时不推送金币/装备提醒');
}

console.log(`\n${passed} PASS`);
