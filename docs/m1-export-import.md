# M1：二周目数据导出 / 导入（ZIP）

日期：2026-12-30 · 状态：已落地（main，随 0.3.0 发布）· 对应 PLAN §11.2 #4「NG+ 备份只收自有数据」

## 收什么

只收 `storages/dsh-ngplus/` 下二周目自己的东西：

- `config.json`、`lineage.json`（若存在）
- `archives/<id>/**`（全部存档）
- `<sessionId>/**`（全部检查点目录）

不含宿主会话日志、`~/.dsh` 的其它目录、`exports/` 自身；符号链接与 `*.tmp` 跳过。

## 包格式

- ZIP（写侧 STORE，`lib/zip.js`，零依赖），条目名即存储内相对路径，按名排序，确定性输出。
- 顶层 `ngplus-export.json`：`{ schema: 1, kind: "ngplus-export", plugin, createdAt, entries: [{ path, size, sha256 }] }`，覆盖其它所有条目。
- 写侧上限 256 MiB（超限给出 400 与清理提示），条目数 4096，读侧另有单条 256 MiB / 总量 320 MiB / 压缩比 200 四重封顶。

## 路由

| 路由 | 说明 |
|---|---|
| `GET /dsh-ngplus/transfer/export` | 200 + `application/zip` + `Content-Disposition: attachment; filename="dsh-ngplus-export-YYYYMMDDHHmmss.zip"`；`archive=false` 时 400 |
| `POST /dsh-ngplus/transfer/import?dryRun=1` | 只校验并返回预览 `{ files, bytes, willWrite, skipped, skippedPaths, archives, sessions, lineageNewEdges }`，不落盘 |
| `POST /dsh-ngplus/transfer/import?dryRun=0` | 校验后写入，返回同上 + `imported` |

两条路由都走 `auth: "required"` + peer 检查；不做 JSON 包装（请求/响应是二进制），错误仍是 JSON `{ ok:false, error:{ code, message } }`（400 坏包 / 413 超限 / 405 方法 / 503 无 peer）。导入串行执行（`transferChain`）。

## 导入语义（不覆盖恢复）

1. 先整包校验：ZIP 结构、CRC32、条目名安全、只允许上面三类路径；清单存在且 schema/kind 匹配；清单里每个文件都在包里且 size/sha256 一致；包里不能有清单外文件。任一不符 → 400，什么都不写。
2. 逐文件看目标：已存在 → 跳过（含 `config.json`，不会覆盖本机配置）。
3. 唯一例外 `lineage.json`：已存在时按 `child` 去重合并，现有边保留、只补新边。
4. 写入用 `writeAtomic`；中途出错回滚本次已写文件（`created` 逆序删除）。

## 已知边界

- 导出在内存里构包（上限 256 MiB），换机迁移够用，超大检查点需先清理。
- 导入不校验「已有文件内容是否相同」，只按存在跳过；若本机与包内同名但内容不同，以本机为准（符合不覆盖语义）。
- 失败回滚会留下空目录（无文件残留）。
- 不支持 ZIP64 / 加密 ZIP（明确报错）。

## 客户端

设置 → 插件 → 二周目 → 存档面板：新增「导出 ZIP」「导入 ZIP」两个按钮与一行说明；导入选择文件后先 dryRun 预览（文件数 / 会话 / 存档 / 大小 / 将写入 / 跳过），确认后才写入并刷新存档列表。文案见 `client.js` 内嵌 ZH/EN 与 `locale/*.json`。

## 验证

- `scripts/test-zip.mjs`：27 条 ZIP 对抗单测（穿越矩阵 / 设备条目 / 数据描述符 / ZIP64 extra / 本地中央不一致 / CRC 篡改 / 炸弹封顶等），27/27。
- `scripts/test-host.mjs`：往返 + 跳过不覆盖、篡改/截断/越界路径/清单外整包拒绝、模块关闭 400 / 405 / 503，外加加固轮 8 条（413、导出竞态、启动清 tmp、盘符段、配置数值、并发导出、清单校验、设备条目），40/40。
- `scripts/e2e-archive.mjs` D 段 14 项（含系统 `unzip -t` 校验、未登录鉴权拒绝、垃圾包 / 坏清单 / 设备条目对抗），两端 53/53。
- 其余门禁：client 静态 PASS、契约 19/19、e2e-host 20/20、e2e-turn 22/22（M1 验收时；合入 M4/M5/M8 与加固后当前基线为 host 46/46、契约 20/20、e2e-turn 33/33、e2e-archive 53/53）。
- 加固轮明细与未修项见 `docs/HARDENING-0.2.1-m1.md`。
