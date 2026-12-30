// 运行：runtime\node.exe live-coach\tests\bp-window-regression.mjs
// 纯静态回归：v3.1 BP 侧栏浮窗（桌面宿主吸附客户端左缘 + 同源 ?bpwin=1 窄浮窗）。
import fs from 'node:fs';

const root = new URL('../../', import.meta.url);
const app = fs.readFileSync(new URL('../public/app.mjs', import.meta.url), 'utf8');
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
const bpTabsCss = fs.readFileSync(new URL('../public/bp-tabs.css', import.meta.url), 'utf8');
const server = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
const desktop = fs.readFileSync(new URL('../../desktop/src/LoLCoachDesktop.cs', import.meta.url), 'utf8');
const docs = fs.readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const rootDocs = fs.readFileSync(new URL('../../README-使用说明.md', import.meta.url), 'utf8');
const desktopDocs = fs.readFileSync(new URL('../../desktop/README.md', import.meta.url), 'utf8');
const lcu = fs.readFileSync(new URL('../src/lcu-readonly.mjs', import.meta.url), 'utf8');

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error(`FAIL ${name}${detail ? '：' + detail : ''}`);
  passed++;
  console.log(`PASS ${name}`);
}

check('独立窗入口只认 ?bpwin=1', /get\('bpwin'\)\s*===\s*'1'/.test(app) && app.includes("new URLSearchParams(location.search)"));
check('独立窗入口 HTML：顶部「BP 实时教练」标题条与关闭窗口按钮已删除', !html.includes('bpStandaloneBar') && !html.includes('bpWinCloseBtn') && !html.includes('bp-standalone-bar') && !html.includes('独立窗口'));
check('独立窗初始化只加 body 类，不再显示标题条', app.includes("document.body.classList.add('bp-standalone')") && !app.includes('bpStandaloneBar') && !app.includes('bpBar') && !app.includes('bpWinCloseBtn'));
check('独立窗按内容自然高度回报高度给桌面宿主（bp-window-height），加载时也会回报', app.includes('function bpContentHeight()') && app.includes('function reportBpHeight()') && app.includes('bp-window-height:') && app.includes("window.addEventListener('load', () => { if (bpStandalone) reportBpHeight(); });") && app.includes('reportBpHeight();'));
check('独立窗页面只允许 bp 视图', app.includes("if (compactStandalone && name !== 'bp') return;") && app.includes("if (compactStandalone) setView('bp');"));
check('主窗按钮 / 自动 BP 进入会发 bp-window-show', app.includes("desktopBridge.postMessage('bp-window-show')") && app.includes('if (bpNow && !bpPrev)'));
check('BP 结束会发 bp-window-close', app.includes("desktopBridge.postMessage('bp-window-close')") && app.includes('else if (!bpNow && bpPrev)'));
check('独立窗关闭会发 bp-window-close 或回退 window.close', app.includes('function closeBpStandalone()') && app.includes("desktopBridge.postMessage('bp-window-close')") && app.includes('window.close()') && app.includes("window.location.href = '/'"));
check('浏览器降级只开同源 ?bpwin=1 窄窗 280×720', app.includes("window.open('/?bpwin=1', 'live-coach-bp', 'popup=yes,width=280,height=720')"));
check('独立窗不朗读、不预热、不挂局内悬浮层/屏幕识读，也不直连语音服务', app.includes('if (!compactStandalone) maybeAnnounce(next);') && app.includes('if (!compactStandalone) syncOverlay(next);') && app.includes('if (!compactStandalone) screenCoach?.sync();') && app.includes('if (!compactStandalone && voiceEnabled && bpNow)') && !app.includes('warmVoxcp') && !app.includes('127.0.0.1:3900') && !app.includes('/v1/audio/speech'));
check('独立窗标题固定为 BP 实时教练', app.includes("document.title = bpStandalone ? 'BP 实时教练 · LOL Coach' :") && !app.includes('对位分路 · LOL Coach'));
check('主窗 BP 页按钮改为侧浮窗入口', app.includes("const bpWindowBtn = compactStandalone ? '' : '<button") && app.includes('id="bpWindowBtn"') && app.includes('打开 BP 侧浮窗'));
check('独立窗隐藏顶栏/页签/页脚并锁定 BP 视图', css.includes('body.bp-standalone .topbar') && css.includes('body.bp-standalone .tabs') && css.includes('body.bp-standalone .site-foot') && css.includes('body.bp-standalone #bpView') && css.includes('body.bp-standalone #bpView .bp-actions { display: none; }'));
check('独立窗标题条样式已从 styles.css / bp-tabs.css 清理', !css.includes('bp-standalone-bar') && !css.includes('bpwin-') && !bpTabsCss.includes('bp-standalone-bar') && !bpTabsCss.includes('bpwin-'));
check('独立窗改走 renderBpCompact 窄布局，不渲染旧大页；独立对位分路小窗已删除', app.includes('if (bpStandalone) { renderBpCompact(state, out); return; }') && app.includes('function renderBpCompact(state, out)') && !app.includes('function renderBpLanes') && !app.includes('lanesStandalone'));
check('窄布局含推荐禁用/推荐人选块；对位分路内容保留在独立窗 02 对位分路页签并带推定标注', app.includes('bpc-own') && app.includes('bpc-cands') && app.includes('function bpfLanesHtml(state)') && app.includes('const rows = Array.isArray(bp.laneRows)') && app.includes('bpf-lane-row') && app.includes('bpf-tag is-inferred') && app.includes('敌方为推定 · 我方按客户端'));
check('窄布局样式含 312/420 自适应与小高度压缩', css.includes('.bpc-lane-row') && css.includes('@media (max-height: 760px)') && css.includes('@media (max-width: 360px)') && css.includes('body.bp-standalone #main'));
check('lcu 读入分配位置并由 bp-lanes 推断敌方分路', lcu.includes("import { annotateBpLanes } from './bp-lanes.mjs';") && lcu.includes('assignedPosition: pos') && lcu.includes('annotateBpLanes(base, ctx)'));
check('桌面宿主版本已同步到 3.1 且地址是 ?bpwin=1', desktop.includes('ExpectedVersion = "3.3.1"') && desktop.includes('BpUrl = "http://127.0.0.1:8768/?bpwin=1"'));
check('C# 接收 bp-window-show / bp-window-close 并调用 BpCoachForm', desktop.includes('case "bp-window-show":') && desktop.includes('case "bp-window-close":') && desktop.includes('new BpCoachForm(_env, Program.BpUrl)'));
check('C# 窄浮窗：无边框、280 宽、最小 260×160、置顶不占任务栏', desktop.includes('Text = "LOL Coach · BP 实时教练"') && desktop.includes('TopMost = true;') && desktop.includes('FormBorderStyle = FormBorderStyle.None;') && desktop.includes('Width = 280;') && desktop.includes('Height = 720;') && desktop.includes('MinimumSize = new Size(260, 160);') && desktop.includes('ShowInTaskbar = false;') && desktop.includes('MinimizeBox = false;') && desktop.includes('MaximizeBox = false;'));
check('C# 按客户端左侧空位自适应宽度，高度适配页面回报的内容高度（超屏才截断）', desktop.includes('private void SnapToLeagueClient()') && desktop.includes('int width = Math.Min(280, Math.Max(260, gap - 8));') && desktop.includes('int top = Math.Max(wa.Top, client.Top);') && desktop.includes('int maxHeight = Math.Max(160, wa.Bottom - top);') && desktop.includes('_contentHeight > 0 ? (int)Math.Round(_contentHeight * DeviceDpi / 96.0) : client.Height') && desktop.includes('int height = Math.Min(maxHeight, Math.Max(160, desired));') && desktop.includes('_anchorTimer.Interval = 300;') && desktop.includes('_anchorTimer.Tick += delegate { SnapToLeagueClient(); };'));
check('C# 接收页面 bp-window-height 消息并重算位置高度', desktop.includes('message.StartsWith("bp-window-height:")') && desktop.includes('_contentHeight = reported;') && desktop.includes('try { SnapToLeagueClient(); } catch { }'));
check('C# 找游戏客户端：枚举可见 LeagueClient 进程窗口，用 DWM 可见框并 fallback GetWindowRect', desktop.includes('TryFindLeagueClient') && desktop.includes('DwmGetWindowAttribute') && desktop.includes('EnumWindows') && desktop.includes('GetWindowThreadProcessId') && desktop.includes('processName.StartsWith("leagueclient")'));
check('C# 再次打开会恢复最小化的独立窗', desktop.includes('_bp.WindowState == FormWindowState.Minimized') && desktop.includes('_bp.WindowState = FormWindowState.Normal;') && desktop.includes('_bp.Show();') && desktop.includes('_bp.Activate();') && desktop.includes('_bp.BringToFront();'));
check('C# 独立窗只允许本机 URI；收到 close 消息关闭；FormClosed 清理引用', desktop.includes('if (!MainForm.IsLocalUri(ev.Uri)) ev.Cancel = true;') && desktop.includes('if (message == "bp-window-close")') && desktop.includes('b.FormClosed += OnBpClosed;'));
check('桌面版本/主窗/三份文档已同步到 3.1', desktop.includes('3.3.1') && docs.includes('版本：3.3.1') && rootDocs.includes('v3.3.1') && desktopDocs.includes('（v3.3.1）'));
check('README 仍保留 1.18 独立窗历史并新增 2.14 侧浮窗说明与验收', docs.includes('1.18.0 新增：**BP 实时教练独立窗口**') && docs.includes('2.14.0 新增：**BP 实时教练侧浮窗**') && docs.includes('2026-12-28 2.14.0 验收') && rootDocs.includes('BP 实时教练独立窗口（v1.18.0 新增）') && desktopDocs.includes('v1.18.0 新增「BP 实时教练」独立窗口') && desktopDocs.includes('v2.14.0：BP 独立窗改为侧浮窗'));
check('server 页脚/版本与桌面期望一致', server.includes("APP_VERSION = '3.3.1'") && html.includes('v3.3.1') && desktop.includes('ExpectedVersion = "3.3.1"'));
check('docs 2.14 窄窗预览图在 docs 目录存在', ['preview-v2.14-bp-side-312.png', 'preview-v2.14-bp-side-420.png'].every(n => fs.existsSync(new URL('../docs/' + n, import.meta.url))));
check('docs 1.18 三张历史预览仍保留', ['preview-v1.18-bp-standalone.png', 'preview-v1.18-bp-standalone-mobile.png', 'preview-v1.18-bp-window-entry.png'].every(n => fs.existsSync(new URL('../docs/' + n, import.meta.url))));

