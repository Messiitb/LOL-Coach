/**
 * 局内“现在做什么”和商店购买推演。
 * 只消费 Live Client Data 的公开字段、本地版本资料和玩家自己点按的计时；
 * 不读取游戏内存、不识别技能动画，也不把估算倒计时称作官方真实冷却。
 */
import { buildItemProgression } from './item-progression.mjs';
import { buildShopAdviceWithOpgg } from './shop-recommendation.mjs';

/**
 * 装备进度推荐：
 * - 有 OP.GG 出装（options.opggEntry）时，核心路线/候选池取自 OP.GG，并按敌方护甲估算对护甲穿透成装提权，
 *   再用 LoL-desktop-overlay 的 Item Progression 逻辑算「下一件购买」（已拥有组件抵扣、够钱优先整件、不够钱先买组件）。
 * - 没有 OP.GG 数据时回退到原来的静态快照路线推演。
 */
export function buildShopAdvisor(own, rec, shopData, options = {}) {
  if (options?.opggEntry) {
    try {
      const advice = buildShopAdviceWithOpgg(own, rec, shopData, options);
      if (advice) return advice;
    } catch { /* OP.GG 出装异常时回退到静态快照路线 */ }
  }
  return buildItemProgression(own, rec, shopData);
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
  // 装备进度：LoL-desktop-overlay 的 Item Progression Guide（核心路线 + 下一件购买）。
  const nextBuy = shop?.next_recommended_buy ?? null;
  const shopGold = Math.max(0, Math.floor(Number(shop?.currentGold ?? own.gold) || 0));
  const target = nextBuy ? {
    id: nextBuy.item_id, name: nextBuy.item_name, icon: nextBuy.icon ?? '',
    remaining: Math.max(0, Math.floor(Number(nextBuy.gold_needed) || 0)),
    missingGold: Math.max(0, Math.floor(Number(nextBuy.gold_needed) || 0)),
    canAfford: (Number(nextBuy.gold_needed) || 0) <= 0,
    isCompletedItem: Boolean(nextBuy.is_completed_item),
  } : null;
  const nextText = target ? (nextBuy.is_completed_item
    ? `主线下一件「${target.name}」还差 ${target.remaining} 金。`
    : `按装备进度下一件先买组件「${target.name}」，还差 ${target.remaining} 金。`) : '';
  const buyText = target?.canAfford ? (nextBuy.is_completed_item
    ? `你当前有 ${shopGold} 未花金币，已经够合成「${target.name}」。`
    : `你当前有 ${shopGold} 未花金币，已经够买组件「${target.name}」。`) : '';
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
      [canBuy ? '商店：买下当前可购买的下一件装备' : target ? `商店：先买得起的组件，差 ${target.remaining} 金的部分等安全回城再补` : '商店：优先买能立刻提升战力的组件', '复活：跟队友/辅助走，先看最近的安全兵线', `关键威胁仍是 ${focus?.name ?? '对面近身英雄'}：${focus?.threat?.topAbilities?.[0]?.name ?? '强开/突进'}`],
      own.scores?.deaths >= 0 ? '死亡会拉长复活时间；复活后最贵的是位置，不是复活后的第一刀。' : '');
  }
  if (gt >= 15 && hpPct <= 32) return mk('urgent', 'urgent', '现在先保命', `立刻脱离：生命只剩 ${hpPct}%`,
    `不要再吃下一轮技能或为几刀停留。先退到小兵和队友身后，安全后回城。${target?.canAfford ? `若安全回城，商店直接买「${target.name}」。` : target ? `${nextText}低血时别为凑金币硬留塔前。` : ''}`,
    ['下一步：离开敌方技能距离，朝辅助/己方塔后拉', target?.canAfford ? `回城后：购买「${target.name}」再补给上线` : '回城后：先补给，再买当前最需要的基础组件', drag ? '你的装备有重伤：别在残血时为了多打一轮伤害久留' : '闪现留给下一轮保命，不要拿来省路'], '血量阈值和金币、装备是实时读数；是否真能安全回城仍要看你眼前的兵线和敌方打野位置。', true);
  if (gt >= 120 && own.manaPct != null && manaPct <= 12) return mk('warn', 'urgent', '资源提醒', `蓝量只剩 ${manaPct}%：别空蓝硬换一套`,
    `技能不全时你的换血强度会明显低于面板数值。清掉能安全补到的尾刀就准备回城。${target?.canAfford ? `回去顺手买「${target.name}」。` : ''}`,
    ['下一波只用普攻补能安全拿到的尾刀', '不要把最后一个技能同时用来清兵和开团', target?.canAfford ? `安全回城后：把未花金币变成「${target.name}」` : '回城补蓝后可更积极争线'], '蓝量下降到 12% 以下；没有假装知道你技能的实际冷却。');
  if (target?.canAfford && gt >= 45) return mk('good', 'alert', '商店机会', `够钱出「${target.name}」：把兵线变成购买机会`,
    `${buyText}${own.gold >= target.remaining + 300 ? `买完还能剩约 ${shopGold - target.remaining} 金。` : ''}先处理这波线到安全位置再回城；血量健康也不要顶着敌方消耗硬读条。`,
    ['先把兵线推进/推到安全位置，不越塔贪线', own.isDead ? '打开商店购买' : '找安全位置按 B 回城，不要原地秒回', `买完后：核心路线进度会自动切到下一件，看一眼还差多少金`], `按 LoL-desktop-overlay 的 Item Progression 指南推算：还差 ${target.missingGold} 金即可补齐；买完这一件后进度会自动更新。`);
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
    ['先做这一条：' + phase[1].replace(/^现在[：：]?/, '').replace(/^现在只做一件事[：:]?/, ''), (target ? (target.canAfford ? `回城机会：商店买「${target.name}」` : `装备目标：攒够 ${target.remaining} 金补「${target.name}」；现在剩 ${shopGold} 金`) : '暂无推荐出装路线'), `最该防：${focus?.name ?? '对方威胁位'} ${focus?.threat?.topAbilities?.[0]?.key ?? ''}·${focus?.threat?.topAbilities?.[0]?.name ?? '关键起手'}`],
    '由游戏时间、你的血蓝/金币/补刀和阵容标签得出的阶段行动；官方接口不提供兵线位置、视野和敌方英雄冷却，所以用“先确认”的可执行框架，不假装看得见你的屏幕。');
}
