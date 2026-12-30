# dsh-ngplus 0.2.0 代码评审（review-fixes）

评审基线：main `2c89f0e`，worktree `/Users/xiao/Desktop/dsh/wt/review`，分支 `review-fixes`。
范围：`index.js`（宿主半区）、`client.js`（客户端半区）、`scripts/` 门禁、`package.json`、`install.sh`、`locale/`、`README*.md`。
评审日期：2026-12-30。本报告的修复已随 **0.2.1** 发布（0.2.0 保持原样，未改动已发内容）。

## 结论先行

- **未发现 P0（致命安全 / 数据丢失）问题。** 存档模块的路径穿越、绝对路径、符号链接、拒绝覆盖、失败清理、模块开关边界、落盘上限等关键路径逐条验证过，攻击面收口是到位的。
- 发现并修复 **1 个 P1 功能缺陷**（D1：真机活动配置采集落空，备份只收 legacy 根目录 `settings.yaml/json`，漏掉 `profiles/<名>/` 下的活动 patch 与 bundle 清单）。
- 修复 **2 个 P2 健壮性缺陷**（畸形 manifest 条目导致接口 500；原子写失败残留 `.tmp`），各补了回归单测。
- 修复 **2 个低风险 P3**：打包清单漏发市场素材；README 单文件阈值与实际默认值不一致。
- 其余为已知限制或 P3 观察项，按任务约定不改、不扩功能面；原因与建议见「未修项」。
- 改动后所有离线门禁 + 两个宿主（0.4.0-rc.2、0.3.0-rc.5）真机 e2e 全部通过，无退化。

## 问题表

| 编号 | 严重级 | 位置 | 证据 / 复现 | 修复状态 |
|---|---|---|---|---|
| D1 | P1 | index.js `createArchive`（527-536）；新增 `collectProfileSettings`（422-450） | 真机 0.3/0.4 启动时 legacy `settings.yaml` 被 `dsh-settings` 改名 `.imported`（`dsh-settings/lib/index.js:346-351`），活动配置在 `profiles/<名>/cordis.patch.yml` 与 `profiles/<名>/package.json`（`dsh-app-boot/lib/index.js:2478、3055`）。原 `createArchive` 只收根目录 `settings.yaml`/`settings.json`（index.js 528-533），真机 `settings:0`，备份采不到当前生效配置。e2e 流实测 `settings:0, files:3`（见 /Users/xiao/Desktop/dsh/wt/e2e/docs/e2e-archive.md §6，只读参考）。 | 已修 + 回归单测 |
| F1 | P2 | index.js `readManifest`（453-467）；触发点：`archiveDetail` 558-559、`archiveRestoreSession` 568、`archiveList`→`archiveSummary` | 被篡改/手改的 manifest 里出现非对象条目（`{}`）、字符串条目（`"oops"`）或缺字符串 `path` 的条目时，`e.path.startsWith(...)` 抛 TypeError，`archiveList` / `archiveDetail` / `archiveRestoreSession` 返回 500 `Cannot read properties of undefined (reading 'startsWith')`。探针复现：修复前三个接口均 500。 | 已修 + 回归单测 |
| F2 | P2 | index.js `writeAtomic`（115-125） | `writeFile` / `rename` 抛错时，同名 `.tmp` 临时文件不清理，在检查点 / 存档目录里累积残留。 | 已修 + 回归单测 |
| F3 | P3 | package.json `files`（13-25） | `pnpm pack --dry-run` 修复前 tarball 不含 `assets/` 与 `screenshots.json`；README.en「文件清单」把它们列为随包内容。市场条目取截图 / 180 图标时会 404。 | 已修 |
| F4 | P3 | README.md 第 75 行 | 原文「单文件超过 8 MiB」与代码默认值不符：`trackSizeCap` 5 MiB、`blobSizeCap` 1 MiB、`maxTotalBlobBytes` 500 MiB（index.js 125、182、184）。 | 已修 |
| O1 | P2（路线图项） | index.js 检查点 blob 存储（`CheckpointStore.saveBlob` 213-227） | 无引用计数 / 孤儿 blob 回收：被替换或废弃的 blob 永久留存，只靠 `maxTotalBlobBytes` 硬预算封顶（超预算只拒存新 blob，不驱逐旧 blob）。 | 未修，见未修项 |
| O2 | P3 | index.js `sendError`（720-723）；`status` 返回 `dir: storageRoot()`（1048） | 内部 500 把原始 `error.message` 回传响应体；`status` 把数据目录绝对路径回传客户端。仅对本地已鉴权 peer 可见。 | 未修，见未修项 |
| O3 | P3 | `locale/zh.json`、`locale/en.json` | 旧脚手架残留：客户端实际通过 `ctx.locale.register(NS, {zh, en})` 内联注册文案（client.js 1282），`locale/*.json` 未被宿主代码读取；json 内键（`branchOnly`/`phraseAdd` 等）已与现行文案漂移。 | 未修，见未修项 |
| O4 | P3 | index.js `createArchive`（497-522） | 并发两次备份时，`list → slice(maxArchives) → rm` 存在交错，可能互相清理较新的存档。本地单用户场景，影响低。 | 未修，观察项 |
| O5 | P3 | index.js `walkWorkspace`（161-164） | 同尺寸、mtime 在 1ms 内复用时复用旧 `sha`；极小概率漏检该窗口内的内容改动。 | 未修，观察项 |
| O6 | P3 | index.js `restoreArchiveSession`（566-581） | 逐文件 `writeFile` 非原子；中途崩溃会在目标会话目录留下半截内容（异常抛出路径已在 catch 里整体清理）。 | 未修，观察项 |
| O7 | P3 | index.js `isSafeArchiveEntryPath`（378-381）、`isSafeStorageSegment`（101-103） | 未显式拒绝 Windows 盘符段（`C:`）；当前 POSIX 下盘符前缀不构成绝对路径，非穿越。目标含 Windows 装机时建议补校验。 | 未修，观察项 |
| O8 | P3 | index.js `loadConfig`（665-683） | 数值配置字段只判 `typeof === "number"`，不校验负数 / NaN。属本地可信配置。 | 未修，观察项 |

