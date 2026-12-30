// 对线教练：只读取本地英雄技能标签、被动/技能中文名和位置，不联网。
// 输出的是可执行的赛前/对线期检查清单，不是实时局势预测，也不代表版本强度排行。

const HARD_CC = ['STUN', 'ROOT', 'KNOCKUP', 'SUPPRESSION', 'FEAR', 'CHARM', 'TAUNT', 'SLEEP', 'POLYMORPH', 'SUSPENSION'];
const CATCH_CC = ['STUN', 'ROOT', 'FEAR', 'CHARM', 'TAUNT', 'SLEEP', 'SUSPENSION', 'SUPPRESSION'];
const MOVEMENT = ['GAP_CLOSE', 'DASH'];
const PROTECT = ['SHIELD', 'SHIELD_PEEL', 'SUSTAIN'];

// 英雄打法倾向：来自长期稳定的技能形态，不表示 2026-12 的具体强度、胜率或梯度。
const EARLY_MARKSMEN = new Set(['Draven', 'Caitlyn', 'MissFortune', 'Lucian', 'Kalista', 'Tristana', 'Varus', 'Ashe', 'Corki', 'Quinn', 'Samira', 'Graves', 'Jayce', 'Jhin']);
const POKE_MARKSMEN = new Set(['Caitlyn', 'Ashe', 'Varus', 'Ezreal', 'MissFortune', 'Jayce', 'Jhin', 'Corki', 'Senna']);
const ALLIN_MARKSMEN = new Set(['Draven', 'Tristana', 'Lucian', 'Kalista', 'Samira', 'Quinn', 'Vayne', 'Graves']);
const LATE_MARKSMEN = new Set(['Jinx', 'KogMaw', 'Twitch', 'Vayne', 'Kaisa', 'Aphelios', 'Xayah', 'Sivir', 'Zeri', 'Smolder', 'Kayle', 'Senna', 'Yunara']);
const SHORT_RANGE_MARKSMEN = new Set(['Lucian', 'Vayne', 'Samira', 'Kaisa', 'KogMaw', 'Quinn', 'Graves', 'Tristana']);
const ROAM_THREATS = new Set(['TwistedFate', 'Galio', 'Pantheon', 'Taliyah', 'AurelionSol', 'Ryze', 'Kassadin']);

const tagsOf = champion => new Set((champion?.abilities ?? []).flatMap(a => a.tags));
const hasAny = (champion, tags) => champion.abilities.some(a => a.tags.some(t => tags.includes(t)));
const picks = (champion, tags) => champion?.abilities.filter(a => a.tags.some(t => tags.includes(t))) ?? [];
const namesOf = abilities => abilities.map(a => `${a.key}·${a.name}`).join('、');

function adcIdentity(champion) {
  if (!champion) return null;
  const id = champion.apiId;
  const labels = [];
  if (!champion.roles.includes('射手')) {
    if (champion.roles.includes('法师')) labels.push('技能型下路');
    else if (champion.roles.includes('刺客')) labels.push('贴脸抢节奏');
    else if (champion.roles.includes('战士')) labels.push('近战对拼');
    else labels.push('非常规下路');
  }
  if (EARLY_MARKSMEN.has(id)) labels.push('前期压制');
  if (POKE_MARKSMEN.has(id)) labels.push('技能消耗');
  if (ALLIN_MARKSMEN.has(id)) labels.push('连续对拼');
  if (LATE_MARKSMEN.has(id)) labels.push('发育核心');
  if (SHORT_RANGE_MARKSMEN.has(id)) labels.push('射程偏短');
  if (!labels.length) labels.push('常规射手节奏');
  return { labels: [...new Set(labels)] };
}

