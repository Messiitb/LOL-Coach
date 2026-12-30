/* LOL Coach · 局内全屏浮层（v2.1，左上常驻简报已移除）
   一张 1920×1080 的透明、点击穿透浮层承载所有局内 HUD：
   - 顶部居中：装备与真眼提醒（短时出现）
   - 右上：对局计时（回线 / 闪现估算；v2.18 修订起不再显示小龙/男爵资源计时）
   - 按住 Tab：计分板中轴线上的装备价值差徽章（Seraphine 风格；松开即收，不压暗屏幕、不遮挡窗口）
   - 按你的游戏商店键（或演示预览按钮）：商店推荐图标
   - 屏幕下方 80%：原来的一行重点提醒
   按住 Tab：不显示任何遮挡游戏计分板的窗口，浮层始终鼠标穿透；
   桌面端观察原生计分板上的鼠标点击并发来坐标，命中原生计分板的召唤师技能图标时开始/清除计时。
   全部数据只来自本机 /api/state 的公开数据与本地规则；不读内存、不猜冷却、不操作游戏。 */
import { chooseOverlayBrief } from './overlay-core.mjs';
import {
  buildNativeScoreboardModel, nativeScoreboardAction, nativeScoreboardRequestBody, parseScoreboardClickMessage,
} from './native-scoreboard.mjs';
import { buildTrackerModel, loadTrackerConfig } from './flash-tracker-core.mjs';
import { buildEconomyBadges, parseOverlayGeometryMessage } from './economy-badges.mjs';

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
// 桌面壳推送的 HUD 设置（game.cfg 的 HUD.GlobalScale / MirroredScoreboard）；徽章行位置按原生计分板几何计算。
const overlayHud = { globalScale: 0.05, mirrored: true };
let briefVisible = true;
let lolVisible = false;
let lolPayload = null;
let lolNextFetch = 0;
const alertMemory = { key: '', until: 0 };
let sbNotice = '';
let sbNoticeTimer = null;
let sbPending = false;
let sbClickQueue = [];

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
const TRACKER_LANE_COLORS = { TOP: '#C8A063', JUNGLE: '#58B98A', MIDDLE: '#7E9BFF', BOTTOM: '#FF7A80', UTILITY: '#B08CFF' };
/** 圆盘环形进度：冷却中按剩余/总冷却，就绪满环，空闲空环。 */
function trackerSpellPercent(sp) {
  if (sp.status === 'ready') return 100;
  if (sp.status !== 'cooling') return 0;
  const total = Number(sp.timerCooldownSec) || Number(sp.cooldownSec) || 1;
  return Math.max(2, Math.min(100, Math.round((Number(sp.remainingSec) || 0) / total * 100)));
}
/** B+ 单行 5 路双招条：分路徽 + 敌方头像/名字 + ⚡急速 + 两个圆盘技能槽（conic 环形进度 + 倒计时）。 */
function trackerLaneHtml(lane) {
  const title = `${lane.label}${lane.name ? ` · ${lane.name}` : ''} · 双招冷却（基于游戏时钟估算）`;
  const laneColor = TRACKER_LANE_COLORS[lane.lane] || '#C8A063';
  const slots = lane.spells.map(sp => {
    const cls = sp.status === 'cooling' ? ' is-cooling' : sp.status === 'ready' ? ' is-ready' : ' is-idle';
    const urgentCls = sp.status === 'cooling' && sp.urgent ? ' is-urgent' : '';
    const stateText = sp.status === 'cooling' ? `剩余 ${sp.clock}` : sp.status === 'ready' ? '已转好' : `基础冷却 ${sp.cooldownSec} 秒`;
    const tip = `${lane.name || lane.label} ${sp.spellName} · ${stateText}${sp.haste ? ` · 急速 ${sp.haste}%` : ''}`;
    const icon = sp.icon
      ? `<img src="${esc(iconSrc(sp.icon))}" alt="" draggable="false">`
      : `<span class="ov-trk-emoji" aria-hidden="true">${esc(sp.emoji || '?')}</span>`;
    return `<span class="ov-trk-slot${cls}${urgentCls}" title="${esc(tip)}" style="--p:${trackerSpellPercent(sp)}"><span class="ov-trk-disc">${icon}</span><b class="ov-trk-clock">${esc(sp.clock)}</b></span>`;
  }).join('');
  return `<div class="ov-trk-lane${lane.alive ? '' : ' is-dead'}" style="--lc:${laneColor}" title="${esc(title)}"><span class="ov-trk-badge">${esc(lane.badge)}</span>${avatarHtml(lane.portrait, lane.name || lane.label, 'ov-trk-avatar')}<span class="ov-trk-name">${esc(lane.name || lane.label)}</span>${lane.haste ? `<span class="ov-trk-haste">⚡${lane.haste}</span>` : ''}<span class="ov-trk-slots">${slots}</span></div>`;
}

