/* VOD 复盘台 — LoL-AI-Coach 本地内嵌（离线、只读/本机写入）。 */
const $ = (id) => document.getElementById(id);
const ROLE = { top: '上单', jungle: '打野', mid: '中单', adc: '下路', support: '辅助' };
const OUTCOME = { win: '胜', loss: '负', unknown: '未确认', remake: '重开', no_contest: '无对局' };

const state = {
  bootstrap: null,
  docs: null,
  docId: 'skill',
  selectedVideo: '',
  currentRecordId: null,
  editorDirty: false,
  summary: null,
  chart: null,
  tab: 'frames',
  busy: { overview: false, moments: false, upload: false, charts: false, save: false },
};

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function fmtSize(n) {
  const x = Number(n) || 0;
  if (x >= 1024 ** 3) return `${(x / 1024 ** 3).toFixed(2)} GB`;
  if (x >= 1024 ** 2) return `${(x / 1024 ** 2).toFixed(1)} MB`;
  if (x >= 1024) return `${Math.round(x / 1024)} KB`;
  return `${x} B`;
}
function fmtPct(v) { return v == null ? '—' : `${(Number(v) * 100).toFixed(1)}%`; }
function clockMs(ms) {
  const total = Math.max(0, Math.round(Number(ms) / 1000));
  const h = Math.floor(total / 3600); const m = Math.floor((total % 3600) / 60); const s = total % 60;
  const mm = String(m).padStart(2, '0'); const ss = String(s).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
function parseClock(text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) return Math.max(0, Math.round(Number(s)));
  const parts = s.split(':').map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some((x) => !Number.isFinite(x) || x < 0)) return null;
  return Math.round(parts.reduce((acc, x) => acc * 60 + x, 0));
}
function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
function setStatus(id, text, tone = '') {
  const el = $(id); if (!el) return;
  el.textContent = text || '';
  el.className = 'lovod-status' + (tone ? ` is-${tone}` : '');
}
function setDot(id, mode = '') {
  const el = $(id); if (!el) return;
  el.className = (id === 'vodToolsDot' ? 'lovod-dot' : 'cc-status-dot') + (mode ? ` is-${mode}` : '');
}
function toast(text, error = false) {
  const el = $('vodToast'); if (!el) return;
  el.textContent = text;
  el.className = 'lovod-toast is-show' + (error ? ' is-error' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove('is-show'), 3600);
}

async function api(url, { method = 'GET', body } = {}) {
  const headers = {};
  if (method !== 'GET') headers['x-live-coach'] = '1';
  let payload;
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  let res;
  try { res = await fetch(url, { method, headers, body: payload }); }
  catch (err) { throw new Error('本机服务没有响应；请确认 LOL Coach 仍在运行。'); }
  let data = null;
  try { data = await res.json(); } catch { /* non-json */ }
  if (!res.ok || (data && data.ok === false)) throw new Error((data && data.message) || `请求失败（${res.status}）`);
  return data;
}

/* ---------------- tabs ---------------- */
function switchTab(name) {
  if (!['frames', 'records', 'stats', 'method'].includes(name)) return;
  const order = ['frames', 'records', 'stats', 'method'];
  const prevIdx = order.indexOf(state.tab);
  const nextIdx = order.indexOf(name);
  const changed = prevIdx >= 0 && prevIdx !== nextIdx;
  const dir = changed && nextIdx < prevIdx ? -1 : 1;
  const outgoing = changed ? (document.querySelector(`[data-lovod-panel="${state.tab}"]`) || document.querySelector('[data-lovod-panel].is-active')) : null;
  const fromRect = outgoing && outgoing.getBoundingClientRect ? outgoing.getBoundingClientRect() : null;
  state.tab = name;
  document.querySelectorAll('[data-lovod-tab]').forEach((b) => b.classList.toggle('is-active', b.dataset.lovodTab === name));
  document.querySelectorAll('[data-lovod-panel]').forEach((p) => p.classList.toggle('is-active', p.dataset.lovodPanel === name));
  if (name === 'stats') loadSummary(false).catch(() => {});
  if (name === 'method') ensureDocs().catch(() => {});
  if (name === 'records' && state.bootstrap) renderRecords();
  window.scrollTo({ top: 0, behavior: 'auto' });
  // 方案 E 方向推页：GPU transform + opacity 平滑过渡，不用 View Transition 截图（避免闪屏与卡顿）
  const incoming = document.querySelector(`[data-lovod-panel="${name}"]`);
  if (changed && outgoing && incoming && outgoing !== incoming && window.PageTransitions && typeof window.PageTransitions.animatePanelSwap === 'function') {
    window.PageTransitions.animatePanelSwap(outgoing, incoming, dir, { fromRect });
  }
}

