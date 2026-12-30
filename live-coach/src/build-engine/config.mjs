/**
 * 出装引擎配置：所有知识表、权重、阈值集中在这里。
 * 推理只使用“英雄技能标签 / 物品属性标签与文本 / 阵容缺口 / 当前持有与金币”这些知识特征；
 * 观测样本的胜率、选取率只用于离线确定原型与展示，不参与任何评分。
 */

export const ENGINE_VERSION = '1.0.0';

export const SHOP = {
  minBigGold: 2000,
  bootBaseId: '1001',
  bootMinGold: 800,
  slots: 6,
  bootTag: 'Boots',
};

export const SCORE = {
  // 金币可得性加成（与原规则同口径，移到引擎内统一计算）
  gold: { affordable: 18, nearGap: 300, nearBonus: 7, midGap: 700, midBonus: 2, farGap: 1400, farBonus: -5 },
  // 原型路线顺序加成：只有当前原型（本命/切换后）的路线件拿到
  routeBonus: { core: [14, 10, 8], pool: [2, 1.2, 0.8] },
  // 能力项在原型契合中的换算比例（cap 值先按 capScale 归一到 0..1）
  capScale: 2.5,
  // 敌方需求权重的基准
  needWeights: {
    antiHeal: 9,
    antiTank: 8,
    antiBurst: 8,
    mr: 7,
    armor: 6,
    ccResist: 6,
    slowResist: 5,
    shieldPower: 5,
  },
  // 对线英雄带来的需求放大系数（仅当该需求来自对线英雄时）
  laneMultiplier: 1.35,
  // 同类装备堆叠惩罚
  duplicate: {
    antiHealSame: -16,
    antiHealSameUrgent: 0,
    armorPenSame: -10,
    burstSame: -6,
    lifestealSame: -6,
    attackSpeedAfter2: -4,
    magicResistExtraWhenNoNeed: -7,
    sameBoot: 0,
  },
  // 敌方需求只取最强的一项为主、次强项按 needSecondaryWeight 折算后求和，再封顶，
  // 防止多个弱需求叠加压过原型主路线。
  needScoreCap: 8,
  needSecondaryWeight: 0.3,
  // 同类型标签的计分权重
  tagScore: { Damage: 1.6, CriticalStrike: 3.0, AttackSpeed: 1.8, OnHit: 2.4, LifeSteal: 1.0, SpellDamage: 2.6, AbilityHaste: 0.9, Health: 1.2, Armor: 1.2, SpellBlock: 1.2, MagicResist: 1.2, Tenacity: 1.0, ArmorPenetration: 2.2, MagicPenetration: 2.0, Aura: 2.6, ManaRegen: 1.8, Mana: 0.6, Active: 1.0, CooldownReduction: 0.8, Slow: 0.6 },
};

/** 物品标签 → 能力值原始增量 */
export const ITEM_TAG_CAPS = {
  Damage: { dps: 0.9, burst: 0.8 },
  AttackSpeed: { dps: 1.4 },
  CriticalStrike: { dps: 1.5 },
  OnHit: { dps: 1.3 },
  LifeSteal: { sustain: 1.1, dps: 0.5 },
  SpellVamp: { sustain: 1.0, dps: 0.4 },
  SpellDamage: { burst: 1.2, dps: 0.5 },
  AbilityHaste: { utility: 0.5, burst: 0.3 },
  CooldownReduction: { utility: 0.5 },
  Mana: { utility: 0.6 },
  ManaRegen: { utility: 0.8 },
  HealthRegen: { sustain: 0.8 },
  Health: { front: 0.9 },
  Armor: { front: 0.7, armor: 1.2 },
  SpellBlock: { front: 0.5, mr: 1.3 },
  MagicResist: { front: 0.5, mr: 1.3 },
  ArmorPenetration: { antiTank: 1.2, dps: 0.4 },
  MagicPenetration: { antiTank: 1.0, burst: 0.6 },
  Tenacity: { ccResist: 1.0, front: 0.3 },
  Aura: { utility: 1.0, front: 0.3, sustain: 0.4 },
  Active: { utility: 0.8 },
  Slow: { cc: 0.8, utility: 0.3 },
  Vision: { utility: 0.7 },
  NonbootsMovement: { mobility: 0.7 },
  Boots: { mobility: 1.2 },
  Jungle: { utility: 0.2 },
  Lane: { utility: 0.2 },
  GoldPer: { utility: 0.3 },
};

