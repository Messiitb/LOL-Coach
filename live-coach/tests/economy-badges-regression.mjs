// 运行：D:\LoL-ADC-Training\runtime\node.exe D:\LoL-ADC-Training\live-coach\tests\economy-badges-regression.mjs
// Seraphine 风格计分板中轴经济徽章：纯逻辑几何/配色/箭头/数据回退，以及 overlay / CSS / 桌面壳接线。
import fs from 'node:fs';
import {
  buildEconomyBadges, parseOverlayGeometryMessage,
  ECONOMY_BADGE_COLORS, DEFAULT_HUD_GEOMETRY,
} from '../public/economy-badges.mjs';
import { computeScoreboardGeometry } from '../public/native-scoreboard.mjs';

const read = rel => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error('FAIL ' + name + (detail ? '：' + detail : ''));
  passed += 1;
  console.log('PASS ' + name);
}
const near = (a, b, eps = 0.01) => Math.abs(a - b) <= eps;

const geometry1080 = { width: 1920, height: 1080, globalScale: 0.05, mirrored: true };
const rows = [
  { role: 'TOP', label: '上单', allyLiveValue: 7250, enemyLiveValue: 6050, allyValue: 7000, enemyValue: 6000 },
  { role: 'JUNGLE', label: '打野', allyLiveValue: 5850, enemyLiveValue: 6300, allyValue: 5600, enemyValue: 6100 },
  { role: 'MIDDLE', label: '中单', allyLiveValue: 7100, enemyLiveValue: 7100, allyValue: 6800, enemyValue: 6800 },
  { role: 'BOTTOM', label: '下路', allyLiveValue: 8300, enemyLiveValue: 7150, allyValue: 8000, enemyValue: 7000 },
  { role: 'UTILITY', label: '辅助', allyLiveValue: 3650, enemyLiveValue: 4000, allyValue: 3500, enemyValue: 3900 },
];
const liveEconomy = {
  allyTotal: 1, enemyTotal: 1, // 实时模式应忽略装备参考总额
  live: { allyTotal: 32150, enemyTotal: 30600, diff: 1550 },
  rows,
  note: '实时经济为估算', inferred: false,
};

const geo = computeScoreboardGeometry(geometry1080);

check('默认 HUD 设置对应实机标定截图（GlobalScale 0.05 / 镜像 1）', DEFAULT_HUD_GEOMETRY.globalScale === 0.05 && DEFAULT_HUD_GEOMETRY.mirrored === true);
check('overlay-geometry 消息解析：宽高 / 缩放 / 镜像', (() => {
  const g = parseOverlayGeometryMessage('overlay-geometry:2560,1440,0.35,1');
  return g && g.width === 2560 && g.height === 1440 && g.globalScale === 0.35 && g.mirrored === true;
})());
check('overlay-geometry 非法消息一律忽略', [
  '', null, 'overlay-economy:1', 'overlay-geometry:1920,1080,0.05', 'overlay-geometry:1920,1080,0.05,x',
  'overlay-geometry:10,10,0.05,1', 'overlay-geometry:,,,',
].every(m => parseOverlayGeometryMessage(m) === null));
check('overlay-geometry 数值越界时钳制缩放并取整宽高', (() => {
  const g = parseOverlayGeometryMessage('overlay-geometry:1919.6,1079.7,1.7,0');
  return g && g.width === 1920 && g.height === 1080 && g.globalScale === 1 && g.mirrored === false;
})());

const order = buildEconomyBadges(liveEconomy, geometry1080, 'ORDER');
check('徽章模型优先使用live实时经济，模式标记 live', order && order.liveMode === true && order.mode === 'live');
check('1080p / GS0.05 顶部徽章与原生计分板外框顶对齐（y≈235，居中 x=960）', near(order.headerY, geo.panelTop - geo.pitch) && near(order.headerY, 235, 0.1) && order.team.every(b => near(b.y, 235, 0.1)) && near(order.team[1].x, 960));
check('顶部三枚：左队总额 → 差值 → 右队总额（x=900/960/1020，宽 66/48/66，高 18）',
  order.team.length === 3
  && near(order.team[0].x, 900) && near(order.team[1].x, 960) && near(order.team[2].x, 1020)
  && near(order.team[0].width, 66) && near(order.team[1].width, 48) && near(order.team[2].width, 66)
  && order.team.every(b => near(b.height, 18))
  && order.team[0].text === '32,150' && order.team[1].text === '1,550' && order.team[2].text === '30,600'
  && order.team[0].tone === 'total' && order.team[1].tone === 'lead' && order.team[2].tone === 'total');
check('我方在左（ORDER）、我方领先 → 团队差值浅蓝、箭头指向我方一侧（左 = -1）', order.team[1].tone === 'lead' && order.team[1].arrow === -1 && order.ownOnLeft === true);
check('五行徽章与原生计分板行心 349/425/501/577/653 对齐（中线 x=960，48×18）',
  order.rows.length === 5
  && [349, 425, 501, 577, 653].every((y, i) => near(order.rows[i].y, y, 0.1) && near(order.rows[i].x, 960))
  && order.rows.every(b => near(b.width, 48) && near(b.height, 18) && b.fontSize === 11));
