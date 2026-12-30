/**
 * 完全合成的官方 Live Client Data 结构示例。只用于无对局时的演示与自动测试；
 * UI 必须明确标注「演示对局 · 合成数据」，不得伪装成真实客户端连接。
 */
const ORDER = [
  ['青岚', 'Jinx'], ['石桥', 'Ornn'], ['山岚', 'Vi'], ['听雪', 'Orianna'], ['晚风', 'Lulu'],
];
const CHAOS = [
  ['赤羽', 'Malphite'], ['夜阑', 'XinZhao'], ['墨尘', 'Zed'], ['霜刃', 'Caitlyn'], ['青鸾', 'Leona'],
];
export const DEMO_DURATION_WALL_MS = 120000;
const DEMO_GAME_SECONDS = 1380;
const DEATHS = [[510, 535], [830, 855]];
const PURCHASES = [[190, '3006'], [430, '2523'], [680, '3085'], [940, '3031'], [1180, '3036']];
const SPELLS = { Jinx: ['闪现', '屏障'], Ornn: ['闪现', '传送'], Vi: ['闪现', '惩戒'], Orianna: ['闪现', '传送'], Lulu: ['闪现', '引燃'], Malphite: ['闪现', '传送'], XinZhao: ['闪现', '惩戒'], Zed: ['闪现', '引燃'], Caitlyn: ['闪现', '净化'], Leona: ['闪现', '引燃'] };
const EVENTS = [
  { EventID: 1, EventName: 'GameStart', EventTime: 0 },
  { EventID: 2, EventName: 'ChampionKill', EventTime: 285, KillerName: '青岚', VictimName: '霜刃', Assisters: ['晚风'] },
  { EventID: 3, EventName: 'DragonKill', EventTime: 420, KillerName: '山岚', DragonType: 'Cloud', Stolen: false, Assisters: ['晚风', '听雪'] },
  { EventID: 4, EventName: 'ChampionKill', EventTime: 510, KillerName: '夜阑', VictimName: '青岚', Assisters: ['霜刃'] },
  { EventID: 5, EventName: 'ChampionKill', EventTime: 610, KillerName: '青岚', VictimName: '青鸾', Assisters: ['晚风', '听雪'] },
  { EventID: 6, EventName: 'TurretKilled', EventTime: 680, KillerName: '石桥', TurretKilled: 'Turret_T1_L_03_A' },
  { EventID: 7, EventName: 'DragonKill', EventTime: 740, KillerName: '夜阑', DragonType: 'Mountain', Stolen: false, Assisters: ['霜刃'] },
  { EventID: 8, EventName: 'ChampionKill', EventTime: 830, KillerName: '墨尘', VictimName: '青岚', Assisters: [] },
  { EventID: 9, EventName: 'ChampionKill', EventTime: 900, KillerName: '山岚', VictimName: '赤羽', Assisters: ['青岚', '听雪'] },
  { EventID: 10, EventName: 'ChampionKill', EventTime: 1010, KillerName: '青岚', VictimName: '墨尘', Assisters: ['听雪'] },
  { EventID: 11, EventName: 'ChampionKill', EventTime: 1180, KillerName: '青岚', VictimName: '夜阑', Assisters: ['晚风', '听雪'] },
  { EventID: 12, EventName: 'BaronKill', EventTime: 1230, KillerName: '山岚', Stolen: false, Assisters: ['青岚', '晚风'] },
  { EventID: 13, EventName: 'GameEnd', EventTime: 1380, WinningTeam: 'ORDER' },
];

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function hpPctAt(gt) {
  if (gt >= 510 && gt < 535) return 0;
  if (gt >= 830 && gt < 855) return 0;
  if (gt < 120) return 1;
  // 留出足够长的残血阶段，让正常速度与加速演示都能稳定展示“血线告急”语音样例。
  // 此前只在约 4 个游戏秒内低于阈值，轮询可能直接跳过，无法复现语音开关行为。
  if (gt < 200) return 1 - (gt - 120) / 80 * 0.48;
  if (gt < 260) return 0.28;
  if (gt < 330) return 0.72 + (gt - 260) / 70 * 0.22;
  if (gt < 480) return 0.94 - (gt - 330) / 150 * 0.14;
  if (gt < 510) return 0.80 - (gt - 480) / 30 * 0.54;
  if (gt < 535) return 0;
  if (gt < 620) return 0.25 + (gt - 535) / 85 * 0.58;
  if (gt < 830) return 0.83 - (gt - 620) / 210 * 0.50;
  if (gt < 855) return 0;
  if (gt < 1000) return 0.25 + (gt - 855) / 145 * 0.58;
  if (gt < 1230) return 0.83 - (gt - 1000) / 230 * 0.24;
  return 0.62; // 大龙团后残血但存活；不把演示结局写成实战保证
}
function manaPctAt(gt) {
  const parts = [[0, 1], [110, 0.78], [150, 0.92], [190, 0.35], [250, 0.86], [330, 0.64], [365, 0.92], [430, 0.24], [480, 0.86], [510, 0.52], [560, 0.88], [680, 0.31], [720, 0.82], [830, 0.66], [920, 0.88], [1010, 0.39], [1080, 0.86], [1180, 0.44], [1240, 0.8], [1380, 0.4]];
  for (let i = 1; i < parts.length; i++) if (gt <= parts[i][0]) { const [a, av] = parts[i - 1], [b, bv] = parts[i]; return av + (bv - av) * ((gt - a) / Math.max(1, b - a)); }
  return 0.4;
}
function goldAt(gt) {
  // 每段从上次购买后的余钱 150 线性增长，在下次购买前达到足够支付目标装备的金币。
  const points = [[0, 500], [190, 1250], [430, 2950], [680, 2800], [940, 3650], [1180, 3450], [1380, 1950]];
  for (let i = 1; i < points.length; i++) {
    const [a, av] = points[i - 1], [b, bv] = points[i];
    if (gt < b) return Math.round(gt >= a && i > 1 ? 150 + (bv - 150) * ((gt - a) / (b - a)) : av + (bv - av) * ((gt - a) / (b - a)));
  }
  return 1950;
}
function itemsAt(gt, own = true) {
  if (!own) {
    if (gt < 480) return [];
    return [{ itemID: 3153, count: 1, slot: 0, displayName: '鬼索的狂暴之刃' }];
  }
  const items = [{ itemID: 1086, count: 1, slot: 0, displayName: '多兰之弓' }];
  if (gt < 190) items.push({ itemID: 2003, count: 2, slot: 1, displayName: '生命药水' });
  for (let i = 0; i < PURCHASES.length; i++) if (gt >= PURCHASES[i][0]) items.push({ itemID: Number(PURCHASES[i][1]), count: 1, slot: i + 1, displayName: '' });
  return items;
}

