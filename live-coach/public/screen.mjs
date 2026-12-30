/**
 * 屏幕识读：真实对局中桌面版自动采集本机画面，浏览器版可手动共享回退。
 * 在本机裁剪左下聊天区并用 Tesseract 识别；截图只进入 canvas，不上传、不落盘。
 * 服务器只接收识别出的文字/小地图裁剪再生成提醒。
 * 纯计算/规则函数放在文件顶部，便于 Node 回归测试。
 */

export const OCR_REGIONS = Object.freeze({
  chat: Object.freeze({ label: '左下聊天区（推荐）', x: 0.008, y: 0.48, width: 0.472, height: 0.405 }),
  wide: Object.freeze({ label: '左侧更大范围', x: 0.004, y: 0.33, width: 0.57, height: 0.57 }),
});

export const MINIMAP_QUALITY_LABEL = Object.freeze({ high: '匹配度较高', medium: '匹配度中等', low: '匹配度偏低' });

/** 把归一化区域换算成原图像素；返回整数 canvas 尺寸和源图坐标。 */
export function regionRect(region, width, height) {
  const w = Math.max(1, Math.floor(Number(width) || 0));
  const h = Math.max(1, Math.floor(Number(height) || 0));
  const x = Math.max(0, Math.min(w - 1, Math.round(w * region.x)));
  const y = Math.max(0, Math.min(h - 1, Math.round(h * region.y)));
  const rw = Math.max(1, Math.min(w - x, Math.round(w * region.width)));
  const rh = Math.max(1, Math.min(h - y, Math.round(h * region.height)));
  return { sx: x, sy: y, sw: rw, sh: rh };
}

/** 把 Tesseract 的 data.text/lines 统一成 [{ text, confidence }]。 */
export function extractOcrLines(data) {
  if (!data || typeof data !== 'object') return [];
  if (Array.isArray(data.lines) && data.lines.length) {
    return data.lines.map(line => ({ text: String(line.text ?? '').trim(), confidence: Number(line.confidence) || 0 })).filter(line => line.text);
  }
  // v6/v7 的精简结果可能只给 text；嵌套 blocks 在旧版可用。
  const nested = [];
  if (!Array.isArray(data.lines) && Array.isArray(data.blocks)) {
    for (const block of data.blocks || []) for (const para of block.paragraphs || []) for (const line of para.lines || []) {
      const text = String(line.text ?? '').trim();
      if (text) nested.push({ text, confidence: Number(line.confidence) || 0 });
    }
  }
  if (nested.length) return nested;
  return String(data.text || '').split(/\r?\n/).map(text => ({ text: text.trim(), confidence: 0 })).filter(line => line.text);
}

/** 把短置信度转换为回执文字；仅用于界面说明。 */
export function confidenceText(value) {
  const n = Math.max(0, Math.min(100, Number(value) || 0));
  if (!n) return '未给出置信度';
  return n >= 78 ? '较清晰' : n >= 55 ? '可能有误' : '较模糊';
}

