/**
 * 自动屏幕共享的离线回归。
 *
 * 不依赖当前桌面能否抓取：像素/超时/失败分支都用假的 spawn，真实 gdigrab
 * 仅在独立 E2E 验证。覆盖参数、PNG 识别、错误码、前端自动启动接线和服务端路由。
 */
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const auto = await import(pathToFileURL(join(ROOT, 'src', 'auto-screen.mjs')).href);
const screenSrc = readFileSync(join(ROOT, 'public', 'screen.mjs'), 'utf8');
const indexSrc = readFileSync(join(ROOT, 'public', 'index.html'), 'utf8');
const serverSrc = readFileSync(join(ROOT, 'server.mjs'), 'utf8');

let passed = 0, failed = 0;
const tests = [];
const test = (name, fn) => tests.push({ name, fn });
const png = (() => {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8); b.write('IHDR', 12, 'ascii');
  b.writeUInt32BE(1920, 16); b.writeUInt32BE(1080, 20);
  return b;
})();

function fakeChild(handler) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = () => { child.killed = true; };
  queueMicrotask(() => handler(child));
  return child;
}
const fakeSpawn = handler => (_cmd, args, opts) => {
  return fakeChild(child => handler(child, args, opts));
};

test('gdigrab 参数：抓一帧桌面 PNG 到 stdout', () => {
  const args = auto.buildCaptureArgs();
  assert.ok(args.includes('gdigrab'));
  assert.ok(args.includes('desktop'));
  assert.ok(args.includes('image2pipe'));
  assert.ok(args.includes('png'));
  assert.equal(args.filter(x => x === '-frames:v').length, 1);
  assert.equal(args[args.indexOf('-frames:v') + 1], '1');
  assert.ok(!args.some(x => /\.png$|\.tmp$/i.test(x)));
});

test('PNG 尺寸读取', () => {
  assert.deepEqual(auto.pngSize(png), { width: 1920, height: 1080 });
  assert.equal(auto.pngSize(Buffer.from('not a png')), null);
});

test('findBundledFfmpeg：环境变量优先', () => {
  const got = auto.findBundledFfmpeg({ LIVE_COACH_FFMPEG: process.execPath, PATH: '' }, join(tmpdir(), 'no-such-root'));
  assert.equal(got, process.execPath);
});

test('findBundledFfmpeg：匹配 vendor 中 ffmpeg*.exe，不拿 ffprobe 顶替', () => {
  const root = mkdtempSync(join(tmpdir(), 'lc-auto-'));
  try {
    const dir = join(root, 'vendor', 'ffmpeg', 'venv', 'Lib', 'site-packages', 'imageio_ffmpeg', 'binaries');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'ffmpeg-win-x86_64-v9.0.2.exe'), 'x');
    writeFileSync(join(dir, 'ffprobe-win-x86_64.exe'), 'x');
    const got = auto.findBundledFfmpeg({ PATH: '' }, root);
    assert.ok(got && got.endsWith('ffmpeg-win-x86_64-v9.0.2.exe'));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('findBundledFfmpeg：没有候选时返回 null', () => {
  const root = mkdtempSync(join(tmpdir(), 'lc-auto-'));
  try { assert.equal(auto.findBundledFfmpeg({ PATH: '' }, root), null); }
  finally { rmSync(root, { recursive: true, force: true }); }
});

test('captureDesktop：成功时从 stdout 收齐 PNG，不落临时文件', async () => {
  let seenArgs, seenOpts, child;
  const p = auto.captureDesktop({
    ffmpegPath: 'ffmpeg-test.exe',
    spawnImpl: (cmd, args, opts) => { seenArgs = args; seenOpts = opts; child = fakeChild(c => {
      c.stdout.emit('data', png.subarray(0, 20));
      c.stdout.emit('data', png.subarray(20));
      c.emit('close', 0);
    }); return child; },
  });
  const got = await p;
  assert.deepEqual(got, png);
  assert.deepEqual(seenArgs, auto.buildCaptureArgs());
  assert.equal(seenOpts.windowsHide, true);
  assert.deepEqual(seenOpts.stdio, ['ignore', 'pipe', 'pipe']);
});
test('captureDesktop：无 ffmpeg 时是 NO_FFMPEG', async () => {
  await assert.rejects(() => auto.captureDesktop({ ffmpegPath: null }), e => e.code === 'NO_FFMPEG');
});
test('captureDesktop：ffmpeg 非 0 退出时带 stderr 的 CAPTURE_FAILED', async () => {
  await assert.rejects(() => auto.captureDesktop({ ffmpegPath: 'x', spawnImpl: () => fakeChild(c => {
    c.stderr.emit('data', Buffer.from('gdigrab boom'));
    c.emit('close', 1);
  }) }), e => e.code === 'CAPTURE_FAILED' && /gdigrab boom/.test(e.message));
});
test('captureDesktop：没有返回有效 PNG 时 CAPTURE_NOT_PNG', async () => {
  await assert.rejects(() => auto.captureDesktop({ ffmpegPath: 'x', spawnImpl: () => fakeChild(c => {
    c.stdout.emit('data', Buffer.from('junk-data'));
    c.emit('close', 0);
  }) }), e => e.code === 'CAPTURE_NOT_PNG');
});
test('captureDesktop：超过 maxBytes 终止并报 CAPTURE_TOO_LARGE', async () => {
  let killed = false;
  await assert.rejects(() => auto.captureDesktop({ ffmpegPath: 'x', maxBytes: 24, spawnImpl: () => fakeChild(c => {
    c.kill = () => { killed = true; };
    c.stdout.emit('data', png);
  }) }), e => e.code === 'CAPTURE_TOO_LARGE');
  assert.equal(killed, true);
});
test('captureDesktop：超时给出 CAPTURE_TIMEOUT', async () => {
  // captureDesktop 的超时 timer 被 unref（避免拖住常驻服务进程），测试里要自己保活事件循环。
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await assert.rejects(() => auto.captureDesktop({ ffmpegPath: 'x', timeoutMs: 20, spawnImpl: () => fakeChild(() => {}) }), e => e.code === 'CAPTURE_TIMEOUT');
  } finally { clearInterval(keepAlive); }
});
test('captureDesktop：spawn 同步抛错会把错误交回调用方', async () => {
  await assert.rejects(() => auto.captureDesktop({ ffmpegPath: 'x', spawnImpl: () => { throw new Error('spawn-raw-error'); } }), /spawn-raw-error/);
});

