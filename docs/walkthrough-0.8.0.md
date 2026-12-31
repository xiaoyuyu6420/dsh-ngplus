# 0.8.0 真机走查：快捷菜单键盘导航

环境同前（隔离 DSH_HOME + 0.4.0-rc.2 宿主 56101 + 无头 Chrome CDP，插件源码覆盖为 0.8.0；用 CDP `Input.dispatchKeyEvent` 发送真实按键）。

1. 打开快捷菜单（焦点在菜单触发按钮，不在菜单内）：第一次按 `ArrowDown`，焦点进入菜单第一条 `button.ngp-row`「继续⏎」，className 带 `ngp-row ngp-kbd-focus`（截图 `walkthrough-0.8.0/95-kbd-focus-080.png`）。
2. 再按 `ArrowDown`：焦点移到下一条「周报总结」（0.7.6 导入的自定义动作）；按 `ArrowUp` 回到「继续⏎」；`End`/`Home` 跳首尾（日志中 activeElement 均为菜单内 button 且带 ngp-kbd-focus）。
3. 进入「常用提示词」后聚焦搜索框：按 `ArrowDown`，焦点仍在 `INPUT.ngp-input`（未劫持输入光标）；截图 `96-kbd-input-focus-080.png`。
4. 在搜索框按 `Escape`：只失焦（activeElement 变 BODY），菜单保持打开；再按 `Escape`：菜单关闭。

结论：方向键循环/Home/End、输入框保护、Esc 两段分流与高亮类在真实浏览器（Chromium 159）生效。未走查：Tab 键序、Enter/空格触发（原生 button 行为）、屏读器、深色模式高亮可见度；由 smoke-quick-keyboard 29 例覆盖逻辑。
