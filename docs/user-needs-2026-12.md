# 二周目 NG+（dsh-ngplus）需求侧调研：真实用户在说什么

调研日期：2026-12-30（所有 GitHub / npm 数据均于当日抓取）
调研定位：与 [research-2026-12.md](research-2026-12.md)（供给侧：下载量 / star / 热度）互补，本篇只看**需求侧**——竞品仓库 issue/PR/release notes 里的真实用户诉求、社区公开讨论、NG+ 自身反馈。
配套规划：[PLAN.md](PLAN.md)（0.3 时间线 / 0.4 收束 / 0.5 快捷升级）。

---

## 0. 结论先行

1. **需求最强的三条都已在 PLAN 路线图上**：归档/找回治理（回退产物别丢、别堆、能搜能恢复）、分支可视化、分叉点对比择优。issue 证据与 PLAN §9 的方向一致，**0.3 不需要改方向，需要收窄范围**。
2. **NG+ 自身目前零外部反馈**：仓库 0★ / 0 fork / 0 issue，npm 包未发布（404）。v0.2.0 当天发版，尚无早期用户声音可采；本篇需求全部来自相邻插件的一手 issue 外推，**证据强度要打折看**。
3. **公开社区（Reddit / X / linux.do / 知乎 / B站 / 小红书）基本未命中**：DSH 生态的真实反馈集中在 GitHub issue 与 npm/导航站，没有检索到终端用户在论坛/社媒讨论会话回退、误删、换机迁移。
4. **两个新发现会影响 0.3 定位**：
   - 分支/溯源视图已有在位者：`dsh-synapse`（1,452★，画布分支工作区）、`dsh-archived-chats`（只读 Origins & Branches 溯源）。0.3 图谱必须**绑自家分叉/回退事件**做，不能做成通用会话白板。
   - 「宿主版本兼容」是几乎每个仓的成片痛点（版本被拒加载、启动卡死、槽位变更）。这是交付底线，不是功能需求，靠契约复核门禁兜底，不占功能排期。
5. **建议先不做**：redo / 撤销回退栈（宿主 surface 语义限制，做不全）、Agent 可调用的删除/归档工具（单点呼声，等 0.5 再看）、分支节点上的花费/token 读数（供给侧热、需求侧 issue 多为计量 bug）。

---

## 1. 证据强度说明

| 等级 | 含义 | 本篇用法 |
|---|---|---|
| **A 一手正文** | issue/PR 正文或评论已读取，含用户原话 | 可作为需求直接证据 |
| **B 一手标题** | 仅取到 issue 标题 / 列表元数据（正文未取到，GitHub 匿名限流） | 方向可信，原话与细节待补 |
| **C 二手** | 导航站、README、npm 元数据、供给侧下载/star 统计 | 只作热度背景，不作需求证据 |
| **D 未命中** | 明确检索过但无结果 | 见 §7「没查到什么」 |

**口径提醒**：
- npm 下载为 registry `last-month` 口径（窗口 2026-11-29 → 2026-12-28），含元数据解析/版本探测，不等于真实安装；与 research-2026-12.md 的索引快照口径并列参考，不跨源直接比较。
- GitHub issue 数量受仓库活跃度与作者处理习惯影响：关闭快的仓 issue 总量少，不代表诉求少。
- 本篇引用的竞品 issue 均为公开仓库；个人隐私信息未摘录。

### 1.1 供给侧热度复核（npm registry，2026-12-30 抓取）

