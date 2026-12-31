/* ==========================================================================
   Site shell · 顶栏常驻 / 跨页淡出过渡（预览副本）
   - 顶栏固定、位置与宽度恒定，由 site-shell.css 负责。
   - 同源页面链接：先给 <html> 加 site-leaving 淡出内容，再跳转；
     新页面加载后由 CSS 的 view / panel 入场动画接管。
   - 不拦截首页的 01 主页按钮，也不拦截设置弹窗等脚本交互。
   ========================================================================== */
(() => {
  'use strict';

  const root = document.documentElement;
  const LEAVE_MS = 150;
  let leaving = false;

  const reduceMotion = () => {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  };

  const normalizePath = path => {
    if (!path) return '/';
    let out = path.replace(/\/index\.html?$/i, '/');
    if (out.length > 1) out = out.replace(/\/+$/, '');
    return out || '/';
  };

  const skipLink = anchor => {
    if (!anchor) return true;
    if (anchor.hasAttribute('download')) return true;
    if (anchor.dataset.noTransition === '1' || anchor.dataset.noTransition === 'true') return true;
    if (anchor.target && anchor.target !== '_self') return true;
    const rel = (anchor.getAttribute('rel') || '').toLowerCase();
    if (rel.split(/\s+/).includes('external')) return true;
    const raw = anchor.getAttribute('href') || '';
    if (!raw || raw.startsWith('#')) return true;
    if (/^(mailto:|tel:|javascript:|blob:|data:)/i.test(raw)) return true;
    let url;
    try {
      url = new URL(anchor.href, location.href);
    } catch {
      return true;
    }
    if (url.origin !== location.origin) return true;
    return false;
  };

  const go = url => {
    if (leaving) return;
    leaving = true;
    if (reduceMotion()) {
      window.location.href = url.href;
      return;
    }
    root.classList.add('site-leaving');
    window.setTimeout(() => {
      window.location.href = url.href;
    }, LEAVE_MS);
  };

  document.addEventListener('click', event => {
    if (event.defaultPrevented || event.button !== 0) return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (skipLink(anchor)) return;
    if (anchor.closest('#legacyDom')) return;

    /* 首页品牌回到 01 主页由 app.mjs 接管，不整页刷新 */
    if (anchor.id === 'brandHome' && document.getElementById('liveView')) return;

    const url = new URL(anchor.href, location.href);
    /* 预览壳查询参数只为验收服务：站内跳转时继续带上，保持三色点与顶栏留位稳定。 */
    if (new URLSearchParams(location.search).has('chromePreview') && !url.searchParams.has('chromePreview')) {
      url.searchParams.set('chromePreview', '1');
    }
    const targetPath = normalizePath(url.pathname);
    const herePath = normalizePath(location.pathname);

    /* 当前页的导航项：只回到顶部，不刷新 */
    if (anchor.matches('.site-tab') && targetPath === herePath && url.search === location.search) {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
      return;
    }

    /* 同文档锚点交给浏览器处理 */
    if (targetPath === herePath && url.search === location.search && url.hash) return;

    /* 同路径同查询的其他链接不做整页淡出，避免无意义的刷新 */
    if (targetPath === herePath && url.search === location.search) {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
      return;
    }

    /* 方案 E 保活切换：主窗 01～04 页之间同文档方向推页，不做整页重载/截图 */
    if (window.PageTransitions && window.PageTransitions.canHandle(url)) {
      event.preventDefault();
      window.PageTransitions.navigate(url, { history: 'push' });
      return;
    }

    event.preventDefault();
    go(url);
  }, true);

  /* 从 bfcache 返回时恢复内容可见 */
  window.addEventListener('pageshow', () => {
    leaving = false;
    root.classList.remove('site-leaving');
    syncScrolled();
  });

  /* 页面在顶部时顶栏完全透明融入底色，滚动后再铺磨砂底。 */
  const syncScrolled = () => {
    root.classList.toggle('site-scrolled', window.scrollY > 4);
  };
  window.addEventListener('scroll', syncScrolled, { passive: true });
  syncScrolled();

  /* 给当前页导航补上无障碍标记（不改动 01/02 的视图状态） */
  try {
    const here = normalizePath(location.pathname);
    document.querySelectorAll('header.site-topbar a.site-tab').forEach(anchor => {
      const url = new URL(anchor.href, location.href);
      if (normalizePath(url.pathname) === here) {
        anchor.setAttribute('aria-current', 'page');
      } else {
        anchor.removeAttribute('aria-current');
      }
    });
  } catch {
    /* 无 JS 或异常时保持静态 HTML 的 is-active */
  }

  /* 右侧滚动条已统一隐藏：页面上下滚动只保留滚轮/触控板。
     输入框、下拉和自带方向键处理的控件不受影响，空格仍可激活按钮。 */
  const scrollKeys = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ']);
  const editableSelector = 'input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="spinbutton"]';
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!scrollKeys.has(event.key)) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target && (target.isContentEditable || target.closest(editableSelector))) return;
    if (event.key === ' ' && target && target.closest('button, summary')) return;
    event.preventDefault();
  }, { passive: false });
})();
