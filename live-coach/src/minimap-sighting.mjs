/**
 * LOL Coach · 小地图英雄侦察（HexCoach 风格的多目标 + 多帧确认）。
 *
 * 只使用用户主动共享的小地图裁剪和本机 ONNX 检测结果：
 * - 检测结果只说明「画面里像某个英雄」；再用己方快照的敌方名单过滤，防误报变成敌方信息。
 * - 同一位英雄要在约 2 帧里被认出，才升级为「已确认」；第一帧只是「确认中」。
 * - 这是画面估算，可能因为图标被遮、缩放、皮肤/特效、贴边而漏检或认错。没看到不等于安全；
 *   不能读取游戏内存、战争迷雾或真实冷却。
 */
import { classifyMinimapPoint, describeMinimapZone } from './minimap-zones.mjs';
import { minimapQuality, qualityText } from './minimap-scout.mjs';

export const MINIMAP_SIGHTING_VERSION = '1.0.0';

const ROLE_LABEL = Object.freeze({
  TOP: '上单', JUNGLE: '打野', MIDDLE: '中单', MID: '中单', BOTTOM: '下路', ADC: '下路', UTILITY: '辅助', SUPPORT: '辅助',
  上路: '上单', 打野: '打野', 中路: '中单', 中单: '中单', 下路: '下路', 辅助: '辅助',
});

