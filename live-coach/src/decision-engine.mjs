/**
 * 局内“现在做什么”和商店购买推演。
 * 只消费 Live Client Data 的公开字段、本地版本资料和玩家自己点按的计时；
 * 不读取游戏内存、不识别技能动画，也不把估算倒计时称作官方真实冷却。
 */
import { LANE_LABELS } from './bp-lanes.mjs';

const iconOf = id => id ? `/assets/build-icons/items/${id}.png` : '';
const wholeGold = value => Math.max(0, Math.floor(Number(value) || 0));

function remainingRecipe(id, counts, items) {
  id = String(id);
  const item = items[id];
  if (!item) return null;
  if ((counts.get(id) ?? 0) > 0) {
    counts.set(id, counts.get(id) - 1);
    return { id, name: item.name, icon: iconOf(id), price: wholeGold(item.gold), remain: 0, owned: true, children: [], parts: [] };
  }
  const children = (item.from ?? []).map(child => remainingRecipe(child, counts, items)).filter(Boolean);
  const base = children.length ? wholeGold(item.base) : wholeGold(item.gold);
  const remain = base + children.reduce((sum, child) => sum + child.remain, 0);
  const parts = [];
  for (const child of children) {
    if (child.owned) continue;
    if (child.children.length) parts.push(...child.parts);
    else parts.push({ id: child.id, name: child.name, icon: child.icon, price: child.price });
  }
  return { id, name: item.name, icon: iconOf(id), price: wholeGold(item.gold), remain, owned: false, children, parts, base };
}

function purchaseEntry(raw, counts, items, gold, extra = {}) {
  if (!raw?.id) return null;
  const tree = remainingRecipe(raw.id, new Map(counts), items);
  if (!tree) return null;
  // 同一配方里重复的低价组件只列一次，并标出数量；实际扣金仍按完整配方计算。
  const uniqueParts = [];
  for (const p of tree.parts) {
    const found = uniqueParts.find(x => x.id === p.id);
    if (found) found.need += 1; else uniqueParts.push({ ...p, need: 1 });
  }
  return {
    ...extra, id: String(raw.id), name: raw.name, icon: iconOf(raw.id),
    price: wholeGold(raw.gold ?? items[raw.id]?.gold ?? tree.price),
    remaining: tree.remain, canAfford: tree.remain <= gold && tree.remain >= 0,
    missingGold: Math.max(0, tree.remain - gold),
    fullPriceAffordable: tree.price <= gold,
    alreadyOwned: (counts.get(String(raw.id)) ?? 0) > 0 && tree.remain === 0,
    parts: uniqueParts,
    ownedInRecipe: tree.children.filter(c => c.owned).map(c => ({ id: c.id, name: c.name, icon: c.icon, price: c.price })),
    recipe: tree.children.map(c => ({ id: c.id, name: c.name, icon: c.icon, price: c.price, owned: c.owned, remain: c.remain })),
    baseCost: tree.children.length ? tree.base : 0,
    ...(extra.summary ? {} : {}),
  };
}

/* ---------- 出装推荐：按对线英雄、敌方阵容与当前未花金币，只给下一件 / 下下件成装大件 ---------- */

// 只推算成装大件：2000 金以上且不是任何装备子件的成装，加上成品鞋（基础草鞋 1001 不算）；散件和消耗品不推荐。
// 当前 16.24.1 商店资料里没有“大件作为其他大件组件”的情况。
const SHOP_MIN_BIG_GOLD = 2000;
const SHOP_BOOT_BASE_ID = '1001';
const SHOP_BOOT_MIN_GOLD = 800;
const SHOP_PHYSICAL_ROLES = ['射手', '战士', '刺客'];
const SHOP_DIVE_ROLES = ['刺客', '战士', '坦克'];
const SHOP_DIVE_TAGS = ['GAP_CLOSE', 'DASH', 'PULL'];
const SHOP_HEAL_TAGS = ['SUSTAIN'];
const SHOP_GW_ITEMS = new Set(['3033', '3165', '6609']);
const SHOP_ARMOR_PEN_ITEMS = new Set(['3036']);
const SHOP_BURST_DEFENSE_ITEMS = new Set(['3026', '6673', '3157']);
const SHOP_MAGIC_RESIST_ITEMS = new Set(['3156', '3091']);
const SHOP_ADAPT_ITEMS = {
  antiheal: { physical: '3033', magic: '3165' },
  tank: { physical: '3036', magic: '3135' },
  burst: { physical: '3026', magic: '3157' },
  magic: { physical: '3156', magic: '3156' },
};
const SHOP_CORE_FIT = [92, 86, 80, 74, 70];
// 偏离本局主流推荐出装后补入的通用射手备选池：只在已拥有非推荐成装大件时启用，基础分低于主流核心与阵容反制。
const SHOP_ALT_ITEMS = [
  { id: '3031', fit: 70, label: '通用射手备选 · 无尽之刃' },
  { id: '3046', fit: 66, label: '通用射手备选 · 幻影之舞' },
  { id: '3094', fit: 66, label: '通用射手备选 · 疾射火炮' },
  { id: '3087', fit: 68, label: '攻击特效备选 · 斯塔缇克电刃' },
  { id: '3153', fit: 68, label: '通用射手备选 · 破败王者之刃' },
  { id: '3124', fit: 66, label: '攻击特效备选 · 鬼索的狂暴之刃' },
  { id: '3302', fit: 70, label: '攻击特效备选 · 界弓' },
  { id: '6676', fit: 68, label: '通用射手备选 · 收集者' },
  { id: '3032', fit: 64, label: '通用射手备选 · 育恩塔尔荒野箭' },
  { id: '3095', fit: 64, label: '通用射手备选 · 岚切' },
  { id: '2512', fit: 62, label: '通用射手备选 · 猎魔人弩箭' },
  { id: '6675', fit: 62, label: '通用射手备选 · 纳沃利烁刃' },
  { id: '3508', fit: 64, label: '通用射手备选 · 夺萃之镰' },
  { id: '6672', fit: 68, label: '攻击特效备选 · 海妖杀手' },
  { id: '3091', fit: 64, label: '攻击特效备选 · 智慧末刃' },
  { id: '6673', fit: 66, label: '通用射手备选 · 不朽盾弓' },
  { id: '3072', fit: 64, label: '通用射手备选 · 饮血剑' },
];

