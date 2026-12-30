import assert from 'node:assert/strict';
import { chooseOverlayBrief, OVERLAY_ALERT_HOLD_MS } from '../public/overlay-core.mjs';

let passed = 0;
function check(name, fn) {
  try { fn(); passed += 1; }
  catch (err) { console.error('FAIL', name, '-', err.message); process.exitCode = 1; }
}

function makeState(plan, extra = {}) {
  return {
    status: 'demo',
    snapshot: { own: { level: 1 } },
    nowPlan: plan,
    ...extra,
  };
}
const alert = (over = {}) => ({ urgency: 'alert', tone: 'good', label: '商店机会', title: '够钱出「卢安娜的飓风」：把兵线变成购买机会', voiceKey: '商店机会|够钱出「卢安娜的飓风」：把兵线变成购买机会', voice: false, ...over });
const steady = () => ({ urgency: 'steady', tone: 'info', label: '现在最该做', title: '现在推完线就跟辅助走', voiceKey: '现在最该做|现在推完线就跟辅助走', voice: false });
const urgent = () => ({ urgency: 'urgent', tone: 'urgent', label: '现在先保命', title: '立刻脱离：生命只剩 28%', voiceKey: '现在先保命|立刻脱离：生命只剩 #%', voice: true });

check('steady 不显示', () => {
  const mem = { key: '', until: 0 };
  assert.equal(chooseOverlayBrief(makeState(steady()), 1000, mem), null);
  assert.equal(mem.key, '');
});

check('alert 显示并只给一句 title', () => {
  const mem = { key: '', until: 0 };
  const brief = chooseOverlayBrief(makeState(alert()), 1000, mem);
  assert.ok(brief);
  assert.equal(brief.text, alert().title);
  assert.equal(brief.tone, 'good');
  assert.equal(brief.persistent, false);
});

check('alert 在 6.5 秒内重复轮询不重复计时', () => {
  const mem = { key: '', until: 0 };
  assert.ok(chooseOverlayBrief(makeState(alert()), 1000, mem));
  assert.ok(chooseOverlayBrief(makeState(alert()), 4000, mem));
  assert.ok(chooseOverlayBrief(makeState(alert()), 1000 + OVERLAY_ALERT_HOLD_MS - 1, mem));
});

check('alert 到时后隐藏，同一原因不反复弹', () => {
  const mem = { key: '', until: 0 };
  chooseOverlayBrief(makeState(alert()), 1000, mem);
  assert.equal(chooseOverlayBrief(makeState(alert()), 1000 + OVERLAY_ALERT_HOLD_MS, mem), null);
  assert.equal(chooseOverlayBrief(makeState(alert()), 1000 + OVERLAY_ALERT_HOLD_MS + 5000, mem), null);
});

check('alert 换成另一原因会重新显示', () => {
  const mem = { key: '', until: 0 };
  chooseOverlayBrief(makeState(alert()), 1000, mem);
  const other = alert({ title: '小龙约 0:39 后刷新：先把兵线处理好', label: '资源倒计时', tone: 'warn', voiceKey: '资源倒计时|小龙约 #:# 后刷新：先把兵线处理好' });
  const b = chooseOverlayBrief(makeState(other), 1200, mem);
  assert.ok(b); assert.equal(b.text, other.title);
});

check('回到 steady 后同原因可以再次显示', () => {
  const mem = { key: '', until: 0 };
  chooseOverlayBrief(makeState(alert()), 1000, mem);
  assert.equal(chooseOverlayBrief(makeState(steady()), 3000, mem), null);
  assert.equal(mem.key, '');
  assert.ok(chooseOverlayBrief(makeState(alert()), 3500, mem));
});

check('urgent 持续显示直到条件解除', () => {
  const mem = { key: '', until: 0 };
  assert.ok(chooseOverlayBrief(makeState(urgent()), 1000, mem));
  assert.ok(chooseOverlayBrief(makeState(urgent()), 61000, mem));
  assert.equal(mem.until, Number.POSITIVE_INFINITY);
  assert.equal(chooseOverlayBrief(makeState(steady()), 62000, mem), null);
});

check('urgent 变回 alert 或标题改变仍安全', () => {
  const mem = { key: '', until: 0 };
  chooseOverlayBrief(makeState(urgent()), 1000, mem);
  const other = alert({ title: '敌方少了 2 人：现在把人数变成地图资源', label: '人数窗口', voiceKey: '人数窗口|敌方少了 # 人：现在把人数变成地图资源' });
  assert.ok(chooseOverlayBrief(makeState(other), 2000, mem));
});

check('等待/已结束/无 snapshot 不显示并清空限时记忆', () => {
  const mem = { key: '旧', until: 999999 };
  for (const status of ['waiting', 'demo-ended', 'ended']) {
    assert.equal(chooseOverlayBrief(makeState(alert(), { status }), 1000, mem), null);
    assert.equal(mem.key, '');
  }
  assert.equal(chooseOverlayBrief({ status: 'connected', nowPlan: alert() }, 1000, mem), null);
});

check('connected 真实对局状态可显示', () => {
  assert.ok(chooseOverlayBrief(makeState(alert(), { status: 'connected' }), 1000, { key: '', until: 0 }));
});

check('voice=true 但没有 urgency 也按提醒处理（不假设触发时间）', () => {
  const mem = { key: '', until: 0 };
  const b = chooseOverlayBrief(makeState(alert({ urgency: 'steady', voice: true })), 1000, mem);
  assert.ok(b);
});

check('空标题不显示并重置', () => {
  const mem = { key: 'x', until: 5000 };
  assert.equal(chooseOverlayBrief(makeState(alert({ title: '  ' })), 1000, mem), null);
  assert.equal(mem.key, '');
});

check('缺少 voiceKey 时按 label|title 数字归一化兜底', () => {
  const mem1 = { key: '', until: 0 };
  const mem2 = { key: '', until: 0 };
  const a = alert({ title: '还剩 30 秒', voiceKey: undefined, label: '资源倒计时' });
  const b = alert({ title: '还剩 29 秒', voiceKey: undefined, label: '资源倒计时' });
  const x = chooseOverlayBrief(makeState(a), 1000, mem1);
  const y = chooseOverlayBrief(makeState(b), 1200, mem2);
  assert.ok(x); assert.ok(y); assert.equal(x.key, y.key);
});

if (process.exitCode) console.error('overlay-brief regression: FAILED');
else console.log('PASS overlay-brief regression: ' + passed + ' 项');
