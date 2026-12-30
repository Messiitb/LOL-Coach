/* LOL Coach 界面：无外部依赖、无外部资源。所有用户/接口文本在插入 HTML 前转义。 */
import { createScreenCoach } from './screen.mjs';
import { COACH_AUDITION_TEXT } from './coach-voice.mjs';
import { VOICE_ENABLE_NOTICE, VOICE_BP_TEXTS, VOICE_BP_FALLBACK_TEXT } from './coach-voice-lines.mjs';
import { createFlashClient, flashTimerView } from './flash-ui-core.mjs';
import {
  buildTrackerModel, loadTrackerConfig, saveTrackerConfig, defaultTrackerConfig, trackerSpell,
  TRACKER_SPELLS, COSMIC_INSIGHT_HASTE, IONIAN_BOOTS_HASTE,
} from './flash-tracker-core.mjs';
import { canonicalSpell } from './scoreboard-ui-core.mjs';
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const iconSrc = value => { const s = String(value ?? '').trim(); if (!s) return ''; return s.startsWith('/') ? s : '/' + s.replace(/^\.\//, ''); };
const fmtClock = seconds => { const s = Math.max(0, Math.floor(Number(seconds) || 0)); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const dateTime = iso => { try { return new Date(iso).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
const safePct = value => `${Math.max(0, Math.min(100, (Number(value) || 0) * 100)).toFixed(0)}%`;

let dataset = null;
let serverState = null;
let currentView = 'live';
let toastTimer = null;
let voiceEnabled = false;
const voiceSeen = new Set();
let voiceEpoch = '';
let voicePlanLastAt = 0;
let voiceCooldownUntil = 0;
let voicePriority = 0;
let voiceHoldUntil = 0;
let pollTimer = null;
let polling = false;
let pollFailures = 0;
let liveSignature = '';
let economyHeld = false;
let bpSignature = '';
let bpFloatPage = 'rec';
let bpFloatResetScroll = false;
let bpFloatFocusPage = null;
let bpFloatRaw = false;
const BP_FLOAT_PAGES = [
  { id: 'rec', num: '01', label: '推荐BP' },
  { id: 'lanes', num: '02', label: '对位分路' },
  { id: 'history', num: '03', label: '对局看板' },
];
let homeClientSig = '';
let homeMode = 'solo';
const HOME_MODES = [
  { id: 'solo', label: '单双排' },
  { id: 'flex', label: '灵活排位' },
  { id: 'aram', label: '海克斯大乱斗' },
];
const HOME_MODE_LABELS = Object.fromEntries(HOME_MODES.map(mode => [mode.id, mode.label]));
let bpLastActive = false;
let bpAnnKey = '';
let prepSeq = 0;
let screenCoach = null;
let flashClient = null;
let flashListSig = '';
let flashTargetsSig = '';
let flashSpellsSig = '';
let flashMsgTimer = null;
const desktopBridge = (window.chrome && window.chrome.webview) ? window.chrome.webview : null;
const bpStandalone = (() => { try { return new URLSearchParams(location.search).get('bpwin') === '1'; } catch { return false; } })();
if (bpStandalone) {
  currentView = 'bp';
  document.body.classList.add('bp-standalone');
  document.documentElement.classList.add('bp-standalone');
}
const compactStandalone = bpStandalone;
let overlayEnabled = true;
const LiveSettings = window.LiveCoachSettings || null;
let shopOpen = false;
/* 桌面宿主在主窗口与浮层之间同步商店开关（shop-open:1/0）；未收到打开消息时装备推荐板块不显示。 */
if (desktopBridge && typeof desktopBridge.addEventListener === 'function') {
  desktopBridge.addEventListener('message', event => {
    const data = event && event.data;
    if (data !== 'shop-open:1' && data !== 'shop-open:0') return;
    const next = data === 'shop-open:1';
    if (next === shopOpen) return;
    shopOpen = next;
    if (serverState) { liveSignature = ''; syncLive(); }
  });
}

/** 商店键来自用户 LoL 的游戏内 evtOpenShop 设置；读不到时才回退 P。 */
function shopHotkeyLabel() {
  const label = serverState?.hotkeys?.label;
  return (typeof label === 'string' && label.trim()) ? label.trim() : 'P';
}
try { overlayEnabled = LiveSettings ? LiveSettings.getOverlayEnabled() : (localStorage.getItem('live-coach-overlay-v1') !== 'off'); } catch { overlayEnabled = true; }
let overlayWanted = null;

/* 局内透明悬浮层：只由桌面宿主显示，内容仍由 /api/state 提供；浏览器里不启用。 */
function overlayShouldShow(state) {
  return Boolean(state?.snapshot) && (state.status === 'connected' || (state.mode === 'demo' && state.status === 'demo'));
}
function syncOverlay(state) {
  if (!desktopBridge || typeof desktopBridge.postMessage !== 'function') return;
  const want = Boolean(overlayEnabled && overlayShouldShow(state));
  if (want === overlayWanted) return;
  overlayWanted = want;
  try { desktopBridge.postMessage(want ? 'overlay-show' : 'overlay-hide'); }
  catch { overlayWanted = null; }
}
function updateOverlayToggleButton() {
  const btn = $('overlayToggleBtn'); if (!btn) return;
  btn.textContent = `局内悬浮 ${overlayEnabled ? '开' : '关'}`;
  btn.setAttribute('aria-pressed', overlayEnabled ? 'true' : 'false');
  btn.title = overlayEnabled ? '游戏画面内的透明悬浮层已开启；点击临时关闭' : '点击恢复游戏画面内的透明悬浮层';
}
function toggleOverlay() {
  overlayEnabled = !overlayEnabled;
  if (LiveSettings) LiveSettings.setOverlayEnabled(overlayEnabled);
  else { try { localStorage.setItem('live-coach-overlay-v1', overlayEnabled ? 'on' : 'off'); } catch { /* noop */ } }
  overlayWanted = null;
  syncOverlay(serverState);
  updateOverlayToggleButton();
  toast(overlayEnabled ? '局内悬浮已开启：所有局内 HUD 都在游戏画面上的一张透明浮层里。' : '整张局内浮层已关闭；不会再出现置顶小窗或商店窗。');
}
function toggleShopPreview() {
  if (!desktopBridge || typeof desktopBridge.postMessage !== 'function') { toast('商店推荐浮层只由桌面版提供。'); return; }
  const key = shopHotkeyLabel();
  if (serverState?.mode !== 'demo' || serverState?.status !== 'demo') { toast(`真实对局中，按 ${key} 打开游戏商店时才显示装备推荐。`); return; }
  if (!overlayEnabled) { toast('请先开启局内悬浮，再预览商店推荐。'); return; }
  try { desktopBridge.postMessage('toggle-shop'); toast('已切换右上角商店推荐预览；真实对局中只在打开游戏商店时显示。'); }
  catch { toast('暂时无法切换商店推荐浮层，请再试一次。'); }
}

function toast(message) {
  const el = $('toast'); el.textContent = message; el.classList.add('is-show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('is-show'), 3200);
}

/* BP 独立窗：桌面版由主窗通知打开/关闭；浏览器版用弹窗作为降级。 */
function openBpWindow() {
  if (compactStandalone) return;
  if (desktopBridge && typeof desktopBridge.postMessage === 'function') {
    try { desktopBridge.postMessage('bp-window-show'); return; }
    catch { toast('BP 独立窗口没有打开，请再试一次。'); return; }
  }
  try {
    const popup = window.open('/?bpwin=1', 'live-coach-bp', 'popup=yes,width=280,height=720');
    if (!popup) { toast('浏览器拦下了 BP 独立窗口；请允许弹窗后再点，或在桌面版使用。'); return; }
  } catch { toast('BP 独立窗口没有打开，请再试一次。'); }
}
function closeBpStandalone() {
  if (desktopBridge && typeof desktopBridge.postMessage === 'function') {
    try { desktopBridge.postMessage('bp-window-close'); return; } catch { /* 继续尝试浏览器关闭 */ }
  }
  try { window.close(); } catch { /* 继续回主窗口 */ }
  setTimeout(() => { try { window.location.href = '/'; } catch { /* noop */ } }, 120);
}
/* ---------- 视图切换 ---------- */
function shellViewUrl(path) {
  try {
    const url = new URL(path, location.origin);
    /* 预览壳参数随视图切换保留，避免顶栏在验收时失去三色点留位。 */
    if (new URLSearchParams(location.search).has('chromePreview')) url.searchParams.set('chromePreview', '1');
    return url.pathname + url.search;
  } catch {
    return path;
  }
}
function setView(name) {
  if (compactStandalone && name !== 'bp') return;
  const allowed = compactStandalone ? ['bp'] : ['live'];
  if (!allowed.includes(name)) return;
  currentView = name;
  if (name !== 'live') setEconomyOverlay(false);
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('is-active', t.dataset.view === name));
  document.querySelectorAll('[data-view-panel]').forEach(panel => { panel.hidden = panel.dataset.viewPanel !== name; });
  const note = $('navNote');
  if (note) note.textContent = name === 'bp' ? 'BP → 对局 → 复盘 · 自动衔接' : '只读本机 · 无需登录';
  const foot = document.querySelector('.site-foot');
  if (foot) foot.hidden = compactStandalone || name === 'live';
  if (name === 'live' || name === 'bp') window.scrollTo({ top: 0, behavior: 'auto' });
  if (name === 'bp') { bpSignature = ''; syncBp(); }
}
document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', async () => {
  const view = tab.dataset.view;
  if (view === 'live' && serverState?.mode === 'demo' && serverState?.status === 'demo-ended') {
    try { await post('/api/mode', { mode: 'auto' }); } catch (e) { toast(e.message); }
  }
  setView(view);
  if (!compactStandalone && view === 'live') {
    try { history.replaceState(null, '', shellViewUrl('/?view=live')); } catch { /* 忽略同源 URL 更新失败 */ }
  }
  if (view === 'live') syncLive();
}));
$('brandHome').addEventListener('click', event => {
  event.preventDefault(); setView('live');
  if (!compactStandalone) { try { history.replaceState(null, '', shellViewUrl('/?view=live')); } catch { /* noop */ } }
});
$('idlePrepBtn')?.addEventListener('click', () => setView('prep'));
$('howPrep')?.addEventListener('click', () => setView('prep'));
$('howBp')?.addEventListener('click', () => setView('bp'));
document.addEventListener('click', event => {
  const target = event.target && event.target.closest ? event.target.closest('#bpWindowBtn') : null;
  if (!target) return;
  event.preventDefault();
  openBpWindow();
});

/* ---------- 语音设置：本机离线语音包（预合成 WAV）管理、试听与高优先级播报 ---------- */
let voiceLabTimer = null;
let voicePlaybackSeq = 0;
let voxAudio = null;
let voxAudioUrl = '';
let lastVoiceKey = '';
let voiceLabDeletePending = '';
let voiceBusy = false;
let voiceImporting = false;
let voiceLinesOpen = new Set();
let voiceLineDeletePending = '';
let voiceLineImporting = false;
const voiceLineImportTarget = { mode: '', voiceId: '', lineId: '', text: '' };

function voxInfo() { return serverState?.voice || null; }
function voxAvailable() { return Boolean(voxInfo()?.available); }
function voxStateName() { return voxInfo()?.state || 'unavailable'; }
function voxVoices() { const raw = voxInfo()?.voices; return Array.isArray(raw) ? raw : []; }
function activeVoice() {
  const info = voxInfo();
  if (!info?.available) return null;
  const voices = voxVoices();
  return voices.find(v => v.active) || voices.find(v => v.id === info.id) || null;
}
function voiceShortLabel(voice) {
  if (!voice) return '未启用';
  return voice.builtin ? `${voice.shortName || '御姐教练'}声线` : (voice.name || '导入语音');
}
function voiceKeyOf(vox) {
  if (!vox) return '';
  const voices = Array.isArray(vox.voices) ? vox.voices : [];
  return [vox.available, vox.state, vox.activeId || '', vox.primaryId || '', vox.id || '', ...voices.map(v => `${v.id}:${v.enabled ? 1 : 0}:${v.ready ? 1 : 0}:${v.primary ? 1 : 0}:${v.active ? 1 : 0}:${v.lineCount || 0}:${v.enabledLineCount ?? ''}:${v.disabledLineCount ?? ''}`)].join('|');
}
function updateVoiceUi() {
  const toggle = $('voiceToggle'); if (!toggle) return;
  const supported = voxAvailable();
  const info = voxInfo();
  const active = activeVoice();
  toggle.disabled = !supported;
  toggle.setAttribute('aria-pressed', String(supported && voiceEnabled));
  $('voiceState').textContent = !supported ? '不可用' : (voiceEnabled ? '开' : '关');
  const nameEl = $('voiceToggleName'); if (nameEl) nameEl.textContent = voiceShortLabel(active);
  const chip = $('voiceNameChip');
  if (chip) {
    chip.textContent = active ? (active.builtin ? '御姐教练' : (active.shortName || active.name || '当前语音')) : '未启用';
    chip.title = active
      ? `当前语音：${active.name}（本机离线语音包，预合成 WAV，不联网）；不是真人录音或英雄原声`
      : (info?.message || '当前没有可用的语音包，可在「语音设置」里启用或导入');
  }
  const suffix = '只播报高优先级提醒（血线、升级、报点、资源刷新、复活和双招计时、敌方新装备）。';
  toggle.title = supported
    ? `当前语音：${active?.name || '本机离线语音包'} · 本机离线语音包（${voiceStateLabel()}）。${suffix}`
    : (info?.message || '本机离线语音包未就绪；文字提醒仍可使用。');
}
function voiceStateLabel() {
  return { ready: '已就绪', unavailable: '未就绪', error: '不可用' }[voxStateName()] || '未就绪';
}
function voiceMetaText(v) {
  const parts = [];
  if (v.ready) {
    parts.push(`${Number(v.lineCount || 0)} 句`);
    parts.push(`${(Number(v.totalBytes || 0) / 1048576).toFixed(1)} MB`);
    const sec = Math.round(Number(v.totalDurationSec || 0));
    if (sec > 0) parts.push(`${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`);
  }
  parts.push(v.source === 'builtin' ? '内置' : '导入');
  if (v.importedAt) parts.push(`导入于 ${dateTime(v.importedAt)}`);
  return parts.join(' · ');
}
function voiceBadgeHtml(v) {
  if (v.active) return '<span class="voice-badge is-active">当前使用</span>';
  if (v.enabled && v.ready && Number(v.enabledLineCount) === 0) return '<span class="voice-badge is-off">句子全停用</span>';
  if (v.enabled && v.ready) return '<span class="voice-badge is-on">已启用</span>';
  if (!v.enabled) return '<span class="voice-badge is-off">已停用</span>';
  return '<span class="voice-badge is-error">不可用</span>';
}
function renderVoiceLab() {
  const list = $('voiceLabList'); if (!list) return;
  const voices = voxVoices();
  if (!voices.length) {
    list.innerHTML = `<p class="voice-lab-empty">${esc(voxInfo()?.error || '还没有可用的语音包。点击上方「导入语音包」添加一条语音。')}</p>`;
  } else {
    list.innerHTML = voices.map((v, i) => {
      const pending = voiceLabDeletePending === v.id;
      const canListen = v.ready && Boolean(v.sampleText);
      const actions = [];
      actions.push(`<button type="button" class="btn ghost" data-voice-audition="${esc(v.id)}" data-ui-icon="play"${canListen ? '' : ' disabled'}>试听</button>`);
      actions.push(`<button type="button" class="btn ghost" data-voice-toggle="${esc(v.id)}" data-next="${v.enabled ? '0' : '1'}" data-ui-icon="power">${v.enabled ? '停用' : '启用'}</button>`);
      if (v.ready && (!v.enabled || !v.primary)) actions.push(`<button type="button" class="btn ghost" data-voice-primary="${esc(v.id)}" data-ui-icon="pin">设为当前</button>`);
      if (pending) {
        actions.push(`<button type="button" class="btn danger" data-voice-delete-confirm="${esc(v.id)}" data-ui-icon="check">确认删除</button>`);
        actions.push(`<button type="button" class="btn ghost" data-voice-cancel-delete data-ui-icon="close">取消</button>`);
      } else {
        actions.push(`<button type="button" class="btn ghost" data-voice-delete="${esc(v.id)}" data-ui-icon="trash">删除</button>`);
      }
      const note = pending
        ? `<p class="voice-lab-warn">确定删除「${esc(v.name)}」吗？本机语音文件（${v.builtin ? '内置语音包目录 voice-pack' : 'voices/' + esc(v.id)}）会被移除且不可恢复；${v.builtin ? '之后可运行 scripts/build-voice-pack.mjs 重新生成' : '需要重新导入 .zip 才能恢复'}。</p>`
        : '';
      const lines = Array.isArray(v.lines) ? v.lines : [];
      const lineEnabled = Number.isFinite(Number(v.enabledLineCount)) ? Number(v.enabledLineCount) : lines.filter(l => l.enabled).length;
      const lineDisabled = Math.max(0, lines.length - lineEnabled);
      let stateText = '';
      if (v.ready) {
        if (!v.enabled) stateText = '已停用：不会参与自动播报，仍可试听或重新启用。';
        else if (lines.length > 0 && lineEnabled === 0) stateText = '已启用，但所有句子都已停用：自动播报会跳过这条语音；展开「逐句管理」启用至少一句。';
        else if (lineDisabled > 0) stateText = `${v.active ? '正在用于语音播报' : '已启用，当前语音缺句时会自动回退使用它'}；共 ${lines.length} 句，其中 ${lineDisabled} 句已单独停用（自动播报会跳过）。`;
        else stateText = v.active ? '正在用于语音播报；停用或切换其他语音后不再参与播报。' : '已启用，当前语音缺句时会自动回退使用它。';
      }
      const summary = v.ready ? stateText : (v.error || '语音包不可用。');
      const origin = v.builtin ? (v.summary || '') : `来源：导入语音包${v.importedAt ? '（' + dateTime(v.importedAt) + '）' : ''}`;
      const open = v.ready && voiceLinesOpen.has(v.id);
      const linesToggle = v.ready ? `<button type="button" class="voice-lines-toggle" data-voice-lines-toggle="${esc(v.id)}" aria-expanded="${open}"><span>逐句管理</span><small>${lineEnabled}/${lines.length} 句启用${lineDisabled ? ` · ${lineDisabled} 句停用` : ''}</small><i data-ui-icon="chevron-down" aria-hidden="true"></i></button>` : '';
      const linesHtml = open ? `<div class="voice-lines" data-voice-lines="${esc(v.id)}">
        <p class="voice-lines-hint">每句话都可以单独启用或停用、试听、替换音频（「导入音频」）或删除；导入的音频为 24kHz 单声道 16-bit WAV，其它常见格式会尝试自动转换（最长 60 秒）。</p>
        <ol class="voice-line-list">${lines.map(l => {
          const pendingLine = voiceLineDeletePending === `${v.id}:${l.id}`;
          const off = !l.enabled;
          return `<li class="voice-line${off ? ' is-off' : ''}" data-voice-line="${esc(l.id)}">
            <span class="voice-line-idx">${String(l.index ?? 0).padStart(2, '0')}</span>
            <span class="voice-line-text" title="${esc(l.text)}">${esc(l.text)}</span>
            <span class="voice-line-state">${off ? '已停用' : '启用中'}</span>
            <span class="voice-line-actions">
              <button type="button" class="btn ghost" data-voice-line-audition="${esc(l.id)}" data-voice-id="${esc(v.id)}" data-text="${esc(l.text)}" data-ui-icon="play" title="试听这句话">试听</button>
              <button type="button" class="btn ghost" data-voice-line-toggle="${esc(l.id)}" data-voice-id="${esc(v.id)}" data-next="${off ? '1' : '0'}" data-ui-icon="power">${off ? '启用' : '停用'}</button>
              <button type="button" class="btn ghost" data-voice-line-import="${esc(l.id)}" data-voice-id="${esc(v.id)}" data-ui-icon="upload" title="选择这句话对应的音频文件并替换当前音频">导入音频</button>
              ${pendingLine
                ? `<button type="button" class="btn danger" data-voice-line-delete-confirm="${esc(l.id)}" data-voice-id="${esc(v.id)}" data-ui-icon="check">确认删除</button><button type="button" class="btn ghost" data-voice-line-cancel-delete data-ui-icon="close">取消</button>`
                : `<button type="button" class="btn ghost" data-voice-line-delete="${esc(l.id)}" data-voice-id="${esc(v.id)}" data-ui-icon="trash">删除</button>`}
            </span>
            ${pendingLine ? `<p class="voice-lab-warn voice-line-warn">确定删除这句话吗？「${esc(l.text)}」的音频文件会从本机语音包中移除且不可恢复${lines.length <= 1 ? '；这是最后一句，不能删除' : ''}。</p>` : ''}
          </li>`;
        }).join('')}</ol>
        <div class="voice-line-add">
          <input type="text" class="voice-line-add-text" data-voice-line-new-text="${esc(v.id)}" maxlength="400" autocomplete="off" placeholder="输入新句子的文本（最多 400 字，要和音频里读的内容一致）">
          <button type="button" class="btn ghost" data-voice-line-add="${esc(v.id)}" data-ui-icon="plus">导入新句子音频</button>
        </div>
      </div>` : '';
      return `<article class="voice-lab-card${v.active ? ' is-picked' : ''}${v.ready ? '' : ' is-broken'}" data-voice-card="${esc(v.id)}">
        <div class="voice-lab-card-top"><div class="voice-lab-name"><span class="voice-lab-num">${String(i + 1).padStart(2, '0')}</span><h4>${esc(v.name)}</h4>${v.enabled ? '' : '<span class="voice-lab-tone">已停用</span>'}</div>${voiceBadgeHtml(v)}</div>
        <p class="voice-lab-desc">${esc(summary)}</p>
        <p class="voice-lab-card-note">${esc(origin)}</p>
        ${note}
        ${linesToggle}
        ${linesHtml}
        <div class="voice-lab-card-foot"><span class="voice-lab-meta">${esc(voiceMetaText(v))}</span><span class="voice-lab-actions">${actions.join('')}</span></div>
      </article>`;
    }).join('');
  }
  const active = voices.find(v => v.active) || null;
  const playAll = $('voiceLabPlayAll');
  if (playAll) {
    playAll.disabled = !active || !active.ready || !active.sampleText || voiceBusy;
    playAll.textContent = active && !active.builtin ? `▶ 试听「${active.name}」` : '▶ 试听当前语音';
  }
  const importBtn = $('voiceImportBtn');
  if (importBtn) { importBtn.disabled = voiceImporting; importBtn.textContent = voiceImporting ? '正在导入…' : '＋ 导入语音包（.zip）'; }
  const foot = $('voiceLabFoot');
  if (foot) {
    const enabled = voices.filter(v => v.enabled && v.ready).length;
    let text;
    if (!voices.length) text = `${voxInfo()?.error || '本机还没有可用的离线语音包。'}可点击「导入语音包」添加一条新语音（.zip）。文字提醒照常工作。`;
    else if (!active) text = `当前没有可用的语音：${voxInfo()?.error || '请启用或导入一条语音包。'}文字提醒照常工作。`;
    else text = `当前使用：${active.name}（${active.lineCount} 句预合成音频，已启用 ${enabled}/${voices.length} 条）。全部在本机播放，不联网、不上传文本、不需要额外的语音合成服务；语音是克隆或导入的教练声线，不是真人录音或英雄原声。展开任意语音的「逐句管理」，可以单独启用/停用、试听、替换或删除每一句话。删除会把语音文件从本机移除，请确认后再操作。`;
    foot.textContent = text;
  }
}
function applyVoiceState(data) {
  if (!data) return;
  const voice = data.voice || null;
  if (voice && serverState) serverState.voice = voice;
  lastVoiceKey = voiceKeyOf(serverState?.voice);
  updateVoiceUi();
  if (!$('voiceLabBackdrop')?.hidden) renderVoiceLab();
}
async function refreshVoices() {
  const response = await fetch('/api/voices', { cache: 'no-store' });
  const data = await response.json().catch(() => null);
  if (response.ok && data?.ok) applyVoiceState(data);
}
function clearVoicePlayback() {
  voicePlaybackSeq += 1;
  stopVoicePlayback();
  if (voiceLabTimer) { clearTimeout(voiceLabTimer); voiceLabTimer = null; }
  const now = $('voiceLabNow'); if (now) now.textContent = '';
  voiceCooldownUntil = 0; voicePriority = 0;
}
function openVoiceLab() {
  const backdrop = $('voiceLabBackdrop'); if (!backdrop) return;
  voiceLabDeletePending = '';
  voiceLineDeletePending = '';
  renderVoiceLab();
  backdrop.hidden = false;
  document.body.classList.add('voice-lab-open');
  const close = $('voiceLabClose'); if (close) { try { close.focus({ preventScroll: true }); } catch { /* noop */ } }
  refreshVoices().catch(() => {});
}
function closeVoiceLab(cancel = true) {
  const backdrop = $('voiceLabBackdrop'); if (!backdrop || backdrop.hidden) return;
  if (cancel) { voicePlaybackSeq += 1; stopVoicePlayback(); }
  if (voiceLabTimer) { clearTimeout(voiceLabTimer); voiceLabTimer = null; }
  voiceLabDeletePending = '';
  voiceLineDeletePending = '';
  backdrop.hidden = true;
  document.body.classList.remove('voice-lab-open');
  const now = $('voiceLabNow'); if (now) now.textContent = '';
}
function setVoiceLabNow(text, holdMs = 12000) {
  const now = $('voiceLabNow'); if (now) now.textContent = text;
  if (voiceLabTimer) clearTimeout(voiceLabTimer);
  voiceLabTimer = null;
  if (text && holdMs > 0) voiceLabTimer = setTimeout(() => { const el = $('voiceLabNow'); if (el) el.textContent = ''; voiceLabTimer = null; }, holdMs);
}
function stopVoxAudio() {
  if (voxAudio) { try { voxAudio.onended = null; voxAudio.onerror = null; voxAudio.pause(); } catch { /* noop */ } voxAudio = null; }
  if (voxAudioUrl) { try { URL.revokeObjectURL(voxAudioUrl); } catch { /* noop */ } voxAudioUrl = ''; }
}
function stopVoicePlayback() { stopVoxAudio(); }
async function fetchVoiceAudio(text, voiceId = '') {
  const payload = { text };
  if (voiceId) payload.voiceId = voiceId;
  const response = await fetch('/api/voice/say', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-live-coach': '1' },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    let detail = null;
    try { detail = await response.json(); } catch { /* noop */ }
    const err = new Error(detail?.message || '离线语音包暂时不可用。');
    err.code = detail?.code || '';
    throw err;
  }
  return await response.blob();
}
function playVoxAudio(blob, seq, { waitEnd = false, onEnd = null } = {}) {
  return new Promise((resolve, reject) => {
    if (seq !== voicePlaybackSeq) { resolve(false); return; }
    stopVoxAudio();
    let url;
    try { url = URL.createObjectURL(blob); } catch (err) { reject(err); return; }
    const audio = new Audio(url);
    try { audio.volume = LiveSettings ? Math.max(0, Math.min(1, LiveSettings.getVolume() / 100)) : 1; } catch { /* noop */ }
    let ended = false;
    const cleanup = () => { if (voxAudio === audio) { voxAudio = null; voxAudioUrl = ''; } try { URL.revokeObjectURL(url); } catch { /* noop */ } };
    audio.onended = () => {
      if (ended) return;
      ended = true; cleanup();
      if (onEnd) { try { onEnd(); } catch { /* noop */ } }
      resolve(true);
    };
    audio.onerror = () => { if (ended) return; ended = true; cleanup(); reject(new Error('音频播放失败。')); };
    voxAudio = audio; voxAudioUrl = url;
    let begun;
    try { begun = audio.play(); } catch (err) { ended = true; cleanup(); reject(err); return; }
    if (begun && typeof begun.then === 'function') {
      begun.then(() => { if (!waitEnd) resolve(true); }).catch(err => { if (!ended) { ended = true; cleanup(); reject(err); } });
    } else if (!waitEnd) resolve(true);
  });
}
async function auditionCoachVoice(voiceId = '') {
  const voices = voxVoices();
  const voice = voiceId ? (voices.find(v => v.id === voiceId) || null) : (activeVoice() || voices.find(v => v.enabled && v.ready) || null);
  if (!voice || !voice.ready) {
    toast(voiceId ? '这条语音包不可用，请重新生成或导入。' : (voxInfo()?.message || '本机没有可用的离线语音包，请先导入或启用一条语音；文字提醒仍可使用。'));
    return;
  }
  const text = voice.sampleText || COACH_AUDITION_TEXT;
  const seq = ++voicePlaybackSeq;
  stopVoicePlayback();
  setVoiceLabNow(`正在试听：${voice.name}（${voice.badge || '本机离线语音包'}）`, 0);
  try {
    const blob = await fetchVoiceAudio(text, voice.id);
    if (seq !== voicePlaybackSeq) return;
    await playVoxAudio(blob, seq, {
      onEnd: () => { if (seq === voicePlaybackSeq) setVoiceLabNow(''); },
    });
  } catch (err) {
    if (seq !== voicePlaybackSeq) return;
    toast(`语音试听暂不可用：${err.message}`);
    setVoiceLabNow('离线语音包暂时不可用，请稍后再试；文字提醒照常工作。', 6000);
  }
}
async function voicePost(url, body, okMessage) {
  if (voiceBusy) return null;
  voiceBusy = true;
  renderVoiceLab();
  try {
    const data = await post(url, body);
    applyVoiceState(data);
    if (okMessage) toast(typeof okMessage === 'function' ? okMessage(data) : okMessage);
    return data;
  } catch (err) {
    toast(err.message || '语音设置操作失败。');
    setVoiceLabNow(err.message || '语音设置操作失败。', 6000);
    try { await refreshVoices(); } catch { /* noop */ }
    return null;
  } finally {
    voiceBusy = false;
    if (!$('voiceLabBackdrop')?.hidden) renderVoiceLab();
  }
}
async function importVoiceFile(file) {
  if (!file || voiceImporting) return;
  if (!/\.zip$/i.test(file.name || '')) {
    toast('请选择 .zip 格式的语音包文件。');
    setVoiceLabNow('导入失败：请选择 .zip 格式的语音包文件。', 8000);
    return;
  }
  const limit = Number(voxInfo()?.maxImportBytes) || 128 * 1024 * 1024;
  if (file.size > limit) {
    toast(`语音包太大（${(file.size / 1048576).toFixed(1)} MB），最大 ${Math.round(limit / 1048576)} MB。`);
    setVoiceLabNow('导入失败：语音包文件过大。', 8000);
    return;
  }
  voiceImporting = true;
  renderVoiceLab();
  setVoiceLabNow(`正在导入「${file.name}」…`, 0);
  try {
    const response = await fetch('/api/voices/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/zip', 'x-live-coach': '1', 'x-voice-filename': encodeURIComponent(file.name || 'voice.zip') },
      body: file,
    });
    let data = null; try { data = await response.json(); } catch { /* noop */ }
    if (!response.ok || !data?.ok) throw new Error(data?.message || '语音包导入失败。');
    clearVoicePlayback();
    applyVoiceState(data);
    setVoiceLabNow(`已导入「${data.imported?.name || file.name}」：${data.imported?.lineCount || 0} 句，已设为当前语音。`, 8000);
    toast(`已导入语音「${data.imported?.name || file.name}」。`);
  } catch (err) {
    toast(err.message || '语音包导入失败。');
    setVoiceLabNow(`导入失败：${err.message || '语音包导入失败。'}`, 10000);
  } finally {
    voiceImporting = false;
    const input = $('voiceImportInput'); if (input) { try { input.value = ''; } catch { /* noop */ } }
    if (!$('voiceLabBackdrop')?.hidden) renderVoiceLab();
  }
}
async function auditionVoiceLine(voiceId, text) {
  const voice = voxVoices().find(v => v.id === voiceId);
  if (!voice || !voice.ready || !text) {
    toast('这条语音包不可用，请重新生成或导入。');
    return;
  }
  const seq = ++voicePlaybackSeq;
  stopVoicePlayback();
  voiceLabDeletePending = '';
  setVoiceLabNow(`正在试听这句话：${text}`, 0);
  try {
    const blob = await fetchVoiceAudio(text, voiceId);
    if (seq !== voicePlaybackSeq) return;
    await playVoxAudio(blob, seq, {
      onEnd: () => { if (seq === voicePlaybackSeq) setVoiceLabNow(''); },
    });
  } catch (err) {
    if (seq !== voicePlaybackSeq) return;
    toast(`这句语音试听暂不可用：${err.message}`);
    setVoiceLabNow(`这句语音暂时无法试听：${err.message}`, 6000);
  }
}
function requestVoiceLineImport(target) {
  if (voiceLineImporting || voiceBusy) return;
  voiceLineImportTarget.mode = target.mode;
  voiceLineImportTarget.voiceId = target.voiceId;
  voiceLineImportTarget.lineId = target.lineId || '';
  voiceLineImportTarget.text = target.text || '';
  const input = $('voiceLineAudioInput');
  if (!input) { toast('当前页面不支持选择音频文件。'); return; }
  try { input.value = ''; } catch { /* noop */ }
  input.click();
}
async function importVoiceLineFile(file) {
  const target = { ...voiceLineImportTarget };
  if (!file || !target.voiceId || !target.text || voiceLineImporting) return;
  const limit = Number(voxInfo()?.maxLineImportBytes) || 32 * 1024 * 1024;
  if (file.size > limit) {
    toast(`音频文件太大（${(file.size / 1048576).toFixed(1)} MB），单句最大 ${Math.round(limit / 1048576)} MB。`);
    setVoiceLabNow('导入失败：音频文件过大。', 8000);
    return;
  }
  if (!file.size) {
    toast('这是一个空文件，请选择包含音频内容的文件。');
    setVoiceLabNow('导入失败：音频文件是空的。', 8000);
    return;
  }
  voiceLineImporting = true;
  voiceBusy = true;
  renderVoiceLab();
  setVoiceLabNow(target.mode === 'add' ? `正在导入新句子「${target.text}」的音频…` : `正在替换句子「${target.text}」的音频…`, 0);
  try {
    const response = await fetch('/api/voices/line/import', {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'x-live-coach': '1',
        'x-voice-id': target.voiceId,
        'x-voice-line-text': encodeURIComponent(target.text),
        'x-voice-line-filename': encodeURIComponent(file.name || 'line.wav'),
      },
      body: file,
    });
    let data = null; try { data = await response.json(); } catch { /* noop */ }
    if (!response.ok || !data?.ok) throw new Error(data?.message || '句子音频导入失败。');
    clearVoicePlayback();
    applyVoiceState(data);
    const imp = data.imported || {};
    const seconds = Number(imp.durationSec || 0).toFixed(1);
    setVoiceLabNow(`${imp.added ? '已新增句子' : '已替换这句话的音频'}「${imp.text || target.text}」：${seconds} 秒${imp.converted ? '（已自动转换成 24kHz 单声道 16-bit WAV）' : ''}。`, 9000);
    toast(imp.added ? '已导入新句子。' : '已替换这句话的音频。');
  } catch (err) {
    toast(err.message || '句子音频导入失败。');
    setVoiceLabNow(`导入失败：${err.message || '句子音频导入失败。'}`, 10000);
  } finally {
    voiceLineImporting = false;
    voiceBusy = false;
    voiceLineImportTarget.mode = '';
    const input = $('voiceLineAudioInput'); if (input) { try { input.value = ''; } catch { /* noop */ } }
    if (!$('voiceLabBackdrop')?.hidden) renderVoiceLab();
  }
}
async function speakVoicePack(text) {
  const seq = ++voicePlaybackSeq;
  stopVoicePlayback();
  const blob = await fetchVoiceAudio(text);
  if (seq !== voicePlaybackSeq) return false;
  await playVoxAudio(blob, seq);
  updateVoiceUi();
  return true;
}
function speak(text) {
  if (!voiceEnabled || !voxAvailable()) return;
  speakVoicePack(text).catch(err => {
    window.__liveCoachVoiceError = String(err?.message || err);
    if (err?.code === 'VOX_NOT_IN_PACK') window.__liveCoachVoiceMiss = String(text || '');
  });
}
try {
  localStorage.removeItem('live-coach-yujie-voice-v1');
  localStorage.removeItem('live-coach-voice-name-v1');
  voiceEnabled = LiveSettings ? LiveSettings.getVoiceEnabled() : (localStorage.getItem('live-coach-voice-v1') !== 'off');
} catch { voiceEnabled = true; }
updateVoiceUi();
function applyVoiceEnabledState(next, { announce = true } = {}) {
  voiceEnabled = Boolean(next);
  voiceCooldownUntil = 0; voicePriority = 0;
  if (voiceEnabled) {
    voiceSeen.clear();
    for (const cue of serverState?.voiceCues || []) if (cue?.key) voiceSeen.add(cue.key);
    voiceHoldUntil = Date.now() + 1600;
    updateVoiceUi();
    if (announce) speak(VOICE_ENABLE_NOTICE);
  } else {
    voicePlaybackSeq += 1;
    stopVoicePlayback();
    updateVoiceUi();
  }
}
$('voiceToggle')?.addEventListener('click', () => {
  if (!voxAvailable()) { toast(voxInfo()?.message || '本机没有可用的离线语音包；可在「语音设置」中启用或导入，文字提醒仍可使用'); return; }
  const next = !voiceEnabled;
  if (LiveSettings) LiveSettings.setVoiceEnabled(next);
  else { try { localStorage.setItem('live-coach-voice-v1', next ? 'on' : 'off'); } catch { /* noop */ } }
  applyVoiceEnabledState(next);
  if (voiceEnabled) {
    toast(`已开启语音提醒：${activeVoice()?.name || '本机离线语音'}。`);
  } else {
    toast('语音提醒已关闭。');
  }
});
$('voiceLabBtn')?.addEventListener('click', openVoiceLab);
$('voiceLabClose')?.addEventListener('click', () => closeVoiceLab(true));
$('voiceLabPlayAll')?.addEventListener('click', () => { auditionCoachVoice().catch(() => {}); });
$('voiceImportBtn')?.addEventListener('click', () => { if (!voiceImporting) $('voiceImportInput')?.click(); });
$('voiceImportInput')?.addEventListener('change', event => {
  const input = event.target;
  const file = input?.files && input.files[0];
  if (file) importVoiceFile(file).catch(() => {});
});
$('voiceLineAudioInput')?.addEventListener('change', event => {
  const input = event.target;
  const file = input?.files && input.files[0];
  if (file) importVoiceLineFile(file).catch(() => {});
});
$('voiceLabList')?.addEventListener('click', event => {
  const el = event.target instanceof Element ? event.target : null;
  if (!el) return;
  // 逐句管理：展开/收起、单句试听、启用/停用、替换音频（导入）、删除、添加新句子
  const linesToggle = el.closest('[data-voice-lines-toggle]');
  if (linesToggle?.dataset.voiceLinesToggle) {
    const id = linesToggle.dataset.voiceLinesToggle;
    if (voiceLinesOpen.has(id)) voiceLinesOpen.delete(id); else voiceLinesOpen.add(id);
    voiceLineDeletePending = '';
    voiceLabDeletePending = '';
    renderVoiceLab();
    return;
  }
  const lineAudition = el.closest('[data-voice-line-audition]');
  if (lineAudition?.dataset.voiceLineAudition) {
    auditionVoiceLine(lineAudition.dataset.voiceId || '', lineAudition.dataset.text || '').catch(() => {});
    return;
  }
  const lineToggle = el.closest('[data-voice-line-toggle]');
  if (lineToggle?.dataset.voiceLineToggle) {
    const voiceId = lineToggle.dataset.voiceId || '';
    const lineId = lineToggle.dataset.voiceLineToggle;
    const next = lineToggle.dataset.next === '1';
    voiceLineDeletePending = '';
    if (!next) clearVoicePlayback();
    voicePost('/api/voices/line/toggle', { voiceId, lineId, enabled: next }, next ? '已启用这句话。' : '已停用这句话：自动播报会跳过它。').catch(() => {});
    return;
  }
  const lineImport = el.closest('[data-voice-line-import]');
  if (lineImport?.dataset.voiceLineImport) {
    const voice = voxVoices().find(v => v.id === (lineImport.dataset.voiceId || ''));
    const line = (voice?.lines || []).find(l => l.id === lineImport.dataset.voiceLineImport);
    if (!voice || !line) { toast('这句话不存在，可能已被删除，请刷新。'); refreshVoices().catch(() => {}); return; }
    requestVoiceLineImport({ mode: 'replace', voiceId: voice.id, lineId: line.id, text: line.text });
    return;
  }
  const lineDelete = el.closest('[data-voice-line-delete]');
  if (lineDelete?.dataset.voiceLineDelete) {
    voiceLineDeletePending = `${lineDelete.dataset.voiceId || ''}:${lineDelete.dataset.voiceLineDelete}`;
    voiceLabDeletePending = '';
    renderVoiceLab();
    return;
  }
  const lineCancel = el.closest('[data-voice-line-cancel-delete]');
  if (lineCancel) { voiceLineDeletePending = ''; renderVoiceLab(); return; }
  const lineConfirm = el.closest('[data-voice-line-delete-confirm]');
  if (lineConfirm?.dataset.voiceLineDeleteConfirm) {
    const voiceId = lineConfirm.dataset.voiceId || '';
    const lineId = lineConfirm.dataset.voiceLineDeleteConfirm;
    voiceLineDeletePending = '';
    clearVoicePlayback();
    voicePost('/api/voices/line/delete', { voiceId, lineId }, data => `已删除句子「${data?.deleted?.text || lineId}」。`).catch(() => {});
    return;
  }
  const lineAdd = el.closest('[data-voice-line-add]');
  if (lineAdd?.dataset.voiceLineAdd) {
    const voiceId = lineAdd.dataset.voiceLineAdd;
    const card = lineAdd.closest('[data-voice-card]');
    const inputEl = card?.querySelector('[data-voice-line-new-text]');
    const text = String(inputEl?.value || '').trim();
    if (!text) { toast('请先输入新句子的文本。'); try { inputEl?.focus(); } catch { /* noop */ } return; }
    if (text.length > 400) { toast('句子文本最长 400 字。'); return; }
    requestVoiceLineImport({ mode: 'add', voiceId, text });
    return;
  }
  const audition = el.closest('[data-voice-audition]');
  if (audition?.dataset.voiceAudition) {
    voiceLabDeletePending = '';
    auditionCoachVoice(audition.dataset.voiceAudition).catch(() => {});
    return;
  }
  const toggle = el.closest('[data-voice-toggle]');
  if (toggle?.dataset.voiceToggle) {
    const id = toggle.dataset.voiceToggle;
    const next = toggle.dataset.next === '1';
    voiceLabDeletePending = '';
    if (!next) clearVoicePlayback();
    voicePost('/api/voices/toggle', { id, enabled: next }, data => next ? '已启用这条语音。' : (data?.activeId ? '已停用这条语音。' : '已停用这条语音；当前没有可用语音，自动播报会暂停。')).catch(() => {});
    return;
  }
  const primary = el.closest('[data-voice-primary]');
  if (primary?.dataset.voicePrimary) {
    voiceLabDeletePending = '';
    clearVoicePlayback();
    voicePost('/api/voices/primary', { id: primary.dataset.voicePrimary }, '已设为当前语音。').catch(() => {});
    return;
  }
  const del = el.closest('[data-voice-delete]');
  if (del?.dataset.voiceDelete) {
    voiceLabDeletePending = del.dataset.voiceDelete;
    renderVoiceLab();
    return;
  }
  const cancel = el.closest('[data-voice-cancel-delete]');
  if (cancel) { voiceLabDeletePending = ''; renderVoiceLab(); return; }
  const confirm = el.closest('[data-voice-delete-confirm]');
  if (confirm?.dataset.voiceDeleteConfirm) {
    const id = confirm.dataset.voiceDeleteConfirm;
    voiceLabDeletePending = '';
    clearVoicePlayback();
    voicePost('/api/voices/delete', { id }, data => `已删除语音「${data?.deleted?.name || id}」。`).catch(() => {});
  }
});
$('voiceLabList')?.addEventListener('keydown', event => {
  const input = event.target instanceof Element ? event.target.closest('[data-voice-line-new-text]') : null;
  if (!input || event.key !== 'Enter') return;
  event.preventDefault();
  const card = input.closest('[data-voice-card]');
  const addBtn = card?.querySelector('[data-voice-line-add]');
  if (addBtn instanceof HTMLElement) addBtn.click();
});
$('voiceLabBackdrop')?.addEventListener('click', event => { if (event.target === event.currentTarget) closeVoiceLab(true); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('voiceLabBackdrop')?.hidden) closeVoiceLab(true); });
function maybeAnnounce(state) {
  const epoch = String(state?.voiceEpoch || `${state?.mode}:${state?.status}`);
  if (epoch !== voiceEpoch) {
    voiceEpoch = epoch; voiceSeen.clear(); voicePlanLastAt = 0; voiceCooldownUntil = 0; voicePriority = 0; voiceHoldUntil = 0;
    bpAnnKey = '__pending__';
    voicePlaybackSeq += 1;
    stopVoicePlayback();
  }
  if (!voiceEnabled || !voxAvailable()) return null;
  const now = Date.now();
  // 再在前端设一道闸：服务端若发出普通行动卡，也不让非紧急内容占用语音。
  const cues = (Array.isArray(state?.voiceCues) ? state.voiceCues : []).filter(c =>
    ['plan', 'skill', 'enemy', 'objective', 'item'].includes(c?.kind) && Number(c?.priority) >= 5
    && typeof c?.text === 'string' && c.text.length > 0
    && (c.kind !== 'plan' || Number(c.priority) >= 9));
  if (now < voiceHoldUntil) { for (const cue of cues) if (cue?.key) voiceSeen.add(cue.key); return null; }
  const chosen = cues.filter(c => c?.key).map((c, i) => ({ ...c, _i: i })).sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0) || a._i - b._i)
    .find(c => !voiceSeen.has(c.key) || (c.kind === 'plan' && now - voicePlanLastAt >= Number(c.repeatAfterMs || 90000)));
  if (!chosen) return null;
  const priority = Number(chosen.priority) || 1;
  if (now < voiceCooldownUntil && priority <= voicePriority) return null;
  voiceSeen.add(chosen.key);
  if (chosen.kind === 'plan') voicePlanLastAt = now;
  voicePriority = priority;
  voiceCooldownUntil = now + Math.min(13000, Math.max(3200, String(chosen.text).length * 155));
  speak(chosen.text);
  // 闪现估算到期语音只播一次：播报后立刻让后端记下 readyAckAt，重开界面/刷新/重绘都不会再播。
  if (chosen.source === 'flash' && chosen.flashId && flashClient) flashClient.ackReady(chosen.flashId, chosen.flashRevision);
  return chosen;
}

