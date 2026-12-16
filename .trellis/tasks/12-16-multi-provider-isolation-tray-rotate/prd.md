# 修复多套餐数据串用并让状态栏轮换显示

## Goal

同一用户添加两个 OpenCode Go 套餐实例时，每个实例只展示**自己**的凭据、控制台会话与用量；macOS 状态栏每 **6 秒**在多个供应商之间轮换，标题、图标与等级始终来自**同一个**供应商。

用户价值：多套餐用户不再把 A 套餐的数字当成 B 套餐的；状态栏不再永远只显示第一位。

## Background（已确认事实）

- 供应商是实例：同一预设可重复添加，各自应有独立凭据（`CONTEXT.md`「供应商实例」、`src/main/providers.ts:10-24`）。
- 实例绑定目前只重定向了**基座 id** 与 `opencodeKeys` 两个键（`src/main/adapters/bind-instance.ts:38-57`）；`opencodeCookie`、`opencodeWorkspaceId`、`opencodeActive` 仍是全局键。
- OpenCode 适配器还会**无条件**追加本机 `auth.json` 与 `opencode.db` 的全局凭据（`src/main/adapters/opencode.ts:144-172`），并用同一个全局控制台 cookie / workspace 读窗口（`:220-242`）。
- 授权分区只有一个 `persist:opencode-auth`（`src/main/opencode-auth.ts:39`），两个实例共用同一浏览器会话。
- 设置页保存 cookie / workspace 时写的是全局键（`src/main/ipc.ts:159-167`、`:228-229`）。
- 状态栏标题永远取「卡片顺序第一位」的主供应商（`src/shared/tray-text.ts:84-114`），主进程没有轮换定时器；悬浮球已有 6 秒轮播（`src/renderer/src/PetBall.tsx:39-40`）。
- 托盘图标由渲染层只按主供应商栅格化并发送（`src/renderer/src/App.tsx:1037-1050`）。

## Requirements

### R1 · 套餐使用情况隔离

- R1.1 同一协议存在**多个实例**时，每个实例的 OpenCode 凭据、控制台 cookie、workspace id、授权分区与会话都按实例隔离；任何实例都不得回退到另一个实例的全局旧凭据。
- R1.2 全局旧凭据（`opencodeCookie` / `opencodeWorkspaceId` / `opencodeActive` / `auth.json` / `opencode.db` credential / 旧授权分区）只允许在**该协议只有一个实例**时作为兼容回退。
- R1.3 设置页对单个实例的「一键授权」「保存 Cookie / Workspace ID」「打开控制台」只作用于该实例。
- R1.4 单个实例的既有用户行为不变：升级后不需要重新授权，仍能用原来的全局 cookie / workspace / 分区。
- R1.5 第二个实例显示的数字必须来自它自己的凭据或它自己的控制台会话；不能用第一个实例的数据填充。

### R2 · 状态栏轮换

- R2.1 状态栏每 **6 秒**切换到下一位供应商；轮换顺序 = 卡片顺序（用户拖拽排序即优先级）。
- R2.2 只有一位供应商时不轮换、不闪烁；轮换集合为空时保持现状。
- R2.3 轮换只覆盖**有可展示数据**的供应商（`status === 'ok'` 且至少一个窗口）；若一个都没有，退回当前主供应商，保持「不显示假数据」。
- R2.4 每次切换时，状态栏标题、图标、状态点等级必须同时切换到同一位供应商，不允许出现「A 的图标 + B 的数字」。
- R2.5 采集刷新或拖拽排序后不把轮换打回第一位：当前供应商仍在列表里就保持，消失才重置。
- R2.6 tooltip 仍列出全部供应商的完整明细；轮换只影响标题与图标。
- R2.7 非 macOS 平台也参与图标轮换（Windows 没有标题，图标是唯一载体），行为不得比现状更差。

## Acceptance Criteria

- [ ] AC1 两个 OpenCode 实例分别配置不同 key 时，各自请求只带自己的 key；第二个实例不会出现第一个实例的 5H 比例。
- [ ] AC2 多实例时 `opencodeCookie` / `opencodeWorkspaceId` 的读取不会落到全局旧值；单实例时仍会回退。
- [ ] AC3 对实例 B 授权后，cookie / workspace 只写入 B 的命名空间，且使用 B 的授权分区；A 的会话不被覆盖。
- [ ] AC4 状态栏标题、图标、等级每 6 秒同步切换到下一位有数据的供应商；单供应商时保持不变。
- [ ] AC5 刷新快照后，若当前轮换的供应商仍存在，轮换索引不重置；若不存在，回到第一位。
- [ ] AC6 现有 `npm run typecheck` 与相关测试（`test:tray`、`test:adapters`、`test:structure`）通过，并新增覆盖 AC1–AC5 的断言。

## Out of Scope

- 不改 OpenCode 官方 API / 控制台的协议与端点。
- 不把本机 `opencode.db` 的用量拆成「每个套餐各多少」——它是全机共享记录，无法归属；多实例下只作为本机对照，不冒充某个套餐的官方比例。
- 不做状态栏轮换的手动选择、暂停或独立设置项（本次固定 6 秒）。
- 不改 Windows 托盘的交互模式。
- 不改悬浮球的既有 6 秒轮播。

## Decisions

- D1 轮换间隔 6 秒，与悬浮球一致（用户确认「按建议」）。
- D2 多实例时**严格隔离**：旧全局 cookie 不分配给任何一个实例，用户需分别授权；这是唯一不会把 A 的会话交给 B 的方案。
- D3 单实例保留旧全局回退，避免升级即失效。
- D4 轮换只选有数据的供应商，避免状态栏闪出空串 / 错误占位。

## Open Questions

（无 —— 阻塞项已清空。）
