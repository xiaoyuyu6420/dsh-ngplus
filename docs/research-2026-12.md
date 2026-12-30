# DSH 插件生态调研：二周目 NG+（dsh-ngplus）立项参考

调研日期：2026-12-30。背景：拟新开独立多功能插件「世界线」（工作名 dsh-worldline，二次元向命名），以现有 dsh-backup（备份/恢复/迁移）与 dsh-rewind（分叉式回退 + 文件检查点 + 快捷菜单）为能力底座向外扩；两个旧插件保持独立，不合并。

**数据口径**
- 索引快照：`/tmp/plugins-now.json`（源 https://awesome-dsh-plugin.com/plugins.json ，2026-12-29 更新）。18,281 个插件；下载为 30 天窗口 **2026-11-29 → 2026-12-28**（npm 官方源 + npmmirror 镜像合计）；star 核查于 2026-12-29。9,386 条有下载记录，窗口总下载 52,122,998。
- GitHub / npm registry 实时数据：2026-12-30 经 `gh api` 与 api.npmjs.org 抓取。**npm last-month 下载普遍比索引快照低 10%–30%，且 npm 计数含元数据解析/版本探测，不等于真实安装**。本文同时标注两种口径。
- issue 证据：各仓最近 30 条（头部仓补第 2 页），更早历史与 Discussions/群反馈未采集，结论受此深度限制。

---

## 1. 大家实际在用什么

### 1.1 集中度与分类

- 下载 Top 10 占全库窗口下载 **41.3%**；Top 1%（183 条）占 **63.7%**；全库下载中位数仅 **1,252**。长尾极长，头部通吃。
- 分类聚合（按窗口总下载降序，前九）：

| 分类 | 插件数 | 30天下载 | 累计 star |
|---|---:|---:|---:|
| remote 远程与移动端 | 465 | 14,370,310 | 40,276 |
| tools 工具与能力 | 2,652 | 6,866,155 | 180,004 |
| session 会话与消息 | 1,443 | 5,001,910 | 19,908 |
| ui UI 增强 | 3,627 | 4,687,370 | 67,072 |
| market 插件市场与管理 | 210 | 2,569,882 | 28,944 |
| workflow 工作流与自动化 | 1,256 | 2,555,937 | 45,420 |
| usage 用量与计费 | 946 | 2,076,391 | 9,911 |
| model 模型与账号接入 | 929 | 1,991,339 | 120,819 |
| memory 记忆 | 751 | 1,734,778 | 169,805 |

market 类单插件均值最高（12,238/插件），remote 类总量第一但 star 沉淀偏低；memory/skill/docs 类 star 高下载低（口碑型）。

### 1.2 头部插件（快照下载榜前十）

