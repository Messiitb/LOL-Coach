/* floating-settings.js — LOL 助手页「局内浮窗设置」面板
 * 从统一设置弹窗的「浮窗设置」页签迁入本页（设置弹窗不再有该页签）。
 * 所有开关仍读写 settings-core.js 的 LiveCoachSettings（localStorage 键不变，局内 overlay 通过同一套键与 storage 事件同步），
 * 只影响本机显示，不操作游戏、不读内存、不发游戏指令。
 */
(function () {
  'use strict';

  var S = window.LiveCoachSettings;
  if (!S || S.overlayPage) return;
  var root = document.getElementById('laFloatSettings');
  if (!root) return;

  // 局内透明浮层里的逐块开关：checkbox id → settings-core getter/setter → 提示名称
  var FX_TOGGLES = [
    ['setFxBrief', 'getHudEnabled', 'setHudEnabled', '重点提醒'],
    ['setFxTimers', 'getOvTimersEnabled', 'setOvTimersEnabled', '对局计时'],
    ['setFxAlerts', 'getOvAlertsEnabled', 'setOvAlertsEnabled', '装备与真眼提醒'],
    ['setFxShop', 'getOvShopEnabled', 'setOvShopEnabled', '商店推荐'],
    ['setFxEconomy', 'getOvEconomyEnabled', 'setOvEconomyEnabled', 'Tab 经济估算']
  ];

  function desktopBridge() {
    return (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') ? window.chrome.webview : null;
  }

  var flashTimer = null;
  function flash(text) {
    var el = root.querySelector('#laFxToast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('is-on');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { el.classList.remove('is-on'); }, 1800);
  }

  function setLolBadge(text, on) {
    var badge = root.querySelector('#fxLolBadge');
    if (!badge) return;
    badge.textContent = text;
    badge.classList.toggle('is-on', !!on);
  }

  function setLolOverlayState(on) {
    var cb = root.querySelector('#setLolOverlay');
    if (!cb) return;
    cb.checked = !!on;
    cb.disabled = false;
    setLolBadge(on ? '已开启' : '已关闭', on);
  }

  function queryLolOverlay() {
    var b = desktopBridge();
    var cb = root.querySelector('#setLolOverlay');
    if (!b) {
      if (cb) cb.disabled = true;
      setLolBadge('仅桌面版', false);
      return;
    }
    try { b.postMessage('lol-overlay-query'); } catch (e) {}
  }

  function onDesktopMessage(event) {
    var msg = event && event.data;
    if (typeof msg === 'string' && msg.indexOf('lol-overlay:') === 0) setLolOverlayState(msg === 'lol-overlay:1');
  }

  function syncControls() {
    var ov = root.querySelector('#setOverlayEnabled');
    if (ov) ov.checked = S.getOverlayEnabled();
    FX_TOGGLES.forEach(function (t) {
      var cb = root.querySelector('#' + t[0]);
      if (cb && typeof S[t[1]] === 'function') cb.checked = !!S[t[1]]();
    });
    var fxGrid = root.querySelector('#fxGrid');
    if (fxGrid) fxGrid.classList.toggle('is-master-off', !S.getOverlayEnabled());
    var fxHint = root.querySelector('#fxGridHint');
    if (fxHint) fxHint.textContent = S.getOverlayEnabled() ? '可单独关闭 · 总开关打开时生效' : '总开关已关闭 · 打开后生效';
  }

  function bind() {
    var ov = root.querySelector('#setOverlayEnabled');
    if (ov) ov.addEventListener('change', function () {
      S.setOverlayEnabled(!!ov.checked);
      flash(ov.checked ? '局内悬浮层已开启' : '局内悬浮层已关闭');
    });
    FX_TOGGLES.forEach(function (t) {
      var cb = root.querySelector('#' + t[0]);
      if (!cb) return;
      cb.addEventListener('change', function () {
        if (typeof S[t[2]] === 'function') S[t[2]](!!cb.checked);
        flash(t[3] + (cb.checked ? '已开启' : '已关闭'));
      });
    });
    var bpBtn = root.querySelector('#fxOpenBp');
    if (bpBtn) bpBtn.addEventListener('click', function () {
      var b = desktopBridge();
      if (!b) { flash('BP 浮窗只在桌面版显示'); return; }
      try { b.postMessage('bp-window-show'); flash('已请求打开 BP 浮窗'); } catch (e) {}
    });
    var lol = root.querySelector('#setLolOverlay');
    if (lol) lol.addEventListener('change', function () {
      var b = desktopBridge();
      if (!b) { lol.checked = !lol.checked; flash('LOL 助手悬浮窗只在桌面版开关'); return; }
      try { b.postMessage('toggle-lol-overlay'); } catch (e) { lol.checked = !lol.checked; }
    });
  }

  bind();
  syncControls();
  S.onChange(function () { syncControls(); });
  var bridge = desktopBridge();
  if (bridge && typeof bridge.addEventListener === 'function') bridge.addEventListener('message', onDesktopMessage);
  queryLolOverlay();

  window.LiveCoachFloatingSettings = { sync: syncControls };
})();
