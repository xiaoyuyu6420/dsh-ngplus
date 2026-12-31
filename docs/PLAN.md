# 二周目 NG+（dsh-ngplus）插件规划 v1

日期：2026-12-30 · 状态：已确认（2026-12-30 拍板，见 §10 / §11）
依据：[docs/research-2026-12.md](research-2026-12.md)（生态调研）、[docs/ROADMAP.md](ROADMAP.md)（早期备忘）

## 1. 要解决的事

DSH 里会话越聊越长。走错一步，现在只能开新会话重来，或者用一次性回退插件把原会话改掉。回退、归档、备份、对比各自都有插件，但没人把它们接成一条线：会话的过去既回得去、也存得住、还看得见。

二周目想把「一次会话的过去」变成三样东西：

- **回得去**：从任意一轮重开（分叉新会话，原会话不动），文件一起还原
- **存得住**：会话、设置、技能的本地存档与换机迁移
- **看得见**：二周目分支图谱、回退前 diff、分支之间对比择优

## 2. 定位与边界

**一句话**：DSH 的会话时间机器。
名字「二周目 NG+」：回退 = 新开二周目，原会话 = 一周目存档完整保留，备份 = 存档管理。

**目标用户与场景**

| 场景 | 用哪个模块 |
|---|---|
| 追问追偏了，想回到第 N 轮改问题重来 | 回退（已有） |
| 同一分叉点想试两条路，比一比选好的留下 | 收束（0.4） |
| 存档、换机、误删找回、升级前保底 | 存档（0.2） |
| 回退产生的归档会话越来越多，要能搜、能恢复、能清 | 归档治理（0.3） |
| 输入框旁想更快地复用提示词、找收藏、复制 | 快捷菜单（已有，0.5 升级） |

**明确不做**（调研结论：这些各有统治级在位者，塞进来就是 composer-plus 的路线，只有 16★）：

上下文压缩、远程/手机、IM 通道、创意生成、记忆/人格、模型接入、插件市场。

**设计原则**（来自调研里成功合集的共性）

1. 主题收敛：每个模块必须服务「会话时间机器」这个故事，功能之间互相联动，不并列堆砌
2. 逐项可关：每个模块/子功能独立开关；关掉就不写盘、不挂槽位、不注册工具
3. 可审计：设置页能看到每个模块的状态、数据大小、数据目录；声明 `dsh.dataDirs`，让 dsh-backup 这类工具能发现并备份二周目的数据
4. 不抢官方：官方有槽位就用官方槽位，能不加新界面就不加
5. 轻：零运行时依赖；不轮询；检查点/历史/收藏都有上限，到顶就清旧的并告知
6. 与旧插件共存不打架：dsh-rewind / dsh-backup 继续独立维护；同装时去重并提示，数据目录各自独立
7. 兼容优先：宿主每次升级先跑契约复核，0.3.x 和 0.4.x 两端都要过

## 3. 模块与版本

### 0.1.0 — 回退（已发布）

- 助手操作行「回退到此」：分叉新会话、原会话归档、原问题回填输入框
- 按轮检查点还原工作区文件：认 `.gitignore`，不需要 git，确认前显示「将还原 N 个文件，删除 M 个」
- 可选每轮前 git 自动提交
- 快捷菜单 v1：常用提示词、输入历史、一键继续、收藏（会话内）、复制本轮、休息提醒
- 0.3.0-rc.5 / 0.4.0-rc.2 全门禁通过

### 0.1.x — 底座补齐（不动功能面）

- 声明 `dsh.dataDirs`，让 dsh-backup 能发现 `~/.dsh/storages/dsh-ngplus`
- 和 dsh-rewind 同装检测：重复挂载只挂一次，设置里提示二选一
- 落盘上限：检查点 blobs、输入历史、收藏的容量上限与过期清理
- npm 发布（token 存入后）+ 投稿 awesome-dsh-plugin / DSH Get

### 0.2.0 — 存档（从 dsh-backup 收编，MVP）

dsh-backup 是 MIT、自有仓库，功能面齐全但体量大（41 万行含测试）。第一版只收最常用的四件事，放一个设置页「存档」页签：

