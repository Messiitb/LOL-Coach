// 运行：runtime\node.exe live-coach\tests\voice-priority-regression.mjs
// 纯规则回归：所有行动卡继续显示，但只有血线告急的保命行动可走语音。
import { buildNowPlan } from '../src/decision-engine.mjs';
import { CoachSession } from '../src/coach-core.mjs';

let passed = 0;
function check(name, condition, detail = '') {
  if (!condition) throw new Error(`FAIL ${name}${detail ? '：' + detail : ''}`);
  passed++;
  console.log(`PASS ${name}`);
}

const target = { item_id: '2523', item_name: '海克斯镜片 C44', gold_needed: 120, is_completed_item: true };
const make = ({ own = {}, snap = {}, timers = {}, marks = [] } = {}) => {
  const snapshot = {
    gameTime: 30,
    own: { isDead: false, hpPct: 0.9, manaPct: 0.8, gold: 500, items: [], level: 5,
      scores: { deaths: 0 }, respawnTimer: 0, csPerMin: 6.5, ...own },
    enemies: [], allies: [], events: [], rec: null, shop: { currentGold: 500, next_recommended_buy: target, build_path: [], available: true },
    ...snap,
  };
  return buildNowPlan(snapshot, { timers, marks, now: 1_800_000_000_000 });
};

const early = make();
check('普通开局行动卡仍是完整文字建议', early.label === '现在最该做' && early.detail.length > 30);
check('普通开局行动卡不参与语音', early.voice === false && early.voicePriority === 0);

const mid = make({ snap: { gameTime: 1100 } });
check('中后期转线/大龙行动卡只显示文字', mid.label === '现在最该做' && mid.voice === false);

const low = make({ own: { hpPct: 0.25 }, snap: { gameTime: 60 } });
check('低血保命是唯一可朗读的行动计划', low.tone === 'urgent' && low.label === '现在先保命' && low.voice === true);
check('低血保命语音具有最高行动优先级和稳定去重键', low.voicePriority === 9 && low.repeatAfterMs === 45000 && low.voiceKey.includes('现在先保命'));
check('低血保命口播包含结论与第一句动作', low.voiceText.startsWith('立刻脱离：生命只剩 25%。不要再吃下一轮技能'));
const lowAgain = make({ own: { hpPct: 0.24 }, snap: { gameTime: 62 } });
check('生命百分比小幅波动不会换 key 重复念同一句', lowAgain.voiceKey === low.voiceKey);
const grace = make({ own: { hpPct: 0.2 }, snap: { gameTime: 8 } });
check('开局最初几秒的误伤不触发告急播报', grace.voice === false);

const dead = make({ own: { isDead: true, hpPct: 0, respawnTimer: 12, scores: { deaths: 1 } }, snap: { gameTime: 180 } });
check('阵亡后购物指导只显示文字，不在黑白屏时念购物清单', dead.tone === 'warn' && dead.voice === false);
const noMana = make({ own: { manaPct: 0.08 }, snap: { gameTime: 150 } });
check('空蓝回城提示只显示文字', noMana.label === '资源提醒' && noMana.voice === false);
const rich = make({ own: { gold: 2800 }, snap: { gameTime: 80, shop: { currentGold: 2800, next_recommended_buy: { ...target, gold_needed: 0 }, build_path: [], available: true } } });
check('够钱买成装的商店机会只显示文字', rich.label === '商店机会' && rich.voice === false);
const markWindow = make({ snap: { gameTime: 80 }, marks: [{ championName: '墨菲特', name: 'R·势不可挡', remainingSec: 40, basis: '基础冷却估算' }] });
check('玩家报点后的可用窗口不重复朗读整张行动卡', markWindow.label === '可用窗口' && markWindow.voice === false);
const dragon = make({ snap: { gameTime: 300 }, timers: { dragonNextAt: 330 } });
check('小龙倒计时行动卡只显示文字', dragon.label === '资源倒计时' && dragon.voice === false);
const baron = make({ snap: { gameTime: 1300 }, timers: { baronNextAt: 1320 } });
check('大龙倒计时行动卡只显示文字', baron.label === '资源倒计时' && baron.voice === false);
const enemyDown = make({ snap: { gameTime: 500, enemies: [{ name: '薇恩', isDead: true }] } });
check('敌方减员的机会提醒只显示文字', enemyDown.label === '人数窗口' && enemyDown.voice === false);
const allyDown = make({ snap: { gameTime: 300, allies: [{ name: '布里茨', isDead: true }] } });
check('己方少人的稳住提醒只显示文字', allyDown.label === '少人提醒' && allyDown.voice === false);

function liveSnapshot(nowMs, hp, gameTime) {
  return {
    mode: 'live', supported: true, error: null, nowMs, gameTime,
    own: { isDead: false, hpMax: 900, hp, hpPct: hp / 900, manaMax: 400, manaPct: 0.7, level: 5,
      csPerMin: 6, gold: 500, items: [], scores: { kills: 0, deaths: 0, assists: 0 }, abilities: { Q: { abilityLevel: 2 }, W: { abilityLevel: 1 }, E: { abilityLevel: 1 }, R: { abilityLevel: 0 } } },
    enemies: [], allies: [], events: [], rec: null, _rawPlayers: [], skillAdvice: null,
  };
}
const coach = new CoachSession('live');
let now = 1_000_000;
coach.observe(liveSnapshot(now, 810, 120));
let state = coach.publicState(now + 50);
check('普通血量时公开状态没有任何行动语音 cue', state.nowPlan && state.nowPlan.voice === false && !state.voiceCues.some(c => c.kind === 'plan'));
check('行动卡文字仍照常返回', state.nowPlan.title.length > 4 && state.nowPlan.steps.length >= 1);
now += 800;
coach.observe(liveSnapshot(now, 225, 158));
state = coach.publicState(now + 50);
const cue = state.voiceCues.find(c => c.kind === 'plan');
check('进入告急血线时只发一条优先级 9 的保命计划 cue', cue?.priority === 9 && cue.text.includes('立刻脱离') && state.nowPlan.urgency === 'urgent');
check('实时公开状态仍保留可读步骤与依据', state.nowPlan.steps.length >= 2 && state.nowPlan.basis.length >= 2);
console.log(`SUMMARY ${passed}/${passed} voice-priority checks passed`);
