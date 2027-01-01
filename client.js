// Client half of @xiaoyuyu6420/dsh-ngplus (crash-hardened).
//
// Rendering contract: this plugin MUST NOT crash a host slot. Any uncaught
// throw inside a slot renderer makes DSH log `slot entry crashed in '<slot>'`
// and blank that slot entry. Every slot entry therefore goes through
// SlotErrorBoundary, every pure computation through safeCompute, every async
// flow through runGuarded, and every DOM touch through safeDom.
//
// 操作行挂在助手消息的官方操作行:槽 conversation.chat.assistant-actions
// (list/session,owner props `{ messageId }` = closing.finalNode.messageId),
// 由官方 MessageIconActions 以 extraActions 渲染在 👍👎/用量/时间 同一行,
// 用 CSS order:999 排到最末。节点查找认 data.finalNode.messageId(0.3.0 的
// assistant-step 没有 data.messageId;0.3.1 的失败即因按 data.messageId 找不到)。
// open via `uiWorkspace.openSession`, archive via `workspaces.archiveSession({ sessionId })`,
// prompt via `session.prompt([{ type: "text", text }], "queue")`,
// create accepts `{ workspaceId }` or `{ cwd }`.
window.__ModuleLoader__.load({
  id: "@xiaoyuyu6420/dsh-ngplus",
  factory(require) {
    const React = require("react");
    const { useState, useEffect, useRef, useCallback, Component } = React;
    const h = React.createElement;
    // Host header/content have independent stacking contexts. A real body portal,
    // like the host's own menus, prevents a fixed child being painted below tabs.
    let ReactDOM = null;
    try { ReactDOM = require("react-dom"); } catch { /* old/minimal host */ }
    function inOverlay(node) {
      if (typeof ReactDOM?.createPortal === "function" && typeof document !== "undefined" && document.body) {
        return ReactDOM.createPortal(node, document.body);
      }
      return node;
    }
    function overlayPosition(anchor, panel, align = "left") {
      const r = anchor.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      const w = Math.min(panel.offsetWidth || 340, vw - 16);
      const h = Math.min(panel.offsetHeight || 40, vh - 16);
      const desiredLeft = align === "right" ? r.right - w : r.left;
      const below = r.bottom + 6, above = r.top - h - 6;
      const desiredTop = below + h <= vh - 8 ? below : (above >= 8 ? above : below);
      return {left:Math.round(Math.max(8, Math.min(desiredLeft, vw - w - 8))), top:Math.round(Math.max(8, Math.min(desiredTop, vh - h - 8)))};
    }
    function observeOverlay(panel, place) {
      if (typeof ResizeObserver !== "function" || !panel) return () => {};
      const observer = new ResizeObserver(place);
      observer.observe(panel);
      return () => observer.disconnect();
    }

    const NS = "dsh-ngplus";

    const ZH = {
      rollback: "回退到此",
      rollbackConfirm: "确认回退？将从这条提问之前分叉新会话，原会话移入归档",
      rollbackBusy: "回退中…",
      rollbackPreviewChecking: "正在检查工作区改动…",
      rollbackPreview: "将还原 {restored} 个文件，删除 {deleted} 个",
      rollbackPreviewPartial: "将还原 {restored} 个文件，删除 {deleted} 个（{skipped} 个跳过）",
      rollbackPreviewNone: "本会话没有可还原的文件记录",
      rollbackPreviewNothing: "工作区与检查点一致，无需还原",
      rollbackPreviewFailed: "无法预览文件改动：{message}",
      diffToggle: "查看将改动的文件（{count}）",
      diffHide: "收起改动",
      diffMore: "还有 {count} 个文件没列出",
      diffActionModify: "修改",
      diffActionAdd: "新增",
      diffActionDelete: "删除",
      diffActionSkip: "跳过",
      diffSkipTooLarge: "文件太大，没法自动还原",
      diffSkipNoContent: "缺少当时的内容，回退时会跳过",
      diffBinary: "二进制文件，不显示逐行差异",
      diffTooLarge: "文件太大，不显示逐行差异",
      diffUnavailable: "读不到内容，无法生成差异",
      diffTruncated: "差异太长，已截断",
      diffClickHint: "点开看逐行差异",
      govTitle: "归档会话",
      govHint: "回退时被归档的旧会话列在这里；删除会先进回收站，之后还能还原。",
      govSearchPlaceholder: "搜索摘要、会话 id、目录…",
      govRefresh: "刷新",
      govCount: "{count} 条",
      govLoading: "正在读取归档会话…",
      govFailed: "读取归档列表失败：{message}",
      govActionFailed: "操作失败：{message}",
      govUnsupported: "当前宿主没有提供归档清单，这一步只能去宿主侧操作。",
      govEmpty: "没有归档的会话。回退时会自动把旧会话收在这里。",
      govNoMatch: "没有匹配的会话。",
      govRestore: "取消归档",
      govOpen: "打开",
      govDelete: "删除",
      govDeleteBlocked: "有子分支",
      govDeleteConfirm: "确认删除",
      govDeleting: "删除中…",
      govCancel: "取消",
      govDeleted: "已删除并放进回收站。",
      govUnarchived: "已取消归档。",
      govParent: "父会话 {id}",
      govChildren: "下面挂着 {count} 条分叉",
      govRecycleTitle: "回收站",
      govRecycleHint: "删除的会话会在这里保留 {days} 天，到期自动清掉；也可以手动清空。",
      govRecycleEmpty: "回收站是空的。",
      govRecycleRestore: "还原",
      govRecyclePurge: "彻底清除",
      govPurgeConfirm: "确认彻底清除？",
      govRecyclePurgeAll: "清空回收站",
      govPurgeAllConfirm: "确认清空？",
      govRecycleRestored: "已把会话文件还原回原位置。",
      govRecyclePurged: "已清除。",
      govExpires: "{date} 到期",
      govRecycleNoArtifact: "没有保存会话文件",
      rollbackDone: "已回退：还原 {restored} 个文件，删除 {deleted} 个",
      rollbackPartial: "已回退：还原 {restored} 个文件，删除 {deleted} 个（{skipped} 个跳过）",
      rollbackNone: "已回退（本会话没有可还原的文件记录）",
      rollbackUnchanged: "已回退（工作区没有需要还原的改动）",
      restoreFailed: "对话已回退，但工作区文件还原失败：{message}",
      restoreFiles: "同时还原工作区文件",
      forkFailed: "创建子会话失败",
      edit: "修改并重发",
      editPlaceholder: "修改这条提问…",
      editRollback: "回退到这条提问之前（不勾选＝直接发送）",
      editConfirm: "确认",
      sendFailed: "发送失败",
      editBusy: "处理中…",
      regenerate: "重新生成（保留文件）",
      regenerateFailed: "重新生成失败",
      copyMarkdown: "复制本轮问答为 Markdown",
      copyDone: "已复制",
      copyFailed: "复制失败",
      star: "收藏这条消息",
      starRemove: "取消收藏",
      continueBtn: "继续",
      continueText: "继续",
      continueFailed: "发送「继续」失败",
      history: "输入历史",
      historyEmpty: "暂无历史",
      historyLoading: "正在读取输入历史…",
      historyUnavailable: "暂时无法读取历史，请重试",
      historySearchPlaceholder: "搜索输入内容…",
      historyCountHint: "共 {count} 条 · 当前显示 {shown} 条",
      historyNoMatch: "没有匹配的输入历史。",
      historyExport: "导出历史",
      historyExportHint: "下面是当前历史输入的 JSON，可手动复制，或点「复制」",
      phrasePanel: "常用提示词",
      phraseEdit: "编辑",
      phraseSave: "保存",
      phraseEmpty: "暂无短语，点「新增」添加",
      phraseHint: "每行一条短语",
      phraseExport: "导出片段",
      phraseImport: "导入片段",
      phraseCopy: "复制",
      phraseCopied: "片段正文已复制。",
      phraseExportHint: "下面是当前片段的 JSON，可手动复制，或点「复制」",
      phraseImportHint: "粘贴 JSON 数组，或每行一条：标题 | 内容",
      phraseImportEmpty: "先粘贴要导入的内容。",
      phraseImportBadJson: "内容既不是 JSON 数组，也没法按纯文本解析。",
      phraseImportNoValid: "没有可导入的有效条目。",
      phraseImportDone: "已导入 {added} 条；跳过重复 {dups} 条，超出上限丢弃 {dropped} 条。",
      starred: "收藏的消息",
      starredEmpty: "暂无收藏",
      starTurn: "第 {turn} 轮",
      cancel: "取消",
      confirm: "确认",
      errorPrefix: "操作失败：",
      mood: "状态",
      quickMenu: "快捷",
      quickMenuTitle: "快捷工具：提示词 / 历史 / 收藏 / 休息提醒",
      quickBack: "返回",
      quickActions: "自定义快捷动作",
      quickActionsEmpty: "还没有自定义动作；点「编辑动作」添加，每行一条：名称 = 要发送的内容",
      quickActionsHint: "每行一条：名称 = 要发送的内容",
      quickActionsEdit: "编辑动作",
      quickActionsRunFailed: "发送失败，请再试一次",
      actionExport: "导出动作",
      actionImport: "导入动作",
      actionExportHint: "下面是当前动作的 JSON，可手动复制，或点「复制」",
      actionImportHint: "粘贴 JSON 数组（或 { \"actions\": [...] }），或每行一条：名称 = 内容",
      actionImportEmpty: "先粘贴要导入的内容。",
      actionImportBadJson: "内容既不是 JSON 数组，也没法按纯文本解析。",
      actionImportNoValid: "没有可导入的有效条目。",
      actionImportDone: "已导入 {added} 条；跳过重复 {dups} 条，超长截断 {truncated} 条，超出上限丢弃 {dropped} 条。",
      actionCountHint: "已配置 {count} / {limit}",
      favoriteAll: "跨会话收藏",
      favoriteItem: "{sid} · 第 {turn} 轮",
      favoriteRemove: "移除收藏",
      favoriteClickHint: "点一下填入当前输入框",
      favSearchPlaceholder: "搜索标题、摘要、会话 id…",
      favNoMatch: "没有匹配的收藏。",
      favExport: "导出收藏",
      favImport: "导入收藏",
      favExportHint: "下面是当前收藏的 JSON，可手动复制，或点「复制」",
      favImportHint: "粘贴 JSON 数组（或 { \"favorites\": [...] }），或每行一条收藏",
      favImportEmpty: "先粘贴要导入的内容。",
      favImportBadJson: "内容既不是 JSON 数组，也没法按纯文本解析。",
      favImportNoValid: "没有可导入的有效条目。",
      favImportDone: "已导入 {added} 条；跳过重复 {dups} 条，超长截断 {truncated} 条，超出上限丢弃 {dropped} 条。",
      favCountHint: "已收藏 {count} / {limit}",
      phraseSearchPlaceholder: "搜索标题、正文、标签…",
      phraseNoMatch: "没有匹配的提示词。",
      phraseAdd: "新增",
      phraseTitleLabel: "标题",
      phraseTextLabel: "内容",
      phraseTagLabel: "标签（逗号分隔）",
      phraseTagPlaceholder: "如：写作、润色、代码",
      phraseRemove: "删除这条提示词",
      phraseAddDup: "这条提示词已经存在。",
      phraseAddLimit: "已达 50 条上限，先删几条再新增。",
      favToPhrase: "存为片段",
      favToPhraseDone: "已存为提示词片段。",
      favToPhraseFallbackTitle: "收藏片段",
      favCopied: "收藏正文已复制。",
      phraseTagAll: "全部",
      phraseSortLabel: "排序",
      phraseSortDefault: "默认",
      phraseSortRecent: "最近使用",
      phraseSortMost: "最常用",
      phraseUsedCount: "已用 {count} 次",
      phraseStatsClear: "清空使用统计",
      phraseStatsClearConfirm: "确认清空？",
      phraseStatsCleared: "使用统计已清空。",
      phraseTitleHint: "每行一条；可写成「标题 | 内容」，不写标题就取开头几个字",
      restReminder: "休息提醒",
      exportSession: "导出会话为 Markdown",
      exportSessionEmpty: "这个会话还没有可导出的对话。",
      exportSessionDone: "已导出 {turns} 轮对话，看浏览器下载。",
      exportSessionDoneTruncated: "已导出 {turns} 轮对话（内容较长，已截断）。",
      exportSessionFailed: "导出失败：",
      restOn: "开",
      restOff: "关",
      "mood.cheer1": "这轮结束啦，辛苦 ☕",
      "mood.cheer2": "搞定 ✨ 继续加油",
      "mood.cheer3": "稳稳的，挺好 🌿",
      "mood.cheer4": "想换个方向？点 ↶ 就能回退",
      "mood.rest1": "已经忙了一阵，起来走走 🧋",
      "mood.rest2": "喝口水，看看远处 🌿",
      arcSummary: "会话时间机器：回退 · 存档 · 快捷菜单",
      arcTitle: "存档",
      arcHint: "把会话、设置和技能存一份在本地；可以校验、演练、只找回其中一条会话。",
      arcDir: "数据目录",
      arcStats: "存档 {archives} 份（{size}）；检查点 {sessions} 个会话（{cpSize}）",
      arcEnable: "启用存档模块（关闭后不写入新存档）",
      arcAuto: "定时备份（只备二周目自有数据）",
      arcAutoEvery: "每 {h} 小时",
      arcAutoNext: "下次定时备份：{time}",
      arcAutoLast: "上次成功：{time}",
      arcAutoFailed: "上次定时备份失败，已自动重试 {n} 次",
      arcBackup: "立即备份",
      arcRefresh: "刷新",
      arcBusy: "处理中…",
      arcEmpty: "还没有存档。点「立即备份」把会话、设置和技能存一份。",
      arcSearchPlaceholder: "搜索标题、编号…",
      arcSearchCount: "显示 {shown} / 共 {total} 份存档",
      arcSearchEmpty: "没有匹配的存档。",
      arcSearchClear: "清空搜索",
      arcCreated: "已备份：{sessions} 个会话，{files} 个文件，{size}",
      arcCreatedPruned: "已备份：{sessions} 个会话，{files} 个文件，{size}；并按保留份数清理了 {pruned} 份旧存档",
      arcVerify: "校验",
      arcDrill: "演练",
      arcSessionsBtn: "会话",
      arcDelete: "删除",
      arcConfirmDelete: "确认删除？",
      arcCancel: "取消",
      arcVerifyOk: "校验通过：{files} 个文件都在，内容一致",
      arcVerifyBad: "校验失败：缺失 {missing} 个，内容不一致 {mismatched} 个",
      arcVerifyAll: "全部校验",
      arcVerifyAllOk: "{total} 份存档全部完好",
      arcVerifyAllBad: "{bad}/{total} 份存档有问题：{detail}",
      arcVerifyTruncated: "（存档太多，只校验了前 {count} 份）",
      arcBadgeOk: "校验通过",
      arcBadgeBad: "未通过",
      arcManifestBad: "清单损坏 · 已禁止找回",
      arcDrillOk: "演练通过：{sessions} 个会话、{files} 个文件解到临时目录逐份校验后已清理",
      arcDrillBad: "演练失败：{count} 个文件没通过校验",
      arcRestore: "找回",
      arcConfirmRestore: "确认找回？",
      arcRestoreOk: "已找回这条会话（{files} 个文件）。重开会话列表就能看到它。",
      arcDetailTitle: "存档内容",
      arcDetailSessions: "会话（{count}）",
      arcDetailSettings: "设置：{list}",
      arcDetailSettingsNone: "设置：无",
      arcDetailSkills: "技能：{count} 个文件",
      arcDetailNone: "这份存档里没有会话",
      arcDetailClose: "收起",
      arcErrorPrefix: "操作失败：",
      arcLoadFailed: "读不到存档状态",
      arcCoinstall: "检测到同一个 profile 里还装着 dsh-rewind：为避免出现两套一样的回退按钮，二周目的回退和快捷菜单已暂停，也不会重复写检查点。想用二周目，请在插件管理里停用或卸载 dsh-rewind 后重启；只用 dsh-rewind 的话，卸载二周目即可。",
      arcExport: "导出 ZIP",
      arcExportBusy: "正在打包…",
      arcExportDone: "已开始下载导出包，里面是二周目自己的数据",
      arcExportFailed: "导出失败：{message}",
      arcImport: "导入 ZIP",
      arcImportBusy: "正在读取…",
      arcImportPreview: "包里共 {files} 个文件（{sessions} 个会话检查点、{archives} 份存档，{size}）：将写入 {willWrite} 个，跳过已存在的 {skipped} 个",
      arcImportConfirm: "确认导入",
      arcImportCancel: "取消",
      arcImportDone: "导入完成：写入 {written} 个文件，跳过 {skipped} 个已存在的文件",
      arcImportFailed: "导入失败：{message}",
      arcTransferTimeout: "请求超时，请重试",
      arcTransferHint: "导出包只含二周目自己的数据（存档、检查点、分叉映射、配置），不含宿主会话日志；导入不覆盖已有文件。",
      lineageOpen: "二周目图谱",
      lineageTitle: "二周目图谱",
      lineageLoading: "正在读取分叉记录…",
      lineageFailed: "读取失败：{message}",
      lineageRetry: "重试",
      lineageRefresh: "刷新",
      lineageEmpty: "还没有分叉记录。用「回退到此」重开一次，这里会多出一条分支。",
      lineageCurrent: "当前",
      lineageForkAt: "切在第 {seq} 条",
      lineageMissing: "会话已不在",
      lineageRunning: "运行中",
      lineageOpenFailed: "切换失败：{message}",
      lineageHint: "点节点切换会话",
      timelineTab: "轮次读数",
      lineageTab: "分叉图谱",
      timelineLoading: "正在读取轮次…",
      timelineEmpty: "这个会话还没有可读的轮次。",
      timelineFailed: "读不出来：{message}",
      timelineRetry: "重试",
      timelineTurn: "第 {n} 轮",
      timelineDuration: "耗时 {v}",
      timelineTokens: "入 {input} · 出 {output}",
      timelineTokensExtra: "缓存读 {read} · 推理 {reasoning}",
      timelineNoUsage: "token 未上报",
      timelineChanged: "改动 {n} 个文件",
      timelineNoFiles: "无改动文件",
      compareTab: "分支对比",
      comparePick: "选择两条分支对比",
      compareCancelPick: "取消选择",
      compareStart: "对比选中的两条（{n}/2）",
      compareLoading: "正在读取两条分支…",
      compareFailed: "对比失败：{message}",
      comparePartialNote: "其中一条分支读取失败，成功侧的读数已保留",
      compareSideFailed: "这条分支读不出来：{message}",
      compareSideEmpty: "这条分支没有可对比的轮次",
      compareBlind: "盲选模式：先不显示哪条是哪条，看完回答再揭晓",
      compareReveal: "揭晓是哪条",
      compareBlindAgain: "重新遮住",
      compareSideA: "分支 A",
      compareSideB: "分支 B",
      compareAdopt: "采用这条作主线",
      compareAdoptFailed: "切换失败：{message}",
      compareShared: "前 {n} 轮提问相同",
      compareDiverge: "从第 {n} 轮开始不同",
      compareIdentical: "两条会话当前记录一致，没有分叉后的新内容",
      compareUsageLine: "{turns} 轮 · 入 {input} · 出 {output} · 耗时 {dur} · 改动 {files}",
      compareUsageNoTokens: "{turns} 轮 · token 未上报 · 耗时 {dur} · 改动 {files}",
      compareUsagePartial: "{turns} 轮（{missing} 轮 token 未上报） · 入 {input} · 出 {output} · 耗时 {dur} · 改动 {files}",
      compareTurnMeta: "耗时 {dur} · 入 {input} / 出 {output} · 改动 {files}",
      compareTurnNoTokens: "耗时 {dur} · token 未上报 · 改动 {files}",
      comparePickHint: "点节点选择两条要对比的分支（最多两条）",
      comparePickBad: "请选择两条不同的分支",
      comparePrompt: "问",
      compareReply: "答",
      compareEmpty: "（这一轮没有文本）",
      compareBack: "返回图谱",
      comparePicked: "已选",
      cmpReportExport: "导出对比报告",
      cmpReportHint: "下面是当前对比的 Markdown 报告，可复制，或下载 .md 留档分享",
      cmpReportDownload: "下载 .md",
      cmpReportBlindLock: "先揭晓两条分支，再导出对比报告",
      cmpReportFailed: "报告导出失败：{message}",
      cmpReportTitle: "分支对比报告",
      cmpReportMetaTime: "生成时间",
      cmpReportMetaLeft: "左侧会话",
      cmpReportMetaRight: "右侧会话",
      cmpReportMetaRelation: "关系",
      cmpReportRelationLeftParent: "左是右的父会话",
      cmpReportRelationRightParent: "右是左的父会话",
      cmpReportRelationUnknown: "未标注",
      cmpReportRelationAtSeq: "分叉于第 {n} 轮",
      cmpReportMetaIdentical: "逐字相同",
      cmpReportMetaShared: "共同轮数",
      cmpReportMetaDiverge: "分叉轮",
      cmpReportSectionReadings: "读数",
      cmpReportSectionTurns: "分叉后逐轮内容",
      cmpReportColTurns: "轮数",
      cmpReportColDuration: "耗时 ms",
      cmpReportColInput: "入 token",
      cmpReportColOutput: "出 token",
      cmpReportColFiles: "改动文件",
      cmpReportNoUsage: "token 未上报",
      cmpReportNoTokensUnit: "轮未上报 token",
      cmpReportSideLeft: "左侧",
      cmpReportSideRight: "右侧",
      cmpReportAsk: "问",
      cmpReportAnswer: "答",
      cmpReportEmpty: "（空）",
      cmpReportTruncated: "报告内容较长，已截断。",
      cmpReportTurnNo: "第 {n} 轮",
      cmpReportSideFailed: "这条分支读取失败，无读数",
      cmpReportNoContent: "这一侧没有分叉后的新内容",
      cmpReportYes: "是",
      cmpReportNo: "否",
      lineageUntitled: "未命名会话",
    };
    const EN = {
      rollback: "Roll back here",
      rollbackConfirm: "Confirm rollback? A new session will be forked before this question and the current one archived",
      rollbackBusy: "Rolling back…",
      rollbackPreviewChecking: "Checking workspace changes…",
      rollbackPreview: "Will restore {restored} files and delete {deleted}",
      rollbackPreviewPartial: "Will restore {restored} files and delete {deleted} ({skipped} skipped)",
      rollbackPreviewNone: "No restorable file records for this session",
      rollbackPreviewNothing: "Workspace matches the checkpoint — nothing to restore",
      rollbackPreviewFailed: "Could not preview file changes: {message}",
      diffToggle: "Review changes ({count})",
      diffHide: "Hide changes",
      diffMore: "{count} more files not listed",
      diffActionModify: "modify",
      diffActionAdd: "add",
      diffActionDelete: "delete",
      diffActionSkip: "skip",
      diffSkipTooLarge: "too large to be restored automatically",
      diffSkipNoContent: "content was not saved; will be skipped",
      diffBinary: "binary file — no line diff",
      diffTooLarge: "file too large for a line diff",
      diffUnavailable: "could not read content for a diff",
      diffTruncated: "diff truncated",
      diffClickHint: "Click to see the line diff",
      govTitle: "Archived sessions",
      govHint: "Old sessions archived by rollbacks are listed here. Deleting moves them to the recycle bin first, so you can still restore them.",
      govSearchPlaceholder: "Search summary, session id, folder…",
      govRefresh: "Refresh",
      govCount: "{count}",
      govLoading: "Loading archived sessions…",
      govFailed: "Could not load the archived list: {message}",
      govActionFailed: "Action failed: {message}",
      govUnsupported: "This host does not expose its archived list; manage archived sessions on the host side.",
      govEmpty: "No archived sessions yet. A rollback will move the old session here.",
      govNoMatch: "No matching sessions.",
      govRestore: "Unarchive",
      govOpen: "Open",
      govDelete: "Delete",
      govDeleteBlocked: "Has branches",
      govDeleteConfirm: "Delete?",
      govDeleting: "Deleting…",
      govCancel: "Cancel",
      govDeleted: "Deleted and moved to the recycle bin.",
      govUnarchived: "Unarchived.",
      govParent: "parent {id}",
      govChildren: "{count} branches below",
      govRecycleTitle: "Recycle bin",
      govRecycleHint: "Deleted sessions stay here for {days} days, then get cleaned up. You can also empty it by hand.",
      govRecycleEmpty: "The recycle bin is empty.",
      govRecycleRestore: "Restore",
      govRecyclePurge: "Purge",
      govPurgeConfirm: "Purge for good?",
      govRecyclePurgeAll: "Empty recycle bin",
      govPurgeAllConfirm: "Empty it?",
      govRecycleRestored: "Session file restored to its original place.",
      govRecyclePurged: "Purged.",
      govExpires: "expires {date}",
      govRecycleNoArtifact: "no session file saved",
      rollbackDone: "Rolled back: restored {restored} files, deleted {deleted}",
      rollbackPartial: "Rolled back: restored {restored}, deleted {deleted} ({skipped} skipped)",
      rollbackNone: "Rolled back (no restorable file records for this session)",
      rollbackUnchanged: "Rolled back (no workspace changes to restore)",
      restoreFailed: "Conversation rolled back, but restoring workspace files failed: {message}",
      restoreFiles: "Also restore workspace files",
      forkFailed: "Failed to create the forked session",
      edit: "Edit & resend",
      editPlaceholder: "Edit this question…",
      editRollback: "Roll back to before this question (unchecked = send as-is)",
      editConfirm: "Confirm",
      sendFailed: "Send failed",
      editBusy: "Working…",
      regenerate: "Regenerate (keep files)",
      regenerateFailed: "Regenerate failed",
      copyMarkdown: "Copy this turn as Markdown",
      copyDone: "Copied",
      copyFailed: "Copy failed",
      star: "Star this message",
      starRemove: "Unstar",
      continueBtn: "Continue",
      continueText: "Continue",
      continueFailed: "Sending “continue” failed",
      history: "Input history",
      historyEmpty: "No history",
      historyLoading: "Loading input history…",
      historyUnavailable: "History unavailable; please retry",
      historySearchPlaceholder: "Search input text…",
      historyCountHint: "{count} total · {shown} shown",
      historyNoMatch: "No matching history entries.",
      historyExport: "Export history",
      historyExportHint: "JSON for the current history below; copy it manually or hit Copy",
      phrasePanel: "Saved prompts",
      phraseEdit: "Edit",
      phraseSave: "Save",
      phraseEmpty: "No saved prompts — click Add to create one",
      phraseHint: "One prompt per line",
      phraseExport: "Export phrases",
      phraseImport: "Import phrases",
      phraseCopy: "Copy",
      phraseCopied: "Prompt text copied.",
      phraseExportHint: "JSON for the current phrases below; copy it manually or hit Copy",
      phraseImportHint: "Paste a JSON array, or one line per phrase: title | text",
      phraseImportEmpty: "Paste something to import first.",
      phraseImportBadJson: "Not a JSON array, and it could not be parsed as plain text.",
      phraseImportNoValid: "No valid entries found.",
      phraseImportDone: "Imported {added}; skipped {dups} duplicates, dropped {dropped} over the limit.",
      starred: "Starred messages",
      starredEmpty: "No starred messages",
      starTurn: "Turn {turn}",
      cancel: "Cancel",
      confirm: "Confirm",
      errorPrefix: "Failed: ",
      mood: "Status",
      quickMenu: "Quick",
      quickMenuTitle: "Quick tools: prompts / history / stars / rest reminder",
      quickBack: "Back",
      quickActions: "Custom quick actions",
      quickActionsEmpty: "No custom actions yet. Click Edit to add one per line: name = text to send",
      quickActionsHint: "One per line: name = text to send",
      quickActionsEdit: "Edit actions",
      quickActionsRunFailed: "Could not send — try again",
      actionExport: "Export actions",
      actionImport: "Import actions",
      actionExportHint: "JSON for the current actions below; copy it manually or hit Copy",
      actionImportHint: "Paste a JSON array (or { \"actions\": [...] }), or one action per line: name = text",
      actionImportEmpty: "Paste something to import first.",
      actionImportBadJson: "Not a JSON array, and it could not be parsed as plain text.",
      actionImportNoValid: "No valid entries found.",
      actionImportDone: "Imported {added}; skipped {dups} duplicates, truncated {truncated} over the length limit, dropped {dropped} over the limit.",
      actionCountHint: "{count} / {limit} actions",
      favoriteAll: "Favorites across sessions",
      favoriteItem: "{sid} · turn {turn}",
      favoriteRemove: "Remove favorite",
      favoriteClickHint: "Click to insert into the current composer",
      favSearchPlaceholder: "Search title, summary, session id…",
      favNoMatch: "No matching favorites.",
      favExport: "Export favorites",
      favImport: "Import favorites",
      favExportHint: "JSON for the current favorites below; copy it manually or hit Copy",
      favImportHint: "Paste a JSON array (or { \"favorites\": [...] }), or one favorite per line",
      favImportEmpty: "Paste something to import first.",
      favImportBadJson: "Not a JSON array, and it could not be parsed as plain text.",
      favImportNoValid: "No valid entries found.",
      favImportDone: "Imported {added}; skipped {dups} duplicates, truncated {truncated} over the length limit, dropped {dropped} over the limit.",
      favCountHint: "{count} / {limit} favorites",
      phraseSearchPlaceholder: "Search title, text, tags…",
      phraseNoMatch: "No matching prompts.",
      phraseAdd: "Add",
      phraseTitleLabel: "Title",
      phraseTextLabel: "Text",
      phraseTagLabel: "Tags (comma separated)",
      phraseTagPlaceholder: "e.g. writing, polish, code",
      phraseRemove: "Remove this prompt",
      phraseAddDup: "This prompt already exists.",
      phraseAddLimit: "The 50-prompt limit is reached — remove some first.",
      favToPhrase: "Save as prompt",
      favToPhraseDone: "Saved as a prompt.",
      favToPhraseFallbackTitle: "Favorite prompt",
      favCopied: "Favorite message copied.",
      phraseTagAll: "All",
      phraseSortLabel: "Sort",
      phraseSortDefault: "Default",
      phraseSortRecent: "Recent",
      phraseSortMost: "Most used",
      phraseUsedCount: "Used {count}×",
      phraseStatsClear: "Clear usage stats",
      phraseStatsClearConfirm: "Clear it?",
      phraseStatsCleared: "Usage stats cleared.",
      phraseTitleHint: "One per line; use 'title | text', or leave the title out to use the beginning of the text",
      restReminder: "Rest reminder",
      exportSession: "Export session as Markdown",
      exportSessionEmpty: "This session has no messages to export yet.",
      exportSessionDone: "Exported {turns} turns — check your downloads.",
      exportSessionDoneTruncated: "Exported {turns} turns (truncated because the session is long).",
      exportSessionFailed: "Export failed: ",
      restOn: "On",
      restOff: "Off",
      "mood.cheer1": "That turn's done — nice work ☕",
      "mood.cheer2": "Done ✨ keep going",
      "mood.cheer3": "Smooth 🌿",
      "mood.cheer4": "Want a do-over? Hit ↶ to rewind",
      "mood.rest1": "You've been at it a while — stretch 🧋",
      "mood.rest2": "Water break, look away for a bit 🌿",
      arcSummary: "A time machine for sessions: rewind · archive · quick menu",
      arcTitle: "Archive",
      arcHint: "Keep a local copy of sessions, settings and skills; verify it, run a drill, or bring back a single session.",
      arcDir: "Data directory",
      arcStats: "{archives} archives ({size}); checkpoints for {sessions} sessions ({cpSize})",
      arcEnable: "Enable the archive module (no new archives are written when off)",
      arcAuto: "Scheduled backup (NG+ own data only)",
      arcAutoEvery: "every {h}h",
      arcAutoNext: "Next scheduled backup: {time}",
      arcAutoLast: "Last success: {time}",
      arcAutoFailed: "Last scheduled backup failed (retried {n}x)",
      arcBackup: "Back up now",
      arcRefresh: "Refresh",
      arcBusy: "Working…",
      arcEmpty: "No archives yet. Hit “Back up now” to save sessions, settings and skills.",
      arcSearchPlaceholder: "Search title, id…",
      arcSearchCount: "Showing {shown} of {total} archives",
      arcSearchEmpty: "No matching archives.",
      arcSearchClear: "Clear search",
      arcCreated: "Archived: {sessions} sessions, {files} files, {size}",
      arcCreatedPruned: "Archived: {sessions} sessions, {files} files, {size}; pruned {pruned} old archives to stay within the retention limit",
      arcVerify: "Verify",
      arcDrill: "Drill",
      arcSessionsBtn: "Sessions",
      arcDelete: "Delete",
      arcConfirmDelete: "Confirm delete?",
      arcCancel: "Cancel",
      arcVerifyOk: "Verified: all {files} files are present and match",
      arcVerifyBad: "Verification failed: {missing} missing, {mismatched} mismatched",
      arcVerifyAll: "Verify all",
      arcVerifyAllOk: "All {total} archives verified",
      arcVerifyAllBad: "{bad}/{total} archives have issues: {detail}",
      arcVerifyTruncated: "(too many archives; only the first {count} were checked)",
      arcBadgeOk: "Verified",
      arcBadgeBad: "Failed",
      arcManifestBad: "Manifest damaged · restore blocked",
      arcDrillOk: "Drill passed: {sessions} sessions / {files} files extracted to a temp dir, re-checked and cleaned up",
      arcDrillBad: "Drill failed: {count} files did not verify",
      arcRestore: "Restore",
      arcConfirmRestore: "Confirm restore?",
      arcRestoreOk: "Restored the session ({files} files). Reopen the session list to see it.",
      arcDetailTitle: "Archive contents",
      arcDetailSessions: "Sessions ({count})",
      arcDetailSettings: "Settings: {list}",
      arcDetailSettingsNone: "Settings: none",
      arcDetailSkills: "Skills: {count} files",
      arcDetailNone: "This archive has no sessions",
      arcDetailClose: "Close",
      arcErrorPrefix: "Failed: ",
      arcLoadFailed: "Could not read the archive status",
      arcCoinstall: "dsh-rewind is installed in the same profile: to avoid showing two identical rollback buttons, NG+ has paused its rewind and quick menu and will not record checkpoints. To use NG+, disable or uninstall dsh-rewind and restart; if you only need dsh-rewind, uninstall NG+.",
      arcExport: "Export ZIP",
      arcExportBusy: "Packing…",
      arcExportDone: "Export download started — it contains NG+'s own data only",
      arcExportFailed: "Export failed: {message}",
      arcImport: "Import ZIP",
      arcImportBusy: "Reading…",
      arcImportPreview: "{files} files in this archive ({sessions} session checkpoints, {archives} backups, {size}): {willWrite} will be written, {skipped} already exist and will be skipped",
      arcImportConfirm: "Import",
      arcImportCancel: "Cancel",
      arcImportDone: "Import finished: {written} files written, {skipped} existing files skipped",
      arcImportFailed: "Import failed: {message}",
      arcTransferTimeout: "Request timed out, please retry",
      arcTransferHint: "The export contains only NG+'s own data (archives, checkpoints, branch map, config), never host session logs. Importing never overwrites existing files.",
      lineageOpen: "NG+ graph",
      lineageTitle: "NG+ graph",
      lineageLoading: "Reading branches…",
      lineageFailed: "Could not load: {message}",
      lineageRetry: "Retry",
      lineageRefresh: "Refresh",
      lineageEmpty: "No branches yet. Rewind to a question once and a branch will show up here.",
      lineageCurrent: "Current",
      lineageForkAt: "cut after event {seq}",
      lineageMissing: "session is gone",
      lineageRunning: "running",
      lineageOpenFailed: "Could not switch: {message}",
      lineageHint: "Click a node to switch",
      timelineTab: "Turn readings",
      lineageTab: "Branch graph",
      timelineLoading: "Reading turns…",
      timelineEmpty: "No turns to show yet.",
      timelineFailed: "Could not read: {message}",
      timelineRetry: "Retry",
      timelineTurn: "Turn {n}",
      timelineDuration: "took {v}",
      timelineTokens: "in {input} · out {output}",
      timelineTokensExtra: "cache read {read} · reasoning {reasoning}",
      timelineNoUsage: "token usage not reported",
      timelineChanged: "{n} files changed",
      timelineNoFiles: "No files changed",
      compareTab: "Branch compare",
      comparePick: "Compare two branches",
      compareCancelPick: "Cancel selection",
      compareStart: "Compare selected ({n}/2)",
      compareLoading: "Reading both branches…",
      compareFailed: "Compare failed: {message}",
      comparePartialNote: "One branch failed to load; the successful side's readings are kept",
      compareSideFailed: "Could not read this branch: {message}",
      compareSideEmpty: "This branch has no turns to compare",
      compareBlind: "Blind mode: the branch labels stay hidden until you reveal them",
      compareReveal: "Reveal branches",
      compareBlindAgain: "Hide again",
      compareSideA: "Branch A",
      compareSideB: "Branch B",
      compareAdopt: "Adopt as main branch",
      compareAdoptFailed: "Could not switch: {message}",
      compareShared: "First {n} prompts are identical",
      compareDiverge: "Diverges from turn {n}",
      compareIdentical: "Both sessions currently have identical records — nothing diverged yet",
      compareUsageLine: "{turns} turns · in {input} · out {output} · took {dur} · {files} files changed",
      compareUsageNoTokens: "{turns} turns · token usage not reported · took {dur} · {files} files changed",
      compareUsagePartial: "{turns} turns ({missing} without token usage) · in {input} · out {output} · took {dur} · {files} files changed",
      compareTurnMeta: "took {dur} · in {input} / out {output} · {files} files changed",
      compareTurnNoTokens: "took {dur} · token usage not reported · {files} files changed",
      comparePickHint: "Click nodes to pick two branches to compare (max 2)",
      comparePickBad: "Pick two different branches",
      comparePrompt: "Q",
      compareReply: "A",
      compareEmpty: "(no text in this turn)",
      compareBack: "Back to graph",
      comparePicked: "Picked",
      cmpReportExport: "Export compare report",
      cmpReportHint: "Markdown report of this comparison below; copy it, or download the .md to keep and share",
      cmpReportDownload: "Download .md",
      cmpReportBlindLock: "Reveal the two branches before exporting the report",
      cmpReportFailed: "Could not export the report: {message}",
      cmpReportTitle: "Branch compare report",
      cmpReportMetaTime: "Generated at",
      cmpReportMetaLeft: "Left session",
      cmpReportMetaRight: "Right session",
      cmpReportMetaRelation: "Relation",
      cmpReportRelationLeftParent: "Left is the parent of the right",
      cmpReportRelationRightParent: "Right is the parent of the left",
      cmpReportRelationUnknown: "Not recorded",
      cmpReportRelationAtSeq: "forked at turn {n}",
      cmpReportMetaIdentical: "Identical records",
      cmpReportMetaShared: "Shared turns",
      cmpReportMetaDiverge: "Diverges from turn",
      cmpReportSectionReadings: "Readings",
      cmpReportSectionTurns: "Turns after divergence",
      cmpReportColTurns: "Turns",
      cmpReportColDuration: "Took (ms)",
      cmpReportColInput: "In tokens",
      cmpReportColOutput: "Out tokens",
      cmpReportColFiles: "Files changed",
      cmpReportNoUsage: "token usage not reported",
      cmpReportNoTokensUnit: "turns without token usage",
      cmpReportSideLeft: "Left",
      cmpReportSideRight: "Right",
      cmpReportAsk: "Q",
      cmpReportAnswer: "A",
      cmpReportEmpty: "(empty)",
      cmpReportTruncated: "Report content truncated for length.",
      cmpReportTurnNo: "Turn {n}",
      cmpReportSideFailed: "This branch failed to load; no readings",
      cmpReportNoContent: "No new turns on this side after divergence",
      cmpReportYes: "Yes",
      cmpReportNo: "No",
      lineageUntitled: "Untitled session",
    };

    // ---- crash-proofing primitives ----

    /** Run a pure-ish computation; on throw, return `fallback` instead of crashing the slot. */
    function safeCompute(fallback, fn) {
      try { return fn(); } catch (error) { console.error("[dsh-ngplus] compute failed:", error); return fallback; }
    }

    /** Run an async flow; never throws — always resolves to { ok, value?, message? }. */
    async function runGuarded(fn) {
      try {
        const value = await fn();
        return { ok: true, value };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("[dsh-ngplus] action failed:", error);
        return { ok: false, message };
      }
    }

    /** Touch the DOM without ever throwing or returning a value we depend on. */
    function safeDom(fn) {
      try { fn(); return true; } catch { return false; }
    }

    /** Read localStorage as a parsed value, or `fallback` on any failure. */
    function readStore(key, fallback) {
      try {
        const raw = localStorage.getItem(key);
        if (raw === null || raw === undefined) return fallback;
        const parsed = JSON.parse(raw);
        return parsed ?? fallback;
      } catch { return fallback; }
    }
    function writeStore(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
    }

    /** Awaited value that resolves even if the promise rejects. */
    async function settle(promise) {
      try { const value = await promise; return { ok: true, value }; }
      catch (error) { return { ok: false, error }; }
    }

    // ---- helpers ----
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    async function callApi(method, payload) {
      const res = await fetch(`/dsh-ngplus/api/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
      let body = null;
      try { body = await res.json(); } catch {}
      if (body === null || body.ok !== true) {
        throw new Error(body?.error?.message ?? `dsh-ngplus ${method} failed (HTTP ${res.status})`);
      }
      return body.value;
    }

    // Do not render duplicate actions before host capability is known. A failed
    // capability request is fail-closed and can retry when a slot remounts.
    let rewindBlocked = true;
    let capabilityLoaded = false;
    let capabilityPromise = null;
    const coinstallWaiters = new Set();
    function notifyCapability() {
      for (const fn of [...coinstallWaiters]) {
        try { fn(); } catch {}
      }
    }
    function loadCapability() {
      if (capabilityLoaded) return Promise.resolve();
      capabilityPromise ??= callApi("capabilities", {}).then((value) => {
        rewindBlocked = value?.coinstalled?.rewind !== false;
        capabilityLoaded = true;
      }, () => { rewindBlocked = true; }).finally(() => {
        capabilityPromise = null;
        notifyCapability();
      });
      return capabilityPromise;
    }
    function useRewindBlocked() {
      const [blocked, setBlocked] = useState(rewindBlocked);
      useEffect(() => {
        let alive = true;
        const sync = () => { if (alive) setBlocked(rewindBlocked); };
        coinstallWaiters.add(sync);
        sync();
        void loadCapability();
        return () => { alive = false; coinstallWaiters.delete(sync); };
      }, []);
      return blocked;
    }

    /** Cancel a running turn; never throws. */
    async function cancelIfRunning(ctx, sessionId) {
      const binding = safeCompute(undefined, () => ctx.sessions.binding(sessionId));
      if (binding === undefined || binding.session === undefined) return;
      await settle(binding.session.cancel());
    }

    /** Archive the old session; never throws. Signature is (sessionId, options?) on the client. */
    async function archive(ctx, sessionId) {
      await settle(ctx.workspaces.archiveSession(sessionId));
    }

    /** Replace the composer draft for a session; never throws. */
    async function setDraftOn(ctx, sessionId, text) {
      const conversation = safeCompute(undefined, () => ctx.get("conversation"));
      if (conversation === undefined) return false;
      for (let attempt = 0; attempt < 40; attempt += 1) {
        const scope = safeCompute(undefined, () => ctx.sessions.scope(sessionId));
        const ok = safeCompute(false, () => {
          const input = conversation.input.for(scope);
          input.setDraft(text);
          safeCompute(false, () => { input.focus(); return true; });
          return true;
        });
        if (ok) {
          // 编辑器可能还没挂载:再补几次 focus(每次都重取 scope;失败无妨)。
          void (async () => {
            for (let i = 0; i < 12; i += 1) {
              await sleep(80);
              let done = false;
              try {
                const s = ctx.sessions.scope(sessionId);
                if (s !== undefined) { conversation.input.for(s).focus(); done = true; }
              } catch {}
              if (done) return;
            }
          })();
          return true;
        }
        await sleep(50);
      }
      return false;
    }

    /** Send one text block into a session; returns whether the host accepted it. */
    async function sendText(ctx, sessionId, text) {
      const binding = safeCompute(undefined, () => ctx.sessions.binding(sessionId));
      if (binding === undefined || binding.session === undefined) return false;
      const result = await settle(binding.session.prompt([{ type: "text", text }], "queue"));
      if (!result.ok) return false;
      return result.value === undefined ? true : result.value.ok !== false;
    }

    /**
     * Cut the conversation back to `boundarySeqOrNull` and open the child.
     * Never throws. Restoring files happens best-effort — a restore failure
     * still leaves the conversation cut complete, and is reported separately.
     */
    async function cutBefore(ctx, sessionId, boundarySeqOrNull, restoreFiles, draftText, summaryText) {
      await cancelIfRunning(ctx, sessionId);
      const cut = { childId: null, restore: null, restoreError: "" };
      const createOrFork = async () => {
        if (boundarySeqOrNull === null) {
          const cwd = safeCompute(undefined, () => ctx.sessions.list.getSnapshot().byId[sessionId]?.cwd);
          const workspace = safeCompute(undefined, () => {
            const items = ctx.workspaces.list.getSnapshot().items;
            return Array.isArray(items) ? items.find((i) => i !== null && i.path === cwd) : undefined;
          });
          const request = workspace !== undefined && workspace.workspaceId !== undefined
            ? { workspaceId: workspace.workspaceId }
            : (typeof cwd === "string" && cwd !== "" ? { cwd } : {});
          return ctx.sessions.create(request);
        }
        return ctx.sessions.fork({ sessionId, atSeq: boundarySeqOrNull });
      };

      const created = await settle(createOrFork());
      if (created.ok && (typeof created.value === "string" || typeof created.value === "number")) {
        cut.childId = String(created.value);
      }

      if (restoreFiles) {
        const payload = boundarySeqOrNull === null
          ? { sessionId, baseline: true, dryRun: false }
          : { sessionId, atSeq: boundarySeqOrNull, dryRun: false };
        const restored = await settle(callApi("restore", payload));
        if (restored.ok) cut.restore = restored.value ?? null;
        else cut.restoreError = restored.error instanceof Error ? restored.error.message : String(restored.error);
      }

      if (cut.childId !== null) {
        safeCompute(undefined, () => ctx.uiWorkspace.openSession(cut.childId));
        if (typeof draftText === "string" && draftText !== "") await setDraftOn(ctx, cut.childId, draftText);
        // Archive only after the child exists and was opened: a failed fork keeps
        // the current session selectable instead of archiving it for nothing.
        await archive(ctx, sessionId);
        // 0.3.0 M4: 宿主不持久化普通 fork 的父子关系，二周目自己记边（尽力而为，失败不影响回退）。
        const summarySource = typeof summaryText === "string" && summaryText !== "" ? summaryText : (typeof draftText === "string" ? draftText : "");
        try {
          void callApi("lineageRecord", {
            childSessionId: cut.childId,
            parentSessionId: sessionId,
            atSeq: boundarySeqOrNull,
            summary: summarySource
          }).catch(() => void 0);
        } catch {}
      }
      return cut;
    }

    async function copyText(text) {
      try { await navigator.clipboard.writeText(text); return true; }
      catch {
        return safeCompute(false, () => {
          const ta = document.createElement("textarea");
          ta.value = text;
          ta.style.position = "fixed";
          ta.style.opacity = "0";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
          return true;
        });
      }
    }

    // ---- 0.7.5：分支对比报告（纯函数，不碰 DOM / 宿主；文案标签由调用方经 strings 传入，便于 smoke 抽取） ----
    const CMP_REPORT_SIDE_LIMIT = 20_000; // 每侧内容总长封顶
    const CMP_REPORT_SEG_LIMIT = 4_000; // 单段问 / 答封顶

    // 0.7.7：会话 id 统一短形。真实宿主会话 id 常以 `session-` / `demo-` 开头，
    // 直接 slice(0,8) 会截成 `session-` / `demo-717`，两条分支在收藏行、治理行、
    // 图谱节点、对比标签上互相撞名。统一先去前导 `session-`/`demo-` 前缀，再取前 8 位。
    // 非字符串 / 空串返回 ""；去前缀后为空则退回原串前 8 位。
    function shortSid(id) {
      if (typeof id !== "string" || id === "") return "";
      const stripped = id.replace(/^(?:session|demo)-/, "");
      const base = stripped === "" ? id : stripped;
      return base.slice(0, 8);
    }
    function cmpReportShortId(id) {
      return shortSid(id) || "—";
    }
    function cmpReportSeg(text) {
      const raw = typeof text === "string" ? text : "";
      return raw.length > CMP_REPORT_SEG_LIMIT ? `${raw.slice(0, CMP_REPORT_SEG_LIMIT)}…` : raw;
    }
    function cmpReportNum(v) {
      return typeof v === "number" && Number.isFinite(v) ? String(v) : "—";
    }
    // 0.8.6：逐轮元信息格式化——与 Timeline 口径一致（<1000ms 用 N ms，<60s 一位小数/整数 s，分钟 m__s）
    function cmpReportFmtDuration(ms) {
      if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
      if (ms < 1000) return `${ms} ms`;
      if (ms < 60000) return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
      return `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s`;
    }
    function cmpReportFmtCount(n) {
      return typeof n === "number" && Number.isFinite(n) ? n.toLocaleString("en-US") : "0";
    }
    // 0.8.6：逐轮元信息行。数据源为 timeline 行（read.byTurn 按轮次号匹配）；
    // 各段（耗时 / token / 改动文件）缺失即省略，三段全缺则返回 ""，不输出该行。
    function cmpReportTurnMeta(row, read, S) {
      if (row === null || typeof row !== "object") return "";
      const tl = read && read.byTurn && typeof read.byTurn.get === "function" ? read.byTurn.get(row.turn) : null;
      if (tl === null || typeof tl !== "object") return "";
      const parts = [];
      const dur = cmpReportFmtDuration(tl.durationMs);
      if (dur !== null) parts.push(S.turnDuration.replace("{v}", dur));
      if (tl.usageReported === true && tl.tokens !== null && typeof tl.tokens === "object") {
        parts.push(S.turnTokens
          .replace("{input}", cmpReportFmtCount(tl.tokens.input))
          .replace("{output}", cmpReportFmtCount(tl.tokens.output)));
      }
      const files = tl.changedFiles ?? null;
      const fileTotal = Number.isInteger(files?.total) ? files.total : 0;
      if (fileTotal > 0) parts.push(S.turnFiles.replace("{n}", String(fileTotal)));
      return parts.length === 0 ? "" : `_${parts.join(" · ")}_`;
    }

    function buildCompareReport(opts) {
      const compare = opts && typeof opts === "object" ? opts.compare : null;
      const readLeft = opts && typeof opts === "object" ? opts.readLeft : null;
      const readRight = opts && typeof opts === "object" ? opts.readRight : null;
      const nowISO = typeof opts?.nowISO === "string" ? opts.nowISO : new Date().toISOString();
      const S = (opts && typeof opts === "object" && opts.strings) || {};
      const left = (compare && compare.left) || { sessionId: "", turns: [] };
      const right = (compare && compare.right) || { sessionId: "", turns: [] };
      const leftTurns = Array.isArray(left.turns) ? left.turns : [];
      const rightTurns = Array.isArray(right.turns) ? right.turns : [];
      const identical = compare?.identical === true;
      const sharedTurns = Number.isInteger(compare?.sharedTurns) ? compare.sharedTurns : 0;
      const divergenceTurn = compare?.divergenceTurn ?? null;
      const relation = compare?.relation ?? null;
      const startIdx = identical ? 0 : Math.min(sharedTurns, Math.max(leftTurns.length, rightTurns.length));

      let relationText = S.relationUnknown;
      if (relation?.kind === "left-parent") relationText = `${S.relationLeftParent}（${S.relationAtSeq.replace("{n}", cmpReportNum(relation.atSeq))}）`;
      else if (relation?.kind === "right-parent") relationText = `${S.relationRightParent}（${S.relationAtSeq.replace("{n}", cmpReportNum(relation.atSeq))}）`;

      const lines = [];
      lines.push(`# ${S.title}`);
      lines.push("");
      lines.push(`- ${S.metaTime}: ${nowISO}`);
      lines.push(`- ${S.metaLeft}: #${cmpReportShortId(left.sessionId)}`);
      lines.push(`- ${S.metaRight}: #${cmpReportShortId(right.sessionId)}`);
      lines.push(`- ${S.metaRelation}: ${relationText}`);
      lines.push(`- ${S.metaIdentical}: ${identical ? S.yes : S.no}`);
      lines.push(`- ${S.metaShared}: ${sharedTurns}`);
      lines.push(`- ${S.metaDiverge}: ${divergenceTurn !== null && divergenceTurn !== undefined ? `#${cmpReportNum(divergenceTurn)}` : "—"}`);
      lines.push("");

      const readingBlock = (sideLabel, sess, read) => {
        const head = [`### ${sideLabel}（#${cmpReportShortId(sess.sessionId)}）`];
        if (read === null) {
          head.push(S.sideFailed);
          return head.join("\n");
        }
        const missing = Number.isInteger(read.missing) ? read.missing : 0;
        head.push(`| ${S.colTurns} | ${S.colDuration} | ${S.colInput} | ${S.colOutput} | ${S.colFiles} |`);
        head.push("| --- | --- | --- | --- | --- |");
        head.push(`| ${cmpReportNum(read.count)} | ${cmpReportNum(read.duration)} | ${read.anyUsage ? cmpReportNum(read.input) : "—"} | ${read.anyUsage ? cmpReportNum(read.output) : "—"} | ${cmpReportNum(read.files)} |`);
        if (!read.anyUsage) head.push(`> ${S.noUsage}`);
        else if (missing > 0) head.push(`> ${missing} ${S.noTokensUnit}`);
        return head.join("\n");
      };

      lines.push(`## ${S.sectionReadings}`);
      lines.push("");
      lines.push(readingBlock(S.sideLeft, left, readLeft));
      lines.push("");
      lines.push(readingBlock(S.sideRight, right, readRight));
      lines.push("");

      const sideTurnsBlock = (sideLabel, sess, turns, read) => {
        const body = [`### ${sideLabel}（#${cmpReportShortId(sess.sessionId)}）`];
        const diverged = identical ? [] : turns.slice(startIdx);
        if (diverged.length === 0) {
          body.push(S.noContent);
          return body.join("\n");
        }
        for (const row of diverged) {
          if (row === null || typeof row !== "object") continue;
          const prompt = cmpReportSeg(typeof row.prompt === "string" ? row.prompt : "");
          const replyRaw = typeof row.reply === "string" ? row.reply : (typeof row.answer === "string" ? row.answer : "");
          const reply = cmpReportSeg(replyRaw);
          body.push(`### ${S.turnNo.replace("{n}", cmpReportNum(row.turn))}`);
          const meta = cmpReportTurnMeta(row, read, S);
          if (meta !== "") body.push(meta);
          body.push(`**${S.ask}：**`);
          body.push(prompt === "" ? S.empty : prompt);
          body.push(`**${S.answer}：**`);
          body.push(reply === "" ? S.empty : reply);
          body.push("");
        }
        let text = body.join("\n");
        if (text.length > CMP_REPORT_SIDE_LIMIT) text = `${text.slice(0, CMP_REPORT_SIDE_LIMIT)}\n> ${S.truncated}`;
        return text;
      };

      lines.push(`## ${S.sectionTurns}`);
      lines.push("");
      lines.push(sideTurnsBlock(S.sideLeft, left, leftTurns, readLeft));
      lines.push("");
      lines.push(sideTurnsBlock(S.sideRight, right, rightTurns, readRight));

      const markdown = `${lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`;
      const fileName = `ngplus-compare-${cmpReportShortId(left.sessionId)}-${cmpReportShortId(right.sessionId)}.md`;
      return { markdown, fileName };
    }

    // Input history is read from the host's existing session event log on demand.
    // Never replace session.prompt or consume document-wide arrow keys.
    // ---- starred ----
    function starsKey(sessionId) { return `dsh-ngplus.stars.${sessionId}`; }
    function loadStars(sessionId) {
      const arr = readStore(starsKey(sessionId), []);
      if (!Array.isArray(arr)) return [];
      return [...new Set(arr.filter((n) => Number.isInteger(n)))].slice(-200);
    }
    function saveStars(sessionId, arr) { writeStore(starsKey(sessionId), arr.slice(-200)); }
    // ---- 0.5.0 跨会话收藏 / 自定义快捷动作 / 带标题的提示词片段 ----
    const FAVORITES_KEY = "dsh-ngplus.favorites.v1";
    const FAVORITES_LIMIT = 100;
    const FAVORITE_TEXT_MAX = 4000;
    const QUICK_ACTIONS_KEY = "dsh-ngplus.quickActions.v1";
    const QUICK_ACTIONS_LIMIT = 20;
    const QUICK_ACTION_NAME_MAX = 40;
    const QUICK_ACTION_TEXT_MAX = 4000;
    const HISTORY_EXPORT_LIMIT = 200;
    const PHRASES_V2_KEY = "dsh-ngplus.phrases.v1";
    // 0.8.1：片段使用统计（最近使用 / 最常用排序）。独立于 phrases.v1，不迁移、不改片段结构。
    const PHRASE_STATS_KEY = "dsh-ngplus.phraseStats.v1";
    const PHRASE_STATS_LIMIT = 200;
    const phraseStatKey = (title, text) => `${String(title ?? "")}\u0000${String(text ?? "")}`;
    function loadPhraseStats() {
      const raw = readStore(PHRASE_STATS_KEY, null);
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
      const out = {};
      for (const [key, entry] of Object.entries(raw)) {
        if (entry === null || typeof entry !== "object") continue;
        const count = Number.isInteger(entry.count) && entry.count > 0 ? entry.count : 0;
        const lastUsedAt = typeof entry.lastUsedAt === "number" && Number.isFinite(entry.lastUsedAt) ? entry.lastUsedAt : 0;
        if (count === 0) continue;
        out[key] = { count, lastUsedAt };
      }
      return out;
    }
    function capPhraseStats(stats) {
      const keys = Object.keys(stats);
      if (keys.length <= PHRASE_STATS_LIMIT) return stats;
      const oldest = keys.slice().sort((a, b) => (stats[a].lastUsedAt ?? 0) - (stats[b].lastUsedAt ?? 0));
      const keep = new Set(oldest.slice(keys.length - PHRASE_STATS_LIMIT));
      const next = {};
      for (const key of keys) if (keep.has(key)) next[key] = stats[key];
      return next;
    }
    function persistPhraseStats(stats) {
      writeStore(PHRASE_STATS_KEY, capPhraseStats(stats));
    }
    function loadFavorites() {
      const arr = readStore(FAVORITES_KEY, []);
      if (!Array.isArray(arr)) return [];
      return arr.filter((it) => it !== null && typeof it === "object"
        && typeof it.sessionId === "string" && Number.isInteger(it.turn) && typeof it.text === "string" && it.text.trim() !== "")
        .map((it) => ({ sessionId: it.sessionId, turn: it.turn, text: it.text, at: typeof it.at === "number" ? it.at : 0 }))
        .slice(-FAVORITES_LIMIT);
    }
    function saveFavorites(arr) { writeStore(FAVORITES_KEY, arr.slice(-FAVORITES_LIMIT)); }
    function addFavorite(entry) {
      const arr = loadFavorites().filter((it) => !(it.sessionId === entry.sessionId && it.turn === entry.turn));
      arr.push({ sessionId: entry.sessionId, turn: entry.turn, text: String(entry.text).slice(0, FAVORITE_TEXT_MAX), at: Date.now() });
      saveFavorites(arr);
    }
    function removeFavorite(sessionId, turn) {
      saveFavorites(loadFavorites().filter((it) => !(it.sessionId === sessionId && it.turn === turn)));
    }
    function loadQuickActions() {
      const arr = readStore(QUICK_ACTIONS_KEY, []);
      if (!Array.isArray(arr)) return [];
      return arr.map((it) => {
        if (typeof it === "string") {
          const idx = it.indexOf("=");
          if (idx > 0) { const label = it.slice(0, idx).trim(); const text = it.slice(idx + 1).trim(); return label !== "" && text !== "" ? { label, text } : null; }
          const text = it.trim();
          return text !== "" ? { label: text.slice(0, 12), text } : null;
        }
        if (it !== null && typeof it === "object" && typeof it.label === "string" && typeof it.text === "string" && it.label.trim() !== "" && it.text.trim() !== "") {
          return { label: it.label.trim().slice(0, QUICK_ACTION_NAME_MAX), text: it.text.trim().slice(0, QUICK_ACTION_TEXT_MAX) };
        }
        return null;
      }).filter(Boolean).slice(0, QUICK_ACTIONS_LIMIT);
    }
    function saveQuickActions(arr) { writeStore(QUICK_ACTIONS_KEY, arr.slice(0, QUICK_ACTIONS_LIMIT)); }
    function parsePhraseLine(line) {
      const raw = String(line ?? "").trim();
      if (raw === "") return null;
      const idx = raw.indexOf(" | ");
      if (idx > 0) {
        const title = raw.slice(0, idx).trim();
        const text = raw.slice(idx + 3).trim();
        if (title !== "" && text !== "") return { title: title.slice(0, 40), text };
      }
      return { title: raw.slice(0, 18), text: raw };
    }
    // 0.7.3：标签清洗。中英文逗号都接受；逐条 trim、去空、去重；最多 6 个，每个最长 16 字。
    function cleanPhraseTags(raw) {
      const parts = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[,，]/) : [];
      const seen = new Set();
      const out = [];
      for (const part of parts) {
        const tag = typeof part === "string" ? part.trim() : "";
        if (tag === "" || seen.has(tag)) continue;
        seen.add(tag);
        out.push(tag.slice(0, 16));
        if (out.length >= 6) break;
      }
      return out;
    }
    function loadPhraseObjects() {
      const arr = readStore(PHRASES_V2_KEY, null);
      const legacy = arr === null ? readStore(PHRASES_KEY, []) : arr;
      if (!Array.isArray(legacy)) return [];
      return legacy.map((it) => {
        if (typeof it === "string") {
          const p = parsePhraseLine(it);
          return p === null ? null : { title: p.title, text: p.text, tags: [] };
        }
        if (it !== null && typeof it === "object" && typeof it.text === "string" && it.text.trim() !== "") {
          const text = it.text.trim();
          const title = typeof it.title === "string" && it.title.trim() !== "" ? it.title.trim().slice(0, 40) : text.slice(0, 18);
          return { title, text, tags: cleanPhraseTags(it.tags) };
        }
        return null;
      }).filter(Boolean).slice(0, 50);
    }
    function savePhraseObjects(list) {
      writeStore(PHRASES_V2_KEY, list.map((p) => {
        const entry = { title: p.title, text: p.text };
        if (Array.isArray(p.tags) && p.tags.length > 0) entry.tags = p.tags;
        return entry;
      }));
    }
    // 0.6.4：导入片段。接受 JSON 数组（每项 title/text，title 可缺省）或纯文本行；
    // 校验规则与 parsePhraseLine 一致：非空、字符串、trim、标题截到 40 字；tags 按同一套规则清洗。
    function parsePhraseImport(raw) {
      let parsed;
      try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
      if (parsed !== undefined && parsed !== null && !Array.isArray(parsed)) throw new Error("not a phrase array");
      const picked = [];
      if (Array.isArray(parsed)) {
        for (const it of parsed) {
          if (it === null || typeof it !== "object") continue;
          const text = typeof it.text === "string" ? it.text.trim() : "";
          if (text === "") continue;
          const title = typeof it.title === "string" && it.title.trim() !== "" ? it.title.trim().slice(0, 40) : text.slice(0, 18);
          picked.push({ title, text, tags: cleanPhraseTags(it.tags) });
        }
      } else {
        for (const line of raw.split("\n")) {
          const p = parsePhraseLine(line);
          if (p !== null) picked.push({ title: p.title, text: p.text, tags: [] });
        }
      }
      return picked;
    }
    // 0.7.4：收藏导入。接受 JSON 数组、JSON 对象 { favorites: [...] }，或纯文本行（每行一条，sessionId 记空、turn 记 0）。
    // 逐条 trim、去空；正文超长截断到 FAVORITE_TEXT_MAX 字并打 truncated 标记；id/at/sessionTitle 等内部字段一律忽略。
    // 0.8.8：纯文本行模式剥离行首 Markdown 列表前缀；JSON 数组 / { favorites: [...] } 路径不动。
    // 0.9.1：扩展为引用块 > （可多级，循环剥离）→ 列表项（无序/有序，一次）→ 任务复选框（一次）。
    // 去掉行首空白后按顺序处理：引用块每个 > 后跟至少一个空白；列表项为无序 - * + • 或 1-3 位编号（. / )）后跟至少一个空白；
    // 复选框 [ ] / [x] / [X] 后跟至少一个空白，仅在本次已剥掉引用块或列表项时才剥离；每步剥离后再 trim；结果为空则返回 ""。
    function stripFavListBullet(line) {
      let head = typeof line === "string" ? line.replace(/^\s+/, "") : "";
      if (head === "") return "";
      let prefixed = false;
      let q = head.match(/^>\s+/);
      while (q !== null) {
        head = head.slice(q[0].length);
        prefixed = true;
        q = head.match(/^>\s+/);
      }
      const m = head.match(/^(?:[-*+•]|\d{1,3}[.)])\s+/);
      if (m !== null) {
        head = head.slice(m[0].length);
        prefixed = true;
      }
      if (prefixed) {
        const cb = head.match(/^\[(?:[ ]|x|X)\]\s+/);
        if (cb !== null) head = head.slice(cb[0].length);
      }
      return head.trim();
    }
    function parseFavoritesImport(raw) {
      let parsed;
      try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
      let items;
      if (Array.isArray(parsed)) items = parsed;
      else if (parsed !== null && typeof parsed === "object" && Array.isArray(parsed.favorites)) items = parsed.favorites;
      else if (parsed === undefined) items = null;
      else throw new Error("not a favorites array");
      const picked = [];
      const pushItem = (text, sessionId, turn, opts = {}) => {
        let clean = typeof text === "string" ? text : "";
        clean = opts.stripBullet ? stripFavListBullet(clean) : clean.trim();
        if (clean === "") return;
        const truncated = clean.length > FAVORITE_TEXT_MAX;
        picked.push({
          sessionId: typeof sessionId === "string" ? sessionId.trim() : "",
          turn: Number.isInteger(turn) ? turn : 0,
          text: clean.slice(0, FAVORITE_TEXT_MAX),
          truncated
        });
      };
      if (items === null) {
        for (const line of raw.split("\n")) pushItem(line, "", 0, { stripBullet: true });
      } else {
        for (const it of items) {
          if (it === null || typeof it !== "object") continue;
          pushItem(it.text, it.sessionId, it.turn);
        }
      }
      return picked;
    }
    // 0.7.6：快捷动作导入。接受 JSON 数组 [{ name, text }]、{ actions: [...] } 包装对象，
    // 或纯文本行「名称 = 内容」（全角 ＝ 同样接受，按第一个等号切分）。
    // 逐条 trim、缺名称/缺内容丢弃；名称截到 40 字、内容截到 4000 字并打 truncated 标记；其余字段忽略。
    function parseQuickActionsImport(raw) {
      let parsed;
      try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
      let items;
      if (Array.isArray(parsed)) items = parsed;
      else if (parsed !== null && typeof parsed === "object" && Array.isArray(parsed.actions)) items = parsed.actions;
      else if (parsed === undefined) items = null;
      else throw new Error("not a quick-action array");
      const picked = [];
      const pushItem = (name, text) => {
        const cleanName = typeof name === "string" ? name.trim() : "";
        const cleanText = typeof text === "string" ? text.trim() : "";
        if (cleanName === "" || cleanText === "") return;
        const truncated = cleanName.length > QUICK_ACTION_NAME_MAX || cleanText.length > QUICK_ACTION_TEXT_MAX;
        picked.push({
          name: cleanName.slice(0, QUICK_ACTION_NAME_MAX),
          text: cleanText.slice(0, QUICK_ACTION_TEXT_MAX),
          truncated
        });
      };
      if (items === null) {
        for (const line of raw.split("\n")) {
          const clean = String(line ?? "").trim();
          if (clean === "") continue;
          const eq = clean.indexOf("=");
          const full = clean.indexOf("＝");
          const idx = eq < 0 ? full : full < 0 ? eq : Math.min(eq, full);
          if (idx <= 0) continue;
          pushItem(clean.slice(0, idx), clean.slice(idx + 1));
        }
      } else {
        for (const it of items) {
          if (it === null || typeof it !== "object") continue;
          pushItem(it.name ?? it.label, it.text);
        }
      }
      return picked;
    }
    function jumpToTurn(turn) {
      safeDom(() => {
        const el = document.querySelector(`[data-chat-turn="${turn}"]`);
        if (el !== null && typeof el.scrollIntoView === "function") {
          el.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    }

    // ---- snapshot helpers (all wrapped by safeCompute at call sites) ----
    function textOfContent(content) {
      if (!Array.isArray(content)) return "";
      return content.filter((block) => block?.type === "text" && typeof block.text === "string").map((block) => block.text).join("\n");
    }
    function completedTurnEnds(chatSnap) {
      const ends = new Map();
      const turns = chatSnap.timeline?.turns;
      if (turns === undefined || typeof turns.values !== "function") return ends;
      for (const turn of turns.values()) {
        if (turn !== null && turn !== undefined && turn.end !== undefined && turn.end !== null) {
          ends.set(turn.turn, turn.end.seq);
        }
      }
      return ends;
    }
    /**
     * Resolve the user node and cut boundaries for one finished turn.
     * `conversation.chat.turnTail` hands us `{ turn, seq }`; the question node is
     * located by the turn it belongs to (fallback: last user node at/before seq).
     */
    function analyzeTurn(chatSnap, turnNumber, closingSeq) {
      if (!Number.isInteger(turnNumber)) return null;
      const nodes = safeCompute([], () => [...chatSnap.nodes.values()]);
      let userNode;
      for (const n of nodes) {
        if (n === null || n === undefined || n.kind !== "user") continue;
        const location = n.location;
        const located = location !== null && location !== undefined && (location.kind === "turn" || location.kind === "step")
          ? Number(location.turn?.turn)
          : undefined;
        if (located === turnNumber) { userNode = n; break; }
      }
      if (userNode === undefined) {
        let best;
        for (const n of nodes) {
          if (n === null || n === undefined || n.kind !== "user" || typeof n.anchorSeq !== "number") continue;
          if (typeof closingSeq === "number" && n.anchorSeq > closingSeq) continue;
          if (best === undefined || n.anchorSeq > best.anchorSeq) best = n;
        }
        userNode = best;
      }
      if (userNode === undefined) return null;
      const nodeSeq = typeof userNode.anchorSeq === "number" ? userNode.anchorSeq : closingSeq;
      const userText = textOfContent(userNode.data?.content);
      const ends = completedTurnEnds(chatSnap);
      const previousCompleted = [...ends.keys()].filter((c) => Number.isInteger(c) && c < turnNumber).sort((a, b) => a - b).at(-1);
      const boundarySeq = previousCompleted === undefined ? null : ends.get(previousCompleted) ?? null;
      const order = safeCompute([], () => chatSnap.timeline?.turnOrder);
      const isLastQuestion = Array.isArray(order) && order.length > 0 && order.at(-1) === turnNumber;
      return { turn: turnNumber, nodeSeq, userText, isLastQuestion, boundarySeq };
    }
    /**
     * Resolve one assistant message (official owner props `messageId` of
     * `conversation.chat.assistant-actions`) to its turn, then reuse the
     * turn-level analysis.
     *
     * 0.3.0 chat: TurnTailNodeView passes `closing.finalNode.messageId` ——
     * `closing` 是 `turn-tail` 的 `closing`(取自 assistant-step 的 `data.finalNode`),
     * 所以节点查找要认 `data.finalNode.messageId`(而不是 `data.messageId`)。
     */
    function analyzeAssistantMessage(chatSnap, messageId) {
      if (messageId === undefined || messageId === null) return null;
      const want = String(messageId);
      const nodes = safeCompute([], () => [...chatSnap.nodes.values()]);
      for (const n of nodes) {
        if (n === null || n === undefined) continue;
        const mid = n.data?.finalNode?.messageId ?? n.data?.messageId ?? n.messageId;
        if (mid === undefined || mid === null || String(mid) !== want) continue;
        let tn;
        if (typeof n.data?.turn === "number" && Number.isInteger(n.data.turn)) tn = n.data.turn;
        const location = n.location;
        if (tn === undefined && location !== null && location !== undefined && (location.kind === "turn" || location.kind === "step")) {
          const v = Number(location.turn?.turn);
          if (Number.isInteger(v)) tn = v;
        }
        if (tn === undefined) {
          const order = safeCompute([], () => chatSnap.timeline?.turnOrder);
          if (Array.isArray(order)) {
            for (const turn of order) {
              const keys = safeCompute([], () => chatSnap.locations.getTurn(turn));
              if (Array.isArray(keys) && keys.includes(n.key)) { tn = Number(turn); break; }
            }
          }
        }
        if (Number.isInteger(tn)) return analyzeTurn(chatSnap, tn, n.data?.finalNode?.seq);
      }
      return null;
    }
    /** Assistant text of one turn. Blocks use `kind` in 0.2.x (ui-chat assistantText); accept `type` too. */
    function assistantTextOfTurn(chatSnap, turn) {
      const keys = safeCompute([], () => chatSnap.locations.getTurn(turn));
      const parts = [];
      for (const key of keys) {
        const n = safeCompute(undefined, () => chatSnap.nodes.get(key));
        if (n === undefined || n === null || n.kind !== "assistant-step") continue;
        const blocks = n.data?.blocks;
        if (Array.isArray(blocks)) {
          for (const b of blocks) {
            const isText = b?.kind === "text" || b?.type === "text";
            if (isText && typeof b.text === "string" && b.text.trim() !== "") parts.push(b.text);
          }
        }
      }
      return parts.join("\n\n");
    }

    // ---- icons ----
    // 操作行图标与官方 👍👎/复制 同一套:优先用 @deepseek-ai/dsh-client-ui-primitives 的
    // 线性图标组件(16px),拿不到再退回同尺寸同线宽(1.5)的本地 SVG。
    let uiPrimitives = null;
    try { uiPrimitives = require("@deepseek-ai/dsh-client-ui-primitives/client"); } catch { uiPrimitives = null; }
    const svgProps = { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
    // 回退 = 回到上一周目:环形回退箭头(弧线 + 回箭头),是 NG+ 的主母题。
    const UndoIcon = () => h("svg", svgProps, h("path", { d: "M4.4 6.4h5.1a3.3 3.3 0 0 1 0 6.6H6" }), h("path", { d: "M7.1 3.5 4.3 6.4l2.8 2.8" }));
    const EditIcon = (uiPrimitives && uiPrimitives.IconEditOutlineRegular) || (() => h("svg", svgProps, h("path", { d: "M11.2 2.8 13.2 4.8 5.4 12.6l-3 .9.9-3z" }), h("path", { d: "m10.2 3.8 2 2" })));
    const RegenerateIcon = (uiPrimitives && uiPrimitives.IconRefreshOutlineRegular) || (() => h("svg", svgProps, h("path", { d: "M13 8a5 5 0 1 1-1.5-3.5" }), h("path", { d: "M13 2v3h-3" })));
    const CopyIcon = (uiPrimitives && uiPrimitives.IconCopyOutlineRegular) || (() => h("svg", svgProps, h("rect", { x: 5, y: 5, width: 8, height: 8, rx: 1 }), h("path", { d: "M3 11V4a1 1 0 0 1 1-1h7" })));
    const StarIcon = ({ filled }) => h("svg", { ...svgProps, fill: filled ? "currentColor" : "none" }, h("path", { d: "M8 2l1.8 3.6 4 .6-2.9 2.8.7 4L8 11.2 4.4 13l.7-4L2.2 6.2l4-.6z" }));
    const ContinueIcon = () => h("svg", { ...svgProps, fill: "currentColor", stroke: "none" }, h("path", { d: "M5 3l8 5-8 5z" }));
    const HistoryIcon = () => h("svg", svgProps, h("path", { d: "M3 12a9 9 0 1 1 1.5-6.5" }), h("path", { d: "M3 3v4h4" }), h("path", { d: "M8 5v4l3 2" }));
    const PhraseIcon = () => h("svg", { ...svgProps, strokeWidth: 1.5 }, h("path", { d: "M3 5h10M5 3h6l2 2v9H5z" }), h("path", { d: "M6 9h4M6 11h2" }));
    const RestIcon = () => h("svg", svgProps, h("path", { d: "M4.5 8h7v2a2.5 2.5 0 0 1-2.5 2.5h-2A2.5 2.5 0 0 1 4.5 10z" }), h("path", { d: "M11.5 8.5h1a1.5 1.5 0 0 1 0 3h-1" }), h("path", { d: "M6 3.5c.6.6.6 1.4 0 2M9 3.5c.6.6.6 1.4 0 2" }));
    const ChevronRightIcon = () => h("svg", svgProps, h("path", { d: "m6 4 4 4-4 4" }));
    const ChevronLeftIcon = () => h("svg", svgProps, h("path", { d: "m10 4-4 4 4 4" }));
    const WarnIcon = () => h("svg", svgProps, h("path", { d: "M8 2.6 14.2 13H1.8z" }), h("path", { d: "M8 6.6v3" }), h("path", { d: "M8 11.4h.01" }));
    const ArchiveIcon = () => h("svg", svgProps, h("rect", { x: 2.5, y: 3.5, width: 11, height: 3, rx: 1 }), h("path", { d: "M4 6.5v6a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-6" }), h("path", { d: "M6.5 9.5h3" }));
    const LineageIcon = () => h("svg", svgProps, h("path", { d: "M8 2.5v4.5M8 7l-3.6 6M8 7l3.6 6" }), h("circle", { cx: 8, cy: 2.6, r: 1.2 }), h("circle", { cx: 4.2, cy: 13.2, r: 1.2 }), h("circle", { cx: 11.8, cy: 13.2, r: 1.2 }));

    /**
     * Last line of defence: if anything below throws during render, unmount the
     * whole subtree and render nothing. The host slot stays alive.
     */
    class SlotErrorBoundary extends Component {
      constructor(props) {
        super(props);
        this.state = { crashed: false };
      }
      static getDerivedStateFromError() { return { crashed: true }; }
      componentDidCatch(error) { console.error(`[dsh-ngplus] slot entry crashed (${this.props.label ?? "slot"}):`, error); }
      render() {
        if (this.state.crashed) return null;
        return this.props.children ?? null;
      }
    }
    const guardSlot = (label, element) => h(SlotErrorBoundary, { label }, element);

    /** Subscribe to a host snapshot hook defensively; a missing hook yields the fallback. */
    function useSnapshot(useHook, fallback, select) {
      if (typeof useHook !== "function") return fallback;
      return useHook((snap) => safeCompute(fallback, () => select(snap)));
    }

    // ---- per-turn action row: 并入助手消息的官方操作行(👍👎/用量/时间同一行,排最末) ----
    function TurnActions(props) {
      // Owner props from `conversation.chat.assistant-actions`: { messageId }(closing.finalNode.messageId)。
      // 由 messageId 找 assistant 节点(data.finalNode.messageId),取 turn,再走 analyzeTurn。
      const { messageId, sessionId, useChat, t, ctx } = props;
      // Selectors MUST return primitives: the session standard hook is
      // useSyncExternalStoreWithSelector bound to a freshly created selector
      // identity on every render, so a fresh object would read as a changed
      // snapshot forever. The info tuple is encoded into one stable string.
      const infoKey = useSnapshot(useChat, "", (snap) => {
        const q = analyzeAssistantMessage(snap, messageId);
        if (q === null) return "";
        return [q.turn, q.nodeSeq ?? "", q.boundarySeq ?? "", q.isLastQuestion ? 1 : 0, q.userText].join("\u0000");
      });
      const info = safeCompute(null, () => {
        if (typeof infoKey !== "string" || infoKey === "") return null;
        const parts = infoKey.split("\u0000");
        const turn = Number(parts[0]);
        if (!Number.isInteger(turn)) return null;
        return {
          turn,
          nodeSeq: parts[1] === "" ? undefined : Number(parts[1]),
          boundarySeq: parts[2] === "" ? null : Number(parts[2]),
          isLastQuestion: parts[3] === "1",
          userText: parts.slice(4).join("\u0000")
        };
      });
      const mdText = useSnapshot(useChat, "", (snap) => {
        const q = analyzeAssistantMessage(snap, messageId);
        if (q === null) return "";
        return `## Q\n${q.userText}\n\n## A\n${assistantTextOfTurn(snap, q.turn)}`;
      });
      const [confirming, setConfirming] = useState(false);
      const [preview, setPreview] = useState(null);
      const [editing, setEditing] = useState(false);
      const [editText, setEditText] = useState("");
      const [editRollback, setEditRollback] = useState(true);
      const [restoreFiles, setRestoreFiles] = useState(false);
      const [showDiff, setShowDiff] = useState(false);
      const [openPath, setOpenPath] = useState(null);
      const [busy, setBusy] = useState(false);
      const [note, setNote] = useState(null);
      const [starred, setStarred] = useState(() => safeCompute(false, () => loadStars(sessionId).includes(info?.turn)));

      useEffect(() => {
        const turn = info?.turn;
        setStarred(turn !== undefined && safeCompute(false, () => loadStars(sessionId).includes(turn)));
      }, [sessionId, info?.turn]);

      // 面板(编辑框/确认条/提示)用 position: fixed 悬浮在操作行下方:宿主操作行固定 28px 高、
      // 滚动区域底部还会裁剪溢出内容,流内展开会被裁掉或把图标行顶到正文上;fixed 不受裁剪影响。
      // 位置按操作行 rect 计算(右边缘对齐,下方放不下时翻到上方),滚动/缩放时跟随。
      const hasPopover = editing || confirming || busy || note !== null;
      const anchorRef = useRef(null);
      const floatRef = useRef(null);
      const [floatPos, setFloatPos] = useState(null);
      const loadTimeline = async () => {
        if (sid === "") return;
        setTlError("");
        try {
          const value = await callApi("timeline", { sessionId: sid });
          if (mountedRef.current) setTimeline(value ?? null);
        } catch (err) {
          if (mountedRef.current) setTlError(err instanceof Error ? err.message : String(err));
        }
      };

      const useIsoLayoutEffect = React.useLayoutEffect ?? useEffect;
      const rewindBlocked = useRewindBlocked();
      useIsoLayoutEffect(() => {
        if (!hasPopover) { setFloatPos(null); return; }
        const place = () => {
          safeDom(() => {
            const a = anchorRef.current, p = floatRef.current;
            if (!a || !p) return;
            const {left, top} = overlayPosition(a, p, "right");
            setFloatPos((old) => (old !== null && old.left === left && old.top === top ? old : { left, top }));
          });
        };
        place();
        const disconnect = observeOverlay(floatRef.current, place);
        window.addEventListener("resize", place);
        window.addEventListener("scroll", place, true);
        return () => {
          disconnect();
          window.removeEventListener("resize", place);
          window.removeEventListener("scroll", place, true);
        };
      }, [hasPopover, editing, confirming, busy, note, preview, showDiff, openPath]);

      if (rewindBlocked || info === null) return null;
      const canEdit = info.isLastQuestion === true;

      const show = (text, tone) => setNote({ text, tone: tone ?? "info" });

      const doRollback = async (restore, draftText) => {
        setBusy(true);
        setNote(null);
        const result = await runGuarded(() => cutBefore(ctx, sessionId, info.boundarySeq, restore, draftText, info.userText));
        if (!result.ok) {
          setBusy(false);
          show(t("errorPrefix") + result.message, "error");
          return;
        }
        const cut = result.value;
        if (cut.childId === null) {
          setBusy(false);
          show(t("errorPrefix") + t("forkFailed"), "error");
          return;
        }
        if (cut.restoreError !== "") {
          show(t("restoreFailed", { message: cut.restoreError }), "error");
        } else if (restore) {
          const r = cut.restore;
          const restored = r?.restored?.length ?? 0;
          const deleted = r?.deleted?.length ?? 0;
          const skipped = r?.skipped?.length ?? 0;
          if (r === null || r === undefined || (restored === 0 && deleted === 0)) {
            show(r?.mode === "none" || r === null || r === undefined ? t("rollbackNone") : t("rollbackUnchanged"), "info");
          } else if (skipped > 0) {
            show(t("rollbackPartial", { restored, deleted, skipped }), "info");
          } else {
            show(t("rollbackDone", { restored, deleted }), "info");
          }
        }
        setBusy(false);
      };

      // 打开确认条时先做一次 dryRun 预览,把「将还原 N 个文件、删除 M 个」摆给用户看
      // (还原是破坏性的,先给影响面);预览失败不阻断确认。
      const previewRestore = async () => {
        setPreview(null);
        const payload = info.boundarySeq === null
          ? { sessionId, baseline: true, dryRun: true }
          : { sessionId, atSeq: info.boundarySeq, dryRun: true };
        setShowDiff(false);
        setOpenPath(null);
        const result = await settle(callApi("preview", payload));
        if (result.ok) {
          const r = result.value ?? {};
          setPreview({
            ok: true,
            mode: r.mode,
            restored: Number.isInteger(r.restored) ? r.restored : 0,
            deleted: Number.isInteger(r.deleted) ? r.deleted : 0,
            skipped: Number.isInteger(r.skipped) ? r.skipped : 0,
            files: Array.isArray(r.files) ? r.files : [],
            totalFiles: Number.isInteger(r.totalFiles) ? r.totalFiles : 0,
            truncated: r.truncated === true
          });
        } else {
          setPreview({ ok: false, message: result.error instanceof Error ? result.error.message : String(result.error) });
        }
      };

      const onRollback = () => {
        if (busy) return;
        if (!confirming) { setRestoreFiles(false); setConfirming(true); void previewRestore(); return; }
        // The icon toggles the preview; only the explicit confirm button acts.
        setConfirming(false);
        setPreview(null);
      };
      const onEdit = () => {
        if (busy || !canEdit) return;
        // 点 ✎ 只打开编辑框(预填原文,可改),不立刻回退;改完文字后再选要不要回退。
        setConfirming(false);
        setEditText(info.userText);
        setEditRollback(true);
        setEditing(true);
      };
      const cancelEdit = () => { setEditing(false); };
      const confirmEdit = async () => {
        const text = editText.trim();
        if (text === "" || busy) return;
        setEditing(false);
        if (editRollback) {
          // 勾选「回退到这条提问之前」:分叉新会话,并把改好的文字填进新会话输入框(聚焦,可直接回车发送)
          await doRollback(false, text);
        } else {
          // 不勾选:不回退,把修改后的文字作为一条新消息发送到当前会话
          setBusy(true);
          setNote(null);
          const sent = await runGuarded(() => sendText(ctx, sessionId, text));
          setBusy(false);
          if (!sent.ok || sent.value !== true) show(t("errorPrefix") + t("sendFailed"), "error");
        }
      };
      const onRegenerate = async () => {
        if (busy) return;
        setBusy(true);
        setNote(null);
        const result = await runGuarded(async () => {
          const cut = await cutBefore(ctx, sessionId, info.boundarySeq, false, undefined, info.userText);
          if (cut.childId === null) return { ok: false };
          for (let attempt = 0; attempt < 40; attempt += 1) {
            const sent = await sendText(ctx, cut.childId, info.userText);
            if (sent) return { ok: true };
            await sleep(50);
          }
          return { ok: false };
        });
        setBusy(false);
        if (!result.ok || result.value?.ok !== true) show(t("regenerateFailed"), "error");
      };
      const onCopy = async () => {
        const ok = await runGuarded(() => copyText(typeof mdText === "string" ? mdText : ""));
        if (ok.ok && ok.value === true) show(t("copyDone"), "info");
        else show(t("copyFailed"), "error");
      };
      const onStar = () => {
        safeDom(() => {
          const next = loadStars(sessionId);
          const i = next.indexOf(info.turn);
          if (i >= 0) next.splice(i, 1); else next.push(info.turn);
          saveStars(sessionId, next);
          setStarred(i < 0);
          // 0.5.0：收藏时把这一轮的回答文本一并存进跨会话收藏（取消收藏时移除）
          if (i >= 0) {
            removeFavorite(sessionId, info.turn);
          } else {
            const full = typeof mdText === "string" ? mdText : "";
            const answer = full.includes("## A\n") ? full.slice(full.indexOf("## A\n") + 6) : full;
            const replyText = answer.trim() !== "" ? answer : (typeof info.userText === "string" ? info.userText : "");
            if (typeof replyText === "string" && replyText.trim() !== "") addFavorite({ sessionId, turn: info.turn, text: replyText.trim() });
          }
        });
      };

      // M8：回退前文件 diff 清单的渲染（数据来自宿主 preview API，已带条数/行数上限）。
      const diffNoteOf = (file) => {
        if (file.action === "skip") return file.reason === "too-large" ? t("diffSkipTooLarge") : t("diffSkipNoContent");
        const d = file.diff;
        if (d === null || d === undefined) return "";
        if (d.kind === "binary") return t("diffBinary");
        if (d.kind === "too-large") return t("diffTooLarge");
        if (d.kind === "unavailable") return t("diffUnavailable");
        if (d.tooManyLines === true) return t("diffTooLarge");
        return "";
      };
      const diffActionLabel = (action) =>
        action === "modify" ? t("diffActionModify")
          : action === "add" ? t("diffActionAdd")
            : action === "delete" ? t("diffActionDelete")
              : t("diffActionSkip");
      const renderDiffRow = (file) => {
        const d = file.diff;
        const expandable = file.action !== "skip" && d?.kind === "text" && Array.isArray(d.hunks) && d.hunks.length > 0;
        const isOpen = expandable && openPath === file.path;
        const note = diffNoteOf(file);
        const stats = d?.kind === "text" && Number.isInteger(d.added) && Number.isInteger(d.removed) ? `+${d.added} −${d.removed}` : "";
        const cls = `ngp-diffrow ngp-diffrow--${file.action}${expandable ? " ngp-diffrow--clickable" : ""}`;
        const cells = [
          h("span", { key: "badge", className: `ngp-dbadge ngp-dbadge--${file.action}` }, diffActionLabel(file.action)),
          h("span", { key: "path", className: "ngp-dpath", title: file.path }, file.path),
          h("span", { key: "stat", className: "ngp-dstat" }, note !== "" ? note : stats)
        ];
        const row = expandable
          ? h("button", { key: "row", type: "button", className: cls, title: t("diffClickHint"), "aria-expanded": isOpen ? "true" : "false", onClick: () => setOpenPath(isOpen ? null : file.path), "data-dsh-ngplus-diff-file": file.path }, cells)
          : h("div", { key: "row", className: cls, "data-dsh-ngplus-diff-file": file.path }, cells);
        if (!isOpen) return h(React.Fragment, { key: file.path }, row);
        const lines = [];
        for (const hunk of d.hunks) {
          const hk = `${hunk.oldStart}:${hunk.newStart}`;
          lines.push(h("div", { key: `${hk}:h`, className: "ngp-dhunk" }, `@@ -${hunk.oldStart} +${hunk.newStart} @@`));
          hunk.lines.forEach((line, i) => {
            const cls2 = line.t === "+" ? "ngp-dline ngp-dline--add" : line.t === "-" ? "ngp-dline ngp-dline--del" : "ngp-dline";
            lines.push(h("div", { key: `${hk}:${i}`, className: cls2 }, `${line.t}${line.s}`));
          });
        }
        if (d.truncated === true) lines.push(h("div", { key: "trunc", className: "ngp-dline ngp-dline--note" }, t("diffTruncated")));
        return h(React.Fragment, { key: file.path }, row, h("div", { className: "ngp-diffpre", key: "pre" }, lines));
      };

      // 悬浮面板容器 + 不透明底(盖在正文/输入框上方时不透字);data-action-ongoing 沿用宿主
      // 约定,让"悬停才显示"的操作行在面板打开期间保持可见。
      const floatStyle = { position: "fixed", zIndex: 1000, left: floatPos !== null ? floatPos.left : -9999, top: floatPos !== null ? floatPos.top : -9999 };

      return h("div",
        { ref: anchorRef, className: "ngp-root", "data-action-ongoing": hasPopover ? "1" : undefined, style: { display: "inline-flex", alignItems: "center", margin: "0 0 0 4px", order: 999 }, "data-dsh-ngplus-actions": `t${info.turn}` },
        h("div", { className: "ngp-actions", style: { display: "flex", alignItems: "center", gap: 8, height: 28 } },
          h("button", {
            type: "button", className: confirming ? "ngp-btn ngp-btn--active" : "ngp-btn", disabled: busy,
            title: confirming ? t("rollbackConfirm") : t("rollback"), "aria-label": confirming ? t("rollbackConfirm") : t("rollback"), onClick: onRollback
          }, h(UndoIcon)),
          canEdit ? h("button", { type: "button", className: "ngp-btn", disabled: busy, title: t("edit"), "aria-label": t("edit"), onClick: onEdit }, h(EditIcon)) : null,
          h("button", { type: "button", className: "ngp-btn", disabled: busy, title: t("regenerate"), "aria-label": t("regenerate"), onClick: () => void onRegenerate() }, h(RegenerateIcon)),
          h("button", { type: "button", className: "ngp-btn", title: t("copyMarkdown"), "aria-label": t("copyMarkdown"), onClick: () => void onCopy() }, h(CopyIcon)),
          h("button", { type: "button", className: starred ? "ngp-btn ngp-btn--star-on" : "ngp-btn", title: starred ? t("starRemove") : t("star"), "aria-label": starred ? t("starRemove") : t("star"), onClick: onStar }, h(StarIcon, { filled: starred }))
        ),
        hasPopover ? inOverlay(h("div", { ref: floatRef, "data-dsh-ngplus-float": "1", className: "ngp-root ngp-float", style: floatStyle },
        editing ? h("div", { className: "ngp-pop ngp-edit", style: { width: 380, maxWidth: "70vw" } },
          h("textarea", {
            value: editText, onChange: (e) => setEditText(e.target.value), rows: 3, autoFocus: true, placeholder: t("editPlaceholder"),
            className: "ngp-input",
            onKeyDown: (e) => { if (e.key === "Escape") cancelEdit(); }
          }),
          h("label", { className: "ngp-check" },
            h("input", { type: "checkbox", checked: editRollback, onChange: (e) => setEditRollback(e.target.checked) }),
            t("editRollback")),
          h("div", { className: "ngp-foot" },
            h("button", { type: "button", className: "ngp-tbtn", onClick: cancelEdit }, t("cancel")),
            h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", disabled: busy || editText.trim() === "", onClick: () => void confirmEdit() }, t("editConfirm")))
        ) : null,
        confirming ? h("div", { className: "ngp-pop ngp-confirm", style: { maxWidth: "70vw" } },
          h("div", {className:"ngp-arc-label"}, t("rollbackConfirm")),
          h("label", { className: "ngp-check" },
            h("input", { type: "checkbox", checked: restoreFiles, onChange: (e) => setRestoreFiles(e.target.checked) }),
            t("restoreFiles")),
          restoreFiles
            ? h("span", { className: "ngp-preview", "data-dsh-ngplus-preview": "1" },
                preview === null
                  ? t("rollbackPreviewChecking")
                  : preview.ok === false
                    ? h("span", { className: "ngp-note--error" }, t("rollbackPreviewFailed", { message: preview.message }))
                    : preview.mode === "none"
                      ? t("rollbackPreviewNone")
                      : preview.restored === 0 && preview.deleted === 0
                        ? t("rollbackPreviewNothing")
                        : preview.skipped > 0
                          ? t("rollbackPreviewPartial", { restored: preview.restored, deleted: preview.deleted, skipped: preview.skipped })
                          : t("rollbackPreview", { restored: preview.restored, deleted: preview.deleted }))
            : null,
          restoreFiles && preview !== null && preview.ok !== false && Array.isArray(preview.files) && preview.files.length > 0
            ? h("div", { className: "ngp-diffwrap" },
                h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline ngp-difftoggle", "data-dsh-ngplus-diff-toggle": "1", "aria-expanded": showDiff ? "true" : "false", onClick: () => { setShowDiff((v) => !v); setOpenPath(null); } },
                  showDiff ? t("diffHide") : t("diffToggle", { count: preview.files.length })),
                showDiff
                  ? h("div", { className: "ngp-difflist", "data-dsh-ngplus-diff-list": "1" },
                      preview.files.map((file) => renderDiffRow(file)),
                      preview.truncated && preview.totalFiles > preview.files.length
                        ? h("div", { className: "ngp-arc-muted" }, t("diffMore", { count: preview.totalFiles - preview.files.length }))
                        : null)
                  : null)
            : null,
          h("div", { className: "ngp-foot" },
            h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setConfirming(false); setPreview(null); } }, t("cancel")),
            h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--danger", disabled: restoreFiles && (preview === null || preview.ok !== true), onClick: () => { if (restoreFiles && (preview === null || preview.ok !== true)) return; setConfirming(false); void doRollback(restoreFiles, canEdit ? info.userText : undefined); } }, t("confirm")))
        ) : null,
        busy ? h("div", { className: "ngp-pop ngp-note" }, t("rollbackBusy")) : null,
        note !== null ? h("div", { className: note.tone === "error" ? "ngp-pop ngp-note ngp-note--error" : "ngp-pop ngp-note ngp-note--info" }, note.text) : null
        )) : null
      );
    }

    // ---- composer toolbar ----

    const PHRASES_KEY = "dsh-ngplus.phrases";
    const PHRASE_LIMIT = 50;
    function loadPhrases() { return loadPhraseObjects(); }
    // ---- composer quick menu ----
    // 原本这里有 5 个无文字小图标（提示词 / 继续 / 历史 / 收藏 / 心情）。反馈「看不懂、很乱」后
    // 收成一个带文字的「快捷 ▾」按钮 + 菜单：每项都有文字标签，不再占一排。
    const REST_ENABLED_KEY = "dsh-ngplus.restEnabled";
    function restEnabled() { return readStore(REST_ENABLED_KEY, true) !== false; }
    function setRestEnabled(on) { writeStore(REST_ENABLED_KEY, on); }

    // ---- mood companion (rest reminder) ----
    const MOOD_CHEER = ["mood.cheer1", "mood.cheer2", "mood.cheer3", "mood.cheer4"];
    const MOOD_REST = ["mood.rest1", "mood.rest2"];
    const REST_DEFAULT_MS = 45 * 60 * 1000;
    const pickOne = (arr) => arr[Math.floor(Math.random() * arr.length)] ?? arr[0];
    function restIntervalMs() {
      const raw = safeCompute(null, () => localStorage.getItem("dsh-ngplus.restIntervalMs"));
      const v = Number(raw);
      if (Number.isFinite(v) && v >= 60 * 1000) return v;
      return REST_DEFAULT_MS;
    }

    function useCompanion(ctx, sessionId, t, enabled) {
      const readRunning = () => safeCompute(false, () => ctx.sessions.list.getSnapshot().byId[sessionId]?.running === true);
      const [running, setRunning] = useState(readRunning);
      const [mood, setMood] = useState(null);
      const prev = useRef(running);
      const activeSince = useRef(null);
      const lastRemind = useRef(0);

      useEffect(() => {
        if (!enabled) return;
        const id = setInterval(() => {
          const now = Date.now();
          const r = readRunning();
          setRunning((old) => (old === r ? old : r));
          if (r && !prev.current) activeSince.current = now;
          else if (!r && prev.current) {
            activeSince.current = null;
            if (restEnabled()) setMood({ emoji: "✨", text: t(pickOne(MOOD_CHEER)), until: now + 4000 });
          }
          prev.current = r;
          if (restEnabled() && r && activeSince.current !== null && now - activeSince.current >= restIntervalMs() && now - lastRemind.current >= restIntervalMs()) {
            lastRemind.current = now;
            setMood({ emoji: "🧋", text: t(pickOne(MOOD_REST)), until: now + 6000 });
          }
          setMood((m) => (m !== null && m.until < now ? null : m));
        }, 1000);
        return () => clearInterval(id);
      }, [sessionId, ctx, t, enabled]);

      return mood;
    }

    function QuickMenu(props) {
      const { sessionId, t, ctx } = props;
      const rewindBlocked = useRewindBlocked();
      const mood = useCompanion(ctx, sessionId, t, !rewindBlocked);
      const [open, setOpen] = useState(false);
      const [view, setView] = useState("root");
      const [phraseQuery, setPhraseQuery] = useState("");
      const [phraseTag, setPhraseTag] = useState("");
      const [phraseForm, setPhraseForm] = useState(null);
      const [phrases, setPhrases] = useState(loadPhrases);
      const [phraseStats, setPhraseStats] = useState(loadPhraseStats);
      const [phraseSort, setPhraseSort] = useState("default");
      const [actions, setActions] = useState(loadQuickActions);
      const [actionEditing, setActionEditing] = useState(false);
      const [actionDraft, setActionDraft] = useState("");
      const [actionIo, setActionIo] = useState(null);
      const [actionImportDraft, setActionImportDraft] = useState("");
      const [actionNote, setActionNote] = useState(null);
      const [favs, setFavs] = useState(loadFavorites);
      const [items, setItems] = useState([]);
      const [historyStatus, setHistoryStatus] = useState("idle");
      const [historyQuery, setHistoryQuery] = useState("");
      const [historyIo, setHistoryIo] = useState(null);
      const [historyNote, setHistoryNote] = useState(null);
      const [stars, setStars] = useState(() => loadStars(sessionId));
      const [busy, setBusy] = useState(false);
      const [failed, setFailed] = useState(false);
      const [restOn, setRestOn] = useState(() => restEnabled());
      const [favQuery, setFavQuery] = useState("");
      const [favIo, setFavIo] = useState(null);
      const [favImportDraft, setFavImportDraft] = useState("");
      const [favNote, setFavNote] = useState(null);
      const [phraseIo, setPhraseIo] = useState(null);
      const [importDraft, setImportDraft] = useState("");
      const [phraseNote, setPhraseNote] = useState(null);
      const [phraseStatsConfirm, setPhraseStatsConfirm] = useState(false);
      const [exportNote, setExportNote] = useState("");

      useEffect(() => {
        if (rewindBlocked || view !== "history") return;
        let alive = true;
        setItems([]);
        setHistoryStatus("loading");
        void callApi("inputHistory", { sessionId }).then((value) => {
          if (!alive) return;
          setItems(Array.isArray(value?.items) ? value.items : []);
          setHistoryStatus("ready");
        }, () => {
          if (alive) setHistoryStatus("error");
        });
        return () => { alive = false; };
      }, [view, sessionId, rewindBlocked]);

      const close = () => { setOpen(false); setView("root"); setPhraseIo(null); setImportDraft(""); setPhraseNote(null); setPhraseStatsConfirm(false); setExportNote(""); setPhraseQuery(""); setPhraseTag(""); setPhraseForm(null); setFavIo(null); setFavImportDraft(""); setFavNote(null); setActionIo(null); setActionImportDraft(""); setActionNote(null); setHistoryQuery(""); setHistoryIo(null); setHistoryNote(null); };
      // 点菜单外部任意处收起菜单(此前只能再点一次「快捷」或选一项才能关)
      const rootRef = useRef(null);
      const kbdFocusRef = useRef(null);
      // document 级监听闭包按 [open, view] 重建；这里再存一份最新状态，避免闭包读到过期的 close / view
      const stateRef = useRef({ close, view });
      stateRef.current = { close, view };
      useEffect(() => {
        if (!open) return;
        const onDown = (e) => {
          if (rootRef.current && e.target instanceof Node && !rootRef.current.contains(e.target)) close();
        };
        document.addEventListener("pointerdown", onDown, true);
        return () => document.removeEventListener("pointerdown", onDown, true);
      }, [open]);
      // 0.8.0：快捷菜单键盘导航。监听挂在 document，关闭 / 卸载 / 切视图时移除；
      // 每次按键都从当前可见菜单重新收集可操作按钮，不缓存失效索引。
      useEffect(() => {
        if (!open) return;
        const ARROW = "Arrow";
        const KBD_DOWN = ARROW + "Down";
        const KBD_UP = ARROW + "Up";
        const onKey = (e) => {
          const root = rootRef.current;
          if (!root) return;
          const menu = root.querySelector(".ngp-menu");
          if (!menu) return;
          const target = e.target;
          const tag = String(target?.tagName ?? "").toUpperCase();
          const inField = tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable === true;
          if (e.isComposing) return;
          if (e.key === "Escape") {
            // 输入框内 Esc 只让输入框失焦，不关闭菜单；菜单内其它位置 Esc 关闭
            if (inField) {
              if (typeof target.blur === "function") target.blur();
              return;
            }
            stateRef.current.close();
            return;
          }
          if (inField) return; // 输入框内方向键 / Home / End 保留原生文本光标行为
          const actionable = [...menu.querySelectorAll("button")].filter((el) => !el.disabled);
          if (actionable.length === 0) return;
          const active = document.activeElement;
          const activeIndex = active ? actionable.indexOf(active) : -1;
          let next = -1;
          if (e.key === KBD_DOWN) next = activeIndex === -1 ? 0 : (activeIndex + 1) % actionable.length;
          else if (e.key === KBD_UP) next = activeIndex === -1 ? actionable.length - 1 : (activeIndex - 1 + actionable.length) % actionable.length;
          else if (e.key === "Home") next = 0;
          else if (e.key === "End") next = actionable.length - 1;
          else return;
          e.preventDefault();
          const el = actionable[next];
          const prev = kbdFocusRef.current;
          if (prev && prev !== el && typeof prev.classList?.remove === "function") prev.classList.remove("ngp-kbd-focus");
          if (typeof el.focus === "function") el.focus();
          if (typeof el.classList?.add === "function") el.classList.add("ngp-kbd-focus");
          kbdFocusRef.current = el;
        };
        document.addEventListener("keydown", onKey);
        return () => {
          document.removeEventListener("keydown", onKey);
          kbdFocusRef.current = null;
        };
      }, [open, view]);
      const openView = (v) => {
        if (v === "history") { setItems([]); setHistoryStatus("loading"); }
        if (v === "stars") { setStars(loadStars(sessionId)); setFavs(loadFavorites()); setFavQuery(""); }
        if (v === "actions") setActions(loadQuickActions());
        setActionEditing(false);
        setActionIo(null);
        setActionImportDraft("");
        setActionNote(null);
        setPhraseIo(null);
        setImportDraft("");
        setPhraseNote(null);
        setPhraseStatsConfirm(false);
        setPhraseQuery("");
        setPhraseTag("");
        setPhraseForm(null);
        setFavIo(null);
        setFavImportDraft("");
        setFavNote(null);
        setHistoryQuery("");
        setHistoryIo(null);
        setHistoryNote(null);
        setView(v);
      };
      const insert = (text) => { void setDraftOn(ctx, sessionId, text); close(); };
      // 0.7.3：单条新增 / 编辑表单；标签在保存时统一走 cleanPhraseTags 清洗。
      const openAddPhrase = () => { setPhraseNote(null); setPhraseForm({ index: null, title: "", text: "", tags: "" }); };
      const openEditPhrase = (p, i) => { setPhraseNote(null); setPhraseForm({ index: i, title: p.title, text: p.text, tags: p.tags.join(", ") }); };
      const closePhraseForm = () => setPhraseForm(null);
      const savePhraseFromForm = () => {
        if (phraseForm === null) return;
        const text = phraseForm.text.trim();
        if (text === "") return;
        const title = phraseForm.title.trim().slice(0, 40) || text.slice(0, 18);
        const tags = cleanPhraseTags(phraseForm.tags);
        const entry = { title, text, tags };
        if (phraseForm.index !== null) {
          const old = phrases[phraseForm.index];
          if (old && (old.title !== title || old.text !== text)) dropPhraseStat(old);
          const next = phrases.slice();
          next[phraseForm.index] = entry;
          savePhraseObjects(next);
          setPhrases(next);
        } else {
          const key = `${title}\u0000${text}`;
          const seen = new Set(phrases.map((p) => `${p.title}\u0000${p.text}`));
          if (seen.has(key)) { setPhraseNote({ tone: "error", text: t("phraseAddDup") }); return; }
          if (phrases.length >= PHRASE_LIMIT) { setPhraseNote({ tone: "error", text: t("phraseAddLimit") }); return; }
          const merged = phrases.concat([entry]);
          savePhraseObjects(merged);
          setPhrases(merged);
        }
        setPhraseForm(null);
      };
      // 点主行填入时记一次使用：count+1、lastUsedAt 记当前时间；损坏 / 超限由存储层兜底。
      const touchPhrase = (p) => {
        const key = phraseStatKey(p.title, p.text);
        const prev = phraseStats[key];
        const count = (prev && Number.isInteger(prev.count) ? prev.count : 0) + 1;
        const capped = capPhraseStats({ ...phraseStats, [key]: { count, lastUsedAt: Date.now() } });
        persistPhraseStats(capped);
        setPhraseStats(capped);
      };
      const dropPhraseStat = (p) => {
        const key = phraseStatKey(p.title, p.text);
        if (!(key in phraseStats)) return;
        const next = { ...phraseStats };
        delete next[key];
        persistPhraseStats(next);
        setPhraseStats(next);
      };
      const removePhrase = (i) => {
        const removed = phrases[i];
        const next = phrases.slice();
        next.splice(i, 1);
        savePhraseObjects(next);
        setPhrases(next);
        if (removed) dropPhraseStat(removed);
      };
      // 0.9.0：两步确认后清空全部使用统计；只写 phraseStats 存储与 state，不动片段列表 / 过滤 / 排序选择。
      const clearPhraseStats = () => {
        const next = {};
        persistPhraseStats(next);
        setPhraseStats(next);
        setPhraseStatsConfirm(false);
        setPhraseNote({ tone: "info", text: t("phraseStatsCleared") });
      };
      // 0.8.2：收藏一键转存为常用提示词片段；只写片段库，不关闭菜单、不填入输入框。
      const saveFavAsPhrase = (fav) => {
        const rawText = typeof fav.text === "string" ? fav.text : "";
        const text = rawText.trim();
        if (text === "") return;
        const singleLine = text.split(/\r?\n/).map((line) => line.trim()).join(" ").replace(/\s+/g, " ").trim();
        const title = singleLine.slice(0, 20) || t("favToPhraseFallbackTitle");
        const key = `${title}\u0000${text}`;
        const seen = new Set(phrases.map((p) => `${p.title}\u0000${p.text}`));
        if (seen.has(key)) { setFavNote({ tone: "error", text: t("phraseAddDup") }); return; }
        if (phrases.length >= PHRASE_LIMIT) { setFavNote({ tone: "error", text: t("phraseAddLimit") }); return; }
        const entry = { title, text, tags: [] };
        const merged = phrases.concat([entry]);
        savePhraseObjects(merged);
        setPhrases(merged);
        setFavNote({ tone: "info", text: t("favToPhraseDone") });
      };
      // 0.8.5：收藏消息一键复制正文到剪贴板；只写剪贴板与面板 note，不关闭菜单、不填入输入框、不改收藏顺序 / 条数。
      const onCopyFav = async (fav) => {
        const ok = await runGuarded(() => copyText(typeof fav.text === "string" ? fav.text : ""));
        setFavNote(ok.ok && ok.value === true ? { tone: "info", text: t("favCopied") } : { tone: "error", text: t("copyFailed") });
      };
      const saveActions = () => {
        const next = actionDraft.split("\n").map((line) => {
          const raw = line.trim();
          if (raw === "") return null;
          const idx = raw.indexOf("=");
          const label = idx > 0 ? raw.slice(0, idx).trim() : raw.slice(0, 12);
          const text = idx > 0 ? raw.slice(idx + 1).trim() : raw;
          return label !== "" && text !== "" ? { label: label.slice(0, QUICK_ACTION_NAME_MAX), text: text.slice(0, QUICK_ACTION_TEXT_MAX) } : null;
        }).filter(Boolean).slice(0, QUICK_ACTIONS_LIMIT);
        saveQuickActions(next);
        setActions(next);
        setActionEditing(false);
      };
      const doSend = async (text, closeAfter = true) => {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        const sent = await runGuarded(() => sendText(ctx, sessionId, text));
        setBusy(false);
        if (!sent.ok || sent.value !== true) setFailed(true);
        else if (closeAfter) close();
      };
      const doContinue = async () => { await doSend(t("continueText")); };
      const toggleRest = () => { const next = !restOn; setRestOn(next); setRestEnabled(next); };
      // 0.6.4：跨会话收藏按标题/摘要/会话 id（含短 id）大小写不敏感过滤
      const favQueryLc = favQuery.trim().toLowerCase();
      const visibleFavs = favQueryLc === "" ? favs : favs.filter((fav) => {
        const sid = String(fav.sessionId ?? "").toLowerCase();
        const deprefixedShort = shortSid(fav.sessionId).toLowerCase();
        return fav.text.toLowerCase().includes(favQueryLc)
          || sid.includes(favQueryLc)
          || deprefixedShort.includes(favQueryLc)
          || sid.slice(0, 8).includes(favQueryLc);
      });
      // 0.7.3：标题 / 正文 / 标签大小写不敏感过滤；标签 chips 单选，与搜索组合生效。
      const phraseQueryLc = phraseQuery.trim().toLowerCase();
      const visiblePhrases = phrases.filter((p) => {
        if (phraseTag !== "" && !(p.tags ?? []).includes(phraseTag)) return false;
        if (phraseQueryLc === "") return true;
        return p.title.toLowerCase().includes(phraseQueryLc)
          || p.text.toLowerCase().includes(phraseQueryLc)
          || (p.tags ?? []).some((tg) => tg.toLowerCase().includes(phraseQueryLc));
      });
      const phraseAllTags = [...new Set(phrases.flatMap((p) => p.tags ?? []))].sort();
      // 0.8.1：排序在搜索 / 标签过滤之后生效；默认保持原顺序，最近使用按 lastUsedAt 降序，
      // 最常用按 count 降序；无统计记录的排后，同分 / 同时间按原顺序稳定排列。
      const phraseStatOf = (p) => phraseStats[phraseStatKey(p.title, p.text)];
      const visibleSortedPhrases = (() => {
        if (phraseSort === "recent") {
          return visiblePhrases
            .map((p, idx) => ({ p, idx, at: phraseStatOf(p)?.lastUsedAt ?? -1 }))
            .sort((a, b) => (b.at - a.at) || (a.idx - b.idx))
            .map((x) => x.p);
        }
        if (phraseSort === "most") {
          return visiblePhrases
            .map((p, idx) => ({ p, idx, count: phraseStatOf(p)?.count ?? 0 }))
            .sort((a, b) => (b.count - a.count) || (a.idx - b.idx))
            .map((x) => x.p);
        }
        return visiblePhrases;
      })();
      // 0.7.8：历史输入按正文大小写不敏感过滤；清空恢复全部。
      const historyQueryLc = historyQuery.trim().toLowerCase();
      const visibleHistory = historyQueryLc === ""
        ? items
        : items.filter((p) => String(p ?? "").toLowerCase().includes(historyQueryLc));
      const phraseExportJson = () => JSON.stringify(phrases.map((p) => {
        const entry = { title: p.title, text: p.text };
        if (p.tags.length > 0) entry.tags = p.tags;
        return entry;
      }), null, 2);
      const onCopyExport = async () => {
        const ok = await runGuarded(() => copyText(phraseExportJson()));
        setPhraseNote(ok.ok && ok.value === true ? { tone: "info", text: t("copyDone") } : { tone: "error", text: t("copyFailed") });
      };
      // 0.8.3：复制单条片段正文到剪贴板；只写剪贴板与面板 note，不关闭菜单、不填入输入框、不计使用统计（0.8.1 统计只在点击填入时更新）。
      const onCopyPhrase = async (p) => {
        const ok = await runGuarded(() => copyText(typeof p.text === "string" ? p.text : ""));
        setPhraseNote(ok.ok && ok.value === true ? { tone: "info", text: t("phraseCopied") } : { tone: "error", text: t("copyFailed") });
      };
      const onImportPhrases = () => {
        const raw = importDraft.trim();
        if (raw === "") { setPhraseNote({ tone: "error", text: t("phraseImportEmpty") }); return; }
        let picked;
        try { picked = parsePhraseImport(raw); } catch { picked = null; }
        if (picked === null) { setPhraseNote({ tone: "error", text: t("phraseImportBadJson") }); return; }
        if (picked.length === 0) { setPhraseNote({ tone: "error", text: t("phraseImportNoValid") }); return; }
        const seen = new Set(phrases.map((p) => `${p.title}\u0000${p.text}`));
        const merged = phrases.slice();
        let added = 0; let dups = 0; let dropped = 0;
        for (const p of picked) {
          const key = `${p.title}\u0000${p.text}`;
          if (seen.has(key)) { dups += 1; continue; }
          if (merged.length >= PHRASE_LIMIT) { dropped += 1; continue; }
          seen.add(key);
          merged.push(p);
          added += 1;
        }
        savePhraseObjects(merged);
        setPhrases(merged);
        setImportDraft("");
        setPhraseIo(null);
        setPhraseNote({ tone: "info", text: t("phraseImportDone", { added, dups, dropped }) });
      };
      // 0.7.4：收藏导出。只输出 text / sessionId / turn，不落内部 id、at 时间戳；sessionTitle 暂不存储，省略。
      const favExportJson = () => JSON.stringify(favs.map((f) => ({
        text: f.text,
        sessionId: f.sessionId,
        turn: f.turn
      })), null, 2);
      const onCopyFavExport = async () => {
        const ok = await runGuarded(() => copyText(favExportJson()));
        setFavNote(ok.ok && ok.value === true
          ? { tone: "info", text: t("copyDone") }
          : { tone: "error", text: t("copyFailed") });
      };
      const onImportFavorites = () => {
        const raw = favImportDraft.trim();
        if (raw === "") { setFavNote({ tone: "error", text: t("favImportEmpty") }); return; }
        let picked;
        try { picked = parseFavoritesImport(raw); } catch { picked = null; }
        if (picked === null) { setFavNote({ tone: "error", text: t("favImportBadJson") }); return; }
        if (picked.length === 0) { setFavNote({ tone: "error", text: t("favImportNoValid") }); return; }
        const seen = new Set(favs.map((f) => `${f.sessionId}\u0000${f.turn}\u0000${f.text}`));
        const merged = favs.slice();
        let added = 0; let dups = 0; let dropped = 0; let truncated = 0;
        for (const p of picked) {
          if (p.truncated) truncated += 1;
          const key = `${p.sessionId}\u0000${p.turn}\u0000${p.text}`;
          if (seen.has(key)) { dups += 1; continue; }
          if (merged.length >= FAVORITES_LIMIT) { dropped += 1; continue; }
          seen.add(key);
          merged.push({ sessionId: p.sessionId, turn: p.turn, text: p.text, at: Date.now() });
          added += 1;
        }
        saveFavorites(merged);
        setFavs(merged);
        setFavImportDraft("");
        setFavIo(null);
        setFavNote({ tone: "info", text: t("favImportDone", { added, dups, truncated, dropped }) });
      };
      // 0.7.6：快捷动作导出。只输出 name / text，不落内部 label 等字段。
      const actionExportJson = () => JSON.stringify(actions.map((a) => ({ name: a.label, text: a.text })), null, 2);
      const onCopyActionExport = async () => {
        const ok = await runGuarded(() => copyText(actionExportJson()));
        setActionNote(ok.ok && ok.value === true
          ? { tone: "info", text: t("copyDone") }
          : { tone: "error", text: t("copyFailed") });
      };
      // 0.7.8：历史导出只读 JSON 字符串数组，按展示顺序（最新在前），最多 200 条。
      const historyExportJson = () => JSON.stringify(items.slice().reverse().slice(0, HISTORY_EXPORT_LIMIT), null, 2);
      const onCopyHistoryExport = async () => {
        const ok = await runGuarded(() => copyText(historyExportJson()));
        setHistoryNote(ok.ok && ok.value === true
          ? { tone: "info", text: t("copyDone") }
          : { tone: "error", text: t("copyFailed") });
      };
      const onImportActions = () => {
        const raw = actionImportDraft.trim();
        if (raw === "") { setActionNote({ tone: "error", text: t("actionImportEmpty") }); return; }
        let picked;
        try { picked = parseQuickActionsImport(raw); } catch { picked = null; }
        if (picked === null) { setActionNote({ tone: "error", text: t("actionImportBadJson") }); return; }
        if (picked.length === 0) { setActionNote({ tone: "error", text: t("actionImportNoValid") }); return; }
        const seen = new Set(actions.map((a) => `${a.label}\u0000${a.text}`));
        const merged = actions.slice();
        let added = 0; let dups = 0; let dropped = 0; let truncated = 0;
        for (const p of picked) {
          if (p.truncated) truncated += 1;
          const key = `${p.name}\u0000${p.text}`;
          if (seen.has(key)) { dups += 1; continue; }
          if (merged.length >= QUICK_ACTIONS_LIMIT) { dropped += 1; continue; }
          seen.add(key);
          merged.push({ label: p.name, text: p.text });
          added += 1;
        }
        saveQuickActions(merged);
        setActions(merged);
        setActionImportDraft("");
        setActionIo(null);
        setActionNote({ tone: "info", text: t("actionImportDone", { added, dups, truncated, dropped }) });
      };

      const menuRow = (label, onClick, opts = {}) => h("button", {
        type: "button",
        className: "ngp-row",
        disabled: opts.disabled === true,
        onClick
      },
        opts.icon === undefined ? null : h("span", { className: "ngp-row__icon" }, h(opts.icon)),
        h("span", { className: "ngp-row__label" }, label),
        opts.hint !== undefined
          ? h("span", { className: "ngp-row__hint" }, opts.hint)
          : opts.chevron === false ? null : h("span", { className: "ngp-row__icon" }, h(ChevronRightIcon)));

      // 0.7.1：把当前会话导出成 Markdown 文件（内容由宿主 API 生成，客户端只负责下载）
      const onExportMd = async () => {
        if (busy) return;
        setBusy(true);
        setFailed(false);
        setExportNote("");
        try {
          const value = await callApi("exportSessionMarkdown", { sessionId });
          const markdown = typeof value?.markdown === "string" ? value.markdown : "";
          if (markdown === "") { setExportNote(t("exportSessionEmpty")); return; }
          const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `ngplus-${String(sessionId).slice(-12)}.md`;
          a.style.display = "none";
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 1000);
          setExportNote(t(value?.truncated === true ? "exportSessionDoneTruncated" : "exportSessionDone", { turns: value?.turns ?? 0 }));
        } catch (error) {
          setExportNote(t("exportSessionFailed") + (error instanceof Error ? error.message : String(error)));
        } finally {
          setBusy(false);
        }
      };

      if (rewindBlocked) return null;
      return h("div", { ref: rootRef, className: "ngp-root", style: { position: "relative", display: "inline-flex", alignItems: "center" } },
        h("button", {
          type: "button",
          className: "ngp-trigger",
          title: t("quickMenuTitle"),
          onClick: () => { if (open) close(); else { setOpen(true); setView("root"); } }
        }, h("span", null, t("quickMenu")), h("span", { className: "ngp-trigger__caret" }, "▾")),
        open ? h("div", { className: "ngp-menu" },
          view === "root"
              ? h("div", null,
                  h("div", { className: "ngp-menu-group" },
                    menuRow(t("continueBtn"), () => void doContinue(), { icon: ContinueIcon, chevron: false, hint: busy ? "…" : "⏎", disabled: busy })),
                  actions.length > 0 ? h("div", { className: "ngp-menu-group", "data-dsh-ngplus-quick-actions": "1" },
                    actions.map((a) => h("button", { key: `${a.label}-${a.text.slice(0, 8)}`, type: "button", className: "ngp-row", disabled: busy, title: a.text, "data-dsh-ngplus-action-label": a.label, onClick: () => void doSend(a.text) },
                      h("span", { className: "ngp-row__label" }, a.label)))) : null,
                  h("div", { className: "ngp-menu-group" },
                    menuRow(t("phrasePanel"), () => openView("phrases"), { icon: PhraseIcon }),
                    menuRow(t("quickActions"), () => openView("actions"), { icon: PhraseIcon }),
                    menuRow(t("history"), () => openView("history"), { icon: HistoryIcon }),
                    menuRow(t("starred"), () => openView("stars"), { icon: StarIcon }),
                    menuRow(t("exportSession"), () => void onExportMd(), { icon: ArchiveIcon, chevron: false, hint: busy ? "…" : undefined, disabled: busy })),
                  h("div", { className: "ngp-menu-group" },
                    menuRow(t("restReminder"), toggleRest, { icon: RestIcon, chevron: false, hint: restOn ? t("restOn") : t("restOff") })),
                  exportNote !== "" ? h("div", { className: "ngp-note", role: "status" }, exportNote) : null,
                  failed ? h("div", { className: "ngp-note ngp-note--error" }, t("quickActionsRunFailed")) : null)
              : view === "phrases"
                ? h("div", { className: "ngp-menu__body" },
                    phraseIo === "export"
                      ? h("div", { className: "ngp-menu__body" },
                          menuRow(t("quickBack"), () => setPhraseIo(null), { icon: ChevronLeftIcon, chevron: false }),
                          h("div", { className: "ngp-note" }, t("phraseExportHint")),
                          h("textarea", { className: "ngp-input ngp-input--area", rows: 8, readOnly: true, value: phraseExportJson() }),
                          phraseNote !== null ? h("div", { className: phraseNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, phraseNote.text) : null,
                          h("div", { className: "ngp-foot" },
                            h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", onClick: () => void onCopyExport() }, t("phraseCopy")),
                            h("button", { type: "button", className: "ngp-tbtn", onClick: () => setPhraseIo(null) }, t("cancel"))))
                      : phraseIo === "import"
                        ? h("div", { className: "ngp-menu__body" },
                            menuRow(t("quickBack"), () => { setPhraseIo(null); setImportDraft(""); setPhraseNote(null); }, { icon: ChevronLeftIcon, chevron: false }),
                            h("div", { className: "ngp-note" }, t("phraseImportHint")),
                            h("textarea", { className: "ngp-input ngp-input--area", rows: 8, value: importDraft, onChange: (e) => setImportDraft(e.target.value), placeholder: t("phraseImportHint") }),
                            phraseNote !== null ? h("div", { className: phraseNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, phraseNote.text) : null,
                            h("div", { className: "ngp-foot" },
                              h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", onClick: onImportPhrases }, t("phraseImport")),
                              h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setPhraseIo(null); setImportDraft(""); setPhraseNote(null); } }, t("cancel"))))
                        : phraseForm !== null
                          ? h("div", { className: "ngp-menu__body" },
                              h("label", { className: "ngp-form-label" }, t("phraseTitleLabel")),
                              h("input", { className: "ngp-input", value: phraseForm.title, placeholder: t("phraseTitleLabel"), onChange: (e) => setPhraseForm({ ...phraseForm, title: e.target.value }) }),
                              h("label", { className: "ngp-form-label" }, t("phraseTextLabel")),
                              h("textarea", { className: "ngp-input ngp-input--area", rows: 4, value: phraseForm.text, placeholder: t("phraseTextLabel"), onChange: (e) => setPhraseForm({ ...phraseForm, text: e.target.value }) }),
                              h("label", { className: "ngp-form-label" }, t("phraseTagLabel")),
                              h("input", { className: "ngp-input", value: phraseForm.tags, placeholder: t("phraseTagPlaceholder"), "aria-label": t("phraseTagLabel"), onChange: (e) => setPhraseForm({ ...phraseForm, tags: e.target.value }) }),
                              phraseNote !== null ? h("div", { className: phraseNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, phraseNote.text) : null,
                              h("div", { className: "ngp-foot" },
                                h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", disabled: phraseForm.text.trim() === "", onClick: savePhraseFromForm }, t("phraseSave")),
                                h("button", { type: "button", className: "ngp-tbtn", onClick: closePhraseForm }, t("cancel"))))
                          : h("div", null,
                              h("input", { type: "search", className: "ngp-input", value: phraseQuery, placeholder: t("phraseSearchPlaceholder"), "aria-label": t("phraseSearchPlaceholder"), onChange: (e) => setPhraseQuery(e.target.value) }),
                              phraseAllTags.length > 0 ? h("div", { className: "ngp-chip-row" },
                                h("button", { type: "button", className: `ngp-chip${phraseTag === "" ? " ngp-chip--active" : ""}`, onClick: () => setPhraseTag("") }, t("phraseTagAll")),
                                ...phraseAllTags.map((tag) => h("button", { type: "button", className: `ngp-chip${phraseTag === tag ? " ngp-chip--active" : ""}`, onClick: () => setPhraseTag(tag) }, tag))) : null,
                              h("div", { className: "ngp-chip-row" },
                                h("span", { className: "ngp-row__hint" }, t("phraseSortLabel")),
                                ...[["default", "phraseSortDefault"], ["recent", "phraseSortRecent"], ["most", "phraseSortMost"]].map(([mode, key]) =>
                                  h("button", { type: "button", className: `ngp-chip${phraseSort === mode ? " ngp-chip--active" : ""}`, "data-dsh-ngplus-phrase-sort": mode, onClick: () => setPhraseSort(mode) }, t(key)))),
                              visiblePhrases.length === 0 ? h("div", { className: "ngp-menu-empty" }, phrases.length === 0 ? t("phraseEmpty") : t("phraseNoMatch")) : null,
                              visibleSortedPhrases.map((p) => {
                                const phraseStat = phraseStatOf(p);
                                const usageHint = phraseStat && phraseStat.count > 0
                                  ? h("span", { className: "ngp-row__hint", "data-dsh-ngplus-phrase-usage": "1" }, t("phraseUsedCount", { count: phraseStat.count }))
                                  : null;
                                return h("div", { key: `${p.title}-${p.text.slice(0, 12)}`, className: "ngp-fav" },
                                  h("button", { type: "button", className: "ngp-row ngp-fav__main", title: p.text, onClick: () => { touchPhrase(p); insert(p.text); } },
                                    h("span", { className: "ngp-row__label" }, p.title),
                                    p.tags.length > 0 ? h("span", { className: "ngp-row__hint" }, p.tags.join("、")) : null,
                                    usageHint),
                                  h("button", {
                                    type: "button", className: "ngp-tbtn", "data-dsh-ngplus-phrase-copy": "1",
                                    title: t("phraseCopy"), "aria-label": t("phraseCopy"),
                                    onClick: () => void onCopyPhrase(p)
                                  }, t("phraseCopy")),
                                  h("button", { type: "button", className: "ngp-tbtn", title: t("phraseEdit"), "aria-label": t("phraseEdit"), onClick: () => openEditPhrase(p, phrases.indexOf(p)) }, t("phraseEdit")),
                                  h("button", { type: "button", className: "ngp-tbtn ngp-fav__remove", title: t("phraseRemove"), "aria-label": t("phraseRemove"), onClick: () => removePhrase(phrases.indexOf(p)) }, "×"));
                              }),
                              phraseNote !== null ? h("div", { className: phraseNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, phraseNote.text) : null,
                              h("div", { className: "ngp-foot ngp-foot--spaced" },
                                h("button", { type: "button", className: "ngp-tbtn", onClick: openAddPhrase }, t("phraseAdd")),
                                h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setPhraseIo("export"); setPhraseNote(null); } }, t("phraseExport")),
                                h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setPhraseIo("import"); setImportDraft(""); setPhraseNote(null); } }, t("phraseImport"))),
                              Object.keys(phraseStats).length > 0
                                ? h("div", { className: "ngp-foot ngp-foot--spaced" },
                                    h("button", {
                                      type: "button",
                                      className: phraseStatsConfirm ? "ngp-tbtn ngp-tbtn--danger" : "ngp-tbtn",
                                      "data-dsh-ngplus-phrase-stats-clear": "1",
                                      onClick: () => (phraseStatsConfirm ? clearPhraseStats() : setPhraseStatsConfirm(true))
                                    }, t(phraseStatsConfirm ? "phraseStatsClearConfirm" : "phraseStatsClear")),
                                    phraseStatsConfirm
                                      ? h("button", { type: "button", className: "ngp-tbtn", onClick: () => setPhraseStatsConfirm(false) }, t("cancel"))
                                      : null)
                                : null))
              : view === "actions"
                ? h("div", { className: "ngp-menu__body", "data-dsh-ngplus-actions-view": "1" },
                    menuRow(t("quickBack"), () => setView("root"), { icon: ChevronLeftIcon, chevron: false }),
                    actionIo === "export"
                      ? h("div", { className: "ngp-menu__body" },
                          menuRow(t("quickBack"), () => { setActionIo(null); setActionNote(null); }, { icon: ChevronLeftIcon, chevron: false }),
                          h("div", { className: "ngp-note" }, t("actionExportHint")),
                          h("textarea", { className: "ngp-input ngp-input--area", rows: 8, readOnly: true, value: actionExportJson() }),
                          actionNote !== null ? h("div", { className: actionNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, actionNote.text) : null,
                          h("div", { className: "ngp-foot" },
                            h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", onClick: () => void onCopyActionExport() }, t("phraseCopy")),
                            h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setActionIo(null); setActionNote(null); } }, t("cancel"))))
                      : actionIo === "import"
                        ? h("div", { className: "ngp-menu__body" },
                            menuRow(t("quickBack"), () => { setActionIo(null); setActionImportDraft(""); setActionNote(null); }, { icon: ChevronLeftIcon, chevron: false }),
                            h("div", { className: "ngp-note" }, t("actionImportHint")),
                            h("textarea", { className: "ngp-input ngp-input--area", rows: 8, value: actionImportDraft, onChange: (e) => setActionImportDraft(e.target.value), placeholder: t("actionImportHint") }),
                            actionNote !== null ? h("div", { className: actionNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, actionNote.text) : null,
                            h("div", { className: "ngp-foot" },
                              h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", onClick: onImportActions }, t("actionImport")),
                              h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setActionIo(null); setActionImportDraft(""); setActionNote(null); } }, t("cancel"))))
                        : actionEditing
                          ? h("div", { className: "ngp-menu__body" },
                              h("textarea", { className: "ngp-input ngp-input--area", value: actionDraft, rows: 4, onChange: (e) => setActionDraft(e.target.value), placeholder: t("quickActionsHint") }),
                              h("div", { className: "ngp-foot" },
                                h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", onClick: saveActions }, t("phraseSave")),
                                h("button", { type: "button", className: "ngp-tbtn", onClick: () => setActionEditing(false) }, t("cancel"))))
                          : h("div", null,
                              h("div", { className: "ngp-menu-empty" },
                                h("span", null, t("quickActions")),
                                h("span", { className: "ngp-row__hint" }, t("actionCountHint", { count: actions.length, limit: QUICK_ACTIONS_LIMIT }))),
                              actions.length === 0 ? h("div", { className: "ngp-menu-empty" }, t("quickActionsEmpty")) : null,
                              actions.map((a) => h("button", { key: `${a.label}-${a.text.slice(0, 8)}`, type: "button", className: "ngp-row", disabled: busy, title: a.text, onClick: () => void doSend(a.text) },
                                h("span", { className: "ngp-row__label" }, a.label),
                                h("span", { className: "ngp-row__hint" }, a.text.slice(0, 24) + (a.text.length > 24 ? "…" : "")))),
                              actionNote !== null ? h("div", { className: actionNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, actionNote.text) : null,
                              h("div", { className: "ngp-foot ngp-foot--spaced" },
                                h("button", { type: "button", className: "ngp-tbtn", "data-dsh-ngplus-actions-edit": "1", onClick: () => { setActionDraft(actions.map((a) => `${a.label} = ${a.text}`).join("\n")); setActionEditing(true); setActionIo(null); } }, t("quickActionsEdit")),
                                h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setActionIo("export"); setActionEditing(false); setActionNote(null); } }, t("actionExport")),
                                h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setActionIo("import"); setActionImportDraft(""); setActionEditing(false); setActionNote(null); } }, t("actionImport")))))
                : view === "history"
                  ? h("div", { className: "ngp-menu__body" },
                      menuRow(t("quickBack"), () => setView("root"), { icon: ChevronLeftIcon, chevron: false }),
                      historyStatus === "loading" || historyStatus === "error"
                        ? h("div", { className: "ngp-menu-empty", role: "status" }, t(historyStatus === "loading" ? "historyLoading" : "historyUnavailable"))
                        : historyIo === "export"
                          ? h("div", { className: "ngp-menu__body" },
                              menuRow(t("quickBack"), () => { setHistoryIo(null); setHistoryNote(null); }, { icon: ChevronLeftIcon, chevron: false }),
                              h("div", { className: "ngp-note" }, t("historyExportHint")),
                              h("textarea", { className: "ngp-input ngp-input--area", rows: 8, readOnly: true, value: historyExportJson() }),
                              historyNote !== null ? h("div", { className: historyNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, historyNote.text) : null,
                              h("div", { className: "ngp-foot" },
                                h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", onClick: () => void onCopyHistoryExport() }, t("phraseCopy")),
                                h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setHistoryIo(null); setHistoryNote(null); } }, t("cancel"))))
                          : h("div", null,
                              items.length > 0 ? h("input", { type: "search", className: "ngp-input", value: historyQuery, placeholder: t("historySearchPlaceholder"), "aria-label": t("historySearchPlaceholder"), onChange: (e) => setHistoryQuery(e.target.value) }) : null,
                              items.length === 0
                                ? h("div", { className: "ngp-menu-empty" }, t("historyEmpty"))
                                : h("div", null,
                                    h("div", { className: "ngp-row__hint" }, t("historyCountHint", { count: items.length, shown: visibleHistory.length })),
                                    visibleHistory.length === 0
                                      ? h("div", { className: "ngp-menu-empty" }, t("historyNoMatch"))
                                      : visibleHistory.slice().reverse().map((p, i) => h("button", { key: `${i}-${String(p).slice(0, 20)}`, type: "button", className: "ngp-row", onClick: () => insert(p) }, h("span", { className: "ngp-row__label" }, p)))),
                              h("div", { className: "ngp-foot ngp-foot--spaced" },
                                h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setHistoryIo("export"); setHistoryNote(null); } }, t("historyExport")))))
                  : h("div", { className: "ngp-menu__body" },
                      menuRow(t("quickBack"), () => setView("root"), { icon: ChevronLeftIcon, chevron: false }),
                      stars.length === 0
                        ? h("div", { className: "ngp-menu-empty" }, t("starredEmpty"))
                        : stars.map((turn) => h("button", { key: String(turn), type: "button", className: "ngp-row", onClick: () => { jumpToTurn(turn); close(); } },
                            h("span", { className: "ngp-row__icon" }, h(StarIcon, { filled: true })),
                            h("span", { className: "ngp-row__label" }, t("starTurn", { turn })))),
                      h("div", { className: "ngp-menu-group", "data-dsh-ngplus-favorites": "1" },
                        favIo === "export"
                          ? h("div", { className: "ngp-menu__body" },
                              menuRow(t("quickBack"), () => { setFavIo(null); setFavNote(null); }, { icon: ChevronLeftIcon, chevron: false }),
                              h("div", { className: "ngp-note" }, t("favExportHint")),
                              h("textarea", { className: "ngp-input ngp-input--area", rows: 8, readOnly: true, value: favExportJson() }),
                              favNote !== null ? h("div", { className: favNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, favNote.text) : null,
                              h("div", { className: "ngp-foot" },
                                h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", onClick: () => void onCopyFavExport() }, t("phraseCopy")),
                                h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setFavIo(null); setFavNote(null); } }, t("cancel"))))
                          : favIo === "import"
                            ? h("div", { className: "ngp-menu__body" },
                                menuRow(t("quickBack"), () => { setFavIo(null); setFavImportDraft(""); setFavNote(null); }, { icon: ChevronLeftIcon, chevron: false }),
                                h("div", { className: "ngp-note" }, t("favImportHint")),
                                h("textarea", { className: "ngp-input ngp-input--area", rows: 8, value: favImportDraft, onChange: (e) => setFavImportDraft(e.target.value), placeholder: t("favImportHint") }),
                                favNote !== null ? h("div", { className: favNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, favNote.text) : null,
                                h("div", { className: "ngp-foot" },
                                  h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", onClick: onImportFavorites }, t("favImport")),
                                  h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setFavIo(null); setFavImportDraft(""); setFavNote(null); } }, t("cancel"))))
                            : h("div", null,
                                h("div", { className: "ngp-menu-empty" },
                                  h("span", null, t("favoriteAll")),
                                  h("span", { className: "ngp-row__hint" }, t("favCountHint", { count: favs.length, limit: FAVORITES_LIMIT }))),
                                favs.length > 0 ? h("input", { type: "search", className: "ngp-input", value: favQuery, placeholder: t("favSearchPlaceholder"), "aria-label": t("favSearchPlaceholder"), onChange: (e) => setFavQuery(e.target.value) }) : null,
                                favs.length === 0 ? null
                                  : visibleFavs.length === 0
                                    ? h("div", { className: "ngp-menu-empty" }, t("favNoMatch"))
                                    : visibleFavs.slice().reverse().map((fav) => h("div", { key: `${fav.sessionId}-${fav.turn}`, className: "ngp-fav" },
                                      h("button", {
                                        type: "button", className: "ngp-row ngp-fav__main", title: `${t("favoriteClickHint")}\n${fav.text}`,
                                        onClick: () => insert(fav.text)
                                      },
                                        h("span", { className: "ngp-row__icon" }, h(StarIcon, { filled: true })),
                                        h("span", { className: "ngp-row__label ngp-fav__label" }, `${t("favoriteItem", { sid: `#${shortSid(fav.sessionId)}`, turn: fav.turn })} · ${fav.text.slice(0, 36)}${fav.text.length > 36 ? "…" : ""}`)),
                                      h("button", {
                                        type: "button", className: "ngp-tbtn", "data-dsh-ngplus-fav-copy": "1",
                                        title: t("phraseCopy"), "aria-label": t("phraseCopy"),
                                        onClick: () => void onCopyFav(fav)
                                      }, t("phraseCopy")),
                                      h("button", {
                                        type: "button", className: "ngp-tbtn ngp-fav__to-phrase", "data-dsh-ngplus-fav-to-phrase": "1",
                                        title: t("favToPhrase"), "aria-label": t("favToPhrase"),
                                        onClick: () => saveFavAsPhrase(fav)
                                      }, t("favToPhrase")),
                                      h("button", {
                                        type: "button", className: "ngp-tbtn ngp-fav__remove", title: t("favoriteRemove"), "aria-label": t("favoriteRemove"),
                                        onClick: () => { removeFavorite(fav.sessionId, fav.turn); setFavs(loadFavorites()); }
                                      }, "×"))),
                                favNote !== null ? h("div", { className: favNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, favNote.text) : null,
                                h("div", { className: "ngp-foot ngp-foot--spaced" },
                                  h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setFavIo("export"); setFavNote(null); } }, t("favExport")),
                                  h("button", { type: "button", className: "ngp-tbtn", onClick: () => { setFavIo("import"); setFavImportDraft(""); setFavNote(null); } }, t("favImport"))))))) : null,
        mood !== null ? h("div", { className: "ngp-mood" }, mood.text) : null
      );
    }

    // ---- settings panel: 存档（官方槽 plugins.bundle.config，按包名挂在插件详情页） ----
    const SELF_NAME = "@xiaoyuyu6420/dsh-ngplus";
    function fmtBytes(n) {
      const v = Number(n) || 0;
      if (v < 1024) return `${v} B`;
      if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
      return `${(v / 1024 / 1024).toFixed(1)} MB`;
    }
    function fmtTime(ms) {
      try {
        const d = new Date(ms);
        const p = (x) => String(x).padStart(2, "0");
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
      } catch { return ""; }
    }

    function ArchivePanel(props) {
      const view = props?.view === "summary" ? "summary" : "page";
      const tRef = useRef(typeof props?.t === "function" ? props.t : null);
      if (typeof props?.t === "function") tRef.current = props.t;
      const T = (key, params) => {
        const fn = tRef.current;
        if (typeof fn === "function") return fn(key, params);
        return ZH[key] ?? key;
      };
      const [status, setStatus] = useState(null);
      const [list, setList] = useState(null);
      const [detail, setDetail] = useState(null);
      const [busy, setBusy] = useState("");
      const [note, setNote] = useState(null);
      const [confirmDelete, setConfirmDelete] = useState(null);
      const [confirmRestore, setConfirmRestore] = useState(null);
      // 0.8.4 存档列表搜索：搜索词留在组件状态，refresh 后仍生效；过滤只影响列表展示，不改 archives 原始数据。
      const [archiveQuery, setArchiveQuery] = useState("");
      // 0.3.0 导出/导入：fileRef 指向隐藏的 <input type=file>；importPreview 是 dryRun 预览结果。
      const fileRef = useRef(null);
      const [importPreview, setImportPreview] = useState(null);
      // 校验/演练结果徽标:Map<archiveId, ok>;只在本次面板会话内保留,刷新列表后不持久化。
      const [badges, setBadges] = useState(() => new Map());
      const mountedRef = useRef(true);
      useEffect(() => () => { mountedRef.current = false; }, []);

      const markBadge = (id, ok) => setBadges((prev) => { const next = new Map(prev); next.set(id, ok === true); return next; });

      const refresh = async () => {
        const [s, l] = await Promise.all([settle(callApi("status", {})), settle(callApi("archiveList", {}))]);
        if (!mountedRef.current) return;
        if (s.ok) setStatus(s.value);
        if (l.ok) setList(l.value);
        if (!s.ok && !l.ok) setNote({ tone: "error", text: T("arcLoadFailed") });
      };
      useEffect(() => { void refresh(); }, []);

      if (view === "summary") return h("div", { className: "ngp-root ngp-note" }, T("arcSummary"));

      const enabled = status === null ? true : status.archiveEnabled !== false;
      const archives = Array.isArray(list?.archives) ? list.archives : [];
      const archiveQueryLc = archiveQuery.trim().toLowerCase();
      const archiveFiltering = archiveQueryLc !== "";
      const archiveMatches = (a) => {
        if (!archiveFiltering) return true;
        const hay = [a?.title, a?.name, a?.label, a?.id]
          .filter((v) => typeof v === "string" && v !== "")
          .join(" ").toLowerCase();
        return hay.includes(archiveQueryLc);
      };
      const visibleArchives = archives.filter(archiveMatches);
      const act = async (key, fn) => {
        if (busy !== "") return { ok: false, skipped: true };
        setBusy(key);
        setNote(null);
        const result = await runGuarded(fn);
        if (!mountedRef.current) return { ok: false };
        setBusy("");
        if (!result.ok) {
          setNote({ tone: "error", text: T("arcErrorPrefix") + result.message });
          return result;
        }
        return result;
      };

      const onBackup = async () => {
        const r = await act("backup", () => callApi("archiveCreate", { label: "" }));
        if (r.ok) {
          const v = r.value ?? {};
          const pruned = Array.isArray(v.pruned) ? v.pruned.length : 0;
          setNote({ tone: "info", text: pruned > 0
            ? T("arcCreatedPruned", { sessions: v.sessions ?? 0, files: v.files ?? 0, size: fmtBytes(v.bytes), pruned })
            : T("arcCreated", { sessions: v.sessions ?? 0, files: v.files ?? 0, size: fmtBytes(v.bytes) }) });
          await refresh();
        }
      };
      // 0.7.0：把校验失败的原因码与路径直接摆出来（最多 3 条），不再只报个数
      const issuesBrief = (issues) => {
        const list = Array.isArray(issues) ? issues : [];
        const parts = list.slice(0, 3).map((it) => {
          const reason = it !== null && typeof it === "object" && typeof it.reason === "string" ? it.reason : "unknown";
          const p = it !== null && typeof it === "object" && typeof it.path === "string" && it.path !== "" ? ` ${it.path}` : "";
          return reason + p;
        });
        return parts.join("; ") + (list.length > 3 ? ` …(+${list.length - 3})` : "");
      };
      const onVerify = async (id) => {
        const r = await act(`verify:${id}`, () => callApi("archiveVerify", { id }));
        if (r.ok) {
          const v = r.value ?? {};
          markBadge(id, v.ok === true);
          setNote(v.ok
            ? { tone: "info", text: T("arcVerifyOk", { files: v.files ?? 0 }) }
            : { tone: "error", text: T("arcVerifyBad", { missing: (v.missing ?? []).length, mismatched: (v.mismatched ?? []).length }) + " · " + issuesBrief(v.issues) });
        }
      };
      const onVerifyAll = async () => {
        const r = await act("verify-all", () => callApi("archiveVerify", {}));
        if (r.ok) {
          const v = r.value ?? {};
          const all = Array.isArray(v.archives) ? v.archives : [];
          const bad = [];
          for (const a of all) {
            if (a === null || typeof a !== "object" || typeof a.id !== "string") continue;
            markBadge(a.id, a.ok === true);
            if (a.ok !== true) bad.push(a);
          }
          const extra = v.truncated === true ? " " + T("arcVerifyTruncated", { count: all.length }) : "";
          setNote(bad.length === 0
            ? { tone: "info", text: T("arcVerifyAllOk", { total: all.length }) + extra }
            : { tone: "error", text: T("arcVerifyAllBad", { bad: bad.length, total: all.length, detail: bad.slice(0, 3).map((a) => `${a.id}: ${issuesBrief(a.issues)}`).join(" | ") }) + extra });
        }
      };
      const onDrill = async (id) => {
        const r = await act(`drill:${id}`, () => callApi("archiveDrill", { id }));
        if (r.ok) {
          const v = r.value ?? {};
          markBadge(id, v.ok === true);
          setNote(v.ok
            ? { tone: "info", text: T("arcDrillOk", { sessions: v.sessions ?? 0, files: v.files ?? 0 }) }
            : { tone: "error", text: T("arcDrillBad", { count: (v.mismatched ?? []).length }) });
        }
      };
      const onDetail = async (id) => {
        const r = await act(`detail:${id}`, () => callApi("archiveDetail", { id }));
        if (r.ok) { setDetail(r.value ?? null); setConfirmRestore(null); }
      };
      const onRestore = async (id, workspace, sessionId) => {
        const key = `${id}/${workspace}/${sessionId}`;
        if (confirmRestore !== key) { setConfirmRestore(key); setConfirmDelete(null); return; }
        setConfirmRestore(null);
        const r = await act(`restore:${key}`, () => callApi("archiveRestoreSession", { id, workspace, sessionId }));
        if (r.ok) setNote({ tone: "info", text: T("arcRestoreOk", { files: r.value?.restored ?? 0 }) });
      };
      const onDelete = async (id) => {
        if (confirmDelete !== id) { setConfirmDelete(id); setConfirmRestore(null); return; }
        setConfirmDelete(null);
        const r = await act(`delete:${id}`, () => callApi("archiveDelete", { id }));
        if (r.ok) {
          if (detail !== null && detail.id === id) setDetail(null);
          await refresh();
        }
      };
      const onToggle = async (next) => {
        const r = await act("toggle", () => callApi("setArchiveEnabled", { enabled: next }));
        if (r.ok) await refresh();
      };
      const onAutoToggle = async (next) => {
        const r = await act("auto", () => callApi("setAutoBackup", { enabled: next }));
        if (r.ok) await refresh();
      };
      const onAutoHours = async (hours) => {
        const r = await act("auto", () => callApi("setAutoBackup", { enabled: true, intervalHours: hours }));
        if (r.ok) await refresh();
      };

      const TRANSFER_TIMEOUT_MS = 90_000;
      const onExport = async () => {
        if (busy !== "" || !enabled) return;
        setBusy("export");
        setNote(null);
        setImportPreview(null);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TRANSFER_TIMEOUT_MS);
        try {
          const res = await fetch("/dsh-ngplus/transfer/export", { method: "GET", signal: controller.signal });
          if (!res.ok) {
            let msg = `HTTP ${res.status}`;
            try { const j = await res.json(); if (j?.error?.message) msg = j.error.message; } catch {}
            throw new Error(msg);
          }
          const blob = await res.blob();
          const cd = res.headers.get("content-disposition") ?? "";
          const m = /filename="([^"]+)"/.exec(cd);
          const name = m ? m[1] : "dsh-ngplus-export.zip";
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = name;
          a.style.display = "none";
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 60000);
          if (mountedRef.current) setNote({ tone: "info", text: T("arcExportDone") });
        } catch (error) {
          const aborted = error instanceof Error && error.name === "AbortError";
          const message = aborted ? T("arcTransferTimeout") : (error instanceof Error ? error.message : String(error));
          if (mountedRef.current) setNote({ tone: "error", text: T("arcExportFailed", { message }) });
        } finally {
          clearTimeout(timer);
          if (mountedRef.current) setBusy("");
        }
      };
      const onPickFile = () => {
        if (busy !== "" || !enabled) return;
        setNote(null);
        setImportPreview(null);
        const input = fileRef.current;
        if (input) { input.value = ""; input.click(); }
      };
      const postImport = async (buf, dryRun, signal) => {
        const res = await fetch(`/dsh-ngplus/transfer/import?dryRun=${dryRun ? 1 : 0}`, {
          method: "POST",
          headers: { "content-type": "application/zip" },
          body: buf,
          signal
        });
        let body = null;
        try { body = await res.json(); } catch {}
        if (!res.ok || body?.ok !== true) throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
        return body.value ?? {};
      };
      const onFileChosen = async (e) => {
        const input = fileRef.current;
        const file = e?.target?.files?.[0];
        if (!file || busy !== "") return;
        setBusy("import-preview");
        setNote(null);
        setImportPreview(null);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TRANSFER_TIMEOUT_MS);
        try {
          const summary = await postImport(await file.arrayBuffer(), true, controller.signal);
          if (mountedRef.current) setImportPreview({ file, summary });
        } catch (error) {
          const aborted = error instanceof Error && error.name === "AbortError";
          const message = aborted ? T("arcTransferTimeout") : (error instanceof Error ? error.message : String(error));
          if (mountedRef.current) setNote({ tone: "error", text: T("arcImportFailed", { message }) });
        } finally {
          clearTimeout(timer);
          if (input) input.value = ""; // 重置后再选同一文件也能触发 onChange
          if (mountedRef.current) setBusy("");
        }
      };
      const onImportConfirm = async () => {
        const pending = importPreview;
        if (pending === null || busy !== "") return;
        setImportPreview(null);
        setBusy("import");
        setNote(null);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TRANSFER_TIMEOUT_MS);
        try {
          const value = await postImport(await pending.file.arrayBuffer(), false, controller.signal);
          if (mountedRef.current) setNote({ tone: "info", text: T("arcImportDone", { written: value.imported ?? value.willWrite ?? 0, skipped: value.skipped ?? 0 }) });
          await refresh();
        } catch (error) {
          const aborted = error instanceof Error && error.name === "AbortError";
          const message = aborted ? T("arcTransferTimeout") : (error instanceof Error ? error.message : String(error));
          if (mountedRef.current) setNote({ tone: "error", text: T("arcImportFailed", { message }) });
        } finally {
          clearTimeout(timer);
          if (mountedRef.current) setBusy("");
        }
      };

      const header = h("div", { className: "ngp-arc-header" },
        h("div", { className: "ngp-arc-title" }, h("span", { className: "ngp-row__icon" }, h(ArchiveIcon)), T("arcTitle")),
        h("div", { className: "ngp-arc-muted" }, T("arcHint")),
        status === null ? null : h("div", { className: "ngp-arc-stats" },
          h("div", { className: "ngp-arc-stat-main" }, T("arcStats", {
            archives: status.archives ?? 0,
            size: fmtBytes(status.archiveBytes),
            sessions: status.checkpointSessions ?? 0,
            cpSize: fmtBytes(status.checkpointBytes)
          })),
          h("details", { className: "ngp-arc-path" }, h("summary", null, T("arcDir")),
            h("code", {title:String(status.dir ?? "")}, String(status.dir ?? "")))));

      const coinstall = status?.coinstalled?.rewind === true
        ? h("div", { className: "ngp-warn" }, h("span", { className: "ngp-warn__icon" }, h(WarnIcon)), T("arcCoinstall"))
        : null;

      const controls = h("div", { className: "ngp-arc-controls" },
        h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", disabled: busy !== "" || !enabled, onClick: () => void onBackup() }, busy === "backup" ? T("arcBusy") : T("arcBackup")),
        h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", disabled: busy !== "" || archives.length === 0, onClick: () => void onVerifyAll() }, busy === "verify-all" ? T("arcBusy") : T("arcVerifyAll")),
        h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", disabled: busy !== "", onClick: () => { setNote(null); void refresh(); } }, T("arcRefresh")),
        h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", disabled: busy !== "" || !enabled, onClick: () => void onExport() }, busy === "export" ? T("arcExportBusy") : T("arcExport")),
        h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", disabled: busy !== "" || !enabled, onClick: () => onPickFile() }, busy === "import-preview" || busy === "import" ? T("arcImportBusy") : T("arcImport")),
        h("input", { ref: fileRef, type: "file", accept: ".zip,application/zip", style: { display: "none" }, onChange: (e) => void onFileChosen(e) }),
        h("label", { className: "ngp-check ngp-check--muted" },
          h("input", { type: "checkbox", checked: enabled, disabled: busy !== "", onChange: (e) => void onToggle(e.target.checked) }),
          T("arcEnable")),
        h("label", { className: "ngp-check ngp-check--muted" },
          h("input", { type: "checkbox", checked: list?.autoBackup?.enabled === true, disabled: busy !== "" || !enabled, "data-dsh-ngplus-auto-backup": "toggle", onChange: (e) => void onAutoToggle(e.target.checked) }),
          T("arcAuto")),
        h("select", {
          className: "ngp-input ngp-auto-hours",
          "aria-label": T("arcAuto"),
          value: String(list?.autoBackup?.intervalHours ?? 24),
          disabled: busy !== "" || !enabled || list?.autoBackup?.enabled !== true,
          onChange: (e) => void onAutoHours(Number(e.target.value))
        }, [6, 12, 24, 48, 168].map((hrs) => h("option", { key: hrs, value: String(hrs) }, T("arcAutoEvery", { h: hrs })))));

      const autoInfo = list?.autoBackup?.enabled === true ? h("div", { className: "ngp-arc-muted", "data-dsh-ngplus-auto-backup": "info" },
        [
          typeof list.autoBackup.nextAt === "number" ? T("arcAutoNext", { time: fmtTime(list.autoBackup.nextAt) }) : "",
          typeof list.autoBackup.lastSuccessAt === "number" ? T("arcAutoLast", { time: fmtTime(list.autoBackup.lastSuccessAt) }) : "",
          (list.autoBackup.failures ?? 0) > 0 ? T("arcAutoFailed", { n: list.autoBackup.failures }) : ""
        ].filter((x) => x !== "").join(" · ")) : null;

      const noteBox = note === null ? null : h("div", { className: note.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, note.text);

      const badgeFor = (id) => {
        const ok = badges.get(id);
        if (ok === undefined) return null;
        return h("span", { className: ok ? "ngp-badge ngp-badge--ok" : "ngp-badge ngp-badge--bad" }, ok ? T("arcBadgeOk") : T("arcBadgeBad"));
      };

      const importBox = importPreview === null ? null : h("div", { className: "ngp-arc ngp-arc--detail" },
        h("div", { className: "ngp-arc-label" }, importPreview.file.name),
        h("div", { className: "ngp-arc-muted" }, T("arcImportPreview", {
          files: importPreview.summary.files ?? 0,
          sessions: (importPreview.summary.sessions ?? []).length,
          archives: (importPreview.summary.archives ?? []).length,
          size: fmtBytes(importPreview.summary.bytes),
          willWrite: importPreview.summary.willWrite ?? 0,
          skipped: importPreview.summary.skipped ?? 0
        })),
        h("div", { className: "ngp-arc-row ngp-arc-row--actions" },
          h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", disabled: busy !== "", onClick: () => void onImportConfirm() }, T("arcImportConfirm")),
          h("button", { type: "button", className: "ngp-tbtn", onClick: () => setImportPreview(null) }, T("arcImportCancel"))));

      const rows = visibleArchives.map((a) => {
        const deleting = confirmDelete === a.id;
        const opened = detail !== null && detail.id === a.id;
        return h("div", { key: a.id, className: "ngp-arc" },
          h("div", { className: "ngp-arc-row" },
            h("span", { className: "ngp-arc-label" }, a.label || a.id),
            a.manifestDamaged ? h("span", { className: "ngp-badge ngp-badge--bad", role:"status" }, T("arcManifestBad")) : badgeFor(a.id),
            h("span", { className: "ngp-arc-muted" }, fmtTime(a.createdAt)),
            h("span", { className: "ngp-arc-muted" }, `${a.sessions} 会话 · ${a.files} 文件 · ${fmtBytes(a.bytes)}`)),
          h("div", { className: "ngp-arc-row ngp-arc-row--actions" },
            h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", disabled: busy !== "", onClick: () => void onVerify(a.id) }, busy === `verify:${a.id}` ? T("arcBusy") : T("arcVerify")),
            h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", disabled: busy !== "" || !enabled, onClick: () => void onDrill(a.id) }, busy === `drill:${a.id}` ? T("arcBusy") : T("arcDrill")),
            h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", disabled: busy !== "", onClick: () => void onDetail(a.id) }, opened ? T("arcDetailClose") : T("arcSessionsBtn")),
            h("button", { type: "button", className: deleting ? "ngp-tbtn ngp-tbtn--danger" : "ngp-tbtn ngp-tbtn--ghost-danger", disabled: busy !== "", onClick: () => void onDelete(a.id) }, deleting ? T("arcConfirmDelete") : T("arcDelete")),
            deleting ? h("button", { type: "button", className: "ngp-tbtn", onClick: () => setConfirmDelete(null) }, T("arcCancel")) : null));
      });

      const detailBox = detail === null ? null : h("div", { className: "ngp-arc ngp-arc--detail" },
        h("div", { className: "ngp-arc-label" }, `${T("arcDetailTitle")} · ${detail.label || detail.id}`),
        detail.manifestDamaged ? h("div", { className:"ngp-note ngp-note--error", role:"status" }, T("arcManifestBad")) : null,
        h("div", { className: "ngp-arc-muted" }, Array.isArray(detail.settings) && detail.settings.length > 0
          ? T("arcDetailSettings", { list: detail.settings.join("、") })
          : T("arcDetailSettingsNone")),
        h("div", { className: "ngp-arc-muted" }, T("arcDetailSkills", { count: Array.isArray(detail.skills) ? detail.skills.length : 0 })),
        h("div", { className: "ngp-arc-label ngp-arc-label--sub" }, T("arcDetailSessions", { count: Array.isArray(detail.sessions) ? detail.sessions.length : 0 })),
        !Array.isArray(detail.sessions) || detail.sessions.length === 0
          ? h("div", { className: "ngp-arc-muted" }, T("arcDetailNone"))
          : detail.sessions.map((s) => {
              const key = `${detail.id}/${s.workspace}/${s.sessionId}`;
              const confirming = confirmRestore === key;
              return h("div", { key, className: "ngp-arc-row" },
                h("span", { className: "ngp-arc-id", title:s.sessionId }, s.sessionId),
                h("span", { className: "ngp-arc-muted" }, `${fmtBytes(s.bytes)} · ${fmtTime(s.mtimeMs)}`),
                h("details", {className:"ngp-arc-path"}, h("summary", null, T("arcDir")), h("code", {title:s.workspace},s.workspace)),
                h("button", { type: "button", className: confirming ? "ngp-tbtn ngp-tbtn--primary" : "ngp-tbtn ngp-tbtn--outline", disabled: busy !== "" || !enabled || detail.manifestDamaged === true, onClick: () => void onRestore(detail.id, s.workspace, s.sessionId) }, confirming ? T("arcConfirmRestore") : T("arcRestore")),
                confirming ? h("button", { type: "button", className: "ngp-tbtn", onClick: () => setConfirmRestore(null) }, T("arcCancel")) : null);
            }));

      const searchBox = archives.length > 0 ? h("div", { className: "ngp-arc-search" },
        h("input", {
          type: "search",
          className: "ngp-input ngp-arc-search-input",
          "data-dsh-ngplus-archive-search": "1",
          value: archiveQuery,
          placeholder: T("arcSearchPlaceholder"),
          "aria-label": T("arcSearchPlaceholder"),
          onChange: (e) => setArchiveQuery(e.target.value)
        }),
        archiveFiltering
          ? h("span", { className: "ngp-row__hint" }, T("arcSearchCount", { shown: visibleArchives.length, total: archives.length }))
          : null,
        archiveFiltering && visibleArchives.length > 0
          ? h("button", { type: "button", className: "ngp-tbtn", onClick: () => setArchiveQuery("") }, T("arcSearchClear"))
          : null)
        : null;

      const searchEmpty = archiveFiltering && visibleArchives.length === 0
        ? h("div", { className: "ngp-menu-empty" },
            h("div", null, T("arcSearchEmpty")),
            h("button", { type: "button", className: "ngp-tbtn", onClick: () => setArchiveQuery("") }, T("arcSearchClear")))
        : null;

      return h("div", { className: "ngp-root ngp-arc-panel" },
        header,
        coinstall,
        controls,
        autoInfo,
        searchBox,
        h("div", { className: "ngp-arc-muted" }, T("arcTransferHint")),
        noteBox,
        importBox,
        archives.length === 0 && list !== null ? h("div", { className: "ngp-menu-empty" }, T("arcEmpty")) : null,
        searchEmpty,
        rows.length > 0 ? h("div", { className: "ngp-arc-list" }, rows) : null,
        detailBox,
        h(GovernanceSection, { ctx: props.ctx, T }));
    }

    // ---- 0.3.0 M6: 归档治理（宿主归档集枚举 / 取消归档 / 删除进回收站 / 回收站还原与清除） ----
    // 宿主只暴露 archivedSessionIds 集合；条目摘要来自 lineage.json 的摘要与 persistence.stat 的 header。
    function GovernanceSection(props) {
      const { ctx } = props;
      const T = (key, params) => {
        if (typeof props.T === "function") return props.T(key, params);
        return ZH[key] ?? key;
      };
      const [list, setList] = useState(null);
      const [error, setError] = useState("");
      const [query, setQuery] = useState("");
      const [busy, setBusy] = useState("");
      const [confirmDel, setConfirmDel] = useState(null);
      const [recycle, setRecycle] = useState(null);
      const [confirmPurge, setConfirmPurge] = useState(null);
      const [confirmPurgeAll, setConfirmPurgeAll] = useState(false);
      const [flash, setFlash] = useState("");
      const aliveRef = useRef(true);
      const loadGov = async (q) => {
        const r = await settle(callApi("governanceList", { query: q }));
        if (!aliveRef.current) return;
        if (r.ok) {
          setList(r.value ?? { supported: false, items: [] });
          setError("");
        } else {
          setError(r.error instanceof Error ? r.error.message : String(r.error));
        }
      };
      const loadRecycle = async () => {
        const r = await settle(callApi("recycleList", {}));
        if (!aliveRef.current) return;
        if (r.ok) setRecycle(r.value ?? { days: 30, items: [] });
      };
      const reloadAll = async (q) => {
        await Promise.all([loadGov(q), loadRecycle()]);
      };
      useEffect(() => {
        aliveRef.current = true;
        void reloadAll("");
        return () => { aliveRef.current = false; };
      }, []);
      useEffect(() => {
        const timer = setTimeout(() => { if (aliveRef.current) void loadGov(query); }, 260);
        return () => clearTimeout(timer);
      }, [query]);

      const onUnarchive = async (sessionId) => {
        if (busy !== "") return;
        setBusy(`un:${sessionId}`);
        setFlash("");
        const r = await settle(callApi("governanceUnarchive", { sessionId }));
        if (r.ok) {
          setFlash(T("govUnarchived"));
          safeCompute(undefined, () => { ctx.uiWorkspace.openSession(sessionId); return true; });
        } else {
          setFlash(T("govActionFailed", { message: r.error instanceof Error ? r.error.message : String(r.error) }));
        }
        if (aliveRef.current) setBusy("");
        await reloadAll(query);
      };
      const onDelete = async (sessionId) => {
        if (busy !== "") return;
        setBusy(`del:${sessionId}`);
        setFlash("");
        const r = await settle(callApi("governanceDelete", { sessionId, toRecycle: true }));
        if (r.ok) {
          setFlash(T("govDeleted"));
          setConfirmDel(null);
        } else {
          setFlash(T("govActionFailed", { message: r.error instanceof Error ? r.error.message : String(r.error) }));
        }
        if (aliveRef.current) setBusy("");
        await reloadAll(query);
      };
      const onRecycleRestore = async (recycleId) => {
        if (busy !== "") return;
        setBusy(`rr:${recycleId}`);
        setFlash("");
        const r = await settle(callApi("recycleRestore", { recycleId }));
        if (r.ok) setFlash(T("govRecycleRestored"));
        else setFlash(T("govActionFailed", { message: r.error instanceof Error ? r.error.message : String(r.error) }));
        if (aliveRef.current) setBusy("");
        await reloadAll(query);
      };
      const onPurge = async (recycleId) => {
        if (busy !== "") return;
        setBusy(`rp:${recycleId ?? "all"}`);
        setFlash("");
        const r = await settle(callApi("recyclePurge", recycleId === null ? {} : { recycleId }));
        if (r.ok) {
          setFlash(T("govRecyclePurged"));
          setConfirmPurge(null);
          setConfirmPurgeAll(false);
        } else {
          setFlash(T("govActionFailed", { message: r.error instanceof Error ? r.error.message : String(r.error) }));
        }
        if (aliveRef.current) setBusy("");
        await reloadAll(query);
      };

      const labelOf = (item) => {
        const summary = typeof item?.edge?.summary === "string" && item.edge.summary !== "" ? item.edge.summary : "";
        return summary !== "" ? summary : T("lineageUntitled");
      };
      const items = Array.isArray(list?.items) ? list.items : [];
      const recItems = Array.isArray(recycle?.items) ? recycle.items : [];
      const days = Number.isInteger(recycle?.days) ? recycle.days : 30;

      return h("div", { className: "ngp-gov", "data-dsh-ngplus-gov": "1" },
        h("div", { className: "ngp-gov-head" },
          h("span", { className: "ngp-gov-title" }, T("govTitle")),
          list?.supported === true ? h("span", { className: "ngp-arc-muted" }, T("govCount", { count: list.archivedTotal ?? 0 })) : null,
          h("button", { type: "button", className: "ngp-tbtn", disabled: busy !== "", onClick: () => void reloadAll(query) }, T("govRefresh"))),
        h("div", { className: "ngp-arc-muted" }, T("govHint")),
        list === null
          ? h("div", { className: "ngp-arc-muted" }, T("govLoading"))
          : list.supported !== true
            ? h("div", { className: "ngp-arc-muted" }, T("govUnsupported"))
            : h("div", { className: "ngp-gov-list" },
                h("input", { type: "search", className: "ngp-input ngp-gov-search", value: query, placeholder: T("govSearchPlaceholder"), "aria-label": T("govSearchPlaceholder"), onChange: (e) => setQuery(e.target.value) }),
                error !== "" ? h("div", { className: "ngp-note ngp-note--bad" }, T("govFailed", { message: error })) : null,
                items.length === 0
                  ? h("div", { className: "ngp-menu-empty" }, query !== "" ? T("govNoMatch") : T("govEmpty"))
                  : items.map((item) => {
                      const confirming = confirmDel === item.sessionId;
                      const meta = [`#${shortSid(item.sessionId)}`];
                      if (typeof item.createdAt === "number") meta.push(fmtTime(item.createdAt));
                      if (typeof item.edge?.parentId === "string") meta.push(T("govParent", { id: `#${shortSid(item.edge.parentId)}` }));
                      if (item.children > 0) meta.push(T("govChildren", { count: item.children }));
                      if (item.exists !== true) meta.push(T("lineageMissing"));
                      return h("div", { key: item.sessionId, className: "ngp-gov-row" },
                        h("span", { className: "ngp-gov-main" },
                          h("span", { className: "ngp-gov-label", title: labelOf(item) }, labelOf(item)),
                          h("span", { className: "ngp-arc-muted" }, meta.join(" · "))),
                        h("span", { className: "ngp-gov-actions" },
                          h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", disabled: busy !== "", onClick: () => void onUnarchive(item.sessionId) }, T("govRestore")),
                          confirming
                            ? h(React.Fragment, null,
                                h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--danger", disabled: busy !== "", onClick: () => void onDelete(item.sessionId) }, busy === `del:${item.sessionId}` ? T("govDeleting") : T("govDeleteConfirm")),
                                h("button", { type: "button", className: "ngp-tbtn", disabled: busy !== "", onClick: () => setConfirmDel(null) }, T("govCancel")))
                            : h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--danger", disabled: busy !== "", onClick: () => setConfirmDel(item.sessionId) }, item.children > 0 ? T("govDeleteBlocked") : T("govDelete"))));
                    })),
        flash !== "" ? h("div", { className: "ngp-arc-muted", role: "status" }, flash) : null,
        h("div", { className: "ngp-gov-head ngp-gov-recycle-head" },
          h("span", { className: "ngp-gov-title" }, T("govRecycleTitle")),
          recItems.length > 0 ? h("span", { className: "ngp-arc-muted" }, T("govCount", { count: recItems.length })) : null,
          recItems.length > 0
            ? (confirmPurgeAll
                ? h("span", { className: "ngp-gov-actions" },
                    h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--danger", disabled: busy !== "", onClick: () => void onPurge(null) }, T("govPurgeAllConfirm")),
                    h("button", { type: "button", className: "ngp-tbtn", disabled: busy !== "", onClick: () => setConfirmPurgeAll(false) }, T("govCancel")))
                : h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", disabled: busy !== "", onClick: () => setConfirmPurgeAll(true) }, T("govRecyclePurgeAll")))
            : null),
        h("div", { className: "ngp-arc-muted" }, T("govRecycleHint", { days })),
        recItems.length === 0
          ? h("div", { className: "ngp-menu-empty" }, T("govRecycleEmpty"))
          : h("div", { className: "ngp-gov-list" }, recItems.map((item) => {
              const confirming = confirmPurge === item.recycleId;
              const meta = [`#${shortSid(item.sessionId)}`];
              if (typeof item.deletedAt === "number") meta.push(fmtTime(item.deletedAt));
              if (typeof item.expiresAt === "number" && item.expiresAt > 0) meta.push(T("govExpires", { date: fmtTime(item.expiresAt) }));
              if (item.hasArtifact !== true) meta.push(T("govRecycleNoArtifact"));
              return h("div", { key: item.recycleId, className: "ngp-gov-row" },
                h("span", { className: "ngp-gov-main" },
                  h("span", { className: "ngp-gov-label", title: labelOf(item) }, labelOf(item)),
                  h("span", { className: "ngp-arc-muted" }, meta.join(" · "))),
                h("span", { className: "ngp-gov-actions" },
                  item.hasArtifact === true
                    ? h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", disabled: busy !== "", onClick: () => void onRecycleRestore(item.recycleId) }, T("govRecycleRestore"))
                    : null,
                  confirming
                    ? h(React.Fragment, null,
                        h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--danger", disabled: busy !== "", onClick: () => void onPurge(item.recycleId) }, T("govPurgeConfirm")),
                        h("button", { type: "button", className: "ngp-tbtn", disabled: busy !== "", onClick: () => setConfirmPurge(null) }, T("govCancel")))
                    : h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--danger", disabled: busy !== "", onClick: () => setConfirmPurge(item.recycleId) }, T("govRecyclePurge"))));
            })));
    }

    // ---- 0.3.0 M5: 二周目图谱（会话头部入口 + 分叉树面板） ----
    // 槽位 conversation.session.header.actions（list/session）：标题旁的会话级动作；宿主说明该区域会裁剪溢出，
    // 所以面板跟回退确认条一样用 position: fixed 悬浮并按按钮 rect 定位/翻面。
    function LineageMenu(props) {
      const { sessionId, ctx } = props;
      const tRef = useRef(typeof props?.t === "function" ? props.t : null);
      if (typeof props?.t === "function") tRef.current = props.t;
      const T = (key, params) => {
        const fn = tRef.current;
        if (typeof fn === "function") return fn(key, params);
        return ZH[key] ?? key;
      };
      const sid = typeof sessionId === "string" ? sessionId : "";
      const [open, setOpen] = useState(false);
      const [tree, setTree] = useState(null);
      const [error, setError] = useState("");
      const [note, setNote] = useState("");
      const [view, setView] = useState("lineage");
      const [timeline, setTimeline] = useState(null);
      const [tlError, setTlError] = useState("");
      const [pickMode, setPickMode] = useState(false);
      const [pickIds, setPickIds] = useState([]);
      const [compare, setCompare] = useState(null);
      const [cmpError, setCmpError] = useState("");
      // 0.7.2：对比页加载阶段区分 loading / ok / partial-failed / failed；两条分支各记一份截短错误原因
      const [cmpPhase, setCmpPhase] = useState("loading");
      const [cmpSideError, setCmpSideError] = useState({ left: "", right: "" });
      const [blind, setBlind] = useState(true);
      const [adopting, setAdopting] = useState(false);
      const [cmpRead, setCmpRead] = useState({ left: null, right: null });
      // 0.7.5：对比报告导出面板（只读 textarea + 复制 + 下载 .md）
      const [cmpReportOpen, setCmpReportOpen] = useState(false);
      const [cmpReportNote, setCmpReportNote] = useState(null);
      const cmpSeqRef = useRef(0);
      const mountedRef = useRef(true);
      const anchorRef = useRef(null);
      const floatRef = useRef(null);
      const [pos, setPos] = useState(null);
      useEffect(() => () => { mountedRef.current = false; }, []);

      const load = async () => {
        if (sid === "") return;
        setError("");
        try {
          const value = await callApi("lineageTree", { sessionId: sid });
          if (mountedRef.current) setTree(value ?? null);
        } catch (err) {
          if (mountedRef.current) setError(err instanceof Error ? err.message : String(err));
        }
      };

      const useIsoLayoutEffect = React.useLayoutEffect ?? useEffect;
      useIsoLayoutEffect(() => {
        if (!open) { setPos(null); return; }
        const place = () => {
          safeDom(() => {
            const a = anchorRef.current, p = floatRef.current;
            if (!a || !p) return;
            const {left, top} = overlayPosition(a, p, "left");
            setPos((old) => (old !== null && old.left === left && old.top === top ? old : { left, top }));
          });
        };
        place();
        const disconnect = observeOverlay(floatRef.current, place);
        window.addEventListener("resize", place);
        window.addEventListener("scroll", place, true);
        return () => {
          disconnect();
          window.removeEventListener("resize", place);
          window.removeEventListener("scroll", place, true);
        };
      }, [open, view, tree, timeline, error, tlError, note, sid, pickMode, pickIds, compare, cmpError, cmpPhase, cmpSideError, blind]);

      useEffect(() => {
        if (!open) return;
        const onKey = (e) => {
          if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && (anchorRef.current?.contains(e.target) || floatRef.current?.contains(e.target))) { setOpen(false); setNote(""); }
        };
        const onDown = (e) => {
          safeDom(() => {
            const target = e.target;
            const a = anchorRef.current, p = floatRef.current;
            if (a && a.contains(target)) return;
            if (p && p.contains(target)) return;
            setOpen(false);
            setNote("");
          });
        };
        document.addEventListener("keydown", onKey);
        document.addEventListener("mousedown", onDown, true);
        return () => {
          document.removeEventListener("keydown", onKey);
          document.removeEventListener("mousedown", onDown, true);
        };
      }, [open]);

      if (sid === "") return null;

      const toggle = () => {
        setNote("");
        if (open) { setOpen(false); return; }
        setOpen(true);
        setView("lineage");
        setPickMode(false);
        setPickIds([]);
        setCompare(null);
        setCmpError("");
        setCmpPhase("loading");
        setCmpSideError({ left: "", right: "" });
        setCmpReportOpen(false);
        setCmpReportNote(null);
        setTree(null);
        setTimeline(null);
        void load();
      };

      const switchView = (next) => {
        if (view === next) return;
        setNote("");
        setPickMode(false);
        setPickIds([]);
        setView(next);
        if (next === "timeline") {
          setTimeline(null);
          void loadTimeline();
        } else {
          setTree(null);
          void load();
        }
      };

      // 0.6.2：对比时顺带读两条分支的时间线读数（耗时 / token / 改动文件）；读不到就标注失败侧，不整体空白
      // 0.7.2：阶段化失败处理——compareSessions 失败归为 failed；仅某条 timeline 失败归为 partial-failed，保留成功侧读数
      const truncateReason = (reason) => {
        const raw = reason instanceof Error ? reason.message : String(reason);
        return typeof raw === "string" && raw.length > 120 ? `${raw.slice(0, 120)}…` : raw;
      };
      const runCompare = async (leftId, rightId) => {
        setNote("");
        setCmpError("");
        setCmpSideError({ left: "", right: "" });
        setCmpPhase("loading");
        // 重试只重跑请求，不清空已选节点与盲选/揭晓状态
        setCompare(null);
        setCmpRead({ left: null, right: null });
        const seq = ++cmpSeqRef.current;
        const [cmpRes, leftRes, rightRes] = await Promise.allSettled([
          callApi("compareSessions", { leftSessionId: leftId, rightSessionId: rightId }),
          callApi("timeline", { sessionId: leftId }),
          callApi("timeline", { sessionId: rightId })
        ]);
        if (!mountedRef.current || seq !== cmpSeqRef.current) return;
        const leftErr = leftRes.status === "fulfilled" ? "" : truncateReason(leftRes.reason);
        const rightErr = rightRes.status === "fulfilled" ? "" : truncateReason(rightRes.reason);
        setCmpSideError({ left: leftErr, right: rightErr });
        setCmpRead({
          left: leftRes.status === "fulfilled" ? (leftRes.value ?? null) : null,
          right: rightRes.status === "fulfilled" ? (rightRes.value ?? null) : null
        });
        if (cmpRes.status === "fulfilled") {
          setCompare(cmpRes.value ?? null);
          setCmpError("");
          setCmpPhase(leftErr !== "" || rightErr !== "" ? "partial-failed" : "ok");
        } else {
          setCompare(null);
          setCmpError(truncateReason(cmpRes.reason));
          setCmpPhase("failed");
        }
      };
      const readOf = (tl) => {
        if (tl === null || typeof tl !== "object" || !Array.isArray(tl.turns)) return null;
        const byTurn = new Map();
        let duration = 0; let input = 0; let output = 0; let files = 0; let anyUsage = false; let reported = 0; let total = 0;
        for (const row of tl.turns) {
          if (row === null || typeof row !== "object") continue;
          total += 1;
          byTurn.set(row.turn, row);
          if (typeof row.durationMs === "number" && Number.isFinite(row.durationMs)) duration += row.durationMs;
          files += Number.isInteger(row.changedFiles?.total) ? row.changedFiles.total : 0;
          if (row.usageReported === true && row.tokens !== null && typeof row.tokens === "object") {
            anyUsage = true;
            reported += 1;
            input += Number.isFinite(row.tokens.input) ? row.tokens.input : 0;
            output += Number.isFinite(row.tokens.output) ? row.tokens.output : 0;
          }
        }
        // 0.6.3：部分回合没有 token 上报时，汇总必须写明缺了几轮，不能把已上报的合计当成整条分支的总量
        return { byTurn, duration, input, output, files, anyUsage, count: total, missing: total - reported };
      };

      const togglePick = (node) => {
        if (node === null || node === undefined || node.id === undefined) return;
        if (node.exists === false) { setNote(T("lineageMissing")); return; }
        setNote("");
        setPickIds((prev) => {
          if (prev.includes(node.id)) return prev.filter((id) => id !== node.id);
          if (prev.length >= 2) return prev;
          return [...prev, node.id];
        });
      };

      const startCompare = () => {
        if (pickIds.length !== 2 || pickIds[0] === pickIds[1]) { setNote(T("comparePickBad")); return; }
        setNote("");
        setView("compare");
        setBlind(true);
        setCmpReportOpen(false);
        setCmpReportNote(null);
        // Randomize A/B; do not expose the selected identity in a hover title.
        const ids = Math.random() < 0.5 ? pickIds : [...pickIds].reverse();
        setPickIds(ids);
        void runCompare(ids[0], ids[1]);
      };

      const adoptBranch = async (chosenId, otherId) => {
        if (adopting) return;
        setAdopting(true);
        setNote("");
        try {
          // Host atomically orders unarchive(selected) before archive(other).
          // Do not archive the current session before the chosen one is active.
          const adopted = await settle(callApi("governanceAdopt", { chosenSessionId: chosenId, otherSessionId: otherId }));
          if (!adopted.ok || adopted.value?.adopted !== true) {
            if (mountedRef.current) setNote(T("compareAdoptFailed", { message: adopted.error?.message ?? "" }));
            return;
          }
          const opened = await settle(Promise.resolve().then(() => ctx.uiWorkspace.openSession(chosenId)));
          if (!opened.ok) {
            if (mountedRef.current) setNote(T("compareAdoptFailed", { message: opened.error?.message ?? "" }));
            return;
          }
          if (mountedRef.current) { setOpen(false); setBlind(true); }
        } finally {
          if (mountedRef.current) setAdopting(false);
        }
      };

      const openNode = (node) => {
        if (node === null || node === undefined || node.id === undefined) return;
        if (node.id === sid) { setOpen(false); return; }
        if (node.exists === false) { setNote(T("lineageMissing")); return; }
        const result = safeCompute({ ok: false, message: "" }, () => {
          ctx.uiWorkspace.openSession(node.id);
          return { ok: true, message: "" };
        });
        if (result.ok) { setOpen(false); setNote(""); }
        else setNote(T("lineageOpenFailed", { message: result.message }));
      };

      const nodes = Array.isArray(tree?.nodes) ? tree.nodes : [];
      const byId = new Map(nodes.map((node) => [node.id, node]));
      const depthOf = (node) => {
        let depth = 0, walk = node, seen = new Set();
        while (walk && walk.parentId !== null && walk.parentId !== undefined && byId.has(walk.parentId) && !seen.has(walk.id)) {
          seen.add(walk.id);
          walk = byId.get(walk.parentId);
          depth += 1;
        }
        return depth;
      };
      const labelOf = (node) => {
        const row = safeCompute(undefined, () => ctx.sessions.list.getSnapshot().byId[node.id]);
        const title = typeof row?.title === "string" && row.title !== "" ? row.title : "";
        if (node.parentId !== null && typeof node.summary === "string" && node.summary !== "") return node.summary;
        if (title !== "") return title;
        return T("lineageUntitled");
      };
      const metaOf = (node) => {
        const row = safeCompute(undefined, () => ctx.sessions.list.getSnapshot().byId[node.id]);
        const parts = [`#${shortSid(node.id)}`];
        if (Number.isInteger(node.atSeq)) parts.push(T("lineageForkAt", { seq: node.atSeq }));
        if (node.exists === false) parts.push(T("lineageMissing"));
        else if (row?.running === true) parts.push(T("lineageRunning"));
        return parts.join(" · ");
      };

      const rows = nodes.map((node) => {
        const indent = 8 + depthOf(node) * 14;
        const picked = pickMode && pickIds.includes(node.id);
        const classes = ["ngp-lin-row", node.isCurrent ? "ngp-lin-row--current" : "", picked ? "ngp-lin-row--picked" : ""].filter(Boolean).join(" ");
        return h("button", {
          key: node.id,
          type: "button",
          className: classes,
          style: { paddingLeft: indent },
          title: String(node.id),
          "aria-current": node.isCurrent ? "true" : undefined,
          "aria-pressed": pickMode ? (picked ? "true" : "false") : undefined,
          "data-dsh-ngplus-lineage-node": node.id,
          "data-dsh-ngplus-lineage-picked": picked ? "1" : undefined,
          onClick: () => { if (pickMode) togglePick(node); else openNode(node); }
        },
          h("span", { className: "ngp-lin-main" },
            h("span", { className: "ngp-lin-label" }, labelOf(node)),
            h("span", { className: "ngp-lin-meta" }, metaOf(node))),
          picked ? h("span", { className: "ngp-badge ngp-badge--ok" }, T("comparePicked")) : (node.isCurrent ? h("span", { className: "ngp-badge ngp-badge--ok" }, T("lineageCurrent")) : null));
      });

      const fmtDuration = (ms) => {
        if (ms === null || ms === undefined) return "—";
        if (ms < 1000) return `${ms} ms`;
        if (ms < 60000) return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
        return `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s`;
      };
      const fmtCount = (n) => (typeof n === "number" && Number.isFinite(n) ? n.toLocaleString("en-US") : "0");
      const tlBody = (() => {
        if (tlError !== "") {
          return h("div", { className: "ngp-lin-status" },
            h("span", { className: "ngp-note ngp-note--error" }, T("timelineFailed", { message: tlError })),
            h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", onClick: () => void loadTimeline() }, T("timelineRetry")));
        }
        if (timeline === null) return h("div", { className: "ngp-lin-status ngp-arc-muted" }, T("timelineLoading"));
        const rowsTl = Array.isArray(timeline.turns) ? timeline.turns : [];
        if (rowsTl.length === 0) return h("div", { className: "ngp-lin-status ngp-arc-muted" }, T("timelineEmpty"));
        return h("div", { className: "ngp-tl-list" }, rowsTl.slice().reverse().map((row) => {
          const files = row.changedFiles ?? { added: [], modified: [], deleted: [], total: 0 };
          const marks = [
            ...(files.added ?? []).map((rel) => `+ ${rel}`),
            ...(files.modified ?? []).map((rel) => `~ ${rel}`),
            ...(files.deleted ?? []).map((rel) => `- ${rel}`)
          ];
          const tokensLine = row.usageReported && row.tokens !== null ?
            T("timelineTokens", { input: fmtCount(row.tokens.input), output: fmtCount(row.tokens.output) }) :
            T("timelineNoUsage");
          const extra = [];
          if (row.usageReported && row.tokens !== null) {
            if (row.tokens.cacheRead > 0 || row.tokens.reasoning > 0) extra.push(T("timelineTokensExtra", { read: fmtCount(row.tokens.cacheRead), reasoning: fmtCount(row.tokens.reasoning) }));
            if (row.tokens.totalInconsistent) extra.push("Σ");
          }
          const rowsTitle = [
            T("timelineTurn", { n: row.turn }),
            row.usageReported && row.tokens !== null ? `${row.tokens.input} / ${row.tokens.output}` : T("timelineNoUsage"),
            marks.join("  ")
          ].filter(Boolean).join(" · ");
          return h("div", { key: row.turn, className: "ngp-tl-row", title: rowsTitle, "data-dsh-ngplus-timeline-turn": String(row.turn) },
            h("div", { className: "ngp-tl-head" },
              h("span", { className: "ngp-tl-turn" }, T("timelineTurn", { n: row.turn })),
              h("span", { className: "ngp-tl-dur" }, row.durationMs === null ? "—" : T("timelineDuration", { v: fmtDuration(row.durationMs) }))),
            h("div", { className: row.usageReported ? "ngp-tl-tokens" : "ngp-tl-tokens ngp-tl-tokens--none" }, tokensLine),
            extra.length > 0 ? h("div", { className: "ngp-tl-extra" }, extra.join(" · ")) : null,
            h("div", { className: "ngp-tl-files" }, files.total > 0 ? T("timelineChanged", { n: files.total }) : T("timelineNoFiles")),
            marks.length > 0 ? h("div", { className: "ngp-tl-marks" }, marks.slice(0, 4).join("  ") + (marks.length > 4 ? `  +${marks.length - 4}` : "")) : null);
        }));
      })();

      const shortId = (id) => `#${shortSid(id)}`;
      const nodeLabel = (id) => {
        const node = byId.get(id);
        if (node !== undefined) return labelOf(node);
        const row = safeCompute(undefined, () => ctx.sessions.list.getSnapshot().byId[id]);
        if (typeof row?.title === "string" && row.title !== "") return row.title;
        return T("lineageUntitled");
      };
      const retryCompare = () => { if (pickIds.length === 2) void runCompare(pickIds[0], pickIds[1]); };
      const cmpBody = (() => {
        if (cmpPhase === "loading") return h("div", { className: "ngp-lin-status ngp-arc-muted", "data-dsh-ngplus-compare-state": "loading" }, T("compareLoading"));
        if (cmpPhase === "failed") {
          return h("div", { className: "ngp-lin-status", "data-dsh-ngplus-compare-state": "failed" },
            h("span", { className: "ngp-note ngp-note--error" }, T("compareFailed", { message: cmpError })),
            h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", onClick: retryCompare }, T("timelineRetry")));
        }
        if (compare === null) return h("div", { className: "ngp-lin-status ngp-arc-muted", "data-dsh-ngplus-compare-state": "loading" }, T("compareLoading"));
        const left = compare.left ?? { sessionId: pickIds[0] ?? "", turns: [] };
        const right = compare.right ?? { sessionId: pickIds[1] ?? "", turns: [] };
        const leftTurns = Array.isArray(left.turns) ? left.turns : [];
        const rightTurns = Array.isArray(right.turns) ? right.turns : [];
        const startIdx = compare.identical ? 0 : Math.min(compare.sharedTurns ?? 0, Math.max(leftTurns.length, rightTurns.length));
        const rowCount = Math.max(leftTurns.length, rightTurns.length) - startIdx;
        // 0.7.5：报告导出门禁——ok / partial-failed 且至少一侧有读数或轮次；盲选未揭晓时禁用，避免泄漏答案归属
        const readLeft = readOf(cmpRead.left);
        const readRight = readOf(cmpRead.right);
        const reportPhaseOk = cmpPhase === "ok" || cmpPhase === "partial-failed";
        const reportHasData = leftTurns.length > 0 || rightTurns.length > 0 || readLeft !== null || readRight !== null;
        const reportEnabled = reportPhaseOk && reportHasData && !blind;
        const reportStrings = {
          title: T("cmpReportTitle"), metaTime: T("cmpReportMetaTime"),
          metaLeft: T("cmpReportMetaLeft"), metaRight: T("cmpReportMetaRight"),
          metaRelation: T("cmpReportMetaRelation"), relationLeftParent: T("cmpReportRelationLeftParent"),
          relationRightParent: T("cmpReportRelationRightParent"), relationUnknown: T("cmpReportRelationUnknown"),
          relationAtSeq: T("cmpReportRelationAtSeq"), metaIdentical: T("cmpReportMetaIdentical"),
          metaShared: T("cmpReportMetaShared"), metaDiverge: T("cmpReportMetaDiverge"),
          sectionReadings: T("cmpReportSectionReadings"), sectionTurns: T("cmpReportSectionTurns"),
          colTurns: T("cmpReportColTurns"), colDuration: T("cmpReportColDuration"),
          colInput: T("cmpReportColInput"), colOutput: T("cmpReportColOutput"), colFiles: T("cmpReportColFiles"),
          noUsage: T("cmpReportNoUsage"), noTokensUnit: T("cmpReportNoTokensUnit"),
          sideLeft: T("cmpReportSideLeft"), sideRight: T("cmpReportSideRight"),
          ask: T("cmpReportAsk"), answer: T("cmpReportAnswer"), empty: T("cmpReportEmpty"),
          truncated: T("cmpReportTruncated"), turnNo: T("cmpReportTurnNo"),
          sideFailed: T("cmpReportSideFailed"), noContent: T("cmpReportNoContent"),
          yes: T("cmpReportYes"), no: T("cmpReportNo"),
          // 0.8.6：逐轮元信息复用 Timeline 既有文案键（耗时 / 入出 token / 改动文件）
          turnDuration: T("timelineDuration"), turnTokens: T("timelineTokens"),
          turnFiles: T("timelineChanged")
        };
        const cmpReport = reportPhaseOk && reportHasData
          ? buildCompareReport({ compare, readLeft, readRight, nowISO: new Date().toISOString(), strings: reportStrings })
          : null;
        const onCopyReport = async () => {
          if (!cmpReport) return;
          const ok = await runGuarded(() => copyText(cmpReport.markdown));
          if (mountedRef.current) setCmpReportNote(ok.ok && ok.value === true
            ? { tone: "info", text: T("copyDone") }
            : { tone: "error", text: T("copyFailed") });
        };
        const onDownloadReport = async () => {
          if (!cmpReport) return;
          const r = await runGuarded(() => {
            const blob = new Blob([cmpReport.markdown], { type: "text/markdown;charset=utf-8" });
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = cmpReport.fileName;
            a.style.display = "none";
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 1000);
          });
          if (!r.ok && mountedRef.current) setCmpReportNote({ tone: "error", text: T("cmpReportFailed", { message: r.message }) });
        };
        const labelFor = (side, id) => {
          if (blind) return side === "left" ? T("compareSideA") : T("compareSideB");
          return `${nodeLabel(id)} · ${shortId(id)}`;
        };
        const summaryLine = compare.identical
          ? T("compareIdentical")
          : [
              (compare.sharedTurns ?? 0) > 0 ? T("compareShared", { n: compare.sharedTurns }) : "",
              compare.divergenceTurn !== null && compare.divergenceTurn !== undefined ? T("compareDiverge", { n: compare.divergenceTurn }) : ""
            ].filter(Boolean).join(" · ");
        const turnCell = (side, row, other, read) => {
          if (row === undefined) {
            return h("div", { key: `${side}-${other?.turn ?? "none"}`, className: "ngp-cmp-turn ngp-cmp-turn--empty" }, T("compareEmpty"));
          }
          const prompt = typeof row.prompt === "string" ? row.prompt : "";
          const reply = typeof row.reply === "string" ? row.reply : "";
          const metaRow = read?.byTurn.get(row.turn);
          const metaText = metaRow === undefined ? "" : (metaRow.usageReported === true && metaRow.tokens !== null && typeof metaRow.tokens === "object"
            ? T("compareTurnMeta", {
                dur: typeof metaRow.durationMs === "number" ? fmtDuration(metaRow.durationMs) : "—",
                input: fmtCount(metaRow.tokens.input), output: fmtCount(metaRow.tokens.output),
                files: Number.isInteger(metaRow.changedFiles?.total) ? metaRow.changedFiles.total : 0
              })
            : T("compareTurnNoTokens", {
                dur: typeof metaRow.durationMs === "number" ? fmtDuration(metaRow.durationMs) : "—",
                files: Number.isInteger(metaRow.changedFiles?.total) ? metaRow.changedFiles.total : 0
              }));
          return h("div", { key: `${side}-${row.turn}`, className: "ngp-cmp-turn", "data-dsh-ngplus-compare-turn": String(row.turn) },
            h("div", { className: "ngp-cmp-tno" }, T("timelineTurn", { n: row.turn })),
            metaText !== "" ? h("div", { className: "ngp-cmp-meta ngp-arc-muted", "data-dsh-ngplus-compare-turn-meta": side }, metaText) : null,
            prompt !== "" ? h("div", { className: "ngp-cmp-prompt", title: prompt }, h("span", { className: "ngp-cmp-tag" }, T("comparePrompt")), prompt.slice(0, 600)) : null,
            reply !== "" ? h("div", { className: "ngp-cmp-reply", title: reply }, h("span", { className: "ngp-cmp-tag" }, T("compareReply")), reply.slice(0, 1600)) : null,
            prompt === "" && reply === "" ? h("div", { className: "ngp-arc-muted" }, T("compareEmpty")) : null);
        };
        const column = (side, sess, turns) => {
          const sideErr = side === "left" ? cmpSideError.left : cmpSideError.right;
          const read = readOf(side === "left" ? cmpRead.left : cmpRead.right);
          const failedSide = sideErr !== "";
          const emptySide = !failedSide && (read === null || read.count === 0);
          const usageText = failedSide || emptySide ? "" : (read.anyUsage
            ? (read.missing > 0
              ? T("compareUsagePartial", { turns: read.count, missing: read.missing, input: fmtCount(read.input), output: fmtCount(read.output), dur: fmtDuration(read.duration), files: read.files })
              : T("compareUsageLine", { turns: read.count, input: fmtCount(read.input), output: fmtCount(read.output), dur: fmtDuration(read.duration), files: read.files }))
            : T("compareUsageNoTokens", { turns: read.count, dur: fmtDuration(read.duration), files: read.files }));
          const sideNote = failedSide
            ? h("div", { className: "ngp-cmp-sideerr", "data-dsh-ngplus-compare-side-error": side },
              h("span", { className: "ngp-note ngp-note--error" }, T("compareSideFailed", { message: sideErr })),
              h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", "data-dsh-ngplus-compare-side-retry": side, onClick: retryCompare }, T("timelineRetry")))
            : emptySide
              ? h("span", { className: "ngp-arc-muted", "data-dsh-ngplus-compare-side-empty": side }, T("compareSideEmpty"))
              : null;
          return h("div", { className: "ngp-cmp-col", "data-dsh-ngplus-compare-side": side },
          h("div", { className: "ngp-cmp-colhead" },
            h("span", { className: "ngp-cmp-collabel", title: blind ? undefined : sess.sessionId }, labelFor(side, sess.sessionId)),
            sideNote,
            usageText !== "" ? h("span", { className: "ngp-cmp-usage ngp-arc-muted", "data-dsh-ngplus-compare-usage": side }, usageText) : null),
          !blind ? h("button", {
            type: "button",
            className: "ngp-tbtn ngp-tbtn--outline ngp-cmp-adopt",
            disabled: adopting,
            "data-dsh-ngplus-compare-adopt": side,
            onClick: () => void adoptBranch(sess.sessionId, side === "left" ? right.sessionId : left.sessionId)
          }, T("compareAdopt")) : null,
          h("div", { className: "ngp-cmp-turns" }, Array.from({ length: Math.max(0, rowCount) }, (_, i) => {
            const row = turns[startIdx + i];
            const other = (side === "left" ? rightTurns : leftTurns)[startIdx + i];
            return turnCell(side, row, other, read);
          })));
        };
        return h("div", { className: "ngp-cmp-wrap", "data-dsh-ngplus-compare": blind ? "blind" : "revealed", "data-dsh-ngplus-compare-state": cmpPhase },
          h("div", { className: "ngp-cmp-bar" },
            h("span", { className: "ngp-arc-muted" }, blind ? T("compareBlind") : summaryLine),
            h("div", { className: "ngp-arc-row" },
              reportPhaseOk && reportHasData ? h("button", {
                type: "button",
                className: "ngp-tbtn",
                disabled: !reportEnabled,
                title: blind ? T("cmpReportBlindLock") : undefined,
                "data-dsh-ngplus-compare-report": "export",
                onClick: () => { if (!reportEnabled) return; setCmpReportOpen((v) => !v); setCmpReportNote(null); }
              }, T("cmpReportExport")) : null,
              h("button", {
                type: "button",
                className: "ngp-tbtn",
                "data-dsh-ngplus-compare-reveal": "1",
                onClick: () => { setBlind(!blind); if (!blind) { setCmpReportOpen(false); setCmpReportNote(null); } }
              }, blind ? T("compareReveal") : T("compareBlindAgain")))),
          blind ? null : h("div", { className: "ngp-cmp-relation ngp-arc-muted" }, summaryLine),
          cmpPhase === "partial-failed"
            ? h("div", { className: "ngp-note ngp-note--error", "data-dsh-ngplus-compare-partial": "1" }, T("comparePartialNote"))
            : null,
          h("div", { className: "ngp-cmp-cols" }, column("left", left, leftTurns), column("right", right, rightTurns)),
          cmpReportOpen && cmpReport ? h("div", { className: "ngp-cmp-report", "data-dsh-ngplus-compare-report": "panel" },
            h("div", { className: "ngp-note" }, T("cmpReportHint")),
            h("textarea", { className: "ngp-input ngp-input--area", rows: 10, readOnly: true, value: cmpReport.markdown, "data-dsh-ngplus-compare-report": "text" }),
            cmpReportNote ? h("div", { className: cmpReportNote.tone === "error" ? "ngp-note ngp-note--error" : "ngp-note ngp-note--info" }, cmpReportNote.text) : null,
            h("div", { className: "ngp-foot" },
              h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", "data-dsh-ngplus-compare-report": "copy", onClick: () => void onCopyReport() }, T("phraseCopy")),
              h("button", { type: "button", className: "ngp-tbtn", "data-dsh-ngplus-compare-report": "download", onClick: () => void onDownloadReport() }, T("cmpReportDownload")))) : null);
      })();

      let body;
      if (view === "compare") {
        body = cmpBody;
      } else if (view === "timeline") {
        body = tlBody;
      } else if (error !== "") {
        body = h("div", { className: "ngp-lin-status" },
          h("span", { className: "ngp-note ngp-note--error" }, T("lineageFailed", { message: error })),
          h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--outline", onClick: () => void load() }, T("lineageRetry")));
      } else if (tree === null) {
        body = h("div", { className: "ngp-lin-status ngp-arc-muted" }, T("lineageLoading"));
      } else if (nodes.length <= 1) {
        body = h("div", { className: "ngp-lin-status ngp-arc-muted" }, T("lineageEmpty"));
      } else {
        body = h("div", { className: "ngp-lin-list" }, rows);
      }

      return h(React.Fragment, null,
        h("button", {
          ref: anchorRef,
          type: "button",
          className: open ? "ngp-hbtn ngp-hbtn--on" : "ngp-hbtn",
          title: T("lineageOpen"),
          "aria-label": T("lineageOpen"),
          "aria-expanded": open ? "true" : "false",
          "data-dsh-ngplus-lineage-trigger": "1",
          onClick: toggle
        }, h(LineageIcon)),
        open ? inOverlay(h("div", { ref: floatRef, "data-dsh-ngplus-float": "1", className: "ngp-root ngp-float", style: { position: "fixed", zIndex: 1000, left: pos !== null ? pos.left : -9999, top: pos !== null ? pos.top : -9999 } },
          h("div", { className: view === "compare" ? "ngp-pop ngp-lineage ngp-lineage--wide" : "ngp-pop ngp-lineage", "data-dsh-ngplus-lineage-panel": "1", "data-dsh-ngplus-lineage-view": view },
            h("div", { className: "ngp-lin-head" },
              h("span", { className: "ngp-lin-title" }, h(LineageIcon), T(view === "compare" ? "compareTab" : (view === "timeline" ? "timelineTab" : "lineageTitle"))),
              h("span", { className: "ngp-arc-row" },
                view === "compare"
                  ? h("button", { type: "button", className: "ngp-tbtn", "data-dsh-ngplus-compare-back": "1", onClick: () => switchView("lineage") }, T("compareBack"))
                  : h("button", { type: "button", className: "ngp-tbtn", "data-dsh-ngplus-view-toggle": view === "timeline" ? "to-lineage" : "to-timeline", onClick: () => switchView(view === "timeline" ? "lineage" : "timeline") }, T(view === "timeline" ? "lineageTab" : "timelineTab")),
                view === "lineage" && nodes.length > 1 ? h("button", { type: "button", className: "ngp-tbtn", "data-dsh-ngplus-compare-pick": pickMode ? "off" : "on", onClick: () => { setPickMode(!pickMode); setPickIds([]); setNote(""); } }, pickMode ? T("compareCancelPick") : T("comparePick")) : null,
                h("button", { type: "button", className: "ngp-tbtn", onClick: () => void (view === "timeline" ? loadTimeline() : (view === "compare" ? (pickIds.length === 2 && runCompare(pickIds[0], pickIds[1])) : load())) }, T("lineageRefresh")),
                h("button", { type: "button", className: "ngp-tbtn", "aria-label": T("cancel"), onClick: () => { setOpen(false); setNote(""); } }, T("cancel")))),
            body,
            note !== "" ? h("div", { className: "ngp-note ngp-note--error" }, note) : null,
            view === "lineage" && pickMode ? h("div", { className: "ngp-lin-foot ngp-cmp-foot" },
              h("span", { className: "ngp-arc-muted" }, T("comparePickHint")),
              h("button", { type: "button", className: "ngp-tbtn ngp-tbtn--primary", disabled: pickIds.length !== 2, "data-dsh-ngplus-compare-start": "1", onClick: startCompare }, T("compareStart", { n: pickIds.length }))) : null,
            view === "lineage" && !pickMode && nodes.length > 1 ? h("div", { className: "ngp-lin-foot" }, T("lineageHint")) : null)))
        : null);
    }

    return {
      inject: ["slots", "sessions", "workspaces", "uiWorkspace", "locale"],
      buildCompareReport,
      shortSid,
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), "dsh-ngplus: locale");

        ctx.effect(() => {
          const style = document.createElement("style");
          // NG+ 设计 token:间距 / 圆角 / 字号 / 描边 / 阴影 / 动效全部走宿主主题变量 + 本地回退值;
          // 强调色、危险、成功、警告是一套克制的本地小体系,浅色/深色都成立。
          style.textContent = [
            ".ngp-root{",
            "--ngp-gap-1:4px;--ngp-gap-2:6px;--ngp-gap-3:8px;--ngp-gap-4:10px;--ngp-gap-5:12px;",
            "--ngp-radius-sm:var(--dsw-radius-sm,6px);--ngp-radius-md:8px;--ngp-radius-lg:10px;--ngp-radius-xl:12px;",
            "--ngp-fs-xs:12px;--ngp-fs-sm:13px;--ngp-fs-md:14px;",
            "--ngp-t-fast:120ms;--ngp-t-med:160ms;",
            "--ngp-surface-1:var(--dsw-alias-bg-layer-1,#fff);",
            "--ngp-surface-2:var(--dsw-alias-bg-layer-2,#f6f7f9);",
            "--ngp-border:var(--dsw-alias-border-l1,rgba(15,23,42,.12));",
            "--ngp-border-strong:var(--dsw-alias-border-l2,rgba(15,23,42,.2));",
            "--ngp-txt-1:var(--dsw-alias-label-primary,#1f2329);",
            "--ngp-txt-2:var(--dsw-alias-label-secondary,#4e5969);",
            "--ngp-txt-3:var(--dsw-alias-label-tertiary,#86909c);",
            "--ngp-hover:var(--dsw-alias-interactive-bg-hover,rgba(15,23,42,.06));",
            "--ngp-accent:#5b62c8;--ngp-accent-soft:rgba(91,98,200,.12);",
            "--ngp-danger:#c0453c;--ngp-danger-soft:rgba(192,69,60,.12);",
            "--ngp-success:#2f8a63;--ngp-success-soft:rgba(47,138,99,.12);",
            "--ngp-warn:#a9791f;--ngp-warn-soft:rgba(169,121,31,.13);",
            "--ngp-shadow:0 6px 20px rgba(15,23,42,.14);",
            "font-family:inherit;font-size:var(--ngp-fs-sm);color:var(--ngp-txt-1);}",
            "@media (prefers-color-scheme: dark){",
            ".ngp-root{",
            "--ngp-surface-1:#1e2229;--ngp-surface-2:#262b33;",
            "--ngp-border:rgba(255,255,255,.12);--ngp-border-strong:rgba(255,255,255,.22);",
            "--ngp-txt-1:#e8eaee;--ngp-txt-2:#b9bfc9;--ngp-txt-3:#8b93a1;",
            "--ngp-hover:rgba(255,255,255,.08);",
            "--ngp-accent:#a6abff;--ngp-accent-soft:rgba(166,171,255,.16);",
            "--ngp-danger:#f07a72;--ngp-danger-soft:rgba(240,122,114,.16);",
            "--ngp-success:#5cc99b;--ngp-success-soft:rgba(92,201,155,.16);",
            "--ngp-warn:#e0b25e;--ngp-warn-soft:rgba(224,178,94,.16);",
            "--ngp-shadow:0 6px 22px rgba(0,0,0,.45);}}",

            /* 操作行图标按钮 */
            ".ngp-btn{width:28px;height:28px;padding:6px;border:none;border-radius:var(--ngp-radius-sm);background:transparent;color:var(--ngp-txt-3);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:background var(--ngp-t-fast) ease,color var(--ngp-t-fast) ease}",
            ".ngp-btn svg{width:16px;height:16px;flex:none}",
            ".ngp-btn:hover{background:var(--ngp-hover);color:var(--ngp-txt-2)}",
            ".ngp-btn:active{background:var(--ngp-hover)}",
            ".ngp-btn:focus-visible{outline:2px solid var(--ngp-accent);outline-offset:2px}",
            ".ngp-btn:disabled{opacity:.4;cursor:default}",
            ".ngp-btn:disabled:hover{background:transparent;color:var(--ngp-txt-3)}",
            ".ngp-btn--active{color:var(--ngp-danger);background:var(--ngp-danger-soft)}",
            ".ngp-btn--active:hover{color:var(--ngp-danger);background:var(--ngp-danger-soft)}",
            ".ngp-btn--star-on,.ngp-btn--star-on:hover{color:var(--ngp-accent)}",

            /* 悬浮面板 */
            ".ngp-float{display:flex;flex-direction:column;align-items:flex-end;gap:var(--ngp-gap-2);max-width:calc(100vw - 16px);max-height:calc(100vh - 16px)}",
            ".ngp-float>.ngp-pop{box-sizing:border-box;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto}",
            ".ngp-pop{background:var(--ngp-surface-1);color:var(--ngp-txt-1);border:1px solid var(--ngp-border);border-radius:var(--ngp-radius-lg);box-shadow:var(--ngp-shadow);padding:var(--ngp-gap-3) var(--ngp-gap-4);display:flex;flex-direction:column;gap:var(--ngp-gap-2)}",
            ".ngp-gov{display:flex;flex-direction:column;gap:var(--ngp-gap-2);margin-top:14px;padding-top:12px;border-top:1px solid var(--ngp-border);min-width:0}",
            ".ngp-gov-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}",
            ".ngp-gov-head .ngp-tbtn{margin-left:auto}",
            ".ngp-gov-title{font-size:var(--ngp-fs-md);font-weight:600;color:var(--ngp-txt-1)}",
            ".ngp-gov-list{display:flex;flex-direction:column;gap:4px;min-width:0}",
            ".ngp-gov-search{width:100%;box-sizing:border-box}",
            ".ngp-gov-row{display:flex;align-items:center;gap:8px;padding:6px 8px;border:1px solid var(--ngp-border);border-radius:var(--ngp-radius-sm);flex-wrap:wrap}",
            ".ngp-gov-main{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}",
            ".ngp-gov-label{font-size:var(--ngp-fs-sm);color:var(--ngp-txt-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
            ".ngp-gov-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}",
            ".ngp-gov-recycle-head{margin-top:8px}",
            ".ngp-preview{font-size:var(--ngp-fs-xs);line-height:1.6;color:var(--ngp-txt-2)}",
            ".ngp-diffwrap{display:flex;flex-direction:column;gap:6px;min-width:0}",
            ".ngp-difftoggle{align-self:flex-start}",
            ".ngp-difflist{display:flex;flex-direction:column;gap:2px;max-height:36vh;overflow:auto;min-width:260px;max-width:60vw;border:1px solid var(--ngp-border);border-radius:var(--ngp-radius-sm);padding:4px;background:var(--ngp-surface-1)}",
            ".ngp-diffrow{flex:none;display:flex;align-items:center;gap:8px;padding:4px 6px;border-radius:var(--ngp-radius-sm);font-size:var(--ngp-fs-xs);line-height:1.5;color:var(--ngp-txt-1);background:transparent;border:1px solid transparent;text-align:left;width:100%;font-family:inherit}",
            ".ngp-diffrow--clickable{cursor:pointer}",
            ".ngp-diffrow--clickable:hover{background:var(--ngp-hover)}",
            ".ngp-diffrow--clickable:focus-visible{outline:none;border-color:var(--ngp-accent)}",
            ".ngp-dbadge{flex:none;font-size:11px;padding:0 6px;border-radius:999px;line-height:1.6}",
            ".ngp-dbadge--modify{color:var(--ngp-accent);background:var(--ngp-accent-soft)}",
            ".ngp-dbadge--add{color:var(--ngp-success);background:var(--ngp-success-soft)}",
            ".ngp-dbadge--delete{color:var(--ngp-danger);background:var(--ngp-danger-soft)}",
            ".ngp-dbadge--skip{color:var(--ngp-txt-3);background:var(--ngp-surface-2)}",
            ".ngp-dpath{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:var(--ngp-fs-xs)}",
            ".ngp-dstat{flex:none;color:var(--ngp-txt-3);font-size:11px}",
            ".ngp-diffpre{flex:none;margin:2px 0 6px;padding:6px 8px;background:var(--ngp-surface-2);border-radius:var(--ngp-radius-sm);font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11px;line-height:1.5;overflow:auto;max-height:24vh;white-space:pre;color:var(--ngp-txt-2)}",
            ".ngp-dhunk{color:var(--ngp-txt-3)}",
            ".ngp-dline--add{color:var(--ngp-success)}",
            ".ngp-dline--del{color:var(--ngp-danger)}",
            ".ngp-dline--note{color:var(--ngp-txt-3)}",
            ".ngp-note{font-size:var(--ngp-fs-xs);line-height:1.6;color:var(--ngp-txt-2)}",
            ".ngp-note--error{color:var(--ngp-danger)}",
            ".ngp-note--info{color:var(--ngp-txt-2)}",

            /* 输入控件 */
            ".ngp-input{width:100%;box-sizing:border-box;font:inherit;font-size:var(--ngp-fs-sm);line-height:1.5;padding:7px 8px;border:1px solid var(--ngp-border);border-radius:var(--ngp-radius-sm);background:var(--ngp-surface-1);color:var(--ngp-txt-1);resize:vertical;transition:border-color var(--ngp-t-fast) ease}",
            ".ngp-input--area{min-height:120px}",
            ".ngp-input:focus-visible{outline:none;border-color:var(--ngp-accent)}",
            ".ngp-check{display:inline-flex;align-items:center;gap:6px;font-size:var(--ngp-fs-xs);color:var(--ngp-txt-2);cursor:pointer}",
            ".ngp-check--muted{color:var(--ngp-txt-3)}",
            ".ngp-check input{accent-color:var(--ngp-accent)}",

            /* 文字按钮:ghost / outline / primary / danger / ghost-danger */
            ".ngp-tbtn{display:inline-flex;align-items:center;gap:6px;border:1px solid transparent;background:transparent;cursor:pointer;color:var(--ngp-txt-2);padding:3px 10px;height:24px;border-radius:var(--ngp-radius-sm);font:inherit;font-size:var(--ngp-fs-xs);line-height:1;white-space:nowrap;transition:background var(--ngp-t-fast) ease,color var(--ngp-t-fast) ease,border-color var(--ngp-t-fast) ease}",
            ".ngp-tbtn:hover{background:var(--ngp-hover);color:var(--ngp-txt-1)}",
            ".ngp-tbtn:focus-visible{outline:2px solid var(--ngp-accent);outline-offset:1px}",
            ".ngp-tbtn:disabled{opacity:.4;cursor:default}",
            ".ngp-tbtn:disabled:hover{background:transparent;color:var(--ngp-txt-2)}",
            ".ngp-tbtn--outline{border-color:var(--ngp-border)}",
            ".ngp-tbtn--primary{background:var(--ngp-txt-1);border-color:var(--ngp-txt-1);color:var(--ngp-surface-1)}",
            ".ngp-tbtn--primary:hover{background:var(--ngp-txt-1);border-color:var(--ngp-txt-1);color:var(--ngp-surface-1);opacity:.88}",
            ".ngp-tbtn--danger{color:var(--ngp-danger);background:var(--ngp-danger-soft);border-color:var(--ngp-danger)}",
            ".ngp-tbtn--danger:hover{color:var(--ngp-danger);background:var(--ngp-danger-soft);border-color:var(--ngp-danger)}",
            ".ngp-tbtn--ghost-danger{color:var(--ngp-danger);border-color:transparent}",
            ".ngp-tbtn--ghost-danger:hover{background:var(--ngp-danger-soft);border-color:var(--ngp-danger-soft)}",

            /* 底部按钮组 */
            ".ngp-foot{display:flex;justify-content:flex-end;gap:var(--ngp-gap-2)}",
            ".ngp-float .ngp-foot{position:sticky;bottom:0;background:var(--ngp-surface-1);padding:4px 0;z-index:1}",
            ".ngp-foot--spaced{margin-top:var(--ngp-gap-2);border-top:1px solid var(--ngp-border);padding-top:var(--ngp-gap-2)}",

            /* 快捷菜单 */
            ".ngp-trigger{display:inline-flex;align-items:center;gap:4px;cursor:pointer;border:none;background:transparent;padding:4px 6px;color:var(--ngp-txt-3);border-radius:var(--ngp-radius-sm);font:inherit;font-size:var(--ngp-fs-sm);transition:background var(--ngp-t-fast) ease,color var(--ngp-t-fast) ease}",
            ".ngp-trigger:hover{background:var(--ngp-hover);color:var(--ngp-txt-2)}",
            ".ngp-trigger:focus-visible{outline:2px solid var(--ngp-accent);outline-offset:1px}",
            ".ngp-trigger__caret{font-size:10px;opacity:.7}",
            ".ngp-menu{position:absolute;bottom:calc(100% + 6px);left:0;z-index:1000;min-width:220px;max-width:340px;max-height:320px;overflow:auto;background:var(--ngp-surface-1);color:var(--ngp-txt-1);border:1px solid var(--ngp-border);border-radius:var(--ngp-radius-lg);box-shadow:var(--ngp-shadow);padding:6px;display:flex;flex-direction:column;gap:2px}",
            ".ngp-menu__body{display:flex;flex-direction:column;gap:2px}",
            ".ngp-menu__body .ngp-foot{margin-top:6px}",
            ".ngp-menu::-webkit-scrollbar{width:6px}",
            ".ngp-menu::-webkit-scrollbar-thumb{background:var(--ngp-border-strong);border-radius:3px}",
            ".ngp-menu-group{margin-top:6px;padding-top:6px;border-top:1px solid var(--ngp-border)}",
            ".ngp-menu-group:first-child{margin-top:0;padding-top:0;border-top:none}",
            ".ngp-row{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:6px 8px;border:1px solid transparent;background:transparent;color:inherit;cursor:pointer;border-radius:var(--ngp-radius-sm);font:inherit;font-size:var(--ngp-fs-sm);transition:background var(--ngp-t-fast) ease}",
            ".ngp-row:hover{background:var(--ngp-hover)}",
            ".ngp-row:focus-visible{outline:2px solid var(--ngp-accent);outline-offset:-1px}",
            ".ngp-row:disabled{opacity:.45;cursor:default}",
            ".ngp-row__icon{width:16px;height:16px;flex:none;color:var(--ngp-txt-3);display:inline-flex;align-items:center}",
            ".ngp-row__label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
            ".ngp-row__hint{font-size:var(--ngp-fs-xs);color:var(--ngp-txt-3);flex:none}",
            ".ngp-menu-empty{padding:12px 8px;font-size:var(--ngp-fs-sm);color:var(--ngp-txt-3);text-align:center}",
            ".ngp-mood{position:fixed;left:50%;transform:translateX(-50%);bottom:84px;z-index:1100;background:var(--ngp-surface-1);color:var(--ngp-txt-1);border:1px solid var(--ngp-border);border-radius:var(--ngp-radius-xl);padding:8px 12px;font-size:var(--ngp-fs-sm);box-shadow:var(--ngp-shadow);white-space:nowrap}",

            /* 存档面板 */
            ".ngp-arc-panel{display:flex;flex-direction:column;gap:var(--ngp-gap-3);font-size:var(--ngp-fs-sm)}",
            ".ngp-arc-header{display:flex;flex-direction:column;gap:var(--ngp-gap-1)}",
            ".ngp-arc-title{display:flex;align-items:center;gap:8px;font-size:var(--ngp-fs-md);font-weight:600}",
            ".ngp-arc-muted{font-size:var(--ngp-fs-xs);color:var(--ngp-txt-3)}",
            ".ngp-arc-controls{display:flex;flex-wrap:wrap;align-items:center;gap:var(--ngp-gap-2)}",
            ".ngp-arc-search{display:flex;flex-wrap:wrap;align-items:center;gap:var(--ngp-gap-2)}",
            ".ngp-arc-search .ngp-arc-search-input{flex:1 1 220px;box-sizing:border-box}",
            ".ngp-arc-list{display:flex;flex-direction:column;gap:var(--ngp-gap-2)}",
            ".ngp-arc{border:1px solid var(--ngp-border);border-radius:var(--ngp-radius-md);padding:10px 12px;display:flex;flex-direction:column;gap:var(--ngp-gap-2);background:transparent}",
            ".ngp-arc--detail{background:var(--ngp-surface-2)}",
            ".ngp-arc-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px}",
            ".ngp-arc-row--actions{gap:var(--ngp-gap-2)}",
            ".ngp-arc-label{font-weight:600;font-size:var(--ngp-fs-sm)}",
            ".ngp-arc-label--sub{margin-top:2px}",
            ".ngp-arc-id{font-size:var(--ngp-fs-xs);font-family:ui-monospace,Menlo,monospace;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
            ".ngp-arc-stats{padding:10px 12px;border-radius:var(--ngp-radius-md);background:var(--ngp-surface-2);border:1px solid var(--ngp-border);display:flex;flex-direction:column;gap:4px}",
            ".ngp-arc-stat-main{font-weight:600;color:var(--ngp-txt-1)}",
            ".ngp-arc-path{max-width:100%;font-size:var(--ngp-fs-xs);color:var(--ngp-txt-2)}",
            ".ngp-arc-path summary{cursor:pointer;line-height:1.6}",
            ".ngp-arc-path code{display:block;overflow-wrap:anywhere;white-space:normal;padding:4px 0}",
            ".ngp-badge{display:inline-flex;align-items:center;gap:4px;font-size:11px;padding:1px 8px;border-radius:999px}",
            ".ngp-badge--ok{color:var(--ngp-success);background:var(--ngp-success-soft)}",
            ".ngp-badge--bad{color:var(--ngp-danger);background:var(--ngp-danger-soft)}",
            ".ngp-warn{display:flex;gap:8px;align-items:flex-start;border:1px solid var(--ngp-warn-soft);background:var(--ngp-warn-soft);border-radius:var(--ngp-radius-md);padding:10px 12px;color:var(--ngp-txt-2);font-size:var(--ngp-fs-sm);line-height:1.6}",
            ".ngp-warn__icon{flex:none;width:16px;height:16px;color:var(--ngp-warn);margin-top:2px}",

            /* 0.3.0 M5 图谱：头部按钮 + 分叉树面板 */
            ".ngp-hbtn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border:1px solid transparent;border-radius:var(--ngp-radius-sm);background:transparent;color:var(--ngp-txt-2);cursor:pointer;flex:none;transition:background var(--ngp-t-fast) ease,color var(--ngp-t-fast) ease,border-color var(--ngp-t-fast) ease}",
            ".ngp-hbtn:hover{background:var(--ngp-hover);color:var(--ngp-txt-1)}",
            ".ngp-hbtn:focus-visible{outline:none;border-color:var(--ngp-accent);box-shadow:0 0 0 2px var(--ngp-accent-soft)}",
            ".ngp-hbtn--on{background:var(--ngp-accent-soft);color:var(--ngp-accent)}",
            ".ngp-lineage{width:500px;max-width:calc(100vw - 16px);max-height:60vh;overflow:auto;align-items:stretch;gap:var(--ngp-gap-2)}",
            ".ngp-tl-list{display:flex;flex-direction:column;gap:6px;min-width:0}",
            ".ngp-tl-row{display:flex;flex-direction:column;gap:2px;padding:7px 9px;border:1px solid var(--ngp-border);border-radius:var(--ngp-radius-sm);min-width:0}",
            ".ngp-tl-head{display:flex;align-items:center;justify-content:space-between;gap:8px}",
            ".ngp-tl-turn{font-size:var(--ngp-fs-sm);font-weight:600;color:var(--ngp-txt-1)}",
            ".ngp-tl-dur{font-size:var(--ngp-fs-xs);color:var(--ngp-txt-3);white-space:nowrap}",
            ".ngp-tl-tokens{font-size:var(--ngp-fs-xs);color:var(--ngp-txt-2);font-variant-numeric:tabular-nums}",
            ".ngp-tl-tokens--none{color:var(--ngp-txt-3);font-style:italic}",
            ".ngp-tl-extra{font-size:var(--ngp-fs-xs);color:var(--ngp-txt-3);font-variant-numeric:tabular-nums}",
            ".ngp-tl-files{font-size:var(--ngp-fs-xs);color:var(--ngp-txt-2)}",
            ".ngp-tl-marks{font-size:var(--ngp-fs-xs);color:var(--ngp-txt-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
            ".ngp-lineage--wide{width:760px;max-width:calc(100vw - 24px)}",
            ".ngp-lin-row--picked{border-color:var(--ngp-accent);background:var(--ngp-accent-soft)}",
            ".ngp-cmp-wrap{display:flex;flex-direction:column;gap:8px;min-width:0}",
            ".ngp-cmp-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:var(--ngp-fs-xs)}",
            ".ngp-cmp-report{display:flex;flex-direction:column;gap:var(--ngp-gap-2);margin-top:var(--ngp-gap-2);border-top:1px solid var(--ngp-border);padding-top:var(--ngp-gap-2)}",
            ".ngp-cmp-report textarea{white-space:pre;max-height:260px}",
            ".ngp-cmp-relation{font-size:var(--ngp-fs-xs)}",
            ".ngp-cmp-cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px;min-width:0}",
            ".ngp-cmp-col{display:flex;flex-direction:column;gap:6px;min-width:0;border:1px solid var(--ngp-border);border-radius:var(--ngp-radius-md);padding:8px}",
            ".ngp-cmp-colhead{display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap}",
            ".ngp-cmp-collabel{font-size:var(--ngp-fs-sm);font-weight:600;color:var(--ngp-txt-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
            ".ngp-cmp-adopt{align-self:flex-start}",
            ".ngp-cmp-turns{display:flex;flex-direction:column;gap:8px;min-width:0}",
            ".ngp-cmp-turn{display:flex;flex-direction:column;gap:3px;padding:6px 7px;border:1px solid var(--ngp-border);border-radius:var(--ngp-radius-sm);min-width:0;font-size:var(--ngp-fs-xs)}",
            ".ngp-cmp-turn--empty{color:var(--ngp-txt-3);font-style:italic}",
            ".ngp-cmp-usage{font-size:11px;line-height:1.4;flex-basis:100%;margin-top:1px;white-space:normal;overflow-wrap:anywhere}",
            ".ngp-cmp-sideerr{display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex-basis:100%}",
            ".ngp-cmp-meta{font-size:11px;line-height:1.4;margin:1px 0 3px}",
            ".ngp-cmp-tno{color:var(--ngp-txt-3)}",
            ".ngp-cmp-prompt,.ngp-cmp-reply{white-space:pre-wrap;overflow-wrap:anywhere;color:var(--ngp-txt-1);max-height:140px;overflow:auto}",
            ".ngp-cmp-reply{color:var(--ngp-txt-2)}",
            ".ngp-cmp-tag{display:inline-block;margin-right:4px;color:var(--ngp-txt-3);font-weight:600}",
            ".ngp-cmp-foot{display:flex;align-items:center;justify-content:space-between;gap:8px}",
            ".ngp-fav{display:flex;align-items:center;gap:4px;min-width:0}",
            ".ngp-fav__main{flex:1;min-width:0;text-align:left}",
            ".ngp-fav__label{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
            ".ngp-fav__remove{flex:none;padding:4px 7px;line-height:1}",
            ".ngp-fav__to-phrase{flex:none;padding:4px 7px;line-height:1}",
            ".ngp-chip-row{display:flex;flex-wrap:wrap;gap:6px;padding:4px 0 2px}",
            ".ngp-chip{display:inline-flex;align-items:center;border:1px solid var(--ngp-border);background:transparent;color:var(--ngp-txt-2);padding:3px 9px;border-radius:var(--ngp-radius-sm);font:inherit;font-size:var(--ngp-fs-xs);line-height:1;cursor:pointer;white-space:nowrap}",
            ".ngp-chip:hover{background:var(--ngp-hover);color:var(--ngp-txt-1)}",
            ".ngp-chip:focus-visible{outline:2px solid var(--ngp-accent);outline-offset:1px}",
            ".ngp-chip--active{background:var(--ngp-txt-1);border-color:var(--ngp-txt-1);color:var(--ngp-surface-1)}",
            ".ngp-kbd-focus{outline:2px solid var(--ngp-accent);outline-offset:-1px;background:var(--ngp-hover)}",
            ".ngp-form-label{display:block;padding:6px 0 2px;font-size:var(--ngp-fs-xs);color:var(--ngp-txt-3)}",
            ".ngp-lin-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding-bottom:6px;border-bottom:1px solid var(--ngp-border)}",
            ".ngp-lin-title{display:flex;align-items:center;gap:8px;font-size:var(--ngp-fs-md);font-weight:600;color:var(--ngp-txt-1)}",
            ".ngp-lin-list{display:flex;flex-direction:column;gap:2px}",
            ".ngp-lin-row{display:flex;align-items:center;gap:8px;width:100%;text-align:left;padding:6px 8px;border:1px solid transparent;background:transparent;color:inherit;cursor:pointer;border-radius:var(--ngp-radius-sm);font:inherit;transition:background var(--ngp-t-fast) ease}",
            ".ngp-lin-row:hover{background:var(--ngp-hover)}",
            ".ngp-lin-row:focus-visible{outline:none;border-color:var(--ngp-accent)}",
            ".ngp-lin-row--current{background:var(--ngp-accent-soft)}",
            ".ngp-lin-main{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}",
            ".ngp-lin-label{font-size:var(--ngp-fs-sm);color:var(--ngp-txt-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
            ".ngp-lin-meta{font-size:var(--ngp-fs-xs);color:var(--ngp-txt-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
            ".ngp-lin-status{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:var(--ngp-fs-xs);line-height:1.6;color:var(--ngp-txt-2)}",
            ".ngp-lin-foot{font-size:var(--ngp-fs-xs);color:var(--ngp-txt-3)}",

            /* 动效减弱 */
            "@media (prefers-reduced-motion: reduce){",
            ".ngp-btn,.ngp-tbtn,.ngp-row,.ngp-hbtn,.ngp-lin-row,.ngp-trigger,.ngp-input{transition:none}}"
          ].join("");
          document.head.appendChild(style);
          return () => style.remove();
        }, "dsh-ngplus: ng+ styles");

        ctx.slots.inject("conversation.chat.assistant-actions", () => ctx.slots.register({
          name: "conversation.chat.assistant-actions", id: "dsh-ngplus-actions", order: 100, locale: NS, inject: (sessionId) => ({ sessionId })
        }, (p) => guardSlot("conversation.chat.assistant-actions", TurnActions({ ...p, ctx }))));

        ctx.slots.inject("conversation.input.left", () => ctx.slots.register({
          name: "conversation.input.left", id: "dsh-ngplus-quick", order: 90, locale: NS, inject: (sessionId) => ({ sessionId })
        }, (p) => guardSlot("conversation.input.left", QuickMenu({ ...p, ctx }))));

        // 设置 → 插件 → 二周目：存档面板。0.2.3-alpha.1 起官方用 plugins.bundle.config（按包名）挂插件详情页；
        // 老宿主没有这个槽时 slots.inject 等不到声明，其余功能不受影响。
        // 0.3.0 M5：会话头部标题旁挂「二周目图谱」入口（conversation.session.header.actions 自 0.3.x 起稳定提供）。
        ctx.slots.inject("conversation.session.header.actions", () => ctx.slots.register({
          name: "conversation.session.header.actions", id: "dsh-ngplus-lineage", order: 80, locale: NS, inject: (sessionId) => ({ sessionId })
        }, (p) => guardSlot("conversation.session.header.actions", LineageMenu({ ...p, ctx }))));

        ctx.slots.inject("plugins.bundle.config", () => ctx.slots.register({
          name: "plugins.bundle.config", key: SELF_NAME, locale: NS
        }, (p) => guardSlot("plugins.bundle.config", ArchivePanel({ ...p, ctx }))));


      }
    };
  }
});
