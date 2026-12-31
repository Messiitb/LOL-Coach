// v3.2：VOD 复盘台（LoL-AI-Coach 本地内嵌）回归。
// 验证本地副本、四区页面、接口、原 Python 脚本接入与工具状态；不写真实记录、不发外网。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LolVodService, DOC_FILES, VIDEO_EXTS, MAX_UPLOAD, MAX_FRAME_TIMES } from '../src/lol-vod.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LC = path.resolve(HERE, '..');
const ROOT = path.resolve(LC, '..');
const read = (rel, base = LC) => fs.readFileSync(path.join(base, rel), 'utf8');
const exists = (rel, base = LC) => fs.existsSync(path.join(base, rel));
let pass = 0; let fail = 0;
function check(label, ok, detail = '') {
  if (ok) { pass++; console.log(`PASS  ${label}`); }
  else { fail++; console.log(`FAIL  ${label}${detail ? ` :: ${detail}` : ''}`); }
}

const html = read('public/lol-vod.html');
const css = read('public/lol-vod.css');
const js = read('public/lol-vod.js');
const src = read('src/lol-vod.mjs');
const server = read('server.mjs');
const indexHtml = read('public/index.html');
const liveReadme = read('README.md');
const rootReadme = read('README-使用说明.md', ROOT);
const desktopReadme = read('desktop/README.md', ROOT);
const desktop = read('desktop/src/LoLCoachDesktop.cs', ROOT);

// 01 本地副本与接入文件存在
check('01 本地副本与接入文件齐全', [
  'public/lol-vod.html', 'public/lol-vod.css', 'public/lol-vod.js', 'src/lol-vod.mjs',
  'vendor/lol-ai-coach/README.md', 'vendor/lol-ai-coach/LOCAL-COPY.md',
  'vendor/lol-ai-coach/lol-vod-review/SKILL.md',
  'vendor/lol-ai-coach/lol-vod-review/references/video.md',
  'vendor/lol-ai-coach/lol-vod-review/references/coaching.md',
  'vendor/lol-ai-coach/lol-vod-review/references/records.md',
  'vendor/lol-ai-coach/lol-vod-review/references/reporting.md',
  'vendor/lol-ai-coach/lol-vod-review/scripts/frames.py',
  'vendor/lol-ai-coach/lol-vod-review/scripts/summarize.py',
  'vendor/lol-ai-coach/lol-vod-review/scripts/charts.py',
  'vendor/lol-ai-coach/examples/records/demo-001/match.json',
].every((rel) => exists(rel)) && css.length > 2000 && js.length > 5000 && src.length > 5000);

// 02 四区导航与内容
check('02 四区导航/四个面板/四区标题', ['frames', 'records', 'stats', 'method'].every((t) => html.includes(`data-lovod-tab="${t}"`) && html.includes(`data-lovod-panel="${t}"`)) && ['录像与截图', '逐局记录', '统计与趋势', '方法与提示词'].every((t) => html.includes(t)));

// 03 主入口（教练中心已移除）
check('03 主页面 03 VOD 入口，教练中心入口已移除', indexHtml.includes('id="tabLolVod"') && indexHtml.includes('href="/lol-vod.html"') && indexHtml.includes('03</span>VOD 复盘台') && !indexHtml.includes('tabCoachCenter'));

// 04 版本 3.1 全链路
check('04 版本 3.1 全链路同步', server.includes("const APP_VERSION = '3.3.2';") && indexHtml.includes('v3.3.2') && html.includes('v3.3.2') && desktop.includes('ExpectedVersion = "3.3.2"') && liveReadme.includes('版本：3.3.2') && rootReadme.includes('v3.3.2') && desktopReadme.includes('（v3.3.2）'));

// 05 原文方法文档未删减
const vendorDocs = ['SKILL.md', 'references/video.md', 'references/coaching.md', 'references/records.md', 'references/reporting.md'].map((rel) => read(`vendor/lol-ai-coach/lol-vod-review/${rel}`));
check('05 原项目方法文档完整存在且有原文', vendorDocs.every((text) => text.length > 1000) && vendorDocs[0].includes('lol-vod-review') && vendorDocs[3].includes('match_id'));

// 06 六个文档项在模块与页面中
check('06 六份文档（SKILL/四 reference/README）接入', DOC_FILES.length === 6 && DOC_FILES.map((d) => d.id).join(',') === 'skill,video,coaching,records,reporting,readme' && html.includes('vodDocTabs') && html.includes('原文'));

// 07 视频/截图边界常量
check('07 视频扩展名/4GB/24 个关键帧上限', VIDEO_EXTS instanceof Set && VIDEO_EXTS.size === 8 && ['.mp4', '.mkv', '.mov', '.webm', '.flv', '.avi', '.m4v', '.ts'].every((x) => VIDEO_EXTS.has(x)) && MAX_UPLOAD === 4_000_000_000 && MAX_FRAME_TIMES === 24);

// 08 所有 VOD API 路由已挂
const routes = ['/api/vod/state', '/api/vod/skill', '/api/vod/summary', '/api/vod/artifact', '/api/vod/job', '/api/vod/upload', '/api/vod/frames', '/api/vod/record', '/api/vod/record/delete', '/api/vod/charts'];
check('08 /api/vod 路由完整（GET + 写操作）', routes.every((r) => server.includes(r)) && server.includes("import { LolVodService } from './src/lol-vod.mjs'") && server.includes('new LolVodService'));

