# 稳定性 / 可靠性 / 对抗性加固报告（0.2.1 + 0.3.0 M1 导出/导入）

评审基线：worktree `/Users/xiao/Desktop/dsh/wt/harden`，分支 `harden-m1`，基于 `bbd6ed8`（0.2.1 + 0.3 M1）。
评审日期：2026-12-30。范围：`index.js`、`client.js`、`lib/zip.js`、`scripts/` 门禁、`package.json`、CI 工作流。版本号保持 0.2.1 不动；未改已发布对外语义（差异见末节「公开语义变化」）。

## 结论先行

- **未发现 P0（致命安全 / 数据丢失）问题。** M1 的 ZIP 校验主链路（CRC、条目名安全、清单哈希、不落盘回滚）方向正确，本轮补齐了读侧结构校验与传输 / 并发 / 崩溃恢复上的缺口。
- 修复 **5 个 P1 加固项**：ZIP 本地头与中央目录不一致未校验、数据描述符 flag 未拒、设备 / FIFO / socket 条目放行、ZIP64 扩展字段未识别、导出未串行化导致并发内存峰值叠加。
- 修复 **8 个 P2/P3 健壮性项**：导出竞态 ENOENT 打 500、请求体超限未预看 Content-Length / 超限继续读流、崩溃残留 `.tmp` 无启动清理、盘符段穿越、配置数值不校验、原子写临时名随机段偏弱、目录条目名漏过安全校验、预留目录被遍历计入体积预算；客户端导出 / 导入 fetch 补 90s 超时与 AbortController。
- 新增 **27 条 ZIP 对抗单测**（`scripts/test-zip.mjs`）、**8 条 host 回归单测**（`scripts/test-host.mjs`）、**5 条真机对抗 e2e**（`scripts/e2e-archive.mjs` D10–D14）。
- 两端（0.3.0-rc.5、0.4.0-rc.2）全门禁复验通过：ZIP 27/27、host 40/40、client 静态 PASS、契约 19/19、e2e-host 20/20、e2e-turn 22/22、e2e-archive 53/53。0.3.0 发布时基线：host 54/54、契约 20/20、e2e-turn 44/44（0.3）/42/42（0.4），其余不变（见 docs/m7-m2-m3.md）。
- 上轮 REVIEW-0.2.0 的观察项 O1–O8 中，O7（盘符段）、O8（配置数值校验）本轮修掉；其余 O1–O6 按原约定保留为路线图 / 低风险观察项，见末节。

## 问题表

严重级：P0 致命（安全 / 数据丢失）｜P1 高危（可被坏包 / 并发触发错误提取、越界或资源叠加）｜P2 健壮性（异常输入打 500、残留、竞态窗口）｜P3 低风险观察项。