/** 物品描述文本 → 能力值（正则匹配，作用于去标签后的 description/plaintext/summary） */
export const ITEM_TEXT_CAPS = [
  { test: /重伤/, caps: { antiHeal: 2.0 } },
  { test: /额外生命值|最大生命值|当前生命值/, caps: { antiTank: 1.2 } },
  { test: /护盾/, caps: { antiBurst: 0.9 } },
  { test: /复活|凝滞/, caps: { antiBurst: 1.6 } },
  { test: /移除.*控制/, caps: { ccResist: 1.2 } },
  { test: /韧性/, caps: { ccResist: 0.6 } },
  { test: /减速效果.*降低|减速.*效能降低|减速效果降低/, caps: { slowResist: 1.5 } },
  { test: /治疗和护盾|治疗.*护盾强度/, caps: { shieldPower: 1.2, utility: 0.4 } },
  { test: /移动速度/, caps: { mobility: 0.4 } },
  { test: /灼烧/, caps: { dps: 0.5, antiTank: 0.5 } },
  { test: /法术穿透/, caps: { antiTank: 0.6 } },
  { test: /护甲穿透/, caps: { antiTank: 0.6 } },
  { test: /吸血|回复/, caps: { sustain: 0.3 } },
  { test: /攻击速度/, caps: { dps: 0.4 } },
];

/** 特殊装备的人工知识修正（在标签/文本推导结果上追加，不替代） */
export const ITEM_OVERRIDES = {
  '3026': { antiBurst: 2.2, armor: 0.6, front: 0.4 },
  '3157': { antiBurst: 2.2, armor: 0.5 },
  '3156': { mr: 1.8, antiBurst: 1.4 },
  '3091': { mr: 1.2, dps: 1.0, ccResist: 0.5 },
  '3139': { mr: 1.2, antiBurst: 1.2, ccResist: 1.6 },
  '3222': { mr: 0.8, utility: 1.8, ccResist: 1.2, shieldPower: 1.0 },
  '3033': { antiHeal: 2.0, antiTank: 1.0, dps: 0.9 },
  '3165': { antiHeal: 2.0, burst: 0.7 },
  '6609': { antiHeal: 2.0, front: 0.6, dps: 0.4 },
  '3075': { antiHeal: 2.0, armor: 1.2, front: 1.0 },
  '3036': { antiTank: 2.2, dps: 1.3 },
  '3135': { antiTank: 2.0, burst: 1.0 },
  '3047': { armor: 1.5, physicalReduce: 1.5 },
  '3111': { mr: 1.3, ccResist: 1.8 },
  '3009': { slowResist: 1.8, mobility: 1.0 },
  '3006': { dps: 1.1, mobility: 1.0 },
  '3020': { antiTank: 0.6, burst: 0.7 },
  '3008': { sustain: 0.6 },
  '3158': { utility: 0.6, ccResist: 0.3 },
  '4401': { mr: 1.6, front: 0.8 },
  '3065': { mr: 1.2, front: 0.9, sustain: 0.6 },
  '3072': { sustain: 1.2, antiBurst: 0.6 },
  '6673': { antiBurst: 1.3, dps: 0.5 },
  '3053': { antiBurst: 1.4, front: 1.2 },
  '3302': { antiTank: 1.2, dps: 1.2, mr: 0.5, armor: 0.5 },
  '3153': { antiTank: 1.3, sustain: 0.6, dps: 0.8 },
  '3124': { dps: 1.2, antiTank: 0.3 },
  '6653': { antiTank: 1.2, dps: 0.6 },
  '2512': { antiTank: 0.8, dps: 0.3 },
  '3032': { antiTank: 0.6 },
};

