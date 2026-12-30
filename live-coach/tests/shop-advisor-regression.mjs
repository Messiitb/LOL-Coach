// 运行：runtime\node.exe live-coach\tests\shop-advisor-regression.mjs
// 出装推荐回归：按“对线英雄 + 敌方阵容 + 当前金币/已有组件”推算：第一件=下一件成装大件，第二件=鞋子（未拥有任何鞋子时）或已出鞋（含草鞋）后顺延的下一件推荐大件；每买一件大件重新计算后续路线；并附出门装参考。
// 用真实本机数据（champions/builds/shop）+ 脱敏 fixture 快照，不需要游戏客户端。
import fs from 'node:fs';
import { buildContext, normalizeLiveSnapshot, CoachSession } from '../src/coach-core.mjs';
import { buildShopAdvisor } from '../src/decision-engine.mjs';

const dataset = JSON.parse(fs.readFileSync(new URL('../public/assets/data/champions.json', import.meta.url), 'utf8'));
const builds = JSON.parse(fs.readFileSync(new URL('../public/assets/data/builds.json', import.meta.url), 'utf8'));
const shopData = JSON.parse(fs.readFileSync(new URL('../public/assets/data/shop.json', import.meta.url), 'utf8'));
const ctx = buildContext(dataset, builds, {});
ctx.shop = shopData;
const ITEMS = shopData.items;
const componentIds = new Set();
for (const it of Object.values(ITEMS)) for (const child of it.from ?? []) componentIds.add(String(child));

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
function ids(shop) { return shop.picks.map(p => String(p.id)); }
function isBigItem(id) {
  const it = ITEMS[String(id)];
  return Boolean(it) && it.purchasable !== false && Number(it.gold) >= 2000 && !componentIds.has(String(id));
}
function isFinishedBoot(id) {
  const it = ITEMS[String(id)];
  return Boolean(it) && it.purchasable !== false && Array.isArray(it.tags) && it.tags.includes('Boots') && String(id) !== '1001' && Number(it.gold) >= 800;
}

// 1) 默认下路：第一件按主流核心给成装大件，第二件固定给鞋子，并附出门装推荐。
{
  const { shop } = shopFor({});
  ok(shop.available === true && Array.isArray(shop.picks) && shop.picks.length === 2, '标准对局返回恰好两件推荐（大件 + 鞋子）');
  eq(shop.lane, {
    key: 'adc', label: '下路', known: true, source: 'position', names: ['凯特琳', '蕾欧娜'],
    opponents: [{ id: '51', name: '凯特琳' }, { id: '89', name: '蕾欧娜' }],
    traits: { sustain: [], tanky: ['蕾欧娜'], surge: ['蕾欧娜'], magic: [] },
    note: '对线英雄：凯特琳、蕾欧娜',
  }, '下路对线英雄取敌方下路凯特琳 + 辅助蕾欧娜，并标出对线特性');
  eq(ids(shop), ['2523', '3111'], '0 金无组件：下一件=海克斯镜片 C44，第二件=水银之靴（敌方 3 名硬控 → 阵容鞋优先）');
  const [first, second] = shop.picks;
  eq([first.rank, first.kindLabel, second.rank, second.kindLabel], ['next', '下一件大件', 'second', '第二件 · 鞋子'], '第一件标为下一件大件，第二件标为第二件 · 鞋子');
  ok(first.isBoot === false && second.isBoot === true, '第一件不是鞋，第二件标记 isBoot');
  ok(first.canAfford === false && first.remaining === 2800 && first.price === 2800, '0 金时下一件还差 2800 金');
  ok(first.goldText === '还差 2800 金（合成价 2800 金）', '下一件金币文案显示还差多少（实际 ' + first.goldText + '）');
  ok(second.goldText === '还差 1250 金（合成价 1250 金）', '第二件鞋子也按合成价显示还差多少（实际 ' + second.goldText + '）');
  ok(first.reason === '主流核心第 1 件' && second.reason === '敌方阵容应对 · 控制密集时', '两件都带简短推荐理由');
  ok(second.source === 'bootAlt' && second.sourceLabel === '阵容鞋' && second.label === '控制密集时', '控制密集时第二件选阵容鞋水银之靴');
  ok(shop.nextTarget === first && shop.secondTarget === second, 'nextTarget/secondTarget 与 picks[0]/picks[1] 一致（兼容旧字段）');
  ok(['available', 'gold', 'picks', 'nextTarget', 'secondTarget', 'lane', 'starter', 'canPurchaseAdvice', 'note'].every(k => k in shop), '返回字段包含两件推荐、出门装 starter 与简要说明');
  ok(!('deviation' in shop), '不再返回偏离推荐出装的提示字段');
  ok(!['suggestionsNow', 'buyableParts', 'missingParts', 'core', 'boots', 'adaptive', 'bootAlternatives', 'coreMissing', 'ownedCount', 'nowParts', 'parts', 'route'].some(k => k in shop), '不再返回散件/核心路线/多条建议等清单字段');
  ok(isBigItem(first.id) && isFinishedBoot(second.id), '第一件是 2000 金以上成装大件，第二件是成品鞋');
  ok(shop.picks.every(p => p.goldText && p.name && p.icon && p.reason), '每件推荐带图标、名称、金币文案、理由');
  eq(shop.starter.items.map(x => [String(x.id), x.count]), [['1086', 1], ['2003', 2]], '出门装推荐来自本局主流样本：多兰之弓 + 生命药水 ×2');
  ok(shop.starter.totalGold === 500 && shop.starter.text === '多兰之弓 + 生命药水 ×2', '出门装参考总价 500 金与文案正确');
  ok(shop.starter.items.every(x => x.name && x.icon && x.gold > 0), '出门装每项带名称、图标与单价');
}

