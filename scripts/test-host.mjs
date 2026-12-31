#!/usr/bin/env node
/**
 * dsh-ngplus Host 半区单测：用最小假 cordis ctx 直接驱动 index.js 的 apply()。
 *
 * 零依赖（只用 Node 内置模块）。每个用例在 mkdtemp 隔离的 DSH_HOME 与工作区里跑，
 * 不触碰真实 ~/.dsh、不联网、不改源码。
 *
 * 用法：
 *   node scripts/test-host.mjs                 # 常规：已知缺陷记为 XFAIL，退出码只反映意外失败
 *   node scripts/test-host.mjs --strict        # 严格：已知缺陷仍复现也算失败（task-6 验收用）
 *   node scripts/test-host.mjs -k restore      # 只跑名字包含子串的用例
 *   node scripts/test-host.mjs --list          # 列出用例
 *
 * 退出码：0 = 通过（--strict 时还要求已知缺陷全部消失）；1 = 有失败。
 *
 * 假 ctx 契约（按 DSH 0.2.1-rc.2 真实实现建模，源码抽取自 app.asar）：
 *   ctx.effect(fn,label)      立即执行 fn，收集其返回的 disposer
 *   ctx.on(event,handler)     返回 disposer；session/event 的 handler 签名 (session,event)
 *   ctx.get(name)             读服务（sessionPersistence 等）
 *   ctx.sessions.get(id)      live Session：header.cwd、snapshotEvents()（没有 .events）
 *   ctx.webServer.register()  收集 {kind,path,auth,handler}，返回 disposer
 *   （0.3.0 起由宿主 WebServer 负责鉴权：默认 auth "required"，准入后把 Peer 作为
 *     handler 的第三参传入；插件不再依赖 connection 服务 / requestRejection）
 *
 * 已发现的真实缺陷（见 docs/test-report.md）用 knownBug 标记：
 *   BUG-1  restore(atSeq) 在 0.2.1 上退化为 baseline（eventsOf 读 live.events，真实 Session 无此属性）
 *   BUG-2  非 live 会话读不到 cwd/events（sessionPersistence.inspect() 在 0.2.1 不存在）
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const REPO = resolve(import.meta.dirname ?? dirname(new URL(import.meta.url).pathname), "..");
const INDEX = join(REPO, "index.js");
const ARGS = process.argv.slice(2);
const STRICT = ARGS.includes("--strict");
const LIST_ONLY = ARGS.includes("--list");
const FILTER = (() => {
  const i = ARGS.indexOf("-k");
  return i >= 0 ? ARGS[i + 1] : undefined;
})();

const KNOWN_BUGS = {
  "BUG-1": "restore(atSeq) 在真实 0.2.1 宿主上退化为 baseline：eventsOf() 读 live.events，而 @deepseek-ai/dsh-session 的 Session 只暴露 snapshotEvents()/ownEvents()。结果：回退到任意非首轮提问都会还原成最初 baseline，而不是上一轮检查点。",
  "BUG-2": "非 live（已归档/冷）会话无法建立 store：workspaceRootOf()/eventsOf() 调用 sessionPersistence.inspect(id)，DSH 0.2.1-rc.2 的持久化服务只有 create/open/stat/list/flush，没有 inspect。异常被静默吞掉 → 不跟踪、restore 返回 mode:none。",
};

// ---------------------------------------------------------------------------
// tiny runner
// ---------------------------------------------------------------------------
const cases = [];
function defineCase(name, fn, opts = {}) {
  cases.push({ name, fn, ...opts });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(probe, what, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(10);
  }
  throw new Error(`等待超时（${timeoutMs}ms）：${what}${lastError ? `；最后一次探测异常：${lastError.message}` : ""}`);
}

async function main() {
  const selected = cases.filter((c) => !FILTER || c.name.includes(FILTER));
  if (LIST_ONLY) {
    for (const c of selected) console.log(`- ${c.name}${c.knownBug ? `  [${c.knownBug} XFAIL]` : ""}`);
    return 0;
  }
  console.log(`[test-host] index=${INDEX}`);
  console.log(`[test-host] node=${process.version} 工作目录=${process.cwd()} strict=${STRICT}`);
  console.log(`[test-host] 用例数=${selected.length}${FILTER ? `（过滤 -k ${FILTER}）` : ""}\n`);

  const rows = [];
  for (const c of selected) {
    const env = await makeEnv();
    const startedAt = Date.now();
    let row;
    try {
      await c.fn(env);
      row = { ...c, status: "pass" };
    } catch (error) {
      row = { ...c, status: c.knownBug ? "xfail" : "fail", error };
    } finally {
      await env.cleanup();
    }
    row.ms = Date.now() - startedAt;
    rows.push(row);
    const icon = row.status === "pass" ? "✅" : row.status === "xfail" ? "⚠️ " : "❌";
    const tag = row.knownBug ? ` [${row.knownBug}${row.status === "xfail" ? " 复现" : " 已消失"}]` : "";
    console.log(`${icon} ${row.name}${tag} (${row.ms}ms)`);
    if (row.status === "xfail") {
      console.log(`    已知缺陷：${KNOWN_BUGS[row.knownBug] ?? row.knownBug}`);
      console.log(`    断言：${firstLine(row.error?.message)}`);
    } else if (row.status === "fail") {
      console.log(`    ${(row.error?.stack ?? String(row.error)).split("\n").slice(0, 12).join("\n    ")}`);
    }
  }

  const passed = rows.filter((r) => r.status === "pass");
  const xfails = rows.filter((r) => r.status === "xfail");
  const failed = rows.filter((r) => r.status === "fail");
  console.log(`\n[test-host] 结果：${passed.length} 通过 / ${xfails.length} 已知缺陷复现(XFAIL) / ${failed.length} 失败（共 ${rows.length}）`);
  if (xfails.length > 0) {
    for (const r of xfails) console.log(`  ⚠️  ${r.knownBug}: ${r.name}`);
    if (!STRICT) console.log("  （已知缺陷不参与退出码；用 --strict 让它们算失败）");
  }
  if (failed.length > 0 || (STRICT && xfails.length > 0)) return 1;
  return 0;
}

function firstLine(text) {
  return String(text ?? "").split("\n")[0];
}

// ---------------------------------------------------------------------------
// case environment: isolated DSH_HOME + scratch dirs
// ---------------------------------------------------------------------------
async function makeEnv() {
  const root = await mkdtemp(join(tmpdir(), "dsh-ngplus-unit-"));
  const home = join(root, "dsh-home");
  await mkdir(home, { recursive: true });
  const previousHome = process.env.DSH_HOME;
  process.env.DSH_HOME = home;
  const disposers = [];
  let pluginLoaded = false;

  const env = {
    root,
    home,
    /** Create (or reuse) a workspace dir under the scratch root. */
    async ws(name = "ws") {
      const dir = join(root, name);
      await mkdir(dir, { recursive: true });
      return dir;
    },
    /** Write <DSH_HOME>/storages/dsh-ngplus/config.json before apply(). */
    async writeConfig(config) {
      const dir = join(home, "storages", "dsh-ngplus");
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, "config.json"), JSON.stringify(config));
    },
    /** Load index.js freshly (no ESM cache across cases) and apply() it to a mock ctx. */
    async start(opts = {}) {
      const module = await import(`${pathToFileURL(INDEX).href}?case=${Date.now()}-${Math.random()}`);
      pluginLoaded = true;
      const mock = createMockContext({ ...opts });
      for (const session of opts.sessions ?? []) mock.sessions.set(session.header.id, session);
      const returned = module.apply(mock.ctx);
      mock.applyReturned = returned;
      disposers.push(() => mock.disposeAll());
      return { mock, module };
    },
    async cleanup() {
      for (const dispose of disposers.reverse()) {
        try { await dispose(); } catch { /* ignore */ }
      }
      await sleep(30); // 让被 dispose 后仍在跑的 promise 落定，避免删目录时抢跑
      try { await rm(root, { recursive: true, force: true }); } catch { /* ignore */ }
      if (previousHome === undefined) delete process.env.DSH_HOME;
      else process.env.DSH_HOME = previousHome;
    },
  };
  return env;
}

// ---------------------------------------------------------------------------
// mock cordis ctx (0.2.1-rc.2 contracts; see header comment)
// ---------------------------------------------------------------------------
function createMockContext({ sessionPersistence, workspaceRegistry, profileContext, pluginInventory } = {}) {
  const handlers = new Map();
  const routes = [];
  const logs = [];
  const disposers = [];
  const sessions = new Map();
  const services = new Map();
  if (sessionPersistence !== undefined) services.set("sessionPersistence", sessionPersistence);
  if (workspaceRegistry !== undefined) services.set("workspaceRegistry", workspaceRegistry);
  if (profileContext !== undefined) services.set("profileContext", profileContext);
  if (pluginInventory !== undefined) services.set("pluginInventory", pluginInventory);

  const pushLog = (level) => (...args) => logs.push({ level, message: args.map((v) => (typeof v === "string" ? v : String(v))).join(" ") });
  const logger = { debug: pushLog("debug"), info: pushLog("info"), warn: pushLog("warn"), error: pushLog("error") };

  const ctx = {
    logger,
    effect(execute) {
      const disposable = execute();
      if (typeof disposable === "function") disposers.push(disposable);
      return disposable;
    },
    on(event, handler) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {
        const current = handlers.get(event);
        if (current === undefined) return;
        const index = current.indexOf(handler);
        if (index >= 0) current.splice(index, 1);
      };
    },
    get(name) { return services.get(name); },
    sessions: {
      get: (id) => sessions.get(id),
      list: () => [...sessions.values()],
    },
    webServer: {
      register(route) {
        routes.push(route);
        return () => {
          const index = routes.indexOf(route);
          if (index >= 0) routes.splice(index, 1);
        };
      },
    },
  };

  const mock = {
    ctx,
    sessions,
    routes,
    logs,
    handlers,
    applyReturned: undefined,
    /** Fire one session/event at every registered listener (handler is sync fire-and-forget in index.js). */
    emit(session, event) {
      if (session?._events !== undefined) session._events.push(event);
      for (const handler of handlers.get("session/event") ?? []) handler(session, event);
    },
    disposeAll() {
      for (const dispose of disposers.reverse()) {
        try { dispose(); } catch { /* ignore */ }
      }
      disposers.length = 0;
    },
    apiRoute() {
      const route = routes.find((r) => r.kind === "prefix" && r.path === "/dsh-ngplus/api");
      assert.ok(route, `未注册 prefix 路由 /dsh-ngplus/api；已注册路由=${JSON.stringify(routes.map((r) => ({ kind: r.kind, path: r.path })))}`);
      return route;
    },
    /** Drive the registered HTTP handler with a fake req/res. */
    async api(method, payload, opts = {}) {
      const route = this.apiRoute();
      const body = typeof payload === "string" ? payload : JSON.stringify(payload);
      const req = makeReq({
        method: opts.method ?? "POST",
        url: opts.url ?? `/dsh-ngplus/api/${method}`,
        body,
        headers: opts.headers,
      });
      const res = makeRes();
      // 0.3.x: WebServer 把准入后的 Peer 作为 handler 第三参传入
      await route.handler(req, res, opts.peer === undefined ? DEFAULT_PEER : opts.peer);
      let json;
      try { json = res.body === "" ? undefined : JSON.parse(res.body); } catch { /* non-json */ }
      return { status: res.statusCode, headers: res.headers, body: res.body, json };
    },
    transferRoute() {
      const route = routes.find((r) => r.kind === "prefix" && r.path === "/dsh-ngplus/transfer");
      assert.ok(route, `未注册 prefix 路由 /dsh-ngplus/transfer；已注册路由=${JSON.stringify(routes.map((r) => ({ kind: r.kind, path: r.path })))}`);
      return route;
    },
    /** 驱动 /dsh-ngplus/transfer 路由：body 可以是 Buffer（导入 ZIP）或空。 */
    async transfer(method, tail, body, opts = {}) {
      const route = this.transferRoute();
      const buf = body === undefined || body === null ? Buffer.alloc(0) : (Buffer.isBuffer(body) ? body : Buffer.from(body));
      const chunks = buf.length === 0 ? [] : [buf];
      const req = {
        method,
        url: opts.url ?? `/dsh-ngplus/transfer/${tail}`,
        headers: opts.headers ?? {},
        async *[Symbol.asyncIterator]() { for (const chunk of chunks) yield chunk; },
      };
      const res = makeRes();
      await route.handler(req, res, opts.peer === undefined ? DEFAULT_PEER : opts.peer);
      let json;
      try { json = res.body === "" ? undefined : JSON.parse(res.body); } catch { /* binary or non-json */ }
      return { status: res.statusCode, headers: res.headers, body: res.body, buffer: res.buffer, json };
    },
    warnings() { return logs.filter((entry) => entry.level === "warn").map((entry) => entry.message); },
  };
  return mock;
}

const DEFAULT_PEER = Object.freeze({ id: "test-peer", principal: { id: "test" } });

function makeReq({ method, url, body = "", headers = {} }) {
  const chunks = body === "" ? [] : [Buffer.from(body)];
  return {
    method,
    url,
    headers,
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk;
    },
  };
}

function makeRes() {
  const chunks = [];
  const push = (chunk) => { if (chunk !== undefined) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); };
  const res = {
    statusCode: 200,
    headers: {},
    finished: false,
    setHeader(name, value) { res.headers[name.toLowerCase()] = value; },
    getHeader(name) { return res.headers[name.toLowerCase()]; },
    writeHead(status, headers) {
      res.statusCode = status;
      for (const [k, v] of Object.entries(headers ?? {})) res.setHeader(k, v);
    },
    write(chunk) { push(chunk); },
    end(chunk) { push(chunk); res.finished = true; },
    get buffer() { return Buffer.concat(chunks); },
    get body() { return Buffer.concat(chunks).toString("utf8"); },
  };
  return res;
}

// ---------------------------------------------------------------------------
// fixtures: 0.2.1-shaped live Session / persistence service
// ---------------------------------------------------------------------------
function mkSession({ id = "session-1", cwd, events = [], legacyEvents = false, origin } = {}) {
  const header = { version: 4, id, createdAt: Date.now(), cwd, isSeeded: false, ...(origin === undefined ? {} : { origin }) };
  const session = {
    _events: events,
    header,
    get id() { return header.id; },
    // DSH 0.2.1 Session: only snapshotEvents()/ownEvents(); NO .events
    snapshotEvents() { return [...events]; },
    ownEvents() { return [...events]; },
    get seq() { return events.length; },
  };
  if (legacyEvents) {
    // 0.1.x / 旧插件假设：live Session 暴露 .events。仅用于隔离测试 restore 算法本身。
    Object.defineProperty(session, "events", { get() { return events; }, enumerable: false });
  }
  return session;
}

/** Minimal 0.2.1 sessionPersistence: create/open/stat/list/flush (no inspect). */
function mkPersistence(records) {
  const map = new Map(records.map((record) => [record.header.id, record]));
  return {
    async create() { throw new Error("mock: create() 未实现"); },
    async open(id, mode = "read") {
      const record = map.get(id);
      if (record === undefined) throw new Error(`mock persistence: unknown session ${id}`);
      return {
        mode,
        async read() { return { eventState: "detached", events: record.events }; },
        async append() { throw new Error("mock: append() 未实现"); },
        async flush() {},
        async close() {},
      };
    },
    async stat(id) {
      const record = map.get(id);
      if (record === undefined) throw new Error(`mock persistence: unknown session ${id}`);
      return { header: record.header, revision: "rev-1" };
    },
    async list() { return [...map.values()].map((record) => ({ header: record.header, revision: "rev-1" })); },
    async flush() {},
  };
}

/** Legacy 0.1.x-era persistence surface: inspect(id) -> {meta:{cwd}, events}. */
function mkLegacyPersistence(records) {
  const map = new Map(records.map((record) => [record.header.id, record]));
  return {
    async inspect(id) {
      const record = map.get(id);
      if (record === undefined) throw new Error(`mock legacy persistence: unknown session ${id}`);
      return { meta: { cwd: record.header.cwd }, events: record.events };
    },
  };
}

function ev(type, seq, data) {
  return { type, seq, time: 1_700_000_000_000 + seq, data };
}
function turnStart(seq, turn) { return ev("turn/start", seq, { turn }); }
function turnEnd(seq, turn) { return ev("turn/end", seq, { turn, reason: { kind: "completed" } }); }

// ---------------------------------------------------------------------------
// filesystem helpers (with diagnostics)
// ---------------------------------------------------------------------------
function storeDir(env, sessionId) {
  return join(env.home, "storages", "dsh-ngplus", sessionId);
}
function baselinePath(env, sessionId) { return join(storeDir(env, sessionId), "baseline.json"); }
function turnPath(env, sessionId, turn) { return join(storeDir(env, sessionId), `turn-${turn}.json`); }
function blobsDir(env, sessionId) { return join(storeDir(env, sessionId), "blobs"); }

async function readJsonFile(path) {
  let text;
  try { text = await readFile(path, "utf8"); }
  catch (error) { throw new Error(`读取 ${path} 失败：${error.code ?? error.message}`); }
  try { return JSON.parse(text); }
  catch { throw new Error(`${path} 不是合法 JSON：${text.slice(0, 400)}`); }
}

async function waitForFile(path, what) {
  return waitFor(async () => {
    try { await stat(path); return true; } catch { return false; }
  }, `${what}（${path}）`);
}

async function assertFileEquals(path, expected, label) {
  let actual;
  try { actual = await readFile(path, "utf8"); }
  catch (error) { throw new Error(`${label}: 读取 ${path} 失败（${error.code ?? error.message}）`); }
  assert.equal(actual, expected, `${label}: 文件内容不符\n  path=${path}\n  期望=${JSON.stringify(expected)}\n  实际=${JSON.stringify(actual)}`);
}

async function fileTree(root) {
  const rows = [];
  const walk = async (dir, prefix = "") => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) await walk(join(dir, entry.name), rel);
      else rows.push(rel);
    }
  };
  await walk(root);
  return rows.sort();
}

async function dumpApi(label, result) {
  return `${label}: HTTP ${result.status} body=${String(result.body).slice(0, 500)}`;
}

// ---------------------------------------------------------------------------
// git helpers
// ---------------------------------------------------------------------------
function git(cwd, args) {
  return new Promise((resolvePromise) => {
    execFile("git", args, { cwd, timeout: 20_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } }, (error, stdout, stderr) => {
      resolvePromise({ ok: !error, code: error?.code ?? 0, stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
}

async function initGitRepo(cwd) {
  assert.ok((await git(cwd, ["init", "-q"])).ok, "git init 失败");
  assert.ok((await git(cwd, ["config", "user.email", "rewind-test@example.invalid"])).ok, "配置 git user.email 失败");
  assert.ok((await git(cwd, ["config", "user.name", "rewind test"])).ok, "配置 git user.name 失败");
  await writeFile(join(cwd, "seed.txt"), "seed\n");
  assert.ok((await git(cwd, ["add", "-A"])).ok, "git add 失败");
  assert.ok((await git(cwd, ["commit", "-q", "-m", "seed"])).ok, "git commit 失败");
}

// ===========================================================================
// cases
// ===========================================================================

defineCase("exports: name / inject / apply", async (env) => {
  const { module } = await env.start();
  assert.equal(module.name, "dsh-ngplus");
  assert.deepEqual(module.inject, ["webServer", "sessions"]);
  assert.equal(typeof module.apply, "function");
});

defineCase("baseline: 首个事件建立 baseline，忽略 .git/node_modules/.gitignore 项", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, ".gitignore"), "*.log\nsecret/\n");
  await writeFile(join(ws, "a.txt"), "A1");
  await mkdir(join(ws, "node_modules"));
  await writeFile(join(ws, "node_modules", "dep.js"), "dep");
  await mkdir(join(ws, "secret"));
  await writeFile(join(ws, "secret", "s.txt"), "s");
  await mkdir(join(ws, ".git"));
  await writeFile(join(ws, ".git", "HEAD"), "ref: refs/heads/main\n");
  await writeFile(join(ws, "noisy.log"), "log");

  const session = mkSession({ id: "s-baseline", cwd: ws });
  const { mock } = await env.start({ sessions: [session] });
  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-baseline"), "baseline.json 落盘");

  const baseline = await readJsonFile(baselinePath(env, "s-baseline"));
  assert.equal(baseline.kind, "baseline");
  assert.equal(baseline.turn, 0);
  assert.deepEqual(Object.keys(baseline.files).sort(), [".gitignore", "a.txt"]);

  // CAS 内容真的进了 blobs/
  const blobFiles = await readdir(blobsDir(env, "s-baseline"));
  assert.ok(blobFiles.includes(baseline.files["a.txt"].sha), `blobs 里应有 a.txt 的内容对象；实际=${blobFiles.join(",")}`);
  const blob = await readFile(join(blobsDir(env, "s-baseline"), baseline.files["a.txt"].sha), "utf8");
  assert.equal(blob, "A1", "baseline blob 内容应为 A1");

  // 忽略项不产生 blobs
  assert.equal(baseline.files["secret/s.txt"], undefined, "gitignore 目录不应入 baseline");
  assert.equal(baseline.files["noisy.log"], undefined, "gitignore 模式不应入 baseline");
  assert.equal(baseline.files["node_modules/dep.js"], undefined, "node_modules 不应入 baseline");
});

defineCase("turn/end: checkpoint 落盘、changed 统计、重复事件幂等", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, "a.txt"), "A1");
  const session = mkSession({ id: "s-ckpt", cwd: ws });
  const { mock } = await env.start({ sessions: [session] });

  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-ckpt"), "baseline");
  await writeFile(join(ws, "a.txt"), "A2");
  await writeFile(join(ws, "b.txt"), "B1");
  mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-ckpt", 1), "turn-1.json");

  const checkpoint = await readJsonFile(turnPath(env, "s-ckpt", 1));
  assert.equal(checkpoint.kind, "turn");
  assert.equal(checkpoint.turn, 1);
  assert.equal(checkpoint.endSeq, 1);
  assert.ok(checkpoint.files["a.txt"].sha !== undefined, "a.txt 应有 sha");
  assert.ok(checkpoint.files["b.txt"].sha !== undefined, "b.txt 应有 sha");

  // 相同 turn/end 重放：不重复写、list 不重复
  const before = await readFile(turnPath(env, "s-ckpt", 1), "utf8");
  mock.emit(session, turnEnd(1, 1));
  await sleep(60);
  assert.equal(await readFile(turnPath(env, "s-ckpt", 1), "utf8"), before, "重放同一 turn/end 不应改写检查点");

  const api = await mock.api("checkpoints", { sessionId: "s-ckpt" });
  assert.equal(api.status, 200, await dumpApi("checkpoints", api));
  assert.equal(api.json.ok, true);
  const value = api.json.value;
  assert.equal(value.tracking, true);
  assert.equal(value.hasBaseline, true);
  assert.equal(value.checkpoints.length, 1, `checkpoints 应为 1 条，实际=${JSON.stringify(value.checkpoints)}`);
  assert.equal(value.checkpoints[0].turn, 1);
  assert.equal(value.checkpoints[0].endSeq, 1);
  assert.equal(value.checkpoints[0].changed, 2, `首轮 changed 应为 a.txt+b.txt=2，实际=${value.checkpoints[0].changed}`);
});

