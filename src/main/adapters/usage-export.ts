// 控制台 usage-export CSV + request-logs 的解析与窗口聚合（纯函数，可单测）。
//
// 数据源（2026-11-29 live 实测）：
//   · usage-export: GET /console/api/v2/usage/export?range=90d（session cookie 直接可用）
//     CSV 按 day(UTC) × user × provider × model 聚合，带 requests/tokens/cost_usd。
//     一次拿全量（~几百 KB），无需分页。用于「本周/本月」的模型明细。
//   · request-logs: GET /console/api/request-logs?since&until&category=inference&limit=100
//     每条带 startedAt/model/cost，limit 上限 100；仅用于「5 小时」窗口（量小）。
//
// 本模块不 import electron / fs，可被 scripts/test-usage-export.mjs 经 loadTs 加载。
// 不读自己的钟：now / 边界一律由调用方传入。

import type { ProviderModelRow } from '../../shared/types'
import { USAGE_UNIT_SCALE } from './opencode-console-api'

/** CSV 的一行（按 UTC 日 + 模型聚合） */
export interface ExportRow {
  day: string // 'YYYY-MM-DD' (UTC)
  userType: string
  userId: string
  provider: string
  model: string
  requests: number
  tokens: number
  costUsd: number
}

function num(v: string | undefined): number {
  if (!v) return 0
  const n = Number(v.replace(/^'/, '')) // CSV 公式防护会加前导 '
  return Number.isFinite(n) ? n : 0
}

/**
 * 解析 usage-export CSV。表头定位列（不写死顺序），跳过坏行。
 * ⚠ 空 CSV / 只有表头 → []（合法：该范围无用量）。
 */
export function parseUsageExportCsv(csv: string): ExportRow[] {
  if (typeof csv !== 'string' || !csv.trim()) return []
  const lines = csv.split(/\r?\n/).filter((l) => l.trim())
  if (lines.length < 2) return []
  const header = lines[0].split(',').map((h) => h.trim().replace(/^'/, ''))
  const idx = (name: string): number => {
    const i = header.indexOf(name)
    return i >= 0 ? i : -1
  }
  const dayI = idx('day'), modelI = idx('model'), reqI = idx('requests')
  const providerI = idx('provider'), userTypeI = idx('user_type'), userIdI = idx('user_id')
  const costUsdI = idx('cost_usd'), costMicroI = idx('cost_micro_cents')
  const inI = idx('input_tokens'), outI = idx('output_tokens')
  const crI = idx('cache_read_tokens'), cw5I = idx('cache_write_5m_tokens'), cw1I = idx('cache_write_1h_tokens')
  if (dayI < 0 || modelI < 0) return []

  const out: ExportRow[] = []
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',')
    const day = (c[dayI] || '').trim()
    const model = (c[modelI] || '').trim()
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !model) continue
    const tokens = num(c[inI]) + num(c[outI]) + num(c[crI]) + num(c[cw5I]) + num(c[cw1I])
    // 优先精确 cost_usd；缺失时回退 cost_micro_cents / USAGE_UNIT_SCALE（同源常量，勿写死 1e8）
    const costUsd = costUsdI >= 0 && c[costUsdI] ? num(c[costUsdI]) : num(c[costMicroI]) / USAGE_UNIT_SCALE
    out.push({
      day, model,
      userType: userTypeI >= 0 ? (c[userTypeI] || '').trim() : '',
      userId: userIdI >= 0 ? (c[userIdI] || '').trim() : '',
      provider: providerI >= 0 ? (c[providerI] || '').trim() : '',
      requests: reqI >= 0 ? num(c[reqI]) : 0,
      tokens,
      costUsd
    })
  }
  return out
}

/** request-logs 的一条（只取聚合需要的字段） */
export interface LogRow {
  t: number // startedAt (ms)
  model: string
  cost: number
  tokens: number
  statusCode: number
}

/** 解析 request-logs 响应（items 数组）为聚合用行，坏行跳过 */
export function parseRequestLogs(body: unknown): LogRow[] {
  if (!body || typeof body !== 'object') return []
  const items = (body as { items?: unknown }).items
  if (!Array.isArray(items)) return []
  const out: LogRow[] = []
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue
    const m = raw as Record<string, unknown>
    const t = Number(m.startedAt)
    const model = typeof m.model === 'string' ? m.model : (typeof m.requestedModel === 'string' ? m.requestedModel : '')
    if (!Number.isFinite(t) || !model) continue
    const tokens = num(String(m.inputTokens ?? '')) + num(String(m.outputTokens ?? '')) +
      num(String(m.cacheReadTokens ?? '')) + num(String(m.cacheWriteTokens ?? ''))
    // ⚠ 字段名是 `cost`（USD 浮点），**不是** `costMicroCents`。2026-11-29 live 实测
    //   `/console/api/request-logs` 首条：{ startedAt, model, cost: 0, providerCost: null, … }
    //   全响应无 costMicroCents 字段；曾误读该字段导致付费请求被算成 $0（见 ADR-0002）。
    out.push({
      t, model,
      cost: num(String(m.cost ?? '')),
      tokens,
      statusCode: num(String(m.statusCode ?? ''))
    })
  }
  return out
}

