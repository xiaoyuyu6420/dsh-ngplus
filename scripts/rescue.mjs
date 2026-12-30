#!/usr/bin/env node
// 二周目 NG+ · rescue —— 不启动 DSH 也能列出、校验、找回本地备份的独立小工具（单文件、零依赖）。
// 用法：
//   node scripts/rescue.mjs list
//   node scripts/rescue.mjs verify <存档 id>
//   node scripts/rescue.mjs restore <存档 id> --session <工作区>/<会话 id> [--out <目录>] [--force]
// 选项：
//   --home <目录>   指定 DSH 数据目录（默认取环境变量 DSH_HOME，否则 ~/.dsh）
//   --out <目录>    把会话写到 <目录>/sessions/<工作区>/<会话 id>/（演练用，不碰真实数据）
//   --force         目标目录已存在时先删除再写入（默认拒绝覆盖）
// 退出码：0 成功；1 用法错误/条目不存在；2 校验失败或写入失败。
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

const ARCHIVE_SCHEMA = 1;
const ID_RE = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{4,16}$/;

function homeDir(argv) {
  const flag = argv.indexOf("--home");
  if (flag !== -1 && typeof argv[flag + 1] === "string" && argv[flag + 1] !== "") return resolve(argv[flag + 1]);
  const env = process.env.DSH_HOME;
  if (env !== undefined && env.trim() !== "") return resolve(env);
  return join(homedir(), ".dsh");
}
const archivesRoot = (home) => join(home, "storages", "dsh-ngplus", "archives");
const archiveDir = (home, id) => join(archivesRoot(home), id);

function safeRel(rel) {
  if (typeof rel !== "string" || rel === "" || rel.startsWith("/") || rel.includes("\\") || rel.includes("\0")) return false;
  return rel.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !/^[A-Za-z]:/.test(part));
}
function safeSeg(seg) {
  return typeof seg === "string" && seg !== "" && seg !== "." && seg !== ".." && !/[/\\\0]/.test(seg) && !/^[A-Za-z]:/.test(seg)
    && seg.toLowerCase() !== "session.lock";
}

async function sha256Of(path) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

async function loadManifest(home, id) {
  if (!ID_RE.test(id)) throw new Error(`存档 id 不合法：${id}`);
  const dir = archiveDir(home, id);
  const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
  if (manifest === null || typeof manifest !== "object") throw new Error("manifest.json 不是对象");
  if (manifest.schema !== ARCHIVE_SCHEMA) throw new Error(`不支持的存档 schema：${manifest.schema}`);
  if (manifest.id !== id) throw new Error(`manifest.id（${manifest.id}）与目录不一致`);
  if (!Array.isArray(manifest.entries)) throw new Error("manifest.entries 缺失");
  return { dir, manifest };
}

async function cmdList(home) {
  let names;
  try { names = await readdir(archivesRoot(home)); } catch { console.log("还没有任何备份。"); return 0; }
  const rows = [];
  for (const id of names.sort()) {
    if (!ID_RE.test(id)) continue;
    try {
      const { manifest } = await loadManifest(home, id);
      rows.push({ id, label: manifest.label ?? "", createdAt: manifest.createdAt ?? "", files: manifest.entries.length, bytes: manifest.entries.reduce((n, e) => n + (Number(e.size) || 0), 0) });
    } catch (error) {
      rows.push({ id, label: `（损坏：${error.message}）`, createdAt: "", files: -1, bytes: 0 });
    }
  }
  if (rows.length === 0) { console.log("还没有任何备份。"); return 0; }
  console.log("id | 创建时间 | 条目数 | 体积 | 标签");
  for (const r of rows) console.log(`${r.id} | ${r.createdAt} | ${r.files < 0 ? "损坏" : r.files} | ${(r.bytes / 1024).toFixed(1)} KiB | ${r.label}`);
  return 0;
}

async function verifyOne(home, id) {
  const { dir, manifest } = await loadManifest(home, id);
  const problems = [];
  for (const e of manifest.entries) {
    if (!e || !safeRel(e.path)) { problems.push(`非法路径：${JSON.stringify(e?.path)}`); continue; }
    const target = resolve(dir, "files", e.path);
    const relToFiles = relative(resolve(dir, "files"), target);
    if (relToFiles.startsWith("..") || isAbsolute(relToFiles)) { problems.push(`路径越界：${e.path}`); continue; }
    let info;
    try { info = await stat(target); } catch { problems.push(`缺少文件：${e.path}`); continue; }
    if (!info.isFile()) { problems.push(`不是普通文件：${e.path}`); continue; }
    if (Number.isFinite(e.size) && info.size !== e.size) { problems.push(`大小不符：${e.path}（清单 ${e.size}，实际 ${info.size}）`); continue; }
    if (typeof e.sha256 === "string" && e.sha256 !== "") {
      const actual = await sha256Of(target);
      if (actual !== e.sha256) problems.push(`sha256 不符：${e.path}`);
    }
  }
  return { dir, manifest, problems };
}

