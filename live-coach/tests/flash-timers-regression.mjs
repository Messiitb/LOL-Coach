// 运行：node live-coach/tests/flash-timers-regression.mjs
// 敌方闪现冷却估算器回归：纯逻辑 + 前端客户端（乱序/失败/切换会话）+ CoachSession 语音提醒 + 本机 HTTP 接口。
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CoachSession } from '../src/coach-core.mjs';
import {
  FlashTimerStore, computeFlashCooldownSec, formatFlashClock, parseGameTimeInput,
  canonicalSpellName,
  FLASH_BASE_COOLDOWN_SEC, FLASH_URGENT_SECONDS, FLASH_READY_DISPLAY_MS, FLASH_ADJUST_STEP_SEC,
} from '../src/flash-timers.mjs';
import { createFlashClient, flashTimerView, normalizeFlashState, flashClockText, EMPTY_FLASH_STATE } from '../public/flash-ui-core.mjs';
import { buildEnemyWatch } from '../src/decision-engine.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const COACH_DIR = join(HERE, '..');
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
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

function snapshot(gameTime, { enemies, enemyWatch, own = {} } = {}) {
  const baseEnemies = enemies ?? [{ championId: 202, apiId: 'Jhin', name: '烬', championName: '烬', epithet: '戏命师', team: 200, position: 'BOTTOM', summoners: ['闪现', '治疗术'], portrait: 'assets/champions/202.png', isDead: false, level: 6, hpPct: 0.8 }];
  const baseWatch = enemyWatch ?? [{ unitKey: '202', championId: 202, name: '烬', portrait: 'assets/champions/202.png', summoners: [{ kind: 'summoner', key: '闪现', name: '闪现', cooldownSec: 300, icon: '', tracked: true }, { kind: 'summoner', key: '治疗', name: '治疗', cooldownSec: 240, icon: '', tracked: true }], abilities: [] }];
  return {
    mode: 'live', supported: true, error: null,
    nowMs: 1_000_000 + gameTime * 1000, gameTime, timeText: formatFlashClock(gameTime),
    gameMode: 'CLASSIC', mapName: "召唤师峡谷",
    own: { isDead: false, hpMax: 900, hp: 800, hpPct: 0.89, manaMax: 400, manaPct: 0.8, level: 6, csPerMin: 5, cs: 40, gold: 5000, items: [], championId: 81, name: '伊泽瑞尔', ...own },
    enemies: baseEnemies, allies: [], events: [], rec: null, _rawPlayers: [],
    enemyWatch: baseWatch,
  };
}
const T0 = 1_700_000_000_000;
const ENEMY = '202';

