/**
 * 队友近期战绩数据源适配层。
 * - RiotApiProvider：Riot 官方 REST API（match-v5 + league-v4），需要用户自己的 API Key，经环境变量注入，只存内存。
 * - LcuHistoryProvider：本机 LCU 只读接口（非公开文档接口，仅读取客户端当前可见的己方玩家；稳定性随客户端版本变化）。
 * - MockProvider：仅测试 / 手动演示用，不含任何真实账号数据。
 * 新增数据源只需实现 { id, label, riskNotice, fetchRecent({ puuid, slot, displayName, role }, { signal, limiter }) }。
 */

export const SOLO_QUEUE_ID = 420;
export const FLEX_QUEUE_ID = 440;
export const DEFAULT_WINDOW = 10;
export const WINDOW_LABEL = '近 10 局';

export const TIER_ZH = {
  IRON: '黑铁', BRONZE: '青铜', SILVER: '白银', GOLD: '黄金', PLATINUM: '铂金', EMERALD: '翡翠',
  DIAMOND: '钻石', MASTER: '大师', GRANDMASTER: '宗师', CHALLENGER: '王者',
};

const PLATFORM_BY_ROUTING = {
  na: 'na1', euw: 'euw1', eune: 'eun1', kr: 'kr', jp: 'jp1', br: 'br1', lan: 'la1', las: 'la2',
  oce: 'oc1', ru: 'ru', tr: 'tr1', sg: 'sg2', th: 'th2', tw: 'tw2', vn: 'vn2', ph: 'ph2', me: 'me1',
};

export class UpstreamError extends Error {
  constructor(code, opts = {}) {
    super(String(code || 'UPSTREAM_ERROR'));
    this.name = 'UpstreamError';
    this.code = String(code || 'UPSTREAM_ERROR');
    this.retryAfterMs = Number.isFinite(opts.retryAfterMs) && opts.retryAfterMs > 0 ? opts.retryAfterMs : null;
    this.httpStatus = Number.isFinite(opts.httpStatus) ? opts.httpStatus : null;
  }
}

export function abortError() {
  const err = new Error('aborted');
  err.name = 'AbortError';
  return err;
}

function round2(v) { return Math.round(v * 100) / 100; }
function round1(v) { return Math.round(v * 10) / 10; }

function normalizeDuration(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n > 100000 ? Math.round(n / 1000) : Math.round(n);
}

