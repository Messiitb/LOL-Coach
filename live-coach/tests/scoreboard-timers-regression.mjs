// 运行：node live-coach/tests/scoreboard-timers-regression.mjs
// 局内 Tab 计分板 5×2 召唤师技能点击计时回归：
// 纯逻辑（grid/点击/游戏时钟倒计时/双技能独立）+ overlay 与桌面端接线静态检查 + 本机 HTTP 演示对局全链路。
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SCOREBOARD_MAX_ENEMIES, SCOREBOARD_SPELLS_PER_ENEMY, SCOREBOARD_SPELL_ICONS,
  canonicalSpell, buildScoreboardModel, scoreboardAction, scoreboardRequestBody, scoreboardUnavailableText,
} from '../public/scoreboard-ui-core.mjs';
import {
  NATIVE_SCOREBOARD_GEOMETRY, LANE_ORDER, computeScoreboardGeometry, buildNativeScoreboardModel,
  hitTestNativeScoreboard, nativeScoreboardAction, nativeScoreboardRequestBody, parseScoreboardClickMessage,
} from '../public/native-scoreboard.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const COACH_DIR = join(HERE, '..');
const DESKTOP_DIR = join(COACH_DIR, '..', 'desktop');
const read = (...parts) => readFileSync(join(...parts), 'utf8');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`  ok  ${name}`); }
  catch (error) { failures.push({ name, error }); console.error(`FAIL  ${name}\n      ${error?.stack || error}`); }
}
function assert(cond, message) { if (!cond) throw new Error(message || '断言失败'); }
function eq(actual, expected, message) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message || '值不相等'}：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
}
function matches(text, re, message) { if (!re.test(text)) throw new Error(message || `缺少匹配 ${re}`); }

const ENEMIES = [
  { unitKey: '202', championId: 202, name: '烬', portrait: 'assets/champions/202.png', position: 'BOTTOM', summoners: [{ key: '闪现', name: '闪现', icon: '' }, { key: '治疗', name: '治疗', icon: '' }] },
  { unitKey: '103', championId: 103, name: '阿狸', portrait: 'assets/champions/103.png', position: 'MIDDLE', summoners: [{ key: '闪现', name: '闪现', icon: '' }, { key: '引燃', name: '引燃', icon: '' }] },
  { unitKey: '238', championId: 238, name: '劫', portrait: 'assets/champions/238.png', position: 'JUNGLE', summoners: [{ key: '闪现', name: '闪现', icon: '' }, { key: '传送', name: '传送', icon: '' }] },
  { unitKey: '81', championId: 81, name: '伊泽瑞尔', portrait: 'assets/champions/81.png', position: 'BOTTOM', summoners: [{ key: '闪现', name: '闪现', icon: '' }, { key: '屏障', name: '屏障', icon: '' }] },
  { unitKey: '84', championId: 84, name: '阿卡丽', portrait: 'assets/champions/84.png', position: 'TOP', summoners: [{ key: '治疗', name: '治疗', icon: '' }, { key: '虚弱', name: '虚弱', icon: '' }] },
];

function timer(over = {}) {
  return {
    id: 'ft-t-1', enemyId: '202', enemyUnitKey: '202', championId: 202, championName: '烬',
    spellKey: '闪现', spellName: '闪现', spellIcon: '', source: 'scoreboard', sourceLabel: '计分板上报',
    cooldownSec: 300, baseCooldownSec: 300, readyAtGameTime: 400, changedAtGameTime: 100,
    hideAtGameTime: 405, reportedAt: 1000, reportedGameTime: 100, revision: 1, canAdjust: true, canExtend: false,
    ...over,
  };
}

function stateFor({ gameTime = 100, timers = [], sessionId = 'demo-s1', status = 'connected', mode = 'auto', enemies = ENEMIES, flashGameTime, ownTeam = 'ORDER' } = {}) {
  return {
    status,
    mode,
    snapshot: {
      gameTime,
      own: { team: ownTeam },
      enemies: enemies.map(e => ({
        championId: Number(e.championId), apiId: e.apiId || '', name: e.name, portrait: e.portrait,
        ...(e.team ? { team: e.team } : {}), position: e.position, summoners: e.summoners.map(s => ({ ...s })),
      })),
      enemyWatch: enemies.map(e => ({
        unitKey: e.unitKey, championId: e.championId, name: e.name, portrait: e.portrait, position: e.position,
        summoners: e.summoners.map(s => ({ kind: 'summoner', ...s, cooldownSec: s.cooldownSec || 300, tracked: true })),
        abilities: [],
      })),
    },
    flash: {
      sessionId, version: 1, clockBasis: 'game', gameTime: flashGameTime === undefined ? gameTime : flashGameTime,
      baseCooldownSec: 300, adjustStepSec: 10, urgentSec: 15, readyDisplayMs: 5000, minRemainingMs: 1000, timers,
    },
  };
}

function rowOf(model, enemyId) { return model.rows.find(row => !row.placeholder && String(row.enemyId) === String(enemyId)); }
function cellOf(model, enemyId, spellKey) {
  const row = rowOf(model, enemyId);
  return row ? row.cells.find(cell => cell.spellKey === spellKey) : null;
}

await test('召唤师技能名规整：中文/英文/别名/技能 ID 都能落到统一中文名', async () => {
  eq(canonicalSpell('闪现'), '闪现', '中文闪现');
  eq(canonicalSpell({ key: '幽灵疾步' }), '疾跑', '别名幽灵疾步');
  eq(canonicalSpell('Flash'), '闪现', '英文 Flash');
  eq(canonicalSpell('治疗术'), '治疗', '治疗术别名');
  eq(canonicalSpell('14'), '引燃', '技能 ID');
  eq(canonicalSpell('清晰术'), '清晰术', '清晰术保留');
  eq(canonicalSpell('未知技能'), '', '未知技能返回空');
  eq(canonicalSpell(''), '', '空返回空');
  eq(canonicalSpell(null), '', 'null 返回空');
});

