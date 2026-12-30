import { formatLoadoutBrief } from './loadout.mjs';
import { formatLaneBrief } from './lane.mjs';

// 纯本地规则引擎：只依据英雄技能标签和技能说明生成训练提示，不联网、不调用模型。
export const TAG_META = {
  SLOW:        { label: '减速',     kind: 'soft',  weight: 0.7,  tip: '被减速后走位空间会变小，容易接上后续控制；尽量斜向撤退，别直线往塔下走。' },
  GAP_CLOSE:   { label: '贴脸突进', kind: 'engage',weight: 2.3,  tip: '离开他的突进距离再输出；看不到他时不要越过兵线，留位移或控制给第一波进场。' },
  STUN:        { label: '眩晕',     kind: 'hard',  weight: 3.0,  tip: '眩晕期间不能移动、普攻或施法。不要第一个吃；被集火前先等它交出。' },
  KNOCKUP:     { label: '击飞',     kind: 'hard',  weight: 3.0,  tip: '击飞期间无法操作，普通净化解不了；用走位、护盾或队友拆火提前规避。' },
  SUSTAIN:     { label: '回复',     kind: 'sustain',weight: 0.8, tip: '他的换血续航更强，别只顾消耗；把握他回复技能的真空期再压血量。' },
  KNOCKBACK:   { label: '击退',     kind: 'hard',  weight: 1.7,  tip: '注意墙边和地形：被击退可能断掉输出位置，甚至推回敌阵。' },
  ROOT:        { label: '禁锢',     kind: 'hard',  weight: 1.9,  tip: '被禁锢不能走位，但仍可能普攻和施法；留住位移，别让禁锢把你留在刺客/法师的技能范围里。' },
  SHIELD_PEEL: { label: '护盾拆火', kind: 'protect',weight: 0.8, tip: '他能保队友或反手拆火。不要把所有爆发都灌在第一个目标身上，分开施压。' },
  REVEAL:      { label: '显形',     kind: 'utility',weight: 0.3, tip: '会暴露视野或隐身单位；绕侧和蹲草时要更谨慎。' },
  PULL:        { label: '拉拽',     kind: 'catch', weight: 2.7,  tip: '远距离强抓。站兵线后、别走到技能极限距离；被拉中后通常会被接控制或集火。' },
  DASH:        { label: '位移',     kind: 'engage',weight: 0.7,  tip: '记下他位移的冷却；位移交掉后的真空期才是可以压线或反打的时候。' },
  SHIELD:      { label: '护盾',     kind: 'protect',weight: 0.6, tip: '护盾会吃掉一部分爆发；先逼盾，再决定是否继续追。' },
  FEAR:        { label: '恐惧',     kind: 'hard',  weight: 2.5,  tip: '恐惧会让你不受控制地远离或躲避；被逼离输出位置时不要强行回头。' },
  SILENCE:     { label: '沉默',     kind: 'soft',  weight: 1.5,  tip: '沉默期间不能放技能；依赖技能保命或输出的 ADC 要提前拉开。' },
  SUPPRESSION:{ label: '压制',     kind: 'hard',  weight: 4.0,  tip: '压制期间基本无法操作，普通净化无效；必须靠队友的控制打断或提前拉开距离。' },
  CHARM:       { label: '魅惑',     kind: 'hard',  weight: 2.6,  tip: '魅惑会让你走向敌人；不要贴墙或站在队友保不到的位置。' },
  DODGE:       { label: '闪避',     kind: 'utility',weight: 0.5, tip: '他有闪避普攻的手段；不要只靠普攻硬拼，等闪避结束再打。' },
  PROJECTILE_BLOCK:{ label: '弹道格挡', kind: 'protect',weight: 1.0, tip: '弹道会被挡住，别对着墙/风墙白交技能；先用普攻或非弹道技能试探。' },
  UNBREAKABLE_WALL:{ label: '封锁地形', kind: 'zone', weight: 1.2, tip: '不可穿越的地形会切断退路或分隔队伍；提前想好绕路和闪现路线。' },
  GROUNDED:    { label: '禁位移',   kind: 'zone',  weight: 1.2, tip: '被禁位移时不能靠突进/闪现类技能脱身；看到他的施法前摇就提前退。' },
  TAUNT:       { label: '嘲讽',     kind: 'hard',  weight: 2.5, tip: '嘲讽会强迫你普攻他；别把关键技能留到被嘲讽时，站位离他最远。' },
  BLIND:       { label: '致盲',     kind: 'counter',weight: 1.9, tip: '致盲会让你的普攻打不中，对 ADC 最致命；等致盲结束或先用技能过渡。' },
  BURST:       { label: '爆发',     kind: 'damage',weight: 2.0,  tip: '他的斩杀线很高；血量不健康时别贪兵，及时回家或让队友先探视野。' },
  SLEEP:       { label: '沉睡',     kind: 'hard',  weight: 2.4,  tip: '沉睡会被伤害唤醒；能安全等时间就等，被迫接团时让队友先打断。' },
  GHOST:       { label: '幽灵状态', kind: 'utility',weight: 0.3, tip: '幽灵状态可能无视碰撞或限制，注意他绕过的路线。' },
  DISARM:      { label: '缴械',     kind: 'counter',weight: 1.3, tip: '缴械会让你不能普攻；别把全部输出节奏押在普攻上，等效果结束。' },
  POLYMORPH:   { label: '变形',     kind: 'hard',  weight: 2.7,  tip: '变形期间既不能普攻也不能放技能，是刺客/队友接伤害的前奏。' },
  SUSPENSION:  { label: '悬空',     kind: 'hard',  weight: 3.0,  tip: '悬空属于空中控制，普通净化无效；躲开泡泡/水球等比解控更重要。' },
  NEARSIGHT:   { label: '近视',     kind: 'zone',  weight: 0.8,  tip: '视野会被压到很小；被困住时别再盲走，先沿安全方向退到队友身边。' },
  STEALTH:     { label: '潜行',     kind: 'engage',weight: 1.5,  tip: '他会隐身接近；进草、过河或带线时留真眼/队友，ADC 别单独探。' },
  BREAKABLE_WALL:{ label: '可破地形', kind: 'zone', weight: 0.5,  tip: '他的墙有耐久，可让前排先点掉；注意别被封住退路。' },
};

