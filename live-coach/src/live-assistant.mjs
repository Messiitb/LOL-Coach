/**
 * 局内助手：只把 Riot Live Client Data 已公开给玩家的字段重新组织成可读 HUD。
 *
 * 数据边界：
 * - 输入只来自 coach-core 规范化后的 snapshot（比分、补刀、视野、装备栏、复活计时、公开事件）
 *   以及本机已有的手动报点计时与静态时间规则。
 * - 不读内存、不注入、不访问未公开的敌方冷却或战争迷雾位置，也不向游戏发送任何操作。
 * - 装备参考值按本地资料里的装备参考价合计，不含未花金币，不能当作官方经济差。
 */

import { POSITION_TO_LANE, MY_LANE_SCOPE } from './bp-lanes.mjs';
import {
  ECONOMY_ESTIMATE_CONFIG,
  buildEventEconomy,
  estimatePlayerEconomy,
  legacyBaseGold,
} from './economy-estimate.mjs';

const EARLY_END = 14 * 60;
const MID_END = 25 * 60;
// 对线敌人复活后从泉水步行回线的固定秒数估算（按我方本局位置分路：上/下 22 秒、中 18 秒、打野 20 秒）。
// 官方只公开复活倒计时，不公开实际回线时刻；这里只从公开数据看到「对线敌人复活」那一刻起算，
// 阵亡期间不预测回线时刻，也不含传送、家园卫士、鞋子等加速效果。
export const LANE_RETURN_SECONDS = Object.freeze({ top: 22, jungle: 20, mid: 18, adc: 22, support: 22 });
// 20:00（游戏时钟 1200 秒）起不再显示回线提示：数据层直接不下发 returns，浮层 / 主页面 / 置顶小窗同步隐藏。
export const LANE_RETURN_DISPLAY_END_SEC = 20 * 60;
const LANE_POSITION_SCOPE = Object.freeze({
  top: Object.freeze(['TOP']),
  jungle: Object.freeze(['JUNGLE']),
  mid: Object.freeze(['MIDDLE']),
  adc: Object.freeze(['BOTTOM']),
  support: Object.freeze(['UTILITY']),
});
const ROLE_ORDER = ['top', 'jgl', 'mid', 'adc', 'sup'];
const ROLE_LABELS = { top: '上单', jgl: '打野', mid: '中单', adc: '下路', sup: '辅助' };
// 实时经济估算（非官方总经济）：官方 Live Client Data 只给主动玩家的 currentGold，
// allPlayers 不提供逐人/团队总收入，也没有团队总经济/赏金累计/镀层累计字段。
// 基础收入 + 事件驱动的增量都集中在 src/economy-estimate.mjs 的配置对象里，
// 单独放在 economy.live，不改变原来的装备参考值口径。
export const LIVE_ECON_ESTIMATE = ECONOMY_ESTIMATE_CONFIG;

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function isWardItem(item) {
  return String(item?.id ?? '') === '2055' || /控制守卫|真眼/.test(String(item?.name ?? ''));
}

// marks 里通常已带 watch 条目的官方图标；测试/旧快照里只有技能名时，补本地图标。
const SUMMONER_ICON_IDS = {
  净化: '1', 虚弱: '3', 闪现: '4', 幽灵疾步: '6', 疾跑: '6',
  治疗: '7', 治疗术: '7', 惩戒: '11', 传送: '12', 引燃: '14', 屏障: '21',
};
function summonerIconFor(name) {
  const id = SUMMONER_ICON_IDS[String(name ?? '')];
  return id ? `/assets/build-icons/spells/${id}.png` : '';
}

function roleFromPosition(position) {
  const p = String(position || '').toUpperCase();
  return { TOP: 'top', JUNGLE: 'jgl', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'sup' }[p] || '';
}

