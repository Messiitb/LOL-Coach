/**
 * 敌方闪现估算计时 —— 前端纯逻辑模块（不依赖 DOM，可在 Node 中直接测试）。
 *
 * 原则：
 * - 服务端 /api/flash 是唯一权威状态；本模块不做乐观改写，只接受服务端返回的权威快照。
 * - 每个请求带会话 ID 与客户端序号；只有“会话未切换、序号不落后、版本不落后”的响应才会落地，
 *   乱序 / 过期 / 失败响应一律丢弃并提示，绝不污染当前界面状态。
 * - 倒计时显示优先基于服务端给出的游戏时钟（flash.gameTime + timer.readyAtGameTime）计算，
 *   向上取整，避免提前显示 00:00；游戏暂停（gameTime 不推进）时显示保持不变。
 *   expiresAt 仅作为缺少游戏时钟时的旧版回退。
 */
export const EMPTY_FLASH_STATE = Object.freeze({
  sessionId: null, version: 0, clockBasis: 'game', gameTime: null, baseCooldownSec: 300, adjustStepSec: 10, urgentSec: 15, readyDisplayMs: 3000, minRemainingMs: 1000, timers: [],
});

function finiteNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** 校验并规整一份来自服务端的 flash 快照；无效返回 null。 */
export function normalizeFlashState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const sessionId = typeof raw.sessionId === 'string' && raw.sessionId ? raw.sessionId : null;
  const gameTimeNum = Number(raw.gameTime);
  const gameTime = Number.isFinite(gameTimeNum) ? gameTimeNum : null;
  const readyDisplayMs = finiteNumber(raw.readyDisplayMs, 3000);
  const timers = Array.isArray(raw.timers) ? raw.timers.filter(t => t && typeof t === 'object' && typeof t.id === 'string' && t.id).map(t => ({
    ...t,
    expiresAt: finiteNumber(t.expiresAt, 0),
    reportedAt: finiteNumber(t.reportedAt, 0),
    lastChangedAt: finiteNumber(t.lastChangedAt, finiteNumber(t.reportedAt, 0)),
    cooldownSec: finiteNumber(t.cooldownSec, 300),
    baseCooldownSec: finiteNumber(t.baseCooldownSec, 300),
    manualAdjustmentSec: finiteNumber(t.manualAdjustmentSec, 0),
    revision: finiteNumber(t.revision, 0),
    readyAtGameTime: finiteNumber(t.readyAtGameTime, Number.NaN),
    changedAtGameTime: finiteNumber(t.changedAtGameTime, Number.NaN),
    hideAtGameTime: finiteNumber(t.hideAtGameTime, Number.NaN),
    hideAt: finiteNumber(t.hideAt, finiteNumber(t.expiresAt, 0) + readyDisplayMs),
    spellKey: typeof t.spellKey === 'string' && t.spellKey ? t.spellKey : '闪现',
    spellName: typeof t.spellName === 'string' && t.spellName ? t.spellName : (typeof t.spellKey === 'string' && t.spellKey ? t.spellKey : '闪现'),
    spellIcon: typeof t.spellIcon === 'string' ? t.spellIcon : '',
    canAdjust: Boolean(t.canAdjust),
    canExtend: Boolean(t.canExtend),
    canAdjustEarlier: Boolean(t.canAdjustEarlier),
  })) : [];
  return {
    sessionId,
    version: Math.max(0, Math.floor(finiteNumber(raw.version, 0))),
    clockBasis: raw.clockBasis === 'game' ? 'game' : 'wall',
    gameTime,
    baseCooldownSec: finiteNumber(raw.baseCooldownSec, 300),
    adjustStepSec: finiteNumber(raw.adjustStepSec, 10),
    urgentSec: finiteNumber(raw.urgentSec, 15),
    readyDisplayMs,
    minRemainingMs: finiteNumber(raw.minRemainingMs, 1000),
    timers,
  };
}

