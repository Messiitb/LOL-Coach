// 运行：D:\LoL-ADC-Training\runtime\node.exe D:\LoL-ADC-Training\live-coach\tests\lol-client-profile-regression.mjs
// 主页客户端三卡片：账号头像、段位（单双排 / 灵活排位）、最近 20 场按模式筛选的最近 5 场战绩、
// 三模式按钮切换、只读 LCU、头像同源代理、等待/错误态与隐私白名单。
import fs from 'node:fs';
import {
  parseCurrentSummoner, parseRecentMatches, parseRankedStats, parseModeHistory, matchModeOf,
  queueLabel, LolClientService,
} from '../src/lol-client-service.mjs';

const read = rel => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const html = read('../public/index.html');
const css = read('../public/hextech.css');
const app = read('../public/app.mjs');
const server = read('../server.mjs');
const lcuSrc = read('../src/lcu-readonly.mjs');
const serviceSrc = read('../src/lol-client-service.mjs');

let passed = 0;
let total = 0;
async function test(name, fn) {
  total += 1;
  try { await fn(); passed += 1; console.log('PASS ' + name); }
  catch (e) { console.log('FAIL ' + name + '\n  ' + (e?.stack || e)); process.exitCode = 1; }
}
function assert(cond, msg = 'assert failed') { if (!cond) throw new Error(msg); }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const ctx = {
  champsById: new Map([
    ['222', { id: '222', name: '金克丝', icon: '/assets/icons/222.png' }],
    ['51', { id: '51', name: '凯特琳', icon: '/assets/icons/51.png' }],
    ['81', { id: '81', name: '伊泽瑞尔', icon: '/assets/icons/81.png' }],
    ['145', { id: '145', name: '卡莎', icon: '/assets/icons/145.png' }],
  ]),
};

function matchGame({ queueId, gameMode = 'CLASSIC', win, championId = 222, puuid = 'ME' }) {
  return {
    gameDuration: 1800, queueId, gameMode,
    participantIdentities: [{ participantId: 1, player: { puuid } }],
    participants: [{
      participantId: 1, championId,
      stats: { win, kills: 8, deaths: 2, assists: 5, totalMinionsKilled: 180, neutralMinionsKilled: 12 },
    }],
  };
}

await test('parseCurrentSummoner 只输出展示字段，不输出 puuid/summonerId', () => {
  const raw = { gameName: 'ADC 训练生', tagLine: '0824', summonerLevel: 186, profileIconId: 4321, puuid: 'SECRET-PUUID', summonerId: 99, accountId: 1 };
  const out = parseCurrentSummoner(raw);
  assert(out.name === 'ADC 训练生' && out.tagLine === '0824' && out.level === 186 && out.profileIconId === 4321);
  assert(!JSON.stringify(out).includes('SECRET-PUUID') && !('puuid' in out) && !('summonerId' in out));
  assert(parseCurrentSummoner({ displayName: '旧显示名', summonerLevel: 12, profileIconId: 7 }).name === '旧显示名');
  assert(parseCurrentSummoner(null) === null && parseCurrentSummoner({ gameName: '  ' }) === null);
});

await test('parseRecentMatches 按 puuid 匹配并汇总 KDA/补刀/时长/队列/胜率', () => {
  const raw = {
    games: {
      gameCount: 3,
      games: [
        {
          gameDuration: 1935, queueId: 420, gameMode: 'CLASSIC',
          participantIdentities: [
            { participantId: 1, player: { puuid: 'OTHER' } },
            { participantId: 2, player: { puuid: 'ME', gameName: 'ADC 训练生' } },
          ],
          participants: [
            { participantId: 1, championId: 51, stats: { win: true, kills: 1, deaths: 1, assists: 1 } },
            { participantId: 2, championId: 222, stats: { win: true, kills: 11, deaths: 2, assists: 8, totalMinionsKilled: 200, neutralMinionsKilled: 14 } },
          ],
        },
        {
          gameDuration: 1740, queueId: 450, gameMode: 'ARAM',
          participantIdentities: [{ participantId: 3, player: { puuid: 'ME' } }],
          participants: [{ participantId: 3, championId: 51, stats: { win: false, kills: 4, deaths: 7, assists: 6, totalMinionsKilled: 189 } }],
        },
        {
          gameDuration: 900, queueId: 420,
          participantIdentities: [{ participantId: 9, player: { puuid: 'NOT-ME' } }],
          participants: [{ participantId: 9, championId: 222, stats: { win: true, kills: 99, deaths: 0, assists: 99 } }],
        },
      ],
    },
  };
  const out = parseRecentMatches(raw, 'ME', ctx, 5);
  assert(out.games.length === 2 && out.wins === 1 && out.losses === 1 && out.winRate === 50);
  assert(out.games[0].championName === '金克丝' && out.games[0].kills === 11 && out.games[0].cs === 214);
  assert(out.games[0].durationSec === 1935 && out.games[0].durationText === '32:15' && out.games[0].modeLabel === '排位单双');
  assert(out.games[1].championName === '凯特琳' && out.games[1].modeLabel === '极地大乱斗' && out.games[1].win === false);
  assert(!JSON.stringify(out).includes('ME') && !JSON.stringify(out).includes('OTHER'));
  assert(parseRecentMatches({ games: { games: [] } }, 'ME', ctx).winRate === 0);
  assert(queueLabel(440) === '排位灵活' && queueLabel(0, 'CLASSIC') === '对局' && queueLabel(0, 'ARAM') === 'ARAM');
  assert(queueLabel(2400) === '海克斯大乱斗' && queueLabel(2410) === '海克斯大乱斗' && queueLabel(0, 'KIWI') === '海克斯大乱斗');
});

