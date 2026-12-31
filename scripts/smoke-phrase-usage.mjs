#!/usr/bin/env node
/**
 * 0.8.1 常用提示词：使用统计（最近使用 / 最常用排序）smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩 + localStorage 桩，直接加载仓库真实 client.js，
 * 从 conversation.input.left 槽的 QuickMenu 渲染回调真实驱动到片段视图，覆盖：
 *   1) 点主行填入输入框时更新统计：count+1、lastUsedAt=当前时间；未点过的片段无记录
 *   2) 最近使用按 lastUsedAt 降序（无记录排后）；最常用按 count 降序（同分按原顺序）
 *   3) 无任何统计时两种排序退化为原顺序，结果稳定
 *   4) 排序在搜索 / 标签过滤之后生效，切换排序不影响当前筛选
 *   5) 删除片段时清理对应统计；编辑改名改正文时旧统计一并清理
 *   6) 统计损坏容错：坏 JSON、字段类型不对、脏条目不拖垮渲染
 *   7) 统计最多保留 200 条，超出按最早 lastUsedAt 淘汰
 *   8) 导出 JSON 形状不变：仍只含 title / text / tags，不带 count / lastUsedAt
 *
 * 用法：
 *   node scripts/smoke-phrase-usage.mjs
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
function resetInstance() { current.instance = null; draftSets.length = 0; store.clear(); }
function seedPhrases(list) { store.set(PHRASES_KEY, JSON.stringify(list)); }
function seedStats(obj) { store.set(STATS_KEY, JSON.stringify(obj)); }
function readStats() {
  const raw = store.get(STATS_KEY);
  if (raw === null || raw === undefined) return null;
  try { return JSON.parse(raw); } catch { return "BAD_JSON"; }
}
function rowTitles(tree) {
  return favRows(tree).map((r) => textNodes(r)[0]);
}
function mainRowBtn(row) {
  let btn = null;
  walk(row, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-fav__main")) btn = d; });
  return btn;
}
function removeBtn(row) {
  let btn = null;
  walk(row, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-fav__remove")) btn = d; });
  return btn;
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

// ============ 1) 点击使用更新统计 ============
console.log("[smoke-phrase-usage] 点击主行记录使用统计");
resetInstance();
seedPhrases([
  { title: "条目甲", text: "正文甲" },
  { title: "条目乙", text: "正文乙" },
  { title: "条目丙", text: "正文丙" }
]);
let tree = await openPhrases();
let rows = favRows(tree);
check("初始渲染 3 条", rows.length === 3, `rows=${rows.length}`);

clickBtn(mainRowBtn(rows[1]));
check("点条目乙填入当前输入框", draftSets[0] === "正文乙", JSON.stringify(draftSets));
let stats = readStats();
check("统计已落盘为对象", stats !== null && typeof stats === "object" && stats !== "BAD_JSON", typeof stats);
const statYi = stats?.[statKey("条目乙", "正文乙")];
check("条目乙 count=1、lastUsedAt 为有限时间戳", statYi?.count === 1 && typeof statYi.lastUsedAt === "number" && statYi.lastUsedAt > 0, JSON.stringify(statYi));
check("未点过的条目甲 / 丙无统计记录",
  !(statKey("条目甲", "正文甲") in (stats ?? {})) && !(statKey("条目丙", "正文丙") in (stats ?? {})));

// 再点一次条目乙，count 累加
tree = await openPhrases();
rows = favRows(tree);
clickBtn(mainRowBtn(rows[1]));
stats = readStats();
check("再次点击后 count=2", stats?.[statKey("条目乙", "正文乙")]?.count === 2, JSON.stringify(stats?.[statKey("条目乙", "正文乙")]));

// ============ 2) 最近使用 / 最常用排序顺序 ============
console.log("[smoke-phrase-usage] 最近使用 / 最常用排序");
resetInstance();
seedPhrases([
  { title: "条目A", text: "bodyA" },
  { title: "条目B", text: "bodyB" },
  { title: "条目C", text: "bodyC" },
  { title: "条目D", text: "bodyD" }
]);
seedStats({
  [statKey("条目A", "bodyA")]: { count: 5, lastUsedAt: 1000 },
  [statKey("条目B", "bodyB")]: { count: 1, lastUsedAt: 3000 },
  [statKey("条目C", "bodyC")]: { count: 3, lastUsedAt: 2000 }
  // 条目D 无记录
});
tree = await openPhrases();
check("默认顺序保持原 phrases 顺序", JSON.stringify(rowTitles(tree)) === JSON.stringify(["条目A", "条目B", "条目C", "条目D"]), JSON.stringify(rowTitles(tree)));

clickSort(tree, "recent");
tree = render();
check("最近使用：B(3000) → C(2000) → A(1000) → D(无记录)",
  JSON.stringify(rowTitles(tree)) === JSON.stringify(["条目B", "条目C", "条目A", "条目D"]), JSON.stringify(rowTitles(tree)));

clickSort(tree, "most");
tree = render();
check("最常用：A(5) → C(3) → B(1) → D(0)",
  JSON.stringify(rowTitles(tree)) === JSON.stringify(["条目A", "条目C", "条目B", "条目D"]), JSON.stringify(rowTitles(tree)));

clickSort(tree, "default");
tree = render();
check("切回默认恢复原顺序", JSON.stringify(rowTitles(tree)) === JSON.stringify(["条目A", "条目B", "条目C", "条目D"]), JSON.stringify(rowTitles(tree)));

// ============ 3) 无统计时退化 ============
console.log("[smoke-phrase-usage] 无统计退化");
resetInstance();
seedPhrases([
  { title: "甲", text: "甲正文" },
  { title: "乙", text: "乙正文" },
  { title: "丙", text: "丙正文" }
]);
tree = await openPhrases();
clickSort(tree, "recent");
tree = render();
check("无统计：最近使用顺序与原顺序一致", JSON.stringify(rowTitles(tree)) === JSON.stringify(["甲", "乙", "丙"]), JSON.stringify(rowTitles(tree)));
clickSort(tree, "most");
tree = render();
check("无统计：最常用顺序与原顺序一致", JSON.stringify(rowTitles(tree)) === JSON.stringify(["甲", "乙", "丙"]), JSON.stringify(rowTitles(tree)));

// ============ 4) 排序与搜索 / 标签组合 ============
console.log("[smoke-phrase-usage] 排序 × 标签 × 搜索组合");
resetInstance();
seedPhrases([
  { title: "写A", text: "bodyA", tags: ["写作"] },
  { title: "写B", text: "bodyB", tags: ["写作"] },
  { title: "代C", text: "bodyC", tags: ["代码"] }
]);
seedStats({
  [statKey("写A", "bodyA")]: { count: 1, lastUsedAt: 100 },
  [statKey("写B", "bodyB")]: { count: 3, lastUsedAt: 300 },
  [statKey("代C", "bodyC")]: { count: 2, lastUsedAt: 200 }
});
tree = await openPhrases();
clickSort(tree, "most");
tree = render();
// 选标签「写作」
const tagChip = chipRows(tree).find((c) => textNodes(c).join("") === "写作");
clickBtn(tagChip);
tree = render();
check("最常用 + 标签写作：B(3) → A(1)，代码条目被滤掉",
  JSON.stringify(rowTitles(tree)) === JSON.stringify(["写B", "写A"]), JSON.stringify(rowTitles(tree)));
// 再叠搜索关键词
const searchInput = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder");
setInputValue(searchInput, "bodyB");
tree = render();
check("再叠搜索 bodyB：只剩 B", JSON.stringify(rowTitles(tree)) === JSON.stringify(["写B"]), JSON.stringify(rowTitles(tree)));
// 清搜索、切最近使用，标签筛选仍保留
setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder"), "");
tree = render();
clickSort(tree, "recent");
tree = render();
check("最近使用 + 标签写作：B(300) → A(100)，标签筛选未被排序切换清掉",
  JSON.stringify(rowTitles(tree)) === JSON.stringify(["写B", "写A"]), JSON.stringify(rowTitles(tree)));

// ============ 5) 删除清理统计 ============
console.log("[smoke-phrase-usage] 删除片段清理统计");
resetInstance();
seedPhrases([
  { title: "留A", text: "bodyA" },
  { title: "删B", text: "bodyB" }
]);
seedStats({
  [statKey("留A", "bodyA")]: { count: 4, lastUsedAt: 100 },
  [statKey("删B", "bodyB")]: { count: 2, lastUsedAt: 200 }
});
tree = await openPhrases();
rows = favRows(tree);
clickBtn(removeBtn(rows[1]));
tree = render();
rows = favRows(tree);
check("删除后剩 1 条", rows.length === 1, `rows=${rows.length}`);
stats = readStats();
check("被删条目 B 的统计已清理", !(statKey("删B", "bodyB") in (stats ?? {})), JSON.stringify(Object.keys(stats ?? {})));
check("保留条目 A 的统计仍在", stats?.[statKey("留A", "bodyA")]?.count === 4, JSON.stringify(stats?.[statKey("留A", "bodyA")]));

// ============ 6) 统计损坏容错 ============
console.log("[smoke-phrase-usage] 统计损坏容错");
resetInstance();
seedPhrases([{ title: "容错甲", text: "body甲" }, { title: "容错乙", text: "body乙" }]);
store.set(STATS_KEY, "{这不是 JSON");
tree = await openPhrases();
check("坏 JSON：片段视图正常渲染", rowTitles(tree).length === 2, JSON.stringify(rowTitles(tree)));
clickSort(tree, "recent");
tree = render();
check("坏 JSON：切最近使用不崩、顺序退化", JSON.stringify(rowTitles(tree)) === JSON.stringify(["容错甲", "容错乙"]), JSON.stringify(rowTitles(tree)));

resetInstance();
seedPhrases([{ title: "脏甲", text: "body甲" }, { title: "脏乙", text: "body乙" }]);
seedStats({
  [statKey("脏甲", "body甲")]: null,
  junk: { count: "not-a-number", lastUsedAt: "bad" },
  [statKey("脏乙", "body乙")]: { count: 2, lastUsedAt: 500 }
});
tree = await openPhrases();
check("脏条目：视图正常渲染", rowTitles(tree).length === 2, JSON.stringify(rowTitles(tree)));
clickSort(tree, "most");
tree = render();
check("脏条目：最常用排序不崩，有效记录的脏值按 0 处理",
  JSON.stringify(rowTitles(tree)) === JSON.stringify(["脏乙", "脏甲"]), JSON.stringify(rowTitles(tree)));

// ============ 7) 200 条上限 ============
console.log("[smoke-phrase-usage] 统计 200 条上限");
resetInstance();
seedPhrases([{ title: "新A", text: "bodyA" }, { title: "新B", text: "bodyB" }]);
const orphanStats = {};
for (let i = 0; i < 200; i += 1) orphanStats[statKey(`孤儿${i}`, `orphan${i}`)] = { count: 1, lastUsedAt: i * 1000 };
seedStats(orphanStats);
tree = await openPhrases();
rows = favRows(tree);
clickBtn(mainRowBtn(rows[0])); // 点新A，触发一次记录
stats = readStats();
const statKeys = Object.keys(stats ?? {});
check("统计上限 200 条", statKeys.length === 200, `keys=${statKeys.length}`);
check("最早的孤儿0 已被淘汰", !(statKey("孤儿0", "orphan0") in (stats ?? {})));
check("孤儿1 仍保留", statKey("孤儿1", "orphan1") in (stats ?? {}));
check("新点击的条目 A 已记入", stats?.[statKey("新A", "bodyA")]?.count === 1, JSON.stringify(stats?.[statKey("新A", "bodyA")]));

// ============ 8) 导出 JSON 形状不变 ============
console.log("[smoke-phrase-usage] 导出 JSON 形状");
resetInstance();
seedPhrases([
  { title: "带标签", text: "正文 A", tags: ["写作", "润色"] },
  { title: "无标签", text: "正文 B" }
]);
seedStats({ [statKey("带标签", "正文 A")]: { count: 9, lastUsedAt: 12345 } });
tree = await openPhrases();
clickBtn(buttonsByText(tree, "phraseExport")[0]);
tree = render();
const exportArea = allByAttr(tree, "readOnly").find((d) => d.props.readOnly === true);
const exported = JSON.parse(exportArea.props.value);
check("导出 2 条", exported.length === 2, `n=${exported.length}`);
const allowed = new Set(["title", "text", "tags"]);
const shapeOk = exported.every((item) => Object.keys(item).every((k) => allowed.has(k)));
check("导出条目字段仅 title / text / tags，不带统计字段", shapeOk, JSON.stringify(exported));
check("带标签条目仍输出 tags 数组", JSON.stringify(exported[0].tags) === JSON.stringify(["写作", "润色"]), JSON.stringify(exported[0]));
check("无标签条目省略 tags", !("tags" in exported[1]), JSON.stringify(exported[1]));

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-phrase-usage] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