/** 剩余毫秒 → MM:SS（向上取整；未到点绝不显示 00:00）。 */
export function flashClockText(remainingMs) {
  const sec = Math.max(0, Math.ceil(finiteNumber(remainingMs, 0) / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

/**
 * 某条计时在给定游戏时钟（constants.gameTime）下的展示视图：
 * - 只要 timer.readyAtGameTime 与 constants.gameTime 都有效，就只用游戏时钟计算剩余时间；
 *   游戏暂停时 gameTime 不变，显示保持冻结（不读本地时钟）。
 * - 否则回退到旧版 expiresAt / nowMs 墙钟计算（只用于旧数据/缺少游戏时钟的测试）。
 * - 向上取整显示剩余秒数；remainingMs <= 0 → ready；
 * - 0 < remainingMs <= urgentSec*1000 → urgent（第 15 秒边界含 15 秒）；
 * - gameTime >= hideAtGameTime → hidden（到期后保留约 3 秒再收起）。
 */
export function flashTimerView(timer, nowMs, constants = {}) {
  const now = finiteNumber(nowMs, Date.now());
  const urgentSec = finiteNumber(constants.urgentSec, 15);
  const readyDisplayMs = finiteNumber(constants.readyDisplayMs, 3000);
  const gameTime = finiteNumber(constants.gameTime, Number.NaN);
  const readyAtGameTime = finiteNumber(timer?.readyAtGameTime, Number.NaN);
  const useGameClock = Number.isFinite(gameTime) && Number.isFinite(readyAtGameTime);
  if (useGameClock) {
    const changedAtGameTime = finiteNumber(timer?.changedAtGameTime, readyAtGameTime);
    const hideAtGameTime = finiteNumber(timer?.hideAtGameTime, Math.max(readyAtGameTime, changedAtGameTime) + readyDisplayMs / 1000);
    const rawRemainingMs = Math.round((readyAtGameTime - gameTime) * 1000);
    const ready = rawRemainingMs <= 0;
    const remainingMs = Math.max(0, rawRemainingMs);
    const remainingSec = ready ? 0 : Math.ceil(rawRemainingMs / 1000);
    const urgent = !ready && remainingSec <= urgentSec;
    const hidden = gameTime >= hideAtGameTime;
    const hideAt = now + Math.max(0, Math.round((hideAtGameTime - gameTime) * 1000));
    return {
      hidden,
      ready,
      urgent,
      state: hidden ? 'hidden' : ready ? 'ready' : urgent ? 'urgent' : 'cooling',
      remainingMs,
      remainingSec,
      clock: flashClockText(remainingMs),
      hideAt,
      hideAtGameTime,
      gameTime,
    };
  }
  const expiresAt = finiteNumber(timer?.expiresAt, now);
  const lastChangedAt = finiteNumber(timer?.lastChangedAt, finiteNumber(timer?.reportedAt, 0));
  const hideAt = Math.max(finiteNumber(timer?.hideAt, Number.NaN), Math.max(expiresAt, lastChangedAt) + readyDisplayMs);
  const hideAtSafe = Number.isFinite(hideAt) ? hideAt : Math.max(expiresAt, lastChangedAt) + readyDisplayMs;
  const rawRemainingMs = expiresAt - now;
  const ready = rawRemainingMs <= 0;
  const remainingMs = Math.max(0, rawRemainingMs);
  const remainingSec = ready ? 0 : Math.ceil(rawRemainingMs / 1000);
  const urgent = !ready && remainingSec <= urgentSec;
  const hidden = now >= hideAtSafe;
  return {
    hidden,
    ready,
    urgent,
    state: hidden ? 'hidden' : ready ? 'ready' : urgent ? 'urgent' : 'cooling',
    remainingMs,
    remainingSec,
    clock: flashClockText(remainingMs),
    hideAt: hideAtSafe,
    gameTime: null,
  };
}

/**
 * 创建前端客户端。
 * @param {{ post?: (url: string, body: object) => Promise<any>, now?: () => number }} options
 *   post 由调用方注入（界面传 app.mjs 的 post；测试注入假实现）。
 */
export function createFlashClient({ post, now = () => Date.now() } = {}) {
  let current = { ...EMPTY_FLASH_STATE, timers: [] };
  let sessionEpoch = 0;
  let globalSeq = 0;
  let appliedSeq = 0;
  let reportPending = 0;
  const pendingById = new Map();
  const listeners = new Set();
  const notices = [];

  function emit(event) {
    for (const listener of [...listeners]) { try { listener({ state: current, event }); } catch { /* 单个监听器出错不影响其他监听器 */ } }
  }
  function notice(message, tone = 'info') {
    if (!message) return;
    const item = { type: 'notice', message: String(message), tone };
    notices.push(item);
    if (notices.length > 20) notices.shift();
    emit(item);
  }
  function pendingTotal() {
    let total = reportPending;
    for (const count of pendingById.values()) total += count;
    return total;
  }

  function adoptState(next) {
    current = next;
  }

  /** 从轮询的 /api/state 同步权威快照：会话变了直接替换并作废旧会话请求；同会话只接受不落后于当前版本的快照。 */
  function syncFromServer(raw) {
    const next = normalizeFlashState(raw);
    if (!next) return false;
    if (next.sessionId !== current.sessionId) {
      sessionEpoch += 1;
      adoptState(next);
      emit({ type: 'session', sessionId: next.sessionId });
      return true;
    }
    if (next.version < current.version) return false;
    if (next.version === current.version) {
      // 同版本（例如纯时间推移导致列表清理），仍可用最新数据刷新 expiresAt/收起状态。
      const changed = JSON.stringify(next) !== JSON.stringify(current);
      if (!changed) return false;
    }
    adoptState(next);
    emit({ type: 'sync' });
    return true;
  }

  /** 显式清空本地视图（例如切换模式/关闭页面时）；会作废所有在途响应。 */
  function reset() {
    sessionEpoch += 1;
    adoptState({ ...EMPTY_FLASH_STATE, timers: [] });
    emit({ type: 'reset' });
  }

  function handleSuccess(res, { action = '', silent = false } = {}) {
    if (res?.flash) {
      const next = normalizeFlashState(res.flash);
      if (next && next.sessionId === current.sessionId) {
        if (next.version > current.version || next.version === current.version) adoptState(next);
      }
    }
    if (res?.message && !silent) notice(res.message, 'info');
    emit({ type: 'ack', action, response: res });
  }

  /**
   * 发送明确动作；立即发送（不串行阻塞），响应落地时按会话/序号/版本校验，旧响应丢弃。
   * 返回 Promise<{ ok: boolean, stale?: boolean, message?: string, response?: any }>，不会抛异常。
   */
  function send(payload, { kind = 'mutation', silent = false, recordId = null, trackReport = false } = {}) {
    if (!post || typeof post !== 'function') return Promise.resolve({ ok: false, stale: false, message: '当前环境无法发送操作。' });
    const body = payload && typeof payload === 'object' ? { ...payload } : null;
    if (!body) return Promise.resolve({ ok: false, stale: false, message: '操作参数无效。' });
    const sessionId = current.sessionId || (typeof body.sessionId === 'string' ? body.sessionId : null);
    if (!sessionId) {
      const message = '现在没有进行中的对局。进入真实对局或演示后再记录闪现。';
      if (!silent) notice(message, 'error');
      return Promise.resolve({ ok: false, stale: false, message });
    }
    const epoch = sessionEpoch;
    const mySeq = ++globalSeq;
    if (trackReport) reportPending += 1;
    else if (recordId) pendingById.set(recordId, (pendingById.get(recordId) || 0) + 1);
    emit({ type: 'pending', pending: pendingTotal() });
    let request;
    try { request = Promise.resolve(post('/api/flash', { ...body, sessionId })); }
    catch (error) { request = Promise.reject(error); }
    return request.then(res => {
      if (trackReport) reportPending = Math.max(0, reportPending - 1);
      else if (recordId) { const left = (pendingById.get(recordId) || 1) - 1; if (left > 0) pendingById.set(recordId, left); else pendingById.delete(recordId); }
      if (epoch !== sessionEpoch || mySeq < appliedSeq) {
        emit({ type: 'pending', pending: pendingTotal() });
        emit({ type: 'discarded', reason: 'stale', seq: mySeq });
        return { ok: false, stale: true, message: '这次操作的响应已经过期，已忽略。' };
      }
      const incoming = res?.flash ? normalizeFlashState(res.flash) : null;
      if (incoming && incoming.sessionId !== current.sessionId) {
        emit({ type: 'pending', pending: pendingTotal() });
        emit({ type: 'discarded', reason: 'session', seq: mySeq });
        return { ok: false, stale: true, message: '对局已切换，这次操作没有生效。' };
      }
      if (incoming && incoming.version < current.version) {
        emit({ type: 'pending', pending: pendingTotal() });
        emit({ type: 'discarded', reason: 'version', seq: mySeq });
        return { ok: false, stale: true, message: '收到的是较旧的计时状态，已忽略。' };
      }
      appliedSeq = Math.max(appliedSeq, mySeq);
      if (incoming) adoptState(incoming);
      emit({ type: 'pending', pending: pendingTotal() });
      handleSuccess(res, { action: kind, silent });
      return { ok: true, response: res };
    }, error => {
      if (trackReport) reportPending = Math.max(0, reportPending - 1);
      else if (recordId) { const left = (pendingById.get(recordId) || 1) - 1; if (left > 0) pendingById.set(recordId, left); else pendingById.delete(recordId); }
      emit({ type: 'pending', pending: pendingTotal() });
      if (epoch !== sessionEpoch || mySeq < appliedSeq) {
        emit({ type: 'discarded', reason: 'stale-error', seq: mySeq });
        return { ok: false, stale: true, message: '这次操作的响应已经过期，已忽略。' };
      }
      const message = (error && typeof error.message === 'string' && error.message) ? error.message : '操作没有完成，请稍后再试。';
      if (!silent) {
        emit({ type: 'error', message, seq: mySeq });
        notice(message, 'error');
      }
      return { ok: false, stale: false, message };
    });
  }

  return {
    getState: () => current,
    getNotices: () => [...notices],
    pendingCount: pendingTotal,
    isReportBusy: () => reportPending > 0,
    isRecordPending: id => (pendingById.get(id) || 0) > 0,
    subscribe(listener) { if (typeof listener === 'function') listeners.add(listener); return () => listeners.delete(listener); },
    syncFromServer,
    reset,
    report(payload) {
      const body = { action: 'report_flash', ...(payload || {}) };
      return send(body, { kind: 'report_flash', trackReport: true });
    },
    adjust(id, deltaSeconds, expectedRevision) {
      const delta = Number(deltaSeconds);
      if (typeof id !== 'string' || !id || !Number.isFinite(delta) || delta === 0 || !Number.isInteger(delta) || Math.abs(delta) > 600) {
        notice('修正量无效：需要非零整数秒（绝对值不超过 600）。', 'error');
        return Promise.resolve({ ok: false, message: '修正量无效' });
      }
      return send({ action: 'adjust_flash', id, deltaSeconds: delta, ...(Number.isFinite(Number(expectedRevision)) ? { expectedRevision: Number(expectedRevision) } : {}) }, { kind: 'adjust_flash', recordId: id });
    },
    clear(id) {
      if (typeof id !== 'string' || !id) return Promise.resolve({ ok: false, message: '记录不存在' });
      return send({ action: 'clear_flash', id }, { kind: 'clear_flash', recordId: id });
    },
    clearAll() { return send({ action: 'clear_all_flash' }, { kind: 'clear_all_flash' }); },
    ackReady(id, revision) {
      if (typeof id !== 'string' || !id) return Promise.resolve({ ok: false, message: '记录不存在' });
      return send({ action: 'ack_ready', id, revision: Number(revision) || 0 }, { kind: 'ack_ready', silent: true });
    },
  };
}
