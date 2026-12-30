// 运行：runtime\node.exe live-coach\tests\bp-coach-regression.mjs
// 纯规则回归，不需要游戏或客户端：用脱敏的选人 snapshot 验证
// 1) 双方预选/锁定确实被读取并计数；2) 已亮敌方射手时优先“对位好打”候选；
// 3) 每个候选和当前英雄都有符文与双招推荐；4) 锁定后不再给换人候选。
import fs from 'node:fs';
import { buildContext } from '../src/coach-core.mjs';
import { normalizeChampSelect } from '../src/lcu-readonly.mjs';
import { analyzeComposition } from '../vendor/engine.mjs';
import { buildRecommendation, formatLoadoutBrief } from '../vendor/loadout.mjs';

const dataset = JSON.parse(fs.readFileSync(new URL('../public/assets/data/champions.json', import.meta.url), 'utf8'));
const builds = JSON.parse(fs.readFileSync(new URL('../public/assets/data/builds.json', import.meta.url), 'utf8'));
const ctx = buildContext(dataset, builds, {});
const byName = Object.fromEntries(dataset.champions.map(c => [c.name, c]));
const champ = name => byName[name];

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

const jinx = champ('金克丝');
const cait = champ('凯特琳');
const leona = champ('蕾欧娜');
const jhin = champ('烬');
ok(Boolean(jinx && cait && leona && jhin), '测试数据包含金克丝、凯特琳、蕾欧娜、烬');

const ally = (cellId, name, position) => ({ cellId, championId: 0, championPickIntent: name ? champ(name).id : 0, assignedPosition: position });
const foe = (cellId, name, locked = false) => ({ cellId, championId: locked ? champ(name).id : 0, championPickIntent: locked ? 0 : (name ? champ(name).id : 0) });
function fixture(overrides = {}) {
  return {
    localPlayerCellId: 3,
    myTeam: [
      ally(0, '奥恩', 'top'),
      ally(1, '', 'jungle'),
      ally(2, '', 'middle'),
      ally(3, '金克丝', 'bottom'),
      ally(4, '璐璐', 'utility'),
    ],
    theirTeam: [
      { cellId: 5, championId: cait.id, championPickIntent: 0 },
      foe(6, ''), foe(7, ''), foe(8, ''),
      { cellId: 9, championId: leona.id, championPickIntent: 0 },
    ],
    actions: [[{ type: 'pick', isInProgress: true, isAllyAction: true, actorCellId: 3, completed: false }]],
    timer: { phase: 'BAN_PICK', adjustedTimeLeftInPhase: 23000, totalTimeInPhase: 30000 },
    ...overrides,
  };
}

// 1. 预选 + 锁定都被读到；显式计数锁定/预选
const hoverBp = normalizeChampSelect(fixture(), ctx, 1000);
const me = hoverBp.myTeam.find(p => p.isLocal);
eq(me.champion?.name, '金克丝', '我方预选被规范化为金克丝');
eq({ locked: me.locked, status: me.status, intentId: me.intentId }, { locked: false, status: 'hover', intentId: Number(jinx.id) }, '预选状态不是锁定');
eq(hoverBp.theirTeam[0].champion?.name, '凯特琳', '对方锁定英雄被读到');
eq(hoverBp.theirTeam[4].champion?.name, '蕾欧娜', '对方辅助锁定英雄被读到');
eq(hoverBp.theirTeam[0].locked, true, '对方锁定标记正确');
eq(hoverBp.coach.selection.ally, { total: 5, known: 3, locked: 0, hover: 3 }, '我方已亮/锁定/预选计数正确');
eq(hoverBp.coach.selection.enemy, { total: 5, known: 2, locked: 2, hover: 0 }, '对方已亮/锁定/预选计数正确');
ok(hoverBp.coach.notes.some(n => n.includes('敌方已亮 凯特琳、蕾欧娜')), '选人提示写明已亮敌方，不猜未亮英雄');

// 2. 已亮敌方射手 → 对位好打候选排到前面，而不是只按常规样本排
// （本节验证「我方辅助还没亮」时的原排序；我方辅助已亮时以搭配优先，见第 9 节）
const noSupBp = normalizeChampSelect(fixture({
  myTeam: [ally(0, '奥恩', 'top'), ally(1, '', 'jungle'), ally(2, '', 'middle'), ally(3, '金克丝', 'bottom'), ally(4, '', 'utility')],
}), ctx, 1000);
const goodVsCait = Object.entries(builds.byRole.adc)
  .filter(([, base]) => (base.strongCounters ?? []).some(r => String(r.id) === String(cait.id) && Number(r.myWinRate) > 0.5))
  .map(([id]) => String(id));