const HARD_CC = ['STUN','KNOCKUP','SUPPRESSION','FEAR','CHARM','TAUNT','SLEEP','POLYMORPH','SUSPENSION'];
const SOFT_CC = ['SLOW','ROOT','SILENCE','BLIND','DISARM','NEARSIGHT','GROUNDED'];
const ENGAGE = ['GAP_CLOSE','DASH','PULL','STEALTH'];
const PROTECT = ['SHIELD_PEEL','SHIELD','SUSTAIN','PROJECTILE_BLOCK'];
const ALLY_CC = ['STUN','KNOCKUP','SUPPRESSION','FEAR','CHARM','TAUNT','SLEEP','POLYMORPH','SUSPENSION','ROOT','PULL'];

const tagOf = (ability, key) => ability.tags.includes(key);
const hasTag = (champion, key) => champion.abilities.some(a => tagOf(a, key));
const tagsOfAbility = (ability) => ability.tags.map(t => ({ key: t, label: TAG_META[t]?.label ?? t, kind: TAG_META[t]?.kind ?? 'utility' }));
const abilitiesWith = (champion, keys) => champion.abilities.filter(a => a.tags.some(t => keys.includes(t)));
const names = (abilities) => abilities.map(a => `${a.key}·${a.name}`).join('、');

export function cdsText(cd) {
  const values = (cd ?? []).map(v => Number(v)).filter(Number.isFinite);
  if (!values.length) return '冷却数据暂无';
  const uniq = [...new Set(values)];
  if (uniq.length === 1) return `冷却约 ${uniq[0]} 秒`;
  return `冷却 ${uniq.join(' / ')} 秒`.replace(/\.0(?=[ /秒])/g, '');
}

function threatsFor(champion) {
  return champion.abilities.filter(a => a.tags.length > 0).map(ability => {
    const meta = ability.tags.map(t => TAG_META[t]).filter(Boolean);
    return {
      key: ability.key,
      name: ability.name,
      cd: ability.cd,
      cdText: cdsText(ability.cd),
      tagKeys: ability.tags,
      tags: tagsOfAbility(ability),
      severity: meta.reduce((sum, item) => sum + item.weight, 0),
      tips: [...new Set(meta.filter(item => item.tip).map(item => item.tip))],
    };
  }).sort((a, b) => b.severity - a.severity || 'QWER'.indexOf(a.key) - 'QWER'.indexOf(b.key));
}

