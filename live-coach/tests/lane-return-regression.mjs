// 运行：runtime\node.exe live-coach\tests\lane-return-regression.mjs
// 回归：对局计时只列我方阵亡（保留复活倒计时）与对线敌方阵亡（只写「阵亡中」）；
// 对线敌方阵亡期间不显示任何死亡倒计时、不预测回线；公开数据看到其复活后才按我方分路固定秒数
// （上/下 22、中 18、打野 20 秒）估算步行回线，走到 0 隐藏；非对线敌人完全不出现；无死亡/回线语音cue。
import fs from 'node:fs';
import { buildContext, normalizeLiveSnapshot, CoachSession } from '../src/coach-core.mjs';
import { buildLiveAssistant, laneOpponentsFor, LANE_RETURN_SECONDS, LANE_RETURN_DISPLAY_END_SEC } from '../src/live-assistant.mjs';
import { COACH_VOICE_EVENT_TEXTS } from '../public/coach-voice-lines.mjs';

const dataset = JSON.parse(fs.readFileSync(new URL('../public/assets/data/champions.json', import.meta.url), 'utf8'));
const builds = JSON.parse(fs.readFileSync(new URL('../public/assets/data/builds.json', import.meta.url), 'utf8'));
const ctx = buildContext(dataset, builds, {});

