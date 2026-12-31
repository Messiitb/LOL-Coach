/* LOL Coach · 商店推荐浮窗
   显隐只由宿主确定性商店开关事件 shop-open:1/0 决定：商店关闭时立即清空 DOM 并发 shop-size:0 收起小窗。
   商店打开且核心出装未完成时，只显示未出大件成装列表（按 OP.GG 套内原顺序），不含小件、已出图标、提示或额外卡片。
   不读取商店内存、不模拟点击、不发送任何游戏输入。 */
const root = document.getElementById('shopRoot');
const bridge = (window.chrome && window.chrome.webview) ? window.chrome.webview : null;
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const iconSrc = value => { const s = String(value ?? '').trim(); if (!s) return ''; return s.startsWith('/') ? s : '/' + s.replace(/^\.\//, ''); };

let shopOpen = false;
let lastState = null;
let lastHeight = 0;
let lastHtml = '';
function sendHeight(forceValue) {
  if (!bridge || typeof bridge.postMessage !== 'function') return;
  const post = h => {
    if (h >= 0 && (h === 0 || Math.abs(h - lastHeight) >= 1)) {
      lastHeight = h;
      try { bridge.postMessage('shop-size:' + h); } catch { /* 非宿主页面忽略 */ }
    }
  };
  if (typeof forceValue === 'number') { post(forceValue); return; }
  requestAnimationFrame(() => {
    // body 的上下内边距也要算进去，否则宿主会把底部裁掉。
    post(Math.ceil(document.body.scrollHeight));
  });
}
function setHtml(html) {
  if (lastHtml === html) return;
  lastHtml = html;
  root.innerHTML = html;
  sendHeight(html ? undefined : 0);
}
function applyShopVisibility(visible) {
  if (document.body) document.body.classList.toggle('shop-hidden', !visible);
  if (!visible) { root.innerHTML = ''; lastHtml = ''; sendHeight(0); }
}

function renderState(state) {
  lastState = state || null;
  const snap = lastState && lastState.snapshot;
  const own = snap && snap.own;
  const shop = (snap && snap.shop) || {};
  const path = (Array.isArray(shop.build_path) ? shop.build_path : []).filter(it => it && !it.owned);
  const visible = Boolean(shopOpen && own && shop.available && !shop.complete && path.length > 0);
  applyShopVisibility(visible);
  if (!visible) return;
  const gold = Math.round(Number(shop.currentGold ?? own.gold) || 0);
  const rows = path.map((it, i) => {
    const name = String(it.name || '装备');
    const src = iconSrc(it.icon || '');
    const icon = src ? `<img src="${esc(src)}" alt="${esc(name)}" draggable="false">` : '';
    return `<div class="shop-prog-row${i === 0 ? ' is-current' : ''}"><span class="shop-prog-idx">${i + 1}</span>${icon}<span class="shop-prog-name">${esc(name)}</span><small>${esc(it.price ?? '')} 金</small></div>`;
  }).join('');
  const html = `<div class="shop-shell shop-progression"><div class="shop-prog-head"><b>装备推荐</b><small>${esc(shop.championName || '')}${shop.championName ? ' · ' : ''}${esc(gold)} 金</small></div><div class="shop-prog-path" role="group" aria-label="未出大件路线">${rows}</div></div>`;
  setHtml(html);
}

function onBridgeMessage(event) {
  const msg = event && typeof event.data === 'string' ? event.data : '';
  if (msg !== 'shop-open:1' && msg !== 'shop-open:0') return;
  shopOpen = msg === 'shop-open:1';
  if (lastState) renderState(lastState);
  else if (!shopOpen) applyShopVisibility(false);
}
if (bridge && typeof bridge.addEventListener === 'function') bridge.addEventListener('message', onBridgeMessage);
applyShopVisibility(false);

async function tick() {
  if (!shopOpen) return;
  try {
    const res = await fetch('/api/state', { cache: 'no-store' });
    if (!res.ok) throw new Error('state ' + res.status);
    renderState(await res.json());
  } catch {
    if (shopOpen && !lastHtml) setHtml('<div class="shop-shell shop-wait"><p>正在连接本机教练服务…</p></div>');
  }
}
tick();
setInterval(tick, 650);
