#!/usr/bin/env node
/**
 * 0.8.0 快捷菜单键盘导航与焦点管理 smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩（含依赖比较的 useEffect）+ 最小 DOM 桩，
 * 直接加载仓库真实 client.js，从 conversation.input.left 槽的 QuickMenu 渲染回调真实驱动，覆盖：
 *   1) ArrowDown / ArrowUp 在可见可操作按钮间循环移动焦点；Home / End 跳首尾
 *   2) disabled 按钮不进入可操作列表，焦点不会落到其上
 *   3) 输入框 / textarea 内方向键与 Home / End 不被劫持，保留原生文本光标行为
 *   4) 输入框内 Esc 只让输入框失焦，不关闭菜单；菜单内其它位置 Esc 关闭菜单
 *   5) 切换视图后焦点列表按新视图重新计算，不残留失效索引
 *   6) 菜单打开不自动抢焦点；关闭 / 卸载后 keydown 监听被移除
 *
 * 用法：
 *   node scripts/smoke-quick-keyboard.mjs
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

// ---- document 桩：捕获 addEventListener / removeEventListener，便于验证监听清理 ----
const docListeners = { keydown: [], pointerdown: [], mousedown: [] };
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
    createElement: () => makeFakeEl("DIV"),
    body: { appendChild() {}, removeChild() {} },
    head: { appendChild() {}, removeChild() {} },
    querySelector: () => null, querySelectorAll: () => []
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  navigator: { clipboard: { writeText: async () => true } },
  console,
  fetch: async (url) => {
    const method = String(url).split("/").pop();
    if (method === "capabilities") return { ok: true, status: 200, json: async () => ({ ok: true, value: { coinstalled: { rewind: false } } }) };
    if (method === "inputHistory") return { ok: true, status: 200, json: async () => ({ ok: true, value: { items: [] } }) };
    throw new Error(`sandbox: 接口不可用 ${method}`);
  },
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
function findInput(tree) {
  let found = null;
  walk(tree, (d) => { if ((d.type === "input" || d.type === "textarea") && !found) found = d; });
  return found;
}
function findMenu(tree) {
  let menu = null;
  walk(tree, (d) => {
    if (menu) return;
    const cls = String(d.props?.className ?? "").split(/\s+/);
    if (d.type === "div" && cls.includes("ngp-menu")) menu = d;
  });
  return menu;
}

// ---- 最小 DOM 桩 ----
function makeFakeEl(tagName) {
  const el = {
    tagName, disabled: false, isContentEditable: false, blurred: false,
    classes: new Set(),
    classList: {
      add(c) { el.classes.add(c); },
      remove(c) { el.classes.delete(c); },
      contains(c) { return el.classes.has(c); },
    },
    focus() { sandbox.document.activeElement = el; },
    blur() { el.blurred = true; sandbox.document.activeElement = null; },
    contains() { return true; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  return el;
}

/** 从当前描述树构建菜单假 DOM：收集按钮、接通 rootRef，返回可操作元素列表。 */
function buildFakeMenu(tree) {
  const menuDesc = findMenu(tree);
  if (!menuDesc) return null;
  const btnDescs = [];
  walk(menuDesc, (d) => { if (d.type === "button") btnDescs.push(d); });
  const buttons = btnDescs.map((desc) => {
    const el = makeFakeEl("BUTTON");
    el.disabled = desc.props?.disabled === true;
    el.label = textNodes(desc).join("");
    el.desc = desc;
    return el;
  });
  const menu = makeFakeEl("DIV");
  menu.querySelectorAll = () => buttons;
  menu.contains = () => true;
  const root = makeFakeEl("DIV");
  root.querySelector = (sel) => (sel === ".ngp-menu" ? menu : null);
  root.contains = () => true;
  // 把真实 ref 对象接到假根节点上（rootRef.current）
  walk(tree, (d) => {
    const ref = d.props?.ref;
    if (ref && typeof ref === "object" && "current" in ref) ref.current = root;
  });
  return { menu, buttons, root };
}

function fireKey(key, target) {
  const ev = {
    key,
    target: target ?? sandbox.document.activeElement ?? null,
    isComposing: false,
    defaultPrevented: false,
    prevented: false,
    preventDefault() { this.prevented = true; },
  };
  for (const fn of docListeners.keydown.slice()) fn(ev);
  return ev;
}

const t = (key, params) => `${key}${params === undefined ? "" : `|${JSON.stringify(params)}`}`;
function render() {
  if (!current.instance) current.instance = { hooks: [], effects: [], effectCleanup: [], cursor: 0 };
  current.instance.cursor = 0;
  return quick.render({ sessionId: "smoke-session", t, ctx });
}
function resetInstance() { current.instance = null; draftSets.length = 0; docListeners.keydown.length = 0; }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function flush() { for (let i = 0; i < 12; i += 1) await sleep(0); }

async function openMenu() {
  render();
  await flush(); // 等待 capabilities 加载完成，rewindBlocked 翻转为 false 后再渲染
  let tree = render();
  let trigger = null;
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-trigger")) trigger = d; });
  if (!trigger) throw new Error("未找到快捷菜单触发按钮");
  clickBtn(trigger);
  await flush();
  return render();
}

// ============ 1) 根视图：方向键循环、Home / End、不自动抢焦点 ============
console.log("[smoke-quick-keyboard] 根视图方向键循环与 Home / End");
resetInstance();
let tree = await openMenu();
check("打开菜单后不自动抢焦点", sandbox.document.activeElement === null, `active=${sandbox.document.activeElement ?? "null"}`);

