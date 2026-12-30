// 运行：runtime\node.exe live-coach\tests\screen-regression.mjs
// 纯规则与后端状态回归；不启动浏览器、不读取真实屏幕。浏览器 OCR 端到端另行验证。
import fs from 'node:fs';
import { compactForMatch, cleanOcrLines, extractCastAnnouncements, extractScreenSignals, looksLikeChat } from '../public/screen-core.mjs';
import * as client from '../public/screen.mjs';
import { buildContext, CoachSession } from '../src/coach-core.mjs';
import { buildEnemyWatch } from '../src/decision-engine.mjs';

let passed = 0;
function check(name, condition) {
  if (!condition) throw new Error(`FAIL ${name}`);
  passed += 1;
  console.log(`PASS ${name}`);
}

// 实测浏览器合成画面的 1.5 倍灰度 OCR 输出。展示保留原文，匹配才有边界明确的纠错。
const ocr = cleanOcrLines([
  { text: '金 克 丝 : 我 没 内 了', confidence: 80.4 },
  { text: 'EER: 敌 方 没有 闪现', confidence: 69 },
  { text: '赵 信 : 打 野 不 见 了', confidence: 90 },
  { text: '金 克 丝 : 撤退', confidence: 92 },
]);
check('四条 OCR 原文均保留', ocr.length === 4 && ocr[0].text === '金 克 丝 : 我 没 内 了');
check('整行汉字置信度可用', ocr[0].confidence === 80 && ocr[3].confidence === 92);
check('上下文内纠正没内了为没闪了', compactForMatch(ocr[0].text).endsWith('我没闪了'));
check('不把普通误读都联想成技能词', compactForMatch('金克丝：我没肉了') === '金克丝我没肉了');
const signals = extractScreenSignals(ocr);
check('四条合成屏幕文字得到四类提醒', ['own-no-flash', 'enemy-no-flash', 'gank-warning', 'retreat-call'].every(t => signals.filter(s => s.type === t).length === 1));
check('提醒保留 OCR 原文作为依据', signals.find(s => s.type === 'own-no-flash')?.quote === '金 克 丝 : 我 没 内 了');

const negatives = [
  '金克丝：这波兵线好多', '金克丝：我有闪现', '对面打野有闪现', '对面打野闪现还在',
  '金克丝：我没肉了', '蕾欧娜：等我先手', '队友：这皮肤好看吗', '提醒：不要购买其他皮肤',
];
check('普通聊天、技能可用、无关提示不会误触发', negatives.every(t => extractScreenSignals([t]).length === 0));
check('显式敌方大招信息可识别', extractScreenSignals(['赵信：敌方没有大招'])[0]?.type === 'enemy-no-ult');
check('没有冒号的明确短句仍能作为队友消息', looksLikeChat('打野不见了') && extractScreenSignals(['打野不见了'])[0]?.type === 'gank-warning');
check('纯 HUD 标签不完全当作玩家发言', extractScreenSignals(['射程 550','攻击速度 +10%']).length === 0);
check('裁剪坐标是安全整数', JSON.stringify(client.regionRect({ x: .008, y: .48, width: .472, height: .405 }, 1920, 1080)) === JSON.stringify({ sx: 15, sy: 518, sw: 906, sh: 437 }));
check('空与异常输入不抛错', cleanOcrLines(null).length === 0 && extractScreenSignals([null, 3, { text: '' }, { text: 'x'.repeat(200) }]).length === 0);
check('前端纯函数可独立导入', typeof client.createScreenCoach === 'function' && client.confidenceText(80) === '较清晰' && client.confidenceText(0) === '未给出置信度');

