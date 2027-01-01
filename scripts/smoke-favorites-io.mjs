#!/usr/bin/env node
/**
 * 0.7.4 收藏消息：导出 / 导入 / 复制全部与容量余量提示 smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩 + localStorage 桩，直接加载仓库真实 client.js，
 * 从 conversation.input.left 槽的 QuickMenu 渲染回调真实驱动到「收藏的消息」视图，覆盖：
 *   1) 导出形状：JSON 数组 [{ text, sessionId, turn }]；不带内部 id / at / sessionTitle
 *   2) 导入三种格式：JSON 数组、{ favorites: [...] } 包装对象、纯文本行（sessionId 记空、turn 记 0）
 *   3) 逐条 trim、空条目丢弃；正文超长截断到 4000 字并计入 truncated
 *   3b) 0.8.8：纯文本行剥离 Markdown 列表前缀（- * + • / 1. 12) 等），JSON 路径不剥离；
 *       无空格不剥离、仅前缀行跳过、清洗后再去重 / 截断 / 计数
 *   3c) 0.9.1：扩展剥离引用块 >（可多级）与任务复选框 [ ] / [x] / [X]；
 *       顺序 引用块(循环) → 列表项(一次) → 复选框(一次)；复选框仅在已有引用块/列表前缀时剥离
 *   4) 按 sessionId + turn + text 去重合并，与现有收藏重复的跳过
 *   5) 上限沿用 100 条，超出丢弃并计入 dropped；存储不扩容
 *   6) 坏 JSON（对象但无 favorites 字段）、全无有效条目、空输入 → 不写入存储
 *   7) 旧收藏兼容：带 id / at / sessionTitle 的旧条目可正常读取、导出时内部字段不落盘
 *   8) 头部余量提示「已收藏 N / 上限」；复制按钮走 copyText，成功提示 copyDone
 *
 * 用法：
 *   node scripts/smoke-favorites-io.mjs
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

// ---- localStorage 桩：可预置旧格式收藏 ----
const store = new Map();
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
const FAVORITES_KEY = "dsh-ngplus.favorites.v1";
const FAVORITES_LIMIT = 100;
const FAVORITE_TEXT_MAX = 4000;

function readFavorites() {
  const raw = localStorage.getItem(FAVORITES_KEY);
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
function favRows(tree) {
  const out = [];
  walk(tree, (d) => { if (d.type === "div" && String(d.props?.className).includes("ngp-fav")) out.push(d); });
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
function seedFavorites(list) { store.set(FAVORITES_KEY, JSON.stringify(list)); }

// 打开快捷菜单并进入收藏视图
async function openFavorites(tree) {
  await flush();
  tree = render();
  let trigger = null;
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-trigger")) trigger = d; });
  if (!trigger) throw new Error("未找到快捷菜单触发按钮");
  clickBtn(trigger);
  await flush();
  tree = render();
  clickBtn(buttonsByText(tree, "starred")[0]);
  return render();
}

// ============ 1) 导出形状 + 旧收藏兼容 ============
console.log("[smoke-favorites-io] 导出形状与旧数据兼容");
resetInstance();
seedFavorites([
  { sessionId: "sess-aaa", turn: 3, text: "第一条收藏", at: 1700000000000 },
  { sessionId: "sess-bbb", turn: 7, text: "第二条收藏", at: 1700000000000, id: "legacy-id", sessionTitle: "旧会话标题" }
]);
let tree = render();
tree = await openFavorites(tree);

let rows = favRows(tree);
check("旧格式收藏 2 条正常渲染", rows.length === 2, `rows=${rows.length}`);

const countHint = textNodes(tree).find((c) => c.startsWith("favCountHint"));
check("头部余量提示为 2 / 100", countHint === `favCountHint|${JSON.stringify({ count: 2, limit: FAVORITES_LIMIT })}`, countHint ?? "无提示");

clickBtn(buttonsByText(tree, "favExport")[0]);
tree = render();
const exportArea = allByAttr(tree, "readOnly").find((d) => d.props.readOnly === true);
check("导出 textarea 已渲染（只读）", !!exportArea);
const exported = JSON.parse(exportArea.props.value);
check("导出 2 条", exported.length === 2, `n=${exported.length}`);
check("导出条目只含 text/sessionId/turn",
  exported.every((e) => Object.keys(e).sort().join(",") === "sessionId,text,turn"),
  JSON.stringify(exported));
check("不落内部字段 id / at / sessionTitle",
  exported.every((e) => !("at" in e) && !("id" in e) && !("sessionTitle" in e)),
  JSON.stringify(exported));
check("sessionId 与 turn 原样带出",
  exported[0].sessionId === "sess-aaa" && exported[0].turn === 3 && exported[1].turn === 7,
  JSON.stringify(exported));

// 复制按钮：走 copyText，成功提示 copyDone
clickBtn(buttonsByText(tree, "phraseCopy")[0]);
await flush();
tree = render();
check("复制成功提示 copyDone", textNodes(tree).includes("copyDone"), JSON.stringify(textNodes(tree).filter((c) => c.includes("copy"))));

// ============ 2) 导入 JSON 数组：去重 / 缺省 turn / 去空 / 忽略内部字段 ============
console.log("[smoke-favorites-io] JSON 数组导入：去重、缺省 turn、去空");
resetInstance();
seedFavorites([{ sessionId: "s1", turn: 1, text: "旧收藏", at: 1700000000000 }]);
tree = render();
tree = await openFavorites(tree);

clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
const importArea = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
const importJson = JSON.stringify([
  { text: "旧收藏", sessionId: "s1", turn: 1 },
  { text: "新收藏 A", sessionId: "s2", turn: 2 },
  { text: "新收藏 B", sessionId: "s3" },
  { text: "  带前后空格的 ", sessionId: "s4", turn: 4, extra: "ignored", at: 999, id: "x" },
  { text: "" },
  null,
  "不是对象"
]);
setInputValue(importArea, importJson);
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
let doneNote = textNodes(tree).find((c) => c.startsWith("favImportDone"));
check("added=3 dups=1 truncated=0 dropped=0",
  doneNote === `favImportDone|${JSON.stringify({ added: 3, dups: 1, truncated: 0, dropped: 0 })}`,
  doneNote ?? "无提示");

const afterArray = readFavorites();
check("存储共 4 条（旧 1 + 新增 3）", afterArray.length === 4, `n=${afterArray.length}`);
const spaced = afterArray.find((f) => f.text === "带前后空格的");
check("导入条目正文已 trim", !!spaced, JSON.stringify(afterArray));
const noTurn = afterArray.find((f) => f.text === "新收藏 B");
check("缺省 turn 记 0", noTurn?.turn === 0, JSON.stringify(noTurn));
check("内部字段 at / id 不落盘", afterArray.every((f) => typeof f.at === "number" && !("id" in f)), JSON.stringify(afterArray));

// ============ 3) 导入 { favorites: [...] } 包装对象 ============
console.log("[smoke-favorites-io] 包装对象导入");
resetInstance();
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
const importArea2 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(importArea2, JSON.stringify({ favorites: [{ text: "包装对象条目", sessionId: "s9", turn: 9 }] }));
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("favImportDone"));
check("包装对象 added=1", doneNote === `favImportDone|${JSON.stringify({ added: 1, dups: 0, truncated: 0, dropped: 0 })}`, doneNote ?? "无提示");
check("存储共 1 条", readFavorites().length === 1, `n=${readFavorites().length}`);

// ============ 4) 纯文本行导入 ============
console.log("[smoke-favorites-io] 纯文本行导入");
resetInstance();
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
const importArea3 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(importArea3, "纯文本甲\n   \n纯文本乙");
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("favImportDone"));
check("纯文本 added=2（空行丢弃）", doneNote === `favImportDone|${JSON.stringify({ added: 2, dups: 0, truncated: 0, dropped: 0 })}`, doneNote ?? "无提示");
const plain = readFavorites();
check("纯文本条目 sessionId 记空、turn 记 0",
  plain.length === 2 && plain.every((f) => f.sessionId === "" && f.turn === 0),
  JSON.stringify(plain));

// ============ 4b) 0.8.8：纯文本行 Markdown 列表前缀清洗 ============
console.log("[smoke-favorites-io] 0.8.8 列表前缀清洗");
resetInstance();
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
let areaB = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(areaB, [
  "- 甲",
  "* 乙",
  "+ 丙",
  "• 丁",
  "1. 戊",
  "12) 己",
  "3) 庚"
].join("\n"));
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("favImportDone"));
check("列表前缀清洗：added=7", doneNote === `favImportDone|${JSON.stringify({ added: 7, dups: 0, truncated: 0, dropped: 0 })}`, doneNote ?? "无提示");
const cleaned = readFavorites();
const textsB = cleaned.map((f) => f.text);
check("`- ` 前缀剥离", textsB.includes("甲"), JSON.stringify(textsB));
check("`* ` 前缀剥离", textsB.includes("乙"), JSON.stringify(textsB));
check("`+ ` 前缀剥离", textsB.includes("丙"), JSON.stringify(textsB));
check("`• ` 前缀剥离", textsB.includes("丁"), JSON.stringify(textsB));
check("`1. ` 前缀剥离", textsB.includes("戊"), JSON.stringify(textsB));
check("`12) ` 前缀剥离", textsB.includes("己"), JSON.stringify(textsB));
check("`3) ` 前缀剥离", textsB.includes("庚"), JSON.stringify(textsB));

// 无空格 / 多位编号不剥离：原样保留
resetInstance();
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
areaB = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(areaB, "-foo\n*bar\n1.foo\n1234. 四位编号");
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
const textsNoSpace = readFavorites().map((f) => f.text);
check("`-foo` 无空格不剥离", textsNoSpace.includes("-foo"), JSON.stringify(textsNoSpace));
check("`*bar` 无空格不剥离", textsNoSpace.includes("*bar"), JSON.stringify(textsNoSpace));
check("`1.foo` 无空格不剥离", textsNoSpace.includes("1.foo"), JSON.stringify(textsNoSpace));
check("四位编号 `1234.` 不剥离", textsNoSpace.includes("1234. 四位编号"), JSON.stringify(textsNoSpace));

// 纯空白 / 仅前缀行跳过
resetInstance();
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
areaB = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(areaB, "- \n*   \n   \n唯一正文");
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("favImportDone"));
check("仅前缀/空白行跳过：added=1", doneNote === `favImportDone|${JSON.stringify({ added: 1, dups: 0, truncated: 0, dropped: 0 })}`, doneNote ?? "无提示");
check("存储仅 1 条正文", readFavorites().length === 1 && readFavorites()[0].text === "唯一正文", JSON.stringify(readFavorites()));

// JSON 数组路径：行首列表前缀不剥离
resetInstance();
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
areaB = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(areaB, JSON.stringify([{ text: "- 甲" }, { text: "* 乙" }, { text: "1. 丙" }]));
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
const textsJson = readFavorites().map((f) => f.text);
check("JSON 路径 `- 甲` 不剥离", textsJson.includes("- 甲"), JSON.stringify(textsJson));
check("JSON 路径 `* 乙` 不剥离", textsJson.includes("* 乙"), JSON.stringify(textsJson));
check("JSON 路径 `1. 丙` 不剥离", textsJson.includes("1. 丙"), JSON.stringify(textsJson));

// 清洗后去重：`- 甲` 与 `甲` 视为重复
resetInstance();
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
areaB = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(areaB, "- 甲\n甲");
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("favImportDone"));
check("清洗后去重：added=1 dups=1", doneNote === `favImportDone|${JSON.stringify({ added: 1, dups: 1, truncated: 0, dropped: 0 })}`, doneNote ?? "无提示");

// 4000 截断按清洗后正文：前缀 + 超长正文
resetInstance();
const longText2 = "字".repeat(FAVORITE_TEXT_MAX + 10);
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
areaB = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(areaB, `- ${longText2}`);
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("favImportDone"));
check("清洗后截断：truncated=1 added=1", doneNote === `favImportDone|${JSON.stringify({ added: 1, dups: 0, truncated: 1, dropped: 0 })}`, doneNote ?? "无提示");
check("落盘正文截到 4000 字", readFavorites()[0].text.length === FAVORITE_TEXT_MAX, `len=${readFavorites()[0].text.length}`);

// ============ 4c) 0.9.1：引用块 / 任务复选框前缀清洗 ============
console.log("[smoke-favorites-io] 0.9.1 引用块与任务复选框清洗");
resetInstance();
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
let areaC = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(areaC, [
  "> - [x] 完成",
  "- [ ] 待办",
  "> 引用文字",
  "> > 多级引用",
  "> > - [X] 双级嵌套",
  "- [X] 大写复选框",
  "1. [ ] 编号任务",
  "> [x] 引用后复选框",
  "* [x] 星号任务",
  "• [ ] 项目符号任务"
].join("\n"));
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("favImportDone"));
check("引用块/复选框清洗：added=10", doneNote === `favImportDone|${JSON.stringify({ added: 10, dups: 0, truncated: 0, dropped: 0 })}`, doneNote ?? "无提示");
const textsC = readFavorites().map((f) => f.text);
check("`> - [x] 完成` → 完成", textsC.includes("完成"), JSON.stringify(textsC));
check("`- [ ] 待办` → 待办", textsC.includes("待办"), JSON.stringify(textsC));
check("`> 引用文字` → 引用文字", textsC.includes("引用文字"), JSON.stringify(textsC));
check("`> > 多级引用` → 多级引用", textsC.includes("多级引用"), JSON.stringify(textsC));
check("`> > - [X] 双级嵌套` → 双级嵌套", textsC.includes("双级嵌套"), JSON.stringify(textsC));
check("`- [X] 大写复选框` → 大写复选框", textsC.includes("大写复选框"), JSON.stringify(textsC));
check("`1. [ ] 编号任务` → 编号任务", textsC.includes("编号任务"), JSON.stringify(textsC));
check("`> [x] 引用后复选框` → 引用后复选框", textsC.includes("引用后复选框"), JSON.stringify(textsC));
check("`* [x] 星号任务` → 星号任务", textsC.includes("星号任务"), JSON.stringify(textsC));
check("`• [ ] 项目符号任务` → 项目符号任务", textsC.includes("项目符号任务"), JSON.stringify(textsC));

// 不剥离边界：无空格复选框 / 无空格引用 / 裸复选框 / 复选框无尾随正文
resetInstance();
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
areaC = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(areaC, "- [x]foo\n>foo\n[ ] 裸复选框\n- [ ]");
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
const textsEdge = readFavorites().map((f) => f.text);
check("`- [x]foo` 无空格复选框不剥离", textsEdge.includes("[x]foo"), JSON.stringify(textsEdge));
check("`>foo` 无空格引用不剥离", textsEdge.includes(">foo"), JSON.stringify(textsEdge));
check("裸 `[ ] 裸复选框` 无前缀不剥离", textsEdge.includes("[ ] 裸复选框"), JSON.stringify(textsEdge));
check("`- [ ]` 无尾随正文保留 `[ ]`", textsEdge.includes("[ ]"), JSON.stringify(textsEdge));

// JSON 路径：引用块 / 复选框开头正文不剥离
resetInstance();
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
areaC = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(areaC, JSON.stringify([
  { text: "> 引用" },
  { text: "- [ ] 任务" },
  { text: "> - [x] 嵌套" }
]));
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
const textsJsonC = readFavorites().map((f) => f.text);
check("JSON 路径 `> 引用` 不剥离", textsJsonC.includes("> 引用"), JSON.stringify(textsJsonC));
check("JSON 路径 `- [ ] 任务` 不剥离", textsJsonC.includes("- [ ] 任务"), JSON.stringify(textsJsonC));
check("JSON 路径 `> - [x] 嵌套` 不剥离", textsJsonC.includes("> - [x] 嵌套"), JSON.stringify(textsJsonC));

// ============ 5) 超长正文截断 ============
console.log("[smoke-favorites-io] 超长正文截断");
resetInstance();
const longText = "字".repeat(FAVORITE_TEXT_MAX + 10);
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
const importArea4 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(importArea4, JSON.stringify([{ text: longText, sessionId: "s-long", turn: 1 }]));
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("favImportDone"));
check("超长条目 truncated=1 added=1",
  doneNote === `favImportDone|${JSON.stringify({ added: 1, dups: 0, truncated: 1, dropped: 0 })}`,
  doneNote ?? "无提示");
const storedLong = readFavorites()[0];
check("落盘正文截到 4000 字", storedLong.text.length === FAVORITE_TEXT_MAX, `len=${storedLong.text.length}`);

// ============ 6) 上限 100：超出丢弃，不扩容 ============
console.log("[smoke-favorites-io] 容量上限 100");
resetInstance();
seedFavorites(Array.from({ length: FAVORITES_LIMIT }, (_, i) => ({ sessionId: `s${i}`, turn: i, text: `既有收藏 ${i}` })));
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
const importArea5 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(importArea5, JSON.stringify([
  { text: "超限新一条", sessionId: "nx1", turn: 1 },
  { text: "超限新二条", sessionId: "nx2", turn: 2 },
  { text: "超限新三条", sessionId: "nx3", turn: 3 }
]));
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("favImportDone"));
check("满上限：added=0 dropped=3",
  doneNote === `favImportDone|${JSON.stringify({ added: 0, dups: 0, truncated: 0, dropped: 3 })}`,
  doneNote ?? "无提示");
check("存储仍为 100 条", readFavorites().length === FAVORITES_LIMIT, `n=${readFavorites().length}`);

// 98 条场景：2 条新增后达到上限，1 条丢弃
resetInstance();
seedFavorites(Array.from({ length: FAVORITES_LIMIT - 2 }, (_, i) => ({ sessionId: `s${i}`, turn: i, text: `既有收藏 ${i}` })));
tree = render();
tree = await openFavorites(tree);
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
const importArea6 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(importArea6, JSON.stringify([
  { text: "补位甲", sessionId: "n1", turn: 1 },
  { text: "补位乙", sessionId: "n2", turn: 2 },
  { text: "补位丙", sessionId: "n3", turn: 3 }
]));
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
doneNote = textNodes(tree).find((c) => c.startsWith("favImportDone"));
check("98 条场景：added=2 dropped=1",
  doneNote === `favImportDone|${JSON.stringify({ added: 2, dups: 0, truncated: 0, dropped: 1 })}`,
  doneNote ?? "无提示");
check("存储达到 100 条", readFavorites().length === FAVORITES_LIMIT, `n=${readFavorites().length}`);

// ============ 7) 坏 JSON / 全无效 / 空输入：不写入 ============
console.log("[smoke-favorites-io] 解析失败与全无效不写入");
resetInstance();
seedFavorites([{ sessionId: "keep", turn: 1, text: "不能被冲掉的收藏" }]);
tree = render();
tree = await openFavorites(tree);

// 7a) 空输入
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
let area = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(area, "   ");
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
check("空输入提示 favImportEmpty", textNodes(tree).includes("favImportEmpty"));
check("存储未变（1 条）", readFavorites().length === 1, `n=${readFavorites().length}`);

// 7b) JSON 对象但无 favorites 字段 → 坏 JSON
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
area = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(area, JSON.stringify({ foo: 1, bar: [1, 2] }));
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
check("非数组/无 favorites 提示 favImportBadJson", textNodes(tree).includes("favImportBadJson"));
check("存储未变（1 条）", readFavorites().length === 1, `n=${readFavorites().length}`);

// 7c) JSON 数组但全无有效条目
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
area = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favImportHint");
setInputValue(area, JSON.stringify([{ text: "" }, null, 5, { text: "   " }]));
tree = render();
clickBtn(buttonsByText(tree, "favImport")[0]);
tree = render();
check("全无效提示 favImportNoValid", textNodes(tree).includes("favImportNoValid"));
check("存储未变（1 条）", readFavorites().length === 1, `n=${readFavorites().length}`);

// ============ 8) 原有行为回归：搜索过滤、点击填入、× 移除 ============
console.log("[smoke-favorites-io] 原有搜索 / 填入 / 移除回归");
resetInstance();
seedFavorites([
  { sessionId: "reg-a", turn: 1, text: "写作提示：列提纲" },
  { sessionId: "reg-b", turn: 2, text: "闲聊话题：周末去哪" }
]);
tree = render();
tree = await openFavorites(tree);
rows = favRows(tree);
check("两条收藏渲染", rows.length === 2, `rows=${rows.length}`);

const searchInput = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favSearchPlaceholder");
setInputValue(searchInput, "提纲");
tree = render();
rows = favRows(tree);
check("搜索「提纲」过滤到 1 条", rows.length === 1, `rows=${rows.length}`);

setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favSearchPlaceholder"), "");
tree = render();
rows = favRows(tree);
check("清空搜索恢复 2 条", rows.length === 2, `rows=${rows.length}`);

// 点主行填入
let mainRowBtn = null;
walk(rows[0], (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-fav__main")) mainRowBtn = d; });
clickBtn(mainRowBtn);
tree = render();
const inserted = draftSets[0] ?? "";
check("点主行填入当前输入框", draftSets.length === 1 && (inserted.includes("提纲") || inserted.includes("闲聊")), JSON.stringify(draftSets));

// × 移除
resetInstance();
seedFavorites([
  { sessionId: "reg-a", turn: 1, text: "要被移除的收藏" },
  { sessionId: "reg-b", turn: 2, text: "留下的收藏" }
]);
tree = render();
tree = await openFavorites(tree);
rows = favRows(tree);
const removeBtn = allByAttr(tree, "aria-label").find((d) => d.props["aria-label"] === "favoriteRemove");
clickBtn(removeBtn);
tree = render();
check("× 移除后剩 1 条", favRows(tree).length === 1, `rows=${favRows(tree).length}`);
// 列表按反序展示：首条是「留下的收藏」，× 移除首条后剩下「要被移除的收藏」
check("存储同步移除", readFavorites().length === 1 && readFavorites()[0].text === "要被移除的收藏", JSON.stringify(readFavorites()));

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-favorites-io] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
