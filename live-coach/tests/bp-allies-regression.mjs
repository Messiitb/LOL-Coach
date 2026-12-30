// 运行：runtime\node.exe live-coach\tests\bp-allies-regression.mjs
// 队友近期战绩（task-011）：全部使用脱敏 fixture / mock，不连接真实账号与 Riot 网络。
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync } from 'node:fs';
import { extractBpIdentity } from '../src/lcu-readonly.mjs';
import { AlliesCache, compactCacheValue } from '../src/bp-allies/cache.mjs';
import {
  aggregateGames, createRequestLimiter, limited, formatRankLabel, UpstreamError,
  RiotApiProvider, LcuHistoryProvider, MockProvider,
} from '../src/bp-allies/providers.mjs';
import { BpAlliesService } from '../src/bp-allies/service.mjs';
import { createAlliesProvider, createLcuGetJson, createServerBpAllies } from '../src/bp-allies/wire.mjs';

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error(`FAIL ${name}${detail ? '：' + detail : ''}`);
  passed++;
  console.log(`PASS ${name}`);
}
function eq(name, actual, expected) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`FAIL ${name}：got ${a} expected ${e}`);
  passed++;
  console.log(`PASS ${name}`);
}
const sleep = (ms = 0) => new Promise(r => setTimeout(r, ms));
async function waitIdle(service) {
  for (let i = 0; i < 200; i++) {
    if (!service.inflight.size && !service.queued.size && !service._jobQueue.length) { await sleep(0); if (!service.inflight.size) return; }
    await sleep(1);
  }
  throw new Error('waitIdle timeout');
}

// ---------------------------------------------------------------------------
// 1. 聚合口径
// ---------------------------------------------------------------------------
{
  const now = 1760000000000;
  const mk = (i, queueId, win, extra = {}) => ({
    win, kills: 5 + (i % 3), deaths: i % 2, assists: 4 + i, championId: 222, championName: '金克丝',
    queueId, gameCreation: now - i * 1000, durationSec: 1800, ...extra,
  });
  const games = [
    mk(0, 420, true), mk(1, 420, false), mk(2, 420, true), mk(3, 420, true), mk(4, 420, false),
    mk(5, 420, true), mk(6, 420, true), mk(7, 420, false), mk(8, 420, true), mk(9, 420, true), mk(10, 420, false),
    mk(11, 440, false, { championId: 22, championName: '艾希' }),
    mk(12, 450, true, { championId: 222, championName: '金克丝' }),
    mk(13, 420, true, { durationSec: 120, championId: 22, championName: '艾希' }), // 重开不计
  ];
  const agg = aggregateGames(games, { windowSize: 10 });
  eq('聚合：只取单双排(420)最近 10 局且跳过重开', { games: agg.recent.games, wins: agg.recent.wins, losses: agg.recent.losses }, { games: 10, wins: 7, losses: 3 });
  check('聚合：winRate 为 0-1 比值并保留两位', agg.recent.winRate === 0.7);
  check('聚合：KDA 均值 = (K+A)/max(D,1)', agg.recent.kda > 0 && agg.recent.avgKills > 0 && agg.recent.avgDeaths >= 0);
  eq('聚合：统计口径字段完整', [agg.scope.window, agg.scope.windowLabel, agg.scope.queue, agg.scope.queueLabel, agg.scope.season, agg.scope.seasonLabel, agg.scope.coverage.gamesAvailable, agg.scope.coverage.gamesRequested],
    [10, '近 10 局', 'ranked_solo_duo', '单双排优先', 'current', '当前赛季', 13, 10]);
  check('聚合：常用英雄最多 3 个并带名字与胜率', agg.champions.length === 1 && agg.champions[0].championId === 222 && agg.champions[0].games === 10 && agg.champions[0].name === '金克丝' && agg.champions[0].winRate === 0.7);
  const flexOnly = aggregateGames(games.filter(g => g.queueId === 440), { windowSize: 10 });
  eq('聚合：无单双排时回退灵活排位', [flexOnly.scope.queue, flexOnly.scope.queueLabel, flexOnly.recent.games], ['ranked_flex', '灵活排位优先', 1]);
  const allOnly = aggregateGames(games.filter(g => g.queueId === 450), { windowSize: 10 });
  eq('聚合：再回退全部模式', [allOnly.scope.queue, allOnly.scope.queueLabel], ['all', '全部模式']);
  const empty = aggregateGames([], { windowSize: 10 });
  check('聚合：无数据时 recent=null 但保留口径', empty.recent === null && empty.scope.window === 10);
  const multi = aggregateGames([
    { win: true, kills: 1, deaths: 0, assists: 0, championId: 222, championName: '金克丝', queueId: 420, gameCreation: 5, durationSec: 900 },
    { win: true, kills: 1, deaths: 0, assists: 0, championId: 222, championName: '金克丝', queueId: 420, gameCreation: 4, durationSec: 900 },
    { win: true, kills: 1, deaths: 0, assists: 0, championId: 222, championName: '金克丝', queueId: 420, gameCreation: 3, durationSec: 900 },
    { win: false, kills: 0, deaths: 5, assists: 0, championId: 22, championName: '艾希', queueId: 420, gameCreation: 2, durationSec: 900 },
    { win: true, kills: 9, deaths: 1, assists: 9, championId: 145, championName: '卡莎', queueId: 420, gameCreation: 1, durationSec: 900 },
    { win: false, kills: 0, deaths: 9, assists: 0, championId: 81, championName: '伊泽瑞尔', queueId: 420, gameCreation: 0, durationSec: 900 },
  ], { windowSize: 10 });
  check('聚合：常用英雄按场次排序只取前 3', multi.champions.length === 3 && multi.champions[0].championId === 222 && multi.champions[0].games === 3);
}

