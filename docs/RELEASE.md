# 发版渠道与当前状态（dsh-ngplus）

二周目是从 dsh-rewind 0.3.9 引擎起步的新插件（合集方向，见 [ROADMAP.md](ROADMAP.md)）。
旧插件 dsh-rewind / dsh-backup 保持独立，本仓库不覆盖它们。

## 1. 渠道一览（0.9.2）

| 渠道 | 状态 | 怎么用 |
|---|---|---|
| **GitHub 仓库** | ✅ 已建仓，main 自动发布 | `https://github.com/xiaoyuyu6420/dsh-ngplus` |
| **GitHub 安装** | ✅ 实测可用 | `dsh plugin --profile web add github:xiaoyuyu6420/dsh-ngplus` |
| **GitHub Release tarball** | ✅ v0.4.0 已产出 `dsh-ngplus-0.4.0.tgz`（v0.3.x 同仓库历史）；v0.5.0 已产出 `dsh-ngplus-0.5.0.tgz`（2,042,983 字节，资产 HTTP 200）；v0.6.0 已产出 `dsh-ngplus-0.6.0.tgz`（2,046,396 字节，资产 HTTP 200）；v0.6.1 已产出 `dsh-ngplus-0.6.1.tgz`（2,053,210 字节，资产 HTTP 200；CI 全绿含 Windows 真宿主；npm 因 NPM_TOKEN 缺失未发布）；v0.6.2 已产出 `dsh-ngplus-0.6.2.tgz`（2,054,377 字节，资产 HTTP 200）；v0.6.3 已产出 `dsh-ngplus-0.6.3.tgz`（2,054,800 字节，资产 HTTP 200）；v0.6.4 已产出 `dsh-ngplus-0.6.4.tgz`（2,059,311 字节，资产 HTTP 200）；v0.7.0 已产出 `dsh-ngplus-0.7.0.tgz`（2,060,296 字节，资产 HTTP 200）；v0.7.1 已产出 `dsh-ngplus-0.7.1.tgz`（2,061,922 字节，资产 HTTP 200）；v0.7.2 已产出 `dsh-ngplus-0.7.2.tgz`（2,063,022 字节，资产 HTTP 200）；v0.7.3 已产出 `dsh-ngplus-0.7.3.tgz`（2,065,309 字节，资产 HTTP 200）；v0.7.4 已产出 `dsh-ngplus-0.7.4.tgz`（2,067,153 字节，资产 HTTP 200）；v0.7.5 已产出 `dsh-ngplus-0.7.5.tgz`（2,072,234 字节，资产 HTTP 200）；v0.7.6 已产出 `dsh-ngplus-0.7.6.tgz`（2,073,665 字节，资产 HTTP 200）；v0.7.7 已产出 `dsh-ngplus-0.7.7.tgz`（2,074,096 字节，资产 HTTP 200）；v0.7.8 已产出 `dsh-ngplus-0.7.8.tgz`（2,074,891 字节，资产 HTTP 200）；v0.8.0 已产出 `dsh-ngplus-0.8.0.tgz`（2,076,098 字节，资产 HTTP 200）；v0.8.1 已产出 `dsh-ngplus-0.8.1.tgz`（2,077,614 字节，资产 HTTP 200）；v0.8.2 已产出 `dsh-ngplus-0.8.2.tgz`（2,078,212 字节，资产 HTTP 200）；v0.8.3 已产出 `dsh-ngplus-0.8.3.tgz`（2,078,517 字节，资产 HTTP 200）；v0.8.4 已产出 `dsh-ngplus-0.8.4.tgz`（2,079,301 字节，资产 HTTP 200）；v0.8.5 已产出 `dsh-ngplus-0.8.5.tgz`（2,079,470 字节，资产 HTTP 200）；v0.8.6 已产出 `dsh-ngplus-0.8.6.tgz`（2,080,091 字节，资产 HTTP 200）；v0.8.7 已产出 `dsh-ngplus-0.8.7.tgz`（2,080,190 字节，资产 HTTP 200）；v0.8.8 已产出 `dsh-ngplus-0.8.8.tgz`（2,080,451 字节，资产 HTTP 200）；v0.8.9 已产出 `dsh-ngplus-0.8.9.tgz`（2,080,661 字节，资产 HTTP 200）；v0.9.0 已产出 `dsh-ngplus-0.9.0.tgz`（2,081,141 字节，资产 HTTP 200）；v0.9.1 已产出 `dsh-ngplus-0.9.1.tgz`（2,081,634 字节，资产 HTTP 200）；v0.9.2 已产出 `dsh-ngplus-0.9.2.tgz`（2,081,795 字节，资产 HTTP 200） | `.github/workflows/release.yml`（门禁 → `npm pack` → `gh release create`） |
| **npm** | 以 `npm view @xiaoyuyu6420/dsh-ngplus@0.6.1 version` 实际返回为准 | 首次发布需要有权限的账号；自动发布使用本仓库的 `NPM_TOKEN`，未来可配置可信发布 |
| **插件市场** | 未投稿 | 0.2.0 起已有「回退 + 存档」两个模块，可以投 awesome-dsh-plugin / DSH Get；文案强调工具向，别被归到陪伴类 |

