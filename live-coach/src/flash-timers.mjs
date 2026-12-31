/**
 * 敌方召唤师技能冷却估算器（玩家上报、计分板点击、聊天播报 OCR 后的估算；不读取游戏内存）。
 *
 * 这里是唯一权威状态：记录保存在 CoachSession 持有的 FlashTimerStore 里，
 * 界面只通过 /api/flash 发送明确动作并读取服务端返回的权威快照。
 * 本文件不依赖 DOM / 网络，便于单独测试。
 *
 * v2 起：
 * - 倒计时只使用游戏时钟（gameData.gameTime）：记录 readyAtGameTime，剩余时间 = readyAtGameTime - 当前 gameTime。
 *   游戏暂停时 gameTime 不推进，倒计时自然冻结；本地 Date.now() 只用于记录“何时上报”等墙钟元数据。
 * - 按「敌方 × 召唤师技能」各存一条计时（例如闪现与治疗各自独立计时），技能名使用中文规范名。
 * - 冷缩/急速仍通过 haste（召唤师技能急速 H）预留扩展：computeFlashCooldownSec(haste, baseCooldownSec)。
 */

export const FLASH_BASE_COOLDOWN_SEC = 300;
export const FLASH_ADJUST_STEP_SEC = 10;
export const FLASH_URGENT_SECONDS = 15;
// 计时转好后保留 5 秒再自动收起（界面显示“UP / 预计可用”）。
export const FLASH_READY_DISPLAY_MS = 5000;
export const FLASH_MIN_REMAINING_MS = 1000;
export const FLASH_MAX_HASTE = 1000;
export const FLASH_MAX_ADJUST_DELTA_SEC = 600;
export const FLASH_MAX_BACKFILL_SEC = 3600;
export const FLASH_MAX_EXPLICIT_SEC = 3600;
export const FLASH_MAX_RECORDS = 32;
export const FLASH_RESTORE_TOLERANCE_MS = 60000;

export const FLASH_SOURCES = Object.freeze({
  manual: '手动上报',
  voice: '语音上报',
  scoreboard: '计分板上报',
  chat: '聊天播报',
});

export const FLASH_HASTE_SOURCES = Object.freeze({
  manual: '手动提供',
  voice: '语音提供',
  scoreboard: '计分板上报时提供',
});

/**
 * 召唤师技能基础信息（中文规范名 → 基础冷却秒数 / 本地图标）。
 * 队伍界面（enemyWatch）若给出 Data Dragon 的 cooldownSec，优先使用它；默认值仅作兜底。
 */
export const SUMMONER_SPELLS = Object.freeze({
  '闪现': Object.freeze({ key: '闪现', id: 4, icon: '/assets/build-icons/spells/4.png', baseCooldownSec: 300 }),
  '净化': Object.freeze({ key: '净化', id: 1, icon: '/assets/build-icons/spells/1.png', baseCooldownSec: 210 }),
  '虚弱': Object.freeze({ key: '虚弱', id: 3, icon: '/assets/build-icons/spells/3.png', baseCooldownSec: 210 }),
  '疾跑': Object.freeze({ key: '疾跑', id: 6, icon: '/assets/build-icons/spells/6.png', baseCooldownSec: 210 }),
  '治疗': Object.freeze({ key: '治疗', id: 7, icon: '/assets/build-icons/spells/7.png', baseCooldownSec: 240 }),
  '惩戒': Object.freeze({ key: '惩戒', id: 11, icon: '/assets/build-icons/spells/11.png', baseCooldownSec: 15 }),
  '传送': Object.freeze({ key: '传送', id: 12, icon: '/assets/build-icons/spells/12.png', baseCooldownSec: 360 }),
  '引燃': Object.freeze({ key: '引燃', id: 14, icon: '/assets/build-icons/spells/14.png', baseCooldownSec: 180 }),
  '屏障': Object.freeze({ key: '屏障', id: 21, icon: '/assets/build-icons/spells/21.png', baseCooldownSec: 180 }),
  '清晰术': Object.freeze({ key: '清晰术', id: 13, icon: '', baseCooldownSec: 240 }),
});

const SPELL_ALIASES = Object.freeze({
  Flash: '闪现', flash: '闪现', SummonerFlash: '闪现',
  Cleanse: '净化', cleanse: '净化', SummonerCleanse: '净化',
  Barrier: '屏障', barrier: '屏障', SummonerBarrier: '屏障',
  Exhaust: '虚弱', exhaust: '虚弱', SummonerExhaust: '虚弱',
  Heal: '治疗', heal: '治疗', SummonerHeal: '治疗', '治疗术': '治疗',
  Ignite: '引燃', ignite: '引燃', SummonerIgnite: '引燃',
  Teleport: '传送', teleport: '传送', SummonerTeleport: '传送',
  Ghost: '疾跑', ghost: '疾跑', SummonerGhost: '疾跑', '幽灵疾步': '疾跑',
  Smite: '惩戒', smite: '惩戒', SummonerSmite: '惩戒',
  Clarity: '清晰术', clarity: '清晰术', SummonerClarity: '清晰术',
  // 实时接口里人机/升级版召唤师技能会带前缀（如「原初惩戒」「解封的传送」）。
  '原初惩戒': '惩戒', '解封的传送': '传送', 'Unleashed Teleport': '传送', 'Primordial Smite': '惩戒',
});

