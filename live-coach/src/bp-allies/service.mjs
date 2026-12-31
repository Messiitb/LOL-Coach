/**
 * BpAlliesService：只在 BP（champ-select）阶段工作的己方队友近期战绩只读服务。
 * - 不输出 puuid / 原始身份 / token；公共状态只含展示字段与聚合统计。
 * - 数据源可替换（provider），缓存键为 HMAC 摘要；离开 BP 或切换会话立即中止在途请求并清理会话状态。
 */
import { createHash } from 'node:crypto';
import { AlliesCache } from './cache.mjs';
import { UpstreamError, createRequestLimiter, abortError } from './providers.mjs';

const ROLE_LABELS = { TOP: '上单', JUNGLE: '打野', MIDDLE: '中单', BOTTOM: '下路', UTILITY: '辅助', UNKNOWN: '位置未知' };
const POS_TO_ROLE = { top: 'TOP', jungle: 'JUNGLE', middle: 'MIDDLE', bottom: 'BOTTOM', utility: 'UTILITY' };
const RETRYABLE_CODES = new Set(['UPSTREAM_RATE_LIMITED', 'UPSTREAM_TIMEOUT', 'UPSTREAM_ERROR']);
const UNAVAILABLE_CODES = new Set(['UPSTREAM_FORBIDDEN', 'UPSTREAM_NOT_FOUND', 'PROVIDER_NOT_CONFIGURED', 'SOURCE_UNAVAILABLE', 'ANONYMOUS_IDENTITY', 'HIDDEN_IDENTITY']);
const EMPTY_TTL_MS = 10 * 60 * 1000;
const DEFAULT_SCOPE = {
  window: 10, windowLabel: '近 10 局', queue: 'ranked_solo_duo', queueLabel: '单双排优先',
  season: 'current', seasonLabel: '当前赛季', coverage: { gamesAvailable: 0, gamesRequested: 10 },
};

function cleanName(value) {
  if (typeof value !== 'string') return null;
  // 去掉控制字符与首尾空白，限制长度；仅作展示
  const text = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
  return text || null;
}

function randomTag() {
  return createHash('sha256').update(`${process.pid}:${Date.now()}:${Math.random()}`).digest('hex').slice(0, 8);
}

export class BpAlliesService {
  constructor(opts = {}) {
    this.provider = opts.provider ?? null;
    this.cache = opts.cache ?? new AlliesCache({});
    this.snapshot = typeof opts.snapshot === 'function' ? opts.snapshot : () => null;
    this.accountKey = typeof opts.accountKey === 'function' ? opts.accountKey : () => null;
    this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
    this.refreshCooldownMs = Math.max(0, Number(opts.refreshCooldownMs) || 60000);
    this.maxConcurrent = Math.max(1, Math.min(2, Math.round(Number(opts.maxConcurrent) || 2)));
    this.backoffBaseMs = Math.max(1, Number(opts.backoffBaseMs) || 2000);
    this.backoffMaxMs = Math.max(this.backoffBaseMs, Number(opts.backoffMaxMs) || 30000);
    this.breakerThreshold = Math.max(1, Number(opts.breakerThreshold) || 3);
    this.breakerCooldownMs = Math.max(0, Number(opts.breakerCooldownMs) || 60000);
    this.limiter = opts.limiter ?? createRequestLimiter({ minIntervalMs: opts.minIntervalMs ?? 1000, maxConcurrent: this.maxConcurrent, now: this.now });
    this.logger = opts.logger ?? null;

    this._account = null;
    this._accountTag = randomTag();
    this.sessionKey = null;
    this.sessionId = null;
    this.team = null;
    this.generation = 0;
    this._per = new Map();
    this.queued = new Set();
    this.inflight = new Map();
    this._jobQueue = [];
    this.breaker = { failures: 0, openUntil: 0 };
    this._pumping = false;
    this.stats = { jobs: 0 };
  }

