# Design：订阅周期口径统一

## 边界

**改**：

- `src/main/adapters/opencode.ts` —— `modelsByWindow` 产出口径、`localWindows` 月窗口、周期边界传递。
- `src/main/opencode-details.ts` —— 删掉 `usage/models` 抓取链路，保留 `cost-by-day` 时序。
- `src/main/adapters/opencode-console-api.ts` —— 删掉随 models 失效的常量（`MODELS_RANGES` / `MODELS_RANGE_ROLLING` / `USAGE_MODELS_PATH` / `MODELS_PAGE_SIZE`）。
- `src/renderer/src/DetailView.tsx` —— 窗口展开表数据源改为本机周期聚合。
- `src/renderer/src/TrendChart.tsx` —— 服务端 / 本机双口径并列。
- `src/renderer/src/seriesView.ts` —— 本机序列按窗口边界裁切。
- `src/renderer/src/skins.css` —— 双口径样式，去掉旧服务端表样式。
- `scripts/test-ssr-parser.mjs` / `test-series-view.mjs` / `test-structure.mjs` —— 同步删 / 改断言。

**不改**：

- `parseGoStatus`（已给出月周期 `access.startsAt → access.endsAt`）、`usageStore` schema 与采样链、语音播报 / 通知阈值。

## 数据流

```
go/status → ProviderWindow{ startAt, resetAt }   // 本月 = 订阅周期，权威边界
  ├─ 每模型明细：modelRowsInPeriod(local.pts, startAt, now) → modelsByWindow[w.name]
  └─ 用量趋势：
       ├─ 服务端：seriesByWindow[w.name]（已裁到 [startAt, resetAt)）→ 累加 cost = 服务端周期内用量
       └─ 本机：pointsByWindow[w.name] 裁到 [startAt, now) → 末值 used = 本机周期内用量
```

## 关键契约（纯函数，可单测）

- `modelRowsInPeriod(stats: LocalStats, sinceMs: number, nowMs: number, topN = 6): ProviderModelRow[]`
  —— 仅保留 `t ∈ [sinceMs, nowMs)` 的点按 model 聚合，`source: 'local'`；空输入返回 `[]`，不补 0。
- `localSeriesNodes(points, windowName, now, bound?)` —— 新增可选 `bound: { startAt?, resetAt? }`；有 `startAt` 时以它为下界、不再用 `LOCAL_SPAN_MS['本月'] = 30d`。缺边界时保持旧行为（本机兜底供应商无官方窗口）。
- `TrendPanel` 两个口径各自带来源标签；服务端来自 `seriesByWindow`，本机来自 `pointsByWindow`，**都按窗口周期**。
- `ProviderWindow.startAt / resetAt` 是权威边界；没有时保持旧行为并如实标注，不伪造。

## 兼容与诚实口径

- `modelsByWindow` 的 key 语义改为「本机该窗口周期内聚合」，与旧「服务端确认无用量」语义不同 → UI 表头标「本机」，不再复用「官方」标签。
- 服务端 `cost-by-day` 裁到周期（实测 $39.49）与 meter 计费口径（实测 $24.06）**本就不同**（原始成本 vs 计费后金额）：趋势标「服务端·原始成本」，用量条标「计费口径」，不强求对齐，也不互相覆盖。
- 删除 models 抓取后 `test:ssr` 的 H / J / L / N 段同步删除；`parseModelsResponse` / `modelsByWindowOf` / `modelsRequestOf` / `mergeConsoleModels` 一并移除，不留死代码。
- 快照 `ProviderSnapshot` 形状不变；无 schema 变更。

## 权衡

- 服务端拿不到按周期的每模型明细（实测 `since` 钳制），只能用本机 db 代替；本机只是本机份额，因此**必须**标注「本机」，避免用户拿它和 meter 的全客户端口径直接相等。
- 双口径并列会增加趋势区高度，但这是用户明确要求的「好核对」，不做隐式合并。
- 历历届对比本次不做：服务端 `cost-by-day` 上限 30d、本机历史保留 30d，数据源不足以覆盖 3 个完整周期；不拿残缺数据伪装成完整周期。

## 回滚

revert 任务提交即可；无 schema 变更，历史文件不动。风险点：删 models 纯函数后残留 import 会让 typecheck 红 —— 先删引用再删函数，以 typecheck 为门。