// 后端：新文字进入训练提醒一次；同一原文的后续 OCR 采样只更新回执，不重复刷屏。
const coach = new CoachSession('live');
let screen = coach.observeScreen({ lines: ocr, ocrMs: 641 });
check('后端只接收清洗后的文字和耗时', screen.lines.length === 4 && screen.observations === 1 && screen.lastOcrMs === 641 && screen.active === true);
check('后端信号来自 OCR 文字而非截图', screen.lastSignals.length === 4 && screen.lastSignals.every(s => s.quote));
check('新信号进入提醒流并标记来源', coach.feed.filter(x => x.category === 'screen').length === 4 && coach.feed.some(x => x.source === 'screen' && x.evidence.includes('我没内了'.split('').join(' '))));
screen = coach.observeScreen({ lines: ocr, ocrMs: 520 });
check('同一原文再次识读不重复提醒', coach.feed.filter(x => x.category === 'screen').length === 4 && screen.observations === 2 && screen.lastOcrMs === 520);
screen = coach.observeScreen({ lines: ['金克丝：对面治疗交了','金克丝：集火赵信'], ocrMs: 480 });
check('后续新文字仍可产生新建议', coach.feed.filter(x => x.category === 'screen').length === 5 && screen.lastSignals.some(s => s.type === 'enemy-summoner-heal'));
screen = coach.stopScreen();
check('停止后清空屏幕文字与活动状态', screen.active === false && screen.lines.length === 0 && screen.lastSignals.length === 0);
// ===== 3.1 修订：聊天框「XX使用了YY」播报 → 自动启动对局计时（头像 + 技能图标 + 冷却倒计时） =====
const castOf = (line) => extractCastAnnouncements([line])[0] || null;
check('播报解析：中文「使用了」+ 技能名', castOf('德莱厄斯使用了闪现')?.spell === '闪现' && castOf('德莱厄斯使用了闪现')?.left === '德莱厄斯');
check('播报解析：带发送者/英雄前缀的播报仍能取出“谁使用了”', castOf('金克丝 (凯特琳): 德莱厄斯使用了闪现')?.spell === '闪现' && castOf('金克丝 (凯特琳): 德莱厄斯使用了闪现')?.left.endsWith('德莱厄斯'));
check('播报解析：英文 used / has used 与中文别名统一', castOf('Darius has used Flash')?.spell === '闪现' && castOf('德莱厄斯 used Flash')?.spell === '闪现' && castOf('皮城女警 使用了 治疗术')?.spell === '治疗' && castOf('德莱厄斯 使用了 幽灵疾步')?.spell === '疾跑' && castOf('德莱厄斯使用了点燃')?.spell === '引燃');
check('播报解析：OCR 字间空格与拆成上下两行都能拼回', castOf('德 莱 厄 斯 使 用 了 闪 现')?.spell === '闪现' && extractCastAnnouncements(['德莱厄斯使用了', '闪现'])[0]?.spell === '闪现' && extractCastAnnouncements(['德 莱 厄 斯 使 用 了', '闪 现'])[0]?.spell === '闪现');
check('播报解析：疑问/假设/组合句/口语没闪不会被当成播报', ['德莱厄斯使用了闪现吗', '如果德莱厄斯使用了闪现就好了', '德莱厄斯使用了传送门', '德莱厄斯使用了闪现和引燃', '德莱厄斯使用了闪现，快跑', '我没闪现了', '使用了闪现', '德莱厄斯使用了'].every(t => extractCastAnnouncements([t]).length === 0));
check('播报解析：聊天里的“敌方没闪”仍由原有规则处理，不产生播报对象', extractCastAnnouncements(ocr).length === 0 && extractScreenSignals(ocr).length === 4);

