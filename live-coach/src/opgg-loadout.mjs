/**
 * OP.GG 出装 → 教练推荐对象（rec）的转换与异步预取编排。
 * 与 vendor/loadout.mjs 的 buildRecommendation 输出同形（字段兼容 compactRec / 前端 / 纯文字简报），
 * 区别在于：核心路线、鞋子、起手装、符文、召唤师技能全部直接取自 OP.GG 归一化结果 build，
 * 不再经过知识驱动出装引擎（build-engine / recommendLoadout）二次改写。
 */
export const ROLE_NAMES = Object.freeze({ top: '上单', jungle: '打野', mid: '中单', adc: '下路', support: '辅助' });
export function roleKeyOf(role) {
  const key = String(role ?? '').trim().toLowerCase();
  return ROLE_NAMES[key] ? key : 'adc';
}
const LIVE_POSITION_ROLE = Object.freeze({
  TOP: 'top', JUNGLE: 'jungle', MID: 'mid', MIDDLE: 'mid',
  BOTTOM: 'adc', BOT: 'adc', ADC: 'adc', UTILITY: 'support', SUPPORT: 'support',
});
/** 官方 Live Client 位置 → 本模块角色 key；未知位置返回空字符串。 */
export function roleFromLivePosition(position) {
  return LIVE_POSITION_ROLE[String(position ?? '').trim().toUpperCase()] || '';
}
const CHAMPION_ROLE_TAGS = [['辅助', 'support'], ['射手', 'adc'], ['法师', 'mid'], ['刺客', 'mid'], ['战士', 'top'], ['坦克', 'top']];
/** 拿不到官方位置时，按英雄资料库的职业标签给出默认角色（辅助英雄优先辅助，其次射手/法师/刺客/战士/坦克）。 */
export function defaultRoleForChampion(ctx, championId) {
  const c = ctx?.champsById?.get?.(String(championId ?? ''));
  const roles = Array.isArray(c?.roles) ? c.roles : [];
  for (const role of roles) {
    const hit = CHAMPION_ROLE_TAGS.find(([tag]) => String(role).includes(tag));
    if (hit) return hit[1];
  }
  return 'adc';
}
const pct = value => `${Math.round((Number(value) || 0) * 100)}%`;
const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** 把 OP.GG 的归一化 build 组装成与 buildRecommendation 同形的 rec；缺数据返回 null。 */
export function opggRecFromEntry(entry, result, role = 'adc', buildsData = {}) {
  const c = result?.myAdc;
  const build = entry?.build;
  const roleKey = roleKeyOf(role);
  const roleLabel = ROLE_NAMES[roleKey];
  if (!c || !build || !Array.isArray(build.core) || !build.core.length) return null;
  const items = buildsData.items ?? {};
  const runeMeta = buildsData.runes ?? {};
  const trees = buildsData.trees ?? {};
  const statMeta = buildsData.statMods ?? {};
  const spellMeta = buildsData.summonerSpells ?? {};

  const itemRef = id => {
    const idStr = String(id ?? '');
    const meta = items[idStr];
    if (!meta) return null;
    return { id: idStr, name: meta.name, gold: meta.gold, description: meta.description, icon: `./assets/build-icons/items/${idStr}.png` };
  };
  const runeRef = id => {
    const meta = runeMeta[Number(id)];
    if (!meta) return null;
    return { id: Number(id), name: meta.name, description: meta.short || meta.long || '', icon: `./${meta.icon}` };
  };
  const spellRef = id => {
    const meta = spellMeta[String(id)];
    if (!meta) return null;
    return { id: String(id), name: meta.name, description: meta.description || '', icon: `./${meta.icon}` };
  };
  const rowItems = row => (Array.isArray(row?.ids) ? row.ids : []).map(itemRef).filter(Boolean);
  const staticBase = buildsData.byRole?.[roleKey]?.[c.id] ?? (roleKey === 'adc' ? buildsData.champions?.[c.id] : null);

  const coreRow = build.core[0];
  const starterRow = Array.isArray(build.starter) ? build.starter[0] ?? null : null;
  const bootRow = Array.isArray(build.boots) ? build.boots[0] ?? null : null;
  const bootItem = bootRow?.ids?.[0] ? itemRef(bootRow.ids[0]) : null;

  // 符文：OP.GG 首选页（主系 4 + 副系 2 + 碎片 3）；OP.GG 未给出时回退到本机静态快照的符文页。
  let runes;
  const rr = Array.isArray(build.runes) ? build.runes[0] ?? null : null;
  const primaryId = rr?.primaryStyleId ?? rr?.primaryPageId;
  const secondaryId = rr?.subStyleId ?? rr?.secondaryPageId;
  const perkIds = Array.isArray(rr?.selectedPerkIds) ? rr.selectedPerkIds.map(Number) : null;
  if (perkIds && perkIds.length >= 6) {
    const primaryRunes = perkIds.slice(0, 4).map(runeRef).filter(Boolean);
    const secondaryRunes = perkIds.slice(4, 6).map(runeRef).filter(Boolean);
    runes = {
      primaryTree: { id: primaryId, name: trees[primaryId]?.name ?? '', icon: `./${trees[primaryId]?.icon ?? 'assets/build-icons/runes/8000.png'}` },
      secondaryTree: { id: secondaryId, name: trees[secondaryId]?.name ?? '', icon: `./${trees[secondaryId]?.icon ?? 'assets/build-icons/runes/8000.png'}` },
      primaryRunes, secondaryRunes, keystone: primaryRunes[0] ?? null,
      shards: perkIds.slice(6, 9).map(id => ({ id: Number(id), ...(statMeta[String(id)] ?? { name: `属性碎片 ${id}`, description: '' }) })),
      source: 'opgg',
    };
  } else if (staticBase?.runes) {
    const r = staticBase.runes;
    const prim = (r.primaryRuneIds ?? []).map(runeRef).filter(Boolean);
    runes = {
      primaryTree: { id: r.primaryPageId, name: r.primaryPageName, icon: `./${trees[r.primaryPageId]?.icon ?? 'assets/build-icons/runes/8000.png'}` },
      secondaryTree: { id: r.secondaryPageId, name: r.secondaryPageName, icon: `./${trees[r.secondaryPageId]?.icon ?? 'assets/build-icons/runes/8000.png'}` },
      primaryRunes: prim, secondaryRunes: (r.secondaryRuneIds ?? []).map(runeRef).filter(Boolean), keystone: prim[0] ?? null,
      shards: (r.statModIds ?? []).map(id => ({ id: Number(id), ...(statMeta[String(id)] ?? { name: `属性碎片 ${id}`, description: '' }) })),
      source: 'static-fallback',
    };
  } else {
    runes = { primaryTree: null, secondaryTree: null, primaryRunes: [], secondaryRunes: [], keystone: null, shards: [], source: 'none' };
  }

  // 召唤师技能：OP.GG 首选组合；缺失时回退静态快照。
  const spellRow = Array.isArray(build.spells) ? build.spells[0] ?? null : null;
  const spellList = spellRow ? (spellRow.ids ?? []).map(spellRef).filter(Boolean) : [];
  const staticSpells = staticBase?.summonerSpells ?? null;
  const summonerSpells = spellList.length ? {
    list: spellList, play: num(spellRow.play), win: num(spellRow.winRate), pickRate: spellRow.pickRate ?? null, source: 'opgg',
  } : (staticSpells?.ids?.length ? {
    list: staticSpells.ids.map(spellRef).filter(Boolean), play: num(staticSpells.play), win: num(staticSpells.win), pickRate: staticSpells.pickRate ?? null, source: 'static-fallback',
  } : null);

  const coreIds = new Set((coreRow.ids ?? []).map(String));
  const followUps = (Array.isArray(build.last) ? build.last : [])
    .filter(row => row?.ids?.length && !coreIds.has(String(row.ids[0])))
    .slice(0, 3)
    .map(row => {
      const item = itemRef(row.ids[0]);
      return item ? { item, label: `OP.GG 后续装 · 选取率 ${pct(row.pickRate)}`, pickRate: num(row.pickRate), play: num(row.play), reason: '' } : null;
    }).filter(Boolean);
  const bootAlternatives = (Array.isArray(build.boots) ? build.boots.slice(1, 3) : [])
    .map(row => {
      const item = row?.ids?.[0] ? itemRef(row.ids[0]) : null;
      return item ? { item, label: `OP.GG 备选鞋 · 选取率 ${pct(row.pickRate)}`, priority: 'low', reason: `OP.GG ${roleLabel}鞋子样本 ${Math.round(num(row.play))} 场，选取率 ${pct(row.pickRate)}。`, tradeoff: '' } : null;
    }).filter(Boolean);

  const play = num(build.stats?.play);
  const tone = play >= 10000 ? 'good' : play >= 100 ? 'warn' : 'danger';
  const label = tone === 'good' ? `${roleLabel}主流样本` : tone === 'warn' ? '样本偏少' : '极小样本';
  const sample = { play, pickRate: build.stats?.pickRate ?? null, win: build.stats?.winRate ?? null, tone, label, note: tone === 'good' ? '' : `${roleLabel}位置的 OP.GG 样本量偏少，出装路线仅供参考。` };
  const cacheLabel = entry.source === 'network' ? '实时拉取' : entry.source === 'stale' ? '旧缓存（OP.GG 暂时不可用）' : '本地缓存';
  const fetchedIso = Number.isFinite(entry.fetchedAt) ? new Date(entry.fetchedAt).toISOString() : '';

  return {
    champion: c, role: roleKey, roleLabel, sample,
    generatedAt: fetchedIso, patch: entry.version ?? '', source: `OP.GG 公开接口（${entry.region || 'global'}/${entry.tier || 'emerald_plus'}）`,
    notice: `出装路线与符文来自 OP.GG（${entry.region || 'global'}/${entry.tier || 'emerald_plus'}，版本 ${entry.version || '?'}，${cacheLabel}${fetchedIso ? `，抓取于 ${fetchedIso}` : ''}）；缓存 24 小时，失败时沿用旧缓存。`,
    lowSample: tone !== 'good', warning: sample.note || undefined,
    runes, summonerSpells,
    runeTweaks: [], bootAlternatives, allySynergy: [], archetypes: [],
    build: {
      engine: 'opgg', planId: `opgg-${roleKey}`, planName: `OP.GG ${roleLabel}主流出装`,
      core: { items: rowItems(coreRow), play: num(coreRow.play), pickRate: coreRow.pickRate ?? null, missing: false },
      starter: { items: rowItems(starterRow), pickRate: starterRow?.pickRate ?? null, source: 'opgg' },
      boots: { item: bootItem, play: num(bootRow?.play), pickRate: bootRow?.pickRate ?? null, reason: bootRow ? `OP.GG ${roleLabel}鞋子首选，选取率 ${pct(bootRow.pickRate)}` : '' },
      reference: rowItems(coreRow),
      followUps,
    },
    adaptations: [],
  };
}

