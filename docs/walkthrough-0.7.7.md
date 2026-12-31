# 0.7.7 真机走查：短会话 ID 去前缀修复

环境同前（隔离 DSH_HOME + 0.4.0-rc.2 宿主 56101 + 无头 Chrome CDP，插件源码覆盖为 0.7.7）。

- 收藏的消息：此前显示 `#session- · 第 2 轮`，修复后显示 `#e6d7ee31 · 第 2 轮`、`#717497bf · 第 2 轮`（截图 `walkthrough-0.7.7/80-fav-shortid-077.png`）。
- 二周目图谱节点：`商品总价演示 | #717497bf | 当前`、`无用量分支 | #b4cf22d8 · 切在第 18 条`、`方案 B | #e6d7ee31 · 切在第 18 条`（截图 `81-lineage-shortid-077.png`）。
- 对比报告短 id 与文件名在 0.7.5 已用同口径（`#717497bf` / `#e6d7ee31`、`ngplus-compare-717497bf-e6d7ee31.md`），0.7.7 统一到 `shortSid` 后 smoke-compare-report 43/43 保持通过。

结论：真机收藏行与图谱节点不再撞成 `#session-`；归档/治理/回收站行与对比页标签由 smoke-short-id 29 例覆盖，未在真机逐一走查（隔离环境归档/回收站为空）。
