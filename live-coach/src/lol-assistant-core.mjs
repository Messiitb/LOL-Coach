/**
 * 内嵌适配自 wdzx-hub/lol-assistant-app（main b7a1db2，package.json 声明 MIT）：
 *   - 玩家评价：KDA 与胜率各占 50% -> 数据不足 / 菜鸡 / 本地人 / 大神 / 小代
 *   - 对局建议：按游戏时间、装备参考差值、阵亡差与敌方伤害类型给打团/出装提示
 *   - 选手检索与 Mock 数据形状也沿用原项目的思路，改为使用 LOL Coach 的本地中文英雄资料。
 * 本文件是纯函数，不读客户端、不发网络请求。对局里的“经济”用 LOL Coach 已经采用的
 * 装备参考值合计（不是官方经济差），和原项目的 approxGold 一样只做规则输入。
 */

export const LOL_ASSISTANT_INFO = {
  repo: 'https://github.com/wdzx-hub/lol-assistant-app',
  commit: 'b7a1db21ce518b9b13a4999f1b2f88d041003682',
  license: 'MIT（原项目 package.json 声明）',
  adapted: '选人分析、对局分析、GameAdapter 适配表',
};

export const POSITION_ORDER = ['top', 'jungle', 'middle', 'bottom', 'utility'];
export const POSITION_LABEL = {
  top: '上单', jungle: '打野', middle: '中单', bottom: '下路', utility: '辅助',
};

export function normalizePosition(value) {
  const s = String(value ?? '').trim().toLowerCase();
  if (s === 'top') return 'top';
  if (s === 'jungle') return 'jungle';
  if (s === 'mid' || s === 'middle') return 'middle';
  if (s === 'bot' || s === 'bottom' || s === 'adc') return 'bottom';
  if (s === 'sup' || s === 'support' || s === 'utility') return 'utility';
  return '';
}

export function positionLabel(value) {
  const p = normalizePosition(value);
  return p ? POSITION_LABEL[p] : '未知位置';
}

function championOf(ctx, id) {
  const c = ctx?.champsById?.get(String(id ?? '')) ?? null;
  return c ?? null;
}

/** 该英雄的本地资料 + 图标；没有资料时用安全占位，不编造英雄名。 */
export function championRef(ctx, id) {
  const c = championOf(ctx, id);
  return {
    championId: c ? String(c.id) : String(id ?? ''),
    championName: c?.name ?? '未知英雄',
    championIcon: c ? `/assets/icons/${c.id}.png` : '',
    apiId: c?.apiId ?? '',
    roles: Array.isArray(c?.roles) ? c.roles : [],
  };
}

/** 与上游 evaluator 同阈值。KDA 以 8.0 为满分，与胜率各占 50%。 */
export function evaluatePlayer(stats) {
  const wins = Number(stats?.wins) || 0;
  const losses = Number(stats?.losses) || 0;
  const played = wins + losses;
  if (played < 3) {
    return { label: '数据不足', tier: 'unknown', score: 0, reason: '近期对局过少，暂无法评价' };
  }
  const winRate = Number(stats.winRate) || 0;
  const kda = Number(stats.kda) || 0;
  const score = Math.round(Math.min((kda / 8) * 100, 100) * 0.5 + winRate * 0.5);
  if (score > 90) return { label: '小代', tier: 'booster', score, reason: `综合${score}（KDA ${kda} + 胜率 ${winRate}%），疑似代练或小号` };
  if (score >= 65) return { label: '大神', tier: 'expert', score, reason: `综合${score}（KDA ${kda} + 胜率 ${winRate}%）` };
  if (score >= 50) return { label: '本地人', tier: 'local', score, reason: `综合${score}（KDA ${kda} + 胜率 ${winRate}%）` };
  return { label: '菜鸡', tier: 'noob', score, reason: `综合${score}（KDA ${kda} + 胜率 ${winRate}%），表现偏低` };
}