/** 服务端模型聚合行（窗口内，按 model 合并） */
export interface ServerModelRow {
  model: string
  costUsd: number
  requests: number
  tokens: number
}

/**
 * 按窗口范围把 export 行聚合为服务端模型行。
 * dayStart/dayEnd 为 'YYYY-MM-DD'（UTC），**含起点日整天**（用户裁定）；边界用字符串比较。
 * endExclusive：结束日（不含），'YYYY-MM-DD'。
 */
export function aggregateExportByWindow(
  rows: ExportRow[],
  dayStart: string,
  dayEndExclusive: string
): ServerModelRow[] {
  const byModel = new Map<string, ServerModelRow>()
  for (const r of rows) {
    if (r.day < dayStart || r.day >= dayEndExclusive) continue
    const cur = byModel.get(r.model) ?? { model: r.model, costUsd: 0, requests: 0, tokens: 0 }
    cur.costUsd += r.costUsd
    cur.requests += r.requests
    cur.tokens += r.tokens
    byModel.set(r.model, cur)
  }
  return [...byModel.values()].sort((a, b) => b.costUsd - a.costUsd)
}

/** 按 [sinceMs, untilMs) 把 request-logs 行聚合为服务端模型行（5 小时窗口用，精确到毫秒） */
export function aggregateLogsByWindow(rows: LogRow[], sinceMs: number, untilMs: number): ServerModelRow[] {
  const byModel = new Map<string, ServerModelRow>()
  for (const r of rows) {
    if (!Number.isFinite(r.t) || r.t < sinceMs || r.t >= untilMs) continue
    const cur = byModel.get(r.model) ?? { model: r.model, costUsd: 0, requests: 0, tokens: 0 }
    cur.costUsd += r.cost
    cur.requests += 1
    cur.tokens += r.tokens
    byModel.set(r.model, cur)
  }
  return [...byModel.values()].sort((a, b) => b.costUsd - a.costUsd)
}

/**
 * 双口径合并：模型集合以服务端为准，本机作为对照列（本机没有 → 0）。
 * 返回带 localCost/localRequests 的行（附加在 ProviderModelRow 上）。
 */
export interface DualModelRow extends ProviderModelRow {
  localCost: number
  localRequests: number
}

export function mergeDualModels(server: ServerModelRow[], local: ProviderModelRow[]): DualModelRow[] {
  const localByModel = new Map<string, ProviderModelRow>()
  for (const m of local) localByModel.set(m.model, m)
  return server.map((s) => {
    const l = localByModel.get(s.model)
    return {
      model: s.model,
      cost: s.costUsd,
      tokens: s.tokens,
      requests: s.requests,
      source: 'console' as const,
      localCost: l?.cost ?? 0,
      localRequests: l?.requests ?? 0
    }
  })
}
