// 运行：runtime\node.exe live-coach\tests\shop-advisor-regression.mjs
// 装备推荐（大件成装专用 + OP.GG 15 套锚定路线）回归：
// 1) 只统计/推荐非鞋大件成装（排除鞋子、小件组件、消耗品、星界据守等视野装）；
// 2) 路线 = 按已出非鞋大件在 OP.GG 15 套核心路线里匹配锚定套（重叠最多 → 新买大件 → 选取率 → 场次），已出大件从列表移除、剩余按套内原顺序；
// 3) 只有非鞋大件集合变化才重选锚定套；只买/卖小件组件不重选、不换序、不隐藏目标大件（组件仅抵扣合成差额）；
// 4) 关闭条件：非鞋大件 ≥ 3 或锚定套大件全部出完 → complete=true、next=null、三处 UI 完全隐藏；卖掉掉回条件内自动恢复；
// 5) 界面只有未出大件列表（无下一件购买卡、无小件、无已出图标、无 ✔/○、无 note/护甲估算/提示）；显隐由商店开关决定。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { buildContext, normalizeLiveSnapshot, CoachSession } from '../src/coach-core.mjs';
import { buildShopAdvisor } from '../src/decision-engine.mjs';
import { computeItemProgression } from '../src/item-progression.mjs';
import { buildShopAdviceWithOpgg } from '../src/shop-recommendation.mjs';
import { isNonBootLegendary, isBootItem, legendaryIdsOfSet, remainingBigCost } from '../src/big-item-route.mjs';
import { createOpggCache } from '../src/opgg-cache.mjs';
import { refreshChampionRecommendation } from '../src/opgg-loadout.mjs';

const require = createRequire(import.meta.url);
const { normalizeBuild } = require('../src/clean/core/opgg.cjs');

const dataset = JSON.parse(fs.readFileSync(new URL('../public/assets/data/champions.json', import.meta.url), 'utf8'));
const builds = JSON.parse(fs.readFileSync(new URL('../public/assets/data/builds.json', import.meta.url), 'utf8'));
const shopData = JSON.parse(fs.readFileSync(new URL('../public/assets/data/shop.json', import.meta.url), 'utf8'));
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

