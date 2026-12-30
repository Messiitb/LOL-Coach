// 运行：runtime\node.exe live-coach\tests\hexcoach-ingame-regression.mjs
// v1.16 回归：装备与真眼提醒、对局计时、Tab 经济对比的数据层。
// 纯本地样例，不需要游戏客户端；所有数值都是脱敏 fixture，不代表真实对局。
import fs from 'node:fs';
import { buildContext, normalizeLiveSnapshot, CoachSession } from '../src/coach-core.mjs';
import { buildLiveAssistant } from '../src/live-assistant.mjs';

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
  const { team = 'ORDER', championId = name, roles = [], position = '', isDead = false, respawnTimer = 0, items = [] } = options;
  return {
    championId, name, team, position, isDead, respawnTimer, portrait: '',
    champion: { name, roles },
    scores: { kills: 1, deaths: 0, assists: 0, cs: 10, wardScore: 0 },
    items, level: 5, hp: 900, hpMax: 1000, hpPct: 0.9, mana: 400, manaMax: 500, manaPct: 0.8, gold: 600,
  };
}
function snap(gameTime, own, allies = [], enemies = [], options = {}) {
  return {
    mode: 'live', isDemo: false, supported: true, error: null, nowMs: 2_000_000 + gameTime * 1000,
    gameTime, own, allies, enemies, events: options.events ?? [], rec: null, prep: null, _rawPlayers: [],
  };
}

// 五路都有官方 position 的 fixture。装备价值故意有领先/落后，便于核对每条路的 diff。
const own = player('金克丝', { championId: '222', roles: ['射手'], position: 'BOTTOM', items: [item('3031', '无尽之刃', 3400), item('3006', '狂战士胫甲', 1100)] });
const allyTop = player('奥恩', { championId: '516', roles: ['坦克'], position: 'TOP', items: [item('1001', '抗魔斗篷样测试装', 1200)] });
const allyJgl = player('嘉文四世', { championId: '59', roles: ['战士'], position: 'JUNGLE', items: [item('1002', '打野样测试装', 1600)] });
const allyMid = player('阿狸', { championId: '103', roles: ['法师'], position: 'MIDDLE', items: [item('1003', '中单样测试装', 2000)] });
const allySup = player('璐璐', { championId: '117', roles: ['辅助'], position: 'UTILITY', items: [item('1004', '辅助样测试装', 2200)] });
const enemyAdc = player('凯特琳', { team: 'CHAOS', championId: '51', roles: ['射手'], position: 'BOTTOM', items: [item('2001', '射手样测试装', 3600)] });
const enemySup = player('蕾欧娜', { team: 'CHAOS', championId: '89', roles: ['坦克', '辅助'], position: 'UTILITY', items: [item('2002', '辅助样测试装', 1400)] });
const enemyTop = player('菲奥娜', { team: 'CHAOS', championId: '114', roles: ['战士'], position: 'TOP', items: [item('2003', '上单样测试装', 2500)] });
const enemyJgl = player('李青', { team: 'CHAOS', championId: '64', roles: ['战士'], position: 'JUNGLE', items: [item('2004', '打野样测试装', 2000)] });
const enemyMid = player('辛德拉', { team: 'CHAOS', championId: '134', roles: ['法师'], position: 'MIDDLE', items: [item('2005', '中单样测试装', 2300)] });
const allies = [allyTop, allyJgl, allyMid, allySup];
const enemies = [enemyTop, enemyJgl, enemyMid, enemyAdc, enemySup];
const base = buildLiveAssistant(snap(600, own, allies, enemies), { ctx });

// 1) 装备金币对比：按位置五行相加、合计与差值正确。
ok(Boolean(base.economy), '局内助手包含 economy 字段');
eq(base.economy.allyTotal, 11500, '我方装备金币合计 = 11500');
eq(base.economy.enemyTotal, 11800, '敌方装备金币合计 = 11800');
eq(base.economy.diff, -300, '总装备金币差 = -300（敌方领先）');
eq(base.economy.rows.map(r => r.role), ['top', 'jgl', 'mid', 'adc', 'sup'], '五行顺序为上/野/中/下/辅');
eq(base.economy.rows.map(r => r.diff), [-1300, -400, -300, 900, 800], '五路装备金币差逐行正确');
eq(base.economy.rows[3].allyValue, 4500, '下路 row 我方价值 = 4500');
eq(base.economy.rows[3].enemyValue, 3600, '下路 row 敌方价值 = 3600');
eq(base.economy.rows[3].ally.isOwn, true, '下路 row 标记了 own');
eq(base.economy.inferred, false, '位置齐全时 economy 不推断');
eq(base.team.ally.itemValue, 11500, 'team ally 装备参考值与 economy 总和一致');