defineCase("restore(atSeq): 还原到上一轮检查点、删除新增文件、恢复被删文件、忽略项不动", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, ".gitignore"), "*.log\n");
  await writeFile(join(ws, "a.txt"), "A1");
  await writeFile(join(ws, "ignored.log"), "keep-1");
  const events = [];
  // legacyEvents=true：mock 提供 .events，隔离验证 restore 算法本身（真实 0.2.1 分支见 BUG-1 用例）
  const session = mkSession({ id: "s-restore", cwd: ws, events, legacyEvents: true });
  const { mock } = await env.start({ sessions: [session] });

  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-restore"), "baseline");
  await writeFile(join(ws, "a.txt"), "A2");
  await writeFile(join(ws, "b.txt"), "B1");
  mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-restore", 1), "turn-1");

  mock.emit(session, turnStart(2, 2));
  await writeFile(join(ws, "a.txt"), "A3");
  await writeFile(join(ws, "c.txt"), "C1");
  await rm(join(ws, "b.txt"));
  await writeFile(join(ws, "ignored.log"), "keep-2");
  mock.emit(session, turnEnd(3, 2));
  await waitForFile(turnPath(env, "s-restore", 2), "turn-2");

  // 回退到 turn 1 结束点（客户端传的就是上一轮 turn/end 的 seq）
  const result = await mock.api("restore", { sessionId: "s-restore", atSeq: 1, dryRun: false });
  assert.equal(result.status, 200, await dumpApi("restore atSeq=1", result));
  const restored = result.json.value;
  assert.equal(restored.mode, "turn", `期望 mode=turn，实际=${JSON.stringify(restored)}`);
  assert.deepEqual(restored.boundary, { turn: 1, endSeq: 1 }, `boundary 不符：${JSON.stringify(restored.boundary)}`);
  assert.equal(restored.dryRun, false);

  await assertFileEquals(join(ws, "a.txt"), "A2", "a.txt 应还原到 turn1 结束状态");
  await assertFileEquals(join(ws, "b.txt"), "B1", "turn2 删除的 b.txt 应被恢复");
  assert.equal(existsSync(join(ws, "c.txt")), false, "turn2 新增的 c.txt 应被删除");
  await assertFileEquals(join(ws, "ignored.log"), "keep-2", "被 .gitignore 忽略的文件不参与还原（保持现状）");
  assert.ok(restored.restored.includes("a.txt"), `restored 应包含 a.txt：${JSON.stringify(restored.restored)}`);
  assert.ok(restored.deleted.includes("c.txt"), `deleted 应包含 c.txt：${JSON.stringify(restored.deleted)}`);

  // 再回到 baseline
  const base = await mock.api("restore", { sessionId: "s-restore", baseline: true });
  assert.equal(base.status, 200, await dumpApi("restore baseline", base));
  assert.equal(base.json.value.mode, "baseline");
  await assertFileEquals(join(ws, "a.txt"), "A1", "baseline 应还原 A1");
  assert.equal(existsSync(join(ws, "b.txt")), false, "baseline 应删除 b.txt");
});

defineCase("restore dryRun: 只预览不落盘", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, "a.txt"), "A1");
  const session = mkSession({ id: "s-dry", cwd: ws, events: [], legacyEvents: true });
  const { mock } = await env.start({ sessions: [session] });
  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-dry"), "baseline");
  await writeFile(join(ws, "a.txt"), "A2");
  mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-dry", 1), "turn-1");
  await writeFile(join(ws, "a.txt"), "A3");
  await writeFile(join(ws, "new.txt"), "N");

  const preview = await mock.api("restore", { sessionId: "s-dry", atSeq: 1, dryRun: true });
  assert.equal(preview.status, 200, await dumpApi("restore dryRun", preview));
  const value = preview.json.value;
  assert.equal(value.dryRun, true);
  assert.equal(value.mode, "turn");
  assert.ok(value.restored.includes("a.txt"), `dryRun.restored 应含 a.txt：${JSON.stringify(value)}`);
  assert.ok(value.deleted.includes("new.txt"), `dryRun.deleted 应含 new.txt：${JSON.stringify(value)}`);
  await assertFileEquals(join(ws, "a.txt"), "A3", "dryRun 不得改文件");
  assert.equal(existsSync(join(ws, "new.txt")), true, "dryRun 不得删文件");
});

defineCase("验收: 两轮边界 restore 语义（第2轮边界还原 A 且 B 不存在；baseline 还原初始）", async (env) => {
  // 场景（task-6 指定）：
  //   初始 a.txt=A-init
  //   第1轮：a.txt A-init → A-round1（改文件 A）        turn1 end seq=1
  //   第2轮：新增 b.txt=B-round2（改文件 B）            turn2 end seq=3
  //   回退到第2轮之前（turn1 end seq=1）→ a.txt=A-round1、b.txt 不存在
  //   回退到第1轮之前（baseline:true）  → a.txt=A-init、b.txt 不存在
  const ws = await env.ws();
  await writeFile(join(ws, "a.txt"), "A-init");
  const events = [];
  const session = mkSession({ id: "s-accept", cwd: ws, events, legacyEvents: true });
  const { mock } = await env.start({ sessions: [session] });

  // 第 1 轮
  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-accept"), "baseline");
  await writeFile(join(ws, "a.txt"), "A-round1");
  mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-accept", 1), "turn-1");

  // 第 2 轮
  mock.emit(session, turnStart(2, 2));
  await writeFile(join(ws, "b.txt"), "B-round2");
  mock.emit(session, turnEnd(3, 2));
  await waitForFile(turnPath(env, "s-accept", 2), "turn-2");

  // 按第 2 轮边界（turn1 end seq=1）回退
  const toTurn1 = await mock.api("restore", { sessionId: "s-accept", atSeq: 1, dryRun: false });
  assert.equal(toTurn1.status, 200, await dumpApi("accept turn1 boundary", toTurn1));
  const value1 = toTurn1.json.value;
  assert.equal(value1.mode, "turn", `应命中 turn1 检查点：${JSON.stringify(value1)}`);
  assert.deepEqual(value1.boundary, { turn: 1, endSeq: 1 }, JSON.stringify(value1.boundary));
  await assertFileEquals(join(ws, "a.txt"), "A-round1", "第1轮结束内容应保留（A-round1）");
  assert.equal(existsSync(join(ws, "b.txt")), false, "第2轮新增的 b.txt 应被删除");
  assert.ok(value1.deleted.includes("b.txt"), `deleted 应含 b.txt：${JSON.stringify(value1.deleted)}`);

  // 按第 1 轮边界（baseline）回退
  const toBaseline = await mock.api("restore", { sessionId: "s-accept", baseline: true, dryRun: false });
  assert.equal(toBaseline.status, 200, await dumpApi("accept baseline", toBaseline));
  const value2 = toBaseline.json.value;
  assert.equal(value2.mode, "baseline", `应命中 baseline：${JSON.stringify(value2)}`);
  await assertFileEquals(join(ws, "a.txt"), "A-init", "baseline 应还原初始内容（A-init）");
  assert.equal(existsSync(join(ws, "b.txt")), false, "baseline 后 b.txt 仍不存在");
});

defineCase("restore 边界: 未知会话/无 atSeq → mode:none；atSeq 落在 turn 内取其后第一个 turn/end", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, "a.txt"), "A1");
  const session = mkSession({ id: "s-edge", cwd: ws, events: [], legacyEvents: true });
  const { mock } = await env.start({ sessions: [session] });

  const unknown = await mock.api("restore", { sessionId: "no-such-session", atSeq: 1 });
  assert.equal(unknown.status, 200, await dumpApi("restore unknown", unknown));
  assert.equal(unknown.json.value.mode, "none", JSON.stringify(unknown.json.value));

  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-edge"), "baseline");
  await writeFile(join(ws, "a.txt"), "A2");
  mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-edge", 1), "turn-1");

  const noAtSeq = await mock.api("restore", { sessionId: "s-edge" });
  assert.equal(noAtSeq.status, 200);
  assert.equal(noAtSeq.json.value.mode, "none", "省略 atSeq 且 baseline!=true 应返回 mode:none");

  mock.emit(session, turnStart(2, 2));
  await writeFile(join(ws, "a.txt"), "A3");
  mock.emit(session, turnEnd(3, 2));
  await waitForFile(turnPath(env, "s-edge", 2), "turn-2");

  // 契约：resolveTarget 取「seq >= atSeq 的第一个 turn/end」。atSeq=2（turn2 内）→ turn2 检查点。
  // 客户端实际只传「上一轮 turn/end 的 seq」，因此这条仅用于锁定边界语义，不是客户端路径。
  const midTurn = await mock.api("restore", { sessionId: "s-edge", atSeq: 2 });
  assert.equal(midTurn.status, 200, await dumpApi("atSeq=2", midTurn));
  assert.equal(midTurn.json.value.mode, "turn");
  assert.deepEqual(midTurn.json.value.boundary, { turn: 2, endSeq: 3 }, JSON.stringify(midTurn.json.value.boundary));
  await assertFileEquals(join(ws, "a.txt"), "A3", "atSeq=2 应落在 turn2 检查点（turn2 结束状态）");
});

defineCase("store 边界: DSH_HOME 内工作区 / enabled:false / subagent 会话都不跟踪", async (env) => {
  // 1) 工作区在 DSH_HOME 内
  const innerWs = join(env.home, "workspace-inside");
  await mkdir(innerWs, { recursive: true });
  await writeFile(join(innerWs, "a.txt"), "A1");
  const innerSession = mkSession({ id: "s-inside", cwd: innerWs });
  const { mock } = await env.start({ sessions: [innerSession] });
  mock.emit(innerSession, turnStart(0, 1));
  await sleep(80);
  assert.equal(existsSync(storeDir(env, "s-inside")), false, "DSH_HOME 内工作区不应建立 checkpoint store");
  const insideApi = await mock.api("checkpoints", { sessionId: "s-inside" });
  assert.equal(insideApi.json.value.tracking, false, JSON.stringify(insideApi.json.value));
  mock.disposeAll();

  // 2) config enabled:false（新 apply 用新 DSH_HOME 才能重新读 config）
  const ws = await env.ws("ws-enabled");
  await writeFile(join(ws, "a.txt"), "A1");
  process.env.DSH_HOME = join(env.root, "home-enabled");
  await mkdir(join(process.env.DSH_HOME, "storages", "dsh-ngplus"), { recursive: true });
  await writeFile(join(process.env.DSH_HOME, "storages", "dsh-ngplus", "config.json"), JSON.stringify({ enabled: false }));
  const session = mkSession({ id: "s-disabled", cwd: ws });
  const { mock: mock2 } = await env.start({ sessions: [session] });
  mock2.emit(session, turnStart(0, 1));
  await sleep(80);
  assert.equal(existsSync(join(process.env.DSH_HOME, "storages", "dsh-ngplus", "s-disabled")), false, "enabled:false 不应建立 store");
  const disabledApi = await mock2.api("checkpoints", { sessionId: "s-disabled" });
  assert.equal(disabledApi.json.value.tracking, false);
  mock2.disposeAll();

  // 3) subagent 会话（header.origin=subagent）不建立
  process.env.DSH_HOME = env.home;
  const subWs = await env.ws("ws-subagent");
  const subSession = mkSession({ id: "s-sub", cwd: subWs, origin: "subagent" });
  const { mock: mock3 } = await env.start({ sessions: [subSession] });
  mock3.emit(subSession, turnStart(0, 1));
  await sleep(80);
  assert.equal(existsSync(storeDir(env, "s-sub")), false, "subagent 会话不应建立 checkpoint store");
});

defineCase("api 鉴权: 声明 auth:\"required\"；无准入 peer → 503 fail-closed；有 peer → 200", async (env) => {
  const ws = await env.ws();
  const session = mkSession({ id: "s-auth", cwd: ws });
  const { mock } = await env.start({ sessions: [session] });

  // 0.3.0: WebServer 路由默认 auth "required" —— 未认证请求在进入 handler 前被
  // webserver/authorize waterfall 拦下（401/403 由 e2e-host 真机验证）。
  const route = mock.apiRoute();
  assert.equal(route.auth, "required", `路由应显式声明 auth:"required"（默认值，防回退）；实际=${JSON.stringify(route.auth)}`);

  // 若宿主异常地没有传入准入 Peer，必须 fail closed（503），不放行。
  const noPeer = await mock.api("checkpoints", { sessionId: "s-auth" }, { peer: null });
  assert.equal(noPeer.status, 503, await dumpApi("no-peer", noPeer));
  assert.equal(noPeer.json?.error?.code, "unavailable", JSON.stringify(noPeer.json));

  // 准入后的正常请求
  const allowed = await mock.api("checkpoints", { sessionId: "s-auth" });
  assert.equal(allowed.status, 200, await dumpApi("allowed", allowed));
  assert.equal(allowed.json.ok, true);
});


defineCase("api 校验: 405 / 404 / 400（坏 JSON、缺字段、错类型、超大 body）", async (env) => {
  const ws = await env.ws();
  const session = mkSession({ id: "s-validate", cwd: ws });
  const { mock } = await env.start({ sessions: [session] });

  const getRes = await mock.api("checkpoints", {}, { method: "GET" });
  assert.equal(getRes.status, 405, await dumpApi("GET", getRes));
  assert.equal(getRes.json?.error?.code, "method-error", JSON.stringify(getRes.json));

  const unknown = await mock.api("nope", {});
  assert.equal(unknown.status, 404, await dumpApi("unknown method", unknown));
  assert.equal(unknown.json?.error?.code, "not-found");

  const nested = await mock.api("checkpoints", {}, { url: "/dsh-ngplus/api/checkpoints/extra" });
  assert.equal(nested.status, 404, await dumpApi("nested path", nested));

  const badJson = await mock.api("checkpoints", "{not json");
  assert.equal(badJson.status, 400, await dumpApi("bad json", badJson));
  assert.equal(badJson.json?.error?.code, "bad-request");

  const missingField = await mock.api("checkpoints", {});
  assert.equal(missingField.status, 400, await dumpApi("missing sessionId", missingField));

  const wrongType = await mock.api("restore", { sessionId: "s-validate", atSeq: "1" });
  assert.equal(wrongType.status, 400, await dumpApi("invalid atSeq", wrongType));

  const wrongBool = await mock.api("restore", { sessionId: "s-validate", dryRun: "yes" });
  assert.equal(wrongBool.status, 400, await dumpApi("invalid dryRun", wrongBool));

  const huge = await mock.api("restore", JSON.stringify({ sessionId: "s-validate", pad: "x".repeat((1 << 20) + 16) }));
  assert.equal(huge.status, 400, `超大 body 应 400；实际 HTTP ${huge.status} body=${String(huge.body).slice(0, 200)}`);
});

defineCase("gitAutoCommit: 显式开启才在 turn/start 提交一次", async (env) => {
  await env.writeConfig({ gitAutoCommit: true });
  const ws = await env.ws();
  await initGitRepo(ws);
  const session = mkSession({ id: "s-git", cwd: ws });
  const { mock } = await env.start({ sessions: [session] });

  // 埋一个未提交改动
  await writeFile(join(ws, "a.txt"), "A1");
  await writeFile(join(ws, "seed.txt"), "seed changed\n");
  mock.emit(session, turnStart(0, 1));
  await waitFor(async () => {
    const log = await git(ws, ["log", "--format=%s"]);
    return log.ok && log.stdout.trim().split("\n").length >= 2;
  }, "git 自动提交出现第二个 commit");
  await waitForFile(baselinePath(env, "s-git"), "baseline 同时建立");

  const log = await git(ws, ["log", "--format=%s"]);
  const subjects = log.stdout.trim().split("\n");
  assert.equal(subjects[0], "dsh: checkpoint before turn 1", `commit message 不符：${JSON.stringify(subjects)}`);
  const status = await git(ws, ["status", "--porcelain"]);
  assert.equal(status.stdout.trim(), "", `提交后工作区应干净；实际=${status.stdout}`);
  assert.deepEqual(mock.warnings(), [], `不应有告警：${JSON.stringify(mock.warnings())}`);
});

defineCase("Dot coexistence: 默认不改 Git，输入历史仅只读直接用户消息", async (env) => {
  const ws = await env.ws();
  await initGitRepo(ws);
  const events = [
    ev("user/message", 1, { source: { kind: "user" }, content: [{ type: "text", text: "真实提问" }] }),
    ev("user/message", 2, { source: { kind: "tool" }, content: [{ type: "text", text: "不应读入" }] }),
    ev("user/message", 3, { source: { kind: "user" }, content: [{ type: "text", text: "再次提问" }] }),
    ev("user/message", 4, { source: { kind: "user" }, content: [{ type: "text", text: "x".repeat(65537) }] })
  ];
  const session = mkSession({ id: "s-coexist-history", cwd: ws, events });
  const { mock } = await env.start({ sessions: [session] });
  const capability = await mock.api("capabilities", {});
  assert.equal(capability.status, 200);
  assert.equal(capability.json.value.coinstalled.rewind, false);
  const history = await mock.api("inputHistory", { sessionId: session.id });
  assert.equal(history.status, 200);
  assert.deepEqual(history.json.value.items, ["真实提问", "再次提问"]);
  const bad = await mock.api("inputHistory", { sessionId: "../evil" });
  assert.equal(bad.status, 400);
  await writeFile(join(ws, "a.txt"), "A1");
  mock.emit(session, turnStart(5, 1));
  await waitForFile(baselinePath(env, session.id), "baseline");
  await sleep(250);
  assert.equal((await git(ws, ["log", "--format=%s"])).stdout.trim().split("\n").length, 1);
  assert.ok((await git(ws, ["status", "--porcelain"])).stdout.includes("a.txt"));
});

defineCase("gitAutoCommit: 非 git 目录静默跳过；gitAutoCommit:false 不提交", async (env) => {
  const plainWs = await env.ws("ws-plain");
  await writeFile(join(plainWs, "a.txt"), "A1");
  const session = mkSession({ id: "s-nogit", cwd: plainWs });
  const { mock } = await env.start({ sessions: [session] });
  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-nogit"), "非 git 目录仍建立 baseline");
  assert.equal(existsSync(join(plainWs, ".git")), false, "非 git 目录不应被初始化");
  assert.deepEqual(mock.warnings(), [], `非 git 目录不应告警：${JSON.stringify(mock.warnings())}`);
  mock.disposeAll();

  // gitAutoCommit:false
  const ws = await env.ws("ws-git-off");
  await initGitRepo(ws);
  process.env.DSH_HOME = join(env.root, "home-git-off");
  await mkdir(join(process.env.DSH_HOME, "storages", "dsh-ngplus"), { recursive: true });
  await writeFile(join(process.env.DSH_HOME, "storages", "dsh-ngplus", "config.json"), JSON.stringify({ gitAutoCommit: false }));
  const offSession = mkSession({ id: "s-git-off", cwd: ws });
  const { mock: offMock } = await env.start({ sessions: [offSession] });
  await writeFile(join(ws, "a.txt"), "A1");
  offMock.emit(offSession, turnStart(0, 1));
  await waitForFile(join(process.env.DSH_HOME, "storages", "dsh-ngplus", "s-git-off", "baseline.json"), "baseline");
  await sleep(250);
  const log = await git(ws, ["log", "--format=%s"]);
  assert.equal(log.stdout.trim().split("\n").length, 1, `gitAutoCommit:false 时不应新增提交：${JSON.stringify(log.stdout)}`);
  const status = await git(ws, ["status", "--porcelain"]);
  assert.ok(status.stdout.includes("a.txt"), `工作区应保持脏：${JSON.stringify(status.stdout)}`);
});