function freshCtx() {
  const c = buildContext(dataset, builds, {});
  c.shop = shopData;
  return c;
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
// 默认每次用新 ctx（避免跨用例共享锚定状态）；需要验证状态连续性时显式传同一个 ctx 实例。
function shopFor(options = {}, ctxInstance = null, nowMs = 3_000_000) {
  const snap = normalizeLiveSnapshot(rawSnapshot(options), ctxInstance || freshCtx(), { mode: 'live', nowMs });
  return { snap, shop: snap.shop };
}
const pathIds = shop => shop.build_path.map(p => p.id);
const nextId = shop => (shop.next_recommended_buy ? shop.next_recommended_buy.item_id : null);
const JINX_PATH = ['2523', '3085', '3031'];
const REST = ['picks', 'lane', 'starter', 'deviation', 'nextTarget', 'secondTarget', 'gold', 'goldText', 'canPurchaseAdvice', 'situation', 'ranked'];

// 1) 大件分类口径：鞋子 / 小件组件 / 轻语组件 / 耀光 / 星界据守都不算大件；成装大件算。
{
  for (const [id, label] of [['1001', '草鞋'], ['3006', '狂战士胫甲'], ['1036', '长剑'], ['1037', '十字镐'], ['3035', '最后的轻语组件（有升级路线）'], ['3057', '耀光'], ['3869', '星界据守']]) {
    eq(isNonBootLegendary(id, shopData), false, `${label}（${id}）不计入非鞋大件`);
  }
  for (const id of ['2523', '3085', '3031', '3036', '3026', '3072', '3153']) {
    eq(isNonBootLegendary(id, shopData), true, `${shopData.items[id]?.name || id}（${id}）计入非鞋大件`);
  }
  eq(isBootItem('3006', shopData), true && isBootItem('1001', shopData), true, '鞋子判定：草鞋与成装鞋均为鞋子');
  eq(legendaryIdsOfSet([3006, 2523, 1036, 3085, 3031], shopData), ['2523', '3085', '3031'], 'OP.GG 单套含鞋子与小件时只提取非鞋大件并保持原顺序');
}

// 2) 默认静态回退：只显示 3 件未出大件成装；0 金下一件就是首件大件整件（不再推 350 金长剑组件）。
{
  const { shop } = shopFor({});
  ok(shop.available === true, '标准对局返回可用推荐');
  eq(shop.championName, '金克丝', '推荐带英雄名');
  eq(shop.currentGold, 0, '当前金币透传');
  eq(shop.routeMode, 'big-only', 'routeMode 标记 big-only');
  eq(pathIds(shop), JINX_PATH, '静态回退路线 = 海克斯镜片 C44 → 卢安娜的飓风 → 无尽之刃');
  eq(shop.build_path.map(p => [p.name, p.price, p.owned]), [
    ['海克斯镜片 C44', 2800, false], ['卢安娜的飓风', 2650, false], ['无尽之刃', 3500, false],
  ], '路线只含未出大件（owned 全为 false）及名称/价格');
  ok(shop.build_path.every(p => String(p.icon).startsWith('/assets/build-icons/items/') && fs.existsSync(new URL('.' + p.icon, publicRoot))), '路线每项都有真实存在的装备图标');
  const next = shop.next_recommended_buy;
  eq([next.item_id, next.item_name, next.gold_needed, next.is_completed_item], ['2523', '海克斯镜片 C44', 2800, true], '0 金下一件是海克斯镜片 C44 整件（gold_needed=2800，不再推长剑）');
  ok(next.price === 2800 && next.remaining_cost === 2800 && next.owned_value === 0 && next.icon === '/assets/build-icons/items/2523.png', '下一件带整件价格、抵扣后剩余价与图标');
  eq([next.target_id, next.target_name], ['2523', '海克斯镜片 C44'], '下一件指向当前核心目标大件');
  eq([shop.target.id, shop.target.name, shop.target.price, shop.target.remaining, shop.target.ownedValue], ['2523', '海克斯镜片 C44', 2800, 2800, 0], 'target 汇总当前核心目标与抵扣后缺口');
  eq(shop.target.missing.map(m => [m.id, m.price]), [['1037', 875], ['6670', 1300], ['1036', 350]], 'target.missing 仅作数据明细保留（界面不展示小件）');
  ok(!String(shop.note || '').includes('核心出装已完成'), 'note 不使用「核心出装已完成」占位文案');
  ok(REST.every(k => !(k in shop)), 'shop 不再携带 situation/ranked/picks/lane/starter 等旧字段');
}

// 3) 只推大件整件：金币不够也只给整件目标与差额，绝不推荐任何小件组件。
{
  eq([nextId(shopFor({ gold: 349 }).shop), shopFor({ gold: 349 }).shop.next_recommended_buy.gold_needed], ['2523', 2451], '349 金：下一件仍是大件海克斯镜片，还差 2451 金（不买长剑）');
  eq([nextId(shopFor({ gold: 350 }).shop), shopFor({ gold: 350 }).shop.next_recommended_buy.gold_needed], ['2523', 2450], '350 金：仍指向海克斯镜片整件而非长剑组件');
  eq([nextId(shopFor({ gold: 1300 }).shop), shopFor({ gold: 1300 }).shop.next_recommended_buy.gold_needed], ['2523', 1500], '1300 金：仍指向海克斯镜片整件而非正午箭袋组件');
  eq(nextId(shopFor({ gold: 2799 }).shop), '2523', '2799 金（离整件差 1 金）：仍推整件海克斯镜片');
  const rich = shopFor({ gold: 2800 }).shop;
  eq([rich.next_recommended_buy.item_id, rich.next_recommended_buy.gold_needed, rich.next_recommended_buy.is_completed_item], ['2523', 0, true], '2800 金：够合成整件海克斯镜片，gold_needed=0');
  for (const g of [0, 350, 875, 1300, 1500, 2700]) {
    const s = shopFor({ gold: g }).shop;
    ok(s.next_recommended_buy && isNonBootLegendary(s.next_recommended_buy.item_id, shopData), `金币 ${g} 时下一件推荐项本身是非鞋大件成装`);
  }
}

// 4) 小件组件只抵扣合成差额：不重选路线、不换顺序、不隐藏目标大件；重复组件按数量抵扣。
{
  const own1 = shopFor({ items: [{ itemID: 1037 }] }).shop; // 十字镐 875
  eq([own1.target.ownedValue, own1.target.remaining, nextId(own1), own1.next_recommended_buy.remaining_cost, own1.next_recommended_buy.gold_needed], [875, 1925, '2523', 1925, 1925], '已拥有十字镐：抵扣 875，剩余合成价 1925，下一件仍是海克斯镜片整件');
  eq(pathIds(own1), JINX_PATH, '买小件十字镐后路线三件全部保留、顺序不变（只买小件不隐藏大件目标）');
  const ready = shopFor({ items: [{ itemID: 1037 }], gold: 1925 }).shop;
  eq([nextId(ready), ready.next_recommended_buy.is_completed_item, ready.next_recommended_buy.gold_needed], ['2523', true, 0], '已有十字镐 + 1925 金：可合成海克斯镜片整件');
  const picked = shopFor({ items: [{ itemID: 6670 }], gold: 875 }).shop; // 正午箭袋 1300
  eq([picked.target.ownedValue, picked.target.remaining, nextId(picked), picked.next_recommended_buy.gold_needed], [1300, 1500, '2523', 625], '已拥有正午箭袋：抵扣 1300 后还差 1500（不再改成买 875 的十字镐）');
  const allParts = shopFor({ items: [{ itemID: 6670 }, { itemID: 1037 }, { itemID: 1036 }] }).shop;
  eq([allParts.target.ownedValue, allParts.target.remaining, allParts.target.missing.length, nextId(allParts), allParts.next_recommended_buy.gold_needed], [2525, 275, 0, '2523', 275], '组件全齐但 0 金：下一件仍是整件海克斯镜片，还差合成费 275');

  // 状态连续性：同一 ctx 下买/卖小件不触发重选（_reselected=false），只有非鞋大件集合变化才重选
  const shared = freshCtx();
  const s0 = shopFor({}, shared, 1000).shop;
  const sSmall = shopFor({ items: [{ itemID: 1037 }] }, shared, 2000).shop;
  const sSmall2 = shopFor({ items: [{ itemID: 1037 }, { itemID: 1036 }, { itemID: 3144 }] }, shared, 3000).shop;
  const sBack = shopFor({}, shared, 4000).shop;
  eq([s0.anchor?.index, sSmall.anchor?.index, sSmall2.anchor?.index, sBack.anchor?.index], [0, 0, 0, 0], '同一对局内连续买/卖小件锚定路线不变');
  eq([sSmall._reselected, sSmall2._reselected, sBack._reselected], [false, false, false], '只买/卖小件组件时 _reselected=false（未重选）');
  eq(pathIds(sSmall2), JINX_PATH, '买了多个小件后仍显示完整未出大件路线（未隐藏目标大件）');

  // 纯抵扣函数 computeItemProgression 的数学契约保持可用（供底层复用/兼容）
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
  eq([recompute.target.ownedValue, recompute.target.remaining], [1000, 2000], 'computeItemProgression 纯函数保留原抵扣数学口径');

  const customShop = { items: { 9001: { name: '双剑大件', gold: 3000, from: ['9002', '9002'] }, 9002: { name: '单剑', gold: 900, from: [] } } };
  const remDup = remainingBigCost('9001', new Map([['9002', 2]]), customShop);
  eq([remDup.ownedValue, remDup.remaining, remDup.missing.length], [1800, 1200, 0], 'remainingBigCost 对合成表重复列出的同一组件按实际拥有件数逐一抵扣（2 把剑抵 1800）');
  const remDupOne = remainingBigCost('9001', new Map([['9002', 1]]), customShop);
  eq([remDupOne.ownedValue, remDupOne.remaining], [900, 2100], '只有 1 把组件剑时只抵扣 1 次（900），另一把记入缺口');
}

// 5) 每买一件大件就把已出的从列表移除并刷新剩余顺序；核心 3 件齐或任意非鞋大件 ≥3 件关闭，卖掉掉回条件恢复。
{
  const first = shopFor({ items: [{ itemID: 2523 }] }).shop;
  eq([first.complete, pathIds(first), first.build_path.every(p => !p.owned)], [false, ['3085', '3031'], true], '已拥有海克斯镜片：首件从列表移除，只剩卢安娜 + 无尽');
  eq([nextId(first), first.next_recommended_buy.target_id, first.target.remaining], ['3085', '3085', 2650], '买完首件后下一件目标自动切到卢安娜的飓风整件');
  const second = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }] }).shop;
  eq([pathIds(second), nextId(second), second.complete], [['3031'], '3031', false], '买完第二件后只剩无尽之刃，未进入完成态');
  const full = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }, { itemID: 3031 }] }).shop;
  eq([full.complete, full.next_recommended_buy, nextId(full), pathIds(full), full.currentGold], [true, null, null, [], 0], '核心三件齐：complete=true、next=null、build_path 为空（界面完全隐藏）');
  ok(!String(full.note || '').includes('核心出装已完成'), '完成态 note 不再出现「核心出装已完成」占位文案');

  // ≥3 非鞋大件（哪怕不是当前路线三件）也关闭
  const offRoute3 = shopFor({ items: [{ itemID: 3026 }, { itemID: 3072 }, { itemID: 3153 }], gold: 5000 }).shop;
  eq([offRoute3.bigCount, offRoute3.complete, offRoute3.next_recommended_buy, pathIds(offRoute3).length >= 0], [3, true, null, true], '非鞋大件总数 ≥3（非本路线大件也算）直接关闭推荐');

  // 卖掉掉回条件内自动恢复（≥3 关闭 → 卖一件掉到 2 件 → 重新显示）
  const c = freshCtx();
  const s3 = shopFor({ items: [{ itemID: 3026 }, { itemID: 3072 }, { itemID: 3153 }] }, c, 1000).shop;
  const s2 = shopFor({ items: [{ itemID: 3072 }, { itemID: 3153 }] }, c, 2000).shop;
  eq([s3.complete, s2.complete, s2.available, pathIds(s2).length > 0], [true, false, true, true], '3 件非鞋大件关闭后，卖掉 1 件剩 2 件自动恢复推荐显示');
}

