/**
 * 教练中心 · 本地档案。
 * 只读取 live-coach 自己写出的本机复盘报告；不访问网络、不伪造战绩/胜率。
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const num = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};
const round = (value, digits = 2) => {
  const n = num(value);
  const scale = 10 ** digits;
  return Math.round(n * scale) / scale;
};

function kdaOf(score = {}) {
  return round((num(score.kills) + num(score.assists)) / Math.max(1, num(score.deaths)));
}

function championOf(value) {
  const c = value && typeof value === 'object' ? value : {};
  return {
    id: String(c.id ?? ''),
    name: String(c.name ?? '未知英雄'),
    portrait: typeof c.portrait === 'string' ? c.portrait : '',
  };
}

/** 把一份本机复盘压成不含长文本/时间线的展示项。 */
export function summarizeReport(report) {
  if (!report || typeof report !== 'object') return null;
  const score = report.score || {};
  return {
    id: String(report.id ?? ''),
    endedAt: typeof report.endedAt === 'string' ? report.endedAt : '',
    champion: championOf(report.champion),
    durationSec: num(report.durationSec),
    durationText: String(report.durationText || ''),
    outcome: String(report.outcome || '结果以客户端结算为准'),
    score: {
      kills: num(score.kills),
      deaths: num(score.deaths),
      assists: num(score.assists),
      cs: num(score.cs),
      csPerMin: round(score.csPerMin),
      level: num(score.level),
      wardScore: round(score.wardScore),
      completedItems: Array.isArray(score.completedItems) ? score.completedItems.length : 0,
    },
    kda: kdaOf(score),
    strengths: Array.isArray(report.strengths) ? report.strengths.slice(0, 6).map(s => ({ title: String(s.title || ''), text: String(s.text || '') })) : [],
    improvements: Array.isArray(report.improvements) ? report.improvements.slice(0, 4).map(s => ({ id: String(s.id || ''), title: String(s.title || ''), text: String(s.text || ''), drill: String(s.drill || '') })) : [],
    focus: report.focus && typeof report.focus === 'object'
      ? { id: String(report.focus.id || ''), title: String(report.focus.title || ''), drill: String(report.focus.drill || '') }
      : null,
  };
}

/**
 * 输入原始报告（可含演示/重复 latest.json），输出去重、不含演示的本地档案统计。
 * 结果字段命名保持稳定，供 /api/archive 与回归测试共用。
 */
export function summarizeReports(rawReports = []) {
  const seen = new Set();
  const reports = [];
  for (const raw of Array.isArray(rawReports) ? rawReports : []) {
    if (!raw || typeof raw !== 'object' || raw.isDemo) continue;
    const item = summarizeReport(raw);
    if (!item) continue;
    const key = item.id || `${item.endedAt}|${item.champion.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // 保留原始 strengths / improvements / limits 给最近一份报告。
    item._raw = raw;
    reports.push(item);
  }
  reports.sort((a, b) => Date.parse(b.endedAt || 0) - Date.parse(a.endedAt || 0));

  const totals = { kills: 0, deaths: 0, assists: 0, cs: 0, wardScore: 0, durationSec: 0 };
  const championMap = new Map();
  const focusMap = new Map();
  let kdaSum = 0;
  for (const r of reports) {
    const s = r.score;
    totals.kills += s.kills; totals.deaths += s.deaths; totals.assists += s.assists;
    totals.cs += s.cs; totals.wardScore += s.wardScore; totals.durationSec += r.durationSec;
    kdaSum += r.kda;
    const key = r.champion.id || r.champion.name;
    const pool = championMap.get(key) || { ...r.champion, games: 0, kda: 0, csPerMin: 0, deaths: 0 };
    pool.games += 1; pool.kda += r.kda; pool.csPerMin += s.csPerMin; pool.deaths += s.deaths;
    championMap.set(key, pool);
    if (r.focus?.title) {
      const f = focusMap.get(r.focus.title) || { title: r.focus.title, drill: r.focus.drill || '', count: 0 };
      f.count += 1; if (!f.drill && r.focus.drill) f.drill = r.focus.drill;
      focusMap.set(r.focus.title, f);
    }
  }
  const n = reports.length;
  const champions = [...championMap.values()].map(c => ({
    ...c,
    games: c.games,
    kda: round(c.kda / c.games),
    csPerMin: round(c.csPerMin / c.games),
    deaths: round(c.deaths / c.games, 1),
  })).sort((a, b) => b.games - a.games || b.kda - a.kda);
  const focus = [...focusMap.values()].sort((a, b) => b.count - a.count);

  const latestRaw = reports[0]?._raw || null;
  const latest = latestRaw ? {
    id: String(latestRaw.id || ''),
    endedAt: latestRaw.endedAt || '',
    strengths: Array.isArray(latestRaw.strengths) ? latestRaw.strengths.slice(0, 6) : [],
    improvements: Array.isArray(latestRaw.improvements) ? latestRaw.improvements.slice(0, 4) : [],
    focus: latestRaw.focus && typeof latestRaw.focus === 'object' ? {
      id: String(latestRaw.focus.id || ''),
      title: String(latestRaw.focus.title || ''),
      drill: String(latestRaw.focus.drill || ''),
    } : null,
    limits: String(latestRaw.limits || ''),
  } : null;

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    reports: reports.map(({ _raw, ...rest }) => rest),
    totals: {
      games: n,
      ...totals,
      kda: round((totals.kills + totals.assists) / Math.max(1, totals.deaths)),
      csPerMin: round(n ? totals.cs / Math.max(1, totals.durationSec / 60) : 0),
      durationMin: round(n ? totals.durationSec / 60 : 0, 1),
    },
    averages: {
      kda: round(n ? kdaSum / n : 0),
      deaths: round(n ? totals.deaths / n : 0, 1),
      csPerMin: round(n ? reports.reduce((s, r) => s + r.score.csPerMin, 0) / n : 0),
      wardScore: round(n ? totals.wardScore / n : 0, 1),
      durationMin: round(n ? totals.durationSec / n / 60 : 0, 1),
    },
    champions,
    focus,
    latest,
  };
}

/** 读取 reports 目录（latest.json + live-*.json），忽略坏 JSON；全部在内存中完成。 */
export async function buildArchivePayload(reportsDir) {
  let files = [];
  try {
    files = (await readdir(reportsDir)).filter(name => name === 'latest.json' || /^live-.*\.json$/.test(name));
  } catch { /* 还没有本地复盘目录 */ }
  const raw = [];
  for (const name of files) {
    try { raw.push(JSON.parse(await readFile(join(reportsDir, name), 'utf8'))); } catch { /* 单份损坏不影响其余档案 */ }
  }
  return summarizeReports(raw);
}
