// 运行：node live-coach/tests/economy-estimate-regression.mjs
// 经济估算（v2.14）回归：配置集中、基础修正、工资装估算、公开事件增量、团队归属与去重、旧口径不变。
// 纯本地样例，不需要游戏客户端；所有数值都是脱敏 fixture，不代表真实对局。
import fs from 'node:fs';
import { buildContext, CoachSession } from '../src/coach-core.mjs';
import { buildLiveAssistant, LIVE_ECON_ESTIMATE } from '../src/live-assistant.mjs';
import {
  ECONOMY_ESTIMATE_CONFIG,
  baseGold,
  legacyBaseGold,
  buildEventEconomy,
  estimatePlayerEconomy,
  supportItemEconomy,
  junglePetEconomy,
} from '../src/economy-estimate.mjs';

const dataset = JSON.parse(fs.readFileSync(new URL('../public/assets/data/champions.json', import.meta.url), 'utf8'));
const builds = JSON.parse(fs.readFileSync(new URL('../public/assets/data/builds.json', import.meta.url), 'utf8'));
const ctx = buildContext(dataset, builds, {});

let passed = 0;
function ok(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
  console.log(`PASS ${message}`);
}
function eq(actual, expected, message) {
  ok(JSON.stringify(actual) === JSON.stringify(expected), `${message}（实际 ${JSON.stringify(actual)}）`);
}
function item(id, name, gold, count = 1) { return { id, name, gold, count, icon: '' }; }
function player(name, options = {}) {
  const { team = 'ORDER', championId = name, roles = [], position = '', items = [], scores = {} } = options;
  return {
    championId, name, team, position, isDead: false, respawnTimer: 0, portrait: '',
    champion: { name, roles },
    scores: { kills: 1, deaths: 0, assists: 0, cs: 10, wardScore: 0, ...scores },
    items, level: 5, hp: 900, hpMax: 1000, hpPct: 0.9, mana: 400, manaMax: 500, manaPct: 0.8, gold: 600,
  };
}
function snap(gameTime, own, allies = [], enemies = [], options = {}) {
  return {
    mode: 'live', isDemo: false, supported: true, error: null, nowMs: 2_000_000 + gameTime * 1000,
    gameTime, own, allies, enemies, events: options.events ?? [], rec: null, prep: null, _rawPlayers: [],
  };
}

const ownBase = () => player('金克丝', { championId: '222', roles: ['射手'], position: 'BOTTOM', items: [item('3031', '无尽之刃', 3400), item('3006', '狂战士胫甲', 1100)] });
const allyBase = () => [
  player('奥恩', { championId: '516', roles: ['坦克'], position: 'TOP', items: [item('1001', '抗魔斗篷样测试装', 1200)] }),
  player('嘉文四世', { championId: '59', roles: ['战士'], position: 'JUNGLE', items: [item('1002', '打野样测试装', 1600)] }),
  player('阿狸', { championId: '103', roles: ['法师'], position: 'MIDDLE', items: [item('1003', '中单样测试装', 2000)] }),
  player('璐璐', { championId: '117', roles: ['辅助'], position: 'UTILITY', items: [item('1004', '辅助样测试装', 2200)] }),
];
const enemyBase = () => [
  player('菲奥娜', { team: 'CHAOS', championId: '114', roles: ['战士'], position: 'TOP', items: [item('2003', '上单样测试装', 2500)] }),
  player('李青', { team: 'CHAOS', championId: '64', roles: ['战士'], position: 'JUNGLE', items: [item('2004', '打野样测试装', 2000)] }),
  player('辛德拉', { team: 'CHAOS', championId: '134', roles: ['法师'], position: 'MIDDLE', items: [item('2005', '中单样测试装', 2300)] }),
  player('凯特琳', { team: 'CHAOS', championId: '51', roles: ['射手'], position: 'BOTTOM', items: [item('2001', '射手样测试装', 3600)] }),
  player('蕾欧娜', { team: 'CHAOS', championId: '89', roles: ['坦克', '辅助'], position: 'UTILITY', items: [item('2002', '辅助样测试装', 1400)] }),
];

