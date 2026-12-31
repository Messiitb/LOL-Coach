// 运行：runtime\node.exe live-coach\tests\coach-voice-regression.mjs
// 纯静态回归：v3.2 起使用「御姐教练 · 本机离线语音包」（预合成 WAV），运行时不再依赖 VoiceStudio / VoxCPM；
// v3.2 修订：语音设置界面支持管理多条本机离线语音（启用/停用、试听、导入、删除）。
import { existsSync, readFileSync } from 'node:fs';
import {
  COACH_VOICE, COACH_VOICE_ID, COACH_VOICE_NAME, COACH_VOICE_BADGE, COACH_AUDITION_TEXT,
  COACH_VOICE_INSTRUCT, COACH_VOX_DESCRIPTION, isCoachVoiceId, getCoachVoiceInstruct, getCoachVoxDescription,
} from '../public/coach-voice.mjs';
import {
  VOICE_ENABLE_NOTICE, VOICE_SKILL_TEXTS, VOICE_LOW_HP_TEXTS, VOICE_OBJECTIVE_TEXTS,
  VOICE_BP_TEXTS, VOICE_BP_FALLBACK_TEXT, COACH_VOICE_EVENT_TEXTS, VOICE_GROUPS,
  voiceBankEntries, buildVoiceBank,
} from '../public/coach-voice-lines.mjs';
import { extractScreenSignals } from '../public/screen-core.mjs';

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error(`FAIL ${name}${detail ? '：' + detail : ''}`);
  passed++;
  console.log(`PASS ${name}`);
}
const read = rel => readFileSync(new URL(rel, import.meta.url), 'utf8');
const exists = rel => existsSync(new URL(rel, import.meta.url));
const appSource = read('../public/app.mjs');
const htmlSource = read('../public/index.html');
const serverSource = read('../server.mjs');
const desktopSource = read('../../desktop/src/LoLCoachDesktop.cs');
const liveReadme = read('../README.md');
const rootReadme = read('../../README-使用说明.md');
const desktopReadme = read('../../desktop/README.md');
const screenSource = read('../public/screen-core.mjs');
const coreSource = read('../src/coach-core.mjs');

// 01 声线定义
check('唯一声线 ID 是 yujie，名称/风格完整且标注本机离线语音包与非原声', COACH_VOICE_ID === 'yujie' && COACH_VOICE.id === 'yujie' && COACH_VOICE_NAME.includes('御姐') && COACH_VOICE.styleName === '成熟御姐' && COACH_VOICE.tone && COACH_VOICE.summary && COACH_VOICE.badge === COACH_VOICE_BADGE && COACH_VOICE_BADGE.includes('离线语音包') && COACH_VOICE_BADGE.includes('非原声'));
check('白名单函数只认 yujie，未知 ID 返回空', isCoachVoiceId('yujie') && !isCoachVoiceId('caitlyn') && !isCoachVoiceId('zhixing') && getCoachVoiceInstruct() === COACH_VOICE_INSTRUCT && getCoachVoiceInstruct('yujie') === COACH_VOICE_INSTRUCT && getCoachVoiceInstruct('caitlyn') === '' && getCoachVoxDescription() === COACH_VOX_DESCRIPTION && getCoachVoxDescription('yujie') === COACH_VOX_DESCRIPTION && getCoachVoxDescription('caitlyn') === '');
check('气质提示词为 mature 御姐向（female, middle-aged, low pitch）', COACH_VOICE_INSTRUCT === 'female, middle-aged, low pitch' && /御姐/.test(COACH_VOX_DESCRIPTION) && /(?:不要|不)模仿任何真实人物/.test(COACH_VOX_DESCRIPTION));

// 02 离线语音包文案
const bank = buildVoiceBank();
check('语音包固定句分组齐全（core/skill/hp/objective/bp/events）', VOICE_GROUPS.join(',') === 'core,skill,hp,objective,bp,events' && VOICE_SKILL_TEXTS.length === 5 && VOICE_LOW_HP_TEXTS.length === 33 && VOICE_OBJECTIVE_TEXTS.length === 62 && VOICE_BP_TEXTS.length === 9);
check('语音包共 120 句且无重复', bank.length === 120 && new Set(bank).size === 120 && voiceBankEntries().length === 120, `实际 ${bank.length}`);
check('语音包包含试听句、开启提示、升级句与 BP 兜底句', bank.includes(COACH_AUDITION_TEXT) && bank.includes(VOICE_ENABLE_NOTICE) && bank.includes('升Q。') && bank.includes('技能点已满。') && bank.includes(VOICE_BP_FALLBACK_TEXT));
check('升级句覆盖五个按键与已满', ['升Q。', '升W。', '升E。', '升R。', '技能点已满。'].every(t => bank.includes(t)));
check('固定提醒句按序号枚举动态值，不再包含英雄名/装备名等实体', !bank.some(t => /凯特琳|无尽之刃|购买了|的闪现/.test(t)) && VOICE_LOW_HP_TEXTS[0] === '立刻脱离：生命只剩 0%。不要再吃下一轮技能或为几刀停留。' && VOICE_LOW_HP_TEXTS[32].startsWith('立刻脱离：生命只剩 32%。') && VOICE_OBJECTIVE_TEXTS[0] === '小龙还有 0 秒刷新，先收线再靠拢，注意河道视野。' && VOICE_OBJECTIVE_TEXTS[61] === '大龙还有 30 秒刷新，先处理边线，别一个人进河道。');
check('事件固定句全部在语音包内', Object.values(COACH_VOICE_EVENT_TEXTS).every(t => bank.includes(t)) && Object.keys(COACH_VOICE_EVENT_TEXTS).length === 8);
check('文档不再写凯特琳声线/旧 VoxCPM 服务', !/凯特琳声线|冷静女警/.test(appSource) && !/凯特琳声线|冷静女警/.test(htmlSource));

