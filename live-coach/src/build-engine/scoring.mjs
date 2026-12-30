/**
 * 出装评分：f(英雄原型, 敌方需求, 己方缺口, 已有装备, 金币/合成差价) → 分数 + 可追溯贡献。
 * 无状态：每次调用都只看当前传入的阵容/持有/金币，历史调用不影响结果。
 * 不使用任何胜率/选取率统计。
 */
import {
  ARCHETYPE_NEED_BIAS, DISPLAY, ITEM_OVERRIDES, NEED_TEXT, SCORE, SHOP,
} from './config.mjs';
import { archetypeFit, buildAllyProfile, buildEnemyProfile, championProfile, needCoverage, needTitle } from './knowledge.mjs';

export function goldBonus(remaining, gold) {
  const g = SCORE.gold;
  if (!Number.isFinite(remaining) || !Number.isFinite(gold)) return 0;
  if (remaining <= gold) return g.affordable;
  const gap = remaining - gold;
  if (gap <= g.nearGap) return g.nearBonus;
  if (gap <= g.midGap) return g.midBonus;
  if (gap >= g.farGap) return g.farBonus;
  return 0;
}

function itemTagSet(item) {
  return new Set(item?.tags ?? []);
}

/** 原型选择：已有成装决定当前路线（无成装时用本命原型） */
export function chooseActivePlan(plans, catalog, ownedIds = []) {
  if (!plans?.length) return null;
  const ownedItems = ownedIds.map(id => catalog.items[id]).filter(Boolean);
  const bigOwned = ownedItems.filter(it => catalog.bigIds.includes(it.id) && !it.isBoot);
  if (!bigOwned.length) return plans.find(p => p.primary) ?? plans[0];
  let best = null;
  for (const plan of plans) {
    let fit = 0, hits = 0;
    for (const item of bigOwned) {
      const f = archetypeFit(item, plan.def);
      if (f == null) { fit -= 5; continue; }
      fit += f; hits += 1;
    }
    const score = fit / Math.max(1, bigOwned.length) + hits * 0.5 + (plan.primary ? 0.05 : 0);
    if (!best || score > best.score + 1e-9) best = { plan, score };
  }
  return best.plan;
}

/** 某物品在当前敌方需求下的得分与贡献 */
export function needScores(item, enemyProfile, planId) {
  const pressure = enemyProfile?.velocity?.pressure ?? {};
  const names = enemyProfile?.velocity?.names ?? {};
  const bias = ARCHETYPE_NEED_BIAS[planId] ?? {};
  const contributions = [];
  const values = [];
  for (const need of Object.keys(pressure)) {
    const p = Number(pressure[need]) || 0;
    if (p <= 0) continue;
    const cov = needCoverage(item, need);
    if (cov <= 0) continue;
    const value = p * (SCORE.needWeights[need] ?? 5) * (bias[need] ?? 1) * Math.min(1.2, cov / 1.5 + 0.2);
    values.push(value);
    contributions.push({
      key: 'need', need, value, label: needTitle(need),
      reason: `敌方 ${(names[need] ?? []).slice(0, 3).join('、')} → ${needTitle(need)}（${NEED_TEXT[need]?.capability ?? need}）`,
    });
  }
  values.sort((a, b) => b - a);
  let score = (values[0] ?? 0) + (values[1] ?? 0) * (SCORE.needSecondaryWeight ?? 0.3);
  score = Math.min(SCORE.needScoreCap, score);
  contributions.sort((a, b) => b.value - a.value);
  return { score, contributions };
}

