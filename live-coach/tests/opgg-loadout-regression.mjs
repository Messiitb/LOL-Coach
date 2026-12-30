// 运行：runtime\node.exe live-coach\tests\opgg-loadout-regression.mjs
// OP.GG 实时出装接入回归（不访问网络，全部使用脱敏 fixture）：
// ① OP.GG 归一化 build → 教练 rec（core/boots/starter/runes/spells/followUps/sample/notice）；
// ② OP.GG 出装 + 敌方护甲估算 → 商店推荐（候选池只来自 OP.GG，护甲压力时在候选池内提权护甲穿透成装）；
// ③ 预取编排（kick/ensure 去重）与 Live Client 自己英雄识别（国服本地化称号 + rawChampionName）；
// ④ 完整对局快照走 OP.GG 引擎，以及前端展示文案/完成态隐藏保持。
import fs from 'node:fs';
import { buildContext, normalizeLiveSnapshot } from '../src/coach-core.mjs';
import { buildShopAdvisor } from '../src/decision-engine.mjs';
import { buildItemProgression } from '../src/item-progression.mjs';
import {
  opggRecFromEntry, buildOpggRecommendation, kickChampionRecommendation,
  ensureChampionRecommendation, liveRecommendationKey,
  roleFromLivePosition, defaultRoleForChampion,
} from '../src/opgg-loadout.mjs';
import {
  itemArmorValue, estimateEnemyArmor, buildShopAdviceWithOpgg,
} from '../src/shop-recommendation.mjs';

const dataset = JSON.parse(fs.readFileSync(new URL('../public/assets/data/champions.json', import.meta.url), 'utf8'));
const builds = JSON.parse(fs.readFileSync(new URL('../public/assets/data/builds.json', import.meta.url), 'utf8'));
const shopData = JSON.parse(fs.readFileSync(new URL('../public/assets/data/shop.json', import.meta.url), 'utf8'));
const ctx = buildContext(dataset, builds, {});
ctx.shop = shopData;

let passed = 0;
function ok(condition, message) {
  if (!condition) throw new Error('FAIL: ' + message);
  passed += 1;
  console.log(`PASS ${message}`);
}
function eq(actual, expected, message) {
  ok(JSON.stringify(actual) === JSON.stringify(expected), `${message}（实际 ${JSON.stringify(actual)}）`);
}

const jinx = dataset.champions.find(c => String(c.id) === '222');
ok(Boolean(jinx), '夹具前提：champions.json 含 222 金克丝');
const garen = dataset.champions.find(c => String(c.id) === '86');
const leeSin = dataset.champions.find(c => String(c.id) === '64');

const FIXED_AT = Date.UTC(2026, 11, 30, 16, 0, 0);
function opggBuild(overrides = {}) {
  return {
    championId: 222, position: 'ADC', region: 'global', tier: 'emerald_plus', version: '16.24',
    stats: { play: 30000, winRate: 0.52, pickRate: 0.08, banRate: 0.01 },
    runes: [{ primaryStyleId: 8000, subStyleId: 8300, selectedPerkIds: [8008, 8009, 9103, 8017, 8313, 8321, 5005, 5008, 5011], play: 3000, winRate: 0.52, pickRate: 0.6 }],
    spells: [{ ids: [4, 7], play: 3000, winRate: 0.52, pickRate: 0.7 }],
    starter: [{ ids: [1055, 2003, 2003], play: 5000, winRate: 0.5, pickRate: 0.9 }],
    core: [
      { ids: [3031, 3085, 3036], play: 5000, winRate: 0.53, pickRate: 0.65 },
      { ids: [3031, 3085, 2523], play: 1000, winRate: 0.5, pickRate: 0.12 },
    ],
    boots: [{ ids: [3006], play: 9000, winRate: 0.52, pickRate: 0.93 }, { ids: [3008], play: 300, winRate: 0.5, pickRate: 0.04 }],
    last: [
      { ids: [3085], play: 900, winRate: 0.52, pickRate: 0.75 },
      { ids: [2523], play: 600, winRate: 0.51, pickRate: 0.5 },
      { ids: [3036], play: 500, winRate: 0.53, pickRate: 0.4 },
      { ids: [3508], play: 400, winRate: 0.5, pickRate: 0.25 },
    ],
    skills: {}, counters: {},
    ...overrides,
  };
}
function entry(buildOverrides = {}, entryOverrides = {}) {
  return {
    ok: true, fetchedAt: FIXED_AT, version: '16.24', region: 'global', tier: 'emerald_plus',
    championId: 222, role: 'adc', source: 'network', stale: false,
    build: opggBuild(buildOverrides), ...entryOverrides,
  };
}
const result = { myAdc: jinx };