  // 对外：当前 BP 的双方玩家战绩公共状态（不含自己）；不在 BP 时返回 null
  state() {
    this._sync();
    if (!this.sessionKey || !this.team) return null;
    const now = this.now();
    return {
      sessionId: this.sessionId,
      selfSlot: this.team.find(a => a.isSelf)?.slot ?? null,
      provider: this._providerPublic(now),
      allies: this.team.filter(a => a.side !== 'enemy').map(a => this._publicAlly(a, now)),
      enemies: this.team.filter(a => a.side === 'enemy').map(a => this._publicAlly(a, now)),
    };
  }

  poll() {
    this._sync();
  }

  // 对外：手动刷新
  refresh(input = {}) {
    const now = this.now();
    // 手动刷新先判定，不让自动调度抢先把同一玩家标成“刷新中”
    this._sync(now, false);
    if (!this.sessionKey || !this.team) {
      return { ok: false, http: 409, error: { code: 'NOT_IN_BP', message: '当前不在英雄选择阶段。' } };
    }
    if (input == null || typeof input !== 'object' || Array.isArray(input)) {
      return { ok: false, http: 400, error: { code: 'BAD_REQUEST', message: '请求体必须是对象。' } };
    }
    const { scope, slot, sessionId } = input;
    const hasScope = scope !== undefined && scope !== null;
    const hasSlot = slot !== undefined && slot !== null;
    if (!hasScope && !hasSlot) return { ok: false, http: 400, error: { code: 'BAD_REQUEST', message: '需要 scope="visible" 或 slot。' } };
    if (hasScope && scope !== 'visible') return { ok: false, http: 400, error: { code: 'BAD_REQUEST', message: 'scope 仅支持 "visible"。' } };
    if (hasSlot && (typeof slot !== 'string' || !/^(?:slot|enemy)-\d+$/.test(slot))) return { ok: false, http: 400, error: { code: 'BAD_REQUEST', message: 'slot 格式无效。' } };
    if (hasScope && hasSlot) return { ok: false, http: 400, error: { code: 'BAD_REQUEST', message: 'scope 与 slot 只能二选一。' } };
    if (sessionId !== undefined && sessionId !== null && sessionId !== this.sessionId) {
      return { ok: false, http: 409, error: { code: 'STALE_SESSION', message: '选人会话已切换，请刷新后再试。' } };
    }
    if (!this.provider) return { ok: false, http: 503, error: { code: 'PROVIDER_NOT_CONFIGURED', message: '当前没有可用的战绩数据源。' } };

    let targets;
    if (hasSlot) {
      const found = this.team.find(a => a.slot === slot);
      if (!found) return { ok: false, http: 409, error: { code: 'STALE_SESSION', message: '该位置已不属于当前选人会话。' } };
      targets = [found];
    } else {
      targets = this.team.slice();
    }
    const accepted = [];
    const skipped = [];
    let cooldownMin = null;
    for (const ally of targets) {
      if (ally.visibility !== 'visible') {
        skipped.push({ slot: ally.slot, code: ally.visibility === 'hidden' ? 'HIDDEN_IDENTITY' : 'ANONYMOUS_IDENTITY' });
        continue;
      }
      const st = this._perState(ally.puuid);
      if (this.inflight.has(ally.puuid) || this.queued.has(ally.puuid)) {
        skipped.push({ slot: ally.slot, code: 'REFRESH_IN_FLIGHT' });
        continue;
      }
      if (st.cooldownUntil && st.cooldownUntil > now) {
        skipped.push({ slot: ally.slot, code: 'REFRESH_COOLDOWN', retryAfterMs: st.cooldownUntil - now });
        cooldownMin = cooldownMin == null ? st.cooldownUntil - now : Math.min(cooldownMin, st.cooldownUntil - now);
        continue;
      }
      if (st.forbidden) {
        skipped.push({ slot: ally.slot, code: st.lastError?.code || 'UPSTREAM_FORBIDDEN' });
        continue;
      }
      st.cooldownUntil = now + this.refreshCooldownMs;
      st.retryAt = 0;
      this._enqueue(ally, true);
      accepted.push(ally.slot);
    }
    if (!accepted.length && skipped.length && skipped.some(s => s.code === 'REFRESH_COOLDOWN')
      && skipped.every(s => s.code === 'REFRESH_COOLDOWN' || s.code === 'HIDDEN_IDENTITY' || s.code === 'ANONYMOUS_IDENTITY')) {
      return { ok: false, http: 429, retryAfterMs: cooldownMin ?? this.refreshCooldownMs, error: { code: 'REFRESH_COOLDOWN', message: '手动刷新过于频繁，请稍后再试。' } };
    }
    return { ok: true, http: 200, accepted, skipped };
  }