function supportProfile(champion) {
  if (!champion) return null;
  const tags = tagsOf(champion);
  const pulls = picks(champion, ['PULL']);
  const engage = champion.abilities.filter(a => a.tags.includes('GAP_CLOSE') && (a.tags.some(t => HARD_CC.includes(t)) || champion.roles.some(r => ['坦克', '战士'].includes(r))));
  const cc = picks(champion, [...new Set([...HARD_CC, 'PULL', 'BLIND', 'SILENCE'])]);
  const hardCatch = picks(champion, CATCH_CC);
  const protection = picks(champion, PROTECT);
  const mage = champion.roles.includes('法师');
  let key = 'other';
  if (pulls.length) key = 'hook';
  else if (engage.length) key = 'engage';
  else if (hardCatch.length && mage && !tags.has('SUSTAIN') && !tags.has('POLYMORPH')) key = 'catch';
  else if (protection.length) key = 'protect';
  else if (hardCatch.length) key = 'catch';
  else if (mage) key = 'mage';
  else if (champion.roles.some(r => ['坦克', '战士', '刺客'].includes(r))) key = 'engage';
  const meta = {
    engage: { label: '强开/找先手', abilities: [...engage, ...hardCatch] },
    hook: { label: '钩子/拉拽点名', abilities: pulls },
    protect: { label: '护盾/回复保护', abilities: protection },
    catch: { label: '控制抓失误', abilities: hardCatch },
    mage: { label: '技能消耗/推线', abilities: cc.length ? cc : champion.abilities.slice(0, 2) },
    other: { label: '功能型辅助', abilities: cc.slice(0, 2) },
  }[key];
  const uniqueAbilities = [...new Map(meta.abilities.map(a => [a.key, a])).values()].slice(0, 2);
  const cn = champion.name;
  const readByKey = {
    engage: `${cn} 会用先手控制配合射手集火。第一轮别站进 ${namesOf(uniqueAbilities) || '先手技能'} 的范围；先手交空后的几秒，才是可以前压换血的窗口。`,
    hook: `${cn} 的 ${namesOf(uniqueAbilities) || '钩子技能'} 是远距离点名技能。把兵线当掩体、与残血小兵错位，别站在技能极限距离；没闪现时更要躲在辅助身后。`,
    protect: `${cn} 会用 ${namesOf(uniqueAbilities) || '护盾或回复'} 拉长换血。不要零散地送伤害，想打就配合辅助一次打深；先逼掉保护技能，再决定追不追。`,
    catch: `${cn} 的 ${namesOf(uniqueAbilities) || '控制技能'} 是抓走位失误的起点。别第一个吃控；她技能交空后再出塔前，被命中时注意敌方射手能否跟上伤害。`,
    mage: `${cn} 靠技能磨血和推线。保持与辅助错位，别站在小兵堆里一起吃范围技能；被压到塔下时先保血吃经验，不要硬接第二套。`,
    other: `${cn} 的直接硬控标签不多，但仍会用 ${namesOf(uniqueAbilities) || '技能与普攻'} 配合射手；别因为不是坦克辅助就低估消耗。`,
  };
  return { key, label: meta.label, labels: mage && key !== 'mage' ? [meta.label, '技能推线'] : [meta.label], abilities: uniqueAbilities, read: readByKey[key] };
}