export function formatRankLabel(tier, division, leaguePoints) {
  const zh = TIER_ZH[String(tier || '').toUpperCase()] || String(tier || '').toUpperCase();
  if (!zh) return '';
  const div = String(division || '').toUpperCase();
  const lp = Number.isFinite(Number(leaguePoints)) ? Number(leaguePoints) : 0;
  const apex = ['MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(String(tier || '').toUpperCase());
  return apex || !div ? `${zh} · ${lp} LP` : `${zh} ${div} · ${lp} LP`;
}

const QUEUE_LABELS = {
  ranked_solo_duo: '单双排优先',
  ranked_flex: '灵活排位优先',
  all: '全部模式',
};

/**
 * 统计口径聚合：近 N 局、单双排(420) 优先 → 灵活(440) → 全部模式；当前赛季；
 * KDA 均值 = (K+A)/max(D,1)；最多 3 个常用英雄。重开局（时长 300 秒以下）不计入。
 * queueMode 显式传入时按指定口径取桶（Riot 数据源按请求的队列列表），否则自动选择。
 */
export function aggregateGames(games, opts = {}) {
  const windowSize = Number.isFinite(Number(opts.windowSize)) && Number(opts.windowSize) > 0 ? Math.min(50, Math.round(Number(opts.windowSize))) : DEFAULT_WINDOW;
  const list = (Array.isArray(games) ? games : []).filter(g => g && typeof g === 'object');
  const withDuration = list.filter(g => {
    const d = Number(g.durationSec);
    return !(Number.isFinite(d) && d > 0 && d < 300);
  }).map(g => ({
    win: Boolean(g.win),
    kills: Math.max(0, Number(g.kills) || 0),
    deaths: Math.max(0, Number(g.deaths) || 0),
    assists: Math.max(0, Number(g.assists) || 0),
    championId: Number(g.championId) || 0,
    championName: String(g.championName || '').slice(0, 60),
    queueId: Number(g.queueId) || 0,
    gameCreation: Number(g.gameCreation) || 0,
  })).sort((a, b) => b.gameCreation - a.gameCreation);

  const solo = withDuration.filter(g => g.queueId === SOLO_QUEUE_ID);
  const flex = withDuration.filter(g => g.queueId === FLEX_QUEUE_ID);
  let bucket; let queueKey;
  const explicit = opts.queueMode;
  if (explicit === 'solo') { bucket = solo; queueKey = 'ranked_solo_duo'; }
  else if (explicit === 'flex') { bucket = flex; queueKey = 'ranked_flex'; }
  else if (explicit === 'all') { bucket = withDuration; queueKey = 'all'; }
  else if (solo.length) { bucket = solo; queueKey = 'ranked_solo_duo'; }
  else if (flex.length) { bucket = flex; queueKey = 'ranked_flex'; }
  else { bucket = withDuration; queueKey = 'all'; }

  const chosen = bucket.slice(0, windowSize);
  const scope = {
    window: windowSize,
    windowLabel: `近 ${windowSize} 局`,
    queue: queueKey,
    queueLabel: QUEUE_LABELS[queueKey],
    season: 'current',
    seasonLabel: '当前赛季',
    coverage: {
      gamesAvailable: withDuration.length,
      gamesRequested: windowSize,
    },
  };
  if (!chosen.length) {
    return { recent: null, rank: null, champions: [], recentGames: [], scope, source: 'unknown', visibility: 'visible' };
  }
  const n = chosen.length;
  const wins = chosen.filter(g => g.win).length;
  let k = 0, d = 0, a = 0;
  const champs = new Map();
  for (const g of chosen) {
    k += g.kills; d += g.deaths; a += g.assists;
    const key = g.championId ? `c:${g.championId}` : `n:${g.championName || 'unknown'}`;
    const prev = champs.get(key) || { championId: g.championId, name: g.championName || '', games: 0, wins: 0, k: 0, d: 0, a: 0 };
    prev.games += 1; if (g.win) prev.wins += 1;
    prev.k += g.kills; prev.d += g.deaths; prev.a += g.assists;
    if (!prev.name && g.championName) prev.name = g.championName;
    champs.set(key, prev);
  }
  const champions = [...champs.values()].map(c => ({
    championId: c.championId,
    name: c.name,
    games: c.games,
    winRate: round2(c.wins / c.games),
    kda: round2((c.k + c.a) / Math.max(1, c.d)),
  })).sort((x, y) => (y.games - x.games) || (y.winRate - x.winRate) || (y.kda - x.kda) || (x.championId - y.championId)).slice(0, 3);

  return {
    recent: {
      games: n,
      wins,
      losses: n - wins,
      winRate: round2(wins / n),
      avgKills: round1(k / n),
      avgDeaths: round1(d / n),
      avgAssists: round1(a / n),
      kda: round2((k + a) / Math.max(1, d)),
    },
    rank: null,
    champions,
    recentGames: chosen.map(g => ({
      win: g.win,
      kills: g.kills,
      deaths: g.deaths,
      assists: g.assists,
      championId: g.championId,
      championName: g.championName,
    })),
    scope,
    source: 'unknown',
    visibility: 'visible',
  };
}

/** 请求限流器：并发上限 + 请求最小间隔；acquire 返回 release 函数。 */
export function createRequestLimiter(opts = {}) {
  const minIntervalMs = Math.max(0, Number(opts.minIntervalMs) || 0);
  const maxConcurrent = Math.max(1, Math.round(Number(opts.maxConcurrent) || 2));
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  let active = 0;
  let nextAt = 0;
  let timer = null;
  const queue = [];
  const pump = () => {
    while (queue.length && active < maxConcurrent) {
      const wait = nextAt - now();
      if (wait > 0) {
        if (!timer) timer = setTimeout(() => { timer = null; pump(); }, wait);
        return;
      }
      const item = queue.shift();
      if (item.signal) item.signal.removeEventListener('abort', item.onAbort);
      if (item.aborted) continue;
      active += 1;
      nextAt = now() + minIntervalMs;
      item.resolve(() => {
        active = Math.max(0, active - 1);
        pump();
      });
    }
  };
  return {
    acquire(signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(abortError());
        const item = { resolve, reject, signal: null, onAbort: null, aborted: false };
        if (signal?.addEventListener) {
          item.signal = signal;
          item.onAbort = () => {
            item.aborted = true;
            const i = queue.indexOf(item);
            if (i >= 0) queue.splice(i, 1);
            reject(abortError());
          };
          signal.addEventListener('abort', item.onAbort, { once: true });
        }
        queue.push(item);
        pump();
      });
    },
    stats() { return { active, queued: queue.length }; },
  };
}

