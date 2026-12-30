/* hextech-theme.js — 运行时调色层（暗 / 亮双主题）
   - 只改颜色，不改布局、文案与功能；布局与组件细节由 hextech.css 负责。
   - 暗色（默认）：黑色主色 #000000 / #070708 / #0E0E10，透白辅色 #F4F4F2 / rgba(255,255,255,*),
     正红强调 #E60012 / #FF4D55。
   - 亮色：暖白主色 #FAF6ED / #FFFDF8，黑色辅色 #111111 / #0B0B0C，蓝色强调 #1B4FD6。
   - 由 settings-core.js 写入 <html data-theme="light|dark">，并调用 window.__hexTheme.apply(mode) 切换。
   - 局内 overlay / hud / shop 三页始终深色，不做浅色映射，直接标记 off。
*/
(function () {
  'use strict';
  var doc = document;
  var win = window;

  /* ── 亮色（暖白 · 黑 · 蓝）语义色 ── */
  var INK = 'rgb(17, 17, 17)';
  var MUTED = 'rgb(87, 83, 76)';
  var TEAL = [30, 122, 75];
  var GREEN = [30, 122, 75];
  var RED = [179, 38, 30];
  var GOLD = [27, 79, 214];
  var PURPLE = [91, 75, 138];
  var GOLD_FILL = [27, 79, 214];
  var PANEL_L = [255, 253, 248];
  var PANEL2_L = [251, 247, 239];
  var PAGE_L = [250, 246, 237];

  /* ── 暗色（黑 · 透白 · 正红）语义色 ── */
  var DK_INK = 'rgb(244, 244, 242)';
  var DK_MUTED = 'rgb(166, 166, 164)';
  var DK_TEAL = [111, 214, 156];
  var DK_GOLD = [255, 77, 85];
  var DK_GREEN = [111, 214, 156];
  var DK_RED = [255, 90, 96];
  var DK_PURPLE = [201, 194, 230];
  var DK_PANEL = [14, 14, 16];
  var DK_PANEL2 = [20, 20, 22];
  var DK_PAGE = [0, 0, 0];
  var DK_GOLD_FILL = [230, 0, 18];

  function clamp(n, lo, hi) { return n < lo ? lo : (n > hi ? hi : n); }

  /* 解析 #rgb/#rgba/#rrggbb/#rrggbbaa、rgb()/rgba() 与 white/black/transparent */
  function parseColor(str) {
    if (!str || typeof str !== 'string') return null;
    var s = str.trim().toLowerCase();
    if (s === 'white') return { r: 255, g: 255, b: 255, a: 1 };
    if (s === 'black') return { r: 0, g: 0, b: 0, a: 1 };
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    var m = /^#([0-9a-f]{3,8})$/.exec(s);
    if (m) {
      var h = m[1];
      if (h.length === 3 || h.length === 4) {
        return {
          r: parseInt(h[0] + h[0], 16), g: parseInt(h[1] + h[1], 16), b: parseInt(h[2] + h[2], 16),
          a: h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1
        };
      }
      if (h.length === 6 || h.length === 8) {
        return {
          r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16),
          a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1
        };
      }
      return null;
    }
    m = /^rgba?\(([^)]+)\)$/.exec(s);
    if (m) {
      var parts = m[1].split(/[\s,\/]+/).filter(function (x) { return x !== ''; });
      if (parts.length < 3) return null;
      function num(x) { return x.slice(-1) === '%' ? parseFloat(x) * 2.55 : parseFloat(x); }
      var a = parts.length >= 4 ? (parts[3].slice(-1) === '%' ? parseFloat(parts[3]) / 100 : parseFloat(parts[3])) : 1;
      if (!isFinite(a)) a = 1;
      return { r: clamp(Math.round(num(parts[0])), 0, 255), g: clamp(Math.round(num(parts[1])), 0, 255), b: clamp(Math.round(num(parts[2])), 0, 255), a: clamp(a, 0, 1) };
    }
    return null;
  }

  function hslOf(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var h = 0, s = 0, l = (max + min) / 2;
    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    return { h: h, s: s, l: l };
  }
  function lumOf(r, g, b) { return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255; }
  function rgba(r, g, b, a) {
    if (a === undefined || a >= 0.995) return 'rgb(' + r + ', ' + g + ', ' + b + ')';
    if (a <= 0) return 'rgba(0, 0, 0, 0)';
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + Math.round(a * 100) / 100 + ')';
  }

  /* ── 前景色映射 ── */
  function mapFg(tok, dark) {
    var c = parseColor(tok);
    if (!c) return tok;
    if (c.a < 0.08) return tok;
    var hs = hslOf(c.r, c.g, c.b);
    var h = hs.h, s = hs.s, lum = lumOf(c.r, c.g, c.b);
    if (dark) {
      if (s < 0.16) {
        if (lum > 0.72) return rgba(244, 244, 242, c.a);
        if (lum > 0.38) return rgba(216, 216, 213, c.a);
        return rgba(244, 244, 242, c.a);
      }
      if (h >= 170 && h <= 260) return rgba(212, 212, 216, c.a);
      if (h >= 75 && h < 170) return rgba(DK_GREEN[0], DK_GREEN[1], DK_GREEN[2], c.a);
      if (h >= 25 && h < 75) return rgba(DK_GOLD[0], DK_GOLD[1], DK_GOLD[2], c.a);
      if (h < 25 || h > 330) return rgba(DK_RED[0], DK_RED[1], DK_RED[2], c.a);
      if (h > 250 && h <= 330) return rgba(DK_PURPLE[0], DK_PURPLE[1], DK_PURPLE[2], c.a);
      return rgba(244, 244, 242, c.a);
    }
    if (s < 0.16) {
      if (lum > 0.9) return rgba(17, 17, 17, clamp(0.42 + c.a * 0.5 + (1 - lum) * 2.0, 0.42, 0.86));
      if (lum > 0.66) return MUTED;
      if (lum > 0.42) return rgba(17, 17, 17, 0.74);
      return INK;
    }
    if (h >= 185 && h <= 265) return rgba(GOLD[0], GOLD[1], GOLD[2], c.a);
    if (h >= 140 && h < 185) return rgba(TEAL[0], TEAL[1], TEAL[2], c.a);
    if (h >= 75 && h < 140) return rgba(GREEN[0], GREEN[1], GREEN[2], c.a);
    if (h >= 25 && h < 75) return rgba(GOLD[0], GOLD[1], GOLD[2], c.a);
    if (h < 25 || h > 330) return rgba(RED[0], RED[1], RED[2], c.a);
    if (h > 250 && h <= 330) return rgba(PURPLE[0], PURPLE[1], PURPLE[2], c.a);
    return INK;
  }

  /* ── 背景色映射 ── */
  function mapBg(tok, dark) {
    var c = parseColor(tok);
    if (!c) return tok;
    if (c.a < 0.02) return tok;
    var hs = hslOf(c.r, c.g, c.b);
    var h = hs.h, s = hs.s, a = c.a, lum = lumOf(c.r, c.g, c.b);
    if (dark) {
      if (s < 0.18) {
        if (lum < 0.2) return a >= 0.9 ? rgba(DK_PANEL[0], DK_PANEL[1], DK_PANEL[2], a) : rgba(255, 255, 255, clamp(a + 0.1, 0.2, 0.86));
        if (lum < 0.52) return a >= 0.9 ? rgba(DK_PANEL2[0], DK_PANEL2[1], DK_PANEL2[2], a) : rgba(255, 255, 255, clamp(a, 0.26, 0.86));
        if (lum > 0.86) return a >= 0.8 ? rgba(DK_PANEL2[0], DK_PANEL2[1], DK_PANEL2[2], a) : rgba(244, 244, 242, clamp(Math.min(0.08, (1 - a) * 0.3), 0.03, 0.08));
        return rgba(DK_PANEL2[0], DK_PANEL2[1], DK_PANEL2[2], clamp(a, 0.36, 0.92));
      }
      if (h >= 185 && h <= 265) {
        if (a >= 0.6) return lum < 0.25 ? rgba(DK_PAGE[0], DK_PAGE[1], DK_PAGE[2], 1) : rgba(DK_PANEL2[0], DK_PANEL2[1], DK_PANEL2[2], 1);
        return rgba(255, 255, 255, clamp(a * 0.5, 0.05, 0.16));
      }
      if (h >= 120 && h < 185) return a >= 0.6 ? rgba(31, 92, 65, 0.92) : rgba(DK_GREEN[0], DK_GREEN[1], DK_GREEN[2], clamp(a * 0.45, 0.1, 0.22));
      if (h >= 25 && h < 75) return a >= 0.6 ? rgba(DK_GOLD_FILL[0], DK_GOLD_FILL[1], DK_GOLD_FILL[2], 0.96) : rgba(DK_GOLD[0], DK_GOLD[1], DK_GOLD[2], clamp(a * 0.45, 0.1, 0.26));
      if (h < 25 || h > 330) return a >= 0.6 ? rgba(74, 18, 22, 0.94) : rgba(DK_RED[0], DK_RED[1], DK_RED[2], clamp(a * 0.45, 0.1, 0.24));
      if (h > 250 && h <= 330) return a >= 0.6 ? rgba(38, 34, 48, 0.94) : rgba(DK_PURPLE[0], DK_PURPLE[1], DK_PURPLE[2], clamp(a * 0.45, 0.1, 0.24));
      return a >= 0.9 ? rgba(DK_PANEL[0], DK_PANEL[1], DK_PANEL[2], 1) : rgba(DK_PANEL2[0], DK_PANEL2[1], DK_PANEL2[2], clamp(a, 0.36, 0.92));
    }
    if (s < 0.18) {
      if (lum < 0.24) return a >= 0.9 ? rgba(PANEL_L[0], PANEL_L[1], PANEL_L[2], 1) : rgba(PANEL_L[0], PANEL_L[1], PANEL_L[2], clamp(a + 0.3, 0.5, 0.92));
      if (lum < 0.52) return a >= 0.72 ? rgba(PANEL2_L[0], PANEL2_L[1], PANEL2_L[2], 1) : rgba(255, 253, 248, clamp(0.35 + a * 0.5, 0.5, 0.92));
      if (lum > 0.82) return 'rgb(255, 253, 248)';
      return rgba(PANEL2_L[0], PANEL2_L[1], PANEL2_L[2], clamp(a, 0.6, 1));
    }
    // 旧样式里的深蓝「表面」在亮色主题下回落为暖白面板（避免整块深青底配深色字不可读）；
    // 低透明度的蓝色仍是强调蓝的强调底色。
    if (h >= 185 && h <= 265) return a >= 0.5 ? (lum < 0.35 ? rgba(PANEL_L[0], PANEL_L[1], PANEL_L[2], 1) : rgba(PANEL2_L[0], PANEL2_L[1], PANEL2_L[2], 1)) : rgba(GOLD[0], GOLD[1], GOLD[2], clamp(a * 0.24, 0.04, 0.12));
    if (h >= 120 && h < 185) return a >= 0.5 ? rgba(GREEN[0], GREEN[1], GREEN[2], 0.92) : rgba(GREEN[0], GREEN[1], GREEN[2], clamp(a * 0.2, 0.05, 0.13));
    if (h >= 25 && h < 75) return a >= 0.5 ? rgba(GOLD_FILL[0], GOLD_FILL[1], GOLD_FILL[2], 0.96) : rgba(GOLD[0], GOLD[1], GOLD[2], clamp(a * 0.2, 0.04, 0.12));
    if (h < 25 || h > 330) return a >= 0.5 ? rgba(RED[0], RED[1], RED[2], 0.92) : rgba(RED[0], RED[1], RED[2], clamp(a * 0.2, 0.04, 0.12));
    if (h > 250 && h <= 330) return a >= 0.5 ? rgba(PURPLE[0], PURPLE[1], PURPLE[2], 0.9) : rgba(PURPLE[0], PURPLE[1], PURPLE[2], clamp(a * 0.2, 0.04, 0.12));
    return lum < 0.4 ? rgba(PANEL_L[0], PANEL_L[1], PANEL_L[2], 1) : rgba(PANEL2_L[0], PANEL2_L[1], PANEL2_L[2], 1);
  }

  /* ── 边框 / 分隔线映射 ── */
  function mapBorder(tok, dark) {
    var c = parseColor(tok);
    if (!c) return tok;
    if (c.a < 0.02) return tok;
    var hs = hslOf(c.r, c.g, c.b);
    var h = hs.h, s = hs.s, a = c.a;
    if (dark) {
      if (s < 0.22) return rgba(255, 255, 255, clamp(a * 0.55, 0.08, 0.26));
      if (h >= 185 && h <= 265) return rgba(255, 255, 255, clamp(a, 0.14, 0.5));
      if (h >= 120 && h < 185) return rgba(DK_GREEN[0], DK_GREEN[1], DK_GREEN[2], clamp(a, 0.3, 0.85));
      if (h >= 25 && h < 75) return rgba(DK_GOLD[0], DK_GOLD[1], DK_GOLD[2], clamp(a, 0.28, 0.85));
      if (h < 25 || h > 330) return rgba(DK_RED[0], DK_RED[1], DK_RED[2], clamp(a, 0.32, 0.9));
      if (h > 250 && h <= 330) return rgba(DK_PURPLE[0], DK_PURPLE[1], DK_PURPLE[2], clamp(a, 0.3, 0.9));
      return rgba(255, 255, 255, clamp(a * 0.55, 0.08, 0.26));
    }
    if (s < 0.22) return rgba(17, 17, 17, clamp(a * 0.42, 0.08, 0.22));
    if (h >= 185 && h <= 265) return rgba(GOLD[0], GOLD[1], GOLD[2], clamp(a * 1.2, 0.22, 0.9));
    if (h >= 120 && h < 185) return rgba(GREEN[0], GREEN[1], GREEN[2], clamp(a * 1.2, 0.22, 0.9));
    if (h >= 25 && h < 75) return rgba(GOLD[0], GOLD[1], GOLD[2], clamp(a, 0.25, 0.85));
    if (h < 25 || h > 330) return rgba(RED[0], RED[1], RED[2], clamp(a * 1.2, 0.25, 0.9));
    if (h > 250 && h <= 330) return rgba(PURPLE[0], PURPLE[1], PURPLE[2], clamp(a, 0.25, 0.9));
    return rgba(17, 17, 17, clamp(a * 0.42, 0.08, 0.22));
  }

  /* ── 渐变按钮/色块的兜底纯色 ── */
  function mapGradientValue(tok, dark) {
    var m = tok.match(/#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)/g);
    if (!m || !m.length) return tok;
    var total = { r: 0, g: 0, b: 0, n: 0, a: 0, lum: 0, s: 0, h: 0 };
    for (var i = 0; i < m.length; i++) {
      var c = parseColor(m[i]);
      if (!c) continue;
      var hs = hslOf(c.r, c.g, c.b);
      total.r += c.r; total.g += c.g; total.b += c.b; total.a += c.a; total.lum += lumOf(c.r, c.g, c.b); total.s += hs.s; total.h += hs.h; total.n++;
    }
    if (!total.n) return tok;
    var n = total.n, a = total.a / n, lum = total.lum / n, s = total.s / n, h = total.h / n;
    if (dark) {
      if (s < 0.2) {
        if (lum > 0.55) return a < 0.5 ? 'rgba(244, 244, 242, 0.05)' : '#141416';
        return a < 0.5 ? 'rgba(244, 244, 242, 0.04)' : '#0E0E10';
      }
      // 红色渐变 = 主按钮（正红底，文字由 --hx-on-gold 固定为白）
      if (h >= 25 && h < 75) return a < 0.5 ? 'rgba(255, 77, 85, 0.14)' : '#E60012';
      // 蓝/青/绿/紫的大面积渐变多为卡片或标题底，映射为纯黑面板。
      if (h >= 175 && h <= 260) return a < 0.5 ? 'rgba(255, 255, 255, 0.08)' : (lum < 0.28 ? '#0E0E10' : '#141416');
      if (h >= 75 && h < 175) return a < 0.5 ? 'rgba(111, 214, 156, 0.12)' : (lum < 0.28 ? '#0E0E10' : '#141416');
      if (h < 25 || h > 330) return a < 0.5 ? 'rgba(255, 90, 96, 0.14)' : (lum < 0.3 ? '#2A1012' : '#4A1216');
      if (h > 250 && h <= 330) return a < 0.5 ? 'rgba(201, 194, 230, 0.12)' : '#18161F';
      return a < 0.5 ? 'rgba(244, 244, 242, 0.05)' : '#141416';
    }
    if (s < 0.2) {
      if (lum > 0.68) return 'rgb(255, 253, 248)';
      return lum < 0.36 ? 'rgb(255, 253, 248)' : 'rgb(251, 247, 239)';
    }
    // 亮色：旧金色渐变（主按钮 / 高亮）→ 强调蓝；旧深蓝/青色卡片渐变 → 暖白面板。
    if (h >= 25 && h < 75) return a < 0.5 ? 'rgba(27, 79, 214, 0.08)' : '#1B4FD6';
    if (h >= 175 && h <= 260) return a < 0.5 ? 'rgba(27, 79, 214, 0.06)' : (lum < 0.45 ? '#FFFDF8' : '#F6F0E4');
    if (h >= 75 && h < 175) return a < 0.5 ? 'rgba(30, 122, 75, 0.07)' : (lum < 0.45 ? '#FFFDF8' : '#F6F0E4');
    if (h < 25 || h > 330) return a < 0.5 ? 'rgba(179, 38, 30, 0.07)' : (lum < 0.45 ? '#FFFDF8' : '#F6F0E4');
    if (h > 250 && h <= 330) return a < 0.5 ? 'rgba(91, 75, 138, 0.07)' : (lum < 0.45 ? '#FFFDF8' : '#F6F0E4');
    return 'rgb(255, 253, 248)';
  }

  var SKIP_RE = /^(--|content|animation|transition|font|grid|background-size|background-position|background-repeat|background-clip|background-origin|background-attachment|filter|backdrop-filter|mask|perspective|transform|translate|rotate|scale|cursor|quotes)/;
  var SKIP_SHEETS = ['hextech.css', 'window-glass.css', 'window-chrome.css', 'settings.css', 'hextech-theme'];
  var colorCache = typeof WeakMap === 'function' ? new WeakMap() : null;
  var touched = [];
  var useDark = false;

  function sheetAllowed(sheet) {
    var href = (sheet && sheet.href) || '';
    for (var i = 0; i < SKIP_SHEETS.length; i++) {
      if (href.indexOf(SKIP_SHEETS[i]) !== -1) return false;
    }
    return true;
  }

  function remember(style, prop, orig) {
    if (!colorCache) return;
    var map = colorCache.get(style);
    if (!map) { map = {}; colorCache.set(style, map); touched.push(style); }
    if (!Object.prototype.hasOwnProperty.call(map, prop)) map[prop] = orig;
  }

  function transformStyle(style) {
    if (!style) return;
    for (var i = 0; i < style.length; i++) {
      var prop = style[i];
      var val = style.getPropertyValue(prop);
      if (!val || SKIP_RE.test(prop)) continue;
      var prio = style.getPropertyPriority(prop);
      try {
        if (prop === 'background-image') {
          if (/gradient\(/i.test(val) && !/url\(/i.test(val)) {
            remember(style, prop, val);
            remember(style, 'background-color', style.getPropertyValue('background-color'));
            style.setProperty(prop, 'none', prio);
            var gv = mapGradientValue(val, useDark);
            if (gv) style.setProperty('background-color', gv, prio);
          }
          continue;
        }
        if (prop === 'background-color') {
          remember(style, prop, val);
          style.setProperty(prop, mapBg(val, useDark), prio);
          continue;
        }
        if (prop === 'color' || prop === '-webkit-text-fill-color' || prop === 'caret-color' || prop === 'fill' || prop === 'stroke' || prop === 'text-decoration-color') {
          remember(style, prop, val);
          style.setProperty(prop, mapFg(val, useDark), prio);
          continue;
        }
        if (/color$/i.test(prop) || /^border/.test(prop) || /^outline/.test(prop) || /^column-rule/.test(prop)) {
          remember(style, prop, val);
          style.setProperty(prop, mapBorder(val, useDark), prio);
          continue;
        }
        if (prop === 'box-shadow' || prop === 'text-shadow' || prop === '-webkit-box-shadow') {
          if (val !== 'none') {
            remember(style, prop, val);
            style.setProperty(prop, 'none', prio);
          }
          continue;
        }
      } catch (e) { /* 单条规则失败不影响其它 */ }
    }
  }

  function restoreAll() {
    for (var i = 0; i < touched.length; i++) {
      var style = touched[i];
      var map = colorCache ? colorCache.get(style) : null;
      if (!map) continue;
      for (var k in map) {
        if (!Object.prototype.hasOwnProperty.call(map, k)) continue;
        try {
          if (map[k] === '' || map[k] == null) style.removeProperty(k);
          else style.setProperty(k, map[k]);
        } catch (e) { /* 忽略只读属性 */ }
      }
    }
  }

  function walk(rules) {
    if (!rules) return;
    for (var i = 0; i < rules.length; i++) {
      var r = rules[i];
      try {
        if (r.type === 1) {
          transformStyle(r.style);
          continue;
        }
        if (r.type === 4 || r.type === 12 || r.type === 3) { walk(r.cssRules); continue; }
        if (r.cssRules && r.type !== 7 && r.type !== 8) walk(r.cssRules);
      } catch (e) { /* 跨域或受限规则跳过 */ }
    }
  }

  function applyAll(mode) {
    useDark = mode === 'dark';
    restoreAll();
    var count = 0;
    for (var i = 0; i < doc.styleSheets.length; i++) {
      var sheet = doc.styleSheets[i];
      if (!sheetAllowed(sheet)) continue;
      var rules = null;
      try { rules = sheet.cssRules; } catch (e) { continue; }
      if (!rules) continue;
      count++;
      walk(rules);
    }
    return count;
  }

  if (/\/(overlay|hud|shop)\.html$/i.test(location.pathname || '')) {
    doc.documentElement.setAttribute('data-hextech-theme', 'off');
    win.__hexThemeSheets = 0;
    win.__hexThemeMode = 'dark';
    win.__hexTheme = { apply: function () { return 0; } };
    return;
  }

  var root = doc.documentElement;
  var initialMode = (root && root.getAttribute('data-theme') === 'light') ? 'light' : 'dark';
  var count = applyAll(initialMode);
  doc.documentElement.setAttribute('data-hextech-theme', 'on');
  win.__hexThemeSheets = count;
  win.__hexThemeMode = initialMode;
  win.__hexTheme = {
    apply: function (mode) {
      var m = mode === 'light' ? 'light' : 'dark';
      var c = applyAll(m);
      win.__hexThemeMode = m;
      win.__hexThemeSheets = c;
      doc.documentElement.setAttribute('data-hextech-theme', 'on');
      return c;
    }
  };
})();