function buildEconomy(snapshot, ctx, allies, enemies, lane) {
  const own = snapshot.own ?? {};
  const allyPlayers = [own, ...allies].filter(Boolean);
  const assignRoles = (players, side) => {
    const slots = { top: null, jgl: null, mid: null, adc: null, sup: null };
    const remaining = new Set(players);
    const sources = new Map();
    const claim = (player, role, source) => {
      if (!player || !role || slots[role] || !remaining.has(player)) return false;
      slots[role] = player;
      remaining.delete(player);
      if (!sources.has(player)) sources.set(player, source);
      return true;
    };
    // 官方 position 优先；它缺位时才按公开下路名单和英雄职业兜底推断（标记为 inferred）。
    for (const p of players) claim(p, roleFromPosition(p.position), 'official');
    if (side === 'ally') {
      claim(own, 'adc', 'inferred');
      claim(pickSupport(snapshot, ctx, allies), 'sup', 'inferred');
    } else {
      const laneNames = Array.isArray(lane?.enemy?.names) ? lane.enemy.names.map(String) : [];
      const lanePlayers = laneNames.map(name => players.find(p => playerName(p) === name)).filter(Boolean);
      claim(lanePlayers.find(p => rolesOf(p, ctx).includes('射手')), 'adc', 'inferred');
      claim(lanePlayers.find(p => rolesOf(p, ctx).includes('辅助')), 'sup', 'inferred');
      for (const role of ['adc', 'sup']) if (!slots[role]) claim(lanePlayers.find(p => remaining.has(p)), role, 'inferred');
    }
    const rest = [...remaining];
    claim(rest.find(p => rolesOf(p, ctx).some(r => /法师|刺客/.test(r))), 'mid', 'inferred');
    claim(rest.find(p => rolesOf(p, ctx).some(r => /战士/.test(r))), 'jgl', 'inferred');
    for (const role of ['top', 'jgl', 'mid']) if (!slots[role]) claim(rest.find(p => remaining.has(p)), role, 'inferred');
    return { slots, sources };
  };
  const allyRoleResult = assignRoles(allyPlayers, 'ally');
  const enemyRoleResult = assignRoles(enemies, 'enemy');
  const allySlots = allyRoleResult.slots;
  const enemySlots = enemyRoleResult.slots;
  const roleByPlayer = new Map();
  const sourceByPlayer = new Map();
  for (const [role, player] of Object.entries(allySlots)) if (player) roleByPlayer.set(player, role);
  for (const [role, player] of Object.entries(enemySlots)) if (player) roleByPlayer.set(player, role);
  for (const [player, source] of allyRoleResult.sources) sourceByPlayer.set(player, source);
  for (const [player, source] of enemyRoleResult.sources) sourceByPlayer.set(player, source);
  const gameTime = snapshot.gameTime;
  const entries = [
    ...allyPlayers.map(player => ({ player, side: 'ally' })),
    ...enemies.map(player => ({ player, side: 'enemy' })),
  ];
  // 事件增量只从公开事件推导（纯函数，按 EventID 去重，重复计算幂等）。
  const eventsResult = buildEventEconomy({
    events: Array.isArray(snapshot.events) ? snapshot.events : [],
    entries, ownTeam: own.team ?? '', gameTime, config: ECONOMY_ESTIMATE_CONFIG,
  });
  const estimateByPlayer = new Map();
  for (const { player } of entries) {
    estimateByPlayer.set(player, estimatePlayerEconomy(player, {
      gameTime, role: roleByPlayer.get(player) ?? '', roleSource: sourceByPlayer.get(player) ?? '',
      eventsResult, config: ECONOMY_ESTIMATE_CONFIG,
    }));
  }
  const view = (player, isOwn = false) => {
    if (!player) return null;
    const estimate = estimateByPlayer.get(player);
    const exactItemGold = Math.round(itemValue(player));
    return {
      championId: player.championId ?? null, name: playerName(player), portrait: player.portrait ?? '',
      value: exactItemGold, isOwn,
      role: roleByPlayer.get(player) ?? '',
      positionSource: sourceByPlayer.get(player) ?? '',
      exactItemGold,
      estimatedTotalGold: estimate?.estimatedTotalGold ?? exactItemGold,
      eventGoldDelta: estimate?.eventGoldDelta ?? 0,
      estimatedGoldBreakdown: estimate?.breakdown ?? null,
    };
  };
  const rows = ROLE_ORDER.map(role => {
    const a = allySlots[role], e = enemySlots[role];
    const allyView = view(a, a === own);
    const enemyView = view(e);
    const allyLiveValue = allyView ? allyView.estimatedTotalGold : null;
    const enemyLiveValue = enemyView ? enemyView.estimatedTotalGold : null;
    return {
      role, label: ROLE_LABELS[role],
      ally: allyView, enemy: enemyView,
      allyValue: a && allyView ? allyView.exactItemGold : null,
      enemyValue: e && enemyView ? enemyView.exactItemGold : null,
      diff: a && e && allyView && enemyView ? allyView.exactItemGold - enemyView.exactItemGold : null,
      allyLiveValue, enemyLiveValue,
      liveDiff: allyLiveValue != null && enemyLiveValue != null ? allyLiveValue - enemyLiveValue : null,
      allyBaseLiveValue: a ? legacyBaseGold(a, gameTime, ECONOMY_ESTIMATE_CONFIG) : null,
      enemyBaseLiveValue: e ? legacyBaseGold(e, gameTime, ECONOMY_ESTIMATE_CONFIG) : null,
    };
  });
  const allyTotal = Math.round(allyPlayers.reduce((sum, p) => sum + itemValue(p), 0));
  const enemyTotal = Math.round(enemies.reduce((sum, p) => sum + itemValue(p), 0));
  const hasAllOfficial = [...allyPlayers, ...enemies].length > 0 && [...allyPlayers, ...enemies].every(p => roleFromPosition(p.position));
  const teamEvent = eventsResult.teams;
  // 团队合计 = 每位玩家整合估算之和（已含归因到个人的事件金币）+ 团队未分摊的事件金币（避免双计）。
  const liveAllyTotal = allyPlayers.reduce((sum, p) => sum + (estimateByPlayer.get(p)?.estimatedTotalGold ?? 0), 0) + teamEvent.ally.unallocated;
  const liveEnemyTotal = enemies.reduce((sum, p) => sum + (estimateByPlayer.get(p)?.estimatedTotalGold ?? 0), 0) + teamEvent.enemy.unallocated;
  const live = {
    allyTotal: liveAllyTotal, enemyTotal: liveEnemyTotal, diff: liveAllyTotal - liveEnemyTotal,
    basis: ECONOMY_ESTIMATE_CONFIG.estimatedBasis,
    label: ECONOMY_ESTIMATE_CONFIG.estimatedLabel,
    note: '实时经济为估算：起始 500 + 补刀×21.5（打野位置按 3.9 倍野怪修正）+ 击杀×300 + 助攻×150 + 被动工资（1:05 后 2.04/秒，15:00 后 2.4/秒），加上公开事件推算的增量（防御塔/镀层、一塔、首杀、连杀/终结赏金、工资装估算等）。赏金无官方事件字段时为近似值，实际受团队经济差动态调整；镀层只按外塔前 14 分钟满层估算；未配置的防御塔基础金币与史诗野怪金币未计入。不是官方总经济，可能与计分板有差异。',
    teamEventGold: {
      ally: teamEvent.ally.total, enemy: teamEvent.enemy.total,
      allyAttributedToPlayers: teamEvent.ally.attributed, enemyAttributedToPlayers: teamEvent.enemy.attributed,
      allyUnallocated: teamEvent.ally.unallocated, enemyUnallocated: teamEvent.enemy.unallocated,
      allyDetail: teamEvent.ally.detail, enemyDetail: teamEvent.enemy.detail,
    },
    bountyApproximate: eventsResult.bountyApproximate,
    estimateNotes: eventsResult.notes,
  };
  return {
    allyTotal, enemyTotal, diff: allyTotal - enemyTotal,
    live,
    rows, inferred: !hasAllOfficial,
    basisText: hasAllOfficial ? '按公开位置' : '按公开位置 / 下路对位 / 职业推断',
    note: '装备金币按本地资料的装备参考价合计，不含未花金币，也不是官方经济差；位置缺失时由公开下路信息与英雄职业推断，请以游戏内分路为准。',
  };
}

