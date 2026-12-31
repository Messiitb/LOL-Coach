/**
 * 大件成装路线核心引擎（纯函数 + 可选显式状态对象，不访问网络、不读写文件）。
 * 规则（用户已逐条确认）：
 * - 只统计非鞋大件成装：from 非空且 into 为空、非鞋子（Boots / 名字含「靴」「胫甲」/ 由鞋合成）、非消耗品（Consumable）、非视野装（Vision）、可购买；
 *   锯齿短匕 / 耀光 / 最后的轻语 / 多兰系 / 星界据守 / 鞋子均不算大件。
 * - 路线锚定：拿「已出非鞋大件集合」在 OP.GG 全量 15 套核心路线（core_items）里找包含它们的路线（重叠件数最多，其次包含新买大件、选取率、场次）。
 * - 只有「非鞋大件成装集合」变化才重选锚定套；只买/卖小件组件、金币变化时不重选、不换序。
 * - 排序撤销属性权重：严格按锚定套内 OP.GG 原顺序；已拥有的大件从列表移除，只显示未出大件。
 * - 关闭条件：非鞋大件总数 ≥ 3，或锚定套内 3 件大件全部拥有 → complete=true、next_recommended_buy=null；卖掉大件掉回条件内自动恢复。
 * - 下一件购买只推大件成装：已拥有组件按数量抵扣后差额为剩余合成价，gold_needed = max(0, 剩余合成价 - 当前金币)。
 */
const ITEM_ICON = id => (id ? `/assets/build-icons/items/${id}.png` : '');
const wholeGold = value => Math.max(0, Math.floor(Number(value) || 0));

// 目录缓存：以 shopData 对象 + ddragon.items 引用做键，避免每次 1Hz 快照重复扫全量装备。
const catalogCache = new WeakMap();

function rawItemMap(shopData) {
  if (!shopData || typeof shopData !== 'object') return {};
  const inner = shopData.items;
  return (inner && typeof inner === 'object' && !Array.isArray(inner)) ? inner : shopData;
}

/** 构建装备目录（合并 shop.json 与 Data Dragon 的 from/into/tags/gold），带引用缓存。 */
export function buildItemCatalog(shopData, ddragon) {
  const shopItems = rawItemMap(shopData);
  const ddItems = (ddragon && typeof ddragon.items === 'object' && ddragon.items) || {};
  if (shopData && typeof shopData === 'object') {
    const hit = catalogCache.get(shopData);
    if (hit && hit.shopItems === shopItems && hit.ddItems === ddItems) return hit.catalog;
  }
  const ids = new Set([...Object.keys(shopItems), ...Object.keys(ddItems)]);
  const intoFromReverse = new Map();
  const addReverse = id => {
    const m = shopItems[id];
    const d = ddItems[id];
    const from = Array.isArray(m?.from) ? m.from : (Array.isArray(d?.from) ? d.from : []);
    for (const f of from) {
      const key = String(f);
      if (!intoFromReverse.has(key)) intoFromReverse.set(key, new Set());
      intoFromReverse.get(key).add(String(id));
    }
  };
  for (const id of ids) addReverse(id);

  const meta = new Map();
  for (const idRaw of ids) {
    const id = String(idRaw);
    const s = shopItems[id];
    const d = ddItems[id];
    const base = s || d;
    if (!base || typeof base !== 'object') continue;
    const tags = (Array.isArray(s?.tags) ? s.tags : (Array.isArray(d?.tags) ? d.tags : [])).map(String);
    const from = (Array.isArray(s?.from) ? s.from : (Array.isArray(d?.from) ? d.from : [])).map(String);
    const into = [...new Set([
      ...(Array.isArray(d?.into) ? d.into.map(String) : []),
      ...(Array.isArray(s?.into) ? s.into.map(String) : []),
      ...(intoFromReverse.get(id) || []),
    ])];
    meta.set(id, {
      id,
      name: String(s?.name ?? d?.name ?? ''),
      gold: wholeGold(s?.gold ?? d?.gold),
      tags,
      from,
      into,
      purchasable: (s ? s.purchasable : d.purchasable) !== false,
    });
  }

  const bootIds = new Set();
  for (const [id, m] of meta) {
    if (
      m.tags.includes('Boots')
      || /靴|胫甲/.test(m.name)
      || m.from.some(fid => meta.get(String(fid))?.tags?.includes('Boots'))
    ) bootIds.add(id);
  }
  const nonBootLegendaryIds = new Set();
  for (const [id, m] of meta) {
    if (
      m.from.length > 0
      && m.into.length === 0
      && !bootIds.has(id)
      && !m.tags.includes('Consumable')
      && !m.tags.includes('Vision')
      && m.purchasable !== false
    ) nonBootLegendaryIds.add(id);
  }
  const catalog = { meta, bootIds, nonBootLegendaryIds };
  if (shopData && typeof shopData === 'object') catalogCache.set(shopData, { shopItems, ddItems, catalog });
  return catalog;
}

