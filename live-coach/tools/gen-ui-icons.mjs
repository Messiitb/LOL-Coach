// 重新生成 public/assets/ui-icons.js 与 ui-icons.css（圆润版：24 网格、2px 圆头描边、圆角折线/圆角多边形）
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const assets = join(here, '..', 'public', 'assets');

const f = (n) => (Math.round(n * 100) / 100).toString();

// 圆角多边形（closed=true）/ 圆角折线（closed=false）：顶点处用二次贝塞尔倒角，r 为倒角半径
function roundPoly(pts, r, closed = true) {
  const n = pts.length;
  const cs = pts.map((B, i) => {
    const prev = pts[closed ? (i - 1 + n) % n : Math.max(i - 1, 0)];
    const next = pts[closed ? (i + 1) % n : Math.min(i + 1, n - 1)];
    const v1 = [prev[0] - B[0], prev[1] - B[1]];
    const v2 = [next[0] - B[0], next[1] - B[1]];
    const l1 = Math.hypot(v1[0], v1[1]);
    const l2 = Math.hypot(v2[0], v2[1]);
    if (l1 < 1e-6 || l2 < 1e-6) return null;
    const u1 = [v1[0] / l1, v1[1] / l1];
    const u2 = [v2[0] / l2, v2[1] / l2];
    const ang = Math.acos(Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1])));
    let t = r / Math.tan(ang / 2);
    if (!isFinite(t) || t < 0) t = r;
    t = Math.min(t, l1 * 0.48, l2 * 0.48);
    return {
      b: B,
      inP: [B[0] + u1[0] * t, B[1] + u1[1] * t],
      outP: [B[0] + u2[0] * t, B[1] + u2[1] * t],
    };
  });
  if (closed) {
    let d = `M ${f(cs[0].outP[0])} ${f(cs[0].outP[1])}`;
    for (let i = 1; i <= n; i++) {
      const c = cs[i % n];
      d += ` L ${f(c.inP[0])} ${f(c.inP[1])} Q ${f(c.b[0])} ${f(c.b[1])} ${f(c.outP[0])} ${f(c.outP[1])}`;
    }
    return d + ' Z';
  }
  let d = `M ${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 1; i < n - 1; i++) {
    const c = cs[i];
    d += ` L ${f(c.inP[0])} ${f(c.inP[1])} Q ${f(c.b[0])} ${f(c.b[1])} ${f(c.outP[0])} ${f(c.outP[1])}`;
  }
  return d + ` L ${f(pts[n - 1][0])} ${f(pts[n - 1][1])}`;
}

const P = (deg, rad, cx = 12, cy = 12) => [cx + rad * Math.cos((deg * Math.PI) / 180), cy + rad * Math.sin((deg * Math.PI) / 180)];

// 圆润齿轮：8 齿、圆角齿根
function gear() {
  const pts = [];
  for (let k = 0; k < 8; k++) {
    const a = k * 45 - 90;
    pts.push(P(a - 10, 9.1));
    pts.push(P(a + 10, 9.1));
    pts.push(P(a + 22.5, 7.0));
  }
  return roundPoly(pts, 0.9, true);
}

const d = (x) => `<path d="${x}"/>`;
const dot = (cx, cy, r = 1.2) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="currentColor" stroke="none"/>`;