function buildTimerBoard(objectives, dead, marks, gameTime = 0, timers = {}, lane = null) {
  const resources = [];
  for (const [key, label] of [['dragon', '小龙'], ['baron', '纳什男爵']]) {
    const o = objectives?.[key];
    if (!o || o.remainingSec == null) continue;
    resources.push({ key, label, clockText: o.clockText, remainingSec: o.remainingSec, state: o.state, ownerText: o.ownerText || '', type: o.type || '', firstSpawn: Boolean(o.firstSpawn) });
  }
  // 回线：只对「我方本局位置对应的对线敌方英雄」、且已经复活（公开数据看到从阵亡变为存活）的那一名，
  // 从复活那一刻起按分路固定秒数估算步行回线；阵亡期间不显示，等到 0 整行隐藏。
  const returns = [];
  const laneReturnSec = Math.max(0, Math.round(num(lane?.returnSec)));
  const laneOpponents = Array.isArray(lane?.opponents) ? lane.opponents.filter(Boolean) : [];
  const laneIds = new Set(laneOpponents.map(p => String(p.championId ?? p.name ?? '')).filter(Boolean));
  const liveLaneIds = new Set(laneOpponents.filter(p => !p.isDead).map(p => String(p.championId ?? p.name ?? '')).filter(Boolean));
  const rawReturns = timers?.laneRespawns;
  const returnList = rawReturns ? (Array.isArray(rawReturns) ? rawReturns : Object.values(rawReturns)) : [];
  // 显示校准：回线估算统一少显示 2 秒（实战反馈步行回线比固定秒数略早到线）。
  const RETURN_DISPLAY_OFFSET_SEC = 2;
  // 20:00（游戏时钟 1200 秒）之后不再显示回线提示：只关闭回线行，不影响双招 / 英雄技能计时。
  const showLaneReturns = gameTime < LANE_RETURN_DISPLAY_END_SEC;
  if (showLaneReturns) for (const r of returnList) {
    const id = String(r?.championId ?? '');
    if (!id || !laneIds.has(id) || !liveLaneIds.has(id)) continue;
    const respawnedAt = num(r?.respawnedAt, NaN);
    const rawReturnSec = Math.max(0, num(r?.returnSec, laneReturnSec));
    const returnSec = Math.max(0, rawReturnSec - RETURN_DISPLAY_OFFSET_SEC);
    if (!Number.isFinite(respawnedAt) || respawnedAt <= 0 || !(returnSec > 0)) continue;
    const sec = Math.ceil(respawnedAt + returnSec - gameTime);
    if (!(sec > 0)) continue;
    returns.push({
      key: `return:${id}`, championId: r.championId ?? null, name: r.name || '敌方英雄', championName: r.name || '',
      portrait: r.portrait ?? '', level: Math.max(1, Math.round(num(r.level, 1))), returnSec,
      remainingSec: sec, clockText: clockText(sec), laneKey: lane?.laneKey || '', source: 'lane_return',
    });
  }
  returns.sort((a, b) => a.remainingSec - b.remainingSec);
  // 双招：玩家点按后进入倒计时的所有召唤师技能（不再只限闪现），带回英雄头像与技能图标。
  const summoners = (Array.isArray(marks) ? marks : [])
    .filter(m => m && m.kind === 'summoner')
    .map(m => {
      const sec = Math.max(0, Math.ceil(num(m.remainingSec)));
      return {
        key: `summoner:${m.id ?? `${m.championId}:${m.startedAt ?? ''}:${m.key ?? m.name ?? ''}`}`, championId: m.championId ?? null,
        championName: String(m.championName ?? ''), name: String(m.name ?? '召唤师技能'), portrait: m.portrait ?? '',
        icon: m.icon || summonerIconFor(m.name),
        clockText: m.ready ? '已转好' : clockText(sec), remainingSec: sec, ready: Boolean(m.ready),
      };
    })
    .sort((a, b) => Number(a.ready) - Number(b.ready) || b.remainingSec - a.remainingSec);
  // 英雄关键技能：与双招一样来自玩家亲手点按的报点；不能只把闪现/治疗术算进「对局计时」。
  const abilities = (Array.isArray(marks) ? marks : [])
    .filter(m => m && m.kind === 'ability')
    .map(m => {
      const sec = Math.max(0, Math.ceil(num(m.remainingSec)));
      return {
        key: `ability:${m.id ?? `${m.championId}:${m.startedAt ?? ''}:${m.key ?? m.name ?? ''}`}`,
        championId: m.championId ?? null, championName: String(m.championName ?? ''),
        name: String(m.name ?? '英雄技能'), keyLabel: String(m.key ?? ''), portrait: m.portrait ?? '',
        icon: m.icon ?? '', clockText: m.ready ? '已转好' : clockText(sec), remainingSec: sec,
        ready: Boolean(m.ready), cooldownSec: m.cooldownSec ?? null,
      };
    })
    .sort((a, b) => Number(a.ready) - Number(b.ready) || b.remainingSec - a.remainingSec);
  return { resources, returns, summoners, abilities };
}

