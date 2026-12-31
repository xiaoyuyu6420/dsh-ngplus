# archiveVerify · 存档完整性校验宿主 API（0.7.0 候选）

## 需求依据

候选 0.7.0 的宿主部分：新增 API 方法 `archiveVerify`，让界面 / 脚本可以校验本地存档
（`storages/dsh-ngplus/archives/<id>/`）的完整性。校验口径与 `scripts/doctor.mjs` 的
存档检查保持一致：manifest 可解析、`id` 一致、条目路径安全、归档文件为普通文件、
逐文件 `size` + `sha256` 与 manifest 对照；尽量复用 `lib/archive-safety.js` 里的
锚定读取与路径安全函数，没有为复用而改动 doctor 脚本。

- 方法名：`archiveVerify`，路由仍走现有 `/dsh-ngplus/api/<method>`，鉴权沿用现有
  `auth: "required"`（WebServer 准入后传入 Peer），错误沿用现有 `BadRequestError` → HTTP 400。
- 只读诊断：不进入存档写操作串行链（`archiveWriteChain`），校验不会阻塞备份 / 删除；
  不写盘、不留临时文件。
- 单条损坏不让整个 API 失败：问题收集进 `issues`，顶层 `ok=false`；manifest 读不到 /
  JSON 损坏也记入 issues，不抛 500。

## 调用方式

```jsonc
// 只校验某一条存档
mock.api("archiveVerify", { "id": "20260101-120000-ab12" })

// 不传 id：校验 archives 下全部存档（按目录名排序）
mock.api("archiveVerify", {})
```

- 传 `id`：`id` 格式不合法，或存档目录不存在 → HTTP 400（沿用现有 API 的错误返回约定，
  本插件没有独立 404 错误类）。
- 不传 `id`：遍历 `archives/` 根下的目录；名字不匹配存档编号格式
  （`^\d{8}-\d{6}-[a-z0-9]{4}$`）的目录名直接跳过，不作为存档报告；`recycle`、
  `exports` 等是 `archives` 的同级目录，本就不在遍历范围内，不会被校验。

## 返回结构

### 单条存档记录（传 id 时返回；全量时 `archives[]` 的每一项也是同一形状）

```jsonc
{
  "id": "20260101-120000-ab12",
  "ok": true,                 // true = issues 为空
  "entries": 4,               // 参与校验的有效 manifest 条目数
  "issues": [
    { "path": "settings/settings.yaml", "reason": "sha256-mismatch" }
  ],
  // —— 以下为旧版字段别名，保持既有客户端 / 脚本兼容，不改变语义 ——
  "files": 4,                 // manifest 条目总数（含畸形条目）
  "missing": [],              // file-missing 命中的路径
  "mismatched": ["settings/settings.yaml"], // 除缺失外的问题路径
  "bytes": 123,               // 实际读到的归档字节数
  "verified": 4               // 通过 size + sha256 双重对照的文件数
}
```

### 全量校验（不传 id）

```jsonc
{
  "archives": [ /* 上面的单条记录，按目录名排序 */ ],
  "ok": false,                // 全部存档都 ok 才为 true
  "truncated": false          // 存档数超过 maxArchives 上限被截断时为 true
}
```

## 原因码表（`issues[].reason`）