defineCase("大文件语义: >blobSizeCap 无内容、>trackSizeCap 无 sha，restore 如实 skipped", async (env) => {
  const ws = await env.ws();
  await env.writeConfig({ trackSizeCap: 100, blobSizeCap: 10 });
  const smallOriginal = "12345";
  const midOriginal = "m".repeat(50);
  const bigOriginal = "b".repeat(200);
  await writeFile(join(ws, "small.txt"), smallOriginal);
  await writeFile(join(ws, "mid.txt"), midOriginal);
  await writeFile(join(ws, "big.txt"), bigOriginal);
  const session = mkSession({ id: "s-big", cwd: ws, events: [], legacyEvents: true });
  const { mock } = await env.start({ sessions: [session] });

  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-big"), "baseline");
  const baseline = await readJsonFile(baselinePath(env, "s-big"));
  assert.ok(baseline.files["small.txt"].sha !== undefined, "小文件应有 sha");
  assert.ok(baseline.files["mid.txt"].sha !== undefined, `中等文件应有 sha（但无 blob）：${JSON.stringify(baseline.files["mid.txt"])}`);
  assert.equal(baseline.files["big.txt"].sha, undefined, `大文件不应有 sha：${JSON.stringify(baseline.files["big.txt"])}`);

  await writeFile(join(ws, "small.txt"), "changed-small");
  await writeFile(join(ws, "mid.txt"), "changed-mid");
  await writeFile(join(ws, "big.txt"), "changed-big");
  await writeFile(join(ws, "extra.txt"), "extra");
  mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-big", 1), "turn-1");

  const result = await mock.api("restore", { sessionId: "s-big", baseline: true });
  assert.equal(result.status, 200, await dumpApi("restore big", result));
  const value = result.json.value;
  await assertFileEquals(join(ws, "small.txt"), smallOriginal, "小文件应还原");
  await assertFileEquals(join(ws, "mid.txt"), "changed-mid", "超 blobSizeCap 的中等文件无法还原（内容未入 blob）");
  await assertFileEquals(join(ws, "big.txt"), "changed-big", "超 trackSizeCap 的大文件不跟踪");
  assert.equal(existsSync(join(ws, "extra.txt")), false, "baseline 之后新增文件应删除");
  const skipped = new Map(value.skipped.map((item) => [item.path, item.reason]));
  assert.equal(skipped.get("mid.txt"), "no-content", `mid.txt skip 原因应为 no-content：${JSON.stringify(value.skipped)}`);
  assert.equal(skipped.get("big.txt"), "too-large", `big.txt skip 原因应为 too-large：${JSON.stringify(value.skipped)}`);
});

defineCase("blob 预算: store 重建（session/disposed 清理内存态）后仍按磁盘已用字节执行 maxTotalBlobBytes", async (env) => {
  const ws = await env.ws();
  await env.writeConfig({ blobSizeCap: 1024, maxTotalBlobBytes: 10 });
  await writeFile(join(ws, "a.txt"), "aaaaaa"); // 6 bytes → baseline blob
  const session = mkSession({ id: "s-budget", cwd: ws, events: [] });
  const { mock } = await env.start({ sessions: [session] });
  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-budget"), "baseline");

  // 会话被清理 → 内存里的 store 被移除；下一轮事件会重建 store（内存计数从 0 开始）
  for (const handler of mock.handlers.get("session/disposed") ?? []) handler(session);
  await writeFile(join(ws, "b.txt"), "bbbbbb"); // 再 6 bytes：6(磁盘已有)+6 > 10，应跳过存内容
  mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-budget", 1), "turn-1");

  const cp = await readJsonFile(turnPath(env, "s-budget", 1));
  assert.ok(cp.files["b.txt"]?.sha !== undefined, `b.txt 应记录 sha：${JSON.stringify(cp.files["b.txt"])}`);
  assert.equal(existsSync(join(blobsDir(env, "s-budget"), cp.files["b.txt"].sha)), false, "重建后的 store 必须把磁盘上已用的 blob 字节计入预算（超限不落盘）");
  assert.ok(mock.warnings().some((line) => line.includes("blob storage over limit")), `应有超限告警：${JSON.stringify(mock.warnings())}`);

  const res = await mock.api("restore", { sessionId: "s-budget", baseline: true });
  assert.equal(res.status, 200, await dumpApi("restore budget", res));
  await assertFileEquals(join(ws, "a.txt"), "aaaaaa", "a.txt 应还原");
  assert.equal(existsSync(join(ws, "b.txt")), false, "baseline 之后新增的 b.txt 应删除");
});

defineCase("并发: 两次 restore 串行化互不踩；恢复期间 turn/end 快照不损坏", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, "a.txt"), "A1");
  const events = [];
  const session = mkSession({ id: "s-conc", cwd: ws, events, legacyEvents: true });
  const { mock } = await env.start({ sessions: [session] });

  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-conc"), "baseline");
  await writeFile(join(ws, "a.txt"), "A2");
  mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-conc", 1), "turn-1");
  mock.emit(session, turnStart(2, 2));
  await writeFile(join(ws, "a.txt"), "A3");
  mock.emit(session, turnEnd(3, 2));
  await waitForFile(turnPath(env, "s-conc", 2), "turn-2");

  // 同一 session 的两个 restore 并发：enqueue 串行 → 后完成的 atSeq=3 生效
  const [first, second] = await Promise.all([
    mock.api("restore", { sessionId: "s-conc", atSeq: 1 }),
    mock.api("restore", { sessionId: "s-conc", atSeq: 3 }),
  ]);
  assert.equal(first.status, 200, await dumpApi("concurrent#1", first));
  assert.equal(second.status, 200, await dumpApi("concurrent#2", second));
  assert.equal(first.json.value.mode, "turn");
  assert.equal(second.json.value.mode, "turn");
  await assertFileEquals(join(ws, "a.txt"), "A3", "串行化后应停在 atSeq=3 对应的 turn2 状态");

  // restore 与 turn/end 快照并发：两者都不得抛错，checkpoint JSON 必须完整可解析
  await writeFile(join(ws, "a.txt"), "A4");
  const restorePromise = mock.api("restore", { sessionId: "s-conc", atSeq: 1 });
  mock.emit(session, turnEnd(5, 3));
  const concurrentRestore = await restorePromise;
  assert.equal(concurrentRestore.status, 200, await dumpApi("restore during checkpoint", concurrentRestore));
  await waitForFile(turnPath(env, "s-conc", 3), "turn-3.json");
  const turn3 = await readJsonFile(turnPath(env, "s-conc", 3));
  assert.equal(turn3.turn, 3);
  assert.equal(turn3.endSeq, 5);
  const finalContent = await readFile(join(ws, "a.txt"), "utf8");
  assert.ok(["A2", "A4"].includes(finalContent), `并发后 a.txt 应为 A2 或 A4，实际=${JSON.stringify(finalContent)}`);
  assert.deepEqual(mock.warnings(), [], `并发不应产生告警：${JSON.stringify(mock.warnings())}`);
});

defineCase("安全: 被篡改的 checkpoint 不能越界写/删工作区外文件", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, "a.txt"), "A1");
  const events = [];
  const session = mkSession({ id: "s-trav", cwd: ws, events, legacyEvents: true });
  const first = await env.start({ sessions: [session] });
  first.mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-trav"), "baseline");
  await writeFile(join(ws, "a.txt"), "A2");
  first.mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-trav", 1), "turn-1");
  first.mock.disposeAll();

  // 新 apply 实例（内存缓存清空），篡改落盘的 turn-1.json 注入越界路径
  const outsideRel = join(env.root, "outside-victim.txt");
  const outsideAbs = join(env.root, "outside-abs.txt");
  const checkpoint = await readJsonFile(turnPath(env, "s-trav", 1));
  const sha = checkpoint.files["a.txt"].sha;
  checkpoint.files["../outside-victim.txt"] = { sha, size: 2, mtimeMs: 0 };
  checkpoint.files[outsideAbs] = { sha, size: 2, mtimeMs: 0 };
  await writeFile(turnPath(env, "s-trav", 1), JSON.stringify(checkpoint));

  const second = await env.start({ sessions: [session] });
  const result = await second.mock.api("restore", { sessionId: "s-trav", atSeq: 1 });
  assert.equal(result.status, 200, await dumpApi("tampered restore", result));
  assert.equal(existsSync(outsideRel), false, `不得写出工作区外的 ../outside-victim.txt：${outsideRel}`);
  assert.equal(existsSync(outsideAbs), false, `不得写出绝对路径文件：${outsideAbs}`);
  await assertFileEquals(join(ws, "a.txt"), "A2", "合法部分仍应正常还原");
});

defineCase("checkpoints: 未跟踪会话返回 tracking:false", async (env) => {
  const ws = await env.ws();
  const session = mkSession({ id: "s-track", cwd: ws });
  const { mock } = await env.start({ sessions: [session] });
  const res = await mock.api("checkpoints", { sessionId: "unknown-session" });
  assert.equal(res.status, 200, await dumpApi("checkpoints unknown", res));
  assert.deepEqual(res.json.value, { tracking: false, hasBaseline: false, checkpoints: [] });
});

defineCase("兼容: 旧 persistence.inspect() 契约的冷会话可跟踪与还原（修复不得回归）", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, "a.txt"), "A1");
  const events = [];
  const session = mkSession({ id: "s-legacy", cwd: ws, events, legacyEvents: true });
  const phase1 = await env.start({ sessions: [session] });
  phase1.mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-legacy"), "baseline");
  await writeFile(join(ws, "a.txt"), "A2");
  phase1.mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-legacy", 1), "turn-1");
  phase1.mock.disposeAll();

  // 冷会话（不在 ctx.sessions 里），只有旧版 inspect() 契约可用
  const legacyPersistence = mkLegacyPersistence([
    { header: { version: 4, id: "s-legacy", createdAt: Date.now(), cwd: ws, isSeeded: false }, events },
  ]);
  const cold = await env.start({ sessions: [], sessionPersistence: legacyPersistence });

  const list = await cold.mock.api("checkpoints", { sessionId: "s-legacy" });
  assert.equal(list.json.value.tracking, true, `旧 inspect 契约应可跟踪：${JSON.stringify(list.json.value)}`);
  await writeFile(join(ws, "a.txt"), "A3");
  const restore = await cold.mock.api("restore", { sessionId: "s-legacy", atSeq: 1 });
  assert.equal(restore.status, 200, await dumpApi("legacy inspect restore", restore));
  assert.equal(restore.json.value.mode, "turn", `旧 inspect 契约应命中 turn1：${JSON.stringify(restore.json.value)}`);
  await assertFileEquals(join(ws, "a.txt"), "A2", "旧 inspect 契约应还原 turn1 结束状态");
});

// ---- 0.2.1 真实宿主契约（已确认缺陷，XFAIL；修复后这些用例应转绿） -------------

defineCase(
  "真实 0.2.1 live Session（无 .events，只有 snapshotEvents）: restore(atSeq) 应还原上一轮",
  async (env) => {
    const ws = await env.ws();
    await writeFile(join(ws, "a.txt"), "A1");
    const events = [];
    // 关键：legacyEvents=false —— 与 0.2.1 Session 一致，没有 .events
    const session = mkSession({ id: "s-real", cwd: ws, events });
    const { mock } = await env.start({ sessions: [session] });

    mock.emit(session, turnStart(0, 1));
    await waitForFile(baselinePath(env, "s-real"), "baseline");
    await writeFile(join(ws, "a.txt"), "A2");
    mock.emit(session, turnEnd(1, 1));
    await waitForFile(turnPath(env, "s-real", 1), "turn-1");
    mock.emit(session, turnStart(2, 2));
    await writeFile(join(ws, "a.txt"), "A3");
    mock.emit(session, turnEnd(3, 2));
    await waitForFile(turnPath(env, "s-real", 2), "turn-2");

    const result = await mock.api("restore", { sessionId: "s-real", atSeq: 1 });
    assert.equal(result.status, 200, await dumpApi("real restore", result));
    const value = result.json.value;
    assert.equal(value.mode, "turn", `真实 Session 上 restore(atSeq=1) 应命中 turn1 检查点，实际=${JSON.stringify(value)}（读不到 events → resolveTarget 退化为 baseline）`);
    await assertFileEquals(join(ws, "a.txt"), "A2", "应还原到 turn1 结束状态 A2");
  },
  { knownBug: "BUG-1" },
);

defineCase(
  "真实 0.2.1 sessionPersistence（无 inspect，只有 stat/open）: 冷会话可跟踪与还原",
  async (env) => {
    const ws = await env.ws();
    await writeFile(join(ws, "a.txt"), "A1");
    const events = [];
    const session = mkSession({ id: "s-cold", cwd: ws, events, legacyEvents: true });
    // 阶段一：会话 live 时正常建 baseline + turn1/turn2 检查点（落盘在 DSH_HOME）
    const phase1 = await env.start({ sessions: [session] });
    phase1.mock.emit(session, turnStart(0, 1));
    await waitForFile(baselinePath(env, "s-cold"), "baseline");
    await writeFile(join(ws, "a.txt"), "A2");
    phase1.mock.emit(session, turnEnd(1, 1));
    await waitForFile(turnPath(env, "s-cold", 1), "turn-1");
    phase1.mock.emit(session, turnStart(2, 2));
    await writeFile(join(ws, "a.txt"), "A3");
    phase1.mock.emit(session, turnEnd(3, 2));
    await waitForFile(turnPath(env, "s-cold", 2), "turn-2");
    phase1.mock.disposeAll();

    // 阶段二：模拟重启后——会话不在内存里，非 live 服务只有真实 0.2.1 的 stat/open
    const header = { version: 4, id: "s-cold", createdAt: Date.now(), cwd: ws, isSeeded: false };
    const persistence = mkPersistence([{ header, events }]);
    const { mock } = await env.start({ sessions: [], sessionPersistence: persistence });

    await writeFile(join(ws, "a.txt"), "A4");
    const result = await mock.api("restore", { sessionId: "s-cold", atSeq: 3 });
    assert.equal(result.status, 200, await dumpApi("cold restore", result));
    assert.equal(result.json.value.mode, "turn", `冷会话应命中 turn2；实际=${JSON.stringify(result.json.value)}（workspaceRootOf/eventsOf 调用了不存在的 persistence.inspect）`);
    await assertFileEquals(join(ws, "a.txt"), "A3", "冷会话 restore(atSeq=3) 应还原 turn2 结束状态 A3");
    const list = await mock.api("checkpoints", { sessionId: "s-cold" });
    assert.equal(list.json.value.tracking, true, `冷会话应 tracking:true；实际=${JSON.stringify(list.json.value)}`);
    assert.equal(list.json.value.checkpoints.length, 2, `冷会话应看到 2 个检查点；实际=${JSON.stringify(list.json.value.checkpoints)}`);
  },
  { knownBug: "BUG-2" },
);

// ---------------------------------------------------------------------------
// 0.2.0 存档模块 / 落盘上限 / 同装检测
// ---------------------------------------------------------------------------

async function seedArchiveFixture(env) {
  const home = env.home;
  await mkdir(join(home, "sessions", "--ws-a--", "session-1"), { recursive: true });
  await writeFile(join(home, "sessions", "--ws-a--", "session-1", "session.v4.jsonl.zstd"), "logdata-1");
  await writeFile(join(home, "sessions", "--ws-a--", "session-1", "session.lock"), "lock");
  await mkdir(join(home, "sessions", "--ws-b--", "session-2"), { recursive: true });
  await writeFile(join(home, "sessions", "--ws-b--", "session-2", "session.v4.jsonl.zstd"), "logdata-2");
  await writeFile(join(home, "settings.yaml"), "theme: dark\n");
  await mkdir(join(home, "skills", "foo"), { recursive: true });
  await writeFile(join(home, "skills", "foo", "SKILL.md"), "# foo\n");
}

defineCase("存档: 备份→列表→校验→明细→演练→单会话找回→拒绝覆盖→删除", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();

  const status = await mock.api("status", {});
  assert.equal(status.status, 200, await dumpApi("status", status));
  assert.equal(status.json.value.archiveEnabled, true);
  assert.equal(status.json.value.coinstalled.rewind, false);
  assert.ok(status.json.value.dir.endsWith(join("storages", "dsh-ngplus")), `dir=${status.json.value.dir}`);

  const created = await mock.api("archiveCreate", { label: "测试备份" });
  assert.equal(created.status, 200, await dumpApi("archiveCreate", created));
  const a = created.json.value;
  assert.match(a.id, /^\d{8}-\d{6}-[a-z0-9]{4}$/, `id=${a.id}`);
  assert.equal(a.label, "测试备份");
  assert.equal(a.sessions, 2, `sessions=${a.sessions}`);
  assert.equal(a.files, 4, `files=${a.files}（2 条会话日志 + settings.yaml + SKILL.md；session.lock 不算）`);
  assert.equal(a.settings, 1);
  assert.equal(a.skills, 1);
  assert.deepEqual(a.pruned, []);

  const list = await mock.api("archiveList", {});
  assert.equal(list.status, 200);
  assert.equal(list.json.value.enabled, true);
  assert.equal(list.json.value.archives.length, 1);
  assert.equal(list.json.value.archives[0].id, a.id);

  const verify = await mock.api("archiveVerify", { id: a.id });
  assert.equal(verify.status, 200, await dumpApi("archiveVerify", verify));
  assert.equal(verify.json.value.ok, true);
  assert.equal(verify.json.value.files, 4);
  assert.deepEqual(verify.json.value.missing, []);
  assert.deepEqual(verify.json.value.mismatched, []);

  const detail = await mock.api("archiveDetail", { id: a.id });
  assert.equal(detail.status, 200);
  assert.equal(detail.json.value.sessions.length, 2);
  assert.ok(detail.json.value.sessions.some((s) => s.workspace === "--ws-a--" && s.sessionId === "session-1" && s.bytes === "logdata-1".length));
  assert.deepEqual(detail.json.value.settings, ["settings.yaml"]);
  assert.deepEqual(detail.json.value.skills, ["foo/SKILL.md"]);

  const drill = await mock.api("archiveDrill", { id: a.id });
  assert.equal(drill.status, 200, await dumpApi("archiveDrill", drill));
  assert.equal(drill.json.value.ok, true);
  assert.equal(drill.json.value.verified, 4);
  assert.equal(drill.json.value.sessions, 2);

  // 篡改归档内容：校验与演练都要如实报错
  const archivedSettings = join(env.home, "storages", "dsh-ngplus", "archives", a.id, "files", "settings", "settings.yaml");
  await writeFile(archivedSettings, "theme: tampered\n");
  const badVerify = await mock.api("archiveVerify", { id: a.id });
  assert.equal(badVerify.json.value.ok, false);
  assert.deepEqual(badVerify.json.value.mismatched, ["settings/settings.yaml"]);
  const badDrill = await mock.api("archiveDrill", { id: a.id });
  assert.equal(badDrill.json.value.ok, false);
  assert.deepEqual(badDrill.json.value.mismatched, ["settings/settings.yaml"]);
  await writeFile(archivedSettings, "theme: dark\n");
  assert.equal((await mock.api("archiveVerify", { id: a.id })).json.value.ok, true);

  // 目标已存在：拒绝覆盖
  const refused = await mock.api("archiveRestoreSession", { id: a.id, workspace: "--ws-a--", sessionId: "session-1" });
  assert.equal(refused.status, 400, await dumpApi("restore refused", refused));
  assert.match(refused.json.error.message, /已存在/);
  await assertFileEquals(join(env.home, "sessions", "--ws-a--", "session-1", "session.v4.jsonl.zstd"), "logdata-1");

  // 删掉原会话后找回：只补回这一条，session.lock 不进归档所以也不会回来
  await rm(join(env.home, "sessions", "--ws-a--", "session-1"), { recursive: true, force: true });
  const restored = await mock.api("archiveRestoreSession", { id: a.id, workspace: "--ws-a--", sessionId: "session-1" });
  assert.equal(restored.status, 200, await dumpApi("restore session", restored));
  assert.equal(restored.json.value.restored, 1);
  assert.equal(restored.json.value.bytes, "logdata-1".length);
  await assertFileEquals(join(env.home, "sessions", "--ws-a--", "session-1", "session.v4.jsonl.zstd"), "logdata-1");
  assert.equal(existsSync(join(env.home, "sessions", "--ws-a--", "session-1", "session.lock")), false);

  // 越界的 workspace / session 段直接拒绝
  const evil = await mock.api("archiveRestoreSession", { id: a.id, workspace: "..", sessionId: "x" });
  assert.equal(evil.status, 400);
  const evilId = await mock.api("archiveVerify", { id: "../../etc" });
  assert.equal(evilId.status, 400);

  // 删除
  const del = await mock.api("archiveDelete", { id: a.id });
  assert.equal(del.status, 200);
  assert.equal((await mock.api("archiveList", {})).json.value.archives.length, 0);
  const delAgain = await mock.api("archiveDelete", { id: a.id });
  assert.equal(delAgain.status, 400);
});

defineCase("存档: 关闭模块后不写新存档；重新打开后恢复，且不动 config.json 里其它键", async (env) => {
  await seedArchiveFixture(env);
  await env.writeConfig({ archive: false, gitAutoCommit: false });
  const { mock } = await env.start();

  const status = await mock.api("status", {});
  assert.equal(status.json.value.archiveEnabled, false);
  const refused = await mock.api("archiveCreate", { label: "" });
  assert.equal(refused.status, 400, await dumpApi("archiveCreate off", refused));
  assert.match(refused.json.error.message, /已关闭/);

  const on = await mock.api("setArchiveEnabled", { enabled: true });
  assert.equal(on.status, 200, await dumpApi("setArchiveEnabled", on));
  assert.deepEqual(on.json.value, { enabled: true });
  const created = await mock.api("archiveCreate", { label: "" });
  assert.equal(created.status, 200, await dumpApi("archiveCreate on", created));
  const raw = JSON.parse(await readFile(join(env.home, "storages", "dsh-ngplus", "config.json"), "utf8"));
  assert.equal(raw.archive, true);
  assert.equal(raw.gitAutoCommit, false, "改写 archive 开关时不能丢掉 config.json 的其它键");
  const bad = await mock.api("setArchiveEnabled", {});
  assert.equal(bad.status, 400);
});

