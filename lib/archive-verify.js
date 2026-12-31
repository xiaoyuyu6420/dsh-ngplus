// 存档完整性校验（只读）。被宿主 archiveVerify API 复用，口径与 scripts/doctor.mjs 的
// 存档检查保持一致：manifest 可解析、id 一致、条目路径安全、文件为普通文件、
// size + sha256 与 manifest 对照。零依赖。
import { join } from "node:path";
import { lstat } from "node:fs/promises";
import { hashArchiveFile, readArchiveFile, safeArchivePath } from "./archive-safety.js";

// 与 index.js 里的 ARCHIVE_SCHEMA 保持同一版本号；这里不反向依赖宿主，避免循环引用。
export const ARCHIVE_VERIFY_SCHEMA = 1;

export const VERIFY_LIMITS = {
  // 不传 id 一次最多校验的存档目录数；超出部分跳过，顶层 truncated=true。
  maxArchives: 500,
  // 单文件超过该大小不做哈希（记 read-error），避免超大损坏档拖死 API。
  maxFileBytes: 256 * 1024 * 1024,
  // 单个存档最多校验的条目数；超出部分跳过，记 read-error。
  maxEntriesPerArchive: 2000
};

const HEX64 = /^[a-f0-9]{64}$/;

/** 条目是否为合法 manifest 记录（与 archive-safety.inspectArchiveEntries 同口径）。 */
function validEntry(entry) {
  return entry !== null && typeof entry === "object" && !Array.isArray(entry)
    && safeArchivePath(entry.path)
    && Number.isSafeInteger(entry.size) && entry.size >= 0
    && typeof entry.sha256 === "string" && HEX64.test(entry.sha256)
    && (entry.mtimeMs === undefined || Number.isFinite(entry.mtimeMs));
}

/**
 * 校验单个存档目录 <dir>（目录名即 <id>）。只读，不经过写操作串行链；
 * 单个文件 / 清单出问题只记入 issues，不抛 500。
 *
 * 返回：
 *   { id, ok, entries, issues, files, missing, mismatched, bytes, verified }
 *   - issues: [{ path?, reason }]；path 省略表示清单级问题
 *   - files / missing / mismatched / bytes 为旧版字段别名，保持既有客户端兼容
 */
export async function verifyArchiveDirectory(home, id, dir, limits = VERIFY_LIMITS) {
  const issues = [];
  const missing = [];
  const mismatched = [];
  let totalEntries = 0;
  let bytes = 0;
  let verified = 0;

  const addIssue = (reason, path) => {
    issues.push(path === undefined ? { reason } : { path, reason });
    if (reason === "file-missing") missing.push(path);
    else mismatched.push(path ?? reason);
  };

  let raw;
  try {
    raw = await readArchiveFile(home, join(dir, "manifest.json"));
  } catch (error) {
    if (error?.code === "ENOENT") addIssue("manifest-missing");
    else addIssue("read-error", "manifest.json");
    return finish(0, 0);
  }

  let manifest;
  try {
    manifest = JSON.parse(raw.toString("utf8"));
  } catch {
    addIssue("manifest-invalid", "manifest.json");
    return finish(0, 0);
  }

  const entriesRaw = Array.isArray(manifest?.entries) ? manifest.entries : null;
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)
      || manifest.schema !== ARCHIVE_VERIFY_SCHEMA || entriesRaw === null) {
    addIssue("manifest-invalid", "manifest.json");
    return finish(entriesRaw?.length ?? 0, 0);
  }
  totalEntries = entriesRaw.length;
  if (manifest.id !== id) addIssue("manifest-id-mismatch", "manifest.json");

  const valid = [];
  const seen = new Set();
  for (const entry of entriesRaw) {
    if (!validEntry(entry)) {
      addIssue("entry-path-unsafe", typeof entry?.path === "string" ? entry.path : undefined);
      continue;
    }
    const key = process.platform === "win32" ? entry.path.toLowerCase() : entry.path;
    if (seen.has(key)) { addIssue("entry-path-unsafe", entry.path); continue; }
    seen.add(key);
    valid.push(entry);
  }

  const filesDir = join(dir, "files");
  for (let i = 0; i < valid.length; i += 1) {
    const entry = valid[i];
    if (i >= limits.maxEntriesPerArchive) { addIssue("read-error", entry.path); continue; }
    const abs = join(filesDir, ...entry.path.split("/"));

    let info;
    try {
      info = await lstat(abs);
    } catch (error) {
      if (error?.code === "ENOENT") addIssue("file-missing", entry.path);
      else addIssue("read-error", entry.path);
      continue;
    }
    if (info.isSymbolicLink() || !info.isFile()) { addIssue("file-not-regular", entry.path); continue; }
    if (info.size > limits.maxFileBytes) { addIssue("read-error", entry.path); continue; }

    let actual;
    try {
      actual = await hashArchiveFile(home, abs);
    } catch (error) {
      if (error?.code === "ENOENT") addIssue("file-missing", entry.path);
      else if (/符号链接|类型不正确/.test(String(error?.message))) addIssue("file-not-regular", entry.path);
      else addIssue("read-error", entry.path);
      continue;
    }
    bytes += actual.size;
    if (actual.size !== entry.size) { addIssue("size-mismatch", entry.path); continue; }
    if (actual.sha256 !== entry.sha256) { addIssue("sha256-mismatch", entry.path); continue; }
    verified += 1;
  }

  return finish(totalEntries, valid.length);

  function finish(files, entries) {
    const ok = issues.length === 0;
    return { id, ok, entries, issues, files, missing, mismatched, bytes, verified };
  }
}