const ICONS = {
  /* 基础动作 */
  settings: d(gear()) + '<circle cx="12" cy="12" r="2.9"/>',
  close: d('M6.4 6.4l11.2 11.2M17.6 6.4L6.4 17.6'),
  more: dot(5.2, 12, 1.5) + dot(12, 12, 1.5) + dot(18.8, 12, 1.5),
  check: d('M5 12.4l4.7 4.7L19 7.4'),
  plus: d('M12 5.6v12.8M5.6 12h12.8'),
  minus: d('M5.6 12h12.8'),
  play: d(roundPoly([[8.8, 5.6], [19, 12], [8.8, 18.4]], 2.6, true)),
  stop: '<rect x="5.6" y="5.6" width="12.8" height="12.8" rx="4"/>',
  refresh: d('M20 12a8 8 0 1 1-2.3-5.7') + d('M20 4.8v4.2h-4.2'),
  undo: d('M9 5.4L4.8 9.6 9 13.8') + d('M4.8 9.6H14a5.4 5.4 0 0 1 0 10.8h-2.6'),
  trash: d('M4.8 7.2h14.4') + d('M9.4 7.2V5.6c0-.9.7-1.6 1.6-1.6h2c.9 0 1.6.7 1.6 1.6v1.6') + d('M6.6 7.2l.8 11c.06 1 .9 1.8 1.9 1.8h5.4c1 0 1.84-.8 1.9-1.8l.8-11') + d('M10 11v4.4M14 11v4.4'),
  zap: d(roundPoly([[13.2, 3], [5.2, 13.2], [10.3, 13.2], [10.3, 21], [18.8, 10.8], [13.7, 10.8]], 1.8, true)),
  download: d('M12 4.2v10.6') + d('M7.6 10.6L12 15l4.4-4.4') + d('M4.8 19.2h14.4'),
  upload: d('M12 15V4.2') + d('M7.6 8.6L12 4.2l4.4 4.4') + d('M4.8 19.2h14.4'),
  eye: d('M2.8 12s3.4-6.2 9.2-6.2S21.2 12 21.2 12 17.8 18.2 12 18.2 2.8 12 2.8 12z') + '<circle cx="12" cy="12" r="2.7"/>',
  'eye-off': d('M4.2 4.2l15.6 15.6') + d('M9.7 6A9.9 9.9 0 0 1 12 5.8c5.8 0 9.2 6.2 9.2 6.2a16.6 16.6 0 0 1-3 3.9M6.4 7.6A16 16 0 0 0 2.8 12S6.2 18.2 12 18.2c1.4 0 2.6-.3 3.8-.8') + d('M9.9 9.9a3 3 0 0 0 4.2 4.2'),
  pin: d('M12 20.8c-.3 0-.6-.1-.8-.3-3.4-3.4-5.4-6.1-5.4-8.9a6.2 6.2 0 1 1 12.4 0c0 2.8-2 5.5-5.4 8.9-.2.2-.5.3-.8.3z') + '<circle cx="12" cy="11.4" r="2.2"/>',
  popout: '<rect x="4" y="8.2" width="12" height="12" rx="3"/>' + d('M14.8 4.4h4.8v4.8M19.6 4.4l-8 8'),
  exit: d('M10.2 4.8H7.4A2.2 2.2 0 0 0 5.2 7v10a2.2 2.2 0 0 0 2.2 2.2h2.8') + d('M9.8 12h9.6M15.6 8.2l3.8 3.8-3.8 3.8'),
  power: d('M12 3.6v7.6') + d('M7.4 6.8a7.4 7.4 0 1 0 9.2 0'),
  swap: d('M4.8 8.6h14M14.8 4.6l4 4-4 4') + d('M19.2 15.4h-14M9.2 11.4l-4 4 4 4'),
  bell: d('M6.2 16.2V10a5.8 5.8 0 0 1 11.6 0v6.2l1.6 1.6c.5.5.2 1.4-.6 1.4H5.2c-.8 0-1.1-.9-.6-1.4z') + d('M9.8 20.2a2.1 2.1 0 0 0 4.4 0'),
  'bell-off': d('M6.2 16.2V10a5.8 5.8 0 0 1 9.6-4.4') + d('M17.8 11.4v4.8l1.6 1.6c.5.5.2 1.4-.6 1.4H7') + d('M9.8 20.2a2.1 2.1 0 0 0 4.4 0') + d('M4.4 4.4l15.2 15.2'),

  /* 方向 */
  'chevron-right': d('M9.4 5.8l6 6.2-6 6.2'),
  'chevron-down': d('M5.8 9.4l6.2 6 6.2-6'),
  'arrow-right': d('M4.6 12h14.2M13.6 6.2l5.6 5.8-5.6 5.8'),
  'arrow-left': d('M19.4 12H5.2M10.4 6.2L4.8 12l5.6 5.8'),

  /* 声音与识读 */
  volume: d('M4.2 9.6h2.4c.3 0 .6-.1.8-.3l3.4-3c.6-.5 1.5-.1 1.5.7v10c0 .8-.9 1.2-1.5.7l-3.4-3c-.2-.2-.5-.3-.8-.3H4.2c-.7 0-1.2-.5-1.2-1.2v-2.4c0-.7.5-1.2 1.2-1.2z') + d('M14.9 9.6a3.6 3.6 0 0 1 0 4.8') + d('M17.6 7a7.4 7.4 0 0 1 0 10'),
  mic: '<rect x="8.8" y="3" width="6.4" height="11.2" rx="3.2"/>' + d('M5.8 11.8a6.2 6.2 0 0 0 12.4 0') + d('M12 18v2.6M9.4 20.6h5.2'),
  scan: d('M4 9.2V7A3 3 0 0 1 7 4h2.2M14.8 4H17a3 3 0 0 1 3 3v2.2M20 14.8V17a3 3 0 0 1-3 3h-2.2M9.2 20H7a3 3 0 0 1-3-3v-2.2') + d('M7.6 12h8.8'),
  broadcast: dot(12, 12, 1.6) + d('M8.4 8.4a5.1 5.1 0 0 0 0 7.2M15.6 8.4a5.1 5.1 0 0 1 0 7.2') + d('M5.4 5.4a9.3 9.3 0 0 0 0 13.2M18.6 5.4a9.3 9.3 0 0 1 0 13.2'),

  /* 人物与内容 */
  user: '<circle cx="12" cy="8.3" r="3.6"/>' + d('M5.4 19.8c.3-3.5 3.1-5.6 6.6-5.6s6.3 2.1 6.6 5.6'),
  users: '<circle cx="9.2" cy="8.6" r="3.2"/>' + d('M3.2 19.4c.3-3.1 2.8-5.1 6-5.1s5.7 2 6 5.1') + d('M15.4 5.9a3.2 3.2 0 0 1 0 5.5') + d('M17.6 14.6c1.9.6 3.3 2.2 3.5 4.6'),
  search: '<circle cx="10.6" cy="10.6" r="6"/>' + d('M15.2 15.2l4.8 4.8'),
  book: d('M5.8 5.4c0-1.1.9-2 2-2h10.6c.3 0 .6.3.6.6v13.6H7.8c-1.1 0-2 .9-2 2') + d('M5.8 5.4v13.2c0 1.1.9 2 2 2h11.2') + d('M8.8 8.2h6.4'),
  home: d('M4 11.2l7-5.7c.6-.5 1.4-.5 2 0l7 5.7') + d('M6.2 9.6V19c0 .8.6 1.4 1.4 1.4h8.8c.8 0 1.4-.6 1.4-1.4V9.6') + d('M9.8 20.4v-5.2c0-.4.3-.7.7-.7h3c.4 0 .7.3.7.7v5.2'),
  database: '<ellipse cx="12" cy="6.2" rx="6.8" ry="3"/>' + d('M5.2 6.2v5.6c0 1.7 3 3 6.8 3s6.8-1.3 6.8-3V6.2') + d('M5.2 11.8v6c0 1.7 3 3 6.8 3s6.8-1.3 6.8-3v-6'),
  trending: d(roundPoly([[4.4, 16.8], [9.4, 11.6], [12.8, 15], [19.4, 8.4]], 1.5, false)) + d('M14.8 8.4h4.8v4.8'),
  chart: d('M4.2 19.4h15.6') + d(roundPoly([[5.4, 15.2], [9.6, 10.6], [12.8, 13.4], [18.4, 7.4]], 1.4, false)),
  list: d('M8.6 6.6h10.8M8.6 12h10.8M8.6 17.4h10.8') + dot(4.4, 6.6, 1.1) + dot(4.4, 12, 1.1) + dot(4.4, 17.4, 1.1),
  'file-text': d('M7 4h6.6l4.8 4.8V18c0 1.3-1 2.3-2.3 2.3H7c-1.3 0-2.3-1-2.3-2.3V6.3C4.7 5 5.7 4 7 4z') + d('M13.6 4v3.2c0 .9.7 1.6 1.6 1.6h3.2') + d('M8.8 12.2h5.6M8.8 15.6h5.6'),
  film: '<rect x="3.6" y="5" width="16.8" height="14" rx="3"/>' + d('M7.6 5v14M16.4 5v14M3.6 9.6h4M3.6 14.4h4M16.4 9.6h4M16.4 14.4h4'),
  layout: '<rect x="3.6" y="4.6" width="16.8" height="14.8" rx="3"/>' + d('M3.6 9.6h16.8M9.4 9.6v9.8'),
  dashboard: '<rect x="4" y="4" width="6.4" height="6.4" rx="2.4"/><rect x="13.6" y="4" width="6.4" height="6.4" rx="2.4"/><rect x="4" y="13.6" width="6.4" height="6.4" rx="2.4"/><rect x="13.6" y="13.6" width="6.4" height="6.4" rx="2.4"/>',
  grid: '<rect x="3.8" y="5" width="4.8" height="4.8" rx="1.8"/><rect x="9.6" y="5" width="4.8" height="4.8" rx="1.8"/><rect x="15.4" y="5" width="4.8" height="4.8" rx="1.8"/><rect x="3.8" y="14.2" width="4.8" height="4.8" rx="1.8"/><rect x="9.6" y="14.2" width="4.8" height="4.8" rx="1.8"/><rect x="15.4" y="14.2" width="4.8" height="4.8" rx="1.8"/>',
  frame: d('M4 9.2V7.2A3.2 3.2 0 0 1 7.2 4h2M14.8 4h2A3.2 3.2 0 0 1 20 7.2v2M20 14.8v2A3.2 3.2 0 0 1 16.8 20h-2M9.2 20H7.2A3.2 3.2 0 0 1 4 16.8v-2') + dot(12, 12, 2),
  layers: d(roundPoly([[12, 3.4], [20.4, 8], [12, 12.6], [3.6, 8]], 1.9, true)) + d(roundPoly([[3.8, 12.2], [12, 16.4], [20.2, 12.2]], 1.6, false)) + d(roundPoly([[3.8, 16.2], [12, 20.4], [20.2, 16.2]], 1.6, false)),
  radar: '<circle cx="12" cy="12" r="8.4"/><circle cx="12" cy="12" r="4.4"/>' + d('M12 12l5.8-5.8') + dot(15.2, 15.2, 1.1),
  compass: '<circle cx="12" cy="12" r="8.4"/>' + d(roundPoly([[16.6, 7.4], [13.2, 13.2], [7.4, 16.6], [10.8, 10.8]], 1.2, true)),
  map: d(roundPoly([[3.8, 6.6], [9.1, 4.6], [15.1, 6.6], [20.2, 4.6], [20.2, 17.4], [15.1, 19.4], [9.1, 17.4], [3.8, 19.4]], 1.8, true)) + d('M9.1 5.7v10.6M15.1 7.7v10.6'),
  activity: d(roundPoly([[3.2, 12], [6.8, 12], [9.4, 5.4], [14.4, 18.6], [17, 12], [20.8, 12]], 2.0, false)),
  plug: d('M6.8 7.2h10.4v4c0 2.9-2.3 5.2-5.2 5.2s-5.2-2.3-5.2-5.2z') + d('M9.2 3.8v3.4M14.8 3.8v3.4') + d('M12 16.4v4'),
  cube: d(roundPoly([[12, 3.0], [20, 7.6], [20, 16.4], [12, 21.0], [4, 16.4], [4, 7.6]], 1.9, true)) + d('M6.2 7.4l5.8 3.4 5.8-3.4M12 10.8v8.6'),
  bag: d('M6.2 8.6h11.6c1.2 0 2.1.9 2.2 2l.6 7.5c.1 1.3-.9 2.5-2.2 2.5H5.6c-1.3 0-2.3-1.2-2.2-2.5l.6-7.5c.1-1.1 1-2 2.2-2z') + d('M8.6 8.6V7.2a3.4 3.4 0 0 1 6.8 0v1.4'),
  spark: d('M12 3.2C12.6 8 16 11.4 20.8 12 16 12.6 12.6 16 12 20.8 11.4 16 8 12.6 3.2 12 8 11.4 11.4 8 12 3.2Z'),
  duel: d('M5 4.6C9.4 7.4 13.8 12 18.8 19.4') + d('M19 4.6C14.6 7.4 10.2 12 5.2 19.4') + d('M3.8 13.8l4.8 5M20.2 13.8l-4.8 5'),

  /* 设置分类 */
  sliders: d('M4.2 7.2h8.4M17.6 7.2h2.2M4.2 12h2.6M11 12h8.8M4.2 16.8h10.6M19.4 16.8h.4') + '<circle cx="15" cy="7.2" r="2.2"/><circle cx="9" cy="12" r="2.2"/><circle cx="17" cy="16.8" r="2.2"/>',
  contrast: '<circle cx="12" cy="12" r="8.4"/>' + d('M12 3.6v16.8') + '<path d="M12 3.6a8.4 8.4 0 0 1 0 16.8z" fill="currentColor" stroke="none"/>',
  info: '<circle cx="12" cy="12" r="8.4"/>' + d('M12 11.2v5.2') + dot(12, 7.8, 1.2),
};

