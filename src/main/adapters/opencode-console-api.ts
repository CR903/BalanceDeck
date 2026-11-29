// ═══════════════════════════════════════════════════════════════════════════════
// 新版 opencode 控制台的端点与请求头 —— **唯一来源**
//
// 背景（2026-09-26 实测）：控制台已重写为纯客户端 SPA，旧的
//   `GET /workspace/<wrk>/go` → 302 `/console/login`，页面只剩 1565 字符空壳、
//   0 个 `data-slot`。靠解析 SSR HTML 的 `data-slot="usage-item"` 拿用量的路子
//   （`opencode-cookie.ts`）和靠驱动窗口点「显示详情」的路子（`opencode-details.ts`）
//   同时失效 —— 后者的注释曾论证"驱动 DOM 比逆向 RPC 鲁棒"，这次改版把它证伪了：
//   改版把 DOM 一起换了，而数据 API 反倒在公开 bundle 里声明并标了 stable。
//
// 端点来自 SPA 的公开 bundle（`/console/assets/index-*.js`，无需登录即可取）里的
// Effect HttpApi 声明，每个操作都带 OpenAPI 描述：
//   class usage extends HttpApi("usage")
//     .add("summary",     "/summary",     …)
//     .add("cost-by-day", "/cost-by-day", …)
//     .add("models",      "/models",      …)
//     .add("users",       "/users",       …)
//     .prefix("/api/usage")
// 站点改版时重挖：`node scripts/probe-spa-bundle.mjs`
//
// ⚠️ 现有 `auth` cookie **不被新控制台接受**（`GET /console/auth/session` → 401），
//    必须重新走 `LOGIN_URL` 授权。这是 `opencode-auth.ts` 存在的原因。
// ═══════════════════════════════════════════════════════════════════════════════

/** 控制台站点根 */
export const CONSOLE_ORIGIN = 'https://opencode.ai/console'

/** 登录页（旧的 `https://opencode.ai/auth` 现在只是 302 到这里） */
export const LOGIN_PATH = '/login'

/** 列出当前用户所属的 org/workspace —— workspace 发现的兜底来源 */
export const ORGS_PATH = '/api/orgs'

/**
 * Go 订阅的配额窗口 —— **替代旧 SSR 抓取的那个端点**。
 *
 * 实测（2026-09-26，带有效会话）：
 *   GET /console/api/go/status   必需 `x-org-id`，缺则 400 `org_required`
 *   → access.meters.{fiveHour,week,month} = { startsAt?, resetsAt?, limitMicroCents, usedMicroCents }
 *   金额单位是**微美分级**（microcents，字符串）：1 USD = 1e8 microcents，
 *   与旧 SSR 的 `usage`/`limit`（1e-8 USD 整数）**同尺度** → 下游换算不用改。
 *
 * 与旧路径相比有两处实质改善：
 *   ① 限额由服务端下发（`limitMicroCents`），不再依赖代码里硬编码的 $12/$30/$60
 *   ② `usedMicroCents` 是精确已用量，不必再用 `percent × limit` 反算
 */
export const GO_STATUS_PATH = '/api/go/status'

/** 账单与余额（`availableMicroCents` = Go 之外可用的额外额度） */
export const BILLING_STATUS_PATH = '/api/billing/status'

/**
 * `go/status` 里三个 meter 字段名 → 我们的窗口名。
 * 注意 `month` **没有 `resetsAt`**：它的重置时间等于订阅周期末 `access.endsAt`
 * （实测核对：endsAt 减当时 = 24 天 10 小时 41 分，与页面 "Resets in 24d 10h" 吻合）。
 *
 * ⚠️ 只有这一个 meter 的重置来自 `endsAt`。`week` 的 `resetsAt` 是
 * `2026-09-28T00:00:00Z`（**按自然周对齐到周一 0 点**），而 `access` 是 09-21 周日开的
 * —— 两者锚定方式不同，所以不能推广成"所有缺 resetsAt 的都回落 endsAt"。
 */
export const METER_FIELDS = {
  fiveHour: 'rolling',
  week: 'weekly',
  month: 'monthly'
} as const

