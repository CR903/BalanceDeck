import type React from 'react'
import { useState } from 'react'
import type { ProviderWindow, UsageBucket } from '../../shared/types'
import type { UsagePoint } from '../../shared/usage-predict'
import { fmtAmount } from './format'
import { windowsWithHistory } from './usageHistory'
import {
  granularityOf,
  localSeriesNodes,
  maxCostOf,
  nodeLabel,
  officialSeriesNodes,
  periodUsedOf,
  alignSeries,
  type SeriesNode,
  type SeriesWindowBound
} from './seriesView'

// ═══════════════════════════════════════════════════════════════════════════════
// 详情页「用量趋势」—— 窗口驱动的序列视图（2026-10-11 重构）
//
// 与之前的两版都不同：
//   · 2026-10-07：GitHub 式日历热力图（列=周、行=星期、颜色=当天日增量）
//   · 现在：**跟随左侧用量窗口的序列** —— 5 小时窗口画逐小时柱，本周/本月画逐日柱。
//     右侧的「7 天 / 30 天」切换删除（它就是旧口径的残留，与新窗口联动冲突）。
//
// 2026-11-29 起**双口径并列**（不再二选一）：服务端 `usage/cost-by-day` 与本机
// 采样各画一根柱、各给一个周期内总额，便于核对。两者都按窗口边界裁切
// （本月 = 订阅周期），服务端缺失时只画本机，但图例仍说明来源；两边都没有就返回 null。
// 口径差异如实标注：服务端是控制台全部客户端用量，本机只是当前设备份额。
//
// 旧热力图的纯函数模块（`usageHeatmap.ts` + `placeDays`）随接线一起退役删除，不留死代码。
// ═══════════════════════════════════════════════════════════════════════════════

/** 图表几何（viewBox 坐标；SVG 宽度 100% 自适应卡片宽） */
const VB_W = 320
const PAD = 6
const PLOT_H = 92
const AXIS_H = 15

/**
 * 图表：窗口驱动的柱状序列。日桶 = 细柱，小时桶 = 宽列。
 *
 * 2026-11-29 起双口径并列：每个槽位服务端一根柱（主色）、本机一根柱（次色）。
 * 只有其中一边有数据时退化为单柱，但图例仍说明来源。
 */
