/**
 * 国服客户端只读选人观察器。
 * 仅向本机读取 gameflow 与 champ-select 的公开状态，只发 GET；不读取进程内存、
 * 不调用选人/禁用/聊天/物件请求，也不把认证信息、PUUID 或玩家名交给前端或写入磁盘。
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import https from 'node:https';
import { promisify } from 'node:util';
import { buildBpCoach } from './bp-coach.mjs';
import { annotateBpLanes } from './bp-lanes.mjs';
import { POSITION_TO_LANE } from './bp-lanes.mjs';
import { kickChampionRecommendation } from './opgg-loadout.mjs';

const execFileAsync = promisify(execFile);
const PHASE_ZH = {
  None: '客户端主界面', Lobby: '房间等待', Matchmaking: '正在排队', CheckedIntoTournament: '赛事检录',
  ReadyCheck: '准备确认', ChampSelect: '英雄选择（BP）', GameStart: '即将进入对局', FailedToLaunch: '启动失败',
  InProgress: '对局进行中', Reconnect: '等待重连', WaitingForStats: '正在结算', PreEndOfGame: '结算前',
  EndOfGame: '对局结束', TerminatedInError: '对局异常结束',
};
const POS_ZH = { top: '上单', jungle: '打野', middle: '中单', bottom: '射手', utility: '辅助' };
const IDENTITY_NAME_MAX = 40;
// 已经成功读到过客户端状态后，允许连续瞬时的读取失败先沿用上一份状态，避免一次抖动就闪回等待态。
const TRANSIENT_FAILURE_GRACE = 2;

function publicIdentityName(player) {
  const visibility = String(player?.nameVisibilityType ?? '').toUpperCase();
  if (visibility === 'HIDDEN') return null;
  const raw = [player?.gameName, player?.displayName, player?.summonerName]
    .find(v => typeof v === 'string' && v.trim());
  if (!raw) return null;
  return raw.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, IDENTITY_NAME_MAX) || null;
}

function extractIdentityTeam(rawTeam, localCellId) {
  return (Array.isArray(rawTeam) ? rawTeam : []).map(p => {
    const cellId = Number(p?.cellId);
    const visibility = String(p?.nameVisibilityType ?? '').toUpperCase();
    const hidden = visibility === 'HIDDEN';
    const anonymous = !hidden && (visibility === 'ANONYMOUS' || visibility === 'ANONYMIZED');
    const hasCell = Number.isFinite(cellId);
    const rawPuuid = !hidden && !anonymous && typeof p?.puuid === 'string' ? p.puuid.trim() : '';
    const puuid = hasCell && rawPuuid.length >= 8 && rawPuuid.length <= 128 ? rawPuuid : null;
    const displayName = !hidden && !anonymous && hasCell && puuid ? publicIdentityName(p) : null;
    return {
      cellId: hasCell ? cellId : -1,
      hidden: hidden || !hasCell,
      anonymous: !hidden && (anonymous || !puuid || !displayName),
      puuid,
      displayName,
      isSelf: hasCell && cellId === localCellId,
      assignedPosition: String(p?.assignedPosition ?? '').toLowerCase(),
    };
  }).filter(a => a.hidden || a.cellId >= 0).sort((a, b) => a.cellId - b.cellId);
}

function identityFingerprintPart(list) {
  return list.map(a => {
    const idPart = a.hidden ? 'hidden' : a.puuid ? createHash('sha256').update(a.puuid).digest('hex').slice(0, 16) : 'anon';
    return `${a.cellId}:${idPart}`;
  }).join('|');
}

/**
 * 仅服务端内部使用的当前对局玩家身份快照（绝不放进 lastState 或响应）。
 * 只读取客户端已经公开的 myTeam（allies）与 theirTeam（enemies）字段：
 * 隐藏（nameVisibilityType=HIDDEN）与匿名玩家不保留 PUUID、显示名与可见性；
 * 返回的 allies / enemies 仅用于 BpAlliesService 查询/缓存，puuid 与 displayName 不会下发给前端。
 */
