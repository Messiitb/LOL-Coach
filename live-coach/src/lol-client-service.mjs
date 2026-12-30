/**
 * 本机客户端账号与最近战绩（只读 LCU 公开接口）。
 * 仅向本机 LCU 发 GET；只把白名单字段交给前端，PUUID / summonerId 只留在服务端内存里用于查询，不落盘、不记录认证信息。
 */
import { championRef } from './lol-assistant-core.mjs';

const QUEUE_ZH = {
  420: '排位单双', 440: '排位灵活', 400: '匹配模式', 430: '匹配模式', 450: '极地大乱斗',
  490: '快速匹配', 700: '冠军杯赛', 900: '无限乱斗', 1020: '极限闪击', 1700: '斗魂竞技场',
  2400: '海克斯大乱斗', 2410: '海克斯大乱斗',
};

const EMPTY_RECENT = { games: [], wins: 0, losses: 0, winRate: 0 };
const EMPTY_MODE_HISTORY = () => ({
  solo: { ...EMPTY_RECENT, games: [] },
  flex: { ...EMPTY_RECENT, games: [] },
  aram: { ...EMPTY_RECENT, games: [] },
});
const TIER_ZH = {
  IRON: '黑铁', BRONZE: '青铜', SILVER: '白银', GOLD: '黄金', PLATINUM: '铂金',
  EMERALD: '翡翠', DIAMOND: '钻石', MASTER: '超凡大师', GRANDMASTER: '傲世宗师', CHALLENGER: '最强王者',
};
const HIGH_TIERS = new Set(['MASTER', 'GRANDMASTER', 'CHALLENGER']);