defineCase("存档: 保留份数 maxArchives=2 时最旧的存档被清理，并在返回值里报告 pruned", async (env) => {
  await seedArchiveFixture(env);
  await env.writeConfig({ maxArchives: 2 });
  const { mock } = await env.start();

  const first = await mock.api("archiveCreate", { label: "A" });
  await sleep(5);
  const second = await mock.api("archiveCreate", { label: "B" });
  await sleep(5);
  const third = await mock.api("archiveCreate", { label: "C" });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(third.status, 200);
  assert.deepEqual(third.json.value.pruned, [first.json.value.id]);

  const list = await mock.api("archiveList", {});
  const ids = list.json.value.archives.map((x) => x.id).sort();
  assert.deepEqual(ids, [second.json.value.id, third.json.value.id].sort());
  assert.equal(existsSync(join(env.home, "storages", "dsh-ngplus", "archives", first.json.value.id)), false);
});

defineCase("存档: 清单里的畸形条目（非对象 / 缺字符串路径）不导致 list/detail/restore 500", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();

  const created = await mock.api("archiveCreate", { label: "畸形条目" });
  assert.equal(created.status, 200, await dumpApi("create", created));
  const id = created.json.value.id;
  const manPath = join(env.home, "storages", "dsh-ngplus", "archives", id, "manifest.json");
  const man = JSON.parse(await readFile(manPath, "utf8"));
  man.entries.push({}, "oops", { path: null }, { path: 123 });
  await writeFile(manPath, JSON.stringify(man));

  const list = await mock.api("archiveList", {});
  assert.equal(list.status, 200, await dumpApi("list", list));
  assert.equal(list.json.value.archives.length, 1, "畸形条目不应让整个存档从列表消失");

  const detail = await mock.api("archiveDetail", { id });
  assert.equal(detail.status, 200, await dumpApi("detail", detail));

  // 保留可读元数据，但缺损清单不能被视作完整且不能执行正常找回。
  assert.equal(list.json.value.archives[0].manifestDamaged, true);
  assert.equal(detail.json.value.invalidEntries, 4);
  const verify = await mock.api("archiveVerify", { id });
  const drill = await mock.api("archiveDrill", { id });
  assert.equal(verify.json.value.ok, false);
  assert.equal(drill.json.value.ok, false);
  await rm(join(env.home, "sessions", "--ws-a--", "session-1"), { recursive: true, force: true });
  const restore = await mock.api("archiveRestoreSession", { id, workspace: "--ws-a--", sessionId: "session-1" });
  assert.equal(restore.status, 400, await dumpApi("restore", restore));
  assert.equal(existsSync(join(env.home, "sessions", "--ws-a--", "session-1")), false);
});

defineCase("存档: 备份 / 找回 / 校验后不留 .tmp 临时文件残留", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();

  const created = await mock.api("archiveCreate", { label: "tmp 残留" });
  assert.equal(created.status, 200, await dumpApi("create", created));
  const id = created.json.value.id;
  await mock.api("archiveVerify", { id });
  await mock.api("archiveDrill", { id });

  const leftover = [];
  const walk = async (dir) => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) await walk(abs);
      else if (entry.name.endsWith(".tmp")) leftover.push(abs);
    }
  };
  await walk(join(env.home, "storages", "dsh-ngplus"));
  assert.deepEqual(leftover, [], `不应残留 .tmp 文件：${JSON.stringify(leftover)}`);
});

defineCase("存档: 采集真机活动配置（profiles/<name>/cordis.patch.yml + package.json），排除 node_modules/备份档/凭据", async (env) => {
  await seedArchiveFixture(env);
  // 0.3/0.4 真机 profile 布局：活动配置在 profiles/<name>/ 下
  const prof = join(env.home, "profiles", "web");
  await mkdir(join(prof, "node_modules", "foo"), { recursive: true });
  await writeFile(join(prof, "cordis.patch.yml"), "- insert: []\n");
  await writeFile(join(prof, "package.json"), JSON.stringify({
    name: "dsh-profile-web",
    dependencies: {},
    dsh: { profile: { bundles: ["@deepseek-ai/dsh-base"] } }
  }));
  await writeFile(join(prof, "cordis.patch.yml.bak-20261230"), "# old\n");
  await writeFile(join(prof, "whale-balance.mjs"), "export default {}\n");
  await writeFile(join(prof, ".credentials.yaml"), "token: leak\n");
  await writeFile(join(prof, "node_modules", "foo", "index.js"), "module.exports = {}\n");
  // home 根凭据：本就不走 profile 采集，显式断言不进归档
  await writeFile(join(env.home, ".credentials.yaml"), "token: root-leak\n");

  const { mock } = await env.start();
  const created = await mock.api("archiveCreate", {});
  assert.equal(created.status, 200, await dumpApi("create", created));
  const id = created.json.value.id;

  const detail = await mock.api("archiveDetail", { id });
  assert.equal(detail.status, 200, await dumpApi("detail", detail));
  assert.deepEqual(detail.json.value.settings.sort(), [
    "profiles/web/cordis.patch.yml",
    "profiles/web/package.json",
    "settings.yaml"
  ]);

  const archivedRoot = join(env.home, "storages", "dsh-ngplus", "archives", id, "files");
  const archivedFiles = [];
  const walk = async (dir) => {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const abs = join(dir, e.name);
      if (e.isDirectory()) await walk(abs);
      else archivedFiles.push(abs);
    }
  };
  await walk(archivedRoot);
  const rel = archivedFiles.map((f) => f.slice(archivedRoot.length + 1));
  for (const forbidden of [".credentials.yaml", "cordis.patch.yml.bak-20261230", "whale-balance.mjs"]) {
    assert.equal(rel.some((f) => f.endsWith(forbidden)), false, `不应收录 ${forbidden}：${JSON.stringify(rel)}`);
  }
  assert.equal(rel.some((f) => f.includes("node_modules")), false, `不应收录 node_modules：${JSON.stringify(rel)}`);

  const verify = await mock.api("archiveVerify", { id });
  assert.equal(verify.json.value.ok, true, `校验应通过：${JSON.stringify(verify.json.value)}`);
});

defineCase("落盘上限: 检查点会话目录超出 maxCheckpointSessions 时清最旧的，当前会话不动", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, "a.txt"), "A1");
  await env.writeConfig({ maxCheckpointSessions: 2, gitAutoCommit: false });
  const storage = join(env.home, "storages", "dsh-ngplus");
  await mkdir(join(storage, "session-old-1"), { recursive: true });
  await writeFile(join(storage, "session-old-1", "baseline.json"), "{}");
  await mkdir(join(storage, "session-old-2"), { recursive: true });
  await writeFile(join(storage, "session-old-2", "baseline.json"), "{}");
  const old = new Date(Date.now() - 3600_000);
  const mid = new Date(Date.now() - 1800_000);
  await utimes(join(storage, "session-old-1"), old, old);
  await utimes(join(storage, "session-old-2"), mid, mid);
  // Reserved data is not part of checkpoint retention even when it is older.
  for (const name of ["archives", "recycle", "exports", ".staging"]) {
    await mkdir(join(storage, name), { recursive: true });
    await writeFile(join(storage, name, "keep.json"), "{}");
    await utimes(join(storage, name), old, old);
  }

  const session = mkSession({ id: "s-new", cwd: ws });
  const { mock } = await env.start({ sessions: [session] });
  mock.emit(session, turnStart(0, 1));
  await waitFor(() => existsSync(join(storage, "s-new")), "新会话检查点目录建立");
  try {
    await waitFor(() => !existsSync(join(storage, "session-old-1")), "最旧的检查点目录被清理");
  } catch (cause) {
    const directories = await readdir(storage, { withFileTypes: true });
    const state = await Promise.all(directories.filter(e => e.isDirectory()).map(async e => ({
      name: e.name, mtimeMs: (await stat(join(storage, e.name))).mtimeMs
    })));
    throw new Error(`retention failed: directories=${JSON.stringify(state)} warnings=${JSON.stringify(mock.warnings())}`, { cause });
  }
  assert.equal(existsSync(join(storage, "session-old-2")), true, "较新的旧目录应保留");
  assert.equal(existsSync(join(storage, "s-new")), true, "当前会话目录不能删");
  for (const name of ["archives", "recycle", "exports", ".staging"]) {
    assert.equal(existsSync(join(storage, name, "keep.json")), true, `保留份数不能删除 ${name}`);
  }
  assert.ok(mock.warnings().some((m) => m.includes("pruned old checkpoint store session-old-1")), `warnings=${JSON.stringify(mock.warnings())}`);
});

defineCase("同装检测: 同一 profile 同时装 dsh-rewind 与 dsh-ngplus 时二周目退让（不记检查点，status 报告）", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, "a.txt"), "A1");
  await mkdir(join(env.home, "profiles", "web"), { recursive: true });
  await writeFile(join(env.home, "profiles", "web", "package.json"), JSON.stringify({
    name: "dsh-profile-web",
    dependencies: { "@xiaoyuyu6420/dsh-rewind": "0.3.9", "@xiaoyuyu6420/dsh-ngplus": "0.2.0" },
    dsh: { profile: { bundles: ["@xiaoyuyu6420/dsh-rewind", "@xiaoyuyu6420/dsh-ngplus"] } },
  }));
  const session = mkSession({ id: "s-co", cwd: ws });
  const { mock } = await env.start({ sessions: [session] });
  mock.emit(session, turnStart(0, 1));
  mock.emit(session, turnEnd(1, 1));

  const status = await mock.api("status", {});
  assert.equal(status.status, 200);
  assert.deepEqual(status.json.value.coinstalled, { rewind: true, profile: "web" });
  assert.deepEqual((await mock.api("capabilities", {})).json.value.coinstalled, { rewind: true, profile: "web" });
  assert.deepEqual((await mock.api("inputHistory", { sessionId: "s-co" })).json.value.items, []);
  const cps = await mock.api("checkpoints", { sessionId: "s-co" });
  assert.equal(cps.json.value.tracking, false, `同装时不应跟踪检查点；实际=${JSON.stringify(cps.json.value)}`);
  await sleep(100);
  assert.equal(existsSync(join(env.home, "storages", "dsh-ngplus", "s-co")), false, "同装时不应创建检查点目录");
});

defineCase("Dot coexistence: 其他 profile 同装不禁用当前 NG+", async (env) => {
  const active = join(env.home, "profiles", "web");
  const inactive = join(env.home, "profiles", "desktop");
  await mkdir(active, { recursive: true });
  await mkdir(inactive, { recursive: true });
  const ng = "@xiaoyuyu6420/dsh-ngplus", rw = "@xiaoyuyu6420/dsh-rewind";
  await writeFile(join(active, "package.json"), JSON.stringify({ dependencies: { [ng]: "0.6.0" } }));
  await writeFile(join(inactive, "package.json"), JSON.stringify({ dependencies: { [ng]: "0.6.0", [rw]: "0.3.9" } }));
  const session = mkSession({ id: "s-active-profile", cwd: await env.ws() });
  const { mock } = await env.start({ sessions: [session], profileContext: { name: "web", dir: active } });
  assert.deepEqual((await mock.api("capabilities", {})).json.value.coinstalled, { rewind: false });
  assert.equal((await mock.api("checkpoints", { sessionId: "s-active-profile" })).json.value.tracking, true);
});

defineCase("Dot coexistence: 已安装但禁用 Rewind，NG+ 重启后恢复跟踪", async (env) => {
  const active = join(env.home, "profiles", "web");
  await mkdir(active, { recursive: true });
  const ng = "@xiaoyuyu6420/dsh-ngplus", rw = "@xiaoyuyu6420/dsh-rewind";
  await writeFile(join(active, "package.json"), JSON.stringify({ dependencies: { [ng]: "0.6.0", [rw]: "0.3.9" } }));
  const session = mkSession({ id: "s-disabled-peer", cwd: await env.ws() });
  const { mock } = await env.start({ sessions: [session], profileContext: { name: "web", dir: active, startedBundles: [ng, rw] },
    pluginInventory: { list: async () => ({ entries: [{ moduleName: ng, enabled: true }, { moduleName: rw, enabled: false }] }) } });
  assert.deepEqual((await mock.api("capabilities", {})).json.value.coinstalled, { rewind: false });
  mock.emit(session, turnStart(0, 1));
  await waitFor(() => existsSync(join(env.home, "storages", "dsh-ngplus", "s-disabled-peer", "baseline.json")), "disabled peer no longer blocks baseline");
});

defineCase("Dot coexistence: 活动清单存在 Rewind 时仍退让", async (env) => {
  const session = mkSession({ id: "s-runtime-peer", cwd: await env.ws() });
  const { mock } = await env.start({ sessions: [session], profileContext: { name: "web", dir: join(env.home, "profiles", "web") },
    pluginInventory: { list: async () => ({ entries: [{ moduleName: "@xiaoyuyu6420/dsh-ngplus", enabled: true }, { moduleName: "@xiaoyuyu6420/dsh-rewind", enabled: true, fiberPhase: "loading" }] }) } });
  assert.deepEqual((await mock.api("capabilities", {})).json.value.coinstalled, { rewind: true, profile: "web" });
  assert.equal((await mock.api("checkpoints", { sessionId: "s-runtime-peer" })).json.value.tracking, false);
});

defineCase("同装检测: profile 里只有二周目时照常跟踪（不误伤）", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, "a.txt"), "A1");
  await mkdir(join(env.home, "profiles", "web"), { recursive: true });
  await writeFile(join(env.home, "profiles", "web", "package.json"), JSON.stringify({
    name: "dsh-profile-web",
    dependencies: { "@xiaoyuyu6420/dsh-ngplus": "0.2.0" },
    dsh: { profile: { bundles: ["@xiaoyuyu6420/dsh-ngplus"] } },
  }));
  const session = mkSession({ id: "s-solo", cwd: ws });
  const { mock } = await env.start({ sessions: [session] });
  const status = await mock.api("status", {});
  assert.deepEqual(status.json.value.coinstalled, { rewind: false });
  mock.emit(session, turnStart(0, 1));
  await waitFor(() => existsSync(join(env.home, "storages", "dsh-ngplus", "s-solo", "baseline.json")), "baseline 建立");
  const cps = await mock.api("checkpoints", { sessionId: "s-solo" });
  assert.equal(cps.json.value.tracking, true);
});

defineCase("导出/导入: ZIP 往返（导出 → 新 home 预览 → 导入），已有文件跳过不覆盖", async (env) => {
  await seedArchiveFixture(env);
  const storage = join(env.home, "storages", "dsh-ngplus");
  // 一个会话检查点目录（导出包应包含它）
  await mkdir(join(storage, "sess-ckpt", "blobs"), { recursive: true });
  await writeFile(join(storage, "sess-ckpt", "blobs", "abc"), "checkpoint-blob-data");
  await writeFile(join(storage, "sess-ckpt", "baseline.json"), JSON.stringify({ files: {} }));
  await env.writeConfig({ archive: true, marker: "roundtrip" });
  const { mock } = await env.start();
  const created = await mock.api("archiveCreate", { label: "导出用" });
  assert.equal(created.status, 200, await dumpApi("create", created));

  const exported = await mock.transfer("GET", "export");
  assert.equal(exported.status, 200, `HTTP ${exported.status} body=${exported.body.slice(0, 200)}`);
  assert.equal(exported.headers["content-type"], "application/zip");
  assert.match(exported.headers["content-disposition"], /^attachment; filename="dsh-ngplus-export-\d{14}\.zip"$/);
  assert.equal(exported.buffer.subarray(0, 2).toString("latin1"), "PK");
  const zip = exported.buffer;

  // 换一个干净的 home（新机器）：只改 DSH_HOME，把原 storage 先移走
  const freshRoot = await mkdtemp(join(tmpdir(), "dsh-ngplus-unit-fresh-"));
  const freshHome = join(freshRoot, "dsh-home");
  await mkdir(freshHome, { recursive: true });
  process.env.DSH_HOME = freshHome;
  const { mock: fresh } = await env.start();

  const preview = await fresh.transfer("POST", "import?dryRun=1", zip);
  assert.equal(preview.status, 200, `HTTP ${preview.status} body=${preview.body.slice(0, 200)}`);
  const pv = preview.json.value;
  assert.equal(pv.dryRun, true);
  assert.equal(pv.willWrite, pv.files, `预览应全部可写：${JSON.stringify(pv)}`);
  assert.equal(pv.skipped, 0);
  assert.ok((pv.archives ?? []).includes(created.json.value.id), `archives=${JSON.stringify(pv.archives)}`);
  assert.ok((pv.sessions ?? []).includes("sess-ckpt"), `sessions=${JSON.stringify(pv.sessions)}`);
  // 预览不落盘
  assert.equal(existsSync(join(freshHome, "storages", "dsh-ngplus", "sess-ckpt", "baseline.json")), false);

  const applied = await fresh.transfer("POST", "import?dryRun=0", zip);
  assert.equal(applied.status, 200, `HTTP ${applied.status} body=${applied.body.slice(0, 200)}`);
  assert.equal(applied.json.value.imported, pv.files);
  assert.equal(await readFile(join(freshHome, "storages", "dsh-ngplus", "sess-ckpt", "blobs", "abc"), "utf8"), "checkpoint-blob-data");
  assert.equal(await readFile(join(freshHome, "storages", "dsh-ngplus", "archives", created.json.value.id, "files", "skills", "foo", "SKILL.md"), "utf8"), "# foo\n");
  assert.equal(JSON.parse(await readFile(join(freshHome, "storages", "dsh-ngplus", "config.json"), "utf8")).marker, "roundtrip", "config.json 应随包导出并写入新 home");

  // 再导入一次：同名文件全部跳过，不覆盖
  await writeFile(join(freshHome, "storages", "dsh-ngplus", "config.json"), JSON.stringify({ archive: true, custom: "keep-me" }));
  const again = await fresh.transfer("POST", "import?dryRun=0", zip);
  assert.equal(again.status, 200, `HTTP ${again.status} body=${again.body.slice(0, 200)}`);
  assert.equal(again.json.value.imported, 0, `二次导入不应写入：${JSON.stringify(again.json.value)}`);
  assert.equal(again.json.value.skipped > 0, true);
  const cfgAfter = JSON.parse(await readFile(join(freshHome, "storages", "dsh-ngplus", "config.json"), "utf8"));
  assert.equal(cfgAfter.custom, "keep-me", "已有 config.json 不被覆盖");
  await rm(freshRoot, { recursive: true, force: true });
});

defineCase("导出/导入: 篡改条目、截断、越界路径、清单外文件、伪装扩展名都整包拒绝且不落盘", async (env) => {
  const zipMod = await import(pathToFileURL(join(REPO, "lib", "zip.js")).href);
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  await mock.api("archiveCreate", { label: "好包" });
  const good = (await mock.transfer("GET", "export")).buffer;

  // 1) 截断
  const truncated = await mock.transfer("POST", "import?dryRun=0", good.subarray(0, Math.floor(good.length / 2)));
  assert.equal(truncated.status, 400, `截断包应 400，实际 HTTP ${truncated.status}`);
  assert.match(truncated.json.error.message, /ZIP|截断|目录/);

  // 2) 非 ZIP
  const notZip = await mock.transfer("POST", "import?dryRun=0", Buffer.from("hello world, not a zip"));
  assert.equal(notZip.status, 400);

  // 3) 空请求体
  const empty = await mock.transfer("POST", "import?dryRun=0", Buffer.alloc(0));
  assert.equal(empty.status, 400);

  // 4) 清单内文件的字节被改（CRC 仍自洽）→ sha256 与清单不符
  const map = zipMod.readZip(good);
  const manifest = JSON.parse(map.get("ngplus-export.json").data.toString("utf8"));
  const victim = manifest.entries[0].path;
  const tamperedEntries = [];
  for (const [name, item] of map) {
    tamperedEntries.push({ name, data: name === victim ? Buffer.concat([item.data, Buffer.from("X")]) : item.data });
  }
  const tampered = zipMod.buildZip(tamperedEntries);
  const tRes = await mock.transfer("POST", "import?dryRun=0", tampered);
  assert.equal(tRes.status, 400, `篡改包应 400：${tRes.body.slice(0, 160)}`);
  assert.match(tRes.json.error.message, /校验和不符|大小与清单不符/);

  // 5) 越界路径条目（清单 + zip 里都写 ../../escape.txt）
  const evilManifest = JSON.parse(JSON.stringify(manifest));
  evilManifest.entries.push({ path: "archives/../../../../escape.txt", size: 4, sha256: zipMod.crc32 ? "0".repeat(64) : "" });
  // 直接构造一个含 ../ 条目的 zip（buildZip 自己会拒绝，所以手工拼一个）
  const evilZip = (() => {
    const name = "../escape.txt";
    const data = Buffer.from("evil");
    const crc = zipMod.crc32(data);
    const nb = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(0, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nb.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(0x0800, 8); cd.writeUInt16LE(0, 10);
    cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nb.length, 28);
    const cdOff = local.length + nb.length + data.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(cd.length + nb.length, 12); eocd.writeUInt32LE(cdOff, 16);
    return Buffer.concat([local, nb, data, cd, nb, eocd]);
  })();
  const eRes = await mock.transfer("POST", "import?dryRun=0", evilZip);
  assert.equal(eRes.status, 400, `越界路径应 400：${eRes.body.slice(0, 160)}`);
  assert.match(eRes.json.error.message, /不安全|缺少/);
  assert.equal(existsSync(join(env.root, "escape.txt")), false);
  assert.equal(existsSync(join(env.home, "escape.txt")), false);

  // 6) 清单外文件（在合规包里偷偷加一个文件）→ 拒绝
  const extraEntries = [...map].map(([name, item]) => ({ name, data: item.data }));
  extraEntries.push({ name: "sessions/x/y.jsonl", data: Buffer.from("{}") });
  const extraZip = zipMod.buildZip(extraEntries);
  const xRes = await mock.transfer("POST", "import?dryRun=1", extraZip);
  assert.equal(xRes.status, 400);
  assert.match(xRes.json.error.message, /清单之外/);
});