const goodSet = new Set(goodVsCait);
ok(noSupBp.coach.assistSynergy.active === false && noSupBp.coach.candidates.every(c => c.synergy === null), '辅助未亮时不启用搭配推荐');
ok(noSupBp.coach.candidates.length === 3, '未锁定时最多给 3 个候选');
ok(noSupBp.coach.candidates.every(c => goodSet.has(String(c.id))), '有对位样本时，候选优先来自对凯特琳胜率>50%的下路英雄');
ok(noSupBp.coach.candidates.every(c => c.matchup?.good?.some(g => g.name === '凯特琳' && g.winRate > 0.5 && g.play > 0)), '每个候选带对位好打原因与样本场次');
ok(noSupBp.coach.candidates.every(c => (c.reasons || []).some(r => r.includes('对位好打') && r.includes('凯特琳'))), '候选理由明确写出对位好打');
ok(noSupBp.coach.candidates.every(c => c.runes?.keystone && c.runes?.primaryTree), '候选带符文基石与主系');
ok(noSupBp.coach.candidates.every(c => c.summonerSpells?.list?.length === 2 && c.summonerSpells.list.every(s => s.name && s.icon)), '候选带两枚召唤师技能（名称与图标）');

// 3. 当前英雄的符文 + 双招 + 对位：烬对凯特琳是样本好打
const jhinBp = normalizeChampSelect(fixture({
  myTeam: [
    ally(0, '奥恩', 'top'), ally(1, '', 'jungle'), ally(2, '', 'middle'), ally(3, '烬', 'bottom'), ally(4, '璐璐', 'utility'),
  ],
}), ctx, 1000);
eq(jhinBp.coach.own.name, '烬', '当前英雄能读到烬');
eq(jhinBp.coach.ownMatchup.good[0]?.name, '凯特琳', '当前英雄（烬）的对位好打对象读到凯特琳');
ok(jhinBp.coach.notes.some(n => n.includes('烬 对位好打') && n.includes('凯特琳')), '当前英雄的选人建议包含对位好打');
eq(jhinBp.coach.rec.summonerSpells.list.map(s => s.name), ['闪现', '屏障'], '当前英雄的符文底稿附带双招推荐');
ok(jhinBp.coach.rec.summonerSpells.play > 0 && jhinBp.coach.rec.summonerSpells.pickRate > 0, '双招带下路样本量与使用率');
ok(jhinBp.coach.rec.runes.keystone && jhinBp.coach.rec.runes.primaryTree, '当前英雄的符文推荐仍完整');

// 4. 候选与当前英雄都来自本地数据底稿，且底稿结构/文字简报包含双招
const rawRec = buildRecommendation(analyzeComposition(dataset, { myRole: 'adc', myId: jinx.id, enemyIds: [cait.id, leona.id], allyIds: [] }), builds, 'adc');
eq(rawRec.summonerSpells.list.map(s => s.name), ['闪现', '屏障'], 'buildRecommendation 返回金克丝样本双招');
ok(formatLoadoutBrief(rawRec, true).some(line => line.includes('【召唤师技能】') && line.includes('闪现 + 屏障')), '文字版符文/出装简报也包含双招');

// 5. 我方锁定后 own.locked 为 true，不再给换人候选；已锁定/预选计数正确
const lockedFixture = fixture();
lockedFixture.myTeam[3] = { cellId: 3, championId: jinx.id, championPickIntent: 0, assignedPosition: 'bottom' };
const lockedBp = normalizeChampSelect(lockedFixture, ctx, 1000);
eq(lockedBp.myTeam.find(p => p.isLocal).locked, true, '锁定后标记为 locked');
eq(lockedBp.coach.own.locked, true, '教练识别当前英雄已锁定');
eq(lockedBp.coach.candidates, [], '锁定后不再推荐换人候选');
eq(lockedBp.coach.selection.ally, { total: 5, known: 3, locked: 1, hover: 2 }, '锁定后计数从预选转到锁定');
ok(lockedBp.coach.rec.summonerSpells.list.length === 2, '锁定后仍保留符文与双招核对');

// 6. 敌方未亮时不做“对位好打”的假推荐，回退到阵容结构与样本
const noEnemyBp = normalizeChampSelect(fixture({ theirTeam: [foe(5, ''), foe(6, ''), foe(7, ''), foe(8, ''), foe(9, '')] }), ctx, 1000);
eq(noEnemyBp.coach.selection.enemy, { total: 5, known: 0, locked: 0, hover: 0 }, '无敌人信息时计数为 0');
ok(noEnemyBp.coach.candidates.length === 3, '无敌人信息仍能给出 3 个阵容候选');
ok(noEnemyBp.coach.candidates.every(c => !c.matchup?.good?.length && !c.matchup?.bad?.length), '未亮敌方时不捏造对位好打/难打');
ok(noEnemyBp.coach.candidates.every(c => c.summonerSpells?.list?.length === 2 && c.runes?.keystone), '无敌人信息时候选仍附符文与双招');