export function extractBpIdentity(cs, now = Date.now()) {
  const localCellId = Number(cs?.localPlayerCellId);
  const allies = extractIdentityTeam(cs?.myTeam, localCellId);
  const enemies = extractIdentityTeam(cs?.theirTeam, localCellId).map(p => ({ ...p, isSelf: false }));
  // 己方指纹保持原有口径；只有敌方名单存在时才追加敌方部分，避免改变原有指纹。
  const allyFp = identityFingerprintPart(allies);
  const enemyFp = enemies.length ? identityFingerprintPart(enemies) : '';
  const fingerprint = enemyFp ? `${allyFp}||e:${enemyFp}` : allyFp;
  const sessionKey = createHash('sha256').update(`bp-session:${fingerprint}`).digest('hex');
  return { localCellId, allies, enemies, sessionKey, updatedAt: now };
}

function publicChampion(ctx, rawId) {
  const c = rawId ? ctx.champsById.get(String(rawId)) : null;
  return c ? { id: c.id, name: c.name, epithet: c.epithet, portrait: `/assets/icons/${c.id}.png`, roles: c.roles ?? [] } : null;
}

/** 纯函数，便于用脱敏 fixture 测试。只挑选白名单字段，绝不复制原始 session。 */
export function normalizeChampSelect(cs, ctx, now = Date.now()) {
  const localCellId = Number(cs.localPlayerCellId);
  const actionGroups = Array.isArray(cs.actions) ? cs.actions : [];
  const actions = actionGroups.flatMap(group => Array.isArray(group) ? group : []);
  const localPlayer = (cs.myTeam ?? []).find(p => Number(p.cellId) === localCellId);
  const toSlot = (p, idx, side) => {
    const raw = Number(p.championId) || 0, intent = Number(p.championPickIntent) || 0;
    const effective = raw || intent;
    const champion = publicChampion(ctx, effective);
    const own = side === 'ally' && Number(p.cellId) === localCellId;
    const pos = p.assignedPosition ?? '';
    return {
      side, index: idx, cellId: Number(p.cellId), isLocal: own, championId: raw, intentId: intent, effectiveId: effective,
      champion, locked: raw > 0, status: raw > 0 ? 'locked' : intent > 0 ? 'hover' : 'empty',
      position: side === 'ally' ? pos : '', assignedPosition: pos,
      roleLabel: side === 'ally' ? (own ? `我的 ${POS_ZH[pos] ?? (pos || '位置')}` : POS_ZH[pos] ?? '队友') : `对手 ${idx + 1}`,
    };
  };
  const myTeam = (cs.myTeam ?? []).slice().sort((a, b) => Number(a.cellId) - Number(b.cellId)).map((p, i) => toSlot(p, i, 'ally'));
  const theirTeam = (cs.theirTeam ?? []).slice().sort((a, b) => Number(a.cellId) - Number(b.cellId)).map((p, i) => toSlot(p, i, 'enemy'));

  const allyBans = [], enemyBans = [];
  for (const a of actions) {
    if (a.type !== 'ban' || Number(a.championId) <= 0) continue;
    if (!ctx.champsById.get(String(a.championId))) continue;
    const target = a.isAllyAction || Number(a.actorCellId) < 5 ? allyBans : enemyBans;
    if (!target.includes(Number(a.championId))) target.push(Number(a.championId));
  }
  const current = actions.find(a => a.isInProgress) ?? null;
  const currentActor = current ? {
    type: current.type === 'ban' ? 'ban' : 'pick', isLocal: Number(current.actorCellId) === localCellId,
    isAlly: Boolean(current.isAllyAction), actorCellId: Number(current.actorCellId),
    completedCount: actions.filter(a => a.type === current.type && a.completed).length,
  } : null;
  const timerSource = cs.timer ?? {};
  const remainingRaw = Number(timerSource.adjustedTimeLeftInPhase);
  const t = Number.isFinite(remainingRaw) ? Math.max(0, Math.ceil(remainingRaw / 1000)) : null;
  const totalRaw = Number(timerSource.totalTimeInPhase);
  const phase = String(timerSource.phase ?? cs.phase ?? 'BAN_PICK');
  const phaseLabel = ({ BAN_PICK: '禁用与选人', FINALIZATION: '最终确认', PLANNING: '预选阶段', GAME_STARTING: '即将开始' })[phase] ?? '选人阶段';

  const base = {
    active: true, available: true, source: 'lcu-readonly', phase: 'ChampSelect', gamePhase: 'ChampSelect', phaseLabel,
    timerPhase: phase, timerPhaseLabel: phaseLabel, remainingSec: t, totalSec: Number.isFinite(totalRaw) ? Math.ceil(totalRaw / 1000) : null,
    localCellId, myTeam, theirTeam, allyBans, enemyBans, currentActor, championPool: Number(cs.championPoolSize) || 0, updatedAt: now,
    queue: '客户端选人（以客户端实际显示为准）',
  };
  try { annotateBpLanes(base, ctx); } catch { base.laneRows = []; }
  // OP.GG 出装预取：本人已锁定/预选英雄时，按本局位置后台拉取（不阻塞本轮 BP 输出；未就绪时 buildBpCoach 回退静态快照）。
  try {
    const lp = (cs.myTeam ?? []).find(p => Number(p.cellId) === localCellId);
    const eff = Number(lp?.championId) || Number(lp?.championPickIntent) || 0;
    const lane = POSITION_TO_LANE[String(lp?.assignedPosition ?? '').toLowerCase()] || 'adc';
    if (eff > 0 && ctx?.champsById?.get?.(String(eff))) kickChampionRecommendation(ctx, eff, lane);
  } catch { /* OP.GG 预取失败不影响 BP 主流程 */ }
  // 只把已锁定或预选的英雄 ID 交给分析器，不包含玩家身份。
  try { base.coach = buildBpCoach(base, ctx); } catch { base.coach = null; }
  return base;
}