/** 已有成装的同类堆叠/重复惩罚 */
export function duplicateAdjust(item, ownedItems, enemyProfile, planId) {
  const reasons = [];
  const contributions = [];
  let value = 0;
  const pressure = enemyProfile?.velocity?.pressure ?? {};
  const tags = itemTagSet(item);
  const has = id => ownedItems.some(it => it.id === String(id));
  const owned = list => ownedItems.filter(it => list(it));
  const namesOf = list => [...new Set(list.map(x => x.name))].join('、');
  const add = (v, reason) => { if (!v) return; value += v; contributions.push({ key: 'duplicate', value: v, label: '同类堆叠', reason }); reasons.push(reason); };

  const antiHealOwned = owned(it => (it.caps.antiHeal ?? 0) >= 1.8);
  if ((item.caps.antiHeal ?? 0) >= 1.8 && antiHealOwned.length) {
    add(SCORE.duplicate.antiHealSame, `已有${namesOf(antiHealOwned)}的重伤效果，不重复出重伤`);
  }
  if (tags.has('ArmorPenetration') && owned(it => it.tags.includes('ArmorPenetration')).length && item.id !== '3033') {
    const list = owned(it => it.tags.includes('ArmorPenetration'));
    add(SCORE.duplicate.armorPenSame, `已有${namesOf(list)}提供护甲穿透，穿透位通常只留一件，不重复堆`);
  }
  if ((item.caps.antiBurst ?? 0) >= 2.4 && owned(it => (it.caps.antiBurst ?? 0) >= 2.4).length) {
    const list = owned(it => (it.caps.antiBurst ?? 0) >= 2.4);
    add(SCORE.duplicate.burstSame, `已有${namesOf(list)}的保命效果，不重复叠同类型保命装`);
  }
  if ((tags.has('LifeSteal') || tags.has('SpellVamp')) && owned(it => it.tags.includes('LifeSteal') || it.tags.includes('SpellVamp')).length) {
    const list = owned(it => it.tags.includes('LifeSteal') || it.tags.includes('SpellVamp'));
    add(SCORE.duplicate.lifestealSame, `已有${namesOf(list)}提供吸血，不重复堆吸血`);
  }
  const asOwned = owned(it => it.tags.includes('AttackSpeed'));
  if (tags.has('AttackSpeed') && asOwned.length >= 2) {
    add(SCORE.duplicate.attackSpeedAfter2, `已有${namesOf(asOwned)}提供攻速，攻速装已较多，先补其他乘区`);
  }
  const mrItems = owned(it => (it.caps.mr ?? 0) >= 1.2);
  if ((item.caps.mr ?? 0) >= 1.2 && mrItems.length && (pressure.mr ?? 0) < 0.6) {
    add(SCORE.duplicate.magicResistExtraWhenNoNeed, `已有${namesOf(mrItems)}提供魔抗，敌方不是多法系，不重复叠魔抗`);
  }
  return { value, reasons, contributions };
}

/** 己方阵容缺口带来的加成（前排不足→坦克/战士补前排；保护不足→软辅补功能） */
function allyAdjust(item, allyProfile, planId) {
  const contributions = [];
  if (!allyProfile) return { score: 0, contributions };
  let score = 0;
  const frontline = Number(allyProfile.frontline) || 0;
  if (['tank', 'fighter', 'supportTank'].includes(planId) && frontline < 2) {
    const needFront = 1 - frontline / 2;
    const cov = Math.min(1, (item.caps.front ?? 0) / 2);
    if (cov > 0) {
      const v = needFront * cov * 5;
      score += v;
      contributions.push({ key: 'team', value: v, label: '队伍前排', reason: `己方前排偏少（${frontline} 名），补前排容错` });
    }
  }
  if (['enchanter'].includes(planId)) {
    const cov = Math.min(1, (item.caps.utility ?? 0) / 2);
    if (cov > 0) {
      const v = cov * 2.5;
      score += v;
      contributions.push({ key: 'team', value: v, label: '团队功能', reason: '己方需要治疗/护盾/团队装' });
    }
  }
  return { score, contributions };
}

function routeBonusFor(plan, id) {
  if (!plan) return { value: 0, reason: '' };
  const coreIdx = plan.core.indexOf(String(id));
  if (coreIdx >= 0) {
    const table = SCORE.routeBonus.core;
    return { value: table[Math.min(coreIdx, table.length - 1)], reason: `${plan.primary ? '本命路线' : '原型路线'} · ${plan.name}第 ${coreIdx + 1} 件` };
  }
  const poolIdx = plan.pool.indexOf(String(id));
  if (poolIdx >= 0) {
    const table = SCORE.routeBonus.pool;
    return { value: table[Math.min(poolIdx, table.length - 1)], reason: `${plan.name} · 路线备选` };
  }
  return { value: 0, reason: '' };
}

/** 该原型的鞋子候选是否适用：攻速/法穿/CD/吸血鞋需原型偏好；防御与减速鞋对所有原型开放 */
export function bootAllowedForPlan(plan, item) {
  if (!plan || !item?.isBoot) return false;
  const pref = plan.boots ?? {};
  const tags = item.tags ?? [];
  if (tags.includes('MagicPenetration')) return (pref.MagicPenetration ?? 0) > 0;
  if (tags.includes('AttackSpeed')) return (pref.AttackSpeed ?? 0) > 0;
  if ((pref.CooldownReduction ?? 0) > 0 || (pref.AbilityHaste ?? 0) > 0) {
    if (tags.includes('CooldownReduction') || tags.includes('AbilityHaste')) return true;
  } else if (tags.includes('CooldownReduction')) {
    return false;
  }
  if (tags.includes('LifeSteal') || tags.includes('SpellVamp')) {
    return (pref.LifeSteal ?? 0) > 0 || (pref.SpellVamp ?? 0) > 0;
  }
  // 防御/功能型鞋（铁板、水银、轻灵）：任何原型都可按局势选择
  return tags.some(t => ['Armor', 'SpellBlock', 'Tenacity', 'Slow', 'NonbootsMovement'].includes(t));
}

