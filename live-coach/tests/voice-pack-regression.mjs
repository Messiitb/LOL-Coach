// 运行：runtime\node.exe live-coach\tests\voice-pack-regression.mjs
// 纯本地回归：离线语音包服务（清单校验 / 文本取 WAV / 未收录降级 / 损坏与未生成降级 / 关闭开关 / 全量固定句命中）。
// 测试只读写系统临时目录里的合成 WAV 夹具，不访问网络，不依赖 VoiceStudio。
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  VoicePackService, loadVoicePack, voiceLineId, voiceLineFile, normalizeVoiceText, wavInfo,
  VOICE_ID, VOICE_NAME, VOICE_MAX_TEXT, VOICE_SAMPLE_RATE,
} from '../src/voice-pack.mjs';
import { COACH_VOICE_EVENT_TEXTS, buildVoiceBank } from '../public/coach-voice-lines.mjs';

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error(`FAIL ${name}${detail ? '：' + detail : ''}`);
  passed++;
  console.log(`PASS ${name}`);
}
function expectCode(fn, code) {
  try { fn(); return false; } catch (err) { return err?.code === code; }
}
function makeWav(seconds = 0.05) {
  const dataSize = Math.round(VOICE_SAMPLE_RATE * 2 * seconds);
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii'); buf.writeUInt32LE(36 + dataSize, 4); buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii'); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(VOICE_SAMPLE_RATE, 24); buf.writeUInt32LE(VOICE_SAMPLE_RATE * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36, 'ascii'); buf.writeUInt32LE(dataSize, 40);
  return buf;
}
const sha256 = buf => createHash('sha256').update(buf).digest('hex');

function buildPack(dir, texts, { complete = true, tamperLine = '' } = {}) {
  mkdirSync(dir, { recursive: true });
  const lines = [];
  for (const text of texts) {
    const id = voiceLineId(text);
    const file = voiceLineFile(text);
    const wav = makeWav(0.05);
    const onDisk = Buffer.from(wav);
    if (text === tamperLine) onDisk[100] = (onDisk[100] + 1) & 0xff;
    writeFileSync(join(dir, file), onDisk);
    lines.push({ id, text, file, group: 'test', bytes: wav.length, durationSec: 0.05, sha256: sha256(wav) });
  }
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ schema: 1, voiceId: VOICE_ID, voiceName: VOICE_NAME, format: 'wav', sampleRate: VOICE_SAMPLE_RATE, channels: 1, bits: 16, version: 'v1', complete, expectedCount: texts.length, lineCount: lines.length, generatedAt: '2026-12-28T00:00:00.000Z', lines }, null, 2));
  return dir;
}

