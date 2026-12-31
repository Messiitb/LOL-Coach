// 运行：D:\LoL-ADC-Training\runtime\node.exe live-coach\tests\bp-window-stability-regression.mjs
// 回归：BP 浮窗「对局看板」总是闪、偶尔断联。
// 根因：
//  1) LcuReadOnly._poll 每轮开头先清空 bpIdentity，读取期间服务端并发取快照会把正在进行的选人误判成已离开，
//     BpAlliesService 清会话并中止在途请求 → 下轮重建 sessionId，前端先显示“正在读取对局名单”再显示列表；
//  2) 单次瞬时读取失败（超时/连接抖动/选人刚切换）立即把 bp.active 置 false；
//  3) 主窗/独立窗一检测到 bp.active 变 false 就立即关闭 BP 浮窗，下一轮恢复又重开；
//  4) 同页刷新每次都整块重写 innerHTML。
import fs from 'node:fs';
import { LcuReadOnly, extractBpIdentity } from '../src/lcu-readonly.mjs';
import { BpAlliesService } from '../src/bp-allies/service.mjs';

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log('PASS ' + name); }
  catch (e) { failed += 1; console.log('FAIL ' + name + '\n  ' + (e?.stack || e)); process.exitCode = 1; }
}
function assert(cond, msg = 'assert failed') { if (!cond) throw new Error(msg); }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const CL = 'x --remoting-auth-token=tok123 --app-port=64414';
const CS_OK = {
  localPlayerCellId: 0,
  myTeam: [{ cellId: 0, assignedPosition: 'bottom', championId: 0, championPickIntent: 0, nameVisibilityType: 'HIDDEN' }],
  theirTeam: [],
  actions: [],
  timer: { phase: 'BAN_PICK', adjustedTimeLeftInPhase: 20000, totalTimeInPhase: 30000 },
};
function makeLcu() {
  const lcu = new LcuReadOnly({ champsById: new Map() }, { execFile: async () => ({ stdout: CL }) });
  lcu.creds = { token: 'tok123', port: 64414 };
  lcu.credsAt = Date.now();
  return lcu;
}

await test('轮询读取期间不再清空 bpIdentity：并发快照不丢会话（对局看板不闪回“正在读取名单”）', async () => {
  const lcu = makeLcu();
  let gate = null;
  let resolveGate = null;
  lcu.request = async path => {
    if (path.includes('/lol-gameflow/')) return { ok: true, status: 200, data: { phase: 'ChampSelect' } };
    if (path.includes('/lol-champ-select/')) {
      if (gate) await gate;
      return { ok: true, status: 200, data: CS_OK };
    }
    return { ok: false, status: 404 };
  };
  const service = new BpAlliesService({
    snapshot: () => ({ bp: lcu.lastState, identity: lcu.bpIdentity, profileName: null }),
    accountKey: () => 'acct-1',
    provider: null,
  });
  await lcu.poll();
  assert(lcu.lastState.active === true && lcu.lastState.available === true, '首轮应读到选人: ' + JSON.stringify(lcu.lastState));
  const identity = lcu.bpIdentity;
  assert(identity && identity.sessionKey, '首轮应建立 BP 身份');
  const s1 = service.state();
  assert(s1 && s1.sessionId, '首轮应有 bp 会话');
  const firstSessionId = s1.sessionId;

  gate = new Promise(resolve => { resolveGate = resolve; });
  const pending = lcu.poll();
  await sleep(5);
  // 读取在途：旧实现此处已把 bpIdentity 置 null，service.state() 会返回 null 并清会话
  assert(lcu.bpIdentity && lcu.bpIdentity.sessionKey === identity.sessionKey, '轮询在途时 bpIdentity 不应被清空');
  assert(lcu.lastState.active === true, '轮询在途时 lastState 应保持上一份选人状态');
  const sDuring = service.state();
  assert(sDuring && sDuring.sessionId === firstSessionId, '轮询在途时并发取快照应保留同一会话: ' + JSON.stringify(sDuring && sDuring.sessionId));
  resolveGate();
  await pending;
  assert(lcu.bpIdentity && lcu.bpIdentity.sessionKey === identity.sessionKey, '读取完成后应为同一选人身份');
  const s2 = service.state();
  assert(s2 && s2.sessionId === firstSessionId, '读取完成后 sessionId 应保持不变（不再每次重建导致看板闪动）');
});

