/**
 * 小地图在屏幕上的位置与大小。
 *
 * 数据来源：英雄联盟自己的 game.cfg（只读）——[HUD] MinimapScale、FlipMiniMap，
 * 以及 [General] Width / Height。模型参考 Remus3/Amberstone 的 minimap_geometry.py
 * （2026-06-21 在 MinimapScale=1.62 / 1920×1080 下实测的仿射公式）；这里只做
 * 本地读取、几何换算与说明，不来自进程内存，也不操作游戏。
 *
 * 注意：小地图是 1080p 画面里的右下/左下角方块；如果共享的是窗口而不是整屏、
 * 或游戏分辨率与 game.cfg Width/Height 不一致，应把归一化比例乘到实际视频尺寸上，
 * 视频画幅与游戏内部分辨率不一致时识别会有偏差。
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { discoverLeagueConfigDirs } from './lol-hotkeys.mjs';

export const MINIMAP_GEOMETRY_VERSION = '1.0.0';
/** 游戏默认 MinimapScale；仅在读不到 game.cfg 时兜底（届时会明确标记为 fallback）。 */
export const DEFAULT_MINIMAP_SCALE = 1.62;

const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value)));

function finite(value, fallback = null) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** 读取 game.cfg 文本里的 [General] / [HUD] 片段；只解析本模块用到的少量键。 */
export function parseGameCfg(text) {
  const entries = new Map();
  let section = '';
  for (const rawLine of String(text ?? '').replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) continue;
    const sec = /^\[([^\]]+)\]$/.exec(line);
    if (sec) { section = sec[1].trim().toLowerCase(); continue; }
    const m = /^([^=]+?)\s*=\s*(.*)$/.exec(line);
    if (!m || !section) continue;
    entries.set(`${section}.${m[1].trim().toLowerCase()}`, m[2].trim());
  }
  const val = key => entries.get(key) ?? null;
  const flip = val('hud.flipminimap');
  return {
    width: finite(val('general.width')),
    height: finite(val('general.height')),
    minimapScale: finite(val('hud.minimapscale')),
    flipMiniMap: /^(1|true|yes)$/i.test(String(flip ?? '').trim()),
    rawFlipMiniMap: flip,
    globalScale: finite(val('hud.globalscale')),
    shopScale: finite(val('hud.shopscale')),
  };
}

/** 在候选 game.cfg 中按修改时间挑最新的可解析文件；找不到时返回 fallback 配置。 */
function readBestGameCfg(configDirs = null) {
  const candidates = [];
  const add = (file, via) => {
    const key = String(file).toLowerCase();
    if (candidates.some(c => c.key === key)) return;
    candidates.push({ key, file, via });
  };
  if (process.env.LOLCOACH_GAME_CFG) add(resolve(process.env.LOLCOACH_GAME_CFG), 'LOLCOACH_GAME_CFG');
  const dirs = Array.isArray(configDirs) ? configDirs : discoverLeagueConfigDirs();
  for (const dir of dirs) {
    if (!dir || typeof dir !== 'string') continue;
    add(join(dir, 'game.cfg'), 'config-dir');
    if (dir.toLowerCase().endsWith('game.cfg')) add(dir, 'explicit-file');
  }
  let best = null;
  for (const c of candidates) {
    try {
      if (!existsSync(c.file)) continue;
      const st = statSync(c.file);
      if (!st.isFile()) continue;
      const parsed = parseGameCfg(readFileSync(c.file, 'utf8'));
      if (!best || st.mtimeMs > best.mtimeMs) best = { ...c, mtimeMs: st.mtimeMs, parsed };
    } catch { /* 读不到就试下一个 */ }
  }
  return best;
}

/**
 * 按 game.cfg 计算小地图框。
 * 归一化坐标：左上 (0,0)，右下 (1,1)；flip 时位置改到左下，同时把地图内容当作
 * 旋转 180° 后做坐标回正（本机 FlipMiniMap=0，翻转模式未在真实游戏里校准）。
 */