function timerRows(a, flash, snapshot) {
  const board = a.timerBoard || {};
  const rows = [];
  // 20:00（游戏时钟 1200 秒）起不再显示回线提示；双招 / 关键技能计时不受影响。
  const trackerGameTime = Math.max(0, Number(a.gameTime) || 0);
  const showLaneReturns = trackerGameTime < 20 * 60;
  // B+：5 路双招单行条（圆盘图标 + 倒计时），已取代原先零散的闪现上报行；下方只保留回线行与关键技能行。
  let storage = null;
  try { storage = window.localStorage; } catch { /* 无法访问 localStorage 时用默认配置 */ }
  const tracker = buildTrackerModel({ config: loadTrackerConfig(storage), snapshot, flash });
  const shownSlotKeys = new Set();
  for (const lane of tracker.lanes) {
    rows.push(trackerLaneHtml(lane));
    for (const sp of lane.spells) {
      if (sp.status !== 'idle' && lane.enemyId) shownSlotKeys.add(`${lane.enemyId}|${sp.spellKey}`);
    }
  }
  // 回线：只在对线敌方复活后才出现，从复活那一刻起按分路固定秒数递减；阵亡期间不显示任何倒计时。
  for (const r of showLaneReturns ? (Array.isArray(board.returns) ? board.returns : []) : []) {
    rows.push(`<div class="ov-timer-row is-respawn" title="${esc(r.name || '对线敌人')} 回线估算（复活后步行回线 ${esc(r.returnSec ?? '')} 秒）">${avatarHtml(r.portrait, r.name, 'ov-timer-avatar')}<div class="ov-timer-txt"><small>${esc(r.name || '对线敌人')}${r.level ? ` · Lv.${esc(r.level)}` : ''} · 回线</small><b>${esc(r.clockText || '—')}</b></div></div>`);
  }
  for (const r of Array.isArray(board.summoners) ? board.summoners : []) {
    if (shownSlotKeys.has(`${r.championId}|${r.name}`)) continue;
    const spell = r.icon ? `<img class="ov-spell-ico" src="${esc(iconSrc(r.icon))}" alt="" draggable="false">` : '';
    rows.push(`<div class="ov-timer-row is-flash" title="${esc(r.championName || '对手')} ${esc(r.name || '闪现')} 估算冷却（聊天播报自动计时或手动报点）">${avatarHtml(r.portrait, r.championName || r.name, 'ov-timer-avatar')}${spell}<div class="ov-timer-txt"><small>${esc(r.championName || '对手')} · ${esc(r.name || '闪现')}</small><b>${esc(r.clockText || '—')}</b></div></div>`);
  }
  for (const r of Array.isArray(board.abilities) ? board.abilities : []) {
    const spell = r.icon ? `<img class="ov-spell-ico" src="${esc(iconSrc(r.icon))}" alt="" draggable="false">` : '';
    rows.push(`<div class="ov-timer-row is-ability">${avatarHtml(r.portrait, r.championName || r.name, 'ov-timer-avatar')}${spell}<div class="ov-timer-txt"><small>${esc(r.championName || '对手')} · ${esc(r.name || '关键技能')}</small><b>${esc(r.clockText || '—')}</b></div></div>`);
  }
  const hasTimers = rows.length > 0;
  if (!hasTimers) {
    // 对局计时是常驻小浮窗：即使暂时没有任何计时也保持在原地，避免时有时无；20:00 后空态不再提「回线」。
    const emptyLabel = showLaneReturns ? '回线 · 双招 · 技能' : '双招 · 技能';
    rows.push(`<div class="ov-timers-empty" role="status"><i aria-hidden="true"></i><span><b>${emptyLabel}</b> 暂无倒计时</span></div>`);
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

/* ---------- 商店推荐：按你的游戏商店键才出现，显示核心装备进度与下一件购买（Item Progression，参考 LoL-desktop-overlay） ---------- */
function shopTiles(snap) {
  const shop = (snap && snap.shop) || {}; if (!shop.available || shop.complete) return '';
  const path = Array.isArray(shop.build_path) ? shop.build_path : [];
  const next = shop.next_recommended_buy || null;
  const gold = Math.round(Number(shop.currentGold ?? snap?.own?.gold) || 0);
  const targetId = String(next?.target_id ?? shop.target?.id ?? '');
  const affordable = next ? Number(next.gold_needed) <= 0 : false;
  const tile = (it, cls, label) => {
    const src = iconSrc(it && it.icon || '');
    const img = src ? `<img src="${esc(src)}" alt="" draggable="false">` : '<span class="shop-no-icon" aria-hidden="true"></span>';
    return `<span class="shop-icon ${esc(cls)}" role="img" aria-label="${esc(label)}" title="${esc(label)}">${img}</span>`;
  };
  const rows = path.map(it => {
    const name = String(it.name || '装备');
    const label = `${name} · ${it.owned ? '已拥有' : '未拥有'}`;
    const cls = `shop-path-icon${it.owned ? ' is-owned' : ' is-todo'}${String(it.id) === targetId ? ' is-current' : ''}`;
    return `<span class="shop-path-cell" title="${esc(label)}">${tile(it, cls, label)}<i class="shop-owned-mark" aria-hidden="true">${it.owned ? '✔' : '○'}</i></span>`;
  }).join('');
  let nextHtml = '';
  if (next) {
    const name = String(next.item_name || '装备');
    const status = affordable ? (next.is_completed_item ? '可合成整件' : '可买下组件') : `还差 ${Math.max(0, Math.round(Number(next.gold_needed) || 0))} 金`;
    const label = `下一件购买：${name}（${status}）`;
    const cls = `is-target is-next${affordable ? ' is-buy' : ''}`;
    nextHtml = `<div class="shop-prog-next${affordable ? ' is-ready' : ''}"><div class="shop-prog-next-kicker">下一件购买 <span>NEXT PURCHASE</span></div><div class="shop-prog-next-main">${tile(next, cls, label)}<div><strong>${esc(name)}</strong><small class="${affordable ? 'is-ready' : 'is-farm'}">${esc(status)}</small><small class="shop-prog-gold">当前金币 ${esc(gold)}</small></div></div></div>`;
  }
  if (!rows && !nextHtml) return '';
  const sit = shop.situation || null;
  const sitText = sit && sit.estimated ? `敌方护甲估算 均 ${sit.averageArmor} · 最高 ${sit.maxArmor}${sit.armorPressure ? ' · 护甲压力' : ''}${(sit.promoted || []).length ? ` · 提前 ${sit.promoted.join('、')}` : ''}` : '';
  const sitHtml = sitText ? `<div class="shop-prog-note">${esc(sitText)}</div>` : '';
  return `<section class="ov-shop" aria-label="商店推荐"><div class="shop-shell shop-progression"><div class="shop-prog-head"><b>装备进度</b><small>${esc(shop.championName || '')}${shop.championName ? ' · ' : ''}${esc(gold)} 金</small></div><div class="shop-prog-path" role="group" aria-label="核心出装路线">${rows}</div>${nextHtml}${sitHtml}</div></section>`;
}
/* ---------- Tab 经济对比：Seraphine 风格计分板中轴徽章（按住显示，松开收起；不压暗屏幕） ---------- */
function economyBadgeHtml(b) {
  const left = b.x - b.width / 2;
  const top = b.y - b.height / 2;
  const meaning = b.kind === 'total'
    ? `${b.side === 'ally' ? '我方' : '敌方'}总装备价值 ${b.text === '—' ? '未知' : b.text + 'G'}`
    : b.tone === 'unknown' ? '装备价值差未知'
      : b.tone === 'even' ? '装备价值持平 0G'
        : `我方${b.tone === 'lead' ? '领先' : '落后'} ${b.text}G`;
  const label = b.ariaLabel || (b.kind === 'total' ? meaning : `团队${meaning}`);
  const style = `left:${left.toFixed(2)}px;top:${top.toFixed(2)}px;width:${b.width.toFixed(2)}px;height:${b.height.toFixed(2)}px;font-size:${b.fontSize}px`;
  return `<span class="ov-econ-badge ov-econ-${esc(b.kind)} is-${esc(b.tone)}" style="${style}" title="${esc(label)}" aria-label="${esc(label)}">${esc(b.text)}</span>`;
}
function economyArrowHtml(b, scale) {
  if (!b.arrow) return '';
  const w = 20 * scale;
  const h = 12 * scale;
  const left = b.x - w / 2;
  const top = b.y + 10 * scale;
  const points = b.arrow > 0 ? '16,6 7,2 7,10' : '4,6 13,2 13,10';
  return `<span class="ov-econ-arrow is-${esc(b.tone)}" style="left:${left.toFixed(2)}px;top:${top.toFixed(2)}px;width:${w.toFixed(2)}px;height:${h.toFixed(2)}px" aria-hidden="true"><svg viewBox="0 0 20 12" width="${w.toFixed(2)}" height="${h.toFixed(2)}" focusable="false"><polygon points="${points}" fill="currentColor"></polygon></svg></span>`;
}
function economyHtml(a, own) {
  const e = a && a.economy; if (!e || !Array.isArray(e.rows)) return '';
  // 行位置用与原生计分板点击命中完全相同的几何（computeScoreboardGeometry），
  // 页面像素用当前 CSS 视口尺寸；HUD 设置（GlobalScale / MirroredScoreboard）来自桌面壳。
  const model = buildEconomyBadges(e, {
    width: window.innerWidth, height: window.innerHeight,
    globalScale: overlayHud.globalScale, mirrored: overlayHud.mirrored,
  }, own && own.team);
  if (!model) return '';
  const arrows = model.badges.map(b => economyArrowHtml(b, model.scale)).join('');
  return `<div class="ov-econ-layer" role="group" aria-label="Tab 实时经济对比（计分板中轴徽章）" data-mode="${esc(model.mode)}" data-own-side="${model.ownOnLeft ? 'left' : 'right'}">${arrows}${model.badges.map(economyBadgeHtml).join('')}</div>`;
}

/* ---------- 原生计分板点击计时：不绘制遮挡层，只处理桌面端观察到的点击 ---------- */
function scoreboardNotice(text) {
  sbNotice = String(text || '');
  clearTimeout(sbNoticeTimer);
  if (sbNotice) sbNoticeTimer = setTimeout(() => { sbNotice = ''; rerender(); }, 2600);
}

async function handleScoreboardClick(click) {
  if (!latestState) return;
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

/* 连点/双击时，上一次请求还没回来也不再丢弃后一次点击，按顺序排队处理。 */
function queueScoreboardClick(click) {
  if (sbClickQueue.length >= 3) sbClickQueue.splice(0, sbClickQueue.length - 2);
  sbClickQueue.push(click);
  drainScoreboardClicks();
}
async function drainScoreboardClicks() {
  if (sbPending) return;
  while (sbClickQueue.length) {
    const click = sbClickQueue.shift();
    await handleScoreboardClick(click);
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
      const timers = timerRows(a, state.flash, state.snapshot);
      if (timers) rightBits.push(timers);
    }
    if (shopVisible && (!S || S.getOvShopEnabled())) { const shop = shopTiles(state.snapshot); if (shop) rightBits.push(shop); }
    if (rightBits.length) bits.push(`<div class="ov-right">${rightBits.join('')}</div>`);
    if (!S || S.getOvAlertsEnabled()) bits.push(itemAlertHtml(a));
    if (economyHeld && (!S || S.getOvEconomyEnabled())) bits.push(economyHtml(a, own));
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
    const geometry = parseOverlayGeometryMessage(message);
    if (geometry) {
      overlayHud.globalScale = geometry.globalScale;
      overlayHud.mirrored = geometry.mirrored;
      rerender();
      return;
    }
    const click = parseScoreboardClickMessage(message);
    if (click) { queueScoreboardClick(click); return; }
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
window.addEventListener('resize', () => rerender());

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
