# 二周目 NG+ 下一代可行性探索（0.2.x 收尾 / 0.3.0 图谱 / 0.4.0 收束 / 0.5.0 快捷升级）

日期：2026-12-30。基线：本仓 main `2c89f0e`，v0.2.0（回退引擎 + 存档 MVP）。
宿主证据取自 0.4.0 安装目录 `/tmp/dsh040-install/node_modules/@deepseek-ai/`（明文 JS）与 0.3.0-rc.5 `app.asar`；旧插件 `dsh-rewind` / `dsh-backup` 只读参考。
每条结论后附证据位置；查不到的写「未证实」。

## 一句话结论

下一阶段主体可行：图谱、归档治理、时间线读数、导出导入都有宿主接缝或可自建的落点；**但宿主不为普通 fork（分叉）会话持久化父子关系**——二周目图谱的父子/分叉点映射必须由本插件自己记；行级 diff、ZIP 读写、回收站属于自研零依赖代码；逐轮花费宿主不给价表，v1 建议先只展示 token 与耗时。

---

## §1 能力可行性总表

结论分三档：**可行**（宿主接缝现成，直接接）｜**需自建**（宿主无现成接缝，插件自己实现，但有边界）｜**有坑**（可行但要绕宿主限制，或存在未证实项）。

| # | 能力 | 宿主证据（包 / 文件 / 符号） | 结论 | 预估改动面 |
|---|---|---|---|---|
| 1 | 分叉父子关系落盘 | fork 子会话持久化头**不写** parentSession：`dsh-session-data/lib/index.js` `buildForkCreation`（header 只带 meta + `isSeeded`，`parentSource` 单列传入）；`dsh-session-persistence-jsonl/lib/index.js` `materializeCreateHeader`；`dsh-session-persistence/lib/index.js` `checkForkSource`。宿主只对 `origin:"subagent"` 子会话查父子（`dsh-session-persistence-jsonl/lib/index.js:3066`，`header.origin==="subagent" && header.parentSession===id`）。**实测**：本机 `~/.dsh/sessions`（0.3.0-rc.5）4 个 `isSeeded` 分叉子会话头均无 `parentSession`；18 个带 `parentSession` 的全部 `origin:"subagent"` | **需自建**：本插件在自有 storages 记 `childSessionId → {parentSessionId, forkAtSeq, turn, title, createdAt}` | 小：一张映射清单 JSON（并入现有 manifest 或新文件），回退流程写一条记录 |
| 2 | 分叉树会话列表与状态 | host 半区：`sessionPersistence.list()` / `listArtifacts()`（`dsh-session-persistence-jsonl/lib/index.js:2898/3441`），返回头快照；`sessionQuery.traceSession()`（`dsh-session-query/lib/index.js:1104` 服务名 `sessionQuery`，`:958-1000` 沿 `parentSession` 求 ancestors/descendants）——**对 fork 子会话无效**（头里没有 parentSession）。客户端：`ctx.sessions.list.getSnapshot().byId` 行节点带 `title / running / failed / updatedAt` 等（`dsh-client-ui-workspace/src/client/rows/Rows.tsx:52,299`） | **有坑**：整棵分叉树 = 插件自建映射 ∩ 宿主持久化头（标题/归档/运行态）；`traceSession` 只能用来补 subagent 父子，不能当主路径。插件 ctx 能否 `ctx.get("sessionQuery")` / `sessionPersistence` 已实测可达后者（本仓 `index.js:816,973`），`sessionQuery` 可达性未证实 | 中：host 半区加一个「按映射清单聚合头快照」的只读接口；客户端组装树/列表 |
| 3 | 宿主会话存储直读 | 布局实测：`<DSH_HOME>/sessions/<encoded-cwd>/<sessionId>/session.v4.jsonl.zstd`（+ `session.lock`）；路径段 `~XXXX` 编码见 `dsh-session-persistence-jsonl/lib/index.js:999 encodeSegment`、`:1048 projectDir`。本仓归档收集已在直读 `~/.dsh/sessions`（`index.js` 归档收集段） | **可行（优先走服务，直读兜底）**：枚举/读头优先 `sessionPersistence` 服务；直读 FS 仅作兜底，需复刻编码器与 zstd 帧遍历 | 小：编码器可从 `dsh-backup/lib/paths.js` 借鉴（只读参考） |
| 4 | 图谱点击跳转 / 恢复 | 客户端现成：`uiWorkspace.openSession(sessionId)`（本仓 `client.js:409`）；归档走 `workspaces.archiveSession`（本仓 `client.js:327`）；客户端契约另有 `unarchiveSession`（`dsh-client-ui-workspace/src/client/contract/slots.ts:381,469`） | **可行**：跳转直接 open；从归档恢复先 `unarchiveSession` 再 `openSession` | 小 |
| 5 | 回退前 diff 预览 | 检查点 blob 已内容寻址（本仓 `index.js:208-210` baseline/turn-N/blobs 布局；blobSizeCap 1 MiB、trackSizeCap 5 MiB，`index.js:125,182`）。宿主逐行 diff 用第三方包 `diff`（`dsh-workspace-changes/lib/index.js:7` `structuredPatch`），本仓零依赖不能引 | **需自建**：行级 Myers/LCS 零依赖实现；二进制/大文件阈值沿用现有 cap；旧侧取 blob，新侧取当前磁盘或较新检查点 blob | 中：diff 算法约 150–250 行 + 二进制识别 + 阈值/跳过策略；UI 挂现有回退确认条 |
| 6 | 归档枚举 / 搜索 / 恢复 / 删除 / 回收站 | 归档集持久化在宿主 workspace registry：`archivedSessionIds`（`dsh-workspace/lib/index.js:545`）；宿主内部有 `deleteSession`（`dsh-workspace/lib/index.js:1140`，整组删除 + 保留位 + `reserveDeletion` 锁，`:1150` 校验 `persistence.capabilities().delete`，jsonl 后端 `delete:true`，`dsh-session-persistence-jsonl/lib/index.js:2930-2944`）。**但**公开会话 RPC 与客户端工作区契约里未见 `deleteSession` 出口（`dsh-api-session-controller` 与 `dsh-client-ui-workspace` 源码 grep 无）；全文搜索是抽象 seam `sessionSearch`（`dsh-session-search/lib/index.js:36`，字段 title/prompt/response/…，`:4-11`），provider 是否装了未证实 | **有坑**：枚举/恢复/取消归档可行；删除优先尝试宿主 `deleteSession`（需先验证插件 ctx 可达 `workspaceRegistry`），不可达则插件自管删目录；回收站数据放自有 storages 目录；v1 搜索用标题/日期/自有清单过滤，不依赖全文索引 | 中：归档面板加状态列与恢复/删除动作；回收站清单 + 清理策略 |
| 7 | 时间线读数：token / 耗时 / 改动文件 / 花费 | 整日志累计投影：`sessionStats`（`dsh-session-stats/lib/index.js:16-25` turns/steps/llmMs/toolMs/ttftMs/decodeMs，`:52-160` fold）；`tokenUsage` 整日志累计（`dsh-api-session-controller/typert.host.js:269-274`）；逐轮 usage 在 `assistant/message` 的 `data.usage`（`dsh-session-stats/lib/index.js:47-51` 取 `outputTokens`）。宿主无逐轮改动文件清单（`dsh-workspace-changes` 走 git `diff-tree`）；**全仓无价格表**，`dsh-token-meter` 只做 token 启发式估算 | **有坑/需自建**：逐轮 token、耗时由事件 fold 或相邻投影差分得到；改动文件用本仓检查点 blob 比对；花费需要自维护价表，宿主不提供 | 中：host 半区逐轮读数 fold；v1 花费可砍 |
| 8 | 导出 / 导入 ZIP | 零依赖：node:zlib 自带 inflate/deflate。`dsh-backup/lib/zip.js` 519 行自写：`buildZip`（STORE 不压缩，`:213`）、`listZip`（`:276`）、`extractZip`（`:411`）、`readZipEntry`（`:497`），CRC32 自写（`:51`），读侧兼容 DEFLATE，带炸弹/条目数/体积上限 | **可行（可移植）**：zip.js 可整段收编或按 NG+ 数据格式裁剪；不打包 tar（backup-tar 走系统 subprocess，不收编） | 中：打包清单 = 检查点 + 存档清单 + 映射 + 配置；导入做清单校验与不覆盖已有 |
| 9 | 离线救援（rescue 脚本） | `dsh-backup/rescue/rescue.mjs` 1217 行独立 CLI：不启动 DSH，按 `DSH_HOME`/HOME 定位、列备份、校验、单会话找回、整份恢复 | **可行（裁剪移植）**：NG+ 的 rescue 只认自有检查点/存档格式，体量预计 300–500 行；形态：单文件 `.mjs` + 双击「点我恢复」包装 | 中（可后置） |
| 10 | 定时备份 | 宿主无插件闹钟/持久定时任务。定时器 mixin `std:timer`（`cordis-plugin-timer/lib/index.js:6`，timeout/setTimeout/setInterval）；`dsh-backup/lib/index.js:94-117` 记录 0.4 Web 不再供 Cordis timer，改用 fiber/effect 绑定生命周期的链式 timeout；`:5837` 锚点推算下一次间隔，启动补跑 + 失败退避 | **需自建（生命周期内链式调度）**：无 OS 级闹钟；进程退出期间错过的周期，下次启动补跑一次；锚点落盘 | 小-中：调度器可借鉴 backup 的 `createScopedTimeout` + 锚点语义 |
| 11 | 失败回合救援 | 失败状态在 `turn/end` 事件：`{ turn, reason }`，`reason.kind ∈ "error" | "aborted"`（`dsh-agent-loop/lib/index.js:818-846`）；行节点也有 `failed` 状态（`Rows.tsx:299`）。回退回填路径与现有回退一致：fork + `openSession` + `setDraftOn`（本仓 `client.js:391,409`，编辑流 `client.js:813-815`） | **可行**：识别失败轮用 `turn/end.data.reason`；救援复用现有 cutBefore 分叉通道，不需要新数据路径 | 小：失败轮打标 + 入口按钮 |
| 12 | 图谱入口界面落点 | 0.4 会话头部槽位清单（`dsh-client-ui-conversation/src/client/contract/slots.ts:237-283`）：`conversation.session.header`(single/session)、`conversation.session.header.lineage`(single/session)、`conversation.session.header.actions`(list/session)、`conversation.session.header.utilities`(list/session)、`conversation.session.header.corner`(single/session)、`conversation.session.header.views.actions`(list/root)、`conversation.header.leading`(single/root)。lineage owner props `{lineageSessionId, displayTitle, openTitle}`（`:500-507`）。0.3 asar 内上述 key 全部存在（asar 内 `dsh-client-ui-conversation/.../slots.ts` 逐一比对 FOUND） | **可行**：图谱入口首选 `conversation.session.header.actions`（标题旁操作，list 可挂多项）；`lineage` 槽是给面包屑祖先导航用的，不适合挂整棵树；不另加浮层 | 小：一个按钮 + 面板（面板形态见 §2） |
| 13 | 设置页落点 | 本仓现用 `plugins.bundle.config`（`client.js:1087,1307`，按包名挂插件详情页）；0.4 还存在 `plugins.bundle.settings`（owner `subject`，`dsh-client-ui-settings-models/src/client/PluginModels.tsx:19,78-79`） | **可行（有坑）**：现有 config 槽够用；0.4 上实际渲染哪个槽位未在真机核对，需门禁补一条静态/运行时断言 | 小 |

