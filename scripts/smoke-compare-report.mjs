#!/usr/bin/env node
/**
 * 0.7.5 对比页「导出对比报告」smoke（零依赖，Node 内置 vm + 最小 React hook 桩 + DOM/存储桩）。
 *
 * 直接加载仓库真实 client.js：
 *   A. 纯函数 plugin.buildCompareReport：完整报告形状、identical、单侧失败 partial-failed、
 *      无 token 上报 / missing 口径、单段 4000 字截断、每侧 20000 字截断、文件名。
 *   B. 视图驱动：盲选未揭晓时导出按钮禁用且提示先揭晓；揭晓后可打开面板；
 *      textarea 内容与纯函数产物一致；复制按钮走 copyText 并提示 copyDone；下载 .md 文件名正确；
 *      partial-failed 场景失败侧读数与内容标注。
 *
 * 用法：
 *   node scripts/smoke-compare-report.mjs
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

// ---- 报告文案键（纯函数 strings 入参；视图桩里 t 原样返回键名，这里同样用键名占位） ----
const SKEYS = [
  "title", "metaTime", "metaLeft", "metaRight", "metaRelation",
  "relationLeftParent", "relationRightParent", "relationUnknown", "relationAtSeq",
  "metaIdentical", "metaShared", "metaDiverge", "sectionReadings", "sectionTurns",
  "colTurns", "colDuration", "colInput", "colOutput", "colFiles",
  "noUsage", "noTokensUnit", "sideLeft", "sideRight", "ask", "answer", "empty",
  "truncated", "turnNo", "sideFailed", "noContent", "yes", "no",
  // 0.8.6：逐轮元信息三段（复用 Timeline 文案键）
  "turnDuration", "turnTokens", "turnFiles"
];
const plainStrings = Object.fromEntries(SKEYS.map((k) => [k, k]));
plainStrings.relationAtSeq = "fork {n}";
plainStrings.turnNo = "turn {n}";
plainStrings.turnDuration = "耗时 {v}";
plainStrings.turnTokens = "入 {input} · 出 {output}";
plainStrings.turnFiles = "改动 {n} 个文件";

// ---- 最小 React hook 桩 ----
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

// ---- 下载 / 剪贴板捕获 ----
const downloads = [];
const clipboard = [];
const anchors = [];
const URLStub = {
  createObjectURL: (blob) => { downloads.push({ blob }); return "blob:stub-url"; },
  revokeObjectURL: () => {}
};
// 桩里把纯函数占位键映射回 UI 实际 T() 键，便于逐行对照 textarea 产物
const expectedStrings = {
  title: "cmpReportTitle", metaTime: "cmpReportMetaTime", metaLeft: "cmpReportMetaLeft", metaRight: "cmpReportMetaRight",
  metaRelation: "cmpReportMetaRelation", relationLeftParent: "cmpReportRelationLeftParent", relationRightParent: "cmpReportRelationRightParent",
  relationUnknown: "cmpReportRelationUnknown", relationAtSeq: "cmpReportRelationAtSeq", metaIdentical: "cmpReportMetaIdentical",
  metaShared: "cmpReportMetaShared", metaDiverge: "cmpReportMetaDiverge", sectionReadings: "cmpReportSectionReadings",
  sectionTurns: "cmpReportSectionTurns", colTurns: "cmpReportColTurns", colDuration: "cmpReportColDuration",
  colInput: "cmpReportColInput", colOutput: "cmpReportColOutput", colFiles: "cmpReportColFiles",
  noUsage: "cmpReportNoUsage", noTokensUnit: "cmpReportNoTokensUnit", sideLeft: "cmpReportSideLeft", sideRight: "cmpReportSideRight",
  ask: "cmpReportAsk", answer: "cmpReportAnswer", empty: "cmpReportEmpty", truncated: "cmpReportTruncated",
  turnNo: "cmpReportTurnNo", sideFailed: "cmpReportSideFailed", noContent: "cmpReportNoContent", yes: "cmpReportYes", no: "cmpReportNo",
  turnDuration: "timelineDuration", turnTokens: "timelineTokens", turnFiles: "timelineChanged"
};

function lineageTree() {
  return {
    nodes: [
      { id: "sess-aaaa1111", atSeq: 1, summary: "分支 A", parentId: null, isCurrent: false, exists: true },
      { id: "sess-bbbb2222", atSeq: 1, summary: "分支 B", parentId: null, isCurrent: false, exists: true }
    ]
  };
}
function compareValue() {
  return {
    identical: false,
    sharedTurns: 1,
    divergenceTurn: 2,
    relation: { kind: "left-parent", atSeq: 1 },
    left: { sessionId: "sess-aaaa1111", turns: [
      { turn: 1, prompt: "q1", reply: "r1" },
      { turn: 2, prompt: "q2L", reply: "r2L" },
      { turn: 3, prompt: "q3L", reply: "" }
    ] },
    right: { sessionId: "sess-bbbb2222", turns: [
      { turn: 1, prompt: "q1", reply: "r1" },
      { turn: 2, prompt: "q2R", reply: "r2R" }
    ] }
  };
}
function timelineValue(empty) {
  if (empty) return { turns: [] };
  return { turns: [{
    turn: 1, durationMs: 120, changedFiles: { total: 1, added: [], modified: [], deleted: [] },
    usageReported: true, tokens: { input: 10, output: 20, cacheRead: 0, reasoning: 0 }
  }] };
}

let scenario = "ok";
async function fakeFetch(url, opts) {
  const method = String(url).split("/").pop();
  let payload = {};
  try { payload = JSON.parse(opts?.body ?? "{}"); } catch { /* 忽略 */ }
  let value = null;
  if (method === "lineageTree") value = lineageTree();
  else if (method === "compareSessions") value = compareValue();
  else if (method === "timeline") {
    if (scenario === "partial" && payload.sessionId === "sess-aaaa1111") throw new Error("timeline boom");
    value = timelineValue(false);
  }
  return { ok: true, status: 200, json: async () => ({ ok: true, value }) };
}