/** 是否鞋子（含由鞋合成的升级鞋）。 */
export function isBootItem(itemId, shopData, ddragon) {
  const catalog = buildItemCatalog(shopData, ddragon);
  return catalog.bootIds.has(String(itemId ?? ''));
}

/** 是否非鞋大件成装。 */
export function isNonBootLegendary(itemId, shopData, ddragon) {
  const catalog = buildItemCatalog(shopData, ddragon);
  return catalog.nonBootLegendaryIds.has(String(itemId ?? ''));
}
export const isNonBootCompletedItem = isNonBootLegendary;

/** 一套核心装备 ids 中的非鞋大件成装（去重、保序、最多 3 件）。 */
export function legendaryIdsOfSet(ids, shopData, ddragon) {
  const catalog = buildItemCatalog(shopData, ddragon);
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(ids) ? ids : []) {
    const id = String(typeof raw === 'object' && raw !== null ? (raw.id ?? raw.itemId ?? '') : raw ?? '');
    if (!id || seen.has(id) || !catalog.nonBootLegendaryIds.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 3) break;
  }
  return out;
}

function normalizeOwned(owned) {
  const counts = new Map();
  const bigSlots = [];
  if (owned instanceof Map) {
    for (const [k, v] of owned) {
      const id = String(k);
      const n = Math.max(0, Math.floor(Number(v) || 0));
      if (id && n > 0) counts.set(id, (counts.get(id) || 0) + n);
    }
  } else {
    for (const entry of Array.isArray(owned) ? owned : []) {
      const rawId = typeof entry === 'string' || typeof entry === 'number' ? entry : (entry?.id ?? entry?.itemId ?? entry?.itemID);
      const id = rawId == null ? '' : String(rawId);
      if (!id) continue;
      const n = typeof entry === 'object' && entry !== null ? Math.max(1, Math.floor(Number(entry.count) || 1)) : 1;
      counts.set(id, (counts.get(id) || 0) + n);
    }
  }
  return { counts };
}

function normalizeCoreSets(coreSets) {
  return (Array.isArray(coreSets) ? coreSets : [])
    .map((row, index) => {
      if (Array.isArray(row)) return { row: { ids: row, play: 0, pickRate: 0 }, index, ids: row.map(String) };
      if (row && Array.isArray(row.ids)) return { row, index, ids: row.ids.map(String) };
      return null;
    })
    .filter(Boolean);
}

/**
 * 在 15 套核心路线里按「已出非鞋大件」选锚定套（与已确认的预览逻辑完全一致）。
 * 返回 { chosen, candidates, lastAddedBigId, ownedBigIds }。
 */
