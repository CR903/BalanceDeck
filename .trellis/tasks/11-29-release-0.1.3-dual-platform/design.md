# Design：0.1.3 双平台 Release

## 边界

**改**：`package.json`（仅版本号，由 `npm version patch` 改）、`dist/`（产物）、远程仓库 tag + Release。
**不改**：产品源码（本次只发布已完成的修复）、`electron-builder.yml`（配置正确，无需改）。

## 数据流 / 执行顺序（严格串行）

```
质量门（typecheck + npm test + build）
  → 提交 28 个修复文件
  → npm version patch（自动 commit + tag v0.1.3）
  → git push origin main --follow-tags
  → npm run dist:mac        → dmg + zip（无证书则跳过签名公证）
  → npx electron-builder --win -c.win.target=zip → win zip（无 wine，只打 zip）
  → brew install gh + gh auth login（用户交互）
  → gh release create v0.1.3 dist/*0.1.3* --title ... --notes ...
  → gh release view / download 验证
```

## 关键契约

- **先提交再升版本**：`npm version patch` 要求工作区干净；顺序颠倒会把修复与版本提交混在一起。
- **Windows zip 覆盖配置**：`electron-builder.yml` 的 `win.target` 同时有 `nsis` 和 `zip`；CLI 用 `-c.win.target=zip` 只打 zip，绕开需要 wine 的 NSIS。
- **Mac 签名探测**：`scripts/dist-mac.mjs` 只探测（不阻断），无证书时仍产出可用包；Gatekeeper 限制写进 Release 说明。
- **gh 登录是交互门**：代理执行 `brew install gh` 并给出登录命令，用户完成 OTP 后代理继续；token 不落盘、不进日志。
- **tag 推送**：`git push --follow-tags` 同时推 commit 与 annotated tag；随后用 `git ls-remote --tags origin` 验证。

## 兼容 / 风险

- 现有 `dist/` 里的 0.1.2 产物会与 0.1.3 共存；上传时只匹配 `*0.1.3*`，避免误传旧包。
- 无签名 Mac 包在「从浏览器下载」场景会被隔离（quarantine）；说明中给出 `右键→打开` 的临时方案，并标注正式分发需 Developer ID + 公证。
- 若 `gh release create` 因权限不足失败（token 无 repo 权限），停在上传前一步，由用户换 token 重试，不删除已推 tag。

## 回滚

- 尚未推远程：删本地 tag、reset 版本提交即可。
- 已推远程：删除 Release（可逆）与 tag（谨慎，需确认），本地产物保留。
- 不回滚源码修复提交（它本身已验证通过）。

## 权衡

- 只打 Windows zip 而非 Double 安装体验：无 wine 时 NSIS 无法构建；zip 解压即用，用户侧零依赖，是此环境下唯一可靠产物。
- 不申请 Apple 签名/公证：需证书与账号凭据，远超本次交付范围；如实标注风险比静默出一个会被拦的包诚实。
