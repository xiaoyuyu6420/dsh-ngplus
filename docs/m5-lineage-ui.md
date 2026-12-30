# 0.3.0 · M5 二周目图谱 UI（会话头部入口 + 分叉树面板）

> 对应 PLAN §11.5 的 M5。上游数据面是 M4（`lineageRecord` / `lineageTree`，见 [m4-lineage.md](m4-lineage.md)）；
> 本里程碑只做展示与切换入口，不新增宿主 API，不改数据格式。

## 拍板口径（PLAN §11）

- 图谱**不做独立视图、不做通用会话白板**：只在会话头部标题旁挂一个 28px 的图标按钮，点开是一个悬浮面板。
- 面板里**不显示花费 / token 读数**；每条支线只显示：标签（优先 `summary`，其次会话标题，再退化「未命名」）、会话 id 前 8 位、
  「切在第 N 条（`atSeq`）」、「运行中」、「会话已不在」。
- 节点来自 `lineageTree({ sessionId })` 的连通块（祖先链 + 后代），按接口返回的（深度，id）顺序竖排；深度每层缩进 14px，
  当前会话加「当前」徽标并高亮底色。

## 挂载点与契约

- 槽位：`conversation.session.header.actions`，`kind: list`，`scope: session`，宿主注入 `sessionId`（`inject: ["sessionId"]`）。
- 0.4.0-rc.2 的宿主提示这个区域溢出会裁剪，所以面板和回退确认条一样走 `position: fixed` 的浮动层
  （`data-dsh-ngplus-float="1"`，z-index 1000），按触发按钮的 `getBoundingClientRect()` 定位：默认贴按钮下沿；底部放不下就翻到按钮上方；
  左右夹在视口内（`max-width: calc(100vw - 16px)`）。`resize` 与捕获阶段的 `scroll` 都会重新定位。
- 关面板：点面板外（`mousedown` 捕获，排除按钮与面板本身）、按 `Escape`、再点一次按钮。
- 切换会话：点非当前且存在的节点 → `ctx.uiWorkspace.openSession(node.id)`（同步）；`exists === false` 的节点不可点，只给提示；
  节点就是当前会话时直接收起面板。`openSession` 抛错时面板内以错误行提示，不把异常扔回宿主。
- 契约守卫：`check-runtime-contract.mjs` 新增 **C13**，对宿主 client bundle 静态断言槽位声明
  `"conversation.session.header.actions":{kind:`list`,scope:`session`}` 与头部 `renderSlot(\`conversation.session.header.actions\`, …)`；
  两端（0.3.0-rc.5 / 0.4.0-rc.2）均为 20/20 PASS。

## 交互细节

| 状态 | 表现 |
|---|---|
| 请求中 | 面板内「正在读取分叉记录…」 |
| 失败 | 错误行 + 「重试」按钮（重新调 `lineageTree`） |
| 只有当前会话（无分叉） | 「这条会话还没有分叉。在助手消息上回退或编辑重问时，会在这里多出一条支线。」 |
| 正常 | 节点列表 + 底注「点一个节点切过去；『切在第 N 条』是它从父会话分叉的事件位置。」 |
| 节点已删 | 读数里标「会话已不在」，点击只提示不切 |
| 会话运行中 | 读数里标「运行中」（来自 `ctx.sessions.list` 的 `running`） |

面板头部有「刷新」与「取消」；每次打开都重新拉一次 `lineageTree`，缓存只在面板打开期间存在。
整个组件包在既有的 `guardSlot` 错误边界里；另有 `mountedRef` 防止卸载后 setState。

## 文案与本地化

新增 14 个键（`ZH` / `EN` 内嵌对象 + `locale/zh.json` / `locale/en.json` 四处一致）：

`lineageOpen` / `lineageTitle` / `lineageLoading` / `lineageFailed` / `lineageRetry` / `lineageRefresh` / `lineageEmpty` /
`lineageCurrent` / `lineageForkAt` / `lineageMissing` / `lineageRunning` / `lineageOpenFailed` / `lineageHint` / `lineageUntitled`

文风：平实、口语、不带感叹号；中文「二周目图谱」，英文「NG+ graph」。

## 门禁

- `test-host --strict` 35/35（M5 未新增宿主逻辑）
- `check-client-static --strict` PASS（渲染降级冒烟覆盖 4 个槽位 × 5 种快照/缺 t 场景；新槽位在空 props / `sessionId:"smoke-session"` 下不抛）
- `check-runtime-contract` 20/20（新增 C13），两端一致
- `e2e-host` 20/20、`e2e-turn` 30/30、`e2e-archive` 48/48，两端一致
- 视觉：`docs/ui-preview.html?view=lineage&theme=light|dark`，截图 `assets/ui-preview/lineage-light.png`、`lineage-dark.png`

## 未做 / 留给后续

- 节点上的逐轮读数（token / 耗时 / 改动文件）归 M7；花费不显示（拍板）。
- 面板里的「从这里再切一次 / 删掉这条支线 / 恢复已归档支线」归 M6 归档治理。
- 图谱里跨多条祖先链的折线布局不做——连通块按深度缩进已够读，避免做成通用画布。

> 注：以上为对应里程碑验收时的数字；0.3.0 发布时基线：test-zip 27/27、test-host 54/54、契约 20/20、e2e-host 20/20、e2e-turn 44/44（0.3.0-rc.5）/42/42（0.4.0-rc.2）、e2e-archive 53/53。
