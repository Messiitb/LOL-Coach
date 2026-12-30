/**
 * 把队友近期战绩服务接到本机服务上。
 * 数据源选择（环境变量，均只在内存中，不写日志）：
 * - LIVE_COACH_BP_PROVIDER=auto（默认）| riot | lcu | mock | off
 *   auto：设置了 LIVE_COACH_RIOT_API_KEY 时用 Riot 官方 API，否则回退到 LCU 本机只读接口（页脚会有风险说明）。
 * - LIVE_COACH_RIOT_API_KEY：用户自己的 Riot API Key，仅保存在进程内存，不落盘、不写日志、不下发。
 * - LIVE_COACH_RIOT_ROUTING（默认 asia）/ LIVE_COACH_RIOT_PLATFORM（可选，默认按 routing 推断）。
 * - LIVE_COACH_BP_ALLIES_PERSIST=1：可选的小文件缓存（只有 HMAC 哈希键与聚合展示值；键盐每次启动随机，文件本身也只在本机数据目录）。
 */
import { join } from 'node:path';
import { AlliesCache } from './cache.mjs';
import { BpAlliesService } from './service.mjs';
import { LcuHistoryProvider, MockProvider, RiotApiProvider, UpstreamError } from './providers.mjs';

export function createAlliesProvider(opts = {}) {
  const mode = String(opts.mode ?? 'auto').toLowerCase();
  const apiKey = String(opts.apiKey ?? '');
  if (mode === 'off' || mode === 'none') return null;
  if (mode === 'mock') return new MockProvider({});
  if (mode === 'riot') return apiKey ? new RiotApiProvider({ apiKey, routing: opts.routing, platform: opts.platform }) : null;
  if (mode === 'lcu') return new LcuHistoryProvider({ getJson: opts.getJson, championName: opts.championName });
  if (apiKey) return new RiotApiProvider({ apiKey, routing: opts.routing, platform: opts.platform });
  return new LcuHistoryProvider({ getJson: opts.getJson, championName: opts.championName });
}

/** LCU 只读 GET 的错误归一化（不记录路径中的 PUUID、不记录认证信息）。 */
export function createLcuGetJson(lcu) {
  return async (path) => {
    if (!lcu || typeof lcu.request !== 'function') throw new UpstreamError('SOURCE_UNAVAILABLE');
    let res = await lcu.request(path);
    if (!res.ok && res.status === 401) {
      // 凭据轮换：强制重新发现一次再重试，避免把 401 误判为权限不足
      try {
        if (typeof lcu.invalidate === 'function') lcu.invalidate();
        if (typeof lcu.ensureCreds === 'function' && await lcu.ensureCreds()) res = await lcu.request(path);
      } catch { /* 保持原始失败结果 */ }
    }
    if (res.ok) return res.data;
    if (res.status === 401 || res.status === 403) throw new UpstreamError('UPSTREAM_FORBIDDEN', { httpStatus: res.status });
    if (res.status === 404) throw new UpstreamError('UPSTREAM_NOT_FOUND', { httpStatus: res.status });
    if (res.status === 429) throw new UpstreamError('UPSTREAM_RATE_LIMITED', { httpStatus: 429 });
    if (res.status === 0) throw new UpstreamError('UPSTREAM_TIMEOUT');
    throw new UpstreamError('UPSTREAM_ERROR', { httpStatus: res.status || null });
  };
}

export function createServerBpAllies(opts = {}) {
  const env = opts.env || process.env;
  const lcu = opts.lcu || null;
  const lolClient = opts.lolClient || null;
  const provider = opts.provider !== undefined ? opts.provider : createAlliesProvider({
    mode: env.LIVE_COACH_BP_PROVIDER,
    apiKey: env.LIVE_COACH_RIOT_API_KEY,
    routing: env.LIVE_COACH_RIOT_ROUTING || 'asia',
    platform: env.LIVE_COACH_RIOT_PLATFORM || '',
    getJson: createLcuGetJson(lcu),
    championName: id => {
      try { return lcu?.ctx?.champsById?.get(String(id))?.name || ''; } catch { return ''; }
    },
  });
  const persist = env.LIVE_COACH_BP_ALLIES_PERSIST === '1' && opts.dataDir;
  const cache = new AlliesCache({
    ...(opts.cache || {}),
    filePath: persist ? join(opts.dataDir, 'bp-allies-cache.json') : null,
  });
  const service = new BpAlliesService({
    ...(opts.service || {}),
    provider,
    cache,
    snapshot: opts.snapshot || (() => ({
      bp: lcu?.lastState ?? null,
      identity: lcu?.bpIdentity ?? null,
      profileName: lolClient?.profile?.name ?? null,
    })),
    accountKey: opts.accountKey || (() => {
      const p = lolClient?.profile;
      const s = lolClient?.lastState?.summoner;
      return p?.puuid || s?.puuid || p?.name || s?.name || null;
    }),
    logger: opts.log || null,
  });
  return { service, provider, cache };
}