function enemyScore(champion) {
  // 每个标签只计最高权重的那个技能；第二个同标签技能（连招/持续控制）少量加分。
  const best = new Map();
  for (const ability of champion.abilities) {
    for (const tag of ability.tags) {
      const w = TAG_META[tag]?.weight ?? 0;
      if (!best.has(tag)) best.set(tag, []);
      best.get(tag).push(w);
    }
  }
  let score = 0;
  for (const weights of best.values()) {
    weights.sort((a, b) => b - a);
    score += weights[0] + 0.25 * (weights.length - 1);
  }
  if (champion.roles.includes('刺客')) score += 5;
  if (champion.roles.includes('坦克')) score += 2;
  if (champion.roles.includes('战士')) score += 1;
  if (hasTag(champion, 'GAP_CLOSE') && HARD_CC.some(t => hasTag(champion, t))) score += 3;
  return Math.round(score * 10) / 10;
}

function enemyLevel(score) {
  if (score >= 18) return { key: 'critical', label: '重点盯防', tone: 'critical' };
  if (score >= 11) return { key: 'high', label: '高度警惕', tone: 'high' };
  if (score >= 6) return { key: 'medium', label: '保持留意', tone: 'medium' };
  return { key: 'low', label: '次要威胁', tone: 'low' };
}

function archetypesFor(champion, threats) {
  const tags = new Set(champion.abilities.flatMap(a => a.tags));
  const list = [];
  const has = k => tags.has(k);
  if (has('GAP_CLOSE') && [...HARD_CC, ...SOFT_CC].some(t => has(t))) list.push({ label: '强开 / 先手', why: '能贴近并接控制，是后排站位的第一检查项。' });
  if (has('PULL') || (has('GAP_CLOSE') && champion.roles.includes('辅助'))) list.push({ label: '强抓 / 钩子', why: '命中一名队友就可能直接开启团战。' });
  if (champion.roles.includes('刺客') || (has('GAP_CLOSE') && has('BURST'))) list.push({ label: '突进 / 刺杀', why: '目标通常就是敌方后排，不能让他无成本接近。' });
  if (has('BURST') && !champion.roles.includes('刺客')) list.push({ label: '爆发伤害', why: '血线被压到斩杀线以下就会进入他的节奏。' });
  if (has('UNBREAKABLE_WALL') || has('GROUNDED')) list.push({ label: '地形 / 位移限制', why: '会改变可走的路线和逃生方式。' });
  if (tags.has('PROJECTILE_BLOCK') || tags.has('DODGE') || tags.has('SHIELD_PEEL')) list.push({ label: '反手 / 拆火', why: '能化解第一波集火，逼你们分阶段交技能。' });
  if (!has('GAP_CLOSE') && [...HARD_CC, 'SLOW', 'SILENCE', 'BLIND'].some(t => has(t))) list.push({ label: '控制 / 反手', why: '不一定要先手，但能把你留在他的队友技能里。' });
  if ((champion.roles.includes('法师') || champion.roles.includes('射手')) && !has('GAP_CLOSE') && (has('SLOW') || threats.some(t => t.severity >= 2))) list.push({ label: '远程消耗', why: '隔着兵线也能压血线，注意技能距离和蓝量节奏。' });
  if (has('SUSTAIN') || has('SHIELD')) list.push({ label: '续航 / 护盾', why: '换血不等于赚血，不要被护盾或回复骗掉关键技能。' });
  if (champion.roles.includes('坦克')) list.push({ label: '前排承伤', why: '先处理谁取决于他的控制是否交给你的后排。' });
  if (champion.roles.includes('射手')) list.push({ label: '持续输出', why: '不要只盯着他，但团战拖久了他的输出环境会越来越好。' });
  return list.slice(0, 4);
}

