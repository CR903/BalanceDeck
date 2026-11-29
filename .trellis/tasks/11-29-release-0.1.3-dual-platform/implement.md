# Implement：0.1.3 双平台 Release

## Checklist（严格串行；每一步物理验证后再走下一步）

- [ ] I0 预检
  - `npm run typecheck` / `npm test` / `npm run build` 全绿。
  - `git status --short` 核对 28 个文件全部属于订阅周期修复；`git remote -v` 确认 origin。
- [ ] I1 提交 + 升版本 + 推送
  - `git add -A && git commit -m "fix(opencode): 用量明细按订阅周期统一口径"`。
  - `npm version patch` → 0.1.3（自动生成 commit + `v0.1.3` tag）。
  - `git push origin main --follow-tags`；`git ls-remote --tags origin | grep v0.1.3` 确认。
- [ ] I2 构建双平台产物
  - `npm run dist:mac` → `dist/BalanceDeck-0.1.3.dmg` + `-mac.zip`（无证书跳过签名公证属预期）。
  - `npx electron-builder --win -c.win.target=zip` → `dist/BalanceDeck-0.1.3-win.zip`。
  - `ls -lh dist/*0.1.3*` 核对三个文件非空。
- [ ] I3 gh 授权（交互门）
  - `brew install gh`；把 `gh auth login` 交给用户执行（浏览器/OTP），确认 `gh auth status` 通过。
- [ ] I4 创建 Release 并上传
  - `gh release create v0.1.3 dist/BalanceDeck-0.1.3.dmg dist/BalanceDeck-0.1.3-mac.zip dist/BalanceDeck-0.1.3-win.zip --title "0.1.3" --notes "<安装说明 + 已知限制>"`。
  - ⚠ 只传 `*0.1.3*`，不传旧的 0.1.2 产物。
- [ ] I5 验证
  - `gh release view v0.1.3` 看 assets；`gh release download v0.1.3 --dir /tmp/bd-release-check` 拉回校验文件名/大小。

## Validation

```bash
npm run typecheck
npm test
npm run build
git status --short
git ls-remote --tags origin | grep v0.1.3
ls -lh dist/*0.1.3*
gh auth status
gh release view v0.1.3
```

## Rollback points

- I1 前：工作区未动，随时停。
- I1 后推远程前：本地 tag 可删、版本提交可 reset。
- I4 后：Release 可用 `gh release delete` 删除（可逆）；tag 删除需谨慎并先征得用户同意。
