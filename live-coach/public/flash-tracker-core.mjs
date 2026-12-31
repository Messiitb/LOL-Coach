/**
 * 闪现/召唤师技能冷却计时板块 —— 围绕 lol-cd-tracker（github.com/enwsbayar/lol-cd-tracker）重建的纯逻辑核心。
 *
 * 对应 lol-cd-tracker：
 *  - src/utils/spells.ts：COSMIC_INSIGHT_HASTE=18 / IONIAN_BOOTS_HASTE=12 / calcCooldown(base, haste) = round(base * 100 / (100 + haste))
 *  - components/EnemyCard.tsx：5 名敌人按 TOP/JG/MID/ADC/SUP 排列，每人 2 个技能槽 + 星界洞悉/明朗之靴开关 + ⚡急速显示
 *  - components/SpellSlot.tsx：空闲显示基础冷却 / 点击开始倒计时 / 冷却中显示 MM:SS / 结束时显示 ✓ 可用
 *  - components/SpellSelector.tsx：每个技能槽可切换召唤师技能
 *  - context/SettingsContext.tsx：技能冷却表与界面缩放（0.5–1.5，默认 1.0）
 *
 * 不依赖 DOM，可在 Node 中直接测试。服务端 /api/flash 仍是唯一权威计时状态（游戏时钟、到期后 5 秒收起等规则不变）。
 */
import { flashTimerView } from './flash-ui-core.mjs';

export const COSMIC_INSIGHT_HASTE = 18;
export const IONIAN_BOOTS_HASTE = 12;

export const TRACKER_LANES = Object.freeze(['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']);
export const TRACKER_LANE_BADGE = Object.freeze({ TOP: 'TOP', JUNGLE: 'JG', MIDDLE: 'MID', BOTTOM: 'ADC', UTILITY: 'SUP' });
export const TRACKER_LANE_LABEL = Object.freeze({ TOP: '上单', JUNGLE: '打野', MIDDLE: '中单', BOTTOM: '下路', UTILITY: '辅助' });
const LANE_ALIASES = Object.freeze({
  TOP: 'TOP', 上单: 'TOP',
  JUNGLE: 'JUNGLE', JGL: 'JUNGLE', JG: 'JUNGLE', 打野: 'JUNGLE',
  MIDDLE: 'MIDDLE', MID: 'MIDDLE', 中单: 'MIDDLE',
  BOTTOM: 'BOTTOM', BOT: 'BOTTOM', ADC: 'BOTTOM', 下路: 'BOTTOM',
  UTILITY: 'UTILITY', SUP: 'UTILITY', SUPPORT: 'UTILITY', 辅助: 'UTILITY',
});

/** 与 src/flash-timers.mjs SUMMONER_SPELLS 保持一致（中文规范名 / 本地图标 / 基础冷却秒 / 兜底 emoji）。 */
export const TRACKER_SPELLS = Object.freeze([
  { key: '闪现', id: 4, icon: '/assets/build-icons/spells/4.png', baseCooldownSec: 300, emoji: '⚡' },
  { key: '引燃', id: 14, icon: '/assets/build-icons/spells/14.png', baseCooldownSec: 180, emoji: '🔥' },
  { key: '传送', id: 12, icon: '/assets/build-icons/spells/12.png', baseCooldownSec: 360, emoji: '🌀' },
  { key: '治疗', id: 7, icon: '/assets/build-icons/spells/7.png', baseCooldownSec: 240, emoji: '💚' },
  { key: '疾跑', id: 6, icon: '/assets/build-icons/spells/6.png', baseCooldownSec: 210, emoji: '👻' },
  { key: '虚弱', id: 3, icon: '/assets/build-icons/spells/3.png', baseCooldownSec: 210, emoji: '🌑' },
  { key: '净化', id: 1, icon: '/assets/build-icons/spells/1.png', baseCooldownSec: 210, emoji: '✨' },
  { key: '屏障', id: 21, icon: '/assets/build-icons/spells/21.png', baseCooldownSec: 180, emoji: '🛡' },
  { key: '惩戒', id: 11, icon: '/assets/build-icons/spells/11.png', baseCooldownSec: 15, emoji: '⚔️' },
]);