| 插件 | 分类 | 30天下载 | star |
|---|---|---:|---:|
| [WNLUO/dsh-mobile-plugin](https://awesome-dsh-plugin.com/p/WNLUO/dsh-mobile-plugin/) 手机远程 | remote | 12,415,748 | 1,169 |
| [ranxianglei/billion-context](https://awesome-dsh-plugin.com/p/ranxianglei/billion-context/) 上下文压缩 | session | 3,032,414 | 9,809 |
| [dsh-market/dsh-market](https://awesome-dsh-plugin.com/p/dsh-market/dsh-market/) 插件市场 | market | 2,045,153 | 15,682 |
| [bowenliang123/dsh-context](https://awesome-dsh-plugin.com/p/bowenliang123/dsh-context/) 上下文洞察 | usage | 828,199 | 5,815 |
| [helloHub1212/dsh-windows-mcp](https://awesome-dsh-plugin.com/p/helloHub1212/dsh-windows-mcp/) 桌面自动化桥 | tools | 818,720 | 4,407 |
| [flymysql/dsh-remote](https://awesome-dsh-plugin.com/p/flymysql/dsh-remote/) SSH 远程工作区 | remote | 698,364 | 500 |
| [omdsh-dev/DSH-better-sidebar](https://awesome-dsh-plugin.com/p/omdsh-dev/DSH-better-sidebar/) 侧栏工作台 | ui | 475,823 | 5,599 |
| [lijiaqi-AI-Product-Manager/dsh-agent-compare](https://awesome-dsh-plugin.com/p/lijiaqi-AI-Product-Manager/dsh-agent-compare/) 多版回答对比 | workflow | 441,338 | 677 |
| [PC2005-cloud/dsh-pet](https://awesome-dsh-plugin.com/p/PC2005-cloud/dsh-pet--dsh-pet/) 桌宠 | fun | 400,984 | 7,476 |
| [duhu2000/dsh-mcp-connector](https://awesome-dsh-plugin.com/p/duhu2000/dsh-mcp-connector/) MCP 市场 | tools | 369,593 | 176 |

star 榜与下载榜显著背离：star 第一 [tt-a1i/archify](https://awesome-dsh-plugin.com/p/tt-a1i/archify--integrations-deepseek-harness/)（115,083★）窗口下载仅 62,384；[tw93/Mole](https://awesome-dsh-plugin.com/p/tw93/Mole--plugins-mole/) 79,342★/23,400；[volcengine/OpenViking](https://awesome-dsh-plugin.com/p/volcengine/OpenViking--examples-dsh-memory-plugin/) 44,218★/60,733。**star 是存量口碑，下载是近期流量，两者要分开看。**

### 1.3 新动能与合集形态占比

- 2026-11-01 之后入库、已进下载 Top 200 的新插件 **65 个**，集中在：Agent 对比/团队编排（agent-compare 44.1 万）、创意生成（PPT/图/海报/视频/翻译）、记忆与人格、IM/QQ 远程通道、UI 悬浮组件与行研追踪。
- 下载 Top 100 中按「≥3 个可独立功能」判定：**合集/工作台 26 个，贡献 Top100 下载的 18.4%；单一功能 74 个，占 81.6%**。合集是头部重要形态但非主流。
- 名称自标「工具包/全家桶/合集」无用量溢价：剔除误匹配后 430 条，下载中位 1,548 vs 全库 1,252，差距有限。

---

## 2. 「工具包大合集」有没有真实需求与成功先例

### 2.1 成功先例（GitHub/npm 实时口径，2026-12-30）

| 合集 | 形态 | npm 30天下载 | star | 主题 |
|---|---|---:|---:|---|
| [zhu1090093659/dsh-web](https://github.com/zhu1090093659/dsh-web)（dsh-web-all） | monorepo 25 包聚合，每行独立启停 | 57,247 | 10,930 | Web/桌面模块化工作台 |
| [omdsh-dev/DSH-better-sidebar](https://github.com/omdsh-dev/DSH-better-sidebar) | 单包多页签，每页签可回退官方 | 376,399 | 5,607 | 开发工作台侧栏 |
| [DDDMUC/dsh-free-search](https://github.com/DDDMUC/dsh-free-search) | 核心 39 引擎 + 11 独立扩展包 | 218,571 | 3,061 | 联网找资料 |
| [T-Auto/dsh-ops](https://github.com/T-Auto/dsh-ops) | 单包分区，高级工具/动态加载可关 | 145,270 | 6,619 | 省 token 底层操作 |
| [xmanrui/dsh-im](https://github.com/xmanrui/dsh-im) | 单包 11+ IM 渠道适配 | 134,691 | 4,258 | IM 触达 |
| [op7418/dsh-guizang-design](https://github.com/op7418/dsh-guizang-design) | 5 skill 共享一套设计系统 | 17,458 | 1,329 | 内容生产 |

**成功共性**：①主题收敛在一个真实工作场景，功能彼此联动而非并列堆砌；②逐项可开关、把「回退官方」做成一等公民；③核心-扩展分层（长尾/需 key 能力拆独立包）；④CI + 宿主兼容矩阵 + 持续维护（上述仓库 12-29/30 仍在提交）；⑤有运营口径（榜单/官方背书/社群）。

**失败/低星对照**：[furkancak1r/dsh-composer-plus](https://github.com/furkancak1r/dsh-composer-plus) 塞了数十项（回退/备份/记忆/助理/远程/监视器…）仅 **16★**/26,867 下载；[STARDUSTLC666/dsh-suite](https://github.com/STARDUSTLC666/dsh-suite) 聚合 18 个独立组件仅 **5★**；[moon09300731/dsh-vision-tools](https://github.com/moon09300731/dsh-vision-tools) 自称「全家桶」实际 1 工具 3 入口，**3★**、2026-08-17 起停更。正常合集 star/下载转化率 1.4%–19%，这几位 0.008%–0.06%。**功能面铺得广本身换不来口碑。**

### 2.2 需求侧：用户要的不是「更大更全」，而是「精选 + 可拆 + 可审计」

- GitHub 全仓扫描 + 中英文网页检索，**未发现终端用户发起的「求一键装全套/求合集打包」工单或讨论**；现有全家桶/suite/collection 全是供给侧作者或市场方主动产出。Reddit/X/linux.do/知乎的真实选型帖未检索到（多为聚合目录站与 SEO 榜单文）。
- 真实用户痛点集中在合集的代价上（一手 issue）：
  - 聚合包与单体包同装路由撞车：[dsh-web #2115](https://github.com/zhu1090093659/dsh-web/issues/2115)
  - 聚合包成员不在已装清单、不可管理不可审计：[dsh-web #2155](https://github.com/zhu1090093659/dsh-web/issues/2155)、[#2156](https://github.com/zhu1090093659/dsh-web/issues/2156)
  - 26 个 bundle 交错「找插件很费劲」：[dsh-web #2139](https://github.com/zhu1090093659/dsh-web/issues/2139)；插件多了页面加载约 20 秒：[#1894](https://github.com/zhu1090093659/dsh-web/issues/1894)
  - 同赛道工具包 8 个同名工具互相遮蔽：[dsh-vision-toolkit #208](https://github.com/Anionex/dsh-vision-toolkit/issues/208)
  - 被迫全量使用合集渲染器、要求可回退官方：[better-sidebar #1526](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1526)
  - 工具发现反复重发说明、system prompt 线性膨胀：[dsh-toolbox-ui #28](https://github.com/Imzl-zl/dsh-toolbox-ui/issues/28)、[#37](https://github.com/Imzl-zl/dsh-toolbox-ui/issues/37)
  - 套件轮询拖慢宿主：[dsh-suite #3](https://github.com/STARDUSTLC666/dsh-suite/issues/3)
- 「装哪个」的选择困难由清单/市场承接：官方指南推 3–5 个精简组合并明言「为什么精简组合比全家桶更好用」（https://awesome-dsh-plugin.com/zh/guides/curated-starter-stacks/ ，2026-12-13）；dsh.so 编辑精选 9 插件起步包（https://www.dsh.so/packs/editors/ ，12-24）；dsh-market 内建 presets 组合/分组启停（[#1509](https://github.com/dsh-market/dsh-market/issues/1509)、[#1510](https://github.com/dsh-market/dsh-market/issues/1510)、[#1493](https://github.com/dsh-market/dsh-market/issues/1493)）；SkillHub 文档明确劝退聚合全家桶（https://www.skillhub.cn/plugins/IceApriler/dsh-remote-mobile ，11-03）。
- **结论**：合集需求真实存在且有成功先例，但形态是「主题收敛、逐项可关、可回退官方、成员可见可审计的工具箱」；把几十个模块焊死的 all-in-one 黑盒与社区主流审慎倾向相悖。dsh-market（15.7k★/npm 月下载 134 万）已把「一次装一套、集中管理」做成平台能力，第三方合集必须靠主题深度而非覆盖面取胜。

---

## 3. 「世界线」应该优先收哪些功能

底座已有：备份/恢复/迁移（dsh-backup）、分叉式回退 + 文件检查点 + 快捷菜单（dsh-rewind：常用提示词/输入历史/一键继续/收藏跳转/休息提醒/复制 Markdown）。以下按「主题闭环 → 快捷菜单升级 → 生态协同」排序，全部数据为索引快照口径（另注明者除外）。

### P0：把「分叉回退」做成完整的会话时间机器（主题闭环）

| 功能 | 需求证据 | 与底座的关系 |
|---|---|---|
| **世界线图谱 / 分支可视化 + 回退前 diff 预览** | 会话地图 [Da0Mine/dsh-talk-map](https://awesome-dsh-plugin.com/p/Da0Mine/dsh-talk-map/) 35,686 下载证明可视化会话管理有需求；git 图谱子包 16,151 下载；[yingtianlan/dsh-tauri-turnrewind](https://awesome-dsh-plugin.com/p/yingtianlan/dsh-tauri-turnrewind/) 已做红绿 diff 预览卡但仅 569 下载 | rewind 的分叉语义天然产生「世界线树」，可视化是差异化主打；SiriLee 就地回退没有这层 |
| **归档治理闭环：搜索/恢复/批量/回收站** | [MichengAI/dsh-archive-manager](https://awesome-dsh-plugin.com/p/MichengAI/dsh-archive-manager/) **183,602 下载/478★**；[xrn1997/dsh-session-delete](https://awesome-dsh-plugin.com/p/xrn1997/dsh-session-delete/) 35,058/49★（回收站）；[hkkz9522/dsh-session-manager](https://awesome-dsh-plugin.com/p/hkkz9522/dsh-session-manager/) 38,491/231★（收藏/标签/批量） | rewind 每次分叉都把原会话送进归档——归档会越积越多，治理是自家功能的天然下游，闭环顺理成章 |
| **分支回合对比（世界线收束）** | [dsh-agent-compare](https://awesome-dsh-plugin.com/p/lijiaqi-AI-Product-Manager/dsh-agent-compare/) **441,338 下载/677★**，11-04 入库即冲进 Top10，是新动能第一 | 对比两条世界线的回答、择优收束回主线，与分叉模型严丝合缝；现有对比插件不绑定回退语义 |

### P1：快捷菜单升级（竞争弱、有空白位）

| 功能 | 需求证据 |
|---|---|
| **提示词片段库**（标签/导入导出/项目级） | 现有占位者弱：[CIBUDAYI3906/dsh-prompt-trove](https://awesome-dsh-plugin.com/p/CIBUDAYI3906/dsh-prompt-trove/) 20,940 下载/**0★**；[huaguoxingkong/dsh-prompt-rewriter](https://awesome-dsh-plugin.com/p/huaguoxingkong/dsh-prompt-rewriter/) 33,524/386★ 只做改写不做库。rewind 已有常用提示词入口，升级成本低 |
| **跨会话收藏 / 置顶速查** | [a410702849/dsh-floating-qa](https://awesome-dsh-plugin.com/p/a410702849/dsh-floating-qa/) 27,021 下载/0★（按会话隔离的悬浮速查）；session-manager 的收藏/待回看/标签 38,491/231★。rewind 收藏目前只在本会话，跨会话是缺口 |
| **自定义快捷动作 + 复制类动作** | 一手诉求：[better-sidebar #1481](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1481) 要求划选浮层可自定义、加「复制纯文本/引用复制」等不调模型的动作 |
| **失败回合救援 + 安全缓冲 + 断点续跑** | 回退赛道头部 [SiriLee/dsh-rewind](https://github.com/SiriLee/dsh-rewind)（快照 114,791 下载/374★）的未满足 issue：[#120](https://github.com/SiriLee/dsh-rewind/issues/120) 回答失败一键回退回填、[#121](https://github.com/SiriLee/dsh-rewind/issues/121) 缓存最近 n 轮防丢失、[#130](https://github.com/SiriLee/dsh-rewind/issues/130) 侧边会话内回退；composer-plus 有 Resume after restart 先例 |
| **休息提醒保留** | 调研集内基本无人占位，是现成差异化小点 |

### P2：生态协同与工程底线（低成本、高信任）

- **声明 `dsh.dataDirs`，让世界线数据可被备份/迁移工具自动发现**：一手诉求 [better-sidebar #1511](https://github.com/omdsh-dev/DSH-better-sidebar/issues/1511)、[dsh-im #762](https://github.com/xmanrui/dsh-im/issues/762)。这是与 dsh-backup 协同的正确姿势——协议打通而非合并代码。
- **逐项开关 + 与旧插件同装去重**：世界线与 dsh-rewind/dsh-backup 功能相邻，同装时必须 mountOnce 式去重、工具名/路由唯一，避免 [dsh-web #2115](https://github.com/zhu1090093659/dsh-web/issues/2115) 与 [vision-toolkit #208](https://github.com/Anionex/dsh-vision-toolkit/issues/208) 类撞车；成员包在已装清单可见可审计（[#2155](https://github.com/zhu1090093659/dsh-web/issues/2155) 的教训）。
- **落盘有上限、关闭即停写**：[free-search #200](https://github.com/DDDMUC/dsh-free-search/issues/200) 抱怨历史无限增长、开关只藏 UI 不停落盘——世界线的检查点/收藏/历史都要吸取。
- **兼容矩阵持续跟进宿主版本**：低星合集 issue 大量是 engines.dsh 不兼容；两个旧插件的契约复核传统（docs/compat-*.md）直接延续。

### 不建议收（偏离主题、重蹈 composer-plus 覆辙）

上下文压缩（billion-context 303 万下载/9,809★ 统治级，且是另一个技术域）、远程/移动端（1,242 万下载头部、基建重）、IM 渠道、创意生成、记忆/人格（751 个插件、OpenViking 44,218★ 等大厂在位）。这些与「会话时间机器」主题无关，塞进去就是 16★ 的 composer-plus 路线。

---

## 4. 命名与发布注意

- **npm 包名 `dsh-worldline` 目前可注册**（`dsh-worldline-box`、`worldlinebox` 也未占用，2026-12-30 核查）。
- **中文展示名「世界线」已撞车**：[whoiswennie/WorldlineBox「世界线盒子」](https://github.com/whoiswennie/WorldlineBox)（4★，DSH 启动器 + AI 伙伴养成，12-29 仍在提交）中英文名都占用了「世界线/worldline」；[chenkezhen480/dsh-world](https://github.com/chenkezhen480/dsh-world)（712★，npm `dsh-world`）把「主动世界线」用作陪伴 Agent 概念；另有 firefly-simulator、world-engine 把世界线当叙事分岔机制。**商店页与 README 必须明确打「工具向：会话时间机器/回退/归档/快捷」定位**，避免被归入同人模拟器/陪伴类目；上线前再跑一次 GitHub + npm 同名核查。
- **收录状态**：dsh-backup 已被索引收录（快照 6,277 下载/58★，https://awesome-dsh-plugin.com/p/xiaoyuyu6420/dsh-backup/ ）；**dsh-rewind 尚未被收录**——回退赛道头部 SiriLee/dsh-rewind 有 11.5 万下载，建议尽快提交索引，世界线上线时一并提交。
- 回退赛道现有约 20 个插件，头部 SiriLee（就地回退语义）与本项目（分叉 + 文件还原 + 不丢原会话）语义不同，README 的差异对比章节继续保留并更新。

---

## 5. 数据可信度注记

- **cheso 系列下载量不可信，不能当采纳证据**：4 个子包 GitHub 仓 12-16 创建、npm 12-18 发布，却各计约 24 万「近 30 天」下载；四包周下载差 <0.2%（172,291/172,062/172,142/172,030），日曲线台阶式平台；0 issue/0 fork/0 外部贡献者、各 5–6 次提交、2★；子包仅依赖核心 `dsh-cheso-design@0.1.13`，README 逐字复制（https://github.com/cheso-ai-platform/dsh-cheso-ppt 等）。符合批量解析/枚举计数 + 关键词铺货特征；**是否人为刷量需安装日志/IP 分布才能定论，此处只判定下载量不代表真实使用**。
- 索引快照下载普遍比 npm registry last-month 高 10%–30%（镜像渠道与口径差异），跨源比较时以 npm 实时为准。
- 生态存在大量同名 awesome 镜像/fork 与批量导航站；高 star/高下载但 discussion=0 的仓库（如 dsh-web）口碑要打折看，issue 一手反馈质量比数字更可靠。
- 未检索到 Reddit/X/linux.do/知乎的真实用户选型讨论；官方仓 deepseek-ai/deepseek-harness issues 关闭；V2EX 相关帖无回复。需求侧结论以 GitHub issue/discussion 与指南/社媒一手内容为准。