// 03 前端只播离线包
check('前端导入 coach-voice 与 coach-voice-lines，不再引用 caitlyn-voice/voice-bank', appSource.includes("from './coach-voice.mjs'") && appSource.includes("from './coach-voice-lines.mjs'") && !/caitlyn-voice|voice-bank|CAITLYN_/.test(appSource));
check('前端有离线播报/试听/开关与语音管理函数且没有运行时预热或合成', ['auditionCoachVoice', 'fetchVoiceAudio', 'speakVoicePack', 'openVoiceLab', 'voiceLabBtn', 'voiceToggle', 'data-voice-audition', 'live-coach-voice-v1', 'voicePost', 'importVoiceFile', 'refreshVoices', 'applyVoiceState', 'data-voice-toggle', 'data-voice-primary', 'data-voice-delete', 'data-voice-delete-confirm'].every(s => appSource.includes(s)) && !/warmVoxcp|syncVoiceLabStatus|speakVoxcp|fetchCaitlynAudio|auditionCaitlynVoice|warm\/voxcpm|VOX_SYNTH/.test(appSource));
check('前端请求 /api/voice/say 可携带所选语音 ID、经 /api/voices/import 导入，不直连 VoiceStudio', appSource.includes("'/api/voice/say'") && appSource.includes("'/api/voices/import'") && appSource.includes("'/api/voices/toggle'") && appSource.includes("'/api/voices/primary'") && appSource.includes("'/api/voices/delete'") && appSource.includes('fetchVoiceAudio(text, voice.id)') && !appSource.includes('127.0.0.1:3900') && !appSource.includes('/api/voice/warm'));
check('前端开关播报使用离线语音包里的开启提示句，BP 使用白名单固定句或兜底句', appSource.includes('speak(VOICE_ENABLE_NOTICE)') && appSource.includes('VOICE_BP_TEXTS.includes(bpLine) ? bpLine : VOICE_BP_FALLBACK_TEXT'));
check('前端只挑选带文本的高优先级提醒（plan>=9，其它>=5）', appSource.includes("['plan', 'skill', 'enemy', 'objective', 'item'].includes(c?.kind)") && appSource.includes("(c.kind !== 'plan' || Number(c.priority) >= 9)") && appSource.includes('typeof c?.text === \'string\''));
check('页面头部有语音提醒开关、当前语音标签与语音设置入口', htmlSource.includes('御姐教练声线') && htmlSource.includes('id="voiceToggleName"') && htmlSource.includes('id="voiceNameChip"') && htmlSource.includes('御姐教练') && htmlSource.includes('id="voiceLabBtn"') && htmlSource.includes('语音设置') && !/voiceSelect|heroStyleList|御姐女警/.test(htmlSource));
check('语音设置弹窗包含列表、导入入口与试听当前语音，说明离线语音包且非原声', htmlSource.includes('id="voiceLabList"') && htmlSource.includes('id="voiceLabPlayAll"') && htmlSource.includes('id="voiceImportBtn"') && htmlSource.includes('id="voiceImportInput"') && htmlSource.includes('语音设置 · 管理你的语音') && htmlSource.includes('启用或停用、设为当前语音、试听、导入和删除') && htmlSource.includes('本机离线语音包') && htmlSource.includes('不采样、不模仿英雄或配音演员原声') && htmlSource.includes('data-ui-icon="play">试听当前语音') && !/现场合成/.test(htmlSource) && !/VoxCPM|voxcpm/i.test(htmlSource));

