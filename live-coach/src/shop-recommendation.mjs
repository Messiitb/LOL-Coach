/**
 * OP.GG 商店大件推荐（纯函数，不访问网络/不读写文件）。
 * - 用已出非鞋大件在 OP.GG 全量 15 套核心路线（core_items）里匹配锚定套；
 * - 只显示未出大件成装（build_path 只放未出大件，不含已拥有 ✔/○、不含小件组件）；
 * - 撤销属性权重与敌方护甲提权改序：严格按锚定套内 OP.GG 原顺序；
 * - 下一件购买只推大件成装（按已买直接组件抵扣后差额计剩余合成价）。
 * 保留 itemArmorValue / estimateEnemyArmor 导出供数据诊断使用（不参与推荐改序）。
 */
import { computeBigItemModel } from './big-item-route.mjs';

const ITEM_ICON = id => (id ? `/assets/build-icons/items/${id}.png` : '');
const wholeGold = value => Math.max(0, Math.floor(Number(value) || 0));
const round1 = value => Math.round(value * 10) / 10;
const pct = value => `${Math.round((Number(value) || 0) * 100)}%`;
const HIGH_ARMOR = 110;

function parseArmorFromText(text) {
  const plain = String(text ?? '').replace(/<[^>]+>/g, ' ');
  const m = plain.match(/(\d+)\s*护甲(?!穿透)/);
  return m ? Math.max(0, Number(m[1]) || 0) : 0;
}

/** 单件装备的护甲值：优先 Data Dragon 结构化 stats，其次本地 shop.json 描述解析。 */
export function itemArmorValue(itemId, ddragon, shopData) {
  const id = String(itemId ?? '');
  if (!id) return 0;
  const dd = ddragon?.items?.[id];
  if (dd?.stats) {
    const flat = Number(dd.stats.FlatArmorMod);
    if (Number.isFinite(flat) && flat > 0) return flat;
    if (flat === 0 && Number.isFinite(flat)) return 0;
  }
  return parseArmorFromText(shopData?.items?.[id]?.description ?? dd?.description ?? '');
}

/**
 * 估算敌方护甲。enemyPlayers: [{championId, name, level, items:[{id,count}]}]。
 * 返回 {estimated, basis, knownCount, average, max, highCount, armorPressure, boost, enemies}。
 */
export function estimateEnemyArmor(enemyPlayers = [], { ddragon, shopData } = {}) {
  const rows = [];
  const ddChamps = ddragon?.champions ?? {};
  const hasChampionStats = Object.keys(ddChamps).length > 0;
  for (const p of Array.isArray(enemyPlayers) ? enemyPlayers : []) {
    const champ = ddChamps[String(p?.championId ?? '')] ?? null;
    const level = Math.max(1, Math.min(18, Math.round(Number(p?.level) || 1)));
    const baseArmor = champ ? Math.max(0, Number(champ.armor) || 0) + Math.max(0, Number(champ.armorPerLevel) || 0) * (level - 1) : 0;
    let itemArmor = 0;
    const armorItems = [];
    for (const it of Array.isArray(p?.items) ? p.items : []) {
      const value = itemArmorValue(it?.id ?? it?.itemID, ddragon, shopData);
      if (value > 0) {
        const count = Math.max(1, Math.floor(Number(it?.count) || 1));
        itemArmor += value * count;
        armorItems.push(String(it?.id ?? it?.itemID));
      }
    }
    const known = Boolean(champ) || itemArmor > 0;
    rows.push({
      championId: p?.championId ?? null, name: String(p?.name ?? ''), level,
      armor: known ? Math.round(baseArmor + itemArmor) : null,
      baseArmor: champ ? Math.round(baseArmor) : null,
      itemArmor: Math.round(itemArmor), armorItems, known,
    });
  }
  const knownRows = rows.filter(r => r.known && Number.isFinite(r.armor));
  const knownCount = knownRows.length;
  const average = knownCount ? Math.round(knownRows.reduce((sum, r) => sum + r.armor, 0) / knownCount) : 0;
  const max = knownCount ? Math.max(...knownRows.map(r => r.armor)) : 0;
  const highCount = knownRows.filter(r => r.armor >= HIGH_ARMOR).length;
  const armorPressure = knownCount >= 2 && (average >= 90 || max >= 140);
  const boost = armorPressure
    ? round1(Math.min(1, Math.max(0, (average - 80) / 60)) * 30 + (max >= 140 ? 10 : 0) + (highCount >= 2 ? 8 : 0))
    : 0;
  return {
    estimated: knownCount > 0,
    basis: hasChampionStats ? 'ddragon' : (knownCount ? 'shop-description' : 'none'),
    knownCount, average, max, highCount, armorPressure, boost, enemies: rows,
  };
}

function isArmorPenItem(itemId, shopData, ddragon) {
  const id = String(itemId ?? '');
  const meta = shopData?.items?.[id] ?? ddragon?.items?.[id] ?? {};
  const tags = Array.isArray(meta.tags) ? meta.tags : [];
  if (tags.includes('ArmorPenetration')) return true;
  if (/护甲穿透/.test(String(meta.description ?? ''))) return true;
  const st = meta.stats ?? {};
  return ['PercentArmorPenetrationMod', 'FlatArmorPenetrationMod', 'ArmorPenetrationMod'].some(k => Number(st[k]) > 0);
}

function isCompletedItem(itemId, shopData, ddragon) {
  const id = String(itemId ?? '');
  const meta = shopData?.items?.[id] ?? ddragon?.items?.[id] ?? {};
  const from = Array.isArray(meta.from) ? meta.from : [];
  const gold = wholeGold(meta.gold);
  return from.length > 0 && gold >= 2200;
}

