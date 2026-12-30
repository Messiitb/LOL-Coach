/* LOL 助手：仅保留状态条与「LOL 悬浮窗 / 只最小化游戏窗口」快捷操作。
 * 交互源自 wdzx-hub/lol-assistant-app（MIT，commit b7a1db2）；只读本机 /api/lol-assistant 显示连接状态。 */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const desktopBridge = (window.chrome && window.chrome.webview) ? window.chrome.webview : null;
  let lolOverlayOpen = false;
  let hasRendered = false;
  let inflight = false;

  function setLolOverlayUi(open) {
    lolOverlayOpen = Boolean(open);
    const state = $('laOverlayState'), dot = $('laOverlayDot'), btn = $('laOverlayBtn');
    if (state) state.textContent = `LOL 悬浮窗：${lolOverlayOpen ? '开' : '关'}`;
    if (dot) dot.className = `lola-dot${lolOverlayOpen ? ' is-on' : ' is-warn'}`;
    if (btn) {
      btn.textContent = lolOverlayOpen ? '关闭 LOL 悬浮窗' : '打开 LOL 悬浮窗';
      btn.setAttribute('aria-pressed', lolOverlayOpen ? 'true' : 'false');
    }
  }

  function toggleLolOverlay() {
    if (!desktopBridge) {
      const state = $('laOverlayState');
      if (state) state.textContent = 'LOL 悬浮窗仅桌面版可用';
      return;
    }
    try { desktopBridge.postMessage('toggle-lol-overlay'); }
    catch (e) {
      const state = $('laOverlayState');
      if (state) state.textContent = '悬浮窗调用失败';
    }
  }

  function minimizeGameWindow() {
    if (!desktopBridge) {
      const state = $('laOverlayState');
      if (state) state.textContent = '桌面版才可只最小化游戏窗口';
      return;
    }
    try { desktopBridge.postMessage('minimize-game-window'); } catch (e) { /* 不打断页面 */ }
  }

  function renderTop(payload) {
    const client = (payload && payload.client) || {};
    const text = client.available
      ? (client.active ? `客户端：${client.phaseLabel || '活跃'}` : `客户端：${client.phaseLabel || '已连接'}`)
      : '等待客户端';
    const topText = $('laTopConnectionText');
    if (topText) topText.textContent = text;
    const dot = $('laTopDot');
    if (dot) dot.className = `lola-dot${client.available ? ' is-on' : ' is-warn'}`;
  }

  async function refresh() {
    if (inflight) return;
    inflight = true;
    try {
      const res = await fetch('/api/lol-assistant', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next = await res.json();
      if (!next || !next.ok) throw new Error('bad payload');
      renderTop(next);
      const version = document.querySelector('.cc-version');
      if (version) version.textContent = `v${next.version || '3.3.1'}`;
      hasRendered = true;
    } catch (err) {
      const top = $('laTopConnectionText');
      if (top) top.textContent = hasRendered ? '读取失败 · 将自动重试' : '读取失败 · 请确认本机服务在运行';
      const dot = $('laTopDot');
      if (dot) dot.className = 'lola-dot is-warn';
    } finally {
      inflight = false;
    }
  }

  function bind() {
    const overlayBtn = $('laOverlayBtn');
    if (overlayBtn) overlayBtn.addEventListener('click', toggleLolOverlay);
    const minGameBtn = $('laMinGameBtn');
    if (minGameBtn) minGameBtn.addEventListener('click', minimizeGameWindow);
    if (desktopBridge) {
      desktopBridge.addEventListener('message', event => {
        const data = event && event.data;
        if (typeof data !== 'string' || data.indexOf('lol-overlay:') !== 0) return;
        setLolOverlayUi(data === 'lol-overlay:1');
      });
      try { desktopBridge.postMessage('lol-overlay-query'); } catch (e) { /* 等下次打开页面再查询 */ }
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  }

  bind();
  setLolOverlayUi(false);
  refresh();
  setInterval(() => { if (!document.hidden) refresh(); }, 2500);
})();
