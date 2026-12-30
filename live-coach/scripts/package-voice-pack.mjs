#!/usr/bin/env node
/**
 * 把本机已生成的离线语音包目录打包成 .zip，供「语音设置 → 导入语音包」导入到另一台机器（或备份）。
 *
 * 用法：
 *   runtime\node.exe live-coach\scripts\package-voice-pack.mjs
 *     [--in=<dir>]       语音包目录（含 manifest.json 与 line-*.wav），默认 <项目>\live-coach-data\voice-pack
 *     [--out=<file.zip>] 输出 zip 路径，默认 <当前目录>\<voiceId>-voice-pack.zip
 *     [--name=<名称>]    可选：覆盖 manifest.json 里的显示名称（打包时写入副本，不修改原目录）
 *
 * 只做打包（ZIP 存储方式，无压缩），不上传任何文件；文件名均为 manifest.json 里登记的条目。
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createZip } from '../src/voice-zip.mjs';
import { VOICE_ID_RE, VOICE_IMPORT_MAX_BYTES, VOICE_IMPORT_MAX_LINES, normalizeVoiceText } from '../src/voice-pack.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
function arg(name, fallback = null) {
  const hit = args.find(a => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  if (hit.includes('=')) return hit.slice(hit.indexOf('=') + 1);
  const next = args[args.indexOf(hit) + 1];
  return next && !next.startsWith('--') ? next : '';
}

/** 读取并校验一个语音包目录，返回 { manifest, entries } 或抛出中文错误。 */
export function readPackForZip(dir, { name = '' } = {}) {
  const root = resolve(dir);
  const manifestPath = join(root, 'manifest.json');
  if (!existsSync(manifestPath)) throw new Error(`语音包目录里没有 manifest.json：${root}`);
  let manifest;
  try { manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch { throw new Error('manifest.json 不是合法的 JSON。'); }
  if (!manifest || typeof manifest !== 'object') throw new Error('manifest.json 内容格式不对。');
  if (manifest.schema !== 1) throw new Error('只支持 schema: 1 的语音包清单。');
  if (!VOICE_ID_RE.test(String(manifest.voiceId || ''))) throw new Error('manifest.json 的 voiceId 不合法。');
  if (manifest.complete !== true) throw new Error('语音包尚未生成完整（complete 必须为 true）。');
  if (!Array.isArray(manifest.lines) || !manifest.lines.length) throw new Error('manifest.json 里没有任何语音条目。');
  if (manifest.lines.length > VOICE_IMPORT_MAX_LINES) throw new Error(`语音包句数过多（最多 ${VOICE_IMPORT_MAX_LINES} 句）。`);
  const copy = { ...manifest };
  if (name) copy.voiceName = String(name).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!copy.voiceName) throw new Error('语音包缺少显示名称（voiceName）。');
  const entries = [];
  const seen = new Set();
  let totalBytes = 0;
  for (const line of manifest.lines) {
    const id = typeof line?.id === 'string' ? line.id : '';
    const file = typeof line?.file === 'string' ? line.file : '';
    if (!/^[0-9a-f]{40}$/.test(id) || file !== `line-${id}.wav`) throw new Error('清单里有格式错误的条目（id/file 不匹配）。');
    if (seen.has(id)) throw new Error('清单里有重复条目。');
    try { if (normalizeVoiceText(line?.text) !== line.text) throw new Error('x'); } catch { throw new Error(`清单条目的文本不规范：${file}`); }
    const path = join(root, file);
    if (basename(file) !== file || !existsSync(path)) throw new Error(`缺少音频文件：${file}`);
    const data = readFileSync(path);
    totalBytes += data.length;
    if (totalBytes > VOICE_IMPORT_MAX_BYTES) throw new Error(`语音包总大小超过上限 ${Math.round(VOICE_IMPORT_MAX_BYTES / 1048576)} MB。`);
    if (typeof line.sha256 === 'string' && line.sha256.length === 64) {
      // 打包不重新校验音频内容，导入时会在本机逐句校验 sha256 与 WAV 格式。
    }
    entries.push({ name: file, data });
    seen.add(id);
  }
  entries.unshift({ name: 'manifest.json', data: Buffer.from(JSON.stringify(copy, null, 2) + '\n', 'utf8') });
  return { manifest: copy, entries, totalBytes };
}

export function packageVoicePack(dir, outFile, options = {}) {
  const { manifest, entries, totalBytes } = readPackForZip(dir, options);
  const zip = createZip(entries);
  const target = resolve(outFile);
  if (zip.length > VOICE_IMPORT_MAX_BYTES) throw new Error(`打包后的 .zip 超过导入上限 ${Math.round(VOICE_IMPORT_MAX_BYTES / 1048576)} MB。`);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, zip);
  return { outFile: target, voiceId: manifest.voiceId, voiceName: manifest.voiceName, lineCount: manifest.lines.length, totalBytes, zipBytes: zip.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const dataDir = resolve(arg('data-dir') ?? process.env.LIVE_COACH_DATA_DIR ?? join(ROOT, '..', '..', 'live-coach-data'));
    const inDir = resolve(arg('in') ?? join(dataDir, 'voice-pack'));
    const manifestPath = join(inDir, 'manifest.json');
    if (!existsSync(manifestPath)) throw new Error(`找不到语音包清单：${manifestPath}`);
    let peek; try { peek = JSON.parse(readFileSync(manifestPath, 'utf8')); } catch { peek = null; }
    const voiceId = String(peek?.voiceId || 'voice-pack');
    const outFile = resolve(arg('out') ?? join(process.cwd(), `${voiceId}-voice-pack.zip`));
    const result = packageVoicePack(inDir, outFile, { name: String(arg('name') ?? '') });
    console.log(`[voice-pack] 已打包「${result.voiceName}」（${result.voiceId}，${result.lineCount} 句，音频 ${(result.totalBytes / 1048576).toFixed(2)} MB）→ ${result.outFile}（${(result.zipBytes / 1048576).toFixed(2)} MB）`);
    console.log('[voice-pack] 在页面右上角「语音设置 → 导入语音包（.zip）」选择该文件即可导入；不会上传到网络。');
  } catch (err) {
    console.error(`[voice-pack] 打包失败：${err?.message || err}`);
    process.exit(1);
  }
}
