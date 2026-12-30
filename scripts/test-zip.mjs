#!/usr/bin/env node
/**
 * lib/zip.js 对抗 / 边界单测：零依赖，直接驱动 buildZip / readZip / isSafeZipEntryName。
 *
 * 覆盖：路径穿越各种写法（..、反斜杠、盘符、空段、NUL、超长名、非 UTF-8）、
 * 符号链接 / 设备 / FIFO / socket 条目、加密与数据描述符 flag、ZIP64 声明与扩展字段、
 * 本地头与中央目录不一致、CRC 篡改、大小不符、重名、截断 / 空包、压缩比炸弹、
 * 解压产出超声明、条目数 / 单条 / 总量上限、STORE 与 DEFLATE 往返。
 *
 * 用法：
 *   node scripts/test-zip.mjs             # 常规
 *   node scripts/test-zip.mjs --strict   # 严格（本脚本无 XFAIL，与常规一致）
 *   node scripts/test-zip.mjs -k 穿越
 */

import assert from "node:assert/strict";
import zlib from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REPO = resolve(import.meta.dirname ?? dirname(new URL(import.meta.url).pathname), "..");
const zip = await import(pathToFileURL(join(REPO, "lib", "zip.js")).href);

const ARGS = process.argv.slice(2);
const FILTER = (() => {
  const i = ARGS.indexOf("-k");
  return i >= 0 ? ARGS[i + 1] : undefined;
})();

const cases = [];
function defineCase(name, fn) { cases.push({ name, fn }); }

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

/**
 * 手工拼一个 ZIP（绕过 buildZip 的写侧校验，专门喂给 readZip 找边界问题）。
 * entry 字段缺省按 STORE + 自洽 CRC/大小填；可覆盖任何头字段。
 */
function craftZip(entries, { eocd = {} } = {}) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const data = entry.data ?? Buffer.from("");
    const name = entry.name ?? "file.txt";
    const nbC = Buffer.from(name, "utf8");
    const localName = entry.localName ?? name;
    const nbL = Buffer.from(localName, "utf8");
    const centralExtra = entry.centralExtra ?? Buffer.alloc(0);
    const localExtra = entry.localExtra ?? Buffer.alloc(0);
    const method = entry.method ?? 0;
    const compSize = entry.compSize ?? data.length;
    const size = entry.size ?? data.length;
    const crc = entry.crc ?? zip.crc32(data);
    const flags = entry.flags ?? 0x0800;
    const externalAttr = entry.externalAttr ?? 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(SIG_LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compSize, 18);
    local.writeUInt32LE(size, 20);
    local.writeUInt16LE(nbL.length, 26);
    local.writeUInt16LE(localExtra.length, 28);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(SIG_CENTRAL, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compSize, 20);
    cd.writeUInt32LE(size, 24);
    cd.writeUInt16LE(nbC.length, 28);
    cd.writeUInt16LE(centralExtra.length, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt32LE(externalAttr >>> 0, 38);
    cd.writeUInt32LE(offset, 42);

    chunks.push(local, nbL, localExtra, data);
    central.push(cd, nbC, centralExtra);
    offset += local.length + nbL.length + localExtra.length + data.length;
  }
  const centralBuf = Buffer.concat(central);
  const eocdBuf = Buffer.alloc(22);
  eocdBuf.writeUInt32LE(SIG_EOCD, 0);
  eocdBuf.writeUInt16LE(eocd.disk ?? 0, 4);
  eocdBuf.writeUInt16LE(eocd.cdDisk ?? 0, 6);
  eocdBuf.writeUInt16LE(eocd.total ?? entries.length, 8);
  eocdBuf.writeUInt16LE(eocd.total ?? entries.length, 10);
  eocdBuf.writeUInt32LE(eocd.cdSize ?? centralBuf.length, 12);
  eocdBuf.writeUInt32LE(eocd.cdOffset ?? offset, 16);
  eocdBuf.writeUInt16LE(eocd.commentLen ?? 0, 20);
  return Buffer.concat([...chunks, centralBuf, eocdBuf]);
}