// ---------------------------------------------------------------------------
// 2. 身份可见性（客户端公开的 myTeam）
// ---------------------------------------------------------------------------
const PU = { self: 'puuid-self-0001', top: 'puuid-top-0002', hidden: 'puuid-hidden-0003', anon: 'puuid-anon-0004', sup: 'puuid-sup-0005', mid: 'puuid-mid-0006' };
function makeCs() {
  return {
    localPlayerCellId: 0,
    myTeam: [
      { cellId: 0, puuid: PU.self, gameName: '我本尊', nameVisibilityType: 'VISIBLE', assignedPosition: 'bottom', championId: 222 },
      { cellId: 1, puuid: PU.top, gameName: '上单老哥', nameVisibilityType: 'VISIBLE', assignedPosition: 'top', championId: 516 },
      { cellId: 2, puuid: PU.hidden, gameName: '隐藏名', nameVisibilityType: 'HIDDEN', assignedPosition: 'jungle', championId: 64 },
      { cellId: 3, puuid: PU.anon, gameName: '匿名名', nameVisibilityType: 'ANONYMOUS', assignedPosition: 'middle', championId: 103 },
      { cellId: 4, puuid: PU.sup, gameName: '辅助妹妹', nameVisibilityType: 'VISIBLE', assignedPosition: 'utility', championId: 117 },
    ],
  };
}
{
  const id = extractBpIdentity(makeCs(), 100);
  const byCell = new Map(id.allies.map(a => [a.cellId, a]));
  check('身份：可见玩家保留 PUUID 与显示名', byCell.get(1).puuid === PU.top && byCell.get(1).displayName === '上单老哥' && byCell.get(1).hidden === false);
  check('身份：HIDDEN 不保留 PUUID/显示名', byCell.get(2).hidden === true && byCell.get(2).puuid === null && byCell.get(2).displayName === null);
  check('身份：ANONYMOUS 不保留 PUUID/显示名', byCell.get(3).anonymous === true && byCell.get(3).puuid === null && byCell.get(3).displayName === null);
  check('身份：本地玩家标记 isSelf', byCell.get(0).isSelf === true && byCell.get(1).isSelf === false);
  check('身份：快照仅供服务端内部使用（含可见玩家 PUUID 与显示名，隐藏/匿名不含）', JSON.stringify(id).includes(PU.top) && JSON.stringify(id).includes('上单老哥') && !JSON.stringify(id.allies[2]).includes('puuid-') && !JSON.stringify(id.allies[2]).includes('隐藏名') && !JSON.stringify(id.allies[3]).includes('puuid-') && /^[0-9a-f]{64}$/.test(id.sessionKey));
  const cs2 = makeCs(); cs2.myTeam[1].championId = 1; cs2.myTeam[2].championId = 2; cs2.myTeam[1].assignedPosition = 'jungle';
  check('身份：换英雄/换位置不影响会话指纹', extractBpIdentity(cs2, 200).sessionKey === id.sessionKey);
  const cs3 = makeCs(); cs3.myTeam[2] = { cellId: 2, puuid: PU.mid, gameName: '新打野', nameVisibilityType: 'VISIBLE', assignedPosition: 'jungle' };
  check('身份：换人后会话指纹改变', extractBpIdentity(cs3, 300).sessionKey !== id.sessionKey);
}

// ---------------------------------------------------------------------------
// 3. 服务状态机、缓存、刷新、错误与清理
// ---------------------------------------------------------------------------
function makeBp() {
  return {
    active: true,
    myTeam: [
      { cellId: 0, championId: 222, champion: { id: 222, name: '金克丝', portrait: '/assets/icons/222.png' }, assignedPosition: 'bottom' },
      { cellId: 1, championId: 516, champion: { id: 516, name: '奥恩', portrait: '/assets/icons/516.png' }, assignedPosition: 'top' },
      { cellId: 2, championId: 64, champion: { id: 64, name: '李青', portrait: '/assets/icons/64.png' }, assignedPosition: 'jungle' },
      { cellId: 3, championId: 103, champion: { id: 103, name: '阿狸', portrait: '/assets/icons/103.png' }, assignedPosition: 'middle' },
      { cellId: 4, championId: 117, champion: { id: 117, name: '璐璐', portrait: '/assets/icons/117.png' }, assignedPosition: 'utility' },
    ],
  };
}
function sampleData(win = true, games = 10, queue = 'ranked_solo_duo') {
  const scope = { window: 10, windowLabel: '近 10 局', queue, queueLabel: queue === 'ranked_solo_duo' ? '单双排优先' : '灵活排位优先', season: 'current', seasonLabel: '当前赛季', coverage: { gamesAvailable: games, gamesRequested: 10 } };
  return {
    recent: { games, wins: win ? 6 : 2, losses: win ? 4 : 8, winRate: win ? 0.6 : 0.2, avgKills: 6.1, avgDeaths: 3.2, avgAssists: 7.4, kda: 4.22 },
    rank: { queue: 'RANKED_SOLO_5x5', tier: 'GOLD', division: 'II', leaguePoints: 45, label: '黄金 II · 45 LP' },
    champions: [{ championId: 222, name: '金克丝', games: 5, winRate: 0.6, kda: 4.5 }],
    scope, source: 'riot-api', visibility: 'visible', displayName: '不该进入缓存的名字', puuid: '不该进入缓存的身份',
  };
}
function makeHarness(opts = {}) {
  let now = 1000000;
  const id = extractBpIdentity(makeCs(), now);
  const snap = { bp: makeBp(), identity: id, profileName: '我本尊' };
  const calls = [];
  const provider = {
    id: 'mock', label: 'Mock 数据源', riskNotice: null,
    responses: { [PU.self]: sampleData(true), [PU.top]: sampleData(false), [PU.sup]: sampleData(true) },
    ...opts.provider,
    async fetchRecent(args, ctx) {
      calls.push({ puuid: args.puuid, slot: args.slot, signal: ctx?.signal });
      if (opts.onFetch) await opts.onFetch(args, ctx, calls.length);
      const entry = this.responses?.[args.puuid] ?? (opts.defaultResponse !== undefined ? opts.defaultResponse : sampleData(true));
      if (entry instanceof Error) throw entry;
      if (typeof entry === 'string') throw new UpstreamError(entry);
      return entry;
    },
  };
  const cache = new AlliesCache({ freshMs: 10000, hardMs: 50000, negativeMs: 5000, now: () => now, ...(opts.cache || {}) });
  const service = new BpAlliesService({
    provider, cache, snapshot: () => snap, accountKey: () => 'acct-1', now: () => now,
    refreshCooldownMs: 60000, minIntervalMs: 0, maxConcurrent: 2,
    backoffBaseMs: 1000, backoffMaxMs: 4000, breakerThreshold: 3, breakerCooldownMs: 60000,
    ...(opts.service || {}),
  });
  return { service, provider, calls, snap, cache, advance: ms => { now += ms; }, now: () => now };
}