// 6) 鞋子（含草鞋、成装鞋）不计入大件数、不占推荐位、不改变核心路线与下一件。
{
  const boot = shopFor({ items: [{ itemID: 3006 }] }).shop;
  eq([boot.bigCount, pathIds(boot), nextId(boot), boot.complete], [0, JINX_PATH, '2523', false], '已拥有狂战士胫甲：不计入大件数，路线与下一件大件不变');
  const basicBoot = shopFor({ items: [{ itemID: 1001 }] }).shop;
  eq([basicBoot.bigCount, pathIds(basicBoot), nextId(basicBoot)], [0, JINX_PATH, '2523'], '只有草鞋：不计入大件，不推荐鞋');
  const boot2 = shopFor({ items: [{ itemID: 3006 }, { itemID: 2523 }], gold: 2650 }).shop;
  eq([boot2.bigCount, pathIds(boot2), nextId(boot2), boot2.next_recommended_buy.gold_needed], [1, ['3085', '3031'], '3085', 0], '已出鞋且买完首件大件：直接显示可合成第二件卢安娜（无鞋子位）');
  ok(shopFor({ items: [{ itemID: 3006 }, { itemID: 3006 }, { itemID: 3006 }] }).shop.complete === false, '即便背包有 3 双鞋也不会触发 ≥3 大件关闭');
}

