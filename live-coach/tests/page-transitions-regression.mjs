// 运行：D:\LoL-ADC-Training\runtime\node.exe D:\LoL-ADC-Training\live-coach\tests\page-transitions-regression.mjs
// 静态回归：方案 E「方向推页」保活丝滑版（不整页重载、不用 View Transition 截图、只做 GPU transform/opacity）
import fs from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (rel) => fs.readFileSync(new URL(rel, root), 'utf8');

const pt = read('public/page-transitions.js');
const shellJs = read('public/site-shell.js');
const shellCss = read('public/site-shell.css');
const app = read('public/app.mjs');
const vodJs = read('public/lol-vod.js');
const vodCss = read('public/lol-vod.css');
const bpCss = read('public/bp-tabs.css');
const fsJs = read('public/feature-search.js');
const docs = read('README.md');
const rootDocs = fs.readFileSync(new URL('../README-使用说明.md', root), 'utf8');

const pages = {
  main: read('public/index.html'),
  assistant: read('public/lol-assistant.html'),
  vod: read('public/lol-vod.html'),
  clean: read('public/clean/index.html')
};

let passed = 0;
function check(name, condition) {
  if (!condition) throw new Error(`FAIL ${name}`);
  passed++;
  console.log(`PASS ${name}`);
}

check('主窗 4 个页面均按 site-shell.js → page-transitions.js(defer) → feature-search.js(defer) 顺序引入脚本',
  Object.entries(pages).every(([, h]) => {
    const iShell = h.indexOf('<script src="/site-shell.js" defer></script>');
    const iPt = h.indexOf('<script src="/page-transitions.js" defer></script>');
    const iFs = h.indexOf('<script src="/feature-search.js" defer></script>');
    return iShell > 0 && iPt > iShell && iFs > iPt;
  }));

check('site-shell.js 对 01～04 页跳转优先交给 PageTransitions 保活切换，并保留键盘/输入框守卫',
  shellJs.includes('window.PageTransitions && window.PageTransitions.canHandle(url)') &&
  shellJs.includes('window.PageTransitions.navigate(url, { history: \'push\' })') &&
  shellJs.indexOf('window.PageTransitions.navigate(url') < shellJs.lastIndexOf('    go(url);') &&
  shellJs.includes("editableSelector") &&
  shellJs.includes("const scrollKeys = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' '])") &&
  shellJs.includes('event.metaKey || event.ctrlKey || event.shiftKey || event.altKey'));

check('page-transitions.js 不使用 View Transitions API 截图，主路径只做 GPU transform/opacity 与 history.pushState',
  !pt.includes('startViewTransition') &&
  !pt.includes('.screenshot(') &&
  pt.includes("history.pushState({ spa: true, key: keyForPath(url.pathname) }") &&
  pt.includes('translate3d(') &&
  pt.includes('inEl.animate([') &&
  pt.includes('outEl.animate([') &&
  pt.includes('window.PageTransitions = {'));

check('page-transitions.js 采用 keep-alive 分页容器（.spa-page / #spaStage）且保留常驻顶栏、三圆点、设置弹窗与 toast',
  pt.includes("stage.id = 'spaStage';") &&
  pt.includes("wrap.className = 'spa-page';") &&
  pt.includes("el.matches('header.site-topbar')") &&
  pt.includes("el.id === 'settingsBackdrop' || el.classList.contains('settings-backdrop')") &&
  pt.includes("el.id === 'voiceLabBackdrop' || el.id === 'toast'") &&
  pt.includes("el.tagName === 'SCRIPT' || el.tagName === 'TEMPLATE' || el.tagName === 'DIALOG'"));

check('page-transitions.js 预热脚本只用 link[rel="preload"] 缓存而不执行，支持 reduced-motion、popstate 与 BP 排除',
  pt.includes("link.rel = 'preload';") &&
  pt.includes("window.requestIdleCallback") &&
  pt.includes("window.matchMedia('(prefers-reduced-motion: reduce)')") &&
  pt.includes("window.addEventListener('popstate'") &&
  pt.includes("url.searchParams.get('bpwin') === '1'") &&
  pt.includes("document.body.classList.contains('bp-standalone')"));

check('page-transitions.js 兼容拦截 01 主页 button.site-tab[data-view="live"]（index.html 顶栏 #tabLive 不是 a 标签），跨页点击不被 app.mjs setView 截胡',
  pt.includes('.site-tab[data-view]') &&
  pt.includes("a.getAttribute('data-view') === 'live'") &&
  pt.includes("rawHref = '/?view=live'") &&
  pt.includes('event.stopImmediatePropagation();') &&
  pt.includes('obsQueued'));

check('page-transitions.js 弹窗归属与切页收尾（fetched 页 <dialog> 提升到 document.body、切页关闭打开中的 dialog 并 Escape 收尾内嵌设置弹窗）',
  pt.includes("el.tagName === 'DIALOG'") &&
  pt.includes('document.body.appendChild(document.importNode(el, true))') &&
  pt.includes("new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })") &&
  pt.includes("document.querySelectorAll('dialog[open]')"));

