# 0.8.1 真机走查：提示词使用统计与排序

环境同前（隔离 DSH_HOME + 0.4.0-rc.2 宿主 56101 + 无头 Chrome CDP，插件源码覆盖为 0.8.1）。

1. 常用提示词视图顶部出现「默认 / 最近使用 / 最常用」三个排序 chips（带 `data-dsh-ngplus-phrase-sort`），标签 chips 与默认列表顺序不受影响（截图 `walkthrough-0.8.1/97-phrase-sort-default-081.png`）。
2. 通过点击片段填入输入框使用「单元测试」2 次、「周报模板」4 次后打开列表：默认顺序仍为 [总价核对, 单元测试, 新片段, 周报模板]；切到「最近使用」与「最常用」均为 [周报模板, 单元测试, 总价核对, 新片段]（截图 `98-phrase-sort-recent-081.png`、`99-phrase-sort-most-081.png`）。
3. localStorage `dsh-ngplus.phraseStats.v1` 实测：`单元测试\0补一组边界单元测试: {count:2,lastUsedAt:…}`、`周报模板\0按本周提交整理周报…: {count:4,lastUsedAt:…}`；`phrases.v1` 结构未变。
4. 未使用过的片段在两种排序下保持原相对顺序；导出 JSON 形状不变、搜索/标签过滤与排序组合由 smoke 30 例覆盖。最近使用与最常用在本次数据中恰好同序（周报模板同时最新且最多），未构造二者次序相反的 UI 数据（smoke 覆盖）。

结论：排序 chips、使用计数写入、列表排序与存储结构在真实宿主渲染正常。