// 3.1：BP 不再给“现在该做什么”，改为按双方阵容 + 对线英雄的“推荐人选”
check('主 BP 视图已删除「现在该干什么」区块与旧样式', !app.includes('现在该干什么') && !app.includes('bp-now') && !css.includes('.bp-now'));
check('主 BP 视图为「推荐人选」：有辅助时按搭配优先、否则按双方阵容与对线英雄，候选带搭配/对位/阵容标签与依据', app.includes('按双方阵容与对线英雄${basisDetail') && app.includes('按当前辅助搭配优先') && app.includes('is-syn-') && app.includes('bp-candidates-grid') && app.includes('bp-cand-flag') && app.includes('const comp = c.compFit || {};') && app.includes('comp.label') && app.includes('bp-cand-flag is-comp-'));
check('窄浮窗已删除「现在该做什么」区块与旧样式', !app.includes('bpc-now') && !css.includes('.bpc-now'));
check('窄浮窗为「推荐人选」列表：有辅助时标题写按当前辅助搭配优先，逐候选展示搭配/对位/阵容标签与两行理由', app.includes('bpc-block bpc-cands bpc-recs') && app.includes('按双方阵容与对线英雄') && app.includes('按当前辅助搭配优先') && app.includes('is-syn-') && app.includes('bpc-rec-tag') && app.includes('bpc-rec-line') && app.includes('bpc-rec-basis') && css.includes('.bpc-recs') && css.includes('.bpc-rec-item') && css.includes('.bpc-rec-tag') && css.includes('.bpc-rec-line'));
check('docs 2.18 新预览图在 docs 目录存在', ['preview-v2.18-bp-main-1386.png', 'preview-v2.18-bp-side-340.png'].every(n => fs.existsSync(new URL('../docs/' + n, import.meta.url))));

