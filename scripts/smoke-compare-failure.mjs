#!/usr/bin/env node
/**
 * 0.7.2 对比页失败 / 空态 smoke（零依赖，Node 内置 vm + 最小 React hook 桩 + DOM 桩）。
 *
 * 直接加载仓库真实 client.js，从 lineage 槽的渲染回调真实驱动到对比页，覆盖：
 *   1) loading          —— 请求未返回时显示加载中，不抛异常
 *   2) failed           —— compareSessions 失败：显示明确失败提示 + 重试按钮；点击重试重新跑 runCompare
 *   3) partial-failed   —— 一条 timeline 失败、另一条成功：保留成功侧读数，失败侧标注，整体不空白
 *   4) ok               —— 两条都成功：正常渲染对比列
 *   5) empty            —— 两条都 0 轮：列内提示「这条分支没有可对比的轮次」
 *
 * 同时校验：重试不清空已选节点（pickIds 仍为 2）、盲选状态保持（blind 仍为 true）。
 *
 * 用法：
 *   node scripts/smoke-compare-failure.mjs
 * 退出码：0 = 全部通过；1 = 有用例失败。
 */

import vm from "node:vm";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = await readFile(path.join(REPO, "client.js"), "utf8");

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`  ${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flush = async () => { for (let i = 0; i < 12; i += 1) await sleep(0); };

// ---- 收集 apply() 注册的 slot 回调 ----
const registrations = [];
const fetchCalls = [];

// ---- 最小 React hook 桩：state 按 hook 序号留在当前实例上，setter 持久更新 ----
const current = { instance: null };
const hookState = {
  useState(initial) {
    const inst = current.instance;
    const i = inst.cursor += 1;
    if (!(i in inst.hooks)) inst.hooks[i] = typeof initial === "function" ? initial() : initial;
    const setter = (next) => { inst.hooks[i] = typeof next === "function" ? next(inst.hooks[i]) : next; };
    return [inst.hooks[i], setter];
  },
  useRef(v) {
    const inst = current.instance;
    const i = inst.cursor += 1;
    if (!(i in inst.hooks)) inst.hooks[i] = { current: v };
    return inst.hooks[i];
  },
  _noop() { current.instance.cursor += 1; return undefined; },
};
const reactStub = {
  Component: class { constructor(props) { this.props = props ?? {}; } },
  PureComponent: class { constructor(props) { this.props = props ?? {}; } },
  Fragment: "Fragment",
  createElement(type, props, ...children) {
    const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined);
    return { type: typeof type === "string" ? type : (type?.name ?? "Component"), props: props ?? {}, children: flat };
  },
  cloneElement: (el) => el,
  useState: hookState.useState,
  useEffect: hookState._noop,
  useLayoutEffect: hookState._noop,
  useRef: hookState.useRef,
  useCallback: hookState._noop,
  useMemo: hookState._noop,
  useContext: () => undefined,
  createContext: (v) => ({ _value: v }),
  memo: (fn) => fn,
  forwardRef: (fn) => fn,
};

// ---- 场景化假 fetch：方法取自 URL，载荷取自 opts.body ----
let scenario = "ok";
function lineageTree() {
  return {
    nodes: [
      { id: "sess-a", atSeq: 1, summary: "分支 A", parentId: null, isCurrent: false, exists: true },
      { id: "sess-b", atSeq: 1, summary: "分支 B", parentId: null, isCurrent: false, exists: true }
    ]
  };
}
function compareValue() {
  return {
    identical: false,
    sharedTurns: 1,
    divergenceTurn: 2,
    left: { sessionId: "sess-a", turns: [{ turn: 1, prompt: "q1", reply: "r1" }, { turn: 2, prompt: "q2", reply: "r2" }] },
    right: { sessionId: "sess-b", turns: [{ turn: 1, prompt: "q1", reply: "r1" }] }
  };
}
function timelineValue(empty) {
  if (empty) return { turns: [] };
  return { turns: [{
    turn: 1, durationMs: 120, changedFiles: { total: 1, added: [], modified: [], deleted: [] },
    usageReported: true, tokens: { input: 10, output: 20, cacheRead: 0, reasoning: 0 }
  }] };
}
async function fakeFetch(url, opts) {
  const method = String(url).split("/").pop();
  let payload = {};
  try { payload = JSON.parse(opts?.body ?? "{}"); } catch { /* 忽略 */ }
  fetchCalls.push({ method, payload });
  try {
    let value = null;
    if (method === "lineageTree") value = lineageTree();
    else if (method === "compareSessions") {
      if (scenario === "failed") throw new Error("compareSessions boom");
      value = compareValue();
    } else if (method === "timeline") {
      if (scenario === "partial" && payload.sessionId === "sess-a") throw new Error("timeline boom");
      value = timelineValue(scenario === "empty");
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, value }) };
  } catch (err) {
    return { ok: false, status: 500, json: async () => ({ ok: false, error: { message: err.message } }) };
  }
}

const sandbox = {
  window: {
    innerWidth: 1200, innerHeight: 800,
    addEventListener() {}, removeEventListener() {},
    __ModuleLoader__: { load: (entry) => { sandbox.__entry = entry; } }
  },
  document: {
    createElement: () => ({ style: {}, appendChild() {}, remove() {}, setAttribute() {}, addEventListener() {}, removeEventListener() {}, textContent: "" }),
    body: { appendChild() {}, removeChild() {} },
    head: { appendChild() {}, removeChild() {} },
    addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => []
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: { clipboard: { writeText: async () => true } },
  console,
  fetch: fakeFetch,
  setTimeout, clearTimeout, setInterval, clearInterval,
  URL, URLSearchParams
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: "client.js", timeout: 10_000 });
const entry = sandbox.__entry;
if (!entry?.factory) throw new Error("client.js 未注册 ModuleLoader 入口");

const plugin = entry.factory((specifier) => {
  if (specifier === "react") return reactStub;
  if (specifier === "react/jsx-runtime") return { jsx: reactStub.createElement, jsxs: reactStub.createElement, Fragment: "Fragment" };
  throw new Error(`未声明的外部依赖：${specifier}`);
});

const ctx = {
  slots: {
    inject: (_channel, cb) => { cb(); return () => {}; },
    register: (config, render) => { registrations.push({ config, render }); return () => {}; },
    list: () => []
  },
  sessions: { binding: () => undefined, scope: () => ({}), list: { getSnapshot: () => ({ byId: {}, items: [] }) } },
  workspaces: { list: { getSnapshot: () => ({ items: [] }) } },
  uiWorkspace: { openSession: () => true },
  locale: { register: () => {}, t: (k) => k, tFor: () => (k) => k },
  effect: (fn) => { const r = fn(); return typeof r === "function" ? r : () => {}; },
  logger: { debug() {}, info() {}, warn() {}, error() {} }
};
plugin.apply(ctx);

const lineage = registrations.find((r) => r.config?.name === "conversation.session.header.actions");
if (!lineage) throw new Error("未找到 lineage 槽注册回调");

// ---- 描述树遍历辅助 ----
function walk(desc, cb) {
  if (!desc || typeof desc !== "object") return;
  cb(desc);
  for (const c of desc.children ?? []) walk(c, cb);
}
function allByAttr(desc, attr) {
  const out = [];
  walk(desc, (d) => { if (d.props?.[attr] !== undefined) out.push(d); });
  return out;
}
function textNodes(desc) {
  const parts = [];
  walk(desc, (d) => { for (const c of d.children ?? []) if (typeof c === "string") parts.push(c); });
  return parts;
}
function clickBtn(desc) {
  if (typeof desc?.props?.onClick !== "function") throw new Error("按钮没有 onClick");
  desc.props.onClick();
}
function findRetryButton(desc) {
  const out = [];
  walk(desc, (d) => { if (d.type === "button" && textNodes(d).includes("timelineRetry")) out.push(d); });
  return out[0];
}
function render() {
  // 同一实例跨渲染保留 state；只重置 hook 游标（真实 React 语义）
  if (!current.instance) current.instance = { hooks: [], cursor: 0 };
  current.instance.cursor = 0;
  return lineage.render({ sessionId: "sess-0", t: (k) => k, ctx });
}
function resetInstance() { current.instance = null; }

// 从入口按钮一路点进对比页
async function driveToCompare() {
  let tree = render();
  clickBtn(allByAttr(tree, "data-dsh-ngplus-lineage-trigger")[0]);
  await flush();
  tree = render();
  await flush(); // lineageTree 返回
  const pick = allByAttr(tree, "data-dsh-ngplus-compare-pick")[0];
  if (pick) clickBtn(pick);
  await flush();
  tree = render();
  const nodes = allByAttr(tree, "data-dsh-ngplus-lineage-node");
  if (nodes.length < 2) throw new Error("图谱节点不足两条");
  clickBtn(nodes[0]);
  clickBtn(nodes[1]);
  await flush();
  tree = render();
  clickBtn(allByAttr(tree, "data-dsh-ngplus-compare-start")[0]);
  return render();
}

const snapshotHooks = () => current.instance.hooks.map((h) => (h && h.current !== undefined ? h.current : h));


console.log("[smoke-compare-failure] loading 状态");
scenario = "ok";
fetchCalls.length = 0;
resetInstance();
let tree = await driveToCompare();
let statuses = allByAttr(tree, "data-dsh-ngplus-compare-state");
check("加载中渲染不抛异常，标注 loading", statuses.some((d) => d.props["data-dsh-ngplus-compare-state"] === "loading"),
  statuses.map((d) => d.props["data-dsh-ngplus-compare-state"]).join(","));

console.log("[smoke-compare-failure] failed 状态");
scenario = "failed";
fetchCalls.length = 0;
resetInstance();
tree = render();
clickBtn(allByAttr(tree, "data-dsh-ngplus-lineage-trigger")[0]);
await flush();
tree = render();
await flush();
const pickBtn = allByAttr(tree, "data-dsh-ngplus-compare-pick")[0];
if (pickBtn) clickBtn(pickBtn);
await flush();
tree = render();
const nodes = allByAttr(tree, "data-dsh-ngplus-lineage-node");
clickBtn(nodes[0]); clickBtn(nodes[1]);
await flush();
tree = render();
clickBtn(allByAttr(tree, "data-dsh-ngplus-compare-start")[0]);
await flush();
tree = render();
statuses = allByAttr(tree, "data-dsh-ngplus-compare-state");
check("核心对比失败标注 failed", statuses.some((d) => d.props["data-dsh-ngplus-compare-state"] === "failed"),
  statuses.map((d) => d.props["data-dsh-ngplus-compare-state"]).join(","));
const failedNote = textNodes(tree).includes("compareFailed");
check("失败提示文案已渲染", failedNote);
const retryNode = findRetryButton(tree);
check("失败态显示重试按钮", !!retryNode);
const cmpCallsBefore = fetchCalls.filter((c) => c.method === "compareSessions").length;
const beforeHooks = snapshotHooks();
const beforePick = beforeHooks.find((v) => Array.isArray(v));
const beforeBools = beforeHooks.filter((v) => typeof v === "boolean");
const beforePayload = fetchCalls.filter((c) => c.method === "compareSessions").at(-1)?.payload;
if (retryNode) clickBtn(retryNode);
await flush();
tree = render();
const cmpCallsAfter = fetchCalls.filter((c) => c.method === "compareSessions").length;
check("点击重试重新调用 runCompare（compareSessions 再次发起）", cmpCallsAfter > cmpCallsBefore, `${cmpCallsBefore} → ${cmpCallsAfter}`);
const afterHooks = snapshotHooks();
const afterPick = afterHooks.find((v) => Array.isArray(v));
const afterBools = afterHooks.filter((v) => typeof v === "boolean");
check("重试后已选节点未清空", JSON.stringify(afterPick) === JSON.stringify(beforePick), `pickIds=${JSON.stringify(afterPick)}`);
check("重试后盲选状态保持（布尔状态未翻转）", JSON.stringify(afterBools) === JSON.stringify(beforeBools), `bools=${JSON.stringify(afterBools)}`);
const afterPayload = fetchCalls.filter((c) => c.method === "compareSessions").at(-1)?.payload;
check("重试沿用同一对分支", !!afterPayload && afterPayload.leftSessionId === beforePayload?.leftSessionId && afterPayload.rightSessionId === beforePayload?.rightSessionId,
  `${beforePayload?.leftSessionId}/${beforePayload?.rightSessionId} → ${afterPayload?.leftSessionId}/${afterPayload?.rightSessionId}`);

console.log("[smoke-compare-failure] partial-failed 状态");
scenario = "partial";
fetchCalls.length = 0;
resetInstance();
tree = render();
clickBtn(allByAttr(tree, "data-dsh-ngplus-lineage-trigger")[0]);
await flush();
tree = render();
await flush();
const pick2 = allByAttr(tree, "data-dsh-ngplus-compare-pick")[0];
if (pick2) clickBtn(pick2);
await flush();
tree = render();
const nodes2 = allByAttr(tree, "data-dsh-ngplus-lineage-node");
clickBtn(nodes2[0]); clickBtn(nodes2[1]);
await flush();
tree = render();
clickBtn(allByAttr(tree, "data-dsh-ngplus-compare-start")[0]);
await flush();
tree = render();
statuses = allByAttr(tree, "data-dsh-ngplus-compare-state");
check("单侧失败标注 partial-failed", statuses.some((d) => d.props["data-dsh-ngplus-compare-state"] === "partial-failed"),
  statuses.map((d) => d.props["data-dsh-ngplus-compare-state"]).join(","));
const sideErrors = allByAttr(tree, "data-dsh-ngplus-compare-side-error");
const sideRetries = allByAttr(tree, "data-dsh-ngplus-compare-side-retry");
const sideCols = allByAttr(tree, "data-dsh-ngplus-compare-side");
check("失败侧有错误标注", sideErrors.length === 1, `side-error=${sideErrors.length}`);
check("失败侧列内提供重试", sideRetries.length === 1, `side-retry=${sideRetries.length}`);
check("成功侧列仍保留（不整体空白）", sideCols.length === 2, `cols=${sideCols.length}`);
check("部分失败提示已渲染", textNodes(tree).includes("comparePartialNote"));

console.log("[smoke-compare-failure] ok 状态");
scenario = "ok";
fetchCalls.length = 0;
resetInstance();
tree = render();
clickBtn(allByAttr(tree, "data-dsh-ngplus-lineage-trigger")[0]);
await flush();
tree = render();
await flush();
const pick3 = allByAttr(tree, "data-dsh-ngplus-compare-pick")[0];
if (pick3) clickBtn(pick3);
await flush();
tree = render();
const nodes3 = allByAttr(tree, "data-dsh-ngplus-lineage-node");
clickBtn(nodes3[0]); clickBtn(nodes3[1]);
await flush();
tree = render();
clickBtn(allByAttr(tree, "data-dsh-ngplus-compare-start")[0]);
await flush();
tree = render();
statuses = allByAttr(tree, "data-dsh-ngplus-compare-state");
check("全部成功标注 ok", statuses.some((d) => d.props["data-dsh-ngplus-compare-state"] === "ok"),
  statuses.map((d) => d.props["data-dsh-ngplus-compare-state"]).join(","));
check("成功侧读数行已渲染", textNodes(tree).some((t) => t === "compareUsageLine" || t === "compareUsageNoTokens"));

console.log("[smoke-compare-failure] 0 轮空态");
scenario = "empty";
fetchCalls.length = 0;
resetInstance();
tree = render();
clickBtn(allByAttr(tree, "data-dsh-ngplus-lineage-trigger")[0]);
await flush();
tree = render();
await flush();
const pick4 = allByAttr(tree, "data-dsh-ngplus-compare-pick")[0];
if (pick4) clickBtn(pick4);
await flush();
tree = render();
const nodes4 = allByAttr(tree, "data-dsh-ngplus-lineage-node");
clickBtn(nodes4[0]); clickBtn(nodes4[1]);
await flush();
tree = render();
clickBtn(allByAttr(tree, "data-dsh-ngplus-compare-start")[0]);
await flush();
tree = render();
const emptyNotes = allByAttr(tree, "data-dsh-ngplus-compare-side-empty");
check("0 轮分支提示无可对比轮次", emptyNotes.length === 2, `side-empty=${emptyNotes.length}`);
check("空态文案已渲染", textNodes(tree).includes("compareSideEmpty"));

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-compare-failure] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