await test('升级版技能名（原初惩戒/解封的传送）识别，计分板槽位不前移，真实闪现点击可上报', async () => {
  const WIDE_UP = { width: 1920, height: 1080, globalScale: 0.05, mirrored: true };
  eq(canonicalSpell('原初惩戒'), '惩戒', '原初惩戒→惩戒');
  eq(canonicalSpell({ key: '解封的传送' }), '传送', '解封的传送→传送');
  eq(canonicalSpell('SummonerSmite'), '惩戒', '英文原始名 SummonerSmite');
  eq(canonicalSpell('Unleashed Teleport'), '传送', '英文升级传送');
  eq(canonicalSpell('雪球'), '', '未知技能仍返回空');
  const upgraded = [
    { unitKey: '999', championId: 999, name: '测试未知', position: 'TOP', summoners: [{ key: '未知技能', name: '未知技能', icon: '' }, { key: '闪现', name: '闪现', icon: '' }] },
    { unitKey: '56', championId: 56, name: '魔腾', position: 'JUNGLE', summoners: [{ key: '原初惩戒', name: '原初惩戒', icon: '' }, { key: '闪现', name: '闪现', icon: '' }] },
    { unitKey: '90', championId: 90, name: '玛尔扎哈', position: 'MIDDLE', summoners: [{ key: '解封的传送', name: '解封的传送', icon: '' }, { key: '闪现', name: '闪现', icon: '' }] },
    { unitKey: '57', championId: 57, name: '茂凯', position: 'UTILITY', summoners: [{ key: '闪现', name: '闪现', icon: '' }, { key: '闪现', name: '闪现', icon: '' }] },
    { unitKey: '202', championId: 202, name: '烬', position: 'BOTTOM', summoners: [{ key: '闪现', name: '闪现', icon: '' }, { key: '治疗', name: '治疗', icon: '' }] },
  ];
  const model = buildNativeScoreboardModel(stateFor({ gameTime: 100, enemies: upgraded }), WIDE_UP, 0);
  eq(model.rows.map(r => r.enemyId), ['999', '56', '90', '202', '57'], '行序：上单→打野→中单→下路→辅助');
  const noct = rowOf(model, '56');
  eq(noct.cells.map(c => c.spellKey), ['惩戒', '闪现'], '魔腾：上格=惩戒、下格=闪现');
  eq(noct.cells.map(c => c.placeholder), [false, false], '魔腾两格都可用');
  const malz = rowOf(model, '90');
  eq(malz.cells.map(c => c.spellKey), ['传送', '闪现'], '玛尔扎哈：上格=传送、下格=闪现');
  eq(malz.cells.map(c => c.placeholder), [false, false], '玛尔扎哈两格都可用');
  const unknown = rowOf(model, '999');
  eq(unknown.cells.map(c => c.spellKey), ['', '闪现'], '无法识别的技能占住自己的上格，闪现不前移');
  eq(unknown.cells.map(c => c.placeholder), [true, false], '未知技能占位、下格闪现仍可点');
  const dup = rowOf(model, '57');
  eq(dup.cells.map(c => c.spellKey), ['闪现', ''], '重复技能只保留第一格，第二格占位');
  eq(dup.cells.map(c => c.placeholder), [false, true], '重复槽占位不换格');
  // 20:20 / 20:22 实机点击（右队第 2 行魔腾、第 3 行玛尔扎哈，x≈978-984）：下格才是真实闪现。
  const noctLower = nativeScoreboardAction(model, 981, 434, 'left');
  eq(noctLower.type, 'report', '点魔腾下格闪现应上报');
  eq(noctLower.payload, { action: 'report_flash', enemyId: '56', spellKey: '闪现', source: 'scoreboard' }, '魔腾下格=闪现');
  eq(nativeScoreboardAction(model, 978, 405, 'left').payload.spellKey, '惩戒', '魔腾上格=惩戒');
  const malzLower = nativeScoreboardAction(model, 980, 512, 'left');
  eq(malzLower.type, 'report', '点玛尔扎哈下格闪现应上报');
  eq(malzLower.payload, { action: 'report_flash', enemyId: '90', spellKey: '闪现', source: 'scoreboard' }, '玛尔扎哈下格=闪现');
  eq(nativeScoreboardAction(model, 979, 477, 'left').payload.spellKey, '传送', '玛尔扎哈上格=传送');
  // 未知技能行（上单，第 1 行 311..387）：下格真实闪现照常上报，上格未知技能无动作。
  const unkLower = nativeScoreboardAction(model, 978, 368, 'left');
  eq(unkLower.type, 'report', '未知技能行的下格闪现应上报');
  eq(unkLower.payload.spellKey, '闪现', '未知技能行下格=闪现');
  eq(nativeScoreboardAction(model, 978, 330, 'left').type, 'none', '未知技能上格不可计时');
  // 20:20:16 重复左键同一闪现：已计时（不重复建记录）。
  const cooling = buildNativeScoreboardModel(stateFor({ gameTime: 100, enemies: upgraded, timers: [timer({ id: 'ft-t-2', enemyId: '56', enemyUnitKey: '56', championId: 56, championName: '魔腾', spellKey: '闪现', spellName: '闪现' })] }), WIDE_UP, 0);
  const again = nativeScoreboardAction(cooling, 984, 434, 'left');
  eq(again.type, 'none', '已计时的闪现再点不重复');
  eq(again.already, true, '提示正在计时');
});

await test('5×2 网格：5 名敌方 × 2 个召唤师技能，图标/头像相对路径补全', async () => {
  const model = buildScoreboardModel(stateFor({ gameTime: 100 }));
  eq(SCOREBOARD_MAX_ENEMIES, 5, '最大敌方数');
  eq(SCOREBOARD_SPELLS_PER_ENEMY, 2, '每敌技能数');
  assert(model.visible, '有对局时钟与会话时应可见');
  eq(model.rows.length, 5, '固定 5 行');
  eq(model.rows.filter(r => r.placeholder).length, 0, '5 名敌方时无占位行');
  const row = rowOf(model, '202');
  assert(row, '应有 202 行');
  eq(row.name, '烬', '英雄名');
  eq(row.cells.map(c => c.spellKey), ['闪现', '治疗'], '两个技能按顺序');
  eq(row.cells[0].spellIcon, '/assets/build-icons/spells/4.png', '闪现图标');
  eq(row.cells[1].spellIcon, '/assets/build-icons/spells/7.png', '治疗图标');
  assert(cellOf(model, '202', '闪现').cellEnabled && cellOf(model, '202', '治疗').cellEnabled, '未计时格子可点击');
  eq(cellOf(model, '202', '闪现').state, 'idle', '初始 idle');
  eq(cellOf(model, '202', '闪现').clockText, '', '未计时无时钟文本');
  eq(SCOREBOARD_SPELL_ICONS['闪现'], 'assets/build-icons/spells/4.png', '图标表');
});

await test('人数不足 5 人时补占位行；缺技能时补占位格且不可点击', async () => {
  const few = [
    { ...ENEMIES[0] },
    { unitKey: '103', championId: 103, name: '阿狸', position: 'MIDDLE', summoners: [{ key: '闪现', name: '闪现', icon: '' }] },
  ];
  const model = buildScoreboardModel(stateFor({ gameTime: 100, enemies: few }));
  eq(model.rows.length, 5, '仍为 5 行');
  eq(model.rows[2].placeholder, true, '第 3 行为占位行');
  assert(model.rows[2].cells.every(c => c.placeholder && c.state === 'disabled' && !c.cellEnabled), '占位行格子全部禁用');
  const row = rowOf(model, '103');
  eq(row.cells.map(c => c.placeholder), [false, true], '第二个技能为占位格');
  assert(!row.cells[1].cellEnabled, '占位格禁用');
  eq(scoreboardAction(model, '103', '\u0000', 'click').type, 'none', '占位格无动作');
  eq(scoreboardAction(model, '103', '治疗', 'click').type, 'none', '不存在的技能无动作');
});

