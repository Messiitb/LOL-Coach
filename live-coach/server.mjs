#!/usr/bin/env node
/**
 * LOL Coach 本机服务。只绑定 127.0.0.1。
 * 唯一真实数据源是 Riot 官方 Live Client Data API（https://127.0.0.1:2999）；演示模式为合成数据，界面会明确标识。
 */
import http from 'node:http';
import https from 'node:https';
import { readFile, writeFile, mkdir, rename, stat, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve, sep, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { buildContext, buildPrep, normalizeLiveSnapshot, CoachSession, fmtTime } from './src/coach-core.mjs';
import { DemoSource, DEMO_META } from './src/demo.mjs';
import { LcuReadOnly } from './src/lcu-readonly.mjs';
import { LolClientService } from './src/lol-client-service.mjs';
import { VoicePackService, VOICE_IMPORT_MAX_BYTES, VOICE_LINE_AUDIO_MAX_BYTES } from './src/voice-pack.mjs';
import { buildArchivePayload } from './src/coach-archive.mjs';
import { LolAssistantService } from './src/lol-assistant-service.mjs';
import { LolVodService } from './src/lol-vod.mjs';
import { detectShopHotkey, defaultShopHotkey } from './src/lol-hotkeys.mjs';
import { MinimapVision } from './src/minimap-vision.mjs';
import { detectMinimapLayout } from './src/minimap-geometry.mjs';
import { pickEnemyJungler, buildMinimapObservation } from './src/minimap-scout.mjs';
import { buildMinimapSightings } from './src/minimap-sighting.mjs';
import { captureDesktop, findBundledFfmpeg } from './src/auto-screen.mjs';
import { createServerBpAllies } from './src/bp-allies/wire.mjs';
import { createCleanService } from './src/clean-service.mjs';
import { createOpggCache } from './src/opgg-cache.mjs';
import { createDdragonCache } from './src/ddragon-cache.mjs';
import { kickChampionRecommendation, ensureChampionRecommendation, liveRecommendationKey, defaultRoleForChampion } from './src/opgg-loadout.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(ROOT, 'public');
function argValue(name) { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : null; }
function envNum(name, fallback, min, max) { const n = Number(process.env[name]); return Number.isFinite(n) && n >= min && n <= max ? n : fallback; }
const portArg = argValue('--port') ?? process.env.LIVE_COACH_PORT;
const PORT = Number.isInteger(Number(portArg)) && Number(portArg) >= 1024 && Number(portArg) <= 65535 ? Number(portArg) : 8768;
const HOST = '127.0.0.1';
const DATA_DIR = resolve(argValue('--data-dir') ?? process.env.LIVE_COACH_DATA_DIR ?? join(ROOT, '..', 'live-coach-data'));
const REPORTS_DIR = join(DATA_DIR, 'reports');
const FLASH_FILE = join(DATA_DIR, 'flash-timers.json');
const TICK_MS = envNum('LIVE_COACH_TICK_MS', 800, 50, 5000);
const END_GRACE_MS = envNum('LIVE_COACH_END_GRACE_MS', 9000, 100, 60000);
const DEMO_SPEED = envNum('LIVE_COACH_DEMO_SPEED', 1, 0.1, 1e4);
const OPEN_BROWSER = !process.argv.includes('--no-open') && process.env.LIVE_COACH_NO_OPEN !== '1';

const dataset = JSON.parse(await readFile(join(PUBLIC_DIR, 'assets/data/champions.json'), 'utf8'));
const builds = JSON.parse(await readFile(join(PUBLIC_DIR, 'assets/data/builds.json'), 'utf8'));
const shopData = JSON.parse(await readFile(join(PUBLIC_DIR, 'assets/data/shop.json'), 'utf8'));
async function iconSet(sub) { try { return new Set((await readdir(join(PUBLIC_DIR, 'assets/build-icons', sub))).filter(x => x.endsWith('.png')).map(x => x.replace(/\.png$/, ''))); } catch { return new Set(); } }
const ctx = buildContext(dataset, builds, { items: await iconSet('items'), runes: await iconSet('runes') });
ctx.shop = shopData;
// OP.GG 实时出装 + Data Dragon 英雄/装备数值（仅用于敌方护甲估算）。全部缓存到 live-coach-data/ 下，失败回退旧缓存/静态快照。
ctx.opggBuilds = new Map();
ctx.opggPending = new Map();
const opggCache = createOpggCache({ dataDir: DATA_DIR, log: line => log(`opgg: ${line}`) });
const ddragonCache = createDdragonCache({ dataDir: DATA_DIR, log: line => log(`ddragon: ${line}`) });
ctx.opggCache = opggCache;
ctx.ddragonCache = ddragonCache;
ctx.ddragon = await ddragonCache.prepare(builds.patch).catch(() => ({ version: builds.patch, champions: {}, items: {}, complete: false }));
let ddragonRetryAt = 0;
async function ensureDdragon() {
  if (ctx.ddragon?.complete) return;
  const now = Date.now();
  if (now - ddragonRetryAt < 60000) return;
  ddragonRetryAt = now;
  try { const dd = await ddragonCache.prepare(builds.patch); if (dd?.complete) ctx.ddragon = dd; } catch { /* 敌方护甲估算退化为本地描述解析 */ }
}
function kickLiveRecommendation(raw) {
  try {
    const key = liveRecommendationKey(raw, ctx);
    if (!key?.championId) return;
    kickChampionRecommendation(ctx, key.championId, key.role);
    ensureDdragon().catch(() => {});
  } catch { /* OP.GG 预取失败不影响主流程，本轮仍用静态快照 */ }
}
const APP_VERSION = '3.3.1';
const lcu = new LcuReadOnly(ctx);
const lolAssistant = new LolAssistantService(ctx, lcu);
const lolClient = new LolClientService(ctx, lcu);
const bpAllies = createServerBpAllies({ lcu, lolClient, dataDir: DATA_DIR, env: process.env });
const cleanAssistant = createCleanService({ publicDir: PUBLIC_DIR, dataDir: DATA_DIR, log: line => log(`clean: ${line}`) });
const cleanEventClients = new Set();
cleanAssistant.onState(snapshot => {
  const payload = `data: ${JSON.stringify({ ok: true, data: snapshot })}\n\n`;
  for (const client of cleanEventClients) { try { client.write(payload); } catch { /* 该连接已断开 */ } }
});
const lolVod = new LolVodService({ dataDir: DATA_DIR, log: line => log(`vod: ${line}`) });
let shopHotkeys = defaultShopHotkey();
let hotkeyTick = 0;
function refreshShopHotkeys() {
  try { shopHotkeys = detectShopHotkey(); }
  catch (err) { log(`hotkeys read failed: ${err?.message || err}`); }
}
const voxVoice = new VoicePackService({
  packDir: process.env.LIVE_COACH_VOICE_PACK_DIR || join(DATA_DIR, 'voice-pack'),
  log: line => log(`voice-pack: ${line}`),
});
const minimapVision = new MinimapVision({ log: line => log(`minimap: ${line}`) });
const autoScreenFfmpeg = findBundledFfmpeg();
let screenCaptureBusy = null;
let minimapLayoutCache = null;
function currentMinimapLayout(force = false) {
  const now = Date.now();
  if (!force && minimapLayoutCache && now - minimapLayoutCache.at < 5000) return minimapLayoutCache.value;
  let value;
  try { value = detectMinimapLayout(); }
  catch (err) { value = { ok: false, available: false, source: 'fallback', message: `读取小地图布局失败：${err?.message || err}`, fractions: null, flipMiniMap: false }; }
  minimapLayoutCache = { at: now, value };
  return value;
}
function emptyMinimapState() {
  return { active: false, observations: 0, hits: 0, misses: 0, lastAt: null, last: null, lastSeen: null, lastSeenAt: null, lastSeenAgeSec: null, stale: true, lastError: null };
}

let mode = 'auto';
let autoSession = new CoachSession('live', ctx);
let autoStatus = 'waiting';
let autoMessage = '';
let autoIssue = null;
let lastSeenWall = 0;
let missingSince = 0;
let actualInFlight = false;
let actualLastError = null;
let lastReport = null;
let demoSession = null;
let demoReport = null;
const demoSource = new DemoSource();
let tickTimer = null;
// 闪现估算的持久化：只在“同一局、对局时钟连续”时恢复，避免上一局计时串到下一局。
let pendingFlashRestore = null;
try {
  const savedFlash = JSON.parse(await readFile(FLASH_FILE, 'utf8'));
  if (savedFlash && Array.isArray(savedFlash.records)) pendingFlashRestore = savedFlash;
} catch { /* 首次运行或文件损坏时忽略，不影响启动 */ }
let flashWriteChain = Promise.resolve();
const EMPTY_FLASH = Object.freeze({ sessionId: null, version: 0, clockBasis: 'game', gameTime: null, baseCooldownSec: 300, adjustStepSec: 10, urgentSec: 15, readyDisplayMs: 5000, minRemainingMs: 1000, timers: [] });
function flashStateOf(session) {
  try { return session ? session.flashPublicState() : { ...EMPTY_FLASH, timers: [] }; } catch { return { ...EMPTY_FLASH, timers: [] }; }
}
function persistFlashState(session = autoSession) {
  if (!session || session !== autoSession || !session.snapshot) return flashWriteChain;
  const snapshot = session.flashSnapshot(Date.now());
  flashWriteChain = flashWriteChain.then(async () => {
    await mkdir(DATA_DIR, { recursive: true });
    const temp = FLASH_FILE + '.tmp';
    await writeFile(temp, JSON.stringify(snapshot, null, 2), 'utf8');
    await rename(temp, FLASH_FILE);
  }).catch(err => log(`flash timers save failed: ${err.message}`));
  return flashWriteChain;
}

async function loadLastReport() {
  try { const value = JSON.parse(await readFile(join(REPORTS_DIR, 'latest.json'), 'utf8')); if (value && value.id && !value.isDemo) lastReport = value; } catch { /* 首次使用没有旧复盘 */ }
}
let writeChain = Promise.resolve();
function persistReport(report) {
  if (!report || report.isDemo) return Promise.resolve();
  writeChain = writeChain.then(async () => {
    await mkdir(REPORTS_DIR, { recursive: true });
    const text = JSON.stringify(report, null, 2);
    const latest = join(REPORTS_DIR, 'latest.json'), temp = latest + '.tmp';
    await writeFile(temp, text, 'utf8'); await rename(temp, latest);
    const safe = String(report.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    if (safe) { const hist = join(REPORTS_DIR, `${safe}.json`); await writeFile(hist, text, 'utf8'); }
    try { const files = (await readdir(REPORTS_DIR)).filter(f => /^live-.*\.json$/.test(f)).sort(); while (files.length > 20) { const old = files.shift(); const { unlink } = await import('node:fs/promises'); await unlink(join(REPORTS_DIR, old)).catch(() => {}); } } catch { /* 清理旧记录失败不影响当前复盘 */ }
  }).catch(err => { log(`report save failed: ${err.message}`); });
  return writeChain;
}
async function log(text) { console.log(`[${new Date().toISOString()}] ${text}`); }

/** 官方对局数据只读固定回环地址；BP 的 LCU 认证由 LcuReadOnly 在内存中单独处理，均不向游戏发送输入。 */
function fetchOfficialLive() {
  return new Promise(resolve => {
    let done = false;
    const finish = value => { if (!done) { done = true; resolve(value); } };
    let req;
    try {
      // 测试可用 LIVE_COACH_LIVE_PORT 指向不可达端口，避免本机真实对局污染测试的“无对局”场景。
      const livePort = Number(process.env.LIVE_COACH_LIVE_PORT) || 2999;
      req = https.get({ host: '127.0.0.1', port: livePort, path: '/liveclientdata/allgamedata', rejectUnauthorized: false, timeout: 1100, headers: { Accept: 'application/json' } }, res => {
        const chunks = []; let bytes = 0;
        res.on('data', c => { bytes += c.length; if (bytes > 4 * 1024 * 1024) { req.destroy(); finish({ ok: false, code: 'TOO_LARGE' }); } else chunks.push(c); });
        res.on('end', () => {
          if (res.statusCode !== 200) return finish({ ok: false, code: res.statusCode === 404 ? 'NOT_IN_GAME' : `HTTP_${res.statusCode}` });
          try { finish({ ok: true, data: JSON.parse(Buffer.concat(chunks).toString('utf8')) }); } catch { finish({ ok: false, code: 'BAD_JSON' }); }
        });
      });
      req.on('timeout', () => { req.destroy(); finish({ ok: false, code: 'TIMEOUT' }); });
      req.on('error', err => finish({ ok: false, code: err?.code || 'NO_GAME_API' }));
    } catch (err) { finish({ ok: false, code: err?.code || 'NO_GAME_API' }); }
  });
}

async function finalizeActual(now, reason) {
  if (autoSession.finalized || !autoSession.snapshot) return;
  const report = autoSession.finalize(now, reason);
  if (!report) return;
  autoSession.stopScreen();
  autoStatus = 'ended'; autoMessage = reason === 'game-end-event' ? '对局结算信号已收到，本局复盘已生成。' : '与对局的连接已经结束，本局复盘已生成。';
  lastReport = report;
  await persistReport(report);
  log(`actual session ended reason=${reason} duration=${report.durationSec}s alerts=${report.feed.length}`);
}

async function pollActual() {
  if (actualInFlight) return; actualInFlight = true;
  try {
    const result = await fetchOfficialLive(); const now = Date.now();
    if (result.ok) {
      actualLastError = null;
      kickLiveRecommendation(result.data);
      const snap = normalizeLiveSnapshot(result.data, ctx, { mode: 'live', nowMs: now });
      if (!snap.own) { autoStatus = 'connected'; autoIssue = snap.error || '接口返回了暂不支持的格式。'; return; }
      if (!snap.supported) { autoStatus = 'unsupported'; autoIssue = snap.error; autoSession = new CoachSession('live', ctx); return; }
      let resetForNewGame = false;
      if (autoSession.finalized || (autoSession.snapshot && snap.gameTime + 8 < autoSession.snapshot.gameTime)) { autoSession = new CoachSession('live', ctx); resetForNewGame = true; }
      let restoredFlash = null;
      if (pendingFlashRestore) {
        const saved = pendingFlashRestore; pendingFlashRestore = null;
        if (!resetForNewGame) {
          const restored = autoSession.restoreFlashState(saved, { gameTime: snap.gameTime, now });
          if (restored.ok) { restoredFlash = restored; log(`flash timers restored=${restored.restored}`); }
          else log(`flash restore skipped reason=${restored.reason}`);
        }
      }
      autoSession.observe(snap);
      autoStatus = 'connected'; autoIssue = snap.error || null; missingSince = 0; lastSeenWall = now; autoMessage = '';
      if (resetForNewGame || restoredFlash) persistFlashState(autoSession);
      if (snap.result) await finalizeActual(now, 'game-end-event');
    } else {
      actualLastError = result.code || 'NO_GAME_API'; autoIssue = null;
      if (autoSession.snapshot && !autoSession.finalized) {
        if (!missingSince) missingSince = now;
        if (now - missingSince >= END_GRACE_MS) await finalizeActual(now, 'connection-lost');
      } else if (!autoSession.snapshot) {
        autoStatus = 'waiting';
      }
    }
  } catch (err) {
    actualLastError = err.message; log(`actual poll error: ${err.message}`);
    if (autoSession.snapshot && !autoSession.finalized) { if (!missingSince) missingSince = Date.now(); if (Date.now() - missingSince >= END_GRACE_MS) await finalizeActual(Date.now(), 'connection-lost'); }
  } finally { actualInFlight = false; }
}

function startDemo(now = Date.now()) {
  demoSource.start(now, DEMO_SPEED);
  demoSession = new CoachSession('demo', ctx); demoReport = null;
}
function tickDemo(now = Date.now()) {
  if (!demoSession || demoSession.finalized) return;
  const raw = demoSource.snapshot(now);
  kickLiveRecommendation(raw);
  const snap = normalizeLiveSnapshot(raw, ctx, { mode: 'demo', nowMs: now });
  demoSession.observe(snap);
  if (snap.result || demoSource.progress(now) >= 1) { demoReport = demoSession.finalize(now, 'demo-end'); }
}

const STATUS_LABELS = {
  waiting: '等待对局', connected: '已连接对局', unsupported: '暂不支持的模式', ended: '复盘已生成',
  demo: '演示对局', 'demo-ended': '演示复盘', idle: '尚未开始',
};
const LIVE_MESSAGE = '等待对局：进入召唤师峡谷后会自动连接 Riot 官方本机接口。若客户端放在无边框窗口或第二屏，置顶小窗不会挡操作。';
function stateForMode() {
  const bpBase = lcu.lastState || { available: false, active: false, phase: 'none' };
  let alliesRecent = null;
  try { alliesRecent = bpAllies.service.state(); } catch { alliesRecent = null; }
  const common = { ok: true, mode, demoMeta: DEMO_META, voiceEpoch: mode === 'demo' ? (demoSession?.sessionId ?? 'demo-idle') : autoSession.sessionId, serverTime: new Date().toISOString(), bp: { ...bpBase, inBp: Boolean(bpBase.active), alliesRecent }, client: lolClient.lastState, voice: voxVoice.summary(), hotkeys: shopHotkeys, minimapSettings: { vision: minimapVision.summary(), layout: currentMinimapLayout() }, screenCapture: { available: Boolean(autoScreenFfmpeg), driver: 'gdigrab', mode: 'auto-in-game' }, dataNotice: '官方接口只提供本机可见信息；BP 通过客户端本机接口只读读取已公开的选人，不代替玩家操作。局内助手只重排公开的比分、补刀、视野、可见装备栏、复活计时与公开事件；装备参考值按本地资料价格合计，不是官方经济差。进入真实对局后，屏幕识读会自动采集本机画面，分析聊天文字和小地图头像（本机 OCR/ONNX，只在内存处理，不保存或上传），离开对局或手动停止即停。教练不读取敌方冷却或迷雾位置，也不向游戏发送按键或决策。' };
  if (mode === 'demo') {
    const pub = demoSession?.publicState() ?? { snapshot: null, feed: [], timers: {} };
    const status = !demoSession ? 'idle' : demoSession.finalized ? 'demo-ended' : 'demo';
      return { ...common, status, statusLabel: STATUS_LABELS[status], message: status === 'demo-ended' ? '演示对局已结束，下面是本局的合成复盘示例。' : DEMO_META.description, snapshot: pub.snapshot, feed: pub.feed, timers: pub.timers, marks: pub.marks ?? [], flash: pub.flash ?? flashStateOf(demoSession), nowPlan: pub.nowPlan ?? null, skillAdvice: pub.skillAdvice ?? null, assistant: pub.assistant ?? null, voiceCues: pub.voiceCues ?? [], report: demoReport, lastReport, demoElapsedMs: demoSource.elapsed(Date.now()), demoProgress: demoSource.progress(Date.now()), demoDurationMs: DEMO_META.durationWallMs / Math.max(0.1, DEMO_SPEED), demoAccelerated: DEMO_SPEED > 1.01, screen: { active: false, available: false, lines: [], matched: [], observations: 0, lastOcrMs: 0, lastSignals: [], minimap: emptyMinimapState() }, minimap: emptyMinimapState() };
  }
  const pub = autoSession.publicState();
  let message = autoStatus === 'waiting' ? LIVE_MESSAGE : autoStatus === 'connected' ? '已连接 Riot 官方 Live Client Data（仅本机）。这是实战提醒，不是录像回放。' : autoStatus === 'ended' ? autoMessage : autoStatus === 'unsupported' ? '当前不是召唤师峡谷经典对局。本教练只服务单双排/普通队的 ADC 对局，未开始记录。' : autoMessage;
  return { ...common, status: autoStatus, statusLabel: STATUS_LABELS[autoStatus] ?? autoStatus, message, issue: autoIssue, snapshot: autoStatus === 'waiting' ? null : pub.snapshot, feed: pub.feed, timers: pub.timers, marks: pub.marks ?? [], flash: pub.flash ?? flashStateOf(autoSession), nowPlan: pub.nowPlan ?? null, skillAdvice: pub.skillAdvice ?? null, assistant: autoStatus === 'waiting' ? null : (pub.assistant ?? null), voiceCues: pub.voiceCues ?? [], screen: pub.screen, minimap: pub.minimap ?? pub.screen?.minimap ?? emptyMinimapState(), report: autoStatus === 'ended' ? autoSession.report : null, lastReport, lastSeenAt: lastSeenWall ? new Date(lastSeenWall).toISOString() : null, sourceError: autoStatus === 'waiting' ? actualLastError : null };
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };
function json(res, status, body) {
  const data = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
  res.end(data);
}
async function readJson(req, limit = 16384) {
  return new Promise((resolveValue, reject) => {
    let bytes = 0; const chunks = [];
    req.on('data', c => { bytes += c.length; if (bytes > limit) { reject(new Error('请求过大')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolveValue(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('请求不是合法 JSON')); } });
    req.on('error', reject);
  });
}
async function readRawBody(req, limit) {
  return new Promise((resolveValue, reject) => {
    const tooLarge = () => { const err = new Error(`上传内容过大（最大 ${Math.round(limit / 1048576)} MB）。`); err.code = 'TOO_LARGE'; return err; };
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) { req.resume(); reject(tooLarge()); return; }
    let bytes = 0; let failed = false; const chunks = [];
    req.on('data', c => { if (failed) return; bytes += c.length; if (bytes > limit) { failed = true; reject(tooLarge()); req.resume(); } else chunks.push(c); });
    req.on('end', () => { if (!failed) resolveValue(Buffer.concat(chunks)); });
    req.on('error', err => { if (!failed) { failed = true; reject(err); } });
  });
}
function voiceErrorStatus(code) {
  if (code === 'VOX_BAD_TEXT' || code === 'VOX_BAD_REQUEST' || code === 'VOX_UNKNOWN_VOICE' || code === 'VOX_IMPORT_INVALID' || code === 'VOX_BAD_ZIP' || code === 'VOX_BAD_AUDIO') return 400;
  if (code === 'VOX_NOT_IN_PACK' || code === 'VOX_LINE_NOT_FOUND') return 404;
  if (code === 'VOX_EXISTS') return 409;
  if (code === 'VOX_TOO_LARGE') return 413;
  if (code === 'VOX_UNAVAILABLE') return 503;
  return 500;
}
function localPostOk(req) {
  if (req.headers['x-live-coach'] !== '1') return false;
  const origin = req.headers.origin;
  return !origin || origin === `http://${HOST}:${PORT}` || origin === `http://localhost:${PORT}`;
}
function parseVersionParts(value) {
  const text = String(value ?? '').trim().replace(/^v/i, '');
  if (!/^\d+(?:\.\d+)*$/.test(text)) return null;
  return text.split('.').map(part => Number(part));
}
function compareVersionParts(a, b) {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const x = a[i] ?? 0; const y = b[i] ?? 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}
// 离线检查更新：只读取本机可选的更新清单，不发起任何网络请求。
// 清单查找顺序：LIVE_COACH_UPDATE_MANIFEST 环境变量 -> live-coach-data/update/manifest.json -> live-coach/update.json -> 程序根目录/update.json
// 清单格式：{ "version": "3.2", "title": "可选标题", "notes": ["条目"] 或 "说明", "url": "https://..."（可选）, "publishedAt": "可选" }
async function checkForUpdate() {
  const checkedAt = new Date().toISOString();
  const currentVersion = APP_VERSION;
  const candidates = [
    process.env.LIVE_COACH_UPDATE_MANIFEST,
    join(DATA_DIR, 'update', 'manifest.json'),
    join(ROOT, 'update.json'),
    join(ROOT, '..', 'update.json'),
  ].filter(Boolean);
  let raw = null;
  for (const candidate of candidates) {
    try { raw = await readFile(candidate, 'utf8'); break; } catch { /* 该位置没有更新清单，继续找下一处 */ }
  }
  if (raw == null) {
    return {
      ok: true, currentVersion, latestVersion: currentVersion, hasUpdate: false,
      source: 'none', offline: true, checkedAt,
      message: `当前已是最新版本 v${currentVersion}（离线检查：本机未配置更新清单）`,
    };
  }
  let manifest = null;
  try { manifest = JSON.parse(raw); } catch {
    return { ok: false, code: 'UPDATE_MANIFEST_INVALID', currentVersion, source: 'local-manifest', offline: true, checkedAt, message: '本机更新清单不是合法 JSON，无法检查更新。' };
  }
  const latestVersion = typeof manifest?.version === 'string' ? manifest.version.trim() : '';
  const latestParts = parseVersionParts(latestVersion);
  const currentParts = parseVersionParts(currentVersion);
  if (!latestParts || !currentParts) {
    return { ok: false, code: 'UPDATE_MANIFEST_INVALID', currentVersion, source: 'local-manifest', offline: true, checkedAt, message: '本机更新清单缺少有效的版本号（示例：3.3）。' };
  }
  const hasUpdate = compareVersionParts(latestParts, currentParts) > 0;
  const notesRaw = manifest?.notes;
  const notes = Array.isArray(notesRaw) ? notesRaw.map(item => String(item)).filter(Boolean).slice(0, 12)
    : (typeof notesRaw === 'string' && notesRaw.trim() ? [notesRaw.trim()] : []);
  const url = typeof manifest?.url === 'string' && /^https?:\/\//i.test(manifest.url.trim()) ? manifest.url.trim() : '';
  const title = typeof manifest?.title === 'string' ? manifest.title.trim().slice(0, 80) : '';
  const publishedAt = typeof manifest?.publishedAt === 'string' ? manifest.publishedAt.trim().slice(0, 40) : '';
  return {
    ok: true, currentVersion, latestVersion, hasUpdate,
    source: 'local-manifest', offline: true, checkedAt,
    title, notes, url, publishedAt,
    message: hasUpdate ? `发现新版本 v${latestVersion}（当前 v${currentVersion}）` : `当前已是最新版本 v${currentVersion}（清单版本 v${latestVersion}）`,
  };
}
async function serveStatic(req, res, pathname) {
  let decoded; try { decoded = decodeURIComponent(pathname); } catch { res.writeHead(400); res.end('Bad Request'); return; }
  if (decoded.includes('\0')) { res.writeHead(400); res.end(); return; }
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const file = resolve(PUBLIC_DIR, relative);
  if (file !== PUBLIC_DIR && !file.startsWith(PUBLIC_DIR + sep)) { res.writeHead(403); res.end('Forbidden'); return; }
  try {
    const info = await stat(file); if (!info.isFile()) throw new Error('not file');
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[extname(file).toLowerCase()] || 'application/octet-stream', 'Content-Length': data.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch { if (!res.headersSent) res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); }
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, `http://${HOST}:${PORT}`);
    const path = u.pathname;
    if (path === '/api/health') return json(res, 200, { ok: true, app: 'live-coach', version: APP_VERSION, mode });
    if (path === '/api/update/check' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      return json(res, 200, await checkForUpdate());
    }
    if (path === '/api/hotkeys' && req.method === 'GET') { refreshShopHotkeys(); return json(res, 200, { ok: true, hotkeys: shopHotkeys }); }
    if (path === '/api/minimap' && req.method === 'GET') {
      return json(res, 200, { ok: true, vision: minimapVision.summary(), layout: currentMinimapLayout(true), iconPx: 27, threshold: 0.55, message: '小地图识别只读取你主动共享画面里的小地图裁剪；没有匹配到不代表敌方打野不在附近。' });
    }
    if (path === '/api/voice/status' && req.method === 'GET') return json(res, 200, { ok: true, voice: voxVoice.summary() });
    if (path === '/api/voice/warm' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      const info = voxVoice.summary();
      if (!info.available) return json(res, 503, { ok: false, voice: info, message: info.message });
      try {
        const warmed = await voxVoice.warm();
        return json(res, 202, { ok: true, voice: warmed });
      } catch (err) {
        return json(res, 503, { ok: false, voice: voxVoice.summary(), message: err?.message || '离线语音包不可用。' });
      }
    }
    if (path === '/api/voice/say' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req); } catch (e) { return json(res, 400, { ok: false, message: e.message }); }
      const voiceId = typeof body?.voiceId === 'string' ? body.voiceId : '';
      if (voiceId && !voxVoice.hasVoice(voiceId)) return json(res, 400, { ok: false, code: 'VOX_UNKNOWN_VOICE', message: '未知的语音，请在「语音设置」中查看可用语音。' });
      try {
        const result = await voxVoice.say(body?.text, { voiceId });
        res.writeHead(200, {
          'Content-Type': 'audio/wav', 'Content-Length': result.buffer.length, 'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
          'X-Voice-Engine': 'voice-pack',
          'X-Voice-Cached': '1',
          'X-Voice-Source': 'local-prebuilt-pack',
          'X-Voice-Id': String(result.voiceId || ''),
          'X-Voice-Name': encodeURIComponent(String(result.voiceName || '')),
          'X-Voice-Duration': String(result.durationSec ?? ''),
          'X-Voice-Elapsed': String(result.elapsedSec ?? ''),
        });
        return res.end(result.buffer);
      } catch (err) {
        const code = err?.code || 'VOX_ERROR';
        log(`voice pack say failed: ${code} ${err?.message || err}`);
        const status = code === 'VOX_BAD_TEXT' || code === 'VOX_BAD_REQUEST' || code === 'VOX_UNKNOWN_VOICE' ? 400 : code === 'VOX_NOT_IN_PACK' ? 404 : code === 'VOX_UNAVAILABLE' ? 503 : 500;
        return json(res, status, { ok: false, code, message: err?.message || '离线语音包播报失败。', voice: voxVoice.summary() });
      }
    }
    if (path === '/api/voices' && req.method === 'GET') {
      return json(res, 200, { ok: true, voice: voxVoice.summary(), ...voxVoice.listState() });
    }
    if ((path === '/api/voices/toggle' || path === '/api/voices/primary' || path === '/api/voices/delete') && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req, 4096); } catch (e) { return json(res, 400, { ok: false, code: 'VOX_BAD_REQUEST', message: e.message, voice: voxVoice.summary(), ...voxVoice.listState() }); }
      try {
        let extra = {};
        if (path === '/api/voices/toggle') {
          voxVoice.setEnabled(String(body?.id ?? ''), body?.enabled);
        } else if (path === '/api/voices/primary') {
          voxVoice.setPrimary(String(body?.id ?? ''));
        } else {
          extra = { deleted: voxVoice.deleteVoice(String(body?.id ?? '')) };
        }
        return json(res, 200, { ok: true, ...extra, voice: voxVoice.summary(), ...voxVoice.listState() });
      } catch (err) {
        const code = err?.code || 'VOX_ERROR';
        log(`voice route failed: ${code} ${err?.message || err}`);
        return json(res, voiceErrorStatus(code), { ok: false, code, message: err?.message || '语音设置操作失败。', voice: voxVoice.summary(), ...voxVoice.listState() });
      }
    }
    if (path === '/api/voices/import' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let raw;
      try { raw = await readRawBody(req, VOICE_IMPORT_MAX_BYTES); }
      catch (e) {
        const tooLarge = e?.code === 'TOO_LARGE';
        log(`voice import read failed: ${e?.message || e}`);
        return json(res, tooLarge ? 413 : 400, { ok: false, code: tooLarge ? 'VOX_TOO_LARGE' : 'VOX_IMPORT_INVALID', message: e?.message || '上传中断。', voice: voxVoice.summary(), ...voxVoice.listState() });
      }
      let filename = '';
      try { filename = decodeURIComponent(String(req.headers['x-voice-filename'] || '')); } catch { filename = ''; }
      try {
        const imported = voxVoice.importVoice(raw, { filename });
        log(`voice imported: ${imported.id} (${imported.lineCount} lines)`);
        return json(res, 200, { ok: true, imported, voice: voxVoice.summary(), ...voxVoice.listState() });
      } catch (err) {
        const code = err?.code || 'VOX_ERROR';
        log(`voice import failed: ${code} ${err?.message || err}`);
        return json(res, voiceErrorStatus(code), { ok: false, code, message: err?.message || '语音导入失败。', voice: voxVoice.summary(), ...voxVoice.listState() });
      }
    }
    // 逐句管理：单句启用/停用、单句删除、单句音频导入（替换或新增该句）
    if ((path === '/api/voices/line/toggle' || path === '/api/voices/line/delete') && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req, 4096); } catch (e) { return json(res, 400, { ok: false, code: 'VOX_BAD_REQUEST', message: e.message, voice: voxVoice.summary(), ...voxVoice.listState() }); }
      try {
        let extra = {};
        if (path === '/api/voices/line/toggle') {
          voxVoice.setLineEnabled(String(body?.voiceId ?? ''), String(body?.lineId ?? ''), body?.enabled);
        } else {
          extra = { deleted: voxVoice.deleteLine(String(body?.voiceId ?? ''), String(body?.lineId ?? '')) };
        }
        return json(res, 200, { ok: true, ...extra, voice: voxVoice.summary(), ...voxVoice.listState() });
      } catch (err) {
        const code = err?.code || 'VOX_ERROR';
        log(`voice line route failed: ${code} ${err?.message || err}`);
        return json(res, voiceErrorStatus(code), { ok: false, code, message: err?.message || '语音句子操作失败。', voice: voxVoice.summary(), ...voxVoice.listState() });
      }
    }
    if (path === '/api/voices/line/import' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let raw;
      try { raw = await readRawBody(req, VOICE_LINE_AUDIO_MAX_BYTES); }
      catch (e) {
        const tooLarge = e?.code === 'TOO_LARGE';
        log(`voice line import read failed: ${e?.message || e}`);
        return json(res, tooLarge ? 413 : 400, { ok: false, code: tooLarge ? 'VOX_TOO_LARGE' : 'VOX_BAD_AUDIO', message: e?.message || '上传中断。', voice: voxVoice.summary(), ...voxVoice.listState() });
      }
      let text = ''; let filename = '';
      try { text = decodeURIComponent(String(req.headers['x-voice-line-text'] || '')); } catch { text = ''; }
      try { filename = decodeURIComponent(String(req.headers['x-voice-line-filename'] || '')); } catch { filename = ''; }
      try {
        const imported = voxVoice.importLineAudio(String(req.headers['x-voice-id'] || ''), text, raw, { filename });
        log(`voice line imported: ${imported.voiceId} ${imported.lineId} replaced=${imported.replaced}`);
        return json(res, 200, { ok: true, imported, voice: voxVoice.summary(), ...voxVoice.listState() });
      } catch (err) {
        const code = err?.code || 'VOX_ERROR';
        log(`voice line import failed: ${code} ${err?.message || err}`);
        return json(res, voiceErrorStatus(code), { ok: false, code, message: err?.message || '语音句子导入失败。', voice: voxVoice.summary(), ...voxVoice.listState() });
      }
    }
    if (path === '/api/state' && req.method === 'GET') {
      // 状态读取直接“推到当前时刻”演示，避免浏览器首次请求恰好落在两次 tick 之间。
      if (mode === 'demo' && demoSession && !demoSession.finalized) tickDemo(Date.now());
      return json(res, 200, stateForMode());
    }
    if (path === '/api/client/icon' && req.method === 'GET') {
      try {
        const icon = await lolClient.profileIcon(u.searchParams.get('id'));
        if (!icon) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          return res.end('not found');
        }
        res.writeHead(200, {
          'Content-Type': icon.contentType, 'Content-Length': icon.buffer.length,
          'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        });
        return res.end(icon.buffer);
      } catch {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end('not found');
      }
    }
    if (path === '/api/archive' && req.method === 'GET') {
      try {
        return json(res, 200, { version: APP_VERSION, ...(await buildArchivePayload(REPORTS_DIR)) });
      } catch (err) {
        log(`archive read failed: ${err?.message || err}`);
        return json(res, 500, { ok: false, message: '读取本地复盘档案失败。' });
      }
    }
    if (path === '/api/lol-assistant' && req.method === 'GET') {
      try {
        if (mode === 'demo' && demoSession && !demoSession.finalized) tickDemo(Date.now());
        return json(res, 200, await lolAssistant.payload(stateForMode()));
      } catch (err) {
        log(`lol-assistant read failed: ${err?.message || err}`);
        return json(res, 500, { ok: false, message: '读取 LOL 助手的玩家 / 对局信息失败；不影响 LOL Coach 其他功能。' });
      }
    }
    if (path === '/api/vod/state' && req.method === 'GET') {
      try { return json(res, 200, await lolVod.getBootstrap()); }
      catch (err) { log(`vod state failed: ${err?.message || err}`); return json(res, 500, { ok: false, message: '读取 VOD 复盘工作台失败。' }); }
    }
    if (path === '/api/vod/skill' && req.method === 'GET') {
      try { return json(res, 200, { ok: true, docs: await lolVod.getDocs() }); }
      catch (err) { log(`vod skill failed: ${err?.message || err}`); return json(res, 500, { ok: false, message: '读取 LoL-AI-Coach 方法文档失败。' }); }
    }
    if (path === '/api/vod/summary' && req.method === 'GET') {
      try { return json(res, 200, { ok: true, summary: await lolVod.getSummary() }); }
      catch (err) { log(`vod summary failed: ${err?.message || err}`); return json(res, 400, { ok: false, message: err?.message || '汇总逐局记录失败。' }); }
    }
    if (path === '/api/vod/artifact' && req.method === 'GET') {
      const target = await lolVod.artifactPath(u.searchParams.get('p') || '');
      if (!target) return json(res, 404, { ok: false, message: '找不到这个 VOD 产物。' });
      const mime = { '.svg': 'image/svg+xml; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.md': 'text/markdown; charset=utf-8', '.json': 'application/json; charset=utf-8' }[extname(target).toLowerCase()] || 'application/octet-stream';
      const data = await readFile(target);
      res.writeHead(200, { 'Content-Type': mime, 'Content-Length': data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      return res.end(req.method === 'HEAD' ? undefined : data);
    }
    if (path === '/api/vod/job' && req.method === 'GET') {
      const found = lolVod.getJob(u.searchParams.get('id') || '');
      return json(res, found.ok ? 200 : 404, found);
    }
    if (path === '/api/vod/upload' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      try {
        const done = await lolVod.uploadVideo(req, u.searchParams.get('name') || '');
        return json(res, 200, done);
      } catch (err) { log(`vod upload failed: ${err?.message || err}`); return json(res, 400, { ok: false, message: err?.message || '视频上传失败。' }); }
    }
    if (path === '/api/vod/frames' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req, 32768); } catch (e) { return json(res, 400, { ok: false, message: e.message }); }
      try { return json(res, 202, await lolVod.startFrames(body)); }
      catch (err) { log(`vod frames start failed: ${err?.message || err}`); return json(res, 400, { ok: false, message: err?.message || '无法开始取帧。' }); }
    }
    if (path === '/api/vod/record' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req, 65536); } catch (e) { return json(res, 400, { ok: false, message: e.message }); }
      try { return json(res, 200, await lolVod.saveRecord(body)); }
      catch (err) { log(`vod record failed: ${err?.message || err}`); return json(res, 400, { ok: false, message: err?.message || '保存逐局记录失败。' }); }
    }
    if (path === '/api/vod/record/delete' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req, 4096); } catch (e) { return json(res, 400, { ok: false, message: e.message }); }
      try { return json(res, 200, await lolVod.deleteRecord(body?.id)); }
      catch (err) { log(`vod record delete failed: ${err?.message || err}`); return json(res, 400, { ok: false, message: err?.message || '删除逐局记录失败。' }); }
    }
    if (path === '/api/vod/charts' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req, 4096); } catch (e) { return json(res, 400, { ok: false, message: e.message }); }
      try { return json(res, 200, { ok: true, ...(await lolVod.charts(body || {})) }); }
      catch (err) { log(`vod charts failed: ${err?.message || err}`); return json(res, 400, { ok: false, message: err?.message || '生成趋势图失败。' }); }
    }
    if (path === '/api/prep' && req.method === 'GET') {
      const ids = ['ownId', 'enemyA', 'enemyB'].map(k => u.searchParams.get(k)).filter(Boolean);
      // 不接受任意长输入或未知结构；只按本地 173 英雄数据集查找。
      if (!ids.length || ids.some(v => v.length > 16)) return json(res, 400, { ok: false, message: '缺少英雄编号。' });
      const roleParam = String(u.searchParams.get('role') || '').trim().toLowerCase();
      const role = ['top', 'jungle', 'mid', 'adc', 'support'].includes(roleParam) ? roleParam : defaultRoleForChampion(ctx, ids[0]);
      try { await ensureChampionRecommendation(ctx, ids[0], role, 4500); } catch { /* 失败时 buildPrep 回退静态快照 */ }
      ensureDdragon().catch(() => {});
      const prep = buildPrep(ctx, { ownId: ids[0], role, laneIds: ids.slice(1, 3), enemyIds: ids.slice(1, 3), allyIds: [] });
      return json(res, 200, { ok: true, prep });
    }
    if (path === '/api/screen/capture' && req.method === 'GET') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      if (mode !== 'auto' || autoStatus !== 'connected' || !autoSession.snapshot || autoSession.finalized) {
        return json(res, 409, { ok: false, message: '只在真实对局中自动采集游戏画面；当前不在对局。' });
      }
      try {
        if (!screenCaptureBusy) screenCaptureBusy = captureDesktop({ ffmpegPath: autoScreenFfmpeg }).finally(() => { screenCaptureBusy = null; });
        const png = await screenCaptureBusy;
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
        return res.end(req.method === 'HEAD' ? undefined : png);
      } catch (err) {
        log(`auto screen capture failed: ${err?.code || ''} ${err?.message || err}`);
        return json(res, 503, { ok: false, code: err?.code || 'CAPTURE_FAILED', message: err?.message || '本机自动采集画面失败。' });
      }
    }
    if (path === '/api/screen/observe' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      if (mode !== 'auto') return json(res, 409, { ok: false, message: '屏幕识读仅用于真实对局；演示模式不接收屏幕文字。' });
      if (autoStatus !== 'connected' || !autoSession.snapshot || autoSession.finalized) return json(res, 409, { ok: false, message: '当前没有可用的真实对局；进入游戏后会自动开始屏幕识读。' });
      let body; try { body = await readJson(req, 2000000); } catch (e) { return json(res, 400, { ok: false, message: e.message }); }
      if (!Array.isArray(body?.lines) || body.lines.length > 32) return json(res, 400, { ok: false, message: '屏幕观察格式不正确，仅接收少量 OCR 文字行和可选的小地图裁剪。' });
      const safeLines = body.lines.filter(x => x && typeof x.text === 'string' && x.text.length <= 200).slice(0, 24).map(x => ({ text: x.text, confidence: Number(x.confidence) || 0 }));
      const mapPayload = body?.minimap;
      if (mapPayload !== undefined && mapPayload !== null && (typeof mapPayload?.image !== 'string' || !/^data:image\/(png|jpeg|webp);base64,/i.test(mapPayload.image) || mapPayload.image.length > 1500000)) {
        return json(res, 400, { ok: false, message: '小地图裁剪格式不正确，仅接收最多约 1.1 MB 的 PNG/JPEG data URL。' });
      }
      autoSession.observeScreen({ lines: safeLines, ocrMs: body.ocrMs });
      if (mapPayload) {
        const snapshot = autoSession.snapshot;
        const enemy = pickEnemyJungler(snapshot, ctx);
        const layout = currentMinimapLayout();
        const allyTeam = snapshot?.own?.team || 'ORDER';
        const flip = Boolean(layout?.flipMiniMap);
        const now = Date.now();
        const gameTime = snapshot?.gameTime || 0;
        const visionSummary = minimapVision.summary();
        let observation = null;
        // 2.11 主路径：本机 ONNX 多英雄检测（HexCoach 同类思路）→ 仅保留本局敌方名单 → 分区 → 2帧确认。
        if (minimapVision.available && visionSummary.detection) {
          try {
            const detected = await minimapVision.detect({ image: mapPayload.image, threshold: 0.35, iou: 0.5, timeoutMs: 6000 });
            const pack = buildMinimapSightings(detected.detections, { snapshot, ctx, allyTeam, flip, now, gameTime });
            const primary = enemy ? pack.sightings.find(s => s.champion.id === String(enemy.id)) : null;
            if (enemy) {
              const rawPrimary = primary
                ? { ok: true, found: true, score: primary.score, fx: primary.fx, fy: primary.fy, x: primary.x, y: primary.y, w: primary.w, h: primary.h, threshold: detected.threshold }
                : { ok: true, found: false, score: 0, threshold: detected.threshold };
              observation = buildMinimapObservation(rawPrimary, { enemy, allyTeam, flip, now, gameTime });
            } else observation = buildMinimapObservation(null, { enemy: null });
            observation.engine = 'onnx';
            observation.sightings = pack.sightings;
            observation.detection = {
              engine: 'onnx', count: detected.count, countAfterRoster: pack.sightings.length,
              ignored: pack.ignored, invalid: pack.invalid, ms: detected.ms, threshold: detected.threshold,
            };
          } catch (err) {
            log(`minimap detect failed, fallback to template: ${err?.message || err}`);
            observation = null;
          }
        }
        // 兜底：模型不可用或本帧检测异常时仍走旧的单头像 OpenCV 模板匹配（不会让共享识读整块失效）。
        if (!observation) {
          if (!enemy) observation = buildMinimapObservation(null, { enemy: null });
          else if (!minimapVision.available) observation = buildMinimapObservation({ ok: false, error: visionSummary.error || '小地图图像识别不可用' }, { enemy });
          else {
            try {
              const iconFile = resolve(PUBLIC_DIR, String(enemy.icon || '').replace(/^\/+/, ''));
              if (!iconFile.startsWith(PUBLIC_DIR + sep) || !existsSync(iconFile)) throw new Error('找不到敌方打野头像图标');
              const raw = await minimapVision.analyze({ image: mapPayload.image, iconPath: iconFile, iconPx: 27, threshold: 0.55, timeoutMs: 6000 });
              observation = buildMinimapObservation(raw, { enemy, allyTeam, flip, now, gameTime });
              observation.engine = 'template';
            } catch (err) {
              observation = buildMinimapObservation({ ok: false, error: String(err?.message || err) }, { enemy });
            }
          }
        }
        autoSession.observeMinimap(observation);
      }
      return json(res, 200, { ok: true, screen: autoSession.publicScreen() });
    }
    if (path === '/api/flash' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req); } catch (e) { return json(res, 400, { ok: false, message: e.message }); }
      const session = mode === 'demo' ? demoSession : (autoStatus === 'connected' ? autoSession : null);
      if (!session || !session.snapshot) return json(res, 409, { ok: false, code: 'FLASH_NO_SESSION', message: '现在没有进行中的对局。进入真实对局或演示后再记录闪现。' });
      const now = Date.now();
      const requestSessionId = typeof body?.sessionId === 'string' ? body.sessionId : undefined;
      if (requestSessionId && requestSessionId !== session.sessionId) {
        return json(res, 409, { ok: false, code: 'FLASH_STALE_SESSION', message: '对局已切换，这次操作没有生效。', flash: session.flashPublicState(now) });
      }
      const action = typeof body?.action === 'string' ? body.action : '';
      let result;
      if (action === 'report_flash') result = session.reportFlash(body, now);
      else if (action === 'adjust_flash') result = session.adjustFlash(body.id, body.deltaSeconds, { now, expectedRevision: body.expectedRevision });
      else if (action === 'clear_flash') result = session.clearFlash(body.id, now);
      else if (action === 'clear_all_flash') result = session.clearAllFlashes(now);
      else if (action === 'ack_ready') result = session.ackFlashReady(body.id, body.revision, now);
      else return json(res, 400, { ok: false, message: '未知的闪现计时操作。' });
      const flash = session.flashPublicState(now);
      if (result.ok) persistFlashState(session);
      const { status, ...publicResult } = result;
      return json(res, result.ok ? 200 : (status || 400), { ...publicResult, flash });
    }
    if (path === '/api/track' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req); } catch (e) { return json(res, 400, { ok: false, message: e.message }); }
      const session = mode === 'demo' ? demoSession : (autoStatus === 'connected' ? autoSession : null);
      if (!session || !session.snapshot) return json(res, 409, { ok: false, message: '现在没有可记录的对局。进入真实对局或演示后再手动报点。' });
      if (body?.action === 'undo') return json(res, 200, { ...session.undoMark(body.id), marks: session.publicMarks() });
      if (body?.action === 'clear') return json(res, 200, { ok: true, marks: session.clearMarks().marks ?? session.publicMarks() });
      if (typeof body?.championId !== 'string' && typeof body?.championId !== 'number') return json(res, 400, { ok: false, message: '缺少要报点的英雄。' });
      if (!['summoner', 'ability'].includes(body?.kind) || typeof body?.key !== 'string' || body.key.length > 24) return json(res, 400, { ok: false, message: '报点类型不正确。' });
      const result = session.markSkill({ championId: String(body.championId), kind: body.kind, key: body.key, source: 'manual' });
      return json(res, result.ok ? 200 : 400, { ...result, marks: session.publicMarks() });
    }
    if (path === '/api/screen/stop' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req); } catch (e) { return json(res, 400, { ok: false, message: e.message }); }
      if (mode === 'auto') autoSession.stopScreen();
      return json(res, 200, { ok: true, screen: autoSession.publicScreen() });
    }
    if ((path === '/api/mode' || path === '/api/action') && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req); } catch (e) { return json(res, 400, { ok: false, message: e.message }); }
      const now = Date.now();
      if (path === '/api/mode') {
        const next = body?.mode === 'demo' ? 'demo' : body?.mode === 'auto' ? 'auto' : null;
        if (!next) return json(res, 400, { ok: false, message: '未知模式。' });
        mode = next;
        // 每次从真实对局/待机进入演示都从开局播放；中途退出再进入不应接着一段过期的合成时间线。
        if (mode === 'demo') { startDemo(now); tickDemo(now); }
        return json(res, 200, stateForMode());
      }
      const action = typeof body?.action === 'string' ? body.action : '';
      if (action === 'restart-demo') { mode = 'demo'; startDemo(now); tickDemo(now); return json(res, 200, stateForMode()); }
      if (action === 'dismiss-report') { if (autoStatus === 'ended') { autoSession = new CoachSession('live', ctx); autoStatus = 'waiting'; autoMessage = ''; autoIssue = null; missingSince = 0; } mode = 'auto'; return json(res, 200, stateForMode()); }
      return json(res, 400, { ok: false, message: '未知操作。' });
    }
    if (path === '/api/bp/allies/refresh' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, message: '只接受本教练页面发起的本机操作。' });
      let body; try { body = await readJson(req, 1024); } catch (e) { return json(res, 400, { ok: false, code: 'BAD_REQUEST', message: e.message }); }
      const result = bpAllies.service.refresh(body);
      if (!result.ok) {
        const payload = { ok: false, code: result.error.code, message: result.error.message };
        if (Number.isFinite(result.retryAfterMs)) payload.retryAfterMs = result.retryAfterMs;
        if (result.http === 429 && Number.isFinite(result.retryAfterMs)) res.setHeader('Retry-After', String(Math.max(1, Math.ceil(result.retryAfterMs / 1000))));
        return json(res, result.http, payload);
      }
      return json(res, 200, { ok: true, accepted: result.accepted, skipped: result.skipped });
    }
    if (path === '/api/clean/state' && req.method === 'GET') {
      return json(res, 200, { ok: true, data: cleanAssistant.snapshot() });
    }
    if (path === '/api/clean/events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
      });
      res.write(`data: ${JSON.stringify({ ok: true, data: cleanAssistant.snapshot() })}\n\n`);
      cleanEventClients.add(res);
      const heartbeat = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* 该连接已断开 */ } }, 15000);
      req.on('close', () => { clearInterval(heartbeat); cleanEventClients.delete(res); });
      return;
    }
    if (path === '/api/clean/call' && req.method === 'POST') {
      if (!localPostOk(req)) return json(res, 403, { ok: false, error: '只接受 LOL Coach 本机页面发起的操作。' });
      let body; try { body = await readJson(req, 131072); } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
      try {
        const data = await cleanAssistant.call(body?.method, body?.args);
        return json(res, 200, { ok: true, data });
      } catch (err) {
        return json(res, 200, { ok: false, error: String(err?.message || '操作未能完成').slice(0, 300) });
      }
    }
    if (path.startsWith('/api/')) return json(res, 404, { ok: false, message: '接口不存在。' });
    if (!['GET', 'HEAD'].includes(req.method ?? '')) { res.writeHead(405); res.end(); return; }
    if (path === '/clean' || path === '/clean/') return serveStatic(req, res, '/clean/index.html');
    return serveStatic(req, res, path);
  } catch (err) {
    log(`request error: ${err.message}`);
    if (!res.headersSent) json(res, 500, { ok: false, message: '本机教练服务发生内部错误。' }); else res.end();
  }
});

