/* LOL Coach 离线语音包文本库：只收录教练规则里确定会开口的句子，与前端/服务端播报逻辑同字同标点。
 * scripts/build-voice-pack.mjs 用本机 VoiceStudio 的克隆声线逐句预合成，写入 live-coach-data/voice-pack；
 * 运行时 VoicePackService 按文本精确取预生成 WAV，不需要联网、不需要启动 VoiceStudio。
 * 英雄名/装备名/秒数等动态句子不再实时合成，改由下面的固定提醒句承担，保证离线语音包 100% 命中。 */
import { COACH_AUDITION_TEXT } from './coach-voice.mjs';

export const VOICE_ENABLE_NOTICE = '御姐教练声线已开启，只听高优先级提醒。';
export const VOICE_SKILL_TEXTS = ['升Q。', '升W。', '升E。', '升R。', '技能点已满。'];
export const VOICE_LOW_HP_TEXTS = Array.from({ length: 33 }, (_, hp) => `立刻脱离：生命只剩 ${hp}%。不要再吃下一轮技能或为几刀停留。`);
export const VOICE_OBJECTIVE_TEXTS = ['dragon', 'baron'].flatMap(key => {
  const name = key === 'dragon' ? '小龙' : '大龙';
  const tail = key === 'dragon' ? '先收线再靠拢，注意河道视野。' : '先处理边线，别一个人进河道。';
  return Array.from({ length: 31 }, (_, sec) => `${name}还有 ${sec} 秒刷新，${tail}`);
});
export const VOICE_BP_TEXTS = [
  '现在轮到你行动',
  '选人已经接近锁定：趁最后几秒先看符文和核心装，进入游戏后自动切到实战指挥。',
  '现在轮到你禁用：禁用你实战里最难处理的英雄；本工具不会替你操作客户端。下面先按你已预选的英雄准备思路。',
  '现在轮到你选：先从下方候选挑一个，再用中文搜索选定你熟练的 ADC。',
  '队友正在选择：你先在下方预选自己的 ADC，并观察对手已亮出的威胁。',
  '对手正在选择：留意他新亮出的英雄会怎样威胁下路，别只看己方这边的伤害。',
  '正在禁用阶段：先和队友沟通想玩的英雄，看到敌方关键位置亮了再调整你的选择。',
  '还没轮到你行动：先根据已亮阵容想清楚这局该防谁，再决定要不要换英雄。',
  '英雄已锁定：不要再纠结换人，先看下方符文与装备底稿；进入对局后实战指挥会自动接上。',
].map(text => `英雄选择：${text}`);
// BP 教练的 nextStep 里有带英雄名的动态句；离线语音包统一用这一句兜底。
export const VOICE_BP_FALLBACK_TEXT = '英雄选择：现在轮到你决策了，先看下面的重点提示。';

/* 固定事件提醒句：报点（手动/OCR、转好）、复活回线、敌方新装备、屏幕警报、小地图打野。 */
export const COACH_VOICE_EVENT_TEXTS = Object.freeze({
  markActive: '报点提醒：对方关键技能进入估算冷却，这段时间可以更主动地找兵线或反打机会。',
  markActiveOcr: '屏幕识读提示：对方关键技能进入估算冷却，不确定时请以你看到的画面为准。',
  markReady: '报点提醒：对方关键技能的估算冷却已经转好，重新提高警惕。',
  respawn: '复活提醒：对面下路阵亡了，先处理兵线，留意回线和复活时间，别把人数优势送回去。',
  item: '装备提醒：对面有人更新了装备，打开面板看一眼，重新估算这轮对拼的伤害。',
  screenNoFlash: '屏幕消息：你没有闪现。接下来先按“无闪现”来站位：别进对面辅助的硬控起手距离，打野不明时把线收在塔前。',
  screenGank: '屏幕消息：小心游走或绕后。先别再用技能清兵压过河道：把线收回来，站在辅助和己方视野能接应的位置。',
  minimap: '小地图提醒：敌方打野露面了，留意他的位置，先别压深。',
});
export const VOICE_EVENT_TEXTS = Object.values(COACH_VOICE_EVENT_TEXTS);

export const VOICE_GROUPS = ['core', 'skill', 'hp', 'objective', 'bp', 'events'];

/** 按分组列出「分组 → 句子」清单（生成脚本用来写 manifest 的 group 字段）。 */
export function voiceBankEntries({ groups = VOICE_GROUPS } = {}) {
  const wanted = new Set(groups);
  const entries = [];
  const add = (group, texts) => { for (const text of texts) entries.push({ group, text }); };
  if (wanted.has('core')) add('core', [COACH_AUDITION_TEXT, VOICE_ENABLE_NOTICE]);
  if (wanted.has('skill')) add('skill', VOICE_SKILL_TEXTS);
  if (wanted.has('hp')) add('hp', VOICE_LOW_HP_TEXTS);
  if (wanted.has('objective')) add('objective', VOICE_OBJECTIVE_TEXTS);
  if (wanted.has('bp')) add('bp', [...VOICE_BP_TEXTS, VOICE_BP_FALLBACK_TEXT]);
  if (wanted.has('events')) add('events', VOICE_EVENT_TEXTS);
  const seen = new Set();
  return entries.filter(e => { if (seen.has(e.text)) return false; seen.add(e.text); return true; });
}

export function buildVoiceBank(options = {}) {
  return voiceBankEntries(options).map(entry => entry.text);
}