await test('无可靠 gameTime / 未在对局 / 无会话时必须不可见且禁用所有格子', async () => {
  for (const gt of [0, -1, Number.NaN, null, undefined]) {
    const state = stateFor({ gameTime: 100 });
    state.snapshot.gameTime = gt;
    const model = buildScoreboardModel(state);
    assert(!model.visible, `gameTime=${gt} 应不可见`);
    assert(model.message.includes('对局时钟') || model.message.includes('gameTime'), `应提示缺少对局时钟：${model.message}`);
    assert(model.rows.every(r => r.cells.every(c => !c.cellEnabled)), '所有格子禁用');
    eq(scoreboardAction(model, '202', '闪现', 'click').type, 'none', '不可见时无动作');
  }
  const idle = stateFor({ gameTime: 100 });
  idle.status = 'idle';
  const idleModel = buildScoreboardModel(idle);
  assert(!idleModel.visible, '非对局状态不可见');
  assert(idleModel.message.includes('未检测到进行中的对局'), '提示未在对局');
  const noSnap = stateFor({ gameTime: 100 });
  noSnap.snapshot = null;
  assert(!buildScoreboardModel(noSnap).visible, '无快照不可见');
  const noSession = stateFor({ gameTime: 100 });
  noSession.flash.sessionId = '';
  const noSessionModel = buildScoreboardModel(noSession);
  assert(!noSessionModel.visible, '无会话不可见');
  assert(noSessionModel.message.includes('尚未就绪'), '提示会话未就绪');
});

await test('倒计时只走游戏时钟：不同本地时间 nowMs 结果完全一致，暂停时冻结', async () => {
  const timers = [timer()];
  const state = stateFor({ gameTime: 100, timers });
  const modelA = buildScoreboardModel(state, 0);
  const modelB = buildScoreboardModel(state, 9_999_999_999);
  const a = cellOf(modelA, '202', '闪现');
  const b = cellOf(modelB, '202', '闪现');
  eq(a.clockText, '05:00', '初始 300 秒');
  eq(a.view.remainingMs, 300000, '剩余毫秒');
  eq(a.clockText, b.clockText, '本地时钟不同但显示一致');
  eq(a.state, b.state, '本地时钟不同但状态一致');
  eq(a.view.remainingMs, b.view.remainingMs, '本地时钟不同但剩余毫秒一致');
  // 模拟游戏暂停：gameTime 固定，但本地时间流逝 10 分钟
  const paused = buildScoreboardModel(stateFor({ gameTime: 390, timers }), 0);
  const pausedLater = buildScoreboardModel(stateFor({ gameTime: 390, timers }), 600_000);
  eq(cellOf(paused, '202', '闪现').clockText, '00:10', '暂停时显示 00:10');
  eq(cellOf(pausedLater, '202', '闪现').clockText, '00:10', '暂停后本地时间流逝仍冻结在 00:10');
  eq(cellOf(pausedLater, '202', '闪现').view.remainingMs, 10000, '暂停时剩余毫秒不减少');
});

await test('紧急边界：剩余 16 秒 cooling、15 秒 urgent；到点 ready 显示 UP，5 秒后收起且不可再点', async () => {
  const timers = [timer({ readyAtGameTime: 400, hideAtGameTime: 405 })];
  const cooling = cellOf(buildScoreboardModel(stateFor({ gameTime: 384, timers })), '202', '闪现');
  eq(cooling.state, 'cooling', '16 秒仍非紧急');
  eq(cooling.clockText, '00:16', '16 秒文本');
  const urgent = cellOf(buildScoreboardModel(stateFor({ gameTime: 385, timers })), '202', '闪现');
  eq(urgent.state, 'urgent', '15 秒进入紧急');
  eq(urgent.clockText, '00:15', '15 秒文本');
  const almost = cellOf(buildScoreboardModel(stateFor({ gameTime: 399.2, timers })), '202', '闪现');
  eq(almost.view.remainingMs, 800, '399.2 时剩余 800ms');
  eq(almost.clockText, '00:01', '向上取整为 00:01');
  const ready = cellOf(buildScoreboardModel(stateFor({ gameTime: 400, timers })), '202', '闪现');
  eq(ready.state, 'ready', '到点 ready');
  eq(ready.clockText, 'UP', '到点显示 UP');
  assert(ready.cellEnabled, 'ready 时仍可右键/长按清除');
  const expired = buildScoreboardModel(stateFor({ gameTime: 405, timers }));
  const hiddenCell = cellOf(expired, '202', '闪现');
  eq(hiddenCell.state, 'idle', '收起后回 idle');
  eq(hiddenCell.clockText, '', '收起后无文本');
  eq(hiddenCell.timerId, null, '收起后无 timerId');
  assert(!hiddenCell.cellEnabled, '收起但服务端尚未清理时禁用格子避免重复上报');
  eq(expired.timerCount, 0, '不再计入 timerCount');
});

await test('两个召唤师技能各自独立计时（同一敌人）', async () => {
  const timers = [
    timer({ id: 'ft-flash', spellKey: '闪现', spellName: '闪现', readyAtGameTime: 400, hideAtGameTime: 405 }),
    timer({ id: 'ft-heal', spellKey: '治疗', spellName: '治疗', spellIcon: '', readyAtGameTime: 630, hideAtGameTime: 635 }),
  ];
  const model = buildScoreboardModel(stateFor({ gameTime: 390, timers }));
  const flashCell = cellOf(model, '202', '闪现');
  const healCell = cellOf(model, '202', '治疗');
  eq(flashCell.clockText, '00:10', '闪现 10 秒');
  eq(flashCell.state, 'urgent', '闪现紧急');
  eq(healCell.clockText, '04:00', '治疗 4 分钟');
  eq(healCell.state, 'cooling', '治疗普通冷却');
  eq(model.timerCount, 2, '两条计时');
  // 同敌人 103 的两个技能不受影响，仍可分别上报
  eq(scoreboardAction(model, '103', '闪现', 'click').type, 'report', '103 闪现可上报');
  eq(scoreboardAction(model, '103', '引燃', 'click').type, 'report', '103 引燃可上报');
  // 治疗单独清除后闪现仍保留
  const clearHeal = scoreboardAction(model, '202', '治疗', 'clear');
  eq(clearHeal.type, 'clear', '清除治疗');
  eq(clearHeal.payload, { action: 'clear_flash', id: 'ft-heal' }, '清除 payload');
  const after = buildScoreboardModel(stateFor({ gameTime: 390, timers: [timers[0]] }));
  eq(cellOf(after, '202', '闪现').clockText, '00:10', '清除治疗不影响闪现');
  eq(cellOf(after, '202', '治疗').state, 'idle', '治疗回到 idle');
});