let passed = 0;
function ok(condition, message) {
  if (!condition) throw new Error('FAIL ' + message);
  passed += 1;
  console.log(`PASS ${message}`);
}
function eq(actual, expected, message) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`FAIL ${message}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  passed += 1;
  console.log(`PASS ${message}`);
}
function player(name, options = {}) {
  const { team = 'ORDER', championId = name, roles = [], position = '', isDead = false, respawnTimer = 0, level = 5 } = options;
  return {
    championId, name, team, position, isDead, respawnTimer, level, portrait: `/portrait/${name}.png`,
    champion: { name, roles },
    scores: { kills: 1, deaths: 0, assists: 0, cs: 10, wardScore: 0 },
    items: [], hp: 900, hpMax: 1000, hpPct: 0.9, mana: 400, manaMax: 500, manaPct: 0.8, gold: 600,
  };
}
function snap(gameTime, own, allies = [], enemies = []) {
  return {
    mode: 'live', isDemo: false, supported: true, error: null, nowMs: 2_000_000 + gameTime * 1000,
    gameTime, own, allies, enemies, events: [], rec: null, prep: null, _rawPlayers: [],
  };
}
const ownAt = position => player('我', { championId: '222', roles: ['射手'], position });
const makeEnemies = () => [
  player('菲奥娜', { team: 'CHAOS', championId: '114', roles: ['战士'], position: 'TOP' }),
  player('李青', { team: 'CHAOS', championId: '64', roles: ['战士'], position: 'JUNGLE' }),
  player('辛德拉', { team: 'CHAOS', championId: '134', roles: ['法师'], position: 'MIDDLE' }),
  player('凯特琳', { team: 'CHAOS', championId: '51', roles: ['射手'], position: 'BOTTOM' }),
  player('蕾欧娜', { team: 'CHAOS', championId: '89', roles: ['坦克', '辅助'], position: 'UTILITY' }),
];
const setDead = (list, id, dead, timer = 10) => list.map(p => (String(p.championId) === String(id) ? { ...p, isDead: dead, respawnTimer: dead ? timer : 0 } : p));
const enemyDeadNames = state => state.dead.filter(d => d.side === 'enemy').map(d => d.name);

// 1) 分路固定步行回线秒数 + 对线敌人范围跟随我方位置。
eq(LANE_RETURN_SECONDS, { top: 22, jungle: 20, mid: 18, adc: 22, support: 22 }, '分路固定步行回线秒数：上/下 22、中 18、打野 20');
const laneCase = (ownPos, enemies = makeEnemies()) => {
  const focus = laneOpponentsFor(snap(600, ownAt(ownPos), [], enemies), ctx);
  return { laneKey: focus.laneKey, laneSource: focus.laneSource, returnSec: focus.returnSec, ids: focus.opponents.map(p => String(p.championId)) };
};
eq(laneCase('BOTTOM'), { laneKey: 'adc', laneSource: 'position', returnSec: 22, ids: ['51', '89'] }, '我方下路：对线敌人=敌方下路+辅助，回线固定 22 秒');
eq(laneCase('UTILITY'), { laneKey: 'support', laneSource: 'position', returnSec: 22, ids: ['51', '89'] }, '我方辅助：对线敌人=敌方下路+辅助，回线固定 22 秒');
eq(laneCase('TOP'), { laneKey: 'top', laneSource: 'position', returnSec: 22, ids: ['114'] }, '我方上单：只看敌方上单，回线固定 22 秒');
eq(laneCase('MIDDLE'), { laneKey: 'mid', laneSource: 'position', returnSec: 18, ids: ['134'] }, '我方中单：只看敌方中单，回线固定 18 秒');
eq(laneCase('JUNGLE'), { laneKey: 'jungle', laneSource: 'position', returnSec: 20, ids: ['64'] }, '我方打野：只看敌方打野，回线固定 20 秒');
eq(laneCase(''), { laneKey: '', laneSource: 'inferred', returnSec: 22, ids: ['51', '89'] }, '我方位置未公开：按职业推定下路双人并标 inferred，回线仍按 22 秒');
const noPos = makeEnemies().map(p => ({ ...p, position: '' }));
eq(laneCase('BOTTOM', noPos), { laneKey: 'adc', laneSource: 'inferred', returnSec: 22, ids: ['51', '89'] }, '我方下路但敌人全无位置：按职业推定下路双人并标 inferred');
eq(laneCase('TOP', noPos), { laneKey: 'top', laneSource: 'unknown', returnSec: 22, ids: [] }, '我方上单且敌人全无位置：无对线对象，不拿别路敌人凑');
const noInfoEnemies = makeEnemies().map(p => ({ ...p, championId: '', position: '', champion: { name: p.name, roles: [] } }));
eq(laneCase('', noInfoEnemies), { laneKey: '', laneSource: 'unknown', returnSec: 0, ids: [] }, '我方位置与敌人职业都没有：对线对象为空，回线秒数 0');

// 2) 我方下路：只跟踪敌方下路+辅助，阵亡只写阵亡中，复活后按 22 秒倒计时。
const ownBot = ownAt('BOTTOM');
const allySup = player('璐璐', { championId: '117', roles: ['辅助'], position: 'UTILITY' });
{
  const deadBoth = setDead(setDead(makeEnemies(), '51', true, 12), '89', true, 20);
  const deadTopAndBot = setDead(deadBoth, '114', true, 8);
  const base = buildLiveAssistant(snap(600, ownBot, [allySup], deadTopAndBot), { ctx });
  eq(enemyDeadNames(base), ['凯特琳', '蕾欧娜'], '下路：阵亡列表的敌方只含对线双人（上单菲奥娜阵亡不列出）');
  ok(base.dead.filter(d => d.side === 'enemy').every(d => d.laneOpponent === true && d.secondsLeft === undefined && d.returnLaneSec === undefined), '对线敌方阵亡条目只标 laneOpponent，不带任何秒数字段');
  eq(base.laneReturn, { laneKey: 'adc', laneSource: 'position', returnSec: 22, opponentIds: ['51', '89'] }, 'assistant.laneReturn 输出分路、来源、固定秒数与对线对象');
  ok(base.timerBoard.returns.length === 0 && !('respawns' in base.timerBoard), '阵亡期间回线栏为空，timerBoard 不再有 respawns 字段');
  ok(base.boundary.includes('阵亡期间不显示倒计时') && base.boundary.includes('上/下 22 秒') && base.boundary.includes('中 18 秒') && base.boundary.includes('打野 20 秒') && base.boundary.includes('不是实战到线时刻'), 'boundary 说明新口径：只算复活后、分路固定秒数、不含加速、是估算');
}
{
  // 上单阵亡→复活不会给下路的我任何回线行；下路阵亡→复活才给。
  const coach = new CoachSession('live');
  coach.observe(snap(600, ownBot, [allySup], setDead(makeEnemies(), '114', true, 15)));
  eq(enemyDeadNames(coach.publicState(2_000_600_000).assistant), [], '下路：上单菲奥娜阵亡不出现在阵亡列表');
  coach.observe(snap(605, ownBot, [allySup], makeEnemies()));
  eq(coach.publicState(2_000_605_000).assistant.timerBoard.returns, [], '下路：非对线上单复活不会启动回线计时');
  coach.observe(snap(610, ownBot, [allySup], setDead(makeEnemies(), '51', true, 12)));
  eq(coach.publicState(2_000_610_000).assistant.timerBoard.returns, [], '下路：凯特琳阵亡期间不显示回线/死亡倒计时');
  coach.observe(snap(620, ownBot, [allySup], makeEnemies()));
  const row = coach.publicState(2_000_620_000).assistant.timerBoard.returns.find(r => r.championId === '51');
  ok(row && row.key === 'return:51' && row.name === '凯特琳' && row.portrait === '/portrait/凯特琳.png' && row.level === 5, '下路：看到凯特琳复活后才出现回线行（英雄名/头像/等级/稳定键）');
  ok(row.remainingSec === 20 && row.clockText === '00:20' && row.returnSec === 20 && row.laneKey === 'adc' && row.source === 'lane_return', '下路：复活瞬间回线显示 20 秒（22 秒校准减 2 秒），来源 lane_return');
  coach.observe(snap(635, ownBot, [allySup], makeEnemies()));
  const row2 = coach.publicState(2_000_635_000).assistant.timerBoard.returns.find(r => r.championId === '51');
  ok(row2?.remainingSec === 5 && row2?.clockText === '00:05', '下路：复活后 15 秒回线剩 00:05');
  coach.observe(snap(640, ownBot, [allySup], makeEnemies()));
  eq(coach.publicState(2_000_640_000).assistant.timerBoard.returns, [], '下路：复活后 20 秒整回线行隐藏');
}

// 3) 其他分路：上单 22、中单 18、打野 20，且都只列/只跟踪同位置敌人。
{
  const cases = [
    { pos: 'TOP', id: '114', name: '菲奥娜', sec: 22, laneKey: 'top', other: '51' },
    { pos: 'MIDDLE', id: '134', name: '辛德拉', sec: 18, laneKey: 'mid', other: '64' },
    { pos: 'JUNGLE', id: '64', name: '李青', sec: 20, laneKey: 'jungle', other: '114' },
  ];
  for (const c of cases) {
    const own = ownAt(c.pos);
    const coach = new CoachSession('live');
    // 同位置敌人 + 别路敌人同时阵亡：阵亡列表只在同位置敌人的情况下才包含。
    const dead = setDead(setDead(makeEnemies(), c.id, true, 20), c.other, true, 10);
    coach.observe(snap(600, own, [], dead));
    const deadAssistant = coach.publicState(2_000_600_000).assistant;
    eq(enemyDeadNames(deadAssistant), [c.name], `${c.pos}：阵亡列表只列同位置敌方（${c.name}），别路阵亡不显示`);
    eq(deadAssistant.timerBoard.returns, [], `${c.pos}：阵亡期间回线栏为空`);
    // 同位置敌人复活 → 按分路秒数开始；别路敌人一直阵亡不干扰。
    const aliveTop = setDead(makeEnemies(), c.other, true, 10);
    coach.observe(snap(640, own, [], aliveTop));
    const after = coach.publicState(2_000_640_000).assistant;
    eq(enemyDeadNames(after), [], `${c.pos}：别路敌方阵亡不出现在阵亡列表`);
    const shownSec = c.sec - 2;
    const row = after.timerBoard.returns.find(r => r.championId === c.id);
    ok(row && row.remainingSec === shownSec && row.clockText === (shownSec === 16 ? '00:16' : shownSec === 18 ? '00:18' : '00:20') && row.returnSec === shownSec && row.laneKey === c.laneKey, `${c.pos}：同位置敌人复活后按分路显示 ${shownSec} 秒估算（原始 ${c.sec} 秒减 2）`);
    coach.observe(snap(640 + shownSec - 1, own, [], aliveTop));
    const left = after && coach.publicState(2_000_000 + (640 + shownSec - 1) * 1000).assistant.timerBoard.returns.find(r => r.championId === c.id);
    ok(left?.remainingSec === 1 && left?.clockText === '00:01', `${c.pos}：回线最后一秒显示 00:01`);
    coach.observe(snap(640 + shownSec, own, [], aliveTop));
    eq(coach.publicState(2_000_000 + (640 + shownSec) * 1000).assistant.timerBoard.returns, [], `${c.pos}：到 0 秒整行隐藏`);
  }
}
{
  // 我方辅助：双人路两人都跟踪，按剩余时间升序。
  const ownSup = player('我', { championId: '117', roles: ['辅助'], position: 'UTILITY' });
  const allyAdc = player('金克丝', { championId: '222', roles: ['射手'], position: 'BOTTOM' });
  const coach = new CoachSession('live');
  coach.observe(snap(700, ownSup, [allyAdc], makeEnemies()));
  coach.observe(snap(710, ownSup, [allyAdc], setDead(setDead(makeEnemies(), '51', true, 10), '89', true, 16)));
  const deadAssistant = coach.publicState(2_000_710_000).assistant;
  eq(enemyDeadNames(deadAssistant), ['凯特琳', '蕾欧娜'], '辅助：对线敌方（射手+辅助）都在阵亡列表，只写阵亡中');
  coach.observe(snap(722, ownSup, [allyAdc], makeEnemies()));
  const rows = coach.publicState(2_000_722_000).assistant.timerBoard.returns;
  ok(rows.length === 2 && rows.every(r => r.remainingSec === 20 && r.clockText === '00:20'), '辅助：敌方双人同时复活，各给 20 秒回线显示（22 秒校准减 2）');
  coach.observe(snap(730, ownSup, [allyAdc], setDead(makeEnemies(), '89', true, 6)));
  const again = coach.publicState(2_000_730_000).assistant;
  eq(again.timerBoard.returns.map(r => r.name), ['凯特琳'], '辅助：蕾欧娜再次阵亡 → 其回线行立即清除，只留凯特琳');
  ok(enemyDeadNames(again).join(',') === '蕾欧娜', '辅助：对线敌方中只有蕾欧娜显示阵亡中');
}

// 4) 我方位置未知/敌人无位置兜底；从开局前就阵亡的敌人，只从看到复活那一刻起算。
{
  const ownUnknown = player('我', { championId: '222', roles: ['射手'], position: '' });
  const coach = new CoachSession('live');
  coach.observe(snap(500, ownUnknown, [], setDead(makeEnemies(), '51', true, 40)));
  eq(enemyDeadNames(coach.publicState(2_000_500_000).assistant), ['凯特琳'], '位置未知：按职业推定下路双人，凯特琳阵亡显示在列表（仅阵亡中）');
  coach.observe(snap(545, ownUnknown, [], makeEnemies()));
  const row = coach.publicState(2_000_545_000).assistant.timerBoard.returns.find(r => r.championId === '51');
  ok(row && row.remainingSec === 20 && row.returnSec === 20 && row.clockText === '00:20', '位置未知：推定下路后，看到凯特琳复活起算 20 秒显示（22 秒校准减 2，不以阵亡时刻预测）');
  // 位置未知且无职业信息：不列敌方阵亡、不回线。
  const noInfo = noInfoEnemies;
  const bare = new CoachSession('live');
  bare.observe(snap(500, ownUnknown, [], setDead(noInfo, '51', true, 10)));
  const bareAssistant = bare.publicState(2_000_500_000).assistant;
  ok(enemyDeadNames(bareAssistant).length === 0 && bareAssistant.timerBoard.returns.length === 0, '位置与职业都无法判定对线敌人时，不列敌方阵亡也不回线');
  // 我方阵亡：保留复活秒数（不加入回线估算）。
  const allyDead = player('璐璐', { championId: '117', roles: ['辅助'], position: 'UTILITY', isDead: true, respawnTimer: 9 });
  const allyCoach = new CoachSession('live');
  allyCoach.observe(snap(600, ownBot, [allyDead], makeEnemies()));
  const allyAssistant = allyCoach.publicState(2_000_600_000).assistant;
  ok(allyAssistant.dead.some(d => d.side === 'ally' && d.name === '璐璐' && d.secondsLeft === 9) && allyAssistant.timerBoard.returns.length === 0, '我方阵亡保留「9 秒后复活」的数据，我方不进入回线计时');
}

// 5) 死亡→回线→再阵亡→再复活；新一局 gameTime 回退时清空旧回线记录。
{
  const coach = new CoachSession('live');
  coach.observe(snap(600, ownBot, [allySup], setDead(makeEnemies(), '51', true, 10)));
  coach.observe(snap(625, ownBot, [allySup], makeEnemies()));
  ok(coach.publicState(2_000_625_000).assistant.timerBoard.returns.length === 1, '第一次复活：回线行存在');
  coach.observe(snap(630, ownBot, [allySup], setDead(makeEnemies(), '51', true, 8)));
  eq(coach.publicState(2_000_630_000).assistant.timerBoard.returns, [], '回线途中再次阵亡：回线行立即清除');
  coach.observe(snap(655, ownBot, [allySup], makeEnemies()));
  const again = coach.publicState(2_000_655_000).assistant.timerBoard.returns.find(r => r.championId === '51');
  ok(again?.remainingSec === 20 && again?.clockText === '00:20', '再次复活：重新从 20 秒显示开始估算');
  coach.observe(snap(5, ownBot, [allySup], makeEnemies()));
  eq(coach.publicState(2_000_005_000).assistant.timerBoard.returns, [], '新一局 gameTime 回退：清空上一局回线记录');
}

// 6) 语音：对线敌方阵亡/回线不再产生任何死亡倒计时语音cue；离线语音包里的复活固定句保留不动。
{
  const coach = new CoachSession('live');
  const deadState = coach.observe(snap(600, ownBot, [allySup], setDead(makeEnemies(), '51', true, 10)));
  const backState = coach.observe(snap(625, ownBot, [allySup], makeEnemies()));
  ok(!deadState.voiceCues.some(cue => String(cue.key).startsWith('respawn:')) && !backState.voiceCues.some(cue => String(cue.key).startsWith('respawn:') || String(cue.key).startsWith('lane-return:') || cue.text === COACH_VOICE_EVENT_TEXTS.respawn), '阵亡与回线都不生成语音cue（没有死亡倒计时/回线播报）');
  ok(typeof COACH_VOICE_EVENT_TEXTS.respawn === 'string' && COACH_VOICE_EVENT_TEXTS.respawn.includes('复活提醒'), '离线语音包里的复活固定句保留（不改 120 句语音清单）');
}

// 7) 适配层端到端：真实 Live Client 原始结构 → normalizeLiveSnapshot → CoachSession 观察到复活后启动回线。
{
  const raw = (gt, caitDead) => ({
    gameData: { gameTime: gt, gameMode: 'CLASSIC', mapNumber: 11 },
    activePlayer: { summonerName: '我', championName: '金克丝', championStats: {}, level: 9, currentGold: 500, isDead: false, respawnTimer: 0 },
    allPlayers: [
      { summonerName: '我', championName: '金克丝', rawChampionName: 'game_character_displayname_Jinx', team: 'ORDER', position: 'BOTTOM', level: 9, scores: { kills: 1, deaths: 0, assists: 0, creepScore: 70, wardScore: 3 }, items: [] },
      { summonerName: '友辅', championName: '璐璐', rawChampionName: 'game_character_displayname_Lulu', team: 'ORDER', position: 'UTILITY', level: 6, scores: { kills: 0, deaths: 0, assists: 2, creepScore: 8, wardScore: 10 }, items: [] },
      { summonerName: '敌上', championName: '菲奥娜', rawChampionName: 'game_character_displayname_Fiora', team: 'CHAOS', position: 'TOP', level: 8, isDead: true, respawnTimer: 20, scores: { kills: 0, deaths: 1, assists: 0, creepScore: 60, wardScore: 1 }, items: [] },
      { summonerName: '敌射', championName: '凯特琳', rawChampionName: 'game_character_displayname_Caitlyn', team: 'CHAOS', position: 'BOTTOM', level: 8, isDead: caitDead, respawnTimer: caitDead ? 10 : 0, scores: { kills: 1, deaths: 1, assists: 0, creepScore: 65, wardScore: 2 }, items: [] },
      { summonerName: '敌辅', championName: '蕾欧娜', rawChampionName: 'game_character_displayname_Leona', team: 'CHAOS', position: 'UTILITY', level: 5, scores: { kills: 0, deaths: 1, assists: 1, creepScore: 8, wardScore: 8 }, items: [] },
    ],
  });
  const coach = new CoachSession('live');
  const s1 = normalizeLiveSnapshot(raw(800, true), ctx, { mode: 'live', nowMs: 2_000_800_000 });
  coach.observe(s1);
  const a1 = coach.publicState(2_000_800_000).assistant;
  ok(a1.dead.some(d => d.side === 'enemy' && d.name === '凯特琳' && d.laneOpponent === true && d.secondsLeft === undefined) && !a1.dead.some(d => d.name === '菲奥娜') && a1.timerBoard.returns.length === 0, '适配层：真实结构下阵亡只列对线敌方（凯特琳），上单菲奥娜不列，阵亡期间无倒计时');
  const s2 = normalizeLiveSnapshot(raw(818, false), ctx, { mode: 'live', nowMs: 2_000_818_000 });
  coach.observe(s2);
  const a2 = coach.publicState(2_000_818_000).assistant;
  const row = a2.timerBoard.returns.find(r => r.championId === '51');
  ok(row && row.name === '凯特琳' && row.returnSec === 20 && row.remainingSec === 20 && row.clockText === '00:20' && row.level === 8 && /\/assets\/icons\/51\.png$/.test(row.portrait || ''), '适配层：看到凯特琳复活后，从该时刻起按 20 秒显示估算并带真实头像/等级');
  ok(!a2.timerBoard.returns.some(r => r.championId === '114'), '适配层：非对线上单（菲奥娜）阵亡→复活不产生回线行');
}

// 8) 前端与静态：只渲染新口径（回线、阵亡中无秒数），不再出现旧 18 秒/敌方复活倒计时。
{
  const read = rel => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
  const appSource = read('../public/app.mjs');
  const overlaySource = read('../public/overlay.js');
  const hudSource = read('../public/hud.js');
  const coreSource = read('../src/coach-core.mjs');
  const assistantSource = read('../src/live-assistant.mjs');
  ok(appSource.includes('tb.returns') && appSource.includes('· 回线') && appSource.includes('对线敌人复活后才开始回线计时') && appSource.includes('阵亡中 · 复活后开始回线计时') && appSource.includes('回线估算（复活后步行回线'), '主页面对局计时：回线行 + 阵亡中无秒数 + 空态提示');
  ok(!appSource.includes('tb.respawns') && !appSource.includes('returnLaneSec') && !appSource.includes('returnEstimateSec') && appSource.includes('阵亡只列我方与对线敌方'), '主页面不再渲染旧 respawns/returnLaneSec/18 秒口径，并写明只列我方与对线敌方');
  ok(overlaySource.includes('board.returns') && overlaySource.includes('· 回线') && overlaySource.includes('回线 · 双招 · 技能') && !overlaySource.includes('board.respawns') && !overlaySource.includes('board.resources'), '游戏内浮层对局计时：读取 returns、标签回线、空态「回线 · 双招 · 技能」，不再渲染小龙/男爵 resources');
  ok(!appSource.includes('正在读取首条资源刷新时间') && !appSource.includes('is-dragon') && !appSource.includes('is-baron') && !appSource.includes('资源刷新 · 对线敌人回线') && appSource.includes('对线敌人回线（复活后步行估算）· 敌方双招'), '主页面对局计时卡：不再渲染小龙/男爵资源列与首条刷新文案');
  ok(hudSource.includes('timerBoard?.returns') && hudSource.includes('阵亡中') && hudSource.includes('回线 ${r.clockText}') && !hudSource.includes('returnLaneSec') && !hudSource.includes('respawns'), '置顶小窗：我方保留复活秒数、对线敌方阵亡只写「阵亡中」、回线显示倒计时');
  ok(!coreSource.includes('COACH_VOICE_EVENT_TEXTS.respawn') && !coreSource.includes('key: `respawn:') && !coreSource.includes('enemyDeathsToRespawns'), 'coach-core 不再产生死亡倒计时语音cue');
  ok(assistantSource.includes('export const LANE_RETURN_SECONDS') && assistantSource.includes('export function laneOpponentsFor') && !assistantSource.includes('RETURN_LANE_ESTIMATE_SEC') && assistantSource.includes('RETURN_DISPLAY_OFFSET_SEC = 2'), 'live-assistant 导出分路固定秒数与对线对象函数，并统一回线显示减 2 秒');
}

