/**
 * 装备进度推荐（Item Progression Guide）。
 * 逻辑移植自 LoL-desktop-overlay（https://github.com/Natewa101/LoL-desktop-overlay）的
 * `compute_item_progression`：按「核心路线清单 → 下一件购买」输出，不再做局势/对线评分。
 * 数据边界：只使用官方只读接口给出的自身装备与未花金币；价格与合成组件取本地公开资料。
 */
const ITEM_ICON = id => (id ? `/assets/build-icons/items/${id}.png` : '');
const wholeGold = value => Math.max(0, Math.floor(Number(value) || 0));

function normalizeItemList(list) {
  const counts = new Map();
  for (const entry of Array.isArray(list) ? list : []) {
    const id = String(typeof entry === 'string' || typeof entry === 'number' ? entry : entry?.id ?? entry?.itemId ?? '');
    if (!id) continue;
    const count = Math.max(1, Math.floor(Number(entry?.count) || 1));
    counts.set(id, (counts.get(id) ?? 0) + count);
  }
  return counts;
}

/** 从 loadout 推荐（原始或 compact）里取核心路线三件装。 */
export function coreRouteOf(rec) {
  const build = rec?.build;
  const raw = Array.isArray(build?.core) ? build.core : Array.isArray(build?.core?.items) ? build.core.items : Array.isArray(build?.coreItems) ? build.coreItems : [];
  return raw
    .map(x => (typeof x === 'string' || typeof x === 'number' ? { id: String(x) } : x))
    .filter(x => x && x.id != null && String(x.id) !== '')
    .map(x => ({ id: String(x.id), name: String(x.name ?? ''), gold: wholeGold(x.gold) }));
}

/**
 * 核心算法（与 LoL-desktop-overlay 的 compute_item_progression 同序）：
 * 1) build_path = 核心路线每件的拥有状态；2) 找到第一件未拥有的核心装；
 * 3) 用已拥有组件抵扣它的合成价；4) 够钱 → 推荐整件合成；不够 → 在还缺的组件里
 *    优先推荐现在买得起的最高价组件，否则推荐最便宜组件并给出还差多少金币。
 */
export function computeItemProgression({ route, items, owned, gold }) {
  const counts = owned instanceof Map ? owned : normalizeItemList(owned);
  const currentGold = wholeGold(gold);
  const catalog = items && typeof items === 'object' ? items : {};
  const core = (Array.isArray(route) ? route : []).map(entry => {
    const id = String(entry?.id ?? '');
    const meta = catalog[id] ?? null;
    return {
      id,
      name: entry?.name || meta?.name || '',
      price: wholeGold(entry?.gold || meta?.gold),
      from: Array.isArray(meta?.from) ? meta.from.map(String) : [],
      valid: Boolean(id),
    };
  }).filter(x => x.valid);

  const buildPath = core.map(it => ({
    id: it.id, name: it.name, owned: (counts.get(it.id) ?? 0) > 0, icon: ITEM_ICON(it.id), price: it.price,
  }));
  const target = core.find(it => (counts.get(it.id) ?? 0) === 0) ?? null;
  if (!target) return { build_path: buildPath, next_recommended_buy: null, target: null, complete: core.length > 0 };

  // 与参考实现一致：只按目标装的「直接组件」计价/找缺失件，组件重复时按拥有数量逐一抵扣。
  const used = new Map();
  let ownedValue = 0;
  const missing = [];
  for (const compId of target.from) {
    const compMeta = catalog[compId];
    if (!compMeta) continue;
    const have = counts.get(compId) ?? 0;
    const alreadyUsed = used.get(compId) ?? 0;
    if (have > alreadyUsed) {
      used.set(compId, alreadyUsed + 1);
      ownedValue += wholeGold(compMeta.gold);
    } else {
      missing.push({ id: compId, name: String(compMeta.name ?? ''), price: wholeGold(compMeta.gold), icon: ITEM_ICON(compId) });
    }
  }
  const remainingCost = Math.max(0, target.price - ownedValue);
  let nextBuy = null;
  if (currentGold >= remainingCost) {
    nextBuy = { item_id: target.id, item_name: target.name, gold_needed: 0, is_completed_item: true };
  } else if (!missing.length) {
    // 组件齐了但只差合成费：仍指向整件核心装。
    nextBuy = { item_id: target.id, item_name: target.name, gold_needed: Math.max(0, remainingCost - currentGold), is_completed_item: true };
  } else {
    const affordable = missing.filter(c => currentGold >= c.price);
    let pick;
    if (affordable.length) {
      pick = affordable.reduce((best, c) => (c.price > best.price ? c : best), affordable[0]);
    } else {
      pick = missing.reduce((best, c) => (c.price < best.price ? c : best), missing[0]);
    }
    nextBuy = {
      item_id: pick.id, item_name: pick.name,
      gold_needed: affordable.length ? 0 : Math.max(0, pick.price - currentGold),
      is_completed_item: false,
    };
  }
  return {
    build_path: buildPath,
    next_recommended_buy: nextBuy,
    target: { id: target.id, name: target.name, icon: ITEM_ICON(target.id), price: target.price, remaining: remainingCost, ownedValue, missing, targetRemaining: remainingCost },
    complete: false,
  };
}

/**
 * 局内快照入口：own = { gold, items:[{id,count}] }，rec = 玩家选中的出装路线（compactRec 或 loadout 原始推荐），
 * shopData = { items }（public/assets/data/shop.json）。
 */
export function buildItemProgression(own, rec, shopData) {
  const championName = String(rec?.championName ?? rec?.champion?.name ?? '');
  const route = coreRouteOf(rec);
  const gold = wholeGold(own?.gold);
  const items = shopData?.items ?? {};
  if (!route.length) {
    return {
      available: false, championName, currentGold: gold, build_path: [], next_recommended_buy: null,
      target: null, complete: false, routeEmpty: true,
      note: '该英雄暂无推荐出装路线。',
    };
  }
  const computed = computeItemProgression({ route, items, owned: own?.items ?? [], gold });
  const next = computed.next_recommended_buy;
  const t = computed.target;
  const nextView = next ? {
    ...next,
    icon: ITEM_ICON(next.item_id),
    price: next.is_completed_item && t ? t.price : wholeGold(items[next.item_id]?.gold),
    target_id: t?.id ?? next.item_id, target_name: t?.name ?? next.item_name,
    target_icon: ITEM_ICON(t?.id ?? next.item_id),
  } : null;
  let note = '按 LoL-desktop-overlay 的 Item Progression 逻辑：先看核心路线，再按未花金币与已拥有组件推荐下一件购买。';
  if (computed.complete) note = '核心出装已完成；下一件购买以当前对局与客户端商店为准。';
  else if (computed.routeEmpty === false && computed.build_path.length === 0) note = '该英雄暂无推荐出装路线。';
  else if (nextView && nextView.is_completed_item && nextView.gold_needed <= 0) note = `现在够钱合成「${nextView.item_name}」，兵线允许时就回城把它变成装备。`;
  else if (nextView && !nextView.is_completed_item && nextView.gold_needed <= 0) note = `现在够钱买下组件「${nextView.item_name}」；下一件成装是「${t?.name ?? ''}」。`;
  return {
    available: true, championName, currentGold: gold,
    build_path: computed.build_path, next_recommended_buy: nextView,
    target: t, complete: computed.complete, note,
  };
}