export const TRACKER_STORAGE_KEY = 'lolcoach-flash-tracker-v1';
export const TRACKER_DEFAULT_SPELLS = Object.freeze(['闪现', '引燃']);
/** 分路默认双招：打野默认带惩戒（旧版所有路统一「闪现+引燃」的默认值按未自定义迁移）。 */
export const TRACKER_LANE_DEFAULT_SPELLS = Object.freeze({
  TOP: Object.freeze(['闪现', '引燃']),
  JUNGLE: Object.freeze(['闪现', '惩戒']),
  MIDDLE: Object.freeze(['闪现', '引燃']),
  BOTTOM: Object.freeze(['闪现', '引燃']),
  UTILITY: Object.freeze(['闪现', '引燃']),
});
export function trackerLaneDefaultSpells(lane) {
  return TRACKER_LANE_DEFAULT_SPELLS[String(lane ?? '').toUpperCase()] ?? TRACKER_DEFAULT_SPELLS;
}
export const TRACKER_SCALE_DEFAULT = 1;
export const TRACKER_SCALE_MIN = 0.5;
export const TRACKER_SCALE_MAX = 1.5;

const spellByKey = new Map(TRACKER_SPELLS.map(spell => [spell.key, spell]));
const spellByLower = new Map(TRACKER_SPELLS.map(spell => [spell.key.toLowerCase(), spell]));

/** 查技能定义；支持英文别名回退（闪现/flash、引燃/ignite 等）。未知返回 null。 */
export function trackerSpell(key) {
  const text = String(key ?? '').trim();
  if (!text) return null;
  const exact = spellByKey.get(text) || spellByLower.get(text.toLowerCase());
  if (exact) return exact;
  const alias = {
    flash: '闪现', ignite: '引燃', teleport: '传送', heal: '治疗', ghost: '疾跑', exhaust: '虚弱',
    cleanse: '净化', barrier: '屏障', smite: '惩戒', 治疗术: '治疗', 幽灵疾步: '疾跑',
    // 实时接口/存档里偶尔出现原始名（rawDisplayName，如 SummonerSmite / SummonerFlash）
    summonerflash: '闪现', summonerignite: '引燃', summonerteleport: '传送', summonerheal: '治疗',
    summonerghost: '疾跑', summonerexhaust: '虚弱', summonercleanse: '净化', summonerbarrier: '屏障', summonersmite: '惩戒',
    // 人机/升级版召唤师技能名（如「原初惩戒」「解封的传送」）
    原初惩戒: '惩戒', 解封的传送: '传送',
  };
  const mapped = alias[text.toLowerCase()] || alias[text];
  if (mapped) return spellByKey.get(mapped) || null;
  // 带前缀/后缀的变体名（含英文原始名）按关键词回退，避免升级版技能让双招图标/计时查不到定义。
  const lower = text.toLowerCase();
  const byKey = TRACKER_SPELLS.find(spell => lower.includes(spell.key.toLowerCase()));
  if (byKey) return byKey;
  const byEn = [
    ['teleport', '传送'], ['barrier', '屏障'], ['cleanse', '净化'], ['exhaust', '虚弱'], ['ignite', '引燃'],
    ['clarity', '清晰术'], ['flash', '闪现'], ['ghost', '疾跑'], ['smite', '惩戒'], ['heal', '治疗'],
  ].find(([fragment]) => lower.includes(fragment));
  return byEn ? (spellByKey.get(byEn[1]) || null) : null;
}

/** 与 lol-cd-tracker computeHaste 相同：星界洞悉 +18，明朗之靴 +12。 */
export function computeHaste(cosmicInsight, ionianBoots) {
  return (cosmicInsight ? COSMIC_INSIGHT_HASTE : 0) + (ionianBoots ? IONIAN_BOOTS_HASTE : 0);
}

