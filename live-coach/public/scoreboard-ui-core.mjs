/**
 * 局内计分板 · 召唤师技能点击计时 —— 纯逻辑模块（不依赖 DOM，可在 Node 中直接测试）。
 *
 * 设计：
 * - 只读取 /api/state 的公开数据（snapshot.enemyWatch / snapshot.gameTime / flash）；
 * - 5 名敌方 × 2 个召唤师技能 = 5×2 网格；每个格子对应一个独立计时；
 * - 点击未计时的技能格 → 生成 report 动作（交给 overlay 发 /api/flash）；
 * - 已有计时 → 点击不重复计时，右键/长按 → clear 动作（避免误点后无法恢复）；
 * - 没有可靠对局时钟（gameTime 无效/<=0）或未检测到对局时，visible=false，
 *   不允许渲染可点击的计时空格；
 * - 倒计时只用游戏时钟（flash.gameTime + readyAtGameTime），不读本地 Date.now()。
 */
import { normalizeFlashState, flashTimerView } from './flash-ui-core.mjs';

export const SCOREBOARD_MAX_ENEMIES = 5;
export const SCOREBOARD_SPELLS_PER_ENEMY = 2;

export const SCOREBOARD_SPELL_ICONS = Object.freeze({
  闪现: 'assets/build-icons/spells/4.png',
  引燃: 'assets/build-icons/spells/14.png',
  治疗: 'assets/build-icons/spells/7.png',
  传送: 'assets/build-icons/spells/12.png',
  疾跑: 'assets/build-icons/spells/6.png',
  虚弱: 'assets/build-icons/spells/3.png',
  屏障: 'assets/build-icons/spells/21.png',
  净化: 'assets/build-icons/spells/1.png',
  惩戒: 'assets/build-icons/spells/11.png',
});

const SPELL_ALIASES = Object.freeze({
  闪现: '闪现', flash: '闪现', '4': '闪现',
  引燃: '引燃', 点燃: '引燃', ignite: '引燃', '14': '引燃',
  治疗: '治疗', 治疗术: '治疗', heal: '治疗', '7': '治疗',
  传送: '传送', teleport: '传送', '12': '传送',
  疾跑: '疾跑', 幽灵疾步: '疾跑', ghost: '疾跑', '6': '疾跑',
  虚弱: '虚弱', exhaust: '虚弱', '3': '虚弱',
  屏障: '屏障', barrier: '屏障', '21': '屏障',
  净化: '净化', cleanse: '净化', '1': '净化',
  惩戒: '惩戒', smite: '惩戒', '11': '惩戒',
  清晰术: '清晰术', clarity: '清晰术', '13': '清晰术',
  // 实时接口里人机/升级版召唤师技能会带前缀（如「原初惩戒」「解封的传送」）。
  原初惩戒: '惩戒', 解封的传送: '传送',
});

/** 变体技能名（带前缀/后缀的升级版或原始英文名）按关键词回退到规范名；长别名在前避免误匹配。 */
const SPELL_KEYWORD_ALIASES = [
  ['幽灵疾步', '疾跑'], ['治疗术', '治疗'], ['清晰术', '清晰术'],
  ['闪现', '闪现'], ['引燃', '引燃'], ['点燃', '引燃'], ['治疗', '治疗'], ['传送', '传送'],
  ['疾跑', '疾跑'], ['虚弱', '虚弱'], ['屏障', '屏障'], ['净化', '净化'], ['惩戒', '惩戒'],
  ['teleport', '传送'], ['barrier', '屏障'], ['cleanse', '净化'], ['exhaust', '虚弱'], ['ignite', '引燃'],
  ['clarity', '清晰术'], ['flash', '闪现'], ['ghost', '疾跑'], ['smite', '惩戒'], ['heal', '治疗'],
];

/** 召唤师技能名规整：中文别名/英文/技能 ID → 统一中文名；未知返回空串。 */
export function canonicalSpell(raw) {
  if (raw && typeof raw === 'object') {
    raw = raw.key ?? raw.name ?? raw.spellKey ?? raw.spellName ?? raw.spell ?? raw.id ?? '';
  }
  const key = String(raw ?? '').trim();
  if (!key) return '';
  const exact = SPELL_ALIASES[key] || SPELL_ALIASES[key.toLowerCase()];
  if (exact) return exact;
  const lower = key.toLowerCase();
  const fuzzy = SPELL_KEYWORD_ALIASES.find(([fragment]) => lower.includes(fragment));
  return fuzzy ? fuzzy[1] : '';
}

function iconSrc(value) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  return s.startsWith('/') ? s : '/' + s.replace(/^\.\//, '');
}

