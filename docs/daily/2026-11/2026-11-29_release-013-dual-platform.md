# 发布 0.1.3 双平台安装包到 GitHub Release：三个 assets 全部上传并校验

任务：`.trellis/tasks/11-29-release-0.1.3-dual-platform`（独立发布任务；发布内容来自 `11-29-opencode-cycle-window-unify` 的订阅周期修复）。

## 起因

用户要求「在当前远程仓库建立 release 下载包，包括 windows 和 mac 版本」。确认后的决策：包含工作区 28 个订阅周期修复文件并升 0.1.3、安装 gh 由用户本人登录、Windows 只打 zip（本机无 wine）、建独立 Trellis 任务。

## 改了什么

| 步骤 | 结果 |
|---|---|
| 质量门 | `typecheck` / `npm test`（EXIT=0）/ `npm run build` 全绿后才打包 |
| 提交 | `e4a4f7e fix(opencode): 用量明细按订阅周期统一口径` → `npm version patch` → `fa9ffe7 0.1.3` |
| tag | `v0.1.3`，`git push origin main --follow-tags` 推 commit；轻量 tag 不被 follow-tags 带上，另 `git push origin v0.1.3` 显式推 |
| macOS 包 | `npm run dist:mac` → `BalanceDeck-0.1.3.dmg` + `-mac.zip`（自动发现 `dlv-cert` 签名；公证跳过） |
| Windows 包 | `npx electron-builder --win -c.win.target=zip` → `BalanceDeck-0.1.3-win.zip`（配置原有 nsis+zip，CLI 用 `-c.win.target=zip` 绕开需 wine 的 nsis） |
| gh CLI | `brew install gh` 因 `/usr/local` root 权限失败；改从 GitHub Release 直接下官方 macOS amd64 二进制 `gh_2.106.0_macOS_amd64.zip` 解压到 `/tmp/bd-gh/`，用户本人 `gh auth login` 完成授权 |
| Release | `gh release create v0.1.3 <三个包> --notes-file /tmp/bd-release-notes.md`，URL https://github.com/CR903/BalanceDeck/releases/tag/v0.1.3 |

## 设计取舍

### ① 发布前发现并修掉三个回归（用户实测）
第一版订阅周期修复把服务端 `usage/models` 整条删除、明细全压本机 db，导致冷启动无数据、模型明细与趋势 tab 整块消失。发布前按用户要求修好：本机周期优先 + 服务端 30 天兜底（标非订阅周期）、无数据保留区块 + loading。**没有带着回归发版**。详见 `2026-11-29_opencode-cycle-window-unify.md`「发布前回归修复」。

### ② Windows 只发 zip 不发 .exe
本机无 wine，NSIS 安装包打不出来；zip 解压即用、零依赖，是此环境唯一可靠产物。Release 说明中已如实标注。

### ③ Mac 包签名但不公证
`dist-mac.mjs` 探测到 `dlv-cert` 自动签名，但缺 Apple 公证凭据；从浏览器下载首次打开可能被 Gatekeeper 拦，Release 说明写了「右键→打开」的临时方案。

### ④ gh 安装绕开 brew
brew 报 `/usr/local/libexec` 属 root（Tier 3 配置），无 sudo 不修权限；直接下官方预编译二进制到 /tmp，不污染系统、不需要管理员权限。

## 取证（命令 + 原始输出）

### 1. Release assets 全部 uploaded

```bash
/tmp/bd-gh/gh_2.106.0_macOS_amd64/bin/gh release view v0.1.3 --json tagName,assets
```

```
BalanceDeck-0.1.3-mac.zip   115889398B  uploaded  sha256:8f663cc6…
BalanceDeck-0.1.3-win.zip   130792481B  uploaded  sha256:46251661…
BalanceDeck-0.1.3.dmg       116246310B  uploaded  sha256:0289d096…
```

### 2. 下载回读 + 哈希校验

```bash
gh release download v0.1.3 --dir /tmp/bd-release-check
shasum -a 256 dist/BalanceDeck-0.1.3.dmg /tmp/bd-release-check/BalanceDeck-0.1.3.dmg
```

```
0289d0969daa3d435e8c013d18b9805562b5767b2e933028c1ea0999b4c34931  dist/...dmg
0289d0969daa3d435e8c013d18b9805562b5767b2e933028c1ea0999b4c34931  /tmp/.../...dmg
```

## 每条新护栏「弄坏一次」的红集（实测）

本任务是发布流程，无新代码护栏；发布前回归修复的护栏见 `2026-11-29_opencode-cycle-window-unify.md`。

## 核查代理独立复测（2026-11-29，trellis）

无（发布任务，已用 `gh release view` + `gh release download` + sha256 直接验证产物）。

## 未完成 / 存疑

- macOS 包未做 Apple 公证（无凭据）：分发到未信任的 Mac 需用户手动「右键→打开」；正式分发需补 Developer ID 公证。
- Windows 无 NSIS `.exe`（无 wine）：仅 zip。
- `--uitest` 未在真实桌面跑（本环境 EGL 无显示会话）：双口径 DOM 断言改好后未实跑，但本次发布的代码已通过 typecheck / npm test / build。

## 后续

- 若用户要 `.exe` 安装包：在有 wine 或 Windows runner 的环境跑 `electron-builder --win --win.target=nsis`，产物补传到同一 Release。
- 若用户要 Apple 公证：提供 `APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID` 或 p8 凭据，重打 mac 包后替换 Release assets。