function stanceFor({ own, ownId, allyProfile, enemyAdc, enemyAdcId, enemySupport, enemyProfile }) {
  const ownEarly = EARLY_MARKSMEN.has(own.apiId);
  const ownAllin = ALLIN_MARKSMEN.has(own.apiId);
  const ownPoke = POKE_MARKSMEN.has(own.apiId);
  const allyWindow = ['engage', 'hook', 'catch', 'mage'].includes(allyProfile?.key);
  const ownAggro = ownEarly || (allyWindow && (ownAllin || allyProfile?.key === 'engage' || allyProfile?.key === 'hook')) || (allyProfile?.key === 'mage' && ownPoke);
  const enemyEarly = enemyAdc ? EARLY_MARKSMEN.has(enemyAdc.apiId) : false;
  const enemyAllin = enemyAdc ? ALLIN_MARKSMEN.has(enemyAdc.apiId) : false;
  const enemySupportAggro = ['engage', 'hook', 'catch', 'mage'].includes(enemyProfile?.key);
  const enemyAggro = enemyEarly || (enemySupportAggro && (enemyAllin || ['engage', 'hook'].includes(enemyProfile?.key))) || (enemyAdcId?.labels.includes('技能消耗') && enemyProfile?.key === 'mage');
  const enemyNames = [enemyAdc, enemySupport].filter(Boolean).map(c => c.name).join(' + ') || '尚未补齐的敌方下路';
  const ownNames = [own.name, ...(allyProfile ? [allyProfile.n] : [])].join(' + ');
  const partial = !(enemyAdc && enemySupport);
  let key, label, headline, summary;
  if (ownAggro && enemyAggro) {
    key = 'trade'; label = '正面对话 · 先算账再接团'; headline = '有来有回，接第一手之前先算账';
    summary = `双方下路都有主动发难的条件：${ownNames} 对 ${enemyNames}。别把“能打”当成“每波都打”——先看辅助关键技能、双方血量和等级，以及敌方打野的位置。第一手占到便宜就收，不追到塔前。`;
  } else if (ownAggro) {
    key = 'pressure'; label = '主动窗口 · 抢线权而不是硬追'; headline = '主动抢线权，把优势换成资源';
    summary = `你方 ${ownNames} 更容易先拿到换血或兵线主动权，对面 ${enemyNames} 前期相对更需要发育。目标是把线权换成补刀差、塔皮和先回城，不是没视野越线硬杀；对手的保命技能没交干净时，见好就收。`;
  } else if (enemyAggro) {
    key = 'safe'; label = '抗压窗口 · 先保命再补刀'; headline = '先稳住血量，再等反打窗口';
    summary = `敌方 ${enemyNames} 的前期先手或消耗更直接，而你方 ${own.name} 更需要等级与装备。前几级的目标不是单杀：保住血量、吃满经验、把线控在安全位置，等对面关键技能交空或己方打野到下半区再反击。${partial ? '敌方下路还没选全，补齐后判断会更细。' : ''}`;
  } else {
    key = 'develop'; label = '发育对局 · 细节决定谁先成型'; headline = '耐心处理兵线，先到装备点';
    summary = `两边前期都不算强攻型，这更像补刀、兵线位置和回城节奏的较量。谁能少漏炮车、先把线送进对面塔再回城，谁就更容易先拿到第一件成装。${partial ? '敌方下路尚未选全，先按你方英雄的节奏执行，补齐后这里会自动更新。' : '不要为了压一个兵把血量送给无视野的 2v3。'}`;
  }
  return { key, label, headline, summary };
}

