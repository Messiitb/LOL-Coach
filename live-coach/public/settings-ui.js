/* settings-ui.js — 统一设置弹窗（外观 / 常规 / 对局助手 / 语音 / 关于）
   - 首页（#voiceLabBackdrop）与其余主页面共用同一套弹窗结构与交互；首页语音页签直接内嵌语音库（从 #voiceLabTemplate 克隆，保留原 ID 供 app.mjs 使用）。
   - 其余主页面自动在顶栏注入「设置」按钮与弹窗；语音库在首页管理，子页面提供跳转。
   - 「局内浮窗设置」已迁到 LOL 助手页（lol-assistant.html 的 #laFloatSettings，由 floating-settings.js 驱动）；旧链接 ?settings=floating 会跳转到那里。
   - 局内页面（overlay / hud / shop）不加载本脚本。
*/
(function () {
  'use strict';

  var S = window.LiveCoachSettings;
  if (!S || S.overlayPage) return;

  var TABS = [
    ['appearance', '外观设置'],
    ['general', '常规设置'],
    ['assistant', '对局助手设置'],
    ['voice', '语音设置'],
    ['about', '关于我们']
  ];
  var ICONS = { appearance: 'contrast', general: 'sliders', assistant: 'layers', voice: 'volume', about: 'info' };
  var state = { tab: 'appearance', backdrop: null, modal: null, inline: false, resetPending: false, lastFocus: null, updateBusy: false, updateInstalling: false, updateAvailable: false, updateInfo: null };

  function pane(key, inner, active) {
    return '<section class="settings-pane' + (active ? ' is-active' : '') + '" data-settings-pane="' + key + '" id="settingsPane-' + key + '" role="tabpanel" aria-labelledby="settingsTab-' + key + '"' + (active ? '' : ' hidden') + '>\n' + inner + '\n</section>';
  }

  function appearanceHtml() {
    return [
      '<div class="settings-pane-head"><h3>外观</h3><p>选择界面主题。局内悬浮层始终使用深色，保证叠在游戏画面上清晰可读。</p></div>',
      '<div class="theme-options" role="radiogroup" aria-label="主题">',
      '  <label class="theme-option"><input type="radio" name="themePref" value="light"><span class="theme-swatch theme-swatch-light" aria-hidden="true"><i></i><i></i><i></i></span><span class="theme-option-text"><b>浅色 · 暖白</b><small>暖白底、黑色文字与蓝色强调</small></span></label>',
      '  <label class="theme-option"><input type="radio" name="themePref" value="dark"><span class="theme-swatch theme-swatch-dark" aria-hidden="true"><i></i><i></i><i></i></span><span class="theme-option-text"><b>深色 · 玄夜</b><small>纯黑底、透白文字与正红强调</small></span></label>',
      '</div>',
      '<p class="settings-note" id="settingsThemeState">当前显示：<b>浅色</b></p>'
    ].join('\n');
  }

  function generalHtml() {
    return [
      '<div class="settings-pane-head"><h3>常规</h3><p>关闭行为与默认设置。</p></div>',
      '<label class="settings-row" for="setCloseToTray"><span class="settings-row-text"><b>关闭窗口时最小化到系统托盘</b><small>开启后，点击关闭会留在系统托盘，游戏内悬浮层可继续工作；在托盘图标右键菜单选择「退出」可彻底退出。关闭本项后，点击关闭会直接退出并停止本机服务。</small></span><input type="checkbox" class="settings-switch" id="setCloseToTray" role="switch" aria-label="关闭窗口时最小化到系统托盘"></label>',
      '<div class="settings-row settings-reset-row"><span class="settings-row-text"><b>恢复默认设置</b><small>主题跟随系统当前外观，关闭时最小化到托盘，音量 100%，局内悬浮层与语音提醒开启，浮层内五块内容全部开启。</small></span><button type="button" class="btn ghost settings-reset-btn" id="settingsResetBtn" data-ui-icon="undo">恢复默认设置</button></div>',
      '<div class="settings-confirm" id="resetConfirm" role="alertdialog" aria-labelledby="resetConfirmText" hidden><p id="resetConfirmText">确定恢复默认设置吗？主题、关闭行为、语音音量、对局助手开关与浮窗逐块开关都会重置。</p><div class="settings-confirm-actions"><button type="button" class="btn settings-danger-btn" id="resetConfirmYes" data-ui-icon="check">确认恢复</button><button type="button" class="btn ghost" id="resetConfirmNo" data-ui-icon="close">取消</button></div></div>'
    ].join('\n');
  }

  function assistantHtml() {
    return [
      '<div class="settings-pane-head"><h3>对局助手</h3><p>控制对局内的语音提醒。所有开关只影响本机显示与播报，不改变教练读取的数据。</p></div>',
      '<label class="settings-row" for="setVoiceEnabled"><span class="settings-row-text"><b>语音提醒</b><small>只播报高优先级提醒（血线、升级、资源刷新、回线、双招计时、敌方新装备）。语音包与逐句管理在「语音设置」。</small></span><input type="checkbox" class="settings-switch" id="setVoiceEnabled" role="switch" aria-label="语音提醒"></label>',
      '<div class="settings-row settings-row-info"><span class="settings-row-text"><b>屏幕识读</b><small>屏幕识读需在「实战指挥」页手动开启并选择要共享的画面；教练只读取你主动共享的屏幕文字，不读内存、不读战争迷雾。「局内悬浮层」总开关、逐块开关与独立浮窗入口已移到「LOL 助手」页的「局内浮窗设置」。</small></span></div>'
    ].join('\n');
  }

  function voiceToolbarHtml() {
    return [
      '<div class="settings-voice-head"><h3>语音</h3><p>离线语音包与逐句管理。试听与自动播报都使用下方音量。</p></div>',
      '<div class="settings-slider-row"><label for="voiceVolumeRange">播报音量</label><input type="range" id="voiceVolumeRange" min="0" max="100" step="5" value="100" aria-label="播报音量"><output id="voiceVolumeOut" for="voiceVolumeRange">100%</output></div>',
      '<p class="settings-note">当前语音：<b id="settingsVoiceName">读取中…</b> · 语音只在本机播放，不联网、不上传文本。</p>'
    ].join('\n');
  }

  function voicePaneHtml(inline) {
    if (!inline) {
      return [
        '<div class="settings-pane-head"><h3>语音</h3><p>离线语音包与逐句管理位于首页「设置 → 语音设置」。</p></div>',
        '<div class="settings-row"><span class="settings-row-text"><b>离线语音包与逐句管理</b><small>启用/停用语音包、设为当前语音、试听、导入或删除，以及逐句管理都在实战指挥页完成。</small></span><a class="btn ghost" href="/?settings=voice" data-ui-icon-end="arrow-right">前往管理语音</a></div>',
        '<div class="settings-slider-row"><label for="voiceVolumeRange">播报音量</label><input type="range" id="voiceVolumeRange" min="0" max="100" step="5" value="100" aria-label="播报音量"><output id="voiceVolumeOut" for="voiceVolumeRange">100%</output></div>',
        '<p class="settings-note">音量对全部语音生效，包括单独试听；设置会同步到首页与自动播报。</p>'
      ].join('\n');
    }
    return [
      '<div class="settings-pane-head"><h3>语音设置</h3><p>管理本机语音包与逐句开关；试听、自动播报共用下方音量。语音只在本机播放，不联网、不上传文本。</p></div>',
      '<div class="settings-slider-row"><label for="voiceVolumeRange">播报音量</label><input type="range" id="voiceVolumeRange" min="0" max="100" step="5" value="100" aria-label="播报音量"><output id="voiceVolumeOut" for="voiceVolumeRange">100%</output></div>',
      '<div class="voice-lab-embed" id="settingsVoiceMount"></div>'
    ].join('\n');
  }

  function desktopUpdateBridge() {
    try {
      return (window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function' && typeof window.chrome.webview.addEventListener === 'function') ? window.chrome.webview : null;
    } catch (e) { return null; }
  }
  var DESKTOP_UPDATE = !!desktopUpdateBridge();

  function aboutHtml() {
    var idle = DESKTOP_UPDATE
      ? '当前版本 v3.2 · 联网检查 GitHub 最新版本，可一键下载并更新'
      : '当前版本 v3.2 · 离线检查本机更新清单，不联网';
    return [
      '<div class="settings-pane-head"><h3>关于我们</h3><p>LOL Coach · 本机只读的 ADC 对局教练</p></div>',
      '<div class="settings-about"><div class="settings-about-mark" data-ui-icon="info" aria-hidden="true"></div><div><b>LOL Coach <span>v3.2</span></b><small>只读公开数据 · 数据与语音都在这台电脑上处理</small></div></div>',
      '<div class="settings-row settings-update-row" id="settingsUpdateRow"><span class="settings-row-text"><b>软件更新</b><small id="settingsUpdateStatus" role="status" aria-live="polite">' + idle + '</small></span><button type="button" class="btn ghost settings-update-btn" id="settingsCheckUpdateBtn" data-ui-icon="refresh">检查更新</button></div>',
      '<div class="settings-update-result" id="settingsUpdateResult" hidden></div>',
      '<div class="settings-update-progress" id="settingsUpdateProgress" hidden><div class="settings-update-bar" id="settingsUpdateBar" role="progressbar" aria-label="更新进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span id="settingsUpdateBarFill"></span></div><small id="settingsUpdateProgressText" aria-live="polite"></small></div>',
      '<p class="settings-about-text">从 BP、对线到复盘，只读取官方接口公开给玩家的本机数据与本机资料；不读内存、不读战争迷雾、不读取真实敌方冷却，不发送游戏指令、不碰键鼠。冷却计时、回线时间与经济参考值都是估算。</p>',
      '<ul class="settings-facts"><li>离线语音包「御姐教练」120 句，可在「语音设置」启用、停用或逐句管理</li><li>版本号 v3.2</li><li>设置、复盘与语音文件只保存在这台电脑</li></ul>'
    ].join('\n');
  }

  function updateEls() {
    var root = state.modal;
    if (!root) return null;
    return {
      btn: root.querySelector('#settingsCheckUpdateBtn'),
      row: root.querySelector('#settingsUpdateRow'),
      status: root.querySelector('#settingsUpdateStatus'),
      result: root.querySelector('#settingsUpdateResult'),
      install: root.querySelector('#settingsUpdateInstallBtn'),
      progress: root.querySelector('#settingsUpdateProgress'),
      bar: root.querySelector('#settingsUpdateBar'),
      fill: root.querySelector('#settingsUpdateBarFill'),
      progressText: root.querySelector('#settingsUpdateProgressText')
    };
  }

  function formatBytes(n) {
    n = Number(n);
    if (!isFinite(n) || n <= 0) return '';
    if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
    if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
    if (n >= 1024) return Math.round(n / 1024) + ' KB';
    return Math.round(n) + ' B';
  }

  function setUpdateBusy(busy) {
    state.updateBusy = !!busy;
    var el = updateEls();
    if (!el || !el.btn) return;
    el.btn.disabled = !!busy;
    if (busy) {
      el.btn.classList.add('is-loading');
      el.btn.setAttribute('aria-busy', 'true');
    } else {
      el.btn.classList.remove('is-loading');
      el.btn.removeAttribute('aria-busy');
    }
    var ib = el.install || (el.result ? el.result.querySelector('#settingsUpdateInstallBtn') : null);
    if (!ib) return;
    ib.disabled = !!busy;
    if (busy && state.updateInstalling) {
      ib.classList.add('is-loading');
      ib.setAttribute('aria-busy', 'true');
      ib.textContent = '正在更新…';
    } else {
      ib.classList.remove('is-loading');
      ib.removeAttribute('aria-busy');
      ib.textContent = '立即更新';
    }
  }

  function clearUpdateResult() {
    var el = updateEls();
    if (!el || !el.result) return;
    while (el.result.firstChild) el.result.removeChild(el.result.firstChild);
    el.result.hidden = true;
  }

  function setProgress(percent, text) {
    var el = updateEls();
    if (!el || !el.progress) return;
    el.progress.hidden = false;
    var pct = (typeof percent === 'number' && isFinite(percent)) ? Math.max(0, Math.min(100, Math.round(percent))) : -1;
    if (el.bar) {
      if (pct >= 0) el.bar.setAttribute('aria-valuenow', String(pct));
      el.bar.classList.toggle('is-indeterminate', pct < 0);
    }
    if (el.fill) el.fill.style.width = (pct >= 0 ? pct : 100) + '%';
    if (el.progressText) el.progressText.textContent = text || '';
  }

  function hideProgress() {
    var el = updateEls();
    if (!el || !el.progress) return;
    el.progress.hidden = true;
    if (el.fill) el.fill.style.width = '0%';
    if (el.bar) {
      el.bar.setAttribute('aria-valuenow', '0');
      el.bar.classList.remove('is-indeterminate');
    }
    if (el.progressText) el.progressText.textContent = '';
  }

  function renderUpdateResult(d) {
    var el = updateEls();
    if (!el || !el.result) return;
    var result = el.result;
    while (result.firstChild) result.removeChild(result.firstChild);
    if (!d || !d.hasUpdate) { result.hidden = true; return; }
    var title = document.createElement('p');
    title.className = 'settings-update-title';
    title.textContent = d.title || ('新版本 v' + (d.latestVersion || '') + ' 已发布');
    result.appendChild(title);
    var metaParts = [];
    if (d.publishedAt) metaParts.push('发布日期：' + String(d.publishedAt).slice(0, 10));
    var sizeText = formatBytes(d.size);
    if (sizeText) metaParts.push('安装包大小：' + sizeText);
    if (metaParts.length) {
      var meta = document.createElement('p');
      meta.className = 'settings-update-meta';
      meta.textContent = metaParts.join(' · ');
      result.appendChild(meta);
    }
    var notes = Array.isArray(d.notes) ? d.notes : [];
    if (notes.length) {
      var ul = document.createElement('ul');
      ul.className = 'settings-update-notes';
      notes.slice(0, 12).forEach(function (n) {
        var li = document.createElement('li');
        li.textContent = String(n);
        ul.appendChild(li);
      });
      result.appendChild(ul);
    }
    if (d.desktop) {
      var actions = document.createElement('div');
      actions.className = 'settings-update-actions';
      var install = document.createElement('button');
      install.type = 'button';
      install.className = 'btn settings-update-install-btn';
      install.id = 'settingsUpdateInstallBtn';
      install.setAttribute('data-ui-icon', 'download');
      install.textContent = '立即更新';
      install.addEventListener('click', runUpdateInstall);
      actions.appendChild(install);
      result.appendChild(actions);
    } else if (d.url && /^https?:\/\//i.test(d.url)) {
      var link = document.createElement('a');
      link.className = 'settings-update-link';
      link.href = d.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = '前往下载新版本';
      result.appendChild(link);
    }
    result.hidden = false;
  }

  function runUpdateCheck() {
    var el = updateEls();
    if (!el || !el.btn || !el.row || !el.status) return;
    if (state.updateBusy) return;
    state.updateAvailable = false;
    state.updateInfo = null;
    state.updateInstalling = false;
    setUpdateBusy(true);
    el.row.classList.remove('is-available', 'is-error');
    clearUpdateResult();
    hideProgress();
    el.status.textContent = '正在检查更新…';
    var bridge = desktopUpdateBridge();
    if (bridge) {
      try {
        bridge.postMessage('update-check');
      } catch (e) {
        setUpdateBusy(false);
        el.row.classList.add('is-error');
        el.status.textContent = '检查更新失败：' + ((e && e.message) || '无法连接桌面更新服务，请稍后重试');
      }
      return;
    }
    fetch('/api/update/check', { method: 'POST', headers: { 'x-live-coach': '1' }, cache: 'no-store' })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) { return { status: res.status, data: data || {} }; });
      })
      .then(function (r) {
        var d = r.data || {};
        if (r.status !== 200 || !d.ok) throw new Error(d.message || '检查更新失败');
        var cur = d.currentVersion || '3.2';
        if (d.hasUpdate) {
          state.updateAvailable = true;
          state.updateInfo = d;
          el.row.classList.add('is-available');
          el.status.textContent = d.message || ('发现新版本 v' + (d.latestVersion || '') + '（当前 v' + cur + '）');
          renderUpdateResult(d);
          flash('发现新版本 v' + (d.latestVersion || ''));
        } else {
          el.status.textContent = d.message || ('当前已是最新版本 v' + cur);
          flash('当前已是最新版本');
        }
      })
      .catch(function (err) {
        el.row.classList.add('is-error');
        el.status.textContent = '检查更新失败：' + ((err && err.message) || '无法连接本机服务，请稍后重试');
      })
      .then(function () {
        setUpdateBusy(false);
      });
  }

  function runUpdateInstall() {
    var el = updateEls();
    if (!el || state.updateBusy) return;
    var bridge = desktopUpdateBridge();
    if (!bridge) return;
    state.updateInstalling = true;
    if (el.row) el.row.classList.remove('is-available', 'is-error');
    setUpdateBusy(true);
    if (el.status) el.status.textContent = '准备更新…';
    clearUpdateResult();
    setProgress(-1, '正在准备更新…');
    try {
      bridge.postMessage('update-install');
    } catch (e) {
      state.updateInstalling = false;
      hideProgress();
      if (el.row) el.row.classList.add('is-error');
      if (el.status) el.status.textContent = '更新失败：' + ((e && e.message) || '无法连接桌面更新服务，请稍后重试');
      if (state.updateInfo) renderUpdateResult(state.updateInfo);
      setUpdateBusy(false);
    }
  }

  function handleDesktopUpdateResult(d) {
    var el = updateEls();
    if (!el) { state.updateInstalling = false; state.updateBusy = false; return; }
    state.updateInstalling = false;
    if (!el.row || !el.status) { setUpdateBusy(false); return; }
    el.row.classList.remove('is-available', 'is-error');
    hideProgress();
    if (!d.ok) {
      state.updateAvailable = false;
      state.updateInfo = null;
      clearUpdateResult();
      setUpdateBusy(false);
      el.row.classList.add('is-error');
      el.status.textContent = d.message || ('检查更新失败：' + (d.error || '无法连接更新服务器，请检查网络后重试'));
      return;
    }
    var cur = d.currentVersion || '3.2';
    if (d.hasUpdate) {
      state.updateAvailable = true;
      state.updateInfo = d;
      setUpdateBusy(false);
      el.row.classList.add('is-available');
      el.status.textContent = d.message || ('发现新版本 v' + (d.latestVersion || '') + '（当前 v' + cur + '）');
      renderUpdateResult(d);
      flash('发现新版本 v' + (d.latestVersion || ''));
    } else {
      state.updateAvailable = false;
      state.updateInfo = null;
      clearUpdateResult();
      setUpdateBusy(false);
      el.status.textContent = d.message || ('当前已是最新版本 v' + cur);
      flash('当前已是最新版本');
    }
  }

  function handleDesktopUpdateProgress(d) {
    var el = updateEls();
    if (!el) return;
    var stage = String(d.stage || '');
    if (stage === 'error') {
      state.updateInstalling = false;
      hideProgress();
      if (el.row) {
        el.row.classList.remove('is-available');
        el.row.classList.add('is-error');
      }
      clearUpdateResult();
      if (state.updateInfo) renderUpdateResult(state.updateInfo);
      if (el.status) el.status.textContent = '更新失败：' + (d.message || '请稍后重试');
      setUpdateBusy(false);
      flash('更新失败');
      return;
    }
    if (!state.updateInstalling) {
      state.updateInstalling = true;
      setUpdateBusy(true);
    }
    if (el.row) el.row.classList.remove('is-error');
    var pct = (typeof d.percent === 'number') ? d.percent : -1;
    var ver = (state.updateInfo && state.updateInfo.latestVersion) ? (' v' + state.updateInfo.latestVersion) : '';
    if (stage === 'checking') {
      if (el.status) el.status.textContent = '正在检查更新…';
      setProgress(-1, d.message || '正在获取最新版本信息…');
    } else if (stage === 'downloading') {
      if (el.status) el.status.textContent = '正在下载新版本' + ver + (pct >= 0 ? '… ' + pct + '%' : '…');
      var bytes = '';
      if (d.total > 0 && d.received > 0) bytes = formatBytes(d.received) + ' / ' + formatBytes(d.total);
      setProgress(pct, (d.message || '正在下载…') + (bytes ? ' ' + bytes : ''));
    } else if (stage === 'verifying') {
      if (el.status) el.status.textContent = '正在校验更新包（SHA256）…';
      setProgress(100, d.message || '下载完成，正在校验更新包…');
    } else if (stage === 'extracting') {
      if (el.status) el.status.textContent = '正在解压更新包…';
      setProgress(100, d.message || '正在解压更新包…');
    } else if (stage === 'installing') {
      if (el.status) el.status.textContent = '正在安装更新，软件即将自动重启…';
      setProgress(100, d.message || '正在安装并重启软件…');
    } else if (d.message) {
      setProgress(pct, d.message);
    }
  }

  function onDesktopUpdateMessage(event) {
    var d = event && event.data;
    if (d == null) return;
    if (typeof d === 'string') {
      if (d.charAt(0) !== '{') return;
      try { d = JSON.parse(d); } catch (e) { return; }
    }
    if (!d || typeof d !== 'object' || typeof d.kind !== 'string') return;
    if (d.kind === 'update-result') handleDesktopUpdateResult(d);
    else if (d.kind === 'update-progress') handleDesktopUpdateProgress(d);
  }

  function buildModal(inline) {
    var tabs = TABS.map(function (t, i) {
      return '<button type="button" class="settings-tab' + (i === 0 ? ' is-active' : '') + '" role="tab" id="settingsTab-' + t[0] + '" aria-controls="settingsPane-' + t[0] + '" aria-selected="' + (i === 0 ? 'true' : 'false') + '" tabindex="' + (i === 0 ? '0' : '-1') + '" data-settings-tab="' + t[0] + '"><span class="settings-tab-ico" data-ui-icon="' + ICONS[t[0]] + '" aria-hidden="true"></span><span>' + t[1] + '</span></button>';
    }).join('\n');
    var panes = [
      pane('appearance', appearanceHtml(), true),
      pane('general', generalHtml(), false),
      pane('assistant', assistantHtml(), false),
      pane('voice', voicePaneHtml(inline), false),
      pane('about', aboutHtml(), false)
    ].join('\n');
    var closeId = inline ? 'voiceLabClose' : 'settingsClose';
    return '<div class="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settingsTitle">\n' +
      '  <header class="settings-head"><div><div class="settings-eyebrow">SETTINGS · LOL Coach</div><h2 id="settingsTitle">设置</h2></div><button class="settings-close" type="button" id="' + closeId + '" aria-label="关闭设置" title="关闭设置" data-ui-icon="close"></button></header>\n' +
      '  <div class="settings-layout">\n' +
      '    <nav class="settings-tabs" role="tablist" aria-label="设置分类">\n' + tabs + '\n    </nav>\n' +
      '    <div class="settings-body">\n' + panes + '\n    </div>\n' +
      '  </div>\n' +
      '</div>';
  }

  function flash(text) {
    var modal = state.modal;
    if (!modal) return;
    var el = modal.querySelector('.settings-toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'settings-toast';
      el.setAttribute('role', 'status');
      modal.appendChild(el);
    }
    el.textContent = text;
    el.classList.add('is-on');
    clearTimeout(flash._t);
    flash._t = setTimeout(function () { el.classList.remove('is-on'); }, 1800);
  }

  function hideResetConfirm() {
    state.resetPending = false;
    var box = state.modal && state.modal.querySelector('#resetConfirm');
    if (box) box.hidden = true;
  }

  function selectTab(key) {
    if (!TABS.some(function (t) { return t[0] === key; })) key = 'appearance';
    state.tab = key;
    hideResetConfirm();
    var root = state.modal;
    if (!root) return;
    var tabs = root.querySelectorAll('[data-settings-tab]');
    for (var i = 0; i < tabs.length; i++) {
      var on = tabs[i].getAttribute('data-settings-tab') === key;
      tabs[i].classList.toggle('is-active', on);
      tabs[i].setAttribute('aria-selected', on ? 'true' : 'false');
      tabs[i].setAttribute('tabindex', on ? '0' : '-1');
    }
    var panes = root.querySelectorAll('[data-settings-pane]');
    for (var j = 0; j < panes.length; j++) {
      var active = panes[j].getAttribute('data-settings-pane') === key;
      panes[j].classList.toggle('is-active', active);
      if (active) panes[j].removeAttribute('hidden'); else panes[j].setAttribute('hidden', '');
    }
    var body = root.querySelector('.settings-body');
    if (body) body.scrollTop = 0;
    try { window.dispatchEvent(new CustomEvent('livecoach:settings-tab', { detail: { tab: key } })); } catch (e) {}
  }

  function syncControls() {
    var root = state.modal;
    if (!root) return;
    var theme = S.getTheme();
    var radios = root.querySelectorAll('input[name="themePref"]');
    for (var i = 0; i < radios.length; i++) radios[i].checked = radios[i].value === theme;
    var tray = root.querySelector('#setCloseToTray');
    if (tray) tray.checked = S.getCloseToTray();
    var vc = root.querySelector('#setVoiceEnabled');
    if (vc) vc.checked = S.getVoiceEnabled();
    var range = root.querySelector('#voiceVolumeRange');
    if (range && document.activeElement !== range) range.value = String(S.getVolume());
    var out = root.querySelector('#voiceVolumeOut');
    if (out) out.textContent = S.getVolume() + '%';
    var st = root.querySelector('#settingsThemeState');
    if (st) st.innerHTML = '当前显示：<b>' + (S.resolvedTheme() === 'dark' ? '深色' : '浅色') + '</b>';
    var vn = root.querySelector('#settingsVoiceName');
    if (vn) {
      try {
        var stateData = window.serverState;
        var voice = stateData && stateData.voice;
        var list = Array.isArray(voice && voice.voices) ? voice.voices : [];
        var active = list.find(function (v) { return v && v.active; });
        vn.textContent = active ? (active.name || '本机离线语音包') : (voice && voice.ready ? '未选择语音包' : '读取中…');
      } catch (e) {}
    }
    ensureTrayConfirmBox(root);
  }

  function ensureTrayConfirmBox(root) {
    if (root.querySelector('#trayConfirmRow')) return;
    var tray = root.querySelector('#setCloseToTray');
    if (!tray) return;
    var wrap = tray.closest('.settings-row');
    if (!wrap) return;
    var row = document.createElement('div');
    row.className = 'settings-confirm tray-confirm-row';
    row.id = 'trayConfirmRow';
    row.hidden = true;
    row.innerHTML = '<p>关闭或取消托盘后，之后点击关闭会直接退出并停止本机服务。</p><div class="settings-confirm-actions"><button type="button" class="btn settings-danger-btn" id="trayConfirmYes" data-ui-icon="check">确认关闭托盘</button><button type="button" class="btn ghost" id="trayConfirmNo" data-ui-icon="close">取消</button></div>';
    wrap.insertAdjacentElement('afterend', row);
    row.querySelector('#trayConfirmYes').addEventListener('click', function () {
      row.hidden = true;
      var cb = root.querySelector('#setCloseToTray');
      S.setCloseToTray(false);
      if (cb) cb.checked = false;
      flash('关闭窗口时将直接退出');
    });
    row.querySelector('#trayConfirmNo').addEventListener('click', function () {
      row.hidden = true;
      tray.checked = true;
    });
  }

  function onTrayToggle(checked, root) {
    var box = root.querySelector('#trayConfirmRow');
    if (checked) {
      if (box) box.hidden = true;
      S.setCloseToTray(true);
      flash('关闭时将最小化到系统托盘');
      return;
    }
    // 从开改为关：先不写入设置，弹窗内二次确认；取消则保持开启。
    var cb = root.querySelector('#setCloseToTray');
    if (cb) cb.checked = true;
    if (!S.getCloseToTray()) { S.setCloseToTray(false); if (cb) cb.checked = false; return; }
    if (box) box.hidden = false;
  }

  function bindControls(root) {
    root.addEventListener('click', function (e) {
      var tab = e.target && e.target.closest ? e.target.closest('[data-settings-tab]') : null;
      if (tab) selectTab(tab.getAttribute('data-settings-tab'));
    });
    var tablist = root.querySelector('.settings-tabs');
    if (tablist) {
      tablist.addEventListener('keydown', function (e) {
        var k = e.key;
        if (k !== 'ArrowDown' && k !== 'ArrowUp' && k !== 'ArrowLeft' && k !== 'ArrowRight') return;
        var list = Array.prototype.slice.call(tablist.querySelectorAll('[data-settings-tab]'));
        var idx = list.indexOf(document.activeElement);
        if (idx < 0) return;
        e.preventDefault();
        var dir = (k === 'ArrowDown' || k === 'ArrowRight') ? 1 : -1;
        var next = list[(idx + dir + list.length) % list.length];
        next.focus();
        next.click();
      });
    }
    var radios = root.querySelectorAll('input[name="themePref"]');
    for (var r = 0; r < radios.length; r++) {
      (function (radio) {
        radio.addEventListener('change', function () { if (radio.checked) S.setTheme(radio.value); });
      })(radios[r]);
    }
    var tray = root.querySelector('#setCloseToTray');
    if (tray) tray.addEventListener('change', function () { onTrayToggle(!!tray.checked, root); });
    var vc = root.querySelector('#setVoiceEnabled');
    if (vc) vc.addEventListener('change', function () { S.setVoiceEnabled(!!vc.checked); flash(vc.checked ? '语音提醒已开启' : '语音提醒已关闭'); });
    var reset = root.querySelector('#settingsResetBtn');
    if (reset) reset.addEventListener('click', function () {
      var box = root.querySelector('#resetConfirm');
      if (!box) return;
      state.resetPending = true;
      box.hidden = false;
      var yes = box.querySelector('#resetConfirmYes');
      if (yes) { try { yes.focus(); } catch (e) {} }
    });
    var no = root.querySelector('#resetConfirmNo');
    if (no) no.addEventListener('click', hideResetConfirm);
    var yes = root.querySelector('#resetConfirmYes');
    if (yes) yes.addEventListener('click', function () {
      S.resetDefaults();
      hideResetConfirm();
      syncControls();
      flash('已恢复默认设置');
    });
    var range = root.querySelector('#voiceVolumeRange');
    if (range) range.addEventListener('input', function () { S.setVolume(range.value); var out = root.querySelector('#voiceVolumeOut'); if (out) out.textContent = S.getVolume() + '%'; });
    var checkUpdate = root.querySelector('#settingsCheckUpdateBtn');
    if (checkUpdate) checkUpdate.addEventListener('click', runUpdateCheck);
  }

  function openSettings(tab) {
    hideResetConfirm();
    var trayRow = state.modal && state.modal.querySelector('#trayConfirmRow');
    if (trayRow) trayRow.hidden = true;
    state.lastFocus = document.activeElement;
    if (state.inline) {
      var openBtn = document.getElementById('voiceLabBtn');
      if (openBtn) openBtn.click();
      document.body.classList.add('settings-open');
      syncControls();
      selectTab(tab || state.tab || 'appearance');
      return;
    }
    if (!state.backdrop) return;
    syncControls();
    state.backdrop.hidden = false;
    document.body.classList.add('settings-open');
    selectTab(tab || state.tab || 'appearance');
    var close = state.backdrop.querySelector('#settingsClose');
    if (close) { try { close.focus(); } catch (e) {} }
  }

  function closeSettings() {
    hideResetConfirm();
    document.body.classList.remove('settings-open');
    if (state.inline) {
      var btn = document.getElementById('voiceLabClose');
      if (btn) btn.click();
      var openBtn = document.getElementById('voiceLabBtn');
      if (openBtn) { try { openBtn.focus(); } catch (e) {} }
      return;
    }
    if (!state.backdrop) return;
    state.backdrop.hidden = true;
    var open = document.getElementById('settingsOpenBtn');
    if (open) { try { open.focus(); } catch (e) {} }
  }

  function mountInlineVoiceLibrary(root) {
    var mount = root.querySelector('#settingsVoiceMount');
    var tpl = document.getElementById('voiceLabTemplate');
    if (!mount || !tpl) return;
    // 旧静态语音库结构保留在 <template> 中以兼容静态断言；这里只把功能节点移入「语音设置」页签，标题/说明用新弹窗的简洁文案。
    var frag = tpl.content || tpl;
    function take(id) { return frag.querySelector('#' + id); }
    var bar = document.createElement('div');
    bar.className = 'voice-import-row settings-voice-toolbar';
    var hintSrc = frag.querySelector('.voice-import-hint');
    var hint = document.createElement('span');
    hint.className = 'voice-import-hint';
    hint.textContent = hintSrc ? hintSrc.textContent : '把语音包文件夹（manifest.json 与音频在同一层）压成 .zip 后导入；单次最大 128 MB。';
    var playAll = take('voiceLabPlayAll');
    var importBtn = take('voiceImportBtn');
    var zipInput = take('voiceImportInput');
    var lineInput = take('voiceLineAudioInput');
    var now = take('voiceLabNow');
    var list = take('voiceLabList');
    var foot = take('voiceLabFoot');
    if (importBtn) bar.appendChild(importBtn);
    if (playAll) bar.appendChild(playAll);
    if (zipInput) bar.appendChild(zipInput);
    if (lineInput) bar.appendChild(lineInput);
    mount.appendChild(bar);
    mount.appendChild(hint);
    if (now) { now.className = 'voice-lab-now'; mount.appendChild(now); }
    if (list) { list.className = 'voice-lab-list'; mount.appendChild(list); }
    if (foot) { foot.className = 'voice-lab-foot'; mount.appendChild(foot); }
  }

  function init() {
    var inlineBackdrop = document.getElementById('voiceLabBackdrop');
    state.inline = !!inlineBackdrop;
    if (state.inline) {
      inlineBackdrop.innerHTML = buildModal(true);
      state.backdrop = inlineBackdrop;
      state.modal = inlineBackdrop.querySelector('.settings-modal');
      // 把旧静态语音库节点搬进语音页签；外层的隐藏/显示、试听与列表渲染仍由 app.mjs 负责。
      mountInlineVoiceLibrary(state.modal);
      var oldHeader = state.modal.querySelector('.settings-voice-head');
      if (oldHeader) oldHeader.remove();
      var sliderDup = state.modal.querySelectorAll('#voiceVolumeRange');
      // 保序：仅保留语音页签内第一个滑杆（voicePaneHtml 中已包含）。
      for (var d = 1; d < sliderDup.length; d++) sliderDup[d].remove();
    } else {
      var headerTarget = document.querySelector('.top-actions') || document.querySelector('.cc-top-right');
      if (!headerTarget) return;
      var existingBtn = document.getElementById('appSettingsBtn') || document.getElementById('settingsOpenBtn');
      if (existingBtn) {
        // 页面自带的「⚙ 设置」入口（appSettingsBtn）直接复用，不再重复注入第二个按钮。
        existingBtn.id = 'settingsOpenBtn';
        if (!existingBtn.__lcSettingsBound) {
          existingBtn.__lcSettingsBound = true;
          existingBtn.addEventListener('click', function () { openSettings(); });
        }
      } else {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn ghost settings-open-btn';
        btn.id = 'settingsOpenBtn';
        btn.setAttribute('aria-label', '打开设置');
        btn.title = '设置：外观、常规、对局助手、语音、关于';
        btn.innerHTML = '<span class="settings-gear" data-ui-icon="settings" aria-hidden="true"></span> 设置';
        headerTarget.appendChild(btn);
        btn.addEventListener('click', function () { openSettings(); });
      }
      document.body.insertAdjacentHTML('beforeend', '<div class="settings-backdrop" id="settingsBackdrop" hidden>\n' + buildModal(false) + '\n</div>');
      state.backdrop = document.getElementById('settingsBackdrop');
      state.modal = state.backdrop.querySelector('.settings-modal');
    }
    bindControls(state.modal);
    var updateBridge = desktopUpdateBridge();
    if (updateBridge) { try { updateBridge.addEventListener('message', onDesktopUpdateMessage); } catch (e) {} }
    syncControls();
    S.onChange(function () { syncControls(); });
    var close = state.modal.querySelector('#settingsClose');
    if (close) close.addEventListener('click', closeSettings);
    if (state.inline) {
      var inlineClose = state.modal.querySelector('#voiceLabClose');
      if (inlineClose) inlineClose.addEventListener('click', function () {
        document.body.classList.remove('settings-open');
        var openBtn = document.getElementById('voiceLabBtn');
        if (openBtn) { try { openBtn.focus(); } catch (e) {} }
      });
    }
    state.backdrop.addEventListener('click', function (e) { if (e.target === state.backdrop) closeSettings(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && state.backdrop && !state.backdrop.hidden) {
        if (state.resetPending) { hideResetConfirm(); return; }
        closeSettings();
      }
    });
    try {
      var params = new URLSearchParams(location.search);
      var want = params.get('settings');
      if (want) {
        setTimeout(function () {
          if (want === 'floating') { location.replace('/lol-assistant.html#laFloatSettings'); return; }
          if (want === 'voice') openSettings('voice');
          else if (TABS.some(function (t) { return t[0] === want; })) openSettings(want);
        }, state.inline ? 450 : 0);
      }
    } catch (e) {}
  }

  window.LiveCoachSettingsUI = {
    open: openSettings,
    close: closeSettings,
    selectTab: selectTab,
    sync: syncControls,
    get tab() { return state.tab; },
    get resetPending() { return state.resetPending; }
  };

  if (document.readyState === 'loading') {
    // 首页在 body 末尾同步加载本脚本（此时旧语音库模板已在 DOM 中），立即初始化，保证 app.mjs 随后能绑定到已搬入的真实节点；子页面仍等 DOMContentLoaded。
    if (document.getElementById('voiceLabTemplate')) init();
    else document.addEventListener('DOMContentLoaded', init);
  } else init();
})();