export class DemoSource {
  constructor() { this.startedWall = 0; this.speed = 1; }
  start(nowMs = Date.now(), speed = 1) { this.startedWall = nowMs; this.speed = Math.max(0.1, speed); }
  elapsed(nowMs) { return this.startedWall ? Math.max(0, nowMs - this.startedWall) * this.speed : 0; }
  progress(nowMs) { return clamp(this.elapsed(nowMs) / DEMO_DURATION_WALL_MS, 0, 1); }
  /** 返回按官方结构构造的快照；completed=true 时为带 GameEnd 的结算快照。 */
  snapshot(nowMs = Date.now()) {
    const progress = this.progress(nowMs);
    const gt = progress >= 1 ? DEMO_GAME_SECONDS : Math.floor(progress * DEMO_GAME_SECONDS);
    const events = EVENTS.filter(e => e.EventTime <= gt).map(e => ({ ...e, Assisters: e.Assisters ? [...e.Assisters] : undefined }));
    const players = [...ORDER.map(([name, champ]) => ({ name, champ, team: 'ORDER' })), ...CHAOS.map(([name, champ]) => ({ name, champ, team: 'CHAOS' }))];
    const dead = DEATHS.some(([a, b]) => gt >= a && gt < b);
    const own = players[0];
    const level = Math.min(15, 1 + Math.floor(gt / 110));
    const cs = Math.round(gt / 60 * 7.2);
    let kills = 0, deaths = 0, assists = 0;
    for (const e of events) if (e.EventName === 'ChampionKill') {
      if (e.KillerName === own.name) kills++;
      if (e.VictimName === own.name) deaths++;
      if ((e.Assisters ?? []).includes(own.name)) assists++;
    }
    const maxHp = Math.round(620 + level * 88 + 140);
    const maxMana = Math.round(320 + level * 45 + 100);
    const spellData = s => ({ summonerSpellOne: { displayName: s[0] }, summonerSpellTwo: { displayName: s[1] } });
    const allPlayers = players.map((p, i) => {
      const isOwn = i === 0;
      const playerDead = isOwn ? dead : false;
      const plv = isOwn ? level : Math.min(16, 1 + Math.floor(gt / 100) + (i % 2));
      return {
        championName: p.champ, rawChampionName: `game_character_displayname_${p.champ}`, isBot: false, isDead: playerDead, items: itemsAt(gt, isOwn), level: plv, position: '',
        rawSkinName: `game_character_skin_displayname_${p.champ}_0`, skinID: 0, skinIndex: 0, summonerName: p.name, riotId: `${p.name}#DEMO`, riotIdGameName: p.name, team: p.team,
        scores: isOwn ? { assists, creepScore: cs, deaths, kills, wardScore: Math.round(3 + gt / 120) } : { assists: i % 4, creepScore: Math.round(gt / 60 * (p.team === 'CHAOS' && i === 3 ? 6.9 : 1.4)), deaths: p.team === 'CHAOS' ? [1, 1, 1, 1, 1][i - 5] ?? 0 : (i === 3 ? 0 : 1), kills: p.team === 'CHAOS' ? [0, 1, 1, 1, 0][i - 5] ?? 0 : (i === 2 ? 2 : 0), wardScore: 4 },
        respawnTimer: isOwn && playerDead ? Math.max(0, (DEATHS.find(([a, b]) => gt >= a && gt < b)?.[1] ?? gt) - gt) : 0,
        summonerSpells: spellData(SPELLS[p.champ] ?? ['闪现', '引燃']),
        runes: { keystone: { displayName: '演示符文' }, primaryRuneTree: { displayName: '演示主系' }, secondaryRuneTree: { displayName: '演示副系' } },
      };
    });
    const hp = Math.round(maxHp * hpPctAt(gt)), mana = Math.round(maxMana * manaPctAt(gt));
    const activePlayer = {
      summonerName: own.name, riotId: own.name + '#DEMO', level, currentGold: dead ? 0 : goldAt(gt), isDead: dead, team: 'ORDER',
      championStats: { abilityPower: 0, armor: 72 + level * 4.3, attackDamage: 64 + level * 4.1, attackRange: 525, attackSpeed: 1.02, bonusArmorPenetration: 0, bonusMagicPenetration: 0, critChance: 25, currentHealth: hp, maxHealth: maxHp, magicResist: 30 + level * 1.2, moveSpeed: 335, mana, maxMana, resourceValue: mana, resourceMax: maxMana, tenacity: 0, healthRegenRate: 3.8 },
      abilities: { Q: { abilityLevel: Math.min(5, Math.max(0, level - 1)), displayName: '枪炮交响曲！' }, W: { abilityLevel: level >= 3 ? Math.min(5, Math.max(1, Math.floor((level - 1) / 2))) : 0, displayName: '震荡电磁波！' }, E: { abilityLevel: level >= 4 ? Math.min(5, Math.max(1, Math.floor((level - 2) / 2))) : 0, displayName: '嚼火者手雷！' }, R: { abilityLevel: level >= 6 ? Math.min(3, 1 + Math.floor((level - 6) / 5)) : 0, displayName: '超究极死神飞弹！' }, Passive: { abilityLevel: 1, displayName: '罪恶快感' } },
      fullRunes: { generalRunes: [], keystone: { displayName: '致命节奏' }, primaryRuneTree: { displayName: '精密' }, secondaryRuneTree: { displayName: '启迪' }, statRunes: [] },
      items: itemsAt(gt, true), championName: 'Jinx',
    };
    return {
      activePlayer, allPlayers,
      events: { Events: events },
      gameData: { gameMode: 'CLASSIC', gameTime: gt, mapName: 'Map11', mapNumber: 11, mapTerrain: 'Default' },
    };
  }
}

export const DEMO_META = Object.freeze({ durationWallMs: DEMO_DURATION_WALL_MS, gameSeconds: DEMO_GAME_SECONDS, title: '演示对局 · 合成数据', description: '金克丝下路示例：约 2 分钟无人值守走完 23 分钟的关键警报与赛后复盘。所有数值均为合成，不代表你的真实对局。' });