- 手动备份：会话、配置、技能 → 本地存档目录
- 存档浏览与校验：只读列出归档里的会话/设置/技能，校验归档完整性
- 单会话找回：从归档里只补回一条会话，已有数据拒绝覆盖
- 隔离演练：解到临时目录验证「真的能恢复」

0.2.x 再补：换机向导（导出/导入 ZIP、预览）、离线救援（rescue，DSH 打不开也能恢复）、定时备份。
**0.2 不做**：加密、GFS 多代保留、GitHub 同步与脱敏、云同步——这些后置，等前四项有人用再说。

### 0.3.0 — 时间线（二周目图谱 + diff 预览 + 归档治理）

- 二周目图谱：当前会话的分叉树（哪些会话从哪一轮分出去、各自状态），点击可跳转/恢复
- 回退前 diff 预览：现在的确认条只有数字，升级成红绿文件 diff
- 归档治理：归档会话的搜索、恢复、回收站与批量清理（回退每次都会产生归档，这是自家功能的下游闭环）

### 0.4.0 — 收束（分支对比）

- 同一分叉点的两条分支并排对比回答，选中一条作主线，另一条留在归档
- 和回退共享同一套分叉语义（调研里 44 万下载的 agent-compare 没绑定回退）

### 0.5.0 — 快捷菜单升级

- 提示词片段库：标签、导入导出、项目级
- 跨会话收藏 / 置顶速查
- 自定义快捷动作 + 复制类动作（纯文本/引用）
- 失败回合救援：回答失败一键回退回填；最近 n 轮安全缓冲；断点续跑

### 版本顺序的取舍

按调研的证据强度排：回退（已有）→ 存档（备份是刚需，也是"时间机器"的另一半）→ 时间线 → 收束 → 快捷升级。
快捷菜单升级（0.5）虽然便宜，但证据弱于 P0 三项，放后面；如果 0.2 做完想先来一个低风险的快赢，可以提前，待你定。

## 4. 界面落点

| 落点 | 内容 | 版本 |
|---|---|---|
| 助手消息操作行（官方槽 `conversation.chat.assistant-actions`） | 「回退到此」 | 0.1 |
| 输入框旁（官方槽 `conversation.input.left`） | 「快捷 ▾」菜单 | 0.1 |
| 设置 → 插件 → 二周目 | 模块开关、存档面板、归档列表、数据目录与大小 | 0.2 |
| 会话头部或设置页 | 二周目图谱 / 时间线入口 | 0.3 |

原则：能用官方槽位就不加浮层；设置页只做一个页签，内部按模块分区。

## 5. 数据与存储

- 目录：`~/.dsh/storages/dsh-ngplus/`（checkpoints、archives、config.json 等），与 dsh-rewind、dsh-backup 各自独立
- `package.json` 声明 `dsh.dataDirs`，让 dsh-backup 能发现并纳入备份
- 所有落盘设上限：blobs 预算、历史条数、存档保留份数；关闭对应模块即停写
- 升级/卸载不删用户数据

## 6. 发布与市场

- npm：名字已定 `@xiaoyuyu6420/dsh-ngplus`，等 token 存入仓库后发布（publish.yml 已就位）
- 渠道：awesome-dsh-plugin（PR 模板已备好）、DSH Get（issue）、合并后 dshmarket 等自动收录
- README 继续保留差异对比章节；商店页打「工具向：会话时间机器」定位，避免被归到陪伴/模拟器类目（「世界线」名字已弃用就是这个原因）
- 门禁：host 单测 20、client 静态守卫、运行时契约 18、host e2e 14、真实轮次 e2e 22，两个宿主（0.3.0-rc.5 / 0.4.0-rc.2）各跑一遍；每个版本附 compat 文档

## 7. 风险

