/* LOL Coach · 本机离线语音管理与播报（v2.18.0 修订：语音包 + 逐句管理）。
 * 内置语音「教练 · 御姐声线」（id: yujie）位于 live-coach-data/voice-pack；
 * 导入的语音包位于 live-coach-data/voices/<voiceId>/，启用状态、当前语音与逐句停用列表保存在 voices.json。
 * 每一句话都可以单独启用/停用、导入（替换或新增该句音频）与删除（从语音包 manifest 与磁盘移除该句）。
 * 运行时只读本机预合成 WAV（manifest.json + line-*.wav）：不联网、不调用任何 TTS 服务、没有运行时合成或排队。
 * 语音包缺失、不完整或损坏时只返回不可用状态与原因，文字提醒照常工作。 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import {
  COACH_VOICE, COACH_AUDITION_TEXT,
  COACH_VOICE_ID, COACH_VOICE_NAME, COACH_VOICE_INSTRUCT, COACH_VOICE_BADGE,
  isCoachVoiceId, getCoachVoiceInstruct,
} from '../public/coach-voice.mjs';
import { readZip } from './voice-zip.mjs';
import { findBundledFfmpeg } from './auto-screen.mjs';

export const VOICE_ID = COACH_VOICE_ID;
export const VOICE_NAME = COACH_VOICE_NAME;
export const VOICE_SHORT_NAME = '御姐教练';
export const VOICE_BADGE = COACH_VOICE_BADGE;
export const VOICE_ENGINE = 'voice-pack';
export const VOICE_INSTRUCT = COACH_VOICE_INSTRUCT;
export const VOICE_MAX_TEXT = 400;
export const VOICE_SAMPLE_RATE = 24000;
export const VOICE_PACK_SCHEMA = 1;
export const VOICE_PACK_LABEL = '本机离线语音包 · 御姐教练';
export const VOICE_ENGINE_LABEL = '离线语音包 · 预合成 WAV';
export const VOICE_DEFAULT_PACK_DIRNAME = 'voice-pack';
export const VOICE_REGISTRY_SCHEMA = 1;
export const VOICE_ID_RE = /^[a-z0-9][a-z0-9_-]{1,31}$/;
export const VOICE_IMPORT_MAX_BYTES = 128 * 1024 * 1024;
export const VOICE_IMPORT_MAX_LINES = 2000;
const VOICE_IMPORT_MAX_LINE_BYTES = 8 * 1024 * 1024;
const VOICE_IMPORT_MAX_TOTAL_BYTES = 128 * 1024 * 1024;
export const VOICE_LINE_AUDIO_MAX_BYTES = 32 * 1024 * 1024;
const VOICE_LINE_MAX_BYTES = 8 * 1024 * 1024;
const VOICE_LINE_MAX_SECONDS = 60;
const VOICE_LINE_ID_RE = /^[0-9a-f]{40}$/;

export { isCoachVoiceId, getCoachVoiceInstruct };

export function voiceError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/** 清理控制字符、压缩空白；空文本或超长直接拒绝。 */
export function normalizeVoiceText(text) {
  const cleaned = String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) throw voiceError('VOX_BAD_TEXT', '语音文本不能为空。');
  if (cleaned.length > VOICE_MAX_TEXT) throw voiceError('VOX_BAD_TEXT', `语音文本太长（最多 ${VOICE_MAX_TEXT} 字）。`);
  return cleaned;
}

/** 解析 RIFF/WAVE 头并估算时长；不是有效 WAV 返回 null。 */
export function wavInfo(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 44) return null;
  if (buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') return null;
  let offset = 12;
  let fmt = null;
  let dataSize = 0;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ' && body + 16 <= buffer.length) {
      fmt = {
        channels: buffer.readUInt16LE(body + 2),
        sampleRate: buffer.readUInt32LE(body + 4),
        byteRate: buffer.readUInt32LE(body + 8),
        bits: buffer.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      dataSize = Math.max(0, Math.min(size, buffer.length - body));
      if (fmt) break;
    }
    offset = body + size + (size % 2);
  }
  if (!fmt || !fmt.sampleRate || !fmt.byteRate) return null;
  const durationSec = Math.round((dataSize / fmt.byteRate) * 100) / 100;
  return { ...fmt, dataSize, durationSec };
}

/** 句子在语音包里的稳定 ID 与文件名：只由规范化后的文本决定。 */
export function voiceLineId(text) {
  return createHash('sha1').update(normalizeVoiceText(text)).digest('hex');
}
export function voiceLineFile(text) {
  return `line-${voiceLineId(text)}.wav`;
}

/** 读取并校验语音包目录（只读本地文件，不做任何网络访问）。 */
export function loadVoicePack(packDir, expectedVoiceId = VOICE_ID) {
  const dir = resolve(packDir);
  const manifestPath = join(dir, 'manifest.json');
  let manifest;
  try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); }
  catch (err) {
    const missing = err?.code === 'ENOENT';
    return { ok: false, dir, manifest: null, entries: [], byText: new Map(), error: missing ? `离线语音包还没有生成（缺少 ${manifestPath}）。请运行 scripts/build-voice-pack.mjs 生成语音包。` : `离线语音包清单读取失败（${manifestPath}）：${err?.message || err}` };
  }
  const bad = error => ({ ok: false, dir, manifest, entries: [], byText: new Map(), error });
  if (!manifest || manifest.schema !== VOICE_PACK_SCHEMA) return bad('离线语音包清单版本不兼容，请重新生成语音包。');
  if (manifest.voiceId !== expectedVoiceId) return bad(`离线语音包的声线标识不匹配（需要 ${expectedVoiceId}），请重新生成语音包。`);
  if (manifest.complete !== true) return bad('离线语音包尚未生成完整，请重新运行生成脚本。');
  if (!Array.isArray(manifest.lines) || !manifest.lines.length) return bad('离线语音包清单里没有任何语音，请重新生成语音包。');
  if (Number(manifest.expectedCount) && manifest.lines.length !== Number(manifest.expectedCount)) return bad(`离线语音包句数不完整（${manifest.lines.length}/${manifest.expectedCount}），请重新生成语音包。`);
  const entries = [];
  const byText = new Map();
  const seenIds = new Set();
  for (const line of manifest.lines) {
    const text = typeof line?.text === 'string' ? line.text : '';
    const id = typeof line?.id === 'string' ? line.id : '';
    const file = typeof line?.file === 'string' ? line.file : '';
    if (!text || !/^[0-9a-f]{40}$/.test(id) || file !== `line-${id}.wav`) return bad('离线语音包清单存在格式错误的条目，请重新生成语音包。');
    try { if (voiceLineId(text) !== id) return bad('离线语音包清单的句子与文件名不匹配，请重新生成语音包。'); }
    catch { return bad('离线语音包清单存在无效文本，请重新生成语音包。'); }
    if (byText.has(text) || seenIds.has(id)) return bad('离线语音包清单存在重复条目，请重新生成语音包。');
    const path = resolve(dir, file);
    if (path !== dir && !path.startsWith(dir + sep)) return bad('离线语音包清单路径越界，请重新生成语音包。');
    if (!existsSync(path)) return bad(`离线语音包缺少音频文件：${file}，请重新生成语音包。`);
    let buffer;
    try { buffer = readFileSync(path); } catch (err) { return bad(`离线语音包音频读取失败：${file}（${err?.message || err}）。`); }
    const info = wavInfo(buffer);
    if (!info || buffer.length < 100 || info.sampleRate !== VOICE_SAMPLE_RATE || info.channels !== 1 || info.bits !== 16) return bad(`离线语音包音频格式不对：${file}，请重新生成语音包。`);
    if (typeof line.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(line.sha256)) return bad('离线语音包清单缺少音频校验值，请重新生成语音包。');
    const actual = createHash('sha256').update(buffer).digest('hex');
    if (actual !== line.sha256) return bad(`离线语音包音频校验失败：${file}，请重新生成语音包。`);
    const entry = { text, id, file, path, bytes: buffer.length, durationSec: info.durationSec, group: typeof line.group === 'string' ? line.group : '' };
    entries.push(entry);
    byText.set(text, entry);
    seenIds.add(id);
  }
  return { ok: true, dir, manifest, entries, byText, error: '' };
}

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}
function safeFilename(name) {
  return String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 120);
}