// 2) 金币因子：够钱的大件优先（不盲从核心顺序），第二件仍是鞋子。
{
  const { shop } = shopFor({ gold: 2650 });
  eq(ids(shop), ['3085', '3111'], '金币 2650：下一件换成已买得起的卢安娜的飓风，第二件仍是鞋子');
  ok(shop.picks[0].canAfford === true && shop.picks[0].goldText === '现在够钱合成（花 2650 金）', '够钱时文案显示现在够钱合成及花费');
  ok(shop.picks[1].canAfford === false && shop.picks[1].goldText === '还差 1250 金（合成价 1250 金）', '第二件鞋子按买完下一件后的剩余金币计算差价');
  ok(shop.picks[0].score === 104 && shop.picks[1].score === 96, '金币加成参与评分（104 vs 96）');
  const cheap = shopFor({ gold: 1000 }).shop;
  eq(ids(cheap), ['2523', '3111'], '金币 1000 时仍按核心顺序给大件 + 鞋子');
  ok(cheap.picks[0].remaining === 2800 && cheap.picks[0].score === 87, '差得远时金币不改变首选');
}

// 3) 已有组件抵扣：合成价按现有组件扣减，金币按扣减后的差额判断够不够。
{
  const { shop } = shopFor({ gold: 2400, items: [{ itemID: 1038 }] });
  eq(ids(shop), ['3026', '3111'], '持有暴风大剑(1300) + 2400 金：下一件=守护天使（差 1900），第二件=水银之靴');
  ok(shop.picks[0].remaining === 1900 && shop.picks[0].canAfford === true && shop.picks[0].price === 3200, '已有组件抵扣后合成价 1900，2400 金够出');
  ok(shop.picks[0].goldText === '现在够钱合成（花 1900 金，已有组件抵 1300 金）', '金币文案写明组件抵扣（实际 ' + shop.picks[0].goldText + '）');
  ok(shop.picks[1].remaining === 1250 && shop.picks[1].canAfford === false && shop.picks[1].goldText === '还差 750 金（合成价 1250 金）', '买完下一件只剩 500 金时，第二件鞋子显示还差 750 金');
  ok(shop.picks[0].reason.includes('保命') || shop.picks[0].reason.includes('守护天使') || shop.picks[0].fit === 84, '守护天使理由来自对线蕾欧娜强开凶/敌方爆发');
}