// 1b) 实时经济估算（v2.14）：区别于装备参考值，随补刀、KDA、时间变化。
// 600s 每个默认玩家都是 1 杀 0 助 10 刀 + 被动工资：500 + 215 + 300 + (600-65)×2.04 = 2106；
// 打野位置补刀按 3.9 倍野怪修正：500 + 838.5 + 300 + 1091.4 = 2730.
eq(base.economy.live.allyTotal, 11154, '实时经济估算：600s 默认五人合计 11154（含打野修正）');
eq(base.economy.live.enemyTotal, 11154, '实时经济估算：敌方五人合计 11154（含打野修正）');
eq(base.economy.live.diff, 0, '实时经济估算：默认双方持平');
eq(base.economy.rows.map(r => r.allyLiveValue), [2106, 2730, 2106, 2106, 2106], '实时经济估算：打野位置按 3.9 倍野怪修正，其余同一估算式');
ok(base.economy.live.note.includes('不是官方总经济') && base.economy.live.note.includes('补刀×21.5'), '实时经济明确标注估算口径，不冒充官方总经济');
// 原装备参考值口径保持不变。
ok(base.economy.allyTotal === 11500 && base.economy.live.allyTotal === 11154, '实时经济与装备参考值是两套独立字段');
const liveOwn = { ...own, scores: { ...own.scores, kills: 3, assists: 4, cs: 100 } };
const liveMore = buildLiveAssistant(snap(600, liveOwn, allies, enemies), { ctx });
eq(liveMore.economy.live.allyTotal, 14289, '实时经济随我方补刀/击杀/助攻变化：14289');
eq(liveMore.economy.live.diff, 3135, '实时经济差随我方数据变化：+3135');
eq(liveMore.economy.rows[3].allyLiveValue, 5241, '下路实时经济估算：5241');
ok(liveMore.economy.live.allyTotal !== liveMore.economy.allyTotal, '实时经济不再等于装备参考值总和');
const liveLate = buildLiveAssistant(snap(960, own, allies, enemies), { ctx });
eq(liveLate.economy.live.allyTotal, 14934, '15 分钟后被动工资提高：960s 五人合计 14934（含打野修正）');

// 2) position 全部缺失：仍可给出五行，并明确标记推断。
const noPos = p => ({ ...p, position: '' });
const inferred = buildLiveAssistant(snap(600, noPos(own), allies.map(noPos), enemies.map(noPos)), { ctx });
eq(inferred.economy.rows.length, 5, '位置缺失时 economy 仍输出五行');
ok(inferred.economy.inferred === true && inferred.economy.basisText.includes('推断'), '位置缺失时明确标记按职业推断');
eq(inferred.economy.allyTotal, 11500, '位置缺失时我方装备金币合计不变');
ok(inferred.economy.rows.every(r => r.ally && r.enemy), '位置缺失时五行都匹配到双方');

