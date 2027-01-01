#!/usr/bin/env node
/**
 * 0.8.5 收藏消息「一键复制正文」smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩 + localStorage / clipboard / 监听桩，直接加载仓库真实 client.js，
 * 从 conversation.input.left 槽的 QuickMenu 渲染回调真实驱动到「收藏的消息」视图，覆盖：
 *   1) 每条收藏行都有复制按钮：class ngp-tbtn、data-dsh-ngplus-fav-copy="1"、
 *      title 与 aria-label 同为 phraseCopy，且是行容器 div 的直接子元素（不嵌套在 button 内），
 *      位置在主填入按钮与 0.8.2「存为片段」按钮之间
 *   2) 点击复制：剪贴板内容恰为收藏正文 fav.text（不含轮次 / 会话短 id 前缀）；成功提示 favCopied
 *   3) 复制不关闭菜单、不填入输入框、不改变收藏条数 / 顺序 / 存储内容
 *   4) clipboard 失败时显示 copyFailed 通用失败提示，不抛异常、不写入剪贴板、不改收藏状态
 *   5) 收藏搜索过滤后，复制的是当前可见行对应的正文
 *   6) 既有行为回归：0.8.2「存为片段」仍追加片段且不关菜单；主行填入仍写输入框；× 移除仍同步存储；
 *      0.8.0 键盘导航收集口径（普通 button、可聚焦、非 disabled 即纳入），未新增全局监听
 *
 * 用法：
 *   node scripts/smoke-fav-copy.mjs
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
const FAVORITES_KEY = "dsh-ngplus.favorites.v1";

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
  walk(row, (d) => { if (d.props?.["data-dsh-ngplus-fav-copy"] === "1") btn = d; });
  return btn;
}
function rowSave(row) {
  let btn = null;
  walk(row, (d) => { if (d.props?.["data-dsh-ngplus-fav-to-phrase"] === "1") btn = d; });
  return btn;
}
function rowRemove(row) {
  let btn = null;
  walk(row, (d) => { if (String(d.props?.className).includes("ngp-fav__remove")) btn = d; });
  return btn;
}
// 主按钮 title = `${favoriteClickHint}\n${fav.text}`，取换行后一段即收藏正文。
function rowBody(row) {
  const title = String(rowMain(row)?.props?.title ?? "");
  const idx = title.indexOf("\n");
  return idx >= 0 ? title.slice(idx + 1) : title;
}

const t = (key, params) => `${key}${params === undefined ? "" : `|${JSON.stringify(params)}`}`;
function render() {
  if (!current.instance) current.instance = { hooks: [], effects: [], effectCleanup: [], cursor: 0 };
  current.instance.cursor = 0;
  return quick.render({ sessionId: "smoke-session", t, ctx });
}
function resetInstance() { current.instance = null; draftSets.length = 0; clipboard.writes.length = 0; clipboard.fail = false; store.clear(); docListeners.keydown.length = 0; }
function readPhrases() {
  const raw = localStorage.getItem(PHRASES_KEY);
  if (raw === null) return [];
  try { return JSON.parse(raw); } catch { return []; }
}
function readFavorites() {
  const raw = localStorage.getItem(FAVORITES_KEY);
  if (raw === null) return [];
  try { return JSON.parse(raw); } catch { return []; }
}
function seedFavorites(list) { store.set(FAVORITES_KEY, JSON.stringify(list)); }
function findTrigger(tree) {
  let trigger = null;
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-trigger")) trigger = d; });
  return trigger;
}

async function openFavorites() {
  let tree = render();
  await flush();
  tree = render();
  clickBtn(findTrigger(tree));
  await flush();
  tree = render();
  clickBtn(buttonsByText(tree, "starred")[0]);
  return render();
}

const SEED = [
  { sessionId: "s1", turn: 1, at: 1700000000000, text: "收藏正文甲，写作润色用" },
  { sessionId: "s2", turn: 2, at: 1700000000001, text: "收藏正文乙，代码补全用" },
  { sessionId: "s3", turn: 3, at: 1700000000002, text: "收藏正文丙，提纲梳理用" }
];
// 视图按 visibleFavs.slice().reverse() 渲染：丙 → 乙 → 甲。
const DISPLAYED_BODIES = [...SEED].reverse().map((f) => f.text);

// ============ 1) 结构：每行复制按钮属性、挂载位置与顺序 ============
console.log("[smoke-fav-copy] 复制按钮结构与挂载位置");
resetInstance();
seedFavorites(SEED);
let tree = await openFavorites();
let rows = favRows(tree);
check("初始渲染 3 条收藏", rows.length === 3, `rows=${rows.length}`);

const copyBtns = allByAttr(tree, "data-dsh-ngplus-fav-copy");
check("收藏按既有倒序口径渲染", JSON.stringify(rows.map(rowBody)) === JSON.stringify(DISPLAYED_BODIES),
  JSON.stringify(rows.map(rowBody)));
check("每条收藏行各有一个复制按钮", copyBtns.length === 3, `buttons=${copyBtns.length}`);
check("复制按钮 class 为 ngp-tbtn",
  copyBtns.every((b) => String(b.props?.className).includes("ngp-tbtn")), "");
check("复制按钮属性 data-dsh-ngplus-fav-copy=\"1\"",
  copyBtns.every((b) => b.props?.["data-dsh-ngplus-fav-copy"] === "1"), "");
check("复制按钮 title 与 aria-label 同为 phraseCopy",
  copyBtns.every((b) => b.props?.title === "phraseCopy" && b.props?.["aria-label"] === "phraseCopy"), "");
check("复制按钮为普通 button、非 disabled",
  copyBtns.every((b) => b.type === "button" && b.props?.disabled !== true), "");
check("复制按钮文案为 phraseCopy",
  copyBtns.every((b) => textNodes(b).join("") === "phraseCopy"), "");
check("复制按钮是行容器 div 的直接子元素，且不嵌套在 button 内",
  (() => {
    let ok = true;
    walkParent(tree, (d, parent) => {
      if (d.props?.["data-dsh-ngplus-fav-copy"] === "1") {
        let p = parent;
        while (p) { if (p.type === "button") ok = false; p = p.__parent; }
        if (parent?.type !== "div") ok = false;
      }
    });
    return ok;
  })(), "");
check("每行复制按钮位于主填入按钮与「存为片段」按钮之间",
  rows.every((r) => {
    const main = rowMain(r); const copy = rowCopy(r); const save = rowSave(r);
    if (!main || !copy || !save) return false;
    const seq = [];
    walk(r, (d) => { if ([main, copy, save].includes(d)) seq.push(d); });
    return seq[0] === main && seq[1] === copy && seq[2] === save;
  }), "");
check("收藏行仍含 0.8.2「存为片段」与 移除按钮",
  rows.every((r) => !!rowSave(r) && !!rowRemove(r)), "");

// ============ 2) 点击复制：写入正文、成功提示、不关菜单、不填入、不改收藏状态 ============
console.log("[smoke-fav-copy] 复制成功：正文 / 提示 / 菜单 / 输入框 / 收藏存储");
const favsBefore = JSON.stringify(readFavorites());
const beforeOrder = rows.map(rowBody);
const targetRow = rows.find((r) => rowBody(r) === "收藏正文甲，写作润色用");
const targetBody = rowBody(targetRow);
clickBtn(rowCopy(targetRow));
await flush();
tree = render();
rows = favRows(tree);

check("剪贴板写入恰为收藏正文（不含轮次 / 会话短 id 前缀）",
  clipboard.writes.length === 1 && clipboard.writes[0] === targetBody,
  JSON.stringify(clipboard.writes));
check("写入内容不是行标签（含 sid / turn 前缀）",
  clipboard.writes[0].includes("#") === false && !/第 \d+ 轮/.test(clipboard.writes[0]),
  JSON.stringify(clipboard.writes[0]));
check("成功提示 favCopied", textNodes(tree).includes("favCopied"),
  JSON.stringify(textNodes(tree).filter((c) => typeof c === "string" && c.includes("fav"))));
check("菜单未关闭：收藏搜索框仍在",
  allByAttr(tree, "placeholder").some((d) => d.props.placeholder === "favSearchPlaceholder"), "");
check("未填入输入框", draftSets.length === 0, JSON.stringify(draftSets));
check("收藏条数 / 顺序未变", JSON.stringify(rows.map(rowBody)) === JSON.stringify(beforeOrder),
  JSON.stringify(rows.map(rowBody)));
check("收藏存储内容未变（条数 / 顺序 / 字段一致）",
  JSON.stringify(readFavorites()) === favsBefore, JSON.stringify(readFavorites()));

// ============ 3) clipboard 失败：失败提示、不抛错、不填、不改收藏 ============
console.log("[smoke-fav-copy] 剪贴板失败降级");
resetInstance();
seedFavorites(SEED);
tree = await openFavorites();
const favsBeforeFail = JSON.stringify(readFavorites());
clipboard.fail = true;
const failRow = favRows(tree).find((r) => rowBody(r) === "收藏正文乙，代码补全用");
check("失败场景目标行存在", !!failRow, "");
clickBtn(rowCopy(failRow));
await flush();
tree = render();
check("剪贴板不可用时显示 copyFailed 通用失败提示", textNodes(tree).includes("copyFailed"),
  JSON.stringify(textNodes(tree).filter((c) => typeof c === "string" && c.includes("copy"))));
check("失败时未写入剪贴板内容", clipboard.writes.length === 0, JSON.stringify(clipboard.writes));
check("失败时未填入输入框", draftSets.length === 0, JSON.stringify(draftSets));
check("失败时收藏存储未变", JSON.stringify(readFavorites()) === favsBeforeFail, JSON.stringify(readFavorites()));
clipboard.fail = false;

// ============ 4) 搜索过滤后复制对应可见行 ============
console.log("[smoke-fav-copy] 收藏搜索过滤状态下复制对应可见行");
resetInstance();
seedFavorites(SEED);
tree = await openFavorites();

const searchInput = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favSearchPlaceholder");
setInputValue(searchInput, "代码补全");
tree = render();
let filtered = favRows(tree);
check("搜索「代码补全」过滤到 1 条", filtered.length === 1, `rows=${filtered.length}`);
const searchBody = rowBody(filtered[0]);
clickBtn(rowCopy(filtered[0]));
await flush();
tree = render();
check("搜索状态下复制的是过滤后可见行正文", clipboard.writes.at(-1) === searchBody, JSON.stringify(clipboard.writes.at(-1)));
check("搜索复制后菜单仍开", allByAttr(tree, "placeholder").some((d) => d.props.placeholder === "favSearchPlaceholder"), "");

setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favSearchPlaceholder"), "");
tree = render();
check("清空搜索恢复 3 条收藏", favRows(tree).length === 3, `rows=${favRows(tree).length}`);

// ============ 5) 既有行为回归：存为片段 / 主行填入 / 移除 ============
console.log("[smoke-fav-copy] 0.8.2 存为片段 / 主行填入 / 移除回归");

// 5a 0.8.2「存为片段」仍追加片段、不关菜单、不填入
resetInstance();
seedFavorites(SEED);
tree = await openFavorites();
const saveTarget = favRows(tree)[0];
const saveBody = rowBody(saveTarget);
clickBtn(rowSave(saveTarget));
await flush();
tree = render();
const saved = readPhrases();
check("存为片段后片段库新增 1 条", saved.length === 1, `n=${saved.length}`);
check("新增片段正文与目标收藏一致", saved[0]?.text === saveBody, JSON.stringify(saved[0]?.text));
check("存为片段成功提示 favToPhraseDone", textNodes(tree).includes("favToPhraseDone"), "");
check("存为片段后菜单未关闭（收藏搜索框仍在）",
  allByAttr(tree, "placeholder").some((d) => d.props.placeholder === "favSearchPlaceholder"), "");
check("存为片段未填入输入框", draftSets.length === 0, JSON.stringify(draftSets));
check("存为片段后收藏仍为 3 条", readFavorites().length === 3, `n=${readFavorites().length}`);

// 5b 主行填入仍写输入框（既有行为：填入后关闭菜单）
resetInstance();
seedFavorites(SEED);
tree = await openFavorites();
const mainRow = favRows(tree)[1];
const mainBody = rowBody(mainRow);
clickBtn(rowMain(mainRow));
tree = render();
check("点主行仍填入当前输入框（既有行为不变）", draftSets.length === 1 && draftSets[0] === mainBody, JSON.stringify(draftSets));

// 5c × 移除仍同步存储
resetInstance();
seedFavorites(SEED);
tree = await openFavorites();
clickBtn(rowRemove(favRows(tree)[2]));
tree = render();
check("× 移除后剩 2 条（既有行为不变）", favRows(tree).length === 2, `rows=${favRows(tree).length}`);
check("收藏存储同步移除", readFavorites().length === 2, JSON.stringify(readFavorites().map((f) => f.text)));

// ============ 6) 0.8.0 键盘导航口径：复制按钮被收集、非 disabled、未新增全局监听 ============
console.log("[smoke-fav-copy] 0.8.0 键盘导航回归");
resetInstance();
seedFavorites(SEED);
tree = await openFavorites();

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
const copyInMenu = allMenuButtons.filter((d) => d.props?.["data-dsh-ngplus-fav-copy"] === "1");
check("3 个复制按钮均进入可操作列表", copyInMenu.length === 3, `copy=${copyInMenu.length}`);
check("复制按钮不在 disabled 排除集合里", copyInMenu.every((d) => d.props?.disabled !== true), "");
check("未新增全局 keydown 监听（仍由 0.8.0 既有 effect 注册）",
  docListeners.keydown.length === 1, `listeners=${docListeners.keydown.length}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-fav-copy] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
