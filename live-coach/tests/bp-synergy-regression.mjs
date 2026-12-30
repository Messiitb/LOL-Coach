// 运行：runtime\node.exe live-coach\tests\bp-synergy-regression.mjs
// BP 阶段辅助 × ADC 搭配规则回归（3.0 修订）：纯本地透明规则，不连接网络、不读实时胜率。
import fs from 'node:fs';
import {
  ADC_TRAITS, adcTraits, buildSynergy, describeSupport, supportStyleLabel, supportStyles, synergyTier,
} from '../src/bp-synergy.mjs';

let passed = 0;
let failed = 0;
function ok(cond, name) {
  if (cond) { passed++; console.log(`PASS ${name}`); }
  else { failed++; console.error(`FAIL ${name}`); }
}
function eq(actual, expected, name) {
  ok(JSON.stringify(actual) === JSON.stringify(expected), name);
  if (JSON.stringify(actual) !== JSON.stringify(expected)) console.error(`   got ${JSON.stringify(actual)} want ${JSON.stringify(expected)}`);
}

const root = new URL('../../', import.meta.url);
const dataset = JSON.parse(fs.readFileSync(new URL('../public/assets/data/champions.json', import.meta.url), 'utf8'));
const byName = Object.fromEntries(dataset.champions.map(c => [c.name, c]));
const supports = dataset.champions.filter(c => (c.roles || []).includes('辅助'));
const adcs = dataset.champions.filter(c => (c.roles || []).includes('射手'));
const syn = (s, a) => buildSynergy(byName[s], byName[a]);
const ranked = (s) => adcs.map(a => ({ a, r: buildSynergy(byName[s], a) }))
  .filter(x => x.r).sort((x, y) => y.r.score - x.r.score || String(x.a.id).localeCompare(String(y.a.id)));

// 1. 数据覆盖：43 名辅助 / 33 名射手全部有规则或兜底，不遗漏任何一端
ok(supports.length === 43 && adcs.length === 33, '英雄池数据：43 名辅助与 33 名射手（用于搭配推荐）');
ok(adcs.every(a => (ADC_TRAITS[String(a.id)] || []).length > 0 && adcTraits(a).length > 0), '33 名射手全部有显式 ADC 特征标签');
ok(supports.every(s => supportStyles(s).length > 0 && describeSupport(s)?.styleLabel && describeSupport(s)?.portrait), '43 名辅助全部有至少一种可识别风格与摘要');
ok(describeSupport(byName['艾希']).styleLabel.includes('消耗') && describeSupport(byName['赛娜']).styleLabel.includes('消耗') && describeSupport(byName['赛娜']).styleLabel.includes('保护'), '消耗/先手型辅助（艾希、赛娜走辅助位）的风格标签含「消耗」，赛娜同时含「保护」');
ok(describeSupport(byName['蕾欧娜']).styleLabel.includes('强开') && describeSupport(byName['璐璐']).styleLabel.includes('保护') && describeSupport(byName['布里茨']).styleLabel.includes('钩') && describeSupport(byName['莫甘娜']).styleLabel.includes('法师'), '四类主要辅助风格标签可读（强开硬辅/保护软辅/先手钩辅/法师辅助）');
ok(describeSupport(null) === null && buildSynergy(null, byName['金克丝']) === null && buildSynergy(byName['璐璐'], null) === null, '缺少辅助或 ADC 时返回 null，不抛错');

