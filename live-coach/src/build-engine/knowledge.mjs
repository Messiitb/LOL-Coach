/**
 * 知识库构建：物品能力画像、英雄画像、敌我阵容画像与需求压力。
 * 只从物品标签/描述、英雄定位与技能标签推导，不读取任何胜率/选取率统计。
 */
import {
  ARCHETYPES, ARCHETYPE_ORDER_BY_ROLE, BOOTS_KNOWLEDGE, CHAMPION_TRAITS, ENGINE_VERSION,
  ITEM_OVERRIDES, ITEM_TAG_CAPS, ITEM_TEXT_CAPS, NEED_CAPS, NEED_PRESSURE, SCORE, SHOP,
} from './config.mjs';

const CAP_KEYS = ['dps', 'burst', 'antiTank', 'antiHeal', 'front', 'armor', 'mr', 'sustain', 'utility', 'mobility', 'cc', 'ccResist', 'slowResist', 'antiBurst', 'shieldPower', 'magicPen', 'armorPen'];

export function stripHtml(value) {
  return String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function itemDamageType(tags) {
  if (tags.includes('Boots')) return 'none';
  const physical = ['Damage', 'AttackSpeed', 'CriticalStrike', 'OnHit', 'LifeSteal', 'SpellVamp', 'ArmorPenetration'].some(t => tags.includes(t));
  const magic = ['SpellDamage', 'MagicPenetration', 'Mana', 'ManaRegen'].some(t => tags.includes(t));
  if (physical && magic) return 'mixed';
  if (physical) return 'physical';
  if (magic) return 'magic';
  return 'none';
}

function emptyCaps() {
  return Object.fromEntries(CAP_KEYS.map(k => [k, 0]));
}

export function itemProfile(raw) {
  const id = String(raw?.id ?? '');
  const tags = (raw?.tags ?? []).map(String);
  const caps = emptyCaps();
  for (const tag of tags) {
    const add = ITEM_TAG_CAPS[tag];
    if (!add) continue;
    for (const [key, value] of Object.entries(add)) caps[key] = (caps[key] ?? 0) + value;
  }
  const text = [raw?.description, raw?.plaintext, raw?.summary].map(stripHtml).join(' ');
  for (const rule of ITEM_TEXT_CAPS) {
    if (!rule.test.test(text)) continue;
    for (const [key, value] of Object.entries(rule.caps)) caps[key] = (caps[key] ?? 0) + value;
  }
  const override = ITEM_OVERRIDES[id];
  if (override) for (const [key, value] of Object.entries(override)) caps[key] = (caps[key] ?? 0) + value;
  const gold = Math.max(0, Math.floor(Number(raw?.gold) || 0));
  return {
    id,
    name: String(raw?.name ?? ''),
    gold,
    tags,
    text,
    caps,
    damageType: itemDamageType(tags),
    isBoot: tags.includes(SHOP.bootTag) && id !== SHOP.bootBaseId && gold >= SHOP.bootMinGold,
  };
}

const catalogCache = new WeakMap();

/** 由商店/样本 items 表构建目录。同一对象复用缓存；返回 { items, ids, bigIds, bootIds } */
export function buildCatalog(itemsMap, options = {}) {
  if (!itemsMap || typeof itemsMap !== 'object') return { items: {}, ids: [], bigIds: [], bootIds: [], version: ENGINE_VERSION };
  if (!options.force && !options.includeComponents && catalogCache.has(itemsMap)) return catalogCache.get(itemsMap);
  const items = {};
  for (const [id, raw] of Object.entries(itemsMap)) {
    if (!raw || raw.purchasable === false) continue;
    items[String(id)] = itemProfile({ ...raw, id: raw.id ?? id });
  }
  const componentIds = new Set();
  for (const raw of Object.values(itemsMap)) {
    if (!raw) continue;
    for (const child of raw.from ?? []) componentIds.add(String(child));
  }
  const ids = Object.keys(items);
  const bigIds = ids.filter(id => {
    const it = items[id];
    if (it.isBoot) return true;
    return it.gold >= SHOP.minBigGold && !componentIds.has(id);
  });
  const bootIds = ids.filter(id => items[id].isBoot);
  const catalog = { items, ids, bigIds, bootIds, componentIds, version: ENGINE_VERSION };
  if (!options.force && !options.includeComponents) catalogCache.set(itemsMap, catalog);
  return catalog;
}

const championCache = new WeakMap();

export function championProfile(champ) {
  if (!champ || typeof champ !== 'object') return null;
  if (championCache.has(champ)) return championCache.get(champ);
  const roles = Array.isArray(champ.roles) ? champ.roles.map(String) : [];
  const tags = new Set();
  for (const ability of Array.isArray(champ.abilities) ? champ.abilities : []) {
    for (const tag of Array.isArray(ability?.tags) ? ability.tags : []) tags.add(String(tag));
  }
  const hasRole = list => list.some(r => roles.includes(r));
  const hasTag = list => list.some(t => tags.has(t));
  const physical = hasRole(CHAMPION_TRAITS.physicalRoles);
  const magic = hasRole(CHAMPION_TRAITS.magicRoles);
  const damage = physical && magic ? 'mixed' : magic ? 'magic' : 'physical';
  const profile = {
    id: String(champ.id ?? ''),
    name: String(champ.name ?? ''),
    roles,
    tags,
    damage,
    isMarksman: roles.includes('射手'),
    isMage: roles.includes('法师'),
    isAssassin: roles.includes('刺客'),
    isFighter: roles.includes('战士'),
    isTank: roles.includes('坦克'),
    isSupport: roles.includes('辅助'),
    sustain: hasTag(CHAMPION_TRAITS.sustainTags),
    hardCC: hasTag(CHAMPION_TRAITS.hardTags),
    burstTag: hasTag(CHAMPION_TRAITS.burstTags),
    slow: hasTag(CHAMPION_TRAITS.slowTags),
    shield: hasTag(['SHIELD', 'SHIELD_PEEL']),
    protect: hasTag(CHAMPION_TRAITS.protectTags),
    dive: hasRole(CHAMPION_TRAITS.diveRoles) && hasTag(CHAMPION_TRAITS.diveTags),
    tanky: hasRole(CHAMPION_TRAITS.tankyRoles),
    physical,
    magic,
  };
  championCache.set(champ, profile);
  return profile;
}

/** 该英雄可用的原型 id 顺序（按角色与伤害类型过滤；本命原型在最后确定） */
export function archetypesForChampion(champ) {
  const profile = championProfile(champ);
  const roles = profile?.roles?.length ? profile.roles : [];
  const order = [];
  const push = id => { if (!order.includes(id)) order.push(id); };
  if (!roles.length) for (const id of ARCHETYPE_ORDER_BY_ROLE.default) push(id);
  for (const role of roles) for (const id of ARCHETYPE_ORDER_BY_ROLE[role] ?? []) push(id);
  return order
    .map(id => ARCHETYPES.find(a => a.id === id))
    .filter(Boolean)
    .filter(a => roles.length === 0 || a.roles.some(r => roles.includes(r)))
    .filter(a => {
      if (!profile) return true;
      if (a.id === 'tank' || a.id === 'supportTank') return true;
      if (['crit', 'onhit', 'pen', 'fighter'].includes(a.id)) return profile.damage === 'physical' || profile.damage === 'mixed';
      return profile.damage === 'magic' || profile.damage === 'mixed';
    });
}

/** 物品对原型的契合分（标签权重 + 能力权重）；伤害类型不兼容返回 null */
export function archetypeFit(item, archetype) {
  if (!item || !archetype) return null;
  // 防御/功能型物品（无伤害类型）对所有原型开放；纯物理/纯法术输出装按原型伤害类型过滤。
  if (item.damageType !== 'none' && !archetype.damage.includes(item.damageType)) return null;
  let score = 0;
  for (const [tag, weight] of Object.entries(archetype.tags ?? {})) {
    if (item.tags.includes(tag)) score += weight;
  }
  for (const [cap, weight] of Object.entries(archetype.caps ?? {})) {
    score += Math.min(1, (item.caps[cap] ?? 0) / SCORE.capScale) * weight * 1.6;
  }
  return score;
}

/** 敌方阵容需求画像：counts / names / pressure 全部来自英雄定位与技能标签 */
export function buildEnemyProfile(enemies = [], laneOpponents = []) {
  const seen = new Set();
  const all = [];
  for (const list of [enemies, laneOpponents]) {
    for (const champ of list ?? []) {
      const p = championProfile(champ);
      if (!p) continue;
      const key = p.id || p.name;
      if (seen.has(key)) continue;
      seen.add(key);
      all.push(p);
    }
  }
  const lane = [];
  const laneSeen = new Set();
  for (const champ of laneOpponents ?? []) {
    const p = championProfile(champ);
    if (!p) continue;
    const key = p.id || p.name;
    if (laneSeen.has(key)) continue;
    laneSeen.add(key);
    lane.push(p);
  }
  const groups = {
    antiHeal: all.filter(p => p.sustain),
    antiTank: all.filter(p => p.tanky),
    antiBurst: all.filter(p => p.isAssassin || p.burstTag || p.dive),
    mr: all.filter(p => p.magic),
    armor: all.filter(p => p.physical),
    ccResist: all.filter(p => p.hardCC),
    slowResist: all.filter(p => p.slow),
  };
  const laneGroups = {
    antiHeal: lane.filter(p => p.sustain),
    antiTank: lane.filter(p => p.tanky),
    antiBurst: lane.filter(p => p.isAssassin || p.burstTag || p.dive),
    mr: lane.filter(p => p.magic),
    armor: lane.filter(p => p.physical),
    ccResist: lane.filter(p => p.hardCC),
    slowResist: lane.filter(p => p.slow),
  };
  const pressure = {};
  const names = {};
  const laneNames = {};
  const counts = {};
  for (const need of Object.keys(NEED_PRESSURE)) {
    const list = groups[need] ?? [];
    const laneList = laneGroups[need] ?? [];
    counts[need] = list.length;
    names[need] = [...new Set(list.map(p => p.name).filter(Boolean))];
    laneNames[need] = [...new Set(laneList.map(p => p.name).filter(Boolean))];
    const rule = NEED_PRESSURE[need];
    let value = 0;
    for (let i = 0; i < rule.counts.length; i++) if (list.length >= rule.counts[i]) value = rule.values[i];
    if (value > 0 && laneList.length) value = Math.min(1, value * SCORE.laneMultiplier);
    pressure[need] = value;
  }
  return { champions: all, lane, velocity: { counts, names, laneNames, pressure } };
}

/** 己方阵容画像：前排/保护/伤害构成，用于队伍缺口特征 */
export function buildAllyProfile(allies = [], own = null) {
  const list = [];
  const seen = new Set();
  for (const champ of [...(allies ?? []), own].filter(Boolean)) {
    const p = championProfile(champ);
    if (!p) continue;
    const key = p.id || p.name;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(p);
  }
  const front = list.filter(p => p.isTank || p.isFighter);
  const protect = list.filter(p => p.protect);
  return {
    champions: list,
    frontline: front.length,
    protectors: protect.length,
    magicRatio: list.length ? list.filter(p => p.magic).length / list.length : 0,
    protectNames: [...new Set(protect.map(p => p.name))],
  };
}

/** 某物品对某项需求的契合值（0..1+），用于需求加权与覆盖度判断 */
export function needCoverage(item, need) {
  const cap = NEED_CAPS[need];
  if (!cap || !item) return 0;
  return Math.min(1.5, (item.caps[cap] ?? 0) / 2);
}

export function needTitle(need) {
  return {
    antiHeal: '回复压制', antiTank: '处理前排', antiBurst: '防强杀', mr: '法术防御',
    armor: '物理减伤', ccResist: '抗控', slowResist: '抗减速', shieldPower: '治疗护盾',
  }[need] ?? need;
}

export function bootInfo(id) {
  return BOOTS_KNOWLEDGE[String(id)] ?? null;
}