function enemyCautionSummary(champion, threats, level) {
  const top = threats.slice(0, 2);
  if (!top.length) return `${champion.name}几乎没有直接限制你的控制标签；注意他的基础伤害和站位，别因为标签少就无视。`;
  const most = top[0];
  const labels = [...new Set(most.tagKeys.map(t => TAG_META[t]?.label).filter(Boolean))].join('、');
  let text = `最需要防的是 ${most.key}·${most.name}（${labels}）。`;
  const hard = threats.find(t => t.tagKeys.some(k => HARD_CC.includes(k) || ["ROOT","PULL","KNOCKBACK"].includes(k)));
  if (level.key === 'critical' || level.key === 'high') {
    text += hard ? `在 ${hard.key}·${hard.name} 没有交出前，不要把自己放进他能碰到你的距离。` : '他的技能组合上限高，对线期也别站得太靠前。';
  } else if (level.key === 'medium') {
    text += '不是首要集火目标，但吃到关键技能仍可能改变一波团战。';
  } else {
    text += '通常不是第一轮集火对象，保持正常站位即可。';
  }
  return text;
}

function allyAdvice(champion, enemyCounts) {
  const cc = abilitiesWith(champion, ALLY_CC);
  const protect = abilitiesWith(champion, PROTECT);
  const engage = abilitiesWith(champion, ['GAP_CLOSE','DASH']);
  const utility = abilitiesWith(champion, ['REVEAL','PROJECTILE_BLOCK','GROUNDED','UNBREAKABLE_WALL']);
  const cards = [];
  if (protect.length) cards.push({ title: '保护 / 反手', text: `${names(protect)} 可以保护你。让${champion.name}把关键护盾/治疗留给你被集火的第一时间，而不是提前交掉。` });
  if (cc.length) cards.push({ title: '控制 / 配合', text: `${names(cc)} 带控制。${champion.name}先手或反手控住目标后，你再跟输出；别为了补伤害和队友一起贴脸。` });
  if (engage.length) cards.push({ title: '前压 / 接应', text: `${names(engage)} 能位移进场。${champion.name}上去开团时，你保持在他身后的安全距离跟输出；他没有回头保护你的义务。` });
  if (utility.length) cards.push({ title: '功能 / 视野', text: `${names(utility)} 提供功能。进草、打资源团前先让他用技能探/封路，减少你被绕后的角度。` });
  if (!cards.length) cards.push({ title: '常规配合', text: `${champion.name}没有明显保护/先手标签；把他当作输出或承伤点，自己留好保命技能，不要指望他替你拆火。` });
  // 针对敌方阵容追加一句合作提醒
  if (enemyCounts.get('PULL') >= 1) cards.push({ title: '挡钩意识', text: '对面有强抓技能；对线时让辅助/前排站在你与敌方钩子之间，你不要主动上前吃第一钩。' });
  if (enemyCounts.get('STEALTH') >= 1) cards.push({ title: '防隐身绕后', text: '对面有潜行威胁；让队友在侧翼/河道补视野，ADC不要单独落单清线。' });
  return cards.slice(0, 4);
}

