// 零依赖 ZIP 读写（二周目导出/导入用）。
//
// 取舍：
//  - 写侧只产出 STORE（method 0）条目：NG+ 自有数据里大头是 zstd 会话日志与检查点，
//    本来已压缩；配置/清单很小，STORE 让写入逻辑保持在 ~60 行，任何 unzip 都能读。
//  - 读侧同时支持 STORE 与 DEFLATE（method 8）：导入的 ZIP 可能是别的工具改过的。
//  - 安全硬边界：条目名禁止绝对路径 / 盘符 / 反斜杠 / `..`；符号链接条目拒绝；
//    zip bomb 用条目数、单条与总解压体积、压缩比四重封顶；CRC32 解压后校验。
//  - 不支持 ZIP64：声明 0xFFFF/0xFFFFFFFF 的包直接拒绝并说明。

import zlib from "node:zlib";

export const ZIP_MAX_ENTRIES = 4096;
export const ZIP_MAX_ENTRY_BYTES = 256 * 1024 * 1024;
export const ZIP_MAX_TOTAL_BYTES = 320 * 1024 * 1024;
export const ZIP_MAX_RATIO = 200;

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const METHOD_STORE = 0;
const METHOD_DEFLATE = 8;
const FLAG_ENCRYPTED = 0x0001;
const FLAG_DATA_DESCRIPTOR = 0x0008;
const FLAG_UTF8 = 0x0800;
const ZIP64_EXTRA_ID = 0x0001;
// Unix mode bits (high 16 bits of external attributes) we accept:
// 0 (host didn't record a mode) or a regular file. Symlinks / char / block /
// FIFO / socket entries are rejected outright.
const S_IFREG = 0o100000;
const S_IFMT = 0o170000;

