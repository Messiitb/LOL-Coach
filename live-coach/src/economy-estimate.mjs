/**
 * 经济增量估算（数据接入层的确定性规则，不调用 LLM、不读内存、不注入、不发送任何操作）。
 *
 * 数据边界与口径：
 * - 输入只来自官方 Live Client Data 的公开字段：allPlayers[].scores（补刀/击杀/助攻/死亡）、
 *   allPlayers[].items（可见装备栏）、allPlayers[].position（官方分路，可能为空）、gameTime、
 *   以及 events.Events（ChampionKill / TurretKilled / DragonKill / BaronKill / HeraldKill 等）。
 * - 官方接口不提供团队总经济、赏金累计值、镀层累计金币；以下事件增量均为规则引擎按公开事件
 *   映射出的估算，不是官方数值。
 * - 2026 赛季赏金机制基于双方获取/损失的总经济动态调整；事件没有 bounty 字段时静态连杀表
 *   只是近似，输出里始终带 approximate 标注。
 * - 所有系数集中在 ECONOMY_ESTIMATE_CONFIG，随版本调整只改这里，业务逻辑不硬编码数字。
 */

function deepFreeze(value) {
  if (!value || typeof value !== 'object') return value;
  for (const key of Object.keys(value)) deepFreeze(value[key]);
  return Object.freeze(value);
}

