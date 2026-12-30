/* LOL Coach · 纯净助手网页桥
 * 把原 lol-clean-assistant 的 window.cleanAssistant（Electron preload / IPC）接口
 * 映射到 LOL Coach 本机 Node 服务 http://127.0.0.1:8768 的 /api/clean/* 接口。
 * 页面本身仍不直接联网；OP.GG 等在线请求只由本机服务端发起（可在工具箱中关闭）。
 * 必须在 app.js 之前同步/按序加载。
 */
(function () {
  'use strict';
  var METHODS = [
    'getState', 'refresh', 'chooseLockfile', 'getCatalog', 'searchSummoner', 'getHistory', 'getMatch',
    'saveSettings', 'applyRune', 'applySpells', 'applyItemSet', 'createLobby', 'setProfile',
    'getClientSettings', 'saveClientSettings', 'getBuild', 'getMayhemAugments', 'applyBuildItems',
    'syncGameData', 'getRuneLayout', 'exportConfig', 'importConfig'
  ];
  var api = {};
  METHODS.forEach(function (name) {
    api[name] = function () {
      var args = Array.prototype.slice.call(arguments);
      return fetch('/api/clean/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-live-coach': '1' },
        body: JSON.stringify({ method: name, args: args }),
        credentials: 'same-origin',
        cache: 'no-store'
      }).then(function (res) {
        return res.json().catch(function () { return { ok: false, error: '本机服务返回了无法识别的内容。' }; });
      }).catch(function () {
        return { ok: false, error: '无法连接 LOL Coach 本机服务，请确认软件正在运行。' };
      });
    };
  });
  api.onState = function (callback) {
    if (typeof callback !== 'function') return function () {};
    var source = null;
    try {
      source = new EventSource('/api/clean/events');
      source.onmessage = function (event) {
        if (!event || !event.data) return;
        try { callback(JSON.parse(event.data)); } catch (error) { /* 忽略单条坏消息 */ }
      };
    } catch (error) {
      var timer = setInterval(function () {
        api.getState().then(function (result) { if (result && result.ok === true) callback(result); });
      }, 3000);
      return function () { clearInterval(timer); };
    }
    return function () { try { source.close(); } catch (error) { /* 已关闭 */ } };
  };
  window.cleanAssistant = api;
})();
