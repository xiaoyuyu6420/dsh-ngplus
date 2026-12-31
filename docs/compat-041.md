# 契约复核：DSH 0.4.0-rc.2 → 0.4.1-alpha.1（插件 0.3.0 → 0.3.1）

日期：2026-12-31。目标：确认 0.3.0 代码在 DSH 0.4.1-alpha.1（npm `@deepseek-ai/dsh@0.4.1-alpha.1`）上是否仍然成立，并把实测过的版本线写进 `engines.dsh`。

## 结论

**插件代码零改动即可通过契约检查**：`check-runtime-contract.mjs --strict --checkout /tmp/dsh041-install` **PASS=20 FAIL=0 SKIP=0**（H1–H7 宿主服务契约、C1–C13 客户端槽位/主题/模块契约全部与 0.4.0-rc.2 一致）。

0.3.1 因此只做一件事：`engines.dsh` 从
`>=0.3.0-rc.1 <0.4.0 || >=0.4.0-rc.1 <0.4.1-0`
放宽为
`>=0.3.0-rc.1 <0.4.0 || >=0.4.0-rc.1 <0.4.1-0 || >=0.4.1-alpha.1 <0.4.2-0`
（只声明实测过的 0.4.1-alpha 线；更后面的 alpha 版本出来仍要先跑契约再说）。

## 实测记录（0.4.1-alpha.1）

环境：`npm install @deepseek-ai/dsh@0.4.1-alpha.1` 于 `/tmp/dsh041-install`（673 包）；`pnpm` 经 corepack shim 提供。

| 门禁 | 结果 |
|---|---|
| `check-runtime-contract --strict --checkout /tmp/dsh041-install` | 20/20 |
| `e2e-turn.mjs` 前的 0.3.0 代码实测 | 0.4.1-alpha.1 上 44→同口径 42/42（G 段删除链路 2 项按 0.4 写句柄设计跳过；0.3.1 复跑仍 42/42） |
| `e2e-host.mjs` | 20/20 |

| `e2e-archive.mjs` | 53/53 |

## 与本插件相关的可见变化

未发现 0.4.0-rc.2 → 0.4.1-alpha.1 之间影响本插件的契约面变化：会话事件分页 RPC 仍是 `session/events`（e2e 已按 0.4 路径回退）、`conversation.chat.assistant-actions` / `conversation.input.left` / `conversation.session.header.actions` 槽、`plugins.bundle.config` 槽、`uiWorkspace.archiveSession/openSession`、`sessionPersistence.open/stat`、`webserver` prefix 路由与默认 `auth:"required"` 均保持不变。

## 未覆盖

- 0.4.1 后续 alpha / rc / 正式版未测；等宿主再发版时先跑 `check-runtime-contract`（见 `docs/runtime-contract.md`）。
- 桌面 Electron 壳的新版本未到手（本机桌面仍是 0.3.0-rc.5）；以上用 npm CLI 的 `dsh web` 验证，与桌面共用同一 host/client 组合层。