function int(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

function text(value, max = 40) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

/** 纯函数：从 LCU current-summoner 里只挑出可展示的账号字段（不含 puuid 等标识）。 */
export function parseCurrentSummoner(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const gameName = text(raw.gameName, 32);
  const displayName = text(raw.displayName, 32);
  const name = gameName || displayName;
  if (!name) return null;
  return {
    name,
    tagLine: text(raw.tagLine, 12),
    level: int(raw.summonerLevel),
    profileIconId: int(raw.profileIconId),
  };
}

export function queueLabel(queueId, gameMode = '') {
  const id = Number(queueId) || 0;
  if (QUEUE_ZH[id]) return QUEUE_ZH[id];
  const mode = text(gameMode, 24);
  if (/^KIWI$/i.test(mode)) return '海克斯大乱斗';
  if (mode && !/^CLASSIC$/i.test(mode)) return mode;
  return '对局';
}

function teamIdOf(participant) {
  const id = Number(participant?.teamId);
  if (id === 100 || id === 200) return id;
  // 历史对局字段缺失时退回 LCU 的 participantId 约定：1-5 为 100 方，6-10 为 200 方。
  return Number(participant?.participantId) <= 5 ? 100 : 200;
}

/** 单名玩家的展示摘要：只含英雄与 KDA，不含 puuid / 昵称 / 召唤师 ID 等身份字段。 */
function parsePlayerLine(participant, ctx, selfId) {
  if (!participant || typeof participant !== 'object') return null;
  const stats = participant.stats || {};
  const ref = championRef(ctx, Number(participant.championId) || 0);
  return {
    championId: ref.championId,
    championName: ref.championName,
    championIcon: ref.championIcon,
    kills: int(stats.kills),
    deaths: int(stats.deaths),
    assists: int(stats.assists),
    isSelf: String(participant.participantId) === String(selfId),
  };
}

function parseMatchGame(game, puuid, ctx) {
  if (!game || typeof game !== 'object') return null;
  let participantId = null;
  const identities = Array.isArray(game.participantIdentities) ? game.participantIdentities : [];
  for (const ident of identities) {
    if (ident?.player?.puuid === puuid) { participantId = ident.participantId; break; }
  }
  if (participantId == null) return null;
  const participants = Array.isArray(game.participants) ? game.participants : [];
  const part = participants.find(p => String(p?.participantId) === String(participantId));
  if (!part) return null;
  const stats = part.stats || {};
  const ref = championRef(ctx, Number(part.championId) || 0);
  const durationSec = int(game.gameDuration);
  const selfTeam = teamIdOf(part);
  const allyPlayers = [];
  const enemyPlayers = [];
  for (const p of participants) {
    const line = parsePlayerLine(p, ctx, part.participantId);
    if (!line) continue;
    if (teamIdOf(p) === selfTeam) allyPlayers.push(line);
    else enemyPlayers.push(line);
  }
  return {
    championId: ref.championId,
    championName: ref.championName,
    championIcon: ref.championIcon,
    win: Boolean(stats.win),
    kills: int(stats.kills),
    deaths: int(stats.deaths),
    assists: int(stats.assists),
    cs: int(stats.totalMinionsKilled) + int(stats.neutralMinionsKilled),
    durationSec,
    durationText: `${Math.floor(durationSec / 60)}:${String(durationSec % 60).padStart(2, '0')}`,
    queueId: int(game.queueId),
    modeLabel: queueLabel(game.queueId, game.gameMode),
    allyPlayers,
    enemyPlayers,
  };
}

function summarizeGames(games) {
  const wins = games.filter(g => g.win).length;
  const losses = games.length - wins;
  const winRate = games.length ? Math.round((wins / games.length) * 100) : 0;
  return { games, wins, losses, winRate };
}

/** 纯函数：把 match-history 的 products/lol 响应裁成最近 N 场战绩（不含任何玩家身份字段）。 */
export function parseRecentMatches(raw, puuid, ctx, limit = 5) {
  const list = Array.isArray(raw?.games?.games) ? raw.games.games.slice(0, Math.max(1, Math.min(10, limit))) : [];
  const games = [];
  for (const game of list) {
    const parsed = parseMatchGame(game, puuid, ctx);
    if (parsed) games.push(parsed);
  }
  return summarizeGames(games);
}

/** 纯函数：把 LCU ranked-stats 响应裁成单双排 / 灵活排位两套展示字段；大乱斗不设段位。 */
export function parseRankedStats(raw) {
  const queueMap = raw?.queueMap && typeof raw.queueMap === 'object' ? raw.queueMap : {};
  const pick = key => {
    const entry = queueMap[key];
    if (!entry || typeof entry !== 'object') return null;
    const tier = text(entry.tier, 24).toUpperCase();
    if (!tier || tier === 'NONE' || tier === 'UNRANKED') return null;
    let division = text(entry.division, 8).toUpperCase();
    if (HIGH_TIERS.has(tier) || !/^(I|II|III|IV)$/.test(division)) division = '';
    return {
      tier,
      tierLabel: TIER_ZH[tier] || text(entry.tier, 24),
      division,
      leaguePoints: int(entry.leaguePoints),
      wins: int(entry.wins),
      losses: int(entry.losses),
      provisional: Boolean(entry.isProvisional),
    };
  };
  return { solo: pick('RANKED_SOLO_5x5'), flex: pick('RANKED_FLEX_SR'), aram: null };
}

/** 纯函数：判断一场对局属于哪个主页模式；只认单双排 420、灵活 440、海克斯大乱斗 2400/2410 或 KIWI。 */
export function matchModeOf(game) {
  const queueId = Number(game?.queueId) || 0;
  const mode = text(game?.gameMode, 24).toUpperCase();
  if (queueId === 420) return 'solo';
  if (queueId === 440) return 'flex';
  if (queueId === 2400 || queueId === 2410 || mode === 'KIWI') return 'aram';
  return null;
}

/** 纯函数：从最近 20 场里按模式筛选，每种模式最多保留最近 N 场（默认 5 场）。 */
export function parseModeHistory(raw, puuid, ctx, limit = 5) {
  const perMode = Math.max(1, Math.min(5, Math.floor(Number(limit)) || 5));
  const source = Array.isArray(raw?.games?.games) ? raw.games.games.slice(0, 20) : [];
  const buckets = { solo: [], flex: [], aram: [] };
  for (const game of source) {
    const mode = matchModeOf(game);
    if (!mode || buckets[mode].length >= perMode) continue;
    const parsed = parseMatchGame(game, puuid, ctx);
    if (parsed) buckets[mode].push(parsed);
  }
  return {
    solo: summarizeGames(buckets.solo),
    flex: summarizeGames(buckets.flex),
    aram: summarizeGames(buckets.aram),
  };
}

/**
 * 轮询本机客户端账号、段位与最近 20 场战绩（按模式筛选），把结果缓存为可直接放进 /api/state 的摘要。
 * 只读：current-summoner、current-ranked-stats、最近战绩、头像资源；不写磁盘、不向前端暴露 puuid/认证。
 */
export class LolClientService {
  constructor(ctx, lcu, opts = {}) {
    this.ctx = ctx;
    this.lcu = lcu;
    this.profileTtl = opts.profileTtl ?? 15000;
    this.rankedTtl = opts.rankedTtl ?? 60000;
    this.matchesTtl = opts.matchesTtl ?? 30000;
    this.iconTtl = opts.iconTtl ?? 10 * 60 * 1000;
    this.iconMaxBytes = opts.iconMaxBytes ?? 2 * 1024 * 1024;
    this.retryDelay = opts.retryDelay ?? 500;
    this.profile = null;
    this.ranks = null;
    this.history = null;
    this.lastAttempt = 0;
    this.inflight = null;
    this.icons = new Map();
    this.lastState = { connected: false, reason: 'no-client', updatedAt: 0 };
  }

  _publicProfile(profile) {
    return {
      name: profile.name,
      tagLine: profile.tagLine,
      level: profile.level,
      profileIconId: profile.profileIconId,
    };
  }

  _setState(state) {
    this.lastState = { ...state, updatedAt: Date.now() };
    return this.lastState;
  }

  async _refreshCreds() {
    if (this.lcu.creds && Date.now() - this.lcu.credsAt <= 15000) return true;
    try { return await this.lcu.ensureCreds(); } catch { return false; }
  }

  async _getJson(path) {
    let res = await this.lcu.request(path);
    if (!res.ok && res.status === 0) {
      this.lcu.invalidate();
      if (await this._refreshCreds()) res = await this.lcu.request(path);
    }
    return res;
  }

  async poll() {
    if (this.inflight) return this.inflight;
    this.inflight = this._poll().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  async _poll() {
    this.lastAttempt = Date.now();
    try {
      if (!this.lcu.lastState?.available) return this._setState({ connected: false, reason: 'no-client' });
      if (!(await this._refreshCreds())) return this._setState({ connected: false, reason: 'no-client' });
      const now = Date.now();
      if (!this.profile || now - this.profile.at > this.profileTtl || !this.profile.puuid) {
        const res = await this._getJson('/lol-summoner/v1/current-summoner');
        if (!res.ok) {
          if (res.status === 401) this.lcu.invalidate();
          return this._setState({ connected: false, reason: res.status === 404 || res.status === 401 ? 'not-logged-in' : 'unavailable' });
        }
        const pub = parseCurrentSummoner(res.data);
        if (!pub || !res.data?.puuid) return this._setState({ connected: false, reason: 'not-logged-in' });
        this.profile = { ...pub, puuid: String(res.data.puuid), at: now };
      }
      const profile = this.profile;
      const sameProfile = cache => Boolean(cache && cache.profileKey === profile.puuid);

      let ranks;
      let rankedUnavailable = false;
      if (sameProfile(this.ranks) && now - this.ranks.at <= this.rankedTtl) {
        ranks = this.ranks.ranks;
      } else {
        const rankedRes = await this._getJson('/lol-ranked/v1/current-ranked-stats');
        if (rankedRes.ok) {
          ranks = parseRankedStats(rankedRes.data);
          this.ranks = { profileKey: profile.puuid, at: now, ranks };
        } else {
          if (rankedRes.status === 401) this.lcu.invalidate();
          rankedUnavailable = true;
          ranks = sameProfile(this.ranks) ? this.ranks.ranks : parseRankedStats(null);
        }
      }

      let history;
      let historyUnavailable = false;
      if (sameProfile(this.history) && now - this.history.at <= this.matchesTtl) {
        history = this.history.history;
      } else {
        const matchesRes = await this._getJson(`/lol-match-history/v1/products/lol/${encodeURIComponent(profile.puuid)}/matches?begIndex=0&endIndex=20`);
        if (matchesRes.ok) {
          history = parseModeHistory(matchesRes.data, profile.puuid, this.ctx, 5);
          this.history = { profileKey: profile.puuid, at: now, history };
        } else {
          if (matchesRes.status === 401) this.lcu.invalidate();
          historyUnavailable = true;
          history = sameProfile(this.history) ? this.history.history : EMPTY_MODE_HISTORY();
        }
      }
      return this._setState({
        connected: true,
        summoner: this._publicProfile(profile),
        ranks,
        rankedUnavailable,
        history,
        historyUnavailable,
      });
    } catch {
      return this._setState({ connected: false, reason: 'unavailable' });
    }
  }

  /** 同源代理客户端头像：仅接受正整数 profileIconId，只读 GET，内存缓存。 */
  async profileIcon(rawId) {
    const id = Number(rawId);
    if (!Number.isInteger(id) || id <= 0 || id > 999999) return null;
    const cached = this.icons.get(id);
    if (cached && Date.now() - cached.at <= this.iconTtl) return cached;
    if (!(await this._refreshCreds())) return null;
    const candidates = [
      [`/lol-game-data/assets/v1/profile-icons/${id}.jpg`, 'image/jpeg'],
      [`/lol-game-data/assets/v1/profile-icons/${id}.png`, 'image/png'],
    ];
    for (const [path, fallbackType] of candidates) {
      const res = await this.lcu.requestBinary(path, this.iconMaxBytes);
      if (!res.ok || !res.buffer || !res.buffer.length) continue;
      const type = /^image\/(png|jpeg|webp)$/i.test(res.contentType || '') ? res.contentType.toLowerCase() : fallbackType;
      const entry = { at: Date.now(), buffer: res.buffer, contentType: type };
      if (this.icons.size >= 24) this.icons.delete(this.icons.keys().next().value);
      this.icons.set(id, entry);
      return entry;
    }
    return null;
  }
}
