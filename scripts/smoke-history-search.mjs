#!/usr/bin/env node
/**
 * 0.7.8 输入历史：搜索过滤 / 计数 / 空态 / 点击填入 / 导出 JSON smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩 + fetch 桩，直接加载仓库真实 client.js，
 * 从 conversation.input.left 槽的 QuickMenu 渲染回调真实驱动到「输入历史」视图，覆盖：
 *   1) 大小写不敏感过滤（中文 / 英文混写），清空搜索框恢复全部
 *   2) 计数提示「共 N 条 · 当前显示 M 条」；无匹配时显示独立空态，与「暂无历史」区分
 *   3) 顺序保持最新在前（items.reverse 展示）；点行填入当前输入框，行为不变
 *   4) loading / error 状态沿用既有空态；空历史显示「暂无历史」
 *   5) 导出历史：只读 textarea 展示 JSON 字符串数组，最多 200 条；复制走 copyText，
 *      成功提示 copyDone；取消返回列表
 *
 * 用法：
 *   node scripts/smoke-history-search.mjs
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

// ---- fetch 桩：inputHistory 可切换 ok / error / pending 三种返回 ----
const historyStub = { value: [], mode: "ok" };
async function fakeFetch(url) {
  const method = String(url).split("/").pop();
  if (method === "capabilities") {
    return { ok: true, status: 200, json: async () => ({ ok: true, value: { coinstalled: { rewind: false } } }) };
  }
  if (method === "inputHistory") {
    if (historyStub.mode === "error") throw new Error("stub: history unavailable");
    if (historyStub.mode === "pending") return new Promise(() => {});
    return { ok: true, status: 200, json: async () => ({ ok: true, value: { items: historyStub.value } }) };
  }
  throw new Error(`sandbox: 接口不可用 ${method}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function flush() { for (let i = 0; i < 12; i += 1) await sleep(0); }

const sandbox = {
  window: {
    innerWidth: 1200, innerHeight: 800,
    addEventListener() {}, removeEventListener() {},
    __ModuleLoader__: { load: (entry) => { sandbox.__entry = entry; } }
  },
  document: {
    createElement: () => ({ style: {}, appendChild() {}, remove() {}, setAttribute() {}, addEventListener() {}, removeEventListener() {}, textContent: "", select() {} }),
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

const quick = registrations.find((r) => r.config?.name === "conversation.input.left");
if (!quick) throw new Error("未找到 conversation.input.left 槽注册回调");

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
  return quick.render({ sessionId: "smoke-session", t, ctx });
}
function resetInstance() { current.instance = null; draftSets.length = 0; }

// 历史行：ngp-row 按钮，标签正文属于当前种子条目
function historyRows(tree) {
  const out = [];
  walk(tree, (d) => {
    if (d.type !== "button" || !String(d.props?.className).includes("ngp-row")) return;
    const label = textNodes(d).join("");
    if (historyStub.value.includes(label)) out.push(d);
  });
  return out;
}
function countHint(tree) {
  return textNodes(tree).find((c) => c.startsWith("historyCountHint"));
}

async function openHistory() {
  let tree = render();
  await flush();
  tree = render();
  let trigger = null;
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-trigger")) trigger = d; });
  if (!trigger) throw new Error("未找到快捷菜单触发按钮");
  clickBtn(trigger);
  await flush();
  tree = render();
  clickBtn(buttonsByText(tree, "history")[0]);
  for (let i = 0; i < 20; i += 1) { await sleep(0); tree = render(); const hint = textNodes(tree).find((c) => c === "historyLoading"); if (!hint) break; }
  return tree;
}

// ============ 1) 默认渲染：顺序、计数提示 ============
console.log("[smoke-history-search] 默认渲染与计数");
resetInstance();
historyStub.mode = "ok";
historyStub.value = ["第一条：写作提纲", "第二条：Rewrite paragraph", "第三条：周末去哪"];
let tree = await openHistory();

let rows = historyRows(tree);
check("三条历史全部渲染", rows.length === 3, `rows=${rows.length}`);
check("顺序为最新在前（反序展示）",
  textNodes(rows[0]).join("") === "第三条：周末去哪" && textNodes(rows[2]).join("") === "第一条：写作提纲",
  JSON.stringify(rows.map((r) => textNodes(r).join(""))));
let hint = countHint(tree);
check("计数提示 共 3 条 · 当前显示 3 条",
  hint === `historyCountHint|${JSON.stringify({ count: 3, shown: 3 })}`,
  hint ?? "无提示");

// ============ 2) 搜索过滤：大小写不敏感、清空恢复 ============
console.log("[smoke-history-search] 搜索过滤与清空恢复");
const searchInput = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "historySearchPlaceholder");
check("搜索框已渲染", !!searchInput);

setInputValue(searchInput, "rewrite");
tree = render();
rows = historyRows(tree);
check("搜索 rewrite 命中 1 条", rows.length === 1, `rows=${rows.length}`);
hint = countHint(tree);
check("计数提示 shown=1", hint === `historyCountHint|${JSON.stringify({ count: 3, shown: 1 })}`, hint ?? "无提示");

setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "historySearchPlaceholder"), "REWRITE");
tree = render();
rows = historyRows(tree);
check("大写 REWRITE 同样命中（大小写不敏感）", rows.length === 1, `rows=${rows.length}`);

setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "historySearchPlaceholder"), "提纲");
tree = render();
rows = historyRows(tree);
check("中文关键词命中 1 条", rows.length === 1, `rows=${rows.length}`);

// 无匹配：独立空态，计数 shown=0
setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "historySearchPlaceholder"), "不存在的xyz");
tree = render();
rows = historyRows(tree);
check("无匹配过滤到 0 条", rows.length === 0, `rows=${rows.length}`);
check("无匹配空态 historyNoMatch 与暂无历史区分",
  textNodes(tree).includes("historyNoMatch") && !textNodes(tree).includes("historyEmpty"),
  JSON.stringify(textNodes(tree)));
hint = countHint(tree);
check("计数提示 shown=0", hint === `historyCountHint|${JSON.stringify({ count: 3, shown: 0 })}`, hint ?? "无提示");

// 清空恢复全部
setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "historySearchPlaceholder"), "");
tree = render();
rows = historyRows(tree);
check("清空搜索恢复 3 条", rows.length === 3, `rows=${rows.length}`);
hint = countHint(tree);
check("计数提示恢复 shown=3", hint === `historyCountHint|${JSON.stringify({ count: 3, shown: 3 })}`, hint ?? "无提示");

// ============ 3) 点行填入当前输入框 ============
console.log("[smoke-history-search] 点击填入回归");
clickBtn(rows[0]);
await flush();
tree = render();
check("点行填入当前输入框", draftSets.length === 1, JSON.stringify(draftSets));
check("填入正文为命中行内容", draftSets[0] === "第三条：周末去哪", JSON.stringify(draftSets));

// ============ 4) 空历史 / loading / error 状态不变 ============
console.log("[smoke-history-search] 空态与加载 / 失败状态");
resetInstance();
historyStub.value = [];
tree = await openHistory();
check("空历史显示 historyEmpty", textNodes(tree).includes("historyEmpty"), JSON.stringify(textNodes(tree)));

resetInstance();
historyStub.mode = "pending";
tree = await openHistory();
check("加载中显示 historyLoading", textNodes(tree).includes("historyLoading"), JSON.stringify(textNodes(tree)));

resetInstance();
historyStub.mode = "error";
tree = await openHistory();
check("读取失败显示 historyUnavailable", textNodes(tree).includes("historyUnavailable"), JSON.stringify(textNodes(tree)));

// ============ 5) 导出历史：JSON 字符串数组 + 复制 + 取消 ============
console.log("[smoke-history-search] 导出历史 JSON 形状与复制");
resetInstance();
historyStub.mode = "ok";
historyStub.value = ["甲：第一条", "乙：第二条", "丙：第三条"];
tree = await openHistory();

clickBtn(buttonsByText(tree, "historyExport")[0]);
tree = render();
const exportArea = allByAttr(tree, "readOnly").find((d) => d.props.readOnly === true);
check("导出 textarea 已渲染（只读）", !!exportArea);
const exported = JSON.parse(exportArea.props.value);
check("导出为字符串数组", Array.isArray(exported) && exported.every((e) => typeof e === "string"), JSON.stringify(exported));
check("导出 3 条且顺序最新在前",
  exported.length === 3 && exported[0] === "丙：第三条" && exported[2] === "甲：第一条",
  JSON.stringify(exported));

// 复制按钮：走 copyText，成功提示 copyDone
clickBtn(buttonsByText(tree, "phraseCopy")[0]);
await flush();
tree = render();
check("复制成功提示 copyDone", textNodes(tree).includes("copyDone"), JSON.stringify(textNodes(tree).filter((c) => c.includes("copy"))));

// 取消返回列表
clickBtn(buttonsByText(tree, "cancel")[0]);
tree = render();
check("取消后返回历史列表", !!allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "historySearchPlaceholder"));

// 200 条上限：种子 205 条，导出截断到 200
resetInstance();
historyStub.value = Array.from({ length: 205 }, (_, i) => `历史条目 ${i + 1}`);
tree = await openHistory();
clickBtn(buttonsByText(tree, "historyExport")[0]);
tree = render();
const capped = JSON.parse(allByAttr(tree, "readOnly").find((d) => d.props.readOnly === true).props.value);
check("导出最多 200 条", capped.length === 200, `n=${capped.length}`);
check("截断保留最新在前的 200 条", capped[0] === "历史条目 205" && capped[199] === "历史条目 6", JSON.stringify([capped[0], capped[199]]));

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-history-search] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
