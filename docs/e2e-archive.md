# 真机闭环：存档模块（0.2.0）与导出/导入（0.3.0 M1）— 创建 / 校验 / 演练 / 单会话找回 / 开关 / 保留份数 / 同装检测 / ZIP 导出导入

- 脚本：`scripts/e2e-archive.mjs`（零依赖，`node scripts/e2e-archive.mjs`）
- 日期：2026-12-30，对应插件版本 0.2.0
- 目的：把 0.2.0 新增的存档模块在真实宿主上闭环跑一遍——此前这些行为只有 mock 层（`test-host.mjs`）证据，真机上没有端到端覆盖。
- 结论：**两端各 53/53 通过**（0.3.0-rc.5 与 0.4.0-rc.2；0.2.1 时为 36 项 A/B/C 段，0.3.0 M1 增补 D 段 9 项导出/导入 + D 段启动日志 2 项 = 48；加固轮再补 D10–D14 五项鉴权 / 坏包对抗 = 53），单次运行约 10s，隔离 home 结束即删。

## 1. 运行方式

```sh
export PATH="/tmp/pnpm-shim:$PATH"   # corepack 提供 pnpm；缺 pnpm 时脚本 SKIP
DSH_BIN=/Applications/DeepSeek\ Harness.app/Contents/Resources/runtime/cli/bin/dsh \
  node scripts/e2e-archive.mjs                 # 0.3.0-rc.5
DSH_BIN=/tmp/dsh040-install/node_modules/.bin/dsh \
  node scripts/e2e-archive.mjs                 # 0.4.0-rc.2
```

- 选项：`--fail-on-skip`（SKIP 计失败）、`--keep`（保留隔离 home / boot.log）、`--port <n>`（首段端口）。
- 退出码：`0` = 53 项全绿（或环境性 SKIP）；`1` = 真实断言失败 / 致命错误。
- 隔离性：`mkdtemp` 出独立 `DSH_HOME/HOME`，端口随机；不碰真实 `~/.dsh`、不装 desktop profile、不重启用户正在用的 DSH；全程无真实凭据（未读取 `.credentials.yaml`）。
- 三段（A/B/C）各起一次独立 boot：config 在进程生命周期内缓存，开关与保留份数必须在新进程里复验，所以不复用同一个 web 进程。

## 2. 夹具与宿主前提

脚本在隔离 home 里造：

| 类型 | 路径 | 内容 |
|---|---|---|
| 会话 A | `sessions/ws-e2e-a/sess-a-001/` | `session.v4.jsonl.zstd`（已知 bytes）+ `session.lock`（归档应跳过 lock） |
| 会话 B | `sessions/ws-e2e-b/sess-b-002/` | `session.v4.jsonl.zstd`（已知 bytes） |
| 设置 | `settings.json` | `{"theme":"dark","lang":"zh"}\n` |
| 技能 | `skills/foo/SKILL.md` | `# foo\n` |

> **为什么夹具用 `settings.json` 而不是 `settings.yaml`**：真机 0.3/0.4 启动时，`dsh-settings` 的 `importLegacyDocument()` 会把根目录 legacy `settings.yaml` 迁移改名成 `settings.yaml.imported`（`dsh-settings/lib/index.js:347-351`），脚本在 boot 后读到的就不再是原文件。`settings.json` 宿主不迁移，用来覆盖设置文件的复制/校验链路。这条宿主行为同时也是一处产品侧观察，见 §6。

## 3. 覆盖矩阵：场景 → 断言 → 产品入口

断言都真断到行为：HTTP 状态码、返回字段、磁盘副作用（归档目录 / manifest / 找回文件 / 被剪掉的旧目录），没有永远为真的检查。

### A. 存档闭环（默认开关，3 段里的第 1 个 boot）