---

## §2 各能力推荐方案与要砍的范围

遵循 PLAN 设计原则：主题收敛、逐项可关、零依赖、能用官方槽位就不加浮层。

### 2.1 二周目图谱（对应 0.3.0）

**推荐方案**
1. **映射自建**：回退分叉成功后，在自有 storages 写一条边记录：`{ childSessionId, parentSessionId, forkAtSeq, turn, userText 摘要, title, createdAt }`。数据源就是现有回退流程已掌握的三个值：`sessionId`、`atSeq`、fork 返回的 `childId`（本仓 `client.js:391,396`），不需要新读事件。
2. **聚合树**：host 半区只读接口「取当前会话所在分叉树」= 插件映射清单（向上找 parent、向下找 children）+ 用 `sessionPersistence` 头快照补标题、cwd、归档/运行态。`sessionQuery.traceSession` 不作为主路径（它只沿宿主 `parentSession` 走，fork 子会话头里没有）。
3. **入口**：`conversation.session.header.actions` 挂一个「图谱」按钮；点开后面板（侧滑或下拉弹层，挂在会话头部区域，不做全局浮层）。面板内节点点击 → `openSession`；归档节点先 `unarchiveSession` 再打开。
4. **兼容**：老分叉（映射建立之前的历史会话）在树上显示为孤立节点，不强行关联。

