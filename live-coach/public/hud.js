/* 桌面版「置顶小窗」页面（v1.7 精简版）：独立 WebView2 窗口加载它，只读本机 /api/state。
   只显示公开数据的精简摘要；不接收键鼠输入，不向游戏发送任何操作。 */
const root = document.getElementById('hudPipRoot');
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const compactGold = value => {
  const n = Math.max(0, Math.round(Number(value) || 0));
  return n >= 10000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString('zh-CN');
};

function renderHud(state) {
  const a = state?.assistant; const snap = state?.snapshot;
  if (!a || !snap?.own) return '<div class="hud-pip hud-pip-empty"><div class="hud-pip-brand">局内助手</div><p>等待对局公开数据…</p></div>';
  const own = snap.own || {}; const np = state.nowPlan || {};
  const ally = a.team?.ally || {}, enemy = a.team?.enemy || {};
  const dragon = a.objectives?.dragon || { clockText: '—' };
  const baron = a.objectives?.baron || { clockText: '—' };
  const lane = a.lane?.available ? `下路 ${a.lane.ally?.cs ?? 0}:${a.lane.enemy?.cs ?? 0} 刀 · 装评 ${compactGold(a.lane.ally?.itemValue)}:${compactGold(a.lane.enemy?.itemValue)}` : '下路数据等待中';
  // 阵亡与回线：我方阵亡保留复活秒数；对线敌方阵亡只写「阵亡中」（不显示秒数）；
  // 对线敌方复活后由 timerBoard.returns 给出回线倒计时，走到 0 整行消失。
  const deadParts = [];
  for (const d of (a.dead || [])) {
    if (d.side === 'ally') deadParts.push(`我${d.name} ${d.secondsLeft ? `${d.secondsLeft}秒后复活` : '即将复活'}`);
    else if (d.laneOpponent) deadParts.push(`敌${d.name} 阵亡中`);
  }
  for (const r of (a.timerBoard?.returns || [])) deadParts.push(`敌${r.name} 回线 ${r.clockText}`);
  const dead = deadParts.join(' · ');
  const change = (a.itemWatch?.changes || []).slice(-1)[0];
  const changeText = change ? `${change.championName} ${change.items.map(it => it.name).join('、')}` : '';
  return `<div class="hud-pip">
    <div class="hud-pip-top"><span class="hud-pip-brand">局内助手</span><b class="hud-pip-time">${esc(a.timeText || '')}</b></div>
    <div class="hud-pip-hero"><strong>${esc(own.champion?.name || own.name || '你的英雄')}</strong><span>${esc(a.phase?.label || '')} · Lv.${esc(own.level ?? 1)}</span></div>
    <div class="hud-pip-alive"><span>我 <b>${esc(ally.alive ?? 0)}</b>/${esc(ally.total ?? 0)}</span><span>敌 <b class="foe">${esc(enemy.alive ?? 0)}</b>/${esc(enemy.total ?? 0)}</span></div>
    <div class="hud-pip-now"><small>现在该做什么</small><strong>${esc(np.title || '先站稳，再补刀')}</strong></div>
    <div class="hud-pip-timers"><span><small>小龙</small><b>${esc(dragon.clockText || '—')}</b></span><span><small>男爵</small><b>${esc(baron.clockText || '—')}</b></span><span><small>报点</small><b>${esc(a.marks?.active ?? 0)}</b></span></div>
    <div class="hud-pip-line">${esc(lane)}</div>
    ${dead ? `<div class="hud-pip-line">${esc(dead)}</div>` : ''}
    ${changeText ? `<div class="hud-pip-line">新装：${esc(changeText)}</div>` : ''}
    <p class="hud-pip-boundary">只读公开数据 · 倒计时为估算</p>
  </div>`;
}

let failureShown = false;
async function refresh() {
  try {
    const res = await fetch('/api/state', { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    root.innerHTML = renderHud(await res.json());
    failureShown = false;
  } catch {
    if (!failureShown) {
      failureShown = true;
      root.innerHTML = '<div class="hud-pip hud-pip-empty"><div class="hud-pip-brand">局内助手</div><p>暂时连不上本机服务，正在重试…</p></div>';
    }
  }
}
refresh();
setInterval(refresh, 800);