| # | 场景 | 断言（真实行为） | 产品入口（`index.js`） |
|---|---|---|---|
| A1 | 状态基线 | `status` 200：`archiveEnabled=true`、`coinstalled.rewind=false`、`dir` 以 `storages/dsh-ngplus` 结尾 | `api.status` :1020-1042；`coinstallInfo` :635-648 |
| A2 | 创建存档 | `archiveCreate` 200：id 匹配 `^\d{8}-\d{6}-[a-z0-9]{4}$`、label、sessions=2、settings≥1、skills≥1、files≥4、`pruned=[]`；磁盘落盘 `manifest.json` + `files/` 树 | `createArchive` :473-520；`api.archiveCreate` :1048-1054 |
| A3 | 列表可见 | `archiveList` `enabled=true`，列表含新存档 id | `listArchiveManifests` :460-470；`api.archiveList` :1043-1047 |
| A4 | 明细 | `archiveDetail`：两条会话 bytes 与源文件一致；settings 含 `settings.json`、skills 含 `foo/SKILL.md` | `detailArchive` :541-549；`archiveSessionsOf` :410-423 |
| A5 | 新鲜存档校验全绿 | `archiveVerify` `ok=true`，`missing=[]`、`mismatched=[]` | `verifyArchive` :522-539；`api.archiveVerify` :1055-1057 |
| A6 | 篡改归档内文件 → 必须报错 | 改归档内 `settings/settings.json` 后：`archiveVerify` `ok=false` 且 `mismatched` 命中该路径；`archiveDrill` `ok=false` 且 `mismatched` 命中该路径 | `verifyArchive` :522-539；`drillArchive` :584-611 |
| A7 | 还原原 bytes → 校验恢复全绿 | 覆盖回原 bytes 后 `archiveVerify` `ok=true`、`mismatched=[]` | `verifyArchive` :522-539 |
| A8 | 隔离演练通过 | `archiveDrill` `ok=true`、`verified===files`、sessions=2、`mismatched=[]`；演练解包到临时目录后清理 | `drillArchive` :584-611；`api.archiveDrill` :1066-1070 |
| A9 | 目标已存在 → 拒绝覆盖 | 会话 A 仍在 home 时 `archiveRestoreSession` 返回 400（消息含「已存在」），源文件字节未变 | `restoreArchiveSession` :552-581（目标存在检查 :559） |
| A10 | 单会话找回成功 | 删掉源会话后找回：200、`restored=1`、`bytes` 与源一致、磁盘文件逐字节还原；`session.lock` 不在归档里、找回后磁盘也没有 | `restoreArchiveSession` :552-581；`api.archiveRestoreSession` :1061-1065 |
| A11 | 归档里没有的会话 → 拒绝 | 未知 sessionId 返回 400（消息含「没有这条会话」），未写磁盘 | `restoreArchiveSession` :557 |
| A12 | 删除 + 重复删除拒绝 | `archiveDelete` 200；列表为空；磁盘归档目录移除；再次删除返回 400 | `deleteArchive` :613-617；`api.archiveDelete` :1071-1073 |

### B. 模块开关（第 2 个 boot，预置 `config.json: {archive:false}`）

| # | 场景 | 断言 | 产品入口 |
|---|---|---|---|
| B1 | 关闭状态上报 | `status` `archiveEnabled=false` | `api.status` :1034；`loadConfig` `archive` :673 |
| B2 | 关闭时拒绝创建 | `archiveCreate` 400（消息含「已关闭」） | 开关拦截 :1050 |
| B3 | 关闭时拒绝演练 | `archiveDrill` 400（先过开关拦截，未走到清单读取） | 开关拦截 :1068 |
| B4 | 关闭时拒绝找回 | `archiveRestoreSession` 400 | 开关拦截 :1063 |
| B5 | 打开开关且保键 | `setArchiveEnabled({enabled:true})` 200、`{enabled:true}`；`config.json` `archive=true`，预置的 `gitAutoCommit=false` 未丢 | `setArchiveEnabled` :1074-1079；`patchConfig` :750-758 |
| B6 | 打开后可重建 | 开关打开后 `archiveCreate` 200 并落出新存档 | `createArchive` :473-520 |
| B7 | 非法负载拒绝 | `setArchiveEnabled({})` 缺布尔字段 → 400 | `setArchiveEnabled` :1075；`optionalBoolean` :736-741 |

