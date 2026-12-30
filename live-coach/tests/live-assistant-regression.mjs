// 运行：runtime\node.exe live-coach\tests\live-assistant-regression.mjs
// 纯规则回归，不需要游戏：验证“局内助手”只用公开快照字段，并覆盖阶段、队伍统计、
// 下路识别、手动报点、小龙/男爵计时、可见关键装备与阵亡排序。
import { buildLiveAssistant } from '../src/live-assistant.mjs';
import { CoachSession } from '../src/coach-core.mjs';

let passed = 0;
const passedNames = [];
function ok(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
  passedNames.push(message);
}
function eq(actual, expected, message) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
  ok(true, message);
}

function player(name, options = {}) {
  const {
    team = 'ORDER', championId = name, roles = [], position = '', isDead = false, respawnTimer = 0,
    kills = 0, deaths = 0, assists = 0, cs = 0, wardScore = 0, items = [],
  } = options;
  return {
    championId, name, team, position, isDead, respawnTimer, portrait: `/portrait/${name}.png`,
    champion: { name, roles }, scores: { kills, deaths, assists, cs, wardScore }, items,
    level: 5, hp: 900, hpMax: 1000, hpPct: 0.9, mana: 400, manaMax: 500, manaPct: 0.8, gold: 600,
  };
}

function snap(gameTime, own, allies = [], enemies = [], options = {}) {
  return {
    mode: 'live', isDemo: false, supported: true, error: null, nowMs: 2_000_000 + gameTime * 1000,
    gameTime, own, allies, enemies, events: [], rec: null, prep: options.prep ?? null, _rawPlayers: [],
  };
}

const own = player('我', { championId: '222', roles: ['射手'], kills: 5, deaths: 2, assists: 3, cs: 100, wardScore: 12, items: [{ name: '多兰之刃', gold: 400, count: 1 }, { name: '长剑', gold: 350, count: 2 }] });
const ally = player('友方辅助', { championId: '117', roles: ['辅助', '法师'], kills: 1, deaths: 1, assists: 8, cs: 20, wardScore: 30, items: [{ name: '世界地图集', gold: 400, count: 1 }] });
const enemy1 = player('敌方射手', { team: 'CHAOS', championId: '51', roles: ['射手'], kills: 3, deaths: 1, assists: 2, cs: 80, wardScore: 6, items: [{ name: '暴风大剑', gold: 1300, count: 1 }] });
const enemy2 = player('敌方辅助', { team: 'CHAOS', championId: '89', roles: ['坦克', '辅助'], kills: 0, deaths: 2, assists: 4, cs: 8, wardScore: 20, items: [{ name: '钢铁护肩', gold: 400, count: 1 }] });

// 1. 没连上/还没识别到本人时不生成假数据
ok(buildLiveAssistant(null) === null, '空快照返回 null');
ok(buildLiveAssistant({ mode: 'live' }) === null, '缺少 own 的快照返回 null');

// 2. 阶段阈值：14 分钟前对线期，14–25 分钟中期转线，25 分钟起后期团战
const phase = gt => buildLiveAssistant(snap(gt, own, [], []))?.phase?.key;
eq([phase(0), phase(839), phase(840), phase(1499), phase(1500)], ['early', 'early', 'mid', 'mid', 'late'], '13:59/14:00 与 24:59/25:00 的阶段边界');
ok(buildLiveAssistant(snap(900, own, [], []))?.phase?.hint.includes('推完线跟辅助靠中'), '中期阶段给出转线提醒');

// 3. 队伍统计与被动公开项求和
const teamState = buildLiveAssistant(snap(600, own, [ally], [enemy1, enemy2]));
eq(teamState.team.ally, { alive: 2, total: 2, kills: 6, deaths: 3, assists: 11, cs: 120, wardScore: 42, itemValue: 1500 }, '我方五人公开统计汇总');
eq(teamState.team.enemy, { alive: 2, total: 2, kills: 3, deaths: 3, assists: 6, cs: 88, wardScore: 26, itemValue: 1700 }, '敌方五人公开统计汇总');

// 4. 阵亡排序：先我方再敌方；我方按复活时间升序，敌方只列对线敌人（我方位置未公开时按职业推定下路双人）。
const deadOrder = buildLiveAssistant(snap(600, own, [
  player('友军A', { team: 'ORDER', isDead: true, respawnTimer: 30 }),
  player('友军B', { team: 'ORDER', isDead: true, respawnTimer: 10 }),
], [
  player('敌军C', { team: 'CHAOS', roles: ['法师'], isDead: true, respawnTimer: 1 }),
  player('敌军A', { team: 'CHAOS', roles: ['射手'], isDead: true, respawnTimer: 15 }),
  player('敌军B', { team: 'CHAOS', roles: ['辅助'], isDead: true, respawnTimer: 5 }),
])).dead.map(item => item.name);
eq(deadOrder, ['友军B', '友军A', '敌军A', '敌军B'], '阵亡按我方优先排列；敌方只列对线双人（非对线中路不列出）');