/** 变体技能名（升级版/带前缀的本地化名或原始英文名）按关键词回退到规范名；长别名在前避免误匹配。 */
const SPELL_KEYWORD_ALIASES = Object.freeze([
  ['幽灵疾步', '疾跑'], ['治疗术', '治疗'], ['清晰术', '清晰术'],
  ['闪现', '闪现'], ['引燃', '引燃'], ['点燃', '引燃'], ['治疗', '治疗'], ['传送', '传送'],
  ['疾跑', '疾跑'], ['虚弱', '虚弱'], ['屏障', '屏障'], ['净化', '净化'], ['惩戒', '惩戒'],
  ['teleport', '传送'], ['barrier', '屏障'], ['cleanse', '净化'], ['exhaust', '虚弱'], ['ignite', '引燃'],
  ['clarity', '清晰术'], ['flash', '闪现'], ['ghost', '疾跑'], ['smite', '惩戒'], ['heal', '治疗'],
]);

/** 把召唤师技能名（中文规范名/英文别名/常见旧译名）规范化为中文名；未知返回原文。 */
export function canonicalSpellName(value, fallback = '闪现') {
  if (value === undefined || value === null || value === '') return fallback;
  const text = String(value).trim();
  if (!text) return fallback;
  if (SPELL_ALIASES[text]) return SPELL_ALIASES[text];
  const lower = text.toLowerCase();
  if (SPELL_ALIASES[lower]) return SPELL_ALIASES[lower];
  const fuzzy = SPELL_KEYWORD_ALIASES.find(([fragment]) => lower.includes(fragment));
  if (fuzzy) return fuzzy[1];
  return text;
}

/** 本地召唤师技能图标路径（未知或缺失时返回空字符串，调用方可回退到 enemyWatch 的 icon）。 */
export function summonerSpellIcon(value) {
  const key = canonicalSpellName(value, '');
  return (key && SUMMONER_SPELLS[key] && SUMMONER_SPELLS[key].icon) || '';
}

const LANE_LABELS = Object.freeze({
  TOP: '上单',
  JUNGLE: '打野',
  MIDDLE: '中单',
  BOTTOM: '下路',
  UTILITY: '辅助',
});

const TAG_RE = /^[a-z0-9]{4,24}$/;

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function fail(status, code, message) {
  return { ok: false, status, code, message };
}

export function flashFail(status, code, message) {
  return fail(status, code, message);
}

/** 通用公式：实际冷却 = 基础冷却 × 100 / (100 + H)。H 必须由上报方明确给出（冷却缩减扩展点）。 */
export function computeFlashCooldownSec(haste, baseCooldownSec = FLASH_BASE_COOLDOWN_SEC) {
  const base = isFiniteNumber(baseCooldownSec) && baseCooldownSec > 0 ? baseCooldownSec : FLASH_BASE_COOLDOWN_SEC;
  if (haste === null || haste === undefined) return round3(base);
  return round3(base * 100 / (100 + haste));
}