const castDataset = JSON.parse(fs.readFileSync(new URL('../public/assets/data/champions.json', import.meta.url), 'utf8'));
const castBuilds = JSON.parse(fs.readFileSync(new URL('../public/assets/data/builds.json', import.meta.url), 'utf8'));
const castCtx = buildContext(castDataset, castBuilds, {});
function castPlayer(name, { team = 'ORDER', championId = name, apiId = '', epithet = '', roles = [], position = '', portrait = '', summoners = [] } = {}) {
  return {
    championId, apiId: apiId || name, name, epithet, team, position, portrait, summoners, isDead: false, respawnTimer: 0,
    champion: { name, roles },
    scores: { kills: 0, deaths: 0, assists: 0, cs: 10, wardScore: 0 },
    items: [], level: 5, hp: 900, hpMax: 1000, hpPct: 0.9, mana: 400, manaMax: 500, manaPct: 0.8, gold: 600,
  };
}
const castOwn = castPlayer('金克丝', { championId: '222', roles: ['射手'], position: 'BOTTOM', portrait: '/assets/champion-icons/222.png' });
const castAllies = [castPlayer('蕾欧娜', { championId: '89', roles: ['坦克', '辅助'], position: 'UTILITY' })];
const castEnemies = [
  castPlayer('德莱厄斯', { team: 'CHAOS', championId: '122', apiId: 'Darius', epithet: '诺克萨斯之手', roles: ['战士'], position: 'TOP', portrait: '/assets/champion-icons/122.png', summoners: ['闪现', '引燃'] }),
  castPlayer('凯特琳', { team: 'CHAOS', championId: '51', apiId: 'Caitlyn', epithet: '皮城女武神', roles: ['射手'], position: 'BOTTOM', portrait: '/assets/champion-icons/51.png', summoners: ['闪现', '治疗'] }),
  castPlayer('盖伦', { team: 'CHAOS', championId: '86', apiId: 'Garen', epithet: '德玛西亚之力', roles: ['战士'], position: 'MIDDLE', portrait: '/assets/champion-icons/86.png', summoners: ['闪现', '虚弱'] }),
];
const castEnemyWatch = buildEnemyWatch(castEnemies, castBuilds);
let castNow = 1_790_000_000_000;
function castSnap(gameTime = 600) {
  return {
    mode: 'live', isDemo: false, supported: true, error: null, nowMs: castNow, gameTime,
    own: castOwn, allies: castAllies, enemies: castEnemies, enemyWatch: castEnemyWatch, events: [], rec: null, prep: null, _rawPlayers: [],
  };
}
const realDateNow = Date.now;
Date.now = () => castNow;
try {
  // 没有任何对局快照时保持安静：不认识敌方阵容就绝不猜是谁用了技能。
  const lone = new CoachSession('live');
  lone.observeScreen({ lines: ['德莱厄斯使用了闪现'], ocrMs: 400 });
  check('没有对局快照时不自动计时也不抛错', lone.publicMarks().length === 0 && lone.publicScreen().casts.length === 0 && lone.flashPublicState(castNow).timers.length === 0);

  const castCoach = new CoachSession('live', castCtx);
  castCoach.observe(castSnap(600));
  check('开局前没有任何召唤师技能计时', castCoach.publicMarks().length === 0 && castCoach.flashPublicState(castNow).timers.length === 0 && castCoach.publicState(castNow).assistant.timerBoard.summoners.length === 0);

  // 1) 首次读到「德莱厄斯使用了闪现」→ 写入与计分板点击同一套闪现计时（chat 来源），显示在“对局计时”里。
  castCoach.observeScreen({ lines: ['德莱厄斯使用了闪现'], ocrMs: 480 });
  let timers = castCoach.flashPublicState(castNow).timers;
  const flashTimer = timers.find(t => t.championName === '德莱厄斯' && t.spellKey === '闪现');
  check('首次读到“XX使用了闪现”自动启动闪现计时（聊天播报来源）', timers.length === 1 && flashTimer?.source === 'chat' && flashTimer.sourceLabel === '聊天播报' && flashTimer.cooldownSec === 300 && flashTimer.remainingSec === 300 && flashTimer.ready === false && flashTimer.reportedGameTime === 600);
  check('计时条目带英雄头像、技能图标与官方中文技能名', flashTimer.portrait === '/assets/champion-icons/122.png' && flashTimer.spellIcon === '/assets/build-icons/spells/4.png' && flashTimer.spellName === '闪现' && flashTimer.championName === '德莱厄斯');
  check('计时依据写明是聊天播报估算而不是官方冷却', flashTimer.basis.includes('聊天播报') && !flashTimer.basis.includes('按你点按的时刻起算'));
  check('聊天播报不再写入旧的英雄技能 marks（避免两套计时各显示一份）', castCoach.publicMarks().length === 0);
  let castFeed = castCoach.feed.filter(x => x.autoTimed);
  check('自动计时写入提醒流并保留播报原文', castFeed.length === 1 && castFeed[0].category === 'track' && castFeed[0].source === 'screen' && castFeed[0].tone === 'good' && castFeed[0].title === '对局计时：德莱厄斯 使用了闪现' && castFeed[0].evidence === '德莱厄斯使用了闪现' && castFeed[0].flashId === flashTimer.id && castFeed[0].text.includes('聊天播报原文：「德莱厄斯使用了闪现」'));
  let castScreen = castCoach.publicScreen();
  check('屏幕识读面板收到“对局计时”回执', castScreen.casts.length === 1 && castScreen.casts[0].championId === '122' && castScreen.casts[0].championName === '德莱厄斯' && castScreen.casts[0].spell === '闪现' && castScreen.casts[0].name === '闪现' && castScreen.casts[0].quote === '德莱厄斯使用了闪现' && castScreen.casts[0].gameTime === 600);
  let castBoard = castCoach.publicState(castNow).assistant.timerBoard;
  check('播报自动计时只进闪现计时，不占用英雄技能栏，也不重复出现在双招栏', castBoard.abilities.length === 0 && castBoard.summoners.length === 0 && castCoach.flashPublicState(castNow).timers.length === 1);

  // 2) 同一行被 OCR 连续读到（约 2 秒一次）→ 只走秒，不重置、不重复写提醒。
  castNow += 2000;
  castCoach.observe(castSnap(602));
  castCoach.observeScreen({ lines: ['德莱厄斯使用了闪现'], ocrMs: 460 });
  timers = castCoach.flashPublicState(castNow).timers;
  let sameFlash = timers.find(t => t.championName === '德莱厄斯' && t.spellKey === '闪现');
  check('重复识别到同一行播报不重置计时', timers.length === 1 && sameFlash.id === flashTimer.id && sameFlash.readyAtGameTime === flashTimer.readyAtGameTime && sameFlash.remainingSec === 298);
  check('重复识别不重复写提醒与回执', castCoach.feed.filter(x => x.autoTimed).length === 1 && castCoach.publicScreen().casts.length === 1);

  // 3) 带发送者/观战者前缀且前缀里含另一个敌方英雄名：仍归给真正使用技能的德莱厄斯；同时新技能治疗术→治疗 开始计时。
  castNow += 2000;
  castCoach.observe(castSnap(604));
  castCoach.observeScreen({ lines: ['金克丝 (凯特琳): 德莱厄斯使用了闪现', '凯特琳使用了治疗术'], ocrMs: 500 });
  timers = castCoach.flashPublicState(castNow).timers;
  const healTimer = timers.find(t => t.championName === '凯特琳' && t.spellKey === '治疗');
  sameFlash = timers.find(t => t.championName === '德莱厄斯' && t.spellKey === '闪现');
  check('带前缀的播报仍匹配到真正使用技能的英雄', timers.length === 2 && sameFlash.id === flashTimer.id && sameFlash.remainingSec === 296);
  check('治疗术/治疗归一后为凯特琳启动 240 秒计时', healTimer?.source === 'chat' && healTimer.cooldownSec === 240 && healTimer.remainingSec === 240 && healTimer.spellIcon === '/assets/build-icons/spells/7.png' && healTimer.portrait === '/assets/champion-icons/51.png');

  // 4) 新增一条没见过的技能（引燃）触发；同一帧里重复出现的治疗不重置。
  castNow += 1000;
  castCoach.observe(castSnap(605));
  castCoach.observeScreen({ lines: ['凯特琳使用了治疗', '德莱厄斯使用了引燃'], ocrMs: 490 });
  timers = castCoach.flashPublicState(castNow).timers;
  const igniteTimer = timers.find(t => t.championName === '德莱厄斯' && t.spellKey === '引燃');
  const healStill = timers.find(t => t.spellKey === '治疗');
  check('同一英雄的另一个召唤师技能单独计时（引燃 180 秒）', timers.length === 3 && igniteTimer?.cooldownSec === 180 && igniteTimer.remainingSec === 180 && igniteTimer.spellIcon === '/assets/build-icons/spells/14.png');
  check('同帧已见过的治疗只走秒不重置', healStill.id === healTimer.id && healStill.remainingSec === 239);
  castFeed = castCoach.feed.filter(x => x.autoTimed);
  check('三条自动计时各有自己的提醒与回执', castFeed.length === 3 && castCoach.publicScreen().casts.length === 3 && castFeed.map(x => x.title).join(' / ') === '对局计时：德莱厄斯 使用了闪现 / 对局计时：凯特琳 使用了治疗 / 对局计时：德莱厄斯 使用了引燃');

  // 5) 不在敌方阵容里的英雄 / 敌方没带的召唤师技能 / 我方英雄：都不计时、不写回执。
  castNow += 1000;
  castCoach.observe(castSnap(606));
  const beforeTimers = JSON.stringify(castCoach.flashPublicState(castNow).timers.map(t => [t.id, t.remainingSec]));
  castCoach.observeScreen({ lines: ['派克使用了闪现', '凯特琳使用了虚弱', '金克丝使用了闪现'], ocrMs: 500 });
  check('不认识或未携带的技能、我方英雄不启动计时', JSON.stringify(castCoach.flashPublicState(castNow).timers.map(t => [t.id, t.remainingSec])) === beforeTimers && castCoach.feed.filter(x => x.autoTimed).length === 3 && castCoach.publicScreen().casts.length === 3);

  // 6) 可手动取消；取消后同一条播报再次出现（新的施放）重新开始计时。
  const undo = castCoach.clearFlash(flashTimer.id);
  check('自动生成的闪现计时可取消', undo.ok && castCoach.flashPublicState(castNow).timers.length === 2 && !castCoach.flashPublicState(castNow).timers.some(t => t.championName === '德莱厄斯' && t.spellKey === '闪现'));
  castNow += 9000;
  castCoach.observe(castSnap(615));
  castCoach.observeScreen({ lines: ['德莱厄斯用了闪现'], ocrMs: 470 });
  timers = castCoach.flashPublicState(castNow).timers;
  const flashAgain = timers.find(t => t.championName === '德莱厄斯' && t.spellKey === '闪现');
  check('取消后再次出现新播报会重新计时', timers.length === 3 && flashAgain && flashAgain.id !== flashTimer.id && flashAgain.remainingSec === 300 && flashAgain.ready === false);

  // 7) 同一技能仍在冷却：即使 OCR 去重窗口（8 秒）已过、距首次超过 60 秒，再次读到同一播报也不重置——冷却期间只记一次。
  castNow += 56000;
  castCoach.observe(castSnap(671));
  const healBefore = castCoach.flashPublicState(castNow).timers.find(t => t.spellKey === '治疗');
  castCoach.observeScreen({ lines: ['凯特琳使用了治疗'], ocrMs: 480 });
  const healSame = castCoach.flashPublicState(castNow).timers.find(t => t.spellKey === '治疗');
  check('冷却期间重复播报不重置（即使 60 秒后重读同一行）', healSame.id === healBefore.id && healSame.readyAtGameTime === healBefore.readyAtGameTime && healSame.remainingSec === 173 && castCoach.publicScreen().casts.length === 4);

  // 8) 冷却走完（计时转好）后再出现新的“使用了”播报：重新按满冷却计时；OCR 字间空格的播报也走同一条路径。
  castNow += 175000;
  castCoach.observe(castSnap(846));
  castCoach.observeScreen({ lines: ['凯特琳使用了治疗', '德 莱 厄 斯 使 用 了 引 燃'], ocrMs: 480 });
  timers = castCoach.flashPublicState(castNow).timers;
  const healReset = timers.find(t => t.spellKey === '治疗');
  const igniteReset = timers.find(t => t.spellKey === '引燃');
  check('冷却结束后再次读到播报：治疗重新计时 240 秒', healReset.id === healSame.id && healReset.readyAtGameTime === 1086 && healReset.remainingSec === 240 && healReset.ready === false);
  check('OCR 字间空格的“引燃”播报同样重新计时 180 秒', igniteReset.readyAtGameTime === 1026 && igniteReset.remainingSec === 180 && castCoach.publicScreen().casts.length === 6);

  // 9) 冷却走完后在闪现计时里“UP / 预计可用”停留 5 秒再自动收起。
  castNow += 240000;
  castCoach.observe(castSnap(1086));
  const healReady = castCoach.flashPublicState(castNow).timers.find(t => t.spellKey === '治疗');
  check('冷却走完后计时变为已转好', healReady?.ready === true && healReady.remainingSec === 0 && healReady.state === 'ready');
  castNow += 4999;
  castCoach.observe(castSnap(1090.999));
  check('转好后 4.999 秒内仍保留在闪现计时里', castCoach.flashPublicState(castNow).timers.some(t => t.spellKey === '治疗'));
  castNow += 1;
  castCoach.observe(castSnap(1091));
  check('转好 5 秒后自动收起', !castCoach.flashPublicState(castNow).timers.some(t => t.spellKey === '治疗'));

  // 10) 停止屏幕识读：清空回执与播报去重状态，但已经启动的计时仍留在闪现计时里直到玩家取消或时间走完。
  castCoach.observeScreen({ lines: ['德莱厄斯使用了闪现'], ocrMs: 450 });
  check('停止前新播报重新启动闪现计时', castCoach.flashPublicState(castNow).timers.some(t => t.championName === '德莱厄斯' && t.spellKey === '闪现'));
  const stopped = castCoach.stopScreen();
  check('停止屏幕识读清空播报回执与原文', stopped.active === false && stopped.casts.length === 0 && stopped.lines.length === 0 && castCoach.flashPublicState(castNow).timers.length > 0);

  // 11) 手动/关键词报点的旧 marks 同样转好后停留 5 秒再消失。
  const holdCoach = new CoachSession('live', castCtx);
  holdCoach.observe(castSnap(600));
  const marked = holdCoach.markSkill({ championId: '122', kind: 'summoner', key: '闪现', silent: true });
  check('手动报点仍写入英雄技能 marks', marked.ok && holdCoach.publicMarks().length === 1);
  castNow += 300 * 1000 + 4900;
  const holdReady = holdCoach.publicMarks();
  check('手动报点的计时转好后 4.9 秒内仍保留并显示已转好', holdReady.length === 1 && holdReady[0].ready === true);
  castNow += 100;
  check('手动报点的计时转好 5 秒后自动消失', holdCoach.publicMarks().length === 0);
} finally {
  Date.now = realDateNow;
}
console.log(`SUMMARY ${passed}/${passed} screen checks passed`);