// 4) 已拥有成品：不再推荐已出的大件；第二件固定在鞋子位。
{
  const { shop } = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }] });
  eq(ids(shop), ['3036', '3111'], '核心前两件已拥有+0金：下一件=多米尼克领主的致意，第二件=水银之靴');
  ok(shop.picks[0].source === 'adaptive' && shop.picks[1].source === 'bootAlt', '下一件来自敌方阵容/对线反制，第二件来自阵容鞋');
  ok(shop.picks[0].reason === '对线蕾欧娜偏肉，护甲穿透更划算', '下一件理由：对线蕾欧娜偏肉→护甲穿透');
  ok(shop.picks[1].reason.includes('控制密集'), '第二件理由：敌方多硬控→水银之靴');
  ok(shop.picks[0].canAfford === false && shop.picks[0].remaining === 3300, '下一件还买不起时仍给出攒钱目标');
}

// 5) 对线/阵容因子影响大件选择；第二件鞋子区分主流鞋与阵容鞋。
{
  const { shop } = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }], enemies: [['德莱厄斯', 'TOP'], ['李青', 'JUNGLE'], ['阿狸', 'MIDDLE'], ['凯特琳', 'BOTTOM'], ['索拉卡', 'UTILITY']] });
  eq(shop.lane.traits.sustain, ['索拉卡'], '对线索拉卡被识别为回复型英雄');
  eq(ids(shop), ['3031', '3111'], '核心前两件已拥有：下一件=无尽之刃，第二件=水银之靴（敌方仍多硬控）');
  ok(!shop.picks.some(p => p.id === '3033'), '对线反制大件让位给鞋子位后，第二件不再塞凡性的提醒');

  const { shop: magic } = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }], enemies: MAGIC });
  eq(magic.lane.traits.magic, ['吉格斯', '拉克丝'], '对线吉格斯+拉克丝被识别为法系伤害');
  eq(ids(magic), ['3031', '3006'], '核心前两件已拥有+双法系：下一件=无尽之刃，第二件=主流鞋狂战士胫甲');
  ok(magic.picks[1].source === 'boots' && magic.picks[1].reason === '本局主流鞋推荐', '没有高优先级阵容鞋时第二件给主流鞋');

  const { shop: allThree } = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }, { itemID: 3031 }], enemies: MAGIC });
  eq(ids(allThree), ['3156', '3006'], '核心三件已拥有：下一件=玛莫提乌斯之噬（魔抗），第二件=主流鞋');
  ok(allThree.picks[0].reason.includes('法术伤害') && allThree.picks[0].reason.includes('魔抗'), '玛莫提乌斯之噬理由引用对线法系（实际 ' + allThree.picks[0].reason + '）');
}

// 6) 已拥有任意鞋子（含草鞋 1001）：都不再推荐鞋子，第二件顺延为按当前路线重算出的下一件大件。
{
  const ownedBoot = shopFor({ items: [{ itemID: 3006 }] }).shop;
  eq(ids(ownedBoot), ['2523', '3085'], '已拥有狂战士胫甲：第二件顺延为卢安娜的飓风（下下件大件）');
  ok(ownedBoot.picks[1].isBoot === false && ownedBoot.picks[1].kindLabel === '下下件大件', '已出鞋时第二件恢复为下下件大件');
  eq(ownedBoot.picks[1].goldText, '参考价 2650 金', '顺延的大件第二件仍只显示参考价');
  eq(ids(shopFor({ items: [{ itemID: 3111 }] }).shop), ['2523', '3085'], '已拥有阵容鞋水银之靴：第二件也顺延为下一件大件');

  const basicBoot = shopFor({ items: [{ itemID: 1001 }], gold: 800 }).shop;
  eq(ids(basicBoot), ['2523', '3085'], '只有草鞋(1001)也视为已出鞋：不再推荐鞋子，第二件顺延为下一件推荐大件');
  ok(basicBoot.picks.every(p => p.isBoot === false && !p.kindLabel.includes('鞋')), '持有草鞋后两件推荐都不是鞋子');
  ok(basicBoot.picks[1].kindLabel === '下下件大件' && basicBoot.picks[1].goldText === '参考价 2650 金', '顺延的大件标为下下件大件，金币只显示参考价');
  ok(basicBoot.picks.every(p => !['1001', '3006', '3008', '3009', '3020', '3047', '3111', '3158'].includes(String(p.id))), '草鞋与所有成品鞋都不进推荐位');
  ok(basicBoot.note.includes('已拥有鞋子（含草鞋）') && !basicBoot.note.includes('第二件优先给鞋子'), '说明文案写明已拥有鞋子（含草鞋）后不再推荐鞋子');
}

