// 运行：node live-coach/tests/flash-tracker-regression.mjs
// 双招冷却追踪板块（围绕 lol-cd-tracker 重建）回归：纯逻辑核心 + 前端/浮层集成点。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COSMIC_INSIGHT_HASTE, IONIAN_BOOTS_HASTE, TRACKER_SPELLS, TRACKER_LANES, TRACKER_LANE_BADGE,
  TRACKER_STORAGE_KEY, computeHaste, calcCooldown, formatTrackerTime, trackerSpell,
  normalizeLanePosition, defaultTrackerConfig, normalizeTrackerConfig, loadTrackerConfig, saveTrackerConfig,
  buildTrackerModel,
} from '../public/flash-tracker-core.mjs';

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
    throw new Error(`${message || '值不相等'}：预期 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`);
  }
}

function fakeStorage(initial = null) {
  let value = initial;
  return {
    getItem(key) { return key === TRACKER_STORAGE_KEY ? value : null; },
    setItem(key, next) { if (key === TRACKER_STORAGE_KEY) value = String(next); },
    get raw() { return value; },
  };
}

function makeEnemy(position, championId, name, extra = {}) {
  return { championId, apiId: `api${championId}`, name, championName: name, position, portrait: `assets/champions/${championId}.png`, isDead: false, ...extra };
}

function makeSnapshot() {
  const enemies = [
    makeEnemy('BOTTOM', 202, '烬'),
    makeEnemy('UTILITY', 16, '索拉卡'),
    makeEnemy('TOP', 86, '盖伦'),
    makeEnemy('JUNGLE', 64, '李青'),
    makeEnemy('MIDDLE', 103, '阿狸'),
  ];
  const enemyWatch = enemies.map(enemy => ({
    unitKey: String(enemy.championId), championId: enemy.championId, name: enemy.name, portrait: enemy.portrait,
    summoners: [
      { kind: 'summoner', key: enemy.championId === 103 ? '引燃' : '闪现', name: enemy.championId === 103 ? '引燃' : '闪现', cooldownSec: enemy.championId === 103 ? 180 : 300, icon: '', tracked: true },
      { kind: 'summoner', key: enemy.championId === 202 ? '治疗' : (enemy.championId === 86 ? '传送' : '闪现'), name: enemy.championId === 202 ? '治疗' : (enemy.championId === 86 ? '传送' : '闪现'), cooldownSec: 240, icon: '', tracked: true },
    ],
    abilities: [],
  }));
  return { enemies, enemyWatch };
}

await test('急速常量与 lol-cd-tracker 一致（星界洞悉 18 / 明朗之靴 12）', () => {
  eq([COSMIC_INSIGHT_HASTE, IONIAN_BOOTS_HASTE], [18, 12]);
  eq(computeHaste(false, false), 0);
  eq(computeHaste(true, false), 18);
  eq(computeHaste(false, true), 12);
  eq(computeHaste(true, true), 30);
  eq(computeHaste(1, 'x'), 30, '真值按 lol-cd-tracker 的布尔风格取');
});

await test('calcCooldown 与 lol-cd-tracker 公式一致：round(base * 100 / (100 + haste))', () => {
  eq(calcCooldown(300, 0), 300);
  eq(calcCooldown(300, 18), 254); // 300*100/118 = 254.24
  eq(calcCooldown(300, 12), 268); // 267.86
  eq(calcCooldown(300, 30), 231); // 230.77
  eq(calcCooldown(180, 0), 180);
  eq(calcCooldown(180, 12), 161); // 160.71
  eq(calcCooldown(15, 18), 13); // 12.71
  eq(calcCooldown('bad', 0), 300, '非法基础冷却回退 300');
  eq(calcCooldown(300, -5), 300, '负急速按 0 处理');
});

await test('formatTrackerTime 输出 MM:SS（分钟补零）', () => {
  eq(formatTrackerTime(0), '00:00');
  eq(formatTrackerTime(4), '00:04');
  eq(formatTrackerTime(59), '00:59');
  eq(formatTrackerTime(60), '01:00');
  eq(formatTrackerTime(231), '03:51');
  eq(formatTrackerTime(300), '05:00');
  eq(formatTrackerTime(-3), '00:00');
});