  /** 退出 BP / 切换账号时外部可主动清理（等同 _sync 检测到后的效果）。 */
  stop() {
    this._account = null;
    this.cache.clear();
    this._clearSession();
  }

  // ------------------------------------------------------------------
  _sync(now = this.now(), schedule = true) {
    let snap = null;
    try { snap = this.snapshot() || null; } catch { snap = null; }
    const acct = (() => { try { return this.accountKey() ?? null; } catch { return null; } })();
    if (acct !== this._account) {
      this._account = acct;
      this._accountTag = randomTag();
      this.cache.clear();
      this._clearSession();
    }
    const bp = snap?.bp;
    const identity = snap?.identity;
    // 快照不完整（LCU 轮询 / 凭据刷新窗口里 bp.active 为真但身份暂缺）时先保留上一轮会话、
    // 名单与在途请求，不闪回“正在读取对局名单”；真正的离开 BP（bp.active 为假）仍走下面的清理。
    if (bp?.active && !identity) return;
    const hasAllies = Array.isArray(identity?.allies) && identity.allies.length > 0;
    const hasEnemies = Array.isArray(identity?.enemies) && identity.enemies.length > 0;
    const active = Boolean(bp?.active && identity && (hasAllies || hasEnemies));
    if (!active) {
      if (this.sessionKey !== null) this._clearSession();
      return;
    }
    const key = String(identity.sessionKey || '');
    if (!key) { if (this.sessionKey !== null) this._clearSession(); return; }
    if (key !== this.sessionKey) {
      this._clearSession();
      this.sessionKey = key;
      this._sessionNonce = randomTag();
      this.sessionId = 'bp-' + createHash('sha256').update(`${key}|${this._account ?? 'local'}|${this._accountTag}|${this._sessionNonce}`).digest('hex').slice(0, 12);
    }
    this.team = this._buildTeam(bp, identity, snap, now);
    if (schedule) for (const ally of this.team) this._maybeSchedule(ally, now);
  }

  _buildTeam(bp, identity, snap, now) {
    const selfProfile = cleanName(snap?.profileName);
    const team = [];
    const addSide = (rawList, rawTeam, side) => {
      const byCell = new Map();
      for (const m of Array.isArray(rawTeam) ? rawTeam : []) {
        const cell = Number(m?.cellId);
        if (Number.isFinite(cell)) byCell.set(cell, m);
      }
      for (const ident of Array.isArray(rawList) ? rawList : []) {
        const cellId = Number(ident?.cellId);
        if (!Number.isFinite(cellId)) continue;
        const mt = byCell.get(cellId) || {};
        const champion = mt.champion && typeof mt.champion === 'object' ? mt.champion : null;
        const championId = Number(mt.championId || mt.intentId || champion?.id || 0) || 0;
        const position = String(ident.assignedPosition || mt.assignedPosition || '').toLowerCase();
        const role = POS_TO_ROLE[position] || 'UNKNOWN';
        const hidden = Boolean(ident.hidden);
        const rawPuuid = !hidden && typeof ident.puuid === 'string' && ident.puuid.length >= 8 && ident.puuid.length <= 128 ? ident.puuid : null;
        const isSelf = side === 'ally' && Boolean(ident.isSelf);
        let displayName = null;
        let visibility = 'anonymous';
        if (hidden) visibility = 'hidden';
        else if (rawPuuid) {
          const name = cleanName(ident.displayName) || (isSelf ? selfProfile : null);
          if (name) { displayName = name; visibility = 'visible'; } else visibility = 'anonymous';
        } else visibility = 'anonymous';
        team.push({
          slot: `${side === 'enemy' ? 'enemy' : 'slot'}-${cellId}`,
          side,
          cellId,
          puuid: visibility === 'visible' ? rawPuuid : null,
          displayName: visibility === 'visible' ? displayName : null,
          isSelf,
          role,
          roleLabel: ROLE_LABELS[role],
          championId,
          championName: String(champion?.name || ''),
          championIcon: champion?.portrait || (championId ? `/assets/icons/${championId}.png` : null),
          visibility,
          assignedPosition: position,
        });
      }
    };
    addSide(identity.allies, bp?.myTeam, 'ally');
    addSide(identity.enemies, bp?.theirTeam, 'enemy');
    return team;
  }