## 2. 门禁与跑法

离线门禁（CI 也跑这些）：

```sh
node --check index.js && node --check client.js
node scripts/test-zip.mjs --strict           # 27 条 ZIP 对抗单测
node scripts/test-host.mjs --strict          # host 单测
node scripts/test-doctor.mjs                 # 离线体检单测
node scripts/check-client-static.mjs --strict # client 静态守卫
```

需要真实宿主的门禁：

```sh
# 契约检查：默认找本机桌面 app.asar；也可 --checkout <npm 安装目录>
node scripts/check-runtime-contract.mjs
node scripts/check-runtime-contract.mjs --checkout /tmp/dsh040-install   # 0.4.0-rc.2

# e2e：DSH_BIN 指向目标宿主 CLI；pnpm 需在 PATH（corepack shim 可）
DSH_BIN=/tmp/dsh040-install/node_modules/.bin/dsh node scripts/e2e-host.mjs
DSH_BIN=/tmp/dsh040-install/node_modules/.bin/dsh node scripts/e2e-turn.mjs
DSH_BIN=/tmp/dsh040-install/node_modules/.bin/dsh node scripts/e2e-archive.mjs
```

0.4.0 在三个宿主上重跑全部门禁：ZIP 单测 27/27、host 单测 59/59、client 静态 PASS、契约 20/20（0.3.0-rc.5 / 0.4.0-rc.2 / 0.4.1-alpha.1）、host e2e 20/20、真实轮次 e2e 47/47（0.3.0-rc.5）/45/45（0.4.0-rc.2、0.4.1-alpha.1，G 段删除链路按 0.4 写句柄设计跳过 2 项）、存档 e2e 53/53。详见 `docs/e2e-archive.md`、`docs/0.3.1-hardening.md`、`docs/compat-041.md`、`docs/m0.4-branch-compare.md`。
引擎的宿主契约复核历史见 compat-rc5 / compat-022 / compat-030 / compat-040 四份文档。

## 3. npm 发布前置

1. 包名 `@xiaoyuyu6420/dsh-ngplus`，与 GitHub Release 资产中的 package.json 核对一致。
2. 首次发布可由有权限的用户在 npm 完成登录与 2FA 后发布经过验收的 tarball；如果使用自动发布，则由用户在本仓库 GitHub Actions Secret 中配置有发布权限的短期 `NPM_TOKEN`。不要共享其他仓库的 token。
3. 新版本 tag 触发独立 GitHub Release 与 npm 发布任务。npm 任务等待该 tag 的真实 Release 资产，校验版本及文件内容，再发布同一 tarball。没有 token、权限不足、网络错误、校验失败均不能算 npm 成功。
4. 凭据恢复后，可从已经合并的默认分支手动触发 `gh workflow run publish.yml -R xiaoyuyu6420/dsh-ngplus --ref main -f release_tag=v0.6.1`，不删除或重推已有 tag。
5. 发布后核对 `npm view @xiaoyuyu6420/dsh-ngplus@0.6.1 dist.integrity` 与 GitHub tarball 的 SHA-512。配置可信发布（OIDC）需先确认包已在 npm 创建，后续单独验证配置。

