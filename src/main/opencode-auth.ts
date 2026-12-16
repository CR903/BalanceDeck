import { BrowserWindow, session } from 'electron'
import type { Session } from 'electron'
import {
  CONSOLE_ORIGIN,
  LOGIN_PATH,
  ORGS_PATH,
  USAGE_SUMMARY_PATH,
  buildConsoleHeaders,
  findOrgId
} from './adapters/opencode-console-api'
import { authPartitionFor, LEGACY_AUTH_PARTITION } from './opencode-partition'

// ═══════════════════════════════════════════════════════════════════════════════
// OpenCode 网页授权：内嵌浏览器窗口登录 → 自动抓取控制台 cookie + workspace id
//
// 流程：
//   1. 打开独立会话的授权窗口，指向**新控制台**登录页 /console/login
//   2. 用户在窗口内正常登录（支持 OAuth 弹窗）
//   3. 轮询该会话的 cookie：出现 auth 后继续解析 workspace id
//      - 优先从窗口 URL（含 OAuth 弹窗所在窗口）
//      - 其次从页面 HTML
//      - 兜底：带 cookie 请求 /console/api/orgs，从 JSON 里正则出 id
//   4. 拿到两者 → 关闭窗口、清空分区、返回结果（cookie 只回主进程，不进日志）
//
// 安全：分区非持久（内存态），抓取后立即 clearStorageData；
//      唯一的持久副本是 safeStorage 加密后的 secrets.bin。
//
// ── 2026-09-26 改版适配（详见 adapters/opencode-console-api.ts）───────────────
// 控制台重写为纯客户端 SPA 后三处必须改，否则**授权永远失败**：
//   ① 登录 URL：旧的 `/auth` 现在只是 302 到 `/console/login`。
//   ② workspace 发现的三个旧路径 `/workspace`、`/dashboard`、`/` 实测已 404/无用，
//      改用 `/console/api/orgs`。
//   ③ 验证 cookie 的判据：旧的「页面 HTML 里有 `usage-item`」在 SPA 里**永远不成立**
//      —— 不改这一条，流程会一直轮询到 5 分钟超时。
//      新判据是打 `/console/api/usage/summary` 看是否 200，判据强得多
//      （「登录页打开了」在新旧两套会话下都会发生，200 不会）。
// 另外 id 前缀要同时认 `org_` 与 `wrk_`：控制台正把 workspace 改名 org。
// ═══════════════════════════════════════════════════════════════════════════════

// 分区不再只有一个：每个供应商实例一个 persist:opencode-auth:<id>（见 opencode-partition.ts）。
// 旧分区 persist:opencode-auth 保留给单实例兼容与诊断路径。
const LOGIN_URL = `${CONSOLE_ORIGIN}${LOGIN_PATH}`
const POLL_MS = 900
const TIMEOUT_MS = 5 * 60_000

export interface OpencodeAuthResult {
  ok: boolean
  cookie?: string
  workspaceId?: string
  /** 用户可见的失败原因（绝不包含 cookie 内容） */
  error?: string
}

let authWin: BrowserWindow | null = null
let inflight: Promise<OpencodeAuthResult> | null = null
/** 在飞授权对应的分区：不同实例同时点授权时必须拒绝，而不是把 A 的结果当 B 的 */
let inflightPartition = ''

/** 当前是否有授权窗口在等待（渲染层用于显示状态） */
export function isOpencodeAuthRunning(): boolean {
  return !!authWin
}

/** 从任意文本里找 org/workspace id（`org_` 与 `wrk_` 两种前缀都认） */
function findWorkspaceId(text: string): string | null {
  return findOrgId(text)
}

/**
 * 把分区里的 cookie 拼成控制台请求头。
 * 只取 `opencode.ai` 域（排除 `auth.opencode.ai` 等子域），但**保留该域全部 cookie** ——
 * 浏览器就是全发的；只留 auth 会在站点新增依赖 cookie 时失效。
 */
function buildCookieHeader(cookies: { name: string; value: string; domain?: string }[]): string | null {
  const relevant = cookies.filter((c) => {
    const d = (c.domain || '').replace(/^\./, '')
    return d === 'opencode.ai' && !!c.name && !!c.value
  })
  if (!relevant.some((c) => c.name === 'auth')) return null
  return relevant.map((c) => `${c.name}=${c.value}`).join('; ')
}