// ---------- ① OP.GG build → rec ----------
{
  const rec = opggRecFromEntry(entry(), result, 'adc', builds);
  ok(Boolean(rec), 'opggRecFromEntry 正常返回 rec');
  eq(rec.build.engine, 'opgg', 'rec.build.engine 为 opgg');
  eq(rec.build.planId, 'opgg-adc', 'rec.build.planId 为 opgg-adc');
  eq(rec.build.core.items.map(i => i.id), ['3031', '3085', '3036'], '核心三件直接取 OP.GG 首选核心路线');
  eq(rec.build.core.items.map(i => i.name), ['无尽之刃', '卢安娜的飓风', '多米尼克领主的致意'], '核心装备名称来自本机 builds.json 元数据');
  eq(rec.build.core.play, 5000, '核心路线样本场次保留');
  eq(rec.build.boots.item?.id, '3006', '鞋子取 OP.GG 首选鞋');
  eq(rec.bootAlternatives.map(b => b.item.id), ['3008'], '备选鞋取 OP.GG boots[1..]');
  eq(rec.build.starter.items.map(i => i.id), ['1055', '2003', '2003'], '起手装来自 OP.GG starter[0] 并保留双红药（重复消耗品不去重）');
  eq(rec.build.followUps.map(f => f.item.id), ['2523', '3508'], '后续装取 OP.GG last 中不在核心路线的装备');
  ok(rec.build.followUps[0].label.includes('OP.GG 后续装'), '后续装标签标注 OP.GG 来源');
  eq(rec.runes.source, 'opgg', '符文来源为 OP.GG');
  eq(rec.runes.keystone?.id, 8008, '基石符文取 OP.GG 首选页第一枚');
  eq(rec.runes.primaryRunes.map(r => r.id), [8008, 8009, 9103, 8017], '主系 4 枚来自 selectedPerkIds[0..4]');
  eq(rec.runes.secondaryRunes.map(r => r.id), [8313, 8321], '副系 2 枚来自 selectedPerkIds[4..6]');
  eq(rec.runes.shards.map(s => String(s.id)), ['5005', '5008', '5011'], '属性碎片 3 枚来自 selectedPerkIds[6..9]');
  eq(rec.summonerSpells.source, 'opgg', '召唤师技能来源为 OP.GG');
  eq(rec.summonerSpells.list.map(s => s.id), ['4', '7'], '召唤师技能取 OP.GG 首选组合');
  eq(rec.sample.tone, 'good', '3 万场样本标记为 good');
  eq(rec.sample.label, '下路主流样本', '样本标签为下路主流样本');
  ok(rec.lowSample === false, '主流样本不标低样本');
  ok(rec.notice.includes('出装路线与符文来自 OP.GG') && rec.notice.includes('实时拉取'), 'notice 标注 OP.GG 来源与实时拉取');
  ok(rec.source.includes('OP.GG 公开接口'), 'source 字段标注 OP.GG 公开接口');
  ok(rec.build.reference.length === 3, 'reference 保留核心三件');
  ok(rec.build.core.items.every(i => typeof i.icon === 'string' && i.icon.includes('/assets/build-icons/items/')), '核心装备图标路径完整');

  const low = opggRecFromEntry(entry({ stats: { play: 50, winRate: 0.4 } }), result, 'adc', builds);
  eq(low.sample.tone, 'danger', '50 场样本标记 danger');
  eq(low.sample.label, '极小样本', '50 场样本标签为极小样本');
  ok(low.lowSample === true && String(low.warning).includes('样本量偏少'), '极小样本标记 lowSample 并给出提示');

  const mid = opggRecFromEntry(entry({ stats: { play: 500, winRate: 0.5 } }), result, 'adc', builds);
  eq(mid.sample.tone, 'warn', '500 场样本标记 warn');
  eq(opggRecFromEntry(entry(), result, 'adc', builds).build.starter.pickRate, 0.9, '起手装保留选取率');

  eq(opggRecFromEntry(entry({ core: [] }), result, 'adc', builds), null, 'OP.GG core 为空时返回 null');
  eq(opggRecFromEntry(entry(), null, 'adc', builds), null, '缺少 result.myAdc 时返回 null');
  eq(opggRecFromEntry(entry({ runes: [], spells: [] }), result, 'adc', builds).runes.source, 'static-fallback', 'OP.GG 符文缺失时回退静态快照符文页');
  eq(opggRecFromEntry(entry({ runes: [], spells: [] }), result, 'adc', builds).summonerSpells.source, 'static-fallback', 'OP.GG 技能缺失时回退静态快照技能');
}

