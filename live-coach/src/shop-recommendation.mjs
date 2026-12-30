/**
 * OP.GG 装备推荐 + 敌方护甲局势修正（纯函数，不访问网络/不读写文件）。
 * 排序只在 OP.GG 返回的候选池（核心路线各方案 + 后续装）内调整：不新增 OP.GG 没有的装备。
 * 下一件购买复用 item-progression.mjs 的 computeItemProgression（已拥有组件抵扣 / 够钱整件 / 不够钱组件）。
 * 敌方护甲为「按英雄等级基础护甲 + 可见装备护甲」的保守估算（Live Client Data 不提供敌方实时护甲面板）。
 */
import { computeItemProgression } from './item-progression.mjs';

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
 * 用 OP.GG 出装 + 敌方护甲局势生成商店推荐（兼容 buildItemProgression 的输出字段）。
 * options: { opggEntry, enemies:[{championId,name,level,items:[{id,count}]}], ddragon, championName }
 */
export function buildShopAdviceWithOpgg(own, rec, shopData, options = {}) {
  const entry = options?.opggEntry;
  const build = entry?.build;
  if (!build || !Array.isArray(build.core) || !build.core.length) return null;
  const championName = String(options?.championName ?? rec?.championName ?? '');
  const gold = wholeGold(own?.gold);
  const items = shopData?.items ?? {};
  const ownedCounts = new Map();
  for (const it of Array.isArray(own?.items) ? own.items : []) {
    const id = String(typeof it === 'string' || typeof it === 'number' ? it : it?.id ?? it?.itemID ?? '');
    if (!id) continue;
    ownedCounts.set(id, (ownedCounts.get(id) ?? 0) + Math.max(1, Math.floor(Number(it?.count) || 1)));
  }
  const estimate = estimateEnemyArmor(options?.enemies ?? [], { ddragon: options?.ddragon, shopData });
  const boost = estimate.armorPressure ? estimate.boost : 0;

  const { candidates, bootIds } = buildCandidates(build, shopData);
  // 丢弃本机 shop.json 与 Data Dragon 都查不到元数据的未知装备 id，避免推荐出无名称无价格的幽灵装备。
  for (const [id, c] of [...candidates]) {
    if (!items[c.itemId] && !options?.ddragon?.items?.[c.itemId]) candidates.delete(id);
  }
  // OP.GG 首选核心路线若全部不可用（版本不一致/数据缺失），交给调用方回退本地 Item Progression。
  if (![...candidates.values()].some(c => c.category === 'core')) return null;
  for (const c of candidates.values()) {
    const meta = items[c.itemId] ?? {};
    const metaDd = options?.ddragon?.items?.[c.itemId] ?? {};
    c.itemName = String(meta.name ?? metaDd.name ?? c.itemId);
    c.icon = ITEM_ICON(c.itemId);
    c.gold = wholeGold(meta.gold ?? metaDd.gold);
    c.owned = (ownedCounts.get(c.itemId) ?? 0) > 0;
    c.pen = isArmorPenItem(c.itemId, shopData, options?.ddragon);
    c.promoted = false;
    c.score = c.baseScore;
    c.reason = c.baseReason;
    if (boost > 0 && c.pen && isCompletedItem(c.itemId, shopData, options?.ddragon)) {
      c.score = round1(c.baseScore + boost);
      c.promoted = true;
      c.reason = `敌方护甲估算均值 ${estimate.average}（最高 ${estimate.max}），提权护甲穿透装`;
    }
  }
  const candidateList = [...candidates.values()];
  const byScore = (a, b) => (b.score - a.score)
    || ((a.category === 'core' ? 0 : 1) - (b.category === 'core' ? 0 : 1))
    || (a.rowIdx - b.rowIdx) || (a.itemIdx - b.itemIdx);
  // 路线只在 OP.GG 的核心路线与后续装里选，排除鞋子与已购买装备不占位（已拥有的由 computeItemProgression 标 ✔）。
  const routeCandidates = candidateList
    .filter(c => !bootIds.has(c.itemId) && c.category !== 'boots')
    .sort(byScore)
    .slice(0, 3);
  const route = routeCandidates.map(c => ({ id: c.itemId, name: items[c.itemId]?.name ?? c.itemName, gold: wholeGold(items[c.itemId]?.gold ?? c.gold) }));
  if (!route.length) return null;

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

  let note = '';
  if (computed.complete) note = '核心出装已完成；下一件购买以当前对局与客户端商店为准。';
  else if (nextView && nextView.is_completed_item && nextView.gold_needed <= 0) note = `现在够钱合成「${nextView.item_name}」，兵线允许时就回城把它变成装备。`;
  else if (nextView && !nextView.is_completed_item && nextView.gold_needed <= 0) note = `现在够钱买下组件「${nextView.item_name}」；下一件成装是「${t?.name ?? ''}」。`;
  else if (nextView) note = `下一件目标「${t?.name ?? ''}」：按 OP.GG 核心路线与当前金币推进。`;
  else note = '按 OP.GG 核心路线推进。';

  const promoted = routeCandidates.filter(c => c.promoted).map(c => c.itemName);
  const situation = {
    estimated: estimate.estimated, basis: estimate.basis,
    averageArmor: estimate.average, maxArmor: estimate.max,
    knownCount: estimate.knownCount, highArmorCount: estimate.highCount,
    armorPressure: estimate.armorPressure, boost: estimate.boost,
    promoted, enemies: estimate.enemies,
  };
  if (estimate.estimated && estimate.knownCount > 0) {
    if (estimate.armorPressure) note += ` 敌方护甲估算：均值 ${estimate.average} / 最高 ${estimate.max}（${estimate.knownCount} 人，按等级与可见装备估算）${promoted.length ? `，已将 ${promoted.join('、')} 提前。` : '，但 OP.GG 候选池里没有可提前的护甲穿透成装。'}`;
    else note += ` 敌方护甲估算：均值 ${estimate.average} / 最高 ${estimate.max}（${estimate.knownCount} 人）；暂未触发护甲穿透提前。`;
  }
  const retrievedAt = Number.isFinite(entry.fetchedAt) ? new Date(entry.fetchedAt) : null;
  const timeText = retrievedAt ? `${String(retrievedAt.getMonth() + 1).padStart(2, '0')}-${String(retrievedAt.getDate()).padStart(2, '0')} ${String(retrievedAt.getHours()).padStart(2, '0')}:${String(retrievedAt.getMinutes()).padStart(2, '0')}` : '';
  const cacheLabel = entry.source === 'network' ? '实时拉取' : entry.source === 'stale' ? '旧缓存（OP.GG 暂不可用）' : '本地缓存';
  note += ` 数据源：OP.GG ${entry.region || 'global'}/${entry.tier || 'emerald_plus'} v${entry.version || '?'}（${cacheLabel}${timeText ? `，抓取于 ${timeText}` : ''}）。`;

  const ranked = candidateList
    .filter(c => !c.owned && c.category !== 'boots')
    .sort(byScore)
    .slice(0, 12)
    .map((c, idx) => ({
      rank: idx + 1, itemId: c.itemId, itemName: c.itemName, icon: c.icon, gold: c.gold,
      category: c.category, score: round1(c.score), pickRate: Number(c.pickRate) || 0,
      promoted: Boolean(c.promoted), reason: c.reason,
    }));

  return {
    available: true, championName, currentGold: gold,
    build_path: computed.build_path,
    next_recommended_buy: nextView,
    target: t,
    complete: computed.complete,
    routeEmpty: false,
    note,
    source: {
      provider: 'opgg', region: entry.region || 'global', tier: entry.tier || 'emerald_plus',
      version: entry.version || '', fetchedAt: retrievedAt ? retrievedAt.toISOString() : null,
      cache: entry.source || 'cache', stale: Boolean(entry.stale), error: entry.error || '',
    },
    situation,
    ranked,
  };
}