export const ECONOMY_ESTIMATE_CONFIG = deepFreeze({
  version: '2026-season-16.24.1',
  // 基础实时经济（v2.13 起的原口径，保持不变）
  startingGold: 500,
  goldPerCs: 21.5,
  goldPerKill: 300,
  goldPerAssist: 150,
  passiveStartSec: 65,
  passivePerSec: 2.04,
  passiveLateAtSec: 900,
  passiveLatePerSec: 2.4,
  // 简化说明：炮车 / 超级兵 / 野怪都统一按基准 21.5/刀假设，无法从 creepScore 拆分（API 不提供），
  // 会低估炮车/超级兵占比高的局，也会低估非打野位置偶尔吃野怪的收入。
  csSimplificationNote: '炮车/超级兵/野怪统一按基准补刀价估算（API 不提供分项数量），会低估炮车/超级兵占比高的局。',
  // 打野位置修正：红 BUFF 90、锋喙鸟 75、魔沼蛙 80、石甲虫 109 等平均营地金币 / 21.5 ≈ 3.8–4.0。
  // 打野宠物任务完成后的 +10 金币/大型野怪无法从 API 获取大型野怪击杀数，已并入乘数，不单独拆分。
  jungleCSMultiplier: 3.9,
  jungleCSMultiplierNote: '打野 CS 按约 3.9 倍基准价修正（含宠物任务 +10 金币/大型野怪的近似）；按位置 official/inferred 生效。',
  // 防御塔与镀层（2026 赛季规则；只有 Eventdata 里的 TurretKilled，没有逐层镀层事件）
  turretPlating: {
    goldPerPlate: 120,
    decayStartSec: 660, // 11:00 后每分钟衰减 10
    decayPerMinute: 10,
    minGold: 80,
    windowEndSec: 840, // 镀层只在前 14 分钟存在
    // 游戏里镀层只在最外层防御塔上；内塔/高地/基地塔按 0 层处理（配置可调）。
    layersByTurretType: { outer: 5, inner: 0, base: 0 },
    otherTurretLayers: 0,
  },
  firstTurretBonus: 300,
  // 首次 ChampionKill 的击杀者额外 +100（API 无 FirstBlood 事件，按首次击杀事件判断）
  firstBloodBonus: 100,
  // 无 bounty 字段时的静态近似表：击杀者当前连杀数（被杀即清零）→ 本次击杀赏金。
  // 仅近似，实际受双方总经济差动态调整（2026 赛季机制）。
  killStreakBounty: {
    table: { 1: 0, 2: 150, 3: 300, 4: 400, 5: 500, 6: 600 },
    perKillAfterSix: 100,
  },
  // 若未来事件真的带 bounty 字段：默认视为「额外于基础击杀 300 的赏金」累加；
  // 若字段语义是「本次击杀总金币」，把 bountyIncludesBaseKill 设为 true。
  bountyIncludesBaseKill: false,
  bountyApproxNote: '赏金为近似值，实际受团队经济差动态调整（2026 赛季机制），不是官方精确赏金。',
  // 辅助工资装（World Atlas / Runic Compass / Bounty of Worlds 及其升级形态）
  supportItem: {
    ids: ['3865', '3866', '3867', '3869', '3870', '3871', '3876', '3877'],
    questCompleteIds: ['3869', '3870', '3871', '3876', '3877'],
    namePattern: /World Atlas|Runic Compass|Bounty of Worlds|Celestial Opposition|Dream Maker|Zaz'Zak|Solstice Sleigh|Bloodsong|星界据守|圆梦使者|扎兹沙克的溃口|摩天雪橇|血鸣/,
    goldPerSecond: 0.9, // 参考范围 0.8–1.2（本地资料描述：9 金币/10 秒 = 0.9/秒）
    efficiencyFactor: 0.8, // 参考范围 0.7–0.9
    wardItemId: '2055',
    wardDiscountGold: 40, // 辅助任务完成后控制守卫折扣 40/个，只作「有效经济」注释，不计入 estimatedTotalGold
  },
  // 打野宠物（Scorchclaw / Gustwalker / Mosstomper 及升级形态）
  junglePet: {
    ids: ['1101', '1102', '1103', '1104', '1105', '1106'],
    namePattern: /Mosstomper|Scorchclaw|Gustwalker|焰爪猫|风行狐|踏苔蜥/,
  },
  // 以下两类事件金币尚未配置 2026 数值，默认 0（不编造）；填上后自动计入 teamEventGold。
  turretBaseGold: { outer: 0, inner: 0, base: 0 },
  epicMonsterGold: { dragon: 0, baron: 0, herald: 0 },
  epicMonsterNote: '防御塔基础金币与史诗野怪金币尚未配置，当前不计入（teamEventGold 只含已配置的镀层/一塔奖励）。',
  // 归属规则
  teamAttribution: {
    platingToKiller: true, // 事件有 KillerName 时镀层金币计入击杀者
    splitPlatingEvenlyWhenNoKiller: true, // 否则按团队均值分摊（余数留在团队未分摊）
  },
  estimatedBasis: 'public-cs-kda-time-event-estimate-v2',
  estimatedLabel: '实时经济（估算）',
});