export function createScreenCoach({ getState, post, toast }) {
  const $ = id => document.getElementById(id);
  const video = $('screenVideo'), canvas = $('screenCanvas');
  const mapCanvas = $('screenMapCanvas');
  const dock = $('screenDock'), shareBtn = $('screenShareBtn'), stopBtn = $('screenStopBtn');
  const topBtn = $('screenTopBtn');
  let stream = null;
  let worker = null;
  let workerPromise = null;
  let status = 'off'; // off | requesting | loading | scanning | error
  let running = false;
  let generation = 0;
  let scanTimer = null;
  let progress = '';
  let lastError = '';
  let localLines = [];
  let lastSignals = [];
  let lastResult = null;
  let localMessage = '';
  let lastOcrMs = 0;
  let lastOcrAt = 0;
  let recognizedLocally = false;
  let localMinimap = null;
  let localMapError = '';
  // auto：对局中自动抓本机屏幕；manual：浏览器 getDisplayMedia 回退路径。
  let captureMode = null;
  let autoBitmap = null;
  let autoSuppressed = false;
  let lastCaptureMs = 0;
  const region = OCR_REGIONS.chat;

  const eligible = () => {
    const s = getState();
    return s?.mode === 'auto' && s?.status === 'connected' && Boolean(s.snapshot);
  };
  const frameWidth = () => captureMode === 'auto' ? (autoBitmap?.width || 0) : (video.videoWidth || 0);
  const frameHeight = () => captureMode === 'auto' ? (autoBitmap?.height || 0) : (video.videoHeight || 0);
  const frameSource = () => captureMode === 'auto' ? autoBitmap : video;
  const label = () => ({
    off: '未开启',
    requesting: '等待授权',
    loading: '准备识读模型',
    scanning: '正在识读',
    error: '需要重试',
  }[status] || '未开启');
  const timeOnly = ms => {
    if (!ms) return '';
    try { return new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }); } catch { return ''; }
  };
  const clearElement = el => { while (el.firstChild) el.removeChild(el.firstChild); };
  const span = (className, text) => { const el = document.createElement('span'); el.className = className; el.textContent = text; return el; };

  function renderUi() {
    const server = getState()?.screen || {};
    const can = eligible();
    dock.hidden = !can;
    topBtn.hidden = !can;
    if (!can) return;
    const active = ['requesting', 'loading', 'scanning'].includes(status);
    const hasRecentResult = Boolean(lastResult || server.lastAt);
    const autoMode = captureMode === 'auto';
    const autoAvailable = getState()?.screenCapture?.available !== false;
    shareBtn.disabled = active;
    shareBtn.textContent = status === 'requesting' ? '请在弹窗中选择…'
      : status === 'loading' ? (autoMode ? '正在准备自动识读…' : '正在加载本机模型…')
      : status === 'scanning' ? (autoMode ? '自动共享运行中' : '正在识读 · 保持共享')
      : status === 'error' ? (autoMode ? '重试自动共享' : '重新共享屏幕')
      : (autoAvailable ? '自动共享已待命' : '共享游戏屏幕');
    stopBtn.hidden = !active;
    const pill = $('screenStatusPill');
    pill.dataset.state = status === 'scanning' ? 'scanning' : status === 'error' ? 'error' : active ? 'loading' : 'off';
    $('screenStatusText').textContent = label();
    topBtn.setAttribute('aria-pressed', String(status === 'scanning'));
    $('screenTopState').textContent = status === 'scanning' ? '开' : status === 'loading' || status === 'requesting' ? '…' : '关';
    $('screenTopBtn').title = active ? '屏幕识读已开启，点击查看识读回执' : autoAvailable ? '进入真实对局后自动采集游戏画面，在本机识读聊天与小地图；可点此查看回执' : '可选：主动共享游戏屏幕，在本机识读聊天文字';
    const stats = $('screenStats');
    if (status === 'scanning') stats.textContent = lastOcrAt ? `最近更新 ${timeOnly(lastOcrAt)}${lastOcrMs ? ` · 本轮 ${lastOcrMs} ms` : ''}` : '模型已就绪，等待第一帧';
    else if (status === 'loading') stats.textContent = progress || '正在加载中文与英文文字模型';
    else if (status === 'requesting') stats.textContent = '请在浏览器弹窗里选择画面';
    else if (status === 'error') stats.textContent = '未在识读';
    else stats.textContent = server.observations ? `后端已收到 ${server.observations} 轮本地文字` : autoSuppressed ? '已停止，本场不再自动采集' : autoAvailable ? '等待真实对局' : '等待共享画面';
    if (status === 'requesting') { $('screenReadTitle').textContent = '等待你选择共享画面'; $('screenReadSub').textContent = '选「整个屏幕」或英雄联盟游戏窗口；不要选当前教练标签页。'; }
    else if (status === 'loading') { $('screenReadTitle').textContent = '正在准备本机文字模型'; $('screenReadSub').textContent = '首次加载需要多等几秒，之后会复用缓存；此步骤不读取屏幕以外的内容。'; }
    else if (status === 'scanning') { $('screenReadTitle').textContent = autoMode ? '自动识读运行中' : '本地识读运行中'; $('screenReadSub').textContent = lastError || (autoMode ? '自动采集游戏画面，只在本机裁剪左下聊天区和小地图；文字与头像都在本机识别，不上传、不保存截图。' : '只裁剪画面左下聊天区和小地图区域；文字与头像都在本机识别，不上传、不保存截图。'); }
    else if (status === 'error') { $('screenReadTitle').textContent = '识读没有继续运行'; $('screenReadSub').textContent = lastError || '请重试或继续使用官方接口的实时提醒。'; }
    else { $('screenReadTitle').textContent = hasRecentResult ? '识读已停止' : '尚未读取屏幕'; $('screenReadSub').textContent = localMessage || (autoAvailable ? '进入真实对局后自动读取画面；不在对局时不会采集屏幕。' : '共享时才会读取画面，不共享时完全没有截屏权限。'); }

    const transcript = $('screenTranscript'); clearElement(transcript);
    const lines = status === 'scanning' && (server.active || recognizedLocally) ? (localLines.length ? localLines : (server.lines || [])) : [];
    if (lines.length) {
      for (const line of lines.slice(0, 10)) {
        const item = document.createElement('span');
        item.className = 'screen-text-line';
        item.title = `OCR 置信度 ${Math.round(Number(line.confidence) || 0)}% · ${confidenceText(line.confidence)}`;
        item.textContent = line.text;
        transcript.appendChild(item);
      }
    } else transcript.appendChild(span('screen-empty', status === 'scanning' ? '画面中暂未辨认出文字。请确认游戏画面可见，并显示左下聊天区。' : (autoAvailable ? '进入真实对局后，这里会显示从聊天区辨认出的文字。' : '共享后，这里会显示从聊天区辨认出的文字。')));

    const signalsEl = $('screenSignals'); clearElement(signalsEl);
    const matched = (server.matched || []).slice(-4).reverse();
    const castReceipts = (server.casts || []).slice(-2).reverse();
    const current = status === 'scanning' ? (lastSignals.length ? lastSignals : (server.lastSignals || [])) : [];
    if (current.length) {
      for (const sig of current) {
        const row = document.createElement('div'); row.className = `screen-signal tone-${String(sig.tone || 'info').replace(/[^a-z]/g, '')}`;
        row.appendChild(span('screen-signal-title', sig.title));
        row.appendChild(span('screen-signal-quote', `原文：${sig.quote}`));
        signalsEl.appendChild(row);
      }
    } else if (matched.length) {
      for (const m of matched) {
        const row = document.createElement('div'); row.className = 'screen-signal';
        row.appendChild(span('screen-signal-title', `${m.title} · ${m.gameTime != null ? `${Math.floor(Number(m.gameTime) / 60)}:${String(Math.floor(Number(m.gameTime) % 60)).padStart(2, '0')}` : '已提醒'}`));
        row.appendChild(span('screen-signal-quote', `原文：${m.quote}`));
        signalsEl.appendChild(row);
      }
    } else if (!castReceipts.length) signalsEl.appendChild(span('screen-empty', '例如：敌方交闪、队友提醒打野不见了、队友叫撤；聊天框出现「XX使用了闪现」会自动开始计时。'));
    for (const c of castReceipts) {
      const row = document.createElement('div'); row.className = 'screen-signal tone-good';
      row.appendChild(span('screen-signal-title', `对局计时：${c.championName} 使用了${c.name}`));
      row.appendChild(span('screen-signal-quote', `原文：${c.quote}`));
      signalsEl.appendChild(row);
    }

    const mm = localMinimap || getState()?.minimap || server.minimap || {};
    const mapLine = $('screenMapLine'), mapMeta = $('screenMapMeta'), sightEl = $('screenSightings');
    if (mapLine && mapMeta) {
      clearElement(mapLine); clearElement(mapMeta); if (sightEl) clearElement(sightEl);
      const scanningNow = status === 'scanning';
      const last = mm.last || null;
      const seen = mm.lastSeen || null;
      const seenAge = mm.lastSeenAgeSec == null ? null : Number(mm.lastSeenAgeSec);
      const allSight = scanningNow && Array.isArray(mm.sightings) ? mm.sightings : [];
      const confirmed = allSight.filter(s => s && s.confirmed);
      const tentative = allSight.filter(s => s && !s.confirmed);
      const lead = confirmed.find(s => s.isJungler) || confirmed[0] || null;
      // 有 ONNX 多英雄回执时展示全部已确认目标；旧的单头像模板兜底仍走原来的单行文案。
      const multi = scanningNow && Boolean(last?.engine === 'onnx' || allSight.length);
      const renderSightings = () => {
        if (!sightEl) return;
        for (const s of allSight.slice(0, 8)) {
          const chip = document.createElement('span');
          chip.className = `screen-sighting${s.confirmed ? '' : ' is-tentative'}`;
          if (s.champion?.icon) { const img = document.createElement('img'); img.src = s.champion.icon; img.alt = ''; chip.appendChild(img); }
          const tx = document.createElement('b');
          tx.textContent = s.confirmed ? (s.headline || `敌方${s.champion?.name || '英雄'}在${s.short || '小地图'}`) : `确认中：${s.champion?.name || '英雄'} · ${s.short || '小地图'}`;
          chip.appendChild(tx);
          const pct = document.createElement('em'); pct.textContent = `${Math.round(Math.max(0, Math.min(1, Number(s.score) || 0)) * 100)}%`; chip.appendChild(pct);
          chip.title = `${s.advice || ''} · 已看到 ${Number(s.frames) || 1} 帧（画面估算，可能有几秒延迟）`;
          sightEl.appendChild(chip);
        }
      };
      if (!scanningNow) {
        mapLine.appendChild(span('screen-empty', '进入真实对局并自动读取画面后，在本机估算敌方英雄所在区域。'));
      } else if (multi && lead) {
        mapLine.appendChild(span('screen-map-zone', lead.headline || `敌方${lead.champion?.name || '英雄'}在${lead.short || '小地图'}`));
        mapLine.appendChild(span(`screen-map-quality q-${String(lead.quality || 'low').replace(/[^a-z]/g, '')}`, MINIMAP_QUALITY_LABEL[lead.quality] || '匹配度偏低'));
        const advice = lead.advice ? `${lead.advice} · ` : '';
        mapMeta.textContent = `已确认 ${confirmed.length} 名敌方英雄（连续 2 帧确认）· ${advice}位置来自本机画面估算，可能有几秒延迟，以你屏幕看到的为准。`;
        renderSightings();
      } else if (multi && tentative.length) {
        const first = tentative[0];
        mapLine.appendChild(span('screen-map-zone is-pending', `确认中：${first.headline || `敌方${first.champion?.name || '英雄'}在${first.short || '小地图'}`}`));
        mapLine.appendChild(span(`screen-map-quality q-${String(first.quality || 'low').replace(/[^a-z]/g, '')}`, MINIMAP_QUALITY_LABEL[first.quality] || '匹配度偏低'));
        mapMeta.textContent = '第一帧疑似看到头像，下一帧若仍能对上才会确认并写入提醒；不是实时坐标，以你屏幕看到的为准。';
        renderSightings();
      } else if (multi) {
        mapLine.appendChild(span('screen-empty', '这一帧没有认出敌方英雄头像（可能未露头、被遮挡或漏检；没看到不代表安全）。'));
        if (last?.detection?.countAfterRoster === 0 && last?.detection?.count > 0) mapMeta.textContent = `模型这一帧看过 ${last.detection.count} 个候选，但都不在本局敌方名单里，已忽略。`;
        else mapMeta.textContent = '只在本机使用小地图画面估算，不上传、不保存；请保持游戏画面可见。';
      } else if (last?.found) {
        mapLine.appendChild(span('screen-map-zone', last.headline || `敌方打野在${last.short || '小地图'}上`));
        mapLine.appendChild(span(`screen-map-quality q-${String(last.quality || 'low').replace(/[^a-z]/g, '')}`, MINIMAP_QUALITY_LABEL[last.quality] || '匹配度偏低'));
        const advice = last.advice ? `${last.advice} · ` : '';
        mapMeta.textContent = `匹配度 ${Math.round(Math.max(0, Math.min(1, Number(last.score) || 0)) * 100)}% · ${advice}位置来自画面估算，可能有几秒延迟，以你屏幕看到的为准。`;
      } else if (mm.lastError) {
        mapLine.appendChild(span('screen-empty', `小地图识别暂不可用：${mm.lastError}`));
        mapMeta.textContent = '文字识读与官方公开数据仍可继续使用。';
      } else if (localMapError) {
        mapLine.appendChild(span('screen-empty', localMapError));
        mapMeta.textContent = '小地图位置来自本机 layout 读取；没有发送裁剪就不会更新估位。';
      } else if (seen && Number.isFinite(seenAge) && seenAge <= 60) {
        mapLine.appendChild(span('screen-map-zone is-stale', `上次看到：敌方打野${seen.champion?.name || ''}在${seen.short || seen.zone?.short || '小地图上'}`));
        mapMeta.textContent = `${seenAge} 秒前 · 这一帧没匹配到头像，可能被遮挡或漏检；不能当作安全。`;
      } else if (last?.at) {
        mapLine.appendChild(span('screen-empty', '这一帧没有匹配到敌方地图像。'));
        mapMeta.textContent = '可能图标被遮挡或识别漏检，不代表安全。';
      } else {
        mapLine.appendChild(span('screen-empty', '等待第一张小地图画面…'));
      }
    }
  }

  async function ensureWorker() {
    if (worker) return worker;
    if (workerPromise) return workerPromise;
    workerPromise = (async () => {
      const module = await import('/vendor/tesseract/tesseract.esm.min.js');
      const T = module.createWorker ? module : module.default;
      if (!T?.createWorker) throw new Error('本地 OCR 模块不完整');
      const origin = window.location.origin;
      progress = '正在启动本地文字识别引擎…';
      renderUi();
      const w = await T.createWorker('chi_sim+eng', 1, {
        workerPath: `${origin}/vendor/tesseract/worker.min.js`,
        corePath: `${origin}/vendor/tesseract/tesseract-core-simd-lstm.wasm.js`,
        langPath: `${origin}/vendor/tesseract/lang`,
        gzip: true,
        logger: message => {
          if (status !== 'loading' || !message?.status) return;
          const pct = Number.isFinite(Number(message.progress)) ? ` ${Math.round(Number(message.progress) * 100)}%` : '';
          progress = `${message.status}${pct}`;
          $('screenStats').textContent = progress;
        },
      });
      worker = w;
      return w;
    })();
    try { return await workerPromise; } catch (error) { workerPromise = null; throw error; }
  }

  function drawRegion() {
    const srcW = frameWidth(), srcH = frameHeight();
    if (!srcW || !srcH || !frameSource()) throw new Error('还没有收到可用的屏幕画面');
    const rect = regionRect(region, srcW, srcH);
    // 1.5 倍放大、转灰度并略增强对比，帮助文字在透明聊天底上分离。
    const scale = 1.5;
    canvas.width = Math.round(rect.sw * scale);
    canvas.height = Math.round(rect.sh * scale);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.filter = 'grayscale(1) contrast(1.28)';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(frameSource(), rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, canvas.width, canvas.height);
    ctx.filter = 'none';
  }

  function drawMinimapRegion() {
    const layout = getState()?.minimapSettings?.layout;
    const f = layout?.fractions;
    if (!layout?.available || !f) throw new Error('尚未取得小地图识别区域（请确认自动采集到完整游戏画面）');
    if (!mapCanvas) throw new Error('缺少小地图画布');
    const srcW = frameWidth(), srcH = frameHeight();
    if (!srcW || !srcH || !frameSource()) throw new Error('还没有收到可用的屏幕画面');
    const rect = regionRect({ x: f.x, y: f.y, width: f.w, height: f.h }, srcW, srcH);
    mapCanvas.width = Math.max(1, Math.round(rect.sw));
    mapCanvas.height = Math.max(1, Math.round(rect.sh));
    const ctx = mapCanvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(frameSource(), rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, mapCanvas.width, mapCanvas.height);
    return rect;
  }

  function schedule(nextGeneration, delay = 1500) {
    clearTimeout(scanTimer);
    if (!running || nextGeneration !== generation) return;
    scanTimer = setTimeout(() => scan(nextGeneration), delay);
  }

  async function scan(scanGeneration) {
    if (!running || scanGeneration !== generation) return;
    const started = performance.now();
    try {
      await ensureWorker();
      if (!running || scanGeneration !== generation) return;
      if (status === 'loading') { status = 'scanning'; progress = ''; renderUi(); }
      if (captureMode === 'auto') {
        // 自动路径：由本机服务调用 ffmpeg gdigrab 抓一帧当前桌面；画面不经磁盘、不出本机。
        const captureStarted = performance.now();
        let nextFrame;
        try { nextFrame = await fetchAutoFrame(); }
        catch (error) {
          if (!running || scanGeneration !== generation) return;
          if (error?.code === 'AUTO_SESSION') {
            autoSuppressed = true;
            lastError = '当前对局已结束，自动屏幕识读已停止。';
            await stop({ notify: false, message: lastError });
            return;
          }
          lastError = `自动采集这一帧失败：${String(error?.message || error)}`;
          renderUi();
          schedule(scanGeneration, 2600);
          return;
        }
        if (!running || scanGeneration !== generation) { try { nextFrame?.close?.(); } catch { /* noop */ } return; }
        try { autoBitmap?.close?.(); } catch { /* noop */ }
        autoBitmap = nextFrame; lastCaptureMs = Math.round(performance.now() - captureStarted);
      }
      drawRegion();
      let mapPayload = null;
      localMapError = '';
      try {
        drawMinimapRegion();
        const mapData = mapCanvas.toDataURL('image/png');
        if (mapData && mapData.length <= 1500000) mapPayload = { image: mapData };
        else localMapError = '小地图裁剪过大，这一轮没有发送识别。';
      } catch (mapError) {
        localMapError = `小地图裁剪未就绪：${String(mapError?.message || mapError)}`;
      }
      // blocks 包含逐行文字和置信度；默认输出只有纯文字，界面就无法显示可信度。
      const result = await worker.recognize(canvas, {}, { text: true, blocks: true });
      if (!running || scanGeneration !== generation) return;
      const ms = Math.round(performance.now() - started);
      const lines = extractOcrLines(result?.data).slice(0, 24);
      localLines = lines; lastOcrMs = ms; lastOcrAt = Date.now(); lastError = '';
      const observeBody = { lines, ocrMs: ms };
      if (mapPayload) observeBody.minimap = mapPayload;
      const response = await post('/api/screen/observe', observeBody);
      if (scanGeneration !== generation) return;
      const screen = response.screen || {};
      recognizedLocally = true; lastResult = response;
      lastSignals = screen.lastSignals || [];
      if (Array.isArray(screen.lines)) localLines = screen.lines;
      if (screen.minimap) localMinimap = screen.minimap;
      lastOcrMs = screen.lastOcrMs || ms;
      renderUi();
      if (currentViewIsLive()) window.dispatchEvent(new CustomEvent('live-coach:screen-updated'));
      schedule(scanGeneration, 1400);
    } catch (error) {
      if (!running || scanGeneration !== generation) return;
      const message = String(error?.message || error || '未知错误');
      if (/Failed to fetch|409|400/.test(message)) {
        lastError = '本机教练会话已变化或暂时不可用，屏幕识读已停止；请回到对局后重试。';
        toast('屏幕识读已暂停：教练会话已变化');
        await stop({ notify: false, message: '对局或识读服务状态已变化，请回到对局后重试。' });
        return;
      }
      lastError = `这一轮没有读出：${message}`;
      renderUi();
      schedule(scanGeneration, 2600);
    }
  }
  const currentViewIsLive = () => !$('livePanel')?.hidden;

  async function fetchAutoFrame() {
    let response;
    try { response = await fetch('/api/screen/capture', { headers: { 'X-Live-Coach': '1' }, cache: 'no-store' }); }
    catch (error) { throw new Error(`连不上本机自动采集服务：${String(error?.message || error)}`); }
    if (!response.ok) {
      let info = null;
      try { info = await response.json(); } catch { /* 非 JSON 错误按状态码处理 */ }
      const error = new Error(info?.message || `自动采集返回 ${response.status}`);
      error.code = response.status === 409 ? 'AUTO_SESSION' : 'AUTO_CAPTURE';
      throw error;
    }
    const blob = await response.blob();
    if (!blob || !blob.size) throw new Error('自动采集没有返回画面。');
    try { return await createImageBitmap(blob); }
    catch (error) { throw new Error(`自动采集画面解码失败：${String(error?.message || error)}`); }
  }

  async function startAuto() {
    if (!eligible()) { toast('进入真实对局后会自动开始屏幕识读'); return; }
    if (running) return;
    const myGeneration = ++generation;
    captureMode = 'auto'; status = 'loading'; progress = '正在准备本机自动识读…';
    lastError = ''; localMessage = ''; localLines = []; lastSignals = []; lastResult = null; recognizedLocally = false; lastOcrAt = 0; lastOcrMs = 0; localMinimap = null; localMapError = '';
    renderUi();
    try {
      await ensureWorker();
      if (myGeneration !== generation) return;
      running = true; status = 'scanning'; progress = ''; renderUi();
      schedule(myGeneration, 60);
      toast('屏幕识读已自动开启：进入对局后在本机采集游戏画面，可随时停止');
    } catch (error) {
      if (myGeneration !== generation) return;
      running = false;
      status = 'error'; lastError = `本机文字模型加载失败：${String(error?.message || error)}`;
      renderUi();
      toast('自动屏幕识读没有启动；可点「重试自动共享」');
    }
  }

  async function stop({ notify = true, message = '' } = {}) {
    generation += 1; running = false; clearTimeout(scanTimer); scanTimer = null;
    try { if (stream) for (const track of stream.getTracks()) { track.onended = null; track.stop(); } } catch { /* 已结束的轨道无需处理 */ }
    stream = null; video.onended = null; try { video.srcObject = null; } catch { /* noop */ }
    try { autoBitmap?.close?.(); } catch { /* 已释放 */ }
    autoBitmap = null; captureMode = null; lastCaptureMs = 0;
    status = 'off'; progress = ''; localLines = []; lastSignals = []; lastResult = null; recognizedLocally = false; lastOcrAt = 0; lastOcrMs = 0; localMinimap = null; localMapError = '';
    localMessage = message;
    renderUi();
    if (notify) { try { await post('/api/screen/stop', {}); } catch { /* 对局结束后后端已经收尾 */ } }
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('live-coach:screen-updated'));
  }

  async function start() {
    if (!eligible()) { toast('请先进入一场真实的召唤师峡谷对局，再开启屏幕识读'); return; }
    if (running) return;
    if (!navigator.mediaDevices?.getDisplayMedia) { status = 'error'; lastError = '这个浏览器不支持屏幕共享。请用新版 Edge 或 Chrome 打开教练，或继续使用实时文字提醒。'; renderUi(); return; }
    const myGeneration = ++generation;
    captureMode = 'manual'; autoSuppressed = false;
    try { autoBitmap?.close?.(); } catch { /* noop */ }
    autoBitmap = null;
    status = 'requesting'; lastError = ''; localMessage = ''; progress = ''; localLines = []; lastSignals = []; lastResult = null; recognizedLocally = false; lastOcrAt = 0; lastOcrMs = 0; localMinimap = null; localMapError = '';
    renderUi();
    let opened = null;
    try {
      opened = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 4, max: 10 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      if (myGeneration !== generation) { for (const track of opened.getTracks()) track.stop(); return; }
      stream = opened; running = true; video.srcObject = stream;
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') throw new Error('共享画面已结束');
      track.addEventListener('ended', () => {
        if (running) { toast('屏幕共享已停止，实时文字提醒继续由官方接口提供'); stop({ notify: true, message: '共享已由你或浏览器停止。' }); }
      }, { once: true });
      await video.play();
      if (!video.videoWidth) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('共享的视频还没有准备好，请重新选择游戏窗口或整个屏幕')), 5000);
          video.addEventListener('loadedmetadata', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
      }
      if (myGeneration !== generation) return;
      status = 'loading'; progress = '正在加载中英文文字模型…'; renderUi();
      await ensureWorker();
      if (myGeneration !== generation) return;
      status = 'scanning'; progress = ''; renderUi();
      schedule(myGeneration, 80);
      toast('屏幕识读已开启：只在本机读取画面左下聊天区和小地图，可随时停止');
    } catch (error) {
      if (myGeneration !== generation && !running) return;
      try { if (opened) for (const t of opened.getTracks()) t.stop(); } catch { /* noop */ }
      stream = null; running = false; video.srcObject = null; captureMode = null;
      const name = String(error?.name || '');
      const denied = name === 'NotAllowedError' || name === 'AbortError' || name === 'SecurityError';
      status = 'error';
      lastError = denied ? '没有获得屏幕共享授权。点击「重新共享屏幕」，在弹窗里选择游戏窗口或整个屏幕并允许。' : `屏幕识读启动失败：${String(error?.message || error)}`;
      localMessage = '';
      renderUi();
      toast(denied ? '没有开启屏幕共享；实时文字提醒仍可使用' : '屏幕识读启动失败，请重试或继续看文字提醒');
    }
  }

  function beginCapture() {
    if (!eligible()) { toast('请先进入一场真实的召唤师峡谷对局，再开启屏幕识读'); return; }
    autoSuppressed = false;
    if (getState()?.screenCapture?.available === false) start();
    else startAuto();
  }
  shareBtn.addEventListener('click', beginCapture);
  stopBtn.addEventListener('click', async () => { autoSuppressed = true; await stop({ notify: true, message: '你已手动停止屏幕识读。' }); toast('屏幕识读已停止，官方接口的文字提醒不受影响'); });
  topBtn.addEventListener('click', () => {
    if (status === 'off' || status === 'error') { beginCapture(); return; }
    dock.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  window.addEventListener('beforeunload', () => {
    generation += 1; running = false; clearTimeout(scanTimer);
    try { if (stream) for (const t of stream.getTracks()) t.stop(); } catch { /* noop */ }
    try { autoBitmap?.close?.(); } catch { /* noop */ }
    try { if (worker) worker.terminate(); } catch { /* noop */ }
  });
  window.addEventListener('live-coach:sync-screen', () => {
    // 对局中自动开始；对局结束/离开真实对局时停止识别并让后端清理状态。
    const s = getState();
    if (!eligible()) {
      autoSuppressed = false;
      if (running || status !== 'off') stop({ notify: Boolean(s?.mode === 'auto' && s?.status === 'connected'), message: '当前没有进行中的真实对局，屏幕识读已停止。' });
      else renderUi();
      return;
    }
    renderUi();
    if (!running && !autoSuppressed && status === 'off' && s?.screenCapture?.available !== false) startAuto();
  });

  return {
    sync() { window.dispatchEvent(new Event('live-coach:sync-screen')); },
    render: renderUi,
    stop,
  };
}