function clockText(sec) {
  const s = Math.max(0, Math.floor(num(sec)));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function phaseFor(gameTime) {
  if (gameTime < EARLY_END) return { key: 'early', label: '对线期', hint: '先保血和补刀；小龙前先把线清好。' };
  if (gameTime < MID_END) return { key: 'mid', label: '中期转线', hint: '推完线跟辅助靠中；别一个人吃深边线。' };
  return { key: 'late', label: '后期团战', hint: '先保命再输出；等对方强开交过再找目标。' };
}

function playerName(player) {
  return String(player?.champion?.name || player?.name || '未知英雄');
}

function itemValue(player) {
  return (Array.isArray(player?.items) ? player.items : []).reduce((sum, item) => sum + Math.max(0, num(item?.gold, 0)) * Math.max(1, num(item?.count, 1)), 0);
}

function estimateLiveGold(player, gameTime) {
  if (!player) return null;
  // 兼容旧调用：未修正的基准实时经济（不含打野乘数、工资装估算、事件增量）。
  return legacyBaseGold(player, gameTime, ECONOMY_ESTIMATE_CONFIG);
}

function scoreOf(player) {
  const scores = player?.scores ?? {};
  return {
    kills: num(scores.kills),
    deaths: num(scores.deaths),
    assists: num(scores.assists),
    cs: num(scores.cs),
    wardScore: num(scores.wardScore),
  };
}

function summarizeTeam(players) {
  const list = Array.isArray(players) ? players.filter(Boolean) : [];
  const total = list.reduce((sum, player) => {
    const score = scoreOf(player);
    sum.kills += score.kills;
    sum.deaths += score.deaths;
    sum.assists += score.assists;
    sum.cs += score.cs;
    sum.wardScore += score.wardScore;
    sum.itemValue += itemValue(player);
    return sum;
  }, { kills: 0, deaths: 0, assists: 0, cs: 0, wardScore: 0, itemValue: 0 });
  return {
    alive: list.filter(player => !player.isDead).length,
    total: list.length,
    kills: Math.round(total.kills),
    deaths: Math.round(total.deaths),
    assists: Math.round(total.assists),
    cs: Math.round(total.cs),
    wardScore: Math.round(total.wardScore),
    itemValue: Math.round(total.itemValue),
  };
}

function rolesOf(player, ctx) {
  if (!player) return [];
  const fromCtx = ctx?.champsById?.get?.(String(player.championId))?.roles;
  if (Array.isArray(fromCtx)) return fromCtx;
  const fromChampion = player.champion?.roles;
  return Array.isArray(fromChampion) ? fromChampion : [];
}

function pickSupport(snapshot, ctx, allies) {
  const list = Array.isArray(allies) ? allies.filter(Boolean) : [];
  // 官方给出位置时直接用 UTILITY；没给时才按职业推断。
  const byPosition = list.find(player => String(player.position || '').toUpperCase() === 'UTILITY');
  if (byPosition) return byPosition;
  const withSupport = list.filter(player => rolesOf(player, ctx).includes('辅助'));
  // 多个英雄都带“辅助”标签时，优先主定位是辅助的那一个（例如璐璐的 roles[0]）。
  return withSupport.find(player => rolesOf(player, ctx)[0] === '辅助') || withSupport[0] || null;
}

/**
 * 对局计时「回线」的对线敌人：范围完全跟随我方本局位置（与 BP/出装同一套分路规则）。
 * - 上单/打野/中单：只看敌方同位置英雄；
 * - 下路/辅助：看敌方下路 + 辅助（双人路）；
 * - 我方位置未公开：按英雄职业（射手/辅助）推定下路双人路，并标记为 inferred；
 * - 敌人位置全部未公开且我方是下路/辅助时也按职业推定；其他分路拿不到位置时不乱猜。
 * returnSec 为复活后步行回线的固定估算秒数（上/下 22、中 18、打野 20）。
 */
export function laneOpponentsFor(snapshot, ctx = null, enemiesArg = null) {
  const own = snapshot?.own ?? {};
  const rawEnemies = Array.isArray(enemiesArg) ? enemiesArg.filter(Boolean) : (Array.isArray(snapshot?.enemies) ? snapshot.enemies.filter(Boolean) : []);
  // 没有英雄 id 的条目无法绑定到具体敌方英雄（例如测试夹具/残缺数据），不参与对线对象与回线跟踪。
  const enemies = rawEnemies.filter(player => String(player.championId ?? '').trim() !== '');
  const isBotSideRole = player => { const roles = rolesOf(player, ctx); return roles.includes('射手') || roles.includes('辅助'); };
  const dedupe = list => [...new Map(list.map(p => [String(p.championId), p])).values()];
  const laneKey = POSITION_TO_LANE[String(own.position ?? '').trim().toLowerCase()] || '';
  if (!laneKey) {
    const inferred = dedupe(enemies.filter(isBotSideRole));
    return { laneKey: '', laneSource: inferred.length ? 'inferred' : 'unknown', returnSec: inferred.length ? LANE_RETURN_SECONDS.adc : 0, opponents: inferred };
  }
  const scope = MY_LANE_SCOPE[laneKey] ?? [laneKey];
  const scopePositions = new Set(scope.flatMap(k => LANE_POSITION_SCOPE[k] ?? []));
  const positioned = enemies.filter(p => ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'].includes(String(p.position ?? '').toUpperCase()));
  let laneSource = 'unknown';
  let opponents = [];
  if (positioned.length) {
    opponents = positioned.filter(p => scopePositions.has(String(p.position ?? '').toUpperCase()));
    laneSource = 'position';
  } else if (laneKey === 'adc' || laneKey === 'support') {
    opponents = enemies.filter(isBotSideRole);
    laneSource = opponents.length ? 'inferred' : 'unknown';
  }
  return { laneKey, laneSource, returnSec: LANE_RETURN_SECONDS[laneKey] ?? 0, opponents: dedupe(opponents) };
}

function buildLane(snapshot, ctx, allies, enemies) {
  const own = snapshot.own ?? {};
  const support = pickSupport(snapshot, ctx, allies);
  let laneEnemies = [];
  const fromPrep = Array.isArray(snapshot.prep?.laneEnemies) ? snapshot.prep.laneEnemies : [];
  if (fromPrep.length) {
    const ids = new Set(fromPrep.map(item => String(item?.id ?? '')));
    laneEnemies = enemies.filter(player => ids.has(String(player.championId)));
  }
  if (!laneEnemies.length) laneEnemies = enemies.filter(player => { const roles = rolesOf(player, ctx); return roles.includes('射手') || roles.includes('辅助'); });
  if (!laneEnemies.length) laneEnemies = enemies.slice(0, 2);

  // 官方位置字段有时为空；为空时只能按英雄职业推断，并明确标注为推断。
  const hasOfficialPositions = enemies.some(player => ['BOTTOM', 'UTILITY'].includes(String(player.position || '').toUpperCase()));
  const allyLane = [own, ...(support ? [support] : [])].filter(Boolean);
  const enemyLane = laneEnemies.slice(0, 2);
  const ally = summarizeTeam(allyLane);
  const enemy = summarizeTeam(enemyLane);
  return {
    available: enemyLane.length > 0,
    basis: hasOfficialPositions ? 'official_position' : 'roles_guess',
    basisText: hasOfficialPositions ? '按官方位置' : '按英雄职业推断',
    partial: allyLane.length < 2 || enemyLane.length < 2,
    ally: { ...ally, names: allyLane.map(playerName), hasSupport: Boolean(support) },
    enemy: { ...enemy, names: enemyLane.map(playerName) },
    csDiff: Math.round(ally.cs - enemy.cs),
    itemValueDiff: Math.round(ally.itemValue - enemy.itemValue),
    note: '只合计双方下路可见装备参考价，不是官方经济差。',
  };
}

function buildObjective(key, label, nextAt, gameTime, timers, ownTeam) {
  const value = nextAt == null ? null : Number(nextAt);
  const firstSpawn = key === 'dragon' ? num(timers?.dragonKills, 0) === 0 : num(timers?.baronKills, 0) === 0;
  if (value == null || !Number.isFinite(value) || value <= 0) {
    return {
      key, label, state: 'idle', nextAt: null, remainingSec: null, clockText: '—',
      ownerText: '', type: '', firstSpawn,
      detail: key === 'dragon'
        ? '击杀后按 5 分钟估算；首条以游戏内为准。'
        : '击杀后按 6 分钟估算；首条 20 分钟后出现。',
    };
  }
  const remaining = Math.max(0, value - gameTime);
  const remainingSec = Math.ceil(remaining);
  const state = remaining <= 0 ? 'due' : remaining <= 45 ? 'soon' : 'waiting';
  const owner = key === 'dragon' ? timers.dragonOwner : timers.baronOwner;
  const ownerText = owner ? (owner === ownTeam ? '我方' : '敌方') : '';
  const type = key === 'dragon' ? String(timers.dragonType || '') : '';
  const last = ownerText ? `上次${ownerText}拿到${type || label}。` : '';
  let detail;
  if (firstSpawn) {
    if (state === 'due') detail = `首条${label}刷新窗口已到，以游戏内为准。`;
    else if (state === 'soon') detail = `首条${label}约 ${clockText(remainingSec)} 后刷新；先清线再靠拢。`;
    else detail = `首条${label}从开局计时，约 ${clockText(remainingSec)} 后刷新。`;
  } else if (state === 'due') detail = `${last}估算已到，以游戏内为准。`;
  else if (state === 'soon') detail = `${last}约 ${clockText(remainingSec)} 后刷新；先清线再靠拢。`;
  else detail = `${last}按击杀估算，约 ${clockText(remainingSec)} 后刷新。`;
  return { key, label, state, nextAt: value, remainingSec, clockText: clockText(remainingSec), ownerText, type, firstSpawn, detail };
}

/**
 * @param {object} snapshot coach-core normalizeLiveSnapshot 的结果
 * @param {{timers?: object, marks?: Array, ctx?: object, itemWatch?: object}} options
 * @returns {object|null} 只含可 JSON 序列化的 UI 数据
 */
export function buildLiveAssistant(snapshot, { timers = {}, marks = [], ctx = null, itemWatch = null, now = Date.now() } = {}) {
  if (!snapshot || !snapshot.own) return null;
  const gameTime = Math.max(0, num(snapshot.gameTime));
  const own = snapshot.own;
  const allies = Array.isArray(snapshot.allies) ? snapshot.allies : [];
  const enemies = Array.isArray(snapshot.enemies) ? snapshot.enemies : [];
  const allyPlayers = [own, ...allies].filter(Boolean);
  const ownTeam = String(own.team ?? '');
  const phase = phaseFor(gameTime);
  const ally = summarizeTeam(allyPlayers);
  const enemy = summarizeTeam(enemies);

  const dead = [];
  for (const player of allyPlayers) if (player.isDead) dead.push({
    side: 'ally', championId: player.championId ?? null, name: playerName(player), portrait: player.portrait ?? '', level: Math.max(1, Math.round(num(player.level, 1))), secondsLeft: Math.max(0, Math.ceil(num(player.respawnTimer))),
  });
  // 阵亡列表只保留我方阵亡 + 我方位置对应的对线敌方阵亡（其他路的敌方阵亡完全不出现）。
  // 对线敌方阵亡只写「阵亡中」，不显示任何秒数；更不预测什么时候回线。
  const laneFocus = laneOpponentsFor(snapshot, ctx, enemies);
  for (const player of laneFocus.opponents) if (player.isDead) dead.push({
    side: 'enemy', laneOpponent: true, championId: player.championId ?? null, name: playerName(player), portrait: player.portrait ?? '', level: Math.max(1, Math.round(num(player.level, 1))),
  });
  dead.sort((a, b) => (a.side === b.side ? (a.side === 'ally' ? a.secondsLeft - b.secondsLeft : 0) : a.side === 'ally' ? -1 : 1));
  const lane = buildLane(snapshot, ctx, allies, enemies);

  const objectiveFor = (key, label) => buildObjective(key, label, timers?.[`${key}NextAt`], gameTime, timers ?? {}, ownTeam)
  const objectives = {
    dragon: objectiveFor('dragon', '小龙'),
    baron: objectiveFor('baron', '纳什男爵'),
  };
  const economy = buildEconomy(snapshot, ctx, allies, enemies, lane);
  const timerBoard = buildTimerBoard(objectives, dead, marks, gameTime, timers, laneFocus);

  const keyItems = [];
  for (const player of enemies) for (const item of player.items ?? []) {
    if (num(item?.gold) >= 2500) keyItems.push({
      championId: player.championId ?? null, championName: playerName(player), name: item.name ?? '装备', icon: item.icon ?? '', gold: Math.round(num(item.gold)),
    });
  }
  keyItems.sort((a, b) => b.gold - a.gold || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  const keyItemsTotal = keyItems.length;
  const visibleKeyItems = keyItems.slice(0, 4);

  const markList = Array.isArray(marks) ? marks : [];
  const activeMarks = markList.filter(mark => !mark.ready).length;
  const watchChanges = Array.isArray(itemWatch?.changes) ? itemWatch.changes.slice(-5) : [];
  const itemWatchView = {
    engine: 'official-items-diff-v1',
    baselineReady: Boolean(itemWatch?.baselineReady),
    total: Number.isFinite(Number(itemWatch?.total)) ? Number(itemWatch.total) : watchChanges.length,
    changes: watchChanges.map(change => ({
      championId: change?.championId ?? null,
      championName: String(change?.championName || ''),
      gameTime: Number(change?.gameTime) || 0,
      at: Number(change?.at) || 0,
      kind: (Array.isArray(change?.items) && change.items.length && change.items.every(isWardItem)) ? 'ward' : 'item',
      items: (Array.isArray(change?.items) ? change.items : []).map(item => ({
        id: String(item?.id || ''), name: String(item?.name || '装备'), icon: String(item?.icon || ''),
        gold: Number(item?.gold) || 0, count: Math.max(1, Number(item?.count) || 1),
      })),
    })).filter(change => change.items.length),
  };
  const alertChange = [...itemWatchView.changes].reverse().find(change => change.at > 0 && now - change.at <= 5000 && now - change.at >= -1000) || null;
  const itemAlert = alertChange ? {
    ...alertChange,
    roleLabel: economy.rows.find(row => row.enemy && String(row.enemy.championId) === String(alertChange.championId))?.label ?? '',
  } : null;
  const wards = enemies.map(enemy => {
    const ward = (enemy.items ?? []).filter(isWardItem);
    const count = ward.reduce((sum, it) => sum + Math.max(1, num(it.count, 1)), 0);
    return count ? { championId: enemy.championId ?? null, championName: playerName(enemy), portrait: enemy.portrait ?? '', count, icon: ward[0]?.icon || '' } : null;
  }).filter(Boolean);
  itemWatchView.wards = wards;

  return {
    version: 1,
    engine: 'public-data-v1',
    gameTime,
    timeText: clockText(gameTime),
    phase: { key: phase.key, label: phase.label, hint: phase.hint },
    team: { ally, enemy },
    dead,
    laneReturn: {
      laneKey: laneFocus.laneKey, laneSource: laneFocus.laneSource, returnSec: laneFocus.returnSec,
      opponentIds: laneFocus.opponents.map(p => p.championId ?? null),
    },
    lane,
    objectives,
    timerBoard,
    economy,
    itemAlert,
    keyItems: visibleKeyItems,
    keyItemsTotal,
    itemWatch: itemWatchView,
    marks: { active: activeMarks, ready: markList.length - activeMarks, total: markList.length },
    boundary: '只读官方 Live Client Data 已公开的比分、补刀、视野、装备栏、复活倒计时和公开事件；不读内存、不注入、不猜敌方冷却或迷雾位置，也不操作游戏。小龙首条按 5:00、大龙首条按 20:00 从开局计时，击杀后按公开事件窗口；阵亡与回线计时只针对我方阵亡和对线敌方英雄（范围跟随我方本局位置），对线敌方阵亡期间不显示倒计时，公开数据看到其复活后才开始按分路固定秒数估算步行回线（上/下 22 秒、中 18 秒、打野 20 秒，不含传送、家园卫士、鞋子加速），是估算不是实战到线时刻，20:00 之后不再显示回线提示；双招计时按基础冷却估算（聊天播报自动计时或手动报点）；装备变化来自装备栏前后差异；装备参考值为本地资料价格合计（exactItemGold/value）；实时经济为按补刀/击杀/助攻/时间与公开事件规则推算的估算（estimatedTotalGold），含打野 CS 乘数、工资装估算与事件增量（镀层/一塔/首杀/赏金等，赏金无事件字段时为近似值），不是官方总经济。',
    valueNote: '装备参考值按本地资料价格合计，不含未花金币（exactItemGold）；实时经济为按补刀/击杀/助攻/时间与公开事件推算的估算（estimatedTotalGold），不是官方总经济，赏金近似值受团队经济差动态调整。',
  };
}
