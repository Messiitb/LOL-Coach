// 运行：runtime\node.exe live-coach\tests\voice-manager-regression.mjs
// 纯本地回归：多语音管理（启用/停用、设为当前、导入 ZIP、删除、持久化、自动发现、打包往返）+ ZIP 读写 + HTTP 接口端到端。
// 测试只读写系统临时目录里的合成 WAV 夹具；启动的测试服务监听 127.0.0.1 的临时端口，使用临时数据目录，不碰真实数据。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { deflateRawSync } from 'node:zlib';
import { VoicePackService, voiceLineId, wavInfo, VOICE_SAMPLE_RATE, VOICE_IMPORT_MAX_BYTES, VOICE_IMPORT_MAX_LINES, VOICE_LINE_AUDIO_MAX_BYTES, VOICE_MAX_TEXT } from '../src/voice-pack.mjs';
import { crc32, readZip, createZip } from '../src/voice-zip.mjs';
import { readPackForZip, packageVoicePack } from '../scripts/package-voice-pack.mjs';
import { COACH_AUDITION_TEXT } from '../public/coach-voice.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const COACH_DIR = resolve(HERE, '..');
const sha256 = buf => createHash('sha256').update(buf).digest('hex');

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error(`FAIL ${name}${detail ? '：' + detail : ''}`);
  passed++;
  console.log(`PASS ${name}`);
}
function expectCode(fn, code) {
  try { fn(); return false; } catch (err) { return err?.code === code; }
}
function expectThrows(fn, fragment = '') {
  try { fn(); return false; } catch (err) { return !fragment || String(err?.message || err).includes(fragment); }
}
function makeWav(seconds = 0.05, { sampleRate = VOICE_SAMPLE_RATE, channels = 1, bits = 16 } = {}) {
  const dataSize = Math.round(sampleRate * channels * (bits / 8) * seconds);
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii'); buf.writeUInt32LE(36 + dataSize, 4); buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii'); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(channels, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * channels * (bits / 8), 28);
  buf.writeUInt16LE(channels * (bits / 8), 32); buf.writeUInt16LE(bits, 34); buf.write('data', 36, 'ascii'); buf.writeUInt32LE(dataSize, 40);
  return buf;
}
function writePackFixture(dir, { voiceId = 'yujie', voiceName = '测试语音', shortName = '', texts = [], wav = null, sampleRate = VOICE_SAMPLE_RATE } = {}) {
  mkdirSync(dir, { recursive: true });
  const lines = [];
  let index = 0;
  for (const text of texts) {
    const id = voiceLineId(text);
    const file = `line-${id}.wav`;
    const data = Buffer.from(wav || makeWav(0.05, { sampleRate }));
    data[data.length - 1] = (data[data.length - 1] ^ (index + 1) ^ 0x5a) & 0xff;
    writeFileSync(join(dir, file), data);
    lines.push({ id, text, file, group: 'test', bytes: data.length, durationSec: 0.05, sha256: sha256(data) });
    index++;
  }
  const manifest = {
    schema: 1, voiceId, voiceName, shortName: shortName || voiceName.slice(0, 12), format: 'wav', sampleRate: VOICE_SAMPLE_RATE, channels: 1, bits: 16,
    version: 'v1', complete: true, expectedCount: texts.length, lineCount: lines.length, generatedAt: '2026-12-28T00:00:00.000Z', lines,
  };
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return { dir, manifest, lines };
}
function filesFromDir(dir) {
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  const files = {};
  for (const line of manifest.lines) files[line.file] = readFileSync(join(dir, line.file));
  return { manifest, files };
}
function zipFromPack(dir, { prefix = '', method = 'store', mutateManifest = null, dropFile = '', extraEntries = [] } = {}) {
  const { manifest, files } = filesFromDir(dir);
  const copy = JSON.parse(JSON.stringify(manifest));
  if (mutateManifest) mutateManifest(copy);
  const entries = [{ name: `${prefix}manifest.json`, data: Buffer.from(JSON.stringify(copy), 'utf8') }];
  for (const [name, data] of Object.entries(files)) {
    if (name === dropFile) continue;
    entries.push({ name: `${prefix}${name}`, data });
  }
  for (const extra of extraEntries) entries.push(extra);
  return method === 'deflate' ? makeDeflateZip(entries) : createZip(entries);
}
function makeDeflateZip(entries) {
  const locals = []; const centrals = []; let offset = 0;
  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(String(name), 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const comp = deflateRawSync(raw);
    const crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x0800, 6); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x0800, 8); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const root = mkdtempSync(join(tmpdir(), 'live-coach-voice-manager-'));
