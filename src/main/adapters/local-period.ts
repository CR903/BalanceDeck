// 本机 opencode.db 采样 → **按窗口周期**聚合的每模型明细。
//
// 为什么单独一个文件：服务端 `usage/models` 只支持 24h/7d/30d，且 `since` 被钳制到
// 约 48h（2026-11-29 live 实测：since=订阅起点 ≡ since=2天前），拿不到按订阅周期的
// 每模型聚合。本机 db 有 `model/cost/tokens/time`，可以自己按任意边界聚合。
//
// 本模块不 import electron、不 import 运行时依赖（只有 type import），
// `scripts/test-local-period.mjs` 经 loadTs 直接加载真源码。
// `now` / `sinceMs` 一律由调用方传入 —— 不读自己的钟。

import type { ProviderModelRow } from '../../shared/types'
import type { LocalStats } from './opencode-local'

/**
 * 取 `[sinceMs, nowMs)` 内的本机采样，按 model 聚合为明细行。
 *
 * 三条纪律：
 *   1. 上界**不含** nowMs：窗口是左闭右开，正好落在重置时刻的点属于下一周期。
 *   2. 缺 model 的点跳过（本机点理论上都有 model，空串不算一个模型）。
 *   3. 空结果返回 `[]`，不补 0、不伪造「—」行 —— 没有采样就是没有采样。
 */
export function modelRowsInPeriod(
  stats: LocalStats | null | undefined,
  sinceMs: number,
  nowMs: number,
  topN = 6
): ProviderModelRow[] {
  if (!stats || !Number.isFinite(sinceMs) || !Number.isFinite(nowMs) || sinceMs >= nowMs) return []
  const byModel = new Map<string, { cost: number; tokens: number }>()
  for (const p of stats.pts ?? []) {
    if (!p || !Number.isFinite(p.t) || p.t < sinceMs || p.t >= nowMs) continue
    if (!p.model) continue
    const cur = byModel.get(p.model) ?? { cost: 0, tokens: 0 }
    if (Number.isFinite(p.cost)) cur.cost += p.cost
    if (Number.isFinite(p.tokens)) cur.tokens += p.tokens
    byModel.set(p.model, cur)
  }
  const limit = Number.isFinite(topN) && topN >= 1 ? Math.floor(topN) : 1
  return [...byModel.entries()]
    .map(([model, v]) => ({ model, cost: v.cost, tokens: v.tokens, source: 'local' as const }))
    .sort((a, b) => b.cost - a.cost)
    .slice(0, limit)
}
