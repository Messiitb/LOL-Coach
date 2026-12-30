// 运行：runtime\node.exe live-coach\tests\live-assistant-v17-regression.mjs
// v1.7 回归：对线敌方阵亡不显示倒计时（回线只在看到复活后按分路固定秒数估算）、装备栏前后差异监控、资源刷新/新装备语音。
import { buildLiveAssistant } from '../src/live-assistant.mjs';
import { CoachSession } from '../src/coach-core.mjs';
import { COACH_VOICE_EVENT_TEXTS } from '../public/coach-voice-lines.mjs';

let passed = 0;
function ok(condition, message) {
  if (!condition) throw new Error(message);
  passed += 1;
  console.log(`PASS ${message}`);
}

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

const own = player('我', { championId: '222', roles: ['射手'], position: 'BOTTOM' });
const sup = player('辅助', { championId: '117', roles: ['辅助'], position: 'UTILITY' });
const eBotAlive = player('敌射', { team: 'CHAOS', championId: '51', roles: ['射手'], position: 'BOTTOM' });
const eSupAlive = player('敌辅', { team: 'CHAOS', championId: '89', roles: ['辅助'], position: 'UTILITY' });
const eBotDead = player('敌射', { team: 'CHAOS', championId: '51', roles: ['射手'], position: 'BOTTOM', isDead: true, respawnTimer: 12 });
const eMidDead = player('敌中', { team: 'CHAOS', championId: '238', roles: ['法师'], position: 'MIDDLE', isDead: true, respawnTimer: 30 });

// 1) 对线敌方阵亡：只标「阵亡中」、不给任何死亡倒计时或回线秒数；非对线敌人不列出。
const laneState = buildLiveAssistant(snap(600, own, [sup], [eBotDead, eSupAlive, eMidDead]));
const laneDead = laneState.dead.find(d => d.name === '敌射');
ok(Boolean(laneDead) && laneDead.side === 'enemy' && laneDead.laneOpponent === true && laneDead.secondsLeft === undefined && laneDead.returnLaneSec === undefined, '对线敌方阵亡只标「阵亡中」，不带死亡倒计时或回线秒数');
ok(!laneState.dead.some(d => d.name === '敌中'), '非对线敌人（中路）阵亡不出现在阵亡列表');
ok(laneState.laneReturn.laneKey === 'adc' && laneState.laneReturn.returnSec === 22 && laneState.laneReturn.opponentIds.join(',') === '51,89' && laneState.returnEstimateSec === undefined, '我方下路：只跟踪敌方下路+辅助，复活后回线按分路固定 22 秒（不再有 18 秒假设）');
ok(laneState.timerBoard.returns.length === 0 && laneState.timerBoard.respawns === undefined, '阵亡期间对局计时无任何死亡倒计时/回线行，旧 respawns 字段已移除');

// 1b) 对线敌人阵亡不再产生任何死亡倒计时语音cue；离线语音包里的复活固定句保留。
const respawnCoach = new CoachSession('live');
const respawnState = respawnCoach.observe(snap(600, own, [sup], [eBotDead, eSupAlive, eMidDead]));
ok(!respawnState.voiceCues.some(cue => String(cue.key).startsWith('respawn:')) && respawnState.assistant.timerBoard.returns.length === 0, '对线敌人阵亡不生成任何死亡/回线语音cue与倒计时');
ok(typeof COACH_VOICE_EVENT_TEXTS.respawn === 'string' && COACH_VOICE_EVENT_TEXTS.respawn.includes('复活提醒'), '离线语音包里的复活固定句保留（不改语音清单）');