## 4. 发版记录

### 0.9.2（2027-01-01）

功能速查文档（纯文档）：
- 新增 `docs/FEATURES.md` 按快捷工具 / 会话分支 / 存档 / 归档治理汇总 0.6.3–0.9.1 已有行为；README/README.en 加链接；不改代码、文案键、locale、脚本、宿主；发版前复核 node --check、静态 PASS、host 77/77、契约 20/20。

### 0.9.1（2027-01-01）

收藏纯文本导入清洗引用块与任务复选框（N18）：
- `stripFavListBullet` 扩展为：引用块 `>`（循环可多级）→ 列表项（一次）→ 任务复选框 `[ ]`/`[x]`/`[X]`（仅当本次剥过引用块或列表项）；空结果跳过、JSON 路径不变；零新增键；smoke-favorites-io 55→73；真机走查 `docs/walkthrough-0.9.1.md`。

### 0.9.0（2027-01-01）

清空提示词使用统计（N17，里程碑）：
- 常用提示词底部仅当存在统计时显示「清空使用统计」；两步确认（确认清空？/取消），确认后 `phraseStats` 置 `{}` 并持久化 `{}`；次数 span 消失、提示「使用统计已清空。」、入口隐藏；不影响片段/搜索/标签过滤/排序选中项；新键 3 个（`phraseStatsClear`/`phraseStatsClearConfirm`/`phraseStatsCleared`）四处同步；新增 smoke-phrase-stats-clear 40/40；全部 15 个既有 smoke 回归；
- 全量三宿主 e2e：契约 20/20×3、e2e-host 21/21×3、e2e-turn 48/48 & 46/46×2、e2e-archive 53/53×3；真机走查 `docs/walkthrough-0.9.0.md`。

### 0.8.9（2027-01-01）

提示词片段行显示使用次数（N16）：
- 片段行主按钮内标签 hint 之后，仅 `count > 0` 时追加 `span.ngp-row__hint[data-dsh-ngplus-phrase-usage="1"]`，文本新键 `phraseUsedCount`（「已用 {count} 次」/「Used {count}×」）；点击填入即时 +1 显示刷新、复制不计次、编辑/删除清理后消失；新键 1 个四处同步；新增 smoke-phrase-usage-display 37/37；全部 14 smoke 回归；真机走查 `docs/walkthrough-0.8.9.md`。

### 0.8.8（2027-01-01）

收藏纯文本导入清洗 Markdown 列表前缀（N15）：
- `parseFavoritesImport` 纯文本行分支剥离一次 `^(?:[-*+•]|\d{1,3}[.)])[ \t]+` 前缀后再 trim；清洗→去空→去重→4000 截断→上限 100；JSON 路径与导出形状不变；零新增文案键；smoke-favorites-io 35→55；
- 全量三宿主 e2e：契约 20/20×3、e2e-host 21/21×3、e2e-turn 48/48 & 46/46×2、e2e-archive 53/53×3；真机走查 `docs/walkthrough-0.8.8.md`。

### 0.8.7（2027-01-01）

存档搜索空态清空按钮去重（修复 0.8.4 真机走查观察项）：
- 无匹配（0 条）时搜索行不再显示「清空搜索」，仅空态内保留一个；有匹配时搜索行清空按钮照旧；无新增文案键、无宿主变更；smoke-archive-search 无匹配清空按钮断言改为严格 1 个；全部 13 smoke 回归；真机复验 `docs/walkthrough-0.8.7.md`。

### 0.8.6（2027-01-01）

对比报告逐轮元信息（N14）：
- `buildCompareReport` 在分叉后逐轮内容每侧每轮问答前输出斜体元信息行（耗时 / 入·出 token / 改动文件数，缺失段省略、全缺不输出行），数据来自 `readOf(...).byTurn` 按 turn 匹配；复用 Timeline 的 `timelineDuration`/`timelineTokens`/`timelineChanged` 三键，无新增键；`smoke-compare-report` 43→48；真机走查 `docs/walkthrough-0.8.6.md`（报告样例入库存档）。

