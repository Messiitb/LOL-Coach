// 运行：runtime\node.exe live-coach\tests\bp-tabs-regression.mjs
// 纯静态回归：2026-12-30 BP 独立窗（?bpwin=1）顶部改为与首页模式切换 / 局内浮窗同一设计语言的
// 胶囊分段页签：01 推荐BP / 02 对位分路 / 03 历史战绩。只改顶部选项与样式，不改数据源与其它窗口。
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../public/app.mjs', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/bp-tabs.css', import.meta.url), 'utf8');
const shellCss = fs.readFileSync(new URL('../public/site-shell.css', import.meta.url), 'utf8');
const hexCss = fs.readFileSync(new URL('../public/hextech.css', import.meta.url), 'utf8');
const desktop = fs.readFileSync(new URL('../../desktop/src/LoLCoachDesktop.cs', import.meta.url), 'utf8');
const docs = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error(`FAIL ${name}${detail ? '：' + detail : ''}`);
  passed++;
  console.log(`PASS ${name}`);
}

check('BP 独立窗只有三个页签：推荐BP / 对位分路 / 历史战绩',
  app.includes('const BP_FLOAT_PAGES = [') &&
  app.includes("{ id: 'rec', num: '01', label: '推荐BP' }") &&
  app.includes("{ id: 'lanes', num: '02', label: '对位分路' }") &&
  app.includes("{ id: 'history', num: '03', label: '历史战绩' }") &&
  !app.includes("id: 'allies'") && !app.includes('队友战绩'));
check('页签是胶囊分段控件并带 tablist / tab / tabpanel 语义与 aria',
  app.includes('<nav class="bpf-tabs" role="tablist" aria-label="BP 实时教练页面">') &&
  app.includes('role="tab"') && app.includes('aria-selected=') && app.includes('aria-controls="bpfPanel"') &&
  app.includes('tabindex="${p.id === bpFloatPage ? \'0\' : \'-1\'}"') &&
  app.includes('role="tabpanel"') && app.includes('aria-labelledby="bpfTab-${bpFloatPage}"'));
check('独立窗仍走 renderBpCompact 入口，内部转到 renderBpFloat；已删除独立对位分路小窗与旧 renderBpLanes',
  app.includes('if (bpStandalone) { renderBpCompact(state, out); return; }') &&
  app.includes('if (!bpFloatRaw) { renderBpFloat(state, out); return; }') &&
  app.includes('function renderBpFloat(state, out, opts = {})') &&
  app.includes('function renderBpCompact(state, out)') &&
  !app.includes('function renderBpLanes') && !app.includes('lanesStandalone'));
check('页签切换只重绘独立窗内容区；支持点击、Enter/Space 与左右键 / Home / End，并保持焦点',
  app.includes('function bpFloatActivate(page, keepFocus)') &&
  app.includes("event.target?.closest?.('[data-bp-page]')") &&
  app.includes("event.key === 'ArrowRight'") && app.includes("event.key === 'ArrowLeft'") &&
  app.includes("event.key === 'Home'") && app.includes("event.key === 'End'") &&
  app.includes("event.key === 'Enter' || event.key === ' '") &&
  app.includes('document.getElementById(`bpfTab-${page}`)?.focus()'));
check('轮询签名包含 bpFloatPage，切页后立即同步签名避免下一轮轮询重复重绘闪动',
  app.includes('function bpSignatureOf(state)') &&
  app.includes('bpFloatPage, state?.client?.connected') &&
  app.includes('if (serverState) bpSignature = bpSignatureOf(serverState);'));
check('非 BP 状态也允许切到对位分路 / 历史战绩（各自显示等待提示），不会强行跳回推荐页',
  !app.includes("if (!bp?.active && bpFloatPage !== 'rec') bpFloatPage = 'rec';") &&
  app.includes('function bpfWaitHtml(title, text)') &&
  app.includes('进入下一场英雄选择后'));
check('三个页面内容均由现有 state 生成，不引入新数据源或账号请求',
  app.includes('function bpfLanesHtml(state)') && app.includes('bp.laneRows') &&
  app.includes('function bpfHistoryHtml(state)') && app.includes('bp?.alliesRecent') &&
  app.includes('function bpfRecHtml(state)') && app.includes('coach.candidates'));