### C. 保留份数 + 同装检测（第 3 个 boot）

| # | 场景 | 断言 | 产品入口 |
|---|---|---|---|
| C1 | 同装检测 | profile `package.json` 的 `dependencies` 同时列 `@xiaoyuyu6420/dsh-rewind` 与本插件后，`status.coinstalled.rewind=true`、`profile="web"` | `coinstallInfo` :635-648；检测分支 :642-645 |
| C2 | 保留份数剪枝 | `maxArchives=2` 建 A/B/C 三份均成功；第三份 `pruned=[A]`；列表只剩 B/C；最旧 A 的磁盘目录已被剪掉 | `createArchive` 剪枝 :509-513；`maxArchives` 配置 :674 |
| C3 | 状态反映上限 | `status.archives === 2` | `api.status` :1037 |

### 横切：启动日志

三个 boot 的 `boot.log` 均无 `slot entry crashed / failed to compose / client bundles not found / plugin failed` 行，也无 `dsh-ngplus` 报错行（每 boot 2 条，共 6 条）。

## 4. 两端实测数字

环境：macOS，node v22.23.2，pnpm 12.31.0（corepack shim，`PATH="/tmp/pnpm-shim:$PATH"`）。

| 门禁 | 0.3.0-rc.5（桌面 asar） | 0.4.0-rc.2（npm checkout） |
|---|---|---|
| 宿主 CLI | `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh` | `/tmp/dsh040-install/node_modules/.bin/dsh` |
| `node --check index.js && node --check client.js` | OK | OK |
| `test-zip.mjs --strict`（ZIP 对抗单测，离线） | 27/27 | 27/27 |
| `test-host.mjs --strict`（mock 单测，离线） | 59/59 | 59/59 |
| `check-client-static.mjs --strict`（离线） | PASS（FAIL=0 WARN=0） | PASS（FAIL=0 WARN=0） |
| `check-runtime-contract.mjs`（默认 asar / `--checkout`） | 20/20 | 20/20 |
| `e2e-host.mjs`（boot / bundle / 鉴权） | 20/20 | 20/20 |
| `e2e-turn.mjs`（真实两轮 → 检查点 → restore → 分叉映射 → 分支对比 → diff 预览 → 归档治理 → 轮次读数） | 47/47 | 45/45 |
| **`e2e-archive.mjs`（本文，存档闭环 / 开关 / 保留份数 / 同装 / ZIP 导出导入对抗）** | **53/53** | **53/53** |

e2e-archive 单次运行约 8s（host1 `real 8.2s`），未超 90s 预算；临时 home / pack 目录结束即删，无残留。

## 5. 未覆盖 / 诚实边界

| 级别 | 项 | 说明 |
|---|---|---|
| 中 | **检查点落盘上限真机未复验** | `maxCheckpointSessions` / `maxCheckpointBytes` 的剪枝目前只有 mock 证据（`test-host.mjs`「落盘上限」用例）；真机闭环需要真实会话 turn 触发 `pruneCheckpointStores`，本脚本不造轮次。同装检测的真机退让已由 C1 覆盖，但「退让后不记检查点」的磁盘行为仍沿用 mock。 |
| 中 | **同装仿真只注入 dependencies** | C1 为避免宿主去加载一个并未安装的 rewind 客户端 bundle，只把 rewind 写进 `package.json` 的 `dependencies`，没进 `dsh.profile.bundles`。`coinstallInfo` 读 bundles 或 deps 任一命中即判同装（`index.js:642-645`），检测分支被覆盖；真实双 bundle 加载冲突这一半未真机点按。 |
| 低 | **归档内容为脚本预置，不是真实会话产物** | 夹具会话 / 设置 / 技能是脚本直接写进隔离 home 的；真实会话由宿主 persistence 落盘的目录命名、结构差异未在本脚本比对（轮次落盘链路由 `e2e-turn.mjs` 覆盖）。 |
| 低 | 未验证 1–5MB 双 cap、符号链接、文件 mode/mtime 在存档链路的行为 | 沿用既有 P2 边界。 |