await test('单次瞬时读不到选人会话先沿用上一份状态；连续 3 次才降级清理会话', async () => {
  const lcu = makeLcu();
  let failCs = false;
  lcu.request = async path => {
    if (path.includes('/lol-gameflow/')) return { ok: true, status: 200, data: { phase: 'ChampSelect' } };
    if (path.includes('/lol-champ-select/')) {
      if (failCs) return { ok: false, status: 0 };
      return { ok: true, status: 200, data: CS_OK };
    }
    return { ok: false, status: 404 };
  };
  const service = new BpAlliesService({
    snapshot: () => ({ bp: lcu.lastState, identity: lcu.bpIdentity, profileName: null }),
    accountKey: () => 'acct-1',
    provider: null,
  });
  await lcu.poll();
  const sid = service.state().sessionId;
  const identity = lcu.bpIdentity;
  failCs = true;
  const sA = await lcu.poll();
  assert(sA.active === true && sA.available === true && lcu.bpIdentity && lcu.bpIdentity.sessionKey === identity.sessionKey, '第 1 次瞬时失败应保留上一份选人状态');
  assert(service.state() && service.state().sessionId === sid, '第 1 次瞬时失败不应清空对局看板会话');
  const sB = await lcu.poll();
  assert(sB.active === true && lcu.bpIdentity !== null, '第 2 次瞬时失败仍应保留');
  const sC = await lcu.poll();
  assert(sC.available === true && sC.active === false && /正在载入选人/.test(sC.phaseLabel || ''), '连续 3 次失败才应进入载入态: ' + JSON.stringify(sC));
  assert(lcu.bpIdentity === null, '连续失败超过宽限后应清除 BP 身份');
  assert(service.state() === null, '连续失败超过宽限后对局看板会话才结束');
  failCs = false;
  const sD = await lcu.poll();
  assert(sD.active === true && lcu.bpIdentity, '恢复后应重新读到选人');
});

await test('客户端连接瞬时失败先宽限，连续 3 次才显示等待客户端', async () => {
  const lcu = makeLcu();
  let disconnected = false;
  lcu.execFile = async () => { if (disconnected) throw new Error('powershell timeout'); return { stdout: CL }; };
  lcu.request = async path => {
    if (disconnected) return { ok: false, status: 0 };
    if (path.includes('/lol-gameflow/')) return { ok: true, status: 200, data: { phase: 'ChampSelect' } };
    if (path.includes('/lol-champ-select/')) return { ok: true, status: 200, data: CS_OK };
    return { ok: false, status: 404 };
  };
  const service = new BpAlliesService({
    snapshot: () => ({ bp: lcu.lastState, identity: lcu.bpIdentity, profileName: null }),
    accountKey: () => 'acct-1',
    provider: null,
  });
  await lcu.poll();
  const sid = service.state().sessionId;
  disconnected = true;
  lcu.credsAt = Date.now();
  const s1 = await lcu.poll();
  assert(s1.available === true && s1.active === true && lcu.bpIdentity, '第 1 次连接失败不应闪回等待客户端: ' + JSON.stringify(s1));
  lcu.credsAt = Date.now();
  const s2 = await lcu.poll();
  assert(s2.available === true && s2.active === true, '第 2 次连接失败仍在宽限内');
  assert(service.state() && service.state().sessionId === sid, '连接抖动期间对局看板会话应保留');
  lcu.credsAt = Date.now();
  const s3 = await lcu.poll();
  assert(s3.available === false && s3.active === false, '连续 3 次连接失败才应如实显示等待态: ' + JSON.stringify(s3));
  assert(lcu.bpIdentity === null && service.state() === null, '确认断开后应清理会话');
});

await test('客户端明确离开选人（进入对局）立即清理身份与会话，不等宽限', async () => {
  const lcu = makeLcu();
  let phase = 'ChampSelect';
  lcu.request = async path => {
    if (path.includes('/lol-gameflow/')) return { ok: true, status: 200, data: { phase } };
    if (path.includes('/lol-champ-select/')) return { ok: true, status: 200, data: CS_OK };
    return { ok: false, status: 404 };
  };
  const service = new BpAlliesService({
    snapshot: () => ({ bp: lcu.lastState, identity: lcu.bpIdentity, profileName: null }),
    accountKey: () => 'acct-1',
    provider: null,
  });
  await lcu.poll();
  assert(service.state() && lcu.bpIdentity, '选人中应有会话');
  phase = 'InProgress';
  const st = await lcu.poll();
  assert(st.available === true && st.active === false && st.phase === 'InProgress', '应进入对局状态: ' + JSON.stringify(st));
  assert(lcu.bpIdentity === null, '离开选人应立即清除 BP 身份');
  assert(service.state() === null, '离开选人应立即结束对局看板会话');
});