/* ---------- 服务端通信 ---------- */
async function post(url, body) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-live-coach': '1' }, body: JSON.stringify(body) });
  let data; try { data = await response.json(); } catch { throw new Error('本机教练服务返回了无法读取的内容。'); }
  if (!response.ok || !data.ok) throw new Error(data.message || '操作没有完成，请稍后再试。');
  return data;
}
async function poll() {
  if (polling) return; polling = true;
  try {
    const response = await fetch('/api/state', { cache: 'no-store' }); if (!response.ok) throw new Error('教练服务暂时不可用');
    const next = await response.json(); pollFailures = 0;
    const previous = serverState; serverState = next;
    const voiceKey = voiceKeyOf(next.voice);
    if (voiceKey !== lastVoiceKey) {
      lastVoiceKey = voiceKey;
      updateVoiceUi();
      if (!$('voiceLabBackdrop')?.hidden && !voiceImporting && !voiceBusy) renderVoiceLab();
    }
    const chip = $('sourceChip');
    if (chip) { chip.querySelector('span').textContent = '只读 · 官方本机接口'; chip.classList.remove('is-offline'); }
    const oldKey = `${previous?.mode}:${previous?.status}`; const newKey = `${next.mode}:${next.status}`;
    // 切换会话/模式时，maybeAnnounce 会以当时的最后一条为新的语音基线。
    if (oldKey !== newKey || !previous) liveSignature = '';
    if (!compactStandalone) maybeAnnounce(next);
    renderHeader(next);
    if (!compactStandalone) renderHomeClient(next);
    const bpNow = Boolean(next.mode === 'auto' && next.bp?.active);
    const bpPrev = Boolean(previous?.mode === 'auto' && previous?.bp?.active);
    if (!compactStandalone && voiceEnabled && bpNow) {
      const bpKey = `${next.bp.phase}:${next.bp.currentActor?.type || ''}:${next.bp.currentActor?.isLocal ? 'me' : 'other'}:${next.bp.localCellId}`;
      if (bpAnnKey === '__pending__') bpAnnKey = bpKey;
      else if (bpKey !== bpAnnKey) {
        bpAnnKey = bpKey;
        if (next.bp.currentActor?.isLocal) {
          const bpLine = `英雄选择：${next.bp.coach?.nextStep || ''}`;
          speak(VOICE_BP_TEXTS.includes(bpLine) ? bpLine : VOICE_BP_FALLBACK_TEXT);
        }
      }
    }
    syncBp();
    syncLive();
    if (!compactStandalone) syncOverlay(next);
    if (!compactStandalone) screenCoach?.sync();
    if (bpNow && !bpPrev) {
      if (!compactStandalone && desktopBridge && typeof desktopBridge.postMessage === 'function') {
        try { desktopBridge.postMessage('bp-window-show'); } catch { /* 打不开侧浮窗也不打断主页 */ }
      }
    }
    else if (!bpNow && bpPrev) {
      if (bpStandalone) { closeBpStandalone(); }
      else if (desktopBridge && typeof desktopBridge.postMessage === 'function') {
        try { desktopBridge.postMessage('bp-window-close'); } catch { /* 关不掉独立窗也不影响主流程 */ }
      }
    }
    if (previous?.mode === 'demo' && next.mode === 'demo' && previous.feed?.length !== next.feed?.length) renderLive();
  } catch (pollError) {
    window.__liveCoachPollError = String(pollError?.stack || pollError);
    pollFailures += 1;
    if (pollFailures >= 2) {
      const chip = $('sourceChip');
      if (chip) { chip.classList.add('is-offline'); chip.querySelector('span').textContent = '教练服务未连接'; }
    }
  } finally { polling = false; }
}
function renderHeader(state) {
  const labels = { waiting: '等待对局', connected: '对局进行中', unsupported: '仅支持峡谷 ADC', ended: '已生成复盘', demo: '演示中', 'demo-ended': '演示复盘', idle: '尚未开始' };
  const liveTab = $('tabLive');
  if (liveTab) liveTab.innerHTML = `<span class="tab-num">01</span>主页${state.mode === 'demo' && ['demo', 'demo-ended'].includes(state.status) ? ' <span class="mini-tag gold">演示</span>' : ''}`;
  document.title = bpStandalone ? 'BP 实时教练 · LOL Coach' : `${state.mode === 'auto' && state.bp?.active ? '英雄选择中' : labels[state.status] || 'LOL Coach'} · LOL Coach`;
}

