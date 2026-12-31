// Shared archive validation and anchored file reads. No external dependencies.
import { createWriteStream, constants } from "node:fs";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";

export function safeArchivePath(rel) {
  return typeof rel === "string" && rel !== "" && !rel.startsWith("/") && !rel.includes("\\") && !rel.includes("\0")
    && rel.split("/").every((p) => p !== "" && p !== "." && p !== ".." && !/^[A-Za-z]:/.test(p));
}
export function excludedArchiveName(name) {
  const lower = name.toLowerCase();
  return lower === "session.lock" || lower === "node_modules" || lower.startsWith(".credentials");
}

/** Invalid records are never silently dropped from integrity results. List/detail can still show valid records. */
export function inspectArchiveEntries(entries) {
  const valid = [], issues = [], seen = new Set();
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const key = `manifest.entries[${i}]`;
    if (!e || typeof e !== "object" || Array.isArray(e) || !safeArchivePath(e.path)
        || !Number.isSafeInteger(e.size) || e.size < 0 || typeof e.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(e.sha256)
        || (e.mtimeMs !== undefined && !Number.isFinite(e.mtimeMs))) {
      issues.push(key); continue;
    }
    const normalized = process.platform === "win32" ? e.path.toLowerCase() : e.path;
    if (seen.has(normalized)) { issues.push(key); continue; }
    seen.add(normalized); valid.push(e);
  }
  return { valid, issues };
}

function inside(root, target) {
  const rel = relative(resolve(root), resolve(target));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// Root may itself be an intentional symlink (e.g. macOS /var); descendants must not be links.
// Check every component, then the opened descriptor; O_NOFOLLOW protects the final component
// on platforms that support it. This is best-effort against concurrent local filesystem mutation,
// not an OS-level openat sandbox. Do not open or read a known escaped/symlinked path.
export async function checkedPath(root, target, kind = "file") {
  if (!inside(root, target)) throw new Error("存档路径越界");
  const trustedRoot = await realpath(root);
  const parts = relative(resolve(root), resolve(target)).split(sep);
  let current = trustedRoot, info;
  for (let i = 0; i < parts.length; i++) {
    current = resolve(current, parts[i]);
    info = await lstat(current);
    if (info.isSymbolicLink()) throw new Error("存档路径包含符号链接");
    if (i < parts.length - 1 ? !info.isDirectory() : (kind === "directory" ? !info.isDirectory() : !info.isFile())) {
      throw new Error("存档路径类型不正确");
    }
  }
  const resolved = await realpath(current);
  if (!inside(trustedRoot, resolved) || relative(current, resolved) !== "") throw new Error("存档路径越界或已变化");
  return { path: current, info };
}

export async function withArchiveFile(root, target, fn) {
  const before = await checkedPath(root, target);
  const handle = await open(before.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await handle.stat();
    const after = await checkedPath(root, target);
    if (!opened.isFile() || opened.dev !== before.info.dev || opened.ino !== before.info.ino
        || opened.dev !== after.info.dev || opened.ino !== after.info.ino) throw new Error("存档文件在读取前发生变化");
    return await fn(handle, opened);
  } finally { await handle.close(); }
}
export async function readArchiveFile(root, target) { return withArchiveFile(root, target, h => h.readFile()); }
export async function copyArchiveFile(root, target, dest) {
  return withArchiveFile(root, target, async h => pipeline(h.createReadStream({autoClose:false}), createWriteStream(dest, {flags:"wx", mode:0o600})));
}
export async function hashArchiveFile(root, target) {
  return withArchiveFile(root, target, async (h, info) => {
    const hash = createHash("sha256");
    await pipeline(h.createReadStream({autoClose:false}), hash);
    return {size:info.size, sha256:hash.digest("hex")};
  });
}

/** Create one safe directory component at a time, not mkdir -p through a link. */
export async function ensureArchiveDirectory(root, target) {
  if (!inside(root, target)) throw new Error("存档目录越界");
  const parts = relative(resolve(root), resolve(target)).split(sep);
  let current = resolve(root);
  for (const part of parts) {
    current = resolve(current, part);
    try { await checkedPath(root, current, "directory"); }
    catch (error) {
      if (error?.code !== "ENOENT") throw error;
      try { await mkdir(current, {mode:0o700}); } catch (e) { if (e?.code !== "EEXIST") throw e; }
      await checkedPath(root, current, "directory");
    }
  }
}