  _maybeSchedule(ally, now) {
    const puuid = ally.puuid;
    if (!puuid) return;
    if (!this.provider) return;
    if (this.inflight.has(puuid) || this.queued.has(puuid)) return;
    const cached = this.cache.get(puuid, now);
    if (cached.state === 'fresh') return;
    const st = this._perState(puuid);
    if (st.forbidden) return;
    if (st.retryAt && st.retryAt > now) return;
    if (this.breaker.openUntil > now) return;
    this._enqueue(ally, false);
  }

  _enqueue(ally, manual) {
    if (!this.provider || !ally.puuid) return;
    if (this.inflight.has(ally.puuid) || this.queued.has(ally.puuid)) return;
    this.queued.add(ally.puuid);
    this._jobQueue.push({
      puuid: ally.puuid, slot: ally.slot, displayName: ally.displayName, role: ally.role,
      gen: this.generation, manual: Boolean(manual), manually: Boolean(manual),
    });
    this._pump();
  }

  _pump() {
    if (this._pumping) return;
    this._pumping = true;
    try {
      while (this.inflight.size < this.maxConcurrent && this._jobQueue.length) {
        const job = this._jobQueue.shift();
        this.queued.delete(job.puuid);
        if (job.gen !== this.generation) continue;
        const controller = new AbortController();
        this.inflight.set(job.puuid, { controller, manual: job.manual });
        this.stats.jobs += 1;
        this._run(job, controller).catch(() => {}).finally(() => {
          const cur = this.inflight.get(job.puuid);
          if (cur && cur.controller === controller) this.inflight.delete(job.puuid);
          this._pump();
        });
      }
    } finally {
      this._pumping = false;
    }
  }

  async _run(job, controller) {
    const startedAt = this.now();
    try {
      const raw = await this.provider.fetchRecent(
        { puuid: job.puuid, slot: job.slot, displayName: job.displayName, role: job.role },
        { signal: controller.signal, limiter: this.limiter, now: this.now, manual: job.manual },
      );
      if (job.gen !== this.generation) return;
      if (controller.signal.aborted) return;
      if (!raw || typeof raw !== 'object') throw new UpstreamError('PARSE_FAILED');
      const hasRecent = raw.recent && typeof raw.recent === 'object';
      const games = hasRecent ? Number(raw.recent.games) : 0;
      if ((raw.recent != null && !hasRecent) || !Number.isFinite(games)) {
        throw new UpstreamError('PARSE_FAILED');
      }
      const at = this.now();
      if (!(games > 0)) {
        this.cache.setNegative(job.puuid, 'NO_DATA', { now: at, ttlMs: EMPTY_TTL_MS, meta: { scope: raw.scope, source: raw.source } });
        this._noteSuccess(job.puuid);
        return;
      }
      this.cache.set(job.puuid, { ...raw, visibility: 'visible' }, { now: at });
      this._noteSuccess(job.puuid);
    } catch (err) {
      if (job.gen !== this.generation || controller.signal.aborted) return;
      if (err?.name === 'AbortError') return;
      const code = err instanceof UpstreamError ? err.code : (typeof err?.code === 'string' && /^[A-Z_]+$/.test(err.code) ? err.code : 'UPSTREAM_ERROR');
      const retryAfterMs = err instanceof UpstreamError ? err.retryAfterMs : null;
      this._noteFailure(job.puuid, code, retryAfterMs, this.now(), startedAt);
    }
  }

  _noteSuccess(puuid) {
    const st = this._perState(puuid);
    st.failures = 0;
    st.parseFailures = 0;
    st.lastError = null;
    st.retryAt = 0;
    st.forbidden = false;
    this.breaker.failures = 0;
    this.breaker.openUntil = 0;
  }

