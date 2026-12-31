// 运行：runtime\node.exe live-coach\tests\bp-tabs-regression.mjs
// 纯静态回归：2026-12-30 BP 独立窗（?bpwin=1）顶部改为与首页模式切换 / 局内浮窗同一设计语言的
// 胶囊分段页签：01 推荐BP / 02 对位分路 / 03 对局看板。03 页采用纯净助手「对局看板」卡片布局，仅显示我方四人（不含自己、不显示敌方战绩），配色跟随本软件设计语言。
import fs from 'node:fs';

const app = fs.readFileSync(new URL('../public/app.mjs', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/bp-tabs.css', import.meta.url), 'utf8');
const shellCss = fs.readFileSync(new URL('../public/site-shell.css', import.meta.url), 'utf8');
const hexCss = fs.readFileSync(new URL('../public/hextech.css', import.meta.url), 'utf8');
const desktop = fs.readFileSync(new URL('../../desktop/src/LoLCoachDesktop.cs', import.meta.url), 'utf8');
const docs = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const rootDocs = fs.readFileSync(new URL('../../README-使用说明.md', import.meta.url), 'utf8');

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error(`FAIL ${name}${detail ? '：' + detail : ''}`);
  passed++;
  console.log(`PASS ${name}`);
}

check('BP 独立窗只有三个页签：推荐BP / 对位分路 / 对局看板',
  app.includes('const BP_FLOAT_PAGES = [') &&
  app.includes("{ id: 'rec', num: '01', label: '推荐BP' }") &&
  app.includes("{ id: 'lanes', num: '02', label: '对位分路' }") &&
  app.includes("{ id: 'history', num: '03', label: '对局看板' }") &&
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
check('轮询签名包含 bpFloatPage，去掉已不用于 BP 的 client 字段与队友战绩 fetchedAt；切页后立即同步签名避免下一轮轮询重复重绘', 
  app.includes('function bpSignatureOf(state)') &&
  app.includes('bpFloatPage, arSig]') &&
  !app.includes('p.slot, p.status, p.displayName, p.championId, p.championIcon, p.fetchedAt, p.errorCode') &&
  !app.includes('bpFloatPage, state?.client?.connected') &&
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
check('独立窗高度适配内容：无顶部标题条与关闭按钮，页面按内容自然撑开、整页滚动',
  css.includes('body.bp-standalone #bpOutput { overflow: visible; }') &&
  css.includes('body.bp-standalone #bpOutput > .bpf-body { padding: 0 1px 1px; }') &&
  !css.includes('bp-standalone-bar') && !css.includes('bpwin-'));
check('精简方案 A：推荐BP / 对位分路 / 锁定攻略页使用紧凑样式，对局看板页保持现状',
  css.includes('data-bpf-page="rec"') && css.includes('data-bpf-page="lanes"') &&
  !css.includes('data-bpf-page="board"') &&
  css.includes('.bpc-guide .bpc-guide-sub { display: none; }') &&
  css.includes('.bpc-guide .bpc-guide-tweak,') &&
  css.includes('.bpf-lane-row { flex: 0 0 auto; min-height: 44px;') &&
  css.includes('.bpf-lane-colhead { display: none; }'));
check('对位分路页保留分路行与“推定”小标；对局看板页保留等待名单与空态提示',
  app.includes('bpf-lane-row') && app.includes('bpf-tag is-inferred') &&
  app.includes('const data = bp?.alliesRecent || null;') &&
  app.includes('正在读取对局名单') && app.includes('等待对局名单'));
const histSrc = app.slice(app.indexOf('function bpfHistoryHtml(state)'), app.indexOf('function bpfRecHtml(state)'));
check('对局看板页用纯净助手「对局看板」卡片布局仅展示我方 4 人（不含自己、不显示敌方战绩）：卡片为对局英雄头像 + 姓名 + 分路 + 三列统计 + 标签 + 逐场胜负，配色跟随本软件设计语言',
  app.includes("function bpfHistoryHtml(state)") &&
  app.includes("title = '当前对局 · 我方四人'") &&
  app.includes("group('ally', '我方队伍', allyList, ' · 不含自己')") &&
  !histSrc.includes("group('enemy'") && !histSrc.includes('enemyList') &&
  !histSrc.includes('data.enemies') && !histSrc.includes('敌方队伍') &&
  app.includes("const allyList = (Array.isArray(data.allies) ? data.allies : []).filter(p => p && !p.isSelf);") &&
  app.includes('只展示近期英雄头像、KDA 与胜负') &&
  app.includes('cb-card') && app.includes('cb-stats') && app.includes('cb-games') && app.includes('cb-empty') &&
  app.includes('cb-tag is-role') && app.includes('cb-tag is-gold') && app.includes('cb-tag is-teal') &&
  app.includes('近期胜率') && app.includes('近期 KDA') && app.includes('本局英雄') &&
  app.includes('本英雄 ${champGames.length} 场') && app.includes('近 ${last3.length} 场 ${w} 胜') &&
  app.includes('data-team="${side}"') &&
  app.includes('当前对局 · 我方四人') && app.includes('我方四人（不含你自己）') &&
  app.includes('不含自己、不显示敌方') &&
  app.includes('is-anon') &&
  css.includes('body.bp-standalone .cb-card') && css.includes('body.bp-standalone .cb-stats') &&
  css.includes('body.bp-standalone .cb-games') && css.includes('body.bp-standalone .cb-res.is-win') &&
  css.includes('body.bp-standalone .cb-res.is-loss') && css.includes('body.bp-standalone .cb-empty') &&
  css.includes('body.bp-standalone .cb-tag.is-role') && css.includes('body.bp-standalone .cb-tag.is-teal') &&
  css.includes('body.bp-standalone .cb-stats strong.is-rate') && css.includes('color: var(--bpf-gold)'));
check('对局看板签名 arSig 只纳入我方非自己队友字段，敌方战绩到达/变化不触发对局看板重绘',
  app.includes('(Array.isArray(ar.allies) ? ar.allies : []).filter(p => p && !p.isSelf).map(p => [') &&
  !app.includes('(Array.isArray(ar.allies) ? ar.allies : []).concat('));
check('BP 浮窗防闪动：入场动画只在首次进入 / 切页时播放，同页数据刷新就地替换面板内容、不重建页签、不重播动画',
  css.includes('.bpf-panel.is-enter { animation: bpfPanelIn .18s ease both; }') &&
  !css.includes('.bpf-panel { animation: bpfPanelIn .18s ease both; }') &&
  app.includes("const pageChanged = out.dataset.bpfPage !== bpFloatPage;") &&
  app.includes('const enter = !prevPanel || pageChanged;') &&
  app.includes('prevPanel.innerHTML = content;') &&
  app.includes("out.dataset.bpfPage = bpFloatPage;") &&
  app.includes('class="bpf-panel${enter ? \' is-enter\' : \'\'}"'));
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
check('README 与使用说明记录本次 3.2 修订：BP 浮窗历史战绩只显示我方四人、浮窗持续闪动修复',
  docs.includes('BP 浮窗「03 历史战绩」只显示我方四人') && docs.includes('浮窗持续闪动') &&
  rootDocs.includes('BP 浮窗「03 历史战绩」只显示我方四人') && rootDocs.includes('浮窗持续闪动'));
check('README 与使用说明记录本次 3.2 修订：BP 浮窗「03 历史战绩」升级为「03 对局看板」，采用纯净助手对局看板布局（我方 4 + 敌方 5），配色跟随本软件设计语言',
  docs.includes('BP 浮窗「03 历史战绩」升级为「03 对局看板」') && docs.includes('纯净助手') &&
  docs.includes('我方四人 + 敌方五人') && docs.includes('本软件设计语言') &&
  rootDocs.includes('BP 浮窗「03 历史战绩」升级为「03 对局看板」') &&
  rootDocs.includes('纯净助手') && rootDocs.includes('我方四人 + 敌方五人'));

console.log(`ALL ${passed} PASS`);
