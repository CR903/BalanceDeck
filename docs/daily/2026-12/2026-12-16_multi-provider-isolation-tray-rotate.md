# 多套餐凭据隔离 + 状态栏 6 秒轮换：133 / 559 / 510 项断言全绿

任务：`.trellis/tasks/12-16-multi-provider-isolation-tray-rotate`

## 起因

用户添加了**两个 OpenCode Go 套餐实例**，第二个套餐的 5H 使用比例显示成第一个套餐的数据；macOS 状态栏也永远只显示第一位供应商，不会定时切换。

根因不是某一处算错，而是「实例」只隔离了身份，没有隔离凭据：

| # | 证据（file:line） | 观测值 |
|---|---|---|
| E1 | `src/main/adapters/bind-instance.ts:38-57` | 只重定向基座 id 与 `opencodeKeys`；`opencodeCookie` / `opencodeWorkspaceId` / `opencodeActive` 仍是全局键 |
| E2 | `src/main/adapters/opencode.ts:144-172` | 无条件追加本机 `auth.json` 与 `opencode.db` 的全局凭据，第二个实例可拿到第一个账号的 key |
| E3 | `src/main/adapters/opencode.ts:220-242` | 控制台 cookie / workspace 只有一份全局值，两个实例读同一份窗口 |
| E4 | `src/main/opencode-auth.ts:39` | 授权分区只有一个 `persist:opencode-auth`，两个实例共用同一浏览器会话 |
| E5 | `src/main/ipc.ts:159-167`、`:228-229` | 设置页保存 cookie / workspace 写全局键 |
| E6 | `src/shared/tray-text.ts:84-114` | 状态栏标题永远取「卡片顺序第一位」，主进程没有轮换定时器 |
| E7 | `src/renderer/src/App.tsx:1037-1050` | 托盘图标只按主供应商栅格化并发送 |

## 改了什么

| 文件 | 改动 |
|---|---|
| `src/main/opencode-partition.ts`（新） | `LEGACY_AUTH_PARTITION` + `authPartitionFor(instanceId?)`：实例一个授权分区，旧全局只作单实例回退 |
| `src/main/tray-rotate.ts`（新） | 6 秒轮换的纯逻辑：轮换集合、索引对账、步进、同源选取 |
| `src/main/adapters/types.ts` | `CollectContext.credentialScope?: { instanceId, allowLegacyGlobal }`（纯增量） |
| `src/main/adapters/bind-instance.ts` | cookie / workspace / active / `opencodeKeys` 重定向到实例命名空间；`setKey('opencodeCookie')` 只写实例键；`allowLegacyGlobalFor` 单点判据 |
| `src/main/adapters/index.ts` | `buildAdapters` 按同协议实例数传 `allowLegacyGlobal` |
| `src/main/adapters/opencode.ts` | `auth.json` / `opencode.db` / 环境变量 / dsh 配置只在允许回退时使用；读分区与自愈用同一分区 |
| `src/main/opencode-auth.ts` | 授权窗口、`readPartitionCookie`、`readLiveCookie` 接受分区；`resolveReadPartition` 统一定义回退顺序；不同实例并发授权显式拒绝 |
| `src/main/providers.ts` | `instanceInfo` 读实例私有 `cookieHint`；删除实例时清理实例私有会话 / workspace / active |
| `src/main/ipc.ts` | `providers:update` / `opencode:auth` / `opencode:open-console` 按实例校验并读写实例命名空间 |
| `src/preload/index.ts` | `startOpencodeAuth(instanceId)`、`openOpencodeConsole(instanceId)` |
| `src/renderer/src/SettingsView.tsx` | 授权 / 打开控制台传 `p.id`；高级设置注明多实例需分别授权 |
| `src/main/tray.ts` | 轮换状态机：保存快照、集合对账、6 秒定时器、标题 / 图标 / 等级同源渲染、图标 map 缺失时保留旧图 |
| `src/renderer/src/App.tsx` | 托盘图标从「只渲染主供应商」改为「渲染全部不同 mark」 |
| `src/main/qa/modes.ts` | 诊断凭据与产品同源（实例私有 → 单实例旧全局，同一分区规则） |
| `scripts/test-adapters.mjs` | +21 项：命名空间优先 / 单实例回退 / 多实例切断 / `setKey` 重定向 / 分区命名 / `cookieHint` / 删除清理 |
| `scripts/test-tray.mjs` | +32 项：轮换集合 / 对账 / 步进 / 同源、定时器接线、App 供图守卫 |
| `scripts/test-structure.mjs` | +8 项：IPC / preload 的实例命名空间静态契约 |
| `scripts/lib/electron-stub.mjs` | 最小 `session` / `BrowserWindow` 替身，供分区接线测试 |

## 设计取舍

### ① 多实例的旧全局 cookie 直接忽略，不分配给任何实例

