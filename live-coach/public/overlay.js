/* LOL Coach · 局内全屏浮层（v2.1，左上常驻简报已移除）
   一张 1920×1080 的透明、点击穿透浮层承载所有局内 HUD：
   - 顶部居中：装备与真眼提醒（短时出现）
   - 右上：对局计时（回线 / 闪现估算；v2.18 修订起不再显示小龙/男爵资源计时）
   - 按住 Tab：贴计分板左侧的实时经济估算小窗（松开即收，不压暗屏幕）
   - 按你的游戏商店键（或演示预览按钮）：商店推荐图标
   - 屏幕下方 80%：原来的一行重点提醒
   按住 Tab：不显示任何遮挡游戏计分板的窗口，浮层始终鼠标穿透；
   桌面端观察原生计分板上的鼠标点击并发来坐标，命中原生计分板的召唤师技能图标时开始/清除计时。
   全部数据只来自本机 /api/state 的公开数据与本地规则；不读内存、不猜冷却、不操作游戏。 */
import { chooseOverlayBrief } from './overlay-core.mjs';
import {
  buildNativeScoreboardModel, nativeScoreboardAction, nativeScoreboardRequestBody, parseScoreboardClickMessage,
} from './native-scoreboard.mjs';

const root = document.getElementById('gameOverlayRoot');
const bridge = (window.chrome && window.chrome.webview) ? window.chrome.webview : null;
const S = window.LiveCoachSettings || null;
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const iconSrc = value => { const s = String(value ?? '').trim(); if (!s) return ''; return s.startsWith('/') ? s : '/' + s.replace(/^\.\//, ''); };

let latestState = null;
let lastHtml = '';
let errors = 0;
let shopVisible = false;
let economyHeld = false;
let briefVisible = true;
let lolVisible = false;
let lolPayload = null;
let lolNextFetch = 0;
const alertMemory = { key: '', until: 0 };
let sbNotice = '';
let sbNoticeTimer = null;
let sbPending = false;

function fmtGold(value) {
  const n = Math.max(0, Math.round(Number(value) || 0));
  return n.toLocaleString('en-US');
}
function diffText(diff) {
  const n = Math.round(Number(diff) || 0);
  if (!n) return '持平';
  return `${n > 0 ? '领先' : '落后'} ${fmtGold(Math.abs(n))}G`;
}
function diffSign(diff) {
  const n = Math.round(Number(diff) || 0);
  return `${n > 0 ? '+' : ''}${n.toLocaleString('en-US')}`;
}
function clampText(value, n) {
  const s = String(value || '').trim();
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}
function avatarHtml(portrait, name, cls) {
  const src = iconSrc(portrait);
  const initial = esc((String(name || '?').trim() || '?').slice(0, 1));
  return src
    ? `<img class="${esc(cls || 'ov-avatar')}" src="${esc(src)}" alt="${esc(name || '')}" draggable="false">`
    : `<span class="${esc(cls || 'ov-avatar')} ov-avatar-fallback" aria-hidden="true">${initial}</span>`;
}

function isActive(state) {
  return Boolean(state && state.snapshot) && (state.status === 'connected' || (state.mode === 'demo' && state.status === 'demo'));
}

/* ---------- 对局计时：右上角竖列 ---------- */
function timerRows(a, flash) {
  const board = a.timerBoard || {};
  const rows = [];
  // 玩家/计分板/聊天播报上报的敌方召唤师技能冷却估算：与既有「对局计时」同列显示，不再新增窗口；到期后 5 秒由服务端收起。
  const reported = Array.isArray(flash?.timers) ? flash.timers.slice().sort((x, y) => (Number(x.readyAtGameTime) || 0) - (Number(y.readyAtGameTime) || 0) || x.expiresAt - y.expiresAt) : [];
  for (const t of reported) {
    const name = t.championName || '敌方英雄';
    const lane = t.laneLabel || '分路未知';
    const spell = t.spellName || t.spellKey || '闪现';
    const sourceLabel = t.sourceLabel || (t.source === 'scoreboard' ? '计分板上报' : (t.source === 'voice' ? '语音上报' : (t.source === 'chat' ? '聊天播报' : '玩家上报')));
    const ready = Boolean(t.ready);
    const urgent = !ready && Boolean(t.urgent);
    const clock = ready ? 'UP · 预计可用' : (t.remainingText || '00:00');
    const cls = `ov-timer-row is-flash is-report${urgent ? ' is-urgent' : ''}${ready ? ' is-ready' : ''}`;
    const title = `${name}（${lane}）${spell} · ${sourceLabel}后的预计可用时间估算（不是自动检测，未计入未知符文/装备急速）`;
    rows.push(`<div class="${cls}" title="${esc(title)}">${avatarHtml(t.portrait, name, 'ov-timer-avatar')}<div class="ov-timer-txt"><small>${esc(name)} · ${esc(lane)} · ${esc(spell)}·估算</small><b>${esc(clock)}</b></div></div>`);
  }
  // 回线：只在对线敌方复活后才出现，从复活那一刻起按分路固定秒数递减；阵亡期间不显示任何倒计时。
  for (const r of Array.isArray(board.returns) ? board.returns : []) {
    rows.push(`<div class="ov-timer-row is-respawn" title="${esc(r.name || '对线敌人')} 回线估算（复活后步行回线 ${esc(r.returnSec ?? '')} 秒）">${avatarHtml(r.portrait, r.name, 'ov-timer-avatar')}<div class="ov-timer-txt"><small>${esc(r.name || '对线敌人')}${r.level ? ` · Lv.${esc(r.level)}` : ''} · 回线</small><b>${esc(r.clockText || '—')}</b></div></div>`);
  }
  for (const r of Array.isArray(board.summoners) ? board.summoners : []) {
    const spell = r.icon ? `<img class="ov-spell-ico" src="${esc(iconSrc(r.icon))}" alt="" draggable="false">` : '';
    rows.push(`<div class="ov-timer-row is-flash" title="${esc(r.championName || '对手')} ${esc(r.name || '闪现')} 估算冷却（聊天播报自动计时或手动报点）">${avatarHtml(r.portrait, r.championName || r.name, 'ov-timer-avatar')}${spell}<div class="ov-timer-txt"><small>${esc(r.championName || '对手')} · ${esc(r.name || '闪现')}</small><b>${esc(r.clockText || '—')}</b></div></div>`);
  }
  for (const r of Array.isArray(board.abilities) ? board.abilities : []) {
    const spell = r.icon ? `<img class="ov-spell-ico" src="${esc(iconSrc(r.icon))}" alt="" draggable="false">` : '';
    rows.push(`<div class="ov-timer-row is-ability">${avatarHtml(r.portrait, r.championName || r.name, 'ov-timer-avatar')}${spell}<div class="ov-timer-txt"><small>${esc(r.championName || '对手')} · ${esc(r.name || '关键技能')}</small><b>${esc(r.clockText || '—')}</b></div></div>`);
  }
  const hasTimers = rows.length > 0;
  if (!hasTimers) {
    // 对局计时是常驻小浮窗：即使暂时没有任何计时也保持在原地，避免时有时无。
    rows.push(`<div class="ov-timers-empty" role="status"><i aria-hidden="true"></i><span><b>回线 · 双招 · 技能</b> 暂无倒计时</span></div>`);
  }
  return `<section class="ov-timers${hasTimers ? '' : ' is-empty'}" aria-label="对局计时"><div class="ov-timers-head"><b>对局计时</b><small>常驻 · 估算</small></div><div class="ov-timers-list">${rows.join('')}</div></section>`;
}

/* ---------- 装备与真眼提醒：顶部居中短时一句 ---------- */
function itemAlertHtml(a) {
  const x = a && a.itemAlert; if (!x) return '';
  const items = Array.isArray(x.items) ? x.items : [];
  const names = items.map(it => `${it.name || '装备'}${Number(it.count) > 1 ? ' ×' + Number(it.count) : ''}`).join('、') || '装备变化';
  const who = `敌方${x.roleLabel ? esc(x.roleLabel) : ''} · ${esc(x.championName || '对手')}`;
  const text = x.kind === 'ward' ? `${who} 补了控制守卫` : `${who} 购入 ${names}`;
  return `<div class="ov-alert" role="status"><span class="ov-alert-mark" aria-hidden="true">◆</span><div><small>装备与真眼提醒 · 5 秒后收起</small><strong>${esc(text)}</strong></div></div>`;
}

/* ---------- 商店推荐：按你的游戏商店键才出现，只给两件成装图标（第一件大件；未出鞋时第二件为鞋子，已出鞋含草鞋时顺延为下一件大件） ---------- */
function shopTiles(snap) {
  const shop = (snap && snap.shop) || {}; if (!shop.available) return '';
  const picks = Array.isArray(shop.picks) ? shop.picks.filter(Boolean).slice(0, 2) : [shop.nextTarget, shop.secondTarget].filter(Boolean).slice(0, 2);
  const seen = new Set(); const tiles = [];
  picks.forEach((item, i) => {
    const key = String((item && (item.id ?? item.name ?? item.icon)) || ''); if (!key || seen.has(key)) return;
    seen.add(key);
    const name = String((item && item.name) || '装备');
    const first = i === 0;
    const secondPrefix = item.isBoot ? '鞋子：' : '下下件：';
    const label = first ? ((item.canAfford ? '可合成：' : '下一件：') + name) : (secondPrefix + name);
    const cls = ['shop-icon', first ? 'is-target' : 'is-suggest', first ? 'is-next' : 'is-second'];
    if (item.canAfford && (first || item.isBoot)) cls.push('is-buy');
    const src = iconSrc(item && item.icon);
    const img = src ? `<img src="${esc(src)}" alt="${esc(label)}" draggable="false">` : '<span class="shop-no-icon" aria-hidden="true"></span>';
    tiles.push(`<span class="${esc(cls.join(' '))}" role="img" aria-label="${esc(label)}" title="${esc(label)}">${img}</span>`);
  });
  return tiles.length ? `<section class="ov-shop" aria-label="商店推荐"><div class="shop-shell shop-icons" role="group" aria-label="装备推荐">${tiles.join('')}</div></section>` : '';
}

/* ---------- Tab 经济对比：按住显示，左侧贴近计分板的小窗，无全屏暗幕 ---------- */
function economyHtml(a) {
  const e = a && a.economy; if (!e || !Array.isArray(e.rows)) return '';
  // 优先展示 economy.live 的实时经济估算；旧快照没有 live 时回退到装备参考值，
  // 避免回放旧数据时整块浮窗消失。
  const liveMode = Boolean(e.live && Number.isFinite(Number(e.live.allyTotal)) && Number.isFinite(Number(e.live.enemyTotal)));
  const allyTotal = liveMode ? e.live.allyTotal : e.allyTotal;
  const enemyTotal = liveMode ? e.live.enemyTotal : e.enemyTotal;
  const diff = Math.round(Number(liveMode ? e.live.diff : e.diff) || 0);
  const rows = e.rows.map(r => {
    const allyValue = liveMode ? r.allyLiveValue : r.allyValue;
    const enemyValue = liveMode ? r.enemyLiveValue : r.enemyValue;
    const d = Math.round(Number(liveMode ? r.liveDiff : r.diff) || 0);
    const cls = d > 0 ? 'is-up' : d < 0 ? 'is-down' : 'is-even';
    return `<div class="ov-econ-row" aria-label="${esc(r.label)}：我方 ${esc(r.ally ? r.ally.name : '—')} ${fmtGold(allyValue)}G，敌方 ${esc(r.enemy ? r.enemy.name : '—')} ${fmtGold(enemyValue)}G，${esc(diffText(d))}">
      <span class="ov-econ-role"><small>${esc(r.label)}</small>${avatarHtml(r.ally && r.ally.portrait, r.ally && r.ally.name, 'ov-econ-avatar')}</span>
      <b>${fmtGold(allyValue)}</b><em class="${cls}">${esc(diffSign(d))}</em><b>${fmtGold(enemyValue)}</b>${avatarHtml(r.enemy && r.enemy.portrait, r.enemy && r.enemy.name, 'ov-econ-avatar')}
    </div>`;
  }).join('');
  const title = liveMode ? '实时经济估算' : '装备金币对比';
  const note = liveMode ? e.live.note : e.note;
  return `<div class="ov-econ-layer" role="dialog" aria-label="Tab 实时经济对比">
    <section class="ov-econ-panel">
      <div class="ov-econ-head"><div><span class="ov-kicker">TAB · 按住显示</span><h2>${esc(title)}</h2></div><small>松开 Tab 收起</small></div>
      <div class="ov-econ-total"><span>我方 <b>${fmtGold(allyTotal)}G</b></span><em class="${diff >= 0 ? 'is-up' : 'is-down'}">${diff >= 0 ? '领先' : '落后'} ${fmtGold(Math.abs(diff))}G</em><span>敌方 <b>${fmtGold(enemyTotal)}G</b></span></div>
      <div class="ov-econ-rows">${rows}</div>
      <p class="ov-econ-note">${esc(note)}${e.inferred ? ' 部分位置按职业推断，以游戏内实际分路为准。' : ''}</p>
    </section>
  </div>`;
}

/* ---------- 原生计分板点击计时：不绘制遮挡层，只处理桌面端观察到的点击 ---------- */
function scoreboardNotice(text) {
  sbNotice = String(text || '');
  clearTimeout(sbNoticeTimer);
  if (sbNotice) sbNoticeTimer = setTimeout(() => { sbNotice = ''; rerender(); }, 2600);
}

async function handleScoreboardClick(click) {
  if (!latestState || sbPending) return;
  const geometryInput = { width: click.width, height: click.height, globalScale: click.globalScale, mirrored: click.mirrored };
  const model = buildNativeScoreboardModel(latestState, geometryInput, 0);
  if (!model.visible) {
    if (model.message) scoreboardNotice(model.message);
    return;
  }
  const action = nativeScoreboardAction(model, click.x, click.y, click.button);
  if (action.type === 'none') {
    // 点在计分板空白处不提示；点中但无需动作（已在计时/尚未计时）给出简短原因。
    if (action.reason && !action.miss) scoreboardNotice(action.reason);
    return;
  }
  const body = nativeScoreboardRequestBody(action, model.sessionId);
  if (!body) { scoreboardNotice(model.message || '当前对局尚未就绪，无法计时。'); return; }
  sbPending = true;
  try {
    const response = await fetch('/api/flash', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-live-coach': '1' },
      body: JSON.stringify(body),
    });
    let data = null;
    try { data = await response.json(); } catch { /* 非 JSON 响应按失败处理 */ }
    if (data && data.flash && latestState) latestState = { ...latestState, flash: data.flash };
    if (!response.ok || !data || data.ok === false) {
      scoreboardNotice((data && data.message) || '操作未完成，请稍后再试。');
    } else if (action.type === 'report') {
      scoreboardNotice(`${action.row.name} · ${action.cell.spellName} 已开始计时（估算，右键可清除）`);
    } else {
      scoreboardNotice(`已清除 ${action.row.name} · ${action.cell.spellName} 的计时`);
    }
  } catch {
    scoreboardNotice('操作未完成：没有连接到本机教练服务。');
  } finally {
    sbPending = false;
    rerender();
  }
}

/* ---------- LOL 助手：原项目顶部提示（单独开关；不依赖当前是否在对局） ---------- */
function lolTipHtml() {
  const d = lolPayload;
  if (!d || !d.available) return '';
  const secs = Math.max(0, Math.floor(Number(d.gameTime) || 0));
  const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
  const gd = Math.round(Number(d.goldDiff) || 0);
  const kd = Math.round(Number(d.killDiff) || 0);
  const my = d.myTeam || {};
  const tf = (Array.isArray(d.teamfightAdvice) ? d.teamfightAdvice : []).slice(0, 2);
  const bd = (Array.isArray(d.buildAdvice) ? d.buildAdvice : []).slice(0, 1);
  const isSample = d.source !== 'game';
  return `<section class="ov-lol-tip" aria-label="LOL 助手悬浮提示">
    <div class="ov-lol-head"><b>LOL 助手</b><span class="ov-lol-src">${isSample ? '示例数据 · 非真实对局' : '对局实况'}</span><time>${time}</time></div>
    <div class="ov-lol-diffs">
      <span>经济 <b class="${gd >= 0 ? 'is-pos' : 'is-neg'}">${gd >= 0 ? '+' : ''}${fmtGold(gd)}</b></span>
      <span>击杀 <b class="${kd >= 0 ? 'is-pos' : 'is-neg'}">${kd >= 0 ? '+' : ''}${kd}</b></span>
      <span>我方 <b>${esc(my.kills ?? 0)}/${esc(my.deaths ?? 0)}</b></span>
    </div>
    <div class="ov-lol-advice">
      ${tf.map(text => `<div class="ov-lol-tf"><em>打团</em><span>${esc(text)}</span></div>`).join('')}
      ${bd.map(text => `<div class="ov-lol-bd"><em>出装</em><span>${esc(text)}</span></div>`).join('')}
    </div>
  </section>`;
}

/* ---------- 统一渲染 ---------- */
function buildView(state) {
  // 「LOL 助手 → 局内浮窗设置」总开关：关闭后整张透明浮层不渲染任何内容。
  if (S && !S.getOverlayEnabled()) return '';
  const bits = [];
  const a = state && state.assistant;
  const own = state && state.snapshot && state.snapshot.own;
  if (isActive(state) && a && own) {
    if (briefVisible && (!S || S.getHudEnabled())) {
      const brief = chooseOverlayBrief(state, Date.now(), alertMemory);
      if (brief) {
        const tone = String(brief.tone || 'alert').toLowerCase().replace(/[^a-z]/g, '') || 'alert';
        bits.push(`<div class="ov-brief-slot"><div class="go-brief go-brief-${esc(tone)}" role="status"><i aria-hidden="true"></i><span>${esc(brief.text)}</span></div></div>`);
      }
    }
    const rightBits = [];
    if (!S || S.getOvTimersEnabled()) {
      const timers = timerRows(a, state.flash);
      if (timers) rightBits.push(timers);
    }
    if (shopVisible && (!S || S.getOvShopEnabled())) { const shop = shopTiles(state.snapshot); if (shop) rightBits.push(shop); }
    if (rightBits.length) bits.push(`<div class="ov-right">${rightBits.join('')}</div>`);
    if (!S || S.getOvAlertsEnabled()) bits.push(itemAlertHtml(a));
    if (economyHeld && (!S || S.getOvEconomyEnabled())) bits.push(economyHtml(a));
  }
  if (sbNotice) bits.push(`<div class="ov-sb-toast" role="status">${esc(sbNotice)}</div>`);
  if (lolVisible) {
    const tip = lolTipHtml();
    if (tip) bits.push(tip);
  }
  if (!bits.length) return '';
  return `<div class="ov-root">${bits.join('')}</div>`;
}

function render(state) {
  latestState = state;
  const html = buildView(state);
  if (html !== lastHtml) { lastHtml = html; root.innerHTML = html; }
}

function rerender() {
  if (latestState) render(latestState);
}

async function refreshLol() {
  lolNextFetch = Date.now() + 2500;
  try {
    const response = await fetch('/api/lol-assistant', { cache: 'no-store' });
    if (!response.ok) return;
    const payload = await response.json();
    lolPayload = (payload.live && payload.live.available) ? payload.live : (payload.sampleLive || null);
    if (lolVisible) rerender();
  } catch { /* 下一次 tick 会再试 */ }
}

function handleBridgeMessage(event) {
  let message = event && event.data;
  if (message == null) return;
  if (typeof message !== 'string') {
    try { message = typeof message === 'object' && message.message ? String(message.message) : JSON.stringify(message); } catch { return; }
  }
  if (message === 'overlay-shop:1') shopVisible = true;
  else if (message === 'overlay-shop:0') shopVisible = false;
  else if (message === 'overlay-economy:1') economyHeld = true;
  else if (message === 'overlay-economy:0') economyHeld = false;
  else if (message === 'overlay-hud:1') briefVisible = true;
  else if (message === 'overlay-hud:0') briefVisible = false;
  else if (message === 'overlay-lol:1') { lolVisible = true; if (!lolPayload) refreshLol(); }
  else if (message === 'overlay-lol:0') lolVisible = false;
  else {
    const click = parseScoreboardClickMessage(message);
    if (click) { handleScoreboardClick(click); return; }
    return;
  }
  rerender();
}
if (bridge && typeof bridge.addEventListener === 'function') {
  bridge.addEventListener('message', handleBridgeMessage);
  try { bridge.postMessage('overlay-ready'); } catch { /* 页面刚打开时桌面壳可能尚未就绪 */ }
}
// 在「LOL 助手 → 局内浮窗设置」里切换浮窗开关后，同源 localStorage 的 storage 事件会通知到这里重绘。
if (S && typeof S.onChange === 'function') S.onChange(() => rerender());

async function tick() {
  try {
    const response = await fetch('/api/state', { cache: 'no-store' });
    if (!response.ok) throw new Error('state ' + response.status);
    errors = 0;
    render(await response.json());
    if (lolVisible && Date.now() >= lolNextFetch) refreshLol();
  } catch (err) {
    errors += 1;
    if (errors >= 3) { lastHtml = ''; root.innerHTML = ''; }
  }
}
tick();
setInterval(tick, 700);