// ---------- ② 预取编排与 Live Client 自己英雄识别 ----------
{
  const map = new Map([['222:adc', entry()]]);
  const ctxOk = { opggBuilds: map, builds };
  eq(buildOpggRecommendation(result, 'adc', ctxOk)?.build?.engine, 'opgg', 'buildOpggRecommendation 读取已就绪 OP.GG 出装');
  eq(buildOpggRecommendation({ myAdc: { id: '236' } }, 'adc', ctxOk), null, '未缓存英雄的 OP.GG 出装时返回 null（调用方回退静态快照）');
  eq(buildOpggRecommendation(result, 'adc', { builds }), null, 'ctx 无 opggBuilds 时返回 null');
  eq(buildOpggRecommendation(result, 'adc', { opggBuilds: new Map([['222:adc', entry({}, { ok: false })]]), builds }), null, 'entry.ok=false 时返回 null');

  const rec = buildOpggRecommendation(result, 'adc', ctxOk);
  eq(rec.build.core.items[0].id, '3031', 'buildOpggRecommendation 生成的核心路线与 opggRecFromEntry 一致');

  // kick/ensure 去重：同一 key 并发只拉一次
  let calls = 0;
  const fakeCache = { async getBuild(id, role) { calls += 1; ok(id === 222 && role === 'adc', 'opggCache.getBuild 入参为 (222, adc)'); await new Promise(r => setTimeout(r, 10)); return entry(); } };
  const ctxK = { opggBuilds: new Map(), opggPending: new Map(), opggCache: fakeCache, builds };
  kickChampionRecommendation(ctxK, 222, 'adc');
  kickChampionRecommendation(ctxK, 222, 'adc');
  const got = await ensureChampionRecommendation(ctxK, 222, 'adc', 500);
  eq(calls, 1, '同一英雄位置并发 kick/ensure 只触发一次 OP.GG 请求');
  ok(Boolean(got) && ctxK.opggBuilds.get('222:adc')?.ok === true, '预取完成后写入 ctx.opggBuilds["222:adc"]');
  eq(ctxK.opggPending.size, 0, '预取完成后清理 ctx.opggPending');
  await ensureChampionRecommendation(ctxK, 222, 'adc', 500);
  eq(calls, 1, '已就绪后 ensure 不再请求 OP.GG');
  kickChampionRecommendation(ctxK, 0, 'adc');
  kickChampionRecommendation(ctxK, -1, 'adc');
  eq(calls, 1, '非法英雄 id 不触发 OP.GG 请求');

  // 失败缓存不写入 opggBuilds，后续可重试
  const ctxFail = { opggBuilds: new Map(), opggPending: new Map(), opggCache: { async getBuild() { return { ok: false, error: 'HTTP 500' }; } }, builds };
  const failed = await ensureChampionRecommendation(ctxFail, 222, 'adc', 500);
  eq(failed?.ok, false, 'OP.GG 失败时 ensure 返回 ok=false');
  eq(ctxFail.opggBuilds.size, 0, 'OP.GG 失败结果不写入 opggBuilds');
  eq(ctxFail.opggPending.size, 0, 'OP.GG 失败后清理 pending');

  // Live Client 自己英雄识别：国服本地化称号 + rawChampionName
  const rawTitle = {
    activePlayer: { summonerName: '我', championName: '暴走萝莉' },
    allPlayers: [
      { summonerName: '我', championName: '暴走萝莉', rawChampionName: 'game_character_displayname_Jinx', team: 'ORDER', position: 'BOTTOM' },
      { summonerName: '友辅', championName: '蒸汽机器人', rawChampionName: 'game_character_displayname_Blitzcrank', team: 'ORDER', position: 'UTILITY' },
    ],
  };
  eq(liveRecommendationKey(rawTitle, ctx, 'adc'), { championId: 222, role: 'adc' }, '国服称号 + rawChampionName 正确解析自己英雄（金克丝 222）');
  const rawNames = {
    activePlayer: { summonerName: 'Faker#1234' },
    allPlayers: [
      { summonerName: 'Faker#1234', championName: '暴走萝莉', rawChampionName: 'game_character_displayname_Jinx', team: 'ORDER', position: 'BOTTOM' },
    ],
  };
  eq(liveRecommendationKey(rawNames, ctx, 'adc'), { championId: 222, role: 'adc' }, '仅召唤师名可用时也能匹配到十名英雄中的自己');
  const rawRawOnly = { activePlayer: { championName: '未知称号', rawChampionName: 'game_character_displayname_LeeSin' }, allPlayers: [{ championName: '未知称号', rawChampionName: 'game_character_displayname_LeeSin', team: 'ORDER' }] };
  eq(liveRecommendationKey(rawRawOnly, ctx, 'jungle'), { championId: 64, role: 'jungle' }, 'rawChampionName 可解析国际服英雄与位置参数');
  eq(liveRecommendationKey({ activePlayer: {}, allPlayers: [] }, ctx, 'adc'), null, '无自己英雄信息时返回 null');
  eq(liveRecommendationKey({ activePlayer: { summonerName: 'x' }, allPlayers: [{ summonerName: 'x', championName: '不存在的英雄', rawChampionName: 'game_character_displayname_Nope' }] }, ctx, 'adc'), null, '未知英雄返回 null');

  // 位置 → 角色：必须按本局自己的真实位置取 OP.GG 出装，不能再把所有人硬编码成 ADC。
  eq(roleFromLivePosition('UTILITY'), 'support', 'LIVE 位置 UTILITY 映射为 support');
  eq(roleFromLivePosition('BOTTOM'), 'adc', 'LIVE 位置 BOTTOM 映射为 adc');
  eq(roleFromLivePosition('MIDDLE'), 'mid', 'LIVE 位置 MIDDLE 映射为 mid');
  eq(roleFromLivePosition('JUNGLE'), 'jungle', 'LIVE 位置 JUNGLE 映射为 jungle');
  eq(roleFromLivePosition('TOP'), 'top', 'LIVE 位置 TOP 映射为 top');
  eq(roleFromLivePosition(''), '', '未知位置返回空字符串');
  eq(defaultRoleForChampion(ctx, 412), 'support', '锤石无位置信息时按职业兜底为 support');
  eq(defaultRoleForChampion(ctx, 222), 'adc', '金克丝无位置信息时按职业兜底为 adc');
  const rawThreshSupport = {
    activePlayer: { summonerName: 'Messiitb#22541', championName: '魂锁典狱长' },
    allPlayers: [{ summonerName: 'Messiitb#22541', championName: '魂锁典狱长', rawChampionName: 'game_character_displayname_Thresh', team: 'CHAOS', position: 'UTILITY' }],
  };
  eq(liveRecommendationKey(rawThreshSupport, ctx), { championId: 412, role: 'support' }, '辅助锤石 UTILITY 位置解析为 support');
  const rawThreshNoPos = { activePlayer: { championName: '魂锁典狱长', rawChampionName: 'game_character_displayname_Thresh' }, allPlayers: [{ championName: '魂锁典狱长', rawChampionName: 'game_character_displayname_Thresh', team: 'CHAOS' }] };
  eq(liveRecommendationKey(rawThreshNoPos, ctx), { championId: 412, role: 'support' }, '无位置字段时按英雄职业给出 support');
  const rawJinxSupport = {
    activePlayer: { summonerName: '我', championName: '暴走萝莉' },
    allPlayers: [{ summonerName: '我', championName: '暴走萝莉', rawChampionName: 'game_character_displayname_Jinx', team: 'ORDER', position: 'UTILITY' }],
  };
  eq(liveRecommendationKey(rawJinxSupport, ctx), { championId: 222, role: 'support' }, '真实位置优先于英雄职业：辅助位金克丝按 support 取数据');
}

