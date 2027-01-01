#!/usr/bin/env node
/**
 * 0.8.9 提示词片段行显示使用次数 smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩 + localStorage 桩，直接加载仓库真实 client.js，
 * 从 conversation.input.left 槽的 QuickMenu 渲染回调真实驱动到片段视图，覆盖：
 *   1) 无统计 / count≤0 / 脏条目：不渲染使用次数 span，不留占位
 *   2) count=1 / 2 / 多位数：行内使用次数文案正确，属性 data-dsh-ngplus-phrase-usage="1"
 *   3) 使用次数 span 是 span（非 button），位于主按钮 ngp-fav__main 内部，不嵌套 button
 *   4) 点主行填入：count+1 后即时重渲染显示更新；复制不增 count、不改显示
 *   5) 编辑改标题 / 正文：旧统计被清理，新行不再显示旧次数；删除后次数 span 消失
 *   6) 搜索 / 标签过滤 / 排序下，显示的次数属于当前可见片段（归属正确）
 *   7) 既有行为回归：填入 draft、复制 / 编辑 / 删除按钮、排序 chips 不受影响
 *
 * 用法：
 *   node scripts/smoke-phrase-usage-display.mjs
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
function contains(desc, target) {
  if (desc === target) return true;
  for (const c of desc.children ?? []) if (contains(c, target)) return true;
  return false;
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

// t 桩返回 `phraseUsedCount|{"count":N}`；解析出行内显示的次数
const t = (key, params) => `${key}${params === undefined ? "" : `|${JSON.stringify(params)}`}`;
function usageCount(span) {
  const raw = (span.children ?? []).find((c) => typeof c === "string");
  if (typeof raw !== "string" || !raw.includes("|")) return undefined;
  try { return JSON.parse(raw.slice(raw.indexOf("|") + 1)).count; } catch { return undefined; }
}
function usageSpans(tree) {
  const out = [];
  walk(tree, (d) => { if (d.props?.["data-dsh-ngplus-phrase-usage"] === "1") out.push(d); });
  return out;
}
function usageSpanIn(row) {
  let found = null;
  walk(row, (d) => { if (d.props?.["data-dsh-ngplus-phrase-usage"] === "1") found = d; });
  return found;
}
function mainRowBtn(row) {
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
function rowTitle(row) { return textNodes(row)[0]; }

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
function readPhrases() {
  const raw = store.get(PHRASES_KEY);
  if (raw === null) return [];
  try { return JSON.parse(raw); } catch { return []; }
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

// ============ 1) 无统计：不渲染使用次数 span ============
console.log("[smoke-phrase-usage-display] 无统计不显示");
resetInstance();
seedPhrases([
  { title: "条目甲", text: "正文甲" },
  { title: "条目乙", text: "正文乙" },
  { title: "条目丙", text: "正文丙" }
]);
let tree = await openPhrases();
let rows = favRows(tree);
check("初始渲染 3 条", rows.length === 3, `rows=${rows.length}`);
check("无统计时使用次数 span 总数为 0", usageSpans(tree).length === 0, `usage=${usageSpans(tree).length}`);
check("每条主按钮内都没有使用次数 span",
  rows.every((r) => usageSpanIn(r) === null), JSON.stringify(rows.map(rowTitle)));

// ============ 2) count=1 / 2 / 多位数：显示正确，结构合法 ============
console.log("[smoke-phrase-usage-display] 次数显示与结构");
resetInstance();
seedPhrases([
  { title: "条目A", text: "bodyA" },
  { title: "条目B", text: "bodyB" },
  { title: "条目C", text: "bodyC" },
  { title: "条目D", text: "bodyD" }
]);
seedStats({
  [statKey("条目A", "bodyA")]: { count: 1, lastUsedAt: 1000 },
  [statKey("条目B", "bodyB")]: { count: 2, lastUsedAt: 2000 },
  [statKey("条目C", "bodyC")]: { count: 128, lastUsedAt: 3000 }
  // 条目D 无记录
});
tree = await openPhrases();
rows = favRows(tree);
check("使用次数 span 总数 = 3（D 无记录不显示）", usageSpans(tree).length === 3, `usage=${usageSpans(tree).length}`);

const byTitle = Object.fromEntries(rows.map((r) => [rowTitle(r), r]));
const spanA = usageSpanIn(byTitle["条目A"]);
const spanB = usageSpanIn(byTitle["条目B"]);
const spanC = usageSpanIn(byTitle["条目C"]);
const spanD = usageSpanIn(byTitle["条目D"]);
check("条目A 显示 count=1", usageCount(spanA) === 1, String(usageCount(spanA)));
check("条目B 显示 count=2", usageCount(spanB) === 2, String(usageCount(spanB)));
check("条目C 显示多位数 count=128", usageCount(spanC) === 128, String(usageCount(spanC)));
check("条目D 无使用次数 span", spanD === null);

check("使用次数 span 均带 data-dsh-ngplus-phrase-usage=\"1\"",
  usageSpans(tree).every((s) => s.props?.["data-dsh-ngplus-phrase-usage"] === "1"));
check("使用次数 span 是 span 元素（非 button）",
  usageSpans(tree).every((s) => s.type === "span" && s.type !== "button"));
check("使用次数 span 位于主按钮 ngp-fav__main 内部",
  rows.every((r) => {
    const u = usageSpanIn(r);
    return u === null || contains(mainRowBtn(r), u);
  }));
check("使用次数 span 内部不再嵌套 button",
  usageSpans(tree).every((s) => (() => { let nested = false; walk(s, (d) => { if (d.type === "button") nested = true; }); return !nested; })()));

// ============ 3) 点主行填入：count+1 后即时重渲染更新 ============
console.log("[smoke-phrase-usage-display] 填入后即时 +1 刷新");
const mainA = mainRowBtn(byTitle["条目A"]);
clickBtn(mainA);
check("点条目A 填入当前输入框（旧行为回归）", draftSets[0] === "bodyA", JSON.stringify(draftSets));
// 点主行会 close() 关闭菜单，重新打开片段视图才能看到即时刷新后的显示
tree = await openPhrases();
rows = favRows(tree);
check("填入后 A 的显示次数即时变为 2", usageCount(usageSpanIn(rows.find((r) => rowTitle(r) === "条目A"))) === 2,
  JSON.stringify(usageSpans(tree).map(usageCount)));
let stats = readStats();
check("存储中 A count=2", stats?.[statKey("条目A", "bodyA")]?.count === 2, JSON.stringify(stats?.[statKey("条目A", "bodyA")]));
check("B 显示次数仍为 2 未受影响", usageCount(usageSpanIn(rows.find((r) => rowTitle(r) === "条目B"))) === 2);

// ============ 4) 复制不增 count、不改显示 ============
console.log("[smoke-phrase-usage-display] 复制不增加次数");
const copyC = rowCopy(rows.find((r) => rowTitle(r) === "条目C"));
clickBtn(copyC);
tree = render();
rows = favRows(tree);
stats = readStats();
check("复制后 C 存储 count 仍为 128", stats?.[statKey("条目C", "bodyC")]?.count === 128,
  JSON.stringify(stats?.[statKey("条目C", "bodyC")]));
check("复制后 C 显示次数仍为 128", usageCount(usageSpanIn(rows.find((r) => rowTitle(r) === "条目C"))) === 128);

// ============ 5) 编辑改正文：旧统计清理，新行不显示旧次数 ============
console.log("[smoke-phrase-usage-display] 编辑清理旧统计");
resetInstance();
seedPhrases([
  { title: "留A", text: "bodyA" },
  { title: "留B", text: "bodyB" }
]);
seedStats({
  [statKey("留A", "bodyA")]: { count: 6, lastUsedAt: 100 },
  [statKey("留B", "bodyB")]: { count: 4, lastUsedAt: 200 }
});
tree = await openPhrases();
rows = favRows(tree);
clickBtn(rowEdit(rows[0]));
tree = render();
const formArea = allByAttr(tree, "className").find((d) => String(d.props?.className).includes("ngp-input--area") && d.props?.value !== undefined);
check("编辑按钮打开片段表单（旧行为回归）", !!formArea && formArea.props.value === "bodyA", JSON.stringify(formArea?.props?.value));
setInputValue(formArea, "bodyA-改后");
tree = render(); // onChange 后重渲染，让保存按钮闭包读到最新 phraseForm
clickBtn(buttonsByText(tree, "phraseSave")[0]);
tree = render();
rows = favRows(tree);
check("保存后仍为 2 条", rows.length === 2, `rows=${rows.length}`);
const editedRow = rows.find((r) => rowTitle(r) === "留A");
check("改正文后该行不再显示旧次数", usageSpanIn(editedRow) === null);
stats = readStats();
check("旧 key（留A/bodyA）统计已被清理", !(statKey("留A", "bodyA") in (stats ?? {})), JSON.stringify(Object.keys(stats ?? {})));
check("未改动的留B 统计仍在且显示次数为 4",
  stats?.[statKey("留B", "bodyB")]?.count === 4 &&
  usageCount(usageSpanIn(rows.find((r) => rowTitle(r) === "留B"))) === 4);

// ============ 6) 删除后次数 span 消失 ============
console.log("[smoke-phrase-usage-display] 删除清理统计与显示");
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
const usageBefore = usageSpans(tree).length;
clickBtn(rowRemove(rows[1]));
tree = render();
rows = favRows(tree);
check("删除后剩 1 条（旧行为回归）", rows.length === 1, `rows=${rows.length}`);
check("删除后使用次数 span 减少为 1", usageSpans(tree).length === usageBefore - 1, `before=${usageBefore} after=${usageSpans(tree).length}`);
stats = readStats();
check("被删条目 B 的统计已清理", !(statKey("删B", "bodyB") in (stats ?? {})), JSON.stringify(Object.keys(stats ?? {})));
check("保留条目 A 显示次数仍为 4", usageCount(usageSpanIn(rows[0])) === 4);

// ============ 7) 搜索 / 标签 / 排序下归属正确 ============
console.log("[smoke-phrase-usage-display] 过滤与排序下次数归属");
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
// 标签过滤「写作」
const tagChip = chipRows(tree).find((c) => textNodes(c).join("") === "写作");
clickBtn(tagChip);
tree = render();
rows = favRows(tree);
check("标签写作过滤后剩 A、B 两条", JSON.stringify(rows.map(rowTitle)) === JSON.stringify(["写A", "写B"]),
  JSON.stringify(rows.map(rowTitle)));
check("标签过滤后次数归属：A=1、B=3",
  usageCount(usageSpanIn(rows.find((r) => rowTitle(r) === "写A"))) === 1 &&
  usageCount(usageSpanIn(rows.find((r) => rowTitle(r) === "写B"))) === 3);
// 叠加搜索 bodyB
const searchInput = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder");
setInputValue(searchInput, "bodyB");
tree = render();
rows = favRows(tree);
check("搜索 bodyB 后只剩 B", JSON.stringify(rows.map(rowTitle)) === JSON.stringify(["写B"]), JSON.stringify(rows.map(rowTitle)));
check("搜索后显示次数属于 B（=3）", usageCount(usageSpanIn(rows[0])) === 3);
// 清搜索，切最常用排序，归属仍正确
setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "phraseSearchPlaceholder"), "");
tree = render();
clickSort(tree, "most");
tree = render();
rows = favRows(tree);
check("最常用 + 标签写作：B(3) → A(1)（旧排序规则回归）",
  JSON.stringify(rows.map(rowTitle)) === JSON.stringify(["写B", "写A"]), JSON.stringify(rows.map(rowTitle)));
check("排序后次数归属：B=3、A=1",
  usageCount(usageSpanIn(rows.find((r) => rowTitle(r) === "写B"))) === 3 &&
  usageCount(usageSpanIn(rows.find((r) => rowTitle(r) === "写A"))) === 1);

// ============ 8) 边界：count=0 / 脏条目不显示；既有按钮回归 ============
console.log("[smoke-phrase-usage-display] 脏条目与既有按钮回归");
resetInstance();
seedPhrases([
  { title: "零次甲", text: "body甲" },
  { title: "脏乙", text: "body乙" },
  { title: "正常丙", text: "body丙" }
]);
seedStats({
  [statKey("零次甲", "body甲")]: { count: 0, lastUsedAt: 100 },
  [statKey("脏乙", "body乙")]: { count: "not-a-number", lastUsedAt: "bad" },
  junk: null,
  [statKey("正常丙", "body丙")]: { count: 5, lastUsedAt: 300 }
});
tree = await openPhrases();
rows = favRows(tree);
check("脏条目场景正常渲染 3 条", rows.length === 3, `rows=${rows.length}`);
check("零次 / 脏乙均不显示次数 span",
  usageSpanIn(rows.find((r) => rowTitle(r) === "零次甲")) === null &&
  usageSpanIn(rows.find((r) => rowTitle(r) === "脏乙")) === null);
check("正常丙显示次数 5", usageCount(usageSpanIn(rows.find((r) => rowTitle(r) === "正常丙"))) === 5);
check("既有复制 / 编辑 / 删除按钮仍在（旧行为回归）",
  rows.every((r) => rowCopy(r) !== null && rowEdit(r) !== null && rowRemove(r) !== null));

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-phrase-usage-display] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