export function chooseAnchorSet(coreSets, ownedBigIds, lastAddedBigId, shopData, ddragon) {
  const sets = normalizeCoreSets(coreSets);
  const ownedList = [...new Set((Array.isArray(ownedBigIds) ? ownedBigIds : [...(ownedBigIds || [])]).map(String))];
  const ownedSet = new Set(ownedList);
  const lastAdded = lastAddedBigId != null && String(lastAddedBigId) !== '' ? String(lastAddedBigId) : null;
  const candidates = [];
  for (const s of sets) {
    const legIds = legendaryIdsOfSet(s.ids, shopData, ddragon);
    if (!legIds.length) continue;
    const overlapIds = legIds.filter(id => ownedSet.has(id));
    candidates.push({
      index: s.index,
      row: s.row,
      legIds,
      overlapIds,
      overlap: overlapIds.length,
      hasLastAdded: lastAdded && legIds.includes(lastAdded) ? 1 : 0,
      pickRate: Number(s.row?.pickRate) || 0,
      play: Number(s.row?.play) || 0,
    });
  }
  const matched = candidates.filter(c => c.overlap >= 1).sort((a, b) =>
    (b.overlap - a.overlap)
    || (b.hasLastAdded - a.hasLastAdded)
    || (b.pickRate - a.pickRate)
    || (b.play - a.play)
    || (a.index - b.index));
  const chosen = matched.length ? matched[0] : (candidates[0] || null);
  const reason = !chosen ? 'empty' : (matched.length ? (chosen.overlap >= 1 ? 'overlap' : 'fallback') : 'first-set');
  return { chosen: chosen ? { ...chosen, reason: chosen.reason || reason } : null, candidates, matched, lastAddedBigId: lastAdded, ownedBigIds: ownedList };
}

/** 目标大件扣除已拥有直接组件（按数量逐一抵扣，重复组件按件数扣）后的剩余合成价。 */
export function remainingBigCost(targetId, ownedCountsInput, shopData, ddragon) {
  const catalog = buildItemCatalog(shopData, ddragon);
  const tid = String(targetId ?? '');
  const t = catalog.meta.get(tid);
  if (!t) return { price: 0, ownedValue: 0, remaining: 0, missing: [] };
  const stock = new Map();
  if (ownedCountsInput instanceof Map) {
    for (const [k, v] of ownedCountsInput) stock.set(String(k), Math.max(0, Math.floor(Number(v) || 0)));
  } else {
    for (const [k, v] of normalizeOwned(ownedCountsInput).counts) stock.set(k, v);
  }
  stock.set(tid, 0); // 目标大件本身不抵扣自己（已在未出列表里）
  let ownedValue = 0;
  const missing = [];
  for (const compIdRaw of t.from) {
    const cid = String(compIdRaw);
    const cm = catalog.meta.get(cid);
    if (!cm) continue;
    const have = stock.get(cid) || 0;
    if (have > 0) {
      stock.set(cid, have - 1);
      ownedValue += cm.gold;
    } else {
      missing.push({ id: cid, name: cm.name, price: cm.gold, icon: ITEM_ICON(cid) });
    }
  }
  return { price: t.gold, ownedValue, remaining: Math.max(0, t.gold - ownedValue), missing };
}

/**
 * 计算某次快照的大件推荐模型。
 * - state（可选对象）：跨快照保存 { prevBigKey, prevBigIds, lockedAnchorIndex, lastAddedBigId }，
 *   只有非鞋大件集合变化（bigKey 不同）才重选锚定套；不传 state 时每次按当前装备无状态选最优锚定（也可传 lockedAnchorIndex 显式锁定）。
 */