const expectReject = (buf, re) => {
  try {
    zip.readZip(buf);
    assert.fail("应当被 readZip 拒绝");
  } catch (error) {
    assert.ok(error instanceof zip.ZipError, `应抛 ZipError，实际 ${error?.constructor?.name}: ${error?.message}`);
    if (re) assert.match(error.message, re, `错误信息：${error.message}`);
  }
};

// ---------------------------------------------------------------------------
// 写侧：buildZip
// ---------------------------------------------------------------------------

defineCase("buildZip: 往返可读，条目按名排序，两次构建字节一致（确定性）", () => {
  const entries = [
    { name: "b.txt", data: Buffer.from("second") },
    { name: "a.txt", data: Buffer.from("first") },
    { name: "sub/c.json", data: Buffer.from("{}") },
  ];
  const first = zip.buildZip(entries);
  const second = zip.buildZip(entries);
  assert.ok(first.equals(second), "同样输入应得到同样字节");
  const map = zip.readZip(first);
  assert.equal(map.size, 3);
  assert.equal(map.get("a.txt").data.toString(), "first");
  assert.equal(map.get("b.txt").data.toString(), "second");
  assert.equal(map.get("sub/c.json").data.toString(), "{}");
});

defineCase("buildZip: 拒绝重名条目", () => {
  assert.throws(() => zip.buildZip([
    { name: "dup.txt", data: Buffer.from("1") },
    { name: "dup.txt", data: Buffer.from("2") },
  ]), /重名/);
});

defineCase("buildZip: 拒绝不安全条目名（穿越 / 绝对 / 反斜杠 / 盘符 / 空段 / NUL / 超长）", () => {
  const bad = [
    "../escape.txt", "../../escape.txt", "a/../../escape", "/abs.txt",
    "\\backslash.txt", "C:drive.txt", "c:/win.txt", "a//b.txt", "./dot.txt",
    "a/./b.txt", "with\0nul.txt", "trailing/", "a/../b",
  ];
  for (const name of bad) {
    assert.throws(() => zip.buildZip([{ name, data: Buffer.from("x") }]), `应拒绝：${JSON.stringify(name)}`);
  }
  assert.throws(() => zip.buildZip([{ name: "x".repeat(513), data: Buffer.from("x") }]), /非法条目路径/);
});

defineCase("buildZip: 条目数超过上限（4097）被拒", () => {
  const entries = Array.from({ length: zip.ZIP_MAX_ENTRIES + 1 }, (_, i) => ({
    name: `f${String(i).padStart(5, "0")}`, data: Buffer.from("x"),
  }));
  assert.throws(() => zip.buildZip(entries), /条目数超过上限/);
});

// ---------------------------------------------------------------------------
// 读侧：路径穿越矩阵
// ---------------------------------------------------------------------------

defineCase("readZip: 各类穿越 / 畸形条目名整包拒绝", () => {
  const bad = [
    "../escape.txt", "../../escape.txt", "a/../../escape", "/abs.txt",
    "\\backslash.txt", "C:drive.txt", "c:/win.txt", "a//b.txt", "./dot.txt",
    "a/./b.txt", "with\0nul.txt", "a/../b",
  ];
  for (const name of bad) {
    const buf = craftZip([{ name, data: Buffer.from("evil") }]);
    expectReject(buf, /不安全|路径|NUL|反斜杠/);
  }
});

defineCase("readZip: 目录条目（尾部 /）穿越名拒绝，普通目录名放行", () => {
  expectReject(craftZip([{ name: "../evil/", data: Buffer.from("") }]), /不安全/);
  const map = zip.readZip(craftZip([{ name: "sub/", data: Buffer.from("") }]));
  assert.equal(map.size, 0);
});

defineCase("readZip: 513 字符超长条目名拒绝", () => {
  const name = "x".repeat(513);
  expectReject(craftZip([{ name, data: Buffer.from("x") }]), /不安全/);
});

defineCase("readZip: 非法 UTF-8 字节被替换为 U+FFFD，不构成穿越名", () => {
  // 解码器把非法字节替换为 U+FFFD；替换字符不含 / \\ : . 段，安全判定仍放行。
  const decoded = Buffer.from([0x66, 0x69, 0x6c, 0x65, 0xff, 0x62, 0x61, 0x64]).toString("utf8");
  assert.equal(zip.isSafeZipEntryName(decoded), true);
});