export function computeMinimapGeometry({ screenWidth = 1920, screenHeight = 1080, minimapScale = DEFAULT_MINIMAP_SCALE, flipMiniMap = false } = {}) {
  const w = Math.max(640, finite(screenWidth, 1920));
  const h = Math.max(360, finite(screenHeight, 1080));
  const s = finite(minimapScale, DEFAULT_MINIMAP_SCALE) > 0 ? finite(minimapScale, DEFAULT_MINIMAP_SCALE) : DEFAULT_MINIMAP_SCALE;
  const sideFrac = clamp(0.0764 * s + 0.1651, 0.15, 0.45);
  const side = sideFrac * h;
  const marginR = 0.0039 * w;
  const marginB = 0.0069 * h;
  const left = flipMiniMap ? marginR : w - marginR - side;
  const top = h - marginB - side;
  const x = clamp(left / w, 0, 1);
  const y = clamp(top / h, 0, 1);
  return {
    width: w, height: h,
    minimapScale: s, flipMiniMap: Boolean(flipMiniMap),
    rect: { x: Math.round(left), y: Math.round(top), w: Math.round(side), h: Math.round(side) },
    fractions: {
      x: Math.round(x * 1e6) / 1e6, y: Math.round(y * 1e6) / 1e6,
      w: Math.round((side / w) * 1e6) / 1e6, h: Math.round((side / h) * 1e6) / 1e6,
    },
    sideFractionOfHeight: Math.round(sideFrac * 1e6) / 1e6,
    source: flipMiniMap ? 'game.cfg' : 'game.cfg',
    formula: 'side_frac = clamp(0.0764 * MinimapScale + 0.1651, 0.15, 0.45)',
  };
}

/**
 * 读取 game.cfg 并返回给界面/客户端的小地图几何。
 * 返回字段含归一化 fractions（前端乘实际 videoWidth/videoHeight）和 1920×1080 参考 rect。
 */
export function detectMinimapLayout({ configDirs = null, screenWidth = null, screenHeight = null } = {}) {
  const found = readBestGameCfg(configDirs);
  const cfg = found?.parsed ?? null;
  // 注意：Number(null) === 0 是有限数，不能直接 finite(screenWidth, null) ?? fallback。
  // 未传覆盖值时，必须回退到 game.cfg 的 [General] Width/Height。
  const w = screenWidth === null || screenWidth === undefined
    ? finite(cfg?.width, 1920)
    : finite(screenWidth, finite(cfg?.width, 1920));
  const h = screenHeight === null || screenHeight === undefined
    ? finite(cfg?.height, 1080)
    : finite(screenHeight, finite(cfg?.height, 1080));
  const scale = finite(cfg?.minimapScale, null);
  const flip = Boolean(cfg?.flipMiniMap);
  const geom = computeMinimapGeometry({ screenWidth: w, screenHeight: h, minimapScale: scale && scale > 0 ? scale : DEFAULT_MINIMAP_SCALE, flipMiniMap: flip });
  const available = Boolean(found && scale && scale > 0);
  return {
    ok: true,
    available,
    source: available ? 'game.cfg' : 'fallback',
    sourcePath: found?.file ?? null,
    sourceMtime: found ? new Date(found.mtimeMs).toISOString() : null,
    screenWidth: geom.width, screenHeight: geom.height,
    minimapScale: geom.minimapScale, flipMiniMap: geom.flipMiniMap,
    rect: geom.rect, fractions: geom.fractions,
    sideFractionOfHeight: geom.sideFractionOfHeight,
    formula: geom.formula,
    gameCfg: cfg ? { width: cfg.width, height: cfg.height, minimapScale: cfg.minimapScale, flipMiniMap: cfg.flipMiniMap, globalScale: cfg.globalScale, shopScale: cfg.shopScale } : null,
    message: available
      ? `已读取 game.cfg：MinimapScale=${geom.minimapScale}，FlipMiniMap=${geom.flipMiniMap ? 1 : 0}，画面 ${geom.width}×${geom.height}；小地图约 ${geom.rect.w}×${geom.rect.h}，位于 (${geom.rect.x}, ${geom.rect.y})。`
      : '未读到 game.cfg 的小地图设置；暂按常见 MinimapScale 1.62 估算，位置可能不准。',
  };
}

/** 给前端：把归一化框换算成共享视频像素框；向上取整避免边界裁掉头像。 */
export function minimapVideoRect(layout, videoWidth, videoHeight) {
  const f = layout?.fractions;
  const w = Math.max(1, finite(videoWidth, 0) || 0);
  const h = Math.max(1, finite(videoHeight, 0) || 0);
  if (!f || !Number.isFinite(f.x) || !Number.isFinite(f.w)) return null;
  const sx = Math.max(0, Math.min(w - 1, Math.round(f.x * w)));
  const sy = Math.max(0, Math.min(h - 1, Math.round(f.y * h)));
  const sw = Math.max(1, Math.min(w - sx, Math.round(f.w * w)));
  const sh = Math.max(1, Math.min(h - sy, Math.round(f.h * h)));
  return { sx, sy, sw, sh };
}
