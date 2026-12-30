// 本局符文与出装：OP.GG 下路高频页作底稿，按敌方阵容标签与己方保护做透明的情境微调。
// 这里只做规则推理，不联网；情境微调是训练建议，不冒充 OP.GG 胜率统计。

const PHYSICAL_ROLES = ['射手', '战士', '刺客'];
const DIVE_ROLES = ['刺客', '战士', '坦克'];
const DIVE_TAGS = ['GAP_CLOSE', 'DASH', 'PULL'];
const HARD_TAGS = ['STUN', 'KNOCKUP', 'SUPPRESSION', 'FEAR', 'CHARM', 'TAUNT', 'SLEEP', 'POLYMORPH', 'SUSPENSION', 'ROOT'];
const HEAL_TAGS = ['SUSTAIN'];
const PROTECT_TAGS = ['SHIELD', 'SHIELD_PEEL', 'SUSTAIN'];
const GW_ITEMS = ['3033', '6609', '3165'];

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
  const coreItems = rowsToItems(coreRow);
  const starterRow = base.starterItems?.[0] ?? null;
  const starterItems = rowsToItems(starterRow);
  const bootsRow = base.boots?.[0] ?? null;
  const boots = rowsToItems(bootsRow)[0] ?? null;
  const coreIds = new Set(coreItems.map(x => x.id));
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
  const isPhysicalBuild = c.roles.some(role => PHYSICAL_ROLES.includes(role));
  const isPrimaryCarry = roleKey === 'adc' || roleKey === 'mid';
  const isRangedCarry = roleKey === 'adc' || c.roles.includes('射手') || c.roles.includes('法师');
  const adaptations = [];
  const runeTweaks = [];
  const bootAlternatives = [];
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

  /* ---------- 装备：先看核心，再给带触发条件的反制位 ---------- */
  const sustainAsHeal = sustainNames.length >= 1;
  const severeHeal = sustainNames.length >= 2;
  const antiHealId = isPhysicalBuild ? '3033' : '3165';
  const antiHealItem = itemRef(antiHealId);
  if (isPrimaryCarry && sustainAsHeal && antiHealItem) {
    const existingGw = coreItems.find(item => GW_ITEMS.includes(item.id));
    const item = existingGw ?? antiHealItem;
    const high = severeHeal;
    let action;
    if (existingGw) action = `你的主流核心已经包含${existingGw.name}，本局保留即可；如果队友也覆盖了重伤，再和他们沟通是否需要让一个人换成纯伤害或纯穿透装。`;
    else if (high) action = `敌方有 ${sustainNames.length} 个回复点，建议把${item.name}纳入中后期方案，通常在攻速/暴击核心成型后补。不要第一件就裸出重伤，否则前两件伤害不足；如果回血点发育差，也可只让前排或辅助出重伤。`;
    else action = `敌方只有 ${names(sustainNames)} 这一个主要回复点。可以先把${item.name}当备选：若他发育好、回复很关键，再补在攻速/暴击核心之后；若他很穷或主要靠队友重伤，就先做纯伤害装。`;
    adaptations.push({
      id: 'antiheal', priority: high ? 'high' : 'medium', label: high ? '回复压制 · 优先反制' : '留意回复点 · 按需重伤', item,
      reason: `敌方 ${names(sustainNames)} 的${high ? `${sustainNames.length} 名英雄` : '技能组'}带有回复标签${high ? '，放着不管会把你的持续输出回掉。' : '；单点回复不一定要立刻牺牲输出。'}`,
      action, tradeoff: '重伤是功能位：敌方回血少时，纯穿透/暴击的伤害可能更高；若回血很多，则尽早重伤比多一件面板伤害更关键。',
    });
  }

  const mustPrioritizeHeal = severeHeal && isPhysicalBuild;
  if (roleKey === 'adc' && isPhysicalBuild && tankyNames.length >= 2 && !mustPrioritizeHeal) {
    const ldr = itemRef('3036');
    if (ldr) {
      const existingLdr = coreItems.find(item => item.id === '3036');
      const existingMortal = coreItems.find(item => item.id === '3033');
      let action;
      if (existingLdr) action = `你的主流核心路线已有${existingLdr.name}，敌方前排越厚，这件越有价值，保留。`;
      else if (existingMortal) action = `你的主流核心带${existingMortal.name}。敌方没有两个以上明显回复点时，可以把它换成${ldr.name}：纯打高生命前排的伤害更高；若那个回复点很肥，就保留凡性。`;
      else action = `敌方有 ${tankyNames.length} 名前排/战士，中后期给${ldr.name}留一个位置，通常替换一件纯防御或最弱的暴击散件。敌方回复很强时则反过来优先凡性的提醒，别再重复堆穿透。`;
      adaptations.push({
        id: 'tank', priority: tankyNames.length >= 3 ? 'high' : 'medium', label: '处理前排 · 护甲穿透', item: ldr,
        reason: `敌方 ${names(tankyNames)} 共 ${tankyNames.length} 名，属于高生命或前排定位，只堆攻速会被护甲与血量拖住。${ldr.name}同时提供护甲穿透和对额外生命值的伤害。`,
        action, tradeoff: '轻语位通常只保留一件：凡性偏功能（重伤），多米尼克偏打高额外生命。先看敌方谁最肥、回复是否多，别机械地两件都买。',
      });
    }
  }

  const burstPressure = assassinNames.length >= 1 || diveNames.length >= 3 || burstNames.length >= 2;
  if (isPrimaryCarry && burstPressure && isRangedCarry) {
    const ga = itemRef('3026');
    if (ga) {
      const existingGa = coreItems.find(item => item.id === '3026');
      const factors = [];
      if (assassinNames.length) factors.push(`${assassinNames.length} 名刺客（${names(assassinNames)}）`);
      if (diveNames.length >= 2) factors.push(`${diveNames.length} 名近身突进（${names(diveNames)}）`);
      if (burstNames.length >= 2) factors.push(`${burstNames.length} 名带爆发标签（${names(burstNames)}）`);
      adaptations.push({
        id: 'burst', priority: assassinNames.length >= 2 || diveNames.length >= 4 ? 'high' : 'medium', label: '防强杀 · 保住输出资格', item: ga,
        reason: `敌方有${factors.join('；')}。对你这种需要持续站桩的远程输出，被近身一套秒掉比慢慢掉血更致命。`,
        action: existingGa ? `你的主流核心路线已经包含${ga.name}，本局保留。` : `若敌方突进/刺客发育好，把${ga.name}放在第三至第五件的保命位。它给护甲和一次复活，但冷却很长，只负责兜底，不是鼓励你站到危险位置。`,
        tradeoff: '守护天使主要应对物理爆发与强开；敌方法师是主要经济点时，魔抗装更对路。复活期间需要队友接应，且它不减少控制时长。',
      });
    }
  }

  if (isPrimaryCarry && isPhysicalBuild && magicNames.length >= 2) {
    const maw = itemRef('3156');
    const wits = itemRef('3091');
    if (maw) {
      adaptations.push({
        id: 'magic', priority: 'medium', label: '敌方法术压力 · 魔抗输出装', item: maw, alternateItems: wits ? [wits] : [],
        reason: `敌方 ${names(magicNames)} 是法师定位，法术伤害占比会偏高；只堆护甲不解决法术爆发。${maw.name}提供魔抗、攻击力和低血量魔法护盾。`,
        action: `如果敌方 AP 已成型，可在第三或第四件考虑${maw.name}；若你主要靠普攻/攻击特效，${wits?.name ?? '智慧末刃'}是另一条更偏持续输出的魔抗路线。不要为了凑魔抗把两件都硬塞进六神。`,
        tradeoff: '会挤掉一件纯输出位，拖慢打肉速度；己方辅助出了魔抗光环或敌方 AP 很穷时，不必提前做。',
      });
    }
  }

  if (hardNames.length >= 3 || enemies.some(champion => hasTag(champion, 'SUPPRESSION'))) {
    const merc = itemRef('3111');
    if (merc && boots?.id !== '3111') bootAlternatives.push({
      item: merc, label: '控制密集时', priority: 'high',
      reason: `敌方 ${hardNames.length} 名英雄带硬控/定身（${names(hardNames)}）。${merc.name}增加魔抗并减少多数控制时长，但击飞、压制、悬空不能靠它解除，仍要靠站位和队友。`,
      tradeoff: `会失去${boots?.name ?? '主流鞋'}的攻速或其他收益；若敌方物理普攻压力更大，要比较${itemRef('3047')?.name ?? '铁板靴'}或保留主流鞋。`,
    });
  }
  if (physicalNames.length >= 2) {
    const steel = itemRef('3047');
    if (steel && boots?.id !== '3047') bootAlternatives.push({
      item: steel, label: '物理普攻压力大时', priority: 'medium',
      reason: `敌方 ${names(physicalNames)} 是物理输出定位，${steel.name}更侧重减免普攻伤害，对持续点人的射手与物理突进有用。`,
      tradeoff: `它主要减免普攻，对纯技能爆发与法术伤害帮助有限；换掉${boots?.name ?? '主流鞋'}也会损失攻速。`,
    });
  }
  if (slowNames.length >= 3 && hardNames.length < 3) {
    const swift = itemRef('3009');
    if (swift && boots?.id !== '3009') bootAlternatives.push({
      item: swift, label: '减速很多时', priority: 'low',
      reason: `敌方 ${names(slowNames)} 带减速标签，${swift.name}提高减速抗性，方便走位拉扯。`,
      tradeoff: '减速抗性不等于解硬控；若控多还是要优先考虑水银鞋，或干脆保留主流鞋靠站位。',
    });
  }
  bootAlternatives.sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.priority] - { high: 0, medium: 1, low: 2 }[b.priority]));

  // OP.GG's later-slot rows are common alternatives, never forced replacements.
  const usedIds = new Set([...coreIds, ...adaptations.flatMap(a => [a.item.id, ...(a.alternateItems ?? []).map(i => i.id)])]);
  const followUps = [];
  for (const [slot, label] of [['fourthItems', '第四件候选'], ['fifthItems', '第五件候选']]) {
    for (const row of base[slot] ?? []) {
      const item = itemRef(row[0][0]);
      if (!item || usedIds.has(item.id) || followUps.some(f => f.item.id === item.id)) continue;
      usedIds.add(item.id);
      followUps.push({ item, label, pickRate: row[4], play: row[2] });
      if (followUps.filter(f => f.label === label).length >= 2) break;
    }
  }
  followUps.sort((a, b) => (b.pickRate ?? 0) - (a.pickRate ?? 0));

  // 完整样本装备参考（核心/第四/第五/末件）：只供局内“偏离推荐出装”判定，不直接展示。
  const referenceIds = new Set();
  for (const row of [coreRow, ...(base.fourthItems ?? []), ...(base.fifthItems ?? []), ...(base.lastItems ?? [])]) {
    for (const id of row?.[0] ?? []) referenceIds.add(String(id));
  }
  const reference = [...referenceIds].map(itemRef).filter(Boolean);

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

  adaptations.sort((a, b) => ({ high: 0, medium: 1 }[a.priority] - { high: 0, medium: 1 }[b.priority]));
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
    build: {
      core: { items: coreItems, play: coreRow?.[2] ?? 0, pickRate: coreRow?.[4] ?? null, missing: !coreItems.length },
      starter: { items: starterItems, pickRate: starterRow?.[4] ?? null },
      boots: { item: boots, play: bootsRow?.[2] ?? 0, pickRate: bootsRow?.[4] ?? null },
      reference,
      followUps,
    },
    adaptations,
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
  if (b.followUps.length) lines.push('【OP.GG 后续位备选】' + b.followUps.map(f => `${f.item.name}（${f.label}，该栏样本占比 ${percent(f.pickRate)}）`).join('；') + '。');
  lines.push(`【说明】底稿是 OP.GG ${roleLabel}排位高频页；带“触发/微调/换鞋条件”的建议由阵容规则推导，不是 OP.GG 胜率结论，也不是自动出装脚本。根据实际发育、敌方谁是经济核心与当前客户端数值再调整。`);
  return lines;
}