/* ---------------- bootstrap / tools / videos ---------------- */
function applyTools(tools) {
  const ready = Boolean(tools && tools.python && tools.ffmpeg);
  setDot('vodToolsDot', ready ? 'on' : 'warn');
  $('vodToolsText').textContent = ready ? '本机工具就绪 · Python + ffmpeg' : '本机工具缺少部分组件';
  $('vodFramesState').textContent = ready ? '工具就绪 · 可以取帧' : '工具未就绪，可先看记录与方法';
  setDot('vodFramesDot', ready ? 'on' : 'warn');
  if (!ready) setStatus('vodUploadStatus', '提示：可上传视频，但 ffmpeg 缺失时无法取帧。请检查 vendor/ffmpeg/venv。', 'error');
}

function renderVideos() {
  const box = $('vodVideoList'); if (!box) return;
  const videos = (state.bootstrap && state.bootstrap.videos) || [];
  if (!videos.length) {
    box.innerHTML = '<div class="lovod-empty">还没有本机视频。点「上传本地视频」选一段录屏；只在这台电脑上处理。</div>';
    return;
  }
  box.innerHTML = videos.map((v) => {
    const active = v.name === state.selectedVideo;
    return `<button type="button" class="lovod-video-item${active ? ' is-active' : ''}" data-vod-video="${esc(v.name)}" aria-pressed="${active}">
      <span class="lovod-video-ico" aria-hidden="true" data-ui-icon="film"></span>
      <span class="lovod-video-main"><b>${esc(v.name)}</b><small>${fmtSize(v.sizeBytes)}${v.modifiedAt ? ` · ${new Date(v.modifiedAt).toLocaleDateString('zh-CN')}` : ''}</small></span>
      <span class="lovod-video-tag">${active ? '已选中' : '选择'}</span>
    </button>`;
  }).join('');
}

function renderRecords() {
  const box = $('vodRecordList'); if (!box) return;
  const records = (state.bootstrap && state.bootstrap.records) || [];
  if (!records.length) {
    box.innerHTML = '<div class="lovod-empty">还没有逐局记录。点「＋ 新建记录」开始写第一份 match.json。</div>';
    return;
  }
  box.innerHTML = records.map((rec) => {
    const m = rec.match || {};
    if (rec.error) {
      return `<button type="button" class="lovod-record" data-record-id="${esc(rec.id)}"><span class="lovod-record-sub">${esc(rec.error)}</span></button>`;
    }
    const tags = [];
    if (rec.sample) tags.push('<span class="lovod-tag is-sample">示例记录</span>');
    if (m.outcome === 'win') tags.push('<span class="lovod-tag is-win">胜</span>');
    if (m.outcome === 'loss') tags.push('<span class="lovod-tag is-loss">负</span>');
    if (m.match_type === 'ranked') tags.push('<span class="lovod-tag">排位</span>');
    if (m.match_type === 'scrim') tags.push('<span class="lovod-tag">训练赛</span>');
    return `<button type="button" class="lovod-record${state.currentRecordId === rec.id ? ' is-active' : ''}" data-record-id="${esc(rec.id)}" aria-pressed="${state.currentRecordId === rec.id}">
      <span class="lovod-record-head"><b>#${esc(m.match_number ?? '?')} · ${esc(m.champion || '未填英雄')}</b>${tags.join('')}</span>
      <span class="lovod-record-sub"><span>${esc(ROLE[m.role] || m.role || '—')}</span><span>${esc(m.game_started_at_estimated || '')}</span><span>${esc(m.match_id || rec.id)}</span></span>
    </button>`;
  }).join('');
}

