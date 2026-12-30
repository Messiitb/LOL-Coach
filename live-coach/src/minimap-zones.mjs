/**
 * 小地图区域名。
 *
 * 分区轮廓参考 Remus3/Amberstone 的 13-district SR grid（sr.json，box-fraction、
 * y-down、blue base 在左下、flip=0 的原始地图坐标）。这里只按点位给中文口语名，
 * 用于语音提醒“敌方打野出现在对方红区”之类的句子；是区域近似，不是精确坐标。
 * 不能从图标位置推断真实冷却、视野或草丛内信息。
 */

const FALLBACK_TERRITORY = Object.freeze({
  orderBlue: 'blue', orderRed: 'red', chaosBlue: 'enemy', chaosRed: 'ally',
});

/** 13 个分区（顺序即优先级：先匹配者优先）。坐标是 [x, y] 的 [0,1] 归一化点。 */
export const MINIMAP_DISTRICTS = Object.freeze([
  { id: 'blue_base', label: '蓝方基地', role: 'base', poly: [[0.0, 0.82], [0.18, 0.82], [0.18, 1.0], [0.0, 1.0]] },
  { id: 'red_base', label: '红方基地', role: 'base', poly: [[0.82, 0.0], [1.0, 0.0], [1.0, 0.18], [0.82, 0.18]] },
  { id: 'baron_pit', label: '大龙坑', role: 'pit', poly: [[0.70, 0.24], [0.76, 0.30], [0.70, 0.36], [0.64, 0.30]] },
  { id: 'dragon_pit', label: '小龙坑', role: 'pit', poly: [[0.30, 0.64], [0.36, 0.70], [0.30, 0.76], [0.24, 0.70]] },
  { id: 'top_river', label: '上半河道', role: 'river', poly: [[0.34, 0.50], [0.66, 0.50], [1.0, 0.16], [0.68, 0.16]] },
  { id: 'bot_river', label: '下半河道', role: 'river', poly: [[0.66, 0.50], [0.34, 0.50], [0.0, 0.84], [0.32, 0.84]] },
  { id: 'mid_lane', label: '中路', role: 'lane', poly: [[0.333, 0.333], [0.667, 0.333], [0.667, 0.667], [0.333, 0.667]] },
  { id: 'top_lane', label: '上路', role: 'lane', poly: [[0.0, 0.0], [0.62, 0.0], [0.62, 0.16], [0.16, 0.16], [0.16, 0.50], [0.0, 0.50]] },
  { id: 'bot_lane', label: '下路', role: 'lane', poly: [[1.0, 1.0], [0.38, 1.0], [0.38, 0.84], [0.84, 0.84], [0.84, 0.50], [1.0, 0.50]] },
  { id: 'jungle_bot_blue', label: '蓝方下半野区', role: 'jungle', team: 'blue', side: 'red', poly: [[0.0, 0.50], [0.20, 0.50], [0.20, 0.64], [0.0, 0.82]] },
  { id: 'jungle_top_red', label: '红方上半野区', role: 'jungle', team: 'red', side: 'blue', poly: [[0.80, 0.50], [1.0, 0.50], [1.0, 0.18], [0.80, 0.36]] },
  { id: 'jungle_top_blue', label: '蓝方上半野区', role: 'jungle', team: 'blue', side: 'blue', poly: [[0.16, 0.16], [0.56, 0.16], [0.56, 0.56], [0.16, 0.56]] },
  { id: 'jungle_bot_red', label: '红方下半野区', role: 'jungle', team: 'red', side: 'red', poly: [[0.44, 0.44], [0.84, 0.44], [0.84, 0.84], [0.44, 0.84]] },
].map(d => Object.freeze({ ...d, poly: d.poly.map(p => Object.freeze([...p])) })));

export const MINIMAP_DISTRICT_BY_ID = Object.freeze(Object.fromEntries(MINIMAP_DISTRICTS.map(d => [d.id, d])));

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
    if (((yi > y) !== (yj > y)) && (x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi)) inside = !inside;
  }
  return inside;
}

function centroid(poly) {
  let x = 0, y = 0;
  for (const p of poly) { x += p[0]; y += p[1]; }
  return [x / poly.length, y / poly.length];
}

function normTeam(allyTeam) { return String(allyTeam ?? '').toUpperCase() === 'CHAOS' ? 'CHAOS' : 'ORDER'; }