await test('trackerSpell：中文规范名、英文别名与未知技能', () => {
  eq(trackerSpell('闪现')?.key, '闪现');
  eq(trackerSpell('flash')?.key, '闪现');
  eq(trackerSpell('FLASH')?.key, '闪现');
  eq(trackerSpell('引燃')?.key, '引燃');
  eq(trackerSpell('ignite')?.key, '引燃');
  eq(trackerSpell('惩戒')?.baseCooldownSec, 15);
  eq(trackerSpell('治疗术')?.key, '治疗');
  eq(trackerSpell('SummonerSmite')?.key, '惩戒', 'rawDisplayName 原始名（SummonerSmite）映射为惩戒');
  eq(trackerSpell('SummonerFlash')?.key, '闪现');
  eq(trackerSpell('summonerheal')?.key, '治疗');
  eq(trackerSpell('原初惩戒')?.key, '惩戒', '人机/升级版「原初惩戒」映射为惩戒');
  eq(trackerSpell('解封的传送')?.key, '传送', '升级版「解封的传送」映射为传送');
  eq(trackerSpell('Unleashed Teleport')?.key, '传送', '英文升级传送映射为传送');
  eq(trackerSpell('幽灵疾步')?.key, '疾跑');
  eq(trackerSpell('未知技能'), null);
  eq(trackerSpell(''), null);
  eq(trackerSpell(null), null);
});

await test('技能表包含 lol-cd-tracker 的 9 个召唤师技能且基础冷却正确', () => {
  const map = Object.fromEntries(TRACKER_SPELLS.map(s => [s.key, s.baseCooldownSec]));
  eq(map, { 闪现: 300, 引燃: 180, 传送: 360, 治疗: 240, 疾跑: 210, 虚弱: 210, 净化: 210, 屏障: 180, 惩戒: 15 });
  for (const spell of TRACKER_SPELLS) assert(spell.icon.endsWith(`/${spell.id}.png`), `${spell.key} 图标路径应对应 id`);
});