/**
 * 验证 cookie 是否真的能读到控制台用量数据。
 *
 * 必要性：登录过程中会短暂出现"中间态"cookie（长度/值都与最终态不同）。
 *
 * **判据在 2026-09-26 换过**：原先打 `/workspace/<id>/go` 并检查 HTML 里有没有
 * `usage-item`。控制台重写成纯客户端 SPA 后这个判据**永远不成立** —— 页面返回
 * 1565 字符空壳，SSR 内容一点没有，于是授权流程只能一路轮询到 5 分钟超时。
 * 现在打 `/console/api/usage/summary`（`/api/orgs` 那类端点在没有 org 时也能列，
 * 用它验证会在多工作区账号下假通过，所以挑了带 org 头的数据端点）。
 *
 * 200 → 会话真的可用。401 → 继续等最终态 cookie。
 */
async function verifyCookie(cookie: string, orgId: string): Promise<boolean> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 10_000)
    const res = await fetch(`${CONSOLE_ORIGIN}${USAGE_SUMMARY_PATH}`, {
      headers: buildConsoleHeaders(cookie, orgId),
      redirect: 'manual',
      signal: ctrl.signal
    })
    clearTimeout(timer)
    return res.status === 200
  } catch {
    return false
  }
}

/**
 * 兜底发现 org/workspace id。
 *
 * 原来的三条候选路径（`/workspace`、`/dashboard`、`/`）在 2026-09-26 实测已
 * 404 或不含 id —— 控制台搬到 `/console` 之后这些页面不存在了。
 * 现在打 `/console/api/orgs`（实测端点存在，缺有效会话时返回 401）。
 *
 * **不带 `x-org-id`**：那正是我们要发现的东西，此刻还没有。
 */
async function discoverWorkspace(cookie: string): Promise<string | null> {
  try {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 8000)
    const res = await fetch(`${CONSOLE_ORIGIN}${ORGS_PATH}`, {
      headers: buildConsoleHeaders(cookie),
      redirect: 'manual',
      signal: ctrl.signal
    })
    clearTimeout(timer)
    if (!res.ok) return null
    return findWorkspaceId(await res.text())
  } catch {
    return null
  }
}

/**
 * 打开授权窗口，返回抓取结果。
 * 同一实例同一时刻只允许一个授权流程（重复调用聚焦已有窗口、返回同一个 Promise）；
 * 不同实例并发时直接拒绝 —— 只有一个授权窗口，返回别人的 Promise 会把 A 的
 * workspace 写进 B 的命名空间。
 */
export function startOpencodeAuth(instanceId?: string): Promise<OpencodeAuthResult> {
  const partition = authPartitionFor(instanceId)
  if (inflight) {
    if (inflightPartition === partition) {
      authWin?.focus()
      return inflight
    }
    return Promise.resolve({ ok: false, error: '另一个实例的授权窗口正在等待，请先完成或取消它' })
  }
  inflightPartition = partition
  inflight = runAuth(partition).finally(() => {
    inflight = null
    inflightPartition = ''
  })
  return inflight
}

/** 用户主动取消（渲染层「取消」按钮） */
export function cancelOpencodeAuth(): void {
  authWin?.close()
}

/**
 * 读取授权分区里的实时 cookie（拼接，不验证）。
 *
 * ⚠️ 为什么必须用分区而不是保存的那份：服务端会在**每次响应**轮换 session cookie
 * （iron-session 行为），保存下来的副本永远慢一步 → 下次请求必然被判失效。
 * 分区由浏览器会话自动跟随轮换，是唯一可靠的来源。
 */
export async function readPartitionCookie(partition: string = LEGACY_AUTH_PARTITION): Promise<string | null> {
  try {
    const ses = session.fromPartition(partition)
    return buildCookieHeader(await ses.cookies.get({ domain: 'opencode.ai' }))
  } catch {
    return null
  }
}

/**
 * 读凭据时该用哪个分区：实例分区优先；只有单实例兼容时才回退旧分区。
 *
 * 判据是「实例分区里有没有 auth cookie」而不是单纯的开关：单实例用户升级后旧分区
 * 里还有活会话，必须继续用它（不要求重新授权）；一旦同协议分了多个实例，
 * 旧分区不再属于任何实例。
 *
 * 单点定义：适配器（读窗口 / 自愈）与诊断脚本都走这里，避免两处各写一套回退顺序。
 */
export async function resolveReadPartition(
  instanceId: string | undefined,
  allowLegacyGlobal: boolean
): Promise<string> {
  const own = authPartitionFor(instanceId)
  if (own === LEGACY_AUTH_PARTITION) return own
  if (!allowLegacyGlobal) return own
  return (await readPartitionCookie(own)) ? own : LEGACY_AUTH_PARTITION
}

/**
 * 读取授权分区里的实时 cookie 并验证。
 * 用途：已保存的 cookie 可能因服务端轮换而失效；只要授权窗口的会话还在，
 * 就能静默刷新，无需用户重新登录。
 */