const TEAM_RULES = [
  {
    match: counts => (counts.get('STUN') || 0) + (counts.get('KNOCKUP') || 0) + (counts.get('SUPPRESSION') || 0) + (counts.get('POLYMORPH') || 0) + (counts.get('SUSPENSION') || 0) >= 5,
    level: 'critical', title: '硬控链密集：不要第一个进场',
    text: counts => `敌方共有 ${(counts.get('STUN') || 0) + (counts.get('KNOCKUP') || 0) + (counts.get('SUPPRESSION') || 0) + (counts.get('POLYMORPH') || 0) + (counts.get('SUSPENSION') || 0)} 个眩晕/击飞/压制/变形/悬空技能。让前排或队友先吃第一轮控制，等关键技能交掉再上前输出；被控时普通净化救不了击飞和压制。`,
  },
  {
    match: counts => counts.get('STUN') + counts.get('KNOCKUP') + counts.get('SUPPRESSION') + counts.get('POLYMORPH') + counts.get('SUSPENSION') + counts.get('FEAR') + counts.get('CHARM') + counts.get('TAUNT') + counts.get('SLEEP') >= 3,
    level: 'high', title: '不止一个硬控：留一个保命手段',
    text: counts => '对面的硬控不是单独一个技能，而是一条控制链。' + (counts.get('SUPPRESSION') ? '其中压制需要队友打断，不要指望自己按净化。' : '优先躲开第一个控制，别把位移交给试探技能。'),
  },
  {
    match: counts => [...ENGAGE].reduce((n, k) => n + (counts.get(k) || 0), 0) >= 4,
    level: 'high', title: '多点突进：主要威胁来自能碰到你的人',
    text: counts => `敌方突进/位移/强抓类技能共 ${ENGAGE.reduce((n, k) => n + (counts.get(k) || 0), 0)} 个。团战不要只看对面 ADC，先数清中野辅里谁能冲到你脸上；站队友身后，等他们交第一段位移再决定输出位置。`,
  },
  {
    match: counts => counts.get('PULL') >= 1,
    level: 'high', title: '存在强抓：别走到钩子/拉拽的极限距离',
    text: counts => `敌方有 ${counts.get('PULL')} 个拉拽类技能。对线站兵线后、团战让前排挡在正面；被拉中前不要随意交位移。`,
  },
  {
    match: counts => counts.get('GAP_CLOSE') >= 3,
    level: 'high', title: '贴脸手段很多：注意站位层次',
    text: counts => `敌方有 ${counts.get('GAP_CLOSE')} 个贴脸突进技能。和前排保持半屏距离，不要越过没有视野的河道/草丛；看见关键人露头再压线。`,
  },
  {
    match: counts => counts.get('BURST') >= 1 || counts.get('SUPPRESSION') >= 1,
    level: 'high', title: '爆发/压制风险：血线就是资源',
    text: counts => '血量不满时不要贪最后一波兵；回城补给比省两瓶药更划算。没闪现/位移时远离对面的斩杀线。',
  },
  {
    match: counts => counts.get('BLIND') >= 1 || counts.get('DISARM') >= 1 || counts.get('DODGE') >= 1,
    level: 'medium', title: '普攻受限：别把输出全押在平A上',
    text: counts => '对面有致盲/缴械/闪避手段。吃到效果时先拉开或用技能过渡，等负面状态结束再继续输出。',
  },
  {
    match: counts => counts.get('GROUNDED') >= 1 || counts.get('UNBREAKABLE_WALL') >= 1 || counts.get('BREAKABLE_WALL') >= 1,
    level: 'medium', title: '地形与禁位移：提前想好退路',
    text: counts => '对面会改变地形或限制位移。打河道/野区团前先想好绕过墙的路线；ADC别把自己堵在墙边或被地形隔开。',
  },
  {
    match: counts => counts.get('SLOW') >= 3,
    level: 'medium', title: '减速很多：被黏住容易被留下',
    text: counts => `敌方有 ${counts.get('SLOW')} 个减速技能。不要为了一点伤害直线追击；被减速时先退到队友保护范围，别让后续控制接上。`,
  },
  {
    match: counts => counts.get('REVEAL') >= 1 || counts.get('STEALTH') >= 1 || counts.get('NEARSIGHT') >= 1,
    level: 'medium', title: '视野会被针对：别单独探草和带线',
    text: counts => '对面能显形、潜行或压缩视野。进草前先让队友/技能探；中后期 ADC 单独过河道就是在送节奏。',
  },
  {
    match: counts => counts.get('SUSTAIN') + counts.get('SHIELD') + counts.get('SHIELD_PEEL') >= 4,
    level: 'medium', title: '护盾与回复多：不要无脑换血',
    text: counts => '对面续航和保护能力较强。想打就集火同一个目标、等护盾交掉再上；只打一套不跟进的消耗会让对面回满。',
  },
  {
    match: counts => counts.get('SILENCE') >= 1 || counts.get('ROOT') >= 2 || counts.get('FEAR') >= 1 || counts.get('CHARM') >= 1 || counts.get('SLEEP') >= 1,
    level: 'medium', title: '软控/反手控制：位移不要乱交',
    text: counts => '对面有沉默、禁锢、魅惑或睡眠。用位移躲关键控制，而不是用来追残血；被控住时立刻提醒队友拆火。',
  },
];