/* ============ 一、冷却估算、补报、非法参数 ============ */
await test('默认 300 秒估算：上报时刻 + 300s 到期，并标明未计入符文/装备急速', () => {
  const store = new FlashTimerStore({ sessionId: 's1' });
  const res = store.report({ enemyId: ENEMY, source: 'manual' }, { snapshot: snapshot(300), now: T0 });
  assert(res.ok, res.message);
  const rec = res.record;
  eq(FLASH_BASE_COOLDOWN_SEC, 300);
  eq(rec.expiresAt, T0 + 300_000);
  eq(rec.cooldownSec, 300);
  eq(rec.haste, null);
  eq(rec.unknownHaste, true);
  eq(rec.precision, 'estimate');
  eq(rec.manualAdjustmentSec, 0);
  eq(rec.source, 'manual');
  assert(rec.basis.includes('预计 300 秒') && rec.basis.includes('未计入符文/装备急速'), `估算依据不对：${rec.basis}`);
  eq(rec.championName, '烬');
  eq(rec.laneLabel, '下路');
  eq(rec.portrait, 'assets/champions/202.png');
  eq(res.flash.timers.length, 1);
  eq(res.flash.timers[0].remainingText, '05:00');
});
await test('急速公式：300×100/(100+H)，H 保留并说明来源；冷却可配置', () => {
  const store = new FlashTimerStore({ sessionId: 's1' });
  near(computeFlashCooldownSec(18), 300 * 100 / 118, 1e-3);
  eq(computeFlashCooldownSec(null), 300);
  const res = store.report({ enemyId: ENEMY, source: 'manual', haste: 18, hasteSource: 'manual' }, { snapshot: snapshot(300), now: T0 });
  assert(res.ok, res.message);
  eq(res.record.haste, 18);
  eq(res.record.hasteSource, 'manual');
  eq(res.record.unknownHaste, false);
  eq(res.record.cooldownSec, 254.237);
  eq(res.record.expiresAt, T0 + 254_237);
  assert(res.record.basis.includes('已知急速 18') && res.record.basis.includes('预计约 254 秒'), `依据不对：${res.record.basis}`);
  const zero = store.report({ enemyId: ENEMY, source: 'manual', haste: 0 }, { snapshot: snapshot(300), now: T0 });
  eq(zero.record.cooldownSec, 300);
  eq(zero.record.unknownHaste, false);
  assert(zero.record.basis.includes('已知急速 0'), 'H=0 是已知信息，不应标为未计入');
  const custom = new FlashTimerStore({ sessionId: 's2', baseCooldownSec: 250 });
  const r = custom.report({ enemyId: ENEMY }, { snapshot: snapshot(300), now: T0 });
  eq(r.record.expiresAt, T0 + 250_000);
  eq(r.flash.baseCooldownSec, 250);
});
await test('补报：用对局时间“10:10 交的闪”在 10:20 上报，扣掉已过去的 10 秒', () => {
  const store = new FlashTimerStore({ sessionId: 's1' });
  const res = store.report({ enemyId: ENEMY, usedAtGameTime: '10:10' }, { snapshot: snapshot(620), now: T0 });
  assert(res.ok, res.message);
  eq(res.record.usedAtGameTime, 610);
  eq(res.record.elapsedSec, 10);
  eq(res.record.expiresAt, T0 + 290_000);
  eq(res.record.reportedGameTime, 620);
  assert(res.record.basis.includes('补报已扣除 10 秒'), res.record.basis);
  const withHaste = store.report({ enemyId: ENEMY, usedAtGameTime: 610, haste: 18 }, { snapshot: snapshot(620), now: T0 });
  eq(withHaste.record.expiresAt, T0 + 244_237);
  const byAgo = store.report({ enemyId: ENEMY, agoSeconds: 30, haste: 18 }, { snapshot: snapshot(120), now: T0 });
  assert(byAgo.ok, byAgo.message);
  eq(byAgo.record.expiresAt, T0 + 224_237);
  assert(parseGameTimeInput('10:20') === 620 && parseGameTimeInput('10:60') === null && parseGameTimeInput('abc') === null, '对局时间解析');
});
await test('显式精确信息优先：remainingSec / expiresAt', () => {
  const store = new FlashTimerStore({ sessionId: 's1' });
  const r1 = store.report({ enemyId: ENEMY, remainingSec: 42 }, { snapshot: snapshot(300), now: T0 });
  assert(r1.ok, r1.message);
  eq(r1.record.expiresAt, T0 + 42_000);
  eq(r1.record.precision, 'exact');
  eq(r1.record.cooldownSec, 42);
  eq(r1.record.unknownHaste, false);
  assert(r1.record.basis.includes('精确剩余时间'), r1.record.basis);
  const r2 = store.report({ enemyId: ENEMY, expiresAt: T0 + 60_000 }, { snapshot: snapshot(300), now: T0 });
  assert(r2.ok, r2.message);
  eq(r2.record.expiresAt, T0 + 60_000);
  eq(r2.record.precision, 'exact');
  eq(r2.record.cooldownSec, 60);
});
await test('非法参数全部被拒绝，且不产生 NaN 时间或脏记录', () => {
  const store = new FlashTimerStore({ sessionId: 's1' });
  const snap = snapshot(300);
  const bad = [
    [{ enemyId: ENEMY, remainingSec: 0 }, 'FLASH_BAD_PRECISION'],
    [{ enemyId: ENEMY, remainingSec: -5 }, 'FLASH_BAD_PRECISION'],
    [{ enemyId: ENEMY, remainingSec: NaN }, 'FLASH_BAD_PRECISION'],
    [{ enemyId: ENEMY, remainingSec: 'abc' }, 'FLASH_BAD_PRECISION'],
    [{ enemyId: ENEMY, remainingSec: 30, haste: 18 }, 'FLASH_BAD_PRECISION'],
    [{ enemyId: ENEMY, expiresAt: T0 - 1 }, 'FLASH_BAD_PRECISION'],
    [{ enemyId: ENEMY, expiresAt: T0 + 9_999_999 }, 'FLASH_BAD_PRECISION'],
    [{ enemyId: ENEMY, haste: -1 }, 'FLASH_BAD_HASTE'],
    [{ enemyId: ENEMY, haste: 1001 }, 'FLASH_BAD_HASTE'],
    [{ enemyId: ENEMY, haste: 'abc' }, 'FLASH_BAD_HASTE'],
    [{ enemyId: ENEMY, haste: NaN }, 'FLASH_BAD_HASTE'],
    [{ enemyId: ENEMY, agoSeconds: -1 }, 'FLASH_BAD_BACKFILL'],
    [{ enemyId: ENEMY, agoSeconds: 99999 }, 'FLASH_BAD_BACKFILL'],
    [{ enemyId: ENEMY, agoSeconds: 'x' }, 'FLASH_BAD_BACKFILL'],
    [{ enemyId: ENEMY, usedAtGameTime: '11:00' }, 'FLASH_BAD_BACKFILL'],
    [{ enemyId: ENEMY, usedAtGameTime: '10:60' }, 'FLASH_BAD_BACKFILL'],
    [{ enemyId: ENEMY, usedAtGameTime: '5:00', agoSeconds: 10 }, 'FLASH_BAD_BACKFILL'],
    [{ enemyId: ENEMY, remainingSec: 20, agoSeconds: 10 }, 'FLASH_BAD_BACKFILL'],
    [{ enemyId: ENEMY, source: 'magic' }, 'FLASH_BAD_SOURCE'],
    [{ enemyId: ENEMY, haste: 10, hasteSource: 'rune-site' }, 'FLASH_BAD_HASTE'],
    [{ enemyId: '', }, 'FLASH_BAD_ENEMY'],
    [{ enemyId: '404404' }, 'FLASH_ENEMY_NOT_FOUND'],
    [{ enemyId: 'bad id!' }, 'FLASH_BAD_ENEMY'],
    [null, 'FLASH_BAD_INPUT'],
  ];
  for (const [input, code] of bad) {
    const r = store.report(input, { snapshot: snap, now: T0 });
    assert(!r.ok, `应当拒绝：${JSON.stringify(input)}`);
    eq(r.code, code, `错误码（${JSON.stringify(input)}）`);
  }
  eq(store.publicState(T0).timers.length, 0);
  const noClock = store.report({ enemyId: ENEMY, usedAtGameTime: '01:00' }, { snapshot: snapshot(0), now: T0 });
  assert(!noClock.ok && noClock.code === 'FLASH_NO_GAME_CLOCK', '没有对局时钟时拒绝用游戏时间补报');
  eq(store.adjust('missing', -10, { now: T0, gameTime: 300 }).code, 'FLASH_NOT_FOUND');
  eq(store.clear('missing', { now: T0 }).code, 'FLASH_NOT_FOUND');
  eq(store.adjust(123, -10, { now: T0, gameTime: 300 }).code, 'FLASH_BAD_ID');
  eq(store.ackReady('missing', 1, { now: T0, gameTime: 300 }).code, 'FLASH_NOT_FOUND');
  const stale = store.report({ enemyId: ENEMY }, { snapshot: snap, now: T0, sessionId: 'other-session' });
  assert(!stale.ok && stale.code === 'FLASH_STALE_SESSION', '旧会话上报必须被拒绝');
  eq(store.publicState(T0).timers.length, 0);
});
await test('没带闪现 / 无法确认目标时不建计时', () => {
  const store = new FlashTimerStore({ sessionId: 's1' });
  const enemies = [
    { championId: 202, apiId: 'Jhin', name: '烬', position: 'BOTTOM', portrait: '' },
    { championId: 99, apiId: 'Lux', name: '拉克丝', position: 'UTILITY', portrait: '' },
    { championId: 86, apiId: 'Garen', name: '盖伦', position: 'TOP', portrait: '' },
  ];
  const enemyWatch = [
    { unitKey: '202', championId: 202, summoners: [{ key: '闪现', name: '闪现' }] },
    { unitKey: '99', championId: 99, summoners: [{ key: '疾跑', name: '疾跑' }, { key: '治疗', name: '治疗' }] },
    { unitKey: '86', championId: 86, summoners: [] },
  ];
  const snap = snapshot(300, { enemies, enemyWatch });
  const noFlash = store.report({ enemyId: '99' }, { snapshot: snap, now: T0 });
  assert(!noFlash.ok && noFlash.code === 'FLASH_NOT_CARRIED', '未携带闪现应拒绝');
  const unclear = store.report({ enemyId: '86' }, { snapshot: snap, now: T0 });
  assert(!unclear.ok && unclear.code === 'FLASH_UNCONFIRMED', '召唤师技能不完整应拒绝');
  const noWatchSnap = snapshot(300, { enemies, enemyWatch: [] });
  const noWatch = store.report({ enemyId: '202' }, { snapshot: noWatchSnap, now: T0 });
  assert(!noWatch.ok && noWatch.code === 'FLASH_UNCONFIRMED', '没有 watch 信息应拒绝');
  const noSnap = store.report({ enemyId: '202' }, { snapshot: null, now: T0 });
  assert(!noSnap.ok && noSnap.code === 'FLASH_UNCONFIRMED', '没有对局信息应拒绝');
  eq(store.publicState(T0).timers.length, 0);
});

