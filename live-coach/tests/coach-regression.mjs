// 运行：runtime\node.exe live-coach\tests\coach-regression.mjs
// 纯规则回归，不需要游戏。用低补刀样本验证同一两分钟桶不会每个采样帧重复提醒。
import { CoachSession } from '../src/coach-core.mjs';

const coach = new CoachSession('live');
function snapshot(gameTime, csPerMin = 4.8) {
  return {
    mode: 'live', supported: true, error: null,
    nowMs: 1_000_000 + gameTime * 1000, gameTime,
    own: { isDead: false, hpMax: 900, hp: 800, hpPct: 0.89, manaMax: 400, manaPct: 0.8, level: 1, csPerMin, gold: 0, items: [] },
    enemies: [], allies: [], events: [], rec: null, _rawPlayers: [],
  };
}
for (let t = 300; t <= 310; t += 0.8) coach.observe(snapshot(t));
let farm = coach.feed.filter(x => x.category === 'farm');
if (farm.length !== 1) throw new Error(`同一桶重复提醒：${farm.length} 次`);
for (let t = 420; t <= 430; t += 0.8) coach.observe(snapshot(t));
farm = coach.feed.filter(x => x.category === 'farm');
if (farm.length !== 2) throw new Error(`下一桶应只多一条：${farm.length} 次`);
if (new Set(farm.map(x => Math.floor((x.gameTime - 300) / 120))).size !== farm.length) throw new Error('出现重复桶');
if (farm.some(x => x.tone !== 'info')) throw new Error('补刀节奏提示应为普通提醒');
console.log(`PASS 同一桶只提醒一次；300s、420s 两个桶共 ${farm.length} 条：${farm.map(x => x.title).join(' / ')}`);
