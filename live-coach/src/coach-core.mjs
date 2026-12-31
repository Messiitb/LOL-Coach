/**
 * LOL Coach 的纯业务层：不读取本机文件、不访问网络，方便单元测试。
 * 数据边界：只使用 Riot Live Client Data 中官方提供给玩家的字段，不推算敌方技能冷却或战争迷雾里的位置。
 */
import { analyzeComposition, TAG_META } from '../vendor/engine.mjs';
import { buildRecommendation } from '../vendor/loadout.mjs';
import { buildOpggRecommendation, roleFromLivePosition, defaultRoleForChampion, roleKeyOf, refreshChampionRecommendation } from './opgg-loadout.mjs';
import { extractScreenSignals, extractCastAnnouncements, cleanOcrLines, compactForMatch } from '../public/screen-core.mjs';
import { buildShopAdvisor, buildEnemyWatch, estimatedCooldown, buildNowPlan } from './decision-engine.mjs';
import { POSITION_TO_LANE, MY_LANE_SCOPE } from './bp-lanes.mjs';
import { adviseSkillLevel } from './coach-voice.mjs';
import { buildLiveAssistant, laneOpponentsFor } from './live-assistant.mjs';
import { minimapFeedText } from './minimap-scout.mjs';
import { MinimapSightingTracker } from './minimap-sighting.mjs';
import { COACH_VOICE_EVENT_TEXTS } from '../public/coach-voice-lines.mjs';
import { FlashTimerStore, FLASH_BASE_COOLDOWN_SEC } from './flash-timers.mjs';

const HARD = new Set(['STUN', 'KNOCKUP', 'SUPPRESSION', 'FEAR', 'CHARM', 'TAUNT', 'SLEEP', 'POLYMORPH', 'SUSPENSION']);
const MOBILE = new Set(['DASH', 'GAP_CLOSE', 'GHOST']);
const PEEL = new Set(['ROOT', 'SLOW', 'KNOCKBACK', 'KNOCKUP', 'STUN', 'FEAR', 'CHARM', 'SHIELD_PEEL', 'SHIELD', 'REVEAL', 'TAUNT', 'SUSTAIN']);
const DRAGON_NAMES = { Fire: '炼狱亚龙', Infernal: '炼狱亚龙', Water: '海洋亚龙', Ocean: '海洋亚龙', Air: '云端亚龙', Cloud: '云端亚龙', Earth: '山脉亚龙', Mountain: '山脉亚龙', Hextech: '海克斯亚龙', Chemtech: '炼金亚龙', Elder: '远古巨龙' };
const SPELL_NAMES = { Cleanse: '净化', Barrier: '屏障', Heal: '治疗', Exhaust: '虚弱', Flash: '闪现', Ignite: '引燃', Teleport: '传送', Ghost: '疾跑', Smite: '惩戒', Clarity: '清晰术' };