export async function readLiveCookie(
  workspaceId: string,
  partition: string = LEGACY_AUTH_PARTITION
): Promise<string | null> {
  if (!workspaceId) return null
  try {
    const cookie = await readPartitionCookie(partition)
    if (!cookie) return null
    return (await verifyCookie(cookie, workspaceId)) ? cookie : null
  } catch {
    return null
  }
}

async function runAuth(partition: string): Promise<OpencodeAuthResult> {
  const ses: Session = session.fromPartition(partition)

  return new Promise<OpencodeAuthResult>((resolve) => {
    let settled = false
    let poll: NodeJS.Timeout | null = null
    let timeout: NodeJS.Timeout | null = null
    let scanning = false
    let discoveredWorkspace = ''

    // 注意：不清空分区 —— 持久会话让"已登录过"的用户下次授权秒过
    const cleanup = async (): Promise<void> => {
      if (poll) clearInterval(poll)
      if (timeout) clearTimeout(timeout)
      poll = null
      timeout = null
      const w = authWin
      authWin = null
      try {
        if (w && !w.isDestroyed()) w.close()
      } catch {
        // 忽略
      }
    }

    const finish = (r: OpencodeAuthResult): void => {
      if (settled) return
      settled = true
      void cleanup().then(() => resolve(r))
    }

    try {
      authWin = new BrowserWindow({
        width: 520,
        height: 760,
        title: '登录 OpenCode',
        autoHideMenuBar: true,
        minimizable: false,
        maximizable: false,
        webPreferences: {
          partition,
          nodeIntegration: false,
          contextIsolation: true,
          // 登录页可能用 OAuth 弹窗，允许新窗口并复用同一分区
          webSecurity: true
        }
      })
    } catch (e) {
      finish({ ok: false, error: `无法打开授权窗口：${(e as Error).message}` })
      return
    }

    const win = authWin

    // OAuth 弹窗（GitHub / Google）：允许，并同样纳入 URL 观察
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\/([a-z0-9-]+\.)?(opencode\.ai|github\.com|accounts\.google\.com|google\.com)/i.test(url)) {
        return { action: 'allow', overrideBrowserWindowOptions: { width: 520, height: 720, autoHideMenuBar: true } }
      }
      return { action: 'deny' }
    })

    // 从当前窗口 URL 抓 workspace id
    const noteUrl = (url: string): void => {
      const id = findWorkspaceId(url)
      if (id) discoveredWorkspace = id
    }
    win.webContents.on('did-navigate', (_e, url) => noteUrl(url))
    win.webContents.on('did-navigate-in-page', (_e, url) => noteUrl(url))

    win.on('closed', () => {
      if (!settled) finish({ ok: false, error: '已取消登录' })
    })

    // 轮询：cookie 出现后尝试凑齐 cookie + workspace，然后收工
    const scan = async (): Promise<void> => {
      if (settled || scanning) return
      scanning = true
      try {
        const cookies = await ses.cookies.get({ domain: 'opencode.ai' })
        const cookie = buildCookieHeader(cookies)
        if (!cookie) return

        // workspace 来源 ①：窗口 URL（含 OAuth 弹窗所在窗口）
        if (!discoveredWorkspace) {
          for (const w of BrowserWindow.getAllWindows()) {
            if (w.isDestroyed()) continue
            noteUrl(w.webContents.getURL())
          }
        }
        // workspace 来源 ②：页面 HTML（登录后落地页通常含控制台链接）
        if (!discoveredWorkspace && win && !win.isDestroyed()) {
          try {
            const html = (await win.webContents.executeJavaScript('document.documentElement.innerHTML', true)) as string
            discoveredWorkspace = findWorkspaceId(html) ?? ''
          } catch {
            // 页面尚未就绪
          }
        }
        // workspace 来源 ③：带 cookie 请求控制台首页
        if (!discoveredWorkspace) {
          discoveredWorkspace = (await discoverWorkspace(cookie)) ?? ''
        }

        if (discoveredWorkspace) {
          // 关键：验证 cookie 真能读到用量页才收工（登录过程会出现中间态 cookie）
          if (await verifyCookie(cookie, discoveredWorkspace)) {
            finish({ ok: true, cookie, workspaceId: discoveredWorkspace })
          }
          // 验证失败则继续轮询，等最终态 cookie
        }
      } catch {
        // 忽略单轮错误
      } finally {
        scanning = false
      }
    }

    poll = setInterval(() => void scan(), POLL_MS)
    timeout = setTimeout(() => finish({ ok: false, error: '登录超时（5 分钟）' }), TIMEOUT_MS)

    void win.loadURL(LOGIN_URL).catch(() => {
      finish({ ok: false, error: '无法访问 opencode.ai（检查网络）' })
    })
  })
}
