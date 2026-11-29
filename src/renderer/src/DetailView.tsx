import { primaryWindow, snapshotLevel, windowLevel } from './read-model'
import { useEffect, useMemo, useState } from 'react'
import type { ProviderSnapshot, ProviderWindow, ProviderModelRow } from '../../shared/types'
import type { UsagePoint } from '../../shared/usage-predict'
import { isPlan } from '../../shared/quality'
import { TREND_MAX_DAYS } from './usageHistory'
import { TrendPanel } from './TrendChart'
import { Ring, Icon, IconButton, Bar, StatusDot } from './components'
import { ProviderMark } from './ProviderMark'
import {
  fmtAmount,
  fmtPercent,
  windowPercent,
  levelOfPercent,
  humanDur,
  timeAgo,
  dataTime,
  staleLabel,
  type Level
} from './format'

// 详情页：单个供应商的完整用量统计（窗口 / 重置 / 剩余 / tokens / 模型明细 / 数据来源）

/** 「这家还没有历史」用的空对象。模块级常量：每次渲染新建会让下面的 useMemo 依赖永远变。 */
const EMPTY_POINTS: Record<string, UsagePoint[]> = {}

/**
 * 取这家供应商的**原始**用量历史（`Record<窗口名, UsagePoint[]>`，未做任何加工）。
 *
 * 算的全在 `usageHistory.ts` 的纯函数里（按天聚合 / 日均 / 热力档位），本 hook 只取数据
 * —— 这样「哪天该显示什么」是可单测的判据，而不是埋在组件生命周期里的 if。
 *
 * 三个刻意的空态（都是「不显示」而不是「显示一个错的数」）：
 *   · 非套餐类 → 不请求（调用方已经挡掉，这里再挡一层防误用）
 *   · 请求失败 / 组件已卸载 → 归空态
 *
 * ⚠ **一次取 `TREND_MAX_DAYS`(30) 天**：7 / 30 天两个视图共用同一份数组，切换纯前端。
 *   快照文件每 15 分钟才动一次，而切换会频繁发生。
 *
 * ⚠ 非套餐类（余额）**不请求**：`windowPercent` 对余额窗口实测**恒 null**（'账户余额'）
 *   或**恒 0**（'账户额度'）—— 前者画不出来，后者画出来是贴底平线，比 null 更危险
 *   （看起来像有数据）。
 *
 * ⚠ 依赖数组里**不含 `now`**：30s 倒计时钟每圈重发一次 IPC 是纯浪费（快照每 15 分钟才动一次）。
 *   `s` 只在 effect body 里读、不进依赖，换供应商由 `providerId` 触发重取。
 *
 * ⚠⚠ 已取回的历史**必须连着它属于哪家一起存**。只存 `{ 窗口名: 点[] }` 的话，
 *   换供应商后新请求在飞的那一瞬间（以及请求**失败**时的那一整段时间），
 *   详情页会拿**上一家的采样**配**这一家的窗口**画出一张热力图 —— 数字看着完全合理，
 *   没有任何报错，只是把 A 家的历史挂在 B 家名下。窗口名（'本周'/'本月'）在各家之间
 *   是重名的，所以这个错配不会被任何判据挡下。
 */
