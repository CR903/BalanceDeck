# Implement：详情双口径用量与模型明细

## Checklist（按序；每步物理验证后再切换）

- [ ] I1 后端：usage-export 抓取 + CSV 解析（先红后绿）
  - `opencode-details.ts` 新增 `fetchUsageExport(cookie, wid, range)`: session cookie 调 `/console/api/v2/usage/export?range=90d`，返回 CSV 文本。
  - 新增纯函数 `parseUsageExportCsv(csv)`（loadTs 真源码单测），列 `day/user/provider/model/requests/tokens/cost_usd`，跳过坏行。
  - `test-usage-export.mjs` 新测：表头解析、行解析、坏行跳过、空 CSV、cost_usd 字符串→数；弄坏一次变红。
- [ ] I2 后端：5h request-logs 抓取 + 聚合
  - `fetchRequestLogs(cookie, wid, since, until)`: 分页拉 5h 窗口（limit=100，通常 1–2 页），按 model 聚合。
  - 纯函数 `aggregateLogsByModel(rows)` 单测。
- [ ] I3 后端：窗口聚合与快照产出
  - 纯函数 `aggregateExportByWindow(rows, periodStart, window)`: 按 day（UTC，含起点日整天）过滤 + 按窗口档位聚合出服务端模型行。
  - `opencode.ts`：每窗口服务端模型行（本周/月来自 export、5h 来自 logs）+ 本机模型行（`modelRowsInPeriod`）+ 本机周期内总额。
  - `types.ts`：`ProviderSnapshot` 增 `modelsByWindow`（复用）、`localModelsByWindow`、`localUsedByWindow`、`modelsQualityByWindow`（失败标记）。
- [ ] I4 前端：`WindowRow` 用量行加本机一列
- [ ] I5 前端：`WindowModels` 改双列（服务端 / 本机）+ 空表「（暂无模型数据）」+ 失败「—」
- [ ] I6 前端：删除底部「模型明细」section
- [ ] I7 样式：`skins.css` 双列 + 空表样式（只用既有令牌）
- [ ] I8 全链验证：`typecheck` / `npm test` / `test:structure` / `build`；`--details-test` 确认 export/logs 抓取；结构断言覆盖双列/空表/失败/底部删除，逐条弄坏验证。

## Validation

```bash
npm run typecheck
npm test
npm run test:structure
npm run build
node scripts/test-usage-export.mjs
grep -n "模型明细 · 本机当前订阅周期" src/renderer/src/DetailView.tsx || echo "底部板块已删除"
```

## Rollback points

- I1–I3 后端与纯函数，合并一次提交；回滚即 revert。
- I4–I7 前端展示，合并一次提交；回滚即 revert。
- 全程无 schema 变更，历史文件不动。
