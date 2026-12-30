/* LOL Coach · 商店推荐浮窗（v2.19）
   只在游戏内按你的「打开商店」快捷键（读取自 LoL 游戏设置，默认 P）或演示中的预览按钮打开；全部内容来自本机 /api/state 的公开数据与本地规则。
   展示核心出装路线（Item Progression：已拥有 ✔ / 未拥有 ○）与「下一件购买」（整件可合成 / 可买下组件 / 还差多少金币）。
   逻辑参考 LoL-desktop-overlay 的 Item Progression Guide。不读取商店状态、不模拟点击、不发送任何游戏输入。 */
const root = document.getElementById('shopRoot');
const bridge = (window.chrome && window.chrome.webview) ? window.chrome.webview : null;
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const iconSrc = value => { const s = String(value ?? '').trim(); if (!s) return ''; return s.startsWith('/') ? s : '/' + s.replace(/^\.\//, ''); };

let lastHeight = 0;
let lastHtml = '';
function sendHeight() {
  if (!bridge || typeof bridge.postMessage !== 'function') return;
  requestAnimationFrame(() => {
    // body 的上下内边距也要算进去，否则宿主会把底部裁掉。
    const h = Math.ceil(document.body.scrollHeight);
    if (h > 0 && Math.abs(h - lastHeight) >= 1) {
      lastHeight = h;
      try { bridge.postMessage('shop-size:' + h); } catch { /* 非宿主页面忽略 */ }
    }
  });
}
function setHtml(html) {
  root.innerHTML = html;
  sendHeight();
}

function iconTile(it, cls, label) {
  const src = iconSrc(it && it.icon || '');
  const img = src
    ? `<img src="${esc(src)}" alt="${esc(label)}" draggable="false">`
    : '<span class="shop-no-icon" aria-hidden="true"></span>';
  return `<span class="shop-icon ${esc(cls)}" role="img" aria-label="${esc(label)}" title="${esc(label)}">${img}</span>`;
}

function renderState(state) {
  const snap = state && state.snapshot;
  const own = snap && snap.own;
  if (!own) {
    const html = '<div class="shop-shell shop-wait"><p>等待本局公开数据…</p></div>';
    if (html !== lastHtml) { lastHtml = html; setHtml(html); }
    return;
  }
  const shop = snap.shop || {};
  if (shop.complete) {
    // 核心出装完成后完全关闭并隐藏装备推荐板块。
    if (lastHtml !== '') { lastHtml = ''; setHtml(''); }
    return;
  }
  if (!shop.available) {
    const html = `<div class="shop-shell"><p class="shop-empty">${esc(shop.note || '该英雄暂无推荐出装路线。')}</p></div>`;
    if (html !== lastHtml) { lastHtml = html; setHtml(html); }
    return;
  }
  const gold = Math.round(Number(shop.currentGold ?? own.gold) || 0);
  const path = Array.isArray(shop.build_path) ? shop.build_path : [];
  const next = shop.next_recommended_buy || null;
  const targetId = String(next?.target_id ?? shop.target?.id ?? '');
  const affordable = next ? Number(next.gold_needed) <= 0 : false;
  const rows = path.map(it => {
    const name = String(it.name || '装备');
    const owned = Boolean(it.owned);
    const label = `${name} · ${owned ? '已拥有' : '未拥有'}`;
    const cls = `shop-path-icon${owned ? ' is-owned' : ' is-todo'}${String(it.id) === targetId ? ' is-current' : ''}`;
    return `<div class="shop-prog-row${owned ? ' is-owned' : ''}${String(it.id) === targetId ? ' is-current' : ''}"><span class="shop-prog-idx">${owned ? '✔' : '○'}</span>${iconTile(it, cls, label)}<span class="shop-prog-name">${esc(name)}</span><small>${esc(it.price ?? '')} 金</small></div>`;
  }).join('');
  let nextHtml = '';
  if (next) {
    const name = String(next.item_name || '装备');
    const status = affordable ? (next.is_completed_item ? '可合成整件 · Ready to complete!' : '可买下组件 · Ready to buy!') : `还差 ${Math.max(0, Math.round(Number(next.gold_needed) || 0))} 金 · Need more`;
    const label = `下一件购买：${name}（${status}）`;
    const cls = `is-target is-next${affordable ? ' is-buy' : ''}`;
    nextHtml = `<div class="shop-prog-next${affordable ? ' is-ready' : ''}"><div class="shop-prog-next-kicker">下一件购买 <span>NEXT PURCHASE</span></div><div class="shop-prog-next-main">${iconTile(next, cls, label)}<div><strong>${esc(name)}</strong><small class="${affordable ? 'is-ready' : 'is-farm'}">${esc(status)}</small>${!next.is_completed_item && next.target_name ? `<small class="shop-prog-target">核心目标：${esc(next.target_name)}</small>` : ''}</div></div><div class="shop-prog-gold">当前金币 <b>${esc(gold)}</b></div></div>`;
  }
  const shopNote = shop.note ? `<p class="shop-prog-note">${esc(shop.note)}</p>` : '';
  const html = `<div class="shop-shell shop-progression">${rows || nextHtml ? `<div class="shop-prog-head"><b>装备进度 · Item Progression</b><small>${esc(shop.championName || '')}${shop.championName ? ' · ' : ''}${esc(gold)} 金</small></div>${rows ? `<div class="shop-prog-path">${rows}</div>` : ''}${nextHtml}${shopNote}` : `<p class="shop-empty">${esc(shop.note || '该英雄暂无推荐出装路线。')}</p>`}</div>`;
  if (html !== lastHtml) { lastHtml = html; setHtml(html); }
}

async function tick() {
  try {
    const res = await fetch('/api/state', { cache: 'no-store' });
    if (!res.ok) throw new Error('state ' + res.status);
    renderState(await res.json());
  } catch {
    if (!lastHtml) { lastHtml = 'err'; setHtml('<div class="shop-shell shop-wait"><p>正在连接本机教练服务…</p></div>'); }
  }
}
tick();
setInterval(tick, 650);
