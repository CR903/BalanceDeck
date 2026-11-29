# Design：详情双口径用量与模型明细（基于 usage-export）

## Research 结论（2026-11-29 live 实测，决定设计）

用户指出两个官方文档：`/zh/docs/api`（本地实例 API，无关）与 `/zh/docs/console/api/usage-export/`（关键）。实测：

| 端点 | 结果 | 用途 |
|---|---|---|
| `/console/api/v2/usage/export?range=30d\|90d` | **200 CSV，现有 session cookie 直接可用**（无需 API Key） | ✅ 本方案数据源 |
| `/console/api/request-logs?since&until&category=inference&limit=100` | 200，每条含 `startedAt/model/cost`，但 limit 上限 100、订阅周期 ~4 万条需 ~400 页/几分钟 | ❌ 太慢，弃用 |
| `usage/models?range=24h\|7d\|30d` | 聚合值，`since` 钳制 48h | ❌ 拿不到订阅周期 |

CSV 列：`day(UTC) × user × provider × model × requests × tokens × cost_usd`，恰好是
「近 30/90 天、带模型维度、按天聚合」的明细 log——**用户的三步方案完全成立**：
1. 从 `go/status` 拿订阅周期 `[startAt, endsAt)`；
2. `usage-export?range=90d` 一次拿全量 CSV，按 `day` 裁到订阅周期，再按窗口档位聚合出服务端模型用量；
3. 按模型名 + 同窗口周期去本机 `opencode.db` 取该模型用量（本机没有则 0）。

## 边界

**改**：`src/main/opencode-details.ts`（新增 export 抓取+解析）、`src/main/adapters/opencode.ts`（快照产出）、
`src/renderer/src/DetailView.tsx`（用量行双值、显示详情双列、删底部 section）、
`src/shared/types.ts`、`skins.css`、测试。

**不改**：`seriesView.ts`/`TrendChart.tsx` 趋势区、`usageStore.ts` schema。

## 数据流

```
go/status.access.{startsAt,endsAt}  →  订阅周期边界（权威）
usage-export?range=90d (session cookie) → CSV
  裁 day∈[startAt,endsAt) → 按 model 聚合 → 每窗口服务端模型行（source='console'）
  再按窗口档位过滤 day（5h:今天小时? / 本周 / 本月=周期）→ 各窗口集合
本机 opencode.db → modelRowsInPeriod(local, 窗口边界) → 每窗口本机模型行（0=无）
```

⚠️ 档位边界：CSV 只有 **UTC 日粒度**（`day` 为 `YYYY-MM-DD`），无法精确到 5 小时。
所以「5 小时窗口」的服务端模型明细**不能用 CSV**（日粒度不够）——两个选择（见权衡）。

## 关键契约（纯函数，可单测）

- `parseUsageExportCsv(csv: string): ExportRow[]` —— 解析表头+行，`day/user/provider/model/requests/tokens/costUsd`，
  跳过坏行；`cost_usd` 为字符串转数。
- `aggregateExportByWindow(rows, periodStart, periodEnd, window): DualModelRow[]`
  —— 按窗口范围过滤 day，按 model 聚合服务端 `cost/requests/tokens`；返回模型集合（服务端为准）。
- `mergeDualModels(serverRows, localRows): ProviderModelRow[]` —— 集合以服务端为准；每行服务端值 +
  本机对照值（本机没有 = 0，用户明确）；服务端 key 缺失 → 服务端列「—」、本机列照常。
- `WindowRow` 用量行：`服务端 $X` + `本机 $Y`（本机来自本机窗口周期求和）。
- `WindowModels`：表头「模型 / 服务端用量 / 本机用量 / 请求 / %」，空数组显示「（暂无模型数据）」。

## 兼容与诚实口径

- 服务端列标「服务端 · 订阅周期（usage-export）」，本机列标「本机 · 同窗口周期」。
- CSV 的 `day` 是 UTC 日，周期边界 `startAt` 是带时刻的 ISO——用 `day` 的 UTC 日期与 `startAt` 的
  UTC 日期比较（日粒度），区间端点日按包含处理，与控制台「本月」的呈现一致。
- 本机 0 是用户明确要的「没有数据则显示 0」（此处 0 是真实「本机无该模型用量」，不是缺失冒充）。

## 权衡

- **5 小时窗口**：CSV 只有日粒度，给不了 5 小时模型明细。两个选项（待用户定）：
  A) 5 小时窗口的模型表退化为「今日（UTC 日）按模型的服务端用量」，标「今日」；
  B) 5 小时窗口不显示模型表（只周/月显示）。
- 低频拉取：`usage-export` 一次请求拿全量（~几百 KB CSV），可放入常规采集（60s）或降频（如 5 分钟）。
- 90d range 覆盖订阅周期；未来周期跨度 >90 天需按历史存档（Out of Scope）。

## 回滚

revert 本任务提交；无 schema 变更，`usageStore` 历史文件不动。