defineCase("导出/导入: 模块关闭时 400；方法不对 405；无 peer 503", async (env) => {
  await seedArchiveFixture(env);
  await env.writeConfig({ archive: false });
  const { mock } = await env.start();

  const expOff = await mock.transfer("GET", "export");
  assert.equal(expOff.status, 400, `关闭时导出应 400：${expOff.body.slice(0, 120)}`);
  const impOff = await mock.transfer("POST", "import?dryRun=1", Buffer.from("x"));
  assert.equal(impOff.status, 400);

  const postExport = await mock.transfer("POST", "export");
  assert.equal(postExport.status, 405);
  const getImport = await mock.transfer("GET", "import");
  assert.equal(getImport.status, 405);
  const unknown = await mock.transfer("GET", "nope");
  assert.equal(unknown.status, 404);
  const noPeer = await mock.transfer("GET", "export", undefined, { peer: null });
  assert.equal(noPeer.status, 503);
});

defineCase("分叉映射: lineageRecord 幂等/校验/环拒绝/并发不丢边 + lineageTree 连通块与存活信息", async (env) => {
  const ws = await env.ws();
  await mkdir(join(env.home, "storages", "dsh-ngplus"), { recursive: true });
  const session = mkSession({ id: "p1", cwd: ws });
  const persistence = mkPersistence([{ header: { id: "child-1", cwd: ws, parentSession: null }, events: [] }]);
  const { mock } = await env.start({ sessions: [session], sessionPersistence: persistence });
  const lineagePath = join(env.home, "storages", "dsh-ngplus", "lineage.json");

  const rec = await mock.api("lineageRecord", { childSessionId: "child-1", parentSessionId: "p1", atSeq: 5, summary: "  第一轮\n\n问题  " });
  assert.equal(rec.status, 200, await dumpApi("lineageRecord", rec));
  assert.equal(rec.json.value.edge.child, "child-1");
  assert.equal(rec.json.value.edge.parent, "p1");
  assert.equal(rec.json.value.edge.atSeq, 5);
  assert.equal(rec.json.value.edge.summary, "第一轮 问题", "摘要应折叠空白");
  assert.equal(rec.json.value.edges, 1);
  assert.equal(rec.json.value.replaced, false);
  const disk = await readJsonFile(lineagePath);
  assert.equal(disk.schema, 1);
  assert.equal(disk.edges.length, 1);
  const createdAt = rec.json.value.edge.createdAt;

  // 幂等覆盖：同 child 再记一次 → 边数不变，atSeq 更新，createdAt 保留，摘要截断到 80
  const longText = "长".repeat(200);
  const rec2 = await mock.api("lineageRecord", { childSessionId: "child-1", parentSessionId: "p1", atSeq: 7, summary: longText });
  assert.equal(rec2.status, 200, await dumpApi("lineageRecord#2", rec2));
  assert.equal(rec2.json.value.replaced, true);
  assert.equal(rec2.json.value.edges, 1);
  assert.equal(rec2.json.value.edge.atSeq, 7);
  assert.equal(rec2.json.value.edge.createdAt, createdAt);
  assert.ok(rec2.json.value.edge.summary.length <= 80, `摘要长度=${rec2.json.value.edge.summary.length}`);

  // lineageTree：从子会话看，连通块含父 + 子，root 是父
  const tree = await mock.api("lineageTree", { sessionId: "child-1" });
  assert.equal(tree.status, 200, await dumpApi("lineageTree", tree));
  const t = tree.json.value;
  assert.equal(t.root, "p1");
  assert.equal(t.nodes.length, 2);
  const nodeP = t.nodes.find((n) => n.id === "p1");
  const nodeC = t.nodes.find((n) => n.id === "child-1");
  assert.equal(nodeP.parentId, null);
  assert.equal(nodeP.exists, true, "live 会话应识别为存在");
  assert.equal(nodeP.cwd, ws);
  assert.equal(nodeC.parentId, "p1");
  assert.equal(nodeC.atSeq, 7);
  assert.equal(nodeC.exists, true, "持久化里有头的冷会话也应为 exists=true");
  assert.equal(nodeC.cwd, ws);
  assert.equal(nodeC.isCurrent, true);
  assert.equal(nodeP.isCurrent, false);
  assert.equal(t.edges, 1);

  // 从父会话看，拿到同一个连通块
  const treeP = await mock.api("lineageTree", { sessionId: "p1" });
  assert.equal(treeP.json.value.nodes.length, 2);
  assert.equal(treeP.json.value.root, "p1");

  // 无关会话：只有自己一个节点
  const lone = await mock.api("lineageTree", { sessionId: "nobody-here" });
  assert.equal(lone.status, 200);
  assert.equal(lone.json.value.nodes.length, 1);
  assert.equal(lone.json.value.nodes[0].exists, false, "查不到头的会话 exists=false");
  assert.equal(lone.json.value.edges, 0);

  // 校验：缺字段 / 非法 ID / 自己当父 / 负 atSeq / 小数 atSeq → 400
  for (const [label, payload] of [
    ["缺 child", { parentSessionId: "p1" }],
    ["缺 parent", { childSessionId: "child-1" }],
    ["路径字符 ID", { childSessionId: "a/b", parentSessionId: "p1" }],
    ["点 ID", { childSessionId: "..", parentSessionId: "p1" }],
    ["自己当父", { childSessionId: "p1", parentSessionId: "p1" }],
    ["负 atSeq", { childSessionId: "c9", parentSessionId: "p1", atSeq: -1 }],
    ["小数 atSeq", { childSessionId: "c9", parentSessionId: "p1", atSeq: 1.5 }],
  ]) {
    const bad = await mock.api("lineageRecord", payload);
    assert.equal(bad.status, 400, `${label} 应 400，实际 HTTP ${bad.status}`);
  }
  // 环拒绝：已有 child-1 → p1，再记 p1 → child-1 必须 400
  const cyc = await mock.api("lineageRecord", { childSessionId: "p1", parentSessionId: "child-1" });
  assert.equal(cyc.status, 400, `成环应 400：${cyc.body.slice(0, 120)}`);
  assert.match(cyc.json.error.message, /环/);
  assert.equal((await readJsonFile(lineagePath)).edges.length, 1, "被拒绝的请求不能改盘");

  // 并发 10 条：串行链保证不丢边
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) =>
    mock.api("lineageRecord", { childSessionId: `k${i}`, parentSessionId: "p1", atSeq: i, summary: `并发 ${i}` })));
  for (const r of results) assert.equal(r.status, 200, `并发写失败：${r.body.slice(0, 120)}`);
  const after = await readJsonFile(lineagePath);
  assert.equal(after.edges.length, 11, `并发后边数=${after.edges.length}（应为 11）`);
  const tree2 = await mock.api("lineageTree", { sessionId: "child-1" });
  assert.equal(tree2.json.value.nodes.length, 12, "连通块应包含父 + 子 + 10 个并发子节点");
});

defineCase("分叉映射: 上限剪枝 maxLineageEdges=3 时最旧的边被剪掉", async (env) => {
  await env.writeConfig({ maxLineageEdges: 3 });
  const { mock } = await env.start();
  for (let i = 0; i < 5; i += 1) {
    const r = await mock.api("lineageRecord", { childSessionId: `c${i}`, parentSessionId: "root", atSeq: i });
    assert.equal(r.status, 200, `记录 c${i} 失败：${r.body.slice(0, 120)}`);
    if (i >= 3) assert.equal(r.json.value.pruned, 1, `第 ${i + 1} 条应剪掉 1 条旧边`);
  }
  const disk = await readJsonFile(join(env.home, "storages", "dsh-ngplus", "lineage.json"));
  assert.deepEqual(disk.edges.map((e) => e.child), ["c2", "c3", "c4"], "保留最新的 3 条");
});

defineCase("分叉映射: 坏/缺失 lineage.json 容错；导出导入对已有 lineage 按 child 合并", async (env) => {
  await seedArchiveFixture(env);
  await env.writeConfig({ archive: true });
  const dir = join(env.home, "storages", "dsh-ngplus");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "lineage.json"), "{ 这不是 JSON");
  const { mock } = await env.start();

  const tree = await mock.api("lineageTree", { sessionId: "s1" });
  assert.equal(tree.status, 200, `坏文件不应 500：${tree.body.slice(0, 120)}`);
  assert.equal(tree.json.value.nodes.length, 1);
  const rec = await mock.api("lineageRecord", { childSessionId: "s1", parentSessionId: "s0", atSeq: null, summary: "重写" });
  assert.equal(rec.status, 200, `坏文件后可重写：${rec.body.slice(0, 120)}`);
  assert.equal((await readJsonFile(join(dir, "lineage.json"))).edges.length, 1);

  // 导出包应该带上 lineage.json
  const zipMod = await import(pathToFileURL(join(REPO, "lib", "zip.js")).href);
  const exported = await mock.transfer("GET", "export");
  assert.equal(exported.status, 200);
  const zip = exported.buffer;
  assert.equal(zipMod.readZip(zip).has("lineage.json"), true, "导出包应包含 lineage.json");

  // 新 home 预置一条旧边：导入后应合并（两边都在），再次导入不新增
  const freshRoot = await mkdtemp(join(tmpdir(), "dsh-ngplus-unit-lineage-"));
  const freshHome = join(freshRoot, "dsh-home");
  await mkdir(join(freshHome, "storages", "dsh-ngplus"), { recursive: true });
  await writeFile(join(freshHome, "storages", "dsh-ngplus", "lineage.json"), JSON.stringify({
    schema: 1,
    edges: [{ child: "old-child", parent: "old-parent", atSeq: 1, summary: "旧边", createdAt: 1 }],
  }));
  process.env.DSH_HOME = freshHome;
  const { mock: fresh } = await env.start();

  const preview = await fresh.transfer("POST", "import?dryRun=1", zip);
  assert.equal(preview.status, 200, `预览失败：${preview.body.slice(0, 160)}`);
  assert.equal(preview.json.value.lineageNewEdges, 1, `应报告合并 1 条新边：${JSON.stringify(preview.json.value)}`);
  const applied = await fresh.transfer("POST", "import?dryRun=0", zip);
  assert.equal(applied.status, 200, `导入失败：${applied.body.slice(0, 160)}`);
  const merged = await readJsonFile(join(freshHome, "storages", "dsh-ngplus", "lineage.json"));
  assert.deepEqual(merged.edges.map((e) => e.child).sort(), ["old-child", "s1"], "旧边保留 + 新边并入");
  const again = await fresh.transfer("POST", "import?dryRun=0", zip);
  assert.equal(again.json.value.lineageNewEdges, 0);
  assert.equal(again.json.value.imported, 0);
  const mergedAgain = await readJsonFile(join(freshHome, "storages", "dsh-ngplus", "lineage.json"));
  assert.equal(mergedAgain.edges.length, 2, "再次导入不应重复加边");
  await rm(freshRoot, { recursive: true, force: true });
});

defineCase("回退预览 preview: 文件清单与行级 diff 对齐 restore 语义，且只读不落盘", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, "a.txt"), "one\ntwo\nthree\n");
  await writeFile(join(ws, "old.txt"), "gone soon\n");
  const session = mkSession({ id: "s-prev", cwd: ws, events: [], legacyEvents: true });
  const { mock } = await env.start({ sessions: [session] });
  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-prev"), "baseline");

  await writeFile(join(ws, "a.txt"), "one\nTWO\nthree\nfour\n");
  await writeFile(join(ws, "new.txt"), "hello\n");
  await writeFile(join(ws, "old.txt"), "still here\n");
  mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-prev", 1), "turn-1");

  // turn1 之后：a 再改、new 追加、old 删除、extra 新增
  await writeFile(join(ws, "a.txt"), "one\nTWO\nthree\nFOUR\n");
  await writeFile(join(ws, "new.txt"), "hello\nworld\n");
  await rm(join(ws, "old.txt"));
  await writeFile(join(ws, "extra.txt"), "extra\n");

  const res = await mock.api("preview", { sessionId: "s-prev", atSeq: 1 });
  assert.equal(res.status, 200, await dumpApi("preview", res));
  const v = res.json.value;
  assert.equal(v.mode, "turn");
  assert.deepEqual(v.boundary, { turn: 1, endSeq: 1 });
  assert.equal(v.restored, 3, `restored 应为 3（a/new/old）：${JSON.stringify(v.files)}`);
  assert.equal(v.deleted, 1);
  assert.equal(v.skipped, 0);
  assert.equal(v.totalFiles, 4);
  const byPath = new Map(v.files.map((f) => [f.path, f]));
  assert.equal(byPath.get("a.txt").action, "modify");
  assert.equal(byPath.get("new.txt").action, "modify");
  assert.equal(byPath.get("old.txt").action, "add");
  assert.equal(byPath.get("extra.txt").action, "delete");

  const da = byPath.get("a.txt").diff;
  assert.equal(da.kind, "text");
  assert.equal(da.added, 1, JSON.stringify(da));
  assert.equal(da.removed, 1);
  assert.equal(da.hunks.length, 1);
  assert.ok(da.hunks[0].lines.some((l) => l.t === "-" && l.s === "FOUR"), `a.txt diff 应含 -FOUR：${JSON.stringify(da)}`);
  assert.ok(da.hunks[0].lines.some((l) => l.t === "+" && l.s === "four"), `a.txt diff 应含 +four：${JSON.stringify(da)}`);
  const dn = byPath.get("new.txt").diff;
  assert.equal(dn.kind, "text");
  assert.equal(dn.removed, 1);
  assert.equal(dn.added, 0);
  assert.ok(dn.hunks[0].lines.some((l) => l.t === "-" && l.s === "world"), `new.txt diff 应含 -world：${JSON.stringify(dn)}`);
  const de = byPath.get("extra.txt").diff;
  assert.equal(de.kind, "text");
  assert.equal(de.removed, 1);
  const dob = byPath.get("old.txt").diff;
  assert.equal(dob.kind, "text");
  assert.equal(dob.added, 1);

  // preview 只读：当前文件状态没变
  await assertFileEquals(join(ws, "a.txt"), "one\nTWO\nthree\nFOUR\n", "preview 不得改 a.txt");
  assert.equal(existsSync(join(ws, "extra.txt")), true, "preview 不得删 extra.txt");
  assert.equal(existsSync(join(ws, "old.txt")), false, "preview 不得恢复 old.txt");

  // 未知会话 → mode none，不报错
  const none = await mock.api("preview", { sessionId: "no-such-session", atSeq: 1 });
  assert.equal(none.status, 200);
  assert.equal(none.json.value.mode, "none");
  assert.equal(none.json.value.restorable, false);
  assert.deepEqual(none.json.value.files, []);
});

defineCase("回退预览 preview: 二进制 / 超大文件 / 缺 blob 的退化与计数，与 restore dryRun 对齐", async (env) => {
  const ws = await env.ws();
  await writeFile(join(ws, "bin.dat"), Buffer.from([0, 1, 2]));
  await writeFile(join(ws, "big.txt"), `${"a".repeat(300 * 1024)}\n`);
  await writeFile(join(ws, "lost.txt"), "unique-lost-payload-v1\n");
  await writeFile(join(ws, "keep.txt"), "same\n");
  const session = mkSession({ id: "s-prev2", cwd: ws, events: [], legacyEvents: true });
  const { mock } = await env.start({ sessions: [session] });
  mock.emit(session, turnStart(0, 1));
  await waitForFile(baselinePath(env, "s-prev2"), "baseline");

  await writeFile(join(ws, "bin.dat"), Buffer.from([0, 1, 2, 3]));
  await writeFile(join(ws, "big.txt"), `${"a".repeat(300 * 1024)}b\n`);
  await writeFile(join(ws, "lost.txt"), "unique-lost-payload-v2\n");
  mock.emit(session, turnEnd(1, 1));
  await waitForFile(turnPath(env, "s-prev2", 1), "turn-1");

  // 当前：三份都再改，keep.txt 不动
  await writeFile(join(ws, "bin.dat"), Buffer.from([0, 1, 2, 3, 4]));
  await writeFile(join(ws, "big.txt"), `${"a".repeat(300 * 1024)}c\n`);
  await writeFile(join(ws, "lost.txt"), "unique-lost-payload-v3\n");

  // 删掉 lost.txt 在 turn-1 检查点里需要的那份 blob，模拟内容缺失
  const cp = await readJsonFile(turnPath(env, "s-prev2", 1));
  const lostSha = cp.files["lost.txt"].sha;
  assert.ok(typeof lostSha === "string" && lostSha.length > 0, "turn-1 应记录 lost.txt 的 sha");
  await rm(join(blobsDir(env, "s-prev2"), lostSha));

  const res = await mock.api("preview", { sessionId: "s-prev2", atSeq: 1 });
  assert.equal(res.status, 200, await dumpApi("preview 2", res));
  const v = res.json.value;
  assert.equal(v.restored, 2, `restored 应为 2（bin/big）：${JSON.stringify(v.files)}`);
  assert.equal(v.deleted, 0);
  assert.equal(v.skipped, 1, `lost.txt 应跳过：${JSON.stringify(v.files)}`);
  const byPath = new Map(v.files.map((f) => [f.path, f]));
  assert.equal(byPath.get("bin.dat").diff.kind, "binary", JSON.stringify(byPath.get("bin.dat")));
  assert.equal(byPath.get("big.txt").diff.kind, "too-large", JSON.stringify(byPath.get("big.txt")));
  assert.equal(byPath.get("lost.txt").action, "skip");
  assert.equal(byPath.get("lost.txt").reason, "no-content");
  assert.equal(byPath.has("keep.txt"), false, "未改动的文件不列");

  // 和 restore dryRun 的计数对齐
  const dry = await mock.api("restore", { sessionId: "s-prev2", atSeq: 1, dryRun: true });
  assert.equal(dry.status, 200, await dumpApi("dryRun", dry));
  assert.equal(v.restored, dry.json.value.restored.length);
  assert.equal(v.deleted, dry.json.value.deleted.length);
  assert.equal(v.skipped, dry.json.value.skipped.length);
});

defineCase("diff 单元: 公共前后缀裁剪 / 上下文合并 / 截断 / 超多行放弃 / 换行归一 / 二进制判断", async () => {
  const { diffLines, splitLines, isProbablyBinary } = await import(pathToFileURL(join(REPO, "lib", "diff.js")).href);
  const same = diffLines("a\nb\nc\n", "a\nb\nc\n");
  assert.equal(same.added, 0);
  assert.equal(same.removed, 0);
  assert.deepEqual(same.hunks, []);

  const one = diffLines("1\n2\n3\n4\n5\n6\n7\n", "1\n2\n3\nFOUR\n5\n6\n7\n");
  assert.equal(one.added, 1);
  assert.equal(one.removed, 1);
  assert.equal(one.hunks.length, 1);
  assert.deepEqual(one.hunks[0].lines.map((l) => l.t + l.s), [" 1", " 2", " 3", "-4", "+FOUR", " 5", " 6", " 7"]);

  const far = "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl\nm\nn\no\n";
  const far2 = far.replace("b", "B").replace("n", "N");
  const f = diffLines(far, far2, { context: 2 });
  assert.equal(f.hunks.length, 2, JSON.stringify(f.hunks));
  assert.equal(f.added, 2);
  assert.equal(f.removed, 2);

  const many = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
  const many2 = Array.from({ length: 100 }, (_, i) => `line ${i}${i % 2 === 0 ? "!" : ""}`).join("\n");
  const t = diffLines(many, many2, { maxOutputLines: 10 });
  assert.equal(t.truncated, true);
  const emitted = t.hunks.reduce((n, hunk) => n + hunk.lines.length, 0);
  assert.ok(emitted <= 10, `输出行数应 ≤10，实际=${emitted}`);
  assert.equal(t.added, 50);
  assert.equal(t.removed, 50);

  const huge = Array.from({ length: 900 }, (_, i) => `x${i}`).join("\n");
  const h = diffLines(huge, `${huge}\nz`);
  assert.equal(h.tooManyLines, true);
  assert.equal(h.added, null);
  assert.equal(h.truncated, true);

  assert.deepEqual(splitLines("a\r\nb\r\n"), ["a", "b"]);
  assert.equal(isProbablyBinary(Buffer.from([1, 2, 3])), false);
  assert.equal(isProbablyBinary(Buffer.from([1, 0, 3])), true);
});

// ---------------------------------------------------------------------------
// 加固回归：传输上限 / 导出竞态 / 启动清理 / 路径段白名单 / 配置数值校验 / 清单校验
// ---------------------------------------------------------------------------

defineCase("传输: 请求体超限返回 413（Content-Length 预声明 + 流式超限都在读入内存前截断）", async (env) => {
  process.env.NGPLUS_TRANSFER_CAP = "1024"; // 测试钩子：把上限压到 1 KiB
  try {
    await env.writeConfig({ archive: true });
    const { mock } = await env.start();

    // 1) Content-Length 声明就超限：不读 Body，直接 413
    const headRes = await mock.transfer("POST", "import?dryRun=1", Buffer.alloc(0), {
      headers: { "content-length": "999999" },
    });
    assert.equal(headRes.status, 413, `预声明超限应 413：HTTP ${headRes.status} body=${headRes.body.slice(0, 120)}`);

    // 2) 流式 Body 累计超限：读到上限即停止，413
    const big = Buffer.alloc(2048, "x");
    const streamRes = await mock.transfer("POST", "import?dryRun=1", big);
    assert.equal(streamRes.status, 413, `流式超限应 413：HTTP ${streamRes.status} body=${streamRes.body.slice(0, 120)}`);
  } finally {
    delete process.env.NGPLUS_TRANSFER_CAP;
  }
});

