// 运行：runtime\node.exe live-coach\tests\minimap-onnx-regression.mjs
// 小地图 ONNX 多英雄识别的纯函数回归（不加载模型、不读真实屏幕）。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMinimapSightings, normalizeChampionApiName, MinimapSightingTracker, MINIMAP_SIGHTING_VERSION } from '../src/minimap-sighting.mjs';
import { minimapFeedText } from '../src/minimap-scout.mjs';
import { CoachSession } from '../src/coach-core.mjs';

let passed = 0;
function check(name, condition) {
  if (!condition) throw new Error(`FAIL ${name}`);
  passed += 1;
  console.log(`PASS ${name}`);
}

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const now = 1700000000000;

const enemies = [
  { championId: 35, name: '提莫', epithet: '迅捷斥候', position: 'JUNGLE', portrait: '/assets/icons/35.png' },
  { championId: 103, name: '阿狸', position: 'MIDDLE', portrait: '/assets/icons/103.png' },
  { championId: 51, name: '凯特琳', position: 'BOTTOM', portrait: '/assets/icons/51.png' },
  { championId: 412, name: '锤石', position: 'UTILITY', portrait: '/assets/icons/412.png' },
  { championId: 222, name: '金克丝', position: 'BOTTOM', portrait: '/assets/icons/222.png' },
];
const ctx = {
  champsById: new Map([
    ['35', { apiId: 'Teemo', name: '提莫', roles: ['打野'] }],
    ['103', { apiId: 'Ahri', name: '阿狸', roles: ['法师'] }],
    ['51', { apiId: 'Caitlyn', name: '凯特琳', roles: ['射手'] }],
    ['412', { apiId: 'Thresh', name: '锤石', roles: ['辅助'] }],
    ['222', { apiId: 'Jinx', name: '金克丝', roles: ['射手'] }],
    ['238', { apiId: 'Zed', name: '劫', roles: ['刺客'] }],
  ]),
};

const details = {
  Teemo: { score: 0.91, fx: 0.258, fy: 0.574, x: 73, y: 163, w: 27, h: 27 },
  Ahri: { score: 0.83, fx: 0.5, fy: 0.34, x: 141, y: 97, w: 27, h: 27 },
};
const dets = [
  { apiName: 'Teemo', ...details.Teemo },
  { apiName: 'Ahri', ...details.Ahri },
  { apiName: 'Teemo', score: 0.31, fx: 0.8, fy: 0.9 },
  { apiName: 'Zed', score: 0.99, fx: 0.5, fy: 0.5 },
];

check('版本与 API 名归一化', MINIMAP_SIGHTING_VERSION === '1.0.0' && normalizeChampionApiName('Dr. Mundo') === 'drmundo' && normalizeChampionApiName('Kai\'Sa') === 'kaisa');

const pack = buildMinimapSightings(dets, { snapshot: { enemies }, ctx, allyTeam: 'ORDER', flip: false, now, gameTime: 500 });
check('只保留本局敌方名单内的英雄并忽略名单外检测', pack.sightings.length === 2 && pack.ignored === 1 && pack.invalid === 0 && pack.enemyCount === 5);
check('同一英雄重复候选只取最高分', pack.sightings[0].apiName === 'teemo' && pack.sightings[0].score === 0.91 && pack.sightings.filter(s => s.champion.id === '35').length === 1);
check('按置信度排序且相邻英雄保留', pack.sightings[0].champion.name === '提莫' && pack.sightings[1].champion.name === '阿狸' && pack.sightings[0].score >= pack.sightings[1].score);
check('分区与中文 headline（打野优先）', pack.sightings[0].zone.id === 'bot_river' && pack.sightings[0].short === '下半河道' && pack.sightings[0].isJungler === true && pack.sightings[0].headline === '敌方打野提莫在下半河道' && pack.sightings[0].role === '打野');
check('非打野英雄只按位置命名、不当打野播报', pack.sightings[1].isJungler === false && pack.sightings[1].zone.id === 'mid_lane' && pack.sightings[1].headline === '敌方中单阿狸在中路');
check('新多英雄回执的 found 与提醒文案可用', pack.sightings[0].found === true && minimapFeedText(pack.sightings[0]).includes('延迟') && minimapFeedText(pack.sightings[1]).includes('以你屏幕看到的为准'));
check('按英雄职业兜底识别打野', buildMinimapSightings([{ apiName: 'Teemo', ...details.Teemo }], { snapshot: { enemies: enemies.map(e => ({ ...e, position: '' })) }, ctx, now }).sightings[0].isJungler === true);
check('flip 分区坐标先从翻转画面还原', buildMinimapSightings([{ apiName: 'Teemo', score: 0.9, fx: 0.742, fy: 0.426 }], { snapshot: { enemies }, ctx, flip: true, now }).sightings[0].zone.id === 'bot_river');