## 已修项明细

### D1 — 真机活动配置采集补齐到 profile patch / bundle 清单（P1）

**核实结论**：对照 0.4.0-rc.2 运行时源码与本机真实 `~/.dsh` 布局，活动用户配置持久化在：
- `profiles/<名>/cordis.patch.yml` — 用户 patch 层（id 定向的配置覆盖、禁用、insert 列表），`dsh-app-boot` 启动时按 profile 目录加载（`dsh-app-boot/lib/index.js:3055`）；
- `profiles/<名>/package.json` — `dsh.profile.bundles` 列表与依赖钉版。

根目录 legacy `settings.yaml` 启动后被改名 `settings.yaml.imported`，`settings.json` 在 0.3/0.4 运行时里也没有被 settings/boot 包读取；home 级不存在独立 patch 文件。真实 home 根目录的 `.credentials.yaml`（mode 600）、`.dshw-*.json`、`cache/`、`attachments/`、`storages/`、`sessions/` 均为凭据或运行态，不属于要备份的配置。

**改了什么**（保持零依赖、原归档格式兼容，条目仍归在 `settings/` 前缀下）：
- 新增 `collectProfileSettings(home)`（index.js 422-450）：白名单只收 `cordis.patch.yml`、`package.json` 两份配置；跳过 `node_modules`、`.plugin-manager`、`.dsh-market`、`.dsh-module-fallback` 等状态/依赖目录，跳过文件名含 `credentials/secret/token` 的凭据类文件，跳过符号链接；profile 段名再过 `isSafeStorageSegment` 防穿越。
- `createArchive` 在 legacy 根 `settings.yaml`/`settings.json` 之后接入 profile 采集（index.js 535）。legacy 根文件保留采集以兼容 0.1.x 老 home；`cordis.yml` 是初始化时重建的静态模板、`.bak-*` 是历史备份、`.mjs`/`.png` 是插件脚本与素材，均不进白名单。
- 归档内路径：`settings/profiles/<名>/cordis.patch.yml`、`settings/profiles/<名>/package.json`；既有 `archiveSummary` / `archiveDetail` 的 `settings/` 前缀分组无需改动。

**取舍与边界**：
- MVP 仍只做整库备份 + 单会话找回，不恢复设置（README 已知限制第 77 行不变）；本次补齐的是备份快照完整性，不扩还原面。
- patch 里 `insert: name: ./xxx.mjs?v=1` 引用的同 profile 插件脚本/素材本次未收录（非白名单）；若后续要做「设置 + 插件脚本」整体换机还原，再把这类引用纳入采集范围，属后续功能。
- 凭据类文件按白名单 + 目录排除双重保险不进归档；根目录 `.credentials.yaml` 本来就不在任何采集遍历范围内。