await test('点击动作：未计时 → report（scoreboard 来源），已计时 → 不重复计时并提示，右键/长按 → clear', async () => {
  const idle = buildScoreboardModel(stateFor({ gameTime: 100 }));
  const report = scoreboardAction(idle, '202', '闪现', 'click');
  eq(report.type, 'report', '未计时点击生成 report');
  eq(report.payload, { action: 'report_flash', enemyId: '202', spellKey: '闪现', source: 'scoreboard' }, 'report payload');
  eq(scoreboardRequestBody(report, idle.sessionId), {
    action: 'report_flash', enemyId: '202', spellKey: '闪现', source: 'scoreboard', sessionId: 'demo-s1',
  }, '补 sessionId');
  eq(scoreboardRequestBody(report, ''), null, '无会话不构造请求');
  eq(scoreboardRequestBody({ type: 'none' }, 'demo-s1'), null, 'none 不构造请求');
  const reportHeal = scoreboardAction(idle, '202', '治疗', 'click');
  eq(reportHeal.payload.spellKey, '治疗', '治疗同样可上报');

  const withTimer = buildScoreboardModel(stateFor({ gameTime: 100, timers: [timer()] }));
  const again = scoreboardAction(withTimer, '202', '闪现', 'click');
  eq(again.type, 'none', '已计时点击不重复计时');
  assert(again.reason.includes('已在计时') && again.reason.includes('长按或右键'), '提示已计时与清除方式');
  const clear = scoreboardAction(withTimer, '202', '闪现', 'clear');
  eq(clear.type, 'clear', '已计时清除');
  eq(clear.payload, { action: 'clear_flash', id: 'ft-t-1' }, 'clear payload');
  eq(scoreboardRequestBody(clear, withTimer.sessionId).action, 'clear_flash', 'clear 请求体');
  const noop = scoreboardAction(idle, '202', '闪现', 'clear');
  eq(noop.type, 'none', '未计时清除无动作');
  assert(noop.reason.includes('还没有计时'), '未计时清除提示');
  eq(scoreboardAction(idle, '999', '闪现', 'click').type, 'none', '未知敌人无动作');
  assert(scoreboardAction(idle, '202', '屏障', 'click').reason.includes('不在当前计分板'), '不存在的技能提示');
});

await test('主界面不可用提示文本按对局状态切换', async () => {
  assert(scoreboardUnavailableText({ status: 'idle' }).includes('未检测到进行中的对局'), '未在对局提示');
  assert(scoreboardUnavailableText({ status: 'connected', snapshot: { gameTime: 0 } }).includes('gameData.gameTime'), '缺时钟提示');
  eq(scoreboardUnavailableText({ status: 'connected', snapshot: { gameTime: 120 } }), '', '正常返回空');
});

const WIDE = { width: 1920, height: 1080, globalScale: 0.05, mirrored: true };

await test('原生计分板几何：公式与 1920x1080（GlobalScale=0.05 实机截图标定）/ 1280x720 缩放', async () => {
  const g = computeScoreboardGeometry(WIDE);
  assert(g, '应返回几何');
  eq(g.unit, 1, 'unit');
  assert(Math.abs(g.growth - 1.026) < 1e-9, 'growth = 1 + 0.52 × 0.05');
  // 2026-12-30 03:19 实机截图（1920×1080，GlobalScale=0.05）：行距 76、行心 349/425/501/577/653、
  // 行顶 311、行 5 底 691、面板宽 1155。
  assert(Math.abs(g.pitch - 76) < 1e-3, 'pitch = 76（实测行距）');
  assert(Math.abs(g.panelBottom - 691) < 1e-6, 'panelBottom');
  assert(Math.abs(g.panelTop - 311) < 1e-3, 'panelTop');
  eq(g.centreX, 960, 'centreX');
  assert(Math.abs(g.panelWidth - 1155) < 1e-3, 'panelWidth');
  eq(g.mirrored, true, 'mirrored');
  const s = computeScoreboardGeometry({ width: 1280, height: 720, globalScale: 0, mirrored: false });
  assert(Math.abs(s.unit - 2 / 3) < 1e-9, '1280 unit');
  assert(Math.abs(s.pitch - 49.3827333) < 1e-4, '1280 pitch');
  assert(Math.abs(s.panelBottom - 460.6666667) < 1e-4, '1280 panelBottom');
  assert(Math.abs(s.panelTop - 213.7530) < 1e-3, '1280 panelTop');
  assert(Math.abs(s.panelWidth - 750.4873333) < 1e-3, '1280 panelWidth');
  eq(computeScoreboardGeometry({ width: 10, height: 10 }), null, '无效尺寸返回 null');
  const clamped = computeScoreboardGeometry({ width: 1920, height: 1080, globalScale: 5, mirrored: 1 });
  assert(Math.abs(clamped.growth - 1.52) < 1e-9, 'GlobalScale 夹到 1');
});

await test('原生计分板命中框：1920×1080 / GlobalScale=0.05 下按实机截图与真实点击坐标校准', async () => {
  const model = buildNativeScoreboardModel(stateFor({ gameTime: 100 }), WIDE, 0);
  const rows = model.rows;
  // 敌人在右侧（CHAOS），技能图标实测 x=969..994、上格 c-26..c-1、下格 c+1..c+26。
  eq(rows.map(r => r.enemyId), ['84', '238', '103', '202', '81'], '行序：上单→打野→中单→下路→辅助');
  for (let i = 0; i < 5; i += 1) {
    const expectedTop = [311, 387, 463, 539, 615][i];
    assert(Math.abs(rows[i].rowTop - expectedTop) < 0.01, `第 ${i + 1} 行行顶 ${rows[i].rowTop}`);
    assert(Math.abs((rows[i].rowTop + rows[i].rowBottom) / 2 - [349, 425, 501, 577, 653][i]) < 0.01, `第 ${i + 1} 行中心`);
    for (const cell of rows[i].cells) {
      assert(cell.rect.left <= 969 && cell.rect.right >= 994, `第 ${i + 1} 行技能列 x 应完整覆盖 969..994：${cell.rect.left}..${cell.rect.right}`);
      assert(cell.rect.right < 1000, '不应越过右侧符文列');
    }
    assert(Math.abs(rows[i].cells[0].rect.bottom - rows[i].cells[1].rect.top) < 1e-9, '上下格以行中心相接');
  }
  // 03:15 实机点击日志（left 974..983, y=326/355/398/433/482/513/516）：逐行上格/下格都应命中对应技能。
  const cases = [
    [978, 326, '84', '治疗', '第 1 行上格'],
    [978, 355, '84', '虚弱', '第 1 行下格'],
    [978, 398, '238', '闪现', '第 2 行上格'],
    [978, 433, '238', '传送', '第 2 行下格'],
    [978, 482, '103', '闪现', '第 3 行上格'],
    [978, 513, '103', '引燃', '第 3 行下格'],
    [978, 516, '103', '引燃', '第 3 行下格偏下'],
  ];
  for (const [x, y, enemyId, spellKey, label] of cases) {
    const hit = nativeScoreboardAction(model, x, y, 'left');
    eq(hit.type, 'report', `${label} 应命中上报`);
    eq(hit.payload.enemyId, enemyId, `${label} 敌人`);
    eq(hit.payload.spellKey, spellKey, `${label} 技能`);
    eq(hit.payload.source, 'scoreboard', `${label} 来源`);
  }
  // 图标外缘与行间不应误判：行 1 上方 310、行 5 下方 693 落到空处；中线 960 不在任何技能列内。
  eq(nativeScoreboardAction(model, 978, 310, 'left').miss, true, '行 1 上方不命中');
  eq(nativeScoreboardAction(model, 978, 693, 'left').miss, true, '行 5 下方不命中');
  eq(nativeScoreboardAction(model, 960, 349, 'left').miss, true, '中线不命中');
});