// 2) itemWatch 原样进入局内助手快照。
const iwState = buildLiveAssistant(snap(600, own, [sup], [eBotAlive, eSupAlive]), {
  itemWatch: { baselineReady: true, total: 1, changes: [{ championId: '51', championName: '敌射', gameTime: 590, at: 2_000_590_000, items: [{ id: '3031', name: '无尽之刃', icon: '', gold: 3400, count: 1 }] }] },
});
ok(iwState.itemWatch.engine === 'official-items-diff-v1' && iwState.itemWatch.baselineReady === true, '局内助手携带装备监控状态');
ok(iwState.itemWatch.changes.length === 1 && iwState.itemWatch.changes[0].items[0].name === '无尽之刃', '装备监控变化保留英雄、装备与时间');

// 3) 首次观察只建装备基线；之后新增装备才记录并产生语音。
const coach = new CoachSession('live');
const baseItem = { id: '1018', name: '灵巧披风', gold: 600, count: 1 };
const enemyBase = player('敌射', { team: 'CHAOS', championId: '51', roles: ['射手'], position: 'BOTTOM', items: [baseItem] });
coach.observe(snap(600, own, [sup], [enemyBase, eSupAlive]));
ok(coach.itemWatch.baselineReady === true && coach.itemWatch.changes.length === 0, '首次观察只建立装备基线，不把初始装备当新装备播报');

const enemyAfter = player('敌射', { team: 'CHAOS', championId: '51', roles: ['射手'], position: 'BOTTOM', items: [baseItem, { id: '3031', name: '无尽之刃', gold: 3400, count: 1 }] });
const observed = coach.observe(snap(610, own, [sup], [enemyAfter, eSupAlive]));
ok(coach.itemWatch.changes.length === 1 && coach.itemWatch.total === 1, '装备栏新增成品后记录一条变化');
const change = coach.itemWatch.changes[0];
ok(change.championName === '敌射' && change.items[0].name === '无尽之刃' && change.items[0].count === 1, '装备变化写清新装备与实际增加数量');
const stateAt = coach.publicState(2_610_000);
ok(stateAt.voiceCues.some(cue => cue.kind === 'item' && cue.priority === 8 && cue.text === COACH_VOICE_EVENT_TEXTS.item), '新装备语音为离线包固定句（不念英雄名与装备名）');
ok(observed.feed.some(item => item.category === 'item' && item.title.includes('装备监控') && item.text.includes('无尽之刃')), '装备监控写入提醒时间线');
coach.observe(snap(615, own, [sup], [enemyAfter, eSupAlive]));
ok(coach.itemWatch.changes.length === 1, '同一装备栏重复观察不会重复记录');
ok(!coach.publicState(2_631_000).voiceCues.some(cue => cue.kind === 'item'), '超过 20 秒的旧装备变化不再进入语音队列');

// 4) 资源刷新前 30 秒生成 objective 语音；31 秒以外不提前播。
const objectiveCoach = new CoachSession('live');
const dragonKill = { EventName: 'DragonKill', EventID: 9001, EventTime: 600, KillerName: '我', DragonType: 'Cloud' };
objectiveCoach.observe(snap(600, own, [sup], [eBotAlive, eSupAlive], { events: [dragonKill] }));
const warningsAt31 = objectiveCoach.observe(snap(869, own, [sup], [eBotAlive, eSupAlive]));
ok(!warningsAt31.voiceCues.some(cue => cue.kind === 'objective'), '资源刷新剩余 31 秒时还不语音');
const warningsAt30 = objectiveCoach.observe(snap(870, own, [sup], [eBotAlive, eSupAlive]));
const objCue = warningsAt30.voiceCues.find(cue => cue.kind === 'objective');
ok(Boolean(objCue) && objCue.priority === 8 && objCue.key === 'objective:dragon:900' && objCue.text.includes('小龙还有 30 秒刷新'), '小龙刷新前 30 秒生成带稳定键的高优先级语音cue');
ok(warningsAt30.assistant.objectives.dragon.state === 'soon' && warningsAt30.assistant.objectives.dragon.remainingSec === 30, '资源状态与语音门槛一致来自同一份估算');

console.log(`PASS 局内助手 v1.7 回归 ${passed} 项`);