| 风险 | 应对 |
|---|---|
| 宿主 API 变动（0.4.1-alpha 已在发） | 每次升级先跑契约复核；engines 只声明实测过的版本线 |
| 模块越加越重，走成全家桶 | 每模块独立、可关；新模块先证明有人用（调研证据或 issue）再加 |
| 和 dsh-backup 功能重叠，用户不知道选哪个 | README 写明分工与边界；同装去重；数据协议互通（dataDirs）而非合并 |
| 存档格式兼容 | 0.2 先用自己的格式，读取 dsh-backup 归档作为「导入」来源（待定） |
| 合集的维护成本 | 零依赖、少界面、契约测试兜底；不追求覆盖面 |

## 8. 需要拍板

1. **0.2 存档 MVP 范围**：A) 只做手动备份 + 浏览校验 + 单会话找回 + 演练（推荐，快）；B) 一次把 dsh-backup 全功能搬进来
2. **版本顺序**：A) 存档 → 时间线 → 收束 → 快捷升级（推荐，按证据强度）；B) 先做快捷菜单升级（低风险快赢）
3. **0.2 的数据兼容**：A) 新格式，另做一个「导入 dsh-backup 归档」（推荐）；B) 直接复用 dsh-backup 的归档格式和目录
4. **时间线视图入口**：A) 会话头部按钮（推荐，离会话近）；B) 设置页页签
## 9. 热门插件可借鉴清单（2026-12-30 补）

数据口径：awesome-dsh-plugin 索引快照（30 天窗口 2026-11-29 → 12-28，18,281 条）。
只收「会话时间机器」主题内的思路；不做直接照搬，全部用官方槽位/宿主投影在二周目里原生重写。

### 9.1 建议纳入（主题内，需求已被验证）

| 热度来源 | 它的做法 | 二周目怎么借（原生） | 落点 |
|---|---|---|---|
| `lijiaqi-AI-Product-Manager/dsh-agent-compare`（44.1 万下载 / 677★） | 并排比 2–6 版回答/文件/网页，盲选或公开对照，审阅后采用改动 | 收束模块：同一分叉点两条分支并排 diff，**盲选**（先藏起是哪条分支）再揭晓，选中的作主线、另一条进归档；只做分支对话，不做文件/网页对比 | 0.4 |
| `MichengAI/dsh-archive-manager`（18.4 万 / 478★） | 设置页归档列表：按工作区搜索、恢复、删除 | 归档治理：回退产生的归档会话进「二周目」页，支持按工作区、关键词搜索、恢复并打开、删除 | 0.3 |
| `bowenliang123/dsh-context`（82.8 万 / 5,815★，官方推荐） | 会话内时间线、token/耗时/文件活动/命令执行；跨会话洞察 | 只借「每轮读数」：时间线节点上显示本轮 token、改了哪些文件；只读宿主投影，不做洞察页 | 0.3 |
| `Han-1413141/dsh-cost-meter`（35.6 万 / 880★） | 每步按峰谷价计价、累计成本 | 时间线节点显示本轮花费、整条分支累计花费（只读价表，不调模型）；不做独立预算面板 | 0.3 |
| `xrn1997/dsh-session-delete`（3.5 万 / 49★） | 给宿主没有的删除加回收站：可读正文、恢复、彻底删除 | 归档治理的回收站：删除先进二周目的回收站，可还原，彻底删除要二次确认 | 0.3 |
| `hkkz9522/dsh-session-manager`（3.8 万 / 231★） | 收藏、待回看、优先级、标签、批量 | 快捷菜单升级：跨会话收藏、标签、待回看清单 | 0.5 |
| `Da0Mine/dsh-talk-map`（3.6 万 / 12★） | 会话地图白板：卡片+连线，拖线带摘要分叉 | 时间线图谱：以当前会话为根的分叉树，不做全工作区白板 | 0.3 |
| `SiriLee/dsh-rewind`（11.5 万 / 374★，回退赛道头部） | 开放 issue：#120 失败回合一键回退回填、#121 缓存最近 n 轮、#130 侧边会话内回退 | 失败回合救援、最近 n 轮安全缓冲、侧栏会话的回退入口 | 0.5 / 0.3 |
| `kenryu42/cc-safety-net`（30.9 万 / 2,318★） | 执行前拦截破坏性命令 | 不进入命令拦截；只在回退前提示未提交改动、强制先打守护检查点（已有检查点引擎） | 0.3 |

