#!/usr/bin/env node
/**
 * dsh-ngplus 0.2.0 存档模块真机闭环（e2e）：
 *
 *   隔离 DSH_HOME/HOME → pnpm pack → dsh plugin --profile web add <tarball>
 *   → dsh web --no-open --port <free> → token→cookie → 插件 HTTP API 断言存档闭环、
 *     模块开关、保留份数、同装检测。所有磁盘副作用都在 mkdtemp 出来的隔离 home 里，
 *     结束即删（--keep 除外）；不碰真实 ~/.dsh、不装 desktop profile、不重启用户正在用的 DSH。
 *
 * 覆盖三段（每段一次独立 boot，config 缓存随进程生命周期，开关/上限必须在新进程里复验）：
 *   A. 存档闭环：造会话/设置/技能 → 创建 → 浏览/明细 → 校验全绿 → 篡改归档文件后
 *      校验/演练必须报失败 → 还原原 bytes → 隔离演练 → 单会话找回（新目标成功；目标已存在
 *      拒绝覆盖；归档里没有的会话拒绝）→ 删除 → 重复删除拒绝。
 *   B. 模块开关：config archive=false 时 create/drill/restoreSession 被拒（400）；
 *      setArchiveEnabled 打开后可重建，且不丢 config.json 里的其它键。
 *   C. 保留份数 + 同装检测：maxArchives=2 建 3 份，最旧被剪掉且返回 pruned；
 *      profile 仅声明 Rewind 依赖（未启用）时，NG+ 不误退让；实际同装由 e2e-turn 生命周期覆盖。
 *
 * 零依赖（Node 内置 fetch / fs / net），不使用真实凭据。
 *
 * 用法：
 *   node scripts/e2e-archive.mjs                # 全自动；环境缺依赖时 SKIP 并退出 0
 *   node scripts/e2e-archive.mjs --fail-on-skip # CI：SKIP 也算失败（退出 1）
 *   node scripts/e2e-archive.mjs --keep        # 保留临时 DSH_HOME / boot.log
 *   node scripts/e2e-archive.mjs --port 45871  # 指定首个端口（后续段自动另挑空闲端口）
 *
 * 退出码：0 = 全部断言通过（或环境性 SKIP）；1 = 真实断言失败/致命错误。
 */

import { spawn, spawnSync } from "./e2e-exec.mjs";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const zipMod = await import(pathToFileURL(path.join(REPO, "lib", "zip.js")).href);
const ARGS = process.argv.slice(2);
const FAIL_ON_SKIP = ARGS.includes("--fail-on-skip");
const KEEP = ARGS.includes("--keep");
const PORT_ARG = (() => {
  const i = ARGS.indexOf("--port");
  return i >= 0 ? Number(ARGS[i + 1]) : undefined;
})();

const DSH_BIN_CANDIDATES = [
  process.env.DSH_BIN,
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh",
  "dsh",
].filter(Boolean);

const PLUGIN_NAME = "@xiaoyuyu6420/dsh-ngplus";
const REWIND_NAME = "@xiaoyuyu6420/dsh-rewind";
const BOOT_TIMEOUT_MS = 120_000;

const results = [];
let skipped = null;
let bootProc = null;
let bootLogPath = null;
let bootLogStream = null;
let activePort = 0;
const homeDirs = [];
let packDir = null;

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? "✅" : "❌"} ${name}${!ok && detail ? ` — ${detail}` : ""}`);
  return ok;
}

function warn(name, detail = "") {
  console.log(`  ⚠️  ${name}${detail ? ` — ${detail}` : ""}`);
}

function skip(reason) {
  skipped = reason;
  console.log(`\n[e2e-archive] SKIP（环境性，不计为断言失败）：${reason}`);
  return 0;
}

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { encoding: "utf8", timeout: 240_000, maxBuffer: 32 << 20, ...opts });
  return {
    status: result.status,
    signal: result.signal,
    ok: result.status === 0,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  };
}

function tail(text, lines = 30) {
  return String(text ?? "").split("\n").slice(-lines).join("\n");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findDshCli() {
  for (const candidate of DSH_BIN_CANDIDATES) {
    const result = spawnSync(candidate, ["--version"], { encoding: "utf8", timeout: 30_000 });
    if (result.status === 0) return { bin: candidate, version: (result.stdout || "").trim() };
  }
  return undefined;
}

/** 隔离环境：自己的 HOME/DSH_HOME，清掉宿主注入的 DSH_* 与会话变量。 */
function isolatedEnv(home) {
  const env = { ...process.env, DSH_HOME: home, HOME: home, USERPROFILE: home };
  for (const key of Object.keys(env)) {
    if (key === "DSH_HOME") continue;
    if (key.startsWith("DSH_")) delete env[key];
  }
  return env;
}

function freePort() {
  return new Promise((resolvePromise, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolvePromise(port));
    });
  });
}

function storageRoot(home) { return path.join(home, "storages", "dsh-ngplus"); }
function archivesRoot(home) { return path.join(storageRoot(home), "archives"); }
function configPath(home) { return path.join(storageRoot(home), "config.json"); }

function readConfig(home) {
  try { return JSON.parse(fs.readFileSync(configPath(home), "utf8")); } catch { return {}; }
}

/** 合并写回 config.json（不丢已有键），供预置开关/上限用。 */
function writeConfig(home, patch) {
  const merged = { ...readConfig(home), ...patch };
  fs.mkdirSync(storageRoot(home), { recursive: true });
  fs.writeFileSync(configPath(home), JSON.stringify(merged, null, 2));
}

function dumpBootLog(reason) {
  try {
    const text = fs.readFileSync(bootLogPath, "utf8");
    console.error(`\n[e2e-archive] boot 日志（${reason}）最后 40 行:\n${tail(text, 40)}`);
  } catch (error) {
    console.error(`[e2e-archive] boot 日志不可读：${error.message}`);
  }
}

// ---------------------------------------------------------------------------
// boot 生命周期
// ---------------------------------------------------------------------------

function startBoot(dshBin, port, home) {
  bootLogPath = path.join(home, "boot.log");
  bootLogStream = fs.createWriteStream(bootLogPath);
  bootProc = spawn(dshBin, ["web", "--no-open", "--port", String(port)], {
    cwd: home,
    env: isolatedEnv(home),
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  bootProc.stdout.pipe(bootLogStream);
  bootProc.stderr.pipe(bootLogStream);
  bootProc.unref();
}

async function stopBoot() {
  if (bootProc === null) return;
  const proc = bootProc;
  bootProc = null;
  try {
    if (process.platform !== "win32") process.kill(-proc.pid, "SIGTERM");
    else proc.kill();
  } catch { /* 已退出 */ }
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const alive = proc.exitCode === null && proc.signalCode === null;
    if (!alive) break;
    await sleep(150);
  }
  if (proc.exitCode === null && proc.signalCode === null) {
    try {
      if (process.platform !== "win32") process.kill(-proc.pid, "SIGKILL");
      else proc.kill("SIGKILL");
    } catch { /* 已退出 */ }
  }
  for (let i = 0; i < 20; i += 1) {
    try {
      await fetch(`http://127.0.0.1:${activePort}`, { signal: AbortSignal.timeout(300) });
      await sleep(150);
    } catch { break; }
  }
  bootLogStream?.end();
}

