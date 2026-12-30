/* window-chrome.js — 桌面版主窗自绘窗口控制（无系统标题栏）。
   - 只在桌面壳（window.chrome.webview 桥）或浏览器预览 ?chromePreview=1 时启用；
   - 普通浏览器访问、?bpwin=1 的 BP 侧浮窗、局内浮层页都不启用；
   - 消息协议（C# LoLCoachDesktop.MainForm.OnWebMessageReceived）：
       UI → 壳：window-drag / window-resize:<edge> / window-minimize / window-maximize-toggle / window-close / window-state-query
       壳 → UI：window-state:maximized / window-state:normal
*/
(function () {
  'use strict';

  var body = document.body;
  if (!body) return;

  var bridge = (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function' && typeof window.chrome.webview.addEventListener === 'function')
    ? window.chrome.webview
    : null;
  var params = new URLSearchParams(window.location.search || '');
  var preview = params.get('chromePreview') === '1';
  if (!bridge && !preview) return;
  // BP 侧浮窗（独立小窗）不接管：保持原有页面内“关闭窗口”按钮与 C# 吸附逻辑。
  if (params.get('bpwin') === '1' || params.get('laneswin') === '1' || body.classList.contains('bp-standalone') || body.classList.contains('lanes-standalone')) return;

  var header = document.querySelector('.cc-top') || document.querySelector('.topbar');
  if (!header) return;
  var page = header.classList.contains('cc-top') ? 'cc' : 'main';

  // macOS 风格三色圆点：符号在悬停/聚焦时浮现
  var ICON_MIN = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.2 6h5.6"/></svg>';
  var ICON_MAX = '<svg class="ic-max" viewBox="0 0 12 12" aria-hidden="true"><path d="M6 3.2v5.6M3.2 6h5.6"/></svg>';
  var ICON_RESTORE = '<svg class="ic-restore" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.4 3.1h3.2c.7 0 1.3.6 1.3 1.3v3.2"/><rect x="3.1" y="4.4" width="4.4" height="4.4" rx="1.1"/></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.4 3.4l5.2 5.2M8.6 3.4L3.4 8.6"/></svg>';

  function send(message) {
    if (!bridge) return;
    try { bridge.postMessage(message); } catch (err) { /* 壳未就绪时忽略 */ }
  }

  if (!document.querySelector('.win-chrome')) {
    var controls = document.createElement('div');
    controls.className = 'win-chrome';
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', '窗口控制');
    controls.setAttribute('data-no-drag', '');
    // 按 macOS 习惯排序：关闭（红）/ 最小化（黄）/ 最大化·还原（绿）
    controls.innerHTML =
      '<button type="button" class="win-chrome-btn win-chrome-close" data-win-action="close" aria-label="关闭窗口" title="关闭窗口">' + ICON_CLOSE + '</button>' +
      '<button type="button" class="win-chrome-btn win-chrome-min" data-win-action="minimize" aria-label="最小化窗口" title="最小化窗口">' + ICON_MIN + '</button>' +
      '<button type="button" class="win-chrome-btn win-chrome-max" data-win-action="maximize" aria-label="最大化窗口" title="最大化窗口" aria-pressed="false">' + ICON_MAX + ICON_RESTORE + '</button>';
    header.appendChild(controls);
  }
  var controlsEl = header.querySelector('.win-chrome');
  var maxBtn = controlsEl ? controlsEl.querySelector('[data-win-action="maximize"]') : null;

  body.classList.add('win-chrome-on');
  body.classList.add('win-chrome-page-' + page);
  if (preview && !bridge) body.classList.add('win-chrome-preview');

  function applyMaximized(maximized) {
    var on = !!maximized;
    body.classList.toggle('win-maximized', on);
    if (maxBtn) {
      var label = on ? '还原窗口' : '最大化窗口';
      maxBtn.setAttribute('aria-label', label);
      maxBtn.setAttribute('title', label);
      maxBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function inNoDrag(target) {
    var el = target && target.nodeType === 1 ? target : (target && target.parentElement);
    if (!el || typeof el.closest !== 'function') return true;
    return !!el.closest('button, a, input, select, textarea, label, [data-no-drag], .win-chrome, [role="button"], [contenteditable="true"]');
  }

  // ── 顶栏拖拽 / 双击最大化·还原（仅空白处；按钮、链接、输入框不触发） ──
  header.addEventListener('pointerdown', function (e) {
    if (!bridge) return;
    if (e.isPrimary === false) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.defaultPrevented) return;
    if (e.clientY < 5) return;
    if (body.classList.contains('win-maximized')) return;
    if (inNoDrag(e.target)) return;
    e.preventDefault();
    send('window-drag');
  });

  header.addEventListener('dblclick', function (e) {
    if (!bridge) return;
    if (e.clientY < 5) return;
    if (inNoDrag(e.target)) return;
    e.preventDefault();
    send('window-maximize-toggle');
  });

  // ── 三按钮：最小化 / 最大化·还原 / 关闭 ──
  if (controlsEl) {
    controlsEl.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-win-action]') : null;
      if (!btn) return;
      var action = btn.getAttribute('data-win-action');
      if (!bridge) {
        // 浏览器预览无壳：只让“最大化”切换视觉状态，便于设计走查；不执行任何窗口动作。
        if (preview && action === 'maximize') applyMaximized(!body.classList.contains('win-maximized'));
        return;
      }
      if (action === 'minimize') send('window-minimize');
      else if (action === 'maximize') send('window-maximize-toggle');
      else if (action === 'close') send('window-close');
    });
  }

  // ── 四边四角 resize 命中区（仅真实桌面壳；预览不拦截页面边缘点击） ──
  if (bridge && !document.querySelector('.win-resize-zones')) {
    var edges = ['top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'];
    var zones = document.createElement('div');
    zones.className = 'win-resize-zones';
    zones.setAttribute('aria-hidden', 'true');
    for (var i = 0; i < edges.length; i++) {
      var zone = document.createElement('i');
      zone.setAttribute('data-win-resize', edges[i]);
      zones.appendChild(zone);
    }
    zones.addEventListener('pointerdown', function (e) {
      var zone = e.target && e.target.closest ? e.target.closest('[data-win-resize]') : null;
      if (!zone) return;
      if (e.isPrimary === false) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (body.classList.contains('win-maximized')) return;
      e.preventDefault();
      send('window-resize:' + zone.getAttribute('data-win-resize'));
    });
    body.appendChild(zones);
  }

  // ── 与壳同步最大化状态（图标切换 / 还原按钮） ──
  if (bridge) {
    bridge.addEventListener('message', function (ev) {
      var data = ev ? ev.data : null;
      if (typeof data !== 'string') return;
      if (data === 'window-state:maximized') applyMaximized(true);
      else if (data === 'window-state:normal') applyMaximized(false);
    });
    send('window-state-query');
  }

  window.__winChrome = {
    enabled: true,
    bridge: !!bridge,
    preview: !!(preview && !bridge),
    page: page,
    applyMaximized: applyMaximized,
    send: send
  };
})();