### 9.2 观察（和主题沾边，但体量不值得进核心）

- `MichengAI/dsh-skills-manager`（19 万 / 709★）：技能管理——存档模块里能看到「哪些技能进了存档」即可，不单独做管理页
- `xt765/dsh-context-window`（1,109 下载）：上下文窗口档位切换——偏离主题，不做

### 9.3 不做（各有统治级在位者，热度再高也不跟）

`dsh-mobile-plugin`（远程 1,242 万）、`billion-context`（上下文压缩 303 万）、`dsh-market`（205 万）、`dsh-windows-mcp`、`dsh-remote`、`better-sidebar`、`dsh-pet`、`dsh-mcp-connector`、`dsh-connect-workbuddy`、`dsh-free-search`、`dsh-mnemon`、创意生成（cheso 等）、视觉（modlens / vision-router）、IM（dsh-im）、壁纸、任务看板。

### 9.4 关于「原生单插件 = 兼容性问题少」

这条成立一半，要讲清楚：

- **真实的好处**：单包、零依赖、一份 `engines.dsh`、一套契约测试；不会出现聚合包特有的问题——成员 peer 版本错配、路由撞车（dsh-web #2115）、成员不在已装清单不可审计（#2155）、同名工具互相遮蔽（vision-toolkit #208）、被迫整包使用（better-sidebar #1526）。
- **不会自动免疫的**：宿主自身升级照样可能改槽位/服务（0.2.2 改过 client slot API、0.4 把 `session/page` 改成 `session/events`）。靠的是每次宿主升级先跑契约复核、`engines.dsh` 只声明实测版本，而不是「原生」两个字。
- **代价**：功能越多，单包的回归面越大——所以每个模块逐项可关、有独立开关和测试，模块加进来自带门禁。

## 10. 拍板与 0.2.0 实施记录（2026-12-30）

用户确认按 v1 执行：§8 四个问题全部取推荐项（A）；§9 借鉴清单按现写法进 0.3 / 0.4 / 0.5；§9.4 的兼容性口径照写进 README。

- 0.1.x 底座补齐与 0.2.0 存档 MVP 合并为一个版本 **0.2.0** 发布（0.1.x 从未单独发包，npm 仍未发布）。
- 已落地（0.2.0）：
  - `package.json` 声明 `dsh.dataDirsVersion: 2` 与 `dsh.dataDirs`（`root: dshHome`、`path: storages/dsh-ngplus`、`role: config`、`exclude: ["*.tmp"]`）——按 dsh-data-dirs 协议，供 dsh-backup / dsh-config-manager 等兼容工具发现。
  - 同装检测：同一 profile 的 `package.json`（`dsh.profile.bundles` 或 `dependencies`）里同时有 `@xiaoyuyu6420/dsh-rewind` 与 `@xiaoyuyu6420/dsh-ngplus` 时，二周目的 host 不记检查点、不自动提交，client 的助手操作行与快捷菜单不渲染；设置页显示「二选一」提示。旧插件一行未动。
  - 落盘上限：`maxCheckpointSessions`（默认 200）/ `maxCheckpointBytes`（默认 512 MiB）——进程首次开新会话检查点时把最旧的会话检查点目录清到上限内（当前会话不动，warn 日志）；`maxArchives`（默认 20）——新建存档后清理超出份数的旧存档，返回值带 `pruned`。client 侧收藏上限 200 条/会话、输入历史 50 条/会话。
  - 存档 MVP（设置 → 插件 → 二周目 → 存档面板，官方槽 `plugins.bundle.config`，key = 包名）：手动备份（会话 `$DSH_HOME/sessions/**`、设置 `settings.yaml/settings.json`、技能 `$DSH_HOME/skills/**`，跳过 `session.lock` 与符号链接）→ 浏览与校验（逐文件 SHA-256）→ 隔离演练（解到临时目录逐份复核后清理）→ 单会话找回（目标已存在就拒绝，归档文件先校验再写）→ 删除；模块开关写入 `config.json` 的 `archive` 键（关掉不写新存档，`archiveCreate/Drill/Restore` 拒绝）。
  - 存档格式：目录 + `manifest.json`（`schema: 1`、`entries[].{path,size,sha256,mtimeMs}`），零依赖，不打包 tar/zip；`0.2.x` 的导出/导入 ZIP、离线救援、定时备份仍按计划后置。
  - 门禁更新：host 单测 26（新增存档闭环 / 模块开关 / 保留份数 / 检查点上限 / 同装检测×2）、运行时契约 19（新增 C12 `plugins.bundle.config`）、host e2e 20（新增 status + 存档五步）、真实轮次 e2e 22；0.3.0-rc.5 / 0.4.0-rc.2 两端全绿。

