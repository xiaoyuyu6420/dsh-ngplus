# 二周目 NG+

DSH（DeepSeek Harness）的时光机插件。名字取自游戏里的「二周目」：回退不是改写这一轮，而是新开一轮——原来的会话完整保留在归档里，随时可以跳回去继续走旧存档。

当前版本 0.4.0：**会话回退 + 文件还原 + 快捷菜单**（引擎来自 [dsh-rewind](https://github.com/xiaoyuyu6420/dsh-rewind) 0.3.9）、**存档**（会话 / 设置 / 技能的本地备份，可校验、可演练、可按条找回会话），以及 0.3 这一轮的收尾功能：换机导出导入、分叉图谱与归档治理、回退前 diff 预览、轮次读数、定时备份和离线 rescue 脚本。路线图和边界见 [docs/PLAN.md](docs/PLAN.md)。

0.4.0 新增「分支对比择优」：在会话头部「二周目图谱」里点「选择两条分支对比」，勾选两条同源分支后并排看它们从分叉轮开始的逐轮提问与回答；默认盲选（先不显示哪条是哪条），看完揭晓再把其中一条「采用作主线」——切过去并把另一条留在归档，不合并、不删数据。只对比对话文本，不对比文件或网页。

0.3.1 是稳定性补丁：检查点与归档的相对路径统一用 `/`（旧 Windows 反斜杠检查点读时自动归一化、仍可还原到子目录）；启动时回收无引用且超过 1 小时的孤儿 blob；存档备份/删除串行化，并发备份不再互相误删保留份数；单会话找回先写临时目录再原子切换；补测 0.4.1-alpha.1 并在 `engines.dsh` 声明。

0.3.0 相比 0.2.1 新增：ZIP 导出/导入（换机迁移，先预览再写、不覆盖同名文件）；分叉映射 `lineage.json` 与会话头部「二周目图谱」面板；回退前文件 diff 预览；归档会话治理（搜索、取消归档、删除进回收站、还原、清除）；图谱面板里的「轮次读数」（逐轮 token 输入/输出、耗时、改动文件；不显示花费，模型没上报就写「token 未上报」）；定时备份（只备二周目自有数据，默认关，可设间隔，错过周期只补跑一次，失败退避重试）；`scripts/rescue.mjs` 离线救援脚本（不启动 DSH 也能列备份、校验、找回单条会话）。

[English](README.en.md)

## 它现在能做什么

每条助手回答的操作行里多一个「回退到此」。点它之后：

1. 在这条提问之前分叉出一个新会话，原会话移入归档，历史一个字不改。
2. 可选：把这一轮之后改动的工作区文件还原回去。每轮结束存一份内容寻址检查点（认 `.gitignore`），工作区不是 git 仓库也能用。确认条先告诉你「将还原 N 个文件，删除 M 个」，你确认了才动手。
3. 新会话的输入框里回填原来的问题，改两个字就能重发。

![回退确认](assets/screenshots/rollback-confirm.png)

输入框旁还有一个「快捷 ▾」菜单：常用提示词、输入历史、一键继续、收藏、复制本轮为 Markdown、休息提醒。

| 回退前先看会动几个文件 | 改完问题再发 |
|---|---|
| ![](assets/screenshots/rollback-confirm.png) | ![](assets/screenshots/edit-box.png) |
| 回退后：新会话接上历史，原问题回到输入框 | 输入框旁的「快捷 ▾」菜单 |
| ![](assets/screenshots/after-rollback.png) | ![](assets/screenshots/quick-menu.png) |

可选的 git 自动提交：每轮开始前 commit 一次，只在会话工作区就是仓库根目录、且不在 merge/rebase 中时执行。默认开，配置在 `~/.dsh/storages/dsh-ngplus/config.json`。

## 存档（0.2.0 新增，0.3.0 补全）

设置 → 插件 → 二周目，详情页里有一块「存档」面板：

- **立即备份**：把会话（`$DSH_HOME/sessions/**`）、设置（legacy `settings.yaml` / `settings.json`，以及真机活动配置 `profiles/<名>/cordis.patch.yml`、`profiles/<名>/package.json`）、技能（`$DSH_HOME/skills/**`）复制进 `~/.dsh/storages/dsh-ngplus/archives/<编号>/`，每个文件记一份 SHA-256 清单。`session.lock`、符号链接、凭据类文件（`.credentials*`）、`node_modules` 与配置备份档不收录。
- **校验**：逐文件重算哈希，报「缺失 N 个 / 内容不一致 M 个」。
- **演练**：把整份存档解到临时目录、逐份复核后清理，验证「真的能恢复」。
- **会话**：列出这份存档里的会话，点「找回」把其中**一条**补回 `$DSH_HOME/sessions/`。目标已存在就拒绝，不覆盖；归档文件写入前先验哈希。
- **删除**：二次确认后删除整份存档。
- **模块开关**：关掉后不写新存档（`archiveCreate` / `archiveDrill` / `archiveRestoreSession` 都拒绝），已有的存档仍可查看、校验、删除。开关和上限写在 `config.json`（`archive`、`maxArchives` 默认 20、`maxCheckpointSessions` 默认 200、`maxCheckpointBytes` 默认 512 MiB）。

存档不打包 tar/zip，就是「目录 + `manifest.json`」，零依赖，坏了也看得出坏在哪。`package.json` 按 `dsh.dataDirs` 协议（v2）声明了 `storages/dsh-ngplus`，dsh-backup 这类兼容工具可以自动发现并纳入备份。

0.3.0 在存档面板里补上了：

- **导出 / 导入 ZIP**：把二周目存储（检查点、存档、分叉映射、配置）打成一个 ZIP，另一台机器先预览再导入；同名跳过不覆盖，清单外文件、篡改条目、截断包整包拒绝不落盘。
- **归档会话治理**：列出被回退归档的会话，可搜索、取消归档并打开；删除先写二周目回收站（默认保留 30 天，`recycleDays` / `recycleAutoPurge` 可配），回收站里可还原或清除。
- **定时备份**：只备份二周目自有数据（检查点、存档、分叉映射、配置），不动 DSH 的会话与设置；默认关闭，打开后默认每 24 小时一次，可改间隔；锚点存在 `schedule.json`，错过多个周期只补跑一次，失败按 5 分钟起翻倍退避、日志不刷屏。
- **离线救援**：`node scripts/rescue.mjs list | verify <id> | restore <id> --session <工作区>/<会话 id> [--out <目录>]`，单文件零依赖，不需要启动 DSH。详细步骤见 [docs/RESCUE.md](docs/RESCUE.md)。

要连 DSH 的会话、设置、技能一起整库迁移，当前仍推荐 [dsh-backup](https://github.com/xiaoyuyu6420/dsh-backup)。加密、整库回滚（覆盖现有数据）不做。

## 安装

适配 DSH 0.3.x、0.4.0-rc.x 和 0.4.1-alpha.1（都做过真机测试，契约复核记录在 [docs/](docs/) 里：[0.2.1-rc.2 → rc.5](docs/compat-rc5.md)、[0.2.1-rc.5 → 0.2.2-rc.5](docs/compat-022.md)、[0.2.2-rc.5 → 0.3.0-rc.2](docs/compat-030.md)、[0.3.0-rc.5 → 0.4.0-rc.2](docs/compat-040.md)、[0.4.0-rc.2 → 0.4.1-alpha.1](docs/compat-041.md)）。

```sh
# GitHub 直装
dsh plugin --profile web add github:xiaoyuyu6420/dsh-ngplus

# 或 Release tarball
dsh plugin --profile web add https://github.com/xiaoyuyu6420/dsh-ngplus/releases/download/v0.4.0/dsh-ngplus-0.4.0.tgz
```

桌面端：设置 → 插件 → 添加插件，填仓库地址或 tarball 本地路径，装完完全退出再打开。

**不要和 dsh-rewind 同时装**：两者的回退按钮和快捷菜单会重复出现。二选一；二周目是它的超集方向，数据目录各自独立（`~/.dsh/storages/dsh-ngplus/`），卸载互不影响。

真的同装也不会满屏两个按钮：二周目会读同一个 profile 的 `package.json`，发现 `dsh-rewind` 和自己同时在列表里就自动退让——不记检查点、不自动提交，助手操作行和快捷菜单都不渲染，只在二周目的设置面板里提示「二选一」。想换过来：在插件管理里停用或卸载 dsh-rewind，重启即可。

## 和旧插件的关系

- [dsh-rewind](https://github.com/xiaoyuyu6420/dsh-rewind)：继续独立维护，只要回退功能的话用它就够了。
- [dsh-backup](https://github.com/xiaoyuyu6420/dsh-backup)：继续独立维护，备份/演练/换机迁移目前是它最全。
- 二周目：把两者收进一个插件的合集方向，旧插件不动、不覆盖。备份模块收进来之前，备份请继续用 dsh-backup。

## 和其它回退 / 会话工具的差异

先说清楚：分叉回退和文件还原不是二周目独有，下面这几个同类插件各自有更强的地方。

| 插件 | 它强的点 | 和二周目的区别 |
|---|---|---|
| [PerryLink/dsh-checkpoint-rewind](https://github.com/PerryLink/dsh-checkpoint-rewind) | 三态检查点、fork 分叉、两两 diff、逐文件勾选恢复、设置页 | 它按操作粒度做检查点、可逐个文件挑选；二周目只按轮存检查点，回退前给整份文件清单与行级 diff，不提供逐文件勾选恢复 |
| [Anionex/dsh-turn-rewind](https://github.com/Anionex/dsh-turn-rewind) | 变更账本、drift 预览、选择性恢复 | 它偏账本与选择性恢复；二周目的差异在「回退即分叉 + 原会话进归档」，以及存档、备份、治理在同一插件里 |
| [liangmianya/dsh-synapse](https://github.com/liangmianya/dsh-synapse) | 会话谱系/关系视图，体量和生态更成熟 | 它的图谱更泛用、只读；二周目的图谱直接绑自己的分叉/回退边，节点可点击跳回归档会话，并附带归档治理（取消归档、回收站） |
| [Ultroncn/dsh-archived-chats](https://github.com/Ultroncn/dsh-archived-chats) | 归档会话的浏览与只读查看 | 它侧重「看」，二周目侧重「回得去、删得掉」：恢复原会话进活跃列表、删进回收站、按自有清单搜索 |

二周目自己的差异位：

- **回退即分叉**：原地撤销会把旧对话抹掉；二周目新开一轮，旧存档完整留在归档里，随时跳回去。不做 redo 前进栈，也不承诺「撤销上一次还原」。
- **一条线**：回退 + 分叉图谱 + 归档治理 + 存档/换机导出导入 + 定时备份 + 离线 rescue 在一个插件里，零运行时依赖。
- **回退前先看**：确认条给出「将还原 N 个文件，删除 M 个」、逐文件清单和文本文件的逐行 diff；二进制和超大文件只报大小变化。
- **轮次读数**：逐轮 token 输入/输出、耗时、改动文件，不引入价表、不显示花费，模型没上报就写「未上报」。
- **分支对比择优**：同一分叉点的两条分支并排看逐轮问答，默认盲选、揭晓后再采用一条，另一条归档。

不夸大的部分：备份只覆盖 DSH 的会话/设置/技能与二周目自有数据，不加密、不承诺跨插件归档互通（不读 dsh-backup 的归档），也不承诺整库回滚。

## 已知限制

- 检查点只记会话工作区内的文件；`.gitignore` 排除的路径不快照。
- 单文件超过 `blobSizeCap`（默认 1 MiB）只记指纹、不存内容，还原时跳过并计入 `skipped`；总量超过 blob 预算（默认 500 MiB）时不再存新 blob，跳过项如实上报，不会假装快照完整。
- 输入历史和收藏存在浏览器本地、按会话隔离（历史上限 50 条、收藏上限 200 条/会话）；回退/分叉后轮次号会变，旧收藏可能指向不同轮次。
- 存档 MVP 只做整库备份与单会话找回：不能只恢复设置或技能，不能整库回滚（会覆盖现有数据，所以没做）；不能从 dsh-backup 的归档导入（0.2.x 再说）。
- 存档里的会话列表只有会话编号、工作区、大小和时间，不解析会话正文（不引入 zstd 依赖）。
- 定时备份只备二周目自有数据（检查点、存档、分叉映射、配置），不备 DSH 会话/设置/技能；默认关闭。间隔按小时配置（1–720），错过多个周期只补跑一次，不连环追。
- 轮次读数的 token 来自宿主会话日志里的 `assistant/message.data.usage`；模型或宿主没上报时如实显示「未上报」，不做估算，也不折算成钱。
- 归档治理在 0.4 宿主上遇到正在写入的会话（active write handle）会拒绝删除，不绕过宿主自行删文件；0.3 宿主没有该能力时退回到删会话日志目录并由宿主清理归档集。
- rescue 脚本只找回会话日志（跳过 `session.lock`），不恢复设置、技能、检查点和存档。
- 同装退让只看同一个 profile 的 `package.json`；跨 profile 各装一个互不影响。
- 压缩（compaction）之后的轮次边界以宿主日志为准。
- Windows 上相对路径统一用 `/` 存储（`lib/paths.js`）；旧版本写的反斜杠检查点会在读取时归一化，但只针对本机工作区，跨机请走 ZIP 导出导入。
- 启动时的孤儿 blob 回收只删超过 1 小时且无检查点引用的 blob；不会在运行中主动扫描。

## 测试

0.4.0 在三个宿主上重跑全部门禁（0.3.0-rc.5 / 0.4.0-rc.2 / 0.4.1-alpha.1）：

| 门禁 | 0.3.0-rc.5 | 0.4.0-rc.2（0.4.1-alpha.1 同） |
|---|---|---|
| ZIP 对抗单测 | 27/27 | 27/27 |
| host 单测（含 M1/M4/M5/M6/M7/M8/M2/M3、0.3.1 稳定性与 0.4.0 分支对比） | 59/59 | 59/59（0.4.1-alpha.1 同为 59/59） |
| client 静态守卫 | PASS | PASS |
| 运行时契约（含 C13 头部槽） | 20/20 | 20/20 |
| host e2e（隔离 profile 真装真启） | 20/20 | 20/20 |
| 真实轮次 e2e（假模型两轮 + 分叉映射 + 分支对比 + diff 预览 + 归档治理 + 轮次读数） | 47/47 | 45/45（0.4.1-alpha.1 同 45/45；G 段删除链路按 0.4 写句柄设计跳过 2 项） |
| 存档 e2e（备份/校验/增改/演练/找回/删除/导出导入对抗） | 53/53 | 53/53 |

跑法见 [docs/RELEASE.md](docs/RELEASE.md)。

## 许可

MIT。社区插件，与 DeepSeek 官方无关。