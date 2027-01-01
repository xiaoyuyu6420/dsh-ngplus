#!/usr/bin/env node
/**
 * 0.9.0 提示词片段「清空使用统计」smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩 + localStorage 桩，直接加载仓库真实 client.js，
 * 从 conversation.input.left 槽的 QuickMenu 渲染回调真实驱动到片段视图，覆盖：
 *   1) 无任何统计：不渲染清空入口按钮；有统计才渲染入口按钮（data-dsh-ngplus-phrase-stats-clear）
 *   2) 两步确认：首次点击进入确认态（按钮变确认文案、出现取消按钮），统计与次数 span 均不变
 *   3) 取消：恢复初始入口按钮，统计 / 次数显示不变，不出现完成提示
 *   4) 确认：state 与持久化同时清空（localStorage 该键为空对象或缺失），次数 span 全消失，
 *      出现 phraseStatsCleared 提示，入口与取消按钮消失；片段列表不受影响
 *   5) 清空后点主行填入：重新产生 count=1 并显示
 *   6) 清空后最近 / 最常用排序按无统计回退原序；搜索词、标签过滤保留
 *   7) 复制 / 编辑 / 删除按钮回归
 *
 * 用法：
 *   node scripts/smoke-phrase-stats-clear.mjs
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
    return { type: typeof type === "string" ? type : type?.name ?? "Component", props: props ?? {}, children: flat };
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
const PHRASES_KEY = "dsh-ngplus.phrases.v1";
const STATS_KEY = "dsh-ngplus.phraseStats.v1";
const statKey = (title, text) => `${title}\u0000${text}`;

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
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-chip")) out.push(d); });
  return out;
}
function clearButtons(tree) {
  const out = [];
  walk(tree, (d) => { if (d.props?.["data-dsh-ngplus-phrase-stats-clear"] === "1") out.push(d); });
  return out;
}
function usageSpans(tree) {
  const out = [];
  walk(tree, (d) => { if (d.props?.["data-dsh-ngplus-phrase-usage"] === "1") out.push(d); });
  return out;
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
function mainRowBtn(row) {
  let btn = null;
  walk(row, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-fav__main")) btn = d; });
  return btn;
}
function rowTitle(row) { return textNodes(row)[0]; }
function clickBtn(desc) {
  if (typeof desc?.props?.onClick !== "function") throw new Error("按钮没有 onClick");
  desc.props.onClick();
}
function setInputValue(desc, value) {
  if (typeof desc.props?.onChange !== "function") throw new Error("输入框没有 onChange");
  desc.props.onChange({ target: { value } });
}

const t = (key, params) => `${key}${params === undefined ? "" : `|${JSON.stringify(params)}`}`;
function usageCount(span) {
  const raw = (span.children ?? []).find((c) => typeof c === "string");
  if (typeof raw !== "string" || !raw.includes("|")) return undefined;
  try { return JSON.parse(raw.slice(raw.indexOf("|") + 1)).count; } catch { return undefined; }
}

function render() {
  if (!current.instance) current.instance = { hooks: [], effects: [], effectCleanup: [], cursor: 0 };
  current.instance.cursor = 0;
  return quick.render({ sessionId: "smoke-session", t, ctx });
}
function resetInstance() { current.instance = null; draftSets.length = 0; store.clear(); }
function seedPhrases(list) { store.set(PHRASES_KEY, JSON.stringify(list)); }
function seedStats(obj) { store.set(STATS_KEY, JSON.stringify(obj)); }
function readStats() {
  const raw = store.get(STATS_KEY);
  if (raw === null || raw === undefined) return null;
  try { return JSON.parse(raw); } catch { return "BAD_JSON"; }
}
function statKeyCount(stats, title, text) {
  return stats?.[statKey(title, text)]?.count;
}
const SORT_KEYS = { default: "phraseSortDefault", recent: "phraseSortRecent", most: "phraseSortMost" };
function clickSort(tree, mode) {
  const chip = chipRows(tree).find((c) => textNodes(c).join("") === SORT_KEYS[mode]);
  if (!chip) throw new Error(`未找到排序按钮 ${SORT_KEYS[mode]}`);
  clickBtn(chip);
}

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

// ============ 1) 无统计：入口按钮不显示 ============
console.log("[smoke-phrase-stats-clear] 无统计不显示入口");
resetInstance();
seedPhrases([
  { title: "条目甲", text: "正文甲" },
  { title: "条目乙", text: "正文乙" },
  { title: "条目丙", text: "正文丙" }
]);
let tree = await openPhrases();
let rows = favRows(tree);
check("初始渲染 3 条片段", rows.length === 3, `rows=${rows.length}`);
check("无统计时清空入口按钮不渲染", clearButtons(tree).length === 0, `clear=${clearButtons(tree).length}`);
check("无统计时不出现 phraseStatsClear 文案", textNodes(tree).includes("phraseStatsClear") === false);
check("无统计时使用次数 span 总数为 0", usageSpans(tree).length === 0, `usage=${usageSpans(tree).length}`);

// ============ 2) 有统计：显示入口按钮 ============
console.log("[smoke-phrase-stats-clear] 有统计显示入口");
resetInstance();
seedPhrases([
  { title: "条目A", text: "bodyA" },
  { title: "条目B", text: "bodyB" },
  { title: "条目C", text: "bodyC" }
]);
seedStats({
  [statKey("条目A", "bodyA")]: { count: 2, lastUsedAt: 2000 },
  [statKey("条目B", "bodyB")]: { count: 1, lastUsedAt: 1000 }
  // 条目C 无记录
});
tree = await openPhrases();
rows = favRows(tree);
const entryBtns = clearButtons(tree);
check("有统计时清空入口按钮存在", entryBtns.length === 1, `clear=${entryBtns.length}`);
check("入口按钮带 data-dsh-ngplus-phrase-stats-clear=\"1\"",
  entryBtns.every((b) => b.props?.["data-dsh-ngplus-phrase-stats-clear"] === "1"));
check("入口按钮为普通 button（非 chip / 非行主按钮）",
  entryBtns.every((b) => b.type === "button" && String(b.props?.className).includes("ngp-tbtn")));
check("入口按钮文本为 phraseStatsClear", textNodes(entryBtns[0]).includes("phraseStatsClear"));
check("确认态之前不出现取消按钮", buttonsByText(tree, "cancel").length === 0);
check("有统计时使用次数 span 总数 = 2（C 无记录不显示）", usageSpans(tree).length === 2, `usage=${usageSpans(tree).length}`);

// ============ 3) 首次点击进入确认态：统计与显示均不变 ============
console.log("[smoke-phrase-stats-clear] 首次点击进入确认态");
clickBtn(entryBtns[0]);
tree = render();
let confirmBtns = clearButtons(tree);
check("确认态按钮仍带数据属性", confirmBtns.length === 1 && confirmBtns[0].props?.["data-dsh-ngplus-phrase-stats-clear"] === "1");
check("确认态按钮文本变为 phraseStatsClearConfirm", textNodes(confirmBtns[0]).includes("phraseStatsClearConfirm"));
check("确认态出现取消按钮", buttonsByText(tree, "cancel").length === 1, `cancel=${buttonsByText(tree, "cancel").length}`);
let stats = readStats();
check("进入确认态后存储统计仍为 2 个键（未清空）",
  stats !== null && stats !== "BAD_JSON" && Object.keys(stats).length === 2, JSON.stringify(Object.keys(stats ?? {})));
check("进入确认态后次数 span 仍为 2（未消失）", usageSpans(tree).length === 2, `usage=${usageSpans(tree).length}`);
check("确认态之前不出现 phraseStatsCleared 完成提示", !textNodes(tree).includes("phraseStatsCleared"));

// ============ 4) 取消：恢复初始，统计不变 ============
console.log("[smoke-phrase-stats-clear] 取消不改统计");
clickBtn(buttonsByText(tree, "cancel")[0]);
tree = render();
const afterCancel = clearButtons(tree);
check("取消后恢复入口按钮文本 phraseStatsClear",
  afterCancel.length === 1 && textNodes(afterCancel[0]).includes("phraseStatsClear"));
check("取消后取消按钮消失", buttonsByText(tree, "cancel").length === 0);
stats = readStats();
check("取消后存储统计仍为 2 个键", Object.keys(stats ?? {}).length === 2, JSON.stringify(Object.keys(stats ?? {})));
check("取消后次数 span 仍为 2", usageSpans(tree).length === 2, `usage=${usageSpans(tree).length}`);

// ============ 5) 确认：清空 state 与持久化，次数 span 全消失 ============
console.log("[smoke-phrase-stats-clear] 确认清空");
clickBtn(clearButtons(tree)[0]); // 进入确认态
tree = render();
clickBtn(clearButtons(tree)[0]); // 确认清空
tree = render();
stats = readStats();
check("确认后存储统计为空对象（或键已删除）",
  stats === null || (stats !== "BAD_JSON" && Object.keys(stats).length === 0), JSON.stringify(stats));
check("确认后使用次数 span 全部消失", usageSpans(tree).length === 0, `usage=${usageSpans(tree).length}`);
check("确认后出现 phraseStatsCleared 完成提示", textNodes(tree).includes("phraseStatsCleared"));
check("确认后入口按钮消失", clearButtons(tree).length === 0);
check("确认后取消按钮消失", buttonsByText(tree, "cancel").length === 0);
rows = favRows(tree);
check("清空统计不影响片段列表（仍 3 条）", rows.length === 3, `rows=${rows.length}`);

// ============ 6) 清空后点填入：重新产生 count=1 并显示 ============
console.log("[smoke-phrase-stats-clear] 清空后重新计数");
tree = render(); // 菜单在清空后仍处于片段视图，直接重渲染即可
rows = favRows(tree);
const mainA = mainRowBtn(rows.find((r) => rowTitle(r) === "条目A"));
clickBtn(mainA);
check("点条目A 填入当前输入框（旧行为回归）", draftSets[0] === "bodyA", JSON.stringify(draftSets));
tree = await openPhrases();
rows = favRows(tree);
stats = readStats();
check("重新填入后存储 A count=1", statKeyCount(stats, "条目A", "bodyA") === 1, JSON.stringify(stats?.[statKey("条目A", "bodyA")]));
check("重新填入后行内显示 count=1", usageSpans(tree).length === 1 && usageCount(usageSpans(tree)[0]) === 1,
  JSON.stringify(usageSpans(tree).map(usageCount)));

// ============ 7) 清空后排序回退原序；搜索 / 标签过滤保留 ============
console.log("[smoke-phrase-stats-clear] 清空后排序回退与过滤保留");
resetInstance();
seedPhrases([
  { title: "写A", text: "bodyA", tags: ["写作"] },
  { title: "写B", text: "bodyB", tags: ["写作"] },
  { title: "代C", text: "bodyC", tags: ["代码"] }
]);
seedStats({
  [statKey("写A", "bodyA")]: { count: 5, lastUsedAt: 1000 },
  [statKey("写B", "bodyB")]: { count: 3, lastUsedAt: 3000 },
  [statKey("代C", "bodyC")]: { count: 2, lastUsedAt: 200 }
});
tree = await openPhrases();
clickSort(tree, "recent");
tree = render();
check("有统计最近顺序为 B(3000) → A(1000) → C(200)",
  JSON.stringify(favRows(tree).map(rowTitle)) === JSON.stringify(["写B", "写A", "代C"]),
  JSON.stringify(favRows(tree).map(rowTitle)));
clickSort(tree, "most");
tree = render();
check("有统计最常用顺序为 A(5) → B(3) → C(2)",
  JSON.stringify(favRows(tree).map(rowTitle)) === JSON.stringify(["写A", "写B", "代C"]),
  JSON.stringify(favRows(tree).map(rowTitle)));
// 清空统计
clickBtn(clearButtons(tree)[0]);
tree = render();
clickBtn(clearButtons(tree)[0]);
tree = render();
check("清空后存储为空", readStats() === null || Object.keys(readStats() ?? {}).length === 0);
clickSort(tree, "recent");
tree = render();
check("清空后最近使用回退原序 A → B → C",
  JSON.stringify(favRows(tree).map(rowTitle)) === JSON.stringify(["写A", "写B", "代C"]),
  JSON.stringify(favRows(tree).map(rowTitle)));
clickSort(tree, "most");
tree = render();
check("清空后最常用回退原序 A → B → C",
  JSON.stringify(favRows(tree).map(rowTitle)) === JSON.stringify(["写A", "写B", "代C"]),
  JSON.stringify(favRows(tree).map(rowTitle)));
// 搜索过滤保留
const searchInput = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder");
setInputValue(searchInput, "bodyB");
tree = render();
check("清空后搜索 bodyB 仍只剩 B",
  JSON.stringify(favRows(tree).map(rowTitle)) === JSON.stringify(["写B"]),
  JSON.stringify(favRows(tree).map(rowTitle)));
setInputValue(searchInput, "");
tree = render();
// 标签过滤保留
const tagChip = chipRows(tree).find((c) => textNodes(c).join("") === "代码");
clickBtn(tagChip);
tree = render();
check("清空后标签「代码」过滤仍只剩 C",
  JSON.stringify(favRows(tree).map(rowTitle)) === JSON.stringify(["代C"]),
  JSON.stringify(favRows(tree).map(rowTitle)));

// ============ 8) 复制 / 编辑 / 删除按钮回归 ============
console.log("[smoke-phrase-stats-clear] 既有按钮回归");
resetInstance();
seedPhrases([
  { title: "留A", text: "bodyA" },
  { title: "留B", text: "bodyB" }
]);
seedStats({
  [statKey("留A", "bodyA")]: { count: 4, lastUsedAt: 100 },
  [statKey("留B", "bodyB")]: { count: 2, lastUsedAt: 200 }
});
tree = await openPhrases();
rows = favRows(tree);
check("清空前每条都有复制 / 编辑 / 删除按钮",
  rows.every((r) => rowCopy(r) !== null && rowEdit(r) !== null && rowRemove(r) !== null));
// 复制不增统计
clickBtn(rowCopy(rows[0]));
tree = render();
stats = readStats();
check("复制后存储 A count 仍为 4（复制不计统计）", statKeyCount(stats, "留A", "bodyA") === 4,
  JSON.stringify(stats?.[statKey("留A", "bodyA")]));
// 清空后编辑入口仍可用
clickBtn(clearButtons(tree)[0]);
tree = render();
clickBtn(clearButtons(tree)[0]);
tree = render();
rows = favRows(tree);
check("清空后复制 / 编辑 / 删除按钮仍在",
  rows.every((r) => rowCopy(r) !== null && rowEdit(r) !== null && rowRemove(r) !== null));
clickBtn(rowRemove(rows[0]));
tree = render();
check("删除后剩 1 条（旧行为回归）", favRows(tree).length === 1, `rows=${favRows(tree).length}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-phrase-stats-clear] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
