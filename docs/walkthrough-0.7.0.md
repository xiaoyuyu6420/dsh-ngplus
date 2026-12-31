# 0.7.0 · 真机走查（快捷菜单 0.6.4 + 存档校验 0.7.0）

环境：macOS arm64，DSH 0.4.0-rc.2（隔离 DSH_HOME / HOME，本地假模型，不碰真实账号/数据），无头 Chrome + CDP 驱动；插件由当前源码覆盖安装。

## 快捷菜单（0.6.4）

预置：localStorage 写入 2 条片段（`总价核对`、`单元测试`）与 2 条跨会话收藏（主会话第 2 轮、方案 B 第 2 轮）。

| 场景 | 实测 | 截图 |
|---|---|---|
| 根菜单 | 继续 / 常用提示词 / 自定义快捷动作 / 输入历史 / 收藏的消息 / 休息提醒 | ![](walkthrough-0.7.0/10-quick-root.png) |
| 常用提示词 | 列出「标题 + 摘要」，底部有「编辑 / 导出片段 / 导入片段」 | ![](walkthrough-0.7.0/11-phrases.png) |
| 导出片段 | 只读 textarea 展示 2 条 JSON（title/text），有「复制」「取消」 | ![](walkthrough-0.7.0/12-phrases-export.png) |
| 导入片段 | 粘贴 2 条 JSON（1 条新片段 + 1 条已存在）：提示「已导入 1 条；跳过重复 1 条，超出上限丢弃 0 条。」；localStorage 变为 3 条，新片段出现在列表 | ![](walkthrough-0.7.0/13-phrases-imported.png) |
| 收藏搜索 | 输入 `38` 只剩主会话那条；输入不存在的词显示「没有匹配的收藏。」；清空恢复两条 | ![](walkthrough-0.7.0/14-fav-search-38.png) ![](walkthrough-0.7.0/15-fav-search-none.png) |

## 存档校验（0.7.0 宿主接口 + 0.6.4 已合并实现）

在同一个隔离宿主上用 API 实测（`archiveCreate` → `archiveVerify`）：

- 新建存档 `20270101-062830-9a12`（8 个文件）后「全部校验」：`ok=true`，`archives.length=1`，该存档 `files=8`。
- 给存档里一个文件追加 5 字节（`size-mismatch`）：单份校验 `ok=false`，`issues=[{path: sessions/.../session.v4.jsonl.zstd, reason: "size-mismatch"}]`，旧字段 `missing=[]`、`mismatched=[该文件]`；「全部校验」顶层 `ok=false`、坏档列表命中它。
- 还原文件后再次校验 `ok=true`。

证据 JSON：`/tmp/walk-063/archive-verify-evidence.json`（临时目录，不入库）。

## 未覆盖 / 说明

- 存档面板在 DSH 的「插件配置」页内，本轮自动化没有成功点进该页，因此「全部校验」按钮与失败原因行只经过静态门禁和宿主接口实测，**没有真实点击截图**；按钮调用的接口与字段已在上面实测一致。
- 清单外观察：收藏页顶部同时显示「暂无收藏」（按当前会话的星标为空），与本会话无关，是既有文案，不在本轮范围。

## 补录（2027-01-01 07:0x）：存档面板「全部校验」真机点击

此前 0.7.0 走查未能点入插件配置页；本次从侧栏「插件 → @xiaoyuyu6420/dsh-ngplus → 设置/存档」进入（截图 `walkthrough-0.7.0/50-plugins-page.png`、`51-plugin-detail.png`），面板含既有 1 份存档 `walk-verify`（6 会话 · 8 文件 · 100.3 KB）与「立即备份 / 全部校验 / 刷新 / 导出 ZIP / 导入 ZIP」。点击「全部校验」后约 1.5 秒顶部出现「1 份存档全部完好」，该行徽标为「校验通过」（截图 `52-archive-verify-all.png`）。0.7.0 开项关闭：全部校验按钮与结果提示在真实宿主界面渲染正常。注：安装页显示的版本号 v0.6.2 来自隔离环境最初安装的 package.json 元数据（走查时以源码覆盖 client/index/lib/locale，未覆盖 package.json），非产品缺陷。
