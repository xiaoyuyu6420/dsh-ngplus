#!/usr/bin/env node
// 二周目 NG+ · doctor —— 不开 DSH 给数据做体检（单文件、零依赖、只读；--fix 只清可再生的垃圾）。
// 用法：
//   node scripts/doctor.mjs [--home <目录>] [--json] [--fix]
// 检查项：
//   - 检查点：baseline.json / turn-N.json 能否解析、引用的 blob 是否齐全、blob 内容 sha256 是否与文件名一致
//   - 孤儿 blob：没有任何检查点引用、且不是 1 小时内的新文件（--fix 会删除，与宿主启动清理同一口径）
//   - 存档：manifest.json 能否解析，entries 的文件是否存在、大小与 sha256 是否一致
//   - lineage.json / config.json：能否解析
// 选项：
//   --home <目录>   指定 DSH 数据目录（默认 DSH_HOME，否则 ~/.dsh）
//   --json          机器可读输出
//   --fix           清理 *.tmp、孤儿 blob（>1 小时）、半成品临时目录；其余问题只报告不修
// 退出码：0 健康；2 发现问题（--fix 后仍有问题同样返回 2）；1 用法错误。
import { readFile, readdir, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { inspectArchiveEntries, readArchiveFile, hashArchiveFile, checkedPath } from "../lib/archive-safety.js";

const ARGS = process.argv.slice(2);
if (ARGS.includes("--help") || ARGS.includes("-h")) { console.log("用法：node scripts/doctor.mjs [--home <目录>] [--json] [--fix]"); process.exit(0); }
const JSON_OUT = ARGS.includes("--json");
const FIX = ARGS.includes("--fix");
const homeFlag = ARGS.indexOf("--home");
if (homeFlag !== -1 && (typeof ARGS[homeFlag + 1] !== "string" || ARGS[homeFlag + 1] === "")) { console.error("--home 需要一个目录"); process.exit(1); }
const HOME = homeFlag !== -1 ? resolve(ARGS[homeFlag + 1]) : (process.env.DSH_HOME?.trim() ? resolve(process.env.DSH_HOME) : join(homedir(), ".dsh"));
const ROOT = join(HOME, "storages", "dsh-ngplus");
const RESERVED = new Set(["archives", "recycle", "exports", "config.json", "lineage.json"]);
const HEX64 = /^[0-9a-f]{64}$/;
const SEG = (s) => typeof s === "string" && s !== "" && s !== "." && s !== ".." && !/[/\\\0]/.test(s) && !/^[A-Za-z]:/.test(s);

const report = { home: HOME, root: ROOT, exists: false, checkpoints: { sessions: 0, snapshots: 0, referencedBlobs: 0, corruptFiles: [], missingBlobs: [], corruptBlobs: [] }, orphans: [], archives: { ok: 0, bad: [] }, config: "absent", lineage: "absent", fixed: [], problems: 0 };
const problem = (msg) => { report.problems += 1; report._issues ??= []; report._issues.push(msg); };

async function safeStat(abs) { try { return await stat(abs); } catch { return null; } }
async function sweepTmp(dir) {
  let names; try { names = await readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const e of names) {
    const abs = join(dir, e.name);
    if (e.isDirectory()) { if (e.name.endsWith(".tmp") || e.name.includes(".ngplus-restore-")) { await rm(abs, { recursive: true, force: true }); report.fixed.push(abs); } else if (!e.name.startsWith(".")) await sweepTmp(abs); }
    else if (e.name.endsWith(".tmp")) { await rm(abs, { force: true }); report.fixed.push(abs); }
  }
}

async function checkCheckpointDir(dir) {
  const referenced = new Set();
  const files = (await readdir(dir)).filter((n) => n === "baseline.json" || /^turn-\d+\.json$/.test(n));
  let complete = files.length > 0;
  for (const name of files) {
    let cp;
    try { cp = JSON.parse((await readArchiveFile(HOME, join(dir, name))).toString("utf8")); } catch { complete=false; report.checkpoints.corruptFiles.push(name); problem(`检查点 JSON 损坏：${dir}/${name}`); continue; }
    if (cp === null || typeof cp !== "object" || cp.files === null || typeof cp.files !== "object" || Array.isArray(cp.files)) { complete=false; report.checkpoints.corruptFiles.push(name); problem(`检查点缺少 files：${dir}/${name}`); continue; }
    report.checkpoints.snapshots += 1;
    for (const file of Object.values(cp.files)) {
      if (!file || typeof file!=="object" || (file.sha!==undefined && file.sha!==null && (typeof file.sha!=="string" || !HEX64.test(file.sha)))) { complete=false; problem(`检查点引用损坏：${dir}/${name}`); continue; }
      if (typeof file.sha === "string") referenced.add(file.sha);
    }
  }
  report.checkpoints.referencedBlobs += referenced.size;
  const blobsDir = join(dir, "blobs");
  let blobs = []; try { blobs = await readdir((await checkedPath(HOME,blobsDir,"directory")).path); } catch (e) { if(e.code!=="ENOENT") problem(`无法安全读取 blob 目录：${dir}`); }
  for (const sha of referenced) if (!blobs.includes(sha)) { report.checkpoints.missingBlobs.push({ dir, sha }); problem(`缺少 blob：${dir}/blobs/${sha}`); }
  for (const name of blobs) {
    if (!HEX64.test(name)) { report.orphans.push({ path: join(blobsDir, name), reason: "非 64 位 hash 文件名" }); continue; }
    if (!referenced.has(name)) { report.orphans.push({ path: join(blobsDir, name), reason: complete ? "未被引用" : "引用不完整，保留" }); continue; }
    try { if ((await hashArchiveFile(HOME,join(blobsDir,name))).sha256 !== name) { report.checkpoints.corruptBlobs.push(name); problem(`blob 内容与 hash 不符：${dir}/blobs/${name}`); } } catch { report.checkpoints.missingBlobs.push({ dir, sha: name }); problem(`无法安全读取 blob：${dir}/${name}`); }
  }
}

async function checkArchives() {
  const root = join(ROOT, "archives");
  let names; try { names = await readdir(root); } catch { return; }
  for (const id of names) {
    const dir = join(root, id);
    try {
      await checkedPath(HOME, dir, "directory");
      const manifest = JSON.parse((await readArchiveFile(HOME, join(dir, "manifest.json"))).toString("utf8"));
      if (manifest === null || typeof manifest !== "object" || manifest.schema !== 1 || manifest.id !== id || !Array.isArray(manifest.entries)) throw new Error("manifest 不一致");
      const {valid, issues} = inspectArchiveEntries(manifest.entries);
      const bad = issues.map(key => `清单损坏 ${key}`);
      for (const entry of valid) {
        const abs = join(dir, "files", ...entry.path.split("/"));
        let actual;
        try { actual=await hashArchiveFile(HOME, abs); } catch { bad.push(`无法安全读取 ${entry.path}`); continue; }
        if (actual.size !== entry.size) { bad.push(`大小不符 ${entry.path}`); continue; }
        if (actual.sha256 !== entry.sha256) bad.push(`sha256 不符 ${entry.path}`);
      }
      if (bad.length > 0) { report.archives.bad.push({ id, issues: bad }); problem(`存档 ${id} 校验失败：${bad[0]}`); } else report.archives.ok += 1;
    } catch (e) { report.archives.bad.push({ id, issues: [String(e?.message ?? e)] }); problem(`存档 ${id} 无法读取：${e?.message ?? e}`); }
  }
}

async function main() {
  try { await checkedPath(HOME,ROOT,"directory"); report.exists=true; } catch(e) {
    if(e.code!=="ENOENT") problem("二周目数据目录不是安全的本地目录，未读取或修复");
    finish(); return;
  }
  const entries = await readdir(ROOT, { withFileTypes: true });
  for (const e of entries) {
    const abs = join(ROOT, e.name);
    if (e.name.endsWith(".tmp")) { report.orphans.push({ path: abs, reason: "临时文件" }); continue; }
    if (e.name === "archives" || e.name === "recycle" || e.name === "exports" || e.name.startsWith(".")) continue;
    if (e.isDirectory()) {
      if (!SEG(e.name)) { report.orphans.push({ path: abs, reason: "非法目录名" }); continue; }
      report.checkpoints.sessions += 1;
      await checkCheckpointDir(abs);
      continue;
    }
    if (e.name === "config.json" || e.name === "lineage.json") {
      try { const parsed = JSON.parse(await readFile(abs, "utf8")); if (parsed === null || typeof parsed !== "object") throw new Error("不是对象"); report[e.name === "config.json" ? "config" : "lineage"] = "ok"; }
      catch (err) { report[e.name === "config.json" ? "config" : "lineage"] = "bad"; problem(`${e.name} 无法解析：${err?.message ?? err}`); }
    }
  }
  await checkArchives();
  if (FIX) {
    await sweepTmp(ROOT);
    const now = Date.now();
    for (const item of report.orphans) {
      try {
        const info = await safeStat(item.path); if (info === null) continue;
        if (item.reason === "临时文件" || (item.reason === "未被引用" && now - info.mtimeMs >= 3600_000)) { await rm(item.path, { recursive: true, force: true }); report.fixed.push(item.path); }
      } catch {}
    }
    report.problems = 0; report._issues = [];
    await recompute();
  }
  finish();
}

async function recompute() {
  // --fix 之后重新体检一次，退出码以修复后的状态为准
  const saved = JSON.stringify(report.fixed);
  Object.assign(report, { checkpoints: { sessions: 0, snapshots: 0, referencedBlobs: 0, corruptFiles: [], missingBlobs: [], corruptBlobs: [] }, orphans: [], archives: { ok: 0, bad: [] }, config: "absent", lineage: "absent", fixed: [], problems: 0, _issues: [] });
  await mainNoFix();
  report.fixed = JSON.parse(saved);
}
async function mainNoFix() {
  const entries = await readdir(ROOT, { withFileTypes: true });
  for (const e of entries) {
    const abs = join(ROOT, e.name);
    if (e.name === "archives" || e.name === "recycle" || e.name === "exports" || e.name.startsWith(".")) continue;
    if (e.isDirectory()) { report.checkpoints.sessions += 1; await checkCheckpointDir(abs); continue; }
    if (e.name === "config.json" || e.name === "lineage.json") {
      try { const parsed = JSON.parse(await readFile(abs, "utf8")); if (parsed === null || typeof parsed !== "object") throw new Error("不是对象"); report[e.name === "config.json" ? "config" : "lineage"] = "ok"; }
      catch (err) { report[e.name === "config.json" ? "config" : "lineage"] = "bad"; problem(`${e.name} 无法解析：${err?.message ?? err}`); }
    }
  }
  await checkArchives();
}

function finish() {
  const issues = report._issues ?? []; delete report._issues;
  if (JSON_OUT) { console.log(JSON.stringify({ ...report, issues }, null, 2)); }
  else {
    console.log(`二周目体检：${report.exists ? report.root : `${report.root}（尚无数据目录）`}`);
    console.log(`  检查点会话 ${report.checkpoints.sessions} 个 / 快照 ${report.checkpoints.snapshots} 份 / 引用 blob ${report.checkpoints.referencedBlobs} 个`);
    console.log(`  存档 ${report.archives.ok} 份完好${report.archives.bad.length ? `，${report.archives.bad.length} 份有问题` : ""}；config=${report.config}，lineage=${report.lineage}`);
    if (report.orphans.length) console.log(`  可清理项 ${report.orphans.length} 个${FIX ? "（--fix 已按规则清理）" : "（加 --fix 清理临时文件与 >1 小时的孤儿 blob）"}`);
    if (report.fixed.length) console.log(`  已清理 ${report.fixed.length} 项`);
    if (issues.length === 0) console.log("结论：健康。"); else { console.log(`发现 ${issues.length} 个问题：`); for (const m of issues.slice(0, 30)) console.log(`  - ${m}`); }
  }
  process.exitCode = report.problems > 0 ? 2 : 0;
}

main().catch((e) => { console.error(`doctor 出错：${e?.message ?? e}`); process.exit(2); });