async function loadBootstrap() {
  const data = await api('/api/vod/state');
  state.bootstrap = data;
  const videos = data.videos || [];
  if (!state.selectedVideo || !videos.some((v) => v.name === state.selectedVideo)) state.selectedVideo = videos[0]?.name || '';
  applyTools(data.tools);
  renderVideos();
  if (!state.currentRecordId) {
    const first = (data.records || []).find((r) => !r.error) || (data.records || [])[0];
    if (first) selectRecord(first.id, { keepDirty: true });
    else newRecord();
  }
  renderRecords();
  const n = (data.records || []).length;
  $('vodRecordsState').textContent = n ? `已载入 ${n} 条记录（${(data.records || []).filter((r) => r.sample).length} 条示例）` : '还没有记录';
  setDot('vodRecordsDot', n ? 'on' : '');
  setDot('vodMethodDot', data.docs && data.docs.length ? 'on' : '');
  if (data.docs && data.docs.length) $('vodMethodState').textContent = `已内嵌 ${data.docs.length} 份方法文档`;
  $('vodStatsState').textContent = '准备读取汇总…';
}

/* ---------------- docs ---------------- */
async function ensureDocs() {
  if (state.docs) return state.docs;
  setStatus('vodDocText', '读取方法文档中…');
  const data = await api('/api/vod/skill');
  state.docs = data.docs || [];
  const tabs = $('vodDocTabs');
  tabs.innerHTML = state.docs.map((d) => `<button type="button" role="tab" class="lovod-doc-tab" data-doc-id="${esc(d.id)}" aria-selected="false" data-ui-icon="file-text">${esc(d.title)}</button>`).join('');
  tabs.querySelectorAll('[data-doc-id]').forEach((b) => b.addEventListener('click', () => selectDoc(b.dataset.docId)));
  selectDoc(state.docs.some((d) => d.id === state.docId) ? state.docId : (state.docs[0]?.id || 'skill'));
  setDot('vodMethodDot', 'on');
  $('vodMethodState').textContent = `已内嵌 ${state.docs.length} 份方法文档`;
  return state.docs;
}
function selectDoc(id) {
  if (!state.docs) return;
  const d = state.docs.find((x) => x.id === id) || state.docs[0]; if (!d) return;
  state.docId = d.id;
  document.querySelectorAll('.lovod-doc-tab').forEach((b) => { const on = b.dataset.docId === d.id; b.classList.toggle('is-active', on); b.setAttribute('aria-selected', String(on)); });
  $('vodDocTitle').textContent = d.title || d.id;
  $('vodDocKicker').textContent = String(d.id || '').toUpperCase();
  $('vodDocTag').textContent = d.error ? '读取失败' : '原文 · 只读';
  $('vodDocText').textContent = d.error || d.text || '（空）';
  if (state.tab === 'method') $('vodDocText').scrollTop = 0;
}

/* ---------------- upload ---------------- */
function uploadChosen(ev) {
  const file = (ev.target.files || [])[0]; if (!file) return;
  $('vodFile').value = '';
  if (state.busy.upload) { toast('上一条视频还在写入，请稍等。', true); return; }
  if (file.size > 4e9) { setStatus('vodUploadStatus', '文件超过 4 GB 上限；请切成更短的 VOD。', 'error'); return; }
  if (!/\.(mp4|mkv|mov|webm|flv|avi|m4v|ts)$/i.test(file.name)) { setStatus('vodUploadStatus', '仅支持 mp4 / mkv / mov / webm / flv / avi / m4v / ts。', 'error'); return; }
  state.busy.upload = true;
  const xhr = new XMLHttpRequest();
  xhr.open('POST', `/api/vod/upload?name=${encodeURIComponent(file.name)}`);
  xhr.setRequestHeader('x-live-coach', '1');
  xhr.upload.onprogress = (e) => {
    if (!e.lengthComputable) return;
    setStatus('vodUploadStatus', `正在写入本机：${file.name} · ${Math.round(e.loaded / e.total * 100)}%（${fmtSize(e.loaded)} / ${fmtSize(e.total)}）`, 'busy');
  };
  xhr.onerror = () => { state.busy.upload = false; setStatus('vodUploadStatus', '上传写入失败；本机服务未响应。', 'error'); };
  xhr.onload = async () => {
    let data = null; try { data = JSON.parse(xhr.responseText); } catch { /* noop */ }
    state.busy.upload = false;
    if (xhr.status !== 200 || !data || data.ok === false) { setStatus('vodUploadStatus', (data && data.message) || `写入失败（${xhr.status}）`, 'error'); return; }
    try {
      await loadBootstrap();
      state.selectedVideo = data.name;
      renderVideos();
      setStatus('vodUploadStatus', `已加入本机视频：${data.name}（${fmtSize(data.sizeBytes)}）。现在可以抽总览或关键帧。`, 'ok');
      toast('视频已在本机就绪。');
    } catch (err) { setStatus('vodUploadStatus', err.message, 'error'); }
  };
  setStatus('vodUploadStatus', `开始写入本机：${file.name}（${fmtSize(file.size)}）…`, 'busy');
  xhr.send(file);
}

