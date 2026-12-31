/**
 * 屏幕识读规则（浏览器 OCR 与 Node 测试共用，无任何网络或 DOM 依赖）。
 *
 * 这里只理解用户主动共享画面里的“文字消息”，不理解像素画面、不识别小地图，
 * 也绝不会读取游戏进程。识别结果可能误读；每条提醒都保留原文供玩家判断。
 */
export const SCREEN_VERSION = '1.0.0';

/** 把 OCR 文本规整为便于匹配的形式，仅用于匹配，不用于展示。 */
export function compactForMatch(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase()
    .replace(/[ \t\u3000]+/g, '')
    .replace(/[，。！？、；：“”"'‘’（）()【】\[\]<>《》!?,.;:~～·—\-_/\\|]/g, '')
    // 实测中文 LSTM 在“没闪了”的连笔上会把“闪”读成“内”。只在明确的“没__了”短语里纠正；
    // 展示仍保留原始 OCR 字，玩家可以用原文和回执核对。其余不认识的字不做联想补全。
    .replace(/没内了/g, '没闪了');
}

/**
 * 判断是否像一条玩家发言。LoL 的聊天几乎都带冒号（玩家名：内容），
 * OCR 有时会把全角标点认成半角或漏掉一半；否则宁可少读，也不要把 HUD 标签当聊天。
 */
export function looksLikeChat(value) {
  const s = String(value ?? '').trim();
  if (s.length < 4 || s.length > 120) return false;
  if (/[:：]\s*\S/.test(s)) return true;
  // OCR 偶尔丢失冒号，只接受短而明确的口语句式，避免把装备说明/技能描述当聊天。
  return /^(?:我方|对面|敌方|队友|打野|中单|辅助|ad|大家|我们).{0,55}(?:没闪|没大|不见了|miss|小心|快退|别打|能打|保护ad|保ad|抓下|来下|有闪)/i.test(s);
}

/**
 * 召唤师技能播报：规范技能名（与 estimatedCooldown / watch 的 key 一致）→ 游戏内中文名、常见简称与英文名。
 * 长别名排在前面，避免「治疗术」被「治疗」抢先匹配；"幽灵疾步" 在 watch 里统一叫「疾跑」。
 */
const CAST_SPELL_ALIASES = [
  ['解封的传送', '传送'], ['原初惩戒', '惩戒'],
  ['幽灵疾步', '疾跑'], ['疾跑', '疾跑'], ['治疗术', '治疗'], ['治疗', '治疗'], ['清晰术', '清晰术'],
  ['闪现', '闪现'], ['传送', '传送'], ['引燃', '引燃'], ['点燃', '引燃'], ['屏障', '屏障'], ['虚弱', '虚弱'], ['净化', '净化'], ['惩戒', '惩戒'],
  ['teleport', '传送'], ['barrier', '屏障'], ['cleanse', '净化'], ['exhaust', '虚弱'], ['ignite', '引燃'], ['clarity', '清晰术'],
  ['flash', '闪现'], ['ghost', '疾跑'], ['smite', '惩戒'], ['heal', '治疗'],
].sort((a, b) => b[0].length - a[0].length);
const CAST_VERBS = ['使用了', '使用', '用了', 'used'];

/** 解析单行里的「敌方英雄 使用了 召唤师技能」播报（也兼容玩家点名前缀与英文 used/has used）。 */
function parseCastText(text) {
  const raw = String(text ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (raw.length < 5 || raw.length > 160) return null;
  const m = compactForMatch(raw);
  for (const verb of CAST_VERBS) {
    let from = 0;
    while (from < m.length) {
      const idx = m.indexOf(verb, from);
      if (idx < 0) break;
      from = idx + 1;
      const right = m.slice(idx + verb.length);
      const hit = CAST_SPELL_ALIASES.find(([alias]) => {
        if (!right.startsWith(alias)) return false;
        // 技能名后面必须结束或紧跟标点（压缩后已去掉），避免把“使用了闪现吗 / 闪现和引燃 / 传送门”这类聊天当成播报。
        const after = right.slice(alias.length);
        return !after || !/[a-z0-9\u3400-\u9fff]/.test(after[0]);
      });
      if (!hit) continue;
      // 英文被动/完成时：Darius has used Flash → 去掉 has/have/had 再交给英雄名后缀匹配。
      const left = m.slice(0, idx).replace(/(?:has|have|had)$/, '');
      if (left.length < 2) continue;
      // “如果德莱厄斯使用了闪现”这类假设句不是游戏播报。
      if (/^(?:如果|要是|假如|假设|万一|以为|猜测)/.test(left)) continue;
      return { kind: 'summoner', spell: hit[1], text: raw.slice(0, 120), left, matchKey: m.slice(0, 120) };
    }
  }
  return null;
}

/**
 * 从 OCR 行里提取“使用了某个召唤师技能”的播报（不要求冒号，游戏播报本身没有玩家冒号）。
 * 返回 [{ kind:'summoner', spell, text, left, matchKey }]；left 为压缩后的“播报来源/英雄名”部分，
 * 由上层按当前敌方名单做后缀匹配。仅处理明确的“使用了/used + 技能名”，不把技能名出现在别的句子里的聊天当成播报。
 * 兼容一帧里聊天行被 OCR 拆成上下两段（例如「德莱厄斯使用了」+「闪现」）。
 * @param {Array<string|{text:string}>} lines
 */
export function extractCastAnnouncements(lines) {
  const rows = (Array.isArray(lines) ? lines : []).map(x => String((typeof x === 'string' ? x : x?.text) ?? '').replace(/[\r\n]+/g, ' ').trim()).filter(t => t && t.length <= 120);
  const perLine = rows.map(t => parseCastText(t));
  const used = new Set();
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    if (!perLine[i]) continue;
    used.add(i);
    out.push(perLine[i]);
  }
  for (let i = 0; i < rows.length; i++) {
    if (used.has(i) || perLine[i]) continue;
    for (const j of [i + 1, i - 1]) {
      if (j < 0 || j >= rows.length || used.has(j) || perLine[j]) continue;
      const glue = /[A-Za-z0-9)]$/.test(rows[i]) && /^[A-Za-z0-9(]/.test(rows[j]) ? ' ' : '';
      const merged = `${rows[i]}${glue}${rows[j]}`;
      if (merged.length > 120) continue;
      const parsed = parseCastText(merged);
      if (!parsed) continue;
      used.add(i); used.add(j);
      out.push({ ...parsed, text: merged, matchKey: compactForMatch(merged).slice(0, 120) });
      break;
    }
  }
  return out;
}

const SPELL_ADVICE = {
  '治疗': ['敌方治疗已交，接下来一次换血少了一层回复。可以更积极地争取血线优势，但仍要按双方血量、护盾和控制计算，别把积极打成越塔。', 'enemy-summoner-heal'],
  '净化': ['敌方少了净化，后续控制更有机会留得住人。下一轮可以把关键控制留给真正的输出窗口，别为了吓走对面提前只交控制不放伤害。', 'enemy-summoner-cleanse'],
  '屏障': ['敌方屏障已经用过，下一轮换血的护盾少了一层。仍要留意辅助的保护和对方伤害，不要只看血条数字就觉得稳赢。', 'enemy-summoner-barrier'],
  '虚弱': ['敌方虚弱交了，关键输出窗口少一个减伤/减速。先确认它是给前排队友用了还是在冷却中，再决定是否更积极地跟进输出。', 'enemy-summoner-exhaust'],
  '点燃': ['敌方点燃交了，持续伤害和重伤压力短时间下降。可以更从容地换血，但仍别在对方控制/爆发齐全时走进近身范围。', 'enemy-summoner-ignite'],
};

const RULES = [
  {
    type: 'own-no-flash', group: 'survive', tone: 'alert', voice: true,
    test: m => /(?:我(?:们)?|自己|你家ad|自家ad)(?:这边|方)?(?:没闪|没有闪现|闪现没了|闪现交了|交闪了|没交了?闪)|(?:我|自家ad)(?:刚刚?)?交闪/.test(m),
    title: '屏幕消息：你没有闪现',
    advice: '接下来先按“无闪现”来站位：别进对面辅助的硬控起手距离，打野不明时把线收在塔前。这是屏幕文字的参考提醒，闪现是否真的转好仍以你自己的状态栏为准。',
    voiceText: '屏幕消息：你没有闪现。接下来先按“无闪现”来站位：别进对面辅助的硬控起手距离，打野不明时把线收在塔前。',
  },
  {
    type: 'enemy-no-flash', group: 'window', tone: 'good', voice: false,
    test: m => /(?:对面|敌方|对方|他们).{0,14}(?:没闪|没有闪现|闪现没了|无闪|闪现交了|交闪了|交掉闪|把闪交了|没交了闪)|(?:对面|敌方|对方|他们).{0,10}闪(?:现)?(?:没|已交|交了)/.test(m),
    title: '屏幕消息：敌方闪现已交',
    advice: '如果指的是你这条线的对手，下一次关键控制命中后，他少了一段拉开距离的保命手段；但先确认是谁、是否已经过了几秒/几十秒，以及辅助还有没有治疗或护盾。只影响换血和反打窗口，不等于可以越塔。',
  },
  {
    type: 'enemy-no-ult', group: 'window', tone: 'good', voice: false,
    test: m => /(?:对面|敌方|对方|他们).{0,14}(?:没大|没有大|大招交了|大招用|交了?大|大交了|无大|没交大|没大招)|(?:对面|敌方|对方|他们).{0,12}大(?:招)?(?:没|交了|没了)/.test(m),
    title: '屏幕消息：敌方少一个关键大招',
    advice: '若说的是对线对手，可以更主动地争兵线和反打；若说的是打野/中单，则意味着接下来一段时间的远距离支援或强开少一张牌。仍然要按双方血量、控制和队友位置决定进退，别用关键大招去追安全的敌人。',
  },
  ...Object.entries(SPELL_ADVICE).map(([spell, [advice, type]]) => ({
    type, group: 'window', tone: 'good', voice: false,
    test: m => new RegExp(`(?:对面|敌方|对方|他们).{0,16}${spell}.{0,7}(?:交了|交掉|用掉|用了|没有|没了|没交|已交|在冷却|冷却中)|(?:对面|敌方|对方|他们).{0,9}(?:交了|用了|交掉|用掉)${spell}`).test(m),
    title: `屏幕消息：敌方${spell}已交`,
    advice,
  })),
  {
    type: 'gank-warning', group: 'threat', tone: 'alert', voice: true,
    test: m => /(?:打野|中单|中野|对面上野|opp|他们).{0,12}(?:不见了|消失了|miss|来下|来抓|往下|靠下|绕后|抓下|在下路)|(?:小心|注意|防).{0,9}(?:打野|抓下|绕后|gank|冲塔)|(?:可能|好像|应该).{0,7}(?:来抓|绕后|来下)|(?<![a-z])(?:mid|jg|jgl)(?:miss|不见了|消失了)/.test(m),
    title: '屏幕消息：小心游走或绕后',
    advice: '先别再用技能清兵压过河道：把兵线收回来，站在辅助和己方视野能接应的位置。若你已经半血、没闪或没蓝，这段提醒优先级更高；不要为了几个兵把位移交了。对方是不是真的来下，以你看到的小地图为准。',
    voiceText: '屏幕消息：小心游走或绕后。先别再用技能清兵压过河道：把线收回来，站在辅助和己方视野能接应的位置。',
  },
  {
    type: 'retreat-call', group: 'team', tone: 'warn', voice: false,
    test: m => /(?:快退|先退|撤退|后撤|别追|不要追|别打|不要打|先撤|稳一点|放了吧|放龙|别急)/.test(m),
    title: '队友在叫收缩',
    advice: '先看自己的血量、蓝量和兵线，再决定退到塔前还是放线。此时不要第一个回头反打，也不要朝没有视野的一侧直线回城；跟辅助一起退，把闪现留给真正无法走开的那一下。',
  },
  {
    type: 'engage-call', group: 'team', tone: 'info', voice: false,
    test: m => /(?:能打|可以打|开他|开团|直接开|上吧|冲他|留人|追他|可以上)/.test(m),
    title: '队友在召集开战',
    advice: '先确认自己在场、关键技能和召唤师技能可用、兵线不会马上反推。你是 ADC，等第一轮控制交出后再站出来跟伤害；如果对方已经少人控到，再跟平A/技能，不要为了追残血脱离队伍。',
  },
  {
    type: 'protect-call', group: 'team', tone: 'good', voice: false,
    test: m => /(?:保护ad|保ad|保射手|跟ad|围着ad|围绕ad|保你|保护你)/.test(m),
    title: '队友在围绕你打',
    advice: '保持在这个队友能接应的距离内，别自己越过前排追人。优先攻击能安全打到、且会威胁你的最近目标；如果队友的保护技能还没交，可以打得更有底气，但仍要躲开对面的强开。',
  },
  {
    type: 'objective-call', group: 'team', tone: 'info', voice: false,
    test: m => /(小龙|元素亚龙|大龙|纳什男爵|男爵|峡谷先锋|先锋|龙团|控龙|拿龙|打龙|rush龙)/.test(m),
    title: '屏幕消息提到地图资源',
    advice: '先别立刻独自靠过去：把兵线推到安全位置，再和辅助/打野一起做视野、靠近龙坑。若队友已阵亡、视野全暗或你没有闪现，就放这条龙吃安全线和塔皮——ADC 的发育比无准备抢龙更值。',
  },
];

/**
 * 从 OCR 行里提取有限的教练信号。纯函数、可重复调用；未知聊天内容不会触发提醒。
 * @param {Array<string|{text:string}>} lines
 */
export function extractScreenSignals(lines) {
  const signals = [];
  const ignored = [];
  const seen = new Set();
  for (const rawLine of Array.isArray(lines) ? lines : []) {
    const text = String((typeof rawLine === 'string' ? rawLine : rawLine?.text) ?? '').replace(/[\r\n]+/g, ' ').trim();
    if (!text || text.length > 120) continue;
    if (text.length < 3) continue;
    if (!looksLikeChat(text)) { ignored.push(text); continue; }
    // “别追对面没闪”既是对面没闪的资源窗口，也是别追的撤退提醒；允许一条原文同时触发多个不同规则。
    const m = compactForMatch(text);
    const hitTypes = new Set();
    for (const rule of RULES) {
      if (hitTypes.has(rule.type)) continue;
      let matched = false;
      try { matched = rule.test(m); } catch { matched = false; }
      if (!matched) continue;
      hitTypes.add(rule.type);
      const key = `${rule.type}|${m}`;
      if (seen.has(key)) continue;
      seen.add(key);
      signals.push({ type: rule.type, group: rule.group, tone: rule.tone, voice: Boolean(rule.voice), title: rule.title, advice: rule.advice, voiceText: rule.voiceText || '', quote: text.slice(0, 120), matchKey: m.slice(0, 120) });
    }
  }
  return signals;
}

/** 屏幕原始识别文本的轻量清洗；仅保留可读短行。 */
export function cleanOcrLines(lines) {
  const out = [];
  for (const x of Array.isArray(lines) ? lines : []) {
    const text = String(x?.text ?? x ?? '').replace(/\s+/g, ' ').trim();
    if (text.length < 2 || text.length > 120) continue;
    if (!/[\u3400-\u9fffA-Za-z0-9]/.test(text)) continue;
    out.push({ text, confidence: Math.max(0, Math.min(100, Math.round(Number(x?.confidence) || 0))) });
    if (out.length >= 24) break;
  }
  return out;
}