defineCase("导出: 扫描间隙文件被删 / 改名不打 500，导出照常完成", async (env) => {
  await seedArchiveFixture(env);
  const storage = join(env.home, "storages", "dsh-ngplus");
  await mkdir(join(storage, "sess-vanish", "blobs"), { recursive: true });
  await writeFile(join(storage, "sess-vanish", "blobs", "abc"), "vanish-me");
  await env.writeConfig({ archive: true, marker: "vanish" });
  const { mock } = await env.start();

  // 删掉扫描前还在的文件，模拟并发删除 / 改名
  await rm(join(storage, "sess-vanish"), { recursive: true, force: true });

  const res = await mock.transfer("GET", "export");
  assert.equal(res.status, 200, `导出不应 500：HTTP ${res.status} body=${res.body.slice(0, 160)}`);
  assert.equal(res.buffer.subarray(0, 2).toString("latin1"), "PK");
});

defineCase("启动: 清理上次崩溃残留的 *.tmp 半截临时文件（含嵌套目录）", async (env) => {
  const storage = join(env.home, "storages", "dsh-ngplus");
  await mkdir(join(storage, "archives", "old", "files"), { recursive: true });
  await writeFile(join(storage, "stale.tmp"), "partial");
  await writeFile(join(storage, "archives", "old", "files", "nested.tmp"), "partial");
  await env.writeConfig({ archive: true });
  await env.start();

  await waitFor(() => !existsSync(join(storage, "stale.tmp")), "根目录 .tmp 被清理");
  await waitFor(() => !existsSync(join(storage, "archives", "old", "files", "nested.tmp")), "嵌套 .tmp 被清理");
  assert.equal(existsSync(join(storage, "stale.tmp")), false);
  assert.equal(existsSync(join(storage, "archives", "old", "files", "nested.tmp")), false);
});

defineCase("路径段: 盘符 / 畸形段在检查点与会话找回接口被拒（不穿越存储根）", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  const created = await mock.api("archiveCreate", { label: "段校验" });
  assert.equal(created.status, 200, await dumpApi("create", created));
  const id = created.json.value.id;

  // 检查点 sessionId 带盘符：不认作可跟踪会话
  const cps = await mock.api("checkpoints", { sessionId: "C:foo" });
  assert.equal(cps.status, 200);
  assert.equal(cps.json.value.tracking, false, `盘符段不应建检查点：${JSON.stringify(cps.json.value)}`);

  // 找回会话：workspace / sessionId 盘符段 → 400
  const badWs = await mock.api("archiveRestoreSession", { id, workspace: "C:x", sessionId: "session-1" });
  assert.equal(badWs.status, 400, `盘符 workspace 应 400：HTTP ${badWs.status}`);
  const badSid = await mock.api("archiveRestoreSession", { id, workspace: "--ws-a--", sessionId: "..\\..\\evil" });
  assert.equal(badSid.status, 400, `穿越 sessionId 应 400：HTTP ${badSid.status}`);
});

defineCase("配置: 负数 / 字符串 / 非有限数值配置回退默认，不影响启动与备份", async (env) => {
  await env.writeConfig({
    archive: true,
    maxArchives: -3,
    maxCheckpointBytes: "100",
    maxFiles: Infinity,
    trackSizeCap: NaN,
  });
  const { mock } = await env.start();
  const status = await mock.api("status", {});
  assert.equal(status.status, 200, `畸形配置不应 500：${status.body.slice(0, 160)}`);
  // 备份仍按默认保留策略工作
  const created = await mock.api("archiveCreate", { label: "默认上限" });
  assert.equal(created.status, 200, await dumpApi("create", created));
});

defineCase("导出: 并发两次导出都成功，不串行丢请求", async (env) => {
  await seedArchiveFixture(env);
  await env.writeConfig({ archive: true });
  const { mock } = await env.start();
  await mock.api("archiveCreate", { label: "并发" });
  const [a, b] = await Promise.all([
    mock.transfer("GET", "export"),
    mock.transfer("GET", "export"),
  ]);
  assert.equal(a.status, 200, `并发导出 A 应 200：HTTP ${a.status}`);
  assert.equal(b.status, 200, `并发导出 B 应 200：HTTP ${b.status}`);
  assert.equal(a.buffer.subarray(0, 2).toString("latin1"), "PK");
  assert.equal(b.buffer.subarray(0, 2).toString("latin1"), "PK");
});

defineCase("导入: 清单 schema/kind/形态错误、非 JSON、缺清单整包 400 且不落盘", async (env) => {
  const zipMod = await import(pathToFileURL(join(REPO, "lib", "zip.js")).href);
  await seedArchiveFixture(env);
  await env.writeConfig({ archive: true });
  const { mock } = await env.start();
  await mock.api("archiveCreate", { label: "清单校验" });
  const good = (await mock.transfer("GET", "export")).buffer;
  const map = zipMod.readZip(good);
  const manifest = JSON.parse(map.get("ngplus-export.json").data.toString("utf8"));
  const dataEntries = [...map].filter(([n]) => n !== "ngplus-export.json").map(([n, it]) => ({ name: n, data: it.data }));

  const repack = (mutate, manifestBytes) => {
    const m = JSON.parse(JSON.stringify(manifest));
    mutate(m);
    const entries = [...dataEntries, { name: "ngplus-export.json", data: manifestBytes ?? Buffer.from(JSON.stringify(m)) }];
    return zipMod.buildZip(entries);
  };

  const cases = [
    ["kind 不认识", repack((m) => { m.kind = "ngplus-backup"; })],
    ["schema 版本不认识", repack((m) => { m.schema = 99; })],
    ["entries 不是数组", repack((m) => { m.entries = {}; })],
    ["清单不是合法 JSON", repack(() => {}, Buffer.from("{oops"))],
    ["缺清单条目", zipMod.buildZip(dataEntries)],
  ];
  for (const [label, buf] of cases) {
    const res = await mock.transfer("POST", "import?dryRun=0", buf);
    assert.equal(res.status, 400, `${label} 应 400：HTTP ${res.status} body=${res.body.slice(0, 120)}`);
  }
  // 不落盘：存储目录下没有新写入的会话检查点 / 存档
  const storage = join(env.home, "storages", "dsh-ngplus");
  assert.equal(existsSync(join(storage, "archives")), true, "原有存档目录保留");
});

defineCase("导入: 含设备 / 特殊类型条目的包 400 拒绝，不提取任何文件", async (env) => {
  const zipMod = await import(pathToFileURL(join(REPO, "lib", "zip.js")).href);
  await env.writeConfig({ archive: true });
  const { mock } = await env.start();
  // 手工拼一个字符设备条目（external attr 高字 0o020000）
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
  cd.writeUInt32LE(((0o020000) << 16) >>> 0, 38);
  const cdOff = local.length + nb.length + data.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length + nb.length, 12); eocd.writeUInt32LE(cdOff, 16);
  const evil = Buffer.concat([local, nb, data, cd, nb, eocd]);

  const res = await mock.transfer("POST", "import?dryRun=0", evil);
  assert.equal(res.status, 400, `设备条目应 400：HTTP ${res.status} body=${res.body.slice(0, 120)}`);
});

function mkGovPersistence(records) {
  const map = new Map(records.map((record) => [record.header.id, record]));
  return {
    async stat(id) {
      const record = map.get(id);
      if (record === undefined) throw new Error(`mock gov persistence: unknown ${id}`);
      return record;
    },
    async list() { return [...map.values()]; },
  };
}

function mkGovRegistry(archivedIds) {
  const state = { archivedSessionIds: [...archivedIds], unarchived: [], deleted: [] };
  const registry = {
    get archivedSessionIds() { return state.archivedSessionIds; },
    async unarchiveSession(id) {
      state.unarchived.push(id);
      state.archivedSessionIds = state.archivedSessionIds.filter((item) => item !== id);
    },
    async deleteSession(id) {
      state.deleted.push(id);
      state.archivedSessionIds = state.archivedSessionIds.filter((item) => item !== id);
      return [id];
    },
    state,
  };
  return registry;
}

defineCase("归档治理 governanceList: 枚举宿主归档集（摘要/父会话/子分支/搜索/排序/缺失会话），无 registry 时 supported:false", async (env) => {
  const ws = await env.ws();
  const reg = mkGovRegistry(["s-parent", "s-child", "s-ghost", "bad/id"]);
  const artifactA = join(env.home, "sessions", "proj", "s-parent.jsonl");
  const artifactB = join(env.home, "sessions", "proj", "s-child.jsonl");
  const persistence = mkGovPersistence([
    { header: { id: "s-parent", createdAt: 1000, cwd: ws, isSeeded: false }, revision: "r1", sizeBytes: 10, location: { kind: "jsonl", path: artifactA } },
    { header: { id: "s-child", createdAt: 2000, cwd: ws, origin: "rewind", parentSession: "s-parent", isSeeded: true }, revision: "r2", sizeBytes: 1234, location: { kind: "jsonl", path: artifactB } },
  ]);
  const { mock } = await env.start({ sessions: [], sessionPersistence: persistence, workspaceRegistry: reg });

  const rec = await mock.api("lineageRecord", { childSessionId: "s-child", parentSessionId: "s-parent", atSeq: 7, summary: "重构导出模块\n第二行" });
  assert.equal(rec.status, 200, await dumpApi("lineageRecord", rec));

  const listed = await mock.api("governanceList", {});
  assert.equal(listed.status, 200, await dumpApi("governanceList", listed));
  const v = listed.json.value;
  assert.equal(v.supported, true);
  assert.equal(v.archivedTotal, 3, "非法 id（含斜杠）应被过滤，只算 3 条合法归档");
  assert.equal(v.matched, 3);
  assert.deepEqual(v.items.map((item) => item.sessionId), ["s-child", "s-parent", "s-ghost"], "按 createdAt 倒序，缺失会话排最后");
  const child = v.items[0];
  assert.equal(child.exists, true);
  assert.equal(child.origin, "rewind");
  assert.equal(child.hostParent, "s-parent");
  assert.equal(child.sizeBytes, 1234);
  assert.equal(child.edge.parentId, "s-parent");
  assert.equal(child.edge.atSeq, 7);
  assert.ok(child.edge.summary.startsWith("重构导出模块"), `摘要应折叠空白：${child.edge.summary}`);
  const parent = v.items[1];
  assert.equal(parent.children, 1);
  assert.deepEqual(parent.childrenIds, ["s-child"]);
  const ghost = v.items[2];
  assert.equal(ghost.exists, false);
  assert.equal(ghost.createdAt, null);
  assert.equal(ghost.edge, null);

  // 搜索：摘要命中 / 父会话 id 命中（子与父都带 s-parent）
  const bySummary = await mock.api("governanceList", { query: "导出模块" });
  assert.deepEqual(bySummary.json.value.items.map((item) => item.sessionId), ["s-child"]);
  assert.equal(bySummary.json.value.matched, 1);
  assert.equal(bySummary.json.value.archivedTotal, 3, "archivedTotal 是过滤前的归档总数");
  const byParent = await mock.api("governanceList", { query: "s-parent" });
  assert.deepEqual(byParent.json.value.items.map((item) => item.sessionId), ["s-child", "s-parent"]);
  const none = await mock.api("governanceList", { query: "zzz-no-such" });
  assert.equal(none.json.value.matched, 0);
  assert.deepEqual(none.json.value.items, []);

  // 取消归档：成功 + 不在归档里 / 非法 id 三种 400
  const un = await mock.api("governanceUnarchive", { sessionId: "s-child" });
  assert.equal(un.status, 200, await dumpApi("governanceUnarchive", un));
  assert.equal(un.json.value.archived, false);
  assert.deepEqual(reg.state.unarchived, ["s-child"]);
  assert.equal(reg.archivedSessionIds.includes("s-child"), false);
  const again = await mock.api("governanceUnarchive", { sessionId: "s-child" });
  assert.equal(again.status, 400, "已取消归档的会话再取消应 400");
  const badId = await mock.api("governanceUnarchive", { sessionId: "../evil" });
  assert.equal(badId.status, 400);

  // 无 workspaceRegistry 服务：不支持但不报错（重新 apply 换掉服务）
  mock.disposeAll();
  const { mock: plain } = await env.start({ sessions: [], sessionPersistence: persistence });
  const unsupported = await plain.api("governanceList", {});
  assert.equal(unsupported.status, 200, await dumpApi("governanceList unsupported", unsupported));
  assert.equal(unsupported.json.value.supported, false);
  assert.deepEqual(unsupported.json.value.items, []);
  assert.equal(unsupported.json.value.archivedTotal, 0);
  const plainUn = await plain.api("governanceUnarchive", { sessionId: "s-parent" });
  assert.equal(plainUn.status, 400, "宿主无 workspaceRegistry 时应 400");
});

defineCase("归档治理 governanceDelete + 回收站: 宿主 deleteSession 优先、先落回收站、可还原、子分支与运行中拒绝", async (env) => {
  const ws = await env.ws();
  const artifact = join(env.home, "sessions", "proj", "s-arch.jsonl");
  await mkdir(dirname(artifact), { recursive: true });
  await writeFile(artifact, "{\"kind\":\"header\"}\n{\"turn\":1}\n");
  const reg = mkGovRegistry(["s-arch"]);
  const originalDelete = reg.deleteSession.bind(reg);
  // 模拟宿主删除时同时删掉存储文件（和真实后端一致）
  reg.deleteSession = async (id) => { const out = await originalDelete(id); await rm(artifact, { force: true }); return out; };
  const persistence = mkGovPersistence([
    { header: { id: "s-arch", createdAt: 5000, cwd: ws, isSeeded: false }, revision: "r1", sizeBytes: 27, location: { kind: "jsonl", path: artifact } },
  ]);
  const { mock } = await env.start({ sessions: [], sessionPersistence: persistence, workspaceRegistry: reg });
  await mock.api("lineageRecord", { childSessionId: "s-arch", parentSessionId: "s-root", atSeq: 3, summary: "被归档的分支" });

  const del = await mock.api("governanceDelete", { sessionId: "s-arch" });
  assert.equal(del.status, 200, await dumpApi("governanceDelete", del));
  assert.equal(del.json.value.method, "host");
  assert.deepEqual(del.json.value.deleted, ["s-arch"]);
  assert.equal(del.json.value.recycled, true);
  assert.match(del.json.value.recycleId, /^rec-[0-9a-z]+-[0-9a-f]+$/);
  assert.equal(existsSync(artifact), false, "宿主删除后会话文件应已不在");
  assert.deepEqual(reg.state.deleted, ["s-arch"]);
  assert.equal(reg.archivedSessionIds.includes("s-arch"), false, "归档集里也不应再有它");

  // 检查点不受影响（拍板：删会话不误清检查点；这里没有检查点，至少 recycle 不碰 storages 以外路径）
  const list = await mock.api("recycleList", {});
  assert.equal(list.status, 200, await dumpApi("recycleList", list));
  assert.equal(list.json.value.days, 30, "默认保留 30 天");
  assert.equal(list.json.value.autoPurge, true);
  assert.equal(list.json.value.items.length, 1);
  const item = list.json.value.items[0];
  assert.equal(item.recycleId, del.json.value.recycleId);
  assert.equal(item.sessionId, "s-arch");
  assert.equal(item.hasArtifact, true);
  assert.equal(item.cwd, ws);
  assert.equal(item.edge.summary, "被归档的分支");
  assert.equal(item.expiresAt - item.deletedAt, 30 * 24 * 60 * 60 * 1000);
  assert.ok(item.bytes > 0);

  // 还原：文件回到原位，回收站条目消失
  const restored = await mock.api("recycleRestore", { recycleId: item.recycleId });
  assert.equal(restored.status, 200, await dumpApi("recycleRestore", restored));
  assert.equal(restored.json.value.restored, true);
  assert.equal(restored.json.value.sessionId, "s-arch");
  await assertFileEquals(artifact, "{\"kind\":\"header\"}\n{\"turn\":1}\n", "回收站还原应逐字节恢复会话文件");
  const list2 = await mock.api("recycleList", {});
  assert.equal(list2.json.value.items.length, 0, "还原后条目应移除");
  const again = await mock.api("recycleRestore", { recycleId: item.recycleId });
  assert.equal(again.status, 400, "条目已还原后再还原应 400");

  // 子分支挂在下面：拒绝删除，且不写回收站
  await mock.api("lineageRecord", { childSessionId: "s-kid", parentSessionId: "s-arch", atSeq: 1, summary: "子分支" });
  const blockedChild = await mock.api("governanceDelete", { sessionId: "s-arch" });
  assert.equal(blockedChild.status, 400, `有子分支应拒绝：${blockedChild.body}`);
  assert.equal(blockedChild.json.error.message.includes("分叉"), true);
  assert.equal((await mock.api("recycleList", {})).json.value.items.length, 0, "被拒绝的删除不应留回收站条目");

  // 非法 id
  const bad = await mock.api("governanceDelete", { sessionId: "../x" });
  assert.equal(bad.status, 400);

  // 运行中的会话：拒绝删除（重新 apply，换成一个 running 的 live session）
  mock.disposeAll();
  const running = { header: { id: "s-run", createdAt: 6000, cwd: ws, isSeeded: false }, running: true };
  const { mock: mockRun } = await env.start({ sessions: [running], workspaceRegistry: mkGovRegistry(["s-run"]) });
  const blockedRun = await mockRun.api("governanceDelete", { sessionId: "s-run" });
  assert.equal(blockedRun.status, 400, `运行中应拒绝：${blockedRun.body}`);
  assert.equal(blockedRun.json.error.message.includes("运行"), true);
});

defineCase("回收站: 宿主无 deleteSession 时自管删文件、越界拒绝、过期清理可关、手动清除、还原不覆盖", async (env) => {
  const ws = await env.ws();
  const artifact = join(env.home, "sessions", "proj", "s-self.jsonl");
  await mkdir(dirname(artifact), { recursive: true });
  await writeFile(artifact, "self-session-log\n");
  const persistence = mkGovPersistence([
    { header: { id: "s-self", createdAt: 7000, cwd: ws, isSeeded: false }, revision: "r1", sizeBytes: 17, location: { kind: "jsonl", path: artifact } },
  ]);
  // 没有任何 workspaceRegistry：走自管删文件
  const { mock } = await env.start({ sessions: [], sessionPersistence: persistence });
  const del = await mock.api("governanceDelete", { sessionId: "s-self" });
  assert.equal(del.status, 200, await dumpApi("governanceDelete self", del));
  assert.equal(del.json.value.method, "self");
  assert.deepEqual(del.json.value.deleted, ["s-self"]);
  assert.equal(existsSync(artifact), false, "自管兜底应删掉会话文件");
  const list = await mock.api("recycleList", {});
  assert.equal(list.json.value.items.length, 1);
  const entry = list.json.value.items[0];

  // 还原时原位置已有同名文件 → 拒绝覆盖
  await writeFile(artifact, "newer-file\n");
  const blocked = await mock.api("recycleRestore", { recycleId: entry.recycleId });
  assert.equal(blocked.status, 400, `原位置已有文件应拒绝覆盖：${blocked.body}`);
  await assertFileEquals(artifact, "newer-file\n", "拒绝覆盖时不得改动原文件");
  await rm(artifact, { force: true });
  const ok = await mock.api("recycleRestore", { recycleId: entry.recycleId });
  assert.equal(ok.status, 200, await dumpApi("recycleRestore after rm", ok));
  await assertFileEquals(artifact, "self-session-log\n", "还原内容应与回收站里一致");

  // 原位置不在 DSH_HOME/sessions 下：拒绝删除（不留回收站条目）
  const outside = join(env.home, "elsewhere", "s-out.jsonl");
  await mkdir(dirname(outside), { recursive: true });
  await writeFile(outside, "outside\n");
  const persistenceOut = mkGovPersistence([
    { header: { id: "s-out", createdAt: 8000, cwd: ws, isSeeded: false }, revision: "r1", sizeBytes: 8, location: { kind: "jsonl", path: outside } },
  ]);
  mock.disposeAll();
  const { mock: mockOut } = await env.start({ sessions: [], sessionPersistence: persistenceOut });
  const refused = await mockOut.api("governanceDelete", { sessionId: "s-out" });
  assert.equal(refused.status, 400, `会话文件在 sessions 目录外应拒绝自管删除：${refused.body}`);
  assert.equal(existsSync(outside), true, "拒绝时不得删原文件");
  assert.equal((await mockOut.api("recycleList", {})).json.value.items.length, 0, "拒绝时不得留回收站条目");

  // 过期清理：写一条已过期条目 + 一条未过期条目
  const store = join(env.home, "storages", "dsh-ngplus", "recycle");
  const now = Date.now();
  const mkEntry = async (id, expiresAt) => {
    const dir = join(store, id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "meta.json"), JSON.stringify({ schema: 1, recycleId: id, sessionId: `s-${id}`, deletedAt: now - 40 * 86400000, expiresAt, artifact: { stored: false, originalPath: null, bytes: 0 } }));
    await writeFile(join(dir, "artifact.bin"), "x");
  };
  await mkEntry("rec-old0001-aaaaaa", now - 10 * 86400000);
  await mkEntry("rec-new0001-bbbbbb", now + 10 * 86400000);
  // 非条目目录不碰
  await mkdir(join(store, "not-an-entry"), { recursive: true });
  const purgedList = await mockOut.api("recycleList", {});
  assert.equal(purgedList.status, 200, await dumpApi("recycleList purge", purgedList));
  assert.deepEqual(purgedList.json.value.purged, ["rec-old0001-aaaaaa"], "过期条目应被自动清掉");
  assert.deepEqual(purgedList.json.value.items.map((i) => i.recycleId), ["rec-new0001-bbbbbb"]);
  assert.equal(existsSync(join(store, "rec-old0001-aaaaaa")), false);
  assert.equal(existsSync(join(store, "not-an-entry")), true, "非回收站条目目录不得误删");

  // 关掉自动清理（新 apply 读配置）：过期条目仍列出，手动 purge 才清
  await env.writeConfig({ recycleAutoPurge: false, recycleDays: 7 });
  await mkEntry("rec-old0002-cccccc", now - 1 * 86400000);
  mockOut.disposeAll();
  const { mock: mockCfg } = await env.start({ sessions: [], sessionPersistence: persistence });
  const keep = await mockCfg.api("recycleList", {});
  assert.equal(keep.json.value.autoPurge, false);
  assert.equal(keep.json.value.days, 7);
  assert.deepEqual(keep.json.value.purged, [], "关掉自动清理后 purge 列表应为空");
  assert.equal(keep.json.value.items.length, 2, "过期条目保留列出：new0001 + old0002");
  const one = await mockCfg.api("recyclePurge", { recycleId: "rec-old0002-cccccc" });
  assert.equal(one.status, 200, await dumpApi("recyclePurge one", one));
  assert.equal(one.json.value.removed, 1);
  assert.equal((await mockCfg.api("recycleList", {})).json.value.items.length, 1);
  const all = await mockCfg.api("recyclePurge", {});
  assert.equal(all.json.value.removed, 1);
  assert.equal((await mockCfg.api("recycleList", {})).json.value.items.length, 0);
  // 非法 recycleId
  const badPurge = await mockCfg.api("recyclePurge", { recycleId: "../boom" });
  assert.equal(badPurge.status, 400);
  const badRestore = await mockCfg.api("recycleRestore", { recycleId: "not-a-rec" });
  assert.equal(badRestore.status, 400);
});

