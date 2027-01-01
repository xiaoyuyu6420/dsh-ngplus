#!/usr/bin/env node
/**
 * 0.8.4 存档列表：搜索过滤 / 计数 / 无匹配空态 / 清空 / 过滤后单份操作 smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩 + fetch 桩，直接加载仓库真实 client.js，
 * 从 `plugins.bundle.config` 槽的 ArchivePanel 渲染回调真实驱动，覆盖：
 *   1) 无过滤：全部存档按原始顺序展示，不显示过滤计数；搜索框带 data 属性与 aria-label
 *   2) 大小写不敏感子串匹配：标题（label / title / name）与 id；中文关键词命中
 *   3) 过滤后计数「显示 shown / 共 total 份存档」，无匹配显示独立空态并提供清空按钮
 *   4) 清空搜索恢复全部；刷新列表后搜索词仍保留生效
 *   5) 过滤后对匹配项点校验 / 删除 / 找回，API 仍带正确存档 id（原始 archives 不被改动）
 *   6) 0 份存档时仍显示「暂无存档」空态，不渲染搜索框与无匹配空态
 *
 * 用法：
 *   node scripts/smoke-archive-search.mjs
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
  // useEffect 按依赖比较：依赖未变则不重跑，模拟真实 React 语义。
  useEffect(fn, deps) {
    const inst = current.instance;
    const i = inst.cursor += 1;
    const prev = inst.effects[i];
    const changed = !prev || !Array.isArray(deps) || deps.some((d, k) => !Object.is(d, prev[k]));
    inst.effects[i] = deps;
    if (!changed) return;
    if (typeof inst.effectCleanup[i] === "function") { try { inst.effectCleanup[i](); } catch {} }
    try {
      const cleanup = fn();
      inst.effectCleanup[i] = typeof cleanup === "function" ? cleanup : null;
    } catch {}
  },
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
  useEffect: hookState.useEffect,
  useLayoutEffect: hookState._noop,
  useRef: hookState.useRef,
  useCallback: hookState._noop,
  useMemo: hookState._noop,
  useContext: () => undefined,
  createContext: (v) => ({ _value: v }),
  memo: (fn) => fn,
  forwardRef: (fn) => fn,
};

// ---- 种子存档：覆盖 label / title / id 三种可匹配字段，顺序固定用于断言原序保持 ----
const seedArchives = [
  { id: "arc-alpha-001", label: "Alpha 写作提纲", createdAt: 1700000001000, sessions: 3, files: 12, bytes: 1234 },
  { id: "arc-beta-002", label: "Beta 周报草稿", createdAt: 1700000002000, sessions: 2, files: 8, bytes: 567 },
  { id: "arc-gamma-003", label: "Gamma 会话备份", createdAt: 1700000003000, sessions: 5, files: 20, bytes: 8901 },
  { id: "demo-delta-004", label: "Delta 配置备份", createdAt: 1700000004000, sessions: 1, files: 4, bytes: 222 },
  { id: "arc-epsilon-005", label: "Epsilon 技能备份", createdAt: 1700000005000, sessions: 4, files: 16, bytes: 3456 },
  { id: "arc-zeta-006", title: "Zeta 自动快照", label: "", createdAt: 1700000006000, sessions: 2, files: 6, bytes: 789 }
];

// ---- fetch 桩：按方法返回预置值，并记录 API 调用（方法 + payload）供单份操作断言 ----
const apiCalls = [];
const fetchHandlers = {
  capabilities: () => ({ coinstalled: { rewind: false } }),
  status: () => ({ archiveEnabled: true, archives: 6, archiveBytes: 100, checkpointSessions: 1, checkpointBytes: 1, dir: "/tmp/ngp-stub" }),
  archiveList: () => ({ archives: seedArchives, autoBackup: { enabled: false } }),
  governanceList: () => ({ supported: false, items: [] }),
  recycleList: () => ({ days: 30, items: [] }),
  archiveVerify: () => ({ ok: true, files: 5 }),
  archiveDetail: (p) => ({
    id: p.id, label: "", settings: [], skills: [],
    sessions: [{ workspace: "ws-1", sessionId: "sid-restore", bytes: 42, mtimeMs: 1700000000000 }]
  }),
  archiveDelete: () => ({ ok: true }),
  archiveRestoreSession: () => ({ restored: 1 })
};
async function fakeFetch(url, opts) {
  const method = String(url).split("/").pop();
  let payload = {};
  try { payload = JSON.parse(opts?.body ?? "{}"); } catch { /* 忽略 */ }
  apiCalls.push({ method, payload });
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
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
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
  conversation: { input: { for: () => ({ setDraft: () => {}, focus: () => {} }) } },
  get: (name) => (name === "conversation" ? ctx.conversation : undefined),
  effect: (fn) => { const r = fn(); return typeof r === "function" ? r : () => {}; },
  logger: { debug() {}, info() {}, warn() {}, error() {} }
};
plugin.apply(ctx);