// 7. 推荐人选同时看“双方阵容 + 对线英雄”（3.1）：对线只取对位分路的已亮敌人，阵容结论写入每个候选
const laneNames = hoverBp.coach.compSummary.laneOpponents.map(x => x.name);
eq(laneNames, ['凯特琳', '蕾欧娜'], '对线英雄只取对位分路（下路+辅助）已亮的敌人');
ok(hoverBp.coach.candidates.every(c => c.compFit && typeof c.compFit.label === 'string' && c.compFit.label.length > 0 && c.compFit.label !== undefined), '每个候选都带整局阵容适配结论标签');
ok(hoverBp.coach.candidates.every(c => c.compFit.text.includes('敌方已亮') && c.compFit.text.includes('我方队友') && c.compFit.text.includes('突进/贴脸') && c.compFit.text.includes('保护/回复')), '阵容结论同时写出敌方已亮威胁与我方队友的保护/先手结构');
ok(hoverBp.coach.candidates.every(c => ['warn', 'good', 'neutral'].includes(c.compFit.level)), '阵容适配结论有明确档位');
ok(hoverBp.coach.candidates.every(c => (c.reasons || []).some(r => r.startsWith('阵容：') && r.includes('敌方已亮'))), '候选理由写出整局阵容依据');
ok(hoverBp.coach.compSummary.enemyDive >= 2 && hoverBp.coach.compSummary.enemyHard >= 1 && hoverBp.coach.compSummary.ally.includes('金克丝') && hoverBp.coach.compSummary.ally.includes('璐璐') && hoverBp.coach.compSummary.enemy.length === 2 && hoverBp.coach.compSummary.enemy.includes('凯特琳'), '双方阵容统计（敌突进/硬控、双方已亮英雄）进入推荐依据');
ok(hoverBp.coach.compSummary.laneOpponents.every(x => x.name === '凯特琳' || x.name === '蕾欧娜'), '分路推定命中只保留对位分路，未亮的敌人不猜测');

// 8. 对线英雄按“我方本局位置”判定：位置取自客户端 assignedPosition；只有下路/辅助看敌方双人路，其余位置只看同位置敌人
const POS_ORDER = ['top', 'jungle', 'middle', 'bottom', 'utility'];
const LOCAL_CHAMP = { top: '杰斯', jungle: '李青', middle: '阿狸', bottom: '金克丝', utility: '璐璐' };
const EXPECTED_LANE_OPPS = { top: ['杰斯'], jungle: ['李青'], middle: ['阿狸'], bottom: ['凯特琳', '蕾欧娜'], utility: ['凯特琳', '蕾欧娜'] };
const EXPECTED_LABELS = { top: '上单', jungle: '打野', middle: '中单', bottom: '射手（ADC）', utility: '辅助' };
const EXPECTED_ROLE = { top: '上单', jungle: '打野', middle: '中单', bottom: '射手', utility: '辅助' };
const EXPECTED_KEY = { top: 'top', jungle: 'jungle', middle: 'mid', bottom: 'adc', utility: 'support' };
function teamWithLocal(localPos) {
  const others = POS_ORDER.filter(p => p !== localPos);
  const otherCells = [0, 1, 2, 4];
  return POS_ORDER.map(p => p === localPos
    ? { cellId: 3, championId: 0, championPickIntent: champ(LOCAL_CHAMP[p]).id, assignedPosition: p }
    : ally(otherCells[others.indexOf(p)], '', p));
}
const sorted = list => list.slice().sort();
for (const pos of POS_ORDER) {
  const myTeam = teamWithLocal(pos);
  const bp = normalizeChampSelect(fixture({ myTeam, theirTeam: [foe(5, '杰斯'), foe(6, '李青'), foe(7, '阿狸'), foe(8, '凯特琳'), foe(9, '蕾欧娜')] }), ctx, 1000);
  const scope = pos === 'bottom' || pos === 'utility' ? ['adc', 'support'] : [EXPECTED_KEY[pos]];
  eq(bp.coach.myLane, { key: EXPECTED_KEY[pos], position: pos, label: EXPECTED_LABELS[pos], source: 'assigned', scope }, `${EXPECTED_LABELS[pos]}：我方位置取自客户端 assignedPosition`);
  eq(sorted(bp.coach.compSummary.laneOpponents.map(x => x.name)), sorted(EXPECTED_LANE_OPPS[pos]), `${EXPECTED_LABELS[pos]}：对线英雄只取本位置（下路/辅助取敌方双人路）已亮敌人`);
  eq(bp.myTeam.find(p => p.isLocal).roleLabel, `我的 ${EXPECTED_ROLE[pos]}`, `${EXPECTED_LABELS[pos]}：角色标签跟随我方位置`);
  const basis = bp.coach.candidates[0]?.reasons?.join(' ') || '';
  ok(bp.coach.candidates.every(c => (c.reasons || []).every(r => !r.includes('对位好打') && !r.includes('对位难打')) || (c.matchup?.good?.length || c.matchup?.bad?.length)), `${EXPECTED_LABELS[pos]}：没有对位样本时不给对位结论`);
  ok(typeof basis === 'string', `${EXPECTED_LABELS[pos]}：候选理由可读`);
}

