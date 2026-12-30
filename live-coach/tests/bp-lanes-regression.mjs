// 运行：runtime\node.exe live-coach\tests\bp-lanes-regression.mjs
// 选人阶段分路回归：客户端 assignedPosition 优先；敌方按英雄职业 + 本地位置样本做五路匹配。
import fs from 'node:fs';
import { LANE_KEYS, LANE_LABELS, POSITION_TO_LANE, laneFitScore, assignTeamLanes, annotateBpLanes } from '../src/bp-lanes.mjs';

const dataDir = new URL('../public/assets/data/', import.meta.url);
const championsData = JSON.parse(fs.readFileSync(new URL('champions.json', dataDir), 'utf8'));
const builds = JSON.parse(fs.readFileSync(new URL('builds.json', dataDir), 'utf8'));
const ctx = { builds };
const byId = new Map(championsData.champions.map(c => [String(c.id), c]));
const champ = id => byId.get(String(id));
const slot = (id, assignedPosition = '') => ({ champion: champ(id), assignedPosition });

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error(`FAIL ${name}${detail ? '：' + detail : ''}`);
  passed++;
  console.log(`PASS ${name}`);
}
function laneSequence(result) { return LANE_KEYS.map(k => result[k]?.slot?.champion?.name || '-').join(','); }

check('五条分路标签和位置映射完整', LANE_KEYS.length === 5 && LANE_KEYS.every(k => LANE_LABELS[k]) && POSITION_TO_LANE.bottom === 'adc' && POSITION_TO_LANE.utility === 'support');
check('ADC 英雄的 ADC 拟合分高于辅助分', laneFitScore(champ(222), 'adc', ctx) > laneFitScore(champ(222), 'support', ctx));
check('打野样本让赵信更贴合打野而不是中单', laneFitScore(champ(5), 'jungle', ctx) > laneFitScore(champ(5), 'mid', ctx));
check('空队伍不猜位置', LANE_KEYS.every(k => assignTeamLanes([], ctx)[k] === null));
check('我方 assignedPosition 直接采用且标记非推定', (() => {
  const r = assignTeamLanes([slot(222, 'bottom'), slot(89, 'utility')], ctx);
  return r.adc?.slot?.champion?.id == 222 && r.adc?.laneInferred === false && r.support?.slot?.champion?.id == 89 && r.support?.laneInferred === false;
})());
check('assignedPosition 的 utility 映射到辅助', assignTeamLanes([slot(89, 'utility')], ctx).support?.slot?.champion?.id == 89);
check('敌方 5 人样例按职业/样本分为 上/野/中/下/辅', (() => {
  // 2026-12-27 fixture 的敌方阵容：墨菲特/赵信/劫/凯特琳/蕾欧娜。
  const r = assignTeamLanes([slot(54), slot(5), slot(238), slot(51), slot(89)], ctx);
  return laneSequence(r) === '墨菲特,赵信,劫,凯特琳,蕾欧娜' && LANE_KEYS.every(k => r[k].laneInferred === true);
})(), laneSequence(assignTeamLanes([slot(54), slot(5), slot(238), slot(51), slot(89)], ctx)));
check('另一组敌方 5 人也能自动对应', (() => {
  const r = assignTeamLanes([slot(516), slot(5), slot(61), slot(222), slot(117)], ctx);
  return laneSequence(r) === '奥恩,赵信,奥莉安娜,金克丝,璐璐';
})(), laneSequence(assignTeamLanes([slot(516), slot(5), slot(61), slot(222), slot(117)], ctx)));
check('客户端明确给的异常分路优先于英雄惯性', (() => {
  const r = assignTeamLanes([slot(222, 'top'), slot(54), slot(238), slot(51), slot(89)], ctx);
  return r.top?.slot?.champion?.id == 222 && r.top?.laneInferred === false && !LANE_KEYS.slice(1).some(k => r[k]?.slot?.champion?.id == 222);
})());
check('部分已知位置后，其余未知位置仍能补齐', (() => {
  const r = assignTeamLanes([slot(89, 'utility'), slot(54), slot(5), slot(238), slot(51)], ctx);
  return laneSequence(r) === '墨菲特,赵信,劫,凯特琳,蕾欧娜' && r.support.laneInferred === false && r.top.laneInferred === true;
})());
check('未亮英雄（champion 为空）不占分路也不猜', (() => {
  const r = assignTeamLanes([{ champion: null, assignedPosition: '' }, slot(89, 'utility')], ctx);
  return r.support?.slot?.champion?.id == 89 && LANE_KEYS.filter(k => k !== 'support').every(k => r[k] === null);
})());
check('annotateBpLanes 生成 5 行并写回 slot 标签', (() => {
  const bp = { myTeam: [slot(516, 'top'), slot(5, 'jungle'), slot(61, 'mid'), slot(222, 'bottom'), slot(117, 'utility')], theirTeam: [slot(54), slot(5), slot(238), slot(51), slot(89)] };
  const rows = annotateBpLanes(bp, ctx);
  return rows.length === 5 && bp.myTeam[3].laneKey === 'adc' && bp.myTeam[3].laneLabel === '下路' && bp.myTeam[3].laneInferred === false && bp.theirTeam[0].laneKey === 'top' && bp.theirTeam[0].laneLabel === '上单' && bp.theirTeam[0].laneInferred === true && rows[4].label === '辅助';
})());
check('annotateBpLanes 给出推定说明，未亮不猜', (() => {
  const bp = { myTeam: [slot(516, 'top')], theirTeam: [] };
  const rows = annotateBpLanes(bp, ctx);
  return typeof bp.laneInferenceNote === 'string' && bp.laneInferenceNote.includes('推定') && rows.slice(1).every(r => r.ally === null && r.enemy === null);
})());

console.log(`BP_LANES_REGRESSION ${passed}/${passed} PASS`);
