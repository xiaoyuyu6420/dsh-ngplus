#!/usr/bin/env node
/**
 * 0.7.7 短会话 ID 撞名修复 smoke（零依赖，Node 内置 vm + 最小 React hook 桩 + DOM/存储桩）。
 *
 * 背景：真实宿主会话 id 以 `session-` / `demo-` 开头，多个视图直接 `slice(0, 8)` 显示成
 * `#session-` / `#demo-717`，收藏行、归档/治理行、二周目图谱节点、对比页左右标签互相无法区分。
 * 本 smoke 直接加载仓库真实 client.js，覆盖：
 *   A. 纯函数 plugin.shortSid：session- / demo- / 无前缀 / 空串 / 非字符串 / 裸前缀 / 短于 8 位。
 *   B. 对比报告：报告正文与下载文件名不含 `#session-` / `#demo-`，使用去前缀短 id；
 *      cmpReportShortId 复用同一逻辑（空 / 非字符串仍回退 `—`）。
 *   C. 收藏搜索：完整 sessionId、去前缀短 id、原始前 8 位三种形态大小写不敏感命中；收藏行标签渲染去前缀短 id。
 *   D. 二周目图谱节点 meta：渲染去前缀短 id，不含 `#session-`。
 *   E. 归档治理行 / 回收站行 meta：渲染去前缀短 id（含父会话 id），不含 `#session-`。
 *
 * 用法：
 *   node scripts/smoke-short-id.mjs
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
  _runEffect(fn) { current.instance.cursor += 1; try { fn(); } catch {} }
};
const reactStub = {
  Component: class { constructor(props) { this.props = props ?? {}; } },
  PureComponent: class { constructor(props) { this.props = props ?? {}; } },
  Fragment: "Fragment",
  createElement(type, props, ...children) {
    const flat = children.flat(Infinity).filter((c) => c !== null && c !== undefined);
    // 普通函数组件：直接调用以物化其子树（本 smoke 需要穿透到 GovernanceSection 等嵌套组件）。
    // class 组件保留为描述节点（不实例化）。
    if (typeof type === "function" && !(type.prototype && typeof type.prototype.render === "function")) {
      return type({ ...(props ?? {}), children: flat });
    }
    return { type: typeof type === "string" ? type : (type?.name ?? "Component"), props: props ?? {}, children: flat };
  },
  cloneElement: (el) => el,
  useState: hookState.useState,
  useEffect: hookState._runEffect,
  useLayoutEffect: hookState._noop,
  useRef: hookState.useRef,
  useCallback: hookState._noop,
  useMemo: hookState._noop,
  useContext: () => undefined,
  createContext: (v) => ({ _value: v }),
  memo: (fn) => fn,
  forwardRef: (fn) => fn
};

// ---- localStorage 桩 ----
const store = new Map();
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); }
};
const FAVORITES_KEY = "dsh-ngplus.favorites.v1";

// ---- fetch 桩：按方法返回预置值 ----
const fetchHandlers = {};
fetchHandlers.capabilities = () => ({ coinstalled: { rewind: false } });
async function fakeFetch(url, opts) {
  const method = String(url).split("/").pop();
  let payload = {};
  try { payload = JSON.parse(opts?.body ?? "{}"); } catch { /* 忽略 */ }
  const handler = fetchHandlers[method];
  const value = handler ? handler(payload) : null;
  return { ok: true, status: 200, json: async () => ({ ok: true, value }) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function flush() { for (let i = 0; i < 16; i += 1) await sleep(0); }

const sandbox = {
  window: {
    innerWidth: 1200, innerHeight: 800,
    addEventListener() {}, removeEventListener() {},
    __ModuleLoader__: { load: (entry) => { sandbox.__entry = entry; } }
  },
  document: {
    createElement: () => ({ style: {}, download: "", href: "", textContent: "", appendChild() {}, removeChild() {}, remove() {}, setAttribute() {}, addEventListener() {}, removeEventListener() {}, select() {}, click() {} }),
    body: { appendChild() {}, removeChild() {} },
    head: { appendChild() {}, removeChild() {} },
    addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => []
  },
  localStorage,
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: { clipboard: { writeText: async () => true } },
  console,
  fetch: fakeFetch,
  setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
  URL, URLSearchParams, Blob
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

const registrations = [];
const draftSets = [];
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
  conversation: { input: { for: () => ({ setDraft: (text) => draftSets.push(text), focus: () => {} }) } },
  get: (name) => (name === "conversation" ? ctx.conversation : undefined),
  effect: (fn) => { const r = fn(); return typeof r === "function" ? r : () => {}; },
  logger: { debug() {}, info() {}, warn() {}, error() {} }
};
plugin.apply(ctx);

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
function buttonsByText(tree, text) {
  const out = [];
  walk(tree, (d) => { if (d.type === "button" && textNodes(d).includes(text)) out.push(d); });
  return out;
}
function rowsByClass(tree, cls) {
  const out = [];
  walk(tree, (d) => { if (d.type === "div" && String(d.props?.className).includes(cls)) out.push(d); });
  return out;
}
function clickBtn(desc) {
  if (typeof desc?.props?.onClick !== "function") throw new Error("按钮没有 onClick");
  desc.props.onClick();
}
function setInputValue(desc, value) {
  if (typeof desc.props?.onChange !== "function") throw new Error("输入框没有 onChange");
  desc.props.onChange({ target: { value } });
}
const t = (key, params) => `${key}${params === undefined ? "" : `|${JSON.stringify(params)}`}`;

// ============ A. shortSid 纯函数口径 ============
console.log("[smoke-short-id] A. shortSid 纯函数");
check("shortSid 已通过插件对象导出", typeof plugin.shortSid === "function");
check("session- 前缀去掉后取前 8 位", plugin.shortSid("session-e6d7ee31-b846-4ba3-b070-f9616ec25ecf") === "e6d7ee31",
  plugin.shortSid("session-e6d7ee31-b846-4ba3-b070-f9616ec25ecf"));
check("demo- 前缀去掉后取前 8 位", plugin.shortSid("demo-717497bf-664b-40de-860d-479b811ad7f8") === "717497bf",
  plugin.shortSid("demo-717497bf-664b-40de-860d-479b811ad7f8"));
check("无前缀 id 直接取前 8 位", plugin.shortSid("plain-cccc1111") === "plain-cc", plugin.shortSid("plain-cccc1111"));
check("空串返回 \"\"", plugin.shortSid("") === "");
check("非字符串（null/undefined/数字）返回 \"\"",
  plugin.shortSid(null) === "" && plugin.shortSid(undefined) === "" && plugin.shortSid(12345) === "");
check("裸前缀 session- 退回原串前 8 位", plugin.shortSid("session-") === "session-", plugin.shortSid("session-"));
check("裸前缀 demo- 退回原串前 8 位", plugin.shortSid("demo-") === "demo-", plugin.shortSid("demo-"));
check("短于 8 位原样返回", plugin.shortSid("abc") === "abc", plugin.shortSid("abc"));

// ============ B. 对比报告正文 / 文件名 ============
console.log("[smoke-short-id] B. 对比报告短 id 与文件名");
const reportStrings = Object.fromEntries([
  "title", "metaTime", "metaLeft", "metaRight", "metaRelation", "metaIdentical", "metaShared", "metaDiverge",
  "relationUnknown", "sectionReadings", "sectionTurns", "sideLeft", "sideRight", "sideFailed",
  "colTurns", "colDuration", "colInput", "colOutput", "colFiles", "noUsage", "noTokensUnit",
  "noContent", "turnNo", "ask", "answer", "empty", "yes", "no"
].map((k) => [k, k]));
const report = plugin.buildCompareReport({
  compare: {
    identical: false, sharedTurns: 0, divergenceTurn: null, relation: null,
    left: { sessionId: "session-e6d7ee31-b846-4ba3-b070-f9616ec25ecf", turns: [] },
    right: { sessionId: "demo-717497bf-664b-40de-860d-479b811ad7f8", turns: [] }
  },
  readLeft: null, readRight: null, nowISO: "t", strings: reportStrings
});
check("报告正文含去前缀短 id", report.markdown.includes("#e6d7ee31") && report.markdown.includes("#717497bf"), report.markdown.slice(0, 120));
check("报告正文不含 #session- / #demo-", !report.markdown.includes("#session-") && !report.markdown.includes("#demo-"), report.markdown.slice(0, 120));
check("文件名使用去前缀短 id", report.fileName === "ngplus-compare-e6d7ee31-717497bf.md", report.fileName);
check("文件名不含 session- / demo- 前缀", !report.fileName.includes("session-") && !report.fileName.includes("demo-"), report.fileName);

// cmpReportShortId 复用 shortSid：空 / 非字符串仍回退 “—”（0.7.5 回归口径）
function cmpReportShortIdCompat(id) { return plugin.buildCompareReport({ compare: { left: { sessionId: id, turns: [] }, right: { sessionId: "", turns: [] }, sharedTurns: 0, divergenceTurn: null, identical: true, relation: null }, readLeft: null, readRight: null, nowISO: "t", strings: {} }).markdown; }
check("空 id 在报告中回退 “—” 而非裸 #", cmpReportShortIdCompat("").includes("# —") || cmpReportShortIdCompat("").includes("#—"), cmpReportShortIdCompat("").slice(0, 80));

// ============ C. 收藏行标签 + 三种形态搜索 ============
console.log("[smoke-short-id] C. 收藏行标签与搜索命中");
const quick = registrations.find((r) => r.config?.name === "conversation.input.left");
if (!quick) throw new Error("未找到 conversation.input.left 槽注册回调");

function renderQuick() {
  if (!current.instance) current.instance = { hooks: [], cursor: 0 };
  current.instance.cursor = 0;
  return quick.render({ sessionId: "smoke-session", t, ctx });
}
function resetQuick() { current.instance = null; store.clear(); draftSets.length = 0; }

function seedFavorites(list) { store.set(FAVORITES_KEY, JSON.stringify(list)); }
async function openFavorites() {
  let tree = renderQuick();
  await flush();
  tree = renderQuick();
  let trigger = null;
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-trigger")) trigger = d; });
  if (!trigger) throw new Error("未找到快捷菜单触发按钮");
  clickBtn(trigger);
  await flush();
  tree = renderQuick();
  clickBtn(buttonsByText(tree, "starred")[0]);
  return renderQuick();
}

const FAV_A = { sessionId: "session-e6d7ee31-b846-4ba3", turn: 1, text: "甲收藏关键词AAA" };
const FAV_B = { sessionId: "demo-717497bf-664b-40de", turn: 2, text: "乙收藏关键词BBB" };
const FAV_C = { sessionId: "plain-cccc1111", turn: 3, text: "丙收藏关键词CCC" };

resetQuick();
seedFavorites([FAV_A, FAV_B, FAV_C]);
let tree = await openFavorites();
let favRows = rowsByClass(tree, "ngp-fav");
check("三条收藏渲染", favRows.length === 3, `rows=${favRows.length}`);
const favLabels = textNodes(tree).join(" ");
check("收藏行标签渲染去前缀短 id", favLabels.includes("#e6d7ee31") && favLabels.includes("#717497bf") && favLabels.includes("#plain-cc"), favLabels.slice(0, 160));
check("收藏行标签不含 #session- / #demo-717", !favLabels.includes("#session-") && !favLabels.includes("#demo-717"), favLabels.slice(0, 160));

async function searchFavorites(query) {
  const input = allByAttr(renderQuick(), "placeholder").find((d) => d.props.placeholder === "favSearchPlaceholder");
  setInputValue(input, query);
  await flush();
  return rowsByClass(renderQuick(), "ngp-fav");
}

// 完整 sessionId 命中
resetQuick();
seedFavorites([FAV_A, FAV_B, FAV_C]);
tree = await openFavorites();
let rows = await searchFavorites("session-e6d7ee31");
check("搜索完整 sessionId 命中 A", rows.length === 1 && textNodes(rows[0]).join(" ").includes("甲收藏"), `rows=${rows.length}`);

// 去前缀短 id 命中
rows = await searchFavorites("717497bf");
check("搜索去前缀短 id 命中 B", rows.length === 1 && textNodes(rows[0]).join(" ").includes("乙收藏"), `rows=${rows.length}`);

// 原始前 8 位（旧口径）仍能命中
rows = await searchFavorites("session-");
check("搜索原始前 8 位 “session-” 命中 A", rows.length === 1 && textNodes(rows[0]).join(" ").includes("甲收藏"), `rows=${rows.length}`);
rows = await searchFavorites("demo-717");
check("搜索原始前 8 位 “demo-717” 命中 B", rows.length === 1 && textNodes(rows[0]).join(" ").includes("乙收藏"), `rows=${rows.length}`);

// 大小写不敏感
rows = await searchFavorites("E6D7EE31");
check("去前缀短 id 大小写不敏感命中 A", rows.length === 1 && textNodes(rows[0]).join(" ").includes("甲收藏"), `rows=${rows.length}`);

// 无匹配
rows = await searchFavorites("zzzz-no-match");
check("无匹配查询过滤到 0 条", rows.length === 0, `rows=${rows.length}`);

// ============ D. 二周目图谱节点 meta ============
console.log("[smoke-short-id] D. 图谱节点 meta");
const lineage = registrations.find((r) => r.config?.name === "conversation.session.header.actions");
if (!lineage) throw new Error("未找到 lineage 槽注册回调");

fetchHandlers.lineageTree = () => ({
  nodes: [
    { id: "session-e6d7ee31-b846", atSeq: 1, summary: "分支 A", parentId: null, isCurrent: false, exists: true },
    { id: "demo-717497bf-664b", atSeq: 1, summary: "分支 B", parentId: null, isCurrent: false, exists: true }
  ]
});

function renderLineage() {
  if (!current.instance) current.instance = { hooks: [], cursor: 0 };
  current.instance.cursor = 0;
  return lineage.render({ sessionId: "smoke-session", t, ctx });
}
current.instance = null;
tree = renderLineage();
await flush();
tree = renderLineage();
const lineageTrigger = allByAttr(tree, "data-dsh-ngplus-lineage-trigger")[0];
if (!lineageTrigger) throw new Error("未找到图谱触发按钮");
clickBtn(lineageTrigger);
await flush();
tree = renderLineage();
const lineageNodes = allByAttr(tree, "data-dsh-ngplus-lineage-node");
check("图谱渲染两个节点", lineageNodes.length === 2, `nodes=${lineageNodes.length}`);
const lineageText = textNodes(tree).join(" ");
check("节点 meta 渲染去前缀短 id", lineageText.includes("#e6d7ee31") && lineageText.includes("#717497bf"), lineageText.slice(0, 160));
check("节点 meta 不含 #session- / #demo-", !lineageText.includes("#session-") && !lineageText.includes("#demo-"), lineageText.slice(0, 160));

// ============ E. 归档治理行 / 回收站行 meta ============
console.log("[smoke-short-id] E. 治理行 / 回收站行标签");
const archive = registrations.find((r) => r.config?.name === "plugins.bundle.config");
if (!archive) throw new Error("未找到 plugins.bundle.config 槽注册回调");

fetchHandlers.status = () => ({ archiveEnabled: true });
fetchHandlers.archiveList = () => ({ archives: [] });
fetchHandlers.governanceList = () => ({
  supported: true, archivedTotal: 2,
  items: [
    { sessionId: "session-e6d7ee31-xxxx", createdAt: 1700000000000, edge: { parentId: "demo-717497bf-yyyy", summary: "父会话" }, children: 1, exists: true },
    { sessionId: "plain-dddd3333", createdAt: 1700000000001, edge: {}, children: 0, exists: true }
  ]
});
fetchHandlers.recycleList = () => ({
  days: 30,
  items: [
    { recycleId: "r1", sessionId: "demo-cccc2222-zzzz", deletedAt: 1700000000002, expiresAt: 0, hasArtifact: false }
  ]
});

function renderArchive() {
  if (!current.instance) current.instance = { hooks: [], cursor: 0 };
  current.instance.cursor = 0;
  return archive.render({ t, ctx });
}
current.instance = null;
tree = renderArchive();
await flush();
tree = renderArchive();
const govRows = rowsByClass(tree, "ngp-gov-row");
check("治理 + 回收站共渲染 3 行", govRows.length === 3, `rows=${govRows.length}`);
const govText = textNodes(tree).join(" ");
check("治理行 / 父会话 / 回收站行渲染去前缀短 id",
  govText.includes("#e6d7ee31") && govText.includes("#717497bf") && govText.includes("#plain-dd") && govText.includes("#cccc2222"),
  govText.slice(0, 200));
check("治理区域不含 #session- / #demo-717", !govText.includes("#session-") && !govText.includes("#demo-717"), govText.slice(0, 200));

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-short-id] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
