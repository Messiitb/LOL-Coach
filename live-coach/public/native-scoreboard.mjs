/**
 * 原生 TAB 计分板 · 点击观察 —— 纯逻辑模块（不依赖 DOM，可在 Node 中直接测试）。
 *
 * 背景：
 * - 全屏浮层始终鼠标穿透，不再绘制任何会遮挡游戏计分板的窗口；
 * - 桌面端在按住 Tab 且游戏在前台时，用全局鼠标按键状态观察左/右键点击（不吞点击，游戏照常收到点击）；
 * - 桌面端把点击坐标、浮层宽高、game.cfg 的 HUD.GlobalScale / MirroredScoreboard 发到页面；
 * - 本模块按原生 TAB 计分板几何（TrueMain 实测公式 + 1920×1080 截图测量）计算
 *   敌方 5 人 × 2 个召唤师技能的命中框，生成现有 /api/flash 的 report_flash / clear_flash 动作。
 *
 * 几何（沿用 TrueMain `scoreboardRows` 的公式结构；基数按 2026-12-30 03:19 的
 * 1920×1080 实机截图、GlobalScale=0.05 / MirroredScoreboard=1 重新标定）：
 *   unit = min(h/1080, w/1920)
 *   growth = 1 + 0.52 * clamp(globalScale, 0, 1)
 *   pitch = 74.0741 * growth * unit      （0.05 时 76.0px：行心 349/425/501/577/653，行顶 311）
 *   bottom = h/2 + 151 * unit            （实测行 5 底边 691）
 *   top = bottom - 5 * pitch             （0.05 时 311）
 *   centreX = w/2, width = 1125.731 * growth * unit （0.05 时 1155，左缘 382.5）
 * 实测意义：旧基数在 0.05 下只给出 pitch 68.13、行顶 352.17，整行错位且点行首直接漏判。
 * 蓝队（ORDER）在左、红队（CHAOS）在右；每队 5 行按 TOP/JUNGLE/MIDDLE/BOTTOM/UTILITY 排序。
 * MirroredScoreboard 只影响左队行内排列（行内从右向左，图标簇靠近中线），不影响队伍左右与行序。
 *
 * 倒计时只用游戏时钟（服务端 flash 中的 gameTime / readyAtGameTime），本模块不读 Date.now()。
 */
import { normalizeFlashState, flashTimerView } from './flash-ui-core.mjs';
import { canonicalSpell, SCOREBOARD_SPELL_ICONS, SCOREBOARD_SPELLS_PER_ENEMY } from './scoreboard-ui-core.mjs';

export const NATIVE_SCOREBOARD_GEOMETRY = Object.freeze({
  // 2026-12-30 实机截图（1920×1080，GlobalScale=0.05，MirroredScoreboard=1）标定：
  // rowHeight 74.0741 × 1.026 = 76.0px；panelWidth 1125.731 × 1.026 = 1155px。
  rowHeight: 74.0741,
  bottomOffset: 151,
  panelWidth: 1125.731,
  baseWidth: 1920,
  baseHeight: 1080,
  scaleGrowth: 0.52,
  // 行内两枚召唤师技能上下堆叠：实测上图标占行高 0.16–0.49（c-26..c-1），
  // 下图标占 0.51–0.84（c+1..c+26），两图标关于行中心对称、间隙在行中心。
  // 命中框覆盖整行高度、以行中心 0.5 为分界（按行高 pitch 的比例），
  // 避免点在下图标顶部却命中上格，也避免点到图标边缘漏判。
  iconTopFrom: 0,
  iconTopTo: 0.5,
  iconBottomFrom: 0.5,
  iconBottomTo: 1,
  // 右侧（红队）技能列距屏幕中线的水平范围：实测图标 x=969..994（0.12–0.45 个行高），
  // 取 0.07–0.48 留 2–4px 边缘容差，不与中线左侧或右侧符文列(≈1000+)重叠。
  rightFromCentre: 0.07,
  rightToCentre: 0.48,
  // 左侧（蓝队）未镜像时技能列距面板左缘的水平范围（无实机截图，保留旧相对位置）
  leftFromPanelEdge: 0.50,
  leftToPanelEdge: 0.94,
  // 左侧（蓝队）镜像时技能列距屏幕中线的水平范围：实测图标 x=925..951（-0.46..-0.12 个行高），
  // 与右侧对称取 -0.48..-0.07（负值即中线左侧）。
  leftMirrorFromCentre: -0.48,
  leftMirrorToCentre: -0.07,
});

