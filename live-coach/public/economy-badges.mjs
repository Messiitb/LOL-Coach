/**
 * 按住 Tab · 计分板中轴线上的装备价值差徽章 —— 纯逻辑模块（不依赖 DOM，可在 Node 中直接测试）。
 *
 * 背景：
 * - 旧版「贴计分板左侧的实时经济小窗」改为 Seraphine 风格的计分板中轴徽章列：
 *   顶部 3 枚（左队总经济 / 差值 / 右队总经济）+ 与原生计分板 5 行对齐的逐行差值徽章；
 *   - 徽章样式（尺寸、配色、箭头）对照 Seraphine app/overlay/scoreboard.py 的默认对齐复刻；
 *   - 行位置不再用 Seraphine 的 29.3% / 7.13% 常量，改用本项目按 2026-12-30 03:19
 *     1920×1080 实机截图实测标定的 computeScoreboardGeometry（行心 349/425/501/577/653）。
 * - 徽章只绘制数字与箭头，不压暗屏幕、不拦截鼠标（浮层整张点击穿透）。
 * - 颜色按「我方是否领先」：领先蓝 #94d7f2、落后红 #f19393、持平金 #e7cf89、未知灰 #90a4af；
 *   箭头指向装备价值更高的一侧（与颜色含义相互独立）。
 * - 数据语义：economy.* 均为我方(ally) − 敌方(enemy)；原生计分板蓝队 ORDER 在左、红队 CHAOS 在右。
 */
import { computeScoreboardGeometry } from './native-scoreboard.mjs';

/** 桌面壳在 game.cfg 缺失或尚未推送前使用的默认 HUD 设置（对应实机标定截图 2026-12-30 03:19）。 */
export const DEFAULT_HUD_GEOMETRY = Object.freeze({ globalScale: 0.05, mirrored: true });

export const OVERLAY_GEOMETRY_PREFIX = 'overlay-geometry:';

export const ECONOMY_BADGE_COLORS = Object.freeze({
  lead: '#94d7f2',
  trail: '#f19393',
  even: '#e7cf89',
  unknown: '#90a4af',
  total: '#e2ce8f',
});

const ROW_ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
const ROW_LABELS = ['上单', '打野', '中单', '下路', '辅助'];

function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 解析桌面壳发来的 "overlay-geometry:<w>,<h>,<globalScale>,<mirrored>"；非法消息返回 null。 */
export function parseOverlayGeometryMessage(message) {
  const text = String(message ?? '');
  if (!text.startsWith(OVERLAY_GEOMETRY_PREFIX)) return null;
  const parts = text.slice(OVERLAY_GEOMETRY_PREFIX.length).split(',');
  if (parts.length !== 4 || parts.some(part => part.trim() === '')) return null;
  const nums = parts.map(Number);
  if (!nums.every(Number.isFinite)) return null;
  const width = Math.round(nums[0]);
  const height = Math.round(nums[1]);
  if (width < 64 || height < 64) return null;
  return {
    width,
    height,
    globalScale: clamp(nums[2], 0, 1),
    mirrored: nums[3] !== 0,
  };
}

function fmtGoldText(value) {
  if (value === null) return '—';
  // 与预览及 Seraphine 一致：四舍五入后取绝对值、千分位；0 显示 "0"。
  return Math.round(Math.abs(value)).toLocaleString('en-US');
}

function toneOf(diff) {
  // diff 已四舍五入；null 表示一方数据缺失。
  if (diff === null) return 'unknown';
  if (diff > 0) return 'lead';
  if (diff < 0) return 'trail';
  return 'even';
}

function roundedDiff(ally, enemy) {
  if (ally === null || enemy === null) return null;
  return Math.round(ally - enemy);
}

/**
 * 构建徽章模型。
 * @param {object} economy  /api/state 的 assistant.economy（rows 为 我方-敌方）
 * @param {object} geometry { width, height, globalScale, mirrored } —— width/height 用页面 CSS 像素（window.innerWidth/innerHeight）
 * @param {string} ownTeam  我方阵营 'ORDER'（蓝，计分板左侧）或 'CHAOS'（红，右侧）；未知按 ORDER
 * @returns {null | object}
 */