function selfNotes(champion, enemies) {
  const ownTags = new Map();
  for (const a of champion.abilities) for (const tag of a.tags) if (!ownTags.has(tag)) ownTags.set(tag, a);
  const notes = [];
  const mob = ['GAP_CLOSE','DASH','GHOST'].filter(t => ownTags.has(t));
  const peel = ['SLOW','ROOT','KNOCKUP','KNOCKBACK','STUN','FEAR','CHARM','SLEEP','TAUNT'].filter(t => ownTags.has(t));
  if (mob.length) notes.push(`你玩${champion.name}有 ${mob.map(t => TAG_META[t].label).join('/')} 能力。它要优先留给躲对面的关键控制或刺客，而不是先手交掉。`);
  else notes.push(`你玩的${champion.name}没有常规位移。站位、闪现时机和对危险的提前预判，比追伤害更重要。`);
  if (peel.length) notes.push(`你的自保/限制手段：${peel.map(t => TAG_META[t].label).join('、')}。别把这些技能全用来清线或留人，被贴脸时它们是你和辅助之间的缓冲。`);
  else notes.push('你自身缺少硬保命/限制技能。跟队友保持可接应距离，不要独自走进没有视野的野区。');
  const blind = enemies.some(e => hasTag(e.champion, 'BLIND'));
  if (blind) notes.push('对面有致盲：普攻是你的核心输出，吃到致盲时先退或交技能过渡，别站桩对A。');
  const gap = enemies.filter(e => hasTag(e.champion, 'GAP_CLOSE')).length;
  if (gap >= 2) notes.push(`敌方有 ${gap} 人能主动贴脸。团战优先打能碰到你的最近威胁，不要只盯着敌方后排点。`);
  if (enemies.some(e => hasTag(e.champion, 'BURST'))) notes.push('对面有爆发标签：血量低于一半时把线让出来，回家补给比贪兵更重要。');
  return notes;
}

function riskSummary(cards, teamRules) {
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const c of cards) counts[c.level.key]++;
  let tier = '低';
  let tone = 'low';
  if (counts.critical >= 1 || teamRules.some(r => r.level === 'critical')) { tier = '极高'; tone = 'critical'; }
  else if (counts.high >= 2 || teamRules.filter(r => r.level === 'high').length >= 1) { tier = '高'; tone = 'high'; }
  else if (counts.high >= 1 || counts.medium >= 2) { tier = '中'; tone = 'medium'; }
  const topNames = cards.slice(0, 2).map(c => c.champion.name).join('、');
  const summary = cards.length
    ? `敌方先盯 ${topNames || '无'}。${tone === 'critical' || tone === 'high' ? '不要只看对方 ADC，先数清谁能碰到你。' : '保持正常对线纪律，别为低威胁目标交光保命技能。'}`
    : '还没有敌方英雄。先填入敌方阵容，才能识别谁真正能威胁到你。';
  return { tier, tone, counts, summary };
}