/** 原型（build archetype）定义：角色兼容、伤害类型兼容、标签/能力偏好、鞋子偏好、核心件数 */
export const ARCHETYPES = [
  {
    id: 'crit', name: '暴击射手', roles: ['射手', '战士', '刺客'], damage: ['physical', 'mixed'],
    tags: { CriticalStrike: 3.0, AttackSpeed: 1.6, Damage: 1.6, ArmorPenetration: 0.8, OnHit: 0.4, LifeSteal: 0.5 },
    caps: { dps: 2.0, antiTank: 0.8, antiBurst: 0.4, sustain: 0.4 },
    boots: { AttackSpeed: 2.4, SpellBlock: 0.4, Tenacity: 0.4 },
    coreCount: 3,
  },
  {
    id: 'onhit', name: '攻击特效', roles: ['射手', '战士', '刺客'], damage: ['physical', 'mixed'],
    tags: { OnHit: 3.0, AttackSpeed: 2.2, LifeSteal: 0.8, Damage: 0.6, CriticalStrike: 0.3 },
    caps: { dps: 2.0, antiTank: 0.9, sustain: 0.5, mr: 0.4 },
    boots: { AttackSpeed: 2.2, SpellBlock: 0.6, Tenacity: 0.6 },
    coreCount: 3,
  },
  {
    id: 'pen', name: '穿甲爆发', roles: ['刺客', '战士', '射手'], damage: ['physical', 'mixed'],
    tags: { ArmorPenetration: 3.0, Damage: 1.8, AbilityHaste: 0.8, CooldownReduction: 0.5 },
    caps: { burst: 1.4, antiTank: 1.6, dps: 0.6 },
    boots: { AttackSpeed: 1.2, CooldownReduction: 1.0, mobility: 0.8 },
    coreCount: 3,
  },
  {
    id: 'spellBurst', name: '法术爆发', roles: ['法师', '刺客'], damage: ['magic', 'mixed'],
    tags: { SpellDamage: 3.0, MagicPenetration: 2.0, AbilityHaste: 0.8, Mana: 0.5 },
    caps: { burst: 2.0, antiTank: 0.8, utility: 0.3 },
    boots: { MagicPenetration: 2.6, CooldownReduction: 0.8 },
    coreCount: 3,
  },
  {
    id: 'spellDps', name: '持续法核', roles: ['法师', '辅助'], damage: ['magic', 'mixed'],
    tags: { SpellDamage: 2.4, AbilityHaste: 1.2, Health: 0.8, Mana: 0.6, MagicPenetration: 0.6 },
    caps: { dps: 1.0, burst: 1.0, antiTank: 0.8, utility: 0.4, sustain: 0.3 },
    boots: { MagicPenetration: 1.6, CooldownReduction: 1.4 },
    coreCount: 3,
  },
  {
    id: 'tank', name: '前排坦克', roles: ['坦克', '辅助', '战士'], damage: ['physical', 'magic', 'mixed', 'none'],
    tags: { Health: 2.0, Armor: 1.8, SpellBlock: 1.6, MagicResist: 1.6, Tenacity: 1.2, AbilityHaste: 0.8, Aura: 1.2, CooldownReduction: 0.6 },
    caps: { front: 2.2, armor: 1.4, mr: 1.4, cc: 0.6, antiBurst: 0.8, utility: 0.6 },
    boots: { SpellBlock: 2.0, Tenacity: 0.8, Armor: 1.4, CooldownReduction: 0.6 },
    coreCount: 3,
  },
  {
    id: 'fighter', name: '战士半肉', roles: ['战士', '刺客', '坦克'], damage: ['physical', 'mixed'],
    tags: { Health: 1.6, Damage: 1.6, ArmorPenetration: 1.2, LifeSteal: 1.0, Tenacity: 1.0, Armor: 0.8, SpellBlock: 0.8, AbilityHaste: 0.6 },
    caps: { front: 1.4, dps: 1.2, antiTank: 1.0, sustain: 1.0, burst: 0.8 },
    boots: { SpellBlock: 1.2, Tenacity: 0.8, Armor: 1.2, AttackSpeed: 0.6 },
    coreCount: 3,
  },
  {
    id: 'enchanter', name: '软辅功能', roles: ['辅助', '法师'], damage: ['magic', 'mixed', 'none'],
    tags: { Aura: 2.4, ManaRegen: 1.8, AbilityHaste: 1.4, Mana: 0.8, Health: 0.6, Active: 0.8, SpellDamage: 0.4 },
    caps: { utility: 2.0, sustain: 1.2, mr: 0.6, front: 0.5 },
    boots: { CooldownReduction: 2.2, SpellBlock: 0.8, mobility: 0.6 },
    coreCount: 3,
  },
  {
    id: 'supportTank', name: '硬辅开团', roles: ['辅助', '坦克'], damage: ['physical', 'magic', 'mixed', 'none'],
    tags: { Health: 1.8, Armor: 1.6, SpellBlock: 1.4, Active: 1.2, Slow: 0.8, AbilityHaste: 0.8, Tenacity: 0.8, Aura: 0.8 },
    caps: { front: 1.8, armor: 1.2, mr: 1.2, cc: 0.8, antiBurst: 0.8, utility: 0.8 },
    boots: { SpellBlock: 1.8, Armor: 1.4, CooldownReduction: 1.0 },
    coreCount: 3,
  },
];