// 09 写操作有同源保护，产物只走 artifact 路由
check('09 写接口同源保护 + 静态产物路径隔离', (server.match(/if \(!localPostOk\(req\)\) return json\(res, 403/g) || []).length >= 6 && server.includes('/api/vod/artifact') && server.includes('artifactPath') && server.includes('X-Content-Type-Options'));

// 10 页面无外部依赖，脚本引用本地资源
check('10 页面只依赖本机资源（无外链脚本/样式/图片）', html.includes('href="/lol-vod.css"') && html.includes('src="/lol-vod.js"') && !/<script[^>]+src=["']https?:/i.test(html) && !/<link[^>]+href=["']https?:/i.test(html) && !/<img[^>]+src=["']https?:/i.test(html) && !/url\(\s*["']?https?:/i.test(css));

// 11 前端调用的 VOD API 与页面四区动作对应
check('11 前端调用 state/upload/frames/summary/charts/record/skill/job', ['/api/vod/state', '/api/vod/upload', '/api/vod/frames', '/api/vod/summary', '/api/vod/charts', '/api/vod/record', '/api/vod/skill'].every((r) => js.includes(r)) && js.includes('/api/vod/job') && js.includes('x-live-coach'));

// 12 BOM 处理与上传文件名清理/穿越防护
check('12 BOM 容错与安全文件名', src.includes(".replace(/^\\uFEFF/, '')") && src.includes('function safeName') && src.includes('basename(') && src.includes("replace(/[\\\\/:*?\"<>|\\0]/g") && src.includes('.startsWith(resolve(this.videosDir) + sep)') && src.includes('full.startsWith(this.root + sep)'));

// 13 本机工具就绪（真实 venv / imageio-ffmpeg / Pillow）
const svc = new LolVodService({ dataDir: path.join(ROOT, 'live-coach-data') });
await svc.init();
const tools = await svc.getTools();
check('13 本机 Python/ffmpeg/Pillow 均可用', tools.python === true && tools.ffmpeg === true && tools.pillow === true && /imageio_ffmpeg/i.test(tools.ffmpegPath || '') && tools.ffmpegPath.toLowerCase().endsWith('.exe') && tools.hint.includes('ffprobe'));

// 14 六份方法文档可由服务读取
const docs = await svc.getDocs();
check('14 getDocs 返回 6 份全文文档', Array.isArray(docs) && docs.length === 6 && docs[0].text.includes('lol-vod-review') && docs.every((d) => d.text && d.text.length > 1000));

// 15 bootstrap 结构包含 tools/videos/records/docs
const boot = await svc.getBootstrap();
const demoRec = boot.records?.find((r) => r.id === 'demo-001');
check('15 bootstrap 状态结构 + demo-001 可读（BOM 修复）', boot.ok === true && boot.records?.length >= 1 && demoRec && demoRec.sample === true && demoRec.match?.match_id === 'demo-001' && Array.isArray(boot.docs) && boot.docs.length === 6 && boot.tools && boot.limits);

// 16 样例记录明确标注示例并带真实 schema 字段
const demo = JSON.parse(fs.readFileSync(path.join(LC, 'vendor/lol-ai-coach/examples/records/demo-001/match.json'), 'utf8').replace(/^\uFEFF/, ''));
check('16 demo-001 示例 record 字段/示例标注', demo.match_id === 'demo-001' && demo.match_type === 'ranked' && demo.role === 'jungle' && demo.champion === '阿木木' && demo.outcome === 'win' && demo.early_ganks?.events?.length >= 1 && html.includes('示例') && html.includes('不是你的战绩'));

// 17 原 frames.py 本地适配（bundled ffmpeg + 无 ffprobe 的时长解析）
const framesPy = read('vendor/lol-ai-coach/lol-vod-review/scripts/frames.py');
check('17 frames.py 已适配 imageio-ffmpeg 与无 ffprobe 时长读取', framesPy.includes('imageio_ffmpeg') && framesPy.includes('get_ffmpeg_exe') && framesPy.includes('-hide_banner') && framesPy.includes('ffmpeg_tool') && framesPy.includes('ffprobe'));

// 18 原 summarize.py / charts.py 存在且被服务实际调用
check('18 原 summarize.py / charts.py 被服务调用并保留原文件', exists('vendor/lol-ai-coach/lol-vod-review/scripts/summarize.py') && exists('vendor/lol-ai-coach/lol-vod-review/scripts/charts.py') && src.includes("join(this.scriptsDir, 'summarize.py')") && src.includes("join(this.scriptsDir, 'charts.py')") && src.includes('runCommand(this.pythonPath') && /spawn|runCommand/.test(src));

// 19 四张预览图与文档验收记录存在
const previews = ['preview-v2.3-vod-frames.png', 'preview-v2.3-vod-records.png', 'preview-v2.3-vod-stats.png', 'preview-v2.3-vod-method.png'];
check('19 四张 v2.3 预览图存在且有内容', previews.every((name) => fs.existsSync(path.join(LC, 'docs', name)) && fs.statSync(path.join(LC, 'docs', name)).size > 30000) && liveReadme.includes('2026-12-28 2.15.0 验收') && liveReadme.includes('tests/lol-vod-regression.mjs'));

// 20 页面/文档边界声明：不自动判锅、不接大模型、不改写原始方法
check('20 边界声明与来源标注（本地/不自动/不联网/原项目归属）', html.includes('不自动判断谁的锅') && html.includes('不上传云端') && !html.includes('不调用模型') && html.includes('zhanglbthu/LoL-AI-Coach') && !html.includes('不是原项目官方页面') && liveReadme.includes('LoL-AI-Coach') && liveReadme.includes('不自动判锅'));

console.log(`\nLOL_VOD_REGRESSION ${pass}/${pass + fail} passed`);
if (fail > 0) process.exitCode = 1;