/** 与 lol-cd-tracker calcCooldown 相同：Math.round(base * 100 / (100 + haste))。 */
export function calcCooldown(baseCooldownSec, haste) {
  const base = Number(baseCooldownSec);
  const safeBase = Number.isFinite(base) && base > 0 ? base : 300;
  const h = Math.max(0, Number(haste) || 0);
  return Math.round(safeBase * (100 / (100 + h)));
}

/** 与 lol-cd-tracker formatTime 相同语义：秒 → "MM:SS"（分钟补零，与局内计时列表风格统一）。 */
export function formatTrackerTime(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

export function normalizeLanePosition(value) {
  const text = String(value ?? '').trim().toUpperCase();
  return LANE_ALIASES[text] || '';
}

export function defaultTrackerConfig() {
  const lanes = {};
  for (const lane of TRACKER_LANES) lanes[lane] = { spells: [...trackerLaneDefaultSpells(lane)], cosmicInsight: false, ionianBoots: false };
  return { scale: TRACKER_SCALE_DEFAULT, lanes };
}

/** 校验并规整一份配置（localStorage 读出的内容可能是旧版/脏数据）。永远返回合法完整配置。 */
export function normalizeTrackerConfig(raw) {
  const base = defaultTrackerConfig();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const scaleNum = Number(raw.scale);
  if (Number.isFinite(scaleNum)) {
    base.scale = Math.min(TRACKER_SCALE_MAX, Math.max(TRACKER_SCALE_MIN, Math.round(scaleNum * 100) / 100));
  }
  const rawLanes = raw.lanes && typeof raw.lanes === 'object' && !Array.isArray(raw.lanes) ? raw.lanes : {};
  for (const lane of TRACKER_LANES) {
    const src = rawLanes[lane];
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
    const laneDefaults = trackerLaneDefaultSpells(lane);
    const srcSpells = Array.isArray(src.spells) ? src.spells : [];
    let spells = [0, 1].map(i => {
      const found = trackerSpell(srcSpells[i]);
      return found ? found.key : laneDefaults[i];
    });
    // 旧版每路统一默认「闪现+引燃」；主窗口已没有编辑入口，旧默认值按未自定义处理，打野位迁移为「闪现+惩戒」。
    if (lane === 'JUNGLE' && spells[0] === '闪现' && spells[1] === '引燃') spells = ['闪现', '惩戒'];
    base.lanes[lane] = {
      spells,
      cosmicInsight: Boolean(src.cosmicInsight),
      ionianBoots: Boolean(src.ionianBoots),
    };
  }
  return base;
}

export function loadTrackerConfig(storage) {
  try {
    const raw = storage && typeof storage.getItem === 'function' ? storage.getItem(TRACKER_STORAGE_KEY) : null;
    return raw ? normalizeTrackerConfig(JSON.parse(raw)) : defaultTrackerConfig();
  } catch { return defaultTrackerConfig(); }
}

export function saveTrackerConfig(storage, config) {
  const normalized = normalizeTrackerConfig(config);
  try {
    if (storage && typeof storage.setItem === 'function') storage.setItem(TRACKER_STORAGE_KEY, JSON.stringify(normalized));
  } catch { /* 忽略存储失败（隐私模式/配额） */ }
  return normalized;
}

function findWatch(enemy, watchList) {
  if (!enemy) return null;
  const enemyKey = enemy.championId != null ? String(enemy.championId) : '';
  const enemyApi = enemy.apiId != null ? String(enemy.apiId) : '';
  return watchList.find(w => w && (
    (enemyKey && (String(w.unitKey) === enemyKey || String(w.championId) === enemyKey))
    || (enemyApi && (String(w.apiId) === enemyApi || String(w.unitKey) === enemyApi))
  )) || null;
}

function findTimer(timers, enemyId, spellKey) {
  if (!enemyId) return null;
  let best = null;
  for (const t of timers) {
    if (!t || String(t.enemyId ?? '') !== enemyId) continue;
    const names = [t.spellKey, t.spellName].map(v => String(v ?? '').trim());
    const hit = names.some(n => n === spellKey) || names.some(n => trackerSpell(n)?.key === spellKey);
    if (!hit) continue;
    const rank = Number.isFinite(Number(t.readyAtGameTime)) ? Number(t.readyAtGameTime) : (Number(t.expiresAt) || 0);
    if (!best || rank >= (Number.isFinite(Number(best.readyAtGameTime)) ? Number(best.readyAtGameTime) : (Number(best.expiresAt) || 0))) best = t;
  }
  return best;
}

/**
 * 构建 5 路 lol-cd-tracker 模型。
 * @param {object} input
 * @param {object} [input.config] 用户配置（每路两个技能、CI/IB、缩放）
 * @param {object} [input.snapshot] /api/state 的 snapshot（enemies / enemyWatch）
 * @param {object} [input.flash] /api/state 的 flash（服务端权威计时）
 * @param {number} [input.now] 墙钟毫秒（本地兜底计时/旧版回退用）
 * @param {object} [input.localTimers] 无对局会话时的本地兜底计时：{ "LANE:0": { readyAt } }
 * @param {number} [input.readyDisplayMs] 本地兜底到期后 ✓ 停留时间（默认 5000，规则与服务端一致）
 */
export function buildTrackerModel({ config, snapshot, flash, now = Date.now(), localTimers = null, readyDisplayMs = 5000 } = {}) {
  const cfg = normalizeTrackerConfig(config);
  const enemies = Array.isArray(snapshot?.enemies) ? snapshot.enemies : [];
  const watchList = Array.isArray(snapshot?.enemyWatch) ? snapshot.enemyWatch : [];
  const timers = Array.isArray(flash?.timers) ? flash.timers : [];
  const sessionId = (typeof flash?.sessionId === 'string' && flash.sessionId) ? flash.sessionId : null;
  const holdMs = Number.isFinite(Number(readyDisplayMs)) ? Math.max(0, Number(readyDisplayMs)) : 5000;

  // 分路匹配：先按 position 一一对应，剩下的敌人按顺序补位，保证始终展示 5 路。
  const laneEnemy = {};
  const used = new Set();
  for (const lane of TRACKER_LANES) {
    const idx = enemies.findIndex((e, i) => e && !used.has(i) && normalizeLanePosition(e.position) === lane);
    if (idx >= 0) { laneEnemy[lane] = enemies[idx]; used.add(idx); }
  }
  const rest = enemies.map((_, i) => i).filter(i => !used.has(i));
  for (const lane of TRACKER_LANES) {
    if (!laneEnemy[lane] && rest.length) laneEnemy[lane] = enemies[rest.shift()];
  }

  const lanes = TRACKER_LANES.map(lane => {
    const laneCfg = cfg.lanes[lane];
    const enemy = laneEnemy[lane] || null;
    const watch = findWatch(enemy, watchList);
    const enemyId = enemy ? (watch?.unitKey ? String(watch.unitKey) : String(enemy.championId ?? enemy.apiId ?? '')) : '';
    const haste = computeHaste(laneCfg.cosmicInsight, laneCfg.ionianBoots);
    const watchSummoners = Array.isArray(watch?.summoners) ? watch.summoners : [];
    const laneDefaults = trackerLaneDefaultSpells(lane);
    const observedSlots = [0, 1].map(slot => {
      const entry = watchSummoners[slot];
      const observedRaw = entry && typeof entry === 'object' ? (entry.key || entry.name) : '';
      return trackerSpell(observedRaw);
    });
    // 实时接口偶尔把两个召唤师技能槽都给成同一个（例如人机 bot 数据）——整对观测不可信，按分路默认回退。
    const observedPairDuplicated = Boolean(observedSlots[0] && observedSlots[1] && observedSlots[0].key === observedSlots[1].key);
    const observed = observedPairDuplicated ? [null, null] : observedSlots;
    const configured = [0, 1].map(slot => trackerSpell(laneCfg.spells[slot]) || trackerSpell(laneDefaults[slot]) || TRACKER_SPELLS[slot === 1 ? 1 : 0]);
    const picked = [0, 1].map(slot => observed[slot] || configured[slot]);
    if (picked[0].key === picked[1].key) {
      // 两槽不展示同一个技能：把未观测的那个槽换成该路默认中不同的技能（如打野的惩戒→闪现）。
      for (const slot of [1, 0]) {
        if (observed[slot]) continue;
        const other = picked[1 - slot].key;
        const alt = [trackerSpell(laneDefaults[0]), trackerSpell(laneDefaults[1]), ...TRACKER_SPELLS].find(s => s && s.key !== other);
        if (alt) { picked[slot] = alt; break; }
      }
    }
    const spells = [0, 1].map(slot => {
      const observedSpell = observed[slot];
      const spell = picked[slot];
      const baseCooldownSec = spell.baseCooldownSec;
      const cooldownSec = calcCooldown(baseCooldownSec, haste);

      let status = 'idle';
      let clock = `${cooldownSec}s`;
      let remainingSec = 0;
      let urgent = false;
      let timerId = '';
      let revision = 0;
      let timerCooldownSec = 0;

      if (sessionId) {
        // 有对局会话：只认服务端 /api/flash 的权威计时（游戏时钟）。
        const matched = findTimer(timers, enemyId, spell.key);
        if (matched) {
          const view = flashTimerView(matched, now, flash);
          if (!view.hidden) {
            timerId = String(matched.id || '');
            revision = Number(matched.revision) || 0;
            timerCooldownSec = Number(matched.cooldownSec) || cooldownSec;
            if (view.ready) { status = 'ready'; clock = '✓'; }
            else { status = 'cooling'; clock = view.clock; remainingSec = view.remainingSec; urgent = Boolean(view.urgent); }
          }
        }
      } else if (localTimers) {
        // 没有对局会话时：主窗口本地兜底计时（lol-cd-tracker 的点击开始方式）。
        const local = localTimers[`${lane}:${slot}`];
        const readyAt = Number(local?.readyAt);
        if (Number.isFinite(readyAt) && readyAt > 0) {
          if (readyAt > now) {
            remainingSec = Math.max(1, Math.ceil((readyAt - now) / 1000));
            status = 'cooling';
            clock = formatTrackerTime(remainingSec);
            urgent = remainingSec <= 15;
          } else if (readyAt + holdMs > now) {
            status = 'ready';
            clock = '✓';
          }
        }
      }

      return {
        enemyId, slot, spellKey: spell.key, spellName: spell.key, icon: spell.icon, emoji: spell.emoji,
        baseCooldownSec, haste, cooldownSec,
        status, clock, remainingSec, urgent, timerId, revision, timerCooldownSec,
        idleClock: formatTrackerTime(cooldownSec), observed: Boolean(observedSpell),
      };
    });
    return {
      lane, badge: TRACKER_LANE_BADGE[lane], label: TRACKER_LANE_LABEL[lane],
      enemyId, hasEnemy: Boolean(enemy),
      championId: enemy?.championId ?? null, apiId: enemy?.apiId ?? null,
      name: (enemy && (enemy.name || watch?.name)) || watch?.name || '',
      portrait: (enemy && enemy.portrait) || watch?.portrait || '',
      alive: enemy ? !enemy.isDead : true,
      spells,
      haste, cosmicInsight: laneCfg.cosmicInsight, ionianBoots: laneCfg.ionianBoots,
    };
  });

  return { lanes, scale: cfg.scale, sessionId, config: cfg };
}