check('独立窗样式单独成文件并在 index.html 中加载（不改动其它窗口样式）',
  html.includes('<link rel="stylesheet" href="/bp-tabs.css">') &&
  css.includes('body.bp-standalone') && css.includes('.bpf-tabs') && css.includes('.bpf-tab'));
check('样式采用局内浮窗语言：胶囊圆角、分层表面、细描边、金 / 蓝主题高亮、渐变与柔和阴影',
  css.includes('--bpf-gold') && css.includes('--bpf-surface') && css.includes('border-radius: 999px') &&
  css.includes('linear-gradient(180deg, var(--bpf-gold), var(--bpf-gold-fill))') &&
  css.includes('box-shadow: var(--bpf-shadow-accent') && css.includes('html[data-theme="light"] body.bp-standalone'));
check('独立窗页签固定在顶部、内容超出可纵向滚动且隐藏滚动条',
  css.includes('body.bp-standalone #bpOutput > .bpf-tabs { flex: none; }') &&
  css.includes('overflow-y: auto') && css.includes('scrollbar-width: none') &&
  css.includes('::-webkit-scrollbar'));
check('浅色主题下独立窗顶部条仍为深色且关闭按钮可读（修复旧版浅色下看不见字的问题）',
  css.includes('body.bp-standalone .bp-standalone-bar {') &&
  css.includes('background: var(--hx-top, #0B0B0C) !important;') &&
  css.includes('color: var(--hx-top-ink, #FAFAF8) !important;') &&
  css.includes('body.bp-standalone .bp-standalone-bar .bpwin-close:hover'));
check('对位分路页保留分路行与“推定”小标；历史战绩页保留等待名单与空态提示',
  app.includes('bpf-lane-row') && app.includes('bpf-tag is-inferred') &&
  app.includes('const data = bp?.alliesRecent || null;') &&
  app.includes('正在读取对局名单') && app.includes('等待对局名单'));
check('历史战绩页展示当前对局除自己外其余九人（队友 4 / 敌方 5）的近期战绩：对局英雄头像 + 姓名，下方近 10 局摘要与逐场英雄头像 + KDA + 胜负',
  app.includes("p.side === 'enemy'") && app.includes("group('队友', allyList)") && app.includes("group('敌方', enemyList)") &&
  app.includes('.filter(p => p && !p.isSelf)') &&
  app.includes('Array.isArray(data.enemies)') && app.includes('p.recentGames') &&
  app.includes('bpf-pcard') && app.includes('bpf-pgames') &&
  app.includes('只展示近期英雄头像、KDA 与胜负') &&
  css.includes('.bpf-pcard') && css.includes('.bpf-pcard-sum') &&
  css.includes('.bpf-player > em.is-win') && css.includes('.bpf-player > em.is-loss'));
check('BP 独立窗仍为 280×720，入口不变；对位分路独立小窗入口已从桌面宿主删除',
  desktop.includes('Width = 280;') && desktop.includes('Height = 720;') &&
  desktop.includes('BpUrl = "http://127.0.0.1:8768/?bpwin=1"') &&
  !desktop.includes('BpLanesUrl') && !desktop.includes('BpLanesForm'));
check('主界面与 BP 独立窗的既有窄布局规则仍在，lanes-standalone 样式已删除（新样式只作用于 body.bp-standalone）',
  shellCss.includes('body.bp-standalone') && !hexCss.includes('lanes-standalone') && !shellCss.includes('lanes-standalone') &&
  css.includes('body.bp-standalone') && hexCss.includes('.bpc-lane-row'));
check('README 记录 2.18.0 修订：BP 独立窗顶部改为 3 个胶囊页签（推荐BP / 对位分路 / 历史战绩），仅改 public 前端，重启 8768 后生效',
  docs.includes('BP 独立窗顶部') && docs.includes('推荐BP') && docs.includes('对位分路') &&
  docs.includes('历史战绩') && docs.includes('重启') && docs.includes('8768'));

console.log(`ALL ${passed} PASS`);