/* ---------- BP 实时教练 ---------- */
function bpClockText(bp) {
  if (!bp?.active || bp.remainingSec == null) return '';
  const phase = bp.timerPhase === 'FINALIZATION' || bp.timerPhase === 'GAME_STARTING' ? '最终确认' : bp.currentActor?.isLocal ? '轮到你行动' : '本阶段';
  return `${phase} · 剩约 ${Math.max(0, Math.ceil(Number(bp.remainingSec) || 0))} 秒`;
}
function updateBpClock() {
  const el = $('bpClock'); if (!el) return; const bp = serverState?.bp; const text = bpClockText(bp); if (text) el.textContent = text;
}
function syncBp() {
  const state = serverState; if (!state) return;
  const bp = state.bp;
  const sig = bpSignatureOf(state);
  if (sig !== bpSignature) {
    bpSignature = sig;
    if (currentView === 'bp') {
      try { renderBp(); } catch (renderError) {
        window.__liveCoachBpError = String(renderError?.stack || renderError);
        const out = $('bpOutput'); if (out) out.innerHTML = `<div class="bp-wait"><h3>BP 面板暂时没能刷新</h3><p>请切到别的页签再切回来；如果持续出现，请关闭页面后重新从桌面快捷方式打开。不会影响客户端选人。</p></div>`;
      }
    }
  }
  else updateBpClock();
}
function renderBp() {
  const state = serverState; const out = $('bpOutput'); if (!out) return;
  if (bpStandalone) { renderBpCompact(state, out); return; }
  const bpWindowBtn = compactStandalone ? '' : '<button class="btn ghost bp-window-btn" type="button" id="bpWindowBtn" data-ui-icon="popout" title="在贴游戏客户端左缘的 BP 窄浮窗里显示">打开 BP 侧浮窗</button>';
  const head = `<div class="page-head bp-page-head"><div><p class="eyebrow"><span></span> FROM DRAFT TO GAME</p><h2>BP 实时教练 <em>从选人开始，就想清楚这局怎么打。</em></h2><p>只读识别客户端已公开的双方选人与预选；未亮出的对手不会被当作已知信息。</p></div><div class="bp-head-actions"><span class="tiny-badge">本机客户端只读 · 不替你操作</span>${bpWindowBtn}</div></div>`;
  if (state?.mode === 'demo') {
    out.innerHTML = `${head}<div class="report-empty bp-empty"><div class="empty-orbit">◇</div><h3>演示模式不读取客户端选人</h3><p>演示用于查看局内与复盘。退出演示后，下一场 BP 会自动切回实时教练。</p><button class="btn primary" type="button" id="bpExitDemo" data-ui-icon="exit">退出演示并等待真实对局</button></div>`;
    $('bpExitDemo')?.addEventListener('click', async () => { try { await post('/api/mode', { mode: 'auto' }); await poll(); toast('已退出演示，等待真实 BP'); } catch (e) { toast(e.message); } });
    return;
  }
  const bp = state?.bp;
  if (!bp?.available) {
    out.innerHTML = `${head}<div class="bp-wait"><div class="bp-wait-mark">◎</div><h3>先打开国服英雄联盟客户端</h3><p>${esc(bp?.message || '尚未发现客户端。登录并进入排位或匹配选人后，这里会自动显示双方已亮英雄、出手顺序和你的下一步。')}</p><ol><li>打开英雄联盟国服客户端，进入你想玩的模式。</li><li>英雄选择一开始，本页会<b>自动打开 BP 侧浮窗</b>；游戏开始后自动进入对局记录。</li><li>无需登录本工具，也不需要填写游戏账号。工具不会替你点英雄或技能。</li></ol><div class="bp-actions"><button class="btn ghost" type="button" id="bpTryDemo" data-ui-icon="play">看一局功能演示</button></div><p class="bp-disclaimer">如果客户端已经打开但仍显示等待：国服客户端需要保持登录，且本页面应在本机浏览器使用。首次读取可能需要几秒。</p></div>`;
    $('bpTryDemo')?.addEventListener('click', () => startDemo());
    return;
  }
  if (!bp.active) {
    const cta = state.mode === 'auto' && state.status === 'connected' ? '<button class="btn primary" type="button" id="bpGoLive" data-ui-icon-end="arrow-right">进入实战指挥</button>' : '';
    out.innerHTML = `${head}<div class="bp-wait"><div class="bp-wait-mark">↻</div><h3>${esc(bp.phaseLabel || '等待英雄选择')}</h3><p>${esc(bp.message || '进入下一场英雄选择后会自动回到这里。')}</p><div class="bp-actions">${cta}</div></div>`;
    $('bpGoLive')?.addEventListener('click', () => setView('live'));
    return;
  }
  const coach = bp.coach;
  if (!coach) {
    out.innerHTML = `${head}<div class="bp-wait"><h3>正在整理这轮选人</h3><p>已经读到客户端选人，稍等片刻会自动更新。</p></div>`;
    return;
  }
  const spellPillHtml = spell => `<span class="bp-spell-pill">${spell?.icon ? `<img src="${esc(iconSrc(spell.icon))}" alt="">` : ''}${esc(spell?.name || '')}</span>`;
  const spellListHtml = list => (list || []).map(spellPillHtml).join('<span class="bp-spell-plus">+</span>');
  const teamSide = (team, side) => (team || []).map(p => {
    const c = p.champion;
    const status = p.locked ? '已锁定' : c ? '预选中' : '待选择';
    return `<div class="bp-slot ${c ? 'has-champ' : 'is-empty'} ${p.isLocal ? 'is-local' : ''} ${p.locked ? 'is-locked' : ''}"><span class="bp-role">${esc(p.roleLabel || (side === 'ally' ? '队友' : '对手'))}</span>${c ? `<img src="${esc(iconSrc(c.portrait))}" alt="">` : '<span class="bp-empty-img">?</span>'}<div><strong>${c ? esc(c.name) : '还没亮英雄'}${p.isLocal ? ' <i>你</i>' : ''}</strong><small>${c ? esc(c.epithet || '') : side === 'ally' ? '等待选择 / 预选' : '可能仍未公开'}</small></div><em>${status}</em></div>`;
  }).join('');
  const banName = id => dataset.champions.find(c => String(c.id) === String(id))?.name || '';
  const bans = `<div class="bp-bans"><span><b>我方禁用</b>${(bp.allyBans || []).length ? bp.allyBans.map(id => `<i>${esc(banName(id))}</i>`).join('') : '<small>暂无</small>'}</span><span><b>对方禁用</b>${(bp.enemyBans || []).length ? bp.enemyBans.map(id => `<i>${esc(banName(id))}</i>`).join('') : '<small>暂无</small>'}</span></div>`;
  const allyLocked = (bp.myTeam || []).filter(p => p.locked).length;
  const allyHover = (bp.myTeam || []).filter(p => !p.locked && p.champion).length;
  const allyKnown = allyLocked + allyHover;
  const enemyLocked = (bp.theirTeam || []).filter(p => p.locked).length;
  const enemyHover = (bp.theirTeam || []).filter(p => !p.locked && p.champion).length;
  const enemyKnown = enemyLocked + enemyHover;
  const statusStrip = `<div class="bp-strip"><span class="live-dot"></span><b>客户端 BP 已连接</b><i></i><span>${esc(bp.phaseLabel || '选人阶段')}</span><i></i><span>我方已亮 ${allyKnown} / 5（锁定 ${allyLocked} · 预选 ${allyHover}）</span><i></i><span>对方已亮 ${enemyKnown} / 5（锁定 ${enemyLocked} · 预选 ${enemyHover}）</span><span class="bp-clock" id="bpClock">${esc(bpClockText(bp))}</span></div>`;
  let ownHtml;
  if (coach.own) {
    ownHtml = `<section class="bp-own"><div class="bp-own-id"><img src="${esc(iconSrc(coach.own.portrait))}" alt=""><div><small>${coach.own.locked ? '你的英雄 · 已锁定' : '你的英雄 · 客户端预选（还可更改）'}</small><h3>${esc(coach.own.name)} <span>${esc(coach.own.epithet || '')}</span></h3><p>${esc((coach.own.roles || []).join(' · '))}${coach.own.locked ? ' · 按这套对位准备进游戏' : ' · 还在选人，先核对敌方已亮威胁'}</p></div></div><div class="bp-notes"><h4>这轮选人先想清楚</h4>${(coach.notes || []).map(n => `<p>${esc(n)}</p>`).join('')}</div></section>`;
  } else {
    ownHtml = `<section class="bp-own is-unpicked"><div class="bp-own-id"><span class="bp-unpicked-ic">◇</span><div><small>你的位置 · ${esc(coach.myLane?.label || '未公开')}${coach.myLane?.source === 'inferred' ? '（按英雄推定）' : ''}</small><h3>还没预选英雄</h3><p>回到客户端把想玩的英雄点成预选，或先看下方候选类型；你一点选，这里会自动更新。</p></div></div><div class="bp-notes"><h4>这轮选人先想清楚</h4>${(coach.notes || []).map(n => `<p>${esc(n)}</p>`).join('')}</div></section>`;
  }
  let recHtml = '';
  const rs = coach.rec?.runes, rb = coach.rec?.build;
  if (rs?.keystone) {
    const icons = list => (list || []).map(x => `<span class="bp-rune-pill">${x.icon ? `<img src="${esc(iconSrc(x.icon))}" alt="">` : ''}${esc(x.name)}</span>`).join('');
    const core = (rb?.core || []).map(it => `<span class="bp-core-item">${it.icon ? `<img src="${esc(iconSrc(it.icon))}" alt="">` : ''}<span>${esc(it.name)}</span></span>`).join('<b>→</b>');
    const spells = coach.rec?.summonerSpells;
    recHtml = `<div class="bp-two-col"><section class="bp-panel"><h4><span>✦</span> 符文与双招底稿 <small>${coach.own?.locked ? '本局核对参考' : '选人阶段考虑，进游戏后不能改'}</small></h4><div class="bp-keystone">${rs.primaryItems?.[0]?.icon ? `<img src="${esc(iconSrc(rs.primaryItems[0].icon))}" alt="">` : ''}<div><strong>${esc(rs.keystone)}</strong><small>主系 ${esc(rs.primaryTree || '')}${rs.secondaryTree ? ` · 副系 ${esc(rs.secondaryTree)}` : ''}</small></div></div><div class="bp-rune-line"><b>主</b>${icons(rs.primaryItems)}</div><div class="bp-rune-line"><b>副</b>${icons(rs.secondaryItems)}</div><div class="bp-shards">${(rs.shards || []).map(x => `<span>${esc(x)}</span>`).join('')}</div>${spells?.list?.length ? `<div class="bp-spells"><b>双招</b>${spellListHtml(spells.list)}<small>${Number(spells.play || 0).toLocaleString('zh-CN')} 场 · 使用率 ${Math.round(Number(spells.pickRate || 0) * 100)}%</small></div>` : ''}</section><section class="bp-panel"><h4><span>◆</span> 出装底稿 <small>进游戏后按金币和局势更新</small></h4><div class="bp-core">${core || '<span>暂无可用的本位置主流样本</span>'}</div><p class="bp-rec-small">${rb?.boots?.name ? `鞋子：${esc(rb.boots.name)}（约 ${esc(rb.boots.gold)} 金）` : ''}${rb?.starter?.length ? ` · 出门参考：${esc(rb.starter.map(x => x.name).join(' + '))}` : ''}</p>${coach.rec?.lowSample ? '<p class="bp-disclaimer">该英雄本位置排位样本较少，以上仅作方向参考，不应当作主流定论。</p>' : ''}</section></div>`;
  } else if (coach.own) recHtml = `<div class="bp-panel bp-no-rec"><p>这名英雄在本位置样本中暂无足够可靠的符文/出装记录。先按你对英雄的熟练出装，不强行套用唯一答案。</p></div>`;
  const cands = coach.candidates || [];
  const assist = coach.assistSynergy || null;
  const assistOn = Boolean(assist?.active && assist?.support);
  const assistName = assistOn ? assist.support.name : '';
  const laneOpps = coach.compSummary?.laneOpponents || [];
  const myLane = coach.myLane;
  const myLaneText = myLane ? `我方位置：${myLane.label}${myLane.source === 'inferred' ? '（按英雄推定）' : ''}` : '';
  const laneText = laneOpps.length ? `对线：${laneOpps.map(x => x.name).join('、')}` : (myLane ? '对线英雄未亮' : '');
  const basisDetail = [myLaneText, laneText].filter(Boolean).join('；');
  // 我是 ADC 且我方辅助已亮时，推荐理由以「与当前辅助的搭配度」为先；否则保持原来的阵容+对线依据。
  const assistText = assistOn ? `我方辅助：${assist.support.name}（${assist.support.styleLabel}${assist.support.inferred ? '，按英雄推定' : ''}）；搭配分只衡量配合度，不是胜率` : '';
  const assistDetail = [myLaneText, assistText].filter(Boolean).join('；');
  const recBasis = assistOn
    ? `按当前辅助搭配优先（${assistDetail}）；搭配度优先，其次看对位、阵容与样本，不是胜率榜，请以熟练度优先`
    : `按双方阵容与对线英雄${basisDetail ? `（${basisDetail}）` : ''}；对位好打优先，其次看阵容与样本，不是胜率榜，请以熟练度优先`;
  const candidatesHtml = `<section class="bp-panel bp-candidates${cands.length ? '' : ' is-empty'}"><h4><span>◎</span> 推荐人选 <small>${esc(recBasis)}</small></h4>${cands.length ? `<div class="bp-candidates-grid">${cands.map((c, i) => {
    const rn = c.runes;
    const sp = c.summonerSpells;
    const comp = c.compFit || {};
    const syn = assistOn ? c.synergy : null;
    const flags = `${syn ? `<span class="bp-cand-flag is-syn-${esc(syn.tier)}">搭配 ${esc(assistName)} · ${esc(syn.label)}</span>` : ''}${c.matchup?.good?.length ? '<span class="bp-cand-flag is-good">对位好打</span>' : ''}${c.matchup?.bad?.length ? '<span class="bp-cand-flag is-bad">对位难打</span>' : ''}${comp.label ? `<span class="bp-cand-flag is-comp-${esc(comp.level || 'neutral')}">${esc(comp.label)}</span>` : ''}`;
    const meta = `${rn?.keystone ? `<span class="bp-cand-meta"><b>符文</b>${esc(rn.keystone)}${rn.primaryTree ? ` · ${esc(rn.primaryTree)}` : ''}${rn.secondaryTree ? ` + ${esc(rn.secondaryTree)}` : ''}</span>` : ''}${sp?.list?.length ? `<span class="bp-cand-meta"><b>双招</b>${spellListHtml(sp.list)}</span>` : ''}`;
    return `<article class="bp-candidate"><div class="bp-candidate-head"><span class="bp-cand-rank">${String(i + 1).padStart(2, '0')}</span><img src="${esc(iconSrc(c.portrait))}" alt=""><div><strong>${esc(c.name)}</strong><small>${esc(c.epithet)} · ${c.samplePlay >= 1000 ? `${esc(myLane?.label || '本位置')}样本 ${Number(c.samplePlay).toLocaleString('zh-CN')} 场` : '样本较少，仅作备选'}</small></div>${c.mobile ? '<em>自带位移/隐身</em>' : c.selfPeel ? '<em>自带自保</em>' : '<em>需队友保护</em>'}</div>${flags ? `<div class="bp-cand-flags">${flags}</div>` : ''}${meta ? `<div class="bp-cand-meta-row">${meta}</div>` : ''}${(c.reasons || []).slice(0, 2).map(r => `<p>${esc(r)}</p>`).join('')}</article>`;
  }).join('')}</div>` : `<p class="bp-rec-empty">${esc(coach.own?.locked ? `你已锁定 ${coach.own.name}，本局不再推荐换人；下方保留对位与符文/出装参考。` : `双方阵容还没有亮出足够信息；先选你最熟练的${coach.myLane ? (coach.myLane.key === 'adc' ? 'ADC' : `${coach.myLane.label}英雄`) : '英雄'}，亮了对手再看推荐。`)}</p>`}</section>`;
  const actions = `<div class="bp-actions bp-action-row"><button class="btn ghost" type="button" id="bpGoLiveTab" data-ui-icon="compass">对局中看实战指挥</button></div>`;
  out.innerHTML = `${head}${statusStrip}${candidatesHtml}<div class="bp-board"><div class="bp-board-head"><h3>当前双方阵容</h3>${bans}</div><div class="bp-two-col bp-teams"><section><h4 class="ally-title">我方 · 已选与预选</h4><div class="bp-team-list">${teamSide(bp.myTeam, 'ally')}</div></section><section><h4 class="enemy-title">敌方 · 只显示客户端已公开</h4><div class="bp-team-list">${teamSide(bp.theirTeam, 'enemy')}</div></section></div></div>${ownHtml}${recHtml}<p class="bp-disclaimer">${esc(coach.disclaimer || '')}</p>${actions}`;
  $('bpGoLiveTab')?.addEventListener('click', () => setView('live'));
}