defineCase("M7 时间线逐轮读数: token 按轮聚合 / 无上报为 null / 耗时与改动文件对齐检查点", async (env) => {
  const store = storeDir(env, "s-tl");
  await mkdir(store, { recursive: true });
  const sha = (c) => c.repeat(64).slice(0, 64);
  await writeFile(join(store, "baseline.json"), JSON.stringify({ kind: "baseline", turn: 0, endSeq: -1, at: 1, files: { "a.txt": { sha: sha("1"), size: 1, mtimeMs: 1 } } }));
  await writeFile(join(store, "turn-1.json"), JSON.stringify({ kind: "turn", turn: 1, endSeq: 3, at: 2, files: { "a.txt": { sha: sha("2"), size: 2, mtimeMs: 2 }, "b.txt": { sha: sha("3"), size: 3, mtimeMs: 2 } } }));
  await writeFile(join(store, "turn-2.json"), JSON.stringify({ kind: "turn", turn: 2, endSeq: 6, at: 3, files: { "a.txt": { sha: sha("2"), size: 2, mtimeMs: 2 } } }));
  const events = [
    ev("turn/start", 0, { turn: 1 }),
    ev("assistant/message", 1, { turn: 1, step: 0, usage: { inputTokens: 100, outputTokens: 50 } }),
    ev("assistant/message", 2, { turn: 1, step: 1, usage: { inputTokens: 20, outputTokens: 10, cacheReadTokens: 5, reasoningTokens: 3, totalTokens: 30 } }),
    ev("turn/end", 3, { turn: 1, reason: { kind: "completed" } }),
    ev("turn/start", 4, { turn: 2 }),
    ev("assistant/message", 5, { turn: 2, step: 0 }),
    ev("turn/end", 6, { turn: 2, reason: { kind: "cancelled" } }),
    ev("turn/start", 7, { turn: 3 }),
    ev("assistant/message", 8, { turn: 3, step: 0, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 999 } }),
    ev("turn/end", 9, { turn: 3, reason: { kind: "completed" } })
  ];
  const session = mkSession({ id: "s-tl", cwd: await env.ws("ws-tl"), events });
  const { mock } = await env.start({ sessions: [session] });
  const res = await mock.api("timeline", { sessionId: "s-tl" });
  assert.equal(res.status, 200, await dumpApi("timeline", res));
  const value = res.json.value;
  assert.equal(value.turns.length, 3, `turns=${JSON.stringify(value.turns)}`);
  const [t1, t2, t3] = value.turns;
  assert.equal(t1.durationMs, 3);
  assert.equal(t1.usageReported, true);
  assert.equal(t1.usageSteps, 2);
  assert.deepEqual({ input: t1.tokens.input, output: t1.tokens.output, cacheRead: t1.tokens.cacheRead, reasoning: t1.tokens.reasoning, total: t1.tokens.total }, { input: 120, output: 60, cacheRead: 5, reasoning: 3, total: 180 });
  assert.equal(t1.tokens.totalInconsistent, false);
  assert.deepEqual(t1.changedFiles, { added: ["b.txt"], modified: ["a.txt"], deleted: [], total: 2 }, JSON.stringify(t1.changedFiles));
  assert.equal(t2.reason, "cancelled");
  assert.equal(t2.usageReported, false, "无 usage 上报的轮次不得当成 0");
  assert.equal(t2.tokens, null);
  assert.deepEqual(t2.changedFiles.deleted, ["b.txt"]);
  assert.equal(t2.changedFiles.total, 1);
  assert.equal(t3.usageReported, true);
  assert.equal(t3.tokens.totalInconsistent, true, "total 与 input+output 明显不符要标出来");
  assert.equal(t3.hasCheckpoint, false);
  assert.equal(t3.changedFiles.total, 0);
  assert.equal(JSON.stringify(value).includes("cost"), false, "读数不得包含花费 / 价表字段");

  const bad = await mock.api("timeline", { sessionId: "../x" });
  assert.equal(bad.status, 400);
});

defineCase("M2 定时备份: 首次立刻跑一次、锚点落盘、未到期不重复、错过周期只补跑一次", async (env) => {
  await seedArchiveFixture(env);
  await env.writeConfig({ autoBackupEnabled: true, autoBackupIntervalHours: 1 });
  const schedulePath = join(env.home, "storages", "dsh-ngplus", "schedule.json");
  const { mock } = await env.start();
  await waitForFile(schedulePath, "schedule.json");
  await waitFor(async () => (await mock.api("archiveList", {})).json.value.archives.length === 1, "首次定时备份");
  let sched = await readJsonFile(schedulePath);
  assert.equal(sched.failures, 0);
  assert.ok(Math.abs(sched.nextAt - (Date.now() + 3600_000)) < 5000, `nextAt 应约为一小时后：${sched.nextAt}`);
  assert.ok(typeof sched.lastSuccessAt === "number");
  const first = (await mock.api("archiveList", {})).json.value.archives[0];
  assert.equal(first.label, "定时备份");

  // 锚点未到期：重启后不立刻再备
  mock.disposeAll();
  const { mock: mock2 } = await env.start();
  await sleep(120);
  sched = await readJsonFile(schedulePath);
  sched.nextAt = Date.now() - 5 * 3600_000; // 错过约 5 个周期
  await writeFile(schedulePath, JSON.stringify(sched));
  mock2.disposeAll();
  const { mock: mock3 } = await env.start();
  // 备份先落存档、后写 schedule.json：必须等两者都到位，避免读到上一轮的锚点
  await waitFor(async () => {
    const list = (await mock3.api("archiveList", {})).json.value.archives;
    if (list.length !== 2) return false;
    try { return (await readJsonFile(schedulePath)).nextAt > Date.now() + 3000_000; } catch { return false; }
  }, "补跑一次备份并写入新锚点");
  await sleep(250);
  const archives = (await mock3.api("archiveList", {})).json.value.archives;
  assert.equal(archives.length, 2, "错过多个周期只补跑一次，不得连环追周期");
  const sched3 = await readJsonFile(schedulePath);
  assert.ok(sched3.nextAt > Date.now() + 3000_000, `补跑后下一次从当前起算：${sched3.nextAt}`);
  const infoLogs = mock3.logs.filter((l) => l.message.includes("scheduled backup caught up"));
  assert.equal(infoLogs.length, 1, "补跑只记一条 info");

  // 关闭开关：即便锚点过期也不跑，不写新备份
  mock3.disposeAll();
  await env.writeConfig({ autoBackupEnabled: false, autoBackupIntervalHours: 1 });
  const expired = { ...sched3, nextAt: Date.now() - 3600_000 };
  await writeFile(schedulePath, JSON.stringify(expired));
  const { mock: mock4 } = await env.start();
  await sleep(200);
  assert.equal((await mock4.api("archiveList", {})).json.value.archives.length, 2, "关闭开关后不得跑定时备份");
  assert.deepEqual(await readJsonFile(schedulePath), expired, "关闭时不得改写锚点");
});

defineCase("M2 定时备份失败: 退避重试（5min→10min）且日志不刷屏", async (env) => {
  await seedArchiveFixture(env);
  await env.writeConfig({ autoBackupEnabled: true, autoBackupIntervalHours: 1 });
  // 用同名文件堵住 archives 目录，让备份必定失败
  await writeFile(join(env.home, "storages", "dsh-ngplus", "archives"), "block");
  const schedulePath = join(env.home, "storages", "dsh-ngplus", "schedule.json");
  const { mock } = await env.start();
  await waitForFile(schedulePath, "schedule.json（失败锚点）");
  const first = await readJsonFile(schedulePath);
  assert.equal(first.failures, 1);
  assert.ok(typeof first.lastError === "string" && first.lastError.length > 0);
  const delay1 = first.nextAt - first.lastAttemptAt;
  assert.ok(delay1 >= 5 * 60_000 - 50 && delay1 <= 5 * 60_000 + 50, `第一次失败退避应约 5 分钟：${delay1}`);
  const warns = () => mock.logs.filter((l) => l.level === "warn" && l.message.includes("scheduled backup failed"));
  assert.equal(warns().length, 1);

  // 只失败两次：重启时锚点已到期，应该再尝试一次并退避到 10 分钟，日志不重复爆
  mock.disposeAll();
  await writeFile(schedulePath, JSON.stringify({ ...first, nextAt: Date.now() - 1000 }));
  const { mock: mock2 } = await env.start();
  await waitFor(async () => (await readJsonFile(schedulePath)).failures === 2, "第二次失败");
  const second = await readJsonFile(schedulePath);
  const delay2 = second.nextAt - second.lastAttemptAt;
  assert.ok(delay2 >= 10 * 60_000 - 50 && delay2 <= 10 * 60_000 + 50, `第二次失败退避应约 10 分钟：${delay2}`);
  assert.equal(mock2.logs.filter((l) => l.level === "warn" && l.message.includes("scheduled backup failed")).length, 0, "非 1/10 次失败不打印 warn，避免刷屏");
  mock2.disposeAll();
});

defineCase("M3 rescue 脚本: 不启 DSH 列备份 / 校验 / 隔离目录找回 / 损坏备份非 0 退出", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  const created = await mock.api("archiveCreate", { label: "rescue 用" });
  assert.equal(created.status, 200, await dumpApi("archiveCreate", created));
  const id = created.json.value.id;
  mock.disposeAll();
  const rescue = (args) => new Promise((resolvePromise) => {
    execFile(process.execPath, [join(REPO, "scripts", "rescue.mjs"), ...args, "--home", env.home], { timeout: 20_000 }, (error, stdout, stderr) => {
      resolvePromise({ code: error?.code ?? 0, stdout: String(stdout), stderr: String(stderr) });
    });
  });
  const listed = await rescue(["list"]);
  assert.equal(listed.code, 0, listed.stderr);
  assert.ok(listed.stdout.includes(id) && listed.stdout.includes("rescue 用"), listed.stdout);
  const verified = await rescue(["verify", id]);
  assert.equal(verified.code, 0, verified.stderr);
  assert.ok(verified.stdout.includes("校验通过"), verified.stdout);

  const out = join(env.root, "rescue-out");
  const restored = await rescue(["restore", id, "--session", "--ws-a--/session-1", "--out", out]);
  assert.equal(restored.code, 0, restored.stderr);
  const restoredDir = join(out, "sessions", "--ws-a--", "session-1");
  assert.deepEqual(await readdir(restoredDir), ["session.v4.jsonl.zstd"], "只找回该会话文件，session.lock 不应带出");
  assert.equal(await readFile(join(restoredDir, "session.v4.jsonl.zstd"), "utf8"), "logdata-1");
  assert.equal(existsSync(join(out, "settings.yaml")), false, "单会话找回不碰设置");
  const again = await rescue(["restore", id, "--session", "--ws-a--/session-1", "--out", out]);
  assert.equal(again.code, 2, "目标已存在默认拒绝覆盖");

  const badId = await rescue(["verify", "../escape"]);
  assert.equal(badId.code, 2, "非法 id 非 0 退出");

  // 篡改备份内容：verify 必须非 0，restore 必须拒绝且不写目标
  const storedFile = join(env.home, "storages", "dsh-ngplus", "archives", id, "files", "sessions", "--ws-a--", "session-1", "session.v4.jsonl.zstd");
  await writeFile(storedFile, "tampered!");
  const badVerify = await rescue(["verify", id]);
  assert.equal(badVerify.code, 2, "损坏备份校验应失败");
  assert.ok(badVerify.stderr.includes("sha256"), badVerify.stderr);
  const out2 = join(env.root, "rescue-out2");
  const badRestore = await rescue(["restore", id, "--session", "--ws-a--/session-1", "--out", out2]);
  assert.equal(badRestore.code, 2);
  assert.equal(existsSync(join(out2, "sessions")), false, "校验失败不得写入任何文件");
});

defineCase("M2 定时备份设置接口: setAutoBackup 写配置并即时生效、非法间隔 400、关闭清定时器", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  const before = await mock.api("archiveList", {});
  assert.equal(before.status, 200);
  assert.equal(before.json.value.autoBackup.enabled, false);
  assert.equal(before.json.value.autoBackup.intervalHours, 24);
  const bad = await mock.api("setAutoBackup", { enabled: true, intervalHours: 0 });
  assert.equal(bad.status, 400);
  const bad2 = await mock.api("setAutoBackup", { enabled: "yes" });
  assert.equal(bad2.status, 400);
  const on = await mock.api("setAutoBackup", { enabled: true, intervalHours: 12 });
  assert.equal(on.status, 200, await dumpApi("setAutoBackup", on));
  assert.deepEqual(on.json.value, { enabled: true, intervalHours: 12 });
  const rawCfg = JSON.parse(await readFile(join(env.home, "storages", "dsh-ngplus", "config.json"), "utf8"));
  assert.equal(rawCfg.autoBackupEnabled, true);
  assert.equal(rawCfg.autoBackupIntervalHours, 12);
  await waitFor(async () => {
    const value = (await mock.api("archiveList", {})).json.value;
    return value.archives.length === 1 && typeof value.autoBackup.nextAt === "number" && value.autoBackup.nextAt > Date.now() + 11 * 3600_000;
  }, "开启后立即备份一次并写入下次时间");
  const after = await mock.api("archiveList", {});
  assert.equal(after.json.value.autoBackup.enabled, true);
  assert.equal(after.json.value.autoBackup.intervalHours, 12);
  assert.ok(after.json.value.autoBackup.nextAt > Date.now() + 11 * 3600_000);
  const off = await mock.api("setAutoBackup", { enabled: false });
  assert.equal(off.status, 200);
  assert.equal(off.json.value.enabled, false);
  assert.equal((await mock.api("archiveList", {})).json.value.autoBackup.enabled, false);
});

defineCase("0.3.1 路径归一化: lib/paths 纯函数 + 旧 Windows 反斜杠检查点仍可还原到子目录", async (env) => {
  const paths = await import(pathToFileURL(join(REPO, "lib", "paths.js")).href);
  assert.equal(paths.normalizeRelPath("a\\b\\c.txt"), "a/b/c.txt");
  assert.equal(paths.isSafeRelPath("a/b.txt"), true);
  assert.equal(paths.isSafeRelPath("a\\b.txt"), true);
  assert.equal(paths.isSafeRelPath("../x"), false);
  assert.equal(paths.isSafeRelPath("a/../b"), false);
  assert.equal(paths.isSafeRelPath("C:/x"), false);
  assert.equal(paths.isSafeRelPath("/abs"), false);
  assert.equal(paths.isSafeRelPath("a//b"), false);
  assert.deepEqual(paths.relPathParts("sub/dir/a.txt"), ["sub", "dir", "a.txt"]);
  assert.equal(paths.relPathParts("../a"), null);
  const map = paths.normalizeFileMap({ "sub\\a.txt": { sha: "s1" }, "../evil": { sha: "s2" }, "ok.txt": { sha: "s3" } });
  assert.deepEqual(Object.keys(map).sort(), ["ok.txt", "sub/a.txt"], "旧反斜杠键归一化，越界键被丢弃");

  const ws = await env.ws("ws-win");
  const sha = createHash("sha256").update("hello windows").digest("hex");
  const store = storeDir(env, "s-winlegacy");
  await mkdir(join(store, "blobs"), { recursive: true });
  await writeFile(join(store, "blobs", sha), "hello windows");
  await writeFile(join(store, "baseline.json"), JSON.stringify({ kind: "baseline", turn: 0, endSeq: -1, at: 1, files: { "sub\\a.txt": { sha, size: 13, mtimeMs: 1 } } }));
  const session = mkSession({ id: "s-winlegacy", cwd: ws, events: [turnStart(0, 1), turnEnd(1, 1)] });
  const { mock } = await env.start({ sessions: [session] });
  const restored = await mock.api("restore", { sessionId: "s-winlegacy", baseline: true });
  assert.equal(restored.status, 200, await dumpApi("restore legacy", restored));
  assert.deepEqual(restored.json.value.restored, ["sub/a.txt"]);
  assert.equal(await readFile(join(ws, "sub", "a.txt"), "utf8"), "hello windows", "旧 Windows 反斜杠检查点应还原到子目录");
});

defineCase("0.3.1 孤儿 blob 回收: 启动清理无引用且超过 1 小时的 blob，保留有引用与新鲜的", async (env) => {
  const shaRef = createHash("sha256").update("ref").digest("hex");
  const shaOld = createHash("sha256").update("orphan-old").digest("hex");
  const shaFresh = createHash("sha256").update("orphan-fresh").digest("hex");
  const store = storeDir(env, "s-gc");
  await mkdir(join(store, "blobs"), { recursive: true });
  await writeFile(join(store, "baseline.json"), JSON.stringify({ kind: "baseline", turn: 0, endSeq: -1, at: 1, files: { "ref.txt": { sha: shaRef, size: 3, mtimeMs: 1 } } }));
  const old = new Date(Date.now() - 3 * 3600_000);
  for (const [sha, content, when] of [[shaRef, "ref", old], [shaOld, "orphan-old", old], [shaFresh, "orphan-fresh", new Date()]]) {
    const file = join(store, "blobs", sha);
    await writeFile(file, content);
    await utimes(file, when, when);
  }
  await writeFile(join(store, "blobs", "not-a-sha.txt"), "keep");
  await env.start();
  await waitFor(() => !existsSync(join(store, "blobs", shaOld)), "孤儿 blob 被清理");
  assert.equal(existsSync(join(store, "blobs", shaRef)), true, "有引用的 blob 不得删");
  assert.equal(existsSync(join(store, "blobs", shaFresh)), true, "新鲜的 blob 不得删（避免误删正在写的）");
  assert.equal(existsSync(join(store, "blobs", "not-a-sha.txt")), true, "非 blob 文件名不得删");
});

defineCase("0.3.1 存档串行化: 并发 archiveCreate 保留份数剪枝不互相误删，返回的 id 互不相同", async (env) => {
  await seedArchiveFixture(env);
  await env.writeConfig({ maxArchives: 2 });
  const { mock } = await env.start();
  const results = await Promise.all([
    mock.api("archiveCreate", { label: "并发-1" }),
    mock.api("archiveCreate", { label: "并发-2" }),
    mock.api("archiveCreate", { label: "并发-3" })
  ]);
  for (const r of results) assert.equal(r.status, 200, await dumpApi("create", r));
  const ids = results.map((r) => r.json.value.id);
  assert.equal(new Set(ids).size, 3, `三次备份 id 应互不相同：${ids}`);
  const list = await mock.api("archiveList", {});
  assert.equal(list.json.value.archives.length, 2, "按 maxArchives=2 保留最新两份");
  assert.deepEqual(list.json.value.archives.map((a) => a.id).sort(), ids.slice(1).sort(), "保留的应是最新两次");
});

defineCase("0.3.1 存档找回原子性: 中途校验失败不留目标目录与临时目录", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  const created = await mock.api("archiveCreate", { label: "原子找回" });
  assert.equal(created.status, 200, await dumpApi("archiveCreate", created));
  const id = created.json.value.id;
  const target = join(env.home, "sessions", "--ws-b--", "session-2");
  await rm(target, { recursive: true, force: true }); // 先移走原会话，模拟真要找回
  // 篡改会话在存档里的内容（等长），让找回在校验时失败
  const bad = join(env.home, "storages", "dsh-ngplus", "archives", id, "files", "sessions", "--ws-b--", "session-2", "session.v4.jsonl.zstd");
  await writeFile(bad, "tampered!");
  const res = await mock.api("archiveRestoreSession", { id, workspace: "--ws-b--", sessionId: "session-2" });
  assert.equal(res.status, 400, await dumpApi("restore tampered", res));
  assert.equal(existsSync(target), false, "校验失败不得留下目标会话目录");
  const leftovers = (await readdir(join(env.home, "sessions", "--ws-b--"))).filter((n) => n.includes("ngplus-restore"));
  assert.deepEqual(leftovers, [], "不得残留临时目录");
});