export class VoicePackService {
  constructor(options = {}) {
    const env = options.env || process.env;
    this.packDir = resolve(String(options.packDir ?? env.LIVE_COACH_VOICE_PACK_DIR ?? join(process.cwd(), 'live-coach-data', VOICE_DEFAULT_PACK_DIRNAME)));
    this.voicesDir = resolve(String(options.voicesDir ?? join(dirname(this.packDir), 'voices')));
    this.registryFile = join(this.voicesDir, 'voices.json');
    this.enabled = options.enabled !== undefined ? Boolean(options.enabled) : env.LIVE_COACH_VOICE_PACK !== '0';
    this.log = typeof options.log === 'function' ? options.log : () => {};
    this._now = options.now || (() => Date.now());
    this._ffmpegPath = options.ffmpegPath;
    this._spawnSync = typeof options.spawnSync === 'function' ? options.spawnSync : spawnSync;
    this._stopped = false;
    this._lastSuccess = null;
    this._records = [];
    this._packs = new Map();
    this._primaryId = null;
    this._load();
  }

  _load() {
    this._records = [];
    this._packs = new Map();
    this._primaryId = null;
    if (!this.enabled) return;
    let registry = null;
    let hadRegistry = false;
    let dirty = false;
    try {
      registry = JSON.parse(readFileSync(this.registryFile, 'utf8'));
      hadRegistry = true;
    } catch (err) {
      if (err?.code !== 'ENOENT') { dirty = true; this.log(`voices registry unreadable, rebuilding: ${err?.message || err}`); }
    }
    if (registry && registry.schema === VOICE_REGISTRY_SCHEMA && Array.isArray(registry.voices)) {
      for (const item of registry.voices) {
        const id = typeof item?.id === 'string' ? item.id : '';
        if (!VOICE_ID_RE.test(id)) { dirty = true; continue; }
        if (this._records.some(r => r.id === id)) { dirty = true; continue; }
        const source = item.source === 'builtin' ? 'builtin' : 'imported';
        const rawDisabled = Array.isArray(item.disabledLines) ? item.disabledLines : [];
        if (item.disabledLines !== undefined && !Array.isArray(item.disabledLines)) dirty = true;
        const disabledLines = new Set(rawDisabled.filter(x => typeof x === 'string' && VOICE_LINE_ID_RE.test(x)));
        this._records.push({ id, source, enabled: item.enabled !== false, addedAt: typeof item.addedAt === 'string' ? item.addedAt : null, disabledLines });
      }
      if (typeof registry.primaryId === 'string' && this._records.some(r => r.id === registry.primaryId)) this._primaryId = registry.primaryId;
      if (registry.primaryId !== undefined && registry.primaryId !== null && this._primaryId !== registry.primaryId) dirty = true;
    } else if (registry) {
      dirty = true;
    }
    const builtinManifestExists = existsSync(join(this.packDir, 'manifest.json'));
    if (builtinManifestExists && !this._records.some(r => r.source === 'builtin')) {
      this._records.unshift({ id: VOICE_ID, source: 'builtin', enabled: true, addedAt: null, disabledLines: new Set() });
      dirty = true;
    }
    // 自动收录直接放进 voices/<id>/ 的有效语音包（例如用 scripts/build-voice-pack.mjs 新生成的声线）。
    let dirNames = [];
    try { dirNames = readdirSync(this.voicesDir, { withFileTypes: true }).filter(d => d.isDirectory() && !d.name.startsWith('.')).map(d => d.name); } catch { /* 还没有 voices 目录 */ }
    for (const name of dirNames) {
      if (!VOICE_ID_RE.test(name) || name === VOICE_ID) continue;
      if (this._records.some(r => r.id === name)) continue;
      const dir = join(this.voicesDir, name);
      if (!existsSync(join(dir, 'manifest.json'))) continue;
      const read = loadVoicePack(dir, name);
      if (!read.ok) { this.log(`skip voice folder voices/${name}: ${read.error}`); continue; }
      this._records.push({ id: name, source: 'imported', enabled: true, addedAt: read.manifest?.importedAt || read.manifest?.generatedAt || null, disabledLines: new Set() });
      dirty = true;
    }
    for (const rec of this._records) {
      const dir = rec.source === 'builtin' ? this.packDir : resolve(this.voicesDir, rec.id);
      const inside = rec.source === 'builtin' || (dir !== this.voicesDir && dir.startsWith(this.voicesDir + sep));
      const pack = inside ? loadVoicePack(dir, rec.id) : { ok: false, dir, manifest: null, entries: [], byText: new Map(), error: '语音包目录不合法。' };
      this._packs.set(rec.id, { rec, dir, pack });
    }
    for (const rec of this._records) {
      const pack = this._packs.get(rec.id)?.pack;
      const validIds = new Set(pack?.ok ? pack.entries.map(e => e.id) : []);
      const kept = new Set([...rec.disabledLines].filter(id => validIds.has(id)));
      if (kept.size !== rec.disabledLines.size) { rec.disabledLines = kept; dirty = true; }
    }
    if (this._primaryId && !this._packs.has(this._primaryId)) { this._primaryId = null; dirty = true; }
    if (!this._primaryId) {
      const first = this._records.find(r => r.enabled && this._packs.get(r.id)?.pack.ok) || this._records.find(r => r.enabled) || this._records[0];
      if (first) { this._primaryId = first.id; dirty = true; }
    }
    if (dirty || (!hadRegistry && this._records.length)) this._saveRegistry(true);
    const active = this._activeEntry();
    if (active) this.log(`voice-pack ready: ${active.pack.entries.length} lines, ${active.dir} (${this._records.length} voice(s))`);
    else if (this._records.length) this.log(`voice-pack unavailable: ${this._unavailableReason()}`);
  }