  _noteFailure(puuid, code, retryAfterMs, now) {
    const st = this._perState(puuid);
    st.failures += 1;
    st.lastError = { code, at: now };
    if (code === 'UPSTREAM_NOT_FOUND') {
      // 5 分钟负缓存：TTL 内不自动请求；到期后允许再试一次
      this.cache.setNegative(puuid, 'UPSTREAM_NOT_FOUND', { now, ttlMs: this.cache.negativeMs });
      return;
    }
    if (code === 'UPSTREAM_FORBIDDEN' || code === 'PROVIDER_NOT_CONFIGURED' || code === 'SOURCE_UNAVAILABLE') {
      st.forbidden = true;
      if (code === 'UPSTREAM_FORBIDDEN') this._breakerFailure(now);
      return;
    }
    if (code === 'PARSE_FAILED') {
      st.parseFailures += 1;
      if (st.parseFailures >= 2) {
        st.forbidden = true;
      } else {
        st.retryAt = now + Math.min(1000, this.backoffBaseMs);
      }
      return;
    }
    if (RETRYABLE_CODES.has(code) || !Number.isFinite(Number(code))) {
      const backoff = Math.min(this.backoffMaxMs, this.backoffBaseMs * 2 ** Math.min(5, st.failures - 1));
      const delay = Math.max(backoff, retryAfterMs || 0);
      st.retryAt = now + delay;
      this._breakerFailure(now);
    } else {
      st.forbidden = true;
    }
  }

  _breakerFailure(now) {
    this.breaker.failures += 1;
    if (this.breaker.failures >= this.breakerThreshold) {
      this.breaker.openUntil = now + this.breakerCooldownMs;
      this.breaker.failures = 0;
    }
  }

  _perState(puuid) {
    let st = this._per.get(puuid);
    if (!st) {
      st = { failures: 0, parseFailures: 0, lastError: null, retryAt: 0, forbidden: false, cooldownUntil: 0 };
      this._per.set(puuid, st);
    }
    return st;
  }

  _clearSession() {
    this.generation += 1;
    for (const [, job] of this.inflight) {
      try { job.controller.abort(); } catch { /* ignore */ }
    }
    this.inflight.clear();
    this.queued.clear();
    this._jobQueue = [];
    this._per.clear();
    this.breaker.failures = 0;
    this.breaker.openUntil = 0;
    this.team = null;
    this.sessionKey = null;
    this.sessionId = null;
  }

  _sessionAborted(signal) {
    return Boolean(signal?.aborted);
  }

  _providerPublic(now) {
    const p = this.provider;
    const degraded = !p || this.breaker.openUntil > now || this.breaker.failures >= this.breakerThreshold;
    return {
      id: p?.id ?? null,
      label: p?.label ?? null,
      active: p?.id ?? null,
      configured: Boolean(p),
      degraded,
      breakerOpen: this.breaker.openUntil > now,
      riskNotice: p?.riskNotice ?? null,
    };
  }

  _baseAlly(ally) {
    return {
      slot: ally.slot,
      side: ally.side || 'ally',
      cellId: ally.cellId,
      role: ally.role,
      roleLabel: ally.roleLabel,
      championId: ally.championId,
      championName: ally.championName,
      championIcon: ally.championIcon,
      displayName: ally.displayName,
      isSelf: ally.isSelf,
    };
  }