/** 与上游 parsePlayerStats 同统计口径；英雄名用本地 173 英雄中文资料表。 */
export function parsePlayerStats(raw, puuid, ctx) {
  const games = Array.isArray(raw?.games?.games) ? raw.games.games : [];
  const total = Number(raw?.games?.gameCount) || 0;
  const stats = {
    totalGames: total, recentGames: 0, wins: 0, losses: 0, kills: 0, deaths: 0, assists: 0,
    kda: 0, winRate: 0, topChampion: 0, topChampionName: '暂无', championCount: {}, laneCount: {}, games: [],
  };
  for (const g of games) {
    if (!g || typeof g !== 'object') continue;
    let pid = null;
    for (const ident of g.participantIdentities || []) {
      if (ident?.player?.puuid === puuid) { pid = ident.participantId; break; }
    }
    if (pid == null) continue;
    for (const part of g.participants || []) {
      if (part.participantId !== pid) continue;
      const s = part.stats || {};
      const championId = String(part.championId || 0);
      const lane = (part.timeline && part.timeline.lane) || '';
      const win = Boolean(s.win);
      const kills = Number(s.kills) || 0, deaths = Number(s.deaths) || 0, assists = Number(s.assists) || 0;
      stats.recentGames += 1;
      if (win) stats.wins += 1; else stats.losses += 1;
      stats.kills += kills; stats.deaths += deaths; stats.assists += assists;
      stats.championCount[championId] = (stats.championCount[championId] || 0) + 1;
      stats.laneCount[lane] = (stats.laneCount[lane] || 0) + 1;
      stats.games.push({
        championId, championName: championOf(ctx, championId)?.name ?? '未知英雄',
        championIcon: championOf(ctx, championId) ? `/assets/icons/${championId}.png` : '',
        win, kills, deaths, assists, lane,
        gameCreation: Number(g.gameCreation) || 0, gameDuration: Number(g.gameDuration) || 0, queueId: Number(g.queueId) || 0,
      });
      break;
    }
  }
  const played = stats.wins + stats.losses;
  if (played > 0) stats.winRate = Math.round((stats.wins / played) * 1000) / 10;
  stats.kda = stats.deaths > 0
    ? Math.round(((stats.kills + stats.assists) / stats.deaths) * 100) / 100
    : Math.round((stats.kills + stats.assists) * 100) / 100;
  const ids = Object.keys(stats.championCount);
  if (ids.length) {
    stats.topChampion = Number(ids.reduce((a, b) => (stats.championCount[a] >= stats.championCount[b] ? a : b)));
    stats.topChampionName = championOf(ctx, stats.topChampion)?.name ?? '未知英雄';
  }
  return stats;
}

function aggregateMockGames(games, totalGames, ctx) {
  const stats = {
    totalGames, recentGames: games.length, wins: 0, losses: 0, kills: 0, deaths: 0, assists: 0,
    kda: 0, winRate: 0, topChampion: 0, topChampionName: '暂无', championCount: {}, laneCount: {}, games,
  };
  for (const g of games) {
    if (g.win) stats.wins += 1; else stats.losses += 1;
    stats.kills += g.kills; stats.deaths += g.deaths; stats.assists += g.assists;
    stats.championCount[g.championId] = (stats.championCount[g.championId] || 0) + 1;
    stats.laneCount[g.lane || ''] = (stats.laneCount[g.lane || ''] || 0) + 1;
  }
  const played = stats.wins + stats.losses;
  stats.winRate = played ? Math.round((stats.wins / played) * 1000) / 10 : 0;
  stats.kda = stats.deaths > 0 ? Math.round(((stats.kills + stats.assists) / stats.deaths) * 100) / 100 : stats.kills + stats.assists;
  const ids = Object.keys(stats.championCount);
  if (ids.length) {
    stats.topChampion = Number(ids.reduce((a, b) => (stats.championCount[a] >= stats.championCount[b] ? a : b)));
    stats.topChampionName = championOf(ctx, stats.topChampion)?.name ?? '未知英雄';
  }
  return stats;
}

function mockHistory(winRate, kda, totalGames, championId, ctx) {
  const recent = Math.min(totalGames, 10);
  const wins = Math.max(0, Math.min(recent, Math.round(recent * winRate / 100)));
  const games = [];
  for (let i = 0; i < recent; i += 1) {
    const deaths = 2 + (i % 7);
    const kills = Math.max(0, Math.round(kda * deaths * 0.55) + (i % 3 === 0 ? 1 : 0));
    const assists = Math.max(0, Math.round(kda * deaths * 0.45));
    const c = championOf(ctx, championId);
    games.push({
      championId: String(championId), championName: c?.name ?? '未知英雄', championIcon: c ? `/assets/icons/${championId}.png` : '',
      win: i < wins, kills, deaths, assists, lane: '', gameCreation: 0, gameDuration: 0, queueId: 420,
    });
  }
  return aggregateMockGames(games, totalGames, ctx);
}

const MOCK_PLAYERS = [
  ['我 · 稳健补刀', 130, 58, 2.9, 820, 222, 'bottom'],
  ['上单稳住别送', 88, 52, 2.2, 640, 114, 'top'],
  ['野区节奏', 30, 71, 4.2, 96, 64, 'jungle'],
  ['中路杀神', 200, 48, 1.9, 2100, 103, 'middle'],
  ['辅助跟得上', 95, 50, 2.1, 700, 412, 'utility'],
  ['对面稳健哥', 120, 54, 2.5, 900, 24, 'top'],
  ['对面打野爸爸', 25, 68, 3.8, 70, 5, 'jungle'],
  ['对面混子', 150, 47, 1.7, 1500, 238, 'middle'],
  ['对面菜鸟', 10, 30, 0.9, 30, 145, 'bottom'],
  ['对面辅助玩家', 95, 50, 2.1, 700, 89, 'utility'],
];