await test('分路别名归一化与徽标（TOP/JG/MID/ADC/SUP）', () => {
  eq(TRACKER_LANES, ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']);
  eq(TRACKER_LANE_BADGE, { TOP: 'TOP', JUNGLE: 'JG', MIDDLE: 'MID', BOTTOM: 'ADC', UTILITY: 'SUP' });
  eq(normalizeLanePosition('mid'), 'MIDDLE');
  eq(normalizeLanePosition('ADC'), 'BOTTOM');
  eq(normalizeLanePosition('辅助'), 'UTILITY');
  eq(normalizeLanePosition(''), '');
  eq(normalizeLanePosition('unknown'), '');
});

await test('默认配置与配置规整（缩放 0.5–1.5、非法数据回退、脏值夹取）', () => {
  const def = defaultTrackerConfig();
  eq(def.scale, 1);
  for (const lane of TRACKER_LANES) eq(def.lanes[lane], { spells: lane === 'JUNGLE' ? ['闪现', '惩戒'] : ['闪现', '引燃'], cosmicInsight: false, ionianBoots: false });
  eq(normalizeTrackerConfig({ lanes: { JUNGLE: { spells: ['闪现', '引燃'] } } }).lanes.JUNGLE.spells, ['闪现', '惩戒'], '旧版统一默认「闪现+引燃」在打野位迁移为「闪现+惩戒」');
  eq(normalizeTrackerConfig({ lanes: { TOP: { spells: ['闪现', '引燃'] } } }).lanes.TOP.spells, ['闪现', '引燃']);
  eq(normalizeTrackerConfig({ lanes: { JUNGLE: { spells: ['引燃', '传送'] } } }).lanes.JUNGLE.spells, ['引燃', '传送'], '非旧默认的自定义保持不变');
  eq(normalizeTrackerConfig(null).scale, 1);
  eq(normalizeTrackerConfig('garbage').scale, 1);
  eq(normalizeTrackerConfig({ scale: 5 }).scale, 1.5, '上限夹取 1.5');
  eq(normalizeTrackerConfig({ scale: 0.1 }).scale, 0.5, '下限夹取 0.5');
  eq(normalizeTrackerConfig({ scale: 1.234 }).scale, 1.23, '保留两位小数');
  const dirty = normalizeTrackerConfig({ scale: 1.2, lanes: { TOP: { spells: ['治疗', 'unknown'], cosmicInsight: true }, MIDDLE: { spells: ['flash', 'teleport'], ionianBoots: 1 } } });
  eq(dirty.lanes.TOP.spells, ['治疗', '引燃'], '未知技能回退默认');
  eq(dirty.lanes.TOP.cosmicInsight, true);
  eq(dirty.lanes.MIDDLE.spells, ['闪现', '传送'], '英文别名规整为中文');
  eq(dirty.lanes.MIDDLE.ionianBoots, true);
  eq(dirty.lanes.BOTTOM, { spells: ['闪现', '引燃'], cosmicInsight: false, ionianBoots: false });
});

await test('配置读写 localStorage 键（lolcoach-flash-tracker-v1）', () => {
  eq(TRACKER_STORAGE_KEY, 'lolcoach-flash-tracker-v1');
  const storage = fakeStorage();
  const base = defaultTrackerConfig();
  base.lanes.BOTTOM.spells = ['闪现', '治疗'];
  base.lanes.BOTTOM.ionianBoots = true;
  base.scale = 0.85;
  const saved = saveTrackerConfig(storage, base);
  eq(saved.lanes.BOTTOM.spells, ['闪现', '治疗']);
  const loaded = loadTrackerConfig(storage);
  eq(loaded.scale, 0.85);
  eq(loaded.lanes.BOTTOM.spells, ['闪现', '治疗']);
  eq(loaded.lanes.BOTTOM.ionianBoots, true);
  eq(loadTrackerConfig(null).scale, 1, '无存储时回退默认');
  eq(loadTrackerConfig({ getItem() { throw new Error('blocked'); } }).scale, 1, '存储抛错时回退默认');
  eq(loadTrackerConfig(fakeStorage('{bad json')).scale, 1, 'JSON 损坏时回退默认');
  assert(fakeStorage('{bad').getItem(TRACKER_STORAGE_KEY) === '{bad');
});

await test('buildTrackerModel：5 路按 position 匹配，缺口按顺序补位，无快照也始终 5 路', () => {
  const snapshot = makeSnapshot();
  snapshot.enemies.reverse(); // 打乱顺序，验证按分路而非顺序匹配
  const model = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: null, now: 1_000_000 });
  eq(model.lanes.map(l => l.lane), ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']);
  eq(model.lanes.map(l => l.name), ['盖伦', '李青', '阿狸', '烬', '索拉卡']);
  eq(model.lanes.map(l => l.badge), ['TOP', 'JG', 'MID', 'ADC', 'SUP']);
  eq(model.lanes.map(l => l.enemyId), ['86', '64', '103', '202', '16'], 'enemyId 取 enemyWatch.unitKey');
  const empty = buildTrackerModel({ config: defaultTrackerConfig(), snapshot: null, flash: null });
  eq(empty.lanes.length, 5);
  assert(empty.lanes.every(l => !l.hasEnemy && l.enemyId === ''), '无快照时 5 路为空槽');
  const positioned = buildTrackerModel({ config: defaultTrackerConfig(), snapshot: { enemies: [makeEnemy('BOTTOM', 202, '烬')], enemyWatch: [] } });
  eq(positioned.lanes.map(l => l.hasEnemy), [false, false, false, true, false], '标了分路的敌人落到对应路');
  const partial = buildTrackerModel({ config: defaultTrackerConfig(), snapshot: { enemies: [makeEnemy('', 202, '烬'), makeEnemy('', 86, '盖伦')], enemyWatch: [] } });
  eq(partial.lanes.map(l => l.hasEnemy), [true, true, false, false, false], '未标分路的敌人按顺序补位（lol-cd-tracker 固定 5 路）');
});

