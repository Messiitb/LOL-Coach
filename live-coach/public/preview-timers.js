const LANES = [
  { badge:'TOP', name:'剑魔', champ:266, color:'#C8A063', haste:0,
    spells:[ {id:4,name:'闪现',base:300,status:'cooling',remain:161}, {id:12,name:'传送',base:360,status:'idle'} ] },
  { badge:'JG', name:'盲僧', champ:64, color:'#58B98A', haste:0,
    spells:[ {id:4,name:'闪现',base:300,status:'cooling',remain:128}, {id:11,name:'惩戒',base:15,status:'idle'} ] },
  { badge:'MID', name:'阿狸', champ:103, color:'#7E9BFF', haste:18,
    spells:[ {id:4,name:'闪现',base:300,status:'urgent',remain:8}, {id:14,name:'引燃',base:180,status:'idle'} ] },
  { badge:'ADC', name:'卢锡安', champ:236, color:'#FF7A80', haste:0,
    spells:[ {id:4,name:'闪现',base:300,status:'ready'}, {id:7,name:'治疗',base:240,status:'cooling',remain:94} ] },
  { badge:'SUP', name:'锤石', champ:412, color:'#B08CFF', haste:12, dead:true,
    spells:[ {id:4,name:'闪现',base:300,status:'cooling',remain:232}, {id:14,name:'引燃',base:180,status:'idle'} ] },
];
for (const lane of LANES) for (const sp of lane.spells) {
  sp.cd = Math.max(1, Math.round(sp.base * 100 / (100 + lane.haste)));
}
const EXTRA = [
  { kind:'return', name:'剑魔', sub:'回线', note:'Lv.6 · 复活后步行回线', champ:266, clock:'04:12' },
  { kind:'ability', name:'盲僧', sub:'猛龙摆尾', note:'关键技能', champ:64, clock:'00:47' },
];
const EXTRA_LIB = [
  { kind:'ability', name:'盲僧', sub:'猛龙摆尾', note:'关键技能', champ:64, clock:'00:47' },
  { kind:'return', name:'剑魔', sub:'回线', note:'Lv.6 · 复活后步行回线', champ:266, clock:'04:12' },
];
const clockState = new Map();
LANES.forEach((lane, li) => lane.spells.forEach((sp, si) => {
  if (sp.status === 'cooling' || sp.status === 'urgent') clockState.set(li + ':' + si, { base: sp.remain, start: performance.now() });
}));
function fmt(sec) { const s = Math.max(0, Math.round(sec)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); }
function stateOf(sp, key) {
  if (sp.status === 'idle') return { status: 'idle', text: sp.cd + 's', p: 0 };
  if (sp.status === 'ready') return { status: 'ready', text: '✓', p: 100 };
  const c = clockState.get(key);
  const elapsed = Math.floor((performance.now() - c.start) / 1000);
  const remain = Math.max(0, c.base - elapsed);
  const status = remain <= 0 ? 'ready' : remain <= 15 ? 'urgent' : 'cooling';
  return { status, text: remain > 0 ? fmt(remain) : '✓', p: Math.min(100, remain / sp.cd * 100) };
}
const spellImg = (id, cls) => `<img${cls ? ' class="' + cls + '"' : ''} src="/assets/build-icons/spells/${id}.png" alt="" draggable="false">`;
const champImg = (id, cls) => `<img${cls ? ' class="' + cls + '"' : ''} src="/clean/assets/images/champions/${id}.png" alt="" draggable="false" onerror="this.style.visibility='hidden'">`;

/* ---------- 面板头 ---------- */
const headNow = () => `<div class="now-hd"><b>对局计时</b><small>常驻 · 估算</small></div>`;
const headA = () => `<div class="a-hd"><i class="a-mark"></i><b>对局计时</b><span class="a-pill">常驻 · 估算</span></div>`;
const headB = () => `<div class="b-hd"><i class="b-mark"></i><b>对局计时</b><span class="b-pill">常驻 · 估算</span></div>`;
const headBp = () => `<div class="now-hd"><b>对局计时</b><small>常驻 · 估算</small></div>`;
const headC = () => `<div class="c-hd"><b>对局计时</b><span class="c-pill">常驻 · 估算</span></div>`;

