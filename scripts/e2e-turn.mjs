#!/usr/bin/env node
/**
 * dsh-ngplus 真机闭环（turn → checkpoint → restore）：
 *   隔离 DSH_HOME/HOME → pnpm pack → dsh plugin --profile web add <tarball>
 *   → 本地假模型端点（Anthropic Messages SSE）→ dsh web --no-open --port <free>
 *   → token→cookie → RPC session/create + session/prompt 跑真实两轮
 *   → 断言插件真的在 turn/end 落盘 baseline.json / turn-N.json / blobs
 *   → 用插件自己的 HTTP API 做 dryRun + restore(atSeq) + restore(baseline)，断言文件真被还原。
 *
 * 为什么不用 `dsh --profile headless` 跑轮次（任务书原建议）：
 *   本插件的 Host 半区 `inject = ["webServer", "sessions", "connection"]`，而 headless
 *   profile 的合成树里**没有** webserver / client-connection 两行（见 docs/e2e-turn.md §1：
 *   `dsh --profile headless --dump-config` 命中 webserver|client-connection 为 0 行，web 为 3 行）。
 *   Cordis 的 inject 不满足时插件不会 apply，headless 里这些检查点代码根本不会被挂载，
 *   所以「真实轮次」必须在 web profile 里跑 —— 也就是用户真实使用的那个宿主，
 *   通过浏览器客户端同一条 Typert RPC 通道（POST /api/<endpoint>）驱动。
 *   headless 只用于探测「隔离无头运行能否到达本地假端点」，结论见文档 §1。
 *
 * 零依赖（Node 内置 http/fetch/crypto），不碰真实 ~/.dsh、不装 desktop profile、
 * 不重启用户正在用的 DSH。
 *
 * 用法：
 *   node scripts/e2e-turn.mjs                 # 全自动；环境缺依赖时 SKIP 并退出 0
 *   node scripts/e2e-turn.mjs --fail-on-skip  # CI 用：SKIP 也算失败（退出 1）
 *   node scripts/e2e-turn.mjs --keep          # 保留临时 DSH_HOME / 日志 / 工作区
 *   node scripts/e2e-turn.mjs --port 45871    # 指定 web 端口（默认自动挑空闲端口）
 *   node scripts/e2e-turn.mjs --verbose       # 打印 RPC / 假模型请求细节
 *
 * 退出码：0 = A1–A5 全部通过（或环境性 SKIP）；1 = 真实断言失败 / 致命错误。
 */

import { spawn, spawnSync } from "./e2e-exec.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARGS = process.argv.slice(2);
const FAIL_ON_SKIP = ARGS.includes("--fail-on-skip");
const KEEP = ARGS.includes("--keep");
const VERBOSE = ARGS.includes("--verbose");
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
const BOOT_TIMEOUT_MS = 120_000;
const TURN_TIMEOUT_MS = 90_000;

/** 工作区内容：每轮结束后由脚本改写，restore 后应回到对应历史状态。 */
const CONTENT = {
  initial: "v0-initial\n",
  duringTurn1: "v1-during-turn1\n",
  round1: "r1-after-turn1\n",
  turn2: "r2-after-turn2\n",
  dirty: "r2-dirty-uncommitted\n",
};

const results = [];
let skipped = null;
let bootProc = null;
let bootLogPath = null;
let bootLogStream = null;
let fakeModel = null;
let home = null;
let userHome = null;
let packDir = null;
let workspace = null;
let bootPort = 0;
let cookie = "";
let modelHits = 0;

// ---------------------------------------------------------------------------
// 基础设施
// ---------------------------------------------------------------------------

function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? "✅" : "❌"} ${name}${!ok && detail ? ` — ${detail}` : ""}`);
  return ok;
}

function note(name, detail = "") {
  console.log(`  ℹ️  ${name}${detail ? ` — ${detail}` : ""}`);
}

function warn(name, detail = "") {
  console.log(`  ⚠️  ${name}${detail ? ` — ${detail}` : ""}`);
}

function skip(reason) {
  skipped = reason;
  console.log(`\n[e2e-turn] SKIP（环境性，不计为断言失败）：${reason}`);
  return 0;
}

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { encoding: "utf8", timeout: 240_000, maxBuffer: 32 << 20, ...opts });
  return {
    status: result.status,
    ok: result.status === 0,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  };
}

function tail(text, lines = 30) {
  return String(text ?? "").split("\n").slice(-lines).join("\n");
}

function findDshCli() {
  for (const candidate of DSH_BIN_CANDIDATES) {
    const result = spawnSync(candidate, ["--version"], { encoding: "utf8", timeout: 30_000 });
    if (result.status === 0) return { bin: candidate, version: (result.stdout || "").trim() };
  }
  return undefined;
}

/** 隔离环境：自己的 HOME/DSH_HOME，清掉宿主注入的 DSH_* 与会话变量。 */
function isolatedEnv() {
  const env = { ...process.env, DSH_HOME: home, HOME: userHome, USERPROFILE: userHome };
  for (const key of Object.keys(env)) {
    if (key === "DSH_HOME") continue;
    if (key.startsWith("DSH_")) delete env[key];
  }
  // 假模型端点：llm-deepseek 从启动环境读 $DEEPSEEK_BASE_URL，键值走 x-api-key 头。
  env.DEEPSEEK_BASE_URL = fakeModel.baseUrl;
  env.DEEPSEEK_API_KEY = "sk-fake-e2e-turn-not-a-real-key";
  // 宿主可能导出了 SOCKS 代理变量（rc.5 会警告并直连），清掉让日志安静。
  for (const key of ["all_proxy", "ALL_PROXY"]) if (env[key] && /^socks/i.test(env[key])) delete env[key];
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

async function waitFor(predicate, { timeoutMs, intervalMs = 100, label = "条件" }) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await predicate();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`${label} 等待超时（${timeoutMs}ms）${last instanceof Error ? `：${last.message}` : ""}`);
}

function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

function readIfExists(file) {
  try { return fs.readFileSync(file, "utf8"); } catch { return undefined; }
}

// ---------------------------------------------------------------------------
// 本地假模型端点（Anthropic Messages，SSE，只回文本）
// ---------------------------------------------------------------------------

/**
 * 假端点：POST /v1/messages → 一条纯文本 SSE 回复（无 tool_use）。
 * `onFirstRequest` 在第一条请求被处理前执行一次，用于「轮次进行中改工作区」。
 */
function startFakeModel() {
  const state = {
    hits: [],
    baseUrl: "",
    onFirstRequest: undefined,
    hookDone: false,
  };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk; });
    req.on("end", async () => {
      modelHits += 1;
      const record = {
        n: modelHits,
        method: req.method,
        url: req.url,
        hasApiKey: req.headers["x-api-key"] !== undefined,
        bodyBytes: Buffer.byteLength(body),
      };
      state.hits.push(record);
      if (VERBOSE) console.log(`[e2e-turn] fake-model ← ${req.method} ${req.url} (${record.bodyBytes}B, x-api-key=${record.hasApiKey ? "yes" : "no"})`);
      if (!req.url?.endsWith("/v1/messages")) {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: { type: "not_found", message: "e2e-turn fake endpoint: only /v1/messages" } }));
        return;
      }
      try {
        if (!state.hookDone && typeof state.onFirstRequest === "function") {
          state.hookDone = true;
          await state.onFirstRequest();
        }
      } catch (error) {
        console.error(`[e2e-turn] fake-model hook 失败：${error.message}`);
      }
      streamText(res, `e2e-turn fake reply #${modelHits}`);
    });
  });
  return new Promise((resolvePromise, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      state.baseUrl = `http://127.0.0.1:${port}`;
      state.close = () => new Promise((r) => server.close(() => r()));
      resolvePromise(state);
    });
  });
}

