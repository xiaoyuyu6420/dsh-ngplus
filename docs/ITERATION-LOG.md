# 迭代日志（2027-01-01 长跑）

每行一次迭代：版本 / tag / commit / 门禁实测 / review 结论 / 遗留。完整发版说明见 [RELEASE.md](RELEASE.md)。

| 版本 | tag | commit | 门禁实测 | review 结论 | 遗留 |
|---|---|---|---|---|---|
| 0.6.1 | v0.6.1 | `f14cd46` | ZIP 27/27、host 70/70、doctor 14/14、client 静态 PASS、契约 20/20 ×3、e2e-host 21/21 ×3、e2e-turn 48/48（0.3）/46/46（0.4、0.4.1）、e2e-archive 53/53 ×3；Release 2,053,210 B HTTP 200；CI 12 job 全绿（含 Windows 真宿主） | 合入 dot/safety-ui 9 提交（ff，无冲突）；修两处调度备份测试竞态；README/EN 门禁数字校正为实测 | npm 缺 NPM_TOKEN；DOT 验收文档保留历史表述 |
| 0.6.2 | v0.6.2 | `c4dd0e9`（资产记录 `554ee63`） | ZIP 27/27、host 70/70、doctor 14/14、client 静态 PASS、契约 20/20 ×3、e2e-host 21/21 ×3、e2e-turn 48/48（0.3）/46/46（0.4、0.4.1）、e2e-archive 53/53 ×3；Release 2,054,377 B HTTP 200 | 仅客户端新增对比页读数；静态门禁 PASS，无宿主变化 | 当轮未做真机界面走查（下一批补） |
| 0.6.3 | v0.6.3 | `6471297` | 轻量门禁：ZIP 27/27、host 70/70、doctor 14/14、client 静态 PASS、0.3.0-rc.5 契约 20/20；真机 RC2 + CDP 走查四场景留证；Release 2,054,800 B HTTP 200 | 走查确认盲选/揭晓/失败退化正常；发现部分未上报时汇总口径误导并修复（compareUsagePartial 四处同步） | 0.3.0-rc.5 桌面旧版未渲染头部图谱入口（旧宿主 UI 限制）；对比汇总统计整条分支非仅分叉后（文档已注明） |
| 0.6.4 | v0.6.4 | `7968c02` | 轻量门禁：ZIP 27/27、host 76/76、doctor 14/14、client 静态 PASS（含新文案四处同步守护）、0.3.0-rc.5 契约 20/20；Release 2,059,311 B HTTP 200 | 并行两线：A 收藏搜索 + 片段导入导出（11 键四处同步，静态+解析冒烟）；B archiveVerify 宿主 API（6 新用例，独立 worktree 合入无冲突）；审查确认过滤/去重/上限与原因码口径 | 0.6.4 客户端新交互未真机走查（0.7.0 一并）；favorites 无独立标题字段，搜索按摘要+sessionId |
| 0.7.0 | v0.7.0 | `6ce6b15` | 全量三宿主：ZIP 27/27、host 76/76、doctor 14/14、client 静态 PASS、契约 20/20 ×3、e2e-host 21/21 ×3、e2e-turn 48/48（0.3）/46/46（0.4、0.4.1）、e2e-archive 53/53 ×3；Release 2,060,296 B HTTP 200 | 存档面板「全部校验」+ 失败原因码/路径 + truncated 提示（4 键四处同步）；真机 RC2 走查 0.6.4 快捷菜单（导出/导入/去重/搜索/空态）全部通过；archiveVerify 接口实测篡改→size-mismatch→还原 | 存档面板按钮未真机点击（在插件配置页内，自动化未进入）；原因码只显示原文未翻译 |
| 0.7.1 | v0.7.1 | 96a0b95 | ZIP 27/27、host 77/77、doctor 14/14、client 静态 PASS、0.3 契约 20/20；Release 资产 2,061,922 B HTTP 200 | 通过：会话导出独立于对比截断，空会话/非法 id 有边界用例，错误不回写存储 | 未做真机点击下载走查（留待下次里程碑走查）；不含工具调用/思考过程 |
| 0.7.2 | v0.7.2 | 854b7db | 轻量：ZIP 27/27、host 77/77、doctor 14/14、静态 PASS、compare smoke 17/17；全量三宿主：契约 20/20×3、e2e-host 21/21×3、e2e-turn 48/48 & 46/46×2、e2e-archive 53/53×3；Release 资产 2,063,022 B HTTP 200 | 通过：状态机序号丢弃迟到响应；文案四处同步；但未在真机 UI 触发单侧失败场景（由 17 例 smoke 覆盖） | 真机对比页 partial-failed 无截图；错误长文本换行未走查 |
| 0.7.3 | v0.7.3 | 5a74430 | ZIP 27/27、host 77/77、doctor 14/14、静态 PASS、prompt-tags smoke 26/26、compare smoke 17/17、0.3 契约 20/20；真机走查 docs/walkthrough-0.7.3.md；Release 资产 2,065,309 B HTTP 200 | 通过：旧数据无 tags 不迁移不丢；标签清洗与去重实测；取舍为单条表单替代整批编辑，smoke 覆盖导入导出兼容 | 未真机走查编辑表单与带 tags 导入导出（smoke 覆盖）；未跑三宿主全量（0.7.2 刚跑） |
| 0.7.4 | v0.7.4 | 572c8a8 | ZIP 27/27、host 77/77、doctor 14/14、静态 PASS、favorites smoke 35/35、prompt-tags 26/26、compare 17/17、0.3 契约 20/20；真机走查 docs/walkthrough-0.7.4.md；Release 资产 2,067,153 B HTTP 200 | 通过：导入去重/截断/计数与容量提示真机实测；导出不含内部 id/at；失败不写存储 | 未真机走查 {favorites} 包装与纯文本行导入、100 上限满丢弃（smoke 覆盖）；未跑三宿主全量 |
| 0.7.5 | v0.7.5 | a7aa70b | ZIP 27/27、host 77/77、doctor 14/14、静态 PASS、compare-report smoke 43/43（含 2 条走查回归）、compare-failure 17/17、0.3 契约 20/20；真机走查 docs/walkthrough-0.7.5.md；Release 资产 2,072,234 B HTTP 200 | 通过（发布前修）：走查发现短 id 取前 8 位撞成 #session-，已去 session-/demo- 前缀并复验下载名；盲选未揭晓禁用、报告与下载逐字一致 | 真机未复现 partial-failed 导出（smoke 覆盖）；37 个新文案键较多，后续可收敛 |
| 0.7.6 | v0.7.6 | 010dbf6 | ZIP 27/27、host 77/77、doctor 14/14、静态 PASS、quick-actions smoke 35/35、compare-report 43/43、favorites 35/35、0.3 契约 20/20；真机走查 docs/walkthrough-0.7.6.md；Release 资产 2,073,665 B HTTP 200 | 通过：导出不含内部 label；纯文本行半角/全角等号、去重计数真机实测；纯字符串 JSON 数组按无效不写入 | 未真机走查 {actions} 包装、40/4000 截断与 20 满丢弃（smoke 覆盖）；未跑三宿主全量 |
| 0.7.7 | v0.7.7 | pending | pending | pending | pending |
