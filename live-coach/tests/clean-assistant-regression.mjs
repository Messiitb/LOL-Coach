// clean-assistant-regression.mjs — 纯净助手（lol-clean-assistant 移植）回归测试
// 覆盖：静态文件与归属、bridge 协议、导航/文档入口、LCU 白名单、OP.GG 归一化、胜率预测、服务器 /api/clean/* 接口。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const coach = path.resolve(here, '..');
const root = path.resolve(coach, '..');
const pub = path.join(coach, 'public');
const cleanPub = path.join(pub, 'clean');
const cleanSrc = path.join(coach, 'src', 'clean');
const requireCjs = createRequire(import.meta.url);

let pass = 0; let fail = 0;
function check(name, ok) {
  if (ok) { pass += 1; console.log(`PASS ${name}`); }
  else { fail += 1; console.log(`FAIL ${name}`); }
}
const read = (p) => fs.readFileSync(p, 'utf8');
const exists = (p) => fs.existsSync(p);

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

async function main() {
  // ---------- 1. 静态与归属 ----------
  const coreFiles = ['assistant.cjs', 'gamedata.cjs', 'lcu.cjs', 'opgg.cjs', 'predict.cjs', 'store.cjs'];
  check('核心模块 6 个文件齐全', coreFiles.every(n => exists(path.join(cleanSrc, 'core', n))));
  check('i18n 存在（core 引用路径）', exists(path.join(cleanSrc, 'renderer', 'i18n.js')));
  check('保存了上游 SOURCE.md 并注明仓库与提交', (() => { const s = read(path.join(cleanSrc, 'SOURCE.md')); return /lol-clean-assistant/.test(s) && /e774e36/.test(s); })());
  check('保存了上游 MIT 许可证与版权', (() => { const s = read(path.join(cleanSrc, 'LICENSE')); return /MIT License/.test(s) && /xxy/.test(s); })());
  check('渲染器入口文件齐全', ['index.html', 'app.js', 'style.css', 'i18n.js', 'bridge.js'].every(n => exists(path.join(cleanPub, n))));
  check('离线资源 heroes.json 存在且非空', exists(path.join(cleanPub, 'assets', 'json', 'heroes.json')) && fs.statSync(path.join(cleanPub, 'assets', 'json', 'heroes.json')).size > 10000);
  check('离线资源皮肤 jpg 存在', exists(path.join(cleanPub, 'assets', 'images', 'skins', '1', '19.jpg')));
  check('离线资源强化 png 存在', exists(path.join(cleanPub, 'assets', 'images', 'augments', '1.png')));

  // ---------- 2. bridge 协议 ----------
  const bridge = read(path.join(cleanPub, 'bridge.js'));
  const methods = ['getState', 'refresh', 'chooseLockfile', 'getCatalog', 'searchSummoner', 'getHistory', 'getMatch', 'saveSettings', 'applyRune', 'applySpells', 'applyItemSet', 'createLobby', 'setProfile', 'getClientSettings', 'saveClientSettings', 'getBuild', 'getMayhemAugments', 'applyBuildItems', 'syncGameData', 'getRuneLayout', 'exportConfig', 'importConfig'];
  check('bridge 暴露全部 22 个方法', /window\.cleanAssistant\s*=/.test(bridge) && methods.every(m => bridge.includes(m)));
  check('bridge 走 POST /api/clean/call + x-live-coach', bridge.includes('/api/clean/call') && bridge.includes("'x-live-coach': '1'"));
  check('bridge 用 /api/clean/events 推送并带轮询兜底', bridge.includes('/api/clean/events') && bridge.includes('EventSource') && bridge.includes('setInterval'));

  // ---------- 3. 页面与导航 ----------
  const cleanHtml = read(path.join(cleanPub, 'index.html'));
  check('04 局内浮窗设置页无 connect-src none 的 CSP meta', !/connect-src 'none'/.test(cleanHtml));
  check('04 局内浮窗设置页含 #laFloatSettings 面板并加载 floating-settings.js', cleanHtml.includes('id="laFloatSettings"') && cleanHtml.includes('src="/floating-settings.js"'));
  check('04 局内浮窗设置页使用 LOL Coach 站点外壳与顶部导航高亮', cleanHtml.includes('class="cc-top site-topbar"') && cleanHtml.includes('id="appSettingsBtn"') && cleanHtml.includes('id="tabClean"') && cleanHtml.includes('href="/clean/index.html"') && cleanHtml.includes('aria-current="page"'));
  check('04 局内浮窗设置页标题为「局内浮窗设置 · LOL Coach」', /<title>[^<]*局内浮窗设置[^<]*LOL Coach[^<]*<\/title>/.test(cleanHtml));
  check('旧纯净助手渲染器文件仍保留在磁盘（资源与回退）', ['index.html', 'app.js', 'style.css', 'bridge.js', 'i18n.js'].every(n => exists(path.join(cleanPub, n))) && exists(path.join(cleanPub, 'assets', 'json', 'heroes.json')));
  for (const page of ['index.html', 'lol-assistant.html', 'lol-vod.html']) {
    const html = read(path.join(pub, page));
    check(`${page} 导航第 4 项为「局内浮窗设置」`, html.includes('id="tabClean"') && html.includes('href="/clean/index.html"') && html.includes('局内浮窗设置') && !html.includes('>04</span>纯净助手'));
  }
  const search = read(path.join(pub, 'feature-search.js'));
  check('功能搜索含 page-clean 入口（局内浮窗设置）并跳转 /clean/index.html', search.includes("'page-clean'") && search.includes('/clean/index.html') && search.includes('局内浮窗设置'));
  check('样式表含 .clean-back 规则', read(path.join(cleanPub, 'style.css')).includes('.clean-back'));

  // ---------- 4. 服务端接线 ----------
  const serverSrc = read(path.join(coach, 'server.mjs'));
  check('server 引入 createCleanService 并启动/停止', serverSrc.includes('createCleanService') && serverSrc.includes('cleanAssistant.start()') && serverSrc.includes('cleanAssistant.stop()'));
  check('server 注册 /api/clean/state、call、events 路由', serverSrc.includes("'/api/clean/state'") && serverSrc.includes("'/api/clean/call'") && serverSrc.includes("'/api/clean/events'"));
  check('server 为 /clean 提供 index 别名并补齐图片 MIME', serverSrc.includes("=== '/clean'") && serverSrc.includes("'/clean/index.html'") && serverSrc.includes('.jpg') && serverSrc.includes('.webp'));
  check('clean-service 含方法白名单与错误截断', (() => { const s = read(path.join(coach, 'src', 'clean-service.mjs')); return s.includes('未知的纯净助手操作') && s.includes('slice(0, 300)') && s.includes('export function createCleanService'); })());

  // ---------- 5. 单元：LCU 白名单 ----------
  const lcu = requireCjs(path.join(cleanSrc, 'core', 'lcu.cjs'));
  check('approvedPath 允许读取选人会话', lcu.approvedPath('/lol-champ-select/v1/session', 'GET') === true);
  check('approvedPath 允许读取当前召唤师', lcu.approvedPath('/lol-summoner/v1/current-summoner', 'GET') === true);
  check('approvedPath 允许按名字搜索召唤师（不超长）', lcu.approvedPath('/lol-summoner/v1/summoners?name=%E5%BC%A0%E4%B8%89', 'GET') === true);
  check('approvedPath 拒绝非白名单读取', lcu.approvedPath('/lol-login/v1/session', 'GET') === false);
  check('approvedPath 允许接受对局', lcu.approvedPath('/lol-matchmaking/v1/ready-check/accept', 'POST') === true);
  check('approvedPath 允许选人动作 PATCH', lcu.approvedPath('/lol-champ-select/v1/session/actions/12', 'PATCH') === true);
  check('approvedPath 拒绝 GET 写路径与 DELETE', lcu.approvedPath('/lol-matchmaking/v1/ready-check/accept', 'GET') === false && lcu.approvedPath('/lol-champ-select/v1/session/actions/12', 'DELETE') === false);
  check('approvedPath 拒绝越界/编码/外部 URL', lcu.approvedPath('/lol-game-data/assets/../x', 'GET') === false && lcu.approvedPath('https://evil.example/x', 'GET') === false && lcu.approvedPath('/lol-champ-select/v1/session?x=1', 'GET') === false);

  // ---------- 6. 单元：设置存储 ----------
  const store = requireCjs(path.join(cleanSrc, 'core', 'store.cjs'));
  const normalized = store.normalizeSettings({ autoAccept: true, onlineData: false, acceptDelaySec: 12, picks: { top: [10, 10, 11] } }, store.DEFAULTS);
  check('normalizeSettings 合并布尔开关并限制延时与去重', normalized.autoAccept === true && normalized.onlineData === false && normalized.acceptDelaySec === 12 && JSON.stringify(normalized.picks.top) === '[10,11]');
  const outOfRange = store.normalizeSettings({ acceptDelaySec: 99 }, store.DEFAULTS);
  check('normalizeSettings 越界延时回退默认值 0', outOfRange.acceptDelaySec === 0);
  check('normalizeSettings 默认自动化全关、在线数据默认开', store.DEFAULTS.autoAccept === false && store.DEFAULTS.autoPick === false && store.DEFAULTS.autoBan === false && store.DEFAULTS.onlineData === true);
  let badSetting = false; try { store.normalizeSettings({ autoAccept: 'yes' }, store.DEFAULTS); } catch (e) { badSetting = /开关设置格式错误/.test(e.message); }
  check('normalizeSettings 拒绝非布尔开关', badSetting);
  const tmpStore = fs.mkdtempSync(path.join(os.tmpdir(), 'clean-store-'));
  try {
    const s = new store.LocalStore(tmpStore);
    s.save({ autoAccept: true, autoPick: true });
    const imported = s.import({ format: 'league-local-clean-assistant', version: 1, settings: { autoAccept: true, autoPick: true, autoBan: true, autoStart: true, autoAgain: true } });
    check('import 强制关闭全部自动操作', imported.autoAccept === false && imported.autoPick === false && imported.autoBan === false && imported.autoStart === false && imported.autoAgain === false);
    const exported = s.export();
    check('export 带格式与版本', exported.format === 'league-local-clean-assistant' && exported.version === 1);
    check('设置落盘为 settings.json', exists(path.join(tmpStore, 'settings.json')));
  } finally { try { fs.rmSync(tmpStore, { recursive: true, force: true }); } catch { /* ignore */ } }

  // ---------- 7. 单元：OP.GG 归一化 ----------
  const opgg = requireCjs(path.join(cleanSrc, 'core', 'opgg.cjs'));
  check('OP.GG 选项默认值与区域/段位枚举', (() => { const o = opgg.options({ region: 'kr', tier: 'master_plus' }); return o.region === 'kr' && o.tier === 'master_plus' && o.mode === 'ranked' && opgg.REGIONS.length === 17 && opgg.TIERS.includes('emerald_plus') && opgg.POSITIONS.join(',') === 'TOP,JUNGLE,MID,ADC,SUPPORT' && opgg.ROLE_TO_POSITION.bottom === 'ADC' && opgg.ROLE_TO_POSITION.middle === 'MID'; })());
  const sampleBuild = {
    summary: { average_stats: { play: 1000, win_rate: 0.52, pick_rate: 0.1, ban_rate: 0.05, kda: 2.5, tier_data: { tier: 1, rank: 1 } }, positions: [{ name: 'MID', stats: { play: 900, win_rate: 0.53, pick_rate: 0.09, role_rate: 0.9, tier_data: { tier: 1, rank: 2 } } }] },
    runes: [{ primary_page_id: 8100, secondary_page_id: 8000, primary_rune_ids: [1, 2, 3, 4], secondary_rune_ids: [5, 6], stat_mod_ids: [7, 8, 9], play: 100, win: 55, pick_rate: 0.1 }],
    skill_masteries: [{ ids: ['Q', 'W', 'E', 'R'] }], skills: [{ order: ['Q', 'W', 'E'], play: 10, win: 5, pick_rate: 0.2 }],
    summoner_spells: [{ ids: [4, 14], play: 10, win: 6, pick_rate: 0.9 }], starter_items: [], core_items: [], boots: [], last_items: [],
    counters: [{ champion_id: 103, play: 10, win: 6 }],
  };
  const buildOut = opgg.normalizeBuild(sampleBuild, 266, 'MID', opgg.options({ region: 'kr', tier: 'master_plus' }), '15.1');
  check('normalizeBuild 产出英雄/分路/区服/版本与分路胜率', buildOut.championId === 266 && buildOut.position === 'MID' && buildOut.region === 'kr' && buildOut.tier === 'master_plus' && buildOut.version === '15.1' && buildOut.stats.winRate === 0.53 && buildOut.stats.play === 900);
  check('normalizeBuild 符文 9 格、技能顺序与克制对位', buildOut.runes.length === 1 && buildOut.runes[0].selectedPerkIds.length === 9 && JSON.stringify(buildOut.skills.order) === '["Q","W","E"]' && buildOut.counters.length === 1 && buildOut.counters[0].championId === 103 && buildOut.spells[0].winRate === 0.6);
  const invalidPos = await new Promise(resolve => { new opgg.OpggClient().build(266, 'BOTTOM', {}).then(() => resolve(null)).catch(e => resolve(e.message)); });
  check('OP.GG build 拒绝非法分路（不联网）', invalidPos === '无效的分路');

  // ---------- 8. 单元：胜率预测 ----------
  const predictMod = requireCjs(path.join(cleanSrc, 'core', 'predict.cjs'));
  const meta = { version: '15.1', tier: 'emerald_plus', region: 'global', mode: 'ranked', champions: {} };
  for (let id = 1; id <= 10; id += 1) meta.champions[id] = { play: 5000, winRate: 0.5, positions: { TOP: { name: 'TOP', play: 500, winRate: 0.5, roleRate: 1, tier: 1, rank: 1 } } };
  const pred = predictMod.predict({ mine: [1, 2, 3, 4, 5].map(c => ({ championId: c, position: 'TOP' })), enemy: [6, 7, 8, 9, 10].map(c => ({ championId: c, position: 'TOP' })), meta });
  check('predict 返回 0.25–0.75 之间的概率与 5 条分路', typeof pred.probability === 'number' && pred.probability >= 0.25 && pred.probability <= 0.75 && Array.isArray(pred.lanes) && pred.lanes.length === 5);
  check('predict 空数据返回 null 不抛错', predictMod.predict({ mine: [], enemy: [], meta }) === null);

  // ---------- 9. 服务器接口 ----------
  const port = await freePort();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clean-reg-'));
  const dataDir = path.join(tmpDir, 'data');
  const child = spawn(process.execPath, [path.join(coach, 'server.mjs'), '--port', String(port), '--data-dir', dataDir, '--no-open'], {
    cwd: coach,
    env: { ...process.env, LIVE_COACH_NO_OPEN: '1', LIVE_COACH_LIVE_PORT: '1' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  let stderr = '';
  child.stderr.on('data', d => { stderr += String(d); });
  const base = `http://127.0.0.1:${port}`;
  const call = async (method, args = [], headers = { 'x-live-coach': '1' }) => {
    const res = await fetch(base + '/api/clean/call', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ method, args }) });
    let data = null; try { data = await res.json(); } catch { /* ignore */ }
    return { status: res.status, data };
  };
  try {
    let ready = false;
    for (let i = 0; i < 80; i += 1) {
      try { const r = await fetch(base + '/api/health'); if (r.ok) { ready = true; break; } } catch { /* retry */ }
      await new Promise(r => setTimeout(r, 200));
    }
    check('测试服务器就绪', ready);
    if (ready) {
      const health = await (await fetch(base + '/api/health')).json();
      check('版本为 3.3.2', health.version === '3.3.2');

      const st = await (await fetch(base + '/api/clean/state')).json();
      const s = st?.data;
      check('GET /api/clean/state 返回约定结构', st?.ok === true && s && typeof s.connection === 'object' && Array.isArray(s.teams?.myTeam) && Array.isArray(s.teams?.enemyTeam) && typeof s.settings === 'object' && typeof s.catalogCounts === 'object' && s.systemLanguage === 'zh-CN');
      check('默认自动化全关、在线数据默认开', s?.settings?.autoAccept === false && s?.settings?.autoPick === false && s?.settings?.autoBan === false && s?.settings?.onlineData === true);
      check('离线资料计数 heroes > 100', s?.catalogCounts?.heroes > 100);

      const noHeader = await call('getState', [], {});
      check('缺少 x-live-coach 头的调用被拒绝 403', noHeader.status === 403 && noHeader.data?.ok === false);
      const badOrigin = await call('getState', [], { 'x-live-coach': '1', origin: 'http://evil.example' });
      check('跨站 Origin 的调用被拒绝 403', badOrigin.status === 403);
      const goodOrigin = await call('getState', [], { 'x-live-coach': '1', origin: base });
      check('本机同源调用放行', goodOrigin.status === 200 && goodOrigin.data?.ok === true && goodOrigin.data?.data?.settings?.onlineData === true);
      check('GET /api/clean/call 不提供（404）', (await fetch(base + '/api/clean/call')).status === 404);
      const unknown = await call('__nope__');
      check('未知方法返回 ok=false 且不崩溃', unknown.status === 200 && unknown.data?.ok === false && /未知的纯净助手操作/.test(unknown.data?.error || ''));
      const badMethodName = await call('notARealMethod');
      check('非白名单方法同样被拒绝', badMethodName.data?.ok === false && /未知的纯净助手操作/.test(badMethodName.data?.error || ''));

      const catalog = await call('getCatalog', ['heroes']);
      check('getCatalog(heroes) 通过接口返回英雄数组', catalog.data?.ok === true && Array.isArray(catalog.data?.data) && catalog.data.data.length > 100 && catalog.data.data[0] && ('id' in catalog.data.data[0] || 'name' in catalog.data.data[0]));
      const badCatalog = await call('getCatalog', ['nope']);
      check('getCatalog 非法分类报错', badCatalog.data?.ok === false && /无效的资料分类/.test(badCatalog.data?.error || ''));
      const layout = await call('getRuneLayout');
      check('getRuneLayout 返回可用对象或 null', layout.data?.ok === true && (layout.data.data === null || typeof layout.data.data === 'object'));

      const saved = await call('saveSettings', [{ ...s.settings, onlineData: false }]);
      check('saveSettings 关闭在线数据成功', saved.data?.ok === true && saved.data?.data?.onlineData === false);
      const persisted = JSON.parse(read(path.join(dataDir, 'clean-data', 'settings.json')));
      check('settings.json 已落盘 onlineData=false', persisted.onlineData === false);
      const st2 = await (await fetch(base + '/api/clean/state')).json();
      check('state 反映 onlineData=false', st2?.data?.settings?.onlineData === false);
      const invalidSave = await call('saveSettings', [{ autoAccept: 'yes' }]);
      check('无效设置被拒绝且提示「开关设置格式错误」', invalidSave.data?.ok === false && /开关设置格式错误/.test(invalidSave.data?.error || ''));
      const buildOffline = await call('getBuild', [266, 'MID', 'ranked']);
      check('在线数据关闭后 getBuild 不联网直接报错', buildOffline.data?.ok === false && /在线数据已关闭/.test(buildOffline.data?.error || ''));

      // 打开在线数据但给一个非法分路：不触发网络
      await call('saveSettings', [{ ...s.settings, onlineData: true }]);
      const buildBadPos = await call('getBuild', [266, 'BOTTOM', 'ranked']);
      check('getBuild 非法分路报「无效的分路」', buildBadPos.data?.ok === false && /无效的分路/.test(buildBadPos.data?.error || ''));

      // 静态资源
      const pageRes = await fetch(base + '/clean');
      const pageHtml = await pageRes.text();
      check('GET /clean 返回局内浮窗设置页面', pageRes.status === 200 && /text\/html/.test(pageRes.headers.get('content-type') || '') && pageHtml.includes('floating-settings.js') && pageHtml.includes('局内浮窗设置'));
      check('页面响应头 CSP 允许 connect-src self', /connect-src 'self'/.test(pageRes.headers.get('content-security-policy') || ''));
      check('响应头 CSP 无 connect-src none', !/connect-src 'none'/.test(pageRes.headers.get('content-security-policy') || ''));
      const slashRes = await fetch(base + '/clean/');
      check('GET /clean/ 同样返回页面', slashRes.status === 200 && (await slashRes.text()).includes('floating-settings.js'));
      const bridgeRes = await fetch(base + '/clean/bridge.js');
      check('GET /clean/bridge.js 返回脚本', bridgeRes.status === 200 && /javascript/.test(bridgeRes.headers.get('content-type') || '') && (await bridgeRes.text()).includes('window.cleanAssistant'));
      const heroRes = await fetch(base + '/clean/assets/json/heroes.json');
      check('GET heroes.json 返回 JSON', heroRes.status === 200 && /application\/json/.test(heroRes.headers.get('content-type') || ''));
      const jpgRes = await fetch(base + '/clean/assets/images/skins/1/19.jpg');
      check('GET 皮肤 jpg 返回 image/jpeg', jpgRes.status === 200 && /image\/jpeg/.test(jpgRes.headers.get('content-type') || ''));
      const pngRes = await fetch(base + '/clean/assets/images/augments/1.png');
      check('GET 强化 png 返回 image/png', pngRes.status === 200 && /image\/png/.test(pngRes.headers.get('content-type') || ''));
      const cssRes = await fetch(base + '/clean/style.css');
      check('GET style.css 返回样式', cssRes.status === 200 && /text\/css/.test(cssRes.headers.get('content-type') || ''));
      const traverse = await fetch(base + '/clean/..%2f..%2fserver.mjs');
      check('路径穿越请求被拒绝', traverse.status === 403 || traverse.status === 404);

      // SSE 首帧
      const ac = new AbortController();
      try {
        const sseRes = await fetch(base + '/api/clean/events', { signal: ac.signal, headers: { accept: 'text/event-stream' } });
        const isSse = /text\/event-stream/.test(sseRes.headers.get('content-type') || '');
        const reader = sseRes.body.getReader();
        const first = await Promise.race([reader.read().then(r => r.value ? Buffer.from(r.value).toString('utf8') : ''), new Promise(r => setTimeout(() => r(''), 4000))]);
        ac.abort();
        check('SSE /api/clean/events 推送首帧快照', isSse && /^data: \{/.test(first.trim()) && ((() => { try { const j = JSON.parse(first.trim().replace(/^data:\s*/, '')); return j.ok === true && typeof j.data?.settings === 'object'; } catch { return false; } })()));
      } catch (e) { ac.abort(); check('SSE /api/clean/events 推送首帧快照', false); }
    }
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    await new Promise(r => setTimeout(r, 300));
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  // ---------- 10. 文档 ----------
  const readme = read(path.join(coach, 'README.md'));
  const usage = read(path.join(root, 'README-使用说明.md'));
  check('live-coach/README 记录纯净助手移植与归属/测试结果', /纯净助手/.test(readme) && /lol-clean-assistant/.test(readme) && /MIT/.test(readme) && /OP\.GG/.test(readme) && /clean-data/.test(readme) && /3\.2 修订（2026-12-30 续）/.test(readme));
  check('README-使用说明 顶部记录纯净助手移植', /纯净助手/.test(usage) && /lol-clean-assistant/.test(usage) && /MIT/.test(usage) && /OP\.GG/.test(usage) && /3\.2 修订（2026-12-30 续）/.test(usage));
  check('版本号为 3.3.2', /版本：3\.3/.test(readme) && /v3\.3/.test(usage));

  console.log(`CLEAN_ASSISTANT_REGRESSION ${pass}/${pass + fail} passed, ${fail} failed`);
  if (fail) process.exitCode = 1;
}
main().catch(e => { console.error(e); process.exitCode = 1; });