// 3) 对局计时：资源首条/击杀后、对线敌方回线（只在公开数据看到复活后按分路固定秒数估算）、全部召唤师技能报点。
const deadAdc = { ...enemyAdc, isDead: true, respawnTimer: 12 };
const deadTop = { ...enemyTop, isDead: true, respawnTimer: 8 };
const marks = [
  { id: 'm-flash-cait', kind: 'summoner', name: '闪现', championId: '51', championName: '凯特琳', remainingSec: 105, ready: false, icon: '' },
  { id: 'm-heal', kind: 'summoner', name: '治疗术', championId: '51', championName: '凯特琳', remainingSec: 100, ready: false, icon: '' },
  { id: 'm-flash-fiora', kind: 'summoner', name: '闪现', championId: '114', championName: '菲奥娜', remainingSec: 0, ready: true, icon: '' },
  { id: 'm-r', kind: 'ability', name: '大招', championId: '51', championName: '凯特琳', remainingSec: 60, ready: false, icon: '' },
];
const timed = buildLiveAssistant(snap(1000, own, allies, [deadTop, enemyJgl, enemyMid, deadAdc, enemySup]), {
  ctx, marks, timers: { dragonNextAt: 1030, dragonOwner: 'ORDER', dragonType: '云端亚龙', baronNextAt: 1360, baronOwner: 'CHAOS', dragonKills: 1, baronKills: 1 },
});
const res = Object.fromEntries(timed.timerBoard.resources.map(r => [r.key, r]));
ok(res.dragon && res.dragon.remainingSec === 30 && res.dragon.clockText === '00:30' && res.dragon.state === 'soon' && res.dragon.ownerText === '我方', '小龙 30 秒：soon + 我方 + 00:30');
ok(res.baron && res.baron.remainingSec === 360 && res.baron.clockText === '06:00' && res.baron.state === 'waiting' && res.baron.ownerText === '敌方', '男爵 360 秒：waiting + 敌方 + 06:00');
eq(timed.timerBoard.returns, [], '没有观察到对线敌人复活时不显示任何死亡倒计时/回线行');
ok(timed.dead.some(d => d.side === 'enemy' && d.name === '凯特琳' && d.laneOpponent === true) && !timed.dead.some(d => d.name === '菲奥娜'), '阵亡列表只列对线敌方（凯特琳），不列非对线的上单菲奥娜');
ok(timed.dead.filter(d => d.side === 'enemy').every(d => d.secondsLeft === undefined && d.returnLaneSec === undefined), '对线敌方阵亡条目不带任何倒计时秒数');
eq(timed.timerBoard.summoners.map(f => `${f.championName}:${f.name}`), ['凯特琳:闪现', '凯特琳:治疗术', '菲奥娜:闪现'], '双招计时包含所有已报点的召唤师技能，不只闪现，已转好排后');
eq(timed.timerBoard.summoners[0].clockText, '01:45', '未转好的闪现 105 秒显示 01:45');
eq(timed.timerBoard.summoners[0].icon, '/assets/build-icons/spells/4.png', '闪现计时图标缺省时按技能名补本地图标');
ok(timed.timerBoard.summoners[1].clockText === '01:40' && timed.timerBoard.summoners[1].icon === '/assets/build-icons/spells/7.png', '治疗术 100 秒同样计时并使用本地治疗图标');
ok(timed.timerBoard.summoners[2].ready && timed.timerBoard.summoners[2].clockText === '已转好', '已转好的召唤师技能显示「已转好」');
eq(timed.timerBoard.abilities.map(a => `${a.championName}:${a.name}`), ['凯特琳:大招'], '英雄技能报点也进入对局计时，不只双招');
ok(timed.timerBoard.abilities[0].remainingSec === 60 && timed.timerBoard.abilities[0].clockText === '01:00' && timed.timerBoard.abilities[0].ready === false, '英雄技能 60 秒报点显示 01:00 倒计时');
const overlaySource = fs.readFileSync(new URL('../public/overlay.js', import.meta.url), 'utf8');
const appSource = fs.readFileSync(new URL('../public/app.mjs', import.meta.url), 'utf8');
ok(overlaySource.includes('board.abilities') && overlaySource.includes('is-ability'), '游戏内悬浮层的对局计时渲染英雄技能报点');
ok(appSource.includes('tb.abilities') && appSource.includes('英雄技能'), '网页实战指挥的对局计时也渲染英雄技能报点');