// 1) 配置对象：可集中调参、已冻结、对外暴露。
ok(Object.isFrozen(ECONOMY_ESTIMATE_CONFIG) && Object.isFrozen(ECONOMY_ESTIMATE_CONFIG.turretPlating), '估算系数集中在已冻结的配置对象');
ok(LIVE_ECON_ESTIMATE === ECONOMY_ESTIMATE_CONFIG, 'live-assistant 复用同一个配置对象');
ok(ECONOMY_ESTIMATE_CONFIG.jungleCSMultiplier === 3.9 && ECONOMY_ESTIMATE_CONFIG.turretPlating.goldPerPlate === 120
  && ECONOMY_ESTIMATE_CONFIG.firstTurretBonus === 300 && ECONOMY_ESTIMATE_CONFIG.firstBloodBonus === 100, '关键系数默认值符合 2026 赛季估算口径');

// 2) 基础公式：无事件时 = 旧公式 + 打野乘数修正。
const base = buildLiveAssistant(snap(600, ownBase(), allyBase(), enemyBase()), { ctx });
const baseEco = base.economy;
eq(baseEco.allyTotal, 11500, '装备参考值合计保持 11500');
eq(baseEco.enemyTotal, 11800, '敌方装备参考值合计保持 11800');
eq(baseEco.diff, -300, '装备参考值差保持 -300');
ok(baseEco.live.basis === 'public-cs-kda-time-event-estimate-v2', 'live.basis 升级为 v2 口径');
eq(baseEco.live.allyTotal, 11154, '无事件时我方实时经济估算 = 11154（打野位置按 3.9 倍修正）');
eq(baseEco.live.enemyTotal, 11154, '无事件时敌方实时经济估算 = 11154');
eq(baseEco.live.diff, 0, '无事件时双方持平');
eq(baseEco.rows.map(r => r.allyLiveValue), [2106, 2730, 2106, 2106, 2106], '五行实时估算：仅打野位置吃 3.9 倍补刀修正');
eq(baseEco.rows.map(r => r.allyBaseLiveValue), [2106, 2106, 2106, 2106, 2106], '旧公式对照值（未修正）保持不变');
eq(baseEco.rows[3].ally.exactItemGold, 4500, '下路我方装备参考值 exactItemGold = 4500');
eq(baseEco.rows[3].ally.estimatedTotalGold, 2106, '下路我方实时估算 estimatedTotalGold = 2106');
eq(baseEco.rows[3].ally.role, 'adc', '行内输出角色 role = adc');
eq(baseEco.rows[3].ally.positionSource, 'official', '官方 position 命中时标记 positionSource = official');
eq(baseEco.live.teamEventGold.ally, 0, '无事件时团队事件金币为 0');
eq(baseEco.live.teamEventGold.allyUnallocated, 0, '无事件时团队未分摊为 0');
eq(baseEco.live.bountyApproximate, false, '无击杀事件时 bountyApproximate = false');
ok(baseEco.live.estimateNotes.some(n => n.includes('炮车')), '输出包含补刀简化说明');
ok(baseEco.live.note.includes('不是官方总经济') && baseEco.live.note.includes('补刀×21.5') && baseEco.live.note.includes('赏金'), '实时经济口径说明包含估算/赏金近似提示');
eq(legacyBaseGold(ownBase(), 600), 2106, 'legacyBaseGold 旧公式值 = 2106');
eq(baseGold(allyBase()[1], 600, 'jgl').rounded, 2730, 'baseGold 打野角色乘数生效 = 2730');
ok(baseGold(allyBase()[1], 600, 'jgl').jungleCSMultiplier === 3.9, '打野角色的 breakdown 记录 jungleCSMultiplier = 3.9');
ok(baseGold(allyBase()[0], 600, 'top').jungleCSMultiplier === null, '非打野角色不记录打野乘数');
const twice = buildLiveAssistant(snap(600, ownBase(), allyBase(), enemyBase()), { ctx });
eq(twice.economy.live.allyTotal, baseEco.live.allyTotal, '同一快照重复计算幂等');

// 2b) 打野宠物与工资装检测（只做标注 / 估算）。
const jglPet = { ...allyBase()[1], items: [item('1101', '焰爪猫幼崽', 450)] };
ok(junglePetEconomy(jglPet).detected === true && junglePetEconomy(jglPet).note.includes('并入'), '打野宠物检测命中并说明已并入乘数');
ok(junglePetEconomy(ownBase()).detected === false, '普通装备不误判为打野宠物');