**要砍的范围**
- 不做跨工作区/跨 cwd 的图谱合并；一棵树限定在当前 cwd 内。
- 不在图谱里做全文检索（v1 只按标题/轮次/时间过滤）。
- 不继承宿主 lineage 面包屑槽位（`lineage` 是祖先导航，语义不符）。

### 2.2 回退前 diff 预览（对应 0.4.0 收束）

**推荐方案**
- 两个检查点之间：文件清单按 sha 比对（现有 blob CAS 天然支持）；sha 不同的文件，旧侧读 `blobs/<old sha>`，新侧读当前磁盘文件（或较新检查点 blob）。
- 行级 diff 用零依赖 LCS/Myers 二方实现（约 150–250 行）；输出加/删/改三段，红绿着色复用现有确认条样式。
- 阈值沿用现有 cap：> 5 MiB 的文件只显示「大小变化、不展开」；二进制（首 8 KiB 含 `0x00`）只显示「二进制文件」。
- 预览数据来源：dryRun 阶段已能给出 restored/deleted/skipped 清单（现有 restore 路径），diff 是在其上补内容级对照。

**要砍的范围**
- 不做字符级/词级高亮；不做三栏对比视图。
- 图片、压缩包等二进制不出内容 diff。

### 2.3 归档治理（对应 0.3.x）