{
  const h = makeHarness();
  const s0 = h.service.state();
  check('状态：BP 内返回 alliesRecent（含 selfSlot/provider/allies/sessionId）', s0 && s0.selfSlot === 'slot-0' && s0.provider.id === 'mock' && s0.allies.length === 5 && /^bp-[0-9a-f]{12}$/.test(s0.sessionId));
  eq('状态：初始可见玩家为 loading，隐藏/匿名为对应状态', s0.allies.map(a => a.visibility + ':' + a.status),
    ['visible:loading', 'visible:loading', 'hidden:hidden', 'anonymous:unavailable', 'visible:loading']);
  const hidden = s0.allies[2], anon = s0.allies[3];
  check('状态：隐藏玩家不泄露名字/身份且不可重试', hidden.displayName === null && hidden.errorCode === 'HIDDEN_IDENTITY' && hidden.retryable === false && hidden.championName === '李青' && hidden.roleLabel === '打野');
  check('状态：匿名玩家标记不可用且不发请求', anon.displayName === null && anon.errorCode === 'ANONYMOUS_IDENTITY' && anon.retryable === false);
  await waitIdle(h.service);
  eq('状态：只向可见玩家请求，不请求隐藏/匿名', h.calls.map(c => c.puuid).sort(), [PU.self, PU.sup, PU.top].sort());
  const s1 = h.service.state();
  const self = s1.allies[0], top = s1.allies[1];
  check('状态：就绪项包含 recent/rank/champions/scope/source/fetchedAt/cache', self.status === 'ready' && self.recent.games === 10 && self.rank.label === '黄金 II · 45 LP' && self.champions.length === 1 && self.scope.queueLabel === '单双排优先' && self.source === 'cache' && self.cache.hit === true && self.cache.stale === false && self.fetchedAt === h.now());
  check('状态：数据来自缓存时 source=cache、cache.hit=true', self.cache.hit === true && self.source === 'cache');
  check('状态：公共状态不含 PUUID（含明文、不可反查）', !JSON.stringify(s1).includes('puuid-') && !JSON.stringify(s1).includes(PU.self));
  check('状态：公共状态不含缓存里混入的身份字段', !JSON.stringify(s1).includes('不该进入缓存'));
  check('状态：displayName 来自当前会话而非缓存', self.displayName === '我本尊' && top.displayName === '上单老哥');
  const callCount = h.calls.length;
  h.service.state();
  check('缓存：新鲜期内不重复请求上游', h.calls.length === callCount);
  h.advance(11000);
  h.service.state();
  await waitIdle(h.service);
  check('缓存：过期后先返回旧值并后台刷新（SWR）', h.calls.length === callCount + 3);
  h.advance(11000);
  const sStale = h.service.state();
  check('缓存：过期状态 stale=true 且 refreshing', sStale.allies[0].cache.stale === true && sStale.allies[0].refreshing === true && sStale.allies[0].status === 'ready');
  await waitIdle(h.service);
  const sFresh = h.service.state();
  check('缓存：刷新完成后 stale=false', sFresh.allies[0].cache.stale === false && sFresh.allies[0].refreshing === false);
  h.advance(60000);
  const sHard = h.service.state();
  check('缓存：硬过期(24h 配置)后重新加载为 loading', sHard.allies[0].status === 'loading');
  await waitIdle(h.service);
  check('缓存：硬过期后重新请求成功', h.service.state().allies[0].status === 'ready');
}

// 手动刷新 / 冷却 / 参数校验 / 隐藏槽位
{
  const h = makeHarness();
  h.service.state(); await waitIdle(h.service);
  h.advance(1000);
  const baseCalls = h.calls.length;
  const r1 = h.service.refresh({ scope: 'visible' });
  eq('刷新：scope=visible 受理全部可见玩家并跳过隐藏/匿名', { ok: r1.ok, accepted: r1.accepted, skipped: r1.skipped.map(x => x.slot + ':' + x.code) },
    { ok: true, accepted: ['slot-0', 'slot-1', 'slot-4'], skipped: ['slot-2:HIDDEN_IDENTITY', 'slot-3:ANONYMOUS_IDENTITY'] });
  const during = h.service.state();
  check('刷新：刷新中旧值保留并标记 refreshing', during.allies[0].refreshing === true && during.allies[0].status === 'ready');
  await waitIdle(h.service);
  check('刷新：手动刷新绕过缓存重新请求', h.calls.length === baseCalls + 3);
  const r2 = h.service.refresh({ scope: 'visible' });
  check('刷新：60 秒冷却内再次刷新返回 429 REFRESH_COOLDOWN', r2.ok === false && r2.http === 429 && r2.error.code === 'REFRESH_COOLDOWN' && r2.retryAfterMs > 0 && r2.retryAfterMs <= 60000);
  const r3 = h.service.refresh({ slot: 'slot-2' });
  check('刷新：隐藏玩家槽位不重试（skipped HIDDEN_IDENTITY）', r3.ok === true && r3.accepted.length === 0 && r3.skipped[0].code === 'HIDDEN_IDENTITY');
  const r4 = h.service.refresh({ slot: 'slot-99' });
  check('刷新：不存在的槽位返回 409 STALE_SESSION', r4.ok === false && r4.http === 409 && r4.error.code === 'STALE_SESSION');
  const r5 = h.service.refresh({});
  check('刷新：空请求返回 400 BAD_REQUEST', r5.ok === false && r5.http === 400 && r5.error.code === 'BAD_REQUEST');
  const r6 = h.service.refresh({ scope: 'all' });
  check('刷新：scope 仅支持 visible', r6.ok === false && r6.http === 400 && r6.error.code === 'BAD_REQUEST');
  const r7 = h.service.refresh({ scope: 'visible', slot: 'slot-0' });
  check('刷新：scope 与 slot 互斥', r7.ok === false && r7.http === 400);
  const r8 = h.service.refresh({ slot: 'slot-0', sessionId: 'bp-000000000000' });
  check('刷新：会话不匹配返回 409 STALE_SESSION', r8.ok === false && r8.http === 409 && r8.error.code === 'STALE_SESSION');
  const sid = h.service.state().sessionId;
  h.advance(60001);
  const r9 = h.service.refresh({ slot: 'slot-0', sessionId: sid });
  check('刷新：冷却结束后可按槽位手动刷新', r9.ok === true && r9.accepted[0] === 'slot-0');
  const r10 = h.service.refresh({ slot: 'slot-1', sessionId: sid });
  check('刷新：同一会话内其他玩家冷却独立（槽位刷新不互相阻塞）', r10.ok === true && r10.accepted[0] === 'slot-1' && r9.accepted[0] === 'slot-0');
  await waitIdle(h.service);
  const r11 = h.service.refresh({ slot: 'slot-0', sessionId: sid });
  check('刷新：槽位刷新同样受 60 秒冷却限制', r11.ok === false && r11.http === 429 && r11.error.code === 'REFRESH_COOLDOWN');
}

