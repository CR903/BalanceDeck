# Design · 多套餐隔离 + 状态栏轮换

## 1. 边界与原则

两件事共用同一个前提：**展示层永远只拿一个供应商的那一份数据**。

- 隔离发生在**凭据读取边界**（`CollectContext` / `bind-instance`），不靠适配器内部互相猜。
- 轮换发生在**主进程托盘状态机**，不靠渲染层反复切换「谁算主供应商」。
- 单实例兼容是默认路径；多实例才收紧。判据只看「同协议实例数」，不看启用状态（启用/禁用切换不应突然改变凭据归属）。

## 2. R1 · 实例级凭据隔离

### 2.1 接缝：`CollectContext.credentialScope`

`src/main/adapters/types.ts` 增加**可选**字段（纯增量，老调用方零改动）：

```ts
export interface CredentialScope {
  /** 当前适配器绑定的供应商实例 id（形如 inst:…；迁移后的旧实例可能是预设 id） */
  instanceId: string
  /** 是否允许回退到旧版全局凭据；同协议只有 1 个实例时为 true */
  allowLegacyGlobal: boolean
}

export interface CollectContext {
  // …现有字段不变
  credentialScope?: CredentialScope
}
```

`bind-instance` 是唯一填写者；适配器只读。

### 2.2 绑定层：把「全局键」重定向到实例命名空间

`src/main/adapters/bind-instance.ts` 的 `getKey` / `getExtra` / `setKey` 增加以下映射（其余键原样透传）：

| 基座请求 | 实例私有位置 | 允许旧全局回退时 |
|---|---|---|
| `getKey('opencodeCookie')` | `getKey('<instId>:opencodeCookie')` | 私有值缺失 → 读旧 `opencodeCookie` |
| `setKey('opencodeCookie', v)` | `setKey('<instId>:opencodeCookie', v)` | 永不写旧全局键 |
| `getExtra('opencodeWorkspaceId')` | `getExtra('provider:<instId>:opencodeWorkspaceId')` | 私有值缺失 → 读旧 `opencodeWorkspaceId` |
| `getExtra('opencodeActive')` | `getExtra('provider:<instId>:opencodeActive')` | 私有值缺失 → 读旧 `opencodeActive` |
| `getKey('opencodeKeys')` | 实例 key 包成 `[own]` | 私有 key 缺失 → 读旧 `opencodeKeys` |
| `getKey(<baseId>)` | `getKey(instId)`（现状） | 不适用 |

`allowLegacyGlobal=false` 时，上表「旧全局回退」一律返回 `null`，且 `opencodeKeys` 绝不落到全局数组。

### 2.3 判定 `allowLegacyGlobal`

`src/main/adapters/index.ts` 的 `buildAdapters(instances)`：

```ts
const sameProtocol = instances.filter((x) => x.protocol === inst.protocol).length
bindInstance(base, inst, { allowLegacyGlobal: sameProtocol <= 1 })
```

`src/main/providers.ts` 的 `listProviders()` 用同一判据传给 `instanceInfo(inst, opts)`，保证设置页看到的 `cookieHint` 与采集层一致。`instanceInfo` 的 `opts` 可选，既有单参调用不变。

### 2.4 授权分区

新增纯模块 `src/main/opencode-partition.ts`（不 import electron，可单测）：

```ts
export const LEGACY_AUTH_PARTITION = 'persist:opencode-auth'
export function authPartitionFor(instanceId?: string): string {
  if (!instanceId) return LEGACY_AUTH_PARTITION
  return `${LEGACY_AUTH_PARTITION}:${instanceId.replace(/[^A-Za-z0-9_-]/g, '_')}`
}
```

- `opencode-auth.ts` 的 `readPartitionCookie(partition?)`、`readLiveCookie(workspaceId, partition?)`、`startOpencodeAuth(instanceId?)`、`runAuth(partition)` 全部接受分区。
- 适配器优先读实例分区；仅当 `allowLegacyGlobal` 且实例分区没有 `auth` cookie 时回退旧分区。
- 多实例下旧分区**不参与**任何实例，用户需分别点「一键授权」。

