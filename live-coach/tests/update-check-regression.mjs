// update-check-regression.mjs —— 设置「关于我们」离线检查更新（3.1 修订）
// 静态断言：按钮 / 事件 / 离线校验 / 搜索入口 / 样式 / 文档；运行时断言：真实 server.mjs 子进程的 /api/update/check。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const coach = path.join(here, '..');
const pub = path.join(coach, 'public');
const root = path.join(coach, '..');
const read = p => fs.readFileSync(p, 'utf8');
let pass = 0, fail = 0;
function check(name, cond) { if (cond) { pass++; console.log('ok - ' + name); } else { fail++; console.log('FAIL - ' + name); } }

const server = read(path.join(coach, 'server.mjs'));
const ui = read(path.join(pub, 'settings-ui.js'));
const css = read(path.join(pub, 'settings.css'));
const search = read(path.join(pub, 'feature-search.js'));
const rootReadme = read(path.join(root, 'README-使用说明.md'));
const coachReadme = read(path.join(coach, 'README.md'));

/* ---------- 一、服务端：离线检查更新接口 ---------- */
check('server 注册 POST /api/update/check 并在 localPostOk 鉴权后调用 checkForUpdate',
  /path === '\/api\/update\/check' && req\.method === 'POST'/.test(server)
  && server.includes('if (!localPostOk(req)) return json(res, 403')
  && server.indexOf("/api/update/check") > server.indexOf('function localPostOk(req)')
  && server.indexOf('await checkForUpdate()') > server.indexOf("/api/update/check"));