// 客户端没给位置：用分路对照里我方归类（推定），页面上会标“按英雄推定”
const inferredTeam = [ally(0, '奥恩', 'top'), ally(1, '', 'jungle'), ally(2, '', 'middle'), { cellId: 3, championId: 0, championPickIntent: jinx.id, assignedPosition: '' }, ally(4, '璐璐', 'utility')];
const inferredBp = normalizeChampSelect(fixture({ myTeam: inferredTeam, theirTeam: [foe(5, '杰斯'), foe(6, '李青'), foe(7, '阿狸'), foe(8, '凯特琳'), foe(9, '蕾欧娜')] }), ctx, 1000);
eq(inferredBp.coach.myLane, { key: 'adc', position: 'bottom', label: '射手（ADC）', source: 'inferred', scope: ['adc', 'support'] }, '客户端未给位置时按分路对照推定我方位置并标记来源');
eq(sorted(inferredBp.coach.compSummary.laneOpponents.map(x => x.name)), sorted(['凯特琳', '蕾欧娜']), '推定下路：对线英雄仍取敌方双人路');

// 位置和英雄都判不出来：不猜下路，也不拿别路敌人凑对位样本
const unknownTeam = [ally(0, '奥恩', 'top'), ally(1, '', 'jungle'), ally(2, '', 'middle'), { cellId: 3, championId: 0, championPickIntent: 0, assignedPosition: '' }, ally(4, '璐璐', 'utility')];
const unknownBp = normalizeChampSelect(fixture({ myTeam: unknownTeam, theirTeam: [foe(5, '杰斯'), foe(6, '李青'), foe(7, '阿狸'), foe(8, '凯特琳'), foe(9, '蕾欧娜')] }), ctx, 1000);
eq(unknownBp.coach.myLane, null, '位置未知时不猜成下路');
eq(unknownBp.coach.compSummary.laneOpponents, [], '位置未知时不生成对线英雄');
ok(unknownBp.coach.candidates.length === 3 && unknownBp.coach.candidates.every(c => !c.matchup?.good?.length && !c.matchup?.bad?.length), '位置未知时不使用对位样本，仍给出阵容推荐');

// 已知是上单，但同位置敌人还没亮：对线英雄为空，不用别路敌人凑数
const topWaitBp = normalizeChampSelect(fixture({ myTeam: teamWithLocal('top'), theirTeam: [foe(5, ''), foe(6, '李青'), foe(7, '阿狸'), foe(8, '凯特琳'), foe(9, '蕾欧娜')] }), ctx, 1000);
eq(topWaitBp.coach.myLane?.label, '上单', '上单等待对线英雄时仍识别我方位置');
eq(topWaitBp.coach.compSummary.laneOpponents, [], '对线英雄未亮时不拿别路敌人凑对位');
ok(topWaitBp.coach.candidates.length === 3 && topWaitBp.coach.candidates.every(c => !c.matchup?.good?.length && !c.matchup?.bad?.length), '对线英雄未亮时不做对位好打/难打判断');

// 9. 我是 ADC 且我方辅助已亮：三名候选按「与当前辅助的搭配度」优先（3.1 修订）
function assistBp({ support = '', local = '', localPos = 'bottom', assigned = true, enemies = false, lockedLocal = false } = {}) {
  const myTeam = [
    ally(0, '奥恩', 'top'), ally(1, '', 'jungle'), ally(2, '', 'middle'),
    lockedLocal
      ? { cellId: 3, championId: champ(local).id, championPickIntent: 0, assignedPosition: localPos }
      : { cellId: 3, championId: 0, championPickIntent: local ? champ(local).id : 0, assignedPosition: assigned ? localPos : '' },
    ally(4, support, support ? 'utility' : ''),
  ];
  const theirTeam = enemies
    ? [foe(5, '杰斯'), foe(6, '李青'), foe(7, '阿狸'), foe(8, '凯特琳'), foe(9, '蕾欧娜')]
    : [foe(5, ''), foe(6, ''), foe(7, ''), foe(8, ''), foe(9, '')];
  return normalizeChampSelect(fixture({ myTeam, theirTeam }), ctx, 1000);
}
const namesOf = bp => bp.coach.candidates.map(c => c.name);

const luluBp = assistBp({ support: '璐璐' });
eq({ active: luluBp.coach.assistSynergy.active, name: luluBp.coach.assistSynergy.support?.name, meIsAdc: luluBp.coach.assistSynergy.meIsAdc }, { active: true, name: '璐璐', meIsAdc: true }, '我是 ADC 且辅助已亮：启用辅助搭配推荐');
eq(namesOf(luluBp), ['金克丝', '克格莫', '艾希'], '璐璐辅助：推荐金克丝、克格莫、艾希三名与其最搭的 ADC');
ok(luluBp.coach.candidates.every(c => c.synergy?.score > 0 && c.synergy?.label && c.synergy?.short && c.synergy?.text), '每个候选带搭配分、档位标签与可读说明');
ok(luluBp.coach.candidates.every(c => String(c.reasons[0]).startsWith('搭配 璐璐：')), '搭配启用时候选的第一条理由解释与当前辅助的配合');
ok(luluBp.coach.candidates.every(c => (c.reasons || []).some(r => r.startsWith('阵容：'))), '搭配优先时仍保留整局阵容参考，不只按辅助选');
ok(luluBp.coach.assistSynergy.reason.includes('璐璐') && luluBp.coach.assistSynergy.reason.includes('ADC') && luluBp.coach.assistSynergy.reason.includes('搭配度优先'), '选人提示写明当前辅助与「按搭配度优先」的理由');

