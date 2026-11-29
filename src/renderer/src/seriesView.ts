// ═══════════════════════════════════════════════════════════════════════════════
// 用量趋势的「窗口驱动序列视图」—— **纯函数**模块
//
// 纯函数（无 electron / 无 DOM / 无 React / 不读自己的钟），`now` 一律由调用方传入。
//
// 口径：趋势不再是日历热力图，而是「窗口驱动的时间序列」——
//   · 官方数据（`usage/cost-by-day`）直接给桶（小时/日），本模块只做展示归一化；
//   · 官方不可达时退回本机采样（`usagePredict` 历史），按窗口粒度（5 小时→小时、
//     周/月→日）分桶，用窗口内累计 used 的**重置感知增量**估每桶花费，并显式标注
//     「本机估算」（标注在渲染层，本模块只给 `source` 的判据）。
//
// 三条不可让步的纪律：
//   1. 官方没有该窗口的序列（key 缺失）才退回本机；官方给了空数组是「该窗口无用量」，
//      不退回 —— 否则会把「官方确认没用」误标成「本机估算」。
//   2. 本机算不出的桶（首桶无基准 / 缺采样）cost = null → 显示「—」，**不补 0**。
//   3. 节点顺序 = 时间升序（图从左到右），记录表由渲染层反转成新近优先。
// ═══════════════════════════════════════════════════════════════════════════════

import type { UsageBucket } from '../../shared/types'
import type { UsagePoint } from '../../shared/usage-predict'
import { bucketByDay, bucketByHour } from './usageHistory'

export type SeriesGranularity = 'hour' | 'day'

/** 窗口名 → 序列粒度（与官方 `cost-by-day` 的 bucket 对齐） */
export const SERIES_GRANULARITY: Record<string, SeriesGranularity> = {
  '5 小时': 'hour',
  '本周': 'day',
  '本月': 'day'
}

/** 本机兜底时的窗口回看跨度（**仅在官方窗口边界缺失时使用**） */
export const LOCAL_SPAN_MS: Record<string, number> = {
  '5 小时': 5 * 3600_000,
  '本周': 7 * 86400_000,
  '本月': 30 * 86400_000
}

const DAY_MS = 86_400_000

/**
 * 窗口边界，来自主进程 `ProviderWindow`。
 *
 * 本月窗口的 `startAt` 是 `go/status` 的 `access.startsAt`（订阅周期起点），
 * 不是「now - 30 天」—— 用它裁本机序列，服务端与本机才落在同一周期里。
 */
export interface SeriesWindowBound {
  startAt?: string
  resetAt?: string
}

/** 序列的一个节点（图的一根柱 + 记录表的一行） */
export interface SeriesNode {
  /** 桶起点（ISO）；React key 用 */
  t: string
  /** 展示标签：小时桶 'HH:00'，日桶 'MM-DD 周X'（本地时区） */
  label: string
  /** 该桶花费（USD）；null = 本机算不出 → 显示「—」 */
  cost: number | null
  /** 该桶 tokens（官方口径）；本机兜底恒 0 */
  tokens: number
  /** 该桶请求数（官方口径）；本机兜底恒 0 */
  requests: number
  /**
   * 双口径对齐键：本地日历日 `YYYY-MM-DD`（小时桶 `YYYY-MM-DDTHH`）。
   * 官方桶是 UTC 整点/整日、本机桶是本地零点，**不能按 `t` 或下标配对**；
   * 用用户心智里的「同一天/同一小时」做键才对得上（与 usageHistory.dayKey 同一纪律）。
   */
  alignKey?: string
}

export function granularityOf(windowName: string): SeriesGranularity {
  return SERIES_GRANULARITY[windowName] ?? 'day'
}

const WEEKDAYS = '一二三四五六日'

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** 桶起点 → 双口径对齐键（本地日历日 / 本地小时）。非法时间原样回显 */
export function bucketKeyOf(t: string, granularity: SeriesGranularity): string {
  const d = new Date(t)
  if (!Number.isFinite(d.getTime())) return t
  const day = `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
  return granularity === 'hour' ? `${day}T${pad2(d.getHours())}` : day
}

/** 桶起点 → 展示标签。小时桶 `HH:00`；日桶 `MM-DD 周X`。非法时间原样回显 */
export function nodeLabel(t: string, granularity: SeriesGranularity): string {
  const d = new Date(t)
  if (!Number.isFinite(d.getTime())) return t
  if (granularity === 'hour') return `${pad2(d.getHours())}:00`
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} 周${WEEKDAYS[(d.getDay() + 6) % 7]}`
}

/** 官方桶 → 节点（`UsageBucket` 已经是 USD，直接搬运） */
export function officialSeriesNodes(buckets: UsageBucket[]): SeriesNode[] {
  return (buckets ?? []).map((b) => ({
    t: b.t,
    label: nodeLabel(b.t, b.bucket),
    cost: Number.isFinite(b.cost) ? b.cost : null,
    tokens: Number.isFinite(b.tokens) ? b.tokens : 0,
    requests: Number.isFinite(b.requests) ? b.requests : 0,
    alignKey: bucketKeyOf(b.t, b.bucket)
  }))
}

