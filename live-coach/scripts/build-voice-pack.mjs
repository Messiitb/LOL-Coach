#!/usr/bin/env node
/**
 * 生成 LOL Coach「御姐声线」离线语音包。
 *
 * 用法（生成时机器上需要安装并启动 VoiceStudio，且已存在克隆/参考声音档案）：
 *   runtime\node.exe live-coach\scripts\build-voice-pack.mjs
 *     [--out=<dir>]             输出目录，默认内置 yujie → <项目>\live-coach-data\voice-pack；自定义 → <data>\voices\<id>
 *     [--id=<voiceId>]          声线标识（默认 yujie 内置；自定义需 2–32 位小写字母/数字/-/_，且不能是 yujie）
 *     [--name=<显示名称>]        自定义语音的显示名称（自定义时必填，最长 40 字）
 *     [--short-name=<简称>]      页面头部显示的简称（默认取名称前 12 字）
 *     [--instruct=<气质提示词>]  覆盖合成时的 instruct（默认 female, middle-aged, low pitch）
 *     [--version=<版本>]         manifest 版本标记（默认 v1 或 custom）
 *     [--data-dir=<dir>]        数据根目录，默认 <项目>\live-coach-data
 *     [--voice=<profile-id>]    VoiceStudio 声线档案 ID，默认 3163226c（教练 · 御姐声线）
 *     [--base-url=<url>]        VoiceStudio 后端，默认 http://127.0.0.1:3900
 *     [--groups=core,skill,hp,objective,bp,events]
 *     [--force]                 忽略已存在且有效的音频，全部重新合成
 *     [--limit=N]               只生成前 N 句（调试用；不会写入完整 manifest）
 *
 * 只把 coach-voice-lines.mjs 里教练会开口的固定句子交给本机 VoiceStudio（OmniVoice）逐句合成，
 * 结果写成 WAV（line-<sha1(text)>.wav）和 manifest.json。生成完成后运行时不再需要 VoiceStudio。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COACH_VOICE_ID, COACH_VOICE_NAME, COACH_VOICE_INSTRUCT } from '../public/coach-voice.mjs';
import { voiceBankEntries, VOICE_GROUPS } from '../public/coach-voice-lines.mjs';
import { wavInfo, voiceLineId, VOICE_SAMPLE_RATE, VOICE_PACK_SCHEMA, VOICE_ID_RE } from '../src/voice-pack.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function arg(name, fallback = null) {
  const hit = args.find(a => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  if (hit.includes('=')) return hit.slice(hit.indexOf('=') + 1);
  const next = args[args.indexOf(hit) + 1];
  return next && !next.startsWith('--') ? next : '';
}
const flag = name => args.includes(`--${name}`);

const DATA_DIR = resolve(arg('data-dir') ?? process.env.LIVE_COACH_DATA_DIR ?? join(ROOT, '..', '..', 'live-coach-data'));
const VOICE_ID_ARG = String(arg('id') ?? process.env.COACH_VOICE_ID ?? COACH_VOICE_ID).trim();
if (!VOICE_ID_RE.test(VOICE_ID_ARG)) { console.error('[voice-pack] --id 不合法：需要 2–32 位小写字母、数字、- 或 _。'); process.exit(1); }
const BUILTIN = VOICE_ID_ARG === COACH_VOICE_ID;
const CUSTOM_NAME = arg('name') !== null ? String(arg('name')).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() : '';
if (!BUILTIN && !CUSTOM_NAME) { console.error('[voice-pack] 自定义语音包需要 --name=<显示名称>（例如 --id=my-coach --name=我的教练声线）。'); process.exit(1); }
const VOICE_NAME_ARG = (BUILTIN ? (CUSTOM_NAME || COACH_VOICE_NAME) : CUSTOM_NAME).slice(0, 40);
const SHORT_NAME_ARG = String(arg('short-name') ?? (BUILTIN ? '御姐教练' : VOICE_NAME_ARG.slice(0, 12))).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 12);
const INSTRUCT_ARG = String(arg('instruct') ?? (BUILTIN ? COACH_VOICE_INSTRUCT : 'female, middle-aged, low pitch'));
const VERSION_ARG = String(arg('version') ?? (BUILTIN ? 'v1' : 'custom')).slice(0, 16);
const OUT_DIR = resolve(arg('out') ?? (BUILTIN ? join(DATA_DIR, 'voice-pack') : join(DATA_DIR, 'voices', VOICE_ID_ARG)));
const BASE_URL = String(arg('base-url') ?? process.env.LIVE_COACH_VOICESTUDIO_URL ?? 'http://127.0.0.1:3900').replace(/\/+$/, '');
const VOICE_PROFILE = String(arg('voice') ?? process.env.COACH_VOICE_PROFILE ?? '3163226c');
const GROUPS = String(arg('groups') ?? VOICE_GROUPS.join(',')).split(',').map(s => s.trim()).filter(Boolean);
const FORCE = flag('force');
const LIMIT = Math.max(0, Number(arg('limit') ?? 0) || 0);

const allEntries = voiceBankEntries({ groups: GROUPS });
const entries = LIMIT > 0 ? allEntries.slice(0, LIMIT) : allEntries;
if (!entries.length) { console.error('[voice-pack] 没有可生成的句子，请检查 --groups。'); process.exit(1); }
mkdirSync(OUT_DIR, { recursive: true });

const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const validWav = buffer => {
  const info = wavInfo(buffer);
  return Boolean(info && info.sampleRate === VOICE_SAMPLE_RATE && info.channels === 1 && info.bits === 16 && buffer.length > 100);
};
function writeAtomic(path, data) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

async function probeVoiceStudio() {
  try {
    const res = await fetch(`${BASE_URL}/health`, { signal: AbortSignal.timeout(5000) });
    const data = await res.json().catch(() => null);
    return { ok: res.ok && data?.status === 'ok', data };
  } catch (err) { return { ok: false, error: String(err?.message || err) }; }
}

async function synthesize(text) {
  let lastError = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(`${BASE_URL}/v1/audio/speech`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'audio/wav' },
        body: JSON.stringify({
          model: 'omnivoice', input: text, voice: VOICE_PROFILE, instruct: INSTRUCT_ARG, response_format: 'wav',
        }),
        signal: AbortSignal.timeout(180000),
      });
      if (!res.ok) {
        const raw = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status} ${raw.slice(0, 200)}`);
      }
      const buffer = Buffer.from(await res.arrayBuffer());
      if (!validWav(buffer)) throw new Error('返回内容不是有效的 24kHz 单声道 16-bit WAV');
      return buffer;
    } catch (err) {
      lastError = err;
      if (attempt < 3) { console.log(`[voice-pack] 第 ${attempt} 次失败（${err?.message || err}），重试…`); await sleep(attempt * 1500); }
    }
  }
  throw lastError;
}

const health = await probeVoiceStudio();
if (!health.ok) {
  console.error(`[voice-pack] 无法连接本机 VoiceStudio（${BASE_URL}）：${health.error || JSON.stringify(health.data)}`);
  console.error('[voice-pack] 生成语音包时需要先启动 VoiceStudio 桌面程序；已生成的旧语音包不受影响。');
  process.exit(1);
}
console.log(`[voice-pack] VoiceStudio 已连接：${health.data?.engine || '?'} / ${health.data?.device || '?'} / ${health.data?.version || '?'}`);
console.log(`[voice-pack] 声线 ${VOICE_ID_ARG}「${VOICE_NAME_ARG}」档案 ${VOICE_PROFILE}（${INSTRUCT_ARG}）→ ${entries.length} 句 → ${OUT_DIR}`);

const lines = [];
let synthesized = 0, reused = 0, totalBytes = 0, totalDurationSec = 0;
for (let i = 0; i < entries.length; i++) {
  const { group, text } = entries[i];
  const id = voiceLineId(text);
  const file = `line-${id}.wav`;
  const path = join(OUT_DIR, file);
  let buffer = null;
  if (!FORCE && existsSync(path)) {
    try { const old = readFileSync(path); if (validWav(old)) { buffer = old; reused++; } } catch { /* 重新合成 */ }
  }
  if (!buffer) {
    const startedAt = Date.now();
    buffer = await synthesize(text);
    writeAtomic(path, buffer);
    synthesized++;
    console.log(`[voice-pack] ${String(i + 1).padStart(3)}/${entries.length} 新合成 ${((Date.now() - startedAt) / 1000).toFixed(2)}s ${(buffer.length / 1024).toFixed(1)}KB ${file}`);
  }
  const info = wavInfo(buffer);
  totalBytes += buffer.length;
  totalDurationSec += info.durationSec;
  lines.push({ id, text, file, group, bytes: buffer.length, durationSec: info.durationSec, sha256: sha256(buffer) });
}