### 0.8.5（2027-01-01）

收藏消息一键复制（N13）：
- 收藏行主按钮与「存为片段」之间新增复制按钮（`ngp-tbtn`、`data-dsh-ngplus-fav-copy="1"`，复用 `phraseCopy`）；`onCopyFav` 只复制 `fav.text`，成功提示新键 `favCopied`（「收藏正文已复制。」），失败复用 `copyFailed`；不关菜单、不填入、不改收藏；新键 1 个四处同步；smoke 40/40；全部 13 smoke 回归；真机走查 `docs/walkthrough-0.8.5.md`。

### 0.8.4（2027-01-01）

存档列表搜索与计数（N12）：
- 存档列表上方搜索框（`data-dsh-ngplus-archive-search="1"`），按 title/name/label/id 大小写不敏感子串匹配；过滤仅作用展示层，单份校验/演练/详情/找回/删除 id 不变，原顺序保留；搜索词非空时显示「显示 M / 共 N 份存档」；无匹配用独立空态 + 清空搜索；「全部校验」仍按全部存档；
- 新键 4 个（`arcSearchPlaceholder`/`arcSearchCount`/`arcSearchEmpty`/`arcSearchClear`）四处同步；smoke 27/27；全部 12 smoke 回归；真机走查 `docs/walkthrough-0.8.4.md`。

### 0.8.3（2027-01-01）

提示词片段一键复制（N11）：
- 常用提示词每行主按钮与编辑按钮之间新增复制按钮（`ngp-tbtn`、`data-dsh-ngplus-phrase-copy="1"`，复用 `phraseCopy` 文案）；`onCopyPhrase` 只复制正文，成功提示 `phraseCopied`、失败复用 `copyFailed`；不关菜单、不填入、不计使用统计；
- 新键 1 个（`phraseCopied`）四处同步；smoke 38/38；全部 11 smoke 回归；全量三宿主 e2e：契约 20/20×3、e2e-host 21/21×3、e2e-turn 48/48 & 46/46×2、e2e-archive 53/53×3；真机走查 `docs/walkthrough-0.8.3.md`。

### 0.8.2（2027-01-01）

收藏一键转存为提示词片段（N9）：
- 收藏行新增「存为片段」按钮（`data-dsh-ngplus-fav-to-phrase="1"`，不关闭菜单）；标题单行化前 20 字、正文原文、tags 空；title+text 去重、50 上限拦截、结果提示；3 键四处同步；smoke 30/30；真机走查 `docs/walkthrough-0.8.2.md`。

### 0.8.1（2027-01-01）

常用提示词使用统计与排序（N9）：
- 新键 `dsh-ngplus.phraseStats.v1`（`title\0text` → `{count,lastUsedAt}`，最多 200 条，坏数据容错）；点击填入更新统计；删除/编辑清理；默认 / 最近使用 / 最常用排序（搜索与标签过滤之后）；排序 chips 带 `data-dsh-ngplus-phrase-sort` 与标签 chips 区分；4 键四处同步；smoke 30/30；真机走查 `docs/walkthrough-0.8.1.md`。
- 修复合并时回归：smoke-prompt-tags 的标签 chips 选择器排除排序 chips（26/26）。

### 0.8.0（2027-01-01）

快捷菜单键盘导航（里程碑，N9 可访问性）：
- `ArrowDown/ArrowUp` 在可见 `.ngp-menu` 可操作按钮间循环、`Home/End` 首尾、输入框内不劫持方向键、`Escape` 输入框内先 blur 否则关闭；`ngp-kbd-focus` 高亮；无新增文案键；`scripts/smoke-quick-keyboard.mjs` 29/29。
- 真机走查 `docs/walkthrough-0.8.0.md`（CDP 真实按键）；文档 `docs/m0.8.0-quick-keyboard.md`；本版起跑全量三宿主 e2e。

### 0.7.8（2027-01-01）

输入历史搜索与导出（N9）：
- 历史视图搜索框（大小写不敏感）、计数「共 N 条 · 当前显示 M 条」、无匹配空态与暂无历史区分、导出历史只读 JSON（最多 200 条，复制/取消）；点行填入/顺序/loading/error 不变；5 键四处同步；smoke 25/25。
- 真机走查 `docs/walkthrough-0.7.8.md`；文档 `docs/m0.7.8-history-search.md`。