const supWithItem = player('璐璐', {
  championId: '117', roles: ['辅助'], position: 'UTILITY',
  items: [item('3869', '星界据守', 400), item('2055', '控制守卫', 0, 2)],
});
const supDirect = supportItemEconomy(supWithItem, 'sup', 600);
ok(supDirect.hasSupportItem && supDirect.applied && supDirect.hasQuestCompleteItem, '辅助工资装检测/生效/任务完成标记正确');
eq(supDirect.estimate, 432, '工资装估算 = 600 × 0.9 × 0.8 = 432');
eq(supDirect.wardDiscountGold, 80, '控制守卫折扣注释 = 2 × 40 = 80');
ok(supDirect.wardDiscountNote.includes('未计入'), '控制守卫折扣只作注释、不计入总额');
eq(supportItemEconomy(supWithItem, '', 600).applied, false, '角色不是 sup 时工资装估算不生效');
const notSupDirect = supportItemEconomy({ ...ownBase(), items: [item('3869', '星界据守', 400)] }, 'adc', 600);
ok(notSupDirect.hasSupportItem && !notSupDirect.applied && notSupDirect.estimate === 0, '非辅助持有工资装也不计入估算');

const supAllies = allyBase();
supAllies[3] = supWithItem;
const withSup = buildLiveAssistant(snap(600, ownBase(), supAllies, enemyBase()), { ctx });
eq(withSup.economy.rows[4].ally.estimatedGoldBreakdown.supportItemEstimate, 432, '辅助行 breakdown 含工资装估算 432');
eq(withSup.economy.rows[4].ally.estimatedGoldBreakdown.wardDiscountGold, 80, '辅助行 breakdown 含控制守卫折扣注释 80');
eq(withSup.economy.rows[4].ally.estimatedTotalGold, 2538, '辅助行估算总额 = 2106 + 432，不含守卫折扣');
eq(withSup.economy.rows[4].ally.exactItemGold, 400, '辅助行装备参考值只算可见装备价（400），与估算分离');
ok(withSup.economy.rows[4].ally.value === 400, '辅助行旧字段 value 仍为装备参考值');

// 2c) position 缺失时，推断出的打野/辅助角色同样应用修正并标注 inferred。
const noPos = p => ({ ...p, position: '' });
const inferredSupAllies = supAllies.map(noPos);
const inferred = buildLiveAssistant(snap(600, noPos(ownBase()), inferredSupAllies, enemyBase().map(noPos)), { ctx });
ok(inferred.economy.inferred === true, 'position 全缺时标记 economy.inferred = true');
ok(inferred.economy.rows.every(r => r.ally.positionSource === 'inferred' && r.enemy.positionSource === 'inferred'), 'position 全缺时每行标记 positionSource = inferred');
const inferredByRole = Object.fromEntries(inferred.economy.rows.map(r => [r.role, r]));
eq(inferredByRole.jgl.allyLiveValue, 2730, '推断为打野的行仍应用 3.9 倍补刀修正');
eq(inferredByRole.jgl.ally.estimatedGoldBreakdown.positionSource, 'inferred', '推断打野的 breakdown 标注 positionSource = inferred');
eq(inferredByRole.sup.ally.estimatedGoldBreakdown.supportItemApplied, true, '推断为辅助的行仍应用工资装估算');
eq(inferredByRole.sup.allyLiveValue, 2538, '推断辅助行估算 = 2106 + 432');
eq(inferredByRole.adc.allyLiveValue, 2106, '推断为下路的行只吃基础公式');

