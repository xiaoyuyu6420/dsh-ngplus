// Host half of @xiaoyuyu6420/dsh-ngplus.
// Per-turn workspace checkpoints (CAS blobs) + a restore HTTP API.
// DSH 0.3.x: webServer routes default to `auth: "required"` (WebServer runs the
// `webserver/authorize` waterfall before the handler and passes the admitted
// Peer as the handler's third argument); the old `connection.requestRejection`
// fence is gone. Session event reads prefer the async `readEvents()`.
import { createHash, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { homedir, tmpdir } from "node:os";
import { pipeline } from "node:stream/promises";
import { execFile } from "node:child_process";
import { buildZip, readZip, isSafeZipEntryName, ZipError } from "./lib/zip.js";
import { isProbablyBinary, diffLines } from "./lib/diff.js";
import { normalizeRelPath, isSafeRelPath, normalizeFileMap, relPathParts } from "./lib/paths.js";
import { safeArchivePath, excludedArchiveName, inspectArchiveEntries, checkedPath, ensureArchiveDirectory, readArchiveFile, copyArchiveFile } from "./lib/archive-safety.js";
import { verifyArchiveDirectory, VERIFY_LIMITS } from "./lib/archive-verify.js";

const name = "dsh-ngplus";
const inject = ["webServer", "sessions"];

// 0.2.0 存档模块（MVP）：把会话、设置、技能复制进本地存档目录，可浏览、校验、
// 单会话找回、隔离演练。零依赖：不打包 tar/zip，存档就是一个带 manifest 的目录。
const SELF_NAME = "@xiaoyuyu6420/dsh-ngplus";
const REWIND_NAME = "@xiaoyuyu6420/dsh-rewind";
const ARCHIVE_SCHEMA = 1;
const ARCHIVE_ID_RE = /^\d{8}-\d{6}-[a-z0-9]{4}$/;
const DEFAULT_MAX_ARCHIVES = 20;
const DEFAULT_MAX_CHECKPOINT_SESSIONS = 200;
const DEFAULT_MAX_CHECKPOINT_BYTES = 512 * 1024 * 1024;
// 0.3.0 M8：回退前文件 diff 预览的边界（只做预览，超限就退化/截断，不拖死请求）。
const PREVIEW_MAX_FILES = 200;
const PREVIEW_MAX_DIFF_ENTRIES = 20;
const PREVIEW_MAX_DIFF_BYTES = 256 * 1024;
const PREVIEW_MAX_DIFF_LINES = 800;
const PREVIEW_MAX_OUTPUT_LINES = 160;

const DEFAULT_IGNORE_NAMES = [
  ".git", ".dsh", "node_modules", ".pnpm-store", ".venv", "venv", "__pycache__",
  "dist", "build", ".next", ".nuxt", ".idea", ".vscode", ".mypy_cache",
  ".pytest_cache", ".DS_Store", "coverage", ".turbo", ".cache", "target"
];
const DEFAULT_IGNORE_PATTERNS = ["*.pyc", "*.pyo", "*.log", "*.tmp", "*.swp"];

function patternToRegExp(pattern) {
  if (!pattern.includes("*")) return null;
  const escaped = pattern.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${escaped}$`);
}

function parseGitignore(content) {
  const rules = [];
  for (let line of content.split(/\r?\n/)) {
    line = line.trim();
    if (line === "" || line.startsWith("#")) continue;
    let negate = false;
    if (line.startsWith("!")) { negate = true; line = line.slice(1).trim(); }
    if (line === "") continue;
    let dirOnly = false;
    if (line.endsWith("/")) { dirOnly = true; line = line.slice(0, -1); }
    const hasSlash = line.includes("/");
    let norm = line.startsWith("/") ? line.slice(1) : line;
    norm = norm.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    norm = norm.replace(/\*\*/g, "___DS___");
    norm = norm.replace(/\*/g, "[^/]*");
    norm = norm.replace(/\?/g, "[^/]");
    norm = norm.replace(/___DS___\//g, "(?:.*/)?");
    norm = norm.replace(/___DS___/g, ".*");
    const regexStr = hasSlash ? `^${norm}$` : `(?:^|/)${norm}$`;
    try {
      rules.push({ pattern: line, negate, dirOnly, regex: new RegExp(regexStr) });
    } catch {}
  }
  return rules;
}

function matchesGitignore(relPath, isDir, rules) {
  if (rules.length === 0) return false;
  const normalized = relPath.split(sep).join("/");
  let ignored = false;
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) continue;
    if (rule.regex.test(normalized)) ignored = !rule.negate;
  }
  return ignored;
}

function isIgnored(relPath, ignoreNames, ignorePatterns, isDir, gitignoreRules) {
  const segments = relPath.split(sep);
  const names = new Set(ignoreNames);
  const regexes = ignorePatterns.map(patternToRegExp).filter((r) => r !== null);
  for (const segment of segments) {
    if (names.has(segment)) return true;
    for (const re of regexes) if (re.test(segment)) return true;
  }
  if (gitignoreRules.length > 0 && matchesGitignore(relPath, isDir, gitignoreRules)) return true;
  return false;
}

function toRelative(root, absolute) {
  const rel = relative(root, absolute);
  // 统一用 `/`：Windows 的 `a\b.txt` 与 POSIX 的 `a/b.txt` 在检查点/清单/忽略规则里视为同一条路径。
  return rel === "" ? "." : normalizeRelPath(rel);
}

/** Whether `target` equals `root` or lies below it (both resolved absolute paths). */
function isSameOrInside(target, root) {
  return target === root || target.startsWith(root + sep);
}

/** Reject values that would escape (or collapse) a single storage path segment. */
function isSafeStorageSegment(value) {
  return typeof value === "string" && value !== "" && value !== "." && value !== ".."
    && !/[/\\\0]/.test(value) && !/^[A-Za-z]:/.test(value);
}

async function pathExists(path) {
  try { await stat(path); return true; } catch { return false; }
}

async function hashFile(path) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash);
  return hash.digest("hex");
}

async function writeAtomic(targetPath, data) {
  const tmpPath = `${targetPath}.${Date.now()}.${randomBytes(4).toString("hex")}.tmp`;
  await mkdir(dirname(targetPath), { recursive: true });
  try {
    await writeFile(tmpPath, data);
    await rename(tmpPath, targetPath);
  } catch (error) {
    // 写盘失败不留半截临时文件，避免 .tmp 残留在检查点 / 存档目录里累积。
    try { await rm(tmpPath, { force: true }); } catch {}
    throw error;
  }
}

/** 启动时清理上次进程崩溃 / 被 kill 残留在存储目录里的 *.tmp 半截临时文件。 */
async function sweepStaleTmp(root) {
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const abs = join(root, entry.name);
    if (entry.isDirectory()) { await sweepStaleTmp(abs); continue; }
    if (entry.isFile() && entry.name.endsWith(".tmp")) {
      try { await rm(abs, { force: true }); } catch {}
    }
  }
}

/** 启动时清扫所有会话检查点目录里无引用的孤儿 blob（只删超过 1 小时没人引用的）。 */
async function sweepOrphanBlobs(root, { minAgeMs = 3600_000, now = Date.now() } = {}) {
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch { return 0; }
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (entry.name === "archives" || entry.name === "recycle" || entry.name === "exports" || entry.name.startsWith(".") || !isSafeStorageSegment(entry.name)) continue;
    const dir = join(root, entry.name);
    const reader = new CheckpointStore(dir, dir, {});
    try {
      const result = await reader.collectGarbage({ minAgeMs, now });
      removed += result.removed;
    } catch {}
  }
  return removed;
}

async function walkWorkspace(root, options = {}, previousFiles) {
  const ignoreNames = options.ignoreNames ?? DEFAULT_IGNORE_NAMES;
  const ignorePatterns = options.ignorePatterns ?? DEFAULT_IGNORE_PATTERNS;
  const trackSizeCap = options.trackSizeCap ?? 5 * 1024 * 1024;
  const maxFiles = options.maxFiles ?? 1e5;
  const enableGitignore = options.enableGitignore ?? true;
  const logger = options.logger ?? {};
  // Absolute subtrees never snapshotted or restored, even when the workspace is
  // an ancestor of them (the caller skips such workspaces, this is a backstop).
  const excludeRoots = (options.excludeRoots ?? []).map((root) => resolve(root));
  const files = {};
  const rootAbs = resolve(root);
  let gitignoreRules = [];
  if (enableGitignore) {
    try { gitignoreRules = parseGitignore(await readFile(join(rootAbs, ".gitignore"), "utf8")); } catch {}
  }
  let count = 0;
  const walk = async (dir) => {
    if (count >= maxFiles) return;
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (count >= maxFiles) break;
      const absolute = join(dir, entry.name);
      if (excludeRoots.some((excluded) => isSameOrInside(absolute, excluded))) continue;
      const rel = toRelative(rootAbs, absolute);
      if (entry.isDirectory()) {
        if (!isIgnored(rel, ignoreNames, ignorePatterns, true, gitignoreRules)) await walk(absolute);
        continue;
      }
      if (entry.isSymbolicLink() || !entry.isFile()) continue;
      if (isIgnored(rel, ignoreNames, ignorePatterns, false, gitignoreRules)) continue;
      let info;
      try { info = await stat(absolute); } catch { continue; }
      count += 1;
      if (info.size > trackSizeCap) {
        files[rel] = { size: info.size, mtimeMs: info.mtimeMs };
        continue;
      }
      const prev = previousFiles?.[rel];
      if (prev !== undefined && prev.sha !== undefined && prev.size === info.size && Math.abs(prev.mtimeMs - info.mtimeMs) < 1) {
        files[rel] = { sha: prev.sha, size: info.size, mtimeMs: info.mtimeMs };
        continue;
      }
      try { files[rel] = { sha: await hashFile(absolute), size: info.size, mtimeMs: info.mtimeMs }; }
      catch { logger.warn?.(`[dsh-ngplus] hash failed: ${rel}`); }
    }
  };
  await walk(rootAbs);
  return files;
}

class CheckpointStore {
  constructor(dataDir, workspaceRoot, options = {}) {
    this.dir = dataDir;
    this.root = resolve(workspaceRoot);
    this.options = {
      ignoreNames: options.ignoreNames ?? DEFAULT_IGNORE_NAMES,
      ignorePatterns: options.ignorePatterns ?? DEFAULT_IGNORE_PATTERNS,
      trackSizeCap: options.trackSizeCap ?? 5 * 1024 * 1024,
      blobSizeCap: options.blobSizeCap ?? 1024 * 1024,
      maxFiles: options.maxFiles ?? 1e5,
      maxTotalBlobBytes: options.maxTotalBlobBytes ?? 500 * 1024 * 1024,
      enableGitignore: options.enableGitignore ?? true,
      excludeRoots: options.excludeRoots ?? [],
      logger: options.logger ?? {}
    };
    this.baselineLoaded = false;
    this.baseline = undefined;
    this.turnsLoaded = false;
    this.turns = new Map();
    this.totalBlobBytes = 0;
    this.blobBytesLoaded = false;
  }
  /** Seed the blob byte budget from what is already on disk (a fresh store instance — e.g. after session dispose — must not start from zero and overrun the cap). */
  async loadBlobBytes() {
    if (this.blobBytesLoaded) return;
    this.blobBytesLoaded = true;
    let total = 0;
    try {
      for (const name of await readdir(this.blobsDir())) {
        try { total += (await stat(this.blobPath(name))).size; } catch {}
      }
    } catch {}
    this.totalBlobBytes = total;
  }
  baselinePath() { return join(this.dir, "baseline.json"); }
  turnPath(turn) { return join(this.dir, `turn-${turn}.json`); }
  blobsDir() { return join(this.dir, "blobs"); }
  blobPath(sha) { return join(this.blobsDir(), sha); }
  async hasBlob(sha) { try { await stat(this.blobPath(sha)); return true; } catch { return false; } }
  async saveBlob(sha, sourcePath, size) {
    if (size > this.options.blobSizeCap) return false;
    await this.loadBlobBytes();
    if (this.totalBlobBytes + size > this.options.maxTotalBlobBytes) {
      this.options.logger.warn?.(`[dsh-ngplus] blob storage over limit (${this.options.maxTotalBlobBytes} bytes), skipped ${sha}`);
      return false;
    }
    if (await this.hasBlob(sha)) return true;
    try {
      const data = await readFile(sourcePath);
      await writeAtomic(this.blobPath(sha), data);
      this.totalBlobBytes += size;
      return true;
    } catch { return false; }
  }
  async getBlob(sha) {
    try { return await readFile(this.blobPath(sha)); } catch { return null; }
  }
  /**
   * 0.3.1 O1：回收没有检查点引用的孤儿 blob（崩溃残留 / 重写检查点后遗留）。
   * 只删 mtime 早于 minAgeMs 的文件，避免误删正在写入的 blob；只认 64 位 hex 文件名。
   */
  async collectGarbage({ minAgeMs = 3600_000, now = Date.now() } = {}) {
    // Destructive GC must not rely on loadBaseline/loadTurns, which deliberately
    // tolerate corrupt snapshots for UI. Unknown references mean keep all blobs.
    const referenced = new Set();
    let snapshotNames;
    try { snapshotNames=(await readdir(this.dir)).filter(n=>n==="baseline.json"||/^turn-\d+\.json$/.test(n)); }
    catch { return { removed:0, kept:0, incomplete:true }; }
    if (snapshotNames.length === 0) return { removed:0, kept:0, incomplete:true };
    try {
      for (const name of snapshotNames) {
        const cp=JSON.parse((await readArchiveFile(dshHome(),join(this.dir,name))).toString("utf8"));
        if (!cp || typeof cp.files !== "object" || cp.files === null || Array.isArray(cp.files)) throw new Error("invalid snapshot");
        for(const file of Object.values(cp.files)) {
          if (!file || typeof file !== "object" || (file.sha !== undefined && file.sha !== null && (typeof file.sha !== "string" || !/^[a-f0-9]{64}$/.test(file.sha)))) throw new Error("invalid reference");
          if (typeof file.sha === "string") referenced.add(file.sha);
        }
      }
    } catch { return { removed:0, kept:referenced.size, incomplete:true }; }
    let names;
    try { names = await readdir((await checkedPath(dshHome(),this.blobsDir(),"directory")).path); } catch { return { removed: 0, kept: referenced.size }; }
    let removed = 0;
    for (const name of names) {
      if (!/^[0-9a-f]{64}$/.test(name) || referenced.has(name)) continue;
      const abs = join(this.blobsDir(), name);
      try {
        const { info } = await checkedPath(dshHome(),abs);
        if (now - info.mtimeMs < minAgeMs) continue;
        await rm(abs, { force: true });
        removed += 1;
      } catch {}
    }
    if (removed > 0) this.blobBytesLoaded = false;
    return { removed, kept: referenced.size };
  }
  async loadBaseline() {
    if (this.baselineLoaded) return;
    this.baselineLoaded = true;
    try {
      this.baseline = JSON.parse(await readFile(this.baselinePath(), "utf8"));
      if (this.baseline !== null && typeof this.baseline === "object" && this.baseline.files !== undefined) {
        this.baseline.files = normalizeFileMap(this.baseline.files);
      }
    } catch { this.baseline = undefined; }
  }
  async loadTurns() {
    if (this.turnsLoaded) return;
    this.turnsLoaded = true;
    let names;
    try { names = await readdir(this.dir); } catch { return; }
    for (const n of names) {
      const m = /^turn-(\d+)\.json$/.exec(n);
      if (m === null) continue;
      try {
        const cp = JSON.parse(await readFile(join(this.dir, n), "utf8"));
        if (cp !== null && typeof cp === "object" && cp.files !== undefined) cp.files = normalizeFileMap(cp.files);
        if (Number.isInteger(cp?.turn)) this.turns.set(cp.turn, cp);
      } catch {}
    }
  }
  async ensureBaseline(now = Date.now()) {
    await this.loadBaseline();
    if (this.baseline !== undefined) return this.baseline;
    await mkdir(this.dir, { recursive: true });
    const files = await walkWorkspace(this.root, this.options);
    for (const [rel, file] of Object.entries(files)) {
      if (file.sha === undefined) continue;
      await this.saveBlob(file.sha, join(this.root, rel), file.size);
    }
    const baseline = { kind: "baseline", turn: 0, endSeq: -1, at: now, files };
    await writeAtomic(this.baselinePath(), JSON.stringify(baseline));
    this.baseline = baseline;
    return baseline;
  }
  async previousOf(turn) {
    if (turn <= 1) { await this.loadBaseline(); return this.baseline; }
    await this.loadTurns();
    let best;
    for (const cp of this.turns.values()) {
      if (cp.turn < turn && (best === undefined || cp.turn > best.turn)) best = cp;
    }
    return best;
  }
  async recordTurn(turn, endSeq, now = Date.now()) {
    await this.loadTurns();
    const existing = this.turns.get(turn);
    if (existing !== undefined && existing.endSeq === endSeq) return existing;
    await mkdir(this.dir, { recursive: true });
    const previous = await this.previousOf(turn);
    const files = await walkWorkspace(this.root, this.options, previous?.files);
    for (const [rel, file] of Object.entries(files)) {
      if (file.sha === undefined) continue;
      const before = previous?.files[rel];
      if (before !== undefined && before.sha === file.sha) continue;
      await this.saveBlob(file.sha, join(this.root, rel), file.size);
    }
    const checkpoint = { kind: "turn", turn, endSeq, at: now, files };
    await writeAtomic(this.turnPath(turn), JSON.stringify(checkpoint));
    this.turns.set(turn, checkpoint);
    return checkpoint;
  }
  async list() {
    await this.loadTurns();
    const rows = [];
    for (const cp of this.turns.values()) {
      const previous = await this.previousOf(cp.turn);
      let changed = 0;
      for (const [rel, file] of Object.entries(cp.files)) {
        const prev = previous?.files[rel];
        if (prev === undefined || prev.sha !== file.sha) changed += 1;
      }
      rows.push({ turn: cp.turn, endSeq: cp.endSeq, at: cp.at, changed });
    }
    rows.sort((a, b) => a.turn - b.turn);
    return rows;
  }
  async hasBaseline() { await this.loadBaseline(); return this.baseline !== undefined; }
  resolveTarget(events, atSeq, baseline) {
    if (baseline) return { checkpoint: this.baseline, boundary: undefined };
    if (atSeq === undefined) return { checkpoint: undefined, boundary: undefined };
    const boundaryEvent = events.find((e) => e.type === "turn/end" && e.seq >= atSeq);
    if (boundaryEvent === undefined || boundaryEvent.data?.turn === undefined) {
      return { checkpoint: this.baseline, boundary: undefined };
    }
    const turn = boundaryEvent.data.turn;
    let checkpoint = this.turns.get(turn);
    if (checkpoint === undefined) {
      for (let earlier = turn - 1; earlier >= 1 && checkpoint === undefined; earlier -= 1) checkpoint = this.turns.get(earlier);
      checkpoint ??= this.baseline;
    }
    return { checkpoint, boundary: { turn, endSeq: boundaryEvent.seq } };
  }
  async restore(events, options = {}) {
    await this.loadBaseline();
    await this.loadTurns();
    const target = this.resolveTarget(events, options.atSeq, options.baseline === true);
    if (target.checkpoint === undefined) {
      return { mode: "none", restored: [], deleted: [], skipped: [], dryRun: options.dryRun === true };
    }
    const checkpoint = target.checkpoint;
    const current = await walkWorkspace(this.root, this.options);
    const restored = [];
    const deleted = [];
    const skipped = [];
    const dryRun = options.dryRun === true;
    const absolute = (rel) => {
      const parts = relPathParts(rel);
      return parts === null ? null : resolve(this.root, ...parts);
    };
    const within = (rel) => {
      const abs = absolute(rel);
      if (abs === null) return false;
      if (this.options.excludeRoots.some((excluded) => isSameOrInside(abs, excluded))) return false;
      return isSameOrInside(abs, this.root);
    };
    for (const rel of Object.keys(current)) {
      if (checkpoint.files[rel] !== undefined) continue;
      if (!within(rel)) continue;
      if (dryRun) { deleted.push(rel); continue; }
      try { await rm(absolute(rel), { force: true }); deleted.push(rel); }
      catch { skipped.push({ path: rel, reason: "delete-failed" }); }
    }
    for (const [rel, file] of Object.entries(checkpoint.files)) {
      if (!within(rel)) continue;
      const present = current[rel];
      const same = present !== undefined && file.sha !== undefined && present.sha === file.sha;
      if (same) continue;
      if (file.sha === undefined) { skipped.push({ path: rel, reason: "too-large" }); continue; }
      const blob = await this.getBlob(file.sha);
      if (blob === null) { skipped.push({ path: rel, reason: "no-content" }); continue; }
      if (dryRun) { restored.push(rel); continue; }
      try { await writeAtomic(absolute(rel), blob); restored.push(rel); }
      catch { skipped.push({ path: rel, reason: "write-failed" }); }
    }
    return {
      mode: checkpoint.kind,
      ...(target.boundary === undefined ? {} : { boundary: target.boundary }),
      restored, deleted, skipped, dryRun
    };
  }
  /**
   * 回退前预览（0.3.0 M8）：不写盘，返回将改动/删除/跳过的文件清单，并给前若干条文本文件附行级 diff。
   * 语义与 restore(..., { dryRun: true }) 保持一致（同样的目标检查点、忽略规则、within 校验）。
   */
  async preview(events, options = {}) {
    await this.loadBaseline();
    await this.loadTurns();
    const target = this.resolveTarget(events, options.atSeq, options.baseline === true);
    const head = { dryRun: true, restorable: target.checkpoint !== undefined };
    if (target.checkpoint === undefined) {
      return { ...head, mode: "none", restored: 0, deleted: 0, skipped: 0, totalFiles: 0, truncated: false, files: [] };
    }
    const checkpoint = target.checkpoint;
    const current = await walkWorkspace(this.root, this.options);
    const within = (rel) => {
      const parts = relPathParts(rel);
      if (parts === null) return false;
      const abs = resolve(this.root, ...parts);
      if (this.options.excludeRoots.some((excluded) => isSameOrInside(abs, excluded))) return false;
      return isSameOrInside(abs, this.root);
    };
    const entries = [];
    let restored = 0;
    let deleted = 0;
    let skipped = 0;
    for (const rel of Object.keys(current)) {
      if (checkpoint.files[rel] !== undefined) continue;
      if (!within(rel)) continue;
      deleted += 1;
      entries.push({ path: rel, action: "delete", beforeBytes: current[rel]?.size ?? null, afterBytes: null });
    }
    for (const [rel, file] of Object.entries(checkpoint.files)) {
      if (!within(rel)) continue;
      const present = current[rel];
      const same = present !== undefined && file.sha !== undefined && present.sha === file.sha;
      if (same) continue;
      if (file.sha === undefined) {
        skipped += 1;
        entries.push({ path: rel, action: "skip", reason: "too-large", beforeBytes: present?.size ?? null, afterBytes: file.size ?? null });
        continue;
      }
      let blobExists = false;
      try { blobExists = await this.hasBlob(file.sha); } catch {}
      if (!blobExists) {
        skipped += 1;
        entries.push({ path: rel, action: "skip", reason: "no-content", beforeBytes: present?.size ?? null, afterBytes: null });
        continue;
      }
      restored += 1;
      entries.push({
        path: rel,
        action: present === undefined ? "add" : "modify",
        beforeBytes: present?.size ?? null,
        afterBytes: file.size ?? null,
        blobSha: file.sha
      });
    }
    const order = { modify: 0, add: 1, delete: 2, skip: 3 };
    entries.sort((a, b) => (order[a.action] - order[b.action]) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const totalFiles = entries.length;
    const listed = entries.slice(0, PREVIEW_MAX_FILES);
    let diffBudget = PREVIEW_MAX_DIFF_ENTRIES;
    for (const entry of listed) {
      delete entry.blobSha;
      if (entry.action === "skip") continue;
      if (diffBudget <= 0) continue;
      const beforeBytes = entry.beforeBytes;
      const afterBytes = entry.afterBytes;
      if ((beforeBytes !== null && beforeBytes > PREVIEW_MAX_DIFF_BYTES) || (afterBytes !== null && afterBytes > PREVIEW_MAX_DIFF_BYTES)) {
        entry.diff = { kind: "too-large" };
        continue;
      }
      diffBudget -= 1;
      let before = Buffer.alloc(0);
      let after = Buffer.alloc(0);
      try {
        if (entry.action !== "add") before = await readFile(resolve(this.root, entry.path));
        if (entry.action !== "delete") {
          const blob = await this.getBlob(checkpoint.files[entry.path].sha);
          if (blob === null) { entry.diff = { kind: "unavailable" }; continue; }
          after = blob;
        }
      } catch {
        entry.diff = { kind: "unavailable" };
        continue;
      }
      if (isProbablyBinary(before) || isProbablyBinary(after)) { entry.diff = { kind: "binary" }; continue; }
      const d = diffLines(before.toString("utf8"), after.toString("utf8"), {
        maxLines: PREVIEW_MAX_DIFF_LINES,
        maxOutputLines: PREVIEW_MAX_OUTPUT_LINES
      });
      entry.diff = {
        kind: "text",
        added: d.added,
        removed: d.removed,
        truncated: d.truncated,
        tooManyLines: d.tooManyLines,
        hunks: d.hunks
      };
    }
    return {
      ...head,
      mode: checkpoint.kind,
      ...(target.boundary === undefined ? {} : { boundary: target.boundary }),
      restored, deleted, skipped,
      totalFiles,
      truncated: totalFiles > listed.length,
      files: listed
    };
  }
}

// ---------------------------------------------------------------------------
// Archive module (0.2.0): local snapshots of sessions / settings / skills.
// Layout: <storageRoot>/archives/<id>/{manifest.json,files/...}
// ---------------------------------------------------------------------------

function archiveIdIsValid(id) {
  return typeof id === "string" && ARCHIVE_ID_RE.test(id);
}

/** Portable relative path only (no absolute paths, no traversal, no backslashes). */
function isSafeArchiveEntryPath(rel) { return safeArchivePath(rel); }

function makeArchiveId(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `${stamp}-${randomBytes(2).toString("hex")}`;
}

/** List regular files under `rootAbs` as archive-relative `prefix/...` entries. Symlinks and session.lock are skipped. */
async function collectArchiveSources(home, rootAbs, prefix) {
  const out = [];
  const walk = async (dir, relDir, initial = false) => {
    let checked;
    try { checked = await checkedPath(home, dir, "directory"); }
    catch (error) {
      // A missing category is normal. A linked category is not an empty backup.
      if (initial && error?.code === "ENOENT") return;
      throw error;
    }
    const entries = await readdir(checked.path, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink() || excludedArchiveName(entry.name)) continue;
      const abs = join(dir, entry.name);
      const rel = relDir === "" ? entry.name : `${relDir}/${entry.name}`;
      if (entry.isDirectory()) { await walk(abs, rel); continue; }
      if (!entry.isFile()) continue;
      const { info } = await checkedPath(home, abs);
      out.push({ path: `${prefix}/${rel}`, abs, size: info.size, mtimeMs: info.mtimeMs });
    }
  };
  await walk(rootAbs, "", true);
  return out;
}

/**
 * 0.3/0.4 真机上活动配置不在 home 根目录的 legacy settings.yaml/json，而在
 * `profiles/<name>/cordis.patch.yml`（用户 patch 层）与 `profiles/<name>/package.json`
 *（bundle 列表与依赖钉版）。这里只按白名单收这两份配置文件；node_modules、备份档、
 * 状态目录与凭据类文件一律不收。
 */
const PROFILE_CONFIG_FILES = new Set(["cordis.patch.yml", "package.json"]);
const PROFILE_SKIP_DIRS = new Set(["node_modules", ".plugin-manager", ".dsh-market", ".dsh-module-fallback"]);

async function collectProfileSettings(home) {
  const out = [];
  const profilesRoot = join(home, "profiles");
  let profiles;
  try { profiles = await readdir((await checkedPath(home, profilesRoot, "directory")).path, { withFileTypes: true }); } catch (error) { if (error?.code === "ENOENT") return out; throw error; }
  for (const profile of profiles) {
    if (!profile.isDirectory() || profile.isSymbolicLink()) continue;
    if (!isSafeStorageSegment(profile.name) || PROFILE_SKIP_DIRS.has(profile.name)) continue;
    const profileDir = join(profilesRoot, profile.name);
    let files;
    files = await readdir((await checkedPath(home, profileDir, "directory")).path, { withFileTypes: true });
    for (const file of files) {
      if (!file.isFile() || file.isSymbolicLink()) continue;
      if (!PROFILE_CONFIG_FILES.has(file.name)) continue;
      if (/credentials|secret|token/i.test(file.name)) continue;
      const abs = join(profileDir, file.name);
      let info;
      info = (await checkedPath(home, abs)).info;
      out.push({
        path: `settings/profiles/${profile.name}/${file.name}`,
        abs,
        size: info.size,
        mtimeMs: info.mtimeMs
      });
    }
  }
  return out;
}

function archiveSessionsOf(manifest) {
  const rows = new Map();
  for (const entry of manifest.entries) {
    const match = /^sessions\/([^/]+)\/([^/]+)\/(.+)$/.exec(entry.path);
    if (match === null) continue;
    const key = `${match[1]}/${match[2]}`;
    const row = rows.get(key) ?? { workspace: match[1], sessionId: match[2], files: 0, bytes: 0, mtimeMs: 0 };
    row.files += 1;
    row.bytes += entry.size;
    row.mtimeMs = Math.max(row.mtimeMs, entry.mtimeMs ?? 0);
    rows.set(key, row);
  }
  return [...rows.values()];
}

function archiveSummary(manifest) {
  const sessions = archiveSessionsOf(manifest);
  let bytes = 0;
  let settings = 0;
  let skills = 0;
  for (const entry of manifest.entries) {
    bytes += entry.size;
    if (entry.path.startsWith("settings/")) settings += 1;
    else if (entry.path.startsWith("skills/")) skills += 1;
  }
  return {
    id: manifest.id,
    label: manifest.label ?? "",
    createdAt: manifest.createdAt,
    sessions: sessions.length,
    settings,
    skills,
    files: manifest.entries.length,
    bytes,
    manifestDamaged: (manifest.invalidEntries?.length ?? 0) > 0,
    invalidEntries: manifest.invalidEntries?.length ?? 0
  };
}

async function readManifest(id) {
  if (!archiveIdIsValid(id)) throw new BadRequestError("无效的存档编号");
  let manifest;
  try { manifest = JSON.parse((await readArchiveFile(dshHome(), join(archiveDirOf(id), "manifest.json"))).toString("utf8")); } catch { throw new BadRequestError("找不到这条存档"); }
  if (manifest === null || typeof manifest !== "object" || manifest.schema !== ARCHIVE_SCHEMA || manifest.id !== id || !Array.isArray(manifest.entries)) {
    throw new BadRequestError("存档清单损坏或版本不认识");
  }
  // 保留损坏标记；不能把无法解析的记录扔掉后宣布整个存档校验成功。
  const { valid, issues } = inspectArchiveEntries(manifest.entries);
  manifest.entries = valid;
  manifest.invalidEntries = issues;
  return manifest;
}

function archiveDirOf(id) { return join(archivesRoot(), id); }
function archivesRoot() { return join(storageRoot(), "archives"); }

async function listArchiveManifests() {
  let dirs;
  try { dirs = await readdir(archivesRoot(), { withFileTypes: true }); } catch { return []; }
  const out = [];
  for (const d of dirs) {
    if (!d.isDirectory() || !archiveIdIsValid(d.name)) continue;
    try { out.push(await readManifest(d.name)); } catch {}
  }
  out.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  return out;
}

// 0.3.1 O4：存档写操作串行化（同一进程内 create/delete 不交错），避免保留份数剪枝互相误删较新的存档。
let archiveWriteChain = Promise.resolve();
let branchAdoptChain = Promise.resolve();
function runBranchAdopt(task) {
  const next = branchAdoptChain.then(task, task);
  branchAdoptChain = next.catch(() => void 0);
  return next;
}
function runArchiveWrite(task) {
  const next = archiveWriteChain.then(task, task);
  archiveWriteChain = next.catch(() => void 0);
  return next;
}

/** Copy sessions, settings and skills into a fresh archive directory; prune archives beyond the retention cap. */
async function createArchive(label, maxArchives) {
  return await runArchiveWrite(() => createArchiveInner(label, maxArchives));
}

async function createArchiveInner(label, maxArchives) {
  const home = dshHome();
  const sources = [];
  sources.push(...await collectArchiveSources(home, join(home, "sessions"), "sessions"));
  for (const fileName of ["settings.yaml", "settings.json"]) {
    try {
      const abs = join(home, fileName);
      const { info } = await checkedPath(home, abs);
      sources.push({ path: `settings/${fileName}`, abs, size: info.size, mtimeMs: info.mtimeMs });
    } catch (error) { if (error?.code !== "ENOENT" && !/符号链接|类型不正确/.test(error?.message)) throw error; }
  }
  sources.push(...await collectProfileSettings(home));
  sources.push(...await collectArchiveSources(home, join(home, "skills"), "skills"));

  await ensureArchiveDirectory(home, archivesRoot());
  let id = makeArchiveId();
  for (let attempt = 0; attempt < 20 && await pathExists(archiveDirOf(id)); attempt += 1) id = makeArchiveId();
  if (await pathExists(archiveDirOf(id))) throw new Error("无法分配存档编号");
  const filesDir = join(archiveDirOf(id), "files");
  await mkdir(archiveDirOf(id), { mode: 0o700 });
  await mkdir(filesDir, { mode: 0o700 });
  const entries = [];
  try {
    for (const source of sources) {
      const dest = join(filesDir, ...source.path.split("/"));
      await mkdir(dirname(dest), { recursive: true });
      await copyArchiveFile(home, source.abs, dest);
      const info = await stat(dest);
      entries.push({ path: source.path, size: info.size, sha256: await hashFile(dest), mtimeMs: source.mtimeMs });
    }
    const manifest = {
      schema: ARCHIVE_SCHEMA,
      id,
      label: typeof label === "string" && label.trim() !== "" ? label.trim().slice(0, 60) : "手动备份",
      createdAt: Date.now(),
      entries
    };
    await writeAtomic(join(archiveDirOf(id), "manifest.json"), JSON.stringify(manifest));
    const pruned = [];
    const all = (await listArchiveManifests()).filter((item) => (item.invalidEntries?.length ?? 0) === 0);
    for (const old of all.slice(Math.max(1, maxArchives))) {
      try { await rm(archiveDirOf(old.id), { recursive: true, force: true }); pruned.push(old.id); } catch {}
    }
    return { ...archiveSummary(manifest), pruned };
  } catch (error) {
    // 半成品存档不留在列表里
    try { await rm(archiveDirOf(id), { recursive: true, force: true }); } catch {}
    throw error;
  }
}

/** 校验单个存档（只读；不经过写操作串行链，避免校验阻塞备份 / 删除）。 */
async function verifyOneArchive(id) {
  if (!archiveIdIsValid(id)) throw new BadRequestError("无效的存档编号");
  const dir = archiveDirOf(id);
  if (!(await pathExists(dir))) throw new BadRequestError("找不到这条存档");
  return await verifyArchiveDirectory(dshHome(), id, dir);
}

/** 校验 archives 下全部合法存档目录（按名字排序）；单个损坏不让整个 API 失败。 */
async function verifyAllArchives() {
  const root = archivesRoot();
  let dirs;
  try { dirs = await readdir(root, { withFileTypes: true }); } catch { dirs = []; }
  const names = dirs
    .filter((d) => d.isDirectory() && archiveIdIsValid(d.name))
    .map((d) => d.name)
    .sort();
  const truncated = names.length > VERIFY_LIMITS.maxArchives;
  const archives = [];
  for (const id of names.slice(0, VERIFY_LIMITS.maxArchives)) {
    archives.push(await verifyArchiveDirectory(dshHome(), id, archiveDirOf(id)));
  }
  return { archives, ok: archives.every((a) => a.ok), truncated };
}

async function detailArchive(id) {
  const manifest = await readManifest(id);
  return {
    ...archiveSummary(manifest),
    sessions: archiveSessionsOf(manifest).sort((a, b) => (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0)),
    settings: manifest.entries.filter((e) => e.path.startsWith("settings/")).map((e) => e.path.slice("settings/".length)),
    skills: manifest.entries.filter((e) => e.path.startsWith("skills/")).map((e) => e.path.slice("skills/".length))
  };
}

/** Put one archived session back under <DSH_HOME>/sessions/<workspace>/<sessionId>/. Never overwrites an existing session. */
async function restoreArchiveSession(id, workspace, sessionId) {
  if (!isSafeStorageSegment(workspace) || !isSafeStorageSegment(sessionId)) throw new BadRequestError("无效的工作区或会话编号");
  const manifest = await readManifest(id);
  if (manifest.invalidEntries.length > 0) throw new BadRequestError("存档清单损坏，无法保证会话完整；未执行找回");
  const prefix = `sessions/${workspace}/${sessionId}/`;
  const entries = manifest.entries.filter((e) => e.path.startsWith(prefix));
  if (entries.length === 0) throw new BadRequestError("存档里没有这条会话");
  const targetRoot = join(dshHome(), "sessions", workspace, sessionId);
  if (await lstat(targetRoot).then(() => true, (e) => { if (e?.code === "ENOENT") return false; throw e; })) throw new BadRequestError("目标会话已存在，二周目不会覆盖已有会话");
  // 0.3.1 O6：先写同目录临时目录，全部文件校验写完后一次 rename 到目标；失败只清临时目录。
  const parentDir = dirname(targetRoot);
  await ensureArchiveDirectory(dshHome(), parentDir);
  const staging = join(parentDir, `.${sessionId}.ngplus-restore-${randomBytes(4).toString("hex")}`);
  await mkdir(staging, {mode:0o700});
  let restored = 0;
  let bytes = 0;
  try {
    for (const entry of entries) {
      const rest = entry.path.slice(prefix.length);
      if (rest === "" || !isSafeArchiveEntryPath(rest) || rest === "session.lock") continue;
      const src = join(archiveDirOf(id), "files", ...entry.path.split("/"));
      const buffer = await readArchiveFile(dshHome(), src);
      const sha = createHash("sha256").update(buffer).digest("hex");
      if (buffer.length !== entry.size || sha !== entry.sha256) throw new BadRequestError(`归档文件校验失败，已中止：${entry.path}`);
      const dest = join(staging, ...rest.split("/"));
      await mkdir(dirname(dest), { recursive: true });
      await writeAtomic(dest, buffer);
      restored += 1;
      bytes += buffer.length;
    }
    if (await lstat(targetRoot).then(() => true, (e) => { if (e?.code === "ENOENT") return false; throw e; })) throw new BadRequestError("目标会话已存在，二周目不会覆盖已有会话");
    await rename(staging, targetRoot);
  } catch (error) {
    try { await rm(staging, { recursive: true, force: true }); } catch {}
    throw error;
  }
  return { ok: true, id, workspace, sessionId, restored, bytes };
}

/** Isolated drill: extract the whole archive to a temp dir, re-hash every file, then remove the temp dir. */
async function drillArchive(id) {
  const manifest = await readManifest(id);
  const work = await mkdtemp(join(tmpdir(), "dsh-ngplus-drill-"));
  const mismatched = [...manifest.invalidEntries];
  let verified = 0;
  let bytes = 0;
  try {
    for (const entry of manifest.entries) {
      if (!isSafeArchiveEntryPath(entry.path)) { mismatched.push(entry.path); continue; }
      const src = join(archiveDirOf(id), "files", ...entry.path.split("/"));
      const dest = join(work, ...entry.path.split("/"));
      try {
        await mkdir(dirname(dest), { recursive: true });
        await copyArchiveFile(dshHome(), src, dest);
      } catch { mismatched.push(entry.path); continue; }
      let info;
      try { info = await stat(dest); } catch { mismatched.push(entry.path); continue; }
      let sha;
      try { sha = await hashFile(dest); } catch { mismatched.push(entry.path); continue; }
      if (info.size !== entry.size || sha !== entry.sha256) { mismatched.push(entry.path); continue; }
      verified += 1;
      bytes += info.size;
    }
  } finally {
    try { await rm(work, { recursive: true, force: true }); } catch {}
  }
  return { ok: mismatched.length === 0, id, files: manifest.entries.length + manifest.invalidEntries.length, verified, bytes, sessions: archiveSessionsOf(manifest).length, mismatched };
}

async function deleteArchive(id) {
  return await runArchiveWrite(async () => {
    await readManifest(id);
    await rm(archiveDirOf(id), { recursive: true, force: true });
    return { ok: true, id };
  });
}

// ---- 0.3.0 导出 / 导入（ZIP，只收二周目自有数据） ----
// 包内容：ngplus-export.json（清单，逐文件 sha256）、config.json、lineage.json（若存在）、
// archives/**、各会话检查点目录 <sessionId>/**。不含宿主会话日志，也不含导出目录自身。
const EXPORT_SCHEMA = 1;
const EXPORT_KIND = "ngplus-export";
const EXPORT_MANIFEST = "ngplus-export.json";
// 导入请求体上限。NGPLUS_TRANSFER_CAP 仅为离线测试钩子（缩小上限便于单测 413 路径），
// 正常安装不设置；对外语义不变。
const MAX_TRANSFER_BYTES = (() => {
  const override = Number(process.env.NGPLUS_TRANSFER_CAP);
  return Number.isFinite(override) && override > 0 ? Math.floor(override) : 256 * 1024 * 1024;
})();
const EXPORT_ROOT_FILES = ["config.json", "lineage.json"];
const EXPORT_RESERVED = new Set(["archives", "exports"]);

function exportEntryAllowed(rel) {
  if (!isSafeZipEntryName(rel)) return false;
  const parts = rel.split("/");
  if (parts.length === 1) return EXPORT_ROOT_FILES.includes(rel);
  if (parts[0] === "archives") return parts.length >= 3 && archiveIdIsValid(parts[1]);
  if (EXPORT_RESERVED.has(parts[0]) || parts[0].startsWith(".")) return false;
  return isSafeStorageSegment(parts[0]);
}

/** 收集二周目自有数据文件（相对存储根路径）。符号链接与 *.tmp 跳过。 */
async function collectStorageFiles() {
  const root = storageRoot();
  const files = [];
  let total = 0;
  const addFile = async (abs, rel) => {
    if (rel.startsWith("archives/") && rel.split("/").some(p => p.toLowerCase().startsWith(".credentials"))) {
      throw new BadRequestError("旧存档包含凭据类文件，已阻止导出；请检查旧存档并重新创建备份");
    }
    let info;
    try { info = (await checkedPath(dshHome(), abs)).info; } catch (error) {
      // 并发删除 / 改名：文件在扫描间隙消失，跳过而不是把导出打成 500。
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return;
      throw error;
    }
    if (!info.isFile()) return;
    if (info.size > MAX_TRANSFER_BYTES) throw new BadRequestError(`单文件过大，无法写入导出包：${rel}`);
    if (total + info.size > MAX_TRANSFER_BYTES) {
      throw new BadRequestError(`二周目数据超过导出上限（${Math.floor(MAX_TRANSFER_BYTES / 1048576)} MiB），请先清理旧存档或检查点`);
    }
    total += info.size;
    files.push({ rel, abs, size: info.size, mtimeMs: info.mtimeMs });
  };
  for (const name of EXPORT_ROOT_FILES) {
    const abs = join(root, name);
    await addFile(abs, name);
  }
  const walk = async (dir, relBase) => {
    let entries;
    try { entries = await readdir((await checkedPath(dshHome(), dir, "directory")).path, { withFileTypes: true }); } catch (error) { if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return; throw error; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const rel = `${relBase}/${entry.name}`;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) await walk(abs, rel);
      else if (entry.isFile() && !entry.name.endsWith(".tmp")) await addFile(abs, rel);
    }
  };
  await walk(archivesRoot(), "archives");
  let top;
  try { top = await readdir((await checkedPath(dshHome(), root, "directory")).path, { withFileTypes: true }); } catch (error) { if (error?.code === "ENOENT" || error?.code === "ENOTDIR") top = []; else throw error; }
  for (const entry of top) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (EXPORT_RESERVED.has(entry.name) || entry.name.startsWith(".") || !isSafeStorageSegment(entry.name)) continue;
    await walk(join(root, entry.name), entry.name);
  }
  return files;
}

async function buildExportZip() {
  const files = await collectStorageFiles();
  const entries = [];
  const manifestEntries = [];
  for (const file of files) {
    let data;
    try { data = await readArchiveFile(dshHome(), file.abs); } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") continue; // 扫描间隙被删/改名，跳过
      throw error;
    }
    if (!exportEntryAllowed(file.rel)) continue;
    entries.push({ name: file.rel, data, mtimeMs: file.mtimeMs });
    manifestEntries.push({ path: file.rel, size: data.length, sha256: createHash("sha256").update(data).digest("hex") });
  }
  const manifest = { schema: EXPORT_SCHEMA, kind: EXPORT_KIND, plugin: SELF_NAME, createdAt: Date.now(), entries: manifestEntries };
  entries.push({ name: EXPORT_MANIFEST, data: Buffer.from(JSON.stringify(manifest)), mtimeMs: manifest.createdAt });
  let buffer;
  try { buffer = buildZip(entries); } catch (error) {
    if (error instanceof ZipError) throw new BadRequestError(error.message);
    throw error;
  }
  return { buffer, manifest, files: manifestEntries.length, bytes: manifestEntries.reduce((sum, e) => sum + e.size, 0) };
}

/**
 * 校验并导入导出包。不覆盖已有文件（同名跳过）；清单/哈希/CRC 任一不符整包拒绝，不落任何字节；
 * 写盘中途失败会把本次已写入的文件清掉。lineage.json 例外：已有映射时按 child 去重合并，不丢现有边。
 */
async function importExportZip(buffer, { dryRun }) {
  let map;
  try { map = readZip(buffer); } catch (error) {
    if (error instanceof ZipError) throw new BadRequestError(error.message);
    throw error;
  }
  const manifestEntry = map.get(EXPORT_MANIFEST);
  if (manifestEntry === undefined) throw new BadRequestError(`不是二周目的导出包（缺少 ${EXPORT_MANIFEST}）`);
  let manifest;
  try { manifest = JSON.parse(manifestEntry.data.toString("utf8")); } catch { throw new BadRequestError("导出清单不是合法 JSON"); }
  if (manifest === null || typeof manifest !== "object" || manifest.schema !== EXPORT_SCHEMA || manifest.kind !== EXPORT_KIND || !Array.isArray(manifest.entries)) {
    throw new BadRequestError("导出清单版本不认识或已损坏");
  }
  const listed = new Set();
  const paths = [];
  let bytes = 0;
  for (const entry of manifest.entries) {
    if (entry === null || typeof entry !== "object" || typeof entry.path !== "string" || typeof entry.sha256 !== "string" || typeof entry.size !== "number") {
      throw new BadRequestError("导出清单条目不完整");
    }
    if (!exportEntryAllowed(entry.path)) throw new BadRequestError(`导出包里有不允许的路径：${entry.path.slice(0, 80)}`);
    if (listed.has(entry.path)) throw new BadRequestError(`导出清单条目重复：${entry.path}`);
    const zipped = map.get(entry.path);
    if (zipped === undefined) throw new BadRequestError(`导出包缺少清单里的文件：${entry.path}`);
    if (zipped.size !== entry.size) throw new BadRequestError(`文件大小与清单不符：${entry.path}`);
    if (createHash("sha256").update(zipped.data).digest("hex") !== entry.sha256) throw new BadRequestError(`文件校验和不符：${entry.path}`);
    listed.add(entry.path);
    paths.push(entry.path);
    bytes += zipped.size;
  }
  for (const name of map.keys()) {
    if (name !== EXPORT_MANIFEST && !listed.has(name)) throw new BadRequestError(`导出包里有清单之外的文件：${name.slice(0, 80)}`);
  }
  const root = storageRoot();
  const plan = [];
  const skippedPaths = [];
  const archiveIds = new Set();
  const sessionIds = new Set();
  let lineageMerge = null;
  for (const rel of paths) {
    const parts = rel.split("/");
    if (parts[0] === "archives") archiveIds.add(parts[1]);
    else if (parts.length > 1) sessionIds.add(parts[0]);
    const abs = join(root, ...parts);
    if (!isSameOrInside(abs, root)) throw new BadRequestError(`导出包路径越界：${rel}`);
    if (await pathExists(abs)) {
      if (rel === "lineage.json") { lineageMerge = await mergeLineageData(abs, map.get(rel).data); continue; }
      skippedPaths.push(rel);
      continue;
    }
    plan.push({ rel, abs, data: map.get(rel).data });
  }
  const summary = {
    dryRun,
    files: paths.length,
    bytes,
    willWrite: plan.length + (lineageMerge !== null && lineageMerge.data !== null ? 1 : 0),
    skipped: skippedPaths.length,
    skippedPaths: skippedPaths.slice(0, 50),
    archives: [...archiveIds].sort(),
    sessions: [...sessionIds].sort(),
    lineageNewEdges: lineageMerge === null ? 0 : lineageMerge.added
  };
  if (dryRun) return summary;
  const created = [];
  try {
    for (const item of plan) {
      await writeAtomic(item.abs, item.data);
      created.push(item.abs);
    }
    if (lineageMerge !== null && lineageMerge.data !== null) {
      await writeAtomic(join(root, "lineage.json"), lineageMerge.data);
      created.push(join(root, "lineage.json"));
    }
  } catch (error) {
    for (const abs of created.reverse()) { try { await rm(abs, { force: true }); } catch {} }
    throw error;
  }
  return { ...summary, imported: created.length };
}

/** 已有 lineage.json 时按 child 去重合并：现有边保留，只补导入包里新的边。 */
async function mergeLineageData(existingAbs, incomingBuf) {
  const parse = (buf) => {
    try {
      const value = JSON.parse(buf.toString("utf8"));
      return value !== null && typeof value === "object" && value.schema === 1 && Array.isArray(value.edges) ? value : null;
    } catch { return null; }
  };
  const incoming = parse(incomingBuf);
  if (incoming === null) throw new BadRequestError("导出包里的 lineage.json 已损坏");
  let current = null;
  try { current = parse(await readFile(existingAbs)); } catch {}
  const seen = new Set(current === null ? [] : current.edges.map((e) => e?.child).filter((v) => typeof v === "string"));
  const merged = current === null ? [] : [...current.edges];
  let added = 0;
  for (const edge of incoming.edges) {
    if (edge === null || typeof edge !== "object" || typeof edge.child !== "string" || typeof edge.parent !== "string") continue;
    if (seen.has(edge.child)) continue;
    seen.add(edge.child);
    merged.push(edge);
    added += 1;
  }
  if (current !== null && added === 0) return { data: null, added: 0 };
  return { data: Buffer.from(JSON.stringify({ ...(current ?? {}), schema: 1, edges: merged })), added };
}

async function readRawBody(req, limit) {
  // 先看 Content-Length：声明超限直接拒，不把Body读进内存。
  const declared = Number(req.headers?.["content-length"]);
  if (Number.isFinite(declared) && declared > limit) {
    try { req.destroy?.(); } catch {}
    throw new PayloadTooLargeError(`请求体超过上限（${Math.floor(limit / 1048576)} MiB）`);
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.from(chunk);
    total += buf.length;
    if (total > limit) {
      // 超限即停止读取并销毁连接，避免把超限 Body 继续读入内存。
      try { req.destroy?.(); } catch {}
      throw new PayloadTooLargeError(`请求体超过上限（${Math.floor(limit / 1048576)} MiB）`);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

// ---- 0.3.0 M4 分叉映射（lineage.json） ----
// 宿主不为普通 fork 会话持久化父子关系（子会话头只有 meta + isSeeded），
// 所以「二周目」自己记边：child → (parent, atSeq, summary)。存 storages/dsh-ngplus/lineage.json，
// schema 与导出/导入（mergeLineageData）共用：{ schema: 1, edges: [{ child, parent, atSeq, summary, createdAt }] }。
const LINEAGE_SCHEMA = 1;
const MAX_LINEAGE_EDGES_DEFAULT = 2000;
// 0.3.0 M6：归档治理 / 回收站（被删会话的日志文件由插件先收进自有 storages/dsh-ngplus/recycle，默认留 30 天）。
const RECYCLE_SCHEMA = 1;
const DEFAULT_RECYCLE_DAYS = 30;
const GOVERNANCE_MAX_ITEMS = 200;
const RECYCLE_ID_RE = /^rec-[0-9a-z]{1,16}-[0-9a-f]{6,16}$/;
const MAX_LINEAGE_SUMMARY = 80;

function lineageFile() { return join(storageRoot(), "lineage.json"); }

function cleanLineageSummary(value) {
  if (typeof value !== "string") return "";
  const flat = value.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
  return flat.length > MAX_LINEAGE_SUMMARY ? `${flat.slice(0, MAX_LINEAGE_SUMMARY - 1)}…` : flat;
}

function normalizeLineageEdge(raw) {
  if (raw === null || typeof raw !== "object") return null;
  if (typeof raw.child !== "string" || typeof raw.parent !== "string") return null;
  if (!isSafeStorageSegment(raw.child) || !isSafeStorageSegment(raw.parent)) return null;
  if (raw.child === raw.parent) return null;
  return {
    child: raw.child,
    parent: raw.parent,
    atSeq: Number.isInteger(raw.atSeq) && raw.atSeq >= 0 ? raw.atSeq : null,
    summary: cleanLineageSummary(raw.summary ?? ""),
    createdAt: Number.isFinite(raw.createdAt) && raw.createdAt > 0 ? Math.trunc(raw.createdAt) : Date.now()
  };
}

/** 容错解析：坏文件/坏条目当作没有，不抛；同一 child 只保留第一条。 */
function parseLineage(raw) {
  try {
    const value = JSON.parse(raw);
    if (value === null || typeof value !== "object" || value.schema !== LINEAGE_SCHEMA || !Array.isArray(value.edges)) {
      return { schema: LINEAGE_SCHEMA, edges: [] };
    }
    const seen = new Set();
    const edges = [];
    for (const item of value.edges) {
      const edge = normalizeLineageEdge(item);
      if (edge === null || seen.has(edge.child)) continue;
      seen.add(edge.child);
      edges.push(edge);
    }
    return { schema: LINEAGE_SCHEMA, edges };
  } catch { return { schema: LINEAGE_SCHEMA, edges: [] }; }
}

// ---- 0.3.0 M6：归档治理 / 回收站辅助 ----
function recycleRoot() { return join(storageRoot(), "recycle"); }
function recycleDaysOf(cfg) { return Number.isInteger(cfg?.recycleDays) && cfg.recycleDays > 0 ? cfg.recycleDays : DEFAULT_RECYCLE_DAYS; }
function sessionsRoot() { return join(dshHome(), "sessions"); }
async function readRecycleMeta(dir) {
  try {
    const meta = JSON.parse(await readFile(join(dir, "meta.json"), "utf8"));
    return meta !== null && typeof meta === "object" && !Array.isArray(meta) ? meta : null;
  } catch { return null; }
}

async function readLineage() {
  try { return parseLineage(await readFile(lineageFile(), "utf8")); } catch { return { schema: LINEAGE_SCHEMA, edges: [] }; }
}

async function dirBytes(dir) {
  let total = 0;
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const entry of entries) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) total += await dirBytes(abs);
    else if (entry.isFile()) { try { total += (await stat(abs)).size; } catch {} }
  }
  return total;
}

/**
 * Only yield to Rewind in the current running profile. Prefer the host
 * inventory over installed dependencies: a disabled bundle can remain installed.
 */
async function coinstallInfo(ctx) {
  const profilesDir = join(dshHome(), "profiles");
  // Newer hosts expose the running profile. Do not disable NG+ because a
  // separate, inactive profile has Rewind installed.
  const active = ctx.get("profileContext");
  const activeDir = typeof active?.dir === "string" ? resolve(active.dir) : undefined;
  const activeName = typeof active?.name === "string" ? active.name : undefined;
  // Read the official runtime inventory after boot, not during plugin apply().
  // An enabled entry is conservatively treated as competing even if still loading.
  const inventory = ctx.get("pluginInventory");
  if (typeof inventory?.list === "function") {
    const snapshot = await inventory.list();
    const entries = snapshot?.entries;
    if (Array.isArray(entries) && entries.some((entry) => entry.moduleName === SELF_NAME && entry.enabled === true)) {
      const rewind = entries.some((entry) => entry.moduleName === REWIND_NAME && entry.enabled !== false);
      return rewind ? { rewind: true, ...(activeName ? { profile: activeName } : {}) } : { rewind: false };
    }
  }
  // Bundle selection is more reliable than dependencies for hosts without inventory.
  if (Array.isArray(active?.startedBundles) && !active.startedBundles.includes(REWIND_NAME)) return { rewind: false };
  let profiles;
  if (activeDir && activeName && isSafeStorageSegment(activeName)) {
    profiles = [{ name: activeName, dir: activeDir }];
  } else {
    // Older hosts without profileContext: conservative installed-bundle check.
    try {
      profiles = (await readdir(profilesDir, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => ({ name: entry.name, dir: join(profilesDir, entry.name) }));
    } catch { return { rewind: false }; }
  }
  for (const profile of profiles) {
    let pkg;
    try { pkg = JSON.parse(await readFile(join(profile.dir, "package.json"), "utf8")); } catch { continue; }
    const bundles = Array.isArray(pkg?.dsh?.profile?.bundles) ? pkg.dsh.profile.bundles : [];
    const deps = pkg?.dependencies !== null && typeof pkg?.dependencies === "object" ? pkg.dependencies : {};
    const has = (name) => bundles.includes(name) || Object.hasOwn(deps, name);
    if (has(REWIND_NAME) && has(SELF_NAME)) return { rewind: true, profile: profile.name };
  }
  return { rewind: false };
}


function dshHome() {
  const env = process.env.DSH_HOME;
  if (env !== undefined && env.trim() !== "") return resolve(env);
  return join(homedir(), ".dsh");
}
function storageRoot() { return join(dshHome(), "storages", "dsh-ngplus"); }

/** 配置数值白名单：finite 非负；positive 时还要求正整数。NaN / Infinity / 负数 / 字符串回退默认。 */
function pickConfigNumber(parsed, key, positive = false) {
  const v = parsed[key];
  const ok = positive
    ? typeof v === "number" && Number.isInteger(v) && v > 0
    : typeof v === "number" && Number.isFinite(v) && v >= 0;
  return ok ? { [key]: v } : {};
}

// 0.3.0 M2：定时备份的纯决策函数（便于单测；不碰磁盘、不碰定时器）。
const DEFAULT_AUTO_BACKUP_HOURS = 24;
function autoBackupIntervalMs(cfg) {
  const hours = typeof cfg?.autoBackupIntervalHours === "number" && Number.isFinite(cfg.autoBackupIntervalHours) && cfg.autoBackupIntervalHours > 0
    ? cfg.autoBackupIntervalHours
    : DEFAULT_AUTO_BACKUP_HOURS;
  return Math.max(60_000, Math.round(hours * 60 * 60 * 1000));
}
/** 锚点为空 → 视为首次到期（立刻跑一次）；未到期 → 只算剩余等待；错过任意多个周期都只补跑一次，下一次从「现在」起算。 */
function planBackupTick(anchor, now, intervalMs) {
  const failures = Number.isInteger(anchor?.failures) && anchor.failures > 0 ? anchor.failures : 0;
  const nextAt = typeof anchor?.nextAt === "number" && Number.isFinite(anchor.nextAt) ? anchor.nextAt : null;
  if (nextAt !== null && now < nextAt) return { due: false, missed: 0, nextAt, delayMs: nextAt - now, failures };
  const missed = nextAt === null ? 0 : Math.max(1, Math.floor((now - nextAt) / intervalMs));
  return { due: true, missed, delayMs: 0, nextAt: now + intervalMs, failures };
}
/** 失败退避：5 分钟起、每次翻倍，封顶到正常间隔。 */
function backupBackoffMs(failures, intervalMs) {
  const exp = Math.min(Math.max((Number.isInteger(failures) ? failures : 1) - 1, 0), 10);
  return Math.min(intervalMs, 5 * 60 * 1000 * 2 ** exp);
}

async function loadConfig() {
  try {
    const raw = await readFile(join(storageRoot(), "config.json"), "utf8");
    const parsed = JSON.parse(raw);
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : true,
      ...(Array.isArray(parsed.ignoreNames) ? { ignoreNames: parsed.ignoreNames.filter((value) => typeof value === "string") } : {}),
      ...(Array.isArray(parsed.ignorePatterns) ? { ignorePatterns: parsed.ignorePatterns.filter((value) => typeof value === "string") } : {}),
      ...pickConfigNumber(parsed, "trackSizeCap"),
      ...pickConfigNumber(parsed, "blobSizeCap"),
      ...pickConfigNumber(parsed, "maxFiles"),
      ...pickConfigNumber(parsed, "maxTotalBlobBytes"),
      ...(typeof parsed.enableGitignore === "boolean" ? { enableGitignore: parsed.enableGitignore } : {}),
      ...(typeof parsed.gitAutoCommit === "boolean" ? { gitAutoCommit: parsed.gitAutoCommit } : {}),
      ...(typeof parsed.gitCommitPrefix === "string" ? { gitCommitPrefix: parsed.gitCommitPrefix } : {}),
      ...(typeof parsed.archive === "boolean" ? { archive: parsed.archive } : {}),
      ...pickConfigNumber(parsed, "maxArchives", true),
      ...pickConfigNumber(parsed, "maxLineageEdges", true),
      ...pickConfigNumber(parsed, "maxCheckpointSessions", true),
      ...pickConfigNumber(parsed, "maxCheckpointBytes"),
      ...pickConfigNumber(parsed, "recycleDays", true),
      ...(typeof parsed.recycleAutoPurge === "boolean" ? { recycleAutoPurge: parsed.recycleAutoPurge } : {}),
      ...(typeof parsed.autoBackupEnabled === "boolean" ? { autoBackupEnabled: parsed.autoBackupEnabled } : {}),
      ...(typeof parsed.autoBackupIntervalHours === "number" && Number.isFinite(parsed.autoBackupIntervalHours) && parsed.autoBackupIntervalHours > 0
        ? { autoBackupIntervalHours: parsed.autoBackupIntervalHours } : {})
    };
  } catch { return { enabled: true }; }
}

function runGit(cwd, args, timeoutMs = 15000) {
  // Never inherit repository overrides from the host process environment: a
  // GIT_DIR/GIT_WORK_TREE/GIT_INDEX_FILE would point these commands at a
  // different repository (or index) than the session workspace.
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR"]) delete env[key];
  return new Promise((resolve) => {
    execFile("git", args, {
      cwd,
      timeout: timeoutMs,
      maxBuffer: 16 * 1024 * 1024,
      env
    }, (error, stdout, stderr) => {
      resolve({ ok: !error, code: error ? (error.code ?? 1) : 0, stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
}

/** Validation failure: reported to the caller as HTTP 400. */
class BadRequestError extends Error {}
/** Request body larger than the transfer cap: reported as HTTP 413. */
class PayloadTooLargeError extends Error {}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(payload));
}
function sendError(res, error) {
  const message = error instanceof Error ? error.message : String(error);
  sendJson(res, 500, { ok: false, error: { code: "internal", message } });
}
async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = Buffer.from(chunk);
    total += buffer.length;
    if (total > 1 << 20) throw new BadRequestError("请求体超出大小限制");
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") return {};
  try { return JSON.parse(text); } catch { throw new BadRequestError("请求体不是合法的 JSON"); }
}
function requireString(payload, key) {
  const value = payload?.[key];
  if (typeof value !== "string" || value === "") throw new BadRequestError(`缺少或无效的字段 "${key}"`);
  return value;
}
function optionalNumber(payload, key) {
  const value = payload?.[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new BadRequestError(`无效的数值字段 "${key}"`);
  return value;
}
function optionalBoolean(payload, key) {
  const value = payload?.[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "boolean") throw new BadRequestError(`无效的布尔字段 "${key}"`);
  return value;
}

// ---- 0.4.0 分支对比：从会话事件里提取逐轮「提问 / 回答」文本（只读、有上限） ----
const COMPARE_MAX_TURNS = 120;
const COMPARE_MAX_CHARS = 4000;
function messageTextOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts = [];
  for (const block of content) {
    if (block !== null && typeof block === "object" && block.type === "text" && typeof block.text === "string") parts.push(block.text);
  }
  return parts.join("\n");
}
function clampText(text, max = COMPARE_MAX_CHARS) {
  const trimmed = String(text ?? "").replace(/\r\n/g, "\n").trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}
/** 逐轮提取提问与最终回答；没有 turn/start 归属的消息按当前轮归并。 */
function transcriptOf(events) {
  const turns = new Map();
  const ensure = (n) => {
    if (!turns.has(n)) turns.set(n, { turn: n, startSeq: null, endSeq: null, prompt: "", reply: "", promptSeq: null, replySeq: null, assistantSteps: 0, interrupted: false });
    return turns.get(n);
  };
  let current = null;
  for (const ev of Array.isArray(events) ? events : []) {
    if (ev === null || typeof ev !== "object") continue;
    const data = ev.data ?? {};
    if (ev.type === "turn/start" && Number.isInteger(data.turn)) {
      current = ensure(data.turn);
      if (Number.isInteger(ev.seq)) current.startSeq = ev.seq;
    } else if (ev.type === "turn/end" && Number.isInteger(data.turn)) {
      const row = ensure(data.turn);
      if (Number.isInteger(ev.seq)) row.endSeq = ev.seq;
      if (current !== null && current.turn === data.turn) current = null;
    } else if (ev.type === "user/message") {
      const turnNo = Number.isInteger(data.turn) ? data.turn : current?.turn;
      if (!Number.isInteger(turnNo)) continue;
      const text = messageTextOf(data.content);
      if (text.trim() === "") continue;
      const row = ensure(turnNo);
      // 优先取直接人类输入（source.kind === "user"），没有就退回第一条非空 user/message
      const direct = data.source?.kind === "user";
      if (row.prompt === "" || (direct && row.promptSource !== "user")) {
        row.prompt = clampText(text);
        row.promptSource = direct ? "user" : (row.promptSource ?? "other");
        if (Number.isInteger(ev.seq)) row.promptSeq = ev.seq;
      }
    } else if (ev.type === "assistant/message") {
      const turnNo = Number.isInteger(data.turn) ? data.turn : current?.turn;
      if (!Number.isInteger(turnNo)) continue;
      const row = ensure(turnNo);
      row.assistantSteps += 1;
      if (data.interrupted === true) row.interrupted = true;
      const text = messageTextOf(data.message?.content);
      if (text.trim() !== "") {
        row.reply = clampText(text);
        if (Number.isInteger(ev.seq)) row.replySeq = ev.seq;
      }
    }
  }
  const rows = [...turns.values()]
    .filter((row) => row.prompt !== "" || row.reply !== "")
    .sort((a, b) => a.turn - b.turn)
    .map(({ promptSource: _promptSource, ...row }) => row);
  if (rows.length > COMPARE_MAX_TURNS) {
    return { turns: rows.slice(-COMPARE_MAX_TURNS), truncated: true };
  }
  return { turns: rows, truncated: false };
}

// 0.7.1：整段会话导出为 Markdown（与对比用的 transcriptOf 分开：不截断到 4000 字，单独设导出上限）
const EXPORT_MAX_TURNS = 500;
const EXPORT_MAX_CHARS = 300000;
function exportMarkdownOf(events, sessionId) {
  const turns = new Map();
  const ensure = (n) => {
    if (!turns.has(n)) turns.set(n, { turn: n, prompt: "", promptDirect: false, parts: [], interrupted: false });
    return turns.get(n);
  };
  let current = null;
  for (const ev of Array.isArray(events) ? events : []) {
    if (ev === null || typeof ev !== "object") continue;
    const data = ev.data ?? {};
    if (ev.type === "turn/start" && Number.isInteger(data.turn)) current = ensure(data.turn);
    else if (ev.type === "turn/end" && Number.isInteger(data.turn)) { ensure(data.turn); if (current !== null && current.turn === data.turn) current = null; }
    else if (ev.type === "user/message") {
      const n = Number.isInteger(data.turn) ? data.turn : current?.turn;
      if (!Number.isInteger(n)) continue;
      const text = messageTextOf(data.content).trim();
      if (text === "") continue;
      const row = ensure(n);
      const direct = data.source?.kind === "user";
      if (row.prompt === "" || (direct && !row.promptDirect)) { row.prompt = text; row.promptDirect = direct; }
    } else if (ev.type === "assistant/message") {
      const n = Number.isInteger(data.turn) ? data.turn : current?.turn;
      if (!Number.isInteger(n)) continue;
      const row = ensure(n);
      if (data.interrupted === true) row.interrupted = true;
      const text = messageTextOf(data.message?.content).trim();
      if (text !== "") row.parts.push(text);
    }
  }
  const all = [...turns.values()].filter((r) => r.prompt !== "" || r.parts.length > 0).sort((a, b) => a.turn - b.turn);
  const omitted = all.length > EXPORT_MAX_TURNS;
  const picked = omitted ? all.slice(-EXPORT_MAX_TURNS) : all;
  const title = (picked[0]?.prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || "会话导出";
  const blocks = [];
  let chars = 0;
  let included = 0;
  let cutByChars = false;
  for (const row of picked) {
    const lines = [`## 第 ${row.turn} 轮`, "", "**问：**", ""];
    lines.push(row.prompt !== "" ? row.prompt : "（无提问记录）");
    lines.push("", "**答：**", "");
    lines.push(row.parts.length > 0 ? row.parts.join("\n\n") : "（无回答记录）");
    if (row.interrupted) lines.push("", "> 这一轮的回答被中断。");
    const block = lines.join("\n");
    if (chars + block.length > EXPORT_MAX_CHARS) { cutByChars = true; break; }
    blocks.push(block);
    chars += block.length;
    included += 1;
  }
  if (included === 0) return { markdown: "", turns: 0, truncated: omitted || cutByChars, chars: 0 };
  const header = `# ${title}\n\n> 会话 ID：\`${sessionId}\` · ${included} 轮 · 导出于 ${new Date().toISOString()}\n`;
  const notes = [];
  if (omitted) notes.push(`> 导出已截断：原会话轮次较多，只包含最后 ${included} 轮。`);
  if (cutByChars) notes.push(`> 导出已截断：内容超出长度上限，只包含前 ${included} 轮。`);
  const markdown = header + (notes.length > 0 ? "\n" + notes.join("\n") + "\n" : "") + "\n" + blocks.join("\n\n---\n\n") + "\n";
  return { markdown, turns: included, truncated: omitted || cutByChars, chars: markdown.length };
}