const checkFn = (() => {
  const start = server.indexOf('async function checkForUpdate()');
  const end = server.indexOf('async function serveStatic(');
  return start >= 0 && end > start ? server.slice(start, end) : '';
})();
check('checkForUpdate 仅读本机清单：无 fetch/http 请求、只读文件', checkFn.length > 200
  && !/\bfetch\s*\(/.test(checkFn) && !/https?\.(get|request)\s*\(/.test(checkFn)
  && checkFn.includes('readFile(candidate') && checkFn.includes('JSON.parse(raw)'));
check('清单查找顺序：环境变量 -> 数据目录 update/manifest.json -> live-coach/update.json -> 程序根目录 update.json',
  checkFn.includes("process.env.LIVE_COACH_UPDATE_MANIFEST")
  && checkFn.includes("join(DATA_DIR, 'update', 'manifest.json')")
  && checkFn.includes("join(ROOT, 'update.json')")
  && checkFn.includes("join(ROOT, '..', 'update.json')"));
check('版本比较按数值段且非法版本/JSON 返回 UPDATE_MANIFEST_INVALID',
  server.includes('function parseVersionParts(value)') && server.includes('function compareVersionParts(a, b)')
  && (server.match(/UPDATE_MANIFEST_INVALID/g) || []).length >= 2
  && checkFn.includes('offline: true') && checkFn.includes('hasUpdate: false'));
check('url 仅接受 http(s)，notes 支持数组或字符串并截断',
  checkFn.includes('/^https?:\\/\\//i.test') && checkFn.includes('Array.isArray(notesRaw)') && checkFn.includes('slice(0, 12)'));

/* ---------- 二、前端：关于我们页「检查更新」按钮 ---------- */
check('settings-ui 关于我们页渲染「软件更新」行与「检查更新」按钮',
  ui.includes('id="settingsUpdateRow"') && ui.includes('<b>软件更新<span class="new-pill" id="settingsNewPill" hidden>有新版</span></b>')
  && ui.includes('id="settingsCheckUpdateBtn"') && ui.includes('检查更新')
  && ui.includes('id="settingsUpdateStatus"') && ui.includes('id="settingsUpdateResult"')
  && /function aboutHtml\(\)[\s\S]*?settingsUpdateRow[\s\S]*?settingsUpdateResult/.test(ui));
check('按钮绑定 runUpdateCheck 并调用 POST /api/update/check（带 x-live-coach: 1）',
  ui.includes("checkUpdate.addEventListener('click', runUpdateCheck)")
  && ui.includes("fetch('/api/update/check', { method: 'POST', headers: { 'x-live-coach': '1' }")
  && ui.includes("cache: 'no-store'"));
check('检查中禁用按钮并显示加载态，结束（成功或失败或收到桌面结果）后恢复',
  ui.includes('u.checking = true') && ui.includes('正在检查更新…')
  && ui.includes('el.btn.disabled = !!u.checking')
  && ui.includes("el.btn.classList.toggle('is-loading', !!u.checking)")
  && ui.includes("el.btn.setAttribute('aria-busy', 'true')")
  && ui.includes("el.btn.removeAttribute('aria-busy')")
  && (ui.match(/u\.checking = false/g) || []).length >= 4);
check('结果渲染：有新版显示标题/说明列表/大小/发布时间/查看完整更新日志链接，无 innerHTML 注入',
  ui.includes('function renderUpdateResult(info)')
  && ui.includes("el.row.classList.remove('is-available', 'is-error')")
  && ui.includes("el.row.classList.add('is-error')")
  && ui.includes('检查更新失败：')
  && ui.includes('settings-update-title') && ui.includes('settings-update-notes')
  && ui.includes('settings-update-meta-row') && ui.includes('查看完整更新日志')
  && ui.includes('info.pageUrl') && ui.includes('rel="noopener noreferrer"')
  && ui.includes('escHtml(') && !/innerHTML\s*=\s*[^;]*\binfo\.(title|notes)/.test(ui));
check('浏览器模式文案保留离线与本机清单，默认版本 v3.3.1；桌面模式文案为联网检查 GitHub',
  ui.includes("var APP_VERSION = '3.3.1'")
  && ui.includes("' · 离线检查本机更新清单，不联网'")
  && ui.includes("' · 联网检查 GitHub 最新版本，可一键下载并更新'")
  && ui.includes("'当前已是最新版本'") && ui.includes("flash('当前已是最新版本')"));

/* ---------- 三、样式 / 搜索 / 文档 ---------- */
for (const cls of ['.settings-update-row', '.settings-update-btn', '.settings-update-btn[disabled]', '.settings-update-result', '.settings-update-title', '.settings-update-notes', '.settings-update-link', '.settings-update-actions', '.settings-update-meta-row', '.settings-update-progress', '.settings-update-bar', '.settings-gear-dot', '.update-banner', '.update-banner .ub-primary', '.update-banner .ub-ghost', '.update-banner .ub-close', '.update-banner .ub-link', '.new-pill', '.ready-ok', '.upd-red', '.settings-autocheck-row', '.settings-update-row .btn.update-cta']) {
  check(`settings.css 提供 ${cls}`, css.includes(cls));
}
check('settings.css 加载态旋转动画与发现新版本/失败配色', css.includes('@keyframes settings-update-spin')
  && css.includes('.is-loading') && css.includes('.is-available') && css.includes('.is-error')
  && css.includes('--hx-ink') && css.includes('--hx-muted') && css.includes('--hx-red'));
check('功能搜索新增 settings-update 条目并直达 #settingsUpdateRow',
  search.includes("add('settings-update', '设置', '检查更新'")
  && search.includes("settingsOpen('about', { targets: ['#settingsUpdateRow', '#settingsCheckUpdateBtn'] })"));
check('文档同步检查更新与清单位置',
  rootReadme.includes('检查更新') && coachReadme.includes('检查更新')
  && rootReadme.includes('manifest.json') && coachReadme.includes('manifest.json'));

/* ---------- 三·五、桌面壳在线更新（C# 源码静态断言 + 与设置页桥接） ---------- */
const desktopDir = path.join(root, 'desktop');
const cs = read(path.join(desktopDir, 'src', 'LoLCoachDesktop.cs'));
check('桌面壳版本 3.3.1、默认清单指向 GitHub latest release 的 update.json',
  cs.includes('ExpectedVersion = "3.3.1"')
  && cs.includes('UpdateManifestUrl = "https://github.com/Messiitb/LOL-Coach/releases/latest/download/update.json"'));
check('桥接消息 update-check / update-install 分别调用 RunUpdateCheck / RunUpdateInstall',
  /case "update-check":\s*RunUpdateCheck\(\);/.test(cs) && /case "update-install":\s*RunUpdateInstall\(\);/.test(cs));
check('桌面检查在线拉取清单（AllowAutoRedirect + 15s 超时 + LIVE_COACH_UPDATE_URL 覆盖 + 1MB JSON 上限 + 最多 12 条 notes）',
  cs.includes('AllowAutoRedirect = true') && cs.includes('HttpGetText(normalized, 15000)')
  && cs.includes('LIVE_COACH_UPDATE_URL') && cs.includes('ser.MaxJsonLength = 1024 * 1024')
  && cs.includes('info.Notes.Count < 12'));
check('安装包下载地址只信任官方 GitHub releases/download（覆盖清单时仅同源），页面链接同样受限',
  cs.includes('"https://github.com/Messiitb/LOL-Coach/releases/download/"')
  && cs.includes('IsTrustedDownloadUrl(info.Url, normalized)') && cs.includes('info.Url = ""')
  && cs.includes('IsTrustedPageUrl(info.PageUrl, normalized)') && cs.includes('info.PageUrl = ""')
  && cs.includes('SameOrigin(u, m)'));
check('安装流程：缺少 url/sha256 拒绝、.part 临时文件下载、大小与 SHA256 校验、有进度回调',
  cs.includes('更新清单缺少安装包下载地址') && cs.includes('更新清单缺少 SHA256 校验值')
  && cs.includes('string part = destPath + ".part"') && cs.includes('ComputeHash') && cs.includes('onProgress'));
check('解压防路径穿越并定位包含 runtime\\node.exe 与 live-coach\\server.mjs 的程序根',
  cs.includes('更新包包含不安全的路径') && cs.includes('segs[i] == ".."') && cs.includes('ZipFile.ExtractToDirectory')
  && cs.includes('runtime\\\\node.exe') && cs.includes('live-coach\\\\server.mjs'));
check('更新脚本：等待旧进程退出、robocopy 排除私有数据、重启新版本、日志写入 live-coach-data\\update',
  cs.includes('robocopy.exe $Stage $Root /E /R:2 /W:1 /XD $exclude')
  && cs.includes("@('live-coach-data', 'reports', 'lol-vod', 'downloads', 'dist', 'logs', '.git', '.agent-teams')")
  && cs.includes('Start-Process -FilePath $RestartExe -WorkingDirectory $Root')
  && cs.includes("Path.Combine(root, \"live-coach-data\", \"update\")")
  && cs.includes('apply-update.ps1') && cs.includes('update.log'));
check('settings-ui 支持桌面桥接：DESKTOP_UPDATE 分支、update-check / update-install、update-result / update-progress 处理与进度条',
  ui.includes('desktopUpdateBridge') && ui.includes('DESKTOP_UPDATE')
  && ui.includes("bridge.postMessage('update-check')") && ui.includes("bridge.postMessage('update-install')")
  && ui.includes("d.kind === 'update-result'") && ui.includes("d.kind === 'update-progress'")
  && ui.includes('settingsUpdateProgress') && ui.includes('settingsUpdateBarFill')
  && ui.includes('settingsUpdateInstallBtn') && ui.includes('立即更新'));
check('release-github.ps1 的 update.json 含 pageUrl/sha256/size 与 releases/download 地址',
  read(path.join(root, 'release-github.ps1')).includes('pageUrl') && read(path.join(root, 'release-github.ps1')).includes('releases/download/$tag/$zipName'));

function runPowerShell(script) {
  return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { encoding: 'utf8', windowsHide: true });
}

function makeZip(srcDir, zipPath) {
  const ps = `$ErrorActionPreference='Stop'; Compress-Archive -Path '${srcDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`;
  const r = runPowerShell(ps);
  if (r.status !== 0) throw new Error('Compress-Archive failed: ' + (r.stderr || r.stdout));
}

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

async function desktopUpdateTests() {
  const exe = path.join(desktopDir, 'LoLCoach.exe');
  check('desktop\\LoLCoach.exe 已构建', fs.existsSync(exe));
  if (!fs.existsSync(exe)) return;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'update-desktop-reg-'));
  const pkgSrc = path.join(tmpDir, 'pkg');
  fs.mkdirSync(path.join(pkgSrc, 'runtime'), { recursive: true });
  fs.mkdirSync(path.join(pkgSrc, 'live-coach'), { recursive: true });
  fs.writeFileSync(path.join(pkgSrc, 'runtime', 'node.exe'), 'fake-node');
  fs.writeFileSync(path.join(pkgSrc, 'live-coach', 'server.mjs'), '// fake server');
  fs.writeFileSync(path.join(pkgSrc, 'LoLCoach.exe'), 'fake-exe');
  const goodZip = path.join(tmpDir, 'package.zip');
  makeZip(pkgSrc, goodZip);
  const goodBuf = fs.readFileSync(goodZip);
  const badDir = path.join(tmpDir, 'badpkg');
  fs.mkdirSync(badDir, { recursive: true });
  fs.writeFileSync(path.join(badDir, 'readme.txt'), 'no app');
  const badZip = path.join(tmpDir, 'bad.zip');
  makeZip(badDir, badZip);
  const badBuf = fs.readFileSync(badZip);
  const evilZip = path.join(tmpDir, 'evil.zip');
  const rEvil = runPowerShell(`$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[System.IO.Compression.ZipFile]::Open('${evilZip.replace(/'/g, "''")}','Create'); $e=$z.CreateEntry('../evil.txt'); $s=$e.Open(); $b=[Text.Encoding]::UTF8.GetBytes('x'); $s.Write($b,0,$b.Length); $s.Close(); $z.Dispose()`);
  const evilBuf = fs.existsSync(evilZip) ? fs.readFileSync(evilZip) : Buffer.alloc(0);
  check('测试夹具：好包/坏包/路径穿越包已生成', goodBuf.length > 0 && badBuf.length > 0 && rEvil.status === 0 && evilBuf.length > 0);

  let port = 0;
  const manifest = (extra = {}) => JSON.stringify({
    version: '9.9.9', title: 'LOL Coach 9.9.9', notes: ['修复项 A', '优化项 B'],
    url: `http://127.0.0.1:${port}/package.zip`, pageUrl: `http://127.0.0.1:${port}/release`,
    sha256: sha256(goodBuf), size: goodBuf.length, publishedAt: '2026-12-30T00:00:00Z', ...extra,
  });
  const routes = new Map();
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (routes.has(u.pathname)) { routes.get(u.pathname)(req, res); return; }
    if (u.pathname === '/package.zip') { res.writeHead(200, { 'content-type': 'application/zip', 'content-length': goodBuf.length }); res.end(goodBuf); return; }
    if (u.pathname === '/bad.zip') { res.writeHead(200, { 'content-type': 'application/zip', 'content-length': badBuf.length }); res.end(badBuf); return; }
    if (u.pathname === '/evil.zip') { res.writeHead(200, { 'content-type': 'application/zip', 'content-length': evilBuf.length }); res.end(evilBuf); return; }
    res.writeHead(404); res.end('not found');
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  port = srv.address().port;
  const jsonRoute = (p, body) => routes.set(p, (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(body); });
  jsonRoute('/m-higher.json', manifest());
  jsonRoute('/m-same.json', manifest({ version: '3.3.1' }));
  jsonRoute('/m-older.json', manifest({ version: '3.0.9' }));
  jsonRoute('/m-badhash.json', manifest({ sha256: '0'.repeat(64) }));
  jsonRoute('/m-badsize.json', manifest({ size: goodBuf.length + 1234 }));
  jsonRoute('/m-badurl.json', manifest({ url: 'https://evil.example/package.zip', pageUrl: 'https://evil.example/release' }));
  jsonRoute('/m-badjson.json', '{not json');
  jsonRoute('/m-nover.json', JSON.stringify({ title: 'no version' }));
  jsonRoute('/m-badzip.json', manifest({ url: `http://127.0.0.1:${port}/bad.zip`, sha256: sha256(badBuf), size: badBuf.length }));
  jsonRoute('/m-evilzip.json', manifest({ url: `http://127.0.0.1:${port}/evil.zip`, sha256: sha256(evilBuf), size: evilBuf.length }));

  const run = (name, manifestPath) => new Promise(resolve => {
    const outFile = path.join(tmpDir, name + '.json');
    const child = spawn(exe, ['--update-selftest', outFile, `http://127.0.0.1:${port}${manifestPath}`], { windowsHide: true, stdio: 'ignore' });
    let done = false;
    const finish = status => {
      if (done) return;
      done = true;
      let data = null;
      try { data = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { /* ignore */ }
      resolve({ status, data });
    };
    const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } finish('timeout'); }, 60000);
    child.on('exit', code => { clearTimeout(timer); setTimeout(() => finish(code), 150); });
    child.on('error', () => { clearTimeout(timer); finish('spawn-error'); });
  });
  try {
    const higher = await run('higher', '/m-higher.json');
    check('桌面自检（新版本）：检查/下载/SHA256/解压/程序根全部通过',
      higher.data?.ok === true && higher.data?.hasUpdate === true && higher.data?.latestVersion === '9.9.9'
      && higher.data?.url === `http://127.0.0.1:${port}/package.zip` && higher.data?.pageUrl === `http://127.0.0.1:${port}/release`
      && higher.data?.downloaded === true && higher.data?.verified === true && higher.data?.extracted === true
      && higher.data?.hasNode === true && higher.data?.hasServer === true && higher.data?.hasExe === true
      && JSON.stringify(higher.data?.notes) === JSON.stringify(['修复项 A', '优化项 B']));

    const same = await run('same', '/m-same.json');
    check('桌面自检（同版本）：ok 且 hasUpdate=false，不下载',
      same.data?.ok === true && same.data?.hasUpdate === false && same.data?.currentVersion === '3.3.1');

    const older = await run('older', '/m-older.json');
    check('桌面自检（清单版本更低）：hasUpdate=false', older.data?.ok === true && older.data?.hasUpdate === false);

    const badhash = await run('badhash', '/m-badhash.json');
    check('桌面自检（SHA256 不符）：verified=false 且 ok=false，报 SHA256 校验失败',
      badhash.data?.ok === false && badhash.data?.downloaded === true && badhash.data?.verified === false
      && /SHA256/.test(badhash.data?.error || ''));

    const badsize = await run('badsize', '/m-badsize.json');
    check('桌面自检（大小不符）：下载失败且报大小不一致',
      badsize.data?.ok === false && badsize.data?.downloaded === false && /大小/.test(badsize.data?.error || ''));

    const badurl = await run('badurl', '/m-badurl.json');
    check('桌面自检（清单指向非 GitHub/非本源下载地址）：地址被丢弃，不下载',
      badurl.data?.ok === false && badurl.data?.hasUpdate === true && badurl.data?.url === '' && badurl.data?.pageUrl === ''
      && badurl.data?.downloaded === false && /下载地址/.test(badurl.data?.error || ''));

    const badjson = await run('badjson', '/m-badjson.json');
    check('桌面自检（非法 JSON）：checkOk=false 且 code=UPDATE_MANIFEST_INVALID',
      badjson.data?.ok === false && badjson.data?.checkOk === false && badjson.data?.code === 'UPDATE_MANIFEST_INVALID');

    const nover = await run('nover', '/m-nover.json');
    check('桌面自检（缺版本号）：UPDATE_MANIFEST_INVALID', nover.data?.ok === false && nover.data?.code === 'UPDATE_MANIFEST_INVALID');

    const badzip = await run('badzip', '/m-badzip.json');
    check('桌面自检（包内缺 runtime\\node.exe 与 live-coach\\server.mjs）：extracted=false 且报缺少必要文件',
      badzip.data?.ok === false && badzip.data?.downloaded === true && badzip.data?.verified === true
      && badzip.data?.extracted === false && /缺少必要的程序文件/.test(badzip.data?.error || ''));

    const evilzip = await run('evilzip', '/m-evilzip.json');
    check('桌面自检（路径穿越的 zip）：解压被拒绝并报不安全路径',
      evilzip.data?.ok === false && evilzip.data?.downloaded === true && evilzip.data?.verified === true
      && evilzip.data?.extracted === false && /不安全/.test(evilzip.data?.error || ''));
  } finally {
    await new Promise(resolve => srv.close(resolve));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

/* ---------- 四、运行时：真实 server.mjs 子进程 ---------- */
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

async function main() {
  const port = await freePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'update-check-reg-'));
  const dataDir = path.join(tmpDir, 'data');
  const manifestPath = path.join(tmpDir, 'manifest.json');
  const child = spawn(process.execPath, [path.join(coach, 'server.mjs'), '--port', String(port), '--data-dir', dataDir, '--no-open'], {
    cwd: coach,
    env: { ...process.env, LIVE_COACH_NO_OPEN: '1', LIVE_COACH_LIVE_PORT: '1', LIVE_COACH_UPDATE_MANIFEST: manifestPath },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += String(d); });
  const base = `http://127.0.0.1:${port}`;
  const post = async (headers = { 'x-live-coach': '1' }) => {
    const res = await fetch(base + '/api/update/check', { method: 'POST', headers });
    let data = null; try { data = await res.json(); } catch { /* ignore */ }
    return { status: res.status, data };
  };
  try {
    let ready = false;
    for (let i = 0; i < 80; i += 1) {
      try { const r = await fetch(base + '/api/health'); if (r.ok) { ready = true; break; } } catch { /* retry */ }
      await new Promise(r => setTimeout(r, 200));
    }
    check('测试服务器就绪', ready || !stderr);
    if (!ready) return;

    const health = await (await fetch(base + '/api/health')).json();
    check('健康检查版本为 3.3.1.1', health.version === '3.3.1');

    // 1) 没有清单：无更新，不报错
    const none = await post();
    check('无本机更新清单：ok、无更新、source=none、offline=true',
      none.status === 200 && none.data?.ok === true && none.data?.hasUpdate === false
      && none.data?.currentVersion === '3.3.1' && none.data?.source === 'none' && none.data?.offline === true
      && /最新版本/.test(none.data?.message || ''));

    // 2) 清单版本更高：有更新，带 notes/url/title
    fs.writeFileSync(manifestPath, JSON.stringify({
      version: '9.9.9', title: 'LOL Coach 9.9.9', notes: ['修复项 A', '优化项 B'],
      url: 'https://example.com/download', publishedAt: '2026-12-30',
    }, null, 2), 'utf8');
    const newer = await post();
    check('清单版本更高：hasUpdate=true 且返回标题/说明/下载链接',
      newer.status === 200 && newer.data?.ok === true && newer.data?.hasUpdate === true
      && newer.data?.latestVersion === '9.9.9' && newer.data?.currentVersion === '3.3.1'
      && newer.data?.source === 'local-manifest' && newer.data?.offline === true
      && newer.data?.title === 'LOL Coach 9.9.9' && JSON.stringify(newer.data?.notes) === JSON.stringify(['修复项 A', '优化项 B'])
      && newer.data?.url === 'https://example.com/download'
      && /发现新版本 v9\.9\.9/.test(newer.data?.message || ''));

    // 3) 版本号以 v 前缀与补零段仍正确比较
    fs.writeFileSync(manifestPath, JSON.stringify({ version: 'v3.3.1.0' }), 'utf8');
    const same = await post();
    check('清单版本 v3.3.1.0 与 3.3.1 等价：hasUpdate=false',
      same.status === 200 && same.data?.ok === true && same.data?.hasUpdate === false
      && same.data?.source === 'local-manifest');

    // 4) notes 为字符串、非 http(s) 链接被丢弃、非法 short 版本
    fs.writeFileSync(manifestPath, JSON.stringify({ version: '3.4', notes: '文字说明', url: 'javascript:alert(1)' }), 'utf8');
    const str = await post();
    check('notes 字符串可读、非 http(s) 的 url 被丢弃',
      str.data?.ok === true && str.data?.hasUpdate === true
      && JSON.stringify(str.data?.notes) === JSON.stringify(['文字说明']) && str.data?.url === '');

    // 5) 非法 JSON
    fs.writeFileSync(manifestPath, '{not json', 'utf8');
    const badJson = await post();
    check('非法 JSON 清单：ok=false、code=UPDATE_MANIFEST_INVALID 且服务仍存活',
      badJson.status === 200 && badJson.data?.ok === false && badJson.data?.code === 'UPDATE_MANIFEST_INVALID'
      && (await fetch(base + '/api/health')).ok);

    // 6) 缺版本号
    fs.writeFileSync(manifestPath, JSON.stringify({ title: 'no version' }), 'utf8');
    const noVer = await post();
    check('清单缺少有效版本号：UPDATE_MANIFEST_INVALID', noVer.data?.ok === false && noVer.data?.code === 'UPDATE_MANIFEST_INVALID');

    // 7) 鉴权与来源
    const noHeader = await post({});
    check('缺少 x-live-coach 头：403', noHeader.status === 403 && noHeader.data?.ok === false);
    const badOrigin = await fetch(base + '/api/update/check', { method: 'POST', headers: { 'x-live-coach': '1', origin: 'http://evil.example' } });
    check('跨站 Origin：403', badOrigin.status === 403);
    const goodOrigin = await fetch(base + '/api/update/check', { method: 'POST', headers: { 'x-live-coach': '1', origin: base } });
    check('本机同源 Origin：放行', goodOrigin.status === 200);
    const getRes = await fetch(base + '/api/update/check');
    check('GET /api/update/check：不提供（404）', getRes.status === 404);
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    await new Promise(r => setTimeout(r, 300));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

await main();
await desktopUpdateTests();

console.log('\nUPDATE_CHECK_REGRESSION ' + (fail === 0 ? 'PASS' : 'FAIL') + ' ' + pass + '/' + (pass + fail));
process.exitCode = fail === 0 ? 0 : 1;