/**
 * 哪些 meter 的重置时间要回落到 `access.endsAt`（订阅周期末）。
 * 显式列出来，而不是在解析处写死 `'month'` —— 加第二个同类 meter 时不会静默失配。
 */
export const PERIOD_END_RESET_FIELDS: ReadonlySet<string> = new Set(['month'])

/**
 * 周/月**时序**（`usage/cost-by-day`）的 range。
 *
 * ⚠️ 周/月**不带 `since`**：`since` 走服务端约 48h 的短期数据路径，超过保留期的
 *    起点会被静默钳制到最近约 2 天（2026-10-11 live 实测，2026-11-29 复验仍成立：
 *    `since=<订阅起点>` 与 `since=2天前` 返回相同）。所以周/月只用 range 取完整日聚合，
 *    再由客户端裁到窗口边界（`seriesByWindowOf`）。
 *
 * 2026-11-29 起该表同时服务时序与**服务端明细兜底**：服务端 `usage/models` 只有
 * 24h/7d/30d，`since` 被钳到 ~48h，拿不到按订阅周期的每模型聚合；当本机还没采到
 * 本周期数据时，用它兜底并明确标注「最近 30 天·非订阅周期」（见 §9）。
 *
 * `rolling` **不在这张表里**，它单独用 `SERIES_RANGE_ROLLING` + `since` 对齐（见下）。
 */
export const SERIES_RANGES = {
  weekly: '7d',
  monthly: '30d'
} as const

/** 服务端每模型明细的 range（与时序同档；仅作本机数据未就绪时的兜底，口径须标注） */
export const MODELS_RANGES = SERIES_RANGES
export const MODELS_RANGE_ROLLING = '24h'

/**
 * rolling（5 小时）窗口的 range。
 *
 * 端点最小 range 是 `24h`；`since` 参数让服务端从该起点开始返回
 * （2026-10-11 live 实测：`range=24h&since=5h前` ≡ `range=7d&since=5h前`）。
 * 因此 `usage/cost-by-day?range=24h&bucket=hour&since=<fiveHour.startsAt>` 能精确裁到 5 小时窗口。
 *
 * ⚠️ **`since` 只在窗口落在服务端约 48h 保留期内时有效**（5 小时窗口恰好落在里面）；
 *    周/月窗口起点远超保留期，带 `since` 反而被钳制到最近 2 天 —— 所以只有 rolling
 *    用它（见 `SERIES_RANGES` 与 `opencode-details.ts` 文件头）。
 *
 * ⚠️ 这**推翻**了旧结论「5 小时窗口拿不到时序、故意不映射 rolling」——
 *    那时的理由是「range 最小 24h，口径对不上」；`since` 生效后该理由不再成立。
 *    真正需要防的仍是**口径撒谎**，所以 rolling 的 `since` 必须是官方
 *    `fiveHour.startsAt`，绝不是「now - 5h」这种本地推算。
 */
export const SERIES_RANGE_ROLLING = '24h'

/**
 * 用量聚合（**不是窗口数据源**）。
 *
 * ⚠️ 实测踩过的坑：它在 bundle 的 API 声明里、也标着 stable，容易被当成"窗口汇总"，
 *    但响应里只有 total* 聚合数字，**没有 percent / limit / resetsAt**。
 *    真正的窗口端点是 `GO_STATUS_PATH`（靠打开真实 Go 页观测它调了谁才定位到）。
 *
 * 现在的唯一用途是**授权探针**：打一发看会话是否被接受（2026 与 404 能区分）。
 */
export const USAGE_SUMMARY_PATH = '/api/usage/summary'

/**
 * 按天/按小时的成本时序 —— **趋势区的官方数据源**（2026-10-11 新增）。
 *
 * `GET /console/api/usage/cost-by-day?range=<…>&bucket=hour|day[&since=<ISO>]`
 * → `[{ date, totalCostMicroCents, totalTokens, totalRequests }]`
 * · `date` 为 **UTC 整点/整日**（小时桶如 `2026-10-11T04:00:00Z`，日桶为当日 00:00Z）
 * · `since` 从该起点开始返回，但**只对落在约 48h 保留期内的窗口有效**（5 小时）；
 *   周/月不带 `since`，用 range 全量 + 客户端裁到窗口（见 `SERIES_RANGES`）
 */