  _saveRegistry(silent = false) {
    try {
      mkdirSync(this.voicesDir, { recursive: true });
      const payload = {
        schema: VOICE_REGISTRY_SCHEMA,
        primaryId: this._primaryId,
        voices: this._records.map(r => ({ id: r.id, source: r.source, enabled: Boolean(r.enabled), addedAt: r.addedAt || null, disabledLines: [...(r.disabledLines || [])].sort() })),
      };
      const tmp = `${this.registryFile}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n', 'utf8');
      renameSync(tmp, this.registryFile);
      return true;
    } catch (err) {
      if (silent) { this.log(`voice registry save failed: ${err?.message || err}`); return false; }
      throw voiceError('VOX_STORAGE', `语音设置保存失败：${err?.message || err}`);
    }
  }

  _broadcastOrder() {
    const entries = [];
    const seen = new Set();
    const push = entry => {
      if (!entry || seen.has(entry.rec.id)) return;
      if (!entry.rec.enabled || !entry.pack?.ok) return;
      if (!entry.pack.entries.some(line => !this._lineDisabled(entry.rec, line.id))) return;
      seen.add(entry.rec.id);
      entries.push(entry);
    };
    if (this._primaryId) push(this._packs.get(this._primaryId));
    for (const rec of this._records) push(this._packs.get(rec.id));
    return entries;
  }

  _lineDisabled(rec, lineId) {
    return rec.disabledLines instanceof Set ? rec.disabledLines.has(lineId) : false;
  }

  _findLine(entry, lineId) {
    if (typeof lineId !== 'string' || !lineId) throw voiceError('VOX_BAD_REQUEST', '缺少句子标识。');
    const line = VOICE_LINE_ID_RE.test(lineId) ? entry.pack.entries.find(e => e.id === lineId) : null;
    if (!line) throw voiceError('VOX_LINE_NOT_FOUND', '这句话不存在，可能已被删除，请刷新后重试。');
    return line;
  }

  _activeEntry() {
    if (!this.enabled || this._stopped) return null;
    return this._broadcastOrder()[0] || null;
  }

  _voiceName(rec) {
    if (rec.source === 'builtin') return COACH_VOICE_NAME;
    const manifest = this._packs.get(rec.id)?.pack?.manifest;
    return manifest?.voiceName || rec.id;
  }

  _noVoiceError() {
    if (!this.enabled) return '离线语音包已在设置中关闭（LIVE_COACH_VOICE_PACK=0）。';
    if (this._stopped) return '离线语音包服务正在关闭。';
    if (!this._records.length) return loadVoicePack(this.packDir).error || '离线语音包不可用。';
    const enabled = this._records.filter(r => r.enabled);
    if (!enabled.length) return '所有语音都已在「语音设置」里停用；请在页面右上角「语音设置」中启用至少一个语音包。';
    for (const rec of enabled) {
      const entry = this._packs.get(rec.id);
      if (entry && !entry.pack.ok && entry.pack.error) return entry.pack.error;
    }
    const speakable = enabled.some(rec => {
      const pack = this._packs.get(rec.id)?.pack;
      return Boolean(pack?.ok && pack.entries.some(e => !this._lineDisabled(rec, e.id)));
    });
    if (!speakable) return '所有语音的句子都已在「语音设置」里停用；请展开「逐句管理」启用至少一句。';
    return '启用的语音包都不可用，请在「语音设置」里检查。';
  }

  _unavailableReason() {
    if (!this.enabled) return '离线语音包已在设置中关闭（LIVE_COACH_VOICE_PACK=0）。';
    if (this._stopped) return '离线语音包服务正在关闭。';
    return this._noVoiceError() || '离线语音包不可用。';
  }

  _available() { return Boolean(this.enabled && !this._stopped && this._activeEntry()); }

  _describe(rec, activeId) {
    const stored = this._packs.get(rec.id);
    const pack = stored?.pack;
    const manifest = pack?.manifest || null;
    const builtin = rec.source === 'builtin';
    const ready = Boolean(pack?.ok);
    const entries = pack?.entries || [];
    const enabledLineCount = entries.filter(e => !this._lineDisabled(rec, e.id)).length;
    const totalBytes = entries.reduce((sum, e) => sum + e.bytes, 0);
    const totalDurationSec = Math.round(entries.reduce((sum, e) => sum + (Number(e.durationSec) || 0), 0) * 100) / 100;
    const name = builtin ? COACH_VOICE_NAME : (manifest?.voiceName || rec.id);
    const shortName = builtin ? VOICE_SHORT_NAME : (typeof manifest?.shortName === 'string' && manifest.shortName.trim() ? manifest.shortName.trim().slice(0, 12) : name.slice(0, 12));
    const sampleText = ready ? (pack.byText.has(COACH_AUDITION_TEXT) ? COACH_AUDITION_TEXT : entries[0]?.text || '') : '';
    const error = ready ? '' : (pack?.error || '语音包不可用。');
    const state = !rec.enabled ? 'disabled' : ready ? 'ready' : 'error';
    const message = ready
      ? (rec.enabled
          ? (enabledLineCount === entries.length
              ? `已就绪（${entries.length} 句 / ${(totalBytes / 1048576).toFixed(1)} MB）。`
              : (enabledLineCount > 0 ? `已就绪（${enabledLineCount}/${entries.length} 句启用 / ${(totalBytes / 1048576).toFixed(1)} MB）。` : `已启用，但所有句子都已停用（共 ${entries.length} 句）；请展开「逐句管理」启用至少一句。`))
          : '已停用；不会参与播报，仍然可以试听。')
      : (rec.enabled ? error : '已停用。');
    return {
      id: rec.id,
      name,
      shortName,
      label: builtin ? VOICE_PACK_LABEL : `本机离线语音包 · ${name}`,
      engine: VOICE_ENGINE_LABEL,
      engineId: VOICE_ENGINE,
      sampleRate: VOICE_SAMPLE_RATE,
      source: builtin ? 'builtin' : 'imported',
      builtin,
      importedAt: rec.addedAt || null,
      enabled: rec.enabled,
      ready,
      active: Boolean(activeId) && rec.id === activeId,
      primary: rec.id === this._primaryId,
      state,
      lineCount: entries.length,
      enabledLineCount,
      disabledLineCount: entries.length - enabledLineCount,
      lines: entries.map((e, index) => ({ id: e.id, index: index + 1, text: e.text, group: e.group || '', bytes: e.bytes, durationSec: e.durationSec, enabled: !this._lineDisabled(rec, e.id) })),
      totalBytes,
      totalDurationSec,
      version: manifest?.version || null,
      generatedAt: manifest?.generatedAt || null,
      packDir: stored?.dir || null,
      error,
      message,
      sampleText,
      styleName: builtin ? COACH_VOICE.styleName : '导入语音',
      tone: builtin ? COACH_VOICE.tone : (rec.enabled ? '已启用' : '已停用'),
      summary: builtin ? COACH_VOICE.summary : `导入的本机离线语音包「${name}」，共 ${entries.length} 句预合成 WAV。`,
      badge: builtin ? COACH_VOICE_BADGE : '本机离线语音包 · 导入语音',
    };
  }

  summary() {
    const usable = Boolean(this.enabled && !this._stopped);
    const activeEntry = usable ? this._activeEntry() : null;
    const voices = this.enabled ? this._records.map(rec => this._describe(rec, activeEntry?.rec.id || null)) : [];
    const activeVoice = voices.find(v => v.active) || null;
    const base = {
      voices,
      activeId: activeEntry?.rec.id || null,
      primaryId: this._primaryId,
      voiceCount: voices.length,
      enabledCount: voices.filter(v => v.enabled).length,
      maxImportBytes: VOICE_IMPORT_MAX_BYTES,
      maxLineImportBytes: VOICE_LINE_AUDIO_MAX_BYTES,
    };
    if (activeVoice) {
      const manifest = activeEntry.pack.manifest || {};
      return {
        id: activeVoice.id,
        name: activeVoice.name,
        shortName: activeVoice.shortName,
        label: activeVoice.label,
        engine: VOICE_ENGINE_LABEL,
        engineId: VOICE_ENGINE,
        model: 'voice-pack',
        instruct: activeVoice.builtin ? VOICE_INSTRUCT : (typeof manifest.instruct === 'string' ? manifest.instruct : ''),
        speed: 1,
        available: true,
        state: 'ready',
        sampleRate: VOICE_SAMPLE_RATE,
        lineCount: activeVoice.lineCount,
        enabledLineCount: activeVoice.enabledLineCount,
        totalBytes: activeVoice.totalBytes,
        totalDurationSec: activeVoice.totalDurationSec,
        version: activeVoice.version,
        generatedAt: activeVoice.generatedAt,
        packDir: activeVoice.packDir,
        backend: 'local-pack',
        queue: 0,
        error: '',
        message: (activeVoice.enabledLineCount === activeVoice.lineCount
          ? `离线语音包已就绪（${activeVoice.lineCount} 句 / ${(activeVoice.totalBytes / 1048576).toFixed(1)} MB）；语音全部预先生成在本机，播放不依赖 VoiceStudio、不联网。`
          : `离线语音包已就绪（${activeVoice.enabledLineCount}/${activeVoice.lineCount} 句启用 / ${(activeVoice.totalBytes / 1048576).toFixed(1)} MB）；语音全部预先生成在本机，播放不依赖 VoiceStudio、不联网。`),
        loadStartedAt: null,
        lastSuccess: this._lastSuccess,
        ...base,
      };
    }
    const reason = this._unavailableReason();
    return {
      id: VOICE_ID,
      name: VOICE_NAME,
      shortName: '未启用',
      label: VOICE_PACK_LABEL,
      engine: VOICE_ENGINE_LABEL,
      engineId: VOICE_ENGINE,
      model: 'voice-pack',
      instruct: VOICE_INSTRUCT,
      speed: 1,
      available: false,
      state: 'unavailable',
      sampleRate: VOICE_SAMPLE_RATE,
      lineCount: 0,
      totalBytes: 0,
      totalDurationSec: 0,
      version: null,
      generatedAt: null,
      packDir: this.packDir,
      backend: 'local-pack',
      queue: 0,
      error: reason,
      message: reason,
      loadStartedAt: null,
      lastSuccess: this._lastSuccess,
      ...base,
    };
  }

  listState() {
    const info = this.summary();
    return {
      voices: info.voices || [],
      activeId: info.activeId || null,
      primaryId: info.primaryId || null,
      voiceCount: info.voiceCount || 0,
      enabledCount: info.enabledCount || 0,
      maxImportBytes: VOICE_IMPORT_MAX_BYTES,
      maxLineImportBytes: VOICE_LINE_AUDIO_MAX_BYTES,
    };
  }

  hasVoice(id) {
    return typeof id === 'string' && this._packs.has(id);
  }

  _entryOrThrow(id) {
    if (typeof id !== 'string' || !id) throw voiceError('VOX_BAD_REQUEST', '缺少语音标识。');
    const entry = this._packs.get(id);
    if (!entry) throw voiceError('VOX_UNKNOWN_VOICE', `未知的语音：${id}。`);
    return entry;
  }

  warm() {
    if (!this._available()) throw voiceError('VOX_UNAVAILABLE', this._unavailableReason());
    return this.summary();
  }

  say(input, options = {}) {
    const text = normalizeVoiceText(input);
    if (!this.enabled || this._stopped) throw voiceError('VOX_UNAVAILABLE', this._unavailableReason());
    const requested = typeof options?.voiceId === 'string' ? options.voiceId.trim() : '';
    let chosen = null;
    if (requested) {
      const entry = this._packs.get(requested);
      if (!entry) throw voiceError('VOX_UNKNOWN_VOICE', `未知的语音：${requested}。`);
      if (!entry.pack.ok) throw voiceError('VOX_UNAVAILABLE', entry.pack.error || '这个语音包不可用。');
      // 指定 voiceId 用于试听：即使这条语音处于「停用」状态也可以试听，但不会参与自动播报。
      if (!entry.pack.byText.has(text)) throw voiceError('VOX_NOT_IN_PACK', '离线语音包里没有收录这句话；只有语音包收录的高优先级提醒可以直接离线播放。');
      chosen = entry;
    } else {
      const candidates = this._broadcastOrder();
      if (!candidates.length) throw voiceError('VOX_UNAVAILABLE', this._unavailableReason());
      chosen = candidates.find(entry => {
        const line = entry.pack.byText.get(text);
        return Boolean(line && !this._lineDisabled(entry.rec, line.id));
      }) || null;
      if (!chosen) {
        const paused = candidates.some(entry => {
          const line = entry.pack.byText.get(text);
          return Boolean(line && this._lineDisabled(entry.rec, line.id));
        });
        if (paused) throw voiceError('VOX_NOT_IN_PACK', '离线语音包里的这句话已在「语音设置」里停用；启用后才会播报。');
        throw voiceError('VOX_NOT_IN_PACK', '离线语音包里没有收录这句话；只有语音包收录的高优先级提醒可以直接离线播放。');
      }
    }
    const entry = chosen.pack.byText.get(text);
    let buffer;
    try { buffer = readFileSync(entry.path); } catch { throw voiceError('VOX_PACK_CORRUPT', `离线语音包音频读取失败：${entry.file}，请重新生成语音包。`); }
    const info = wavInfo(buffer);
    if (!info || info.sampleRate !== VOICE_SAMPLE_RATE) throw voiceError('VOX_PACK_CORRUPT', `离线语音包音频损坏：${entry.file}，请重新生成语音包。`);
    const result = {
      buffer, cached: true, durationSec: info.durationSec, elapsedSec: 0, text,
      voiceId: chosen.rec.id,
      voiceName: this._voiceName(chosen.rec),
    };
    this._lastSuccess = { at: new Date(this._now()).toISOString(), durationSec: info.durationSec, elapsedSec: 0, bytes: buffer.length, text, voiceId: result.voiceId };
    return result;
  }

  setEnabled(id, enabled) {
    if (!this.enabled) throw voiceError('VOX_UNAVAILABLE', '离线语音包已在设置中关闭（LIVE_COACH_VOICE_PACK=0）。');
    if (typeof enabled !== 'boolean') throw voiceError('VOX_BAD_REQUEST', '缺少启用状态。');
    const { rec } = this._entryOrThrow(id);
    if (rec.enabled === enabled) return this.summary();
    rec.enabled = enabled;
    if (!enabled && this._primaryId === id) {
      const rest = this._records.filter(r => r.id !== id);
      const fallback = rest.find(r => r.enabled && this._packs.get(r.id)?.pack.ok) || rest.find(r => r.enabled) || rest[0];
      this._primaryId = fallback ? fallback.id : null;
    }
    if (enabled && !this._primaryId) this._primaryId = id;
    this._saveRegistry();
    this.log(`voice ${id} ${enabled ? 'enabled' : 'disabled'}`);
    return this.summary();
  }

  setPrimary(id) {
    if (!this.enabled) throw voiceError('VOX_UNAVAILABLE', '离线语音包已在设置中关闭（LIVE_COACH_VOICE_PACK=0）。');
    const { rec, pack } = this._entryOrThrow(id);
    if (!pack.ok) throw voiceError('VOX_UNAVAILABLE', `「${this._voiceName(rec)}」当前不可用，不能设为当前语音。`);
    if (!rec.enabled) rec.enabled = true;
    this._primaryId = id;
    this._saveRegistry();
    this.log(`voice primary: ${id}`);
    return this.summary();
  }

  /* ---------- 逐句管理：每一句话都可以单独启用/停用、导入（替换或新增音频）、删除 ---------- */
  setLineEnabled(voiceId, lineId, enabled) {
    if (!this.enabled) throw voiceError('VOX_UNAVAILABLE', '离线语音包已在设置中关闭（LIVE_COACH_VOICE_PACK=0）。');
    if (this._stopped) throw voiceError('VOX_UNAVAILABLE', '离线语音包服务正在关闭。');
    if (typeof enabled !== 'boolean') throw voiceError('VOX_BAD_REQUEST', '缺少句子的启用状态。');
    const entry = this._entryOrThrow(voiceId);
    const { rec } = entry;
    if (!entry.pack.ok) throw voiceError('VOX_UNAVAILABLE', entry.pack.error || '这个语音包不可用。');
    const line = this._findLine(entry, lineId);
    if (!(rec.disabledLines instanceof Set)) rec.disabledLines = new Set();
    const current = !rec.disabledLines.has(line.id);
    if (current === enabled) return this.summary();
    if (enabled) rec.disabledLines.delete(line.id); else rec.disabledLines.add(line.id);
    this._saveRegistry();
    this.log(`voice line ${line.id} ${enabled ? 'enabled' : 'disabled'} (${rec.id})`);
    return this.summary();
  }

  _ffmpegBinary() {
    if (this._ffmpegPath !== undefined) return this._ffmpegPath;
    try { return findBundledFfmpeg(); } catch { return null; }
  }

  _transcodeToWav(input) {
    const ffmpeg = this._ffmpegBinary();
    if (!ffmpeg) return { ok: false, message: '这句音频不是 24kHz 单声道 16-bit WAV，且本机找不到可用的音频转换工具（ffmpeg）；请上传 24kHz 单声道 16-bit 的 WAV 文件。' };
    let result;
    try {
      result = this._spawnSync(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', 'pipe:0',
        '-t', String(VOICE_LINE_MAX_SECONDS), '-ac', '1', '-ar', String(VOICE_SAMPLE_RATE), '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1',
      ], { input, maxBuffer: 24 * 1024 * 1024, timeout: 30000, windowsHide: true });
    } catch (err) {
      return { ok: false, message: `音频转换失败：${err?.message || err}` };
    }
    if (!result || result.error || result.status !== 0 || !result.stdout || !result.stdout.length) {
      const stderr = result?.stderr ? String(result.stderr).trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] : '';
      const reason = result?.error?.message || stderr || '不是可识别的音频';
      return { ok: false, message: `无法把这段音频转换成语音包格式（需要 24kHz 单声道 16-bit WAV）：${reason}` };
    }
    return { ok: true, buffer: Buffer.from(result.stdout) };
  }

  /**
   * 导入单句音频：文本与语音包里已有句子一致时替换该句音频（保留启用状态）；
   * 不存在时作为新句子加入语音包并默认启用。接受 24kHz 单声道 16-bit WAV，
   * 或其他常见音频（经本机随包 ffmpeg 转为该格式，最长 60 秒）。
   */
  importLineAudio(voiceId, text, input, options = {}) {
    if (!this.enabled) throw voiceError('VOX_UNAVAILABLE', '离线语音包已在设置中关闭（LIVE_COACH_VOICE_PACK=0）。');
    if (this._stopped) throw voiceError('VOX_UNAVAILABLE', '离线语音包服务正在关闭。');
    const entry = this._entryOrThrow(voiceId);
    const { rec, dir } = entry;
    if (!entry.pack.ok) throw voiceError('VOX_UNAVAILABLE', `「${this._voiceName(rec)}」当前不可用：${entry.pack.error || '语音包损坏。'}`);
    let cleanText;
    try { cleanText = normalizeVoiceText(text); }
    catch (err) { throw voiceError('VOX_BAD_TEXT', err?.message || '句子文本不正确。'); }
    if (!Buffer.isBuffer(input) || !input.length) throw voiceError('VOX_BAD_AUDIO', '没有收到音频文件；请选择这句话对应的音频。');
    if (input.length > VOICE_LINE_AUDIO_MAX_BYTES) throw voiceError('VOX_TOO_LARGE', `单句音频太大（最大 ${Math.round(VOICE_LINE_AUDIO_MAX_BYTES / 1048576)} MB）。`);
    const validWav = buffer => {
      const info = wavInfo(buffer);
      return Boolean(info && buffer.length >= 100 && info.sampleRate === VOICE_SAMPLE_RATE && info.channels === 1 && info.bits === 16);
    };
    let wav = input;
    let converted = false;
    if (!validWav(wav)) {
      const res = options.ffmpegPath !== undefined
        ? this._transcodeToWavWith(wav, options.ffmpegPath)
        : this._transcodeToWav(wav);
      if (!res.ok) throw voiceError('VOX_BAD_AUDIO', res.message);
      wav = res.buffer;
      converted = true;
    }
    const info = wavInfo(wav);
    if (!info || wav.length < 100 || info.sampleRate !== VOICE_SAMPLE_RATE || info.channels !== 1 || info.bits !== 16) throw voiceError('VOX_BAD_AUDIO', '音频格式不对：需要 24kHz 单声道 16-bit WAV。');
    if (wav.length > VOICE_LINE_MAX_BYTES) throw voiceError('VOX_TOO_LARGE', `单句音频太大（最大 ${Math.round(VOICE_LINE_MAX_BYTES / 1048576)} MB）。`);
    if (!(info.durationSec > 0) || info.durationSec > VOICE_LINE_MAX_SECONDS + 0.05) throw voiceError('VOX_BAD_AUDIO', `单句音频时长需在 60 秒以内（当前 ${info.durationSec} 秒）。`);
    const id = voiceLineId(cleanText);
    const file = `line-${id}.wav`;
    const nextManifest = JSON.parse(JSON.stringify(entry.pack.manifest));
    const lines = Array.isArray(nextManifest.lines) ? nextManifest.lines : [];
    const existing = lines.findIndex(l => l && l.id === id);
    const replaced = existing >= 0;
    if (!replaced && lines.length >= VOICE_IMPORT_MAX_LINES) throw voiceError('VOX_IMPORT_INVALID', `语音包句数已达上限（最多 ${VOICE_IMPORT_MAX_LINES} 句）。`);
    const entryLine = {
      id, text: cleanText, file,
      group: replaced ? (typeof lines[existing].group === 'string' && lines[existing].group ? lines[existing].group : 'imported') : 'imported',
      bytes: wav.length, durationSec: info.durationSec, sha256: sha256Hex(wav),
    };
    if (replaced) lines[existing] = { ...lines[existing], ...entryLine }; else lines.push(entryLine);
    nextManifest.lines = lines;
    nextManifest.complete = true;
    nextManifest.expectedCount = lines.length;
    nextManifest.lineCount = lines.length;
    nextManifest.totalBytes = lines.reduce((sum, l) => sum + (Number(l.bytes) || 0), 0);
    nextManifest.totalDurationSec = Math.round(lines.reduce((sum, l) => sum + (Number(l.durationSec) || 0), 0) * 100) / 100;
    const manifestPath = join(dir, 'manifest.json');
    const wavPath = join(dir, file);
    if (!wavPath.startsWith(dir + sep)) throw voiceError('VOX_STORAGE', '语音包文件路径不合法。');
    const oldManifestRaw = readFileSync(manifestPath);
    let oldWav = null;
    try { if (existsSync(wavPath)) oldWav = readFileSync(wavPath); } catch { oldWav = null; }
    const stamp = `${this._now()}-${Math.random().toString(16).slice(2, 8)}`;
    const tmpWav = join(dir, `.line-${stamp}.tmp`);
    const tmpManifest = join(dir, `.manifest-${stamp}.tmp`);
    try {
      writeFileSync(tmpWav, wav);
      writeFileSync(tmpManifest, JSON.stringify(nextManifest, null, 2) + '\n', 'utf8');
      renameSync(tmpWav, wavPath);
      renameSync(tmpManifest, manifestPath);
      const check = loadVoicePack(dir, rec.id);
      if (!check.ok) throw voiceError('VOX_STORAGE', `更新后校验失败：${check.error}`);
      entry.pack = check;
    } catch (err) {
      try { rmSync(tmpWav, { force: true }); rmSync(tmpManifest, { force: true }); } catch { /* noop */ }
      try {
        writeFileSync(manifestPath, oldManifestRaw);
        if (oldWav) writeFileSync(wavPath, oldWav); else rmSync(wavPath, { force: true });
      } catch { /* noop */ }
      try { entry.pack = loadVoicePack(dir, rec.id); } catch { /* noop */ }
      if (err?.code && String(err.code).startsWith('VOX_')) throw err;
      throw voiceError('VOX_STORAGE', `保存句子音频失败：${err?.message || err}`);
    }
    let registryChanged = false;
    if (!replaced && rec.disabledLines instanceof Set && rec.disabledLines.delete(id)) registryChanged = true;
    if (registryChanged) this._saveRegistry();
    this.log(`voice line ${replaced ? 'audio replaced' : 'imported'}: ${rec.id} ${id} (${info.durationSec}s, ${wav.length}B${converted ? ', converted' : ''})`);
    return {
      voiceId: rec.id, voiceName: this._voiceName(rec), lineId: id, text: cleanText,
      replaced, added: !replaced, converted, enabled: !this._lineDisabled(rec, id),
      bytes: wav.length, durationSec: info.durationSec, lineCount: lines.length,
    };
  }

  _transcodeToWavWith(input, ffmpegPath) {
    const saved = this._ffmpegPath;
    this._ffmpegPath = ffmpegPath;
    try { return this._transcodeToWav(input); }
    finally { this._ffmpegPath = saved; }
  }

  deleteLine(voiceId, lineId) {
    if (!this.enabled) throw voiceError('VOX_UNAVAILABLE', '离线语音包已在设置中关闭（LIVE_COACH_VOICE_PACK=0）。');
    if (this._stopped) throw voiceError('VOX_UNAVAILABLE', '离线语音包服务正在关闭。');
    const entry = this._entryOrThrow(voiceId);
    const { rec, dir, pack } = entry;
    if (!pack.ok) throw voiceError('VOX_UNAVAILABLE', `「${this._voiceName(rec)}」当前不可用：${pack.error || '语音包损坏。'}`);
    const line = this._findLine(entry, lineId);
    if (pack.entries.length <= 1) throw voiceError('VOX_BAD_REQUEST', '这是这条语音的最后一句话；如果不再需要整条语音，请直接删除语音。');
    const nextManifest = JSON.parse(JSON.stringify(pack.manifest));
    nextManifest.lines = nextManifest.lines.filter(l => l && l.id !== line.id);
    nextManifest.expectedCount = nextManifest.lines.length;
    nextManifest.lineCount = nextManifest.lines.length;
    nextManifest.totalBytes = nextManifest.lines.reduce((sum, l) => sum + (Number(l.bytes) || 0), 0);
    nextManifest.totalDurationSec = Math.round(nextManifest.lines.reduce((sum, l) => sum + (Number(l.durationSec) || 0), 0) * 100) / 100;
    const manifestPath = join(dir, 'manifest.json');
    const wavPath = join(dir, line.file);
    if (!wavPath.startsWith(dir + sep)) throw voiceError('VOX_STORAGE', '语音包文件路径不合法。');
    const oldManifestRaw = readFileSync(manifestPath);
    let oldWav = null;
    try { oldWav = readFileSync(wavPath); } catch { oldWav = null; }
    const tmpManifest = join(dir, `.manifest-${this._now()}-${Math.random().toString(16).slice(2, 8)}.tmp`);
    try {
      writeFileSync(tmpManifest, JSON.stringify(nextManifest, null, 2) + '\n', 'utf8');
      renameSync(tmpManifest, manifestPath);
      rmSync(wavPath, { force: true });
      const check = loadVoicePack(dir, rec.id);
      if (!check.ok) throw voiceError('VOX_STORAGE', `删除后校验失败：${check.error}`);
      entry.pack = check;
    } catch (err) {
      try { rmSync(tmpManifest, { force: true }); } catch { /* noop */ }
      try {
        writeFileSync(manifestPath, oldManifestRaw);
        if (oldWav) writeFileSync(wavPath, oldWav);
      } catch { /* noop */ }
      try { entry.pack = loadVoicePack(dir, rec.id); } catch { /* noop */ }
      if (err?.code && String(err.code).startsWith('VOX_')) throw err;
      throw voiceError('VOX_STORAGE', `删除句子失败：${err?.message || err}`);
    }
    if (rec.disabledLines instanceof Set) rec.disabledLines.delete(line.id);
    this._saveRegistry();
    this.log(`voice line deleted: ${rec.id} ${line.id} (${line.text.slice(0, 18)})`);
    return { voiceId: rec.id, voiceName: this._voiceName(rec), lineId: line.id, text: line.text, lineCount: entry.pack.entries.length };
  }

  importVoice(input, options = {}) {
    if (!this.enabled) throw voiceError('VOX_UNAVAILABLE', '离线语音包已在设置中关闭（LIVE_COACH_VOICE_PACK=0）。');
    if (this._stopped) throw voiceError('VOX_UNAVAILABLE', '离线语音包服务正在关闭。');
    if (!Buffer.isBuffer(input) || !input.length) throw voiceError('VOX_IMPORT_INVALID', '没有收到语音包文件。');
    if (input.length > VOICE_IMPORT_MAX_BYTES) throw voiceError('VOX_TOO_LARGE', `语音包太大（最大 ${Math.round(VOICE_IMPORT_MAX_BYTES / 1048576)} MB）。`);
    const bad = message => voiceError('VOX_IMPORT_INVALID', message);
    let files;
    try { files = readZip(input, { maxEntries: 6000, maxEntryBytes: VOICE_IMPORT_MAX_LINE_BYTES, maxTotalBytes: 256 * 1024 * 1024 }); }
    catch (err) { throw bad(err?.message || '语音包不是有效的 ZIP 文件。'); }
    const manifests = [...files.keys()].filter(n => n === 'manifest.json' || /^[^/]+\/manifest\.json$/.test(n)).sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
    if (!manifests.length) throw bad('语音包里没有找到 manifest.json；请把语音包文件夹（manifest.json 与 line-*.wav 在同一层）压缩成 .zip 后再导入。');
    const manifestName = manifests[0];
    if (manifests.some(n => n.split('/').length === manifestName.split('/').length && n !== manifestName)) throw bad('语音包里有多个 manifest.json，无法确定要导入哪一个。');
    const rootPrefix = manifestName.slice(0, manifestName.length - 'manifest.json'.length);
    let manifest;
    try { manifest = JSON.parse(files.get(manifestName).toString('utf8')); }
    catch { throw bad('语音包里的 manifest.json 不是合法的 JSON。'); }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw bad('语音包里的 manifest.json 内容格式不对。');
    const voiceId = typeof manifest.voiceId === 'string' ? manifest.voiceId.trim() : '';
    if (!VOICE_ID_RE.test(voiceId)) throw bad('语音包的声线标识（voiceId）不合法：需要 2–32 位小写字母、数字、- 或 _。');
    if (voiceId === VOICE_ID) throw bad(`声线标识 ${VOICE_ID} 是内置语音保留的，请修改 manifest.json 里的 voiceId（例如改成 my-coach-1）后再导入。`);
    if (manifest.schema !== VOICE_PACK_SCHEMA) throw bad('语音包清单版本不兼容（需要 schema: 1）。');
    if (manifest.complete !== true) throw bad('语音包尚未生成完整（manifest.json 的 complete 必须为 true）。');
    const voiceName = typeof manifest.voiceName === 'string' ? manifest.voiceName.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
    if (!voiceName) throw bad('语音包缺少语音名称（voiceName）。');
    if (voiceName.length > 40) throw bad('语音名称太长（最多 40 个字符）。');
    if (!Array.isArray(manifest.lines) || !manifest.lines.length) throw bad('语音包清单里没有任何语音。');
    if (manifest.lines.length > VOICE_IMPORT_MAX_LINES) throw bad(`语音包句数过多（最多 ${VOICE_IMPORT_MAX_LINES} 句）。`);
    if (Number(manifest.expectedCount) && manifest.lines.length !== Number(manifest.expectedCount)) throw bad(`语音包句数不完整（${manifest.lines.length}/${manifest.expectedCount}）。`);
    if (this._records.some(r => r.id === voiceId) || existsSync(join(this.voicesDir, voiceId))) {
      throw voiceError('VOX_EXISTS', `本机已经存在声线标识为 ${voiceId} 的语音；请先删除它，或修改语音包的 voiceId 后再导入。`);
    }
    const seenIds = new Set();
    const seenTexts = new Set();
    const lines = [];
    const payload = [];
    let totalBytes = 0;
    let totalDurationSec = 0;
    for (const raw of manifest.lines) {
      if (!raw || typeof raw !== 'object') throw bad('语音包清单存在格式错误的条目。');
      let text;
      try { text = normalizeVoiceText(raw.text); }
      catch { throw bad('语音包清单存在无效的语音文本。'); }
      const id = typeof raw.id === 'string' ? raw.id : '';
      const file = typeof raw.file === 'string' ? raw.file : '';
      if (!/^[0-9a-f]{40}$/.test(id) || file !== `line-${id}.wav`) throw bad('语音包清单存在格式错误的条目（id/file 不匹配）。');
      if (voiceLineId(text) !== id) throw bad(`语音包清单的句子与文件名不匹配：${file}`);
      if (seenIds.has(id) || seenTexts.has(text)) throw bad('语音包清单存在重复条目。');
      const data = files.get(rootPrefix + file);
      if (!data) throw bad(`语音包里缺少音频文件：${file}`);
      if (data.length > VOICE_IMPORT_MAX_LINE_BYTES) throw bad(`音频文件过大：${file}`);
      const info = wavInfo(data);
      if (!info || data.length < 100 || info.sampleRate !== VOICE_SAMPLE_RATE || info.channels !== 1 || info.bits !== 16) throw bad(`音频格式不对：${file}（仅支持 24kHz 单声道 16-bit WAV）。`);
      const digest = sha256Hex(data);
      if (raw.sha256 !== undefined) {
        if (typeof raw.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(raw.sha256)) throw bad('语音包清单的音频校验值格式不对。');
        if (raw.sha256 !== digest) throw bad(`音频校验失败：${file}，文件可能已损坏或被修改。`);
      }
      totalBytes += data.length;
      if (totalBytes > VOICE_IMPORT_MAX_TOTAL_BYTES) throw bad(`语音包音频总大小过大（最多 ${Math.round(VOICE_IMPORT_MAX_TOTAL_BYTES / 1048576)} MB）。`);
      totalDurationSec += info.durationSec;
      lines.push({ id, text, file, group: typeof raw.group === 'string' ? raw.group.slice(0, 40) : 'imported', bytes: data.length, durationSec: info.durationSec, sha256: digest });
      payload.push({ file, data });
      seenIds.add(id);
      seenTexts.add(text);
    }
    const nowIso = new Date(this._now()).toISOString();
    const manifestOut = {
      schema: VOICE_PACK_SCHEMA,
      voiceId,
      voiceName,
      shortName: (typeof manifest.shortName === 'string' && manifest.shortName.trim() ? manifest.shortName.trim().slice(0, 12) : voiceName.slice(0, 12)),
      engine: 'voice-pack',
      format: 'wav',
      sampleRate: VOICE_SAMPLE_RATE,
      channels: 1,
      bits: 16,
      version: typeof manifest.version === 'string' ? manifest.version.slice(0, 16) : 'v1',
      complete: true,
      expectedCount: lines.length,
      lineCount: lines.length,
      totalBytes,
      totalDurationSec: Math.round(totalDurationSec * 100) / 100,
      generatedAt: typeof manifest.generatedAt === 'string' ? manifest.generatedAt : nowIso,
      importedAt: nowIso,
      generator: typeof manifest.generator === 'string' ? manifest.generator.slice(0, 80) : 'imported-voice-pack',
      lines,
    };
    mkdirSync(this.voicesDir, { recursive: true });
    const targetDir = join(this.voicesDir, voiceId);
    const tmpDir = join(this.voicesDir, `.import-${this._now()}-${Math.random().toString(16).slice(2, 8)}`);
    try {
      mkdirSync(tmpDir);
      writeFileSync(join(tmpDir, 'manifest.json'), JSON.stringify(manifestOut, null, 2) + '\n', 'utf8');
      for (const item of payload) writeFileSync(join(tmpDir, item.file), item.data);
      const check = loadVoicePack(tmpDir, voiceId);
      if (!check.ok) throw bad(`导入校验失败：${check.error}`);
      renameSync(tmpDir, targetDir);
    } catch (err) {
      try { rmSync(tmpDir, { recursive: true, force: true }); } catch { /* noop */ }
      if (err?.code && String(err.code).startsWith('VOX_')) throw err;
      throw bad(`语音包保存失败：${err?.message || err}`);
    }
    const record = { id: voiceId, source: 'imported', enabled: true, addedAt: nowIso, importedFrom: safeFilename(options?.filename), disabledLines: new Set() };
    const previousPrimary = this._primaryId;
    this._records.push(record);
    this._packs.set(voiceId, { rec: record, dir: targetDir, pack: loadVoicePack(targetDir, voiceId) });
    this._primaryId = voiceId;
    try { this._saveRegistry(); }
    catch (err) {
      this._records = this._records.filter(r => r.id !== voiceId);
      this._packs.delete(voiceId);
      this._primaryId = previousPrimary;
      try { rmSync(targetDir, { recursive: true, force: true }); } catch { /* noop */ }
      throw err;
    }
    this.log(`voice imported: ${voiceId} (${lines.length} lines, ${(totalBytes / 1048576).toFixed(1)} MB, from ${record.importedFrom || 'zip'})`);
    return { id: voiceId, name: voiceName, lineCount: lines.length, totalBytes, totalDurationSec: manifestOut.totalDurationSec };
  }

  deleteVoice(id) {
    if (!this.enabled) throw voiceError('VOX_UNAVAILABLE', '离线语音包已在设置中关闭（LIVE_COACH_VOICE_PACK=0）。');
    const entry = this._entryOrThrow(id);
    const rec = entry.rec;
    const name = this._voiceName(rec);
    const dir = entry.dir;
    const expectedDir = rec.source === 'builtin' ? this.packDir : resolve(this.voicesDir, rec.id);
    if (resolve(dir) !== expectedDir || (rec.source !== 'builtin' && (dir === this.voicesDir || !dir.startsWith(this.voicesDir + sep)))) {
      throw voiceError('VOX_STORAGE', '语音包目录不合法，已拒绝删除。');
    }
    try { rmSync(dir, { recursive: true, force: true }); }
    catch (err) { throw voiceError('VOX_STORAGE', `删除语音文件失败：${err?.message || err}`); }
    this._packs.delete(id);
    this._records = this._records.filter(r => r.id !== id);
    if (this._primaryId === id) {
      const fallback = this._records.find(r => r.enabled && this._packs.get(r.id)?.pack.ok) || this._records.find(r => r.enabled) || this._records[0];
      this._primaryId = fallback ? fallback.id : null;
    }
    try { this._saveRegistry(); }
    catch (err) { this._load(); throw err; }
    this.log(`voice deleted: ${id} (${name})`);
    return { id, name };
  }

  shutdown() {
    this._stopped = true;
  }
}