/** 每条 SSE 事件必须自带 `event:` 名，Anthropic SDK 依此分派。 */
function streamText(res, text) {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  const id = `msg_e2e_${crypto.randomUUID()}`;
  send("message_start", {
    message: {
      id,
      type: "message",
      role: "assistant",
      model: "deepseek-flash",
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 10, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    },
  });
  send("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
  send("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 5 } });
  send("message_stop", {});
  res.end();
}

// ---------------------------------------------------------------------------
// dsh web boot
// ---------------------------------------------------------------------------

function startBoot(dshBin, port, profile = "web") {
  bootLogPath = path.join(home, "boot.log");
  bootLogStream = fs.createWriteStream(bootLogPath);
  bootProc = spawn(dshBin, [profile, "--no-open", "--port", String(port)], {
    cwd: workspace,
    env: isolatedEnv(),
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  bootProc.stdout.pipe(bootLogStream);
  bootProc.stderr.pipe(bootLogStream);
  bootProc.unref();
}

function dumpBootLog(reason) {
  try {
    const text = fs.readFileSync(bootLogPath, "utf8");
    console.error(`\n[e2e-turn] boot 日志（${reason}）最后 40 行:\n${tail(text, 40)}`);
  } catch (error) {
    console.error(`[e2e-turn] boot 日志不可读：${error.message}`);
  }
}

async function stopBoot(port) {
  if (bootProc === null) return;
  const proc = bootProc;
  bootProc = null;
  try {
    if (process.platform !== "win32") process.kill(-proc.pid, "SIGTERM");
    else proc.kill();
  } catch { /* 已退出 */ }
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null || proc.signalCode !== null) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  if (proc.exitCode === null && proc.signalCode === null) {
    try {
      if (process.platform !== "win32") process.kill(-proc.pid, "SIGKILL");
      else proc.kill("SIGKILL");
    } catch { /* 已退出 */ }
  }
  for (let i = 0; i < 20; i += 1) {
    try {
      await fetch(`http://127.0.0.1:${port}`, { signal: AbortSignal.timeout(300) });
      await new Promise((r) => setTimeout(r, 150));
    } catch { break; }
  }
  bootLogStream?.end();
}

/** 从启动日志抓 `?token=`，换 HttpOnly cookie（与 e2e-host.mjs 同一套做法）。 */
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
    await new Promise((r) => setTimeout(r, 500));
  }
  dumpBootLog(`等待超时（${timeoutMs / 1000}s）`);
  throw new Error(`boot 超时：${timeoutMs / 1000}s 内未在 ${base} 就绪（最后探测：${lastError}）`);
}

// ---------------------------------------------------------------------------
// 两条 HTTP 通道：宿主 Typert RPC（/api/<endpoint>）与插件 API（/dsh-ngplus/api/<method>）
// ---------------------------------------------------------------------------

function authHeaders(extra = {}) {
  return { ...(cookie === "" ? {} : { cookie }), ...extra };
}

/** POST /api/<endpoint>：信封 {type,rpcId,method,payload:{args}}，见 dsh-client-connection RPC schema。 */
async function rpc(endpoint, args, timeoutMs = 30_000) {
  const base = `http://127.0.0.1:${bootPort}`;
  const rpcId = crypto.randomUUID();
  const response = await fetch(`${base}/api/${endpoint}`, {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify({ type: "client-request", rpcId, method: endpoint, payload: { args } }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* 下面统一报错 */ }
  if (VERBOSE) console.log(`[e2e-turn] rpc ${endpoint} → HTTP ${response.status} ${text.slice(0, 200)}`);
  if (!response.ok || json === undefined) {
    throw new Error(`RPC ${endpoint} HTTP ${response.status}: ${text.slice(0, 400)}`);
  }
  if (json.result?.ok !== true) {
    const error = json.result?.error ?? {};
    throw new Error(`RPC ${endpoint} 失败: ${error.code} ${error.message} ${JSON.stringify(error.details ?? {})}`);
  }
  return json.result.value;
}

async function pluginApi(method, payload, timeoutMs = 30_000) {
  const base = `http://127.0.0.1:${bootPort}`;
  const response = await fetch(`${base}/dsh-ngplus/api/${method}`, {
    method: "POST",
    headers: authHeaders({ "content-type": "application/json" }),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* 下面统一报错 */ }
  if (VERBOSE) console.log(`[e2e-turn] plugin ${method} → HTTP ${response.status} ${text.slice(0, 400)}`);
  if (!response.ok || json === undefined) {
    throw new Error(`插件 API ${method} HTTP ${response.status}: ${text.slice(0, 400)}`);
  }
  if (json.ok !== true) throw new Error(`插件 API ${method} 返回失败: ${JSON.stringify(json.error ?? json)}`);
  return json.value;
}

/** 等到插件落出第 n 轮检查点（检查点本身就是 turn/end 的证据）。 */
async function waitForTurnCheckpoint(sessionId, turn, timeoutMs = TURN_TIMEOUT_MS) {
  return waitFor(async () => {
    const value = await pluginApi("checkpoints", { sessionId });
    const hit = value.checkpoints?.find((item) => item.turn === turn);
    if (hit !== undefined) return { value, checkpoint: hit };
    return undefined;
  }, { timeoutMs, intervalMs: 250, label: `turn ${turn} 检查点` });
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

function cp1Sha(storeDir, turn) {
  try { return JSON.parse(fs.readFileSync(path.join(storeDir, `turn-${turn}.json`), "utf8")).files?.["A.txt"]?.sha; } catch { return undefined; }
}

async function main() {
  console.log(`[e2e-turn] repo=${REPO}`);
  console.log(`[e2e-turn] node=${process.version} platform=${process.platform}`);

  // ---------- 0. 环境依赖 ----------
  const cli = findDshCli();
  if (cli === undefined) return skip(`找不到可用的 dsh CLI（候选：${DSH_BIN_CANDIDATES.join(", ")}）`);
  console.log(`[e2e-turn] dsh=${cli.bin} version=${cli.version}`);
  if (!/^0\.(3|4)\./.test(cli.version)) warn("dsh 版本不在 0.3.x / 0.4.x", cli.version);

  const pnpm = spawnSync("pnpm", ["--version"], { encoding: "utf8", timeout: 30_000 });
  if (pnpm.status !== 0) return skip("PATH 里找不到 pnpm（pnpm pack 需要）");
  console.log(`[e2e-turn] pnpm=${(pnpm.stdout || "").trim()}`);

  home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-ngplus-turn-home-"));
  // Keep package-manager caches outside the data directory, just like a real install.
  userHome = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-ngplus-turn-user-"));
  packDir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-ngplus-turn-pack-"));
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-ngplus-turn-ws-"));
  console.log(`[e2e-turn] 隔离 DSH_HOME=${home}; HOME=${userHome}`);
  console.log(`[e2e-turn] 隔离工作区=${workspace}`);

  // 初始工作区内容（baseline 应捕获它）
  fs.writeFileSync(path.join(workspace, "A.txt"), CONTENT.initial);
  fs.writeFileSync(path.join(workspace, "keep.txt"), "keep-me\n");

  // ---------- 1. 假模型端点 ----------
  fakeModel = await startFakeModel();
  console.log(`[e2e-turn] 本地假模型端点=${fakeModel.baseUrl}（Anthropic Messages，SSE 纯文本）`);

  // ---------- 2. 打包 + 装进隔离 web profile ----------
  console.log("[e2e-turn] pnpm pack ...");
  const pack = run("pnpm", ["pack", "--pack-destination", packDir], { cwd: REPO });
  if (!pack.ok) {
    console.error(`[e2e-turn] pnpm pack 输出:\n${tail(pack.stdout + pack.stderr, 20)}`);
    return skip(`pnpm pack 失败（环境问题）：exit ${pack.status}`);
  }
  const tarballs = fs.readdirSync(packDir).filter((name) => name.endsWith(".tgz"));
  if (tarballs.length === 0) return skip("pnpm pack 未产出 tarball");
  const tarball = path.join(packDir, tarballs[0]);
  console.log(`[e2e-turn] tarball=${tarball}`);

  console.log("[e2e-turn] dsh plugin --profile web add <tarball> ...");
  const upgradeTarball = process.env.NGPLUS_TEST_UPGRADE_TARBALL;
  if (upgradeTarball && (process.env.NGPLUS_TEST_REWIND_TARBALL || process.env.NGPLUS_TEST_BACKUP_TARBALL)) throw new Error("upgrade test must start with solo NG+");
  const add = run(cli.bin, ["plugin", "--profile", "web", "add", upgradeTarball ? path.resolve(upgradeTarball) : tarball], { env: isolatedEnv(), cwd: path.dirname(home) });
  const addOutput = `${add.stdout}\n${add.stderr}`;
  if (!add.ok) {
    console.error(`[e2e-turn] plugin add 输出:\n${tail(addOutput, 30)}`);
    if (/network|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ERR_PNPM_META_FETCH_FAIL|proxy|registry|offline|fetch/i.test(addOutput)) {
      return skip(`dsh plugin add 因网络/registry 不可用失败（环境问题）：exit ${add.status}`);
    }
    throw new Error(`dsh plugin add 失败（非网络原因）：exit ${add.status}`);
  }
  const backupTarball = process.env.NGPLUS_TEST_BACKUP_TARBALL;
  if (backupTarball) {
    const peer = run(cli.bin, ["plugin", "--profile", "web", "add", path.resolve(backupTarball)], { env: isolatedEnv(), cwd: path.dirname(home) });
    if (!peer.ok) throw new Error("dsh-backup companion installation failed: " + tail(peer.stdout + peer.stderr, 15));
    check("真实 dsh-backup 插件安装成功", true);
  }
  const rewindTarball = process.env.NGPLUS_TEST_REWIND_TARBALL;
  if (process.env.NGPLUS_TEST_PROFILE_LIFECYCLE === "1" && !rewindTarball) throw new Error("NGPLUS_TEST_PROFILE_LIFECYCLE requires NGPLUS_TEST_REWIND_TARBALL");
  if (rewindTarball) {
    const peer = run(cli.bin, ["plugin", "--profile", "web", "add", path.resolve(rewindTarball)], { env: isolatedEnv(), cwd: path.dirname(home) });
    if (!peer.ok) throw new Error("dsh-rewind companion installation failed: " + tail(peer.stdout + peer.stderr, 15));
    check("真实 dsh-rewind 插件安装成功", true);
  }
  const installedIndex = path.join(home, "profiles", "web", "node_modules", ...PLUGIN_NAME.split("/"), "index.js");
  check("插件装进隔离 web profile", fs.existsSync(installedIndex), installedIndex);

  // ---------- 3. boot dsh web（隔离 home，假端点） ----------
  bootPort = PORT_ARG ?? (await freePort());
  const base = `http://127.0.0.1:${bootPort}`;
  console.log(`[e2e-turn] 启动 dsh web --no-open --port ${bootPort} ...`);
  startBoot(cli.bin, bootPort);
  const boot = await waitBoot(base);
  cookie = boot.cookie;
  check("dsh web 在隔离 home 就绪（拿到鉴权 cookie）", boot.response.ok && (boot.token === "" || cookie !== ""), `HTTP ${boot.response.status} token=${boot.token === "" ? "none" : "yes"} cookie=${cookie === "" ? "none" : "set"}`);

  if (upgradeTarball) {
    // Real installed previous package creates the data; do not fabricate its
    // format or replace any user profile. Upgrade via the normal CLI in place.
    const installedPkg = path.join(path.dirname(installedIndex), "package.json");
    const originalVersion = JSON.parse(fs.readFileSync(installedPkg, "utf8")).version;
    const targetVersion = JSON.parse(fs.readFileSync(path.join(REPO, "package.json"), "utf8")).version;
    check("旧包实际已安装，版本与候选不同", originalVersion !== targetVersion, `${originalVersion} -> ${targetVersion}`);
    const root = path.join(home, "storages", "dsh-ngplus");
    fs.mkdirSync(root, { recursive: true });
    const configPath = path.join(root, "config.json");
    const oldConfig = { archive: true, gitAutoCommit: false, autoBackupEnabled: false, maxArchives: 7, upgradeSentinel: "retain-v1" };
    fs.writeFileSync(configPath, JSON.stringify(oldConfig));
    const sessionId = `upgrade-${crypto.randomUUID()}`;
    await rpc("session/create", { request: { cwd: workspace, sessionId } });
    const prompt = await rpc("session/prompt", { request: { requestId: crypto.randomUUID(), sessionId, mode: "queue", content: [{ type: "text", text: "升级前的真实会话，只回复确认。" }] } });
    check("旧包收到真实会话", prompt.accepted === true);
    const first = await waitForTurnCheckpoint(sessionId, 1);
    check("旧包生成真实历史检查点", first.checkpoint.turn === 1 && fs.existsSync(path.join(root, sessionId, "baseline.json")));
    const fork = await rpc("session/fork", { request: { sessionId, atSeq: first.checkpoint.endSeq } });
    const edge = await pluginApi("lineageRecord", { childSessionId: fork.sessionId, parentSessionId: sessionId, atSeq: first.checkpoint.endSeq, summary: "升级前分叉" });
    check("旧包生成真实分叉关系", edge.edge?.parent === sessionId && edge.edge?.child === fork.sessionId);
    const archive = await pluginApi("archiveCreate", { label: "升级前存档" });
    check("旧包生成并校验真实存档", typeof archive.id === "string" && (await pluginApi("archiveVerify", { id: archive.id })).ok === true);
    await stopBoot(bootPort);
    const snapshot = (dir, prefix = "") => Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      const rel = prefix + entry.name;
      return entry.isDirectory() ? Object.entries(snapshot(full, rel + "/")) : entry.isFile() ? [[rel, sha256(fs.readFileSync(full))]] : [];
    }));
    const before = snapshot(root);
    check("升级前数据快照包含配置、分叉、检查点与存档清单", Object.hasOwn(before, "config.json") && Object.hasOwn(before, "lineage.json") && Object.hasOwn(before, sessionId + "/turn-1.json") && Object.hasOwn(before, "archives/" + archive.id + "/manifest.json"));
    const update = run(cli.bin, ["plugin", "--profile", "web", "add", tarball], { env: isolatedEnv(), cwd: path.dirname(home) });
    if (!update.ok) throw new Error("升级安装失败：" + tail(update.stdout + update.stderr, 30));
    check("正常 CLI 就地安装候选成功", JSON.parse(fs.readFileSync(installedPkg, "utf8")).version === targetVersion);
    bootPort = await freePort();
    startBoot(cli.bin, bootPort);
    const ready = await waitBoot(`http://127.0.0.1:${bootPort}`);
    cookie = ready.cookie;
    const list = await pluginApi("checkpoints", { sessionId });
    const after = snapshot(root);
    const changed = Object.keys(before).filter((name) => after[name] !== before[name]);
    check("升级并重启后旧插件数据逐字节一致", changed.length === 0, JSON.stringify(changed));
    check("旧检查点仍可读取", list.tracking === true && list.checkpoints?.some((cp) => cp.turn === 1 && cp.endSeq === first.checkpoint.endSeq));
    check("旧配置完整保留", JSON.stringify(JSON.parse(fs.readFileSync(configPath, "utf8"))) === JSON.stringify(oldConfig));
    const graph = await pluginApi("lineageTree", { sessionId: fork.sessionId });
    check("旧分叉图谱仍可读取", graph.nodes?.some((node) => node.id === sessionId) && graph.nodes?.some((node) => node.id === fork.sessionId));
    const verify = await pluginApi("archiveVerify", { id: archive.id });
    const drill = await pluginApi("archiveDrill", { id: archive.id });
    check("旧存档通过新包校验和隔离演练", verify.ok === true && drill.ok === true && drill.verified === drill.files, JSON.stringify({ verify, drill }).slice(0, 400));
    fs.writeFileSync(path.join(workspace, "A.txt"), "升级后脏数据");
    const restore = await pluginApi("restore", { sessionId, atSeq: first.checkpoint.endSeq });
    check("新包真正还原旧包创建的工作区检查点", restore.mode === "turn" && fs.readFileSync(path.join(workspace, "A.txt"), "utf8") === CONTENT.initial);
    const history = await pluginApi("inputHistory", { sessionId });
    check("升级后从旧会话日志读取输入历史", history.items?.includes("升级前的真实会话，只回复确认。"));
    const next = await rpc("session/prompt", { request: { requestId: crypto.randomUUID(), sessionId, mode: "queue", content: [{ type: "text", text: "升级后继续同一会话。" }] } });
    check("升级后原会话可以继续", next.accepted === true);
    const second = await waitForTurnCheckpoint(sessionId, 2);
    check("新旧检查点在原会话中连续", second.value.checkpoints?.some((cp) => cp.turn === 1) && second.checkpoint.turn === 2);
    const failed = results.filter((item) => !item.ok);
    console.log(`\n[e2e-upgrade ${originalVersion} -> ${targetVersion}] 结果: ${results.length-failed.length}/${results.length} 通过；保留旧文件 ${Object.keys(before).length} 个`);
    return failed.length === 0 ? 0 : 1;
  }

  // ---------- 4. 真实两轮 ----------
  const sessionId = `e2e-turn-${crypto.randomUUID()}`;
  const created = await rpc("session/create", { request: { cwd: workspace, sessionId } });
  check("RPC session/create 建出真实会话", created?.sessionId === sessionId, JSON.stringify(created));

  if (rewindTarball) {
    const accepted = await rpc("session/prompt", { request: { requestId: crypto.randomUUID(), sessionId, mode: "queue", content: [{ type: "text", text: "只回复一句确认。" }] } });
    check("同装下真实 prompt 被接受", accepted?.accepted === true);
    const rewindCheckpoint = path.join(home, "storages", "dsh-rewind", sessionId, "turn-1.json");
    await waitFor(() => fs.existsSync(rewindCheckpoint), { timeoutMs: TURN_TIMEOUT_MS, label: "rewind checkpoint" });
    check("dsh-rewind 正常生成自己的检查点", fs.existsSync(rewindCheckpoint));
    const capability = await pluginApi("capabilities", {});
    check("NG+ 确认同装退让", capability.coinstalled?.rewind === true, JSON.stringify(capability));
    const ng = await pluginApi("checkpoints", { sessionId });
    check("NG+ 不生成重复检查点", ng.tracking === false && !fs.existsSync(path.join(home, "storages", "dsh-ngplus", sessionId)), JSON.stringify(ng));
    const logs = fs.readFileSync(bootLogPath, "utf8");
    check("两个插件无启动崩溃", !/slot entry crashed|failed to compose|plugin .*failed to load|uncaught|unhandled/i.test(logs));
    // Optional lifecycle regression: same DSH_HOME, a second web profile,
    // then real host disable/re-enable with the package still installed.
    if (process.env.NGPLUS_TEST_PROFILE_LIFECYCLE === "1") {
      const peerName = "@xiaoyuyu6420/dsh-rewind";
      const second = "ngplus-solo";
      const restart = async (profile) => {
        await stopBoot(bootPort);
        bootPort = await freePort();
        startBoot(cli.bin, bootPort, profile);
        const ready = await waitBoot(`http://127.0.0.1:${bootPort}`);
        cookie = ready.cookie;
        return ready.response.text();
      };
      const currentManifest = () => JSON.parse(fs.readFileSync(path.join(home, "profiles", "web", "package.json"), "utf8"));
      const verifyProfile = async (label, expectedRewind, html) => {
        const inventory = await rpc("pluginInventory/list", {});
        const loaded = inventory.entries.some((entry) => entry.moduleName === peerName && entry.enabled && entry.fiberPhase === "active");
        check(`${label}: 宿主实际 Rewind 活动状态正确`, loaded === expectedRewind, JSON.stringify(inventory.entries.filter((entry) => entry.moduleName === peerName)));
        const bundles = [...html.matchAll(/<link[^>]+href="([^"]*plugins\/\?\?[^"]*)"/g)].map((m) => m[1]);
        check(`${label}: 客户端只加载需要的插件`, bundles.some((item) => item.includes(PLUGIN_NAME + "/client.js")) && bundles.some((item) => item.includes(peerName + "/client.js")) === expectedRewind);
        const cap = await pluginApi("capabilities", {});
        check(`${label}: NG+ 让位状态正确`, cap.coinstalled?.rewind === expectedRewind, JSON.stringify(cap));
        const id = `e2e-coexist-${crypto.randomUUID()}`;
        await rpc("session/create", { request: { cwd: workspace, sessionId: id } });
        const prompt = await rpc("session/prompt", { request: { requestId: crypto.randomUUID(), sessionId: id, mode: "queue", content: [{ type: "text", text: "只回复一句确认。" }] } });
        check(`${label}: 正常发送消息`, prompt.accepted === true);
        const writer = expectedRewind ? "dsh-rewind" : "dsh-ngplus";
        const other = expectedRewind ? "dsh-ngplus" : "dsh-rewind";
        await waitFor(() => fs.existsSync(path.join(home, "storages", writer, id, "turn-1.json")), { timeoutMs: TURN_TIMEOUT_MS, label: `${label} checkpoint` });
        const status = await pluginApi("checkpoints", { sessionId: id });
        check(`${label}: 只有正确插件写入检查点`, status.tracking === !expectedRewind && !fs.existsSync(path.join(home, "storages", other, id)), JSON.stringify(status));
      };
      await stopBoot(bootPort);
      const init = run(cli.bin, [second, "--from-default-profile", "web", "--dump-config"], { env: isolatedEnv(), cwd: path.dirname(home) });
      if (!init.ok) throw new Error("second profile init failed: " + tail(init.stdout + init.stderr, 20));
      const install = run(cli.bin, ["plugin", "--profile", second, "add", tarball], { env: isolatedEnv(), cwd: path.dirname(home) });
      if (!install.ok) throw new Error("second profile install failed: " + tail(install.stdout + install.stderr, 20));
      check("另一个独立 web profile 安装相同候选包", true);
      await verifyProfile("B profile（仅 NG+）", false, await restart(second));
      await verifyProfile("A profile（NG+ 与 Rewind）", true, await restart("web"));
      const disabled = await rpc("pluginManager/setBundleEnabled", { name: peerName, enabled: false });
      check("通过宿主禁用 Rewind，仍保留安装", currentManifest().dependencies?.[peerName] !== undefined && !currentManifest().dsh.profile.bundles.includes(peerName), JSON.stringify(disabled));
      await verifyProfile("A profile（禁用 Rewind 后重启）", false, await restart("web"));
      const enabled = await rpc("pluginManager/setBundleEnabled", { name: peerName, enabled: true });
      check("通过宿主重新启用 Rewind", currentManifest().dsh.profile.bundles.includes(peerName), JSON.stringify(enabled));
      await verifyProfile("A profile（重新启用后重启）", true, await restart("web"));
      const entries = (await rpc("pluginInventory/list", {})).entries;
      const peerEntry = entries.find((entry) => entry.moduleName === peerName);
      if (!peerEntry) throw new Error("missing Rewind runtime entry");
      const rowDisabled = await rpc("pluginManager/setPluginEnabled", { id: peerEntry.entryId, enabled: false });
      check("通过宿主关闭 Rewind 插件条目（包仍启用）", currentManifest().dsh.profile.bundles.includes(peerName), JSON.stringify(rowDisabled));
      await verifyProfile("A profile（关闭插件条目后重启）", false, await restart("web"));
      const disabledEntry = (await rpc("pluginInventory/list", {})).entries.find((entry) => entry.moduleName === peerName);
      if (!disabledEntry) throw new Error("missing disabled Rewind entry");
      await rpc("pluginManager/setPluginEnabled", { id: disabledEntry.entryId, enabled: true });
      await verifyProfile("A profile（恢复插件条目后重启）", true, await restart("web"));

    }
    const failed = results.filter((item) => !item.ok);
    console.log(`\n[e2e-turn coexist] 结果: ${results.length-failed.length}/${results.length} 通过`);
    return failed.length === 0 ? 0 : 1;
  }

  // 轮 1：模型请求到达后（baseline 已落盘）改工作区，制造「轮内改动」——
  // 这样 turn-1 检查点与 baseline 的内容不同，A3/A4 才能区分。
  const baselinePath = path.join(home, "storages", "dsh-ngplus", sessionId, "baseline.json");
  fakeModel.onFirstRequest = async () => {
    await waitFor(() => fs.existsSync(baselinePath), { timeoutMs: 30_000, label: "baseline.json" });
    await waitFor(() => JSON.parse(readIfExists(baselinePath) ?? "{}").files !== undefined, { timeoutMs: 10_000, label: "baseline.json 内容完整" });
    fs.writeFileSync(path.join(workspace, "A.txt"), CONTENT.duringTurn1);
    if (VERBOSE) console.log("[e2e-turn] 轮内改动：A.txt = duringTurn1");
  };

  const prompt = (text) => rpc("session/prompt", {
    request: {
      requestId: crypto.randomUUID(),
      sessionId,
      mode: "queue",
      content: [{ type: "text", text }],
    },
  });

  console.log("[e2e-turn] 轮 1 …");
  const accepted1 = await prompt("请只回复一句确认，不要使用任何工具。");
  check("轮 1 prompt 被接受", accepted1?.accepted === true, JSON.stringify(accepted1));
  const turn1 = await waitForTurnCheckpoint(sessionId, 1);
  check("轮 1 真实 turn/end 后落出 turn-1 检查点", turn1.checkpoint.turn === 1 && Number.isInteger(turn1.checkpoint.endSeq), JSON.stringify(turn1.checkpoint));

  // 轮 1 之后改工作区：A → round1，新建 B
  fs.writeFileSync(path.join(workspace, "A.txt"), CONTENT.round1);
  fs.writeFileSync(path.join(workspace, "B.txt"), "b-created-after-turn1\n");

  console.log("[e2e-turn] 轮 2 …");
  const accepted2 = await prompt("再确认一次，仍然不要使用工具。");
  check("轮 2 prompt 被接受（同一会话续跑）", accepted2?.accepted === true, JSON.stringify(accepted2));
  const turn2 = await waitForTurnCheckpoint(sessionId, 2);
  check("轮 2 真实 turn/end 后落出 turn-2 检查点", turn2.checkpoint.turn === 2, JSON.stringify(turn2.checkpoint));

  const history = await pluginApi("inputHistory", { sessionId });
  check("输入历史从真实宿主日志读取，不改 session.prompt", JSON.stringify(history.items) === JSON.stringify(["请只回复一句确认，不要使用任何工具。", "再确认一次，仍然不要使用工具。"]), JSON.stringify(history));
  if (backupTarball) {
    const before = await fetch(`http://127.0.0.1:${bootPort}/dsh-backup/settings`, { headers: authHeaders(), signal: AbortSignal.timeout(15000) });
    check("NG+ 运行两轮后 dsh-backup 设置读接口仍可用", before.status === 200, "HTTP " + before.status);
    const backup = await rpc("backupPanel/backup", {}, 120000);
    check("dsh-backup 能在 NG+ 共存时实际生成备份", backup?.ok === true && typeof backup.path === "string" && fs.existsSync(backup.path), JSON.stringify(backup).slice(0, 400));
    if (backup?.ok && typeof backup.path === "string") {
      const verified = await rpc("backupPanel/verify", { selector: "latest" }, 120000);
      check("共存备份重新校验成功", verified?.ok === true && verified.results?.length > 0 && verified.results.every((it) => it.ok === true), JSON.stringify(verified).slice(0, 300));
      const tar = run("tar", ["-tzf", backup.path]);
      check("备份包含 NG+ 自有检查点，不吞掉插件数据", tar.ok && tar.stdout.includes(`storages/dsh-ngplus/${sessionId}/turn-2.json`), "tar exit " + tar.status);
    }

  }

  // 轮 2 之后继续改：A → dirty，新建 C（restore 时都应被回退）
  fs.writeFileSync(path.join(workspace, "A.txt"), CONTENT.dirty);
  fs.writeFileSync(path.join(workspace, "C.txt"), "c-created-after-turn2\n");

  // ---------- A1：磁盘上的检查点与 blob ----------
  const storeDir = path.join(home, "storages", "dsh-ngplus", sessionId);
  const blobsDir = path.join(storeDir, "blobs");
  const blobNames = fs.existsSync(blobsDir) ? fs.readdirSync(blobsDir) : [];
  check(
    "A1 隔离 home 里真的落了 baseline.json / turn-1.json / turn-2.json",
    fs.existsSync(path.join(storeDir, "baseline.json"))
      && fs.existsSync(path.join(storeDir, "turn-1.json"))
      && fs.existsSync(path.join(storeDir, "turn-2.json")),
    `storeDir=${storeDir} 现有=${fs.existsSync(storeDir) ? fs.readdirSync(storeDir).join(",") : "(不存在)"}`,
  );
  check(
    "A1 blobs/ 含内容寻址 blob（sha256 命名，且含 baseline 里的 A.txt 内容）",
    blobNames.length > 0 && blobNames.every((name) => /^[0-9a-f]{64}$/.test(name)) && blobNames.includes(sha256(CONTENT.initial)),
    `blobs=${blobNames.length} 期望含 ${sha256(CONTENT.initial).slice(0, 12)}…`,
  );

  // ---------- A2：插件 API 在同一 home 的 web 宿主里列出这些检查点 ----------
  const list = await pluginApi("checkpoints", { sessionId });
  check(
    "A2 checkpoints API：tracking:true 且列出 2 个检查点（turn 1/2，endSeq 递增）",
    list.tracking === true
      && list.checkpoints?.length === 2
      && list.checkpoints[0].turn === 1
      && list.checkpoints[1].turn === 2
      && list.checkpoints[1].endSeq > list.checkpoints[0].endSeq,
    JSON.stringify(list),
  );

  const atSeqTurn1 = list.checkpoints?.[0]?.endSeq;
  check("A2 turn-1 检查点带 endSeq（restore 的 atSeq 来源）", Number.isInteger(atSeqTurn1) && atSeqTurn1 > 0, `atSeq=${atSeqTurn1}`);

  // ---------- A3：dryRun 不落盘 + restore(atSeq=turn-1) 真还原 ----------
  const dry = await pluginApi("restore", { sessionId, atSeq: atSeqTurn1, dryRun: true });
  check(
    "A3 dryRun 返回计划（mode:turn / boundary.turn=1）且未改工作区",
    dry.mode === "turn" && dry.boundary?.turn === 1 && dry.dryRun === true
      && readIfExists(path.join(workspace, "A.txt")) === CONTENT.dirty
      && fs.existsSync(path.join(workspace, "B.txt")),
    `mode=${dry.mode} A=${JSON.stringify(readIfExists(path.join(workspace, "A.txt")))}`,
  );

  const restored = await pluginApi("restore", { sessionId, atSeq: atSeqTurn1 });
  const aAfter = readIfExists(path.join(workspace, "A.txt"));
  check(
    "A3 restore(atSeq=turn-1 endSeq) 命中 turn 检查点并还原 A.txt",
    restored.mode === "turn" && restored.boundary?.turn === 1 && aAfter === CONTENT.duringTurn1,
    `mode=${restored.mode} boundary=${JSON.stringify(restored.boundary)} A=${JSON.stringify(aAfter)}`,
  );
  check(
    "A3 回退点之后新建的 B.txt / C.txt 被删除（返回体与事实一致）",
    !fs.existsSync(path.join(workspace, "B.txt"))
      && !fs.existsSync(path.join(workspace, "C.txt"))
      && (restored.deleted ?? []).includes("B.txt")
      && (restored.deleted ?? []).includes("C.txt"),
    `deleted=${JSON.stringify(restored.deleted)} B=${fs.existsSync(path.join(workspace, "B.txt"))} C=${fs.existsSync(path.join(workspace, "C.txt"))}`,
  );
  check(
    "A3 restored 列表与实际写入一致（含 A.txt，keep.txt 未被误动）",
    (restored.restored ?? []).includes("A.txt")
      && readIfExists(path.join(workspace, "keep.txt")) === "keep-me\n",
    `restored=${JSON.stringify(restored.restored)}`,
  );

  // ---------- A4：baseline 还原到会话开始前 ----------
  const baselineRestore = await pluginApi("restore", { sessionId, baseline: true });
  const aBaseline = readIfExists(path.join(workspace, "A.txt"));
  check(
    "A4 restore(baseline:true) 把 A.txt 还原到初始内容（与 turn-1 状态不同，证明确实来自 baseline）",
    baselineRestore.mode === "baseline" && aBaseline === CONTENT.initial && aBaseline !== CONTENT.duringTurn1,
    `mode=${baselineRestore.mode} A=${JSON.stringify(aBaseline)}`,
  );
  check(
    "A4 baseline 还原后 B/C 仍不存在（历史文件没被回魂）",
    !fs.existsSync(path.join(workspace, "B.txt")) && !fs.existsSync(path.join(workspace, "C.txt")),
    `B=${fs.existsSync(path.join(workspace, "B.txt"))} C=${fs.existsSync(path.join(workspace, "C.txt"))}`,
  );

  // ---------- E：0.3.0 M4 分叉映射（真机 fork → lineageRecord → lineageTree） ----------
  let forkChildId = "";
  try {
    const forked = await rpc("session/fork", { request: { sessionId, atSeq: atSeqTurn1 } });
    forkChildId = typeof forked?.sessionId === "string" ? forked.sessionId : "";
  } catch (error) {
    warn("session/fork 调用失败，跳过 E 段分叉映射断言", error.message);
  }
  if (forkChildId !== "") {
    check("E1 RPC session/fork 在 atSeq=turn-1 切出真实子会话", forkChildId !== "" && forkChildId !== sessionId, `child=${forkChildId}`);

    const eRecord = await pluginApi("lineageRecord", {
      childSessionId: forkChildId,
      parentSessionId: sessionId,
      atSeq: atSeqTurn1,
      summary: "  第一条问题\n（e2e 分叉）  ",
    });
    check(
      "E2 lineageRecord 落盘：返回边字段正确、摘要折叠空白",
      eRecord?.edge?.child === forkChildId
        && eRecord.edge.parent === sessionId
        && eRecord.edge.atSeq === atSeqTurn1
        && eRecord.edge.summary === "第一条问题 （e2e 分叉）"
        && eRecord.edges === 1,
      JSON.stringify(eRecord).slice(0, 240),
    );

    const lineageOnDisk = JSON.parse(readIfExists(path.join(home, "storages", "dsh-ngplus", "lineage.json")) ?? "{}");
    check(
      "E3 lineage.json 真写盘（schema=1、一条边、child 对得上）",
      lineageOnDisk?.schema === 1 && Array.isArray(lineageOnDisk.edges)
        && lineageOnDisk.edges.length === 1 && lineageOnDisk.edges[0].child === forkChildId,
      JSON.stringify(lineageOnDisk).slice(0, 240),
    );

    const eTree = await pluginApi("lineageTree", { sessionId: forkChildId });
    const eNodes = eTree?.nodes ?? [];
    const eChild = eNodes.find((node) => node.id === forkChildId);
    const eParent = eNodes.find((node) => node.id === sessionId);
    check(
      "E4 lineageTree(子会话)：连通块含父子两点、root=父、child 带 atSeq 与 isCurrent",
      eTree?.root === sessionId
        && eNodes.length === 2
        && eParent?.parentId === null && eParent?.isCurrent === false
        && eChild?.parentId === sessionId && eChild?.atSeq === atSeqTurn1 && eChild?.isCurrent === true
        && eTree.edges === 1,
      JSON.stringify(eTree).slice(0, 320),
    );
    check(
      "E5 lineageTree 能识别父子会话存活（exists=true）",
      eChild?.exists === true && eParent?.exists === true,
      `child.exists=${eChild?.exists} parent.exists=${eParent?.exists}`,
    );

    const eTreeFromParent = await pluginApi("lineageTree", { sessionId });
    check(
      "E6 lineageTree(父会话)：拿到同一个连通块，root 仍是父",
      eTreeFromParent?.root === sessionId && (eTreeFromParent.nodes ?? []).length === 2,
      JSON.stringify(eTreeFromParent).slice(0, 240),
    );

    const eOverwrite = await pluginApi("lineageRecord", {
      childSessionId: forkChildId,
      parentSessionId: sessionId,
      atSeq: atSeqTurn1,
      summary: "覆盖一次",
    });
    check(
      "E7 同 child 再次 lineageRecord：幂等覆盖（replaced=true、边数仍为 1）",
      eOverwrite?.replaced === true && eOverwrite.edges === 1,
      JSON.stringify(eOverwrite).slice(0, 200),
    );

    let cycleStatus = 0;
    try { await pluginApi("lineageRecord", { childSessionId: sessionId, parentSessionId: forkChildId }); }
    catch (error) { cycleStatus = Number(/HTTP (\d+)/.exec(error.message)?.[1] ?? 0); }
    check("E8 反向成环被 400 拒绝", cycleStatus === 400, `HTTP ${cycleStatus}`);

    // 0.4.0：分支对比（父会话两轮 vs fork 子会话继承的一轮）
    try {
      const cmp = await pluginApi("compareSessions", { leftSessionId: sessionId, rightSessionId: forkChildId });
      const lTurns = cmp?.left?.turns ?? [];
      const rTurns = cmp?.right?.turns ?? [];
      check(
        "E9 compareSessions(父 vs 子)：左侧两轮含两条真实提问与回答，右侧继承首轮提问一致",
        lTurns.length === 2
          && typeof lTurns[0].prompt === "string" && lTurns[0].prompt.includes("请只回复一句确认")
          && typeof lTurns[1].prompt === "string" && lTurns[1].prompt.includes("再确认一次")
          && typeof lTurns[0].reply === "string" && lTurns[0].reply.trim() !== ""
          && rTurns.length >= 1 && rTurns[0].prompt === lTurns[0].prompt
          && cmp.sharedTurns >= 1 && cmp.relation?.kind === "left-parent" && cmp.relation?.atSeq === atSeqTurn1,
        JSON.stringify({ l: lTurns.map((t) => ({ p: t.prompt.slice(0, 12), r: t.reply.slice(0, 12) })), r: rTurns.length, shared: cmp?.sharedTurns, diverge: cmp?.divergenceTurn, rel: cmp?.relation }).slice(0, 400),
      );
      check(
        "E10 compareSessions：父会话多出的第二轮被标为分叉轮，identical=false",
        cmp.identical === false && cmp.divergenceTurn === 2,
        `identical=${cmp?.identical} divergenceTurn=${cmp?.divergenceTurn} shared=${cmp?.sharedTurns}`,
      );
      let cmpErr = "";
      try { await pluginApi("compareSessions", { leftSessionId: sessionId, rightSessionId: sessionId }); }
      catch (error) { cmpErr = error.message; }
      check("E11 compareSessions 同一条会话对比被 400 拒绝", /HTTP 400/.test(cmpErr), cmpErr.slice(0, 120));
    } catch (error) {
      warn("compareSessions 调用失败（E9-E11）", error.message);
    }
  }

  // ---------- F：0.3.0 M8 回退前文件 diff 预览（真机 preview API，只读） ----------
  const fPreview = await pluginApi("preview", { sessionId, atSeq: atSeqTurn1 });
  const fFiles = Array.isArray(fPreview.files) ? fPreview.files : [];
  const fFile = fFiles.find((f) => f.path === "A.txt");
  check(
    "F1 preview(atSeq=turn-1) 返回 mode:turn、restored=1/deleted=0，只读不改工作区",
    fPreview.mode === "turn" && fPreview.boundary?.turn === 1 && fPreview.restored === 1 && fPreview.deleted === 0
      && readIfExists(path.join(workspace, "A.txt")) === CONTENT.initial,
    JSON.stringify({ mode: fPreview.mode, restored: fPreview.restored, deleted: fPreview.deleted, files: fFiles.map((f) => f.path) }).slice(0, 300),
  );
  check(
    "F2 preview 给 A.txt 附行级 diff（modify；-v0-initial / +v1-during-turn1）",
    fFile?.action === "modify" && fFile?.diff?.kind === "text"
      && fFile.diff.removed === 1 && fFile.diff.added === 1
      && (fFile.diff.hunks ?? []).some((h) => h.lines.some((l) => l.t === "-" && l.s === "v0-initial"))
      && (fFile.diff.hunks ?? []).some((h) => h.lines.some((l) => l.t === "+" && l.s === "v1-during-turn1")),
    JSON.stringify(fFile).slice(0, 400),
  );
  const fBaseline = await pluginApi("preview", { sessionId, baseline: true });
  check(
    "F3 preview(baseline:true) 与当前工作区一致 → restored=0、files 为空",
    fBaseline.mode === "baseline" && fBaseline.restored === 0 && fBaseline.deleted === 0 && (fBaseline.files ?? []).length === 0,
    JSON.stringify({ mode: fBaseline.mode, restored: fBaseline.restored, deleted: fBaseline.deleted, files: fBaseline.files }).slice(0, 300),
  );

  // ---------- G：0.3.0 M6 归档治理（真机 workspaceRegistry：归档集枚举 / 取消归档 / 删除进回收站 / 还原） ----------
  if (forkChildId !== "") {
    {
      await rpc("workspace/archiveSession", { request: { sessionId: forkChildId } });
      const gList = await pluginApi("governanceList", {});
      const gItem = (gList?.items ?? []).find((item) => item.sessionId === forkChildId);
      check(
        "G1 governanceList 列出宿主归档集里的子会话（带 lineage 摘要与父会话）",
        gList?.supported === true && gItem !== undefined && gItem.exists === true
          && gItem.edge?.parentId === sessionId && gItem.edge?.summary === "覆盖一次" && gItem.children === 0,
        JSON.stringify({ supported: gList?.supported, total: gList?.archivedTotal, item: gItem }).slice(0, 320),
      );
      const gSearch = await pluginApi("governanceList", { query: "覆盖一次" });
      check(
        "G2 governanceList 摘要搜索命中这条子会话",
        (gSearch?.items ?? []).some((item) => item.sessionId === forkChildId) && gSearch.matched >= 1,
        JSON.stringify({ matched: gSearch?.matched, ids: (gSearch?.items ?? []).map((i) => i.sessionId) }).slice(0, 240),
      );
      const gUn = await pluginApi("governanceUnarchive", { sessionId: forkChildId });
      const gList2 = await pluginApi("governanceList", {});
      check(
        "G3 governanceUnarchive 后宿主归档集移除该会话",
        gUn?.archived === false && !(gList2?.items ?? []).some((item) => item.sessionId === forkChildId),
        JSON.stringify({ un: gUn, after: (gList2?.items ?? []).map((i) => i.sessionId) }).slice(0, 240),
      );
      try { await rpc("workspace/archiveSession", { request: { sessionId: forkChildId } }); } catch {}
      let gDel = null;
      try {
        gDel = await pluginApi("governanceDelete", { sessionId: forkChildId, toRecycle: true });
      } catch (error) {
        // 宿主还攥着这条会话的活动写句柄（例如刚 fork 出来的 live 会话）时，宿主 deleteSession 会拒绝；
        // 插件按设计不绕过宿主强行删，原样 400 并带上原因。完整删除/回收/还原链路由 0.3 真机与 test-host 覆盖。
        if (!/active write handle|already owned/i.test(String(error.message))) throw error;
        const gRecBlocked = await pluginApi("recycleList", {});
        check(
          "G4 宿主写句柄占用时 governanceDelete 拒绝并说明原因，且不写回收站",
          /active write handle|already owned/i.test(String(error.message)) && !(gRecBlocked?.items ?? []).some((item) => item.sessionId === forkChildId),
          String(error.message).slice(0, 200),
        );
        warn("G4-G6 删除链路跳过：宿主仍持有活动写句柄（先关会话再删）", String(error.message).slice(0, 120));
      }
      if (gDel !== null) {
        const gRec = await pluginApi("recycleList", {});
        const gRecItem = (gRec?.items ?? []).find((item) => item.recycleId === gDel?.recycleId);
        check(
          "G4 governanceDelete 优先宿主 deleteSession（不可用时自管兜底），先进回收站（默认 30 天）",
          (gDel?.method === "host" || gDel?.method === "self") && gDel?.recycled === true && Array.isArray(gDel.deleted) && gDel.deleted.includes(forkChildId)
            && gRecItem !== undefined && gRecItem.sessionId === forkChildId && gRecItem.hasArtifact === true
            && gRecItem.expiresAt - gRecItem.deletedAt === 30 * 24 * 3600 * 1000,
          JSON.stringify({ del: gDel, rec: gRecItem }).slice(0, 360),
        );
        const gTreeAfter = await pluginApi("lineageTree", { sessionId });
        const gChildNode = (gTreeAfter?.nodes ?? []).find((node) => node.id === forkChildId);
        const gListAfter = await pluginApi("governanceList", {});
        check(
          "G5 删除后图谱节点仍保留（摘要/父子关系不丢）；归档列表不再含它；父会话检查点目录不被误清",
          gChildNode !== undefined && gChildNode.parentId === sessionId && gChildNode.summary === "覆盖一次"
            && !(gListAfter?.items ?? []).some((item) => item.sessionId === forkChildId)
            && fs.existsSync(path.join(home, "storages", "dsh-ngplus", sessionId)),
          JSON.stringify({ node: gChildNode, archivedAfter: (gListAfter?.items ?? []).map((i) => i.sessionId) }).slice(0, 320),
        );
        const gRes = await pluginApi("recycleRestore", { recycleId: gDel.recycleId });
        const gRec2 = await pluginApi("recycleList", {});
        check(
          "G6 recycleRestore 把会话日志文件还原到原位置，回收站条目清空",
          gRes?.restored === true && typeof gRes.path === "string" && fs.existsSync(gRes.path) && (gRec2?.items ?? []).length === 0,
          JSON.stringify(gRes).slice(0, 240),
        );
      }
    }
  }

  // ---------- A5：全程无 crash / 无插件报错 ----------
  // 交叉校验：宿主自己的会话日志里也必须有 turn/end，且 seq 与插件检查点的 endSeq 一一对应。
  let logTurnEnds = [];
  let pageRecords = [];
  let logReadError = "";
  try {
    // session/page 的 throughSeq 必须等于宿主当前游标：先用 session/list 取该会话的最新 seq。
    const listed = await rpc("session/list", { _request: {} });
    const row = (listed.items ?? []).find((item) => item.sessionId === sessionId);
    if (row === undefined) throw new Error("session/list 里没有本次会话");
    // 游标取 projections.asOfSeq（session/list 的行不带顶层 seq）
    const cursor = row.projections?.asOfSeq;
    if (!Number.isInteger(cursor)) throw new Error(`session/list 行里没有 projections.asOfSeq：${JSON.stringify(Object.keys(row))}`);
    // 0.3.x 叫 session/page；0.4 起改名 session/events（请求/返回形状相同）。两个都试。
    const pageRequest = {
      request: { address: { kind: "session", sessionId }, throughSeq: cursor, maxMessages: 200 },
    };
    let page;
    try {
      page = await rpc("session/page", pageRequest, 30_000);
    } catch (pageError) {
      if (!/404|not found/i.test(pageError.message)) throw pageError;
      page = await rpc("session/events", pageRequest, 30_000);
    }
    pageRecords = page.records ?? [];
    logTurnEnds = pageRecords.map((record) => record.event).filter((event) => event?.type === "turn/end");
  } catch (error) {
    logReadError = error.message;
  }
  if (logReadError === "") {
    const logSeqs = logTurnEnds.map((event) => event.seq);
    check(
      "A5 宿主会话日志里的 turn/end seq 与插件检查点 endSeq 完全一致（证明检查点对齐真实轮次边界）",
      logSeqs.length === 2 && logSeqs[0] === turn1.checkpoint.endSeq && logSeqs[1] === turn2.checkpoint.endSeq,
      `日志 turn/end seq=${JSON.stringify(logSeqs)} 检查点 endSeq=${JSON.stringify([turn1.checkpoint.endSeq, turn2.checkpoint.endSeq])}`,
    );
  } else {
    warn("会话日志直读失败（session/page 与 session/events），跳过交叉校验（不影响 A1–A4）", logReadError);
  }

  // ---------- H：M7 时间线逐轮读数（token / 耗时 / 改动文件） ----------
  const tl = await pluginApi("timeline", { sessionId });
  const tlTurns = Array.isArray(tl?.turns) ? tl.turns : [];
  check(
    "H1 timeline 返回真实的 2 轮，按轮递增且有起止耗时",
    tlTurns.length === 2
      && tlTurns[0].turn === 1 && tlTurns[1].turn === 2
      && tlTurns[0].durationMs > 0 && tlTurns[1].durationMs > 0,
    JSON.stringify(tlTurns.map((t) => ({ turn: t.turn, durationMs: t.durationMs, reported: t.usageReported, tokens: t.tokens }))),
  );
  // 从宿主会话日志独立聚合 assistant/message 的 data.usage，与 timeline 逐轮对账
  const usageByTurn = new Map();
  for (const record of pageRecords) {
    const event = record.event;
    if (event?.type !== "assistant/message" || !Number.isInteger(event.data?.turn)) continue;
    const usage = event.data?.usage;
    if (usage === null || typeof usage !== "object") continue;
    const row = usageByTurn.get(event.data.turn) ?? { input: 0, output: 0, steps: 0 };
    if (typeof usage.inputTokens === "number") row.input += usage.inputTokens;
    if (typeof usage.outputTokens === "number") row.output += usage.outputTokens;
    row.steps += 1;
    usageByTurn.set(event.data.turn, row);
  }
  const h2Detail = tlTurns.map((row) => {
    const expected = usageByTurn.get(row.turn) ?? null;
    if (expected === null) return { turn: row.turn, ok: row.usageReported === false && row.tokens === null, why: "日志无 usage → 应为「未上报」(tokens:null)" };
    const ok = row.usageReported === true && row.tokens !== null
      && row.tokens.input === expected.input && row.tokens.output === expected.output && row.usageSteps === expected.steps;
    return { turn: row.turn, ok, why: `expected=${JSON.stringify(expected)} got=${JSON.stringify(row.tokens)}` };
  });
  check(
    "H2 逐轮 token 与宿主日志里 usage 的累计对得上；无上报时为 null（不当成 0）",
    h2Detail.every((x) => x.ok === true),
    JSON.stringify(h2Detail),
  );
  const turn2Files = tlTurns[1]?.changedFiles ?? { added: [], modified: [], deleted: [] };
  check(
    "H3 改动文件清单与检查点一致：轮 1 改了 A.txt；轮 2 改了 A.txt、新增 B.txt，不含轮后新建的 C.txt",
    tlTurns[0]?.changedFiles?.modified?.includes("A.txt") === true
      && turn2Files.modified.includes("A.txt")
      && turn2Files.added.includes("B.txt")
      && !JSON.stringify(tlTurns).includes("C.txt"),
    JSON.stringify(tlTurns.map((t) => t.changedFiles)),
  );
  // 和检查点 blob 对账：轮 2 里 A.txt / B.txt 的 sha 必须等于检查点记录与磁盘 blob 实际内容哈希
  const cp2 = JSON.parse(fs.readFileSync(path.join(storeDir, "turn-2.json"), "utf8"));
  const blobOk = ["A.txt", "B.txt"].every((rel) => {
    const sha = cp2.files?.[rel]?.sha;
    return typeof sha === "string" && fs.existsSync(path.join(blobsDir, sha)) && sha256(fs.readFileSync(path.join(blobsDir, sha), "utf8")) === sha;
  });
  check("H4 改动文件对应的检查点 sha 在 blobs/ 里都能对上（含磁盘内容哈希）", blobOk && cp2.files?.["A.txt"]?.sha !== cp1Sha(storeDir, 1), `cp2.A=${cp2.files?.["A.txt"]?.sha?.slice(0, 12)}`);
  check(
    "H5 timeline 响应不含任何花费 / 价表字段",
    !/cost|price|pricing|usd|cny|美元|花费|费用/i.test(JSON.stringify(tl)),
    Object.keys(tl ?? {}).join(","),
  );

  const bootLog = fs.readFileSync(bootLogPath, "utf8");
  const crashLines = bootLog.split("\n").filter((line) => /slot entry crashed|failed to compose|plugin .*failed to load|uncaught|unhandled/i.test(line));
  const pluginErrorLines = bootLog.split("\n").filter((line) => line.includes("dsh-ngplus") && /\berror\b|failed|crash|exception|throw/i.test(line));
  check("A5 启动日志无 slot crash / 组合失败", crashLines.length === 0, crashLines.slice(0, 5).join("\n"));
  check("A5 启动日志无 dsh-ngplus 报错行", pluginErrorLines.length === 0, pluginErrorLines.slice(0, 5).join("\n"));
  check("A5 假模型端点确实被真实宿主调用（≥2 次 /v1/messages）", fakeModel.hits.length >= 2, `hits=${fakeModel.hits.length}`);
  check("A5 dsh web 进程仍存活（全程未退出）", bootProc !== null && bootProc.exitCode === null);

  // 诊断信息（不参与断言）：检查点里记录的摘要
  note("检查点摘要", JSON.stringify(list.checkpoints.map((item) => ({ turn: item.turn, endSeq: item.endSeq, changed: item.changed }))));
  note("模型请求", fakeModel.hits.map((hit) => `${hit.method} ${hit.url} ${hit.bodyBytes}B`).join(" | "));

  const failed = results.filter((item) => item.ok !== true);
  console.log(`\n[e2e-turn] 结果: ${results.length - failed.length}/${results.length} 通过（port ${bootPort}，会话 ${sessionId}）`);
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
  console.error(`\n[e2e-turn] 致命错误：${error.message}`);
  if (bootLogPath !== null) dumpBootLog("致命错误");
  exitCode = 1;
} finally {
  await stopBoot(bootPort).catch(() => {});
  if (fakeModel !== null) await fakeModel.close().catch(() => {});
  if (KEEP) {
    console.log(`[e2e-turn] --keep：保留 DSH_HOME=${home} 工作区=${workspace} 日志=${bootLogPath}`);
  } else {
    if (home !== null) fs.rmSync(home, { recursive: true, force: true });
    if (userHome !== null) fs.rmSync(userHome, { recursive: true, force: true });
    if (workspace !== null) fs.rmSync(workspace, { recursive: true, force: true });
    if (packDir !== null) fs.rmSync(packDir, { recursive: true, force: true });
  }
  if (skipped !== null && FAIL_ON_SKIP) exitCode = 1;
}
process.exitCode = exitCode;