const tracker = new MinimapSightingTracker({ confirmFrames: 2, gapMs: 3500, ttlMs: 10000 });
let tr = tracker.update(pack.sightings, 1000);
check('第一帧只进入确认中，不标记 fresh', tr.all.length === 2 && tr.confirmed.length === 0 && tr.tentative.length === 2 && tr.fresh.length === 0 && tr.tentative[0].frames === 1);
tr = tracker.update(pack.sightings, 2000);
check('第二帧同英雄同区域确认并 fresh', tr.confirmed.length === 2 && tr.tentative.length === 0 && tr.fresh.length === 2 && tr.confirmed.every(s => s.frames === 2));
tr = tracker.update(pack.sightings, 3000);
check('第三帧不重复 fresh / 不重复计数提醒', tr.confirmed.length === 2 && tr.fresh.length === 0 && tr.confirmed[0].frames === 3);
tr = tracker.update([], 4000);
check('一帧漏检时旧确认候选短暂留在 tracker 供恢复', tr.all.length === 0 && tracker.summary().tracked === 2);
tr = tracker.update(pack.sightings, 5000);
check('漏一帧后同区重新出现仍保持确认且不重复 fresh', tr.confirmed.length === 2 && tr.fresh.length === 0);
tr = tracker.update(pack.sightings, 10000);
check('超过 gapMs 后重新计帧（回到确认中）', tr.confirmed.length === 0 && tr.tentative.length === 2);
tracker.reset();
check('tracker.reset 清空状态', tracker.summary().tracked === 0);

const coach = new CoachSession('live');
coach.snapshot = { enemies, own: { team: 'ORDER' }, gameTime: 500 };
const observation = { ...pack, engine: 'onnx', found: true, at: new Date(now).toISOString(), gameTime: 500 };
coach.observeMinimap(observation, now);
let pm = coach.publicMinimap(now);
check('会话接到 ONNX 回执，第一帧仅 tentative、无新提醒', pm.engine === 'onnx' && pm.confirmedSightings === 0 && pm.tentativeSightings === 2 && coach.feed.filter(x => x.category === 'minimap').length === 0);
coach.observeMinimap(observation, now + 1400);
const mmFeed = coach.feed.filter(x => x.category === 'minimap');
check('第二帧确认后才写入提醒流（两名英雄各一条）', mmFeed.length === 2 && mmFeed.some(x => x.title.includes('提莫') && x.voice === true) && mmFeed.some(x => x.title.includes('阿狸') && x.voice === false));
pm = coach.publicMinimap(now + 1400);
check('publicMinimap 带前端的 sightings 与确认计数', pm.engine === 'onnx' && pm.confirmedSightings === 2 && pm.sightings.length === 2 && pm.sightings[0].confirmed === true && pm.sightings[0].champion.name === '提莫' && pm.sightings[0].zone.short === '下半河道');
coach.observeMinimap(observation, now + 2800);
check('确认后的下一帧不再重复刷屏或重复播报', coach.feed.filter(x => x.category === 'minimap').length === 2);
coach.stopScreen();
coach.observeMinimap(observation, now + 4200);
pm = coach.publicMinimap(now + 4200);
check('stopScreen 重置多帧 tracker，重新共享第一帧回到确认中', pm.confirmedSightings === 0 && pm.tentativeSightings === 2);

const screenSrc = readFileSync(join(ROOT, 'public', 'screen.mjs'), 'utf8');
const html = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
const serverSrc = readFileSync(join(ROOT, 'server.mjs'), 'utf8');
const workerSrc = readFileSync(join(ROOT, 'tools', 'minimap_worker.py'), 'utf8');
check('前端有 ONNX 多英雄回执分支与全部目标 chip 容器', screenSrc.includes("last?.engine === 'onnx'") && screenSrc.includes('screenSightings') && screenSrc.includes('renderSightings') && html.includes('screenSightings'));
check('服务端优先 ONNX detect，失败回退旧模板', serverSrc.includes('minimapVision.detect') && serverSrc.includes('buildMinimapSightings') && serverSrc.includes('fallback to template') && serverSrc.includes("observation.engine = 'onnx'"));
check('Python worker 支持 ONNX detect、--model 与 metadata 的 dict 解析', workerSrc.includes('detect_request') && workerSrc.includes('--model') && workerSrc.includes('ast.literal_eval') && workerSrc.includes('custom_metadata_map'));

console.log(`MINIMAP_ONNX_REGRESSION ${passed}/${passed} PASS`);
