/**
 * 队友近期战绩缓存。
 * 键 = HMAC-SHA256(localSalt, "allies-recent:" + puuid)，内存与文件中都只有摘要；
 * 值只保留展示用聚合字段（recent/rank/champions/scope/source），不存 PUUID、显示名、token 或原始 JSON。
 */
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';

export const ALLIES_CACHE_DEFAULTS = Object.freeze({
  freshMs: 10 * 60 * 1000,
  hardMs: 24 * 60 * 60 * 1000,
  negativeMs: 5 * 60 * 1000,
  maxEntries: 64,
});

const SOURCES = new Set(['riot-api', 'lcu', 'mock']);

function clampNumber(v, fallback, min, max) {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
}

/** 仅保留展示白名单，防止调用方把身份字段带进缓存。 */
export function compactCacheValue(data) {
  if (!data || typeof data !== 'object') return null;
  const recent = data.recent && typeof data.recent === 'object' ? {
    games: Number(data.recent.games) || 0,
    wins: Number(data.recent.wins) || 0,
    losses: Number(data.recent.losses) || 0,
    winRate: Number(data.recent.winRate) || 0,
    avgKills: Number(data.recent.avgKills) || 0,
    avgDeaths: Number(data.recent.avgDeaths) || 0,
    avgAssists: Number(data.recent.avgAssists) || 0,
    kda: Number(data.recent.kda) || 0,
  } : null;
  const rank = data.rank && typeof data.rank === 'object' ? {
    queue: String(data.rank.queue || ''),
    tier: String(data.rank.tier || ''),
    division: String(data.rank.division || ''),
    leaguePoints: Number(data.rank.leaguePoints) || 0,
    label: String(data.rank.label || ''),
  } : null;
  const champions = Array.isArray(data.champions) ? data.champions.slice(0, 3).map(c => ({
    championId: Number(c?.championId) || 0,
    name: String(c?.name || ''),
    games: Number(c?.games) || 0,
    winRate: Number(c?.winRate) || 0,
    kda: Number(c?.kda) || 0,
  })) : [];
  const recentGames = Array.isArray(data.recentGames) ? data.recentGames.slice(0, 10).map(g => ({
    win: Boolean(g?.win),
    kills: Math.max(0, Number(g?.kills) || 0),
    deaths: Math.max(0, Number(g?.deaths) || 0),
    assists: Math.max(0, Number(g?.assists) || 0),
    championId: Number(g?.championId) || 0,
    championName: String(g?.championName || '').slice(0, 60),
  })) : [];
  const s = data.scope && typeof data.scope === 'object' ? data.scope : {};
  const cov = s.coverage && typeof s.coverage === 'object' ? s.coverage : {};
  const scope = {
    window: Number(s.window) || 10,
    windowLabel: String(s.windowLabel || '近 10 局'),
    queue: String(s.queue || 'ranked_solo_duo'),
    queueLabel: String(s.queueLabel || '单双排优先'),
    season: String(s.season || 'current'),
    seasonLabel: String(s.seasonLabel || '当前赛季'),
    coverage: { gamesAvailable: Number(cov.gamesAvailable) || 0, gamesRequested: Number(cov.gamesRequested) || 10 },
  };
  return {
    recent,
    rank,
    champions,
    recentGames,
    scope,
    source: SOURCES.has(data.source) ? data.source : 'unknown',
    visibility: 'visible',
  };
}

export class AlliesCache {
  constructor(opts = {}) {
    this.salt = typeof opts.salt === 'string' && opts.salt.length >= 16 ? opts.salt : randomBytes(32).toString('hex');
    this.freshMs = clampNumber(opts.freshMs, ALLIES_CACHE_DEFAULTS.freshMs, 1, 7 * 24 * 3600 * 1000);
    this.hardMs = clampNumber(opts.hardMs, ALLIES_CACHE_DEFAULTS.hardMs, this.freshMs, 7 * 24 * 3600 * 1000);
    this.negativeMs = clampNumber(opts.negativeMs, ALLIES_CACHE_DEFAULTS.negativeMs, 1, 60 * 60 * 1000);
    this.maxEntries = clampNumber(opts.maxEntries, ALLIES_CACHE_DEFAULTS.maxEntries, 1, 512);
    this.filePath = opts.filePath ? String(opts.filePath) : null;
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this.entries = new Map();
    this.hits = 0;
    this.misses = 0;
    this._writeChain = Promise.resolve();
    this.stats = { writes: 0, loads: 0 };
    this._loadFile();
  }

  key(puuid) {
    return createHmac('sha256', this.salt).update(`allies-recent:${puuid}`).digest('hex');
  }

  _digest(puuid) {
    return this.key(puuid).slice(0, 16);
  }

