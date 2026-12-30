/**
 * 游戏内自动屏幕采集（仅电脑桌面版）。
 *
 * 进入真实对局后，教练服务在本机调用 ffmpeg 的 gdigrab 抓取当前桌面单帧 PNG。
 * 图像仅经回环 HTTP 往返一次，交给页面裁剪聊天区/小地图并做本机识读，不写入磁盘、不上传。
 * 非对局不触发；用户停止后不触发。gdigrab 不安装任何系统服务或驱动。
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const AUTO_SCREEN_MAX_BYTES = 16 * 1024 * 1024;

/** 单帧抓取到 stdout；不生成临时文件。参数单独导出便于回归测试。 */
export function buildCaptureArgs() {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-f', 'gdigrab', '-framerate', '15', '-draw_mouse', '0', '-i', 'desktop',
    '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-',
  ];
}

/** 找到本机可用的 ffmpeg：环境变量 → 随项目 vendor 的 imageio-ffmpeg → 路径 fallback。 */
export function findBundledFfmpeg(env = process.env, root = ROOT) {
  const candidates = [];
  if (env.LIVE_COACH_FFMPEG) candidates.push(env.LIVE_COACH_FFMPEG);
  // 分发版从随包 Python 中取 imageio-ffmpeg；开发目录回退到本机 venv。
  for (const binDir of [
    join(root, 'vendor', 'python', 'Lib', 'site-packages', 'imageio_ffmpeg', 'binaries'),
    join(root, 'vendor', 'ffmpeg', 'venv', 'Lib', 'site-packages', 'imageio_ffmpeg', 'binaries'),
  ]) {
    try {
      for (const name of readdirSync(binDir)) {
        if (/^ffmpeg.*\.exe$/i.test(name)) candidates.push(join(binDir, name));
      }
    } catch { /* 没安装过 imageio-ffmpeg 时继续下一个候选 */ }
  }
  candidates.push('ffmpeg');
  for (const candidate of candidates) {
    if (candidate === 'ffmpeg') {
      const fromPath = String(env.PATH || '').split(';').map(p => join(p.trim(), 'ffmpeg.exe')).find(p => existsSync(p));
      if (fromPath) return fromPath;
    } else if (existsSync(candidate)) return candidate;
  }
  return null;
}

function looksLikePng(buf) {
  return Boolean(buf && buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47);
}

/**
 * 抓取当前桌面的一张 1920×1080（或当前桌面分辨率）PNG。
 * @param {{ffmpegPath?: string|null, timeoutMs?: number, maxBytes?: number, spawnImpl?: Function}} options
 * @returns {Promise<Buffer>}
 */
export function captureDesktop({ ffmpegPath = findBundledFfmpeg(), timeoutMs = 8000, maxBytes = AUTO_SCREEN_MAX_BYTES, spawnImpl = spawn } = {}) {
  return new Promise((resolvePromise, reject) => {
    if (!ffmpegPath) {
      const err = new Error('找不到本机 ffmpeg，无法自动采集游戏画面。');
      err.code = 'NO_FFMPEG';
      return reject(err);
    }
    const args = buildCaptureArgs();
    let child;
    try { child = spawnImpl(ffmpegPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (err) { return reject(err); }
    const chunks = [];
    let bytes = 0;
    let stderr = '';
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { if (!child.killed) child.kill(); } catch { /* 已退出 */ }
      if (error) reject(error); else resolvePromise(value);
    };
    const timer = setTimeout(() => {
      const err = new Error(`自动抓取游戏画面超时（${Math.round(timeoutMs / 1000)} 秒）。`);
      err.code = 'CAPTURE_TIMEOUT';
      finish(err);
    }, timeoutMs);
    timer.unref?.();
    child.stdout?.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        const err = new Error('自动抓取到的画面过大，已放弃这一帧。');
        err.code = 'CAPTURE_TOO_LARGE';
        finish(err);
        return;
      }
      chunks.push(chunk);
    });
    child.stderr?.on('data', chunk => { if (stderr.length < 4000) stderr += chunk.toString('utf8').slice(0, 2000); });
    child.on('error', err => finish(err));
    child.on('close', code => {
      if (settled) return;
      if (code !== 0) {
        const err = new Error(`本机画面采集失败${stderr ? `：${stderr.trim()}` : `（退出码 ${code}）`}`);
        err.code = 'CAPTURE_FAILED';
        return finish(err);
      }
      const buffer = Buffer.concat(chunks);
      if (!looksLikePng(buffer)) {
        const err = new Error('本机画面采集没有返回有效图片。');
        err.code = 'CAPTURE_NOT_PNG';
        return finish(err);
      }
      finish(null, buffer);
    });
  });
}

function pngSize(buf) {
  if (!looksLikePng(buf) || buf.length < 24) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}
export { pngSize };