function num(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function round1(value) {
  return Math.round(num(value) * 10) / 10;
}

function scoreOf(player) {
  const scores = player?.scores ?? {};
  return {
    kills: num(scores.kills),
    deaths: num(scores.deaths),
    assists: num(scores.assists),
    cs: num(scores.cs),
  };
}

function itemIds(player) {
  const items = Array.isArray(player?.items) ? player.items : [];
  const ids = [];
  const counts = new Map();
  for (const item of items) {
    const id = String(item?.id ?? item?.itemID ?? '').trim();
    if (!id) continue;
    ids.push(id);
    counts.set(id, (counts.get(id) ?? 0) + Math.max(1, Math.round(num(item?.count, 1))));
  }
  return { ids, counts };
}

/** 基础实时经济（未含事件增量）：起始 + 补刀（打野乘数）+ 击杀 + 助攻 + 被动工资。 */
export function baseGold(player, gameTime, role = '', config = ECONOMY_ESTIMATE_CONFIG) {
  const sc = scoreOf(player);
  const t = Math.max(0, num(gameTime));
  const cfg = config;
  const isJungle = role === 'jgl';
  const multiplier = isJungle ? Math.max(0, num(cfg.jungleCSMultiplier, 1)) : 1;
  const passive = Math.max(0, Math.min(t, cfg.passiveLateAtSec) - cfg.passiveStartSec) * cfg.passivePerSec
    + Math.max(0, t - cfg.passiveLateAtSec) * cfg.passiveLatePerSec;
  const startingGold = cfg.startingGold;
  const csGold = sc.cs * cfg.goldPerCs * multiplier;
  const killGold = sc.kills * cfg.goldPerKill;
  const assistGold = sc.assists * cfg.goldPerAssist;
  const raw = startingGold + csGold + killGold + assistGold + passive;
  return {
    raw,
    rounded: Math.round(raw),
    startingGold, csGold, killGold, assistGold, passiveGold: passive,
    csCount: sc.cs,
    jungleCSMultiplier: isJungle ? multiplier : null,
  };
}

/** 辅助工资装估算；控制守卫折扣只作为「有效经济」注释返回，不计入总额。 */
export function supportItemEconomy(player, role, gameTime, config = ECONOMY_ESTIMATE_CONFIG) {
  const sc = config.supportItem;
  const { ids, counts } = itemIds(player);
  const whitelist = new Set(sc.ids.map(String));
  const completeIds = new Set(sc.questCompleteIds.map(String));
  const items = Array.isArray(player?.items) ? player.items : [];
  const nameMatches = player => sc.namePattern && sc.namePattern.test(String(player?.name ?? ''));
  const hasSupportItem = ids.some(id => whitelist.has(id)) || items.some(nameMatches);
  const hasQuestCompleteItem = ids.some(id => completeIds.has(id));
  const isUtility = role === 'sup';
  const applied = Boolean(hasSupportItem && isUtility);
  const t = Math.max(0, num(gameTime));
  const raw = applied ? t * num(sc.goldPerSecond) * num(sc.efficiencyFactor) : 0;
  const wardCount = counts.get(String(sc.wardItemId)) ?? 0;
  const wardDiscountGold = (isUtility && hasQuestCompleteItem && wardCount > 0)
    ? wardCount * num(sc.wardDiscountGold)
    : 0;
  return {
    hasSupportItem,
    hasQuestCompleteItem,
    applied,
    goldPerSecond: num(sc.goldPerSecond),
    efficiencyFactor: num(sc.efficiencyFactor),
    raw,
    estimate: Math.round(raw),
    wardCount,
    wardDiscountGold,
    wardDiscountNote: wardDiscountGold > 0
      ? `辅助任务已完成的控制守卫折扣约 ${wardDiscountGold} 金币（每个 ${sc.wardDiscountGold}），属于「有效经济」注释，未计入估算总额。`
      : '',
  };
}

/** 打野宠物检测（仅用于输出标注；+10 金币/大型野怪已并入 jungleCSMultiplier）。 */
export function junglePetEconomy(player, config = ECONOMY_ESTIMATE_CONFIG) {
  const jp = config.junglePet;
  const { ids } = itemIds(player);
  const whitelist = new Set(jp.ids.map(String));
  const items = Array.isArray(player?.items) ? player.items : [];
  const detected = ids.some(id => whitelist.has(id)) || items.some(it => jp.namePattern && jp.namePattern.test(String(it?.name ?? '')));
  return {
    detected,
    note: detected ? '检测到打野宠物；宠物任务完成后的 +10 金币/大型野怪已并入打野 CS 乘数，不单独拆分。' : '',
  };
}

function playerNames(player) {
  const names = [];
  const push = value => { const s = String(value ?? '').trim(); if (s) names.push(s); };
  push(player?.summonerName);
  push(player?.name);
  push(player?.championName);
  push(player?.champion?.name);
  push(player?.apiId);
  push(player?.champion?.apiId);
  return [...new Set(names)];
}

function normalizeName(value) {
  return String(value ?? '').trim().toLowerCase();
}

function explicitBountyOf(event) {
  for (const key of ['Bounty', 'bounty', 'Shutdown', 'shutdown', 'BountyGold', 'bountyGold']) {
    if (Object.prototype.hasOwnProperty.call(event ?? {}, key)) {
      const raw = event[key];
      if (raw === null || raw === undefined || raw === '') continue;
      const n = Number(raw);
      if (Number.isFinite(n)) return { present: true, value: n };
    }
  }
  return { present: false, value: 0 };
}

function tableBounty(streak, config) {
  const table = config.killStreakBounty.table;
  const direct = table[streak];
  if (direct !== undefined) return Math.max(0, num(direct));
  const six = num(table[6], 600);
  return Math.max(0, six + (streak - 6) * num(config.killStreakBounty.perKillAfterSix, 100));
}

function turretTypeOf(turretName) {
  const match = String(turretName ?? '').match(/^Turret_T(\d+)_([A-Za-z]+)_(\d+)/i);
  if (!match) return { type: 'base', teamIndex: null, lane: '' };
  const numPart = match[3];
  const type = numPart === '03' ? 'outer' : numPart === '02' ? 'inner' : 'base';
  return { type, teamIndex: num(match[1], 0), lane: match[2] };
}

function turretTeam(turretName) {
  const parsed = turretTypeOf(turretName);
  return parsed.teamIndex === 1 ? 'ORDER' : parsed.teamIndex === 2 ? 'CHAOS' : '';
}

// 防御塔名里的 T1/T2 是「塔的所属方」（守方）。没有匹配到击杀者时，推塔方应为守方的对方。
function oppositeTeam(team) {
  const t = String(team || '').toUpperCase();
  return t === 'ORDER' ? 'CHAOS' : t === 'CHAOS' ? 'ORDER' : '';
}

function clamp(value, lo, hi) {
  return Math.max(lo, Math.min(hi, value));
}

/**
 * 从公开事件推导每人事件金币增量与团队事件金币。
 *
 * @param {object} options
 * @param {Array} options.events 官方 events.Events（可含重复/乱序；内部按 EventID 去重并按时间排序）
 * @param {Array<{player: object, side: 'ally'|'enemy'}>} options.entries 双方十名玩家（含 own）
 * @param {string} options.ownTeam 我方队伍标识（ORDER/CHAOS）
 * @param {number} options.gameTime 当前游戏时间（仅作事件时间缺失时的兜底）
 * @param {object} [options.config]
 */
export function buildEventEconomy({ events = [], entries = [], ownTeam = '', gameTime = 0, config = ECONOMY_ESTIMATE_CONFIG } = {}) {
  const cfg = config;
  const byPlayer = new Map();
  for (const entry of entries) {
    if (!entry?.player) continue;
    byPlayer.set(entry.player, {
      raw: 0,
      breakdown: { firstBloodGold: 0, bountyGold: 0, bountyApproximate: false, turretPlatingGold: 0, epicMonsterGold: 0 },
      entries: [],
    });
  }
  const teamState = () => ({ total: 0, attributed: 0, unallocated: 0, detail: [] });
  const teams = { ally: teamState(), enemy: teamState() };
  const ownTeamUpper = String(ownTeam || '').toUpperCase();
  const sideOfTeam = team => {
    const t = String(team || '').toUpperCase();
    if (!t) return null;
    if (ownTeamUpper) return t === ownTeamUpper ? 'ally' : 'enemy';
    return null;
  };
  const nameIndex = new Map();
  for (const entry of entries) {
    const player = entry?.player;
    if (!player) continue;
    for (const name of playerNames(player)) {
      const key = normalizeName(name);
      if (key && !nameIndex.has(key)) nameIndex.set(key, entry);
    }
  }
  const entryByName = name => {
    const key = normalizeName(name);
    return key ? (nameIndex.get(key) ?? null) : null;
  };
  const sideOfEntry = entry => entry?.side === 'enemy' ? 'enemy' : 'ally';

  // 去重 + 排序（事件数组随对局累积，保持纯函数、幂等）
  const seen = new Set();
  const ordered = [];
  const list = Array.isArray(events) ? events : [];
  for (let i = 0; i < list.length; i += 1) {
    const ev = list[i];
    if (!ev || typeof ev !== 'object') continue;
    const name = String(ev.EventName ?? '');
    if (!name || name === 'GameStart' || name === 'MinionsSpawning') continue;
    const idPart = ev.EventID ?? ev.EventId;
    const key = idPart !== undefined && idPart !== null
      ? `id:${idPart}|${name}|${ev.EventTime ?? ''}`
      : `${ev.EventTime ?? ''}|${name}|${ev.KillerName ?? ''}|${ev.VictimName ?? ''}|${ev.TurretKilled ?? ''}|${ev.DragonType ?? ''}|${ev.Stolen ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    ordered.push({ ev, index: i, time: num(ev.EventTime, Math.max(0, num(gameTime))) });
  }
  ordered.sort((a, b) => a.time - b.time || a.index - b.index);

  let seenKill = false;
  let seenTurret = false;
  let anyApproximateBounty = false;
  const streaks = new Map();
  const notes = [];

  const addToPlayer = (entry, kind, amount, meta = {}) => {
    if (!entry) return;
    const record = byPlayer.get(entry.player);
    if (!record) return;
    const value = Math.round(Math.max(0, num(amount)));
    if (value <= 0 && kind !== 'kill') return;
    record.raw += value;
    if (kind === 'firstBlood') record.breakdown.firstBloodGold += value;
    else if (kind === 'bounty') {
      record.breakdown.bountyGold += value;
      if (meta.approximate) record.breakdown.bountyApproximate = true;
    } else if (kind === 'turretPlating') record.breakdown.turretPlatingGold += value;
    else if (kind === 'epicMonster') record.breakdown.epicMonsterGold += value;
    record.entries.push({ kind, amount: value, ...meta });
  };

  for (const { ev, time } of ordered) {
    const name = String(ev.EventName ?? '');
    if (name === 'ChampionKill' || name === 'ChampionKilled') {
      const killerName = String(ev.KillerName ?? '');
      const victimName = String(ev.VictimName ?? '');
      const killerKey = normalizeName(killerName);
      const victimKey = normalizeName(victimName);
      const killerEntry = entryByName(killerName);
      if (victimKey && victimKey !== killerKey) streaks.set(victimKey, 0);
      const killerStreak = killerKey ? (streaks.get(killerKey) ?? 0) + 1 : 0;
      if (killerKey) streaks.set(killerKey, killerStreak);
      const firstBlood = !seenKill;
      seenKill = true;
      if (firstBlood && killerEntry) {
        addToPlayer(killerEntry, 'firstBlood', cfg.firstBloodBonus, { eventId: ev.EventID ?? null, time, killer: killerName, victim: victimName });
      }
      const explicit = explicitBountyOf(ev);
      let bountyAmount = 0;
      let approximate = false;
      if (explicit.present) {
        const raw = explicit.value;
        bountyAmount = cfg.bountyIncludesBaseKill ? Math.max(0, raw - num(cfg.goldPerKill)) : Math.max(0, raw);
      } else {
        approximate = true;
        anyApproximateBounty = true;
        bountyAmount = tableBounty(killerStreak, cfg);
      }
      if (killerEntry) {
        addToPlayer(killerEntry, 'bounty', bountyAmount, {
          eventId: ev.EventID ?? null, time, killer: killerName, victim: victimName,
          streak: killerStreak, approximate, bountySource: explicit.present ? 'event' : 'approx-table',
        });
      }
      continue;
    }
    if (name === 'TurretKilled' || name === 'TurretKilledEvent') {
      const turretName = String(ev.TurretKilled ?? ev.turretKilled ?? ev.TurretName ?? '');
      const parsed = turretTypeOf(turretName);
      const killerEntry = entryByName(ev.KillerName);
      const side = killerEntry
        ? sideOfEntry(killerEntry)
        : sideOfTeam(ev.WinningTeam ?? ev.Team ?? oppositeTeam(turretTeam(turretName)));
      if (!side) continue;
      const layers = num(cfg.turretPlating.layersByTurretType?.[parsed.type] ?? cfg.turretPlating.otherTurretLayers, 0);
      let platingUnit = 0;
      let platingGold = 0;
      if (layers > 0 && time <= cfg.turretPlating.windowEndSec) {
        const decayed = cfg.turretPlating.goldPerPlate
          - num(cfg.turretPlating.decayPerMinute) * Math.max(0, time - num(cfg.turretPlating.decayStartSec)) / 60;
        platingUnit = clamp(decayed, num(cfg.turretPlating.minGold), num(cfg.turretPlating.goldPerPlate));
        platingGold = Math.round(platingUnit * layers);
      }
      const firstTurret = !seenTurret;
      seenTurret = true;
      const firstBonus = firstTurret ? Math.max(0, num(cfg.firstTurretBonus)) : 0;
      const baseGold = Math.max(0, num(cfg.turretBaseGold?.[parsed.type], 0));
      const state = teams[side];
      state.total += platingGold + firstBonus + baseGold;
      let attributedNow = 0;
      if (platingGold > 0) {
        if (cfg.teamAttribution?.platingToKiller && killerEntry) {
          addToPlayer(killerEntry, 'turretPlating', platingGold, { eventId: ev.EventID ?? null, time, turret: turretName, turretType: parsed.type, killer: ev.KillerName ?? '' });
          attributedNow = platingGold;
        } else if (cfg.teamAttribution?.splitPlatingEvenlyWhenNoKiller) {
          const mates = entries.filter(e => e?.player && sideOfEntry(e) === side);
          if (mates.length) {
            const share = Math.floor(platingGold / mates.length);
            if (share > 0) {
              for (const mate of mates) addToPlayer(mate, 'turretPlating', share, { eventId: ev.EventID ?? null, time, turret: turretName, turretType: parsed.type, shared: true });
              attributedNow = share * mates.length;
            }
            const remainder = platingGold - attributedNow;
            state.unallocated += remainder;
          } else state.unallocated += platingGold;
        } else state.unallocated += platingGold;
      }
      state.attributed += attributedNow;
      state.unallocated += firstBonus + baseGold;
      state.detail.push({
        type: 'turret', eventId: ev.EventID ?? null, time, turret: turretName, turretType: parsed.type, team: side,
        layers, platingUnit: round1(platingUnit), platingGold, firstTurret, firstTurretBonus: firstBonus,
        baseGold, total: platingGold + firstBonus + baseGold, attributedToKiller: Boolean(cfg.teamAttribution?.platingToKiller && killerEntry), killedBy: String(ev.KillerName ?? ''),
      });
      continue;
    }
    if (name === 'DragonKill' || name === 'BaronKill' || name === 'HeraldKill') {
      const kindKey = name === 'DragonKill' ? 'dragon' : name === 'BaronKill' ? 'baron' : 'herald';
      const amount = Math.max(0, num(cfg.epicMonsterGold?.[kindKey], 0));
      if (amount <= 0) continue;
      const killerEntry = entryByName(ev.KillerName);
      const side = killerEntry ? sideOfEntry(killerEntry) : sideOfTeam(ev.WinningTeam ?? ev.Team ?? '');
      if (!side) continue;
      const state = teams[side];
      state.total += amount;
      state.unallocated += amount;
      state.detail.push({ type: 'epicMonster', eventId: ev.EventID ?? null, time, monster: kindKey, team: side, gold: amount });
    }
  }

  if (anyApproximateBounty) notes.push(cfg.bountyApproxNote);
  notes.push(cfg.csSimplificationNote);
  if (num(cfg.turretBaseGold?.outer, 0) === 0 && num(cfg.turretBaseGold?.inner, 0) === 0 && num(cfg.turretBaseGold?.base, 0) === 0
    && num(cfg.epicMonsterGold?.dragon, 0) === 0 && num(cfg.epicMonsterGold?.baron, 0) === 0 && num(cfg.epicMonsterGold?.herald, 0) === 0) {
    notes.push(cfg.epicMonsterNote);
  }
  return {
    byPlayer,
    teams,
    bountyApproximate: anyApproximateBounty,
    notes,
    turretBaseConfigured: !(num(cfg.turretBaseGold?.outer, 0) === 0 && num(cfg.turretBaseGold?.inner, 0) === 0 && num(cfg.turretBaseGold?.base, 0) === 0),
    epicGoldConfigured: !(num(cfg.epicMonsterGold?.dragon, 0) === 0 && num(cfg.epicMonsterGold?.baron, 0) === 0 && num(cfg.epicMonsterGold?.herald, 0) === 0),
  };
}

/** 单名玩家的整合估算：基础实时经济（含打野修正）+ 辅助工资装估算 + 事件金币增量。 */
export function estimatePlayerEconomy(player, { gameTime = 0, role = '', roleSource = '', eventsResult = null, config = ECONOMY_ESTIMATE_CONFIG } = {}) {
  const base = baseGold(player, gameTime, role, config);
  const support = supportItemEconomy(player, role, gameTime, config);
  const pet = junglePetEconomy(player, config);
  const eventRecord = eventsResult?.byPlayer?.get(player) ?? null;
  const eventRaw = num(eventRecord?.raw, 0);
  const eventBreakdown = eventRecord?.breakdown ?? { firstBloodGold: 0, bountyGold: 0, bountyApproximate: false, turretPlatingGold: 0, epicMonsterGold: 0 };
  const totalRaw = base.raw + support.raw + eventRaw;
  return {
    estimatedTotalGold: Math.round(totalRaw),
    eventGoldDelta: Math.round(eventRaw),
    breakdown: {
      role,
      positionSource: roleSource,
      base: Math.round(base.raw),
      startingGold: Math.round(base.startingGold),
      csGold: round1(base.csGold),
      killGold: Math.round(base.killGold),
      assistGold: Math.round(base.assistGold),
      passiveGold: round1(base.passiveGold),
      csCount: base.csCount,
      jungleCSMultiplier: base.jungleCSMultiplier,
      supportItemDetected: support.hasSupportItem,
      supportItemApplied: support.applied,
      supportItemEstimate: support.estimate,
      supportItemGoldPerSecond: support.goldPerSecond,
      supportItemEfficiencyFactor: support.efficiencyFactor,
      supportItemQuestComplete: support.hasQuestCompleteItem,
      wardDiscountGold: support.wardDiscountGold,
      wardDiscountNote: support.wardDiscountNote,
      junglePetDetected: pet.detected,
      junglePetNote: pet.note,
      eventGoldDelta: Math.round(eventRaw),
      firstBloodGold: Math.round(eventBreakdown.firstBloodGold),
      bountyGold: Math.round(eventBreakdown.bountyGold),
      bountyApproximate: Boolean(eventBreakdown.bountyApproximate),
      turretPlatingGold: Math.round(eventBreakdown.turretPlatingGold),
      epicMonsterGold: Math.round(eventBreakdown.epicMonsterGold),
      events: Array.isArray(eventRecord?.entries) ? eventRecord.entries : [],
    },
  };
}

/** 关闭 `estimatedTotalGold` 的旧公式兼容值（未含任何增量），用于对照与老测试。 */
export function legacyBaseGold(player, gameTime, config = ECONOMY_ESTIMATE_CONFIG) {
  return baseGold(player, gameTime, '', config).rounded;
}
