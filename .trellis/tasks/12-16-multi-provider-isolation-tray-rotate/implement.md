# Implement · 多套餐隔离 + 状态栏轮换

> 执行顺序按「纯逻辑 → 接缝 → 适配器 → IPC/UI → 托盘 → 验证」。每步跑完对应测试再进入下一步。

## 0. 准备

- [ ] 读 `prd.md`、`design.md` 与 `.trellis/spec/adapters/opencode-console.md`。
- [ ] `python3 ./.trellis/scripts/task.py current` 确认活动任务。
- [ ] 开工前记录基线：`npm run typecheck`、`npm run test:tray`、`npm run test:adapters`。

## 1. 纯逻辑模块（先测后接）

- [ ] 新建 `src/main/opencode-partition.ts`：`LEGACY_AUTH_PARTITION`、`authPartitionFor(instanceId?)`（清洗非法字符）。
- [ ] 新建 `src/main/tray-rotate.ts`：`TRAY_ROTATE_MS`、`rotationIds`、`reconcileRotationIndex`、`advanceRotationIndex`、`traySelectionAt`。
- [ ] `scripts/test-tray.mjs` 增加：轮换集合过滤/fallback、索引对账（保持/重置）、步进（0/1/多）、`traySelectionAt` 的 id/mark/level 同源。
- [ ] `node scripts/test-tray.mjs` 全绿。

## 2. 接缝与绑定

- [ ] `src/main/adapters/types.ts`：加可选 `CredentialScope` 与 `CollectContext.credentialScope`。
- [ ] `src/main/adapters/bind-instance.ts`：
  - [ ] `bindInstance(base, inst, opts?)` 填 `credentialScope`。
  - [ ] `getKey` 映射 `opencodeCookie`、`opencodeKeys`；`setKey` 映射 `opencodeCookie`。
  - [ ] `getExtra` 映射 `opencodeWorkspaceId`、`opencodeActive`。
  - [ ] `allowLegacyGlobal=false` 时切断全部旧全局回退。
- [ ] `src/main/adapters/index.ts`：按同协议实例数传 `allowLegacyGlobal`。
- [ ] `src/main/providers.ts`：`instanceInfo(inst, opts?)` 的 `cookieHint` 读实例私有键；`listProviders` 传同一判据。
- [ ] `scripts/test-adapters.mjs` N 节增加：私有值优先、单实例回退旧值、多实例切断旧值、`setKey` 写私有键、`opencodeKeys` 不落全局数组。
- [ ] `node scripts/test-adapters.mjs` 全绿。

## 3. OpenCode 适配器与授权

- [ ] `src/main/adapters/opencode.ts`：
  - [ ] `resolveKeys` 只在允许回退时追加 `auth.json` / `opencode.db`。
  - [ ] `resolveCookie` 用实例分区；环境变量 / dsh 配置只在允许回退时使用。
  - [ ] 自愈 `readLiveCookie(workspaceId, partition)` → `ctx.setKey('opencodeCookie', live)`。
- [ ] `src/main/opencode-auth.ts`：
  - [ ] `readPartitionCookie(partition?)`、`readLiveCookie(workspaceId, partition?)`。
  - [ ] `startOpencodeAuth(instanceId?)` / `runAuth(partition)` 使用实例分区。
- [ ] 现有 `details:test` / 授权相关脚本若调用旧签名，同步更新（`scripts/` 下 grep `readPartitionCookie|startOpencodeAuth|readLiveCookie`）。
- [ ] `npm run typecheck`。

## 4. IPC / preload / 设置页

- [ ] `src/main/ipc.ts`：
  - [ ] `providers:update`：cookie → `setKey('<id>:opencodeCookie')`；workspace → `setExtra('provider:<id>:opencodeWorkspaceId')`；写前校验实例存在。
  - [ ] `opencode:auth`：收实例 id，校验存在；成功后写该实例命名空间。
  - [ ] `opencode:open-console`：收实例 id，读该实例 workspace（单实例可回退旧值）。
