# M4：分叉映射落盘（lineage.json）

日期：2026-12-30 · 状态：已落地（main，随 0.3.0 发布）

## 为什么自建

宿主不为普通 fork 会话持久化父子关系：fork 出的子会话头只有 meta + `isSeeded`，`parentSession` 只给 `origin:"subagent"`；实测本机 `~/.dsh/sessions` 里 4 个分叉子会话全无 `parentSession`，18 个带的全是子代理。回退流程本身已掌握 `sessionId / atSeq / childId`，所以由二周目客户端在 fork 成功后记一条边到自己的存储。

## 数据

`storages/dsh-ngplus/lineage.json`：

```json
{ "schema": 1, "edges": [
  { "child": "<new session id>", "parent": "<source session id>", "atSeq": 12, "summary": "原问题前 80 字", "createdAt": 1767000000000 }
] }
```

- `atSeq` 为 `null` 表示「新会话」（无边界重开，`boundarySeq === null`）。
- `summary` 折叠空白、截 80 字（不存原文全文）；`createdAt` 为毫秒时间戳，同一 child 覆盖时保留首次值。
- 上限 `maxLineageEdges`（`config.json`，默认 2000），超出丢最旧。
- 与 M1 导出/导入共用 schema：导入已有 `lineage.json` 时按 `child` 去重合并。

## 宿主 API

| 方法 | 入参 | 返回 | 说明 |
|---|---|---|---|
| `lineageRecord` | `{ childSessionId, parentSessionId, atSeq?, summary? }` | `{ edge, edges, pruned, replaced }` | 校验 ID 段安全、child≠parent、`atSeq` 非负整数；从新 parent 向上走，走回 child 则 400「分叉关系会形成环」；同 child 幂等覆盖；串行链（`lineageChain`）保证并发不丢边；`writeAtomic` 写盘 |
| `lineageTree` | `{ sessionId }` | `{ sessionId, root, nodes, edges }` | 取所在连通块（祖先链 + 后代 BFS）；节点 `{ id, parentId, atSeq, summary, createdAt, exists, cwd, isCurrent }`；`exists/cwd` 来自 live session 或 `sessionPersistence.stat`，都没有时 `exists: null`，查不到为 `false`；排序按深度再按 id；环形脏数据不会死循环 |

容错：`lineage.json` 损坏/缺字段/含坏条目时 `parseLineage` 当作空或跳过坏条目（不 500）；下一次 `lineageRecord` 会用合法内容重写。

## 客户端

`cutBefore(ctx, sessionId, boundarySeqOrNull, restoreFiles, draftText, summaryText)` 在分叉且归档成功后，尽力而为调用 `lineageRecord`（`summaryText` 传原问题文本，不带 `await`，失败静默）。调用点：回退/编辑重问 `doRollback` 与「重新生成」`onRegenerate`。不改宿主会话头，不依赖 `uiWorkspace` 内部结构。

## 验证

- `scripts/test-host.mjs` 3 条新用例：幂等/校验/环/并发不丢边/tree 连通块与存活；`maxLineageEdges=3` 剪枝；坏文件容错 + 导出导入合并。
- `scripts/e2e-turn.mjs` E 段 8 项真机：`session/fork`（真实宿主 RPC）→ `lineageRecord` → 磁盘 `lineage.json` → `lineageTree`（子视角/父视角，`exists=true`）→ 幂等覆盖 → 反向成环 400。两端 30/30。
- 其余门禁：host 单测 35/35、client 静态 PASS、契约 19/19、e2e-host 20/20、e2e-archive 48/48（两端一致）。

> 注：以上为对应里程碑验收时的数字；0.3.0 发布时基线：test-zip 27/27、test-host 54/54、契约 20/20、e2e-host 20/20、e2e-turn 44/44（0.3.0-rc.5）/42/42（0.4.0-rc.2）、e2e-archive 53/53。
