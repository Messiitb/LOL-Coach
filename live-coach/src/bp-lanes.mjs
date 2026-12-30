/**
 * 选人阶段的分路归属。
 *
 * 我方优先使用客户端公开的 assignedPosition；对方通常只公开英雄、不公开分路，
 * 因此用「本地各分路历史样本量 + 英雄职业标签」做一次小规模的五路匹配。
 * 这里只做一种显示整理，不读取游戏内位置，也不是对玩家实际分路的断言。
 */

export const LANE_KEYS = Object.freeze(['top', 'jungle', 'mid', 'adc', 'support']);
export const LANE_LABELS = Object.freeze({ top: '上单', jungle: '打野', mid: '中单', adc: '下路', support: '辅助' });
export const POSITION_TO_LANE = Object.freeze({ top: 'top', jungle: 'jungle', middle: 'mid', bottom: 'adc', utility: 'support' });
export const POSITION_LABELS = Object.freeze({ top: '上单', jungle: '打野', middle: '中单', bottom: '射手（ADC）', utility: '辅助' });
/**
 * 对线英雄的判定范围完全跟随我方本局位置：
 * 上单/打野/中单只看同位置的敌方英雄；下路与辅助互相是一条双人路，一起看敌方下路 + 辅助。
 */
export const MY_LANE_SCOPE = Object.freeze({
  top: Object.freeze(['top']),
  jungle: Object.freeze(['jungle']),
  mid: Object.freeze(['mid']),
  adc: Object.freeze(['adc', 'support']),
  support: Object.freeze(['adc', 'support']),
});
const LANE_TO_POSITION = Object.freeze({ top: 'top', jungle: 'jungle', mid: 'middle', adc: 'bottom', support: 'utility' });

// 当本地样本缺失或太少时，至少不要给明显不合位置的角色也排到前面。
const ROLE_BONUS = {
  top: { '战士': 4.2, '坦克': 3.8, '法师': 0.7, '刺客': 0.9, '射手': 0.1, '辅助': 0.2 },
  jungle: { '战士': 3.8, '刺客': 4.4, '坦克': 2.8, '法师': 1.2, '射手': 0.1, '辅助': 0.5 },
  mid: { '法师': 4.6, '刺客': 3.8, '战士': 1.4, '射手': 0.9, '辅助': 0.8, '坦克': 0.5 },
  adc: { '射手': 6.0, '法师': 0.9, '战士': 0.1, '刺客': 0.2, '坦克': 0.1, '辅助': 0.1 },
  support: { '辅助': 6.0, '坦克': 2.6, '法师': 1.8, '战士': 0.7, '刺客': 0.3, '射手': 0.1 },
};

const playCount = (ctx, laneKey, champion) => {
  const entry = ctx?.builds?.byRole?.[laneKey]?.[String(champion?.id ?? '')];
  return { play: Number(entry?.play) || 0, roleRate: Number(entry?.roleRate) || 0 };
};

export function laneFitScore(champion, laneKey, ctx) {
  if (!champion || !LANE_KEYS.includes(laneKey)) return 0;
  const roles = Array.isArray(champion.roles) ? champion.roles : [];
  let roleBest = 0;
  for (const role of roles) roleBest = Math.max(roleBest, ROLE_BONUS[laneKey]?.[role] ?? 0);
  const { play, roleRate } = playCount(ctx, laneKey, champion);
  // 该位置有真实排位样本时权重更高；没有样本时不至于压过自然的英雄职业。
  const sample = play > 0 ? 4.8 + Math.log10(play + 1) * 1.5 + roleRate : 0;
  return roleBest + sample;
}

function bestMatching(slots, freeLanes, ctx) {
  let best = null;
  const picks = [];
  const visit = (idx, mask, score) => {
    if (idx === slots.length) {
      if (!best || score > best.score) best = { score, picks: picks.slice() };
      return;
    }
    for (let j = 0; j < freeLanes.length; j++) {
      if (mask & (1 << j)) continue;
      picks.push({ laneKey: freeLanes[j], slotIndex: slots[idx].index, score: laneFitScore(slots[idx].slot.champion, freeLanes[j], ctx) });
      visit(idx + 1, mask | (1 << j), score + picks[picks.length - 1].score);
      picks.pop();
    }
  };
  if (slots.length <= freeLanes.length) visit(0, 0, 0);
  return best;
}

