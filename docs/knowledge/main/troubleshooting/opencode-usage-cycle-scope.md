# opencode 明细不能用 30 天冒充订阅周期；但也不能把服务端数据源整个删掉

> 分类：troubleshooting · 端：main · 首次记录：2026-11-29（来源：docs/daily/2026-11/2026-11-29_opencode-cycle-window-unify.md）

## 症状 / 触发条件

- 「本月」详情显示 $93.90 / 38885 次，但订阅周期才过 8 天、meter 只有 $24.06。
- 反查发现 `usage/models?range=30d` 是**滚动 30 天累计**，被标成「本月」。
- 第一次修复把整条服务端明细链路删掉、全压到本机 db 后，出现三个回归：
  冷启动时「显示详情」按钮消失、模型明细整块不见、趋势区连窗口切换 tab 都没了。

## 根因

- `since` 走服务端约 48h 短期数据路径，`since=<订阅起点>` 被静默钳制到近 2 天
  （live 实测：`since=<订阅起点>` ≡ `since=2天前`，$9.66 / 4926 次）。服务端**拿不到**
  按订阅周期的每模型聚合。
- 第一次修复的误判：把「服务端口径不对」等同于「服务端数据源没用」，于是整个删除。
  结果本机 db 在冷启动/未采集时为空，UI 又没有空态与兜底，数据直接消失。
- 趋势区同理：把顶层空态判断写成 `return null`，连 section 外壳与切换 tab 一起干掉；
  且 active 优先选 primary（本月），本月没数据时即使本周有数据也整块消失。

## 正确做法

```ts
// 1. 周期范围来自官方，固定为订阅周期
const start = Date.parse(w.startAt)   // access.startsAt，不是 now - 30d

// 2. 本机优先；没有本周期采样时用服务端兜底，并标注口径
const localRows = modelRowsInPeriod(local, start, nowMs)   // source='local'
const serverRows = consoleByWindow[w.name]                  // 滚动 30 天
const rows = localRows.length ? localRows : serverRows?.length ? toModels(serverRows) : []
// rows 为空时**不产出 key**，UI 显示 loading/空态，不整块隐藏

// 3. 趋势区：无数据也保留 section + tab，自动切到有数据的窗口
const active = picked ?? (primary 有数据 ? primary : 第一个有数据的窗口)
```

```bash
# 验证服务端兜底确实恢复
npm run details:test     # 应打印 models.weekly / models.monthly 的桶数
```

## 判据（怎么确认已解决）

- [ ] 冷启动（本机无采样）时详情仍显示模型行，标题写「服务端最近 30 天（非订阅周期）」。
- [ ] 本机采集到本周期数据后，同一张表自动切回「本机当前订阅周期」。
- [ ] 服务端与本机都没数据时，模型区块与趋势 tab 仍在，显示「同步中/等待采集」。
- [ ] `npm run details:test` 打印 `models` 与 `series` 两组 key（缺任一组即回归）。

## 关联

- 任务日志：`docs/daily/2026-11/2026-11-29_opencode-cycle-window-unify.md`
- 规格：`.trellis/spec/adapters/opencode-console.md` §3.3 / §9
- 同型纪律：口径不一致时标注而非隐藏；但「隐藏数据源」不等于「解决口径问题」