- [ ] `src/preload/index.ts`：`startOpencodeAuth(instanceId)`、`openOpencodeConsole(instanceId)` 签名。
- [ ] `src/renderer/src/SettingsView.tsx`：`runAuth(p.id)`；`onOpenConsole` 传 `p.id`；高级设置文案补「多实例需分别授权」。
- [ ] `src/shared/types.ts` 如需扩 `ProviderPatch`（不新增字段则跳过）。
- [ ] `npm run typecheck`。

## 5. 托盘轮换

- [ ] `src/main/tray.ts`：
  - [ ] 保存 `lastSnapshots` / `lastOffline` / `rotateIds` / `rotateIndex` / `iconData`。
  - [ ] `updateTray` 对账后 `renderTray()`。
  - [ ] `createTray` 启动 6 秒定时器；单供应商不推进。
  - [ ] `renderTray` 同时更新标题、等级、状态点、图标；tooltip 仍列全部。
  - [ ] `setTrayIcon` 存 map；缺失时保留旧图标。
  - [ ] `lastTitle` 三平台都记录（debug 观测）。
- [ ] `src/renderer/src/App.tsx`：effect 渲染全部不同 mark 并逐个 `setTrayIcon`。
- [ ] `npm run test:structure`（IPC/preload 静态契约；若新增通道需同步白名单）。
- [ ] `npm run test:tray`。

## 6. 集成验证

- [ ] `npm run typecheck`
- [ ] `npm run test:tray && npm run test:adapters && npm run test:structure`
- [ ] `npm run build`
- [ ] `npm run smoke`（托盘链路可加载）
- [ ] 手工验收（真机）：
  - [ ] 添加两个 OpenCode Go 实例，分别填不同 key。
  - [ ] 分别「一键授权」，确认两个实例的 5H/周/月数字不同且与各自控制台一致。
  - [ ] 观察状态栏 6 秒轮换：标题、logo、状态点同步切换；单实例时不闪。
  - [ ] 拖拽排序后轮换不跳回第一位。
  - [ ] 重启应用后仍各自保持。

## 7. 收尾

- [ ] 派 `trellis-check` 复核（spec 合规、测试、跨层数据流、代码复用）。
- [ ] 更新 `.trellis/spec/adapters/opencode-console.md` 与 `docs/knowledge/main/architecture/adapter-protocol.md`（实例凭据命名空间、分区）。
- [ ] 更新 `CONTEXT.md` 的「主供应商 / 托盘」词条（轮换后的语义）。
- [ ] 写 `docs/daily/2026-12/2026-12-16_multi-provider-isolation-tray-rotate.md` 并更新 `docs/index.md`。
- [ ] `bash .knowlog/docs-doctor.sh --strict` 绿灯。
- [ ] 提交；`python3 ./.trellis/scripts/task.py archive …`。

## 风险点与回滚

| 风险 | 观察信号 | 回滚 |
|---|---|---|
| 单实例用户升级后丢 cookie | 控制台百分比退回整数 / 需重新授权 | `bind-instance` 的回退分支；旧全局键未被删除 |
| 多实例用户旧会话全部失效 | 两个实例同时只剩 API 整数百分比 | 设计如此；UI 说明重新授权 |
| 授权分区互相覆盖 | A 授权后 B 的数字变了 | 检查 `authPartitionFor` 是否真的进 `session.fromPartition` |
| 轮换图标缺失 | 图标停在上一家 | `setTrayIcon` 的 map + 「缺失保留旧图」分支 |
| 轮换打乱 QA 断言 | `trayTitle*` 用例失败 | 索引在对账时「集合变了回 0」；单夹具时 length=1 不推进 |

## 验证命令速查

```bash
npm run typecheck
npm run test:tray
npm run test:adapters
npm run test:structure
npm run build
npm run smoke
```