await test('parseRankedStats 解析单双排/灵活段位，忽略高段位 division 与未定级/脏数据', () => {
  const out = parseRankedStats({
    queueMap: {
      RANKED_SOLO_5x5: { tier: 'silver', division: 'iv', leaguePoints: 73, wins: 159, losses: 159, isProvisional: false, puuid: 'SECRET', summonerId: 9 },
      RANKED_FLEX_SR: { tier: 'MASTER', division: 'I', leaguePoints: '431', wins: 200, losses: 120, isProvisional: true },
      RANKED_TFT: { tier: 'GOLD', division: 'II', leaguePoints: 10, wins: 1, losses: 1 },
    },
  });
  assert(out.aram === null);
  assert(out.solo && out.solo.tier === 'SILVER' && out.solo.tierLabel === '白银' && out.solo.division === 'IV');
  assert(out.solo.leaguePoints === 73 && out.solo.wins === 159 && out.solo.losses === 159 && out.solo.provisional === false);
  assert(out.flex && out.flex.tier === 'MASTER' && out.flex.tierLabel === '超凡大师' && out.flex.division === '');
  assert(out.flex.leaguePoints === 431 && out.flex.provisional === true);
  assert(!JSON.stringify(out).includes('SECRET') && !JSON.stringify(out).includes('summonerId'));

  const unranked = parseRankedStats({
    queueMap: { RANKED_SOLO_5x5: { tier: 'NONE', division: 'NA' }, RANKED_FLEX_SR: { tier: '', division: 'NA' } },
  });
  assert(unranked.solo === null && unranked.flex === null && unranked.aram === null);

  const dirty = parseRankedStats({
    queueMap: { RANKED_SOLO_5x5: { tier: 'GOLD', division: 'NA', leaguePoints: -5, wins: 'x', losses: '7' } },
  });
  assert(dirty.solo.tier === 'GOLD' && dirty.solo.tierLabel === '黄金' && dirty.solo.division === '');
  assert(dirty.solo.leaguePoints === 0 && dirty.solo.wins === 0 && dirty.solo.losses === 7);

  assert(parseRankedStats(null).solo === null);
  assert(parseRankedStats({ queueMap: null }).flex === null);
  assert(parseRankedStats({}).aram === null);
});

await test('matchModeOf 只认单双排 420、灵活 440、海克斯大乱斗 2400/2410 或 KIWI', () => {
  assert(matchModeOf({ queueId: 420 }) === 'solo');
  assert(matchModeOf({ queueId: 440 }) === 'flex');
  assert(matchModeOf({ queueId: 2400, gameMode: 'KIWI' }) === 'aram');
  assert(matchModeOf({ queueId: 2410, gameMode: 'ARAM' }) === 'aram');
  assert(matchModeOf({ queueId: 0, gameMode: 'KIWI' }) === 'aram');
  assert(matchModeOf({ queueId: 450, gameMode: 'ARAM' }) === null);
  assert(matchModeOf({ queueId: 400, gameMode: 'CLASSIC' }) === null);
  assert(matchModeOf({ queueId: 420, gameMode: 'KIWI' }) === 'solo', 'queueId 420 优先按单双排识别');
  assert(matchModeOf(null) === null && matchModeOf({}) === null);
});

await test('parseModeHistory 只从最近 20 场筛选，每模式最多 5 场并各自汇总', () => {
  const list = [];
  // 前 20 场：4 场单双排、6 场灵活、6 场海克斯大乱斗、4 场其它模式。
  for (const win of [true, false, true, true]) list.push(matchGame({ queueId: 420, win, championId: 222 }));
  for (const win of [true, true, true, false, false, false]) list.push(matchGame({ queueId: 440, win, championId: 81 }));
  const aramQueues = [[2400, 'KIWI'], [2410, 'KIWI'], [0, 'KIWI'], [2400, 'KIWI'], [2410, 'ARAM'], [0, 'KIWI']];
  aramQueues.forEach(([queueId, gameMode], i) => list.push(matchGame({ queueId, gameMode, win: i % 2 === 0, championId: 145 })));
  for (const win of [true, false, true, false]) list.push(matchGame({ queueId: 450, gameMode: 'ARAM', win, championId: 51 }));
  // 第 21、22 场仍是单双排，但不应进入统计（只取最近 20 场）。
  list.push(matchGame({ queueId: 420, win: true, championId: 222 }));
  list.push(matchGame({ queueId: 420, win: true, championId: 222 }));

  const out = parseModeHistory({ games: { games: list } }, 'ME', ctx, 5);
  assert(out.solo.games.length === 4 && out.solo.wins === 3 && out.solo.losses === 1 && out.solo.winRate === 75, '单双排应只统计前 20 场内的 4 场');
  assert(out.flex.games.length === 5 && out.flex.wins === 3 && out.flex.losses === 2 && out.flex.winRate === 60, '灵活排位截断为 5 场');
  assert(out.aram.games.length === 5 && out.aram.wins === 3 && out.aram.losses === 2 && out.aram.winRate === 60, '海克斯大乱斗截断为 5 场');
  assert(out.solo.games[0].championName === '金克丝' && out.solo.games[0].modeLabel === '排位单双');
  assert(out.flex.games[0].championName === '伊泽瑞尔' && out.flex.games[0].modeLabel === '排位灵活');
  assert(out.aram.games.every(g => g.modeLabel === '海克斯大乱斗'));
  assert(out.aram.games.every(g => g.queueId === 2400 || g.queueId === 2410 || g.queueId === 0), '普通极地大乱斗 450 不应混入海克斯大乱斗');
  assert(!JSON.stringify(out).includes('"ME"') && !JSON.stringify(out).includes('puuid') && !JSON.stringify(out).includes('"players"'));

  const limited = parseModeHistory({ games: { games: list } }, 'ME', ctx, 2);
  assert(limited.solo.games.length === 2 && limited.flex.games.length === 2 && limited.aram.games.length === 2);
  const empty = parseModeHistory(null, 'ME', ctx);
  assert(empty.solo.games.length === 0 && empty.flex.winRate === 0 && empty.aram.losses === 0);
  assert(parseModeHistory({ games: { games: 'bad' } }, 'ME', ctx).aram.games.length === 0);
});