const js = `/* LOL Coach 极简线性图标集（圆润版：24×24 网格，2px 圆头圆角描边，currentColor 自动适配浅/深主题）。
 * 用法：
 *   静态：<button data-ui-icon="settings">设置</button>（前置图标）
 *         <button data-ui-icon-end="chevron-right">查看</button>（后置图标）
 *   动态：模板重新渲染 innerHTML 后，MutationObserver 会自动补回图标。
 *   取值：window.LOLIcons.svg(name)、window.LOLIcons.hydrate(element)。
 */
(function () {
  'use strict';

  var ICONS = ${JSON.stringify(ICONS, null, 2).replace(/^/gm, '  ').trimStart()};

  function svg(name, extraClass) {
    var inner = ICONS[name];
    if (!inner) return '';
    return '<svg class="ui-ic' + (extraClass ? ' ' + extraClass : '') + '" data-ui-icon-name="' + name +
      '" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      inner + '</svg>';
  }

  function syncOne(el, attr, atEnd) {
    var name = el.getAttribute(attr);
    var selector = ':scope > .ui-ic' + (atEnd ? '.ui-ic-end' : ':not(.ui-ic-end)');
    var cur = el.querySelector(selector);
    if (!name || !ICONS[name]) {
      if (cur) cur.remove();
      return;
    }
    if (cur && cur.getAttribute('data-ui-icon-name') === name) return;
    if (cur) cur.remove();
    el.insertAdjacentHTML(atEnd ? 'beforeend' : 'afterbegin', svg(name, atEnd ? 'ui-ic-end' : ''));
  }

  function hydrate(el) {
    if (!el || el.nodeType !== 1) return;
    var lead = el.getAttribute('data-ui-icon');
    var tail = el.getAttribute('data-ui-icon-end');
    if (!lead && !tail) return;
    if (lead) syncOne(el, 'data-ui-icon', false);
    if (tail) syncOne(el, 'data-ui-icon-end', true);
    el.classList.add('has-ui-ic');
  }

  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.hasAttribute('data-ui-icon') || root.hasAttribute('data-ui-icon-end')) hydrate(root);
    if (!root.querySelectorAll) return;
    var nodes = root.querySelectorAll('[data-ui-icon],[data-ui-icon-end]');
    for (var i = 0; i < nodes.length; i++) hydrate(nodes[i]);
  }

  function watch() {
    scan(document.body || document.documentElement);
    if (typeof MutationObserver === 'undefined') return;
    var mo = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        if (m.type === 'attributes') {
          hydrate(m.target);
        } else {
          for (var j = 0; j < m.addedNodes.length; j++) {
            var n = m.addedNodes[j];
            if (n.nodeType !== 1) continue;
            if (n.classList && n.classList.contains('ui-ic')) continue;
            scan(n);
            var host = n.closest && n.closest('[data-ui-icon],[data-ui-icon-end]');
            if (host) hydrate(host);
          }
        }
      }
    });
    mo.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-ui-icon', 'data-ui-icon-end']
    });
  }

  window.LOLIcons = { ICONS: ICONS, svg: svg, hydrate: hydrate, scan: scan };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
  else watch();
})();
`;