// ---------------------------------------------------------------------------
// 读侧：条目类型 / flag
// ---------------------------------------------------------------------------

defineCase("readZip: 符号链接 / 字符设备 / 块设备 / FIFO / socket 条目拒绝", () => {
  const types = [
    ["symlink", 0o120000],
    ["char device", 0o020000],
    ["block device", 0o060000],
    ["fifo", 0o010000],
    ["socket", 0o140000],
  ];
  for (const [label, type] of types) {
    const attr = (type << 16) >>> 0;
    expectReject(craftZip([{ name: "dev.txt", data: Buffer.from("x"), externalAttr: attr }]), /非普通文件|符号链接/);
  }
});

defineCase("readZip: 普通文件与无模式条目放行", () => {
  const regular = (0o100000 << 16) >>> 0;
  const map = zip.readZip(craftZip([
    { name: "regular.txt", data: Buffer.from("ok"), externalAttr: regular },
    { name: "nomode.txt", data: Buffer.from("ok2"), externalAttr: 0 },
  ]));
  assert.equal(map.size, 2);
});

defineCase("readZip: 加密条目拒绝", () => {
  expectReject(craftZip([{ name: "e.txt", data: Buffer.from("x"), flags: 0x0001 | 0x0800 }]), /加密/);
});

defineCase("readZip: 带数据描述符（bit 3）的条目拒绝", () => {
  expectReject(craftZip([{ name: "d.txt", data: Buffer.from("x"), flags: 0x0008 | 0x0800 }]), /数据描述符/);
});

// ---------------------------------------------------------------------------
// 读侧：ZIP64
// ---------------------------------------------------------------------------

defineCase("readZip: EOCD 声明 ZIP64（0xFFFF / 0xFFFFFFFF）拒绝", () => {
  expectReject(craftZip([{ name: "a.txt", data: Buffer.from("x") }], {
    eocd: { total: 0xffff, cdSize: 0xffffffff, cdOffset: 0xffffffff },
  }), /ZIP64/);
});

defineCase("readZip: 条目头声明 ZIP64（size / compSize / offset 0xFFFFFFFF）拒绝", () => {
  expectReject(craftZip([{ name: "a.txt", data: Buffer.from("x"), size: 0xffffffff, compSize: 0xffffffff }]), /ZIP64/);
  // localOffset 走中央目录 42 字节位：手工构造 0xFFFFFFFF
  const buf = craftZip([{ name: "a.txt", data: Buffer.from("x") }]);
  buf.writeUInt32LE(0xffffffff, buf.length - 22 - 46 - "a.txt".length + 42);
  expectReject(buf, /ZIP64/);
});

defineCase("readZip: 中央目录 / 本地头含 ZIP64 扩展字段（id 0x0001）拒绝", () => {
  const extra = Buffer.alloc(8);
  extra.writeUInt16LE(0x0001, 0); extra.writeUInt16LE(4, 2);
  expectReject(craftZip([{ name: "z.txt", data: Buffer.from("x"), centralExtra: extra }]), /ZIP64/);
  expectReject(craftZip([{ name: "z.txt", data: Buffer.from("x"), localExtra: extra }]), /ZIP64/);
});

// ---------------------------------------------------------------------------
// 读侧：本地头 / 中央目录一致性
// ---------------------------------------------------------------------------

defineCase("readZip: 本地头与中央目录条目名不一致拒绝", () => {
  expectReject(craftZip([{ name: "safe.txt", localName: "../evil.txt", data: Buffer.from("x") }]), /不一致/);
});

defineCase("readZip: 中央目录名安全、本地头名穿越时拒绝", () => {
  expectReject(craftZip([{ name: "safe.txt", localName: "..\\win.txt", data: Buffer.from("x") }]), /不一致|不安全/);
});

// ---------------------------------------------------------------------------
// 读侧：完整性 / 上限
// ---------------------------------------------------------------------------

defineCase("readZip: CRC 篡改拒绝", () => {
  const buf = craftZip([{ name: "a.txt", data: Buffer.from("hello"), crc: 0xdeadbeef }]);
  expectReject(buf, /校验和不符/);
});

