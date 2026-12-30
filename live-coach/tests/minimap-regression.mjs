// 运行：runtime\node.exe live-coach\tests\minimap-regression.mjs
// 小地图几何 / 分区 / 侦察转换 / 会话状态 / 前端纯函数回归（不读真实屏幕）。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseGameCfg, computeMinimapGeometry, minimapVideoRect, detectMinimapLayout } from '../src/minimap-geometry.mjs';
import { classifyMinimapPoint, describeMinimapZone, zoneShortName } from '../src/minimap-zones.mjs';
import { pickEnemyJungler, buildMinimapObservation, minimapFeedText, minimapQuality, isStaleMinimapObservation } from '../src/minimap-scout.mjs';
import { CoachSession } from '../src/coach-core.mjs';
import * as client from '../public/screen.mjs';

let passed = 0;
function check(name, condition) {
  if (!condition) throw new Error(`FAIL ${name}`);
  passed += 1;
  console.log(`PASS ${name}`);
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const cfg = parseGameCfg('[General]\nWidth=1920\nHeight=1080\n[HUD]\nMinimapScale=1.2900\nFlipMiniMap=0\nGlobalScale=0.0500\nShopScale=0.4444\n');
check('读取 game.cfg 的画布与小地图设置', cfg.width === 1920 && cfg.height === 1080 && cfg.minimapScale === 1.29 && !cfg.flipMiniMap && cfg.globalScale === 0.05);
const geom = computeMinimapGeometry({ screenWidth: 1920, screenHeight: 1080, minimapScale: 1.29, flipMiniMap: false });
check('按 MinimapScale 公式算小地图框', geom.rect.w === 285 && geom.rect.h === 285 && geom.rect.x > 1600 && geom.rect.y > 780);
check('几何比例之和与来源', geom.fractions.x + geom.fractions.w < 1.001 && Math.abs(geom.sideFractionOfHeight - (0.0764 * 1.29 + 0.1651)) < 1e-9);
const flipped = computeMinimapGeometry({ screenWidth: 1920, screenHeight: 1080, minimapScale: 1.29, flipMiniMap: true });
check('FlipMiniMap 时改到左下角', flipped.rect.x < 20 && flipped.rect.y === geom.rect.y);
const vr = minimapVideoRect(geom, 1920, 1080);
const rr = client.regionRect({ x: geom.fractions.x, y: geom.fractions.y, width: geom.fractions.w, height: geom.fractions.h }, 1920, 1080);
check('前端 regionRect 与小地图裁框一致', JSON.stringify(vr) === JSON.stringify(rr) && rr.sw === 285 && rr.sy + rr.sh <= 1080);
const prevCfg = process.env.LOLCOACH_GAME_CFG;
process.env.LOLCOACH_GAME_CFG = 'Z:\\__not_a_real_game_cfg__.cfg';
const fallback = detectMinimapLayout({ configDirs: [] });
process.env.LOLCOACH_GAME_CFG = prevCfg;
check('读不到 game.cfg 明确标记 fallback，不伪装已校准', fallback.ok === true && fallback.available === false && fallback.source === 'fallback');
const cfgDir = mkdtempSync(join(tmpdir(), 'lolcoach-mmcfg-'));
writeFileSync(join(cfgDir, 'game.cfg'), '[General]\r\nWidth=1920\r\nHeight=1080\r\n[HUD]\r\nMinimapScale=1.2900\r\nFlipMiniMap=0\r\n');
const fromCfg = detectMinimapLayout({ configDirs: [cfgDir] });
rmSync(cfgDir, { recursive: true, force: true });
check('未传屏幕大小时回退 game.cfg 的 1920×1080（不是 Number(null)=0）', fromCfg.screenWidth === 1920 && fromCfg.screenHeight === 1080 && fromCfg.rect.w === 285 && fromCfg.rect.x > 1620 && fromCfg.rect.y > 780);

const mid = classifyMinimapPoint(0.5, 0.34);
check('中心点落入中路分区', mid?.id === 'mid_lane' && mid.role === 'lane');
check('河道分区可读为下半河道', classifyMinimapPoint(0.258, 0.574)?.id === 'bot_river');
check('蓝方视角的敌方红区简称正确', zoneShortName('jungle_bot_red', 'ORDER') === '对方红区' && zoneShortName('jungle_bot_red', 'CHAOS') === '我方红区');
check('大龙坑有中文化名与建议', describeMinimapZone('baron_pit', 'ORDER').label === '大龙坑' && describeMinimapZone('baron_pit', 'ORDER').advice.length > 10);
check('flip 时翻转回正分区', classifyMinimapPoint(0.742, 0.426, { flip: true })?.id === 'bot_river');

const enemies = [
  { championId: 64, name: '盲僧', epithet: '盲僧', position: 'JUNGLE', portrait: '/assets/icons/64.png' },
  { championId: 51, name: '凯特琳', position: 'BOTTOM', portrait: '/assets/icons/51.png' },
];
const enemy = pickEnemyJungler({ enemies });
check('官方有打野分路时直接选敌方打野', enemy?.name === '盲僧' && enemy?.positionBasis === 'official_position');
const ctx = { champsById: new Map([['64', { roles: ['打野'] }], ['51', { roles: ['射手'] }]]) };
const noPos = enemies.map(e => ({ ...e, position: '' }));
check('没有官方分路时按英雄职业兜底', pickEnemyJungler({ enemies: noPos }, ctx)?.positionBasis === 'champion_roles_fallback');
check('无可用敌方打野时返回 null', pickEnemyJungler({ enemies: [] }) === null && pickEnemyJungler({ enemies: noPos }, null) === null);

const raw = { ok: true, found: true, score: 0.82, x: 73, y: 163, fx: 0.258, fy: 0.574, w: 27, h: 27 };
const obs = buildMinimapObservation(raw, { enemy, allyTeam: 'ORDER', flip: false, now: 1700000000000, gameTime: 431 });
check('命中结果转成中文区域与可执行建议', obs.found === true && obs.zone.id === 'bot_river' && obs.short === '下半河道' && obs.advice.includes('先别压线'));
check('匹配质量按分数分档', minimapQuality(0.82) === 'high' && minimapQuality(0.65) === 'medium' && minimapQuality(0.55) === 'low');
check('没匹配到不等于安全', buildMinimapObservation({ ...raw, found: false, score: 0.31 }, { enemy }).message.includes('不能当作安全'));
check('缺少敌方打野信息时不猜头像', buildMinimapObservation(raw, { enemy: null }).unavailable === true && buildMinimapObservation(raw, { enemy: null }).found === false);
check('识别错误原样暴露', buildMinimapObservation({ ok: false, error: 'worker 未就绪' }, { enemy }).error === 'worker 未就绪');
check('提醒文字带估算与滞后说明', minimapFeedText(obs).includes('延迟') && minimapFeedText(obs).includes('以你屏幕看到的为准'));
check('超过 20 秒的观察判为过期', isStaleMinimapObservation(obs, 1700000000000 + 21000) === true && isStaleMinimapObservation(obs, 1700000000000 + 5000) === false);

const coach = new CoachSession('live');
const now = 1700000000000;
let pm = coach.observeMinimap(obs, now);
check('会话记录一次命中观察', pm.hits === 1 && pm.observations === 1 && pm.last.found === true && pm.lastSeenAgeSec === 0);
check('首个观察进入提醒流并标记 category', coach.feed.filter(x => x.category === 'minimap').length === 1 && coach.feed.some(x => x.source === 'minimap'));
coach.observeMinimap(obs, now + 2000);
check('同一区域连续命中不重复刷提醒', coach.feed.filter(x => x.category === 'minimap').length === 1 && coach.publicMinimap(now + 2000).observations === 2);
const river = buildMinimapObservation({ ...raw, fx: 0.50, fy: 0.45, score: 0.7 }, { enemy, allyTeam: 'ORDER', flip: false, now: now + 4000, gameTime: 440 });
coach.observeMinimap(river, now + 4000);
check('换区域会再提醒一次并保留上次看到', coach.feed.filter(x => x.category === 'minimap').length === 2 && coach.publicMinimap(now + 4000).lastSeen.zone.id !== obs.zone.id);
coach.observeMinimap(buildMinimapObservation({ ...raw, found: false, score: 0.2 }, { enemy }), now + 7000);
pm = coach.publicMinimap(now + 7000);
check('一次漏检不清空上次位置', pm.last.found === false && pm.lastSeen.found === true && pm.lastSeenAgeSec === 3);
coach.observeMinimap(buildMinimapObservation({ ...raw, found: false, score: 0.2 }, { enemy }), now + 27000);
pm = coach.publicMinimap(now + 27000);
check('超过 20 秒没再看到时标为 stale', pm.lastSeenAgeSec === 23 && pm.stale === true);
const stop = coach.stopScreen();
check('停止屏幕识读会清空小地图观察', stop && stop.minimap && stop.minimap.observations === 0 && stop.minimap.last === null);

const html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
const screenSrc = readFileSync(join(ROOT, 'public', 'screen.mjs'), 'utf8');
check('页面有小地图回执与裁剪画布', html.includes('screenMapLine') && html.includes('screenMapCanvas') && screenSrc.includes('drawMinimapRegion'));
check('前端不再声称不理解小地图', !html.includes('只识读文字，不理解小地图') && html.includes('小地图 · 敌方英雄估位') && html.includes('screenSightings'));
check('质量标签与 OCR 小地图文案共存', client.MINIMAP_QUALITY_LABEL.high === '匹配度较高' && screenSrc.includes('小地图裁剪未就绪'));

console.log(`MINIMAP_REGRESSION ${passed}/${passed} PASS`);