/** 每个英雄定位默认兼容的原型（同角色多个按优先级排） */
export const ARCHETYPE_ORDER_BY_ROLE = {
  射手: ['crit', 'onhit', 'pen'],
  法师: ['spellBurst', 'spellDps'],
  刺客: ['pen', 'crit', 'fighter', 'spellBurst'],
  战士: ['fighter', 'tank', 'crit'],
  坦克: ['tank', 'fighter', 'supportTank'],
  辅助: ['enchanter', 'supportTank', 'tank'],
  default: ['crit', 'fighter', 'tank'],
};

/** 英雄技能标签 → 特性集合（用于敌方需求识别） */
export const CHAMPION_TRAITS = {
  sustainTags: ['SUSTAIN'],
  hardTags: ['STUN', 'KNOCKUP', 'SUPPRESSION', 'FEAR', 'CHARM', 'TAUNT', 'SLEEP', 'POLYMORPH', 'SUSPENSION', 'ROOT'],
  diveTags: ['GAP_CLOSE', 'DASH', 'PULL'],
  diveRoles: ['刺客', '战士', '坦克'],
  physicalRoles: ['射手', '战士', '刺客'],
  tankyRoles: ['坦克', '战士'],
  magicRoles: ['法师'],
  burstTags: ['BURST'],
  slowTags: ['SLOW'],
  protectTags: ['SHIELD', 'SHIELD_PEEL', 'SUSTAIN'],
};

/** 需求触发强度：按敌方（含对线）特征计数映射到 0..1 */
export const NEED_PRESSURE = {
  antiHeal: { counts: [1, 2], values: [0.65, 1.0] },
  antiTank: { counts: [1, 2, 3], values: [0.4, 0.75, 1.0] },
  mr: { counts: [1, 2, 3], values: [0.35, 0.7, 1.0] },
  antiBurst: { counts: [1, 2, 3], values: [0.4, 0.8, 1.0] },
  armor: { counts: [2, 3, 4], values: [0.4, 0.7, 1.0] },
  ccResist: { counts: [2, 3, 4], values: [0.45, 0.8, 1.0] },
  slowResist: { counts: [2, 3, 4], values: [0.4, 0.75, 1.0] },
};

/** 需求 → 物品能力键（用于计算某件装备对某个需求的贡献） */
export const NEED_CAPS = {
  antiHeal: 'antiHeal',
  antiTank: 'antiTank',
  antiBurst: 'antiBurst',
  mr: 'mr',
  armor: 'armor',
  ccResist: 'ccResist',
  slowResist: 'slowResist',
};

/** 原型的“补位型需求”：坦克/战士更看重前排与团队功能，输出位更看重伤害与自保 */
export const ARCHETYPE_NEED_BIAS = {
  crit: { antiHeal: 1, antiTank: 1, antiBurst: 1, mr: 1, armor: 0.6, ccResist: 0.8, slowResist: 0.8 },
  onhit: { antiHeal: 1, antiTank: 1, antiBurst: 1, mr: 1, armor: 0.5, ccResist: 0.8, slowResist: 0.8 },
  pen: { antiHeal: 1, antiTank: 1.2, antiBurst: 1, mr: 0.8, armor: 0.5, ccResist: 0.8, slowResist: 0.8 },
  spellBurst: { antiHeal: 1, antiTank: 1.1, antiBurst: 1, mr: 0.8, armor: 0.5, ccResist: 0.7, slowResist: 0.7 },
  spellDps: { antiHeal: 1, antiTank: 1.1, antiBurst: 0.9, mr: 0.9, armor: 0.5, ccResist: 0.7, slowResist: 0.7 },
  tank: { antiHeal: 1, antiBurst: 1.1, mr: 1, armor: 1, ccResist: 1, slowResist: 0.8 },
  fighter: { antiHeal: 1, antiTank: 0.9, antiBurst: 1.1, mr: 1, armor: 1, ccResist: 1, slowResist: 0.8 },
  enchanter: { antiHeal: 0.9, antiBurst: 0.9, mr: 1, armor: 0.8, ccResist: 1, slowResist: 0.8 },
  supportTank: { antiHeal: 1, antiBurst: 1, mr: 1, armor: 1, ccResist: 1, slowResist: 0.8 },
};