### 0.7.7（2027-01-01）

缺陷修复：短会话 ID 撞名：
- 新增 `shortSid(id)`：去前导 `session-`/`demo-` 前缀取 8 位（去前缀为空退回原串前 8）；`cmpReportShortId` 复用；7 处 UI 展示（收藏行、治理行、回收站行、图谱节点、对比页标签、`shortId`）统一替换；收藏搜索仍兼容完整 id/去前缀短 id/原前 8 位。
- 新增 `scripts/smoke-short-id.mjs` 29/29；既有 5 个 smoke 全过；真机走查 `docs/walkthrough-0.7.7.md`；文档 `docs/m0.7.7-short-id.md`。

### 0.7.6（2027-01-01）

自定义快捷动作导出 / 导入（N9）：
- 动作视图新增导出（只读 JSON `[{name,text}]` + 复制）与导入（JSON 数组 / `{actions:[...]}` / 纯文本行半角全角等号；去重、名称 40 / 正文 4000 截断、上限 20、计数提示）；显示「已配置 N / 20」；9 键四处同步；smoke 35/35。
- 真机走查 `docs/walkthrough-0.7.6.md`；文档 `docs/m0.7.6-quick-actions-io.md`。

### 0.7.5（2027-01-01）

对比页导出对比报告（N6）：
- `buildCompareReport` 纯函数生成 Markdown（元信息/读数表/分叉后逐轮问答；缺 token 上报按 0.6.3 口径注明；单段 4000 字、每侧 20000 字截断）；盲选未揭晓禁用导出；复制/下载 .md；37 键四处同步；smoke 43/43。
- 真机走查 `docs/walkthrough-0.7.5.md`；走查发现左右短 id 撞成 `#session-` 已发布前修复（去 `session-`/`demo-` 前缀）并补回归。文档 `docs/m0.7.5-compare-report.md`。

### 0.7.4（2027-01-01）

收藏消息导出 / 导入（N9）：
- 收藏视图新增导出（只读 JSON：text/sessionId/turn + 复制）与导入（JSON 数组 / `{favorites:[...]}` / 纯文本行；去重、超 4000 字截断、上限 100 条、计数提示）；显示「已收藏 N / 100」；9 键四处同步；smoke 35/35。
- 真机走查 `docs/walkthrough-0.7.4.md`（导出形状、导入去重/截断/计数、余量）；文档 `docs/m0.7.4-favorites-io.md`。

### 0.7.3（2027-01-01）

常用提示词标签与搜索（N9）：
- phrase 增加可选 `tags`（最多 6 个，每个 ≤16 字，中英文逗号清洗）；旧数据无 tags 兼容不迁移；新增/编辑单条表单；搜索框 + 标签 chips 组合过滤 + 空态；导入导出兼容 carries tags；11 键四处同步；smoke 26/26。
- 取舍：0.6.4 的整批 textarea 编辑器换成单条新增/编辑表单（批量整理走导出 JSON → 编辑 → 导入）。
- 真机走查 `docs/walkthrough-0.7.3.md`（新增表单/标签清洗/chip/搜索/空态）；文档 `docs/m0.7.3-prompt-tags-search.md`。

### 0.7.2（2027-01-01）

对比页失败与空态阶段提示（N6）：
- `cmpPhase` 四态 loading / ok / partial-failed / failed；失败显示提示 + 重试，单侧失败保留成功侧读数并在失败列内标注 + 单独重试；0 轮分支提示「这条分支没有可对比的轮次」；重试不清已选节点与盲选状态，迟到响应按序号丢弃。
- 新文案键 `comparePartialNote`、`compareSideFailed`、`compareSideEmpty` 四处同步；新增 `scripts/smoke-compare-failure.mjs` 17/17。
- 文档 `docs/m0.7.2-compare-failure.md`；本版起跑全量三宿主 e2e（见 README 门禁矩阵）。

### 0.7.1（2027-01-01）