// 7) 对线英雄按我方本局位置判定（与 BP 同口径）：其他位置只看同位置敌人。
{
  const top = shopFor({ position: 'TOP' }).shop;
  eq([top.lane.key, top.lane.label, top.lane.names], ['top', '上单', ['德莱厄斯']], '上单：对线英雄只取敌方上单德莱厄斯');
  const jgl = shopFor({ position: 'JUNGLE' }).shop;
  eq([jgl.lane.key, jgl.lane.label, jgl.lane.names], ['jungle', '打野', ['李青']], '打野：对线英雄只取敌方打野李青');
  const mid = shopFor({ position: 'MIDDLE' }).shop;
  eq([mid.lane.key, mid.lane.label, mid.lane.names], ['mid', '中单', ['阿狸']], '中单：对线英雄只取敌方中单阿狸');
  const sup = shopFor({ position: 'UTILITY' }).shop;
  eq([sup.lane.key, sup.lane.label, sup.lane.names], ['support', '辅助', ['凯特琳', '蕾欧娜']], '辅助：对线英雄取敌方下路凯特琳 + 辅助蕾欧娜');
  const topVsSustain = shopFor({ position: 'TOP', items: [{ itemID: 2523 }, { itemID: 3085 }], enemies: [['德莱厄斯', 'TOP'], ['李青', 'JUNGLE'], ['阿狸', 'MIDDLE'], ['凯特琳', 'BOTTOM'], ['索拉卡', 'UTILITY']] }).shop;
  ok(!topVsSustain.picks.some(p => p.id === '3033') && !topVsSustain.lane.traits.sustain.length, '上单时不拿敌方辅助索拉卡当对线回复来源');
}

// 8) 位置/对线英雄未公开时不猜：对线加成不启用，只按敌方阵容与金币推算。
{
  const unknown = shopFor({ position: '', items: [{ itemID: 2523 }, { itemID: 3085 }], enemies: [['德莱厄斯', 'TOP'], ['李青', 'JUNGLE'], ['阿狸', 'MIDDLE'], ['凯特琳', 'BOTTOM'], ['索拉卡', 'UTILITY']] }).shop;
  eq([unknown.lane.key, unknown.lane.known, unknown.lane.source, unknown.lane.names], ['', false, 'unknown', []], '我方位置未公开：对线英雄留空、不做推定');
  ok(unknown.lane.note.includes('我方位置未公开') && unknown.lane.note.includes('对线加成未启用'), '位置未知时文案明确说明对线加成未启用');
  eq(ids(unknown), ['3031', '3111'], '位置未知时不拿索拉卡触发重伤：下一件=无尽之刃，第二件=水银之靴');

  const noLaneEnemy = shopFor({ enemies: [['德莱厄斯', 'TOP'], ['盖伦', 'TOP'], ['李青', 'JUNGLE'], ['阿狸', 'MIDDLE'], ['奥莉安娜', 'MIDDLE']] }).shop;
  eq([noLaneEnemy.lane.known, noLaneEnemy.lane.names], [false, []], '下路位置已确认但敌方没有下路/辅助：不拿别路敌人凑对线');
  ok(noLaneEnemy.lane.note.includes('下路位置已确认，但对线英雄未公开'), '缺少同位置敌人时文案说明对线英雄未公开');
  eq(ids(noLaneEnemy), ['2523', '3006'], '对线英雄未公开时仍按主流核心 + 主流鞋推荐');

  const inferred = shopFor({ enemies: STD.map(([name]) => [name, '']) }).shop;
  eq([inferred.lane.source, inferred.lane.names], ['inferred', ['凯特琳', '蕾欧娜']], '我方下路已确认而敌方十人全无位置：按职业兜底为推定');
  ok(inferred.lane.note === '对线英雄按职业推定：凯特琳、蕾欧娜', '推定对线英雄在文案中标注“按职业推定”（实际 ' + inferred.lane.note + '）');
}