await test('升级版技能名（原初惩戒/解封的传送）：可规整、enemyWatch 用规范名、上报不被误拒', () => {
  eq(canonicalSpellName('原初惩戒', ''), '惩戒', '原初惩戒→惩戒');
  eq(canonicalSpellName('解封的传送', ''), '传送', '解封的传送→传送');
  eq(canonicalSpellName('SummonerSmite', ''), '惩戒', 'rawDisplayName SummonerSmite→惩戒');
  eq(canonicalSpellName('SummonerFlash', ''), '闪现', 'rawDisplayName SummonerFlash→闪现');
  eq(canonicalSpellName('Unleashed Teleport', ''), '传送', '英文升级传送→传送');
  eq(canonicalSpellName('雪球', ''), '雪球', '未知技能仍返回原文');
  const builds = { summonerSpells: {
    4: { name: '闪现', cooldown: [300, 300], icon: 'assets/build-icons/spells/4.png' },
    11: { name: '惩戒', cooldown: [15, 15], icon: 'assets/build-icons/spells/11.png' },
    12: { name: '传送', cooldown: [360, 360], icon: 'assets/build-icons/spells/12.png' },
  } };
  const watch = buildEnemyWatch([
    { championId: 56, apiId: 'Nocturne', name: '魔腾', position: 'JUNGLE', summoners: ['原初惩戒', '闪现'] },
    { championId: 90, apiId: 'Malzahar', name: '玛尔扎哈', position: 'MIDDLE', summoners: ['解封的传送', '闪现'] },
  ], builds);
  eq(watch[0].summoners.map(s => s.key), ['惩戒', '闪现'], 'enemyWatch 把原初惩戒规范为惩戒并保持槽序');
  eq(watch[0].summoners[0].cooldownSec, 15, '惩戒取到基础冷却');
  eq(watch[0].summoners[0].tracked, true, '惩戒可跟踪');
  eq(watch[1].summoners.map(s => s.key), ['传送', '闪现'], 'enemyWatch 把解封的传送规范为传送');
  const store = new FlashTimerStore({ sessionId: 's-up' });
  const enemies = [
    { championId: 56, apiId: 'Nocturne', name: '魔腾', position: 'JUNGLE', portrait: '' },
    { championId: 90, apiId: 'Malzahar', name: '玛尔扎哈', position: 'MIDDLE', portrait: '' },
  ];
  const snap = snapshot(300, { enemies, enemyWatch: watch });
  const flick = store.report({ enemyId: '56', spellKey: '闪现', source: 'scoreboard' }, { snapshot: snap, now: T0 });
  assert(flick.ok, `魔腾闪现应成功：${flick.message}`);
  eq(flick.record.spellKey, '闪现', '魔腾闪现技能名');
  eq(flick.record.cooldownSec, 300, '闪现仍是 300s');
  const smite = store.report({ enemyId: '56', spellKey: '惩戒', source: 'scoreboard' }, { snapshot: snap, now: T0 });
  assert(smite.ok, `魔腾惩戒应成功：${smite.message}`);
  eq(smite.record.spellKey, '惩戒', '惩戒技能名');
  eq(smite.record.cooldownSec, 15, '惩戒基础冷却 15s');
  const rawSmite = store.report({ enemyId: '56', spellKey: '原初惩戒', source: 'scoreboard' }, { snapshot: snap, now: T0 + 20000 });
  assert(rawSmite.ok, `原始名 原初惩戒 也应规整后成功：${rawSmite.message}`);
  eq(rawSmite.record.spellKey, '惩戒', '原初惩戒规整为惩戒');
  const tp = store.report({ enemyId: '90', spellKey: '传送', source: 'scoreboard' }, { snapshot: snap, now: T0 });
  assert(tp.ok, `玛尔扎哈传送应成功：${tp.message}`);
  eq(tp.record.spellKey, '传送', '传送技能名');
  eq(tp.record.cooldownSec, 360, '传送基础冷却 360s');
});

/* ============ 二、手动修正与上下界 ============ */
await test('点击行提前 10 秒 → 出现 +10s；+10s 延后抵消；越界被钳制', () => {
  const store = new FlashTimerStore({ sessionId: 's1' });
  const snap = snapshot(300);
  const rep = store.report({ enemyId: ENEMY }, { snapshot: snap, now: T0 });
  const id = rep.record.id;
  eq(rep.record.canExtend, false, '刚上报时不应显示 +10s');
  eq(FLASH_ADJUST_STEP_SEC, 10);
  const t1 = T0 + 1_000;
  const g1 = 301;
  const minus = store.adjust(id, -10, { now: t1, gameTime: g1, expectedRevision: rep.record.revision });
  assert(minus.ok, minus.message);
  eq(minus.record.readyAtGameTime, 590, '提前 10 秒 → 预计可用对局时间 590');
  eq(minus.record.expiresAt, t1 + 289_000, '按游戏时钟剩余 289 秒');
  eq(minus.record.manualAdjustmentSec, -10);
  eq(minus.record.adjustCount, 1);
  eq(minus.record.revision, 2);
  eq(minus.record.canExtend, true);
  eq(minus.clamped, false);
  const plus = store.adjust(id, 10, { now: t1, gameTime: g1, expectedRevision: 2 });
  assert(plus.ok, plus.message);
  eq(plus.record.readyAtGameTime, 600);
  eq(plus.record.expiresAt, t1 + 299_000);
  eq(plus.record.manualAdjustmentSec, 0);
  eq(plus.record.revision, 3);
  eq(plus.record.canExtend, true, '修正过后 +10s 按钮保留（用于抵消）');
  // 上界：当前对局时间 + 本次冷却秒数（301 + 300 = 601）
  const over = store.adjust(id, 10, { now: t1, gameTime: g1, expectedRevision: 3 });
  assert(over.ok && over.clamped === true && over.appliedSec === 1, '超过上界应被钳制到上界');
  eq(over.record.readyAtGameTime, 601);
  eq(over.record.expiresAt, t1 + 300_000);
  eq(over.record.revision, 4);
  const atMax = store.adjust(id, 10, { now: t1, gameTime: g1, expectedRevision: 4 });
  assert(atMax.ok && atMax.clamped === true && atMax.appliedSec === 0, '已在上界时不应再往后延');
  eq(atMax.record.expiresAt, t1 + 300_000);
  assert(atMax.message.includes('上限'), atMax.message);
  eq(atMax.record.revision, 4, '被钳制且无变化时不应推进版本');
  // 下界：调整后预计可用对局时间必须在当前对局时间之后至少 1 秒
  const store2 = new FlashTimerStore({ sessionId: 's2' });
  const rep2 = store2.report({ enemyId: ENEMY }, { snapshot: snap, now: T0 });
  const t2 = T0 + 295_000;
  const g2 = 595;
  const lower = store2.adjust(rep2.record.id, -10, { now: t2, gameTime: g2, expectedRevision: rep2.record.revision });
  assert(lower.ok, lower.message);
  eq(lower.record.readyAtGameTime, 596);
  eq(lower.record.expiresAt, t2 + 1000);
  eq(lower.record.manualAdjustmentSec, -4, '请求提前 10 秒，但只允许提前到当前时间 + 1 秒');
  eq(lower.record.adjustCount, 1);
  eq(lower.record.canAdjustEarlier, false);
  eq(lower.record.canExtend, true);
  // 再次提前 → 已贴近下界，不再变化
  const again = store2.adjust(rep2.record.id, -10, { now: t2, gameTime: g2, expectedRevision: lower.record.revision });
  assert(again.ok && again.clamped === true && again.appliedSec === 0, '下界重复提前应被钳制');
  eq(again.record.expiresAt, t2 + 1000);
  assert(again.message.includes('最早'), again.message);
  // 非法修正量
  for (const delta of [0, 1.5, NaN, 'abc', Infinity, 601, -601]) {
    const r = store.adjust(id, delta, { now: t1, gameTime: g1 });
    assert(!r.ok && r.code === 'FLASH_BAD_DELTA', `非法修正量应拒绝：${delta}`);
  }
});
await test('并发/乱序：旧版本修正被拒绝，重复点击得到一致结果', () => {
  const store = new FlashTimerStore({ sessionId: 's1' });
  const rep = store.report({ enemyId: ENEMY }, { snapshot: snapshot(300), now: T0 });
  const id = rep.record.id;
  const g1 = 301;
  const a = store.adjust(id, -10, { now: T0 + 1000, gameTime: g1, expectedRevision: rep.record.revision });
  const b = store.adjust(id, -10, { now: T0 + 1000, gameTime: g1, expectedRevision: rep.record.revision });
  assert(a.ok, a.message);
  assert(!b.ok && b.code === 'FLASH_STALE_RECORD', '基于旧版本的第二次修正必须失败');
  eq(b.status, 409);
  eq(store.publicState(T0 + 1000, g1).timers[0].expiresAt, T0 + 290_000, '旧请求不能把修正叠加两次');
  const c = store.adjust(id, -10, { now: T0 + 1000, gameTime: g1 });
  const d = store.adjust(id, -10, { now: T0 + 1000, gameTime: g1, expectedRevision: c.record.revision });
  assert(c.ok && d.ok, '按顺序的两次修正应各自生效');
  eq(store.publicState(T0 + 1000, g1).timers[0].expiresAt, T0 + 270_000);
});