  _publicAlly(ally, now) {
    const base = this._baseAlly(ally);
    if (ally.visibility === 'hidden') {
      return { ...base, visibility: 'hidden', status: 'hidden', recent: null, rank: null, champions: [], scope: null, source: null, fetchedAt: null, cache: null, errorCode: 'HIDDEN_IDENTITY', retryable: false };
    }
    if (ally.visibility !== 'visible' || !ally.puuid) {
      return { ...base, visibility: 'anonymous', status: 'unavailable', recent: null, rank: null, champions: [], scope: null, source: null, fetchedAt: null, cache: null, errorCode: 'ANONYMOUS_IDENTITY', retryable: false };
    }
    if (!this.provider) {
      return { ...base, visibility: 'visible', status: 'unavailable', recent: null, rank: null, champions: [], scope: null, source: null, fetchedAt: null, cache: null, errorCode: 'PROVIDER_NOT_CONFIGURED', retryable: false };
    }
    const puuid = ally.puuid;
    const cached = this.cache.get(puuid, now);
    const st = this._perState(puuid);
    const active = this.inflight.has(puuid) || this.queued.has(puuid);
    if (cached.state === 'fresh' || cached.state === 'stale') {
      const stale = cached.state === 'stale';
      if (cached.negative) {
        if (cached.code === 'NO_DATA') {
          const scope = cached.meta?.scope || DEFAULT_SCOPE;
          return {
            ...base, visibility: 'visible', status: 'empty', recent: null, rank: null, champions: [], scope,
            source: cached.meta?.source || 'cache', fetchedAt: cached.fetchedAt, cache: { hit: true, stale: false, expiresAt: cached.expiresAt },
            refreshing: active, errorCode: 'NO_DATA', retryable: false,
          };
        }
        return {
          ...base, visibility: 'visible', status: 'unavailable', recent: null, rank: null, champions: [], scope: null, source: null,
          fetchedAt: cached.fetchedAt, cache: { hit: true, stale: false, expiresAt: cached.expiresAt },
          errorCode: cached.code, retryable: false,
        };
      }
      const data = cached.value;
      const missing = data.rank ? [] : ['rank'];
      const status = data.recent && data.recent.games > 0 ? (missing.length ? 'partial' : 'ready') : 'empty';
      const item = {
        ...base, visibility: 'visible', status, recent: status === 'empty' ? null : data.recent,
        rank: data.rank, champions: data.champions || [], recentGames: Array.isArray(data.recentGames) ? data.recentGames : [], scope: data.scope,
        source: 'cache', fetchedAt: cached.fetchedAt,
        cache: { hit: true, stale, expiresAt: cached.expiresAt },
        refreshing: active,
      };
      if (missing.length) item.missing = missing;
      if (stale) {
        item.errorCode = 'CACHE_STALE';
        item.retryable = Boolean(st.lastError && RETRYABLE_CODES.has(st.lastError.code));
      }
      return item;
    }
    // 无可用缓存：给出加载 / 错误 / 不可用状态
    if (active) {
      return { ...base, visibility: 'visible', status: 'loading', recent: null, rank: null, champions: [], scope: null, source: null, fetchedAt: null, cache: null, refreshing: true };
    }
    if (st.lastError) {
      const code = st.lastError.code;
      if (UNAVAILABLE_CODES.has(code)) {
        return { ...base, visibility: 'visible', status: 'unavailable', recent: null, rank: null, champions: [], scope: null, source: null, fetchedAt: st.lastError.at ?? null, cache: null, errorCode: code, retryable: false };
      }
      if (code === 'PARSE_FAILED' && st.forbidden) {
        return { ...base, visibility: 'visible', status: 'error', recent: null, rank: null, champions: [], scope: null, source: null, fetchedAt: st.lastError.at ?? null, cache: null, errorCode: code, retryable: false };
      }
      return { ...base, visibility: 'visible', status: 'error', recent: null, rank: null, champions: [], scope: null, source: null, fetchedAt: st.lastError.at ?? null, cache: null, errorCode: code, retryable: RETRYABLE_CODES.has(code) || (code === 'PARSE_FAILED' && st.parseFailures < 2) };
    }
    if (st.forbidden) {
      return { ...base, visibility: 'visible', status: 'unavailable', recent: null, rank: null, champions: [], scope: null, source: null, fetchedAt: null, cache: null, errorCode: st.lastError?.code || 'UPSTREAM_FORBIDDEN', retryable: false };
    }
    if (this.breaker.openUntil > now) {
      return { ...base, visibility: 'visible', status: 'error', recent: null, rank: null, champions: [], scope: null, source: null, fetchedAt: st.lastError?.at ?? null, cache: null, errorCode: st.lastError?.code || 'UPSTREAM_ERROR', retryable: true };
    }
    return { ...base, visibility: 'visible', status: 'loading', recent: null, rank: null, champions: [], scope: null, source: null, fetchedAt: null, cache: null, refreshing: false };
  }
}

export function createBpAlliesService(opts = {}) {
  return new BpAlliesService(opts);
}