await test('buildTrackerModel：优先使用敌方携带的召唤师技能（observed 锁定），无 watch 时用用户配置', () => {
  const snapshot = makeSnapshot();
  const model = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: null });
  const top = model.lanes.find(l => l.lane === 'TOP');
  eq(top.spells.map(s => s.spellKey), ['闪现', '传送'], '盖伦 carry 闪现+传送，按 watch 覆盖默认引燃');
  assert(top.spells.every(s => s.observed), 'observed 标记用于禁用技能下拉');
  const mid = model.lanes.find(l => l.lane === 'MIDDLE');
  eq(mid.spells.map(s => s.spellKey), ['引燃', '闪现'], '阿狸：上格=第一个技能（引燃），下格=闪现');
  const jg = model.lanes.find(l => l.lane === 'JUNGLE');
  eq(jg.spells.map(s => s.spellKey), ['闪现', '惩戒'], '李青观测到两个相同技能（重复）时不采信，打野按默认「闪现+惩戒」显示');
  assert(jg.spells.every(s => !s.observed), '重复观测应被丢弃');
  const single = buildTrackerModel({
    config: defaultTrackerConfig(),
    snapshot: {
      enemies: [makeEnemy('JUNGLE', 64, '李青')],
      enemyWatch: [{ unitKey: '64', championId: 64, name: '李青', summoners: [{ kind: 'summoner', key: '惩戒', name: '惩戒', tracked: true }], abilities: [] }],
    },
    flash: null,
  });
  const jgSingle = single.lanes.find(l => l.lane === 'JUNGLE');
  eq(jgSingle.spells.map(s => s.spellKey), ['惩戒', '闪现'], '只观测到一个技能时另一槽按分路默认补位且不重复');
  assert(jgSingle.spells[0].observed && !jgSingle.spells[1].observed, '单槽观测标记正确');
  const noWatch = buildTrackerModel({
    config: normalizeTrackerConfig({ lanes: { BOTTOM: { spells: ['闪现', '治疗'] } } }),
    snapshot: { enemies: [makeEnemy('BOTTOM', 202, '烬')], enemyWatch: [] },
    flash: null,
  });
  const bot = noWatch.lanes.find(l => l.lane === 'BOTTOM');
  eq(bot.spells.map(s => s.spellKey), ['闪现', '治疗'], '无公开携带数据时使用用户配置');
  assert(bot.spells.every(s => !s.observed));
});

await test('buildTrackerModel：星界洞悉/明朗之靴按公式折算冷却并体现在空闲/计时上', () => {
  const snapshot = makeSnapshot();
  const base = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: null });
  const botBase = base.lanes.find(l => l.lane === 'BOTTOM').spells[0]; // 闪现 observed，基础 300
  eq(botBase.baseCooldownSec, 300);
  eq(botBase.cooldownSec, 300);
  eq(botBase.status, 'idle');
  eq(botBase.clock, '300s', '空闲时显示带单位的冷却秒数（lol-cd-tracker 风格）');
  eq(botBase.idleClock, '05:00');

  const cfg = defaultTrackerConfig();
  cfg.lanes.BOTTOM.cosmicInsight = true;
  cfg.lanes.BOTTOM.ionianBoots = true;
  const hasted = buildTrackerModel({ config: cfg, snapshot, flash: null });
  const bot = hasted.lanes.find(l => l.lane === 'BOTTOM');
  eq(bot.haste, 30);
  eq(bot.spells[0].haste, 30);
  eq(bot.spells[0].cooldownSec, 231, '闪现 300 秒 + 30 急速 → 231 秒');
  eq(bot.spells[0].clock, '231s');
  eq(bot.spells[0].idleClock, '03:51');
  eq(bot.spells[1].cooldownSec, 185, '治疗 240 秒 + 30 急速 → 185 秒 (24000/130=184.6)');
  const otherLane = hasted.lanes.find(l => l.lane === 'TOP');
  eq(otherLane.haste, 0, '急速按分路独立配置');
  eq(otherLane.spells[0].cooldownSec, 300);
});