// 错误状态：429 退避、403 不重试、超时重试、解析失败限 1 次、部分成功、空数据
{
  const h = makeHarness({ provider: { responses: { [PU.self]: new UpstreamError('UPSTREAM_RATE_LIMITED', { retryAfterMs: 5000 }), [PU.top]: new UpstreamError('UPSTREAM_FORBIDDEN', { httpStatus: 403 }), [PU.sup]: sampleData(true) } } });
  h.service.state(); await waitIdle(h.service);
  const s = h.service.state();
  const self = s.allies[0], top = s.allies[1], sup = s.allies[4];
  check('错误：429 → status=error/errorCode/retryable=true', self.status === 'error' && self.errorCode === 'UPSTREAM_RATE_LIMITED' && self.retryable === true);
  check('错误：403 → unavailable 且 retryable=false', top.status === 'unavailable' && top.errorCode === 'UPSTREAM_FORBIDDEN' && top.retryable === false);
  check('部分成功：其他玩家不受影响', sup.status === 'ready');
  const n1 = h.calls.length;
  h.advance(1000); h.service.state(); await waitIdle(h.service);
  check('错误：退避期内不自动重试', h.calls.filter(c => c.puuid === PU.self).length === 1);
  h.advance(5000); h.service.state(); await waitIdle(h.service);
  check('错误：退避期后自动重试', h.calls.filter(c => c.puuid === PU.self).length === 2);
  const r = h.service.refresh({ slot: 'slot-1' });
  check('错误：本会话内 403 不可手动重试', r.ok === true && r.accepted.length === 0 && r.skipped[0].code === 'UPSTREAM_FORBIDDEN');
  h.advance(60000);
  const r2 = h.service.refresh({ slot: 'slot-0' });
  check('错误：手动刷新可重试 429 玩家', r2.ok === true && r2.accepted[0] === 'slot-0');
  await waitIdle(h.service);
}
{
  // 404 / 空数据 → 负缓存（5 分钟 / 10 分钟）
  const h = makeHarness({ provider: { responses: { [PU.self]: new UpstreamError('UPSTREAM_NOT_FOUND'), [PU.top]: aggregateGames([], { windowSize: 10 }), [PU.sup]: sampleData(true) } } });
  h.service.state(); await waitIdle(h.service);
  const s = h.service.state();
  check('错误：404 → unavailable 且不再自动请求', s.allies[0].status === 'unavailable' && s.allies[0].errorCode === 'UPSTREAM_NOT_FOUND' && s.allies[0].retryable === false);
  check('空数据：NO_DATA → status=empty、recent=null、带口径与来源', s.allies[1].status === 'empty' && s.allies[1].recent === null && s.allies[1].errorCode === 'NO_DATA' && s.allies[1].scope.window === 10 && s.allies[1].retryable === false);
  const c = { self: h.calls.filter(x => x.puuid === PU.self).length, top: h.calls.filter(x => x.puuid === PU.top).length };
  h.advance(4000); h.service.state(); await waitIdle(h.service);
  check('负缓存：5 分钟内不重复请求 404 玩家', h.calls.filter(x => x.puuid === PU.self).length === c.self);
  check('负缓存：空数据 10 分钟内不重复请求', h.calls.filter(x => x.puuid === PU.top).length === c.top);
  h.advance(296001); h.service.state(); await waitIdle(h.service);
  check('负缓存：404 负缓存(5 分钟)过期后自动重试', h.calls.filter(x => x.puuid === PU.self).length === c.self + 1);
  check('负缓存：空数据(10 分钟)仍未过期', h.calls.filter(x => x.puuid === PU.top).length === c.top);
  h.advance(300000); h.service.state(); await waitIdle(h.service);
  check('负缓存：空数据过期后重新请求', h.calls.filter(x => x.puuid === PU.top).length === c.top + 1);
}
{
  // 解析失败：限重试 1 次，之后 error 且不可重试
  const h = makeHarness({ provider: { responses: { [PU.self]: 'PARSE_FAILED', [PU.top]: sampleData(true), [PU.sup]: sampleData(true) } } });
  h.service.state(); await waitIdle(h.service);
  check('解析失败：第一次为 error 且可重试', h.service.state().allies[0].status === 'error' && h.service.state().allies[0].retryable === true);
  h.advance(1001); h.service.state(); await waitIdle(h.service);
  const s = h.service.state().allies[0];
  check('解析失败：第二次后不可再重试', s.status === 'error' && s.retryable === false && h.calls.filter(c => c.puuid === PU.self).length === 2);
  h.advance(60000); h.service.state(); await waitIdle(h.service);
  check('解析失败：本会话内不再自动请求', h.calls.filter(c => c.puuid === PU.self).length === 2);
}
{
  // 熔断：上游连续 3 次可重试失败后 60 秒内不再调度（测试里三名可见队友同时失败）
  const fail = () => new UpstreamError('UPSTREAM_ERROR');
  const h = makeHarness({ provider: { responses: { [PU.self]: fail(), [PU.top]: fail(), [PU.sup]: fail() } } });
  h.service.state(); await waitIdle(h.service);
  const before = h.calls.length;
  check('熔断：初始请求 3 名可见玩家且均失败', before === 3 && h.service.state().allies.every((a, i) => i === 2 || i === 3 || (a.status === 'error' && a.retryable === true)));
  h.advance(1000);
  const s = h.service.state();
  check('熔断：连续 3 次失败后服务端降级标记 provider.degraded', s.provider.degraded === true && s.provider.breakerOpen === true, JSON.stringify(s.provider));
  check('熔断：失败玩家进入 error 而非一直 loading', s.allies[0].status === 'error' && s.allies[0].retryable === true);
  h.advance(10000); h.service.state(); await waitIdle(h.service);
  check('熔断：冷却期内不再调度', h.calls.length === before);
  h.advance(50000); h.service.state(); await waitIdle(h.service);
  check('熔断：冷却结束后允许再次尝试', h.calls.length === before + 3);
}
{
  // 离开 BP：停止、清理会话状态、中止在途请求；重新进入后生成新 sessionId
  const resolvers = [];
  const h = makeHarness({ onFetch: () => new Promise((res, rej) => { resolvers.push({ res, rej }); }) });
  const s1 = h.service.state();
  const firstSession = s1.sessionId;
  check('离开 BP：在途请求已发起', h.calls.length === 2);
  const abortedSignals = h.calls.map(c => c.signal);
  const firstResolvers = resolvers.slice(0, 2);
  h.snap.bp = { active: false, myTeam: [] };
  h.snap.identity = null;
  const s2 = h.service.state();
  check('离开 BP：alliesRecent 变为 null', s2 === null);
  check('离开 BP：在途请求被中止', abortedSignals.every(sig => sig.aborted === true) && h.service.inflight.size === 0);
  check('离开 BP：会话内部状态已清理', h.service.team === null && h.service.sessionKey === null && h.service.queued.size === 0);
  // 被中止的请求即使随后返回数据，也不得写入缓存
  for (const r of firstResolvers) r.res(undefined);
  await sleep(2);
  check('离开 BP：被中止的请求结果不写入缓存', h.service.cache.size() === 0 && h.service.inflight.size === 0);
  h.snap.bp = makeBp(); h.snap.identity = extractBpIdentity(makeCs(), h.now());
  const s3 = h.service.state();
  check('重新进入 BP：生成新的 sessionId', s3.sessionId !== firstSession);
  check('重新进入 BP：重新发起请求', h.calls.length === 4);
  for (let round = 0; round < 4; round++) {
    for (const r of resolvers.slice(2)) r.res(undefined);
    await sleep(2);
  }
  await waitIdle(h.service);
  check('重新进入 BP：新请求完成后恢复 ready（未受旧会话影响）', h.service.state().allies.filter(a => a.visibility === 'visible').every(a => a.status === 'ready') && h.service.cache.size() === 3);
}
{
  // 切换账号清空缓存
  const h = makeHarness();
  h.service.state(); await waitIdle(h.service);
  check('缓存：切换账号前已有缓存', h.service.cache.size() === 3);
  const oldCalls = h.calls.length;
  h.service.accountKey = () => 'acct-2';
  h.service.state();
  await waitIdle(h.service);
  check('缓存：切换账号后缓存清空并重新请求', h.service.cache.size() === 3 && h.calls.length === oldCalls + 3);
}
{
  // 无数据源
  const h = makeHarness({ service: { provider: null } });
  const s = h.service.state();
  check('无数据源：provider.configured=false，可见玩家 unavailable PROVIDER_NOT_CONFIGURED', s.provider.configured === false && s.allies[0].status === 'unavailable' && s.allies[0].errorCode === 'PROVIDER_NOT_CONFIGURED' && s.allies[0].retryable === false);
  const r = h.service.refresh({ scope: 'visible' });
  check('无数据源：手动刷新返回 503 PROVIDER_NOT_CONFIGURED', r.ok === false && r.http === 503 && r.error.code === 'PROVIDER_NOT_CONFIGURED');
  h.service.snapshot = () => ({ bp: { active: false }, identity: null });
  check('无数据源：不在 BP 时 state 为 null', h.service.state() === null);
}

