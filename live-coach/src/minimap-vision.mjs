/**
 * LOL Coach · 小地图图像识别服务（Node 侧）。
 *
 * 只在用户主动共享屏幕后，把浏览器从共享画面里裁出的 285×285 小地图 PNG
 * 交给本机 OpenCV worker 匹配敌方打野头像。图片只在内存中传递，不写盘、不上传；
 * 没有匹配到不等于敌方打野不在附近或没有威胁。
 */
import { spawn as defaultSpawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const MINIMAP_VISION_VERSION = '2.0.0';

export function defaultMinimapPythonPath() {
  const fromEnv = process.env.LIVE_COACH_MINIMAP_PY || process.env.LIVE_COACH_PY;
  if (fromEnv) return resolve(fromEnv);
  const bundled = join(HERE, '..', 'vendor', 'python', 'python.exe');
  if (existsSync(bundled)) return resolve(bundled);
  return resolve(join(HERE, '..', 'vendor', 'ffmpeg', 'venv', 'Scripts', 'python.exe'));
}
export function defaultMinimapWorkerPath() {
  return resolve(process.env.LIVE_COACH_MINIMAP_WORKER || join(HERE, '..', 'tools', 'minimap_worker.py'));
}
export function defaultMinimapModelPath() {
  const candidates = [
    process.env.LIVE_COACH_MINIMAP_MODEL,
    join(HERE, '..', 'vendor', 'minimap', 'minimap_champions_best.onnx'),
    resolve(HERE, '..', '..', '..', 'hexcoach', 'resources', 'hp-runtime', 'models', 'minimap_champions_best.onnx'),
    'D:\\hexcoach\\resources\\hp-runtime\\models\\minimap_champions_best.onnx',
  ].filter(Boolean).map(p => resolve(p));
  return candidates.find(p => existsSync(p)) || candidates[0] || '';
}

export class MinimapVision {
  constructor(options = {}) {
    this.pythonPath = resolve(options.pythonPath || defaultMinimapPythonPath());
    this.workerPath = resolve(options.workerPath || defaultMinimapWorkerPath());
    this.log = options.log || (() => {});
    this._spawn = options.spawnImpl || defaultSpawn;
    this._exists = options.existsSync || existsSync;
    this.modelPath = resolve(options.modelPath || defaultMinimapModelPath());
    this._modelExists = this._exists(this.modelPath);
    this._available = Boolean(this._exists(this.pythonPath) && this._exists(this.workerPath));
    this._state = this._available ? 'idle' : 'unavailable'; // idle|loading|ready|error|unavailable
    this._error = this._available ? null : '本机未找到小地图图像识别环境（OpenCV worker 或 Python）。';
    this._proc = null;
    this._stdout = '';
    this._stderr = '';
    this._readyPromise = null;
    this._pending = new Map();
    this._seq = 0;
    this._workerInfo = null;
    this._lastAt = 0;
    this._lastMs = null;
    this._stopping = false;
    if (!this._available) this.log(`minimap vision unavailable: python=${this.pythonPath} worker=${this.workerPath}`);
  }

  get available() { return this._available; }
  get state() { return this._state; }

  summary() {
    const info = this._workerInfo || {};
    const detection = Boolean(info.onnx);
    return {
      available: this._available,
      state: this._state,
      error: this._error || null,
      model: detection ? `ONNX 多英雄检测 · ${info.model || 'minimap_champions_best.onnx'}` : 'OpenCV 圆形掩码模板匹配（单头像兜底）',
      engine: info.engine || (detection ? 'onnx' : 'template'),
      detection,
      detectionModel: detection ? (info.model || 'minimap_champions_best.onnx') : null,
      detectionClasses: Number(info.classes) || 0,
      detectionModelFile: this._modelExists ? this.modelPath : null,
      detectionError: info.onnxError || null,
      iconPx: 27,
      threshold: 0.55,
      detectThreshold: 0.35,
      worker: this._workerInfo,
      lastMs: this._lastMs,
      lastAt: this._lastAt ? new Date(this._lastAt).toISOString() : null,
      version: MINIMAP_VISION_VERSION,
      message: this._message(),
    };
  }

  _message() {
    if (!this._available) return this._error || '小地图识别不可用；屏幕文字识读仍可使用。';
    if (this._state === 'idle') return '小地图识别待命；共享屏幕后会识别敌方打野头像。';
    if (this._state === 'loading') return '正在启动本机 OpenCV 图像识别…';
    if (this._state === 'ready') return '小地图识别就绪（仅在你主动共享屏幕时读取画面）。';
    return this._error || '小地图识别暂时不可用；屏幕文字识读仍可使用。';
  }

  /** 从截图里匹配一个图标。image 接受 data URL / base64 / Buffer。 */
  async analyze({ image, iconPath, iconPx = 27, threshold = 0.55, timeoutMs = 8000 } = {}) {
    if (!this._available) throw new Error(this._error || '小地图图像识别不可用');
    if (!image) throw new Error('缺少小地图图片');
    if (!iconPath) throw new Error('缺少敌方打野图标');
    await this.warm();
    if (this._state !== 'ready' || !this._proc) throw new Error(this._error || '小地图图像识别尚未就绪');
    const payload = {
      id: ++this._seq,
      cmd: 'match',
      image: Buffer.isBuffer(image) ? image.toString('base64') : String(image),
      iconPath: String(iconPath),
      iconPx,
      threshold,
    };
    const id = payload.id;
    return new Promise((resolveValue, reject) => {
      const timer = setTimeout(() => { this._pending.delete(id); reject(new Error('小地图识别超时')); }, Math.max(500, Number(timeoutMs) || 8000));
      timer.unref?.();
      this._pending.set(id, { resolve: resolveValue, reject, timer });
      try {
        this._proc.stdin.write(`${JSON.stringify(payload)}\n`);
      } catch (err) {
        clearTimeout(timer); this._pending.delete(id); reject(err);
      }
    });
  }

  /**
   * 用本机 ONNX 模型识别小地图上所有可见英雄（多目标、带置信度和类别）。
   * 返回的 detections 不含队伍/身份判定，需要由 minimap-sighting 按敌方名单过滤。
   */
  async detect({ image, threshold = 0.35, iou = 0.5, timeoutMs = 8000 } = {}) {
    if (!this._available) throw new Error(this._error || '小地图图像识别不可用');
    if (!image) throw new Error('缺少小地图图片');
    await this.warm();
    if (this._state !== 'ready' || !this._proc) throw new Error(this._error || '小地图图像识别尚未就绪');
    if (!this._workerInfo?.onnx) throw new Error(this._workerInfo?.onnxError || 'ONNX 英雄检测模型不可用');
    const payload = {
      id: ++this._seq,
      cmd: 'detect',
      image: Buffer.isBuffer(image) ? image.toString('base64') : String(image),
      threshold,
      iou,
    };
    const id = payload.id;
    return new Promise((resolveValue, reject) => {
      const timer = setTimeout(() => { this._pending.delete(id); reject(new Error('小地图英雄检测超时')); }, Math.max(500, Number(timeoutMs) || 8000));
      timer.unref?.();
      this._pending.set(id, { resolve: resolveValue, reject, timer });
      try {
        this._proc.stdin.write(`${JSON.stringify(payload)}\n`);
      } catch (err) {
        clearTimeout(timer); this._pending.delete(id); reject(err);
      }
    });
  }

  warm() {
    if (!this._available) return Promise.reject(new Error(this._error || '小地图图像识别不可用'));
    if (this._state === 'ready' && this._proc) return Promise.resolve(this.summary());
    if (this._state === 'loading' && this._readyPromise) return this._readyPromise;
    if (this._state === 'error') this._killWorker();
    this._state = 'loading'; this._error = null; this._stdout = ''; this._stderr = '';
    this._readyPromise = new Promise((resolveReady, rejectReady) => {
      const timer = setTimeout(() => {
        if (this._state !== 'ready') {
          const err = new Error('小地图图像识别启动超时');
          this._error = err.message; this._state = 'error'; this._readyPromise = null; this._killWorker(); rejectReady(err);
        }
      }, 15000);
      timer.unref?.();
      this._readyResolve = value => { clearTimeout(timer); resolveReady(value); };
      this._readyReject = err => { clearTimeout(timer); rejectReady(err); };
    });
    this._readyPromise.catch(() => {});
    this._spawnWorker();
    return this._readyPromise;
  }

  _spawnWorker() {
    let proc;
    try {
      const args = ['-u', this.workerPath];
      if (this._modelExists) args.push('--model', this.modelPath);
      proc = this._spawn(this.pythonPath, args, {
        cwd: HERE,
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      this._state = 'error'; this._error = String(err?.message || err); this._readyPromise = null;
      return;
    }
    this._proc = proc;
    proc.stdout?.setEncoding?.('utf8');
    proc.stdout?.on('data', chunk => { this._stdout += chunk; this._drainLines(); });
    proc.stderr?.on('data', chunk => { this._stderr = (this._stderr + String(chunk)).slice(-2000); });
    proc.on('error', err => { this._onExit(err); });
    proc.on('exit', (code, signal) => { this._onExit(new Error(`小地图识别进程退出（${code ?? signal ?? 'unknown'}）`)); });
  }

  _drainLines() {
    let idx;
    while ((idx = this._stdout.indexOf('\n')) >= 0) {
      const line = this._stdout.slice(0, idx).trim();
      this._stdout = this._stdout.slice(idx + 1);
      if (!line) continue;
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      if (msg.ready) {
        this._state = 'ready'; this._workerInfo = {
          version: msg.version, opencv: msg.opencv, numpy: msg.numpy,
          onnx: Boolean(msg.onnx), engine: msg.engine || 'template', model: msg.model || null,
          classes: Number(msg.classes) || 0, input: msg.input || null, onnxError: msg.onnxError || null,
        };
        this._readyResolve?.(this.summary());
        this._readyResolve = null; continue;
      }
      if (msg.id == null) continue;
      const p = this._pending.get(msg.id); if (!p) continue;
      this._pending.delete(msg.id); clearTimeout(p.timer);
      if (msg.ok) p.resolve(msg); else p.reject(new Error(String(msg.error || '小地图识别失败')));
    }
  }

  _onExit(err) {
    const had = this._proc; this._proc = null;
    if (this._state === 'ready' || this._state === 'loading') {
      const tail = this._stderr.trim().split(/\r?\n/).filter(Boolean).slice(-1)[0];
      this._error = tail ? `${err.message}: ${tail}` : err.message;
      this._state = 'error';
      this._readyReject?.(new Error(this._error)); this._readyReject = null; this._readyPromise = null;
      for (const [, p] of this._pending) { clearTimeout(p.timer); p.reject(new Error(this._error)); }
      this._pending.clear();
      if (had) this.log(`minimap worker stopped: ${this._error}`);
    }
  }

  _killWorker() {
    this._stopping = true;
    try { this._proc?.kill?.(); } catch { /* noop */ }
    this._proc = null; this._stopping = false; this._pending.clear();
  }

  shutdown() {
    this._stopping = true;
    try { this._proc?.stdin?.end?.(); } catch { /* noop */ }
    try { this._proc?.kill?.(); } catch { /* noop */ }
    this._proc = null; this._pending.clear(); this._state = this._available ? 'idle' : 'unavailable';
  }
}
