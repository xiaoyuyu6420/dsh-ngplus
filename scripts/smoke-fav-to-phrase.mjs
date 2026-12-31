#!/usr/bin/env node
/**
 * 0.8.2 收藏消息一键转存为常用提示词片段 smoke。
 *
 * 零依赖，Node 内置 vm + 最小 React hook 桩 + localStorage 桩，直接加载仓库真实 client.js，
 * 从 conversation.input.left 槽的 QuickMenu 渲染回调真实驱动到「收藏的消息」视图，覆盖：
 *   1) 转存成功：写入 phrases 存储（{ title, text, tags: [] }），可在常用提示词列表看到
 *   2) 重复转存（同 title+text）被拦：不新增，提示 phraseAddDup
 *   3) 50 条片段上限被拦：不新增，提示 phraseAddLimit
 *   4) 标题压成单行后截前 20 字；正文保留原样（trim 后）；标签为空数组
 *   5) 点击不关闭菜单、不填入输入框；既有收藏搜索 / 点击填入 / × 移除行为不变
 *   6) 转存后既有收藏结构与条数保持不变
 *
 * 用法：
 *   node scripts/smoke-fav-to-phrase.mjs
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
const FAVORITES_KEY = "dsh-ngplus.favorites.v1";
const PHRASE_LIMIT = 50;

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
function seedPhrases(list) { store.set(PHRASES_KEY, JSON.stringify(list)); }
function seedFavorites(list) { store.set(FAVORITES_KEY, JSON.stringify(list)); }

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
function findTrigger(tree) {
  let trigger = null;
  walk(tree, (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-trigger")) trigger = d; });
  return trigger;
}
// 按收藏行标签文本定位该行的「存为片段」按钮
function saveBtnForRow(tree, frag) {
  let btn = null;
  walkParent(tree, (d) => {
    if (d.type === "div" && String(d.props?.className).includes("ngp-fav")) {
      if (textNodes(d).join(" ").includes(frag)) {
        walk(d, (x) => { if (x.props?.["data-dsh-ngplus-fav-to-phrase"] === "1") btn = x; });
      }
    }
  });
  return btn;
}

const t = (key, params) => `${key}${params === undefined ? "" : `|${JSON.stringify(params)}`}`;
function render() {
  if (!current.instance) current.instance = { hooks: [], cursor: 0 };
  current.instance.cursor = 0;
  return quick.render({ sessionId: "smoke-session", t, ctx });
}
function resetInstance() { current.instance = null; store.clear(); draftSets.length = 0; }

async function openFavorites(tree) {
  await flush();
  tree = render();
  clickBtn(findTrigger(tree));
  await flush();
  tree = render();
  clickBtn(buttonsByText(tree, "starred")[0]);
  return render();
}

// ============ 1) 转存成功：写入 phrases、片段列表可见、菜单不关、不填入 ============
console.log("[smoke-fav-to-phrase] 转存成功写入片段库");
resetInstance();
seedFavorites([
  { sessionId: "s1", turn: 1, at: 1700000000000, text: "润色这段文字，让表达更通顺自然" },
  { sessionId: "s2", turn: 2, at: 1700000000001, text: "第二条收藏" }
]);
let tree = render();
tree = await openFavorites(tree);

let rows = favRows(tree);
check("两条收藏正常渲染", rows.length === 2, `rows=${rows.length}`);

const saveBtns = allByAttr(tree, "data-dsh-ngplus-fav-to-phrase");
check("每条收藏行各有一个「存为片段」按钮", saveBtns.length === 2, `buttons=${saveBtns.length}`);
check("按钮 class 为 ngp-tbtn", saveBtns.every((b) => String(b.props?.className).includes("ngp-tbtn")), "");
check("按钮 title 与 aria-label 同为 favToPhrase",
  saveBtns.every((b) => b.props?.title === "favToPhrase" && b.props?.["aria-label"] === "favToPhrase"),
  "");
check("按钮不内嵌在 button 里（父级为 div 收藏行）",
  (() => {
    let ok = true;
    walkParent(tree, (d, parent) => {
      if (d.props?.["data-dsh-ngplus-fav-to-phrase"] === "1") {
        let p = parent;
        while (p) { if (p.type === "button") ok = false; p = p.__parent; }
        if (parent?.type !== "div") ok = false;
      }
    });
    return ok;
  })(), "");

// 点「润色…」收藏行的「存为片段」
const targetText = "润色这段文字，让表达更通顺自然";
clickBtn(saveBtnForRow(tree, targetText));
await flush();
tree = render();

const saved = readPhrases();
check("片段库写入 1 条", saved.length === 1, `n=${saved.length}`);
const expectedTitle = targetText.slice(0, 20);
check("条目形状为 { title, text, tags: [] }（空标签落盘时省略 tags 键）",
  saved[0]?.title === expectedTitle && saved[0]?.text === targetText && (!("tags" in saved[0]) || saved[0].tags.length === 0),
  JSON.stringify(saved[0]));
check("成功提示 favToPhraseDone", textNodes(tree).includes("favToPhraseDone"), JSON.stringify(textNodes(tree).filter((c) => c.includes("favToPhrase"))));
check("菜单未关闭：收藏搜索框仍在",
  allByAttr(tree, "placeholder").some((d) => d.props.placeholder === "favSearchPlaceholder"), "");
check("未填入输入框", draftSets.length === 0, JSON.stringify(draftSets));

// 进入常用提示词视图，确认新片段可见
clickBtn(findTrigger(tree));
await flush();
tree = render();
clickBtn(findTrigger(tree));
await flush();
tree = render();
clickBtn(buttonsByText(tree, "phrasePanel")[0]);
tree = render();
const phraseLabels = textNodes(tree);
check("常用提示词列表可见新片段标题", phraseLabels.includes(expectedTitle), JSON.stringify(phraseLabels.filter((c) => typeof c === "string" && c.includes("润色"))));

// ============ 2) 重复转存被拦 ============
console.log("[smoke-fav-to-phrase] 重复转存拦截");
// 回到收藏视图：当前在片段视图，重开菜单进入收藏
clickBtn(findTrigger(tree));
await flush();
tree = render();
clickBtn(findTrigger(tree));
await flush();
tree = render();
clickBtn(buttonsByText(tree, "starred")[0]);
tree = render();
const saveBtns2 = allByAttr(tree, "data-dsh-ngplus-fav-to-phrase");
check("收藏视图仍有 2 个存为片段按钮", saveBtns2.length === 2, `buttons=${saveBtns2.length}`);
clickBtn(saveBtnForRow(tree, targetText));
await flush();
tree = render();
check("重复转存未新增（仍 1 条）", readPhrases().length === 1, `n=${readPhrases().length}`);
check("重复提示 phraseAddDup", textNodes(tree).includes("phraseAddDup"), "");

// ============ 3) 50 条上限被拦 ============
console.log("[smoke-fav-to-phrase] 片段 50 条上限拦截");
resetInstance();
seedPhrases(Array.from({ length: PHRASE_LIMIT }, (_, i) => ({ title: `既有片段 ${i}`, text: `existing ${i}`, tags: [] })));
seedFavorites([{ sessionId: "sx", turn: 1, at: 1700000000000, text: "超限收藏正文" }]);
tree = render();
tree = await openFavorites(tree);
const saveBtns3 = allByAttr(tree, "data-dsh-ngplus-fav-to-phrase");
check("上限场景收藏行有存为片段按钮", saveBtns3.length === 1, `buttons=${saveBtns3.length}`);
clickBtn(saveBtns3[0]);
await flush();
tree = render();
check("达上限未新增（仍 50 条）", readPhrases().length === PHRASE_LIMIT, `n=${readPhrases().length}`);
check("上限提示 phraseAddLimit", textNodes(tree).includes("phraseAddLimit"), "");

// ============ 4) 标题单行化 + 截断；正文保留；标签为空 ============
console.log("[smoke-fav-to-phrase] 标题单行化截断与正文保留");
resetInstance();
const multiLine = "第一行 内容描述\n第二行 补充说明\n第三行 收尾总结";
seedFavorites([{ sessionId: "sm", turn: 1, at: 1700000000000, text: multiLine }]);
tree = render();
tree = await openFavorites(tree);
clickBtn(allByAttr(tree, "data-dsh-ngplus-fav-to-phrase")[0]);
await flush();
tree = render();
const saved2 = readPhrases();
const expectedLine = multiLine.split(/\r?\n/).map((s) => s.trim()).join(" ").replace(/\s+/g, " ").trim();
check("标题为单行化后前 20 字", saved2[0]?.title === expectedLine.slice(0, 20), JSON.stringify(saved2[0]?.title));
check("正文保留 trim 后的原文（含换行）", saved2[0]?.text === multiLine.trim(), JSON.stringify(saved2[0]?.text));
check("标签为空数组（落盘时空 tags 键省略）", !("tags" in saved2[0]) || saved2[0].tags.length === 0, JSON.stringify(saved2[0]?.tags));
check("成功提示 favToPhraseDone", textNodes(tree).includes("favToPhraseDone"), "");

// ============ 5) 既有行为回归：搜索 / 点击填入 / × 移除 ============
console.log("[smoke-fav-to-phrase] 收藏搜索 / 填入 / 移除回归");
resetInstance();
seedFavorites([
  { sessionId: "reg-a", turn: 1, at: 1700000000000, text: "写作提示：列提纲" },
  { sessionId: "reg-b", turn: 2, at: 1700000000001, text: "闲聊话题：周末去哪" }
]);
tree = render();
tree = await openFavorites(tree);
rows = favRows(tree);
check("两条收藏渲染", rows.length === 2, `rows=${rows.length}`);

const searchInput = allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favSearchPlaceholder");
setInputValue(searchInput, "提纲");
tree = render();
check("搜索「提纲」过滤到 1 条", favRows(tree).length === 1, `rows=${favRows(tree).length}`);
setInputValue(allByAttr(tree, "placeholder").find((d) => d.props.placeholder === "favSearchPlaceholder"), "");
tree = render();
check("清空搜索恢复 2 条", favRows(tree).length === 2, `rows=${favRows(tree).length}`);

// 点主行填入
let mainRowBtn = null;
walk(rows[0], (d) => { if (d.type === "button" && String(d.props?.className).includes("ngp-fav__main")) mainRowBtn = d; });
clickBtn(mainRowBtn);
tree = render();
check("点主行填入当前输入框", draftSets.length === 1 && (draftSets[0].includes("提纲") || draftSets[0].includes("闲聊")), JSON.stringify(draftSets));

// × 移除
resetInstance();
seedFavorites([
  { sessionId: "reg-a", turn: 1, at: 1700000000000, text: "要被移除的收藏" },
  { sessionId: "reg-b", turn: 2, at: 1700000000001, text: "留下的收藏" }
]);
tree = render();
tree = await openFavorites(tree);
const removeBtn = allByAttr(tree, "aria-label").find((d) => d.props["aria-label"] === "favoriteRemove");
clickBtn(removeBtn);
tree = render();
check("× 移除后剩 1 条", favRows(tree).length === 1, `rows=${favRows(tree).length}`);
check("存储同步移除",
  readFavorites().length === 1 && readFavorites()[0].text === "要被移除的收藏",
  JSON.stringify(readFavorites()));

// ============ 6) 转存后既有收藏结构不变 ============
console.log("[smoke-fav-to-phrase] 既有收藏结构保持");
resetInstance();
seedFavorites([
  { sessionId: "keep-1", turn: 4, at: 1700000000000, text: "转存后仍要保留的收藏甲" },
  { sessionId: "keep-2", turn: 9, at: 1700000000001, text: "转存后仍要保留的收藏乙" }
]);
tree = render();
tree = await openFavorites(tree);
clickBtn(allByAttr(tree, "data-dsh-ngplus-fav-to-phrase")[0]);
await flush();
tree = render();
const afterSave = readFavorites();
check("转存后收藏仍为 2 条", afterSave.length === 2, `n=${afterSave.length}`);
check("收藏条目保留 sessionId / turn / text / at 字段",
  afterSave.every((f) => typeof f.sessionId === "string" && Number.isInteger(f.turn) && typeof f.text === "string" && typeof f.at === "number"),
  JSON.stringify(afterSave));
check("片段库新增 1 条且正文与某条收藏一致",
  readPhrases().length === 1 && afterSave.some((f) => f.text === readPhrases()[0].text),
  JSON.stringify(readPhrases()));

const failed = results.filter((r) => !r.ok);
console.log(`\n[smoke-fav-to-phrase] ${failed.length === 0 ? "PASS" : "FAIL"}（用例=${results.length} 失败=${failed.length}）`);
process.exitCode = failed.length === 0 ? 0 : 1;