/* ---------------- frames jobs ---------------- */
async function pollJob(jobId, statusId) {
  let last = null;
  for (let i = 0; i < 1800; i++) {
    if (i > 0) await sleep(1000);
    let r;
    try { r = await api(`/api/vod/job?id=${encodeURIComponent(jobId)}`); }
    catch (err) { if (/找不到/.test(err.message)) throw new Error('取帧任务已不在内存中；本机服务可能刚重启过。'); throw err; }
    last = r.job;
    if (last.status === 'error') throw new Error(last.error || '取帧失败。');
    if (last.status === 'done') return last;
    if (i === 0 || i % 5 === 0) setStatus(statusId, `正在读取画面与切帧…（${i + 1}s）`, 'busy');
  }
  throw new Error('取帧任务超过等待时间。大视频可能仍在后台处理，稍后重新生成即可。');
}

function renderOverviewResult(job) {
  const sheets = job.sheets || [];
  const parts = [];
  parts.push(`<div class="lovod-artifacts-head"><span>总览完成：${Number(job.frameCount) || 0} 帧 · ${sheets.length} 张联系表</span><span>视频：${esc(job.video)}</span></div>`);
  if (!sheets.length) parts.push('<div class="lovod-empty">没有生成联系表；可能视频太短，或区间内没有可读帧。</div>');
  else parts.push(`<div class="lovod-sheets">${sheets.map((s, i) => `<figure class="lovod-sheet"><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer"><img loading="lazy" src="${esc(s.url)}" alt="总览联系表 ${i + 1}：${esc(s.name)}"></a><figcaption>联系表 ${i + 1} · ${esc(s.name)}</figcaption></figure>`).join('')}</div>`);
  parts.push('<p class="lovod-fine">每格左上角标着画面时间。先记下有可疑对局/团战的画面时间，再用下方「关键帧」输入游戏时钟锚点精确定位；不要用总览联系表单独下结论。</p>');
  $('ovResult').innerHTML = parts.join('');
}

function renderMomentsResult(job) {
  const moments = job.moments || [];
  const anchor = job.anchorMs;
  const head = anchor ? `锚点：源时间 ${clockMs(anchor.source)} ↔ 游戏时钟 ${clockMs(anchor.game)}` : '';
  const parts = [`<div class="lovod-artifacts-head"><span>关键帧完成：${moments.length} 张${head ? ' · ' + esc(head) : ''}</span><span>视频：${esc(job.video)}</span></div>`];
  if (!moments.length) parts.push('<div class="lovod-empty">没有截到关键帧；检查锚点、游戏时间，以及文件是否覆盖该时间段。</div>');
  else parts.push(`<div class="lovod-moments">${moments.map((m) => `<figure class="lovod-moment"><a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer"><img loading="lazy" src="${esc(m.url)}" alt="游戏时间 ${esc(clockMs(m.requested_game_ms))} 的关键帧"></a><figcaption><b>游戏时间 ${esc(clockMs(m.requested_game_ms))}</b><span>源时间 ${esc(clockMs(m.source_ms))} · ${esc(m.file)}</span></figcaption></figure>`).join('')}</div>`);
  parts.push('<p class="lovod-fine">等号只对连续 1× 录像成立；如果有暂停、快进或剪辑，请回到原项目建议的“总览→关键帧”重定位。截图只证明这一格画面，不证明之前发生过什么。</p>');
  $('momResult').innerHTML = parts.join('');
}

async function runOverview() {
  if (state.busy.overview) return;
  const video = state.selectedVideo;
  if (!video) { setStatus('ovStatus', '先在「本机视频」里选择或上传一段录像。', 'error'); return; }
  const every = Number($('ovEvery').value);
  if (!Number.isFinite(every) || every < 5 || every > 3600) { setStatus('ovStatus', '采样间隔需在 5–3600 秒之间。', 'error'); return; }
  const sText = $('ovStart').value.trim(); const eText = $('ovEnd').value.trim();
  let startSec = null; let endSec = null;
  if (sText) { startSec = parseClock(sText); if (startSec == null) { setStatus('ovStatus', '源时间起点请填 00:00 或 123 这样的时间。', 'error'); return; } }
  if (eText) { endSec = parseClock(eText); if (endSec == null) { setStatus('ovStatus', '源时间终点请填 00:00 或 123 这样的时间。', 'error'); return; } }
  if ((startSec == null) !== (endSec == null)) { setStatus('ovStatus', '起点和终点要么都填，要么都留空。', 'error'); return; }
  if (startSec != null && !(startSec < endSec)) { setStatus('ovStatus', '源时间终点必须晚于起点。', 'error'); return; }
  state.busy.overview = true; $('ovRun').disabled = true;
  setStatus('ovStatus', '已开始：正在读取视频信息…', 'busy');
  try {
    const payload = { video, mode: 'overview', everySec: Math.round(every), startSec, endSec };
    const started = await api('/api/vod/frames', { method: 'POST', body: payload });
    const job = await pollJob(started.jobId, 'ovStatus');
    setStatus('ovStatus', `完成 · ${job.frameCount} 帧 / ${(job.sheets || []).length} 张联系表`, 'ok');
    renderOverviewResult(job);
  } catch (err) { setStatus('ovStatus', err.message, 'error'); toast(err.message, true); $('ovResult').innerHTML = ''; }
  finally { state.busy.overview = false; $('ovRun').disabled = false; }
}

async function runMoments() {
  if (state.busy.moments) return;
  const video = state.selectedVideo;
  if (!video) { setStatus('momStatus', '先在「本机视频」里选择或上传一段录像。', 'error'); return; }
  const as = parseClock($('momSource').value); const ag = parseClock($('momGame').value);
  if (as == null || ag == null) { setStatus('momStatus', '源时间锚点与游戏时钟锚点都要填，例如 04:00 与 03:00。', 'error'); return; }
  const raw = $('momTimes').value.trim().replace(/[，、;；]/g, ',');
  const parts = raw.split(/[\s,]+/).filter(Boolean);
  if (!parts.length) { setStatus('momStatus', '至少填一个想截的游戏时间，例如 04:17, 12:06。', 'error'); return; }
  if (parts.length > 24) { setStatus('momStatus', '一次最多 24 个关键帧时间。', 'error'); return; }
  const times = []; for (const p of parts) { const v = parseClock(p); if (v == null) { setStatus('momStatus', `看不清这个游戏时间：${p}。请用 mm:ss 或 hh:mm:ss。`, 'error'); return; } times.push(v); }
  state.busy.moments = true; $('momRun').disabled = true;
  setStatus('momStatus', '已开始：正在定位并截图…', 'busy');
  try {
    const payload = { video, mode: 'moments', anchorSourceSec: as, anchorGameSec: ag, timesSec: times };
    const started = await api('/api/vod/frames', { method: 'POST', body: payload });
    const job = await pollJob(started.jobId, 'momStatus');
    setStatus('momStatus', `完成 · ${(job.moments || []).length} 张关键帧`, 'ok');
    renderMomentsResult(job);
  } catch (err) { setStatus('momStatus', err.message, 'error'); toast(err.message, true); $('momResult').innerHTML = ''; }
  finally { state.busy.moments = false; $('momRun').disabled = false; }
}

/* ---------------- records editor ---------------- */
function newTemplate() {
  const d = new Date();
  const stamp = d.toISOString().slice(0, 10).replace(/-/g, '');
  return {
    match_id: `local-${stamp}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`,
    match_number: null,
    match_type: 'ranked',
    role: 'jungle',
    champion: '阿木木',
    opponent_jungler: null,
    game_started_at_estimated: null,
    game_duration_seconds_estimated: null,
    outcome: 'unknown',
    outcome_evidence: '',
    cs15: null,
    cs20: null,
    deaths15: null,
    early_ganks: { coverage: 'unknown', events: [] },
  };
}
function newRecord() {
  state.currentRecordId = null;
  state.editorDirty = false;
  $('vodEditorTitle').textContent = '新建记录';
  $('vodEditorTag').textContent = '新记录 · 未保存';
  $('vodRecordText').value = JSON.stringify(newTemplate(), null, 2) + '\n';
  setStatus('vodRecordStatus', '填好后点「保存并校验」。match_number 建议按你的记录顺序填正整数。', '');
  renderRecords();
  $('vodRecordText').focus();
}
function selectRecord(id, { keepDirty = false } = {}) {
  const rec = ((state.bootstrap && state.bootstrap.records) || []).find((r) => r.id === id); if (!rec) return;
  if (state.editorDirty && !keepDirty && !window.confirm('当前记录有未保存的修改，确认切换吗？')) return;
  state.currentRecordId = id;
  state.editorDirty = false;
  $('vodEditorTitle').textContent = rec.match ? `编辑 #${rec.match.match_number ?? '?'} · ${rec.match.champion || rec.id}` : `修复 ${rec.id}`;
  $('vodEditorTag').textContent = rec.sample ? '示例记录 · 可改' : '本机记录';
  $('vodRecordText').value = rec.error ? '' : JSON.stringify(rec.match, null, 2) + '\n';
  $('vodRecordText').disabled = Boolean(rec.error);
  setStatus('vodRecordStatus', rec.error ? rec.error : '已载入。改动后点「保存并校验」。', rec.error ? 'error' : '');
  renderRecords();
  $('vodDeleteRecordBtn').disabled = false;
}

async function saveRecord() {
  if (state.busy.save) return;
  let parsed;
  try { parsed = JSON.parse($('vodRecordText').value); }
  catch (err) { setStatus('vodRecordStatus', `不是合法 JSON：${err.message}`, 'error'); toast('JSON 解析失败，记录未保存。', true); return; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { setStatus('vodRecordStatus', '记录需要是一份 match.json 对象（以 { 开始）。', 'error'); return; }
  state.busy.save = true; $('vodSaveRecordBtn').disabled = true;
  setStatus('vodRecordStatus', '正在本机运行 summarize 校验并保存…', 'busy');
  try {
    const data = await api('/api/vod/record', { method: 'POST', body: { id: state.currentRecordId || undefined, text: $('vodRecordText').value } });
    state.currentRecordId = data.id;
    state.editorDirty = false;
    state.summary = data.summary || null;
    await loadBootstrap();
    $('vodEditorTitle').textContent = `编辑 ${parsed.champion || ''}${parsed.match_number ? ' #' + parsed.match_number : ''}`;
    $('vodEditorTag').textContent = '已保存';
    $('vodRecordText').value = JSON.stringify(parsed, null, 2) + '\n';
    $('vodRecordText').disabled = false;
    setStatus('vodRecordStatus', `已保存并通过 summarize 校验 · ${parsed.match_id || data.id}`, 'ok');
    toast('记录已保存并通过校验。');
    if (state.summary) renderStats();
    else loadSummary(false).catch(() => {});
  } catch (err) { setStatus('vodRecordStatus', err.message, 'error'); toast('未保存：' + err.message, true); }
  finally { state.busy.save = false; $('vodSaveRecordBtn').disabled = false; }
}

async function deleteRecord() {
  if (!state.currentRecordId) { toast('没有选中的已保存记录。'); return; }
  const label = state.currentRecordId;
  if (!window.confirm(`确认删除本机记录 ${label}？这一步不可撤销。`)) return;
  try {
    const data = await api('/api/vod/record/delete', { method: 'POST', body: { id: state.currentRecordId } });
    state.currentRecordId = null; state.editorDirty = false; state.summary = data.summary || null;
    await loadBootstrap();
    toast('已删除该本机记录。');
    if (state.summary) renderStats();
  } catch (err) { setStatus('vodRecordStatus', err.message, 'error'); toast(err.message, true); }
}

/* ---------------- summary + charts ---------------- */
function countText(overall) {
  const n = overall?.n ?? 0, wins = overall?.wins ?? 0, losses = overall?.losses ?? 0, unknown = overall?.unknown ?? 0;
  if (!n) return '没有已确认胜负的样本';
  return `${wins} 胜 / ${n} 已确认${unknown ? ` · ${unknown} 未确认` : ''}`;
}
function renderStats() {
  const s = state.summary; if (!s) return;
  const counts = s.counts || {}; const ranked = s.ranked || {};
  const overall = ranked.overall || {};
  const streak = ranked.current_recorded_streak;
  const eg = ranked.early_ganks || {}; const ego = eg.overall || {};
  const cards = [
    { small: '排位记录', b: String(counts.ranked ?? 0), span: `训练赛 ${counts.scrim ?? 0} · 未分类 ${counts.unclassified ?? 0} · 重开 ${counts.remake ?? 0}` },
    { small: '已确认胜负的胜率', b: fmtPct(overall.win_rate), span: countText(overall) },
    { small: '当前已记录连续', b: streak && streak.count ? `${streak.count}${streak.outcome === 'win' ? ' 连胜' : streak.outcome === 'loss' ? ' 连败' : ''}` : '—', span: '按记录顺序，仅描述样本，不是段位预测' },
    { small: '早期主动介入成功率', b: ego.success_rate == null ? '—' : fmtPct(ego.success_rate), span: ego.attempts ? `${ego.successes ?? 0} 成功 / ${ego.success_known ?? 0} 已确认 · 共 ${ego.attempts} 次` : '样本为 0，不能下结论' },
  ];
  $('vodStatsCards').innerHTML = cards.map((c) => `<div class="lovod-stat"><small>${esc(c.small)}</small><b>${esc(c.b)}</b><span>${esc(c.span)}</span></div>`).join('');
  const seq = ranked.sequence || [];
  $('vodSequenceTag').textContent = seq.length ? `${seq.length} 局有顺序的记录` : '暂无记录';
  if (!seq.length) $('vodSequence').innerHTML = '<div class="lovod-empty">还没有排位记录可以排顺序。先在「逐局记录」写第一份。</div>';
  else {
    const rows = seq.map((x) => {
      const oc = x.outcome === 'win' ? 'is-win' : x.outcome === 'loss' ? 'is-loss' : '';
      return `<tr><td>#${esc(x.number ?? '?')}</td><td>${esc(x.champion || '—')}</td><td>${esc(ROLE[x.role] || x.role || '—')}</td><td class="${oc}">${esc(OUTCOME[x.outcome] || x.outcome || '—')}</td><td>${x.cs15 ?? '—'}</td><td>${x.cs20 ?? '—'}</td><td>${x.deaths15 ?? '—'}</td><td>${fmtPct(x.cumulative_win_rate)} <small>(${x.cumulative_n ?? 0})</small></td><td>${fmtPct(x.rolling5_win_rate)}</td></tr>`;
    }).join('');
    $('vodSequence').innerHTML = `<table class="lovod-table"><thead><tr><th>局号</th><th>英雄</th><th>位置</th><th>结果</th><th>15m 补刀</th><th>20m 补刀</th><th>15m 阵亡</th><th>累计胜率（n）</th><th>近 5 场</th></tr></thead><tbody>${rows}</tbody></table>`;
  }
  $('vodStatsState').textContent = `已更新 · 排位 ${counts.ranked ?? 0} 条 · 训练赛 ${counts.scrim ?? 0} 条`;
  setDot('vodStatsDot', 'on');
  const err = $('vodStatsError'); if (err) err.hidden = true;
}
async function loadSummary(showError = true) {
  if (state._summaryPromise) return state._summaryPromise;
  state._summaryPromise = (async () => {
    try {
      const data = await api('/api/vod/summary');
      state.summary = data.summary;
      renderStats();
      return state.summary;
    } catch (err) {
      if (showError) {
        const el = $('vodStatsError'); if (el) { el.hidden = false; el.textContent = `汇总失败：${err.message}`; }
        setStatus('vodStatsState', '汇总失败', 'error');
      }
      throw err;
    } finally { state._summaryPromise = null; }
  })();
  return state._summaryPromise;
}
async function generateCharts() {
  if (state.busy.charts) return;
  state.busy.charts = true; $('chartBtn').disabled = true;
  setStatus('chartStatus', '正在让 charts.py 生成 SVG…', 'busy');
  try {
    const data = await api('/api/vod/charts', { method: 'POST', body: { mode: $('chartMode').value, role: $('chartRole').value } });
    state.chart = data;
    await renderCharts(data);
    setStatus('chartStatus', `已生成 ${data.files.length} 个文件 · ${data.mode} / ${data.role}`, 'ok');
  } catch (err) { setStatus('chartStatus', err.message, 'error'); toast(err.message, true); $('vodCharts').innerHTML = ''; }
  finally { state.busy.charts = false; $('chartBtn').disabled = false; }
}
async function renderCharts(data) {
  const svgs = (data.files || []).filter((f) => f.kind === 'svg');
  const mds = (data.files || []).filter((f) => f.kind !== 'svg');
  const mdTexts = [];
  for (const f of mds) { try { const r = await fetch(f.url); mdTexts.push({ name: f.name, text: await r.text() }); } catch { /* ignore */ } }
  const parts = [];
  for (const f of svgs) parts.push(`<figure class="lovod-chart"><img loading="lazy" src="${esc(f.url)}" alt="${esc(f.name)}"><figcaption>${esc(f.name)}</figcaption></figure>`);
  if (!parts.length) parts.push('<div class="lovod-empty">这次没有生成 SVG；当前筛选下可能没有可画的样本（例如训练赛 0 场）。</div>');
  for (const m of mdTexts) parts.push(`<details class="lovod-chart-details"><summary>${esc(m.name)}（数据表）</summary><pre>${esc(m.text)}</pre></details>`);
  $('vodCharts').innerHTML = parts.join('');
}

/* ---------------- wiring ---------------- */
function wire() {
  document.querySelectorAll('[data-lovod-tab]').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.lovodTab)));
  $('vodPickBtn').addEventListener('click', () => $('vodFile').click());
  $('vodFile').addEventListener('change', uploadChosen);
  $('vodVideoList').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-vod-video]'); if (!b) return;
    state.selectedVideo = b.dataset.vodVideo; renderVideos();
  });
  $('ovRun').addEventListener('click', runOverview);
  $('momRun').addEventListener('click', runMoments);
  $('vodNewRecordBtn').addEventListener('click', newRecord);
  $('vodSaveRecordBtn').addEventListener('click', saveRecord);
  $('vodDeleteRecordBtn').addEventListener('click', deleteRecord);
  $('vodRecordList').addEventListener('click', (ev) => { const b = ev.target.closest('[data-record-id]'); if (b) selectRecord(b.dataset.recordId); });
  $('vodRecordText').addEventListener('input', () => { if (!state.editorDirty) { state.editorDirty = true; $('vodEditorTag').textContent = '有未保存修改'; } });
  $('chartBtn').addEventListener('click', generateCharts);
  $('vodRefreshStatsBtn').addEventListener('click', async () => {
    state.summary = null;
    try { await loadSummary(true); toast('已重新汇总当前记录。'); } catch (err) { toast(err.message, true); }
  });
  $('vodSchemaBtn').addEventListener('click', async () => {
    try { await ensureDocs(); switchTab('method'); selectDoc('records'); } catch (err) { toast(err.message, true); }
  });
}

(async function init() {
  wire();
  try { await loadBootstrap(); } catch (err) {
    setStatus('vodUploadStatus', `读取本机 VOD 数据失败：${err.message}`, 'error');
    $('vodRecordsState').textContent = '载入失败';
    $('vodFramesState').textContent = '读取失败';
    toast(err.message, true);
  }
  const hash = location.hash.slice(1);
  if (['records', 'stats', 'method'].includes(hash)) switchTab(hash);
  loadSummary(false).catch(() => {});
  ensureDocs().catch((err) => { $('vodDocText').textContent = `读取方法文档失败：${err.message}`; $('vodMethodState').textContent = '读取失败'; setDot('vodMethodDot', 'warn'); });
})();
