/* LOL 助手 · 本区战绩：作为 LOL 助手的一个子集（由纯净助手「本区战绩」页迁入）。
 * 只读本机客户端：沿用 /api/clean/state 与 /api/clean/call；不保存、不上传任何账号信息。
 * 英雄头像继续由 /clean/assets/images/ 提供，本脚本把相对路径重写到该目录。 */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const QUEUE_NAMES = {0: '自定义', 400: '征召匹配', 420: '单双排位', 430: '匹配', 440: '灵活排位', 450: '极地大乱斗', 480: '快速模式', 490: '快速匹配', 700: '冠军杯赛', 830: '人机入门', 840: '人机简单', 850: '人机一般', 900: '无限乱斗', 1020: '克隆大作战', 1090: '云顶匹配', 1100: '云顶排位', 1130: '云顶狂暴', 1160: '云顶双人', 1700: '斗魂竞技场', 1900: '无限火力', 2400: '海克斯大乱斗'};
  const TIER_NAMES = {CHALLENGER: '最强王者', GRANDMASTER: '傲世宗师', MASTER: '超凡大师', DIAMOND: '钻石', EMERALD: '翡翠', PLATINUM: '铂金', GOLD: '黄金', SILVER: '白银', BRONZE: '黄铜', IRON: '黑铁', NONE: '未定级'};

  let connection = {connected: false, message: '正在读取客户端状态', phase: ''};
  let me = null;
  let stateFailed = '';
  let stateInflight = false;
  let history = {summoner: null, rankedInfo: null, games: [], begin: 0, end: 0, loading: false, searched: false, query: '', error: ''};
  let filters = {result: 'all', queue: 'all', hero: 'all'};
  let heroes = null;
  let heroPromise = null;
  let searchSeq = 0;

  function esc(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[char])); }
  function number(value, fallback = 0) { const result = Number(value); return Number.isFinite(result) ? result : fallback; }
  function formatNumber(value) { return Math.round(number(value)).toLocaleString('zh-CN'); }
  function duration(value) { const seconds = Math.max(0, Math.floor(number(value))); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`; }
  function dateText(value, short = false) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('zh-CN', short ? {month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false} : {year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false});
  }
  function queueName(id) { return QUEUE_NAMES[id] || (id ? `游戏队列 ${id}` : '未知模式'); }
  function playerName(player) {
    if (!player) return '匿名玩家';
    if (player.displayName) return player.displayName;
    const name = player.gameName || player.summonerName || player.name;
    return name ? `${name}${player.tagLine ? `#${player.tagLine}` : ''}` : '匿名玩家';
  }
  function rankText(info) {
    if (!info) return '暂无段位信息';
    const queues = Array.isArray(info.queues) ? info.queues : info.queues && typeof info.queues === 'object' ? Object.entries(info.queues).map(([queueType, item]) => ({...item, queueType})) : [];
    const rank = info.rankedSolo5x5 || info.RANKED_SOLO_5x5 || queues.find(entry => entry.queueType === 'RANKED_SOLO_5x5') || (info.tier ? info : null);
    if (!rank || !rank.tier || rank.tier === 'NONE') return '单双排未定级';
    return `${TIER_NAMES[rank.tier] || rank.tier}${rank.division || rank.rank ? ` ${rank.division || rank.rank}` : ''}${rank.leaguePoints != null ? ` · ${rank.leaguePoints} LP` : ''}`;
  }
  function imagePath(value) {
    const path = String(value || '').replace(/\\/g, '/');
    return /^(?:\.\/)?assets\/images\/[A-Za-z0-9_./ -]+\.(?:png|jpe?g|webp|svg)$/i.test(path) && !path.split('/').includes('..') ? '/clean/' + path.replace(/^\.\//, '') : '/clean/assets/images/none.png';
  }
  function heroName(id) { return id == -1 ? '空禁用' : (heroes || []).find(item => String(item.id) === String(id)) ? ((heroes || []).find(item => String(item.id) === String(id)).name || `英雄 ${id}`) : (id ? `英雄 ${id}` : '待选择英雄'); }
  function heroImage(id) { const hero = (heroes || []).find(item => String(item.id) === String(id)); return hero && hero.image; }
  function connected() { return !!connection.connected; }

  async function invoke(method, ...args) {
    let res;
    try {
      res = await fetch('/api/clean/call', {method: 'POST', headers: {'Content-Type': 'application/json', 'x-live-coach': '1'}, body: JSON.stringify({method, args}), credentials: 'same-origin', cache: 'no-store'});
    } catch (_) { throw new Error('无法连接 LOL Coach 本机服务，请确认软件正在运行。'); }
    let payload = null;
    try { payload = await res.json(); } catch (_) { throw new Error('本机服务返回了无法识别的内容。'); }
    if (!payload || payload.ok !== true) throw new Error(typeof (payload && payload.error) === 'string' ? payload.error : (payload && payload.error && payload.error.message) || '操作未能完成，请稍后重试。');
    return payload.data;
  }

  async function ensureHeroes() {
    if (heroes) return heroes;
    if (!heroPromise) {
      heroPromise = invoke('getCatalog', 'heroes').then(data => { heroes = Array.isArray(data) ? data : []; return heroes; }).catch(error => { heroPromise = null; throw error; });
    }
    return heroPromise;
  }

  function normalMatch(game, puuid) {
    const participants = game.participants || [];
    const identities = game.participantIdentities || [];
    const identity = identities.find(item => item.player && item.player.puuid === puuid);
    const participant = (identity && participants.find(item => item.participantId === identity.participantId)) || participants[0] || {};
    const stats = participant.stats || game.stats || {};
    let win = game.win != null ? game.win : stats.win;
    if (typeof win === 'string') win = win.toLowerCase() === 'win' || win.toLowerCase() === 'true';
    return {
      id: game.gameId || game.id, championId: game.championId || participant.championId || stats.championId,
      kills: game.kills != null ? game.kills : stats.kills, deaths: game.deaths != null ? game.deaths : stats.deaths,
      assists: game.assists != null ? game.assists : stats.assists, win: win === true, knownResult: typeof win === 'boolean',
      queueId: game.queueId || game.queue, duration: game.duration || game.gameDuration, lane: game.lane || '',
      date: game.gameCreation || game.gameCreationDate || game.gameStartTimestamp,
      damage: stats.totalDamageDealtToChampions, cs: stats.totalMinionsKilled != null || stats.neutralMinionsKilled != null ? number(stats.totalMinionsKilled) + number(stats.neutralMinionsKilled) : null, gold: stats.goldEarned
    };
  }

  function filteredHistory() {
    const puuid = history.summoner && history.summoner.puuid;
    return history.games.filter(game => {
      const match = normalMatch(game, puuid);
      return (filters.result === 'all' || (filters.result === 'win' ? match.win : !match.win))
        && (filters.queue === 'all' || String(match.queueId) === filters.queue)
        && (filters.hero === 'all' || String(match.championId) === filters.hero);
    });
  }

  function emptyHtml(title, text) { return `<div class="lola-hi-empty"><strong>${esc(title)}</strong>${text ? `<p>${esc(text)}</p>` : ''}</div>`; }

  function resultsHtml() {
    const list = filteredHistory();
    if (!list.length) return emptyHtml('没有符合筛选的记录', '调整胜负、模式或英雄筛选后再试。');
    return `<div class="table-wrap"><table class="lola-hi-table"><thead><tr><th>日期</th><th>模式</th><th>英雄</th><th>结果</th><th>K / D / A</th><th>时长</th><th>补刀</th><th>操作</th></tr></thead><tbody>${list.map(game => {
      const match = normalMatch(game, history.summoner && history.summoner.puuid);
      return `<tr><td class="lola-hi-date lola-hi-num">${esc(dateText(match.date, true) || '日期未提供')}</td><td>${esc(queueName(match.queueId))}</td><td><div class="lola-hi-identity"><img src="${esc(imagePath(heroImage(match.championId)))}" alt="" class="lola-hi-portrait" loading="lazy"><span>${esc(heroName(match.championId))}</span></div></td><td><span class="lola-hi-outcome ${match.knownResult ? (match.win ? 'is-win' : 'is-loss') : ''}">${match.knownResult ? (match.win ? '胜利' : '失败') : '结束'}</span></td><td class="lola-hi-num"><strong>${number(match.kills)} / ${number(match.deaths)} / ${number(match.assists)}</strong></td><td class="lola-hi-num">${duration(match.duration)}</td><td class="lola-hi-num">${match.cs != null ? formatNumber(match.cs) : '—'}</td><td><button type="button" class="lola-hi-link" data-la-action="match-detail" data-game="${esc(match.id)}">详情</button></td></tr>`;
    }).join('')}</tbody></table></div>`;
  }

  function resultsSectionHtml() {
    const summoner = history.summoner;
    const results = history.games.map(game => normalMatch(game, summoner && summoner.puuid));
    const wins = results.filter(match => match.win).length;
    const queues = [...new Set(results.map(match => match.queueId))];
    const heroIds = [...new Set(results.map(match => match.championId))];
    return `<div class="lola-hi-panel"><div class="lola-hi-who"><div><h3>${esc(playerName(summoner))}</h3><small>等级 ${formatNumber(summoner.summonerLevel)} · ${esc(rankText(history.rankedInfo || summoner.rankedInfo))}</small></div><div class="lola-hi-tally lola-hi-num">本页 ${results.length} 场 · <span class="lola-hi-win">${wins} 胜</span> / <span class="lola-hi-loss">${results.length - wins} 负</span></div></div>${history.games.length ? `<div class="lola-hi-filters"><span>筛选</span><select data-la-history-filter="result" aria-label="筛选胜负"><option value="all">全部结果</option><option value="win"${filters.result === 'win' ? ' selected' : ''}>胜利</option><option value="loss"${filters.result === 'loss' ? ' selected' : ''}>失败</option></select><select data-la-history-filter="queue" aria-label="筛选模式"><option value="all">全部模式</option>${queues.map(id => `<option value="${esc(id)}"${String(id) === filters.queue ? ' selected' : ''}>${esc(queueName(id))}</option>`).join('')}</select><select data-la-history-filter="hero" aria-label="筛选英雄"><option value="all">全部英雄</option>${heroIds.map(id => `<option value="${esc(id)}"${String(id) === filters.hero ? ' selected' : ''}>${esc(heroName(id))}</option>`).join('')}</select></div><div id="laHistoryResults">${resultsHtml()}</div><div class="lola-hi-pager"><button type="button" class="lola-hi-page-btn" data-la-action="history-prev"${history.begin > 0 ? '' : ' disabled'}>上一页</button><span>第 ${Math.floor(history.begin / 20) + 1} 页</span><button type="button" class="lola-hi-page-btn" data-la-action="history-next"${history.games.length >= 20 ? '' : ' disabled'}>下一页</button></div>` : emptyHtml('暂无近期战绩', '客户端没有返回这位玩家的近期记录。')}</div>`;
  }

  function matchDetailHtml(game) {
    const identities = new Map((game.participantIdentities || []).map(item => [item.participantId, item.player || {}]));
    const participants = game.participants || [];
    const teams = [...new Set(participants.map(item => item.teamId || 100))].sort();
    if (!participants.length) return emptyHtml('没有完整参赛数据', '客户端未返回此对局的参赛者详情。');
    return `<p class="lola-hi-meta">${esc(queueName(game.queueId))} · ${duration(game.gameDuration || game.duration)} · ${esc(dateText(game.gameCreation || game.gameCreationDate || game.gameStartTimestamp))}</p><div class="table-wrap"><table class="lola-hi-detail-table"><thead><tr><th>召唤师 / 英雄</th><th>K / D / A</th><th>伤害</th><th>补刀</th><th>金币</th></tr></thead><tbody>${teams.map(teamId => `<tr class="${teamId === 200 ? 'is-red' : ''}"><td colspan="5" class="lola-hi-team">${teamId === 100 ? '蓝色方' : teamId === 200 ? '红色方' : `队伍 ${teamId}`}</td></tr>${participants.filter(item => (item.teamId || 100) === teamId).map(participant => {
      const stats = participant.stats || {};
      const identity = identities.get(participant.participantId) || participant;
      const self = history.summoner && identity.puuid && identity.puuid === history.summoner.puuid;
      return `<tr${self ? ' class="is-self"' : ''}><td><img src="${esc(imagePath(heroImage(participant.championId)))}" alt="" class="lola-hi-portrait" loading="lazy">${esc(playerName(identity))}<small class="lola-hi-muted"> · ${esc(heroName(participant.championId))}</small></td><td class="lola-hi-num">${number(stats.kills)} / ${number(stats.deaths)} / ${number(stats.assists)}</td><td class="lola-hi-num">${formatNumber(stats.totalDamageDealtToChampions)}</td><td class="lola-hi-num">${formatNumber(number(stats.totalMinionsKilled) + number(stats.neutralMinionsKilled))}</td><td class="lola-hi-num">${formatNumber(stats.goldEarned)}</td></tr>`;
    }).join('')}`).join('')}</tbody></table></div>`;
  }

  function showMatchDialog(game) {
    const dialog = $('laHistoryDialog'), body = $('laHistoryDialogBody');
    if (!dialog || !body) return;
    body.innerHTML = matchDetailHtml(game);
    if (!dialog.open) dialog.showModal();
  }

  function noticeHtml() {
    const parts = [];
    if (stateFailed) parts.push(`<div class="lola-hi-note is-error">${esc(stateFailed)}</div>`);
    else if (!connected()) parts.push(`<div class="lola-hi-note">尚未连接英雄联盟客户端${connection.message ? ` · ${esc(connection.message)}` : ''}</div>`);
    if (history.error) parts.push(`<div class="lola-hi-note is-error">${esc(history.error)}</div>`);
    return parts.join('');
  }

  function updateConnectionUi() {
    const submit = $('laHistorySubmit');
    const mine = $('laHistoryMine');
    if (submit) submit.disabled = !connected() || history.loading;
    if (mine) mine.disabled = !connected() || history.loading;
    const hint = $('laHistoryHint');
    if (hint) {
      hint.textContent = stateFailed ? '尚无法读取客户端状态，稍后会自动重试。'
        : !connected() ? '尚未连接英雄联盟客户端：请先打开并登录游戏客户端。'
        : me ? `当前客户端：${playerName(me)} · 可直接点「查自己」查看最近对局。`
        : '已连接客户端，等待读取当前召唤师信息。';
    }
    const notice = $('laHistoryNotice');
    if (notice) notice.innerHTML = noticeHtml();
  }

  function render() {
    updateConnectionUi();
    const body = $('laHistoryBody');
    if (!body) return;
    if (history.loading) {
      body.innerHTML = `<div class="lola-hi-loading"><span class="lola-hi-spinner" aria-hidden="true"></span>正在读取战绩…</div>`;
      return;
    }
    if (!history.summoner) {
      body.innerHTML = history.searched
        ? emptyHtml('未查询到玩家', '请检查召唤师名称和标签是否正确。')
        : emptyHtml('输入玩家名称开始查询', '支持「名称#标签」或召唤师名称；也可以直接点「查自己」。');
      return;
    }
    body.innerHTML = resultsSectionHtml();
  }

  async function loadHistory(puuid, begin = 0) {
    const seq = ++searchSeq;
    filters = {result: 'all', queue: 'all', hero: 'all'};
    history.loading = true; history.error = ''; history.searched = true;
    render();
    try {
      await ensureHeroes();
      const data = await invoke('getHistory', puuid, begin);
      if (seq !== searchSeq) return;
      history.games = data.games || [];
      history.begin = data.begin != null ? data.begin : begin;
      history.end = data.end != null ? data.end : begin + history.games.length;
      if (data.summoner) history.summoner = Object.assign({}, history.summoner || {}, data.summoner);
    } catch (error) {
      if (seq !== searchSeq) return;
      history.error = error.message; history.games = [];
    } finally {
      if (seq === searchSeq) { history.loading = false; render(); }
    }
  }

  async function searchHistory(query) {
    const seq = ++searchSeq;
    filters = {result: 'all', queue: 'all', hero: 'all'};
    history.query = query.trim(); history.loading = true; history.error = '';
    history.searched = true; history.summoner = null; history.games = [];
    render();
    try {
      await ensureHeroes();
      const data = await invoke('searchSummoner', history.query);
      if (seq !== searchSeq) return;
      history.summoner = data.summoner;
      history.rankedInfo = data.rankedInfo;
      if (data.history) {
        history.games = Array.isArray(data.history) ? data.history : data.history.games || [];
        if (!Array.isArray(history.games)) history.games = history.games.games || [];
        history.begin = 0; history.end = history.games.length;
      }
      if (history.summoner && history.summoner.puuid && !history.games.length) {
        const records = await invoke('getHistory', history.summoner.puuid, 0);
        if (seq !== searchSeq) return;
        history.games = records.games || []; history.begin = records.begin || 0; history.end = records.end || history.games.length;
      }
    } catch (error) {
      if (seq === searchSeq) history.error = error.message;
    } finally {
      if (seq === searchSeq) { history.loading = false; render(); }
    }
  }

  async function myHistory() {
    try {
      const data = await invoke('getState');
      connection = Object.assign({connected: false, message: '', phase: ''}, data && data.connection);
      me = (data && data.me) || null;
      if (!me || !me.puuid) { updateConnectionUi(); throw new Error('客户端还未返回当前召唤师信息，请刷新连接。'); }
      const input = $('laHistoryQuery');
      if (input) input.value = playerName(me);
      history.summoner = me; history.rankedInfo = me.rankedInfo; history.query = playerName(me);
      await loadHistory(me.puuid, 0);
    } catch (error) {
      history.loading = false; history.error = error.message || '读取失败'; render();
    }
  }

  async function reloadState() {
    if (stateInflight) return;
    stateInflight = true;
    try {
      const data = await invoke('getState');
      connection = Object.assign({connected: false, message: '', phase: ''}, data && data.connection);
      me = (data && data.me) || me;
      stateFailed = '';
    } catch (error) {
      stateFailed = error.message || '读取客户端状态失败';
    } finally {
      stateInflight = false;
    }
    updateConnectionUi();
  }

  function bind() {
    const card = $('laHistory');
    if (card) {
      card.addEventListener('submit', async event => {
        if (event.target.id !== 'laHistoryForm') return;
        event.preventDefault();
        const input = $('laHistoryQuery');
        const query = String((input && input.value) || '').trim();
        if (!connected()) { history.error = '请先连接英雄联盟客户端后再查询。'; updateConnectionUi(); return; }
        if (!query) { history.error = '请输入召唤师名称或 Riot ID。'; updateConnectionUi(); return; }
        history.error = '';
        await searchHistory(query);
      });
      card.addEventListener('change', event => {
        const key = event.target && event.target.getAttribute && event.target.getAttribute('data-la-history-filter');
        if (!key) return;
        filters[key] = event.target.value;
        const results = $('laHistoryResults');
        if (results) results.innerHTML = resultsHtml();
      });
      card.addEventListener('click', async event => {
        const button = event.target.closest && event.target.closest('button');
        if (!button || button.disabled) return;
        const action = button.getAttribute('data-la-action');
        if (!action) return;
        try {
          if (action === 'my-history') { await myHistory(); return; }
          if (action === 'history-prev' || action === 'history-next') {
            if (!history.summoner || !history.summoner.puuid) return;
            await loadHistory(history.summoner.puuid, Math.max(0, history.begin + (action === 'history-next' ? 20 : -20)));
            return;
          }
          if (action === 'match-detail') { const game = await invoke('getMatch', number(button.dataset.game)); showMatchDialog(game); return; }
        } catch (error) { history.error = error.message || '操作失败'; updateConnectionUi(); }
      });
    }
    const dialog = $('laHistoryDialog');
    if (dialog) {
      dialog.addEventListener('click', event => {
        if (event.target === dialog || (event.target.closest && event.target.closest('#laHistoryDialogClose'))) dialog.close();
      });
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reloadState(); });
  }

  bind();
  render();
  reloadState();
  ensureHeroes().catch(() => {});
  setInterval(() => { if (!document.hidden) reloadState(); }, 5000);
})();