const namiBp = assistBp({ support: '娜美' });
eq(namesOf(namiBp), ['卢锡安', '艾希', '凯特琳'], '娜美辅助：卢锡安（经典搭档）排第一');
ok(namiBp.coach.candidates[0].reasons[0].includes('经典「娜美+卢锡安」'), '经典搭档组合带专门说明');

const morgBp = assistBp({ support: '莫甘娜' });
eq(namesOf(morgBp)[0], '凯特琳', '莫甘娜辅助：禁锢接夹子的经典搭档凯特琳排第一');
ok(morgBp.coach.candidates[0].reasons[0].includes('经典「莫甘娜+凯特琳」'), '莫甘娜的搭配理由写出经典组合');

const rakanBp = assistBp({ support: '洛' });
eq(namesOf(rakanBp)[0], '霞', '洛辅助：霞（经典搭档）排第一');
const braumBp = assistBp({ support: '布隆' });
eq(namesOf(braumBp).slice(0, 2), ['卡莎', '卢锡安'], '布隆辅助：卡莎、卢锡安两名与其被动/反手最搭的 ADC 排前二');
const leonaBp = assistBp({ support: '蕾欧娜' });
eq(namesOf(leonaBp), ['卡莉丝塔', '莎弥拉', '卡莎'], '蕾欧娜辅助：强开硬控型搭档卡莉丝塔、莎弥拉、卡莎排前三');
ok(leonaBp.coach.candidates.every(c => c.synergy.tier === 'best'), '蕾欧娜的前三搭配档位为绝佳搭配');

// 辅助已亮但我方已预选某 ADC：从可用池里按搭配分顺延，不推荐已预选的英雄
const luluNoJinx = assistBp({ support: '璐璐', local: '金克丝' });
eq(namesOf(luluNoJinx), ['克格莫', '艾希', '卡莎'], '已预选金克丝时不再把金克丝列为候选，搭配分顺延到克格莫、艾希、卡莎');

// 敌方已亮且针对性强时，搭配分仍优先于对位/阵容次级项
const luluVsCait = assistBp({ support: '璐璐', local: '金克丝', enemies: true });
ok(luluVsCait.coach.candidates.every(c => c.synergy && c.synergy.score > 0 && String(c.reasons[0]).startsWith('搭配 璐璐：')), '敌方已亮时搭配理由仍在第一条，对位/阵容作次级参考');
ok(luluVsCait.coach.candidates[0].synergy.score >= luluVsCait.coach.candidates[1].synergy.score && luluVsCait.coach.candidates[1].synergy.score >= luluVsCait.coach.candidates[2].synergy.score, '敌方已亮时三名候选仍按搭配分降序');

// 不是 ADC（中单）或位置未知：不按 ADC×辅助搭配排序
const midLuluBp = assistBp({ support: '璐璐', local: '阿狸', localPos: 'middle' });
eq({ active: midLuluBp.coach.assistSynergy.active, meIsAdc: midLuluBp.coach.assistSynergy.meIsAdc }, { active: false, meIsAdc: false }, '我本局是中单：不启用 ADC×辅助搭配推荐');
ok(midLuluBp.coach.candidates.every(c => c.synergy === null), '非 ADC 位置的候选不带辅助搭配标签');
ok(midLuluBp.coach.assistSynergy.reason.includes('中单'), '非 ADC 位置时说明原因（我本局是中单）');
const unknownBp2 = assistBp({ support: '璐璐', local: '', assigned: false });
eq({ active: unknownBp2.coach.assistSynergy.active, meIsAdc: unknownBp2.coach.assistSynergy.meIsAdc, myLane: unknownBp2.coach.myLane }, { active: false, meIsAdc: false, myLane: null }, '位置未知：不按 ADC×辅助搭配排序');
ok(unknownBp2.coach.assistSynergy.reason.includes('位置还没公开') && unknownBp2.coach.candidates.every(c => c.synergy === null), '位置未知时说明原因且候选不带搭配标签');

// 位置由分路对照推定（客户端未给 assignedPosition）时，只要推定是下路且辅助已亮也启用
const inferredSynBp = assistBp({ support: '璐璐', local: '金克丝', assigned: false });
eq({ active: inferredSynBp.coach.assistSynergy.active, source: inferredSynBp.coach.myLane?.source, name: inferredSynBp.coach.assistSynergy.support?.name }, { active: true, source: 'inferred', name: '璐璐' }, '位置按英雄推定为下路时同样启用搭配推荐');
eq(namesOf(inferredSynBp), ['克格莫', '艾希', '卡莎'], '推定下路：候选仍按璐璐搭配分排序');