## 6. 疑似缺陷（未修，交 review 流处理）

> 本轮约束：只改测试脚本和文档，不动 `index.js` / `client.js`。以下为真机跑测中观察到的疑似产品侧问题，附复现与位置，未做修改。

### D1. 存档的「设置」采集路径与真机活动配置脱节（疑似）

- **现象**：`createArchive` 只采集根目录 `settings.yaml` / `settings.json`（`index.js:477-483`）。但真机 0.3/0.4 启动时，legacy `settings.yaml` 会被 `dsh-settings` 迁移改名 `settings.yaml.imported`（`dsh-settings/lib/index.js:347-351` `importLegacyDocument`），活动配置由 profile/home patch 体系管理（`PROFILE_PATCH_FILENAME = "cordis.patch.yml"`，`dsh-app-boot/lib/index.js:2478`），并不落在这两个 legacy 文件里。
- **真机复现**：隔离 home 根目录放 `settings.yaml` → `dsh web` 启动后该文件变为 `settings.yaml.imported`；此时 `archiveCreate` 的 `settings` 计数为 0（本脚本首跑实测：`settings:0, files:3`）。
- **后果**：真机上「备份设置」大概率采不到当前生效配置，备份出来的设置条目为空；换机/救援时设置无法还原。
- **建议 review 确认**：设置应采集的真实持久化位置（profile/home patch），或在产品文案/文档里明确设置备份仅覆盖 legacy yaml/json。本次 e2e 用 `settings.json` 夹具只覆盖复制/校验/找回链路，未证明归档设置与宿主活动配置等价。

### D2. （暂未发现其它真机复现的产品缺陷）

A 段篡改检测、开关拦截、保留份数剪枝、单会话找回拒覆盖/拒越界在两端真机上行为均与 mock 预期一致，未观察到新的复现缺陷。

## 8. 0.3.0 M1 增补：D 段「导出 / 导入 ZIP」（9 项）

走 `/dsh-ngplus/transfer/export`（GET 二进制）与 `/dsh-ngplus/transfer/import?dryRun=0|1`（POST 二进制），不走 JSON API。

| 项 | 断言 | 产品入口 |
|---|---|---|
| D1 | 导出前建一份存档成功 | `archiveCreate` |
| D2 | GET export 返回 `application/zip` + 附件文件名 `dsh-ngplus-export-<14位时间>.zip` + PK 头 | `/dsh-ngplus/transfer/export` |
| D3 | 系统 `unzip -t` 能完整校验导出包（机器没有 unzip 时只 warn 跳过） | `lib/zip.js buildZip` |
| D4 | 同 home 再导：dryRun `willWrite=0`、`skipped=files`（不覆盖） | `importExportZip` |
| D5 | 删空存储后 dryRun：全部可写，预览不落盘 | 同上 |
| D6 | 确认导入：`imported === willWrite` | 同上 |
| D7 | 导入后 `archiveList` 恢复出原存档 | `archiveList` |
| D8 | 导入后的存档 `archiveVerify` 逐文件通过 | `archiveVerify` |
| D9 | 截断 ZIP 返回 400 且不落盘 | `readZip` → `BadRequestError` |
| D10 | 未登录（不带 cookie）GET export 被鉴权拒绝（401/403） | 宿主 webServer `auth: "required"` |
| D11 | 未登录（不带 cookie）POST import 被鉴权拒绝（401/403） | 同上 |
| D12 | 非 ZIP 垃圾 Body 400 拒绝且不落盘 | `readZip` → `BadRequestError` |
| D13 | 清单 `kind` 不认识 → 400 拒绝且不落盘 | `importExportZip` 清单校验 |
| D14 | 含字符设备条目（external attr 高字 `0o020000`）的包 400 拒绝且不提取 | `readZip` 条目类型校验 |