// 3.1 修订：对线英雄按我方本局位置（assignedPosition）判定，而不是固定看敌方下路+辅助
const lanes = fs.readFileSync(new URL('../src/bp-lanes.mjs', import.meta.url), 'utf8');
const bpCoach = fs.readFileSync(new URL('../src/bp-coach.mjs', import.meta.url), 'utf8');
check('对线英雄判定跟随我方本局位置：位置解析与各位置范围集中在 bp-lanes', lanes.includes('export function resolveMyLane(bp)') && lanes.includes('export const MY_LANE_SCOPE') && lanes.includes('POSITION_TO_LANE') && lanes.includes('assignTeamLanes') && bpCoach.includes('resolveMyLane(bp)') && bpCoach.includes('myLane?.scope') && !bpCoach.includes("row?.key !== 'adc' && row?.key !== 'support'"));
check('BP 教练输出 myLane，页面显示我方位置并对线英雄未亮时保守处理', bpCoach.includes('myLane: myLane ?') && bpCoach.includes('laneKnown && !laneFocused') && app.includes('coach.myLane') && app.includes('我方位置：') && app.includes('对线英雄未亮'));
check('角色标签跟随客户端分配位置，不再写死「我的 ADC」', lcu.includes('我的 ${POS_ZH[pos] ??') && !lcu.includes("'我的 ADC'"));

