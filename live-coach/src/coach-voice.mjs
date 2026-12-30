/**
 * 语音带练的纯规则层：只处理官方接口返回的「自己已经学会的技能等级」。
 * 不读取敌方加点，也不推断任何隐藏冷却。加点表是下路常见思路，不是唯一答案。
 */

export const SKILL_KEYS = ['Q', 'W', 'E', 'R'];

// 人工整理的主流加点优先级（不含 R；R 在 6 / 11 / 16 级优先）。遇到特殊对局可临场调整。
export const SKILL_ORDERS = {
  Ashe: { order: ['W', 'Q', 'E'], tip: '主升 W 万箭齐发打消耗，副升 Q 射手的专注；E 只点一级。' },
  Caitlyn: { order: ['Q', 'W', 'E'], tip: '主升 Q 和平使者清线消耗，副升 W 约德尔诱捕器提高夹子威胁。' },
  Jinx: { order: ['Q', 'W', 'E'], tip: '主升 Q 枪炮交响曲，副升 W 震荡电磁波；E 夹子一级即可。' },
  Ezreal: { order: ['Q', 'E', 'W'], tip: '主升 Q 秘术射击，副升 E 奥术跃迁让位移更频繁，W 最后补。' },
  Kaisa: { order: ['Q', 'E', 'W'], tip: '主升 Q 艾卡西亚暴雨，副升 E 极限超载；W 主要用于叠被动和探视野。' },
  Lucian: { order: ['Q', 'E', 'W'], tip: '主升 Q 透体圣光，副升 E 冷酷追击缩短位移冷却。' },
  MissFortune: { order: ['Q', 'E', 'W'], tip: '主升 Q 一箭双雕打消耗，副升 E 枪林弹雨；W 被动最后补。' },
  Jhin: { order: ['Q', 'W', 'E'], tip: '主升 Q 曼舞手雷清尾刀与弹射，副升 W 致命华彩配合队友控制。' },
  Tristana: { order: ['E', 'Q', 'W'], tip: '主升 E 爆炸火花，副升 Q 急速射击；W 一级用于追击或逃生。' },
  Varus: { order: ['W', 'Q', 'E'], tip: '主升 W 枯萎箭袋强化普攻，副升 Q 穿刺之箭打蓄力消耗。' },
  Twitch: { order: ['E', 'Q', 'W'], tip: '主升 E 毒性爆发叠层伤害，副升 Q 埋伏隐身找机会。' },
  Xayah: { order: ['Q', 'E', 'W'], tip: '主升 Q 双刃清理兵线，副升 E 倒钩羽毛提高控制伤害。' },
  Sivir: { order: ['Q', 'W', 'E'], tip: '主升 Q 回旋之刃快速推线，副升 W 弹射清兵；E 一级防关键技能。' },
  Vayne: { order: ['W', 'Q', 'E'], tip: '主升 W 圣银弩箭，副升 Q 闪避突袭；E 一级用于拉开身位。' },
  KogMaw: { order: ['W', 'Q', 'E'], tip: '主升 W 生化弹幕提升射程和伤害，副升 Q 腐蚀唾液。' },
  Corki: { order: ['Q', 'E', 'W'], tip: '主升 Q 磷光炸弹，副升 E 格林机枪削减魔抗；W 主要作位移。' },
  Draven: { order: ['Q', 'W', 'E'], tip: '主升 Q 旋转飞斧，副升 W 血性冲刺提高接斧与追击频率。' },
  Kalista: { order: ['Q', 'E', 'W'], tip: '主升 Q 穿透，副升 E 撕裂提高拔矛伤害；W 幽灵哨兵一级即可。' },
  Samira: { order: ['Q', 'E', 'W'], tip: '主升 Q 交火，副升 E 狂飙提高连招和位移频率。' },
  Zeri: { order: ['Q', 'W', 'E'], tip: '主升 Q 电火迸射，副升 W 震荡电爆；E 一级用于穿墙调整位置。' },
  Smolder: { order: ['Q', 'W', 'E'], tip: '主升 Q 超级灼热龙息叠层，副升 W 和 E 的顺序可按对线压力调整。' },
  Senna: { order: ['Q', 'W', 'E'], tip: '主升 Q 黑暗洞灭，副升 W 无尽束缚；E 黑雾咒附一级用于团队伪装。' },
  Quinn: { order: ['Q', 'W', 'E'], tip: '主升 Q 炫目攻势，副升 W 敏锐感知；E 一级用于打断和拉开。' },
  Akshan: { order: ['Q', 'E', 'W'], tip: '主升 Q 去而复还，副升 E 骄行荡寇提高摆荡频率。' },
  Aphelios: { order: ['Q', 'E', 'W'], tip: '厄斐琉斯更看武器顺序：通用优先级 Q → E → W，连招熟练时按本局武器轮换调整。' },
  Graves: { order: ['Q', 'E', 'W'], tip: '下路格雷福斯通常主升 Q 穷途末路，副升 E 快速拔枪。' },
  Kayle: { order: ['Q', 'E', 'W'], tip: '下路凯尔可先升 Q 或 E 保对线，本表按 Q → E → W 的通用顺序。' },
  Nilah: { order: ['Q', 'E', 'W'], tip: '主升 Q 薄纱鞭，副升 E 断浪；W 一级挡住关键普攻。' },
  Seraphine: { order: ['Q', 'E', 'W'], tip: '下路萨勒芬妮主升 Q 清音消耗，副升 E 增幅节拍；W 一级护盾加速。' },
  Ziggs: { order: ['Q', 'W', 'E'], tip: '下路爆破鬼才主升 Q 弹跳炸弹，副升 W 或 E 按清线和自保需要调整。' },
  Swain: { order: ['Q', 'E', 'W'], tip: '下路斯维因主升 Q 解脱之触，副升 E 永不复行找先手。' },
  Veigar: { order: ['Q', 'W', 'E'], tip: '下路维迦主升 Q 黑暗祭祀叠层，副升 W 黑暗物质；E 事件视界一级控场。' },
};