/** 评估单个大件候选 */
export function evaluateBigItem({ item, plan, enemyProfile, allyProfile, ownedItems, gold, cost, planId }) {
  const fit = archetypeFit(item, plan.def);
  if (fit == null) return null;
  const contributions = [{ key: 'archetype', value: fit, label: `原型契合 · ${plan.name}` }];
  const reasons = [];
  const route = routeBonusFor(plan, item.id);
  if (route.value) { contributions.push({ key: 'route', value: route.value, label: '路线顺序', reason: route.reason }); reasons.push(route.reason); }
  const need = needScores(item, enemyProfile, planId ?? plan.id);
  if (need.score) {
    contributions.push({ key: 'need', value: need.score, label: '局势需求' });
    const covered = need.contributions.filter(c => c.value > 1e-6).slice(0, 3);
    for (const c of covered) contributions.push(c);
  }
  const dup = duplicateAdjust(item, ownedItems, enemyProfile, planId ?? plan.id);
  for (const c of dup.contributions) contributions.push(c);
  const ally = allyAdjust(item, allyProfile, planId ?? plan.id);
  for (const c of ally.contributions) contributions.push(c);
  const gb = goldBonus(cost, gold);
  const base = fit + route.value + need.score + dup.value + ally.score;
  const total = base + gb;
  // 理由顺序：路线 → 敌方需求（按贡献）→ 重复惩罚 → 己方缺口
  for (const c of coveredOrEmpty(need)) reasons.push(c.reason);
  for (const r of dup.reasons) reasons.push(r);
  for (const c of ally.contributions) reasons.push(c.reason);
  if (!reasons.length) reasons.push(`契合${plan.name}原型`);
  return { id: item.id, fit: base, score: total, goldBonus: gb, reasons, contributions };
}

function coveredOrEmpty(need) {
  return (need.contributions ?? []).slice().sort((a, b) => b.value - a.value);
}

/** 评估鞋子候选 */
export function evaluateBoot({ item, plan, enemyProfile, allyProfile, ownedItems, gold, cost }) {
  if (!item?.isBoot) return null;
  if (plan && !bootAllowedForPlan(plan, item)) return null;
  const contributions = [];
  let fit = 0;
  const planBoots = plan?.boots ?? {};
  for (const [tag, weight] of Object.entries(planBoots)) {
    if (item.tags.includes(tag)) { fit += weight; contributions.push({ key: 'archetype', value: weight, label: `原型鞋子偏好 · ${tag}` }); }
    // 能力键（mobility/armor/mr/ccResist 等）
    if (!item.tags.includes(tag) && item.caps?.[tag] != null) {
      const v = Math.min(1, item.caps[tag] / 2) * weight;
      if (v > 0) { fit += v; contributions.push({ key: 'archetype', value: v, label: `原型鞋子偏好 · ${tag}` }); }
    }
  }
  const need = needScores(item, enemyProfile, plan?.id ?? 'crit');
  for (const c of (need.contributions ?? []).slice(0, 3)) contributions.push(c);
  const dup = duplicateAdjust(item, ownedItems ?? [], enemyProfile, plan?.id ?? 'crit');
  for (const c of dup.contributions) contributions.push(c);
  const gb = goldBonus(cost, gold);
  const base = fit + need.score + dup.value;
  const total = base + gb;
  const reasons = [];
  if (need.contributions?.length) {
    for (const c of need.contributions.slice().sort((a, b) => b.value - a.value).slice(0, 2)) reasons.push(c.reason);
  }
  if (!reasons.length) reasons.push(`契合${plan?.name ?? '当前'}原型的鞋子选择`);
  return { id: item.id, fit: base, score: total, goldBonus: gb, reasons, contributions, isBoot: true };
}

/**
 * 推荐对线/敌方需求对应的情境装备（用于装备面板 adaptations 与换鞋建议）。
 * 返回 [{need, itemId, priority, score, coverage, names, reason, action, tradeoff}]，按 need 权重与压力排序。
 */