// 5. 手动报点只做计数，不参与/新增任何语音队列
const marksState = buildLiveAssistant(snap(600, own, [], []), { marks: [{ ready: false }, { ready: true }, { ready: false }] });
eq(marksState.marks, { active: 2, ready: 1, total: 3 }, '手动报点 active/ready/total 计数');
const coach = new CoachSession('live');
const observed = coach.observe(snap(600, own, [ally], [enemy1, enemy2]));
const liveState = coach.publicState(2_000_600_000);
ok(Boolean(observed) && Boolean(liveState.assistant), 'CoachSession.publicState 携带 assistant');
ok(new CoachSession('live').publicState().assistant === null, '尚未观察快照时 assistant 为 null');
const kinds = new Set(liveState.voiceCues.map(cue => cue.kind));
ok([...kinds].every(kind => ['plan', 'skill', 'enemy', 'objective', 'item'].includes(kind)), '局内助手语音只使用已确认的类别');

// 6. 小龙/男爵只从公开击杀计时推导，不猜第一条刷新
const idle = buildLiveAssistant(snap(1000, own, [], []));
eq([idle.objectives.dragon.state, idle.objectives.dragon.nextAt, idle.objectives.baron.state], ['idle', null, 'idle'], '没有击杀计时时不预测首条刷新');
ok(idle.objectives.dragon.detail.includes('首条以游戏内为准'), '无计时时文案说明首条以游戏内为准');
const dragonSoon = buildLiveAssistant(snap(1000, own, [], []), { timers: { dragonNextAt: 1045, dragonOwner: 'ORDER', dragonType: '云端亚龙' } });
eq([dragonSoon.objectives.dragon.state, dragonSoon.objectives.dragon.remainingSec, dragonSoon.objectives.dragon.clockText, dragonSoon.objectives.dragon.ownerText, dragonSoon.objectives.dragon.type], ['soon', 45, '00:45', '我方', '云端亚龙'], '小龙 45 秒内进入 soon 并显示归属/类型');
const dragonWaiting = buildLiveAssistant(snap(900, own, [], []), { timers: { dragonNextAt: 1045, dragonOwner: 'CHAOS' } });
eq([dragonWaiting.objectives.dragon.state, dragonWaiting.objectives.dragon.remainingSec, dragonWaiting.objectives.dragon.ownerText], ['waiting', 145, '敌方'], '小龙 >45 秒为 waiting 并显示敌方归属');
const dragonDue = buildLiveAssistant(snap(1045, own, [], []), { timers: { dragonNextAt: 1045 } });
eq([dragonDue.objectives.dragon.state, dragonDue.objectives.dragon.remainingSec], ['due', 0], '估算时间到进入 due，不声称已经刷新');
const baron = buildLiveAssistant(snap(1000, own, [], []), { timers: { baronNextAt: 1360, baronOwner: 'ORDER' } });
eq([baron.objectives.baron.state, baron.objectives.baron.remainingSec, baron.objectives.baron.ownerText], ['waiting', 360, '我方'], '男爵 6 分钟计时等待状态');

// 7. 可见关键装备：阈值 2500、按参考价降序、只展示最多 4 个但保留总数
const richEnemy = player('装备哥', {
  team: 'CHAOS',
  items: [
    { name: 'A3200', gold: 3200 }, { name: 'B2500', gold: 2500 }, { name: 'C2499', gold: 2499 },
    { name: 'D2800', gold: 2800 }, { name: 'E3000', gold: 3000 }, { name: 'F2600', gold: 2600 },
  ],
});
const itemsState = buildLiveAssistant(snap(600, own, [], [richEnemy]));
eq(itemsState.keyItems.map(item => item.name), ['A3200', 'E3000', 'D2800', 'F2600'], '关键装备只展示 >=2500 且价格前 4');
eq(itemsState.keyItemsTotal, 5, '关键装备总数仍包含未展示项');

