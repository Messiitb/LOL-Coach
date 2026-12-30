// 本局符文与出装：符文/召唤师技能以下路高频页作底稿；
// 装备推荐改由知识驱动的出装引擎（src/build-engine/）按 (英雄, 出装原型) 生成，
// 观测样本只作为本命原型与路线种子，胜率/选取率不参与评分。
import { recommendLoadout } from '../src/build-engine/index.mjs';

const PHYSICAL_ROLES = ['射手', '战士', '刺客'];
const DIVE_ROLES = ['刺客', '战士', '坦克'];
const DIVE_TAGS = ['GAP_CLOSE', 'DASH', 'PULL'];
const HARD_TAGS = ['STUN', 'KNOCKUP', 'SUPPRESSION', 'FEAR', 'CHARM', 'TAUNT', 'SLEEP', 'POLYMORPH', 'SUSPENSION', 'ROOT'];
const HEAL_TAGS = ['SUSTAIN'];
const PROTECT_TAGS = ['SHIELD', 'SHIELD_PEEL', 'SUSTAIN'];
const hasTag = (champion, tag) => champion.abilities.some(a => a.tags.includes(tag));
const hasAny = (champion, tags) => tags.some(t => hasTag(champion, t));
const names = list => list.map(c => c.name).join('、');
const commaNumber = value => Number(value ?? 0).toLocaleString('en-US');
const percent = value => (Number.isFinite(value) ? `${Math.round(value * 100)}%` : '');

function sampleProfile(play, roleLabel) {
  if (play >= 10000) return { tone: 'good', label: `${roleLabel}主流样本`, note: '' };
  if (play >= 1000) return { tone: 'ok', label: '有参考样本', note: '' };
  if (play >= 100) return { tone: 'warn', label: '样本偏少', note: `该英雄出现在${roleLabel}位置的排位样本只有 ${commaNumber(play)} 场，下面是以少量对局为底稿的方向参考，不代表稳定主流。若想看常规上分出装，建议优先选择本位置常见且熟练的英雄。` };
  return { tone: 'danger', label: '极小样本', note: `该英雄出现在${roleLabel}位置的排位样本只有 ${commaNumber(play)} 场，符文与装备可能来自绝活哥的非常规玩法，不能当作主流推荐。若想看常规上分出装，建议优先选择本位置常见且熟练的英雄。` };
}