export async function limited(limiter, signal, fn) {
  if (!limiter) {
    if (signal?.aborted) throw abortError();
    return fn();
  }
  const release = await limiter.acquire(signal);
  try { return await fn(); } finally { release(); }
}

// ---------------------------------------------------------------------------
// Riot 官方 API
// ---------------------------------------------------------------------------
export class RiotApiProvider {
  constructor(opts = {}) {
    this.id = 'riot-api';
    this.label = 'Riot 官方 API';
    this.riskNotice = null;
    this.apiKey = String(opts.apiKey || '');
    const routing = String(opts.routing || 'asia').toLowerCase();
    this.routing = routing;
    this.routingBase = `https://${routing}.api.riotgames.com`;
    const platform = String(opts.platform || PLATFORM_BY_ROUTING[routing] || '').toLowerCase();
    this.platformBase = platform ? `https://${platform}.api.riotgames.com` : '';
    this.count = Math.max(1, Math.min(20, Number(opts.count) || DEFAULT_WINDOW));
    this.timeoutMs = Math.max(1000, Number(opts.timeoutMs) || 8000);
    this.fetchImpl = typeof opts.fetchImpl === 'function' ? opts.fetchImpl : globalThis.fetch.bind(globalThis);
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  }

  async _json(url, { limiter, signal } = {}) {
    return limited(limiter, signal, async () => {
      if (signal?.aborted) throw abortError();
      const ctl = new AbortController();
      let timedOut = false;
      const onAbort = () => ctl.abort();
      if (signal?.addEventListener) signal.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => { timedOut = true; ctl.abort(); }, this.timeoutMs);
      let res;
      try {
        res = await this.fetchImpl(url, { method: 'GET', headers: { 'X-Riot-Token': this.apiKey, Accept: 'application/json' }, signal: ctl.signal });
      } catch (err) {
        if (timedOut) throw new UpstreamError('UPSTREAM_TIMEOUT');
        if (signal?.aborted || err?.name === 'AbortError') throw abortError();
        throw new UpstreamError('UPSTREAM_ERROR');
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', onAbort);
      }
      const status = Number(res?.status) || 0;
      if (status === 401 || status === 403) throw new UpstreamError('UPSTREAM_FORBIDDEN', { httpStatus: status });
      if (status === 404) throw new UpstreamError('UPSTREAM_NOT_FOUND', { httpStatus: 404 });
      if (status === 429) {
        const ra = Number(res.headers?.get?.('retry-after'));
        throw new UpstreamError('UPSTREAM_RATE_LIMITED', { httpStatus: 429, retryAfterMs: Number.isFinite(ra) && ra > 0 ? ra * 1000 : null });
      }
      if (status < 200 || status >= 300) throw new UpstreamError(status >= 500 ? 'UPSTREAM_ERROR' : 'PARSE_FAILED', { httpStatus: status });
      try { return await res.json(); } catch { throw new UpstreamError('PARSE_FAILED'); }
    });
  }

  async _rank(puuid, opts) {
    if (!this.platformBase) return null;
    const summoner = await this._json(`${this.platformBase}/lol/summoner/v4/summoners/by-puuid/${encodeURIComponent(puuid)}`, opts);
    const sid = summoner?.id ? String(summoner.id) : '';
    if (!sid) return null;
    const entries = await this._json(`${this.platformBase}/lol/league/v4/entries/by-summoner/${encodeURIComponent(sid)}`, opts);
    if (!Array.isArray(entries)) return null;
    const entry = entries.find(e => e?.queueType === 'RANKED_SOLO_5x5') || entries.find(e => e?.queueType === 'RANKED_FLEX_SR') || null;
    if (!entry || !entry.tier) return null;
    const leaguePoints = Number(entry.leaguePoints) || 0;
    const division = String(entry.rank || '');
    return {
      queue: String(entry.queueType || ''),
      tier: String(entry.tier || ''),
      division,
      leaguePoints,
      label: formatRankLabel(entry.tier, division, leaguePoints),
    };
  }

  async fetchRecent({ puuid }, { limiter, signal } = {}) {
    if (!this.apiKey) throw new UpstreamError('PROVIDER_NOT_CONFIGURED');
    if (!puuid) throw new UpstreamError('ANONYMOUS_IDENTITY');
    const count = this.count;
    const listFor = async (queue) => {
      const q = queue == null ? '' : `&queue=${queue}`;
      const url = `${this.routingBase}/lol/match/v5/matches/by-puuid/${encodeURIComponent(puuid)}/ids?type=ranked&start=0&count=${count}${q}`;
      return this._json(url, { limiter, signal });
    };
    let ids = await listFor(SOLO_QUEUE_ID);
    let queueMode = 'solo';
    if (!Array.isArray(ids)) throw new UpstreamError('PARSE_FAILED');
    if (!ids.length) {
      ids = await listFor(FLEX_QUEUE_ID);
      queueMode = 'flex';
      if (!Array.isArray(ids)) throw new UpstreamError('PARSE_FAILED');
    }
    if (!ids.length) {
      ids = await listFor(null);
      queueMode = 'all';
      if (!Array.isArray(ids)) throw new UpstreamError('PARSE_FAILED');
    }
    const picked = ids.slice(0, count);
    const games = [];
    for (const id of picked) {
      const match = await this._json(`${this.routingBase}/lol/match/v5/matches/${encodeURIComponent(String(id))}`, { limiter, signal });
      const info = match?.info;
      const parts = info?.participants;
      if (!info || !Array.isArray(parts)) throw new UpstreamError('PARSE_FAILED');
      const p = parts.find(x => x && x.puuid === puuid);
      if (!p) continue;
      games.push({
        win: Boolean(p.win),
        kills: Number(p.kills) || 0,
        deaths: Number(p.deaths) || 0,
        assists: Number(p.assists) || 0,
        championId: Number(p.championId) || 0,
        championName: String(p.championName || ''),
        queueId: Number(info.queueId) || 0,
        gameCreation: Number(info.gameCreation) || 0,
        durationSec: normalizeDuration(info.gameDuration),
      });
    }
    const agg = aggregateGames(games, { windowSize: count, queueMode });
    agg.source = 'riot-api';
    let rank = null;
    try {
      rank = await this._rank(puuid, { limiter, signal });
    } catch (err) {
      if (err instanceof UpstreamError && err.httpStatus === 401) throw new UpstreamError('UPSTREAM_FORBIDDEN', { httpStatus: 401 });
      if (err?.name === 'AbortError') throw err;
      rank = null; // 段位不可用 → partial，不影响近期战绩
    }
    agg.rank = rank;
    return agg;
  }
}