const css = `/* LOL Coach 极简线性图标：尺寸随所在按钮字号伸缩（1.25em），颜色跟随 currentColor。
 * 只在按钮/标签内做小幅度布局适配，不改动各页面原主题。
 */
.ui-ic {
  flex: none;
  display: inline-block;
  width: 1.25em;
  height: 1.25em;
  vertical-align: -0.2em;
  overflow: visible;
  pointer-events: none;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.ui-ic-end { margin-left: 0.05em; }

/* 顶栏控件 */
.icon-btn > .ui-ic,
.settings-close > .ui-ic { width: 16px; height: 16px; vertical-align: 0; }
.voice-btn > .ui-ic { width: 15px; height: 15px; vertical-align: 0; }
.screen-top-ic { display: inline-flex; align-items: center; }
.screen-top-ic > .ui-ic { width: 15px; height: 15px; vertical-align: 0; }
.settings-gear { display: inline-flex; align-items: center; }
.settings-gear > .ui-ic { width: 14px; height: 14px; vertical-align: 0; }

/* 顶部 8 个胶囊 Tab：图标 15px，放不下时允许横向滚动而不是换行 */
.tab > .ui-ic { width: 15px; height: 15px; vertical-align: 0; opacity: .82; }
.tab.is-active > .ui-ic { opacity: 1; }
.tabs { overflow-x: auto; scrollbar-width: none; }
.tabs::-webkit-scrollbar { display: none; }
@media (max-width: 1180px) {
  .tabs .tab { padding-left: 11px; padding-right: 11px; gap: 6px; }
  .tabs .tab-num { display: none; }
}

/* 侧栏导航（教练中心 / LOL 助手 / VOD）：在编号与文字前加一列 16px 图标 */
.cc-nav-btn.has-ui-ic {
  grid-template-columns: 16px 22px minmax(0, 1fr);
  column-gap: 7px;
}
.cc-nav-btn.has-ui-ic > .ui-ic {
  grid-column: 1;
  grid-row: 1 / span 2;
  align-self: center;
  width: 16px;
  height: 16px;
  opacity: .72;
}
.cc-nav-btn.has-ui-ic > span:nth-child(2) {
  color: var(--cc-dim, var(--hx-muted));
  font-size: 11px;
  letter-spacing: .08em;
  font-family: var(--hx-font-num, inherit);
}
.cc-nav-btn.has-ui-ic b,
.cc-nav-btn.has-ui-ic small { grid-column: 3; }
.cc-nav-btn.has-ui-ic.is-active > span:nth-child(2) { color: var(--cc-accent-2, currentColor); }
.cc-nav-btn.has-ui-ic.is-active > .ui-ic { opacity: 1; }

/* 语音库「逐句管理」的展开箭头随 aria-expanded 翻转 */
.voice-lines-toggle i { display: inline-flex; align-items: center; gap: 4px; }
.voice-lines-toggle i > .ui-ic { width: 13px; height: 13px; margin-left: 0; transition: transform .18s ease; vertical-align: 0; }
.voice-lines-toggle[aria-expanded="true"] i > .ui-ic { transform: rotate(180deg); }
.voice-lines-toggle > .ui-ic { width: 15px; height: 15px; vertical-align: 0; opacity: .75; }

/* 设置弹窗分类 Tab */
.settings-tab-ico { display: inline-flex; align-items: center; }
.settings-tab-ico > .ui-ic { width: 16px; height: 16px; vertical-align: 0; }

/* 更换英雄字段里的「更换」文字 */
.champ-field i { display: inline-flex; align-items: center; gap: 4px; }
.champ-field i > .ui-ic { width: 13px; height: 13px; vertical-align: 0; }

/* 动态小声明/数字按钮保持原尺寸 */
.la-econ-hint > .ui-ic { width: 14px; height: 14px; vertical-align: 0; }
.la-pip-btn > .ui-ic { width: 14px; height: 14px; vertical-align: 0; }
`;

writeFileSync(join(assets, 'ui-icons.js'), js, 'utf8');
writeFileSync(join(assets, 'ui-icons.css'), css, 'utf8');
console.log('icons JSON keys:', Object.keys(ICONS).length, '| js bytes:', Buffer.byteLength(js), '| css bytes:', Buffer.byteLength(css));
