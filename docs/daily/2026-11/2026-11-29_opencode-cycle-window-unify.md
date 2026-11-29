# opencode 用量明细改按订阅周期：$100.35（滚动 30 天）→ $24.06（订阅周期，已过 8 天）

任务：`.trellis/tasks/11-29-opencode-cycle-window-unify`（独立任务；与当前 in_progress 的 `10-07-detail-predict-trim-heatmap` 不同源，后者是热力图改造）。

## 起因

用户反馈：opencode 供应商详情里「本月」才过几天却显示 $93.90 / 38885 次。原话要求「详情中只显示当前订阅周期的使用情况……按 30 天算月没有实际意义，都要按订阅周期来计算，好核对」；并明确「历届套餐对比暂不做」。

根因不是显示格式，而是**两套口径共用一个「本月」标签**：上方 meter 用订阅周期，展开的每模型明细用 `usage/models?range=30d`（滚动 30 天）。以下为 live 实测，非代码推断：

| # | 证据 | 观测值 |
|---|---|---|
| E1 | `npx electron scripts/probe-monthly-window.js`（授权分区实时 cookie） | `go/status` 周期 2026-11-21 → 12-21，已过 8 天，meter 已用 **$24.06 / $60** |
| E2 | 同上 | `usage/models?range=30d` 合计 **$100.35 / 57302 次**（15 行）—— 用户看到的异常来源 |
| E3 | 同上 | `since=<订阅起点>` 与 `since=2天前` 返回**完全相同**（$9.66 / 4926 次）→ 服务端 `since` 仍钳制到约 48h，拿不到按订阅周期的每模型聚合 |
| E4 | 同上 | `cost-by-day` 裁到订阅起点 = $39.49 / 17009 次；与 meter $24.06 不同（原始成本 vs 计费后金额），两者本就不等价 |
| E5 | 同上 | `cost-by-day?range=60d/90d/180d` 均 HTTP 400；`go/status` 只给当前周期，无历届数据 |

结论：服务端**无法**提供按订阅周期的每模型明细，只能改数据源；「3 个历届周期」数据源不足，用户已决定暂不做。

## 改了什么

| 文件 | 改动 |
|---|---|
| `src/main/adapters/local-period.ts`（新） | `modelRowsInPeriod(stats, sinceMs, nowMs, topN)`：本机 `pts` 按 `[since, now)` 左闭右开裁切后按 model 聚合，空结果 `[]`、脏值不污染。本机 db 有 model/cost/tokens/time，是唯一能按订阅周期取每模型明细的数据源 |
| `src/main/opencode-details.ts` / `src/main/adapters/opencode-console-api.ts` | 删除 `usage/models` 整条抓取链（`parseModelsResponse`/`modelsByWindowOf`/`modelsRequestOf`/`USAGE_MODELS_PATH`/`MODELS_PAGE_SIZE` 等）；`MODELS_RANGES` → `SERIES_RANGES`（它同时服务时序，不能一并删），`MODELS_RANGE_ROLLING` → `SERIES_RANGE_ROLLING`。每轮少 3 个无效请求 |
| `src/main/adapters/opencode.ts` | `modelsByWindow` / `s.models` 改为本机按各窗口 `startAt` 聚合；`localWindows` 的月窗口 note 从「滚动 30 天」改为「本机 30 天估算（无订阅周期信息）」—— 无官方数据时拿不到边界，如实标注而不是冒充周期真值 |
| `src/renderer/src/seriesView.ts` | `localSeriesNodes` 增加可选 `bound`（`startAt/resetAt`），有起点时按订阅周期裁，缺边界才退回旧 30 天跨度；新增 `periodUsedOf` 取周期内最后一个已知 `used`（缺失返回 `null`） |
| `src/renderer/src/TrendChart.tsx` | 从「服务端优先、拿不到退本机」的二选一，改为**双口径并列**：双柱 + 两个周期内总额 + 记录表双列；`SeriesChart`/`SeriesRecords` 加 `localNodes` prop |
| `src/renderer/src/DetailView.tsx` / `skins.css` | 每模型表标「本机按当前窗口周期统计（本月 = 订阅周期）」；趋势双口径用既有 `--ok`/`--warn` 令牌，不写颜色字面量 |
| `scripts/test-*`、`src/main/qa/*` | 同步删除 models 段、改双口径结构断言、更新 uitest 探针（`.peak` 柱已不存在，改为 `.trend-bar.srv`/`.local`） |

## 设计取舍

