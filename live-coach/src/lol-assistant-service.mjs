/**
 * 把 lol-assistant-app 的“选手评价 / 对局建议”能力接到 LOL Coach 的只读 LCU 与企业态对象上。
 * 只调用 LCU 的 GET 接口：选人 session、summoner、match-history、gameflow session。
 * 不在日志/磁盘写 summonerId、puuid 或玩家名；隐藏的对手保持「已隐藏」，
 * 不做 lobby reveal，也不尝试绕过客户端的可见性控制。
 */
import {
  POSITION_LABEL, POSITION_ORDER, normalizePosition, positionLabel, championRef,
  parsePlayerStats, evaluatePlayer, summarizeScout, buildMockScout, buildMockLive,
  buildLiveAnalysisFromState, LOL_ASSISTANT_INFO,
} from './lol-assistant-core.mjs';

const PHASE_ZH = {
  None: '客户端主界面', Lobby: '房间等待', Matchmaking: '正在排队', CheckedIntoTournament: '赛事检录',
  ReadyCheck: '准备确认', ChampSelect: '英雄选择（BP）', GameStart: '即将进入对局', FailedToLaunch: '启动失败',
  InProgress: '对局进行中', Reconnect: '等待重连', WaitingForStats: '正在结算', PreEndOfGame: '结算前',
  EndOfGame: '对局结束', TerminatedInError: '对局异常结束',
};
const IN_GAME_PHASES = new Set(['GameStart', 'InProgress', 'Reconnect', 'WaitingForStats', 'PreEndOfGame', 'EndOfGame']);
const SCOUT_FRESH_MS = 1800;
const HISTORY_TTL_MS = 90_000;
const SUMMONER_TTL_MS = 10 * 60_000;

export const LOL_ADAPTERS = [{
  id: 'lol', name: '英雄联盟', short: '英雄联盟 · 召唤师峡谷',
  status: 'active', statusLabel: '已接入',
  version: 'lol-assistant-app @ b7a1db2',
  license: 'MIT（原仓库 package.json 声明）',
  source: '本机 LCU 只读接口 + Live Client Data 2.1 的公开状态',
  capabilities: ['选人分析', '玩家近期战绩', '玩家评价', '对局分析', '打团建议', '出装建议'],
  boundaries: ['只读已公开字段', '隐藏的对手不推名', '不读内存 / 不注入 / 不发送游戏指令', '不绕过客户端的可见性设置'],
}];

/**
 * GameAdapter 的最小落地：后续接入第二个游戏时，UI 的“扩展接口”页会读取这份声明。
 * 目前只注册了 lol；真实方法在 LolAssistantService 上，按适配器 id 分派。
 */
export const GAME_ADAPTER_METHODS = [
  ['getScout', '选人分析：当前双方阵容、可见的玩家近期战绩与评价'],
  ['getLiveAdvice', '对局分析：规则式打团 / 出装建议（不依赖胜率模型）'],
  ['getState', '当前对局状态：阶段、是否在选人 / 对局中'],
  ['getCapabilities', '声明适配器能力与边界，供“扩展接口”页展示'],
];

export class LolAssistantService {
  constructor(ctx, lcu) {
    this.ctx = ctx;
    this.lcu = lcu;
    this.summonerCache = new Map();
    this.historyCache = new Map();
    this.mockScout = buildMockScout(ctx);
    this.lastScout = null;
    this.lastScoutAt = 0;
    this.lastPhase = 'none';
    this.scoutInflight = null;
    this.scoutCache = null;
    this.scoutCacheAt = 0;
    this.mockLive = buildMockLive(ctx);
  }

  reset() {
    this.summonerCache.clear();
    this.historyCache.clear();
    this.lastScout = null;
    this.lastScoutAt = 0;
    this.scoutCache = null;
    this.scoutCacheAt = 0;
  }

  async _summoner(summonerId) {
    const id = Number(summonerId) || 0;
    if (id <= 0) return null;
    const cached = this.summonerCache.get(id);
    if (cached && Date.now() - cached.at < SUMMONER_TTL_MS) return cached.value;
    const res = await this.lcu.request(`/lol-summoner/v1/summoners/${id}`);
    const value = res.ok ? res.data : null;
    this.summonerCache.set(id, { at: Date.now(), value });
    return value;
  }

