/* settings-ui.js — 统一设置弹窗（外观 / 常规 / 对局助手 / 语音 / 关于）
   - 首页（#voiceLabBackdrop）与其余主页面共用同一套弹窗结构与交互；首页语音页签直接内嵌语音库（从 #voiceLabTemplate 克隆，保留原 ID 供 app.mjs 使用）。
   - 其余主页面自动在顶栏注入「设置」按钮与弹窗；语音库在首页管理，子页面提供跳转。
   - 「局内浮窗设置」已迁到顶部「04 局内浮窗设置」页（/clean/index.html 的 #laFloatSettings，由 floating-settings.js 驱动）；旧链接 ?settings=floating 会跳转到那里。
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
  var APP_VERSION = '3.3.1';
  var state = { tab: 'appearance', backdrop: null, modal: null, inline: false, resetPending: false, lastFocus: null, update: { phase: 'idle', checking: false, cancelling: false, autoCheck: true, ignoredVersion: '', lastCheckAt: '', currentVersion: APP_VERSION, available: null, ready: null, laterAck: false, manualShown: false, error: '', errorPrefix: '', received: 0, total: 0, percent: -1, saveName: '', startAt: 0, dismissedVersion: '' } };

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
    '<div class="settings-row settings-row-info"><span class="settings-row-text"><b>屏幕识读</b><small>屏幕识读需在「实战指挥」页手动开启并选择要共享的画面；教练只读取你主动共享的屏幕文字，不读内存、不读战争迷雾。「局内悬浮层」总开关、逐块开关与独立浮窗入口已移到顶部「局内浮窗设置」页。</small></span></div>'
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

  function escHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function stripV(v) { return String(v == null ? '' : v).replace(/^v/i, '').trim(); }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function infoVersion(info) { return stripV(info && (info.latestVersion || info.version)); }
  function isIgnoredVersion(v) {
    var ig = stripV(state.update.ignoredVersion);
    return !!v && !!ig && stripV(v) === ig;
  }
  function formatLastCheck(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    var diff = Math.round((today - day) / 86400000);
    var hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    if (diff === 0) return '今天 ' + hm;
    if (diff === 1) return '昨天 ' + hm;
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function aboutHtml() {
    var idle = DESKTOP_UPDATE
      ? '当前版本 v' + APP_VERSION + ' · 联网检查 GitHub 最新版本，可一键下载并更新'
      : '当前版本 v' + APP_VERSION + ' · 离线检查本机更新清单，不联网';
    var actions = DESKTOP_UPDATE
      ? [
          '<div class="settings-update-actions" id="settingsUpdateActions">',
          '<button type="button" class="btn ghost settings-update-btn" id="settingsIgnoreBtn" hidden>忽略此版本</button>',
          '<button type="button" class="btn ghost settings-update-btn" id="settingsUpdateLaterBtn" hidden>稍后</button>',
          '<button type="button" class="btn ghost settings-update-btn" id="settingsCheckUpdateBtn" data-ui-icon="refresh">检查更新</button>',
          '<button type="button" class="btn ghost settings-update-btn" id="settingsUpdateCancelBtn" hidden>取消下载</button>',
          '<button type="button" class="btn update-cta settings-update-btn" id="settingsUpdateRestartBtn" data-ui-icon="refresh" hidden>立即重启</button>',
          '<button type="button" class="btn update-cta settings-update-btn" id="settingsUpdateInstallBtn" data-ui-icon="download" hidden>立即更新</button>',
          '</div>'
        ].join('')
      : '<button type="button" class="btn ghost settings-update-btn" id="settingsCheckUpdateBtn" data-ui-icon="refresh">检查更新</button>';
    var autoRow = DESKTOP_UPDATE
      ? [
          '<label class="settings-row settings-autocheck-row" for="settingsAutoCheck">',
          '<span class="settings-row-text"><b>启动时自动检查更新</b><small>打开软件时在后台检查 GitHub 最新版本，每天最多 1 次；只读取版本清单，不上传任何数据。关闭后仍可用「检查更新」手动检查。</small></span>',
          '<input type="checkbox" class="settings-switch" id="settingsAutoCheck" role="switch" aria-label="启动时自动检查更新" checked>',
          '</label>'
        ].join('')
      : '';
    return [
      '<div class="settings-pane-head"><h3>关于我们</h3><p>LOL Coach · 本机只读的 ADC 对局教练</p></div>',
      '<div class="settings-about"><div class="settings-about-mark" data-ui-icon="info" aria-hidden="true"></div><div><b>LOL Coach <span>v' + APP_VERSION + '</span></b><small>只读公开数据 · 数据与语音都在这台电脑上处理</small></div></div>',
      '<div class="settings-row settings-update-row" id="settingsUpdateRow"><span class="settings-row-text"><b>软件更新<span class="new-pill" id="settingsNewPill" hidden>有新版</span></b><small id="settingsUpdateStatus" role="status" aria-live="polite">' + idle + '</small></span>' + actions + '</div>',
      '<div class="settings-update-result" id="settingsUpdateResult" hidden></div>',
      '<div class="settings-update-progress" id="settingsUpdateProgress" hidden><div class="settings-update-bar" id="settingsUpdateBar" role="progressbar" aria-label="更新进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span id="settingsUpdateBarFill"></span></div><div class="progress-size"><span id="settingsUpdateProgressName"></span><small id="settingsUpdateProgressText" aria-live="polite"></small></div><p class="update-note" id="settingsUpdateNote">下载在后台进行，当前版本可以继续使用；下载并校验完成后会提示你重启完成安装。</p></div>',
      autoRow,
      '<p class="settings-about-text">从 BP、对线到复盘，只读取官方接口公开给玩家的本机数据与本机资料；不读内存、不读战争迷雾、不读取真实敌方冷却，不发送游戏指令、不碰键鼠。冷却计时、回线时间与经济参考值都是估算。</p>',
      '<ul class="settings-facts"><li>离线语音包「御姐教练」120 句，可在「语音设置」启用、停用或逐句管理</li><li>版本号 v' + APP_VERSION + '</li><li>设置、复盘与语音文件只保存在这台电脑</li></ul>'
    ].join('\n');
  }

  function updateEls() {
    var root = state.modal;
    if (!root) return null;
    return {
      btn: root.querySelector('#settingsCheckUpdateBtn'),
      ignore: root.querySelector('#settingsIgnoreBtn'),
      cancel: root.querySelector('#settingsUpdateCancelBtn'),
      later: root.querySelector('#settingsUpdateLaterBtn'),
      restart: root.querySelector('#settingsUpdateRestartBtn'),
      pill: root.querySelector('#settingsNewPill'),
      autoCheck: root.querySelector('#settingsAutoCheck'),
      row: root.querySelector('#settingsUpdateRow'),
      status: root.querySelector('#settingsUpdateStatus'),
      result: root.querySelector('#settingsUpdateResult'),
      install: root.querySelector('#settingsUpdateInstallBtn'),
      progress: root.querySelector('#settingsUpdateProgress'),
      bar: root.querySelector('#settingsUpdateBar'),
      fill: root.querySelector('#settingsUpdateBarFill'),
      progressName: root.querySelector('#settingsUpdateProgressName'),
      progressText: root.querySelector('#settingsUpdateProgressText'),
      note: root.querySelector('#settingsUpdateNote')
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

  function hasPendingUpdate() {
    var u = state.update;
    var info = u.available;
    if (!info) return false;
    if (isIgnoredVersion(infoVersion(info))) return false;
    return ['available', 'downloading', 'verifying', 'extracting', 'ready', 'installing', 'error'].indexOf(u.phase) >= 0;
  }

  function bannerVisible() {
    var u = state.update;
    if (!DESKTOP_UPDATE || !hasPendingUpdate()) return false;
    var info = u.available;
    var ver = infoVersion(info);
    if (u.dismissedVersion && stripV(u.dismissedVersion) === ver) return false;
    if (u.phase === 'ready' && u.laterAck) return false;
    if (u.phase === 'installing') return false;
    return true;
  }

  function gearButton() {
    return document.getElementById('voiceLabBtn') || document.getElementById('settingsOpenBtn') || document.getElementById('appSettingsBtn');
  }

  function bannerEls() {
    return {
      box: document.getElementById('updateBanner'),
      version: document.getElementById('updateBannerVersion'),
      sub: document.getElementById('updateBannerSub'),
      primary: document.getElementById('updateBannerInstallBtn'),
      ignore: document.getElementById('updateBannerIgnoreBtn'),
      close: document.getElementById('updateBannerCloseBtn'),
      notes: document.getElementById('updateBannerNotesBtn')
    };
  }

  function renderUpdateBanner() {
    if (!DESKTOP_UPDATE) return;
    var b = bannerEls();
    if (!b.box) return;
    var u = state.update;
    var info = u.available;
    var ver = infoVersion(info);
    var show = bannerVisible();
    b.box.hidden = !show;
    if (!show) {
      if (b.primary) { b.primary.disabled = false; b.primary.textContent = '立即更新'; }
      document.body.classList.remove('has-update-banner');
      return;
    }
    document.body.classList.add('has-update-banner');
    if (b.version) b.version.textContent = 'v' + ver;
    if (b.sub) b.sub.textContent = '当前 v' + (u.currentVersion || APP_VERSION) + ' · 更新包约 ' + (formatBytes(info.size) || '未知大小') + ' · 更新后自动重启';
    if (b.primary) {
      var busy = u.phase === 'downloading' || u.phase === 'verifying' || u.phase === 'extracting';
      var ready = u.phase === 'ready';
      b.primary.textContent = u.phase === 'installing' ? '正在重启…' : busy ? ('更新中…' + (u.phase === 'downloading' && u.percent >= 0 ? ' ' + Math.round(u.percent) + '%' : '')) : ready ? '立即重启' : '立即更新';
      b.primary.disabled = busy || u.phase === 'installing';
    }
    if (b.ignore) b.ignore.hidden = !(u.phase === 'available' || u.phase === 'error');
  }

  function renderUpdateGear() {
    var gear = gearButton();
    if (!gear) return;
    var show = DESKTOP_UPDATE && hasPendingUpdate();
    gear.classList.toggle('has-update-dot', show);
    var dot = gear.querySelector('.settings-gear-dot');
    if (show && !dot) {
      dot = document.createElement('span');
      dot.className = 'settings-gear-dot';
      dot.setAttribute('aria-hidden', 'true');
      gear.appendChild(dot);
    }
    if (dot) dot.hidden = !show;
  }

  function updateStatusHtml(u, info, ver, lastLabel) {
    var cur = u.currentVersion || APP_VERSION;
    var tail = lastLabel ? ' · 上次自动检查：' + escHtml(lastLabel) : '';
    function red(t) { return '<b class="upd-red">' + escHtml(t) + '</b>'; }
    if (u.checking) return '正在检查更新…';
    if (u.phase === 'error') {
      var msg = u.error || '无法连接更新服务器，请检查网络后重试';
      if (msg.indexOf('检查更新失败') !== 0 && msg.indexOf('更新失败') !== 0) msg = (u.errorPrefix || '检查更新失败：') + msg;
      return escHtml(msg);
    }
    if (!info) {
      return '当前版本 v' + escHtml(cur) + (DESKTOP_UPDATE ? ' · 联网检查 GitHub 最新版本，可一键下载并更新' : ' · 离线检查本机更新清单，不联网') + tail;
    }
    if (u.phase === 'ignored') return '已忽略新版本 ' + red('v' + ver) + '（当前 v' + escHtml(cur) + '）' + tail;
    if (u.phase === 'downloading') return '正在下载 ' + red('v' + ver) + ' 更新包… ' + Math.round(u.percent || 0) + '%';
    if (u.phase === 'verifying') return '正在校验 ' + red('v' + ver) + ' 更新包（SHA256）…';
    if (u.phase === 'extracting') return '正在解压 ' + red('v' + ver) + ' 更新包…';
    if (u.phase === 'ready') return u.laterAck ? ('已选择稍后：' + red('v' + ver) + ' 已下载并校验通过，下次启动时自动安装') : ('更新已就绪：' + red('v' + ver) + ' 已下载并校验通过，重启后完成安装');
    if (u.phase === 'installing') return '正在安装更新，软件即将自动重启…';
    if (isIgnoredVersion(ver)) return '发现新版本 ' + red('v' + ver) + '（当前 v' + escHtml(cur) + '）· 此版本已忽略，仍可手动更新' + tail;
    return '发现新版本 ' + red('v' + ver) + '（当前 v' + escHtml(cur) + '）' + tail;
  }

  function updateHeading(info) {
    var t = info && info.title ? String(info.title) : ('LOL Coach v' + infoVersion(info));
    if (!/更新内容|更新包/.test(t)) t += ' 更新内容';
    return t;
  }

  function renderUpdateResult(info) {
    var el = updateEls();
    if (!el || !el.result) return;
    var u = state.update;
    var ver = infoVersion(info);
    var show = !!info && u.phase !== 'checking';
    if (show) {
      if (u.phase === 'ignored') show = false;
      else if (u.phase === 'downloading' || u.phase === 'verifying' || u.phase === 'extracting' || u.phase === 'installing') show = false;
      else if (u.phase === 'available' && isIgnoredVersion(ver) && !u.manualShown) show = false;
    }
    if (!show) { el.result.hidden = true; el.result.innerHTML = ''; return; }
    var notes = Array.isArray(info.notes) ? info.notes : [];
    var sizeText = formatBytes(info.size);
    var dateText = info.publishedAt ? String(info.publishedAt).slice(0, 10) : '';
    var html = '';
    var notesHtml = '';
    if (notes.length) notesHtml = '<ul class="settings-update-notes">' + notes.slice(0, 12).map(function (n) { return '<li>' + escHtml(n) + '</li>'; }).join('') + '</ul>';
    if (!DESKTOP_UPDATE) {
      html += '<div class="settings-update-title">' + escHtml(info.title || ('新版本 v' + ver + ' 已发布')) + '</div>';
      var metaParts = [];
      if (dateText) metaParts.push('发布日期：' + dateText);
      if (sizeText) metaParts.push('安装包大小：' + sizeText);
      if (metaParts.length) html += '<p class="settings-update-meta">' + escHtml(metaParts.join(' · ')) + '</p>';
      html += notesHtml;
      if (info.url && /^https?:\/\//i.test(info.url)) html += '<div class="settings-update-actions"><a class="settings-update-link" href="' + escHtml(info.url) + '" target="_blank" rel="noopener noreferrer" data-ui-icon-end="arrow-right">前往下载新版本</a></div>';
      el.result.innerHTML = html;
      el.result.hidden = false;
      return;
    }
    if (u.phase === 'ready') {
      var rinfo = u.ready || info;
      html += '<div class="settings-update-title">' + escHtml('LOL Coach v' + ver + ' 更新包已准备就绪') + ' <span class="ready-ok">✓ 校验通过</span></div>';
      html += '<p>点击「立即重启」后会自动关闭当前版本、替换程序文件并重新打开 LOL Coach，预计 5–10 秒；你的设置、复盘记录与语音文件都会保留，不会重新下载语音包。</p>';
      html += '<div class="settings-update-progress"><div class="settings-update-bar" role="progressbar" aria-label="更新进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100"><span style="width:100%"></span></div><div class="progress-size"><span>已下载 ' + escHtml(rinfo.fileName || ('LOL-Coach-v' + ver + '-win-x64.zip')) + '</span><span><b>' + escHtml(formatBytes(rinfo.size) || sizeText) + '</b> · 已校验</span></div></div>';
      html += '<div class="settings-update-meta-row"><span>Windows x64 完整包</span><i></i><span>更新日志已包含在安装包中</span><i></i><span>选择「稍后」可继续使用 v' + escHtml(u.currentVersion || APP_VERSION) + '，下次启动时再重启完成更新</span></div>';
      el.result.innerHTML = html;
      el.result.hidden = false;
      return;
    }
    html += '<div class="settings-update-title">' + escHtml(updateHeading(info)) + '</div>';
    html += notesHtml;
    var mp = ['Windows x64 完整包'];
    if (sizeText) mp.push('约 ' + sizeText);
    if (dateText) mp.push('发布于 ' + dateText);
    mp.push('下载完成后自动重启安装');
    html += '<div class="settings-update-meta-row">' + mp.map(function (t) { return '<span>' + escHtml(t) + '</span>'; }).join('<i></i>') + '</div>';
    if (info.pageUrl && /^https?:\/\//i.test(info.pageUrl)) html += '<div class="settings-update-actions"><a class="settings-update-link" href="' + escHtml(info.pageUrl) + '" target="_blank" rel="noopener noreferrer" data-ui-icon-end="arrow-right">查看完整更新日志</a></div>';
    el.result.innerHTML = html;
    el.result.hidden = false;
  }

  function renderUpdateProgressBox(el, u) {
    if (!el || !el.progress) return;
    var phase = u.phase;
    var info = u.available || {};
    var ver = infoVersion(info);
    var show = ['downloading', 'verifying', 'extracting', 'ready'].indexOf(phase) >= 0;
    el.progress.hidden = !show;
    if (!show) {
      if (el.fill) el.fill.style.width = '0%';
      if (el.bar) { el.bar.setAttribute('aria-valuenow', '0'); el.bar.classList.remove('is-indeterminate'); }
      if (el.progressText) el.progressText.textContent = '';
      if (el.progressName) el.progressName.textContent = '';
      return;
    }
    var pct = 0;
    var name = '';
    var textHtml = '';
    var note = '';
    if (phase === 'downloading') {
      pct = (typeof u.percent === 'number' && u.percent >= 0) ? Math.max(0, Math.min(100, Math.round(u.percent))) : -1;
      name = '正在下载 ' + (u.saveName || info.fileName || ('LOL-Coach-v' + ver + '-win-x64.zip'));
      var total = Number(u.total) || Number(info.size) || 0;
      var received = Number(u.received) || 0;
      var parts = ['<b>' + escHtml(formatBytes(received) || '0 B') + '</b>'];
      if (total > 0) parts.push(escHtml(formatBytes(total)));
      var line = parts.join(' / ');
      if (u.startAt && received > 0 && total > received) {
        var elapsed = (Date.now() - u.startAt) / 1000;
        var speed = received / Math.max(0.5, elapsed);
        if (speed > 0 && isFinite(speed)) {
          var remain = Math.max(1, Math.round((total - received) / speed));
          line += ' · 约剩余 ' + remain + ' 秒';
        }
      }
      textHtml = line;
      note = '下载在后台进行，当前版本可以继续使用；下载并校验完成后会提示你重启完成安装。';
    } else if (phase === 'verifying') {
      pct = 100;
      name = '正在校验更新包（SHA256）';
      textHtml = '下载完成，正在校验…';
      note = '校验通过后会自动解压更新包，请稍候。';
    } else if (phase === 'extracting') {
      pct = 100;
      name = '正在解压更新包';
      textHtml = '正在准备新的程序文件…';
      note = '解压完成后会提示你立即重启或稍后。';
    } else if (phase === 'ready') {
      pct = 100;
      var rinfo = u.ready || info;
      name = '已下载 ' + ((rinfo && rinfo.fileName) || u.saveName || ('LOL-Coach-v' + ver + '-win-x64.zip'));
      textHtml = '<b>' + escHtml(formatBytes((rinfo && rinfo.size) || info.size) || '') + '</b> · 已校验';
      note = '';
    }
    if (el.bar) {
      el.bar.setAttribute('aria-valuenow', String(pct >= 0 ? pct : 0));
      el.bar.classList.toggle('is-indeterminate', pct < 0);
    }
    if (el.fill) el.fill.style.width = (pct >= 0 ? pct : 100) + '%';
    if (el.progressName) el.progressName.textContent = name;
    if (el.progressText) el.progressText.innerHTML = textHtml;
    if (el.note) { el.note.hidden = !note; el.note.textContent = note; }
  }

  function renderUpdateAbout() {
    var el = updateEls();
    if (!el || !el.row) return;
    var u = state.update;
    var info = u.available;
    var ver = infoVersion(info);
    var ignored = isIgnoredVersion(ver);
    var phase = u.phase;
    var hasInfo = !!info;
    var showManualIgnored = phase === 'available' && ignored && u.manualShown;
    var active = hasInfo && phase !== 'ignored' && phase !== 'error';
    el.row.classList.remove('is-available', 'is-error');
    if (phase === 'error') el.row.classList.add('is-error');
    else if (active && (!ignored || showManualIgnored)) el.row.classList.add('is-available');
    if (el.pill) {
      el.pill.hidden = !(hasInfo && !ignored && ['available', 'downloading', 'verifying', 'extracting', 'ready', 'error'].indexOf(phase) >= 0);
      el.pill.textContent = phase === 'ready' ? '待重启' : '有新版';
    }
    if (el.status) el.status.innerHTML = updateStatusHtml(u, info, ver, formatLastCheck(u.lastCheckAt));
    if (el.btn) {
      var hideCheck = ['downloading', 'verifying', 'extracting', 'ready', 'installing'].indexOf(phase) >= 0;
      el.btn.hidden = hideCheck;
      el.btn.disabled = !!u.checking;
      el.btn.classList.toggle('is-loading', !!u.checking);
      if (u.checking) el.btn.setAttribute('aria-busy', 'true'); else el.btn.removeAttribute('aria-busy');
      el.btn.textContent = u.checking ? '检查中…' : '检查更新';
    }
    if (el.ignore) {
      el.ignore.hidden = !(hasInfo && !ignored && ['available', 'error'].indexOf(phase) >= 0);
      el.ignore.disabled = !!u.checking;
    }
    if (el.install) {
      var busyInstall = ['downloading', 'verifying', 'extracting'].indexOf(phase) >= 0;
      var canInstall = hasInfo && ['available', 'error'].indexOf(phase) >= 0;
      el.install.hidden = !(busyInstall || canInstall);
      el.install.disabled = busyInstall || !!u.checking;
      el.install.textContent = busyInstall ? '更新中…' : '立即更新';
      el.install.classList.toggle('is-loading', busyInstall);
      if (busyInstall) el.install.setAttribute('aria-busy', 'true'); else el.install.removeAttribute('aria-busy');
    }
    if (el.cancel) {
      el.cancel.hidden = phase !== 'downloading';
      el.cancel.disabled = !!u.cancelling;
      el.cancel.textContent = u.cancelling ? '正在取消…' : '取消下载';
    }
    if (el.later) {
      el.later.hidden = phase !== 'ready';
      el.later.disabled = !!u.cancelling;
    }
    if (el.restart) {
      var showRestart = phase === 'ready' || phase === 'installing';
      el.restart.hidden = !showRestart;
      el.restart.disabled = phase === 'installing';
      el.restart.textContent = phase === 'installing' ? '正在重启…' : '立即重启';
    }
    if (el.autoCheck) el.autoCheck.checked = !!u.autoCheck;
    renderUpdateResult(info);
    renderUpdateProgressBox(el, u);
  }

  function renderUpdateUI() {
    renderUpdateAbout();
    renderUpdateBanner();
    renderUpdateGear();
  }

  function runUpdateCheck() {
    var el = updateEls();
    if (!el || !el.btn || !el.row || !el.status) return;
    var u = state.update;
    if (u.checking) return;
    if (['downloading', 'verifying', 'extracting', 'installing'].indexOf(u.phase) >= 0) return;
    u.checking = true;
    u.error = '';
    u.errorPrefix = '检查更新失败：';
    renderUpdateUI();
    var bridge = desktopUpdateBridge();
    if (bridge) {
      try {
        bridge.postMessage('update-check');
      } catch (e) {
        u.checking = false;
        u.phase = 'error';
        u.error = (e && e.message) || '无法连接桌面更新服务，请稍后重试';
        renderUpdateUI();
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
        u.checking = false;
        u.error = '';
        u.currentVersion = d.currentVersion || u.currentVersion || APP_VERSION;
        if (d.hasUpdate) {
          d.latestVersion = stripV(d.latestVersion);
          u.available = d;
          u.phase = 'available';
          u.manualShown = true;
          u.dismissedVersion = '';
          renderUpdateUI();
          flash('发现新版本 v' + (d.latestVersion || ''));
        } else {
          u.available = null;
          u.ready = null;
          u.phase = 'idle';
          u.manualShown = false;
          renderUpdateUI();
          flash('当前已是最新版本');
        }
      })
      .catch(function (err) {
        u.checking = false;
        u.phase = 'error';
        u.error = (err && err.message) || '无法连接本机服务，请稍后重试';
        u.errorPrefix = '检查更新失败：';
        renderUpdateUI();
      });
  }

  function runUpdateInstall() {
    var el = updateEls();
    var bridge = desktopUpdateBridge();
    if (!bridge) return;
    var u = state.update;
    if (u.checking || u.cancelling) return;
    if (['downloading', 'verifying', 'extracting', 'installing'].indexOf(u.phase) >= 0) return;
    if (!u.available && u.phase !== 'ready') return;
    u.error = '';
    if (u.phase === 'ready') {
      u.phase = 'installing';
      renderUpdateUI();
      try { bridge.postMessage('update-install'); } catch (e) {
        u.phase = 'ready';
        renderUpdateUI();
      }
      return;
    }
    u.phase = 'downloading';
    u.percent = -1;
    u.received = 0;
    u.total = (u.available && Number(u.available.size)) || 0;
    u.saveName = '';
    u.startAt = 0;
    u.cancelling = false;
    renderUpdateUI();
    try {
      bridge.postMessage('update-install');
    } catch (e) {
      u.phase = 'error';
      u.error = (e && e.message) || '无法连接桌面更新服务，请稍后重试';
      u.errorPrefix = '更新失败：';
      renderUpdateUI();
    }
  }

  function runUpdateCancel() {
    var bridge = desktopUpdateBridge();
    var u = state.update;
    if (!bridge || u.phase !== 'downloading') return;
    u.cancelling = true;
    renderUpdateUI();
    try { bridge.postMessage('update-cancel'); } catch (e) { u.cancelling = false; renderUpdateUI(); }
  }

  function runUpdateIgnore() {
    var bridge = desktopUpdateBridge();
    if (!bridge) return;
    var u = state.update;
    if (!u.available) return;
    u.ignoredVersion = infoVersion(u.available);
    u.manualShown = false;
    u.dismissedVersion = '';
    u.phase = 'ignored';
    renderUpdateUI();
    try { bridge.postMessage('update-ignore'); } catch (e) {}
  }

  function runUpdateLater() {
    var bridge = desktopUpdateBridge();
    if (!bridge || state.update.phase !== 'ready') return;
    state.update.laterAck = true;
    renderUpdateUI();
    try { bridge.postMessage('update-later'); } catch (e) {}
  }

  function runUpdateRestart() {
    var bridge = desktopUpdateBridge();
    var u = state.update;
    if (!bridge || u.phase !== 'ready') return;
    u.phase = 'installing';
    renderUpdateUI();
    try { bridge.postMessage('update-restart'); } catch (e) {
      u.phase = 'ready';
      renderUpdateUI();
    }
  }

  function toggleAutoCheck(checked) {
    var bridge = desktopUpdateBridge();
    if (!bridge) return;
    state.update.autoCheck = !!checked;
    renderUpdateUI();
    try { bridge.postMessage('update-auto-check:' + (checked ? '1' : '0')); } catch (e) {}
    flash(checked ? '启动时将自动检查更新' : '已关闭启动时自动检查更新');
  }

  function handleDesktopUpdateResult(d) {
    var u = state.update;
    u.checking = false;
    u.cancelling = false;
    if (!d.ok) {
      u.phase = 'error';
      u.error = d.message || d.error || '无法连接更新服务器，请检查网络后重试';
      u.errorPrefix = '检查更新失败：';
      u.manualShown = false;
      renderUpdateUI();
      return;
    }
    u.error = '';
    u.currentVersion = d.currentVersion || u.currentVersion || APP_VERSION;
    if (d.hasUpdate) {
      var info = d;
      info.latestVersion = stripV(d.latestVersion || d.version);
      u.available = info;
      u.dismissedVersion = '';
      u.manualShown = true;
      if (u.ready && stripV(u.ready.version) === info.latestVersion && !isIgnoredVersion(info.latestVersion)) u.phase = 'ready';
      else u.phase = 'available';
      renderUpdateUI();
      flash('发现新版本 v' + info.latestVersion);
    } else {
      u.available = null;
      u.ready = null;
      u.phase = 'idle';
      u.manualShown = false;
      u.dismissedVersion = '';
      renderUpdateUI();
      flash('当前已是最新版本');
    }
  }

  function handleUpdateState(d) {
    var u = state.update;
    var prevVer = infoVersion(u.available);
    u.autoCheck = d.autoCheck !== false;
    u.ignoredVersion = stripV(d.ignoredVersion);
    u.lastCheckAt = d.lastCheckAt || '';
    u.currentVersion = d.currentVersion || u.currentVersion || APP_VERSION;
    var incoming = d.available || null;
    if (incoming) {
      incoming.latestVersion = stripV(incoming.latestVersion || incoming.version);
      incoming.version = incoming.latestVersion;
    }
    u.available = incoming;
    u.ready = d.ready || null;
    if (u.ready) {
      u.ready.latestVersion = stripV(u.ready.latestVersion || u.ready.version || (incoming && incoming.latestVersion));
      u.ready.version = u.ready.latestVersion;
    }
    u.laterAck = !!d.laterAck;
    if (!incoming) {
      u.phase = 'idle';
      u.manualShown = false;
      u.error = '';
      u.checking = false;
      u.cancelling = false;
    } else {
      var ver = infoVersion(incoming);
      var ignored = isIgnoredVersion(ver);
      if (u.ready && (ignored || stripV(u.ready.version) !== ver)) u.ready = null;
      if (['downloading', 'verifying', 'extracting', 'installing'].indexOf(u.phase) >= 0) {
        // 更新流程进行中，保持本地阶段
      } else if (u.ready) {
        u.phase = 'ready';
      } else if (ignored) {
        if (u.manualShown && prevVer === ver) u.phase = 'available';
        else { u.phase = 'ignored'; u.manualShown = false; }
      } else {
        u.phase = 'available';
      }
    }
    if (u.available && !u.available.size) u.available.size = Number(u.available.size) || 0;
    renderUpdateUI();
  }

  function handleDesktopUpdateProgress(d) {
    var u = state.update;
    var stage = String(d.stage || '');
    if (stage === 'error') {
      u.phase = 'error';
      u.checking = false;
      u.cancelling = false;
      u.error = d.message || '请稍后重试';
      u.errorPrefix = '更新失败：';
      renderUpdateUI();
      flash('更新失败');
      return;
    }
    if (stage === 'cancelled') {
      u.phase = u.available ? 'available' : 'idle';
      u.cancelling = false;
      u.checking = false;
      u.error = '';
      u.received = 0;
      u.total = 0;
      u.percent = 0;
      u.startAt = 0;
      renderUpdateUI();
      return;
    }
    if (stage === 'checking') {
      u.checking = true;
      u.error = '';
      renderUpdateUI();
      return;
    }
    if (stage === 'ready') {
      u.phase = 'ready';
      u.checking = false;
      u.cancelling = false;
      u.error = '';
      if (!u.ready && u.available) u.ready = u.available;
      renderUpdateUI();
      return;
    }
    if (stage === 'later') {
      u.phase = 'ready';
      u.laterAck = true;
      u.cancelling = false;
      renderUpdateUI();
      flash('已选择稍后，下次启动时自动安装');
      return;
    }
    if (stage === 'downloading') {
      u.phase = 'downloading';
      u.checking = false;
      u.cancelling = false;
      u.error = '';
      if (typeof d.percent === 'number') u.percent = d.percent;
      if (typeof d.received === 'number') u.received = d.received;
      if (typeof d.total === 'number' && d.total > 0) u.total = d.total;
      if (d.fileName || d.saveName) u.saveName = d.fileName || d.saveName;
      if (!u.startAt) u.startAt = Date.now();
      renderUpdateUI();
      return;
    }
    if (['verifying', 'extracting'].indexOf(stage) >= 0) {
      u.phase = stage;
      u.checking = false;
      u.cancelling = false;
      u.percent = 100;
      renderUpdateUI();
      return;
    }
    if (stage === 'installing') {
      u.phase = 'installing';
      renderUpdateUI();
      return;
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
    if (d.kind === 'update-state') handleUpdateState(d);
    else if (d.kind === 'update-result') handleDesktopUpdateResult(d);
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

  function bindUpdateBanner() {
    var bannerInstall = document.getElementById('updateBannerInstallBtn');
    if (bannerInstall) bannerInstall.addEventListener('click', runUpdateInstall);
    var bannerIgnore = document.getElementById('updateBannerIgnoreBtn');
    if (bannerIgnore) bannerIgnore.addEventListener('click', runUpdateIgnore);
    var bannerNotes = document.getElementById('updateBannerNotesBtn');
    if (bannerNotes) bannerNotes.addEventListener('click', function () { openSettings('about'); });
    var bannerClose = document.getElementById('updateBannerCloseBtn');
    if (bannerClose) bannerClose.addEventListener('click', function () {
      var u = state.update;
      var ver = infoVersion(u.available);
      if (ver) u.dismissedVersion = ver;
      renderUpdateBanner();
      renderUpdateGear();
    });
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
    var ignoreUpdate = root.querySelector('#settingsIgnoreBtn');
    if (ignoreUpdate) ignoreUpdate.addEventListener('click', runUpdateIgnore);
    var cancelUpdate = root.querySelector('#settingsUpdateCancelBtn');
    if (cancelUpdate) cancelUpdate.addEventListener('click', runUpdateCancel);
    var laterUpdate = root.querySelector('#settingsUpdateLaterBtn');
    if (laterUpdate) laterUpdate.addEventListener('click', runUpdateLater);
    var restartUpdate = root.querySelector('#settingsUpdateRestartBtn');
    if (restartUpdate) restartUpdate.addEventListener('click', runUpdateRestart);
    var installUpdate = root.querySelector('#settingsUpdateInstallBtn');
    if (installUpdate) installUpdate.addEventListener('click', runUpdateInstall);
    var autoCheck = root.querySelector('#settingsAutoCheck');
    if (autoCheck) autoCheck.addEventListener('change', function () { toggleAutoCheck(!!autoCheck.checked); });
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
    bindUpdateBanner();
    renderUpdateUI();
    if (updateBridge) { try { updateBridge.postMessage('update-query'); } catch (e) {} }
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
          if (want === 'floating') { location.replace('/clean/index.html#laFloatSettings'); return; }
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
    get resetPending() { return state.resetPending; },
    get update() { return state.update; }
  };

  if (document.readyState === 'loading') {
    // 首页在 body 末尾同步加载本脚本（此时旧语音库模板已在 DOM 中），立即初始化，保证 app.mjs 随后能绑定到已搬入的真实节点；子页面仍等 DOMContentLoaded。
    if (document.getElementById('voiceLabTemplate')) init();
    else document.addEventListener('DOMContentLoaded', init);
  } else init();
})();
