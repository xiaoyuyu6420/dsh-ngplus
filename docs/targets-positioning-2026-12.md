# 竞品 / 需求跟踪与定位、下一方向（增量轮）

调研日期：2026-12-30（UTC+8）。基线：[research-2026-12.md](research-2026-12.md)（供给侧热度）、[user-needs-2026-12.md](user-needs-2026-12.md)（需求侧 issue 挖掘）、[explore-0.3.md](explore-0.3.md)（可行性分级）、[PLAN.md](PLAN.md) §11（拍板与 M1–M9）。本轮只做**增量 + 定位 + 下一方向**，不重复抄写已有结论。

本仓基线：main `bbd6ed8`，已发 v0.2.1，0.3.0 M1（ZIP 导出/导入）已合入。

---

## 0. 结论先行

### 0.1 五条最高信号发现

1. **回退赛道比上一轮判断的更挤，且出现了功能面接近 0.3 规划的直接对位者**：[PerryLink/dsh-checkpoint-rewind](https://github.com/PerryLink/dsh-checkpoint-rewind)（37★，npm 月下载 8,864，0.6.53，2026-12-27 发布）已做「工作区/配置/会话三态检查点 + 官方 fork 原语分叉 + 设置页两两 diff + 逐文件勾选恢复 + 守护检查点」；[Anionex/dsh-turn-rewind](https://github.com/Anionex/dsh-turn-rewind)（162★，8,718 下载，0.3.17，2026-12-19）做「变更账本 + 路径级 drift 预览 + 选择性恢复」。NG+ README §「和其它回退插件的区别」已诚实标注对手更强项，0.3 不能再把「分叉 + 文件还原」当独有卖点。
2. **NG+ 目前唯一证据相对扎实的空位，是「绑自家回退事件的会话分叉树」**：宿主不持久化 fork 父子关系（[explore-0.3.md](explore-0.3.md) §1#1）；[dsh-synapse](https://github.com/liangmianya/dsh-synapse)（1,453★，44,387 下载）的连线是地图侧推断、不写回父子关系（[#89](https://github.com/liangmianya/dsh-synapse/pull/89)，2026-12-29）；[dsh-archived-chats](https://github.com/Ultroncn/dsh-archived-chats)（34★，6,029 下载）谱系只读。PerryLink 是否持久化会话级父子映射，README 未提，**待读代码复核**（见 §5）。
3. **Agent 可调用的删除/归档工具已不再是空位**：[dsh-session-delete #17](https://github.com/xrn1997/dsh-session-delete/issues/17)（12 条评论，2026-12-24 关闭）已在 0.23.0 落地 `dsd_purge` 确认卡流程。上一轮 N11「先不做、观察」的判断维持，但证据要更新为「在位者已服务」。
4. **0.4 跟版仍是成片痛点，是交付底线而非功能机会**：本轮新命中——[SiriLee/dsh-rewind #134](https://github.com/SiriLee/dsh-rewind/issues/134)/[#136](https://github.com/SiriLee/dsh-rewind/issues/136)、[dsh-backup #159](https://github.com/xiaoyuyu6420/dsh-backup/issues/159)（open，最新宿主 e2e 失败）、[#161](https://github.com/xiaoyuyu6420/dsh-backup/pull/161)（PR v0.15.3 接受 0.4.0-rc.2）、synapse [#84](https://github.com/liangmianya/dsh-synapse/issues/84)/[#85](https://github.com/liangmianya/dsh-synapse/pull/85)、[agent-compare #263](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/263)、[session-manager #92](https://github.com/hkkz9522/dsh-session-manager/issues/92)/[#93](https://github.com/hkkz9522/dsh-session-manager/pull/93)、[context #336](https://github.com/bowenliang123/dsh-context/issues/336)。宿主 registry 当前 latest `0.4.0-rc.2`、alpha `0.4.1-alpha.1`（registry.npmjs.org，2026-12-30 抓取）。
5. **NG+ 自身仍零外部反馈、两站均未收录**：GitHub 0★/0 fork/0 issue，npm `@xiaoyuyu6420/dsh-ngplus` 仍 404；awesome-dsh-plugin 索引（18,281 条，updated 2026-12-29）与 dsh.market 清单（32,445 条）均无收录。0.3.0 上线前的第一竞争力是「可被发现」。

### 0.2 下一件最值得做的事

**先把 M4（分叉映射落盘）+ M5（自家分叉树图谱）做扎实**：这是相对 synapse/archived-chats 白板与只读谱系的唯一差异位，也是 0.3.0 对外能不能讲出区别的根本；其余 diff 预览、归档治理围绕它闭环。

---

## 1. 本轮增量跟踪

### 1.1 口径

- GitHub：`api.github.com/repos/{owner}/{repo}`、`/issues?state=all&sort=updated&per_page=15`、`/releases/latest`，2026-12-30 抓取；匿名限额 60 次/小时，本轮约 45 次调用。
- npm：`https://api.npmjs.org/downloads/point/last-month/<pkg>`（窗口 2026-11-30 → 2026-12-29）；registry 元数据取 `dist-tags.latest` 与 `time.modified`。下载含元数据解析/版本探测，不等于真实安装。
- 生态索引：[awesome-dsh-plugin.com/plugins.json](https://awesome-dsh-plugin.com/plugins.json)（18,281 条，updated 2026-12-29，下载窗口同上）；[dsh.market/plugins.json](https://dsh.market/plugins.json)（32,445 条，镜像快照，star 数较 GitHub API 滞后数小时到一天，本表以 GitHub API 为准）。
- 「上轮」列取自 [user-needs-2026-12.md](user-needs-2026-12.md) §1.1（同为 2026-12-30 早些时候抓取），用于看日内增量。

### 1.2 主竞品快照（2026-12-30 抓取）

| 插件 / 仓 | star（上轮） | npm 月下载（上轮） | 最新 release / 推送 | 本轮新变化（issue / PR / 版本） |
|---|---:|---:|---|---|
| [dsh-agent-compare](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare) | 701（701） | 474,985（461,676） | v4.3.0，2026-12-29 17:50；推送 12-29 18:25 | [#253](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/253) 用量预估、[#245](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/245) 失败诊断已随 4.3.0 闭环（[#260](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/pull/260)、[#268](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/pull/268)）；新 [#271](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/271)（结果卡滚动空白，12-30）、[#270](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/pull/270)（调色板外点/Esc 关闭） |
| [dsh-context](https://github.com/bowenliang123/dsh-context) | 5,834（5,832） | 671,742（643,117） | v0.101.3，2026-12-29；推送 12-30 07:47 | [#346](https://github.com/bowenliang123/dsh-context/issues/346) 时间线自适应触发 React #185（12-30 open）；[#345](https://github.com/bowenliang123/dsh-context/issues/345) `apply_patch` 写入未计入文件活动；[#315](https://github.com/bowenliang123/dsh-context/issues/315) 按模型统计 token/成本仍 open（4 评论）；[#340](https://github.com/bowenliang123/dsh-context/issues/340) 心跳未消费响应体致 FD 累积 |
| [dsh-cost-meter](https://github.com/Han-1413141/dsh-cost-meter) | 882（882） | 275,517（267,680） | v1.9.143，2026-12-30 04:32；推送 12-30 11:02 | [#792](https://github.com/Han-1413141/dsh-cost-meter/pull/792) 今日 token 综合单价；[#781](https://github.com/Han-1413141/dsh-cost-meter/issues/781)/[#782](https://github.com/Han-1413141/dsh-cost-meter/pull/782) Codex 非 2xx 响应体未取消、FD 累积；多为计费币种/额度 bug，无「在回退分支上显示花费」的直接诉求 |
| [dsh-archive-manager](https://github.com/MichengAI/dsh-archive-manager) | 479（479） | 142,797（139,341） | v1.12.3，2026-12-29 13:52；推送 12-29 13:43 | [#155](https://github.com/MichengAI/dsh-archive-manager/issues/155)/[#156](https://github.com/MichengAI/dsh-archive-manager/pull/156) 热重载后复用已关闭 storage domain；[#154](https://github.com/MichengAI/dsh-archive-manager/issues/154) 要备份导入 + 字体调大；[#152](https://github.com/MichengAI/dsh-archive-manager/issues/152) 按工作区自动归档规则已关闭；[#151](https://github.com/MichengAI/dsh-archive-manager/issues/151) 0.4-alpha 被拒加载已关闭 |
| [dsh-rewind-plugin](https://github.com/SiriLee/dsh-rewind)（原地回退头部） | 380（378） | 98,957（96,765） | v0.30.2，2026-12-30 04:40；推送 12-30 05:23 | [#137](https://github.com/SiriLee/dsh-rewind/issues/137)/[#138](https://github.com/SiriLee/dsh-rewind/pull/138) 非 2xx 响应体未消费致渲染进程 FD 泄漏；[#135](https://github.com/SiriLee/dsh-rewind/pull/135) side 会话回退后回填 composer；[#134](https://github.com/SiriLee/dsh-rewind/issues/134)/[#136](https://github.com/SiriLee/dsh-rewind/issues/136) DSH 0.4.x 兼容；[#130](https://github.com/SiriLee/dsh-rewind/issues/130) side 会话回退已随 v0.30.0 落地；[#128](https://github.com/SiriLee/dsh-rewind/pull/128) 检查点 store 迁 Rust 内核 |
| [dsh-synapse](https://github.com/liangmianya/dsh-synapse)（画布分支工作区） | 1,453（1,452） | 44,387（46,068） | GH release v0.5.11（11-24）；npm latest 0.5.13（11-29 后未再发版）；推送 12-18 12:40 | [#90](https://github.com/liangmianya/dsh-synapse/pull/90) 声明 `dsh.dataDirs` 让画布状态可被备份发现（12-30 开 PR，回应 [#87](https://github.com/liangmianya/dsh-synapse/issues/87) 诉求）；[#89](https://github.com/liangmianya/dsh-synapse/pull/89) 原生 fork 按唯一继承轮次连线（修 [#81](https://github.com/liangmianya/dsh-synapse/issues/81)），推断连线不写回父子；[#88](https://github.com/liangmianya/dsh-synapse/pull/88) 触摸平移/捏合缩放；[#84](https://github.com/liangmianya/dsh-synapse/issues/84)/[#85](https://github.com/liangmianya/dsh-synapse/pull/85) 0.4 ChatSnapshot 读取修复 |
| [dsh-session-delete](https://github.com/xrn1997/dsh-session-delete)（回收站） | 54（50） | 32,261（30,458） | V0.26.1，2026-12-29 21:46；推送 12-29 21:43 | [#17](https://github.com/xrn1997/dsh-session-delete/issues/17) Agent 删除工具 `dsd_purge` 已落地、12-24 关闭；[#19](https://github.com/xrn1997/dsh-session-delete/issues/19) DSBOT 多 part 会话分组清理（5 评论，已关闭）；[#22](https://github.com/xrn1997/dsh-session-delete/issues/22) `DSH_HOME` 符号链接误判不可读；[#20](https://github.com/xrn1997/dsh-session-delete/issues/20) 隐藏目录被当会话扫描误报 |
| [dsh-session-manager](https://github.com/hkkz9522/dsh-session-manager) | 237（236） | 30,171（28,464） | 无 GH release；npm 0.8.7（12-29 17:19）；推送 12-29 17:15 | [#95](https://github.com/hkkz9522/dsh-session-manager/issues/95) side 会话加删除（12-30 open，新诉求）；[#92](https://github.com/hkkz9522/dsh-session-manager/issues/92)/[#93](https://github.com/hkkz9522/dsh-session-manager/pull/93) 0.4.0-rc1 跨工作区移动丢 cwd；[#89](https://github.com/hkkz9522/dsh-session-manager/issues/89) 标签点选已有标签已关闭 |
| [dsh-archived-chats](https://github.com/Ultroncn/dsh-archived-chats)（归档搜索 + 只读谱系） | 34（34） | 6,029（5,941） | v2.0.14，2026-12-22 06:08；推送 12-22 05:41 | [#139](https://github.com/Ultroncn/dsh-archived-chats/pull/139) 归档搜索进度跨导航保留；[#138](https://github.com/Ultroncn/dsh-archived-chats/issues/138) 搜索刷新/切页从头开始；[#137](https://github.com/Ultroncn/dsh-archived-chats/pull/137) 隔离会话预览；README 确认：ZIP 导入前预览、跳过已有 ID 不覆盖；谱系只读 |
| [dsh-backup](https://github.com/xiaoyuyu6420/dsh-backup)（自家旧插件） | 58（58） | 5,593（5,280） | v0.15.2，2026-12-29 12:56；推送 12-29 12:56 | [#159](https://github.com/xiaoyuyu6420/dsh-backup/issues/159) open：最新 `@deepseek-ai/dsh` 致 e2e 失败（host-compat）；[#161](https://github.com/xiaoyuyu6420/dsh-backup/pull/161) PR v0.15.3：接受 0.4.0-rc.2、doctor 跳过 runtime 目录；[#155](https://github.com/xiaoyuyu6420/dsh-backup/issues/155) 大会话深校验跳过致轮换暂停仍 open |
| [dsh-talk-map](https://github.com/Da0Mine/dsh-talk-map)（白板地图） | 12（12） | 25,849（npm 包名 `dsh-talk-map`，0.8.125，12-28；上轮索引 35,686） | v0.8.71（GH，12-13）；推送 12-28 07:35 | [#8](https://github.com/Da0Mine/dsh-talk-map/issues/8) 与市场插件 UI 冲突仍 open（12-27）；[#6](https://github.com/Da0Mine/dsh-talk-map/issues/6) 上千会话加载不出仍 open |
| [dsh-ngplus](https://github.com/xiaoyuyu6420/dsh-ngplus)（本插件） | 0（0） | 404（404） | v0.2.1，2026-12-30 10:49；推送 12-30 10:57 | 0 issue / 0 fork；npm 未发布；awesome 索引与 dsh.market 均未收录 |

### 1.3 上一轮之后新进入视野的竞品（长尾与相邻）

索引/market 扫描（关键词：rewind / fork / branch / archive / backup / restore / snapshot / checkpoint / lineage / trash / recycle / rescue / handoff / history / compare）。star 为 GitHub API，下载为 npm registry last-month；标注「索引」者为 awesome 快照口径、本轮未取 registry 下载。

**回退 / 检查点 / 分叉（直接相邻）**

| 仓 | star | npm 月下载 / 版本 | 定位与证据 |
|---|---:|---:|---|
| [PerryLink/dsh-checkpoint-rewind](https://github.com/PerryLink/dsh-checkpoint-rewind) | 37 | 8,864 / 0.6.53（12-27） | 三态（工作区/配置/会话）检查点；变更前自动捕获，git 对象优先、非 git 目录降级硬链接增量 copy；`Session.readonlyView().fork` 分叉新子会话、原会话零破坏；设置页两两检查点逐行/双栏 diff + 逐文件勾选恢复；回滚前强制守护检查点；`maxSnapshots` 50、`maxSnapshotBytes` 512 MiB（README 2026-12-28 抓取）。本轮最直接对位者 |
| [Anionex/dsh-turn-rewind](https://github.com/Anionex/dsh-turn-rewind) | 162 | 8,718 / 0.3.17（12-19） | Change Ledger 持久化账本；消息锚点文件恢复；路径级 drift 预览 → 全量/选择性恢复计划 → 恢复后校验；不 commit/stash/reset；README 称永不替用户决定回退哪些改动 |
| [wengyirong/dsh-session-rewind](https://github.com/wengyirong/dsh-session-rewind) | 0 | 未发 npm | 编辑用户消息重发：按上一个回复 fork，归档源会话、视图切到分支（源会话被替换，不是双份保留）；2026-12-18 创建 |
| [sen5yal-zz/dsh-conversation-snapshot-restore-delete](https://github.com/sen5yal-zz/dsh-conversation-snapshot-restore-delete) | 0 | 未发 npm | 自动快照、一键连会话带文件回滚、清理删除、整份 DSH 备份；社区 fork 自 qingweimahuadong 同名包 v1.3.4；2026-12-28 创建 |
| [xCube007/dsh-message-rewind](https://github.com/xCube007/dsh-message-rewind) | 7 | 7,720 | 消息级回退；推送 12-27 |
| [DDDMUC/dsh-delete-turn](https://github.com/DDDMUC/dsh-delete-turn) | 14 | 6,227 | 删轮次；推送 12-26 |
| [kza20080815-cmd/dsh-user-message-edit](https://github.com/kza20080815-cmd/dsh-user-message-edit) | 0 | 未取到 | 编辑用户消息另开分支重生成，原对话保持不变（12-29 新入索引） |

**归档 / 回收站 / 清理（长尾极长）**

| 仓 | star | npm 月下载 / 备注 |
|---|---:|---|
| [dafeiyu-dev-coder/dsh-auto-archive-cleaner](https://github.com/dafeiyu-dev-coder/dsh-auto-archive-cleaner) | 0 | 22,581 / 2.22.0（12-28）；自动归档清理，索引 26,777 |
| [Ansellwan/DeepSeekHarness-Session-Delete](https://github.com/Ansellwan/DeepSeekHarness-Session-Delete) | 13 | 6,115（索引），包名 `dsh-session-clean` |
| [PerryLink/dsh-archive-check](https://github.com/PerryLink/dsh-archive-check) | 3 | 4,169 |
| [HERO476/dsh-conversation-recycle-bin](https://github.com/HERO476/dsh-conversation-recycle-bin) | 1 | 4,948 |
| [kittimzhe/dsh-session-export](https://github.com/kittimzhe/dsh-session-export) | 2 | 4,557，会话导出审计 |
| [Shirohazju/dsh-delete-history](https://github.com/Shirohazju/dsh-delete-history) | 0 | 索引；批量永久删除本地历史并清子代理日志/缓存/附件 |
| [3542967095/dsh-session-delete](https://github.com/3542967095/dsh-session-delete) | 4 | 回收站 + 多选 + 侧边批量删/归档（12-24） |
| [jyh789/dsh-session-safe-delete](https://github.com/jyh789/dsh-session-safe-delete) | 0 | 删除 + 10 天回收站；运行中回合先取消；恢复带回原工作区位置（12-25） |
| [zzl0244/dsh-session-mytrash](https://github.com/zzl0244/dsh-session-mytrash) | 0 | 回收站保留期可配（默认 14 天），到期先进反悔窗口再清（12-22） |
| [3281936355/dsh-session-permadelete](https://github.com/3281936355/dsh-session-permadelete) | 0 | 行菜单永久删除，清子代理/侧聊/缓存/归档/置顶（12-25） |
| [DDNdles/dsh-archive-manager](https://github.com/DDNdles/dsh-archive-manager) | 1 | 923，按项目分组归档页 + 全文检索 + 一键恢复（12-21） |
| [AmyIrene/dsh-session-file-recycle](https://github.com/AmyIrene/dsh-session-file-recycle) | 0 | 会话与文件回收站，删错可找回（12-29） |
| [baifenzhiyi-cn/dsh-archive-cleanup](https://github.com/baifenzhiyi-cn/dsh-archive-cleanup) | 0 | 设置页会话清理，一键删已归档/未分组（12-29） |

**会话搜索 / 交接 / 同步 / 备份**

| 仓 | star | npm 月下载 / 备注 |
|---|---:|---|
| [PerryLink/dsh-session-sync](https://github.com/PerryLink/dsh-session-sync) | 57 | 9,154，跨设备会话同步（git 通道） |
| [TOBYCAI/dsh-sessions-manager](https://github.com/TOBYCAI/dsh-sessions-manager) | 54 | 11,243（索引） |
| [Anlerway/dsh-session-navigator](https://github.com/Anlerway/dsh-session-navigator) | 70 | 4,129 |
| [gifts1912/dsh-warmpass](https://github.com/gifts1912/ai-chat-history-resume-session-handoff-claude-code-codex-cursor-warmpass) | 0 | 6,787，历史会话续跑交接 |
| [BlueOcean3214/dsh-handoff-session](https://github.com/BlueOcean3214/dsh-handoff-session) | 10 | 6,368 |
| [lukstei/dsh-plugins#dsh-session-handoff](https://github.com/lukstei/dsh-plugins) | 24 | 4,755，会话交接 schema |
| [PerryLink/dsh-composer-history](https://github.com/PerryLink/dsh-composer-history) | 23 | 7,161，输入历史 |
| [0x0air/dsh-message-search](https://github.com/0x0air/dsh-message-search) | 0 | 397，会话名+正文搜索跳原句（12-29） |
| [liuhange789/dsh-chat-search](https://github.com/liuhange789/dsh-chat-search) | 0 | 622，跨历史会话全文索引检索（12-22） |
| [xiaoniangaoh/dsh-backup](https://github.com/xiaoniangaoh/dsh-backup) | 0 | 备份记忆/插件配置/设置；目标可选 GitHub、WebDAV、S3、OneDrive、OpenList（12-22 创建，12-29 推送） |
| [lire1131/dsh-undo-savepoint](https://github.com/lire1131/dsh-undo-savepoint) | 213 | 崩溃救急：撤销配置/插件改动、快照备份、离线救援工具（market 镜像口径） |
| [xiajiajun516/dsh-config-manager](https://github.com/xiajiajun516/dsh-config-manager) | 469 | 整包配置 ZIP 一键还原（market 镜像口径） |
| [2016012036liuyun/dsh-context-safety-kit](https://github.com/2016012036liuyun/dsh-context-safety-kit) | 0 | 子包 `dsh-context-archive`（事件历史增量归档、压缩前冻结快照）与 `dsh-snapshot-history`（快照历史页、备注、确认回滚）（12-29） |

> 注：market 清单里 `dsh-session-delete` / `dsh-archive-manager` / `dsh-cost-meter` / `dsh-session-manager` 等同名 fork 各有 20–80 个，绝大多数 0–5★、无持续发布，长尾不构成对位威胁；上表只列有下载或近期推送的。

### 1.4 跨仓新观察（上一轮未记录的模式）

1. **检查点可靠性是对位者正在踩的坑，NG+ 已有对应工程约束可继续保持**：PerryLink 侧 [#57](https://github.com/PerryLink/dsh-checkpoint-rewind/issues/57) 复制恢复非原子、可留部分残留；[#56](https://github.com/PerryLink/dsh-checkpoint-rewind/issues/56) 捕获警告被丢弃、不完整快照被报成功；[#55](https://github.com/PerryLink/dsh-checkpoint-rewind/issues/55) 删一个会话的检查点可误删跨会话共享 pin；[#58](https://github.com/PerryLink/dsh-checkpoint-rewind/issues/58) 内容去重丢掉会话/配置元数据。NG+ 现状：跳过项如实上报、上限清理只动最旧会话且当前会话不动（[PLAN.md](PLAN.md) §10），方向正确。
2. **渲染进程 FD / 响应体泄漏是跨仓反复出现的雷区**：rewind [#137](https://github.com/SiriLee/dsh-rewind/issues/137)、context [#340](https://github.com/bowenliang123/dsh-context/issues/340)、cost-meter [#781](https://github.com/Han-1413141/dsh-cost-meter/issues/781)/[#782](https://github.com/Han-1413141/dsh-cost-meter/pull/782) 同型问题。NG+ 轮询/监听口径继续收窄，不引入长驻 fetch。
3. **dataDirs 声明正在成为生态共识**：synapse [#87](https://github.com/liangmianya/dsh-synapse/issues/87) 诉求 → [#90](https://github.com/liangmianya/dsh-synapse/pull/90) PR（12-30）。NG+ 0.2.0 已按 v2 协议声明 `storages/dsh-ngplus`（package.json `dsh.dataDirs`），领先半步，保留并在 README 写明。
4. **对比赛道头部仍在快速迭代**：agent-compare 4.3.0 把上一轮记录的 [#253](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/253)（用量预估/上限）、[#245](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/245)（失败诊断）闭环；0.4 收束的「失败要看得见产物是否保留」有了现成参照。
5. **侧栏/side 会话的回退与删除是新增诉求点**：session-manager [#95](https://github.com/hkkz9522/dsh-session-manager/issues/95)（side 会话删除，12-30）、rewind [#130](https://github.com/SiriLee/dsh-rewind/issues/130)（side 回退已落地）。NG+ 侧会话入口视宿主槽位排 0.3/0.5，维持原判断。

---

## 2. 定位与差异化

### 2.1 护城河逐项核对（证据判定：别人已有 / 部分空位 / 待核）

| NG+ 主张 | 证据 | 判定 |
|---|---|---|
| **非破坏回退语义：fork 新会话，原会话归档保留、可跳回** | PerryLink README：调官方 `Session.readonlyView().fork` 分叉新子会话，「原会话记录零破坏」；wengyirong fork 后归档源会话、视图替换；Anionex 从恢复点重启；SiriLee 原地回退、从不 fork（仓描述）。 | **别人已有，不构成壁垒**。NG+ 的差异只剩：原会话进**自家归档**、归档可跳回；「fork 保留原会话」本身已被多家实现 |
| **检查点 blob：内容寻址、免 git、按轮存** | PerryLink：git object 优先、非 git 降级硬链接增量 copy，三态快照、按工具调用前+间隔捕获；Anionex：Change Ledger 账本；NG+：CAS blob、按轮、认 `.gitignore`、1 MiB/5 MiB 阈值。 | **别人已有近似**。差异在按轮 vs 按工具调用、零运行时依赖、免 git 降级路径；工程细节可讲，不构成独占 |
| **自家分叉映射落盘 + 会话分叉树视图** | 宿主不持久化 fork 父子（[explore-0.3.md](explore-0.3.md) §1#1，本机 0.3.0-rc.5 实测）；synapse 地图侧推断连线、推断边不写回父子（[#89](https://github.com/liangmianya/dsh-synapse/pull/89)）；archived-chats 谱系只读；PerryLink README 未提会话级父子映射（**待读代码复核**）。 | **最接近独有**，但证据目前只到 README/issue 层；M4 落盘前应翻 PerryLink/Anionex 代码确认对方是否已存 parent-child 清单 |
| **不覆盖导入：已有数据拒绝覆盖、导入预览** | archived-chats README：导入预览、跳过已有 ID 不覆盖；NG+ M1：dryRun 预览、同名跳过、清单外/篡改/截断整包拒绝；xiaoniangaoh 备份多目标。 | **别人已有**。NG+ 可讲的是「校验失败整包不落盘」的失败关闭口径，不是不覆盖本身 |
| **归档治理绑定自家回退产物闭环** | archive-manager（142,797 下载）、session-delete（32,261）、auto-cleaner（22,581）及 20+ 长尾回收站都是通用归档大盘；未见专门「只治理自己分叉/回退产物」的在位者。 | **部分空位**：通用在位者多；「回退产物专属归属与回收」视角弱 |
| **回退 + 备份/存档在一条线上的合集** | 未见同类合集；rewind 类、backup 类、archive 类各自单工具。 | **方向上空位**，但上一轮 [research-2026-12.md](research-2026-12.md) §2.2 已证：合集形态需求只来自供给侧，终端用户未喊「求一键装全套」；合集是组织方式，不是卖点本身 |
| **零依赖 / 逐项可关 / 官方槽位不加浮层** | 设计原则（[PLAN.md](PLAN.md) §2）；对照成功合集共性。Anionex、PerryLink 也声明零网络/失败关闭；这是工程底线，不是差异化宣传点。 | **底线项，不对外当卖点** |

### 2.2 「二周目 / NG+」叙事与文案

**可以保留的**
- 名字与记忆钩子：「回退 = 新开二周目，原会话 = 一周目存档完整保留，备份 = 存档管理」。二次元点到为止，正文用功能词承重（回退、归档、备份、找回、diff、回收站）。
- 一句对外差异（平实、可验证）：**「原地撤销会把旧对话抹掉；二周目新开一轮，旧存档完整留在归档里，随时跳回去。」**
- 信任口径延续上一轮结论：「确认了才动手，先告诉你会动几个文件」「坏了看得出坏在哪」（SHA-256 清单、隔离演练、跳过如实报告）。

**需要修正/收紧的**
- 仓库 GitHub description 仍写「世界线 Worldline」，与 README/PLAN 已定名「二周目 NG+」不一致；建议 0.3.0 发版前改成与 README 一致的工具向描述，避免被归入同人模拟器/陪伴类目。
- 不承诺「撤销回退 / 反悔回退」：redo 受宿主 surface 语义限制（[#50](https://github.com/SiriLee/dsh-rewind/issues/50)、[#121](https://github.com/SiriLee/dsh-rewind/issues/121) 已证）；对外只说「原会话归档保留，随时从归档找回」。
- 不夸大备份：0.2.x 是 MVP + ZIP 导出/导入，完整换机/救援仍指向 dsh-backup；商店文案不写「一键换机全搞定」。
- 不承诺跨插件归档互通（[session-delete #19](https://github.com/xrn1997/dsh-session-delete/issues/19) 证明是深坑）；只认自家归档目录。
- 避免拟人、陪伴、养成系措辞；「时间机器」只作内部代号，商店主标写工具向。

---

## 3. 下一方向排序

评分口径：需求强度（issue 聚类 + 赛道下载）× 实现成本（参照 [explore-0.3.md](explore-0.3.md) §1 可行性分级：可行 / 需自建 / 有坑）× 与现路线图协同。推荐：做 / 缓 / 不做。

| # | 候选方向 | 证据（URL + 日期 + 数字） | 需求强度 | 成本 | 协同 / 冲突 | 推荐 |
|---|---|---|---|---|---|---|
| D1 | **0.3 自家分叉树图谱**（M4 映射落盘 + M5 视图 + 头部入口） | synapse 1,453★/44,387 下载、talk-map 25,849、matrix 15,768 证明可视化需求真实；空位在「绑自家回退事件的会话树」；synapse [#89](https://github.com/liangmianya/dsh-synapse/pull/89) 推断边不写回父子 | 中高 | 中高（explore §1#2：宿主无现成父子接缝，需自建映射清单 + 头快照聚合） | 主线核心；与 M6 归档治理共用归属数据 | **做**（0.3 必达，见 §4） |
| D2 | **0.3 回退前 diff 预览**（M8，文件级红绿 + 影响清单） | PerryLink 已两两 diff + 逐文件勾选；Anionex 路径级 drift 预览 + 选择性恢复；N5 需求 A/B（[#106](https://github.com/SiriLee/dsh-rewind/issues/106)、[#78](https://github.com/SiriLee/dsh-rewind/issues/78)） | 中 | 中（explore §1#5：零依赖 LCS/Myers 150–250 行，二进制/大文件阈值沿用现有 cap） | 主线协同；与 D1 共用检查点 blob | **做**，范围收文件级红绿对照；**不做**逐文件勾选恢复（对手路线，且 NG+ 检查点按轮存、粒度不对齐） |
| D3 | **0.3 归档治理 v1**（M6：搜索 / 回收站 30 天 / 子会话归属 / 批量清理最小实现） | archive-manager 142,797、session-delete 32,261、auto-cleaner 22,581；[#72](https://github.com/MichengAI/dsh-archive-manager/issues/72) 子代理孤儿、[#13](https://github.com/xrn1997/dsh-session-delete/issues/13) 生命周期、[#17](https://github.com/xrn1997/dsh-session-delete/issues/17) 工具化已落地；长尾 20+ 回收站插件 | 高 | 中（explore §1#6：枚举/恢复可行，删除优先宿主 `deleteSession`、不可达兜底自管） | 主线协同；归档是自家回退产物的天然下游 | **做** |
| D4 | **0.4 收束：同分叉点两分支盲选对比** | agent-compare 474,985 下载/701★，4.3.0 已闭环用量预估与失败诊断；空位仍是「绑回退语义的分支对话对比」，在位者比回答/文件/网页、不绑分叉 | 高 | 中高 | 路线图既定；依赖 D1 映射先落地 | **做**，但 0.3 上线后先回收 NG+ 自身 issue 再排期；失败可见性参照 compare 4.3.0 教训 |
| D5 | **0.5 失败回合救援**（失败轮打标 + 一键回退回填） | rewind [#120](https://github.com/SiriLee/dsh-rewind/issues/120) 被作者以「宿主职责」拒绝；explore §1#11 可行（`turn/end.data.reason.kind === "error"`）；现有两步路径可用 | 中 | 小-中（复用现有 cutBefore 分叉通道） | 依赖宿主官方失败态槽位稳定；不自造重试入口 | **缓**：0.5 前置；宿主开放 `turn-error` 官方槽位后提前 |
| D6 | **Agent 可调用的归档/回退工具** | session-delete [#17](https://github.com/xrn1997/dsh-session-delete/issues/17) 已落地 `dsd_purge`（12-24 关闭，12 评论）；在位者已服务 | 低-中 | 中 | 与 N11 一致；归档 API 设计保持可扩展即可 | **不做，观察**；NG+ 自身 issue 出现同类呼声再提 |
| D7 | **会话全文搜索** | 12 月下旬一波新插件：message-search 397、chat-search 622、session-search、finder、keyword-search；在位者多、主题偏离「时间机器」 | 低 | 中 | 与 D3 部分重叠；v1 归档面板只做标题/日期/自有清单过滤 | **不做** |
| D8 | **备份云同步 / 多目标（WebDAV/S3/OneDrive/OpenList）** | [xiaoniangaoh/dsh-backup](https://github.com/xiaoniangaoh/dsh-backup) 已做多目标；上一轮 N7 后置；需求侧无 NG+ 自身呼声 | 低 | 中-高 | 与 0.2 后置项一致；不进 0.3 | **不做** |

### 3.1 与上一轮路线图的对照

- 0.3 三件事（D1 图谱、D2 diff、D3 归档治理）维持，证据本轮全部增强；收窄范围不变：不做全工作区白板、不做第三方会话通用溯源、不做逐文件勾选恢复、不做节点花费/token 读数。
- 0.4 收束（D4）维持；0.5 失败救援（D5）维持「缓」。
- 新增判断：D6 工具化删除已被在位者覆盖，从「观察」明确为「不追」；D7 搜索、D8 云同步维持不做。

---

## 4. 0.3.0 发版前必须补齐的竞争力项（≤5）

1. **分叉映射落盘 + 树视图能跳回归档节点（M4/M5）**：这是 0.3 相对 synapse/archived-chats/talk-map 的唯一差异位；不落地则图谱与白板类在位者无区别。上线前翻 PerryLink/Anionex 代码复核对方是否已存父子清单（见 §5 待核项）。
2. **回退前文件 diff 预览（M8）**：文件级红绿对照，确认条如实报告「改 N 个 / 删 M 个 / 跳过 K 个」；二进制与超大文件只报大小变化。
3. **归档治理 v1（M6）**：自家分叉产物可搜（标题/日期/自有清单）、可恢复、回收站默认 30 天可配、子会话归属规则；删除二次确认，只删映射覆盖到的会话。
4. **兼容门禁复核 0.4.0-rc.2 与 0.4.1-alpha.1**：`engines.dsh` 声明、槽位与投影复核；参照本轮成片跟版痛点（backup [#159](https://github.com/xiaoyuyu6420/dsh-backup/issues/159)、synapse [#84](https://github.com/liangmianya/dsh-synapse/issues/84)、compare [#263](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/263)、session-manager [#92](https://github.com/hkkz9522/dsh-session-manager/issues/92)）。
5. **可发现性**：npm 发布（现 404）；提交 awesome-dsh-plugin 索引与 dsh.market（两站均未收录）；README 差异对比段补 PerryLink、Anionex、synapse、archived-chats 现状与各自强项。

---

## 5. 诚实标注：没查到什么、检索记录与限制

### 5.1 未取到 / 无数据

- **PerryLink / Anionex 代码未逐行读**：「是否持久化会话级父子分叉映射」「是否已有分叉树视图」基于 README 与 issue 标题/正文判定，未读源码；§2.1 与 §4 第 1 条已标待核。
- **长尾新竞品只取到索引/npm 元数据**：§1.3 表中未取 registry 下载或 issue 正文的条目，未作为需求证据，仅作在位者背景。
- **dsh.market 详情页为客户端渲染**：`https://dsh.market/` 首页 1.5 KB SPA 壳，`/api/plugins`、`/plugins.json` 外的接口 404；清单取自 `https://dsh.market/plugins.json`（镜像快照），未逐项核对市场内分类与收录说明。
- **公开社媒/论坛本轮未重复检索**：上一轮（[user-needs-2026-12.md](user-needs-2026-12.md) §4）Reddit / X / linux.do / 知乎 / B站 / 小红书均未命中 DSH 会话回退/误删/分叉/对比/换机讨论；本轮沿用该 D 级结论，未重新跑关键词。
- **NG+ 自身早期反馈**：仍 0 issue / 0★ / npm 404，无外部试用评价可采；本报告需求结论均为相邻插件外推，强度打折看。
- **付费意愿 / 价格敏感度**：仍无任何讨论证据；NG+ 维持 MIT 免费定位。

### 5.2 检索接口与关键词记录

- GitHub API：`/repos/{owner}/{repo}`、`/repos/{owner}/{repo}/issues?state=all&sort=updated&direction=desc&per_page=15`、`/repos/{owner}/{repo}/releases/latest`、`/repos/{owner}/{repo}/issues/{n}`；匿名 60 次/小时，超限即退避重试。
- npm：`https://api.npmjs.org/downloads/point/last-month/<pkg>`、`https://registry.npmjs.org/<pkg>`（`dist-tags.latest`、`time.modified`）。
- 索引：`https://awesome-dsh-plugin.com/plugins.json`（18,281 条，updated 2026-12-29）；`https://dsh.market/plugins.json`（32,445 条）。
- 关键词：`rewind`、`fork`、`branch`、`archive`、`backup`、`restore`、`snapshot`、`checkpoint`、`lineage`、`trash`、`recycle`、`rescue`、`handoff`、`history`、`compare`、`delete`、`session`、`timeline`、`worldline`。
- GitHub 仓库搜索 `created:>2026-12-15` 经实测 `OR` 被宽松解析、返回全量噪声，未作为结论依据；新竞品以索引/market 清单过滤为准。

### 5.3 口径提醒

- npm last-month 下载含元数据解析/版本探测，不等于真实安装；与索引快照（镜像渠道合计）并列参考，不跨源直接比较。
- market 镜像 star 数较 GitHub API 滞后数小时到一天（如 synapse 镜像 1,446 vs API 1,453）；本表 star 一律以 GitHub API 为准。
- 本轮抓取时间：2026-12-30（UTC+8）；上一轮基线同为 2026-12-30 早些时候，「上轮」列日内增量有限，趋势判断以赛道结构与 issue 新变化为主。