if (LIMIT > 0) {
  console.log(`[voice-pack] --limit=${LIMIT} 调试模式：没有写入 manifest.json。`);
  process.exit(0);
}

// 清单先写临时文件再原子替换：要么旧包完整，要么新包完整。
const manifest = {
  schema: VOICE_PACK_SCHEMA,
  voiceId: VOICE_ID_ARG,
  voiceName: VOICE_NAME_ARG,
  shortName: SHORT_NAME_ARG,
  instruct: INSTRUCT_ARG,
  engine: 'voice-pack',
  format: 'wav',
  sampleRate: VOICE_SAMPLE_RATE,
  channels: 1,
  bits: 16,
  version: VERSION_ARG,
  complete: true,
  expectedCount: entries.length,
  lineCount: lines.length,
  totalBytes,
  totalDurationSec: Math.round(totalDurationSec * 100) / 100,
  generatedAt: new Date().toISOString(),
  generator: 'scripts/build-voice-pack.mjs',
  source: {
    engine: 'omnivoice',
    engineVersion: health.data?.version || null,
    backend: BASE_URL,
    profile: VOICE_PROFILE,
    instruct: INSTRUCT_ARG,
    note: `由本机 VoiceStudio 的声线档案「${VOICE_NAME_ARG}」逐句预合成。运行时只读本机音频：不需要 VoiceStudio、不联网、不实时合成。`,
  },
  lines,
};
writeAtomic(join(OUT_DIR, 'manifest.json'), Buffer.from(JSON.stringify(manifest, null, 2) + '\n', 'utf8'));

// 清掉不在当前清单里的旧音频，避免目录里残留已废弃的句子。
const keep = new Set(lines.map(l => l.file));
for (const name of readdirSync(OUT_DIR)) {
  if (/^line-[0-9a-f]{40}\.wav$/.test(name) && !keep.has(name)) {
    try { rmSync(join(OUT_DIR, name)); } catch { /* noop */ }
  }
}

console.log(`[voice-pack] 完成：${lines.length} 句（新合成 ${synthesized}，复用 ${reused}），语音 ${(totalBytes / 1048576).toFixed(2)} MB，合计 ${(totalDurationSec / 60).toFixed(2)} 分钟。`);
console.log(`[voice-pack] manifest：${join(OUT_DIR, 'manifest.json')}`);