| 编号 | 级别 | 位置 | 证据 / 复现 | 状态 |
|---|---|---|---|---|
| Z1 | P1 | `lib/zip.js:217-225`（readZip 本地头解析） | 原实现只从中央目录取条目名并做安全校验，**从不比对本地头名称**，也不校验本地头名安全。手工构造「中央目录 `safe.txt` / 本地头 `../evil.txt`」的包：读侧接受，数据偏移按本地头 `nameLen/extraLen` 计算，本地名可携带穿越字符。探针 `/tmp/zip-probe.mjs` 修复前输出 `ACCEPTED`。 | 已修：本地头名称与中央目录名称逐字节 `Buffer.equals` 比对，不一致即拒；本地头名再过一遍 `isSafeZipEntryName`。 |
| Z2 | P1 | `lib/zip.js:24,208` | 数据描述符 flag（bit 3，`0x0008`）未拒绝。带该 flag 的条目 CRC/大小在本地头后随数据描述符给出，本地头字段可能为 0，读侧按中央目录切片存在错切 / 误解压风险。探针修复前 `ACCEPTED`。 | 已修：检测到 bit 3 直接抛 `ZipError("不支持带数据描述符的 ZIP 条目")`。 |
| Z3 | P1 | `lib/zip.js:30,210-212` | 原只拒符号链接（`0o120000`）；字符设备 `0o020000`、块设备 `0o060000`、FIFO `0o010000`、socket `0o140000` 全部放行。探针修复前字符设备条目 `ACCEPTED`。 | 已修：模式位非 0 且不是普通文件（`S_IFREG 0o100000`）一律拒绝。 |
| Z4 | P1 | `lib/zip.js:19,74-82,209,225` | ZIP64 仅靠 EOCD / 条目头 `0xFFFFFFFF` 最大值识别；**extra 扩展字段 id `0x0001`（ZIP64）未解析**。带 ZIP64 extra 的包，32 位头字段可能被 extra 覆盖，读侧按错误大小 / 偏移切片。探针修复前 `ACCEPTED`。 | 已修：新增 `extraHasId()` 扫描中央目录 / 本地头 extra，命中 `0x0001` 即拒；畸形 extra（长度越界）保守按异常拒绝。 |
| H1 | P1 | `index.js:1446`（export 分支） | 导出原先只把导入串进 `transferChain`，导出裸调 `buildExportZip()`。两个并发 GET 导出会各自在内存里整包读文件 + 构 ZIP，内存峰值随并发数叠加。 | 已修：导出同样走 `runTransfer()` 串行链，与导入共用同一把锁。 |
| H2 | P2 | `index.js:716-724,761-766`（collectStorageFiles / buildExportZip） | 扫描先 `stat`、构包再 `readFile`；间隙文件被删 / 改名时 `ENOENT/ENOTDIR` 未被识别，落到兜底 500。 | 已修：`stat` / `readFile` 捕获 `ENOENT`/`ENOTDIR` 跳过该条目；其它错误照常上抛。单测「扫描间隙文件被删 / 改名不打 500」。 |
| H3 | P2 | `index.js:891-909`（readRawBody） | 原实现不看 `Content-Length` 声明，分块累计超限后才抛 413，且抛出后未停止消费流；超限 Body 仍被读入内存。 | 已修：先看 `content-length`，声明超限直接 413；流式累计超限即 `req.destroy()` 终止读取再抛 413。单测覆盖「预声明超限」与「流式超限」两条路径。 |
| C1 | P2 | `index.js:131-139,1053` | 进程崩溃 / 被 kill 时，`writeAtomic` 的 `*.tmp` 半截文件残留在检查点 / 存档目录，无启动清理（F2 只修了写失败路径的清理）。 | 已修：`apply()` 时递归扫描存储根，删除残留 `*.tmp`。单测覆盖根目录与嵌套目录。 |
| O7 | P2 | `index.js:103-105,401-403` | 上轮观察项：`isSafeStorageSegment` / `isSafeArchiveEntryPath` 未显式拒绝 Windows 盘符段（`C:`）。POSIX 下不构成绝对路径，但跨平台装机时是隐患。 | 已修：两个校验函数补 `/^[A-Za-z]:/` 拒绝；单测覆盖 `C:foo` 会话段、`C:x` workspace、`..\..\evil` sessionId。 |
| O8 | P2 | `index.js:953-981`（loadConfig） | 上轮观察项：数值配置字段只判 `typeof === "number"`，负数 / 字符串 / `NaN`/`Infinity` 被采信。 | 已修：`pickConfigNumber()` 白名单——计量值要求 finite 非负，计数（`maxArchives`/`maxCheckpointSessions`）要求正整数；非法值回退默认。单测注入负数 / 字符串 / 非有限值，启动与备份不崩。 |
| C2 | P3 | `index.js:117`（writeAtomic 临时名） | 临时名随机段为 `Math.random()` 6 位 base36，碰撞面偏弱；同目标并发写时理论上可能撞到同一 tmp。 | 已修：改用 `randomBytes(4).toString("hex")`（16 bit 随机）。 |
| Z5 | P2 | `lib/zip.js:204-207` | 目录条目（尾部 `/`）在安全校验之前 `continue` 跳过，目录名里的穿越字符没经过校验。 | 已修：先去掉尾部 `/` 过安全校验，再跳过目录条目。 |
| H4 | P3 | `index.js:747-750` | 顶层遍历只硬编码跳过 `archives`，`exports` 预留目录虽在入口过滤，但遍历阶段仍会被 `walk` 计入体积预算（`collectStorageFiles` 先累计再在 `buildExportZip` 丢弃）。 | 已修：顶层目录命中 `EXPORT_RESERVED` 直接跳过遍历。 |
| CL1 | P2 | `client.js:1235-1271,1280-1326` | 导出 / 导入 fetch 无超时、无 AbortController；对端挂起时 `busy` 状态永不释放，按钮一直转圈。 | 已修：三个请求（导出、导入预览、导入确认）各挂 90s `AbortController`，超时 abort 并展示「请求超时，请重试」；`finally` 清 timer。 |
| CL2 | P3 | `client.js:1290-1300` | 选完文件后未重置 `input.value`，同一文件再次选择不触发 `onChange`。 | 已修：`finally` 里重置 `input.value = ""`。 |

## 已验证为安全 / 非缺陷的攻击面（探针 + 单测逐条确认）