check('逐行差值：1,200 / 450 / 0 / 1,150 / 350；领先浅蓝、落后浅红、持平平金', (() => {
  const texts = order.rows.map(b => b.text);
  const tones = order.rows.map(b => b.tone);
  return texts.join(',') === '1,200,450,0,1,150,350'
    && tones.join(',') === 'lead,trail,even,lead,trail'
    && order.rows[0].diff === 1200 && order.rows[1].diff === -450 && order.rows[2].diff === 0;
})());
check('逐行箭头：指向装备价值更高一侧（左队领先←，右队领先→，持平无箭头）', (() => {
  const arrows = order.rows.map(b => b.arrow);
  return arrows.join(',') === '-1,1,0,-1,1';
})());
check('徽章模型提供五种色值（lead/trail/even/unknown/total）', ECONOMY_BADGE_COLORS.lead === '#94d7f2'
  && ECONOMY_BADGE_COLORS.trail === '#f19393' && ECONOMY_BADGE_COLORS.even === '#e7cf89'
  && ECONOMY_BADGE_COLORS.unknown === '#90a4af' && ECONOMY_BADGE_COLORS.total === '#e2ce8f');

const chaos = buildEconomyBadges(liveEconomy, geometry1080, 'CHAOS');
check('我方在右（CHAOS）：右队总额=我方 32,150、左队总额=敌方 30,600', chaos.ownOnLeft === false
  && chaos.team[0].text === '30,600' && chaos.team[0].side === 'enemy'
  && chaos.team[2].text === '32,150' && chaos.team[2].side === 'ally'
  && chaos.team[1].tone === 'lead' && chaos.team[1].arrow === 1);
check('我方在右时逐行箭头方向对调（领→右，落←）', chaos.rows.map(b => b.arrow).join(',') === '1,-1,0,1,-1' && chaos.rows.map(b => b.tone).join(',') === 'lead,trail,even,lead,trail');
check('我方阵营缺失按 ORDER（左侧）处理', buildEconomyBadges(liveEconomy, geometry1080, undefined).ownOnLeft === true);

const equipOnly = { allyTotal: 30000, enemyTotal: 33000, diff: -3000, rows: rows.map(r => ({ role: r.role, label: r.label, allyValue: r.allyValue, enemyValue: r.enemyValue })) };
const equip = buildEconomyBadges(equipOnly, geometry1080, 'ORDER');
check('无 live 时回退装备参考值（老快照/回放不丢浮窗）', equip.liveMode === false && equip.mode === 'equipment'
  && equip.team[0].text === '30,000' && equip.team[1].text === '3,000' && equip.team[1].tone === 'trail' && equip.team[1].arrow === 1
  && equip.team[2].text === '33,000' && equip.rows[0].text === '1,000' && equip.rows[1].tone === 'trail');
const liveNullTotals = { allyTotal: 30000, enemyTotal: 33000, live: { allyTotal: null, enemyTotal: 30600 }, rows };
check('live 任一方总额缺失时视为无实时数据并回退（不把 null 当 0）', buildEconomyBadges(liveNullTotals, geometry1080, 'ORDER').mode === 'equipment');

const partialRows = rows.map((r, i) => i === 1 ? { role: r.role, label: r.label } : (i === 2 ? { role: r.role, label: r.label, allyLiveValue: 7100 } : r));
const partial = buildEconomyBadges({ live: { allyTotal: 32150, enemyTotal: 30600, diff: 1550 }, rows: partialRows }, geometry1080, 'ORDER');
check('任一行一方数据缺失：徽章显示 “—”、灰色 unknown、无箭头（不显示成 0）',
  partial.rows[1].text === '—' && partial.rows[1].tone === 'unknown' && partial.rows[1].arrow === 0
  && partial.rows[2].text === '—' && partial.rows[2].tone === 'unknown' && partial.rows[2].arrow === 0);
check('合计缺失显示 “—” 且团队差值灰色无箭头', (() => {
  const m = buildEconomyBadges({ rows: [{ role: 'TOP', label: '上单' }] }, geometry1080, 'ORDER');
  return m.team[0].text === '—' && m.team[2].text === '—' && m.team[1].text === '—' && m.team[1].tone === 'unknown' && m.team[1].arrow === 0;
})());
check('微小差距四舍五入为 0 时按持平处理并去掉箭头（文字与颜色/箭头一致）', (() => {
  const m = buildEconomyBadges({ live: { allyTotal: 1000.4, enemyTotal: 1000 }, rows: [] }, geometry1080, 'ORDER');
  return m.team[1].text === '0' && m.team[1].tone === 'even' && m.team[1].arrow === 0 && m.rows.length === 5 && m.rows.every(b => b.text === '—');
})());
check('五行固定输出：缺少的行补 “—”，并按 role 匹配乱序 rows', (() => {
  const shuffled = { live: { allyTotal: 10, enemyTotal: 5 }, rows: [rows[3], rows[0]] };
  const m = buildEconomyBadges(shuffled, geometry1080, 'ORDER');
  return m.rows.length === 5 && m.rows[0].text === '1,200' && m.rows[3].text === '1,150' && m.rows[1].text === '—' && m.rows[4].text === '—';
})());
const big = buildEconomyBadges(liveEconomy, { width: 2560, height: 1440, globalScale: 0.35, mirrored: false }, 'ORDER');
check('2560×1440 / GS0.35 时尺寸与行位按原生计分板几何缩放', near(big.scale, 1440 / 1080) && near(big.rows[0].width, 48 * 1440 / 1080)
  && near(big.rows[0].y, big.geometry.panelTop + big.geometry.pitch * 0.5) && big.rows[0].fontSize === Math.max(8, Math.round(11 * 1440 / 1080)));