function entryKey(championId, role) {
  return `${Number(championId)}:${roleKeyOf(role)}`;
}

/** 同步读取已就绪的 OP.GG 出装并生成 rec；未就绪返回 null（调用方回退静态快照 buildRecommendation）。 */
export function buildOpggRecommendation(result, role, ctx) {
  const cid = Number(result?.myAdc?.id);
  if (!ctx?.opggBuilds || !Number.isSafeInteger(cid)) return null;
  const roleKey = roleKeyOf(role);
  const entry = ctx.opggBuilds.get(entryKey(cid, roleKey));
  if (!entry || entry.ok === false) return null;
  try { return opggRecFromEntry(entry, result, roleKey, ctx.builds); } catch { return null; }
}

/** 触发某英雄某位置的 OP.GG 出装预取（不阻塞；已有结果/已有进行中请求则跳过）。 */
export function kickChampionRecommendation(ctx, championId, role = 'adc') {
  const cid = Number(championId);
  if (!ctx?.opggCache || !Number.isSafeInteger(cid) || cid <= 0) return;
  if (!ctx.opggBuilds) ctx.opggBuilds = new Map();
  if (!ctx.opggPending) ctx.opggPending = new Map();
  const r = roleKeyOf(role);
  const key = entryKey(cid, r);
  if (ctx.opggBuilds.has(key) || ctx.opggPending.has(key)) return;
  const task = Promise.resolve()
    .then(() => ctx.opggCache.getBuild(cid, r))
    .then(entry => { if (entry?.ok) ctx.opggBuilds.set(key, entry); return entry || { ok: false }; })
    .catch(err => ({ ok: false, error: err?.message || String(err) }))
    .finally(() => { ctx.opggPending.delete(key); });
  ctx.opggPending.set(key, task);
}

