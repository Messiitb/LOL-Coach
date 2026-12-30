/**
 * 出装原型（build archetype）生成：
 * 推荐单元是 (英雄, 出装原型)，而不是英雄单点。
 * 原型来自「观测样本种子（本命路线）」+「物品知识（标签/描述推导的能力画像）」。
 * 观测样本的胜率、选取率不进入任何分数，只用来确定本命原型与路线种子。
 */
import { ARCHETYPES, ARCHETYPE_ORDER_BY_ROLE, SCORE } from './config.mjs';
import { archetypesForChampion, archetypeFit, championProfile } from './knowledge.mjs';

function archDef(id) {
  return ARCHETYPES.find(a => a.id === id) ?? null;
}

function roleDefaultIds(roleKey) {
  if (roleKey === 'support') return ['enchanter', 'supportTank', 'tank'];
  if (roleKey === 'mid') return ['spellBurst', 'spellDps', 'pen'];
  if (roleKey === 'top') return ['fighter', 'tank', 'crit'];
  if (roleKey === 'jungle') return ['fighter', 'pen', 'tank'];
  return ARCHETYPE_ORDER_BY_ROLE.default;
}

function candidateArchetypes(champion, roleKey) {
  let list = champion ? archetypesForChampion(champion) : [];
  if (!list.length) {
    const ids = roleDefaultIds(roleKey ?? 'adc');
    list = ids.map(archDef).filter(Boolean);
  }
  return list;
}

/** 对目录里的大件按某原型契合度排序（不含成品鞋；返回 id 数组） */
export function rankItemsForArchetype(catalog, archetype) {
  const rows = [];
  for (const id of catalog.bigIds) {
    const item = catalog.items[id];
    if (!item || item.isBoot) continue;
    const fit = archetypeFit(item, archetype);
    if (fit == null) continue;
    rows.push({ id, fit });
  }
  rows.sort((a, b) => b.fit - a.fit || a.id.localeCompare(b.id));
  return rows;
}

function fitOf(catalog, id, archetype) {
  const item = catalog.items[String(id)];
  if (!item) return null;
  return archetypeFit(item, archetype);
}

/**
 * 生成 (英雄, 位置) 的出装原型列表（primary 在前）。
 * seedCore/seedPool 是观测样本里的核心件与后续件 id；只作为原型路线种子。
 * preferredId 是调用方已知的本命原型 id（来自 loadout 阶段的静态推荐）。
 */
export function buildArchetypePlans({ champion, roleKey = 'adc', catalog, seedCore = [], seedPool = [], preferredId = null } = {}) {
  if (!catalog?.items) return [];
  const defs = candidateArchetypes(champion, roleKey);
  if (!defs.length) return [];
  const seeds = [...new Set([...seedCore, ...seedPool].map(String))].filter(id => catalog.items[id] && !catalog.items[id].isBoot);
  const coreSeed = [...new Set(seedCore.map(String))].filter(id => catalog.items[id] && !catalog.items[id].isBoot);

  // 本命原型：优先使用调用方给定的 id；否则按种子核心件对原型的契合总和判断。
  let primaryId = defs.some(d => d.id === preferredId) ? preferredId : null;
  if (!primaryId && coreSeed.length) {
    let best = null;
    for (const def of defs) {
      let sum = 0, count = 0;
      for (const id of coreSeed) { const f = fitOf(catalog, id, def); if (f != null) { sum += f; count += 1; } }
      const score = count ? sum / count + count * 0.5 : 0;
      if (!best || score > best.score + 1e-9) best = { id: def.id, score };
    }
    primaryId = best?.id ?? defs[0].id;
  }
  if (!primaryId) primaryId = defs[0].id;

  const plans = defs.map(def => {
    const ranked = rankItemsForArchetype(catalog, def);
    const rankedIds = ranked.map(r => r.id);
    const compatibleSeed = coreSeed.filter(id => fitOf(catalog, id, def) != null);
    const core = [];
    for (const id of compatibleSeed) if (!core.includes(id) && core.length < def.coreCount) core.push(id);
    for (const id of rankedIds) { if (core.length >= def.coreCount) break; if (!core.includes(id)) core.push(id); }
    const pool = [];
    const seededPool = seeds.filter(id => fitOf(catalog, id, def) != null && !core.includes(id));
    for (const id of seededPool) if (!pool.includes(id) && pool.length < 8) pool.push(id);
    for (const id of rankedIds) { if (pool.length >= 8) break; if (!core.includes(id) && !pool.includes(id)) pool.push(id); }
    return {
      id: def.id,
      name: def.name,
      primary: def.id === primaryId,
      core,
      pool,
      tags: def.tags,
      caps: def.caps,
      boots: def.boots,
      coreCount: def.coreCount,
      def,
    };
  });
  plans.sort((a, b) => Number(b.primary) - Number(a.primary) || defs.findIndex(d => d.id === a.id) - defs.findIndex(d => d.id === b.id));
  return plans;
}
