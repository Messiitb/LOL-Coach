/* LOL Coach · 唯一保留的本地声线：教练「御姐声线」（id: yujie）。
 * 先由本机 VoiceStudio（OmniVoice）按成熟御姐气质生成参考音并克隆成专属声音档案，
 * 再把教练会开口的提醒句子预合成一份本机离线语音包（live-coach-data/voice-pack/*.wav + manifest.json）。
 * 运行时只播放语音包里的预生成音频：不依赖 VoiceStudio、不联网、不上传文本、不做实时合成。
 * 这不是任何真人、英雄或配音演员的原声，也不是官方配音。 */
export const COACH_VOICE_ID = 'yujie';
export const COACH_VOICE_NAME = '教练 · 御姐声线';
export const COACH_AUDITION_TEXT = '别急，先稳住补刀。等我给信号，再一起压上去。看清小地图，节奏在我们手里。';
export const COACH_VOX_DESCRIPTION = '三十岁左右的成熟女性，御姐声线，音色低沉而温润、有质感和掌控感，吐字清晰从容，语速偏慢但不拖沓，冷静里带一点笃定与宠溺；不要模仿任何真实人物或配音演员。';
// 生成克隆档案与参考音时使用的 OmniVoice 气质标签（性别 / 年龄 / 音高）。
export const COACH_VOICE_INSTRUCT = 'female, middle-aged, low pitch';
export const COACH_VOICE_BADGE = '本机离线语音包 · 御姐声线克隆 · 非原声';

export const COACH_VOICE = Object.freeze({
  id: COACH_VOICE_ID,
  styleName: '成熟御姐',
  name: COACH_VOICE_NAME,
  title: '教练御姐声线',
  tone: '沉稳 · 低回 · 有掌控感',
  summary: '音色偏低而温润，语速从容不慌，像一位御姐教练贴着耳边给你下一条清晰的战术指令。',
  description: COACH_VOX_DESCRIPTION,
  instruct: COACH_VOICE_INSTRUCT,
  sampleText: COACH_AUDITION_TEXT,
  badge: COACH_VOICE_BADGE,
  engineLabel: '本机离线语音包',
  sourceLabel: 'VoiceStudio OmniVoice 克隆声线',
});

export function isCoachVoiceId(id) {
  return id === COACH_VOICE_ID;
}

export function getCoachVoxDescription(id = COACH_VOICE_ID) {
  return isCoachVoiceId(id) ? COACH_VOX_DESCRIPTION : '';
}

export function getCoachVoiceInstruct(id = COACH_VOICE_ID) {
  return isCoachVoiceId(id) ? COACH_VOICE_INSTRUCT : '';
}