/**
 * 购买/出售非鞋大件触发的后台 OP.GG 联网刷新：
 * - 不阻塞当前快照（本地缓存立即先出结果，0ms）；
 * - 同一 champion:role 在 minIntervalMs（默认 5 分钟）内最多强制联网刷新一次（节流 + 请求去重）；
 * - 成功后写入 ctx.opggBuilds，供下一拍快照使用；失败静默沿用现有缓存。
 */
export function refreshChampionRecommendation(ctx, championId, role = 'adc', minIntervalMs = 5 * 60 * 1000, nowFn = () => Date.now()) {
  const cid = Number(championId);
  if (!ctx?.opggCache || !Number.isSafeInteger(cid) || cid <= 0) return false;
  const r = roleKeyOf(role);
  const key = entryKey(cid, r);
  if (!ctx.opggBuilds) ctx.opggBuilds = new Map();
  if (!ctx.opggPending) ctx.opggPending = new Map();
  if (!ctx.opggRefreshAt) ctx.opggRefreshAt = new Map();
  const lastAt = Number(ctx.opggRefreshAt.get(key)) || 0;
  const now = Number(nowFn()) || Date.now();
  if (now - lastAt < minIntervalMs) return false;
  if (ctx.opggRefreshPending?.has?.(key)) return false;
  if (!ctx.opggRefreshPending) ctx.opggRefreshPending = new Set();
  ctx.opggRefreshAt.set(key, now);
  ctx.opggRefreshPending.add(key);
  const task = Promise.resolve()
    .then(() => ctx.opggCache.getBuild(cid, r, { force: true }))
    .then(entry => { if (entry?.ok) ctx.opggBuilds.set(key, entry); return entry || { ok: false }; })
    .catch(() => null)
    .finally(() => { ctx.opggRefreshPending.delete(key); });
  // 不放进普通 opggPending（避免阻塞 kickChampionRecommendation 的首次预取 promise 语义），仅用于并发去重
  void task;
  return true;
}