// 我已锁定 ADC：不再推荐换人，但搭配信息保留给页面说明
const lockedLuluBp = assistBp({ support: '璐璐', local: '金克丝', lockedLocal: true });
eq(lockedLuluBp.coach.candidates, [], '已锁定 ADC 时不再给换人候选（搭配启用时也一样）');
eq(lockedLuluBp.coach.assistSynergy.active, true, '已锁定 ADC 且辅助已亮时仍标记搭配启用，理由可用于说明当前组合');

// 我方辅助还没亮：退回原来的对位/阵容/样本排序，不虚构搭配
const waitSupBp = assistBp({ support: '' });
eq({ active: waitSupBp.coach.assistSynergy.active, support: waitSupBp.coach.assistSynergy.support }, { active: false, support: null }, '我方辅助未亮：不启用搭配推荐');
ok(waitSupBp.coach.candidates.every(c => c.synergy === null) && waitSupBp.coach.candidates.length === 3, '辅助未亮时仍给 3 名旧规则候选且无搭配标签');
ok(waitSupBp.coach.assistSynergy.reason.includes('辅助还没亮'), '辅助未亮时说明稍后按搭配优先');

// 赛娜（辅助/射手双定位）打辅助位：识别为辅助并按她的消耗/增益风格给出搭配
const sennaBp = assistBp({ support: '赛娜' });
eq({ active: sennaBp.coach.assistSynergy.active, name: sennaBp.coach.assistSynergy.support?.name }, { active: true, name: '赛娜' }, '赛娜走辅助位时被识别为我方辅助');
ok(sennaBp.coach.candidates.every(c => c.synergy?.label && String(c.reasons[0]).startsWith('搭配 赛娜：')), '赛娜辅助：候选带与其风格相符的搭配说明');

// 43 名辅助都能给出 3 名有搭配说明的 ADC 候选
const supportChamps = dataset.champions.filter(c => (c.roles || []).includes('辅助'));
let allSupportOk = true;
for (const s of supportChamps) {
  const b = assistBp({ support: s.name });
  if (!b.coach.assistSynergy.active || b.coach.candidates.length !== 3 || !b.coach.candidates.every(c => c.synergy?.score > 0 && (c.reasons || []).some(r => r.startsWith(`搭配 ${s.name}：`)))) allSupportOk = false;
}
ok(allSupportOk, `全部 ${supportChamps.length} 名辅助都能给出 3 名带搭配说明的 ADC 候选`);