function isActiveState(state) {
  return Boolean(state && state.snapshot) && (state.status === 'connected' || (state.mode === 'demo' && state.status === 'demo'));
}

function validGameTime(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function enemyKeyOf(enemy) {
  if (!enemy || typeof enemy !== 'object') return '';
  return String(enemy.unitKey ?? enemy.championId ?? enemy.apiId ?? enemy.enemyId ?? '').trim();
}

/** 从 enemyWatch / enemies 中取 5 名敌方与每人的 2 个召唤师技能（保持原顺序）。 */
function collectEnemies(snapshot) {
  const watchList = Array.isArray(snapshot?.enemyWatch) ? snapshot.enemyWatch : [];
  const enemyList = Array.isArray(snapshot?.enemies) ? snapshot.enemies : [];
  const source = watchList.length ? watchList : enemyList;
  const rows = [];
  const seen = new Set();
  for (const item of source) {
    const enemyId = enemyKeyOf(item);
    if (!enemyId || seen.has(enemyId)) continue;
    seen.add(enemyId);
    const base = enemyList.find(e => e && (
      String(e.championId ?? '') === String(item.championId ?? (item.unitKey ?? ''))
      || (item.apiId && String(e.apiId ?? '') === String(item.apiId))
      || String(e.championId ?? '') === enemyId
    )) || null;
    const rawSummoners = Array.isArray(item.summoners) ? item.summoners : (Array.isArray(base?.summoners) ? base.summoners : []);
    const spells = [];
    const spellSeen = new Set();
    for (const s of rawSummoners) {
      if (spells.length >= SCOREBOARD_SPELLS_PER_ENEMY) break;
      const spellKey = canonicalSpell(s);
      if (!spellKey || spellSeen.has(spellKey)) continue;
      spellSeen.add(spellKey);
      const rawIcon = (s && typeof s === 'object' && (s.icon || s.spellIcon)) || SCOREBOARD_SPELL_ICONS[spellKey] || '';
      spells.push({ spellKey, spellName: spellKey, spellIcon: iconSrc(rawIcon), placeholder: false });
    }
    while (spells.length < SCOREBOARD_SPELLS_PER_ENEMY) {
      spells.push({ spellKey: '', spellName: '', spellIcon: '', placeholder: true });
    }
    rows.push({
      enemyId,
      championId: item.championId ?? base?.championId ?? null,
      name: item.championName || item.name || base?.name || '敌方英雄',
      portrait: iconSrc(item.portrait || base?.portrait || ''),
      position: String(item.position || base?.position || '').toUpperCase(),
      laneLabel: item.laneLabel || base?.laneLabel || '',
      spells,
    });
    if (rows.length >= SCOREBOARD_MAX_ENEMIES) break;
  }
  while (rows.length < SCOREBOARD_MAX_ENEMIES) {
    rows.push({
      enemyId: '', championId: null, name: '', portrait: '', position: '', laneLabel: '',
      placeholder: true,
      spells: [
        { spellKey: '', spellName: '', spellIcon: '', placeholder: true },
        { spellKey: '', spellName: '', spellIcon: '', placeholder: true },
      ],
    });
  }
  return rows;
}

/**
 * 生成计分板 5×2 网格模型。
 * @param {object} state /api/state 返回
 * @param {number} nowMs 仅作为缺少游戏时钟时的旧版墙钟回退；正常倒计时只看 gameTime
 */
export function buildScoreboardModel(state, nowMs = Date.now()) {
  const active = isActiveState(state);
  const snapshot = state?.snapshot || null;
  const gameTime = validGameTime(snapshot?.gameTime);
  const normFlash = normalizeFlashState(state?.flash);
  const sessionId = normFlash?.sessionId || null;
  const clockReliable = gameTime !== null;
  let message = '';
  if (!active) message = '未检测到进行中的对局，计分板计时不可用。';
  else if (!clockReliable) message = '尚未读取到对局时钟（gameTime），计分板点击计时已禁用，等待游戏数据…';
  else if (!sessionId) message = '当前对局尚未就绪，计分板点击计时暂不可用。';
  const visible = active && clockReliable && Boolean(sessionId);

  // 倒计时以当前快照里的 gameData.gameTime 为准；不读本地时钟。
  const viewConstants = normFlash ? { ...normFlash, gameTime: clockReliable ? gameTime : null } : null;
  const baseEnemies = collectEnemies(snapshot || {});
  let timerCount = 0;
  const rows = baseEnemies.map(enemy => {
    if (enemy.placeholder) {
      return {
        ...enemy,
        cells: enemy.spells.map(spell => ({
          ...spell, enemyId: '', timerId: null, timer: null, view: null,
          state: 'disabled', clockText: '', title: '', cellEnabled: false,
        })),
      };
    }
    const cells = enemy.spells.map(spell => {
      if (spell.placeholder) {
        return {
          ...spell, enemyId: enemy.enemyId, timerId: null, timer: null, view: null,
          state: 'disabled', clockText: '', title: '该敌方没有这个召唤师技能', cellEnabled: false,
        };
      }
      const timer = normFlash?.timers.find(t => t && t.enemyId === enemy.enemyId && t.spellKey === spell.spellKey) || null;
      const view = timer ? flashTimerView(timer, nowMs, viewConstants || {}) : null;
      const shown = view && !view.hidden ? view : null;
      const cellEnabled = Boolean(visible && (spell.spellKey && (shown || !timer)));
      if (shown) timerCount += 1;
      const timerId = shown ? timer.id : null;
      const stateName = shown ? shown.state : 'idle';
      const clockText = shown ? (shown.ready ? 'UP' : shown.clock) : '';
      const statusText = shown ? (shown.ready ? '预计可用' : `还剩 ${shown.clock}`) : '未计时';
      const title = `${enemy.name} · ${spell.spellName} · ${statusText}${shown ? '（长按或右键清除）' : '（点击计时）'}`;
      return {
        spellKey: spell.spellKey,
        spellName: spell.spellName,
        spellIcon: spell.spellIcon,
        placeholder: false,
        enemyId: enemy.enemyId,
        timerId,
        timer: shown ? timer : null,
        view: shown,
        state: stateName,
        clockText,
        title,
        cellEnabled,
      };
    });
    return { ...enemy, cells };
  });

  return {
    active,
    visible,
    gameClockReliable: clockReliable,
    gameTime: clockReliable ? gameTime : null,
    sessionId,
    clockBasis: normFlash?.clockBasis || 'game',
    flashVersion: normFlash?.version ?? 0,
    rows,
    timerCount,
    message: visible ? '' : message,
  };
}

function findCell(model, enemyId, spellKey) {
  if (!model || !Array.isArray(model.rows)) return null;
  for (const row of model.rows) {
    if (!row || row.placeholder || String(row.enemyId) !== String(enemyId)) continue;
    for (const cell of row.cells || []) {
      if (cell && !cell.placeholder && cell.spellKey === spellKey) return { row, cell };
    }
  }
  return null;
}

/**
 * 计算一次点击/长按/右键对应的动作。
 * mode: 'click'（左键单击）| 'clear'（右键或长按）
 * 返回：{ type: 'report'|'clear'|'none', payload?, timerId?, reason? }
 */
export function scoreboardAction(model, enemyId, spellKey, mode = 'click') {
  const found = findCell(model, enemyId, spellKey);
  if (!model || !model.visible) return { type: 'none', reason: model?.message || '计分板计时不可用。' };
  if (!found) return { type: 'none', reason: '该敌方或技能不在当前计分板中。' };
  const { row, cell } = found;
  if (mode === 'clear') {
    if (!cell.timerId) return { type: 'none', reason: '这个技能还没有计时，无需清除。' };
    return {
      type: 'clear',
      timerId: cell.timerId,
      enemyId: row.enemyId,
      spellKey: cell.spellKey,
      payload: { action: 'clear_flash', id: cell.timerId },
    };
  }
  if (mode !== 'click') return { type: 'none', reason: '未知操作。' };
  if (cell.timerId) {
    return { type: 'none', reason: `${row.name} 的 ${cell.spellName} 已在计时；长按或右键可清除。`, timerId: cell.timerId };
  }
  if (!cell.spellKey) return { type: 'none', reason: '该技能不可用。' };
  return {
    type: 'report',
    enemyId: row.enemyId,
    spellKey: cell.spellKey,
    payload: { action: 'report_flash', enemyId: row.enemyId, spellKey: cell.spellKey, source: 'scoreboard' },
  };
}

/** 构造发往 /api/flash 的请求体（补齐 sessionId；只允许 report/clear）。 */
export function scoreboardRequestBody(action, sessionId) {
  if (!action || !action.payload) return null;
  if (action.type !== 'report' && action.type !== 'clear') return null;
  if (!sessionId) return null;
  return { ...action.payload, sessionId };
}

/** 游戏时钟文本（未检测到对局时钟时用于主 UI 提示）；返回空串表示正常。 */
export function scoreboardUnavailableText(state) {
  const active = isActiveState(state);
  if (!active) return '未检测到进行中的对局，计分板点击计时不可用。';
  if (validGameTime(state?.snapshot?.gameTime) === null) return '未读取到对局时钟（gameData.gameTime），计分板点击计时已禁用；请进入对局并等待游戏数据。';
  return '';
}