### 2.5 OpenCode 适配器

`src/main/adapters/opencode.ts`：

1. `resolveKeys`：`auth.json` / `opencode.db credential` 只在 `allowLegacyGlobal !== false` 时追加。多实例只用自己的实例 key。
2. `resolveCookie`：
   - workspace 来自 `ctx.getExtra('opencodeWorkspaceId')`（已被绑定层重定向）；
   - `process.env.OPENCODE_GO_WORKSPACE_ID` / `$DSH_HOME/ocgo-usage.json` 只在允许旧全局回退时使用；
   - 实时分区 cookie 走 2.4 的分区规则；
   - 保存的 cookie 来自 `ctx.getKey('opencodeCookie')`（已被重定向），`OPENCODE_GO_COOKIE` / dsh 只在允许回退时使用。
3. 自愈：`readLiveCookie(workspaceId, partition)` 成功后 `ctx.setKey('opencodeCookie', live)`（绑定层会写进实例命名空间）。
4. `resolveActiveIndex` 读到的 `opencodeActive` 已按实例隔离；多实例缺省即 0。

### 2.6 IPC / 渲染层

- `providers:update`：对 `patch.cookie` 写 `setKey('<id>:opencodeCookie', …)`；对 `patch.workspaceId` 写 `setExtra('provider:<id>:opencodeWorkspaceId', …)`。写前确认 id 是已存在实例（`listInstances`）。
- `opencode:auth`：入参加实例 id；成功后只写该实例的 cookie / workspace，并返回 workspace id。
- `opencode:open-console`：入参加实例 id；读该实例的 workspace，缺省再按旧全局回退（仅单实例）。
- `preload/index.ts` 签名同步；`SettingsView.tsx` 的 `runAuth` / `onOpenConsole` 传 `p.id`。
- 高级设置说明补一句：同类套餐的多个实例需分别授权，凭据互不共享。

### 2.7 兼容与迁移

| 场景 | 行为 |
|---|---|
| 只有 1 个 OpenCode 实例 | 私有键/分区为空 → 全部回退旧全局值；升级无感 |
| 已有 2+ 个 OpenCode 实例、共用旧 cookie | 旧全局值不再注入任何实例；各自授权后恢复控制台精度。API key 路径仍可用 |
| 用户删除到只剩 1 个实例 | 旧全局值重新可作为回退；实例私有值优先 |
| 旧实例 id 是预设 id（迁移而来） | 命名空间用该 id，行为同上 |

## 3. R2 · 状态栏轮换

### 3.1 纯逻辑模块 `src/main/tray-rotate.ts`

不 import electron，供 `tray.ts` 与 `test-tray.mjs` 共用：

```ts
export const TRAY_ROTATE_MS = 6000

/** 轮换集合：有数据的供应商（ok 且窗口非空）；一个都没有则只留第一位 */
export function rotationIds(snapshots: ProviderSnapshot[]): string[]

/** 刷新/排序后对账：当前 id 仍在 → 保持；消失 → 回 0 */
export function reconcileRotationIndex(prevIds: string[], prevIndex: number, nextIds: string[]): number

/** 下一秒：length<=1 时恒为 0 */
export function advanceRotationIndex(index: number, length: number): number

/** 当前该展示谁：id / mark / level 必须来自同一个快照 */
export function traySelectionAt(
  snapshots: ProviderSnapshot[],
  ids: string[],
  index: number
): { id: string; mark?: string; level: Level }
```

`traySelectionAt` 内部只对选中的那一个快照调用 `trayLevel([s])`，保证标题、图标、等级同源。

### 3.2 `tray.ts` 状态机

新增状态：

```ts
let lastSnapshots: ProviderSnapshot[] = []
let lastOffline = false
let rotateIds: string[] = []
let rotateIndex = 0
const iconData = new Map<string, { png1x: string; png2x: string }>()
```

