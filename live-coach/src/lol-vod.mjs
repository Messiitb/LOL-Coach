/**
 * LoL-AI-Coach · 本地 VOD 复盘服务。
 *
 * 把 `vendor/lol-ai-coach` 的原始方法（参考文档 + Python 脚本）接进 LOL Coach：
 *   - records/<id>/match.json  → summarize.py → 统计
 *   - summary.json            → charts.py    → SVG 趋势图
 *   - 本机视频                → frames.py    → 总览联系表 / 游戏时钟关键帧
 * 只在本机读写；不联网、不发布、不调用模型。
 */
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';

const HERE = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(HERE, '..');
const VENDOR_ROOT = join(PROJECT_ROOT, 'vendor', 'lol-ai-coach');
const SKILL_DIR = join(VENDOR_ROOT, 'lol-vod-review');
const SCRIPTS_DIR = join(SKILL_DIR, 'scripts');
// 分发版随包携带独立的 Python（vendor/python）；开发目录仍可使用本机 venv。
const BUNDLED_PYTHON = join(PROJECT_ROOT, 'vendor', 'python', 'python.exe');
const VENV_PYTHON = join(PROJECT_ROOT, 'vendor', 'ffmpeg', 'venv', 'Scripts', 'python.exe');
const DEFAULT_PYTHON = existsSync(BUNDLED_PYTHON) ? BUNDLED_PYTHON : VENV_PYTHON;
const VIDEO_EXTS = new Set(['.mp4', '.mkv', '.mov', '.webm', '.flv', '.avi', '.m4v', '.ts']);
const MAX_UPLOAD = 4_000_000_000;
const MAX_FRAME_TIMES = 24;

const DOC_FILES = [
  { id: 'skill', title: 'SKILL.md · 总流程', path: join(SKILL_DIR, 'SKILL.md') },
  { id: 'video', title: 'video.md · 录像与截图', path: join(SKILL_DIR, 'references', 'video.md') },
  { id: 'coaching', title: 'coaching.md · 怎么问、怎么讲', path: join(SKILL_DIR, 'references', 'coaching.md') },
  { id: 'records', title: 'records.md · 逐局记录与统计', path: join(SKILL_DIR, 'references', 'records.md') },
  { id: 'reporting', title: 'reporting.md · 复盘报告', path: join(SKILL_DIR, 'references', 'reporting.md') },
  { id: 'readme', title: 'README.md · 原项目说明', path: join(VENDOR_ROOT, 'README.md') },
];

function makeId(prefix = 'vid') {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
}

function safeName(name) {
  const raw = String(name ?? '').replace(/[\\/:*?"<>|\0]/g, '_').trim();
  const base = basename(raw).slice(0, 180);
  return base || null;
}

function secValue(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.max(0, Math.round(v));
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (/^\d+(?:\.\d+)?$/.test(s)) return Math.max(0, Math.round(Number(s)));
  const parts = s.split(':').map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some(x => !Number.isFinite(x) || x < 0)) return null;
  return Math.round(parts.reduce((acc, x) => acc * 60 + x, 0));
}

function runCommand(cmd, args, { timeoutMs = 900000, maxOutput = 12 * 1024 * 1024 } = {}) {
  return new Promise(resolve => {
    let child;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    try {
      child = spawn(cmd, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    } catch (error) {
      resolve({ code: -1, stdout, stderr: `${error?.message || error}`, timedOut });
      return;
    }
    const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; try { child.kill(); } catch { /* noop */ } }, timeoutMs) : null;
    child.stdout.on('data', chunk => { if (stdout.length < maxOutput) stdout += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { if (stderr.length < maxOutput) stderr += chunk.toString('utf8'); });
    child.on('error', error => { if (timer) clearTimeout(timer); resolve({ code: -1, stdout, stderr: `${error?.message || error}`, timedOut }); });
    child.on('close', code => { if (timer) clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr, timedOut }); });
  });
}

function lastLine(text) {
  return String(text || '').trim().split(/\r?\n/).filter(Boolean).pop() || '';
}

export class LolVodService {
  constructor({ dataDir, log = () => {}, pythonPath = process.env.LIVE_COACH_VOD_PYTHON || DEFAULT_PYTHON, scriptsDir = SCRIPTS_DIR, sourceDir = VENDOR_ROOT }) {
    this.dataDir = dataDir;
    this.root = join(dataDir, 'lol-vod');
    this.recordsDir = join(this.root, 'records');
    this.videosDir = join(this.root, 'videos');
    this.outputsDir = join(this.root, 'outputs');
    this.jobsDir = join(this.root, 'jobs');
    this.summaryPath = join(this.root, 'summary.json');
    this.log = log;
    this.pythonPath = pythonPath;
    this.scriptsDir = scriptsDir;
    this.sourceDir = sourceDir;
    this.jobs = new Map();
    this.ffmpegExe = null;
    this.initPromise = null;
  }

