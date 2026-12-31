/**
 * OP.GG 出装数据缓存层。
 * 直接调用 OP.GG 公开的 champion 接口（与 src/clean/core/opgg.cjs 同一数据源与归一化口径），
 * 落盘到 <dataDir>/opgg/<版本>/<region>_<tier>/<championId>_<role>.json。
 * 读取时优先取「最新抓取」的版本目录；24h TTL 过期或版本变化后会重新拉取；
 * 拉取失败时沿用旧缓存（stale=true 并在结果里带 error），没有旧缓存才报错。
 * 只做只读 GET，不修改 OP.GG 服务端数据，也不在缓存里保存任何玩家身份信息。
 */
import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { normalizeBuild } = require('./clean/core/opgg.cjs');

export const OPGG_HOST = 'https://lol-api-champion.op.gg';
export const ROLE_TO_POSITION = Object.freeze({ top: 'TOP', jungle: 'JUNGLE', mid: 'MID', adc: 'ADC', support: 'SUPPORT' });
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const VERSION_RE = /^[A-Za-z0-9._-]{1,24}$/;

function validEntry(entry) {
  return Boolean(entry && entry.build && Array.isArray(entry.build.core) && entry.build.core.length > 0
    && Array.isArray(entry.build.last) && Number.isFinite(entry.fetchedAt));
}

export function createOpggCache({
  dataDir,
  fetchImpl,
  ttlMs = DEFAULT_TTL_MS,
  timeoutMs = 8000,
  region = 'global',
  tier = 'emerald_plus',
  log = () => {},
  now = () => Date.now(),
} = {}) {
  const baseDir = dataDir ? join(dataDir, 'opgg') : '';
  const dirRegion = /^[a-z_]+$/.test(String(region)) ? region : 'global';
  const dirTier = /^[a-z_]+$/.test(String(tier)) ? tier : 'emerald_plus';
  const mem = new Map();
  const pending = new Map();

  const doFetch = fetchImpl || globalThis.fetch;
  async function fetchJson(url) {
    if (typeof doFetch !== 'function') throw new Error('当前运行环境没有 fetch');
    const res = await doFetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 LeagueLocalAssistant' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
    });
    if (!res || !res.ok) throw new Error('OP.GG 暂不可用（' + (res?.status ?? 0) + '）');
    return res.json();
  }

  async function readDisk(championId, role) {
    if (!baseDir) return null;
    let dirs = [];
    try {
      dirs = (await readdir(baseDir, { withFileTypes: true }))
        .filter(d => d.isDirectory() && VERSION_RE.test(d.name)).map(d => d.name);
    } catch { return null; }
    let best = null;
    for (const version of dirs) {
      const file = join(baseDir, version, `${dirRegion}_${dirTier}`, `${championId}_${role}.json`);
      try {
        const entry = JSON.parse(await readFile(file, 'utf8'));
        if (validEntry(entry) && (!best || entry.fetchedAt > best.fetchedAt)) best = entry;
      } catch { /* 损坏或旧格式缓存文件直接跳过 */ }
    }
    return best;
  }

  async function writeDisk(entry) {
    if (!baseDir) return;
    const version = VERSION_RE.test(String(entry.version || '')) ? entry.version : 'unknown';
    const dir = join(baseDir, version, `${dirRegion}_${dirTier}`);
    try {
      await mkdir(dir, { recursive: true });
      const file = join(dir, `${entry.championId}_${entry.role}.json`);
      const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      await writeFile(tmp, JSON.stringify(entry), 'utf8');
      await rename(tmp, file);
    } catch (err) { log(`opgg cache write failed: ${err?.message || err}`); }
  }

  async function load(championId, role, opts = {}) {
    const key = `${championId}:${role}`;
    const force = Boolean(opts?.force);
    let disk = null;
    const cachedMem = mem.get(key);
    if (!force) {
      if (validEntry(cachedMem)) {
        if (now() - cachedMem.fetchedAt < ttlMs) return { ok: true, ...cachedMem, source: 'cache', stale: false };
        disk = cachedMem;
      }
      if (!validEntry(disk)) {
        disk = await readDisk(championId, role);
        if (validEntry(disk)) {
          mem.set(key, disk);
          if (now() - disk.fetchedAt < ttlMs) return { ok: true, ...disk, source: 'cache', stale: false };
        }
      }
    } else {
      // force：跳过 TTL 立即联网；失败时仍沿用内存或磁盘里的旧缓存兜底
      if (validEntry(cachedMem)) disk = cachedMem;
      else {
        const d = await readDisk(championId, role);
        if (validEntry(d)) disk = d;
      }
    }
    try {
      const position = ROLE_TO_POSITION[role] || 'ADC';
      const url = `${OPGG_HOST}/api/${dirRegion}/champions/ranked/${championId}/${position}?tier=${dirTier}`;
      const payload = await fetchJson(url);
      const version = String(payload?.meta?.version ?? '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 24) || 'unknown';
      const build = normalizeBuild(payload?.data || {}, Number(championId), position, { region: dirRegion, tier: dirTier }, version);
      const entry = { fetchedAt: now(), version, region: dirRegion, tier: dirTier, championId: Number(championId), role, coreRowsFull: true, build };
      if (!validEntry(entry)) throw new Error('OP.GG 返回的数据里没有可用的出装路线');
      mem.set(key, entry);
      await writeDisk(entry);
      return { ok: true, ...entry, source: 'network', stale: false };
    } catch (err) {
      const message = err?.message || String(err);
      const stale = validEntry(disk) ? disk : (validEntry(mem.get(key)) ? mem.get(key) : null);
      if (stale) {
        log(`opgg fetch failed, using stale cache (${championId}/${role}): ${message}`);
        return { ok: true, ...stale, source: 'stale', stale: true, error: message };
      }
      log(`opgg fetch failed (${championId}/${role}): ${message}`);
      return { ok: false, error: message, championId: Number(championId), role };
    }
  }

  return {
    /** 获取某英雄某位置的 OP.GG 出装：{ok, source:'network'|'cache'|'stale', stale, error?, version, fetchedAt, build}。 */
    getBuild(championId, role = 'adc', options = {}) {
      const cid = Number(championId);
      const r = ROLE_TO_POSITION[role] ? role : 'adc';
      if (!Number.isSafeInteger(cid) || cid <= 0) return Promise.resolve({ ok: false, error: '无效的英雄', championId: cid, role: r });
      const key = `${cid}:${r}`;
      const force = Boolean(options?.force || options?.refresh);
      // force 请求不与普通预取共用普通缓存命中；若已有 force 在飞则复用同一 Promise 去重。
      const pendingKey = force ? `${key}:force` : key;
      if (pending.has(pendingKey)) return pending.get(pendingKey);
      const task = load(cid, r, { force }).finally(() => { pending.delete(pendingKey); });
      pending.set(pendingKey, task);
      return task;
    },
    /** 仅用于诊断/测试：清空进程内内存缓存（磁盘缓存保留）。 */
    clearMemory() { mem.clear(); },
    info() { return { baseDir, region: dirRegion, tier: dirTier, ttlMs, memoryEntries: mem.size, pending: pending.size }; },
  };
}