/* ============ 三、重复上报、清除、切换对局 ============ */
await test('同一敌人重复上报更新原记录；清除后重报；不同敌人各一行', () => {
  const store = new FlashTimerStore({ sessionId: 's1' });
  const snap = snapshot(300);
  const r1 = store.report({ enemyId: ENEMY }, { snapshot: snap, now: T0 });
  const r2 = store.report({ enemyId: ENEMY, remainingSec: 120 }, { snapshot: snap, now: T0 + 5000 });
  assert(r1.ok && r2.ok);
  eq(r2.record.id, r1.record.id, '重复上报应复用记录 ID');
  eq(r2.record.revision, 2);
  eq(store.publicState(T0 + 5000).timers.length, 1, '同一敌人不应出现两行');
  eq(r2.record.expiresAt, T0 + 125_000);
  eq(r2.record.precision, 'exact');
  eq(r2.record.manualAdjustmentSec, 0);
  const enemies = [
    { championId: 202, apiId: 'Jhin', name: '烬', position: 'BOTTOM', portrait: '' },
    { championId: 99, apiId: 'Lux', name: '拉克丝', position: 'UTILITY', portrait: '' },
  ];
  const watch = [
    { unitKey: '202', championId: 202, summoners: [{ key: '闪现', name: '闪现' }] },
    { unitKey: '99', championId: 99, summoners: [{ key: '闪现', name: '闪现' }] },
  ];
  const two = store.report({ enemyId: '99' }, { snapshot: snapshot(300, { enemies, enemyWatch: watch }), now: T0 + 6000 });
  assert(two.ok, two.message);
  eq(store.publicState(T0 + 6000).timers.length, 2);
  const clr = store.clear(r1.record.id, { now: T0 + 7000 });
  assert(clr.ok);
  eq(clr.clearedId, r1.record.id);
  eq(store.publicState(T0 + 7000).timers.length, 1);
  assert(!store.adjust(r1.record.id, -10, { now: T0 + 7000 }).ok, '清除后的旧 ID 不应还能修正');
  const re = store.report({ enemyId: ENEMY }, { snapshot: snap, now: T0 + 8000 });
  assert(re.ok, re.message);
  assert(re.record.id !== r1.record.id, '清除后重报应生成新记录 ID');
  eq(re.record.revision, 1);
  eq(store.publicState(T0 + 8000).timers.length, 2);
  const all = store.clearAll({ now: T0 + 9000 });
  assert(all.ok);
  eq(all.cleared, 2);
  eq(store.publicState(T0 + 9000).timers.length, 0);
});
await test('切换对局：新会话实例隔离；旧会话请求被拒绝；时钟回退自动清空', () => {
  const a = new CoachSession('live');
  const b = new CoachSession('live');
  assert(a.sessionId !== b.sessionId, '新对局应有新会话 ID');
  const snap = snapshot(300);
  a.snapshot = snap; b.snapshot = snapshot(20);
  const ra = a.reportFlash({ enemyId: ENEMY }, T0);
  assert(ra.ok, ra.message);
  eq(b.flashPublicState(T0).timers.length, 0, '新会话不应看到上一局计时');
  const oldReport = b.reportFlash({ enemyId: ENEMY }, T0);
  assert(oldReport.ok, '新会话自己可以上报');
  // 旧会话 ID 的动作在新会话上必须失败
  const staleReq = b.flashTimers.adjust(ra.record.id, -10, { now: T0 + 1000, sessionId: a.sessionId });
  assert(!staleReq.ok && staleReq.code === 'FLASH_STALE_SESSION', '旧会话的请求不能改动新对局');
  const staleClear = b.flashTimers.clear(ra.record.id, { now: T0 + 1000, sessionId: a.sessionId });
  assert(!staleClear.ok && staleClear.code === 'FLASH_STALE_SESSION');
  // 同一会话内对局时钟回退（新开一局）
  const store = new FlashTimerStore({ sessionId: 'sx' });
  store.observeGameClock(900, T0);
  const r = store.report({ enemyId: ENEMY }, { snapshot: snapshot(900), now: T0 });
  assert(r.ok);
  store.observeGameClock(905, T0 + 5000);
  eq(store.publicState(T0 + 5000).timers.length, 1, '时钟正常推进不应清空');
  const cleared = store.observeGameClock(20, T0 + 6000);
  assert(cleared === true, '时钟回退应触发新局清理');
  eq(store.publicState(T0 + 6000).timers.length, 0);
});