await test('原生计分板命中框：右队按上单/打野/中单/下路/辅助排序，5×2 双技能上下独立', async () => {
  const state = stateFor({ gameTime: 100 });
  const g = computeScoreboardGeometry(WIDE);
  const model = buildNativeScoreboardModel(state, WIDE, 0);
  assert(model.visible, '应可见');
  eq(model.rows.length, 5, '5 行');
  eq(model.rows.map(r => r.enemyId), ['84', '238', '103', '202', '81'], '按分路排序');
  eq(model.rows.map(r => r.index), [0, 1, 2, 3, 4], '行索引');
  assert(model.rows.every(r => r.side === 'right'), '敌方 CHAOS 在右侧');
  const row = model.rows[3];
  eq(row.enemyId, '202', '下路行');
  const p = g.pitch;
  const expectedX = [g.centreX + NATIVE_SCOREBOARD_GEOMETRY.rightFromCentre * p, g.centreX + NATIVE_SCOREBOARD_GEOMETRY.rightToCentre * p];
  // 原生计分板行内上格=第一个技能(summonerSpellOne)，下格=第二个技能(summonerSpellTwo)。
  eq(row.cells.map(c => c.spellKey), ['闪现', '治疗'], '上格为第一技能、下格为第二技能');
  assert(Math.abs(row.cells[0].rect.left - expectedX[0]) < 1e-6 && Math.abs(row.cells[0].rect.right - expectedX[1]) < 1e-6, '技能列 x 范围');
  assert(row.cells[0].rect.bottom <= row.cells[1].rect.top + 1e-9, '上下不重叠');
  assert(Math.abs(row.cells[0].rect.top - row.rowTop) < 1e-6, '上格 y 起点');
  assert(Math.abs(row.cells[1].rect.top - (row.rowTop + 0.5 * p)) < 1e-6, '上下分界 0.5p（行中心）');
  const c1 = row.cells[1];
  const hit = nativeScoreboardAction(model, (c1.rect.left + c1.rect.right) / 2, (c1.rect.top + c1.rect.bottom) / 2, 'left');
  eq(hit.type, 'report', '点下格技能应计时');
  eq(hit.payload, { action: 'report_flash', enemyId: '202', spellKey: '治疗', source: 'scoreboard' }, '下格=第二技能 payload');
  const withFlash = buildNativeScoreboardModel(stateFor({
    gameTime: 100,
    timers: [timer({ enemyId: '202', enemyUnitKey: '202', championId: 202, spellKey: '闪现', spellName: '闪现' })],
  }), WIDE, 0);
  const r2 = withFlash.rows[3];
  eq(r2.cells[0].state, 'cooling', '上格闪现冷却');
  eq(r2.cells[1].state, 'idle', '下格治疗仍可计时');
  eq(nativeScoreboardAction(withFlash, (r2.cells[0].rect.left + r2.cells[0].rect.right) / 2, (r2.cells[0].rect.top + r2.cells[0].rect.bottom) / 2, 'left').already, true, '重复左键不重置');
  eq(nativeScoreboardAction(withFlash, (r2.cells[1].rect.left + r2.cells[1].rect.right) / 2, (r2.cells[1].rect.top + r2.cells[1].rect.bottom) / 2, 'left').payload.spellKey, '治疗', '另一技能仍开始计时');
});

await test('原生计分板命中框：蓝队在左，未镜像靠左缘、镜像靠中线；own.team 回退判定', async () => {
  const mk = (extra = {}) => stateFor({
    gameTime: 100, ownTeam: 'CHAOS',
    enemies: ENEMIES.map(e => ({ ...e, team: 'ORDER' })),
    ...extra,
  });
  const g = computeScoreboardGeometry({ width: 1920, height: 1080, globalScale: 0, mirrored: false });
  const unmirrored = buildNativeScoreboardModel(mk(), g, 0);
  assert(unmirrored.rows.every(r => r.side === 'left'), 'ORDER 在左侧');
  const panelLeft = g.centreX - g.panelWidth / 2;
  const p = g.pitch;
  const c = unmirrored.rows[3].cells[0];
  assert(Math.abs(c.rect.left - (panelLeft + 0.50 * p)) < 1e-6, '左队未镜像 x 起点');
  assert(Math.abs(c.rect.right - (panelLeft + 0.94 * p)) < 1e-6, '左队未镜像 x 终点');
  eq(nativeScoreboardAction(unmirrored, (c.rect.left + c.rect.right) / 2, (c.rect.top + c.rect.bottom) / 2, 'left').enemyId, '202', '左队命中');
  const mirrored = buildNativeScoreboardModel(mk(), { ...g, mirrored: true }, 0);
  const cm = mirrored.rows[3].cells[0];
  assert(Math.abs(cm.rect.left - (g.centreX - 0.48 * p)) < 1e-6, '左队镜像 x 起点');
  assert(Math.abs(cm.rect.right - (g.centreX - 0.07 * p)) < 1e-6, '左队镜像 x 终点');
  eq(nativeScoreboardAction(mirrored, (cm.rect.left + cm.rect.right) / 2, (cm.rect.top + cm.rect.bottom) / 2, 'left').enemyId, '202', '左队镜像命中');
  const fallback = stateFor({ gameTime: 100, ownTeam: 'CHAOS' });
  const fm = buildNativeScoreboardModel(fallback, WIDE, 0);
  assert(fm.rows.every(r => r.side === 'left'), 'own.team=CHAOS 时未带 team 的敌方默认在左');
});

