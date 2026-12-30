// 运行：D:\LoL-ADC-Training\runtime\node.exe D:\LoL-ADC-Training\live-coach\tests\overlay-design-language-regression.mjs
// v3.1：局内浮窗（overlay / HUD 小窗 / 商店小窗）与主界面统一设计语言。
// 只检查形态语言（圆角 / 胶囊 / 分层表面 / 字体），不要求改配色、DOM 或读取逻辑。
import fs from 'node:fs';

const read = rel => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const css = read('../public/hextech.css');
const overlayHtml = read('../public/overlay.html');
const hudHtml = read('../public/hud.html');
const shopHtml = read('../public/shop.html');
const overlayJs = read('../public/overlay.js');
const readme = read('../README.md');

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error('FAIL ' + name + (detail ? '：' + detail : ''));
  passed += 1;
  console.log('PASS ' + name);
}

const marker = 'R 局内浮窗 · 与主界面统一的形态语言';
const start = css.indexOf(marker);
const rest = start >= 0 ? css.slice(start) : '';
const nextHeader = rest.slice(marker.length).search(/\n\/\* ={6,} /);
const section = nextHeader >= 0 ? rest.slice(0, marker.length + nextHeader) : rest;

check('hextech.css 末尾存在局内浮窗形态语言 R 段', start >= 0 && section.includes('与主界面统一的形态语言'), '未找到 R 段');
check('新样式只限定局内三类页面，不改主页面与配色主题',
  ['body.game-overlay-body', 'body.hud-pip-body', 'body.shop-body'].every(s => section.includes(s))
  && !section.includes('data-theme')
  && !/html\[/.test(section),
  '应只作用于 game-overlay-body / hud-pip-body / shop-body，且不写浅色主题覆盖');
check('浮层四类卡片（计时/商店/LOL 助手/单行重点）统一 24px 大圆角 + 应用表面 + 柔和阴影 + 模糊玻璃',
  ['.game-overlay-body .ov-timers,', '.game-overlay-body .ov-shop,', '.game-overlay-body .ov-lol-tip,',
    '.game-overlay-body .ov-alert {'].every(s => section.includes(s))
  && section.includes('border-radius: var(--hx-r-lg) !important;')
  && section.includes('background: var(--ov3-surface) !important;')
  && section.includes('box-shadow: var(--ov3-shadow) !important;')
  && section.includes('backdrop-filter: var(--ov3-blur);'));
check('下方重点提醒与计时状态改用胶囊，而非直角条', section.includes('.game-overlay-body .go-brief {')
  && section.includes('border-radius: var(--hx-r-pill) !important;')
  && section.includes('.game-overlay-body .ov-timer-row {')
  && section.includes('border-radius: var(--hx-r-md);'));
check('计时列表头像是圆形，头像/图标沿用同源资源与原有 DOM 类名',
  section.includes('border-radius: 50%;') && overlayJs.includes('ov-timer-avatar'));
check('Tab 经济对比改为计分板中轴徽章：不再使用 244–312px 左侧窄卡，R 段改为 Seraphine 徽章形态（2px 小圆角深色底 + 领先/落后/持平/未知色值）',
  !section.includes('--ov-econ-w') && !section.includes('.game-overlay-body .ov-econ-panel')
  && section.includes('.game-overlay-body .ov-econ-badge {')
  && section.includes('border-radius: 2px;')
  && section.includes('background: rgba(3, 16, 22, .9608);')
  && section.includes('.game-overlay-body .ov-econ-badge.is-lead')
  && overlayJs.includes('ov-econ-badge') && !overlayJs.includes('ov-econ-panel'));
check('独立 HUD 与商店小窗同样改为窗口内 24px 卡片', section.includes('body.hud-pip-body .hud-pip {')
  && section.includes('body.shop-body .shop-shell {')
  && section.includes('border-radius: var(--hx-r-lg);'));
check('三类局内页仍加载 hextech.css（固定深色主题与既有读取逻辑不变）',
  [overlayHtml, hudHtml, shopHtml].every(h => h.includes('href="/hextech.css"')));
check('README 已记录本次局内浮窗设计语言统一与验证边界',
  readme.includes('局内浮窗与主界面统一设计语言') && readme.includes('overlay-design-language-regression')
  && readme.includes('未在真实对局中目测'));

console.log('OVERLAY_DESIGN_LANGUAGE_REGRESSION ' + passed + '/' + passed + ' PASS');