/** 等待某英雄某位置的 OP.GG 出装就绪（最多 timeoutMs），用于 /api/prep 这类一次性请求。 */
export async function ensureChampionRecommendation(ctx, championId, role = 'adc', timeoutMs = 4500) {
  const cid = Number(championId);
  if (!ctx?.opggCache || !Number.isSafeInteger(cid) || cid <= 0) return null;
  const r = roleKeyOf(role);
  const key = entryKey(cid, r);
  if (ctx.opggBuilds?.has(key)) return ctx.opggBuilds.get(key);
  kickChampionRecommendation(ctx, cid, r);
  const task = ctx.opggPending?.get(key);
  if (!task) return null;
  let timer = null;
  const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(null), Math.max(100, Number(timeoutMs) || 0)); });
  try { return await Promise.race([task, timeout]); } finally { if (timer) clearTimeout(timer); }
}

const norm = value => String(value ?? '').trim().toLowerCase().replace(/[\s\-_·'’.,:：!！?？()（）]/g, '');
function resolveChampion(ctx, ...candidates) {
  for (const c of candidates) {
    if (!c) continue;
    const s = String(c);
    if (ctx?.champsById?.has(s)) return ctx.champsById.get(s);
    const api = s.match(/^game_character_displayname_([a-z0-9_]+)$/i)?.[1] ?? s;
    const k = norm(api);
    const hit = ctx?.champsByApi?.get(k) ?? ctx?.champsByName?.get(k);
    if (hit) return hit;
  }
  return null;
}

/**
 * 从 Live Client 原始快照中提取「本局自己」的英雄与位置（用于预取 OP.GG 出装）。拿不到返回 null。
 * 位置优先级：十人名单里自己（或 activePlayer）的 position/teamPosition → 显式 fallbackRole → 英雄职业标签 → adc。
 */
export function liveRecommendationKey(raw, ctx, fallbackRole) {
  const active = raw?.activePlayer ?? {};
  const players = Array.isArray(raw?.allPlayers) ? raw.allPlayers : [];
  const namesOf = p => [p?.summonerName, p?.riotIdGameName, p?.riotId, p?.riotIdFull, p?.rawSummonerName].filter(Boolean).map(v => String(v).toLowerCase());
  const an = namesOf(active);
  let pick = an.length ? players.find(p => namesOf(p).some(n => an.includes(n))) : null;
  if (!pick) {
    const activeName = String(active.championName ?? '');
    const activeRaw = String(active.rawChampionName ?? '');
    pick = players.find(p => activeName && p.championName === activeName && (!activeRaw || !p.rawChampionName || p.rawChampionName === activeRaw))
      ?? players.find(p => activeRaw && p.rawChampionName === activeRaw)
      ?? (activeName || activeRaw ? active : null);
  }
  if (!pick) return null;
  const champ = resolveChampion(ctx, pick.rawChampionName, pick.championName, pick.apiId, pick.id, active.rawChampionName, active.championName);
  if (!champ?.id) return null;
  const position = pick.position ?? pick.teamPosition ?? pick.individualPosition
    ?? active.position ?? active.teamPosition ?? active.individualPosition;
  const fallbackKey = String(fallbackRole ?? '').trim().toLowerCase();
  const role = roleFromLivePosition(position)
    || (ROLE_NAMES[fallbackKey] ? fallbackKey : defaultRoleForChampion(ctx, champ.id));
  return { championId: Number(champ.id), role };
}