// 3.1 修订：我是 ADC 且我方辅助已亮时，三名候选人选按「与当前辅助的搭配度」优先
const synergy = fs.readFileSync(new URL('../src/bp-synergy.mjs', import.meta.url), 'utf8');
check('辅助×ADC 搭配模块：透明规则表 + 经典搭档说明', synergy.includes('export function buildSynergy') && synergy.includes('export const ADC_TRAITS') && synergy.includes('SUPPORT_STYLES') && synergy.includes('SPECIAL') && synergy.includes('经典搭档'));
check('BP 教练输出 assistSynergy：仅当本局是 ADC 且辅助已亮时启用，搭配分排在理由第一位', bpCoach.includes("from './bp-synergy.mjs'") && bpCoach.includes('assistSynergy') && bpCoach.includes('meIsAdc') && bpCoach.includes('useSynergy') && bpCoach.includes('buildSynergy(supportChamp, c)') && bpCoach.includes('synergy: synergy ?'));
check('页面显示辅助搭配标签与理由：主视图/窄浮窗展示「搭配 辅助 · 档位」与搭配优先依据', app.includes('coach.assistSynergy') && app.includes('is-syn-${esc(syn.tier)}') && app.includes('is-syn-${esc(syn.tier)}">搭配 ${esc(assistName)} · ${esc(syn.label)}') && app.includes('搭配优先：我方辅助 ${assist.support.name}') && app.includes('<b>搭配</b>${esc(syn.short)}') && css.includes('.bp-cand-flag.is-syn-best') && css.includes('.bpc-rec-tag.is-syn-best'));