  async init() {
    if (!this.initPromise) this.initPromise = this._init();
    return this.initPromise;
  }

  async _init() {
    await mkdir(this.recordsDir, { recursive: true });
    await mkdir(this.videosDir, { recursive: true });
    await mkdir(this.outputsDir, { recursive: true });
    await mkdir(this.jobsDir, { recursive: true });
    const existing = (await readdir(this.recordsDir, { withFileTypes: true })).filter(d => d.isDirectory()).length;
    if (existing === 0) {
      const source = join(this.sourceDir, 'examples', 'records', 'demo-001', 'match.json');
      if (existsSync(source)) {
        await mkdir(join(this.recordsDir, 'demo-001'), { recursive: true });
        await copyFile(source, join(this.recordsDir, 'demo-001', 'match.json'));
      }
    }
    try { this.ffmpegExe = await this._findFfmpeg(); } catch { this.ffmpegExe = null; }
  }

  async _findFfmpeg() {
    if (this.ffmpegExe) return this.ffmpegExe;
    const r = await runCommand(this.pythonPath, ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], { timeoutMs: 15000 });
    if (r.code === 0 && r.stdout.trim()) return r.stdout.trim().split(/\r?\n/).pop();
    return null;
  }

  async getTools() {
    await this.init();
    await this._findFfmpeg().catch(() => null);
    const ffmpeg = this.ffmpegExe || null;
    return {
      python: existsSync(this.pythonPath),
      pythonPath: existsSync(this.pythonPath) ? this.pythonPath : null,
      ffmpeg: Boolean(ffmpeg && existsSync(ffmpeg)),
      ffmpegPath: ffmpeg,
      pillow: true,
      hint: 'ffmpeg 来自本机 bundled imageio-ffmpeg；ffprobe 缺省时用 ffmpeg 读取时长。',
    };
  }

  async getVideos() {
    await this.init();
    const names = (await readdir(this.videosDir).catch(() => [])).filter(n => VIDEO_EXTS.has(extname(n).toLowerCase()));
    const list = [];
    for (const name of names) {
      try {
        const info = await stat(join(this.videosDir, name));
        if (info.isFile()) list.push({ name, sizeBytes: info.size, modifiedAt: info.mtime.toISOString() });
      } catch { /* skip */ }
    }
    return list.sort((a, b) => (a.modifiedAt < b.modifiedAt ? 1 : -1));
  }

  async getRecords() {
    await this.init();
    const dirs = (await readdir(this.recordsDir, { withFileTypes: true }).catch(() => [])).filter(d => d.isDirectory());
    const records = [];
    for (const d of dirs) {
      try {
        // Windows 上编辑/下载来的 match.json 可能带 UTF-8 BOM；JSON.parse 不会自动跳过它。
        const raw = (await readFile(join(this.recordsDir, d.name, 'match.json'), 'utf8')).replace(/^\uFEFF/, '');
        const match = JSON.parse(raw);
        records.push({ id: d.name, match, sample: d.name === 'demo-001' });
      } catch (error) {
        records.push({ id: d.name, error: `无法读取 match.json：${error.message}`, sample: false });
      }
    }
    return records.sort((a, b) => (Number(b.match?.match_number) || 0) - (Number(a.match?.match_number) || 0));
  }

  async getBootstrap() {
    await this.init();
    return {
      ok: true,
      upstream: { name: 'LoL-AI-Coach', repo: 'https://github.com/zhanglbthu/LoL-AI-Coach', source: '本地内嵌 vendor/lol-ai-coach' },
      tools: await this.getTools(),
      videos: await this.getVideos(),
      records: await this.getRecords(),
      docs: DOC_FILES.map(({ id, title }) => ({ id, title })),
      limits: { upload: MAX_UPLOAD, frameTimes: MAX_FRAME_TIMES },
      notice: 'LoL-AI-Coach 是复盘方法、提示词与离线脚本的合集，不是应用、不是自动教练；页面只在本机执行这些脚本，未接入任何模型 API。',
    };
  }

  async getDocs() {
    const docs = [];
    for (const item of DOC_FILES) {
      try { docs.push({ id: item.id, title: item.title, text: await readFile(item.path, 'utf8') }); }
      catch (error) { docs.push({ id: item.id, title: item.title, text: '', error: `读取失败：${error.message}` }); }
    }
    return docs;
  }

  async getSummary() {
    await this.init();
    const args = [join(this.scriptsDir, 'summarize.py'), this.recordsDir, '--output', this.summaryPath];
    const r = await runCommand(this.pythonPath, args, { timeoutMs: 60000 });
    if (r.code !== 0) throw new Error(lastLine(r.stderr || r.stdout) || '总结脚本执行失败。');
    return JSON.parse(await readFile(this.summaryPath, 'utf8'));
  }

  async listArtifacts() {
    await this.init();
    try { return await readdir(this.outputsDir); } catch { return []; }
  }

  async charts({ mode = 'ranked', role = 'all' } = {}) {
    await this.init();
    const allowedMode = ['ranked', 'scrim'].includes(mode) ? mode : 'ranked';
    const allowedRole = ['all', 'jungle'].includes(role) ? role : 'all';
    // Always base charts on the current records.
    await this.getSummary();
    const dirName = `charts-${allowedMode}-${allowedRole}-${Date.now().toString(36)}`;
    const outDir = join(this.outputsDir, dirName);
    const r = await runCommand(this.pythonPath, [join(this.scriptsDir, 'charts.py'), this.summaryPath, '--output', outDir, '--mode', allowedMode, '--role', allowedRole], { timeoutMs: 60000 });
    if (r.code !== 0) throw new Error(lastLine(r.stderr || r.stdout) || '图表脚本执行失败。');
    const names = (await readdir(outDir)).filter(n => /\.(svg|md)$/i.test(n)).sort();
    return {
      mode: allowedMode, role: allowedRole, dir: `outputs/${dirName}`,
      files: names.map(name => ({ name, url: `/api/vod/artifact?p=${encodeURIComponent(`outputs/${dirName}/${name}`)}`, kind: name.endsWith('.svg') ? 'svg' : 'md' })),
    };
  }

  async saveRecord(body) {
    await this.init();
    const match = body?.match && typeof body.match === 'object' ? body.match : null;
    let parsed = match;
    if (!parsed && typeof body?.text === 'string') {
      try { parsed = JSON.parse(body.text); } catch { throw new Error('记录不是合法 JSON。'); }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('记录需要是一份 match.json 对象。');
    const requested = String(body?.id || parsed.match_id || '').trim();
    const safe = (requested || makeId('record')).replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 60);
    if (!safe) throw new Error('记录 id 不合法。');
    const folder = join(this.recordsDir, safe);
    const file = join(folder, 'match.json');
    let previous = null;
    try { previous = await readFile(file, 'utf8'); } catch { /* new record */ }
    await mkdir(folder, { recursive: true });
    const text = JSON.stringify(parsed, null, 2) + '\n';
    await writeFile(file, text, 'utf8');
    try {
      const summary = await this.getSummary();
      return { ok: true, id: safe, summary };
    } catch (error) {
      if (previous != null) await writeFile(file, previous, 'utf8').catch(() => {});
      else await rm(folder, { recursive: true, force: true }).catch(() => {});
      throw new Error(`记录未通过 summarize 校验：${error.message}`);
    }
  }

  async deleteRecord(id) {
    await this.init();
    const safe = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 60);
    if (!safe) throw new Error('缺少记录 id。');
    await rm(join(this.recordsDir, safe), { recursive: true, force: true });
    const summary = await this.getSummary();
    return { ok: true, id: safe, summary };
  }

  getVideoPath(name) {
    const safe = safeName(name);
    if (!safe || !VIDEO_EXTS.has(extname(safe).toLowerCase())) throw new Error('仅支持本机视频文件（mp4/mkv/mov/webm 等）。');
    const file = resolve(this.videosDir, safe);
    if (file !== resolve(this.videosDir, safe) || !file.startsWith(resolve(this.videosDir) + sep)) throw new Error('视频名不合法。');
    return file;
  }

  async uploadVideo(req, name) {
    await this.init();
    const safe = safeName(name);
    if (!safe || !VIDEO_EXTS.has(extname(safe).toLowerCase())) throw new Error('仅支持 mp4 / mkv / mov / webm 等视频。');
    const dest = join(this.videosDir, safe);
    const temp = `${dest}.part-${randomBytes(3).toString('hex')}`;
    let bytes = 0;
    const ws = createWriteStream(temp);
    try {
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > MAX_UPLOAD) throw new Error('视频超过 4 GB 上限；请切成更短的 VOD。');
        if (!ws.write(chunk)) await once(ws, 'drain');
      }
      ws.end();
      await once(ws, 'finish');
    } catch (error) {
      try { ws.destroy(); } catch { /* noop */ }
      await rm(temp, { force: true }).catch(() => {});
      throw error;
    }
    await rename(temp, dest);
    const info = await stat(dest);
    return { ok: true, name: safe, sizeBytes: info.size };
  }

  async artifactPath(rel) {
    await this.init();
    if (!rel || typeof rel !== 'string') return null;
    const full = resolve(this.root, rel);
    if (full !== this.root && !full.startsWith(this.root + sep)) return null;
    try { const info = await stat(full); return info.isFile() ? full : null; } catch { return null; }
  }

  async startFrames(input = {}) {
    await this.init();
    const name = safeName(input.video);
    if (!name) throw new Error('请选择本机视频。');
    const video = this.getVideoPath(name);
    if (!existsSync(video)) throw new Error('视频不存在，请重新上传或选择。');
    const mode = input.mode === 'moments' ? 'moments' : 'overview';
    const everySec = Math.min(3600, Math.max(5, Math.round(Number(input.everySec) || 60)));
    const start = input.startSec == null || input.startSec === '' ? null : secValue(input.startSec);
    const end = input.endSec == null || input.endSec === '' ? null : secValue(input.endSec);
    if (start != null && end != null && !(start < end)) throw new Error('区间终点必须晚于起点。');
    const jobId = makeId('frame');
    const outDir = join(this.jobsDir, jobId, mode);
    const args = [join(this.scriptsDir, 'frames.py'), mode, video, '--out', outDir];
    if (mode === 'overview') args.push('--every', String(everySec));
    if (start != null || end != null) {
      if (start == null || end == null) throw new Error('--span 需要同时给出起点和终点。');
      args.push('--span', String(start), String(end));
    }
    if (mode === 'moments') {
      const as = secValue(input.anchorSourceSec); const ag = secValue(input.anchorGameSec);
      if (as == null || ag == null) throw new Error('关键截图需要同时给出源时间锚点与游戏时钟锚点。');
      const times = (Array.isArray(input.timesSec) ? input.timesSec : []).map(secValue).filter(x => x != null);
      if (!times.length) throw new Error('请填写至少一个游戏时钟时间（例如 04:17）。');
      if (times.length > MAX_FRAME_TIMES) throw new Error(`一次最多取 ${MAX_FRAME_TIMES} 个关键帧。`);
      args.push('--anchor', String(as), String(ag), '--times', ...times.map(String));
    }
    const job = { id: jobId, mode, video: name, status: 'running', createdAt: new Date().toISOString(), args };
    this.jobs.set(jobId, job);
    this.log(`vod-frames start ${jobId} ${mode} ${name}`);
    (async () => {
      const r = await runCommand(this.pythonPath, args, { timeoutMs: 30 * 60 * 1000 });
      if (r.code !== 0) {
        job.status = 'error'; job.error = lastLine(r.stderr || r.stdout) || '视频取帧失败。';
        this.log(`vod-frames failed ${jobId}: ${job.error}`);
        return;
      }
      try {
        const manifest = JSON.parse(await readFile(join(outDir, 'index.json'), 'utf8'));
        const base = `jobs/${jobId}/${mode}`;
        const frames = Array.isArray(manifest.frames) ? manifest.frames : [];
        if (mode === 'overview') {
          const sheets = [...new Set(frames.map(f => f.sheet).filter(Boolean))];
          job.sheets = sheets.map(sheet => ({ name: sheet, url: `/api/vod/artifact?p=${encodeURIComponent(`${base}/${sheet}`)}` }));
        } else {
          job.moments = frames.map(f => ({ ...f, url: `/api/vod/artifact?p=${encodeURIComponent(`${base}/${f.file}`)}` }));
        }
        job.manifest = manifest; job.status = 'done'; job.finishedAt = new Date().toISOString();
        this.log(`vod-frames done ${jobId} frames=${frames.length}`);
      } catch (error) {
        job.status = 'error'; job.error = `读取帧索引失败：${error.message}`;
      }
    })();
    return { ok: true, jobId, job: this.publicJob(job) };
  }

  publicJob(job) {
    if (!job) return null;
    const { id, mode, video, status, error, sheets, moments, manifest, createdAt, finishedAt } = job;
    return { id, mode, video, status, error: error || null, sheets: sheets || null, moments: moments || null, sourceSpanMs: manifest?.source_span_ms || null, anchorMs: manifest?.anchor_ms || null, frameCount: Array.isArray(manifest?.frames) ? manifest.frames.length : 0, createdAt, finishedAt: finishedAt || null };
  }

  getJob(id) {
    const job = this.jobs.get(String(id || ''));
    return job ? { ok: true, job: this.publicJob(job) } : { ok: false, message: '找不到这个取帧任务。' };
  }
}

export { DOC_FILES, VIDEO_EXTS, MAX_UPLOAD, MAX_FRAME_TIMES };