// 10. 2026-12-30 修订：BP 浮窗未锁定推荐禁用 / 锁定后攻略简要（技能加点、符文、出装，按对线英雄调整）
const enemyTeamLocked = [
  { cellId: 5, championId: champ('杰斯').id, championPickIntent: 0 },
  { cellId: 6, championId: champ('蔚').id, championPickIntent: 0 },
  { cellId: 7, championId: champ('劫').id, championPickIntent: 0 },
  { cellId: 8, championId: cait.id, championPickIntent: 0 },
  { cellId: 9, championId: leona.id, championPickIntent: 0 },
];
const banFixture = fixture({ theirTeam: enemyTeamLocked });
const banBp = normalizeChampSelect(banFixture, ctx, 1000);
ok(Array.isArray(banBp.coach.bans) && banBp.coach.bans.length === 3, '未锁定（预选）时给出 3 个推荐禁用');
const usedIds = new Set([...banFixture.myTeam, ...banFixture.theirTeam].flatMap(s => [s.championId, s.championPickIntent]).filter(Boolean).map(String));
ok(banBp.coach.bans.every(b => !usedIds.has(String(b.id))), '推荐禁用排除双方已亮/已禁英雄');
ok(banBp.coach.bans.every(b => b.reason.includes('对位样本') && b.counters.length > 0 && b.counters.every(c => c.winRate > 0 && c.winRate < 0.5 && c.play > 0)), '推荐禁用按我方本局位置主流英雄的对位弱势样本（胜率<50%）给出依据');
ok(banBp.coach.banBasis.includes('按我方本局位置（射手（ADC））') && banBp.coach.banBasis.includes('不是胜率榜') && banBp.coach.banBasis.includes('预选 金克丝'), '禁用依据说明来自我方本局位置（并计入预选英雄）的对位样本');
ok(banBp.coach.bans.every(b => b.counters.every(c => c.own || c.name)) && banBp.coach.bans.every(b => b.labels.length >= 1 && b.labels.every(l => /克制/.test(l))), '推荐禁用带「克制」标签，并区分我方预选与本位置主流英雄');
ok(banBp.coach.guide === null, '未锁定时不输出攻略简要（仍显示推荐禁用与推荐人选）');
const noAllyBp = normalizeChampSelect(fixture({
  myTeam: [ally(0, '', 'top'), ally(1, '', 'jungle'), ally(2, '', 'middle'), ally(3, '', 'bottom'), ally(4, '', 'utility')],
  theirTeam: [foe(5, ''), foe(6, ''), foe(7, ''), foe(8, ''), foe(9, '')],
}), ctx, 1000);
ok(noAllyBp.coach.bans.length === 3 && noAllyBp.coach.bans.every(b => b.reason.includes('对位样本') && b.reason.includes('我方本位置主流')), '我方未亮英雄但本局位置已知时，推荐禁用仍按该位置主流英雄的对位样本（不是版本榜）');
ok(noAllyBp.coach.bans.every(b => b.counters.length > 0 && b.counters.every(c => c.winRate > 0 && c.winRate < 0.5 && c.play > 0)), '本局位置主流英雄的弱势对位样本胜率<50%且场次有效');
ok(noAllyBp.coach.banBasis.includes('按我方本局位置（射手（ADC））') && !noAllyBp.coach.banBasis.includes('预选'), '未预选英雄时禁用依据仍锚定本局位置，不虚构预选');
const noPosBp = normalizeChampSelect(fixture({
  localPlayerCellId: 3,
  myTeam: [ally(0, '', ''), ally(1, '', ''), ally(2, '', ''), ally(3, '', ''), ally(4, '', '')],
  theirTeam: [foe(5, ''), foe(6, ''), foe(7, ''), foe(8, ''), foe(9, '')],
  actions: [],
}), ctx, 1000);
ok(noPosBp.coach.myLane === null && noPosBp.coach.banBasis.includes('你的本局位置还没公开') && noPosBp.coach.bans.length === 3, '位置未知时禁用退回通用口径并说明原因，不猜下路');
ok(noPosBp.coach.bans.every(b => b.reason.includes('版本高选取参考') && b.reason.includes('全位置') && b.play >= 10000 && b.win >= 0.48 && b.win <= 0.56), '位置未知时高选取参考的场次/胜率合理，不拿几十场冷门高胜率凑数');
const lockedTeam = [
  { cellId: 0, championId: champ('奥恩').id, assignedPosition: 'top' },
  { cellId: 1, championId: 0, assignedPosition: 'jungle' },
  { cellId: 2, championId: 0, assignedPosition: 'middle' },
  { cellId: 3, championId: jinx.id, assignedPosition: 'bottom' },
  { cellId: 4, championId: champ('璐璐').id, assignedPosition: 'utility' },
];
const lockedGuideBp = normalizeChampSelect(fixture({ myTeam: lockedTeam, theirTeam: enemyTeamLocked }), ctx, 1000);
const guide = lockedGuideBp.coach.guide;
ok(lockedGuideBp.coach.own?.locked === true && lockedGuideBp.coach.bans.length === 0, '锁定英雄后不再给推荐禁用，只给攻略简要');
ok(Boolean(guide && guide.locked && guide.champion?.id === jinx.id && guide.runes?.keystone && guide.spells?.list?.length === 2 && guide.build?.core?.length >= 1 && guide.build?.boots), '锁定后攻略简要包含英雄、符文、双招与出装');
eq({ order: guide.skill.order, main: guide.skill.main, names: guide.skill.names.map(n => n.name) }, { order: ['Q', 'W', 'E'], main: 'Q', names: ['枪炮交响曲！', '震荡电磁波！', '嚼火者手雷！'] }, '技能升级优先级来自技能加点表（金克丝 主升 Q）');
eq(guide.lane.opponents.map(c => c.name), ['凯特琳', '蕾欧娜'], '攻略按对线英雄（下路 + 辅助）给出');
ok(guide.laneTips.length === 2 && guide.laneTips.some(t => t.name === '蕾欧娜' && t.text.includes('破晓之盾')) && guide.laneTips.some(t => t.name === '凯特琳' && t.text.includes('90口径绳网')), '攻略附带两名对线英雄的对线要点');
ok(guide.tweaks.some(t => t.kind === 'rune' && t.text.includes('坚决') && t.text.includes('骸骨镀层')) && guide.tweaks.some(t => t.kind === 'spell' && t.text.includes('净化')), '对线控制足时给出符文（坚决）与双招（净化）调整');
ok(guide.build?.boots?.id === '3111' && guide.tweaks.some(t => t.text.includes('铁板靴')) && guide.tweaks.some(t => t.text.includes('守护天使')) && !guide.tweaks.some(t => t.text.includes('可选 水银之靴')), '对线物理+控制时主推水银之靴（不再重复备选水银靴），并按物理压力与强杀给出铁板靴、守护天使备选');
ok(guide.basis.includes('已锁定 金克丝') && guide.basis.includes('凯特琳、蕾欧娜'), '攻略依据写明已锁定英雄与对线对象');
const noLaneLockedBp = normalizeChampSelect(fixture({
  myTeam: lockedTeam,
  theirTeam: [foe(5, ''), foe(6, ''), foe(7, ''), foe(8, ''), foe(9, '')],
}), ctx, 1000);
const nlGuide = noLaneLockedBp.coach.guide;
ok(nlGuide.lane.known === false && nlGuide.laneTips.length === 0 && nlGuide.tweaks.length === 0 && nlGuide.skill.order.length === 3 && nlGuide.basis.includes('对线英雄还没亮'), '对线英雄未亮时保留加点/符文/出装参考并说明，不虚构对位调整');

