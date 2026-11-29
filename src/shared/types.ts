// 主进程与渲染进程共享的类型定义

export type Unit = 'usd' | 'cny' | 'token' | 'request' | 'percent'

/**
 * 供应商类别：
 *   balance — 直连查余额（按量付费平台）
 *   coding  — Coding plan（订阅制，看用量/限额/重置时间/tokens）
 *   token   — Token plan（按 token 计费的套餐）
 */
export type ProviderKind = 'balance' | 'coding' | 'token'

export interface ProviderWindow {
  /** 周期名：5 小时 / 本周 / 本月 / 账户余额… */
  name: string
  /** 绝对用量（USD/token/request）；percent 单位时 used=百分比值 */
  used: number
  /** 0 或缺省 = 限额未知，只展示用量 */
  limit?: number
  unit: Unit
  /**
   * 窗口起点（ISO 8601）。控制台口径时为官方 `meter.startsAt`（`month` 用
   * `access.startsAt`）；缺失时由 `resetAt - 窗口跨度` 反推兜底。
   * 渲染层据此把趋势/明细裁到与百分比**同一个窗口**。
   */
  startAt?: string
  resetAt?: string // ISO
  note?: string
  /** 该窗口内的 token 消耗（若可统计） */
  tokens?: number
  /**
   * 官方 API 直报使用比例 (0–100)。有值时 UI 优先用它做环形进度图，
   * 比 used/limit 推算更精确（避免本地估算误差）。可选。
   */
  percent?: number
}

/** 每模型用量明细 */
export interface ProviderModelRow {
  model: string
  /** 花费（USD；控制台口径时为控制台给出的真实用量） */
  cost: number
  tokens: number
  /** 请求数（服务端口径；本机统计没有该字段 → 缺省 undefined，UI 显示「—」） */
  requests?: number
  /** 配额（USD，控制台口径才有） */
  quota?: number
  /** 官方百分比（控制台口径才有） */
  percent?: number
  /** 数据来源：console=控制台官方明细，local=本机统计 */
  source?: 'console' | 'local'
  /** 本机对照用量（同窗口周期；服务端为准时附加，本机没有该模型 = 0） */
  localCost?: number
  /** 本机对照请求数（同窗口周期） */
  localRequests?: number
}

/**
 * 官方 `usage/cost-by-day` 的一个时间桶 —— 趋势区的**序列视图**数据源。
 *
 * 口径：`t` 为桶起点（小时桶 = UTC 整点，日桶 = 该日 UTC 00:00，与官方 `date` 字段一致）；
 * 金额已换算为 USD。**没有「配额」概念** —— 桶只有花费，没有比例。
 */
export interface UsageBucket {
  /** 桶起点（ISO 8601） */
  t: string
  bucket: 'hour' | 'day'
  /** 该桶花费（USD） */
  cost: number
  /** 该桶 tokens（服务端口径） */
  tokens: number
  /** 该桶请求数（服务端口径） */
  requests: number
}

export type ProviderStatus = 'ok' | 'nodata' | 'error' | 'skipped'

/**
 * 数据质量（诚实原则：宁可标注，不可混淆）：
 *   official — 来自官方/权威源（API、控制台、本机工具记录）
 *   local    — 官方不可达，退回本机估算（口径不同，必须显式标注）
 *   cached   — 本轮刷新失败，展示上次官方数据（已过期，必须显式标注）
 */
export type DataQuality = 'official' | 'local' | 'cached'