export function buildLanePlan(dataset, state, result) {
  if (!result?.myAdc) return null;
  const byId = new Map(dataset.champions.map(c => [c.id, c]));
  const pick = id => byId.get(id) ?? null;
  const own = result.myAdc;
  const allySupport = pick(state.allyIds?.[3]);
  const enemyAdc = pick(state.enemyIds?.[3]);
  const enemySupport = pick(state.enemyIds?.[4]);
  const enemyJungle = pick(state.enemyIds?.[1]);
  const enemyMid = pick(state.enemyIds?.[2]);
  const ownId = adcIdentity(own);
  const enemyAdcId = adcIdentity(enemyAdc);
  const allyProfile = supportProfile(allySupport);
  if (allyProfile) allyProfile.n = allySupport.name;
  const enemyProfile = supportProfile(enemySupport);
  if (enemyProfile) enemyProfile.n = enemySupport.name;
  const stance = stanceFor({ own, ownId, allyProfile, enemyAdc, enemyAdcId, enemySupport, enemyProfile });
  const ownTags = tagsOf(own);
  const enemyBot = [enemyAdc, enemySupport].filter(Boolean);
  const enemyBotTags = new Set(enemyBot.flatMap(c => [...tagsOf(c)]));
  const phases = [];
  const cautions = [];
  const cautionSeen = new Set();
  const addCaution = (tone, title, text) => {
    if (!title || cautionSeen.has(title) || cautions.length >= 6) return;
    cautionSeen.add(title);
    cautions.push({ tone, title, text });
  };

  /* ---------- 分阶段：把通用基本功与本局阵容的触发条件拼在一起 ---------- */
  const levelOne = [];
  levelOne.push('让辅助先站到你与敌方之间，自己站在兵线侧后方补尾刀。远程兵、炮车残血时再上前，补完就退，别在敌方圆兵堆里换血。');
  if (enemyProfile?.key === 'hook') levelOne.push(`${enemySupport.name} 有拉拽点名：兵线就是掩体，别贴着残血小兵站；辅助没站好安全位置时，宁可漏一个兵。`);
  else if (enemyProfile?.key === 'engage') levelOne.push(`${enemySupport.name} 很可能 1 级就找先手。看清她学的技能，不要为了一个近战兵走进 ${namesOf(enemyProfile.abilities)} 的起手范围。`);
  else if (enemyProfile?.key === 'mage') levelOne.push(`对 ${enemySupport.name} 的消耗要有耐心：别和小兵站成一条线，躲掉第一轮技能再出来补刀。`);
  if (allyProfile?.key === 'mage') levelOne.push(`${allySupport.name} 技能推线时跟着抢第一波经验；她技能交空时不要自己往前站。`);
  if (allyProfile?.key === 'engage' || allyProfile?.key === 'hook') levelOne.push(`${allySupport.name} 有先手能力：1级先配合清兵，别隔着自己兵线追人；她命中后再跟伤害。`);
  if (ownId.labels.includes('射程偏短')) levelOne.push(`${own.name} 手偏短：补刀前先数身边有几个敌方小兵，辅助没给压力时不要站到敌方射程里。`);

  const levelTwo = [];
  levelTwo.push('抢 2 是下路第一个节点：第一波兵清完就收枪，第二波小兵到线会先升 2。敌方先到 2 就退半步，自己先到 2 才有资格前压。');
  if (allyProfile?.key === 'engage' || allyProfile?.key === 'hook') levelTwo.push(`抢到 2 级是 ${allySupport.name} 的先手窗口：可以跟控制打一套，但先确认敌方打野不在下半区，不越兵线追到防御塔范围。`);
  if (enemyProfile?.key === 'engage' || enemyProfile?.key === 'hook') levelTwo.push(`敌方到 2 后多了先手威胁：${namesOf(enemyProfile.abilities)} 还在时，站位别和辅助脱节，先保住闪现已有的位置。`);
  if (enemyAdcId?.labels.includes('前期压制') || enemyAdcId?.labels.includes('连续对拼')) levelTwo.push(`${enemyAdc.name} 愿意跟你打到底：换血尝试要短，占到一次普攻或技能便宜就拉回；双招没优势就别反打第二套。`);
  if (stance.key === 'safe') levelTwo.push('即使先到 2，也不要和强势组合硬拼到底；打出一波血线优势就收兵，把经验差与血量优势留给下一波。');

  const midPhase = [];
  midPhase.push('3—4 级看敌方打野第一轮动向：兵线推到敌方塔前时，在河道口和己方三角草补视野；没看到敌方打野信息就默认他可能来，不要无视野压线。');
  if (enemyJungle && (hasAny(enemyJungle, [...MOVEMENT, 'STEALTH']) || enemyJungle.roles.includes('刺客'))) {
    const dive = picks(enemyJungle, [...MOVEMENT, 'STEALTH']).slice(0, 1);
    midPhase.push(`敌方打野 ${enemyJungle.name}${dive.length ? ` 有 ${dive[0].key}·${dive[0].name} 等进场手段` : '可能会主动抓下'}：他第一次刷到下半区、以及你方把线压在敌塔前时，是最该收手的两个时刻。`);
  }
  if (allySupport) midPhase.push(`回城前先处理兵线：能推就把线送进敌方塔，不能推就召回辅助一起保塔下补刀。第一次回家尽量把金币换成成装组件，别让塔白吃一波兵。`);
  else midPhase.push('回城前先处理兵线：血蓝见底就早点回，别为了多吃两个兵交掉双招；辅助不在时不要独自把线压在敌塔前。');
  midPhase.push(`兵线位置比击杀更重要：没有视野就控在己方塔前，让敌方难先手；要推进时先确认敌方中野位置，推完为了吃塔皮而停留最容易被抓。`);

  const sixPhase = [];
  sixPhase.push('到 6 后先记敌方关键大招有没有交。用大招换一波兵通常不赚；没视野时不把兵线深推，第一次小龙团前先处理下线再靠。');
  const dangerousUlts = enemyBot.flatMap(c => c.abilities.filter(a => a.key === 'R' && a.tags.length).map(a => `${c.name} 的 R·${a.name}`));
  if (dangerousUlts.length) sixPhase.push(`到 6 会多出关键威胁：${dangerousUlts.slice(0, 2).join('、')}。在对方升级前给辅助打信号，站位别越过己方前排能接应的位置。`);
  if (allyProfile?.key === 'protect') sixPhase.push(`和 ${allySupport.name} 保持一个保护技能能接到的距离，尤其是闪现向前输出后要留回撤路线；护盾/回复换来的是容错，不是越塔的理由。`);
  if (allyProfile?.key === 'engage' || allyProfile?.key === 'hook') sixPhase.push(`你方 ${allySupport.name} 到 6 后先手权更强：推完线可主动跟打野约下路越塔或先动小龙，但必须先有兵线和人数信息，不能只凭辅助一个人的大招就上。`);
  if (enemyAdcId?.labels.includes('发育核心')) sixPhase.push(`敌方 ${enemyAdc.name} 越往后越需要装备成型：如果你方有强势窗口，就在这之前压补刀、塔皮与小龙；如果处于抗压，别为了阻止她发育而送双招。`);
  sixPhase.push('拿到线权后别只留在下路原地压：推线→回城/拿小龙/吃塔皮→换到中路补线，把优势变成资源和装备。转线时别让下路无人收的兵白给。');

  phases.push({ index: '01', when: '开局 · 1级', title: '先站稳，再补第一个兵', actions: levelOne.slice(0, 3) });
  phases.push({ index: '02', when: '1—3级 · 抢二抢三', title: '等级领先才前压，不领先就退', actions: levelTwo });
  phases.push({ index: '03', when: '3—5级 · 兵线与视野', title: '防第一轮 Gank，处理回城兵线', actions: midPhase });
  phases.push({ index: '04', when: '6级后 · 转线拿资源', title: '盯大招、换资源，不只盯人头', actions: sixPhase.slice(0, 4) });

  /* ---------- 本局注意事项：按敌方下路搭档、己方辅助、个人形态和中野威胁触发 ---------- */
  if (enemyProfile?.key === 'hook') addCaution('danger', `${enemySupport.name} 的钩子/拉拽是点名技能`, `${enemyProfile.read} 被拉中后通常还会接控制或集火，别站到她技能极限距离。`);
  else if (enemyProfile?.key === 'engage') addCaution('danger', `别让 ${enemySupport.name} 无成本先手`, `${enemyProfile.read} 她先手交空后的真空期，才是你方可以前压换血或配合打野反打的窗口。`);
  else if (enemyProfile?.key === 'protect') addCaution('warn', `别被 ${enemySupport.name} 拖进拉锯式换血`, enemyProfile.read);
  else if (enemyProfile?.key === 'catch') addCaution('danger', `躲开 ${enemySupport.name} 的第一手控制`, enemyProfile.read);
  else if (enemyProfile?.key === 'mage') addCaution('warn', `${enemySupport.name} 会靠技能消耗逼你让线`, enemyProfile.read);

  if (enemyAdc && enemyAdcId.labels.includes('前期压制')) addCaution('danger', `${enemyAdc.name} 前几级更愿意主动换血`, `尊重她的发力窗口：没有技能时不要和满血敌人普攻对拼，先补尾刀、避掉关键技能再换血。必要时放弃一个非炮车兵，比被压血后漏一整波兵更划算。`);
  else if (enemyAdc && enemyAdcId.labels.includes('连续对拼')) addCaution('warn', `别让 ${enemyAdc.name} 贴到普攻距离`, `她的连续输出窗口需要近距离，补刀时卡距离、让辅助站前面。关键保命技能或辅助控制没就位时，不接第二套。`);
  else if (enemyAdc && enemyAdcId.labels.includes('技能消耗')) addCaution('warn', `${enemyAdc.name} 会用技能磨血或推线`, `躲掉一轮技能再上前补刀；别站在残血小兵旁吃范围伤害。血量低就考虑回城，别硬吃第二套被越塔。`);
  else if (enemyAdc && enemyAdcId.labels.includes('发育核心')) addCaution('info', `别让 ${enemyAdc.name} 平稳免费发育`, `敌方射手越往后越依赖装备。你方有强势窗口就压补刀、塔皮和回城节奏；若你方更需要发育，就不要为了阻止她而送无视野越塔。`);

  if (allyProfile?.key === 'engage' || allyProfile?.key === 'hook') addCaution('good', `跟 ${allySupport.name} 的先手，但别和她脱节`, `${allyProfile.read} 她技能空掉或状态明显比对面差时先退，不要把闪现当成唯一的逃生手段。`);
  else if (allyProfile?.key === 'protect') addCaution('good', `把 ${allySupport.name} 的保护算进换血`, `她的护盾/回复能让你多换一下普攻，但技能有冷却：换血前确认她技能在不在，盾或治疗效果结束后就收手，不要追到塔前。`);
  else if (allyProfile?.key === 'mage') addCaution('good', `和 ${allySupport.name} 一起把线权变成视野`, `她压血线时你同步清兵抢等级；她的消耗技能交完就退回来补刀，别在两个技能之间再白吃一套。`);
  else if (allyProfile?.key === 'catch') addCaution('good', `等 ${allySupport.name} 控到人再压上`, `${allyProfile.read} 她先手没命中时别自己越兵线补伤害；先确认敌方打野位置。`);

  if (!ownTags.has('DASH') && !ownTags.has('GAP_CLOSE') && !ownTags.has('GHOST')) addCaution('info', `${own.name} 没有明显的位移标签，站位就是第一条命`, `闪现或保命召唤师技能要留给对面的先手/关键突进，不要随便交来追杀。辅助不在或关键保护技能没了时，宁可少压一个兵。`);
  if (ownId.labels.includes('短手')) addCaution('info', `${own.name} 要更注意贴脸风险`, `补炮车时先看敌方辅助的位置，别为了一个兵越过己方辅助的控制区；换血打完就回退，别站在敌方射手普攻距离里等技能条。`);
  if (ownId.labels.includes('发育核心') && !ownId.labels.includes('前期压制')) addCaution('info', `把 ${own.name} 的第一件核心装当作节奏点`, `前几级别为无意义换血送掉等级；第一次回城尽量把兵线处理成能接受的位置，之后围绕装备与资源团窗口打输出。`);
  if (enemyJungle && (hasAny(enemyJungle, [...MOVEMENT, 'STEALTH']) || enemyJungle.roles.includes('刺客'))) addCaution('danger', `敌方打野 ${enemyJungle.name} 会让压线变成 2v3`, `3级前后、敌方打野第一次刷到下半区、以及兵线停在敌塔前时最危险。辅助的草丛眼只是预警，不是无敌：没看到敌方中野位置就少压线。`);
  if (enemyMid && (hasAny(enemyMid, [...MOVEMENT, 'STEALTH', 'BURST']) || ROAM_THREATS.has(enemyMid.apiId))) addCaution('warn', `${enemyMid.name} 从地图消失时，先防下半区四包二`, `敌方中单不在线上时立刻从压线切换为控线；尤其你方把线压在敌方塔前时，中野同时消失在视野外就要退到塔后或提前回城。`);
  if (enemyBotTags.has('STEALTH')) addCaution('warn', '敌方下路有潜行手段，兵线掩体不能代替真眼', `进草、过河与压塔前先让辅助用真眼/扫描清视野，自己不要单独进没有信息的草丛。`);

  const opponents = [];
  for (const [champion, lane, identity] of [[enemyAdc, '敌方射手', enemyAdcId], [enemySupport, '敌方辅助', enemyProfile]]) {
    if (!champion) continue;
    const card = result.enemies.find(e => e.champion.id === champion.id);
    const threats = (card?.threats ?? []).slice(0, 2).map(t => ({ key: t.key, name: t.name, cdText: t.cdText, tags: t.tags.map(x => x.label) }));
    let read;
    if (lane === '敌方辅助') read = identity.read;
    else if (identity.labels.includes('前期压制')) read = `${champion.name} 前几级就愿意主动换血。不要满血就站着普攻对拼；先避开她的关键消耗/控制，再借小兵和辅助的保护短换一次。`;
    else if (identity.labels.includes('连续对拼')) read = `${champion.name} 喜欢贴近后连续输出。补刀时卡她的普攻距离，辅助控制在手时再换血；不清楚敌方打野位置时别压她塔前。`;
    else if (identity.labels.includes('技能消耗')) read = `${champion.name} 会用技能距离磨血、推线。保持与辅助错位，躲掉第一轮再补刀；残血不回城就很容易被闪现或远程技能收掉。`;
    else if (identity.labels.includes('发育核心')) read = `${champion.name} 是需要装备的持续输出点。你方有强势组合就压她补刀与回城节奏；你方更需要发育时别为了杀她而越塔，稳住自己的等级与装备最重要。`;
    else read = `${champion.name} 的打法偏向 ${identity.labels.join('、')}。对线先尊重她的关键技能与普攻距离，记下下方技能冷却后再找换血窗口。`;
    opponents.push({ champion, lane, labels: identity.labels, read, threats });
  }

  let teamUp;
  if (!allySupport) teamUp = { champion: null, label: '己方辅助待选择', text: '暂时按没有专职保护来保守站位；补上辅助后，这里会给出如何跟她先手、反手或换血的提示。' };
  else {
    const teamText = {
      engage: `${allySupport.name} 能先手或吸收第一轮技能：等级领先时让她先上，你跟伤害；她空技能或没状态时别站到前面。沟通好谁先手，别你追你的、她打她的。`,
      hook: `等 ${allySupport.name} 的先手命中再跟上输出；没命中时安心补尾刀，不要为了配合越兵线。她游走做视野前，你先退到敌方 ADC 碰不到的位置。`,
      protect: `${allySupport.name} 的护盾/回复能提高换血容错：换血前看她的技能与蓝量，别站到保不到你的距离；保护技能交完就收手，不把队友的冷却当免死金牌。`,
      mage: `${allySupport.name} 偏消耗和推线：她压血线时你同步推兵抢等级，拿线权做河道视野；她技能空窗别硬二打二，跟她的节奏一起进退。`,
      catch: `${allySupport.name} 有控制但未必能主动开团：她控到人时你再压上；没控到就继续补刀，不自己先走进敌方辅助的技能范围。`,
      other: `${allySupport.name} 的硬性保护/先手标签不明显：跟她商量谁先交技能、谁留反手，换血前确保两人都能退。`,
    };
    teamUp = { champion: allySupport, label: allyProfile.label, text: teamText[allyProfile.key] };
  }

  const partial = !(enemyAdc && enemySupport);
  return { active: true, partial, own: { champion: own, identity: ownId }, enemyAdc: enemyAdc ? { champion: enemyAdc, identity: enemyAdcId } : null, enemySupport: enemySupport ? { champion: enemySupport, identity: enemyProfile } : null, enemyProfile, allySupport: allySupport ? { champion: allySupport, identity: allyProfile } : null, stance, phases, cautions, opponents, teamUp };
}

export function formatLaneBrief(lane) {
  if (!lane?.active) return [];
  const lines = ['', '六、对线思路与注意事项', `【本局路线】${lane.stance.label}：${lane.stance.summary}`];
  for (const phase of lane.phases) lines.push(`- ${phase.when}｜${phase.title}：${phase.actions.join(' ')}`);
  for (const c of lane.cautions) lines.push(`- 注意｜${c.title}：${c.text}`);
  lines.push(`【辅助配合】${lane.teamUp.label}：${lane.teamUp.text}`);
  lines.push('【说明】对线建议由双方下路/中野的英雄技能形态、位置与威胁标签推导，属于通用训练提醒，不是实时胜率或对局指挥。技能冷却与机制以当前客户端为准。');
  return lines;
}
