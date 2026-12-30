# 二周目 NG+

DSH（DeepSeek Harness）的时光机插件。名字取自游戏里的「二周目」：回退不是改写这一轮，而是新开一轮——原来的会话完整保留在归档里，随时可以跳回去继续走旧存档。

当前版本 0.2.1 有两个模块：**会话回退 + 文件还原 + 快捷菜单**（引擎来自 [dsh-rewind](https://github.com/xiaoyuyu6420/dsh-rewind) 0.3.9），以及**存档**（会话 / 设置 / 技能的本地备份，可校验、可演练、可按条找回会话）。路线图和边界见 [docs/PLAN.md](docs/PLAN.md)。

0.2.1 是 0.2.0 的补丁版：修复存档「设置」采集漏掉真机 profile 配置、畸形清单条目导致接口 500、原子写残留 `.tmp`；补齐存档的真机 e2e；客户端界面换了一套更统一的样式与图标；打包清单补上市场素材。

[English](README.en.md)

## 它现在能做什么

每条助手回答的操作行里多一个「回退到此」。点它之后：

1. 在这条提问之前分叉出一个新会话，原会话移入归档，历史一个字不改。
2. 可选：把这一轮之后改动的工作区文件还原回去。每轮结束存一份内容寻址检查点（认 `.gitignore`），工作区不是 git 仓库也能用。确认条先告诉你「将还原 N 个文件，删除 M 个」，你确认了才动手。
3. 新会话的输入框里回填原来的问题，改两个字就能重发。

![回退确认](assets/screenshots/rollback-confirm.png)

输入框旁还有一个「快捷 ▾」菜单：常用提示词、输入历史、一键继续、收藏、复制本轮为 Markdown、休息提醒。

| 回退前先看会动几个文件 | 改完问题再发 |
|---|---|
| ![](assets/screenshots/rollback-confirm.png) | ![](assets/screenshots/edit-box.png) |
| 回退后：新会话接上历史，原问题回到输入框 | 输入框旁的「快捷 ▾」菜单 |
| ![](assets/screenshots/after-rollback.png) | ![](assets/screenshots/quick-menu.png) |

可选的 git 自动提交：每轮开始前 commit 一次，只在会话工作区就是仓库根目录、且不在 merge/rebase 中时执行。默认开，配置在 `~/.dsh/storages/dsh-ngplus/config.json`。

## 存档（0.2.0 新增）

设置 → 插件 → 二周目，详情页里有一块「存档」面板：

- **立即备份**：把会话（`$DSH_HOME/sessions/**`）、设置（legacy `settings.yaml` / `settings.json`，以及真机活动配置 `profiles/<名>/cordis.patch.yml`、`profiles/<名>/package.json`）、技能（`$DSH_HOME/skills/**`）复制进 `~/.dsh/storages/dsh-ngplus/archives/<编号>/`，每个文件记一份 SHA-256 清单。`session.lock`、符号链接、凭据类文件（`.credentials*`）、`node_modules` 与配置备份档不收录。
- **校验**：逐文件重算哈希，报「缺失 N 个 / 内容不一致 M 个」。
- **演练**：把整份存档解到临时目录、逐份复核后清理，验证「真的能恢复」。
- **会话**：列出这份存档里的会话，点「找回」把其中**一条**补回 `$DSH_HOME/sessions/`。目标已存在就拒绝，不覆盖；归档文件写入前先验哈希。
- **删除**：二次确认后删除整份存档。
- **模块开关**：关掉后不写新存档（`archiveCreate` / `archiveDrill` / `archiveRestoreSession` 都拒绝），已有的存档仍可查看、校验、删除。开关和上限写在 `config.json`（`archive`、`maxArchives` 默认 20、`maxCheckpointSessions` 默认 200、`maxCheckpointBytes` 默认 512 MiB）。

存档不打包 tar/zip，就是「目录 + `manifest.json`」，零依赖，坏了也看得出坏在哪。`package.json` 按 `dsh.dataDirs` 协议（v2）声明了 `storages/dsh-ngplus`，dsh-backup 这类兼容工具可以自动发现并纳入备份。

0.2.0 只做这四件事（备份 / 浏览校验 / 单会话找回 / 演练）；换机向导（导出导入 ZIP）、离线救援、定时备份、加密留在 0.2.x 及以后。要完整的换机迁移，现在仍推荐 [dsh-backup](https://github.com/xiaoyuyu6420/dsh-backup)。

## 安装

适配 DSH 0.3.x 和 0.4.0-rc.x（两个宿主都做过完整真机测试，契约复核记录在 [docs/](docs/) 里：[0.2.1-rc.2 → rc.5](docs/compat-rc5.md)、[0.2.1-rc.5 → 0.2.2-rc.5](docs/compat-022.md)、[0.2.2-rc.5 → 0.3.0-rc.2](docs/compat-030.md)、[0.3.0-rc.5 → 0.4.0-rc.2](docs/compat-040.md)）。

```sh
# GitHub 直装
dsh plugin --profile web add github:xiaoyuyu6420/dsh-ngplus

# 或 Release tarball
dsh plugin --profile web add https://github.com/xiaoyuyu6420/dsh-ngplus/releases/download/v0.2.1/dsh-ngplus-0.2.1.tgz
```

桌面端：设置 → 插件 → 添加插件，填仓库地址或 tarball 本地路径，装完完全退出再打开。

**不要和 dsh-rewind 同时装**：两者的回退按钮和快捷菜单会重复出现。二选一；二周目是它的超集方向，数据目录各自独立（`~/.dsh/storages/dsh-ngplus/`），卸载互不影响。

真的同装也不会满屏两个按钮：二周目会读同一个 profile 的 `package.json`，发现 `dsh-rewind` 和自己同时在列表里就自动退让——不记检查点、不自动提交，助手操作行和快捷菜单都不渲染，只在二周目的设置面板里提示「二选一」。想换过来：在插件管理里停用或卸载 dsh-rewind，重启即可。

## 和旧插件的关系

- [dsh-rewind](https://github.com/xiaoyuyu6420/dsh-rewind)：继续独立维护，只要回退功能的话用它就够了。
- [dsh-backup](https://github.com/xiaoyuyu6420/dsh-backup)：继续独立维护，备份/演练/换机迁移目前是它最全。
- 二周目：把两者收进一个插件的合集方向，旧插件不动、不覆盖。备份模块收进来之前，备份请继续用 dsh-backup。

## 和其它回退插件的区别

分叉加文件还原的组合不是二周目独有：`PerryLink/dsh-checkpoint-rewind` 和 `Anionex/dsh-turn-rewind` 也分叉会话并还原文件，而且功能更多（设置页、逐文件勾选、diff、每次工具调用前快照）。二周目的回退模块和它们相比：检查点按轮存而不是按工具调用存；回退只有一个确认条，设置页里只有存档面板；零依赖；多一个可选的每轮前 git 自动提交；附带快捷菜单和存档。如果你需要逐文件挑选恢复或看 diff，选那两个更合适。二周目的差异在合集方向：回退 + 备份 + 换机在一个插件里，这条路上目前还没有人。

## 已知限制

- 检查点只记会话工作区内的文件；`.gitignore` 排除的路径不快照。
- 单文件超过 `blobSizeCap`（默认 1 MiB）只记指纹、不存内容，还原时跳过并计入 `skipped`；总量超过 blob 预算（默认 500 MiB）时不再存新 blob，跳过项如实上报，不会假装快照完整。
- 输入历史和收藏存在浏览器本地、按会话隔离（历史上限 50 条、收藏上限 200 条/会话）；回退/分叉后轮次号会变，旧收藏可能指向不同轮次。
- 存档 MVP 只做整库备份与单会话找回：不能只恢复设置或技能，不能整库回滚（会覆盖现有数据，所以没做）；不能从 dsh-backup 的归档导入（0.2.x 再说）。
- 存档里的会话列表只有会话编号、工作区、大小和时间，不解析会话正文（不引入 zstd 依赖）。
- 同装退让只看同一个 profile 的 `package.json`；跨 profile 各装一个互不影响。
- 压缩（compaction）之后的轮次边界以宿主日志为准。

## 测试

当前 main（0.2.1 + 0.3.0 里程碑 M1 导出/导入、M4 分叉映射、M5 图谱、M8 diff 预览 + 加固轮）在两个宿主上重跑全部门禁：

| 门禁 | 0.3.0-rc.5 | 0.4.0-rc.2 |
|---|---|---|
| ZIP 对抗单测 | 27/27 | 27/27 |
| host 单测（含 M1/M4/M8 与加固回归） | 46/46 | 46/46 |
| client 静态守卫 | PASS | PASS |
| 运行时契约（含 C13 头部槽） | 20/20 | 20/20 |
| host e2e（隔离 profile 真装真启） | 20/20 | 20/20 |
| 真实轮次 e2e（假模型两轮 + 分叉映射 + diff 预览） | 33/33 | 33/33 |
| 存档 e2e（备份/校验/增改/演练/找回/删除/导出导入对抗） | 53/53 | 53/53 |

跑法见 [docs/RELEASE.md](docs/RELEASE.md)。

## 许可

MIT。社区插件，与 DeepSeek 官方无关。