test('前端接线：对局内自动启动，走 /api/screen/capture，可手动抑制本场', () => {
  assert.ok(screenSrc.includes("fetch('/api/screen/capture'"));
  assert.ok(screenSrc.includes('startAuto'));
  assert.ok(screenSrc.includes('AUTO_SESSION'));
  assert.ok(screenSrc.includes('autoSuppressed'));
  assert.ok(screenSrc.includes('createImageBitmap'));
  assert.ok(screenSrc.includes('live-coach:sync-screen'));
  assert.ok(screenSrc.includes('captureMode === \'auto\''));
  assert.ok(screenSrc.includes('停止屏幕识读'));
  assert.ok(indexSrc.includes('停止识读'));
  assert.ok(!screenSrc.includes('getDisplayMedia must be called from a user gesture'));
});
test('界面文案：首页只保留客户端卡片，屏幕识读自动采集文案仍在', () => {
  assert.ok(indexSrc.includes('id="homeClient"'));
  assert.ok(!indexSrc.includes('自动采集当前游戏画面'));
  assert.ok(indexSrc.includes('进入真实对局'));
  assert.ok(indexSrc.includes('自动共享已待命'));
  assert.ok(!indexSrc.includes('选择游戏窗口或所在屏幕'));
  assert.ok(!indexSrc.includes('点「共享游戏屏幕」'));
});
test('服务端接线：只有真实对局且可用时返回 PNG，同一时刻只抓一帧', () => {
  assert.ok(serverSrc.includes("path === '/api/screen/capture'"));
  assert.ok(serverSrc.includes('captureDesktop'));
  assert.ok(serverSrc.includes('screenCaptureBusy'));
  assert.ok(serverSrc.includes('screenCapture'));
  assert.ok(serverSrc.includes("driver: 'gdigrab'"));
  assert.ok(serverSrc.includes("screenCapture: { available: Boolean(autoScreenFfmpeg)"));
});

test('本机环境能找到随包的 ffmpeg（跳过实际抓屏）', () => {
  const found = auto.findBundledFfmpeg();
  assert.ok(found && existsSync(found), '未找到随包 ffmpeg');
  assert.ok(/ffmpeg.*\.exe$/i.test(found));
});

for (const { name, fn } of tests) {
  try { await fn(); console.log(`PASS ${name}`); passed++; }
  catch (e) { failed++; console.log(`FAIL ${name}\n  ${e?.stack || e}`); }
}
console.log(`AUTO_SCREEN_REGRESSION ${failed ? 'FAIL' : 'PASS'} ${passed}/${tests.length}`);
if (failed) process.exit(1);
