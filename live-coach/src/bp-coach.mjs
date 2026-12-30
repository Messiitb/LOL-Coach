/**
 * BP 阶段的实时教练：基于客户端只读公开的选人状态与本地英雄标签。
 * 候选是“这局结构上可考虑”的规则排序，不是胜率榜，也看不到对方未亮出的英雄。
 */
import { analyzeComposition } from '../vendor/engine.mjs';
import { buildRecommendation } from '../vendor/loadout.mjs';
import { compactRec } from './coach-core.mjs';
import { buildOpggRecommendation } from './opgg-loadout.mjs';
import { resolveMyLane } from './bp-lanes.mjs';
import { buildSynergy, describeSupport } from './bp-synergy.mjs';
import { skillOrderFor } from './coach-voice.mjs';

const MOBILE = new Set(['DASH', 'GAP_CLOSE', 'GHOST']);
const SELF_PEEL = new Set(['SHIELD', 'DODGE', 'STEALTH', 'GHOST', 'SHIELD_PEEL']);
const PROTECT = new Set(['SHIELD_PEEL', 'SHIELD', 'SUSTAIN']);
const DIVE = new Set(['GAP_CLOSE', 'DASH', 'PULL']);
const HARD_CC = new Set(['STUN', 'KNOCKUP', 'SUPPRESSION', 'FEAR', 'CHARM', 'TAUNT', 'SLEEP', 'POLYMORPH', 'SUSPENSION', 'ROOT', 'PULL']);
const tagCount = (c, set) => c.abilities.filter(a => a.tags.some(t => set.has(t))).length;
const countOver = (champs, set) => champs.reduce((n, c) => n + tagCount(c, set), 0);
const pct = value => `${Math.round((Number(value) || 0) * 100)}%`;
const ROLE_KEYS = { top: 'top', jungle: 'jungle', middle: 'mid', mid: 'mid', bottom: 'adc', adc: 'adc', utility: 'support', support: 'support' };
const SUSTAIN_TAGS = new Set(['SUSTAIN', 'SHIELD', 'SHIELD_PEEL']);
const iconPath = icon => `/${String(icon || '').replace(/^\.?\//, '')}`;
const itemInfo = (ctx, id) => {
  const meta = ctx.builds?.items?.[String(id)];
  if (!meta?.name) return null;
  return { id: String(id), name: meta.name, icon: iconPath(`assets/build-icons/items/${id}.png`), gold: Number(meta.gold) || 0 };
};
const runeInfo = (ctx, id) => {
  const meta = ctx.builds?.runes?.[String(id)];
  if (!meta?.name) return null;
  return { id: String(id), name: meta.name, icon: iconPath(meta.icon), treeName: meta.treeName || '' };
};
const spellInfo = (ctx, id) => {
  const meta = ctx.builds?.summonerSpells?.[String(id)];
  if (!meta?.name) return null;
  return { id: String(id), name: meta.name, icon: iconPath(meta.icon) };
};

const roleBuild = (ctx, role, championId) => (ctx.builds?.byRole?.[role] ?? ctx.builds?.byRole?.adc)?.[String(championId)];

function spellInfoFor(ctx, championId, role = 'adc') {
  const source = roleBuild(ctx, role, championId)?.summonerSpells;
  if (!Array.isArray(source?.ids) || !source.ids.length) return null;
  const list = source.ids.map(id => {
    const meta = ctx.builds?.summonerSpells?.[String(id)];
    if (!meta) return null;
    return { id: String(id), name: meta.name, icon: `/${String(meta.icon || '').replace(/^\.?\//, '')}` };
  }).filter(Boolean);
  if (!list.length) return null;
  return { list, play: source.play ?? 0, pickRate: source.pickRate ?? 0 };
}

function runeInfoFor(ctx, championId, role = 'adc') {
  const runes = roleBuild(ctx, role, championId)?.runes;
  if (!runes?.primaryRuneNames?.length) return null;
  return { keystone: runes.primaryRuneNames[0], primaryTree: runes.primaryPageName || '', secondaryTree: runes.secondaryPageName || '' };
}

function matchupInfo(ctx, championId, enemyIds, role = 'adc') {
  const base = roleBuild(ctx, role, championId);
  const good = [], bad = [];
  for (const eid of enemyIds) {
    const strong = (base?.strongCounters ?? []).find(r => String(r.id) === String(eid));
    const weak = (base?.weakCounters ?? []).find(r => String(r.id) === String(eid));
    const row = strong ?? weak;
    if (!row) continue;
    const knownName = ctx.champsById?.get?.(String(eid))?.name ?? ctx.dataset?.champions?.find?.(c => String(c.id) === String(eid))?.name ?? row.name ?? '';
    const item = { id: String(eid), name: knownName, winRate: Number(row.myWinRate ?? row.winRate ?? 0), play: Number(row.play ?? 0) };
    if (strong && item.winRate > 0.5) good.push(item);
    else if (weak && item.winRate < 0.5) bad.push(item);
  }
  let score = 0;
  for (const g of good) score += (g.winRate - 0.5) * 90 * (g.play >= 200 ? 1 : 0.65);
  for (const b of bad) score += (b.winRate - 0.5) * 90 * (b.play >= 200 ? 1 : 0.65);
  return { good, bad, score: Math.max(-3.5, Math.min(8, score)) };
}