await test('原生计分板动作：未命中不提示、右键清除、已计时不重置、请求体与消息解析', async () => {
  const state = stateFor({
    gameTime: 100,
    timers: [timer({ enemyId: '202', enemyUnitKey: '202', championId: 202, spellKey: '闪现', spellName: '闪现' })],
  });
  const model = buildNativeScoreboardModel(state, WIDE, 0);
  eq(hitTestNativeScoreboard(model, 1, 1), null, '空白处未命中');
  const miss = nativeScoreboardAction(model, 1, 1, 'left');
  eq(miss.type, 'none', '未命中类型');
  eq(miss.miss, true, '未命中标记');
  const row = model.rows[3];
  const flash = row.cells[0];
  const heal = row.cells[1];
  eq(flash.timerId, 'ft-t-1', '闪现(上格)绑定已有计时');
  eq(flash.state, 'cooling', '闪现冷却态');
  eq(heal.state, 'idle', '治疗(下格)未计时');
  assert(flash.clockText && flash.clockText !== 'idle', '显示冷却文本');
  const already = nativeScoreboardAction(model, (flash.rect.left + flash.rect.right) / 2, (flash.rect.top + flash.rect.bottom) / 2, 'left');
  eq(already.type, 'none', '重复左键无动作');
  eq(already.already, true, '已计时标记');
  assert(already.reason.includes('右键'), '提示右键清除');
  const clear = nativeScoreboardAction(model, (flash.rect.left + flash.rect.right) / 2, (flash.rect.top + flash.rect.bottom) / 2, 'right');
  eq(clear.type, 'clear', '右键清除');
  eq(clear.payload, { action: 'clear_flash', id: 'ft-t-1' }, '清除 payload');
  const report = nativeScoreboardAction(model, (heal.rect.left + heal.rect.right) / 2, (heal.rect.top + heal.rect.bottom) / 2, 'left');
  eq(nativeScoreboardRequestBody(report, 's-1'), { action: 'report_flash', enemyId: '202', spellKey: '治疗', source: 'scoreboard', sessionId: 's-1' }, '上报请求体');
  eq(nativeScoreboardRequestBody(clear, 's-1'), { action: 'clear_flash', id: 'ft-t-1', sessionId: 's-1' }, '清除请求体');
  eq(nativeScoreboardRequestBody(report, ''), null, '无 session 返回 null');
  eq(nativeScoreboardRequestBody({ type: 'none', payload: { action: 'report_flash' } }, 's-1'), null, '非 report/clear 返回 null');
  const partial = stateFor({ gameTime: 100, enemies: [{ ...ENEMIES[0], summoners: [ENEMIES[0].summoners[0]] }] });
  const pm = buildNativeScoreboardModel(partial, WIDE, 0);
  const pc = pm.rows[0].cells[1];
  eq(pc.placeholder, true, '第二格占位');
  eq(hitTestNativeScoreboard(pm, (pc.rect.left + pc.rect.right) / 2, (pc.rect.top + pc.rect.bottom) / 2), null, '占位格不命中');
  const single = pm.rows[0].cells[0];
  eq(single.spellKey, '闪现', '仅一个技能时保留在可用格');
  eq(nativeScoreboardAction(pm, (single.rect.left + single.rect.right) / 2, (single.rect.top + single.rect.bottom) / 2, 'left').payload?.spellKey, '闪现', '单技能可点击');
  eq(parseScoreboardClickMessage('overlay-scoreboard-click:l:100,200,1920,1080,0.05,1'), { button: 'left', x: 100, y: 200, width: 1920, height: 1080, globalScale: 0.05, mirrored: true }, '解析左键');
  eq(parseScoreboardClickMessage('overlay-scoreboard-click:r:960,490,1920,1080,0,0'), { button: 'right', x: 960, y: 490, width: 1920, height: 1080, globalScale: 0, mirrored: false }, '解析右键');
  eq(parseScoreboardClickMessage('overlay-scoreboard-click:x:1,2,1920,1080,0,0'), null, '非法按键');
  eq(parseScoreboardClickMessage('overlay-scoreboard-click:l:1,2,3'), null, '参数不足');
  eq(parseScoreboardClickMessage('overlay-scoreboard-on'), null, '旧协议不解析');
  eq(buildNativeScoreboardModel(stateFor({ gameTime: 0 }), WIDE, 0).visible, false, '无 gameTime 不可见');
});