  async _history(puuid) {
    if (!puuid) return null;
    const cached = this.historyCache.get(puuid);
    if (cached && Date.now() - cached.at < HISTORY_TTL_MS) return cached.value;
    try {
      const res = await this.lcu.request(`/lol-match-history/v1/products/lol/${encodeURIComponent(puuid)}/matches?begIndex=0&endIndex=10`);
      const value = res.ok ? parsePlayerStats(res.data, puuid, this.ctx) : null;
      this.historyCache.set(puuid, { at: Date.now(), value });
      return value;
    } catch {
      return null;
    }
  }

  async _player(raw, side, index, cs) {
    const cellId = Number(raw?.cellId) || index;
    const rawChampionId = Number(raw?.championId) || 0;
    const intentId = Number(raw?.championPickIntent) || 0;
    const champion = championRef(this.ctx, rawChampionId || intentId);
    if (!rawChampionId && !intentId) champion.championName = '待选择';
    const assigned = normalizePosition(raw?.assignedPosition);
    const pos = assigned || '';
    let summoner = null;
    let name = String(raw?.gameName || raw?.displayName || raw?.summonerName || '').trim();
    let puuid = String(raw?.puuid || '').trim();
    let level = Number(raw?.level) || 0;
    const summonerId = Number(raw?.summonerId) || 0;
    if (summonerId > 0) {
      summoner = await this._summoner(summonerId);
      if (summoner) {
        name = name || String(summoner.gameName || summoner.displayName || summoner.internalName || '').trim();
        puuid = puuid || String(summoner.puuid || '').trim();
        level = level || Number(summoner.summonerLevel) || 0;
      }
    }
    const rawHidden = String(raw?.nameVisibilityType || '').toLowerCase() === 'hidden';
    const hidden = rawHidden || (!name && !puuid);
    let history = null;
    let rating;
    if (hidden) {
      rating = { label: '已隐藏', tier: 'hidden', score: 0, reason: '客户端没有公开这位对手的信息；不推名、不绕过隐藏。' };
    } else {
      if (puuid) history = await this._history(puuid);
      rating = history && (history.wins + history.losses) >= 1
        ? evaluatePlayer(history)
        : { label: '无数据', tier: 'unknown', score: 0, reason: '没有读到可用的近期战绩' };
    }
    return {
      cellId, side, isLocal: side === 'myTeam' && cellId === Number(cs?.localPlayerCellId),
      championId: champion.championId, championName: champion.championName, championIcon: champion.championIcon,
      apiId: champion.apiId, roles: champion.roles,
      assignedPosition: pos, positionLabel: pos ? positionLabel(pos) : (side === 'myTeam' ? '未标位置' : '未知位置'),
      name: hidden ? '已隐藏' : (name || `玩家 ${index + 1}`), level,
      hidden, hasHistory: Boolean(history),
      history, rating, topChampionName: history?.topChampionName ?? '',
    };
  }

  async _scoutFromSession(cs) {
    const [myTeam, theirTeam] = await Promise.all([
      Promise.all((cs.myTeam || []).slice(0, 5).map((p, i) => this._player(p, 'myTeam', i, cs))),
      Promise.all((cs.theirTeam || []).slice(0, 5).map((p, i) => this._player(p, 'theirTeam', i, cs))),
    ]);
    myTeam.sort((a, b) => a.cellId - b.cellId);
    theirTeam.sort((a, b) => a.cellId - b.cellId);
    if (!myTeam.length && !theirTeam.length) return null;
    return {
      source: 'lcu-readonly', active: true, available: true,
      phase: 'ChampSelect', phaseLabel: '英雄选择（BP）',
      message: '只读客户端已公开的选人与玩家近期战绩；被隐藏 / 未公开的对手不推名。',
      myTeam, theirTeam, updatedAt: Date.now(),
    };
  }