- **解压炸弹四重封顶**：条目数 4096、单条 256 MiB、总量 320 MiB、压缩比 200；`inflateRawSync` 的 `maxOutputLength` 封到声明 `size`。探针：1 MB 全零高压缩比包被「压缩比异常」拦下；声明 100 / 实际 100k 的流被解压长度校验拦下。
- **路径穿越矩阵**：`../x`、`../../x`、`a/../../b`、反斜杠 `\x`、盘符 `C:x` / `c:/x`、空段 `a//b`、`.` 段 `./x`、NUL 字节、513 字符超长名、非法 UTF-8 字节（解码为 U+FFFD，不构成穿越段）——`test-zip.mjs` 全量断言拒绝 / 安全放行。
- **完整性**：CRC32 篡改、声明大小与解压实际长度不符、中央目录重名、EOCD 截断 / 非 ZIP / 空包、本地头 extra/name 越界、条目数超限、单条 / 总量超限，均抛 `ZipError` → 宿主转 400。
- **鉴权**：两条 transfer 路由 `auth: "required"` + peer null fail-closed 503；真机未登录（不带 cookie）GET/POST 均被宿主鉴权层拒绝（401/403，D10/D11）。
- **清单校验**：schema / kind 不认识、`entries` 非数组、清单非合法 JSON、缺清单条目、清单外文件、清单条目大小 / sha256 不符，整包拒绝且不落盘（既有 + 本轮新增单测）。
- **客户端**：无 `innerHTML`/`eval` 等危险面；新增文案走内联 ZH/EN 字典 parity；`mountedRef` 守卫卸载后 setState；重复点击有 `busy` 闸；`URL.createObjectURL` 60s 后 `revokeObjectURL`；`<input type=file>` 为标准 HTML 元素，静态守卫无 CSP 告警。
- **写侧确定性**：`buildZip` 条目按名排序，同样输入两次构建字节一致；重名 / 不安全名在写侧即拒。

## 新增测试清单

### `scripts/test-zip.mjs`（新，27 条，`node scripts/test-zip.mjs --strict`）

写侧：
1. 往返可读、按名排序、两次构建字节一致（确定性）
2. 拒绝重名条目
3. 拒绝不安全条目名（穿越 / 绝对 / 反斜杠 / 盘符 / 空段 / NUL / 超长）
4. 条目数超 4097 被拒

读侧：
5. 各类穿越 / 畸形条目名整包拒绝
6. 目录条目穿越名拒绝，普通目录名放行
7. 513 字符超长名拒绝
8. 非法 UTF-8 字节替换为 U+FFFD，不构成穿越名
9. 符号链接 / 字符设备 / 块设备 / FIFO / socket 拒绝
10. 普通文件与无模式条目放行
11. 加密条目拒绝
12. 数据描述符（bit 3）条目拒绝
13. EOCD 声明 ZIP64（最大值）拒绝
14. 条目头声明 ZIP64（size/compSize/offset `0xFFFFFFFF`）拒绝
15. 中央目录 / 本地头含 ZIP64 extra（id `0x0001`）拒绝
16. 本地头与中央目录条目名不一致拒绝
17. 中央名安全、本地头名穿越时拒绝
18. CRC 篡改拒绝
19. 声明大小与解压实际长度不符拒绝
20. 重复条目名拒绝
21. 截断 / 非 ZIP / 过短包拒绝
22. 空包（0 条目）返回空 Map（导入侧再按缺清单拒绝）
23. 单条解压后超 256 MiB 拒绝
24. 压缩比炸弹拒绝
25. 条目数超 4096 拒绝
26. 本地头 extra/name 越界致数据区越界拒绝
27. STORE 与 DEFLATE 往返一致、CRC 通过

### `scripts/test-host.mjs`（新增 8 条，共 40 条）

1. 传输：请求体超限 413（Content-Length 预声明 + 流式超限两条路径）
2. 导出：扫描间隙文件被删 / 改名不打 500
3. 启动：清理崩溃残留 `*.tmp`（含嵌套目录）
4. 路径段：盘符 / 畸形段在检查点与会话找回接口被拒
5. 配置：负数 / 字符串 / 非有限数值回退默认，不影响启动与备份
6. 导出：并发两次导出都成功，不丢请求
7. 导入：清单 schema/kind/形态错误、非 JSON、缺清单整包 400 不落盘
8. 导入：含设备 / 特殊类型条目的包 400 拒绝，不提取

### `scripts/e2e-archive.mjs`（真机新增 D10–D14，共 53 条）