/* ============ 四、界面时间显示：向上取整、15 秒紧急边界、到期收起约 5 秒 ============ */
await test('倒计时显示：向上取整；15/16 秒紧急边界；到零 UP；约 5 秒后 hidden', () => {
  const T = T0 + 300_000;
  const timer = { expiresAt: T, lastChangedAt: T0, hideAt: T + FLASH_READY_DISPLAY_MS };
  const v15 = flashTimerView(timer, T - 15_000);
  eq(v15.remainingSec, 15); eq(v15.clock, '00:15'); eq(v15.urgent, true); eq(v15.state, 'urgent'); eq(v15.ready, false);
  const v16 = flashTimerView(timer, T - 15_001);
  eq(v16.remainingSec, 16); eq(v16.clock, '00:16'); eq(v16.urgent, false, '第 16 秒不应是紧急样式'); eq(v16.state, 'cooling');
  const vjust = flashTimerView(timer, T - 1);
  eq(vjust.remainingSec, 1); eq(vjust.clock, '00:01'); eq(vjust.ready, false, '还差 1ms 不能显示 00:00');
  const vzero = flashTimerView(timer, T);
  eq(vzero.ready, true); eq(vzero.state, 'ready'); eq(vzero.clock, '00:00'); eq(vzero.urgent, false); eq(vzero.hidden, false);
  assert(flashClockText(0) === '00:00' && flashClockText(999) === '00:01' && flashClockText(60_000) === '01:00', '时钟格式');
  eq(FLASH_URGENT_SECONDS, 15);
  eq(FLASH_READY_DISPLAY_MS, 5000);
  eq(flashTimerView(timer, T + 4999).hidden, false, '到期 4.999 秒时仍显示预计可用');
  eq(flashTimerView(timer, T + 5000).hidden, true, '到期 5 秒后自动收起');
  eq(flashTimerView(timer, T + 5000).state, 'hidden');
});
await test('服务端权威快照：15 秒/16 秒边界、到期后保留约 5 秒再清理', () => {
  const store = new FlashTimerStore({ sessionId: 's1' });
  const rep = store.report({ enemyId: ENEMY }, { snapshot: snapshot(300), now: T0 });
  const T = rep.record.expiresAt;
  eq(rep.record.readyAtGameTime, 600, '上报时刻 300 + 300 秒 = 对局时间 600');
  const at15 = store.publicState(T - 15_000, 585).timers[0];
  eq(at15.remainingSec, 15); eq(at15.urgent, true); eq(at15.ready, false); eq(at15.remainingText, '00:15');
  const at16 = store.publicState(T - 16_000, 584).timers[0];
  eq(at16.remainingSec, 16); eq(at16.urgent, false);
  const atReady = store.publicState(T, 600);
  eq(atReady.timers.length, 1);
  eq(atReady.timers[0].ready, true);
  eq(atReady.timers[0].remainingText, '00:00');
  eq(atReady.timers[0].urgent, false);
  eq(atReady.timers[0].canAdjust, false);
  // 已到期的记录不能再修正
  const late = store.adjust(rep.record.id, -10, { now: T, gameTime: 600 });
  assert(!late.ok && late.code === 'FLASH_ALREADY_READY', '到期后不能修正');
  eq(store.publicState(T + 4999, 604.999).timers.length, 1, '到期后 5 秒内保留，显示 UP / 预计可用');
  // 游戏暂停（gameTime 不前进）时剩余时间与保留状态冻结，本地墙钟不影响倒计时
  const frozen = store.publicState(T + 50_000, 600).timers;
  eq(frozen.length, 1, '暂停 50 秒墙钟后仍保留（按游戏时钟）');
  eq(frozen[0].ready, true, '暂停时仍为已转好状态');
  const beforeReady = store.publicState(T, 599).timers;
  eq(beforeReady[0].remainingSec, 1, '游戏时间 599 时还剩 1 秒');
  eq(store.publicState(T + 5000, 605).timers.length, 0, '约 5 秒后收起');
});

/* ============ 五、到期语音提醒只触发一次；重启恢复；不串局 ============ */
await test('CoachSession：自然到期只产生一次语音提醒，确认后不再重复', () => {
  const coach = new CoachSession('live');
  coach.snapshot = snapshot(300);
  const rep = coach.reportFlash({ enemyId: ENEMY }, T0);
  assert(rep.ok, rep.message);
  const T = rep.record.expiresAt;
  const flashCues = (now) => coach.publicState(now).voiceCues.filter(c => c.source === 'flash');
  coach.snapshot = snapshot(599.999);
  eq(flashCues(T - 1).length, 0, '未到期不应提醒');
  coach.snapshot = snapshot(600);
  const due = flashCues(T);
  eq(due.length, 1, '到期瞬间应产生 1 条提醒');
  assert(due[0].text.includes('估算冷却已经转好'), `提醒文案应表达“估算/预计”：${due[0].text}`);
  eq(flashCues(T + 500).length, 1);
  assert(flashCues(T + 500)[0].key === due[0].key, '重复轮询应使用同一 key，由前端去重');
  const ack = coach.ackFlashReady(rep.record.id, due[0].flashRevision, T + 600);
  assert(ack.ok, ack.message);
  eq(flashCues(T + 600).length, 0, '语音播报确认后不再产生提醒');
  eq(flashCues(T + 1000).length, 0, '重开界面/继续轮询不会重复提醒');
  // 调整后再次到期属于新的修订，可以再提醒一次（且仅一次）
  const coach2 = new CoachSession('live');
  coach2.snapshot = snapshot(300);
  const r2 = coach2.reportFlash({ enemyId: ENEMY }, T0);
  const id = r2.record.id;
  coach2.adjustFlash(id, -10, { now: T0 + 1000, expectedRevision: r2.record.revision });
  const readyAt2 = coach2.flashPublicState(T0 + 1000).timers[0].readyAtGameTime;
  eq(readyAt2, 590);
  coach2.snapshot = snapshot(readyAt2);
  const cue2 = coach2.publicState(T0 + 1000 + 290_000).voiceCues.filter(c => c.source === 'flash');
  eq(cue2.length, 1);
  eq(cue2[0].key, `flash-ready:${coach2.sessionId}:${id}:${coach2.flashPublicState(T0 + 1000 + 290_000).timers[0].revision}`);
});
await test('重启/刷新恢复：同一局连续时钟恢复剩余时间；不同局/无时钟/已过期不恢复', () => {
  const start = 300;
  const wall = T0;
  const oldStore = new FlashTimerStore({ sessionId: 'old' });
  oldStore.observeGameClock(start, wall);
  const rep = oldStore.report({ enemyId: ENEMY }, { snapshot: snapshot(start), now: wall });
  assert(rep.ok, rep.message);
  eq(rep.record.expiresAt, wall + 300_000);
  const saved = oldStore.snapshotState(wall);
  const savedJson = JSON.parse(JSON.stringify(saved));
  // 10 秒后重启服务端，对局时钟推进到 310
  const now2 = wall + 10_000;
  const restoredStore = new FlashTimerStore({ sessionId: 'new' });
  const restored = restoredStore.restoreState(savedJson, { sessionId: 'new', gameTime: start + 10, now: now2 });
  assert(restored.ok && restored.restored === 1, `应恢复 1 条：${JSON.stringify(restored)}`);
  const view = restoredStore.publicState(now2).timers[0];
  eq(view.expiresAt, wall + 300_000, '恢复后仍按原来的预计可用时间计算');
  eq(view.remainingSec, 290, '刷新后重新计算剩余时间');
  eq(view.remainingText, '04:50');
  // 新的一局（时钟重新从 20 秒开始）不能恢复
  const nextStore = new FlashTimerStore({ sessionId: 'next' });
  const skipped = nextStore.restoreState(savedJson, { sessionId: 'next', gameTime: 20, now: wall + 400_000 });
  assert(!skipped.ok && skipped.reason === 'different-game', `不同对局应跳过：${JSON.stringify(skipped)}`);
  eq(nextStore.publicState(wall + 400_000).timers.length, 0, '上一局计时不能串到下一局');
  // 没有可靠时钟 → 不恢复
  const noClock = new FlashTimerStore({ sessionId: 'x' });
  const nc = noClock.restoreState(savedJson, { sessionId: 'x', gameTime: 0, now: now2 });
  assert(!nc.ok && nc.reason === 'no-clock');
  // 时钟回退 → 不恢复
  const roll = new FlashTimerStore({ sessionId: 'y' });
  const rb = roll.restoreState(savedJson, { sessionId: 'y', gameTime: 200, now: now2 });
  assert(!rb.ok && (rb.reason === 'different-game' || rb.reason === 'clock-rollback'));
  // 已过期的记录恢复时丢弃
  const lateStore = new FlashTimerStore({ sessionId: 'z' });
  const late = lateStore.restoreState(savedJson, { sessionId: 'z', gameTime: start + 400, now: wall + 400_000 });
  assert(late.ok && late.restored === 0, `过期记录不应恢复：${JSON.stringify(late)}`);
  eq(lateStore.publicState(wall + 400_000).timers.length, 0);
});