export function buildRecommendation(result, buildsData, role = 'adc') {
  if (!result?.myAdc || !buildsData?.champions) return null;
  const c = result.myAdc;
  const roleNames = { top: '上单', jungle: '打野', mid: '中单', adc: '下路', support: '辅助' };
  const roleKey = roleNames[role] ? role : 'adc';
  const roleLabel = roleNames[roleKey];
  const base = buildsData.byRole?.[roleKey]?.[c.id] ?? (roleKey === 'adc' ? buildsData.champions[c.id] : null);
  if (!base) return null;
  const items = buildsData.items ?? {};
  const runeMeta = buildsData.runes ?? {};
  const trees = buildsData.trees ?? {};
  const stats = buildsData.statMods ?? {};
  const spellMeta = buildsData.summonerSpells ?? {};

  const itemRef = id => {
    const meta = items[String(id)];
    if (!meta) return null;
    return { id: String(id), name: meta.name, gold: meta.gold, description: meta.description, icon: `./assets/build-icons/items/${id}.png` };
  };
  const runeRef = id => {
    const meta = runeMeta[Number(id)];
    if (!meta) return null;
    return { id: Number(id), name: meta.name, description: meta.short || meta.long || '', icon: `./${meta.icon}` };
  };
  const spellRef = id => {
    const meta = spellMeta[String(id)];
    if (!meta) return null;
    return { id: String(id), name: meta.name, description: meta.description || '', icon: `./${meta.icon}` };
  };
  const rowsToItems = row => (row ? row[0].map(itemRef).filter(Boolean) : []);
  const coreRow = base.coreItems?.[0] ?? null;
  const starterRow = base.starterItems?.[0] ?? null;
  const runes = base.runes;
  const sample = { play: base.play ?? 0, pickRate: base.pickRate, win: base.win, ...sampleProfile(base.play ?? 0, roleLabel) };

  const primaryRunes = runes.primaryRuneIds.map(runeRef).filter(Boolean);
  const secondaryRunes = runes.secondaryRuneIds.map(runeRef).filter(Boolean);
  const primaryTree = { id: runes.primaryPageId, name: runes.primaryPageName, icon: `./${trees[runes.primaryPageId]?.icon ?? 'assets/build-icons/runes/8000.png'}` };
  const secondaryTree = { id: runes.secondaryPageId, name: runes.secondaryPageName, icon: `./${trees[runes.secondaryPageId]?.icon ?? 'assets/build-icons/runes/8000.png'}` };
  const shards = runes.statModIds.map(id => ({ id: Number(id), ...(stats[String(id)] ?? { name: `属性碎片 ${id}`, description: '' }) }));

  const enemies = result.enemies.map(card => card.champion);
  const allies = result.allies.map(card => card.champion);
  const enemiesWith = tags => enemies.filter(champion => hasAny(champion, tags));
  const sustainNames = enemiesWith(HEAL_TAGS);
  const hardNames = enemiesWith(HARD_TAGS);
  const assassinNames = enemies.filter(champion => champion.roles.includes('刺客'));
  const diveNames = enemies.filter(champion => DIVE_ROLES.some(role => champion.roles.includes(role)) && hasAny(champion, DIVE_TAGS));
  const burstNames = enemiesWith(['BURST']);
  const magicNames = enemies.filter(champion => champion.roles.includes('法师'));
  const physicalNames = enemies.filter(champion => PHYSICAL_ROLES.some(role => champion.roles.includes(role)));
  const tankyNames = enemies.filter(champion => champion.roles.includes('坦克') || champion.roles.includes('战士'));
  const slowNames = enemiesWith(['SLOW']);
  const allyProtectors = allies.filter(champion => hasAny(champion, PROTECT_TAGS));

  const pressureHigh = hardNames.length >= 3 || diveNames.length >= 3 || assassinNames.length >= 1 || burstNames.length >= 2;
  const isRangedCarry = roleKey === 'adc' || c.roles.includes('射手') || c.roles.includes('法师');
  const runeTweaks = [];
  const allySynergy = [];

  /* ---------- 符文：先保留主流页，再给有明确触发条件的微调 ---------- */
  if (pressureHigh && runes.primaryPageId !== 8400) {
    const targetIds = [8473, hardNames.length >= 2 ? 8242 : allyProtectors.length >= 2 ? 8453 : 8444];
    const alreadyResolve = runes.secondaryPageId === 8400;
    const existing = runes.secondaryRuneIds;
    const missing = targetIds.filter(id => !existing.includes(id));
    if (missing.length) {
      const targets = targetIds.map(runeRef).filter(Boolean);
      const to = targets.map(r => r.name).join(' + ');
      const from = alreadyResolve
        ? runeRef(existing.find(id => !targetIds.includes(id)))?.name ?? runes.secondaryRuneNames.join(' + ')
        : `${runes.secondaryPageName}（${runes.secondaryRuneNames.join(' + ')}）`;
      const factors = [];
      if (hardNames.length >= 3) factors.push(`${hardNames.length} 名英雄带硬控或定身（${names(hardNames)}）`);
      if (diveNames.length >= 3) factors.push(`${diveNames.length} 名英雄有近身突进（${names(diveNames)}）`);
      if (assassinNames.length >= 1) factors.push(`刺客定位：${names(assassinNames)}`);
      if (burstNames.length >= 2) factors.push(`${burstNames.length} 名英雄带爆发标签（${names(burstNames)}）`);
      let explanation;
      if (targetIds.includes(8242)) explanation = `${targetIds.includes(8473) ? '骸骨镀层挡下突进后的前三段英雄伤害，' : ''}坚定在你被控时和之后 2 秒补双抗；它提升被连控后的容错，不会缩短控制时间。`;
      else if (targetIds.includes(8453)) explanation = `${targetIds.includes(8473) ? '骸骨镀层挡下突进后的前三段英雄伤害；' : ''}复苏增强治疗与护盾，并在低血量时放大队友对你的保护，和己方 ${allyProtectors.length} 名带保护/回复手段的队友有配合。`;
      else explanation = `${targetIds.includes(8473) ? '骸骨镀层挡下突进后的前三段英雄伤害；' : ''}复苏之风在受到英雄伤害后持续回血，更偏向抵挡消耗。`;
      runeTweaks.push({
        kind: 'secondary', priority: 'high',
        title: alreadyResolve ? `副系同系替换：${from} → ${targets.filter(r => missing.includes(r.id)).map(r => r.name).join(' + ')}` : `生存向变型：${runes.secondaryPageName}副系 → 坚决副系`,
        from, to, targets, icons: targets.filter(r => missing.includes(r.id)),
        reason: `触发：${factors.join('；')}。${explanation}`,
        tradeoff: alreadyResolve
          ? '同系替换也会失去被换掉符文的收益；这是按阵容做的保命向取舍，并非 OP.GG 的高样本新流派。上面仍保留主流页。'
          : `这会舍弃${runes.secondaryPageName}副系的${runes.secondaryRuneNames.join(' + ')}；属于面对高压阵容的生存向取舍，不是 OP.GG 高样本固定页。上面仍是默认主流页，不要把它当唯一答案。`,
      });
    }
  }

  const primaryIds = runes.primaryRuneIds;
  const lastPrecision = primaryIds.length >= 4 ? primaryIds[3] : null;
  if (isRangedCarry && runes.primaryPageId === 8000 && [8014, 8017, 8299].includes(lastPrecision) && tankyNames.length >= 2 && lastPrecision !== 8017) {
    const fromRune = runeRef(lastPrecision);
    const toRune = runeRef(8017);
    if (fromRune && toRune) runeTweaks.push({
      kind: 'row', priority: 'medium', title: `把${fromRune.name}换成${toRune.name}`, from: fromRune.name, to: toRune.name, targets: [toRune], icons: [toRune],
      reason: `敌方有 ${tankyNames.length} 名前排/战士（${names(tankyNames)}）。砍倒对生命值高于 60% 的英雄提高伤害，更能针对高血量前排；若敌方实际发育最好的是脆皮，收益会降低。`,
      tradeoff: '这是按敌方定位做的规则微调，不是高样本新流派；主流页仍保留。', 
    });
  }
  if (pressureHigh && runes.statModIds.includes(5001)) {
    const fixed = stats['5011'];
    if (fixed) runeTweaks.push({
      kind: 'shard', priority: 'medium', title: '成长生命值 → 固定生命值 +65', from: stats['5001']?.name ?? '成长生命值', to: fixed.name, targets: [], icons: [],
      reason: '你判断对线期就可能被强开、越塔或一套带走？成长生命值要到高等级才追上来；最后一行换成固定生命值，前期更直接。若敌方主要是消耗、对线平稳，成长生命值的中后期收益更好。',
      tradeoff: '属于对线求稳的情境向替换，不是高样本流派；通常保留 OP.GG 的成长生命值也完全合理。',
    });
  }

  /* ---------- 装备：知识驱动出装引擎（推荐单元 = 英雄 × 出装原型） ---------- */
  const seedCore = (coreRow?.[0] ?? []).map(String);
  const seedPool = [
    ...(base.fourthItems ?? []), ...(base.fifthItems ?? []), ...(base.lastItems ?? []),
  ].flatMap(row => (row?.[0] ?? []).map(String));
  const observedStarterIds = (starterRow?.[0] ?? []).map(String);
  const equipment = recommendLoadout({
    buildsData, champion: c, roleKey, seedCore, seedPool, enemies, allies,
    starterIdFallback: observedStarterIds.length ? observedStarterIds : null,
  });
  if (!equipment) return null;
  const engineCoreItems = equipment.coreIds.map(itemRef).filter(Boolean);
  const engineStarterItems = equipment.starterIds.map(itemRef).filter(Boolean);
  const engineBootRef = equipment.bootId ? itemRef(equipment.bootId) : null;
  const bootMatchRow = (base.boots ?? []).find(row => String(row?.[0]?.[0] ?? '') === equipment.bootId) ?? null;
  const engineFollowUps = equipment.followUps.map(f => {
    const item = itemRef(f.id);
    return item ? { item, label: f.label, pickRate: f.pickRate, play: f.play, reason: f.reason } : null;
  }).filter(Boolean);
  const engineAdaptations = equipment.adaptations.map(a => {
    const item = itemRef(a.itemId);
    if (!item) return null;
    return {
      id: a.id, priority: a.priority, label: a.label, item, need: a.need,
      alternateItems: (a.alternateItemIds ?? []).map(itemRef).filter(Boolean),
      reason: a.reason, action: a.action, tradeoff: a.tradeoff,
    };
  }).filter(Boolean);
  const bootAlternatives = equipment.bootAlternatives.map(b => {
    const item = itemRef(b.itemId);
    if (!item) return null;
    return { item, label: b.label, priority: b.priority, reason: b.reason, tradeoff: b.tradeoff };
  }).filter(Boolean);
  const reference = equipment.referenceIds.map(itemRef).filter(Boolean);

  /* ---------- 己方阵容：保护是容错加分项，不拿来抵消敌方的硬控与爆发 ---------- */
  if (pressureHigh && allyProtectors.length > 0) {
    const protectors = names(allyProtectors);
    let text;
    if (runes.primaryPageId === 8400) {
      text = `己方 ${protectors} 带护盾、保护或回复手段，能提高你的容错；你的主系已是坚决，保留底稿，不因队友保护而强行改页。队友的保护不能替代走位，也不能解除你身上的控制。`;
    } else if (hardNames.length >= 2) {
      text = `己方 ${protectors} 带护盾、保护或回复手段，能提高你的容错；但敌方有 ${hardNames.length} 名英雄带硬控或定身，所以这里仍优先骸骨镀层 + 坚定，不把生存全押在队友及时给盾上。只有敌方控制压力更小、己方保护更足时，才会改用复苏来放大护盾与治疗。`;
    } else if (allyProtectors.length >= 2) {
      text = `己方 ${protectors} 都能提供护盾、保护或回复，且敌方硬控或定身不足 2 名，所以第二枚坚决系符文优先复苏，放大队友对你的治疗与护盾；骸骨镀层仍用于吃下第一波近身伤害。`;
    } else {
      text = `己方 ${protectors} 能提供保护或回复，但只有 1 名带保护标签的队友；这里仍选适用面更广的复苏之风，不把单名队友的保护当成必出复苏的理由。`;
    }
    allySynergy.push({ title: '己方保护怎么算进这套出法', text });
  }

  const spellSource = base.summonerSpells ?? null;
  const spellList = (spellSource?.ids ?? []).map(spellRef).filter(Boolean);
  const summonerSpells = spellList.length ? {
    list: spellList,
    play: spellSource.play ?? 0,
    win: spellSource.win ?? 0,
    pickRate: spellSource.pickRate ?? null,
  } : null;
  return {
    champion: c, role: roleKey, roleLabel, sample, generatedAt: buildsData.generatedAt, patch: buildsData.patch, source: buildsData.source, notice: buildsData.notice,
    lowSample: sample.tone === 'warn' || sample.tone === 'danger', warning: sample.note,
    runes: { primaryTree, secondaryTree, primaryRunes, secondaryRunes, keystone: primaryRunes[0] ?? null, shards },
    summonerSpells,
    runeTweaks, bootAlternatives, allySynergy,
    archetypes: equipment.plans,
    build: {
      engine: equipment.engine,
      planId: equipment.planId,
      planName: equipment.planName,
      core: { items: engineCoreItems, play: coreRow?.[2] ?? 0, pickRate: coreRow?.[4] ?? null, missing: !engineCoreItems.length },
      starter: { items: engineStarterItems, pickRate: starterRow?.[4] ?? null, source: observedStarterIds.length ? 'sample' : 'knowledge' },
      boots: { item: engineBootRef, play: bootMatchRow?.[2] ?? 0, pickRate: bootMatchRow?.[4] ?? null, reason: equipment.bootReason },
      reference,
      followUps: engineFollowUps,
    },
    adaptations: engineAdaptations,
    enemyProfile: { sustain: names(sustainNames), hard: names(hardNames), assassins: names(assassinNames), dive: names(diveNames), burst: names(burstNames), magic: names(magicNames), physical: names(physicalNames), tanky: names(tankyNames), slow: names(slowNames), allyProtectors: names(allyProtectors) },
  };
}