**回归单测**：`scripts/test-host.mjs` 新增用例
- 「存档: 采集真机活动配置（profiles/<名>/cordis.patch.yml + package.json），排除 node_modules/备份档/凭据」：在隔离 home 造 `profiles/web/` 下的 `cordis.patch.yml`、`package.json`、`cordis.patch.yml.bak-*`、`whale-balance.mjs`、`.credentials.yaml`、`node_modules/foo/index.js`，以及根目录 `.credentials.yaml`；断言明细只含 `profiles/web/cordis.patch.yml`、`profiles/web/package.json`、`settings.yaml`，且归档文件树里不含凭据、备份档、插件脚本、`node_modules`，校验通过。

### F1 — 畸形 manifest 条目不再打 500（P2）

**根因**：`readManifest` 只校验了 `schema`、`id`、`entries` 是数组，没有逐条校验条目形态。下游 `archiveSummary`、`archiveDetail`、`archiveRestoreSession` 直接对 `entry.path` 调 `.startsWith(...)`，条目一旦不是对象或缺字符串路径就抛 TypeError，被 HTTP 兜底成 500。

**改了什么**：在 `readManifest` 读出清单后，统一过滤掉非对象、或缺字符串 `path` 的条目，下游拿到的 `entries` 形态干净。路径是否安全（穿越 / 绝对路径 / 反斜杠）仍由各处既有的 `isSafeArchiveEntryPath` 再校验，本改动不放松那条边界。空存档（home 里暂时没有会话 / 设置 / 技能）是合法情形，不判损坏。

**回归单测**：`scripts/test-host.mjs` 新增用例
- 「存档: 清单里的畸形条目（非对象 / 缺字符串路径）不导致 list/detail/restore 500」（1216）：备份后往 manifest 注入 `{}`、`"oops"`、`{path:null}`、`{path:123}`，断言 `archiveList` 仍 200 且存档保留、`archiveDetail` 200、合法会话仍能找回（`restored === 1`），不返回 500。

### F2 — 原子写失败不残留 `.tmp`（P2）

**改了什么**：`writeAtomic` 把 `writeFile` + `rename` 包进 `try/catch`；任一步抛错时 `rm(tmpPath, {force:true})` 清掉半截临时文件再向上抛错，不再留孤儿 `.tmp`。

**回归单测**：`scripts/test-host.mjs` 新增用例
- 「存档: 备份 / 找回 / 校验后不留 .tmp 临时文件残留」（1243）：备份、校验、演练后递归扫描 `storages/dsh-ngplus`，断言没有任何 `.tmp` 残留。

### F3 — 打包清单补市场素材（P3）

**改了什么**：`package.json` 的 `files` 增加 `"assets/"`、`"screenshots.json"`。`pnpm pack --dry-run` 复核：5 张截图、`icon-180.png`、`screenshots.json` 均进 tarball。

### F4 — 纠正 README 单文件阈值（P3）

**改了什么**：README.md 第 75 行改为与代码默认值一致：超过 `blobSizeCap`（默认 1 MiB）只记指纹不存内容、还原时跳过并计入 `skipped`；超 blob 预算（默认 500 MiB）不再存新 blob。与 README.en 163 的口径对齐。

## 未修项明细与建议

