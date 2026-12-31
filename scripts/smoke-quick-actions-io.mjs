#!/usr/bin/env node
/**
 * 0.7.6 自定义快捷动作：导出 / 导入 / 容量提示与整批编辑回归 smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩 + localStorage 桩，直接加载仓库真实 client.js，
 * 从 conversation.input.left 槽的 QuickMenu 渲染回调真实驱动到「自定义快捷动作」视图，覆盖：
 *   1) 导出形状：JSON 数组 [{ name, text }]；不落内部 label / at 等字段
 *   2) 导入三种格式：JSON 数组、{ actions: [...] } 包装对象、纯文本行（名称 = 内容，全角 ＝ 同样接受）
 *   3) 逐条 trim、缺名称/缺内容丢弃；名称最长 40 字、正文最长 4000 字，超出截断并计入 truncated
 *   4) 按 name + text 去重合并，与现有动作重复的跳过
 *   5) 上限沿用 20 条，超出丢弃并计入 dropped；存储不扩容
 *   6) 坏 JSON（对象但无 actions 字段）、全无有效条目、空输入 → 不写入存储
 *   7) 头部容量提示「已配置 N / 20」；复制按钮走 copyText，成功提示 copyDone
 *   8) 既有整批编辑行（名称 = 内容）的编辑 / 保存回归；动作行点击不崩

 *
 * 用法：
 *   node scripts/smoke-quick-actions-io.mjs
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
  _runEffect(fn) { current.instance.cursor += 1; try { fn(); } catch {} },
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
  forwardRef: (fn) => fn,
};

// ---- localStorage 桩 ----
const store = new Map();
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
const ACTIONS_KEY = "dsh-ngplus.quickActions.v1";
const ACTIONS_LIMIT = 20;
const ACTION_NAME_MAX = 40;
const ACTION_TEXT_MAX = 4000;

function readActions() {
  const raw = localStorage.getItem(ACTIONS_KEY);
  if (raw === null) return [];
  try { return JSON.parse(raw); } catch { return []; }
}

async function fakeFetch(url) {
  const method = String(url).split("/").pop();
  if (method === "capabilities") {
    return { ok: true, status: 200, json: async () => ({ ok: true, value: { coinstalled: { rewind: false } } }) };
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
  localStorage,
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
  conversation: { input: { for: () => ({ setDraft: (text) => { draftSets.push(text); }, focus: () => {} }) } },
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
function actionRows(tree) {
  const out = [];
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-row") && d.props?.title !== undefined) out.push(d); });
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
  if (!current.instance) current.instance = { hooks: [], cursor: 0 };
  current.instance.cursor = 0;
  return quick.render({ sessionId: "smoke-session", t, ctx });
}
function resetInstance() { current.instance = null; store.clear(); draftSets.length = 0; }
function seedActions(list) { store.set(ACTIONS_KEY, JSON.stringify(list)); }

// 打开快捷菜单并进入动作视图
async function openActions(tree) {
  await flush();
  tree = render();
  let trigger = null;
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-trigger")) trigger = d; });
  if (!trigger) throw new Error("未找到快捷菜单触发按钮");
  clickBtn(trigger);
  await flush();
  tree = render();
  clickBtn(buttonsByText(tree, "quickActions")[0]);
  return render();
}

// ============ 1) 导出形状 + 容量提示 ============
console.log("[smoke-quick-actions-io] 导出形状与容量提示");
resetInstance();
seedActions([
  { label: "动作甲", text: "回复甲" },
  { label: "动作乙", text: "回复乙" }
]);
let tree = render();
tree = await openActions(tree);

const countHint = textNodes(tree).find((c) => c.startsWith("actionCountHint"));
check("头部容量提示为 2 / 20", countHint === `actionCountHint|${JSON.stringify({ count: 2, limit: ACTIONS_LIMIT })}`, countHint ?? "无提示");

clickBtn(buttonsByText(tree, "actionExport")[0]);
tree = render();
const exportArea = allByAttr(tree, "readOnly").find((d) => d.props.readOnly === true);
check("导出 textarea 已渲染（只读）", !!exportArea);
const exported = JSON.parse(exportArea.props.value);
check("导出 2 条", exported.length === 2, `n=${exported.length}`);
check("导出条目只含 name/text",
  exported.every((e) => Object.keys(e).sort().join(",") === "name,text"),
  JSON.stringify(exported));
check("不落内部字段 label",
  exported.every((e) => !("label" in e)),
  JSON.stringify(exported));
check("name 与 text 原样带出",
  exported[0].name === "动作甲" && exported[0].text === "回复甲" && exported[1].name === "动作乙",
  JSON.stringify(exported));

// 复制按钮：走 copyText，成功提示 copyDone
clickBtn(buttonsByText(tree, "phraseCopy")[0]);
await flush();
tree = render();
check("复制成功提示 copyDone", textNodes(tree).includes("copyDone"), JSON.stringify(textNodes(tree).filter((c) => c.includes("copy"))));

// ============ 2) 导入 JSON 数组：去重 / 去空 / 忽略内部字段 ============
console.log("[smoke-quick-actions-io] JSON 数组导入：去重、去空、trim");
resetInstance();
seedActions([{ label: "旧动作", text: "旧内容" }]);
tree = render();
tree = await openActions(tree);

clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
const importArea = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "actionImportHint");
const importJson = JSON.stringify([
  { name: "旧动作", text: "旧内容" },
  { name: "新动作 A", text: "内容 A" },
  { name: "新动作 B", text: "内容 B", label: "被忽略的旧字段", extra: "ignored" },
  { name: "  带空格的 ", text: "  前后空格 " },
  { name: "", text: "缺名称" },
  { name: "缺内容" },
  null,
  "不是对象"
]);
setInputValue(importArea, importJson);
tree = render();
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
let doneNote = textNodes(tree).find((c) => c.startsWith("actionImportDone"));
check("added=3 dups=1 truncated=0 dropped=0",
  doneNote === `actionImportDone|${JSON.stringify({ added: 3, dups: 1, truncated: 0, dropped: 0 })}`,
  doneNote ?? "无提示");

const afterArray = readActions();
check("存储共 4 条（旧 1 + 新增 3）", afterArray.length === 4, `n=${afterArray.length}`);
const spaced = afterArray.find((a) => a.label === "带空格的");
check("导入条目名称已 trim", !!spaced, JSON.stringify(afterArray));
check("导入条目正文已 trim", spaced?.text === "前后空格", JSON.stringify(spaced));
check("内部字段 label / extra 不落盘",
  afterArray.every((a) => !("extra" in a)), JSON.stringify(afterArray));

// ============ 3) 导入 { actions: [...] } 包装对象 ============
console.log("[smoke-quick-actions-io] 包装对象导入");
resetInstance();
tree = render();
tree = await openActions(tree);
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
const importArea2 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "actionImportHint");
setInputValue(importArea2, JSON.stringify({ actions: [{ name: "包装对象动作", text: "包装内容" }] }));
tree = render();
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("actionImportDone"));
check("包装对象 added=1", doneNote === `actionImportDone|${JSON.stringify({ added: 1, dups: 0, truncated: 0, dropped: 0 })}`, doneNote ?? "无提示");
check("存储共 1 条", readActions().length === 1, `n=${readActions().length}`);

// ============ 4) 纯文本行导入（半角 = / 全角 ＝） ============
console.log("[smoke-quick-actions-io] 纯文本行导入（半角 / 全角等号）");
resetInstance();
tree = render();
tree = await openActions(tree);
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
const importArea3 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "actionImportHint");
setInputValue(importArea3, "纯文本甲 = 回复甲\n\n纯文本乙＝回复乙（全角）\n= 无名动作\n有名= \n没有等号的行");
tree = render();
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("actionImportDone"));
check("纯文本 added=2（空行/缺名称/缺内容/无等号丢弃）",
  doneNote === `actionImportDone|${JSON.stringify({ added: 2, dups: 0, truncated: 0, dropped: 0 })}`,
  doneNote ?? "无提示");
const plain = readActions();
check("全角 ＝ 行正确切分", plain.some((a) => a.label === "纯文本乙" && a.text === "回复乙（全角）"), JSON.stringify(plain));
check("半角 = 行正确切分", plain.some((a) => a.label === "纯文本甲" && a.text === "回复甲"), JSON.stringify(plain));

// ============ 5) 超长名称 / 正文截断 ============
console.log("[smoke-quick-actions-io] 超长截断");
resetInstance();
const longText = "字".repeat(ACTION_TEXT_MAX + 10);
const longName = "名".repeat(ACTION_NAME_MAX + 10);
tree = render();
tree = await openActions(tree);
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
const importArea4 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "actionImportHint");
setInputValue(importArea4, JSON.stringify([
  { name: longName, text: longText },
  { name: "正常名称", text: "正常内容" }
]));
tree = render();
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("actionImportDone"));
check("超长条目 truncated=1 added=2",
  doneNote === `actionImportDone|${JSON.stringify({ added: 2, dups: 0, truncated: 1, dropped: 0 })}`,
  doneNote ?? "无提示");
const storedLong = readActions()[0];
check("落盘正文截到 4000 字", storedLong.text.length === ACTION_TEXT_MAX, `len=${storedLong.text.length}`);
check("落盘名称截到 40 字", storedLong.label.length === ACTION_NAME_MAX, `len=${storedLong.label.length}`);

// ============ 6) 上限 20：超出丢弃，不扩容 ============
console.log("[smoke-quick-actions-io] 容量上限 20");
resetInstance();
seedActions(Array.from({ length: ACTIONS_LIMIT }, (_, i) => ({ label: `既有动作 ${i}`, text: `既有内容 ${i}` })));
tree = render();
tree = await openActions(tree);
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
const importArea5 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "actionImportHint");
setInputValue(importArea5, JSON.stringify([
  { name: "超限新一条", text: "内容 nx1" },
  { name: "超限新二条", text: "内容 nx2" },
  { name: "超限新三条", text: "内容 nx3" }
]));
tree = render();
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("actionImportDone"));
check("满上限：added=0 dropped=3",
  doneNote === `actionImportDone|${JSON.stringify({ added: 0, dups: 0, truncated: 0, dropped: 3 })}`,
  doneNote ?? "无提示");
check("存储仍为 20 条", readActions().length === ACTIONS_LIMIT, `n=${readActions().length}`);

// 18 条场景：2 条新增后达到上限，1 条丢弃
resetInstance();
seedActions(Array.from({ length: ACTIONS_LIMIT - 2 }, (_, i) => ({ label: `既有动作 ${i}`, text: `既有内容 ${i}` })));
tree = render();
tree = await openActions(tree);
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
const importArea6 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "actionImportHint");
setInputValue(importArea6, JSON.stringify([
  { name: "补位甲", text: "补位内容甲" },
  { name: "补位乙", text: "补位内容乙" },
  { name: "补位丙", text: "补位内容丙" }
]));
tree = render();
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("actionImportDone"));
check("18 条场景：added=2 dropped=1",
  doneNote === `actionImportDone|${JSON.stringify({ added: 2, dups: 0, truncated: 0, dropped: 1 })}`,
  doneNote ?? "无提示");
check("存储达到 20 条", readActions().length === ACTIONS_LIMIT, `n=${readActions().length}`);

// ============ 7) 坏 JSON / 全无效 / 空输入：不写入 ============
console.log("[smoke-quick-actions-io] 解析失败与全无效不写入");
resetInstance();
seedActions([{ label: "不能被冲掉的动作", text: "保留内容" }]);
tree = render();
tree = await openActions(tree);

// 7a) 空输入
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
let area = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "actionImportHint");
setInputValue(area, "   ");
tree = render();
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
check("空输入提示 actionImportEmpty", textNodes(tree).includes("actionImportEmpty"));
check("存储未变（1 条）", readActions().length === 1, `n=${readActions().length}`);

// 7b) JSON 对象但无 actions 字段 → 坏 JSON
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
area = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "actionImportHint");
setInputValue(area, JSON.stringify({ foo: 1, bar: [1, 2] }));
tree = render();
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
check("非数组/无 actions 提示 actionImportBadJson", textNodes(tree).includes("actionImportBadJson"));
check("存储未变（1 条）", readActions().length === 1, `n=${readActions().length}`);

// 7c) JSON 数组但全无有效条目
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
area = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "actionImportHint");
setInputValue(area, JSON.stringify([{ name: "" }, null, 5, { text: "   " }, { name: "   " }]));
tree = render();
clickBtn(buttonsByText(tree, "actionImport")[0]);
tree = render();
check("全无效提示 actionImportNoValid", textNodes(tree).includes("actionImportNoValid"));
check("存储未变（1 条）", readActions().length === 1, `n=${readActions().length}`);

// ============ 8) 既有整批编辑回归：打开编辑、回填、保存 ============
console.log("[smoke-quick-actions-io] 整批编辑行回归");
resetInstance();
seedActions([
  { label: "编辑前甲", text: "旧内容甲" },
  { label: "编辑前乙", text: "旧内容乙" }
]);
tree = render();
tree = await openActions(tree);
let rows = actionRows(tree);
check("两条动作渲染", rows.length === 2, `rows=${rows.length}`);

clickBtn(buttonsByText(tree, "quickActionsEdit")[0]);
tree = render();
const editArea = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "quickActionsHint");
check("编辑面板 textarea 已回填",
  typeof editArea?.props?.value === "string" && editArea.props.value.includes("编辑前甲"),
  editArea?.props?.value ?? "无回填");

setInputValue(editArea, "保存后甲 = 新内容甲\n保存后乙 = 新内容乙");
tree = render();
clickBtn(buttonsByText(tree, "phraseSave")[0]);
tree = render();
const afterEdit = readActions();
check("整批编辑保存后共 2 条", afterEdit.length === 2, `n=${afterEdit.length}`);
check("保存后的名称与内容落盘",
  afterEdit.some((a) => a.label === "保存后甲" && a.text === "新内容甲")
  && afterEdit.some((a) => a.label === "保存后乙" && a.text === "新内容乙"),
  JSON.stringify(afterEdit));

// 动作行点击不崩（桩环境 binding 为 undefined，发送失败也不抛）
rows = actionRows(tree);
clickBtn(rows[0]);
await flush();
tree = render();
check("点动作行不崩", true);

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-quick-actions-io] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
