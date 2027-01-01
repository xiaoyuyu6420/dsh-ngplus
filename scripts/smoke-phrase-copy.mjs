#!/usr/bin/env node
/**
 * 0.8.3 提示词片段「一键复制」smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩 + localStorage / clipboard 桩，直接加载仓库真实 client.js，
 * 从 conversation.input.left 槽的 QuickMenu 渲染回调真实驱动到片段视图，覆盖：
 *   1) 每条片段行都有复制按钮：class ngp-tbtn、data-dsh-ngplus-phrase-copy="1"、
 *      title 与 aria-label 同为 phraseCopy，且是行容器 div 的直接子元素（不嵌套在 button 内）
 *   2) 点击复制：剪贴板内容恰为片段正文 text（不含标题、标签）；成功提示 phraseCopied
 *   3) 复制不关闭菜单、不填入输入框、不改变 0.8.1 phraseStats 计数 / 最近使用时间
 *   4) clipboard 失败时显示 copyFailed 通用失败提示，不抛异常、不写入统计
 *   5) 搜索 / 标签过滤 / 排序状态下，复制的始终是当前可见行对应的片段正文
 *   6) 既有行为回归：主行填入并记统计、编辑打开表单、× 删除、排序 chips 重排、
 *      0.8.0 键盘导航收集口径（普通 button、可聚焦、非 disabled 即纳入），未新增全局监听
 *
 * 用法：
 *   node scripts/smoke-phrase-copy.mjs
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
  // useEffect 按依赖比较：依赖未变则不重跑，模拟真实 React 语义（与 smoke-quick-keyboard 一致）。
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
    return { type: typeof type === "string" ? type : type?.name ?? "Component", props: props ?? {}, children: flat };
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

// ---- localStorage 桩 ----
const store = new Map();
const localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
const PHRASES_KEY = "dsh-ngplus.phrases.v1";
const STATS_KEY = "dsh-ngplus.phraseStats.v1";
const statKey = (title, text) => `${title}\u0000${text}`;

// ---- clipboard 桩：记录写入内容；clipboard.fail=true 时模拟剪贴板不可用 ----
const clipboard = { writes: [], fail: false };

// ---- document 桩：捕获 keydown 监听（0.8.0 导航），便于验证未新增监听 ----
const docListeners = { keydown: [] };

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
    activeElement: null,
    addEventListener(type, fn) { (docListeners[type] ??= []).push(fn); },
    removeEventListener(type, fn) { docListeners[type] = (docListeners[type] ?? []).filter((f) => f !== fn); },
    createElement: () => ({ style: {}, appendChild() {}, remove() {}, select() {}, setAttribute() {}, addEventListener() {}, removeEventListener() {}, textContent: "" }),
    body: { appendChild() {}, removeChild() {} },
    head: { appendChild() {}, removeChild() {} },
    querySelector: () => null, querySelectorAll: () => []
  },
  localStorage,
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: {
    clipboard: {
      writeText: async (text) => {
        if (clipboard.fail) throw new Error("clipboard unavailable");
        clipboard.writes.push(text);
        return true;
      }
    }
  },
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
function walkParent(desc, cb, parent = null) {
  if (!desc || typeof desc !== "object") return;
  desc.__parent = parent;
  cb(desc, parent);
  for (const c of desc.children ?? []) walkParent(c, cb, desc);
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
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-chip")) out.push(d); });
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
function rowMain(row) {
  let btn = null;
  walk(row, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-fav__main")) btn = d; });
  return btn;
}
function rowCopy(row) {
  let btn = null;
  walk(row, (d) => { if (d.props?.["data-dsh-ngplus-phrase-copy"] === "1") btn = d; });
  return btn;
}
function rowEdit(row) {
  let btn = null;
  walk(row, (d) => { if (d.props?.["aria-label"] === "phraseEdit") btn = d; });
  return btn;
}
function rowRemove(row) {
  let btn = null;
  walk(row, (d) => { if (String(d.props?.className).includes("ngp-fav__remove")) btn = d; });
  return btn;
}

const t = (key, params) => `${key}${params === undefined ? "" : `|${JSON.stringify(params)}`}`;
function render() {
  if (!current.instance) current.instance = { hooks: [], effects: [], effectCleanup: [], cursor: 0 };
  current.instance.cursor = 0;
  return quick.render({ sessionId: "smoke-session", t, ctx });
}
function resetInstance() { current.instance = null; draftSets.length = 0; clipboard.writes.length = 0; clipboard.fail = false; store.clear(); docListeners.keydown.length = 0; }
function seedPhrases(list) { store.set(PHRASES_KEY, JSON.stringify(list)); }
function seedStats(obj) { store.set(STATS_KEY, JSON.stringify(obj)); }
function readPhrases() {
  const raw = localStorage.getItem(PHRASES_KEY);
  if (raw === null) return [];
  try { return JSON.parse(raw); } catch { return []; }
}
function readStats() {
  const raw = store.get(STATS_KEY);
  if (raw === null || raw === undefined) return null;
  try { return JSON.parse(raw); } catch { return "BAD_JSON"; }
}
function rowTitles(tree) { return favRows(tree).map((r) => textNodes(r)[0]); }

async function openPhrases() {
  let tree = render();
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

const SEED = [
  { title: "标题甲", text: "正文甲，用于写作润色", tags: ["写作"] },
  { title: "标题乙", text: "正文乙，用于代码补全", tags: ["代码"] },
  { title: "标题丙", text: "正文丙，用于提纲梳理", tags: ["写作"] }
];

// ============ 1) 结构：每行复制按钮属性与挂载位置 ============
console.log("[smoke-phrase-copy] 复制按钮结构与挂载位置");
resetInstance();
seedPhrases(SEED);
let tree = await openPhrases();
let rows = favRows(tree);
check("初始渲染 3 条片段", rows.length === 3, `rows=${rows.length}`);

const copyBtns = allByAttr(tree, "data-dsh-ngplus-phrase-copy");
check("每条片段行各有一个复制按钮", copyBtns.length === 3, `buttons=${copyBtns.length}`);
check("复制按钮 class 为 ngp-tbtn",
  copyBtns.every((b) => String(b.props?.className).includes("ngp-tbtn")), "");
check("复制按钮属性 data-dsh-ngplus-phrase-copy=\"1\"",
  copyBtns.every((b) => b.props?.["data-dsh-ngplus-phrase-copy"] === "1"), "");
check("复制按钮 title 与 aria-label 同为 phraseCopy",
  copyBtns.every((b) => b.props?.title === "phraseCopy" && b.props?.["aria-label"] === "phraseCopy"), "");
check("复制按钮为普通 button、非 disabled",
  copyBtns.every((b) => b.type === "button" && b.props?.disabled !== true), "");
check("复制按钮是行容器 div 的直接子元素，且不嵌套在 button 内",
  (() => {
    let ok = true;
    walkParent(tree, (d, parent) => {
      if (d.props?.["data-dsh-ngplus-phrase-copy"] === "1") {
        let p = parent;
        while (p) { if (p.type === "button") ok = false; p = p.__parent; }
        if (parent?.type !== "div") ok = false;
      }
    });
    return ok;
  })(), "");
check("每行复制按钮位于主填入按钮与编辑按钮之间",
  rows.every((r) => {
    const main = rowMain(r); const copy = rowCopy(r); const edit = rowEdit(r);
    if (!main || !copy || !edit) return false;
    const seq = [];
    walk(r, (d) => { if ([main, copy, edit].includes(d)) seq.push(d); });
    return seq[0] === main && seq[1] === copy && seq[2] === edit;
  }), "");

// ============ 2) 点击复制：写入正文、成功提示、不关菜单、不填入、不改统计 ============
console.log("[smoke-phrase-copy] 复制成功：正文 / 提示 / 菜单 / 输入框 / 统计");
const statsBefore = JSON.stringify(readStats() ?? {});
const targetRow = rows.find((r) => textNodes(r)[0] === "标题甲");
const targetBody = rowMain(targetRow).props.title;
clickBtn(rowCopy(targetRow));
await flush();
tree = render();
rows = favRows(tree);

check("剪贴板写入恰为片段正文（不含标题 / 标签）",
  clipboard.writes.length === 1 && clipboard.writes[0] === targetBody,
  JSON.stringify(clipboard.writes));
check("写入内容不是标题", clipboard.writes[0] !== "标题甲", JSON.stringify(clipboard.writes[0]));
check("成功提示 phraseCopied", textNodes(tree).includes("phraseCopied"),
  JSON.stringify(textNodes(tree).filter((c) => typeof c === "string" && c.includes("phrase"))));
check("菜单未关闭：片段搜索框仍在",
  allByAttr(tree, "placeholder").some((d) => d.props.placeholder === "phraseSearchPlaceholder"), "");
check("未填入输入框", draftSets.length === 0, JSON.stringify(draftSets));
check("phraseStats 未变（无新增记录、无计数 / 时间戳变化）",
  JSON.stringify(readStats() ?? {}) === statsBefore, JSON.stringify(readStats()));

// ============ 3) clipboard 失败：失败提示、不抛错、不填、不改统计 ============
console.log("[smoke-phrase-copy] 剪贴板失败降级");
resetInstance();
seedPhrases(SEED);
seedStats({ [statKey("标题乙", "正文乙，用于代码补全")]: { count: 2, lastUsedAt: 1700000000000 } });
tree = await openPhrases();
const statsBeforeFail = JSON.stringify(readStats() ?? {});
clipboard.fail = true;
const failRow = favRows(tree).find((r) => textNodes(r)[0] === "标题乙");
check("失败场景目标行存在", !!failRow, "");
clickBtn(rowCopy(failRow));
await flush();
tree = render();
check("剪贴板不可用时显示 copyFailed 通用失败提示", textNodes(tree).includes("copyFailed"),
  JSON.stringify(textNodes(tree).filter((c) => typeof c === "string" && c.includes("copy"))));
check("失败时未写入剪贴板内容", clipboard.writes.length === 0, JSON.stringify(clipboard.writes));
check("失败时未填入输入框", draftSets.length === 0, JSON.stringify(draftSets));
check("失败时 phraseStats 未变", JSON.stringify(readStats() ?? {}) === statsBeforeFail, JSON.stringify(readStats()));
clipboard.fail = false;

// ============ 4) 搜索 / 标签过滤 / 排序下复制对应可见行 ============
console.log("[smoke-phrase-copy] 过滤与排序状态下复制对应片段");
resetInstance();
seedPhrases(SEED);
seedStats({
  [statKey("标题甲", "正文甲，用于写作润色")]: { count: 1, lastUsedAt: 100 },
  [statKey("标题乙", "正文乙，用于代码补全")]: { count: 5, lastUsedAt: 300 },
  [statKey("标题丙", "正文丙，用于提纲梳理")]: { count: 3, lastUsedAt: 200 }
});
tree = await openPhrases();

// 搜索过滤
const searchInput = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder");
setInputValue(searchInput, "代码补全");
tree = render();
let filtered = favRows(tree);
check("搜索「代码补全」过滤到 1 条", filtered.length === 1, `rows=${filtered.length}`);
const searchBody = rowMain(filtered[0]).props.title;
clickBtn(rowCopy(filtered[0]));
await flush();
tree = render();
check("搜索状态下复制的是过滤后可见行正文", clipboard.writes.at(-1) === searchBody, JSON.stringify(clipboard.writes.at(-1)));
check("搜索复制后菜单仍开", allByAttr(tree, "placeholder").some((d) => d.props.placeholder === "phraseSearchPlaceholder"), "");

// 标签过滤
setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder"), "");
tree = render();
const tagChip = chipRows(tree).find((c) => textNodes(c).join("") === "写作");
clickBtn(tagChip);
tree = render();
filtered = favRows(tree);
check("标签「写作」过滤到 2 条", filtered.length === 2, `rows=${filtered.length}`);
const tagBody = rowMain(filtered[1]).props.title;
clickBtn(rowCopy(filtered[1]));
await flush();
tree = render();
check("标签过滤状态下复制的是对应可见行正文", clipboard.writes.at(-1) === tagBody, JSON.stringify(clipboard.writes.at(-1)));

// 最常用排序：先清掉标签过滤，乙(5) → 丙(3) → 甲(1)
const SORT_KEYS = { default: "phraseSortDefault", recent: "phraseSortRecent", most: "phraseSortMost" };
const allTagChip = chipRows(tree).find((c) => textNodes(c).join("") === "phraseTagAll");
clickBtn(allTagChip);
tree = render();
const mostChip = chipRows(tree).find((c) => textNodes(c).join("") === SORT_KEYS.most);
clickBtn(mostChip);
tree = render();
check("最常用排序：乙 → 丙 → 甲", JSON.stringify(rowTitles(tree)) === JSON.stringify(["标题乙", "标题丙", "标题甲"]),
  JSON.stringify(rowTitles(tree)));
filtered = favRows(tree);
const sortBody = rowMain(filtered[0]).props.title;
clickBtn(rowCopy(filtered[0]));
await flush();
tree = render();
check("排序状态下复制的是排序后首行正文", clipboard.writes.at(-1) === sortBody, JSON.stringify(clipboard.writes.at(-1)));
check("排序未因复制发生变化", JSON.stringify(rowTitles(tree)) === JSON.stringify(["标题乙", "标题丙", "标题甲"]),
  JSON.stringify(rowTitles(tree)));

// ============ 5) 既有行为回归：填入 / 编辑 / 删除 / 排序 ============
console.log("[smoke-phrase-copy] 既有填入 / 编辑 / 删除 / 排序回归");

// 5a 主行填入并记统计
resetInstance();
seedPhrases(SEED);
seedStats({ [statKey("标题甲", "正文甲，用于写作润色")]: { count: 1, lastUsedAt: 100 } });
tree = await openPhrases();
rows = favRows(tree);
const fillBody = rowMain(rows[0]).props.title;
clickBtn(rowMain(rows[0]));
tree = render();
check("主行填入输入框（既有行为不变）", draftSets[0] === fillBody, JSON.stringify(draftSets));
const stats = readStats();
check("主行填入后该片段 count+1、更新 lastUsedAt",
  stats?.[statKey("标题甲", fillBody)]?.count === 2 && typeof stats[statKey("标题甲", fillBody)].lastUsedAt === "number",
  JSON.stringify(stats?.[statKey("标题甲", fillBody)]));

// 5b 编辑打开表单
resetInstance();
seedPhrases(SEED);
tree = await openPhrases();
rows = favRows(tree);
clickBtn(rowEdit(rows[1]));
tree = render();
const formArea = allByAttr(tree, "className").find((d) => String(d.props?.className).includes("ngp-input--area") && d.props?.value !== undefined);
check("编辑按钮打开片段表单（既有行为不变）", !!formArea && formArea.props.value === rowMain(rows[1]).props.title,
  JSON.stringify(formArea?.props?.value));
// 取消表单
const cancelBtn = buttonsByText(tree, "cancel")[0];
clickBtn(cancelBtn);
tree = render();
check("取消后回到片段列表", favRows(tree).length === 3, `rows=${favRows(tree).length}`);

// 5c × 删除
resetInstance();
seedPhrases(SEED);
tree = await openPhrases();
rows = favRows(tree);
clickBtn(rowRemove(rows[2]));
tree = render();
check("× 删除后剩 2 条（既有行为不变）", favRows(tree).length === 2, `rows=${favRows(tree).length}`);
check("片段存储同步删除", readPhrases().length === 2, JSON.stringify(readPhrases().map((p) => p.title)));

// 5d 排序 chips 仍可重排
resetInstance();
seedPhrases(SEED);
seedStats({
  [statKey("标题甲", "正文甲，用于写作润色")]: { count: 1, lastUsedAt: 100 },
  [statKey("标题乙", "正文乙，用于代码补全")]: { count: 5, lastUsedAt: 300 },
  [statKey("标题丙", "正文丙，用于提纲梳理")]: { count: 3, lastUsedAt: 200 }
});
tree = await openPhrases();
const recentChip = chipRows(tree).find((c) => textNodes(c).join("") === SORT_KEYS.recent);
clickBtn(recentChip);
tree = render();
check("最近使用排序：乙(300) → 丙(200) → 甲(100)",
  JSON.stringify(rowTitles(tree)) === JSON.stringify(["标题乙", "标题丙", "标题甲"]), JSON.stringify(rowTitles(tree)));

// ============ 6) 0.8.0 键盘导航口径：复制按钮被收集、非 disabled、未新增全局监听 ============
console.log("[smoke-phrase-copy] 0.8.0 键盘导航回归");
resetInstance();
seedPhrases(SEED);
tree = await openPhrases();

// 与 0.8.0 实现同口径：菜单内所有 button，过滤 disabled
const menuDesc = (() => {
  let found = null;
  walk(tree, (d) => { if (found) return; const cls = String(d.props?.className ?? "").split(/\s+/); if (d.type === "div" && cls.includes("ngp-menu")) found = d; });
  return found;
})();
const allMenuButtons = [];
walk(menuDesc, (d) => { if (d.type === "button") allMenuButtons.push(d); });
const actionable = allMenuButtons.filter((d) => d.props?.disabled !== true);
check("菜单内 button 全部被导航收集（含复制按钮）", actionable.length === allMenuButtons.length,
  `total=${allMenuButtons.length} actionable=${actionable.length}`);
const copyInMenu = allMenuButtons.filter((d) => d.props?.["data-dsh-ngplus-phrase-copy"] === "1");
check("3 个复制按钮均进入可操作列表", copyInMenu.length === 3, `copy=${copyInMenu.length}`);
check("复制按钮不在 disabled 排除集合里", copyInMenu.every((d) => d.props?.disabled !== true), "");
check("未新增全局 keydown 监听（仍由 0.8.0 既有 effect 注册）",
  docListeners.keydown.length === 1, `listeners=${docListeners.keydown.length}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-phrase-copy] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