server.on('error', err => {
  if (err.code === 'EADDRINUSE') { console.error(`本机端口 ${PORT} 已被占用。请关闭占用该端口的程序后重试。`); process.exit(4); }
  console.error(err); process.exit(5);
});
function openBrowser(url) {
  if (!OPEN_BROWSER) return;
  try { const child = spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], { stdio: 'ignore', windowsHide: true, detached: true }); child.on('error', () => {}); child.unref(); } catch { /* 用户可以手动打开地址 */ }
}
await loadLastReport();
await mkdir(REPORTS_DIR, { recursive: true }).catch(() => {});
await lolVod.init();
refreshShopHotkeys();
if (minimapVision.available) minimapVision.warm().catch(err => log(`minimap warm: ${err?.message || err}`));
const url = `http://${HOST}:${PORT}/`;
server.listen(PORT, HOST, () => {
  log(`LOL Coach 本机服务已启动：${url}（仅回环，实际接口固定为 127.0.0.1:2999）`);
  tickTimer = setInterval(() => {
    const now = Date.now();
    pollActual().catch(err => log(`poll loop: ${err.message}`));
    lcu.poll().then(() => { try { bpAllies.service.poll(); } catch { /* 队友战绩不影响 BP 主流程 */ } }).catch(() => {});
    if (mode === 'demo') tickDemo(now);
    if (++hotkeyTick % 5 === 0) refreshShopHotkeys();
    if (hotkeyTick % 3 === 0) lolClient.poll().catch(() => {});
  }, TICK_MS);
  pollActual().catch(err => log(`initial poll: ${err.message}`));
  lcu.poll().then(() => { try { bpAllies.service.poll(); } catch { /* 队友战绩不影响 BP 主流程 */ } }).catch(() => {});
  lolClient.poll().catch(() => {});
  cleanAssistant.start().catch(err => log(`clean assistant: ${err?.message || err}`));
  openBrowser(url);
});
function shutdown() {
  try { voxVoice.shutdown(); } catch { /* noop */ }
  try { minimapVision.shutdown(); } catch { /* noop */ }
  try { bpAllies.cache.clear(); } catch { /* noop */ }
  try { cleanAssistant.stop(); } catch { /* noop */ }
  for (const client of cleanEventClients) { try { client.end(); } catch { /* noop */ } }
  cleanEventClients.clear();
  if (tickTimer) clearInterval(tickTimer);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 600).unref();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, shutdown);
if (process.env.LIVE_COACH_DESKTOP === '1') {
  // 桌面壳把 stdin 作为生命周期管道，异常关闭壳时也会清理本机 Node 服务。
  process.stdin.on('end', shutdown); process.stdin.on('error', shutdown); process.stdin.resume();
}

export { server };