// 3) 公开事件增量：首杀、连杀赏金近似、防御塔镀层/一塔、内塔无镀层、衰减、14 分钟后无镀层、史诗野怪默认 0、去重。
const events = [
  { EventID: 1, EventName: 'ChampionKill', EventTime: 60, KillerName: '金克丝', VictimName: '凯特琳', Assisters: ['璐璐'] },
  { EventID: 1, EventName: 'ChampionKill', EventTime: 60, KillerName: '金克丝', VictimName: '凯特琳', Assisters: ['璐璐'] }, // 重复事件
  { EventID: 2, EventName: 'ChampionKill', EventTime: 120, KillerName: '金克丝', VictimName: '蕾欧娜' },
  { EventID: 3, EventName: 'ChampionKill', EventTime: 180, KillerName: '金克丝', VictimName: '李青' },
  { EventID: 4, EventName: 'ChampionKill', EventTime: 200, KillerName: '李青', VictimName: '金克丝' },
  { EventID: 10, EventName: 'ChampionKill', EventTime: 240, KillerName: '金克丝', VictimName: '菲奥娜' },
  { EventID: 5, EventName: 'TurretKilled', EventTime: 600, KillerName: '金克丝', TurretKilled: 'Turret_T2_L_03_A' },
  { EventID: 6, EventName: 'TurretKilled', EventTime: 700, KillerName: '阿狸', TurretKilled: 'Turret_T2_L_02_A' },
  { EventID: 7, EventName: 'TurretKilled', EventTime: 780, KillerName: '嘉文四世', TurretKilled: 'Turret_T2_M_03_A' },
  { EventID: 8, EventName: 'TurretKilled', EventTime: 900, KillerName: '奥恩', TurretKilled: 'Turret_T2_R_03_A' },
  { EventID: 9, EventName: 'DragonKill', EventTime: 300, KillerName: '嘉文四世', DragonType: 'Fire' },
];
const evSnap = snap(960, ownBase(), allyBase(), enemyBase(), { events });
const withEvents = buildLiveAssistant(evSnap, { ctx });
const evEco = withEvents.economy;
const rowByRole = Object.fromEntries(evEco.rows.map(r => [r.role, r]));
eq(rowByRole.adc.ally.eventGoldDelta, 1150, '我方 ADC 事件金币 = 首杀100 + 连杀赏金(0+150+300+0) + 镀层600 = 1150');
eq(rowByRole.adc.ally.estimatedTotalGold, 4012, '我方 ADC 估算总额 = 960s 基础2862 + 事件1150 = 4012');
eq(rowByRole.adc.ally.exactItemGold, 4500, '事件不改变 ADC 装备参考值 4500');
eq(rowByRole.adc.ally.estimatedGoldBreakdown.firstBloodGold, 100, '首个 ChampionKill 给击杀者 +100 首杀');
eq(rowByRole.adc.ally.estimatedGoldBreakdown.bountyGold, 450, '静态连杀赏金累计 = 150 + 300 = 450');
eq(rowByRole.adc.ally.estimatedGoldBreakdown.bountyApproximate, true, '无 bounty 字段时赏金标记为近似');
eq(rowByRole.adc.ally.estimatedGoldBreakdown.turretPlatingGold, 600, '10:00 外塔满层镀层 = 5 × 120 = 600 归因击杀者');
eq(rowByRole.adc.ally.estimatedGoldBreakdown.epicMonsterGold, 0, '史诗野怪默认未配置，不计入');
eq(rowByRole.jgl.ally.eventGoldDelta, 500, '打野事件金币 = 13:00 外塔衰减镀层 5 × 100 = 500');
eq(rowByRole.jgl.ally.estimatedTotalGold, 3486 + 500, '打野估算总额 = 960s 基础 3486 + 事件 500');
eq(rowByRole.mid.ally.eventGoldDelta, 0, '内塔（_02_）不计镀层：中单事件金币 0');
eq(rowByRole.top.ally.eventGoldDelta, 0, '14:00 窗口后的外塔击杀不计镀层：上单事件金币 0');
eq(rowByRole.sup.ally.eventGoldDelta, 0, '辅助无事件金币');
eq(evEco.rows.map(r => r.enemy.eventGoldDelta), [0, 0, 0, 0, 0], '敌方无事件金币（第一滴血/赏金均只看事件击杀者）');
eq(evEco.live.teamEventGold.ally, 1400, '团队事件金币 = 镀层600 + 衰减镀层500 + 一塔300 = 1400');
eq(evEco.live.teamEventGold.allyAttributedToPlayers, 1100, '归因到玩家的事件金币 = 600 + 500 = 1100');
eq(evEco.live.teamEventGold.allyUnallocated, 300, '未分摊的团队事件金币 = 一塔奖励 300');
eq(evEco.live.teamEventGold.allyDetail.length, 4, '团队详情记录 4 次 TurretKilled');
eq(evEco.live.teamEventGold.allyDetail[0].layers, 5, '外塔层数 5');
eq(evEco.live.teamEventGold.allyDetail[0].platingUnit, 120, '10:00 单层镀层 120（未衰减）');
eq(evEco.live.teamEventGold.allyDetail[0].firstTurret, true, '首次推塔标记 firstTurret');
eq(evEco.live.teamEventGold.allyDetail[0].firstTurretBonus, 300, '一塔奖励 300');
eq(evEco.live.teamEventGold.allyDetail[1].layers, 0, '内塔层数 0');
eq(evEco.live.teamEventGold.allyDetail[1].platingGold, 0, '内塔不产生镀层金币');
eq(evEco.live.teamEventGold.allyDetail[2].platingUnit, 100, '13:00 单层镀层衰减为 100');
eq(evEco.live.teamEventGold.allyDetail[2].platingGold, 500, '13:00 外塔镀层 = 5 × 100 = 500');
eq(evEco.live.teamEventGold.allyDetail[2].firstTurret, false, '第二座塔不再给一塔奖励');
eq(evEco.live.teamEventGold.allyDetail[3].platingGold, 0, '15:00 外塔超过 14 分钟窗口不计镀层');
eq(evEco.live.teamEventGold.enemy, 0, '敌方团队事件金币为 0');
eq(evEco.live.teamEventGold.enemyUnallocated, 0, '敌方未分摊事件金币为 0');
eq(evEco.live.bountyApproximate, true, '存在近似赏金时全局 bountyApproximate = true');
ok(evEco.live.estimateNotes.some(n => n.includes('赏金为近似值') && n.includes('团队经济差')), '输出包含动态赏金近似说明');
const sumRows = evEco.rows.reduce((sum, r) => sum + (r.ally?.estimatedTotalGold ?? 0), 0);
eq(evEco.live.allyTotal, sumRows + evEco.live.teamEventGold.allyUnallocated, '团队实时估算 = Σ玩家估算 + 未分摊团队事件金币（无双计）');
eq(evEco.live.allyTotal, 14934 + 1650 + 300, '960s 我方实时估算 = 基础14934 + 归因1650 + 未分摊300 = 16884');
eq(evEco.live.diff, 1950, '双方实时估算差 = +1950');
eq(evEco.allyTotal, 11500, '事件不改变我方装备参考值合计 11500');