function buildCandidates(opgg, shopData) {
  const out = new Map();
  const add = (itemId, patch) => {
    const id = String(itemId ?? '');
    if (!id) return;
    const prev = out.get(id);
    if (!prev || patch.score > prev.score) out.set(id, { ...(prev ?? {}), ...patch, itemId: id });
  };
  const rows = Array.isArray(opgg?.core) ? opgg.core : [];
  rows.forEach((row, rowIdx) => {
    const pickRate = Number(row?.pickRate) || 0;
    (row?.ids ?? []).forEach((rawId, itemIdx) => {
      add(rawId, {
        category: 'core', rowIdx, itemIdx, pickRate, play: Number(row?.play) || 0,
        baseScore: 100 - rowIdx * 24 - itemIdx * 3 + pickRate * 10,
        baseReason: `OP.GG 核心路线第 ${rowIdx + 1} 套 · 选取率 ${pct(pickRate)}`,
      });
    });
  });
  (Array.isArray(opgg?.last) ? opgg.last : []).forEach((row, rowIdx) => {
    const pickRate = Number(row?.pickRate) || 0;
    (row?.ids ?? []).forEach((rawId, itemIdx) => {
      add(rawId, {
        category: 'last', rowIdx, itemIdx, pickRate, play: Number(row?.play) || 0,
        baseScore: 40 - rowIdx * 2.5 - itemIdx * 0.5 + pickRate * 10,
        baseReason: `OP.GG 后续装 · 选取率 ${pct(pickRate)}`,
      });
    });
  });
  const bootIds = new Set();
  (Array.isArray(opgg?.boots) ? opgg.boots : []).forEach((row, rowIdx) => {
    (row?.ids ?? []).forEach((rawId, itemIdx) => {
      const id = String(rawId ?? '');
      if (!id) return;
      bootIds.add(id);
      add(id, {
        category: 'boots', rowIdx, itemIdx, pickRate: Number(row?.pickRate) || 0, play: Number(row?.play) || 0,
        baseScore: 20 - rowIdx * 2 - itemIdx * 0.5, baseReason: `OP.GG 鞋子 · 选取率 ${pct(row?.pickRate)}`,
      });
    });
  });
  return { candidates: out, bootIds };
}

/**
 * 用 OP.GG 全量核心套装生成「只含未出大件」的商店推荐。
 * options: { opggEntry, ddragon, championName, state?, lockedAnchorIndex?, lastAddedBigId? }
 */
export function buildShopAdviceWithOpgg(own, rec, shopData, options = {}) {
  const entry = options?.opggEntry;
  const build = entry?.build;
  if (!entry || !build || !Array.isArray(build.core) || !build.core.length) return null;
  const championName = String(options?.championName ?? rec?.champion?.name ?? rec?.championName ?? '');
  const st = (options?.state && typeof options.state === 'object') ? options.state : null;
  if (st) {
    const fetchedAt = Number(entry.fetchedAt) || 0;
    const dataUpdated = st.opggFetchedAt !== undefined && Number(st.opggFetchedAt) !== fetchedAt;
    st.opggFetchedAt = fetchedAt;
    // 后台节流联网刷新拿到新数据时：若此前锁的是「0 重叠兜底首套」，允许重选一次匹配已出大件；
    // 已经按重叠锁定的路线保持稳定，不随后台刷新改序。
    if (dataUpdated && st.lockedOverlap === 0) st.prevBigKey = null;
  }

  const model = computeBigItemModel({
    gold: own?.gold,
    owned: own?.items ?? [],
    coreSets: build.core,
    shopData,
    ddragon: options?.ddragon,
    state: st,
    lockedAnchorIndex: options?.lockedAnchorIndex,
    lastAddedBigId: options?.lastAddedBigId,
  });

  // OP.GG core 里没有任何本机可识别的非鞋大件成装（如版本不符全是未知 id）→ 回退本地静态路线。
  const anyKnownBig = build.core.some(row => {
    const ids = Array.isArray(row?.ids) ? row.ids : (Array.isArray(row) ? row : []);
    return ids.some(id => shopData?.items?.[String(id)] || options?.ddragon?.items?.[String(id)]);
  }) && model.anchor && model.anchor.ids.length > 0;
  if (!anyKnownBig) return null;

  if (st) st.lockedOverlap = model.anchor ? model.anchor.overlap : 0;

  const retrievedAt = Number.isFinite(entry.fetchedAt) ? new Date(entry.fetchedAt) : null;
  let note = '只显示未出大件成装：按已出大件在 OP.GG 15 套核心路线里匹配包含它们的路线，套内保持原顺序（不做属性权重改序）。';
  if (!model.available) note = '该英雄暂无推荐出装路线。';
  else if (model.complete) note = model.bigCount >= 3 ? '已出 3 件非鞋大件成装，装备推荐关闭。' : '当前匹配路线的 3 件大件已全部出完，装备推荐关闭。';

  return {
    available: model.available,
    championName,
    currentGold: model.gold,
    build_path: model.build_path,
    next_recommended_buy: model.next_recommended_buy,
    target: model.target,
    complete: model.complete,
    routeEmpty: model.routeEmpty,
    routeMode: 'big-only',
    note,
    anchor: model.anchor,
    lastAddedBigId: model.lastAddedBigId != null ? String(model.lastAddedBigId) : null,
    bigCount: model.bigCount,
    bigKey: model.bigKey,
    _reselected: Boolean(model.reselected),
    source: {
      provider: 'opgg', region: entry.region || build.region || 'global', tier: entry.tier || build.tier || 'emerald_plus',
      version: entry.version || build.version || '', fetchedAt: retrievedAt ? retrievedAt.toISOString() : null,
      cache: entry.source || 'cache', stale: Boolean(entry.stale), error: entry.error || '',
    },
  };
}
