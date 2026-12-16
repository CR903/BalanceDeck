import { createOverlay, toggleOverlay, expandIslandPanelFromTray } from '../overlay'
import { createTray, updateTray, currentTrayTitle, trayImageInfo } from '../tray'
import { currentState, refreshNow, startScheduler } from '../scheduler'
import type { AppState } from '../../shared/types'
import { runShots } from './shots'
import { runUiTest } from './uitest'

// ═══════════════════════════════════════════════════════════════════════════════
// 各 QA 运行模式的一次性入口（--shots / --smoke / --uitest / --details-test）
//
// 入口模块只做「认参数 → 交给这里 → 退出」，因为它的接口是「启动应用」。
// 这些模式都要一个窗口、托盘与调度器，但输出与退出方式各不同，所以在这里收口。
//
// 结果契约：UI 断言以 JSON 打到 stdout，**不设置退出码** —— 失败与否由调用方解析；
// 谁要把它接进 CI，得先补退出码（见 scripts/test-structure.mjs 的说明）。
// ═══════════════════════════════════════════════════════════════════════════════

type PushFn = (s: AppState) => void

export interface TestApp {
  win: Electron.BrowserWindow
  /** 渲染层 level>=3 的 console 消息（断言里会检查是否为空） */
  consoleErrors: string[]
  preloadError: () => string
}

/** --smoke / --uitest 共用的启动：建窗口、收集渲染层错误、起托盘与调度 */
export function setupTestApp(onState: PushFn): TestApp {
  const win = createOverlay()
  let preloadError = ''
  const consoleErrors: string[] = []
  win.webContents.on('preload-error', (_e, p, err) => {
    preloadError = `${p}: ${err}`
  })
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 3) {
      consoleErrors.push(message.slice(0, 200))
      // 测试期实时打印：出错时能立刻看到栈（否则要等整轮结束）
      if (process.env.BD_TRACE === '1') process.stdout.write(`[renderer:${level}] ${message.slice(0, 400)}\n`)
    }
  })
  createTray(toggleOverlay, refreshNow, expandIslandPanelFromTray)
  // 托盘回调传真实 updateTray：让 smoke 能验证状态栏文案与图标链路
  startScheduler(onState, updateTray)
  return { win, consoleErrors, preloadError: () => preloadError }
}

/** --smoke：建窗口（验证 preload/renderer 加载），一轮采集后输出 JSON */
export function runSmoke(t: TestApp): Promise<void> {
  // 采集等待时长可调（默认 6s；控制台每模型明细为后台抓取，验证时需要更久）
  const waitMs = Number(process.env.SMOKE_WAIT_MS ?? 6000)
  return new Promise((resolve) => {
    setTimeout(() => {
      t.win.webContents
        .executeJavaScript("document.getElementById('root')?.children.length ?? -1", true)
        .then((n) => ({ rendererRoot: n as number, preloadError: t.preloadError() }))
        .catch((e) => ({ rendererRoot: -1, preloadError: String(e) }))
        .then(({ rendererRoot, preloadError }) => {
          process.stdout.write(
            JSON.stringify(
              {
                smoke: true,
                rendererRoot,
                preloadError,
                tray: { title: currentTrayTitle(), ...trayImageInfo() },
                state: currentState()
              },
              null,
              2
            )
          )
          resolve()
        })
    }, waitMs)
  })
}

/** --uitest：跑断言并输出 JSON（退出码由入口决定） */
export async function runUiTestAndReport(t: TestApp): Promise<void> {
  const results = await runUiTest(t.win, t.consoleErrors)
  process.stdout.write(JSON.stringify({ uitest: true, consoleErrors: t.consoleErrors, ...results }, null, 2))
}

/**
 * 解析诊断工具用的凭据 —— 与产品路径 `opencode.ts` 的 `resolveCookie` 同源：
 * 先读授权分区的实时 cookie，再退回**已保存**的。
 *
 * ⚠️ 保存的 cookie 必须用 `getKey` 而不是 `getExtra`：
 *    `setKey('opencodeCookie', …)` 写的是 `items`（加密），`getExtra` 读的是
 *    `extras`（明文）—— 两个互不相干的 map，用错会**永远拿到 null**，
 *    于是"明明授权过"却报缺少凭据。2026-09-26 踩过。
 */