export function clampNum(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}
export function fmtTime(sec) {
  const s = Math.max(0, Math.floor(clampNum(sec)));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
// 复活等待 = 等级基础值 ×（1 + 时间增长系数）。时间系数参考公开 wiki（Dorans 0.2.7 的实现）：
// 从 15 分钟起逐步增加、45 分钟后继续加速，最高 +50%。这里只是按官方公开的阵亡事件与英雄等级估算，
// 不读取官方未公开的敌方复活字段。
const RESPAWN_BASE_WAIT = Object.freeze([0, 10, 10, 12, 12, 14, 16, 20, 25, 28, 32.5, 35, 37.5, 40, 42.5, 45, 47.5, 50, 52.5]);
export function respawnSecondsAt(level, gameTimeSec) {
  const lv = Math.max(1, Math.min(18, Math.round(clampNum(level, 1))));
  const minutes = Math.max(0, clampNum(gameTimeSec, 0)) / 60 + 0.5;
  let factor = 0;
  if (minutes >= 45) factor = 0.2175 + Math.ceil(2 * (minutes - 45)) * 1.45 / 100;
  else if (minutes >= 30) factor = 0.1275 + Math.ceil(2 * (minutes - 30)) * 0.3 / 100;
  else if (minutes >= 15) factor = Math.ceil(2 * (minutes - 15)) * 0.425 / 100;
  factor = Math.min(0.5, factor);
  return Math.round(RESPAWN_BASE_WAIT[lv] * (1 + factor) * 10) / 10;
}
export function normalizeKey(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s\-_·'’.,:：!！?？()（）]/g, '');
}
// 聊天播报自动计时：同一行 OCR 连续 8 秒看不到才认为已从聊天框滚走。
// 计时期间的重复播报（同一行被再次读到、队友重复点同一个技能）由 FlashTimerStore 的 chat 来源去重，不重置。
const CAST_LINE_TTL_MS = 8000;
const CAST_TRACK_KEEP_MS = 10 * 60 * 1000;
// 手动/关键词报点的计时转好后保留 5 秒（与闪现计时板一致）再自动从“对局计时”收起。
const MARK_READY_HOLD_MS = 5000;
/** 两个等长/差一字符的字符串是否至多相差一个字符（用于英雄名 OCR 容错，如「德莱厄斯」被读错一个字）。 */
function withinOneEdit(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, diff = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    diff += 1;
    if (diff > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return true;
}
function namesOf(player) {
  return [player?.summonerName, player?.riotIdGameName, player?.riotId, player?.riotIdFull, player?.rawSummonerName]
    .filter(Boolean).map(v => String(v).toLowerCase());
}
function samePlayer(a, b) {
  const aa = namesOf(a), bb = namesOf(b);
  if (!aa.length || !bb.length) return false;
  return aa.some(n => bb.includes(n));
}
function spellName(value) {
  if (!value) return '';
  if (typeof value !== 'object') {
    const raw = String(value);
    return SPELL_NAMES[raw] ?? raw;
  }
  if (value.displayName) return value.displayName;
  if (value.name) return value.name;
  // 只带 rawDisplayName（如 SummonerSmite）时映射为中文规范名，避免原始英文名混进双招数据。
  const raw = String(value.rawDisplayName ?? '');
  return SPELL_NAMES[raw] ?? SPELL_NAMES[raw.replace(/^Summoner/i, '')] ?? raw;
}

/** 把官方 Live Client Data 的本地化字段兼容地规范化。 */
export function buildContext(dataset, builds, iconSets = {}) {
  const champsById = new Map(dataset.champions.map(c => [c.id, c]));
  const champsByApi = new Map(dataset.champions.map(c => [normalizeKey(c.apiId), c]));
  const champsByName = new Map(dataset.champions.map(c => [normalizeKey(c.name), c]));
  const ctx = {
    dataset, builds, champsById, champsByApi, champsByName,
    items: builds.items ?? {},
    itemIcons: iconSets.items ?? null,
    runeIcons: iconSets.runes ?? null,
  };
  return ctx;
}

export function findChampion(ctx, value) {
  if (value == null) return null;
  if (typeof value === 'object' && value.id && ctx.champsById.has(String(value.id))) return ctx.champsById.get(String(value.id));
  // 国服 Live Client Data 的 championName 是本地化称号（如“圣枪游侠”），
  // rawChampionName 才是跨语言的 game_character_displayname_Lucian。优先解析后者。
  const raw = typeof value === 'object' ? (value.rawChampionName ?? value.championName ?? value.apiId ?? value.name) : value;
  if (raw == null) return null;
  const rawApiId = String(raw).match(/^game_character_displayname_([a-z0-9_]+)$/i)?.[1] ?? String(raw);
  if (ctx.champsById.has(rawApiId)) return ctx.champsById.get(rawApiId);
  const k = normalizeKey(rawApiId);
  return ctx.champsByName.get(k) ?? ctx.champsByApi.get(k) ?? null;
}
function portrait(champ) {
  return champ ? `/assets/icons/${champ.id}.png` : '';
}
function itemIcon(ctx, id) {
  const sid = String(id);
  if (ctx.itemIcons && !ctx.itemIcons.has(sid)) return '';
  return `/assets/build-icons/items/${sid}.png`;
}
const WARD_ITEM_ID = '2055';
const WARD_ITEM_NAME = '控制守卫（真眼）';
const WARD_ITEM_GOLD = 75;
const WARD_ITEM_ICON = '/assets/icons/control-ward.svg';
function normalizeItems(ctx, rawItems) {
  if (!Array.isArray(rawItems)) return [];
  return rawItems.map(it => {
    const id = String(it?.itemID ?? it?.id ?? '');
    const data = ctx.items[id];
    const isWard = id === WARD_ITEM_ID;
    return {
      id, count: Math.max(1, clampNum(it?.count, 1)),
      name: isWard ? WARD_ITEM_NAME : (data?.name || it?.displayName || it?.name || `装备 ${id}`),
      gold: isWard ? WARD_ITEM_GOLD : clampNum(data?.gold, 0),
      icon: isWard ? WARD_ITEM_ICON : itemIcon(ctx, id),
    };
  }).filter(it => it.id);
}
function summonerNames(raw) {
  const spells = raw?.summonerSpells ?? raw?.summonerSpellOne ? raw?.summonerSpells ?? { summonerSpellOne: raw?.summonerSpellOne, summonerSpellTwo: raw?.summonerSpellTwo } : {};
  return [spells?.summonerSpellOne, spells?.summonerSpellTwo].map(spellName).filter(Boolean);
}
function scoreOf(raw) {
  const s = raw?.scores ?? {};
  return { kills: clampNum(s.kills), deaths: clampNum(s.deaths), assists: clampNum(s.assists), cs: clampNum(s.creepScore ?? s.CS), wardScore: clampNum(s.wardScore) };
}
function plainPlayer(ctx, raw, ownTeam) {
  const champ = findChampion(ctx, raw);
  const sc = scoreOf(raw);
  return {
    championId: champ?.id ?? null, apiId: champ?.apiId ?? String(raw?.championName ?? ''), name: champ?.name ?? String(raw?.championName ?? raw?.rawChampionName ?? '未知英雄'), epithet: champ?.epithet ?? '', portrait: portrait(champ), team: raw?.team ?? '', position: raw?.position ?? '', isEnemyTeam: Boolean(raw?.team && ownTeam && raw.team !== ownTeam),
    summonerName: raw?.summonerName ?? '', level: clampNum(raw?.level, 1), isDead: Boolean(raw?.isDead), respawnTimer: clampNum(raw?.respawnTimer),
    scores: sc, items: normalizeItems(ctx, raw?.items), summoners: summonerNames(raw),
  };
}
export function compactRec(rec) {
  if (!rec) return null;
  const items = list => (list ?? []).filter(Boolean).map(x => ({ id: String(x.id ?? x.item?.id ?? ''), name: x.name ?? x.item?.name ?? '', icon: x.icon?.replace(/^\.\//, '/') ?? x.item?.icon?.replace(/^\.\//, '/') ?? '', gold: clampNum(x.gold ?? x.item?.gold, 0) }));
  const runes = rec.runes ?? {};
  return {
    championName: rec.champion?.name ?? '',
    patch: rec.patch ?? '', lowSample: Boolean(rec.lowSample), sample: rec.sample ? { play: rec.sample.play, pickRate: rec.sample.pickRate, label: rec.sample.label } : null,
    role: rec.role ?? '',
    archetypes: (rec.archetypes ?? []).map(a => ({
      id: a.id, name: a.name, primary: Boolean(a.primary),
      core: (a.core ?? []).map(String), pool: (a.pool ?? []).map(String),
      boots: a.boots ?? {}, def: a.def ?? null,
    })),
    summonerSpells: rec.summonerSpells?.list?.length ? {
      list: rec.summonerSpells.list.map(s => ({ id: String(s.id ?? ''), name: s.name ?? '', icon: s.icon?.replace(/^\.\//, '/') ?? '' })),
      play: clampNum(rec.summonerSpells.play, 0), win: clampNum(rec.summonerSpells.win, 0), pickRate: clampNum(rec.summonerSpells.pickRate, 0),
    } : null,
    runes: {
      keystone: runes.keystone?.name ?? '', primaryTree: runes.primaryTree?.name ?? '', secondaryTree: runes.secondaryTree?.name ?? '',
      primary: (runes.primaryRunes ?? []).map(r => r.name), secondary: (runes.secondaryRunes ?? []).map(r => r.name), shards: (runes.shards ?? []).map(r => r.name),
      // 供局内“本局符文”卡使用；名称字段保留给旧页面/纯文字简报。
      primaryTreeIcon: runes.primaryTree?.icon?.replace(/^\.\//, '/') ?? '', secondaryTreeIcon: runes.secondaryTree?.icon?.replace(/^\.\//, '/') ?? '',
      primaryItems: (runes.primaryRunes ?? []).map(r => ({ name: r.name, icon: r.icon?.replace(/^\.\//, '/') ?? '' })),
      secondaryItems: (runes.secondaryRunes ?? []).map(r => ({ name: r.name, icon: r.icon?.replace(/^\.\//, '/') ?? '' })),
      shardItems: (runes.shards ?? []).map(r => ({ name: r.name, id: r.id })),
    },
    // Keep the browser and live view on one flat shape: the source loadout
    // already returns arrays, and boots as an item (not an {item} wrapper).
    build: {
      engine: rec.build?.engine ?? null,
      planId: rec.build?.planId ?? '',
      planName: rec.build?.planName ?? '',
      bootReason: rec.build?.boots?.reason ?? '',
      starter: items(rec.build?.starter?.items),
      boots: rec.build?.boots?.item ? { name: rec.build.boots.item.name, icon: rec.build.boots.item.icon?.replace(/^\.\//, '/'), gold: clampNum(rec.build.boots.item.gold), id: String(rec.build.boots.item.id) } : null,
      core: items(rec.build?.core?.items), corePickRate: clampNum(rec.build?.core?.pickRate),
      followUps: (rec.build?.followUps ?? []).slice(0, 3).map(x => ({ name: x.item?.name ?? '', icon: x.item?.icon?.replace(/^\.\//, '/') ?? '', label: x.label ?? '', pickRate: clampNum(x.pickRate) })),
      reference: (rec.build?.reference ?? []).map(x => ({ id: String(x.id ?? ''), name: x.name ?? '', icon: x.icon?.replace(/^\.\//, '/') ?? '', gold: clampNum(x.gold, 0) })),
      adaptive: (rec.adaptations ?? []).slice(0, 3).map(a => ({ id: a.item?.id ?? a.id ?? '', label: a.label ?? '', priority: a.priority ?? 'medium', name: a.item?.name ?? '', icon: a.item?.icon?.replace(/^\.\//, '/') ?? '', gold: clampNum(a.item?.gold, 0), reason: a.reason ?? '', action: a.action ?? '', tradeoff: a.tradeoff ?? '' })),
      bootAlternatives: (rec.bootAlternatives ?? []).map(b => ({ id: b.item?.id ?? '', name: b.item?.name ?? '', icon: b.item?.icon?.replace(/^\.\//, '/') ?? '', gold: clampNum(b.item?.gold, 0), label: b.label ?? '', reason: b.reason ?? '', tradeoff: b.tradeoff ?? '', priority: b.priority ?? 'medium' })),
    },
  };
}

/** 赛前或实时阵容的本地规则推演。所有说明均为训练参考，不是胜率预测。 */
export function buildPrep(ctx, { ownId, laneIds = [], enemyIds = [], allyIds = [], role }) {
  const own = findChampion(ctx, ownId);
  if (!own) return { available: false, message: '请选择一个英雄，生成赛前预案。' };
  const roleKey = role ? roleKeyOf(role) : defaultRoleForChampion(ctx, own.id);
  const unique = arr => [...new Set(arr.map(id => findChampion(ctx, id)).filter(Boolean).map(c => c.id))];
  const lane = unique(laneIds).filter(id => id !== own.id);
  const rosterEnemies = unique(enemyIds.length ? enemyIds : lane).filter(id => id !== own.id);
  const rosterAllies = unique(allyIds).filter(id => id !== own.id && !rosterEnemies.includes(id));
  // 引擎的 allyIds 是五个位置索引数组；教练只使用阵容名单，因此按顺序填入未占用位置。
  const result = analyzeComposition(ctx.dataset, { myRole: roleKey, myId: own.id, enemyIds: rosterEnemies, allyIds: rosterAllies });
  let rec = null;
  try {
    rec = buildOpggRecommendation(result, roleKey, ctx) ?? buildRecommendation(result, ctx.builds, roleKey);
    if (!rec) rec = buildRecommendation(result, ctx.builds, defaultRoleForChampion(ctx, own.id));
  } catch { rec = null; }
  const byChampId = new Map(result.enemies.map(e => [e.champion.id, e]));
  const laneCards = lane.map(id => byChampId.get(id)).filter(Boolean);
  const focusCards = laneCards.length ? laneCards : result.enemies.slice(0, 2);
  const roleTags = new Map();
  for (const c of focusCards) for (const t of c.threats) for (const key of t.tagKeys ?? []) roleTags.set(key, (roleTags.get(key) ?? 0) + 1);
  const countTag = k => result.tagTotals.find(t => t.key === k)?.count ?? 0;
  const mobileOwn = own.abilities.filter(a => a.tags.some(t => MOBILE.has(t)));
  const peelOwn = own.abilities.filter(a => a.tags.some(t => PEEL.has(t)));
  const priorities = [];
  const top = focusCards[0];
  if (top) {
    // keyPoint 在没有硬控目标时已经包含第一条威胁提示，避免同一句话重复出现。
    const tip = top.threats[0]?.tips?.[0] ?? '';
    priorities.push({ tone: 'danger', title: `先认清 ${top.champion.name} 的起手`, text: tip && !top.keyPoint.includes(tip) ? `${top.keyPoint} ${tip}`.trim() : top.keyPoint });
  }
  if (focusCards.some(c => c.threats.some(t => t.tagKeys.some(k => HARD.has(k))))) priorities.push({ tone: 'warn', title: '关键控制没交，就不要先上前', text: '对线期不要为了一个前排兵走进辅助/射手的同时命中范围。等对方硬控或位移先交，再前压输出；被先手时先往己方辅助的方向拉，而不是直线退向塔下。' });
  if (countTag('SUSTAIN') >= 2) priorities.push({ tone: 'info', title: '对手回复多：换血要打完整', text: '别只摸一下就走，否则只是帮对面攒回复。想换血就配合辅助打出足够深的一套；中后期留意重伤装的时机。' });
  if (countTag('SLOW') >= 2) priorities.push({ tone: 'info', title: '被减速后斜着退', text: '减速会让后续控制更容易命中。不要把走位退成一条直线；尽量贴着兵线或墙边离开技能范围，位移留给真正无法走开的起手。' });
  if (result.totals?.hard >= 3) priorities.push({ tone: 'warn', title: '团战不要第一个露头', text: '先等对方第一轮强开/关键硬控交掉，再找最近且能打到的目标。你是持续输出，不是开团手；闪现向前只在你确定能收掉且队友能接时应答。' });
  if (!mobileOwn.length) priorities.push({ tone: 'warn', title: `${own.name} 没有常规位移：站位就是你的防御装`, text: `${peelOwn.length ? `你的自保牌是 ${peelOwn.map(a => `${a.key}·${a.name}`).join('、')}，别随手清兵。` : '你主要依靠走位、闪现和队友保护，别把技能全交给清兵。'}把闪现视为保命，不是需要时向前追人的加速键。` });
  else priorities.push({ tone: 'good', title: '位移是选择权，不是入场券', text: `你的 ${mobileOwn.map(a => `${a.key}·${a.name}`).join('、')} 既能追也能撤。交出去前先确认撤退路线和敌方打野信息，不要为了残血追进没有视野的野区。` });
  if (result.allyProtectors > 0 || result.allies.some(a => a.tips?.length)) priorities.push({ tone: 'good', title: '把队友的保护算进站位', text: result.selfNotes.find(n => n.includes('保护') || n.includes('护盾')) ?? '围绕带护盾、治疗的队友打，但要按他们技能是否交过来决定进退。' });
  const ownHard = own.abilities.filter(a => a.tags.some(t => HARD.has(t))).length;
  const laneHard = focusCards.reduce((n, c) => n + c.threats.filter(t => t.tagKeys.some(k => HARD.has(k))).length, 0);
  const phases = [
    { label: '1级', title: '先站安全位，把补刀变成习惯', text: laneHard ? '对方有开团/硬控手段时，不站草丛边、不和辅助并排走。第一波以尾刀和观察起手为主，不吃没有必要的消耗。' : '第一波以尾刀为主。补完每个兵立刻回撤半步；抢线可以，但别为了磨血把自己的闪现或血瓶交进去。' },
    { label: '2级', title: '前两个近战兵经验决定谁能先手', text: '第二波前两个近战兵先倒的一方通常先到2级。看到自家先升2，可以短暂前压换血；如果对手先升2，立刻退到技能范围外，不硬顶。' },
    { label: '3级', title: '技能齐了：开始记对面关键冷却', text: ownHard ? '你有控制可用，但它更适合反打或留人，不要在最远距离随便交掉。等对手先走近兵线或先交位移再考虑跟伤害。' : '你没有稳定的硬控先手，3级后更要靠补刀位置和辅助配合找机会。对面的关键控制/位移交过，才是你多A一两下的窗口。' },
    { label: '6级', title: '大招就绪不等于必须All-in', text: `先看对方控制、治疗/护盾和关键位移是否交过。${own.name} 的大招也有自己的命中条件：血线不够深、队友跟不上时，留着下一次机会比闪现向前更稳。` },
    { label: '第一次回城', title: '兵线、血量、金币三选二再回', text: '别在敌方一大波兵进塔时回城。低血先退到安全处再读条；金币够关键装备时，先把兵线推到对手塔前或放给对手，回城后把装备优势变成下路压力。' },
  ];
  const dangerAbilities = [];
  for (const card of focusCards) for (const t of card.threats.slice(0, 3)) dangerAbilities.push({ champion: card.champion.name, championId: card.champion.id, portrait: portrait(card.champion), key: t.key, name: t.name, tags: (t.tags ?? []).map(x => x.label), severity: t.severity, cdText: t.cdText, tip: t.tips?.[0] ?? TAG_META[t.tagKeys?.[0]]?.tip ?? '' });
  if (!dangerAbilities.length) for (const card of focusCards) for (const a of card.champion.abilities.filter(a => a.tags.length).slice(0, 2)) dangerAbilities.push({ champion: card.champion.name, championId: card.champion.id, portrait: portrait(card.champion), key: a.key, name: a.name, tags: a.tags.map(k => TAG_META[k]?.label ?? k), severity: 1, cdText: `冷却 ${a.cd?.join(' / ') ?? '视等级'} 秒`, tip: TAG_META[a.tags[0]]?.tip ?? '' });
  const names = focusCards.map(c => c.champion.name).join('、');
  const headline = focusCards.length ? `${own.name} 先盯住 ${names}` : `${own.name}：先在比赛里确认你的对手`;
  const summary = laneCards.length ? `本预案针对下路对位的 ${names}；${laneHard ? `发现 ${laneHard} 个需要特别警惕的硬控手段，先学会规避再谈换血。` : '对位没有特别突出的硬控标签，胜负更看补刀、兵线与打野动向。'}` : '预约阶段可先手选下路对手预习；进入对局后会自动读取双方五人，并按整局阵容更新提醒。';
  return {
    available: true,
    generatedFor: { ownId: own.id, laneIds: lane, enemyIds: rosterEnemies, allyIds: rosterAllies },
    headline, summary,
    own: { id: own.id, apiId: own.apiId, name: own.name, epithet: own.epithet, roles: own.roles, portrait: portrait(own) },
    laneEnemies: focusCards.map(c => ({ id: c.champion.id, name: c.champion.name, epithet: c.champion.epithet, portrait: portrait(c.champion), level: c.level?.label ?? '', score: c.score ?? 0 })),
    priorities: priorities.slice(0, 5), phases, dangerAbilities: dangerAbilities.slice(0, 6),
    selfNotes: result.selfNotes.slice(0, 4), teamRules: result.teamRules.slice(0, 4).map(r => ({ title: r.title, text: r.text, level: r.level })),
    rec: compactRec(rec),
    disclaimer: '赛前预案由英雄技能标签和阵容规则生成，适合建立检查顺序；它不是胜率预测，也不能替代你对线时的实际观察。',
  };
}

/** 将任意来源的官方结构快照规范化；live 和 demo 共用同一套处理。 */
const LANE_POSITION_SCOPE = { top: ['TOP'], jungle: ['JUNGLE'], mid: ['MIDDLE'], adc: ['BOTTOM'], support: ['UTILITY'] };
/**
 * 局内对线英雄判定：跟随我方本局位置（下路/辅助互相看敌方下路+辅助，其余位置只看同位置）。
 * 官方十人都有 position 时直接按位置取；十人全都没有 position 时才按职业兜底并标为推定；
 * 位置未知或同位置敌人不在公开数据里时返回空，装备推荐不拿别路敌人当“对线”。
 */
function buildLaneSituation(own, ownChamp, enemiesRaw, ctx) {
  const rawPos = String(own?.position ?? '').trim().toLowerCase();
  const mappedLane = POSITION_TO_LANE[rawPos] || '';
  const enemyPairs = (enemiesRaw ?? []).map(p => ({ p, champion: findChampion(ctx, p) })).filter(x => x.champion);
  const enemies = enemyPairs.map(x => x.champion);
  if (!mappedLane) {
    // 我方位置没有公开时不猜对线英雄：对线加成不启用，只按敌方阵容与金币推算（与赛前 BP“位置未知不用对位样本”同一口径）。
    return { laneKey: '', laneSource: 'unknown', laneOpponents: [], enemies, ownChampion: ownChamp || null };
  }
  const scope = MY_LANE_SCOPE[mappedLane] || [];
  const scopePositions = new Set(scope.flatMap(k => LANE_POSITION_SCOPE[k] || []));
  const withPosition = enemyPairs.filter(x => ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'].includes(String(x.p.position ?? '').toUpperCase()));
  let laneOpponents = [];
  let laneSource = 'unknown';
  if (withPosition.length) {
    laneOpponents = withPosition.filter(x => scopePositions.has(String(x.p.position).toUpperCase())).map(x => x.champion);
    laneSource = 'position';
  } else if (enemyPairs.length && (mappedLane === 'adc' || mappedLane === 'support')) {
    // 仅当我方位置已确认、而敌方十人全都没有 position 时才按职业兜底，并标为推定。
    laneOpponents = enemyPairs.filter(x => (x.champion.roles ?? []).some(r => r === '射手' || r === '辅助')).map(x => x.champion);
    laneSource = laneOpponents.length ? 'inferred' : 'unknown';
  }
  return {
    laneKey: mappedLane, laneSource,
    laneOpponents: [...new Map(laneOpponents.map(c => [c.id, c])).values()],
    enemies,
    ownChampion: ownChamp || null,
  };
}

export function normalizeLiveSnapshot(raw, ctx, { mode = 'live', nowMs = Date.now() } = {}) {
  const data = raw?.gameData ?? {};
  const active = raw?.activePlayer ?? {};
  const players = Array.isArray(raw?.allPlayers) ? raw.allPlayers : [];
  let ownRaw = players.find(p => samePlayer(p, active));
  if (!ownRaw && active.championName) ownRaw = players.find(p => findChampion(ctx, p)?.id === findChampion(ctx, active)?.id);
  if (!ownRaw && players.length === 1) ownRaw = players[0];
  if (!ownRaw) return { error: '已连上本地接口，但暂时无法把「当前玩家」对应到十名英雄中。', mode, nowMs };
  const ownChamp = findChampion(ctx, ownRaw);
  // 本局自己的分路：优先官方十人/activePlayer 的 position（如 UTILITY=辅助、BOTTOM=下路），
  // 缺失时按英雄职业标签推断，避免把辅助/中单/上单英雄一律当作 ADC 去取 OP.GG 出装。
  const ownRole = roleFromLivePosition(ownRaw.position ?? ownRaw.teamPosition ?? ownRaw.individualPosition
    ?? active.position ?? active.teamPosition ?? active.individualPosition)
    || defaultRoleForChampion(ctx, ownChamp?.id);
  const team = ownRaw.team ?? '';
  const make = p => plainPlayer(ctx, p, team);
  const ownPublic = make(ownRaw);
  const alliesRaw = players.filter(p => p !== ownRaw && p.team === team);
  const enemiesRaw = players.filter(p => p.team && p.team !== team);
  const allies = alliesRaw.map(make);
  const enemies = enemiesRaw.map(make);
  const stats = active.championStats ?? {};
  const sc = scoreOf(ownRaw);
  const gt = Math.max(0, clampNum(data.gameTime));
  const hpMax = clampNum(stats.maxHealth, 0), hp = clampNum(stats.currentHealth, hpMax);
  const manaMax = clampNum(stats.maxMana ?? stats.resourceMax, 0), mana = clampNum(stats.mana ?? stats.resourceValue, 0);
  const activeItems = Array.isArray(active.items) ? active.items : null;
  const items = activeItems ? normalizeItems(ctx, activeItems) : ownPublic.items;
  const level = clampNum(active.level ?? ownRaw.level, 1);
  const summoners = summonerNames(active).length ? summonerNames(active) : ownPublic.summoners;
  const gameMode = String(data.gameMode ?? '');
  const mapNumber = clampNum(data.mapNumber, 11);
  const supported = ['CLASSIC', 'PRACTICETOOL'].includes(gameMode) || !gameMode ? mapNumber === 11 : false;
  const own = {
    ...ownPublic, level, isDead: Boolean(active.isDead ?? ownRaw.isDead), respawnTimer: clampNum(active.respawnTimer ?? ownRaw.respawnTimer),
    gold: clampNum(active.currentGold), hpPct: hpMax > 0 ? Math.max(0, Math.min(1, hp / hpMax)) : 0, hp, hpMax,
    manaPct: manaMax > 0 ? Math.max(0, Math.min(1, mana / manaMax)) : null, mana, manaMax,
    items,
    scores: sc, csPerMin: gt >= 60 ? Math.round((sc.cs / gt * 60) * 10) / 10 : 0,
    summoners, championStats: { attackDamage: clampNum(stats.attackDamage), armor: clampNum(stats.armor), magicResist: clampNum(stats.magicResist), attackSpeed: clampNum(stats.attackSpeed), moveSpeed: clampNum(stats.moveSpeed), abilityPower: clampNum(stats.abilityPower), critChance: clampNum(stats.critChance) },
  };
  let analysis = null, rec = null, prep = null, error = null;
  if (!supported) error = '当前接口显示的不是召唤师峡谷经典对局；本教练只针对单双排/普通队的 ADC 场景。';
  else if (!ownChamp) error = `识别到当前英雄为 ${ownRaw.championName ?? '未知'}，本机 16.24.1 资料库尚无该英雄，暂时显示基础计时。`;
  else {
    try {
      const draft = { myRole: ownRole, myId: ownChamp.id, enemyIds: enemiesRaw.map(p => findChampion(ctx, p)?.id).filter(Boolean), allyIds: alliesRaw.map(p => findChampion(ctx, p)?.id).filter(Boolean) };
      const result = analyzeComposition(ctx.dataset, draft);
      const cardMap = new Map(result.enemies.map(e => [e.champion.id, e]));
      analysis = {
        risk: result.risk, totals: result.totals, teamRules: result.teamRules.map(r => ({ level: r.level, title: r.title, text: r.text })),
        selfNotes: result.selfNotes, tagTotals: result.tagTotals.slice(0, 8),
      };
      for (const e of enemies) if (e.championId && cardMap.has(e.championId)) {
        const card = cardMap.get(e.championId);
        e.threat = { level: card.level.label, tone: card.level.tone, keyPoint: card.keyPoint, summary: card.summary, archetypes: card.archetypes.map(a => a.label), topAbilities: card.threats.slice(0, 3).map(t => ({ key: t.key, name: t.name, tags: t.tags.map(x => x.label), tip: t.tips?.[0] ?? '', severity: t.severity, cdText: t.cdText, cd: Array.isArray(t.cd) ? t.cd.map(Number).filter(Number.isFinite) : [] })) };
      }
      try {
        rec = buildOpggRecommendation(result, ownRole, ctx) ?? buildRecommendation(result, ctx.builds, ownRole);
        // 该英雄在该位置暂无任何数据（非常规分路）时，回退到英雄本命路线，避免推荐空白。
        if (!rec) rec = buildRecommendation(result, ctx.builds, defaultRoleForChampion(ctx, ownChamp?.id));
      } catch { rec = null; }
      // 官方接口在部分模式给出 position，有时只有本地化称号。有位置时直接取敌方下路；
      // 缺位置时才按职业标签粗筛，不能把无分路的匹配度说成官方分路。
      const positioned = enemiesRaw.filter(p => ['BOTTOM', 'UTILITY'].includes(String(p.position || '').toUpperCase())).map(p => findChampion(ctx, p)).filter(Boolean);
      const guessedLane = positioned.length ? positioned.map(c => c.id) : enemiesRaw.filter(p => { const c = findChampion(ctx, p); return c && (c.roles.includes('辅助') || c.roles.includes('射手')); }).map(p => findChampion(ctx, p).id);
      prep = buildPrep(ctx, { ownId: ownChamp.id, role: ownRole, laneIds: guessedLane.length ? guessedLane : [], enemyIds: enemies.map(e => e.championId).filter(Boolean), allyIds: allies.map(e => e.championId).filter(Boolean) });
    } catch (e) { error = `本地规则分析暂时没有完成：${e.message}`; }
  }
  const compact = compactRec(rec);
  // 装备进度推荐：在 OP.GG 全量 15 套核心路线中按已出非鞋大件匹配锚定套，只显示未出大件成装（套内原顺序，只推大件）。
  const opggEntry = ownChamp && ctx?.opggBuilds?.get(`${Number(ownChamp.id)}:${ownRole}`) || null;
  const armorEnemies = enemiesRaw.map(p => {
    const c = findChampion(ctx, p);
    return { championId: c?.id ?? null, name: c?.name ?? String(p?.championName ?? ''), level: clampNum(p?.level, 1), items: normalizeItems(ctx, p?.items).map(it => ({ id: it.id, count: it.count })) };
  });
  let shopState = null;
  if (ownChamp && ctx && typeof ctx === 'object') {
    if (!(ctx.shopAdviceStates instanceof Map)) ctx.shopAdviceStates = new Map();
    const stateKey = `${mode}:${Number(ownChamp.id)}:${ownRole}`;
    shopState = ctx.shopAdviceStates.get(stateKey) || null;
    // 新一局（游戏时间大幅回退）时重置锚定状态
    if (shopState && Number(shopState.lastGameTime) > 0 && gt + 15 < Number(shopState.lastGameTime)) shopState = null;
    if (!shopState) shopState = { lastGameTime: gt };
    shopState.lastGameTime = gt;
    ctx.shopAdviceStates.set(stateKey, shopState);
  }
  // OP.GG 预取刚到货时（此前用静态路线兜底），清一次 prevBigKey 让锚定套落到真实 OP.GG 15 套上
  if (shopState && opggEntry && !shopState.hadOpgg) shopState.prevBigKey = null;
  if (shopState) shopState.hadOpgg = Boolean(opggEntry);
  const shop = buildShopAdvisor(own, compact, ctx.shop, {
    ddragon: ctx.ddragon,
    championName: ownChamp?.name ?? '',
    enemies: armorEnemies,
    ...(opggEntry ? { opggEntry } : {}),
    ...(shopState ? { state: shopState } : {}),
  });
  // 非鞋大件集合变化（或首次出路线）时：本地结果已在上方同步生成（0ms），后台节流（5 分钟）联网刷新 OP.GG 最新数据
  if (ownChamp && shop?._reselected && ctx) {
    try { refreshChampionRecommendation(ctx, Number(ownChamp.id), ownRole); } catch { /* 后台刷新失败不影响本地推荐 */ }
  }
  const enemyWatch = buildEnemyWatch(enemies, ctx.builds);
  const skillAdvice = adviseSkillLevel(ownChamp, level, active.abilities ?? ownRaw.abilities ?? {});
  return {
    mode, isDemo: mode === 'demo', nowMs, supported, error,
    gameTime: gt, timeText: fmtTime(gt), gameMode, mapName: data.mapName ?? '',
    own: { ...own, champion: ownChamp ? { id: ownChamp.id, apiId: ownChamp.apiId, name: ownChamp.name, epithet: ownChamp.epithet, portrait: portrait(ownChamp), roles: ownChamp.roles } : { id: null, apiId: String(ownRaw.championName ?? ''), name: ownPublic.name, epithet: '', portrait: '', roles: [] } },
    enemies, allies, analysis, rec: compact, shop, enemyWatch, prep, skillAdvice,
    events: Array.isArray(raw?.events?.Events) ? raw.events.Events : [],
    _rawPlayers: players,
    result: null,
  };
}

export function demoRecap(result = {}) { return result; }

/** 提醒节奏控制：文本提醒宽松节流，语音仅在高优先级且间隔足够时建议朗读。 */
export class CoachSession {
  constructor(mode = 'live', ctx = null) {
    this.mode = mode; this.sessionId = `${mode}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    this.ctx = ctx;
    this.snapshot = null; this.firstObservedAt = 0; this.lastObservedAt = 0; this.lastObservedWall = 0;
    this.feed = []; this.seenEvents = new Set(); this.timeline = []; this.onceKeys = new Set(); this.lastKeyAt = new Map();
    this.lastSpokenAt = 0; this.seq = 0; this.prev = null; this.finalized = false; this.report = null; this.endReason = null;
    // 资源从开局就开始计时：首条小龙 5:00、首条大龙 20:00；击杀后改成下一只窗口（5 / 6 分钟）。
    this.timers = {
      dragonNextAt: 300, baronNextAt: 1200, dragonOwner: null, baronOwner: null,
      dragonKills: 0, baronKills: 0, enemyDeaths: [], laneRespawns: {},
    };
    // 对线敌人「阵亡→复活」的公开数据状态：只用来在真正看到复活后启动分路固定秒数的回线估算。
    this._laneDeadSeen = new Set(); this._laneWatchGameTime = null;
    this.startedAtWall = 0; this.timersEstimated = true;
    // 屏幕识读是可选的补充观察：只接收浏览器本地 OCR 的文字，不保存截图/视频。
    this.screen = { active: false, lastAt: 0, lines: [], matched: [], seen: new Set(), observations: 0, lastOcrMs: 0, casts: [], castTrack: new Map() };
    // 小地图侦察：只在主动共享屏幕后由本机图像识别提供；是带延迟的近似位置，不是官方坐标。
    this.minimap = { observations: 0, hits: 0, misses: 0, last: null, lastSeen: null, lastSeenAt: 0, lastAlertZone: null, lastAlertAt: 0, lastError: null, lastAt: 0, sightings: [] };
    // ONNX 多英雄用「同英雄+同分区连续 2 帧」确认，避免偶发误识别直接变成语音提醒。
    this._minimapSightingTracker = new MinimapSightingTracker({ confirmFrames: 2 });
    this._minimapSightingAlertAt = new Map();
    // 玩家点按或明确聊天文字触发的“敌方关键技能计时”。绝不来自内存或官方冷却字段。
    this.marks = []; this.markSeq = 0;
    // 敌方闪现冷却估算（玩家上报后的估算器）：独立于通用报点，权威状态保存在服务端。
    this.flashTimers = new FlashTimerStore({ baseCooldownSec: FLASH_BASE_COOLDOWN_SEC, sessionId: this.sessionId });
    this.skillAdvice = null;
    this._skillAnnouncement = null;
    this._skillAnnounceUntil = 0;
    // 装备监控：只在相邻两次公开快照之间做“敌方装备栏新增了什么”的差异检测。
    // 首次看到对局只建立基线，不把对手开局已有的装备当作刚买；套装/消耗品的小额变动不计。
    this.itemWatch = { baselineReady: false, changes: [], total: 0 };
    this._enemyItemBaseline = null;
  }

  _voice(tone, now) {
    if (!['urgent', 'alert'].includes(tone)) return false;
    if (now - this.lastSpokenAt < 18000) return false;
    this.lastSpokenAt = now; return true;
  }
  /** 手动报点：只有玩家点按“交了”才启动估算计时；同目标同技能再次点按会重置。 */
  markSkill({ championId, kind = 'summoner', key, source = 'manual', silent = false } = {}) {
    if (this.finalized || !this.snapshot?.enemies) return { ok: false, message: '目前没有可记录的对局。' };
    const enemy = this.snapshot.enemies.find(e => String(e.championId) === String(championId) || e.apiId === championId);
    const watch = enemy && (this.snapshot.enemyWatch ?? []).find(w => w.unitKey === String(enemy.championId));
    if (!enemy || !watch) return { ok: false, message: '当前敌方阵容里没有这个英雄。' };
    const k = kind === 'ability' ? 'ability' : 'summoner';
    const est = estimatedCooldown(watch, k, String(key ?? ''), enemy);
    if (!est || !Number.isFinite(est.cooldownSec) || est.cooldownSec <= 0) return { ok: false, message: '这个技能没有可用的基础冷却资料，请直接观察游戏画面。' };
    const now = Date.now();
    const previous = this.marks.find(m => m.championId === String(enemy.championId) && m.kind === k && m.key === String(key));
    const markSource = source === 'ocr' ? 'ocr' : 'manual';
    const basis = markSource === 'ocr' && typeof est.basis === 'string' && est.basis.includes('按你点按的时刻起算')
      ? est.basis.replace('按你点按的时刻起算', '按识别到聊天播报/屏幕文字的时刻起算')
      : est.basis;
    const mark = { id: previous?.id ?? ++this.markSeq, championId: String(enemy.championId), championName: enemy.name, portrait: enemy.portrait, kind: k, key: String(key), name: est.name, icon: est.icon ?? '', cooldownSec: est.cooldownSec, readyAtWall: now + est.cooldownSec * 1000, startedAt: new Date(now).toISOString(), gameTimeAt: this.snapshot.gameTime, source: markSource, basis };
    if (previous) this.marks.splice(this.marks.indexOf(previous), 1);
    this.marks.push(mark);
    if (!silent) this._push('good', `已记下：${enemy.name} 的${est.name}进入估算冷却`, `从你点按的这一刻起按约 ${Math.ceil(est.cooldownSec)} 秒估算，剩约 ${est.cooldownSec} 秒。${est.basis} 若看错人或已经过了一段时间，可以直接重新报点或撤销。`, { category: 'track', key: `mark-${enemy.championId}-${k}-${mark.key}` });
    return { ok: true, mark: this.decorateMark(mark, now) };
  }
  decorateMark(m, now = Date.now()) {
    const ms = Math.max(0, m.readyAtWall - now), remainingSec = Math.max(0, Math.ceil(ms / 1000));
    return { id: m.id, championId: m.championId, championName: m.championName, portrait: m.portrait, kind: m.kind, key: m.key, name: m.name, icon: m.icon, cooldownSec: m.cooldownSec, remainingSec, elapsedSec: Math.max(0, Math.floor((now - (m.readyAtWall - m.cooldownSec * 1000)) / 1000)), ready: ms <= 0, startedAt: m.startedAt, gameTimeAt: m.gameTimeAt, source: m.source, basis: m.basis };
  }
  publicMarks(now = Date.now()) {
    // 转好后停留 5 秒，随后自动消失，不再永久显示“已转好”。
    this.marks = this.marks.filter(m => now < m.readyAtWall + MARK_READY_HOLD_MS);
    return this.marks.map(m => this.decorateMark(m, now));
  }
  undoMark(id) {
    const before = this.marks.length; this.marks = this.marks.filter(m => m.id !== Number(id));
    return { ok: this.marks.length < before, message: this.marks.length < before ? '已撤销这条手动报点。' : '没有找到这条计时。' };
  }
  clearMarks() { this.marks = []; return { ok: true }; }
  _push(tone, title, text, { category = 'coach', voice = false, once = null, cooldown = 0, key = null, time = null } = {}) {
    const now = this.snapshot?.nowMs ?? Date.now();
    if (once) { if (this.onceKeys.has(once)) return null; this.onceKeys.add(once); }
    const throttleKey = key ?? once;
    if (throttleKey && cooldown) {
      const last = this.lastKeyAt.get(throttleKey) ?? -Infinity;
      if (now - last < cooldown) return null;
      this.lastKeyAt.set(throttleKey, now);
    }
    const item = { id: ++this.seq, tone, title, text, category, gameTime: this.snapshot?.gameTime ?? 0, at: new Date().toISOString(), voice: Boolean(voice) && this._voice(tone, now) };
    this.feed.push(item);
    if (this.feed.length > 100) this.feed.splice(0, this.feed.length - 100);
    return item;
  }
  _teamOf(rawName, players) {
    if (!rawName) return null;
    const target = String(rawName).toLowerCase();
    return players.find(p => namesOf(p).includes(target))?.team ?? (rawName === 'ORDER' || rawName === 'CHAOS' ? rawName : null);
  }
  _eventTeam(event, players) {
    return event?.WinningTeam ?? event?.AcingTeam ?? this._teamOf(event?.KillerName, players) ?? null;
  }
  /** 只根据官方装备栏的前后差异发现“新增装备”，不读取商店、不推断回城时间。 */
  _watchEnemyItems(snapshot) {
    const enemies = Array.isArray(snapshot?.enemies) ? snapshot.enemies : [];
    const next = new Map();
    for (const enemy of enemies) {
      const totals = new Map();
      for (const item of (Array.isArray(enemy?.items) ? enemy.items : [])) {
        const id = String(item?.id ?? '');
        // 控制守卫本身价格低于 250，但它是“装备与真眼提醒”的核心目标，单独纳入监控。
        if (!id || (clampNum(item?.gold, 0) < 250 && id !== WARD_ITEM_ID)) continue;
        totals.set(id, (totals.get(id) ?? 0) + Math.max(1, clampNum(item?.count, 1)));
      }
      next.set(String(enemy?.championId ?? enemy?.name ?? ''), totals);
    }
    const prev = this._enemyItemBaseline;
    this._enemyItemBaseline = next;
    if (!prev || !this.itemWatch.baselineReady) {
      this.itemWatch.baselineReady = enemies.length > 0;
      return;
    }
    const now = snapshot.nowMs ?? Date.now();
    for (const enemy of enemies) {
      const key = String(enemy?.championId ?? enemy?.name ?? '');
      const oldMap = prev.get(key) ?? new Map();
      const newMap = next.get(key) ?? new Map();
      const added = [];
      for (const [id, count] of newMap) {
        const delta = count - (oldMap.get(id) ?? 0);
        if (delta <= 0) continue;
        const item = (enemy.items ?? []).find(it => String(it.id) === id);
        added.push({ id, name: item?.name ?? `装备 ${id}`, icon: item?.icon ?? '', gold: Math.round(clampNum(item?.gold, 0)), count: delta });
      }
      if (!added.length) continue;
      const change = { championId: enemy.championId ?? null, championName: enemy.name || '敌方英雄', gameTime: Math.max(0, clampNum(snapshot.gameTime)), at: now, items: added };
      this.itemWatch.changes.push(change);
      this.itemWatch.total += 1;
      if (this.itemWatch.changes.length > 20) this.itemWatch.changes = this.itemWatch.changes.slice(-20);
      const names = added.map(it => `${it.name}${it.count > 1 ? ` ×${it.count}` : ''}`).join('、');
      this._push('warn', `装备监控：${enemy.name} 更新了装备`, `${enemy.name} 的公开装备栏新增了 ${names}。这是按装备栏前后差异整理的，不代表具体回城时间；留意对方成装后的打法变化。`, { category: 'item', key: `item-feed-${key}-${Math.round(change.gameTime)}`, cooldown: 0 });
    }
  }
  _recordEnemyDeath(snapshot, victimName, eventTime) {
    const wanted = String(victimName ?? '').toLowerCase();
    if (!wanted) return null;
    const enemy = (snapshot.enemies ?? []).find(e => String(e.summonerName ?? '').toLowerCase() === wanted)
      ?? (snapshot.enemies ?? []).find(e => String(e.name ?? '').toLowerCase() === wanted);
    const raw = (snapshot._rawPlayers ?? []).find(p => namesOf(p).includes(wanted));
    const championId = enemy?.championId ?? null;
    if (!championId) return null;
    const level = Math.max(1, Math.min(18, Math.round(clampNum(enemy?.level ?? raw?.level, 1))));
    const gameTime = Math.max(0, clampNum(eventTime, 0));
    const respawnSec = respawnSecondsAt(level, gameTime);
    const record = {
      championId: String(championId), championName: enemy?.name ?? raw?.championName ?? String(victimName ?? ''),
      name: enemy?.name ?? raw?.championName ?? String(victimName ?? ''), portrait: enemy?.portrait ?? '',
      level, gameTime, respawnSec, respawnAt: gameTime + respawnSec,
    };
    // 同一英雄多次阵亡只保留最新一次（ChampionKill 是唯一来源）；已过期的记录留着由 UI 过滤。
    this.timers.enemyDeaths = this.timers.enemyDeaths.filter(d => String(d.championId) !== String(championId));
    this.timers.enemyDeaths.push(record);
    if (this.timers.enemyDeaths.length > 30) this.timers.enemyDeaths = this.timers.enemyDeaths.slice(-30);
    return record;
  }

  _processEvents(snapshot, isReplay) {
    const players = snapshot._rawPlayers ?? [];
    const ownTeam = snapshot.own?.team ?? '';
    const ownName = snapshot.own?.summonerName ?? '';
    const gt = snapshot.gameTime;
    for (const ev of snapshot.events ?? []) {
      const name = ev.EventName; if (!name || name === 'GameStart') continue;
      const idPart = ev.EventID ?? ev.EventId ?? `${ev.EventTime}|${name}|${ev.VictimName ?? ''}|${ev.DragonType ?? ''}`;
      const key = `${idPart}|${name}|${ev.EventTime ?? ''}`;
      if (this.seenEvents.has(key)) continue;
      this.seenEvents.add(key);
      const time = clampNum(ev.EventTime, gt);
      const victim = String(ev.VictimName ?? ''); const killer = String(ev.KillerName ?? '');
      const team = this._eventTeam(ev, players);
      const ours = Boolean(team && team === ownTeam);
      if (name === 'GameEnd') {
        const winning = Boolean(ev.WinningTeam) && ev.WinningTeam === ownTeam;
        snapshot.result = { winningTeam: ev.WinningTeam ?? null, outcome: ev.WinningTeam ? (winning ? 'win' : 'loss') : 'unknown', label: ev.WinningTeam ? (winning ? '胜利' : '失败') : '结果以客户端为准' };
        if (!isReplay) this._push(winning ? 'good' : 'info', winning ? '对局结束，教练记录完成' : '对局结束，教练已整理复盘', '别急着秒开下一把。看一眼本局只抓的一个改进点，再决定下一局练什么。', { category: 'system', voice: false, time });
        continue;
      }
      if (name === 'ChampionKill') {
        const victimEnemy = this._teamOf(victim, players) && this._teamOf(victim, players) !== ownTeam;
        if (victimEnemy) this._recordEnemyDeath(snapshot, victim, time);
        const verb = victim === ownName ? '你' : victim;
        if (!isReplay) {
          if (victim === ownName) {
            const killerInfo = snapshot.enemies.find(e => e.summonerName === killer);
            const tip = killerInfo?.threat?.topAbilities?.[0]?.tip || '回放时看死亡前 3 秒自己的站位，以及闪现/位移是不是先交了。';
            this._push('warn', `你被 ${killer || '对手'} 击杀了`, `先看复活时间和小地图：复活后别立刻冲向没视野的野区。教练提示：${tip}`, { category: 'death', key: 'death-tip', cooldown: 0 });
          } else if (killer === ownName) {
            this._push('good', `你击杀了 ${victim}`, '拿到优势先处理兵线再回家或转资源，别为了继续追人头把闪现和位置都交掉。', { category: 'fight', key: 'own-kill', cooldown: 1500 });
          } else if (!victimEnemy) {
            this._push('warn', `我方 ${victim} 阵亡`, '少人时先收掉能安全吃的线、把兵线放进塔前，不在敌方控制没教之前接小规模摩擦。', { category: 'fight', key: 'ally-death', cooldown: 3500 });
          } else {
            this._push('info', `敌方 ${victim} 阵亡`, '人数优势是有时限的：先推线进塔拿镀层/视野或配合队友拿资源，不要追到没有接应的深处。', { category: 'fight', key: 'enemy-death', cooldown: 3500 });
          }
        }
        if (victim === ownName || killer === ownName || victimEnemy) this.timeline.push({ time, type: 'kill', tone: victim === ownName ? 'warn' : killer === ownName ? 'good' : victimEnemy ? 'info' : 'warn', text: victim === ownName ? `阵亡：被 ${killer || '对手'} 击杀` : killer === ownName ? `击杀 ${victim}` : victimEnemy ? `敌方 ${victim} 阵亡` : `我方 ${victim} 阵亡` });
        continue;
      }
      if (name === 'DragonKill') {
        const type = DRAGON_NAMES[ev.DragonType] || ev.DragonType || '元素亚龙';
        this.timers.dragonNextAt = time + 300; this.timers.dragonOwner = team; this.timers.dragonType = type;
        this.timers.dragonKills = Math.max(0, clampNum(this.timers.dragonKills, 0)) + 1;
        this.timeline.push({ time, type: 'objective', tone: ours ? 'good' : 'warn', text: `${ours ? '我方' : '敌方'}拿到${type}` });
        if (!isReplay) {
          if (ours) this._push('good', `我方拿下${type}`, '先回城补给，再把龙带来的节奏转成下一条小龙/防御塔的视野；不要因为刚拿了龙就无脑越塔。', { category: 'objective' });
          else this._push('warn', `对手拿下${type}`, `接下来约 5 分钟对手有龙增益。避免无准备的强行接龙团；用安全兵线、塔皮和视野做交换，下一资源先提前落位。${ev.Stolen ? '（被抢龙更别上头。）' : ''}`, { category: 'objective' });
        }
        continue;
      }
      if (name === 'BaronKill') {
        this.timers.baronNextAt = time + 360; this.timers.baronOwner = team;
        this.timers.baronKills = Math.max(0, clampNum(this.timers.baronKills, 0)) + 1;
        this.timeline.push({ time, type: 'objective', tone: ours ? 'good' : 'warn', text: `${ours ? '我方' : '敌方'}拿到纳什男爵` });
        if (!isReplay) this._push(team === ownTeam ? 'good' : 'warn', team === ownTeam ? '我方拿下纳什男爵' : '对手拿下纳什男爵', team === ownTeam ? '大龙强化兵线。先回城补给，再用强化兵线逼塔/分推；让有位移的人处理边线，ADC 跟保护一起推进，别单人无视野追人。' : '接下来先保兵线、守塔和视野，清线时站在队友能接应的位置；避免单人走进被男爵强化兵线拖住的团战。', { category: 'objective' });
        continue;
      }
      if (name === 'HeraldKill') {
        this.timeline.push({ time, type: 'objective', tone: ours ? 'good' : 'warn', text: `${ours ? '我方' : '敌方'}拿到峡谷先锋` });
        if (!isReplay) this._push(ours ? 'good' : 'info', ours ? '我方拿到峡谷先锋' : '对手拿到峡谷先锋', ours ? '配合先锋推掉镀层后转线，不要把先锋独自带到没人接应的边路。' : '对方可以借先锋撞塔。防守时先清兵，别站在塔前被先锋与控制同时命中。', { category: 'objective' });
        continue;
      }
      if (name === 'TurretKilled') {
        const text = `${ours ? '我方' : '对手'}推掉一座防御塔`;
        this.timeline.push({ time, type: 'map', tone: ours ? 'good' : 'warn', text });
        if (!isReplay) this._push(ours ? 'good' : 'warn', text, ours ? '推塔后别原地贪镀层：回城补给/转线视野，把边线优势换成下一处地图资源。' : '外塔掉了以后那片野区更暗。吃线尽量靠近二塔与队友，回城/转线绕开无视野的入口。', { category: 'objective' });
        continue;
      }
      if (name === 'Ace') {
        const acing = ev.AcingTeam ?? team;
        const oursAce = acing === ownTeam;
        this.timeline.push({ time, type: 'fight', tone: oursAce ? 'good' : 'warn', text: oursAce ? '我方打出团灭' : '敌方打出团灭' });
        if (!isReplay) {
          if (oursAce) this._push('good', '我方打出团灭！', '趁复活差先拿大龙/小龙或推塔，回城补给后再结束比赛；别在敌方高地前无兵无线硬追。', { category: 'fight', voice: true });
          else this._push('warn', '我方被团灭', '复活后先稳住兵线，不要一个接一个去送。复盘时重点看第一具阵亡是怎么发生的。', { category: 'fight' });
        }
      }
    }
  }

  _timeCurriculum(s, isReplay) {
    if (isReplay) return;
    const gt = s.gameTime;
    const tips = [
      [20, 'opening', '开局站位：跟辅助一前一后', '进河道草前先等辅助探，不要第一个脸探三角草。你是持续输出，不是开视野的人。'],
      [95, 'first-waves', '前两波先稳住尾刀', '漏一个兵也别交闪现去捡。每一刀补完回撤半步，别让对面免费消耗。'],
      [210, 'gank-window', '打野第一轮接近结束：收一收位置', '这段时间少打没有把握的 2v2。想压线先看小地图和己方河道视野；没有信息就站在靠近己方防御塔的一侧。'],
      [300, 'dragon-window', '第一条小龙进入时间窗', '先把兵线推到安全位置，再回城/靠拢。别为了抢第一眼越过无视野河道；血量不好先补给，把小龙让给对面不等于输。'],
      [480, 'midgame', '进入转线期：跟着兵线和视野走', '推完线就靠辅助做河道视野或转中。不要一个人隔着墙点塔；ADC 的经济来自活着吃线和团战输出。'],
      [720, 'mid-discipline', '中期纪律：别独自吃过深边线', '队友不在附近、屏幕上没人时，只吃塔前或中线的安全兵。贪一波边线被秒，掉的可能是大龙和小龙。'],
      [1200, 'baron-window', '20 分钟后先处理兵线再谈大龙', '对方消失时别第一个进龙坑草。先推一边兵线逼他们分人，再靠队友做视野；ADC 站侧后方，等强开交过再露头。'],
      [1500, 'lategame', '后期：先保证活着，再想输出', '死亡时间很长。团战前确认敌方强开与刺客的位置，宁可晚半秒进场安全输出，也不要站在队友接不到的位置。'],
    ];
    for (const [at, key, title, text] of tips) if (gt >= at) this._push('info', title, text, { category: 'lesson', once: `time-${key}` });
  }

  _stateAdvice(s, prev, isReplay) {
    if (isReplay) return;
    const own = s.own;
    if (!own || own.isDead) return;
    if (s.gameTime >= 15 && own.hpMax > 0 && own.hpPct <= 0.32) this._push('urgent', '血线告急：先退出技能距离', `当前只有 ${Math.round(own.hpPct * 100)}% 生命。可以吃血/回城就尽快补给，别为几刀或省闪现留在线上；记住对手的关键控制是否还在。`, { category: 'survive', key: 'low-hp', cooldown: 85000, voice: true });
    else if (s.gameTime >= 60 && own.hpMax > 0 && own.hpPct <= 0.46) this._push('warn', '进入对方斩杀线了', '下一波兵退到安全位置再补，别先攻击英雄。把距离拉到对面硬控/突进够不到的位置，才算真的安全。', { category: 'survive', key: 'mid-hp', cooldown: 105000 });
    if (own.manaMax > 0 && own.manaPct != null && own.manaPct <= 0.12 && s.gameTime >= 120) this._push('warn', '法力接近见底', '别空蓝接长时间换血。清完这波能安全回的兵就回城；技能不全时你的换血能力比面板血线更差。', { category: 'resource', key: 'low-mana', cooldown: 95000 });
    // 等级里程碑
    const lv = own.level || 1, prevLv = prev?.own?.level ?? lv;
    if (lv > prevLv) for (const target of [2, 3, 6, 9, 11, 16]) if (prevLv < target && lv >= target) {
      const text = target === 2 ? '先升2的一方通常先有主动权。如果你们先到2，趁等级差前压换血；如果对面先到2，先退到塔前，升级不会自动让你赢线。' : target === 3 ? '现在小技能基本齐了。开始记对面关键控制/位移有没有交，血线或技能没优势就别硬打满一套。' : target === 6 ? '双方大招是第一次质变。先数对面控制/保命技能是否交过，再决定跟伤害；别因为自己有大招就必须先手。' : target === 9 ? '技能进入后段加点期，留意对面边路/打野装备是否成型。吃线时更依靠视野和站位，不要只按对线期的方式站位。' : target === 11 ? '中期团战更频繁。跟辅助/保护一起移动，先确定敌方强开位置；优先打能碰到你的最近目标。' : '后期一次阵亡可能直接丢大龙或比赛。把闪现留给最致命的一轮强开，别拿来省几步路。';
      this._push('info', `升到 ${target} 级：阶段提醒`, text, { category: 'level', once: `level-${target}` });
    }
    // 补刀节奏：只给可行动建议，不在短对局/低样本乱判。
    if (s.gameTime >= 300) {
      const bucket = Math.floor((s.gameTime - 300) / 120);
      // 每两分钟最多一次节奏提醒；必须用 once 记录已发过的桶，而不是只当作限流 key。
      if (own.csPerMin > 0 && own.csPerMin < 5.5) this._push('info', `补刀节奏：当前 ${own.csPerMin.toFixed(1)} 刀/分`, '先别急着用技能清兵。每一波只追安全能补到的尾刀；下一局可把 6.0 刀/分作为阶段目标（被压线或频繁阵亡时先优先活着）。', { category: 'farm', once: `cs-${bucket}` });
    }
    // 金币 -> 装备进度推荐：与商店卡同一份「只推未出大件」推算（组件按抵扣计入差额，不推荐单独买小件）。
    const nextBuy = s?.shop?.next_recommended_buy || null;
    const shopGold = Math.max(0, Math.round(Number(s?.shop?.currentGold ?? own.gold) || 0));
    if (s.gameTime >= 45 && shopGold > 0) {
      if (nextBuy && Number(nextBuy.gold_needed) <= 0) {
        const alert = this._push('info', `身上 ${shopGold} 金币：可考虑回城更新`, `下一件购买「${nextBuy.item_name}」：现在够钱合成这件大件（已按背包组件抵扣计算差额）。若兵线允许，把它变成装备；低血/敌方打野位置不明时先退到安全处再回城。`, { category: 'build', key: `buy-${nextBuy.item_id}`, cooldown: 90000 });
        if (alert) this.lastBuildSuggestion = nextBuy;
      } else if (nextBuy && shopGold >= 1300) {
        this._push('info', '金币别长期闲置', `当前有 ${shopGold} 金币未花。兵线允许就回城按装备进度购买组件或合成目标装备，不要让金币一直躺在口袋里打架。`, { category: 'build', key: 'gold-idle', cooldown: 120000 });
      }
    }
    // 已确认的下一条小龙时间。
    const d = this.timers.dragonNextAt;
    if (d != null && s.gameTime >= d - 35 && s.gameTime < d) this._push('warn', '下一条小龙快刷新了', `约 ${fmtTime(d)} 刷新（首条 5:00；击杀后按 5 分钟窗口）。提前把兵线处理成回推或推到对方塔前，再和辅助一起靠；别空着关键大招或半血强行站位。实际刷新以游戏内为准。`, { category: 'objective', once: `dragon-soon-${d}` });
    if (d != null && s.gameTime >= d && !this.onceKeys.has(`dragon-due-${d}`)) { this.onceKeys.add(`dragon-due-${d}`); }
  }

  observe(snapshot) {
    if (this.finalized) return this.publicState();
    const normalized = { ...snapshot };
    const now = normalized.nowMs ?? Date.now();
    const prev = this.snapshot;
    this.snapshot = normalized;
    if (!this.firstObservedAt) { this.firstObservedAt = now; this.startedAtWall = now; normalized.startedAtWall = now; }
    this.lastObservedAt = now; this.lastObservedWall = now;
    normalized.startedAtWall = this.startedAtWall;
    try { this.flashTimers.observeGameClock(normalized.gameTime, now); } catch (e) { normalized.flashClockError = e.message; }
    const first = !prev;
    // 只对自己的技能等级做升级播报。首次接管对局不喊“升级”，刷新页面也不会把旧等级当成刚升级。
    const leveledUp = Boolean(prev && normalized.own && prev.own && Number(normalized.own.level) > Number(prev.own.level));
    this.skillAdvice = normalized.skillAdvice ? { ...normalized.skillAdvice, justLevelled: leveledUp, announceKey: null } : null;
    // 升级是一个瞬时事件，但语音轮询/浏览器页面可能慢半拍：保留这次升级建议 15 秒，
    // 由前端的已播 key 去重，既不会因为官方轮询太快而漏报，也不会反复播报同一级。
    if (leveledUp && normalized.skillAdvice?.available) {
      this._skillAnnouncement = { ...normalized.skillAdvice, justLevelled: true, announceKey: `skill:${this.sessionId}:${normalized.own.level}` };
      this._skillAnnounceUntil = now + 15000;
    } else if (this._skillAnnouncement && (!normalized.skillAdvice?.available || normalized.own?.level > this._skillAnnouncement.level)) {
      this._skillAnnouncement = null; this._skillAnnounceUntil = 0;
    }
    try { this._processEvents(normalized, first); } catch (e) { normalized.eventError = e.message; }
    try { this._watchEnemyItems(normalized); } catch (e) { normalized.itemWatchError = e.message; }
    try { this._trackLaneRespawns(normalized); } catch (e) { normalized.laneReturnError = e.message; }
    if (normalized.supported !== false && !normalized.error) {
      if (first) {
        // 开局时段课程：从当前最接近已到达的阈值开始补发，避免回来时完全没有方向。
        this._timeCurriculum(normalized, true);
        const reached = [20, 95, 210, 300, 480, 720, 1200, 1500].filter(t => normalized.gameTime >= t).length;
        if (reached) { const levels = ['opening', 'first-waves', 'gank-window', 'dragon-window', 'midgame', 'mid-discipline', 'baron-window', 'lategame']; this.onceKeys.delete('time-' + levels[reached - 1]); }
      }
      this._timeCurriculum(normalized, false);
      this._stateAdvice(normalized, prev, false);
    }
    this.prev = prev;
    return this.publicState();
  }

  /**
   * 对线敌方「阵亡→复活」状态机：只从公开数据看到对线敌人复活的那一刻起，按分路固定秒数估算步行回线；
   * 阵亡期间不记任何回线时刻、不预测何时回线；非对线敌人完全不跟踪。超过估算秒数或再次阵亡即清除。
   */
  _trackLaneRespawns(snapshot) {
    const gameTime = Math.max(0, Number(snapshot?.gameTime) || 0);
    if (this._laneWatchGameTime != null && gameTime + 1 < this._laneWatchGameTime) {
      this._laneDeadSeen = new Set();
      this.timers.laneRespawns = {};
    }
    this._laneWatchGameTime = gameTime;
    const focus = laneOpponentsFor(snapshot, this.ctx);
    const laneIds = new Set(focus.opponents.map(p => String(p.championId ?? p.name ?? '')).filter(Boolean));
    const respawns = this.timers.laneRespawns || (this.timers.laneRespawns = {});
    for (const id of [...this._laneDeadSeen]) if (!laneIds.has(id)) this._laneDeadSeen.delete(id);
    for (const id of Object.keys(respawns)) {
      const r = respawns[id];
      if (!laneIds.has(id) || !r) { delete respawns[id]; continue; }
      if (r.respawnedAt > gameTime || gameTime - r.respawnedAt >= (Number(r.returnSec) || 0)) delete respawns[id];
    }
    for (const player of focus.opponents) {
      const id = String(player.championId ?? player.name ?? '');
      if (!id) continue;
      if (player.isDead) { this._laneDeadSeen.add(id); delete respawns[id]; continue; }
      if (!this._laneDeadSeen.has(id)) continue;
      this._laneDeadSeen.delete(id);
      const returnSec = Math.max(0, Number(focus.returnSec) || 0);
      if (!(returnSec > 0)) continue;
      respawns[id] = {
        championId: player.championId ?? player.name ?? null, name: player.champion?.name || player.name || '敌方英雄',
        portrait: player.portrait ?? '', level: Math.max(1, Math.round(Number(player.level) || 1)),
        respawnedAt: gameTime, returnSec,
      };
    }
  }

  /** 接收浏览器本地 OCR 的文字。OCR 不上传图片；识别错误由原文引用和谨慎措辞兜底。 */
  observeScreen(payload = {}) {
    if (this.finalized) return this.publicScreen();
    const now = Date.now();
    const lines = cleanOcrLines(payload?.lines).slice(0, 24);
    this.screen.active = true; this.screen.lastAt = now; this.screen.observations += 1;
    this.screen.lastOcrMs = Math.max(0, Math.min(120000, Math.round(clampNum(payload?.ocrMs, 0))));
    this.screen.lines = lines;
    // 先处理“XX使用了闪现/治疗”这类召唤师技能播报：读到的那一刻起自动为对应敌方英雄开始计时。
    const castKeys = this._observeCasts(lines, now);
    const signals = extractScreenSignals(lines);
    this.screen.lastSignals = signals.map(s => ({ type: s.type, title: s.title, quote: s.quote, tone: s.tone }));
    for (const signal of signals) {
      const dedupe = `${signal.type}|${signal.matchKey}`;
      if (this.screen.seen.has(dedupe)) continue;
      this.screen.seen.add(dedupe);
      const item = this._push(signal.tone, signal.title, `屏幕原文节选：「${signal.quote}」。${signal.advice}`, { category: 'screen', voice: signal.voice, key: `screen-${signal.type}`, cooldown: 45000 });
      // 同一句已经由“使用了XX”播报解析自动计时时，不再走旧的关键词规则重复报点。
      const autoMark = castKeys.has(signal.matchKey) ? null : this._markFromScreen(signal);
      if (autoMark?.ok && item) { item.markId = autoMark.mark.id; item.markNote = `已按聊天文字为「${autoMark.mark.championName}」记下${autoMark.mark.name}的估算冷却；不确定是谁时不会自动计时。`; }
      if (item) {
        item.source = 'screen'; item.evidence = signal.quote; item.voiceText = signal.voiceText;
        this.screen.matched.push({ id: item.id, type: signal.type, title: signal.title, quote: signal.quote, gameTime: item.gameTime, at: item.at });
        if (this.screen.matched.length > 16) this.screen.matched.splice(0, this.screen.matched.length - 16);
      }
    }
    return this.publicScreen();
  }

  /** 接收本机小地图图像识别的结果（已由 minimap-scout 转成中文分区）。 */
  observeMinimap(obs = null, now = Date.now()) {
    if (this.finalized) return this.publicMinimap(now);
    const m = this.minimap;
    m.lastAt = now; m.observations += 1;
    if (!obs || obs.error || obs.unavailable) {
      m.lastError = String(obs?.error || obs?.message || '小地图识别暂时没有结果');
      m.sightings = [];
      return this.publicMinimap(now);
    }
    m.lastError = '';
    const entry = { ...obs, at: new Date(now).toISOString(), gameTime: Math.max(0, clampNum(this.snapshot?.gameTime ?? obs.gameTime, 0)) };
    const tracked = Array.isArray(obs.sightings) ? this._minimapSightingTracker.update(obs.sightings, now) : null;
    if (tracked) {
      entry.sightings = tracked.all;
      entry.sightingConfirmed = tracked.confirmed.length;
      entry.sightingTentative = tracked.tentative.length;
      m.sightings = tracked.all;
    } else m.sightings = [];
    m.last = entry;
    if (entry.found) {
      m.hits += 1; m.lastSeen = entry; m.lastSeenAt = now;
      const zoneId = entry.zone?.id || null;
      const cooled = now - m.lastAlertAt >= 30000;
      // 旧单头像模板走原来的单条提醒；ONNX 多英雄由下面的 tracker 按「新确认」提醒。
      if (!tracked && zoneId && (zoneId !== m.lastAlertZone || cooled)) {
        m.lastAlertZone = zoneId; m.lastAlertAt = now;
        const item = this._push(entry.zone?.owner === 'ally' ? 'alert' : 'warn', `小地图：${entry.headline || `敌方打野在${entry.short || entry.zone?.short || '小地图上'}`}`, minimapFeedText(entry), { category: 'minimap', key: `minimap:${entry.champion?.id || 'jungler'}:${zoneId}` });
        if (item) { item.voice = true; item.source = 'minimap'; item.zoneId = zoneId; item.score = entry.score; }
      }
    } else {
      m.misses += 1;
      if (m.lastSeenAt && now - m.lastSeenAt > 25000) m.lastAlertZone = null;
    }
    if (tracked) {
      for (const s of tracked.fresh) {
        const alertKey = `${s.champion?.id || ''}:${s.zone?.id || ''}`;
        const lastAlert = this._minimapSightingAlertAt.get(alertKey) || 0;
        if (now - lastAlert < 30000) continue;
        this._minimapSightingAlertAt.set(alertKey, now);
        const item = this._push(
          s.zone?.owner === 'ally' ? 'alert' : 'warn',
          `小地图：${s.headline}`,
          minimapFeedText(s),
          { category: 'minimap', key: `minimap:${s.champion?.id || 'hero'}:${s.zone?.id || 'zone'}` },
        );
        if (item) {
          // 只让打野的自动识别进语音，其他敌方英雄只入文字时间线，避免一次读出 5 个名字。
          item.voice = Boolean(s.isJungler);
          item.source = 'minimap'; item.zoneId = s.zone?.id || null; item.score = s.score; item.championId = s.champion?.id || null; item.engine = 'onnx';
        }
      }
    }
    return this.publicMinimap(now);
  }

  publicMinimap(now = Date.now()) {
    const m = this.minimap;
    const active = Boolean(this.screen.active && this.screen.lastAt && now - this.screen.lastAt < 20000);
    const lastSeenAgeSec = m.lastSeenAt ? Math.max(0, Math.round((now - m.lastSeenAt) / 1000)) : null;
    return {
      active,
      observations: m.observations, hits: m.hits, misses: m.misses,
      lastAt: m.lastAt ? new Date(m.lastAt).toISOString() : null,
      last: m.last || null,
      lastSeen: m.lastSeen || null,
      lastSeenAt: m.lastSeenAt ? new Date(m.lastSeenAt).toISOString() : null,
      lastSeenAgeSec,
      stale: lastSeenAgeSec == null ? true : lastSeenAgeSec > 20,
      lastError: m.lastError || null,
      engine: m.last?.engine || null,
      sightings: (m.sightings || []).map(s => ({ ...s, champion: { ...(s.champion || {}) }, zone: { ...(s.zone || {}) } })),
      confirmedSightings: (m.sightings || []).filter(s => s.confirmed).length,
      tentativeSightings: (m.sightings || []).filter(s => !s.confirmed).length,
    };
  }

  /** 把“使用了XX”播报里动词前的部分（可能带发送者/玩家名前缀）匹配到当前唯一的敌方英雄。 */
  _matchCastEnemy(leftRaw) {
    if (!this.snapshot?.enemies || !this.ctx?.champsById) return null;
    const left = String(leftRaw ?? '');
    if (left.length < 2) return null;
    let exact = null, exactLen = 0, tie = false;
    const fuzzy = [];
    for (const enemy of this.snapshot.enemies) {
      const champ = this.ctx.champsById.get(String(enemy.championId));
      const tokens = [...new Set([enemy.name, enemy.epithet, ...(champ?.aliases ?? []), enemy.apiId].map(compactForMatch).filter(t => t.length >= 2))];
      let len = 0;
      for (const t of tokens) if (left.endsWith(t) && t.length > len) len = t.length;
      if (len > 0) {
        if (len > exactLen) { exact = enemy; exactLen = len; tie = false; }
        else if (len === exactLen && exact !== enemy) tie = true;
        continue;
      }
      // 精确后缀匹配不到时，才允许长名字（≥3 字符）有 1 个字的 OCR 误差；只认唯一一个敌方英雄。
      const near = tokens.some(t => t.length >= 3 && [t.length, t.length - 1].some(k => k >= 3 && left.length >= k && withinOneEdit(t, left.slice(-k))));
      if (near) fuzzy.push(enemy);
    }
    if (exact) return tie ? null : exact;
    return fuzzy.length === 1 ? fuzzy[0] : null;
  }

  /** 记录聊天播报触发的计时：新出现的一行（或同一行再次出现）才启动/重置；重复回显不重置。返回已处理的 matchKey 集合。 */
  _observeCasts(lines, now) {
    const handled = new Set();
    const casts = extractCastAnnouncements(lines);
    if (!casts.length || !this.snapshot?.enemies) return handled;
    const groups = new Map();
    for (const cast of casts) {
      const enemy = this._matchCastEnemy(cast.left);
      if (!enemy) continue;
      handled.add(cast.matchKey);
      const sig = `${enemy.championId}|${cast.spell}`;
      const g = groups.get(sig);
      if (g) { g.count += 1; g.quote = cast.text; }
      else groups.set(sig, { enemy, spell: cast.spell, count: 1, quote: cast.text });
    }
    for (const sig of [...this.screen.castTrack.keys()]) {
      const tr = this.screen.castTrack.get(sig);
      if (!tr || now - tr.lastSeenAt > CAST_TRACK_KEEP_MS) this.screen.castTrack.delete(sig);
    }
    for (const [sig, g] of groups) {
      const tr = this.screen.castTrack.get(sig);
      const expired = !tr || now - tr.lastSeenAt > CAST_LINE_TTL_MS;
      const trigger = !tr || expired || g.count > tr.count;
      this.screen.castTrack.set(sig, { count: g.count, lastSeenAt: now });
      if (!trigger) continue;
      this._recordCast(g.enemy, g.spell, g.quote, now);
    }
    return handled;
  }

  /** 一条新出现的“XX使用了YY”播报（队友/计分板/死亡回放点击）→ 写入与计分板点击同一套闪现计时；计时期间重复播报只记一次。 */
  _recordCast(enemy, spell, quote, now) {
    const res = this.flashTimers.report(
      { enemyId: enemy.championId, spellKey: spell, source: 'chat' },
      { snapshot: this.snapshot, now, sessionId: this.sessionId },
    );
    if (!res?.ok) return res ?? { ok: false };
    if (res.deduped) return { ok: false, deduped: true, message: '这条播报与当前计时对应，不重复重置。' };
    const timer = res.record;
    const name = timer?.spellName || timer?.spellKey || spell;
    const cd = Math.max(1, Math.ceil(Number(timer?.cooldownSec) || 0));
    const item = this._push(
      'good',
      `对局计时：${enemy.name} 使用了${name}`,
      `聊天播报原文：「${quote}」。已从读到这条播报的这一刻起按约 ${cd} 秒估算${name}冷却，并自动显示在「对局计时」里（英雄头像 + 技能图标 + 倒计时）。这是估算，不是游戏官方冷却；符文/装备可能缩短，若识别有误可在计时条上取消。`,
      { category: 'track', key: `cast-${enemy.championId}-summoner-${spell}`, cooldown: 0 },
    );
    if (item) {
      item.source = 'screen'; item.evidence = quote; item.flashId = timer?.id ?? null;
      item.markNote = `已按聊天播报为「${enemy.name}」记下${name}的估算冷却（约 ${cd} 秒）。`;
      item.championId = String(enemy.championId); item.spell = spell; item.autoTimed = true;
    }
    this.screen.casts.push({ id: item?.id ?? null, championId: String(enemy.championId), championName: enemy.name, spell, name, quote, gameTime: item?.gameTime ?? this.snapshot?.gameTime ?? 0, at: new Date(now).toISOString() });
    if (this.screen.casts.length > 8) this.screen.casts.splice(0, this.screen.casts.length - 8);
    return res;
  }

  /** OCR 自动计入计时只接受：聊天里明确出现唯一一个当前敌方英雄，且句意明确为“已交/没闪没大”。 */
  _markFromScreen(signal) {
    if (!this.snapshot?.enemies || !this.ctx?.champsById) return null;
    const spellByType = { 'enemy-no-flash': '闪现', 'enemy-summoner-heal': '治疗', 'enemy-summoner-cleanse': '净化', 'enemy-summoner-barrier': '屏障', 'enemy-summoner-exhaust': '虚弱', 'enemy-summoner-ignite': '引燃' };
    let kind, key;
    if (signal.type === 'enemy-no-ult') { kind = 'ability'; key = 'R'; }
    else if (spellByType[signal.type]) { kind = 'summoner'; key = spellByType[signal.type]; }
    else return null;
    const hay = normalizeKey(signal.quote);
    const found = [];
    for (const enemy of this.snapshot.enemies) {
      const champ = this.ctx.champsById.get(String(enemy.championId));
      const tokens = [...new Set([enemy.name, enemy.epithet, ...(champ?.aliases ?? [])].map(normalizeKey).filter(t => t.length >= 2))];
      if (tokens.some(t => hay.includes(t))) found.push(enemy);
    }
    if (found.length !== 1) return null;
    return this.markSkill({ championId: found[0].championId, kind, key, source: 'ocr', silent: true });
  }

  publicScreen() {
    const active = Boolean(this.screen.active && this.screen.lastAt && Date.now() - this.screen.lastAt < 20000);
    return {
      active, lastAt: this.screen.lastAt ? new Date(this.screen.lastAt).toISOString() : null,
      lines: active ? this.screen.lines.map(x => ({ ...x })) : [],
      matched: this.screen.matched.slice(-8).map(x => ({ ...x })),
      observations: this.screen.observations, lastOcrMs: this.screen.lastOcrMs,
      lastSignals: active ? (this.screen.lastSignals || []) : [],
      casts: active ? this.screen.casts.slice(-8).map(x => ({ ...x })) : [],
      minimap: this.publicMinimap(),
    };
  }

  stopScreen() {
    this.screen.active = false; this.screen.lastAt = 0; this.screen.lines = []; this.screen.lastSignals = [];
    this.screen.casts = []; this.screen.castTrack = new Map();
    this.minimap = { observations: 0, hits: 0, misses: 0, last: null, lastSeen: null, lastSeenAt: 0, lastAlertZone: null, lastAlertAt: 0, lastError: null, lastAt: 0, sightings: [] };
    this._minimapSightingTracker = new MinimapSightingTracker({ confirmFrames: 2 });
    this._minimapSightingAlertAt = new Map();
    return this.publicScreen();
  }

  publicState(now = Date.now()) {
    if (!this.snapshot) return { snapshot: null, feed: [], timers: { ...this.timers }, screen: this.publicScreen(), minimap: this.publicMinimap(now), marks: [], flash: this.flashTimers.publicState(now), nowPlan: null, skillAdvice: null, voiceCues: [], voiceEpoch: this.sessionId, assistant: null };
    const { events, _rawPlayers, ...visible } = this.snapshot;
    const marks = this.publicMarks(now);
    const flash = this.flashTimers.publicState(now, this.snapshot?.gameTime);
    const nowPlan = buildNowPlan(this.snapshot, { timers: this.timers, marks, now });
    const assistant = buildLiveAssistant(this.snapshot, { timers: this.timers, marks, ctx: this.ctx, itemWatch: this.itemWatch, now });
    const skillAdvice = this.skillAdvice ?? this.snapshot.skillAdvice ?? null;
    // voiceCues 只收高优先级提醒，不是旧 feed 的回放，也不是整张行动卡：
    // 1) 血线告急的保命计划；2) 刚刚升级的加点；3) 手动/OCR 报点后的关键技能；4) 紧急屏幕信号；
    // 5) 资源刷新前 30 秒；6) 敌方公开装备栏新增了装备。语音只做提醒，不替代玩家判断。
    // 除血线百分比、升级按键与资源秒数外，其余提醒统一念离线语音包里的固定句（不含英雄名/装备名/秒数），
    // 保证可以逐句预合成并按文本精确命中，不需要运行时合成。
    const voiceCues = [];
    if (nowPlan?.voice && nowPlan.voiceText) voiceCues.push({ key: nowPlan.voiceKey, kind: 'plan', priority: nowPlan.voicePriority ?? 3, text: nowPlan.voiceText, repeatAfterMs: nowPlan.repeatAfterMs ?? 90000 });
    const skillNotice = now < this._skillAnnounceUntil && this._skillAnnouncement && !this.finalized ? this._skillAnnouncement : null;
    if (skillNotice?.announceKey && skillNotice.available) voiceCues.push({ key: skillNotice.announceKey, kind: 'skill', priority: 7, text: skillNotice.voiceText });
    for (const m of marks) {
      if (!m.ready) {
        const fromOcr = m.source === 'ocr';
        voiceCues.push({ key: `mark:${m.id}:${m.startedAt}:active`, kind: 'enemy', priority: 6, text: fromOcr ? COACH_VOICE_EVENT_TEXTS.markActiveOcr : COACH_VOICE_EVENT_TEXTS.markActive });
      } else {
        voiceCues.push({ key: `mark:${m.id}:${m.startedAt}:ready`, kind: 'enemy', priority: 5, text: COACH_VOICE_EVENT_TEXTS.markReady });
      }
    }
    // 闪现估算自然到期：每条记录每次修订只提醒一次（前端播报后 ack_ready，重启/重开界面不会重复播报）。
    for (const t of flash.timers) {
      if (t.ready && t.readyAckAt == null) {
        voiceCues.push({
          key: `flash-ready:${this.sessionId}:${t.id}:${t.revision}`,
          kind: 'enemy', priority: 7, source: 'flash',
          flashId: t.id, flashRevision: t.revision,
          text: COACH_VOICE_EVENT_TEXTS.markReady,
        });
      }
    }
    for (const item of this.feed.slice(-8)) if ((item.category === 'screen' || item.category === 'minimap') && item.voice && !item.markId) {
      const text = item.category === 'minimap'
        ? COACH_VOICE_EVENT_TEXTS.minimap
        : String(item.voiceText || COACH_VOICE_EVENT_TEXTS.screenGank);
      voiceCues.push({ key: `${item.category === 'minimap' ? 'minimap' : 'screen'}:${item.id}`, kind: 'enemy', priority: item.category === 'minimap' ? 6 : 5, text });
    }
    for (const key of ['dragon', 'baron']) {
      const obj = assistant?.objectives?.[key];
      if (!obj || obj.state !== 'soon' || obj.remainingSec == null || obj.remainingSec > 30) continue;
      const sec = Math.max(0, Math.ceil(Number(obj.remainingSec) || 0));
      const name = key === 'dragon' ? '小龙' : '大龙';
      const tail = key === 'dragon' ? '先收线再靠拢，注意河道视野。' : '先处理边线，别一个人进河道。';
      voiceCues.push({ key: `objective:${key}:${obj.nextAt}`, kind: 'objective', priority: 8, text: `${name}还有 ${sec} 秒刷新，${tail}` });
    }
    if (assistant?.itemWatch?.changes?.length) {
      for (const change of assistant.itemWatch.changes) {
        if (!change || !Array.isArray(change.items) || !change.items.length) continue;
        if (now - Number(change.at) > 20000) continue;
        const names = change.items.map(it => `${it.name}${it.count > 1 ? ` ×${it.count}` : ''}`).join('、');
        voiceCues.push({ key: `item:${change.championId}:${change.gameTime}:${change.items.map(it => it.id).join('+')}`, kind: 'item', priority: 8, text: COACH_VOICE_EVENT_TEXTS.item });
      }
    }
    const publicSkill = skillAdvice ? { ...skillAdvice, justLevelled: Boolean(skillNotice), announceKey: skillNotice ? skillNotice.announceKey : null } : null;
    return { snapshot: visible, feed: [...this.feed], timers: { ...this.timers }, timeline: [...this.timeline], screen: this.publicScreen(), minimap: this.publicMinimap(now), marks, flash, nowPlan, skillAdvice: publicSkill, voiceCues, voiceEpoch: this.sessionId, assistant };
  }

  /* ---------- 敌方闪现冷却估算（服务端权威状态；界面只发明确动作） ---------- */
  reportFlash(input, now = Date.now()) {
    return this.flashTimers.report(input, { snapshot: this.snapshot, now, sessionId: this.sessionId });
  }

  adjustFlash(id, deltaSeconds, { now = Date.now(), expectedRevision } = {}) {
    return this.flashTimers.adjust(id, deltaSeconds, { now, expectedRevision, sessionId: this.sessionId, gameTime: this.snapshot?.gameTime });
  }

  clearFlash(id, now = Date.now()) {
    return this.flashTimers.clear(id, { now, sessionId: this.sessionId, gameTime: this.snapshot?.gameTime });
  }

  clearAllFlashes(now = Date.now()) {
    return this.flashTimers.clearAll({ now, sessionId: this.sessionId, gameTime: this.snapshot?.gameTime });
  }

  ackFlashReady(id, revision, now = Date.now()) {
    return this.flashTimers.ackReady(id, revision, { now, gameTime: this.snapshot?.gameTime });
  }

  flashPublicState(now = Date.now()) {
    return this.flashTimers.publicState(now, this.snapshot?.gameTime);
  }

  flashSnapshot(savedAt = Date.now()) {
    return this.flashTimers.snapshotState(savedAt);
  }

  restoreFlashState(saved, { gameTime, now = Date.now() } = {}) {
    return this.flashTimers.restoreState(saved, { sessionId: this.sessionId, gameTime, now });
  }

  finalize(nowMs = Date.now(), reason = 'game-end') {
    if (this.finalized && this.report) return this.report;
    this.finalized = true; this.endReason = reason;
    const s = this.snapshot; if (!s) return null;
    this.lastObservedWall = nowMs;
    const own = s.own ?? {}, sc = own.scores ?? {};
    const durationSec = Math.max(0, Math.round(s.gameTime));
    const csPerMin = durationSec >= 60 ? Math.round((sc.cs / durationSec * 60) * 10) / 10 : 0;
    const completed = (own.items ?? []).filter(it => (it.gold ?? 0) >= 2500);
    const outcome = s.result?.label ?? '结果以客户端结算为准';
    const strengths = [], improvements = [];
    const deaths = sc.deaths ?? 0;
    if (durationSec >= 480 && csPerMin >= 6.0) strengths.push({ title: '补刀基础在线', text: `本局 ${sc.cs ?? 0} 刀，约 ${csPerMin.toFixed(1)} 刀/分。先把这种安全补刀节奏固定下来，再逐步加侵略性。` });
    if (durationSec >= 600 && deaths <= 3) strengths.push({ title: '活下来才有输出', text: `本局只阵亡 ${deaths} 次。保持这种站位纪律，输出机会会自然变多。` });
    if (durationSec >= 720 && completed.length >= 3) strengths.push({ title: '经济转成了成装', text: `本局完成了 ${completed.length} 件成装（不含打野刀/工资装等特殊装备的统计差异），装备成型给了你持续输出的基础。` });
    const ourObj = this.timeline.filter(t => t.type === 'objective' && t.tone === 'good').length;
    if (ourObj >= 2) strengths.push({ title: '跟上了团队资源节奏', text: '本局至少见证了多次我方资源入账。记住当时的落位与回城时机，比只记结果更有用。' });
    if (durationSec >= 600 && deaths >= 5) improvements.push({ id: 'survive', title: '先练活下来：少一次阵亡比多打一套更值', text: `本局阵亡 ${deaths} 次。回看每一次阵亡前 3 秒：是不是关键控制还没交就上前、闪现过早交出，或站在队友保护不到的位置？`, drill: '下一局只设一个指标：团战没看到对面关键强开前，不第一个露头。' });
    if (durationSec >= 480 && csPerMin < 6.0) improvements.push({ id: 'farm', title: '把补刀稳定在 6 刀/分以上', text: `本局约 ${csPerMin.toFixed(1)} 刀/分。不要只用技能清兵；在每波小兵只剩最后一下时靠近，补完立刻回撤。`, drill: '下一局前 10 分钟每两波兵检查一次刀数，先把安全尾刀补到，再谈推线与换血。' });
    if (durationSec >= 900 && completed.length < 2) improvements.push({ id: 'item', title: '让金币更快变成成装', text: `本局结束时只完成 ${completed.length} 件高价成装。回城不是亏兵，技能可用、兵线位置安全时把金币花掉，才有更高的团战下限。`, drill: '下一局每次回城前先想好：这一趟最晚要买到哪一件组件/成装。' });
    if (deaths >= 5 && csPerMin < 6.0) improvements.sort((a, b) => a.id === 'survive' ? -1 : 1);
    const focus = improvements[0] ? { id: improvements[0].id, title: improvements[0].title, drill: improvements[0].drill } : { id: 'consolidate', title: '把这一局的稳定做法保持到下一局', drill: '下一局继续先保证安全补刀与团战站位，再尝试多赚一次有准备的换血。' };
    this.report = {
      id: this.sessionId, mode: this.mode, isDemo: this.mode === 'demo', endedAt: new Date(nowMs).toISOString(), reason, outcome,
      champion: own.champion ? { id: own.champion.id, name: own.champion.name, portrait: own.champion.portrait, apiId: own.champion.apiId } : null,
      durationSec, durationText: fmtTime(durationSec),
      score: { kills: sc.kills ?? 0, deaths: sc.deaths ?? 0, assists: sc.assists ?? 0, cs: sc.cs ?? 0, csPerMin, level: own.level ?? 1, wardScore: sc.wardScore ?? 0, completedItems: completed.map(it => ({ name: it.name, icon: it.icon })) },
      strengths, improvements, focus,
      timeline: this.timeline.slice(-24), feed: this.feed.slice(-40),
      objectives: { dragonNextAt: this.timers.dragonNextAt, baronNextAt: this.timers.baronNextAt },
      trackedCalls: [
        ...this.marks.map(m => ({ champion: m.championName, name: m.name, source: m.source, cooldownSec: m.cooldownSec })),
        ...this.flashTimers.publicState(nowMs, s.gameTime).timers.map(t => ({ champion: t.championName, name: t.spellName, source: t.source, cooldownSec: t.cooldownSec })),
      ],
      limits: '复盘只基于本机官方实时接口提供的比分、补刀、装备和公开事件；不读取录像细节、不判断队友责任，也没有敌方冷却或战争迷雾信息。它提供训练方向，不是段位/胜率承诺。',
    };
    return this.report;
  }
}