  async getScout() {
    const ls = this.lcu?.lastState || {};
    const phase = String(ls.phase || 'none');
    if (phase !== this.lastPhase) this.lastPhase = phase;
    if (ls.active && phase === 'ChampSelect') {
      const fresh = this.scoutCache && this.scoutCache.source === 'lcu-readonly' && Date.now() - this.scoutCacheAt < SCOUT_FRESH_MS;
      if (fresh) return this.scoutCache;
      if (this.scoutInflight) return this.scoutInflight;
      this.scoutInflight = (async () => {
        try {
          const res = await this.lcu.request('/lol-champ-select/v1/session');
          if (res.ok && res.data?.myTeam) {
            const scout = await this._scoutFromSession(res.data);
            if (scout) {
              this.lastScout = scout; this.lastScoutAt = Date.now();
              this.scoutCache = scout; this.scoutCacheAt = Date.now();
              return scout;
            }
          }
        } catch { /* 读不到时退回缓存 / Mock */ }
        return this._cachedOrMockScout(phase);
      })().finally(() => { this.scoutInflight = null; });
      return this.scoutInflight;
    }
    if (IN_GAME_PHASES.has(phase) && this.lastScout && Date.now() - this.lastScoutAt < 45 * 60_000) {
      return {
        ...this.lastScout, active: false, source: 'lcu-cache', phase,
        phaseLabel: `${PHASE_ZH[phase] ?? phase} · 保留选人时的玩家信息`,
        message: '已进入对局，继续保留本次选人时读到的玩家信息（不会重新推名或绕过隐藏）。',
      };
    }
    return this._cachedOrMockScout(phase);
  }

  _cachedOrMockScout(phase) {
    if (this.lastScout && phase === 'ChampSelect') {
      return { ...this.lastScout, source: 'lcu-cache', message: '选人刚开始或刚结束，暂时沿用上次读到的信息，稍后自动刷新。' };
    }
    if (!['None', 'Lobby', 'Matchmaking', 'ChampSelect'].includes(phase) && this.lastScout) {
      return { ...this.lastScout, active: false, source: 'lcu-cache', phase, phaseLabel: `${PHASE_ZH[phase] ?? phase} · 保留选人信息` };
    }
    return {
      ...this.mockScout,
      phaseLabel: PHASE_ZH[phase] ?? '示例选人',
      message: phase && phase !== 'none' && phase !== 'None'
        ? `客户端当前：${PHASE_ZH[phase] ?? phase}。没有可用的选人数据，以下是固定 Mock 示例；进入选人后自动替换。`
        : '未检测到客户端选人，以下是固定 Mock 示例；进入英雄选择后自动替换为 LCU 只读数据。',
    };
  }

  async payload(state) {
    let scout;
    try { scout = await this.getScout(); } catch { scout = this._cachedOrMockScout(this.lcu?.lastState?.phase || 'none'); }
    const live = buildLiveAnalysisFromState(state, this.ctx);
    const phase = String(this.lcu?.lastState?.phase || 'none');
    return {
    ok: true, version: '3.3.2', updatedAt: new Date().toISOString(),
      adapters: LOL_ADAPTERS, activeAdapter: 'lol', adapterMethods: GAME_ADAPTER_METHODS,
      championPool: this.ctx?.dataset?.champions?.length ?? 0,
      client: { available: Boolean(this.lcu?.lastState?.available), active: Boolean(this.lcu?.lastState?.active), phase, phaseLabel: PHASE_ZH[phase] ?? '未连接客户端' },
      scout, scoutSummary: summarizeScout(scout), live, sampleLive: this.mockLive,
      attribution: LOL_ASSISTANT_INFO,
      boundaries: [
        '只读 LCU 公开的选人、召唤师与近期对局，外加 LOL Coach 已经读取的 Live Client Data。',
        '不读内存、不注入、不自动操作游戏；不读取、不推算对手真实冷却或迷雾位置。',
        '隐藏的对手保持「已隐藏」，不做 lobby reveal；玩家评价只是规则启发式，不代表真实实力或胜负预测。',
      ],
    };
  }
}