// ---------- ③ 敌方护甲估算与排序修正 ----------
const ddFake = {
  version: '16.24.1', complete: true,
  champions: {
    '86': { armor: 40, armorPerLevel: 5 },
    '64': { armor: 40, armorPerLevel: 4.5 },
  },
  items: {
    '3047': { name: '铁板靴', stats: { FlatArmorMod: 25 }, gold: { total: 1200 }, from: ['1001', '1029'] },
  },
};
const heavyEnemies = [
  { championId: '86', name: '盖伦', level: 18, items: [{ id: '3047', count: 1 }] },
  { championId: '64', name: '李青', level: 18, items: [{ id: '3047', count: 1 }] },
];
{
  eq(itemArmorValue('3047', ddFake, shopData), 25, 'itemArmorValue 优先读取 Data Dragon 结构化 FlatArmorMod');
  eq(itemArmorValue('3047', { items: {} }, shopData), 25, 'Data Dragon 缺失时从本机 shop.json 描述解析护甲值');
  eq(itemArmorValue('3047', { items: { '3047': { stats: { FlatArmorMod: 0 }, description: '999 护甲' } } }, shopData), 0, 'Data Dragon 明确 FlatArmorMod=0 时不回退文本解析');
  eq(itemArmorValue('X9', { items: { X9: { description: '40 护甲' } } }, {}), 40, '无 shop.json 元数据时从 Data Dragon 描述解析护甲');
  eq(itemArmorValue('X9', { items: { X9: { description: '35% 护甲穿透' } } }, {}), 0, '护甲穿透文本不会被误算成护甲');

  const est = estimateEnemyArmor(heavyEnemies, { ddragon: ddFake, shopData });
  eq(est.estimated, true, '敌方护甲可估算');
  eq(est.basis, 'ddragon', '估算基准标记 ddragon');
  eq(est.enemies.map(e => e.armor), [150, 142], '按 18 级基础护甲 + 可见装备护甲估算（盖伦 150 / 李青 142）');
  eq(est.enemies[0].baseArmor, 125, '盖伦基础护甲 40 + 5×17 = 125');
  eq(est.enemies[0].itemArmor, 25, '盖伦装备护甲 铁板靴 25');
  eq(est.enemies[0].armorItems, ['3047'], '记录提供护甲的装备 id');
  eq([est.average, est.max, est.highCount, est.knownCount], [146, 150, 2, 2], '均值 146 / 最高 150 / 高护甲 2 人 / 已知 2 人');
  eq(est.armorPressure, true, '均值≥90 或最高≥140 且至少 2 人时触发护甲压力');
  eq(est.boost, 48, '护甲压力提权值 = 30 + 10 + 8 = 48');

  const light = estimateEnemyArmor([{ championId: '86', name: '盖伦', level: 1, items: [] }], { ddragon: ddFake, shopData });
  eq([light.estimated, light.average, light.max, light.armorPressure, light.boost], [true, 40, 40, false, 0], '单人 1 级 40 护甲：可估算但不触发压力');
  const none = estimateEnemyArmor([], { ddragon: ddFake, shopData });
  eq([none.estimated, none.knownCount, none.armorPressure, none.boost], [false, 0, false, 0], '无敌人时不可估算、无提权');
  const unknown = estimateEnemyArmor([{ championId: '9999', name: '未知', level: 5, items: [] }], { ddragon: ddFake, shopData });
  eq([unknown.estimated, unknown.knownCount, unknown.enemies[0].armor], [false, 0, null], '英雄与装备均未知时该项 armor=null 且不计入已知人数');

  const ownLow = { gold: 500, items: [] };
  const adv = buildShopAdviceWithOpgg(ownLow, null, shopData, { opggEntry: entry(), enemies: heavyEnemies, ddragon: ddFake, championName: '金克丝' });
  equalAdviceCommon(adv);
  eq(adv.available, true, 'OP.GG 商店推荐 available=true');
  eq(adv.source.provider, 'opgg', 'source.provider 为 opgg');
  eq([adv.source.region, adv.source.tier, adv.source.version, adv.source.cache], ['global', 'emerald_plus', '16.24', 'network'], 'source 记录 region/tier/version/cache');
  eq(adv.source.fetchedAt, new Date(FIXED_AT).toISOString(), 'source.fetchedAt 为抓取时间 ISO');
  eq(adv.build_path.map(p => p.id), ['3036', '3031', '3085'], '护甲压力下路线把 OP.GG 候选池里的护甲穿透成装提到核心首位');
  eq(adv.situation.promoted, ['多米尼克领主的致意'], 'situation.promoted 记录被提前的护甲穿透成装');
  eq([adv.situation.averageArmor, adv.situation.maxArmor, adv.situation.armorPressure, adv.situation.boost], [146, 150, true, 48], 'situation 摘要数值与估算一致');
  eq(adv.situation.estimated, true, 'situation.estimated=true');
  eq(adv.ranked[0].itemId, '3036', '排名第一为提权后的护甲穿透成装');
  eq([adv.ranked[0].promoted, adv.ranked[0].score], [true, 148.5], '多米尼克领主的致意 promoted=true 且分数 100.5+48=148.5（含主路线第三件 -6）');
  ok(adv.ranked[0].reason.includes('提权护甲穿透装') && adv.ranked[0].reason.includes('均值 146'), '排名理由包含护甲均值与提权说明');
  ok(adv.ranked.every(r => r.category !== 'boots'), 'ranked 候选不含鞋子');
  eq(adv.ranked.map(r => r.itemId), ['3036', '3031', '3085', '2523', '3508'], 'ranked 只由 OP.GG 核心/后续装候选池组成');
  ok(adv.note.includes('敌方护甲估算：均值 146 / 最高 150'), 'note 包含敌方护甲估算均值与最高值');
  ok(adv.note.includes('已将 多米尼克领主的致意 提前'), 'note 说明已提前的护甲穿透成装');
  ok(adv.note.includes('数据源：OP.GG global/emerald_plus v16.24（实时拉取'), 'note 末尾标注 OP.GG 数据源、版本与缓存状态');
  eq(adv.next_recommended_buy?.target_id, '3036', '下一件购买目标为路线首件（多米尼克领主的致意）');
  ok(adv.next_recommended_buy && adv.next_recommended_buy.price > 0 && adv.next_recommended_buy.item_name, '下一件购买包含组件名称与价格');

  const advNoPressure = buildShopAdviceWithOpgg(ownLow, null, shopData, { opggEntry: entry(), enemies: [], ddragon: ddFake, championName: '金克丝' });
  eq(advNoPressure.build_path.map(p => p.id), ['3031', '3085', '3036'], '无护甲压力时按 OP.GG 基础分排序：无尽之刃(106.5) > 卢安娜(103.5) > 多米尼克(100.5)');
  eq(advNoPressure.ranked[0].itemId, '3031', '无护甲压力时排名第一为无尽之刃');
  eq(advNoPressure.situation.promoted, [], '无护甲压力时没有提权装备');
  eq(advNoPressure.situation.estimated, false, '无敌人时 situation.estimated=false');
  ok(!advNoPressure.note.includes('敌方护甲估算'), '不可估算时 note 不输出护甲估算');
  eq(advNoPressure.note.includes('数据源：OP.GG'), true, '无护甲估算时 note 仍标注数据源');

  const advLight = buildShopAdviceWithOpgg(ownLow, null, shopData, { opggEntry: entry(), enemies: [{ championId: '86', name: '盖伦', level: 1, items: [] }], ddragon: ddFake, championName: '金克丝' });
  eq(advLight.situation.armorPressure, false, '低护甲对局不触发压力');
  ok(advLight.note.includes('敌方护甲估算：均值 40 / 最高 40') && advLight.note.includes('暂未触发护甲穿透提前'), '可估算但未触发压力时 note 说明未提前');

  const owned = buildShopAdviceWithOpgg({ gold: 1200, items: [{ id: '3036', count: 1 }, { id: '3031', count: 1 }, { id: '3085', count: 1 }] }, null, shopData, { opggEntry: entry(), enemies: [], ddragon: ddFake });
  eq(owned.complete, true, '路线三件全部已拥有进入完成态');
  eq(owned.next_recommended_buy, null, '完成态不再给下一件购买');
  ok(owned.build_path.every(p => p.owned), '完成态路线每一件都标记已拥有');
  ok(owned.note.startsWith('核心出装已完成'), '完成态 note 以核心出装已完成开头');
  eq(owned.ranked.map(r => r.itemId), ['2523', '3508'], 'ranked 排除已拥有的装备');

  const partial = buildShopAdviceWithOpgg({ gold: 0, items: [{ id: '3085', count: 1 }] }, null, shopData, { opggEntry: entry(), enemies: [] });
  eq(partial.build_path[0].owned, false, '只拥有一件时路线首件未拥有');
  eq(partial.build_path.find(p => p.id === '3085')?.owned, true, '已拥有的卢安娜的飓风标记 owned');
  eq(partial.complete, false, '仅拥有一件不进入完成态');

  eq(buildShopAdviceWithOpgg(ownLow, null, shopData, { opggEntry: entry({ core: [] }) }), null, 'OP.GG core 为空时商店推荐返回 null 交给回退');
  eq(buildShopAdviceWithOpgg(ownLow, null, shopData, {}), null, '缺少 opggEntry 时返回 null 交给回退');
  eq(buildShopAdviceWithOpgg(ownLow, null, shopData, { opggEntry: entry({ core: [{ ids: [999999] }] }), enemies: [] }), null, 'OP.GG 核心全是本机未知装备时无可用候选返回 null');

  // decision-engine：有 opggEntry 走 OP.GG，否则回退 item-progression
  const wrapped = buildShopAdvisor(ownLow, null, shopData, { opggEntry: entry(), enemies: [], ddragon: ddFake });
  eq(wrapped.source?.provider, 'opgg', 'buildShopAdvisor 有 opggEntry 时走 OP.GG 商店推荐');
  const fallback = buildShopAdvisor(ownLow, null, shopData, {});
  const expectedFallback = buildItemProgression(ownLow, null, shopData);
  eq(fallback.source, undefined, 'buildShopAdvisor 无 opggEntry 时回退 item-progression（无 OP.GG source 字段）');
  eq(fallback.build_path.map(p => p.id), expectedFallback.build_path.map(p => p.id), '回退结果与 buildItemProgression 路线一致');
  const bad = buildShopAdvisor(ownLow, null, shopData, { opggEntry: { ok: true, build: { core: [] } } });
  eq(bad.build_path.map(p => p.id), expectedFallback.build_path.map(p => p.id), 'OP.GG 数据不可用（core 为空）时静默回退 item-progression');
}