// 2. 43 × 33 所有组合都能算出有限分数与可读说明，档位与阈值一致
let pairCount = 0;
let pairsOk = true;
for (const s of supports) {
  for (const a of adcs) {
    const r = buildSynergy(s, a);
    if (!r) { pairsOk = false; continue; }
    const expectTier = r.score >= 4.5 ? 'best' : r.score >= 3 ? 'good' : r.score >= 1.5 ? 'ok' : 'low';
    const expectLabel = { best: '绝佳搭配', good: '很搭', ok: '可以搭配', low: '一般' }[expectTier];
    if (!Number.isFinite(r.score) || r.score < 0 || r.tier !== expectTier || r.label !== expectLabel) pairsOk = false;
    if (!r.text || !/[。]$/.test(r.text) || !r.short || !r.styleLabel || !r.traits.length) pairsOk = false;
    if (r.supportId !== String(s.id) || r.adcId !== String(a.id) || r.supportName !== s.name || r.adcName !== a.name) pairsOk = false;
    pairCount++;
  }
}
ok(pairsOk && pairCount === 43 * 33, `全部 ${supports.length}×${adcs.length}=${pairCount} 组辅助×ADC 组合都有有限搭配分、档位标签与可读说明`);
eq([synergyTier(4.5), synergyTier(4.49), synergyTier(3), synergyTier(2.99), synergyTier(1.5), synergyTier(1.49), synergyTier(0)],
  [{ tier: 'best', label: '绝佳搭配' }, { tier: 'good', label: '很搭' }, { tier: 'good', label: '很搭' }, { tier: 'ok', label: '可以搭配' }, { tier: 'ok', label: '可以搭配' }, { tier: 'low', label: '一般' }, { tier: 'low', label: '一般' }],
  '搭配档位阈值：≥4.5 绝佳 / ≥3 很搭 / ≥1.5 可以搭配 / 其余 一般');

// 3. 经典搭档表：有专门说明、额外加分且描述不重复堆叠
const classics = [
  ['璐璐', '金克丝', '经典「璐璐+金克丝」'], ['璐璐', '克格莫', '经典「璐璐+克格莫」'],
  ['娜美', '卢锡安', '经典「娜美+卢锡安」'], ['洛', '霞', '经典「霞+洛」'],
  ['塔里克', '卡莉丝塔', '经典「塔里克+卡莉丝塔」'], ['布隆', '卢锡安', '经典「布隆+卢锡安」'],
  ['莫甘娜', '凯特琳', '经典「莫甘娜+凯特琳」'], ['悠米', '泽丽', '经典「悠米+泽丽」'],
  ['锤石', '德莱文', '经典「锤石+德莱文」'], ['锤石', '卡莉丝塔', '经典「锤石+卡莉丝塔」'],
  ['布里茨', '德莱文', '经典「布里茨+德莱文」'], ['诺提勒斯', '德莱文', '经典「诺提勒斯+德莱文」'],
  ['卡尔玛', '伊泽瑞尔', '经典「卡尔玛+伊泽瑞尔」'], ['迦娜', '金克丝', '经典「迦娜+金克丝」'],
];
ok(classics.every(([s, a, phrase]) => { const r = syn(s, a); return r?.special === true && r.text.includes(phrase) && r.score > 0; }), `经典搭档表 ${classics.length} 组：专项加分并在理由里写明组合`);
{
  const r = syn('璐璐', '金克丝');
  ok(r.text.endsWith('。') && r.text.split('。').length === 2 && !r.text.includes('持续输出型大核'), '有经典说明时只输出该说明，不再拼接通用短语（避免重复）');
  eq(r.score, 4.7, '璐璐+金克丝：通用规则 3.3 + 经典搭档 1.4 = 4.7');
  eq([r.tier, r.label], ['best', '绝佳搭配'], '璐璐+金克丝：档位为绝佳搭配');
  eq([r.style, r.supportName, r.adcName], ['enchanter', '璐璐', '金克丝'], '结果带主风格、辅助名与 ADC 名');
  ok(r.short.includes('璐璐') && r.short.includes('金克丝'), '璐璐+金克丝：侧栏一行说明带辅助名与 ADC 名');
}
{
  const r = syn('娜美', '卢锡安');
  ok(r.score === 4.4 && r.short.includes('经典搭档') && r.text.includes('娜美') && r.text.includes('卢锡安'), '娜美+卢锡安：经典搭档文案可读且排在其候选第一（分数 4.4）');
  const r2 = syn('蕾欧娜', '卡莉丝塔');
  ok(r2.tier === 'best' && r2.text.includes('蕾欧娜') && r2.text.includes('卡莉丝塔') && r2.short.includes('蕾欧娜'), '蕾欧娜+卡莉丝塔：强开硬控与持续跟伤害的通用说明');
  const r3 = syn('悠米', '泽丽');
  ok(r3.tier === 'best' && r3.text.includes('经典「悠米+泽丽」'), '悠米+泽丽：经典搭档说明');
}