check('画布非法或空经济数据返回 null', buildEconomyBadges(null, geometry1080, 'ORDER') === null && buildEconomyBadges({ rows: [] }, { width: 10, height: 10 }, 'ORDER') === null);

// ---------- 接线：overlay / CSS / 桌面壳 ----------
const overlayJs = read('../public/overlay.js');
const styles = read('../public/styles.css');
const hextech = read('../public/hextech.css');
const desktop = read('../../desktop/src/LoLCoachDesktop.cs');
check('overlay 接入徽章模型并用原生计分板几何定位', overlayJs.includes("from './economy-badges.mjs'")
  && overlayJs.includes('buildEconomyBadges(e, {') && overlayJs.includes('window.innerWidth, height: window.innerHeight')
  && overlayJs.includes('overlayHud.globalScale') && overlayHudUsesParsedGeometry(overlayJs));
function overlayHudUsesParsedGeometry(source) {
  return source.includes('parseOverlayGeometryMessage(message)') && source.includes('overlayHud.globalScale = geometry.globalScale') && source.includes('overlayHud.mirrored = geometry.mirrored');
}
check('旧左侧经济小窗（面板/行/头像/说明）已从 overlay 移除', !overlayJs.includes('ov-econ-panel') && !overlayJs.includes('ov-econ-row') && !overlayJs.includes('ov-econ-avatar') && !overlayJs.includes('ov-econ-note') && !overlayJs.includes('ov-econ-head'));
check('overlay 绘制徽章与箭头（无暗幕、整层点击穿透）', overlayJs.includes('ov-econ-badge') && overlayJs.includes('ov-econ-arrow')
  && overlayJs.includes("class=\"ov-econ-layer\" role=\"group\"") && !overlayJs.includes('ov-econ-scrim'));
check('styles.css：经济层仍为绝对定位整屏透明层，徽章/箭头按 Seraphine 规格（2px 圆角、深色底、四种色值）',
  styles.includes('.ov-econ-layer { position: absolute; inset: 0; z-index: 8; pointer-events: none; background: transparent; }')
  && styles.includes('.ov-econ-badge {') && styles.includes('border: 1px solid #627988;') && styles.includes('border-radius: 2px;')
  && styles.includes('background: rgba(3,16,22,.9608);') && styles.includes('color: #94d7f2;') && styles.includes('color: #f19393;')
  && styles.includes('color: #e7cf89;') && styles.includes('color: #90a4af;') && styles.includes('.ov-econ-badge.ov-econ-total { border-color: #a38d52; color: #e2ce8f; }')
  && !styles.includes('--ov-econ-w') && !styles.includes('.ov-econ-panel'));
check('hextech.css R 段：旧经济面板卡片覆写已移除，改为徽章主题色（含 game-overlay-body 限定）', (() => {
  const marker = 'R 局内浮窗 · 与主界面统一的形态语言';
  const start = hextech.indexOf(marker);
  const section = start >= 0 ? hextech.slice(start) : '';
  return start >= 0 && !section.includes('.game-overlay-body .ov-econ-panel') && !section.includes('.game-overlay-body .ov-econ-row')
    && section.includes('.game-overlay-body .ov-econ-badge {') && section.includes('rgba(3, 16, 22, .9608)')
    && section.includes('.game-overlay-body .ov-econ-badge.is-lead') && section.includes('color: #94d7f2;');
})());
check('桌面壳 PostGeometry 发 overlay-geometry:<w>,<h>,<scale>,<mirrored>，PushOverlayState 每次带几何',
  desktop.includes('internal void PostGeometry(int width, int height, float globalScale, bool mirrored)')
  && desktop.includes('"overlay-geometry:"') && desktop.includes('_overlay.PostGeometry(_overlay.Width, _overlay.Height, _gameConfigScale, _gameConfigMirrored);'));
check('桌面壳按住 Tab 期间节流重读 game.cfg，设置变化时重推几何',
  desktop.includes('private bool RefreshGameHudSettings(bool force)') && desktop.includes('if (wantEconomy) hudChanged = RefreshGameHudSettings(false);')
  && desktop.includes('if (wantEconomy != _econVisible || (wantEconomy && hudChanged))'));

console.log('ECONOMY_BADGES_REGRESSION ' + passed + '/' + passed + ' PASS');