/* ---------- BP 实时教练独立窗（?bpwin=1）：顶部三页选项（推荐BP / 对位分路 / 对局看板），形态与局内浮窗一致 ---------- */
function bpfWaitHtml(title, text) {
  return `<section class="bpc-wait"><div class="bpc-wait-mark">◎</div><h2>${esc(title)}</h2><p>${esc(text)}</p></section>`;
}
function bpfPersonHtml(slot, side, inferred) {
  if (!slot?.champion) return `<div class="bpf-person is-empty is-${side}"><span>${side === 'ally' ? '待选' : '未亮'}</span></div>`;
  return `<div class="bpf-person is-${side}"><img src="${esc(iconSrc(slot.champion.portrait))}" alt=""><span class="bpf-person-name"><b>${esc(slot.champion.name)}</b>${slot.isLocal ? '<i class="bpf-tag is-you">你</i>' : ''}${inferred ? '<em class="bpf-tag is-inferred">推定</em>' : ''}</span></div>`;
}
function bpfLanesHtml(state) {
  const bp = state?.bp;
  if (state?.mode === 'demo') return bpfWaitHtml('演示模式不读取客户端选人', '退出演示后，下一场 BP 的对位分路会出现在这个窗口里。');
  if (!bp?.available) return bpfWaitHtml('等待英雄联盟客户端', bp?.message || '进入英雄选择后，这个窗口会显示双方五条分路的对位。');
  if (!bp.active) return bpfWaitHtml(bp.phaseLabel || '等待英雄选择', bp.message || '进入下一场英雄选择后，这个窗口会自动回来。');
  const rows = Array.isArray(bp.laneRows) ? bp.laneRows : [];
  if (!rows.length) return bpfWaitHtml('对位分路还在路上', '双方分路还没有亮出足够信息；亮了英雄之后这里会立刻更新。');
  const known = team => (Array.isArray(team) ? team : []).filter(p => p?.champion).length;
  const list = rows.map(row => `<div class="bpf-lane-row"><span class="bpf-lane-name">${esc(row.label)}</span>${bpfPersonHtml(row.ally, 'ally', row.allyInferred)}<span class="bpf-vs">VS</span>${bpfPersonHtml(row.enemy, 'enemy', row.enemyInferred)}</div>`).join('');
  return `<header class="bpf-head"><div><span class="bpf-kicker">对位分路</span><strong>双方分路</strong></div><div class="bpf-head-side"><span class="bpf-chip">我方 ${known(bp.myTeam)} · 敌方 ${known(bp.theirTeam)}</span><span class="bpf-meta">实时跟随选人</span></div></header><div class="bpf-lane-colhead"><span>分路</span><span>我方</span><span></span><span>敌方</span></div><div class="bpf-lane-list">${list}</div><p class="bpf-foot">${esc(bp.laneInferenceNote || '敌方为推定 · 我方按客户端；分路按已锁定英雄的常用位置推断，仅供参考。')}</p>`;
}
function bpfHistoryHtml(state) {
  const bp = state?.bp;
  const head = (chip, meta, title = '当前对局 · 双方九人') => `<header class="bpf-head"><div><span class="bpf-kicker">对局看板</span><strong>${title}</strong></div><div class="bpf-head-side"><span class="bpf-chip">${esc(chip)}</span><span class="bpf-meta">${esc(meta)}</span></div></header>`;
  if (state?.mode === 'demo') return `${head('本机只读', '演示模式')}${bpfWaitHtml('演示模式不读取玩家战绩', '退出演示后，当前对局双方玩家（我方四人 + 敌方五人，不含你自己）的近期战绩会显示在这里。')}`;
  if (!bp?.available) return `${head('本机只读', '等待客户端')}${bpfWaitHtml('等待英雄联盟客户端', bp?.message || '进入英雄选择后，这里会显示当前对局双方玩家（我方四人 + 敌方五人，不含你自己）的近期战绩。')}`;
  if (!bp.active) return `${head('本机只读', bp?.phaseLabel || '等待选人')}${bpfWaitHtml(bp?.phaseLabel || '等待英雄选择', bp?.message || '进入下一场英雄选择后，这里会显示当前对局双方玩家（我方四人 + 敌方五人，不含你自己）的近期战绩。')}`;
  const data = bp?.alliesRecent || null;
  if (!data) return `${head('本机只读', '准备中')}${bpfWaitHtml('正在读取对局名单', '选人刚开始，稍等片刻就会显示当前对局双方玩家的近期战绩。')}`;
  const provider = data.provider || {};
  const chip = provider.label || '本机只读';
  const allyList = (Array.isArray(data.allies) ? data.allies : []).filter(p => p && !p.isSelf);
  const enemyList = (Array.isArray(data.enemies) ? data.enemies : []).filter(p => p && !p.isSelf);
  if (!allyList.length && !enemyList.length) return `${head(chip, '等待名单')}${bpfWaitHtml('等待对局名单', '双方玩家信息还没有公开，亮了英雄之后这里会自动刷新。')}`;
  const statusText = p => {
    if (p.visibility === 'hidden' || p.status === 'hidden') return '玩家信息已隐藏';
    if (p.errorCode === 'ANONYMOUS_IDENTITY' || p.visibility === 'anonymous') return '未公开身份，无法查询';
    if (p.status === 'loading') return '正在查询这名玩家近期的战绩…';
    if (p.status === 'empty' || p.errorCode === 'NO_DATA') return '近期没有单双排记录';
    if (p.errorCode === 'PROVIDER_NOT_CONFIGURED') return '未配置战绩数据源';
    if (p.errorCode === 'UPSTREAM_FORBIDDEN') return '客户端未授权读取该玩家战绩';
    if (p.errorCode === 'UPSTREAM_NOT_FOUND') return '未找到该玩家的战绩';
    if (p.status === 'error') return '读取失败，稍后会自动重试';
    if (p.status === 'unavailable') return '暂不可读取';
    return '';
  };
  const queueShort = p => {
    const q = p.scope?.queue;
    if (q === 'ranked_solo_duo') return '单双排';
    if (q === 'ranked_flex') return '灵活组排';
    if (q === 'all') return '全部对局';
    return '';
  };
  const gamesHtml = p => {
    const q = queueShort(p);
    const rows = (Array.isArray(p.recentGames) ? p.recentGames : []).slice(0, 5).map(g => {
      const icon = g.championId ? `<img src="${esc(iconSrc(`/assets/icons/${Number(g.championId)}.png`))}" alt="">` : '<span class="bpf-pcard-blank is-xs"></span>';
      return `<li>${icon}<em class="cb-res ${g.win ? 'is-win' : 'is-loss'}">${g.win ? '胜' : '负'}</em><span class="cb-queue">${esc(q)}</span><b class="cb-kda">${Number(g.kills) || 0}/${Number(g.deaths) || 0}/${Number(g.assists) || 0}</b></li>`;
    }).join('');
    return rows ? `<ul class="cb-games">${rows}</ul>` : '';
  };
  const cardHtml = p => {
    const name = p.displayName || (p.visibility === 'hidden' ? '隐藏玩家' : '匿名玩家');
    const anon = !p.displayName;
    const role = p.roleLabel && p.roleLabel !== '位置未知' ? p.roleLabel : '';
    const avatar = p.championIcon ? `<img class="cb-avatar" src="${esc(iconSrc(p.championIcon))}" alt="">` : '<span class="cb-avatar bpf-pcard-blank"></span>';
    const recent = p.recent && Number(p.recent.games) > 0 ? p.recent : null;
    const queue = queueShort(p) || p.scope?.queueLabel || '';
    const heroLine = `本局 <em>${esc(p.championName || '未选英雄')}</em>`;
    const headLine = `<div class="cb-card-head">${avatar}<div class="cb-id"><div class="cb-name"><strong${anon ? ' class="is-anon"' : ''}>${esc(name)}</strong>${role ? `<span class="cb-tag is-role">${esc(role)}</span>` : ''}</div><div class="cb-rank">${recent && queue ? `<b>${esc(queue)}</b> ` : ''}${recent ? `近期战绩 · ${heroLine}` : heroLine}</div></div></div>`;
    let body;
    if (recent) {
      const r = p.recent;
      const windowLabel = `近 ${Number(r.games) || 0} 局`;
      const avgLine = Number(r.avgKills) || Number(r.avgDeaths) || Number(r.avgAssists) ? `场均 ${Number(r.avgKills) || 0}/${Number(r.avgDeaths) || 0}/${Number(r.avgAssists) || 0}` : '';
      const list = Array.isArray(p.recentGames) ? p.recentGames : [];
      const tags = [];
      const champGames = list.filter(g => Number(g.championId) && Number(g.championId) === Number(p.championId));
      if (champGames.length) {
        const cw = champGames.filter(g => g.win).length;
        tags.push(`<span class="cb-tag is-gold">本英雄 ${champGames.length} 场 ${Math.round((cw / champGames.length) * 100)}%</span>`);
      }
      const last3 = list.slice(0, 3);
      if (last3.length) {
        const w = last3.filter(g => g.win).length;
        tags.push(`<span class="cb-tag is-teal">近 ${last3.length} 场 ${w} 胜${last3.length - w ? ` ${last3.length - w} 负` : ''}</span>`);
      }
      body = `<div class="cb-stats"><div><strong class="is-rate">${Math.round((Number(r.winRate) || 0) * 100)}%</strong><span>近期胜率</span><small>${windowLabel} <em class="is-win">${Number(r.wins) || 0} 胜</em> <em class="is-loss">${Number(r.losses) || 0} 负</em></small></div><div><strong>${Number(r.kda || 0).toFixed(2)}</strong><span>近期 KDA</span>${avgLine ? `<small>${avgLine}</small>` : ''}</div><div><strong class="is-txt">${esc(p.championName || '未选英雄')}</strong><span>本局英雄</span>${role ? `<small>${esc(role)}</small>` : ''}</div></div>${tags.length ? `<div class="cb-tags">${tags.join('')}</div>` : ''}${gamesHtml(p)}`;
    } else {
      body = `<div class="cb-empty">${esc(statusText(p) || '近期没有可展示的记录')}</div>`;
    }
    return `<article class="cb-card">${headLine}${body}</article>`;
  };
  const group = (side, title, list, extra = '') => list.length ? `<section class="cb-block" data-team="${side}"><div class="cb-block-head"><h3><span class="cb-dot${side === 'enemy' ? ' is-enemy' : ''}"></span>${title}</h3><small>${list.length} 人${extra}</small></div><div class="cb-cards">${list.map(cardHtml).join('')}</div></section>` : '';
  const anyScope = [...allyList, ...enemyList].find(p => p.scope?.windowLabel)?.scope;
  const meta = `${anyScope?.windowLabel || '近 10 局'} · ${anyScope?.queueLabel || '单双排优先'}`;
  return `${head(chip, meta)}${group('ally', '我方队伍', allyList, ' · 不含自己')}${group('enemy', '敌方队伍', enemyList)}<p class="bpf-foot">只读取本机客户端当前可见的双方玩家近期战绩（不含自己），只展示近期英雄头像、KDA 与胜负；不保存身份信息、不上传。${provider.degraded ? ' 数据源暂时降级，部分玩家可能显示缓存或稍后重试。' : ''}</p>`;
}
function bpfRecHtml(state) {
  const bp = state?.bp;
  if (state?.mode === 'demo' || !bp?.available || !bp.active || !bp.coach) return '';
  const coach = bp.coach;
  const own = coach.own;
  if (own?.locked || coach.guide) return '';
  const localTurn = Boolean(bp.currentActor?.isLocal);
  const actor = bp.currentActor;
  const turnLabel = localTurn ? '轮到你' : actor ? `${actor.isAlly ? '队友' : '对方'}${actor.type === 'ban' ? '禁用' : '选择'}中` : '等待中';
  const headerHtml = `<header class="bpc-head"><div><span class="bpc-kicker">当前阶段</span><strong>${esc(bp.phaseLabel || '英雄选择')}</strong></div><div class="bpc-clockbox"><span class="bpc-turn${localTurn ? ' is-turn' : ''}">${esc(turnLabel)}</span><span class="bpc-clock" id="bpClock">${esc(bpClockText(bp))}</span></div></header>`;
  const banList = Array.isArray(coach.bans) ? coach.bans.slice(0, 3) : [];
  const banRows = banList.map((b, i) => `<div class="bpc-ban-item"><span class="bpc-cand-rank">${i + 1}</span><img src="${esc(iconSrc(b.portrait))}" alt=""><div class="bpc-ban-body"><div class="bpc-rec-top"><strong>${esc(b.name)}</strong>${(b.labels || []).slice(0, 1).map(l => `<em class="bpc-tag is-bad">${esc(l)}</em>`).join('')}</div></div></div>`).join('');
  const banHtml = `<section class="bpc-block bpc-bans"><div class="bpc-block-head"><h3>推荐禁用</h3></div>${banList.length ? banRows : '<p class="bpc-rec-empty">双方英雄都已亮出或样本不足，当前没有可推荐的禁用目标。</p>'}</section>`;
  const laneOpps = coach.compSummary?.laneOpponents || [];
  const assist = coach.assistSynergy || null;
  const assistOn = Boolean(assist?.active && assist?.support);
  const assistName = assistOn ? assist.support.name : '';
  const cands = (coach.candidates || []).slice(0, 3);
  const recRows = cands.map((c, i) => {
    const good = c.matchup?.good || [], bad = c.matchup?.bad || [];
    const syn = assistOn ? c.synergy : null;
    const synTag = syn ? `<em class="bpc-tag ${syn.tier === 'best' ? 'is-gold' : syn.tier === 'low' ? '' : 'is-teal'}">搭配 ${esc(assistName)} · ${esc(syn.label)}</em>` : '';
    const laneTag = good.length ? '<em class="bpc-tag is-good">对位好打</em>' : bad.length ? '<em class="bpc-tag is-bad">对位难打</em>' : '';
    const laneDetail = [...good, ...bad].map(g => `${g.name} ${Math.round((Number(g.winRate) || 0) * 100)}%`).join(' · ');
    const laneLine = laneOpps.length
      ? `对线 ${laneOpps.map(x => x.name).join('、')}${laneDetail ? `：${laneDetail}` : '：暂无对位样本'}`
      : (laneDetail ? `对线：${laneDetail}` : '对线：敌方英雄未亮');
    const firstLine = syn ? `<b>搭配</b>${esc(syn.short)}` : `<b>对线</b>${esc(laneLine)}`;
    return `<div class="bpc-rec-item"><span class="bpc-cand-rank">${i + 1}</span><img src="${esc(iconSrc(c.portrait))}" alt=""><div class="bpc-rec-body"><div class="bpc-rec-top"><strong>${esc(c.name)}</strong>${synTag}${laneTag}</div><p class="bpc-line">${firstLine}</p></div></div>`;
  }).join('');
  const recEmpty = coach.own?.locked
    ? `你已锁定 ${coach.own.name}，本局不再推荐换人；下面保留对位与出装参考。`
    : `双方阵容信息还少；先选最熟练的${coach.myLane ? (coach.myLane.key === 'adc' ? 'ADC' : `${coach.myLane.label}英雄`) : '英雄'}，亮了对手再看推荐。`;
  const myLaneText = coach.myLane ? `我方位置：${coach.myLane.label}${coach.myLane.source === 'inferred' ? '（按英雄推定）' : ''}` : '';
  const recHtml = `<section class="bpc-block bpc-cands bpc-recs"><div class="bpc-block-head"><h3>推荐人选</h3>${myLaneText ? `<small>${esc(myLaneText)}</small>` : ''}</div>${cands.length ? `<div class="bpc-rec-list">${recRows}</div>` : `<p class="bpc-rec-empty">${esc(recEmpty)}</p>`}</section>`;
  const rs = coach.rec?.runes, rb = coach.rec?.build, sp = coach.rec?.summonerSpells;
  let buildRows = '';
  if (rs?.keystone) {
    const keyIcon = rs.primaryItems?.[0]?.icon ? `<img src="${esc(iconSrc(rs.primaryItems[0].icon))}" alt="">` : '';
    const core = (rb?.core || []).map(it => it.name).filter(Boolean).join(' → ');
    const spells = (sp?.list || []).map(x => x.name).filter(Boolean).join(' + ');
    buildRows = `<div class="bpc-build">
      <div class="bpc-buildline"><span>符文</span><em>${keyIcon}${esc(rs.keystone)}${rs.primaryTree ? ` · ${esc(rs.primaryTree)}` : ''}${rs.secondaryTree ? ` + ${esc(rs.secondaryTree)}` : ''}</em></div>
      ${spells ? `<div class="bpc-buildline"><span>双招</span><em>${esc(spells)}</em></div>` : ''}
      ${core ? `<div class="bpc-buildline"><span>核心</span><em>${esc(core)}</em></div>` : ''}
    </div>`;
  }
  const ownHtml = (own || buildRows) ? `<section class="bpc-block bpc-own">${own ? `<div class="bpc-hero"><img src="${esc(iconSrc(own.portrait))}" alt=""><div><small>你的英雄 · 预选中，还可更改</small><strong>${esc(own.name)}</strong></div></div>` : ''}${buildRows}</section>` : '';
  return `${headerHtml}${banHtml}${recHtml}${ownHtml}`;
}
/* 独立窗高度适配内容：把自然高度回报给桌面宿主（或浏览器弹窗 resizeTo）。 */
let bpReportedHeight = 0;
function bpContentHeight() {
  const out = $('bpOutput'); const main = $('main'); if (!out) return 0;
  const style = main ? getComputedStyle(main) : null;
  const bottomPad = style ? (parseFloat(style.paddingBottom) || 0) : 0;
  const rect = out.getBoundingClientRect();
  const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
  return Math.max(0, Math.ceil(rect.bottom + scrollTop + bottomPad));
}
function reportBpHeight() {
  if (!bpStandalone) return;
  const height = bpContentHeight();
  if (!height || height === bpReportedHeight) return;
  bpReportedHeight = height;
  if (desktopBridge && typeof desktopBridge.postMessage === 'function') {
    try { desktopBridge.postMessage(`bp-window-height:${height}`); return; } catch { /* 回退浏览器缩放 */ }
  }
  try {
    const chrome = Math.max(0, Math.min(160, (window.outerHeight || 0) - (window.innerHeight || 0)));
    window.resizeTo(280, height + chrome);
  } catch { /* noop */ }
}
window.addEventListener('load', () => { if (bpStandalone) reportBpHeight(); });
function renderBpFloat(state, out, opts = {}) {
  const bp = state?.bp;
  if (!BP_FLOAT_PAGES.some(p => p.id === bpFloatPage)) bpFloatPage = 'rec';
  const wantPage = opts.page || bpFloatPage;
  if (wantPage !== bpFloatPage) { bpFloatPage = wantPage; bpFloatResetScroll = true; }
  const prevBody = out.querySelector('.bpf-body');
  const prevPanel = out.querySelector('.bpf-panel');
  const prevScroll = window.scrollY || document.documentElement.scrollTop || 0;
  const pageChanged = out.dataset.bpfPage !== bpFloatPage;
  const enter = !prevPanel || pageChanged;
  let content;
  if (bpFloatPage === 'lanes') content = bpfLanesHtml(state);
  else if (bpFloatPage === 'history') content = bpfHistoryHtml(state);
  else {
    content = bpfRecHtml(state);
    if (!content) {
      const sink = document.createElement('div');
      const prevRaw = bpFloatRaw;
      bpFloatRaw = true;
      try { renderBpCompact(state, sink); } finally { bpFloatRaw = prevRaw; }
      content = sink.innerHTML;
    }
  }
  if (prevPanel && prevBody && !pageChanged) {
    // 同一页签的数据刷新（选人进度 / 对局看板数据到达）只就地更新面板内容，不重建页签、不重播入场动画，避免浮窗闪动
    prevPanel.innerHTML = content;
    out.dataset.bpfPage = bpFloatPage;
  } else {
    const tabs = BP_FLOAT_PAGES.map(p => `<button class="bpf-tab${p.id === bpFloatPage ? ' is-active' : ''}" type="button" role="tab" id="bpfTab-${p.id}" data-bp-page="${p.id}" aria-selected="${p.id === bpFloatPage ? 'true' : 'false'}" aria-controls="bpfPanel" tabindex="${p.id === bpFloatPage ? '0' : '-1'}"><span class="bpf-tab-num">${p.num}</span>${p.label}</button>`).join('');
    out.innerHTML = `<nav class="bpf-tabs" role="tablist" aria-label="BP 实时教练页面">${tabs}</nav><div class="bpf-body" id="bpfBody"><div class="bpf-panel${enter ? ' is-enter' : ''}" id="bpfPanel" role="tabpanel" aria-labelledby="bpfTab-${bpFloatPage}">${content}</div></div>`;
    out.dataset.bpfPage = bpFloatPage;
  }
  try { window.scrollTo(0, bpFloatResetScroll || opts.page ? 0 : prevScroll); } catch { /* noop */ }
  bpFloatResetScroll = false;
  if (bpFloatFocusPage) {
    const focusPage = bpFloatFocusPage;
    bpFloatFocusPage = null;
    const target = out.querySelector(`[data-bp-page="${focusPage}"]`);
    if (target) target.focus();
  }
  reportBpHeight();
}
function bpSignatureOf(state) {
  const bp = state?.bp;
  const ar = bp?.alliesRecent;
  const arSig = ar ? [ar.sessionId, ar.provider?.id, ar.provider?.degraded,
    (Array.isArray(ar.allies) ? ar.allies : []).concat(Array.isArray(ar.enemies) ? ar.enemies : []).map(p => [
      p.slot, p.status, p.displayName, p.championId, p.championIcon, p.errorCode,
      p.recent ? [p.recent.games, p.recent.wins, p.recent.winRate, p.recent.kda] : null,
      p.recentGames ? p.recentGames.map(g => [g.championId, g.kills, g.deaths, g.assists, g.win]) : null,
    ])] : null;
  return JSON.stringify([state?.mode, state?.status, bp?.available, bp?.active, bp?.phaseLabel, bp?.message, bp?.myTeam, bp?.theirTeam, bp?.allyBans, bp?.enemyBans, bp?.currentActor?.type, bp?.currentActor?.isLocal, bp?.currentActor?.isAlly, bp?.laneRows, bp?.laneInferenceNote, bp?.coach?.myLane, bp?.coach?.assistSynergy, bp?.coach?.own, bp?.coach?.nextStep, bp?.coach?.headline, bp?.coach?.notes, bp?.coach?.rec?.summonerSpells, bp?.coach?.candidates, bp?.coach?.bans, bp?.coach?.banBasis, bp?.coach?.guide, bpFloatPage, arSig]);
}
function bpFloatActivate(page, keepFocus) {
  if (!bpStandalone || !BP_FLOAT_PAGES.some(p => p.id === page)) return;
  if (page === bpFloatPage) {
    if (keepFocus) document.getElementById(`bpfTab-${page}`)?.focus();
    return;
  }
  bpFloatPage = page;
  bpFloatResetScroll = true;
  bpFloatFocusPage = keepFocus ? page : null;
  try {
    renderBp();
    // 页签切换已经立即重绘过，下一轮轮询不要因 bpFloatPage 变化重复重绘（避免面板淡入动画重播）
    if (serverState) bpSignature = bpSignatureOf(serverState);
  } catch (renderError) {
    window.__liveCoachBpError = String(renderError?.stack || renderError);
  }
}
if (bpStandalone) {
  document.addEventListener('click', event => {
    const tab = event.target?.closest?.('[data-bp-page]');
    if (tab) bpFloatActivate(tab.getAttribute('data-bp-page'), false);
  });
  document.addEventListener('keydown', event => {
    const tab = event.target?.closest?.('[data-bp-page]');
    if (!tab) return;
    const order = BP_FLOAT_PAGES.map(p => p.id);
    const index = order.indexOf(bpFloatPage);
    let next = null;
    if (event.key === 'ArrowRight') next = order[(index + 1) % order.length];
    else if (event.key === 'ArrowLeft') next = order[(index - 1 + order.length) % order.length];
    else if (event.key === 'Home') next = order[0];
    else if (event.key === 'End') next = order[order.length - 1];
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); bpFloatActivate(tab.getAttribute('data-bp-page'), false); return; }
    if (!next) return;
    event.preventDefault();
    bpFloatActivate(next, true);
  });
}

/* ---------- BP 独立窄浮窗：贴游戏客户端左缘的紧凑版 ---------- */
function renderBpCompact(state, out) {
  if (!bpFloatRaw) { renderBpFloat(state, out); return; }
  const bp = state?.bp;
  const waitHtml = (title, text) => `<section class="bpc-wait"><div class="bpc-wait-mark">◎</div><h2>${esc(title)}</h2><p>${esc(text)}</p></section>`;
  if (state?.mode === 'demo') { out.innerHTML = waitHtml('演示模式不读取客户端选人', '退出演示后，下一场 BP 会自动出现在这个浮窗里。'); return; }
  if (!bp?.available) { out.innerHTML = waitHtml('等待英雄联盟客户端', bp?.message || '进入英雄选择后，这个浮窗会自动显示双方分路和下一步。'); return; }
  if (!bp.active) { out.innerHTML = waitHtml(bp.phaseLabel || '等待英雄选择', bp.message || '进入下一场英雄选择后，这个浮窗会自动回来。'); return; }
  const coach = bp.coach;
  if (!coach) { out.innerHTML = waitHtml('正在整理这轮选人', '已经读到客户端选人，马上就会刷新。'); return; }
  const localTurn = Boolean(bp.currentActor?.isLocal);
  const actor = bp.currentActor;
  const turnLabel = localTurn ? '轮到你' : actor ? `${actor.isAlly ? '队友' : '对方'}${actor.type === 'ban' ? '禁用' : '选择'}中` : '等待中';
  const cands = (coach.candidates || []).slice(0, 3);
  const assist = coach.assistSynergy || null;
  const assistOn = Boolean(assist?.active && assist?.support);
  const assistName = assistOn ? assist.support.name : '';
  const laneOpps = coach.compSummary?.laneOpponents || [];
  const knownSide = team => (team || []).filter(p => p.champion).length;
  const myLaneText = coach.myLane ? `我方位置：${coach.myLane.label}${coach.myLane.source === 'inferred' ? '（推定）' : ''} · ` : '';
  const laneBasis = `${myLaneText}${laneOpps.length ? `对线英雄：${laneOpps.map(x => x.name).join('、')}` : '对线英雄未亮'} · 我亮 ${knownSide(bp.myTeam)}/5 · 敌亮 ${knownSide(bp.theirTeam)}/5`;
  const recBasis = assistOn
    ? `${myLaneText}搭配优先：我方辅助 ${assist.support.name}（${assist.support.styleLabel}${assist.support.inferred ? '·推定' : ''}） · 我亮 ${knownSide(bp.myTeam)}/5 · 敌亮 ${knownSide(bp.theirTeam)}/5`
    : laneBasis;
  const recRows = cands.map((c, i) => {
    const good = c.matchup?.good || [], bad = c.matchup?.bad || [];
    const syn = assistOn ? c.synergy : null;
    const synTag = syn ? `<em class="bpc-rec-tag is-syn-${esc(syn.tier)}">搭配 ${esc(assistName)} · ${esc(syn.label)}</em>` : '';
    const laneTag = good.length ? '<em class="bpc-rec-tag is-good">对位好打</em>' : bad.length ? '<em class="bpc-rec-tag is-bad">对位难打</em>' : '';
    const comp = c.compFit || {};
    const compTag = comp.label ? `<em class="bpc-rec-tag is-comp-${esc(comp.level || 'neutral')}">${esc(comp.label)}</em>` : '';
    const laneDetail = [...good, ...bad].map(g => `${g.name} ${Math.round((Number(g.winRate) || 0) * 100)}%`).join(' · ');
    const laneLine = laneOpps.length
      ? `对线 ${laneOpps.map(x => x.name).join('、')}${laneDetail ? `：${laneDetail}` : '：暂无对位样本'}`
      : (laneDetail ? `对线：${laneDetail}` : '对线：敌方英雄未亮');
    const firstLine = syn ? `<b>搭配</b>${esc(syn.short)}` : `<b>对线</b>${esc(laneLine)}`;
    return `<div class="bpc-rec-item"><span class="bpc-cand-rank">${i + 1}</span><img src="${esc(iconSrc(c.portrait))}" alt=""><div class="bpc-rec-body"><div class="bpc-rec-top"><strong>${esc(c.name)}</strong>${synTag}${laneTag}${compTag}</div><small class="bpc-rec-line">${firstLine}</small><small class="bpc-rec-line"><b>阵容</b>${esc(comp.short || '看熟练度')}</small></div></div>`;
  }).join('');
  const recHtml = `<section class="bpc-block bpc-cands bpc-recs"><div class="bpc-block-head"><h3>推荐人选</h3><small>${assistOn ? '按当前辅助搭配优先' : '按双方阵容与对线英雄'}</small></div><p class="bpc-rec-basis">${esc(recBasis)}</p>${cands.length ? recRows : `<p class="bpc-rec-empty">${esc(coach.own?.locked ? `你已锁定 ${coach.own.name}，本局不再推荐换人；下面保留对位与出装参考。` : `双方阵容信息还少；先选最熟练的${coach.myLane ? (coach.myLane.key === 'adc' ? 'ADC' : `${coach.myLane.label}英雄`) : '英雄'}，亮了对手再看推荐。`)}</p>`}</section>`;

  const own = coach.own;
  const ownLocked = Boolean(own?.locked);
  const banList = (!ownLocked && Array.isArray(coach.bans)) ? coach.bans.slice(0, 3) : [];
  const banRows = banList.map((b, i) => `<div class="bpc-ban-item"><span class="bpc-cand-rank">${i + 1}</span><img src="${esc(iconSrc(b.portrait))}" alt=""><div class="bpc-ban-body"><div class="bpc-rec-top"><strong>${esc(b.name)}</strong>${(b.labels || []).slice(0, 2).map(l => `<em class="bpc-rec-tag is-bad">${esc(l)}</em>`).join('')}</div><small class="bpc-rec-line">${esc(b.reason || '')}</small></div></div>`).join('');
  const banHtml = ownLocked ? '' : `<section class="bpc-block bpc-bans"><div class="bpc-block-head"><h3>推荐禁用</h3><small>未锁定 · 按本局位置给出 3 个</small></div><p class="bpc-rec-basis">${esc(coach.banBasis || '按我方本局位置与对位样本推荐禁用，不是胜率榜')}</p>${banRows || `<p class="bpc-rec-empty">${esc('双方英雄都已亮出或样本不足，当前没有可推荐的禁用目标。')}</p>`}</section>`;
  const rs = coach.rec?.runes, rb = coach.rec?.build, sp = coach.rec?.summonerSpells;
  let buildRows = '';
  if (rs?.keystone) {
    const keyIcon = rs.primaryItems?.[0]?.icon ? `<img src="${esc(iconSrc(rs.primaryItems[0].icon))}" alt="">` : '';
    const core = (rb?.core || []).map(it => it.name).filter(Boolean).join(' → ');
    const spells = (sp?.list || []).map(x => x.name).filter(Boolean).join(' + ');
    buildRows = `<div class="bpc-build">
      <div class="bpc-buildline"><span>符文</span><em>${keyIcon}${esc(rs.keystone)}${rs.primaryTree ? ` · ${esc(rs.primaryTree)}` : ''}${rs.secondaryTree ? ` + ${esc(rs.secondaryTree)}` : ''}</em></div>
      ${spells ? `<div class="bpc-buildline"><span>双招</span><em>${esc(spells)}</em></div>` : ''}
      ${core ? `<div class="bpc-buildline"><span>核心</span><em>${esc(core)}</em></div>` : ''}
    </div>`;
  }
  const ownHtml = (own || rs?.keystone) ? `<section class="bpc-block bpc-own">
    ${own ? `<div class="bpc-hero"><img src="${esc(iconSrc(own.portrait))}" alt=""><div><small>你的英雄 · ${own.locked ? '已锁定' : '预选中，还可更改'}</small><strong>${esc(own.name)}</strong><span>${esc(own.epithet || '')}</span></div></div>` : ''}
    ${buildRows}
  </section>` : '';

  const firstNote = (coach.notes || [])[0];
  const noteHtml = firstNote ? `<p class="bpc-note"><b>先留意</b>${esc(firstNote)}</p>` : '';

  const headerHtml = `<header class="bpc-head"><div><span class="bpc-kicker">当前阶段</span><strong>${esc(bp.phaseLabel || '英雄选择')}</strong></div><div class="bpc-clockbox"><span class="bpc-turn ${localTurn ? 'is-turn' : ''}">${esc(turnLabel)}</span><span class="bpc-clock" id="bpClock">${esc(bpClockText(bp))}</span></div></header>`;
  const g = ownLocked ? coach.guide : null;
  if (g) {
    // 锁定英雄后只显示该英雄的攻略简要：技能升级优先级、符文、出装，并按对线英雄调整。
    const gRunes = g.runes, gSpells = g.spells, gBuild = g.build, gSkill = g.skill;
    const skillLine = (gSkill?.names || []).map(n => `${n.key}${n.name ? `（${esc(n.name)}）` : ''}`).join(' → ');
    const keyIcon = gRunes?.keystoneIcon ? `<img src="${esc(iconSrc(gRunes.keystoneIcon))}" alt="">` : '';
    const runeMain = gRunes ? `${keyIcon}${esc(gRunes.keystone)}${gRunes.primaryTree ? ` · ${esc(gRunes.primaryTree)}` : ''}${gRunes.secondaryTree ? ` + ${esc(gRunes.secondaryTree)}` : ''}` : '';
    const runeDetail = gRunes ? [gRunes.primary?.length ? `主系 ${esc(gRunes.primary.join(' / '))}` : '', gRunes.secondary?.length ? `副系 ${esc(gRunes.secondary.join(' / '))}` : '', gRunes.shards?.length ? `碎片 ${esc(gRunes.shards.join(' / '))}` : ''].filter(Boolean).join('；') : '';
    const spellLine = (gSpells?.list || []).map(x => `${x.icon ? `<img src="${esc(iconSrc(x.icon))}" alt="">` : ''}${esc(x.name)}`).join(' + ');
    const coreLine = (gBuild?.core || []).map(it => `${it.icon ? `<img src="${esc(iconSrc(it.icon))}" alt="">` : ''}${esc(it.name)}`).join(' → ');
    const bootsLine = gBuild?.boots?.name ? `${gBuild.boots.icon ? `<img src="${esc(iconSrc(gBuild.boots.icon))}" alt="">` : ''}${esc(gBuild.boots.name)}` : '';
    const starterLine = (gBuild?.starter || []).map(x => esc(x.name)).join(' + ');
    const oppHtml = (g.lane?.opponents || []).map(o => `<span class="bpc-guide-opp"><img src="${esc(iconSrc(o.portrait))}" alt="">${esc(o.name)}</span>`).join('');
    const tweakHtml = (g.tweaks || []).map(t => `<div class="bpc-guide-tweak"><span class="bpc-guide-tag">${esc(t.label || '调整')}</span><em>${(t.icons || []).filter(Boolean).map(ic => `<img src="${esc(iconSrc(ic.icon))}" alt="">`).join('')}${esc(t.text || '')}</em></div>`).join('');
    const laneTipHtml = (g.laneTips || []).filter(t => t.text).map(t => `<p class="bpc-note bpc-guide-tip"><b>${esc(t.name)}${t.level ? ` · ${esc(t.level)}` : ''}</b>${esc(t.text)}</p>`).join('');
    out.innerHTML = `${headerHtml}
      <section class="bpc-block bpc-guide">
        <div class="bpc-hero"><img src="${esc(iconSrc(g.champion.portrait))}" alt=""><div><small>已锁定 · 攻略简要${g.lane?.label ? ` · 我方${esc(g.lane.label)}` : ''}</small><strong>${esc(g.champion.name)}</strong><span>${esc(g.champion.epithet || '')}</span></div></div>
        <div class="bpc-guide-lane"><span class="bpc-guide-label">对线</span>${oppHtml || `<span class="bpc-guide-nolane">${esc(g.lane?.text || '对线英雄未亮')}</span>`}</div>
        <div class="bpc-build">
          <div class="bpc-buildline"><span>加点</span><em>${gSkill?.main ? `<b class="bpc-guide-main">主升</b> ` : ''}${esc(skillLine)}${gSkill?.tip ? `<i class="bpc-guide-sub">${esc(gSkill.tip)}</i>` : ''}</em></div>
          ${runeMain ? `<div class="bpc-buildline"><span>符文</span><em>${runeMain}${runeDetail ? `<i class="bpc-guide-sub">${runeDetail}</i>` : ''}</em></div>` : ''}
          ${spellLine ? `<div class="bpc-buildline"><span>双招</span><em>${spellLine}</em></div>` : ''}
          ${coreLine ? `<div class="bpc-buildline"><span>出装</span><em>${coreLine}${bootsLine ? `<i class="bpc-guide-sub">鞋子：${bootsLine}${starterLine ? `；出门：${starterLine}` : ''}</i>` : (starterLine ? `<i class="bpc-guide-sub">出门：${starterLine}</i>` : '')}</em></div>` : ''}
          ${tweakHtml}
        </div>
        ${laneTipHtml}
      </section>
      <p class="bpc-foot">${esc(g.basis || '')}</p>`;
    return;
  }

  out.innerHTML = `${headerHtml}
    ${banHtml}
    ${recHtml}
    ${ownHtml}
    ${noteHtml}
    <p class="bpc-foot">${esc(coach.disclaimer || '只读客户端已公开的选人信息；未亮的对手不会猜测。')}</p>`;
}