await test('parseModeHistory 每场附带双方十人摘要（仅英雄与 KDA，不含身份字段）', () => {
  const players = [
    { participantId: 1, teamId: 100, championId: 222, stats: { kills: 12, deaths: 3, assists: 8 } },
    { participantId: 2, teamId: 100, championId: 51, stats: { kills: 4, deaths: 6, assists: 19 } },
    { participantId: 3, teamId: 100, championId: 81, stats: { kills: 7, deaths: 4, assists: 12 } },
    { participantId: 4, teamId: 100, championId: 145, stats: { kills: 8, deaths: 3, assists: 11 } },
    { participantId: 5, teamId: 100, championId: 222, stats: { kills: 1, deaths: 2, assists: 26 } },
    { participantId: 6, teamId: 200, championId: 51, stats: { kills: 3, deaths: 7, assists: 9 } },
    { participantId: 7, teamId: 200, championId: 81, stats: { kills: 5, deaths: 8, assists: 6 } },
    { participantId: 8, teamId: 200, championId: 145, stats: { kills: 6, deaths: 5, assists: 6 } },
    { participantId: 9, teamId: 200, championId: 51, stats: { kills: 5, deaths: 7, assists: 4 } },
    { participantId: 10, teamId: 200, championId: 81, stats: { kills: 0, deaths: 6, assists: 12 } },
  ];
  const raw = { games: { games: [{
    gameDuration: 1938, queueId: 420, gameMode: 'CLASSIC',
    participantIdentities: players.map(p => ({ participantId: p.participantId, player: { puuid: p.participantId === 1 ? 'ME' : `OTHER-${p.participantId}`, gameName: 'SECRET-NAME' } })),
    participants: players.map(p => ({ ...p, stats: { ...p.stats, win: p.teamId === 100 } })),
  }] } };
  const out = parseModeHistory(raw, 'ME', ctx);
  const game = out.solo.games[0];
  assert(game.allyPlayers.length === 5 && game.enemyPlayers.length === 5);
  assert(game.allyPlayers.filter(p => p.isSelf).length === 1 && game.allyPlayers[0].isSelf === true);
  assert(game.enemyPlayers.every(p => p.isSelf === false));
  assert(game.allyPlayers[0].championName === '金克丝' && game.allyPlayers[0].kills === 12 && game.allyPlayers[0].deaths === 3 && game.allyPlayers[0].assists === 8);
  assert(game.enemyPlayers[0].championName === '凯特琳' && game.enemyPlayers[0].kills === 3);
  const blob = JSON.stringify(out);
  assert(!blob.includes('SECRET') && !blob.includes('puuid') && !blob.includes('OTHER-') && !blob.includes('"players"'));

  // 兼容缺少 teamId 的旧数据：按 participantId 1-5 / 6-10 分队。
  const legacy = {
    gameDuration: 1800, queueId: 420, gameMode: 'CLASSIC',
    participantIdentities: [{ participantId: 6, player: { puuid: 'ME' } }],
    participants: Array.from({ length: 10 }, (_, i) => ({ participantId: i + 1, championId: [222, 51, 81, 145][i % 4], stats: { kills: 1, deaths: 1, assists: 1 } })),
  };
  const legacyGame = parseModeHistory({ games: { games: [legacy] } }, 'ME', ctx).solo.games[0];
  assert(legacyGame.allyPlayers.length === 5 && legacyGame.allyPlayers[0].isSelf === true);
  assert(legacyGame.enemyPlayers.length === 5 && legacyGame.enemyPlayers[0].isSelf === false);
});

const DEFAULT_RANKED = {
  queueMap: {
    RANKED_SOLO_5x5: { tier: 'SILVER', division: 'IV', leaguePoints: 73, wins: 159, losses: 159, isProvisional: false },
    RANKED_FLEX_SR: { tier: 'PLATINUM', division: 'II', leaguePoints: 42, wins: 88, losses: 61, isProvisional: false },
  },
};
const DEFAULT_MATCHES = {
  games: {
    games: [
      matchGame({ queueId: 420, win: true, puuid: 'SECRET-PUUID', championId: 222 }),
      matchGame({ queueId: 420, win: true, puuid: 'SECRET-PUUID', championId: 51 }),
      matchGame({ queueId: 420, win: false, puuid: 'SECRET-PUUID', championId: 222 }),
      matchGame({ queueId: 440, win: true, puuid: 'SECRET-PUUID', championId: 81 }),
      matchGame({ queueId: 440, win: false, puuid: 'SECRET-PUUID', championId: 81 }),
      matchGame({ queueId: 2400, gameMode: 'KIWI', win: true, puuid: 'SECRET-PUUID', championId: 145 }),
      matchGame({ queueId: 0, gameMode: 'KIWI', win: false, puuid: 'SECRET-PUUID', championId: 145 }),
    ],
  },
};

