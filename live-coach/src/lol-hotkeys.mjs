/**
 * 读用户游戏内「打开商店」快捷键。
 *
 * 只读本机 LoL 的公开键位设置（PersistedSettings.json / input.ini），
 * 不读进程内存、不注册全局热键、不吞键。游戏默认 evtOpenShop=P，但用户可以改成 V、
 * Ctrl+Q 等任意组合；桌面宿主会按这里的解析结果同步商店推荐浮层。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const DEFAULT_BINDING = Object.freeze({
  vk: 0x50, key: 'P', label: 'P', ctrl: false, alt: false, shift: false, raw: '[p]',
});

export const DEFAULT_SHOP_HOTKEY = Object.freeze({
  ok: true, available: false, defaulted: true,
  label: 'P', raw: '[p]', bindings: [DEFAULT_BINDING],
  source: null, sourcePath: null, sourceMtime: null,
  message: '还没有读到游戏内「打开商店」键位，先按默认 P；进入游戏后会自动再读。',
});

export function defaultShopHotkey() {
  return { ...DEFAULT_SHOP_HOTKEY, bindings: DEFAULT_SHOP_HOTKEY.bindings.map(b => ({ ...b })) };
}

/* 游戏内键位名 → Windows 虚拟键码（只用于是否按下的状态轮询，不注册全局热键）。 */
const NAMED_KEYS = new Map(([
  ['space', 0x20, 'Space'], ['spacebar', 0x20, 'Space'],
  ['tab', 0x09, 'Tab'], ['esc', 0x1B, 'Esc'], ['escape', 0x1B, 'Esc'],
  ['enter', 0x0D, 'Enter'], ['return', 0x0D, 'Enter'],
  ['backspace', 0x08, 'Backspace'], ['back', 0x08, 'Backspace'],
  ['delete', 0x2E, 'Delete'], ['del', 0x2E, 'Delete'],
  ['insert', 0x2D, 'Insert'], ['ins', 0x2D, 'Insert'],
  ['home', 0x24, 'Home'], ['end', 0x23, 'End'],
  ['pageup', 0x21, 'Page Up'], ['pagedown', 0x22, 'Page Down'],
  ['uparrow', 0x26, 'Up Arrow'], ['up', 0x26, 'Up Arrow'],
  ['downarrow', 0x28, 'Down Arrow'], ['down', 0x28, 'Down Arrow'],
  ['leftarrow', 0x25, 'Left Arrow'], ['left', 0x25, 'Left Arrow'],
  ['rightarrow', 0x27, 'Right Arrow'], ['right', 0x27, 'Right Arrow'],
  ['capslock', 0x14, 'Caps Lock'], ['numlock', 0x90, 'Num Lock'], ['scrolllock', 0x91, 'Scroll Lock'],
  ['pause', 0x13, 'Pause'], ['printscreen', 0x2C, 'Print Screen'],
  ['mousebutton1', 0x01, '鼠标左键'], ['mouse1', 0x01, '鼠标左键'], ['button1', 0x01, '鼠标左键'],
  ['mousebutton2', 0x02, '鼠标右键'], ['mouse2', 0x02, '鼠标右键'], ['button2', 0x02, '鼠标右键'],
  ['mousebutton3', 0x04, '鼠标中键'], ['mouse3', 0x04, '鼠标中键'], ['button3', 0x04, '鼠标中键'],
  ['mousebutton4', 0x05, '鼠标侧键 4'], ['mouse4', 0x05, '鼠标侧键 4'], ['button4', 0x05, '鼠标侧键 4'],
  ['mousebutton5', 0x06, '鼠标侧键 5'], ['mouse5', 0x06, '鼠标侧键 5'], ['button5', 0x06, '鼠标侧键 5'],
  ['numadd', 0x6B, '小键盘 +'], ['numsubtract', 0x6D, '小键盘 -'], ['nummultiply', 0x6A, '小键盘 *'],
  ['numdivide', 0x6F, '小键盘 /'], ['numdecimal', 0x6E, '小键盘 .'],
]).map(([name, vk, label]) => [name, { vk, key: label, label }]));

const PUNCTUATION = new Map([
  ['`', 0xC0, '`'], ['-', 0xBD, '-'], ['=', 0xBB, '='], ['[', 0xDB, '['], [']', 0xDD, ']'],
  ['\\', 0xDC, '\\'], [';', 0xBA, ';'], ["'", 0xDE, "'"], [',', 0xBC, ','], ['.', 0xBE, '.'],
  ['/', 0xBF, '/'],
]);