导出会话为 Markdown：
- 宿主 `exportSessionMarkdown`：整段会话提取（不套对比的 4000 字 / 120 轮上限），上限 500 轮 / 30 万字符，多段回答合并、中断标记、截断说明；空会话返回空串，非法 id 400；host 单测 76→77。
- 快捷菜单根菜单新增「导出会话为 Markdown」，Blob 下载 `ngplus-<短id>.md`；新增 5 个文案键四处同步。
- 文档 `docs/m0.7.1-export-markdown.md`；轻量门禁：ZIP 27/27、host 77/77、doctor 14/14、client 静态 PASS、0.3.0-rc.5 契约 20/20。

### 0.7.0（2027-01-01）

存档校验界面 + 里程碑全量门禁：
- 存档面板新增「全部校验」：一次校验全部存档、逐份打徽标，汇总完好数或问题清单；单份校验失败追加原因码与路径（最多 3 条）；`truncated` 提示。新增 4 个文案键四处同步。
- 文档 `docs/m0.7.0-archive-verify-ui.md`、`docs/walkthrough-0.7.0.md`。
- 全量门禁（三宿主）：ZIP 27/27、host 76/76、doctor 14/14、client 静态 PASS、契约 20/20 ×3、e2e-host 21/21 ×3、e2e-turn 48/48（0.3）/46/46（0.4、0.4.1）、e2e-archive 53/53 ×3。

### 0.6.4（2027-01-01）

快捷菜单搜索 / 片段导入导出 + 宿主 archiveVerify：
- 收藏页搜索：按摘要、sessionId（含短 id）大小写不敏感过滤，无匹配空态；点击填入 / × 移除 / 去重不变。
- 提示词片段库：导出为 `[{title,text}]` JSON（可复制），导入接受 JSON 数组或 `标题 | 内容` 文本行；trim、标题截 40 字、按 title+text 去重、上限 50、超出丢弃并提示；解析失败不写存储。新增 11 个文案键四处同步。
- `check-client-static.mjs` 新增文案四处同步守护（client ZH/EN + 两个 locale JSON，字面量 T() 键必须存在；遗留 meta / mood.* 放行）。
- 宿主 `archiveVerify`（可选 id）：校验 manifest / id / 条目路径 / 普通文件 / size / sha256，返回 `{id,ok,entries,issues,...}` 或 `{archives,ok,truncated}`；上限 500 存档 / 2000 条目 / 256MiB 单文件；单测 70→76；文档 `docs/host-archive-verify.md`、`docs/m0.6.4-quick-search-io.md`。
- 轻量门禁：ZIP 27/27、host 76/76、doctor 14/14、client 静态 PASS、0.3.0-rc.5 契约 20/20。

### 0.6.3（2027-01-01）

对比页读数真机走查 + 部分未上报口径修复（仅客户端）：
- 隔离 RC2 真机 + CDP 走查：盲选隐藏标题/编号、揭晓后显示、timeline 失败时静默退化不影响对话对比；截图存 `docs/walkthrough-0.6.3/`。
- 走查发现问题：某分支部分回合无 token 上报时，列头汇总把已上报合计写成整条分支总量；修复为 `N 轮（M 轮 token 未上报） · 入 X · 出 Y · 耗时 T · 改动 F`（新键 `compareUsagePartial`），全部无上报仍写「token 未上报」。
- 文档 `docs/walkthrough-0.6.3.md`；轻量门禁：ZIP 27/27、host 70/70、doctor 14/14、client 静态 PASS、0.3.0-rc.5 契约 20/20。

### 0.6.2（2027-01-01）

对比页读数（仅客户端）：
- 对比时并行读取两条分支 `timeline`；列头显示轮数 / 入出 token / 耗时 / 改动文件数，逐轮显示耗时、token、改动文件数；无 token 上报写「未上报」；不显示花费；盲选阶段不暴露身份。
- 新增 4 个文案键四处同步；迟到响应按请求序号丢弃。
- 门禁保持：ZIP 27/27、host 70/70、doctor 14/14、client 静态 PASS、契约 20/20 ×3、e2e-host 21/21 ×3、e2e-turn 48/48（0.3）/46/46（0.4、0.4.1）、e2e-archive 53/53 ×3。
- 文档 `docs/m0.6.2-compare-readings.md`、README/README.en/PLAN 同步。

