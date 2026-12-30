// 运行：runtime\node.exe live-coach\tests\voice-skill-regression.mjs
// 纯规则回归：不启动浏览器、不朗读真实声音、不需要游戏。验证加点建议与“升级提示不会被下一次轮询冲掉”。
import { adviseSkillLevel, normalizeActiveSkills, skillOrderFor } from '../src/coach-voice.mjs';
import { CoachSession } from '../src/coach-core.mjs';

let passed = 0;
function check(name, condition, detail = '') { if (!condition) throw new Error(`FAIL ${name}${detail ? '：' + detail : ''}`); passed++; console.log(`PASS ${name}`); }

const jinx = { apiId: 'Jinx', abilities: [{ key: 'Q', name: '枪炮交响曲！' }, { key: 'W', name: '震荡电磁波！' }, { key: 'E', name: '嚼火者手雷！' }, { key: 'R', name: '超究极死神飞弹！' }] };
const levels = (q = 0, w = 0, e = 0, r = 0) => ({ Q: { abilityLevel: q }, W: { abilityLevel: w }, E: { abilityLevel: e }, R: { abilityLevel: r } });
check('官方技能等级读取为 Q/W/E/R，并限制在合法范围', JSON.stringify(normalizeActiveSkills(levels(3, 1, 1, 0))) === JSON.stringify({ Q: 3, W: 1, E: 1, R: 0 }));
const first = adviseSkillLevel(jinx, 2, levels(1));
check('金克丝升到 2 级有 1 点可用：卡片主升 Q 枪炮交响曲，语音只报按键', first.nextKey === 'Q' && first.name === '枪炮交响曲！' && first.points === 1 && first.voiceText === '升Q。');
const six = adviseSkillLevel(jinx, 6, levels(3, 1, 1, 0));
check('金克丝到 6 级：大招可用时优先点 R，语音只说升R', six.nextKey === 'R' && six.voiceText === '升R。');
const allocated = adviseSkillLevel(jinx, 2, levels(2));
check('升级后已立刻加点（0 剩余点）：文字不催点，语音仍只说升Q', allocated.points === 0 && allocated.detail.includes('如果之后升级') && allocated.voiceText === '升Q。');
const concise = [];
for (const [apiId, order] of [['Ashe', 'W'], ['Caitlyn', 'Q'], ['Ezreal', 'Q'], ['Jinx', 'Q'], ['Vayne', 'W'], ['Thresh', 'Q'], ['SomeFutureChampion', 'Q']]) {
  const champion = { apiId, abilities: [{ key: 'Q', name: '技能说明一！' }, { key: 'W', name: '技能说明二！' }, { key: 'E', name: '技能说明三！' }, { key: 'R', name: '终极技能说明！' }] };
  const advice = adviseSkillLevel(champion, 2, levels(1));
  if (advice.nextKey !== order || advice.voiceText !== `升${order}。` || advice.detail.length <= advice.voiceText.length) concise.push(`${apiId}:${advice.nextKey}/${advice.voiceText}`);
  for (const level of [3, 4, 5, 6, 7, 8, 11, 12, 16, 17, 18]) {
    for (const [q, w, e, r] of [[0, 0, 0, 0], [1, 0, 0, 0], [1, 1, 0, 0], [5, 1, 1, 0], [5, 5, 1, 0], [5, 5, 5, 0], [5, 5, 5, 1], [5, 5, 5, 2]]) {
      const advice = adviseSkillLevel(champion, level, levels(q, w, e, r));
      if (advice.available && !/^升[QWER]。$/.test(advice.voiceText)) concise.push(`${apiId}@${level}:${advice.voiceText}`);
    }
  }
}
check('所有加点提示只报一个按键，不含等级、技能全名或主副系理由', concise.length === 0, concise.join('; '));
const max = adviseSkillLevel(jinx, 18, levels(5, 5, 5, 3));
check('技能加满后不乱推荐、不产生升级朗读', max.isMax && !max.available && !max.nextKey);
const unknown = skillOrderFor({ apiId: 'SomeFutureChampion' });
check('未人工核对的新英雄明确标记为通用回退', unknown.verified === false && unknown.source.includes('尚未人工核对'));

function snapshot(nowMs, level, skills, skillAdvice) {
  return {
    mode: 'live', supported: true, error: null, nowMs, gameTime: 300 + (nowMs - 1_000_000) / 1000,
    own: { isDead: false, hpMax: 900, hp: 850, hpPct: .94, manaMax: 400, manaPct: .8, level, csPerMin: 5, gold: 0, items: [], abilities: skills },
    enemies: [], allies: [], events: [], rec: null, _rawPlayers: [], skillAdvice,
  };
}
const coach = new CoachSession('live');
let now = 1_000_000;
coach.observe(snapshot(now, 1, levels(1), adviseSkillLevel(jinx, 1, levels(1))));
check('首次接管对局：不把旧等级当升级播报', !coach.publicState(now).voiceCues.some(c => c.kind === 'skill'));
now += 800;
const atTwo = adviseSkillLevel(jinx, 2, levels(1));
coach.observe(snapshot(now, 2, levels(1), atTwo));
let state = coach.publicState(now + 50);
const upCue = state.voiceCues.find(c => c.kind === 'skill');
check('升到 2 级立即生成高优先级语音提示，只说出应升按键', upCue?.priority === 7 && upCue.text === '升Q。' && state.skillAdvice.title.includes('枪炮交响曲') && state.skillAdvice.detail.includes('主升 Q 枪炮交响曲'));
check('升级提示携带稳定 key 与高亮状态', Boolean(upCue?.key) && state.skillAdvice.justLevelled === true && state.skillAdvice.announceKey === upCue.key);
now += 2500;
coach.observe(snapshot(now, 2, levels(1), adviseSkillLevel(jinx, 2, levels(1))));
state = coach.publicState(now + 100);
check('升级后下一帧轮询仍保留同一提示，不被瞬时事件冲掉', state.voiceCues.some(c => c.kind === 'skill' && c.key === upCue.key) && state.skillAdvice.justLevelled === true);
check('角色自身没有对局事件时也不会伪造冷却或击杀', state.snapshot.kills === undefined && state.voiceCues.filter(c => c.kind === 'enemy').length === 0);
const expired = coach.publicState(now + 16000);
check('15 秒后升级播报自然过期', !expired.voiceCues.some(c => c.kind === 'skill') && expired.skillAdvice.justLevelled === false);
console.log(`SUMMARY ${passed}/${passed} voice/skill checks passed`);