await test('桌面端 C#：复用现有 Tab 轮询 + 鼠标左右键观察；浮层保持穿透、不绘制遮挡层', async () => {
  const cs = read(DESKTOP_DIR, 'src', 'LoLCoachDesktop.cs');
  matches(cs, /GetAsyncKeyState\(0x09\)/, '应复用现有 Tab 轮询');
  matches(cs, /GetAsyncKeyState\(0x01\)/, '观察鼠标左键');
  matches(cs, /GetAsyncKeyState\(0x02\)/, '观察鼠标右键');
  matches(cs, /bool leftEdge = \(leftMouse && !_mouseLeftWasDown\) \|\| leftTap;/, '左键边沿');
  matches(cs, /bool rightEdge = \(rightMouse && !_mouseRightWasDown\) \|\| rightTap;/, '右键边沿');
  matches(cs, /short leftState = NativeMethods\.GetAsyncKeyState\(0x01\);/, '读取左键完整状态');
  matches(cs, /short rightState = NativeMethods\.GetAsyncKeyState\(0x02\);/, '读取右键完整状态');
  matches(cs, /bool leftTap = !leftMouse && \(leftState & 0x0001\) != 0;/, '最低位补获快速点击（左键）');
  matches(cs, /bool rightTap = !rightMouse && \(rightState & 0x0001\) != 0;/, '最低位补获快速点击（右键）');
  matches(cs, /PostScoreboardClick\(rightEdge \? "r" : "l", local\.X, local\.Y,/, '发送点击坐标/按键');
  matches(cs, /_overlay\.PointToClient\(Cursor\.Position\)/, '坐标换算为浮层内坐标');
  matches(cs, /RefreshGameHudSettings\(false\);/, '点击前刷新 HUD 设置');
  matches(cs, /GlobalScale/, '读取 GlobalScale');
  matches(cs, /MirroredScoreboard/, '读取 MirroredScoreboard');
  matches(cs, /"Config", "game\.cfg"/, '定位 game.cfg');
  matches(cs, /ShopCollectConfigDirs\(\)/, '优先复用商店热键配置目录收集定位 game.cfg');
  matches(cs, /hud settings not found/, '找不到 HUD 配置时记录日志');
  matches(cs, /hud settings read: GlobalScale=/, '读取成功记录 HUD 缩放/镜像日志');
  matches(cs, /internal void PostScoreboardClick\(string button, int x, int y, int width, int height, float globalScale, bool mirrored\)/, 'PostScoreboardClick 签名');
  matches(cs, /"overlay-scoreboard-click:" \+ button \+ ":"/, '消息格式');
  matches(cs, /PostWebMessageAsString\(message\)/, '发给 overlay');
  assert(!/SetInteractive/.test(cs), '不应再切换浮层穿透');
  assert(!/overlay-scoreboard:on|overlay-scoreboard:failed|overlay-scoreboard:off/.test(cs), '不再发送遮挡交互三态消息');
  matches(cs, /cp\.ExStyle \|= 0x00000020 \| 0x00000080 \| 0x08000000 \| 0x00080000;/, '浮层始终带 WS_EX_TRANSPARENT');
  assert(!/SetWindowsHookEx|uiohook|WH_KEYBOARD_LL|WH_MOUSE_LL/i.test(cs), '不引入新的全局钩子，沿用现有轮询');
});

await test('overlay 接线：解析 C# 点击消息，按原生计分板命中才 POST /api/flash，仅 toast 反馈', async () => {
  const js = read(COACH_DIR, 'public', 'overlay.js');
  matches(js, /from '\.\/native-scoreboard\.mjs'/, '引入原生计分板模块');
  matches(js, /parseScoreboardClickMessage\(message\)/, '解析点击消息');
  matches(js, /buildNativeScoreboardModel\(latestState, geometryInput, 0\)/, '模型 nowMs 固定 0，不把本地时钟用于倒计时');
  assert(!/buildNativeScoreboardModel\([^)]*Date\.now\(/.test(js), '不得把本地时钟传给计分板模型');
  matches(js, /nativeScoreboardAction\(model, click\.x, click\.y, click\.button\)/, '按坐标命中');
  matches(js, /nativeScoreboardRequestBody\(action, model\.sessionId\)/, '构造带会话请求体');
  matches(js, /fetch\('\/api\/flash'/, '调用 /api/flash');
  matches(js, /'x-live-coach': '1'/, '携带本机鉴权头');
  matches(js, /ov-sb-toast/, '小提示条');
  matches(js, /clearTimeout\(sbNoticeTimer\)/, '提示条自动收起');
  matches(js, /queueScoreboardClick\(click\)/, '点击进入队列');
  matches(js, /sbClickQueue/, '连点排队不丢弃');
  assert(!/ov-sb-panel|ov-sb-grid|data-sb-enemy|data-sb-spell|pointerdown|contextmenu|overlay-scoreboard:on|overlay-scoreboard:failed|overlay-scoreboard:off/.test(js), '不再绘制计分板网格/遮挡层，也不再有交互三态/长按');
});

await test('overlay 样式：根层与提示条穿透，不再存在计分板遮挡面板样式', async () => {
  const css = read(COACH_DIR, 'public', 'styles.css');
  matches(css, /\.game-overlay-body #gameOverlayRoot \{[^}]*pointer-events:\s*none;/, '根层鼠标穿透');
  matches(css, /\.ov-sb-toast \{[^}]*pointer-events:\s*none;/, '提示条不拦截鼠标');
  assert(!/\.ov-sb-panel|\.ov-sb-grid|\.ov-sb-cell|\.ov-sb-layer/.test(css), '旧遮挡网格样式已移除');
  const hex = read(COACH_DIR, 'public', 'hextech.css');
  matches(hex, /\.game-overlay-body \.ov-timers \{[^}]*width:\s*238px;/, '计时卡片缩窄到 238px');
  matches(hex, /\.game-overlay-body \.ov-timers \{[^}]*padding:\s*10px 10px 9px;/, '计时卡片内边距缩小');
  matches(hex, /\.game-overlay-body \.ov-timer-row \{[^}]*min-height:\s*34px;/, '计时行高缩小');
  matches(hex, /\.game-overlay-body \.ov-timer-txt b \{[^}]*font-size:\s*15px;/, '计时文本缩小');
});

await test('主界面与文档：原生计分板点击观察说明、不遮挡、无边框限制、无双技能网格', async () => {
  const html = read(COACH_DIR, 'public', 'index.html');
  matches(html, /id="flashSpell"/, '主界面有技能选择下拉');
  matches(html, /游戏原生计分板/, '主界面说明原生计分板点击');
  matches(html, /不再遮挡计分板/, '主界面说明不遮挡');
  matches(html, /右键清除/, '主界面说明右键清除');
  matches(html, /无边框窗口/, '主界面说明无边框限制');
  assert(!/5×2 网格/.test(html), '主界面不再说明自绘 5×2 网格');
  const app = read(COACH_DIR, 'public', 'app.mjs');
  matches(app, /flashTimerView\(t, now, flash\)/, '主界面用游戏时钟视图');
  matches(app, /canonicalSpell/, '技能名规整复用');
  const readme = read(DESKTOP_DIR, 'README.md');
  matches(readme, /计分板召唤师技能点击计时/, '桌面端文档记录功能');
  matches(readme, /点击观察/, '桌面端文档说明点击观察');
  matches(readme, /overlay-scoreboard-click/, '桌面端文档说明消息协议');
  matches(readme, /PostScoreboardClick/, '桌面端文档说明点击转发');
  matches(readme, /无边框窗口/, '桌面端文档说明无边框限制');
  assert(!/SetInteractive\(true\)/.test(readme), '桌面端文档不再描述关闭穿透');
  const liveReadme = read(COACH_DIR, 'README.md');
  matches(liveReadme, /native-scoreboard\.mjs/, '主 README 记录原生计分板模块');
  matches(liveReadme, /overlay-scoreboard-click/, '主 README 记录消息协议');
  matches(liveReadme, /不遮挡计分板/, '主 README 说明不遮挡');
});

await test('HTTP 全链路：演示对局点击两个技能各自计时、游戏时钟推进倒计时、清除独立', async () => {
  const port = 19800 + Math.floor(Math.random() * 300);
  const base = `http://127.0.0.1:${port}`;
  const dataDir = mkdtempSync(join(tmpdir(), 'coach-sb-'));
  let stderr = '';
  const child = spawn(process.execPath, [join(COACH_DIR, 'server.mjs'), '--port', String(port), '--data-dir', dataDir], {
    cwd: COACH_DIR,
    env: { ...process.env, LIVE_COACH_NO_OPEN: '1', LIVE_COACH_LIVE_PORT: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stderr.on('data', chunk => { stderr += String(chunk).slice(-400); });
  const postJson = async (path, body, headers = { 'content-type': 'application/json', 'x-live-coach': '1' }) => {
    const res = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
    let data = null;
    try { data = await res.json(); } catch { /* ignore */ }
    return { status: res.status, data };
  };
  const getState = async () => (await fetch(base + '/api/state')).json();
  try {
    let ready = false;
    for (let i = 0; i < 80; i += 1) {
      try { if ((await fetch(base + '/api/health')).ok) { ready = true; break; } } catch { /* retry */ }
      await sleep(200);
    }
    assert(ready, `测试服务器未就绪：${stderr.slice(-400)}`);
    const demo = await postJson('/api/mode', { mode: 'demo' });
    assert(demo.status === 200 && demo.data?.ok, `切入演示失败：${JSON.stringify(demo.data)}`);
    let state = null;
    for (let i = 0; i < 30; i += 1) {
      state = await getState();
      if (state?.snapshot?.gameTime > 0) break;
      await sleep(200);
    }
    assert(state?.snapshot?.gameTime > 0, `演示对局 gameTime 未就绪：${JSON.stringify(state?.snapshot?.gameTime)}`);
    eq(state.flash.clockBasis, 'game', 'flash 应标为 game 时钟');
    const model = buildScoreboardModel(state);
    assert(model.visible, `计分板模型应可见：${model.message}`);
    eq(model.rows.length, 5, '5 行网格');
    const row = model.rows.find(r => !r.placeholder && r.cells.length === 2 && r.cells.every(c => !c.placeholder && c.spellKey));
    assert(row, `演示对局应有带 2 个召唤师技能的敌方：${JSON.stringify(model.rows.map(r => r.placeholder ? null : r.cells.map(c => c.spellKey)))}`);
    assert(row.cells.every(c => c.state === 'idle'), '初始两格都未计时');

    // 点击第一个技能（闪现或任意一个）
    const spellA = row.cells[0].spellKey;
    const spellB = row.cells[1].spellKey;
    const actionA = scoreboardAction(model, row.enemyId, spellA, 'click');
    eq(actionA.type, 'report', '第一技能动作 report');
    const bodyA = scoreboardRequestBody(actionA, model.sessionId);
    eq(bodyA.source, 'scoreboard', '上报来源 scoreboard');
    const resA = await postJson('/api/flash', bodyA);
    assert(resA.status === 200 && resA.data?.ok, `第一技能上报失败：${resA.status} ${JSON.stringify(resA.data)}`);
    eq(resA.data.record.source, 'scoreboard', '记录来源 scoreboard');
    eq(resA.data.record.spellKey, spellA, '记录技能 A');
    eq(resA.data.record.clockBasis, 'game', '记录以游戏时钟为准');
    const recA = resA.data.record;
    const state2 = await getState();
    const model2 = buildScoreboardModel(state2);
    const cellA2 = cellOf(model2, row.enemyId, spellA);
    eq(cellA2.timerId, recA.id, '刷新后格子 A 绑定计时');
    eq(cellA2.timer.source, 'scoreboard', '格子计时来源');
    if (recA.readyAtGameTime > state2.snapshot.gameTime) {
      eq(cellA2.view.remainingMs, Math.round((recA.readyAtGameTime - state2.snapshot.gameTime) * 1000), '剩余时间由 gameTime 推导');
    }
    // 点击已计时格：不重复计时
    const again = scoreboardAction(model2, row.enemyId, spellA, 'click');
    eq(again.type, 'none', '再次点击不重复计时');

    // 同一敌人第二个技能独立计时
    const actionB = scoreboardAction(model2, row.enemyId, spellB, 'click');
    eq(actionB.type, 'report', '第二技能动作 report');
    const resB = await postJson('/api/flash', scoreboardRequestBody(actionB, model2.sessionId));
    assert(resB.status === 200 && resB.data?.ok, `第二技能上报失败：${resB.status} ${JSON.stringify(resB.data)}`);
    eq(resB.data.record.spellKey, spellB, '记录技能 B');
    assert(resB.data.record.id !== recA.id, '两条记录 ID 不同');
    const state3 = await getState();
    const model3 = buildScoreboardModel(state3);
    const enemyTimers = model3.rows.find(r => r.enemyId === row.enemyId).cells.filter(c => c.timerId).map(c => c.spellKey);
    eq(enemyTimers.sort(), [spellA, spellB].sort(), '同敌人两个技能各自计时');
    const clockA3 = cellOf(model3, row.enemyId, spellA).clockText;
    const clockB3 = cellOf(model3, row.enemyId, spellB).clockText;
    assert(clockA3 && clockB3, '两个技能都显示倒计时');

    // 等待游戏时钟推进，确认倒计时依据 gameTime 变化（而不是本地时钟）
    const gt3 = state3.snapshot.gameTime;
    let state4 = state3;
    for (let i = 0; i < 20; i += 1) {
      await sleep(250);
      state4 = await getState();
      if (state4.snapshot.gameTime > gt3) break;
    }
    assert(state4.snapshot.gameTime > gt3, `演示对局 gameTime 应推进：${gt3} -> ${state4.snapshot.gameTime}`);
    const model4 = buildScoreboardModel(state4);
    const cellA4 = cellOf(model4, row.enemyId, spellA);
    const timerA = state4.flash.timers.find(t => t.id === recA.id);
    if (timerA.readyAtGameTime > state4.snapshot.gameTime) {
      eq(cellA4.view.remainingMs, Math.round((timerA.readyAtGameTime - state4.snapshot.gameTime) * 1000), '推进后剩余时间仍严格按 gameTime 计算');
    }
    eq(cellA4.clockText, cellOf(buildScoreboardModel(state4, 123456789), row.enemyId, spellA).clockText, '不同本地时间参数不影响显示');

    // 右键/长按清除 A，B 仍保留
    const clearA = scoreboardAction(model4, row.enemyId, spellA, 'clear');
    eq(clearA.type, 'clear', '清除 A 动作');
    const resClear = await postJson('/api/flash', scoreboardRequestBody(clearA, model4.sessionId));
    assert(resClear.status === 200 && resClear.data?.ok, `清除 A 失败：${resClear.status} ${JSON.stringify(resClear.data)}`);
    const state5 = await getState();
    const model5 = buildScoreboardModel(state5);
    eq(cellOf(model5, row.enemyId, spellA).state, 'idle', 'A 清除后回到 idle');
    assert(cellOf(model5, row.enemyId, spellB).timerId, 'B 仍保留计时');
    eq(state5.flash.timers.filter(t => t.enemyId === row.enemyId).map(t => t.spellKey), [spellB], '服务端只剩 B');
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    await sleep(200);
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

console.log(`\n${failures.length ? 'FAILED' : 'PASS'} 计分板技能计时回归：${passed} 项通过${failures.length ? `，${failures.length} 项失败` : ''}`);
if (failures.length) {
  for (const f of failures) console.error(`\n✗ ${f.name}\n${f.error?.message || f.error}`);
  process.exit(1);
}