| 插件 | GitHub | npm 包 | 30 天下载（registry） | star | 备注 |
|---|---|---|---:|---:|---|
| dsh-agent-compare | [lijiaqi-AI-Product-Manager/dsh-agent-compare](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare) | `dsh-agent-compare` | 461,676 | 701 | 对比赛道头部 |
| dsh-context | [bowenliang123/dsh-context](https://github.com/bowenliang123/dsh-context) | `dsh-context` | 643,117 | 5,832 | 上下文/用量洞察 |
| dsh-cost-meter | [Han-1413141/dsh-cost-meter](https://github.com/Han-1413141/dsh-cost-meter) | `dsh-cost-meter` | 267,680 | 882 | 计费/额度 |
| dsh-archive-manager | [MichengAI/dsh-archive-manager](https://github.com/MichengAI/dsh-archive-manager) | `@michengai/dsh-archive-manager` | 139,341 | 479 | 归档治理 |
| dsh-rewind-plugin（SiriLee） | [SiriLee/dsh-rewind](https://github.com/SiriLee/dsh-rewind) | `dsh-rewind-plugin` | 96,765 | 378 | 原地回退头部 |
| dsh-synapse | [liangmianya/dsh-synapse](https://github.com/liangmianya/dsh-synapse) | `dsh-synapse` | 46,068 | 1,452 | 画布分支工作区（新发现相邻竞品） |
| dsh-session-delete | [xrn1997/dsh-session-delete](https://github.com/xrn1997/dsh-session-delete) | `@xrn1997/dsh-session-delete` | 30,458 | 50 | 会话回收站 |
| dsh-session-manager | [hkkz9522/dsh-session-manager](https://github.com/hkkz9522/dsh-session-manager) | `dsh-session-manager` | 28,464 | 236 | 会话/工作区管理 |
| dsh-archived-chats | [Ultroncn/dsh-archived-chats](https://github.com/Ultroncn/dsh-archived-chats) | `dsh-archived-chats` | 5,941 | 34 | 归档搜索 + 只读分支溯源（新发现相邻竞品） |
| dsh-backup（自家旧插件） | [xiaoyuyu6420/dsh-backup](https://github.com/xiaoyuyu6420/dsh-backup) | `@xiaoyuyu6420/dsh-backup` | 5,280 | 58 | 备份/迁移/救援 |
| dsh-ngplus（本插件） | [xiaoyuyu6420/dsh-ngplus](https://github.com/xiaoyuyu6420/dsh-ngplus) | `@xiaoyuyu6420/dsh-ngplus` | **未发布（404）** | 0 | 见 §2 |

下载数据来源：`https://api.npmjs.org/downloads/point/last-month/<package>`（2026-12-30 抓取）；star 来源：GitHub API（2026-12-30 抓取）。

---

## 2. NG+ 自身反馈现状（需求侧第 0 优先级：先看自己有没有声音）

| 项 | 现状（2026-12-30） | 来源 |
|---|---|---|
| GitHub 仓库 | 创建于 2026-12-30 06:26 UTC，最后推送 07:23 UTC；**0 star / 0 fork / 0 open issue**；main 提交 `2c89f0e` | [xiaoyuyu6420/dsh-ngplus](https://github.com/xiaoyuyu6420/dsh-ngplus) |
| Release | 仅 `v0.1.0`（2026-12-30 06:38 UTC）与 `v0.2.0`（2026-12-30 07:24 UTC）两个当天发布 | [releases](https://github.com/xiaoyuyu6420/dsh-ngplus/releases) |
| npm | `@xiaoyuyu6420/dsh-ngplus` 返回 **404 Not found**，尚未发布；`@xiaoyuyu6420/dsh-rewind` 同样 404 | [registry 404 响应](https://registry.npmjs.org/@xiaoyuyu6420/dsh-ngplus)（2026-12-30 抓取） |
| 早期用户反馈 | **未检索到任何 issue、讨论、社媒提及**。发版当天，外部反馈通道尚未形成。 | 见 §7 |

**含义**：
- 0.2.x 排期不能用「已有用户喊着要」来论证；本报告的需求结论均为相邻插件外推，0.3 上线后应优先回收 NG+ 自己的 issue 验证这些假设。
- 自家旧插件 `dsh-backup`（58★ / 16 fork / 13 open issue）是当前唯一有真实用户反馈的自有载体；`dsh-rewind`（自家旧仓）0★ / 0 issue，需求声音为零。

> **归属勘误（相对任务书）**：任务书称 #120 / #121 / #130 在 `xiaoyuyu6420/dsh-rewind`。实测：`xiaoyuyu6420/dsh-rewind` **0 issue**；这三个编号实际在竞品 [SiriLee/dsh-rewind](https://github.com/SiriLee/dsh-rewind)（回退赛道头部，378★）。下文按实际仓库引用。

---

## 3. 竞品一手 issue 证据（按赛道分组）

### 3.1 回退赛道：原地回退头部 SiriLee/dsh-rewind（378★，96,765 下载）

> 共抓取最近 100 条 issue/PR（2026-09-18 → 2026-12-29）。大部分是兼容与渲染 bug；功能诉求集中在下表。

| # | 日期 | 诉求（用户原话摘录） | 处置 | 强度 |
|---|---|---|---|---|
| [#120](https://github.com/SiriLee/dsh-rewind/issues/120) | 2026-12-14 | 「模型回答失败时提供一键回退按钮，自动将失败对话回退到当前输入框」；「失败后用户需要手动找到对应的用户消息、点击回退按钮……步骤繁琐」 | **作者以 `not planned` 关闭**：识别失败态、自造重试入口属于宿主回合错误职责，插件只走官方路径（[作者评论](https://github.com/SiriLee/dsh-rewind/issues/120)，2026-12-14） | A |
| [#121](https://github.com/SiriLee/dsh-rewind/issues/121) | 2026-12-14 | 「缓存最近 n 轮对话作为安全缓冲，防止回退/删除操作导致对话丢失」；「一旦选错回退位置，被跳过的对话立即丢失，用户需要非常谨慎地确认回退目标，心理负担较重」；备选方案 A 软删除+回收站 / B 回退前自动检查点 | **作者以 `not planned` 关闭**：回退只追加 `replace` 标记、原文未丢，缓存兜底等于第二套撤销语义（[作者评论](https://github.com/SiriLee/dsh-rewind/issues/121)，2026-12-14） | A |
| [#130](https://github.com/SiriLee/dsh-rewind/issues/130) | 2026-12-24 | 侧边 `/side` 会话里没有回退按钮、`/rewind` 不可用；要求「回退只影响该 side 会话自己的日志，父会话不变」 | **已实现**：PR [#131](https://github.com/SiriLee/dsh-rewind/pull/131)，side 会话回退与回填在 v0.30.0 落地 | A |
| [#50](https://github.com/SiriLee/dsh-rewind/issues/50) | 2026-10-08 | 「支持 redo：回退之后能够前进回去」；「本想退回上一条，手滑选了更早的锚点」；分析结论：redo 受宿主 surface 折叠语义限制，插件单方面做不全，折中只能「查看/复制本次遮蔽内容」 | 关闭（受宿主限制） | A |
| [#37](https://github.com/SiriLee/dsh-rewind/issues/37) | 2026-09-25 | 「能新增一个删除消息功能吗」；思路理解错了、打错字了想删掉对话消息「防止上下文污染」 | 关闭 | A |
| [#60](https://github.com/SiriLee/dsh-rewind/issues/60) | 2026-10-26 | 会话删除后快照未同步清理：112 个快照目录 116 MB，**108 个孤儿占 101 MB（87%）**；要求挂会话删除事件钩子，回收站恢复时保留快照、彻底删除时才清 | 关闭（见后续清理重构 PR） | A |
| [#62](https://github.com/SiriLee/dsh-rewind/issues/62) | 2026-10-27 | 压缩（compaction）之后的消息无法作为回退目标：「a compaction is currently irreversible through the plugin」 | 关闭（边界限制） | A |
| [#106](https://github.com/SiriLee/dsh-rewind/issues/106) | 2026-12-01 | 文件检查点只认固定三个写文件工具名，`ops_write_file / ops_edit_file / ops_bash` 等非标准工具改的文件不进检查点 | 关闭 | A |
| [#109](https://github.com/SiriLee/dsh-rewind/issues/109) | 2026-12-02 | 「似乎回退会话后，缓存命中会彻底失效……如果真的是这样，这款插件不敢用了」 | 关闭 | A |
| [#126](https://github.com/SiriLee/dsh-rewind/issues/126) | 2026-12-18 | 「回退的对话依然会在侧边历史会话滚动槽中记录，能否一并去除？」 | 关闭 | A |

**同仓其他高频类型（B 级，标题证据）**：宿主版本被拒/崩溃（[#134](https://github.com/SiriLee/dsh-rewind/issues/134)、[#117](https://github.com/SiriLee/dsh-rewind/issues/117)、[#81](https://github.com/SiriLee/dsh-rewind/issues/81)）；与其他插件同装按钮被遮蔽（[#107](https://github.com/SiriLee/dsh-rewind/issues/107)、[#111](https://github.com/SiriLee/dsh-rewind/issues/111)、[#93](https://github.com/SiriLee/dsh-rewind/issues/93)）；文件撤回丢失（[#78](https://github.com/SiriLee/dsh-rewind/issues/78)）；大文件 IO 打满（[#39](https://github.com/SiriLee/dsh-rewind/issues/39)）。

### 3.2 备份/迁移赛道：自家旧插件 dsh-backup（58★，5,280 下载，13 open issue）

> 共抓取最近 100 条 issue/PR。真实用户痛点集中在：宿主版本跟版、大归档/大会话校验、Windows 锁文件、恢复路径可信度。

| # | 日期 | 诉求 / 现象（原话摘录） | 强度 |
|---|---|---|---|
| [#155](https://github.com/xiaoyuyu6420/dsh-backup/issues/155) | 2026-12-19 | 大会话超出深校验资源限额 → `scanIncomplete` → `retentionPaused=true`；「自动备份一直在建，但旧备份不再轮换，备份目录无限增长，只能手动清」 | A |
| [#151](https://github.com/xiaoyuyu6420/dsh-backup/issues/151) | 2026-12-13 | 「能否适配新版本 0.3.0-rc.1？」（版本被拒加载） | A |
| [#147](https://github.com/xiaoyuyu6420/dsh-backup/issues/147) | 2026-12-07 | 备份整体失败：tar 打不开被进程长期持有的 `open-boot.log`（Permission denied）；「建议跳过不可读文件并警告」 | A |
| [#119](https://github.com/xiaoyuyu6420/dsh-backup/issues/119) | 2026-10-01 | 大归档校验清单被 spill 截断成尾部 8 KB，**整包被误拒恢复**；`verify` 仍报完整，「直到真正要恢复时才失败」 | A |
| [#117](https://github.com/xiaoyuyu6420/dsh-backup/issues/117) | 2026-09-30 | doctor/migrate 认不出 `session.v4.jsonl.zstd`：日志代际名写死滞后一代，「迁移预检形同虚设」 | A |
| [#115](https://github.com/xiaoyuyu6420/dsh-backup/issues/115) | 2026-09-30 | 一键更新跨不过 minor，且回执谎报「已更新到 latest」；「用户侧最痛的点恰好在此：修复与宿主列车适配大多落在新版本」 | A |
| [#103](https://github.com/xiaoyuyu6420/dsh-backup/issues/103) | 2026-09-27 | 插件导致 DSH Desktop 启动卡死（Host call cancelled or timed out），安全模式秒开、卸载即恢复 | A |

**B 级标题证据**：[#159](https://github.com/xiaoyuyu6420/dsh-backup/issues/159)、[#152](https://github.com/xiaoyuyu6420/dsh-backup/issues/152)、[#145](https://github.com/xiaoyuyu6420/dsh-backup/issues/145) 宿主跟版；[#149](https://github.com/xiaoyuyu6420/dsh-backup/issues/149) 被锁日志致整包失败；[#138](https://github.com/xiaoyuyu6420/dsh-backup/issues/138) Windows 全量备份崩溃；[#112](https://github.com/xiaoyuyu6420/dsh-backup/issues/112) 归档含硬链接被拒恢复；[#97](https://github.com/xiaoyuyu6420/dsh-backup/issues/97)、[#94](https://github.com/xiaoyuyu6420/dsh-backup/issues/94) 设置面板按钮失效/页签消失。

### 3.3 归档/回收站赛道：archive-manager / session-delete / session-manager

**MichengAI/dsh-archive-manager（479★，139,341 下载）**——共抓取最近 100 条 issue/PR：

| # | 日期 | 诉求（原话摘录） | 强度 |
|---|---|---|---|
| [#152](https://github.com/MichengAI/dsh-archive-manager/issues/152) | 2026-12-24 | 按工作区配置自动归档规则（全局默认 + 工作区覆盖 + 可开关）；「运行中、等待交互、已收藏的会话不自动归档；自动归档最好有日志或可撤回的近期记录，避免静默副作用」 | A |
| [#137](https://github.com/MichengAI/dsh-archive-manager/issues/137) | 2026-12-11 | 「无法自定义设置闲置天数」 | A |
| [#112](https://github.com/MichengAI/dsh-archive-manager/issues/112) | 2026-11-09 | 「删除时能否顺带把产物删除了」——给个选择按钮，可选是否删工作区产物 | A |
| [#114](https://github.com/MichengAI/dsh-archive-manager/issues/114) | 2026-11-11 | 「归档超过 7 天的会话自动删除」 | A |
| [#94](https://github.com/MichengAI/dsh-archive-manager/issues/94) | 2026-10-28 | 删除会话后插件 v2 投影缓存仍留条目（含标题与首条输入原文），未清理 | A |
| [#72](https://github.com/MichengAI/dsh-archive-manager/issues/72) | 2026-10-21 | 母会话被其他途径删除后，**子代理会话永久残留无人回收**：本机 46 会话 / 10 子代理 / 9 孤儿，目录只含日志、无任何 UI 入口 | A |
| [#154](https://github.com/MichengAI/dsh-archive-manager/issues/154) | 2026-12-28 | 「增加数据备份导入；界面字体有点大」 | A |

**B 级标题证据**：[#135](https://github.com/MichengAI/dsh-archive-manager/issues/135) 删除会话残留投影；[#130](https://github.com/MichengAI/dsh-archive-manager/issues/130) 空白「新会话」被自动归档进列表；[#118](https://github.com/MichengAI/dsh-archive-manager/issues/118) 重建列表缓存失败、详情不可读；[#113](https://github.com/MichengAI/dsh-archive-manager/issues/113) 新增会话超 N 天自动归档；[#95](https://github.com/MichengAI/dsh-archive-manager/issues/95) 镜像缓存留存首条原文、无开关无清理；[#96](https://github.com/MichengAI/dsh-archive-manager/issues/96) 侧栏缺批量归档入口；[#108](https://github.com/MichengAI/dsh-archive-manager/issues/108) 收藏工作区；[#111](https://github.com/MichengAI/dsh-archive-manager/issues/111) 收藏按钮移入右键菜单；[#99](https://github.com/MichengAI/dsh-archive-manager/issues/99) 星标提供关闭开关。

**xrn1997/dsh-session-delete（50★，30,458 下载）**——共 22 条 issue：

| # | 日期 | 诉求（原话摘录） | 强度 |
|---|---|---|---|
| [#17](https://github.com/xrn1997/dsh-session-delete/issues/17) | 2026-12-17 | **12 条评论，本赛道讨论最热**：给 Agent/助手暴露可调用的 `session_delete` 工具；「助手只能口头让用户自己去点界面……成批清理、按依赖从下往上删（先子后父）时靠手点更容易漏」 | A |
| [#13](https://github.com/xrn1997/dsh-session-delete/issues/13) | 2026-12-07 | 按时长分层自动生命周期：7 天未活跃归档 → 30 天进回收站，**不做自动彻底删除**；实测 `sessions/` 一度 **13,521 个目录**、`archivedSessionIds` 6,280 条，「会话越多启动与列表越慢」 | A |
| [#18](https://github.com/xrn1997/dsh-session-delete/issues/18) | 2026-12-23 | 附件/缓存可逆冷归档：「只移不删，可一键还原」；活跃附件没有可逆挪出的入口，磁盘只能一直涨 | A |
| [#21](https://github.com/xrn1997/dsh-session-delete/issues/21) | 2026-12-28 | 「搜索结果增加恢复的快捷操作按钮」 | A |
| [#19](https://github.com/xrn1997/dsh-session-delete/issues/19) | 2026-12-23 | 跨插件归档目录不可见：其他归档插件搬走的会话列不出、不能恢复、不能彻底删除；卸载那个插件后「只能手工搬目录」 | A |
| [#1](https://github.com/xrn1997/dsh-session-delete/issues/1) / [#3](https://github.com/xrn1997/dsh-session-delete/issues/3) | 2026-10-16 | 级联只走一层（孙代搬不走也不计入释放量）；删除确认框不提示子会话会跟着走 | B |

**hkkz9522/dsh-session-manager（236★，28,464 下载）**——共 94 条 issue：

| # | 日期 | 诉求（原话摘录） | 强度 |
|---|---|---|---|
| [#13](https://github.com/hkkz9522/dsh-session-manager/issues/13) | 2026-09-18 | 多选 + 批量操作（批量归档/标签/优先级/移动/删除）；「全选当前筛选结果」并显示计数；定期清理、批次收尾、重新归类场景 | A |
| [#89](https://github.com/hkkz9522/dsh-session-manager/issues/89) | 2026-12-24 | 打标签希望直接点已有标签，不用手打：「打错一个字就多出一个新标签」 | A |
| [#65](https://github.com/hkkz9522/dsh-session-manager/issues/65) | 2026-11-19 | 拖拽会话到另一个工作区，同时迁移 `.dsh/sessions` 目录；「聊了很久才发现放错工作区」 | A |
| [#58](https://github.com/hkkz9522/dsh-session-manager/issues/58) | 2026-11-13 | 会话执行中切换预设（会话顶部加快捷入口） | A |
| [#85](https://github.com/hkkz9522/dsh-session-manager/issues/85) | 2026-12-21 | 历史会话批量改模型 | A |
| [#33](https://github.com/hkkz9522/dsh-session-manager/issues/33) / [#55](https://github.com/hkkz9522/dsh-session-manager/issues/55) | 2026-10-15 / 2026-11-12 | 删除会话只删主会话工件，子会话残留；删除后投影缓存文件残留含标题 | B |
| [#78](https://github.com/hkkz9522/dsh-session-manager/issues/78) | 2026-12-04 | 侧栏入口占位过大，要紧凑/纯图标模式 | B |

### 3.4 对比赛道：agent-compare（701★，461,676 下载）

> 共抓取最近 100 条 issue/PR；该仓迭代极快（3.6 → 4.3），功能诉求集中在「比较前可控、失败看得懂、首次设置不卡壳」。

| # | 日期 | 诉求（原话摘录） | 强度 |
|---|---|---|---|
| [#253](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/253) | 2026-12-13 | 比较前显示预计用量/费用、可按候选版设 token/费用上限；「运行前判断是否继续，也能控制多版本比较的额度消耗」；估算依据要说明 | A |
| [#245](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/245) | 2026-12-07 | 候选失败时只显示「封存改动失败」，不展示失败阶段、不说明已生成代码是否保留、无下一步建议 | A |
| [#239](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/239) | 2026-12-05 | 新对话里直接发起 A/B 比较，会话不进左侧对话栏，切换窗口后页面不回；需先发一条文字消息 | A |
| [#246](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/246) | 2026-12-08 | 首次设置分层：推荐设置一条路走完，模型/上下文收进高级选项；发送前一行摘要「版本数 / 对比方式 / 时限」 | A |
| [#241](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/241) | 2026-12-06 | 候选上限从 4 提到 6（可配置），「不同模型 · 同一风格」一次比 5–6 个 | A |
| [#247](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/247) | 2026-12-08 | 候选回复语言不跟随需求：中文需求下有一版用英文写总结 | B |

### 3.5 分支可视化赛道（本轮新发现，影响 0.3 定位）

| 仓库 | 证据 | 强度 |
|---|---|---|
| [liangmianya/dsh-synapse](https://github.com/liangmianya/dsh-synapse)（1,452★，46,068 下载） | 画布式非线性会话工作区；[#81](https://github.com/liangmianya/dsh-synapse/issues/81) 原生 fork 在地图中不连线、显示为根会话；[#87](https://github.com/liangmianya/dsh-synapse/issues/87) 要求声明 `dsh.dataDirs` 以便备份迁移；[#77](https://github.com/liangmianya/dsh-synapse/issues/77) 地图入口收进宿主导航栏；2026-12-18 仍在推送 | A/B |
| [Ultroncn/dsh-archived-chats](https://github.com/Ultroncn/dsh-archived-chats)（34★，5,941 下载） | 只读「Origins & Branches」溯源视图：来源、分叉、子代理关系；[#131](https://github.com/Ultroncn/dsh-archived-chats/issues/131) 悬空归档 id 导致 `/state` 线性膨胀 8–9s 且无法清理；已支持 ZIP 导入导出、标签备注、回收站 | A/B |
| [Da0Mine/dsh-talk-map](https://github.com/Da0Mine/dsh-talk-map)（12★） | 工作区文件夹 + 会话卡片 + 摘要连线；[#6](https://github.com/Da0Mine/dsh-talk-map/issues/6) 会话上千加载不出；[#8](https://github.com/Da0Mine/dsh-talk-map/issues/8) 与市场插件 UI 冲突 | B |

### 3.6 其他主题内 issue 观察（B 级为主）

- **宿主跟版是跨仓第一痛点**：agent-compare [#263](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/263)、archive-manager [#151](https://github.com/MichengAI/dsh-archive-manager/issues/151) / [#139](https://github.com/MichengAI/dsh-archive-manager/issues/139)、session-delete [#15](https://github.com/xrn1997/dsh-session-delete/issues/15)、session-manager [#92](https://github.com/hkkz9522/dsh-session-manager/issues/92)、context [#336](https://github.com/bowenliang123/dsh-context/issues/336)、cost-meter [#686](https://github.com/Han-1413141/dsh-cost-meter/issues/686) / [#691](https://github.com/Han-1413141/dsh-cost-meter/issues/691)，均为「新版本被拒加载 / 启动卡死 / 槽位 API 变更」。
- **大会话性能与落盘克制**：context [#308](https://github.com/bowenliang123/dsh-context/issues/308)（回填 OOM，要求可关自动回填）、[#328](https://github.com/bowenliang123/dsh-context/issues/328)（19.5 万 events 全量 fold 7.7s）、[#278](https://github.com/bowenliang123/dsh-context/issues/278)（空闲时缓存全量重写、host 常驻 85–99% CPU）；cost-meter [#761](https://github.com/Han-1413141/dsh-cost-meter/issues/761)（长会话回填 305MB 物化、V8 4GB 堆 OOM）；archive-manager [#76](https://github.com/MichengAI/dsh-archive-manager/issues/76)（启动逐条扫库 100% CPU）。
- **计量/花费类 issue 多为 bug 而非新需求**：context 与 cost-meter 的 issue 集中在漏计、计价偏低、余额来源混淆；**未看到用户要求「在回退分支上显示花费/token」**（详见 §5 对照表）。
- **dsh-market（15,753★）issue 为市场层 UX**：抽样近期 issue 为字号调节（[#1527](https://github.com/dsh-market/dsh-market/issues/1527)、[#1528](https://github.com/dsh-market/dsh-market/issues/1528)）、更新批次遇缺失插件暂停（[#1523](https://github.com/dsh-market/dsh-market/issues/1523)）、扩展误标（[#1526](https://github.com/dsh-market/dsh-market/issues/1526)）；**无会话时间机器主题内诉求**。awesome 目录站（§4 列出的多个镜像）为收录与 SEO 内容，未承载终端用户反馈。

---

## 4. 社区公开声音检索（Reddit / X / linux.do / 知乎 / B站 / 小红书）

**结论：公开社区命中有限（D 级）。** 2026-12-30 用以下关键词中英文检索，未发现终端用户在论坛/社媒讨论 DSH 会话回退、误删找回、重开分叉、分支对比、备份换机；返回结果全部是 GitHub 仓、npm 页、导航站/目录站或开发者教程文。

**实际搜过的关键词**：
- 中文：`DeepSeek Harness DSH 插件 会话回退 备份 误删 讨论`、`linux.do DeepSeek Harness DSH 插件 会话`、`知乎 OR 小红书 OR B站 DeepSeek Harness dsh 插件 备份 会话 迁移 换机`、`dsh-rewind OR dsh-backup OR dsh-ngplus plugin github issue`、`dsh-archived-chats 会话溯源 来源 分支 分叉 插件`
- 英文：`reddit "DeepSeek Harness" OR "DSH" plugin session backup rewind fork`、`"dsh" plugin twitter OR X.com DeepSeek Harness session fork backup archive feedback`、`dsh-rewind OR dsh-backup plugin github issue`

**检索到的相邻内容（C 级，非用户讨论）**：
- 开发者/教程向：[inferloop.dev 精读](https://inferloop.dev/deepseek-harness/first-look/)、[akashtandon.in 解释文](https://www.akashtandon.in/interactive-explainers/deepseek-harness/)、[dpharness.com 选型指南](https://dpharness.com/articles)（其中把 dsh-backup 归类「平台集成 → 数据备份与恢复」）。
- 多个 awesome 目录站互链：[PandaPolo/awesome-dsh-plugin](https://github.com/PandaPolo/awesome-dsh-plugin)、[dshworks/awesome-dsh-plugins](https://github.com/dshworks/awesome-dsh-plugins)、[awesome-deepseekharness](https://github.com/awesome-deepseekharness/awesome-deepseek-harness)、[RealHacker/awesome-dsh-plugin](https://github.com/RealHacker/awesome-dsh-plugin)。
- 未检索到 Reddit 帖、X/Twitter 帖、linux.do 帖子、知乎问答、B站视频、小红书笔记。

**含义**：需求假设目前只能靠 GitHub issue 外推；NG+ 上线 npm/市场后，社区讨论渠道仍主要是各仓 issue，建议把「issue 回收」作为 0.3 上线后的第一反馈通道。

---

## 5. 需求归类与优先级（11 条）

评分口径：**证据强度**（A 一手正文 / B 一手标题 / C 二手热度）× **使用频率**（issue 聚类密度 + 赛道下载量）× **实现成本**（低 / 中 / 高，基于现有检查点引擎与宿主槽位估计）。落点对齐 PLAN.md §3。

| # | 需求 | 场景与原话摘录 | 主要来源（2026-12-30 抓取） | 强度 | 频率 | 成本 | 现有方案满足度 | 建议落点 |
|---|---|---|---|---|---|---|---|---|
| N1 | **归档治理闭环：回退/归档产物可搜、可恢复、可清理，孤儿与子会话有归属** | 「会话越多启动与列表越慢」（13,521 目录）；子代理孤儿 9/10 无人回收；删除后缓存/快照残留；空白会话混入归档 | session-delete [#13](https://github.com/xrn1997/dsh-session-delete/issues/13)、[#18](https://github.com/xrn1997/dsh-session-delete/issues/18)、[#21](https://github.com/xrn1997/dsh-session-delete/issues/21)；archive-manager [#72](https://github.com/MichengAI/dsh-archive-manager/issues/72)、[#94](https://github.com/MichengAI/dsh-archive-manager/issues/94)、[#112](https://github.com/MichengAI/dsh-archive-manager/issues/112)；session-manager [#33](https://github.com/hkkz9522/dsh-session-manager/issues/33)；rewind [#60](https://github.com/SiriLee/dsh-rewind/issues/60) | A | 高 | 中 | 各在位者分别做了回收站/搜索，但无统一闭环；NG+ 自家回退每次都产归档，是天然下游 | **0.3 归档治理**（PLAN 已列）：搜索/恢复/回收站/批量清理/子会话归属 |
| N2 | **回退安全网：选错可反悔、被撤回内容找得回** | 「手滑选错锚点，被跳过的对话立即丢失，心理负担重」；快照孤儿 87% 泄漏 | rewind [#121](https://github.com/SiriLee/dsh-rewind/issues/121)（被拒）、[#50](https://github.com/SiriLee/dsh-rewind/issues/50)（redo 受宿主限制）、[#60](https://github.com/SiriLee/dsh-rewind/issues/60)；session-delete [#13](https://github.com/xrn1997/dsh-session-delete/issues/13) | A | 中 | 中 | 分叉语义天然保留原会话（比原地回退多一层保险）；redo 栈做不全 | **0.3 并入 N1**：归档/回收站承担反悔兜底；**不做** redo 前进栈 |
| N3 | **失败回合一键救援：回答失败/中断后快速回填输入框重发** | 「失败后要手动找用户消息、点回退，步骤繁琐」 | rewind [#120](https://github.com/SiriLee/dsh-rewind/issues/120)（被作者归为宿主职责）；同义场景 [#121](https://github.com/SiriLee/dsh-rewind/issues/121) | A | 中（单点诉求，场景高频） | 中 | 现有路径：行上 ↶ 两次点击；作者判断监听失败态属于宿主 | **0.5**（PLAN 已列）；0.3 不做。若宿主后续开放 `turn-error` 官方槽位再提前 |
| N4 | **分支可视化：看清会话从哪轮分出、各分支状态，可跳转/恢复** | 原生 fork 不连线；地图入口要收进导航；上千会话加载不动 | synapse [#81](https://github.com/liangmianya/dsh-synapse/issues/81)、[#77](https://github.com/liangmianya/dsh-synapse/issues/77)；archived-chats [#131](https://github.com/Ultroncn/dsh-archived-chats/issues/131)；talk-map [#6](https://github.com/Da0Mine/dsh-talk-map/issues/6)；rewind [#130](https://github.com/SiriLee/dsh-rewind/issues/130) | A/B | 中高 | 中高 | 已有在位者做通用画布/溯源；NG+ 差异化在「绑自家分叉与回退事件」 | **0.3 图谱**（PLAN 已列）：只做当前会话分叉树，不做全工作区白板；节点显示来源轮次与状态 |
| N5 | **回退前 diff/影响预览：确认前看清动哪些文件、删哪些** | 确认条只有数字；非标准工具改的文件不进检查点；进行中撤回丢文件记录 | rewind [#106](https://github.com/SiriLee/dsh-rewind/issues/106)、[#78](https://github.com/SiriLee/dsh-rewind/issues/78)；README 对照 PerryLink/Anionex 逐文件勾选+diff；research 记录 tauri-turnrewind 红绿 diff 卡（569 下载，弱信号） | A/B | 中 | 中 | 现有确认条仅「N 个文件 / M 个删除」数字；逐文件勾选在竞品已有 | **0.3 diff 预览**（PLAN 已列）：红绿文件 diff + 影响清单；工具采集面顺带覆盖非 write/edit 工具 |
| N6 | **分叉点对比择优：两条分支并排、盲选、采用回主线** | 比较前要预估用量/上限；失败要看得懂产物是否保留；首次设置分层；候选可到 6 版 | agent-compare [#253](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/253)、[#245](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/245)、[#246](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/246)、[#241](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/241)；赛道 461,676 下载 | A | 高 | 中高 | 在位者不绑回退语义，文件/网页对比齐全；分支对话对比是空位 | **0.4 收束**（PLAN 已列）：只做同分叉点两条分支对话对比 + 盲选；不做文件/网页对比 |
| N7 | **存档保底：备份、校验、演练、单会话找回；换机迁移后置** | 大归档被误拒恢复；大会话致轮换暂停；被锁日志整包失败；更新谎报成功；版本跟版 | backup [#155](https://github.com/xiaoyuyu6420/dsh-backup/issues/155)、[#119](https://github.com/xiaoyuyu6420/dsh-backup/issues/119)、[#147](https://github.com/xiaoyuyu6420/dsh-backup/issues/147)、[#117](https://github.com/xiaoyuyu6420/dsh-backup/issues/117)、[#115](https://github.com/xiaoyuyu6420/dsh-backup/issues/115) | A | 高 | 低-中 | 0.2.0 MVP 已交付四件事；完整换机/救援仍在 dsh-backup | **0.2.x**：换机向导（导出/导入 ZIP + 预览）、离线救援、定时备份；加密、GFS 多代、云同步后置 |
| N8 | **宿主版本兼容：版本跟得上、启动不卡死、槽位变更有兜底** | 跨仓成片「新版本被拒加载 / 启动卡死 / 槽位 API 变更」 | 见 §3.6 八个仓 issue 链接 | A/B | 高（持续） | 中（持续投入） | 靠契约复核 + engines 声明实测版本线；NG+ 已有 compat 四份文档 | **工程底线，不占功能排期**；延续 PLAN §7 风险应对 |
| N9 | **会话轻量管理：标签复用、批量、收藏/待回看、入口与紧凑度** | 手打标签易重复；批量归档/清理；侧栏入口占位过大；收藏星标要可关 | session-manager [#13](https://github.com/hkkz9522/dsh-session-manager/issues/13)、[#89](https://github.com/hkkz9522/dsh-session-manager/issues/89)、[#78](https://github.com/hkkz9522/dsh-session-manager/issues/78)；archive-manager [#96](https://github.com/MichengAI/dsh-archive-manager/issues/96)、[#99](https://github.com/MichengAI/dsh-archive-manager/issues/99)、[#111](https://github.com/MichengAI/dsh-archive-manager/issues/111) | A/B | 中 | 低-中 | 在位者功能较全；NG+ 现有收藏按会话隔离、输入历史 50 条 | **0.5 快捷菜单升级**（PLAN 已列）；批量/标签在 0.3 归档治理顺带最小实现 |
| N10 | **子代理 / 侧边 / 分叉会话的归属与清理** | 母会话被删后子代理孤儿残留；side 会话要能回退且不影响父会话；级联只走一层 | archive-manager [#72](https://github.com/MichengAI/dsh-archive-manager/issues/72)；session-delete [#1](https://github.com/xrn1997/dsh-session-delete/issues/1)、[#3](https://github.com/xrn1997/dsh-session-delete/issues/3)、[#19](https://github.com/xrn1997/dsh-session-delete/issues/19)；rewind [#130](https://github.com/SiriLee/dsh-rewind/issues/130) | A/B | 中 | 中 | 各仓分别补了子会话处理；无统一归属模型 | **0.3 归档治理**带子会话归属规则；side 会话回退入口视宿主槽位在 0.3/0.5 落地 |
| N11 | **Agent 可调用的会话管理工具**（删除/归档/找回） | 「助手只能口头让用户手点；批量、按依赖从下往上删靠手点容易漏」 | session-delete [#17](https://github.com/xrn1997/dsh-session-delete/issues/17)（12 评论） | A | 低-中（单点呼声集中） | 中 | 在位者纯界面；旧插件曾有 `session_delete` 工具 | **先不做**，观察到 0.5；与 N1 的归档 API 设计保持可扩展 |

### 5.1 排期建议：该做什么 / 该砍什么 / 先不做什么

**0.3.0（时间线）建议范围**
- 做：N1 归档治理（搜索 / 回收站 / 批量清理 / 子会话归属）、N4 自家分叉树图谱、N5 回退前 diff 预览。
- 收窄：图谱不做全工作区白板、不做第三方会话通用溯源；diff 先做文件级红绿对照，不做逐文件勾选恢复（那是竞品路线）。
- 顺手：N10 子会话归属规则、N9 最小批量/标签。

**0.4.0（收束）**
- 做：N6 分支对话并排对比 + 盲选 + 采用回主线；参考 agent-compare [#245](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/245) 的失败可见性教训：分支失败要说明阶段与产物保留情况。
- 不做：文件 diff 对比、网页对比、多模型 6 版横评（属于在位者领域）。

**0.5.0（快捷菜单升级）**
- 做：N9 标签复用 / 跨会话收藏 / 自定义动作；N3 失败回合救援（前提是宿主有官方失败态槽位）。
- 观察：N11 Agent 工具化，若 NG+ 自己 issue 出现同类呼声再排。

**明确砍 / 先不做**
- redo / 撤销回退前进栈：宿主 surface 语义限制，做不全（[#50](https://github.com/SiriLee/dsh-rewind/issues/50)、[#121](https://github.com/SiriLee/dsh-rewind/issues/121) 已证明）；用归档/回收站兜底反悔需求。
- 分支节点花费 / token 读数：需求侧无直接诉求（§3.6），0.3 不进界面。
- 加密备份、GFS 多代保留、云同步、GitHub 同步脱敏：N7 后置，等 0.2.x 有人用再提。
- 上下文压缩、远程/手机、IM、创意生成、记忆人格、模型接入、插件市场：PLAN §2 已明确不做，本轮 issue 复核无反证。

---

## 6. 与 PLAN §9 借鉴清单对照：哪些被需求证实，哪些只有供给侧热度

| PLAN §9 条目 | 需求侧证据（本轮） | 判定 |
|---|---|---|
| agent-compare 盲选对比 → 0.4 收束 | N6：461,676 下载 + 活跃功能 issue（[#253](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/253) 等 5 条 A 级） | **被需求证实**；但注意在位者不绑回退语义，空位在「分支对话对比」 |
| archive-manager 归档列表搜索/恢复/删除 → 0.3 归档治理 | N1：139,341 下载 + 多条 A 级治理诉求（[#72](https://github.com/MichengAI/dsh-archive-manager/issues/72)、[#94](https://github.com/MichengAI/dsh-archive-manager/issues/94) 等） | **被需求证实**；NG+ 只收自家回退产物相关部分，不做通用归档大盘 |
| session-delete 回收站可还原 → 0.3 | N1/N2：30,458 下载；[#13](https://github.com/xrn1997/dsh-session-delete/issues/13)、[#18](https://github.com/xrn1997/dsh-session-delete/issues/18) 可逆冷归档 | **被需求证实** |
| session-manager 收藏/待回看/标签/批量 → 0.5 快捷升级 | N9：28,464 下载；[#13](https://github.com/hkkz9522/dsh-session-manager/issues/13)、[#89](https://github.com/hkkz9522/dsh-session-manager/issues/89) | **被需求证实**，频率中，放 0.5 合理 |
| talk-map 分叉树 → 0.3 图谱 | N4：talk-map 仅 12★；但 synapse 1,452★ / 46,068 下载、archived-chats 溯源视图旁证可视化需求真实 | **部分证实**：可视化有需求；但白板/画布路线已有在位者，NG+ 图谱必须绑自家分叉事件 |
| context 每轮 token/文件活动读数 → 0.3 节点读数 | 计量类 issue 多为漏计/计价 bug；**未检索到要求在分支/回退视图上显示读数的用户诉求** | **供给侧热度为主，需求侧弱**；建议 0.3 先不做，0.4 后视 NG+ 自身反馈 |
| cost-meter 分支累计花费 → 0.3 节点花费 | 同上；cost-meter 267,680 下载是独立计量工具热度，不代表「回退分支要显示花费」 | **供给侧热度为主**；后置 |
| rewind #120 失败回合救援 → 0.5 | N3：A 级诉求，但被头部作者以「宿主职责」拒绝；现有两步路径可用 | **诉求存在，归属存疑**；0.5 做，依赖宿主官方槽位 |
| rewind #121 最近 n 轮安全缓冲 → 0.5/0.3 | N2：被作者以 append-only 未丢内容拒绝；NG+ 分叉语义天然保留原会话 | **换形态被证实**：用归档/回收站兜底，不做缓存轮次栈 |
| rewind #130 侧栏会话回退 → 0.3 | N10：A 级，竞品已在 v0.30.0 落地 | **被需求证实**；视宿主槽位排 0.3/0.5 |
| cc-safety-net 执行前拦截破坏性命令 | PLAN §9.1 已限定为「回退前提示未提交改动、守护检查点」；本轮未检索到相关新诉求 | **维持保守**，不做命令拦截 |

**新发现（PLAN §9 未列）**：
- `dsh-synapse`（1,452★）与 `dsh-archived-chats`（分支溯源视图）是 0.3 图谱的直接参照系与竞争位；README 差异对比章节应补这两个。
- 跨插件归档目录不可见（session-delete [#19](https://github.com/xrn1997/dsh-session-delete/issues/19)）：NG+ 归档治理只认自家目录，不承诺读取其他插件归档；`dsh.dataDirs` 声明已就位（0.2.0），让 dsh-backup 这类工具能发现自家数据。

---

## 7. 没查到什么（明确缺口）

1. **NG+ v0.2.0 早期反馈**：0 issue / 0 star / npm 404，未检索到任何外部试用评价、安装报告或 bug 反馈（2026-12-30）。
2. **公开社媒/论坛讨论**：Reddit、X/Twitter、linux.do、知乎、B站、小红书均未命中 DSH 会话回退/误删/分叉/对比/换机相关用户帖（检索关键词见 §4）。
3. **终端用户「求合集 / 求一键装全套」工单**：本轮复核仍未检索到（与 research-2026-12.md §2.2 结论一致）；合集形态需求只来自供给侧作者与市场方。
4. **付费意愿 / 价格敏感度**：未检索到任何讨论；NG+ 继续 MIT 免费定位即可，无付费证据。
5. **移动端（手机/远程）会话回退与备份诉求**：issue 里手机端问题多为渲染/焦点 bug，未看到「手机端要回退/换机备份」的功能诉求；与 PLAN §2 不做远程/手机的边界一致。
6. **部分 issue 正文未取到**：GitHub 匿名限流（60 次/小时），session-manager / session-delete 少量 issue 仅取到标题（已标 B 级）；原始数据留存于调研会话临时目录，结论以标题 + 同仓 A 级 issue 交叉印证。
7. **官方仓 discussion**：deepseek-ai 官方仓 issue 已关闭（research-2026-12.md §5 记录），本轮未新开放。

---

## 8. 0.2.x / 0.3.0 文案与定位建议

### 8.1 用户买账的说法（有 issue 原话支撑）

- **「原会话一个字不改，随时跳回去」**：归档/找回类 issue 反复强调「不覆盖、可找回、已有数据拒绝覆盖」（backup [#119](https://github.com/xiaoyuyu6420/dsh-backup/issues/119)、session-delete [#18](https://github.com/xrn1997/dsh-session-delete/issues/18)）。分叉语义是 NG+ 相对原地回退的核心卖点，应放在 README 首屏。
- **「确认了才动手，先告诉你会动几个文件」**：[#112](https://github.com/MichengAI/dsh-archive-manager/issues/112)、[#3](https://github.com/xrn1997/dsh-session-delete/issues/3) 都要求删除/回退前可见影响范围；N5 的 diff 预览正好回应。文案保留「N 个文件 / M 个删除」的如实报告口径。
- **平实、可审计、坏了看得出坏在哪**：backup [#117](https://github.com/xiaoyuyu6420/dsh-backup/issues/117)、[#119](https://github.com/xiaoyuyu6420/dsh-backup/issues/119) 暴露的信任痛点是「校验谎报、路径不可读」。SHA-256 清单、隔离演练、跳过即如实报告这类工程承诺值得写进文案。
- **二次元概念点到为止**：「二周目 / 存档 / 跳回旧存档」作为记忆钩子可以保留；正文仍用功能描述（回退、归档、备份、找回），不靠梗承重。
- **首次使用路径要短**：agent-compare [#246](https://github.com/lijiaqi-AI-Product-Manager/dsh-agent-compare/issues/246) 证明新用户会被并列设置项卡住；NG+ 文档/面板应默认值可走通一次完整流程，高级选项收进设置页。

### 8.2 容易反噬的说法（建议避免）

- **不承诺「撤销回退 / 反悔回退」**：redo 受宿主 surface 语义限制（[#50](https://github.com/SiriLee/dsh-rewind/issues/50)），说「可以反悔」等于埋差评；改用「原会话归档保留，随时从归档找回」。
- **不夸大备份能力**：0.2.0 只是 MVP（备份 / 校验 / 演练 / 单会话找回），完整换机迁移仍指向 dsh-backup——README 现状写法正确，不要在市场文案里写成「一键换机全搞定」。
- **不用「时间机器 / 世界线」式夸张主标题对外**：内部代号可留，商店页与 README 主定位写「工具向：会话回退 / 归档 / 备份」，避免被归入陪伴/模拟器类目（PLAN §6 已定调）。
- **避免拟人、陪伴、养成系措辞**：issue 证据里用户要的是可靠与可控，不是角色感。
- **不承诺跨插件归档互通**：能读自家归档即可；其他插件目录的清理/恢复不写进宣传（session-delete [#19](https://github.com/xrn1997/dsh-session-delete/issues/19) 证明这是深坑）。
- **多语言、移动端、云同步暂不承诺**：需求侧无证据，写进路线图即成为期待债。

### 8.3 0.3.0 定位一句话（候选）

> 二周目把每次分叉留下的分支摆成一棵树：从哪轮分出、各自改了哪些文件、哪条还能回去，一眼看清；归档会话可搜、可还原、可清理。

（对内对齐 PLAN §3：图谱 + diff 预览 + 归档治理；对外仍标工具向，不蹭陪伴/模拟器类目。）

---

## 附录：数据采集清单

- 采集时间：2026-12-30（UTC+8）。
- GitHub API：各仓 metadata、issues（state=all，per_page=100）、releases；匿名限额 60 次/小时，超限部分仅取标题。
- npm registry：`https://registry.npmjs.org/<package>`；下载：`https://api.npmjs.org/downloads/point/last-month/<package>`（窗口 2026-11-29 → 2026-12-28）。
- 本插件仓库：[xiaoyuyu6420/dsh-ngplus](https://github.com/xiaoyuyu6420/dsh-ngplus)（main `2c89f0e`，未改其他文件、未 commit）。
- 相关内部文档：[PLAN.md](PLAN.md)、[research-2026-12.md](research-2026-12.md)、[RELEASE.md](RELEASE.md)、[ROADMAP.md](ROADMAP.md)。