export function normalizeActiveSkills(raw) {
  const levels = {};
  for (const key of SKILL_KEYS) {
    const entry = raw?.[key];
    const n = Number(entry?.abilityLevel ?? entry?.level ?? 0);
    levels[key] = Number.isFinite(n) ? Math.max(0, Math.min(key === 'R' ? 3 : 5, Math.floor(n))) : 0;
  }
  return levels;
}

// 非下路位置暂无人工逐英雄加点表：按位置给出通用顺序与口径提示，并明确标注「尚未人工核对」。
const ROLE_LABELS = { top: '上单', jungle: '打野', mid: '中单', adc: '下路', support: '辅助' };
const ROLE_FALLBACK_TIPS = {
  top: '这名英雄还不在人工整理的上单加点表里，先给出 Q → W → E 的通用顺序；上单战士/坦克常见主升 Q 或 E，请按你的熟练打法与对线压力灵活调整。',
  jungle: '这名英雄还不在人工整理的打野加点表里，先给出 Q → W → E 的通用顺序；打野常见先升清野最快的技能，请按英雄机制与熟练打法灵活调整。',
  mid: '这名英雄还不在人工整理的中单加点表里，先给出 Q → W → E 的通用顺序；中单常见主升核心输出技（多为 Q 或 E），请按英雄机制与对线压力灵活调整。',
  support: '这名英雄还不在人工整理的辅助加点表里，先给出 Q → W → E 的通用顺序；软辅常主升护盾/消耗技能、硬辅常主升先手技能，请按英雄机制与熟练打法灵活调整。',
};

