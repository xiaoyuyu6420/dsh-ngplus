# 世界线 Worldline

DSH（DeepSeek Harness）的时光机插件。名字来自命运石之门：回退不是改写历史，而是跳到另一条世界线——原来的会话完整保留在归档里，随时可以跳回去。

当前版本 0.1.0 收进了第一个模块：**会话回退 + 文件还原 + 快捷菜单**（引擎来自 [dsh-rewind](https://github.com/xiaoyuyu6420/dsh-rewind) 0.3.9，已在 DSH 0.3.0-rc.5 和 0.4.0-rc.2 上完整验证）。备份/换机模块在路线图上，见 [docs/ROADMAP.md](docs/ROADMAP.md)。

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

可选的 git 自动提交：每轮开始前 commit 一次，只在会话工作区就是仓库根目录、且不在 merge/rebase 中时执行。默认开，配置在 `~/.dsh/storages/dsh-worldline/config.json`。

## 安装

适配 DSH 0.3.x 和 0.4.0-rc.x（两个宿主都做过完整真机测试，契约复核记录在 [docs/](docs/) 里：[0.2.1-rc.2 → rc.5](docs/compat-rc5.md)、[0.2.1-rc.5 → 0.2.2-rc.5](docs/compat-022.md)、[0.2.2-rc.5 → 0.3.0-rc.2](docs/compat-030.md)、[0.3.0-rc.5 → 0.4.0-rc.2](docs/compat-040.md)）。

```sh
# GitHub 直装
dsh plugin --profile web add github:xiaoyuyu6420/dsh-worldline

# 或 Release tarball
dsh plugin --profile web add https://github.com/xiaoyuyu6420/dsh-worldline/releases/download/v0.1.0/dsh-worldline-0.1.0.tgz
```

桌面端：设置 → 插件 → 添加插件，填仓库地址或 tarball 本地路径，装完完全退出再打开。

**不要和 dsh-rewind 同时装**：两者的回退按钮和快捷菜单会重复出现。二选一；世界线是它的超集方向，数据目录各自独立（`~/.dsh/storages/dsh-worldline/`），卸载互不影响。

## 和旧插件的关系

- [dsh-rewind](https://github.com/xiaoyuyu6420/dsh-rewind)：继续独立维护，只要回退功能的话用它就够了。
- [dsh-backup](https://github.com/xiaoyuyu6420/dsh-backup)：继续独立维护，备份/演练/换机迁移目前是它最全。
- 世界线：把两者收进一个插件的合集方向，旧插件不动、不覆盖。备份模块收进来之前，备份请继续用 dsh-backup。

## 和其它回退插件的区别

分叉加文件还原的组合不是世界线独有：`PerryLink/dsh-checkpoint-rewind` 和 `Anionex/dsh-turn-rewind` 也分叉会话并还原文件，而且功能更多（设置页、逐文件勾选、diff、每次工具调用前快照）。世界线的回退模块和它们相比：检查点按轮存而不是按工具调用存；没有设置页，就一个确认条；零依赖；多一个可选的每轮前 git 自动提交；附带快捷菜单。如果你需要逐文件挑选恢复或看 diff，选那两个更合适。世界线的差异在合集方向：回退 + 备份 + 换机在一个插件里，这条路上目前还没有人。

## 已知限制

- 检查点只记会话工作区内的文件；`.gitignore` 排除的路径不快照。
- 单文件超过 8 MiB 或总量超过预算时跳过并如实报告，不会假装快照完整。
- 输入历史和收藏存在浏览器本地、按会话隔离；回退/分叉后轮次号会变，旧收藏可能指向不同轮次。
- 压缩（compaction）之后的轮次边界以宿主日志为准。

## 测试

0.1.0 在两个宿主上重跑全部离线门禁与真机 e2e：

| 门禁 | 0.3.0-rc.5 | 0.4.0-rc.2 |
|---|---|---|
| host 单测 | 20/20 | 20/20 |
| client 静态守卫 | PASS | PASS |
| 运行时契约 | 18/18 | 18/18 |
| host e2e（隔离 profile 真装真启） | 14/14 | 14/14 |
| 真实轮次 e2e（假模型跑两轮） | 22/22 | 22/22 |

跑法见 [docs/RELEASE.md](docs/RELEASE.md)。

## 许可

MIT。社区插件，与 DeepSeek 官方无关。