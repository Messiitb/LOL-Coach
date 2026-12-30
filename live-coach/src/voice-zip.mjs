/* LOL Coach · 极简 ZIP 读写（只用于本机语音包的打包与导入）。
 * 仅支持普通 ZIP（不加密、非 ZIP64）：读取支持 stored(0) 与 deflate(8)，写出使用 stored(0)。
 * 只解析数据，不执行压缩包里的任何内容，也不访问网络。 */
import { inflateRawSync } from 'node:zlib';

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

let CRC_TABLE = null;
export function crc32(buffer) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function zipError(message) {
  const err = new Error(message);
  err.code = 'VOX_BAD_ZIP';
  return err;
}

/** 解析 ZIP，返回 Map<规范化路径, Buffer>。只接受安全路径与受支持的大小限制。 */
export function readZip(input, options = {}) {
  const maxEntries = options.maxEntries ?? 6000;
  const maxEntryBytes = options.maxEntryBytes ?? 16 * 1024 * 1024;
  const maxTotalBytes = options.maxTotalBytes ?? 256 * 1024 * 1024;
  if (!Buffer.isBuffer(input) || input.length < 22) throw zipError('不是有效的 ZIP 文件。');
  const buffer = input;
  let eocd = -1;
  const stop = Math.max(0, buffer.length - 22 - 65535);
  for (let i = buffer.length - 22; i >= stop; i--) {
    if (buffer.readUInt32LE(i) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw zipError('不是有效的 ZIP 文件（找不到中央目录）。');
  const disk = buffer.readUInt16LE(eocd + 4);
  const cdDisk = buffer.readUInt16LE(eocd + 6);
  const countOnDisk = buffer.readUInt16LE(eocd + 8);
  const count = buffer.readUInt16LE(eocd + 10);
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  if (disk !== 0 || cdDisk !== 0 || countOnDisk !== count) throw zipError('不支持分卷 ZIP 语音包。');
  if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw zipError('不支持 ZIP64 格式的语音包，请使用普通 ZIP 重新压缩。');
  if (count > maxEntries) throw zipError(`语音包里的文件太多（最多 ${maxEntries} 个）。`);
  if (cdOffset + cdSize > buffer.length || cdOffset > eocd) throw zipError('ZIP 中央目录损坏。');
  const files = new Map();
  let total = 0;
  let p = cdOffset;
  for (let index = 0; index < count; index++) {
    if (p + 46 > buffer.length || buffer.readUInt32LE(p) !== SIG_CENTRAL) throw zipError('ZIP 中央目录损坏。');
    const flags = buffer.readUInt16LE(p + 8);
    const method = buffer.readUInt16LE(p + 10);
    const crc = buffer.readUInt32LE(p + 16);
    const csize = buffer.readUInt32LE(p + 20);
    const usize = buffer.readUInt32LE(p + 24);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const localOffset = buffer.readUInt32LE(p + 42);
    if (p + 46 + nameLen + extraLen + commentLen > buffer.length) throw zipError('ZIP 中央目录损坏。');
    const rawName = buffer.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 0x0001) throw zipError('不支持加密的 ZIP 语音包。');
    if (csize === 0xffffffff || usize === 0xffffffff || localOffset === 0xffffffff) throw zipError('不支持 ZIP64 格式的语音包，请使用普通 ZIP 重新压缩。');
    const name = rawName.replace(/\\/g, '/').replace(/^\.\//, '');
    if (name.endsWith('/')) continue;
    if (!name || name.startsWith('/') || /^[a-zA-Z]:/.test(name)) throw zipError('语音包压缩包含有不安全的路径。');
    if (name.split('/').some(seg => seg === '..' || seg === '')) throw zipError('语音包压缩包含有不安全的路径。');
    if (name.startsWith('__MACOSX/') || name.split('/').pop() === '.DS_Store') continue;
    if (files.has(name)) throw zipError(`语音包里有重复文件：${name}`);
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== SIG_LOCAL) throw zipError(`ZIP 文件头损坏：${name}`);
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + csize > buffer.length) throw zipError(`ZIP 数据损坏：${name}`);
    if (usize > maxEntryBytes) throw zipError(`语音包里的文件过大：${name}（单个文件最大 ${Math.round(maxEntryBytes / 1048576)} MB）。`);
    total += usize;
    if (total > maxTotalBytes) throw zipError(`语音包解压后太大（最大 ${Math.round(maxTotalBytes / 1048576)} MB）。`);
    let data;
    if (method === 0) data = Buffer.from(buffer.subarray(dataStart, dataStart + csize));
    else if (method === 8) {
      try { data = inflateRawSync(buffer.subarray(dataStart, dataStart + csize), { maxOutputLength: maxEntryBytes + 1 }); }
      catch { throw zipError(`语音包里的文件解压失败：${name}`); }
    } else throw zipError(`不支持的 ZIP 压缩方式（${method}）：${name}`);
    if (data.length !== usize) throw zipError(`语音包里的文件大小不符：${name}`);
    if (crc32(data) !== crc) throw zipError(`语音包文件校验失败：${name}`);
    files.set(name, data);
  }
  return files;
}

/** 生成 stored(0) 模式的普通 ZIP（用于打包语音包；不加密）。 */
export function createZip(entries) {
  const now = new Date();
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((Math.floor(now.getSeconds() / 2)) & 0x1f);
  const dosDate = (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const item of entries) {
    const name = Buffer.from(String(item.name), 'utf8');
    const data = Buffer.isBuffer(item.data) ? item.data : Buffer.from(item.data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOCAL, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8);
    local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12); local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    localParts.push(local, name, data);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(SIG_CENTRAL, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(0, 10);
    cd.writeUInt16LE(dosTime, 12); cd.writeUInt16LE(dosDate, 14); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(name.length, 28); cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32); cd.writeUInt16LE(0, 34); cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38); cd.writeUInt32LE(offset, 42);
    centralParts.push(cd, name);
    offset += 30 + name.length + data.length;
  }
  const central = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(SIG_EOCD, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(central.length, 12); eocd.writeUInt32LE(offset, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, central, eocd]);
}