export function formatLoadoutBrief(rec, includeRunes = true) {
  if (!rec) return [];
  const r = rec.runes;
  const roleLabel = rec.roleLabel ?? '下路';
  const lines = ['', includeRunes ? '五、本局符文与出装参考' : '五、本局出装参考', `【位置】${roleLabel} · ${rec.champion.name}`];
  if (includeRunes) {
    lines.push('【底稿】' + rec.source + '，抓取日 ' + rec.generatedAt + `；该英雄${roleLabel}样本 ` + commaNumber(rec.sample.play) + ' 场（' + rec.sample.label + '）。');
    if (rec.warning) lines.push('【样本提醒】' + rec.warning);
  }
  if (includeRunes) {
    lines.push(`【主流符文】${r.primaryTree.name}系：${r.primaryRunes.map(x => x.name).join(' / ')}；${r.secondaryTree.name}系：${r.secondaryRunes.map(x => x.name).join(' / ')}；属性：${r.shards.map(x => x.name).join(' / ')}。`);
    if (rec.summonerSpells?.list?.length) lines.push(`【召唤师技能】${rec.summonerSpells.list.map(x => x.name).join(' + ')}（该英雄下路样本 ${commaNumber(rec.summonerSpells.play)} 场，占 ${percent(rec.summonerSpells.pickRate)}；双招会随对手与版本微调）。`);
    for (const t of rec.runeTweaks) lines.push(`- 符文微调｜${t.title}：${t.reason} 代价/性质：${t.tradeoff}`);
    for (const s of rec.allySynergy ?? []) lines.push(`- 己方影响｜${s.title}：${s.text}`);
  }
  const b = rec.build;
  lines.push('【核心路线】' + (b.core.missing ? `${roleLabel}样本没有可用的完整核心路线；不要硬套，请按熟练流派与局势选择。` : b.core.items.map(x => x.name).join(' → ')));
  lines.push('【出门装】' + (b.starter.items.length ? b.starter.items.map(x => x.name).join(' + ') : '该样本暂无记录') + '；【主流鞋】' + (b.boots.item?.name ?? '暂无记录') + '。');
  for (const a of rec.adaptations) lines.push(`- ${a.priority === 'high' ? '优先' : '按需'}｜${a.label}：${a.item.name}。原因：${a.reason} 怎么用：${a.action} 代价：${a.tradeoff}`);
  for (const s of rec.bootAlternatives) lines.push(`- 换鞋条件｜${s.label}：${s.item.name}。${s.reason} 代价：${s.tradeoff}`);
  if (b.followUps.length) lines.push('【后续位备选 · 出装引擎】' + b.followUps.map(f => `${f.item.name}（${f.label}）`).join('；') + '。');
  lines.push(`【说明】符文与样本底稿来自 OP.GG ${roleLabel}排位高频页；装备推荐由知识驱动出装引擎按 (英雄, 出装原型) 生成（物品/英雄标签与阵容需求评分，不使用胜率），带“触发/换鞋条件”的说明是规则推导，不是胜率结论，也不是自动出装脚本。根据实际发育、敌方谁是经济核心与当前客户端数值再调整。`);
  return lines;
}