const sandbox = {
  window: {
    innerWidth: 1200, innerHeight: 800,
    addEventListener() {}, removeEventListener() {},
    __ModuleLoader__: { load: (entry) => { sandbox.__entry = entry; } }
  },
  document: {
    createElement: () => {
      const el = {
        style: {}, download: "", href: "", textContent: "",
        appendChild() {}, removeChild() {}, remove() {}, setAttribute() {},
        addEventListener() {}, removeEventListener() {}, select() {},
        click() { anchors.push({ download: el.download }); }
      };
      return el;
    },
    body: { appendChild() {}, removeChild() {} },
    head: { appendChild() {}, removeChild() {} },
    addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => []
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: { clipboard: { writeText: async (text) => { clipboard.push(text); return true; } } },
  console,
  fetch: fakeFetch,
  setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
  URL: URLStub, URLSearchParams, Blob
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

check("plugin 暴露纯函数 buildCompareReport", typeof plugin.buildCompareReport === "function");
{
  const pre = plugin.buildCompareReport({
    compare: { left: { sessionId: "session-e6d7ee31-b846-4ba3-b070-f9616ec25ecf", turns: [] }, right: { sessionId: "demo-717497bf-664b-40de-860d-479b811ad7f8", turns: [] }, sharedTurns: 0, divergenceTurn: null, identical: true, relation: null },
    readLeft: null, readRight: null, nowISO: "t", strings: plainStrings
  });
  check("0.7.5 走查回归：session-/demo- 前缀不导致两侧短 id 撞成 session-", pre.markdown.includes("#e6d7ee31") && pre.markdown.includes("#717497bf") && !pre.markdown.includes("#session-"), pre.markdown.slice(0, 160));
  check("0.7.5 走查回归：下载文件名带去前缀短 id", pre.fileName === "ngplus-compare-e6d7ee31-717497bf.md", pre.fileName);
}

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
  effect: (fn) => { const r = fn(); return typeof r === "function" ? r : () => {}; },
  logger: { debug() {}, info() {}, warn() {}, error() {} }
};
plugin.apply(ctx);

// ============ A. 纯函数 buildCompareReport ============
console.log("[smoke-compare-report] A. 纯函数报告形状与口径");

const readLeftFull = { byTurn: new Map(), duration: 300, input: 100, output: 200, files: 2, anyUsage: true, count: 3, missing: 1 };
const readRightFull = { byTurn: new Map(), duration: 120, input: 50, output: 60, files: 1, anyUsage: true, count: 2, missing: 0 };

const full = plugin.buildCompareReport({
  compare: compareValue(), readLeft: readLeftFull, readRight: readRightFull,
  nowISO: "2027-01-01T08:00:00.000Z", strings: plainStrings
});
const lines = full.markdown.split("\n");
check("报告标题为 # title", lines[0] === "# title", lines[0]);
check("元信息：生成时间固定 ISO", lines.includes("- metaTime: 2027-01-01T08:00:00.000Z"), lines.slice(1, 8).join(" | "));
check("元信息：左右会话短 id", lines.includes("- metaLeft: #sess-aaa") && lines.includes("- metaRight: #sess-bbb"), lines.slice(1, 8).join(" | "));
check("元信息：关系（左是右的父会话，分叉于第 1 轮）",
  lines.includes("- metaRelation: relationLeftParent（fork 1）"), lines.find((l) => l.startsWith("- metaRelation:")));
check("元信息：逐字相同为否 / 共同轮数 1 / 分叉轮 #2",
  lines.includes("- metaIdentical: no") && lines.includes("- metaShared: 1") && lines.includes("- metaDiverge: #2"),
  lines.filter((l) => l.startsWith("- meta")).join(" | "));
check("读数表：左侧 3 轮 / 300ms / 入 100 / 出 200 / 改动 2",
  full.markdown.includes("| 3 | 300 | 100 | 200 | 2 |"), "");
check("读数表：右侧 2 轮 / 120ms / 入 50 / 出 60 / 改动 1",
  full.markdown.includes("| 2 | 120 | 50 | 60 | 1 |"), "");
check("左侧 missing=1 写明 1 轮未上报 token（不把已上报合计当总量）",
  full.markdown.includes("> 1 noTokensUnit"), "");
check("分叉后逐轮：共同第 1 轮不列入内容", !full.markdown.includes("**ask：**\nq1"), "");
check("分叉后逐轮：左侧第 2、3 轮与右侧第 2 轮在列",
  full.markdown.includes("### turn 2") && full.markdown.includes("### turn 3") && full.markdown.includes("q2L") && full.markdown.includes("q2R") && full.markdown.includes("q3L"), "");
check("空回答写 empty（（空））", full.markdown.includes("**answer：**\nempty"), "");
check("文件名 ngplus-compare-<短id>-<短id>.md",
  /^ngplus-compare-[A-Za-z0-9-]{1,8}-[A-Za-z0-9-]{1,8}\.md$/.test(full.fileName), full.fileName);
check("文件名取左右前 8 字符", full.fileName === "ngplus-compare-sess-aaa-sess-bbb.md", full.fileName);

// ---- 0.8.6：逐轮元信息（耗时 / 入出 token / 改动文件，按轮次号匹配 timeline 行） ----
const readLeftMeta = {
  byTurn: new Map([
    [2, { turn: 2, durationMs: 146, usageReported: true, tokens: { input: 20, output: 10 }, changedFiles: { total: 1 } }],
    [3, { turn: 3, durationMs: 3200, usageReported: false, tokens: null, changedFiles: { total: 0 } }]
  ]),
  duration: 3346, input: 20, output: 10, files: 1, anyUsage: true, count: 3, missing: 1
};
const readRightMeta = {
  byTurn: new Map([
    [2, { turn: 2, durationMs: null, usageReported: true, tokens: { input: 5000, output: 300 }, changedFiles: { total: 2 } }]
  ]),
  duration: 0, input: 5000, output: 300, files: 2, anyUsage: true, count: 2, missing: 0
};
const metaReport = plugin.buildCompareReport({
  compare: compareValue(), readLeft: readLeftMeta, readRight: readRightMeta,
  nowISO: "t", strings: plainStrings
});
check("元信息：无 timeline 数据的旧报告不输出元信息行",
  !full.markdown.includes("_耗时") && !full.markdown.includes("_入 "), "");
check("元信息：左侧第 2 轮三段齐全（耗时 / 入出 token / 改动文件）",
  metaReport.markdown.includes("_耗时 146 ms · 入 20 · 出 10 · 改动 1 个文件_"), "");
check("元信息：元信息行位于轮次标题与「问」之间",
  (() => {
    const md = metaReport.markdown;
    const head = md.indexOf("### turn 2");
    const meta = md.indexOf("_耗时 146 ms");
    const ask = md.indexOf("**ask：**", head);
    return head >= 0 && meta > head && ask > meta;
  })(), "");
check("元信息：未上报 token / 无改动文件时仅保留耗时段",
  metaReport.markdown.includes("_耗时 3.2 s_") && !metaReport.markdown.includes("_耗时 3.2 s_ · 入"), "");
check("元信息：耗时缺失时省略耗时段，token 千分位",
  metaReport.markdown.includes("_入 5,000 · 出 300 · 改动 2 个文件_"), "");

// ---- identical 场景 ----
const identicalCompare = {
  identical: true, sharedTurns: 2, divergenceTurn: null, relation: null,
  left: { sessionId: "sess-aaaa1111", turns: [{ turn: 1, prompt: "q1", reply: "r1" }, { turn: 2, prompt: "q2", reply: "r2" }] },
  right: { sessionId: "sess-bbbb2222", turns: [{ turn: 1, prompt: "q1", reply: "r1" }, { turn: 2, prompt: "q2", reply: "r2" }] }
};
const identical = plugin.buildCompareReport({ compare: identicalCompare, readLeft: readLeftFull, readRight: readRightFull, nowISO: "t", strings: plainStrings });
check("identical：逐字相同为是", identical.markdown.includes("- metaIdentical: yes"), "");
check("identical：两侧内容节均为 noContent",
  identical.markdown.includes("noContent") && identical.markdown.match(/noContent/g).length === 2, "");
check("identical：读数表仍保留", identical.markdown.includes("| 3 | 300 | 100 | 200 | 2 |"), "");

// ---- partial-failed：缺一侧读数 ----
const partial = plugin.buildCompareReport({
  compare: compareValue(), readLeft: null, readRight: readRightFull, nowISO: "t", strings: plainStrings
});
check("partial-failed：失败侧读数标注 sideFailed", partial.markdown.includes("sideFailed"), "");
check("partial-failed：成功侧读数正常", partial.markdown.includes("| 2 | 120 | 50 | 60 | 1 |"), "");
check("partial-failed：失败侧分叉后内容仍来自 compare 结果保留", partial.markdown.includes("q2L") && partial.markdown.includes("q3L"), "");

// ---- 无 token 上报 / missing 口径 ----
const noUsageRead = { byTurn: new Map(), duration: 90, input: 0, output: 0, files: 0, anyUsage: false, count: 3, missing: 0 };
const partialUsageRead = { byTurn: new Map(), duration: 90, input: 10, output: 20, files: 1, anyUsage: true, count: 3, missing: 2 };
const usage = plugin.buildCompareReport({ compare: compareValue(), readLeft: noUsageRead, readRight: partialUsageRead, nowISO: "t", strings: plainStrings });
check("全无上报：入/出 token 记 —，注明 noUsage", usage.markdown.includes("| 3 | 90 | — | — | 0 |") && usage.markdown.includes("> noUsage"), "");
check("部分缺失：注明 2 轮未上报 token", usage.markdown.includes("> 2 noTokensUnit"), "");

// ---- 截断口径 ----
const longReply = "字".repeat(4010);
const seg = plugin.buildCompareReport({
  compare: { identical: false, sharedTurns: 0, divergenceTurn: 1, relation: null,
    left: { sessionId: "sess-aaaa1111", turns: [{ turn: 1, prompt: "p", reply: longReply }] },
    right: { sessionId: "sess-bbbb2222", turns: [{ turn: 1, prompt: "p", reply: "r" }] } },
  readLeft: noUsageRead, readRight: noUsageRead, nowISO: "t", strings: plainStrings
});
const segReplyLine = seg.markdown.split("\n").find((l) => l.startsWith("字"));
check("单段回答超 4000 字截断并加省略号", segReplyLine && segReplyLine.length === 4001 && segReplyLine.endsWith("…"), `len=${segReplyLine?.length}`);

const manyTurns = Array.from({ length: 6 }, (_, i) => ({ turn: i + 1, prompt: `p${i}`, reply: "长".repeat(4000) }));
const cap = plugin.buildCompareReport({
  compare: { identical: false, sharedTurns: 0, divergenceTurn: 1, relation: null,
    left: { sessionId: "sess-aaaa1111", turns: manyTurns },
    right: { sessionId: "sess-bbbb2222", turns: [] } },
  readLeft: noUsageRead, readRight: noUsageRead, nowISO: "t", strings: plainStrings
});
const leftBlock = cap.markdown.split("## sectionTurns")[1].split("### sideRight")[0];
check("每侧文本总长超 20000 截断并加 truncated 说明",
  leftBlock.length <= 20_000 + 40 && cap.markdown.includes("truncated"), `len=${leftBlock.length}`);

// ============ B. 视图驱动 ============
console.log("[smoke-compare-report] B. 视图：盲选门禁 / 面板 / 复制 / 下载");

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
const t = (key, params) => `${key}${params === undefined ? "" : `|${JSON.stringify(params)}`}`;
function render() {
  if (!current.instance) current.instance = { hooks: [], cursor: 0 };
  current.instance.cursor = 0;
  return lineage.render({ sessionId: "sess-0", t, ctx });
}
function resetInstance() { current.instance = null; downloads.length = 0; clipboard.length = 0; anchors.length = 0; }

const lineage = registrations.find((r) => r.config?.name === "conversation.session.header.actions");
if (!lineage) throw new Error("未找到 lineage 槽注册回调");

async function driveToCompare() {
  let tree = render();
  clickBtn(allByAttr(tree, "data-dsh-ngplus-lineage-trigger")[0]);
  await flush();
  tree = render();
  await flush();
  const pick = allByAttr(tree, "data-dsh-ngplus-compare-pick")[0];
  if (pick) clickBtn(pick);
  await flush();
  tree = render();
  const nodes = allByAttr(tree, "data-dsh-ngplus-lineage-node");
  clickBtn(nodes[0]);
  clickBtn(nodes[1]);
  await flush();
  tree = render();
  clickBtn(allByAttr(tree, "data-dsh-ngplus-compare-start")[0]);
  await flush();
  return render();
}

// B1. ok 场景：盲选未揭晓 → 导出按钮禁用 + 锁定提示
scenario = "ok";
resetInstance();
let tree = await driveToCompare();
let exportBtn = allByAttr(tree, "data-dsh-ngplus-compare-report").find((d) => d.props["data-dsh-ngplus-compare-report"] === "export");
check("ok 场景显示导出对比报告按钮", !!exportBtn);
check("盲选未揭晓时按钮禁用", exportBtn?.props.disabled === true, `disabled=${exportBtn?.props.disabled}`);
check("禁用按钮 title 提示先揭晓", exportBtn?.props.title === "cmpReportBlindLock", String(exportBtn?.props.title));

// B2. 揭晓后按钮可用
clickBtn(allByAttr(tree, "data-dsh-ngplus-compare-reveal")[0]);
await flush();
tree = render();
exportBtn = allByAttr(tree, "data-dsh-ngplus-compare-report").find((d) => d.props["data-dsh-ngplus-compare-report"] === "export");
check("揭晓后按钮可用", exportBtn?.props.disabled === false, `disabled=${exportBtn?.props.disabled}`);

// B3. 打开报告面板
clickBtn(exportBtn);
await flush();
tree = render();
const reportArea = allByAttr(tree, "data-dsh-ngplus-compare-report").find((d) => d.props["data-dsh-ngplus-compare-report"] === "text");
check("面板内只读 textarea 展示报告", !!reportArea && reportArea.props.readOnly === true);
const reportText = reportArea?.props.value ?? "";
check("报告文本含标题与两侧短 id", reportText.includes("# cmpReportTitle") && reportText.includes("#sess-aaa") && reportText.includes("#sess-bbb"), "");

// 纯函数产物对照（桩 t 原样返回键名，strings 用键名占位）
const expectedReadLeft = { byTurn: new Map(), duration: 120, input: 10, output: 20, files: 1, anyUsage: true, count: 1, missing: 0 };
const expected = plugin.buildCompareReport({ compare: compareValue(), readLeft: expectedReadLeft, readRight: expectedReadLeft, nowISO: "x", strings: expectedStrings });
const stripTime = (md) => md.replace(/^- (cmpReportMetaTime|metaTime): .*$/m, "- cmpReportMetaTime: t");
const reportBody = stripTime(reportText);
const expectedBody = stripTime(expected.markdown);
check("textarea 内容与纯函数产物一致（忽略时间戳）", reportBody === expectedBody, "");

// B4. 复制按钮
const copyBtn = allByAttr(tree, "data-dsh-ngplus-compare-report").find((d) => d.props["data-dsh-ngplus-compare-report"] === "copy");
check("面板内有复制按钮", !!copyBtn);
clickBtn(copyBtn);
await flush();
tree = render();
check("复制走 copyText，剪贴板文本等于报告", clipboard.length === 1 && clipboard[0] === reportText, `clipboard=${clipboard.length}`);
check("复制成功提示 copyDone", textNodes(tree).includes("copyDone"));

// B5. 下载 .md
const downloadBtn = allByAttr(tree, "data-dsh-ngplus-compare-report").find((d) => d.props["data-dsh-ngplus-compare-report"] === "download");
check("面板内有下载 .md 按钮", !!downloadBtn);
clickBtn(downloadBtn);
await flush();
check("下载生成 Blob 对象", downloads.length === 1 && downloads[0].blob instanceof sandbox.Blob, `downloads=${downloads.length}`);
check("下载文件名 ngplus-compare-<短id>-<短id>.md", anchors[0]?.download === expected.fileName, anchors[0]?.download);

// B6. 重新遮住时面板关闭
clickBtn(allByAttr(tree, "data-dsh-ngplus-compare-reveal")[0]);
await flush();
tree = render();
const panelAfterHide = allByAttr(tree, "data-dsh-ngplus-compare-report").find((d) => d.props["data-dsh-ngplus-compare-report"] === "panel");
check("重新遮住后报告面板关闭", !panelAfterHide);

// B7. partial-failed：按钮可见、揭晓后可用，失败侧标注
scenario = "partial";
resetInstance();
tree = await driveToCompare();
exportBtn = allByAttr(tree, "data-dsh-ngplus-compare-report").find((d) => d.props["data-dsh-ngplus-compare-report"] === "export");
check("partial-failed 场景显示导出按钮", !!exportBtn);
clickBtn(allByAttr(tree, "data-dsh-ngplus-compare-reveal")[0]);
await flush();
tree = render();
exportBtn = allByAttr(tree, "data-dsh-ngplus-compare-report").find((d) => d.props["data-dsh-ngplus-compare-report"] === "export");
check("partial-failed 揭晓后按钮可用", exportBtn?.props.disabled === false);
clickBtn(exportBtn);
await flush();
tree = render();
const partialArea = allByAttr(tree, "data-dsh-ngplus-compare-report").find((d) => d.props["data-dsh-ngplus-compare-report"] === "text");
check("partial-failed 报告失败侧读数标注", (partialArea?.props.value ?? "").includes("cmpReportSideFailed"));

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-compare-report] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