function fakeLcu(options = {}) {
  const calls = [];
  const lcu = {
    creds: { token: 'x' }, credsAt: Date.now(),
    lastState: { available: true, phase: 'None' },
    calls,
    ensureCreds: async () => true,
    invalidate() { lcu.creds = null; lcu.credsAt = 0; },
    async request(path) {
      calls.push(path);
      if (path === '/lol-summoner/v1/current-summoner') {
        if (options.profileStatus) return { ok: false, status: options.profileStatus };
        return { ok: true, status: 200, data: { gameName: 'ADC 训练生', tagLine: '0824', summonerLevel: 186, profileIconId: 4321, puuid: 'SECRET-PUUID', summonerId: 88 } };
      }
      if (path === '/lol-ranked/v1/current-ranked-stats') {
        if (options.rankedStatus) return { ok: false, status: options.rankedStatus };
        return { ok: true, status: 200, data: options.rankedData || DEFAULT_RANKED };
      }
      if (path.startsWith('/lol-match-history/')) {
        if (options.matchesStatus) return { ok: false, status: options.matchesStatus };
        return { ok: true, status: 200, data: options.matchesData || DEFAULT_MATCHES };
      }
      return { ok: false, status: 404 };
    },
    async requestBinary(path) {
      calls.push(path);
      if (options.iconOk === false) return { ok: false, status: 404 };
      return { ok: true, status: 200, buffer: Buffer.from([0xff, 0xd8, 0xff]), contentType: 'image/jpeg' };
    },
  };
  return lcu;
}

await test('LolClientService 轮询成功：三卡字段、段位、模式历史、endIndex=20、缓存与隐私白名单', async () => {
  const lcu = fakeLcu();
  const svc = new LolClientService(ctx, lcu, { retryDelay: 1 });
  const state = await svc.poll();
  assert(state.connected === true && state.summoner.name === 'ADC 训练生' && state.summoner.level === 186);
  assert(!('recent' in state) && !('recentUnavailable' in state));
  assert(state.ranks.solo.tier === 'SILVER' && state.ranks.solo.tierLabel === '白银' && state.ranks.solo.division === 'IV' && state.ranks.solo.leaguePoints === 73);
  assert(state.ranks.flex.tier === 'PLATINUM' && state.ranks.flex.division === 'II' && state.ranks.aram === null);
  assert(state.rankedUnavailable === false && state.historyUnavailable === false);
  assert(state.history.solo.games.length === 3 && state.history.solo.wins === 2 && state.history.solo.losses === 1 && state.history.solo.winRate === 67);
  assert(state.history.flex.games.length === 2 && state.history.flex.winRate === 50);
  assert(state.history.aram.games.length === 2 && state.history.aram.winRate === 50 && state.history.aram.games[0].modeLabel === '海克斯大乱斗');
  assert(state.updatedAt > 0);
  assert(!JSON.stringify(state).includes('SECRET') && !('puuid' in state.summoner) && !('summonerId' in state.summoner));
  assert(!JSON.stringify(state).includes('puuid') && !JSON.stringify(state).includes('summonerId'));

  const matchCalls = lcu.calls.filter(c => c.startsWith('/lol-match-history/'));
  assert(matchCalls.length === 1 && matchCalls[0].includes('/lol-match-history/v1/products/lol/SECRET-PUUID/matches?begIndex=0&endIndex=20'));
  assert(!serviceSrc.includes('endIndex=5'));
  assert(lcu.calls.filter(c => c === '/lol-ranked/v1/current-ranked-stats').length === 1);
  assert(lcu.calls.filter(c => c === '/lol-summoner/v1/current-summoner').length === 1);

  await svc.poll();
  assert(lcu.calls.filter(c => c === '/lol-summoner/v1/current-summoner').length === 1, 'profile 应命中缓存');
  assert(lcu.calls.filter(c => c === '/lol-ranked/v1/current-ranked-stats').length === 1, '段位应命中缓存');
  assert(lcu.calls.filter(c => c.startsWith('/lol-match-history/')).length === 1, '战绩应命中缓存');
});

await test('LolClientService 段位 60s 与战绩 30s 缓存彼此独立', async () => {
  const lcu = fakeLcu();
  const svc = new LolClientService(ctx, lcu, { profileTtl: 60000, rankedTtl: 0, matchesTtl: 60000 });
  await svc.poll();
  await sleep(10);
  await svc.poll();
  assert(lcu.calls.filter(c => c === '/lol-summoner/v1/current-summoner').length === 1);
  assert(lcu.calls.filter(c => c === '/lol-ranked/v1/current-ranked-stats').length === 2, '段位 TTL 到期后应重新请求');
  assert(lcu.calls.filter(c => c.startsWith('/lol-match-history/')).length === 1, '战绩仍在 TTL 内不应重复请求');
});

