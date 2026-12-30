# 0.3.0 · M6 归档治理 v1（枚举 / 取消归档 / 删除 / 回收站 / 搜索）

> 对应 PLAN §11.5 的 M6，照 PLAN §11.2 拍板：删除优先走宿主 `deleteSession`（整组删除、有锁），
> 宿主不可用/不支持时兜底自管删文件；回收站放自有 `storages/dsh-ngplus/recycle`，默认保留 **30 天**、可在 `config.json`
> 设 `recycleDays`，过期自动清理可关（`recycleAutoPurge: false`），也可手动清空。**删除会话不碰它的检查点**。

## 宿主 API（都走 `/dsh-ngplus/api/<method>`，鉴权/校验与既有 API 一致）

| 方法 | 入参 | 回参要点 |
|---|---|---|
| `governanceList` | `{ query? }` | `{ supported, archivedTotal, matched, items[], truncated, query }`；无 `workspaceRegistry` 时 `supported:false` |
| `governanceUnarchive` | `{ sessionId }` | `{ sessionId, archived:false }`；不在归档集 / 非法 id / 无 registry → 400 |
| `governanceDelete` | `{ sessionId, toRecycle?=true }` | `{ sessionId, method:"host"\|"self", deleted[], recycled, recycleId?, hostDeleteError? }` |
| `recycleList` | `{}` | `{ days, autoPurge, items[], purged[] }`；`autoPurge:true` 时顺手清掉过期/坏条目 |
| `recycleRestore` | `{ recycleId }` | `{ sessionId, restored:true, path }`；原位置已有同名文件 → 400 不覆盖 |
| `recyclePurge` | `{}` 或 `{ recycleId }` | `{ removed:n }` |

### 数据来源与口径

- 归档集：宿主 `ctx.get("workspaceRegistry").archivedSessionIds`（宿主只暴露 id 集合，没有“归档列表”接口）。
  非法的 id（`isSafeStorageSegment` 不过）直接过滤，不进列表。
- 每条 `item`：`{ sessionId, exists, createdAt, cwd, origin, hostParent, sizeBytes, edge:{parentId,atSeq,summary,createdAt}|null, children, childrenIds }`。
  `edge` 来自插件自己的 `lineage.json`，所以归档列表自带“摘要 / 来源父会话 / 子分支数”——这是宿主列表给不了的东西。
  `exists` 用 live `ctx.sessions.get(id)` 或 `persistence.stat(id)` 判定（查不到 / stat 抛错都算 `false`，不炸列表）。
- 排序：`createdAt` 倒序，缺失会话排最后再按 id。最多列 200 条（`GOVERNANCE_MAX_ITEMS`），`matched` 始终是过滤后的真实条数。
- 搜索 `query`：对 `sessionId / cwd / origin / hostParent / edge.parentId / edge.summary` 做大小写不敏感子串匹配；`archivedTotal` 是过滤前总数。

### 删除（`governanceDelete`）顺序与守卫

1. **守卫**（任一命中直接 400，什么都不动）：
   - `lineage.json` 里还有以它为父的分叉（`children > 0`）→「还有 N 条分叉挂在它下面，先处理子会话再删」；
   - 会话 live 且 `running === true` →「会话正在运行，先停下再删」；
   - `sessionId` 不是合法段（`../`、`/`、盘符、空等）→ 400。
2. **先写回收站**（`toRecycle !== false`）：在 `recycle/rec-<base36 时间>-<3 字节随机 hex>/` 下写 `meta.json` 与 `artifact.bin`（会话日志文件拷贝；只在 `location.path` 确实位于 `<DSH_HOME>/sessions` 内才收）。
   写回收站失败 → 整个删除中止，不删原文件。`meta` 记 `{schema:1, recycleId, sessionId, deletedAt, expiresAt, header, cwd, edge, artifact:{stored, originalPath, bytes}}`。
3. **删除**：
   - 有 `workspaceRegistry.deleteSession` 就调它（宿主负责停活动、拿写锁、删子代理整组、从注册表/归档集剔除）。成功 → `method:"host"`。
   - 宿主抛 `Unsupported / UnknownSession`（或消息里明确 not supported / unknown session）→ 兜底自管：JSONL 后端杀整条会话目录 `sessions/<工作区>/<会话 id>/`（只在深度 2–3 层且 `isSameOrInside` 内），非 JSONL 只删 `location.path`；然后尽力 `registry.unarchiveSession(id)` 摘掉归档集残留。→ `method:"self"`，响应里带 `hostDeleteError` 说明原因。
   - 其它宿主错误（例如 **active write handle**——0.4 上会话还有活动写句柄）不绕过宿主硬删，清理刚写的回收站条目后 400 原样说明。
4. 删完**不碰检查点目录**（`storages/dsh-ngplus/<sessionId>/` 保留）也不删 `lineage.json` 的边：图谱里这条支线还在，节点标 `exists:false`（「会话已不在」）。

### 回收站（`recycle/`）