// 9) 无出装样本 / 装备栏已满（含鞋子也占格子）。
{
  const none = buildShopAdvisor({ gold: 500, items: [], name: '测试英雄' }, { build: null }, shopData);
  ok(none.available === false && none.picks.length === 0 && none.nextTarget === null && none.secondTarget === null && none.note.includes('暂时没有可用的排位出装样本'), '无排位样本：不硬凑推荐，返回说明');
  ok(none.lane && none.lane.known === false && none.starter && none.starter.items.length === 0, '未传对线信息时 lane 保持“未公开”，starter 为空结构');
  const owned = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }, { itemID: 3031 }, { itemID: 3036 }, { itemID: 3026 }, { itemID: 3072 }, { itemID: 3033 }, { itemID: 3139 }] }).shop;
  ok(owned.available === true && owned.picks.length === 0 && owned.note.includes('当前没有可推荐的大件'), '所有候选大件都已拥有：picks 为空并给出说明');
  const fullWithBoots = shopFor({ items: [{ itemID: 3006 }, { itemID: 3046 }, { itemID: 3094 }, { itemID: 3153 }, { itemID: 6676 }, { itemID: 1001 }] }).shop;
  ok(fullWithBoots.picks.length === 0 && fullWithBoots.note.includes('6 件装备栏已满'), '成品鞋与草鞋同样占装备栏：满 6 格不再推荐');
}

// 10) 真实数据口径：大件池都是 2000 金以上、可购买、不是子件；成品鞋单列且可识别。
{
  const bigIds = Object.entries(ITEMS).filter(([id, it]) => it.purchasable !== false && Number(it.gold) >= 2000 && !componentIds.has(id)).map(([id]) => id);
  ok(bigIds.length >= 80, `本机商店数据中可推荐的大件共 ${bigIds.length} 件`);
  ok(bigIds.every(id => !String(ITEMS[id].name).includes('鞋')), '2000 金以上的大件池里没有鞋');
  const bootIds = Object.entries(ITEMS).filter(([id]) => isFinishedBoot(id)).map(([id]) => id);
  ok(bootIds.length >= 6 && ['3006', '3008', '3009', '3020', '3047', '3111', '3158'].every(id => bootIds.includes(id)), '成品鞋池识别出狂战士/水银/铁板等成品鞋（不含草鞋）');
}

// 11) 金币提醒（_stateAdvice）与商店卡使用同一份 picks，第二件鞋子文案对应。
{
  const { snap } = shopFor({ gold: 2400, items: [{ itemID: 1038 }], gameTime: 600 });
  const coach = new CoachSession('live');
  coach._stateAdvice(snap, null, false);
  const alert = coach.feed.find(f => String(f.title).includes('可考虑回城更新'));
  ok(Boolean(alert), '金币够合成下一件大件时推送“可考虑回城更新”');
  ok(alert.text.includes('下一件大件「守护天使」合成价 1900 金') && alert.text.includes('第二件鞋子「水银之靴」'), '金币提醒文案引用 picks 的下一件大件与第二件鞋子（实际 ' + alert.text + '）');
  ok(coach.lastBuildSuggestion && coach.lastBuildSuggestion.name === '守护天使', 'lastBuildSuggestion 记录下一件大件');

  const idle = new CoachSession('live');
  idle._stateAdvice(shopFor({ gold: 1300, gameTime: 600 }).snap, null, false);
  ok(idle.feed.some(f => f.title === '金币别长期闲置'), '金币 1300 但离下一件还远：推送“金币别长期闲置”');
  const quiet = new CoachSession('live');
  quiet._stateAdvice(shopFor({ gold: 0, gameTime: 600 }).snap, null, false);
  ok(!quiet.feed.some(f => f.category === 'build') && !quiet.lastBuildSuggestion, '0 金时不推送金币/装备提醒');
}

