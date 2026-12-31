// 运行：D:\LoL-ADC-Training\runtime\node.exe D:\LoL-ADC-Training\live-coach\tests\no-scrollbar-regression.mjs
// v3.1：取消全部右侧滚动条，页面上下翻页只保留滚轮/触控板。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = rel => fs.readFileSync(new URL(rel, root), 'utf8');
const publicDir = fileURLToPath(new URL('public', root));

const hexCss = read('public/hextech.css');
const fsCss = read('public/feature-search.css');
const stylesCss = read('public/styles.css');
const settingsCss = read('public/settings.css');
const vodCss = read('public/lol-vod.css');
const shellJs = read('public/site-shell.js');
const settingsJs = read('public/settings-ui.js');
const searchJs = read('public/feature-search.js');
const readme = read('README.md');
const pages = ['index.html', 'lol-assistant.html', 'lol-vod.html', 'overlay.html', 'hud.html', 'shop.html'];

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error('FAIL ' + name + (detail ? '：' + detail : ''));
  passed += 1;
  console.log('PASS ' + name);
}

function walkCss(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkCss(full));
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out;
}
function cssBlock(source, selector) {
  const start = source.indexOf(selector);
  if (start < 0) return '';
  const open = source.indexOf('{', start);
  const close = source.indexOf('}', open);
  return open >= 0 && close > open ? source.slice(start, close + 1) : '';
}
function hasOverflow(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(escaped + '[^{}]*\\{[^}]*overflow(?:-[xy])?\\s*:\\s*(?:auto|scroll)').test(source);
}

const cssFiles = walkCss(publicDir).map(file => ({
  file: path.relative(publicDir, file).replace(/\\/g, '/'),
  text: fs.readFileSync(file, 'utf8'),
}));

const globalStart = hexCss.indexOf('/* 所有页面都不显示滚动条');
const globalEnd = hexCss.indexOf('h1, h2, h3', globalStart);
const globalBlock = globalStart >= 0 && globalEnd > globalStart ? hexCss.slice(globalStart, globalEnd) : '';
check('hextech.css 全局隐藏所有滚动条并覆盖旧规则',
  globalBlock.includes('scrollbar-width: none !important;')
  && globalBlock.includes('-ms-overflow-style: none !important;')
  && globalBlock.includes('*::-webkit-scrollbar {')
  && globalBlock.includes('width: 0 !important;')
  && globalBlock.includes('height: 0 !important;')
  && globalBlock.includes('display: none !important;')
  && !/overflow(?:-[xy])?\s*:\s*hidden/.test(globalBlock),
  '全局规则缺失 !important 或误禁用了 overflow');

const thinOffenders = cssFiles.filter(({ text }) => /scrollbar-width:\s*thin/.test(text) || /scrollbar-color\s*:/.test(text));
check('所有 CSS 不再保留细滚动条 / 自定义滚动条着色', thinOffenders.length === 0, thinOffenders.map(item => item.file).join(', '));

const nonzeroBars = [];
for (const { file, text } of cssFiles) {
  for (const match of text.matchAll(/([^{}]*::-webkit-scrollbar[^{}]*)\{([^}]*)\}/g)) {
    if (/(?:^|[;\s])(?:width|height)\s*:\s*([1-9]\d*)px/.test(match[2])) nonzeroBars.push(file + ' :: ' + match[1].trim());
  }
}
check('所有自定义 ::-webkit-scrollbar 宽度为 0 或隐藏', nonzeroBars.length === 0, nonzeroBars.join('; '));

const fsPanel = cssBlock(fsCss, '.fs-panel {');
check('功能搜索面板不再出现 8px 滚动条，仍可滚轮滚动',
  fsPanel.includes('overflow-y: auto')
  && fsPanel.includes('scrollbar-width: none')
  && !fsPanel.includes('width: 8px')
  && /\.fs-panel::-webkit-scrollbar\s*\{[^}]*display:\s*none/.test(fsCss),
  'feature-search.css 仍保留 8px 滚动条');

const containers = [
  ['feature-search.css', fsCss, '.fs-panel'],
  ['lol-vod.css', vodCss, '.lovod-record-list'],
  ['lol-vod.css', vodCss, '.lovod-chart pre'],
  ['lol-vod.css', vodCss, '.lovod-doc-text'],
  ['styles.css', stylesCss, '.picker-results'],
  ['styles.css', stylesCss, '.feed-list'],
  ['styles.css', stylesCss, '.screen-transcript'],
  ['styles.css', stylesCss, '.voice-lab'],
  ['styles.css', stylesCss, '.voice-line-list'],
  ['styles.css', stylesCss, '.econ-panel'],
];
const missingOverflow = containers.filter(([, source, selector]) => !hasOverflow(source, selector)).map(item => item[0] + ' ' + item[2]);
check('原有滚动容器保留 overflow，滚轮仍可滚动',
  missingOverflow.length === 0 && (settingsCss.match(/overflow-y:\s*auto/g) || []).length >= 2,
  '缺少滚动：' + missingOverflow.join(', '));

check('六个页面都引入全局 hextech.css',
  pages.every(page => /\/hextech\.css/.test(read('public/' + page))),
  '有页面未加载全局样式');

check('site-shell.js 仅滚轮翻页：拦截键盘滚动但放行输入、控件与按钮空格',
  shellJs.includes("const scrollKeys = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ']);")
  && shellJs.includes("document.addEventListener('keydown', (event) => {")
  && shellJs.includes('event.defaultPrevented')
  && shellJs.includes('event.isComposing')
  && shellJs.includes('target.closest(editableSelector)')
  && shellJs.includes("event.key === ' ' && target && target.closest('button, summary')")
  && shellJs.includes('event.preventDefault();')
  && /\{ passive: false \}\);/.test(shellJs),
  '键盘滚动守卫缺失');

check('滚轮守卫只在三个主页面加载，设置页签 / 功能搜索仍自行处理方向键',
  pages.slice(0, 3).every(page => read('public/' + page).includes('/site-shell.js'))
  && pages.slice(3).every(page => !read('public/' + page).includes('/site-shell.js'))
  && settingsJs.includes("k !== 'ArrowDown'")
  && settingsJs.includes('e.preventDefault()')
  && searchJs.includes('ArrowDown')
  && searchJs.includes('preventDefault'),
  '守卫范围或原有方向键处理不匹配');

check('README 记录滚动条修订与 35 套测试',
  readme.includes('2.18.0 修订（隐藏全部滚动条')
  && readme.includes('tests/no-scrollbar-regression.mjs')
  && readme.includes('35 套'),
  'README 顶部未同步');
check('版本号保持 3.2', readme.includes('版本：3.3.2') && !readme.includes('版本：2.19'));

console.log(`ALL PASS (${passed} checks)`);