await test('对局看板服务：快照缺身份（active 为真）时保留会话与在途请求；离开 BP 才中止清理', async () => {
  const signals = [];
  let snap = null;
  const provider = {
    id: 'mock', label: 'Mock 数据源',
    fetchRecent: (player, { signal }) => { signals.push(signal); return new Promise(() => {}); },
  };
  const cs = {
    localPlayerCellId: 0,
    myTeam: [
      { cellId: 0, assignedPosition: 'bottom', championId: 0, nameVisibilityType: 'HIDDEN' },
      { cellId: 1, assignedPosition: 'utility', championId: 0, puuid: 'puuid-ally-1111111111', gameName: 'AllyOne', nameVisibilityType: 'VISIBLE' },
      { cellId: 2, assignedPosition: 'top', championId: 0, puuid: 'puuid-ally-2222222222', gameName: 'AllyTwo', nameVisibilityType: 'VISIBLE' },
    ],
    theirTeam: [],
  };
  const identity = extractBpIdentity(cs, 100);
  snap = { bp: { active: true, myTeam: [], theirTeam: [] }, identity, profileName: null };
  const service = new BpAlliesService({
    snapshot: () => snap,
    accountKey: () => 'acct-1',
    provider,
    maxConcurrent: 2,
    limiter: { schedule: fn => fn() },
  });
  const s1 = service.state();
  assert(s1 && s1.sessionId, '选人中应有会话');
  assert(service.inflight.size === 2 && signals.length === 2, '应对可见队友发起在途请求');
  // LCU 轮询/凭据刷新窗口：bp.active 仍为真但身份暂缺
  snap = { bp: { active: true, myTeam: [] }, identity: null, profileName: null };
  const s2 = service.state();
  assert(s2 && s2.sessionId === s1.sessionId && s2.allies.length === 3, '快照不完整时应保留原会话与名单');
  assert(service.inflight.size === 2 && signals.every(sig => sig.aborted === false), '快照不完整时不应中止在途请求');
  // 真正离开 BP
  snap = { bp: { active: false }, identity: null, profileName: null };
  assert(service.state() === null, '离开 BP 时看板状态应为 null');
  assert(service.sessionKey === null && service.team === null && service.sessionId === null, '离开 BP 应清空会话');
  assert(service.inflight.size === 0 && signals.every(sig => sig.aborted === true), '离开 BP 应中止在途请求');
});

await test('前端静态：同页内容未变不重写 innerHTML；浮窗关闭带 3 秒宽限且不重发 show', async () => {
  const app = fs.readFileSync(new URL('../public/app.mjs', import.meta.url), 'utf8');
  assert(app.includes('prevPanel.__bpfContent !== content'), '应比较上次内容，未变化时跳过 innerHTML');
  assert(app.includes('prevPanel.__bpfContent = content;'), '更新后应记录内容');
  assert(app.includes('freshPanel.__bpfContent = content;'), '重建面板后应初始化内容记录');
  assert(app.includes('const BP_CLOSE_GRACE_MS = 3000;'), '应定义关闭宽限期');
  assert(app.includes('if (bpNow) { bpWasActive = true; bpInactiveSince = 0; }'), '应记录 BP 活跃与离开时刻');
  assert(app.includes('else if (!bpNow && bpPrev) {\n      if (!bpInactiveSince) bpInactiveSince = Date.now();\n    }'), '刚离开 BP 时只记时间不立即关窗');
  assert(app.includes('if (!bpNow && bpWasActive && bpInactiveSince && Date.now() - bpInactiveSince >= BP_CLOSE_GRACE_MS)'), '超过宽限期才关窗');
  assert(app.includes('!compactStandalone && !bpWindowOpen && desktopBridge'), '窗口已打开时不重复发送 show');
  assert(app.includes('bpWasActive = false; bpInactiveSince = 0; bpWindowOpen = false;'), '确认离开后重置窗口状态');
});

console.log(`\n${passed}/${passed + failed} 通过`);
if (failed) process.exit(1);