/* ============ 六、前端客户端：失败回滚/不污染、乱序丢弃、会话切换、重复点击 ============ */
function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function flashState({ sessionId = 's1', version = 1, timers = [] } = {}) {
  return { ...EMPTY_FLASH_STATE, sessionId, version, timers };
}
function rawTimer(overrides = {}) {
  return {
    id: 'ft-a-1', sessionId: 's1', enemyId: '202', championName: '烬', laneLabel: '下路', portrait: '',
    reportedAt: T0, lastChangedAt: T0, expiresAt: T0 + 300_000, cooldownSec: 300, baseCooldownSec: 300,
    manualAdjustmentSec: 0, adjustCount: 0, revision: 1, hideAt: T0 + 305_000,
    canAdjust: true, canExtend: false, canAdjustEarlier: true, ready: false, urgent: false,
    remainingMs: 300_000, remainingSec: 300, remainingText: '05:00', state: 'cooling',
    basis: '手动上报 · 预计 300 秒 · 未计入符文/装备急速', precision: 'estimate', unknownHaste: true, source: 'manual',
    ...overrides,
  };
}
await test('前端客户端：成功响应才落地；失败不污染状态并提示', async () => {
  const calls = [];
  const pending = [];
  const client = createFlashClient({ post: (url, body) => { calls.push([url, body]); const d = deferred(); pending.push(d); return d.promise; } });
  const initial = flashState({ version: 1, timers: [rawTimer()] });
  assert(client.syncFromServer(initial) === true);
  eq(client.getState().timers.length, 1);
  const p = client.report({ enemyId: '99' });
  eq(calls.length, 1);
  eq(calls[0][0], '/api/flash');
  eq(calls[0][1].action, 'report_flash');
  eq(calls[0][1].sessionId, 's1');
  eq(client.pendingCount(), 1);
  eq(client.isReportBusy(), true);
  pending[0].reject(new Error('该敌方没有携带闪现，不计时。'));
  const res = await p;
  assert(res.ok === false && res.stale === false, '失败应返回 ok:false');
  eq(client.getState().version, 1, '失败后状态保持原样');
  eq(client.getState().timers.length, 1);
  eq(client.pendingCount(), 0);
  eq(client.isReportBusy(), false);
  assert(client.getNotices().some(n => n.tone === 'error' && n.message.includes('没有携带闪现')), '失败应提示');
});
await test('前端客户端：乱序响应丢弃旧响应，不覆盖新状态；旧失败不弹错', async () => {
  const pending = [];
  const client = createFlashClient({ post: () => { const d = deferred(); pending.push(d); return d.promise; } });
  client.syncFromServer(flashState({ version: 1, timers: [rawTimer()] }));
  const p1 = client.adjust('ft-a-1', -10, 1);
  const p2 = client.adjust('ft-a-1', 10, 1);
  eq(pending.length, 2);
  eq(client.pendingCount(), 2, '同时点击两次时应有 2 个在途请求（界面按 isRecordPending 禁用按钮）');
  // 较新的请求先返回（+10 已生效，版本 3）
  const v3 = flashState({ version: 3, timers: [rawTimer({ revision: 3, expiresAt: T0 + 300_000, adjustCount: 2, canExtend: true })] });
  pending[1].resolve({ ok: true, flash: v3 });
  const r2 = await p2;
  assert(r2.ok === true, '新响应应生效');
  eq(client.getState().version, 3);
  eq(client.getState().timers[0].expiresAt, T0 + 300_000);
  // 较旧的响应后到（版本 2，expiresAt 提前了 10 秒）：必须被丢弃
  const v2 = flashState({ version: 2, timers: [rawTimer({ revision: 2, expiresAt: T0 + 290_000, adjustCount: 1, canExtend: true, manualAdjustmentSec: -10 })] });
  pending[0].resolve({ ok: true, flash: v2 });
  const r1 = await p1;
  assert(r1.ok === false && r1.stale === true, '旧响应必须被丢弃');
  eq(client.getState().version, 3, '旧响应不能覆盖新状态');
  eq(client.getState().timers[0].expiresAt, T0 + 300_000);
  eq(client.pendingCount(), 0);
  // 旧请求后到的失败不应弹错误提示
  const before = client.getNotices().length;
  const p3 = client.adjust('ft-a-1', -10, 3);
  const p4 = client.adjust('ft-a-1', 10, 3);
  pending[3].resolve({ ok: true, flash: flashState({ version: 4, timers: [rawTimer({ revision: 4, expiresAt: T0 + 300_000 })] }) });
  await p4;
  pending[2].reject(new Error('迟到的失败'));
  const r3 = await p3;
  assert(r3.ok === false && r3.stale === true, '过期的失败响应应静默丢弃');
  eq(client.getNotices().length, before, '过期失败不应追加错误提示');
  eq(client.getState().version, 4);
});
await test('前端客户端：切换会话后旧响应作废；旧轮询快照不回退；会话切换清空旧视图', async () => {
  const pending = [];
  const client = createFlashClient({ post: () => { const d = deferred(); pending.push(d); return d.promise; } });
  client.syncFromServer(flashState({ version: 2, timers: [rawTimer()] }));
  const p = client.adjust('ft-a-1', -10, 1);
  // 对局切换：服务器返回新会话（空列表）
  const switched = client.syncFromServer(flashState({ sessionId: 's2', version: 1, timers: [] }));
  assert(switched === true, '会话变化必须直接采用新快照');
  eq(client.getState().sessionId, 's2');
  eq(client.getState().timers.length, 0, '上一局的计时必须清空');
  // 旧会话请求此刻才返回：丢弃
  pending[0].resolve({ ok: true, flash: flashState({ sessionId: 's1', version: 3, timers: [rawTimer({ revision: 2, expiresAt: T0 + 290_000 })] }) });
  const res = await p;
  assert(res.ok === false && res.stale === true, '旧会话响应必须丢弃');
  eq(client.getState().sessionId, 's2');
  eq(client.getState().timers.length, 0);
  // 同会话里旧版本轮询快照被忽略
  assert(client.syncFromServer(flashState({ sessionId: 's2', version: 5, timers: [rawTimer({ sessionId: 's2', id: 'ft-b-1', expiresAt: T0 + 100_000 })] })) === true);
  assert(client.syncFromServer(flashState({ sessionId: 's2', version: 4, timers: [] })) === false, '旧版本快照应被忽略');
  eq(client.getState().version, 5);
  eq(client.getState().timers.length, 1);
  eq(client.getState().timers[0].expiresAt, T0 + 100_000);
  // 同版本新数据（比如服务端按时间清理）可刷新
  assert(client.syncFromServer(flashState({ sessionId: 's2', version: 5, timers: [] })) === true);
  eq(client.getState().timers.length, 0);
  // reset 作废在途请求
  const p2 = client.report({ enemyId: '202' });
  client.reset();
  pending[1].resolve({ ok: true, flash: flashState({ sessionId: 's2', version: 6, timers: [rawTimer()] }) });
  const r2 = await p2;
  assert(r2.ok === false && r2.stale === true, 'reset 之后的旧响应必须丢弃');
  eq(client.getState().timers.length, 0);
});
await test('前端客户端：非法修正量不发送请求；清除/确认需要合法 ID；无对局时提示', async () => {
  let calls = 0;
  const client = createFlashClient({ post: () => { calls += 1; return Promise.resolve({ ok: true }); } });
  const noSession = await client.report({ enemyId: '202' });
  assert(noSession.ok === false, '没有会话时不应发送请求');
  eq(calls, 0);
  client.syncFromServer(flashState({ version: 1, timers: [rawTimer()] }));
  for (const bad of [0, NaN, 1.5, 'abc', 1000, -1000]) {
    const r = await client.adjust('ft-a-1', bad, 1);
    assert(r.ok === false, `非法修正量应拒绝：${bad}`);
  }
  eq(calls, 0, '非法参数不应触发网络请求');
  assert((await client.adjust(null, -10, 1)).ok === false);
  assert((await client.clear('')).ok === false);
  assert((await client.ackReady('', 1)).ok === false);
  const client2 = createFlashClient({ post: () => { calls += 1; return Promise.resolve({ ok: true, flash: flashState({ version: 2, timers: [] }) }); } });
  client2.syncFromServer(flashState({ version: 1, timers: [rawTimer()] }));
  const cleared = await client2.clear('ft-a-1');
  assert(cleared.ok === true);
  eq(calls, 1);
});

