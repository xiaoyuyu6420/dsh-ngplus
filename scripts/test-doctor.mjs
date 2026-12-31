#!/usr/bin/env node
// doctor.mjs 单测：mkdtemp 隔离造数据，逐项断言报告与退出码。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOCTOR = path.join(REPO, "scripts", "doctor.mjs");
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
let pass = 0; let fail = 0;
function check(name, cond, detail = "") { if (cond) { pass += 1; } else { fail += 1; console.log(`FAIL ${name} ${detail}`); } }
function run(home, extra = []) {
  const r = spawnSync(process.execPath, [DOCTOR, "--home", home, "--json", ...extra], { encoding: "utf8" });
  let json = null; try { json = JSON.parse(r.stdout); } catch {}
  return { code: r.status, json, stderr: r.stderr };
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ngp-doctor-"));
const mk = (name) => { const h = path.join(tmp, name); fs.mkdirSync(h, { recursive: true }); return h; };
const root = (h) => path.join(h, "storages", "dsh-ngplus");
function healthy(name) {
  const h = mk(name); const r = root(h);
  const data = Buffer.from("hello ngplus\n"); const hash = sha(data);
  fs.mkdirSync(path.join(r, "s1", "blobs"), { recursive: true });
  fs.writeFileSync(path.join(r, "s1", "blobs", hash), data);
  fs.writeFileSync(path.join(r, "s1", "baseline.json"), JSON.stringify({ kind: "baseline", files: { "a.txt": { sha: hash, size: data.length } } }));
  fs.writeFileSync(path.join(r, "s1", "turn-1.json"), JSON.stringify({ turn: 1, files: { "a.txt": { sha: hash, size: data.length } } }));
  fs.writeFileSync(path.join(r, "config.json"), JSON.stringify({ archive: true }));
  fs.writeFileSync(path.join(r, "lineage.json"), JSON.stringify({ edges: [] }));
  const ad = path.join(r, "archives", "20261231-120000-abcd"); fs.mkdirSync(path.join(ad, "files", "sessions", "w", "s"), { recursive: true });
  fs.writeFileSync(path.join(ad, "files", "sessions", "w", "s", "log.jsonl"), "x\n");
  fs.writeFileSync(path.join(ad, "manifest.json"), JSON.stringify({ schema: 1, id: "20261231-120000-abcd", entries: [{ path: "sessions/w/s/log.jsonl", size: 2, sha256: sha(Buffer.from("x\n")) }] }));
  return { h, r, hash };
}

// 1 空目录
{ const h = mk("empty"); const o = run(h); check("1 空目录 exit0 exists=false", o.code === 0 && o.json.exists === false, JSON.stringify(o)); }
// 2 健康
{ const { h } = healthy("healthy"); const o = run(h); check("2 健康 exit0", o.code === 0 && o.json.problems === 0 && o.json.checkpoints.sessions === 1 && o.json.checkpoints.snapshots === 2 && o.json.archives.ok === 1 && o.json.config === "ok" && o.json.lineage === "ok", JSON.stringify(o.json)); }
// 3 缺 blob
{ const { h, r, hash } = healthy("missing"); fs.rmSync(path.join(r, "s1", "blobs", hash)); const o = run(h); check("3 缺 blob exit2 且报告 missingBlobs", o.code === 2 && o.json.checkpoints.missingBlobs.length === 1 && o.json.checkpoints.missingBlobs[0].sha === hash, JSON.stringify(o.json)); }
// 4 blob 内容不符
{ const { h, r, hash } = healthy("corrupt"); fs.writeFileSync(path.join(r, "s1", "blobs", hash), "tampered"); const o = run(h); check("4 blob 内容不符 exit2", o.code === 2 && o.json.checkpoints.corruptBlobs.includes(hash), JSON.stringify(o.json)); }
// 5 检查点 JSON 损坏
{ const { h, r } = healthy("badj"); fs.writeFileSync(path.join(r, "s1", "turn-2.json"), "{oops"); const o = run(h); check("5 检查点损坏 exit2", o.code === 2 && o.json.checkpoints.corruptFiles.includes("turn-2.json"), JSON.stringify(o.json)); }
// 6 存档被改
{ const { h, r } = healthy("arch"); fs.writeFileSync(path.join(r, "archives", "20261231-120000-abcd", "files", "sessions", "w", "s", "log.jsonl"), "y\n"); const o = run(h); check("6 存档篡改 exit2 archives.bad", o.code === 2 && o.json.archives.bad.length === 1 && o.json.archives.bad[0].issues[0].includes("sha256"), JSON.stringify(o.json.archives)); }
// 7 孤儿 blob 与 --fix
{ const { h, r } = healthy("orphan"); const old = path.join(r, "s1", "blobs", "a".repeat(64)); fs.writeFileSync(old, "orphan"); const past = new Date(Date.now() - 2 * 3600_000); fs.utimesSync(old, past, past);
  const o1 = run(h); check("7a 孤儿 blob 不算问题 exit0", o1.code === 0 && o1.json.orphans.some((x) => x.path === old), JSON.stringify(o1.json.orphans));
  const fresh = path.join(r, "s1", "blobs", "b".repeat(64)); fs.writeFileSync(fresh, "fresh");
  const o2 = run(h, ["--fix"]); check("7b --fix 删旧留新", o2.code === 0 && !fs.existsSync(old) && fs.existsSync(fresh) && o2.json.fixed.some((p) => p === old), JSON.stringify(o2.json)); }
// 8 config 坏
{ const { h, r } = healthy("badcfg"); fs.writeFileSync(path.join(r, "config.json"), "[1,"); const o = run(h); check("8 config 损坏 exit2", o.code === 2 && o.json.config === "bad", JSON.stringify(o.json)); }
// 9 --home 缺参数
{ const r = spawnSync(process.execPath, [DOCTOR, "--home"], { encoding: "utf8" }); check("9 --home 缺参数 exit1", r.status === 1, `status=${r.status}`); }
// 10 .tmp 与半成品临时目录
{ const { h, r } = healthy("tmp"); fs.writeFileSync(path.join(r, "config.json.tmp"), "x"); fs.mkdirSync(path.join(r, ".s1.ngplus-restore-1234"), { recursive: true });
  const o = run(h, ["--fix"]); check("10 --fix 清 .tmp 与 restore 临时目录", o.code === 0 && !fs.existsSync(path.join(r, "config.json.tmp")) && !fs.existsSync(path.join(r, ".s1.ngplus-restore-1234")), JSON.stringify(o.json)); }
// 11 人类可读输出
{ const { h } = healthy("human"); const r = spawnSync(process.execPath, [DOCTOR, "--home", h], { encoding: "utf8" }); check("11 文本输出含结论健康", r.status === 0 && r.stdout.includes("结论：健康"), r.stdout); }


// 12 damaged snapshot may reference a blob; --fix must preserve it.
{ const {h,r}=healthy("uncertain"); const blob=path.join(r,"s1","blobs","b".repeat(64)); fs.writeFileSync(blob,"unknown reference"); const old=new Date(Date.now()-3*3600000); fs.utimesSync(blob,old,old); fs.writeFileSync(path.join(r,"s1","turn-3.json"),"{bad"); const o=run(h,["--fix"]); check("12 corrupted snapshot conserves possible references",o.code===2&&fs.existsSync(blob)&&o.json.orphans.some(x=>x.reason==="引用不完整，保留"),JSON.stringify(o.json)); }
// 13 archive sha and duplicates must fail offline too.
{ const {h,r}=healthy("bad-manifest"); const file=path.join(r,"archives","20261231-120000-abcd","manifest.json"); const m=JSON.parse(fs.readFileSync(file,"utf8")); delete m.entries[0].sha256; m.entries.push({...m.entries[0]}); fs.writeFileSync(file,JSON.stringify(m)); const o=run(h); check("13 invalid archive manifest rejects",o.code===2&&o.json.archives.bad.length===1,JSON.stringify(o.json)); }

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`[test-doctor] 结果：${pass} 通过 / ${fail} 失败（共 ${pass + fail}）`);
process.exit(fail === 0 ? 0 : 1);