function equalAdviceCommon(adv) {
  ok(Boolean(adv), 'buildShopAdviceWithOpgg 返回对象');
  ok(Array.isArray(adv.build_path) && adv.build_path.length === 3, '路线为 3 件装备');
  ok(adv.build_path.every(p => p.id && p.name && p.price > 0 && typeof p.owned === 'boolean'), '路线字段含 id/name/price/owned');
  ok(adv.next_recommended_buy && adv.next_recommended_buy.item_id && adv.next_recommended_buy.target_id, 'next_recommended_buy 结构与 Item Progression 兼容');
  ok(Array.isArray(adv.ranked) && adv.ranked.length > 0, 'ranked 候选列表非空');
  ok(adv.situation && typeof adv.situation.armorPressure === 'boolean', 'situation 对象存在');
  ok(typeof adv.championName === 'string' && adv.currentGold === 500, '保留 championName / currentGold 基础字段');
}

// ---------- ④ 完整对局快照走 OP.GG + 前端静态断言 ----------
{
  const ctx2 = buildContext(dataset, builds, {});
  ctx2.shop = shopData;
  ctx2.ddragon = ddFake;
  ctx2.opggBuilds = new Map([['222:adc', entry()]]);
  const enemies = [
    { summonerName: '敌上', championName: '德玛西亚之力', rawChampionName: 'game_character_displayname_Garen', team: 'CHAOS', position: 'TOP', level: 18, items: [{ itemID: 3047, count: 1 }] },
    { summonerName: '敌野', championName: '盲僧', rawChampionName: 'game_character_displayname_LeeSin', team: 'CHAOS', position: 'JUNGLE', level: 18, items: [{ itemID: 3047, count: 1 }] },
    { summonerName: '敌中', championName: '九尾妖狐', rawChampionName: 'game_character_displayname_Ahri', team: 'CHAOS', position: 'MIDDLE', level: 8, items: [] },
    { summonerName: '敌下', championName: '皮城女警', rawChampionName: 'game_character_displayname_Caitlyn', team: 'CHAOS', position: 'BOTTOM', level: 8, items: [] },
    { summonerName: '敌辅', championName: '魂锁典狱长', rawChampionName: 'game_character_displayname_Thresh', team: 'CHAOS', position: 'UTILITY', level: 8, items: [] },
  ];
  const raw = {
    gameData: { gameTime: 600, gameMode: 'CLASSIC', mapNumber: 11 },
    activePlayer: { summonerName: '我', championName: '金克丝', currentGold: 1300, level: 9, championStats: { maxHealth: 1300, currentHealth: 1200, maxMana: 800, mana: 500 }, items: [{ itemID: 1038, count: 1 }] },
    allPlayers: [
      { summonerName: '我', championName: '金克丝', rawChampionName: 'game_character_displayname_Jinx', team: 'ORDER', position: 'BOTTOM', level: 9, items: [{ itemID: 1038, count: 1 }] },
      { summonerName: '友辅', championName: '曙光女神', rawChampionName: 'game_character_displayname_Leona', team: 'ORDER', position: 'UTILITY', level: 7, items: [] },
      ...enemies,
    ],
    events: { Events: [] },
  };
  const snap = normalizeLiveSnapshot(raw, ctx2, { mode: 'live', nowMs: Date.now() });
  eq(snap.error, null, '完整对局快照无错误');
  eq(snap.own?.champion?.id, '222', '快照识别自己英雄为金克丝 222');
  eq(snap.rec?.build?.engine, 'opgg', '完整对局快照的 rec 使用 OP.GG 引擎');
  eq(snap.shop?.source?.provider, 'opgg', '完整对局快照的商店推荐来源为 OP.GG');
  eq(snap.shop?.build_path?.map(p => p.id), ['3036', '3031', '3085'], '完整对局快照中护甲压力把多米尼克领主的致意提到路线首位');
  eq(snap.shop?.situation?.armorPressure, true, '完整对局快照中敌方护甲压力生效');
  eq(snap.shop?.situation?.enemies?.length, 5, '完整对局快照估算 5 名敌人的护甲');
  ok(snap.shop?.note?.includes('敌方护甲估算'), '完整对局快照 note 包含敌方护甲估算');

  const ctxFallback = buildContext(dataset, builds, {});
  ctxFallback.shop = shopData;
  const snapFb = normalizeLiveSnapshot(raw, ctxFallback, { mode: 'live', nowMs: Date.now() });
  ok(snapFb.shop?.available === true && snapFb.shop?.source === undefined, '无 OP.GG 缓存时商店推荐回退静态 item-progression');
  ok(snapFb.rec?.build?.engine && snapFb.rec.build.engine !== 'opgg', '无 OP.GG 缓存时 rec 回退本地出装引擎');
}