/* ============ 七、界面接线静态检查（主界面操作区、悬浮层计时列、样式、请求入口） ============ */
await test('界面接线：主界面闪现估算区、悬浮层对局计时列、紧急/到期样式、请求入口都在', () => {
  const readPublic = name => readFileSync(join(COACH_DIR, 'public', name), 'utf8');
  const indexHtml = readPublic('index.html');
  for (const id of ['flashDock', 'flashTarget', 'flashAgo', 'flashHaste', 'flashExact', 'flashReportBtn', 'flashList', 'flashClearAllBtn', 'flashMsg']) {
    assert(indexHtml.includes(`id="${id}"`), `index.html 缺少 #${id}`);
  }
  assert(/<script[^>]+type="module"[^>]+src="\/app\.mjs"|<script[^>]+src="\/app\.mjs"[^>]+type="module"/.test(indexHtml), 'index.html 应以模块方式加载 /app.mjs');
  assert(indexHtml.includes('这不是自动检测') && indexHtml.includes('未计入符文/装备急速'), '主界面应明确说明是玩家上报后的估算、未计入急速');
  const appJs = readPublic('app.mjs');
  for (const needle of [
    'createFlashClient({ post })', 'flashClient.syncFromServer(state.flash)',
    'data-flash-adjust="-10"', 'data-flash-adjust="10"', 'data-flash-clear',
    'flashTimerView(t, now, flash)', 'flashClient.ackReady', 'if (!compactStandalone) maybeAnnounce(next);',
  ]) assert(appJs.includes(needle), `app.mjs 缺少：${needle}`);
  const overlayJs = readPublic('overlay.js');
  assert(
    overlayJs.includes('timerRows(a, state.flash, state.snapshot)')
    && overlayJs.includes('buildTrackerModel({ config: loadTrackerConfig(storage), snapshot, flash })')
    && overlayJs.includes('ov-trk-lane'),
    'overlay.js 未把闪现估算接入现有对局计时列',
  );
  const styles = readPublic('styles.css');
  for (const cls of ['.flash-dock', '.flash-row.is-urgent', '.flash-row.is-ready', '.flash-plus', '.ov-timer-row.is-report']) {
    assert(styles.includes(cls), `styles.css 缺少 ${cls}`);
  }
});