**推荐方案**
- **枚举**：host 半区聚合插件存档清单 + 宿主持久化头；客户端面板按时间/标题/归档态列出。
- **恢复**：宿主 `unarchiveSession` + `openSession`；检查点数据本来就在自有 storages，不随宿主归档丢失。
- **删除**：先验证插件 ctx 可达 `workspaceRegistry.deleteSession`（宿主内部整组删除 + 锁，见 §1 #6）；可达就走宿主，不可达再由插件自管：先移出注册表可见集合，再删 `$DSH_HOME/sessions` 下对应目录。删除动作必须二次确认，且只删本插件映射覆盖到的会话。
- **回收站**：清单放自有 storages 目录（不往宿主 registry 塞私有字段）；回收站条目保留被删会话的标题、时间、来源父会话、检查点引用；超过保留期（建议默认 30 天，可关）才物理清除。

**要砍的范围**
- 不做宿主归档集的批量导出；不做回收站的自动过期清理（v1 手动清 + 面板展示体积）。
- 不恢复已被宿主整组删除、日志已不存在的会话。

### 2.4 时间线节点读数（对应 0.3.x）

**推荐方案**
- **耗时**：轮次开始/结束事件时间戳（`step/start`、`turn/end` 的 `time`），host 半区 fold 出每轮毫秒数。
- **token**：逐轮 `assistant/message.data.usage` 累加（input/output/cacheRead/cacheWrite）；宿主 `tokenUsage`/`sessionStats` 是整日志累计，可作为整轮校验值，但逐轮数字要自己 fold。
- **改动文件**：本仓检查点 blob 相邻比对得出（与 diff 预览共用同一套文件清单）。
- **花费**：宿主无价表（§1 #7）。v1 建议**先砍费用**，只展示 token 与耗时；若后续要做，价表放插件配置（模型 → 输入/输出/缓存单价），不硬编码进代码。