// 3b) 首条资源从开局计时；回线只认「复活后」的 laneRespawns 记录：按记录+分路固定秒数算剩余，到 0 隐藏，阵亡期间有记录也不显示。
const firstSpawns = buildLiveAssistant(snap(20, own, allies, enemies), { ctx, timers: { dragonNextAt: 300, baronNextAt: 1200, dragonKills: 0, baronKills: 0 } });
const fsRes = Object.fromEntries(firstSpawns.timerBoard.resources.map(r => [r.key, r]));
ok(fsRes.dragon?.firstSpawn === true && fsRes.dragon.remainingSec === 280 && fsRes.dragon.clockText === '04:40' && firstSpawns.objectives.dragon.detail.includes('首条'), '首条小龙从开局 5:00 计时：20 秒时剩 04:40');
ok(fsRes.baron?.firstSpawn === true && fsRes.baron.remainingSec === 1180 && firstSpawns.objectives.baron.detail.includes('首条'), '首条男爵从开局 20:00 计时');
const laneRespawnTimers = {
  dragonNextAt: 1030, dragonKills: 1,
  enemyDeaths: [{ championId: '51', championName: '凯特琳', name: '凯特琳', portrait: '', level: 8, respawnSec: 31.2, respawnAt: 1030, gameTime: 1000 }],
  laneRespawns: {
    '51': { championId: '51', name: '凯特琳', portrait: '/p/cait.png', level: 8, respawnedAt: 1000, returnSec: 22 },
    '114': { championId: '114', name: '菲奥娜', portrait: '', level: 8, respawnedAt: 1000, returnSec: 22 },
  },
};
const levelTimed = buildLiveAssistant(snap(1010, own, allies, [deadTop, enemyJgl, enemyMid, enemyAdc, enemySup]), { ctx, marks: [], timers: laneRespawnTimers });
const levelReturns = levelTimed.timerBoard.returns;
ok(levelReturns.length === 1 && levelReturns[0].key === 'return:51' && levelReturns[0].name === '凯特琳', '回线只渲染对线敌人（凯特琳）的复活后估算；非对线的上单记录被忽略；enemyDeaths/level_at_death 不再进入对局计时');
ok(levelReturns[0]?.remainingSec === 10 && levelReturns[0]?.clockText === '00:10' && levelReturns[0]?.returnSec === 20 && levelReturns[0]?.laneKey === 'adc' && levelReturns[0]?.source === 'lane_return' && levelReturns[0]?.level === 8 && levelReturns[0]?.portrait === '/p/cait.png', '下路回线按分路显示 20 秒（22 秒校准减 2）：复活后 10 秒显示 00:10，带头像/等级/分路');
const returnDone = buildLiveAssistant(snap(1020, own, allies, [deadTop, enemyJgl, enemyMid, enemyAdc, enemySup]), { ctx, marks: [], timers: { laneRespawns: { '51': { championId: '51', name: '凯特琳', respawnedAt: 1000, returnSec: 22 } } } });
ok(returnDone.timerBoard.returns.length === 0, '回线估算走到 0 秒后整行隐藏');
const deadWithRecord = buildLiveAssistant(snap(1010, own, allies, [deadTop, enemyJgl, enemyMid, deadAdc, enemySup]), { ctx, marks: [], timers: laneRespawnTimers });
ok(deadWithRecord.timerBoard.returns.length === 0 && deadWithRecord.dead.some(d => d.name === '凯特琳' && d.secondsLeft === undefined), '对线敌人阵亡期间即使有旧记录也不显示死亡倒计时或回线秒数');

// 3c) CoachSession 真实事件流：开局即给出首条资源；ChampionKill 按死亡瞬间等级记录复活；DragonKill 改为下一只窗口。
const openingCoach = new CoachSession('live');
openingCoach.observe(snap(20, own, allies, enemies));
const openingState = openingCoach.publicState();
const openingRes = Object.fromEntries(openingState.assistant.timerBoard.resources.map(r => [r.key, r]));
ok(openingState.timers.dragonNextAt === 300 && openingState.timers.baronNextAt === 1200, 'CoachSession 初始资源窗口：小龙 5:00、男爵 20:00');
ok(openingRes.dragon?.firstSpawn === true && openingRes.dragon.remainingSec === 280 && openingRes.dragon.clockText === '04:40' && openingRes.baron?.firstSpawn === true && openingRes.baron.remainingSec === 1180, '开局 20 秒时 publicState.timerBoard 已给首条小龙/男爵倒计时');