/* ---------- 5 路卡片 ---------- */
function nowLane(lane, li) {
  const slots = lane.spells.map((sp, si) => {
    const key = li + ':' + si, st = stateOf(sp, key);
    return `<span class="now-slot is-${st.status}" data-sk="${key}">${spellImg(sp.id)}<b data-clock>${st.text}</b></span>`;
  }).join('');
  return `<div class="now-lane${lane.dead ? ' is-dead' : ''}"><div class="now-top"><span class="now-badge">${lane.badge}</span>${champImg(lane.champ, 'now-av')}<span class="now-name">${lane.name}</span>${lane.haste ? `<span class="now-haste">⚡${lane.haste}</span>` : ''}</div><div class="now-slots">${slots}</div></div>`;
}
function aLane(lane, li) {
  const slots = lane.spells.map((sp, si) => {
    const key = li + ':' + si, st = stateOf(sp, key);
    return `<span class="a-slot is-${st.status}" data-sk="${key}" style="--p:${Math.round(st.p)}">${spellImg(sp.id)}<span class="a-clock" data-clock>${st.text}</span><i class="a-bar"></i></span>`;
  }).join('');
  return `<div class="a-lane${lane.dead ? ' is-dead' : ''}" style="--lc:${lane.color}"><div class="a-lane-hd"><span class="a-badge">${lane.badge}</span>${champImg(lane.champ, 'a-av')}<span class="a-name">${lane.name}</span>${lane.haste ? `<span class="a-haste">⚡${lane.haste}</span>` : ''}</div><div class="a-slots">${slots}</div></div>`;
}
function bLane(lane, li) {
  const slots = lane.spells.map((sp, si) => {
    const key = li + ':' + si, st = stateOf(sp, key);
    return `<span class="b-slot is-${st.status}" data-sk="${key}">${spellImg(sp.id)}<b data-clock>${st.text}</b></span>`;
  }).join('');
  return `<div class="b-lane${lane.dead ? ' is-dead' : ''}"><span class="b-badge" style="--lc:${lane.color}">${lane.badge}</span>${champImg(lane.champ, 'b-av')}<span class="b-name">${lane.name}</span>${lane.haste ? `<span class="b-haste">⚡${lane.haste}</span>` : ''}${slots}</div>`;
}
function bpLane(lane, li) {
  const slots = lane.spells.map((sp, si) => {
    const key = li + ':' + si, st = stateOf(sp, key);
    return `<span class="bp-slot is-${st.status}" data-sk="${key}" style="--p:${Math.round(st.p)}"><span class="bp-disc">${spellImg(sp.id)}</span><b class="bp-clock" data-clock>${st.text}</b></span>`;
  }).join('');
  return `<div class="bp-lane${lane.dead ? ' is-dead' : ''}"><span class="bp-badge" style="--lc:${lane.color}">${lane.badge}</span>${champImg(lane.champ, 'bp-av')}<span class="bp-name">${lane.name}</span>${lane.haste ? `<span class="bp-haste">⚡${lane.haste}</span>` : ''}${slots}</div>`;
}
function cTile(lane, li) {
  const spells = lane.spells.map((sp, si) => {
    const key = li + ':' + si, st = stateOf(sp, key);
    return `<div class="c-spell is-${st.status}" data-sk="${key}" style="--p:${Math.round(st.p)}"><span class="c-ring">${spellImg(sp.id)}</span><span class="c-clock" data-clock>${st.text}</span></div>`;
  }).join('');
  return `<div class="c-tile${lane.dead ? ' is-dead' : ''}" style="--lc:${lane.color}"><div class="c-top"><span class="c-badge">${lane.badge}</span>${champImg(lane.champ, 'c-av')}<span class="c-name">${lane.name}</span>${lane.haste ? `<span class="c-haste">⚡${lane.haste}</span>` : ''}</div><div class="c-spells">${spells}</div></div>`;
}

/* ---------- 其它计时行 ---------- */
function xrow(row) {
  const ic = row.kind === 'report' ? spellImg(row.spell, 'x-ic x-spell') : champImg(row.champ, 'x-ic');
  return `<div class="xrow"><span class="x-ic-wrap">${ic}</span><span class="x-txt"><b>${row.name} · ${row.sub}</b><small>${row.note}</small></span><span class="x-clock">${row.clock}</span></div>`;
}
const extraRows = rows => rows.map(xrow).join('');

/* ---------- 面板 ---------- */
const panelNow = rows => `<section class="tm now">${headNow()}<div class="now-list">${LANES.map(nowLane).join('')}${rows ? extraRows(rows) : ''}</div></section>`;
const panelA = rows => `<section class="tm a">${headA()}<div class="a-lanes">${LANES.map(aLane).join('')}</div>${rows ? `<div class="a-extra">${extraRows(rows)}</div>` : ''}</section>`;
const panelB = rows => `<section class="tm b">${headB()}<div class="b-lanes">${LANES.map(bLane).join('')}</div>${rows ? `<div class="b-extra">${extraRows(rows)}</div>` : ''}</section>`;
const panelBp = rows => `<section class="tm bp">${headBp()}<div class="bp-lanes">${LANES.map(bpLane).join('')}</div>${rows ? `<div class="bp-extra">${extraRows(rows)}</div>` : ''}</section>`;
const panelC = rows => `<section class="tm c">${headC()}<div class="c-grid">${LANES.map(cTile).join('')}</div>${rows ? `<div class="c-extra">${extraRows(rows)}</div>` : ''}</section>`;