function makeScoutPlayer(row, cellId, side, ctx) {
  const [name, level, winRate, kda, totalGames, championId, position] = row;
  const history = mockHistory(winRate, kda, totalGames, championId, ctx);
  return {
    cellId, side, isLocal: side === 'myTeam' && cellId === 0,
    ...championRef(ctx, championId),
    assignedPosition: position, positionLabel: positionLabel(position),
    name, level, hidden: false, hasHistory: true,
    history, rating: evaluatePlayer(history), topChampionName: history.topChampionName,
  };
}

/** 没有可读选人时用的固定 Mock；只用于看版式，不参与真实对局判断。 */
export function buildMockScout(ctx) {
  return {
    source: 'mock', active: false, available: true,
    phase: 'mock', phaseLabel: '示例选人',
    message: '当前没有读到客户端选人，以下为固定的 Mock 示例；进入选人阶段后会自动替换为 LCU 只读数据。',
    myTeam: MOCK_PLAYERS.slice(0, 5).map((row, i) => makeScoutPlayer(row, i, 'myTeam', ctx)),
    theirTeam: MOCK_PLAYERS.slice(5).map((row, i) => makeScoutPlayer(row, i, 'theirTeam', ctx)),
    updatedAt: 0,
  };
}

/** 页面顶部只拿汇总数字；不让“已评价人数”被隐藏/数据不足的玩家污染。 */
export function summarizeScout(scout) {
  const summarize = list => {
    const known = (list || []).filter(p => p.rating && ['expert', 'booster', 'local', 'noob'].includes(p.rating.tier));
    return {
      count: (list || []).length, known: known.length,
      averageScore: known.length ? Math.round(known.reduce((s, p) => s + p.rating.score, 0) / known.length) : null,
      hidden: (list || []).filter(p => p.hidden).length,
      noData: (list || []).filter(p => !p.hidden && (!p.rating || p.rating.tier === 'unknown')).length,
    };
  };
  return { myTeam: summarize(scout?.myTeam), theirTeam: summarize(scout?.theirTeam) };
}

// 按英雄职业粗分 AP/AD。项目原有 CHAMP_TYPE 全表用英文名；这里改挂到本地中文资料上，
// 不在表里的新英雄退回职业标签；只是出装方向的启发式，不是伤害占比模型。
export function damageTypeOf(champion) {
  const roles = Array.isArray(champion?.roles) ? champion.roles : [];
  return roles.includes('法师') ? 'AP' : 'AD';
}

function normalizeTeam(team, fallback = '') {
  return {
    kills: Number(team?.kills) || 0, deaths: Number(team?.deaths) || 0, assists: Number(team?.assists) || 0,
    gold: Number(team?.gold) || 0, avgLevel: Number(team?.avgLevel) || 0,
    champions: Array.isArray(team?.champions) ? team.champions : [],
    fallback,
  };
}

/** 适配原 advice.analyzeGame 的规则骨架；入参是已整理好的双方队伍摘要。 */
export function analyzeLiveGame({ gameTime = 0, myTeam, theirTeam, enemyItems = [], source = 'game' } = {}) {
  if (!myTeam || !theirTeam) return { available: false, reason: '未获取到对局数据' };
  const mine = normalizeTeam(myTeam), theirs = normalizeTeam(theirTeam);
  const gt = Math.max(0, Number(gameTime) || 0);
  const goldDiff = mine.gold - theirs.gold;
  const killDiff = mine.kills - theirs.kills;
  const teamfight = [];
  if (gt < 10 * 60) teamfight.push('对线期：优先补刀发育，别急着打团。');
  if (goldDiff >= 3000) teamfight.push('装备参考值领先，可抱团推进 / 控小龙与先锋，主动开团扩大优势。');
  else if (goldDiff <= -3000) teamfight.push('装备参考值落后，避免正面团，清线发育、抓单，等对方失误。');
  else if (Math.abs(goldDiff) <= 1500) teamfight.push('均势局：优先做视野、控小龙，抓对方落单再打。');
  else teamfight.push('小优 / 小劣：以资源交换为主，别打无把握的团。');
  if (mine.deaths > theirs.deaths + 5) teamfight.push('我方阵亡偏多，稳住节奏，避免频繁开团。');

  const ap = theirs.champions.filter(c => damageTypeOf(c) === 'AP').length;
  const ad = theirs.champions.filter(c => damageTypeOf(c) === 'AD').length;
  const build = [];
  if (ap >= 3) build.push('对方法术输出多，建议补魔抗（自然之力 / 女妖面纱 / 水银鞋）。');
  else if (ad >= 3) build.push('对方物理输出多，建议补护甲（荆棘之甲 / 亡者的板甲 / 护甲鞋）。');
  else build.push('对方伤害均衡，按对线英雄补对应抗性装。');
  if (mine.deaths >= 6 && goldDiff < 0) build.push('阵亡较多，优先补生存 / 保命装。');
  if (goldDiff > 0) build.push('顺风可继续出核心输出装，快速成型滚雪球。');

  return {
    available: true, source, gameTime: Math.round(gt),
    myTeam: mine, theirTeam: theirs,
    goldDiff, killDiff,
    teamfightAdvice: teamfight, buildAdvice: build,
    enemyItems: Array.isArray(enemyItems) ? enemyItems : [],
    damageCounts: { enemyAP: ap, enemyAD: ad },
    note: '装备参考差值 = 双方可见装备按本地资料价格的合计之差，不是官方经济差；建议是规则启发式，不是胜率预测。',
  };
}