// 11. 2026-12-30 修订：BP 按「本局我的位置」给出 3 禁 + 3 选，5 个位置都走位置数据与文案
const ROLE_POS = { top: 'top', jungle: 'jungle', mid: 'middle', adc: 'bottom', support: 'utility' };
const ROLE_CASES = [
  { key: 'top', label: '上单', cell: 0, pick: '奥恩', enemy: '墨菲特', enemies: ['墨菲特'] },
  { key: 'jungle', label: '打野', cell: 1, pick: '李青', enemy: '蔚', enemies: ['蔚'] },
  { key: 'mid', label: '中单', cell: 2, pick: '阿狸', enemy: '劫', enemies: ['劫'] },
  { key: 'adc', label: '射手（ADC）', cell: 3, pick: '金克丝', enemy: '凯特琳', enemies: ['凯特琳', '蕾欧娜'] },
  { key: 'support', label: '辅助', cell: 4, pick: '璐璐', enemy: '蕾欧娜', enemies: ['凯特琳', '蕾欧娜'] },
];
const enemyLocks = [['墨菲特', 0], ['蔚', 1], ['劫', 2], ['凯特琳', 3], ['蕾欧娜', 4]].map(([name, i]) => ({ cellId: 5 + i, championId: champ(name).id, championPickIntent: 0 }));
function roleFixture(c, locked) {
  return {
    localPlayerCellId: c.cell,
    myTeam: [0, 1, 2, 3, 4].map(i => ({
      cellId: i, championId: locked && i === c.cell ? champ(c.pick).id : 0,
      championPickIntent: !locked && i === c.cell ? champ(c.pick).id : 0,
      assignedPosition: ROLE_POS[Object.keys(ROLE_POS)[i]],
    })),
    theirTeam: enemyLocks,
    actions: [],
    timer: { phase: 'BAN_PICK', adjustedTimeLeftInPhase: 23000, totalTimeInPhase: 30000 },
  };
}
for (const c of ROLE_CASES) {
  const bp = normalizeChampSelect(roleFixture(c, false), ctx, 1000);
  const coach = bp.coach;
  ok(coach.myLane?.key === c.key && coach.myLane?.label === c.label, `${c.label}：位置解析正确（${coach.myLane?.key}/${coach.myLane?.label}）`);
  ok(coach.bans.length === 3 && coach.bans.every(b => b.counters.length > 0 && b.counters.every(x => x.winRate > 0 && x.winRate < 0.5 && x.play > 0)), `${c.label}：未锁定给出 3 个按本位置主流英雄弱势对位推导的推荐禁用`);
  ok(coach.banBasis.includes(`按我方本局位置（${c.label}）`) && coach.banBasis.includes('不是胜率榜') && !coach.banBasis.includes('ADC 与辅助'), `${c.label}：禁用依据锚定本局位置且不写死 ADC`);
  ok(coach.candidates.length === 3 && coach.candidates.every(x => x.reasons.length > 0 && x.samplePlay > 0 && x.runes?.keystone && x.summonerSpells?.list?.length === 2), `${c.label}：未锁定给出 3 个带符文/双招的推荐人选`);
  ok(coach.candidates.some(x => (x.matchup?.good || []).some(g => g.name === c.enemy)), `${c.label}：推荐人选用本位置对位样本（对线 ${c.enemy} 好打的候选被计入）`);
  ok(coach.candidates.every(x => x.reasons.some(r => /对位好打|对位难打|对线英雄还没亮|本位置排位样本/.test(r)) && !x.reasons.some(r => r.includes('下路样本'))), `${c.label}：候选理由用本局位置口径，不写死下路样本`);
  const lockedBp = normalizeChampSelect(roleFixture(c, true), ctx, 1000);
  const guide = lockedBp.coach.guide;
  ok(lockedBp.coach.bans.length === 0 && Boolean(guide), `${c.label}：锁定后不再给推荐禁用，改为攻略简要`);
  eq(guide.lane.opponents.map(x => x.name), c.enemies, `${c.label}：攻略按本局位置的对线英雄给出`);
  ok(guide.runes?.keystone && guide.spells?.list?.length === 2 && guide.build?.core?.length >= 1 && guide.build?.boots, `${c.label}：锁定攻略包含该位置的符文、双招与出装`);
  if (c.key === 'adc') ok(guide.skill.source === '下路常见加点' && guide.skill.verified === true, '射手（ADC）：沿用人工整理的下路加点表');
  else ok(guide.skill.order.join('') === 'QWE' && guide.skill.verified === false && guide.skill.source.includes(c.label) && guide.skill.source.includes('尚未人工核对') && guide.skill.tip.includes(c.label), `${c.label}：未收录人工加点表时按本位置通用顺序兜底并明确标注未核对`);
  ok(guide.basis.includes(`已锁定 ${c.pick}`) && c.enemies.every(n => guide.basis.includes(n)), `${c.label}：攻略依据写明已锁定英雄与对线对象`);
}

console.log(`PASS BP 教练回归 ${passed} 项：${passedNames.slice(0, 5).join(' / ')} ...`);