const emptyNow = () => `<section class="tm now">${headNow()}<div class="now-list"><div class="now-empty"><i></i><span><b>回线 · 双招 · 技能</b> 暂无倒计时</span></div></div></section>`;
const emptyA = () => `<section class="tm a">${headA()}<div class="a-empty"><i></i><b>暂无倒计时</b><small>回线 · 双招 · 关键技能</small></div></section>`;
const emptyB = () => `<section class="tm b">${headB()}<div class="b-empty"><i></i><span>暂无倒计时</span><small>回线 · 双招 · 技能</small></div></section>`;
const emptyBp = () => `<section class="tm bp">${headBp()}<div class="bp-empty"><i></i><span><b>回线 · 双招 · 技能</b> 暂无倒计时</span></div></section>`;
const emptyC = () => `<section class="tm c">${headC()}<div class="c-empty"><span class="c-empty-dots"><i></i><i></i><i></i></span><b>暂无倒计时</b><small>回线 · 双招 · 关键技能</small></div></section>`;

const VARIANTS = [
  { id:'now', title:'现状 · v3.2', tag:'当前', tagCls:'cur',
    build: rows => panelNow(rows), empty: emptyNow,
    notes:[ '5 路竖卡与其它计时行混排，状态只靠边框颜色区分', '倒计时仅 10px，信息层级偏平，空闲与冷却不易一眼分辨', '相对当前浮层无改动，作为对照' ] },
  { id:'bp', title:'方案 B+ · 圆盘连队条', tag:'已选 · 推荐', tagCls:'rec',
    build: rows => panelBp(rows), empty: emptyBp,
    notes:[ '保留 B 的 27px 单行：分路徽 / 头像 / 名字 / 两格双招与倒计时一行读完', '双招图标换成 C 的圆盘：conic 环形进度显示冷却剩余，紧急红环脉冲、就绪绿环 ✓、空闲降对比', '框体沿用现状圆角：24px 面板 + 2px 行卡 + 18px 胶囊附加行；去掉底部的上报行，5 路共约 140px 高' ] },
  { id:'b', title:'方案 B · 连队条', tag:'最省高度', tagCls:'alt',
    build: rows => panelB(rows), empty: emptyB,
    notes:[ '每路压成 27px 单行：分路标 / 头像 / 名字 / 两格技能 / 倒计时一行读完', '5 路共约 140px 高，占用屏幕最小', '分路色只体现在小色徽上，装饰最少' ] },
  { id:'c', title:'方案 C · 环标磁贴', tag:'视觉强化', tagCls:'alt',
    build: rows => panelC(rows), empty: emptyC,
    notes:[ '双列磁贴布局，环形进度（conic）显示冷却剩余，紧迫感最强', '扫视最快、样式最有记忆点；单格较窄，长名字会截断', '高度与 A 接近，适合喜欢游戏内仪表盘风格' ] },
];

const compare = document.getElementById('compare');
compare.innerHTML = VARIANTS.map(v => `
  <div class="pv-col">
    <div class="pv-col-hd"><h3>${v.title}</h3><span class="pv-tag ${v.tagCls}">${v.tag}</span></div>
    <div class="pv-stage">${v.build(EXTRA)}<span class="pv-size">238px · 演示数据</span></div>
    <ul class="pv-notes">${v.notes.map(n => `<li>${n}</li>`).join('')}</ul>
  </div>`).join('');

const lib = document.getElementById('lib');
lib.innerHTML = VARIANTS.map(v => `
  <div class="lib-col">
    <h4>${v.title}<i>组件</i></h4>
    <div class="lib-zoom">${v.build(EXTRA_LIB)}</div>
    <div class="lib-cap">关键技能行 · 回线行</div>
    <div class="lib-zoom">${v.empty()}</div>
    <div class="lib-cap">空态</div>
  </div>`).join('');

/* ---------- 每秒推进演示倒计时 ---------- */
setInterval(() => {
  document.querySelectorAll('[data-sk]').forEach(el => {
    const key = el.dataset.sk;
    const [li, si] = key.split(':').map(Number);
    const sp = LANES[li].spells[si];
    const st = stateOf(sp, key);
    el.classList.remove('is-cooling', 'is-urgent', 'is-ready', 'is-idle');
    el.classList.add('is-' + st.status);
    el.style.setProperty('--p', String(Math.round(st.p)));
    const c = el.querySelector('[data-clock]');
    if (c) c.textContent = st.text;
  });
}, 500);