- **O1 blob 回收（P2，路线图项）**：当前 blob 为内容寻址、只增不删。建议后续做一轮 turn/baseline 清单反扫，把不被任何检查点引用的 blob 计入可回收候选（类似 dsh-backup 的 GFS 保留策略）。PLAN.md 第 59 行已把「blobs 容量上限与过期清理」列入规划，本轮不扩功能面。
- **O2 内部错误信息 / 绝对路径外显（P3）**：建议后续把 500 响应统一成 generic 文案，原始 `error.message` 只落 host 日志；`status.dir` 仅在设置面板需要时再下发。当前 peer 已经过 webServer 鉴权，暴露面限于本机，本轮不改以免掩盖真实诊断。
- **O3 locale 旧 json（P3）**：建议先确认 dsh 插件加载器是否读取包内 `locale/*.json`（插件列表标题 / 描述）；若不读，下一版从 `files` 移除或与内联文案对齐；若读，则补齐 `arc*` 等现行键。
- **O4 并发备份交错（P3）**：备份与 prune 可按 session/全局 promise 串行化，避免两次备份互相清理。低优先级。
- **O5 指纹复用窗口（P3）**：可在 mtime 差小于 1ms 时补一次哈希，而非直接复用旧 `sha`。
- **O6 找回非原子（P3）**：可在目标根内先落临时目录、整体写完再搬迁；本轮保持现有「异常整体回滚」语义。
- **O7 Windows 盘符（P3）**：跨平台发布前在 `isSafeArchiveEntryPath` / `isSafeStorageSegment` 补盘符前缀拒绝（`/^[A-Za-z]:/`）。
- **O8 配置数值校验（P3）**：可在 `loadConfig` 对数值字段补有限性 / 上下界校验。

## 已验证为安全 / 非缺陷的攻击面

下列条目逐条跑过探针或对照单测，确认不是问题，不列为缺陷：

- **路径穿越**：`../`、`../../`、绝对路径条目在 `isSafeArchiveEntryPath` 处被拒；探针在临时 home、仓库根、`/etc` 下均未扫到逃逸出的文件。
- **符号链接**：采集阶段跳过符号链接；演练 / 找回即使跟随归档内链接，写入侧仍落在临时目录或目标会话根内，不逃逸。
- **硬链接**：备份复制内容、不保留链接；找回写全新文件。
- **拒绝覆盖**：目标会话目录已存在时 `archiveRestoreSession` 返回 400，不覆盖（单测覆盖）。
- **模块开关边界**：`archive` 关闭时 `archiveCreate` / `archiveDrill` / `archiveRestoreSession` 拒绝（400）；`archiveVerify` / `archiveDetail` / `archiveList` / `archiveDelete` 仍放行——README.md 第 38 行明确「已有的存档仍可查看、校验、删除」，属预期行为。
- **落盘上限**：`pruneCheckpointStores` 按当前会话 id 跳过，不会误删正在写的会话目录；单测覆盖。
- **HTTP 层**：路由 `auth: "required"`，无准入 peer 时 fail-closed 返回 503；请求体 1 MiB 上限；方法名走白名单 + `Object.hasOwn`，防原型污染；GET 返回 405、嵌套路径返回 404。
- **客户端**：全仓无 `innerHTML` / `outerHTML` / `insertAdjacentHTML` / `dangerouslySetInnerHTML` / `eval`；动态文案、会话标题、会话编号、设置文件名全部作为 React 文本节点渲染（自动转义）；`useEffect` 监听（resize/scroll/pointerdown/keydown/interval）均有对应 cleanup。内联 ZH/EN 字典键 parity 一致，代码用到的 85 个文案键在字典里都有定义。
- **同装退让**：同一 profile 同时装 dsh-rewind 时，二周目不建检查点、不自动提交、助手操作行与快捷菜单不渲染；status 如实上报。

## 门禁结果

基线（main `2c89f0e`，修复前）：host 单测 26/26、client 静态 PASS、契约 19/19、e2e-host 20/20、e2e-turn 22/22。

修复后（review-fixes）：

| 门禁 | 0.4.0-rc.2（`/tmp/dsh040-install/.../dsh`） | 0.3.0-rc.5（bundled app） |
|---|---|---|
| `node --check index.js && node --check client.js` | 通过 | 通过 |
| `node scripts/test-host.mjs --strict` | 29/29（原 26 + 3 条回归） | 29/29 |
| `node scripts/check-client-static.mjs --strict` | PASS（FAIL=0 WARN=0） | PASS |
| `node scripts/check-runtime-contract.mjs` | 19/19 | 19/19 |
| `node scripts/e2e-host.mjs` | 20/20 | 20/20 |
| `node scripts/e2e-turn.mjs` | 22/22 | 22/22 |

e2e 均使用独立 `TMPDIR` 隔离 HOME / DSH_HOME；pnpm 走 `/tmp/pnpm-shim`。D1 的真机布局依据 0.4.0-rc.2 运行时源码 + 本机真实 `~/.dsh` 核对；0.3.0-rc.5 侧沿用 e2e 流文档 §6 的同构结论（legacy `settings.yaml` 迁移改名 + profile patch 体系），两端 e2e 均绿。
