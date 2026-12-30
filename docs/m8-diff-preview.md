# 0.3.0 · M8 回退前文件 diff 预览

> 对应 PLAN §11.5 的 M8。目标：回退（还原工作区文件）是破坏性操作，确认之前要把「会改哪些文件、怎么改」摊开给用户看，
> 而不是只给一个「将还原 N 个、删除 M 个」的数字。

## 体验口径

- 回退确认条里仍先给一行汇总（还原 / 删除 / 跳过数量）；有可列出的文件时多一个按钮「查看将改动的文件（N）」。
- 点开后是文件清单（最多 200 条，按 修改 → 新增 → 删除 → 跳过 再按路径排序），每条给：
  - 动作徽标：修改 / 新增 / 删除 / 跳过；
  - 相对路径（等宽、单行省略，悬停看全路径）；
  - 文本文件给 `+新增行 −删除行`，点开看逐行差异（可点行本身展开/收起）；二进制 / 太大 / 读不到 / 跳过 直接在行尾写原因。
- 逐行差异按 hunk 展示 `@@ -旧起始 +新起始 @@`，`+` 绿、`-` 红、上下文灰；每文件最多输出 160 行，超出写「差异太长，已截断」。
- 整个差异面板不独立滚动条套娃：清单区最多 36vh 滚动，单文件差异块 24vh 滚动，行不压缩（`flex:none`）。

## 宿主 API：`preview`

`POST /dsh-ngplus/api/preview`（与其它 JSON API 同一路由、同一鉴权与校验）：

```jsonc
请求: { "sessionId": "...", "atSeq": 123 }        // 或 { "sessionId": "...", "baseline": true }
返回: {
  "dryRun": true, "restorable": true, "mode": "turn",      // 或 "baseline" / "none"
  "boundary": { "turn": 1, "endSeq": 123 },
  "restored": 2, "deleted": 1, "skipped": 0,               // 数字（不是列表）
  "totalFiles": 4, "truncated": false,
  "files": [
    {
      "path": "src/export.js", "action": "modify",          // modify / add / delete / skip
      "beforeBytes": 19, "afterBytes": 19,                  // before = 当前工作区，after = 检查点里将还原成的内容
      "diff": {                                             // action=skip 时没有 diff，有 reason
        "kind": "text",                                     // text / binary / too-large / unavailable
        "added": 1, "removed": 1, "truncated": false, "tooManyLines": false,
        "hunks": [{ "oldStart": 1, "newStart": 1,
                    "lines": [{ "t": " ", "s": "one" }, { "t": "-", "s": "FOUR" }, { "t": "+", "s": "four" }] }]
      }
    },
    { "path": "logs/big.txt", "action": "skip", "reason": "too-large", "beforeBytes": null, "afterBytes": 307201 }
  ]
}
```

- 语义与 `restore(..., { dryRun: true })` 完全对齐：同一个 `resolveTarget`（atSeq 落在 turn 内取其后第一个 `turn/end`，取不到退回 baseline）、
  同样的忽略规则（`.gitignore` / 默认忽略名 / 大小上限）、同样的 `within()` 越界校验。`restored/deleted/skipped` 计数与 dryRun 返回的数组长度一致（有测试钉住）。
- `before` = 当前磁盘内容，`after` = 检查点 blob（回退后内容）；所以「修改」是 `当前 → 检查点`，「新增」是回退时把检查点里有、现在没了的文件加回来，
  「删除」是回退时删掉回退点之后新冒出来的文件。UI 上的徽标文案按这个方向写，避免用户把 +/- 看反。
- 只读：不写盘、不建目录、不删文件；走 `enqueue(sessionId)`，与同一会话的 restore/turn 记录串行，不打架。
- 未知 / 不跟踪的会话返回 `mode:"none"`, `restorable:false`, `files:[]`，不报错。

## 边界（对公网/大仓库的防护）