## 11. 第二轮拍板与 0.2.1 / 0.3.0 范围（2026-12-30）

依据：[docs/explore-0.3.md](explore-0.3.md)（可行性）、[docs/user-needs-2026-12.md](user-needs-2026-12.md)（需求侧）、[docs/REVIEW-0.2.0.md](REVIEW-0.2.0.md)（评审）。用户拍板：按 explore-0.3 §5 推荐项默认执行，逐步推进 0.3.0。

### 11.1 已发 0.2.1（补丁，不改功能面）

合并 review 修复（P1/P2/P3）、e2e-archive 36 项、UI 美化、文档；版本号 0.2.0 → 0.2.1。门禁：两端 host 单测 29/29、client 静态 PASS、契约 19/19、e2e-host 20/20、e2e-turn 22/22、e2e-archive 36/36。

### 11.2 explore-0.3 §5 四问（全部取推荐项）

1. **图谱面板形态**：会话头部 `conversation.session.header.actions` 挂「图谱」按钮 + 会话区域内的侧滑/下拉面板；不做全局浮层，不做独立 `conversation.view` 视图页。
2. **删除路径与回收站**：优先接宿主 `deleteSession`（整组删除、有锁）；插件 ctx 不可达时兜底走自管删目录。回收站放自有 `storages/dsh-ngplus`，默认保留 30 天、可在 `config.json` 配、默认手动清除 + 过期清理可关。
3. **费用读数**：v1 不显示花费；时间线节点只展示 token 用量、耗时、改动文件。价表以后再说。
4. **备份范围**：NG+ 备份只收自有数据（检查点、存档、分叉映射、配置）；不收编 dsh-backup 的整包面。

### 11.3 需求取舍（按需求侧调研建议）

- 0.3 收窄为三件事：**自家分叉树图谱 + 回退前文件 diff 预览 + 归档治理（搜索 / 回收站 / 子会话归属）**。
- 0.3 **不做**节点花费 / 费用折算（M7 只做 token/耗时/改动文件读数，2026-12-31 用户指示恢复；无上报如实写「未上报」）；不做通用画布白板（dsh-synapse / dsh-archived-chats 已在位，图谱必须绑自家分叉/回退事件）；不做 redo 前进栈。
- 0.4 收束（分支盲选对比）、0.5 失败回合救援维持原计划；0.5 的失败救援只在宿主官方失败态可识别时做，不自造重试入口。

### 11.4 0.3.0 里程碑顺序（细化自 explore-0.3 §3）

按风险从低到高、按依赖排序执行，每个里程碑两端全门禁：
M4 分叉映射落盘 → M5 图谱视图 + 头部入口 → M8 回退前 diff 预览 → M6 归档治理 v1（枚举 / 恢复 / 删除 / 回收站 / 搜索）→ M7 时间线逐轮读数（若保留，仅 token + 耗时 + 改动文件）→ M9 失败回合救援（0.5 前置）→ M1 ZIP 导出/导入 → M2 定时备份 → M3 rescue 脚本。
每批完成即汇报；改动只在新分支/worktree 上做，过门禁后合 main。

### 11.5 0.3.0 里程碑进度

