# 离线救援脚本（rescue）

`scripts/rescue.mjs` 是单文件、零依赖的 Node 小工具：**不需要启动 DSH**，就能列出、校验、找回二周目存档里的会话文件。它只读 `archives/`，不碰检查点、分叉映射和设置，也不会自己启动宿主。

## 什么时候用

- DSH 起不来 / 插件装坏了，但 `~/.dsh/storages/dsh-ngplus/archives/` 里的备份还在。
- 想确认一份备份到底有没有坏，不想打开应用。
- 只想把某一份备份里的**一条会话**拿回来，不必整库恢复。

## 它做什么、不做什么

- `list`：列出 `<数据目录>/storages/dsh-ngplus/archives/` 下的每份存档（id / 创建时间 / 条目数 / 体积 / 标签）；清单坏掉的条目会标「损坏」。
- `verify <id>`：逐条检查清单条目路径是否安全、文件是否存在且是普通文件、大小与 SHA-256 是否一致。
- `restore <id> --session <工作区>/<会话 id>`：先校验整份存档，全部通过才写；只写 `sessions/<工作区>/<会话 id>/` 这一个目录，跳过 `session.lock`；目标已存在默认拒绝覆盖；先写同目录暂存目录、逐文件校验，再 rename 提交。
- 不恢复：设置、技能、检查点、分叉映射、其它会话；不做整库回滚。

## 用法

```sh
# 默认数据目录：$DSH_HOME，没有则 ~/.dsh；也可以用 --home 指定
node scripts/rescue.mjs list
node scripts/rescue.mjs verify 20261231-120000-ab12
node scripts/rescue.mjs restore 20261231-120000-ab12 --session --ws-a--/session-123 --out /tmp/ngp-rescue-drill
```

选项：

| 选项 | 作用 |
|---|---|
| `--home <目录>` | 指定 DSH 数据目录（默认 `$DSH_HOME` 或 `~/.dsh`） |
| `--out <目录>` | 写到 `<目录>/sessions/<工作区>/<会话 id>/`，不碰真实数据目录（演练推荐先这样跑） |
| `--force` | 目标目录已存在时，先暂存并校验完整的新内容，再将旧目录移到旁边、切换目录；切换失败尝试恢复旧目录（默认拒绝覆盖） |

退出码：`0` 成功；`1` 用法错误 / 找不到该会话；`2` 校验失败或写入失败。

会话参数可以写完整的 `<工作区>/<会话 id>`，也可以只写 `<会话 id>`（在备份里唯一时）。`list` / `verify` 里能看到 id；会话路径由备份内条目推出来，找不到时脚本会把可找回的会话列在 stderr。

## 手动演练步骤（建议每次发版前跟着敲一遍）

以下步骤都在临时目录里做，不会碰你真实的 `~/.dsh`：

1. 在 DSH 里点一次「立即备份」，记下存档 id（或在终端跑 `node scripts/rescue.mjs list` 找）。
2. 把整份数据目录「拷一份假的环境」演练也行，或者直接用你的真实 `--home` 只读列出与校验：
   ```sh
   node scripts/rescue.mjs list
   node scripts/rescue.mjs verify <存档 id>      # 期望：校验通过：… N 个条目
   ```
3. 在隔离输出目录里找回一条会话：
   ```sh
   rm -rf /tmp/ngp-rescue-drill
   node scripts/rescue.mjs restore <存档 id> --session <工作区>/<会话 id> --out /tmp/ngp-rescue-drill
   find /tmp/ngp-rescue-drill -type f            # 应只有该会话的文件，且不含 session.lock
   ```
4. 再跑一次同样的命令：应报「目标已存在，拒绝覆盖」并以 2 退出。
5. 故意破坏（只在一份**拷贝出来**的数据目录上做）：把某份存档 `files/` 下任一文件改几个字节，再 `verify` 应报「大小不符 / sha256 不符」并以 2 退出；`restore` 应拒绝写入，输出目录不会被创建。
6. 想真恢复时：先关掉 DSH，去掉 `--out`（或把 `--out` 换成你的数据目录），执行 `restore`；确认后再启动 DSH。目标会话目录已存在时脚本不会覆盖你。

自动化门禁：`scripts/test-host.mjs` 里的「M3 rescue 脚本」用例覆盖 list / verify / 隔离目录找回 / 拒绝覆盖 / 非法 id / 篡改后 verify 与 restore 非 0 退出，两端跑 `node scripts/test-host.mjs --strict` 即执行。