// 7) 敌方护甲/位置/魔法伤害阵容不再改序（撤销属性权重）；无路线时安全降级。
{
  const base = shopFor({});
  for (const [label, options] of [['上路', { position: 'TOP' }], ['敌方全法', { enemies: MAGIC }], ['无位置信息', { position: '' }]]) {
    const { shop } = shopFor(options);
    eq([pathIds(shop), nextId(shop)], [pathIds(base.shop), nextId(base.shop)], `${label}：路线与下一件同默认（不做属性/位置权重改序）`);
  }
  const empty = buildShopAdvisor({ gold: 500, items: [] }, { championName: '测试英雄', build: { core: [] } }, shopData);
  ok(empty.available === false && Array.isArray(empty.build_path) && empty.build_path.length === 0 && empty.next_recommended_buy === null, '空核心路线：available false，无路线无下一件');
  eq([empty.routeEmpty, empty.complete, empty.note], [true, false, '该英雄暂无推荐出装路线。'], '空路线给出可解释提示');
  const noBuild = buildShopAdvisor({ gold: 0, items: [] }, { championName: '测试英雄', build: null }, shopData);
  ok(noBuild.available === false && noBuild.next_recommended_buy === null, 'build 缺失时安全降级');
  const raw = buildShopAdvisor({ gold: 0, items: [] }, { build: { core: { items: [{ id: '2523', name: '海克斯镜片 C44', gold: 2800 }, { id: '3085', name: '卢安娜的飓风', gold: 2650 }, { id: '3031', name: '无尽之刃', gold: 3500 }] } } }, shopData);
  eq(pathIds(raw), JINX_PATH, '兼容 loadout 原始 core.items 形状');
  const unknownItem = computeItemProgression({
    route: [{ id: '8888', name: '未知装备', gold: 3200 }], items: { 7777: { name: '未知组件', gold: 900, from: [] } }, owned: [], gold: 0,
  });
  eq([unknownItem.target.price, unknownItem.target.remaining, unknownItem.next_recommended_buy.item_id, unknownItem.next_recommended_buy.gold_needed], [3200, 3200, '8888', 3200], 'computeItemProgression 未知装备仍按路线价格兜底');
}

