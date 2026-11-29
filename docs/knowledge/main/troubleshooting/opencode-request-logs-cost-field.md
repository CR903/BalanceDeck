# opencode request-logs 的成本字段是 cost（USD）而非 costMicroCents：字段名必须 live 核实，测试夹具照抄错误字段名会让守卫一起瞎

> 分类：troubleshooting · 端：main · 首次记录：2026-11-29（来源：docs/daily/2026-11/2026-11-29_detail-window-dual-source.md）

## 症状 / 触发条件

- 5 小时窗口的「服务端模型明细」金额列恒为 `$0.00`，但同一时段的用量窗口行和服务端 meter 都有非零金额。
- 抓取层数 `rollingLogs=407` 条正常，纯函数测试 `test-usage-export.mjs` 全绿——表面看数据链路完全健康。

## 根因

- `parseRequestLogs` 读 `m.costMicroCents / 1e8`，但 `/console/api/request-logs` 的真实响应**没有这个字段**：
  2026-11-29 live 实测首条为 `{ startedAt, model, cost: 0, providerCost: null, … }`，成本字段叫 `cost`（USD 浮点）。
- 误判来源：同一批代码里的 `usage-export` CSV **确实**有 `cost_micro_cents` 列（与 `cost_usd` 并存）。
  照搬相邻数据源的字段名到 request-logs，代码能编译、测试也能过——因为测试夹具把同一个错误字段名
  又写了一遍（`{ costMicroCents: '50000000' }` → 期望 `0.8`）。这正是「loadTs 加载真源码」也挡不住的
  失败模式：它证明代码与夹具一致，不证明夹具与世界一致（见 quality-guidelines「loading real source
  cannot catch a wrong fact」）。
- 当前工作区是免费档、所有 `cost` 都是 0，所以错误字段名**暂时被掩盖**；一旦有付费请求就会静默显示 $0。

## 正确做法

```ts
// src/main/adapters/usage-export.ts
// live 实测 2026-11-29：字段是 `cost`（USD 浮点），不是 costMicroCents。
cost: num(String(m.cost ?? '')),

// CSV 的 micro_cents→USD 换算仍用同源常量，勿写死 1e8：
const costUsd = costUsdI >= 0 && c[costUsdI] ? num(c[costUsdI]) : num(c[costMicroI]) / USAGE_UNIT_SCALE
```

```bash
# 取证：用真实 cookie 打一发，直接看字段名（别靠记忆/别靠相邻数据源推断）
npx electron scripts/probe-request-logs.js          # 首条字段清单
node scripts/test-usage-export.mjs                  # C6 锁「costMicroCents 不得充当 cost」
npm run details:test                                # rollingLogs 桶数 + exportRows 桶数
```

测试侧要加**负向字段守卫**，而不是只测正确路径：
```js
eq(parseRequestLogs({ items: [{ startedAt: 1, model: 'x', costMicroCents: '50000000' }] })[0].cost, 0,
  'C6 costMicroCents 不是 request-logs 字段（live 实测），不得充当 cost')
```

## 判据（怎么确认已解决）

- [ ] live 响应里成本字段确实叫 `cost`（`npx electron scripts/probe-request-logs.js` 打印首条 keys）。
- [ ] 把 `cost: num(String(m.cost ?? ''))` 改回读 `costMicroCents` → C4 与 C6 同时变红（已实测 red=2）。
- [ ] CSV 的 microcents 换算引用 `USAGE_UNIT_SCALE`，`grep '1e8' src/main/adapters/usage-export.ts` 为空。
- [ ] 免费档（cost 全 0）之外的付费请求在 5 小时明细里显示真实金额，而非 `$0.00`。

## 关联

- 任务日志：`docs/daily/2026-11/2026-11-29_detail-window-dual-source.md`
- 规格：`.trellis/spec/frontend/quality-guidelines.md`「Pattern: loading the real source cannot catch a wrong fact」
- 同型文档：`docs/knowledge/main/troubleshooting/opencode-usage-cycle-scope.md`（口径问题也要先 live 实测）