function compact(token) {
  return String(token ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
}

/** 解析一个键名（不含修饰键）；不认识的键返回 null，避免误匹配。 */
export function parseKeyToken(token) {
  const raw = String(token ?? '').trim();
  if (!raw) return null;
  if (raw.length === 1) {
    const ch = raw.toLowerCase();
    if (ch >= 'a' && ch <= 'z') return { vk: 0x41 + ch.charCodeAt(0) - 97, key: ch.toUpperCase(), label: ch.toUpperCase() };
    if (ch >= '0' && ch <= '9') return { vk: 0x30 + Number(ch), key: ch, label: ch };
    if (PUNCTUATION.has(raw)) { const p = PUNCTUATION.get(raw); return { vk: p[1], key: raw, label: p[2] }; }
    if (PUNCTUATION.has(ch)) { const p = PUNCTUATION.get(ch); return { vk: p[1], key: ch, label: p[2] }; }
    return null;
  }
  const key = compact(raw);
  if (NAMED_KEYS.has(key)) { const v = NAMED_KEYS.get(key); return { vk: v.vk, key: v.key, label: v.label }; }
  let m = /^f([1-9]|1[0-9]|2[0-4])$/.exec(key);
  if (m) { const n = Number(m[1]); return { vk: 0x70 + n - 1, key: 'F' + n, label: 'F' + n }; }
  m = /^(?:numpad|num)([0-9])$/.exec(key);
  if (m) { const n = m[1]; return { vk: 0x60 + Number(n), key: 'Num ' + n, label: '小键盘 ' + n }; }
  return null;
}

/** 把 `[Ctrl][Shift][V]` 这样的一份绑定拆成 {vk,ctrl,alt,shift,label,raw}。 */
export function parseShopBinding(raw) {
  const text = String(raw ?? '').trim();
  const tokens = [...text.matchAll(/\[([^\]]*)\]/g)].map(m => m[1].trim()).filter(Boolean);
  if (!tokens.length) return null;
  let ctrl = false, alt = false, shift = false, keyToken = '';
  for (const token of tokens) {
    const c = compact(token);
    if (c === 'ctrl' || c === 'control') { ctrl = true; continue; }
    if (c === 'alt') { alt = true; continue; }
    if (c === 'shift') { shift = true; continue; }
    if (!keyToken) keyToken = token;
  }
  if (!keyToken) return null;
  const key = parseKeyToken(keyToken);
  if (!key) return null;
  const parts = [];
  if (ctrl) parts.push('Ctrl'); if (alt) parts.push('Alt'); if (shift) parts.push('Shift');
  parts.push(key.label);
  return { vk: key.vk, key: key.key, label: parts.join(' + '), ctrl, alt, shift, raw: text };
}

/** 用括号深度切分逗号；键位值里可能包含 `[,]`，不能简单 split(',')。 */
function splitAlternatives(value) {
  const text = String(value ?? ''); const parts = []; let depth = 0, cur = '';
  for (const ch of text) {
    if (ch === '[') depth++;
    else if (ch === ']') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) { if (cur.trim()) parts.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** 解析 evtOpenShop 的整个值（可能含多个逗号分隔绑定）；<Unbound> 自动跳过。 */
export function parseShopBindings(value) {
  const raw = String(value ?? '').trim();
  const bindings = [];
  for (const part of splitAlternatives(raw)) {
    const b = parseShopBinding(part);
    if (b) bindings.push(b);
  }
  return { raw, bindings, label: bindings.map(b => b.label).join(' / ') };
}

/** 从 PersistedSettings.json 文本里找 evtOpenShop 的 value。 */
export function extractShopFromPersisted(text) {
  const m = /"name"\s*:\s*"evtOpenShop"[\s\S]{0,160}?"value"\s*:\s*"([^"]*)"/.exec(String(text ?? ''));
  return m ? m[1] : null;
}

/** 从 input.ini 文本里找 evtOpenShop 的值。 */
export function extractShopFromIni(text) {
  const m = /^\s*evtOpenShop\s*=\s*(.*?)\s*$/m.exec(String(text ?? ''));
  return m ? m[1] : null;
}

function isDir(path) { try { return statSync(path).isDirectory(); } catch { return false; } }