const teamSummary = team => {
  const list = team ?? [];
  return { total: list.length, known: list.filter(p => p.champion).length, locked: list.filter(p => p.locked).length, hover: list.filter(p => !p.locked && p.champion).length };
};

export function buildBpCoach(bp, ctx) {
  if (!bp?.active) return null;
  const dataset = ctx.dataset;
  const local = bp.myTeam?.find(x => x.isLocal) ?? bp.myTeam?.find(x => x.cellId === bp.localCellId) ?? null;
  const ownBase = local ? ctx.champsById.get(String(local.championId || local.intentId || '')) : null;
  const allyAll = (bp.myTeam ?? []).map(x => ctx.champsById.get(String(x.championId || x.intentId || ''))).filter(Boolean);
  const enemyAll = (bp.theirTeam ?? []).map(x => ctx.champsById.get(String(x.championId || x.intentId || ''))).filter(Boolean);
  const allyOthers = allyAll.filter(c => c.id !== ownBase?.id);
  const enemyIds = [...new Set(enemyAll.map(c => c.id))];
  const allyIds = [...new Set(allyOthers.map(c => c.id))];
  const unavailable = new Set([...(bp.allyBans ?? []), ...(bp.enemyBans ?? []), ...(bp.myTeam ?? []), ...(bp.theirTeam ?? [])].flatMap(x => typeof x === 'object' && x ? [x.championId, x.intentId] : [x]).filter(Boolean).map(String));
  // 对线英雄以「我方本局位置」判定：优先客户端公开的 assignedPosition（上单/打野/中单/下路/辅助），
  // 客户端没给时用分路对照里我方的归类（推定）。下路与辅助看敌方双人路（下路 + 辅助），
  // 其余位置只看同位置的敌方英雄；敌方对应位置未亮时不用别路敌人凑“对位”。
  const myLane = resolveMyLane(bp);
  // 本局位置：top / jungle / mid / adc / support；位置未知（客户端没给、英雄也判不出）时
  // 仍不猜下路：候选与禁用退回通用口径，不把别的位置当成你的位置。
  const roleKnown = Boolean(myLane);
  const roleKey = myLane?.key ?? 'adc';
  const roleLabel = myLane?.label ?? '射手（ADC）';
  const roleNoun = myLane ? (roleKey === 'adc' ? 'ADC' : `${roleLabel}英雄`) : '英雄';
  const roleBuilds = roleKnown ? (ctx.builds?.byRole?.[roleKey] ?? {}) : {};
  const roleMetaRows = roleKnown ? (ctx.builds?.roleMeta?.roles?.[roleKey]?.rows ?? []) : [];
  const laneKeys = myLane?.scope ?? [];
  const rows = Array.isArray(bp.laneRows) ? bp.laneRows : [];
  const laneOppIds = [];
  for (const key of laneKeys) {
    const row = rows.find(r => r?.key === key);
    const champ = row?.enemy?.champion ?? ctx.champsById?.get?.(String(row?.enemy?.championId || row?.enemy?.intentId || ''));
    if (champ?.id != null && !laneOppIds.includes(String(champ.id))) laneOppIds.push(String(champ.id));
  }
  const laneKnown = Boolean(myLane);
  const laneOpponents = laneOppIds.map(id => {
    const c = ctx.champsById?.get?.(String(id));
    return c ? { id: c.id, name: c.name, portrait: `/assets/icons/${c.id}.png`, roles: c.roles ?? [] } : null;
  }).filter(Boolean);
  const laneFocused = laneOpponents.length > 0;
  const offLaneEnemyIds = laneFocused ? enemyIds.filter(id => !laneOppIds.includes(String(id))) : [];
  // 对位样本只在本局对线英雄已亮时使用；位置未知或对线英雄未亮都不拿别路敌人凑“对位”。
  const matchupScope = laneFocused ? laneOppIds : [];
  const ownMatchup = ownBase ? matchupInfo(ctx, ownBase.id, matchupScope, roleKey) : null;
  const ownLocked = Boolean(local?.locked || local?.championId);

  // 未锁定时：按我方本局位置给出最多 3 个推荐禁用（透明的规则排序，不是胜率榜）。
  // 口径：位置已知时，汇总该位置 roleMeta 高选取前 10 名主流英雄的 weakCounters（胜率 <50% 的弱势对位），
  // 优先禁掉最克制这些主流英雄的候选；我方已预选本位置英雄时，再叠加「克制我预选」的权重。
  // 该位置没有可用克制样本时，退回该位置主流英雄的选取量/胜率/禁用率参考；位置未知时退回全位置高选取参考。
  let banBasis = '';
  let banList = [];
  if (!ownLocked) {
    const roleMain = roleMetaRows.slice(0, 10).map((row, index) => ({
      id: String(row.championId),
      name: row.name || ctx.champsById?.get?.(String(row.championId))?.name || '',
      weight: index < 5 ? 1 : 0.6,
    })).filter(x => x.id);
    const scored = [];
    for (const c of dataset.champions) {
      if (unavailable.has(String(c.id))) continue;
      const cid = String(c.id);
      const meta = ctx.builds?.champions?.[String(c.id)];
      const play = Number(meta?.play) || 0, win = Number(meta?.win) || 0;
      const metaWr = play > 0 ? win / play : 0.5;
      // 胜率先向 50% 收缩再参与排序，避免「几十场 100% 胜率」的冷门样本压过高选取英雄。
      const shrunkWr = (win + 25) / (play + 50);
      const metaScore = Math.log10(play + 1) * 0.35 + (shrunkWr - 0.5) * 5;
      const roleRow = roleMetaRows.find(row => String(row.championId) === cid) || null;
      const rolePlay = Number(roleRow?.play) || 0;
      const roleWin = Number(roleRow?.win) || 0;
      const roleWr = rolePlay > 0 ? roleWin / rolePlay : metaWr;
      const roleShrunk = (roleWin + 25) / (rolePlay + 50);
      const counters = [];
      let counterScore = 0;
      const addCounter = (target, weight) => {
        const base = roleBuilds[String(target.id)];
        const row = (base?.weakCounters ?? []).find(r => String(r.id) === cid);
        if (!row) return;
        const wr = Number(row.myWinRate ?? row.winRate ?? 0);
        const n = Number(row.play) || 0;
        if (!(wr > 0 && wr < 0.5) || n <= 0) return;
        counterScore += ((0.5 - wr) * 100 / 2) * (n >= 200 ? 1 : 0.6) * weight;
        counters.push({ id: String(target.id), name: target.name, winRate: wr, play: n, own: Boolean(target.own) });
      };
      if (roleKnown) {
        for (const m of roleMain) {
          if (ownBase && String(ownBase.id) === String(m.id)) continue;
          addCounter(m, m.weight);
        }
        if (ownBase && String(ownBase.id) !== cid) addCounter({ id: String(ownBase.id), name: ownBase.name, own: true }, 1.25);
      }
      let score;
      let fallback = 'meta';
      if (counterScore > 0) score = counterScore + metaScore * 0.4;
      else if (roleKnown && roleMain.length) {
        fallback = roleRow ? 'role' : 'none';
        // 没有克制样本时，按该位置主流英雄的选取量、胜率与禁用率排序，不拿全位置强度凑数。
        score = roleRow ? Math.log10(rolePlay + 1) * 0.35 + (roleShrunk - 0.5) * 5 + (Number(roleRow.banRate) || 0) * 2 : metaScore * 0.2;
      } else score = metaScore;
      scored.push({ c, score, play: rolePlay || play, win: rolePlay > 0 ? roleWr : metaWr, banRate: Number(roleRow?.banRate) || 0, fallback, counters: counters.sort((a, b) => a.winRate - b.winRate) });
    }
    scored.sort((a, b) => (b.score - a.score) || (b.play - a.play) || String(a.c.id).localeCompare(String(b.c.id)));
    const top3 = scored.slice(0, 3);
    const usedCounter = top3.some(x => x.counters.length > 0);
    banList = top3.map(({ c, counters, win, play, score, banRate, fallback }) => ({
      id: c.id, apiId: c.apiId, name: c.name, epithet: c.epithet || '', portrait: `/assets/icons/${c.id}.png`, roles: c.roles ?? [],
      score, play, win, counters,
      labels: counters.slice(0, 2).map(x => `${x.own ? '克制我方预选' : '克制'} ${x.name} ${pct(x.winRate)}`),
      reason: counters.length
        ? `对位样本：${counters.slice(0, 2).map(x => `我方${x.own ? '预选' : '本位置主流'} ${x.name} 对位该英雄胜率 ${pct(x.winRate)}（${x.play.toLocaleString('zh-CN')} 场）`).join('；')}${counters.length > 2 ? `；共压制我方本局位置 ${counters.length} 名英雄` : ''}。`
        : (fallback === 'role'
          ? `本位置主流参考：${roleLabel} ${play.toLocaleString('zh-CN')} 场 · 胜率 ${pct(win)}${banRate ? ` · 禁用率 ${pct(banRate)}` : ''}。`
          : `版本高选取参考：全位置 ${play.toLocaleString('zh-CN')} 场 · 胜率 ${pct(win)}。`),
    }));
    if (!roleKnown) banBasis = '你的本局位置还没公开：先按全位置高选取与胜率给出 3 个禁用备选，位置公开后再按本局位置更新；不是胜率榜';
    else if (usedCounter) {
      const mainNames = roleMain.slice(0, 3).map(x => x.name).filter(Boolean);
      banBasis = `按我方本局位置（${roleLabel}）：汇总该位置高选取前 ${roleMain.length} 名主流英雄${mainNames.length ? `（${mainNames.join('、')}…）` : ''}的弱势对位样本${ownBase ? `，并计入你预选 ${ownBase.name}` : ''}，优先禁掉最克制他们的英雄；排除双方已禁与已亮，不是胜率榜`;
    } else banBasis = `按我方本局位置（${roleLabel}）：该位置暂无可用的克制样本，先按该位置主流英雄的选取量、胜率与禁用率给出 3 个禁用备选；不是胜率榜`;
  }

  // 「我是 ADC + 我方辅助已亮」时按辅助搭配度优先。辅助取分路对照里我方辅助位（客户端分配优先；
  // 先亮英雄的辅助即使位置未公开，也会被分路匹配归到辅助位），分路表不可用时退回带辅助位置标记的 slot。
  // 辅助未亮、我不是下路（含位置未知）或当前辅助没有可用规则时，完全维持原来的推荐。
  const supportSlot = (() => {
    const row = rows.find(r => r?.key === 'support');
    if (row?.ally) return row.ally;
    return (bp.myTeam ?? []).find(x => ['utility', 'support'].includes(String(x?.assignedPosition || x?.position || '')) && (x?.championId || x?.intentId || x?.champion)) ?? null;
  })();
  const supportChamp = supportSlot
    ? (ctx.champsById?.get?.(String(supportSlot.championId || supportSlot.intentId || '')) ?? (!supportSlot.championId && !supportSlot.intentId ? (supportSlot.champion ?? null) : null))
    : null;
  const meIsAdc = myLane?.key === 'adc';
  const assistInfo = supportChamp ? describeSupport(supportChamp) : null;
  const useSynergy = Boolean(meIsAdc && assistInfo && assistInfo.styles.length);
  const assistSupport = assistInfo ? {
    id: assistInfo.id, name: assistInfo.name, epithet: assistInfo.epithet, portrait: assistInfo.portrait,
    styleLabel: assistInfo.styleLabel, styles: assistInfo.styles,
    locked: Boolean(supportSlot?.championId), inferred: Boolean(supportSlot?.laneInferred),
  } : null;
  const assistSynergy = useSynergy ? {
    active: true, meIsAdc: true, support: assistSupport,
    reason: `你本局是 ADC，我方辅助 ${assistInfo.name}（${assistInfo.styleLabel}）已亮：下面 3 名按与 ${assistInfo.name} 的搭配度优先排序，其次参考对位、阵容与样本。`,
    note: `我方辅助 ${assistInfo.name}（${assistInfo.styleLabel}）已亮：推荐先按与 ${assistInfo.name} 的搭配度排序，再看对位、阵容与样本。`,
  } : {
    active: false, meIsAdc, support: assistSupport,
    reason: !meIsAdc
      ? (myLane ? `你本局是${myLane.label}，不按 ADC 与辅助的搭配排序；候选按本局位置的对位样本、双方阵容与英雄熟练度给出。` : '你的本局位置还没公开，暂不按 ADC 与辅助的搭配排序。')
      : (!supportChamp ? '我方辅助还没亮出，先按对线、阵容与样本排序；辅助亮出后再按搭配度优先。' : `当前辅助 ${supportChamp.name} 没有可用的搭配规则，仍按对位、阵容与样本排序。`),
    note: '',
  };

  let analysis = null, rec = null;
  if (ownBase) {
    analysis = analyzeComposition(dataset, { myRole: roleKey, myId: ownBase.id, enemyIds, allyIds });
    try { rec = compactRec(buildOpggRecommendation(analysis, roleKey, ctx) ?? buildRecommendation(analysis, ctx.builds, roleKey)); } catch { rec = null; }
  }
  // 双方阵容信号直接按已公开英雄计算：还没预选自己的英雄时，也能据此推荐人选。
  const enemyDive = countOver(enemyAll, DIVE);
  const enemyHard = countOver(enemyAll, HARD_CC);
  const enemyProtect = countOver(enemyAll, PROTECT);
  const alliesProtect = allyOthers.reduce((n, c) => n + tagCount(c, PROTECT), 0);
  const alliesEngage = allyOthers.reduce((n, c) => n + c.abilities.filter(a => a.tags.some(t => ['HARD_ENGAGE', 'GAP_CLOSE', 'PULL', 'STUN', 'KNOCKUP'].includes(t))).length, 0);
  const enemyLine = enemyAll.length ? `敌方已亮 ${enemyAll.map(x => x.name).join('、')}（突进/贴脸 ${enemyDive}、硬控 ${enemyHard}、保护/回复 ${enemyProtect}）` : '敌方尚未亮出英雄';
  const allyLine = allyOthers.length ? `我方队友 ${allyOthers.map(x => x.name).join('、')}（保护/回复 ${alliesProtect}、先手/控制 ${alliesEngage}）` : '我方队友尚未亮出';
  const shortEnemy = enemyAll.length ? `敌 ${enemyDive} 突进/${enemyHard} 硬控` : '敌未亮';
  const shortAlly = allyOthers.length ? `我 ${alliesProtect} 保护/${alliesEngage} 开团` : '队友未亮';

  // 用整局阵容威胁给「本局位置」的英雄做保守排序。只把候选视为备选，不猜测你的英雄熟练度。
  // 位置已知时，候选池取该位置 byRole 里已有本地样本的英雄（下路保持按射手标签取池，兼容原有下路数据）；
  // 位置未知时不猜下路，只按英雄本身给出通用候选。
  const pool = (roleKnown
    ? (roleKey === 'adc' ? dataset.champions.filter(c => (c.roles ?? []).includes('射手')) : Object.keys(roleBuilds).map(id => ctx.champsById?.get?.(String(id)) ?? dataset.champions.find(c => String(c.id) === String(id))).filter(Boolean))
    : dataset.champions.filter(c => (c.roles ?? []).includes('射手')))
    .filter(c => !unavailable.has(String(c.id)));
  const ranked = [];
  for (const c of pool) {
    const res = analyzeComposition(dataset, { myRole: roleKey, myId: c.id, enemyIds: enemyIds, allyIds: allyIds });
    const ownMobile = tagCount(c, MOBILE), ownPeel = tagCount(c, SELF_PEEL);
    const sample = roleBuilds[String(c.id)]?.play ?? ctx.builds.champions?.[String(c.id)]?.play ?? 0;
    let score = Math.log10(sample + 1) * 0.72;
    const fitNotes = [];
    const matchup = matchupInfo(ctx, c.id, matchupScope, roleKey);
    const otherMatchup = offLaneEnemyIds.length ? matchupInfo(ctx, c.id, offLaneEnemyIds, roleKey) : { good: [], bad: [], score: 0 };
    if (enemyIds.length && enemyDive >= 3) {
      if (ownMobile) { score += 2.4; fitNotes.push({ level: 'good', short: '有位移好拉扯', full: `${c.name} 自带位移/隐身，面对突进多一张保命牌。` }); }
      else { score -= 1.6; fitNotes.push({ level: 'warn', short: '缺位移怕贴脸', full: `${c.name} 缺位移/隐身，容易被敌方突进贴脸。` }); }
    }
    if (enemyIds.length && enemyHard >= 3 && ownPeel) { score += 1.4; fitNotes.push({ level: 'good', short: '有自保少吃先手', full: `${c.name} 有自保技能，能少吃一轮敌方硬控先手。` }); }
    else if (enemyIds.length && enemyHard >= 4 && !ownPeel && !ownMobile) { score -= 1.3; fitNotes.push({ level: 'warn', short: '无自保怕硬控', full: `${c.name} 没有自保/位移，先手命中风险高。` }); }
    if (alliesProtect >= 2) {
      score += 0.7;
      fitNotes.push({ level: 'good', short: '保护多可站桩', full: `我方已有 ${alliesProtect} 个保护/回复技能，${c.name} 可以更放心持续输出。` });
    }
    if (alliesEngage >= 3 && ownMobile) { score += 0.65; fitNotes.push({ level: 'good', short: '机动可跟开团', full: `我方有先手/控制，${c.name} 的机动性更容易跟上开团窗口。` }); }
    if (enemyProtect >= 3 && ['PULL', 'BURST', 'DASH', 'GAP_CLOSE'].some(t => c.abilities.some(a => a.tags.includes(t)))) { score += 0.45; fitNotes.push({ level: 'good', short: '强开/爆发破保护', full: `敌方保护/回复 ${enemyProtect} 个，${c.name} 的强开/爆发更能穿透。` }); }
    if (sample >= 1000) score += 0.35;
    // 对线英雄样本权重最高；其余已亮位置只做小幅参考，避免对线被中野英雄带偏。
    score += matchup.score + (laneFocused ? otherMatchup.score * 0.35 : 0);
    // 辅助搭配只在「我是 ADC + 我方辅助已亮」时参与排序与理由；其余情况为 null，不改变原逻辑。
    const synergy = useSynergy ? buildSynergy(supportChamp, c) : null;
    const compLevel = fitNotes.some(n => n.level === 'warn') ? 'warn' : fitNotes.some(n => n.level === 'good') ? 'good' : 'neutral';
    const compFit = {
      level: compLevel,
      label: compLevel === 'warn' ? '阵容需谨慎' : compLevel === 'good' ? '阵容适配' : '看熟练度',
      short: `${shortEnemy}；${shortAlly}；${fitNotes.length ? fitNotes.slice(0, 2).map(n => n.short).join('；') : '看熟练度'}`,
      text: `${enemyLine}；${allyLine}。${fitNotes.length ? fitNotes.slice(0, 2).map(n => n.full).join('') : '双方阵容暂未拉开差距，优先选熟练度高的英雄。'}`,
    };
    const reasons = [];
    if (synergy) reasons.push(`搭配 ${supportChamp.name}：${synergy.text}`);
    const laneParts = [];
    if (matchup.good.length) laneParts.push(`对位好打：${matchup.good.map(g => `${g.name} ${pct(g.winRate)}（${Number(g.play || 0).toLocaleString('zh-CN')} 场）`).join('、')}`);
    if (matchup.bad.length) laneParts.push(`对位难打：${matchup.bad.map(b => `${b.name} ${pct(b.winRate)}`).join('、')}`);
    if (laneParts.length) reasons.push(`${laneParts.join('；')}（本局位置对位样本，按对线英雄估算）。`);
    reasons.push(`阵容：${compFit.text}`);
    if (!laneParts.length) reasons.push(laneKnown && !laneFocused ? `你本局是${myLane.label}，对线英雄还没亮；先按双方阵容、样本与熟练度参考。` : sample >= 1000 ? `本位置排位样本约 ${sample.toLocaleString('zh-CN')} 场，作为较稳的常规选择，仍以你的熟练度优先。` : `当前阵容没有足够信息拉开差距；优先选你熟练、能稳定发挥的${myLane ? (roleKey === 'adc' ? '射手' : `${myLane.label}英雄`) : '英雄'}。`);
    ranked.push({ id: c.id, apiId: c.apiId, name: c.name, epithet: c.epithet, portrait: `/assets/icons/${c.id}.png`, samplePlay: sample, risk: res.risk?.tier ?? '', reasons: reasons.slice(0, synergy ? 3 : 2), mobile: Boolean(ownMobile), selfPeel: Boolean(ownPeel), score, matchup, otherMatchup: { good: otherMatchup.good, bad: otherMatchup.bad }, compFit, laneOpponents, synergy: synergy ? { score: synergy.score, tier: synergy.tier, label: synergy.label, special: synergy.special, styleLabel: synergy.styleLabel, short: synergy.short, text: synergy.text } : null, runes: runeInfoFor(ctx, c.id, roleKey), summonerSpells: spellInfoFor(ctx, c.id, roleKey) });
  }
  // 先按这一局的阵容适配度，再用该位置的大样本与英雄编号稳定打破同分。
  // 分数是透明的规则排序，不是胜率；只用于推荐最多三名“可考虑”的备选。
  const matchupRank = c => c.matchup?.good?.length ? 2 : c.matchup?.bad?.length ? 0 : 1;
  // 辅助已亮且我是 ADC：搭配度是第一排序键；同分再用原来的对位/阵容/样本规则打破并列。
  ranked.sort((a, b) => (useSynergy ? ((Number(b.synergy?.score) || 0) - (Number(a.synergy?.score) || 0)) : 0) || (matchupRank(b) - matchupRank(a)) || (b.score - a.score) || (b.samplePlay - a.samplePlay) || String(a.id).localeCompare(String(b.id)));
  const candidates = ranked.slice(0, 3);

  const actor = bp.currentActor;
  const ownTurn = Boolean(actor?.isLocal);
  let nextStep;
  if (bp.phase === 'FINALIZATION') nextStep = '选人已经接近锁定：趁最后几秒先看符文和核心装，进入游戏后自动切到实战指挥。';
  else if (ownTurn && actor?.type === 'ban') nextStep = '现在轮到你禁用：禁用你实战里最难处理的英雄；本工具不会替你操作客户端。下面先按你已预选的英雄准备思路。';
  else if (ownTurn && actor?.type === 'pick') nextStep = ownBase ? (local?.locked ? `你已锁定 ${ownBase.name}，趁对手继续选人先看下方对位重点。` : `你预选了 ${ownBase.name}：确认前先看下方风险；确定就点锁定。`) : `现在轮到你选：先从下方候选挑一个，再用中文搜索选定你熟练的${roleNoun}。`;
  else if (actor && actor.type === 'pick') nextStep = actor.isAlly ? `队友正在选择：你先在下方预选自己的${roleNoun}，并观察对手已亮出的威胁。` : `对手正在选择：留意他新亮出的英雄会怎样威胁${roleKey === 'adc' ? '下路' : (myLane ? myLane.label : '你这路')}，别只看己方这边的伤害。`;
  else if (actor?.type === 'ban') nextStep = '正在禁用阶段：先和队友沟通想玩的英雄，看到敌方关键位置亮了再调整你的选择。';
  else nextStep = '还没轮到你行动：先根据已亮阵容想清楚这局该防谁，再决定要不要换英雄。';
  if (bp.phase === 'FINALIZATION') nextStep = '英雄已锁定：不要再纠结换人，先看下方符文与装备底稿；进入对局后实战指挥会自动接上。';

  const notes = [];
  if (ownBase && analysis) {
    const top = analysis.enemies.slice(0, 3).map(e => e.champion.name);
    if (top.length) notes.push(`你当前选择的 ${ownBase.name} 最该先盯：${top.join('、')}。${analysis.enemies[0]?.keyPoint ?? ''}`);
    if (ownMatchup?.good?.length) notes.push(`${ownBase.name} 对位好打：${ownMatchup.good.map(g => `${g.name} ${pct(g.winRate)}`).join('、')}（本局位置对位样本）。`);
    if (ownMatchup?.bad?.length) notes.push(`${ownBase.name} 对位要小心：${ownMatchup.bad.map(g => `${g.name} ${pct(g.winRate)}`).join('、')}（本局位置对位样本）。`);
    if (analysis.risk?.summary) notes.push(analysis.risk.summary);
    if (allyOthers.length) notes.push(`己方已有 ${allyOthers.map(c => c.name).join('、')}：${alliesProtect ? `合计 ${alliesProtect} 个保护/回复手段，尽量让队友的保护/控制技能和你的输出窗口重叠。` : '现有队友更偏进攻/开团，不能默认有人时刻保你，闪现和站位要更谨慎。'}`);
    if (rec?.build?.core?.length) notes.push(`当前出装方向：${rec.build.core.map(i => i.name).join(' → ')}${rec.build.boots ? `；鞋子通常选 ${rec.build.boots.name}` : ''}。选人结束前不用急着背，会对局内按金币和阵容提示。`);
  } else if (allyOthers.length) notes.push(`己方已亮 ${allyOthers.map(c => c.name).join('、')}。先想好团队靠什么赢：有硬开团可考虑跟伤害且自保的输出位；队友偏保护则要避免无位移、被先手就交闪的脆皮。`);
  if (enemyAll.length) notes.push(`敌方已亮 ${enemyAll.map(c => c.name).join('、')}。注意：只按已公开的英雄评估，没亮出的位置可能补上钩子、强开或刺客。`);
  else if (!ownTurn) notes.push('敌方还没有亮出英雄：任何选人建议都只是阵容结构的预判，不是对未知对手的确定答案。');
  if (allyOthers.length === 0 && enemyAll.length === 0 && !ownBase) notes.push('选人刚开始，信息还很少：先选你最熟练的英雄，等敌方关键位置亮了再看对位风险。');
  if (bp.allyBans?.length) notes.push(`我方已禁：${bp.allyBans.map(id => ctx.champsById.get(String(id))?.name).filter(Boolean).join('、')}。对方已禁：${bp.enemyBans?.map(id => ctx.champsById.get(String(id))?.name).filter(Boolean).join('、') || '暂无数据'}。`);

  // 锁定英雄后：只给已锁定英雄的攻略简要（技能加点 / 符文 / 出装），并按对线英雄做调整。
  let guide = null;
  if (ownLocked && ownBase) {
    const laneChamps = laneOppIds.map(id => ctx.champsById.get(String(id))).filter(Boolean);
    const focusChamps = laneFocused ? laneChamps : enemyAll;
    const laneHard = countOver(focusChamps, HARD_CC);
    const laneDive = countOver(focusChamps, DIVE);
    const laneSustain = countOver(focusChamps, SUSTAIN_TAGS);
    const focusRoles = new Set(focusChamps.flatMap(c => c.roles ?? []));
    const physical = ['射手', '战士', '刺客', '坦克'].some(r => focusRoles.has(r));
    const magic = focusRoles.has('法师');
    let laneTips = [];
    if (laneFocused) {
      try {
        const la = analyzeComposition(dataset, { myRole: roleKey, myId: ownBase.id, enemyIds: laneOppIds, allyIds });
        laneTips = (la?.enemies ?? [])
          .filter(e => laneOppIds.includes(String(e.champion.id)))
          .slice(0, 2)
          .map(e => ({ id: String(e.champion.id), name: e.champion.name, portrait: `/assets/icons/${e.champion.id}.png`, level: e.level?.label || '', tone: e.level?.tone || '', text: e.keyPoint || '' }));
      } catch { laneTips = []; }
    }
    const orderInfo = skillOrderFor(ownBase, roleKey);
    const skillNames = orderInfo.order.map(key => ({ key, name: (ownBase.abilities ?? []).find(x => x.key === key)?.name || '' }));
    const baseBootsId = String(rec?.build?.boots?.id || '');
    const tweaks = [];
    if (focusChamps.length) {
      const focusNames = focusChamps.map(c => c.name).join('、');
      if (laneHard >= 2) {
        tweaks.push({ kind: 'rune', label: '符文调整', text: `对线 ${focusNames} 控制足：副系可换 坚决（骸骨镀层 + 坚定）`, icons: [runeInfo(ctx, 8473), runeInfo(ctx, 8242)].filter(Boolean) });
        tweaks.push({ kind: 'spell', label: '双招调整', text: '若经常被先手开到，可把虚弱/屏障之一换 净化', icons: [spellInfo(ctx, 1)].filter(Boolean) });
      }
      if (physical && baseBootsId !== '3047') tweaks.push({ kind: 'item', label: '鞋子备选', text: `对线 ${focusNames} 有物理压力：可选 铁板靴（护甲鞋）`, icons: [itemInfo(ctx, 3047)].filter(Boolean) });
      if ((magic || laneHard >= 2) && baseBootsId !== '3111') tweaks.push({ kind: 'item', label: '鞋子备选', text: `对线 ${focusNames} 魔法伤害/控制多：可选 水银之靴（魔抗鞋）`, icons: [itemInfo(ctx, 3111)].filter(Boolean) });
      if (laneSustain >= 1) tweaks.push({ kind: 'item', label: '重伤', text: `对线 ${focusNames} 有回复/护盾：中前期早出 凡性的提醒 处理回复`, icons: [itemInfo(ctx, 3033)].filter(Boolean) });
      if (laneDive >= 2 || laneHard >= 2) tweaks.push({ kind: 'item', label: '防强杀', text: `对线 ${focusNames} 强开/爆发足：第三、四件可备 守护天使 防被秒`, icons: [itemInfo(ctx, 3026)].filter(Boolean) });
    }
    guide = {
      locked: true,
      champion: { id: ownBase.id, name: ownBase.name, epithet: ownBase.epithet || '', portrait: `/assets/icons/${ownBase.id}.png`, roles: ownBase.roles ?? [] },
      lane: { known: laneFocused, label: myLane?.label || '', opponents: laneOpponents, text: laneFocused ? `对线 ${laneOpponents.map(x => x.name).join('、')}` : '对线英雄还没亮：先按已亮敌方与本地样本给出参考，亮了会自动更新' },
      laneTips, tweaks,
      skill: { order: orderInfo.order, names: skillNames, tip: orderInfo.tip, source: orderInfo.source, verified: Boolean(orderInfo.verified), main: orderInfo.order[0] || 'Q' },
      runes: rec?.runes?.keystone ? { keystone: rec.runes.keystone, primaryTree: rec.runes.primaryTree, secondaryTree: rec.runes.secondaryTree, primary: rec.runes.primary ?? [], secondary: rec.runes.secondary ?? [], shards: rec.runes.shards ?? [], keystoneIcon: rec.runes.primaryItems?.[0]?.icon || '' } : null,
      spells: rec?.summonerSpells?.list?.length ? { list: rec.summonerSpells.list.map(s => ({ name: s.name, icon: s.icon })) } : null,
      build: rec?.build ? { core: rec.build.core ?? [], boots: rec.build.boots || null, starter: rec.build.starter ?? [] } : null,
      basis: laneFocused
        ? `已锁定 ${ownBase.name}：以下攻略按对线 ${laneOpponents.map(x => x.name).join('、')} 与本地样本给出`
        : `已锁定 ${ownBase.name}：对线英雄还没亮，先按已亮敌方与本地样本给出`,
    };
  }

  return {
    own: ownBase ? { id: ownBase.id, name: ownBase.name, epithet: ownBase.epithet, portrait: `/assets/icons/${ownBase.id}.png`, roles: ownBase.roles, locked: ownLocked } : null,
    headline: ownBase ? (ownLocked ? `${ownBase.name} 已锁定：按这套对位准备进游戏` : `你预选了 ${ownBase.name}：锁定前最后看一眼整局威胁`) : (enemyAll.length ? `敌方已亮 ${enemyAll.map(c => c.name).join('、')}：现在选什么${roleKey === 'adc' ? 'ADC' : (myLane ? `${myLane.label}英雄` : '英雄')}？` : '从选人开始：先定你的英雄，再补整局意识'),
    nextStep, notes: notes.slice(0, 5), candidates: ownLocked ? [] : candidates,
    bans: banList, banBasis, guide,
    ownMatchup, selection: { ally: teamSummary(bp.myTeam), enemy: teamSummary(bp.theirTeam) },
    myLane: myLane ? { key: myLane.key, position: myLane.position, label: myLane.label, source: myLane.source, scope: myLane.scope } : null,
    assistSynergy,
    analysisKnown: { enemies: analysis?.enemies?.length ?? enemyAll.length, allies: allyIds.length, riskTier: analysis?.risk?.tier ?? '' },
    rec, riskTags: { enemyDive, enemyHard, enemyProtect, alliesProtect, alliesEngage },
    compSummary: { laneOpponents, ally: allyAll.map(c => c.name), enemy: enemyAll.map(c => c.name), enemyDive, enemyHard, enemyProtect, alliesProtect, alliesEngage },
    disclaimer: '候选排序只使用本地英雄技能标签、当前已公开的双方阵容、对线英雄与我方辅助、OP.GG 冻结样本；不知道对方未亮出的英雄，也不知道你的熟练度，搭配分不是胜率预测。请以你实际熟练的英雄优先，工具不会替你选人或点技能。',
  };
}