export function buildEconomyBadges(economy, geometry, ownTeam) {
  if (!economy || typeof economy !== 'object' || !Array.isArray(economy.rows)) return null;
  const input = geometry && typeof geometry === 'object' ? geometry : {};
  const geo = computeScoreboardGeometry({
    width: input.width,
    height: input.height,
    globalScale: input.globalScale ?? DEFAULT_HUD_GEOMETRY.globalScale,
    mirrored: input.mirrored ?? DEFAULT_HUD_GEOMETRY.mirrored,
  });
  if (!geo) return null;

  // 与旧小窗一致：优先实时经济估算（实时双方总额都有效时）；旧快照没有 live、或任一方估算缺失时
  // 回退到装备参考值，避免整个浮窗消失。缺失单独一方时该值为 null，徽章显示 "—" 而不是 0。
  const liveAlly = finiteNumber(economy.live && economy.live.allyTotal);
  const liveEnemy = finiteNumber(economy.live && economy.live.enemyTotal);
  const liveMode = Boolean(economy.live) && liveAlly !== null && liveEnemy !== null;
  const allyTotal = liveMode ? liveAlly : finiteNumber(economy.allyTotal);
  const enemyTotal = liveMode ? liveEnemy : finiteNumber(economy.enemyTotal);

  const scale = geo.height / 1080;
  const headerY = geo.panelTop - geo.pitch; // 顶部装饰边带（实机 1080/GS0.05 ≈ 235，Seraphine 默认 234）
  const ownOnLeft = String(ownTeam ?? '').trim().toUpperCase() !== 'CHAOS';

  const leftTotal = ownOnLeft ? allyTotal : enemyTotal;
  const rightTotal = ownOnLeft ? enemyTotal : allyTotal;
  const teamDiff = roundedDiff(allyTotal, enemyTotal);
  const teamArrow = teamDiff === null || teamDiff === 0 ? 0 : (teamDiff > 0 ? 1 : -1) * (ownOnLeft ? -1 : 1);

  const badgeWidth = 48 * scale;
  const totalWidth = 66 * scale;
  const badgeHeight = 18 * scale;
  const fontSize = Math.max(8, Math.round(11 * scale));

  const makeBadge = (key, kind, x, y, width, text, tone, arrow, extra = {}) => ({
    key,
    kind,
    x,
    y,
    width,
    height: badgeHeight,
    fontSize,
    text,
    tone,
    arrow,
    ...extra,
  });

  const team = [
    makeBadge('team-left', 'total', geo.centreX - 60 * scale, headerY, totalWidth, fmtGoldText(leftTotal), 'total', 0, { side: ownOnLeft ? 'ally' : 'enemy' }),
    makeBadge('team-diff', 'diff', geo.centreX, headerY, badgeWidth, fmtGoldText(teamDiff), toneOf(teamDiff), teamArrow, { side: 'diff' }),
    makeBadge('team-right', 'total', geo.centreX + 60 * scale, headerY, totalWidth, fmtGoldText(rightTotal), 'total', 0, { side: ownOnLeft ? 'enemy' : 'ally' }),
  ];

  const byRole = new Map();
  const byLabel = new Map();
  for (const row of economy.rows) {
    if (!row || typeof row !== 'object') continue;
    const role = String(row.role ?? '').trim().toUpperCase();
    const label = String(row.label ?? '').trim();
    if (role && !byRole.has(role)) byRole.set(role, row);
    if (label && !byLabel.has(label)) byLabel.set(label, row);
  }

  const rows = ROW_ROLES.map((role, index) => {
    // 只按 role / 中文标签匹配；仅当同下标行为“无 role 无 label”的旧格式匿名数据时才按序兜底，
    // 避免部分行缺失或乱序时把别的分路数据错配到当前行。
    const candidate = economy.rows[index];
    const anonymous = candidate && typeof candidate === 'object'
      && !String(candidate.role ?? '').trim() && !String(candidate.label ?? '').trim();
    const r = byRole.get(role) || byLabel.get(ROW_LABELS[index]) || (anonymous ? candidate : null);
    let allyRaw = null;
    let enemyRaw = null;
    let allyValue = null;
    let enemyValue = null;
    if (r) {
      allyRaw = finiteNumber(liveMode ? r.allyLiveValue : r.allyValue);
      enemyRaw = finiteNumber(liveMode ? r.enemyLiveValue : r.enemyValue);
      allyValue = liveMode ? finiteNumber(r.allyLiveValue) : finiteNumber(r.allyValue);
      enemyValue = liveMode ? finiteNumber(r.enemyLiveValue) : finiteNumber(r.enemyValue);
      if (allyValue === null && enemyValue === null) { allyRaw = null; enemyRaw = null; }
    }
    const diff = roundedDiff(allyRaw, enemyRaw);
    const arrow = diff === null || diff === 0 ? 0 : (diff > 0 ? 1 : -1) * (ownOnLeft ? -1 : 1);
    const name = r && r.label ? String(r.label) : ROW_LABELS[index];
    const text = fmtGoldText(diff);
    let aria = `${name}：装备价值差 `;
    if (diff === null) aria += '未知';
    else if (diff === 0) aria += '持平';
    else aria += `${diff > 0 ? '我方领先' : '我方落后'} ${Math.abs(diff).toLocaleString('en-US')}G`;
    return makeBadge(`row-${index}`, 'diff', geo.centreX, geo.panelTop + geo.pitch * (index + 0.5), badgeWidth, text, toneOf(diff), arrow, {
      role, label: name, allyValue, enemyValue, diff, ariaLabel: aria,
    });
  });

  return {
    geometry: geo,
    scale,
    headerY,
    ownOnLeft,
    liveMode,
    mode: liveMode ? 'live' : 'equipment',
    team,
    rows,
    badges: [...team, ...rows],
  };
}