/* ---------- 首页等待 / 实时面板 ---------- */
function renderHomeLoadError(message) {
  const out = $('homeClient'); if (!out) return;
  homeClientSig = 'init-error';
  out.innerHTML = `<section class="hmp-card is-error"><span class="hmp-wait-icon" data-ui-icon="plug" aria-hidden="true"></span><p class="hmp-eyebrow">GAME CLIENT · 读取失败</p><h3 class="hmp-title">教练界面没有成功加载</h3><p class="hmp-desc">${esc(message || '请关闭后重新从桌面快捷方式打开教练。')}</p></section>`;
}
function emptyHomeHistory() {
  return { games: [], wins: 0, losses: 0, winRate: 0 };
}
function homeRankHtml(mode, rank, unavailable) {
  if (mode === 'aram') {
    return `<div class="hmp-rank-empty"><span class="hmp-rank-empty-mark" aria-hidden="true">◇</span><div class="hmp-rank-empty-text"><strong>不设段位</strong><p>海克斯大乱斗不参与排位，这里只统计该模式的最近战绩。</p></div></div>`;
  }
  if (!rank) {
    return unavailable
      ? `<div class="hmp-rank-empty is-error"><span class="hmp-rank-empty-mark" aria-hidden="true">!</span><div class="hmp-rank-empty-text"><strong>段位暂时读取失败</strong><p>稍后会自动重试，不影响查看最近战绩。</p></div></div>`
      : `<div class="hmp-rank-empty"><span class="hmp-rank-empty-mark" aria-hidden="true">◇</span><div class="hmp-rank-empty-text"><strong>本赛季尚未定级</strong><p>完成定级赛后，这里会显示当前段位与胜点。</p></div></div>`;
  }
  const tier = String(rank.tier || '').toUpperCase();
  const tierKey = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'].includes(tier) ? tier.toLowerCase() : 'unranked';
  const tierLabel = String(rank.tierLabel || rank.tier || '未定级');
  const division = String(rank.division || '').toUpperCase();
  const leaguePoints = Math.max(0, Number(rank.leaguePoints) || 0);
  const wins = Math.max(0, Number(rank.wins) || 0);
  const losses = Math.max(0, Number(rank.losses) || 0);
  const total = wins + losses;
  const winRate = total ? Math.round((wins / total) * 100) : 0;
  const provisional = rank.provisional ? ' · 定级赛进行中' : '';
  const stale = unavailable ? '<p class="hmp-notice">段位暂时未更新，显示上次读取结果。</p>' : '';
  const crest = tierKey === 'unranked'
    ? `<span class="hmp-rank-crest is-fallback" data-tier="${tierKey}" aria-hidden="true"><b>◆</b></span>`
    : `<span class="hmp-rank-crest" data-tier="${tierKey}" aria-hidden="true"><img class="hmp-rank-emblem" src="/assets/ranks/${tierKey}.png" alt="" draggable="false" decoding="async"></span>`;
  const tierOrder = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
  const tierNames = { IRON: '黑铁', BRONZE: '青铜', SILVER: '白银', GOLD: '黄金', PLATINUM: '铂金', EMERALD: '翡翠', DIAMOND: '钻石', MASTER: '超凡大师', GRANDMASTER: '傲世宗师', CHALLENGER: '最强王者' };
  const divisionIndex = { IV: 0, III: 1, II: 2, I: 3 };
  const tierIndex = tierOrder.indexOf(tier);
  let nextHtml = '';
  if (tierIndex >= 0 && tierIndex < tierOrder.length - 1) {
    const nextTier = tierOrder[tierIndex + 1];
    const nextKey = nextTier.toLowerCase();
    const nextLabel = tierNames[nextTier] || nextTier;
    const nextDivision = tierIndex <= 5 ? 'IV' : '';
    const nextName = `${nextLabel}${nextDivision ? ` ${nextDivision}` : ''}`;
    let remaining = -1;
    let why = '';
    if (tierIndex <= 6) {
      if (division && Object.prototype.hasOwnProperty.call(divisionIndex, division)) {
        remaining = Math.max(0, Math.ceil((4 - divisionIndex[division]) * 100 - leaguePoints));
      }
    } else if (nextTier === 'GRANDMASTER') {
      remaining = Math.max(0, Math.ceil(400 - leaguePoints));
    } else if (nextTier === 'CHALLENGER') {
      remaining = Math.max(0, Math.ceil(500 - leaguePoints));
    }
    if (remaining >= 0) {
      const reached = remaining <= 0;
      if (tierIndex <= 6) why = `晋级${nextName}还需 ${remaining} 胜点`;
      else if (nextTier === 'GRANDMASTER') why = reached
        ? `已过 400 胜点分数线；还需高于赛区最低宗师的胜点才能晋级${nextName}`
        : `晋级${nextName}还需 ${remaining} 胜点（至少 400 胜点，且高于赛区最低宗师）`;
      else why = reached
        ? `已过 500 胜点分数线；还需高于赛区最低王者的胜点才能晋级${nextName}`
        : `晋级${nextName}还需 ${remaining} 胜点（至少 500 胜点，且高于赛区最低王者）`;
      const noteText = reached ? '已过分数线 · 看排名' : `还差 ${remaining} 胜点`;
      nextHtml = `<span class="hmp-rank-next" data-next-tier="${nextKey}" title="${esc(why)}"><img class="hmp-rank-next-emblem" src="/assets/ranks/${nextKey}.png" alt="" draggable="false" decoding="async"><span class="hmp-rank-next-body"><span class="hmp-rank-next-label">下一段位 <strong>${esc(nextName)}</strong></span><span class="hmp-rank-next-note${reached ? ' is-reached' : ''}">${esc(noteText)}</span></span></span>`;
    }
  } else if (tierIndex === tierOrder.length - 1) {
    nextHtml = '<span class="hmp-rank-next is-max"><span class="hmp-rank-next-body"><span class="hmp-rank-next-label">已达最高段位</span></span></span>';
  }
  return `<div class="hmp-rank-main">${crest}<div class="hmp-rank-info"><div class="hmp-rank-tierline"><strong class="hmp-rank-tier">${esc(tierLabel)}${division ? ` <em>${esc(division)}</em>` : ''}</strong><span class="hmp-rank-lp">${leaguePoints} <small>胜点</small></span>${nextHtml}</div><p class="hmp-rank-sub">本赛季当前段位${provisional}</p></div></div><div class="hmp-rank-stats"><span><b>${wins}</b> 胜</span><span><b>${losses}</b> 负</span><span><b>${winRate}%</b> 胜率</span></div>${stale}`;
}
function homeHistoryHtml(mode, entry, unavailable) {
  const games = Array.isArray(entry?.games) ? entry.games.slice(0, 5) : [];
  const wins = Math.max(0, Number(entry?.wins) || 0);
  const losses = Math.max(0, Number(entry?.losses) || 0);
  const winRate = Math.max(0, Number(entry?.winRate) || 0);
  const modeLabel = HOME_MODE_LABELS[mode] || '该模式';
  let body;
  if (!games.length) {
    body = unavailable
      ? '<div class="hmp-empty is-error"><strong>最近战绩暂时读取失败</strong><span>稍后会自动重试，不影响查看账号与段位。</span></div>'
      : `<div class="hmp-empty"><strong>最近 20 场内没有该模式战绩</strong><span>只统计最近 20 场对局中的${esc(modeLabel)}；打完下一场后会更新。</span></div>`;
  } else {
    const rows = games.map(g => {
      const icon = g.championIcon
        ? `<img class="hmp-champ" src="${esc(iconSrc(g.championIcon))}" alt="">`
        : '<span class="hmp-champ hmp-champ-fallback">?</span>';
      const meta = [g.modeLabel, g.durationText].filter(Boolean).map(v => esc(v)).join(' · ');
      return `<div class="hmp-game">${icon}<div class="hmp-game-id"><strong>${esc(g.championName || '未知英雄')}</strong><small>${meta}</small></div><div class="hmp-kda">${esc(g.kills ?? 0)} / ${esc(g.deaths ?? 0)} / ${esc(g.assists ?? 0)}<small>补刀 ${esc(g.cs ?? 0)}</small></div><span class="hmp-result ${g.win ? 'win' : 'lose'}">${g.win ? '胜' : '负'}</span></div>`;
    }).join('');
    body = `<div class="hmp-games">${rows}</div>${unavailable ? '<p class="hmp-notice">最近战绩暂时未更新，显示上次读取结果。</p>' : ''}`;
  }
  return `<div class="hmp-history-meta"><span>${wins} 胜 ${losses} 负</span><span class="hmp-winrate">胜率 ${winRate}%</span></div>${body}`;
}
function setHomeMode(mode) {
  if (!HOME_MODE_LABELS[mode]) return;
  homeMode = mode;
  const out = $('homeClient'); if (!out) return;
  out.querySelectorAll('[data-home-mode]').forEach(btn => {
    const active = btn.dataset.homeMode === mode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.setAttribute('tabindex', active ? '0' : '-1');
  });
  out.querySelectorAll('[data-home-panel]').forEach(panel => { panel.hidden = panel.dataset.homePanel !== mode; });
  const label = HOME_MODE_LABELS[mode];
  out.querySelectorAll('[data-home-label]').forEach(el => { el.textContent = label; });
}
function renderHomeClient(state) {
  const out = $('homeClient'); if (!out) return;
  const client = state?.client || { connected: false, reason: 'no-client' };
  const sig = state ? JSON.stringify(client) : 'loading';
  if (sig === homeClientSig) return;
  homeClientSig = sig;
  if (!HOME_MODE_LABELS[homeMode]) homeMode = 'solo';
  if (!client.connected) {
    const notLogged = client.reason === 'not-logged-in';
    const unavailable = client.reason === 'unavailable';
    const hasDetail = notLogged || unavailable;
    const eyebrow = notLogged ? '等待登录' : unavailable ? '暂时不可用' : '等待连接';
    const title = notLogged ? '等待客户端登录' : unavailable ? '暂时无法读取客户端' : '等待游戏客户端启动';
    const desc = notLogged ? '已连接到本机客户端，登录账号后这里会自动显示你的账号信息、段位和最近战绩。'
      : unavailable ? '本机客户端已启动，但账号信息暂时没有读到。稍后会自动重试。'
      : '启动英雄联盟客户端并登录后，这里会自动显示你的账号头像、段位和最近战绩。';
    const status = notLogged ? '等待登录' : unavailable ? '等待重试' : '正在等待客户端';
    out.innerHTML = `<section class="hmp-card is-waiting"><span class="hmp-wait-icon" data-ui-icon="plug" aria-hidden="true"></span><p class="hmp-eyebrow">GAME CLIENT · ${eyebrow}</p><h3 class="hmp-title">${title}</h3>${hasDetail ? `<p class="hmp-desc">${desc}</p><div class="hmp-wait-row"><span class="hmp-wait-pill"><i></i>${status}</span><span class="hmp-wait-note">只读本机 · 无需登录</span></div>` : ''}</section>`;
    return;
  }
  const s = client.summoner || {};
  const name = String(s.name || '召唤师');
  const tag = s.tagLine ? `<small>#${esc(s.tagLine)}</small>` : '';
  const level = Number(s.level) || 0;
  const sub = level > 0 ? `<p class="hmp-sub">Lv. ${level}</p>` : '';
  const iconId = Number(s.profileIconId) || 0;
  const avatar = iconId > 0
    ? `<img class="hmp-avatar" src="/api/client/icon?id=${iconId}" alt="">`
    : '<span class="hmp-avatar-fallback" data-ui-icon="user" aria-hidden="true"></span>';
  const legacyRecent = client.recent && Array.isArray(client.recent.games) ? client.recent : null;
  const hasStructuredHistory = Boolean(client.history && typeof client.history === 'object');
  const history = hasStructuredHistory
    ? client.history
    : { solo: legacyRecent || emptyHomeHistory(), flex: emptyHomeHistory(), aram: emptyHomeHistory() };
  const ranks = client.ranks && typeof client.ranks === 'object' ? client.ranks : null;
  const rankedUnavailable = ranks ? Boolean(client.rankedUnavailable) : true;
  const historyUnavailable = hasStructuredHistory ? Boolean(client.historyUnavailable) : false;
  const modeButtons = HOME_MODES.map(mode => {
    const active = mode.id === homeMode;
    return `<button class="hmp-mode-btn${active ? ' is-active' : ''}" type="button" data-home-mode="${mode.id}" aria-pressed="${active}" aria-controls="homeRank-${mode.id} homeHistory-${mode.id}" tabindex="${active ? '0' : '-1'}">${esc(mode.label)}</button>`;
  }).join('');
  const rankPanels = HOME_MODES.map(mode => `<div class="hmp-panel" id="homeRank-${mode.id}" data-home-panel="${mode.id}"${mode.id === homeMode ? '' : ' hidden'}>${homeRankHtml(mode.id, ranks?.[mode.id] || null, rankedUnavailable)}</div>`).join('');
  const historyPanels = HOME_MODES.map(mode => `<div class="hmp-history-panel" id="homeHistory-${mode.id}" data-home-panel="${mode.id}"${mode.id === homeMode ? '' : ' hidden'}>${homeHistoryHtml(mode.id, history?.[mode.id], historyUnavailable)}</div>`).join('');
  out.innerHTML = `<div class="hmp-modebar"><div class="hmp-modes" role="group" aria-label="切换主页模式">${modeButtons}</div><span class="hmp-mode-hint">切换段位与最近战绩</span></div><div class="hmp-grid"><section class="hmp-card hmp-account" aria-label="账号信息"><div class="hmp-account-top"><p class="hmp-eyebrow">SUMMONER · 账号信息</p><span class="hmp-status"><i></i>客户端已启动</span></div><div class="hmp-head">${avatar}<div class="hmp-id"><h3 class="hmp-name">${esc(name)}${tag}</h3>${sub}</div></div><p class="hmp-account-note">只读本机客户端 · 头像经同源代理，不读取其他信息</p></section><section class="hmp-card hmp-rank" aria-label="段位"><div class="hmp-rank-head"><p class="hmp-eyebrow">RANKED · 段位</p><span class="hmp-rank-mode" data-home-label>${esc(HOME_MODE_LABELS[homeMode])}</span></div>${rankPanels}</section></div><section class="hmp-card hmp-history" aria-label="历史战绩"><div class="hmp-recent-head"><div class="hmp-history-titlewrap"><p class="hmp-eyebrow">MATCH HISTORY · 历史战绩</p><h3 class="hmp-recent-title">最近 5 场战绩 <span class="hmp-history-mode" data-home-label>${esc(HOME_MODE_LABELS[homeMode])}</span></h3></div></div>${historyPanels}<p class="hmp-foot">仅读取本机客户端已公开的账号、段位与最近 20 场战绩，不上传；每个模式展示最近 5 场。</p></section>`;
  const modeButtonEls = Array.from(out.querySelectorAll('[data-home-mode]'));
  modeButtonEls.forEach((btn, index) => {
    btn.addEventListener('click', () => setHomeMode(btn.dataset.homeMode));
    btn.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      let next = index;
      if (event.key === 'ArrowLeft') next = (index - 1 + modeButtonEls.length) % modeButtonEls.length;
      else if (event.key === 'ArrowRight') next = (index + 1) % modeButtonEls.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = modeButtonEls.length - 1;
      const target = modeButtonEls[next];
      target.focus();
      setHomeMode(target.dataset.homeMode);
    });
  });
  out.querySelectorAll('img.hmp-avatar').forEach(img => img.addEventListener('error', () => {
    const span = document.createElement('span'); span.className = 'hmp-avatar-fallback'; span.setAttribute('data-ui-icon', 'user'); span.setAttribute('aria-hidden', 'true'); img.replaceWith(span);
  }, { once: true }));
  out.querySelectorAll('img.hmp-champ').forEach(img => img.addEventListener('error', () => {
    const span = document.createElement('span'); span.className = 'hmp-champ hmp-champ-fallback'; span.textContent = '?'; img.replaceWith(span);
  }, { once: true }));
  out.querySelectorAll('img.hmp-rank-emblem').forEach(img => img.addEventListener('error', () => {
    const crest = img.closest('.hmp-rank-crest'); if (!crest) return;
    crest.classList.add('is-fallback'); crest.innerHTML = '<b>◆</b>';
  }, { once: true }));
  out.querySelectorAll('img.hmp-rank-next-emblem').forEach(img => img.addEventListener('error', () => {
    img.remove();
  }, { once: true }));
}
function updateIdle() {
  const state = serverState;
  const title = $('realStatusTitle'), text = $('realStatusText');
  if (!title || !text) return;
  if (!state || state.status === 'waiting') {
    title.textContent = '正在等待你的对局'; text.textContent = '进入召唤师峡谷后自动开始读取，无需登录或填写游戏账号。若游戏以无边框窗口运行，可以把它放到第二屏或置顶。';
  } else if (state.status === 'unsupported') {
    title.textContent = '当前对局不在教练支持范围'; text.textContent = state.message || '请进入召唤师峡谷单双排或普通队 ADC 对局。';
  } else if (state.mode === 'auto' && state.lastReport) {
    title.textContent = '上一局复盘已保存在本机'; text.textContent = '进入下一场对局会自动开始新记录。';
  }
}
function syncLive() {
  const state = serverState; if (!state) return;
  // 闪现估算：先同步后端权威快照（同会话按版本丢弃旧状态，换局自动替换），再决定是否显示。
  if (flashClient && state.flash) flashClient.syncFromServer(state.flash);
  // 主窗口「双招冷却追踪」板块：始终随服务端状态刷新（含无对局时的本地兜底计时）。
  renderFlashTracker();
  const showLive = ['connected', 'demo', 'demo-ended'].includes(state.status) && Boolean(state.snapshot);
  $('idlePanel').hidden = showLive; $('livePanel').hidden = !showLive;
  const flashDock = $('flashDock');
  const showFlash = showLive && state.status !== 'demo-ended' && Boolean(state.flash?.sessionId);
  if (flashDock) flashDock.hidden = !showFlash;
  if (!showLive) { updateIdle(); return; }
  if (showFlash) { renderFlashTargets(); renderFlashList(); updateFlashClocks(); }
  const sig = JSON.stringify([state.mode, state.status, state.snapshot.gameTime, state.snapshot.own?.hpPct, state.snapshot.own?.manaPct, state.snapshot.own?.gold, state.snapshot.own?.level, state.snapshot.own?.scores, state.snapshot.own?.items?.map(i => [i.id, i.count]), state.feed?.length, state.timers, state.demoProgress, state.nowPlan?.tone, state.nowPlan?.title, state.nowPlan?.detail, state.nowPlan?.steps, state.marks?.map(m => [m.id, m.ready]), state.snapshot.shop?.currentGold, state.snapshot.shop?.build_path?.map(p => [p.id, p.owned]), state.snapshot.shop?.next_recommended_buy && [state.snapshot.shop.next_recommended_buy.item_id, state.snapshot.shop.next_recommended_buy.item_name, state.snapshot.shop.next_recommended_buy.gold_needed, state.snapshot.shop.next_recommended_buy.is_completed_item], state.snapshot.shop?.complete, state.snapshot.shop?.note, state.snapshot.shop?.situation && [state.snapshot.shop.situation.averageArmor, state.snapshot.shop.situation.maxArmor, state.snapshot.shop.situation.armorPressure, state.snapshot.shop.situation.promoted?.join(',')], state.snapshot.shop?.source?.fetchedAt, shopOpen, state.snapshot.enemyWatch?.length, state.skillAdvice?.nextKey, state.skillAdvice?.level, state.skillAdvice?.justLevelled, state.assistant]);
  if (sig !== liveSignature) { liveSignature = sig; renderLive(); }
  else updateMarkClocks();
}
function updateMarkClocks() {
  document.querySelectorAll('[data-mark-ready]').forEach(el => {
    const delta = Math.max(0, Number(el.dataset.markReady) - Date.now());
    const row = el.closest('.mark-live-row');
    const chip = el.closest('[data-mark-skill]');
    const container = row || chip;
    if (!container) return;
    if (delta <= 0) {
      container.classList.remove('is-cooling'); container.classList.add('is-ready');
      el.textContent = row ? '已转好（估算）' : '估算转好';
    } else {
      container.classList.remove('is-ready'); container.classList.add('is-cooling');
      el.textContent = `还剩 ${fmtClock(Math.ceil(delta / 1000))}`;
    }
  });
}

