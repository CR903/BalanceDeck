# Implement：订阅周期口径统一

## Checklist（按序；先完成一端再切换，物理验证）

- [ ] I1 纯函数 + 单测（先红后绿）
  - 新增 `modelRowsInPeriod(stats, sinceMs, nowMs, topN)`（放 `opencode-local.ts` 或 `opencode.ts` 可测处），按 `[sinceMs, nowMs)` 过滤 `pts` 后按 model 聚合。
  - `localSeriesNodes` 增加可选 `bound`（`startAt/resetAt`），有起点时替代 `LOCAL_SPAN_MS`。
  - 新测 / 改测：`scripts/test-series-view.mjs` 加「按周期裁切」「缺边界保持旧行为」；新增 `test-model-period.mjs`（若纯函数落在新文件）。
- [ ] I2 删除服务端 models 抓取链路（后端）
  - `opencode-details.ts` 删 `models` 抓取、`parseModelsResponse`、`modelsByWindowOf`、`modelsRequestOf`；`opencode-console-api.ts` 删对应常量。
  - `scripts/test-ssr-parser.mjs` 删 H / J / L / N 段；同步 `package.json` 若有专用脚本。
  - 门：`grep -rn "usage/models\|modelsRequestOf\|parseModelsResponse" src scripts` 零命中（注释除外）。
- [ ] I3 `opencode.ts` 产出口径（后端）
  - `modelsByWindow` 改为 `modelRowsInPeriod(local, startAt, now)`（按每个窗口的 `startAt`）；`s.models` 同口径。
  - `localWindows` 的「本月」改用官方订阅周期边界（有 `startAt` 时），去掉 `note: '滚动 30 天'`；无边界时保留本机 30 天兜底但标注。
  - 门：`grep -rn "滚动 30 天" src` 零命中（历史注释除外）。
- [ ] I4 趋势双口径（前端）
  - `TrendChart.tsx` 同时渲染服务端与本机两条数据，各自标来源；本月只含订阅周期内数据。
  - `seriesView.ts` 本机序列按窗口边界裁切。
  - `DetailView.tsx` 传窗口边界给趋势组件。
- [ ] I5 详情表 + 样式（前端）
  - 窗口展开表数据源切到本机周期聚合；表头标「本机」。
  - `skins.css` 增双口径样式、清理旧服务端表样式；`test-structure.mjs` 同步。
- [ ] I6 全链验证
  - `npm run typecheck`、`npm test`、`npm run test:structure`、`npm run build`、`npm run details:test`（真实抓取确认 series 仍可用、models 请求已从日志消失）。
  - 实拍详情页确认：本月展开表为本机周期明细、趋势双口径、无「滚动 30 天」。

## Validation

```bash
node scripts/test-series-view.mjs
node scripts/test-ssr-parser.mjs
npm run typecheck
npm test
npm run test:structure
npm run build
grep -rn "usage/models\|modelsRequestOf\|parseModelsResponse\|滚动 30 天" src scripts | grep -v '^Binary' || echo clean
```

## Rollback points

- I1 独立可回滚（新纯函数 + 新测试）。
- I2–I3 为后端口径切换，合并一次提交；回滚即 revert。
- I4–I5 为前端展示，合并一次提交；回滚即 revert。
- 全程无 schema 变更。