- [x] **M1 导出/导入 ZIP**（2026-12-30）：`lib/zip.js`（零依赖 STORE 写 / STORE+DEFLATE 读、CRC32、条目名/符号链接/zip bomb 边界）；`/dsh-ngplus/transfer/export|import` 二进制路由；清单 `ngplus-export.json` 带逐文件 sha256；导入先 dryRun 预览、同名跳过不覆盖、清单外/篡改/截断整包拒绝不落盘、已有 `lineage.json` 按 child 合并；客户端存档面板加导出/导入按钮与预览确认条；`locale/*.json` 同步。门禁：host 单测 32/32、client 静态 PASS、契约 19/19、e2e-host 20/20、e2e-turn 22/22、e2e-archive 48/48（含 D 段 9 项），两端一致。设计记录见 [m1-export-import.md](m1-export-import.md)。
- [x] **M4 分叉映射落盘**（2026-12-30）：`lineage.json`（`{ schema: 1, edges: [{ child, parent, atSeq, summary, createdAt }] }`）落 `storages/dsh-ngplus/`；宿主 API `lineageRecord`（校验 / 摘要折叠截断 80 / 幂等覆盖 / 环拒绝 / 串行链并发不丢 / `maxLineageEdges` 默认 2000 剪枝）、`lineageTree`（连通块 = 祖先 + 后代，附带 live/冷会话 `exists` 与 `cwd`，取不到为 null）；客户端 `cutBefore` 在分叉并归档成功后尽力而为记边（回退/编辑重问/重新生成三处都带原问题摘要），失败不影响回退；坏 `lineage.json` 容错为空；M1 导入对已有 lineage 按 child 合并。门禁：host 单测 35/35（+3 用例）、client 静态 PASS、契约 19/19、e2e-host 20/20、e2e-turn 30/30（+E 段 8 项真机 fork→record→tree）、e2e-archive 48/48，两端一致。设计见 [m4-lineage.md](m4-lineage.md)。
- [x] **M5 二周目图谱 UI**（2026-12-30）：会话头部槽 `conversation.session.header.actions` 挂 28px 图标按钮 + `position: fixed` 悬浮分叉树面板（按按钮 rect 定位/翻面、视口夹边、resize/scroll 重排）；节点来自 `lineageTree` 连通块，按深度缩进，「当前」徽标，读数只给 id 前 8 位 / 切在第 N 条 / 运行中 / 会话已不在；点击 `uiWorkspace.openSession` 切换，已不在的节点只提示；加载/失败重试/空态齐全；14 个文案键四处同步（含补漏的 `lineageRunning`）；`check-runtime-contract` 新增 C13 断言头部槽契约；预览页加 `view=lineage` 与明暗两张截图。门禁：host 35/35、client 静态 PASS、契约 20/20、e2e-host 20/20、e2e-turn 30/30、e2e-archive 48/48，两端一致。设计见 [m5-lineage-ui.md](m5-lineage-ui.md)。
- [x] **M8 回退前文件 diff 预览**（2026-12-30）：新增 `preview` API（只读，语义与 `restore dryRun` 对齐）与 `lib/diff.js`（零依赖 LCS 行级 diff，裁公共前后缀、3 行上下文、输出上限）；返回文件清单（修改/新增/删除/跳过 + 原因）与前 20 条文本文件的 hunk；上限：清单 200 条、单文件 256 KiB、单方向 800 行、输出 160 行，二进制/过大/缺 blob 各自退化；客户端确认条改调 `preview`，加「查看将改动的文件（N）」展开清单与逐行 diff（+15 文案键四处同步）；预览页加 `view=diff` 与明暗截图。门禁：host 单测 38/38（+3）、client 静态 PASS、契约 20/20、e2e-host 20/20、e2e-turn 33/33（+F 段 3 项真机）、e2e-archive 48/48，两端一致。设计见 [m8-diff-preview.md](m8-diff-preview.md)。
- [x] **M6 归档治理 v1**（2026-12-30）：新增 6 个 API（`governanceList/governanceUnarchive/governanceDelete/recycleList/recycleRestore/recyclePurge`）；归档集取 `workspaceRegistry.archivedSessionIds` + `lineage.json` 摘要/父子 + `persistence.stat` header；删除守卫（子分支/运行中/非法 id）→ 先写自有回收站（默认 30 天，`recycleDays`/`recycleAutoPurge` 可配）→ 优先宿主 `deleteSession`，`Unsupported/UnknownSession` 时兜底自管删 JSONL 会话目录并摘归档集残留，写句柄占用（0.4）不绕过宿主直接 400；删会话不碰检查点、不删图谱边；客户端存档面板下加「归档会话」区块（搜索/取消归档并打开/二次确认删除/回收站还原与清除）。门禁：host 单测 49/49（+3）、client 静态 PASS、契约 20/20、e2e-host 20/20、e2e-turn 39/39（0.3，+G 段 6 项）/37（0.4，G 删除链路按设计跳过）、e2e-archive 53/53，两端一致。设计见 [m6-archive-governance.md](m6-archive-governance.md)。
- [x] **M7 时间线逐轮读数**（2026-12-31，按用户 2026-12-31 指示恢复并收尾）：`timeline {sessionId}` 只读汇总逐轮读数——轮次窗口/耗时来自 `turn/start`+`turn/end`，token 来自 `assistant/message.data.usage` 按轮聚合（input/output/cacheRead/cacheWrite/reasoning/total；无上报 `tokens:null` 且界面显示「未上报」，不当 0；total 不符带标记），改动文件来自检查点快照比对（added/modified/deleted/total）；不引入价表、不显示花费；上限 200 轮。客户端会话头部图谱面板加「轮次读数 / 分叉图谱」切换与读数列表（13 键四处同步）。门禁：host 54/54（+1 用例）、client 静态 PASS、契约 20/20、e2e-host 20/20、e2e-turn 44/44（0.3，+H 段 5 项真机 token 对账/改动文件/blob 对账/无花费字段）/42（0.4）、e2e-archive 53/53。设计见 [m7-m2-m3.md](m7-m2-m3.md)。
- [x] **M2 定时备份**（2026-12-31）：只备二周目自有数据（检查点、存档、分叉映射、配置），默认关闭；配置 `autoBackupEnabled` / `autoBackupIntervalHours`（1–720，默认 24）；链式 setTimeout 调度（无 setInterval，unref，dispose 清理）；锚点 `schedule.json`，错过多个周期只补跑一次、下一次从当前起算；失败按 5 分钟起翻倍退避、仅第 1 次及每 10 次记 warn；API `setAutoBackup` 与 `archiveList.autoBackup`；存档面板加开关与间隔下拉、下次/上次时间行（5 键四处同步）。门禁：host 54/54（+3 用例：调度/补跑/关闭开关/退避/设置接口）、client 静态 PASS、契约 20/20、e2e-host 20/20、e2e-turn 44/44（0.3）/42（0.4）、e2e-archive 53/53。设计见 [m7-m2-m3.md](m7-m2-m3.md)。
- [x] **0.3.1 稳定性补丁**（2026-12-31）：`lib/paths.js` 统一 `/` 相对路径 + 旧 Windows 反斜杠检查点读时归一化；启动回收无引用且超过 1 小时的孤儿 blob；`createArchive`/`deleteArchive` 串行化（修并发保留份数剪枝交错）；`restoreArchiveSession` 临时目录 + rename 原子化；0.4.1-alpha.1 契约复核 20/20 并写入 `engines.dsh`。门禁：ZIP 27/27、host 58/58、client 静态 PASS、契约 20/20、e2e-host 20/20、e2e-turn 44/44（0.3）/42/42（0.4、0.4.1）、e2e-archive 53/53。见 [0.3.1-hardening.md](0.3.1-hardening.md)、[compat-041.md](compat-041.md)。
- [ ] M9 失败回合救援（0.5 前置；按约定等宿主官方失败态，不做）
- [x] **M3 rescue 脚本**（2026-12-31）：`scripts/rescue.mjs` 单文件零依赖，不启动 DSH；`list` / `verify <id>` / `restore <id> --session <工作区>/<会话 id> [--out <目录>] [--force]`；只写会话日志（跳过 `session.lock`）、先整份校验、目标存在拒绝覆盖、临时文件+rename；损坏备份非 0 退出。`package.json` 加 `rescue` script；文档 [RESCUE.md](RESCUE.md) 含手动演练步骤；host 54/54（+1 用例）。