export interface ProviderSnapshot {
  id: string
  name: string
  kind: ProviderKind
  builtin: boolean
  /** 供应商图标 id（内置预设 id / 协议 id），渲染层与托盘据此显示 logo */
  mark?: string
  /** 套餐名，如 "Go 套餐" */
  plan?: string
  status: ProviderStatus
  detail?: string
  windows: ProviderWindow[]
  /** 每模型明细（默认视角：控制台口径为月度，本机口径为 30 天） */
  models?: ProviderModelRow[]
  /**
   * 分窗口的每模型明细（控制台官方口径），key = 窗口名（'5 小时'/'本周'/'本月'）。
   * 有值时详情页在每个窗口下展示可展开的模型表。
   */
  modelsByWindow?: Record<string, ProviderModelRow[]>
  /**
   * 分窗口的本机用量（同窗口周期求和），key = 窗口名。用于用量窗口行的「本机」一列。
   */
  localUsedByWindow?: Record<string, number>
  /**
   * 分窗口的模型明细抓取质量，key = 窗口名：'ok' = 服务端数据（含空表）、
   * 'failed' = 抓取失败（UI 显示「—」）。key 不存在 = 无该窗口模型数据源。
   */
  modelsQualityByWindow?: Record<string, 'ok' | 'failed'>
  /**
   * 分窗口的用量时序（官方 `usage/cost-by-day` 口径），key = 窗口名。
   * 详情页趋势区据此画「窗口驱动的序列视图」；**key 不存在 = 官方拿不到该窗口序列**，
   * 渲染层退回本机历史并标注「本机估算」。key 存在但数组为空 = 官方确认该窗口无用量。
   */
  seriesByWindow?: Record<string, UsageBucket[]>
  /**
   * Go 之外的额外可用额度（`GET /api/billing/status`，只读展示）。
   * 官方不可达 / 无 cookie 时**不产出**（渲染层整块不显示，不伪造）。
   */
  extraCredit?: { available: number; balance: number }
  /** 数据来源标注，如 "官方 API" / "本机统计" */
  source?: string
  /** 数据质量，缺省 official */
  dataQuality?: DataQuality
  /** 数据实际对应的时间（ISO）。cached 时 = 上次成功采集时间 */
  dataAt?: string
  /** 降级原因（离线 / 超时 / 鉴权失败…），UI 以此提示用户 */
  degradedReason?: string
  /** 本轮失败的具体原因（缓存展示时用来说明"为什么没更新"） */
  failureReason?: string
  updatedAt: string // ISO
}

/** 供应商注册表条目（设置页与卡片渲染用） */
export interface ProviderInfo {
  id: string
  name: string
  kind: ProviderKind
  builtin: boolean
  enabled: boolean
  /** 凭据来源：settings=设置中已存 / env=环境变量 / file=工具配置文件 / none=未配置 */
  credentialSource: 'saved' | 'env' | 'file' | 'none'
  /** 协议 id（决定采集逻辑） */
  protocol: string
  /** 当前生效的 base URL */
  baseUrl: string
  /** 内置预设 id（内置实例）；空串 = 自定义 */
  presetId: string
  createdAt: number
  /**
   * 分组 id（**用户自由标签**，不是固定枚举）；缺省 / 空串 = 未分组。
   *
   * `ProviderInfo` 是「实例身份」类型，分组与区分依据都属于身份，因此在这里透传
   * （design.md 的架构图：providers:list 已返回 ProviderInfo，增字段是它的本职）。
   */
  groupId?: string
  /**
   * 同名多账号的区分依据（如 baseUrl 的 host）；缺省 / 空串 = 无需区分。
   *
   * ⚠ 只在**实例身份**这一层有它：`ProviderSnapshot` 刻意不加（9 个适配器都不该关心
   *   它 —— 加了等于让每条采集链都要考虑「怎么从 baseUrl 取 host」）。
   */
  distinguishKey?: string
  /** 是否为多行凭据（如 AK:SK 对） */
  keyHint?: string
  /** 协议支持控制台 cookie（用于更精确的百分比） */
  supportsCookie?: boolean
  /** 控制台 cookie 是否已配置（仅回显尾 4 位） */
  cookieHint?: string
}

/**
 * 用户添加的供应商实例（可重复添加同一预设，各自独立凭据）。
 * 持久化于 extras.providerInstances。
 */
export interface ProviderInstance {
  id: string
  name: string
  /** 内置预设 id；空串 = 自定义实例 */
  presetId: string
  /** 协议 id（决定采集逻辑） */
  protocol: string
  kind: ProviderKind
  baseUrl: string
  builtin: boolean
  enabled: boolean
  createdAt: number
  /**
   * 分组 id（**用户自由标签**，不是固定枚举）；缺省 / 空串 = 未分组。
   * 存储：extras.providerInstances 数组内的字段，随实例一起落盘。
   */
  groupId?: string
}

