// LOL Coach · 纯净助手适配层（移植自 lol-clean-assistant，MIT License）
// 把原 Electron 主进程（main.cjs）里的 Assistant 实例与 IPC 方法适配到 LoL Coach 的
// Node 本机服务（8768）：页面通过 public/clean/bridge.js → /api/clean/* 调用本模块。
// 只读本机英雄联盟客户端公开接口；OP.GG 联网请求只由本机服务端发起，可在工具箱关闭。
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { execFile } from 'node:child_process';

const require = createRequire(import.meta.url);
const { Assistant } = require('./clean/core/assistant.cjs');
const I18N = require('./clean/renderer/i18n.js');

function psQuote(value) { return `'${String(value).replace(/'/g, "''")}'`; }

// 用 PowerShell 的 WinForms 对话框选取文件（与桌面软件一致，仅在用户点击“手动连接 / 导入 / 导出”时弹出）。
function pickFileWithDialog({ title, filter, save = false, defaultName = '' }) {
  return new Promise(resolveValue => {
    const dialogType = save ? 'SaveFileDialog' : 'OpenFileDialog';
    const lines = [
      'Add-Type -AssemblyName System.Windows.Forms',
      `$dlg = New-Object System.Windows.Forms.${dialogType}`,
      `$dlg.Title = ${psQuote(title)}`,
      `$dlg.Filter = ${psQuote(filter)}`,
    ];
    if (save) lines.push(`$dlg.FileName = ${psQuote(defaultName)}`, '$dlg.OverwritePrompt = $true');
    lines.push('$dlg.RestoreDirectory = $true');
    lines.push('if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.FileName) }');
    const script = lines.join('\n');
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile('powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded], {
      timeout: 300000, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024,
    }, (error, stdout) => {
      if (error) { resolveValue({ canceled: true, error: error.message }); return; }
      const file = String(stdout || '').replace(/^\uFEFF/, '').trim();
      resolveValue(file ? { file } : { canceled: true });
    });
  });
}

export function createCleanService({ publicDir, dataDir, log = () => {} }) {
  const dataDirectory = join(dataDir, 'clean-data');
  const assets = join(publicDir, 'clean', 'assets');
  let systemLanguage = 'zh-CN';
  try { systemLanguage = I18N.normalize(Intl.DateTimeFormat().resolvedOptions().locale) || 'zh-CN'; } catch { /* 使用默认中文 */ }
  const assistant = new Assistant({ assets, dataDirectory, systemLanguage });
  const listeners = new Set();
  assistant.on('state', snapshot => {
    for (const listener of listeners) { try { listener(snapshot); } catch { /* 单个订阅者异常不影响其它页面 */ } }
  });

  const tr = text => I18N.translate(text, assistant.language());
  const handlers = {
    getState: () => assistant.snapshot(),
    refresh: () => assistant.refresh(true),
    getCatalog: kind => assistant.getCatalog(kind),
    searchSummoner: query => assistant.searchSummoner(query),
    getHistory: (id, begin) => assistant.getHistory(id, begin),
    getMatch: id => assistant.getMatch(id),
    saveSettings: value => assistant.saveSettings(value),
    applyRune: value => assistant.applyRune(value),
    applySpells: value => assistant.applySpells(value),
    applyItemSet: value => assistant.applyItemSet(value),
    createLobby: id => assistant.createLobby(id),
    setProfile: value => assistant.setProfile(value),
    getClientSettings: () => assistant.getClientSettings(),
    saveClientSettings: value => assistant.saveClientSettings(value),
    getBuild: (championId, position, mode) => assistant.getBuild(championId, position, mode),
    getMayhemAugments: championId => assistant.getMayhemAugments(championId),
    applyBuildItems: value => assistant.applyBuildItems(value),
    syncGameData: () => assistant.syncGameData(),
    getRuneLayout: () => assistant.getRuneLayout(),
    chooseLockfile: async () => {
      const selected = await pickFileWithDialog({ title: tr('选择英雄联盟客户端目录内的 lockfile'), filter: `${tr('客户端 lockfile')}|*` });
      if (selected.canceled) return { canceled: true };
      return assistant.chooseLockfile(selected.file);
    },
    exportConfig: async () => {
      const selected = await pickFileWithDialog({ title: tr('导出本地设置与预设'), filter: `${tr('JSON 配置')}|*.json`, save: true, defaultName: tr('联盟助手本地配置.json') });
      if (selected.canceled) return { canceled: true };
      await writeFile(selected.file, JSON.stringify(assistant.store.export(), null, 2), 'utf8');
      return { exported: true };
    },
    importConfig: async () => {
      const selected = await pickFileWithDialog({ title: tr('导入本地设置与预设'), filter: `${tr('JSON 配置')}|*.json` });
      if (selected.canceled) return { canceled: true };
      const info = await stat(selected.file);
      if (info.size > 1048576) throw new Error('配置文件过大');
      assistant.importConfig(JSON.parse(await readFile(selected.file, 'utf8')));
      return { imported: true, settings: assistant.state.settings };
    },
  };
  const allowed = new Set(Object.keys(handlers));

  async function call(method, args) {
    if (typeof method !== 'string' || !allowed.has(method)) throw new Error('未知的纯净助手操作。');
    const list = Array.isArray(args) ? args : [];
    try { return await handlers[method](...list); }
    catch (error) { throw new Error(String(error && error.message || '操作未能完成').slice(0, 300)); }
  }

  return {
    assistant,
    dataDirectory,
    call,
    snapshot: () => assistant.snapshot(),
    onState(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    async start() {
      try { await assistant.start(); }
      catch (error) { log(`clean assistant start failed: ${error?.message || error}`); }
    },
    stop() { try { assistant.stop(); } catch { /* 已停止 */ } },
  };
}