// 事件乱序 / 重复处理应得到相同结果。
const reversed = buildLiveAssistant(snap(960, ownBase(), allyBase(), enemyBase(), { events: [...events].reverse() }), { ctx });
eq(reversed.economy.live.allyTotal, evEco.live.allyTotal, '事件逆序输入结果一致');
eq(reversed.economy.rows.map(r => r.ally.eventGoldDelta), evEco.rows.map(r => r.ally.eventGoldDelta), '事件逆序时逐人事件金币一致');

// 4) 显式 bounty 字段：优先于静态表；bountyIncludesBaseKill 配置可切换语义。
const explicitEvents = [{ EventID: 1, EventName: 'ChampionKill', EventTime: 100, KillerName: '金克丝', VictimName: '凯特琳', Bounty: 500 }];
const explicit = buildLiveAssistant(snap(600, ownBase(), allyBase(), enemyBase(), { events: explicitEvents }), { ctx });
const exAdc = explicit.economy.rows.find(r => r.role === 'adc').ally;
eq(exAdc.eventGoldDelta, 600, '显式 bounty 字段：首杀 100 + 额外赏金 500 = 600');
eq(exAdc.estimatedGoldBreakdown.bountyGold, 500, '显式 bounty 字段直接累加为赏金 500');
eq(exAdc.estimatedGoldBreakdown.bountyApproximate, false, '显式 bounty 字段时个人赏金不标近似');
eq(explicit.economy.live.bountyApproximate, false, '仅显式 bounty 事件时全局 bountyApproximate = false');
const entries = [
  { player: ownBase(), side: 'ally' }, ...allyBase().map(player => ({ player, side: 'ally' })),
  ...enemyBase().map(player => ({ player, side: 'enemy' })),
];
const totalBountyConfig = { ...ECONOMY_ESTIMATE_CONFIG, bountyIncludesBaseKill: true };
const totalBounty = buildEventEconomy({ events: explicitEvents, entries, ownTeam: 'ORDER', gameTime: 600, config: totalBountyConfig });
eq(totalBounty.byPlayer.get(entries[0].player).breakdown.bountyGold, 200, 'bountyIncludesBaseKill=true 时 bounty 视为总金币：500 - 300 = 200');
eq(totalBounty.byPlayer.get(entries[0].player).raw, 300, 'bountyIncludesBaseKill=true：首杀100 + 额外200 = 300');

// 5) 无击杀者时的团队均摊与余数留在未分摊。
const noKiller = [{ EventID: 1, EventName: 'TurretKilled', EventTime: 400, TurretKilled: 'Turret_T2_L_03_A' }];
const split = buildLiveAssistant(snap(600, ownBase(), allyBase(), enemyBase(), { events: noKiller }), { ctx });
eq(split.economy.rows.map(r => r.ally.eventGoldDelta), [120, 120, 120, 120, 120], '无击杀者的外塔镀层 600 均摊给 5 人各 120');
eq(split.economy.live.teamEventGold.allyAttributedToPlayers, 600, '均摊后归因到玩家 600');
eq(split.economy.live.teamEventGold.allyUnallocated, 300, '一塔奖励 300 留在未分摊');
eq(split.economy.live.teamEventGold.ally, 900, '团队事件金币 = 镀层600 + 一塔300 = 900');
eq(split.economy.rows.map(r => r.enemy.eventGoldDelta), [0, 0, 0, 0, 0], '无击杀者时不会把敌方塔金币错记给敌方');