defineCase("0.4.0 分支对比: 逐轮提问/回答提取、共同前缀与分叉轮、关系标注与错误校验", async (env) => {
  const msg = (turn, text, kind = "user") => ev("user/message", turn * 10, { turn, role: "user", content: [{ type: "text", text }], source: { kind } });
  const ans = (turn, text) => ev("assistant/message", turn * 10 + 1, { turn, step: 0, message: { role: "assistant", content: [{ type: "text", text }] } });
  const eventsLeft = [
    ev("turn/start", 1, { turn: 1 }), msg(1, "同一个问题"), ans(1, "左边回答一"), ev("turn/end", 4, { turn: 1, reason: { kind: "completed" } }),
    ev("turn/start", 5, { turn: 2 }), msg(2, "继续走左边"), ans(2, "左边回答二"), ev("turn/end", 8, { turn: 2, reason: { kind: "completed" } })
  ];
  const eventsRight = [
    ev("turn/start", 1, { turn: 1 }), msg(1, "同一个问题"), ans(1, "右边回答一"), ev("turn/end", 4, { turn: 1, reason: { kind: "completed" } }),
    ev("turn/start", 5, { turn: 2 }), msg(2, "改走右边"), ans(2, "右边回答二"), ev("turn/end", 8, { turn: 2, reason: { kind: "completed" } })
  ];
  const ws = await env.ws("ws-cmp");
  const sessions = [
    mkSession({ id: "s-cmp-left", cwd: ws, events: eventsLeft }),
    mkSession({ id: "s-cmp-right", cwd: ws, events: eventsRight }),
    mkSession({ id: "s-cmp-same", cwd: ws, events: eventsLeft }),
    mkSession({ id: "s-cmp-unrelated", cwd: ws, events: [ev("turn/start", 1, { turn: 1 }), msg(1, "完全无关的问题"), ans(1, "无关回答"), ev("turn/end", 4, { turn: 1, reason: { kind: "completed" } })] })
  ];
  const { mock } = await env.start({ sessions });
  const cmp = await mock.api("compareSessions", { leftSessionId: "s-cmp-left", rightSessionId: "s-cmp-right" });
  assert.equal(cmp.status, 200, await dumpApi("compareSessions", cmp));
  const v = cmp.json.value;
  assert.equal(v.sharedTurns, 1);
  assert.equal(v.divergenceTurn, 2);
  assert.equal(v.identical, false);
  assert.equal(v.left.turns.length, 2);
  assert.equal(v.left.turns[0].prompt, "同一个问题");
  assert.equal(v.left.turns[0].reply, "左边回答一");
  assert.equal(v.right.turns[1].prompt, "改走右边");
  assert.equal(v.right.turns[1].reply, "右边回答二");
  assert.equal(v.relation, null);

  // 关系来自 lineage：左侧是父时标注 left-parent
  await mock.api("lineageRecord", { childSessionId: "s-cmp-right", parentSessionId: "s-cmp-left", atSeq: 2, summary: "分叉" });
  const withRel = await mock.api("compareSessions", { leftSessionId: "s-cmp-left", rightSessionId: "s-cmp-right" });
  assert.equal(withRel.json.value.relation?.kind, "left-parent");
  assert.equal(withRel.json.value.relation?.atSeq, 2);

  const same = await mock.api("compareSessions", { leftSessionId: "s-cmp-left", rightSessionId: "s-cmp-same" });
  assert.equal(same.status, 200);
  assert.equal(same.json.value.identical, true);
  assert.equal(same.json.value.divergenceTurn, null);
  assert.equal(same.json.value.sharedTurns, 2);

  const unrelated = await mock.api("compareSessions", { leftSessionId: "s-cmp-left", rightSessionId: "s-cmp-unrelated" });
  assert.equal(unrelated.json.value.sharedTurns, 0);
  assert.equal(unrelated.json.value.divergenceTurn, 1);
  assert.equal(unrelated.json.value.identical, false);

  assert.equal((await mock.api("compareSessions", { leftSessionId: "s-cmp-left", rightSessionId: "s-cmp-left" })).status, 400);
  assert.equal((await mock.api("compareSessions", { leftSessionId: "../x", rightSessionId: "s-cmp-right" })).status, 400);
  const missing = await mock.api("compareSessions", { leftSessionId: "s-cmp-left", rightSessionId: "s-missing-cmp" });
  assert.equal(missing.status, 200);
  assert.deepEqual(missing.json.value.right.turns, [], "读不到/不存在的会话按空记录处理，不把对比打成 500");
});

defineCase("0.7.1 会话导出 Markdown: 全文不截断 4000 字、轮次与问答结构、空会话与非法 id", async (env) => {
  const msg = (turn, text, kind = "user") => ev("user/message", turn * 10, { turn, role: "user", content: [{ type: "text", text }], source: { kind } });
  const ans = (turn, text, extra = {}) => ev("assistant/message", turn * 10 + 1, { turn, step: 0, ...extra, message: { role: "assistant", content: [{ type: "text", text }] } });
  const long = "长".repeat(6000);
  const ws = await env.ws("ws-export");
  const events = [
    ev("turn/start", 1, { turn: 1 }), msg(1, "第一个问题"), ans(1, "第一段回答"), ans(1, "第二段回答"), ev("turn/end", 5, { turn: 1, reason: { kind: "completed" } }),
    ev("turn/start", 6, { turn: 2 }), msg(2, long), ans(2, "被中断的回答", { interrupted: true }), ev("turn/end", 9, { turn: 2, reason: { kind: "interrupted" } })
  ];
  const sessions = [mkSession({ id: "s-export-1", cwd: ws, events }), mkSession({ id: "s-export-empty", cwd: ws, events: [] })];
  const { mock } = await env.start({ sessions });
  const res = await mock.api("exportSessionMarkdown", { sessionId: "s-export-1" });
  assert.equal(res.status, 200, await dumpApi("exportSessionMarkdown", res));
  const v = res.json.value;
  assert.equal(v.turns, 2);
  assert.equal(v.truncated, false);
  assert.ok(v.markdown.startsWith("# 第一个问题\n"), "标题取首条提问");
  assert.ok(v.markdown.includes("**问：**\n\n第一个问题"), "包含提问");
  assert.ok(v.markdown.includes("第一段回答\n\n第二段回答"), "同一轮多条回答按段合并");
  assert.ok(v.markdown.includes(long), "超长提问（6000 字）不得被 4000 字对比上限截断");
  assert.ok(v.markdown.includes("这一轮的回答被中断"), "中断标记");
  assert.ok(v.markdown.includes("## 第 1 轮") && v.markdown.includes("## 第 2 轮"));
  const empty = await mock.api("exportSessionMarkdown", { sessionId: "s-export-empty" });
  assert.equal(empty.status, 200);
  assert.equal(empty.json.value.markdown, "");
  assert.equal(empty.json.value.turns, 0);
  assert.equal((await mock.api("exportSessionMarkdown", { sessionId: "../evil" })).status, 400);
  assert.equal((await mock.api("exportSessionMarkdown", {})).status, 400);
});

// ---------------------------------------------------------------------------
// Dot: additional isolation-only negative controls. No production data or external calls.
defineCase("Dot review: damaged manifest cannot be called verified or drill-ready", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  const made = await mock.api("archiveCreate", {});
  assert.equal(made.status, 200);
  const id = made.json.value.id;
  const path = join(env.home, "storages", "dsh-ngplus", "archives", id, "manifest.json");
  const manifest = JSON.parse(await readFile(path, "utf8"));
  manifest.entries[0] = null; // simulate a corrupted description of an actual archived file
  await writeFile(path, JSON.stringify(manifest));
  const verify = await mock.api("archiveVerify", { id });
  const drill = await mock.api("archiveDrill", { id });
  const falselyVerified = verify.status === 200 && verify.json.value.ok === true;
  const falselyDrilled = drill.status === 200 && drill.json.value.ok === true;
  assert.deepEqual({ falselyVerified, falselyDrilled }, { falselyVerified: false, falselyDrilled: false });
});

defineCase("Dot review: nested credential filenames excluded from archive", async (env) => {
  await seedArchiveFixture(env);
  const credential = join(env.home, "skills", "foo", ".credentials.test");
  await writeFile(credential, "synthetic-never-a-real-token");
  const { mock } = await env.start();
  const made = await mock.api("archiveCreate", {});
  assert.equal(made.status, 200);
  const id = made.json.value.id;
  const archive = join(env.home, "storages", "dsh-ngplus", "archives", id, "files", "skills", "foo", ".credentials.test");
  assert.equal(existsSync(archive), false, "README promises .credentials* exclusion; synthetic credential was copied");
});

defineCase("Dot review: legacy settings symlink cannot copy content outside home", async (env) => {
  await seedArchiveFixture(env);
  const { symlink } = await import("node:fs/promises");
  const outside = join(env.root, "outside-home-synthetic.txt");
  await writeFile(outside, "synthetic-sentinel-outside-test-home");
  await rm(join(env.home, "settings.yaml"));
  await symlink(outside, join(env.home, "settings.yaml"));
  const { mock } = await env.start();
  const made = await mock.api("archiveCreate", {});
  assert.equal(made.status, 200);
  const id = made.json.value.id;
  const archive = join(env.home, "storages", "dsh-ngplus", "archives", id, "files", "settings", "settings.yaml");
  assert.equal(existsSync(archive), false, "synthetic symlink outside isolated DSH_HOME was followed");
});



defineCase("Dot review: adopting archived branch first activates it; archive failure leaves selected branch active", async (env) => {
  const ids = ["parent", "child"];
  const persistence = mkGovPersistence(ids.map(id => ({ header: { id, cwd: env.root } })));
  const registry = mkGovRegistry(["parent"]);
  const operations = [];
  const unarchive = registry.unarchiveSession;
  registry.unarchiveSession = async id => { operations.push(`unarchive:${id}`); await unarchive(id); };
  registry.archiveSession = async (id, options) => {
    operations.push(`archive:${id}`);
    assert.equal(options.stopActivity, false);
    assert.equal(registry.archivedSessionIds.includes("parent"), false);
    registry.state.archivedSessionIds.push(id);
  };
  const { mock } = await env.start({ sessions: [], sessionPersistence: persistence, workspaceRegistry: registry });
  assert.equal((await mock.api("lineageRecord", { parentSessionId: "parent", childSessionId: "child" })).status, 200);
  const adopted = await mock.api("governanceAdopt", { chosenSessionId: "parent", otherSessionId: "child" });
  assert.equal(adopted.status, 200, await dumpApi("adopt", adopted));
  assert.deepEqual(registry.archivedSessionIds, ["child"]);
  assert.deepEqual(operations, ["unarchive:parent", "archive:child"]);
  // A refused/no-op unarchive must never archive the still-active alternative.
  registry.unarchiveSession = async () => {};
  const refused = await mock.api("governanceAdopt", {chosenSessionId:"child",otherSessionId:"parent"});
  assert.notEqual(refused.status, 200);
  assert.deepEqual(registry.archivedSessionIds, ["child"]);
  registry.unarchiveSession = unarchive;
  registry.archiveSession = async () => { throw new Error("active work"); };
  const busy = await mock.api("governanceAdopt", {chosenSessionId:"child",otherSessionId:"parent"});
  assert.notEqual(busy.status, 200);
  assert.deepEqual(registry.archivedSessionIds, []);
});


defineCase("Dot review: archive symlink payload with correct bytes fails verification and rescue", async (env) => {
  await seedArchiveFixture(env);
  const { mock }=await env.start();
  const made=await mock.api("archiveCreate",{}); assert.equal(made.status,200);
  const id=made.json.value.id;
  const root=join(env.home,"storages","dsh-ngplus","archives",id);
  const target=join(root,"files","sessions","--ws-a--","session-1","session.v4.jsonl.zstd");
  const outside=join(env.root,"outside-synthetic.log");
  await writeFile(outside,"logdata-1"); await rm(target);
  const {symlink}=await import("node:fs/promises"); await symlink(outside,target);
  assert.equal((await mock.api("archiveVerify",{id})).json.value.ok,false);
  assert.equal((await mock.api("archiveDrill",{id})).json.value.ok,false);
  const result=await new Promise(resolvePromise=>execFile(process.execPath,[join(REPO,"scripts","rescue.mjs"),"verify",id,"--home",env.home],(err)=>resolvePromise(err?.code??0)));
  assert.notEqual(result,0,"offline rescue must not report a valid linked file");
  // Existing legacy archives with credential files are blocked rather than silently repacked.
  await rm(target); await writeFile(target,"logdata-1");
  await writeFile(join(root,"files","skills","foo",".credentials.legacy"),"synthetic-credential-not-real");
  const transfer=await mock.transfer("GET","export"); assert.notEqual(transfer.status,200);
});

defineCase("Dot review: damaged checkpoint refuses destructive startup orphan cleanup", async (env) => {
  const store=storeDir(env,"s-damaged");
  await mkdir(join(store,"blobs"),{recursive:true});
  const hash=createHash("sha256").update("possibly referenced").digest("hex");
  const blob=join(store,"blobs",hash);
  await writeFile(blob,"possibly referenced"); const old=new Date(Date.now()-4*3600_000); await utimes(blob,old,old);
  await writeFile(join(store,"baseline.json"),"{malformed");
  await env.start(); await sleep(150);
  assert.equal(existsSync(blob),true,"unknown references must never be pruned");
});

defineCase("Dot review: damaged archive is kept during retention", async (env) => {
  await seedArchiveFixture(env); await env.writeConfig({maxArchives:1});
  const {mock}=await env.start(); const first=await mock.api("archiveCreate",{}); assert.equal(first.status,200);
  const id=first.json.value.id;
  const root=join(env.home,"storages","dsh-ngplus","archives",id);
  const p=join(root,"manifest.json"); const m=JSON.parse(await readFile(p,"utf8")); m.entries.push(null); await writeFile(p,JSON.stringify(m));
  const second=await mock.api("archiveCreate",{}); assert.equal(second.status,200);
  const third=await mock.api("archiveCreate",{}); assert.equal(third.status,200);
  assert.equal(existsSync(root),true,"damaged archive requires manual decision, not rotation");
  assert.equal((await mock.api("archiveList",{})).json.value.archives.length,2);
});

// ---------------------------------------------------------------------------
// archiveVerify（0.7.0 候选宿主部分）：存档完整性校验 API
// ---------------------------------------------------------------------------

defineCase("archiveVerify: 不传 id 校验全部存档；健康存档逐项 ok=true、issues 为空", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  const created = await mock.api("archiveCreate", { label: "校验全量" });
  assert.equal(created.status, 200, await dumpApi("create", created));
  const id = created.json.value.id;

  const all = await mock.api("archiveVerify", {});
  assert.equal(all.status, 200, await dumpApi("verify-all", all));
  assert.equal(all.json.value.ok, true);
  assert.equal(all.json.value.archives.length, 1);
  const rec = all.json.value.archives[0];
  assert.equal(rec.id, id);
  assert.equal(rec.ok, true);
  assert.equal(rec.entries, 4);
  assert.deepEqual(rec.issues, []);

  // 单条校验同样返回新字段；旧字段别名 files/missing/mismatched 保持兼容
  const one = await mock.api("archiveVerify", { id });
  assert.equal(one.status, 200, await dumpApi("verify-one", one));
  assert.equal(one.json.value.ok, true);
  assert.equal(one.json.value.entries, 4);
  assert.equal(one.json.value.files, 4);
  assert.deepEqual(one.json.value.missing, []);
  assert.deepEqual(one.json.value.mismatched, []);
  assert.deepEqual(one.json.value.issues, []);
});

defineCase("archiveVerify: 同长度篡改命中 sha256-mismatch；缺文件命中 file-missing", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  const created = await mock.api("archiveCreate", {});
  assert.equal(created.status, 200, await dumpApi("create", created));
  const id = created.json.value.id;
  const root = join(env.home, "storages", "dsh-ngplus", "archives", id);
  const settingsPath = join(root, "files", "settings", "settings.yaml");

  // 同长度改内容：大小一致，只有 sha256 不符
  await writeFile(settingsPath, "theme: coal\n");
  const tampered = await mock.api("archiveVerify", { id });
  assert.equal(tampered.status, 200);
  assert.equal(tampered.json.value.ok, false);
  const shaIssue = tampered.json.value.issues.find((i) => i.reason === "sha256-mismatch");
  assert.ok(shaIssue, `应有 sha256-mismatch：${JSON.stringify(tampered.json.value.issues)}`);
  assert.equal(shaIssue.path, "settings/settings.yaml");
  assert.deepEqual(tampered.json.value.missing, []);
  assert.ok(tampered.json.value.mismatched.includes("settings/settings.yaml"));

  // 删掉一个归档文件 → file-missing
  await rm(settingsPath);
  const missing = await mock.api("archiveVerify", { id });
  assert.equal(missing.status, 200);
  assert.equal(missing.json.value.ok, false);
  const missIssue = missing.json.value.issues.find((i) => i.reason === "file-missing");
  assert.ok(missIssue, `应有 file-missing：${JSON.stringify(missing.json.value.issues)}`);
  assert.equal(missIssue.path, "settings/settings.yaml");
  assert.ok(missing.json.value.missing.includes("settings/settings.yaml"));
});

defineCase("archiveVerify: manifest 非法 JSON 记 manifest-invalid；id 不符记 manifest-id-mismatch（不抛 500）", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  const created = await mock.api("archiveCreate", {});
  assert.equal(created.status, 200, await dumpApi("create", created));
  const id = created.json.value.id;
  const manPath = join(env.home, "storages", "dsh-ngplus", "archives", id, "manifest.json");
  const original = JSON.parse(await readFile(manPath, "utf8"));

  await writeFile(manPath, "{not-a-json");
  const broken = await mock.api("archiveVerify", { id });
  assert.equal(broken.status, 200);
  assert.equal(broken.json.value.ok, false);
  assert.ok(broken.json.value.issues.some((i) => i.reason === "manifest-invalid"));

  original.id = "19990101-000000-zzzz";
  await writeFile(manPath, JSON.stringify(original));
  const mismatch = await mock.api("archiveVerify", { id });
  assert.equal(mismatch.status, 200);
  assert.equal(mismatch.json.value.ok, false);
  assert.ok(mismatch.json.value.issues.some((i) => i.reason === "manifest-id-mismatch"));
});

defineCase("archiveVerify: 符号链接归档文件记 file-not-regular，不能作为普通文件校验通过", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  const created = await mock.api("archiveCreate", {});
  assert.equal(created.status, 200, await dumpApi("create", created));
  const id = created.json.value.id;
  const root = join(env.home, "storages", "dsh-ngplus", "archives", id);
  const target = join(root, "files", "sessions", "--ws-a--", "session-1", "session.v4.jsonl.zstd");
  const outside = join(env.root, "outside-synthetic-verify.log");
  await writeFile(outside, "logdata-1");
  await rm(target);
  const { symlink } = await import("node:fs/promises");
  await symlink(outside, target);

  const result = await mock.api("archiveVerify", { id });
  assert.equal(result.status, 200);
  assert.equal(result.json.value.ok, false);
  assert.ok(result.json.value.issues.some(
    (i) => i.reason === "file-not-regular" && i.path.endsWith("session.v4.jsonl.zstd")
  ));
});

defineCase("archiveVerify: 不存在 / 非法的 id 返回 400；不传 id 混合好/坏存档时顶层 ok=false 且逐项准确", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  const missingId = await mock.api("archiveVerify", { id: "19990101-000000-zzzz" });
  assert.equal(missingId.status, 400, await dumpApi("missing-id", missingId));
  const evilId = await mock.api("archiveVerify", { id: "../../etc" });
  assert.equal(evilId.status, 400);

  const first = await mock.api("archiveCreate", { label: "A" });
  await sleep(5);
  const second = await mock.api("archiveCreate", { label: "B" });
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  const badSettings = join(env.home, "storages", "dsh-ngplus", "archives", first.json.value.id, "files", "settings", "settings.yaml");
  await writeFile(badSettings, "theme: coal\n");

  const all = await mock.api("archiveVerify", {});
  assert.equal(all.status, 200, await dumpApi("verify-all", all));
  assert.equal(all.json.value.ok, false);
  assert.equal(all.json.value.archives.length, 2);
  const byId = new Map(all.json.value.archives.map((r) => [r.id, r]));
  assert.equal(byId.get(first.json.value.id).ok, false);
  assert.equal(byId.get(second.json.value.id).ok, true);
  assert.ok(byId.get(first.json.value.id).issues.some((i) => i.reason === "sha256-mismatch"));
  assert.deepEqual(byId.get(second.json.value.id).issues, []);
});

defineCase("archiveVerify: archives 下非法目录名不纳入校验（跳过，不作为存档报告）", async (env) => {
  await seedArchiveFixture(env);
  const { mock } = await env.start();
  const created = await mock.api("archiveCreate", {});
  assert.equal(created.status, 200, await dumpApi("create", created));
  const id = created.json.value.id;
  const archivesRoot = join(env.home, "storages", "dsh-ngplus", "archives");
  await mkdir(join(archivesRoot, "not-an-archive"), { recursive: true });

  const all = await mock.api("archiveVerify", {});
  assert.equal(all.status, 200);
  assert.equal(all.json.value.archives.length, 1);
  assert.equal(all.json.value.archives[0].id, id);
});

process.exitCode = await main();