- `updateTray(snapshots, meta)`：保存快照 → `nextIds = rotationIds(snapshots)` → `rotateIndex = reconcileRotationIndex(rotateIds, rotateIndex, nextIds)` → `rotateIds = nextIds` → `renderTray()`。
- `createTray()` 启动 `setInterval(…, 6000)`：`rotateIds.length > 1` 时 `rotateIndex = advanceRotationIndex(...)` → `renderTray()`。
- `renderTray()`：
  1. `sel = traySelectionAt(lastSnapshots, rotateIds, rotateIndex)`
  2. `current = lastSnapshots.find(s => s.id === sel.id)`
  3. `lastTitle = trayTitle(current ? [current] : [], lastOffline)`；macOS 才 `setTitle`（`lastTitle` 三平台都记，debug 观测不再依赖平台）。
  4. `currentLevel = sel.level`；`currentBadge = badgeOf(sel.level)`；`applyTrayIcon(sel.mark ?? '')`。
  5. tooltip 仍按全部快照逐行拼（轮换只影响标题与图标）。
- `setTrayIcon(mark, png1x, png2x)`：写入 `iconData`；只有 `mark === 当前轮换 mark` 时才重画。图标还没送到时**保留旧图标**，绝不置空。
- `applyTrayIcon(mark)`：`iconData.get(mark)` 存在才画，去重键仍是 `trayIconKey(mark, currentBadge)`。

### 3.3 渲染层图标供给

`App.tsx` 的 effect 从「只渲染主供应商」改成「渲染全部不同的 mark」：

```ts
const marks = [...new Set(state.snapshots.map((s) => s.mark).filter(Boolean))].sort()
// effect 依赖 marks.join('|')；逐个 renderTrayIcon 后 window.api.setTrayIcon(mark, …)
```

主进程持有多份图标，轮换时按 mark 取。渲染层不需要知道当前轮换到谁。

### 3.4 刷新与排序

- `resort(ids)` 调用 `updateTray` 时按新顺序对账；当前 id 仍在 → 索引跟随它，不跳回 0。
- 采集刷新若供应商集合不变 → 索引完全不动；新增/删除供应商 → 按 3.1 对账。

## 4. 关键取舍

| 取舍 | 选择 | 理由 |
|---|---|---|
| 多实例旧 cookie 怎么分 | 不分，全部忽略 | 任何分配都可能把 A 的会话交给 B；重新授权是唯一诚实的恢复路径 |
| 分区粒度 | 每实例一个 `persist:opencode-auth:<id>` | 服务端每次响应轮换 session，共享分区必然互相覆盖 |
| 轮换集合 | 只轮有数据的 | 避免状态栏出现空串 / 错误占位；与「主供应商」的 fallback 一致 |
| 图标供给 | 渲染层一次性送全部 mark | 主进程无法自己栅格化 SVG；轮换时不能再等一次 IPC |
| 轮换状态放哪 | 主进程 | 标题、图标、等级、tooltip 都在主进程落盘，只有一处能保证同源 |

## 5. 回滚

- 代码层可按文件回滚：`bind-instance` / `opencode` / `opencode-auth` / `tray` 四组互不依赖。
- 数据层没有迁移写入：旧全局键**不被删除**，新实例键并存。回滚到旧版本时旧配置仍然有效。
- 多实例用户在新版本里重新授权后，回滚只会丢掉新授权（旧全局 cookie 可能已失效），不影响实例注册表。

## 6. 验证

- `npm run test:adapters`：绑定层命名空间、旧全局回退开关、`setKey` 重定向。
- `npm run test:tray`：轮换集合、对账、步进、`traySelectionAt` 同源。
- `npm run test:structure`：IPC/preload 静态契约。
- `npm run typecheck`、`npm run build`。
- 手工：两个 OpenCode 实例分别填不同 key / 分别授权，观察卡片 5H 与状态栏 6 秒轮换。
