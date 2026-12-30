/**
 * LOL Coach · 小地图侦察：把「敌方打野头像在哪」翻译成可读、克制的提醒。
 *
 * 只在用户主动共享屏幕后启用。位置来自本机画面里的小地图图像匹配，不是官方数据，
 * 可能有几秒延迟，也会因为图标被遮挡、皮肤/特效、缩放过期等原因漏检或认错。
 * 「没匹配到」只表示这张小地图上没认出对应头像，不代表敌方打野不在附近或没有威胁。
 */
import { classifyMinimapPoint, describeMinimapZone } from './minimap-zones.mjs';

export const MINIMAP_SCOUT_VERSION = '1.0.0';
export const MINIMAP_MATCH_THRESHOLD = 0.55;

export function pickEnemyJungler(snapshot, ctx = null) {
  const enemies = Array.isArray(snapshot?.enemies) ? snapshot.enemies : [];
  if (!enemies.length) return null;
  let found = enemies.find(p => String(p?.position ?? '').toUpperCase() === 'JUNGLE' || String(p?.position ?? '') === '打野');
  let basis = found ? 'official_position' : '';
  if (!found && ctx?.champsById) {
    found = enemies.find(p => {
      const champ = ctx.champsById.get(String(p?.championId ?? ''));
      return Array.isArray(champ?.roles) && champ.roles.includes('打野');
    });
    if (found) basis = 'champion_roles_fallback';
  }
  if (!found) return null;
  return {
    id: String(found.championId ?? ''),
    name: found.name || '敌方打野',
    epithet: found.epithet || '',
    icon: found.portrait || `/assets/icons/${found.championId ?? ''}.png`,
    position: found.position || 'JUNGLE',
    positionBasis: basis,
  };
}

export function minimapQuality(score) {
  const s = Number(score) || 0;
  if (s >= 0.75) return 'high';
  if (s >= 0.62) return 'medium';
  return 'low';
}

export function qualityText(quality) {
  return { high: '匹配度较高', medium: '匹配度中等', low: '匹配度偏低' }[quality] || '匹配度未知';
}

export function isStaleMinimapObservation(obs, now = Date.now(), maxAgeMs = 20000) {
  if (!obs?.found || !obs?.at) return true;
  const t = Date.parse(obs.at);
  return !Number.isFinite(t) || now - t > maxAgeMs;
}

/**
 * 把 OpenCV 的原始结果转成界面/提醒用的观察对象。
 * `visionResult` 可为 worker 返回的 `{ok,found,score,fx,fy,...}` 或错误；
 * `enemy` 来自 pickEnemyJungler。
 */
export function buildMinimapObservation(visionResult, { enemy, allyTeam = 'ORDER', flip = false, now = Date.now(), gameTime = 0 } = {}) {
  const at = new Date(now).toISOString();
  const base = {
    at,
    gameTime: Math.max(0, Number(gameTime) || 0),
    champion: enemy ? { id: enemy.id, name: enemy.name, epithet: enemy.epithet || '', icon: enemy.icon || '' } : null,
    threshold: MINIMAP_MATCH_THRESHOLD,
  };
  if (!enemy) {
    return { ...base, found: false, unavailable: true, score: 0, quality: 'none', message: '官方接口尚未给出敌方打野的分路信息，暂时不能确定要匹配哪个头像。' };
  }
  if (!visionResult || visionResult.ok === false) {
    return { ...base, found: false, error: String(visionResult?.error || '小地图识别暂不可用'), score: 0, quality: 'none' };
  }
  const score = Math.max(0, Math.min(1, Number(visionResult.score) || 0));
  const found = Boolean(visionResult.found);
  const quality = found ? minimapQuality(score) : 'none';
  if (!found) {
    return { ...base, found: false, score, quality, threshold: Math.max(0, Number(visionResult.threshold) || MINIMAP_MATCH_THRESHOLD), message: '这一帧没有匹配到敌方打野头像；可能图标被遮挡、不在小地图里，或识别没有命中，不能当作安全。' };
  }
  const fx = Number(visionResult.fx), fy = Number(visionResult.fy);
  const zone = classifyMinimapPoint(Number.isFinite(fx) ? fx : 0.5, Number.isFinite(fy) ? fy : 0.5, { flip: Boolean(flip) });
  const desc = describeMinimapZone(zone?.id, allyTeam);
  return {
    ...base,
    found: true,
    score,
    quality,
    x: Number.isFinite(Number(visionResult.x)) ? Number(visionResult.x) : null,
    y: Number.isFinite(Number(visionResult.y)) ? Number(visionResult.y) : null,
    fx: Number.isFinite(fx) ? fx : null,
    fy: Number.isFinite(fy) ? fy : null,
    w: Number.isFinite(Number(visionResult.w)) ? Number(visionResult.w) : null,
    h: Number.isFinite(Number(visionResult.h)) ? Number(visionResult.h) : null,
    zone: desc,
    short: desc.short,
    owner: desc.owner,
    advice: desc.advice,
    headline: `敌方打野${enemy.name}在${desc.short}`,
  };
}

export function minimapFeedText(obs) {
  if (!obs?.found || !obs?.headline) return '';
  return `${obs.advice}（根据你主动共享画面的小地图头像识别，可能有几秒延迟；以你屏幕看到的为准。）`;
}