async function waitBoot(base, timeoutMs = BOOT_TIMEOUT_MS) {
  const deadline = Date.now() + timeoutMs;
  let token = "";
  let lastError = "";
  while (Date.now() < deadline) {
    if (bootProc !== null && bootProc.exitCode !== null) {
      dumpBootLog(`提前退出 code ${bootProc.exitCode}`);
      throw new Error(`dsh web 提前退出（code ${bootProc.exitCode}）——见上方 boot 日志`);
    }
    try {
      const log = fs.readFileSync(bootLogPath, "utf8");
      const match = log.match(/dsh web: \S+\?token=(\S+)/);
      if (match !== null) token = match[1];
    } catch { /* 日志尚未写入 */ }
    try {
      const response = await fetch(token === "" ? base : `${base}/?token=${token}`, {
        redirect: "manual",
        signal: AbortSignal.timeout(2000),
      });
      if (response.ok) return { response, token, cookie: "" };
      if (response.status === 303 && token !== "") {
        const cookies = response.headers.getSetCookie?.() ?? [];
        const jar = cookies.map((item) => item.split(";")[0]).join("; ");
        const page = await fetch(base, { headers: jar === "" ? {} : { cookie: jar }, signal: AbortSignal.timeout(2000) });
        if (page.ok) return { response: page, token, cookie: jar };
      }
      lastError = `HTTP ${response.status}`;
    } catch (error) {
      lastError = error.message;
    }
    await sleep(500);
  }
  dumpBootLog(`等待超时（${timeoutMs / 1000}s）`);
  throw new Error(`boot 超时：${timeoutMs / 1000}s 内未在 ${base} 就绪（最后探测：${lastError}）`);
}

async function bootOnce(home, dshBin) {
  activePort = PORT_ARG ?? (await freePort());
  const base = `http://127.0.0.1:${activePort}`;
  console.log(`[e2e-archive] 启动 dsh web --no-open --port ${activePort}（隔离 HOME=${home}）...`);
  startBoot(dshBin, activePort, home);
  const boot = await waitBoot(base);
  return { base, cookie: boot.cookie, port: activePort };
}

// ---------------------------------------------------------------------------
// 插件 HTTP API
// ---------------------------------------------------------------------------