await test('buildTrackerModel：有对局会话时只认 /api/flash 服务端计时（游戏时钟），冷却/✓/收起与 flashTimerView 一致', () => {
  const snapshot = makeSnapshot();
  const gameTime = 100;
  const flash = {
    sessionId: 's1', version: 1, clockBasis: 'game', gameTime, baseCooldownSec: 300, adjustStepSec: 10, urgentSec: 15,
    readyDisplayMs: 5000, minRemainingMs: 1000,
    timers: [
      { id: 't1', enemyId: '202', spellKey: '闪现', spellName: '闪现', championName: '烬', revision: 3, readyAtGameTime: 325, hideAtGameTime: 330, changedAtGameTime: 100, expiresAt: 0, reportedAt: 0, lastChangedAt: 0, cooldownSec: 225, baseCooldownSec: 300, urgent: false, state: 'cooling', remainingMs: 0, remainingSec: 0 },
    ],
  };
  const cooling = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: { ...flash, gameTime: 100 } });
  const botCooling = cooling.lanes.find(l => l.lane === 'BOTTOM').spells[0];
  eq(botCooling.status, 'cooling');
  eq(botCooling.timerId, 't1');
  eq(botCooling.revision, 3);
  eq(botCooling.clock, '03:45', '325-100=225 秒 → 03:45');
  eq(botCooling.remainingSec, 225);
  eq(botCooling.urgent, false);
  const other = cooling.lanes.find(l => l.lane === 'BOTTOM').spells[1];
  eq(other.status, 'idle', '未上报的技能仍为空闲');
  assert(!cooling.lanes.find(l => l.lane === 'TOP').spells[0].timerId, '其他分路不受影响');

  const urgent = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: { ...flash, gameTime: 318 } });
  const botUrgent = urgent.lanes.find(l => l.lane === 'BOTTOM').spells[0];
  eq(botUrgent.status, 'cooling');
  eq(botUrgent.urgent, true);
  eq(botUrgent.clock, '00:07');

  const ready = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: { ...flash, gameTime: 326 } });
  const botReady = ready.lanes.find(l => l.lane === 'BOTTOM').spells[0];
  eq(botReady.status, 'ready');
  eq(botReady.clock, '✓');
  eq(botReady.urgent, false);

  const hidden = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: { ...flash, gameTime: 331 } });
  const botHidden = hidden.lanes.find(l => l.lane === 'BOTTOM').spells[0];
  eq(botHidden.status, 'idle', '到期 5 秒后收起回到空闲');
  eq(botHidden.timerId, '', '已收起的计时不再暴露 timerId');

  // 游戏时钟暂停时显示冻结：墙钟前进不影响
  const frozen = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: { ...flash, gameTime: 200 }, now: 9_999_999_000 });
  eq(frozen.lanes.find(l => l.lane === 'BOTTOM').spells[0].clock, '02:05', '只用游戏时钟计算（325-200=125 秒）');
});

await test('buildTrackerModel：无会话时主窗口本地兜底计时（墙钟）：冷却→✓ 5秒→空闲', () => {
  const snapshot = makeSnapshot();
  const now = 1_000_000;
  const localTimers = { 'BOTTOM:0': { readyAt: now + 231_000 } };
  const cooling = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: null, now: now + 1_000, localTimers });
  const sp = cooling.lanes.find(l => l.lane === 'BOTTOM').spells[0];
  eq(sp.status, 'cooling');
  eq(sp.clock, '03:50', 'ceil(230) 秒 → 03:50');
  eq(sp.remainingSec, 230);
  eq(sp.urgent, false);
  eq(sp.timerId, '', '本地兜底不冒充服务端 timerId');

  const urgent = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: null, now: now + 231_000 - 12_000, localTimers });
  eq(urgent.lanes.find(l => l.lane === 'BOTTOM').spells[0].urgent, true, '最后 15 秒 urgent');

  const ready = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: null, now: now + 231_000 + 1_000, localTimers });
  eq(ready.lanes.find(l => l.lane === 'BOTTOM').spells[0].status, 'ready');
  eq(ready.lanes.find(l => l.lane === 'BOTTOM').spells[0].clock, '✓');

  const gone = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: null, now: now + 231_000 + 6_000, localTimers });
  eq(gone.lanes.find(l => l.lane === 'BOTTOM').spells[0].status, 'idle', '✓ 停留 5 秒后回到空闲');

  const withSession = buildTrackerModel({ config: defaultTrackerConfig(), snapshot, flash: { sessionId: 's2', gameTime: 50, timers: [] }, now: now + 1_000, localTimers });
  eq(withSession.lanes.find(l => l.lane === 'BOTTOM').spells[0].status, 'idle', '有对局会话时忽略本地兜底计时');
});