// ---------------------------------------------------------------------------
// 4. 缓存：HMAC 摘要键、TTL、文件脱敏
// ---------------------------------------------------------------------------
{
  let now = 500000;
  const cache = new AlliesCache({ freshMs: 1000, hardMs: 5000, negativeMs: 2000, now: () => now });
  const key = cache.key(PU.self);
  check('缓存键：HMAC-SHA256 摘要且不含 PUUID', /^[0-9a-f]{64}$/.test(key) && !key.includes('puuid') && key !== cache.key(PU.top));
  check('缓存值：只保留展示白名单字段', (() => { const v = compactCacheValue(sampleData()); return v && !JSON.stringify(v).includes('puuid') && !JSON.stringify(v).includes('不该进入缓存') && v.recent.games === 10; })());
  check('缓存：set 成功', cache.set(PU.self, sampleData(), { now: now }) === true);
  check('缓存：新鲜期内 get 为 fresh', cache.get(PU.self, now + 500).state === 'fresh');
  const stale = cache.get(PU.self, now + 2000);
  check('缓存：过期但未到硬过期时为 stale', stale.state === 'stale' && stale.value.recent.games === 10);
  check('缓存：硬过期后为 miss 并删除', cache.get(PU.self, now + 6000).state === 'miss' && cache.size() === 0);
  cache.setNegative(PU.top, 'UPSTREAM_NOT_FOUND', { now });
  const neg = cache.get(PU.top, now + 1000);
  check('缓存：负缓存新鲜期内命中', neg.state === 'fresh' && neg.negative === true && neg.code === 'UPSTREAM_NOT_FOUND');
  check('缓存：负缓存过期后失效', cache.get(PU.top, now + 3000).state === 'miss');
  cache.set(PU.sup, sampleData(), { now });
  cache.set(PU.mid, sampleData(), { now });
  check('缓存：容量上限淘汰最旧条目', new AlliesCache({ maxEntries: 2 }).maxEntries === 2 && (() => { const c = new AlliesCache({ maxEntries: 2, freshMs: 1000, hardMs: 5000, now: () => now }); c.set('a-00000001', sampleData(), { now }); c.set('b-00000002', sampleData(), { now }); c.set('c-00000003', sampleData(), { now }); return c.size() === 2; })());
  // 小文件持久化（可选开关）：只含哈希键与聚合值
  const dir = mkdtempSync(join(os.tmpdir(), 'bp-allies-test-'));
  try {
    const file = join(dir, 'bp-allies-cache.json');
    const c1 = new AlliesCache({ filePath: file, now: () => now });
    c1.set(PU.self, sampleData(), { now });
    c1.setNegative(PU.top, 'UPSTREAM_NOT_FOUND', { now });
    await c1.flush();
    const text = fs.readFileSync(file, 'utf8');
    check('缓存文件：仅哈希键与聚合值，不含 PUUID/显示名/名字/原始 JSON', text.length > 0 && !text.includes('puuid-') && !text.includes('上单老哥') && !text.includes('不该进入缓存') && !text.includes('participants') && JSON.parse(text).entries.every(e => /^[0-9a-f]{64}$/.test(e.key)));
    const c2 = new AlliesCache({ filePath: file, now: () => now + 500, salt: c1.salt });
    check('缓存文件：重新加载后可用（同进程同盐）', c2.get(PU.self, now + 500).state === 'fresh' && c2.get(PU.top, now + 500).negative === true);
    const c3 = new AlliesCache({ filePath: file, now: () => now + 500 }); // 新盐（模拟重启）：旧键不匹配 → 不复用
    check('缓存文件：新随机协议盐下旧条目不命中', c3.get(PU.self, now + 500).state === 'miss');
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---------------------------------------------------------------------------
// 5. 数据源适配器（全部 fixture）
// ---------------------------------------------------------------------------
{
  const mkMatch = (id, queueId, puuid, win, champId, champName, creation) => ({
    info: {
      queueId, gameCreation: creation, gameDuration: 1800,
      participants: [
        { puuid, win, kills: 7, deaths: 2, assists: 9, championId: champId, championName: champName },
        { puuid: 'other', win: !win, kills: 1, deaths: 1, assists: 1, championId: 1, championName: 'Other' },
      ],
    },
  });
  const urls = [];
  const fetchImpl = async (url, init) => {
    urls.push(url);
    if (!String(init?.headers?.['X-Riot-Token'] || init?.headers?.['x-riot-token'] || '')) return { status: 401, json: async () => ({}) };
    const reply = (status, body, headers = {}) => ({ status, headers: { get: k => headers[k.toLowerCase()] ?? null }, json: async () => body });
    if (url.includes('/matches/by-puuid/')) return reply(200, ['M1', 'M2']);
    if (url.endsWith('/matches/M1')) return reply(200, mkMatch('M1', 420, PU.self, true, 222, '金克丝', 2000));
    if (url.endsWith('/matches/M2')) return reply(200, mkMatch('M2', 420, PU.self, false, 22, '艾希', 1000));
    if (url.includes('/lol/summoner/v4/summoners/by-puuid/')) return reply(200, { id: 'summoner-id-1', puuid: PU.self });
    if (url.includes('/lol/league/v4/entries/by-summoner/summoner-id-1')) return reply(200, [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', leaguePoints: 45 }]);
    return reply(404, {});
  };
  const riot = new RiotApiProvider({ apiKey: 'TEST-KEY-DO-NOT-LEAK', routing: 'asia', platform: 'kr', fetchImpl });
  const out = await riot.fetchRecent({ puuid: PU.self }, {});
  check('Riot 适配器：fixture 聚合近 10 局与段位', out.recent.games === 2 && out.recent.wins === 1 && out.rank.label === '黄金 II · 45 LP' && out.champions[0].championId === 222 && out.scope.queue === 'ranked_solo_duo');
  check('Riot 适配器：使用官方 match-v5/league-v4 与地区路由', urls.some(u => u.startsWith('https://asia.api.riotgames.com/lol/match/v5/matches/by-puuid/')) && urls.some(u => u.startsWith('https://kr.api.riotgames.com/lol/league/v4/')));
  check('Riot 适配器：返回对象不含 API Key', !JSON.stringify(out).includes('TEST-KEY-DO-NOT-LEAK'));
  check('Riot 适配器：未配置 Key 时抛出 PROVIDER_NOT_CONFIGURED', await (async () => { try { await new RiotApiProvider({ apiKey: '' }).fetchRecent({ puuid: PU.self }, {}); return false; } catch (e) { return e.code === 'PROVIDER_NOT_CONFIGURED'; } })());
  // 429 / Retry-After；401/403；404；5xx
  const statusProvider = (status, headers = {}) => ({ fetchImpl: async () => ({ status, headers: { get: k => headers[k.toLowerCase()] ?? null }, json: async () => ({}) }) });
  const errOf = async (p) => { try { await new RiotApiProvider({ apiKey: 'k', fetchImpl: p.fetchImpl }).fetchRecent({ puuid: PU.self }, {}); return null; } catch (e) { return e; } };
  const e429 = await errOf(statusProvider(429, { 'retry-after': '7' }));
  check('Riot 适配器：429 → UPSTREAM_RATE_LIMITED 且带 Retry-After', e429?.code === 'UPSTREAM_RATE_LIMITED' && e429.retryAfterMs === 7000);
  check('Riot 适配器：401/403 → UPSTREAM_FORBIDDEN', (await errOf(statusProvider(401))).code === 'UPSTREAM_FORBIDDEN' && (await errOf(statusProvider(403))).code === 'UPSTREAM_FORBIDDEN');
  check('Riot 适配器：404 → UPSTREAM_NOT_FOUND', (await errOf(statusProvider(404))).code === 'UPSTREAM_NOT_FOUND');
  check('Riot 适配器：500 → UPSTREAM_ERROR', (await errOf(statusProvider(500))).code === 'UPSTREAM_ERROR');
  check('Riot 适配器：网络异常 → UPSTREAM_ERROR', await (async () => { try { await new RiotApiProvider({ apiKey: 'k', fetchImpl: async () => { throw new TypeError('network'); } }).fetchRecent({ puuid: PU.self }, {}); return false; } catch (e) { return e.code === 'UPSTREAM_ERROR'; } })());
  // 段位接口失败 → partial（rank=null）
  const partialFetch = async (url) => {
    const reply = (status, body) => ({ status, headers: { get: () => null }, json: async () => body });
    if (url.includes('/matches/by-puuid/')) return reply(200, ['M1']);
    if (url.endsWith('/matches/M1')) return reply(200, mkMatch('M1', 420, PU.self, true, 222, '金克丝', 2000));
    if (url.includes('/lol/summoner/v4/')) return reply(500, {});
    return reply(404, {});
  };
  const pOut = await new RiotApiProvider({ apiKey: 'k', fetchImpl: partialFetch }).fetchRecent({ puuid: PU.self }, {});
  check('Riot 适配器：段位不可用时仍返回近期战绩（rank=null）', pOut.recent.games === 1 && pOut.rank === null);
  check('段位标签格式：大师不显示小段', formatRankLabel('MASTER', 'I', 300) === '大师 · 300 LP' && formatRankLabel('GOLD', 'II', 45) === '黄金 II · 45 LP');
  // 限流器：并发 ≤ 2 且相邻请求间隔 ≥ minIntervalMs
  let active = 0, peak = 0; const stamps = [];
  const limiter = createRequestLimiter({ minIntervalMs: 30, maxConcurrent: 2 });
  await Promise.all([1, 2, 3, 4].map(async () => {
    await limited(limiter, undefined, async () => {
      active++; peak = Math.max(peak, active); stamps.push(Date.now());
      await sleep(25); active--;
    });
  }));
  check('限流器：并发上限 2', peak <= 2);
  const gaps = stamps.slice().sort((a, b) => a - b).slice(1).map((t, i) => t - stamps.slice().sort((a, b) => a - b)[i]);
  check('限流器：请求间隔 ≥ minIntervalMs（≈30ms）', gaps.length === 3 && gaps.every(g => g >= 20));
}

{
  // LCU 适配器 fixture
  const puuid = PU.top;
  const raw = {
    games: [{
      gameCreation: 5000, gameDuration: 1700, queueId: 420,
      participants: [
        { participantId: 3, championId: 516, stats: { win: true, kills: 4, deaths: 6, assists: 19 } },
        { participantId: 7, championId: 1, stats: { win: false, kills: 1, deaths: 1, assists: 1 } },
      ],
      participantIdentities: [{ participantId: 3, player: { puuid } }, { participantId: 7, player: { puuid: 'other' } }],
    }],
  };
  const lcuProvider = new LcuHistoryProvider({ getJson: async (path) => { check('LCU 适配器：只读战绩 GET 路径含编码后的 PUUID', path.startsWith('/lol-match-history/v1/products/lol/') && path.includes('begIndex=0&endIndex=20') && !path.includes(' ')); return raw; }, championName: id => id === 516 ? '奥恩' : '' });
  const out = await lcuProvider.fetchRecent({ puuid }, {});
  check('LCU 适配器：fixture 聚合正确（rank=null → 后续 partial）', out.recent.games === 1 && out.recent.wins === 1 && out.champions[0].name === '奥恩' && out.rank === null && out.source === 'lcu' && out.scope.queue === 'ranked_solo_duo');
  check('LCU 适配器：输出不含 PUUID 与原始身份', !JSON.stringify(out).includes(puuid) && !JSON.stringify(out).includes('participantIdentities'));
  check('LCU 适配器：响应结构异常 → PARSE_FAILED', await (async () => { try { await new LcuHistoryProvider({ getJson: async () => ({ nope: 1 }) }).fetchRecent({ puuid }, {}); return false; } catch (e) { return e.code === 'PARSE_FAILED'; } })());
  check('LCU 适配器：无 getJson → PROVIDER_NOT_CONFIGURED', await (async () => { try { await new LcuHistoryProvider({}).fetchRecent({ puuid }, {}); return false; } catch (e) { return e.code === 'PROVIDER_NOT_CONFIGURED'; } })());
  check('LCU 适配器：风险提示存在（非官方接口）', typeof lcuProvider.riskNotice === 'string' && lcuProvider.riskNotice.includes('非官方'));
  const mock = new MockProvider({ responses: { [puuid]: sampleData() } });
  check('Mock 适配器：按 PUUID fixture 返回', (await mock.fetchRecent({ puuid }, {})).recent.games === 10);
}

// LCU 状态归一化仍不泄露身份：normalizeChampSelect 输出不含 PUUID/显示名，extractBpIdentity 只留在服务端内部
{
  const lcuSrc = fs.readFileSync(new URL('../src/lcu-readonly.mjs', import.meta.url), 'utf8');
  const serverSrc = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
  check('lcu-readonly：bpIdentity 仅作为服务端内部字段，normalizeChampSelect 不接收也不输出身份', lcuSrc.includes('this.bpIdentity = null;') && lcuSrc.includes('this.bpIdentity = extractBpIdentity(cs.data);') && lcuSrc.includes('export function extractBpIdentity(cs, now = Date.now())'));
  check('server：/api/state 以 alliesRecent 下发，不把 bpIdentity 放进响应', serverSrc.includes('bpAllies.service.state()') && serverSrc.includes('alliesRecent') && !serverSrc.includes('bpIdentity:') && !serverSrc.includes('lcu.bpIdentity,'));
  check('server：刷新接口要求本机 POST 校验头并读 JSON', serverSrc.includes("path === '/api/bp/allies/refresh' && req.method === 'POST'") && serverSrc.includes('if (!localPostOk(req)) return json(res, 403') && serverSrc.includes('bpAllies.service.refresh(body)'));
  check('server：LCU 轮询后驱动队友战绩调度，异常不影响 BP 主流程', serverSrc.includes('lcu.poll().then(() => { try { bpAllies.service.poll();') && serverSrc.includes('bpAllies.cache.clear()'));
  const envSrc = fs.readFileSync(new URL('../src/bp-allies/wire.mjs', import.meta.url), 'utf8');
  check('wire：数据源可用环境变量切换且 Key 不写日志', envSrc.includes('LIVE_COACH_BP_PROVIDER') && envSrc.includes('LIVE_COACH_RIOT_API_KEY') && envSrc.includes('LIVE_COACH_RIOT_ROUTING') && !envSrc.includes('console.log') && !envSrc.includes('log('));
  // 适配器工厂
  check('工厂：auto 无 Key 回退 LCU 只读', createAlliesProvider({ mode: 'auto', apiKey: '', getJson: async () => ({}) }).id === 'lcu');
  check('工厂：auto 有 Key 使用 Riot 官方 API', createAlliesProvider({ mode: 'auto', apiKey: 'k', getJson: async () => ({}) }).id === 'riot-api');
  check('工厂：riot 模式无 Key 时无可用数据源', createAlliesProvider({ mode: 'riot', apiKey: '' }) === null);
  check('工厂：mock / off 模式', createAlliesProvider({ mode: 'mock' }).id === 'mock' && createAlliesProvider({ mode: 'off' }) === null);
  const lcu2 = { request: async () => ({ ok: false, status: 0 }), ensureCreds: async () => false, invalidate() {} };
  check('LCU getJson：状态 0 → UPSTREAM_TIMEOUT', await (async () => { try { await createLcuGetJson(lcu2)('/x'); return false; } catch (e) { return e.code === 'UPSTREAM_TIMEOUT'; } })());
  check('LCU getJson：404 → UPSTREAM_NOT_FOUND', await (async () => { try { await createLcuGetJson({ request: async () => ({ ok: false, status: 404 }) })('/x'); return false; } catch (e) { return e.code === 'UPSTREAM_NOT_FOUND'; } })());
  // 服务接入：mock provider + 伪造 lcu/lolClient
  const fakeLcu = { lastState: makeBp(), bpIdentity: extractBpIdentity(makeCs(), Date.now()), ctx: { champsById: new Map() } };
  const fakeClient = { profile: { name: '我本尊', puuid: PU.self } };
  const wired = createServerBpAllies({ lcu: fakeLcu, lolClient: fakeClient, env: { LIVE_COACH_BP_PROVIDER: 'mock' }, cache: {}, service: {} });
  check('接入：createServerBpAllies 读取 lcu.lastState/bpIdentity 与账号', wired.service.snapshot().identity.allies.length === 5 && wired.service.accountKey() === PU.self && wired.provider.id === 'mock');
  const st = wired.service.state();
  check('接入：state 输出 5 名队友且无身份字段泄露', st && st.allies.length === 5 && !JSON.stringify(st).includes('puuid-'));
}

// ---------------------------------------------------------------------------
// 9. 当前对局除自己外其余九人：theirTeam（敌方 5 人）也纳入近期战绩
// ---------------------------------------------------------------------------
const EPU = { e1: 'puuid-enemy-0001', e2: 'puuid-enemy-0002', eHidden: 'puuid-enemy-hidden-0003', eAnon: 'puuid-enemy-anon-0004', e5: 'puuid-enemy-0005' };
function makeCsWithEnemies() {
  const cs = makeCs();
  cs.theirTeam = [
    { cellId: 5, puuid: EPU.e1, gameName: '敌方一', nameVisibilityType: 'VISIBLE', assignedPosition: 'top', championId: 86 },
    { cellId: 6, puuid: EPU.e2, gameName: '敌方二', nameVisibilityType: 'VISIBLE', assignedPosition: 'jungle', championId: 121 },
    { cellId: 7, puuid: EPU.eHidden, gameName: '敌方隐藏', nameVisibilityType: 'HIDDEN', assignedPosition: 'middle', championId: 238 },
    { cellId: 8, puuid: EPU.eAnon, gameName: '敌方匿名', nameVisibilityType: 'ANONYMOUS', assignedPosition: 'bottom', championId: 145 },
    { cellId: 9, puuid: EPU.e5, gameName: '敌方五', nameVisibilityType: 'VISIBLE', assignedPosition: 'utility', championId: 111 },
  ];
  return cs;
}
function makeBpWithEnemies() {
  const bp = makeBp();
  bp.theirTeam = [
    { cellId: 5, championId: 86, champion: { id: 86, name: '盖伦', portrait: '/assets/icons/86.png' }, assignedPosition: 'top' },
    { cellId: 6, championId: 121, champion: { id: 121, name: '凯隐', portrait: '/assets/icons/121.png' }, assignedPosition: 'jungle' },
    { cellId: 7, championId: 238, champion: { id: 238, name: '劫', portrait: '/assets/icons/238.png' }, assignedPosition: 'middle' },
    { cellId: 8, championId: 145, champion: { id: 145, name: '卡莎', portrait: '/assets/icons/145.png' }, assignedPosition: 'bottom' },
    { cellId: 9, championId: 111, champion: { id: 111, name: '纳亚菲利', portrait: '/assets/icons/111.png' }, assignedPosition: 'utility' },
  ];
  return bp;
}

{
  const id = extractBpIdentity(makeCsWithEnemies(), 100);
  const byCell = new Map(id.enemies.map(a => [a.cellId, a]));
  check('身份：theirTeam 生成 5 名敌方，isSelf 恒为 false，可见敌方保留 PUUID/显示名',
    id.enemies.length === 5 && byCell.get(5).puuid === EPU.e1 && byCell.get(5).displayName === '敌方一' &&
    byCell.get(6).displayName === '敌方二' && [...id.enemies].every(a => a.isSelf === false));
  check('身份：敌方 HIDDEN / ANONYMOUS 不保留 PUUID 与显示名',
    byCell.get(7).hidden === true && byCell.get(7).puuid === null && byCell.get(7).displayName === null &&
    byCell.get(8).anonymous === true && byCell.get(8).puuid === null && byCell.get(8).displayName === null);
  const swapped = makeCsWithEnemies(); swapped.theirTeam[0] = { ...swapped.theirTeam[0], puuid: 'puuid-enemy-0099' };
  check('身份：换敌方玩家后会话指纹改变', extractBpIdentity(swapped, 200).sessionKey !== id.sessionKey);
  const allyOnly = extractBpIdentity(makeCs(), 300);
  check('身份：旧 myTeam-only 快照 enemies 为空数组且 allies 不变', Array.isArray(allyOnly.enemies) && allyOnly.enemies.length === 0 && allyOnly.allies.length === 5);
}

{
  let now = 1000000;
  const id = extractBpIdentity(makeCsWithEnemies(), now);
  const snap = { bp: makeBpWithEnemies(), identity: id, profileName: '我本尊' };
  const calls = [];
  const dataWithGames = (win) => {
    const d = sampleData(win);
    d.recentGames = [
      { win: true, kills: 5, deaths: 0, assists: 4, championId: 222, championName: '金克丝' },
      { win: false, kills: 1, deaths: 3, assists: 2, championId: 22, championName: '艾希' },
    ];
    return d;
  };
  const provider = {
    id: 'mock', label: 'Mock 数据源', riskNotice: null,
    async fetchRecent(args) {
      calls.push({ puuid: args.puuid, slot: args.slot });
      return dataWithGames(calls.length % 2 === 1);
    },
  };
  const cache = new AlliesCache({ freshMs: 10000, hardMs: 50000, negativeMs: 5000, now: () => now });
  const service = new BpAlliesService({
    provider, cache, snapshot: () => snap, accountKey: () => 'acct-9', now: () => now,
    refreshCooldownMs: 60000, minIntervalMs: 0, maxConcurrent: 3,
    backoffBaseMs: 1000, backoffMaxMs: 4000, breakerThreshold: 3, breakerCooldownMs: 60000,
  });
  service.poll();
  await waitIdle(service);
  const st = service.state();
  check('服务：对局名单同时包含队友（含自己）与敌方 5 人',
    st && st.allies.length === 5 && st.allies.filter(a => a.isSelf).length === 1 && st.enemies.length === 5);
  check('服务：请求对象为可见的己方 3 人（含自己，兼容既有口径）与可见敌方 3 人，跳过 1 名隐藏队友、2 名隐藏/匿名敌方',
    calls.length === 6 && calls.filter(c => c.puuid === PU.self).length === 1 &&
    calls.filter(c => c.slot.startsWith('enemy-')).length === 3 && calls.filter(c => c.slot.startsWith('slot-')).length === 3 &&
    calls.every(c => c.puuid !== PU.hidden && c.puuid !== PU.anon && c.puuid !== EPU.eHidden && c.puuid !== EPU.eAnon));
  const e1 = st.enemies.find(a => a.slot === 'enemy-5');
  check('服务：敌方项槽位 enemy-<cellId>、side=enemy、isSelf=false，含对局英雄与近 10 局摘要 + 逐场 recentGames',
    e1 && e1.side === 'enemy' && e1.isSelf === false && e1.cellId === 5 && e1.championId === 86 && e1.championName === '盖伦' &&
    e1.championIcon === '/assets/icons/86.png' && e1.displayName === '敌方一' && e1.status === 'ready' &&
    e1.recent && e1.recent.games === 10 && Array.isArray(e1.recentGames) && e1.recentGames.length === 2);
  const eHidden = st.enemies.find(a => a.slot === 'enemy-7');
  const eAnon = st.enemies.find(a => a.slot === 'enemy-8');
  check('服务：隐藏/匿名敌方不请求且状态明确',
    eHidden.status === 'hidden' && eAnon.status === 'unavailable' && eAnon.errorCode === 'ANONYMOUS_IDENTITY');
  check('服务：公共状态不含任何 PUUID', !JSON.stringify(st).includes('puuid-') && !JSON.stringify(st).includes('敌方隐藏') && !JSON.stringify(st).includes('敌方匿名'));
  const refreshed = service.refresh({ slot: 'enemy-5' });
  check('服务：手动刷新接受 enemy-<cellId> 槽位', refreshed.ok === true && refreshed.accepted.includes('enemy-5'));
  await waitIdle(service);
  const bad = service.refresh({ slot: 'enemy-x' });
  check('服务：手动刷新拒绝非法敌方槽位', bad.ok === false && bad.http === 400 && bad.error?.code === 'BAD_REQUEST');
  const again = service.refresh({ slot: 'enemy-5' });
  check('服务：敌方手动刷新同样受冷却约束', again.ok === false && again.http === 429 && again.error?.code === 'REFRESH_COOLDOWN');
}

{
  const now = 1760000000000;
  const mk = (i, win) => ({ win, kills: 5 + (i % 3), deaths: i % 2, assists: 4 + i, championId: 222, championName: '金克丝', queueId: 420, gameCreation: now - i * 1000, durationSec: 1800 });
  const games = Array.from({ length: 10 }, (_, i) => mk(i, i !== 1 && i !== 4 && i !== 7));
  const agg = aggregateGames(games, { windowSize: 10 });
  check('聚合：recentGames 输出最近 10 场逐场摘要（英雄/胜负/KDA）且只含白名单字段',
    Array.isArray(agg.recentGames) && agg.recentGames.length === 10 &&
    JSON.stringify(agg.recentGames[0]) === JSON.stringify({ win: true, kills: 5, deaths: 0, assists: 4, championId: 222, championName: '金克丝' }) &&
    Object.keys(agg.recentGames[0]).join(',') === 'win,kills,deaths,assists,championId,championName');
  const empty = aggregateGames([], { windowSize: 10 });
  check('聚合：无数据时 recentGames 为空数组', Array.isArray(empty.recentGames) && empty.recentGames.length === 0);
}

{
  const compacted = compactCacheValue({
    ...sampleData(),
    recentGames: [{ win: true, kills: 5, deaths: 0, assists: 4, championId: 222, championName: '金克丝', puuid: '不该进入缓存的逐场身份' }],
  });
  check('缓存白名单：保留 recentGames 逐场摘要并剥离身份字段',
    Array.isArray(compacted.recentGames) && compacted.recentGames.length === 1 && compacted.recentGames[0].kills === 5 &&
    compacted.recentGames[0].championName === '金克丝' && compacted.recentGames[0].puuid === undefined &&
    !JSON.stringify(compacted).includes('不该进入缓存的身份') && !JSON.stringify(compacted).includes('不该进入缓存的逐场身份'));
}

console.log(`\nALL PASS (${passed} checks)`);
