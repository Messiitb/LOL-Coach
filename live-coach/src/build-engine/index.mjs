/**
 * 出装引擎对外入口：对外暴露 (英雄, 出装原型) 的推荐，以及给局内重算用的评分 API。
 * 设计参考 MOBAGPT 的规范（docs/sepc.md）：推荐单元为 (champion, build_archetype)、
 * 无状态重估（reevaluate_build）、解释可追溯、模型/知识层不读取胜率统计。
 * 本文件中的"模型"是显式的知识规则（物品/英雄标签 + 数值权重），不依赖任何训练权重或统计库。
 */
import {
  BOOTS_KNOWLEDGE, DISPLAY, ENGINE_VERSION, NEED_TEXT, STARTER_KNOWLEDGE,
} from './config.mjs';
import { buildCatalog, buildEnemyProfile, championProfile, itemProfile } from './knowledge.mjs';
import { buildArchetypePlans } from './archetypes.mjs';
import { evaluateState, situationalNeeds } from './scoring.mjs';

export { buildCatalog, itemProfile, buildEnemyProfile, championProfile } from './knowledge.mjs';
export { buildArchetypePlans } from './archetypes.mjs';
export { chooseActivePlan, evaluateState, goldBonus, needScores, situationalNeeds } from './scoring.mjs';
export { ARCHETYPES, ENGINE_VERSION, SHOP, SCORE, BOOTS_KNOWLEDGE, ITEM_OVERRIDES, NEED_TEXT, STARTER_KNOWLEDGE } from './config.mjs';

export const ENGINE_NAME = 'lol-build-engine';
export const ENGINE_INFO = Object.freeze({
  name: ENGINE_NAME,
  version: ENGINE_VERSION,
  recommendationUnit: 'champion_archetype',
  stateless: true,
  usesWinRateInScoring: false,
  reference: 'MOBAGPT spec (docs/sepc.md) · 知识驱动规则模型',
});

/** 适配旧 UI 的标签/建议文案 */
function adaptationLabel(need, priority) {
  switch (need) {
    case 'antiHeal': return priority === 'high' ? '回复压制 · 优先反制' : '留意回复点 · 按需重伤';
    case 'antiTank': return '处理前排 · 护甲穿透';
    case 'antiBurst': return '防强杀 · 保住输出资格';
    case 'mr': return '敌方法术压力 · 魔抗输出装';
    case 'armor': return '物理减伤 · 按需护甲';
    default: return `${NEED_TEXT[need]?.label ?? need} · ${NEED_TEXT[need]?.capability ?? ''}`;
  }
}

function adaptationTradeoff(need, itemName) {
  switch (need) {
    case 'antiHeal': return '重伤是功能位：敌方回血少时纯穿透/暴击的伤害更高；回血点多时尽早重伤比多一件面板伤害更关键。同类重伤只需一件。';
    case 'antiTank': return '穿透位通常只保留一件：凡性偏功能（重伤），多米尼克偏打高额外生命，先看敌方谁最肥、回复是否多，别机械地两件都买。';
    case 'antiBurst': return '保命装会挤掉一件纯输出，冷却长，只负责兜底，不能替代站位。敌方法师是主要经济点时，魔抗装更对路。';
    case 'mr': return '会挤掉一件纯输出位，拖慢打肉速度；己方辅助出了魔抗光环或敌方 AP 很穷时，不必提前做。';
    case 'armor': return '主要降低普攻/物理持续伤害，对法术爆发帮助有限；物理压力不足时优先输出。';
    default: return '情境装备会占用一个输出位；敌方相关压力不足时，原型主路线的伤害可能更高。';
  }
}

function buildStarterIds(champion, roleKey) {
  const p = championProfile(champion);
  if (!p) return STARTER_KNOWLEDGE.default;
  if (p.isSupport) return STARTER_KNOWLEDGE.support;
  if (p.isTank) return STARTER_KNOWLEDGE.tank;
  if (p.isMage && !p.isMarksman) return STARTER_KNOWLEDGE.magicCarry;
  if (p.isMarksman || p.isAssassin) return STARTER_KNOWLEDGE.physicalCarry;
  if (p.isFighter) return STARTER_KNOWLEDGE.fighter;
  return STARTER_KNOWLEDGE.default;
}

