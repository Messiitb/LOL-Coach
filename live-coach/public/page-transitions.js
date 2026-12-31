/* ==========================================================================
   Page Transitions · E 方向推页的「无重载 / 无截图」保活实现
   - 保留方案 E 的视觉方向：顶栏与左上角三圆点始终静止，内容按页签前后方向横推叠化。
   - 彻底去掉卡顿与闪屏根因：
     1) 主窗 01～04 在同一文档内切换（keep-alive），不再 location.href 整页重载；
        访问过的页面 DOM、脚本闭包状态、滚动位置与定时轮询全部保留。
     2) 不调用 View Transitions API 做整屏位图截图，避免光栅化卡顿与
        「位图快照交还真 DOM」时的闪烁。
     3) 只用 Web Animations API 操作 transform / opacity（GPU 合成层属性），并保留页签
        方向感（往前向左推、往后向右推）。
     4) 后台空闲时预热其余页面的 HTML / CSS 与脚本缓存，首次点击也不等待网络或解析。
   - BP 独立浮窗（?bpwin=1）不启用主窗保活，只共享方向过渡参数（BP 三页签在 app.mjs / bp-tabs.css）。
   ========================================================================== */
(function () {
  'use strict';

  var PAGE_ORDER = ['main', 'assistant', 'vod', 'clean'];
  var PAGE_DEFS = {
    main: {
      key: 'main',
      label: '01 主页',
      url: '/',
      tabId: 'tabLive',
      bodyClasses: '',
      scripts: ['/app.mjs']
    },
    assistant: {
      key: 'assistant',
      label: '02 LOL 助手',
      url: '/lol-assistant.html',
      tabId: 'tabLolAssistant',
      bodyClasses: 'cc-body lola-body lola-solo',
      scripts: ['/lol-assistant.js', '/lol-assistant-history.js']
    },
    vod: {
      key: 'vod',
      label: '03 VOD 复盘台',
      url: '/lol-vod.html',
      tabId: 'tabLolVod',
      bodyClasses: 'cc-body lovod-body',
      scripts: ['/lol-vod.js']
    },
    clean: {
      key: 'clean',
      label: '04 局内浮窗设置',
      url: '/clean/index.html',
      tabId: 'tabClean',
      bodyClasses: 'cc-body lola-body lola-solo',
      scripts: ['/floating-settings.js']
    }
  };

  // 四个页面样式表的规范层叠顺序：页面私有样式在前，公共 hextech / settings / site-shell / feature-search 在后，
  // 与各页单独全量加载时的相对顺序一致，避免后插入的 CSS 反过来覆盖公共壳样式。
  var CANONICAL_CSS = [
    '/styles.css',
    '/coach-center.css',
    '/lol-assistant.css',
    '/lol-vod.css',
    '/window-glass.css',
    '/hextech.css',
    '/settings.css',
    '/window-chrome.css',
    '/assets/ui-icons.css',
    '/site-shell.css',
    '/feature-search.css',
    '/bp-tabs.css'
  ];

  var PAGE_BODY_ONLY = ['cc-body', 'lola-body', 'lola-solo', 'lovod-body', 'bp-standalone'];
  var EASE = 'cubic-bezier(.22, 1, .36, 1)';
  var DURATION_MAIN = 210;
  var DURATION_PANEL = 195;
  var MODULE_SCRIPTS = { '/app.mjs': true, '/lol-vod.js': true };

  var paramsNow = new URLSearchParams(location.search);
  if (paramsNow.get('bpwin') === '1' || document.body.classList.contains('bp-standalone')) return;
  var header = document.querySelector('header.site-topbar');
  if (!header || !document.body) return;

  function reduceMotion() {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) {
      return false;
    }
  }

  function normalizePath(pathname) {
    var p = pathname || '/';
    p = p.replace(/\/index\.html?$/i, '/');
    if (p.length > 1) p = p.replace(/\/+$/, '');
    return p || '/';
  }

  function keyForPath(pathname) {
    var p = normalizePath(pathname);
    if (p === '/') return 'main';
    if (p === '/lol-assistant.html') return 'assistant';
    if (p === '/lol-vod.html') return 'vod';
    if (p === '/clean') return 'clean';
    return null;
  }

  function toUrl(target) {
    try {
      return new URL(target && target.href ? target.href : String(target), location.href);
    } catch (e) {
      return null;
    }
  }

  function canHandle(target) {
    var url = toUrl(target);
    if (!url || url.origin !== location.origin) return false;
    if (url.searchParams.get('bpwin') === '1') return false;
    if (document.body.classList.contains('bp-standalone')) return false;
    return !!keyForPath(url.pathname);
  }

  function pathOf(src, baseHref) {
    try {
      return new URL(src, baseHref || location.href).pathname;
    } catch (e) {
      return '';
    }
  }

  var executedScripts = Object.create(null);
  Array.prototype.forEach.call(document.scripts, function (s) {
    if (s.src) executedScripts[pathOf(s.src)] = true;
  });

  var scriptPromises = Object.create(null);
  var cssPromises = Object.create(null);
  var pageDocs = Object.create(null);
  var pages = Object.create(null);
  var preloadedLinks = Object.create(null);

  function nextFrame() {
    return new Promise(function (resolve) {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { resolve(); });
      });
    });
  }

  function placeStylesheet(href) {
    var url = toUrl(href);
    if (!url) return Promise.resolve();
    var pathname = url.pathname;
    if (cssPromises[pathname]) return cssPromises[pathname];

    var existing = null;
    Array.prototype.forEach.call(document.querySelectorAll('link[rel="stylesheet"]'), function (l) {
      if (!existing && pathOf(l.getAttribute('href'), location.href) === pathname) existing = l;
    });
    if (existing) {
      cssPromises[pathname] = Promise.resolve();
      return cssPromises[pathname];
    }

    cssPromises[pathname] = new Promise(function (resolve) {
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = pathname;
      link.setAttribute('data-spa-css', '1');
      var done = false;
      var finish = function () {
        if (done) return;
        done = true;
        resolve();
      };
      link.addEventListener('load', finish, { once: true });
      link.addEventListener('error', finish, { once: true });

      // 插入到规范顺序对应的位置，保持 hextech / site-shell 等在页面私有样式之后
      var myIdx = CANONICAL_CSS.indexOf(pathname);
      if (myIdx < 0) myIdx = CANONICAL_CSS.length;
      var anchorNode = null;
      var links = Array.prototype.slice.call(document.head.querySelectorAll('link[rel="stylesheet"]'));
      for (var i = 0; i < links.length; i++) {
        var p = pathOf(links[i].getAttribute('href'), location.href);
        var idx = CANONICAL_CSS.indexOf(p);
        if (idx < 0) idx = CANONICAL_CSS.length;
        if (idx > myIdx) { anchorNode = links[i]; break; }
      }
      if (anchorNode) document.head.insertBefore(link, anchorNode);
      else document.head.appendChild(link);

      // 本机静态服务极快，最多兜底等待 1.5s，绝不阻塞动画
      setTimeout(finish, 1500);
    });
    return cssPromises[pathname];
  }

  function ensureCssForDoc(doc) {
    var jobs = [];
    Array.prototype.forEach.call(doc.querySelectorAll('link[rel="stylesheet"][href]'), function (l) {
      jobs.push(placeStylesheet(l.getAttribute('href')));
    });
    return Promise.all(jobs);
  }

  function preloadScriptTag(src) {
    var pathname = pathOf(src);
    if (preloadedLinks[pathname]) return;
    preloadedLinks[pathname] = true;
    var link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'script';
    link.href = pathname;
    link.setAttribute('data-spa-preload', '1');
    document.head.appendChild(link);
  }

  function loadClassicScript(src) {
    var pathname = pathOf(src);
    if (executedScripts[pathname]) return Promise.resolve();
    if (scriptPromises[pathname]) return scriptPromises[pathname];
    scriptPromises[pathname] = new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = pathname;
      s.async = false;
      s.setAttribute('data-spa-script', '1');
      s.onload = function () { executedScripts[pathname] = true; resolve(); };
      s.onerror = function () { resolve(); };
      document.body.appendChild(s);
    });
    return scriptPromises[pathname];
  }

  function loadModuleScript(src) {
    var pathname = pathOf(src);
    if (executedScripts[pathname]) return Promise.resolve();
    if (scriptPromises[pathname]) return scriptPromises[pathname];
    scriptPromises[pathname] = import(pathname).then(function () {
      executedScripts[pathname] = true;
    }).catch(function () { /* 容错：失败不阻塞页面切换 */ });
    return scriptPromises[pathname];
  }

  function ensureScriptsForPage(key) {
    var def = PAGE_DEFS[key];
    var chain = Promise.resolve();
    def.scripts.forEach(function (src) {
      chain = chain.then(function () {
        return MODULE_SCRIPTS[src] ? loadModuleScript(src) : loadClassicScript(src);
      });
    });
    return chain;
  }

  // 节点筛选：保留常驻顶栏、三圆点、全局弹窗 / 模板 / toast，不把它们收进分页容器；
  // script / template / dialog 留在外面（dialog 是顶层浮层，script 交给脚本加载器，template 保持惰性）。
  function isExcludedBodyNode(el) {
    if (!el || el.nodeType !== 1) return true;
    if (el.tagName === 'SCRIPT' || el.tagName === 'TEMPLATE' || el.tagName === 'DIALOG') return true;
    if (el.classList.contains('win-chrome') || el.classList.contains('bg-aurora')) return true;
    if (el.id === 'settingsBackdrop' || el.classList.contains('settings-backdrop')) return true;
    if (el.id === 'voiceLabBackdrop' || el.id === 'toast') return true;
    return false;
  }

  // 对于非起始页 fetched 来的 01 主页，确保 app.mjs 需要的全局浮层/模板/toast 节点在 document 中存在
  function hoistSharedFromDoc(doc) {
    ['voiceLabBackdrop', 'voiceLabTemplate', 'toast'].forEach(function (id) {
      if (!document.getElementById(id)) {
        var src = doc.getElementById(id);
        if (src) document.body.appendChild(document.importNode(src, true));
      }
    });
  }

  function buildPageContainer(key, doc) {
    if (pages[key] && pages[key].el) return pages[key].el;
    hoistSharedFromDoc(doc);
    var wrap = document.createElement('div');
    wrap.className = 'spa-page';
    wrap.id = 'spaPage-' + key;
    wrap.dataset.spaPage = key;
    var kids = Array.prototype.slice.call(doc.body.children);
    kids.forEach(function (el) {
      if (el.matches && el.matches('header.site-topbar')) return;
      // 页面自带 <dialog>（如 02 页 #laHistoryDialog）是顶层浮层，需放入主 document 才能被脚本 getElementById 找到
      if (el.tagName === 'DIALOG') {
        if (!document.getElementById(el.id)) document.body.appendChild(document.importNode(el, true));
        return;
      }
      if (isExcludedBodyNode(el)) return;
      wrap.appendChild(el);
    });
    wrap.hidden = true;
    var info = {
      key: key,
      el: wrap,
      title: doc.title || 'LOL Coach',
      bodyClasses: doc.body.getAttribute('class') || PAGE_DEFS[key].bodyClasses,
      scriptsReady: false
    };
    pages[key] = info;
    return wrap;
  }

  function fetchPageDoc(key) {
    if (pageDocs[key]) return pageDocs[key];
    var url = PAGE_DEFS[key].url;
    pageDocs[key] = fetch(url, { credentials: 'same-origin' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    }).then(function (html) {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      return ensureCssForDoc(doc).then(function () { return doc; });
    });
    return pageDocs[key];
  }

  function warmPage(key) {
    return fetchPageDoc(key).then(function (doc) {
      // 预热脚本到 HTTP 缓存，不执行、不污染当前页
      defScriptsForWarm(key, doc).forEach(preloadScriptTag);
      // 构建 DOM 容器备用（保持 hidden，不挂载到可视区），等真正切入时才挂载并执行脚本
      if (!pages[key]) {
        var docCopy = doc.cloneNode(true);
        buildPageContainer(key, docCopy);
      }
    }).catch(function () { /* 预热失败时首次点击仍会按需加载 */ });
  }

  function defScriptsForWarm(key, doc) {
    var list = PAGE_DEFS[key].scripts.slice();
    Array.prototype.forEach.call(doc.querySelectorAll('body script[src]'), function (s) {
      var p = pathOf(s.getAttribute('src'), location.origin + PAGE_DEFS[key].url);
      if (list.indexOf(p) < 0 && !executedScripts[p]) list.push(p);
    });
    return list;
  }

  function ensurePageReady(key) {
    if (pages[key] && pages[key].el && pages[key].mounted) {
      if (pages[key].scriptsReady) return Promise.resolve(pages[key]);
      return ensureScriptsForPage(key).then(function () {
        pages[key].scriptsReady = true;
        return pages[key];
      });
    }
    return fetchPageDoc(key).then(function (doc) {
      // 每次基于原 HTML 重新解析，避免预热时 DOMParser 文档被改动；已构建过的复用原容器（保活核心）
      var useDoc = (pages[key] && pages[key].el) ? null : doc;
      var el = useDoc ? buildPageContainer(key, useDoc) : pages[key].el;
      if (!el.isConnected) stage.appendChild(el);
      var info = pages[key];
      info.mounted = true;
      return ensureScriptsForPage(key).then(function () {
        info.scriptsReady = true;
        return info;
      });
    });
  }

  /* ------------------------------------------------------------------ 顶栏同步 */

  var currentKey = keyForPath(location.pathname) || 'main';
  var currentTitle = document.title;
  var syncingTabs = false;

  function syncHeaderTabs() {
    if (syncingTabs) return;
    syncingTabs = true;
    try {
      var activeId = PAGE_DEFS[currentKey] ? PAGE_DEFS[currentKey].tabId : 'tabLive';
      PAGE_ORDER.forEach(function (k) {
        var el = document.getElementById(PAGE_DEFS[k].tabId);
        if (!el) return;
        var on = (PAGE_DEFS[k].tabId === activeId);
        if (el.classList.contains('is-active') !== on) el.classList.toggle('is-active', on);
        if (on) {
          if (el.getAttribute('aria-current') !== 'page') el.setAttribute('aria-current', 'page');
        } else if (el.hasAttribute('aria-current')) {
          el.removeAttribute('aria-current');
        }
      });
    } finally {
      syncingTabs = false;
    }
  }

  if (window.MutationObserver) {
    var tabNav = header.querySelector('.site-tabs') || header;
    var obsQueued = false;
    var obs = new MutationObserver(function () {
      if (syncingTabs || obsQueued) return;
      var activeId = PAGE_DEFS[currentKey] ? PAGE_DEFS[currentKey].tabId : 'tabLive';
      var activeEl = document.getElementById(activeId);
      var needs = !activeEl || !activeEl.classList.contains('is-active');
      if (!needs) {
        for (var i = 0; i < PAGE_ORDER.length; i++) {
          if (PAGE_ORDER[i] === currentKey) continue;
          var other = document.getElementById(PAGE_DEFS[PAGE_ORDER[i]].tabId);
          if (other && other.classList.contains('is-active')) { needs = true; break; }
        }
      }
      if (needs) {
        obsQueued = true;
        Promise.resolve().then(function () {
          obsQueued = false;
          syncHeaderTabs();
        });
      }
    });
    obs.observe(tabNav, { subtree: true, attributes: true, attributeFilter: ['class'] });
  }

  function applyBodyClasses(info) {
    var pageClasses = (info.bodyClasses || PAGE_DEFS[info.key].bodyClasses || '').split(/\s+/).filter(Boolean);
    var targetSet = Object.create(null);
    pageClasses.forEach(function (c) { targetSet[c] = true; });
    // 先移除四页互斥的页型 class，再写入目标页 class，保留 win-chrome-on / settings-open 等运行时 class
    PAGE_BODY_ONLY.forEach(function (c) {
      if (!targetSet[c]) document.body.classList.remove(c);
    });
    Object.keys(targetSet).forEach(function (c) {
      if (PAGE_BODY_ONLY.indexOf(c) >= 0 || !document.body.classList.contains(c)) {
        // 只添加该页 body 上的页型类；其他页专属类不盲目添加以免污染
        if (PAGE_BODY_ONLY.indexOf(c) >= 0) document.body.classList.add(c);
      }
    });
  }

  /* ------------------------------------------------------------------ 动画原语 */

  function safeCancel(anim) {
    try { anim.cancel(); } catch (e) {}
  }

  // 面板级方向推页（VOD 内页签等）：调用方需先完成 class 切换，并通过 opts.fromRect 传入切换前的 rect
  var panelStates = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

  function animatePanelSwap(outgoing, incoming, dir, opts) {
    opts = opts || {};
    if (!incoming || reduceMotion() || !incoming.animate) return null;
    dir = dir < 0 ? -1 : 1;
    var stage = incoming.parentElement;
    if (!stage) return null;

    var prevKey = stage;
    if (panelStates && panelStates.get(prevKey)) {
      try { panelStates.get(prevKey)(); } catch (e) {}
      panelStates.delete(prevKey);
    }

    var inRect = incoming.getBoundingClientRect();
    var fromRect = opts.fromRect || null;
    if (!fromRect && outgoing) fromRect = outgoing.getBoundingClientRect();
    if (!inRect.height && !fromRect) return null;

    var parentRect = stage.getBoundingClientRect();
    var savedStagePos = stage.style.position;
    var savedStageMinH = stage.style.minHeight;
    var savedStageOverflowX = stage.style.overflowX;

    stage.style.position = 'relative';
    stage.style.overflowX = 'clip';
    stage.style.minHeight = Math.max(inRect.height, fromRect ? fromRect.height : 0) + 'px';

    var outSaved = null;
    if (outgoing && fromRect && outgoing !== incoming) {
      outSaved = {
        display: outgoing.style.display,
        position: outgoing.style.position,
        left: outgoing.style.left,
        top: outgoing.style.top,
        width: outgoing.style.width,
        margin: outgoing.style.margin,
        zIndex: outgoing.style.zIndex,
        pointerEvents: outgoing.style.pointerEvents,
        willChange: outgoing.style.willChange
      };
      outgoing.style.display = 'block';
      outgoing.style.position = 'absolute';
      outgoing.style.left = (fromRect.left - parentRect.left) + 'px';
      outgoing.style.top = (fromRect.top - parentRect.top) + 'px';
      outgoing.style.width = fromRect.width + 'px';
      outgoing.style.margin = '0';
      outgoing.style.zIndex = '2';
      outgoing.style.pointerEvents = 'none';
      outgoing.style.willChange = 'transform, opacity';
    }
    var inWill = incoming.style.willChange;
    incoming.style.willChange = 'transform, opacity';

    var anims = [];
    if (outgoing && outSaved) {
      anims.push(outgoing.animate([
        { opacity: 1, transform: 'translate3d(0,0,0)' },
        { opacity: 0, transform: 'translate3d(' + (-dir * 34) + 'px,0,0)' }
      ], { duration: DURATION_PANEL, easing: EASE, fill: 'both' }));
    }
    anims.push(incoming.animate([
      { opacity: 0, transform: 'translate3d(' + (dir * 40) + 'px,0,0)' },
      { opacity: 1, transform: 'translate3d(0,0,0)' }
    ], { duration: DURATION_PANEL + 15, easing: EASE, fill: 'both' }));

    var done = false;
    var cleanup = function () {
      if (done) return;
      done = true;
      anims.forEach(safeCancel);
      stage.style.position = savedStagePos;
      stage.style.minHeight = savedStageMinH;
      stage.style.overflowX = savedStageOverflowX;
      incoming.style.willChange = inWill;
      if (outSaved && outgoing) {
        Object.keys(outSaved).forEach(function (prop) { outgoing.style[prop] = outSaved[prop]; });
      }
      if (panelStates && panelStates.get(stage) === cleanup) panelStates.delete(stage);
    };

    if (panelStates) panelStates.set(stage, cleanup);
    var guard = setTimeout(cleanup, DURATION_PANEL + 220);
    Promise.all(anims.map(function (a) { return a.finished.catch(function () {}); })).then(function () {
      clearTimeout(guard);
      cleanup();
    });
    return { cancel: cleanup, animations: anims };
  }

  /* ------------------------------------------------------------------ 页面搭建与切换 */

  var initialKey = currentKey;
  var stage = document.createElement('div');
  stage.id = 'spaStage';
  stage.className = 'spa-stage';
  header.parentNode.insertBefore(stage, header.nextSibling);

  (function wrapInitialPage() {
    var wrap = document.createElement('div');
    wrap.className = 'spa-page';
    wrap.id = 'spaPage-' + initialKey;
    wrap.dataset.spaPage = initialKey;
    var kids = Array.prototype.slice.call(document.body.children);
    kids.forEach(function (el) {
      if (el === stage || el === header) return;
      if (el.matches && el.matches('header.site-topbar')) return;
      if (isExcludedBodyNode(el)) return;
      wrap.appendChild(el);
    });
    stage.appendChild(wrap);
    pages[initialKey] = {
      key: initialKey,
      el: wrap,
      mounted: true,
      scriptsReady: true,
      title: currentTitle,
      bodyClasses: document.body.getAttribute('class') || PAGE_DEFS[initialKey].bodyClasses
    };
    document.body.classList.add('spa-shell-ready');
    syncHeaderTabs();
  })();

  var switchSeq = 0;
  var activePageCleanup = null;

  function runPageTransition(outInfo, inInfo, dir) {
    if (activePageCleanup) {
      activePageCleanup();
      activePageCleanup = null;
    }
    // 离开某页时收起其顶层 <dialog>，避免对话框浮在另一页上方
    try {
      Array.prototype.forEach.call(document.querySelectorAll('dialog[open]'), function (dlg) {
        if (typeof dlg.close === 'function') dlg.close();
        else dlg.removeAttribute('open');
      });
      // 若切页前有设置弹窗打开（含 01 页内嵌 #voiceLabBackdrop），派发 Escape 让 settings-ui 走原生 closeSettings 收尾
      var openBackdrop = ['settingsBackdrop', 'voiceLabBackdrop'].some(function (bid) {
        var bd = document.getElementById(bid);
        return !!(bd && !bd.hidden);
      });
      if (openBackdrop) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
    } catch (e) {}
    var outEl = outInfo ? outInfo.el : null;
    var inEl = inInfo.el;

    // 清理上一页可能残留的内联样式
    if (outEl) {
      outEl.style.position = '';
      outEl.style.left = '';
      outEl.style.top = '';
      outEl.style.width = '';
      outEl.style.zIndex = '';
      outEl.style.pointerEvents = '';
      outEl.style.willChange = '';
      outEl.classList.remove('is-spa-out');
    }
    inEl.style.position = '';
    inEl.style.zIndex = '';
    inEl.style.willChange = '';

    if (reduceMotion() || !inEl.animate || !outEl) {
      if (outEl) outEl.hidden = true;
      inEl.hidden = false;
      return;
    }

    // 同帧内完成布局切换：outEl 绝对定位浮在 stage 上淡出，inEl 留在正常文档流推入
    var stageH = outEl.offsetHeight;
    outEl.hidden = false;
    inEl.hidden = false;

    // 先让浏览器完成一帧样式计算，再叠加 GPU 动画，避免首帧跳变
    outEl.style.position = 'absolute';
    outEl.style.left = '0';
    outEl.style.top = '0';
    outEl.style.width = '100%';
    outEl.style.zIndex = '2';
    outEl.style.pointerEvents = 'none';
    outEl.style.willChange = 'transform, opacity';
    outEl.classList.add('is-spa-out');
    inEl.style.position = 'relative';
    inEl.style.zIndex = '1';
    inEl.style.willChange = 'transform, opacity';
    stage.style.minHeight = stageH + 'px';

    var aOut = outEl.animate([
      { opacity: 1, transform: 'translate3d(0,0,0)' },
      { opacity: 0, transform: 'translate3d(' + (-dir * 36) + 'px,0,0)' }
    ], { duration: DURATION_MAIN, easing: EASE, fill: 'both' });
    var aIn = inEl.animate([
      { opacity: 0, transform: 'translate3d(' + (dir * 44) + 'px,0,0)' },
      { opacity: 1, transform: 'translate3d(0,0,0)' }
    ], { duration: DURATION_MAIN + 15, easing: EASE, fill: 'both' });

    var finished = false;
    var myOutEl = outEl;
    var myOutKey = outInfo.key;
    var cleanup = function () {
      if (finished) return;
      finished = true;
      safeCancel(aOut);
      safeCancel(aIn);
      stage.style.minHeight = '';
      inEl.style.position = '';
      inEl.style.zIndex = '';
      inEl.style.willChange = '';
      myOutEl.style.position = '';
      myOutEl.style.left = '';
      myOutEl.style.top = '';
      myOutEl.style.width = '';
      myOutEl.style.zIndex = '';
      myOutEl.style.pointerEvents = '';
      myOutEl.style.willChange = '';
      myOutEl.classList.remove('is-spa-out');
      // 只有当前激活页已经不是该旧页时才隐藏它（快速连点打断时可能又切回该页）
      if (currentKey !== myOutKey) myOutEl.hidden = true;
      if (activePageCleanup === cleanup) activePageCleanup = null;
    };
    activePageCleanup = cleanup;
    var guard = setTimeout(cleanup, DURATION_MAIN + 250);
    Promise.all([aOut.finished.catch(function () {}), aIn.finished.catch(function () {})]).then(function () {
      clearTimeout(guard);
      cleanup();
    });
  }

  function updateHistory(url, mode) {
    if (mode === 'none') return;
    var href = url.pathname + (url.search || '') + (url.hash || '');
    try {
      if (mode === 'replace') history.replaceState({ spa: true, key: keyForPath(url.pathname) }, '', href);
      else history.pushState({ spa: true, key: keyForPath(url.pathname) }, '', href);
    } catch (e) { /* file:// 或受限环境下忽略 */ }
  }

  function navigate(target, opts) {
    opts = opts || {};
    var url = toUrl(target);
    if (!url || !canHandle(url)) {
      if (url) window.location.href = url.href;
      return Promise.resolve(false);
    }
    if (url.searchParams.get('chromePreview') !== '1' && paramsNow.get('chromePreview') === '1') {
      url.searchParams.set('chromePreview', '1');
    }
    var nextKey = keyForPath(url.pathname);
    if (!nextKey) {
      window.location.href = url.href;
      return Promise.resolve(false);
    }

    // 目标就是当前页：回顶部，不切换不重载
    if (nextKey === currentKey) {
      if (url.hash) {
        try { history.pushState({ spa: true, key: nextKey }, '', url.pathname + url.search + url.hash); } catch (e) {}
      }
      window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
      return Promise.resolve(true);
    }

    var seq = ++switchSeq;
    var fromKey = currentKey;
    var dir = PAGE_ORDER.indexOf(nextKey) > PAGE_ORDER.indexOf(fromKey) ? 1 : -1;

    return ensurePageReady(nextKey).then(function () {
      if (seq !== switchSeq) return false; // 已被更新的点击取代，静默放弃

      var outInfo = pages[currentKey];
      var inInfo = pages[nextKey];
      currentKey = nextKey;
      currentTitle = inInfo.title;

      updateHistory(url, opts.history || 'push');
      applyBodyClasses(inInfo);
      try { document.title = inInfo.title || 'LOL Coach'; } catch (e) {}

      // 动画前先切好可见性与 body 类，然后在同一帧启动 GPU 动画
      runPageTransition(outInfo, inInfo, dir);
      window.scrollTo({ top: 0, behavior: 'auto' });
      syncHeaderTabs();

      try {
        window.dispatchEvent(new CustomEvent('site:pagechange', {
          detail: { from: fromKey, to: nextKey, url: location.href }
        }));
      } catch (e) {}

      return nextFrame().then(function () { return true; });
    }).catch(function () {
      if (seq !== switchSeq) return false;
      // 本地加载异常时回退原生跳转，保证功能可用
      window.location.href = url.href;
      return false;
    });
  }

  /* ------------------------------------------------------------------ 全局拦截与预热 */

  // 拦截站内 4 页跳转（捕获阶段优先于默认行为与 app.mjs 的品牌按钮 setView）
  document.addEventListener('click', function (event) {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    var target = event.target instanceof Element ? event.target : null;
    var a = target ? target.closest('header.site-topbar a[href], header.site-topbar .site-tab[data-view], #brandHome') : null;
    if (!a) return;
    if (a.hasAttribute('download') || a.dataset.noTransition === '1' || a.dataset.noTransition === 'true') return;
    if (a.target && a.target !== '_self') return;
    var rawHref = a.getAttribute('href') || '';
    if (!rawHref) {
      // 01 主页在 index.html 顶栏里是 <button data-view="live" id="tabLive">，从 SPA 其他页点它要回 main
      if (a.classList.contains('site-tab') && a.getAttribute('data-view') === 'live') rawHref = '/?view=live';
      else if (a.id === 'brandHome') rawHref = '/';
      else return;
    }
    if (rawHref.charAt(0) === '#') return;
    var url = toUrl(rawHref);
    if (!canHandle(url)) return;

    // 同文档纯锚点（例如 ?tab=...#xxx 之外的页面内锚点）交给浏览器
    var samePage = keyForPath(url.pathname) === currentKey;
    if (samePage && url.hash && url.search === location.search) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    navigate(url, { history: 'push' });
  }, true);

  window.addEventListener('popstate', function () {
    var key = keyForPath(location.pathname);
    if (!key) { window.location.reload(); return; }
    if (key !== currentKey) {
      navigate(location.href, { history: 'none' });
    } else {
      syncHeaderTabs();
      window.dispatchEvent(new CustomEvent('site:pagechange', { detail: { from: currentKey, to: key, url: location.href } }));
    }
  });

  window.PageTransitions = {
    version: '1.0.0',
    canHandle: canHandle,
    navigate: function (target, opts) { return navigate(target, opts); },
    currentPage: function () { return currentKey; },
    syncHeaderTabs: syncHeaderTabs,
    animatePanelSwap: animatePanelSwap,
    reduceMotion: reduceMotion
  };

  // 空闲预热其余三个页面：HTML + CSS + 脚本缓存一次备齐
  function scheduleWarmup() {
    var others = PAGE_ORDER.filter(function (k) { return k !== initialKey; });
    var runNext = function () {
      if (!others.length) return;
      var next = others.shift();
      warmPage(next).then(function () {
        setTimeout(runNext, 260);
      });
    };
    var kick = function () { setTimeout(runNext, 320); };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(kick, { timeout: 900 });
    } else {
      setTimeout(kick, 420);
    }
  }

  // 把初始页的模块脚本登记进 executedScripts（由 HTML 静态 <script> 标签执行，不能重复注入）
  if (initialKey === 'main') executedScripts['/app.mjs'] = true;
  if (initialKey === 'vod') executedScripts['/lol-vod.js'] = true;
  if (initialKey === 'assistant') {
    executedScripts['/lol-assistant.js'] = true;
    executedScripts['/lol-assistant-history.js'] = true;
  }
  if (initialKey === 'clean') executedScripts['/floating-settings.js'] = true;

  syncHeaderTabs();
  scheduleWarmup();
})();