/** 把秒数格式化为 MM:SS（入参应为已经向上取整的非负秒数）。 */
export function formatFlashClock(totalSeconds) {
  const sec = Math.max(0, Math.ceil(Number(totalSeconds) || 0));
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

/** 解析对局时间：支持秒数（数字）或 "MM:SS" 字符串；非法返回 null。 */
export function parseGameTimeInput(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : null;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  if (/^\d{1,2}:\d{1,2}$/.test(text)) {
    const [mm, ss] = text.split(':').map(Number);
    if (ss >= 60) return null;
    return mm * 60 + ss;
  }
  if (/^\d+(\.\d+)?$/.test(text)) {
    const n = Number(text);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  return null;
}

function laneLabelOf(position) {
  const key = String(position ?? '').trim().toUpperCase();
  return LANE_LABELS[key] ?? '';
}

function hideAtGameTimeOf(record) {
  return round3(Math.max(round3(record.readyAtGameTime), round3(record.changedAtGameTime)) + FLASH_READY_DISPLAY_MS / 1000);
}

function cleanRecord(raw, gameStartWall) {
  if (!isPlainObject(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id || typeof raw.enemyId !== 'string' || !raw.enemyId) return null;
  const cooldownSec = Number(raw.cooldownSec);
  if (!Number.isFinite(cooldownSec) || cooldownSec <= 0) return null;
  const spellKey = canonicalSpellName(raw.spellKey ?? raw.spell ?? raw.spellName, '闪现');
  const spellDef = SUMMONER_SPELLS[spellKey];
  let readyAtGameTime = Number(raw.readyAtGameTime);
  const startWall = Number(gameStartWall);
  if (!Number.isFinite(readyAtGameTime)) {
    // 兼容 v1 旧记录：expiresAt 是墙钟毫秒时间戳，用本局开局墙钟换算成对局时间。
    const oldExpiresAt = Number(raw.expiresAt);
    if (Number.isFinite(oldExpiresAt) && Number.isFinite(startWall)) readyAtGameTime = (oldExpiresAt - startWall) / 1000;
  }
  if (!Number.isFinite(readyAtGameTime)) return null;
  readyAtGameTime = round3(readyAtGameTime);
  let changedAtGameTime = Number(raw.changedAtGameTime);
  if (!Number.isFinite(changedAtGameTime)) {
    const lastChangedAt = Number(raw.lastChangedAt);
    if (Number.isFinite(lastChangedAt) && Number.isFinite(startWall)) changedAtGameTime = (lastChangedAt - startWall) / 1000;
  }
  if (!Number.isFinite(changedAtGameTime)) changedAtGameTime = readyAtGameTime - cooldownSec;
  const lastChangedAt = Number.isFinite(Number(raw.lastChangedAt)) ? Number(raw.lastChangedAt) : Number(raw.reportedAt) || 0;
  const record = {
    ...raw,
    id: raw.id,
    enemyId: raw.enemyId,
    spellKey,
    spellName: typeof raw.spellName === 'string' && raw.spellName ? raw.spellName : spellKey,
    spellIcon: typeof raw.spellIcon === 'string' && raw.spellIcon ? raw.spellIcon : (spellDef?.icon ?? ''),
    clockBasis: 'game',
    readyAtGameTime,
    changedAtGameTime: round3(changedAtGameTime),
    cooldownSec,
    baseCooldownSec: Number.isFinite(Number(raw.baseCooldownSec)) ? Number(raw.baseCooldownSec) : (spellDef?.baseCooldownSec ?? FLASH_BASE_COOLDOWN_SEC),
    haste: isFiniteNumber(raw.haste) ? raw.haste : null,
    manualAdjustmentSec: Number.isFinite(Number(raw.manualAdjustmentSec)) ? Number(raw.manualAdjustmentSec) : 0,
    adjustCount: Math.max(0, Math.floor(Number(raw.adjustCount) || 0)),
    adjustCountTotal: Math.max(0, Math.floor(Number(raw.adjustCountTotal ?? raw.adjustCount) || 0)),
    revision: Math.max(1, Math.floor(Number(raw.revision) || 1)),
    lastChangedAt,
    readyAckAt: Number.isFinite(Number(raw.readyAckAt)) ? Number(raw.readyAckAt) : null,
  };
  delete record.expiresAt;
  return record;
}

export class FlashTimerStore {
  constructor({ baseCooldownSec = FLASH_BASE_COOLDOWN_SEC, sessionId = null } = {}) {
    const base = Number(baseCooldownSec);
    this.baseCooldownSec = Number.isFinite(base) && base > 0 ? base : FLASH_BASE_COOLDOWN_SEC;
    this.sessionId = sessionId;
    this.records = new Map();
    this.seq = 0;
    this.version = 0;
    this.tag = FlashTimerStore.newTag();
    this.lastGameTime = null;
    this.gameStartWall = null;
  }

  static newTag() {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.replace(/[^a-z0-9]/g, '').slice(0, 16) || 'flash';
  }

  /** 切换对局/会话：旧记录全部丢弃，ID 前缀也更换，旧请求无法命中新记录。 */
  reset(sessionId = null) {
    this.sessionId = sessionId;
    this.records.clear();
    this.seq = 0;
    this.tag = FlashTimerStore.newTag();
    this.version += 1;
    this.lastGameTime = null;
    this.gameStartWall = null;
  }

  /** 游戏时钟推进；如果对局时间明显回退，视为新开一局，清理旧记录。 */
  observeGameClock(gameTime, now = Date.now()) {
    if (!isFiniteNumber(gameTime)) return false;
    if (this.lastGameTime !== null && gameTime + 8 < this.lastGameTime) {
      this.records.clear();
      this.tag = FlashTimerStore.newTag();
      this.version += 1;
      this.lastGameTime = gameTime;
      this.gameStartWall = gameTime > 0 ? now - gameTime * 1000 : null;
      return true;
    }
    this.lastGameTime = gameTime;
    if (gameTime > 0 && this.gameStartWall === null) this.gameStartWall = now - gameTime * 1000;
    return false;
  }

  _clockOf(gameTime) {
    if (isFiniteNumber(gameTime)) return round3(gameTime);
    if (isFiniteNumber(this.lastGameTime)) return round3(this.lastGameTime);
    return null;
  }

  _resolveTarget(input, snapshot) {
    if (!snapshot || !Array.isArray(snapshot.enemies)) {
      return fail(409, 'FLASH_UNCONFIRMED', '当前没有可用的对局信息，无法确认目标是否携带召唤师技能（未创建计时）。');
    }
    const rawId = input.enemyId;
    if (typeof rawId === 'number' && Number.isFinite(rawId)) {
      // 允许数字 championId
    } else if (typeof rawId !== 'string' || !rawId.trim()) {
      return fail(400, 'FLASH_BAD_ENEMY', '缺少敌方标识，未创建计时。');
    }
    const enemyId = String(rawId).trim();
    if (enemyId.length > 64 || !/^[A-Za-z0-9_.:\-\u4e00-\u9fa5]+$/.test(enemyId)) {
      return fail(400, 'FLASH_BAD_ENEMY', '敌方标识格式不正确，未创建计时。');
    }
    const enemy = (snapshot.enemies ?? []).find(e => e && (String(e.championId) === enemyId || String(e.apiId) === enemyId));
    if (!enemy) return fail(404, 'FLASH_ENEMY_NOT_FOUND', '当前对局找不到这个敌方英雄，未创建计时。');
    const watchList = Array.isArray(snapshot.enemyWatch) ? snapshot.enemyWatch : [];
    const watch = watchList.find(w => w && (w.unitKey === String(enemy.championId) || String(w.championId) === String(enemy.championId) || w.unitKey === enemyId));
    if (!watch) return fail(422, 'FLASH_UNCONFIRMED', '当前信息不足，无法确认该敌方的召唤师技能（未创建计时）。');
    const summoners = Array.isArray(watch.summoners) ? watch.summoners : [];
    if (!summoners.length) return fail(422, 'FLASH_UNCONFIRMED', '该敌方的召唤师技能信息尚不完整（未创建计时）。');
    return {
      ok: true,
      enemy,
      watch,
      summoners,
      enemyKey: String(watch.unitKey || enemy.championId || enemyId),
    };
  }

  _findById(id) {
    for (const record of this.records.values()) {
      if (record.id === id) return record;
    }
    return null;
  }

  report(input, { snapshot, now = Date.now(), sessionId = this.sessionId } = {}) {
    if (!isPlainObject(input)) return fail(400, 'FLASH_BAD_INPUT', '上报内容格式不正确，未创建计时。');
    if (!isFiniteNumber(now)) return fail(400, 'FLASH_BAD_INPUT', '当前时间无效，未创建计时。');
    if (!this.sessionId) this.sessionId = sessionId;
    if (sessionId && this.sessionId && sessionId !== this.sessionId) {
      return fail(409, 'FLASH_STALE_SESSION', '对局已切换，这次上报没有生效。');
    }
    const target = this._resolveTarget(input, snapshot);
    if (!target.ok) return target;
    const enemy = target.enemy;
    const enemyKey = target.enemyKey;

    const source = input.source === undefined || input.source === null || input.source === '' ? 'manual' : String(input.source);
    if (!Object.prototype.hasOwnProperty.call(FLASH_SOURCES, source)) {
      return fail(400, 'FLASH_BAD_SOURCE', '数据来源只能是手动、语音、计分板或聊天播报。');
    }
    const sourceLabel = FLASH_SOURCES[source];

    // ---- 技能选择（默认闪现，向后兼容旧请求）----
    const rawSpell = input.spellKey ?? input.spell ?? input.spellName;
    if (rawSpell !== undefined && rawSpell !== null && typeof rawSpell !== 'string') {
      return fail(400, 'FLASH_BAD_SPELL', '召唤师技能标识格式不正确，未创建计时。');
    }
    const spellKey = canonicalSpellName(rawSpell, '闪现');
    if (!spellKey || spellKey.length > 32) return fail(400, 'FLASH_BAD_SPELL', '召唤师技能标识格式不正确，未创建计时。');
    const carried = target.summoners.find(s => s && (canonicalSpellName(s.key, '') === spellKey || canonicalSpellName(s.name, '') === spellKey));
    if (!carried) {
      return fail(422, 'FLASH_NOT_CARRIED', spellKey === '闪现' ? '该敌方没有携带闪现，不计时。' : `该敌方没有携带${spellKey}，不计时。`);
    }
    const spellDef = SUMMONER_SPELLS[spellKey] || null;
    const spellName = spellKey;
    const spellIcon = (typeof carried.icon === 'string' && carried.icon) ? carried.icon : (spellDef?.icon ?? '');
    const carriedCooldown = Number(carried.cooldownSec);
    const defaultBase = spellKey === '闪现'
      ? this.baseCooldownSec
      : (Number.isFinite(carriedCooldown) && carriedCooldown > 0 ? carriedCooldown : (spellDef?.baseCooldownSec ?? null));
    if (!isFiniteNumber(defaultBase) || defaultBase <= 0) {
      return fail(422, 'FLASH_UNCONFIRMED', `无法确认该敌方${spellName}的基础冷却（未创建计时）。`);
    }

    // ---- 游戏时钟（倒计时唯一时间基准）----
    const rawGameTime = snapshot?.gameTime;
    const reportGameTime = isFiniteNumber(rawGameTime) && rawGameTime > 0 ? round3(rawGameTime) : null;
    if (reportGameTime === null) {
      return fail(409, 'FLASH_NO_GAME_CLOCK', '当前没有可靠的对局时钟（游戏时间尚未就绪），无法创建计时。');
    }

    // ---- 显式精确信息 ----
    const hasRemaining = input.remainingSec !== undefined && input.remainingSec !== null && input.remainingSec !== '';
    const hasExpires = input.expiresAt !== undefined && input.expiresAt !== null && input.expiresAt !== '';
    if (hasRemaining && hasExpires) return fail(400, 'FLASH_BAD_PRECISION', '“剩余秒数”和“预计可用时间”只能提供一项。');
    let explicitRemainingSec = null;
    if (hasRemaining) {
      if (!isFiniteNumber(input.remainingSec) || input.remainingSec <= 0 || input.remainingSec > FLASH_MAX_EXPLICIT_SEC) {
        return fail(400, 'FLASH_BAD_PRECISION', `剩余秒数必须是 0 到 ${FLASH_MAX_EXPLICIT_SEC} 之间的大于 0 的数字。`);
      }
      explicitRemainingSec = round3(input.remainingSec);
    }
    if (hasExpires) {
      if (!isFiniteNumber(input.expiresAt)) return fail(400, 'FLASH_BAD_PRECISION', '预计可用时间必须是毫秒时间戳数字。');
      const remainingMs = input.expiresAt - now;
      if (remainingMs <= 0) return fail(400, 'FLASH_BAD_PRECISION', '预计可用时间必须晚于当前时间；如果已经转好，请直接清除或不创建。');
      if (remainingMs > FLASH_MAX_EXPLICIT_SEC * 1000) return fail(400, 'FLASH_BAD_PRECISION', `预计可用时间不能超过当前时间之后 ${FLASH_MAX_EXPLICIT_SEC} 秒。`);
      explicitRemainingSec = round3(remainingMs / 1000);
    }
    const precise = explicitRemainingSec !== null;

    // ---- 急速 H ----
    const hasHaste = input.haste !== undefined && input.haste !== null && input.haste !== '';
    let haste = null;
    if (hasHaste) {
      if (!isFiniteNumber(input.haste) || input.haste < 0 || input.haste > FLASH_MAX_HASTE) {
        return fail(400, 'FLASH_BAD_HASTE', `召唤师技能急速 H 必须是 0 到 ${FLASH_MAX_HASTE} 之间的数字；不知道就不要填写。`);
      }
      haste = input.haste;
    }
    if (precise && hasHaste) return fail(400, 'FLASH_BAD_PRECISION', '已经给出精确剩余时间或预计可用时间时，不要再填写急速 H。');
    let hasteSource = null;
    if (hasHaste) {
      hasteSource = input.hasteSource === undefined || input.hasteSource === null || input.hasteSource === '' ? (source === 'manual' ? 'manual' : source) : String(input.hasteSource);
      if (!Object.prototype.hasOwnProperty.call(FLASH_HASTE_SOURCES, hasteSource)) {
        return fail(400, 'FLASH_BAD_HASTE', '急速 H 的来源说明不合法。');
      }
    }

    // ---- 补报（发生时刻 / 多少秒前）----
    const hasUsedAt = input.usedAtGameTime !== undefined && input.usedAtGameTime !== null && input.usedAtGameTime !== '';
    const hasAgo = input.agoSeconds !== undefined && input.agoSeconds !== null && input.agoSeconds !== '';
    if (precise && (hasUsedAt || hasAgo)) {
      return fail(400, 'FLASH_BAD_BACKFILL', '给出精确剩余信息时，不要再填写发生了什么时刻或多少秒前。');
    }
    if (hasUsedAt && hasAgo) {
      const agoNum = isFiniteNumber(input.agoSeconds) ? input.agoSeconds : 1;
      if (agoNum > 0) return fail(400, 'FLASH_BAD_BACKFILL', '“发生时刻”和“多少秒前”只能填写一项。');
    }
    let usedAtGameTime = null;
    let elapsedSec = 0;
    if (hasUsedAt) {
      const usedAt = parseGameTimeInput(input.usedAtGameTime);
      if (usedAt === null) return fail(400, 'FLASH_BAD_BACKFILL', '发生时刻格式不对，请用 MM:SS 的对局时间或秒数。');
      if (usedAt < 0 || usedAt > reportGameTime + 0.001) return fail(400, 'FLASH_BAD_BACKFILL', '发生时刻不能晚于当前对局时间。');
      usedAtGameTime = round3(usedAt);
      elapsedSec = Math.max(0, round3(reportGameTime - usedAt));
    } else if (hasAgo) {
      if (!isFiniteNumber(input.agoSeconds) || input.agoSeconds < 0 || input.agoSeconds > FLASH_MAX_BACKFILL_SEC) {
        return fail(400, 'FLASH_BAD_BACKFILL', `“发生在多少秒前”必须是 0 到 ${FLASH_MAX_BACKFILL_SEC} 之间的数字。`);
      }
      elapsedSec = round3(input.agoSeconds);
      if (elapsedSec > reportGameTime + 0.001) {
        return fail(400, 'FLASH_BAD_BACKFILL', '“发生在多少秒前”不能超过当前对局时间。');
      }
    }

    // ---- 计算冷却与预计可用时间（游戏时钟秒）----
    const baseCooldownSec = defaultBase;
    let cooldownSec;
    let readyAtGameTime;
    let basis;
    let precision;
    const parts = [];
    if (explicitRemainingSec !== null) {
      precision = 'exact';
      cooldownSec = explicitRemainingSec;
      readyAtGameTime = round3(reportGameTime + explicitRemainingSec);
      usedAtGameTime = reportGameTime;
      elapsedSec = 0;
      parts.push(sourceLabel, '已给出精确剩余时间', `预计约 ${Math.round(cooldownSec)} 秒后可用`);
    } else {
      precision = 'estimate';
      cooldownSec = computeFlashCooldownSec(haste, baseCooldownSec);
      usedAtGameTime = round3(Math.max(0, reportGameTime - elapsedSec));
      readyAtGameTime = round3(usedAtGameTime + cooldownSec);
      if (haste === null) {
        parts.push(sourceLabel, `预计 ${Math.round(baseCooldownSec)} 秒`, '未计入符文/装备急速');
      } else {
        parts.push(sourceLabel, `已知急速 ${haste}`, `预计约 ${Math.round(cooldownSec)} 秒`);
      }
      if (elapsedSec > 0) parts.push(`补报已扣除 ${Math.round(elapsedSec)} 秒`);
    }
    basis = parts.join(' · ');

    const mapKey = `${enemyKey}|${spellKey}`;
    const previous = this.records.get(mapKey);
    if (!previous && this.records.size >= FLASH_MAX_RECORDS) {
      return fail(409, 'FLASH_FULL', `同时最多保留 ${FLASH_MAX_RECORDS} 条召唤师技能计时，请先清除不需要的记录。`);
    }
    // 聊天播报（队友/计分板/死亡回放点击）在计时期间重复出现只记一次：
    // 同一条播报被 OCR 再次读到，或队友重复点同一个技能图标，都不刷新、不延长已有计时。
    if (previous && source === 'chat' && reportGameTime < previous.readyAtGameTime) {
      const flash = this.publicState(now, reportGameTime);
      return { ok: true, deduped: true, record: flash.timers.find(t => t.id === previous.id) ?? null, flash };
    }
    if (this.lastGameTime === null || reportGameTime > this.lastGameTime) this.lastGameTime = reportGameTime;
    if (this.gameStartWall === null && reportGameTime > 0) this.gameStartWall = now - reportGameTime * 1000;
    const existingId = previous?.id ?? `ft-${this.tag}-${++this.seq}`;
    const record = {
      id: existingId,
      sessionId: this.sessionId,
      enemyId: enemyKey,
      spellKey,
      spellName,
      spellIcon,
      championId: enemy.championId ?? null,
      apiId: enemy.apiId ?? null,
      championName: enemy.name || '敌方英雄',
      epithet: enemy.epithet || '',
      portrait: enemy.portrait || '',
      position: enemy.position || '',
      laneLabel: laneLabelOf(enemy.position),
      reportedAt: now,
      reportedAtIso: new Date(now).toISOString(),
      reportedGameTime: reportGameTime,
      usedAtGameTime,
      elapsedSec,
      source,
      sourceLabel,
      baseCooldownSec,
      haste,
      hasteSource,
      hasteSourceLabel: hasteSource ? FLASH_HASTE_SOURCES[hasteSource] : null,
      cooldownSec,
      clockBasis: 'game',
      readyAtGameTime,
      changedAtGameTime: reportGameTime,
      precision,
      manualAdjustmentSec: 0,
      adjustCount: 0,
      adjustCountTotal: 0,
      basis,
      unknownHaste: precision === 'estimate' && haste === null,
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
      lastChangedAt: now,
      revision: previous ? previous.revision + 1 : 1,
      readyAckAt: null,
    };
    this.records.set(mapKey, record);
    this.version += 1;
    const flash = this.publicState(now, reportGameTime);
    return { ok: true, record: flash.timers.find(t => t.id === record.id) ?? null, flash };
  }

  adjust(id, deltaSeconds, { now = Date.now(), expectedRevision, sessionId, gameTime } = {}) {
    if (sessionId && this.sessionId && sessionId !== this.sessionId) {
      return fail(409, 'FLASH_STALE_SESSION', '对局已切换，这次修正没有生效。');
    }
    if (typeof id !== 'string' || !id || id.length > 80) return fail(400, 'FLASH_BAD_ID', '缺少要修正的计时记录。');
    if (!isFiniteNumber(deltaSeconds) || !Number.isInteger(deltaSeconds)) {
      return fail(400, 'FLASH_BAD_DELTA', '修正量必须是以秒为单位的整数。');
    }
    if (deltaSeconds === 0) return fail(400, 'FLASH_BAD_DELTA', '修正量不能为 0。');
    if (Math.abs(deltaSeconds) > FLASH_MAX_ADJUST_DELTA_SEC) {
      return fail(400, 'FLASH_BAD_DELTA', `单次修正量不能超过 ${FLASH_MAX_ADJUST_DELTA_SEC} 秒。`);
    }
    if (!isFiniteNumber(now)) return fail(400, 'FLASH_BAD_INPUT', '当前时间无效。');
    const clock = this._clockOf(gameTime);
    if (clock === null) return fail(409, 'FLASH_NO_GAME_CLOCK', '当前没有可靠的对局时钟，无法修正计时。');
    const record = this._findById(id);
    if (!record) return fail(404, 'FLASH_NOT_FOUND', '这条召唤师技能计时已经不存在（可能已清除或切换到新对局）。');
    if (expectedRevision !== undefined && expectedRevision !== null) {
      if (!isFiniteNumber(expectedRevision)) return fail(400, 'FLASH_BAD_REVISION', '版本号格式不正确。');
      if (expectedRevision !== record.revision) {
        return fail(409, 'FLASH_STALE_RECORD', '这条计时在你操作前已更新，本次修正已忽略，请以最新倒计时为准。');
      }
    }
    if (clock >= record.readyAtGameTime) {
      return fail(409, 'FLASH_ALREADY_READY', '这条技能的预计可用时间已经到了，不能再修正。');
    }
    const upperSec = round3(clock + record.cooldownSec);
    const lowerSec = round3(clock + FLASH_MIN_REMAINING_MS / 1000);
    const requested = round3(record.readyAtGameTime + deltaSeconds);
    const nextReadyAt = Math.max(lowerSec, Math.min(upperSec, requested));
    const appliedSec = round3(nextReadyAt - record.readyAtGameTime);
    if (appliedSec === 0) {
      const reason = deltaSeconds < 0 ? '已经贴近最早的预计可用时间（当前时间之后至少 1 秒），不能再提前。' : '已经到达本次冷却的上限，不能再往后延。';
      const flash = this.publicState(now, clock);
      return { ok: true, record: flash.timers.find(t => t.id === id) ?? null, flash, clamped: true, appliedSec: 0, message: reason };
    }
    record.readyAtGameTime = nextReadyAt;
    record.changedAtGameTime = clock;
    record.manualAdjustmentSec = round3(record.manualAdjustmentSec + appliedSec);
    record.adjustCount += 1;
    record.adjustCountTotal = (record.adjustCountTotal || 0) + 1;
    record.updatedAt = now;
    record.lastChangedAt = now;
    record.revision += 1;
    record.readyAckAt = null;
    this.version += 1;
    const flash = this.publicState(now, clock);
    return {
      ok: true,
      record: flash.timers.find(t => t.id === id) ?? null,
      flash,
      clamped: nextReadyAt !== requested,
      appliedSec,
    };
  }

  clear(id, { now = Date.now(), sessionId, gameTime } = {}) {
    if (sessionId && this.sessionId && sessionId !== this.sessionId) {
      return fail(409, 'FLASH_STALE_SESSION', '对局已切换，这次清除没有生效。');
    }
    if (typeof id !== 'string' || !id) return fail(400, 'FLASH_BAD_ID', '缺少要清除的计时记录。');
    const entry = [...this.records.entries()].find(([, r]) => r.id === id);
    if (!entry) return fail(404, 'FLASH_NOT_FOUND', '这条召唤师技能计时已经不存在（可能已清除或切换到新对局）。');
    const record = entry[1];
    this.records.delete(entry[0]);
    this.version += 1;
    return { ok: true, clearedId: id, clearedEnemyId: record.enemyId, clearedSpellKey: record.spellKey, flash: this.publicState(now, gameTime) };
  }

  clearAll({ now = Date.now(), sessionId, gameTime } = {}) {
    if (sessionId && this.sessionId && sessionId !== this.sessionId) {
      return fail(409, 'FLASH_STALE_SESSION', '对局已切换，这次清除没有生效。');
    }
    const count = this.records.size;
    this.records.clear();
    this.version += 1;
    return { ok: true, cleared: count, flash: this.publicState(now, gameTime) };
  }

  ackReady(id, revision, { now = Date.now(), gameTime } = {}) {
    if (typeof id !== 'string' || !id) return fail(400, 'FLASH_BAD_ID', '缺少计时记录。');
    if (!isFiniteNumber(revision)) return fail(400, 'FLASH_BAD_REVISION', '版本号格式不正确。');
    const clock = this._clockOf(gameTime);
    if (clock === null) return fail(409, 'FLASH_NO_GAME_CLOCK', '当前没有可靠的对局时钟。');
    const record = this._findById(id);
    if (!record) return fail(404, 'FLASH_NOT_FOUND', '这条召唤师技能计时已经不存在。');
    if (record.revision !== revision) return fail(409, 'FLASH_STALE_RECORD', '这条计时已更新，忽略旧提醒确认。');
    if (clock < record.readyAtGameTime) return fail(409, 'FLASH_NOT_READY', '计时还没有到期。');
    if (record.readyAckAt === null) {
      record.readyAckAt = now;
      // 到期确认不改变展示语义，但需要持久化以免重启后重复播报，因此也推进版本。
      this.version += 1;
    }
    return { ok: true, id, revision, readyAckAt: record.readyAckAt, flash: this.publicState(now, clock) };
  }

  /**
   * 生成对外展示的权威快照。
   * gameTime 缺省时使用最近一次 observeGameClock / report 观察到的游戏时钟；
   * 游戏暂停（gameTime 不变）时剩余时间保持不变。
   */
  publicState(now = Date.now(), gameTime = undefined) {
    const nowMs = isFiniteNumber(now) ? now : Date.now();
    const clock = this._clockOf(gameTime);
    for (const [key, record] of this.records) {
      if (clock !== null) {
        if (clock >= hideAtGameTimeOf(record)) this.records.delete(key);
      } else if (nowMs >= Math.max(record.lastChangedAt, record.reportedAt) + FLASH_READY_DISPLAY_MS) {
        this.records.delete(key);
      }
    }
    const timers = [];
    for (const record of this.records.values()) {
      const hideAtGame = hideAtGameTimeOf(record);
      const rawRemainingMs = clock === null
        ? Math.round(record.cooldownSec * 1000)
        : Math.round((record.readyAtGameTime - clock) * 1000);
      const ready = rawRemainingMs <= 0;
      const remainingMs = Math.max(0, rawRemainingMs);
      const remainingSec = ready ? 0 : Math.ceil(rawRemainingMs / 1000);
      const urgent = !ready && remainingSec <= FLASH_URGENT_SECONDS;
      const upperSec = clock === null ? null : round3(clock + record.cooldownSec);
      const lowerSec = clock === null ? null : round3(clock + FLASH_MIN_REMAINING_MS / 1000);
      const hideAtWall = clock === null ? nowMs + FLASH_READY_DISPLAY_MS : nowMs + Math.max(0, Math.round((hideAtGame - clock) * 1000));
      timers.push({
        ...record,
        // 兼容旧前端的墙钟估算字段（仅作展示/排序参考，真实倒计时以 gameTime 与 readyAtGameTime 为准）。
        expiresAt: clock === null ? nowMs + remainingMs : nowMs + Math.max(0, Math.round((record.readyAtGameTime - clock) * 1000)),
        gameTime: clock,
        hideAtGameTime: hideAtGame,
        remainingMs,
        remainingSec,
        remainingText: formatFlashClock(remainingSec),
        ready,
        urgent,
        state: ready ? 'ready' : (urgent ? 'urgent' : 'cooling'),
        hideAt: hideAtWall,
        canAdjust: !ready,
        canExtend: clock !== null && record.adjustCount > 0 && !ready && round3(record.readyAtGameTime + 1) <= upperSec,
        canAdjustEarlier: clock !== null && !ready && round3(record.readyAtGameTime - 1) >= lowerSec,
      });
    }
    timers.sort((a, b) => a.readyAtGameTime - b.readyAtGameTime || a.reportedAt - b.reportedAt);
    return {
      sessionId: this.sessionId,
      version: this.version,
      clockBasis: 'game',
      gameTime: clock,
      baseCooldownSec: this.baseCooldownSec,
      adjustStepSec: FLASH_ADJUST_STEP_SEC,
      urgentSec: FLASH_URGENT_SECONDS,
      readyDisplayMs: FLASH_READY_DISPLAY_MS,
      minRemainingMs: FLASH_MIN_REMAINING_MS,
      timers,
    };
  }

  /** 持久化快照（只给服务端用于重启恢复；不直接暴露给前端）。 */
  snapshotState(savedAt = Date.now()) {
    return {
      version: 2,
      sessionId: this.sessionId,
      tag: this.tag,
      seq: this.seq,
      gameStartWall: this.gameStartWall,
      lastGameTime: this.lastGameTime,
      savedAt,
      records: [...this.records.values()].map(record => ({ ...record })),
    };
  }

  /**
   * 从磁盘快照恢复（仅同一局、对局时钟连续时才接受，避免上一局计时串到下一局）。
   * 需要当前快照的 gameTime 与当前时间。
   */
  restoreState(saved, { sessionId, gameTime, now = Date.now(), toleranceMs = FLASH_RESTORE_TOLERANCE_MS } = {}) {
    if (!isPlainObject(saved) || !Array.isArray(saved.records)) return { ok: false, reason: 'bad-format', restored: 0 };
    if (!isFiniteNumber(gameTime) || gameTime <= 0) return { ok: false, reason: 'no-clock', restored: 0 };
    const savedStart = Number(saved.gameStartWall);
    if (!isFiniteNumber(savedStart)) return { ok: false, reason: 'no-start', restored: 0 };
    const currentStart = now - gameTime * 1000;
    if (Math.abs(currentStart - savedStart) > toleranceMs) return { ok: false, reason: 'different-game', restored: 0 };
    const savedLast = Number(saved.lastGameTime);
    if (Number.isFinite(savedLast) && gameTime + 8 < savedLast) return { ok: false, reason: 'clock-rollback', restored: 0 };
    this.sessionId = sessionId ?? this.sessionId;
    this.tag = typeof saved.tag === 'string' && TAG_RE.test(saved.tag) ? saved.tag : this.tag;
    this.seq = Math.max(0, Math.floor(Number(saved.seq) || 0));
    this.gameStartWall = savedStart;
    this.lastGameTime = Math.max(Number.isFinite(savedLast) ? savedLast : gameTime, gameTime);
    this.records.clear();
    let restored = 0;
    for (const raw of saved.records) {
      const record = cleanRecord(raw, savedStart);
      if (!record) continue;
      record.sessionId = this.sessionId;
      const hideAtGame = hideAtGameTimeOf(record);
      if (gameTime >= hideAtGame) continue;
      const mapKey = `${record.enemyId}|${record.spellKey}`;
      if (this.records.has(mapKey)) continue;
      this.records.set(mapKey, record);
      restored += 1;
    }
    this.version += 1;
    return { ok: true, restored };
  }
}