async function resolveDiagnosticCred(): Promise<{ workspaceId: string; cookie: string; from: 'partition' | 'saved' | 'none' }> {
  const { getKey, getExtra } = await import('../keystore')
  const { readPartitionCookie, resolveReadPartition } = await import('../opencode-auth')
  const { listInstances } = await import('../providers')
  const { allowLegacyGlobalFor } = await import('../adapters/bind-instance')
  // 与产品路径同源（opencode.ts 的 resolveCookie / bind-instance 的命名空间）：
  // 实例私有值优先，只有该协议只有一个实例时才看旧全局值。
  const list = await listInstances()
  const inst = list.find((i) => i.protocol === 'opencode-go')
  const allowLegacy = allowLegacyGlobalFor('opencode-go', list)
  const workspaceId =
    (inst ? await getExtra(`provider:${inst.id}:opencodeWorkspaceId`) : null) ??
    (allowLegacy ? (await getExtra('opencodeWorkspaceId')) ?? process.env.OPENCODE_GO_WORKSPACE_ID ?? '' : '')
  const partition = await resolveReadPartition(inst?.id, allowLegacy)
  const live = await readPartitionCookie(partition)
  if (live) return { workspaceId, cookie: live, from: 'partition' }
  const saved =
    (inst ? await getKey(`${inst.id}:opencodeCookie`) : null) ??
    (allowLegacy ? (await getKey('opencodeCookie')) ?? process.env.OPENCODE_GO_COOKIE ?? '' : '')
  return { workspaceId, cookie: saved, from: saved ? 'saved' : 'none' }
}

/** --shots：设计走查截图（先预热控制台明细缓存，否则首轮采集还没有明细） */
export async function runShotsMode(onState: PushFn): Promise<void> {
  const win = createOverlay()
  try {
    const { fetchConsoleDetailsNow } = await import('../opencode-details')
    const cred = await resolveDiagnosticCred()
    if (cred.workspaceId && cred.cookie) await fetchConsoleDetailsNow(cred.workspaceId, cred.cookie)
  } catch {
    // 预热失败不影响截图
  }
  startScheduler(onState, () => {})
  await runShots(win)
}

/** --details-test：一次性抓取控制台每模型明细并打印（排障用，见 DESIGN.md §5） */
export async function runDetailsTest(): Promise<void> {
  const { fetchConsoleDetailsNow } = await import('../opencode-details')
  const cred = await resolveDiagnosticCred()
  const { workspaceId: wid, cookie, from } = cred
  process.stdout.write(`workspaceId: ${wid ? wid.slice(0, 8) + '…' : '(未配置)'}\n`)
  process.stdout.write(
    `cookie: ${{ partition: '授权分区（实时）', saved: '已保存值', none: '(未配置)' }[from]}\n`
  )
  if (!wid || !cookie) {
    process.stdout.write('缺少 workspace id 或 cookie —— 请先走一次「一键授权」\n')
    return
  }
  const t0 = Date.now()
  const data = await fetchConsoleDetailsNow(wid, cookie)
  const summarize = (d: NonNullable<typeof data>): Record<string, unknown> => ({
    models: Object.fromEntries(Object.entries(d.models ?? {}).map(([k, v]) => [k, v.length])),
    series: Object.fromEntries(Object.entries(d.series ?? {}).map(([k, v]) => [k, v.length])),
    exportRows: d.exportRows?.length ?? 'fetch-failed',
    rollingLogs: d.rollingLogs?.length ?? 'fetch-failed'
  })
  process.stdout.write(`抓取耗时: ${Date.now() - t0}ms | 结果: ${data ? JSON.stringify(summarize(data), null, 1) : 'null'}\n`)
  // 旧 usage/models 兜底明细（滚动 range 口径，非订阅周期）——采集链路已改用
  // exportRows(周/月) + rollingLogs(5h)，这里只作诊断对照，不代表详情页实际数据源。
  for (const [kind, rows] of Object.entries(data?.models ?? {})) {
    if (!rows.length) continue
    process.stdout.write(`${kind} 明细 ${rows.length} 行（滚动 range 口径，非订阅周期）:\n`)
    for (const r of rows.slice(0, 3)) {
      process.stdout.write(`  ${r.model} | $${r.usageUsd.toFixed(4)} | ${r.tokens} tok | ${r.requests} 次\n`)
    }
  }
  for (const [kind, buckets] of Object.entries(data?.series ?? {})) {
    if (!buckets.length) continue
    const head = buckets.slice(0, 2).map((b) => `${b.t}=$${b.cost.toFixed(4)}`)
    // ⚠ 打的是 scrape **原始桶（裁剪前）**：产品快照会再裁到窗口 [startAt, resetAt)。
    //   下一个任务改 `--details-test` 前，这里如实标注，免得把月 29 桶当产品口径。
    process.stdout.write(
      `${kind} 时序 ${buckets.length} 桶（${buckets[0].bucket}，裁剪前）: ${head.join(' · ')}\n`
    )
  }
}
