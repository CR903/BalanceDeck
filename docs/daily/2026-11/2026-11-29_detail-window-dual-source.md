# 详情按窗口档位显示服务端+本机双口径用量与模型明细：usage-export CSV 一次拿全量

任务：`.trellis/tasks/11-29-detail-window-dual-source`（独立任务；_release 0.1.3 之后的修正_，grilling 对齐后实现）。

## 起因

用户反馈三个连串问题：①详情模型表还是近 30 天不是订阅周期 ②刚启动没趋势数据时连 tab 都没了 ③模型用量整块消失。
进一步明确需求：**模型集合以服务端订阅周期内为准、按模型+周期取本机对照（无则 0）；用量窗口双口径；
5 小时用精确 log；删底部模型板块；无数据空表、失败显示「—」**。用户给出两个官方文档，要求先研究再动手。

## 起因（grilling 实测发现，决定方案）

| # | 证据 | 观测值 |
|---|---|---|
| E1 | `npx electron scripts/probe-activity-logs.js` 抓 `/console/<wid>/activity/logs` 页面 | 页面有「每推理请求」明细（Time/Model/Cost），调 `/console/api/request-logs?since&until&category=inference&limit=100` |
| E2 | `probe-request-logs-count.js` 分页统计 | 订阅周期 ~4 万条 / ~400 页 / 几分钟 → 全量分页不现实 |
| E3 | 官方文档 `/zh/docs/console/api/usage-export/` + `probe-usage-export.js` | **`/console/api/v2/usage/export?range=90d` 用现有 session cookie 直接 200 CSV**（无需 API Key），251 行/day×user×model×cost，一次拿全量 |
| E4 | request-logs limit 实测 | 上限 100（500+ 截断）；5h 窗口实测 407 条/4 页/15s，可接受 |
| E5 | 本机 db 实测 | 本周期（>11-21）0 行（最后写入 10-19），本机对照列多为 0 是真实值 |

结论：用户三步方案成立——(1) go/status 拿订阅周期；(2) usage-export CSV 按 day 裁周期、按窗口聚合服务端模型；(3) 按模型+同窗口周期取本机对照。

## 改了什么

| 文件 | 改动 |
|---|---|
| `src/main/adapters/usage-export.ts`（新） | 纯函数：`parseUsageExportCsv` / `parseRequestLogs` / `aggregateExportByWindow`（含起点日整天）/ `aggregateLogsByWindow`（精确 ms）/ `mergeDualModels`（服务端集合为准、本机对照无则 0） |
| `src/main/opencode-details.ts` | `scrape` 增抓取 ③ `usage-export?range=90d`（CSV）与 ④ `request-logs` 5h（分页上限 20 页）；`ConsoleDetails` 增 `exportRows/rollingLogs`（undefined=失败、[]=空）；`fetchText` CSV 抓取 |
| `src/main/adapters/opencode.ts` | 每窗口服务端模型行（周/月←export、5h←logs）+ 本机对照 + 本机周期内总额 `localUsedByWindow` + 质量标记 `modelsQualityByWindow`；删旧 `consoleRowsToModels`/`kindOfWindowName` |
| `src/shared/types.ts` | `ProviderModelRow` 加 `localCost/localRequests`；`ProviderSnapshot` 加 `localUsedByWindow`/`modelsQualityByWindow` |
| `src/renderer/src/DetailView.tsx` | 用量窗口行显示「服务端 $X + 本机 $Y」；模型表双列（服务端/本机/请求），空表「（暂无模型数据）」、失败「获取失败（—）」；删底部独立模型板块；清理 `tokenProvenanceLabel`/`hasModels` |
| `skins.css` | `.wmodels-head.dual`/`.wmodels-row.dual` 四列、`.wmodels-srv/.local/.empty`，只用既有令牌 |
| 测试 | `test-usage-export.mjs`（21 条）+ test-structure M15–M23 + package.json 接线 |

## 设计取舍