// ---------------------------------------------------------------------------
// LCU 本机只读（非公开接口）
// ---------------------------------------------------------------------------
export class LcuHistoryProvider {
  constructor(opts = {}) {
    this.id = 'lcu';
    this.label = 'LCU 本机只读';
    this.riskNotice = '玩家近期战绩来自本机客户端只读接口（非官方公开 API），稳定性随客户端版本变化；仅读取客户端当前可见的双方玩家，不含自己。';
    this.getJson = typeof opts.getJson === 'function' ? opts.getJson : null;
    this.championName = typeof opts.championName === 'function' ? opts.championName : () => '';
    this.count = Math.max(1, Math.min(20, Number(opts.count) || DEFAULT_WINDOW));
  }

  async fetchRecent({ puuid }, { signal } = {}) {
    if (!this.getJson) throw new UpstreamError('PROVIDER_NOT_CONFIGURED');
    if (!puuid) throw new UpstreamError('ANONYMOUS_IDENTITY');
    if (signal?.aborted) throw abortError();
    const path = `/lol-match-history/v1/products/lol/${encodeURIComponent(puuid)}/matches?begIndex=0&endIndex=20`;
    const data = await this.getJson(path, signal);
    if (signal?.aborted) throw abortError();
    const list = Array.isArray(data?.games) ? data.games
      : Array.isArray(data?.games?.games) ? data.games.games
        : Array.isArray(data?.gameList) ? data.gameList
          : null;
    if (!list) throw new UpstreamError('PARSE_FAILED');
    const games = [];
    for (const g of list) {
      let part = null;
      if (Array.isArray(g?.participantIdentities)) {
        const ident = g.participantIdentities.find(x => x?.player?.puuid === puuid || x?.puuid === puuid);
        if (ident && ident.participantId != null) {
          part = (g.participants || []).find(p => Number(p?.participantId) === Number(ident.participantId)) || null;
        }
      }
      if (!part) part = (g.participants || []).find(p => p?.puuid === puuid || p?.player?.puuid === puuid) || null;
      if (!part) continue;
      const st = part.stats || {};
      const championId = Number(part.championId) || 0;
      games.push({
        win: Boolean(st.win),
        kills: Number(st.kills) || 0,
        deaths: Number(st.deaths) || 0,
        assists: Number(st.assists) || 0,
        championId,
        championName: String(this.championName(championId) || part.championName || ''),
        queueId: Number(g.queueId) || 0,
        gameCreation: Number(g.gameCreation) || 0,
        durationSec: normalizeDuration(g.gameDuration ?? g.gameDurationSec),
      });
    }
    const agg = aggregateGames(games, { windowSize: this.count });
    agg.source = 'lcu';
    agg.rank = null;
    return agg;
  }
}

// ---------------------------------------------------------------------------
// Mock（仅测试 / 手动演示）
// ---------------------------------------------------------------------------
export class MockProvider {
  constructor(opts = {}) {
    this.id = 'mock';
    this.label = 'Mock 演示数据源';
    this.riskNotice = null;
    this.responses = opts.responses && typeof opts.responses === 'object' ? opts.responses : {};
    this.defaultData = opts.defaultData ?? null;
    this.delayMs = Math.max(0, Number(opts.delayMs) || 0);
  }

  async fetchRecent({ puuid, slot }) {
    if (this.delayMs) await new Promise(resolve => setTimeout(resolve, this.delayMs));
    let entry = puuid && Object.prototype.hasOwnProperty.call(this.responses, puuid) ? this.responses[puuid]
      : slot && Object.prototype.hasOwnProperty.call(this.responses, slot) ? this.responses[slot]
        : this.defaultData;
    if (typeof entry === 'function') entry = await entry({ puuid, slot });
    if (entry instanceof Error) throw entry;
    if (entry == null) throw new UpstreamError('UPSTREAM_NOT_FOUND');
    if (typeof entry === 'string') throw new UpstreamError(entry);
    return entry;
  }
}