let fake = buildFakeMenu(tree);
check("根视图收集到 7 个可操作按钮", fake.buttons.length === 7, `n=${fake.buttons.length}`);

fireKey("ArrowDown");
check("首次 ArrowDown 聚焦第一条", sandbox.document.activeElement === fake.buttons[0]);
check("首条带 ngp-kbd-focus 高亮类", fake.buttons[0].classes.has("ngp-kbd-focus"));

for (let i = 0; i < 6; i += 1) fireKey("ArrowDown");
check("连续 6 次 ArrowDown 到最后一条", sandbox.document.activeElement === fake.buttons[6]);
fireKey("ArrowDown");
check("再按一次循环回第一条", sandbox.document.activeElement === fake.buttons[0]);

fireKey("ArrowUp");
check("ArrowUp 从首条循环到末条", sandbox.document.activeElement === fake.buttons[6]);
fireKey("ArrowUp");
check("再按 ArrowUp 到倒数第二条", sandbox.document.activeElement === fake.buttons[5]);

fireKey("Home");
check("Home 聚焦首条", sandbox.document.activeElement === fake.buttons[0]);
fireKey("End");
check("End 聚焦末条", sandbox.document.activeElement === fake.buttons[6]);

// ============ 2) disabled 按钮被跳过 ============
console.log("[smoke-quick-keyboard] disabled 按钮排除与表单导航");
// 进入短语视图 → 打开新增表单（空文本时保存按钮 disabled）
clickBtn(buttonsByText(tree, "phrasePanel")[0]);
await flush();
tree = render();
clickBtn(buttonsByText(tree, "phraseAdd")[0]);
tree = render();
fake = buildFakeMenu(tree);
const saveBtn = fake.buttons.find((b) => b.label.includes("phraseSave"));
check("空文本时保存按钮为 disabled", saveBtn !== undefined && saveBtn.disabled === true, saveBtn?.label ?? "未找到保存按钮");
const actionable = fake.buttons.filter((b) => !b.disabled);
check("disabled 按钮不进入可操作列表", actionable.length === fake.buttons.length - 1, `可操作=${actionable.length} 总数=${fake.buttons.length}`);
sandbox.document.activeElement = null;
fireKey("End");
check("End 聚焦的不是 disabled 保存按钮", sandbox.document.activeElement !== saveBtn);

// ============ 3) 输入框内方向键不劫持 ============
console.log("[smoke-quick-keyboard] 输入框按键行为");
clickBtn(buttonsByText(tree, "cancel")[0]);
tree = render();
const inputDesc = findInput(tree);
check("短语视图搜索框已渲染", !!inputDesc);
const inputEl = makeFakeEl("INPUT");
sandbox.document.activeElement = null;
let ev = fireKey("ArrowDown", inputEl);
check("输入框内 ArrowDown 不劫持焦点", sandbox.document.activeElement === null);
check("输入框内 ArrowDown 不阻止默认行为", ev.prevented === false);
ev = fireKey("ArrowUp", inputEl);
check("输入框内 ArrowUp 不阻止默认行为", ev.prevented === false);
ev = fireKey("Home", inputEl);
check("输入框内 Home 不阻止默认行为", ev.prevented === false);
ev = fireKey("End", inputEl);
check("输入框内 End 不阻止默认行为", ev.prevented === false);

// ============ 4) 输入框 Esc 失焦，不关闭菜单 ============
console.log("[smoke-quick-keyboard] Esc 行为：输入框失焦 / 非输入区关闭");
ev = fireKey("Escape", inputEl);
check("输入框内 Esc 只让输入框失焦", inputEl.blurred === true);
tree = render();
check("输入框内 Esc 不关闭菜单", !!findMenu(tree));

// ============ 5) 非输入区 Esc 关闭菜单并清理监听 ============
fake = buildFakeMenu(tree);
fireKey("Escape", fake.buttons[0]);
await flush();
tree = render();
check("非输入区 Esc 关闭菜单", !findMenu(tree));
check("关闭后 keydown 监听已移除", docListeners.keydown.length === 0, `listeners=${docListeners.keydown.length}`);

// ============ 6) 切换视图后焦点列表按新视图重算 ============
console.log("[smoke-quick-keyboard] 切换视图后重置焦点列表");
tree = await openMenu();
fake = buildFakeMenu(tree);
fireKey("ArrowDown");
check("根视图 ArrowDown 聚焦首条", sandbox.document.activeElement === fake.buttons[0]);
// 切到历史视图
clickBtn(buttonsByText(tree, "history")[0]);
await flush();
tree = render();
fake = buildFakeMenu(tree);
check("历史视图按钮已收集", fake.buttons.length >= 1, `n=${fake.buttons.length}`);
fireKey("ArrowDown");
check("切视图后 ArrowDown 聚焦历史视图首条（返回行）", sandbox.document.activeElement === fake.buttons[0]);
check("聚焦元素属于历史视图（quickBack 行）", textNodes(sandbox.document.activeElement.desc).includes("quickBack"));

// 返回根视图再进短语视图，确认不残留历史视图的索引
clickBtn(buttonsByText(tree, "quickBack")[0]);
await flush();
tree = render();
clickBtn(buttonsByText(tree, "phrasePanel")[0]);
await flush();
tree = render();
fake = buildFakeMenu(tree);
fireKey("ArrowDown");
check("切回短语视图后聚焦短语视图首条", sandbox.document.activeElement === fake.buttons[0]);
check("聚焦元素属于短语视图（不含历史视图返回行）", !textNodes(sandbox.document.activeElement.desc).includes("quickBack"));

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-quick-keyboard] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
