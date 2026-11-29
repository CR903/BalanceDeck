# PRD：发布 0.1.3 Release（macOS + Windows 安装包）

## Goal

把已完成的「opencode 用量按订阅周期统一口径」修复随 0.1.3 发布：提交工作区改动、升版本、构建双平台安装包，在当前远程仓库 `CR903/BalanceDeck` 建立 GitHub Release 并上传下载包。

## Background（已确认事实）

- 远程：`git@github.com:CR903/BalanceDeck.git`，SSH 认证实测可用（`git ls-remote` 成功）。
- 本地版本 `0.1.2`，仓库**没有任何 tag / Release**（`git tag --list` 为空）。
- 工作区有 28 个未提交文件，全部来自任务 `11-29-opencode-cycle-window-unify`（订阅周期修复），用户已确认本次要**包含并升 0.1.3**。
- 发布通道：`gh` CLI 未安装、`brew` 可用、无 `GH_TOKEN`/`GITHUB_TOKEN`；用户选择「安装 gh 并由本人登录」，登录含交互/OTP 由用户完成，代理不代劳。
- 打包环境：macOS 无 `wine` → NSIS `.exe` 打不出来；Windows **zip**（免安装）可直接交叉打包。
- Mac 签名/公证：`scripts/dist-mac.mjs` 探测到无 Developer ID 证书与公证凭据时**跳过**签名公证仍出包；从 Release 下载到其他 Mac 会被 Gatekeeper 拦，需在说明中如实告知。

## Requirements

- R1：提交订阅周期修复的全部工作区改动（28 个文件），不夹带无关内容。
- R2：版本从 `0.1.2` 升到 `0.1.3`（`npm version patch` 生成 commit + `v0.1.3` tag），并把 commit 与 tag 推送到远程。
- R3：构建并产出 0.1.3 的安装包：macOS `dmg` + `zip`，Windows `zip`（免安装）。
- R4：创建 GitHub Release `v0.1.3`，上传上述三个文件作为 assets，Release 说明包含安装方式与已知限制。
- R5：发布前必须通过质量门：`npm run typecheck` + `npm test` + `npm run build`。
- R6：认证与构建限制如实告知：gh 登录由用户完成；Windows 仅 zip；Mac 包未签名公证的 Gatekeeper 风险写进 Release 说明。

## Out of Scope

- Windows NSIS `.exe` 安装包（无 wine；若以后要发需另装 wine 或换 Windows runner）。
- Apple Developer ID 签名与公证（无证书/凭据；需要用户提供后才可重打包）。
- 归档 `11-29-opencode-cycle-window-unify` 任务（本次只发布，归档另议）。

## Acceptance Criteria

- AC1：`git log -1` 显示 0.1.3 版本提交，`git tag -l v0.1.3` 存在且已推送（`git ls-remote --tags origin` 可见）。
- AC2：`dist/` 下存在 `BalanceDeck-0.1.3.dmg`、`BalanceDeck-0.1.3-mac.zip`、`BalanceDeck-0.1.3-win.zip`（名称以 electron-builder 实际产物为准），且均为 0.1.3。
- AC3：`gh release view v0.1.3` 成功，assets 列表含 3 个文件，`gh release download` 可拉取。
- AC4：质量门全绿后再打包；打包日志无阻断错误（签名/公证跳过属预期）。
- AC5：Release 说明含「Windows zip 为免安装版」「macOS 包未签名公证，首次打开需右键→打开或后续补证书」。
