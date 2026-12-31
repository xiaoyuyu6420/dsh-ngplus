#!/usr/bin/env node
/**
 * 0.7.3 常用提示词：标签清洗 / 旧数据兼容 / 搜索与标签组合过滤 / 导入导出 / 去重 / 上限 smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩 + localStorage 桩，直接加载仓库真实 client.js，
 * 从 conversation.input.left 槽的 QuickMenu 渲染回调真实驱动到片段视图，覆盖：
 *   1) 旧数据兼容：legacy 字符串行、无 tags 的对象 → tags 视为 []；带 tags 的对象按规则清洗
 *   2) 标签清洗：中英文逗号、trim、去空、去重、最多 6 个、每个最长 16 字
 *   3) 搜索：标题 / 正文 / 标签大小写不敏感；清空恢复全部；无匹配空态
 *   4) 标签 chips：单选，与搜索组合生效
 *   5) 导入：兼容带 tags / 不带 tags 的 JSON 数组与纯文本行；title+text 去重；50 上限计数
 *   6) 导出形状：带 tags 才输出 tags；空标签省略
 *   7) 表单新增 / 编辑 / 删除
 *
 * 用法：
 *   node scripts/smoke-prompt-tags.mjs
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

// ---- localStorage 桩：可预置旧格式片段 ----
const store = new Map();
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
const PHRASES_KEY = "dsh-ngplus.phrases.v1";

async function fakeFetch(url, opts) {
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
    createElement: () => ({ style: {}, appendChild() {}, remove() {}, setAttribute() {}, addEventListener() {}, removeEventListener() {}, textContent: "" }),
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
function chipRows(tree) {
  const out = [];
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-chip") && d.props?.["data-dsh-ngplus-phrase-sort"] === undefined) out.push(d); });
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
function seedPhrases(list) { store.set(PHRASES_KEY, JSON.stringify(list)); }

// 打开快捷菜单并进入片段视图
async function openPhrases(tree) {
  await flush();
  tree = render();
  let trigger = null;
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-trigger")) trigger = d; });
  if (!trigger) throw new Error("未找到快捷菜单触发按钮");
  clickBtn(trigger);
  await flush();
  tree = render();
  clickBtn(buttonsByText(tree, "phrasePanel")[0]);
  return render();
}

// ============ 1) 旧数据兼容 + 标签清洗 ============
console.log("[smoke-prompt-tags] 旧数据兼容与标签清洗");
resetInstance();
seedPhrases([
  "旧标题 | 旧正文内容",
  { title: "项目提示", text: "写一段 README", tags: ["代码", "代码", "", " 文档 "] },
  { title: "闲聊", text: "随便聊聊" }
]);
let tree = render();
tree = await openPhrases(tree);

let rows = favRows(tree);
check("旧格式字符串行 + 无 tags 对象 + 带 tags 对象共 3 条", rows.length === 3, `rows=${rows.length}`);

let chips = chipRows(tree);
let chipLabels = chips.map((c) => textNodes(c).join(""));
check("chips 为「全部 + 代码 + 文档」，重复/空标签已清洗",
  JSON.stringify(chipLabels) === JSON.stringify(["phraseTagAll", "代码", "文档"]), chipLabels.join(","));

const tagHints = rows.map((r) => textNodes(r).find((c) => c.includes("、")) ?? "");
check("第二条标签显示「代码、文档」，第三条无标签",
  tagHints[1] === "代码、文档" && tagHints[2] === "", JSON.stringify(tagHints));

// ============ 2) 搜索：标题 / 正文 / 标签，大小写不敏感 ============
console.log("[smoke-prompt-tags] 搜索与标签 chips 组合过滤");
const searchInput = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder");
check("搜索框已渲染", !!searchInput);

setInputValue(searchInput, "readme");
tree = render();
rows = favRows(tree);
check("正文大小写不敏感搜索 readme → 1 条", rows.length === 1, `rows=${rows.length}`);

setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder"), "旧");
tree = render();
rows = favRows(tree);
check("标题/正文命中旧格式条目 → 1 条", rows.length === 1, `rows=${rows.length}`);

setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder"), "代码");
tree = render();
rows = favRows(tree);
check("按标签关键词搜索「代码」→ 1 条", rows.length === 1, `rows=${rows.length}`);

// 选标签 chip「代码」
setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder"), "");
tree = render();
const codeChip = chipRows(tree).find((c) => textNodes(c).join("") === "代码");
clickBtn(codeChip);
tree = render();
rows = favRows(tree);
check("标签 chip 单选「代码」→ 1 条", rows.length === 1, `rows=${rows.length}`);

// 搜索 + 标签组合：README 命中 + 代码标签 → 1 条
setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder"), "readme");
tree = render();
rows = favRows(tree);
check("搜索 readme + 标签代码 组合 → 1 条", rows.length === 1, `rows=${rows.length}`);

// 搜索闲聊 + 标签代码 → 0 条空态
setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder"), "闲聊");
tree = render();
rows = favRows(tree);
const emptyNote = textNodes(tree).includes("phraseNoMatch");
check("搜索闲聊 + 标签代码 无匹配 → 空态提示", rows.length === 0 && emptyNote, `rows=${rows.length} empty=${emptyNote}`);

// 清空筛选恢复全部
setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder"), "");
tree = render();
const allChip = chipRows(tree).find((c) => textNodes(c).join("") === "phraseTagAll");
clickBtn(allChip);
tree = render();
rows = favRows(tree);
check("清空筛选后恢复全部 3 条", rows.length === 3, `rows=${rows.length}`);

// 点主行填入输入框
let mainRowBtn = null;
walk(rows[0], (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-fav__main")) mainRowBtn = d; });
clickBtn(mainRowBtn);
tree = render();
check("点主行填入当前输入框", draftSets.length === 1, `draftSets=${JSON.stringify(draftSets)}`);

// ============ 3) 导入：带/不带 tags、去重、50 上限 ============
console.log("[smoke-prompt-tags] 导入去重与上限");
resetInstance();
seedPhrases(Array.from({ length: 50 }, (_, i) => ({ title: `t${i}`, text: `body${i}` })));
tree = render();
tree = await openPhrases(tree);

clickBtn(buttonsByText(tree, "phraseImport")[0]);
tree = render();
const importArea = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseImportHint");
const importJson = JSON.stringify([
  { title: "t0", text: "body0" },
  { title: "t1", text: "body1" },
  { title: "新一条", text: "新正文", tags: ["新增", "新增", " 测试 "] },
  { title: "新二条", text: "新正文二" },
  { title: "新三条", text: "新正文三" }
]);
setInputValue(importArea, importJson);
tree = render();
clickBtn(buttonsByText(tree, "phraseImport")[0]);
tree = render();
const doneNote = textNodes(tree).find((c) => c.startsWith("phraseImportDone"));
check("50 条上限：新增 0、重复 2、丢弃 3", doneNote === "phraseImportDone|{\"added\":0,\"dups\":2,\"dropped\":3}", doneNote ?? "无提示");

// 48 条场景：2 重复 + 3 新增 → added=3, dups=2, dropped=1
resetInstance();
seedPhrases(Array.from({ length: 48 }, (_, i) => ({ title: `t${i}`, text: `body${i}` })));
tree = render();
tree = await openPhrases(tree);
clickBtn(buttonsByText(tree, "phraseImport")[0]);
tree = render();
const importArea2 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseImportHint");
setInputValue(importArea2, importJson);
tree = render();
clickBtn(buttonsByText(tree, "phraseImport")[0]);
tree = render();
const doneNote2 = textNodes(tree).find((c) => c.startsWith("phraseImportDone"));
check("48 条场景：新增 2、重复 2、丢弃 1", doneNote2 === "phraseImportDone|{\"added\":2,\"dups\":2,\"dropped\":1}", doneNote2 ?? "无提示");

// 纯文本行导入兼容
resetInstance();
seedPhrases([]);
tree = render();
tree = await openPhrases(tree);
clickBtn(buttonsByText(tree, "phraseImport")[0]);
tree = render();
const importArea3 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseImportHint");
setInputValue(importArea3, "标题甲 | 正文甲\n只有正文的一条");
tree = render();
clickBtn(buttonsByText(tree, "phraseImport")[0]);
tree = render();
let rowsAfterText = favRows(tree);
check("纯文本行导入 2 条（缺标题取开头 18 字）", rowsAfterText.length === 2, `rows=${rowsAfterText.length}`);

// ============ 4) 导出形状 ============
console.log("[smoke-prompt-tags] 导出 JSON 形状");
resetInstance();
seedPhrases([
  { title: "带标签", text: "正文 A", tags: ["写作", "润色"] },
  { title: "无标签", text: "正文 B" }
]);
tree = render();
tree = await openPhrases(tree);
clickBtn(buttonsByText(tree, "phraseExport")[0]);
tree = render();
const exportArea = allByAttr(tree, "readOnly").find((d) => d.props.readOnly === true);
const exported = JSON.parse(exportArea.props.value);
check("导出 2 条", exported.length === 2, `n=${exported.length}`);
check("带标签条目输出 tags 数组", JSON.stringify(exported[0].tags) === JSON.stringify(["写作", "润色"]), JSON.stringify(exported[0]));
check("无标签条目省略 tags 字段", !("tags" in exported[1]), JSON.stringify(exported[1]));

// ============ 5) 标签清洗边界：最多 6 个、每个最长 16 字 ============
console.log("[smoke-prompt-tags] 标签清洗边界");
resetInstance();
seedPhrases([]);
tree = render();
tree = await openPhrases(tree);
clickBtn(buttonsByText(tree, "phraseImport")[0]);
tree = render();
const importArea4 = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseImportHint");
const longTag = "一二三四五六七八九十一二三四五六七八九十X"; // 21 字
setInputValue(importArea4, JSON.stringify([
  { title: "边界", text: "正文", tags: [longTag, "a", "b", "c", "d", "e", "f", "g"] }
]));
tree = render();
clickBtn(buttonsByText(tree, "phraseImport")[0]);
tree = render();
rowsAfterText = favRows(tree);
const boundaryHint = textNodes(rowsAfterText[0]).find((c) => c.includes("、")) ?? "";
const boundaryTags = boundaryHint === "" ? [] : boundaryHint.split("、");
check("最多 6 个标签", boundaryTags.length === 6, `tags=${JSON.stringify(boundaryTags)}`);
check("超长标签截到 16 字", boundaryTags.some((tg) => tg.length === 16), `tags=${JSON.stringify(boundaryTags)}`);

// ============ 6) 表单新增 / 编辑 / 删除 ============
console.log("[smoke-prompt-tags] 表单新增 / 编辑 / 删除");
resetInstance();
seedPhrases([{ title: "旧条目", text: "旧正文", tags: ["旧"] }]);
tree = render();
tree = await openPhrases(tree);

// 新增表单
clickBtn(buttonsByText(tree, "phraseAdd")[0]);
tree = render();
let formTitle = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseTitleLabel");
let formText = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseTextLabel");
let formTags = allByAttr(tree, "aria-label").find((d) => d.props["aria-label"] === "phraseTagLabel");
check("新增表单标题/正文/标签输入齐全", !!(formTitle && formText && formTags));
// 每个字段设置后重新渲染，避免桩闭包读到旧 state
setInputValue(formTitle, "新表单条目");
tree = render();
formText = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseTextLabel");
setInputValue(formText, "表单正文");
tree = render();
formTags = allByAttr(tree, "aria-label").find((d) => d.props["aria-label"] === "phraseTagLabel");
setInputValue(formTags, "写作，润色,写作");
tree = render();
clickBtn(buttonsByText(tree, "phraseSave")[0]);
tree = render();
rowsAfterText = favRows(tree);
check("表单新增 1 条（标签去重）", rowsAfterText.length === 2, `rows=${rowsAfterText.length}`);
check("新增条目标签为「写作、润色」", textNodes(rowsAfterText[1]).includes("写作、润色"), JSON.stringify(textNodes(rowsAfterText[1])));

// 编辑表单
const editBtn = buttonsByText(tree, "phraseEdit")[1];
clickBtn(editBtn);
tree = render();
const editTitle = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseTitleLabel");
check("编辑表单回填标题", editTitle.props.value === "新表单条目", editTitle.props.value);
setInputValue(editTitle, "改名后的条目");
tree = render();
clickBtn(buttonsByText(tree, "phraseSave")[0]);
tree = render();
rowsAfterText = favRows(tree);
check("编辑保存后标题已更新", textNodes(rowsAfterText[1]).includes("改名后的条目"), JSON.stringify(textNodes(rowsAfterText[1])));

// 删除
const removeBtn = allByAttr(tree, "aria-label").find((d) => d.props["aria-label"] === "phraseRemove");
clickBtn(removeBtn);
tree = render();
rowsAfterText = favRows(tree);
check("删除后剩 1 条", rowsAfterText.length === 1, `rows=${rowsAfterText.length}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-prompt-tags] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