/** 只扫常见安装根与一级子目录，够用于本机；也可用 LOLCOACH_LOL_CONFIG_DIR / LOLCOACH_LOL_INPUT_INI 指定。 */
export function discoverLeagueConfigDirs() {
  const found = []; const seen = new Set();
  const add = (dir) => {
    if (!dir) return;
    const key = String(dir).toLowerCase();
    if (seen.has(key)) return; seen.add(key);
    if (existsSync(join(dir, 'PersistedSettings.json')) || existsSync(join(dir, 'input.ini'))) found.push(dir);
  };
  function inspectInstall(dir) {
    add(join(dir, 'Game', 'Config'));
    add(join(dir, 'Config'));
    add(join(dir, 'League of Legends', 'Game', 'Config'));
    add(join(dir, '英雄联盟（含经典模式）', 'Game', 'Config'));
  }
  const envDir = process.env.LOLCOACH_LOL_CONFIG_DIR;
  if (envDir) add(envDir);
  const envIni = process.env.LOLCOACH_LOL_INPUT_INI;
  if (envIni) add(join(envIni, '..'));

  const roots = [];
  const fromEnv = process.env.WeGameAppsDir; if (fromEnv) roots.push(fromEnv);
  for (const drive of ['C:', 'D:', 'E:', 'F:']) {
    roots.push(join(drive + '\\', 'WeGameApps'), join(drive + '\\', 'Riot Games'));
  }
  for (const envName of ['ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432']) {
    const p = process.env[envName]; if (p) roots.push(join(p, 'Riot Games'));
  }
  // 用户本机 WeGame 安装路径（如果目录改名，上面的根扫描仍会找到）
  roots.push(join('C:\\', 'WeGameApps', '英雄联盟（含经典模式）'));
  roots.push(join('C:\\', 'Riot Games', 'League of Legends'));

  for (const root of roots) {
    if (!isDir(root)) continue;
    inspectInstall(root);
    let entries = [];
    try { entries = readdirSync(root, { withFileTypes: true }); } catch { entries = []; }
    for (const ent of entries) if (ent.isDirectory()) inspectInstall(join(root, ent.name));
  }
  // 部分旧安装把 Config 放在 %LOCALAPPDATA%\Riot Games\League of Legends 下
  try {
    const local = join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'Riot Games', 'League of Legends');
    inspectInstall(local);
  } catch { /* 无权限就忽略 */ }
  return found;
}

function candidateFiles(configDirs) {
  const dirs = Array.isArray(configDirs) ? configDirs : discoverLeagueConfigDirs();
  const files = [];
  for (const dir of dirs) {
    for (const [name, kind] of [['PersistedSettings.json', 'persisted'], ['input.ini', 'ini']]) {
      const path = join(dir, name);
      try {
        const st = statSync(path);
        if (st.isFile()) files.push({ path, kind, source: name, mtimeMs: st.mtimeMs });
      } catch { /* 不存在或不可读 */ }
    }
  }
  files.sort((a, b) => b.mtimeMs - a.mtimeMs || (a.kind === 'persisted' ? -1 : 1));
  return files;
}

/**
 * 读取当前商店键位。默认扫描本机常见 LoL 安装；可在测试里传 configDirs。
 * 两份键位文件里优先选“修改时间较新且能解析出 evtOpenShop”的那份。
 */
export function detectShopHotkey({ configDirs = null } = {}) {
  const files = candidateFiles(configDirs);
  for (const file of files) {
    let text = '';
    try { text = readFileSync(file.path, 'utf8').replace(/^\uFEFF/, ''); } catch { continue; }
    let value = null;
    try { value = file.kind === 'persisted' ? extractShopFromPersisted(text) : extractShopFromIni(text); } catch { value = null; }
    if (value == null) continue;
    const parsed = parseShopBindings(value);
    if (!parsed.bindings.length) continue;
    return {
      ok: true, available: true, defaulted: false,
      label: parsed.label, raw: parsed.raw, bindings: parsed.bindings,
      source: file.source, sourcePath: file.path, sourceMtime: new Date(file.mtimeMs).toISOString(),
      message: `已读取游戏内「打开商店」快捷键：${parsed.label}（${file.source}）；鼠标点开或配置变更时可能滞后，以游戏内为准。`,
    };
  }
  return defaultShopHotkey();
}