  /** @returns {{state:'fresh'|'stale'|'miss', negative?:boolean, code?:string, value?:object, fetchedAt?:number, expiresAt?:number}} */
  get(puuid, now = this.now()) {
    const key = this.key(puuid);
    const entry = this.entries.get(key);
    if (!entry) { this.misses += 1; return { state: 'miss' }; }
    if (entry.negative) {
      if (now <= entry.freshUntil) {
        this.hits += 1;
        return { state: 'fresh', negative: true, code: entry.code, fetchedAt: entry.fetchedAt, expiresAt: entry.freshUntil, meta: entry.meta ?? null };
      }
      this.entries.delete(key);
      this._flush();
      this.misses += 1;
      return { state: 'miss' };
    }
    if (now <= entry.freshUntil) {
      this.hits += 1;
      return { state: 'fresh', value: entry.value, fetchedAt: entry.fetchedAt, expiresAt: entry.freshUntil };
    }
    if (now <= entry.hardUntil) {
      this.hits += 1;
      return { state: 'stale', value: entry.value, fetchedAt: entry.fetchedAt, expiresAt: entry.freshUntil };
    }
    this.entries.delete(key);
    this._flush();
    this.misses += 1;
    return { state: 'miss' };
  }

  /** 只查询是否新鲜，不改变命中统计。 */
  isFresh(puuid, now = this.now()) {
    const entry = this.entries.get(this.key(puuid));
    return Boolean(entry && now <= entry.freshUntil);
  }

  set(puuid, data, opts = {}) {
    const value = compactCacheValue(data);
    if (!value) return false;
    const now = opts.now ?? this.now();
    const freshUntil = now + (opts.negative ? this.negativeMs : this.freshMs);
    const hardUntil = opts.negative ? freshUntil : now + this.hardMs;
    const key = this.key(puuid);
    this.entries.delete(key);
    this.entries.set(key, { negative: false, value, fetchedAt: now, freshUntil, hardUntil });
    this._evict();
    this._flush();
    return true;
  }

  setNegative(puuid, code, opts = {}) {
    const now = opts.now ?? this.now();
    const ttl = clampNumber(opts.ttlMs, this.negativeMs, 1, 60 * 60 * 1000);
    const meta = opts.meta && typeof opts.meta === 'object' ? compactCacheValue({ recent: null, rank: null, champions: [], scope: opts.meta.scope, source: opts.meta.source }).scope : null;
    const key = this.key(puuid);
    this.entries.delete(key);
    this.entries.set(key, { negative: true, code: String(code || 'NO_DATA'), fetchedAt: now, freshUntil: now + ttl, hardUntil: now + ttl, meta: meta ? { scope: meta, source: SOURCES.has(opts.meta?.source) ? opts.meta.source : 'unknown' } : null });
    this._evict();
    this._flush();
    return true;
  }

  _evict() {
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      this.entries.delete(oldest);
    }
  }

  clear() {
    this.entries.clear();
    this.hits = 0;
    this.misses = 0;
    this._flush();
  }

  size() { return this.entries.size; }

  // ---- 可选的摘要键小文件持久化（只写哈希键与聚合值） ----
  _loadFile() {
    if (!this.filePath || !existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8'));
      const list = Array.isArray(raw?.entries) ? raw.entries : [];
      const now = this.now();
      for (const item of list) {
        if (!item || typeof item.key !== 'string' || !/^[0-9a-f]{64}$/.test(item.key)) continue;
        if (item.negative) {
          if (Number(item.hardUntil) > now && typeof item.code === 'string') {
            this.entries.set(item.key, { negative: true, code: item.code, fetchedAt: Number(item.fetchedAt) || now, freshUntil: Number(item.freshUntil) || now, hardUntil: Number(item.hardUntil) || now, meta: item.meta && typeof item.meta === 'object' ? item.meta : null });
          }
          continue;
        }
        const value = compactCacheValue(item.value);
        if (!value) continue;
        const hardUntil = Number(item.hardUntil) || 0;
        if (hardUntil <= now) continue;
        this.entries.set(item.key, { negative: false, value, fetchedAt: Number(item.fetchedAt) || now, freshUntil: Number(item.freshUntil) || now, hardUntil });
      }
      this.stats.loads += 1;
    } catch { /* 损坏的缓存文件直接忽略 */ }
  }

  _serialize() {
    const entries = [];
    for (const [key, entry] of this.entries) {
      if (entry.negative) entries.push({ key, negative: true, code: entry.code, fetchedAt: entry.fetchedAt, freshUntil: entry.freshUntil, hardUntil: entry.hardUntil, meta: entry.meta ?? null });
      else entries.push({ key, value: entry.value, fetchedAt: entry.fetchedAt, freshUntil: entry.freshUntil, hardUntil: entry.hardUntil });
    }
    return JSON.stringify({ v: 1, entries });
  }

  _flush() {
    if (!this.filePath) return;
    const text = this._serialize();
    this._writeChain = this._writeChain.then(async () => {
      try {
        mkdirSync(dirname(this.filePath), { recursive: true });
        const temp = this.filePath + '.tmp';
        writeFileSync(temp, text, { encoding: 'utf8', mode: 0o600 });
        renameSync(temp, this.filePath);
        try { chmodSync(this.filePath, 0o600); } catch { /* Windows 上忽略 */ }
        this.stats.writes += 1;
      } catch { /* 持久化失败不影响内存缓存 */ }
    });
    return this._writeChain;
  }

  /** 等待挂起的文件写入完成（测试/退出时用）。 */
  async flush() { await this._writeChain; }
}