### 0.6.1（2027-01-01）

安全与共存修复（并入 dot/safety-ui-20261231 分支，保留其 9 个提交）：
- 存档 manifest 严格校验（schema/id/entries/路径），损坏存档不再当正常备份；自动轮换保留坏档供 rescue；文件访问拒绝越界路径、符号链接与非普通文件；嵌套凭据文件按名称过滤。
- 离线 rescue 先校验与暂存再提交；doctor 与启动 GC 遇到不完整检查点引用时保留 blob（不再误删）。
- 图谱/对比/回退面板脱离宿主裁切容器、按视口定位；文件回退默认不选中，预览失败不能确认；盲选隐藏身份并随机分配 A/B；采用归档分支先确认所选会话已取消归档，再归档另一条，不主动停止运行中的任务。
- 插件共存：移除 `session.prompt` 替换、共享对象标记、全局方向键拦截；输入历史改由快捷菜单按需只读；同 profile 活动 Rewind 才让位，旧宿主保守退让；Git 自动提交默认关闭（`gitAutoCommit: true` 才启用）。
- 测试：test-host 59→70（含 0.6.1 存档安全、共存、升级回归）；test-doctor 12→14；e2e-host 20→21；e2e-turn 47/45→48/46；新增 `scripts/e2e-exec.mjs` 升级验收 18 项；新增 `lib/archive-safety.js`。
- 修复调度备份测试竞态：`setAutoBackup`/补跑测试改为同时等待存档落地与新 `nextAt` 写入，避免偶发读到旧锚点；host 单测连续 3 次 70/70。
- 门禁（main 上实测，三宿主 0.3.0-rc.5 / 0.4.0-rc.2 / 0.4.1-alpha.1）：ZIP 27/27、host 70/70、doctor 14/14、client 静态 PASS、契约 20/20 ×3、host e2e 21/21 ×3、e2e-turn 48/48（0.3）/46/46（0.4、0.4.1）、e2e-archive 53/53 ×3。
- 文档：README/README.en 门禁表同步为实测数字；`docs/DOT-SAFETY-UI-REVIEW.md` 记录验收过程。

### 0.6.0（2026-12-31）

离线体检 doctor（纯脚本，无宿主/客户端改动）：
- `scripts/doctor.mjs`：检查点解析 / blob 齐全 / blob sha256 自洽 / 存档 manifest 与逐文件 sha256 / config、lineage 解析；`--fix` 清临时文件与 >1 小时孤儿 blob；`--json`、`--home`。
- `scripts/test-doctor.mjs` 12 例全绿；CI / Release 工作流增加 Doctor 单测步骤。
- 门禁保持：ZIP 27/27、host 59/59、doctor 12/12、client 静态 PASS、契约 20/20、host e2e 20/20、e2e-turn 47/47（0.3）/45/45（0.4、0.4.1）、e2e-archive 53/53。
- 文档 `docs/doctor.md`、README/README.en/PLAN 同步。

### 0.5.0（2026-12-31）

快捷升级（纯客户端）：
- 提示词片段库：`标题 | 内容` 编辑 + 旧 `dsh-ngplus.phrases` 自动迁移，列表显示标题与摘要。
- 跨会话收藏：★ 收藏同时保存该轮回答文本快照（`favorites.v1`，上限 100）；「收藏的消息」页新增「跨会话收藏」分组，点击填入当前输入框、可移除。
- 自定义快捷动作：`quickActions.v1`（`名称 = 内容`，最多 20 条），根菜单直接列出并一键发送；子视图可编辑。
- 10 个文案键四处同步；无宿主改动，门禁保持：ZIP 27/27、host 59/59、client 静态 PASS、契约 20/20、host e2e 20/20、e2e-turn 47/47（0.3）/45/45（0.4、0.4.1）、e2e-archive 53/53。
- 文档 `docs/m0.5-quick-upgrade.md`、README/README.en/PLAN 同步。

### 0.4.0（2026-12-31）