**要砍的范围**
- 不做跨会话用量汇总报表；不做成本预警。

### 2.5 0.2.x 收尾：导出/导入 ZIP、离线救援、定时备份

**推荐方案**
- **ZIP**：移植 `dsh-backup/lib/zip.js` 的写侧（STORE）与读侧（STORE + DEFLATE），按 NG+ 自有格式裁剪；包内容 = 检查点 blobs、存档清单、分叉映射、插件配置。导入：先列条目清单预览，不覆盖已存在的会话/文件，校验失败整包拒绝。
- **定时备份**：生命周期内链式 `timeout` 调度（锚点落盘，重启后节奏不重置）；进程不跑期间错过的周期，下次启动补跑一次；失败按退避重试。调度开关进设置页，逐项可关。
- **rescue 脚本**：单文件 `.mjs`，不依赖插件加载；定位 `DSH_HOME`/HOME，列 NG+ 自有备份、校验 manifest、只补回缺失会话/检查点；配套一个双击启动的包装（macOS/Windows 各一）。

**要砍的范围**
- 不收编 dsh-backup 的整包面（系统 tar、加密、GFS 保留、GitHub 同步、凭据脱敏、隔离演练）；这些与「二周目」主题不收敛，需要时再单独立项。
- 定时备份不做后台常驻 daemon；不做跨机同步。

### 2.6 0.5.0 快捷升级：失败回合救援

**推荐方案**
- 失败轮识别：`turn/end.data.reason.kind === "error"`（aborted 不算失败）；在时间线/操作行给失败轮打标。
- 救援入口复用现有「回退到此 / 修改并重发」通道：分叉新会话 + 填回原问题；失败轮不额外发明数据路径。
- 「快捷升级」其余部分（一键继续、常用提示词）沿用现有 QuickMenu，不扩面。

**要砍的范围**
- 不做自动重试失败轮；不做失败原因归因分析。

---

## §3 建议的版本里程碑切分

门禁沿用现有五件套（`test-host.mjs --strict`、`check-client-static.mjs --strict`、`check-runtime-contract.mjs`、`e2e-host.mjs`、`e2e-turn.mjs`），每个里程碑补对应断言；不新增运行时依赖。

### M1（0.2.x 收尾-a）：ZIP 导出 / 导入
- **范围**：zip 读写移植；导出当前 NG+ 检查点 + 存档 + 映射 + 配置；导入预览 → 不覆盖恢复 → 清单校验。
- **验收测试点**：
  1. 导出的 ZIP 能用系统 `unzip` / 归档管理器打开，条目清单与 manifest 一致；
  2. 导入到隔离 home：会话/检查点文件齐全，已有同名文件被跳过不覆盖；
  3. 损坏/截断 ZIP 导入被拒绝并给出错误，不 partial 写入；
  4. 条目数、解压体积走上限保护（借鉴 zip.js 炸弹阈值）。
- **门禁**：test-host 补 ZIP 往返用例；e2e-host 加一次真实导出/导入校验。