const killCoach = new CoachSession('live');
const caitWithName = { ...enemyAdc, summonerName: '敌AD', level: 8 };
const killSnapshot = snap(600, own, allies, [enemyTop, enemyJgl, enemyMid, caitWithName, enemySup], {
  events: [{ EventID: 77, EventName: 'ChampionKill', EventTime: 600, KillerName: '我', VictimName: '敌AD' }],
});
killSnapshot._rawPlayers = [{ summonerName: '我', team: 'ORDER', championName: 'Jinx' }, { summonerName: '敌AD', team: 'CHAOS', championName: 'Caitlyn' }];
killCoach.observe(killSnapshot);
const deathRecord = killCoach.timers.enemyDeaths.find(d => d.championId === '51');
ok(deathRecord && deathRecord.level === 8 && deathRecord.respawnSec === 25 && deathRecord.respawnAt === 625, 'ChampionKill 时按死亡瞬间等级 8 + 游戏时间估算：25 秒复活，625 秒复活');
const killState = killCoach.publicState().assistant;
ok(killState.timerBoard.returns.length === 0 && killState.dead.every(d => d.side !== 'enemy' || d.secondsLeft === undefined), '即使有 ChampionKill 等级估算记录，未看到对线敌人复活前也不显示任何死亡倒计时/回线');

// 3d) CoachSession 状态机：阵亡→复活→递减→到 0 隐藏→再次阵亡清除→再次复活重新 22 秒。
const caitDead = { ...enemyAdc, isDead: true, respawnTimer: 12 };
const caitAlive = { ...enemyAdc, isDead: false, respawnTimer: 0 };
const laneCoach = new CoachSession('live');
laneCoach.observe(snap(600, own, allies, [enemyTop, enemyJgl, enemyMid, caitDead, enemySup]));
const deadPhase = laneCoach.publicState(2_000_600_000).assistant;
ok(deadPhase.timerBoard.returns.length === 0 && deadPhase.dead.some(d => d.side === 'enemy' && d.name === '凯特琳' && d.laneOpponent === true), '阵亡期间：只列对线敌方阵亡（无倒计时秒数），回线栏为空');
laneCoach.observe(snap(625, own, allies, [enemyTop, enemyJgl, enemyMid, caitAlive, enemySup]));
const backBoard = laneCoach.publicState(2_000_625_000).assistant.timerBoard;
const backRow = backBoard.returns.find(r => r.championId === '51');
ok(backRow && backRow.remainingSec === 20 && backRow.clockText === '00:20' && backRow.returnSec === 20 && backRow.source === 'lane_return' && backRow.laneKey === 'adc' && backRow.level === 5, '公开数据看到对线敌人复活后：从该时刻起按分路显示 20 秒估算并显示 00:20');
ok(backRow?.name === '凯特琳' && backRow?.portrait === '' && backRow?.key === 'return:51', '回线行带英雄名字头像字段与稳定键，供对局计时渲染');
laneCoach.observe(snap(640, own, allies, [enemyTop, enemyJgl, enemyMid, caitAlive, enemySup]));
const midRow = laneCoach.publicState(2_000_640_000).assistant.timerBoard.returns.find(r => r.championId === '51');
ok(midRow?.remainingSec === 5 && midRow?.clockText === '00:05', '回线倒计时随游戏时间递减：复活后 15 秒显示 00:05');
laneCoach.observe(snap(645, own, allies, [enemyTop, enemyJgl, enemyMid, caitAlive, enemySup]));
ok(laneCoach.publicState(2_000_645_000).assistant.timerBoard.returns.length === 0, '回线估算走到 0 秒后隐藏');
laneCoach.observe(snap(700, own, allies, [enemyTop, enemyJgl, enemyMid, caitDead, enemySup]));
const secondDead = laneCoach.publicState(2_000_700_000).assistant;
ok(secondDead.timerBoard.returns.length === 0 && secondDead.dead.some(d => d.side === 'enemy' && d.name === '凯特琳'), '回线途中再次阵亡：回线行立即清除，只显示「阵亡中」');
laneCoach.observe(snap(725, own, allies, [enemyTop, enemyJgl, enemyMid, caitAlive, enemySup]));
const secondRow = laneCoach.publicState(2_000_725_000).assistant.timerBoard.returns.find(r => r.championId === '51');
ok(secondRow?.remainingSec === 20 && secondRow?.clockText === '00:20', '再次复活后重新从 20 秒显示开始估算');