// 8) OP.GG 全量 15 套：按已出非鞋大件集合匹配锚定套 + 购买大件重选 / 小件不重选 / 锁锚定原顺序。
const JINX_15 = [
  { ids: [2523, 3085, 3031], pickRate: 0.391, play: 563 },
  { ids: [2523, 3085, 3036], pickRate: 0.1153, play: 166 },
  { ids: [3032, 3085, 3031], pickRate: 0.0611, play: 88 },
  { ids: [6672, 3085, 3031], pickRate: 0.0528, play: 76 },
  { ids: [2523, 3046, 3031], pickRate: 0.0493, play: 71 },
  { ids: [2523, 3085, 3033], pickRate: 0.0271, play: 39 },
  { ids: [3032, 3085, 3036], pickRate: 0.0264, play: 38 },
  { ids: [6672, 3046, 3031], pickRate: 0.0257, play: 37 },
  { ids: [6672, 3085, 3036], pickRate: 0.0208, play: 30 },
  { ids: [2523, 3031, 3085], pickRate: 0.016, play: 23 },
  { ids: [3032, 3031, 3036], pickRate: 0.0118, play: 17 },
  { ids: [2523, 3031, 3036], pickRate: 0.0111, play: 16 },
  { ids: [2523, 3046, 3036], pickRate: 0.0097, play: 14 },
  { ids: [3032, 3031, 3085], pickRate: 0.009, play: 13 },
  { ids: [6672, 3046, 2523], pickRate: 0.009, play: 13 },
];
{
  const entry15 = { ok: true, fetchedAt: 1798000000000, version: '16.24.1', region: 'global', tier: 'emerald_plus', source: 'network', stale: false, build: { championId: 222, position: 'ADC', core: JINX_15, boots: [], last: [] } };
  const st = {};
  const op = items => buildShopAdviceWithOpgg({ gold: 1000, items: items.map(id => ({ id: String(id), count: 1 })) }, null, shopData, { opggEntry: entry15, state: st, championName: '金克丝' });

  const a0 = op([]);
  eq([a0.anchor.index, a0.anchor.reason, pathIds(a0)], [0, 'first-set', ['2523', '3085', '3031']], '15 套在 0 已出大件时首套兜底（无重叠按 candidates[0]）');
  ok(a0.build_path.length === 3 && a0.build_path.every(p => p.owned === false) && a0.source.provider === 'opgg', 'OP.GG 路线只含未出大件且 source.provider=opgg');

  const aSmall = op([1037, 3144]);
  eq([pathIds(aSmall), aSmall.anchor.index, aSmall._reselected], [['2523', '3085', '3031'], 0, false], '买小件（十字镐+斥候弹弓）不重选、不换序、不隐藏未出大件');

  const aOff = op([1037, 3144, 3036]); // 买了路线外大件多米尼克
  eq([aOff.anchor.index, aOff.anchor.overlap, pathIds(aOff), aOff._reselected], [1, 1, ['2523', '3085'], true], '买了路线外大件多米尼克 → 重选到包含它的第 2 套（套内原序 2523→3085）');

  const aSmallOnRoute = op([1037, 3144, 3036, 1036]);
  eq([pathIds(aSmallOnRoute), aSmallOnRoute.anchor.index, aSmallOnRoute._reselected], [['2523', '3085'], 1, false], '偏离后再买小件：仍锁在已重选的锚定套上，不改序不重选');

  const aTwo = op([1036, 3036, 3085]); // 拥有 3036 + 3085
  eq([aTwo.anchor.index, aTwo.anchor.overlap, pathIds(aTwo), aTwo.anchor.ids], [1, 2, ['2523'], ['2523', '3085', '3036']], '拥有飓风+多米尼克：重叠 2 件优先于首选套（重叠 1 件），只显示剩余的 2523');
  eq(aTwo.next_recommended_buy && aTwo.next_recommended_buy.item_id, '2523', '下一件大件随剩余路线首件同步切换');

  // 直接以「已出大件集合重叠件数」验证 chooseAnchorSet 层级：重叠 2 > 重叠 1 > 选取率兜底
  const a3_6 = op([3036]); // 单出 3036 时 1 号套 pickRate 0.1153 高于 8 号套 0.0208
  eq([a3_6.anchor.index, a3_6.anchor.overlap], [1, 1], '同样只重叠 1 件时按套选取率从高到低决胜');
}