const archiveSlot = registrations.find((r) => r.config?.name === "plugins.bundle.config");
if (!archiveSlot) throw new Error("未找到 plugins.bundle.config 槽注册回调");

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
function archiveRows(tree) {
  const out = [];
  walk(tree, (d) => {
    if (d.type !== "div") return;
    const tokens = String(d.props?.className ?? "").split(/\s+/);
    if (tokens.includes("ngp-arc") && !tokens.includes("ngp-arc--detail")) out.push(d);
  });
  return out;
}
function rowLabel(row) {
  let label = "";
  walk(row, (d) => { if (d.type === "span" && String(d.props?.className ?? "").includes("ngp-arc-label")) label = textNodes(d).join(""); });
  return label;
}
function rowButtons(row) {
  const out = [];
  walk(row, (d) => { if (d.type === "button") out.push(d); });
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

function render() {
  if (!current.instance) current.instance = { hooks: [], effects: [], effectCleanup: [], cursor: 0 };
  current.instance.cursor = 0;
  return archiveSlot.render({ t, ctx });
}
function resetInstance() { current.instance = null; apiCalls.length = 0; }
async function openPanel() {
  let tree = render();
  await flush();
  tree = render();
  return tree;
}

// ============ 1) 默认渲染：全部展示、原序、无过滤计数 ============
console.log("[smoke-archive-search] 默认渲染与原序");
resetInstance();
let tree = await openPanel();
let rows = archiveRows(tree);
check("默认渲染 6 份存档", rows.length === 6, `rows=${rows.length}`);

const labels = rows.map(rowLabel);
check("列表保持原始顺序",
  labels[0] === "Alpha 写作提纲" && labels[1] === "Beta 周报草稿" && labels[2] === "Gamma 会话备份"
  && labels[3] === "Delta 配置备份" && labels[4] === "Epsilon 技能备份" && labels[5] === "arc-zeta-006",
  JSON.stringify(labels));

const searchInput = allByAttr(tree, "data-dsh-ngplus-archive-search")[0];
check("搜索框已渲染，带 data 属性与 aria-label",
  !!searchInput && searchInput.props["data-dsh-ngplus-archive-search"] === "1" && searchInput.props["aria-label"] === "arcSearchPlaceholder",
  searchInput ? "attr ok" : "未找到搜索框");
check("无过滤时不显示计数提示", !textNodes(tree).some((c) => c.startsWith("arcSearchCount")), JSON.stringify(textNodes(tree).filter((c) => c.includes("arcSearch"))));
check("无过滤时不显示 arcEmpty", !textNodes(tree).includes("arcEmpty"), JSON.stringify(textNodes(tree)));

// ============ 2) 大小写不敏感匹配：标题 / id / title 字段 ============
console.log("[smoke-archive-search] 搜索过滤与大小写不敏感");
setInputValue(searchInput, "beta");
tree = render();
rows = archiveRows(tree);
check("小写 beta 命中 Beta 一条", rows.length === 1 && rowLabel(rows[0]) === "Beta 周报草稿", `rows=${rows.length} labels=${JSON.stringify(rows.map(rowLabel))}`);
let hint = textNodes(tree).find((c) => c.startsWith("arcSearchCount"));
check("过滤计数 shown=1 total=6", hint === `arcSearchCount|${JSON.stringify({ shown: 1, total: 6 })}`, hint ?? "无计数");

setInputValue(allByAttr(tree, "data-dsh-ngplus-archive-search")[0], "BETA");
tree = render();
rows = archiveRows(tree);
check("大写 BETA 同样命中（大小写不敏感）", rows.length === 1, `rows=${rows.length}`);

setInputValue(allByAttr(tree, "data-dsh-ngplus-archive-search")[0], "epsilon-005");
tree = render();
rows = archiveRows(tree);
check("按 id 子串命中 Epsilon（标题不含查询词）", rows.length === 1 && rowLabel(rows[0]) === "Epsilon 技能备份", JSON.stringify(rows.map(rowLabel)));

setInputValue(allByAttr(tree, "data-dsh-ngplus-archive-search")[0], "zeta");
tree = render();
rows = archiveRows(tree);
check("按 title 字段命中 Zeta（label 为空，回退显示 id）", rows.length === 1 && rowLabel(rows[0]) === "arc-zeta-006", JSON.stringify(rows.map(rowLabel)));

// ============ 3) 过滤后单份操作：校验 / 删除 / 找回仍带正确 id ============
console.log("[smoke-archive-search] 过滤后单份操作 id 正确");
setInputValue(allByAttr(tree, "data-dsh-ngplus-archive-search")[0], "gamma");
tree = render();
rows = archiveRows(tree);
check("gamma 过滤到 1 条", rows.length === 1 && rowLabel(rows[0]) === "Gamma 会话备份", `rows=${rows.length}`);
const gammaRow = rows[0];

const verifyBtn = rowButtons(gammaRow).find((b) => textNodes(b).includes("arcVerify"));
apiCalls.length = 0;
clickBtn(verifyBtn);
await flush();
tree = render();
const verifyCall = apiCalls.find((c) => c.method === "archiveVerify");
check("过滤后校验调用正确 id", verifyCall !== undefined && verifyCall.payload.id === "arc-gamma-003", JSON.stringify(verifyCall));

const delBtn = rowButtons(gammaRow).find((b) => textNodes(b).includes("arcDelete"));
clickBtn(delBtn);
tree = render();
const delBtnConfirm = rowButtons(archiveRows(tree)[0]).find((b) => textNodes(b).includes("arcConfirmDelete"));
apiCalls.length = 0;
clickBtn(delBtnConfirm);
await flush();
tree = render();
const delCall = apiCalls.find((c) => c.method === "archiveDelete");
check("过滤后删除调用正确 id", delCall !== undefined && delCall.payload.id === "arc-gamma-003", JSON.stringify(delCall));

const detailBtn = rowButtons(archiveRows(tree)[0]).find((b) => textNodes(b).includes("arcSessionsBtn"));
apiCalls.length = 0;
clickBtn(detailBtn);
await flush();
tree = render();
const detailCall = apiCalls.find((c) => c.method === "archiveDetail");
check("过滤后详情调用正确 id", detailCall !== undefined && detailCall.payload.id === "arc-gamma-003", JSON.stringify(detailCall));

const restoreBtn = buttonsByText(tree, "arcRestore")[0];
clickBtn(restoreBtn);
tree = render();
const restoreBtnConfirm = buttonsByText(tree, "arcConfirmRestore")[0];
apiCalls.length = 0;
clickBtn(restoreBtnConfirm);
await flush();
tree = render();
const restoreCall = apiCalls.find((c) => c.method === "archiveRestoreSession");
check("过滤后找回调用正确 id 与会话 id",
  restoreCall !== undefined && restoreCall.payload.id === "arc-gamma-003" && restoreCall.payload.sessionId === "sid-restore",
  JSON.stringify(restoreCall));

// ============ 4) 无匹配：独立空态 + 清空按钮，不混入 arcEmpty ============
console.log("[smoke-archive-search] 无匹配空态与清空");
setInputValue(allByAttr(tree, "data-dsh-ngplus-archive-search")[0], "不存在的xyz");
tree = render();
rows = archiveRows(tree);
check("无匹配过滤到 0 条", rows.length === 0, `rows=${rows.length}`);
check("显示 arcSearchEmpty 无匹配空态", textNodes(tree).includes("arcSearchEmpty"), JSON.stringify(textNodes(tree)));
check("不显示 arcEmpty（与暂无存档区分）", !textNodes(tree).includes("arcEmpty"), JSON.stringify(textNodes(tree)));
const clearBtns = buttonsByText(tree, "arcSearchClear");
check("无匹配时仅空态内提供一个清空搜索按钮", clearBtns.length === 1, `clear=${clearBtns.length}`);
hint = textNodes(tree).find((c) => c.startsWith("arcSearchCount"));
check("无匹配计数 shown=0 total=6", hint === `arcSearchCount|${JSON.stringify({ shown: 0, total: 6 })}`, hint ?? "无计数");

clickBtn(clearBtns[0]);
tree = render();
rows = archiveRows(tree);
check("清空搜索恢复全部 6 条", rows.length === 6, `rows=${rows.length}`);
check("清空后计数提示消失", !textNodes(tree).some((c) => c.startsWith("arcSearchCount")));

// ============ 5) 过滤结果保持原顺序；刷新后搜索词仍生效 ============
console.log("[smoke-archive-search] 过滤顺序与刷新保留搜索词");
setInputValue(allByAttr(tree, "data-dsh-ngplus-archive-search")[0], "备份");
tree = render();
rows = archiveRows(tree);
const filteredLabels = rows.map(rowLabel);
check("多结果过滤保持原始顺序（Gamma→Delta→Epsilon）",
  filteredLabels.join("|") === "Gamma 会话备份|Delta 配置备份|Epsilon 技能备份",
  JSON.stringify(filteredLabels));

const refreshBtn = buttonsByText(tree, "arcRefresh")[0];
clickBtn(refreshBtn);
await flush();
tree = render();
rows = archiveRows(tree);
check("刷新列表后搜索词仍生效（仍显示 3 条）", rows.length === 3, `rows=${rows.length}`);

// ============ 6) 0 份存档：arcEmpty 空态，无搜索框 / 无匹配空态 ============
console.log("[smoke-archive-search] 空存档列表");
resetInstance();
fetchHandlers.archiveList = () => ({ archives: [], autoBackup: { enabled: false } });
tree = await openPanel();
check("0 份存档显示 arcEmpty", textNodes(tree).includes("arcEmpty"), JSON.stringify(textNodes(tree)));
check("空列表不渲染搜索框", !allByAttr(tree, "data-dsh-ngplus-archive-search")[0]);
check("空列表不显示 arcSearchEmpty", !textNodes(tree).includes("arcSearchEmpty"));

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-archive-search] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