| reason | 触发条件 | `path` |
|---|---|---|
| `manifest-missing` | `manifest.json` 不存在 / 读不到（ENOENT） | 省略（清单级） |
| `manifest-invalid` | manifest 不是合法 JSON；或不是对象；`schema` 不认识；`entries` 不是数组 | `"manifest.json"` |
| `manifest-id-mismatch` | `manifest.id` 与存档目录名不一致 | `"manifest.json"` |
| `entry-path-unsafe` | 条目畸形：非对象、路径不安全（绝对路径 / `..` / 反斜杠 / 盘符 / NUL）、`size` 非安全整数、`sha256` 非 64 位 hex、条目重复 | 条目路径（取不到时省略） |
| `file-missing` | 清单条目对应的归档文件不存在 | 条目路径 |
| `file-not-regular` | 归档文件不是普通文件：符号链接、目录、设备等 | 条目路径 |
| `size-mismatch` | 实际大小与 manifest 记录不符 | 条目路径 |
| `sha256-mismatch` | 大小一致但 sha256 与 manifest 记录不符 | 条目路径 |
| `read-error` | 其它读取 / 哈希错误（权限、并发删除竞争、单文件超校验上限、条目数超上限等） | 条目路径 / `"manifest.json"` |

## 校验上限与边界

上限常量定义在 `lib/archive-verify.js` 的 `VERIFY_LIMITS`：

| 上限 | 值 | 行为 |
|---|---|---|
| `maxArchives` | 500 | 全量校验一次最多校验的存档目录数；超出部分跳过，顶层 `truncated=true` |
| `maxFileBytes` | 256 MiB | 单文件超过该大小不做哈希，记 `read-error`，避免超大损坏档拖死 API |
| `maxEntriesPerArchive` | 2000 | 单个存档最多校验的条目数；超出部分跳过，记 `read-error` |

其它边界：

- 大文件走流式哈希（`hashArchiveFile`，`createReadStream` + `pipeline`），不把整份文件
  读进内存；内存占用与文件大小解耦。
- 归档文件先 `lstat` 拒绝符号链接 / 非普通文件，再走锚定打开（`O_NOFOLLOW`），
  与写入侧的安全口径一致。
- 空 manifest / 空 `entries` 按有效处理：没有问题的空存档 `ok=true`（现有 `createArchive`
  总会写入至少一条会话 / 配置条目，空存档只会出现在手工构造或历史遗留数据里）。
- 校验过程中遇到并发删除 / 改名：文件消失记 `file-missing`，其余竞争错误记 `read-error`，
  不向上抛 500。
- 不修改 `package.json` 版本号、README、RELEASE、PLAN、ITERATION-LOG、`client.js`、
  `locale/`；客户端侧仍读取旧字段别名 `files / missing / mismatched`，行为不变。

## 单测结果

验收在 `/tmp/ngp-wt-b`（分支 `feat/archive-verify`，基于 `dsh-ngplus` main `31a1a7c`）执行：

| 命令 | 结果 |
|---|---|
| `node --check index.js` | 通过 |
| `node --check scripts/test-host.mjs` | 通过 |
| `node scripts/test-host.mjs --strict` | **76 通过 / 0 失败**（原 70 条 + 新增 6 条 `archiveVerify` 用例） |
| `node scripts/test-zip.mjs --strict` | 27 通过 / 0 失败（27/27，未回归） |
| `node scripts/test-doctor.mjs --strict` | 14 通过 / 0 失败 |

新增用例覆盖：健康存档全量 + 单条校验、同长度篡改 `sha256-mismatch`、缺文件
`file-missing`、manifest 非法 JSON `manifest-invalid`、`manifest.id` 不符
`manifest-id-mismatch`、符号链接文件 `file-not-regular`、不存在 / 非法 id 返回 400、
混合好 / 坏存档时顶层 `ok=false` 且逐项准确、非法目录名跳过。

## 未解决风险 / 边界

- 校验是 best-effort 的本地文件检查：与写入侧一样，无法防御校验窗口内并发改盘带来的
  瞬时不一致；锚定读取只防符号链接逃逸，不是 OS 级 openat 沙箱。
- 全量校验在存档数 / 条目数超过上限时静默截断，仅以 `truncated=true` 标记；调用方需要
  完整性结论时应检查该字段。
- 旧字段别名（`files / missing / mismatched / bytes / verified`）与新字段
  （`entries / issues`）并存；后续大版本可以考虑收敛为新形状，需同步改 `client.js`。