export function SeriesChart({
  nodes,
  localNodes,
  windowName
}: {
  nodes: SeriesNode[]
  localNodes?: SeriesNode[]
  windowName: string
}): React.JSX.Element | null {
  const dual = !!localNodes && localNodes.length > 0
  // 按本地日历日/小时对齐，不按下标（服务端 UTC 桶与本机本地桶的 i 常常不是同一天）
  const aligned = alignSeries(nodes, localNodes ?? [])
  const timeline = aligned.timeline
  if (timeline.length === 0) return null
  const gran = granularityOf(windowName)
  const max = Math.max(maxCostOf(nodes), dual ? maxCostOf(localNodes!) : 0)
  const N = timeline.length
  const innerW = VB_W - PAD * 2
  const slot = innerW / N
  const singleW = Math.max(2, Math.min(gran === 'hour' ? 30 : 12, slot * 0.62))
  const barW = dual ? Math.max(2, Math.min(9, slot * 0.3)) : singleW
  const groupW = dual ? barW * 2 + 2 : barW
  const baseline = PLOT_H
  // 轴标签密度：小时桶全标（≤24，5 小时窗口通常 ≤6），日桶最多 6 个
  const step = gran === 'hour' ? Math.max(1, Math.ceil(N / 8)) : Math.max(1, Math.ceil(N / 6))
  const heightOf = (cost: number | null | undefined): number =>
    cost != null && Number.isFinite(cost) && max > 0 ? Math.max(1.5, (cost / max) * (PLOT_H - 6)) : 0

  return (
    <div className="trend" data-window={windowName} data-bucket={gran} data-dual={dual ? '1' : '0'}>
      <svg
        className="trend-chart"
        viewBox={`0 0 ${VB_W} ${PLOT_H + AXIS_H}`}
        width="100%"
        role="img"
        aria-label={`${windowName} 用量趋势，共 ${N} 个${gran === 'hour' ? '小时' : '日'}节点，服务端与本机各一根柱`}
      >
        <line className="trend-axis" x1={PAD} y1={baseline} x2={VB_W - PAD} y2={baseline} />
        {timeline.map((n, i) => {
          const x = PAD + i * slot + (slot - groupW) / 2
          const srv = aligned.srv[i]
          const loc = aligned.loc[i]
          const showLabel = i % step === 0 || i === N - 1
          const hs = heightOf(srv?.cost)
          const hl = heightOf(loc?.cost)
          return (
            <g key={n.t}>
              {/* 未知花费留空 —— 缺口可见，不补 0 */}
              {hs > 0 && srv && (
                <rect className="trend-bar srv" x={x} y={baseline - hs} width={barW} height={hs} rx={Math.min(2.5, barW / 2)}>
                  <title>服务端 · {nodeTitle(srv)}</title>
                </rect>
              )}
              {dual && hl > 0 && loc && (
                <rect
                  className="trend-bar local"
                  x={x + barW + 2}
                  y={baseline - hl}
                  width={barW}
                  height={hl}
                  rx={Math.min(2.5, barW / 2)}
                >
                  <title>本机 · {nodeTitle(loc)}</title>
                </rect>
              )}
              {showLabel && (
                <text className="trend-axis-label" x={PAD + i * slot + slot / 2} y={PLOT_H + 11} textAnchor="middle">
                  {n.label}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      <div className="trend-legend">
        <span className="trend-key srv">服务端</span>
        {dual && <span className="trend-key local">本机</span>}
        <span>柱高 ∝ 该{gran === 'hour' ? '小时' : '日'}花费 · 悬停看数值</span>
      </div>
      <SeriesRecords nodes={nodes} localNodes={localNodes} />
    </div>
  )
}

function nodeTitle(n: SeriesNode): string {
  const parts = [n.label]
  parts.push(n.cost != null ? `用量 ${fmtAmount(n.cost, 'usd')}` : '用量 —')
  if (n.tokens > 0) parts.push(`tokens ${fmtAmount(n.tokens, 'token')}`)
  if (n.requests > 0) parts.push(`${n.requests} 次请求`)
  return parts.join(' · ')
}

/**
 * 记录表：节点 / 服务端用量 / 本机用量 / tokens / 请求数。**新近优先**（查账先看今天）。
 * 未知值显示「—」，不写 0（0 是一个断言）。
 */
export function SeriesRecords({
  nodes,
  localNodes
}: {
  nodes: SeriesNode[]
  localNodes?: SeriesNode[]
}): React.JSX.Element | null {
  const dual = !!localNodes && localNodes.length > 0
  const aligned = alignSeries(nodes, localNodes ?? [])
  const timeline = aligned.timeline
  if (timeline.length === 0) return null
  const rows = timeline
    .map((n, i) => ({ srv: aligned.srv[i], loc: aligned.loc[i], label: n.label }))
    .reverse()
  return (
    <div className="trend-records" role="table" aria-label="分窗口用量明细">
      <div className="trend-records-head" role="row">
        <span role="columnheader">时间节点</span>
        <span role="columnheader">服务端用量</span>
        {dual && <span role="columnheader">本机用量</span>}
        <span role="columnheader">tokens</span>
        <span role="columnheader">请求数</span>
      </div>
      {rows.map((r, i) => (
        <div key={`${r.label}-${i}`} className="trend-records-row" role="row">
          <span className="trend-records-date" role="cell">
            {r.label}
          </span>
          <span className="trend-records-used" role="cell">
            {r.srv?.cost != null ? fmtAmount(r.srv.cost, 'usd') : '—'}
          </span>
          {dual && (
            <span className="trend-records-local" role="cell">
              {r.loc?.cost != null ? fmtAmount(r.loc.cost, 'usd') : '—'}
            </span>
          )}
          <span className="trend-records-tokens" role="cell">
            {r.srv && r.srv.tokens > 0 ? fmtAmount(r.srv.tokens, 'token') : '—'}
          </span>
          <span className="trend-records-req" role="cell">
            {r.srv && r.srv.requests > 0 ? String(r.srv.requests) : '—'}
          </span>
        </div>
      ))}
    </div>
  )
}

// ─── 面板（取数已在上游完成，这里只管显示与窗口切换）──────────────────────────

/**
 * 用量趋势区块：窗口切换 + 序列图 + 记录表。
 *
 * ⚠ **切换不发 IPC**：官方序列与本机历史都在快照 / 已取回的数据里，切换纯前端。
 *   快照每 15 分钟才动一次，把 IPC 往返放在切换路径上是本末倒置。
 *
 * ⚠ **窗口列表来自 `s.windows`**（不再是「有本机历史的窗口」）：这样三窗口都在，
 *   与上方「用量窗口」一一对应。可切换的判据是「有官方序列 **或** 有本机历史」。
 *
 * 没有可展示的节点 → 返回 null（界面上什么都不显示，不是空壳）。
 */
export function TrendPanel({
  windows,
  seriesByWindow,
  pointsByWindow,
  primaryWindowName,
  now,
  scanning = false
}: {
  windows: ProviderWindow[]
  seriesByWindow?: Record<string, UsageBucket[]>
  pointsByWindow: Record<string, UsagePoint[]>
  primaryWindowName: string | undefined
  now: number
  /** 正在采集：没有数据时显示「同步中」而不是把整块藏掉 */
  scanning?: boolean
}): React.JSX.Element | null {
  const [picked, setPicked] = useState<string | null>(null)

  // 可切换的窗口：有官方序列 key（空数组也算 —— 那是官方确认无用量）或有本机历史。
  const withLocal = new Set(windowsWithHistory(pointsByWindow))
  const available = windows.map((w) => w.name).filter((n) => seriesByWindow?.[n] != null || withLocal.has(n))
  if (available.length === 0 && !scanning) return null

  // 冷启动时 primary（本月）可能还没数据 —— 自动切到第一个有数据的窗口，
  // 而不是让整个区块（含切换 tab）消失。这是 0.1.3 实测回归的修复点。
  const hasData = (name: string): boolean => {
    const buckets = seriesByWindow?.[name]
    if (buckets?.some((b) => Number.isFinite(b.cost))) return true
    return (pointsByWindow[name] ?? []).some((p) => p && typeof p.used === 'number' && Number.isFinite(p.used))
  }
  const dataAvailable = available.filter(hasData)
  const active =
    picked && available.includes(picked)
      ? picked
      : primaryWindowName && dataAvailable.includes(primaryWindowName)
        ? primaryWindowName
        : dataAvailable[0] ?? available[0]
  if (!active) return null

  // 两个口径都按同一个窗口边界裁切（本月 = 订阅周期），否则「核对」无从谈起。
  const activeWindow = windows.find((w) => w.name === active)
  const bound: SeriesWindowBound | undefined = activeWindow
    ? { startAt: activeWindow.startAt, resetAt: activeWindow.resetAt }
    : undefined
  const official = seriesByWindow?.[active]
  const officialNodes = official != null ? officialSeriesNodes(official) : []
  const points = pointsByWindow[active] ?? []
  const localNodes = localSeriesNodes(points, active, now, bound)

  const hasKnownCost = (nodes: SeriesNode[]): boolean => nodes.some((n) => n.cost != null)
  const hasAny = hasKnownCost(officialNodes) || hasKnownCost(localNodes)
  const serverTotal = officialNodes.reduce((s, n) => s + (n.cost ?? 0), 0)
  const localTotal = periodUsedOf(points, bound, now)

  return (
    <section className="section">
      <div className="section-title">用量趋势</div>
      <div className="trend-totals">
        <span className="trend-total srv">
          服务端·原始成本 <b>{official != null ? fmtAmount(serverTotal, 'usd') : '—'}</b>
        </span>
        <span className="trend-total local">
          本机 <b>{localTotal != null ? fmtAmount(localTotal, 'usd') : '—'}</b>
        </span>
      </div>
      <p className="trend-note">服务端为控制台全部客户端的原始成本（非计费后金额，与上方用量条的计费口径本就不同），本机仅为当前设备份额；口径不同，仅供核对。</p>
      {available.length > 1 && (
        <div className="trend-switch">
          <span className="trend-switch-group" role="group" aria-label="切换用量窗口">
            {available.map((w) => (
              <button
                key={w}
                type="button"
                className={`trend-chip${w === active ? ' on' : ''}`}
                aria-pressed={w === active}
                onClick={() => setPicked(w)}
              >
                {w}
              </button>
            ))}
          </span>
        </div>
      )}
      {hasAny ? (
        <SeriesChart nodes={officialNodes} localNodes={localNodes} windowName={active} />
      ) : (
        // 区块与切换 tab 保留：没数据时给状态说明，不整块消失（0.1.3 回归修复）
        <div className="trend trend-empty" role="status">
          {scanning ? '用量数据同步中…' : `${active} 暂无用量数据，等待下一次采集`}
        </div>
      )}
    </section>
  )
}