### ① 服务端每模型表整块下线，而不是「标注 30 天」
按 `external-api-integration.md` Step 4「口径 mismatch — refuse, don't approximate」：标注只能让用户看懂一个错误数字，不能让数字变对。`since` 钳制是服务端行为，客户端无解；本机按周期聚合是唯一能回答「这个订阅周期花了多少」的数据源。代价：本机只是本机份额，必须标「本机」，不能和 meter 的全客户端口径相加。

### ② 服务端原始成本与 meter 计费金额并列，不强行对齐
实测同为订阅周期，`cost-by-day` 合计 $39.49、meter 只有 $24.06。这是两套计费口径（原始 API 成本 vs 计费后金额），不是 bug。UI 上两个数字并列并注明「口径不同，仅供核对」，比挑一个当真值诚实。

### ③ 本机兜底供应商保留 30 天跨度
没有 `go/status` 就拿不到订阅周期边界。这种场景不改口径，但把 note 从「滚动 30 天」改成「本机 30 天估算（无订阅周期信息）」，不再拿 30 天冒充「本月」。

### ④ 历历届对比不做
服务端 `cost-by-day` 上限 30 天、本机历史保留 30 天，拿不到 3 个完整周期。按用户决定暂不做；若以后要做，先把 `MAX_RETENTION_DAYS` 扩到 90 天并从现在开始积累。

## 取证（命令 + 原始输出）

### 1. 服务端口径实测（任务起因，可复跑）

```bash
npx electron scripts/probe-monthly-window.js
```

```
══ 官方月度 meter ══  周期 2026-11-21 → 12-21，已过 8 天，已用 $24.06 / $60.00
① range=30d（当前实现）: $100.35 / 57302 次（15 行）
② since=2天前（对照）  : $9.66 / 4926 次（5 行）
③ since=月起点         : $9.66 / 4926 次（5 行）   ← 与 ② 完全相同
cost-by-day range=60d/90d/180d → HTTP 400
```

### 2. 纯函数与全链验证

```bash
node scripts/test-local-period.mjs     # 13/0
node scripts/test-series-view.mjs      # 64/0（含 G3 双口径同日对齐 9 条）
node scripts/test-ssr-parser.mjs       # 106/0
npm run test:structure                 # 484/0（M15–M18 接线守卫）
npm run typecheck                      # 0 error
npm test                               # EXIT=0
npm run build                          # ✓
npm run details:test                   # series weekly=7 桶 / monthly=24 桶，无 models 请求
```

`npm test` 有过一次「153/2 失败」，复跑（不与 build/typecheck 并发）EXIT=0、0 失败——此前是并行写 `out/` 与测试读文件的竞态，不是改动回归。

## 每条新护栏「弄坏一次」的红集（实测）

| 变异 | 红集 |
|---|---|
| 去掉 `local-period.ts` 里 `Number.isFinite(p.cost/p.tokens)` 守卫 | `test-local-period` B8 红（NaN/Infinity 聚合进结果）→ 已恢复 |
| 新增的 `modelRowsInPeriod` 直接跑单测（13 条覆盖左闭右开、脏边界、topN、空结果） | 全绿 |

## 核查代理独立复测（2026-11-29，trellis-check）

核查代理独立跑 `typecheck` / `npm test` / `test:structure` / `build`，确认双口径都按窗口边界裁切、
`usage/models` 链路彻底删除、缺失值不补 0。它自行修了 4 处，主会话复核全部通过：

| 级别 | 发现 | 修复 |
|---|---|---|
| P1 | `test-local-period.mjs` 是孤儿测试，没接进 `npm test`（AC5 永不执行） | `package.json` 加 `test:local-period` 脚本并接入 test 链；structure M17/M18 防回退 |
| P1 | 接线边界无守卫：把 `opencode.ts` 的 `w.startAt` 换成 `w.resetAt`，typecheck + npm test 全绿 | structure M15/M16 切片硬断言；重做变异后 M16 变红 |
| P2 | 服务端总额只标「服务端」，与 meter 计费口径差异会被当 bug | 标「服务端·原始成本」，note 注明非计费后金额 |
| P2 | 降级路径（`dataQuality === 'local'`）标题谎称订阅周期 | 分支显示「本机统计（无订阅周期信息）」 |

**P3（主会话随后修掉）**：双口径原先按数组下标 `nodes[i] ↔ localNodes[i]` 配对。
服务端 `cost-by-day` 是 UTC 整点/整日且有空洞，本机 `bucketByDay` 是本地零点，
同一 `i` 常代表不同时间 —— 两个周期内总额各自独立算、不受影响，但逐日记录表的
「服务端/本机」两列会错位，核对是假的。