async function cmdVerify(home, id) {
  const { manifest, problems } = await verifyOne(home, id);
  if (problems.length > 0) {
    console.error(`校验失败：${id}（${problems.length} 处问题）`);
    for (const p of problems.slice(0, 30)) console.error(`  - ${p}`);
    return 2;
  }
  console.log(`校验通过：${id}，${manifest.entries.length} 个条目，${manifest.entries.reduce((n, e) => n + (Number(e.size) || 0), 0)} 字节。`);
  return 0;
}

function sessionsOf(manifest) {
  const out = new Map();
  for (const e of manifest.entries) {
    if (!safeRel(e.path)) continue;
    const parts = e.path.split("/");
    if (parts[0] !== "sessions" || parts.length < 4) continue;
    // 会话目录：sessions/<工作区>/<会话 id>/<文件...>
    const depth = 2;
    const key = parts.slice(1, 1 + depth).join(" ");
    const rel = parts.slice(1 + depth).join("/");
    if (!out.has(key)) out.set(key, []);
    out.get(key).push({ entry: e, rel });
  }
  return out;
}

async function cmdRestore(home, id, argv) {
  const { dir, manifest, problems } = await verifyOne(home, id);
  if (problems.length > 0) { console.error(`校验失败，拒绝找回：${problems[0]}（共 ${problems.length} 处）`); return 2; }
  const sessionFlag = argv.indexOf("--session");
  const wanted = sessionFlag !== -1 ? String(argv[sessionFlag + 1] ?? "").trim() : "";
  if (wanted === "") { console.error("缺少 --session <工作区>/<会话 id>；先用 list 查看 id，再单独确认会话路径。"); return 1; }
  const sessions = sessionsOf(manifest);
  let matchedKey = null;
  let matched = null;
  for (const [key, files] of sessions) {
    const [ws, sid] = key.split(" ");
    if (`${ws}/${sid}` === wanted || sid === wanted) { matchedKey = key; matched = files; break; }
  }
  if (matched === null) {
    console.error(`备份里找不到会话：${wanted}`);
    console.error("可找回的会话：");
    for (const key of sessions.keys()) { const [ws, sid] = key.split(" "); console.error(`  - ${ws}/${sid}`); }
    return 1;
  }
  const [ws, sid] = matchedKey.split(" ");
  if (!safeSeg(ws) || !safeSeg(sid)) { console.error("会话路径段非法，拒绝写入"); return 2; }
  const outFlag = argv.indexOf("--out");
  const base = outFlag !== -1 && typeof argv[outFlag + 1] === "string" && argv[outFlag + 1] !== "" ? resolve(argv[outFlag + 1]) : home;
  const target = join(base, "sessions", ws, sid);
  const force = argv.includes("--force");
  const existed = await stat(target).then(() => true, () => false);
  if (existed && !force) {
    console.error(`目标已存在，拒绝覆盖：${target}\n（演练请加 --out <空目录>；确认覆盖再加 --force）`);
    return 2;
  }
  if (existed) await rm(target, { recursive: true, force: true });
  let restored = 0;
  for (const { entry, rel } of matched) {
    if (!safeRel(rel)) continue;
    if (rel === "session.lock" || rel.split("/").some((p) => p === "session.lock")) continue;
    const source = resolve(dir, "files", entry.path);
    const dest = resolve(target, rel);
    if (relative(target, dest).startsWith("..")) continue;
    await mkdir(dirname(dest), { recursive: true });
    const tmp = `${dest}.ngp-rescue-${process.pid}.tmp`;
    await copyFile(source, tmp);
    await rename(tmp, dest);
    restored += 1;
  }
  console.log(`已找回：${ws}/${sid} → ${target}（${restored} 个文件）`);
  return 0;
}

async function main(argv) {
  const args = argv.slice(2);
  const cmd = args[0];
  const home = homeDir(args);
  if (cmd === "list") return await cmdList(home);
  if (cmd === "verify" && args[1]) return await cmdVerify(home, args[1]);
  if (cmd === "restore" && args[1]) return await cmdRestore(home, args[1], args);
  if (cmd === "--help" || cmd === "-h" || cmd === "help" || cmd === undefined) {
    console.log("用法：node scripts/rescue.mjs <list | verify <id> | restore <id> --session <工作区>/<会话 id> [--out <目录>] [--force]> [--home <数据目录>]");
    return cmd === undefined ? 1 : 0;
  }
  console.error(`未知命令或缺少参数：${args.join(" ")}`);
  return 1;
}

main(process.argv).then((code) => { process.exitCode = code; }).catch((error) => {
  console.error(`出错：${error?.message ?? error}`);
  process.exitCode = 2;
});