// 6) 配置可集中调参：史诗野怪 / 防御塔基础金币默认 0，开启后自动计入 teamEventGold。
const customConfig = {
  ...ECONOMY_ESTIMATE_CONFIG,
  epicMonsterGold: { dragon: 1000, baron: 0, herald: 0 },
  turretBaseGold: { outer: 250, inner: 0, base: 0 },
};
const customEvents = [
  { EventID: 1, EventName: 'DragonKill', EventTime: 300, KillerName: '嘉文四世', DragonType: 'Fire' },
  { EventID: 2, EventName: 'TurretKilled', EventTime: 900, KillerName: '奥恩', TurretKilled: 'Turret_T2_R_03_A' },
];
const custom = buildEventEconomy({ events: customEvents, entries, ownTeam: 'ORDER', gameTime: 960, config: customConfig });
eq(custom.teams.ally.total, 1550, '自定义配置：史诗野怪1000 + 一塔300 + 外塔基础金币250（15:00 后无镀层）= 1550');
eq(custom.teams.ally.unallocated, 1550, '未归因的史诗野怪、一塔奖励与塔基础金币计入未分摊');
eq(custom.teams.ally.attributed, 0, '史诗野怪与塔基础金币不摊给个人');
eq(custom.epicGoldConfigured, true, '配置史诗野怪金币后 epicGoldConfigured = true');
const customPlayer = estimatePlayerEconomy(ownBase(), { gameTime: 960, role: 'adc', roleSource: 'official', eventsResult: custom, config: customConfig });
eq(customPlayer.eventGoldDelta, 0, '自定义团队事件金币不重复计入个人估算');
eq(customPlayer.estimatedTotalGold, 2862, '自定义配置不影响个人基础估算');
// 不传自定义配置时，默认系数仍然有效（未配置不计入）。
const defaultEpic = buildEventEconomy({ events: customEvents, entries, ownTeam: 'ORDER', gameTime: 960 });
eq(defaultEpic.teams.ally.total, 300, '默认配置下史诗野怪与塔基础金币均不计入，只保留已配置的一塔奖励 300（不编造数值）');
eq(defaultEpic.teams.ally.unallocated, 300, '默认配置下 15:00 后推外塔无镀层，仅未分摊一塔奖励 300');
ok(defaultEpic.notes.some(n => n.includes('尚未配置')), '默认配置提示塔基础金币/史诗野怪金币尚未配置');

// 7) 防御塔归属兜底：无击杀者时按「塔的守方取反」归属，而非把金币记给守方。
const enemyTurretKilledByNone = buildEventEconomy({
  events: [{ EventID: 1, EventName: 'TurretKilled', EventTime: 400, TurretKilled: 'Turret_T1_L_03_A' }],
  entries, ownTeam: 'ORDER', gameTime: 600,
});
eq(enemyTurretKilledByNone.teams.enemy.total, 900, '我方（T1）外塔被推时，镀层600+一塔300记给敌方团队');
eq(enemyTurretKilledByNone.teams.ally.total, 0, '被推方团队不获得事件金币');

// 8) 端到端接线：CoachSession.observe → publicState().assistant.economy 透出事件口径字段。
const coach = new CoachSession('live');
coach.observe(snap(960, ownBase(), allyBase(), enemyBase(), { events }));
const pubEco = coach.publicState(2_000_960_000).assistant.economy;
eq(pubEco.live.basis, 'public-cs-kda-time-event-estimate-v2', 'publicState 输出事件口径 basis');
eq(pubEco.live.allyTotal, 16884, 'publicState 的 assistant.economy.live.allyTotal 含事件增量（基础14934+1600+均摊120+未分摊300）');
ok(pubEco.rows.every(r => r.ally?.estimatedTotalGold != null && r.ally?.exactItemGold != null && r.ally?.estimatedGoldBreakdown), 'publicState 行内同时包含估算值与装备参考值');

console.log(`\n经济估算回归通过 ${passed} 项`);