### ① 数据源用 usage-export 而非分页 request-logs
request-logs 能按毫秒精确裁周期但订阅周期 ~400 页/几分钟；usage-export 一次 CSV 拿全量（90d 覆盖周期）且现有 cookie 可用。5h 窗口因 CSV 只有 UTC 日粒度，单独用 request-logs 实时拉（量小）。这是被实测逼出来的分层。

### ② 模型集合以服务端为准、本机作对照（不是合并、不是二选一）
同一模型双列：服务端值（全部客户端）+ 本机值（当前设备份额）；本机没有该模型显示 0（用户明确）。服务端返回哪些模型就显示哪些行，本机独有的不补入（用户：「不会出现本地有而服务端没有的情况」）。

### ③ 空 vs 失败严格区分（ADR-0002）
抓取失败（undefined）→ 服务端列「—」+ 降级说明；成功但无用量（[]）→ 空表占位。**不把「拿不到」混成「没有」**，也不隐藏整块（避免「按钮消失=功能坏了」的回归）。

### ④ 边界日含起点日整天
订阅周期起点 11-21T01:25Z，CSV 的 `2026-11-21` 行是 UTC 全天。用户裁定含起点日整天（偏保守不漏算，误差 ≤ 1 天）。

## 取证（命令 + 原始输出）

```bash
node scripts/test-usage-export.mjs        # 22/0（含 C6 字段守卫；弄坏验证红）
npm run typecheck                          # 0 error
npm test                                   # EXIT=0
npm run test:structure                     # 492/0（M19/M24/M25 弄坏即红，已验证）
npm run build                              # ✓
npm run details:test                       # exportRows=251 / rollingLogs=407
```

`test-dock-hide` 在 `npm test` 中偶发 3 条 flake（定时状态机），单独跑 155/0、全链复跑 0 失败——既有问题，与本任务无关。

## 核查代理独立复测（2026-11-29，trellis-check）

代理实测 14 个改动文件，发现并修 8 项（全链复验绿），两项是真问题：

| 级别 | 发现 | 修复 |
|---|---|---|
| P1 | `parseRequestLogs` 误读 `costMicroCents`，但 **live 响应字段是 `cost`（USD 浮点）**——我最初测试夹具照抄了错误字段名，全绿但 5h 服务端成本恒 $0（免费档掩盖） | 改读 `m.cost`；加 C6 负向字段守卫（只给 costMicroCents 必须得 0）；弄坏 C4+C6 同红。沉淀知识 `opencode-request-logs-cost-field` |
| P1 | `wmodels-scope` 写死「订阅周期(usage-export)」，但 5h 表来自 request-logs，违反来路如实标注 | 加 `scope` prop 按窗切换；M24 守卫 |
| P2 | `1e8` 硬编码与 `USAGE_UNIT_SCALE` 重复、未用 `COL`；`localRequests` 算了没渲染；死 CSS 类 12 个；注释陈旧 | 统一同源常量、删 COL、补「请求(本机)」列（M25）、清死 CSS、修注释 |

**教训**：字段名必须 live 核实，测试夹具照抄错误字段名会让守卫一起瞎。未修（非正确性）：旧 `usage/models` 链路保留供诊断。

## 未完成 / 存疑

- `--uitest` 未在真实桌面跑（本环境 EGL 无显示会话）：双口径 DOM 断言（M19–M25 静态）改好但未实跑。
- 周期跨度 >90 天需历史存档（usage-export 单次上限 90d）——Out of Scope。
- 5h request-logs 抓取 ~15s（407 条/4 页），跟随 60s 采集周期可接受但偏慢；若将来量大需更低频。
- 本机对照列多为 0 是本机 db 本周期无数据的真实反映（用户用量在别处），不是 bug。

## 后续

- 真实桌面跑 `npm run uitest` 确认双口径 DOM 与窗口切换。
- 若服务端新增「按订阅周期起止」的明细端点，可将 5h 也统一到该端点（目前 request-logs 是精确来源）。