修法：`seriesView.ts` 给 `SeriesNode` 加 `alignKey`（本地日历日 `YYYY-MM-DD` / 小时桶
`YYYY-MM-DDTHH`）—— 与节点显示标签 `nodeLabel` 同源的本地日期，非 UTC 时间戳；
新增纯函数 `alignSeries` 按 `alignKey` 并集建时间轴，`SeriesChart` / `SeriesRecords`
改按 key 取节点而不是按 `i`。新增 G3 段 9 条断言（并集、同日对齐、单侧空、非法键回显）。

未采纳代理建议的「单开一轮决定谁的时间轴为准」：对齐键取**节点显示标签的本地日期**，
在任何时区下都与用户看到的标签一致，不需要额外决策。

核查还附带发现（与本任务无关，未改）：`test-dock-hide.mjs` 用例 13 偶发 flake（全链重跑 0 失败）；
`plan-utils.ts` 的「滚动 30 天」属 Claude 适配器，不在本任务范围。

## 发布前回归修复（2026-11-29，0.1.3 打包前）

用户实测报 3 个 bug：①窗口周期没有用量详情 ②冷启动/无数据时趋势连 tab 都不显示 ③模型用量整块没了。
根因是本次第一版**把服务端 `usage/models` 链路整条删除**、明细全压到本机 db，
且 UI 两处空态都写成 `return null`：

- `opencode.ts` 的 `modelsByWindow` / `s.models` 只从本机聚合；本机未采集 → 不产出 key →
  「显示详情」按钮与整块模型明细消失。实测快照 `hasModels=false` / `hasModelsByWindow=false`。
- `TrendChart.tsx` 顶层 `if (!hasKnownCost(...)) return null` 把 section 外壳与窗口切换 tab
  一起干掉；active 又优先选 primary（本月），本月没数据时即使本周有数据也整块消失。

修法（按用户明确要求「冷启动先用本地、同步后用服务端、保持订阅周期、未更新用上次统计、显示 loading」）：

1. **恢复服务端 `usage/models` 抓取**（`USAGE_MODELS_PATH` / `MODELS_RANGES` /
   `parseModelsResponse` / `modelsByWindowOf` / `modelsRequestOf`）作为**兜底**，不冒充周期真值。
2. `modelsByWindow` / `s.models`：**本机本周期优先 → 服务端 30 天兜底**（`source='console'`，
   UI 写「最近 30 天（非订阅周期）」）；两边皆空不产出 key，UI 显示「同步中/等待采集」。
3. `TrendPanel` 去掉顶层 return null（仅 `available.length===0 && !scanning` 才返回），
   active 优先选**有数据**的窗口；新增 `scanning` prop，空态显示 `trend-empty`。
4. `DetailView` 模型区块始终渲染，空时显示 `model-empty`；`WindowModels` 按 `source`
   显示本机周期 / 服务端 30 天两种口径说明。

`npm run details:test` 实测恢复：`models.weekly=7` / `models.monthly=15` 行，
首行 deepseek-v4.1-flash $93.8957 / 38885 次（即用户最初报的数字，现已正确标注口径）。
全链复验：typecheck 0 error、`npm test` EXIT=0、build ✓。

## 未完成 / 存疑

- 本机按周期聚合的每模型明细**只有本机份额**；与 meter 的全客户端金额不相等是预期，不等同于「数据错了」。
- `rolling` 时序在 `details:test` 里缺 key（依赖 `fiveHour.startsAt`，该窗口空闲时不产出）——既有行为，本次未改。
- `--uitest` 的双口径 DOM 断言（`.trend-total`、双柱色值）改好后未在真实桌面跑：本环境 Electron 无可用显示会话（EGL `eglQueryDeviceAttribEXT`）。`test-structure` 只做了静态结构检查。

## 后续

- **提交状态：用户决定暂不提交**（2026-11-29），工作区改动原样保留供人工复核。
  提交前注意：当前分支是 `main`，archive 会拒绝（base_branch 同名）——
  先建 feature 分支再 `task.py set-branch .trellis/tasks/11-29-opencode-cycle-window-unify <branch>`。
- 真实桌面跑一次 `npm run uitest`，确认双口径 DOM 与窗口切换仍绿。
- 若用户以后要做历历届对比：先扩 `MAX_RETENTION_DAYS` 到 90 天并积累数据，再开新任务。
- 相关任务：`10-11-opencode-detail-window-series-fix`（`since` 钳制的原始研究）。