// 2026-12-30：BP 侧浮窗去掉右侧滚动条并整窗铺满；对位分路独立成贴在屏幕右下角的小窗
const hexCss = fs.readFileSync(new URL('../public/hextech.css', import.meta.url), 'utf8');
const shellCss = fs.readFileSync(new URL('../public/site-shell.css', import.meta.url), 'utf8');
check('窄宽浮窗（≤300px）样式压实且默认宽度收为 280、最小高度 160', shellCss.includes('@media (max-width: 300px)') && shellCss.includes('.bpc-guide .bpc-buildline { font-size: 9.5px; }') && desktop.includes('Width = 280;') && desktop.includes('MinimumSize = new Size(260, 160);'));
const chromeJs = fs.readFileSync(new URL('../public/window-chrome.js', import.meta.url), 'utf8');
const searchJs = fs.readFileSync(new URL('../public/feature-search.js', import.meta.url), 'utf8');
check('对位分路独立窗（?laneswin=1）入口与标题条已删除', !app.includes('laneswin') && !app.includes('lanesStandalone') && !html.includes('bpLanesBar') && !html.includes('bpLanesCloseBtn') && !html.includes('lanes-standalone-bar'));
check('对位分路窗初始化、关闭方法、类与关联按钮选择器已删除；关闭按钮点击分支已删除', !app.includes('closeLanesStandalone') && !app.includes('lanes-standalone') && !app.includes("bp-lanes-close") && !app.includes('bpLanesCloseBtn') && app.includes("closest('#bpWindowBtn')") && !app.includes('bpWinCloseBtn'));
check('主窗打开 BP 只打开 280×720 的 BP 独立窗，不再有 320×250 右下角对位分路小窗与浏览器降级弹窗', app.includes("window.open('/?bpwin=1', 'live-coach-bp', 'popup=yes,width=280,height=720')") && !app.includes('live-coach-bp-lanes') && !app.includes('laneswin') && !app.includes('lanesLeft') && app.includes("if (bpStandalone) { closeBpStandalone(); }") && !app.includes('closeLanesStandalone'));
check('独立对位分路窗渲染函数已删除，仅保留 BP 独立窗内 02 对位分路页签', !app.includes('function renderBpLanes') && !app.includes('function bpcPerson') && !app.includes('bpc-block bpc-lanes') && app.includes('function bpfLanesHtml(state)') && app.includes('bpf-lane-colhead') && app.includes('bpf-lane-list'));
check('lanes-standalone 样式已删除；BP 独立窗仍排除顶栏/页脚并隐藏滚动条', !hexCss.includes('lanes-standalone') && !shellCss.includes('lanes-standalone') && hexCss.includes('html.bp-standalone,') && hexCss.includes('body.bp-standalone { scrollbar-width: none; -ms-overflow-style: none; }') && hexCss.includes('html.bp-standalone::-webkit-scrollbar,') && hexCss.includes('body.bp-standalone::-webkit-scrollbar { width: 0; height: 0; display: none; }') && shellCss.includes('body.bp-standalone'));
check('BP 侧浮窗高度适配内容：不再整窗铺满拉伸，页面自然撑开（无标题条）', shellCss.includes('html.bp-standalone, body.bp-standalone { height: auto; min-height: 0; }') && shellCss.includes('body.bp-standalone { display: block; }') && shellCss.includes('padding: 7px 7px 8px !important;') && shellCss.includes('body.bp-standalone #bpOutput {') && shellCss.includes('overflow: visible;') && !shellCss.includes('flex: 1 0 auto;') && !shellCss.includes('body.bp-standalone #bpOutput .bpc-recs > .bpc-rec-item {'));
check('精简方案 A：推荐页/对位分路页/锁定攻略页用紧凑样式，对局看板页保持完整样式', bpTabsCss.includes('data-bpf-page="rec"') && bpTabsCss.includes('data-bpf-page="lanes"') && !bpTabsCss.includes('data-bpf-page="board"') && bpTabsCss.includes('.bpc-guide .bpc-guide-sub { display: none; }') && bpTabsCss.includes('.bpc-guide .bpc-guide-tweak,') && bpTabsCss.includes('.bpc-guide .bpc-guide-tip { display: none; }') && bpTabsCss.includes('.bpf-lane-row { flex: 0 0 auto; min-height: 44px;') && bpTabsCss.includes('.bpf-lane-colhead { display: none; }') && bpTabsCss.includes('.bpf-person .bpf-tag { display: none; }'));
const bpfRecSrc = app.slice(app.indexOf('function bpfRecHtml'), app.indexOf('/* 独立窗高度适配内容'));
check('窄浮窗推荐页去掉第二行与阵容标签，禁用只留 1 个克制标签，去掉「先留意」与页脚', bpfRecSrc.length > 1000 && bpfRecSrc.includes("(b.labels || []).slice(0, 1)") && !bpfRecSrc.includes('slice(0, 2)') && !bpfRecSrc.includes('const compTag') && !bpfRecSrc.includes('comp.label') && bpfRecSrc.includes('<p class="bpc-line">${firstLine}</p></div></div>`;') && !bpfRecSrc.includes('先留意</b><span>') && !bpfRecSrc.includes('bpc-foot') && !bpfRecSrc.includes('coach.disclaimer') && bpfRecSrc.includes('你的英雄 · 预选中，还可更改</small><strong>${esc(own.name)}</strong></div>'));
check('对位分路敌方头像与「敌方」表头左对齐（与「我方」镜像）', css.includes('.bpc-lane-colhead span:nth-child(4) { text-align: left; }') && css.includes('.bpc-person.is-enemy { justify-content: flex-start; text-align: left; }') && css.includes('.bpc-person.is-enemy > span { justify-content: flex-start; }') && css.includes('.bpc-person.is-empty.is-enemy { justify-content: flex-start; }') && !css.includes('.bpc-person.is-enemy { justify-content: flex-end'));
check('C# 已删除对位分路独立小窗（BpLanesForm / BpLanesUrl / _bpLanes / bp-lanes-close）', !desktop.includes('BpLanesUrl') && !desktop.includes('BpLanesForm') && !desktop.includes('_bpLanes') && !desktop.includes('OpenBpLanes') && !desktop.includes('CloseBpLanes') && !desktop.includes('OnBpLanesClosed') && !desktop.includes('bp-lanes-close') && !desktop.includes('?laneswin=1') && !desktop.includes('OnBpLanesClosed'));
check('C# 打开/关闭 BP 侧浮窗时不再联动对位分路小窗', desktop.includes('private void CloseBp()') && desktop.includes('new BpCoachForm(_env, Program.BpUrl)') && !desktop.includes('BpLanes'));
check('窗口外观与站内搜索只在 ?bpwin=1 时跳过，不再识别 ?laneswin=1', chromeJs.includes("params.get('bpwin') === '1'") && !chromeJs.includes('laneswin') && !chromeJs.includes('lanes-standalone') && searchJs.includes("params.get('bpwin') === '1'") && !searchJs.includes('laneswin'));