export const LANE_ORDER = Object.freeze({ TOP: 0, JUNGLE: 1, MIDDLE: 2, BOTTOM: 3, UTILITY: 4 });
export const LANE_LABELS = Object.freeze({ TOP: '上单', JUNGLE: '打野', MIDDLE: '中单', BOTTOM: '下路', UTILITY: '辅助' });

function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function validGameTime(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function isActiveState(state) {
  return Boolean(state && state.snapshot) && (state.status === 'connected' || (state.mode === 'demo' && state.status === 'demo'));
}

function iconSrc(value) {
  const s = String(value ?? '').trim();
  if (!s) return '';
  return s.startsWith('/') ? s : '/' + s.replace(/^\.\//, '');
}

/**
 * 根据浮层（= 游戏窗口）尺寸与游戏 HUD 设置计算原生 TAB 计分板几何。
 * @returns {null | {width,height,unit,growth,pitch,panelTop,panelBottom,centreX,panelWidth,mirrored}}
 */
export function computeScoreboardGeometry(input) {
  const width = Number(input && input.width);
  const height = Number(input && input.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 64 || height < 64) return null;
  const g = NATIVE_SCOREBOARD_GEOMETRY;
  const unit = Math.min(height / g.baseHeight, width / g.baseWidth);
  if (!(unit > 0)) return null;
  const globalScale = clamp(input && input.globalScale, 0, 1);
  const mirrored = Boolean(input && (input.mirrored ?? input.mirror));
  const growth = 1 + g.scaleGrowth * globalScale;
  const pitch = g.rowHeight * growth * unit;
  const panelBottom = height / 2 + g.bottomOffset * unit;
  const panelTop = panelBottom - 5 * pitch;
  return {
    width,
    height,
    unit,
    growth,
    pitch,
    panelTop,
    panelBottom,
    centreX: width / 2,
    panelWidth: g.panelWidth * growth * unit,
    globalScale,
    mirrored,
  };
}

function findWatch(enemy, watchList) {
  const championId = enemy && enemy.championId != null ? String(enemy.championId) : '';
  const apiId = enemy && enemy.apiId != null ? String(enemy.apiId) : '';
  for (const w of watchList) {
    if (!w || typeof w !== 'object') continue;
    if (championId && (String(w.unitKey ?? '') === championId || String(w.championId ?? '') === championId)) return w;
    if (apiId && (String(w.apiId ?? '') === apiId || String(w.unitKey ?? '') === apiId)) return w;
  }
  return null;
}

function spellIconOf(spell, spellKey) {
  if (spell && typeof spell === 'object' && (spell.icon || spell.spellIcon)) return iconSrc(spell.icon || spell.spellIcon);
  return iconSrc(SCOREBOARD_SPELL_ICONS[spellKey] || '');
}

function collectSpells(enemy, watch) {
  const raw = Array.isArray(watch && watch.summoners) ? watch.summoners
    : (Array.isArray(enemy && enemy.summoners) ? enemy.summoners : []);
  const spells = [];
  const seen = new Set();
  // 原生计分板行内上格为 summonerSpellOne（第一个技能），下格为 summonerSpellTwo（第二个技能）。
  // 必须按原始槽位逐个落位：无法识别或重复的技能占住自己的槽（disabled），不能把后面的技能前移换格，
  // 否则玩家点真实位置的闪现会落到 placeholder 上「点了没反应」。
  for (let slot = 0; slot < SCOREBOARD_SPELLS_PER_ENEMY; slot += 1) {
    const s = raw[slot];
    const spellKey = s === undefined || s === null ? '' : canonicalSpell(s);
    if (!spellKey || seen.has(spellKey)) {
      spells.push({ slot, spellKey: '', spellName: '', spellIcon: '', placeholder: true });
      continue;
    }
    seen.add(spellKey);
    spells.push({
      slot,
      spellKey,
      spellName: spellKey,
      spellIcon: spellIconOf(s, spellKey),
      placeholder: false,
    });
  }
  return spells;
}

function sideOfEnemy(enemy, ownTeam) {
  const team = String(enemy && enemy.team || '').toUpperCase();
  if (team === 'ORDER') return 'left';
  if (team === 'CHAOS') return 'right';
  const own = String(ownTeam || '').toUpperCase();
  if (own === 'ORDER') return 'right';
  if (own === 'CHAOS') return 'left';
  return 'right';
}

function collectEnemyRows(snapshot) {
  const enemies = Array.isArray(snapshot && snapshot.enemies) ? snapshot.enemies.filter(Boolean) : [];
  const watchList = Array.isArray(snapshot && snapshot.enemyWatch) ? snapshot.enemyWatch.filter(Boolean) : [];
  const source = enemies.length ? enemies : watchList;
  const ownTeam = snapshot && snapshot.own ? snapshot.own.team : '';
  const rows = [];
  const seen = new Set();
  source.forEach((enemy, index) => {
    const watch = enemies.length ? findWatch(enemy, watchList) : (enemy && typeof enemy === 'object' ? enemy : null);
    const championId = (enemy && enemy.championId != null ? enemy.championId : null);
    const apiId = (enemy && enemy.apiId != null ? enemy.apiId : (watch && watch.apiId != null ? watch.apiId : null));
    const enemyId = String((watch && watch.unitKey) ?? championId ?? apiId ?? (enemy && enemy.unitKey) ?? '').trim();
    if (!enemyId || seen.has(enemyId)) return;
    seen.add(enemyId);
    const position = String((enemy && enemy.position) || (watch && watch.position) || '').toUpperCase();
    rows.push({
      enemyId,
      championId,
      apiId,
      name: (watch && (watch.championName || watch.name)) || (enemy && enemy.name) || '敌方英雄',
      portrait: iconSrc((watch && watch.portrait) || (enemy && enemy.portrait) || ''),
      position,
      laneLabel: LANE_LABELS[position] || '分路未知',
      side: sideOfEnemy(enemy, ownTeam),
      order: Object.prototype.hasOwnProperty.call(LANE_ORDER, position) ? LANE_ORDER[position] : 99,
      originalIndex: index,
      spells: collectSpells(enemy, watch),
    });
    if (rows.length >= 5) return;
  });
  rows.sort((a, b) => (a.order - b.order) || (a.originalIndex - b.originalIndex));
  return rows;
}

/**
 * 生成原生计分板命中模型。
 * @param {object} state /api/state 返回
 * @param {{width:number,height:number,globalScale?:number,mirrored?:boolean}} geometryInput 桌面端发来的浮层尺寸与 HUD 设置
 * @param {number} nowMs 仅用于缺少游戏时钟时的旧墙钟回退；正常倒计时只看 gameTime
 */
export function buildNativeScoreboardModel(state, geometryInput, nowMs = 0) {
  const active = isActiveState(state);
  const snapshot = state && state.snapshot ? state.snapshot : null;
  const gameTime = validGameTime(snapshot && snapshot.gameTime);
  const normFlash = normalizeFlashState(state && state.flash);
  const sessionId = normFlash && normFlash.sessionId ? normFlash.sessionId : null;
  const geometry = computeScoreboardGeometry(geometryInput);
  let message = '';
  if (!active) message = '未检测到进行中的对局，计分板点击计时不可用。';
  else if (gameTime === null) message = '尚未读取到对局时钟（gameTime），计分板点击计时已禁用，等待游戏数据…';
  else if (!sessionId) message = '当前对局尚未就绪，计分板点击计时暂不可用。';
  else if (!geometry) message = '浮层尺寸无效，计分板点击计时暂不可用。';
  const visible = active && gameTime !== null && Boolean(sessionId) && Boolean(geometry);

  const viewConstants = normFlash ? { ...normFlash, gameTime } : { gameTime };
  const timers = normFlash && Array.isArray(normFlash.timers) ? normFlash.timers : [];
  const sideCounters = { left: 0, right: 0 };
  let timerCount = 0;
  const rows = [];
  if (geometry) {
    for (const base of collectEnemyRows(snapshot || {})) {
      const sideIndex = sideCounters[base.side]++;
      if (sideIndex >= 5) continue;
      const rowTop = geometry.panelTop + sideIndex * geometry.pitch;
      const P = geometry.pitch;
      const cells = base.spells.map((spell, slot) => {
        const y0 = rowTop + (slot === 0 ? NATIVE_SCOREBOARD_GEOMETRY.iconTopFrom : NATIVE_SCOREBOARD_GEOMETRY.iconBottomFrom) * P;
        const y1 = rowTop + (slot === 0 ? NATIVE_SCOREBOARD_GEOMETRY.iconTopTo : NATIVE_SCOREBOARD_GEOMETRY.iconBottomTo) * P;
        let x0;
        let x1;
        if (base.side === 'right') {
          x0 = geometry.centreX + NATIVE_SCOREBOARD_GEOMETRY.rightFromCentre * P;
          x1 = geometry.centreX + NATIVE_SCOREBOARD_GEOMETRY.rightToCentre * P;
        } else if (geometry.mirrored) {
          x0 = geometry.centreX + NATIVE_SCOREBOARD_GEOMETRY.leftMirrorFromCentre * P;
          x1 = geometry.centreX + NATIVE_SCOREBOARD_GEOMETRY.leftMirrorToCentre * P;
        } else {
          const panelLeft = geometry.centreX - geometry.panelWidth / 2;
          x0 = panelLeft + NATIVE_SCOREBOARD_GEOMETRY.leftFromPanelEdge * P;
          x1 = panelLeft + NATIVE_SCOREBOARD_GEOMETRY.leftToPanelEdge * P;
        }
        const rect = { left: x0, top: y0, right: x1, bottom: y1 };
        if (spell.placeholder) {
          return {
            ...spell,
            enemyId: base.enemyId,
            rect,
            timerId: null,
            timer: null,
            view: null,
            state: 'disabled',
            clockText: '',
            hit: false,
          };
        }
        const timer = timers.find(t => t && String(t.enemyId) === base.enemyId && (t.spellKey || t.spellName) === spell.spellKey) || null;
        const view = timer ? flashTimerView(timer, nowMs, viewConstants) : null;
        const shown = view && !view.hidden ? view : null;
        if (shown) timerCount += 1;
        return {
          ...spell,
          enemyId: base.enemyId,
          rect,
          timerId: timer ? timer.id : null,
          timer,
          view: shown,
          state: shown ? shown.state : 'idle',
          clockText: shown ? (shown.ready ? 'UP' : shown.clock) : '',
          hit: Boolean(visible && spell.spellKey),
        };
      });
      rows.push({
        index: sideIndex,
        enemyId: base.enemyId,
        championId: base.championId,
        name: base.name,
        portrait: base.portrait,
        position: base.position,
        laneLabel: base.laneLabel,
        side: base.side,
        rowTop,
        rowBottom: rowTop + P,
        cells,
      });
    }
  }

  return {
    active,
    visible,
    gameTime,
    sessionId,
    geometry,
    rows,
    timerCount,
    message: visible ? '' : message,
    // 兼容旧字段名（测试/调用方可读 rows）
    enemies: rows,
  };
}

/** 命中测试：返回命中的 { row, cell }（占位格不算命中）。坐标单位为浮层/CSS 像素。 */
export function hitTestNativeScoreboard(model, x, y) {
  const px = Number(x);
  const py = Number(y);
  if (!model || !Array.isArray(model.rows) || !Number.isFinite(px) || !Number.isFinite(py)) return null;
  for (const row of model.rows) {
    if (!row || !Array.isArray(row.cells)) continue;
    for (const cell of row.cells) {
      if (!cell || cell.placeholder || !cell.spellKey || !cell.rect) continue;
      const r = cell.rect;
      if (px >= r.left && px <= r.right && py >= r.top && py <= r.bottom) return { row, cell };
    }
  }
  return null;
}

/**
 * 计算一次原生计分板点击对应的动作。
 * @param {object} model buildNativeScoreboardModel 的结果
 * @param {number} x 浮层内 x（CSS px）
 * @param {number} y 浮层内 y（CSS px）
 * @param {string} button 'left'|'l'|'click'（左键计时）| 'right'|'r'|'clear'（右键清除）
 */
export function nativeScoreboardAction(model, x, y, button = 'left') {
  if (!model || !model.visible) {
    return { type: 'none', miss: false, reason: (model && model.message) || '计分板点击计时不可用。' };
  }
  const btn = String(button || 'left').toLowerCase();
  const clearing = btn === 'right' || btn === 'r' || btn === 'clear';
  const hit = hitTestNativeScoreboard(model, x, y);
  if (!hit) return { type: 'none', miss: true, reason: '' };
  const { row, cell } = hit;
  if (clearing) {
    if (!cell.timerId) return { type: 'none', miss: false, row, cell, reason: `${row.name} 的 ${cell.spellName} 还没有计时。` };
    return {
      type: 'clear',
      row,
      cell,
      enemyId: row.enemyId,
      spellKey: cell.spellKey,
      timerId: cell.timerId,
      payload: { action: 'clear_flash', id: cell.timerId },
    };
  }
  if (cell.timerId) {
    return {
      type: 'none',
      miss: false,
      already: true,
      row,
      cell,
      timerId: cell.timerId,
      reason: `${row.name} 的 ${cell.spellName} 正在计时；右键可清除。`,
    };
  }
  return {
    type: 'report',
    row,
    cell,
    enemyId: row.enemyId,
    spellKey: cell.spellKey,
    payload: { action: 'report_flash', enemyId: row.enemyId, spellKey: cell.spellKey, source: 'scoreboard' },
  };
}

/** 构造发往 /api/flash 的请求体（补齐 sessionId；只允许 report/clear）。 */
export function nativeScoreboardRequestBody(action, sessionId) {
  if (!action || !action.payload) return null;
  if (action.type !== 'report' && action.type !== 'clear') return null;
  if (!sessionId) return null;
  return { ...action.payload, sessionId };
}

/** 解析桌面端消息 `overlay-scoreboard-click:<l|r>:<x>,<y>,<w>,<h>,<scale>,<0|1>`。 */
export function parseScoreboardClickMessage(message) {
  const text = String(message ?? '');
  const prefix = 'overlay-scoreboard-click:';
  if (!text.startsWith(prefix)) return null;
  const rest = text.slice(prefix.length);
  const parts = rest.split(':');
  if (parts.length !== 2) return null;
  const button = parts[0] === 'r' ? 'right' : (parts[0] === 'l' ? 'left' : '');
  if (!button) return null;
  const nums = parts[1].split(',').map(Number);
  if (nums.length !== 6 || !nums.every(Number.isFinite)) return null;
  return {
    button,
    x: nums[0],
    y: nums[1],
    width: nums[2],
    height: nums[3],
    globalScale: nums[4],
    mirrored: nums[5] !== 0,
  };
}