/** 需求说明文案模板（用于装备推荐理由） */
export const NEED_TEXT = {
  antiHeal: { label: '回复压制', capability: '重伤', reason: '敌方带回复的英雄是 {names}', advice: '在输出核心成型后补重伤，别第一件就裸出' },
  antiTank: { label: '处理前排', capability: '穿透', reason: '敌方前排/战士 {names} 需要穿透处理', advice: '中后期用穿透装备处理高生命前排' },
  antiBurst: { label: '防强杀', capability: '保命', reason: '敌方爆发/突进 {names} 威胁你的输出环境', advice: '在第三至第五件给自己留一个保命位，靠站位而不是只靠装备' },
  mr: { label: '法术防御', capability: '魔抗', reason: '敌方法术伤害来源 {names} 占比高', advice: '敌方法系成型前补魔抗，避免被法术爆发秒掉' },
  armor: { label: '物理减伤', capability: '护甲', reason: '敌方物理输出 {names} 偏多', advice: '用护甲与减伤靴降低持续普攻压力' },
  ccResist: { label: '抗控', capability: '韧性', reason: '敌方控制密集 {names}，水银之靴/韧性装能减少被连控时间', advice: '控制密集时换水银之靴；击飞、压制仍要靠站位和队友' },
  slowResist: { label: '抗减速', capability: '减速抗性', reason: '敌方减速手段多 {names}，轻灵之靴让走位更顺', advice: '减速多的阵容考虑轻灵之靴，但硬控多时仍优先水银之靴' },
  shieldPower: { label: '治疗护盾', capability: '治疗和护盾强度', reason: '自己/队友依赖治疗与护盾', advice: '根据队友的保护能力决定是否补治疗护盾强度' },
};

/** 鞋子知识（用于选择鞋子与换鞋建议） */
export const BOOTS_KNOWLEDGE = {
  '3006': { name: '狂战士胫甲', label: '攻速鞋', use: '普攻型输出位的主流攻速鞋', traits: ['AttackSpeed'], avoid: '' },
  '3008': { name: '暴食胫甲', label: '吸血鞋', use: '需要线上回复/吸血时的选择', traits: ['LifeSteal', 'SpellVamp'], avoid: '对线压力大、需要移速或抗性时不如其他鞋' },
  '3009': { name: '轻灵之靴', label: '三速鞋', use: '敌方减速多、需要拉扯走位', traits: ['mobility', 'slowResist'], avoid: '硬控密集时水银之靴更直接' },
  '3020': { name: '法师之靴', label: '法穿鞋', use: '法术伤害与穿透不足时', traits: ['MagicPenetration'], avoid: '对线物理爆发高时铁板/水银鞋更稳' },
  '3047': { name: '铁板靴', label: '布甲鞋', use: '敌方物理普攻/普攻型英雄多', traits: ['Armor', 'physicalReduce'], avoid: '主要面对法术爆发时帮助有限' },
  '3111': { name: '水银之靴', label: '魔抗鞋', use: '敌方控制密集、需要韧性时', traits: ['SpellBlock', 'Tenacity', 'ccResist'], avoid: '击飞、压制和减速不能靠它完全解决' },
  '3158': { name: '明朗之靴', label: 'CD鞋', use: '技能型英雄需要技能急速时', traits: ['CooldownReduction', 'AbilityHaste'], avoid: '需要抗性或攻速时优先级下降' },
  '1001': { name: '鞋子', label: '草鞋', use: '出门/过渡用', traits: [], avoid: '' },
};

/** 出门装知识：按英雄定位/伤害类型给出默认组合（没有样本时的兜底） */
export const STARTER_KNOWLEDGE = {
  physicalCarry: ['1086', '2003', '2003'],
  magicCarry: ['1056', '2003', '2003'],
  fighter: ['1054', '2003', '2003'],
  tank: ['1054', '2003', '2003'],
  support: ['3865', '2003', '2003'],
  default: ['1054', '2003', '2003'],
};

/** 换鞋/反制装备展示的优先级阈值（与旧文案对齐） */
export const DISPLAY = {
  antiHealHighCount: 2,
  antiTankHighCount: 3,
  burstHigh: { assassins: 2, dive: 4 },
  maxAdaptations: 4,
  maxFollowUpsPerSlot: 2,
};
