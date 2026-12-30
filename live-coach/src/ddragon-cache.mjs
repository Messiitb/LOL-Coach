/**
 * Riot Data Dragon 基础属性缓存（版本号 + 装备/英雄数值）。
 * 仅用于「敌方护甲估算」所需的基础护甲与装备护甲值，按补丁版本落盘到
 * <dataDir>/ddragon/<版本>/{champion,item}.zh_CN.json，固定版本的数据视为不可变（TTL 7 天兜底）。
 * 拉取失败时沿用旧文件；没有旧文件时返回空表，调用方会自动退回静态装备描述解析或跳过护甲估值。
 */
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';

const CDN = 'https://ddragon.leagueoflegends.com/cdn';
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const VERSION_RE = /^[A-Za-z0-9._-]{1,24}$/;
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const strList = (v) => (Array.isArray(v) ? v.map(String) : []);

async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; }
}

async function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, JSON.stringify(value), 'utf8');
  await rename(tmp, file);
}

export function createDdragonCache({
  dataDir,
  fetchImpl,
  ttlMs = DEFAULT_TTL_MS,
  timeoutMs = 8000,
  log = () => {},
  now = () => Date.now(),
} = {}) {
  const mem = new Map();
  const pending = new Map();
  const doFetch = fetchImpl || globalThis.fetch;

  async function fetchJson(url) {
    if (typeof doFetch !== 'function') throw new Error('当前运行环境没有 fetch');
    const res = await doFetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 LeagueLocalAssistant' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined,
    });
    if (!res || !res.ok) throw new Error('Data Dragon 暂不可用（' + (res?.status ?? 0) + '）');
    return res.json();
  }

  async function loadVersion(version) {
    const dir = join(dataDir, 'ddragon', version);
    const champFile = join(dir, 'champion.zh_CN.json');
    const itemFile = join(dir, 'item.zh_CN.json');
    const [cachedC, cachedI] = await Promise.all([readJson(champFile), readJson(itemFile)]);
    const fresh = (x) => x && x.payload && now() - num(x.fetchedAt) < ttlMs;

    let champions = cachedC?.payload ? cachedC.payload : null;
    let items = cachedI?.payload ? cachedI.payload : null;
    let complete = fresh(cachedC) && fresh(cachedI);

    if (!fresh(cachedC)) {
      try {
        const raw = await fetchJson(`${CDN}/${version}/data/zh_CN/champion.json`);
        const map = {};
        for (const [apiId, c] of Object.entries(raw?.data ?? {})) {
          const key = String(c?.key ?? '').trim();
          if (!key) continue;
          const st = c?.stats ?? {};
          map[key] = {
            id: key, apiId, name: String(c?.name ?? apiId),
            armor: num(st.armor), armorPerLevel: num(st.armorperlevel),
            magicResist: num(st.magicresistance), mrPerLevel: num(st.magicresistanceperlevel),
          };
        }
        if (Object.keys(map).length) {
          champions = map;
          await mkdir(dir, { recursive: true });
          await writeJsonAtomic(champFile, { version, fetchedAt: now(), payload: map });
          complete = true;
        }
      } catch (err) {
        log(`ddragon champions fetch failed (${version}): ${err?.message || err}`);
      }
    }

    if (!fresh(cachedI)) {
      try {
        const raw = await fetchJson(`${CDN}/${version}/data/zh_CN/item.json`);
        const map = {};
        for (const [id, it] of Object.entries(raw?.data ?? {})) {
          map[String(id)] = {
            id: String(id), name: String(it?.name ?? ''),
            gold: num(it?.gold?.total),
            tags: Array.isArray(it?.tags) ? it.tags.map(String) : [],
            stats: it?.stats && typeof it.stats === 'object' ? it.stats : {},
            from: strList(it?.from), into: strList(it?.into),
            purchasable: Boolean(it?.gold?.purchasable),
            description: String(it?.description ?? ''),
          };
        }
        if (Object.keys(map).length) {
          items = map;
          await mkdir(dir, { recursive: true });
          await writeJsonAtomic(itemFile, { version, fetchedAt: now(), payload: map });
          complete = true;
        }
      } catch (err) {
        log(`ddragon items fetch failed (${version}): ${err?.message || err}`);
      }
    }

    return { version, champions: champions || {}, items: items || {}, complete: Boolean(complete && champions && items) };
  }

  return {
    /** 预取某个补丁版本的英雄/装备基础属性（失败会退回旧文件或空表，不会抛出）。 */
    async prepare(version) {
      const v = String(version ?? '').trim();
      if (!VERSION_RE.test(v) || !dataDir) return { version: v, champions: {}, items: {}, complete: false };
      const hit = mem.get(v);
      if (hit && hit.complete) return hit;
      if (pending.has(v)) return pending.get(v);
      const task = loadVersion(v)
        .then(val => { if (val.complete) mem.set(v, val); else if (!hit) mem.set(v, { ...val, complete: false }); return val; })
        .finally(() => { pending.delete(v); });
      pending.set(v, task);
      return task;
    },
    clearMemory() { mem.clear(); },
  };
}