export function computeBigItemModel({
  gold = 0,
  owned = [],
  coreSets = [],
  shopData,
  ddragon,
  state = null,
  lockedAnchorIndex,
  lastAddedBigId,
} = {}) {
  const catalog = buildItemCatalog(shopData, ddragon);
  const { counts } = normalizeOwned(owned);
  const bigSlots = [];
  for (const [id, n] of counts) {
    if (!catalog.nonBootLegendaryIds.has(id)) continue;
    for (let i = 0; i < n; i++) bigSlots.push(id);
  }
  const bigKey = bigSlots.slice().sort().join(',');
  const bigCount = bigSlots.length;
  const ownedBigIds = [...new Set(bigSlots)];
  const ownedBigSet = new Set(ownedBigIds);

  const hasExplicitLock = lockedAnchorIndex !== undefined && lockedAnchorIndex !== null && Number.isFinite(Number(lockedAnchorIndex));
  let effectiveLock = hasExplicitLock ? Number(lockedAnchorIndex) : null;
  let effectiveLastAdded = lastAddedBigId !== undefined ? (lastAddedBigId != null ? String(lastAddedBigId) : null) : null;
  let reselected = true;

  if (!hasExplicitLock && state && typeof state === 'object') {
    const prevKey = state.prevBigKey;
    reselected = prevKey !== bigKey;
    if (reselected) {
      effectiveLock = null;
      const prevIds = Array.isArray(state.prevBigIds) ? state.prevBigIds.map(String) : [];
      const prevSet = new Set(prevIds);
      const added = ownedBigIds.filter(id => !prevSet.has(id));
      const prevLast = state.lastAddedBigId != null && ownedBigSet.has(String(state.lastAddedBigId)) ? String(state.lastAddedBigId) : null;
      effectiveLastAdded = added[0] || prevLast || (ownedBigIds.length ? ownedBigIds[ownedBigIds.length - 1] : null);
    } else {
      effectiveLock = Number.isInteger(state.lockedAnchorIndex) ? state.lockedAnchorIndex : null;
      effectiveLastAdded = state.lastAddedBigId != null && ownedBigSet.has(String(state.lastAddedBigId)) ? String(state.lastAddedBigId) : null;
    }
  } else if (!hasExplicitLock && effectiveLastAdded == null && ownedBigIds.length) {
    effectiveLastAdded = ownedBigIds[ownedBigIds.length - 1];
  }

  const picked = chooseAnchorSet(coreSets, ownedBigIds, effectiveLastAdded, shopData, ddragon);
  let anchor = picked.chosen;
  let lockedUsed = false;
  if (effectiveLock != null) {
    const found = picked.candidates.find(c => c.index === effectiveLock && c.legIds.length > 0);
    if (found) { anchor = { ...found, reason: 'locked' }; lockedUsed = true; }
  }

  if (state && typeof state === 'object' && !hasExplicitLock) {
    state.prevBigKey = bigKey;
    state.prevBigIds = ownedBigIds.slice();
    state.lockedAnchorIndex = anchor ? anchor.index : null;
    state.lastAddedBigId = effectiveLastAdded;
  }

  const anchorLegIds = anchor ? anchor.legIds : [];
  const anchorIndex = anchor ? anchor.index : -1;
  const remainingIds = anchorLegIds.filter(id => !(counts.get(id) > 0));
  // 关闭条件：非鞋大件总数 ≥ 3，或当前锚定套 3 件大件全部拥有（remaining 为 0 且非空路线）
  const complete = bigCount >= 3 || (anchorLegIds.length > 0 && remainingIds.length === 0);
  const available = anchorLegIds.length > 0;

  const buildPath = remainingIds.map(id => {
    const m = catalog.meta.get(id);
    return { id, name: m?.name || id, price: m?.gold || 0, icon: ITEM_ICON(id), owned: false };
  });

  let nextView = null;
  let target = null;
  if (!complete && remainingIds.length > 0) {
    const tid = remainingIds[0];
    const m = catalog.meta.get(tid);
    const rem = remainingBigCost(tid, counts, shopData, ddragon);
    const currentGold = wholeGold(gold);
    nextView = {
      item_id: tid,
      item_name: m?.name || tid,
      target_id: tid,
      target_name: m?.name || tid,
      icon: ITEM_ICON(tid),
      is_completed_item: true,
      price: m?.gold || 0,
      remaining_cost: rem.remaining,
      owned_value: rem.ownedValue,
      gold_needed: Math.max(0, rem.remaining - currentGold),
    };
    target = { id: tid, name: m?.name || tid, icon: ITEM_ICON(tid), price: m?.gold || 0, remaining: rem.remaining, targetRemaining: rem.remaining, ownedValue: rem.ownedValue, missing: rem.missing };
  }

  return {
    gold: wholeGold(gold),
    bigCount,
    bigSlots,
    bigKey,
    ownedBigIds,
    bigChanged: reselected,
    reselected,
    available,
    complete,
    routeEmpty: !anchorLegIds.length,
    anchor: anchor ? {
      index: anchorIndex,
      ids: anchorLegIds.slice(),
      remainingIds: remainingIds.slice(),
      overlap: anchor.overlap,
      overlapIds: anchor.overlapIds.slice(),
      matchedCount: picked.matched.length,
      candidateCount: picked.candidates.length,
      locked: lockedUsed,
      reason: lockedUsed ? 'locked' : anchor.reason,
      hasLastAdded: anchor.hasLastAdded,
    } : null,
    lastAddedBigId: effectiveLastAdded,
    build_path: buildPath,
    next_recommended_buy: nextView,
    target,
  };
}
