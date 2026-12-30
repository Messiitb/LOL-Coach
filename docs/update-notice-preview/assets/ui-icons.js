/* LOL Coach 极简线性图标集（圆润版：24×24 网格，2px 圆头圆角描边，currentColor 自动适配浅/深主题）。
 * 用法：
 *   静态：<button data-ui-icon="settings">设置</button>（前置图标）
 *         <button data-ui-icon-end="chevron-right">查看</button>（后置图标）
 *   动态：模板重新渲染 innerHTML 后，MutationObserver 会自动补回图标。
 *   取值：window.LOLIcons.svg(name)、window.LOLIcons.hydrate(element)。
 */
(function () {
  'use strict';

  var ICONS = {
    "settings": "<path d=\"M 11.01 3.04 L 12.99 3.04 Q 13.58 3.04 13.82 3.58 L 14.33 4.74 Q 14.68 5.53 15.48 5.22 L 16.67 4.76 Q 17.22 4.55 17.63 4.96 L 19.04 6.37 Q 19.45 6.78 19.24 7.33 L 18.78 8.52 Q 18.47 9.32 19.26 9.67 L 20.42 10.18 Q 20.96 10.42 20.96 11.01 L 20.96 12.99 Q 20.96 13.58 20.42 13.82 L 19.26 14.33 Q 18.47 14.68 18.78 15.48 L 19.24 16.67 Q 19.45 17.22 19.04 17.63 L 17.63 19.04 Q 17.22 19.45 16.67 19.24 L 15.48 18.78 Q 14.68 18.47 14.33 19.26 L 13.82 20.42 Q 13.58 20.96 12.99 20.96 L 11.01 20.96 Q 10.42 20.96 10.18 20.42 L 9.67 19.26 Q 9.32 18.47 8.52 18.78 L 7.33 19.24 Q 6.78 19.45 6.37 19.04 L 4.96 17.63 Q 4.55 17.22 4.76 16.67 L 5.22 15.48 Q 5.53 14.68 4.74 14.33 L 3.58 13.82 Q 3.04 13.58 3.04 12.99 L 3.04 11.01 Q 3.04 10.42 3.58 10.18 L 4.74 9.67 Q 5.53 9.32 5.22 8.52 L 4.76 7.33 Q 4.55 6.78 4.96 6.37 L 6.37 4.96 Q 6.78 4.55 7.33 4.76 L 8.52 5.22 Q 9.32 5.53 9.67 4.74 L 10.18 3.58 Q 10.42 3.04 11.01 3.04 Z\"/><circle cx=\"12\" cy=\"12\" r=\"2.9\"/>",
    "close": "<path d=\"M6.4 6.4l11.2 11.2M17.6 6.4L6.4 17.6\"/>",
    "more": "<circle cx=\"5.2\" cy=\"12\" r=\"1.5\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"12\" cy=\"12\" r=\"1.5\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"18.8\" cy=\"12\" r=\"1.5\" fill=\"currentColor\" stroke=\"none\"/>",
    "check": "<path d=\"M5 12.4l4.7 4.7L19 7.4\"/>",
    "plus": "<path d=\"M12 5.6v12.8M5.6 12h12.8\"/>",
    "minus": "<path d=\"M5.6 12h12.8\"/>",
    "play": "<path d=\"M 12.78 8.1 L 15.49 9.8 Q 19 12 15.49 14.2 L 12.78 15.9 Q 8.8 18.4 8.8 13.7 L 8.8 10.3 Q 8.8 5.6 12.78 8.1 Z\"/>",
    "stop": "<rect x=\"5.6\" y=\"5.6\" width=\"12.8\" height=\"12.8\" rx=\"4\"/>",
    "refresh": "<path d=\"M20 12a8 8 0 1 1-2.3-5.7\"/><path d=\"M20 4.8v4.2h-4.2\"/>",
    "undo": "<path d=\"M9 5.4L4.8 9.6 9 13.8\"/><path d=\"M4.8 9.6H14a5.4 5.4 0 0 1 0 10.8h-2.6\"/>",
    "trash": "<path d=\"M4.8 7.2h14.4\"/><path d=\"M9.4 7.2V5.6c0-.9.7-1.6 1.6-1.6h2c.9 0 1.6.7 1.6 1.6v1.6\"/><path d=\"M6.6 7.2l.8 11c.06 1 .9 1.8 1.9 1.8h5.4c1 0 1.84-.8 1.9-1.8l.8-11\"/><path d=\"M10 11v4.4M14 11v4.4\"/>",
    "zap": "<path d=\"M 10.88 5.95 L 6.71 11.27 Q 5.2 13.2 7.65 13.2 L 8.5 13.2 Q 10.3 13.2 10.3 15 L 10.3 17.26 Q 10.3 21 12.7 18.12 L 17.23 12.68 Q 18.8 10.8 16.35 10.8 L 15.39 10.8 Q 13.7 10.8 13.59 9.12 L 13.44 6.74 Q 13.2 3 10.88 5.95 Z\"/>",
    "download": "<path d=\"M12 4.2v10.6\"/><path d=\"M7.6 10.6L12 15l4.4-4.4\"/><path d=\"M4.8 19.2h14.4\"/>",
    "upload": "<path d=\"M12 15V4.2\"/><path d=\"M7.6 8.6L12 4.2l4.4 4.4\"/><path d=\"M4.8 19.2h14.4\"/>",
    "eye": "<path d=\"M2.8 12s3.4-6.2 9.2-6.2S21.2 12 21.2 12 17.8 18.2 12 18.2 2.8 12 2.8 12z\"/><circle cx=\"12\" cy=\"12\" r=\"2.7\"/>",
    "eye-off": "<path d=\"M4.2 4.2l15.6 15.6\"/><path d=\"M9.7 6A9.9 9.9 0 0 1 12 5.8c5.8 0 9.2 6.2 9.2 6.2a16.6 16.6 0 0 1-3 3.9M6.4 7.6A16 16 0 0 0 2.8 12S6.2 18.2 12 18.2c1.4 0 2.6-.3 3.8-.8\"/><path d=\"M9.9 9.9a3 3 0 0 0 4.2 4.2\"/>",
    "pin": "<path d=\"M12 20.8c-.3 0-.6-.1-.8-.3-3.4-3.4-5.4-6.1-5.4-8.9a6.2 6.2 0 1 1 12.4 0c0 2.8-2 5.5-5.4 8.9-.2.2-.5.3-.8.3z\"/><circle cx=\"12\" cy=\"11.4\" r=\"2.2\"/>",
    "popout": "<rect x=\"4\" y=\"8.2\" width=\"12\" height=\"12\" rx=\"3\"/><path d=\"M14.8 4.4h4.8v4.8M19.6 4.4l-8 8\"/>",
    "exit": "<path d=\"M10.2 4.8H7.4A2.2 2.2 0 0 0 5.2 7v10a2.2 2.2 0 0 0 2.2 2.2h2.8\"/><path d=\"M9.8 12h9.6M15.6 8.2l3.8 3.8-3.8 3.8\"/>",
    "power": "<path d=\"M12 3.6v7.6\"/><path d=\"M7.4 6.8a7.4 7.4 0 1 0 9.2 0\"/>",
    "swap": "<path d=\"M4.8 8.6h14M14.8 4.6l4 4-4 4\"/><path d=\"M19.2 15.4h-14M9.2 11.4l-4 4 4 4\"/>",
    "bell": "<path d=\"M6.2 16.2V10a5.8 5.8 0 0 1 11.6 0v6.2l1.6 1.6c.5.5.2 1.4-.6 1.4H5.2c-.8 0-1.1-.9-.6-1.4z\"/><path d=\"M9.8 20.2a2.1 2.1 0 0 0 4.4 0\"/>",
    "bell-off": "<path d=\"M6.2 16.2V10a5.8 5.8 0 0 1 9.6-4.4\"/><path d=\"M17.8 11.4v4.8l1.6 1.6c.5.5.2 1.4-.6 1.4H7\"/><path d=\"M9.8 20.2a2.1 2.1 0 0 0 4.4 0\"/><path d=\"M4.4 4.4l15.2 15.2\"/>",
    "chevron-right": "<path d=\"M9.4 5.8l6 6.2-6 6.2\"/>",
    "chevron-down": "<path d=\"M5.8 9.4l6.2 6 6.2-6\"/>",
    "arrow-right": "<path d=\"M4.6 12h14.2M13.6 6.2l5.6 5.8-5.6 5.8\"/>",
    "arrow-left": "<path d=\"M19.4 12H5.2M10.4 6.2L4.8 12l5.6 5.8\"/>",
    "volume": "<path d=\"M4.2 9.6h2.4c.3 0 .6-.1.8-.3l3.4-3c.6-.5 1.5-.1 1.5.7v10c0 .8-.9 1.2-1.5.7l-3.4-3c-.2-.2-.5-.3-.8-.3H4.2c-.7 0-1.2-.5-1.2-1.2v-2.4c0-.7.5-1.2 1.2-1.2z\"/><path d=\"M14.9 9.6a3.6 3.6 0 0 1 0 4.8\"/><path d=\"M17.6 7a7.4 7.4 0 0 1 0 10\"/>",
    "mic": "<rect x=\"8.8\" y=\"3\" width=\"6.4\" height=\"11.2\" rx=\"3.2\"/><path d=\"M5.8 11.8a6.2 6.2 0 0 0 12.4 0\"/><path d=\"M12 18v2.6M9.4 20.6h5.2\"/>",
    "scan": "<path d=\"M4 9.2V7A3 3 0 0 1 7 4h2.2M14.8 4H17a3 3 0 0 1 3 3v2.2M20 14.8V17a3 3 0 0 1-3 3h-2.2M9.2 20H7a3 3 0 0 1-3-3v-2.2\"/><path d=\"M7.6 12h8.8\"/>",
    "broadcast": "<circle cx=\"12\" cy=\"12\" r=\"1.6\" fill=\"currentColor\" stroke=\"none\"/><path d=\"M8.4 8.4a5.1 5.1 0 0 0 0 7.2M15.6 8.4a5.1 5.1 0 0 1 0 7.2\"/><path d=\"M5.4 5.4a9.3 9.3 0 0 0 0 13.2M18.6 5.4a9.3 9.3 0 0 1 0 13.2\"/>",
    "user": "<circle cx=\"12\" cy=\"8.3\" r=\"3.6\"/><path d=\"M5.4 19.8c.3-3.5 3.1-5.6 6.6-5.6s6.3 2.1 6.6 5.6\"/>",
    "users": "<circle cx=\"9.2\" cy=\"8.6\" r=\"3.2\"/><path d=\"M3.2 19.4c.3-3.1 2.8-5.1 6-5.1s5.7 2 6 5.1\"/><path d=\"M15.4 5.9a3.2 3.2 0 0 1 0 5.5\"/><path d=\"M17.6 14.6c1.9.6 3.3 2.2 3.5 4.6\"/>",
    "search": "<circle cx=\"10.6\" cy=\"10.6\" r=\"6\"/><path d=\"M15.2 15.2l4.8 4.8\"/>",
    "book": "<path d=\"M5.8 5.4c0-1.1.9-2 2-2h10.6c.3 0 .6.3.6.6v13.6H7.8c-1.1 0-2 .9-2 2\"/><path d=\"M5.8 5.4v13.2c0 1.1.9 2 2 2h11.2\"/><path d=\"M8.8 8.2h6.4\"/>",
    "home": "<path d=\"M4 11.2l7-5.7c.6-.5 1.4-.5 2 0l7 5.7\"/><path d=\"M6.2 9.6V19c0 .8.6 1.4 1.4 1.4h8.8c.8 0 1.4-.6 1.4-1.4V9.6\"/><path d=\"M9.8 20.4v-5.2c0-.4.3-.7.7-.7h3c.4 0 .7.3.7.7v5.2\"/>",
    "database": "<ellipse cx=\"12\" cy=\"6.2\" rx=\"6.8\" ry=\"3\"/><path d=\"M5.2 6.2v5.6c0 1.7 3 3 6.8 3s6.8-1.3 6.8-3V6.2\"/><path d=\"M5.2 11.8v6c0 1.7 3 3 6.8 3s6.8-1.3 6.8-3v-6\"/>",
    "trending": "<path d=\"M 4.4 16.8 L 8.34 12.7 Q 9.4 11.6 10.48 12.68 L 11.74 13.94 Q 12.8 15 13.86 13.94 L 19.4 8.4\"/><path d=\"M14.8 8.4h4.8v4.8\"/>",
    "chart": "<path d=\"M4.2 19.4h15.6\"/><path d=\"M 5.4 15.2 L 8.68 11.61 Q 9.6 10.6 10.63 11.5 L 11.78 12.51 Q 12.8 13.4 13.73 12.41 L 18.4 7.4\"/>",
    "list": "<path d=\"M8.6 6.6h10.8M8.6 12h10.8M8.6 17.4h10.8\"/><circle cx=\"4.4\" cy=\"6.6\" r=\"1.1\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"4.4\" cy=\"12\" r=\"1.1\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"4.4\" cy=\"17.4\" r=\"1.1\" fill=\"currentColor\" stroke=\"none\"/>",
    "file-text": "<path d=\"M7 4h6.6l4.8 4.8V18c0 1.3-1 2.3-2.3 2.3H7c-1.3 0-2.3-1-2.3-2.3V6.3C4.7 5 5.7 4 7 4z\"/><path d=\"M13.6 4v3.2c0 .9.7 1.6 1.6 1.6h3.2\"/><path d=\"M8.8 12.2h5.6M8.8 15.6h5.6\"/>",
    "film": "<rect x=\"3.6\" y=\"5\" width=\"16.8\" height=\"14\" rx=\"3\"/><path d=\"M7.6 5v14M16.4 5v14M3.6 9.6h4M3.6 14.4h4M16.4 9.6h4M16.4 14.4h4\"/>",
    "layout": "<rect x=\"3.6\" y=\"4.6\" width=\"16.8\" height=\"14.8\" rx=\"3\"/><path d=\"M3.6 9.6h16.8M9.4 9.6v9.8\"/>",
    "dashboard": "<rect x=\"4\" y=\"4\" width=\"6.4\" height=\"6.4\" rx=\"2.4\"/><rect x=\"13.6\" y=\"4\" width=\"6.4\" height=\"6.4\" rx=\"2.4\"/><rect x=\"4\" y=\"13.6\" width=\"6.4\" height=\"6.4\" rx=\"2.4\"/><rect x=\"13.6\" y=\"13.6\" width=\"6.4\" height=\"6.4\" rx=\"2.4\"/>",
    "grid": "<rect x=\"3.8\" y=\"5\" width=\"4.8\" height=\"4.8\" rx=\"1.8\"/><rect x=\"9.6\" y=\"5\" width=\"4.8\" height=\"4.8\" rx=\"1.8\"/><rect x=\"15.4\" y=\"5\" width=\"4.8\" height=\"4.8\" rx=\"1.8\"/><rect x=\"3.8\" y=\"14.2\" width=\"4.8\" height=\"4.8\" rx=\"1.8\"/><rect x=\"9.6\" y=\"14.2\" width=\"4.8\" height=\"4.8\" rx=\"1.8\"/><rect x=\"15.4\" y=\"14.2\" width=\"4.8\" height=\"4.8\" rx=\"1.8\"/>",
    "frame": "<path d=\"M4 9.2V7.2A3.2 3.2 0 0 1 7.2 4h2M14.8 4h2A3.2 3.2 0 0 1 20 7.2v2M20 14.8v2A3.2 3.2 0 0 1 16.8 20h-2M9.2 20H7.2A3.2 3.2 0 0 1 4 16.8v-2\"/><circle cx=\"12\" cy=\"12\" r=\"2\" fill=\"currentColor\" stroke=\"none\"/>",
    "layers": "<path d=\"M 12.91 3.9 L 17.36 6.33 Q 20.4 8 17.36 9.67 L 12.91 12.1 Q 12 12.6 11.09 12.1 L 6.64 9.67 Q 3.6 8 6.64 6.33 L 11.09 3.9 Q 12 3.4 12.91 3.9 Z\"/><path d=\"M 3.8 12.2 L 11.27 16.03 Q 12 16.4 12.73 16.03 L 20.2 12.2\"/><path d=\"M 3.8 16.2 L 11.27 20.03 Q 12 20.4 12.73 20.03 L 20.2 16.2\"/>",
    "radar": "<circle cx=\"12\" cy=\"12\" r=\"8.4\"/><circle cx=\"12\" cy=\"12\" r=\"4.4\"/><path d=\"M12 12l5.8-5.8\"/><circle cx=\"15.2\" cy=\"15.2\" r=\"1.1\" fill=\"currentColor\" stroke=\"none\"/>",
    "compass": "<circle cx=\"12\" cy=\"12\" r=\"8.4\"/><path d=\"M 14.97 10.18 L 13.36 12.93 Q 13.2 13.2 12.93 13.36 L 10.18 14.97 Q 7.4 16.6 9.03 13.82 L 10.64 11.07 Q 10.8 10.8 11.07 10.64 L 13.82 9.03 Q 16.6 7.4 14.97 10.18 Z\"/>",
    "map": "<path d=\"M 4.96 6.16 L 8.5 4.83 Q 9.1 4.6 9.71 4.8 L 14.48 6.39 Q 15.1 6.6 15.71 6.36 L 17.75 5.56 Q 20.2 4.6 20.2 7.23 L 20.2 16.17 Q 20.2 17.4 19.06 17.85 L 15.71 19.16 Q 15.1 19.4 14.48 19.19 L 9.71 17.6 Q 9.1 17.4 8.5 17.63 L 6.24 18.48 Q 3.8 19.4 3.8 16.8 L 3.8 7.84 Q 3.8 6.6 4.96 6.16 Z\"/><path d=\"M9.1 5.7v10.6M15.1 7.7v10.6\"/>",
    "activity": "<path d=\"M 3.2 12 L 5.44 12 Q 6.8 12 7.3 10.73 L 8.15 8.57 Q 9.4 5.4 10.61 8.58 L 13.19 15.42 Q 14.4 18.6 15.65 15.43 L 16.5 13.27 Q 17 12 18.36 12 L 20.8 12\"/>",
    "plug": "<path d=\"M6.8 7.2h10.4v4c0 2.9-2.3 5.2-5.2 5.2s-5.2-2.3-5.2-5.2z\"/><path d=\"M9.2 3.8v3.4M14.8 3.8v3.4\"/><path d=\"M12 16.4v4\"/>",
    "cube": "<path d=\"M 12.95 3.54 L 19.05 7.05 Q 20 7.6 20 8.7 L 20 15.3 Q 20 16.4 19.05 16.95 L 12.95 20.46 Q 12 21 11.05 20.46 L 4.95 16.95 Q 4 16.4 4 15.3 L 4 8.7 Q 4 7.6 4.95 7.05 L 11.05 3.54 Q 12 3 12.95 3.54 Z\"/><path d=\"M6.2 7.4l5.8 3.4 5.8-3.4M12 10.8v8.6\"/>",
    "bag": "<path d=\"M6.2 8.6h11.6c1.2 0 2.1.9 2.2 2l.6 7.5c.1 1.3-.9 2.5-2.2 2.5H5.6c-1.3 0-2.3-1.2-2.2-2.5l.6-7.5c.1-1.1 1-2 2.2-2z\"/><path d=\"M8.6 8.6V7.2a3.4 3.4 0 0 1 6.8 0v1.4\"/>",
    "spark": "<path d=\"M12 3.2C12.6 8 16 11.4 20.8 12 16 12.6 12.6 16 12 20.8 11.4 16 8 12.6 3.2 12 8 11.4 11.4 8 12 3.2Z\"/>",
    "duel": "<path d=\"M5 4.6C9.4 7.4 13.8 12 18.8 19.4\"/><path d=\"M19 4.6C14.6 7.4 10.2 12 5.2 19.4\"/><path d=\"M3.8 13.8l4.8 5M20.2 13.8l-4.8 5\"/>",
    "sliders": "<path d=\"M4.2 7.2h8.4M17.6 7.2h2.2M4.2 12h2.6M11 12h8.8M4.2 16.8h10.6M19.4 16.8h.4\"/><circle cx=\"15\" cy=\"7.2\" r=\"2.2\"/><circle cx=\"9\" cy=\"12\" r=\"2.2\"/><circle cx=\"17\" cy=\"16.8\" r=\"2.2\"/>",
    "contrast": "<circle cx=\"12\" cy=\"12\" r=\"8.4\"/><path d=\"M12 3.6v16.8\"/><path d=\"M12 3.6a8.4 8.4 0 0 1 0 16.8z\" fill=\"currentColor\" stroke=\"none\"/>",
    "info": "<circle cx=\"12\" cy=\"12\" r=\"8.4\"/><path d=\"M12 11.2v5.2\"/><circle cx=\"12\" cy=\"7.8\" r=\"1.2\" fill=\"currentColor\" stroke=\"none\"/>"
  };

  function svg(name, extraClass) {
    var inner = ICONS[name];
    if (!inner) return '';
    return '<svg class="ui-ic' + (extraClass ? ' ' + extraClass : '') + '" data-ui-icon-name="' + name +
      '" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
      inner + '</svg>';
  }

  function syncOne(el, attr, atEnd) {
    var name = el.getAttribute(attr);
    var selector = ':scope > .ui-ic' + (atEnd ? '.ui-ic-end' : ':not(.ui-ic-end)');
    var cur = el.querySelector(selector);
    if (!name || !ICONS[name]) {
      if (cur) cur.remove();
      return;
    }
    if (cur && cur.getAttribute('data-ui-icon-name') === name) return;
    if (cur) cur.remove();
    el.insertAdjacentHTML(atEnd ? 'beforeend' : 'afterbegin', svg(name, atEnd ? 'ui-ic-end' : ''));
  }

  function hydrate(el) {
    if (!el || el.nodeType !== 1) return;
    var lead = el.getAttribute('data-ui-icon');
    var tail = el.getAttribute('data-ui-icon-end');
    if (!lead && !tail) return;
    if (lead) syncOne(el, 'data-ui-icon', false);
    if (tail) syncOne(el, 'data-ui-icon-end', true);
    el.classList.add('has-ui-ic');
  }

  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.hasAttribute('data-ui-icon') || root.hasAttribute('data-ui-icon-end')) hydrate(root);
    if (!root.querySelectorAll) return;
    var nodes = root.querySelectorAll('[data-ui-icon],[data-ui-icon-end]');
    for (var i = 0; i < nodes.length; i++) hydrate(nodes[i]);
  }

  function watch() {
    scan(document.body || document.documentElement);
    if (typeof MutationObserver === 'undefined') return;
    var mo = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var m = mutations[i];
        if (m.type === 'attributes') {
          hydrate(m.target);
        } else {
          for (var j = 0; j < m.addedNodes.length; j++) {
            var n = m.addedNodes[j];
            if (n.nodeType !== 1) continue;
            if (n.classList && n.classList.contains('ui-ic')) continue;
            scan(n);
            var host = n.closest && n.closest('[data-ui-icon],[data-ui-icon-end]');
            if (host) hydrate(host);
          }
        }
      }
    });
    mo.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-ui-icon', 'data-ui-icon-end']
    });
  }

  window.LOLIcons = { ICONS: ICONS, svg: svg, hydrate: hydrate, scan: scan };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true });
  else watch();
})();