分支对比择优：
- 宿主 API `compareSessions`：两条会话逐轮提问/回答文本、共同前缀 `sharedTurns`、`divergenceTurn`、`identical`、lineage `relation`；只读、有上限、错误校验（同 id / 非法 id 400）。
- 客户端图谱面板：选择两条分支 → 分支对比视图（默认盲选，揭晓后显示标题+id，采用一条作主线并把另一条归档）；23 个 compare* 文案键四处同步。
- 测试：host 单测 58 → 59；e2e-turn +E9–E11（47/45）；文档 `docs/m0.4-branch-compare.md`、README/README.en/PLAN 同步。
- 门禁：ZIP 27/27、host 59/59、client 静态 PASS、契约 20/20、host e2e 20/20、e2e-turn 47/47（0.3）/45/45（0.4、0.4.1）、e2e-archive 53/53。

### 0.3.1（2026-12-31）

稳定性补丁：
- 路径统一：`lib/paths.js` 归一化相对路径为 `/`；旧 Windows 反斜杠检查点读时自动迁移；restore/preview 用安全段解析。
- 孤儿 blob 启动回收（未引用且超过 1 小时才删）；存档 create/delete 串行化；单会话找回临时目录 + rename 原子化。
- 兼容：DSH 0.4.1-alpha.1 契约 20/20、e2e-host 20/20、e2e-turn 42/42、e2e-archive 53/53；`engines.dsh` 增加 `>=0.4.1-alpha.1 <0.4.2-0`。
- 测试：host 单测 54 → 58（+4）；文档 `docs/0.3.1-hardening.md`、`docs/compat-041.md`；README/README.en/PLAN 同步。
- 门禁：ZIP 27/27、host 58/58、client 静态 PASS、契约 20/20、host e2e 20/20、e2e-turn 44/44（0.3）/42/42（0.4、0.4.1）、e2e-archive 53/53。

### 0.3.0（2026-12-31）

0.3.0 收尾并发布：
- 新功能：ZIP 导出/导入（M1）、分叉映射与图谱面板（M4/M5）、回退前 diff 预览（M8）、归档治理 + 回收站（M6）、轮次读数（M7，只读 token/耗时/改动文件，不显示花费，无上报写「未上报」）、定时备份（M2，只备二周目自有数据，默认关，锚点/补跑一次/退避）、离线 rescue 脚本（M3，`scripts/rescue.mjs`）。
- 加固：ZIP 读侧结构校验与宿主传输/413/竞态/崩溃恢复等 14 项（见 `docs/HARDENING-0.2.1-m1.md`），新增 `scripts/test-zip.mjs` 27 条。
- 发版前收尾：README / README.en 功能与竞品对比段（PerryLink / Anionex / synapse / archived-chats），仓库描述去掉旧名「世界线 Worldline」；文档与门禁数字同步（host 54/54、e2e-turn 44/42）。
- 门禁：ZIP 27/27、host 54/54、client 静态 PASS、契约 20/20、host e2e 20/20、真实轮次 e2e 44/44（0.3.0-rc.5）/42/42（0.4.0-rc.2）、存档 e2e 53/53；两端一致。
- 发布：`git push main`、tag `v0.3.0` 触发 Release（`dsh-ngplus-0.3.0.tgz`）；npm 仍等 `NPM_TOKEN` secret。

### 0.2.1（2026-12-30）

0.2.0 的补丁版，内容：
- 存档：修复真机「设置」采集落空（补收 `profiles/<名>/cordis.patch.yml` 与 `package.json`，排除凭据/`node_modules`/备份档）；畸形 manifest 条目不再让接口 500；原子写失败不留 `.tmp`。
- 测试：新增 `scripts/e2e-archive.mjs`（36 项真机闭环，两端 36/36），host 单测 26 → 29。
- 界面：客户端换用统一设计 token 与内联 SVG 图标，补齐按钮态、确认条层级、快捷菜单分组、存档面板徽标；`locale/*.json` 同步补齐。
- 打包：`files` 补 `assets/` 与 `screenshots.json`；README 单文件阈值口径订正。
- 评审记录：`docs/REVIEW-0.2.0.md`；e2e 记录：`docs/e2e-archive.md`。