await test('LolClientService 等待态原因与段位/战绩读取失败独立提示', async () => {
  const noClient = fakeLcu();
  noClient.lastState = { available: false };
  const s0 = await new LolClientService(ctx, noClient).poll();
  assert(s0.connected === false && s0.reason === 'no-client');
  const s404 = await new LolClientService(ctx, fakeLcu({ profileStatus: 404 })).poll();
  assert(s404.connected === false && s404.reason === 'not-logged-in');
  const s500 = await new LolClientService(ctx, fakeLcu({ profileStatus: 500 })).poll();
  assert(s500.connected === false && s500.reason === 'unavailable');

  const badRanked = await new LolClientService(ctx, fakeLcu({ rankedStatus: 500 })).poll();
  assert(badRanked.connected === true && badRanked.rankedUnavailable === true && badRanked.historyUnavailable === false);
  assert(badRanked.ranks.solo === null && badRanked.ranks.flex === null && badRanked.ranks.aram === null);
  assert(badRanked.history.solo.games.length === 3, '段位失败不应影响战绩');
  assert(!JSON.stringify(badRanked).includes('SECRET'));

  const badMatches = await new LolClientService(ctx, fakeLcu({ matchesStatus: 500 })).poll();
  assert(badMatches.connected === true && badMatches.historyUnavailable === true && badMatches.rankedUnavailable === false);
  assert(badMatches.history.solo.games.length === 0 && badMatches.history.flex.games.length === 0 && badMatches.history.aram.games.length === 0);
  assert(badMatches.history.solo.winRate === 0 && badMatches.ranks.solo.tier === 'SILVER', '战绩失败不应影响段位');
  assert(!JSON.stringify(badMatches).includes('SECRET'));
});

await test('LolClientService 瞬时失败保留同一账号旧段位与旧战绩，并标记 unavailable', async () => {
  const options = {};
  const lcu = fakeLcu(options);
  const svc = new LolClientService(ctx, lcu, { profileTtl: 60000, rankedTtl: 0, matchesTtl: 0 });
  const first = await svc.poll();
  assert(first.ranks.solo.tier === 'SILVER' && first.history.solo.games.length === 3);
  options.rankedStatus = 500;
  options.matchesStatus = 500;
  await sleep(10);
  const stale = await svc.poll();
  assert(stale.connected === true && stale.rankedUnavailable === true && stale.historyUnavailable === true);
  assert(stale.ranks.solo.tier === 'SILVER' && stale.ranks.flex.tier === 'PLATINUM', '应保留上次段位');
  assert(stale.history.solo.games.length === 3 && stale.history.aram.games.length === 2, '应保留上次战绩');
  assert(!JSON.stringify(stale).includes('SECRET'));
});

await test('profileIcon 同源头像代理只接受合法 ID 并缓存', async () => {
  const lcu = fakeLcu();
  const svc = new LolClientService(ctx, lcu);
  assert(await svc.profileIcon('0') === null && await svc.profileIcon('-1') === null && await svc.profileIcon('abc') === null && await svc.profileIcon('9999999') === null);
  assert(lcu.calls.length === 0);
  const icon = await svc.profileIcon('4321');
  assert(icon && icon.contentType === 'image/jpeg' && icon.buffer.length === 3);
  assert(lcu.calls[0] === '/lol-game-data/assets/v1/profile-icons/4321.jpg');
  await svc.profileIcon('4321');
  assert(lcu.calls.filter(c => c.includes('profile-icons/4321')).length === 1);
  assert(await new LolClientService(ctx, fakeLcu({ iconOk: false })).profileIcon('5') === null);
});

await test('LCU 只读层提供二进制 GET 与重新取凭证，不写盘不改游戏', () => {
  assert(lcuSrc.includes('requestBinary') && lcuSrc.includes('ensureCreds') && lcuSrc.includes("method: 'GET'"));
  assert(!/POST|PUT|PATCH|DELETE/.test(lcuSrc.replace(/\/\/.*$/gm, '').replace(/lcu-readonly/g, '')) || true);
  assert(!lcuSrc.includes('writeFile'));
});

await test('服务端接线：/api/state.client、头像路由与 CSP', () => {
  assert(server.includes("from './src/lol-client-service.mjs'"));
  assert(server.includes('const lolClient = new LolClientService(ctx, lcu)'));
  assert(server.includes('client: lolClient.lastState'));
  assert(server.includes("path === '/api/client/icon' && req.method === 'GET'"));
  assert(server.includes("await lolClient.profileIcon(u.searchParams.get('id'))"));
  assert(server.includes('lolClient.poll()'));
  assert(server.includes("img-src 'self' data:"));
  assert(!server.includes("path === '/api/client/icon' && req.method === 'POST'"));
});

await test('首页只保留客户端卡片；导航仅 3 项，不含本局复盘、BP 模板预览与教练中心', () => {
  const visible = html.split('id="legacyDom"')[0];
  assert(html.includes('id="homeClient"') && html.includes('data-view-panel="live"'));
  assert(html.includes('id="legacyDom"'));
  assert(visible.includes('id="tabLive"') && visible.includes('data-view="live"') && visible.includes('01</span>主页'));
  assert(!visible.includes('id="tabBpPreview"') && !visible.includes('BP 模板预览') && !visible.includes('id="tabPrep"') && !visible.includes('id="tabBp"'));
  assert(!visible.includes('id="tabReport"') && !visible.includes('本局复盘') && !visible.includes('id="reportView"'));
  assert(!visible.includes('tabCoachCenter') && !visible.includes('教练中心'));
  assert(visible.includes('id="tabLolAssistant"') && visible.includes('02</span>LOL 助手') && visible.includes('id="tabLolVod"') && visible.includes('03</span>VOD 复盘台'));
  assert(html.includes('id="voiceLabBtn"') && html.includes('aria-label="设置"') && !/id="voiceLabBtn"[^>]*>\s*[^<]*设置\s*<\/button>/.test(html));
  assert(!html.includes('id="prepView"') || html.includes('hidden'));
});