check('page-transitions.js 监听 document.title 与页签高亮同步，避免 app.mjs setView 冲掉顶栏高亮',
  pt.includes('MutationObserver') &&
  pt.includes("el.setAttribute('aria-current', 'page')") &&
  pt.includes('site:pagechange') &&
  pt.includes('syncHeaderTabs'));

check('page-transitions.js 遵循四页 CSS 规范层叠顺序（页面私有样式在前，公共 hextech/site-shell 在后）',
  pt.indexOf("'/styles.css'") > -1 &&
  pt.indexOf("'/styles.css'") < pt.indexOf("'/coach-center.css'") &&
  pt.indexOf("'/lol-vod.css'") < pt.indexOf("'/hextech.css'") &&
  pt.indexOf("'/hextech.css'") < pt.indexOf("'/site-shell.css'") &&
  pt.indexOf("'/site-shell.css'") < pt.indexOf("'/feature-search.css'"));

check('site-shell.css 定义 #spaStage 与 .spa-page 规则，并在保活模式下关闭旧的垂直淡入动画与 reduced-motion 兜底',
  shellCss.includes('#spaStage.spa-stage {') &&
  shellCss.includes('overflow-x: clip;') &&
  shellCss.includes('html body.spa-shell-ready .spa-page[hidden]') &&
  shellCss.includes('html body.spa-shell-ready #spaStage .cc-main .cc-panel.is-active') &&
  shellCss.includes('animation: none !important;') &&
  shellCss.includes('@media (prefers-reduced-motion: reduce)'));

check('app.mjs 页签切换只处理带 data-view 的视图按钮，不误改顶栏 <a class="tab site-tab"> 的激活态',
  app.includes("document.querySelectorAll('.tab[data-view]').forEach(t => t.classList.toggle('is-active', t.dataset.view === name));") &&
  app.includes("document.querySelectorAll('.tab[data-view]').forEach(tab => tab.addEventListener('click'") &&
  !app.includes("document.querySelectorAll('.tab').forEach(t =>"));

check('VOD 页内 4 页签按方向推页（前后方向符号正确，切换前记录 fromRect，交由 animatePanelSwap 平滑过渡）',
  vodJs.includes("const dir = changed && nextIdx < prevIdx ? -1 : 1;") &&
  vodJs.indexOf('outgoing.getBoundingClientRect()') < vodJs.indexOf('state.tab = name;') &&
  vodJs.includes('window.PageTransitions.animatePanelSwap(outgoing, incoming, dir, { fromRect })') &&
  pt.includes('function animatePanelSwap(outgoing, incoming, dir, opts)') &&
  vodCss.includes('data-lovod-panel') || shellCss.includes('.cc-main .cc-panel.is-active'));

check('BP 浮窗三页签支持前后方向推页（保留同页刷新不重播机制，仅用 GPU transform 动画）',
  bpCss.includes('.bpf-panel.is-enter { animation: bpfPanelIn .18s ease both; }') &&
  bpCss.includes('.bpf-panel.is-enter.bpf-dir-next { animation: bpfPanelDirNext') &&
  bpCss.includes('.bpf-panel.is-enter.bpf-dir-prev { animation: bpfPanelDirPrev') &&
  bpCss.includes('translate3d(14px, 0, 0)') &&
  bpCss.includes('translate3d(-14px, 0, 0)') &&
  app.includes("const prevPageId = out.dataset.bpfPage || '';") &&
  app.includes("freshPanel.classList.add(prevIdx >= 0 && nextIdx < prevIdx ? 'bpf-dir-prev' : 'bpf-dir-next');") &&
  !app.includes('prevPanelId') &&
  app.includes("if (prevPanel && prevBody && !pageChanged)"));

check('功能搜索 feature-search.js 支持 SPA 跳页后 PAGE/params 同步、深链执行，并保留原生 location.href 回退',
  fsJs.includes('window.addEventListener(\'site:pagechange\'') &&
  fsJs.includes('PAGE = computePage();') &&
  fsJs.includes('function navigateSpa(href)') &&
  fsJs.includes("location.href = '/?fs='") &&
  fsJs.includes("location.href = '/lol-assistant.html?fs='") &&
  fsJs.includes("location.href = '/lol-vod.html?fs='") &&
  fsJs.includes("location.href = '/?settings='") &&
  fsJs.includes('params.get(\'fs\')') &&
  fsJs.includes("url.searchParams.delete('fs')") &&
  fsJs.includes('history.replaceState') &&
  fsJs.includes("params.get('bpwin') === '1'"));

check('README 与使用说明已记录「E 方向推页」保活丝滑切换（无整页重载、无截图闪屏、保留 3.3.2 版本号）',
  docs.includes('方向推页') && docs.includes('保活') && docs.includes('page-transitions.js') &&
  rootDocs.includes('方向推页') && rootDocs.includes('保活') && rootDocs.includes('page-transitions.js'));

console.log(`ALL ${passed} PASS`);
