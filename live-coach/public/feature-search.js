/* LOL Coach · 顶栏全局功能搜索
 * 在设置按钮旁注入搜索框，搜索并直达软件内所有可见功能：
 *   - 页面导航：主页 / LOL 助手 / VOD 复盘台 / 局内浮窗设置
 *   - 设置页签与每一个设置项（打开设置弹窗并高亮定位）
 *   - 语音包导入、试听与语音库管理
 *   - LOL 助手（状态查看、LOL 悬浮窗、只最小化游戏窗口）
 *   - VOD 复盘台（录像与截图 / 逐局记录 / 统计与趋势 / 方法与提示词）
 *   - BP 实时教练浮窗、LOL 助手悬浮窗等独立浮窗入口
 * 跨页跳转使用 ?fs=<功能id>，目标页加载后由本脚本定位/打开对应功能。
 * 只读 DOM 与既有公开接口（window.LiveCoachSettingsUI / window.LOLIcons），不改动原有页面逻辑。
 */
(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  if (params.get('bpwin') === '1') return; // BP 独立浮窗不注入搜索框

  var PATH = location.pathname;
  function computePage() {
    var p = location.pathname;
    return /lol-assistant\.html$/.test(p) ? 'assistant' : (/lol-vod\.html$/.test(p) ? 'vod' : (/clean\/index\.html$/.test(p) ? 'float' : 'home'));
  }
  var PAGE = computePage();

  // 方案 E 保活切页：主窗 01～04 之间优先走 PageTransitions 无重载方向切换，浏览器/异常环境回退原生跳转
  function navigateSpa(href) {
    try {
      if (window.PageTransitions && typeof window.PageTransitions.canHandle === 'function' && window.PageTransitions.canHandle(href)) {
        window.PageTransitions.navigate(href, { history: 'push' });
        return true;
      }
    } catch (e) { /* 回退原生跳转 */ }
    return false;
  }

  var GROUP_ORDER = ['页面导航', '设置', '浮窗与悬浮层', '语音', 'LOL 助手', 'VOD 复盘台'];
  var FEATURES = [];
  var byId = Object.create(null);
  var dupGuard = Object.create(null);

  function bridge() {
    try { return (window.chrome && window.chrome.webview) ? window.chrome.webview : null; } catch (e) { return null; }
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function iconSvg(name) {
    try {
      if (window.LOLIcons && typeof window.LOLIcons.svg === 'function') {
        var svg = window.LOLIcons.svg(name);
        if (svg) return svg;
      }
    } catch (e) { /* 图标不可用时降级为文字 */ }
    return '';
  }

  function add(id, group, title, desc, icon, kw, tag, run) {
    if (dupGuard[id]) { try { console.warn('[feature-search] duplicate feature id: ' + id); } catch (e) {} return; }
    dupGuard[id] = true;
    var feature = { id: id, group: group, title: title, desc: desc, icon: icon, kw: kw || '', tag: tag || '', run: run };
    FEATURES.push(feature);
    byId[id] = feature;
  }

  /* ------------------------------------------------------------------ 反馈与定位 */

  var toastTimer = null;
  function fsToast(msg) {
    var el = document.getElementById('fsToast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'fsToast';
      el.className = 'fs-toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-show'); }, 3200);
  }

  function waitFor(getter, timeout, cb) {
    var start = Date.now();
    (function tick() {
      var value = null;
      try { value = getter(); } catch (e) { value = null; }
      if (value) { cb(value); return; }
      if (Date.now() - start >= timeout) { cb(null); return; }
      setTimeout(tick, 60);
    })();
  }

  var hitTimer = null;
  var HIT_SELECTOR = '.settings-row, .settings-slider-row, .theme-option, .theme-options, .settings-about, .settings-pane-head, .settings-voice-toolbar, .voice-lab-embed, .cc-card, .lovod-two-col, .cc-page-head';

  function spotlightEl(el, rowSelector, holdMs) {
    if (!el) return;
    var box = el;
    if (rowSelector && el.closest) {
      var found = el.closest(rowSelector);
      if (found) box = found;
    }
    try { box.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { try { box.scrollIntoView(); } catch (e2) {} }
    var old = document.querySelectorAll('.fs-hit');
    for (var i = 0; i < old.length; i++) old[i].classList.remove('fs-hit');
    // 强制重排，让连续定位时脉冲动画能重新触发
    void box.offsetWidth;
    box.classList.add('fs-hit');
    clearTimeout(hitTimer);
    hitTimer = setTimeout(function () { box.classList.remove('fs-hit'); }, holdMs || 2800);
  }

  function spotlight(selector, opts) {
    opts = opts || {};
    waitFor(function () { return document.querySelector(selector); }, opts.timeout || 2200, function (el) {
      if (!el) { fsToast('未找到该功能，页面可能尚未加载完成'); return; }
      if (opts.click) { try { el.click(); } catch (e) {} }
      if (opts.highlight !== false) spotlightEl(el, opts.row, opts.hold || 2800);
    });
  }

  /* ------------------------------------------------------------------ 设置弹窗 */

  function visibleSettingsModal() {
    var ids = ['voiceLabBackdrop', 'settingsBackdrop'];
    for (var i = 0; i < ids.length; i++) {
      var backdrop = document.getElementById(ids[i]);
      if (!backdrop || backdrop.hidden) continue;
      var modal = backdrop.querySelector('.settings-modal');
      if (modal) return modal;
    }
    return null;
  }

  function settingsOpen(tab, opts) {
    opts = opts || {};
    return function () {
      var ui = window.LiveCoachSettingsUI;
      if (!ui || typeof ui.open !== 'function') {
        location.href = '/?settings=' + encodeURIComponent(tab || 'appearance');
        return;
      }
      ui.open(tab || 'appearance');
      waitFor(function () {
        var modal = visibleSettingsModal();
        if (!modal) return null;
        var pane = modal.querySelector('[data-settings-pane="' + (tab || 'appearance') + '"]');
        if (!pane || pane.hidden) return null;
        return { modal: modal, pane: pane };
      }, 2200, function (ctx) {
        if (!ctx) { fsToast('设置窗口没有打开，请检查页面脚本'); return; }
        if (opts.click) {
          var btn = ctx.pane.querySelector(opts.click) || ctx.modal.querySelector(opts.click);
          if (!btn) { fsToast('未找到该设置项'); return; }
          try { btn.click(); } catch (e) {}
          spotlightEl(btn, HIT_SELECTOR, 2800);
          return;
        }
        var el = null;
        var sels = opts.targets || [];
        for (var i = 0; i < sels.length; i++) {
          el = ctx.pane.querySelector(sels[i]) || ctx.modal.querySelector(sels[i]);
          if (el) break;
        }
        if (el) spotlightEl(el, HIT_SELECTOR, 2800);
        else spotlightEl(ctx.pane.querySelector('.settings-pane-head') || ctx.pane, '.settings-pane-head', 2800);
      });
    };
  }

  /* ------------------------------------------------------------------ 页面内动作包装 */

  function onHome(fn) {
    return function (f) {
      if (PAGE !== 'home') { if (!navigateSpa('/?fs=' + encodeURIComponent(f.id))) location.href = '/?fs=' + encodeURIComponent(f.id); return; }
      fn(f);
    };
  }

  function activateTab(owner, tab) {
    var attr = owner === 'assistant' ? 'data-lola-tab' : 'data-lovod-tab';
    var btn = document.querySelector('[' + attr + '="' + tab + '"]');
    if (btn && !btn.classList.contains('is-active')) {
      try { btn.click(); } catch (e) {}
    }
  }

  function onAssistant(tab, fn) {
    return function (f) {
      if (PAGE !== 'assistant') {
        if (!navigateSpa('/lol-assistant.html?fs=' + encodeURIComponent(f.id) + (tab ? '#' + tab : ''))) location.href = '/lol-assistant.html?fs=' + encodeURIComponent(f.id) + (tab ? '#' + tab : '');
        return;
      }
      if (tab) activateTab('assistant', tab);
      fn(f);
    };
  }

  // 局内浮窗设置已迁到顶部「04 局内浮窗设置」页（/clean/index.html 的 #laFloatSettings）：跨页深链过去后高亮对应行
  function onFloat(fn) {
    return function (f) {
      if (PAGE !== 'float') {
        if (!navigateSpa('/clean/index.html?fs=' + encodeURIComponent(f.id))) location.href = '/clean/index.html?fs=' + encodeURIComponent(f.id);
        return;
      }
      fn(f);
    };
  }

  function assistantFloat(selector) {
    return onFloat(function () {
      var panel = document.getElementById('laFloatSettings');
      if (!panel) { fsToast('未找到局内浮窗设置'); return; }
      var el = selector ? (panel.querySelector(selector) || document.querySelector(selector)) : panel;
      if (!el) { fsToast('未找到该浮窗设置'); return; }
      var row = (el.closest && el.closest('.settings-row')) || el;
      spotlightEl(row, null, 2800);
    });
  }

  // 本区战绩已从纯净助手迁到 LOL 助手页的 #laHistory（子集）：跨页深链后定位到面板或其搜索表单
  function assistantHistory(selector) {
    return onAssistant(null, function () {
      var panel = document.getElementById('laHistory');
      if (!panel) { fsToast('未找到本区战绩'); return; }
      var el = selector ? (panel.querySelector(selector) || document.getElementById(selector)) : panel;
      if (!el) { fsToast('未找到该战绩区域'); return; }
      spotlightEl(el, null, 2800);
    });
  }

  function onVod(tab, fn) {
    return function (f) {
      if (PAGE !== 'vod') {
        if (!navigateSpa('/lol-vod.html?fs=' + encodeURIComponent(f.id) + (tab ? '#' + tab : ''))) location.href = '/lol-vod.html?fs=' + encodeURIComponent(f.id) + (tab ? '#' + tab : '');
        return;
      }
      if (tab) activateTab('vod', tab);
      fn(f);
    };
  }

  function scrollTopSmooth() {
    try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { window.scrollTo(0, 0); }
  }

  function openBpWindow() {
    var br = bridge();
    if (br && typeof br.postMessage === 'function') {
      try { br.postMessage('bp-window-show'); fsToast('已打开 BP 实时教练浮窗'); return; } catch (e) { /* 降级为弹窗 */ }
    }
    var win = null;
    try { win = window.open('/?bpwin=1', 'live-coach-bp', 'popup=yes,width=340,height=720'); } catch (e) { win = null; }
    if (!win) fsToast('浏览器拦截了浮窗，请允许弹窗后重试');
  }

  /* ------------------------------------------------------------------ 功能目录 */

  // 页面导航
  add('page-home', '页面导航', '主页', '等待对局、最近战绩与客户端连接状态', 'home', 'zhuye shouye home zhanji zuijin duiju client', '前往', function () {
    if (PAGE === 'home') scrollTopSmooth();
    else if (!navigateSpa('/?view=live')) location.href = '/?view=live';
  });
  add('page-assistant', '页面导航', 'LOL 助手', '客户端与悬浮窗状态、LOL 悬浮窗和只最小化游戏窗口、本区战绩查询', 'radar', 'lol zhushou assistant fuchuang zhuangtai zhanji', '前往', function () {
    if (PAGE === 'assistant') scrollTopSmooth();
    else if (!navigateSpa('/lol-assistant.html')) location.href = '/lol-assistant.html';
  });
  add('page-vod', '页面导航', 'VOD 复盘台', '录像与截图、逐局记录、统计与趋势、方法与提示词', 'film', 'vod fupan luyin jietu jilu tongji', '前往', function () {
    if (PAGE === 'vod') scrollTopSmooth();
    else if (!navigateSpa('/lol-vod.html')) location.href = '/lol-vod.html';
  });
  add('page-clean', '页面导航', '局内浮窗设置', '管理局内悬浮层、浮层里的五块内容与独立浮窗（BP 实时教练浮窗 / LOL 助手悬浮窗）', 'spark', 'junei fuchuang shezhi chunjing zhushou floating settings', '前往', function () {
    if (PAGE === 'float') scrollTopSmooth();
    else if (!navigateSpa('/clean/index.html')) location.href = '/clean/index.html';
  });

  // 设置 · 外观
  add('settings-appearance', '设置', '外观设置', '切换界面主题：浅色 · 暖白 / 深色 · 玄夜', 'contrast', 'waiguan zhuti theme appearance shezhi', '设置', settingsOpen('appearance', { targets: ['.settings-pane-head'] }));
  add('settings-theme-light', '设置', '浅色主题 · 暖白', '外观主题：暖白底、黑色文字与蓝色强调', 'contrast', 'qianse liangse zhuti theme light warm', '设置', settingsOpen('appearance', { targets: ['input[name="themePref"][value="light"]'] }));
  add('settings-theme-dark', '设置', '深色主题 · 玄夜', '外观主题：纯黑底、透白文字与正红强调', 'contrast', 'shense anse heise zhuti theme dark', '设置', settingsOpen('appearance', { targets: ['input[name="themePref"][value="dark"]'] }));

  // 设置 · 常规
  add('settings-general', '设置', '常规设置', '关闭行为与恢复默认设置', 'sliders', 'changgui general shezhi', '设置', settingsOpen('general', { targets: ['.settings-pane-head'] }));
  add('settings-tray', '设置', '关闭窗口时最小化到系统托盘', '切换关闭主窗口后的行为：留在托盘或直接退出', 'pin', 'tuopan tray guanbi close zuixiaohua shezhi', '设置', settingsOpen('general', { targets: ['#setCloseToTray'] }));
  add('settings-reset', '设置', '恢复默认设置', '重置主题、关闭行为、音量、悬浮层与语音提醒为默认值', 'undo', 'huifu chongzhi moren reset shezhi', '设置', settingsOpen('general', { targets: ['#settingsResetBtn'] }));

  // 设置 · 对局助手
  add('settings-assistant', '设置', '对局助手设置', '语音提醒与屏幕识读说明', 'layers', 'duiju zhushou shezhi assistant', '设置', settingsOpen('assistant', { targets: ['.settings-pane-head'] }));
  add('settings-voice-alert', '设置', '语音提醒', '只播报高优先级提醒（血线、升级、资源刷新、回线、双招计时、敌方新装备）', 'bell', 'yuyin tixing voice alert shezhi', '设置', settingsOpen('assistant', { targets: ['#setVoiceEnabled'] }));
  add('settings-screen', '设置', '屏幕识读说明', '了解屏幕识读的开启方式与隐私边界', 'eye', 'pingmu shidu shibie screen shezhi', '设置', settingsOpen('assistant', { targets: ['#settingsPane-assistant .settings-row-info'] }));

  // 设置 · 浮窗（已迁到顶部「04 局内浮窗设置」页的 #laFloatSettings 面板）
  add('settings-floating', '设置', '浮窗设置', '位于「局内浮窗设置」页：局内悬浮层、五块浮层内容与独立浮窗', 'popout', 'fuchuang futuceng floating chuangkou shezhi', '前往', assistantFloat(null));
  add('settings-overlay', '设置', '局内悬浮层', '局内浮窗设置页：总开关（和游戏窗口同大、点击穿透的透明浮层）', 'layers', 'junei futuceng overlay shezhi', '定位', assistantFloat('#setOverlayEnabled'));
  add('settings-fx-brief', '设置', '重点提醒', '局内浮窗设置 · 浮层内容：血线、升级、资源刷新、回线、双招计时等', 'bell', 'zhongdian tixing brief futuceng', '定位', assistantFloat('#setFxBrief'));
  add('settings-fx-timers', '设置', '对局计时', '局内浮窗设置 · 浮层内容：回线、闪现与关键技能计时', 'activity', 'duiju jishi timers futuceng', '定位', assistantFloat('#setFxTimers'));
  add('settings-fx-alerts', '设置', '装备与真眼提醒', '局内浮窗设置 · 浮层内容：敌方新装备与真眼提醒', 'eye', 'zhuangbei zhenyan tixing alerts futuceng', '定位', assistantFloat('#setFxAlerts'));
  add('settings-fx-shop', '设置', '商店推荐', '局内浮窗设置 · 浮层内容：回城时的商店推荐', 'grid', 'shangdian tuijian shop futuceng', '定位', assistantFloat('#setFxShop'));
  add('settings-fx-economy', '设置', 'Tab 经济估算', '局内浮窗设置 · 浮层内容：按 Tab 查看的经济估算', 'chart', 'jingji gusuan economy tab futuceng', '定位', assistantFloat('#setFxEconomy'));
  add('settings-bp', '设置', 'BP 实时教练浮窗', '局内浮窗设置 · 独立浮窗：打开跟随选人的 BP 实时教练浮窗', 'popout', 'bp xuanren fuchuang floating coach', '定位', assistantFloat('#fxBpRow'));
  add('settings-lol-overlay', '设置', 'LOL 助手悬浮窗', '局内浮窗设置 · 独立浮窗：打开 / 关闭 LOL 助手悬浮窗（仅桌面版）', 'layers', 'lol zhushou xuannchuan fuchuang overlay', '定位', assistantFloat('#fxLolRow'));

  // 设置 · 语音 / 关于
  add('settings-voice', '设置', '语音设置', '语音包、播报音量与语音提醒入口', 'volume', 'yuyin voice shezhi', '设置', settingsOpen('voice', { targets: ['.settings-pane-head'] }));
  add('settings-volume', '设置', '播报音量', '调节语音播报的音量大小', 'volume', 'yinliang bobo voice volume', '设置', settingsOpen('voice', { targets: ['#voiceVolumeRange'] }));
  add('settings-about', '设置', '关于我们', '软件版本与数据说明', 'info', 'guanyu about banben version', '设置', settingsOpen('about', { targets: ['.settings-pane-head'] }));
  add('settings-facts', '设置', '版本与数据说明', '查看软件版本与本机数据存放说明', 'info', 'banben shuju shuoming about version', '设置', settingsOpen('about', { targets: ['.settings-about', '.settings-facts'] }));
  add('settings-update', '设置', '检查更新', '桌面版联网检查 GitHub 最新发布并一键下载更新；浏览器版离线读取本机更新清单', 'refresh', 'jiancha gengxin check update banben about shengji github', '设置', settingsOpen('about', { targets: ['#settingsUpdateRow', '#settingsCheckUpdateBtn'] }));

  // 浮窗与悬浮层
  add('float-bp', '浮窗与悬浮层', '打开 BP 实时教练浮窗', '立即打开跟随选人的 BP 实时教练独立浮窗', 'popout', 'dakai bp xuanren fuchuang floating coach chuangkou', '执行', function () { openBpWindow(); });

  // 语音
  add('voice-import', '语音', '导入语音包', '导入 .zip 离线语音包（单次最大 128 MB）', 'upload', 'daoru yuyinbao zip import voice', '执行', onHome(settingsOpen('voice', { click: '#voiceImportBtn' })));
  add('voice-audition', '语音', '试听当前语音', '试听当前启用的语音包', 'play', 'shiting yuyin audition play voice', '执行', onHome(settingsOpen('voice', { click: '#voiceLabPlayAll' })));
  add('voice-library', '语音', '离线语音包与逐句管理', '启用 / 停用语音包、设为当前语音、试听、导入、删除与逐句管理', 'list', 'yuyinbao yuyin yuju guanli library voice', '设置', settingsOpen('voice', { targets: ['#settingsVoiceMount', '#settingsPane-voice .settings-row'] }));

  // LOL 助手
  add('la-overlay', 'LOL 助手', '打开 LOL 悬浮窗', '打开 / 关闭 LOL 助手悬浮窗（仅桌面版）', 'layers', 'lol xuannchuan fuchuang overlay', '执行', onAssistant(null, function () {
    var btn = document.getElementById('laOverlayBtn');
    if (!btn) { fsToast('未找到 LOL 悬浮窗按钮'); return; }
    btn.click();
    if (!bridge()) fsToast('LOL 悬浮窗仅在桌面版可用');
    spotlightEl(btn, null, 2000);
  }));
  add('la-min-game', 'LOL 助手', '只最小化游戏窗口', '将游戏窗口最小化到任务栏（仅桌面版）', 'minus', 'zuixiaohua youxi chuangkou minimize game', '执行', onAssistant(null, function () {
    var btn = document.getElementById('laMinGameBtn');
    if (!btn) { fsToast('未找到最小化游戏窗口按钮'); return; }
    btn.click();
    if (!bridge()) fsToast('只最小化游戏窗口仅在桌面版可用');
    spotlightEl(btn, null, 2000);
  }));
  add('la-history', 'LOL 助手', '本区战绩', 'LOL 助手 → 本区战绩：查询本机客户端当前大区玩家的最近对局（只读本机客户端，不保存账号信息）', 'list', 'lol zhushou zhanji benqu zhanji history chaxun duiju', '前往', assistantHistory(null));
  add('la-history-search', 'LOL 助手', '搜索召唤师战绩', 'LOL 助手 → 本区战绩：输入召唤师名称 / Riot ID 查询最近对局，或点「查自己」', 'list', 'zhanji chaxun sousuo loldashi name riot id', '定位', assistantHistory('#laHistoryForm'));

  // VOD 复盘台
  add('vod-frames', 'VOD 复盘台', '录像与截图', '上传本地视频、生成总览联系表与游戏时钟关键帧', 'film', 'luxiang jietu frames zonglan lianxibiao', '前往', onVod('frames', scrollTopSmooth));
  add('vod-upload', 'VOD 复盘台', '上传本地视频', '选择并上传本地录像文件用于取帧', 'upload', 'shangchuan luyin shipin upload video', '执行', onVod('frames', function () {
    spotlight('#vodPickBtn', { click: true, hold: 1800 });
  }));
  add('vod-overview', 'VOD 复盘台', '生成总览（联系表）', '按采样间隔生成整局视频的总览联系表', 'grid', 'shengcheng zonglan lianxibiao overview frames', '定位', onVod('frames', function () { spotlight('#ovRun'); }));
  add('vod-moments', 'VOD 复盘台', '提取关键帧', '按游戏时钟提取关键帧', 'frame', 'tiqu guanjianzhen moments frames', '定位', onVod('frames', function () { spotlight('#momRun'); }));
  add('vod-records', 'VOD 复盘台', '逐局记录', '新建、编辑、保存与删除逐局记录（match.json）', 'list', 'zhuju jilu records match', '前往', onVod('records', scrollTopSmooth));
  add('vod-new-record', 'VOD 复盘台', '新建记录', '新建一局记录草稿', 'plus', 'xinjian jilu new record', '定位', onVod('records', function () { spotlight('#vodNewRecordBtn'); }));
  add('vod-save', 'VOD 复盘台', '保存并校验', '保存当前逐局记录并校验字段', 'check', 'baocun jiaoyan save record', '定位', onVod('records', function () { spotlight('#vodSaveRecordBtn'); }));
  add('vod-delete', 'VOD 复盘台', '删除当前记录', '删除当前选中的逐局记录', 'trash', 'shanchu jilu delete record', '定位', onVod('records', function () { spotlight('#vodDeleteRecordBtn'); }));
  add('vod-schema', 'VOD 复盘台', '字段说明', '查看 match.json 字段说明与示例', 'file-text', 'ziduan shuoming schema match.json', '定位', onVod('records', function () { spotlight('#vodSchemaBtn'); }));
  add('vod-stats', 'VOD 复盘台', '统计与趋势', '汇总逐局记录、生成统计卡片与趋势图', 'chart', 'tongji qushi stats chart', '前往', onVod('stats', scrollTopSmooth));
  add('vod-recompute', 'VOD 复盘台', '重新汇总', '基于当前逐局记录重新计算统计', 'refresh', 'chongxin huizong tongji refresh stats', '定位', onVod('stats', function () { spotlight('#vodRefreshStatsBtn'); }));
  add('vod-chart', 'VOD 复盘台', '生成趋势图', '按模式与角色生成 SVG 趋势图与数据表', 'chart', 'shengcheng qushitu chart trend', '定位', onVod('stats', function () { spotlight('#chartBtn'); }));
  add('vod-method', 'VOD 复盘台', '方法与提示词', '完整方法说明、提示词与参考文档', 'file-text', 'fangfa tishici method prompt', '前往', onVod('method', scrollTopSmooth));
  add('vod-method-extra', 'VOD 复盘台', '本机脚本与三句话用法', '本机脚本说明与三句话记住怎么用', 'file-text', 'benji jiaoben sanjuhua yongfa script', '定位', onVod('method', function () { spotlight('.lovod-two-col'); }));

  /* ------------------------------------------------------------------ 搜索与面板 */

  var root, input, panel, clearBtn, active = -1, flat = [], groupsCache = [];

  function termsOf(query) {
    return String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  }

  function matchScore(f, terms) {
    var title = f.title.toLowerCase();
    var desc = (f.desc + ' ' + f.kw).toLowerCase();
    var group = f.group.toLowerCase();
    var score = 0;
    for (var i = 0; i < terms.length; i++) {
      var t = terms[i];
      if (title.indexOf(t) === 0) score += 6;
      else if (title.indexOf(t) > -1) score += 4;
      else if (group.indexOf(t) > -1) score += 2.5;
      else if (desc.indexOf(t) > -1) score += 1.5;
      else return -1;
    }
    return score;
  }

  function markTitle(title, terms) {
    if (!terms.length) return esc(title);
    var lower = title.toLowerCase();
    var ranges = [];
    for (var i = 0; i < terms.length; i++) {
      var t = terms[i];
      if (!t) continue;
      var from = 0, pos;
      while ((pos = lower.indexOf(t, from)) > -1) {
        ranges.push([pos, pos + t.length]);
        from = pos + t.length;
      }
    }
    if (!ranges.length) return esc(title);
    ranges.sort(function (a, b) { return a[0] - b[0] || b[1] - a[1]; });
    var merged = [];
    for (var j = 0; j < ranges.length; j++) {
      var r = ranges[j];
      var last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
      else merged.push([r[0], r[1]]);
    }
    var out = '', cur = 0;
    for (var k = 0; k < merged.length; k++) {
      var seg = merged[k];
      out += esc(title.slice(cur, seg[0])) + '<mark>' + esc(title.slice(seg[0], seg[1])) + '</mark>';
      cur = seg[1];
    }
    return out + esc(title.slice(cur));
  }

  function buildGroups(query) {
    var terms = termsOf(query);
    var buckets = Object.create(null);
    for (var i = 0; i < FEATURES.length; i++) {
      var f = FEATURES[i];
      var score = 0;
      if (terms.length) {
        score = matchScore(f, terms);
        if (score < 0) continue;
      }
      var list = buckets[f.group] || (buckets[f.group] = { name: f.group, items: [], best: score, order: GROUP_ORDER.indexOf(f.group) });
      list.items.push({ f: f, score: score, idx: i });
      if (score > list.best) list.best = score;
    }
    var groups = [];
    for (var g = 0; g < GROUP_ORDER.length; g++) {
      var bucket = buckets[GROUP_ORDER[g]];
      if (!bucket) continue;
      bucket.items.sort(function (a, b) { return b.score - a.score || a.idx - b.idx; });
      groups.push(bucket);
    }
    if (terms.length) {
      groups.sort(function (a, b) { return b.best - a.best || a.order - b.order; });
    }
    return { groups: groups, terms: terms };
  }

  function render() {
    if (!root) return;
    var query = input.value.trim();
    var built = buildGroups(query);
    var groups = built.groups;
    var terms = built.terms;
    groupsCache = groups;
    flat = [];
    var html = '';
    if (!query) {
      html += '<div class="fs-panel-head"><span>全部功能</span><em>' + FEATURES.length + ' 项</em></div>';
    }
    for (var g = 0; g < groups.length; g++) {
      var group = groups[g];
      if (query) {
        html += '<div class="fs-group-title">' + esc(group.name) + '</div>';
      } else {
        html += '<div class="fs-group"><div class="fs-group-title">' + esc(group.name) + '</div>';
      }
      for (var i = 0; i < group.items.length; i++) {
        var item = group.items[i];
        var f = item.f;
        flat.push(f);
        var idx = flat.length - 1;
        html += '<button type="button" class="fs-item" id="fs-opt-' + idx + '" data-fs-idx="' + idx + '" role="option" aria-selected="false" tabindex="-1">' +
          '<span class="fs-item-ic" aria-hidden="true">' + iconSvg(f.icon) + '</span>' +
          '<span class="fs-item-text"><b class="fs-item-title">' + markTitle(f.title, terms) + '</b><span class="fs-item-desc">' + esc(f.desc) + '</span></span>' +
          (f.tag ? '<span class="fs-item-tag">' + esc(f.tag) + '</span>' : '') +
          '</button>';
      }
      if (!query) html += '</div>';
    }
    if (!flat.length) {
      html = '<div class="fs-empty" role="status"><b>没有找到匹配的功能</b><span>换个关键词试试，例如「设置」「语音」「浮窗」「VOD」</span></div>';
    }
    html += '<div class="fs-foot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 打开</span><span><kbd>Esc</kbd> 关闭</span></div>';
    panel.innerHTML = html;
    panel.scrollTop = 0;
    clearBtn.hidden = !input.value;
    root.classList.toggle('has-value', !!input.value);
    if (flat.length) setActive(0); else { active = -1; input.removeAttribute('aria-activedescendant'); }
  }

  function setActive(index) {
    if (!flat.length) { active = -1; input.removeAttribute('aria-activedescendant'); return; }
    if (index < 0) index = flat.length - 1;
    if (index >= flat.length) index = 0;
    active = index;
    var items = panel.querySelectorAll('.fs-item');
    for (var i = 0; i < items.length; i++) {
      var on = Number(items[i].getAttribute('data-fs-idx')) === active;
      items[i].classList.toggle('is-active', on);
      items[i].setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) {
        input.setAttribute('aria-activedescendant', items[i].id);
        var rect = items[i].getBoundingClientRect();
        var prect = panel.getBoundingClientRect();
        if (rect.top < prect.top) panel.scrollTop -= (prect.top - rect.top) + 8;
        else if (rect.bottom > prect.bottom) panel.scrollTop += (rect.bottom - prect.bottom) + 8;
      }
    }
  }

  function openPanel() {
    if (!root) return;
    panel.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    root.classList.add('is-open');
  }

  function closePanel() {
    if (!root) return;
    panel.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    root.classList.remove('is-open');
    active = -1;
    input.removeAttribute('aria-activedescendant');
  }

  function focusSearch() {
    if (!input) return;
    // 设置弹窗打开时先关闭它，避免搜索框被遮罩盖住
    if (visibleSettingsModal()) {
      var ui = window.LiveCoachSettingsUI;
      if (ui && typeof ui.close === 'function') { try { ui.close(); } catch (e) {} }
    }
    try { input.focus({ preventScroll: true }); input.select(); } catch (e) { try { input.focus(); } catch (e2) {} }
    render();
    openPanel();
  }

  function runFeature(f) {
    if (!f || typeof f.run !== 'function') return;
    try { f.run(f); } catch (e) { fsToast('执行失败：' + (e && e.message ? e.message : '未知错误')); }
  }

  function selectFeature(f) {
    if (!f) return;
    closePanel();
    input.value = '';
    clearBtn.hidden = true;
    root.classList.remove('has-value');
    try { input.blur(); } catch (e) {}
    setTimeout(function () { runFeature(f); }, 0);
  }

  /* ------------------------------------------------------------------ 深链 ?fs= */

  var deepLinkTimer = null;

  function handleDeepLink() {
    var id = new URLSearchParams(location.search).get('fs') || params.get('fs');
    if (!id) return;
    var feature = byId[id];
    if (!feature) return;
    try {
      var url = new URL(location.href);
      url.searchParams.delete('fs');
      history.replaceState(null, '', url.pathname + (url.search || '') + (location.hash || ''));
    } catch (e) { /* 保留原地址继续执行 */ }
    params = new URLSearchParams(location.search);
    clearTimeout(deepLinkTimer);
    deepLinkTimer = setTimeout(function () {
      if (location.hash) {
        var h = location.hash.slice(1);
        if (['records', 'stats', 'method', 'frames'].indexOf(h) >= 0) {
          try { activateTab(PAGE === 'vod' ? 'vod' : 'assistant', h); } catch (e) {}
        }
      }
      runFeature(feature);
    }, 120);
  }

  // 保活切页后同步功能搜索归属页（PAGE / params）与待处理的 ?fs= 深链
  window.addEventListener('site:pagechange', function () {
    PAGE = computePage();
    PATH = location.pathname;
    params = new URLSearchParams(location.search);
    handleDeepLink();
  });

  /* ------------------------------------------------------------------ 初始化 */

  function mount() {
    var actions = document.querySelector('header.site-topbar .site-top-actions, header.site-topbar .top-actions');
    if (!actions) return;
    if (actions.querySelector('.fs-search')) return;

    root = document.createElement('div');
    root.className = 'fs-search';
    root.id = 'featureSearch';
    root.setAttribute('role', 'search');
    root.setAttribute('data-no-drag', '');
    root.innerHTML =
      '<span class="fs-search-ic" aria-hidden="true">' + iconSvg('search') + '</span>' +
      '<input class="fs-search-input" id="featureSearchInput" type="search" placeholder="搜索功能…" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go" role="combobox" aria-label="搜索软件功能" aria-autocomplete="list" aria-expanded="false" aria-controls="fsPanel">' +
      '<kbd class="fs-search-kbd" aria-hidden="true">Ctrl K</kbd>' +
      '<button type="button" class="fs-search-clear" id="fsClearBtn" aria-label="清空搜索" hidden>' + iconSvg('close') + '</button>' +
      '<div class="fs-panel" id="fsPanel" role="listbox" aria-label="功能搜索结果" hidden></div>';

    var settingsBtn = actions.querySelector('#voiceLabBtn, #appSettingsBtn, #settingsOpenBtn, .settings-icon-btn');
    if (settingsBtn && settingsBtn.parentNode === actions) actions.insertBefore(root, settingsBtn);
    else actions.appendChild(root);

    input = root.querySelector('#featureSearchInput');
    panel = root.querySelector('#fsPanel');
    clearBtn = root.querySelector('#fsClearBtn');

    input.addEventListener('focus', function () {
      if (panel.hidden) { render(); openPanel(); }
    });
    input.addEventListener('click', function () {
      if (panel.hidden) { render(); openPanel(); }
    });
    input.addEventListener('input', function () {
      render();
      openPanel();
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (panel.hidden) { render(); openPanel(); return; }
        setActive(active + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (panel.hidden) { render(); openPanel(); return; }
        setActive(active - 1);
      } else if (e.key === 'Enter') {
        if (!panel.hidden && flat.length) {
          e.preventDefault();
          var f = flat[active] || flat[0];
          selectFeature(f);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (!panel.hidden) {
          closePanel();
        } else if (input.value) {
          input.value = '';
          render();
        } else {
          try { input.blur(); } catch (err) {}
        }
      } else if (e.key === 'Tab') {
        closePanel();
      }
    });

    panel.addEventListener('click', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-fs-idx]') : null;
      if (!btn) return;
      var idx = Number(btn.getAttribute('data-fs-idx'));
      var f = flat[idx];
      if (f) selectFeature(f);
    });
    panel.addEventListener('mousemove', function (e) {
      var btn = e.target && e.target.closest ? e.target.closest('[data-fs-idx]') : null;
      if (!btn) return;
      var idx = Number(btn.getAttribute('data-fs-idx'));
      if (idx !== active) setActive(idx);
    });

    clearBtn.addEventListener('click', function () {
      input.value = '';
      render();
      try { input.focus(); } catch (e) {}
      openPanel();
    });

    document.addEventListener('pointerdown', function (e) {
      if (root && !root.contains(e.target)) closePanel();
    }, true);

    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        focusSearch();
        return;
      }
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        var t = e.target;
        var tag = t && t.tagName ? String(t.tagName).toLowerCase() : '';
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
        e.preventDefault();
        focusSearch();
      }
    }, true);

    handleDeepLink();
  }

  function init() {
    mount();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