export function skillOrderFor(champion, role = null) {
  const id = typeof champion === 'string' ? champion : champion?.apiId;
  // 下路（或未给位置时的旧调用）沿用人工整理的 ADC 加点表；其他位置不套用下路口径的条目。
  const isAdc = !role || role === 'adc';
  const curated = isAdc ? SKILL_ORDERS[id] : null;
  if (curated) return { order: curated.order, tip: curated.tip, source: '下路常见加点', verified: true };
  if (!isAdc) {
    return {
      order: ['Q', 'W', 'E'],
      tip: ROLE_FALLBACK_TIPS[role] || '这名英雄还不在人工整理的加点表里，先给出 Q → W → E 的通用顺序；请按你熟悉的出装和对线灵活调整。',
      source: `${ROLE_LABELS[role] || '通用'}通用顺序 · 尚未人工核对`,
      verified: false,
    };
  }
  return {
    order: ['Q', 'W', 'E'],
    tip: '这名英雄还不在人工整理的下路加点表里，先给出 Q → W → E 的通用顺序；请按你熟悉的出装和对线灵活调整。',
    source: '通用顺序 · 尚未人工核对',
    verified: false,
  };
}

function abilityName(champion, key) {
  return champion?.abilities?.find?.(a => a.key === key)?.name || ({ Q: '主要技能', W: '第二技能', E: '第三技能', R: '终极技能' }[key]);
}

/**
 * @param champion dataset 中的英雄（有 apiId / abilities）
 * @param ownLevel 官方 activePlayer.level
 * @param rawSkills 官方 activePlayer.abilities
 */
export function adviseSkillLevel(champion, ownLevel = 1, rawSkills = {}) {
  const level = Math.max(1, Math.min(18, Math.floor(Number(ownLevel) || 1)));
  const current = normalizeActiveSkills(rawSkills);
  const orderInfo = skillOrderFor(champion);
  const rCap = level >= 16 ? 3 : level >= 11 ? 2 : level >= 6 ? 1 : 0;
  let nextKey = null;
  if (current.R < rCap) nextKey = 'R';
  if (!nextKey) for (const key of orderInfo.order) {
    if (current[key] < 5) { nextKey = key; break; }
  }
  const spent = SKILL_KEYS.reduce((sum, key) => sum + current[key], 0);
  const points = Math.max(0, level - spent);
  const currentText = SKILL_KEYS.map(key => `${key}${current[key]}`).join(' · ');
  const orderText = ['R（6级起）', ...orderInfo.order].join(' › ');
  if (!nextKey) return {
    available: false, isMax: true, level, current, points, currentText, order: orderInfo.order, orderText,
    source: orderInfo.source, verified: orderInfo.verified, tip: orderInfo.tip, nextKey: null, key: null, name: '',
    title: '技能点已加满', detail: '当前等级已经不需要再分配技能点，保持站位与输出节奏。',
    voiceText: '技能点已满。',
  };
  const name = abilityName(champion, nextKey);
  const isUlt = nextKey === 'R';
  const title = `${isUlt ? '优先升大招' : '优先升级'} ${nextKey} · ${name}`;
  const reason = isUlt ? (current.R === 0 ? `你刚到 ${level} 级，有大招的时机别漏点。` : `新一轮大招等级解锁，先把它升上去。`) : orderInfo.tip;
  const detail = points > 0 ? `你当前有 ${points} 点可用技能点。${reason}` : `如果之后升级，优先把技能点给 ${nextKey}·${name}。${orderInfo.tip}`;
  // 语音只报按键：升Q / 升W / 升E / 升R；技能全名、主副系与原因只留在升级卡片的文字里。
  const voiceText = `升${nextKey}。`;
  return {
    available: true, isMax: false, level, current, points, currentText, order: orderInfo.order, orderText,
    source: orderInfo.source, verified: orderInfo.verified, tip: orderInfo.tip, nextKey, key: nextKey, name,
    title, detail, reason,
    voiceText,
  };
}