// 04 规则层固定句
check('屏幕规则两条语音提醒带固定 voiceText 且与离线包同字', screenSource.includes(COACH_VOICE_EVENT_TEXTS.screenNoFlash) && screenSource.includes(COACH_VOICE_EVENT_TEXTS.screenGank) && screenSource.includes('voiceText: rule.voiceText'));
const sigA = extractScreenSignals(['我方辅助：我这边没闪了']);
const sigB = extractScreenSignals(['我方打野：打野不见了，小心']);
check('屏幕信号输出带 voiceText 字段', sigA.some(s => s.type === 'own-no-flash' && s.voiceText === COACH_VOICE_EVENT_TEXTS.screenNoFlash) && sigB.some(s => s.type === 'gank-warning' && s.voiceText === COACH_VOICE_EVENT_TEXTS.screenGank), JSON.stringify([sigA.map(s => s.type), sigB.map(s => s.type)]));
check('coach-core 的 voiceCues 使用事件固定句（报点/装备/小地图），不再有死亡倒计时/回线语音；离线包复活固定句保留', coreSource.includes("from '../public/coach-voice-lines.mjs'") && coreSource.includes('COACH_VOICE_EVENT_TEXTS.markActiveOcr') && coreSource.includes('COACH_VOICE_EVENT_TEXTS.markReady') && !coreSource.includes('COACH_VOICE_EVENT_TEXTS.respawn') && !coreSource.includes('key: `respawn:') && coreSource.includes('COACH_VOICE_EVENT_TEXTS.item') && coreSource.includes('COACH_VOICE_EVENT_TEXTS.minimap') && coreSource.includes('item.voiceText') && typeof COACH_VOICE_EVENT_TEXTS.respawn === 'string' && COACH_VOICE_EVENT_TEXTS.respawn.includes('复活提醒'));

// 05 服务端
check('server 导入多语音 VoicePackService（保留默认语音包目录）', serverSource.includes("from './src/voice-pack.mjs'") && serverSource.includes('VOICE_IMPORT_MAX_BYTES') && serverSource.includes('new VoicePackService(') && serverSource.includes("join(DATA_DIR, 'voice-pack')"));
check('server 已无 VoiceStudio/caitlyn/voice-bank/VoxCPM 引用', !/voicestudio-voice|caitlyn-voice|voice-bank|VoxCPM|voxcpm/.test(serverSource) && !serverSource.includes('VoiceStudio'));
check('server 拒绝未知声线、提供语音管理接口并保留本机写请求校验', serverSource.includes('if (voiceId && !voxVoice.hasVoice(voiceId))') && serverSource.includes("code: 'VOX_UNKNOWN_VOICE'") && serverSource.includes('localPostOk(req)') && ["'/api/voice/say'", "'/api/voice/status'", "'/api/voice/warm'", "'/api/voices'", "'/api/voices/import'", "'/api/voices/toggle'", "'/api/voices/primary'", "'/api/voices/delete'"].every(s => serverSource.includes(s)) && serverSource.includes('readRawBody(req, VOICE_IMPORT_MAX_BYTES)') && serverSource.includes('voxVoice.importVoice(raw, { filename })') && serverSource.includes('voxVoice.deleteVoice('));
check('server /api/voice/say 返回离线包响应头并映射 VOX_NOT_IN_PACK=404', serverSource.includes("'X-Voice-Engine': 'voice-pack'") && serverSource.includes("'X-Voice-Cached': '1'") && serverSource.includes("code === 'VOX_NOT_IN_PACK' ? 404"));

// 06 版本与删除清单
check('版本统一到 3.1（server/主页面/LOL 助手/VOD/服务/桌面壳）', serverSource.includes("const APP_VERSION = '3.3.2';") && htmlSource.includes('v3.3.2') && read('../public/lol-assistant.html').includes('v3.3.2') && read('../public/lol-vod.html').includes('v3.3.2') && read('../src/lol-assistant-service.mjs').includes("version: '3.3.2'") && desktopSource.includes('ExpectedVersion = "3.3.2"'));
check('三份 README 同步 v3.2 与离线语音包说明', liveReadme.includes('版本：3.3.2') && liveReadme.includes('离线语音包') && liveReadme.includes('御姐教练') && rootReadme.includes('v3.3.2') && desktopReadme.includes('v3.3.2'));
check('旧 VoiceStudio 运行时文件/旧声线文件/旧测试已删除', !exists('../public/caitlyn-voice.mjs') && !exists('../src/voicestudio-voice.mjs') && !exists('../src/voice-bank.mjs') && !exists('../scripts/warm-voicestudio-cache.mjs') && !exists('./caitlyn-voice-regression.mjs') && !exists('./voicestudio-voice-regression.mjs'));
check('新语音包生成/打包脚本与客户端文件存在', exists('../scripts/build-voice-pack.mjs') && exists('../scripts/package-voice-pack.mjs') && exists('../src/voice-pack.mjs') && exists('../src/voice-zip.mjs') && exists('../public/coach-voice-lines.mjs'));

console.log(`SUMMARY ${passed}/${passed} coach-voice checks passed`);