function shopTraits(champ) {
  const roles = Array.isArray(champ?.roles) ? champ.roles : [];
  const tags = new Set();
  for (const ability of Array.isArray(champ?.abilities) ? champ.abilities : []) {
    for (const tag of Array.isArray(ability?.tags) ? ability.tags : []) tags.add(String(tag));
  }
  const hasRole = list => list.some(role => roles.includes(role));
  return {
    sustain: SHOP_HEAL_TAGS.some(tag => tags.has(tag)),
    assassin: roles.includes('刺客'),
    dive: hasRole(SHOP_DIVE_ROLES) && SHOP_DIVE_TAGS.some(tag => tags.has(tag)),
    burst: tags.has('BURST'),
    magic: roles.includes('法师'),
    tanky: roles.includes('坦克') || roles.includes('战士'),
    physical: hasRole(SHOP_PHYSICAL_ROLES),
  };
}

function shopProfile(champs) {
  const groups = { sustain: [], tanky: [], surge: [], magic: [], physical: [] };
  const seen = new Set();
  for (const champ of champs ?? []) {
    if (!champ?.name || seen.has(String(champ.id ?? champ.name))) continue;
    seen.add(String(champ.id ?? champ.name));
    const t = shopTraits(champ);
    if (t.sustain) groups.sustain.push(champ.name);
    if (t.tanky) groups.tanky.push(champ.name);
    if (t.assassin || t.burst || t.dive) groups.surge.push(champ.name);
    if (t.magic) groups.magic.push(champ.name);
    if (t.physical) groups.physical.push(champ.name);
  }
  return groups;
}

/** 对线英雄的特征会额外抬高对应反制大件的适配分（不改变“大件”范围）。 */
function shopLaneBonus(itemId, laneProfile) {
  let score = 0;
  const reasons = [];
  if (SHOP_GW_ITEMS.has(itemId) && laneProfile.sustain.length) {
    score += 12;
    reasons.push(`对线${laneProfile.sustain.join('、')}有回复，重伤压制`);
  }
  if (SHOP_ARMOR_PEN_ITEMS.has(itemId) && laneProfile.tanky.length) {
    score += 10;
    reasons.push(`对线${laneProfile.tanky.join('、')}偏肉，护甲穿透更划算`);
  }
  if (SHOP_BURST_DEFENSE_ITEMS.has(itemId) && laneProfile.surge.length) {
    score += 10;
    reasons.push(`对线${laneProfile.surge.join('、')}爆发/强开凶，先补保命装`);
  }
  if (SHOP_MAGIC_RESIST_ITEMS.has(itemId) && laneProfile.magic.length) {
    score += 12;
    reasons.push(`对线${laneProfile.magic.join('、')}是法术伤害，先补魔抗`);
  }
  return { score, reasons };
}

/** 金币对排序的影响：够钱立刻能成装最优先；差得少优先；离目标太远降权。 */
function shopGoldBonus(remaining, gold) {
  if (remaining <= gold) return 18;
  const gap = remaining - gold;
  if (gap <= 300) return 7;
  if (gap <= 700) return 2;
  if (gap >= 1400) return -5;
  return 0;
}

/**
 * 按“对线英雄 + 敌方阵容 + 当前未花金币 + 已有组件 + 已拥有成品”推算接下来两件成装大件。
 * situation 可带 { laneKey, laneSource, laneOpponents:[champion], enemies:[champion], ownChampion }；
 * 不传时退回只看主流核心/阵容反制与金币（对线视为未公开）。
 * 返回值包含 nextTarget / secondTarget（picks 最多 2 项）：第一件为下一件成装大件，第二件在未拥有任何鞋子时推荐成品鞋，
 * 已拥有鞋子（含草鞋）时顺延为按买完第一件后重算路线的下一件大件；另附 starter（出门装参考）。不再输出散件或额外建议清单。
 * 每次调用都基于当前已拥有装备重新计算候选池与同类堆叠惩罚，因此每买一件大件后路线和下一步推荐都会更新。
 */