/** 'YYYY-MM-DD'（本地日）→ 本地零点的 ISO */
function dayToIso(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (!m) return day
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  return Number.isFinite(d.getTime()) ? d.toISOString() : day
}

/**
 * 本机采样 → 节点。
 *
 * 每桶的花费 = 该桶末尾累计 `used` 相对上一桶的**重置感知增量**（`cur < prev` 即换周期，
 * 取 `cur` 本身）。首桶没有基准 → cost = null（不补 0）。tokens / requests 本机没有 → 0。
 *
 * ⚠️ `bound` 给定时按**窗口边界**裁切（本月 = 订阅周期），不再用 `LOCAL_SPAN_MS` 的
 * 30 天滚动口径；两者落在同一周期里才谈得上「服务端 vs 本机」核对。
 * 边界缺失（本机兜底供应商）才退回旧跨度。
 */
export function localSeriesNodes(
  points: UsagePoint[],
  windowName: string,
  now: number,
  bound?: SeriesWindowBound
): SeriesNode[] {
  const gran = granularityOf(windowName)
  const startMs = bound?.startAt ? Date.parse(bound.startAt) : NaN
  const hasStart = Number.isFinite(startMs)
  const spanMs = hasStart ? Math.max(1, now - startMs) : LOCAL_SPAN_MS[windowName] ?? 30 * DAY_MS
  const src: UsagePoint[] = hasStart
    ? (points ?? []).filter((p) => p && Number.isFinite(p.t) && p.t >= startMs && p.t <= now)
    : points ?? []

  // 统一成「每桶末尾累计 used」序列
  const raw: { t: string; lastUsed: number | null }[] =
    gran === 'hour'
      ? bucketByHour(src, Math.max(1, Math.ceil(spanMs / 3600_000)), now)
      : bucketByDay(src, Math.max(1, Math.ceil(spanMs / DAY_MS)), now).map((b) => ({
          t: dayToIso(b.day),
          lastUsed: b.lastUsed
        }))

  const out: SeriesNode[] = []
  let prev: number | null = null
  for (const b of raw) {
    const cur = b.lastUsed
    let cost: number | null = null
    if (cur != null && prev != null) cost = cur < prev ? cur : cur - prev
    out.push({ t: b.t, label: nodeLabel(b.t, gran), cost, tokens: 0, requests: 0, alignKey: bucketKeyOf(b.t, gran) })
    if (cur != null) prev = cur
  }
  return out
}

/**
 * 本机在窗口周期内的**累计用量**（最后一个已知 `used`）。
 *
 * 采样的 `used` 是窗口内累计值（不是当天增量），所以周期内用量 = 最后一条已知值。
 * 没有采样返回 `null`，不补 0（ADR-0002：缺失是可见的）。
 */
export function periodUsedOf(points: UsagePoint[], bound: SeriesWindowBound | undefined, now: number): number | null {
  if (!Array.isArray(points)) return null
  const startMs = bound?.startAt ? Date.parse(bound.startAt) : NaN
  const resetMs = bound?.resetAt ? Date.parse(bound.resetAt) : NaN
  const lower = Number.isFinite(startMs) ? startMs : -Infinity
  const upper = Number.isFinite(resetMs) ? Math.min(resetMs, now) : now
  let out: number | null = null
  let lastT = -Infinity
  for (const p of points) {
    if (!p || !Number.isFinite(p.t) || p.t < lower || p.t >= upper) continue
    if (p.t < lastT) continue
    if (typeof p.used === 'number' && Number.isFinite(p.used)) {
      out = p.used
      lastT = p.t
    }
  }
  return out
}

/** 双口径对齐后的时间轴：每个键最多一个服务端节点 + 一个本机节点 */
export interface AlignedSeries {
  timeline: SeriesNode[]
  srv: (SeriesNode | undefined)[]
  loc: (SeriesNode | undefined)[]
}

/**
 * 按 `alignKey`（本地日历日/小时）把服务端与本机节点并到同一时间轴。
 *
 * ⚠ 不能按数组下标配对：服务端桶是 UTC 整点/整日且可能有空洞，本机桶是本地零点，
 * 同一 `i` 往往代表不同时间。两个周期内总额各自独立计算，不受这里影响，
 * 但逐日记录表与双柱必须按同一天对齐，否则「核对」是假的。
 */
export function alignSeries(nodes: SeriesNode[], localNodes: SeriesNode[]): AlignedSeries {
  const keyOf = (n: SeriesNode): string => n.alignKey ?? n.t
  const srvMap = new Map(nodes.map((n) => [keyOf(n), n]))
  const locMap = new Map(localNodes.map((n) => [keyOf(n), n]))
  const keys = [...new Set([...srvMap.keys(), ...locMap.keys()])].sort()
  return {
    timeline: keys.map((k) => srvMap.get(k) ?? locMap.get(k)!),
    srv: keys.map((k) => srvMap.get(k)),
    loc: keys.map((k) => locMap.get(k))
  }
}

/** 节点里的最大花费（柱高标尺）；没有任何已知花费 → 0 */
export function maxCostOf(nodes: SeriesNode[]): number {
  let m = 0
  for (const n of nodes) {
    if (n.cost != null && Number.isFinite(n.cost) && n.cost > m) m = n.cost
  }
  return m
}