/**
 * 给一队已公开英雄排五路。返回值按 LANE_KEYS 的顺序；没有信息的位置为 null。
 * 客户端已给 assignedPosition 的位置直接采用；没有给时按匹配最优结果标注为推定。
 */
export function assignTeamLanes(team, ctx) {
  const slots = (Array.isArray(team) ? team : []).map((slot, index) => ({ slot, index }));
  const byLane = Object.fromEntries(LANE_KEYS.map(key => [key, null]));
  const used = new Set();

  for (const item of slots) {
    const lane = POSITION_TO_LANE[item.slot?.assignedPosition || item.slot?.position || ''];
    if (lane && !byLane[lane]) {
      byLane[lane] = { slotIndex: item.index, slot: item.slot, laneKey: lane, laneInferred: false, laneFit: 0 };
      used.add(item.index);
    }
  }

  const pending = slots.filter(item => !used.has(item.index) && item.slot?.champion);
  const freeLanes = LANE_KEYS.filter(key => !byLane[key]);
  const chosen = pending.slice(0, freeLanes.length);
  const best = bestMatching(chosen, freeLanes, ctx);
  if (best) {
    for (const pick of best.picks) {
      const item = slots[pick.slotIndex];
      byLane[pick.laneKey] = { slotIndex: pick.slotIndex, slot: item.slot, laneKey: pick.laneKey, laneInferred: true, laneFit: Math.round(pick.score * 100) / 100 };
    }
  }
  return byLane;
}

/**
 * 分析整理：给每个已分路的 slot 写 laneKey / laneLabel / laneInferred，并把结果挂到 bp.laneRows。
 * 不改变任何 client 公开状态，不向客户端写回数据。
 */
export function annotateBpLanes(bp, ctx) {
  const ally = assignTeamLanes(bp?.myTeam, ctx);
  const enemy = assignTeamLanes(bp?.theirTeam, ctx);
  const rows = LANE_KEYS.map(key => {
    const a = ally[key], e = enemy[key];
    if (a) { a.slot.laneKey = key; a.slot.laneLabel = LANE_LABELS[key]; a.slot.laneInferred = a.laneInferred; }
    if (e) { e.slot.laneKey = key; e.slot.laneLabel = LANE_LABELS[key]; e.slot.laneInferred = e.laneInferred; }
    return { key, label: LANE_LABELS[key], ally: a ? a.slot : null, enemy: e ? e.slot : null, allyInferred: a ? a.laneInferred : false, enemyInferred: e ? e.laneInferred : false };
  });
  bp.laneRows = rows;
  bp.laneInferenceNote = '敌方分路按已公开英雄的常用位置推定；我方优先采用客户端分配。选人阶段的未亮位置不猜测。';
  return rows;
}

/**
 * 我方本局位置：优先客户端公开的 assignedPosition；客户端没给时用分路对照里我方的归类（标记为推定）。
 * 位置判不出来时不猜成下路，返回 null（调用方会保守地不使用“对线样本”）。
 */
export function resolveMyLane(bp) {
  const local = bp?.myTeam?.find(x => x?.isLocal) ?? bp?.myTeam?.find(x => x?.cellId === bp?.localCellId) ?? null;
  if (!local) return null;
  const assigned = String(local.assignedPosition || local.position || '');
  let key = POSITION_TO_LANE[assigned] ?? '';
  let position = key ? assigned : '';
  let source = key ? 'assigned' : '';
  if (!key) {
    const row = (Array.isArray(bp.laneRows) ? bp.laneRows : []).find(r => r?.key && LANE_KEYS.includes(r.key) && r.ally && (r.ally === local || r.ally.isLocal || (r.ally.cellId != null && local.cellId != null && Number(r.ally.cellId) === Number(local.cellId))));
    if (row) { key = row.key; position = LANE_TO_POSITION[row.key] ?? ''; source = 'inferred'; }
  }
  if (!key) return null;
  return { key, position, source, label: POSITION_LABELS[position] ?? LANE_LABELS[key], scope: [...(MY_LANE_SCOPE[key] ?? [])] };
}