// 12) 前端静态检查：主页/浮窗只渲染两件推荐（大件 + 鞋子），已删除偏离提示条，并展示出门装。
{
  const app = fs.readFileSync(new URL('../public/app.mjs', import.meta.url), 'utf8');
  const overlay = fs.readFileSync(new URL('../public/overlay.js', import.meta.url), 'utf8');
  const shopJs = fs.readFileSync(new URL('../public/shop.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  const liveApp = app.split('/* ---------- 赛前预案')[0];
  ok(!liveApp.includes('suggestionsNow') && !liveApp.includes('shop-advice-list') && !liveApp.includes('本局核心路线参考') && !liveApp.includes('adaptive-line') && !liveApp.includes('mini-items'), '实时对局面板不渲染多条建议/核心路线/散件组件');
  ok(!app.includes('shopDeviation') && !app.includes('shop.deviation') && !app.includes('已偏离推荐出装'), '主页已删除偏离推荐出装提示条');
  ok(!css.includes('.shop-deviation'), '样式已删除偏离推荐出装提示条');
  ok(app.includes('shop.picks') && app.includes('filter(Boolean).slice(0, 2)') && app.includes('下一件大件') && app.includes('第二件 · 鞋子') && app.includes('下下件大件'), '主页只取 picks 前两件，兼容下一件/第二件鞋子/下下件大件标签');
  ok(app.includes('shop.starter') && app.includes('出门装推荐') && app.includes('合计'), '主页展示出门装推荐与参考总价');
  ok(app.includes('shopLane') && app.includes('我方位置') && app.includes('对线英雄未公开'), '主页显示我方位置与对线英雄说明');
  ok(!overlay.includes('suggestionsNow') && overlay.includes('shop.picks') && overlay.includes('鞋子：') && overlay.includes('下下件：') && overlay.includes('item.isBoot') && overlay.includes('is-second'), '商店热键浮窗只渲染 picks 两件并区分鞋子/下下件');
  ok(!shopJs.includes('suggestionsNow') && shopJs.includes('shop.picks') && shopJs.includes('鞋子：') && shopJs.includes('下下件：') && shopJs.includes('item.isBoot') && shopJs.includes('is-second'), '独立商店窗只渲染 picks 两件并区分鞋子/下下件');
  ok(css.includes('.shop-lane') && css.includes('.shop-picks') && css.includes('.shop-pick.is-second') && css.includes('#livePanel .shop-pick') && css.includes('.shop-starter') && css.includes('#livePanel .shop-starter'), '样式包含推荐位、对线信息行与出门装，并适配 livePanel 主题');
  ok(app.includes('items?.map(i => [i.id, i.count])') && app.includes('shop?.picks?.map(p => [p.id, p.remaining, p.kindLabel, p.isBoot])'), '前端刷新签名跟踪完整装备列表与推荐列表，购买/合成大件后立即重绘');
  ok(app.includes('每买一件大件自动重算后续路线') && app.includes('已出鞋时第二件顺延为下一件推荐大件') && app.includes('未出鞋时第二件推荐鞋子'), '商店卡文案区分未出鞋/已出鞋并说明每买一件大件自动重算路线');
}

// 13) 未按推荐出装：仍按已有装备与敌方阵容内部重算并调整评分，但不再输出/显示偏离提示。
{
  const pd = shopFor({ items: [{ itemID: 3046 }] }).shop;
  ok(!('deviation' in pd), '出了幻影之舞：返回里不再有 deviation 字段');
  eq(ids(pd), ['2523', '3111'], '已有幻影之舞（暴击/攻速）：下一件=海克斯镜片 C44，第二件=水银之靴');

  const onPlan = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }] }).shop;
  ok(!('deviation' in onPlan), '按推荐路线出装：返回里同样没有 deviation 字段');

  const mixed = shopFor({ items: [{ itemID: 2523 }, { itemID: 3046 }] }).shop;
  eq(ids(mixed), ['3031', '3111'], '核心第一件 + 偏离出幻影之舞：下一件=无尽之刃，第二件=水银之靴');
  ok(mixed.picks[0].adjusted === true && mixed.picks[0].reason.includes('海克斯镜片 C44、幻影之舞') && mixed.picks[0].reason.includes('暴击'), '多件暴击装合并进无尽之刃理由（实际 ' + mixed.picks[0].reason + '）');
  ok(mixed.picks[0].score === 83 && mixed.picks[0].fit === 88, '偏离后重算的暴击加成进入评分与分值（83/88）');

  const five = shopFor({ items: [{ itemID: 2523 }, { itemID: 3085 }, { itemID: 3031 }, { itemID: 3036 }, { itemID: 3153 }] }).shop;
  eq(ids(five), ['3026', '3111'], '标准核心 + 偏离的破败 + 对线蕾欧娜：下一件=守护天使，第二件=水银之靴');
  ok(five.picks[0].source === 'adaptive' && five.picks[0].reason.includes('保命'), '偏离补位仍按敌方阵容/对线压力给守护天使');

  const fullOff = shopFor({ items: [{ itemID: 3046 }, { itemID: 3094 }, { itemID: 3153 }, { itemID: 6676 }, { itemID: 3124 }, { itemID: 3087 }] }).shop;
  ok(fullOff.picks.length === 0 && fullOff.note.includes('6 件装备栏已满') && !('deviation' in fullOff), '6 个装备栏都是偏离成装：不再硬塞推荐，提示已满且无偏离字段');

  const sustain = shopFor({ items: [{ itemID: 3036 }], enemies: [['德莱厄斯', 'TOP'], ['李青', 'JUNGLE'], ['阿狸', 'MIDDLE'], ['凯特琳', 'BOTTOM'], ['索拉卡', 'UTILITY']] }).shop;
  eq(ids(sustain), ['2523', '3111'], '已拥有护甲穿透大件且对线索拉卡：不重复堆第二件穿透，先补主流核心');
  ok(sustain.picks[0].adjusted === false && !('deviation' in sustain), '拥有完整参考路线内的穿甲件不算偏离，也不再叠穿透');
}

// 14) 每买一件大件后路线重算：连续模拟购买，推荐始终排除已拥有大件并推进到下一步；已出鞋（含草鞋）后两件都是大件。
{
  const owned = [{ itemID: 1001 }];
  const pickIds = list => list.map(p => String(p.id));
  const expectRoute = [
    ['2523', '3085'],
    ['3085', '3036'],
    ['3036', '3026'],
    ['3026', '3031'],
    ['3031', '3072'],
  ];
  const bootIds = ['1001', '3006', '3008', '3009', '3020', '3047', '3111', '3158'];
  let shop = shopFor({ items: owned, gold: 300 }).shop;
  eq(pickIds(shop.picks), expectRoute[0], '已有草鞋 + 300 金：初始路线=下一件 2523、再下一件 3085，不再出现鞋子');
  for (let step = 0; step < expectRoute.length; step++) {
    const before = pickIds(shop.picks);
    const first = shop.picks[0];
    ok(Boolean(first) && first.isBoot === false, `第 ${step + 1} 步：下一件推荐是大件（${first?.name}）`);
    owned.push({ itemID: Number(first.id) });
    shop = shopFor({ items: owned, gold: 300 }).shop;
    const after = pickIds(shop.picks);
    ok(after.every(id => !owned.some(o => String(o.itemID) === id)), `买下 ${first.id} 后：推荐不再包含已拥有的大件（实际 ${JSON.stringify(after)}）`);
    ok(after.every(id => !bootIds.includes(id)), `买下 ${first.id} 后：已出鞋不再推荐任何鞋子`);
    if (step < expectRoute.length - 1) {
      eq(after, expectRoute[step + 1], `买下 ${first.id} 后路线重算为 ${expectRoute[step + 1].join(' → ')}`);
      ok(JSON.stringify(after) !== JSON.stringify(before), `买下 ${first.id} 后推荐列表发生变化`);
    } else {
      ok(after.length === 0 && shop.note.includes('6 件装备栏已满'), '买满 5 件大件 + 草鞋（6 格）后返回空推荐并提示装备栏已满');
    }
  }

  // 未按主流出装（上一局真实出装：海妖杀手+幻影之舞+长剑×2+草鞋）也会按已有装备与局势重算，且不显示鞋子。
  const offBuild = shopFor({ items: [{ itemID: 6672 }, { itemID: 3046 }, { itemID: 1036 }, { itemID: 1036 }, { itemID: 1001 }], gold: 164 }).shop;
  eq(pickIds(offBuild.picks), ['2523', '3031'], '偏离出装且已出草鞋：路线按已有暴击/攻击特效重算为 2523 → 3031，第二件不再是鞋');
  ok(offBuild.picks.every(p => !p.isBoot), '偏离出装且已出草鞋：两件推荐都是大件');
  ok(offBuild.note.includes('每买一件大件都会重新计算后续路线'), '返回说明写明每买一件大件都会重新计算后续路线');
}

console.log(`SHOP_ADVISOR_REGRESSION ${passed} 项 PASS`);