export function situationalNeeds({ enemyProfile, plan, catalog, ownedIds = [] }) {
  if (!enemyProfile || !plan || !catalog) return [];
  const pressure = enemyProfile.velocity.pressure;
  const names = enemyProfile.velocity.names;
  const laneNames = enemyProfile.velocity.laneNames;
  const result = [];
  for (const [need, p] of Object.entries(pressure)) {
    if (p <= 0) continue;
    const needList = names[need] ?? [];
    const laneList = laneNames[need] ?? [];
    const pool = catalog.bigIds.map(id => catalog.items[id]).filter(it => it && !it.isBoot && it.purchasable !== false && !(ownedIds ?? []).includes(it.id));
    const bias = ARCHETYPE_NEED_BIAS[plan.id]?.[need] ?? 1;
    const scored = pool.map(item => {
      if (archetypeFit(item, plan.def) == null) return null;
      const cov = needCoverage(item, need);
      if (cov <= 0) return null;
      const dup = duplicateAdjust(item, (ownedIds ?? []).map(id => catalog.items[id]).filter(Boolean), enemyProfile, plan.id);
      return { item, value: cov * 10 + (archetypeFit(item, plan.def) ?? 0) + dup.value };
    }).filter(Boolean).sort((a, b) => b.value - a.value);
    const best = scored[0];
    if (!best) continue;
    const priority = p >= 0.75 || (need === 'antiHeal' && (enemyProfile.velocity.counts[need] ?? 0) >= DISPLAY.antiHealHighCount) ? 'high' : 'medium';
    const tpl = NEED_TEXT[need];
    const who = laneList.length ? [...new Set([...laneList, ...needList])] : needList;
    result.push({
      need, itemId: best.item.id, priority, pressure: p, names: needList, laneNames: laneList,
      score: p * bias,
      label: tpl?.label ?? needTitle(need),
      capability: tpl?.capability ?? '',
      reason: `敌方 ${needList.slice(0, 4).join('、')} → ${tpl?.reason?.replace('{names}', needList.join('、')) ?? needTitle(need)}`,
      action: `${tpl?.advice ?? ''}${who.length ? `（${who.join('、')}）` : ''}`,
      tradeoff: '情境装备会占用一个输出位；敌方相关压力不足时，原型主路线的伤害可能更高，按实际发育与敌方经济核心调整。',
    });
  }
  result.sort((a, b) => b.score - a.score);
  return result.slice(0, DISPLAY.maxAdaptations + 1);
}

/**
 * 完整状态评估：当前原型 + 大件排行 + 鞋子排行。
 * 入参：catalog、champion（原始英雄对象）、plans（buildArchetypePlans 结果）、
 * enemies/laneOpponents/allies（原始英雄对象数组）、owned（[{id,count}]）、gold、costs（{id: 合成还差多少金}）。
 */
export function evaluateState({ catalog, champion, plans, enemies = [], laneOpponents = [], allies = [], owned = [], gold = Infinity, costs = null, roleKey = 'adc' } = {}) {
  if (!catalog?.items || !plans?.length) return null;
  const ownedCounts = new Map();
  const ownedIds = [];
  for (const raw of owned ?? []) {
    const id = String(raw?.id ?? '');
    if (!catalog.items[id]) continue;
    const count = Math.max(1, Number(raw.count) || 1);
    ownedCounts.set(id, (ownedCounts.get(id) ?? 0) + count);
    if (!ownedIds.includes(id)) ownedIds.push(id);
  }
  const ownedProfiles = ownedIds.map(id => catalog.items[id]).filter(Boolean);
  const ownedCompleted = ownedProfiles.filter(it => catalog.bigIds.includes(it.id));
  const ownedBigIds = ownedCompleted.filter(it => !it.isBoot).map(it => it.id);
  const plan = chooseActivePlan(plans, catalog, ownedBigIds);
  if (!plan) return null;
  const enemyProfile = buildEnemyProfile(enemies, laneOpponents);
  const allyProfile = buildAllyProfile(allies, champion);
  const costOf = id => {
    const c = costs ? Number(costs[String(id)]) : NaN;
    return Number.isFinite(c) ? c : catalog.items[String(id)]?.gold;
  };
  const rankedBig = [];
  for (const id of catalog.bigIds) {
    const item = catalog.items[id];
    if (!item || item.isBoot) continue;
    if ((ownedCounts.get(id) ?? 0) > 0) continue;
    const ev = evaluateBigItem({ item, plan, enemyProfile, allyProfile, ownedItems: ownedCompleted, gold, cost: costOf(id), planId: plan.id });
    if (ev) rankedBig.push(ev);
  }
  rankedBig.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const rankedBoots = [];
  for (const id of catalog.bootIds) {
    const item = catalog.items[id];
    if (!item) continue;
    if ((ownedCounts.get(id) ?? 0) > 0) continue;
    const ev = evaluateBoot({ item, plan, enemyProfile, allyProfile, ownedItems: ownedCompleted, gold, cost: costOf(id) });
    if (ev) rankedBoots.push(ev);
  }
  rankedBoots.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return { plan, enemyProfile, allyProfile, rankedBig, rankedBoots, ownedCount: ownedCounts.size };
}