任何分配都可能把 A 的会话交给 B。代价是多实例用户要分别重新授权一次；收益是绝不会串号。单实例仍回退旧全局值，升级无感。

### ② 授权分区按实例切，而不是继续共用一个分区

服务端每次响应都会轮换 session cookie，共享分区必然互相覆盖。实例分区 `persist:opencode-auth:<id>` 让两个账号各自保持登录态。旧分区只在单实例时回退。

### ③ 状态栏只轮换「有数据」的供应商

避免轮换到空串或错误占位。一个都没有时退回主供应商，保持「不显示假数据」。单供应商时 `length<=1`，定时器不推进，不闪。

### ④ 图标由渲染层一次性送全部 mark，主进程只做选取

主进程无法把 SVG 栅格化；轮换时不能再等一次 IPC。图标还没送到时保留旧图标，宁可短暂不同步也不闪空白。

### ⑤ 刷新 / 排序不把轮换打回第一位

`reconcileRotationIndex` 跟随当前 id：还在就保持，消失才回 0。否则每轮采集（10–300s）都会重置用户正在看的那一家。

## 取证（命令 + 原始输出）

### 1. 类型与各套件

```bash
npm run typecheck
npm run test:tray
npm run test:adapters
npm run test:structure
```

```
typecheck: EXIT 0
test:tray:      133 通过 / 0 失败（基线 98）
test:adapters:  559 项 / 0 失败（基线 533）
test:structure: 510 项 / 0 失败（基线 492）
```

### 2. 全套与构建

```bash
npm test
npm run build
```

```
npm test（26 个套件）: EXIT 0
npm run build: EXIT 0
```

### 3. 冒烟 + 真实轮换观测

```bash
npx electron . --smoke
```

```
EXIT 0（rendererRoot=1，无 preload 错误）
真实轮换实测：3s 时状态栏 `5H 6% W 2% M 1%` + opencode 图标；
8.5s 时 `¥414.60` + deepseek 图标 —— 标题 / 图标 / 等级同步切到同一位供应商。
```

## 每条新护栏「弄坏一次」的红集（实测）

| 变异 | 红集 |
|---|---|
| `bind-instance` 恢复旧全局 cookie 回退 | `N3e` |
| `reconcileRotationIndex` 恒返回 0 | 2 条轮换测试 |
| `renderTray` 标题改用全部快照 | 「标题只用选中项」 |
| `runAuth(LEGACY_AUTH_PARTITION)` | `O10` |
| 自愈丢掉分区 | `O16` |
| ipc 恢复内联实例数判据 | `O17` |
| `resolveReadPartition` 去掉回退 | `N3k` |

所有变异均已原样恢复；`git diff` 中测试文件只有新增，没有削弱既有断言。

## 核查代理独立复测（2026-12-16，trellis-check）

`trellis-check` 独立复跑全部套件并对 `git diff` 逐条对照 AC1–AC6，结论 **通过**。它新发现并修掉两处：

1. **判据重复实现**：`ipc.ts`（打开控制台）与 `qa/modes.ts`（诊断凭据）各自内联 `filter(protocol==='opencode-go').length <= 1`，与 `allowLegacyGlobalFor` 构成三份判据 → 改为共用单点函数。
2. **接线类测试盲区**：分区回退原来只有纯命名测试 → 增加 `N3k~N3k5`（electron stub 动态验证单实例回退 / 多实例绝不回退 / 实例有会话时优先）与 `O9–O18` 静态切片断言，并给 `test-tray` 补了定时器间隔、推进、刷新对账三条。

## 未完成 / 存疑

- **真机双账号手工验收未做**：需要两个真实 OpenCode Go 套餐分别授权并重启观察。已做的是 `--smoke` 下的真实轮换观测与全套自动化；发布前应补一次真机验收。
- **托盘状态机本体没有运行时单测**：`tray.ts` 依赖 electron，只能靠纯函数 + 切片静态守卫覆盖；定时器与图标 map 的实际行为靠 `--smoke` / 手工。
- **`opencode.db` 本机用量仍是全机共享**：PRD 明确 out of scope，多实例下只作本机对照，不冒充某个套餐的官方比例。
- **`opencode:auth` 只校验实例存在，不校验协议必须是 `opencode-go`**：误调只会写进无意义命名空间，不会串数据，低风险。
- **删除实例不清理磁盘上的授权分区**：Electron 侧残留，不影响隔离与正确性。
- **`--uitest` 未在本环境执行**：需要完整 Electron UI 流程；`--smoke` 已覆盖托盘链路加载与轮换。

## 后续

1. 用两个真实套餐做一次真机验收（分别授权、观察 6 秒轮换、重启保持）。
2. 若验收发现分区迁移问题，优先检查 `resolveReadPartition` 的单实例回退分支。
3. 下一个相关任务：托盘轮换若要做成可配置，另开任务，不在本次范围。