/**
 * 生成 (英雄, 位置) 的装备推荐：原型路线核心/后续/鞋子/局势反制/换鞋建议/参考池。
 * seedCore/seedPool 是观测样本里的核心件与后续件 id（只作为原型路线种子，不参与评分）。
 * 返回的 item 字段都是 id 字符串，由调用方映射成 UI 需要的对象。
 */
export function recommendLoadout({
  buildsData, champion, roleKey = 'adc', seedCore = [], seedPool = [],
  enemies = [], allies = [], preferredId = null, starterIdFallback = null,
} = {}) {
  const catalog = buildCatalog(buildsData?.items ?? {});
  if (!catalog.bigIds?.length || !champion) return null;
  const plans = buildArchetypePlans({ champion, roleKey, catalog, seedCore, seedPool, preferredId });
  if (!plans.length) return null;
  const plan = plans.find(p => p.primary) ?? plans[0];
  // 对线英雄由调用方通过 enemies 传入（与旧实现一致：enemies 已含对线双人）
  const state = evaluateState({ catalog, champion, plans, enemies, allies, owned: [], gold: Infinity });
  const rankedBoots = state?.rankedBoots ?? [];
  const chosenBoot = rankedBoots[0] ?? null;
  const coreIds = plan.core.filter(id => catalog.items[id]);
  const poolIds = plan.pool.filter(id => catalog.items[id] && !coreIds.includes(id));
  const observedBootIds = new Set(seedBootIds(seedCore, seedPool));
  const followUps = poolIds.map((id, idx) => {
    const item = catalog.items[id];
    const reason = `契合「${plan.name}」原型${plan.primary ? '（本命路线）' : ''}，作为后续备选位`;
    return { id, label: idx < DISPLAY.maxFollowUpsPerSlot ? '后续备选' : '补充备选', reason, pickRate: null, play: null };
  });

  const needDefs = situationalNeeds({ enemyProfile: state?.enemyProfile ?? buildEnemyProfile(enemies, []), plan, catalog, ownedIds: [] });
  const adaptationNeeds = new Set(['antiHeal', 'antiTank', 'antiBurst', 'mr', 'armor']);
  const adaptations = [];
  for (const def of needDefs) {
    if (!adaptationNeeds.has(def.need)) continue;
    if (adaptations.some(a => a.need === def.need)) continue;
    const item = catalog.items[def.itemId];
    if (!item) continue;
    const priority = def.priority;
    // 备选：同需求下排名第二且与首选不同类的物品
    const altNeedDef = needDefs.find(d => d.need === def.need && d.itemId !== def.itemId);
    let altId = altNeedDef?.itemId ?? null;
    if (!altId) {
      const pairs = {
        antiTank: { '3036': '3033', '3033': '3036' },
        mr: { '3156': '3091', '3091': '3156' },
        antiHeal: { '3033': '6609', '6609': '3033', '3165': '3033' },
      };
      altId = pairs[def.need]?.[def.itemId] ?? null;
    }
    const altItem = altId && catalog.items[altId] && altId !== def.itemId ? catalog.items[altId] : null;
    const needNames = (state?.enemyProfile?.velocity?.names?.[def.need] ?? def.names ?? []).join('、');
    const tpl = NEED_TEXT[def.need] ?? {};
    let action;
    if (def.need === 'antiHeal') {
      action = `敌方有 ${Math.max(1, (state?.enemyProfile?.velocity?.counts?.antiHeal ?? 1))} 个回复点，建议把${item.name}纳入中后期方案，通常在攻速/暴击核心成型后补。不要第一件就裸出重伤；如果回血点发育差，也可让前排或辅助出重伤。`;
      if (priority !== 'high') action = `敌方只有 ${needNames || '一个'} 这个主要回复点。可以先把${item.name}当备选：若他发育好、回复关键，再补在核心之后；若他很穷或队友已重伤，就先做纯伤害装。`;
    } else if (def.need === 'antiTank') {
      action = `敌方有 ${Math.max(1, (state?.enemyProfile?.velocity?.counts?.antiTank ?? 1))} 名前排/战士，中后期给${item.name}留一个位置，通常替换一件纯防御或最弱的暴击散件。敌方回复很强时优先凡性，别重复堆两件穿透。`;
    } else if (def.need === 'antiBurst') {
      action = `若敌方突进/刺客发育好，把${item.name}放在第三至第五件的保命位。它给护甲和一次復活/保命效果，冷却长，只负责兜底，不是鼓励你站危险位置。`;
    } else if (def.need === 'mr') {
      action = `如果敌方 AP 已成型，可在第三或第四件考虑${item.name}${altItem ? `；若你主要靠普攻/攻击特效，${altItem.name}是另一条更偏持续输出的路线` : ''}。不要为了凑魔抗硬塞两件进六神。`;
    } else if (def.need === 'armor') {
      action = `敌方物理输出偏多时，中后期给${item.name}留一个位置，降低普攻与物理突进的持续压力。`;
    }
    adaptations.push({
      id: def.need,
      priority,
      label: adaptationLabel(def.need, priority),
      itemId: def.itemId,
      alternateItemIds: altItem ? [altItem.id] : [],
      need: def.need,
      reason: `${tpl.reason?.replace('{names}', needNames) ?? `敌方 ${needNames} 带来${tpl.label ?? def.need}需求`}。${item.name}可提供${tpl.capability ?? ''}。`,
      action,
      tradeoff: adaptationTradeoff(def.need, item.name),
    });
    if (adaptations.length >= DISPLAY.maxAdaptations) break;
  }

  const bootAlternatives = [];
  for (const boot of rankedBoots.slice(1, 3)) {
    const item = catalog.items[boot.id];
    if (!item || !chosenBoot) continue;
    const info = BOOTS_KNOWLEDGE[boot.id] ?? {};
    const topNeed = boot.contributions.find(c => c.key === 'need');
    const reason = topNeed?.reason ?? boot.reasons?.[0] ?? `契合${plan.name}原型的鞋子`;
    bootAlternatives.push({
      itemId: boot.id,
      label: topNeed ? `${info.label ?? '换鞋'}应对` : `${info.label ?? '其他鞋'}备选`,
      priority: boot.score >= chosenBoot.score - 0.5 ? 'medium' : 'low',
      reason: `${reason}。${info.use ?? ''}`,
      tradeoff: `会失去${catalog.items[chosenBoot.id]?.name ?? '当前鞋'}的收益；${info.avoid || '按实际对局取舍'}。`,
    });
  }

  const referenceIds = [...new Set([
    ...coreIds, ...poolIds,
    ...adaptations.flatMap(a => [a.itemId, ...(a.alternateItemIds ?? [])]),
    chosenBoot?.id, ...ratedBootsTop(rankedBoots),
  ].filter(id => id && catalog.items[id]))];

  const starterIds = (starterIdFallback ?? []).filter(id => catalog.items[id] || buildsData?.items?.[id]);
  const starter = starterIds.length ? starterIds : buildStarterIds(champion, roleKey);

  return {
    engine: ENGINE_INFO,
    plans: plans.map(p => ({ id: p.id, name: p.name, primary: p.primary, core: p.core, pool: p.pool, boots: p.boots, def: p.def })),
    planId: plan.id,
    planName: plan.name,
    coreIds,
    poolIds,
    followUps,
    starterIds: starter.slice(),
    bootId: chosenBoot?.id ?? null,
    bootReason: chosenBoot?.reasons?.[0] ?? '',
    bootScore: chosenBoot?.score ?? 0,
    rankedBoots: rankedBoots.map(b => ({ id: b.id, score: b.score, reasons: b.reasons })),
    adaptations,
    bootAlternatives,
    referenceIds,
    enemyProfile: state?.enemyProfile ?? null,
    allyProfile: state?.allyProfile ?? null,
  };
}

function seedBootIds(seedCore, seedPool) {
  return [...seedCore, ...seedPool].map(String).filter(id => BOOTS_KNOWLEDGE[id]);
}

function ratedBootsTop(rankedBoots) {
  return (rankedBoots ?? []).slice(0, 3).map(b => b.id);
}

/** 局内重算入口：传入当前持有装备（含组件）与金币，按成本表评估下一个目标与第二目标。 */
export function evaluateShopState({
  catalog, champion, plans, enemies = [], laneOpponents = [], allies = [], owned = [],
  gold = 0, costs = null,
} = {}) {
  return evaluateState({ catalog, champion, plans, enemies, laneOpponents, allies, owned, gold, costs });
}