export function buildShopAdvisor(own, rec, shop, situation = {}) {
  const items = shop?.items ?? {};
  const gold = wholeGold(own?.gold);
  const counts = new Map();
  for (const it of own?.items ?? []) {
    const id = String(it.id ?? ''); if (!items[id]) continue;
    counts.set(id, (counts.get(id) ?? 0) + Math.max(1, Number(it.count) || 1));
  }
  const laneKey = String(situation?.laneKey || '');
  const laneOpponents = Array.isArray(situation?.laneOpponents) ? situation.laneOpponents.filter(Boolean) : [];
  const laneNames = [...new Set(laneOpponents.map(c => c.name).filter(Boolean))];
  const laneProfile = shopProfile(laneOpponents);
  const laneSource = ['position', 'inferred', 'default', 'unknown'].includes(situation?.laneSource)
    ? situation.laneSource : (laneNames.length ? 'provided' : 'unknown');
  const laneKnown = laneNames.length > 0;
  const lane = {
    key: laneKey, label: LANE_LABELS[laneKey] || '', known: laneKnown, source: laneSource,
    names: laneNames,
    opponents: laneOpponents.map(c => ({ id: String(c.id ?? ''), name: c.name || '' })),
    traits: { sustain: laneProfile.sustain, tanky: laneProfile.tanky, surge: laneProfile.surge, magic: laneProfile.magic },
    note: laneKnown
      ? (laneSource === 'inferred' ? `对线英雄按职业推定：${laneNames.join('、')}` : `对线英雄：${laneNames.join('、')}`)
      : (laneKey
        ? `${LANE_LABELS[laneKey] || ''}位置已确认，但对线英雄未公开；对线加成未启用，只按敌方阵容与金币推算`
        : '我方位置未公开，对线英雄未知；对线加成未启用，只按敌方阵容与金币推算'),
  };
  if (!rec?.build) {
    return { available: false, gold, picks: [], nextTarget: null, secondTarget: null, lane, starter: { items: [], totalGold: 0, text: '' }, note: '这位英雄暂时没有可用的排位出装样本。' };
  }

  const componentIds = new Set();
  for (const [id, it] of Object.entries(items)) for (const child of it.from ?? []) componentIds.add(String(child));
  const isBootItem = it => {
    if (!it || it.purchasable === false) return false;
    const tags = (it.tags ?? []).map(String);
    return tags.includes('Boots') && String(it.id) !== SHOP_BOOT_BASE_ID && wholeGold(it.gold) >= SHOP_BOOT_MIN_GOLD;
  };
  const isBigItem = id => {
    const it = items[String(id)];
    if (!it || it.purchasable === false) return false;
    if (isBootItem(it)) return true;
    return wholeGold(it.gold) >= SHOP_MIN_BIG_GOLD && !componentIds.has(String(id));
  };
  const isBootId = id => isBootItem(items[String(id)]);

  const build = rec.build;
  const ownRoles = Array.isArray(situation?.ownChampion?.roles) ? situation.ownChampion.roles : [];
  const physicalCarry = ownRoles.length ? ownRoles.some(r => SHOP_PHYSICAL_ROLES.includes(r)) : true;
  const itemTags = id => new Set((items[String(id)]?.tags ?? []).map(String));
  const ownedBig = [];
  const ownedBoots = [];
  for (const [id, count] of counts) {
    if (!isBigItem(id)) continue;
    const it = items[id];
    const owned = { id, count, name: it.name || '', icon: iconOf(id), gold: wholeGold(it.gold), tags: itemTags(id) };
    if (isBootId(id)) ownedBoots.push(owned); else ownedBig.push(owned);
  }
  const ownedBasicBoots = counts.get(SHOP_BOOT_BASE_ID) ?? 0;
  // 只要已经拥有任意鞋子（含 300 金草鞋 1001），就不再推荐鞋子，第二件顺延为下一件推荐大件。
  const hasOwnedBoots = ownedBoots.length > 0 || ownedBasicBoots > 0;
  const slotCount = ownedBig.reduce((n, x) => n + x.count, 0) + ownedBoots.reduce((n, x) => n + x.count, 0) + (ownedBasicBoots > 0 ? 1 : 0);
  // 出门装参考：按样本里的出门装组合汇总数量与参考总价。
  const starterCounts = new Map();
  for (const raw of build.starter ?? []) {
    const id = String(raw?.id ?? '');
    const it = id ? items[id] : null;
    const name = raw?.name || it?.name || '';
    if (!id && !name) continue;
    const key = id || name;
    let entry = starterCounts.get(key);
    if (!entry) {
      entry = { id, name, icon: iconOf(id), gold: wholeGold(it?.gold ?? raw?.gold), count: 0 };
      starterCounts.set(key, entry);
    }
    entry.count += 1;
  }
  const starterItems = [...starterCounts.values()];
  const starter = {
    items: starterItems,
    totalGold: starterItems.reduce((sum, x) => sum + x.gold * x.count, 0),
    text: starterItems.map(x => `${x.name}${x.count > 1 ? ` ×${x.count}` : ''}`).join(' + '),
  };
  const candidates = new Map();
  const addCandidate = (rawId, { fit, source, sourceLabel, baseReason, label = '', priority = '' }) => {
    const id = String(rawId ?? '');
    if (!id || !isBigItem(id)) return;
    if (isBootId(id)) return; // 成品鞋单独进鞋类候选池，未拥有任何鞋子时才放在第二件推荐位
    if ((counts.get(id) ?? 0) > 0) return; // 已经是成品的推荐项不会重复推荐
    const item = items[id];
    const laneHit = shopLaneBonus(id, laneProfile);
    const totalFit = fit + laneHit.score;
    const reasons = [...laneHit.reasons];
    if (baseReason) reasons.push(baseReason);
    let entry = candidates.get(id);
    if (!entry) {
      entry = {
        id, name: item.name || '', icon: iconOf(id), price: wholeGold(item.gold),
        fit: totalFit, source, sourceLabel, label, priority, reasons: [],
      };
      candidates.set(id, entry);
    } else if (totalFit > entry.fit) {
      entry.fit = totalFit;
      entry.source = source; entry.sourceLabel = sourceLabel; entry.label = label; entry.priority = priority;
    }
    for (const reason of reasons) if (!entry.reasons.includes(reason)) entry.reasons.push(reason);
  };

  // 1) 主流核心：按原始件序给基础适配分，金币只在其上加减，不直接打乱核心路线。
  (build.core ?? []).forEach((raw, index) => {
    if (!raw?.id) return;
    const fit = index < SHOP_CORE_FIT.length ? SHOP_CORE_FIT[index] : 70 - (index - SHOP_CORE_FIT.length + 1) * 3;
    addCandidate(raw.id, { fit, source: 'core', sourceLabel: '主流核心', baseReason: `主流核心第 ${index + 1} 件` });
  });

  // 2) 敌方阵容反制（来自出装引擎的适应性装备）：高优先 +6。
  (build.adaptive ?? []).forEach(raw => {
    if (!raw?.id) return;
    const high = raw.priority === 'high';
    const label = String(raw.label ?? '').trim();
    addCandidate(raw.id, {
      fit: 68 + (high ? 6 : 0), source: 'adaptive', sourceLabel: '阵容反制',
      baseReason: label ? `敌方阵容应对 · ${label}` : '敌方阵容应对', label, priority: raw.priority ?? 'medium',
    });
  });

  // 3) 主流后续位：压缩推荐里只有名字/图标，按图标路径或名称回查商店 id。
  const resolveItemId = raw => {
    if (raw?.id && items[String(raw.id)]) return String(raw.id);
    const fromIcon = /\/items\/(\d+)\.png/.exec(String(raw?.icon ?? ''));
    if (fromIcon && items[fromIcon[1]]) return fromIcon[1];
    const found = Object.values(items).find(it => it.name === raw?.name);
    return found ? String(found.id) : '';
  };
  (build.followUps ?? []).forEach(raw => {
    const id = resolveItemId(raw);
    if (!id) return;
    const label = String(raw.label ?? '').trim();
    const rate = Number(raw.pickRate) || 0;
    addCandidate(id, {
      fit: 64, source: 'followUp', sourceLabel: '后续备选',
      baseReason: label ? `主流后续位（${label}${rate > 0 ? ` · 选用率 ${Math.round(rate * 100)}%` : ''}）` : '主流后续备选',
    });
  });

  // 4) 对线反制：即使全队阈值没触发对应局势件，对线英雄的回复/坦度/爆发/法系压力也会补进候选池。
  const laneTrigger = {
    antiheal: laneProfile.sustain.length > 0,
    tank: laneProfile.tanky.length > 0,
    burst: laneProfile.surge.length > 0,
    magic: laneProfile.magic.length > 0,
  };
  const laneLabel = { antiheal: '重伤（压回复）', tank: '护甲穿透（打前排）', burst: '保命装（防爆发）', magic: '魔抗（防法系）' };
  for (const key of ['antiheal', 'tank', 'burst', 'magic']) {
    if (!laneTrigger[key]) continue;
    const id = SHOP_ADAPT_ITEMS[key]?.[physicalCarry ? 'physical' : 'magic'];
    if (!id || candidates.has(id)) continue;
    addCandidate(id, { fit: 66, source: 'lane', sourceLabel: '对线反制', baseReason: `对线反制 · ${laneLabel[key]}`, label: laneLabel[key], priority: 'lane' });
  }

  // 4.5) 成品鞋候选：主流鞋优先，其次按敌方阵容给出的换鞋建议，最后补通用成品鞋兜底。
  // 已拥有任何鞋子（含草鞋）时不会进入推荐，仅在未出鞋时使用。
  const bootCandidates = new Map();
  const addBootCandidate = (rawId, { fit, source, sourceLabel, baseReason, label = '', priority = '' }) => {
    const id = String(rawId ?? '');
    if (!id || !isBootId(id)) return;
    if ((counts.get(id) ?? 0) > 0) return;
    const item = items[id];
    let entry = bootCandidates.get(id);
    if (!entry) {
      entry = { id, name: item.name || '', icon: iconOf(id), price: wholeGold(item.gold), fit, source, sourceLabel, label, priority, reasons: [], isBoot: true };
      bootCandidates.set(id, entry);
    } else if (fit > entry.fit) {
      entry.fit = fit; entry.source = source; entry.sourceLabel = sourceLabel; entry.label = label; entry.priority = priority;
    }
    if (baseReason && !entry.reasons.includes(baseReason)) entry.reasons.push(baseReason);
  };
  if (build.boots?.id) addBootCandidate(build.boots.id, { fit: 92, source: 'boots', sourceLabel: '主流鞋', baseReason: '本局主流鞋推荐', label: '主流鞋' });
  (build.bootAlternatives ?? []).forEach(b => {
    const priority = String(b?.priority ?? 'medium');
    addBootCandidate(b?.id, {
      fit: priority === 'high' ? 96 : priority === 'medium' ? 86 : 80,
      source: 'bootAlt', sourceLabel: '阵容鞋', priority,
      baseReason: b?.label ? `敌方阵容应对 · ${b.label}` : '敌方阵容应对', label: b?.label ?? '',
    });
  });
  for (const id of Object.keys(items)) {
    if (isBootId(id) && !bootCandidates.has(id) && !(counts.get(id) > 0)) {
      addBootCandidate(id, { fit: 60, source: 'boots', sourceLabel: '通用鞋', baseReason: '通用成品鞋备选' });
    }
  }

  // 5) 已有大件与推荐路线的对照：不在本局推荐生态（核心/阵容反制/后续位/对线反制/本机样本参考）里的大件只用于内部重算判断。
  const planIds = new Set([...candidates.keys(), ...bootCandidates.keys()]);
  for (const raw of build.reference ?? []) {
    const id = raw?.id && items[String(raw.id)] ? String(raw.id) : resolveItemId(raw);
    if (id) planIds.add(id);
  }
  const offBig = ownedBig.filter(x => !planIds.has(x.id));
  const deviationActive = offBig.length > 0;
  if (slotCount >= 6) {
    return {
      available: true, gold, picks: [], nextTarget: null, secondTarget: null, lane, starter,
      canPurchaseAdvice: own?.isDead
        ? '阵亡期间可在商店购买；装备栏已满，先卖一件低效大件。'
        : '装备栏已满；回城进入商店后先卖一件低效大件再补新装。',
      note: `当前没有可推荐的大件：已拥有 ${slotCount} 件成装/装备（6 件装备栏已满），先卖出一件低效大件再重算。`,
    };
  }

  // 6) 偏离主流后补入通用射手备选，避免核心/后续/反制都出完后无装备可推。
  if (deviationActive && physicalCarry) {
    for (const alt of SHOP_ALT_ITEMS) {
      if (candidates.has(alt.id) || (counts.get(alt.id) ?? 0) > 0 || !isBigItem(alt.id)) continue;
      addCandidate(alt.id, { fit: alt.fit, source: 'alternative', sourceLabel: '局势备选', baseReason: alt.label, label: '偏离主流后补位' });
    }
  }

  // 7) 按已拥有成装避免重复堆同一类属性；偏离主流时再按已有暴击/攻击特效路线调整后续大件。
  // 同类堆叠惩罚抽成函数：除了按真实已拥有成装算，也用于第二件推演“买完第一件后”的路线分。
  const namesOf = list => [...new Set(list.map(x => x.name).filter(Boolean))].join('、');
  const duplicateRoleDelta = (itemId, owned) => {
    const tags = itemTags(itemId);
    const adjustments = [];
    let delta = 0;
    const penOwned = owned.filter(x => x.tags.has('ArmorPenetration'));
    if (tags.has('ArmorPenetration') && penOwned.length) {
      delta -= penOwned.length >= 2 ? 18 : 12;
      adjustments.push(`已有${namesOf(penOwned)}提供护甲穿透，轻语/穿透位通常只留一件，不重复堆`);
    }
    const gwOwned = owned.filter(x => SHOP_GW_ITEMS.has(x.id));
    if (SHOP_GW_ITEMS.has(itemId) && gwOwned.length) {
      delta -= 12;
      adjustments.push(`已有${namesOf(gwOwned)}的重伤效果，不重复出重伤`);
    }
    const asOwned = owned.filter(x => x.tags.has('AttackSpeed'));
    if (tags.has('AttackSpeed') && asOwned.length) {
      delta -= asOwned.length >= 2 ? 10 : 4;
      adjustments.push(`已有${namesOf(asOwned)}提供攻速，不重复叠纯攻速装，先补其他乘区`);
    }
    const lsOwned = owned.filter(x => x.tags.has('LifeSteal') || x.tags.has('SpellVamp'));
    if ((tags.has('LifeSteal') || tags.has('SpellVamp')) && lsOwned.length) {
      delta -= lsOwned.length >= 2 ? 14 : 8;
      adjustments.push(`已有${namesOf(lsOwned)}提供生命偷取，不重复堆吸血`);
    }
    const mrOwned = owned.filter(x => x.tags.has('SpellBlock') || x.tags.has('MagicResist'));
    if ((tags.has('SpellBlock') || tags.has('MagicResist')) && mrOwned.length) {
      delta -= 10;
      adjustments.push(`已有${namesOf(mrOwned)}提供魔抗，不重复叠魔抗装`);
    }
    return { delta, adjustments };
  };
  for (const c of candidates.values()) {
    const tags = itemTags(c.id);
    const dup = duplicateRoleDelta(c.id, ownedBig);
    const adjustments = [...dup.adjustments];
    let delta = dup.delta;
    c.dupDelta = dup.delta;
    if (deviationActive && physicalCarry) {
      const critOwned = ownedBig.filter(x => x.tags.has('CriticalStrike'));
      if (c.id === '3031' && critOwned.length) {
        delta += 8;
        adjustments.push(`已有${namesOf(critOwned)}堆暴击，补无尽之刃的暴击伤害更值`);
      }
      const onHitOwned = offBig.filter(x => x.tags.has('OnHit'));
      if (tags.has('OnHit') && onHitOwned.length) {
        delta += 6;
        adjustments.push(`已有${namesOf(onHitOwned)}走攻击特效，${c.name}补攻击特效更顺`);
      }
    }
    if (delta || adjustments.length) {
      c.fit += delta;
      c.reasons = [...adjustments, ...c.reasons];
      c.adjustments = adjustments;
    } else {
      c.adjustments = [];
    }
  }

  const pool = [...candidates.values()].map(c => {
    const entry = purchaseEntry({ id: c.id, name: c.name, gold: items[c.id].gold }, counts, items, gold);
    if (!entry || entry.alreadyOwned) return null;
    return { ...c, entry };
  }).filter(Boolean);
  if (!pool.length) {
    return {
      available: true, gold, picks: [], nextTarget: null, secondTarget: null, lane, starter,
      note: '当前没有可推荐的大件：核心与备选大件都已拥有，或本机资料缺少对应装备。',
    };
  }
  const scoredFor = (c, g) => c.fit + shopGoldBonus(c.entry.remaining, g);
  const next = [...pool].sort((a, b) => scoredFor(b, gold) - scoredFor(a, gold))[0];
  // 第二件按“买完下一件后剩下的金币”重新评估可负担性；下一件现在还买不起时，按攒够它后从 0 开始算。
  const goldAfter = next.entry.remaining <= gold ? Math.max(0, gold - next.entry.remaining) : 0;
  // 第二件的大件候选按“买完第一件之后”的路线重算：把第一件视为已拥有，再算同类堆叠惩罚。
  const simulatedOwnedAfterNext = [...ownedBig, { id: next.id, name: next.name, tags: itemTags(next.id) }];
  const scoredAfterNext = c => scoredFor(c, goldAfter) + (duplicateRoleDelta(c.id, simulatedOwnedAfterNext).delta - (c.dupDelta ?? 0));
  // 鞋子作为第二件：按买完下一件后的剩余金币计算合成差价与是否买得起。
  const bootPool = [...bootCandidates.values()].map(c => {
    const entry = purchaseEntry({ id: c.id, name: c.name, gold: items[c.id].gold }, counts, items, goldAfter);
    if (!entry || entry.alreadyOwned) return null;
    return { ...c, entry };
  }).filter(Boolean);
  const secondBig = [...pool].filter(c => c !== next).sort((a, b) => scoredAfterNext(b) - scoredAfterNext(a))[0] ?? null;
  // 第二件推荐位：未拥有任何鞋子（含草鞋）时推荐鞋子；已拥有鞋子后顺延给按当前路线重算出的下一件大件。
  const bootPick = !hasOwnedBoots && bootPool.length
    ? [...bootPool].sort((a, b) => scoredFor(b, goldAfter) - scoredFor(a, goldAfter))[0]
    : null;
  const toPick = (c, rank, evalGold, kindLabel) => {
    const e = c.entry;
    const discount = Math.max(0, e.price - e.remaining);
    const discountNote = discount > 0 ? `，已有组件抵 ${discount} 金` : '';
    const actionable = rank === 'next' || c.isBoot;
    const goldText = actionable
      ? (e.canAfford ? `现在够钱合成（花 ${e.remaining} 金${discountNote}）` : `还差 ${e.missingGold} 金（合成价 ${e.remaining} 金${discountNote}）`)
      : `参考价 ${e.price} 金${discount > 0 ? `（已有组件抵 ${discount} 金）` : ''}`;
    return {
      id: c.id, name: c.name, icon: c.icon, price: e.price, gold: e.price,
      remaining: e.remaining, canAfford: e.canAfford, missingGold: e.missingGold, fullPriceAffordable: e.fullPriceAffordable,
      rank, kindLabel: kindLabel || (rank === 'next' ? '下一件大件' : '下下件大件'),
      isBoot: Boolean(c.isBoot),
      source: c.source, sourceLabel: c.sourceLabel, label: c.label || '', priority: c.priority || '',
      fit: c.fit, score: scoredFor(c, evalGold), adjusted: (c.adjustments ?? []).length > 0,
      reason: c.reasons[0] || '', reasons: c.reasons, goldText,
    };
  };
  const nextTarget = toPick(next, 'next', gold);
  const secondTarget = bootPick
    ? toPick(bootPick, 'second', goldAfter, '第二件 · 鞋子')
    : (secondBig ? toPick(secondBig, 'second', goldAfter) : null);
  return {
    available: true, gold, nextTarget, secondTarget,
    picks: [nextTarget, secondTarget].filter(Boolean),
    lane, starter,
    canPurchaseAdvice: own?.isDead ? '阵亡期间可在商店购买；买完再看下一件，不要为凑整件卖掉核心。' : '回城进入商店后再购买；活着在线上时不能直接买装备。',
    note: '按对线英雄、敌方阵容、当前未花金币与已拥有装备动态推算：每买一件大件都会重新计算后续路线；第一件给下一件成装大件，第二件在未拥有鞋子时推荐成品鞋、已拥有鞋子（含草鞋）后顺延为下一件推荐大件；并附出门装参考。合成价已扣掉现有组件。实际购买以客户端为准。',
  };
}