export class LcuReadOnly {
  constructor(ctx, deps = {}) {
    this.ctx = ctx;
    this.execFile = deps.execFile ?? execFileAsync;
    this.creds = null;
    this.credsAt = 0;
    this.lastState = { available: false, active: false, phase: 'none', message: '还没有读取客户端状态', updatedAt: 0 };
    // 仅服务端内部：当前选人会话的己方玩家身份快照（仅 BP 阶段非空），绝不下发给前端。
    this.bpIdentity = null;
    this.inflight = null;
    this.lastDiscover = 0;
    this.discoverPromise = null;
    this.transientFailures = 0;
  }

  /**
   * 发现（或刷新）客户端凭据。同一时刻只跑一次 PowerShell：
   * 并发的调用方共享同一个结果，不把“正在发现/刚发现过”误判成“没有客户端”。
   * 发现失败时保留上一次可用的凭据，改由真实请求的 401/连接失败来判定客户端已退出，
   * 避免每 15 秒刷新凭据时界面闪成“等待客户端”。
   */
  async discover(force = false) {
    if (this.discoverPromise) return this.discoverPromise;
    if (!force && Date.now() - this.lastDiscover < 5000) return Boolean(this.creds);
    this.lastDiscover = Date.now();
    const command = "$p = Get-CimInstance Win32_Process -Filter \"Name='LeagueClientUx.exe'\" | Select-Object -First 1; if ($p) { Write-Output $p.CommandLine }";
    this.discoverPromise = (async () => {
      try {
        const { stdout } = await this.execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', command], { timeout: 2600, windowsHide: true, maxBuffer: 65536 });
        const token = stdout.match(/--remoting-auth-token=([A-Za-z0-9_-]+)/)?.[1];
        const port = Number(stdout.match(/--app-port=(\d+)/)?.[1]);
        if (token && port > 0 && port < 65536) { this.creds = { token, port }; this.credsAt = Date.now(); return true; }
      } catch { /* 客户端没开或 WMI 暂时不可用；不记录可能含认证的命令行/错误详情。 */ }
      // 只有从未拿到过凭据时才明确“无客户端”；已有旧凭据时保留，让请求结果决定。
      return Boolean(this.creds);
    })().finally(() => { this.discoverPromise = null; });
    return this.discoverPromise;
  }