// ---------- ⑤ 非 ADC 位置：辅助锤石必须拿 OP.GG SUPPORT 出装，而不是硬编码 ADC ----------
{
  const ctx3 = buildContext(dataset, builds, {});
  ctx3.shop = shopData;
  ctx3.ddragon = ddFake;
  ctx3.opggBuilds = new Map([
    ['412:support', entry({
      championId: 412, position: 'SUPPORT',
      stats: { play: 495764, winRate: 0.509977, pickRate: 0.130935, banRate: 0.109568 },
      core: [{ ids: [3190, 3109, 3050], play: 12000, winRate: 0.53, pickRate: 0.4 }],
      boots: [{ ids: [3009], play: 20000, winRate: 0.52, pickRate: 0.7 }],
      starter: [{ ids: [2003, 2003], play: 30000, winRate: 0.5, pickRate: 0.9 }],
    }, { championId: 412, role: 'support' })],
    ['412:adc', entry({
      championId: 412, position: 'ADC',
      core: [{ ids: [6676, 3031, 3094], play: 3000, winRate: 0.5, pickRate: 0.3 }],
      boots: [{ ids: [3006], play: 3000, winRate: 0.5, pickRate: 0.9 }],
      starter: [{ ids: [1055, 2003], play: 3000, winRate: 0.5, pickRate: 0.9 }],
    }, { championId: 412, role: 'adc' })],
  ]);
  const rawSupport = {
    gameData: { gameTime: 900, gameMode: 'CLASSIC', mapNumber: 11 },
    activePlayer: { summonerName: 'Messiitb#22541', championName: '锤石', currentGold: 1160, level: 14, championStats: { maxHealth: 3050, currentHealth: 0, maxMana: 806, mana: 610 }, items: [{ itemID: 3869, count: 1 }] },
    allPlayers: [
      { summonerName: 'Messiitb#22541', championName: '锤石', rawChampionName: 'game_character_displayname_Thresh', team: 'CHAOS', position: 'UTILITY', level: 14, items: [{ itemID: 3869, count: 1 }] },
      { summonerName: '友下', championName: '金克丝', rawChampionName: 'game_character_displayname_Jinx', team: 'CHAOS', position: 'BOTTOM', level: 12, items: [] },
      { summonerName: '敌下', championName: '皮城女警', rawChampionName: 'game_character_displayname_Caitlyn', team: 'ORDER', position: 'BOTTOM', level: 12, items: [] },
      { summonerName: '敌辅', championName: '曙光女神', rawChampionName: 'game_character_displayname_Leona', team: 'ORDER', position: 'UTILITY', level: 10, items: [] },
    ],
    events: { Events: [] },
  };
  const snapSupport = normalizeLiveSnapshot(rawSupport, ctx3, { mode: 'live', nowMs: Date.now() });
  eq(snapSupport.error, null, '辅助锤石快照无错误');
  eq(snapSupport.own?.champion?.id, '412', '快照识别自己英雄为锤石 412');
  eq(snapSupport.own?.position, 'UTILITY', '快照保留官方位置 UTILITY');
  eq(snapSupport.rec?.role, 'support', '辅助锤石 rec.role 为 support，不再硬编码 adc');
  eq(snapSupport.rec?.build?.planId, 'opgg-support', '辅助锤石 rec.build.planId 为 opgg-support');
  eq(snapSupport.rec?.build?.core?.map(i => i.id), ['3190', '3109', '3050'], '辅助锤石核心出装来自 OP.GG SUPPORT 路线');
  eq(snapSupport.shop?.source?.provider, 'opgg', '辅助锤石商店推荐来源为 OP.GG');
  eq(snapSupport.shop?.build_path?.map(p => p.id), ['3190', '3109', '3050'], '辅助锤石商店路线使用 SUPPORT 核心而非 ADC 路线');
  ok(!snapSupport.shop?.build_path?.some(p => ['6676', '3031', '3094'].includes(p.id)), '辅助锤石不会出现 ADC 专属装备');
  ok(!String(snapSupport.shop?.note ?? '').includes('收集者'), '辅助锤石 note 不再提示 ADC 装备收集者');
  eq(snapSupport.prep?.rec?.role, 'support', '辅助锤石赛前预案 rec.role 为 support');
  eq(snapSupport.shop?.situation?.enemies?.length, 2, '辅助锤石商店护甲估算覆盖 2 名敌方下路/辅助');
}