const dragonCoach = new CoachSession('live');
const dragonSnapshot = snap(300, own, allies, enemies, { events: [{ EventID: 88, EventName: 'DragonKill', EventTime: 300, DragonType: 'Fire', KillerName: '我' }] });
dragonSnapshot._rawPlayers = [{ summonerName: '我', team: 'ORDER', championName: 'Jinx' }];
dragonCoach.observe(dragonSnapshot);
const afterDragon = Object.fromEntries(dragonCoach.publicState().assistant.timerBoard.resources.map(r => [r.key, r]));
ok(dragonCoach.timers.dragonKills === 1 && dragonCoach.timers.dragonNextAt === 600 && afterDragon.dragon?.firstSpawn === false && afterDragon.dragon?.remainingSec === 300, 'DragonKill 后小龙改为下一只 5 分钟窗口，不再标首条');

// 4) 装备与真眼提醒：最新 5 秒内的装备变化生成 itemAlert，roleLabel 来自经济行。
const now = 2_000_600_000;
const makeChanges = () => ([
  { championId: '51', championName: '凯特琳', gameTime: 595, at: now - 1400, items: [{ id: '3031', name: '无尽之刃', gold: 3400, count: 1, icon: '' }] },
  { championId: '89', championName: '蕾欧娜', gameTime: 600, at: now - 500, items: [{ id: '2055', name: '控制守卫（真眼）', gold: 75, count: 1, icon: '/assets/icons/control-ward.svg' }] },
]);
const alerted = buildLiveAssistant(snap(600, own, allies, enemies), {
  ctx, now, itemWatch: { baselineReady: true, total: 2, changes: makeChanges() },
});
eq(alerted.itemAlert?.championName, '蕾欧娜', 'itemAlert 取最近一条变化');
eq(alerted.itemAlert?.roleLabel, '辅助', 'itemAlert 的 roleLabel 从经济行匹配（蕾欧娜=辅助）');
ok(alerted.itemAlert?.items?.[0]?.name === '控制守卫（真眼）', 'itemAlert 保留真眼装备名');
eq(alerted.itemWatch.changes.map(c => c.kind), ['item', 'ward'], 'change kind 区分普通装备与真眼');
ok(alerted.itemWatch.changes[1].kind === 'ward', '2055 控制守卫被标为 ward');
ok(buildLiveAssistant(snap(600, own, allies, enemies), { ctx, now: now + 6000, itemWatch: { baselineReady: true, total: 2, changes: makeChanges() } }).itemAlert === null, '超过 5 秒的装备变化不再显示 itemAlert');

// 5) 真眼汇总：公开装备栏里的控制守卫数量。
const enemySupWard = { ...enemySup, items: [...enemySup.items, { id: '2055', name: '控制守卫（真眼）', gold: 75, count: 2, icon: '/assets/icons/control-ward.svg' }] };
const wardState = buildLiveAssistant(snap(600, own, allies, [enemyTop, enemyJgl, enemyMid, enemyAdc, enemySupWard]), { ctx });
eq(wardState.itemWatch.wards.length, 1, 'ward 汇总只列有真眼的敌人');
ok(wardState.itemWatch.wards[0].championName === '蕾欧娜' && wardState.itemWatch.wards[0].count === 2, '控制守卫数量按 count 累加（×2）');
eq(wardState.economy.enemyTotal, 11950, '真眼按参考价 75×2 计入敌方装备金币');

