# doctor.mjs · 离线数据体检（0.6.0）

不开 DSH、不装插件，直接对着 `~/.dsh/storages/dsh-ngplus` 做一次只读体检；`--fix` 只清可再生的垃圾。

```bash
node scripts/doctor.mjs                 # 体检并打印结论
node scripts/doctor.mjs --json          # 机器可读
node scripts/doctor.mjs --home /path/.dsh
node scripts/doctor.mjs --fix           # 清理 *.tmp、>1 小时孤儿 blob、半成品 restore 临时目录
```

## 查什么

| 项 | 说明 |
|---|---|
| 检查点 | `baseline.json` / `turn-N.json` 能否解析、`files` 是否存在；引用的 blob 是否齐全；blob 内容 sha256 是否等于文件名 |
| 孤儿 blob | 没有检查点引用、文件名不是 64 位 hex 的 blob；`--fix` 只删 mtime 超过 1 小时的孤儿 blob（与宿主启动清理同一口径；检查点引用不完整时不删任何 blob） |
| 存档 | `archives/<id>/manifest.json` 能否解析、id 是否一致、entries 路径是否安全、文件是否缺失 / 大小不符 / sha256 不符 |
| 配置与图谱 | `config.json` / `lineage.json` 能否解析 |
| 临时物 | `*.tmp`、`.session.ngplus-restore-*` 半成品目录（`--fix` 清理） |

退出码：`0` 健康；`2` 有问题（`--fix` 后仍有问题同样是 2）；`1` 用法错误。孤儿 blob 本身不算问题，只在报告里列为可清理项。

## 与 rescue 的分工

- `rescue.mjs`：从**存档**里找回单条会话，不需要宿主（见 [RESCUE.md](RESCUE.md)）。
- `doctor.mjs`：体检**检查点与存档**本身有没有损坏 / 缺失，给排查用；发现问题时，存档类用 `rescue verify <id>` 进一步确认，检查点类可回到 DSH 里重新记录或删除对应检查点目录。