/* ---------- 敌方召唤师技能冷却估算（玩家上报后的估算器；后端 /api/flash 为唯一权威状态） ---------- */
const FLASH_LANE_LABELS = { TOP: '上单', JUNGLE: '打野', MIDDLE: '中单', BOTTOM: '下路', UTILITY: '辅助' };
function flashTargetDefs() {
  const snap = serverState?.snapshot; if (!snap) return [];
  const enemies = Array.isArray(snap.enemies) ? snap.enemies : [];
  const watchList = Array.isArray(snap.enemyWatch) ? snap.enemyWatch : [];
  const defs = [];
  for (const enemy of enemies) {
    if (!enemy) continue;
    const watch = watchList.find(w => w && (String(w.unitKey) === String(enemy.championId) || String(w.championId) === String(enemy.championId) || (enemy.apiId && (String(w.apiId) === String(enemy.apiId) || String(w.unitKey) === String(enemy.apiId)))));
    const value = watch?.unitKey ? String(watch.unitKey) : String(enemy.championId ?? enemy.apiId ?? '');
    if (!value) continue;
    const summoners = Array.isArray(watch?.summoners) ? watch.summoners : [];
    const spells = [];
    for (const s of summoners) {
      if (!s) continue;
      const key = canonicalSpell(s);
      if (!key || spells.some(item => item.key === key)) continue;
      const icon = (typeof s === 'object' && (s.icon || s.spellIcon)) || '';
      const baseCooldownSec = (typeof s === 'object' && Number(s.cooldownSec) > 0) ? Number(s.cooldownSec) : null;
      spells.push({ key, name: key, icon: String(icon || ''), baseCooldownSec });
    }
    const name = enemy.name || watch?.name || '敌方英雄';
    const lane = FLASH_LANE_LABELS[String(enemy.position || '').toUpperCase()] || '分路未知';
    const usable = spells.length > 0;
    const reason = usable ? '' : '技能信息不完整 · 不创建计时';
    defs.push({ value, name, lane, usable, spells, label: usable ? `${name} · ${lane}` : `${name} · ${lane}（${reason}）` });
  }
  return defs;
}
function renderFlashTargets() {
  const sel = $('flashTarget'); if (!sel) return;
  const defs = flashTargetDefs();
  const sig = JSON.stringify(defs);
  if (sig !== flashTargetsSig) {
    flashTargetsSig = sig;
    const previous = sel.value;
    sel.innerHTML = defs.length
      ? defs.map(d => `<option value="${esc(d.value)}"${d.usable ? '' : ' disabled'}>${esc(d.label)}</option>`).join('')
      : '<option value="" disabled>当前没有可确认的敌方目标</option>';
    const keep = defs.find(d => d.value === previous && d.usable);
    const firstUsable = defs.find(d => d.usable);
    if (keep) sel.value = keep.value;
    else if (firstUsable) sel.value = firstUsable.value;
    else sel.selectedIndex = defs.length ? 0 : -1;
    flashSpellsSig = '';
  }
  const def = defs.find(d => d.value === sel.value) || null;
  const spellSel = $('flashSpell');
  if (spellSel) {
    const spells = def?.usable ? def.spells : [];
    const spellSig = JSON.stringify([sel.value, spells]);
    if (spellSig !== flashSpellsSig) {
      flashSpellsSig = spellSig;
      const prevSpell = spellSel.value;
      spellSel.innerHTML = spells.length
        ? spells.map(s => `<option value="${esc(s.key)}">${esc(s.name)}</option>`).join('')
        : '<option value="" disabled>先选择敌方目标</option>';
      if (spells.some(s => s.key === prevSpell)) spellSel.value = prevSpell;
      else if (spells.some(s => s.key === '闪现')) spellSel.value = '闪现';
      else if (spells.length) spellSel.value = spells[0].key;
      else spellSel.selectedIndex = -1;
    }
  }
  const chosenSpell = spellSel?.options?.[spellSel.selectedIndex];
  const spellUsable = Boolean(chosenSpell && !chosenSpell.disabled && chosenSpell.value);
  const chosen = sel.options[sel.selectedIndex];
  const usable = Boolean(chosen && !chosen.disabled && chosen.value);
  const rawClock = Number(serverState?.snapshot?.gameTime);
  const hasClock = Number.isFinite(rawClock) && rawClock > 0;
  const btn = $('flashReportBtn');
  if (btn) {
    btn.disabled = !usable || !spellUsable || !hasClock || Boolean(flashClient?.isReportBusy());
    btn.title = hasClock ? '' : '尚未读取到游戏时间（gameData.gameTime），暂不能创建计时。';
  }
  const hint = $('flashBaseHint');
  const spellBase = def?.spells?.find(s => s.key === chosenSpell?.value)?.baseCooldownSec;
  const fallbackBase = chosenSpell?.value === '闪现' ? (Number(flashClient?.getState()?.baseCooldownSec) || 300) : (spellBase || '技能基础值');
  if (hint) hint.textContent = String(fallbackBase);
  const clockHint = $('flashClockHint');
  if (clockHint) {
    clockHint.hidden = hasClock;
    clockHint.textContent = hasClock ? '' : '尚未读取到游戏时间（gameData.gameTime）：倒计时必须在游戏时钟就绪后才能开始。';
  }
}
function showFlashMsg(message, isError = false) {
  const el = $('flashMsg'); if (!el) return;
  const text = String(message || '').trim(); if (!text) { el.hidden = true; el.textContent = ''; return; }
  el.textContent = text;
  el.classList.toggle('is-error', Boolean(isError));
  el.hidden = false;
  clearTimeout(flashMsgTimer);
  flashMsgTimer = setTimeout(() => { el.hidden = true; }, 5200);
}
function renderFlashList(force = false) {
  const list = $('flashList'); if (!list || !flashClient) return;
  const flash = flashClient.getState();
  const timers = Array.isArray(flash.timers) ? flash.timers.slice().sort((a, b) => (Number(a.readyAtGameTime) || 0) - (Number(b.readyAtGameTime) || 0) || a.expiresAt - b.expiresAt || a.reportedAt - b.reportedAt) : [];
  const sig = JSON.stringify([flash.sessionId, flash.version, flash.gameTime, timers.map(t => [t.id, t.revision, t.adjustCount, t.adjustCountTotal, t.manualAdjustmentSec, t.readyAckAt, t.expiresAt, t.readyAtGameTime, t.hideAtGameTime, t.spellKey, t.spellName, t.spellIcon, t.sourceLabel, t.basis, t.lastChangedAt, flashClient.isRecordPending(t.id)])]);
  if (!force && sig === flashListSig) return;
  flashListSig = sig;
  const now = Date.now();
  const readyHoldSec = Math.max(1, Math.round((Number(flash.readyDisplayMs) || 5000) / 1000));
  const rows = [];
  for (const t of timers) {
    const view = flashTimerView(t, now, flash);
    if (view.hidden) continue;
    const pending = Boolean(flashClient.isRecordPending(t.id));
    const name = t.championName || '敌方英雄';
    const spellName = t.spellName || t.spellKey || '闪现';
    const lane = t.laneLabel || FLASH_LANE_LABELS[String(t.position || '').toUpperCase()] || '分路未知';
    const portrait = iconSrc(t.portrait);
    const avatar = portrait
      ? `<img class="flash-avatar" src="${esc(portrait)}" alt="" draggable="false">`
      : `<span class="flash-avatar flash-avatar-fallback" aria-hidden="true">${esc(String(name).slice(0, 1) || '?')}</span>`;
    const spellIcon = iconSrc(t.spellIcon);
    const spellBadge = spellIcon
      ? `<img class="flash-spell-icon" src="${esc(spellIcon)}" alt="${esc(spellName)}" draggable="false">`
      : `<span class="flash-spell-icon flash-spell-fallback" aria-hidden="true">${esc(spellName.slice(0, 1))}</span>`;
    const sourceLabel = t.sourceLabel || (t.source === 'scoreboard' ? '计分板上报' : (t.source === 'voice' ? '语音上报' : (t.source === 'chat' ? '聊天播报' : '玩家上报')));
    const adj = Number(t.manualAdjustmentSec) || 0;
    const adjHtml = adj ? `<span class="flash-adj">已手动${adj > 0 ? '延后' : '提前'} ${Math.abs(adj)} 秒</span>` : '';
    const showPlus = Number(t.adjustCount) > 0 && !view.ready;
    const cls = `${view.ready ? 'is-ready' : view.urgent ? 'is-urgent' : 'is-cooling'}${pending ? ' is-pending' : ''}`;
    rows.push(`<div class="flash-row" data-flash-row="${esc(t.id)}" data-flash-urgent-sec="${esc(flash.urgentSec)}">
      <button type="button" class="flash-hit" data-flash-adjust="-10" ${view.ready || !t.canAdjust || pending ? 'disabled' : ''} title="${view.ready ? '预计已可用，不能再提前' : '点击这一行：如果刚才估算偏晚，把预计可用时间提前 10 秒（估算）'}">
        ${avatar}
        ${spellBadge}
        <span class="flash-who"><strong>${esc(name)} · ${esc(spellName)}</strong><small>${esc(lane)} · ${esc(sourceLabel)} · 估算</small></span>
        <span class="flash-clock-box">
          <span class="flash-clock-main" data-flash-clock>${view.ready ? 'UP · 预计可用' : esc(view.clock)}</span>
          <small class="flash-clock-cap" data-flash-clock-cap>${view.ready ? `约 ${readyHoldSec} 秒后自动收起 · 估算` : '后预计可用 · 估算'}</small>
        </span>
        ${view.ready ? '' : '<span class="flash-hit-hint">点击提前 10 秒</span>'}
      </button>
      <div class="flash-row-actions">
        ${showPlus ? `<button type="button" class="btn ghost flash-plus" data-flash-adjust="10" ${!t.canExtend || pending ? 'disabled' : ''} title="${t.canExtend ? '抵消刚才减多了：把预计可用时间延后 10 秒（估算）' : '已经到本次冷却的上限，不能再延后'}">+10s</button>` : ''}
        <button type="button" class="btn ghost flash-clear" data-flash-clear="${esc(t.id)}" data-ui-icon="close" ${pending ? 'disabled' : ''} title="关闭并清除这条${esc(spellName)}估算计时" aria-label="清除 ${esc(name)} 的${esc(spellName)}估算计时"></button>
      </div>
      <p class="flash-basis">${esc(t.basis || `${sourceLabel} · ${spellName}估算`)}${adjHtml}</p>
      <p class="flash-source">${t.unknownHaste ? '未计入符文/装备急速，实际可用时间可能更早，以游戏内为准。' : (t.precision === 'exact' ? '采用你提供的精确信息，优先于默认估算。' : '按你提供的急速 H 估算；未计入其他未知符文/装备。')}</p>
    </div>`);
  }
  list.innerHTML = rows.join('');
  const empty = $('flashEmpty');
  if (empty) {
    empty.hidden = rows.length > 0;
    empty.textContent = rows.length ? '' : '还没有上报。敌方交出召唤师技能后，在上方选择目标与技能并记录；计时只在你上报后开始估算。';
  }
  const clearAll = $('flashClearAllBtn');
  if (clearAll) clearAll.disabled = timers.length === 0;
  updateFlashClocks();
}
function updateFlashClocks() {
  if (!flashClient) return;
  const flash = flashClient.getState();
  const now = Date.now();
  const readyHoldSec = Math.max(1, Math.round((Number(flash.readyDisplayMs) || 5000) / 1000));
  document.querySelectorAll('#flashList [data-flash-row]').forEach(row => {
    const timer = flash.timers.find(t => t.id === row.dataset.flashRow);
    if (!timer) { row.hidden = true; return; }
    const view = flashTimerView(timer, now, flash);
    if (view.hidden) { row.hidden = true; return; }
    row.hidden = false;
    row.classList.toggle('is-ready', view.ready);
    row.classList.toggle('is-urgent', !view.ready && view.urgent);
    row.classList.toggle('is-cooling', !view.ready && !view.urgent);
    const main = row.querySelector('[data-flash-clock]');
    const cap = row.querySelector('[data-flash-clock-cap]');
    if (main) main.textContent = view.ready ? 'UP · 预计可用' : view.clock;
    if (cap) cap.textContent = view.ready ? `约 ${readyHoldSec} 秒后自动收起 · 估算` : '后预计可用 · 估算';
    const box = row.querySelector('.flash-clock-box');
    if (box) {
      let badge = box.querySelector('.flash-urgent-badge');
      if (!view.ready && view.urgent) {
        if (!badge) { badge = document.createElement('span'); badge.className = 'flash-urgent-badge'; badge.textContent = `≤ ${flash.urgentSec} 秒`; box.prepend(badge); }
      } else if (badge) badge.remove();
    }
    const hit = row.querySelector('.flash-hit');
    const pendingNow = Boolean(flashClient.isRecordPending(timer.id));
    if (hit) hit.disabled = view.ready || !timer.canAdjust || pendingNow;
    const plus = row.querySelector('.flash-plus');
    if (plus) {
      plus.hidden = view.ready;
      plus.style.display = view.ready ? 'none' : '';
      plus.disabled = view.ready || !timer.canExtend || pendingNow;
    }
    const hint = row.querySelector('.flash-hit-hint');
    if (hint) {
      hint.hidden = view.ready;
      hint.style.display = view.ready ? 'none' : '';
    }
  });
}
function submitFlashReport(event) {
  event?.preventDefault?.();
  if (!flashClient) return;
  const sel = $('flashTarget');
  const chosen = sel?.options?.[sel.selectedIndex];
  if (!chosen || chosen.disabled || !chosen.value) { showFlashMsg('请选择一个可确认的敌方目标，未创建计时。', true); return; }
  const spellSel = $('flashSpell');
  const chosenSpell = spellSel?.options?.[spellSel.selectedIndex];
  if (!spellSel || !chosenSpell || chosenSpell.disabled || !chosenSpell.value) { showFlashMsg('请选择要计时的召唤师技能，未创建计时。', true); return; }
  const rawClock = Number(serverState?.snapshot?.gameTime);
  if (!Number.isFinite(rawClock) || rawClock <= 0) { showFlashMsg('尚未读取到游戏时间（gameData.gameTime），无法创建计时。', true); return; }
  const payload = { enemyId: chosen.value, spellKey: chosenSpell.value, source: 'manual' };
  const agoRaw = String($('flashAgo')?.value ?? '').trim();
  const hasteRaw = String($('flashHaste')?.value ?? '').trim();
  const exactRaw = String($('flashExact')?.value ?? '').trim();
  if (hasteRaw !== '' && exactRaw !== '') { showFlashMsg('已知急速 H 与精确剩余秒数只能填一项：有精确信息时不必再用估算公式。', true); return; }
  if (agoRaw !== '') {
    const ago = Number(agoRaw);
    if (!Number.isFinite(ago) || ago < 0 || ago > 3600) { showFlashMsg('“发生在多少秒前”需要是 0 到 3600 之间的数字（补报时已过去的秒数会被扣掉）。', true); return; }
    if (ago > 0) payload.agoSeconds = ago;
  }
  if (hasteRaw !== '') {
    const haste = Number(hasteRaw);
    if (!Number.isFinite(haste) || haste < 0 || haste > 1000) { showFlashMsg('急速 H 需要是 0 到 1000 之间的数字；不确定就留空，按 300 秒估算。', true); return; }
    payload.haste = haste; payload.hasteSource = 'manual';
  }
  if (exactRaw !== '') {
    const remaining = Number(exactRaw);
    if (!Number.isFinite(remaining) || remaining <= 0 || remaining > 3600) { showFlashMsg('精确剩余秒数需要是 1 到 3600 之间的数字。', true); return; }
    payload.remainingSec = remaining;
  }
  flashClient.report(payload).then(res => {
    if (!res?.ok) return;
    if ($('flashAgo')) $('flashAgo').value = '';
    if ($('flashHaste')) $('flashHaste').value = '';
    if ($('flashExact')) $('flashExact').value = '';
    showFlashMsg(res.response?.message || `已记录${chosenSpell.value}（估算）：预计可用时间已按游戏时钟与你提供的条件计算；点计时行可提前 10 秒修正。`, false);
  });
}
/* ---------- 双招冷却追踪（围绕 lol-cd-tracker 重建）：主窗口 5 路卡片 + 无对局时的本地兜底计时 ---------- */
let flashTrackerConfig = null;
const flashTrackerLocal = {};
let flashTrackerSig = '';
let flashTrackerMsgTimer = null;

function flashTrackerStorage() { try { return window.localStorage; } catch { return null; } }
function flashTrackerEnsureConfig() {
  if (!flashTrackerConfig) flashTrackerConfig = loadTrackerConfig(flashTrackerStorage());
  return flashTrackerConfig;
}
function flashTrackerNowState() {
  const fromClient = flashClient?.getState?.();
  if (fromClient) return fromClient;
  return serverState?.flash || null;
}
function flashTrackerCurrentModel() {
  const flash = flashTrackerNowState();
  const sessionId = flash?.sessionId || null;
  return buildTrackerModel({
    config: flashTrackerEnsureConfig(),
    snapshot: serverState?.snapshot || null,
    flash,
    now: Date.now(),
    localTimers: sessionId ? null : flashTrackerLocal,
  });
}
function flashTrackerSpellOptions(selectedKey) {
  return TRACKER_SPELLS.map(spell => `<option value="${esc(spell.key)}"${spell.key === selectedKey ? ' selected' : ''}>${esc(spell.key)}（${spell.baseCooldownSec}s）</option>`).join('');
}
function flashTrackerLaneHtml(lane) {
  const slots = lane.spells.map(spell => {
    const cls = spell.status === 'cooling' ? 'is-cooling' : spell.status === 'ready' ? 'is-ready' : 'is-idle';
    const icon = spell.icon
      ? `<img src="${esc(iconSrc(spell.icon))}" alt="" draggable="false">`
      : `<span class="ft-emoji" aria-hidden="true">${esc(spell.emoji || '?')}</span>`;
    const stateText = spell.status === 'cooling' ? '冷却中 · 再点清除' : spell.status === 'ready' ? '已转好 · 再点清除' : `空闲 · 基础冷却 ${spell.cooldownSec} 秒`;
    const tip = `${lane.name || lane.label} ${spell.spellKey} · ${stateText}${spell.haste ? ` · 急速 ${spell.haste}` : ''}`;
    return `<div class="ft-slot-row">
      <select class="ft-spell-select" data-lane="${esc(lane.lane)}" data-slot="${spell.slot}" title="${spell.observed ? '已按敌方携带的召唤师技能锁定' : '选择本路敌方的召唤师技能'}" aria-label="${esc(lane.label)} 技能 ${spell.slot + 1}"${spell.observed ? ' disabled' : ''}>${flashTrackerSpellOptions(spell.spellKey)}</select>
      <button class="ft-slot ${cls}${spell.urgent ? ' is-urgent' : ''}" type="button" data-lane="${esc(lane.lane)}" data-slot="${spell.slot}" title="${esc(tip)}">${icon}<b data-ft-clock>${esc(spell.clock)}</b></button>
    </div>`;
  }).join('');
  const avatar = lane.portrait
    ? `<img class="ft-avatar" src="${esc(iconSrc(lane.portrait))}" alt="" draggable="false">`
    : `<span class="ft-avatar ft-avatar-empty" aria-hidden="true">${esc((lane.name || lane.label || '?').slice(0, 1))}</span>`;
  const name = lane.name ? lane.name : '等待敌方英雄';
  const sub = `${lane.label}${lane.hasEnemy && !lane.alive ? ' · 阵亡' : ''}`;
  return `<article class="ft-lane" data-lane="${esc(lane.lane)}">
    <div class="ft-lane-head">
      <span class="ft-badge">${esc(lane.badge)}</span>
      ${avatar}
      <div class="ft-name"><strong>${esc(name)}</strong><small>${esc(sub)}</small></div>
      <span class="ft-haste${lane.haste ? ' is-on' : ''}" title="召唤师技能急速（星界洞悉 +18 / 明朗之靴 +12）">⚡ ${lane.haste}</span>
    </div>
    <div class="ft-slots">${slots}</div>
    <div class="ft-haste-controls">
      <button class="ft-haste-btn${lane.cosmicInsight ? ' is-on' : ''}" type="button" data-lane="${esc(lane.lane)}" data-toggle="cosmicInsight" aria-pressed="${lane.cosmicInsight}" title="星界洞悉：召唤师技能急速 +${COSMIC_INSIGHT_HASTE}">星界洞悉 +${COSMIC_INSIGHT_HASTE}</button>
      <button class="ft-haste-btn${lane.ionianBoots ? ' is-on' : ''}" type="button" data-lane="${esc(lane.lane)}" data-toggle="ionianBoots" aria-pressed="${lane.ionianBoots}" title="明朗之靴：召唤师技能急速 +${IONIAN_BOOTS_HASTE}">明朗之靴 +${IONIAN_BOOTS_HASTE}</button>
    </div>
  </article>`;
}
function flashTrackerSigOf(model) {
  return JSON.stringify({
    scale: model.scale,
    lanes: model.lanes.map(lane => [lane.lane, lane.enemyId, lane.name, lane.portrait, lane.alive, lane.haste, lane.cosmicInsight, lane.ionianBoots,
      lane.spells.map(spell => [spell.spellKey, spell.cooldownSec, spell.baseCooldownSec, spell.observed])]),
  });
}
function renderFlashTracker(force = false) {
  const host = $('ftLanes'); if (!host) return;
  const model = flashTrackerCurrentModel();
  const sig = flashTrackerSigOf(model);
  if (force || sig !== flashTrackerSig) {
    flashTrackerSig = sig;
    host.innerHTML = model.lanes.map(flashTrackerLaneHtml).join('');
  }
  const scaleInput = $('ftScale');
  const scaleVal = $('ftScaleVal');
  const scale = model.scale;
  if (scaleInput && document.activeElement !== scaleInput) scaleInput.value = String(scale);
  if (scaleVal) scaleVal.textContent = `${Math.round(scale * 100)}%`;
  host.style.zoom = String(scale);
  updateFlashTrackerClocks(model);
}
function updateFlashTrackerClocks(model = null) {
  const m = model || flashTrackerCurrentModel();
  for (const lane of m.lanes) {
    for (const spell of lane.spells) {
      const btn = document.querySelector(`#ftLanes .ft-slot[data-lane="${lane.lane}"][data-slot="${spell.slot}"]`);
      if (!btn) continue;
      btn.classList.toggle('is-cooling', spell.status === 'cooling');
      btn.classList.toggle('is-ready', spell.status === 'ready');
      btn.classList.toggle('is-idle', spell.status === 'idle');
      btn.classList.toggle('is-urgent', Boolean(spell.urgent));
      const clockEl = btn.querySelector('[data-ft-clock]');
      if (clockEl) clockEl.textContent = spell.clock;
      const stateText = spell.status === 'cooling' ? `冷却中 · 剩余 ${spell.clock}` : spell.status === 'ready' ? '已转好' : `空闲 · 基础冷却 ${spell.cooldownSec} 秒`;
      btn.title = `${lane.name || lane.label} ${spell.spellKey} · ${stateText}${spell.haste ? ` · 急速 ${spell.haste}` : ''}`;
    }
  }
}
function showFlashTrackerMsg(message, isError = false) {
  const el = $('ftMsg'); if (!el) return;
  el.textContent = message || '';
  el.classList.toggle('is-error', Boolean(isError));
  clearTimeout(flashTrackerMsgTimer);
  if (message) flashTrackerMsgTimer = setTimeout(() => { el.textContent = ''; el.classList.remove('is-error'); }, 6000);
}
function flashTrackerRefresh() {
  flashTrackerSig = '';
  renderFlashTracker(true);
}
function flashTrackerDropSlot(laneKey, slot) {
  delete flashTrackerLocal[`${laneKey}:${slot}`];
}
function flashTrackerClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const host = target.closest('#flashTracker');
  if (!host) return;
  const toggle = target.closest('[data-toggle]');
  if (toggle) {
    const laneKey = toggle.dataset.lane, flag = toggle.dataset.toggle;
    const cfg = flashTrackerEnsureConfig();
    if (!cfg.lanes[laneKey] || !['cosmicInsight', 'ionianBoots'].includes(flag)) return;
    cfg.lanes[laneKey][flag] = !cfg.lanes[laneKey][flag];
    flashTrackerConfig = saveTrackerConfig(flashTrackerStorage(), cfg);
    flashTrackerRefresh();
    return;
  }
  if (target.closest('#ftResetBtn')) {
    flashTrackerConfig = saveTrackerConfig(flashTrackerStorage(), defaultTrackerConfig());
    flashTrackerRefresh();
    showFlashTrackerMsg('已恢复默认：每路闪现 + 引燃，无急速加成，缩放 100%。', false);
    return;
  }
  const slotBtn = target.closest('.ft-slot');
  if (!slotBtn) return;
  event.preventDefault();
  const laneKey = slotBtn.dataset.lane, slot = Number(slotBtn.dataset.slot);
  const model = flashTrackerCurrentModel();
  const lane = model.lanes.find(l => l.lane === laneKey);
  const spell = lane?.spells?.[slot];
  if (!lane || !spell) return;
  if (spell.status === 'cooling' || spell.status === 'ready') {
    if (spell.timerId && flashClient) {
      flashClient.clear(spell.timerId).then(res => {
        if (res?.ok) { showFlashTrackerMsg(`已清除 ${lane.name || lane.label} 的${spell.spellKey}冷却计时。`, false); }
        else { showFlashTrackerMsg(res?.message || '清除失败，请稍后再试。', true); }
        flashTrackerRefresh();
      });
    } else {
      flashTrackerDropSlot(laneKey, slot);
      updateFlashTrackerClocks();
    }
    return;
  }
  // 空闲 → 开始计时：有对局会话且敌方目标已知时走服务端 /api/flash（游戏时钟权威倒计时）；否则本地兜底。
  if (model.sessionId && lane.enemyId && flashClient) {
    const payload = { enemyId: lane.enemyId, spellKey: spell.spellKey, source: 'manual' };
    if (lane.haste > 0) { payload.haste = lane.haste; payload.hasteSource = 'manual'; }
    flashClient.report(payload).then(res => {
      if (!res?.ok) { showFlashTrackerMsg(res?.message || '上报没有成功，请再试一次。', true); return; }
      showFlashTrackerMsg(res.response?.message || `已按游戏时钟开始计时 ${lane.name || lane.label} 的${spell.spellKey}（估算）。`, false);
      flashTrackerRefresh();
    });
    return;
  }
  flashTrackerLocal[`${laneKey}:${slot}`] = { readyAt: Date.now() + spell.cooldownSec * 1000 };
  updateFlashTrackerClocks();
  showFlashTrackerMsg(`本地计时：${lane.name || lane.label} 的${spell.spellKey}约 ${spell.cooldownSec} 秒后转好（仅本机墙钟，进入对局后改用游戏时钟）。`, false);
}
function flashTrackerChange(event) {
  const target = event.target instanceof Element ? event.target : null;
  const sel = target && target.closest ? target.closest('.ft-spell-select') : null;
  if (!sel || sel.disabled) return;
  const laneKey = sel.dataset.lane, slot = Number(sel.dataset.slot);
  const spell = trackerSpell(sel.value);
  if (!spell || !Number.isInteger(slot) || slot < 0 || slot > 1) return;
  const cfg = flashTrackerEnsureConfig();
  if (!cfg.lanes[laneKey]) return;
  cfg.lanes[laneKey].spells[slot] = spell.key;
  flashTrackerConfig = saveTrackerConfig(flashTrackerStorage(), cfg);
  flashTrackerRefresh();
}
function flashTrackerScaleInput() {
  const input = $('ftScale'); if (!input) return;
  const cfg = flashTrackerEnsureConfig();
  const value = Number(input.value);
  if (Number.isFinite(value)) cfg.scale = Math.min(1.5, Math.max(0.5, Math.round(value * 100) / 100));
  if ($('ftScaleVal')) $('ftScaleVal').textContent = `${Math.round(cfg.scale * 100)}%`;
  const host = $('ftLanes'); if (host) host.style.zoom = String(cfg.scale);
}
function flashTrackerScaleCommit() {
  flashTrackerConfig = saveTrackerConfig(flashTrackerStorage(), flashTrackerEnsureConfig());
  flashTrackerRefresh();
}
function initFlashTrackerUi() {
  flashTrackerConfig = loadTrackerConfig(flashTrackerStorage());
  $('flashTracker')?.addEventListener('click', flashTrackerClick);
  $('flashTracker')?.addEventListener('change', flashTrackerChange);
  $('ftScale')?.addEventListener('input', flashTrackerScaleInput);
  $('ftScale')?.addEventListener('change', flashTrackerScaleCommit);
  renderFlashTracker(true);
}
function initFlashUi() {
  flashClient = createFlashClient({ post });
  flashClient.subscribe(({ event }) => {
    if (!event) return;
    if (event.type === 'notice') { showFlashMsg(event.message, event.tone === 'error'); return; }
    if (event.type === 'session' || event.type === 'reset') { flashListSig = ''; }
    if (['pending', 'session', 'sync', 'ack', 'reset'].includes(event.type)) {
      renderFlashTargets();
      renderFlashList();
      renderFlashTracker();
    }
  });
  $('flashForm')?.addEventListener('submit', submitFlashReport);
  $('flashTarget')?.addEventListener('change', () => { renderFlashTargets(); });
  $('flashClearAllBtn')?.addEventListener('click', () => {
    if (!flashClient) return;
    flashClient.clearAll().then(res => { if (res?.ok) showFlashMsg('已清除当前对局的全部召唤师技能估算计时。', false); });
  });
  $('flashList')?.addEventListener('click', event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !flashClient) return;
    const clearBtn = target.closest('[data-flash-clear]');
    if (clearBtn) {
      event.preventDefault(); event.stopPropagation();
      if (clearBtn.disabled) return;
      flashClient.clear(clearBtn.dataset.flashClear).then(res => { if (res?.ok) showFlashMsg('已清除这条召唤师技能估算计时。', false); });
      return;
    }
    const adjustBtn = target.closest('[data-flash-adjust]');
    if (adjustBtn) {
      event.preventDefault(); event.stopPropagation();
      if (adjustBtn.disabled) return;
    }
    // 点击倒计时行本身任意位置（包括依据/说明文字）= 提前 10 秒；+10s 与清除按钮各自单独处理。
    const row = target.closest('[data-flash-row]');
    if (!row) return;
    const timer = flashClient.getState().timers.find(t => t.id === row.dataset.flashRow);
    if (!timer) { showFlashMsg('这条计时已经不存在，请以最新列表为准。', true); return; }
    if (flashClient.isRecordPending(timer.id)) return;
      if (!adjustBtn && (flashTimerView(timer, Date.now(), flashClient.getState()).ready || !timer.canAdjust)) return;
    const delta = adjustBtn ? Number(adjustBtn.dataset.flashAdjust) : -10;
    if (!Number.isFinite(delta) || delta === 0) return;
    flashClient.adjust(timer.id, delta, timer.revision).then(res => {
      if (res?.ok && !res.response?.message) showFlashMsg(`已修正（估算）：${timer.championName || '该敌方'}的${timer.spellName || timer.spellKey || '闪现'}预计可用时间${delta > 0 ? '延后' : '提前'}了 ${Math.abs(delta)} 秒。`, false);
    });
  });
}