check('三份文档记录删除 BP 阶段右下角对位分路独立小窗', docs.includes('删除 BP 阶段右下角的「对位分路」独立小窗') && rootDocs.includes('删除 BP 阶段右下角的「对位分路」独立小窗') && desktopDocs.includes('删除 BP 阶段右下角的「对位分路」独立小窗'));

// 2026-12-30 修订：BP 浮窗未锁定时显示 3 个推荐禁用；锁定后只显示已锁定英雄的攻略简要（技能加点/符文/出装，按对线英雄调整）
check('窄浮窗未锁定渲染「推荐禁用」列表与依据（bpc-bans/banBasis），锁定后隐藏', app.includes('bpc-block bpc-bans') && app.includes('bpc-ban-item') && app.includes('推荐禁用') && app.includes('未锁定 · 按本局位置给出 3 个') && app.includes('coach.banBasis') && app.includes('ownLocked ? \'\' :') && shellCss.includes('.bpc-bans') && shellCss.includes('.bpc-ban-item'));
check('窄浮窗锁定后只渲染攻略简要（bpc-guide）：已锁定英雄、对线英雄、加点优先级、符文、双招、出装与按对线英雄的调整', app.includes('const g = ownLocked ? coach.guide : null;') && app.includes('if (g) {') && app.includes('bpc-block bpc-guide') && app.includes('已锁定 · 攻略简要') && app.includes('bpc-guide-main') && app.includes('bpc-guide-tweak') && app.includes('bpc-guide-tip') && app.includes('主升') && app.includes('g.lane?.opponents') && app.includes('gSkill?.names') && app.includes('gSkill?.tip') && app.includes('g.tweaks') && app.includes('g.laneTips') && app.includes('gBuild?.core') && app.includes('鞋子：') && app.includes('出门：'));
check('syncBp 签名包含 myLane/assistSynergy 与 bans/banBasis/guide，位置、锁定与阵容变化会触发窄浮窗重绘', app.includes('bp?.coach?.myLane') && app.includes('bp?.coach?.assistSynergy') && app.includes('bp?.coach?.bans') && app.includes('bp?.coach?.banBasis') && app.includes('bp?.coach?.guide'));
check('攻略简要与推荐禁用样式在 site-shell.css（bpc-guide/bpc-bans/行内图标），精简覆盖在 bp-tabs.css', shellCss.includes('.bpc-bans') && shellCss.includes('.bpc-ban-item') && shellCss.includes('.bpc-guide') && shellCss.includes('.bpc-guide-tweak') && shellCss.includes('.bpc-guide .bpc-buildline em img') && bpTabsCss.includes('.bpc-guide .bpc-guide-sub { display: none; }'));
check('BP 教练按本局位置输出 3 禁 + 3 选与锁定攻略：禁用按该位置 roleMeta 主流英雄的 weakCounters 汇总（排除已禁/已亮），位置未知退回全位置高选取；锁定时按该位置角色取加点/符文/双招/出装', bpCoach.includes('const ownLocked = Boolean(local?.locked || local?.championId)') && bpCoach.includes('weakCounters') && bpCoach.includes('roleMeta?.roles?.[roleKey]') && bpCoach.includes('const roleKey = myLane?.key') && bpCoach.includes('const shrunkWr = (win + 25) / (play + 50)') && bpCoach.includes('unavailable.has(String(c.id))') && bpCoach.includes('skillOrderFor(ownBase, roleKey)') && bpCoach.includes('buildRecommendation(analysis, ctx.builds, roleKey)') && bpCoach.includes("myRole: roleKey") && bpCoach.includes('laneTips') && bpCoach.includes('tweaks.push') && bpCoach.includes('bans: banList, banBasis, guide') && bpCoach.includes('对位样本：') && bpCoach.includes('版本高选取参考：') && bpCoach.includes('本位置主流参考：'));
check('README 已记录 3.1 BP 浮窗推荐禁用与锁定攻略简要修订', docs.includes('推荐禁用') && docs.includes('已锁定英雄的攻略简要') && docs.includes('技能升级优先级'));

console.log(`ALL ${passed} PASS`);