// 4. 场景化排序：不同风格辅助各自的首选/前三符合预期（只看本规则，不含对位与样本）
const top = (s, n = 3) => ranked(s).slice(0, n).map(x => x.a.name);
const TOP1_IN = {
  '璐璐': ['金克丝', '克格莫'], '娜美': ['卢锡安'], '洛': ['霞'], '莫甘娜': ['凯特琳'], '蕾欧娜': ['卡莉丝塔'],
  '锤石': ['卡莉丝塔'], '布隆': ['卡莎'], '悠米': ['希维尔'], '塔里克': ['卡莉丝塔'], '布里茨': ['德莱文'],
  '诺提勒斯': ['莎弥拉', '卡莉丝塔'], '米利欧': ['艾希', '凯特琳'], '芮尔': ['莎弥拉', '卡莉丝塔'], '塔姆': ['卡莎'], '派克': ['莎弥拉'],
};
ok(Object.entries(TOP1_IN).every(([s, allowed]) => allowed.includes(top(s, 1)[0])), `典型辅助 ${Object.keys(TOP1_IN).length} 名的首选 ADC 符合搭配定位（软辅配大核/硬辅配强开/钩辅配爆发）`);
eq(top('璐璐'), ['金克丝', '克格莫', '艾希'], '璐璐：前三为金克丝、克格莫、艾希');
eq(top('蕾欧娜'), ['卡莉丝塔', '莎弥拉', '卡莎'], '蕾欧娜：前三为卡莉丝塔、莎弥拉、卡莎（强开硬控型搭档）');
eq(top('布隆').slice(0, 2), ['卡莎', '卢锡安'], '布隆：前二为卡莎、卢锡安（被动叠层与反手保护）');
eq(top('娜美'), ['卢锡安', '艾希', '凯特琳'], '娜美：前三为卢锡安、艾希、凯特琳');
eq(top('莫甘娜').slice(0, 3), ['凯特琳', '厄运小姐', '韦鲁斯'], '莫甘娜：前三为凯特琳、厄运小姐、韦鲁斯（禁锢接夹子/远程消耗）');
ok(ranked('锤石').slice(0, 3).every(x => x.r.score >= 4.5), '锤石：前三名都达到「绝佳搭配」档');
ok(supports.every(s => { const list = ranked(s.name); return list.length === 33 && list[0].r.score >= list[1].r.score && list[1].r.score >= list[2].r.score && list[0].r.score >= 1.5; }), '43 名辅助各自都有完整的 33 名 ADC 搭配排序，首选分数至少 1.5 分');
{
  const poor = syn('阿利斯塔', '凯特琳');
  ok(poor.score === 0 && poor.tier === 'low' && poor.text.includes('阿利斯塔'), '不合拍的组合（强开辅配需要拉开距离的射手）分数不低于 0，档位为「一般」并给出保守说明');
}

// 5. 未知英雄与兜底：不认识的辅助回退旧推荐，未知射手仍有兜底标签
{
  const unknownSup = { id: 99999, name: '测试辅助', roles: ['辅助'], abilities: [] };
  ok(supportStyles(unknownSup).length === 0 && describeSupport(unknownSup)?.styleLabel === '常规辅助' && buildSynergy(unknownSup, byName['金克丝']) === null, '不认识的辅助：无风格可用，返回 null（调用方回退原推荐）');
  const unknownAdc = { id: 88888, name: '测试射手', roles: ['射手'], abilities: [] };
  eq(adcTraits(unknownAdc), ['aaspeed'], '未收录的射手：按普攻型兜底特征处理');
  const r = buildSynergy(byName['璐璐'], unknownAdc);
  ok(r && r.score > 0 && r.text.includes('测试射手') && r.text.endsWith('。'), '未收录的射手仍能按兜底特征得到搭配说明');
  const tankSup = { id: 77777, name: '测试坦克辅助', roles: ['坦克'], abilities: [{ tags: ['STUN'] }] };
  eq(supportStyles(tankSup), ['engage'], '未收录的坦克辅助：按硬控标签兜底为强开型');
  ok(supportStyleLabel([]) === '' && supportStyleLabel(['enchanter']) === '保护/增益型软辅', '风格标签拼接正确，空风格返回空串');
}

console.log(failed ? `BP_SYNERGY_REGRESSION FAIL ${passed} passed / ${failed} failed` : `BP_SYNERGY_REGRESSION ${passed}/${passed + failed} PASS`);
process.exit(failed ? 1 : 0);