/* ---------- 局内助手：公开数据速览（局内悬浮层不再显示左上常驻简报） ---------- */
function compactGold(value) {
  const n = Math.max(0, Math.round(Number(value) || 0));
  return n >= 10000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString('zh-CN');
}
function signedCount(value) {
  const n = Math.round(Number(value) || 0);
  return `${n > 0 ? '+' : ''}${n.toLocaleString('zh-CN')}`;
}
function fmtGoldValue(value) {
  return `${Math.max(0, Math.round(Number(value) || 0)).toLocaleString('zh-CN')}G`;
}
function econDiffClass(value) {
  if (value == null) return 'is-even';
  const n = Math.round(Number(value) || 0);
  return n > 0 ? 'is-up' : n < 0 ? 'is-down' : 'is-even';
}
function renderEconomySummary(e) {
  if (!e) return '';
  const liveMode = Boolean(e.live && Number.isFinite(Number(e.live.allyTotal)) && Number.isFinite(Number(e.live.enemyTotal)));
  const allyTotal = liveMode ? e.live.allyTotal : e.allyTotal;
  const enemyTotal = liveMode ? e.live.enemyTotal : e.enemyTotal;
  const diff = Math.round(Number(liveMode ? e.live.diff : e.diff) || 0);
  return `<div class="la-econ-summary">
    <span>我方 <b>${esc(fmtGoldValue(allyTotal))}</b></span>
    <em class="${econDiffClass(diff)}">${diff > 0 ? '领先' : diff < 0 ? '落后' : '持平'} ${esc(fmtGoldValue(Math.abs(diff)))}</em>
    <span>敌方 <b>${esc(fmtGoldValue(enemyTotal))}</b></span>
  </div>`;
}
function renderEconomyRows(e) {
  const rows = Array.isArray(e?.rows) ? e.rows : [];
  if (!rows.length) return '<p class="la-muted">等待双方装备数据…</p>';
  const liveMode = Boolean(e.live && Number.isFinite(Number(e.live.allyTotal)) && Number.isFinite(Number(e.live.enemyTotal)));
  return `<div class="la-econ-rows">${rows.map(row => {
    const ally = row.ally, enemy = row.enemy;
    const allyValue = liveMode ? row.allyLiveValue : row.allyValue;
    const enemyValue = liveMode ? row.enemyLiveValue : row.enemyValue;
    const diff = liveMode ? row.liveDiff : row.diff;
    const allyLabel = ally ? `我方${row.label} ${ally.name} ${fmtGoldValue(allyValue)}` : `我方${row.label} 等待数据`;
    const enemyLabel = enemy ? `敌方${row.label} ${enemy.name} ${fmtGoldValue(enemyValue)}` : `敌方${row.label} 等待数据`;
    return `<div class="la-econ-row" title="${esc(allyLabel)} · ${esc(enemyLabel)}" aria-label="${esc(allyLabel)}；${esc(enemyLabel)}；差值 ${esc(diff == null ? '未知' : signedCount(diff))}">
      <span class="la-econ-role">${esc(row.label)}</span>
      ${ally ? `<img class="la-econ-face" src="${esc(iconSrc(ally.portrait))}" alt="">` : '<i class="la-econ-face is-empty"></i>'}
      <b class="la-econ-ally">${ally ? esc(compactGold(allyValue)) : '—'}</b>
      <em class="la-econ-diff ${econDiffClass(diff)}">${diff == null ? '—' : esc(signedCount(diff))}</em>
      <b class="la-econ-enemy">${enemy ? esc(compactGold(enemyValue)) : '—'}</b>
      ${enemy ? `<img class="la-econ-face" src="${esc(iconSrc(enemy.portrait))}" alt="">` : '<i class="la-econ-face is-empty"></i>'}
    </div>`;
  }).join('')}</div>`;
}
function renderTimerBoardHtml(a) {
  const tb = a?.timerBoard || { returns: [], summoners: [], abilities: [] };
  // 20:00（游戏时钟 1200 秒）起不再显示回线提示：隐藏回线列与相关文案，双招 / 英雄技能列保留。
  const timerGameTime = Math.max(0, Number(a?.gameTime) || 0);
  const showLaneReturns = timerGameTime < 20 * 60;
  const returnSubhead = showLaneReturns
    ? '对线敌人回线（复活后步行估算）· 敌方双招（聊天播报自动计时 / 手动报点）· 英雄技能报点'
    : '敌方双招（聊天播报自动计时 / 手动报点）· 英雄技能报点';
  const returns = showLaneReturns ? (tb.returns || []).map(r => `<span class="la-timer-chip" title="${esc(r.name)} 回线估算（复活后步行回线 ${esc(r.returnSec ?? '')} 秒）">
    <img src="${esc(iconSrc(r.portrait))}" alt="">
    <span class="la-timer-txt"><small>${esc(r.name)}${r.level ? ` · Lv.${esc(r.level)}` : ''} · 回线</small><b>${esc(r.clockText)}</b></span>
  </span>`).join('') : '';
  const summoners = (tb.summoners || []).map(f => `<span class="la-timer-chip${f.ready ? ' is-ready' : ''}" title="${esc(f.championName)} ${esc(f.name)} 估算冷却（聊天播报自动计时或手动报点）">
    <span class="la-timer-duo"><img src="${esc(iconSrc(f.portrait))}" alt=""><img class="la-timer-mini" src="${esc(iconSrc(f.icon))}" alt=""></span>
    <span class="la-timer-txt"><small>${esc(f.championName)} · ${esc(f.name)}</small><b>${esc(f.clockText || '—')}</b></span>
  </span>`).join('');
  const abilities = (tb.abilities || []).map(f => `<span class="la-timer-chip${f.ready ? ' is-ready' : ''}" title="${esc(f.championName)} ${esc(f.name)} 报点估算">
    <span class="la-timer-duo"><img src="${esc(iconSrc(f.portrait))}" alt="">${f.icon ? `<img class="la-timer-mini" src="${esc(iconSrc(f.icon))}" alt="">` : ''}</span>
    <span class="la-timer-txt"><small>${esc(f.championName)} · ${esc(f.name)}</small><b>${esc(f.clockText || '—')}</b></span>
  </span>`).join('');
  return `<section class="la-timers" aria-label="对局计时">
    <div class="la-subhead"><strong>对局计时</strong><small>${returnSubhead}</small></div>
    <div class="la-timer-cols">
      ${showLaneReturns ? `<div class="la-timer-col"><span class="la-timer-k">回线</span><div class="la-timer-chips">${returns || '<span class="la-timer-empty">对线敌人复活后才开始回线计时</span>'}</div></div>` : ''}
      <div class="la-timer-col"><span class="la-timer-k">英雄技能</span><div class="la-timer-chips">${abilities || '<span class="la-timer-empty">还没有英雄技能报点；在右侧「敌方技能」里点一下</span>'}</div></div>
      <div class="la-timer-col"><span class="la-timer-k">双招</span><div class="la-timer-chips">${summoners || '<span class="la-timer-empty">还没有召唤师技能计时；聊天框出现「XX使用了闪现」会自动开始，也可在右侧「敌方技能」里点一下</span>'}</div></div>
    </div>
    <p class="la-fine">阵亡只列我方与对线敌方，对线敌方阵亡期间不显示任何倒计时，公开数据看到其复活后才按分路固定秒数估算步行回线（上/下 22、中 18、打野 20 秒，不含传送/家园卫士/鞋子），是估算不是实战到线时刻；敌方双招在聊天框读到「XX使用了闪现/治疗」等播报时自动按基础冷却估算（或手动点按），英雄技能仍按手动报点估算；都是估算，不是官方冷却。</p>
  </section>`;
}
function setEconomyOverlay(open) {
  economyHeld = Boolean(open);
  document.body.classList.toggle('econ-open', economyHeld);
  const overlay = $('econOverlay'); if (overlay) overlay.hidden = !economyHeld;
  const btn = $('econHoldBtn'); if (btn) btn.setAttribute('aria-pressed', String(economyHeld));
}
function renderLiveAssistantHtml(a) {
  if (!a) return '';
  const ally = a.team?.ally || {}, enemy = a.team?.enemy || {};
  const dragon = a.objectives?.dragon || { clockText: '—', state: 'idle', detail: '' };
  const baron = a.objectives?.baron || { clockText: '—', state: 'idle', detail: '' };
  const lane = a.lane || null;
  const objLabel = { idle: '击杀后估算', waiting: '估算刷新', soon: '快刷新', due: '估算已到' };
  const dead = Array.isArray(a.dead) ? a.dead : [];
  const laneReturnVisible = Math.max(0, Number(a.gameTime) || 0) < 20 * 60;
  const timerBoardHtml = renderTimerBoardHtml(a);
  const eco = a.economy || null;
  const alert = a.itemAlert || null;
  const alertNames = alert?.items?.length ? alert.items.map(it => `${it.name}${it.count > 1 ? ` ×${it.count}` : ''}`).join('、') : '';
  const itemAlertHtml = alert && alertNames ? `<div class="la-alert" role="status" aria-live="polite"><span class="la-alert-dot"></span><span class="la-alert-who">${alert.roleLabel ? `敌方${esc(alert.roleLabel)} · ` : '敌方'}${esc(alert.championName)}</span><strong>购入 ${esc(alertNames)}</strong><em>装备栏变化 · 5 秒后收起</em></div>` : '';
  const deadHtml = dead.length
    ? `<ul class="la-dead-list">${dead.map(d => d.side === 'ally'
      ? `<li class="is-ally"><span class="la-dead-side">我方</span><strong>${esc(d.name)}</strong><em>${d.secondsLeft ? `${esc(d.secondsLeft)} 秒后复活` : '即将复活'}</em></li>`
      : `<li class="is-enemy"><span class="la-dead-side">对线</span><strong>${esc(d.name)}</strong><em>${laneReturnVisible ? '阵亡中 · 复活后开始回线计时' : '阵亡中'}</em></li>`).join('')}</ul>`
    : '<p class="la-muted">公开数据里暂时没有我方阵亡或对线敌方阵亡。</p>';
  let laneBody = '<p class="la-muted">公开数据暂未返回双方下路英雄，稍后会自动显示。</p>';
  if (lane?.available) {
    const la = lane.ally || {}, le = lane.enemy || {};
    laneBody = `<div class="la-lane-names"><span><b>我方</b>${esc((la.names || []).join(' + ') || '—')}</span><span><b>敌方</b>${esc((le.names || []).join(' + ') || '—')}</span></div>
      <table class="la-table"><thead><tr><th>下路</th><th>我方</th><th>敌方</th></tr></thead><tbody>
        <tr><td>补刀</td><td>${esc(la.cs ?? 0)}</td><td>${esc(le.cs ?? 0)}</td></tr>
        <tr><td>装备参考值</td><td>${esc(compactGold(la.itemValue))}</td><td>${esc(compactGold(le.itemValue))}</td></tr>
      </tbody></table>
      <p class="la-fine">差值（我方−敌方）：补刀 ${esc(signedCount(lane.csDiff))} · 装备参考值 ${esc(signedCount(lane.itemValueDiff))}。</p>
      ${lane.basis === 'roles_guess' ? '<p class="la-warn">官方位置字段为空，下路双方按英雄职业推断；请以游戏内实际分路为准。</p>' : ''}
      ${lane.partial ? '<p class="la-warn">公开数据未同时看到两名下路英雄，这项比较不完整。</p>' : ''}
      <p class="la-fine">${esc(lane.note || '')}</p>`;
  }
  const items = Array.isArray(a.keyItems) ? a.keyItems : [];
  const itemsHtml = items.length
    ? `<div class="la-item-list">${items.map(it => `<span class="la-item" title="${esc(it.name)} · 参考价 ${esc(it.gold)}"><span class="la-item-icon">${it.icon ? `<img src="${esc(iconSrc(it.icon))}" alt="">` : ''}</span><span class="la-item-text"><b>${esc(it.name)}</b><small>${esc(it.championName)} · ${esc(it.gold)}</small></span></span>`).join('')}</div>${a.keyItemsTotal > items.length ? `<p class="la-fine">共 ${esc(a.keyItemsTotal)} 件，仅显示最贵 ${esc(items.length)} 件。</p>` : ''}<p class="la-fine">参考价 ≥ 2500 的可见装备。</p>`
    : '<p class="la-muted">敌方暂时没有参考价 ≥ 2500 的可见装备。</p>';
  const watch = a.itemWatch || {};
  const iwChanges = Array.isArray(watch.changes) ? watch.changes.slice(-3).reverse() : [];
  const itemWatchHtml = iwChanges.length
    ? `<ul class="la-iw-list">${iwChanges.map(c => `<li><span>${esc(fmtClock(c.gameTime))}</span><strong>${esc(c.championName)}</strong><em>${esc(c.items.map(it => `${it.name}${it.count > 1 ? ` ×${it.count}` : ''}`).join('、'))}</em></li>`).join('')}</ul>`
    : `<p class="la-muted">${watch.baselineReady ? '暂无新增装备。' : '等待装备栏基线。'}</p>`;
  const wardRows = Array.isArray(watch.wards) ? watch.wards : [];
  const wardsHtml = wardRows.length
    ? `<p class="la-ward-line"><span class="la-ward-badge">真眼</span>${wardRows.map(w => `${esc(w.championName)} ×${esc(w.count)}`).join('、')}</p>`
    : '<p class="la-fine">当前公开装备栏里未看到敌方控制守卫。</p>';
  const economyHtml = eco ? `<article class="la-card la-econ-card">
        <h4>Tab 实时经济 <small>实时经济估算 · 补刀/击杀/助攻/时间推算</small><button type="button" class="la-econ-hint" id="econHoldBtn" data-ui-icon="eye" aria-pressed="${economyHeld ? 'true' : 'false'}" title="按住 Tab，或按住这个按钮查看实时经济估算">按住 Tab 查看</button></h4>
        ${renderEconomySummary(eco)}
        ${renderEconomyRows(eco)}
        <p class="la-fine">${esc((eco.live && eco.live.note) || eco.note)}${eco.inferred ? ' 位置缺失时按公开下路 / 职业推断补位。' : ''}</p>
      </article>` : '';
  const economyOverlay = eco ? `<div id="econOverlay" class="econ-overlay"${economyHeld ? '' : ' hidden'} role="dialog" aria-modal="true" aria-label="实时经济估算">
    <div class="econ-panel">
      <div class="econ-head"><div><span class="eyebrow">TEAM GOLD · LIVE EST.</span><h3>实时经济估算</h3></div><span class="econ-hold-note">按住 Tab 查看 · 松开隐藏</span></div>
      ${renderEconomySummary(eco)}
      ${renderEconomyRows(eco)}
      <p class="la-fine">${esc((eco.live && eco.live.note) || eco.note)}${eco.inferred ? ' 位置缺失时按公开下路 / 职业推断补位。' : ''}</p>
    </div>
  </div>` : '';
  return `<section class="live-assistant" aria-label="局内助手：公开数据整理">
    <div class="la-head">
      <div class="la-title"><span class="la-tag">局内助手</span><h3>公开数据速览</h3><span class="la-phase">${esc(a.phase?.label || '')}</span></div>
      <div class="la-head-right"><span class="la-clock">${esc(a.timeText || '')}</span>${desktopBridge ? `${serverState?.mode === 'demo' && serverState?.status === 'demo' ? '<button type="button" class="la-pip-btn la-shop-btn" id="shopPreviewBtn" data-ui-icon="bag" title="演示预览：在浮层右列显示当前金币的装备推荐；真实对局中只在按你的游戏商店键时显示">预览商店推荐</button>' : ''}<button type="button" class="la-pip-btn la-overlay-btn" id="overlayToggleBtn" data-ui-icon="layers" aria-pressed="${overlayEnabled ? 'true' : 'false'}" title="游戏画面内的透明悬浮层（点击穿透）；这里控制整张浮层的开 / 关">局内悬浮 ${overlayEnabled ? '开' : '关'}</button>` : ''}</div>
    </div>
    ${itemAlertHtml}
    <p class="la-hint">${esc(a.phase?.hint || '')}</p>
    <div class="la-kpis">
      <div class="la-kpi"><small>存活 · 我方 / 敌方</small><b><i>${esc(ally.alive ?? 0)}</i> / ${esc(ally.total ?? 0)}<span> vs </span><i class="foe">${esc(enemy.alive ?? 0)}</i> / ${esc(enemy.total ?? 0)}</b></div>
      <div class="la-kpi"><small>下一条小龙 · 估算</small><b>${esc(dragon.clockText || '—')}</b><em>${esc(objLabel[dragon.state] || '')}</em></div>
      <div class="la-kpi"><small>纳什男爵 · 估算</small><b>${esc(baron.clockText || '—')}</b><em>${esc(objLabel[baron.state] || '')}</em></div>
      <div class="la-kpi"><small>手动报点</small><b>${esc(a.marks?.active ?? 0)} 个计时中</b><em>${a.marks?.ready ? `另有 ${esc(a.marks.ready)} 个已转好` : '你看到对手交技能再点'}</em></div>
    </div>
    <div class="la-objective-notes"><p><b>小龙</b> ${esc(dragon.detail || '')}</p><p><b>男爵</b> ${esc(baron.detail || '')}</p></div>
    ${timerBoardHtml}
    <div class="la-grid">
      <article class="la-card">
        <h4>双方公开数据 <small>只读官方字段</small></h4>
        <table class="la-table"><thead><tr><th>项目</th><th>我方</th><th>敌方</th></tr></thead><tbody>
          <tr><td>击杀</td><td>${esc(ally.kills ?? 0)}</td><td>${esc(enemy.kills ?? 0)}</td></tr>
          <tr><td>补刀</td><td>${esc(ally.cs ?? 0)}</td><td>${esc(enemy.cs ?? 0)}</td></tr>
          <tr><td>视野分</td><td>${esc(ally.wardScore ?? 0)}</td><td>${esc(enemy.wardScore ?? 0)}</td></tr>
          <tr><td>装备参考值</td><td>${esc(compactGold(ally.itemValue))}</td><td>${esc(compactGold(enemy.itemValue))}</td></tr>
        </tbody></table>
        <p class="la-fine">参考价合计，不含未花金币，不是官方经济差。</p>
      </article>
      ${economyHtml}
      <article class="la-card">
        <h4>下路对位 <small>${esc(lane?.basisText || '等待数据')}</small></h4>
        ${laneBody}
      </article>
      <article class="la-card">
        <h4>敌方关键装备 <small>公开装备栏</small></h4>
        ${itemsHtml}
      </article>
      <article class="la-card">
        <h4>装备与真眼提醒 <small>公开装备栏变化 · 控制守卫</small></h4>
        ${itemWatchHtml}
        ${wardsHtml}
      </article>
      <article class="la-card">
        <h4>阵亡与复活计时 <small>公开数据</small></h4>
        ${deadHtml}
      </article>
    </div>
    <p class="la-boundary">${esc(a.boundary || '')}</p>
    ${desktopBridge && serverState?.mode !== 'demo' ? `<p class="la-fine la-shop-live-hint">真实对局：按 ${esc(shopHotkeyLabel())} 打开游戏商店时，右上角显示装备图标；再按 ${esc(shopHotkeyLabel())} 或 Esc 收起。已读取你的游戏内商店键${serverState?.hotkeys?.defaulted ? '（暂回退为 P）' : `（${esc(serverState?.hotkeys?.source || 'P')}）`}；官方接口不提供商店开关状态，这里用游戏商店按键同步。</p>` : ''}
  </section>
  ${economyOverlay}`;
}
if (desktopBridge && typeof desktopBridge.postMessage === 'function') {
  try { desktopBridge.postMessage('desktop-ready'); } catch { /* 等下一次点击时再试 */ }
}
if (LiveSettings && typeof LiveSettings.onChange === 'function') {
  LiveSettings.onChange(() => {
    // 设置弹窗改主题/开关/音量后，同步主界面控件与正在播放的语音。
    try {
      const nextOverlay = LiveSettings.getOverlayEnabled();
      if (nextOverlay !== overlayEnabled) {
        overlayEnabled = nextOverlay;
        overlayWanted = null;
        syncOverlay(serverState);
        updateOverlayToggleButton();
      }
      const nextVoice = LiveSettings.getVoiceEnabled();
      if (nextVoice !== voiceEnabled) {
        applyVoiceEnabledState(nextVoice, { announce: nextVoice });
      }
      if (voxAudio) voxAudio.volume = Math.max(0, Math.min(1, LiveSettings.getVolume() / 100));
    } catch { /* noop */ }
  });
}
function renderLive() {
  const state = serverState; const snap = state?.snapshot; if (!snap) return;
  const own = snap.own || {}; const champ = own.champion || { name: own.name || '英雄', epithet: own.epithet || '', roles: own.roles || [], portrait: own.portrait || '' };
  const feed = [...(state.feed || [])].reverse(); const latest = feed[0];
  const isDemo = state.mode === 'demo'; const ownItems = own.items || []; const sc = own.scores || {};
  const hp = own.isDead ? '阵亡中' : `${Math.round(Number(own.hp) || 0)} / ${Math.round(Number(own.hpMax) || 0)}`;
  const mana = own.manaPct == null ? '无蓝耗' : `${Math.round(Number(own.mana) || 0)} / ${Math.round(Number(own.manaMax) || 0)}`;
  const hpPct = own.isDead ? 0 : Math.max(0, Math.min(1, Number(own.hpPct) || 0));
  const toneIcon = { urgent: '!', danger: '!', warn: '△', alert: '△', good: '✓', info: '◇', steady: '◇' };
  const banner = isDemo
    ? `<div class="live-banner demo"><span><strong>演示对局 · 合成数据</strong>${state.demoAccelerated ? ' · 已加速供功能演示' : ''}。这些英雄、血量、金币与事件都是示例，不是实际对局，也不代表官方数据。</span><button type="button" id="exitDemoBtn" data-ui-icon="exit">退出演示</button></div>`
    : `<div class="live-banner live"><span><strong>官方只读数据已连接</strong> · 仅使用本机客户端公开给玩家的信息；不推算敌方冷却，不读取战争迷雾。</span></div>`;
  const feedHtml = feed.length ? feed.map(item => `<div class="feed-item tone-${esc(item.tone || 'info')}"><span class="feed-dot"></span><span class="feed-main"><div class="feed-title-line"><strong>${esc(item.title)}</strong>${item.tone === 'urgent' ? '<span class="feed-voice">重点</span>' : ''}<span class="feed-time" style="margin-left:auto">${fmtClock(item.gameTime)}</span></div><p>${esc(item.text)}</p></span></div>`).join('') : '<div class="feed-empty">开局后，这里会出现第一条提醒。</div>';
  const rosterHtml = (snap.enemies || []).map(p => `<div class="roster-row${p.isDead ? ' is-dead' : ''}"><img src="${esc(iconSrc(p.portrait))}" alt=""><div class="roster-main"><strong>${esc(p.name)}</strong><small>${p.isDead ? `阵亡 · ${Math.ceil(p.respawnTimer || 0)} 秒` : `等级 ${esc(p.level)}`} · ${esc(p.summonerName || '对手')}</small></div><span class="roster-kda">${esc(p.scores?.kills ?? 0)}/${esc(p.scores?.deaths ?? 0)}/${esc(p.scores?.assists ?? 0)}</span></div>`).join('');
  const itemsHtml = ownItems.length ? ownItems.map(it => it.icon ? `<img src="${esc(iconSrc(it.icon))}" alt="${esc(it.name)}" title="${esc(it.name)}">` : `<span class="item-name">${esc(it.name)}</span>`).join('') : '<span class="item-name">还没有装备</span>';
  const prio = snap.prep?.priorities?.[0];
  const runeSet = snap.rec?.runes;
  const runeIcon = (item, cls = '') => item?.icon ? `<img class="${cls}" src="${esc(iconSrc(item.icon))}" alt="" title="${esc(item.name || '')}">` : '';
  const runeLiveCard = runeSet?.keystone ? `<section class="side-card rune-live-card"><div class="side-card-head">✦ 本局符文 · 实时参考 <span class="rune-live-tree">${runeIcon({ icon: runeSet.primaryTreeIcon, name: runeSet.primaryTree })}${esc(runeSet.primaryTree || '')}${runeSet.secondaryTree ? ` + ${esc(runeSet.secondaryTree)}` : ''}</span></div><div class="side-card-body"><div class="rune-live-main">${runeIcon(runeSet.primaryItems?.[0], 'rune-live-key')}<div><strong>${esc(runeSet.keystone)}</strong><small>基石符文 · 随英雄与敌方阵容选择</small></div></div><div class="rune-live-row"><small>主系</small>${(runeSet.primaryItems || []).slice(1).map(item => `<span title="${esc(item.name || '')}">${runeIcon(item)}${esc(item.name || '')}</span>`).join('') || '<em>无</em>'}</div><div class="rune-live-row"><small>副系</small>${(runeSet.secondaryItems || []).map(item => `<span title="${esc(item.name || '')}">${runeIcon(item)}${esc(item.name || '')}</span>`).join('') || '<em>无</em>'}</div><div class="rune-live-shards">${(runeSet.shardItems || []).map(item => `<span>${esc(item.name || '')}</span>`).join('')}</div><p class="note">符文在英雄选择阶段按双方阵容调整；进入游戏后不能更换。局内卡片用于核对本局思路，下一局可在赛前预案重选。</p></div></section>` : '';
  const np = state.nowPlan || null;
  const nowTone = np?.tone || latest?.tone || 'info';
  const nowUrgency = { urgent: '紧急', danger: '立即注意', warn: '注意', alert: '留意', good: '好机会', info: '参考', steady: '稳住' }[np?.urgency] || '此刻建议';
  const nowHtml = `<article class="coach-now now-plan tone-${esc(nowTone)}"><div class="now-symbol">${toneIcon[nowTone] || '◇'}</div><div class="now-body"><div class="now-kicker">现在该做什么 <span>${esc(np?.label || '实时决策')}</span><em class="now-urgency">${esc(nowUrgency)}</em></div><h3>${esc(np?.title || latest?.title || '先站稳，再补刀')}</h3><p>${esc(np?.detail || latest?.text || '进入对局后，教练会根据游戏时间、你的状态和公开事件给出建议。')}</p>${(np?.steps || []).length ? `<ul class="now-steps">${np.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}${np?.reason ? `<small class="now-reason">${esc(np.reason)}</small>` : ''}</div></article>`;
  const assistantHtml = renderLiveAssistantHtml(state.assistant);
  const skill = state.skillAdvice || null;
  const skillLevelBadges = skill ? ['Q', 'W', 'E', 'R'].map(key => `<span class="skill-level-pill${key === skill.nextKey ? ' is-next' : ''}${key === 'R' ? ' is-ult' : ''}"><b>${key}</b><i>${esc(skill.current?.[key] ?? 0)}</i></span>`).join('') : '';
  const skillCard = skill ? `<section class="skill-coach-card${skill.justLevelled ? ' is-level-up' : ''}" aria-label="升级加点建议"><div class="skill-coach-icon" aria-hidden="true">＋</div><div class="skill-coach-main"><div class="skill-coach-kicker">升级加点 · ${esc(skill.source)}${skill.justLevelled ? '<em>刚刚升级</em>' : ''}${skill.points > 0 ? `<span>有 ${esc(skill.points)} 点可用</span>` : ''}</div><h3>${skill.isMax ? '技能点已加满' : `${skill.justLevelled ? '升级了，' : '下一级优先 '}${esc(skill.key)} · ${esc(skill.name)}`}</h3><p>${esc(skill.detail)}</p><div class="skill-coach-foot"><div class="skill-level-badges" aria-label="自己当前技能等级">${skillLevelBadges}</div><small>${skill.isMax ? esc(skill.tip) : `推荐顺序 ${esc(skill.orderText)} · ${skill.verified ? '进入对局后仍可按对线压力调整' : '暂无人工核对表，仅供参考'}`}</small></div></div></section>` : '';
  const shop = snap.shop || {};
  const shopGold = Math.round(Number(shop.currentGold ?? own.gold) || 0);
  const shopPath = Array.isArray(shop.build_path) ? shop.build_path : [];
  const shopNext = shop.next_recommended_buy || null;
  const shopTargetId = String(shopNext?.target_id ?? shop.target?.id ?? '');
  const shopNextAffordable = shopNext ? Number(shopNext.gold_needed) <= 0 : false;
  const shopNextStatus = shopNext ? (shopNextAffordable ? (shopNext.is_completed_item ? '可合成整件 · Ready to complete!' : '可买下组件 · Ready to buy!') : `还差 ${Math.round(Number(shopNext.gold_needed) || 0)} 金 · Need more`) : '';
  const shopPathHtml = shopPath.map((it, i) => `<div class="shop-prog-row${it.owned ? ' is-owned' : ''}${String(it.id) === shopTargetId ? ' is-current' : ''}"><span class="shop-prog-idx">${i + 1}</span>${it.icon ? `<img src="${esc(iconSrc(it.icon))}" alt="" draggable="false">` : ''}<span class="shop-prog-name">${esc(it.name || '')}</span><small>${esc(it.price ?? '')} 金</small><em aria-label="${it.owned ? '已拥有' : '未拥有'}">${it.owned ? '✔' : '○'}</em></div>`).join('');
  const shopNextHtml = shopNext
    ? `<div class="shop-prog-next${shopNextAffordable ? ' is-ready' : ''}"><div class="shop-prog-next-kicker">下一件购买 <span>NEXT PURCHASE</span></div><div class="shop-prog-next-main"><span class="shop-prog-next-icon">${shopNext.icon ? `<img src="${esc(iconSrc(shopNext.icon))}" alt="" draggable="false">` : ''}</span><div><strong>${esc(shopNext.item_name || '')}</strong><small class="${shopNextAffordable ? 'is-ready' : 'is-farm'}">${esc(shopNextStatus)}</small>${!shopNext.is_completed_item && shopNext.target_name ? `<small class="shop-prog-target">核心目标：${esc(shopNext.target_name)}</small>` : ''}</div></div></div>`
    : '';
  const showShopCard = shopOpen && shop.available && !shop.complete;
  const shopCard = showShopCard ? `<section class="side-card shop-card"><div class="side-card-head">◆ 装备进度 <span class="build-live-patch">Item Progression · 路线 + 下一件购买</span></div><div class="side-card-body"><div class="shop-wallet-row"><span>当前金币 <b>${shopGold}</b></span><small>${esc(shop.championName || '')}${shop.championName ? ' · ' : ''}核心路线与下一件购买</small></div>${shopPath.length ? `<div class="shop-prog-path">${shopPathHtml}</div>` : ''}${shopNextHtml}${!shopPath.length && !shopNext ? `<p class="note">${esc(shop.note || '该英雄暂无推荐出装路线。')}</p>` : ''}<p class="note">${esc(shop.note || '按 OP.GG 核心路线与当前金币计算。')} 实际价格与购买以客户端为准。</p></div></section>` : '';
  const marks = Array.isArray(state.marks) ? state.marks : [];
  const watchList = Array.isArray(snap.enemyWatch) ? snap.enemyWatch : [];
  const markFor = (champId, kind, key) => marks.find(m => String(m.championId) === String(champId) && m.kind === kind && m.key === String(key));
  const skillButton = (w, kind, skill) => {
    const mark = markFor(w.championId, kind, skill.key);
    const icon = skill.icon ? `<img src="${esc(iconSrc(skill.icon))}" alt="">` : `<i class="watch-ability-key">${esc(skill.key || '★')}</i>`;
    return `<button type="button" class="watch-skill${mark ? (mark.ready ? ' is-ready' : ' is-cooling') : ''}" data-mark-skill data-mark-champion="${esc(w.championId)}" data-mark-kind="${esc(kind)}" data-mark-key="${esc(skill.key)}" data-mark-name="${esc(skill.name)}" title="看到对手交出后点一下，开始本机估算计时；不是读取真实冷却"><span class="watch-skill-icon">${icon}</span><span class="watch-skill-name">${esc(skill.name)}</span>${mark ? `<em data-mark-ready="${Date.now() + Math.max(0, Number(mark.remainingSec) || 0) * 1000}">还剩 ${fmtClock(mark.remainingSec)}</em>` : `<em class="watch-base-cd">${skill.cooldownSec ? `约 ${esc(skill.cooldownSec)}s` : '需自己看'}</em>`}</button>`;
  };
  const watchHtml = watchList.map(w => {
    const p = (snap.enemies || []).find(e => String(e.championId) === String(w.championId)) || {};
    return `<article class="roster-row watch-row${p.isDead ? ' is-dead' : ''}"><div class="watch-player"><img src="${esc(iconSrc(w.portrait))}" alt=""><div class="roster-main"><strong>${esc(w.name)}</strong><small>${p.isDead ? `阵亡 · ${Math.ceil(p.respawnTimer || 0)} 秒` : `等级 ${esc(p.level ?? '?')}`} · ${esc(w.epithet || '')}</small></div><span class="roster-kda">${esc(p.scores?.kills ?? 0)}/${esc(p.scores?.deaths ?? 0)}/${esc(p.scores?.assists ?? 0)}</span></div><div class="watch-skills"><div class="watch-group"><small>召唤师技能 · 可计时</small><div>${(w.summoners || []).map(s => skillButton(w, 'summoner', s)).join('')}</div></div><div class="watch-group"><small>关键技能 · 看到出手再点</small><div>${(w.abilities || []).map(a => skillButton(w, 'ability', a)).join('')}</div></div></div></article>`;
  }).join('');
  const markListHtml = marks.length ? `<div class="mark-live-list">${marks.map(m => `<div class="mark-live-row${m.ready ? ' is-ready' : ' is-cooling'}" data-mark-ready="${Date.now() + Math.max(0, Number(m.remainingSec) || 0) * 1000}"><img src="${esc(iconSrc(m.portrait))}" alt=""><div><strong>${esc(m.championName)} · ${esc(m.name)}</strong><small>${m.kind === 'summoner' ? '召唤师技能' : '英雄技能'} · ${m.source === 'ocr' ? '由屏幕识读自动记下' : '你手动报点'} · 估算基准约 ${esc(m.cooldownSec)} 秒</small></div><span class="mark-live-time">${m.ready ? '已转好（估算）' : `还剩 ${fmtClock(m.remainingSec)}`}</span><button type="button" class="mark-undo" data-undo-mark="${esc(m.id)}" data-ui-icon="close" aria-label="撤销这项计时" title="点错了？撤销"></button></div>`).join('')}</div>` : '';
  const watchPanel = `<section class="side-card roster-panel watch-panel"><div class="side-card-head"><span data-ui-icon="zap" aria-hidden="true"></span> 敌方技能 · 你看到，点一下记时</div><div class="side-card-body"><p class="watch-hint">官方不会提供真实敌方冷却。当你亲眼看到对手交出<b>闪现/大招</b>等，点对应按钮；教练按技能基础冷却启动估算倒计时，到点后仍以你屏幕看到的为准。</p>${markListHtml}${watchHtml || '<p class="note">等待官方接口返回敌方英雄与技能。</p>'}</div></section>`;
  $('livePanel').innerHTML = `${banner}
    <div class="live-head"><div class="live-champ"><img src="${esc(iconSrc(champ.portrait))}" alt=""><div><h2>${esc(champ.name)} <span class="role-tag">${esc((champ.roles || []).join(' · ') || 'ADC')}</span></h2><p>${esc(champ.epithet || own.epithet || '')} · 你正在操控</p></div></div><div class="live-clock"><small>对局时间</small><strong>${esc(snap.timeText || fmtClock(snap.gameTime))}</strong></div>${isDemo ? '<button class="btn ghost" type="button" id="demoRestartBtn" data-ui-icon="refresh">重新演示</button>' : '<button class="btn ghost" type="button" id="liveToPrepBtn" data-ui-icon="map">赛前预案</button>'}</div>
    <div class="live-grid"><div class="live-main">
      ${nowHtml}
      ${assistantHtml}
      ${skillCard}
      <section class="feed-panel"><div class="panel-head"><h3><span class="pulse-dot"></span>提醒时间线</h3><small>${feed.length} 条 · 新提醒在最上方</small></div><div class="feed-list">${feedHtml}</div></section>
      <section class="vitals"><div class="panel-head"><h3>你的状态</h3><small>实时读取 · 只作行动参考</small></div><div class="vitals-body">
        <div class="vital-bars"><div><div class="bar-label"><span>生命值${own.isDead && own.respawnTimer ? ` · 复活 ${Math.ceil(own.respawnTimer)} 秒` : ''}</span><b>${esc(hp)}</b></div><div class="bar hp"><i style="width:${hpPct * 100}%"></i></div></div><div><div class="bar-label"><span>法力值</span><b>${esc(mana)}</b></div><div class="bar mana"><i style="width:${own.manaPct == null ? 0 : Math.max(0, Math.min(1, own.manaPct)) * 100}%"></i></div></div></div>
        <div class="vital-stats"><div class="stat-box"><small>未花金币</small><strong class="goldnum">${Math.round(Number(own.gold) || 0)}</strong><em>金</em></div><div class="stat-box"><small>补刀${snap.gameTime >= 60 ? ` · ${esc(own.csPerMin)}/分` : ''}</small><strong>${esc(sc.cs ?? 0)}</strong><em>刀</em></div><div class="stat-box"><small>击杀 / 阵亡 / 助攻</small><strong>${esc(sc.kills ?? 0)} / ${esc(sc.deaths ?? 0)} / ${esc(sc.assists ?? 0)}</strong></div><div class="stat-box"><small>当前等级</small><strong>${esc(own.level ?? 1)}</strong><em>级</em></div></div>
        <div class="items-row">${itemsHtml}</div>
      </div></section>
    </div><aside class="live-side">
      ${runeLiveCard}
      ${shopCard}
      ${watchPanel}
      ${prio ? `<div class="live-next"><b>开局前记住：</b>${esc(prio.title)}。${esc(prio.text)}</div>` : ''}
    </aside></div>`;
  const exit = $('exitDemoBtn'); if (exit) exit.addEventListener('click', async () => { try { await post('/api/mode', { mode: 'auto' }); setView('live'); await poll(); toast('已退出演示，正在等待你的真实对局'); } catch (e) { toast(e.message); } });
  const again = $('demoRestartBtn'); if (again) again.addEventListener('click', async () => { try { await post('/api/action', { action: 'restart-demo' }); liveSignature = ''; setView('live'); await poll(); } catch (e) { toast(e.message); } });
  const toPrep = $('liveToPrepBtn'); if (toPrep) toPrep.addEventListener('click', () => setView('prep'));
  const shopBtn = $('shopPreviewBtn'); if (shopBtn) shopBtn.addEventListener('click', toggleShopPreview);
  const overlayBtn = $('overlayToggleBtn'); if (overlayBtn) overlayBtn.addEventListener('click', toggleOverlay);
  updateOverlayToggleButton();
  const econHoldBtn = $('econHoldBtn');
  if (econHoldBtn) {
    const holdOn = event => { if (event && event.cancelable) event.preventDefault(); setEconomyOverlay(true); };
    const holdOff = () => setEconomyOverlay(false);
    econHoldBtn.addEventListener('pointerdown', holdOn);
    econHoldBtn.addEventListener('pointerup', holdOff);
    econHoldBtn.addEventListener('pointerleave', holdOff);
    econHoldBtn.addEventListener('pointercancel', holdOff);
    econHoldBtn.addEventListener('keydown', event => { if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) { event.preventDefault(); setEconomyOverlay(true); } });
    econHoldBtn.addEventListener('keyup', event => { if (event.key === ' ' || event.key === 'Enter') setEconomyOverlay(false); });
  }
  const econOverlay = $('econOverlay');
  if (econOverlay) econOverlay.addEventListener('click', event => { if (event.target === econOverlay) setEconomyOverlay(false); });
  setEconomyOverlay(economyHeld);
  $('livePanel').querySelectorAll('[data-mark-skill]').forEach(btn => btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await post('/api/track', { championId: btn.dataset.markChampion, kind: btn.dataset.markKind, key: btn.dataset.markKey });
      liveSignature = ''; await poll(); toast(`已记下：${btn.dataset.markName}。按基础冷却估算倒计时，实际以你看到的为准。`);
    } catch (e) { btn.disabled = false; toast(e.message); }
  }));
  $('livePanel').querySelectorAll('[data-undo-mark]').forEach(btn => btn.addEventListener('click', async () => {
    try { await post('/api/track', { action: 'undo', id: Number(btn.dataset.undoMark) }); liveSignature = ''; await poll(); toast('已撤销这项估算计时'); }
    catch (e) { toast(e.message); }
  }));
}
window.addEventListener('keydown', event => {
  if (event.key !== 'Tab' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  if (currentView !== 'live' || !['connected', 'demo'].includes(serverState?.status || '')) return;
  const target = event.target;
  if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || ''))) return;
  if (!$('econOverlay')) return;
  event.preventDefault();
  setEconomyOverlay(true);
});
window.addEventListener('keyup', event => { if (event.key === 'Tab') setEconomyOverlay(false); });
window.addEventListener('blur', () => setEconomyOverlay(false));
async function startDemo() {
  const btn = $('demoStartBtn'); if (btn) btn.disabled = true;
  try { await post('/api/mode', { mode: 'demo' }); liveSignature = ''; setView('live'); await poll(); }
  catch (e) { toast(e.message); } finally { if (btn) btn.disabled = false; }
}
$('demoStartBtn')?.addEventListener('click', () => startDemo());

/* ---------- 赛前预案 ---------- */
let prepPick = {};
let pickerTarget = null, pickerResults = [], pickerFocus = 0;
function champByApi(apiId) { return dataset.champions.find(c => c.apiId === apiId); }
function roleText(c) { return c.roles?.join(' · ') || '英雄'; }
function renderPrepFields() {
  [[$('prepOwn'), prepPick.own, 'own'], [$('prepSupp'), prepPick.supp, 'enemy'], [$('prepAdc'), prepPick.enemyAdc, 'enemy']].forEach(([button, champ, kind]) => {
    button.querySelector('img').src = iconSrc(champ.portrait || `/assets/icons/${champ.id}.png`); button.querySelector('img').alt = champ.name;
    button.querySelector('strong').textContent = champ.name; button.querySelector('small').textContent = `${champ.epithet} · ${kind === 'enemy' ? '对手' : roleText(champ)}`;
  });
}
function refreshPrep() {
  const seq = ++prepSeq; const params = new URLSearchParams({ ownId: prepPick.own.id, enemyA: prepPick.supp.id, enemyB: prepPick.enemyAdc.id });
  fetch(`/api/prep?${params}`).then(async r => { if (!r.ok) throw new Error('预案暂时无法生成'); return r.json(); }).then(data => { if (seq !== prepSeq || !data.ok) return; $('prepOutput').innerHTML = renderPrep(data.prep); }).catch(e => { if (seq === prepSeq) { $('prepOutput').innerHTML = `<div class="report-empty"><h3>预案暂时无法生成</h3><p>${esc(e.message)}。请先确认本机教练服务仍在运行。</p></div>`; } });
}
function renderPrep(prep) {
  if (!prep?.available) return `<div class="report-empty"><h3>请选择一名英雄</h3><p>${esc(prep?.message || '')}</p></div>`;
  const rec = prep.rec; const runes = rec?.runes, build = rec?.build;
  const prioHtml = (prep.priorities || []).map((p, i) => `<div class="priority-item ${esc(p.tone || 'info')}"><span class="prio-sign">${i + 1}</span><div><strong>${esc(p.title)}</strong><p>${esc(p.text)}</p></div></div>`).join('');
  const phaseHtml = (prep.phases || []).map(p => `<article class="phase-card"><span class="phase-no">${esc(p.label)}</span><strong>${esc(p.title)}</strong><p>${esc(p.text)}</p></article>`).join('');
  const dangerHtml = (prep.dangerAbilities || []).map(a => `<div class="danger-row"><img src="${esc(iconSrc(a.portrait))}" alt=""><div class="danger-body"><strong>${esc(a.champion)} <span class="danger-key">${esc(a.key)}</span>${esc(a.name)}</strong><span class="danger-tags">${esc((a.tags || []).join(' · '))}</span><p>${esc(a.tip)}</p></div></div>`).join('') || '<p class="rec-more">暂无可展示的关键技能，先按基础对线原则执行。</p>';
  const selfHtml = (prep.selfNotes || []).map(n => `<li>${esc(n)}</li>`).join('');
  const teamHtml = (prep.teamRules || []).map(r => `<li><strong>${esc(r.title)}：</strong>${esc(r.text)}</li>`).join('');
  let recHtml = '';
  if (rec) {
    const coreItems = (build?.core || []).map(it => `<span class="ci">${it.icon ? `<img src="${esc(iconSrc(it.icon))}" alt="">` : ''}${esc(it.name)}</span>`).join('<b>→</b>');
    const starter = (build?.starter || []).map(it => esc(it.name)).join(' + ');
    const adaptHtml = (build?.adaptive || []).slice(0, 2).map(a => `<div class="adaptive-line">${a.icon ? `<img src="${esc(iconSrc(a.icon))}" alt="">` : ''}<div><strong>可选 · ${esc(a.name)}</strong>：${esc(a.reason || a.action || '')}</div></div>`).join('');
    recHtml = `<div class="section-label">这一对局的符文与出装 <small>优先按上面的对线思路打；装备随阵容变化</small></div><div class="prep-rec"><div class="rec-card"><small>主流符文底稿</small><div class="rec-keystone"><span style="font-size:28px">✦</span><div><strong>${esc(runes?.keystone || '参考主流符文')}</strong><span>${esc(runes?.primaryTree || '')}${runes?.secondaryTree ? ` · 副系 ${esc(runes.secondaryTree)}` : ''}</span></div></div><div class="rune-names">${(runes?.primary || []).map(n => `<span>${esc(n)}</span>`).join('')}${(runes?.secondary || []).map(n => `<span>${esc(n)}</span>`).join('')}${(runes?.shards || []).map(n => `<span>${esc(n)}</span>`).join('')}</div></div><div class="rec-card"><small>推荐出门到三件套</small>${coreItems ? `<div class="core-preview">${coreItems}</div>` : '<p class="rec-more">样本较少，先按熟悉的核心装路线。</p>'}<p class="rec-more">${starter ? `出门装：${starter}。` : ''}${build?.boots ? `鞋子：${esc(build.boots.name)}（${esc(build.boots.gold)} 金）。` : ''}</p>${adaptHtml || '<p class="rec-more">这套对位的额外针对装优先级不高，先完成主流核心。</p>'}</div></div>`;
  } else recHtml = '<div class="disclaimer-box">这名英雄的下路样本暂时不足，教练给出了对线预案，但没有强行推荐唯一一套符文出装。</div>';
  return `<div class="prep-result"><div class="prep-hero"><div class="prep-title"><img class="prep-portrait" src="${esc(iconSrc(prep.own.portrait))}" alt=""><div><h3>${esc(prep.headline)}</h3><p>${esc(prep.summary)}</p><div class="prep-vs">${(prep.laneEnemies || []).map(e => `<img src="${esc(iconSrc(e.portrait))}" alt="${esc(e.name)}" title="${esc(e.name)}">`).join('')}<small>下路对位重点</small></div></div></div></div><div class="prep-content">
    <div class="section-label">先记住这几条 <small>按重要性排序</small></div><div class="priority-grid">${prioHtml}</div>
    <div class="section-label">对线思路 <small>从第一波兵开始执行</small></div><div class="phase-grid">${phaseHtml}</div>
    <div class="section-label">对位技能与阵容注意 <small>应对这些威胁，不是背连招表</small></div><div class="two-col"><div class="dossier"><strong style="font-size:12px;color:var(--red2)">最需要防的起手</strong>${dangerHtml}</div><div><div class="dossier"><strong style="font-size:12px;color:var(--teal)">你的自保与站位</strong><ul class="mini-list teal">${selfHtml || '<li>先确保尾刀与站位，再考虑换血。</li>'}</ul></div><div class="dossier" style="margin-top:10px"><strong style="font-size:12px;color:var(--gold2)">如果敌方其他位置也参战</strong><ul class="mini-list">${teamHtml || '<li>进入对局后会自动按双方五人更新提醒。</li>'}</ul></div></div></div>
    ${recHtml}<div class="disclaimer-box">${esc(prep.disclaimer)} 对线思路由英雄职业、技能标签与对位规则生成，是通用训练参考，不保证特定版本的数值或胜负。</div>
  </div></div>`;
}
$('prepOwn').addEventListener('click', () => openPicker('own'));
$('prepSupp').addEventListener('click', () => openPicker('supp'));
$('prepAdc').addEventListener('click', () => openPicker('enemyAdc'));

/* ---------- 中文英雄搜索 ---------- */
function searchNorm(value) { return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s\-_·'’.,:：!！?？()（）]/g, ''); }
let searchIndex = [];
function buildSearchIndex() {
  searchIndex = dataset.champions.map(c => { const fields = [[c.name, 12], [c.epithet, 8], [c.apiId, 8], ...(c.aliases || []).map(a => [a, 10]), [c.pinyinFull, 5], [c.pinyinInitials, 3]]; return { c, fields: fields.filter(([f]) => f).map(([raw, weight]) => ({ raw: String(raw), norm: searchNorm(raw), weight })) }; });
}
function searchChampions(query) {
  const q = searchNorm(query);
  if (!q) return [...searchIndex].sort((a, b) => (b.c.roles.includes('射手') ? 120 : b.c.roles.includes('辅助') ? 50 : 0) - (a.c.roles.includes('射手') ? 120 : a.c.roles.includes('辅助') ? 50 : 0) || a.c.name.localeCompare(b.c.name, 'zh-Hans-CN')).map(x => x.c);
  const scored = [];
  for (const item of searchIndex) {
    let score = 0;
    for (const f of item.fields) { if (!f.norm.includes(q)) continue; let bonus = f.norm === q ? 420 : f.norm.startsWith(q) ? 230 : 80; if (f.weight >= 10 && q.length >= 2 && f.norm === q) bonus += 40; score = Math.max(score, bonus * (f.weight / 10)); }
    if (score > 0) scored.push([score, item]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].c.name.localeCompare(b[1].c.name, 'zh-Hans-CN')).map(x => x[1].c);
}
function disabledForTarget(target) { const map = { own: ['supp', 'enemyAdc'], supp: ['own', 'enemyAdc'], enemyAdc: ['own', 'supp'] }; return new Set((map[target] || []).map(k => prepPick[k]?.id).filter(Boolean)); }
function openPicker(target) {
  pickerTarget = target; $('pickerTitle').textContent = target === 'own' ? '选择你的 ADC' : target === 'supp' ? '选择敌方辅助' : '选择敌方射手';
  $('pickerSearch').value = ''; $('pickerBackdrop').hidden = false; renderPicker(); requestAnimationFrame(() => $('pickerSearch').focus());
}
function closePicker() { $('pickerBackdrop').hidden = true; pickerTarget = null; }
function renderPicker() {
  const disabled = disabledForTarget(pickerTarget); pickerResults = searchChampions($('pickerSearch').value); pickerFocus = Math.min(pickerFocus, Math.max(0, pickerResults.length - 1));
  const q = $('pickerSearch').value.trim(); $('pickerMeta').textContent = q ? `“${q}” 找到 ${pickerResults.length} 位英雄 · 支持中文名、外号、全拼、首字母，例如 efls / 太阳妈` : `全部 ${dataset.champions.length} 位英雄 · 可直接输入中文、拼音或外号；↑↓ 选择，Enter 确认`;
  $('pickerResults').innerHTML = pickerResults.length ? pickerResults.map((c, i) => `<button type="button" class="picker-option${i === pickerFocus ? ' is-focus' : ''}" data-index="${i}" ${disabled.has(c.id) ? 'disabled' : ''}><img src="${esc(iconSrc(c.portrait || `/assets/icons/${c.id}.png`))}" alt=""><span><strong>${esc(c.name)}</strong><small>${esc(c.epithet)} · ${esc(roleText(c))}${disabled.has(c.id) ? ' · 已在用' : ''}</small></span></button>`).join('') : `<div class="picker-empty"><strong>没有找到“${esc(q)}”</strong><small>试试官方称号、常用外号或首字母：寒冰 / 女警 / 猫咪 / jks</small></div>`;
  const focusEl = $('pickerResults').querySelector('.is-focus:not([disabled])'); if (focusEl) focusEl.scrollIntoView({ block: 'nearest' });
}
function choosePickerIndex(index) { const champ = pickerResults[index]; if (!champ || disabledForTarget(pickerTarget).has(champ.id)) return; prepPick[pickerTarget] = champ; renderPrepFields(); closePicker(); refreshPrep(); }
$('pickerResults').addEventListener('click', event => { const btn = event.target.closest('.picker-option'); if (!btn || btn.disabled) return; choosePickerIndex(Number(btn.dataset.index)); });
$('pickerSearch').addEventListener('input', () => { pickerFocus = 0; renderPicker(); });
$('pickerSearch').addEventListener('keydown', event => {
  if (event.key === 'Escape') { closePicker(); return; }
  if (event.key === 'Enter') { event.preventDefault(); const usable = pickerResults.findIndex((c, i) => i >= pickerFocus && !disabledForTarget(pickerTarget).has(c.id)); choosePickerIndex(usable >= 0 ? usable : pickerFocus); return; }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (!pickerResults.length) return; let i = pickerFocus; for (let step = 0; step < pickerResults.length; step++) { i = (i + (event.key === 'ArrowDown' ? 1 : -1) + pickerResults.length) % pickerResults.length; if (!disabledForTarget(pickerTarget).has(pickerResults[i].id)) break; } pickerFocus = i; renderPicker(); }
});
$('pickerClose').addEventListener('click', closePicker);
$('pickerBackdrop').addEventListener('click', event => { if (event.target === $('pickerBackdrop')) closePicker(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('pickerBackdrop').hidden) closePicker(); });

/* ---------- 启动 ---------- */
async function init() {
  renderPrepFieldsBase();
  screenCoach = createScreenCoach({ getState: () => serverState, post, toast });
  initFlashUi();
  initFlashTrackerUi();
  try {
    const response = await fetch('/assets/data/champions.json'); if (!response.ok) throw new Error('英雄资料读取失败');
    dataset = await response.json(); if (!Array.isArray(dataset.champions) || dataset.champions.length !== 173) throw new Error('英雄资料不完整');
    buildSearchIndex();
    prepPick = { own: champByApi('Jinx'), supp: champByApi('Leona'), enemyAdc: champByApi('Caitlyn') };
    if (!prepPick.own || !prepPick.supp || !prepPick.enemyAdc) throw new Error('示例英雄不在本地数据中');
    renderPrepFields(); refreshPrep();
    if (compactStandalone) setView('bp');
    else {
      setView('live');
      renderHomeClient(null);
    }
    await poll();
    pollTimer = setInterval(poll, 750);
  } catch (e) { renderHomeLoadError(e?.message || '请关闭后重新从桌面快捷方式打开教练。'); }
}
function renderPrepFieldsBase() { /* 先显示静态默认文案，数据加载完成后替换为带图标的真实英雄卡。 */ }
init();