- 目录名严格 `rec-<base36>-<hex6+>`；`recycleList` 只认这种目录，`not-an-entry` 之类不碰。坏 `meta.json` 在 `autoPurge:true` 时清掉。
- 过期判定用 `meta.expiresAt`（缺失时用 `deletedAt + days`）；`recycleDays` 默认 30，配置非正整数回退默认（`pickConfigNumber(..., true)`）；`recycleAutoPurge` 默认 true。
- `recycleRestore`：校验 `recycleId` → 读 `meta` → `artifact.originalPath` 必须仍在 `<DSH_HOME>/sessions` 内 → 原位置存在就 400 **不覆盖** → 拷回 → 删条目。
  注意：还原只是把会话日志文件放回原位，宿主会在下次扫描时重新发现它（不再属于归档集）。
- `recyclePurge`：给 `recycleId` 清一条，不给清全部有效条目（坏目录不计数不删）。

## 客户端

设置 → 插件 → 二周目 → 存档面板下方新增「归档会话」区块（`GovernanceSection`，在 `ArchivePanel` 内）：
- 顶部：标题 + 归档总数 + 刷新；搜索框 260ms 防抖调 `governanceList({query})`。
- 行：标签（`edge.summary`，无摘要显示「未命名」）、`#id 前 8 位 · 创建时间 · 父会话 #id · 下面挂着 N 条分叉 · 会话已不在`；
  按钮「取消归档」（成功后尽力 `uiWorkspace.openSession` 直接打开）、「删除」→ 二次确认「确认删除 / 取消」；有子分支的行按钮显示「有子分支」。
- 回收站区：标题 + 条数 + 「清空回收站」（二次确认）；每行：标签、`#id · 删除时间 · 到期时间 · 没有保存会话文件`；按钮「还原」「彻底清除」（二次确认）。
- 宿主不支持（`supported:false`）给一句说明；加载/失败（带消息）/空/无匹配各有文案；结果行 `role="status"`。
- 新增 38 个文案键（ZH/EN 内嵌与 `locale/zh.json`、`locale/en.json` 四处一致），文案平实、无感叹号堆叠。
- 样式复用 `--ngp-*` 变量与 `.ngp-tbtn` / `.ngp-arc-muted` / `.ngp-input`，浅深色自动适配。

## 测试

- `test-host --strict` 46 → **49**（+3）：
  1. `governanceList`：排序/过滤非法 id/摘要与父会话/子分支计数/搜索三种/缺失会话 `exists:false`/无 registry `supported:false`；`governanceUnarchive` 成功与三种 400。
  2. `governanceDelete` + 回收站：宿主 `deleteSession` 优先（`method:"host"`）、先落回收站、30 天到期、`recycleRestore` 逐字节还原、重复还原 400、子分支拒绝且不留条目、运行中拒绝、非法 id 400。
  3. 兜底与回收站：无 registry 时 `method:"self"` 删文件；还原不覆盖已有文件；会话文件在 `sessions` 外拒绝自管删除且不留回收站条目；过期自动清理（含不误删非条目目录）；`recycleAutoPurge:false` + `recycleDays:7` 保留过期条目、手动单条/全量与非法 id。
- `e2e-turn` 33 → 39（0.3.0-rc.5）/ 37（0.4.0-rc.2）：G 段 6 项真机——
  G1 归档后 `governanceList` 列出（摘要/父会话）；G2 搜索命中；G3 `governanceUnarchive` 后归档集移除；
  G4 `governanceDelete`；G5 删后图谱节点保留、归档列表不含、父会话检查点不误清；G6 `recycleRestore` 逐字节还原回收站清空。
  **0.4 差异**：0.4 对刚 fork、仍被活动写句柄占用的会话，`deleteSession` 会拒绝（`already owned by an active write handle`），
  插件按设计不绕过宿主 → G4 走“拒绝分支断言”，G4–G6 删除链路在 0.4 跳过（`test-host` 与 0.3 真机覆盖完整链路）。
- `check-client-static --strict` PASS（新组件在 5 种快照/缺 t 场景不抛）；`check-runtime-contract` 20/20；`e2e-host` 20/20；`e2e-archive` 53/53；两端一致。

## 已知边界（记在案，不在 v1 修）

- 宿主仍持有活动写句柄的会话删不掉（0.4 明确 400）；要等会话关闭/宿主重启后再删。
- 删掉会话后它的检查点是孤儿（按拍板保留，不误清），没有 UI 展示，留给后续“检查点清理”按需评估。
- 宿主不支持删除能力（`persistence.capabilities().delete === false`）时仅能自管删 JSONL 目录或单文件；SQLite 等其它后端不兜底。
- 回收站还原不校验文件内容/修订号，原样拷贝；宿主重新发现是异步的，UI 不自动打开还原后的会话。
- 归档清单来自宿主只读快照 `archivedSessionIds`，多窗口并发归档/取消归档时刷新一次即可对齐。