### M2（0.2.x 收尾-b）：定时备份 + 启动补跑
- **范围**：链式 timeout 调度、锚点落盘、开关与间隔设置；启动时补跑一次错过的备份。
- **验收测试点**：
  1. 关闭开关后无定时器残留（fiber 卸载即取消）；
  2. 锚点写入持久化存储，重启后间隔从锚点推算；
  3. 错过周期后启动只补跑一次，不连续追多个周期；
  4. 备份失败走退避重试，不刷错误日志爆量。
- **门禁**：test-host 补调度锚点/补跑用例；静态检查确认无 `setInterval` 常驻泄漏。

### M3（0.2.x 收尾-c）：rescue 脚本骨架
- **范围**：独立 CLI 单文件；列备份、校验、单条目找回；不启动 DSH。
- **验收测试点**：隔离目录下用 rescue 恢复一个备份，文件数与 manifest 对齐；损坏备份报错退出码非 0。
- **门禁**：脚本 `node --check` 通过；文档写明手动演练步骤。

### M4（0.3.0-a）：分叉映射落盘
- **范围**：回退分叉成功后写边记录；映射清单读写、缺边容错；老会话作为孤立节点。
- **验收测试点**：
  1. 真实回退一次后，映射清单出现 child→parent→forkAtSeq 记录；
  2. 清理 storages 后插件启动不崩，缺失边按未知处理；
  3. 映射记录不含敏感字段（输入原文只留摘要）。
- **门禁**：e2e-turn 补映射断言（分叉后 child 能在清单里找到 parent 与切点）。

### M5（0.3.0-b）：图谱视图 + 头部入口
- **范围**：`conversation.session.header.actions` 按钮；面板展示当前树（父/子/轮次/标题/运行态）；节点点击 openSession；归档节点先 unarchive。
- **验收测试点**：
  1. 有分叉的会话头部出现图谱按钮，无分叉会话也可打开（显示孤立节点）；
  2. 面板内点击子会话跳转后，会话切换为对应 child；
  3. 0.3 与 0.4 两列车槽位断言通过（key/kind/scope/owner props）；
  4. 面板卸载无定时器/订阅残留。
- **门禁**：check-client-static 补新槽位契约；e2e-turn 加一次面板打开与跳转断言。

### M6（0.3.x）：归档治理 v1（枚举 / 恢复 / 删除 / 回收站）
- **范围**：归档面板状态列、恢复、删除（优先宿主 deleteSession，兜底自管）、回收站清单与手动清除。
- **验收测试点**：
  1. 归档会话在面板列出，含标题/时间/来源父会话；
  2. 恢复后宿主归档集移除、会话可打开；
  3. 删除前二次确认；删除后注册表与持久化日志均无残留（或自管路径一致）；
  4. 回收站条目可手动清除；被删会话的检查点不被误清。
- **门禁**：test-host 补归档/恢复/删除用例；先验证 `workspaceRegistry` 可达性，不可达时走兜底路径并有断言区分。

### M7（0.3.x）：时间线逐轮读数
- **范围**：每轮耗时、token（input/output/cache）、改动文件清单；整日志投影做校验。
- **验收测试点**：
  1. 真实两轮对话后，逐轮 token 与 `tokenUsage` 累计对得上；
  2. 每轮改动文件清单与检查点 blob 比对一致；
  3. 无 usage 上报的模型下读数显示「未上报」而不是 0。
- **门禁**：e2e-turn 补读数断言；不引入价表/费用展示。

### M8（0.4.0）：回退前 diff 预览
- **范围**：行级零依赖 diff；二进制/大文件阈值；确认条内红绿对照。
- **验收测试点**：
  1. 改动文本文件在预览里显示加/删行；
  2. 二进制与超阈值文件只显示类型/大小变化，不渲染 diff；
  3. diff 计算不阻塞主回退路径（大文件超时跳过）。
- **门禁**：test-host 补 diff 算法用例（相同/全删/全加/交织改动）；静态检查确认无第三方 diff 依赖。