/**
 * 把一个点分到最近的分区。x/y 是 0..1（左/上为0）；flip=true 时输入是翻转画面的
 * 坐标，先按 180° 地图翻转回正（本机 FlipMiniMap=0，翻转模式尚未在真实画面校准）。
 */
export function classifyMinimapPoint(xFrac, yFrac, { flip = false } = {}) {
  let x = Number(xFrac), y = Number(yFrac);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  x = Math.max(0, Math.min(1, x)); y = Math.max(0, Math.min(1, y));
  let px = x, py = y;
  if (flip) { px = 1 - x; py = 1 - y; }
  let hit = MINIMAP_DISTRICTS.find(d => pointInPolygon(px, py, d.poly));
  if (!hit) {
    // 很小的边界缝：落到最近的分区中心，避免一句话都没有。
    let best = null, bestD = Infinity;
    for (const d of MINIMAP_DISTRICTS) {
      const [cx, cy] = centroid(d.poly);
      const dd = (cx - px) ** 2 + (cy - py) ** 2;
      if (dd < bestD) { bestD = dd; best = d; }
    }
    hit = best;
  }
  return { ...hit, centroid: hit ? centroid(hit.poly) : null, flipApplied: Boolean(flip) };
}

/** “我方/对方+蓝区/红区”的 owner，用于控制语音措辞。 */
function jungleOwner(district, allyTeam) {
  const team = normTeam(allyTeam);
  if (!district || district.role !== 'jungle') return 'neutral';
  if (team === 'ORDER') return district.team === 'blue' ? 'ally' : 'enemy';
  return district.team === 'red' ? 'ally' : 'enemy';
}

function baseOwner(district, allyTeam) {
  const team = normTeam(allyTeam);
  if (!district || district.role !== 'base') return 'neutral';
  if (team === 'ORDER') return district.id === 'blue_base' ? 'ally' : 'enemy';
  return district.id === 'red_base' ? 'ally' : 'enemy';
}

/** 简称：适合语音里读的短名。 */
export function zoneShortName(zoneId, allyTeam = 'ORDER') {
  const d = MINIMAP_DISTRICT_BY_ID[zoneId];
  if (!d) return '小地图上';
  if (d.role === 'jungle') {
    const mine = jungleOwner(d, allyTeam) === 'ally';
    const color = d.side === 'red' ? '红区' : '蓝区';
    return `${mine ? '我方' : '对方'}${color}`;
  }
  if (d.role === 'base') return baseOwner(d, allyTeam) === 'ally' ? '我方基地' : '对方基地';
  return d.label;
}

/** 返回区域的中文名、是否敌方半区以及给文字提醒的短建议。 */
export function describeMinimapZone(zoneId, allyTeam = 'ORDER') {
  const d = MINIMAP_DISTRICT_BY_ID[zoneId];
  if (!d) return { id: null, role: 'unknown', label: '小地图上', short: '小地图上', owner: 'neutral', advice: '以游戏画面为准。' };
  const short = zoneShortName(zoneId, allyTeam);
  const owner = d.role === 'jungle' ? jungleOwner(d, allyTeam) : d.role === 'base' ? baseOwner(d, allyTeam) : 'neutral';
  let advice;
  if (d.role === 'jungle') advice = owner === 'enemy'
    ? '他这会儿在对方野区，线上暂时少一个威胁，但仍要防他绕河道或三角草来抓；别把没有视野的兵线无脑压进塔。'
    : '他进了我方野区，先退到安全位置并提醒队友看野区入口，别一个人去草丛找他。';
  else if (d.role === 'river') advice = '河道出现敌方打野，先别压线或单独探草，靠向辅助和防守视野。';
  else if (d.role === 'pit') advice = '敌方打野在资源坑附近，可能准备打资源；先确认队友位置和视野，别贸然进河道或进坑。';
  else if (d.role === 'lane') advice = '敌方打野出现在这条线附近，先收回到安全距离，别交关键位移去换血。';
  else if (d.role === 'base') advice = '敌方打野出现在基地附近，先确认回城路线和队友位置，不要在基地外单独逗留。';
  else advice = '先收紧站位，以你看到的游戏画面为准。';
  return { id: d.id, role: d.role, label: d.label, short, owner, advice };
}

/** 仅用于测试和界面说明：小地图分区点是否在已知区域。 */
export function pointInDistrict(xFrac, yFrac, zoneId) {
  const d = MINIMAP_DISTRICT_BY_ID[zoneId]; if (!d) return false;
  return pointInPolygon(xFrac, yFrac, d.poly);
}
