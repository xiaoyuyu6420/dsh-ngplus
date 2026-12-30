# 发版渠道与当前状态（dsh-ngplus）

二周目是从 dsh-rewind 0.3.9 引擎起步的新插件（合集方向，见 [ROADMAP.md](ROADMAP.md)）。
旧插件 dsh-rewind / dsh-backup 保持独立，本仓库不覆盖它们。

## 1. 渠道一览（0.2.0）

| 渠道 | 状态 | 怎么用 |
|---|---|---|
| **GitHub 仓库** | ✅ 已建仓，main 自动发布 | `https://github.com/xiaoyuyu6420/dsh-ngplus` |
| **GitHub 安装** | ✅ 实测可用 | `dsh plugin --profile web add github:xiaoyuyu6420/dsh-ngplus` |
| **GitHub Release tarball** | 推 `v*` tag 自动产出 | `.github/workflows/release.yml`（门禁 → `npm pack` → `gh release create`） |
| **npm** | ⛔ 未发布，等命名/方向最终确认 | 需要本仓库 `NPM_TOKEN` secret；有效 token 在用户手里（dsh-backup 仓库那份 12-07 更新过、12-29 验证有效） |
| **插件市场** | 未投稿 | 0.2.0 起已有「回退 + 存档」两个模块，可以投 awesome-dsh-plugin / DSH Get；文案强调工具向，别被归到陪伴类 |

## 2. 门禁与跑法

离线门禁（CI 也跑这些）：

```sh
node --check index.js && node --check client.js
node scripts/test-host.mjs --strict          # 26 条 host 单测
node scripts/check-client-static.mjs --strict # client 静态守卫
```

需要真实宿主的门禁：

```sh
# 契约检查：默认找本机桌面 app.asar；也可 --checkout <npm 安装目录>
node scripts/check-runtime-contract.mjs
node scripts/check-runtime-contract.mjs --checkout /tmp/dsh040-install   # 0.4.0-rc.2

# e2e：DSH_BIN 指向目标宿主 CLI；pnpm 需在 PATH（corepack shim 可）
DSH_BIN=/tmp/dsh040-install/node_modules/.bin/dsh node scripts/e2e-host.mjs
DSH_BIN=/tmp/dsh040-install/node_modules/.bin/dsh node scripts/e2e-turn.mjs
DSH_BIN=/tmp/dsh040-install/node_modules/.bin/dsh node scripts/e2e-archive.mjs
```

0.2.0 在两个宿主上重跑：契约 19/19、host e2e 20/20、真实轮次 e2e 22/22、存档 e2e 36/36（0.3.0-rc.5 与 0.4.0-rc.2），详见 `docs/e2e-archive.md`。
引擎的宿主契约复核历史见 compat-rc5 / compat-022 / compat-030 / compat-040 四份文档。

## 3. npm 发布前置

1. 名字已定：「二周目 NG+」(`dsh-ngplus`)。npm 包名一发基本定死。
2. 用户把有效 token 存进本仓库：`gh secret set NPM_TOKEN -R xiaoyuyu6420/dsh-ngplus`。
3. `gh workflow run publish.yml --ref v0.2.0`（或重推 tag）。
   publish.yml 对 E404/E403/EOTP 只发 warning 放行，其它错误照常失败。