# 详情按窗口档位显示服务端+本机双口径用量与模型明细

## Goal

用量窗口每行显示服务端与本机两组**周期内**用量；每个窗口的「显示详情」按该档位（5 小时 / 本周 / 本月）给出模型明细，**服务端与本机双列并列，模型集合与服务端数值以服务端为准**；删除底部独立「模型明细」板块；无模型显示空表、抓取失败显示「—」。

## Background（实测确认，非推测）

用户给出官方文档 `/zh/docs/console/api/usage-export/`。经 grilling + live 实测：

- `GET /console/api/v2/usage/export?range=90d` —— **现有 session cookie 直接 200**，CSV 按 `day(UTC) × user × provider × model` 聚合，带 `requests / tokens / cost_usd`，一次拿全量（~几百 KB），无需分页、无需 API Key。这是服务端模型明细的数据源。
- `/console/api/request-logs?since&until&category=inference&limit=100` —— 每条含 `startedAt/model/cost`，limit 上限 100、订阅周期 ~4 万条需 ~400 页/几分钟，**仅用于 5 小时窗口**（量小，1–2 页）。
- `go/status.access.{startsAt,endsAt}` 给订阅周期边界（权威）。
- 本机 opencode.db **本周期 0 行**（最后写入 10-19），本机对照列多为 0——这是真实值，不是缺失。

## Requirements

- R1：**用量窗口每行**显示服务端用量 + 本机用量两组数值，均按该窗口周期范围（本月 = 订阅周期）。
- R2：**显示详情按档位取服务端模型**：
  - 本周 / 本月：`usage-export?range=90d` CSV 按 `day ∈ [周期起点日, 今天]`（含起点日整天）过滤，按 model 聚合。
  - 5 小时：`request-logs?since=<5h.start>&until=now&category=inference` 按 model 聚合（实时拉，1–2 页）。
- R3：**双列并列**：模型行同时显示服务端用量/请求 与 本机用量/请求；**模型集合以服务端为准**（服务端返回的模型决定行），同一模型两边都有时服务端数值为准、本机作对照；本机没有该模型 → 本机列显示 **0**（用户明确）。
- R4：**空 vs 失败区分**：抓取失败（网络/401/非 200）→ 服务端列「—」并标降级；成功但无用量 → 空表「（暂无模型数据）」。不把「拿不到」混成「没有」。
- R5：**删除**页面底部独立「模型明细」section。
- R6：采集跟随现有 60s 调度（`usage-export` 一次 CSV + 5h request-logs 都很轻，远低于 300 次/分限流）。
- R7：数据来路如实标注：服务端列标「服务端 · 订阅周期（usage-export）」/「服务端 · 近 5 小时（request-logs）」，本机列标「本机 · 同窗口周期」；5 小时 request-logs 按精确 `since` 无边界日误差；周/月 CSV 按 UTC 日含起点日整天（误差 ≤ 1 天、偏保守不漏算）。

## Out of Scope

- 历届套餐周期对比（用户此前决定暂不做）。
- 服务端 `usage/models` 按订阅周期取明细（API 不支持）。
- 周期跨度 > 90 天需历史存档（usage-export 单次上限 90d）。
- 本地 opencode.db 数据同步（本机本周期无数据是用户用量在别处的真实情况）。

## Acceptance Criteria

- AC1：用量窗口每行可见服务端与本机两组周期内用量。
- AC2：5 小时窗口展开表来自 request-logs（精确 5h）；本周/本月来自 usage-export（订阅周期 UTC 日粒度，含起点日）。
- AC3：模型集合 = 服务端返回的模型；同一模型双列（服务端为准 + 本机对照）；本机无 → 0；服务端抓取失败 → 「—」；无用量 → 空表。
- AC4：页面底部不再有独立「模型明细」section。
- AC5：`npm run typecheck` / `npm test` / `test:structure` / `build` 全绿；新增断言覆盖「CSV 解析」「双列渲染」「空表不隐藏」「失败标—」「底部删除」，逐条弄坏验证。