function apply(ctx) {
  const stores = new Map();
  const chains = new Map();
  let configPromise = null;
  // 清理上次崩溃残留的 *.tmp 与无引用的孤儿 blob（异步，不阻塞事件注册）。
  void sweepStaleTmp(storageRoot()).then(() => sweepOrphanBlobs(storageRoot())).catch(() => undefined);
  const config = () => { configPromise ??= loadConfig(); return configPromise; };
  // 延迟到首个会话事件/API：避免在宿主尚未加载完插件时误判。重启后重新检测。
  let coinstallReady;
  const coinstall = () => (coinstallReady ??= coinstallInfo(ctx).catch(() => ({ rewind: true, unknown: true })));
  const patchConfig = async (patch) => {
    let raw = {};
    try { raw = JSON.parse(await readFile(join(storageRoot(), "config.json"), "utf8")); } catch {}
    const merged = { ...(raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {}), ...patch };
    await mkdir(storageRoot(), { recursive: true });
    await writeAtomic(join(storageRoot(), "config.json"), JSON.stringify(merged, null, 2));
    configPromise = loadConfig();
    return await configPromise;
  };
  // 落盘上限：进程里第一次开新会话检查点前，把最旧的会话检查点目录清到上限以内（当前会话不动）。
  let prunedOnce = false;
  async function pruneCheckpointStores(currentSessionId) {
    if (prunedOnce) return [];
    prunedOnce = true;
    const cfg = await config();
    const maxSessions = Number.isInteger(cfg.maxCheckpointSessions) && cfg.maxCheckpointSessions > 0 ? cfg.maxCheckpointSessions : DEFAULT_MAX_CHECKPOINT_SESSIONS;
    const maxBytes = typeof cfg.maxCheckpointBytes === "number" && cfg.maxCheckpointBytes > 0 ? cfg.maxCheckpointBytes : DEFAULT_MAX_CHECKPOINT_BYTES;
    let names;
    try { names = await readdir(storageRoot(), { withFileTypes: true }); } catch { return []; }
    const rows = [];
    for (const entry of names) {
      if (!entry.isDirectory() || entry.isSymbolicLink()
        || entry.name === "archives" || entry.name === "recycle" || entry.name === "exports"
        || entry.name.startsWith(".") || !isSafeStorageSegment(entry.name)) continue;
      const abs = join(storageRoot(), entry.name);
      let mtimeMs;
      try { mtimeMs = (await stat(abs)).mtimeMs; } catch { continue; }
      rows.push({ id: entry.name, abs, mtimeMs, bytes: await dirBytes(abs) });
    }
    let totalBytes = rows.reduce((sum, row) => sum + row.bytes, 0);
    rows.sort((a, b) => a.mtimeMs - b.mtimeMs);
    const pruned = [];
    for (const row of rows) {
      if (rows.length - pruned.length <= maxSessions && totalBytes <= maxBytes) break;
      if (row.id === currentSessionId) continue;
      try {
        // Windows can briefly retain file handles while startup GC scans a store.
        // Bounded retries preserve the same retention rule without ignoring a
        // transient EBUSY/EPERM/ENOTEMPTY from Node's recursive remove.
        await rm(row.abs, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        pruned.push(row.id);
        totalBytes -= row.bytes;
        ctx.logger?.warn?.(`[dsh-ngplus] pruned old checkpoint store ${row.id} (limits: ${maxSessions} sessions / ${maxBytes} bytes)`);
      } catch (error) {
        ctx.logger?.warn?.(`[dsh-ngplus] could not prune old checkpoint store ${row.id}: ${error?.code ?? "unknown"}`);
      }
    }
    return pruned;
  }
  const warnedOnce = new Set();
  const warnOnce = (key, message) => {
    if (warnedOnce.has(key)) return;
    warnedOnce.add(key);
    ctx.logger?.warn?.(message);
  };
  const enqueue = (sessionId, task) => {
    const previous = chains.get(sessionId) ?? Promise.resolve();
    const next = previous.then(task, task);
    chains.set(sessionId, next.catch(() => void 0));
    return next;
  };
  const gitChains = new Map();
  const enqueueGit = (sessionId, task) => {
    const previous = gitChains.get(sessionId) ?? Promise.resolve();
    const next = previous.then(task, task);
    gitChains.set(sessionId, next.catch(() => void 0));
    return next;
  };
  // ---- 0.3.0 M2：定时备份（只备份 NG+ 自有数据：检查点、存档、分叉映射、配置；用链式 setTimeout，不用 setInterval） ----
  const scheduleFilePath = () => join(storageRoot(), "schedule.json");
  const readSchedule = async () => {
    try {
      const parsed = JSON.parse(await readFile(scheduleFilePath(), "utf8"));
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch { return null; }
  };
  let backupTimer = null;
  let backupDisposed = false;
  let backupRunning = false;
  const clearBackupTimer = () => {
    if (backupTimer !== null) {
      clearTimeout(backupTimer);
      backupTimer = null;
    }
  };
  const armBackupTimer = (delayMs) => {
    clearBackupTimer();
    if (backupDisposed) return;
    const wait = Math.max(250, Math.min(Number.isFinite(delayMs) ? delayMs : DEFAULT_AUTO_BACKUP_HOURS * 3600_000, 0x7fffffff));
    backupTimer = setTimeout(() => { backupTimer = null; void backupTick(); }, wait);
    if (typeof backupTimer?.unref === "function") backupTimer.unref();
  };
  async function backupTick() {
    if (backupDisposed || backupRunning) return;
    const cfg = await config();
    if (cfg.autoBackupEnabled !== true || cfg.archive === false) return;
    const intervalMs = autoBackupIntervalMs(cfg);
    const anchor = await readSchedule();
    const now = Date.now();
    const plan = planBackupTick(anchor, now, intervalMs);
    if (!plan.due) {
      armBackupTimer(plan.delayMs);
      return;
    }
    backupRunning = true;
    const lastSuccessAt = typeof anchor?.lastSuccessAt === "number" ? anchor.lastSuccessAt : null;
    const next = { schema: 1, intervalMs, lastAttemptAt: now, lastSuccessAt, failures: 0, nextAt: plan.nextAt, lastError: null };
    try {
      const maxArchives = Number.isInteger(cfg.maxArchives) && cfg.maxArchives > 0 ? cfg.maxArchives : DEFAULT_MAX_ARCHIVES;
      await createArchive("定时备份", maxArchives);
      next.lastSuccessAt = Date.now();
      next.lastAttemptAt = next.lastSuccessAt;
      await writeAtomic(scheduleFilePath(), JSON.stringify(next));
      if (plan.missed > 1) ctx.logger?.info?.(`[dsh-ngplus] scheduled backup caught up once (${plan.missed} cycles were missed, next run is one interval from now)`);
    } catch (error) {
      const failures = (Number.isInteger(anchor?.failures) && anchor.failures > 0 ? anchor.failures : 0) + 1;
      const backoff = backupBackoffMs(failures, intervalMs);
      const failedAt = Date.now();
      next.lastAttemptAt = failedAt;
      next.failures = failures;
      next.nextAt = failedAt + backoff;
      next.lastError = String(error?.message ?? error).slice(0, 200);
      try { await writeAtomic(scheduleFilePath(), JSON.stringify(next)); } catch {}
      if (failures === 1 || failures % 10 === 1) {
        ctx.logger?.warn?.(`[dsh-ngplus] scheduled backup failed (${failures}x), retry in ${Math.round(backoff / 1000)}s: ${next.lastError}`);
      }
    } finally {
      backupRunning = false;
    }
    if (backupDisposed) return;
    const latest = await readSchedule();
    const nextPlan = planBackupTick(latest, Date.now(), intervalMs);
    armBackupTimer(nextPlan.due ? 1000 : nextPlan.delayMs);
  }
  ctx.effect(() => {
    backupDisposed = false;
    void config().then((cfg) => {
      if (backupDisposed) return undefined;
      if (cfg.autoBackupEnabled !== true || cfg.archive === false) return undefined;
      return backupTick();
    }).catch(() => undefined);
    return () => {
      backupDisposed = true;
      clearBackupTimer();
    };
  }, "dsh-ngplus: scheduled backup");

  async function workspaceRootOf(sessionId) {
    const live = ctx.sessions.get(sessionId);
    const liveCwd = live?.header?.cwd;
    if (typeof liveCwd === "string" && liveCwd !== "") return liveCwd;
    const persistence = ctx.get("sessionPersistence");
    if (persistence === undefined) return undefined;
    // DSH 0.2.1 SessionPersistence has no inspect(); stat(id) returns
    // { header, revision, ... } or undefined (README "What the service provides").
    // The legacy inspect() shape is kept as a fallback so hosts that still
    // expose it (and older backends) keep working.
    if (typeof persistence.stat === "function") {
      try {
        const snapshot = await persistence.stat(sessionId);
        const cwd = snapshot?.header?.cwd;
        if (typeof cwd === "string" && cwd !== "") return cwd;
      } catch {}
    }
    if (typeof persistence.inspect === "function") {
      try {
        const inspected = await persistence.inspect(sessionId);
        const cwd = inspected?.meta?.cwd;
        if (typeof cwd === "string" && cwd !== "") return cwd;
      } catch {}
    }
    return undefined;
  }

  async function storeFor(sessionId) {
    const existing = stores.get(sessionId);
    if (existing !== undefined) return existing;
    if (!isSafeStorageSegment(sessionId)) return undefined;
    const rawRoot = await workspaceRootOf(sessionId);
    if (rawRoot === undefined) return undefined;
    const root = resolve(rawRoot);
    const home = dshHome();
    // Skip a workspace inside the DSH home AND one that is an ancestor of it
    // (for example the OS home directory): either would put ~/.dsh/** into the
    // snapshot, including credentials and session logs.
    if (isSameOrInside(root, home) || isSameOrInside(home, root)) return undefined;
    // 同一个 profile 里同时装了 dsh-rewind：二周目退让，不重复记录检查点、不重复挂按钮。
    if ((await coinstall()).rewind) return undefined;
    const { enabled, archive: _archive, maxArchives: _maxArchives, maxCheckpointSessions: _maxCheckpointSessions, maxCheckpointBytes: _maxCheckpointBytes, ...options } = await config();
    if (enabled === false) return undefined;
    const dir = join(storageRoot(), sessionId);
    await mkdir(dir, { recursive: true });
    await pruneCheckpointStores(sessionId);
    const store = new CheckpointStore(dir, root, { ...options, excludeRoots: [home], logger: ctx.logger });
    stores.set(sessionId, store);
    return store;
  }

  ctx.effect(() => {
    const off = ctx.on("session/event", (session, event) => {
      const sessionId = session.header?.id ?? session.id;
      if (session.header?.origin === "subagent") return;
      void enqueue(sessionId, async () => {
        const store = await storeFor(sessionId);
        if (store === undefined) return;
        try {
          await store.ensureBaseline();
          if (event.type === "turn/end" && event.data?.turn !== undefined) {
            await store.recordTurn(event.data.turn, event.seq);
          }
        } catch (error) {
          ctx.logger?.warn?.(`dsh-ngplus: checkpoint failed for ${sessionId}: ${String(error)}`);
        }
      });
    });
    return off;
  }, "dsh-ngplus: session checkpoint feed");

  async function autoCommitFor(sessionId, turn) {
    if ((await coinstall()).rewind) return;
    const cfg = await config();
    if (cfg.enabled === false || cfg.gitAutoCommit !== true) return;
    const rootOfSession = await workspaceRootOf(sessionId);
    if (rootOfSession === undefined) return;
    const root = resolve(rootOfSession);
    const home = dshHome();
    if (isSameOrInside(root, home) || isSameOrInside(home, root)) return;
    const inside = await runGit(root, ["rev-parse", "--is-inside-work-tree"]);
    if (!inside.ok) return;
    // Only commit when the session workspace IS the repository root. From a
    // subdirectory `git add -A` stages the whole work tree (Git 2.0 semantics),
    // which would sweep unrelated user changes into this checkpoint commit.
    // --show-prefix is empty exactly at the work-tree root (symlink-safe).
    const workTreePrefix = await runGit(root, ["rev-parse", "--show-prefix"]);
    if (!workTreePrefix.ok) return;
    if (workTreePrefix.stdout.trim() !== "") {
      warnOnce(`git-root:${sessionId}`, `dsh-ngplus: git auto-commit skipped in ${root}: not the repository root`);
      return;
    }
    // Never conclude a user's in-progress merge/rebase/cherry-pick/revert/bisect.
    const gitDir = await runGit(root, ["rev-parse", "--git-dir"]);
    if (!gitDir.ok || gitDir.stdout.trim() === "") return;
    const gitDirAbs = resolve(root, gitDir.stdout.trim());
    for (const marker of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "BISECT_LOG", "rebase-merge", "rebase-apply"]) {
      if (await pathExists(join(gitDirAbs, marker))) {
        warnOnce(`git-op:${sessionId}:${marker}`, `dsh-ngplus: git auto-commit skipped in ${root}: ${marker} present`);
        return;
      }
    }
    // Stay inside the workspace: pathspecs keep both the status check and the
    // commit from touching anything the user staged outside of it.
    const status = await runGit(root, ["status", "--porcelain", "--", "."]);
    if (!status.ok) { ctx.logger?.warn?.(`dsh-ngplus: git status failed in ${root}`); return; }
    if (status.stdout.trim() === "") return;
    const added = await runGit(root, ["add", "-A", "--", "."]);
    if (!added.ok) { ctx.logger?.warn?.(`dsh-ngplus: git add failed in ${root}: ${added.stderr.trim()}`); return; }
    const prefix = cfg.gitCommitPrefix ?? "dsh: checkpoint before turn";
    const message = turn !== undefined ? `${prefix} ${turn}` : prefix;
    const committed = await runGit(root, ["commit", "-m", message, "--", "."]);
    if (!committed.ok) ctx.logger?.warn?.(`dsh-ngplus: git commit failed in ${root}: ${committed.stderr.trim()}`);
  }

  ctx.effect(() => {
    const off = ctx.on("session/event", (session, event) => {
      if (session.header?.origin === "subagent") return;
      if (event.type !== "turn/start") return;
      const sessionId = session.header?.id ?? session.id;
      void enqueueGit(sessionId, () => autoCommitFor(sessionId, event.data?.turn).catch((error) => {
        ctx.logger?.warn?.(`dsh-ngplus: git auto-commit failed for ${sessionId}: ${String(error)}`);
      }));
    });
    return off;
  }, "dsh-ngplus: git auto-commit");

  // Drop per-session bookkeeping so a long-lived host does not retain one store
  // and two promise chains per session forever. Pending tasks keep their own
  // references; a later cold request rebuilds the store from disk.
  ctx.effect(() => {
    const off = ctx.on("session/disposed", (session) => {
      const sessionId = session?.header?.id ?? session?.id;
      if (sessionId === undefined) return;
      stores.delete(sessionId);
      chains.delete(sessionId);
      gitChains.delete(sessionId);
      for (const key of warnedOnce) {
        if (key.endsWith(`:${sessionId}`) || key.includes(`:${sessionId}:`)) warnedOnce.delete(key);
      }
    });
    return off;
  }, "dsh-ngplus: session cleanup");

  async function liveEventsOf(live) {
    try {
      // Full log: a forked session needs its inherited prefix too, because the
      // client's atSeq may point at an inherited turn/end.
      // 0.3.x: Session.readEvents() is the supported async read (the sync
      // snapshotEvents/ownEvents/eventAt family is deprecated).
      const view = typeof live?.readonlyView === "function" ? live.readonlyView() : live;
      if (typeof view?.readEvents === "function") return await view.readEvents();
      if (typeof view?.snapshotEvents === "function") return view.snapshotEvents();
      if (typeof view?.ownEvents === "function") return view.ownEvents();
    } catch {}
    return Array.isArray(live?.events) ? live.events : [];
  }

  async function eventsOf(sessionId) {
    const live = ctx.sessions.get(sessionId);
    if (live !== undefined) return await liveEventsOf(live);
    const persistence = ctx.get("sessionPersistence");
    if (persistence === undefined) return [];
    if (typeof persistence.open === "function") {
      let handle;
      try {
        handle = await persistence.open(sessionId, "read");
        const slice = await handle.read();
        if (Array.isArray(slice?.events)) return slice.events;
      } catch {
        // fall through to the legacy inspect() shape
      } finally {
        if (handle !== undefined) { try { await handle.close(); } catch {} }
      }
    }
    if (typeof persistence.inspect === "function") {
      try {
        const inspected = await persistence.inspect(sessionId);
        return Array.isArray(inspected?.events) ? inspected.events : [];
      } catch {}
    }
    return [];
  }

  let lineageChain = Promise.resolve();
  const runLineage = (task) => {
    const next = lineageChain.then(task, task);
    lineageChain = next.catch(() => void 0);
    return next;
  };
  let transferChain = Promise.resolve();
  const runTransfer = (task) => {
    const next = transferChain.then(task, task);
    transferChain = next.catch(() => void 0);
    return next;
  };

  const api = {
    async capabilities() {
      return { coinstalled: await coinstall() };
    },
    async inputHistory(payload) {
      const sessionId = requireString(payload, "sessionId");
      if (!isSafeStorageSegment(sessionId)) throw new BadRequestError("会话 ID 不合法");
      if ((await coinstall()).rewind) return { items: [] };
      const events = await eventsOf(sessionId);
      // Only direct human text, never agent/tool injections. Read-only and
      // bounded; avoid silently truncating a message that may be reinserted.
      const items = [];
      let bytes = 0;
      for (let i = events.length - 1; i >= 0 && items.length < 50; i--) {
        const ev = events[i];
        if (ev?.type !== "user/message" || ev.data?.source?.kind !== "user") continue;
        const text = messageTextOf(ev.data?.content);
        if (!text.trim()) continue;
        const n = Buffer.byteLength(text, "utf8");
        if (n > 65536) continue;
        if (bytes + n > 1048576) break;
        bytes += n;
        items.push(text);
      }
      return { items: items.reverse() };
    },
    async checkpoints(payload) {
      const sessionId = requireString(payload, "sessionId");
      const store = await storeFor(sessionId);
      if (store === undefined) return { tracking: false, hasBaseline: false, checkpoints: [] };
      const result = await enqueue(sessionId, async () => Promise.all([store.hasBaseline(), store.list()]));
      return { tracking: true, hasBaseline: result?.[0] ?? false, checkpoints: result?.[1] ?? [] };
    },
    async restore(payload) {
      const sessionId = requireString(payload, "sessionId");
      const atSeq = optionalNumber(payload, "atSeq");
      const baseline = optionalBoolean(payload, "baseline") ?? false;
      const dryRun = optionalBoolean(payload, "dryRun") ?? false;
      const store = await storeFor(sessionId);
      if (store === undefined) {
        // Not tracking this session (unknown cwd, DSH home, subagent, or
        // plugin disabled): report "nothing to restore" instead of failing,
        // so the client's conversation cut still completes.
        return { mode: "none", restorable: false, restored: [], deleted: [], skipped: [], dryRun };
      }
      const events = await eventsOf(sessionId);
      return enqueue(sessionId, async () => store.restore(events, { atSeq, baseline, dryRun }));
    },
    // 0.3.0 M8：回退前文件 diff 预览（不写盘；清单与行级 diff 都带上限，超限截断/退化）。
    async preview(payload) {
      const sessionId = requireString(payload, "sessionId");
      const atSeq = optionalNumber(payload, "atSeq");
      const baseline = optionalBoolean(payload, "baseline") ?? false;
      const store = await storeFor(sessionId);
      if (store === undefined) {
        return { mode: "none", restorable: false, dryRun: true, restored: 0, deleted: 0, skipped: 0, totalFiles: 0, truncated: false, files: [] };
      }
      const events = await eventsOf(sessionId);
      return enqueue(sessionId, async () => store.preview(events, { atSeq, baseline }));
    },
    // ---- 0.2.0 存档 ----
    async status() {
      const cfg = await config();
      const coinstalled = await coinstall();
      const manifests = await listArchiveManifests();
      let checkpointSessions = 0;
      let checkpointBytes = 0;
      try {
        for (const entry of await readdir(storageRoot(), { withFileTypes: true })) {
          if (!entry.isDirectory() || entry.name === "archives") continue;
          checkpointSessions += 1;
          checkpointBytes += await dirBytes(join(storageRoot(), entry.name));
        }
      } catch {}
      return {
        archiveEnabled: cfg.archive !== false,
        coinstalled,
        dir: storageRoot(),
        archives: manifests.length,
        archiveBytes: manifests.reduce((sum, m) => sum + archiveSummary(m).bytes, 0),
        checkpointSessions,
        checkpointBytes
      };
    },
    async archiveList() {
      const cfg = await config();
      const manifests = await listArchiveManifests();
      const schedule = await readSchedule();
      const autoBackup = {
        enabled: cfg.autoBackupEnabled === true,
        intervalHours: Math.round(autoBackupIntervalMs(cfg) / 3600_000),
        nextAt: typeof schedule?.nextAt === "number" ? schedule.nextAt : null,
        lastSuccessAt: typeof schedule?.lastSuccessAt === "number" ? schedule.lastSuccessAt : null,
        failures: Number.isInteger(schedule?.failures) ? schedule.failures : 0
      };
      return { enabled: cfg.archive !== false, dir: archivesRoot(), archives: manifests.map(archiveSummary), autoBackup };
    },
    // 0.3.0 M2：定时备份开关与间隔（只写 config.json 的 autoBackup* 两个键）
    async setAutoBackup(payload) {
      const enabled = optionalBoolean(payload, "enabled");
      if (enabled === undefined) throw new BadRequestError('缺少布尔字段 "enabled"');
      let hours;
      if (payload?.intervalHours !== undefined) {
        const v = payload.intervalHours;
        if (typeof v !== "number" || !Number.isFinite(v) || v < 1 || v > 24 * 30) throw new BadRequestError('"intervalHours" 需为 1–720 的数值');
        hours = v;
      }
      const patch = { autoBackupEnabled: enabled };
      if (hours !== undefined) patch.autoBackupIntervalHours = hours;
      const cfg = await patchConfig(patch);
      if (!enabled) clearBackupTimer();
      else if (!backupDisposed) void backupTick();
      return {
        enabled: cfg.autoBackupEnabled === true,
        intervalHours: Math.round(autoBackupIntervalMs(cfg) / 3600_000)
      };
    },
    async archiveCreate(payload) {
      const cfg = await config();
      if (cfg.archive === false) throw new BadRequestError("存档模块已关闭（可在二周目设置里打开）");
      const label = typeof payload?.label === "string" ? payload.label : undefined;
      const maxArchives = Number.isInteger(cfg.maxArchives) && cfg.maxArchives > 0 ? cfg.maxArchives : DEFAULT_MAX_ARCHIVES;
      return await createArchive(label, maxArchives);
    },
    async archiveVerify(payload) {
      // 不传 id：校验 archives 下全部存档；传 id：只校验该存档（只读诊断，不阻塞写链）。
      if (payload?.id === undefined || payload?.id === null) return await verifyAllArchives();
      return await verifyOneArchive(requireString(payload, "id"));
    },
    async archiveDetail(payload) {
      return await detailArchive(requireString(payload, "id"));
    },
    async archiveRestoreSession(payload) {
      const cfg = await config();
      if (cfg.archive === false) throw new BadRequestError("存档模块已关闭（可在二周目设置里打开）");
      return await restoreArchiveSession(requireString(payload, "id"), requireString(payload, "workspace"), requireString(payload, "sessionId"));
    },
    async archiveDrill(payload) {
      const cfg = await config();
      if (cfg.archive === false) throw new BadRequestError("存档模块已关闭（可在二周目设置里打开）");
      return await drillArchive(requireString(payload, "id"));
    },
    async archiveDelete(payload) {
      return await deleteArchive(requireString(payload, "id"));
    },
    async setArchiveEnabled(payload) {
      const enabled = optionalBoolean(payload, "enabled");
      if (enabled === undefined) throw new BadRequestError('缺少布尔字段 "enabled"');
      await patchConfig({ archive: enabled });
      return { enabled };
    },
    // 0.3.0 M4：回退/分叉成功后由客户端记一条边（幂等：同一 child 覆盖）。
    async lineageRecord(payload) {
      const child = requireString(payload, "childSessionId");
      const parent = requireString(payload, "parentSessionId");
      if (!isSafeStorageSegment(child) || !isSafeStorageSegment(parent)) throw new BadRequestError("会话 ID 不合法");
      if (child === parent) throw new BadRequestError("childSessionId 与 parentSessionId 不能相同");
      let atSeq = null;
      if (payload.atSeq !== undefined && payload.atSeq !== null) {
        if (!Number.isInteger(payload.atSeq) || payload.atSeq < 0) throw new BadRequestError('"atSeq" 必须是非负整数');
        atSeq = payload.atSeq;
      }
      const summary = cleanLineageSummary(payload.summary ?? "");
      const cfg = await config();
      const maxEdges = Number.isInteger(cfg.maxLineageEdges) && cfg.maxLineageEdges > 0 ? cfg.maxLineageEdges : MAX_LINEAGE_EDGES_DEFAULT;
      return await runLineage(async () => {
        const data = await readLineage();
        const parentOf = new Map(data.edges.map((edge) => [edge.child, edge.parent]));
        // 环检查：从新 parent 一路往上，走回 child 就拒绝
        let cursor = parent;
        const visited = new Set();
        while (typeof cursor === "string" && !visited.has(cursor)) {
          if (cursor === child) throw new BadRequestError("分叉关系会形成环");
          visited.add(cursor);
          cursor = parentOf.get(cursor);
        }
        const edge = { child, parent, atSeq, summary, createdAt: Date.now() };
        const index = data.edges.findIndex((item) => item.child === child);
        let edges;
        if (index >= 0) {
          edge.createdAt = data.edges[index].createdAt ?? edge.createdAt;
          edges = data.edges.map((item, i) => (i === index ? edge : item));
        } else {
          edges = [...data.edges, edge];
        }
        const pruned = edges.length > maxEdges ? edges.length - maxEdges : 0;
        if (pruned > 0) edges = edges.slice(pruned);
        await writeAtomic(lineageFile(), Buffer.from(JSON.stringify({ schema: LINEAGE_SCHEMA, edges })));
        return { edge, edges: edges.length, pruned, replaced: index >= 0 };
      });
    },
    // 0.3.0 M4：取 sessionId 所在分叉连通块（祖先 + 后代），节点附带存活/工作目录（取不到就是 null）。
    async lineageTree(payload) {
      const sessionId = requireString(payload, "sessionId");
      if (!isSafeStorageSegment(sessionId)) throw new BadRequestError("会话 ID 不合法");
      const data = await readLineage();
      const edgeOf = new Map();
      const childrenOf = new Map();
      for (const edge of data.edges) {
        edgeOf.set(edge.child, edge);
        if (!childrenOf.has(edge.parent)) childrenOf.set(edge.parent, []);
        childrenOf.get(edge.parent).push(edge.child);
      }
      const ids = new Set([sessionId]);
      let cursor = sessionId;
      while (edgeOf.has(cursor)) {
        const up = edgeOf.get(cursor).parent;
        if (ids.has(up)) break;
        ids.add(up);
        cursor = up;
      }
      const queue = [...ids];
      while (queue.length > 0) {
        const id = queue.shift();
        for (const child of childrenOf.get(id) ?? []) {
          if (!ids.has(child)) { ids.add(child); queue.push(child); }
        }
      }
      const persistence = ctx.get("sessionPersistence");
      const nodes = [];
      for (const id of ids) {
        const edge = edgeOf.get(id);
        let exists = null;
        let cwd = null;
        const live = ctx.sessions.get(id);
        const liveCwd = live?.header?.cwd;
        if (live !== undefined) {
          exists = true;
          if (typeof liveCwd === "string" && liveCwd !== "") cwd = liveCwd;
        } else if (persistence !== undefined && typeof persistence.stat === "function") {
          try {
            const snapshot = await persistence.stat(id);
            if (snapshot === undefined || snapshot === null) { exists = false; }
            else {
              exists = true;
              if (typeof snapshot?.header?.cwd === "string" && snapshot.header.cwd !== "") cwd = snapshot.header.cwd;
            }
          } catch { exists = false; }
        }
        nodes.push({
          id,
          parentId: edge?.parent ?? null,
          atSeq: edge?.atSeq ?? null,
          summary: edge?.summary ?? "",
          createdAt: edge?.createdAt ?? null,
          exists,
          cwd,
          isCurrent: id === sessionId
        });
      }
      const depthOf = (id) => {
        let depth = 0;
        let walk = id;
        const seen = new Set();
        while (edgeOf.has(walk) && !seen.has(walk)) { seen.add(walk); walk = edgeOf.get(walk).parent; depth += 1; }
        return depth;
      };
      nodes.sort((a, b) => depthOf(a.id) - depthOf(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const root = nodes.find((node) => node.parentId === null)?.id ?? sessionId;
      return { sessionId, root, nodes, edges: data.edges.filter((edge) => ids.has(edge.child)).length };
    },
    // ---- 0.3.0 M6：归档治理（枚举宿主归档集 / 取消归档 / 删除进回收站 / 回收站列表-还原-清除） ----
    // 宿主归档集来自 workspaceRegistry.archivedSessionIds（宿主只暴露 id 集合；摘要取自 lineage.json 与 persistence.stat 的 header）。
    async governanceList(payload) {
      const query = typeof payload?.query === "string" ? payload.query.trim().toLowerCase() : "";
      const registry = ctx.get("workspaceRegistry");
      const supported = registry !== undefined && Array.isArray(registry.archivedSessionIds);
      const archivedIds = supported ? [...registry.archivedSessionIds].filter((id) => isSafeStorageSegment(id)) : [];
      const lineage = await readLineage();
      const edgeByChild = new Map(lineage.edges.map((edge) => [edge.child, edge]));
      const childrenOf = new Map();
      for (const edge of lineage.edges) {
        if (edge.child === edge.parent) continue;
        if (!childrenOf.has(edge.parent)) childrenOf.set(edge.parent, []);
        childrenOf.get(edge.parent).push(edge.child);
      }
      const persistence = ctx.get("sessionPersistence");
      const rows = [];
      for (const id of archivedIds) {
        const live = ctx.sessions.get(id);
        let header;
        let sizeBytes = null;
        if (live !== undefined) {
          header = live.header;
        } else if (persistence !== undefined && typeof persistence.stat === "function") {
          try {
            const snapshot = await persistence.stat(id);
            header = snapshot?.header;
            if (Number.isFinite(snapshot?.sizeBytes)) sizeBytes = snapshot.sizeBytes;
          } catch {}
        }
        const edge = edgeByChild.get(id);
        const children = childrenOf.get(id) ?? [];
        const item = {
          sessionId: id,
          exists: header !== undefined,
          createdAt: typeof header?.createdAt === "number" ? header.createdAt : null,
          cwd: typeof header?.cwd === "string" ? header.cwd : null,
          origin: typeof header?.origin === "string" ? header.origin : null,
          hostParent: typeof header?.parentSession === "string" ? header.parentSession : null,
          sizeBytes,
          edge: edge === undefined ? null : { parentId: edge.parent, atSeq: edge.atSeq, summary: edge.summary, createdAt: edge.createdAt },
          children: children.length,
          childrenIds: children.slice(0, 20)
        };
        if (query !== "") {
          const hay = [id, item.cwd ?? "", item.origin ?? "", item.hostParent ?? "", item.edge?.parentId ?? "", item.edge?.summary ?? ""].join("\n").toLowerCase();
          if (!hay.includes(query)) continue;
        }
        rows.push(item);
      }
      rows.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || (a.sessionId < b.sessionId ? -1 : a.sessionId > b.sessionId ? 1 : 0));
      const matched = rows.length;
      const items = rows.slice(0, GOVERNANCE_MAX_ITEMS);
      return { supported, archivedTotal: archivedIds.length, matched, items, truncated: matched > items.length, query };
    },
    async governanceUnarchive(payload) {
      const sessionId = requireString(payload, "sessionId");
      if (!isSafeStorageSegment(sessionId)) throw new BadRequestError("会话 ID 不合法");
      const registry = ctx.get("workspaceRegistry");
      if (registry === undefined || typeof registry.unarchiveSession !== "function" || !Array.isArray(registry.archivedSessionIds)) {
        throw new BadRequestError("当前宿主不支持取消归档");
      }
      if (!registry.archivedSessionIds.includes(sessionId)) throw new BadRequestError("这条会话不在归档里");
      await registry.unarchiveSession(sessionId);
      return { sessionId, archived: false };
    },
    // Adopt a comparison branch without risking all-archived state. The chosen
    // session must be durable and active before touching the other branch.
    async governanceAdopt(payload) {
      return runBranchAdopt(async () => {
        const chosenId = requireString(payload, "chosenSessionId");
        const otherId = requireString(payload, "otherSessionId");
        if (!isSafeStorageSegment(chosenId) || !isSafeStorageSegment(otherId) || chosenId === otherId) throw new BadRequestError("请选择两条不同的会话");
        const registry = ctx.get("workspaceRegistry");
        if (!registry || !Array.isArray(registry.archivedSessionIds) || typeof registry.unarchiveSession !== "function" || typeof registry.archiveSession !== "function") {
          throw new BadRequestError("当前宿主不支持安全采用主线，未改动归档状态");
        }
        const persistence = ctx.get("sessionPersistence");
        async function known(id) {
          if (ctx.sessions.get(id) != null) return true;
          try { return (await persistence?.stat?.(id)) != null; } catch { return false; }
        }
        if (!(await known(chosenId)) || !(await known(otherId))) throw new BadRequestError("会话不存在，未改动归档状态");
        // Only adopt from the same recorded branch family.
        const data = await readLineage();
        const related = new Set([chosenId]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const edge of data.edges) {
            if (related.has(edge.parent) || related.has(edge.child)) {
              for (const id of [edge.parent, edge.child]) if (!related.has(id)) { related.add(id); changed = true; }
            }
          }
        }
        if (!related.has(otherId)) throw new BadRequestError("两条会话不属于同一分叉图谱，未改动归档状态");
        if (registry.archivedSessionIds.includes(chosenId)) await registry.unarchiveSession(chosenId);
        if (registry.archivedSessionIds.includes(chosenId)) throw new BadRequestError("无法取消所选会话的归档，原分支保留");
        // Never cancel running work just to adopt a branch. If archiving fails,
        // leave the chosen branch active and let the user decide about the other.
        if (!registry.archivedSessionIds.includes(otherId)) await registry.archiveSession(otherId, { stopActivity: false });
        if (registry.archivedSessionIds.includes(chosenId) || !registry.archivedSessionIds.includes(otherId)) throw new BadRequestError("主线归档状态未确认，请刷新图谱");
        return { chosenSessionId: chosenId, otherSessionId: otherId, adopted: true };
      });
    },
    async governanceDelete(payload) {
      const sessionId = requireString(payload, "sessionId");
      if (!isSafeStorageSegment(sessionId)) throw new BadRequestError("会话 ID 不合法");
      const toRecycle = optionalBoolean(payload, "toRecycle") ?? true;
      const cfg = await config();
      const lineage = await readLineage();
      const children = lineage.edges.filter((edge) => edge.parent === sessionId && edge.child !== sessionId).map((edge) => edge.child);
      if (children.length > 0) throw new BadRequestError(`还有 ${children.length} 条分叉挂在它下面，先处理子会话再删`);
      const live = ctx.sessions.get(sessionId);
      if (live?.running === true) throw new BadRequestError("会话正在运行，先停下再删");
      const persistence = ctx.get("sessionPersistence");
      const registry = ctx.get("workspaceRegistry");
      let snapshot;
      if (persistence !== undefined && typeof persistence.stat === "function") {
        try { snapshot = await persistence.stat(sessionId); } catch {}
      }
      const rawPath = snapshot?.location?.path;
      const artifactPath = typeof rawPath === "string" && rawPath !== "" ? resolve(rawPath) : undefined;
      const artifactInside = artifactPath !== undefined && isSameOrInside(artifactPath, sessionsRoot());
      // 1) 先落回收站（会话日志文件 + 元数据）；写不进回收站就整个中止，不删
      let recycleId = null;
      const now = Date.now();
      if (toRecycle) {
        const days = recycleDaysOf(cfg);
        const candidate = `rec-${now.toString(36)}-${randomBytes(3).toString("hex")}`;
        const dir = join(recycleRoot(), candidate);
        try {
          await mkdir(dir, { recursive: true });
          let stored = false;
          let bytes = 0;
          if (artifactPath !== undefined && artifactInside && await pathExists(artifactPath)) {
            await copyFile(artifactPath, join(dir, "artifact.bin"));
            stored = true;
            try { bytes = (await stat(artifactPath)).size; } catch {}
          }
          const meta = {
            schema: RECYCLE_SCHEMA,
            recycleId: candidate,
            sessionId,
            deletedAt: now,
            expiresAt: now + days * 24 * 60 * 60 * 1000,
            header: snapshot?.header ?? null,
            cwd: typeof snapshot?.header?.cwd === "string" ? snapshot.header.cwd : null,
            edge: lineage.edges.find((edge) => edge.child === sessionId) ?? null,
            artifact: { stored, originalPath: stored ? artifactPath : null, bytes }
          };
          await writeAtomic(join(dir, "meta.json"), JSON.stringify(meta));
          recycleId = candidate;
        } catch (error) {
          try { await rm(dir, { recursive: true, force: true }); } catch {}
          throw new BadRequestError(`写入回收站失败，未删除：${error?.message ?? String(error)}`);
        }
      }
      // 2) 优先宿主 deleteSession（整组删除、带锁）；宿主不可用 / 不支持 / 不认识时兜底自管删文件
      let method = "";
      let deleted = [];
      let hostDeleteError = null;
      try {
        if (registry !== undefined && typeof registry.deleteSession === "function") {
          try {
            const out = await registry.deleteSession(sessionId);
            deleted = Array.isArray(out) ? [...out] : [sessionId];
            method = "host";
          } catch (error) {
            const name = error?.constructor?.name ?? "";
            const message = String(error?.message ?? "");
            const canFallback = /Unsupported|UnknownSession/.test(name) || /not supported|unsupported|unknown session/i.test(message);
            if (!canFallback) throw error;
            hostDeleteError = `${name || "Error"}: ${message}`.slice(0, 300);
          }
        }
        if (method === "") {
          if (!artifactInside) throw new BadRequestError("宿主不支持删除，且找不到可安全删除的会话文件");
          // JSONL 后端一条会话是一个目录（sessions/<工作区>/<会话 id>/<日志文件>）：删整个会话目录，别只删其中一个日志文件留下空壳。
          const artifactDir = dirname(artifactPath);
          const relDir = relative(sessionsRoot(), artifactDir);
          const dirSegments = relDir.split(sep).filter((seg) => seg !== "" && seg !== ".");
          const canRemoveDir = snapshot?.location?.kind === "jsonl" && dirSegments.length >= 2 && dirSegments.length <= 3 && !dirSegments.includes("..") && isSameOrInside(artifactDir, sessionsRoot());
          if (canRemoveDir) await rm(artifactDir, { recursive: true, force: true });
          else await rm(artifactPath, { force: true });
          // 兜底删完后，尽力把宿主归档集里的残留 id 摘掉，别让它挂在「已归档」列表里
          if (registry !== undefined && typeof registry.unarchiveSession === "function" && Array.isArray(registry.archivedSessionIds) && registry.archivedSessionIds.includes(sessionId)) {
            try { await registry.unarchiveSession(sessionId); } catch {}
          }
          deleted = [sessionId];
          method = "self";
        }
      } catch (error) {
        if (recycleId !== null) { try { await rm(join(recycleRoot(), recycleId), { recursive: true, force: true }); } catch {} }
        if (error instanceof BadRequestError) throw error;
        throw new BadRequestError(`删除失败：${error?.message ?? String(error)}`);
      }
      return { sessionId, method, deleted, recycled: recycleId !== null, recycleId, ...(hostDeleteError === null ? {} : { hostDeleteError }) };
    },
    async recycleList() {
      const cfg = await config();
      const days = recycleDaysOf(cfg);
      const autoPurge = cfg.recycleAutoPurge !== false;
      let entries = [];
      try { entries = await readdir(recycleRoot(), { withFileTypes: true }); } catch {}
      const items = [];
      const purged = [];
      const now = Date.now();
      for (const entry of entries) {
        if (!entry.isDirectory() || !RECYCLE_ID_RE.test(entry.name)) continue;
        const dir = join(recycleRoot(), entry.name);
        const meta = await readRecycleMeta(dir);
        if (meta === null) {
          if (autoPurge) { try { await rm(dir, { recursive: true, force: true }); purged.push(entry.name); } catch {} }
          continue;
        }
        const expiresAt = Number.isFinite(meta.expiresAt) && meta.expiresAt > 0
          ? meta.expiresAt
          : (Number.isFinite(meta.deletedAt) ? meta.deletedAt + days * 24 * 60 * 60 * 1000 : 0);
        if (autoPurge && expiresAt > 0 && now > expiresAt) {
          try { await rm(dir, { recursive: true, force: true }); purged.push(entry.name); continue; } catch {}
        }
        let bytes = 0;
        try { bytes = await dirBytes(dir); } catch {}
        items.push({
          recycleId: entry.name,
          sessionId: typeof meta.sessionId === "string" ? meta.sessionId : "",
          deletedAt: Number.isFinite(meta.deletedAt) ? meta.deletedAt : null,
          expiresAt,
          bytes,
          cwd: typeof meta.cwd === "string" ? meta.cwd : null,
          edge: meta.edge === null || meta.edge === undefined ? null : meta.edge,
          hasArtifact: meta.artifact?.stored === true
        });
      }
      items.sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0) || (a.recycleId < b.recycleId ? -1 : 1));
      return { days, autoPurge, items, purged };
    },
    async recycleRestore(payload) {
      const recycleId = requireString(payload, "recycleId");
      if (!RECYCLE_ID_RE.test(recycleId)) throw new BadRequestError("回收站条目不合法");
      const dir = join(recycleRoot(), recycleId);
      const meta = await readRecycleMeta(dir);
      if (meta === null) throw new BadRequestError("回收站条目不存在");
      const original = typeof meta.artifact?.originalPath === "string" ? resolve(meta.artifact.originalPath) : null;
      if (meta.artifact?.stored !== true || original === null) throw new BadRequestError("这条回收站记录没有保存会话文件，无法还原");
      if (!isSameOrInside(original, sessionsRoot())) throw new BadRequestError("会话文件原位置不在会话目录内，拒绝还原");
      if (await pathExists(original)) throw new BadRequestError("原位置已有同名文件，未覆盖");
      const stored = join(dir, "artifact.bin");
      if (!(await pathExists(stored))) throw new BadRequestError("回收站里的会话文件丢失");
      await mkdir(dirname(original), { recursive: true });
      await copyFile(stored, original);
      await rm(dir, { recursive: true, force: true });
      return { sessionId: typeof meta.sessionId === "string" ? meta.sessionId : "", restored: true, path: original };
    },
    async recyclePurge(payload) {
      const recycleId = typeof payload?.recycleId === "string" && payload.recycleId !== "" ? payload.recycleId : null;
      if (recycleId !== null) {
        if (!RECYCLE_ID_RE.test(recycleId)) throw new BadRequestError("回收站条目不合法");
        const dir = join(recycleRoot(), recycleId);
        if (!(await pathExists(dir))) throw new BadRequestError("回收站条目不存在");
        await rm(dir, { recursive: true, force: true });
        return { removed: 1 };
      }
      let removed = 0;
      let entries = [];
      try { entries = await readdir(recycleRoot(), { withFileTypes: true }); } catch {}
      for (const entry of entries) {
        if (!entry.isDirectory() || !RECYCLE_ID_RE.test(entry.name)) continue;
        try { await rm(join(recycleRoot(), entry.name), { recursive: true, force: true }); removed += 1; } catch {}
      }
      return { removed };
    },
    // ---- 0.7.1：整段会话导出为 Markdown（只读；读不到或空会话返回空串，不打 500） ----
    async exportSessionMarkdown(payload) {
      const sessionId = requireString(payload, "sessionId");
      if (!isSafeStorageSegment(sessionId)) throw new BadRequestError("会话 ID 不合法");
      let events;
      try { events = await eventsOf(sessionId); } catch { events = []; }
      return exportMarkdownOf(events, sessionId);
    },
    // ---- 0.4.0 分支对比：两条会话逐轮「提问 / 回答」并排对齐，标出共同前缀与分叉轮 ----
    async compareSessions(payload) {
      const leftId = requireString(payload, "leftSessionId");
      const rightId = requireString(payload, "rightSessionId");
      for (const id of [leftId, rightId]) {
        if (!isSafeStorageSegment(id)) throw new BadRequestError("会话 ID 不合法");
      }
      if (leftId === rightId) throw new BadRequestError("请选择两条不同的会话再对比");
      const readTranscript = async (id) => {
        let events;
        try { events = await eventsOf(id); }
        catch (error) { throw new BadRequestError(`读不到会话 ${id.slice(0, 24)} 的记录：${String(error?.message ?? error).slice(0, 120)}`); }
        return transcriptOf(events);
      };
      const [left, right] = await Promise.all([readTranscript(leftId), readTranscript(rightId)]);
      const l = left.turns;
      const r = right.turns;
      let diffIndex = 0;
      while (diffIndex < l.length && diffIndex < r.length && l[diffIndex].prompt === r[diffIndex].prompt && l[diffIndex].prompt !== "") diffIndex += 1;
      const identical = diffIndex === l.length && diffIndex === r.length;
      const divergenceTurn = identical ? null : (l[diffIndex]?.turn ?? r[diffIndex]?.turn ?? null);
      // 关系（来自 lineage.json）：仅标注，不影响对比
      let relation = null;
      try {
        const data = await readLineage();
        const lr = data.edges.find((edge) => edge.child === rightId && edge.parent === leftId);
        const rl = data.edges.find((edge) => edge.child === leftId && edge.parent === rightId);
        if (lr !== undefined) relation = { kind: "left-parent", atSeq: lr.atSeq ?? null };
        else if (rl !== undefined) relation = { kind: "right-parent", atSeq: rl.atSeq ?? null };
      } catch {}
      return {
        left: { sessionId: leftId, turns: l, truncated: left.truncated },
        right: { sessionId: rightId, turns: r, truncated: right.truncated },
        sharedTurns: diffIndex,
        divergenceTurn,
        identical,
        relation
      };
    },
    // ---- 0.3.0 M7：时间线逐轮读数（只给 token / 耗时 / 改动文件；不算花费、不读价表） ----
    // events 给轮次窗口与 token usage（assistant/message.data.usage，可多步累加）；检查点快照给每轮改动文件。
    async timeline(payload) {
      const sessionId = requireString(payload, "sessionId");
      if (!isSafeStorageSegment(sessionId)) throw new BadRequestError("会话 ID 不合法");
      const events = await eventsOf(sessionId);
      const turnMap = new Map();
      const ensure = (n) => {
        if (!turnMap.has(n)) {
          turnMap.set(n, {
            turn: n, startSeq: null, endSeq: null, startedAt: null, endedAt: null, reason: null,
            usageSteps: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, total: 0, totalInconsistent: false
          });
        }
        return turnMap.get(n);
      };
      const finite = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
      for (const ev of Array.isArray(events) ? events : []) {
        if (ev === null || typeof ev !== "object") continue;
        const data = ev.data ?? {};
        if (ev.type === "turn/start" && Number.isInteger(data.turn)) {
          const row = ensure(data.turn);
          if (row.startSeq === null && Number.isInteger(ev.seq)) row.startSeq = ev.seq;
          if (row.startedAt === null && finite(ev.time) !== null) row.startedAt = ev.time;
        } else if (ev.type === "turn/end" && Number.isInteger(data.turn)) {
          const row = ensure(data.turn);
          if (Number.isInteger(ev.seq)) row.endSeq = ev.seq;
          if (finite(ev.time) !== null) row.endedAt = ev.time;
          if (row.reason === null && typeof data.reason?.kind === "string") row.reason = data.reason.kind;
        } else if (ev.type === "assistant/message" && Number.isInteger(data.turn)) {
          const row = ensure(data.turn);
          const usage = data.usage;
          if (usage !== null && typeof usage === "object") {
            const input = finite(usage.inputTokens);
            const output = finite(usage.outputTokens);
            const cacheRead = finite(usage.cacheReadTokens) ?? 0;
            const cacheWrite = finite(usage.cacheWriteTokens) ?? 0;
            const reasoning = finite(usage.reasoningTokens) ?? 0;
            const total = finite(usage.totalTokens);
            if (input !== null || output !== null || total !== null) {
              row.usageSteps += 1;
              row.input += input ?? 0;
              row.output += output ?? 0;
              row.cacheRead += cacheRead;
              row.cacheWrite += cacheWrite;
              row.reasoning += reasoning;
              if (total !== null && input !== null && output !== null && total !== input + output) row.totalInconsistent = true;
              row.total += total ?? ((input ?? 0) + (output ?? 0));
            }
          }
        }
      }
      // 每轮改动文件：拿该会话检查点快照和上一份快照逐个文件比 sha
      let changes = new Map();
      const dir = join(storageRoot(), sessionId);
      if (await pathExists(dir)) {
        const liveStore = stores.get(sessionId);
        const reader = liveStore ?? new CheckpointStore(dir, dir, { logger: ctx.logger });
        await reader.loadBaseline();
        await reader.loadTurns();
        const snapshots = new Map();
        if (reader.baseline !== undefined && reader.baseline !== null) snapshots.set(0, reader.baseline);
        for (const cp of reader.turns.values()) snapshots.set(cp.turn, cp);
        const sortedTurns = [...snapshots.keys()].filter((n) => n > 0).sort((a, b) => a - b);
        const previousOf = (turn) => {
          let best = snapshots.get(0);
          for (const n of sortedTurns) if (n < turn && snapshots.has(n)) best = snapshots.get(n);
          return best;
        };
        for (const turn of sortedTurns) {
          const cp = snapshots.get(turn);
          const prev = previousOf(turn);
          const prevFiles = prev?.files ?? {};
          const files = cp?.files ?? {};
          const current = { added: [], modified: [], deleted: [] };
          for (const [rel, file] of Object.entries(files)) {
            const before = prevFiles[rel];
            if (before === undefined) current.added.push(rel);
            else if (before.sha !== file.sha) current.modified.push(rel);
          }
          for (const rel of Object.keys(prevFiles)) if (files[rel] === undefined) current.deleted.push(rel);
          current.added.sort(); current.modified.sort(); current.deleted.sort();
          changes.set(turn, current);
        }
      }
      const turns = [...turnMap.values()].sort((a, b) => a.turn - b.turn).slice(-200).map((row) => {
        const change = changes.get(row.turn);
        const reported = row.usageSteps > 0;
        return {
          turn: row.turn,
          startSeq: row.startSeq,
          endSeq: row.endSeq,
          startedAt: row.startedAt,
          endedAt: row.endedAt,
          durationMs: row.startedAt !== null && row.endedAt !== null && row.endedAt >= row.startedAt ? row.endedAt - row.startedAt : null,
          reason: row.reason,
          usageReported: reported,
          usageSteps: row.usageSteps,
          tokens: reported ? {
            input: row.input,
            output: row.output,
            cacheRead: row.cacheRead,
            cacheWrite: row.cacheWrite,
            reasoning: row.reasoning,
            total: row.total,
            totalInconsistent: row.totalInconsistent
          } : null,
          hasCheckpoint: change !== undefined,
          changedFiles: change === undefined ? { added: [], modified: [], deleted: [], total: 0 } : {
            added: change.added,
            modified: change.modified,
            deleted: change.deleted,
            total: change.added.length + change.modified.length + change.deleted.length
          }
        };
      });
      return { sessionId, turns, truncated: turnMap.size > turns.length, usageReported: turns.some((t) => t.usageReported) };
    }
  };

  ctx.effect(() => ctx.webServer.register({
    kind: "prefix",
    path: "/dsh-ngplus/api",
    // 0.3.x: "required" is the default policy; the WebServer runs the
    // webserver/authorize waterfall (token cookie check) before this handler
    // and hands us the admitted Peer as the third argument. Fail closed if the
    // host ever calls us without one.
    auth: "required",
    handler: async (req, res, peer) => {
      if (peer === undefined || peer === null) {
        sendJson(res, 503, { ok: false, error: { code: "unavailable", message: "admission peer unavailable" } });
        return;
      }
      if (req.method !== "POST") { sendJson(res, 405, { ok: false, error: { code: "method-error", message: "method not allowed" } }); return; }
      const url = new URL(req.url ?? "/", "http://dsh.internal");
      const method = url.pathname.startsWith("/dsh-ngplus/api/") ? url.pathname.slice("/dsh-ngplus/api/".length) : undefined;
      if (method === undefined || method.includes("/")) { sendJson(res, 404, { ok: false, error: { code: "not-found", message: "unknown method" } }); return; }
      const handler = Object.hasOwn(api, method) ? api[method] : undefined;
      if (handler === undefined) { sendJson(res, 404, { ok: false, error: { code: "not-found", message: `unknown method "${method}"` } }); return; }
      try {
        const payload = await readJsonBody(req);
        sendJson(res, 200, { ok: true, value: await handler(payload) });
      } catch (error) {
        if (error instanceof BadRequestError) {
          sendJson(res, 400, { ok: false, error: { code: "bad-request", message: error.message } });
          return;
        }
        sendError(res, error);
      }
    }
  }), "dsh-ngplus: /dsh-ngplus/api routes");

  // 0.3.0 导出 / 导入：二进制 ZIP 不走 JSON API（响应/请求体不是 JSON）。
  ctx.effect(() => ctx.webServer.register({
    kind: "prefix",
    path: "/dsh-ngplus/transfer",
    auth: "required",
    handler: async (req, res, peer) => {
      if (peer === undefined || peer === null) {
        sendJson(res, 503, { ok: false, error: { code: "unavailable", message: "admission peer unavailable" } });
        return;
      }
      const url = new URL(req.url ?? "/", "http://dsh.internal");
      const tail = url.pathname.startsWith("/dsh-ngplus/transfer/") ? url.pathname.slice("/dsh-ngplus/transfer/".length) : undefined;
      try {
        if (tail === "export") {
          if (req.method !== "GET") { sendJson(res, 405, { ok: false, error: { code: "method-error", message: "method not allowed" } }); return; }
          const cfg = await config();
          if (cfg.archive === false) throw new BadRequestError("存档模块已关闭（可在二周目设置里打开）");
          // 导出同样串行化：并发导出会各自在内存里整包构 ZIP，避免内存峰值叠加。
          const { buffer } = await runTransfer(() => buildExportZip());
          const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
          res.statusCode = 200;
          res.setHeader("content-type", "application/zip");
          res.setHeader("content-length", String(buffer.length));
          res.setHeader("cache-control", "no-store");
          res.setHeader("content-disposition", `attachment; filename="dsh-ngplus-export-${stamp}.zip"`);
          res.end(buffer);
          return;
        }
        if (tail === "import") {
          if (req.method !== "POST") { sendJson(res, 405, { ok: false, error: { code: "method-error", message: "method not allowed" } }); return; }
          const cfg = await config();
          if (cfg.archive === false) throw new BadRequestError("存档模块已关闭（可在二周目设置里打开）");
          const raw = await readRawBody(req, MAX_TRANSFER_BYTES);
          if (raw.length === 0) throw new BadRequestError("请求体为空：请上传导出包 .zip");
          const dryRun = url.searchParams.get("dryRun") === "1";
          const value = await runTransfer(() => importExportZip(raw, { dryRun }));
          sendJson(res, 200, { ok: true, value });
          return;
        }
        sendJson(res, 404, { ok: false, error: { code: "not-found", message: "unknown transfer path" } });
      } catch (error) {
        if (error instanceof BadRequestError) { sendJson(res, 400, { ok: false, error: { code: "bad-request", message: error.message } }); return; }
        if (error instanceof PayloadTooLargeError) { sendJson(res, 413, { ok: false, error: { code: "too-large", message: error.message } }); return; }
        sendError(res, error);
      }
    }
  }), "dsh-ngplus: /dsh-ngplus/transfer routes");
}

export { apply, inject, name };