function useUsageHistory(
  s: ProviderSnapshot | undefined,
  on: boolean
): Record<string, UsagePoint[]> {
  /** 取回时打上 providerId；id 对不上就当没有（而不是沿用上一家的） */
  const [loaded, setLoaded] = useState<{ id: string; points: Record<string, UsagePoint[]> }>({
    id: '',
    points: {}
  })
  const providerId = s?.id

  useEffect(() => {
    if (!providerId || !on || !s || !isPlan(s)) return
    let live = true
    void window.api
      .usagePredict(providerId, TREND_MAX_DAYS, Date.now())
      .then((r) => {
        if (live && r && typeof r === 'object') setLoaded({ id: providerId, points: r })
      })
      .catch(() => {
        /* 读失败 → 归空态：不显示用量趋势，而不是「加载失败」（同一条纪律）。
           ⚠ 必须**清空**而不是「保持原状」：保持原状 = 换供应商后继续显示上一家的历史，
           见上面那条错配说明。 */
        if (live) setLoaded({ id: providerId, points: {} })
      })
    return () => {
      live = false
    }
    // ⚠ 刻意不挂 `now` / `on`（见上面注释）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId, on])

  return loaded.id === providerId ? loaded.points : EMPTY_POINTS
}

/** 数据可信度提示条：缓存 / 本机估算时必须显式告知，并可一键重试 */
function QualityBanner({ s, onRefresh }: { s: ProviderSnapshot; onRefresh: () => void }): React.JSX.Element | null {
  const label = staleLabel(s)
  if (!label) return null
  const cached = s.dataQuality === 'cached'
  return (
    <div className={`qbanner ${s.dataQuality}`}>
      <span className="qbanner-icon">
        <Icon name={cached ? 'history' : 'flask'} size={15} />
      </span>
      <span className="qbanner-text">
        <b>{cached ? `${label}数据 · ${timeAgo(dataTime(s), Date.now())}` : label + '估算'}</b>
        <span>{s.degradedReason ?? (cached ? '本次刷新失败，展示的是最后一次成功获取的数据' : '官方数据不可用')}</span>
      </span>
      <button type="button" className="qbanner-retry" onClick={onRefresh}>
        重试
      </button>
    </div>
  )
}

/**
 * 单个窗口的双口径模型明细（可展开）。模型集合以服务端为准，本机作对照列（本机没有 → 0）。
 * 服务端抓取失败 → 整表显示「—」标记；成功但空 → 空表占位（不隐藏）。
 */
function WindowModels({
  rows,
  quality,
  scope
}: {
  rows: ProviderModelRow[]
  quality?: 'ok' | 'failed'
  scope: string
}): React.JSX.Element {
  if (quality === 'failed') {
    return (
      <div className="wmodels">
        <div className="wmodels-empty" role="status">服务端用量明细获取失败（—），请稍后刷新</div>
      </div>
    )
  }
  return (
    <div className="wmodels">
      <div className="wmodels-scope">
        {scope}　|　本机 · 同窗口周期（无数据记 0）
      </div>
      <div className="wmodels-head dual">
        <span>模型</span>
        <span className="wmodels-srv">服务端用量</span>
        <span className="wmodels-local">本机用量</span>
        <span className="wmodels-req">请求(服务端)</span>
        <span className="wmodels-req">请求(本机)</span>
      </div>
      {rows.length === 0 ? (
        <div className="wmodels-empty" role="status">（暂无模型数据）</div>
      ) : (
        rows.map((m) => (
          <div className="wmodels-row dual" key={`${m.model}-${m.cost}`}>
            <span className="wmodels-name" title={m.model}>
              {m.model}
            </span>
            <span className="wmodels-srv">{fmtAmount(m.cost, 'usd')}</span>
            <span className="wmodels-local">{fmtAmount(m.localCost ?? 0, 'usd')}</span>
            <span className="wmodels-reqv">{m.requests != null ? String(m.requests) : '—'}</span>
            <span className="wmodels-reqv">{m.localRequests ?? 0}</span>
          </div>
        ))
      )}
    </div>
  )
}

function WindowRow({
  w,
  lvl,
  now,
  models,
  localUsed,
  quality
}: {
  w: ProviderWindow
  lvl: Level
  now: number
  models?: ProviderModelRow[]
  localUsed?: number
  quality?: 'ok' | 'failed'
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const pct = windowPercent(w)
  const hasLimit = w.limit != null && w.limit > 0
  const remaining = hasLimit ? w.limit! - w.used : null
  // 服务端明细来路随窗口档位变：5 小时用 request-logs 精确 since，周/月用 usage-export
  // 按订阅周期 UTC 日聚合。标签必须跟数据走（CONTEXT.md：数据来路如实标注）。
  const scope = w.name === '5 小时'
    ? '服务端 · 近 5 小时（request-logs）'
    : '服务端 · 订阅周期（usage-export）'

  return (
    <div className="dwin">
      <div className="dwin-head">
        <span className="dwin-name">{w.name}</span>
        <span className="dwin-value">
          {pct != null && <b>{fmtPercent(pct)}</b>}
          <span className="dwin-amount">
            {pct != null ? ' · ' : ''}服务端 {fmtAmount(w.used, w.unit)}
            {hasLimit ? ` / ${fmtAmount(w.limit!, w.unit)}` : ''}
          </span>
        </span>
      </div>
      {pct != null && <Bar pct={pct} lvl={lvl} />}
      <div className="dwin-foot">
        <span className="dwin-facts">
          {localUsed != null && <span>本机 {fmtAmount(localUsed, w.unit)}</span>}
          {localUsed != null && w.resetAt && <span> · </span>}
          {w.resetAt && <span>{humanDur(new Date(w.resetAt).getTime() - now)}后重置</span>}
          {remaining != null && remaining > 0 && (
            <span>
              {w.resetAt ? ' · ' : ''}剩余 {fmtAmount(remaining, w.unit)}
            </span>
          )}
          {w.tokens != null && w.tokens > 0 && <span> · 本机 {fmtAmount(w.tokens, 'token')} tok</span>}
        </span>
        {w.note && <span className="dwin-note">{w.note}</span>}
      </div>
      {quality != null && (
        <div className="dwin-details">
          <button type="button" className={'dwin-toggle' + (open ? ' open' : '')} onClick={() => setOpen((v) => !v)}>
            <span>{open ? '隐藏详情' : '显示详情'}</span>
            <span className="chev">
              <Icon name="chevron" size={12} />
            </span>
          </button>
          {open && <WindowModels rows={models ?? []} quality={quality} scope={scope} />}
        </div>
      )}
    </div>
  )
}

export function DetailView({
  s,
  scanning,
  onBack,
  onRefresh
}: {
  s: ProviderSnapshot | undefined
  /**
   * 是否「有活要干」（在飞或已排队）—— 来自 `AppState.scanning`。
   *
   * 为什么要它：详情页的⟳ 此前**零反馈**（点了什么都不变），而同一时刻 `CardView`
   * 的⟳ 是会转的（`CardView.tsx:657`）—— 用户看到的「点了没反应」有一半是这里来的。
   * 不引入本地乐观状态：状态由主进程推，渲染层只如实显示（hook-guidelines：
   * 没有自定义 hook，也不另起一套状态机）。
   */
  scanning: boolean
  onBack: () => void
  onRefresh: () => void
}): React.JSX.Element {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  // 余额类**不请求**：它没有窗口也没有限额，按天聚合的整个前提不成立，
  // 而发一次 IPC 换回一个必然为空的结果只是白费一次往返。
  const planish = !!s && isPlan(s)
  const history = useUsageHistory(s, planish)

  if (!s) {
    return (
      <div className="card">
        <header className="titlebar">
          <IconButton name="back" title="返回" onClick={onBack} />
          <span className="title-text">
            <span className="brand">供应商</span>
          </span>
        </header>
        <div className="body-scroll">
          <div className="empty-state">
            <span className="empty-title">该供应商暂无数据</span>
          </div>
        </div>
      </div>
    )
  }

  const lvl = snapshotLevel(s)
  const hero = primaryWindow(s)
  const heroPct = hero ? windowPercent(hero) : null
  // 套餐 / 余额的判据取 shared/quality 的 isPlan 独家（本文件原来有一份
  // `s.kind !== 'balance'` 的局部副本，被上面 hook 里的导入遮住了 —— 同一判断两个家）
  const plan = isPlan(s)

  return (
    <div className="card detail">
      <header className="titlebar">
        <IconButton name="back" title="返回" onClick={onBack} />
        <ProviderMark mark={s.mark} size={26} />
        <span className="title-text">
          <span className="brand">{s.name}</span>
          <span className="status-line dim">
            <StatusDot lvl={lvl} />
            <span className="kind-tag">{plan ? (s.kind === 'coding' ? 'Coding Plan' : 'Token Plan') : '余额'}</span>
            {s.plan && <span> · {s.plan}</span>}
            <span> · {timeAgo(dataTime(s), now)}</span>
          </span>
        </span>
        <IconButton
          name="refresh"
          title="立即刷新"
          className={scanning ? 'spinning' : ''}
          onClick={onRefresh}
        />
      </header>

      <div className="body-scroll">
        <QualityBanner s={s} onRefresh={onRefresh} />
        {s.status === 'ok' && hero ? (
          <>
            <section className={`hero lvl-${lvl}`}>
              {heroPct != null && <Ring pct={heroPct} lvl={lvl} size={78} stroke={7} />}
              <div className="hero-meta">
                <div className="hero-label">{hero.name}</div>
                <div className="hero-amount">
                  {fmtAmount(hero.used, hero.unit)}
                  {hero.limit != null && hero.limit > 0 && (
                    <span className="hero-limit"> / {fmtAmount(hero.limit, hero.unit)}</span>
                  )}
                </div>
                {hero.resetAt && (
                  <div className="hero-sub">{humanDur(new Date(hero.resetAt).getTime() - now)}后重置</div>
                )}
                {hero.limit != null && hero.limit > 0 && (
                  <div className="hero-sub">
                    剩余 {fmtAmount(Math.max(0, hero.limit - hero.used), hero.unit)}
                  </div>
                )}
              </div>
            </section>

            {s.windows.length > 0 && (
              <section className="section">
                <div className="section-title">用量窗口</div>
                <div className="dwin-list">
                  {s.windows.map((w, i) => (
                    <WindowRow
                      key={i}
                      w={w}
                      lvl={windowLevel(w)}
                      now={now}
                      models={s.modelsByWindow?.[w.name]}
                      localUsed={s.localUsedByWindow?.[w.name]}
                      quality={s.modelsQualityByWindow?.[w.name]}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* ── 用量趋势（2026-10-11 重构为窗口驱动的序列视图）─────────────
                位置：「每模型用量表」**上方**。它跟随左侧用量窗口：5 小时画逐小时、
                本周/本月画逐日；官方 `cost-by-day` 优先，拿不到才退回本机历史并标注。
                刻意独立渲染：趋势区不依赖模型明细表是否存在。
                没有可展示的节点时 TrendPanel 返回 null —— 界面什么都不显示。 */}
            {plan && (
              <TrendPanel
                windows={s.windows}
                seriesByWindow={s.seriesByWindow}
                pointsByWindow={history}
                primaryWindowName={hero?.name}
                now={now}
                scanning={scanning}
              />
            )}

            {/* ── 额外额度（R5，只读）───────────────────────────────────────
                来自 `GET /api/billing/status` 的 `availableMicroCents/balanceMicroCents`。
                官方不可达时 `s.extraCredit` 不存在 → 整块不显示（不伪造一个 0）。 */}
            {s.extraCredit && (
              <section className="section">
                <div className="section-title">额外额度</div>
                <div className="credit-row">
                  <span className="credit-label">
                    {s.extraCredit.available > 0 ? '额外可用额度' : '账户余额'}
                  </span>
                  <span className="credit-value">
                    {fmtAmount(
                      s.extraCredit.available > 0 ? s.extraCredit.available : s.extraCredit.balance,
                      'usd'
                    )}
                  </span>
                  {s.extraCredit.available > 0 && s.extraCredit.balance > 0 && (
                    <span className="credit-sub">余额 {fmtAmount(s.extraCredit.balance, 'usd')}</span>
                  )}
                </div>
              </section>
            )}

            <section className="section meta">
              {s.source && <div className="meta-line">数据来源 · {s.source}</div>}
              {s.detail && <div className="meta-line detail-text">{s.detail}</div>}
            </section>
          </>
        ) : (
          <div className="empty-state">
            <span className="empty-icon">
              <Icon name={s.status === 'error' ? 'wifiOff' : 'plus'} size={22} />
            </span>
            <span className="empty-title">
              {s.status === 'nodata' ? '未配置' : s.status === 'error' ? '获取失败' : '暂无数据'}
            </span>
            {s.detail && <span className="empty-sub">{s.detail}</span>}
            <button type="button" className="btn-primary sm empty-cta" onClick={onRefresh}>
              重试
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