/** 可添加项（「添加提供方」选择列表 = 内置预设 + 自定义协议） */
export interface CatalogEntry {
  /** 唯一键 */
  key: string
  label: string
  kind: ProviderKind
  protocol: string
  defaultBaseUrl: string
  /** 内置预设 id；null = 自定义协议（需填名称/地址/key） */
  presetId: string | null
  hint?: string
  keyHint?: string
  /** 仅可添加一次（本机文件型数据源，重复无意义） */
  singleton?: boolean
}

export interface AppState {
  snapshots: ProviderSnapshot[]
  lastSync: string | null
  scanning: boolean
  /** 网络不可用（系统级断网，或本轮所有网络源均失败）—— UI 据此提示"数据可能过期" */
  offline?: boolean
  /**
   * 最近一次**采集轮次超时**的时刻（ISO 8601）。缺省 = 本进程还没超时过。
   *
   * 只允许**新增可选字段**：老渲染层、CLI 导出、托盘都按可选读它。
   * 语义是「上一轮被看门狗判超时了」—— 界面上如实显示「本轮采集超时」，
   * 而不是把超时那一轮伪装成一次正常的刷新（不伪造数据：快照沿用上一轮）。
   */
  lastTimeoutAt?: string
}

/**
 * 手动刷新的结果枚举 —— `ui:refresh` 的返回类型。
 *
 *   started — 空闲，本轮就是这一拍
 *   queued  — 已有轮次在飞（或已排队），本次请求**合并**进去，当轮结束后立即补跑
 *
 * 为什么需要它：旧通道 `Promise<void>` 让渲染层无法区分「开始了」与「被静默丢弃」——
 * 而「丢弃」正是用户看到的「点刷新没反应」。
 *
 * 放在 shared 而不是某个主进程模块：preload 与渲染层都要用它，而 preload 从不 import main。
 */
export type RefreshOutcome = 'started' | 'queued'

/** 环境变量扫描命中项 */
export interface ScanHit {
  providerId: string
  source: string
}

export interface SkinInfo {
  id: string
  name: string
  builtin: boolean
}

export interface ProvidersPayload {
  providers: ProviderInfo[]
  scanHits: ScanHit[]
}

export interface ProviderPatch {
  id: string
  name?: string
  enabled?: boolean
  baseUrl?: string
  /** 新凭据（空字符串忽略） */
  key?: string
  /** 显式清除凭据 */
  clearKey?: boolean
  /** OpenCode 控制台 cookie（可选，用于获取与控制台一致的小数精度） */
  cookie?: string
  /** OpenCode Workspace ID */
  workspaceId?: string
}

export interface AddProviderPayload {
  /** 内置预设（与 protocol 二选一） */
  presetId?: string
  /** 自定义协议（与 presetId 二选一） */
  protocol?: string
  name?: string
  baseUrl?: string
  key?: string
}

/** OpenCode 网页授权结果 */
export interface OpencodeAuthResponse {
  ok: boolean
  /** 失败原因（用户可见，不含 cookie 内容） */
  error?: string
  /** 成功时回传最新供应商列表（凭据已保存） */
  providers?: ProvidersPayload
  /** 成功时回传抓取到的 workspace id（用于提示） */
  workspaceId?: string
}

/** 悬浮球命中框（窗口内 CSS 像素坐标） */
export interface PetHitbox {
  x: number
  y: number
  width: number
  height: number
}

/** 悬浮球右键菜单模型（原生菜单由主进程渲染，业务动作由渲染层执行） */
export interface PetMenuModel {
  /** 标题行（应用名） */
  title: string
  /** 状态行（当前主供应商读数摘要） */
  status: string
  /** 是否总在最前 */
  alwaysOnTop: boolean
  /** 是否打码余额 */
  hideBalance: boolean
  /** 是否开贴边自动隐藏（缺省开） */
  dockHide: boolean
}