const root = mkdtempSync(join(tmpdir(), 'live-coach-voice-pack-'));
try {
  const bank = buildVoiceBank();

  // 01 全量固定句夹具（120 句）可被识别与逐句取到，且无任何运行时合成/网络依赖
  const fullDir = buildPack(join(root, 'full'), bank);
  const fullSvc = new VoicePackService({ packDir: fullDir, env: {} });
  const info = fullSvc.summary();
  check('离线语音包加载：ready / available / yujie / 120 句', info.available === true && info.state === 'ready' && info.id === 'yujie' && info.name === VOICE_NAME && info.lineCount === 120 && info.lineCount === bank.length, JSON.stringify({ a: info.available, s: info.state, n: info.lineCount }));
  check('摘要标注本机离线语音包、不依赖 VoiceStudio/网络', /离线语音包/.test(info.label) && /预合成 WAV/.test(info.engine) && info.engineId === 'voice-pack' && info.backend === 'local-pack' && /不依赖 VoiceStudio、不联网/.test(info.message) && info.error === '' && info.queue === 0);
  check('warm 返回同一摘要（无需加载模型或排队）', fullSvc.warm().lineCount === 120 && fullSvc.summary().available === true);
  let allHit = true; const missing = [];
  for (const text of bank) {
    try { const r = fullSvc.say(text); if (!r.buffer || !r.cached || r.elapsedSec !== 0 || r.text !== text || r.durationSec <= 0) allHit = false; }
    catch (err) { allHit = false; missing.push(`${text} => ${err.code}`); }
  }
  check('全部 120 句固定文案逐句命中预生成 WAV（elapsed=0，cached=true）', allHit, missing.slice(0, 3).join(' | '));
  check('事件固定句全部命中', Object.values(COACH_VOICE_EVENT_TEXTS).every(t => fullSvc.say(t).buffer.length > 100));

  // 02 文本规范化与未收录/非法文本
  const sample = bank[0];
  const r1 = fullSvc.say(sample);
  const r2 = fullSvc.say(`  ${sample}\n`);
  check('文本首尾空白/换行被规范化后仍命中同一句', r1.text === sample && r2.buffer.equals(r1.buffer) && r1.cached === true);
  check('未收录文本返回 VOX_NOT_IN_PACK，不做实时合成', expectCode(() => fullSvc.say('这句话不在离线语音包里。'), 'VOX_NOT_IN_PACK'));
  check('空文本/超长文本返回 VOX_BAD_TEXT', expectCode(() => fullSvc.say('   '), 'VOX_BAD_TEXT') && expectCode(() => fullSvc.say('字'.repeat(VOICE_MAX_TEXT + 1)), 'VOX_BAD_TEXT') && normalizeVoiceText(` a\tb `) === 'a b');
  check('say 成功后记录 lastSuccess 元信息', (() => { const s = fullSvc.say(sample); const st = fullSvc.summary().lastSuccess; return st && st.text === sample && st.elapsedSec === 0 && st.bytes === s.buffer.length && st.at.endsWith('Z'); })());

  // 03 目录缺失 / 任务未完成 / 损坏 / 开关关闭 → 只降级，不抛异常到外层
  const absentSvc = new VoicePackService({ packDir: join(root, 'absent'), env: {} });
  const absent = absentSvc.summary();
  check('未生成语音包：unavailable 并提示运行生成脚本', absent.available === false && absent.state === 'unavailable' && /离线语音包还没有生成/.test(absent.error) && /build-voice-pack\.mjs/.test(absent.message));
  check('未生成时 warm 拒绝 VOX_UNAVAILABLE，say 拒绝 VOX_UNAVAILABLE', expectCode(() => absentSvc.warm(), 'VOX_UNAVAILABLE') && expectCode(() => absentSvc.say(sample), 'VOX_UNAVAILABLE'));

  const partialDir = buildPack(join(root, 'partial'), bank.slice(0, 5), { complete: false });
  check('未标记 complete 的清单被拒绝（防止播到一半缺句）', (() => { const l = loadVoicePack(partialDir); return l.ok === false && /尚未生成完整/.test(l.error) && !new VoicePackService({ packDir: partialDir, env: {} }).summary().available; })());

  const tamperedDir = buildPack(join(root, 'tampered'), [sample, bank[1]], { tamperLine: bank[1] });
  const tampered = loadVoicePack(tamperedDir);
  check('音频字节被改动后 sha256 校验失败并给出原因', tampered.ok === false && /音频校验失败/.test(tampered.error) && new VoicePackService({ packDir: tamperedDir, env: {} }).summary().available === false);

  const wrongDir = buildPack(join(root, 'wrong'), [sample]);
  const mf = JSON.parse(JSON.stringify({ schema: 1, voiceId: 'other', complete: true, lines: [] }));
  writeFileSync(join(wrongDir, 'manifest.json'), JSON.stringify(mf));
  check('声线标识不匹配的清单被拒绝', /声线标识不匹配/.test(loadVoicePack(wrongDir).error));

  const offSvc = new VoicePackService({ packDir: fullDir, env: { LIVE_COACH_VOICE_PACK: '0' } });
  check('LIVE_COACH_VOICE_PACK=0 可关闭离线语音包（降级为不可用）', offSvc.summary().available === false && /LIVE_COACH_VOICE_PACK=0/.test(offSvc.summary().error) && expectCode(() => offSvc.say(sample), 'VOX_UNAVAILABLE'));
  const envSvc = new VoicePackService({ packDir: fullDir, env: { LIVE_COACH_VOICE_PACK_DIR: fullDir } });
  check('LIVE_COACH_VOICE_PACK_DIR 可指定语音包目录', envSvc.summary().available === true && envSvc.summary().packDir === join(fullDir).replace(/\\/g, '\\'));
  const stopped = new VoicePackService({ packDir: fullDir, env: {} });
  stopped.shutdown();
  check('shutdown 后状态变为不可用', stopped.summary().available === false && /正在关闭/.test(stopped.summary().error) && expectCode(() => stopped.say(sample), 'VOX_UNAVAILABLE'));

  check('WAV 解析器拒绝非 WAV 数据', wavInfo(Buffer.from('not a wav file at all, definitely not audio data!!')) === null && wavInfo(makeWav(0.05)).sampleRate === VOICE_SAMPLE_RATE && voiceLineId(' 升Q。 ') === voiceLineId('升Q。'));

  console.log(`SUMMARY ${passed}/${passed} voice-pack checks passed`);
} finally {
  rmSync(root, { recursive: true, force: true });
}