async function pluginApi(base, cookie, method, payload, timeoutMs = 30_000) {
  const response = await fetch(`${base}/dsh-ngplus/api/${method}`, {
    method: "POST",
    headers: { ...(cookie === "" ? {} : { cookie }), "content-type": "application/json" },
    body: JSON.stringify(payload ?? {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* 下面断言会报 */ }
  return { status: response.status, json, text };
}

/** 导出/导入走 /dsh-ngplus/transfer（二进制 ZIP，不走 JSON API）。 */
async function transferFetch(base, cookie, method, tail, body, timeoutMs = 60_000) {
  const response = await fetch(`${base}/dsh-ngplus/transfer/${tail}`, {
    method,
    headers: { ...(cookie === "" ? {} : { cookie }), ...(body === undefined ? {} : { "content-type": "application/zip" }) },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const buffer = Buffer.from(await response.arrayBuffer());
  let json;
  try { json = JSON.parse(buffer.toString("utf8")); } catch { /* binary / non-json */ }
  return { status: response.status, headers: response.headers, buffer, json };
}

// ---------------------------------------------------------------------------
// 夹具：在隔离 home 里造两条会话 + 设置 + 技能
// ---------------------------------------------------------------------------

const FIXTURE = {
  wsA: "ws-e2e-a",
  sidA: "sess-a-001",
  wsB: "ws-e2e-b",
  sidB: "sess-b-002",
  logA: "logdata-A-001\n",
  logB: "logdata-B-002\n",
  // 宿主 0.3/0.4 启动时会把根目录 legacy settings.yaml 迁移改名成 settings.yaml.imported
  // （dsh-settings 的 importLegacyDocument），夹具改用 settings.json，宿主不迁移它。
  settings: '{"theme":"dark","lang":"zh"}\n',
  skill: "# foo\n",
};

function plantFixtures(home) {
  const { wsA, sidA, wsB, sidB, logA, logB, settings, skill } = FIXTURE;
  const sessA = path.join(home, "sessions", wsA, sidA);
  const sessB = path.join(home, "sessions", wsB, sidB);
  fs.mkdirSync(sessA, { recursive: true });
  fs.mkdirSync(sessB, { recursive: true });
  fs.writeFileSync(path.join(sessA, "session.v4.jsonl.zstd"), logA);
  fs.writeFileSync(path.join(sessA, "session.lock"), "lock-a"); // 归档应跳过 lock
  fs.writeFileSync(path.join(sessB, "session.v4.jsonl.zstd"), logB);
  fs.writeFileSync(path.join(home, "settings.json"), settings);
  fs.mkdirSync(path.join(home, "skills", "foo"), { recursive: true });
  fs.writeFileSync(path.join(home, "skills", "foo", "SKILL.md"), skill);
}

function archiveDir(home, id) { return path.join(archivesRoot(home), id); }
function archiveFilesDir(home, id) { return path.join(archiveDir(home, id), "files"); }

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  console.log(`[e2e-archive] repo=${REPO}`);
  console.log(`[e2e-archive] node=${process.version} platform=${process.platform}`);

  // ---------- 0. 环境依赖 ----------
  const cli = findDshCli();
  if (cli === undefined) return skip(`找不到可用的 dsh CLI（候选：${DSH_BIN_CANDIDATES.join(", ")}）`);
  console.log(`[e2e-archive] dsh=${cli.bin} version=${cli.version}`);
  if (!/^0\.(3|4)\./.test(cli.version)) warn("dsh 版本不在 0.3.x / 0.4.x（本插件的适配范围）", cli.version);

  const pnpm = spawnSync("pnpm", ["--version"], { encoding: "utf8", timeout: 30_000 });
  if (pnpm.status !== 0) return skip("PATH 里找不到 pnpm（pnpm pack 需要）");
  console.log(`[e2e-archive] pnpm=${(pnpm.stdout || "").trim()}`);

  packDir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-ngplus-arc-pack-"));

  console.log("[e2e-archive] pnpm pack ...");
  const pack = run("pnpm", ["pack", "--pack-destination", packDir], { cwd: REPO });
  if (!pack.ok) {
    console.error(`[e2e-archive] pnpm pack 输出:\n${tail(pack.stdout + pack.stderr, 20)}`);
    return skip(`pnpm pack 失败（环境问题，非插件断言）：exit ${pack.status}`);
  }
  const tarball = path.join(packDir, fs.readdirSync(packDir).find((name) => name.endsWith(".tgz")));
  if (!tarball || !fs.existsSync(tarball)) return skip("pnpm pack 未产出 tarball");
  console.log(`[e2e-archive] tarball=${tarball}`);

  async function installPlugin(home) {
    const add = run(cli.bin, ["plugin", "--profile", "web", "add", tarball], {
      env: isolatedEnv(home),
      cwd: path.dirname(home),
    });
    const addOutput = `${add.stdout}\n${add.stderr}`;
    if (!add.ok) {
      console.error(`[e2e-archive] plugin add 输出:\n${tail(addOutput, 30)}`);
      if (/network|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ERR_PNPM_META_FETCH_FAIL|proxy|registry|offline|fetch/i.test(addOutput)) {
        throw new Error(`SKIP: dsh plugin add 因网络/registry 不可用失败（环境问题）：exit ${add.status}`);
      }
      throw new Error(`dsh plugin add 失败（非网络原因）：exit ${add.status}`);
    }
    const installedIndex = path.join(home, "profiles", "web", "node_modules", ...PLUGIN_NAME.split("/"), "index.js");
    check("插件装进隔离 web profile（index.js 落盘）", fs.existsSync(installedIndex), installedIndex);
  }

  // =========================================================================
  // A. 存档闭环：创建 → 浏览/明细 → 校验 → 篡改失败 → 演练 → 找回 → 删除
  // =========================================================================
  console.log("\n—— A. 存档闭环（默认开关） ——");
  const homeA = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-ngplus-arc-home-A-"));
  homeDirs.push(homeA);
  plantFixtures(homeA);
  await installPlugin(homeA);
  const bootA = await bootOnce(homeA, cli.bin);
  const A = bootA;

  // A1. status 基线
  const stA = await pluginApi(A.base, A.cookie, "status", {});
  check(
    "A1 status: archiveEnabled=true、coinstalled.rewind=false、返回数据目录",
    stA.status === 200 && stA.json?.ok === true
      && stA.json.value.archiveEnabled === true
      && stA.json.value.coinstalled?.rewind === false
      && typeof stA.json.value.dir === "string"
      && stA.json.value.dir.endsWith(path.join("storages", "dsh-ngplus")),
    `HTTP ${stA.status} body=${stA.text.slice(0, 240)}`,
  );

  // A2. 创建存档
  const created = await pluginApi(A.base, A.cookie, "archiveCreate", { label: "e2e-archive" });
  const aId = created.json?.value?.id;
  check(
    "A2 archiveCreate 200：id 合法、label/会话/设置/技能/文件计数齐全、pruned=[]",
    created.status === 200 && created.json?.ok === true
      && typeof aId === "string" && /^\d{8}-\d{6}-[a-z0-9]{4}$/.test(aId)
      && created.json.value.label === "e2e-archive"
      && created.json.value.sessions === 2
      && created.json.value.settings >= 1
      && created.json.value.skills >= 1
      && created.json.value.files >= 4
      && Array.isArray(created.json.value.pruned) && created.json.value.pruned.length === 0,
    `HTTP ${created.status} body=${created.text.slice(0, 240)}`,
  );
  check(
    "A2 磁盘副作用：归档目录落盘 manifest.json + files/ 树",
    fs.existsSync(path.join(archiveDir(homeA, aId), "manifest.json"))
      && fs.existsSync(archiveFilesDir(homeA, aId)),
    `dir=${archiveDir(homeA, aId)}`,
  );

  // A3. 列表可见
  const listA = await pluginApi(A.base, A.cookie, "archiveList", {});
  check(
    "A3 archiveList enabled=true 且能看到刚建的存档",
    listA.status === 200 && listA.json?.value?.enabled === true
      && Array.isArray(listA.json.value.archives)
      && listA.json.value.archives.some((x) => x.id === aId),
    `HTTP ${listA.status} body=${listA.text.slice(0, 240)}`,
  );

  // A4. 明细：两条会话、设置、技能都对得上
  const detail = await pluginApi(A.base, A.cookie, "archiveDetail", { id: aId });
  const sessA = detail.json?.value?.sessions?.find((s) => s.workspace === FIXTURE.wsA && s.sessionId === FIXTURE.sidA);
  const sessB = detail.json?.value?.sessions?.find((s) => s.workspace === FIXTURE.wsB && s.sessionId === FIXTURE.sidB);
  check(
    "A4 archiveDetail: 两条会话 bytes 与源文件一致；settings/skills 含夹具条目",
    detail.status === 200 && sessA?.bytes === FIXTURE.logA.length && sessB?.bytes === FIXTURE.logB.length
      && (detail.json.value.settings ?? []).includes("settings.json")
      && (detail.json.value.skills ?? []).includes("foo/SKILL.md"),
    `HTTP ${detail.status} body=${detail.text.slice(0, 260)}`,
  );

  // A5. 新鲜存档校验全绿
  const verify0 = await pluginApi(A.base, A.cookie, "archiveVerify", { id: aId });
  check(
    "A5 archiveVerify 全绿（missing/mismatched 为空）",
    verify0.status === 200 && verify0.json?.value?.ok === true
      && verify0.json.value.missing.length === 0 && verify0.json.value.mismatched.length === 0,
    `HTTP ${verify0.status} body=${verify0.text.slice(0, 240)}`,
  );

  // A6. 篡改归档内 settings.json：校验与演练都必须如实报失败
  const archivedSettings = path.join(archiveFilesDir(homeA, aId), "settings", "settings.json");
  fs.writeFileSync(archivedSettings, '{"theme":"tampered"}\n');
  const badVerify = await pluginApi(A.base, A.cookie, "archiveVerify", { id: aId });
  check(
    "A6 篡改后 archiveVerify 报失败，mismatched 命中 settings/settings.json",
    badVerify.status === 200 && badVerify.json?.value?.ok === false
      && badVerify.json.value.mismatched.includes("settings/settings.json")
      && badVerify.json.value.missing.length === 0,
    `HTTP ${badVerify.status} body=${badVerify.text.slice(0, 240)}`,
  );
  const badDrill = await pluginApi(A.base, A.cookie, "archiveDrill", { id: aId });
  check(
    "A6 篡改后 archiveDrill 报失败，mismatched 命中 settings/settings.json",
    badDrill.status === 200 && badDrill.json?.value?.ok === false
      && badDrill.json.value.mismatched.includes("settings/settings.json"),
    `HTTP ${badDrill.status} body=${badDrill.text.slice(0, 240)}`,
  );

  // A7. 还原原 bytes 后校验恢复全绿
  fs.writeFileSync(archivedSettings, FIXTURE.settings);
  const verify1 = await pluginApi(A.base, A.cookie, "archiveVerify", { id: aId });
  check("A7 还原原 bytes 后 archiveVerify 重新全绿", verify1.json?.value?.ok === true
    && verify1.json.value.mismatched.length === 0, `body=${verify1.text.slice(0, 200)}`);

  // A8. 隔离演练：解到临时目录逐份复核后清理
  const drill = await pluginApi(A.base, A.cookie, "archiveDrill", { id: aId });
  check(
    "A8 archiveDrill 隔离演练通过：verified===files、sessions=2、无 mismatched",
    drill.status === 200 && drill.json?.value?.ok === true
      && drill.json.value.verified === drill.json.value.files
      && drill.json.value.sessions === 2
      && drill.json.value.mismatched.length === 0,
    `HTTP ${drill.status} body=${drill.text.slice(0, 240)}`,
  );

  // A9. 目标已存在：拒绝覆盖，磁盘源文件不变
  const refuseExists = await pluginApi(A.base, A.cookie, "archiveRestoreSession", {
    id: aId, workspace: FIXTURE.wsA, sessionId: FIXTURE.sidA,
  });
  const sessAPath = path.join(homeA, "sessions", FIXTURE.wsA, FIXTURE.sidA, "session.v4.jsonl.zstd");
  check(
    "A9 目标会话已存在时 restoreSession 400 拒绝覆盖，源文件未被改写",
    refuseExists.status === 400 && /已存在/.test(refuseExists.json?.error?.message ?? "")
      && fs.readFileSync(sessAPath, "utf8") === FIXTURE.logA,
    `HTTP ${refuseExists.status} body=${refuseExists.text.slice(0, 200)}`,
  );

  // A10. 删掉原会话后找回：只补回这一条，lock 不进归档所以也不会回来
  fs.rmSync(path.join(homeA, "sessions", FIXTURE.wsA, FIXTURE.sidA), { recursive: true, force: true });
  const restored = await pluginApi(A.base, A.cookie, "archiveRestoreSession", {
    id: aId, workspace: FIXTURE.wsA, sessionId: FIXTURE.sidA,
  });
  check(
    "A10 单会话找回成功：restored=1、bytes 与源一致、磁盘文件逐字节还原",
    restored.status === 200 && restored.json?.ok === true
      && restored.json.value.restored === 1
      && restored.json.value.bytes === FIXTURE.logA.length
      && fs.readFileSync(sessAPath, "utf8") === FIXTURE.logA,
    `HTTP ${restored.status} body=${restored.text.slice(0, 240)}`,
  );
  check(
    "A10 session.lock 不在归档里，找回后磁盘上也没有",
    !fs.existsSync(path.join(homeA, "sessions", FIXTURE.wsA, FIXTURE.sidA, "session.lock")),
  );

  // A11. 归档里没有的会话：拒绝
  const refuseMissing = await pluginApi(A.base, A.cookie, "archiveRestoreSession", {
    id: aId, workspace: FIXTURE.wsA, sessionId: "nope-000",
  });
  check(
    "A11 归档里没有的会话 restoreSession 400（未写磁盘）",
    refuseMissing.status === 400 && /没有这条会话/.test(refuseMissing.json?.error?.message ?? ""),
    `HTTP ${refuseMissing.status} body=${refuseMissing.text.slice(0, 200)}`,
  );

  // A12. 删除 + 重复删除拒绝
  const del = await pluginApi(A.base, A.cookie, "archiveDelete", { id: aId });
  const listAfter = await pluginApi(A.base, A.cookie, "archiveList", {});
  check(
    "A12 archiveDelete 后列表为空、磁盘归档目录移除",
    del.status === 200 && del.json?.ok === true
      && listAfter.json?.value?.archives?.length === 0
      && !fs.existsSync(archiveDir(homeA, aId)),
    `del=${del.status} after=${listAfter.text.slice(0, 160)}`,
  );
  const delAgain = await pluginApi(A.base, A.cookie, "archiveDelete", { id: aId });
  check("A12 重复删除已删存档返回 400", delAgain.status === 400, `HTTP ${delAgain.status} body=${delAgain.text.slice(0, 160)}`);

  await stopBoot();

  // =========================================================================
  // B. 模块开关：archive=false 拒绝 create/drill/restore；打开后可重建且保键
  // =========================================================================
  console.log("\n—— B. 模块开关（archive=false） ——");
  const homeB = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-ngplus-arc-home-B-"));
  homeDirs.push(homeB);
  plantFixtures(homeB);
  writeConfig(homeB, { archive: false, gitAutoCommit: false });
  await installPlugin(homeB);
  const bootB = await bootOnce(homeB, cli.bin);
  const B = bootB;

  const stB = await pluginApi(B.base, B.cookie, "status", {});
  check("B1 status: archiveEnabled=false（config.archive=false 生效）",
    stB.status === 200 && stB.json?.value?.archiveEnabled === false,
    `HTTP ${stB.status} body=${stB.text.slice(0, 200)}`);

  const offCreate = await pluginApi(B.base, B.cookie, "archiveCreate", { label: "off" });
  check("B2 archiveCreate 在开关关闭时 400 拒绝",
    offCreate.status === 400 && /已关闭/.test(offCreate.json?.error?.message ?? ""),
    `HTTP ${offCreate.status} body=${offCreate.text.slice(0, 200)}`);

  const offDrill = await pluginApi(B.base, B.cookie, "archiveDrill", { id: "00000000-000000-0000" });
  check("B3 archiveDrill 在开关关闭时 400 拒绝（先过开关拦截）",
    offDrill.status === 400 && /已关闭/.test(offDrill.json?.error?.message ?? ""),
    `HTTP ${offDrill.status} body=${offDrill.text.slice(0, 200)}`);

  const offRestore = await pluginApi(B.base, B.cookie, "archiveRestoreSession", {
    id: "00000000-000000-0000", workspace: FIXTURE.wsA, sessionId: FIXTURE.sidA,
  });
  check("B4 archiveRestoreSession 在开关关闭时 400 拒绝",
    offRestore.status === 400 && /已关闭/.test(offRestore.json?.error?.message ?? ""),
    `HTTP ${offRestore.status} body=${offRestore.text.slice(0, 200)}`);

  const on = await pluginApi(B.base, B.cookie, "setArchiveEnabled", { enabled: true });
  const rawB = readConfig(homeB);
  check(
    "B5 setArchiveEnabled 打开开关：200、config.json archive=true 且 gitAutoCommit=false 未丢",
    on.status === 200 && on.json?.ok === true && on.json.value?.enabled === true
      && rawB.archive === true && rawB.gitAutoCommit === false,
    `HTTP ${on.status} raw=${JSON.stringify(rawB)}`,
  );

  const onCreate = await pluginApi(B.base, B.cookie, "archiveCreate", { label: "on" });
  check("B6 打开后 archiveCreate 成功（写出新存档）",
    onCreate.status === 200 && onCreate.json?.ok === true && typeof onCreate.json.value?.id === "string",
    `HTTP ${onCreate.status} body=${onCreate.text.slice(0, 200)}`);

  const badToggle = await pluginApi(B.base, B.cookie, "setArchiveEnabled", {});
  check("B7 setArchiveEnabled 缺布尔字段返回 400", badToggle.status === 400,
    `HTTP ${badToggle.status} body=${badToggle.text.slice(0, 160)}`);

  await stopBoot();

  // =========================================================================
  // C. 保留份数 maxArchives=2 + 同装检测
  // =========================================================================
  console.log("\n—— C. 保留份数 / 同装检测 ——");
  const homeC = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-ngplus-arc-home-C-"));
  homeDirs.push(homeC);
  plantFixtures(homeC);
  writeConfig(homeC, { maxArchives: 2 });
  await installPlugin(homeC);

  // 仅声明依赖不代表插件启用；保留这个负控，实际启用/停用由 e2e-turn 验证。
  // 不进入 bundles，也不安装任何 Rewind 客户端 bundle。
  const profilePkgPath = path.join(homeC, "profiles", "web", "package.json");
  const profilePkg = JSON.parse(fs.readFileSync(profilePkgPath, "utf8"));
  profilePkg.dependencies = { ...(profilePkg.dependencies ?? {}), [REWIND_NAME]: "0.3.9" };
  fs.writeFileSync(profilePkgPath, JSON.stringify(profilePkg, null, 2));

  const bootC = await bootOnce(homeC, cli.bin);
  const C = bootC;

  const stC = await pluginApi(C.base, C.cookie, "status", {});
  check(
    "C1 同装检测负控：仅依赖声明、未启用 Rewind 不阻止 NG+",
    stC.status === 200 && stC.json?.value?.coinstalled?.rewind === false,
    `HTTP ${stC.status} body=${stC.text.slice(0, 240)}`,
  );

  const cA = await pluginApi(C.base, C.cookie, "archiveCreate", { label: "A" });
  await sleep(5);
  const cB = await pluginApi(C.base, C.cookie, "archiveCreate", { label: "B" });
  await sleep(5);
  const cC = await pluginApi(C.base, C.cookie, "archiveCreate", { label: "C" });
  check(
    "C2 三份存档均创建成功；第三份返回 pruned=[最旧那份]",
    cA.status === 200 && cB.status === 200 && cC.status === 200
      && Array.isArray(cC.json?.value?.pruned)
      && cC.json.value.pruned.length === 1
      && cC.json.value.pruned[0] === cA.json.value.id,
    `pruned=${JSON.stringify(cC.json?.value?.pruned)} A=${cA.json.value?.id} B=${cB.json.value?.id} C=${cC.json.value?.id}`,
  );

  const listC = await pluginApi(C.base, C.cookie, "archiveList", {});
  const cIds = (listC.json?.value?.archives ?? []).map((x) => x.id).sort();
  check(
    "C2 列表只剩较新两份；最旧那份磁盘目录已被剪掉",
    listC.status === 200 && cIds.length === 2
      && cIds.includes(cB.json.value.id) && cIds.includes(cC.json.value.id)
      && !fs.existsSync(archiveDir(homeC, cA.json.value.id)),
    `ids=${JSON.stringify(cIds)}`,
  );

  const stC2 = await pluginApi(C.base, C.cookie, "status", {});
  check("C3 status.archives 反映保留份数上限（=2）",
    stC2.status === 200 && stC2.json?.value?.archives === 2,
    `HTTP ${stC2.status} body=${stC2.text.slice(0, 200)}`);

  await stopBoot();

  // =========================================================================
  // D. 导出 / 导入 ZIP（0.3.0 M1）
  // =========================================================================
  console.log("\n—— D. 导出 / 导入 ZIP ——");
  const homeD = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-ngplus-arc-home-D-"));
  homeDirs.push(homeD);
  plantFixtures(homeD);
  await installPlugin(homeD);

  const bootD = await bootOnce(homeD, cli.bin);
  const D = bootD;

  const dCreate = await pluginApi(D.base, D.cookie, "archiveCreate", { label: "导出用" });
  check("D1 导出前先建一份存档", dCreate.status === 200, `HTTP ${dCreate.status} body=${dCreate.text.slice(0, 200)}`);
  const dArchiveId = dCreate.json?.value?.id;

  const dExport = await transferFetch(D.base, D.cookie, "GET", "export");
  const dIsZip = dExport.buffer.length > 22 && dExport.buffer[0] === 0x50 && dExport.buffer[1] === 0x4b;
  check(
    "D2 GET /dsh-ngplus/transfer/export 返回 ZIP 附件",
    dExport.status === 200 && /application\/zip/.test(dExport.headers.get("content-type") ?? "")
      && /attachment; filename="dsh-ngplus-export-\d{14}\.zip"/.test(dExport.headers.get("content-disposition") ?? "")
      && dIsZip,
    `HTTP ${dExport.status} type=${dExport.headers.get("content-type")} cd=${dExport.headers.get("content-disposition")} bytes=${dExport.buffer.length}`,
  );

  // Validate independent archive tooling, including native Windows PowerShell
  // when unzip is absent. Compare every extracted byte, not just filenames.
  const zipPath = path.join(homeD, "ngplus-export.zip");
  fs.writeFileSync(zipPath, dExport.buffer);
  const unzipCheck = run("unzip", ["-t", zipPath]);
  if (unzipCheck.error?.code === "ENOENT" && process.platform === "win32") {
    const externalDir = path.join(homeD, "external-zip-check");
    fs.mkdirSync(externalDir, { recursive: true });
    // Git for Windows also ships GNU tar.exe, which interprets C:\ as a remote
    // host and cannot read ZIPs. Use the OS PowerShell ZIP implementation
    // directly; pass paths through the environment, not shell-interpolated text.
    const powershell = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    const extracted = run(powershell, ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath $env:NGPLUS_TEST_ZIP -DestinationPath $env:NGPLUS_TEST_EXTRACT"], {
      env: { ...process.env, NGPLUS_TEST_ZIP: zipPath, NGPLUS_TEST_EXTRACT: externalDir }
    });
    const entries = zipMod.readZip(dExport.buffer);
    const matches = extracted.ok && [...entries].every(([name, { data }]) => {
      const file = path.join(externalDir, ...name.split("/"));
      return fs.existsSync(file) && fs.readFileSync(file).equals(data);
    });
    check("D3 Windows 系统 Expand-Archive 可解压 ZIP，所有条目逐字节一致", matches, tail(extracted.stdout + extracted.stderr, 8));
  } else if (unzipCheck.error?.code === "ENOENT") {
    if (FAIL_ON_SKIP) check("D3 独立 ZIP 工具可用", false, "unzip 不可用");
    else warn("D3 系统没有 unzip，跳过「第三方工具可读」检查");
  } else {
    check("D3 系统 unzip -t 能完整校验导出包", unzipCheck.ok, tail(unzipCheck.stdout + unzipCheck.stderr, 8));
  }

  // 同一 home 再导一次：全部已存在 → 跳过、不覆盖
  const dPreviewSame = await transferFetch(D.base, D.cookie, "POST", "import?dryRun=1", dExport.buffer);
  check(
    "D4 dryRun 预览：willWrite=0、skipped=files（不覆盖已有文件）",
    dPreviewSame.status === 200 && dPreviewSame.json?.value?.dryRun === true
      && dPreviewSame.json.value.willWrite === 0
      && dPreviewSame.json.value.skipped === dPreviewSame.json.value.files
      && dPreviewSame.json.value.files > 0,
    `HTTP ${dPreviewSame.status} body=${dPreviewSame.buffer.toString("utf8").slice(0, 240)}`,
  );

  // 清空二周目自己的存储（模拟新机器）后再导入：先 dryRun 全可写，再确认导入
  const storageD = path.join(homeD, "storages", "dsh-ngplus");
  fs.rmSync(storageD, { recursive: true, force: true });

  const dPreviewFresh = await transferFetch(D.base, D.cookie, "POST", "import?dryRun=1", dExport.buffer);
  const freshWill = dPreviewFresh.json?.value?.willWrite;
  const freshFiles = dPreviewFresh.json?.value?.files;
  check(
    "D5 清空存储后 dryRun：全部可写，且预览不落盘",
    dPreviewFresh.status === 200 && freshWill === freshFiles && freshFiles > 0
      && !fs.existsSync(path.join(storageD, "archives")),
    `HTTP ${dPreviewFresh.status} body=${dPreviewFresh.buffer.toString("utf8").slice(0, 240)}`,
  );

  const dImport = await transferFetch(D.base, D.cookie, "POST", "import?dryRun=0", dExport.buffer);
  check(
    "D6 确认导入：写入文件数等于预览 willWrite",
    dImport.status === 200 && dImport.json?.value?.imported === freshWill,
    `HTTP ${dImport.status} body=${dImport.buffer.toString("utf8").slice(0, 240)}`,
  );

  const dList = await pluginApi(D.base, D.cookie, "archiveList", {});
  const dIds = (dList.json?.value?.archives ?? []).map((x) => x.id);
  check(
    "D7 导入后存档列表恢复出原存档",
    dList.status === 200 && dIds.includes(dArchiveId),
    `ids=${JSON.stringify(dIds)} expected=${dArchiveId}`,
  );

  const dVerify = await pluginApi(D.base, D.cookie, "archiveVerify", { id: dArchiveId });
  check(
    "D8 导入后的存档逐文件校验通过",
    dVerify.status === 200 && dVerify.json?.value?.ok === true && dVerify.json.value.files > 0,
    `HTTP ${dVerify.status} body=${dVerify.text.slice(0, 240)}`,
  );

  // 坏包：截断的 ZIP 必须 400，且不能写任何东西
  fs.rmSync(storageD, { recursive: true, force: true });
  const dBad = await transferFetch(D.base, D.cookie, "POST", "import?dryRun=0", dExport.buffer.subarray(0, Math.floor(dExport.buffer.length / 2)));
  check(
    "D9 截断的 ZIP 被 400 拒绝且不落盘",
    dBad.status === 400 && dBad.json?.ok === false && !fs.existsSync(path.join(storageD, "archives")),
    `HTTP ${dBad.status} body=${dBad.buffer.toString("utf8").slice(0, 200)}`,
  );

  // 未登录（不带 cookie）访问 transfer：鉴权 fail-closed，不返回 200 / 500
  const dUnauthGet = await transferFetch(D.base, "", "GET", "export");
  check(
    "D10 未登录 GET /transfer/export 被鉴权拒绝（401/403）",
    [401, 403].includes(dUnauthGet.status),
    `HTTP ${dUnauthGet.status} body=${dUnauthGet.buffer.toString("utf8").slice(0, 160)}`,
  );
  const dUnauthPost = await transferFetch(D.base, "", "POST", "import?dryRun=1", Buffer.from("x"));
  check(
    "D11 未登录 POST /transfer/import 被鉴权拒绝（401/403）",
    [401, 403].includes(dUnauthPost.status),
    `HTTP ${dUnauthPost.status} body=${dUnauthPost.buffer.toString("utf8").slice(0, 160)}`,
  );

  // 垃圾 Body：非 ZIP 直接 400，不落盘
  const dGarbage = await transferFetch(D.base, D.cookie, "POST", "import?dryRun=0", Buffer.from("not a zip at all"));
  check(
    "D12 非 ZIP 垃圾包 400 拒绝且不落盘",
    dGarbage.status === 400 && !fs.existsSync(path.join(storageD, "archives")),
    `HTTP ${dGarbage.status} body=${dGarbage.buffer.toString("utf8").slice(0, 200)}`,
  );

  // 清单 kind 被改成别的包：整包 400，不提取
  {
    const map = zipMod.readZip(dExport.buffer);
    const manifest = JSON.parse(map.get("ngplus-export.json").data.toString("utf8"));
    const badManifest = JSON.parse(JSON.stringify(manifest));
    badManifest.kind = "ngplus-backup";
    const badEntries = [...map].filter(([n]) => n !== "ngplus-export.json").map(([n, it]) => ({ name: n, data: it.data }));
    badEntries.push({ name: "ngplus-export.json", data: Buffer.from(JSON.stringify(badManifest)) });
    const dKindZip = zipMod.buildZip(badEntries);
    const dKind = await transferFetch(D.base, D.cookie, "POST", "import?dryRun=0", dKindZip);
    check(
      "D13 清单 kind 不认识 → 400 拒绝且不落盘",
      dKind.status === 400 && !fs.existsSync(path.join(storageD, "archives")),
      `HTTP ${dKind.status} body=${dKind.buffer.toString("utf8").slice(0, 200)}`,
    );
  }

  // 含字符设备条目（external attr 高字 0o020000）的包：400，不提取
  {
    const name = "dev.txt";
    const data = Buffer.from("x");
    const crc = zipMod.crc32(data);
    const nb = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 20);
    local.writeUInt16LE(nb.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(0, 10);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nb.length, 28);
    cd.writeUInt32LE((0o020000 << 16) >>> 0, 38);
    const cdOff = local.length + nb.length + data.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(cd.length + nb.length, 12); eocd.writeUInt32LE(cdOff, 16);
    const dDevZip = Buffer.concat([local, nb, data, cd, nb, eocd]);
    const dDev = await transferFetch(D.base, D.cookie, "POST", "import?dryRun=0", dDevZip);
    check(
      "D14 含字符设备条目的包 400 拒绝且不提取",
      dDev.status === 400 && !fs.existsSync(path.join(storageD, "archives")),
      `HTTP ${dDev.status} body=${dDev.buffer.toString("utf8").slice(0, 200)}`,
    );
  }

  await stopBoot();

  // ---------- 启动日志：三段都无插件报错 ----------
  for (const home of homeDirs) {
    const logPath = path.join(home, "boot.log");
    let log = "";
    try { log = fs.readFileSync(logPath, "utf8"); } catch { continue; }
    const errorish = log.split("\n").filter((line) =>
      /slot entry crashed|failed to compose|client bundles not found|plugin .*failed|加载.*失败/i.test(line));
    const pluginErrorish = log.split("\n").filter((line) =>
      line.includes("dsh-ngplus") && /\berror\b|failed|crash|exception|throw/i.test(line));
    check(`日志[${path.basename(home)}] 无 slot crash / 组合失败`, errorish.length === 0, errorish.slice(0, 3).join("\n"));
    check(`日志[${path.basename(home)}] 无 dsh-ngplus 报错行`, pluginErrorish.length === 0, pluginErrorish.slice(0, 3).join("\n"));
  }

  const failed = results.filter((item) => item.ok !== true);
  console.log(`\n[e2e-archive] 结果: ${results.length - failed.length}/${results.length} 通过`);
  if (failed.length > 0) {
    for (const item of failed) console.log(`  ❌ ${item.name}${item.detail ? `\n     ${item.detail}` : ""}`);
    process.exitCode = 1;
  }
  return failed.length === 0 ? 0 : 1;
}

let exitCode = 1;
try {
  exitCode = (await main()) ?? 0;
} catch (error) {
  if (String(error.message).startsWith("SKIP:")) {
    skipped = String(error.message).slice(5).trim();
    console.log(`\n[e2e-archive] SKIP（环境性，不计为断言失败）：${skipped}`);
    exitCode = FAIL_ON_SKIP ? 1 : 0;
  } else {
    console.error(`\n[e2e-archive] 致命错误：${error.message}`);
    if (bootLogPath !== null) dumpBootLog("致命错误");
    exitCode = 1;
  }
} finally {
  await stopBoot().catch(() => {});
  if (KEEP) {
    for (const home of homeDirs) console.log(`[e2e-archive] --keep：保留 DSH_HOME=${home}`);
  } else {
    for (const home of homeDirs) fs.rmSync(home, { recursive: true, force: true });
  }
  if (packDir !== null && !KEEP) fs.rmSync(packDir, { recursive: true, force: true });
  if (skipped !== null && FAIL_ON_SKIP) exitCode = 1;
}
process.exitCode = exitCode;
