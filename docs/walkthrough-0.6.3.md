# 0.6.3 · 对比页读数真机走查

环境：macOS arm64，DSH 0.4.0-rc.2（npm CLI，隔离 DSH_HOME / HOME）；插件由当前源码 `pnpm pack` 安装，本地假模型 SSE 返回真实两轮与分叉（不走任何真实账号或用户数据）；无头 Chrome 通过 CDP 驱动真实界面。

准备：主会话 2 轮（每轮 input 10 / output 5，第 2 轮改 1 个文件）；在第一个检查点 fork 出「方案 B」（发不同问题）和「无用量分支」（假模型对第 2 轮不返回 usage）。

## 结果

| 场景 | 实测 | 证据 |
|---|---|---|
| 盲选（两条都有用量） | `data-dsh-ngplus-compare="blind"`；列头只写「分支 A / 分支 B」，汇总 `2 轮 · 入 20 · 出 10 · 耗时 146 ms · 改动 1` / `…169 ms…改动 0`，逐轮 `耗时 21 ms · 入 10 / 出 5 · 改动 1`；面板文字不含会话标题或 id | ![](walkthrough-0.6.3/02-compare-usage-blind.png) |
| 揭晓 | 列头变为 `商品总价演示 · #demo-717` 与 `方案 B · #session-`，读数保留；出现「采用这条作主线」 | ![](walkthrough-0.6.3/03-compare-usage-revealed.png) |
| 无 token 上报（修复前） | 逐轮写「token 未上报」，但列头汇总写成 `2 轮 · 入 10 · 出 5`，把 1 轮的上报当成整条分支总量——**走查发现的问题** | ![](walkthrough-0.6.3/04-compare-nousage.png) |
| 无 token 上报（修复后） | 列头写 `2 轮（1 轮 token 未上报） · 入 10 · 出 5 · 耗时 156 ms · 改动 0`，逐轮仍写「token 未上报」 | ![](walkthrough-0.6.3/06-compare-partial-fixed.png) |
| timeline 接口失败 | 屏蔽 `/dsh-ngplus/api/timeline` 后重新对比：对话两侧照常显示，无读数行、无报错条；盲选状态正常 | ![](walkthrough-0.6.3/05-compare-timeline-degraded.png) |

## 修复

`readOf` 统计有上报的轮数 `reported` 与 `missing = total - reported`；汇总在 `missing > 0` 时改用新文案 `compareUsagePartial`（中文 `{turns} 轮（{missing} 轮 token 未上报） · 入 {input} · 出 {output} · 耗时 {dur} · 改动 {files}`，英文对应），全部无上报仍走 `compareUsageNoTokens`。新增 1 个文案键四处同步。

## 备注

- 在 DSH 0.3.0-rc.5 桌面上，头部 `conversation.session.header.actions` 槽在该版本 UI 里未渲染「二周目图谱」入口（快捷菜单正常）；对比页走查因此使用 0.4.0-rc.2 宿主，与另一 agent 的 0.6.1 验收一致。API 与 e2e 在 0.3.0-rc.5 上照常通过。
- 清单外发现（未修）：对比汇总的 token/耗时/改动统计整条分支（含分叉前相同的轮次），不是只算分叉之后；文档已写明口径为「整条分支」，避免误读。