await test('集成点：主窗口 index.html 已移除双招冷却追踪卡片；app.mjs 与浮层 overlay.js / hextech.css 仍保留 lol-cd-tracker 风格板块', () => {
  const html = readFileSync(join(COACH_DIR, 'public', 'index.html'), 'utf8');
  const app = readFileSync(join(COACH_DIR, 'public', 'app.mjs'), 'utf8');
  const overlay = readFileSync(join(COACH_DIR, 'public', 'overlay.js'), 'utf8');
  const css = readFileSync(join(COACH_DIR, 'public', 'hextech.css'), 'utf8');

  assert(!html.includes('id="flashTracker"'), 'index.html 已移除主窗口双招冷却追踪板块');
  assert(!html.includes('id="ftLanes"') && !html.includes('id="ftScale"'), 'index.html 已移除 5 路容器与界面缩放滑块');
  assert(!html.includes('双招冷却追踪') && !html.includes('lol-cd-tracker'), 'index.html 不再引用双招冷却追踪板块');

  assert(app.includes("from './flash-tracker-core.mjs'"), 'app.mjs 应从 flash-tracker-core.mjs 导入');
  assert(app.includes('buildTrackerModel'), 'app.mjs 应使用 buildTrackerModel');
  assert(app.includes('renderFlashTracker'), 'app.mjs 应渲染主窗口追踪面板');
  assert(app.includes('flashTrackerClick'), 'app.mjs 应处理技能格点击（开始/清除计时）');
  assert(app.includes('flashTrackerChange'), 'app.mjs 应处理技能下拉/急速开关变更');
  assert(app.includes('initFlashTrackerUi'), 'app.mjs 应初始化追踪面板');
  assert(app.includes("source: 'manual'") && app.includes('flashClient.report(payload)'), 'app.mjs 有会话时应走 /api/flash 上报');
  assert(app.includes('hasteSource'), 'app.mjs 上报应带急速来源');
  assert(app.includes('flashTrackerLocal'), 'app.mjs 应有无对局时的本地兜底计时');
  assert(app.includes('renderFlashTracker();'), 'syncLive 应每轮刷新追踪面板');

  assert(overlay.includes("from './flash-tracker-core.mjs'"), 'overlay.js 应导入 flash-tracker-core.mjs');
  assert(overlay.includes('buildTrackerModel'), 'overlay.js 应构建 5 路追踪模型');
  assert(overlay.includes('trackerLaneHtml'), 'overlay.js 应渲染 lol-cd-tracker 风格卡片');
  assert(overlay.includes('timerRows(a, state.flash, state.snapshot)'), 'overlay.js 应把 snapshot 传给 timerRows');
  assert(overlay.includes('ov-trk-lane'), 'overlay.js 应输出 5 路卡片样式类');
  assert(overlay.includes('ov-trk-slot'), 'overlay.js 应输出技能槽');

  assert(css.includes('.ov-trk-lane'), 'hextech.css 应有局内 5 路卡片样式');
  assert(css.includes('.ov-trk-slot.is-cooling') && css.includes('.ov-trk-slot.is-ready') && css.includes('.ov-trk-slot.is-idle'), 'hextech.css 应有技能槽三态');
  assert(css.includes('.ov-trk-slot.is-urgent'), 'hextech.css 应有最后 15 秒红色提示');
  assert(css.includes('.flash-tracker') && css.includes('.ft-lane') && css.includes('.ft-slot'), 'hextech.css 应有主窗口面板样式');
  assert(css.includes('.ft-haste-btn.is-on'), 'hextech.css 应有急速开关高亮');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const failure of failures) console.error(`FAIL  ${failure.name}: ${failure.error?.message || failure.error}`);
  process.exit(1);
}