function teamFromSnapshot(players, gold, ctx) {
  const list = players.filter(Boolean);
  const sum = fn => list.reduce((s, p) => s + (Number(p.scores?.[fn]) || 0), 0);
  const champions = list.map(p => {
    const c = championOf(ctx, p.championId);
    return { championId: String(p.championId ?? c?.id ?? ''), championName: c?.name ?? p.name ?? '未知英雄', roles: c?.roles ?? [] };
  });
  return {
    kills: sum('kills'), deaths: sum('deaths'), assists: sum('assists'),
    gold: Number.isFinite(Number(gold)) ? Number(gold) : list.reduce((s, p) => s + (p.items || []).reduce((a, it) => a + (Number(it.gold) || 0) * (Number(it.count) || 1), 0), 0),
    avgLevel: list.length ? Math.round((list.reduce((s, p) => s + (Number(p.level) || 0), 0) / list.length) * 10) / 10 : 0,
    champions,
  };
}

/** 从 /api/state 的公开状态生成对局分析；没有对局则返回 null。 */
export function buildLiveAnalysisFromState(state, ctx) {
  const snap = state?.snapshot;
  if (!snap || !snap.own) return null;
  const myPlayers = [snap.own, ...(snap.allies || [])].filter(Boolean);
  const theirPlayers = Array.isArray(snap.enemies) ? snap.enemies.filter(Boolean) : [];
  if (theirPlayers.length < 2) return null;
  const econ = state.assistant?.economy || {};
  const items = [];
  for (const en of theirPlayers) {
    for (const it of en.items || []) {
      if ((Number(it.gold) || 0) < 2500) continue;
      items.push({ name: it.name || '未知装备', championName: en.name || '未知英雄', gold: Number(it.gold) || 0 });
    }
  }
  const seen = new Set();
  const enemyItems = items.sort((a, b) => b.gold - a.gold).filter(x => (seen.has(x.name) ? false : (seen.add(x.name), true))).slice(0, 4);
  return analyzeLiveGame({
    gameTime: Number(snap.gameTime) || 0,
    myTeam: teamFromSnapshot(myPlayers, econ.allyTotal, ctx),
    theirTeam: teamFromSnapshot(theirPlayers, econ.enemyTotal, ctx),
    enemyItems,
    source: state.mode === 'demo' ? 'demo' : 'game',
  });
}

const MOCK_LIVE = {
  gameTime: 18 * 60 + 42,
  myTeam: { kills: 14, deaths: 8, assists: 20, gold: 17100, avgLevel: 11.4, champions: [222, 412, 64, 103, 114] },
  theirTeam: { kills: 11, deaths: 12, assists: 15, gold: 16000, avgLevel: 11.0, champions: [24, 5, 238, 145, 89] },
};

export function buildMockLive(ctx) {
  const champs = ids => ids.map(id => ({ ...championRef(ctx, id), roles: championOf(ctx, id)?.roles ?? [] }));
  return analyzeLiveGame({
    ...MOCK_LIVE,
    myTeam: { ...MOCK_LIVE.myTeam, champions: champs(MOCK_LIVE.myTeam.champions) },
    theirTeam: { ...MOCK_LIVE.theirTeam, champions: champs(MOCK_LIVE.theirTeam.champions) },
    enemyItems: [
      { name: '中娅沙漏', championName: '劫', gold: 2600 },
      { name: '兰顿之兆', championName: '贾克斯', gold: 2700 },
      { name: '深渊面具', championName: '蕾欧娜', gold: 2500 },
    ],
    source: 'mock',
  });
}
