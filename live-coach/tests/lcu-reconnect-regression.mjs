// 运行：D:\LoL-ADC-Training\runtime\node.exe D:\LoL-ADC-Training\live-coach\tests\lcu-reconnect-regression.mjs
// 断联回归：LCU 凭据刷新单飞、发现失败保留旧凭据、连接失败后重新发现再重试、
// 客户端确实退出时如实进入等待态。修复「界面每 15 秒闪成等待客户端」的根因。
import { LcuReadOnly } from '../src/lcu-readonly.mjs';

let passed = 0;
let total = 0;
async function test(name, fn) {
  total += 1;
  try { await fn(); passed += 1; console.log('PASS ' + name); }
  catch (e) { console.log('FAIL ' + name + '\n  ' + (e?.stack || e)); process.exitCode = 1; }
}
function assert(cond, msg = 'assert failed') { if (!cond) throw new Error(msg); }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const CL = 'x --remoting-auth-token=tok123 --app-port=64414';

await test('并发 ensureCreds/discover 共享一次 PowerShell 发现，不误判为无客户端', async () => {
  let release;
  let calls = 0;
  const exec = async () => { calls += 1; return new Promise(resolve => { release = () => resolve({ stdout: CL }); }); };
  const lcu = new LcuReadOnly({}, { execFile: exec });
  const p1 = lcu.ensureCreds();
  const p2 = lcu.ensureCreds();
  const p3 = lcu.discover();
  await sleep(5);
  assert(release, 'discover 未调用 execFile');
  release();
  const [a, b, c] = await Promise.all([p1, p2, p3]);
  assert(a === true && b === true && c === true, '并发发现应全部成功');
  assert(calls === 1, `并发发现不应重复启动 PowerShell（实际 ${calls} 次）`);
  assert(lcu.creds && lcu.creds.port === 64414 && lcu.creds.token === 'tok123', '应解析出新凭据');
});

await test('15 秒到期刷新期间，lolClient 式并发 ensureCreds 不会得到 false', async () => {
  let release;
  let calls = 0;
  const exec = async () => { calls += 1; return new Promise(resolve => { release = () => resolve({ stdout: CL }); }); };
  const lcu = new LcuReadOnly({}, { execFile: exec });
  lcu.creds = { token: 'old', port: 64414 }; lcu.credsAt = Date.now() - 16000; lcu.lastDiscover = 0;
  const refresh = lcu.ensureCreds(); // 模拟 lcu._poll 在到期时刷新凭据
  const other = lcu.ensureCreds();   // 模拟同一瞬间 lolClient._refreshCreds 的调用
  await sleep(5);
  release();
  assert(await refresh === true && await other === true, '并发调用不得在刷新窗口内返回 false');
  assert(calls === 1, `同一时刻只应启动一次 PowerShell（实际 ${calls} 次）`);
});

await test('发现失败时保留旧凭据，由真实请求判定是否断线', async () => {
  const exec = async () => { throw new Error('powershell timeout'); };
  const lcu = new LcuReadOnly({}, { execFile: exec });
  lcu.creds = { token: 'old', port: 64414 }; lcu.credsAt = Date.now() - 16000; lcu.lastDiscover = 0;
  assert(await lcu.ensureCreds() === true, '刷新失败不应清空上一次可用的凭据');
  assert(lcu.creds && lcu.creds.token === 'old', '旧凭据应被保留');
  assert(await lcu.discover() === true, '5 秒节流内也应返回既有凭据状态');
});

await test('_poll 遇到连接失败(0) 会先重新发现凭据再重试，不拿空凭据重试', async () => {
  const exec = async () => ({ stdout: 'x --remoting-auth-token=newtok --app-port=55555' });
  const lcu = new LcuReadOnly({}, { execFile: exec });
  lcu.creds = { token: 'oldtok', port: 1 }; lcu.credsAt = Date.now(); lcu.lastDiscover = Date.now();
  const seen = [];
  lcu.request = async () => {
    seen.push(lcu.creds ? lcu.creds.token : null);
    if (seen.length === 1) return { ok: false, status: 0 };
    return { ok: true, status: 200, data: { phase: 'None' } };
  };
  const st = await lcu.poll();
  assert(seen.length === 2, `_poll 应在重新发现后重试一次（实际请求 ${seen.length} 次）`);
  assert(seen[0] === 'oldtok' && seen[1] === 'newtok', '重试必须使用重新发现的新凭据: ' + JSON.stringify(seen));
  assert(st.available === true && st.phase === 'None', '重试成功后应恢复可用状态: ' + JSON.stringify(st));
});

await test('_poll 遇到 401 也会重新发现凭据并重试', async () => {
  const exec = async () => ({ stdout: 'x --remoting-auth-token=freshtok --app-port=55556' });
  const lcu = new LcuReadOnly({}, { execFile: exec });
  lcu.creds = { token: 'expired', port: 1 }; lcu.credsAt = Date.now(); lcu.lastDiscover = Date.now();
  const seen = [];
  lcu.request = async () => {
    seen.push(lcu.creds ? lcu.creds.token : null);
    if (seen.length === 1) return { ok: false, status: 401 };
    return { ok: true, status: 200, data: { phase: 'Lobby' } };
  };
  const st = await lcu.poll();
  assert(seen.length === 2 && seen[1] === 'freshtok', '401 后应带新凭据重试: ' + JSON.stringify(seen));
  assert(st.available === true && st.phase === 'Lobby', JSON.stringify(st));
});

await test('客户端确实退出时 _poll 如实进入等待态（available:false）', async () => {
  const exec = async () => { throw new Error('no client'); };
  const lcu = new LcuReadOnly({}, { execFile: exec });
  lcu.creds = { token: 'old', port: 1 }; lcu.credsAt = Date.now(); lcu.lastDiscover = Date.now();
  lcu.request = async () => ({ ok: false, status: 0 });
  const st = await lcu.poll();
  assert(st.available === false && /未检测到运行中/.test(st.message), JSON.stringify(st));
});

await test('从未发现过客户端时保持等待态', async () => {
  const exec = async () => { throw new Error('no client'); };
  const lcu = new LcuReadOnly({}, { execFile: exec });
  assert(await lcu.ensureCreds() === false, '无客户端时 ensureCreds 应为 false');
  const st = await lcu.poll();
  assert(st.available === false, JSON.stringify(st));
});

console.log(`\n${passed}/${total} 通过`);
if (passed !== total) process.exit(1);