| 边界 | 值 | 超限行为 |
|---|---|---|
| 清单条数 | `PREVIEW_MAX_FILES = 200` | 只列前 200 条，`truncated:true`，`totalFiles` 仍是真实总数；客户端提示「还有 N 个文件没列出」 |
| 附 diff 的条目数 | `PREVIEW_MAX_DIFF_ENTRIES = 20` | 后面的条目只给路径/动作/字节数，没有 `diff` |
| 单文件参与 diff 的字节 | `PREVIEW_MAX_DIFF_BYTES = 256 KiB` | `diff.kind = "too-large"`（两个方向任一超限） |
| 单文件行数 | `PREVIEW_MAX_DIFF_LINES = 800`（左右各自） | `diff.kind = "text"` 但 `tooManyLines:true`, `hunks:[]`, `added/removed:null` |
| diff 输出行数 | `PREVIEW_MAX_OUTPUT_LINES = 160` | `truncated:true`，行被截断；`added/removed` 仍是完整统计 |
| 二进制 | 前 8000 字节含 NUL | `diff.kind = "binary"` |
| blob 缺失 / 读失败 | — | 前者按 `skip/no-content` 计（与 restore 一致），后者 `diff.kind="unavailable"` |

其余：diff 算法是纯函数 `lib/diff.js`（零依赖）：统一 CRLF/CR → LF、裁掉公共前后缀后再 LCS（避免大段相同文件白算 DP）、
变更区间上下各留 3 行上下文并合并重叠；行数超 800 直接放弃（`tooManyLines`），不分配 O(n·m) 的大表。
`lib/zip.js` 的导入/导出与 `CheckpointStore.restore` 本身一行未改。

## 客户端

- `TurnActions` 的确认条改为调用 `preview`（之前是 `restore` + `dryRun:true`），预览结果多带 `files/totalFiles/truncated`。
- 新增状态 `showDiff` / `openPath`：每次打开确认条时重置；展开差异行可点，键盘可聚焦（`aria-expanded` + `focus-visible` 描边）。
- 新增 15 个文案键，`ZH`/`EN` 内嵌对象与 `locale/zh.json`、`locale/en.json` 四处一致：
  `diffToggle` / `diffHide` / `diffMore` / `diffActionModify|Add|Delete|Skip` / `diffSkipTooLarge` / `diffSkipNoContent` /
  `diffBinary` / `diffTooLarge` / `diffUnavailable` / `diffTruncated` / `diffClickHint`。
- 样式全部走既有 `--ngp-*` 变量，浅/深色自动适配；`prefers-reduced-motion` 下无过渡（本来也没加动画）。
- 预览页 `docs/ui-preview.html?view=diff&theme=light|dark`，截图 `assets/ui-preview/diff-light.png`、`diff-dark.png`。

## 测试与门禁

- `test-host --strict` 35 → **38**：+3 用例（① 清单/动作/行级 diff 与只读，② 二进制、超大、缺 blob 的退化与 restore dryRun 计数对齐，③ `lib/diff.js` 纯函数单元）。
- `e2e-turn` 30 → **33**：F 段 3 项，真机 `preview` API（turn-1 预览有 A.txt modify + 行级 diff；baseline 无改动）。
- `check-client-static --strict` PASS；`check-runtime-contract` 20/20（无新增宿主契约）；`e2e-host` 20/20；`e2e-archive` 48/48；两端一致。

## 没做的

- 不做「在预览里勾选只还原某几个文件」的粒度选择（restore 是整检查点还原；要选文件得改 restore 语义，留给后续按需评估）。
- 不做语法高亮、词级 diff、图片像素对比——只给行级文本差异。
- 不在预览里读/写检查点以外的东西（比如 git diff 联动）。

> 注：以上为对应里程碑验收时的数字；0.3.0 发布时基线：test-zip 27/27、test-host 54/54、契约 20/20、e2e-host 20/20、e2e-turn 44/44（0.3.0-rc.5）/42/42（0.4.0-rc.2）、e2e-archive 53/53。