/* ============ 八、本机 HTTP 接口（真实 server.mjs 子进程） ============ */
function getFreePort() {
  return new Promise((resolve, reject) => {
    import('node:net').then(({ createServer }) => {
      const srv = createServer();
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
    }, reject);
  });
}
await test('HTTP /api/flash：鉴权、无对局拒绝、非法动作不崩溃、演示对局全链路', async () => {
  const port = await getFreePort();
  const dataDir = mkdtempSync(join(tmpdir(), 'flash-reg-'));
  const child = spawn(process.execPath, [join(COACH_DIR, 'server.mjs'), '--port', String(port), '--data-dir', dataDir], {
    cwd: COACH_DIR, env: { ...process.env, LIVE_COACH_NO_OPEN: '1', LIVE_COACH_LIVE_PORT: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += String(chunk); });
  const base = `http://127.0.0.1:${port}`;
  const postJson = async (path, body, headers = { 'content-type': 'application/json', 'x-live-coach': '1' }) => {
    const res = await fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
    let data = null; try { data = await res.json(); } catch { /* ignore */ }
    return { status: res.status, data };
  };
  try {
    let ready = false;
    for (let i = 0; i < 80; i += 1) {
      try { const r = await fetch(base + '/api/health'); if (r.ok) { ready = true; break; } } catch { /* retry */ }
      await new Promise(r => setTimeout(r, 200));
    }
    assert(ready, `测试服务器未就绪：${stderr.slice(-400)}`);
    // 鉴权
    const forbidden = await postJson('/api/flash', { action: 'clear_all_flash' }, { 'content-type': 'application/json' });
    assert(forbidden.status === 401 || forbidden.status === 403, `缺少 x-live-coach 应被拒绝：${forbidden.status}`);
    // 非 JSON / 非法动作不能崩溃
    const badJsonRes = await fetch(base + '/api/flash', { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: '{bad' });
    assert(badJsonRes.status >= 400 && badJsonRes.status < 500, `非法 JSON 应返回 4xx：${badJsonRes.status}`);
    const health1 = await fetch(base + '/api/health'); assert(health1.ok, '非法 JSON 后服务仍存活');
    // auto 模式没有对局
    const noSession = await postJson('/api/flash', { action: 'clear_all_flash' });
    assert(noSession.status === 409 && noSession.data?.code === 'FLASH_NO_SESSION', `无对局应 409 FLASH_NO_SESSION：${noSession.status} ${JSON.stringify(noSession.data)}`);
    // 切到演示对局，读取权威状态
    const demo = await postJson('/api/mode', { mode: 'demo' });
    assert(demo.status === 200 && demo.data?.ok, `切入演示失败：${JSON.stringify(demo.data)}`);
    // 演示对局从 0 秒开始，等 gameTime 推进到 > 0 后再操作（无可靠对局时钟时服务端会拒绝创建计时）
    let state = null;
    for (let i = 0; i < 30; i += 1) {
      state = await (await fetch(base + '/api/state')).json();
      if (state?.snapshot?.gameTime > 0) break;
      await new Promise(r => setTimeout(r, 200));
    }
    assert(state?.snapshot?.gameTime > 0, `演示对局 gameTime 未就绪：${JSON.stringify(state?.snapshot?.gameTime)}`);
    const flash = state.flash;
    assert(flash && flash.sessionId, '演示对局应返回 flash 会话');
    assert(flash.clockBasis === 'game' && flash.gameTime > 0, 'flash 快照应标明 game 时钟并带当前 gameTime');
    const snap = state.snapshot;
    const target = flash && snap?.enemyWatch?.find(w => (w.summoners ?? []).some(s => s.name === '闪现' || s.key === '闪现'));
    assert(target, '演示对局应至少有 1 名携带闪现的敌方英雄');
    const enemyId = String(target.unitKey);
    const secondSpell = (target.summoners ?? []).find(s => (s.name || s.key) !== '闪现');
    // 未知动作
    const unknown = await postJson('/api/flash', { action: 'do_something', sessionId: flash.sessionId });
    assert(unknown.status === 400 && unknown.data?.ok === false, '未知动作应 400');
    // 旧会话拒绝
    const stale = await postJson('/api/flash', { action: 'report_flash', sessionId: 'old-session', enemyId });
    assert(stale.status === 409 && stale.data?.code === 'FLASH_STALE_SESSION', '旧会话请求应 409');
    // 上报（默认 300 秒估算）
    const rep = await postJson('/api/flash', { action: 'report_flash', sessionId: flash.sessionId, enemyId, source: 'manual' });
    assert(rep.status === 200 && rep.data?.ok, `上报失败：${rep.status} ${JSON.stringify(rep.data)}`);
    assert(rep.data.record && rep.data.record.expiresAt > Date.now(), '应返回权威记录');
    assert(rep.data.record.basis.includes('未计入符文/装备急速'), '未提供急速时应注明未计入');
    assert(rep.data.record.clockBasis === 'game' && rep.data.record.readyAtGameTime > snap.gameTime, '新记录应以游戏时钟记录 readyAtGameTime');
    const id = rep.data.record.id;
    const rev = rep.data.record.revision;
    // 同一敌人第二个召唤师技能（计分板来源）与闪现各自独立计时
    if (secondSpell) {
      const spellKey = secondSpell.key || secondSpell.name;
      const repSpell = await postJson('/api/flash', { action: 'report_flash', sessionId: flash.sessionId, enemyId, spellKey, source: 'scoreboard' });
      assert(repSpell.status === 200 && repSpell.data?.ok, `第二技能上报失败：${repSpell.status} ${JSON.stringify(repSpell.data)}`);
      assert(repSpell.data.record.spellKey === spellKey && repSpell.data.record.source === 'scoreboard', '计分板上报应保留技能名与来源');
      assert(repSpell.data.flash.timers.filter(t => t.enemyId === enemyId).length === 2, '同一敌人的两个召唤师技能应各自计时');
    }
    // 旧的 expectedRevision
    const a1 = await postJson('/api/flash', { action: 'adjust_flash', sessionId: flash.sessionId, id, deltaSeconds: -10, expectedRevision: rev });
    assert(a1.status === 200 && a1.data?.ok && a1.data.appliedSec === -10, `-10 失败：${JSON.stringify(a1.data)}`);
    const a2 = await postJson('/api/flash', { action: 'adjust_flash', sessionId: flash.sessionId, id, deltaSeconds: -10, expectedRevision: rev });
    assert(a2.status === 409 && a2.data?.code === 'FLASH_STALE_RECORD', '旧版本修正应 409');
    // 非法参数
    const badDelta = await postJson('/api/flash', { action: 'adjust_flash', sessionId: flash.sessionId, id, deltaSeconds: 'abc' });
    assert(badDelta.status === 400 && badDelta.data?.ok === false, '非数字修正量应 400');
    const huge = await postJson('/api/flash', { action: 'adjust_flash', sessionId: flash.sessionId, id, deltaSeconds: 100000 });
    assert(huge.status === 400 && huge.data?.ok === false, '超大修正量应 400');
    const ghost = await postJson('/api/flash', { action: 'clear_flash', sessionId: flash.sessionId, id: 'no-such-id' });
    assert(ghost.status === 404 && ghost.data?.ok === false, '不存在的记录应 404');
    // 状态轮询反映权威记录
    const state2 = await (await fetch(base + '/api/state')).json();
    assert(state2.flash?.timers?.some(t => t.id === id), '/api/state 应包含刚上报的计时');
    // 清除
    const clr = await postJson('/api/flash', { action: 'clear_flash', sessionId: flash.sessionId, id });
    assert(clr.status === 200 && clr.data?.ok, '清除失败');
    const state3 = await (await fetch(base + '/api/state')).json();
    assert(!state3.flash?.timers?.some(t => t.id === id), '清除后不应再出现在权威状态中');
    // 演示对局切换（restart-demo）后，旧会话的请求应被拒绝，计时清空
    const rep2 = await postJson('/api/flash', { action: 'report_flash', sessionId: flash.sessionId, enemyId, source: 'manual' });
    assert(rep2.status === 200 && rep2.data?.ok, '再次上报失败');
    const restarted = await postJson('/api/action', { action: 'restart-demo' });
    assert(restarted.status === 200 && restarted.data?.ok, `重开演示失败：${JSON.stringify(restarted.data)}`);
    const state4 = await (await fetch(base + '/api/state')).json();
    assert(state4.flash?.sessionId && state4.flash.sessionId !== flash.sessionId, '重开对局后会话 ID 应变化');
    eq(state4.flash.timers.length, 0, '新开一局应清空上一局计时');
    const stale2 = await postJson('/api/flash', { action: 'report_flash', sessionId: flash.sessionId, enemyId });
    assert(stale2.status === 409 && stale2.data?.code === 'FLASH_STALE_SESSION', '新对局中旧会话上报应被拒绝');
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    await new Promise(r => setTimeout(r, 200));
    try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

console.log(`\n${failures.length ? 'FAILED' : 'PASS'} 闪现冷却估算回归：${passed} 项通过${failures.length ? `，${failures.length} 项失败` : ''}`);
if (failures.length) {
  for (const f of failures) console.error(`\n✗ ${f.name}\n${f.error?.message || f.error}`);
  process.exit(1);
}