// 9) 20:00 起不再显示回线提示（游戏时钟 1200 秒）：数据层不下发 returns，浮层 / 主页面 / 置顶小窗同步隐藏；双招与技能计时不受影响。
{
  eq(LANE_RETURN_DISPLAY_END_SEC, 1200, '回线提示在 20:00（1200 秒）截止');
  const coach = new CoachSession('live');
  coach.observe(snap(1185, ownBot, [allySup], setDead(makeEnemies(), '51', true, 5)));
  coach.observe(snap(1190, ownBot, [allySup], makeEnemies()));
  const row = coach.publicState(2_000_000 + 1190 * 1000).assistant.timerBoard.returns.find(r => r.championId === '51');
  ok(row && row.remainingSec === 20 && row.clockText === '00:20', '20:00 之前：回线提示照常显示（复活后按分路估算）');
  coach.observe(snap(1199, ownBot, [allySup], makeEnemies()));
  const late = coach.publicState(2_000_000 + 1199 * 1000).assistant.timerBoard.returns.find(r => r.championId === '51');
  ok(late && late.remainingSec === 11 && late.clockText === '00:11', '19:59 时回线提示仍然正常倒计时');
  coach.observe(snap(1200, ownBot, [allySup], makeEnemies()));
  const at2000 = coach.publicState(2_000_000 + 1200 * 1000).assistant.timerBoard;
  eq(at2000.returns, [], '20:00 整起回线行不再显示（即使估算还没走完）');
  ok(Array.isArray(at2000.summoners) && Array.isArray(at2000.abilities), '20:00 后双招 / 英雄技能计时数据仍保留');
  coach.observe(snap(1210, ownBot, [allySup], setDead(makeEnemies(), '89', true, 5)));
  coach.observe(snap(1215, ownBot, [allySup], makeEnemies()));
  coach.observe(snap(1217, ownBot, [allySup], makeEnemies()));
  eq(coach.publicState(2_000_000 + 1217 * 1000).assistant.timerBoard.returns, [], '20:00 之后复活的敌人同样不显示回线提示');
  const read = rel => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
  const appSource2 = read('../public/app.mjs');
  const overlaySource2 = read('../public/overlay.js');
  ok(overlaySource2.includes('showLaneReturns') && overlaySource2.includes('< 20 * 60') && appSource2.includes('showLaneReturns') && appSource2.includes('< 20 * 60'), '前端浮层与主页面按 20:00 截止隐藏回线提示');
}

console.log(`LANE_RETURN_REGRESSION ${passed}/${passed} PASS`);
