/* LOL Coach · 商店推荐浮窗（v1.7）
   只在游戏内按你的「打开商店」快捷键（读取自 LoL 游戏设置，默认 P）或演示中的预览按钮打开；全部内容来自本机 /api/state 的公开数据与本地规则。
   只显示推荐装备图标，不显示文字、价格或金币；名字只放在 aria-label/title 中。
   不读取商店状态、不模拟点击、不发送任何游戏输入。 */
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

function iconTile(item, cls, label) {
  const src = iconSrc(item && item.icon || '');
  const img = src
    ? `<img src="${esc(src)}" alt="${esc(label)}" draggable="false">`
    : '<span class="shop-no-icon" aria-hidden="true"></span>';
  return `<span class="shop-icon ${cls}" role="img" aria-label="${esc(label)}" title="${esc(label)}">${img}</span>`;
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
  if (!shop.available) {
    const html = `<div class="shop-shell"><p class="shop-empty">${esc(shop.note || '暂无可用出装方案。')}</p></div>`;
    if (html !== lastHtml) { lastHtml = html; setHtml(html); }
    return;
  }

  // 只显示推算出的两件成装：第一件=下一件大件，第二件=鞋子（未出鞋时）或顺延的下一件大件（已出鞋含草鞋时）。
  const picks = Array.isArray(shop.picks) ? shop.picks.filter(Boolean).slice(0, 2) : [shop.nextTarget, shop.secondTarget].filter(Boolean).slice(0, 2);
  const seen = new Set();
  const tiles = [];
  picks.forEach((item, i) => {
    const key = String((item && (item.id ?? item.name ?? item.icon)) || '');
    if (!key || seen.has(key)) return;
    seen.add(key);
    const name = String((item && item.name) || '装备');
    const first = i === 0;
    const secondPrefix = item.isBoot ? '鞋子：' : '下下件：';
    const label = first ? ((item.canAfford ? '可合成：' : '下一件：') + name) : (secondPrefix + name);
    const cls = ['shop-icon', first ? 'is-target' : 'is-suggest', first ? 'is-next' : 'is-second'];
    if (item.canAfford && (first || item.isBoot)) cls.push('is-buy');
    tiles.push(iconTile(item, cls.join(' '), label));
  });

  const html = tiles.length
    ? `<div class="shop-shell shop-icons" role="group" aria-label="装备推荐">${tiles.join('')}</div>`
    : '<div class="shop-shell"><p class="shop-empty">暂无装备推荐。</p></div>';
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
