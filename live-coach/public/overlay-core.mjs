/* 局内悬浮层“只在该提醒时出现”的纯规则，便于单独回归。
 * 输入是 /api/state 的 nowPlan；不读取任何游戏内存或界面。
 * urgent（血/蓝告急）在条件解除前保持；alert 每个原因只出现约 6.5 秒；
 * steady（正常对线节奏）一律隐藏。 */

export const OVERLAY_ALERT_HOLD_MS = 6500;

function fallbackKey(plan) {
  return `${plan.label || ''}|${String(plan.title || '').replace(/\d+(?:\.\d+)?%?/g, '#')}`;
}

/**
 * @param {object} state  /api/state
 * @param {number} now    Date.now()
 * @param {{key: string, until: number}} memory  调用方保持同一对象，用于限时/去重
 * @returns {{key: string, text: string, tone: string, persistent: boolean}|null}
 */
export function chooseOverlayBrief(state, now, memory) {
  const mem = memory || { key: '', until: 0 };
  const status = String(state?.status || '');
  const plan = state?.nowPlan;
  const active = status === 'connected' || status === 'demo';
  if (!active || !state?.snapshot?.own || !plan) {
    mem.key = ''; mem.until = 0; return null;
  }
  const urgency = String(plan.urgency || '');
  const urgent = urgency === 'urgent' || plan.voice === true;
  const alert = urgency === 'alert';
  const text = String(plan.title || '').trim();
  if ((!urgent && !alert) || !text) {
    mem.key = ''; mem.until = 0; return null;
  }
  const key = String(plan.voiceKey || fallbackKey(plan));
  const persistent = urgency === 'urgent';
  if (key !== mem.key) {
    mem.key = key;
    mem.until = persistent ? Number.POSITIVE_INFINITY : now + OVERLAY_ALERT_HOLD_MS;
  } else if (persistent && mem.until !== Number.POSITIVE_INFINITY) {
    mem.until = Number.POSITIVE_INFINITY;
  }
  // 非 urgent 的提醒只在一段时间内出现；同一原因结束后不会每 700ms 重新弹出。
  if (!persistent && now >= mem.until) return null;
  const tone = String(plan.tone || (urgent ? 'urgent' : 'alert')).toLowerCase().replace(/[^a-z]/g, '') || 'alert';
  return { key, text, tone, persistent };
}