let child = null;
try {
  // ── 一、ZIP 读写基础 ─────────────────────────────────────────────
  {
    const payloadA = Buffer.from('hello zip 你好', 'utf8');
    const payloadB = makeWav(0.02);
    const zip = createZip([{ name: 'a.txt', data: payloadA }, { name: 'wav/line.wav', data: payloadB }]);
    const files = readZip(zip);
    check('createZip/readZip 往返（stored）', files.get('a.txt').equals(payloadA) && files.get('wav/line.wav').equals(payloadB));
    const deflated = makeDeflateZip([{ name: 'a.txt', data: payloadA }, { name: 'wav/line.wav', data: payloadB }]);
    const files2 = readZip(deflated);
    check('readZip 支持 deflate(8) 普通 ZIP', files2.get('a.txt').equals(payloadA) && files2.get('wav/line.wav').equals(payloadB));
    const tampered = Buffer.from(zip);
    tampered[30 + 'a.txt'.length] ^= 0xff;
    check('ZIP 数据被篡改时 CRC 校验失败', expectCode(() => readZip(tampered), 'VOX_BAD_ZIP'));
    check('ZIP 拒绝路径穿越条目', expectCode(() => readZip(createZip([{ name: '../evil.txt', data: payloadA }])), 'VOX_BAD_ZIP'));
    check('ZIP 拒绝重复文件名', expectCode(() => readZip(createZip([{ name: 'a.txt', data: payloadA }, { name: 'a.txt', data: payloadA }])), 'VOX_BAD_ZIP'));
    check('ZIP 拒绝非 ZIP 数据', expectCode(() => readZip(Buffer.from('definitely not a zip file at all')), 'VOX_BAD_ZIP'));
    check('ZIP 拒绝加密标记', (() => { const enc = Buffer.from(zip); const eocd = enc.length - 22; const cdOff = enc.readUInt32LE(eocd + 16); enc.writeUInt16LE(0x0001, cdOff + 8); return expectCode(() => readZip(enc), 'VOX_BAD_ZIP'); })());
    check('crc32 与标准测试向量一致', crc32(Buffer.from('123456789')) === 0xcbf43926);
    check('readZip 上限选项生效（条目数/单文件大小）', expectCode(() => readZip(zip, { maxEntries: 1 }), 'VOX_BAD_ZIP') && expectCode(() => readZip(zip, { maxEntryBytes: 4 }), 'VOX_BAD_ZIP'));
  }

  // ── 二、VoicePackService 多语音管理 ─────────────────────────────
  const rootA = join(root, 'rootA');
  const packA = join(rootA, 'voice-pack');
  writePackFixture(packA, { texts: ['内置一句', '内置二句'] });
  const makeSvc = (rootDir, options = {}) => new VoicePackService({ packDir: join(rootDir, 'voice-pack'), enabled: true, log: () => {}, ...options });
  const svc = makeSvc(rootA);
  {
    const s = svc.summary();
    check('初始只有内置 yujie 且自动就绪', s.available === true && s.state === 'ready' && s.activeId === 'yujie' && s.voiceCount === 1 && s.voices[0].builtin === true && s.voices[0].source === 'builtin');
    check('初始内置语音为当前语音并带默认名称', s.voices[0].active === true && s.voices[0].primary === true && s.voices[0].name.includes('御姐') && s.voices[0].shortName === '御姐教练');
    check('首次加载写入 voices/voices.json 注册表', existsSync(join(rootA, 'voices', 'voices.json')) && JSON.parse(readFileSync(join(rootA, 'voices', 'voices.json'), 'utf8')).primaryId === 'yujie');
    const said = svc.say('  内置一句  ');
    check('say 命中内置语音包并返回 WAV 与声线字段', said.voiceId === 'yujie' && said.cached === true && wavInfo(said.buffer)?.sampleRate === VOICE_SAMPLE_RATE && said.text === '内置一句' && said.voiceName.includes('御姐'));
    check('say 白名单外文本 → VOX_NOT_IN_PACK', expectCode(() => svc.say('这句话不在语音包里'), 'VOX_NOT_IN_PACK'));
    check('say 空文本/超长文本 → VOX_BAD_TEXT', expectCode(() => svc.say('   '), 'VOX_BAD_TEXT') && expectCode(() => svc.say('字'.repeat(401)), 'VOX_BAD_TEXT'));
    check('summary 带 sampleText（取试听文案或语音包内第一句）', s.voices[0].sampleText === (filesFromDir(packA).manifest.lines.some(l => l.text === COACH_AUDITION_TEXT) ? COACH_AUDITION_TEXT : '内置一句'));
  }

  // 导入 alpha（带一层文件夹前缀的 ZIP）
  const alphaDir = join(root, 'fixtures', 'alpha');
  writePackFixture(alphaDir, { voiceId: 'alpha', voiceName: '自定义阿尔法', texts: ['阿尔法一', '阿尔法二'] });
  const alphaZip = zipFromPack(alphaDir, { prefix: 'alpha-pack/' });
  {
    const imported = svc.importVoice(alphaZip, { filename: 'alpha-pack.zip' });
    const s = svc.summary();
    check('导入 ZIP 语音包成功并自动设为当前语音', imported.id === 'alpha' && imported.lineCount === 2 && imported.totalBytes > 0 && s.activeId === 'alpha' && s.available === true);
    const alpha = s.voices.find(v => v.id === 'alpha');
    check('导入语音的展示信息与状态正确', alpha && alpha.name === '自定义阿尔法' && alpha.source === 'imported' && alpha.builtin === false && alpha.enabled === true && alpha.ready === true && alpha.active === true && alpha.primary === true && alpha.message.includes('已就绪'));
    check('导入后注册表记录两条语音且 primaryId=alpha', (() => { const reg = JSON.parse(readFileSync(join(rootA, 'voices', 'voices.json'), 'utf8')); return reg.voices.length === 2 && reg.primaryId === 'alpha' && reg.voices.some(v => v.id === 'alpha' && v.source === 'imported'); })());
    const alphaLineFile = filesFromDir(alphaDir).manifest.lines[0].file;
    check('导入的音频文件落在 voices/alpha/ 下', existsSync(join(rootA, 'voices', 'alpha', 'manifest.json')) && existsSync(join(rootA, 'voices', 'alpha', alphaLineFile)));
    check('未指定 voiceId 时优先用当前语音 alpha', svc.say('阿尔法一').voiceId === 'alpha');
    check('当前语音没有该句时自动回退到其他启用的语音包', svc.say('内置一句').voiceId === 'yujie');
    check('显式 voiceId 可指定任意可用语音', svc.say('内置二句', { voiceId: 'yujie' }).voiceId === 'yujie' && svc.say('阿尔法二', { voiceId: 'alpha' }).voiceId === 'alpha');
    check('显式指定未知 voiceId → VOX_UNKNOWN_VOICE', expectCode(() => svc.say('内置一句', { voiceId: 'ghost' }), 'VOX_UNKNOWN_VOICE'));
  }

  // 启用 / 停用 / 回退 / 试听
  {
    const s1 = svc.setEnabled('alpha', false);
    const a1 = s1.voices.find(v => v.id === 'alpha');
    check('停用当前语音后自动回退到其他启用语音', s1.activeId === 'yujie' && a1.enabled === false && a1.state === 'disabled' && a1.active === false && a1.primary === false && s1.available === true);
    check('停用语音不参与默认播报（当前语音没有该句 → 未收录）', expectCode(() => svc.say('阿尔法一'), 'VOX_NOT_IN_PACK'));
    check('停用语音仍可显式指定 voiceId 试听', svc.say('阿尔法一', { voiceId: 'alpha' }).voiceId === 'alpha');
    const s2 = svc.setEnabled('yujie', false);
    check('全部停用时服务不可用并给出明确原因', s2.available === false && s2.state === 'unavailable' && s2.activeId === null && s2.error.includes('停用') && s2.enabledCount === 0);
    check('全部停用时 say 返回 VOX_UNAVAILABLE', expectCode(() => svc.say('内置一句'), 'VOX_UNAVAILABLE'));
    check('setEnabled 非布尔值/未知 id 被拒绝', expectCode(() => svc.setEnabled('alpha', 'yes'), 'VOX_BAD_REQUEST') && expectCode(() => svc.setEnabled('ghost', true), 'VOX_UNKNOWN_VOICE'));
    const s3 = svc.setEnabled('alpha', true);
    check('重新启用 alpha 后恢复可用并重新成为当前语音', s3.available === true && s3.primaryId === 'alpha' && s3.activeId === 'alpha' && s3.enabledCount === 1);
    svc.setEnabled('yujie', true);
    const s4 = svc.setPrimary('alpha');
    check('setPrimary 切换当前语音并持久化', s4.activeId === 'alpha' && s4.primaryId === 'alpha' && JSON.parse(readFileSync(join(rootA, 'voices', 'voices.json'), 'utf8')).primaryId === 'alpha');
    const s5 = svc.setPrimary('yujie');
    svc.setEnabled('alpha', false);
    const s6 = svc.setPrimary('alpha');
    check('对停用语音 setPrimary 会自动重新启用并设为当前', s6.activeId === 'alpha' && s6.voices.find(v => v.id === 'alpha').enabled === true && s6.primaryId === 'alpha');
    check('setPrimary 未知 id → VOX_UNKNOWN_VOICE', expectCode(() => svc.setPrimary('ghost'), 'VOX_UNKNOWN_VOICE'));
    void s5;
  }

  // 持久化：新建服务实例读取 voices.json
  {
    svc.setEnabled('yujie', false);
    svc.setPrimary('alpha');
    const reloaded = makeSvc(rootA);
    const s = reloaded.summary();
    check('重启服务后语音列表/启用状态/当前语音保留', s.voices.length === 2 && s.activeId === 'alpha' && s.primaryId === 'alpha' && s.voices.find(v => v.id === 'yujie').enabled === false && s.voices.find(v => v.id === 'alpha').enabled === true && s.available === true);
    reloaded.setEnabled('yujie', true);
  }

  // 导入校验失败用例
  {
    const betaDir = join(root, 'fixtures', 'beta');
    writePackFixture(betaDir, { voiceId: 'beta', voiceName: '贝塔', texts: ['贝塔一'] });
    check('导入非 ZIP → VOX_IMPORT_INVALID', expectCode(() => svc.importVoice(Buffer.from('not a zip')), 'VOX_IMPORT_INVALID'));
    check('导入空内容 → VOX_IMPORT_INVALID', expectCode(() => svc.importVoice(Buffer.alloc(0)), 'VOX_IMPORT_INVALID'));
    check('导入没有 manifest.json 的 ZIP → VOX_IMPORT_INVALID（提示）', expectThrows(() => svc.importVoice(createZip([{ name: 'readme.txt', data: Buffer.from('x') }])), 'manifest.json'));
    check('导入 schema 不兼容 → VOX_IMPORT_INVALID', expectCode(() => svc.importVoice(zipFromPack(betaDir, { mutateManifest: m => { m.schema = 2; } })), 'VOX_IMPORT_INVALID'));
    check('导入未完成（complete:false）→ VOX_IMPORT_INVALID', expectCode(() => svc.importVoice(zipFromPack(betaDir, { mutateManifest: m => { m.complete = false; } })), 'VOX_IMPORT_INVALID'));
    check('导入保留 id yujie → VOX_IMPORT_INVALID', expectCode(() => svc.importVoice(zipFromPack(betaDir, { mutateManifest: m => { m.voiceId = 'yujie'; } })), 'VOX_IMPORT_INVALID'));
    check('导入非法 voiceId → VOX_IMPORT_INVALID', expectCode(() => svc.importVoice(zipFromPack(betaDir, { mutateManifest: m => { m.voiceId = 'Bad ID'; } })), 'VOX_IMPORT_INVALID'));
    check('导入已存在的 voiceId alpha → VOX_EXISTS', expectCode(() => svc.importVoice(zipFromPack(betaDir, { mutateManifest: m => { m.voiceId = 'alpha'; } })), 'VOX_EXISTS'));
    check('导入缺少 voiceName → VOX_IMPORT_INVALID', expectCode(() => svc.importVoice(zipFromPack(betaDir, { mutateManifest: m => { m.voiceName = '  '; } })), 'VOX_IMPORT_INVALID'));
    check('导入空句列表 → VOX_IMPORT_INVALID', expectCode(() => svc.importVoice(zipFromPack(betaDir, { mutateManifest: m => { m.lines = []; } })), 'VOX_IMPORT_INVALID'));
    check('导入超过句数上限 → VOX_IMPORT_INVALID', (() => { const dir = join(root, 'fixtures', 'toomany'); const texts = Array.from({ length: VOICE_IMPORT_MAX_LINES + 1 }, (_, i) => `句子${i}`); writePackFixture(dir, { voiceId: 'toomany', voiceName: '过多', texts }); return expectCode(() => svc.importVoice(zipFromPack(dir)), 'VOX_IMPORT_INVALID'); })());
    check('导入音频 sha256 不符 → VOX_IMPORT_INVALID（提示校验失败）', expectThrows(() => svc.importVoice(zipFromPack(betaDir, { mutateManifest: m => { m.lines[0].sha256 = '0'.repeat(64); } })), '校验失败'));
    check('导入缺少 wav 文件 → VOX_IMPORT_INVALID（提示缺少音频）', (() => { const m = filesFromDir(betaDir).manifest; return expectThrows(() => svc.importVoice(zipFromPack(betaDir, { dropFile: m.lines[0].file })), '缺少音频文件'); })());
    check('导入文本与文件名 id 不匹配 → VOX_IMPORT_INVALID', expectCode(() => svc.importVoice(zipFromPack(betaDir, { mutateManifest: m => { m.lines[0].text = '被改过的文本'; } })), 'VOX_IMPORT_INVALID'));
    check('导入非法音频（48kHz）→ VOX_IMPORT_INVALID', (() => { const dir = join(root, 'fixtures', 'badwav'); writePackFixture(dir, { voiceId: 'badwav', voiceName: '坏音频', texts: ['坏音频一'], wav: makeWav(0.05, { sampleRate: 48000 }) }); return expectThrows(() => svc.importVoice(zipFromPack(dir)), '音频格式不对'); })());
    check('导入含路径穿越条目的 ZIP → VOX_IMPORT_INVALID', expectCode(() => svc.importVoice(createZip([{ name: 'beta/manifest.json', data: Buffer.from('{}') }, { name: '../evil.txt', data: Buffer.from('x') }])), 'VOX_IMPORT_INVALID'));
    check('导入两层嵌套目录的 ZIP 不识别 manifest → VOX_IMPORT_INVALID', (() => { const dir = join(root, 'fixtures', 'deep'); writePackFixture(dir, { voiceId: 'deep', voiceName: '深层', texts: ['深层一'] }); return expectCode(() => svc.importVoice(zipFromPack(dir, { prefix: 'a/b/' })), 'VOX_IMPORT_INVALID'); })());
    check('导入超过大小上限的缓冲区 → VOX_TOO_LARGE', expectCode(() => svc.importVoice(Buffer.alloc(VOICE_IMPORT_MAX_BYTES + 1)), 'VOX_TOO_LARGE'));
    check('以上失败导入均未留下残留目录或记录', !['beta', 'toomany', 'badwav', 'deep'].some(id => existsSync(join(rootA, 'voices', id))) && svc.summary().voices.length === 2);
  }

  // deflate 压缩 ZIP 导入 beta
  const betaPackDir = join(root, 'fixtures', 'beta');
  {
    const deflated = zipFromPack(betaPackDir, { method: 'deflate' });
    const imported = svc.importVoice(deflated, { filename: 'beta.zip' });
    const s = svc.summary();
    check('导入 deflate 压缩的 ZIP 成功', imported.id === 'beta' && s.activeId === 'beta' && s.voices.length === 3 && s.voices.find(v => v.id === 'beta').enabled === true);
    check('deflate 导入后音频可取用', svc.say('贝塔一').voiceId === 'beta' && svc.say('贝塔一').buffer.toString('ascii', 0, 4) === 'RIFF');
    check('导入的短名称/说明沿用 voiceName', s.voices.find(v => v.id === 'beta').shortName === '贝塔' && s.voices.find(v => v.id === 'beta').name === '贝塔');
  }

  // 删除
  {
    const s1 = svc.deleteVoice('beta');
    const sum1 = svc.summary();
    check('删除当前语音后回退到其他启用语音', s1.id === 'beta' && !existsSync(join(rootA, 'voices', 'beta')) && sum1.activeId === 'alpha' && sum1.voices.length === 2);
    check('删除后注册表同步移除', (() => { const reg = JSON.parse(readFileSync(join(rootA, 'voices', 'voices.json'), 'utf8')); return reg.voices.length === 2 && !reg.voices.some(v => v.id === 'beta') && reg.primaryId === 'alpha'; })());
    check('删除不存在的语音 → VOX_UNKNOWN_VOICE', expectCode(() => svc.deleteVoice('beta'), 'VOX_UNKNOWN_VOICE'));
    svc.deleteVoice('yujie');
    check('内置语音也可删除（本机文件被移除）', !existsSync(join(rootA, 'voice-pack')) && svc.summary().voices.length === 1 && svc.summary().voices[0].id === 'alpha');
    svc.deleteVoice('alpha');
    const sumEmpty = svc.summary();
    check('全部删除后服务不可用并说明缺少语音包', sumEmpty.available === false && sumEmpty.activeId === null && sumEmpty.voiceCount === 0 && sumEmpty.error.includes('离线语音包'));
    check('全部删除后 say → VOX_UNAVAILABLE', expectCode(() => svc.say('阿尔法一'), 'VOX_UNAVAILABLE'));
    check('删除后不能再用保留 id yujie 导入', expectCode(() => svc.importVoice(zipFromPack(join(root, 'fixtures', 'alpha'), { mutateManifest: m => { m.voiceId = 'yujie'; } })), 'VOX_IMPORT_INVALID'));
  }

  // 自动发现 voices/<id>/ 与损坏目录跳过
  {
    const rootC = join(root, 'rootC');
    writePackFixture(join(rootC, 'voice-pack'), { texts: ['内置一句'] });
    writePackFixture(join(rootC, 'voices', 'gamma'), { voiceId: 'gamma', voiceName: '伽马声线', texts: ['伽马一'] });
    mkdirSync(join(rootC, 'voices', 'broken'), { recursive: true });
    writeFileSync(join(rootC, 'voices', 'broken', 'manifest.json'), '{not json');
    writePackFixture(join(rootC, 'voices', 'Bad Name'), { voiceId: 'badname', voiceName: '非法目录', texts: ['非法目录一'] });
    const svcC = makeSvc(rootC);
    const sum = svcC.summary();
    check('启动时自动发现 voices/<id>/ 下的有效语音包', sum.voices.length === 2 && sum.voices.some(v => v.id === 'gamma' && v.source === 'imported' && v.enabled === true && v.name === '伽马声线') && sum.primaryId === 'yujie' && sum.activeId === 'yujie');
    check('自动发现的语音可播报与切换', svcC.say('伽马一').voiceId === 'gamma' && svcC.setPrimary('gamma').activeId === 'gamma');
    check('自动发现后注册表包含新语音', (() => { const reg = JSON.parse(readFileSync(join(rootC, 'voices', 'voices.json'), 'utf8')); return reg.voices.some(v => v.id === 'gamma') && reg.primaryId === 'gamma'; })());
    const svcC2 = makeSvc(rootC);
    check('再次启动不会重复收录，损坏/非法目录被忽略', svcC2.summary().voices.length === 2 && svcC2.summary().primaryId === 'gamma');
  }

  // 逐句管理：每一句话都可以单独启用/停用、替换/新增音频（导入）、删除（独立数据根）
  {
    const rootH = join(root, 'rootH');
    const packH = join(rootH, 'voice-pack');
    writePackFixture(packH, { texts: ['句子一', '句子二', '句子三'] });
    const svcH = makeSvc(rootH);
    const id1 = voiceLineId('句子一'), id2 = voiceLineId('句子二'), id3 = voiceLineId('句子三'), id4 = voiceLineId('新句子四');
    const s0 = svcH.summary();
    const v0 = s0.voices[0];
    check('逐句字段：summary 列出每句话的 id/序号/文本/启用状态', Array.isArray(v0.lines) && v0.lines.length === 3 && v0.lines[0].id === id1 && v0.lines[0].index === 1 && v0.lines[0].text === '句子一' && v0.lines.every(l => l.enabled === true) && v0.enabledLineCount === 3 && v0.disabledLineCount === 0 && s0.maxLineImportBytes === VOICE_LINE_AUDIO_MAX_BYTES, JSON.stringify({ lines: v0.lines, e: v0.enabledLineCount, d: v0.disabledLineCount, max: s0.maxLineImportBytes }));
    const s1 = svcH.setLineEnabled('yujie', id2, false);
    const v1 = s1.voices[0];
    check('setLineEnabled(false) 只停用指定句子并持久化', v1.enabled === true && v1.enabledLineCount === 2 && v1.disabledLineCount === 1 && v1.lines.find(l => l.id === id2).enabled === false && s1.state === 'ready' && s1.message.includes('2/3') && JSON.parse(readFileSync(join(rootH, 'voices', 'voices.json'), 'utf8')).voices[0].disabledLines.join(',') === id2, JSON.stringify({ e: v1.enabledLineCount, d: v1.disabledLineCount, msg: s1.message }));
    check('被停用的句子自动播报返回 VOX_NOT_IN_PACK（带停用原因）', (() => { try { svcH.say('句子二'); return false; } catch (e) { return e.code === 'VOX_NOT_IN_PACK' && e.message.includes('停用'); } })());
    check('未停用句子照常播放，显式 voiceId 仍可试听停用句', svcH.say('句子一').buffer.length > 44 && svcH.say('句子三').buffer.length > 44 && svcH.say('句子二', { voiceId: 'yujie' }).buffer.length > 44);
    check('setLineEnabled 幂等且校验参数（非布尔 / 未知句子 / 未知语音 / 缺 lineId）', svcH.setLineEnabled('yujie', id2, false).voices[0].disabledLineCount === 1 && expectCode(() => svcH.setLineEnabled('yujie', id2, 'no'), 'VOX_BAD_REQUEST') && expectCode(() => svcH.setLineEnabled('yujie', '0'.repeat(40), true), 'VOX_LINE_NOT_FOUND') && expectCode(() => svcH.setLineEnabled('ghost', id2, true), 'VOX_UNKNOWN_VOICE') && expectCode(() => svcH.setLineEnabled('yujie', '', true), 'VOX_BAD_REQUEST'));
    const s2 = svcH.setLineEnabled('yujie', id2, true);
    check('setLineEnabled(true) 恢复该句为启用', s2.voices[0].enabledLineCount === 3 && s2.voices[0].disabledLineCount === 0 && s2.voices[0].lines.every(l => l.enabled));
    // 全部停用 → 该语音被跳过；全部语音无启用句 → unavailable
    svcH.setLineEnabled('yujie', id1, false);
    svcH.setLineEnabled('yujie', id3, false);
    const sAllOff = svcH.setLineEnabled('yujie', id2, false);
    check('全部句子停用后该语音不参与播报：顶层 state=unavailable 且给出原因（语音本身仍启用、包可读）', sAllOff.available === false && sAllOff.state === 'unavailable' && sAllOff.activeId === null && sAllOff.error.includes('句子') && sAllOff.voices[0].enabled === true && sAllOff.voices[0].enabledLineCount === 0 && sAllOff.voices[0].disabledLineCount === 3 && sAllOff.voices[0].state === 'ready' && sAllOff.voices[0].message.includes('所有句子都已停用'), JSON.stringify({ st: sAllOff.state, act: sAllOff.activeId, en: sAllOff.enabled, err: sAllOff.error, v: sAllOff.voices[0].state }));
    check('全部句子停用时 say 返回 VOX_UNAVAILABLE，显式 voiceId 仍可试听单句', expectCode(() => svcH.say('句子一'), 'VOX_UNAVAILABLE') && svcH.say('句子一', { voiceId: 'yujie' }).buffer.length > 44);
    svcH.setLineEnabled('yujie', id1, true);
    svcH.setLineEnabled('yujie', id2, true);
    svcH.setLineEnabled('yujie', id3, true);
    check('重新启用句子后恢复 ready 且计数正确', svcH.summary().state === 'ready' && svcH.summary().available === true && svcH.summary().enabledLineCount === 3 && svcH.say('句子二').buffer.length > 44);

    // 重启持久化：停用 id2 后新建实例仍然生效
    svcH.setLineEnabled('yujie', id2, false);
    const svcH2 = makeSvc(rootH);
    check('逐句停用状态跨重启保留', svcH2.summary().voices[0].enabledLineCount === 2 && svcH2.summary().voices[0].lines.find(l => l.id === id2).enabled === false && expectCode(() => svcH2.say('句子二'), 'VOX_NOT_IN_PACK') && svcH2.say('句子一').voiceId === 'yujie');

    // 导入单句音频：替换已有句子（保留该句启用/停用状态）
    const wavNew1 = makeWav(0.1);
    const imp1 = svcH2.importLineAudio('yujie', '句子一', wavNew1);
    const manA = filesFromDir(packH).manifest;
    check('importLineAudio 替换已有句子的音频并更新清单（替换、保留启用）', imp1.replaced === true && imp1.added === false && imp1.converted === false && imp1.enabled === true && imp1.lineId === id1 && Math.abs(imp1.durationSec - 0.1) < 0.001 && imp1.bytes === wavNew1.length && imp1.lineCount === 3 && manA.lines.length === 3 && manA.lines.find(l => l.id === id1).sha256 === sha256(wavNew1) && manA.totalBytes === manA.lines.reduce((n, l) => n + l.bytes, 0) && readFileSync(join(packH, `line-${id1}.wav`)).equals(wavNew1), JSON.stringify(imp1));
    check('替换后 say 播放新音频', svcH2.say('句子一').buffer.length === wavNew1.length);
    const wavNew2 = makeWav(0.12);
    const imp2 = svcH2.importLineAudio('yujie', '句子二', wavNew2);
    check('替换停用句子的音频后该句仍保持停用', imp2.replaced === true && imp2.enabled === false && expectCode(() => svcH2.say('句子二'), 'VOX_NOT_IN_PACK') && svcH2.say('句子二', { voiceId: 'yujie' }).buffer.length === wavNew2.length);

    // 导入单句音频：新增句子（默认启用）
    const wavNew4 = makeWav(0.08);
    const imp3 = svcH2.importLineAudio('yujie', '  新句子四  ', wavNew4);
    const vAfterAdd = svcH2.summary().voices[0];
    check('importLineAudio 新增句子（默认启用）并写入清单与音频文件', imp3.added === true && imp3.replaced === false && imp3.text === '新句子四' && imp3.lineId === id4 && imp3.enabled === true && imp3.lineCount === 4 && vAfterAdd.lineCount === 4 && vAfterAdd.lines.some(l => l.id === id4 && l.text === '新句子四' && l.enabled === true && l.group === 'imported') && existsSync(join(packH, `line-${id4}.wav`)) && svcH2.say('新句子四').buffer.length === wavNew4.length && svcH2.say('  新句子四  ').voiceId === 'yujie', JSON.stringify(imp3));

    // 参数与格式校验（不依赖本机是否装有 ffmpeg）
    const beforeBad = filesFromDir(packH);
    check('importLineAudio 拒绝非法音频/错误格式/空文件（VOX_BAD_AUDIO）并给出原因', expectCode(() => svcH2.importLineAudio('yujie', '句子一', Buffer.from('not audio at all'), { ffmpegPath: null }), 'VOX_BAD_AUDIO') && expectCode(() => svcH2.importLineAudio('yujie', '句子一', makeWav(0.05, { sampleRate: 44100 }), { ffmpegPath: null }), 'VOX_BAD_AUDIO') && expectCode(() => svcH2.importLineAudio('yujie', '句子一', Buffer.alloc(0), { ffmpegPath: null }), 'VOX_BAD_AUDIO') && (() => { try { svcH2.importLineAudio('yujie', '句子一', Buffer.from('xx'), { ffmpegPath: null }); return false; } catch (e) { return e.code === 'VOX_BAD_AUDIO' && (e.message.includes('24kHz') || e.message.includes('WAV')); } })());
    check('importLineAudio 拒绝超长文本/未知语音/超大音频/超时长音频', expectCode(() => svcH2.importLineAudio('yujie', '字'.repeat(401), wavNew1), 'VOX_BAD_TEXT') && expectCode(() => svcH2.importLineAudio('ghost', '句子一', wavNew1), 'VOX_UNKNOWN_VOICE') && expectCode(() => svcH2.importLineAudio('yujie', '句子一', Buffer.alloc(VOICE_LINE_AUDIO_MAX_BYTES + 1)), 'VOX_TOO_LARGE') && expectCode(() => svcH2.importLineAudio('yujie', '句子一', makeWav(61), { ffmpegPath: null }), 'VOX_BAD_AUDIO'));
    check('导入失败时原清单与音频保持完好', (() => { const after = filesFromDir(packH); return after.manifest.lines.length === beforeBad.manifest.lines.length && after.manifest.lines.every(l => l.sha256 === beforeBad.manifest.lines.find(x => x.id === l.id).sha256) && Object.keys(beforeBad.files).every(k => beforeBad.files[k].equals(after.files[k])); })());
    // 由 ffmpeg 转码（注入假 spawnSync，不依赖真实 ffmpeg）
    {
      const rootI = join(root, 'rootI');
      writePackFixture(join(rootI, 'voice-pack'), { texts: ['句子一'] });
      let spawnArgs = null;
      const svcI = new VoicePackService({ packDir: join(rootI, 'voice-pack'), enabled: true, log: () => {}, spawnSync: (file, args, opts) => { spawnArgs = { file, args, opts }; return { status: 0, stdout: makeWav(0.07) }; } });
      const converted = svcI.importLineAudio('yujie', '句子一', Buffer.from('pretend mp3 bytes'), { ffmpegPath: 'D:\\fake\\ffmpeg.exe' });
      check('非标准音频经 ffmpeg 转成 24kHz 单声道 16-bit WAV 后替换成功', converted.replaced === true && converted.converted === true && Math.abs(converted.durationSec - 0.07) < 0.001 && spawnArgs && spawnArgs.file === 'D:\\fake\\ffmpeg.exe' && spawnArgs.args.includes('24000') && spawnArgs.args.includes('pcm_s16le') && spawnArgs.args.includes('pipe:0') && spawnArgs.opts.input.equals(Buffer.from('pretend mp3 bytes')) && spawnArgs.opts.windowsHide === true, JSON.stringify({ c: converted, file: spawnArgs?.file }));
      const svcIFail = new VoicePackService({ packDir: join(rootI, 'voice-pack'), enabled: true, log: () => {}, spawnSync: () => ({ status: 1, stderr: 'Invalid data found when processing input' }) });
      check('ffmpeg 转码失败时拒绝导入（VOX_BAD_AUDIO 且带原因）', (() => { try { svcIFail.importLineAudio('yujie', '句子一', Buffer.from('broken audio'), { ffmpegPath: 'D:\\fake\\ffmpeg.exe' }); return false; } catch (e) { return e.code === 'VOX_BAD_AUDIO' && e.message.includes('Invalid data found'); } })());
    }

    // 删除单句
    const imp4 = svcH2.importLineAudio('yujie', '新句子五', makeWav(0.06));
    check('再次导入新句子成功（用于删除测试）', imp4.added === true && imp4.lineCount === 5 && svcH2.summary().voices[0].disabledLineCount === 1);
    const del2 = svcH2.deleteLine('yujie', id2);
    const regH = JSON.parse(readFileSync(join(rootH, 'voices', 'voices.json'), 'utf8'));
    const manAfterDel = filesFromDir(packH).manifest;
    check('deleteLine 删除指定句子、移除音频文件、清理停用记录并重算清单', del2.lineId === id2 && del2.text === '句子二' && del2.lineCount === 4 && !svcH2.summary().voices[0].lines.some(l => l.id === id2) && !existsSync(join(packH, `line-${id2}.wav`)) && manAfterDel.lines.length === 4 && manAfterDel.expectedCount === 4 && manAfterDel.totalBytes === manAfterDel.lines.reduce((n, l) => n + l.bytes, 0) && !regH.voices[0].disabledLines.includes(id2) && expectCode(() => svcH2.say('句子二'), 'VOX_NOT_IN_PACK') && expectCode(() => svcH2.deleteLine('yujie', id2), 'VOX_LINE_NOT_FOUND') && expectCode(() => svcH2.deleteLine('yujie', ''), 'VOX_BAD_REQUEST'), JSON.stringify(del2));
    check('deleteLine 删除后重启仍保持（4 句）', makeSvc(rootH).summary().voices[0].lineCount === 4 && makeSvc(rootH).summary().voices[0].lines.every(l => l.id !== id2));
    // 删除到只剩一句：最后一句不可删除
    svcH2.deleteLine('yujie', id3);
    svcH2.deleteLine('yujie', id4);
    svcH2.deleteLine('yujie', voiceLineId('新句子五'));
    check('删除到只剩最后一句时拒绝删除（VOX_BAD_REQUEST）', svcH2.summary().voices[0].lineCount === 1 && (() => { try { svcH2.deleteLine('yujie', id1); return false; } catch (e) { return e.code === 'VOX_BAD_REQUEST' && e.message.includes('最后一句'); } })() && existsSync(join(packH, `line-${id1}.wav`)) && svcH2.say('句子一').buffer.length > 44);
  }

  // 打包往返（package-voice-pack）
  {
    const deltaDir = join(root, 'fixtures', 'delta');
    writePackFixture(deltaDir, { voiceId: 'delta', voiceName: '德尔塔', shortName: '小塔', texts: ['德尔塔一', '德尔塔二'] });
    const outZip = join(root, 'out', 'delta-pack.zip');
    const packed = packageVoicePack(deltaDir, outZip);
    check('packageVoicePack 打出的 ZIP 可被 readZip 读取并含 manifest 与全部 WAV', existsSync(outZip) && packed.lineCount === 2 && packed.zipBytes > 0 && (() => { const files = readZip(readFileSync(outZip)); return files.has('manifest.json') && files.size === 3 && JSON.parse(files.get('manifest.json').toString('utf8')).voiceId === 'delta'; })());
    const rootE = join(root, 'rootE');
    writePackFixture(join(rootE, 'voice-pack'), { texts: ['内置一句'] });
    const svcE = makeSvc(rootE);
    const res = svcE.importVoice(readFileSync(outZip), { filename: 'delta-pack.zip' });
    const s = svcE.summary();
    check('打包产物可被另一实例导入并成为当前语音', res.id === 'delta' && s.activeId === 'delta' && s.voices.find(v => v.id === 'delta').shortName === '小塔' && svcE.say('德尔塔二').voiceId === 'delta');
    check('readPackForZip 对缺失清单给出错误，正常目录可读', expectThrows(() => readPackForZip(join(root, 'no-such-dir')), 'manifest.json') && readPackForZip(deltaDir).manifest.voiceId === 'delta');
    check('packageVoicePack 拒绝不存在目录', expectThrows(() => packageVoicePack(join(root, 'nope'), join(root, 'x.zip')), 'manifest.json'));
    check('listState 返回管理界面需要的字段', (() => { const st = svcE.listState(); return Array.isArray(st.voices) && st.voices.length === 2 && st.activeId === 'delta' && st.primaryId === 'delta' && st.voiceCount === 2 && st.enabledCount === 2 && st.maxImportBytes === VOICE_IMPORT_MAX_BYTES; })());
  }

  // 关闭开关与 shutdown
  {
    const rootF = join(root, 'rootF');
    writePackFixture(join(rootF, 'voice-pack'), { texts: ['内置一句'] });
    const off = new VoicePackService({ packDir: join(rootF, 'voice-pack'), enabled: false, log: () => {} });
    check('enabled:false 时服务不可用且无语音列表', off.summary().available === false && off.summary().voices.length === 0 && expectCode(() => off.say('内置一句'), 'VOX_UNAVAILABLE'));
    const svcG = makeSvc(rootF);
    check('shutdown 后不可用并返回关闭原因', svcG.shutdown() === undefined && svcG.summary().available === false && svcG.summary().error.includes('正在关闭') && expectCode(() => svcG.say('内置一句'), 'VOX_UNAVAILABLE'));
  }

  // 静态检查：界面/样式/接口路由
  {
    const indexHtml = readFileSync(join(COACH_DIR, 'public', 'index.html'), 'utf8');
    const appJs = readFileSync(join(COACH_DIR, 'public', 'app.mjs'), 'utf8');
    const css = readFileSync(join(COACH_DIR, 'public', 'styles.css'), 'utf8');
    const serverJs = readFileSync(join(COACH_DIR, 'server.mjs'), 'utf8');
    check('页面包含语音设置弹窗与导入入口（语音包 + 单句音频）', indexHtml.includes('语音设置 · 管理你的语音') && indexHtml.includes('id="voiceImportInput"') && indexHtml.includes('accept=".zip,application/zip"') && indexHtml.includes('id="voiceLabList"') && indexHtml.includes('id="voiceLineAudioInput"') && indexHtml.includes('逐句管理'));
    check('前端包含启用/停用、设为当前、删除确认、导入逻辑', ['/api/voices/toggle', '/api/voices/primary', '/api/voices/delete', '/api/voices/import', 'data-voice-toggle', 'data-voice-delete-confirm', 'importVoiceFile'].every(s => appJs.includes(s)));
    check('前端包含逐句管理（展开、单句启用/停用、试听、导入音频、删除确认、添加新句子）', ['/api/voices/line/toggle', '/api/voices/line/delete', '/api/voices/line/import', 'data-voice-lines-toggle', 'data-voice-line-toggle', 'data-voice-line-audition', 'data-voice-line-import', 'data-voice-line-delete-confirm', 'data-voice-line-add', 'importVoiceLineFile', 'auditionVoiceLine'].every(s => appJs.includes(s)));
    check('样式包含语音卡片、状态徽标与逐句管理样式', ['.voice-lab-card', '.voice-badge', '.voice-import-row', '.voice-lab-empty', '.voice-lab-warn', '.voice-lines-toggle', '.voice-line-list', '.voice-line-actions', '.voice-line-add'].every(s => css.includes(s)));
    check('服务端包含语音管理路由（含逐句接口）与大小限制', ['/api/voices', '/api/voices/toggle', '/api/voices/primary', '/api/voices/import', '/api/voices/delete', '/api/voices/line/toggle', '/api/voices/line/import', '/api/voices/line/delete', '/api/voice/say', 'VOICE_IMPORT_MAX_BYTES', 'VOICE_LINE_AUDIO_MAX_BYTES', 'voxVoice.importVoice', 'voxVoice.deleteVoice', 'voxVoice.setLineEnabled', 'voxVoice.importLineAudio', 'voxVoice.deleteLine'].every(s => serverJs.includes(s)));
    check('前端句子文本上限与后端 VOICE_MAX_TEXT 一致（最长 400 字）', appJs.includes(`maxlength="${VOICE_MAX_TEXT}"`) && appJs.includes(`text.length > ${VOICE_MAX_TEXT}`) && appJs.includes(`句子文本最长 ${VOICE_MAX_TEXT} 字`));
  }

  // ── 三、HTTP 端到端（临时端口 + 临时数据目录） ─────────────────
  {
    const httpData = join(root, 'http-data');
    writePackFixture(join(httpData, 'voice-pack'), { texts: ['内置一句', '内置二句'] });
    const port = 18100 + (process.pid % 300);
    const base = `http://127.0.0.1:${port}`;
    let stderr = '';
    child = spawn(process.execPath, [join(COACH_DIR, 'server.mjs'), '--port', String(port), '--data-dir', httpData], {
      cwd: COACH_DIR,
      env: { ...process.env, LIVE_COACH_NO_OPEN: '1', LIVE_COACH_VOICE_PACK_DIR: join(httpData, 'voice-pack'), LIVE_COACH_TICK_MS: '500' },
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    child.stderr.on('data', chunk => { stderr += String(chunk); });
    let healthy = false;
    for (let i = 0; i < 80; i++) {
      try { const r = await fetch(`${base}/api/health`); if (r.ok) { healthy = true; break; } } catch { /* 等待启动 */ }
      await new Promise(r => setTimeout(r, 250));
    }
    check('测试服务启动成功（/api/health）', healthy, stderr.slice(-300));
    const jsonPost = (path, body, extra = {}) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1', ...extra }, body: JSON.stringify(body) });
    const getJson = async path => (await fetch(`${base}${path}`)).json();

    const list0 = await getJson('/api/voices');
    check('GET /api/voices 返回语音列表与内置语音', list0.ok === true && list0.voice.activeId === 'yujie' && Array.isArray(list0.voices) && list0.voices.length === 1 && list0.voices[0].id === 'yujie' && list0.enabledCount === 1);
    const status0 = await getJson('/api/voice/status');
    check('GET /api/voice/status 兼容旧字段并带 voices 列表', status0.ok === true && status0.voice.available === true && status0.voice.state === 'ready' && status0.voice.activeId === 'yujie' && Array.isArray(status0.voice.voices));

    const epsDir = join(root, 'fixtures', 'eps');
    writePackFixture(epsDir, { voiceId: 'eps', voiceName: '艾普西隆', texts: ['艾普西隆一'] });
    const epsZip = zipFromPack(epsDir);
    const noAuth = await fetch(`${base}/api/voices/import`, { method: 'POST', headers: { 'content-type': 'application/zip' }, body: epsZip });
    check('语音管理接口要求 x-live-coach 标记', noAuth.status === 403);
    const impRes = await fetch(`${base}/api/voices/import`, { method: 'POST', headers: { 'content-type': 'application/zip', 'x-live-coach': '1', 'x-voice-filename': encodeURIComponent('艾普西隆.zip') }, body: epsZip });
    const imp = await impRes.json();
    check('POST /api/voices/import 导入成功并返回新语音列表', impRes.status === 200 && imp.ok === true && imp.imported.id === 'eps' && imp.voice.activeId === 'eps' && imp.voices.length === 2 && imp.enabledCount === 2);
    const badImp = await fetch(`${base}/api/voices/import`, { method: 'POST', headers: { 'content-type': 'application/zip', 'x-live-coach': '1' }, body: Buffer.from('broken') });
    const badImpJson = await badImp.json();
    check('POST /api/voices/import 非法文件返回 400 + VOX_IMPORT_INVALID', badImp.status === 400 && badImpJson.ok === false && badImpJson.code === 'VOX_IMPORT_INVALID' && typeof badImpJson.message === 'string');

    const sayOk = await fetch(`${base}/api/voice/say`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify({ text: '艾普西隆一' }) });
    const sayBuf = Buffer.from(await sayOk.arrayBuffer());
    check('POST /api/voice/say 默认使用当前语音并返回 WAV', sayOk.status === 200 && sayOk.headers.get('content-type')?.includes('audio/wav') && sayBuf.toString('ascii', 0, 4) === 'RIFF' && decodeURIComponent(sayOk.headers.get('x-voice-id') || '') === 'eps');
    const sayFallback = await fetch(`${base}/api/voice/say`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify({ text: '内置一句', voiceId: 'yujie' }) });
    check('POST /api/voice/say 显式 voiceId 可指定语音并带响应头', sayFallback.status === 200 && decodeURIComponent(sayFallback.headers.get('x-voice-id') || '') === 'yujie' && (sayFallback.headers.get('x-voice-name') || '').length > 0);
    const sayMissing = await fetch(`${base}/api/voice/say`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify({ text: '不在语音包里的句子' }) });
    check('POST /api/voice/say 未收录句子返回 404 + VOX_NOT_IN_PACK', sayMissing.status === 404 && (await sayMissing.json()).code === 'VOX_NOT_IN_PACK');
    const sayUnknown = await fetch(`${base}/api/voice/say`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify({ text: '艾普西隆一', voiceId: 'ghost' }) });
    check('POST /api/voice/say 未知 voiceId 返回 400 + VOX_UNKNOWN_VOICE', sayUnknown.status === 400 && (await sayUnknown.json()).code === 'VOX_UNKNOWN_VOICE');

    const tg = await (await jsonPost('/api/voices/toggle', { id: 'eps', enabled: false })).json();
    check('POST /api/voices/toggle 停用当前语音后回退到 yujie', tg.ok === true && tg.voice.activeId === 'yujie' && tg.voices.find(v => v.id === 'eps').enabled === false);
    const sayDisabled = await fetch(`${base}/api/voice/say`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify({ text: '艾普西隆一', voiceId: 'eps' }) });
    check('停用语音仍可通过 voiceId 试听（HTTP）', sayDisabled.status === 200);
    const pr = await (await jsonPost('/api/voices/primary', { id: 'eps' })).json();
    check('POST /api/voices/primary 将停用语音重新启用并设为当前', pr.ok === true && pr.voice.activeId === 'eps' && pr.voices.find(v => v.id === 'eps').enabled === true);
    const del = await (await jsonPost('/api/voices/delete', { id: 'eps' })).json();
    check('POST /api/voices/delete 删除语音并回退当前语音', del.ok === true && del.deleted.id === 'eps' && del.voice.activeId === 'yujie' && del.voices.length === 1 && !existsSync(join(httpData, 'voices', 'eps')));
    const delAgain = await jsonPost('/api/voices/delete', { id: 'eps' });
    check('POST /api/voices/delete 删除未知语音返回 400 + VOX_UNKNOWN_VOICE', delAgain.status === 400 && (await delAgain.json()).code === 'VOX_UNKNOWN_VOICE');
    const tgBad = await jsonPost('/api/voices/toggle', { id: 'eps', enabled: 'no' });
    check('POST /api/voices/toggle 非法参数返回 400 + VOX_BAD_REQUEST', tgBad.status === 400 && (await tgBad.json()).code === 'VOX_BAD_REQUEST');
    // ── 逐句管理 HTTP 端到端（内置 yujie：内置一句 / 内置二句） ──
    const yId1 = voiceLineId('内置一句'), yId2 = voiceLineId('内置二句'), yId3 = voiceLineId('新加的一句');
    const lineUnauth = await fetch(`${base}/api/voices/line/toggle`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ voiceId: 'yujie', lineId: yId2, enabled: false }) });
    check('逐句接口要求 x-live-coach 标记', lineUnauth.status === 403);
    const ltOff = await jsonPost('/api/voices/line/toggle', { voiceId: 'yujie', lineId: yId2, enabled: false });
    const ltOffJson = await ltOff.json();
    check('POST /api/voices/line/toggle 停用单句并返回逐句状态', ltOff.status === 200 && ltOffJson.ok === true && ltOffJson.voices.find(v => v.id === 'yujie').enabledLineCount === 1 && ltOffJson.voices.find(v => v.id === 'yujie').lines.find(l => l.id === yId2).enabled === false && ltOffJson.voice.enabledLineCount === 1, JSON.stringify(ltOffJson).slice(0, 300));
    const sayLineOff = await fetch(`${base}/api/voice/say`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify({ text: '内置二句' }) });
    const sayLineOffJson = await sayLineOff.json();
    check('停用的句子自动播报返回 404 + VOX_NOT_IN_PACK（带停用原因）', sayLineOff.status === 404 && sayLineOffJson.code === 'VOX_NOT_IN_PACK' && sayLineOffJson.message.includes('停用'));
    const sayLineOffExplicit = await fetch(`${base}/api/voice/say`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify({ text: '内置二句', voiceId: 'yujie' }) });
    check('停用句子显式 voiceId 仍可试听（HTTP）', sayLineOffExplicit.status === 200);
    const sayLineOn = await fetch(`${base}/api/voice/say`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify({ text: '内置一句' }) });
    check('未停用句子自动播报成功（HTTP）', sayLineOn.status === 200);
    const regLine = JSON.parse(readFileSync(join(httpData, 'voices', 'voices.json'), 'utf8'));
    check('逐句停用状态已写入注册表 voices.json', regLine.voices.find(v => v.id === 'yujie').disabledLines.includes(yId2));
    const ltOn = await (await jsonPost('/api/voices/line/toggle', { voiceId: 'yujie', lineId: yId2, enabled: true })).json();
    check('POST /api/voices/line/toggle 重新启用句子', ltOn.ok === true && ltOn.voices.find(v => v.id === 'yujie').enabledLineCount === 2 && ltOn.voice.enabledLineCount === 2);
    const ltMissing = await jsonPost('/api/voices/line/toggle', { voiceId: 'yujie', lineId: '0'.repeat(40), enabled: false });
    check('逐句 toggle 未知句子返回 404 + VOX_LINE_NOT_FOUND', ltMissing.status === 404 && (await ltMissing.json()).code === 'VOX_LINE_NOT_FOUND');
    const ltBad = await jsonPost('/api/voices/line/toggle', { voiceId: 'yujie', lineId: yId2, enabled: 'yes' });
    check('逐句 toggle 非布尔 enabled 返回 400 + VOX_BAD_REQUEST', ltBad.status === 400 && (await ltBad.json()).code === 'VOX_BAD_REQUEST');
    const newLineWav = makeWav(0.09);
    const lineImpRes = await fetch(`${base}/api/voices/line/import`, { method: 'POST', headers: { 'content-type': 'audio/wav', 'x-live-coach': '1', 'x-voice-id': 'yujie', 'x-voice-line-text': encodeURIComponent('内置一句'), 'x-voice-line-filename': encodeURIComponent('新的一内置.wav') }, body: newLineWav });
    const lineImp = await lineImpRes.json();
    check('POST /api/voices/line/import 替换已有句子的音频', lineImpRes.status === 200 && lineImp.ok === true && lineImp.imported.replaced === true && lineImp.imported.added === false && lineImp.imported.lineId === yId1 && Math.abs(lineImp.imported.durationSec - 0.09) < 0.001 && lineImp.voices.find(v => v.id === 'yujie').lineCount === 2, JSON.stringify(lineImp).slice(0, 300));
    const sayReplaced = await fetch(`${base}/api/voice/say`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify({ text: '内置一句' }) });
    const sayReplacedBuf = Buffer.from(await sayReplaced.arrayBuffer());
    check('替换后的句子 say 返回新音频长度（HTTP）', sayReplaced.status === 200 && sayReplacedBuf.length === newLineWav.length);
    const addLineWav = makeWav(0.06);
    const lineAddRes = await fetch(`${base}/api/voices/line/import`, { method: 'POST', headers: { 'content-type': 'audio/wav', 'x-live-coach': '1', 'x-voice-id': 'yujie', 'x-voice-line-text': encodeURIComponent('新加的一句') }, body: addLineWav });
    const lineAdd = await lineAddRes.json();
    check('POST /api/voices/line/import 新增句子并默认启用', lineAddRes.status === 200 && lineAdd.ok === true && lineAdd.imported.added === true && lineAdd.imported.lineId === yId3 && lineAdd.imported.enabled === true && lineAdd.voices.find(v => v.id === 'yujie').lineCount === 3 && lineAdd.voices.find(v => v.id === 'yujie').enabledLineCount === 3, JSON.stringify(lineAdd).slice(0, 300));
    const sayAdded = await fetch(`${base}/api/voice/say`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify({ text: '新加的一句' }) });
    check('新增的句子可被自动播报（HTTP）', sayAdded.status === 200 && Buffer.from(await sayAdded.arrayBuffer()).length === addLineWav.length);
    const lineImpBad = await fetch(`${base}/api/voices/line/import`, { method: 'POST', headers: { 'content-type': 'audio/wav', 'x-live-coach': '1', 'x-voice-id': 'yujie', 'x-voice-line-text': encodeURIComponent('内置一句') }, body: Buffer.from('definitely not an audio file') });
    const lineImpBadJson = await lineImpBad.json();
    check('POST /api/voices/line/import 非法音频返回 400 + VOX_BAD_AUDIO', lineImpBad.status === 400 && lineImpBadJson.ok === false && lineImpBadJson.code === 'VOX_BAD_AUDIO' && typeof lineImpBadJson.message === 'string', JSON.stringify(lineImpBadJson).slice(0, 300));
    const lineImpNoText = await fetch(`${base}/api/voices/line/import`, { method: 'POST', headers: { 'content-type': 'audio/wav', 'x-live-coach': '1', 'x-voice-id': 'yujie' }, body: newLineWav });
    check('POST /api/voices/line/import 缺少文本返回 400 + VOX_BAD_TEXT', lineImpNoText.status === 400 && (await lineImpNoText.json()).code === 'VOX_BAD_TEXT');
    const lineImpGhost = await fetch(`${base}/api/voices/line/import`, { method: 'POST', headers: { 'content-type': 'audio/wav', 'x-live-coach': '1', 'x-voice-id': 'ghost', 'x-voice-line-text': encodeURIComponent('内置一句') }, body: newLineWav });
    check('POST /api/voices/line/import 未知语音返回 400 + VOX_UNKNOWN_VOICE', lineImpGhost.status === 400 && (await lineImpGhost.json()).code === 'VOX_UNKNOWN_VOICE');
    const ldRes = await jsonPost('/api/voices/line/delete', { voiceId: 'yujie', lineId: yId3 });
    const ld = await ldRes.json();
    check('POST /api/voices/line/delete 删除句子并返回剩余句数', ldRes.status === 200 && ld.ok === true && ld.deleted.lineId === yId3 && ld.deleted.text === '新加的一句' && ld.deleted.lineCount === 2 && ld.voices.find(v => v.id === 'yujie').lineCount === 2 && !existsSync(join(httpData, 'voice-pack', `line-${yId3}.wav`)), JSON.stringify(ld).slice(0, 300));
    const sayDeleted = await fetch(`${base}/api/voice/say`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify({ text: '新加的一句' }) });
    check('删除后的句子自动播报返回 404 + VOX_NOT_IN_PACK', sayDeleted.status === 404 && (await sayDeleted.json()).code === 'VOX_NOT_IN_PACK');
    const ldAgain = await jsonPost('/api/voices/line/delete', { voiceId: 'yujie', lineId: yId3 });
    check('POST /api/voices/line/delete 删除不存在的句子返回 404 + VOX_LINE_NOT_FOUND', ldAgain.status === 404 && (await ldAgain.json()).code === 'VOX_LINE_NOT_FOUND');
    const reg = JSON.parse(readFileSync(join(httpData, 'voices', 'voices.json'), 'utf8'));
    check('HTTP 操作后注册表已持久化', reg.voices.length === 1 && reg.voices[0].id === 'yujie' && reg.primaryId === 'yujie');
  }

  console.log(`\nVOICE_MANAGER_REGRESSION ${passed}/${passed} PASS`);
} catch (err) {
  console.error(err?.stack || String(err));
  process.exitCode = 1;
} finally {
  if (child && child.exitCode === null) { try { child.kill(); } catch { /* noop */ } }
  try { rmSync(root, { recursive: true, force: true }); } catch { /* noop */ }
}