// 8. 下路识别优先官方位置
const pOwn = player('我', { position: 'BOTTOM' });
const pSup = player('辅助', { position: 'UTILITY' });
const pTop = player('上单', { position: 'TOP' });
const eBot = player('敌射', { team: 'CHAOS', championId: '51', position: 'BOTTOM' });
const eSup = player('敌辅', { team: 'CHAOS', championId: '89', position: 'UTILITY' });
const eMid = player('敌中', { team: 'CHAOS', championId: '238', position: 'MIDDLE' });
const officialLane = buildLiveAssistant(snap(600, pOwn, [pSup, pTop], [eBot, eSup, eMid], {
  prep: { laneEnemies: [{ id: '51', name: '敌射' }, { id: '89', name: '敌辅' }] },
})).lane;
eq([officialLane.basis, officialLane.basisText, officialLane.ally.names, officialLane.enemy.names, officialLane.partial], ['official_position', '按官方位置', ['我', '辅助'], ['敌射', '敌辅'], false], '官方位置可用时按位置取双方下路');

// 9. 无位置时按职业推断，辅助选择要优先主定位（璐璐而不是带副标签的奥莉安娜）
const rolesCtx = {
  champsById: new Map([
    ['ora', { roles: ['法师', '辅助'] }], ['lulu', { roles: ['辅助', '法师'] }], ['orn', { roles: ['坦克'] }],
    ['cait', { roles: ['射手'] }], ['leo', { roles: ['坦克', '辅助'] }], ['zed', { roles: ['刺客'] }],
  ]),
};
const rolesOwn = player('金克丝', { championId: '222', roles: ['射手'], cs: 100, items: [{ gold: 1000 }] });
const rolesAllies = [
  player('奥恩', { championId: 'orn', roles: ['坦克'] }),
  player('奥莉安娜', { championId: 'ora', roles: ['法师', '辅助'], cs: 20, items: [{ gold: 500 }] }),
  player('璐璐', { championId: 'lulu', roles: ['辅助', '法师'], cs: 5, items: [{ gold: 200 }] }),
];
const rolesEnemies = [
  player('凯特琳', { team: 'CHAOS', championId: 'cait', roles: ['射手'], cs: 110, items: [{ gold: 1200 }] }),
  player('蕾欧娜', { team: 'CHAOS', championId: 'leo', roles: ['坦克', '辅助'], cs: 8, items: [{ gold: 300 }] }),
  player('劫', { team: 'CHAOS', championId: 'zed', roles: ['刺客'], cs: 90, items: [{ gold: 900 }] }),
];
const rolesLane = buildLiveAssistant(snap(600, rolesOwn, rolesAllies, rolesEnemies), { ctx: rolesCtx }).lane;
eq(rolesLane.basis, 'roles_guess', '无 position 时标明职业推断');
eq(rolesLane.ally.names, ['金克丝', '璐璐'], '辅助优先主定位为辅助的英雄');
eq(rolesLane.enemy.names, ['凯特琳', '蕾欧娜'], '敌方下路按射手/辅助职业筛出');
ok(rolesLane.ally.hasSupport, '识别到我方辅助');
eq([rolesLane.ally.cs, rolesLane.enemy.cs, rolesLane.csDiff], [105, 118, -13], '下路补刀差由双方之和相减');
eq([rolesLane.ally.itemValue, rolesLane.enemy.itemValue, rolesLane.itemValueDiff], [1200, 1500, -300], '装备参考值只计下路可见装备并给出差值');
ok(rolesLane.note.includes('不是官方经济差'), '下路装备参考值文案声明不是官方经济差');

// 10. 没有可识别对位时退回前两名敌人，并标记 partial；没有敌人时 available=false
const noLane = buildLiveAssistant(snap(600, pOwn, [pTop], [player('路人A', { team: 'CHAOS' }), player('路人B', { team: 'CHAOS' }), player('路人C', { team: 'CHAOS' })])).lane;
eq([noLane.enemy.names, noLane.partial, noLane.available], [['路人A', '路人B'], true, true], '无法识别分路时取前两名敌人并标记不完整');
const emptyLane = buildLiveAssistant(snap(600, own, [], [])).lane;
eq([emptyLane.available, emptyLane.partial], [false, true], '没有敌人时下路对位不可用');

// 11. 边界文案与版本字段
const boundary = buildLiveAssistant(snap(600, own, [], [])).boundary;
ok(boundary.includes('不读内存') && boundary.includes('不注入') && boundary.includes('不猜敌方冷却'), '边界文案包含不读内存/不注入/不猜冷却');
eq([buildLiveAssistant(snap(600, own, [], [])).engine, buildLiveAssistant(snap(600, own, [], [])).version], ['public-data-v1', 1], '助手引擎/版本字段');

console.log(`PASS 局内助手回归 ${passed} 项：${passedNames[0]} 等`);