defineCase("readZip: 声明大小与解压实际长度不符拒绝", () => {
  const raw = zlib.deflateRawSync(Buffer.alloc(1000));
  const buf = craftZip([{ name: "b.txt", data: raw, method: 8, compSize: raw.length, size: 100, crc: 1 }]);
  expectReject(buf, /大小不符|解压失败/);
});

defineCase("readZip: 重复条目名拒绝", () => {
  expectReject(craftZip([
    { name: "dup.txt", data: Buffer.from("1") },
    { name: "dup.txt", data: Buffer.from("2") },
  ]), /重名/);
});

defineCase("readZip: 截断 / 非 ZIP / 过短包拒绝", () => {
  expectReject(craftZip([{ name: "a.txt", data: Buffer.from("x") }]).subarray(0, 20), /太短|目录|签名/);
  expectReject(Buffer.from("hello world, not a zip"), /太短|目录/);
  expectReject(Buffer.alloc(0), /太短/);
});

defineCase("readZip: 空包（0 条目）返回空 Map（导入侧再按缺清单拒绝）", () => {
  const buf = craftZip([], { eocd: { total: 0 } });
  const map = zip.readZip(buf);
  assert.equal(map.size, 0);
});

defineCase("readZip: 单条解压后超过 256 MiB 上限拒绝", () => {
  expectReject(craftZip([{ name: "big.txt", data: Buffer.from("x"), size: 300 * 1024 * 1024 }]), /解压后过大/);
});

defineCase("readZip: 压缩比炸弹（高压缩比）拒绝", () => {
  const raw = zlib.deflateRawSync(Buffer.alloc(1_000_000));
  const buf = craftZip([{ name: "bomb", data: raw, method: 8, compSize: raw.length, size: 1_000_000 }]);
  expectReject(buf, /压缩比异常/);
});

defineCase("readZip: 条目数超过 4096 拒绝", () => {
  const entries = Array.from({ length: zip.ZIP_MAX_ENTRIES + 1 }, (_, i) => ({
    name: `f${String(i).padStart(5, "0")}`, data: Buffer.from("x"),
  }));
  expectReject(craftZip(entries), /条目太多/);
});

defineCase("readZip: 本地头 extra/name 越界导致数据区越界拒绝", () => {
  const buf = craftZip([{ name: "a.txt", data: Buffer.from("x") }]);
  // 把本地头 extraLen 改成一个过大的值，使 extra 越界 / dataStart 越界
  buf.writeUInt16LE(0xffff, 28);
  expectReject(buf, /数据越界|条目头|ZIP64|扩展字段/);
});

// ---------------------------------------------------------------------------
// 读侧：正常往返
// ---------------------------------------------------------------------------

defineCase("readZip: STORE 与 DEFLATE 条目往返一致，CRC 校验通过", () => {
  const text = Buffer.from("ngplus roundtrip \u2713");
  const deflated = zlib.deflateRawSync(text);
  const buf = craftZip([
    { name: "store.txt", data: text, method: 0 },
    { name: "deflate.txt", data: deflated, method: 8, compSize: deflated.length, size: text.length, crc: zip.crc32(text) },
  ]);
  const map = zip.readZip(buf);
  assert.equal(map.get("store.txt").data.equals(text), true);
  assert.equal(map.get("deflate.txt").data.equals(text), true);
});

// ---------------------------------------------------------------------------
// runner
// ---------------------------------------------------------------------------

const selected = cases.filter((c) => !FILTER || c.name.includes(FILTER));
let pass = 0;
let fail = 0;
for (const c of selected) {
  try {
    await c.fn();
    console.log(`✅ ${c.name}`);
    pass += 1;
  } catch (error) {
    console.log(`❌ ${c.name}\n    ${(error?.stack ?? String(error)).split("\n").slice(0, 8).join("\n    ")}`);
    fail += 1;
  }
}
console.log(`\n[test-zip] 结果：${pass} 通过 / ${fail} 失败（共 ${selected.length}）`);
process.exitCode = fail > 0 ? 1 : 0;