  request(path) {
    if (!this.creds) return Promise.resolve({ ok: false, status: 0 });
    const { token, port } = this.creds;
    return new Promise(resolve => {
      let settled = false;
      const finish = v => { if (!settled) { settled = true; resolve(v); } };
      const req = https.request({
        host: '127.0.0.1', port, path, method: 'GET', rejectUnauthorized: false, timeout: 1300,
        headers: { Authorization: `Basic ${Buffer.from(`riot:${token}`).toString('base64')}`, Accept: 'application/json' },
      }, res => {
        const chunks = []; let size = 0;
        res.on('data', chunk => { size += chunk.length; if (size <= 12 * 1024 * 1024) chunks.push(chunk); });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) return finish({ ok: false, status: res.statusCode || 0 });
          try { finish({ ok: true, status: res.statusCode, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); }
          catch { finish({ ok: false, status: 0 }); }
        });
      });
      req.on('timeout', () => { req.destroy(); finish({ ok: false, status: 0 }); });
      req.on('error', () => finish({ ok: false, status: 0 }));
      req.end();
    });
  }

  async ensureCreds() {
    if (this.creds && Date.now() - this.credsAt <= 15000) return true;
    if (await this.discover()) return true;
    return false;
  }

  /** 只读 GET 二进制资源（头像等），限制大小与类型；任何失败都只返回 ok:false，不暴露认证信息。 */
  requestBinary(path, maxBytes = 2 * 1024 * 1024) {
    if (!this.creds) return Promise.resolve({ ok: false, status: 0 });
    const { token, port } = this.creds;
    return new Promise(resolve => {
      let settled = false;
      const finish = v => { if (!settled) { settled = true; resolve(v); } };
      const req = https.request({
        host: '127.0.0.1', port, path, method: 'GET', rejectUnauthorized: false, timeout: 1300,
        headers: { Authorization: `Basic ${Buffer.from(`riot:${token}`).toString('base64')}`, Accept: 'image/*,*/*' },
      }, res => {
        if (res.statusCode < 200 || res.statusCode >= 300) { res.resume(); return finish({ ok: false, status: res.statusCode || 0 }); }
        const chunks = []; let size = 0; let tooBig = false;
        res.on('data', chunk => {
          size += chunk.length;
          if (size > maxBytes) { tooBig = true; req.destroy(); finish({ ok: false, status: 0 }); return; }
          chunks.push(chunk);
        });
        res.on('end', () => {
          if (tooBig) return;
          const buffer = Buffer.concat(chunks);
          finish({ ok: buffer.length > 0, status: res.statusCode || 0, buffer, contentType: String(res.headers['content-type'] || '') });
        });
      });
      req.on('timeout', () => { req.destroy(); finish({ ok: false, status: 0 }); });
      req.on('error', () => finish({ ok: false, status: 0 }));
      req.end();
    });
  }

  invalidate() { this.creds = null; this.credsAt = 0; }

  async poll() {
    if (this.inflight) return this.inflight;
    this.inflight = this._poll().finally(() => { this.inflight = null; });
    return this.inflight;
  }

  async _poll() {
    // 瞬时失败：已读到过客户端（available）且连续失败未超过宽限时，原样保留上一份状态与 BP 身份，
    // 避免一次超时/连接抖动就把正在进行的选人会话说成“已退出”并清空名单（浮窗会闪、看板会断）。
    // 连续失败超过宽限、或从未成功读到客户端时，才切到调用方给出的降级状态并清空 BP 身份。
    const transient = fallback => {
      this.transientFailures += 1;
      if (this.lastState?.available && this.transientFailures <= TRANSIENT_FAILURE_GRACE) return this.lastState;
      this.bpIdentity = null;
      return fallback;
    };
    const commit = (state, identity = null) => {
      this.transientFailures = 0;
      this.bpIdentity = identity;
      this.lastState = state;
      return state;
    };
    try {
      // 注意：这里不再在每轮读取开始时清空 bpIdentity。读取期间服务端会并发取快照，
      // 先清空会让 BpAlliesService 误以为已离开选人，从而中止在途请求并重建会话（对局看板每轮闪一下的根因）。
      if (!this.creds || Date.now() - this.credsAt > 15000) {
        if (!(await this.discover())) {
          this.transientFailures = 0;
          return commit({ available: false, active: false, phase: 'none', message: '未检测到运行中的英雄联盟客户端；打开客户端进入选人后会自动出现。', updatedAt: Date.now() });
        }
      }
      let gf = await this.request('/lol-gameflow/v1/session');
      if (!gf.ok && (gf.status === 0 || gf.status === 401)) {
        // 客户端重启或凭据轮换后旧端口/旧令牌会连接失败或 401：先重新发现凭据再重试，而不是空凭据重试。
        // 只通过 discover 更新凭据；发现失败时保留旧凭据，避免一次抖动被误判成客户端退出。
        if (await this.discover(true)) gf = await this.request('/lol-gameflow/v1/session');
        if (!gf.ok && gf.status === 0) {
          // 重新发现后仍连不上：先给瞬时失败宽限，连续失败才如实显示等待态。
          this.lastState = transient({ available: false, active: false, phase: 'none', message: '未检测到运行中的英雄联盟客户端；打开客户端进入选人后会自动出现。', updatedAt: Date.now() });
          return this.lastState;
        }
      }
      if (!gf.ok) {
        if (gf.status === 401) this.invalidate();
        return commit({ available: true, active: false, phase: 'none', phaseLabel: '客户端主界面', message: '已发现客户端，但当前未进入选人阶段。排队或进入 BP 后会自动更新。', updatedAt: Date.now() });
      }
      const gamePhase = String(gf.data?.phase ?? 'None');
      if (gamePhase !== 'ChampSelect') {
        // 客户端明确处于非选人阶段：这是权威的“已离开 BP”，立即清理身份，BpAlliesService 随之结束会话。
        return commit({ available: true, active: false, phase: gamePhase, phaseLabel: PHASE_ZH[gamePhase] ?? gamePhase, message: `客户端当前：${PHASE_ZH[gamePhase] ?? gamePhase}。进入英雄选择后这里会自动显示只读 BP 建议。`, updatedAt: Date.now() });
      }
      const cs = await this.request('/lol-champ-select/v1/session');
      if (!cs.ok || !cs.data?.myTeam) {
        // 选人阶段里瞬时读不到会话（刚进入/刚结束/一次超时）不能直接当成离开选人：
        // 之前已在选人中就先沿用上一份状态；连续失败超过宽限、或从未读到过选人时才显示载入/主界面态。
        this.lastState = transient({ available: true, active: false, phase: 'ChampSelect', phaseLabel: '英雄选择（正在载入选人）', message: '选人刚开始或刚结束，稍等一下会自动刷新。', updatedAt: Date.now() });
        return this.lastState;
      }
      this.transientFailures = 0;
      this.lastState = normalizeChampSelect(cs.data, this.ctx);
      this.bpIdentity = extractBpIdentity(cs.data);
      return this.lastState;
    } catch {
      this.lastState = transient({ available: false, active: false, phase: 'none', message: '暂时无法读取客户端；训练功能不受影响，会自动重试。', updatedAt: Date.now() });
      return this.lastState;
    }
  }
}