// 6) 适配层：Live Client 的 itemID 2055 在规范化时变成真眼名称/价格/本地 svg。
const raw = {
  gameData: { gameTime: 600, gameMode: 'CLASSIC', mapNumber: 11 },
  activePlayer: { summonerName: '我', championName: '金克丝', championStats: {}, level: 5, currentGold: 500, isDead: false, respawnTimer: 0 },
  allPlayers: [
    { summonerName: '我', championName: '金克丝', rawChampionName: 'game_character_displayname_Jinx', team: 'ORDER', position: 'BOTTOM', level: 5, scores: { kills: 0, deaths: 1, assists: 0, creepScore: 40, wardScore: 3 }, items: [] },
    { summonerName: '敌辅', championName: '蕾欧娜', rawChampionName: 'game_character_displayname_Leona', team: 'CHAOS', position: 'UTILITY', level: 5, scores: { kills: 0, deaths: 0, assists: 0, creepScore: 10, wardScore: 0 }, items: [{ itemID: 2055, count: 2 }] },
  ],
};
const normalized = normalizeLiveSnapshot(raw, ctx, { mode: 'live', nowMs: now });
const nWard = normalized.enemies?.find(e => e.championId === '89' || e.name === '蕾欧娜')?.items?.find(i => i.id === '2055');
ok(Boolean(nWard) && nWard.name === '控制守卫（真眼）' && nWard.gold === 75 && nWard.icon === '/assets/icons/control-ward.svg' && nWard.count === 2, 'normalizeLiveSnapshot 将 itemID 2055 规范化为真眼（75 金 + 本地 svg）');
// 6b) 召唤师技能只带 rawDisplayName（如 SummonerSmite）时映射为中文规范名，而不是把英文名直接透传。
const rawSpells = JSON.parse(JSON.stringify(raw));
rawSpells.allPlayers[1].summonerSpells = { summonerSpellOne: { rawDisplayName: 'SummonerFlash' }, summonerSpellTwo: { rawDisplayName: 'SummonerSmite' } };
const normSpells = normalizeLiveSnapshot(rawSpells, ctx, { mode: 'live', nowMs: now });
const enemySpells = normSpells.enemies?.find(e => e.name === '蕾欧娜')?.summoners ?? [];
eq(enemySpells, ['闪现', '惩戒'], 'rawDisplayName（SummonerFlash/SummonerSmite）转为中文双招名');

// 7) CoachSession：首次建基线，之后装备栏新增真眼会进入 itemWatch / 局内助手。
const coach = new CoachSession('live');
const baselineSup = player('蕾欧娜', { team: 'CHAOS', championId: '89', roles: ['坦克', '辅助'], position: 'UTILITY', items: [item('2002', '辅助样测试装', 1400)] });
coach.observe(snap(600, own, allies, [enemyTop, enemyJgl, enemyMid, enemyAdc, baselineSup]));
ok(coach.itemWatch.baselineReady === true && coach.itemWatch.changes.length === 0, '首次观察只建装备基线，不把初始真眼当新增');
const withWard = player('蕾欧娜', { team: 'CHAOS', championId: '89', roles: ['坦克', '辅助'], position: 'UTILITY', items: [item('2002', '辅助样测试装', 1400), { id: '2055', name: '控制守卫（真眼）', gold: 75, count: 1, icon: '/assets/icons/control-ward.svg' }] });
const observed = coach.observe(snap(610, own, allies, [enemyTop, enemyJgl, enemyMid, enemyAdc, withWard]));
const wardChange = coach.itemWatch.changes.find(c => c.items.some(it => it.id === '2055'));
ok(Boolean(wardChange) && wardChange.championName === '蕾欧娜' && wardChange.items[0].name === '控制守卫（真眼）', '装备栏新增控制守卫后记录一条变化');
const publicAt = coach.publicState(2_610_000);
ok(publicAt.assistant?.itemAlert?.championName === '蕾欧娜' && publicAt.assistant.itemAlert.roleLabel === '辅助', 'publicState 的 assistant.itemAlert 可见新增真眼');
ok(publicAt.assistant?.itemWatch?.wards?.[0]?.count === 1, 'publicState 的 assistant.itemWatch.wards 汇总真眼数量');
ok(observed.assistant?.itemWatch?.changes?.some(c => c.kind === 'ward'), 'observe 返回值中的 assistant 也带上新增真眼变化');

// 8) 本地资源存在性（避免回退到远程图标）。
ok(fs.existsSync(new URL('../public/assets/build-icons/spells/4.png', import.meta.url)), '闪现本地图标文件存在');
ok(fs.existsSync(new URL('../public/assets/icons/control-ward.svg', import.meta.url)), '控制守卫本地 SVG 图标存在');

console.log(`PASS 局内三模板回归 ${passed} 项`);