- D10 未登录 GET `/transfer/export` 被鉴权拒绝（401/403）
- D11 未登录 POST `/transfer/import` 被鉴权拒绝（401/403）
- D12 非 ZIP 垃圾包 400 拒绝且不落盘
- D13 清单 kind 不认识 → 400 拒绝且不落盘
- D14 含字符设备条目的包 400 拒绝且不提取

## 门禁数字（两端复验）

| 门禁 | 0.3.0-rc.5（bundled app） | 0.4.0-rc.2（`/tmp/dsh040-install`） |
|---|---|---|
| `node --check`（index/client/lib） | 通过 | 通过 |
| `test-zip --strict` | 27/27 | 27/27 |
| `test-host --strict` | 46/46（加固轮单独为 40/40） | 46/46 |
| `check-client-static --strict` | PASS（FAIL=0 WARN=0） | PASS（FAIL=0 WARN=0） |
| `check-runtime-contract` | 20/20（加固轮单独为 19/19；+C13） | 20/20（`--checkout /tmp/dsh040-install`） |
| `e2e-host` | 20/20 | 20/20 |
| `e2e-turn` | 33/33（加固轮单独为 22/22；+E/F 段） | 33/33 |
| `e2e-archive` | 53/53 | 53/53 |

跑法：`PATH="/tmp/pnpm-shim:$PATH" DSH_BIN=<宿主 CLI> node scripts/<脚本>`；契约 0.4 侧加 `--checkout /tmp/dsh040-install`。

## 公开语义变化

- **无已发布 API / 数据格式的破坏性变更。**
- ZIP 读侧新增的拒绝项（数据描述符、设备 / FIFO / socket 条目、ZIP64 extra、本地 / 中央不一致、目录穿越名）都是原先会被误读 / 误提取的坏包；本插件自己写的 STORE 包与普通工具产出的合法包（STORE/DEFLATE、普通文件、无加密 / 无 ZIP64）不受影响。
- 配置数值非法值从「采信」改为「回退默认」：仅在配置文件被手改坏时行为不同，方向更安全。
- `NGPLUS_TRANSFER_CAP` 环境变量是离线测试钩子（压小请求体上限以便单测 413），正常安装不设置；未写入文档面向用户的配置项。
- 导出 / 导入仍保持原有语义：不覆盖已有文件、清单全量校验通过才落盘、中途失败逆序回滚、`lineage.json` 按 child 去重合并。

## 未修项与建议（沿用观察项 + 本轮新增）

- **O1（P2 路线图）blob 孤儿回收**：内容寻址 blob 只增不删，只靠 `maxTotalBlobBytes` 硬预算封顶。建议后续按 turn/baseline 清单反扫回收无引用 blob。
- **O2（P3）内部错误信息 / 绝对路径外显**：500 响应仍带原始 `error.message`，`status.dir` 回传数据目录绝对路径；仅对本机已鉴权 peer 可见，本轮不改以免掩盖诊断。
- **O4（P3）并发备份交错**：两次 `createArchive` 的 `list → slice → rm` 存在交错，可能互相清理较新存档；本地单用户场景影响低。
- **O5（P3）指纹复用窗口**：同尺寸且 mtime 差 <1ms 时复用旧 `sha`，极小概率漏检窗口内改动。
- **O6（P3）找回非原子**：`restoreArchiveSession` 逐文件 `writeFile`，异常路径已整体回滚，但目标根非先落临时目录再搬迁。
- **O3（P3）`locale/*.json` 漂移**：运行时文案走内联 ZH/EN 字典，`locale/*.json` 作为 bundle 元数据随包发布；本轮新 key `arcTransferTimeout` 已同步进两份 json 保持 parity，两套字典之间长期手工同步的漂移风险仍在。
- **N1（P2）路径比较未 realpath**：`isSameOrInside` 为词法字符串比较，未解析符号链接 / 大小写 / Windows `\\?\` 前缀。当前方向保守（误判为外部 → 跳过），不造成逃逸；若后续要支持符号链接工作区或 Windows 装机，建议在关键边界 `realpath` 后再比较。
- **N2（P3）性能**：`status`/`verify`/`drill` 对全量文件 stat / 哈希，属线性扫描；未见 O(n²) 大常数热点。大会话规模（200 会话 / 数百小文件）下可考虑清单缓存与批量 stat。
- **N3（P3）导入与检查点写并发窗口**：同一会话目录下导入与检查点落盘未加文件锁；导入按「已存在即跳过」，与现有不覆盖语义一致，窗口影响有限。
- **N4（P3）Content-Type 未校验**：导入请求只按 Body 解析，未拒绝 `content-type` 非 zip 的提交；坏包仍被 ZIP 结构 / 清单校验拦下。