/** 将官方只读的召唤师技能、威胁技能整理成可手动记冷却的观察名单。 */
export function buildEnemyWatch(enemies, builds) {
  const spells = Object.values(builds?.summonerSpells ?? {});
  const alias = name => String(name ?? '').replace(/治疗术$/, '治疗').replace(/幽灵疾步$/, '疾跑');
  const spellFor = name => spells.find(s => alias(s.name) === alias(name) || s.name === name);
  return (enemies ?? []).map(enemy => {
    const summoners = (enemy.summoners ?? []).map(name => {
      const s = spellFor(name);
      return { kind: 'summoner', key: alias(name), name: alias(name), cooldownSec: Number(s?.cooldown?.[0]) || null, icon: s?.icon ? '/' + s.icon.replace(/^\.?\//, '') : '', tracked: Boolean(s?.cooldown?.[0]) };
    });
    const abilities = (enemy.threat?.topAbilities ?? []).map(a => {
      const cd = (a.cd ?? []).map(Number).filter(n => Number.isFinite(n) && n >= 0);
      return { kind: 'ability', key: a.key, name: `${a.key}·${a.name}`, cooldownSec: cd.length ? Math.max(...cd) : null, cdRanks: cd, tags: a.tags ?? [], tip: a.tip ?? a.tag ?? '' };
    });
    return {
      unitKey: String(enemy.championId ?? enemy.apiId ?? enemy.name), championId: enemy.championId, name: enemy.name, epithet: enemy.epithet,
      portrait: enemy.portrait, apiId: enemy.apiId, summoners, abilities,
    };
  });
}

/** Estimate a base cooldown only; never claim it is the opponent's live cooldown. */
export function estimatedCooldown(watchEntry, kind, key, enemy) {
  if (!watchEntry) return null;
  if (kind === 'summoner') {
    const x = watchEntry.summoners.find(s => s.key === key) ?? watchEntry.summoners.find(s => s.name === key);
    return x?.cooldownSec ? { name: x.name, icon: x.icon, cooldownSec: x.cooldownSec, basis: 'Riot Data Dragon 召唤师技能基础冷却；符文/装备可能缩短，按你点按的时刻起算。' } : null;
  }
  const x = watchEntry.abilities.find(a => a.key === key);
  if (!x?.cooldownSec) return null;
  let cooldownSec = x.cooldownSec;
  let basis = '按该技能 1 级基础冷却估算；实际随技能等级、技能急速变化，可能更短。';
  if (key === 'R' && x.cdRanks?.length) {
    const lv = Number(enemy?.level) || 1;
    const rank = lv >= 16 ? 3 : lv >= 11 ? 2 : lv >= 6 ? 1 : 0;
    cooldownSec = x.cdRanks[Math.min(rank, x.cdRanks.length - 1)];
    basis = `按敌方 ${lv} 级对应的大招基础等级冷却估算；未计敌方技能急速/装备，实际可能更短。`;
  }
  return { name: x.name, icon: '', cooldownSec, basis };
}

/**
 * Produce one current, actionable call instead of another chronological feed.
 * Data-driven only: no claim about wave position, wards, enemy summoners, or casts
 * that the official Live Client Data endpoint does not expose.
 */
export function buildNowPlan(snapshot, { timers = {}, marks = [], now = Date.now() } = {}) {
  if (!snapshot?.own) return null;
  const own = snapshot.own, gt = Number(snapshot.gameTime) || 0, shop = snapshot.shop;
  const hpPct = Math.round((Number(own.hpPct) || 0) * 100), manaPct = Math.round((Number(own.manaPct) || 0) * 100);
  const aliveEnemies = (snapshot.enemies ?? []).filter(e => !e.isDead);
  const deadEnemies = (snapshot.enemies ?? []).filter(e => e.isDead);
  const deadAllies = (snapshot.allies ?? []).filter(a => a.isDead);
  const liveMarks = (marks ?? []).filter(m => m.remainingSec > 0);
  const target = shop?.nextTarget;
  const nextText = target ? `主线下一件「${target.name}」还差 ${target.remaining} 金。` : '';
  const buyText = target?.canAfford ? `你当前有 ${shop.gold} 未花金币，已经够出「${target.name}」。` : '';
  const focus = snapshot.enemies?.[0];
  const focusTip = focus?.threat?.keyPoint || '先数清能直接碰到你的敌方英雄，再决定站位。';
  const activeMark = liveMarks[0];
  // 行动卡始终显示，但默认不朗读。语音是一种打扰：只在玩家来不及看屏幕、
  // 必须立刻反应的紧急血线提醒上开口，普通节奏/出装/资源提示留给文字卡。
  const mk = (tone, urgency, label, title, detail, steps = [], reason = '', voice = false) => {
    const voiceKey = `${label}|${title.replace(/\d+(?:\.\d+)?%?/g, '#')}`;
    // 口播只读结论和第一句行动，不把整段规则解释念给玩家；播报节奏由客户端按 key 去重。
    const firstSentence = String(detail).split(/[。！？]/).find(Boolean) || String(detail);
    return {
      tone, urgency, label, title, detail, steps: steps.filter(Boolean), reason,
      at: new Date(now).toISOString(), gameTime: gt,
      voice, voiceKey, voiceText: `${title}。${firstSentence}。`,
      voicePriority: voice ? (tone === 'urgent' ? 9 : 4) : 0,
      repeatAfterMs: voice ? 45000 : 0,
      basis: ['官方只读实时数据：自身生命/资源/金币/等级/装备/公开事件', '本地规则：本局出装目标、阵容威胁与阶段课程'],
    };
  };
  const drag = own.items?.find(i => ['3033', '3165', '6609'].includes(i.id));
  if (own.isDead) {
    const respawn = Math.max(1, Math.ceil(Number(own.respawnTimer) || 0));
    const canBuy = target?.canAfford;
    return mk(canBuy ? 'good' : 'warn', 'alert', '阵亡倒计时 · 先准备复活后的下一步',
      canBuy ? `趁复活买「${target.name}」，复活后别再走单人路线` : `还有 ${respawn} 秒复活：关闭没必要的对拼，先看小地图`,
      canBuy ? `阵亡期间可以打开商店。${buyText}${nextText}买完不要立刻一个人走河道，跟辅助/队友一起回到安全兵线。` : `复活后先判断：队友能不能接应、哪一路兵线安全。${nextText}${deadAllies.length ? '我方已有人阵亡，暂时别主动接少人的团。' : '不要为了一个人头闪现冲进没视野的野区。'}`,
      [canBuy ? '商店：买下当前可合成的主线装备' : target ? `商店：先买得起的散件，差 ${target.remaining} 金的部分等安全回城再补` : '商店：优先买能立刻提升战力的组件', '复活：跟队友/辅助走，先看最近的安全兵线', `关键威胁仍是 ${focus?.name ?? '对面近身英雄'}：${focus?.threat?.topAbilities?.[0]?.name ?? '强开/突进'}`],
      own.scores?.deaths >= 0 ? '死亡会拉长复活时间；复活后最贵的是位置，不是复活后的第一刀。' : '');
  }
  if (gt >= 15 && hpPct <= 32) return mk('urgent', 'urgent', '现在先保命', `立刻脱离：生命只剩 ${hpPct}%`,
    `不要再吃下一轮技能或为几刀停留。先退到小兵和队友身后，安全后回城。${target?.canAfford ? `若安全回城，商店直接买「${target.name}」。` : target ? `${nextText}低血时别为凑金币硬留塔前。` : ''}`,
    ['下一步：离开敌方技能距离，朝辅助/己方塔后拉', target?.canAfford ? `回城后：购买「${target.name}」再补给上线` : '回城后：先补给，再买当前最需要的基础组件', drag ? '你的装备有重伤：别在残血时为了多打一轮伤害久留' : '闪现留给下一轮保命，不要拿来省路'], '血量阈值和金币、装备是实时读数；是否真能安全回城仍要看你眼前的兵线和敌方打野位置。', true);
  if (gt >= 120 && own.manaPct != null && manaPct <= 12) return mk('warn', 'urgent', '资源提醒', `蓝量只剩 ${manaPct}%：别空蓝硬换一套`,
    `技能不全时你的换血强度会明显低于面板数值。清掉能安全补到的尾刀就准备回城。${target?.canAfford ? `回去顺手买「${target.name}」。` : ''}`,
    ['下一波只用普攻补能安全拿到的尾刀', '不要把最后一个技能同时用来清兵和开团', target?.canAfford ? `安全回城后：把未花金币变成「${target.name}」` : '回城补蓝后可更积极争线'], '蓝量下降到 12% 以下；没有假装知道你技能的实际冷却。');
  if (target?.canAfford && gt >= 45) return mk('good', 'alert', '商店机会', `够钱出「${target.name}」：把兵线变成购买机会`,
    `${buyText}${own.gold >= target.remaining + 300 ? `买完还能剩约 ${shop.gold - target.remaining} 金。` : ''}先处理这波线到安全位置再回城；血量健康也不要顶着敌方消耗硬读条。`,
    ['先把兵线推进/推到安全位置，不越塔贪线', own.isDead ? '打开商店购买' : '找安全位置按 B 回城，不要原地秒回', `买完后：看一眼下一目标还差多少金，别把刚出的成装换成没必要的散件`], `按对线英雄、敌方阵容与当前金币推算，还差 ${target.missingGold} 金即可补齐；下下件大件见“现在能出什么”。`);
  if (activeMark) return mk('good', 'alert', '可用窗口', `${activeMark.championName} 的${activeMark.name}计时中：剩约 ${activeMark.remainingSec} 秒`,
    `这是按你点按的时间与基础冷却估算，不是读取敌方真实冷却。若画面里确实刚交过，这段时间他少一张“${activeMark.name}”；可以更主动争兵线/反打，但仍要用技能和血线说话，不要跳进队友接不到的位置。`,
    ['把这一个窗口只拿来多争一波兵线/反打', `对手${activeMark.name}冷却可能比估算更短：仍先看真人位置`, focus ? `同时继续提防 ${focus.name} 的其他威胁：${focus.threat?.topAbilities?.map(a => a.key + '·' + a.name).slice(0,2).join('、')}` : ''], activeMark.basis);
  const dr = Number(timers.dragonNextAt), br = Number(timers.baronNextAt);
  if (Number.isFinite(dr) && gt >= dr - 40 && gt < dr) return mk('warn', 'alert', '资源倒计时', `小龙约 ${Math.floor((dr - gt) / 60)}:${String(Math.max(0, Math.floor((dr - gt) % 60))).padStart(2, '0')} 后刷新：先把兵线处理好`,
    `现在不要过半线追人。把线推成对方必须接的回推，然后和辅助一起向龙侧靠、顺路做视野。${hpPct < 55 ? '你血线偏低，先回城再落位，别空血接龙团。' : ''}`,
    ['用技能清掉能安全拿到的兵，不要边打2v2边打算抢龙', '回城更新后跟辅助走同一侧；ADC 不第一个脸探龙坑草', '若敌方人数领先或你们没视野，放龙吃安全塔皮/兵线'], `小龙下一次约在 ${Math.floor(dr / 60)}:${String(Math.floor(dr % 60)).padStart(2, '0')}；根据击杀事件估算，实际刷新以游戏内为准。`);
  if (Number.isFinite(br) && gt >= br - 40 && gt < br) return mk('warn', 'alert', '资源倒计时', `大龙约 ${Math.floor((br - gt) / 60)}:${String(Math.max(0, Math.floor((br - gt) % 60))).padStart(2, '0')} 后刷新：先处理边线再落位`,
    '大龙前最贵的是视野和复活时间。不要一个人冲进没有视野的龙坑；先把一侧兵线推到对方塔前，让对手必须分人清线。', ['先跟队清线/回城补装备，再一起靠龙', '站在侧后方，等敌方第一轮强开交过再露头', '你不在或关键保命技能没有时，不做无准备的龙团'], '按击杀大龙后 6 分钟重生窗口估算；第一条大龙按 20 分钟窗口。实际以游戏内为准。');
  if (deadEnemies.length >= 2 || (deadEnemies.length >= 1 && deadAllies.length === 0 && gt >= 420)) {
    const names = deadEnemies.slice(0, 2).map(e => e.name).join('、');
    return mk('good', 'alert', '人数窗口', `对面少了 ${deadEnemies.length} 人：现在把人数变成地图资源`,
      `${names}还在复活。先推线进塔拿镀层/靠小龙或大龙，或者回城补完装备立刻出来；不要把这段优势用在追残血到没有接应的位置。`, ['先看兵线：能安全推塔就推进，不能就回城更新', target?.canAfford ? `顺路买「${target.name}」` : '下一件先补能立刻提升输出的组件', '优势有期限：做地图交换就立即走，不越塔硬追'], '根据官方公开事件/玩家死亡状态判断人数差；不知道敌方召唤师技能是否已转好。');
  }
  if (deadAllies.length >= 1) return mk('warn', 'alert', '少人提醒', `我方少 ${deadAllies.length} 人：先把线收回来，别接没准备的团`,
    `队友不在时 ADC 最怕被当成先手。把兵线接到塔前或二塔附近的安全处，等队友复活、跟辅助汇合再出去。${target?.canAfford ? `如果兵线允许，回城把「${target.name}」买了。` : ''}`, ['站到辅助/塔后能接应你的位置', '不用闪现开局、不自己脸探河道', target?.canAfford ? `回城购买「${target.name}」` : '只补能安全拿到的刀'], '我方阵亡读秒是你现在能不能主动打的第一条件；不知道你是否正在被推进塔。');
  const early = [
    [0, '现在只做一件事：安全补到尾刀，别抢第一个换血', '站位在辅助后面/一前一后，不要进草丛与敌方辅助的控制距离。第一波小兵没有近战兵先倒的把握，不为磨血交掉血瓶、屏障或闪现。先看对面谁是硬控、谁想打一级。'],
    [70, '现在盯第二波近战兵：谁能先到 2 级，谁先有主动权', '前两个近战兵先倒的一方通常先升2。若你们先2，趁前压换一波血；若对面先2，马上退到安全距离，不硬顶一套。没有把握就用普攻补尾刀，别把线推过河道。'],
    [200, `现在：补完这刀退半步，提防打野第一轮靠下`, `打野通常在这段时间接近第二轮行动。少打没信息的2v2，想压线先看小地图和河道。${focusTip}`],
    [285, '现在处理第一条小龙：先把线送到安全位置，再跟辅助靠', `${hpPct < 60 ? '你血量不健康，优先回城补给，别半血接第一波龙团。' : '血线不错也别第一个脸探河道；和辅助一前一后进视野。'}放龙换安全线和塔皮有时比硬抢更值。`],
    [420, '现在推完线就跟辅助走：转线做视野或回城补装备', '别一个人越过没视野的塔前点塔。把兵线送进对方塔后，跟辅助做河道视野/转中；如果队友都在上半区，你只吃能安全够到的兵。'],
    [660, '现在把金币变成装备：处理完兵线就找安全回城', `${nextText}不要因为刚打出一点伤害就拖着不回家；核心成装早出来才有团战下限。`],
    [1000, '现在跟队打资源：别一个人吃最深的边线', '团战前先确认敌方强开和刺客位置，等高威胁近身英雄先露头/交位移再站前。优先打你能安全打到且会威胁你的最近目标。'],
    [1200, '现在开始围着大龙和边线打：先推一侧线，再一起落位', '不要隔着墙贪塔皮或追人。把兵线变成对手必须处理的问题，再让队伍做视野；ADC 站在辅助/保护能第一时间接应的位置。'],
    [1500, '现在把“活着”放在输出前面：闪现留给最致命的一轮强开', '死亡读秒很长，一次单点被抓就可能丢大龙或高地。没有队友视野时不吃过深兵线；团战等第一轮控制交过再露头，仍只打最安全的目标。'],
  ];
  let phase = early[0]; for (const item of early) if (gt >= item[0]) phase = item;
  const csHint = gt >= 300 && own.csPerMin > 0 && own.csPerMin < 6 ? `当前约 ${own.csPerMin.toFixed(1)} 刀/分，接下来两分钟先盯每波安全尾刀而不是冒险换血。` : '';
  return mk('info', 'steady', '现在最该做', phase[1], `${phase[2]} ${csHint} ${nextText}`.trim(),
    ['先做这一条：' + phase[1].replace(/^现在[：：]?/, '').replace(/^现在只做一件事[：:]?/, ''), (target ? (target.canAfford ? `回城机会：商店买「${target.name}」` : `装备目标：攒够 ${target.remaining} 金补「${target.name}」；现在剩 ${shop?.gold ?? 0} 金`) : '商店暂无可靠主流出装样本') + (shop?.secondTarget ? `；${shop.secondTarget.isBoot ? '第二件鞋子' : '下下件大件'}「${shop.secondTarget.name}」` : ''), `最该防：${focus?.name ?? '对方威胁位'} ${focus?.threat?.topAbilities?.[0]?.key ?? ''}·${focus?.threat?.topAbilities?.[0]?.name ?? '关键起手'}`],
    '由游戏时间、你的血蓝/金币/补刀和阵容标签得出的阶段行动；官方接口不提供兵线位置、视野和敌方英雄冷却，所以用“先确认”的可执行框架，不假装看得见你的屏幕。');
}