export const USAGE_COST_BY_DAY_PATH = '/api/usage/cost-by-day'

/** 每模型用量明细（仅本机未就绪时兜底；range 见 MODELS_RANGES，带分页） */
export const USAGE_MODELS_PATH = '/api/usage/models'

/**
 * 用量导出 CSV（session cookie 可用，range=7d|30d|90d，day×user×provider×model 聚合）。
 * 2026-11-29 live 实测：现有授权分区 cookie 直接 200，无需 API Key。
 */
export const USAGE_EXPORT_PATH = '/api/v2/usage/export'

/**
 * 单次推理请求日志（since/until 毫秒时间戳 + category=inference + limit≤100 + cursor 分页）。
 * 仅用于 5 小时窗口（量小）；订阅周期全量需 ~400 页，不适合常规采集。
 */
export const REQUEST_LOGS_PATH = '/api/request-logs'

/**
 * 时序桶粒度 → 对齐的窗口。
 * `rolling` 用小时桶（5 小时窗口内逐小时），`weekly`/`monthly` 用日桶。
 */
export const COST_BUCKETS = { hour: 'hour', day: 'day' } as const
export type CostBucket = keyof typeof COST_BUCKETS

/** 金额单位：1 USD = 1e8 microcents（`go/status` 与 `cost-by-day`/`models` 共用此尺度） */
export const USAGE_UNIT_SCALE = 1e8

/** 每页条数（端点默认 pageSize=10，且有 pageInfo 可翻页） */
export const MODELS_PAGE_SIZE = 50

/**
 * 组织/工作区 id 通过**请求头**传递，不是路径段
 * （bundle 里 `Pg="x-org-id"`，且它在 CORS 允许头白名单里）。
 */
export const ORG_ID_HEADER = 'x-org-id'

/**
 * 合法 id 前缀：`/^(org_|wrk_)/`。
 * 控制台正把 workspace 改名叫 org，两种前缀并存 —— 新站可能发 `org_`，
 * 老 workspace 仍是 `wrk_`，所以两种都要认。
 */
export const ORG_ID_RE = /(?:org_|wrk_)[A-Za-z0-9_-]{8,}/

/** 抓 cookie 时按 id 形状取出 workspace id（页面 URL / HTML / API 响应通用） */
export function findOrgId(text: string): string | null {
  const m = text.match(ORG_ID_RE)
  return m ? m[0] : null
}

/**
 * 拼控制台请求头。
 *
 * `x-org-id` 只在有 id 时给 —— 端点里有「不带 org 也能列」的（如 `/api/orgs`），
 * 也有「必须带 org 才能定位数据」的（如 `/api/usage/*`），别无脑附带。
 */
export function buildConsoleHeaders(
  cookie: string,
  orgId?: string | null,
  accept = 'application/json'
): Record<string, string> {
  const headers: Record<string, string> = { Cookie: cookie, Accept: accept }
  if (orgId) headers[ORG_ID_HEADER] = orgId
  return headers
}

/** 401 = 会话无效/过期（要用户重新授权）；403 = 有会话但无权限。两者提示语不同。 */
export type ConsoleAuthFailure = 'unauthorized' | 'forbidden' | null

export function classifyConsoleStatus(status: number): ConsoleAuthFailure {
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  return null
}

/** 把 401/403 转成**可操作**的中文提示。
 *  旧文案是笼统的「cookie 已过期或无效」，用户看不出该做什么 —— 站点改版后
 *  更要把"要你去点一次授权"和"这条路暂时不通"分开。 */
export function consoleAuthMessage(kind: ConsoleAuthFailure): string | null {
  if (kind === 'unauthorized') {
    return '控制台会话无效：控制台已改版，需重新点「一键授权」登录 opencode.ai/console'
  }
  if (kind === 'forbidden') return '控制台会话有效但无权访问该工作区'
  return null
}
