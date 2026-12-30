/* settings-core.js — LOL Coach 统一设置（主题 / 关闭行为 / 语音 / 音量 / 局内悬浮层 / 浮窗逐块开关）
   所有页面共用；只读写本机 localStorage，不联网。
   - 局内页面（overlay / hud / shop）始终深色，不跟随主题。
   - 主题：system（默认，跟随 Windows）/ light / dark；外观选项为独立的浅色 / 深色两选，首次加载时按系统解析为其中一个并写入偏好（设置页只显示这两个选项）。
   - 对外暴露 window.LiveCoachSettings；变更时派发 window 事件 livecoach:settings。
*/
(function () {
  'use strict';

  var KEYS = {
    theme: 'live-coach-theme-v1',
    tray: 'live-coach-close-tray-v1',
    volume: 'live-coach-voice-volume-v1',
    overlay: 'live-coach-overlay-v1',
    hud: 'live-coach-hud-v1',
    voice: 'live-coach-voice-v1',
    ovTimers: 'live-coach-ov-timers-v1',
    ovAlerts: 'live-coach-ov-alerts-v1',
    ovShop: 'live-coach-ov-shop-v1',
    ovEconomy: 'live-coach-ov-econ-v1'
  };
  var THEMES = ['light', 'dark'];
  var overlayPage = /(overlay|hud|shop)\.html$/i.test(location.pathname || '');
  var mql = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var listeners = [];

  function read(k) {
    try { return window.localStorage.getItem(k); } catch (e) { return null; }
  }
  function write(k, v) {
    try {
      if (window.localStorage.getItem(k) === v) return;
      window.localStorage.setItem(k, v);
    } catch (e) { /* 隐私模式等场景忽略 */ }
  }
  function systemTheme() { return (mql && mql.matches) ? 'dark' : 'light'; }
  function getTheme() {
    var v = read(KEYS.theme);
    if (v === 'light' || v === 'dark') return v;
    // 默认跟随系统：不写入具体偏好，系统切换时继续跟随；用户在设置里选择后固定。
    return systemTheme();
  }
  function resolvedTheme(pref) {
    if (overlayPage) return 'dark';
    pref = pref || getTheme();
    return pref === 'dark' ? 'dark' : 'light';
  }
  function getVolume() {
    var raw = read(KEYS.volume);
    var n = raw === null || raw === '' ? NaN : Number(raw);
    if (!isFinite(n)) return 100;
    return Math.max(0, Math.min(100, Math.round(n)));
  }
  function getCloseToTray() { return read(KEYS.tray) !== '0'; }
  function getOverlayEnabled() { return read(KEYS.overlay) !== '0'; }
  function getHudEnabled() { return read(KEYS.hud) !== '0'; }
  function getVoiceEnabled() { return read(KEYS.voice) !== 'off'; }
  function getOvTimersEnabled() { return read(KEYS.ovTimers) !== '0'; }
  function getOvAlertsEnabled() { return read(KEYS.ovAlerts) !== '0'; }
  function getOvShopEnabled() { return read(KEYS.ovShop) !== '0'; }
  function getOvEconomyEnabled() { return read(KEYS.ovEconomy) !== '0'; }

  function bridgeSend(msg) {
    try {
      if (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function') {
        window.chrome.webview.postMessage(msg);
      }
    } catch (e) { /* 非桌面壳忽略 */ }
  }

  function applyTheme(pref) {
    var root = document.documentElement;
    if (!root) return;
    if (overlayPage) {
      root.setAttribute('data-theme', 'dark');
      root.setAttribute('data-theme-pref', 'dark');
      root.style.colorScheme = 'dark';
      return;
    }
    pref = pref || getTheme();
    var mode = resolvedTheme(pref);
    root.setAttribute('data-theme', mode);
    root.setAttribute('data-theme-pref', pref);
    root.style.colorScheme = mode;
    if (window.__hexTheme && typeof window.__hexTheme.apply === 'function') {
      window.__hexTheme.apply(mode);
    }
    bridgeSend('theme-tint:' + mode);
  }

  function snapshot(reason) {
    return {
      reason: reason || 'change',
      theme: getTheme(),
      resolved: resolvedTheme(),
      volume: getVolume(),
      closeToTray: getCloseToTray(),
      overlay: getOverlayEnabled(),
      hud: getHudEnabled(),
      voice: getVoiceEnabled(),
      ovTimers: getOvTimersEnabled(),
      ovAlerts: getOvAlertsEnabled(),
      ovShop: getOvShopEnabled(),
      ovEconomy: getOvEconomyEnabled()
    };
  }
  function dispatch(detail) {
    for (var i = 0; i < listeners.length; i++) {
      try { listeners[i](detail); } catch (e) { /* 单个订阅者异常不影响其它 */ }
    }
    try { window.dispatchEvent(new CustomEvent('livecoach:settings', { detail: detail })); } catch (e) {}
  }
  function emit(reason) {
    applyTheme();
    dispatch(snapshot(reason));
  }

  function setTheme(v) {
    if (v !== 'dark') v = 'light';
    write(KEYS.theme, v);
    emit('theme');
  }
  function setVolume(v) {
    var n = Math.round(Number(v));
    if (!isFinite(n)) n = 100;
    n = Math.max(0, Math.min(100, n));
    write(KEYS.volume, String(n));
    emit('volume');
  }
  function setCloseToTray(on) {
    write(KEYS.tray, on ? '1' : '0');
    bridgeSend('tray-preference:' + (on ? '1' : '0'));
    emit('tray');
  }
  function setOverlayEnabled(on) {
    write(KEYS.overlay, on ? '1' : '0');
    emit('overlay');
  }
  function setHudEnabled(on) {
    write(KEYS.hud, on ? '1' : '0');
    bridgeSend('hud-preference:' + (on ? '1' : '0'));
    emit('hud');
  }
  function setVoiceEnabled(on) {
    write(KEYS.voice, on ? 'on' : 'off');
    emit('voice');
  }
  function setOvTimersEnabled(on) {
    write(KEYS.ovTimers, on ? '1' : '0');
    emit('ov-timers');
  }
  function setOvAlertsEnabled(on) {
    write(KEYS.ovAlerts, on ? '1' : '0');
    emit('ov-alerts');
  }
  function setOvShopEnabled(on) {
    write(KEYS.ovShop, on ? '1' : '0');
    emit('ov-shop');
  }
  function setOvEconomyEnabled(on) {
    write(KEYS.ovEconomy, on ? '1' : '0');
    emit('ov-economy');
  }
  function resetDefaults() {
    try { window.localStorage.removeItem(KEYS.theme); } catch (e) {}
    write(KEYS.tray, '1');
    write(KEYS.volume, '100');
    write(KEYS.overlay, '1');
    write(KEYS.hud, '1');
    write(KEYS.voice, 'on');
    write(KEYS.ovTimers, '1');
    write(KEYS.ovAlerts, '1');
    write(KEYS.ovShop, '1');
    write(KEYS.ovEconomy, '1');
    bridgeSend('tray-preference:1');
    bridgeSend('hud-preference:1');
    emit('reset');
  }
  function onChange(fn) { if (typeof fn === 'function') listeners.push(fn); }

  if (navigator.storage && navigator.storage.persist) {
    try { navigator.storage.persist().catch(function () {}); } catch (e) {}
  }

  applyTheme();
  if (!overlayPage) {
    bridgeSend('tray-preference:' + (getCloseToTray() ? '1' : '0'));
    bridgeSend('hud-preference:' + (getHudEnabled() ? '1' : '0'));
    if (mql) {
      var onScheme = function () {
        if (read(KEYS.theme) !== 'light' && read(KEYS.theme) !== 'dark') emit('system');
      };
      if (mql.addEventListener) mql.addEventListener('change', onScheme);
      else if (mql.addListener) mql.addListener(onScheme);
    }
  }
  // 局内浮层与主窗共享同一 WebView2 环境，localStorage 的跨窗变更也同步给浮层。
  window.addEventListener('storage', function (ev) {
    if (!ev || ev.key === null || ev.key === KEYS.theme || ev.key === KEYS.volume || ev.key === KEYS.tray || ev.key === KEYS.overlay || ev.key === KEYS.hud || ev.key === KEYS.voice || ev.key === KEYS.ovTimers || ev.key === KEYS.ovAlerts || ev.key === KEYS.ovShop || ev.key === KEYS.ovEconomy) {
      if (!overlayPage) applyTheme();
      dispatch(snapshot('storage'));
    }
  });

  window.LiveCoachSettings = {
    KEYS: KEYS,
    overlayPage: overlayPage,
    getTheme: getTheme,
    setTheme: setTheme,
    resolvedTheme: resolvedTheme,
    getVolume: getVolume,
    setVolume: setVolume,
    getCloseToTray: getCloseToTray,
    setCloseToTray: setCloseToTray,
    getOverlayEnabled: getOverlayEnabled,
    setOverlayEnabled: setOverlayEnabled,
    getHudEnabled: getHudEnabled,
    setHudEnabled: setHudEnabled,
    getVoiceEnabled: getVoiceEnabled,
    setVoiceEnabled: setVoiceEnabled,
    getOvTimersEnabled: getOvTimersEnabled,
    setOvTimersEnabled: setOvTimersEnabled,
    getOvAlertsEnabled: getOvAlertsEnabled,
    setOvAlertsEnabled: setOvAlertsEnabled,
    getOvShopEnabled: getOvShopEnabled,
    setOvShopEnabled: setOvShopEnabled,
    getOvEconomyEnabled: getOvEconomyEnabled,
    setOvEconomyEnabled: setOvEconomyEnabled,
    resetDefaults: resetDefaults,
    applyTheme: applyTheme,
    bridgeSend: bridgeSend,
    snapshot: snapshot,
    onChange: onChange
  };
})();
