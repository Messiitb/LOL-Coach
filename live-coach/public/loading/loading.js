(function () {
  'use strict';
  var video = document.getElementById('splashVideo');
  var finished = false;
  function notifyDone() {
    if (finished) return;
    finished = true;
    try {
      if (window.chrome && window.chrome.webview && window.chrome.webview.postMessage) {
        window.chrome.webview.postMessage('loading-animation-done');
      }
    } catch (e) {}
  }
  function useFallback() {
    if (document.body.classList.contains('is-fallback')) return;
    document.body.classList.add('is-fallback');
    window.setTimeout(notifyDone, 120);
  }
  function checkReachedEnd() {
    try {
      if (video.duration && isFinite(video.duration) && video.currentTime >= video.duration - 0.05) notifyDone();
    } catch (e) {}
  }
  if (!video) { useFallback(); return; }
  video.addEventListener('ended', notifyDone, { once: true });
  video.addEventListener('error', useFallback, { once: true });
  video.addEventListener('timeupdate', checkReachedEnd);
  // 只播放一次；ended 后不重置、不循环，画面停在最后一帧。
  try { video.currentTime = 0; } catch (e) {}
  var playResult = null;
  try { playResult = video.play(); } catch (e) { useFallback(); }
  if (playResult && typeof playResult.catch === 'function') {
    playResult.catch(function () {
      // 自动播放被阻止时也尝试静音重试一次；仍失败则展示最终帧兜底并继续启动。
      try {
        video.muted = true;
        var retry = video.play();
        if (retry && typeof retry.catch === 'function') retry.catch(useFallback);
      } catch (e) { useFallback(); }
    });
  }
})();