export function analyzeComposition(dataset, draft) {
  const byId = new Map(dataset.champions.map(c => [c.id, c]));
  const pick = id => (id && byId.get(id)) || null;
  const myAdc = pick(draft.myId);
  const enemyIds = (draft.enemyIds ?? []).filter(Boolean);
  const allyIds = (draft.allyIds ?? []).filter(Boolean);
  const enemies = enemyIds.map(pick).filter(Boolean);
  const allies = allyIds.map(pick).filter(Boolean);

  const counts = new Map();
  for (const champion of enemies) for (const ability of champion.abilities) for (const tag of ability.tags) counts.set(tag, (counts.get(tag) || 0) + 1);

  const cards = enemies.map(champion => {
    const score = enemyScore(champion);
    const threats = threatsFor(champion);
    const level = enemyLevel(score);
    const hardThreats = threats.filter(t => t.tagKeys.some(k => HARD_CC.includes(k)));
    return {
      champion, score, level, threats, archetypes: archetypesFor(champion, threats),
      summary: enemyCautionSummary(champion, threats, level),
      keyPoint: hardThreats[0]
        ? `看见 ${hardThreats[0].key}·${hardThreats[0].name} 的前摇/起手就先退半步，不要赌自己能反应。`
        : threats[0] ? `注意 ${threats[0].key}·${threats[0].name} 的距离与冷却：${threats[0].tips[0] ?? ''}` : '没有专门的控制威胁，但别低估普攻与基础技能伤害。',
      hardCount: hardThreats.length,
    };
  }).sort((a, b) => b.score - a.score);

  const safeCounts = { get: key => counts.get(key) || 0 };
  const teamRules = TEAM_RULES.filter(rule => rule.match(safeCounts)).map(rule => ({ level: rule.level, title: rule.title, text: rule.text(safeCounts) }));
  const allyCards = allies.map(champion => ({ champion, tips: allyAdvice(champion, counts) }));
  const allyProtectors = allies.filter(c => PROTECT.some(t => hasTag(c, t)) || hasTag(c, 'SHIELD_PEEL')).length;

  // 敌方贡献的危险标签清单（去重），给概览和文本简报使用。
  const tagTotals = [...counts.entries()].map(([key, count]) => ({ key, count, label: TAG_META[key]?.label ?? key, kind: TAG_META[key]?.kind ?? 'utility' }))
    .sort((a, b) => (TAG_META[b.key]?.weight ?? 0) * b.count - (TAG_META[a.key]?.weight ?? 0) * a.count);
  const risk = riskSummary(cards, teamRules);
  const selfNotesList = myAdc ? selfNotes(myAdc, cards) : ['先在左侧选择你的 ADC，才能得到个人化的站位与保命提醒。'];
  if (myAdc && allies.length && allyProtectors === 0) selfNotesList.push('己方辅助/阵容没有明显的护盾、治疗或拆火标签，更要珍惜闪现与站位，不要把活命全交给队友。');
  if (myAdc && allyProtectors > 0) selfNotesList.push(`己方有 ${allyProtectors} 名队友带保护/回复/护盾手段，可以围绕他们的技能真空期打反手；别和队友脱节太远。`);
  const totals = { enemies: enemies.length, allies: allies.length, hard: ['STUN','KNOCKUP','SUPPRESSION','FEAR','CHARM','TAUNT','SLEEP','POLYMORPH','SUSPENSION','ROOT','PULL'].reduce((n, k) => n + (counts.get(k) || 0), 0) };
  return { myAdc, enemies: cards, allies: allyCards, risk, teamRules, tagTotals, totals, selfNotes: selfNotesList };
}

export function formatBrief(result, loadout = null, lane = null, roleLabel = 'ADC') {
  const lines = ['【实战教练 · 阵容简报】'];
  lines.push(`我的位置：${roleLabel}；我的英雄：${result.myAdc ? result.myAdc.name : '未选择'}`);
  lines.push(`敌方：${result.enemies.map(e => e.champion.name).join(' / ') || '未选择'}`);
  lines.push(`己方队友：${result.allies.map(a => a.champion.name).join(' / ') || '未选择'}`);
  lines.push(`整体威胁：${result.risk.tier}`);
  lines.push('');
  lines.push('一、先看团队级注意事项');
  if (result.teamRules.length) result.teamRules.forEach((r, i) => lines.push(`${i + 1}. ${r.title}：${r.text}`));
  else lines.push('当前敌方没有触发团队级高危规则；仍要留意敌方核心的控制与爆发技能。');
  lines.push('');
  lines.push('二、逐个对手看什么');
  for (const card of result.enemies) {
    lines.push(`- ${card.champion.name}（${card.champion.epithet}）｜${card.level.label} ${card.score} 分`);
    lines.push(`  关键威胁：${card.threats.length ? card.threats.map(t => `${t.key}·${t.name}[${t.tags.map(x => x.label).join('/')}] ${t.cdText}`).join('；') : '无明确控制标签'}`);
    lines.push(`  注意事项：${card.keyPoint}`);
  }
  lines.push('');
  lines.push('三、己方队友怎么配合');
  for (const ally of result.allies) lines.push(`- ${ally.champion.name}：${ally.tips.map(t => `${t.title}——${t.text}`).join(' ')}`);
  lines.push('');
  lines.push('四、给你的对线与站位提醒');
  result.selfNotes.forEach(n => lines.push(`- ${n}`));
  if (loadout) lines.push(...formatLoadoutBrief(loadout));
  if (lane) lines.push(...formatLaneBrief(lane));
  lines.push('');
  lines.push('提示：这是按英雄技能标签生成的中文训练参考，不是胜率预测，也不能替代当前版本实战判断。');
  return lines.join('\n');
}