// 9) normalizeBuild 保留全量 15 套核心 + 30 条后续（供路线匹配，不再截断 3 套）。
{
  const coreItems = Array.from({ length: 20 }, (_, i) => ({ ids: [2523 + i], play: 100 - i, win: 50, pick_rate: 1 }));
  const lastItems = Array.from({ length: 35 }, (_, i) => ({ ids: [3000 + i], play: 50 - i, win: 25, pick_rate: 1 }));
  const norm = normalizeBuild({ summary: {}, core_items: coreItems, last_items: lastItems }, 222, 'ADC', { region: 'global', tier: 'emerald_plus' }, '16.24');
  eq([norm.core.length, norm.last.length], [15, 30], 'opgg.cjs normalizeBuild core 截取全量 15 套、last 扩展到 30 条');
}

// 10) OP.GG 缓存 force 刷新与后台节流刷新（不访问真实网络，使用 fake fetch / fake cache）。
{
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lol-opgg-force-'));
  try {
    let netCalls = 0;
    const payload = {
      meta: { version: '16.24' },
      data: {
        summary: { average_stats: { play: 1000, win_rate: 0.51, pick_rate: 0.1, ban_rate: 0.05 } },
        core_items: Array.from({ length: 15 }, (_, i) => ({ ids: [2523 + i, 3085, 3031], play: 100 - i, win: 52, pick_rate: 20 - i })),
        last_items: Array.from({ length: 30 }, (_, i) => ({ ids: [3000 + i], play: 50 - i, win: 26, pick_rate: 5 })),
      },
    };
    const fetchImpl = async () => ({ ok: true, status: 200, json: async () => payload });
    const cache = createOpggCache({
      dataDir: tmpDir,
      fetchImpl: async (url, init) => { netCalls += 1; return fetchImpl(url, init); },
      ttlMs: 24 * 60 * 60 * 1000,
    });
    const g1 = await cache.getBuild(222, 'adc');
    const g2 = await cache.getBuild(222, 'adc');
    const g3 = await cache.getBuild(222, 'adc', { force: true });
    eq([g1.ok, g1.build.core.length, g1.source], [true, 15, 'network'], '首次 getBuild 联网并拿到全量 15 套 core');
    eq(g2.source, 'cache', 'TTL 内普通 getBuild 命中缓存不联网');
    eq([g3.source, netCalls], ['network', 2], 'force:true 跳过 TTL 立即联网刷新（总联网次数 2）');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // 后台节流刷新：5 分钟窗口内只触发一次，且先返回（不阻塞本地推荐）
  let calls = 0;
  const optsSeen = [];
  let fakeNow = 10_000_000;
  const ctxR = {
    opggBuilds: new Map(),
    opggCache: {
      async getBuild(cid, role, opts) { calls += 1; optsSeen.push([cid, role, Boolean(opts?.force)]); return { ok: true, fetchedAt: fakeNow, build: { core: JINX_15, last: [] } }; },
    },
  };
  const r1 = refreshChampionRecommendation(ctxR, 222, 'adc', 5 * 60 * 1000, () => fakeNow);
  const r2 = refreshChampionRecommendation(ctxR, 222, 'adc', 5 * 60 * 1000, () => fakeNow);
  eq([r1, r2], [true, false], '5 分钟节流窗口内第二次刷新请求被拦截');
  await new Promise(r => setTimeout(r, 20));
  eq([calls, optsSeen[0], ctxR.opggBuilds.get('222:adc')?.build?.core?.length], [1, [222, 'adc', true], 15], '后台以 force:true 联网一次并异步写回 ctx.opggBuilds（15 套）');
  fakeNow += 6 * 60 * 1000;
  const r3 = refreshChampionRecommendation(ctxR, 222, 'adc', 5 * 60 * 1000, () => fakeNow);
  eq(r3, true, '超过 5 分钟节流窗口后允许再次后台刷新');
  await new Promise(r => setTimeout(r, 20));
  eq(calls, 2, '节流窗口过后第二次刷新实际执行联网');
}

// 11) normalizeLiveSnapshot 接入 & 前端三处静态接线 + 桌面壳商店开关事件流。
{
  const { snap } = shopFor({ gold: 2800 });
  eq([snap.rec.championName, snap.shop.currentGold, snap.shop.next_recommended_buy.item_id, snap.shop.next_recommended_buy.is_completed_item], ['金克丝', 2800, '2523', true], 'normalizeLiveSnapshot 输出新版大件 shop 结构');
  const { snap: zero } = shopFor({});
  eq([zero.shop.available, zero.shop.currentGold, zero.shop.next_recommended_buy.item_id, zero.shop.next_recommended_buy.gold_needed], [true, 0, '2523', 2800], '0 金快照：下一件为整件海克斯镜片（还差 2800 金）');

  const project = new URL('../', import.meta.url);
  const read = rel => fs.readFileSync(new URL(rel, project), 'utf8');
  const app = read('public/app.mjs');
  for (const needle of ['shop.build_path', 'shop-wallet-row', 'state.snapshot.shop?.build_path', 'state.snapshot.shop?.currentGold', 'shop-open:1', 'shop-open:0', 'showShopCard', 'let shopOpen = false', 'shopOpen && shop.available && !shop.complete', '未出大件路线']) {
    ok(app.includes(needle), `主窗口接入 ${needle}`);
  }
  ok(!app.includes('shop.picks') && !app.includes('secondTarget') && !app.includes('shop.starter') && !app.includes('核心出装已完成') && !app.includes('shop-prog-done') && !app.includes('shop.situation') && !app.includes('shop-prog-next') && !app.includes('shopNextHtml'), '主窗口装备推荐清除小件/next卡/局势提示/完成占位');
  const cardSlice = app.slice(app.indexOf('const showShopCard ='), app.indexOf('const marks ='));
  ok(cardSlice.includes('shopPathHtml') && !cardSlice.includes('<p class="note">') && !cardSlice.includes('shop-prog-note') && !cardSlice.includes('shop-prog-next'), '主窗口装备推荐卡只有标题/金币行/未出大件列表，没有 note 与额外卡片');

  const overlay = read('public/overlay.js');
  const tilesSlice = overlay.slice(overlay.indexOf('function shopTiles'), overlay.indexOf('/* ---------- Tab 经济对比'));
  ok(tilesSlice.includes("if (!shop.available || shop.complete) return '';") && tilesSlice.includes('shop.build_path') && tilesSlice.includes('.filter(it => it && !it.owned)') && tilesSlice.includes('shop-prog-path') && tilesSlice.includes('is-current'), '主浮层 shopTiles 只渲染未出大件图标且首件高亮');
  for (const bad of ['next_recommended_buy', '下一件购买', 'shop-prog-next', 'shop-owned-mark', 'is-owned', 'shop.situation', '敌方护甲估算', 'shop-prog-note', '核心出装已完成', 'overlay-size', 'shop-size']) {
    ok(!tilesSlice.includes(bad), `主浮层 shopTiles 不含 ${bad}`);
  }

  const shopWin = read('public/shop.js');
  for (const needle of ['shop.build_path', 'shop-prog-row', 'shop.complete', 'shop-open:1', 'shop-open:0', 'let shopOpen = false', 'shop-size:', 'shop-hidden', "addEventListener('message'", 'sendHeight(0)']) {
    ok(shopWin.includes(needle), `独立商店小窗接入 ${needle}`);
  }
  for (const bad of ['shop-prog-note', 'shopNote', 'next_recommended_buy', '下一件购买', 'shop-prog-next', 'shop-owned-mark', 'is-owned', '核心出装已完成', '✔', '○']) {
    ok(!shopWin.includes(bad), `独立商店小窗不含 ${bad}`);
  }

  const desktop = read('../desktop/src/LoLCoachDesktop.cs');
  ok(desktop.includes('private void SendShopState()') && desktop.includes('PostWebMessageAsString("shop-open:"'), '桌面宿主向主窗口同步商店开关状态');
  ok(/case "desktop-ready":\s*\n\s*SendHudState\([^\n]*\);\s*\n\s*SendShopState\(\);/.test(desktop) && desktop.includes('SendShopState();\n            GameOverlayForm hiding') && desktop.includes('SendShopState();\n                Log("overlay closed")'), 'desktop-ready / HideOverlay / OnOverlayClosed 都会补发商店状态');
  ok(desktop.includes('_shop.PostShopOpen(_shopOpen)') && desktop.includes('internal void PostShopOpen(bool shopOpen)') && desktop.includes('int h = preferred <= 0 ? 1'), '桌面壳向独立商店小窗转发 shop-open 且支持 shop-size:0 收起小窗');

  const css = read('public/styles.css');
  for (const needle of ['.shop-prog-row', '.shop-prog-row.is-current', '.shop-path-icon', '.shop-path-icon.is-current', '.shop-body.shop-hidden']) ok(css.includes(needle), `styles.css 含 ${needle}`);
  for (const bad of ['.shop-owned-mark', '.shop-prog-done', '.shop-prog-next']) ok(!css.includes(bad), `styles.css 已移除 ${bad}`);
  const hex = read('public/hextech.css');
  ok(hex.includes('v2.19 装备进度推荐') && !hex.includes('.shop-prog-next') && !hex.includes('.shop-prog-note'), 'hextech.css 保留主题注释且移除 next/note 样式');
  const engine = read('src/decision-engine.mjs');
  ok(engine.includes("from './item-progression.mjs'") && !engine.includes('build-engine/'), 'decision-engine 已切换到 item-progression 引擎且不依赖旧 build-engine');
  const oldFiles = ['src/build-engine/config.mjs', 'src/build-engine/knowledge.mjs', 'src/build-engine/archetypes.mjs', 'src/build-engine/scoring.mjs', 'src/build-engine/index.mjs'];
  ok(oldFiles.every(f => fs.existsSync(new URL(f, project))), '旧 build-engine 模块保持原样（未删除）');
}

// 12) 金币/装备提醒（_stateAdvice）与 nowPlan 同步只推大件，不再提醒购买单个小件。
{
  const { snap } = shopFor({ gold: 2800, gameTime: 600 });
  const coach = new CoachSession('live');
  coach._stateAdvice(snap, null, false);
  const alert = coach.feed.find(f => String(f.title).includes('可考虑回城更新'));
  ok(Boolean(alert) && alert.text.includes('下一件购买「海克斯镜片 C44」') && alert.text.includes('大件'), '够买大件整件时提醒合成「海克斯镜片 C44」');
  ok(coach.lastBuildSuggestion && coach.lastBuildSuggestion.item_id === '2523' && coach.lastBuildSuggestion.is_completed_item === true, 'lastBuildSuggestion 记录大件整件目标');

  const { snap: snap2 } = shopFor({ items: [{ itemID: 1037 }], gold: 1925, gameTime: 600 });
  const readyCoach = new CoachSession('live');
  readyCoach._stateAdvice(snap2, null, false);
  const readyAlert = readyCoach.feed.find(f => String(f.title).includes('可考虑回城更新'));
  ok(readyAlert && readyAlert.text.includes('下一件购买「海克斯镜片 C44」') && readyAlert.text.includes('抵扣'), '已有十字镐 + 1925 金时提醒合成整件（文案含抵扣说明，不推荐买小件）');

  const [idleBuy] = [shopFor({ gold: 1300, gameTime: 600 }).shop];
  eq([nextId(idleBuy), idleBuy.next_recommended_buy.gold_needed], ['2523', 1500], '1300 金不够整件：下一件仍是海克斯镜片，还差 1500');
  const idleCoach = new CoachSession('live');
  idleCoach._stateAdvice(shopFor({ gold: 1300, gameTime: 600 }).snap, null, false);
  ok(!idleCoach.feed.some(f => String(f.title).includes('身上 1300 金币：可考虑回城更新') || String(f.text).includes('下一件购买「长剑」')), '1300 金不再推送买长剑/正午箭袋等组件合成提醒');

  const poor = new CoachSession('live');
  poor._stateAdvice(shopFor({ gold: 200, gameTime: 600 }).snap, null, false);
  ok(!poor.feed.some(f => f.category === 'build'), '200 金（买不起整件且 <1300）：不推送金币/装备提醒');
  const quiet = new CoachSession('live');
  quiet._stateAdvice(shopFor({ gold: 0, gameTime: 600 }).snap, null, false);
  ok(!quiet.feed.some(f => f.category === 'build') && !quiet.lastBuildSuggestion, '0 金时不推送金币/装备提醒');
}

console.log(`\n${passed} PASS`);