{
  const shopJs = fs.readFileSync(new URL('../public/shop.js', import.meta.url), 'utf8');
  const overlayJs = fs.readFileSync(new URL('../public/overlay.js', import.meta.url), 'utf8');
  const appJs = fs.readFileSync(new URL('../public/app.mjs', import.meta.url), 'utf8');
  ok(shopJs.includes('shop-prog-note') && shopJs.includes('shopNote'), '独立商店小窗展示 note（敌方护甲估算与数据源）');
  ok(shopJs.includes('if (shop.complete)') && shopJs.includes("setHtml('')"), '独立商店小窗核心出装完成后仍完全隐藏');
  ok(overlayJs.includes('敌方护甲估算') && overlayJs.includes('shop.situation'), '主浮层装备进度卡展示敌方护甲估算摘要');
  ok(overlayJs.includes('if (!shop.available || shop.complete) return') , '主浮层核心出装完成后仍不渲染装备进度');
  ok(appJs.includes('按 OP.GG 核心路线与当前金币计算') && appJs.includes('shop.situation.promoted'), '主窗口装备进度卡使用 OP.GG 文案并纳入局势签名');
  ok(appJs.includes('const showShopCard = shopOpen && shop.available && !shop.complete;'), '主窗口装备进度卡仍只在商店打开且未完成时显示');
  const decisionJs = fs.readFileSync(new URL('../src/decision-engine.mjs', import.meta.url), 'utf8');
  ok(decisionJs.includes('buildShopAdviceWithOpgg') && !decisionJs.includes('build-engine/'), 'decision-engine 接入 OP.GG 商店推荐且不依赖旧 build-engine');
  const serverJs = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  ok(serverJs.includes('createOpggCache') && serverJs.includes('createDdragonCache') && serverJs.includes('kickLiveRecommendation'), 'server 接入 OP.GG 预取与 Data Dragon 缓存');
  ok(serverJs.includes('ensureChampionRecommendation(ctx, ids[0], role, 4500)') && serverJs.includes('defaultRoleForChampion(ctx, ids[0])'), 'server /api/prep 按英雄职业或 role 参数预取 OP.GG 出装');
  ok(serverJs.includes('kickChampionRecommendation(ctx, key.championId, key.role)') && !serverJs.includes("liveRecommendationKey(raw, ctx, 'adc')"), 'server 实时预取使用真实位置角色');
}

console.log(`\n${passed} PASS`);