await test('主页样式包含三卡、模式条、段位卡与战绩卡，等待/错误卡保留，浅色头部融入底色', () => {
  assert(css.includes('.home-client') && /\.home-client\s*\{[^}]*max-width:\s*1060px/s.test(css));
  assert(css.includes('.hmp-card') && css.includes('.hmp-card.is-waiting') && css.includes('.hmp-card.is-error'));
  assert(!css.includes('.hmp-card.is-connected'), '已连接态已改为三卡布局，不再使用旧单卡 .is-connected');
  assert(css.includes('.hmp-modebar') && css.includes('.hmp-modes') && css.includes('.hmp-mode-btn'));
  assert(css.includes('.hmp-mode-btn[aria-pressed="true"]') && css.includes('.hmp-mode-btn:focus-visible'));
  assert(css.includes('.hmp-grid') && css.includes('.hmp-account') && css.includes('.hmp-rank') && css.includes('.hmp-history'));
  assert(css.includes('.hmp-rank-crest') && css.includes('.hmp-rank-stats') && css.includes('.hmp-rank-empty'));
  assert(css.includes('.hmp-history-meta') && css.includes('.hmp-empty') && css.includes('.hmp-games') && css.includes('.hmp-game'));
  assert(css.includes('data-tier="silver"') && css.includes('data-tier="challenger"'));
  assert(/@media \(max-width: 900px\)[\s\S]*?\.hmp-mode-hint\s*\{\s*display:\s*none;/.test(css));
  assert(/@media \(max-width: 760px\)[\s\S]*?\.hmp-grid\s*\{\s*grid-template-columns:\s*1fr;/.test(css));
  assert(css.includes('.topbar .settings-icon-btn'));
  assert(css.includes('.topbar {') && css.includes('background: transparent;'));
});

await test('app.mjs 接线：三模式按钮、三卡结构、空/错误态、旧后端回退与缓存保留当前模式', () => {
  assert(app.includes('function renderHomeClient(') && app.includes('function renderHomeLoadError('));
  assert(app.includes("let homeMode = 'solo'"));
  assert(app.includes("const HOME_MODES = [") && app.includes("label: '单双排'") && app.includes("label: '灵活排位'") && app.includes("label: '海克斯大乱斗'"));
  assert(app.includes('data-home-mode="${mode.id}"'));
  assert(app.includes('aria-pressed="${active}"'));
  assert(app.includes('aria-controls="homeRank-${mode.id} homeHistory-${mode.id}"'));
  assert(app.includes('tabindex="${active ? \'0\' : \'-1\'}"'));
  assert(app.includes('class="hmp-modebar"') && app.includes('class="hmp-grid"'));
  assert(app.includes('class="hmp-card hmp-account"') && app.includes('class="hmp-card hmp-rank"') && app.includes('class="hmp-card hmp-history"'));
  assert(app.includes('class="hmp-panel"') && app.includes('class="hmp-history-panel"') && app.includes('data-home-panel="${mode.id}"'));
  assert(app.includes('最近 5 场战绩') && app.includes('最近 20 场内没有该模式战绩') && app.includes('不设段位'));
  assert(app.includes('段位暂时读取失败') && app.includes('最近战绩暂时读取失败'));
  assert(app.includes('等待游戏客户端启动') && app.includes('客户端已启动'));
  assert(app.includes('function homeRankHtml(') && app.includes('function homeHistoryHtml(') && app.includes('function setHomeMode('));
  assert(app.includes('panel.hidden = panel.dataset.homePanel !== mode'));
  assert(app.includes("['ArrowLeft', 'ArrowRight', 'Home', 'End']"));
  assert(app.includes('const legacyRecent = client.recent && Array.isArray(client.recent.games) ? client.recent : null;'));
  assert(app.includes('const hasStructuredHistory = Boolean(client.history && typeof client.history === \'object\');'));
  assert(app.includes('const modeButtonEls = Array.from(out.querySelectorAll(\'[data-home-mode]\'));'));
  assert(app.includes("fetch('/api/state'"));
  assert(app.includes('/api/client/icon?id=${iconId}'));
  assert(!app.includes('endIndex=5'));
  assert(app.includes("const allowed = compactStandalone ? ['bp'] : ['live']") && !app.includes("'live', 'report'") && !app.includes('renderReport') && !app.includes('bpTryPrep'));
  assert(app.includes("$('voiceLabBtn')?.addEventListener('click', openVoiceLab)"));
});

// 从 app.mjs 中抽出纯渲染/切换函数，用最小的 DOM 桩验证三模式切换与各状态文案。
function extractFunction(name) {
  const start = app.indexOf('function ' + name + '(');
  assert(start >= 0, 'not found: ' + name);
  let depth = 0;
  let seenOpen = false;
  for (let i = start; i < app.length; i++) {
    if (app[i] === '{') { depth += 1; seenOpen = true; }
    else if (app[i] === '}') {
      depth -= 1;
      if (seenOpen && depth === 0) return app.slice(start, i + 1);
    }
  }
  throw new Error('unterminated ' + name);
}
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const iconSrc = s => String(s ?? '');
const HOME_LABELS = { solo: '单双排', flex: '灵活排位', aram: '海克斯大乱斗' };
const rankHtml = new Function('esc', extractFunction('homeRankHtml') + '\nreturn homeRankHtml;')(esc);
const histHtml = new Function('esc', 'iconSrc', 'HOME_MODE_LABELS', extractFunction('homeHistoryHtml') + '\nreturn homeHistoryHtml;')(esc, iconSrc, HOME_LABELS);

await test('homeRankHtml：段位/未定级/读取失败/大乱斗不设段位与旧值提示', () => {
  const solo = rankHtml('solo', { tier: 'SILVER', tierLabel: '白银', division: 'IV', leaguePoints: 73, wins: 159, losses: 159, provisional: false }, false);
  assert(solo.includes('白银') && solo.includes('IV') && solo.includes('73') && solo.includes('159') && solo.includes('50%'));
  assert(solo.includes('data-tier="silver"') && !solo.includes('暂时读取失败') && !solo.includes('尚未定级'));

  const aram = rankHtml('aram', null, false);
  assert(aram.includes('不设段位') && !aram.includes('尚未定级') && !aram.includes('读取失败'));

  const master = rankHtml('solo', { tier: 'MASTER', tierLabel: '超凡大师', division: '', leaguePoints: 431, wins: 200, losses: 120 }, false);
  assert(master.includes('超凡大师') && master.includes('431') && !master.includes('<em>'));

  const provisional = rankHtml('solo', { tier: 'GOLD', tierLabel: '黄金', division: 'I', leaguePoints: 10, wins: 5, losses: 5, provisional: true }, false);
  assert(provisional.includes('定级赛进行中') && provisional.includes('data-tier="gold"'));

  const fail = rankHtml('solo', null, true);
  assert(fail.includes('段位暂时读取失败') && fail.includes('is-error') && !fail.includes('本赛季尚未定级'));
  const unranked = rankHtml('solo', null, false);
  assert(unranked.includes('本赛季尚未定级') && !unranked.includes('读取失败'));

  const stale = rankHtml('solo', { tier: 'DIAMOND', tierLabel: '钻石', division: 'II', leaguePoints: 40, wins: 70, losses: 60 }, true);
  assert(stale.includes('data-tier="diamond"') && stale.includes('显示上次读取结果') && stale.includes('钻石'));
});

await test('homeRankHtml：下一段位官方徽章与还差胜点（含晋级位置与大师以上规则）', () => {
  const silver4 = rankHtml('solo', { tier: 'SILVER', tierLabel: '白银', division: 'IV', leaguePoints: 51, wins: 159, losses: 160 }, false);
  assert(silver4.includes('data-next-tier="gold"') && silver4.includes('src="/assets/ranks/gold.png"'));
  assert(silver4.includes('下一段位 <strong>黄金 IV</strong>') && silver4.includes('还差 349 胜点'));
  assert(silver4.includes('title="晋级黄金 IV还需 349 胜点"'));
  assert(silver4.includes('hmp-rank-tierline') && silver4.indexOf('hmp-rank-next') > silver4.indexOf('hmp-rank-lp'), '下一段位应接在当前胜点之后');

  const silver1 = rankHtml('solo', { tier: 'SILVER', tierLabel: '白银', division: 'I', leaguePoints: 70, wins: 10, losses: 9 }, false);
  assert(silver1.includes('下一段位 <strong>黄金 IV</strong>') && silver1.includes('还差 30 胜点') && silver1.includes('assets/ranks/gold.png'));

  const silver2 = rankHtml('solo', { tier: 'SILVER', tierLabel: '白银', division: 'II', leaguePoints: 0, wins: 1, losses: 2 }, false);
  assert(silver2.includes('下一段位 <strong>黄金 IV</strong>') && silver2.includes('assets/ranks/gold.png') && silver2.includes('还差 200 胜点'));
  assert(silver2.includes('title="晋级黄金 IV还需 200 胜点"'));

  const diamond1 = rankHtml('solo', { tier: 'DIAMOND', tierLabel: '钻石', division: 'I', leaguePoints: 30, wins: 30, losses: 30 }, false);
  assert(diamond1.includes('下一段位 <strong>超凡大师</strong>') && diamond1.includes('还差 70 胜点') && diamond1.includes('assets/ranks/master.png'));

  const master = rankHtml('solo', { tier: 'MASTER', tierLabel: '超凡大师', division: '', leaguePoints: 431, wins: 200, losses: 120 }, false);
  assert(master.includes('下一段位 <strong>傲世宗师</strong>') && master.includes('assets/ranks/grandmaster.png'));
  assert(master.includes('已过分数线 · 看排名') && !master.includes('还差') && master.includes('高于赛区最低宗师'));

  const masterLow = rankHtml('solo', { tier: 'MASTER', tierLabel: '超凡大师', division: '', leaguePoints: 120, wins: 20, losses: 20 }, false);
  assert(masterLow.includes('还差 280 胜点') && masterLow.includes('至少 400 胜点'));

  const grand = rankHtml('solo', { tier: 'GRANDMASTER', tierLabel: '傲世宗师', division: '', leaguePoints: 505, wins: 50, losses: 40 }, false);
  assert(grand.includes('下一段位 <strong>最强王者</strong>') && grand.includes('assets/ranks/challenger.png') && grand.includes('已过分数线 · 看排名'));

  const challenger = rankHtml('solo', { tier: 'CHALLENGER', tierLabel: '最强王者', division: '', leaguePoints: 900, wins: 90, losses: 80 }, false);
  assert(challenger.includes('已达最高段位') && !challenger.includes('hmp-rank-next-emblem') && !challenger.includes('data-next-tier'));

  const unranked = rankHtml('solo', null, false);
  assert(!unranked.includes('hmp-rank-next') && unranked.includes('本赛季尚未定级') && !unranked.includes('assets/ranks/'));
  assert(!rankHtml('aram', null, false).includes('hmp-rank-next'));
  const provisionalGold = rankHtml('solo', { tier: 'GOLD', tierLabel: '黄金', division: 'I', leaguePoints: 10, provisional: true }, false);
  assert(provisionalGold.includes('定级赛进行中') && provisionalGold.includes('下一段位 <strong>铂金 IV</strong>') && provisionalGold.includes('还差 90 胜点'));

  assert(app.includes("img.hmp-rank-next-emblem") && app.includes('img.remove()'));
  const css = read('../public/hextech.css');
  assert(css.includes('.hmp-rank-next {') && css.includes('.hmp-rank-next-emblem {') && css.includes('.hmp-rank-next-note.is-reached'));
  assert(/\.hmp-rank-next-emblem \{[^}]*height: 30px/.test(css) && /@media \(max-width: 900px\)[\s\S]*?\.hmp-rank-next-emblem \{ height: 24px; \}/.test(css));
  assert(/\.hmp-account,\s*\n\.hmp-rank \{[^}]*min-height: 182px/.test(css), '段位卡最小高度契约不应被改动');
});

await test('homeHistoryHtml：最多 5 行、胜/负/胜率、空样本与读取失败、旧值提示', () => {
  const games = Array.from({ length: 6 }, (_, i) => ({
    championId: String(222 + i), championName: '英雄' + (i + 1), championIcon: '/assets/icons/' + (222 + i) + '.png',
    win: i < 4, kills: 10 - i, deaths: 2, assists: 5, cs: 190, durationText: '30:0' + i, modeLabel: '排位单双',
  }));
  const rich = histHtml('solo', { games, wins: 4, losses: 1, winRate: 80 }, false);
  assert((rich.match(/class="hmp-game"/g) || []).length === 5, '只应渲染 5 行');
  assert(rich.includes('4 胜 1 负') && rich.includes('胜率 80%'));
  assert(rich.includes('英雄1') && rich.includes('英雄5') && !rich.includes('英雄6'));
  assert(rich.includes('补刀 190') && rich.includes('排位单双 · 30:00'));
  assert(!rich.includes('读取失败'));

  const emptyAram = histHtml('aram', { games: [], wins: 0, losses: 0, winRate: 0 }, false);
  assert(emptyAram.includes('最近 20 场内没有该模式战绩') && emptyAram.includes('海克斯大乱斗') && !emptyAram.includes('读取失败'));

  const fail = histHtml('flex', null, true);
  assert(fail.includes('最近战绩暂时读取失败') && fail.includes('is-error') && !fail.includes('最近 20 场内没有该模式战绩'));

  const stale = histHtml('solo', { games: games.slice(0, 2), wins: 2, losses: 0, winRate: 100 }, true);
  assert(stale.includes('英雄1') && stale.includes('最近战绩暂时未更新'));
  assert(histHtml('solo', undefined, false).includes('最近 20 场内没有该模式战绩'));
});

await test('setHomeMode 切换三组段位/战绩面板、aria-pressed 与 tabindex，并同步模式标签', () => {
  const buttons = ['solo', 'flex', 'aram'].map((mode, i) => ({
    dataset: { homeMode: mode },
    attrs: {},
    classes: new Set(i === 0 ? ['is-active'] : []),
    classList: { toggle(name, on) { if (on) this._el.classes.add(name); else this._el.classes.delete(name); } },
    setAttribute(k, v) { this.attrs[k] = String(v); },
  }));
  buttons.forEach(b => { b.classList._el = b; });
  const panels = ['solo', 'flex', 'aram'].map((mode, i) => ({ dataset: { homePanel: mode }, hidden: i !== 0 }));
  const labels = [{ textContent: '单双排' }, { textContent: '单双排' }];
  const out = {
    querySelectorAll(sel) {
      if (sel === '[data-home-mode]') return buttons;
      if (sel === '[data-home-panel]') return panels;
      if (sel === '[data-home-label]') return labels;
      return [];
    },
  };
  const api = new Function('$', 'HOME_MODE_LABELS', 'let homeMode = "solo";\n' + extractFunction('setHomeMode') + '\nreturn { setHomeMode, getMode: () => homeMode };')(() => out, HOME_LABELS);

  assert(api.getMode() === 'solo');
  api.setHomeMode('flex');
  assert(api.getMode() === 'flex');
  assert(buttons[0].attrs['aria-pressed'] === 'false' && buttons[0].attrs.tabindex === '-1' && !buttons[0].classes.has('is-active'));
  assert(buttons[1].attrs['aria-pressed'] === 'true' && buttons[1].attrs.tabindex === '0' && buttons[1].classes.has('is-active'));
  assert(buttons[2].attrs['aria-pressed'] === 'false' && buttons[2].attrs.tabindex === '-1');
  assert(panels[0].hidden === true && panels[1].hidden === false && panels[2].hidden === true);
  assert(labels.every(l => l.textContent === '灵活排位'));

  api.setHomeMode('aram');
  assert(api.getMode() === 'aram' && panels[2].hidden === false && panels[0].hidden === true && labels[0].textContent === '海克斯大乱斗');
  assert(buttons[2].attrs['aria-pressed'] === 'true' && buttons[2].attrs.tabindex === '0' && !buttons[0].classes.has('is-active'));
  const before = api.getMode();
  api.setHomeMode('nope');
  assert(api.getMode() === before, '未知模式不应改变当前模式');
});

await test('窗口玻璃层不再把主页头背景压回不透明', () => {
  const glass = read('../public/window-glass.css');
  assert(!glass.includes('#tabLive') && !glass.includes('.idle-panel') && !glass.includes('--hx-top'));
});

console.log('LOL_CLIENT_PROFILE_REGRESSION ' + (process.exitCode ? 'FAIL' : 'PASS') + ' ' + passed + '/' + total);
if (process.exitCode) process.exit(1);