/** ZIP 相关错误（调用方按坏请求处理，不按内部错误 500）。 */
export class ZipError extends Error {}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(mtimeMs) {
  const d = new Date(Number.isFinite(mtimeMs) ? mtimeMs : Date.now());
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() >> 1) & 0x1f);
  const date = ((year - 1980) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

/** 相对 POSIX 路径：非空、无绝对前缀、无反斜杠、无盘符、无 `.`/`..`/空段、无 NUL。 */
export function isSafeZipEntryName(name) {
  if (typeof name !== "string" || name.length === 0 || name.length > 512) return false;
  if (name.includes("\0") || name.includes("\\")) return false;
  if (name.startsWith("/") || /^[A-Za-z]:/.test(name)) return false;
  const parts = name.split("/");
  for (const part of parts) {
    if (part === "" || part === "." || part === "..") return false;
    if (/^[A-Za-z]:/.test(part)) return false;
  }
  return true;
}

/** 扫描 extra 字段，返回是否含指定 id（extra 为 Buffer 切片，越界即视为有问题）。 */
function extraHasId(extra, id) {
  let offset = 0;
  while (offset + 4 <= extra.length) {
    const eid = extra.readUInt16LE(offset);
    const size = extra.readUInt16LE(offset + 2);
    if (offset + 4 + size > extra.length) return true; // 畸形 extra：保守按 ZIP64/异常处理
    if (eid === id) return true;
    offset += 4 + size;
  }
  return false;
}

/**
 * 打包成 STORE ZIP。entries: [{ name, data: Buffer, mtimeMs? }]
 * 条目按 name 排序，输出确定性（同样的输入得到同样的字节）。
 */
export function buildZip(entries) {
  if (!Array.isArray(entries)) throw new ZipError("entries 必须是数组");
  if (entries.length > ZIP_MAX_ENTRIES - 1) throw new ZipError(`条目数超过上限（${ZIP_MAX_ENTRIES}）`);
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const seen = new Set();
  const chunks = [];
  const central = [];
  let offset = 0;
  let total = 0;
  for (const entry of sorted) {
    if (!isSafeZipEntryName(entry.name)) throw new ZipError(`非法条目路径：${String(entry.name).slice(0, 80)}`);
    if (seen.has(entry.name)) throw new ZipError(`条目重名：${entry.name}`);
    seen.add(entry.name);
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? "");
    if (data.length > ZIP_MAX_ENTRY_BYTES) throw new ZipError(`单个文件过大：${entry.name}`);
    total += data.length;
    if (total > ZIP_MAX_TOTAL_BYTES) throw new ZipError("导出内容超过 ZIP 体积上限");
    const nameBuf = Buffer.from(entry.name, "utf8");
    const crc = crc32(data);
    const { time, date } = dosDateTime(entry.mtimeMs);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(FLAG_UTF8, 6);
    local.writeUInt16LE(METHOD_STORE, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(SIG_CENTRAL, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(FLAG_UTF8, 8);
    cd.writeUInt16LE(METHOD_STORE, 10);
    cd.writeUInt16LE(time, 12);
    cd.writeUInt16LE(date, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);

    offset += local.length + nameBuf.length + data.length;
  }
  if (offset > 0xfffffffe) throw new ZipError("导出内容过大（不支持 ZIP64）");
  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(SIG_EOCD, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralBuf, eocd]);
}

/**
 * 读取并校验整个 ZIP（一次性放进内存，上限之内）。
 * 返回 Map<name, { data: Buffer, size: number }>；任何结构/校验问题都抛 ZipError。
 */
export function readZip(buffer) {
  if (!Buffer.isBuffer(buffer)) throw new ZipError("不是二进制数据");
  if (buffer.length < 22) throw new ZipError("文件太短，不是有效的 ZIP");
  let eocd = -1;
  const min = Math.max(0, buffer.length - 22 - 0xffff);
  for (let i = buffer.length - 22; i >= min; i -= 1) {
    if (buffer.readUInt32LE(i) === SIG_EOCD) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError("找不到 ZIP 目录（文件被截断或不是 ZIP）");
  const total = buffer.readUInt16LE(eocd + 10);
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new ZipError("不支持 ZIP64 格式的包");
  if (total > ZIP_MAX_ENTRIES) throw new ZipError(`条目太多（${total}，上限 ${ZIP_MAX_ENTRIES}）`);
  if (cdOffset + cdSize > eocd) throw new ZipError("ZIP 目录越界（文件损坏）");
  const commentLen = buffer.readUInt16LE(eocd + 20);
  if (eocd + 22 + commentLen > buffer.length) throw new ZipError("ZIP 结尾注释越界（文件损坏）");

  const out = new Map();
  let cursor = cdOffset;
  let totalOut = 0;
  for (let n = 0; n < total; n += 1) {
    if (cursor + 46 > cdOffset + cdSize) throw new ZipError("ZIP 目录损坏");
    if (buffer.readUInt32LE(cursor) !== SIG_CENTRAL) throw new ZipError("ZIP 目录签名不对");
    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const crc = buffer.readUInt32LE(cursor + 16);
    const compSize = buffer.readUInt32LE(cursor + 20);
    const size = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLenEntry = buffer.readUInt16LE(cursor + 32);
    const externalAttr = buffer.readUInt32LE(cursor + 38);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    if (cursor + 46 + nameLen + extraLen + commentLenEntry > cdOffset + cdSize) throw new ZipError("ZIP 目录条目越界");
    const nameBuf = buffer.subarray(cursor + 46, cursor + 46 + nameLen);
    const name = nameBuf.toString("utf8");
    const centralExtra = buffer.subarray(cursor + 46 + nameLen, cursor + 46 + nameLen + extraLen);
    cursor += 46 + nameLen + extraLen + commentLenEntry;
    const nameNoSlash = name.endsWith("/") ? name.slice(0, -1) : name;
    if (!isSafeZipEntryName(nameNoSlash)) throw new ZipError(`ZIP 里有不安全的路径：${name.slice(0, 80)}`);
    if (name.endsWith("/")) continue; // 目录条目（名已先过安全校验）
    if ((flags & FLAG_ENCRYPTED) !== 0) throw new ZipError("不支持加密的 ZIP 条目");
    if ((flags & FLAG_DATA_DESCRIPTOR) !== 0) throw new ZipError("不支持带数据描述符的 ZIP 条目");
    if (extraHasId(centralExtra, ZIP64_EXTRA_ID)) throw new ZipError("不支持 ZIP64 扩展字段的条目");
    if (compSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) throw new ZipError("不支持 ZIP64 格式的条目");
    const mode = (externalAttr >>> 16) & 0xffff;
    if (mode !== 0 && (mode & S_IFMT) !== S_IFREG) throw new ZipError(`ZIP 里含有非普通文件条目：${name}`);
    if (size > ZIP_MAX_ENTRY_BYTES) throw new ZipError(`条目解压后过大：${name}`);
    totalOut += size;
    if (totalOut > ZIP_MAX_TOTAL_BYTES) throw new ZipError("ZIP 解压总量超过上限");
    if (method === METHOD_DEFLATE && compSize > 0 && size / compSize > ZIP_MAX_RATIO) throw new ZipError(`条目压缩比异常：${name}`);
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== SIG_LOCAL) throw new ZipError(`条目头损坏：${name}`);
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    if (localNameLen !== nameLen) throw new ZipError(`条目头与目录条目名不一致：${name.slice(0, 80)}`);
    const localNameBuf = buffer.subarray(localOffset + 30, localOffset + 30 + localNameLen);
    if (!localNameBuf.equals(nameBuf)) throw new ZipError(`条目头与目录条目名不一致：${name.slice(0, 80)}`);
    if (!isSafeZipEntryName(localNameBuf.toString("utf8"))) throw new ZipError(`ZIP 本地头里有不安全的路径：${name.slice(0, 80)}`);
    const localExtra = buffer.subarray(localOffset + 30 + localNameLen, localOffset + 30 + localNameLen + localExtraLen);
    if (extraHasId(localExtra, ZIP64_EXTRA_ID)) throw new ZipError("不支持 ZIP64 扩展字段的条目");
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > buffer.length) throw new ZipError(`条目数据越界：${name}`);
    const raw = buffer.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === METHOD_STORE) {
      data = Buffer.from(raw);
    } else if (method === METHOD_DEFLATE) {
      try {
        data = zlib.inflateRawSync(raw, { maxOutputLength: Math.max(size, 1) });
      } catch {
        throw new ZipError(`条目解压失败：${name}`);
      }
    } else {
      throw new ZipError(`不支持的压缩方式 ${method}：${name}`);
    }
    if (data.length !== size) throw new ZipError(`条目大小不符：${name}`);
    if (crc32(data) !== crc) throw new ZipError(`条目校验和不符：${name}`);
    if (out.has(name)) throw new ZipError(`ZIP 里条目重名：${name}`);
    out.set(name, { data, size });
  }
  return out;
}