export function normalizeChampionApiName(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function roleLabel(enemy) {
  return ROLE_LABEL[String(enemy?.position ?? '').toUpperCase()] || ROLE_LABEL[String(enemy?.position ?? '')] || '英雄';
}

/**
 * 把 ONNX 的 173 类检测结果对到本局敌方五人。
 * 不在敌方名单里的检测不会进入回执/提醒（因为模型没有队伍分类，必须由名单过滤）。
 */
export function buildMinimapSightings(detections, { snapshot, ctx, allyTeam = 'ORDER', flip = false, now = Date.now(), gameTime = 0 } = {}) {
  const enemies = Array.isArray(snapshot?.enemies) ? snapshot.enemies : [];
  const enemyByApi = new Map();
  for (const enemy of enemies) {
    const champ = ctx?.champsById?.get(String(enemy?.championId ?? ''));
    for (const raw of [champ?.apiId, champ?.apiName, enemy?.apiName]) {
      const key = normalizeChampionApiName(raw);
      if (key) enemyByApi.set(key, { enemy, champ });
    }
  }
  // pickEnemyJungler 是现有单头像模板/旧 UI 的「主目标」，这里沿用同一口径，避免两套打野。
  let junglerId = null;
  for (const enemy of enemies) {
    const pos = String(enemy?.position ?? '').toUpperCase();
    const champ = ctx?.champsById?.get(String(enemy?.championId ?? ''));
    if (pos === 'JUNGLE' || String(enemy?.position ?? '') === '打野' || (Array.isArray(champ?.roles) && champ.roles.includes('打野'))) {
      junglerId = String(enemy?.championId ?? '');
      break;
    }
  }
  const best = new Map();
  let ignored = 0;
  let invalid = 0;
  for (const det of detections || []) {
    const apiName = normalizeChampionApiName(det?.apiName ?? det?.name);
    const entry = apiName ? enemyByApi.get(apiName) : null;
    if (!entry) { ignored += 1; continue; }
    const score = Math.max(0, Math.min(1, Number(det?.score) || 0));
    const fx = Number(det?.fx), fy = Number(det?.fy);
    if (!Number.isFinite(fx) || !Number.isFinite(fy)) { invalid += 1; continue; }
    const enemy = entry.enemy;
    const championId = String(enemy?.championId ?? '');
    // 同一英雄一帧只留置信度最高的一只（模型 NMS 之后偶发重叠也用分数兜底）。
    const old = best.get(championId);
    if (old && old.score >= score) continue;
    const safeFx = Math.max(0, Math.min(1, fx));
    const safeFy = Math.max(0, Math.min(1, fy));
    const zone = classifyMinimapPoint(safeFx, safeFy, { flip: Boolean(flip) });
    const desc = describeMinimapZone(zone?.id, allyTeam);
    const isJungler = championId === junglerId;
    const name = enemy?.name || entry.champ?.name || apiName;
    const role = roleLabel(enemy);
    const quality = minimapQuality(score);
    const sighting = {
      found: true,
      champion: {
        id: championId,
        name,
        epithet: enemy?.epithet || entry.champ?.epithet || '',
        icon: enemy?.portrait || `/assets/icons/${championId}.png`,
        position: enemy?.position || '',
      },
      apiName,
      score,
      quality,
      qualityText: qualityText(quality),
      confirmed: false,
      frames: 0,
      status: 'tentative',
      fx: safeFx, fy: safeFy,
      x: Number.isFinite(Number(det?.x)) ? Number(det.x) : null,
      y: Number.isFinite(Number(det?.y)) ? Number(det.y) : null,
      w: Number.isFinite(Number(det?.w)) ? Number(det.w) : null,
      h: Number.isFinite(Number(det?.h)) ? Number(det.h) : null,
      zone: desc,
      short: desc.short,
      owner: desc.owner,
      advice: desc.advice,
      isJungler,
      role,
      headline: `敌方${isJungler ? '打野' : role}${name}在${desc.short}`,
    };
    best.set(championId, sighting);
  }
  const sightings = [...best.values()].sort((a, b) => b.score - a.score);
  return {
    at: new Date(now).toISOString(),
    gameTime: Math.max(0, Number(gameTime) || 0),
    sightings,
    ignored,
    invalid,
    enemyCount: enemies.length,
  };
}

/**
 * 多帧确认：同英雄 + 同区域在近几帧里看到至少 confirmFrames 次，才确认；第一帧是 tentative。
 * - `gapMs` 内的漏一帧不把确认清零；超过 gap 重新计。
 * - `ttlMs` 只是保留旧候选的短暂记忆，避免同一帧又漏又出现时反复闪烁。
 */
export class MinimapSightingTracker {
  constructor({ confirmFrames = 2, gapMs = 3500, ttlMs = 10000 } = {}) {
    this.confirmFrames = Math.max(1, Math.floor(Number(confirmFrames) || 2));
    this.gapMs = Math.max(500, Number(gapMs) || 3500);
    this.ttlMs = Math.max(1000, Number(ttlMs) || 10000);
    this._map = new Map();
  }

  reset() { this._map.clear(); }

  /**
   * @param {Array} sightings 构建自 buildMinimapSightings 的当前帧观测
   * @returns {{all:Array, confirmed:Array, tentative:Array, fresh:Array, at:string}}
   */
  update(sightings = [], now = Date.now()) {
    const incoming = new Map();
    for (const s of sightings || []) {
      if (!s?.champion?.id || !s?.zone?.id) continue;
      const key = `${s.champion.id}|${s.zone.id}`;
      if (!incoming.has(key) || (incoming.get(key)?.score || 0) < (s?.score || 0)) incoming.set(key, s);
    }
    const all = [];
    const fresh = [];
    const next = new Map();
    for (const [key, s] of incoming) {
      const prev = this._map.get(key);
      const recent = prev && now - Number(prev.lastSeen || 0) <= this.gapMs;
      const frames = recent ? Math.min(this.confirmFrames + 5, Number(prev.frames || 0) + 1) : 1;
      const confirmed = frames >= this.confirmFrames;
      const out = { ...s, frames, confirmed, status: confirmed ? 'confirmed' : 'tentative' };
      all.push(out);
      next.set(key, { frames, confirmed, lastSeen: now });
      if (confirmed && !(recent && prev.confirmed)) fresh.push(out);
    }
    // 短暂保留上帧没看到的记录，以防止 1.4s 轮询的某一帧 OCR 误码让确认/回执闪烁（不进入 all）。
    for (const [key, prev] of this._map) {
      if (!next.has(key) && now - Number(prev.lastSeen || 0) <= this.ttlMs) next.set(key, prev);
    }
    this._map = next;
    const confirmed = all.filter(s => s.confirmed);
    const tentative = all.filter(s => !s.confirmed);
    return { all, confirmed, tentative, fresh, at: new Date(now).toISOString() };
  }

  summary() { return { tracked: this._map.size, confirmFrames: this.confirmFrames }; }
}