### M9（0.5.0）：失败回合救援
- **范围**：失败轮识别打标；救援入口复用现有分叉通道。
- **验收测试点**：
  1. 注入一轮 `turn/end` reason=error 的事件，面板标记为失败；
  2. 失败轮救援走与现有回退相同的 fork + 填草稿路径；
  3. aborted 轮不标记为失败。
- **门禁**：test-host 补 reason 分类用例。

---

## §4 风险与未证实项

**未证实（落地前必须验证，不写进承诺）**
1. 插件 host 半区 `ctx.get("workspaceRegistry")` / `sessionQuery` / `sessionSearch` 是否可达。本仓已实测 `sessionPersistence` 可达；其余服务在插件公开运行时下的注入边界未核。不可达时全部退回自有映射 + FS 直读路径。
2. 0.4 设置页实际渲染 `plugins.bundle.config` 还是 `plugins.bundle.settings`。本仓 0.2.0 用 config 两列车工作过，但 0.4 真机未复核；门禁需补运行时断言。
3. fork 子会话的 live header 视图是否带 `forkLineage.sourceSessionId` 之类 reader-facing 字段（持久化头确认没有；内存视图未实测）。若有，可作为映射的补充校验，但不作为依赖。
4. 逐轮 `assistant/message.usage` 的字段覆盖：本机 e2e 假模型只给 `output_tokens`，真实模型的 input/cache 字段完整性未在真机采样。
5. 0.3 列车上头部槽位的 owner props 是否与 0.4 逐字段一致（key 已确认存在，props 未比对）。
6. `sessionSearch` 抽象 seam 在 0.4 安装里是否有 concrete provider；无 provider 时全文搜索不可用。

**风险**
- **宿主归档是软归档**：归档集只影响可见性与运行门禁（`archived-session-gate`），会话日志仍在磁盘；插件删除不能只依赖宿主归档态判断。
- **fork 映射是插件私有数据**：重装插件、换机导入旧备份后，历史分叉边可能缺失；图谱必须能容忍缺边。
- **zstd 多帧**：会话日志是分段 zstd 帧（实测单帧解压只能读到首段），直读 FS 做枚举/读数时要按帧遍历；host 服务路径无此问题。
- **零依赖约束**：diff、zip、调度器全部自研；体积与正确性要靠单测兜住，不能图快引入 `diff` / `archiver` / `node-stream-zip`。
- **双列车兼容**：0.3 与 0.4 的事件读取接缝已分流（session/page vs session/events，见 `e2e-turn.mjs:618`）；新读数功能同样要保留两路径兜底。

## §5 需要用户拍板的问题

1. **图谱面板形态**：头部按钮 + 会话区域内的侧滑/下拉面板（推荐，贴合现有 UI 结构，不加全局浮层）；还是注册成一个独立 `conversation.view` 视图页（信息容量大，但切换成本高）。
2. **删除路径与回收站**：推荐优先接宿主 `deleteSession`（整组删除、有锁），失败再自管删目录；回收站默认保留 30 天、手动清除。是否接受「删除不可恢复（除回收站期内）」的语义？回收站保留期要不要可配置？
3. **费用读数**：v1 只展示 token 用量 + 耗时 + 改动文件（推荐，避免维护价表）；还是随附一张内置模型价表，直接显示估算花费（价表随模型调价会过时，需要持续维护）？
4. **备份范围**：NG+ 备份只收自有检查点/存档/映射/配置（推荐，格式受控、零依赖）；还是收编 dsh-backup 的整包面（会话日志、设置、技能备份 + 隔离演练），体量与兼容面都显著变大？

---

## 附：证据索引（本仓）

- 检查点/存档布局：`index.js:125,182,208-210,370`
- host 取持久化服务：`index.js:816,973`
- 回退分叉 / 跳转 / 归档：`client.js:327,391,396,409,813-815`
- 现有槽位注册：`client.js:1087,1297,1301,1307`
- 契约清单与两列车事件分流：`scripts/check-runtime-contract.mjs`、`scripts/e2e-turn.mjs:615,618`
