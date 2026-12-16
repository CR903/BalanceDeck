import { Tray, Menu, nativeImage, app } from 'electron'
import { join } from 'path'
import type { ProviderSnapshot } from '../shared/types'
import { formatPercent, windowPercent } from '../shared/percent'
import { compactAmount, providerSummary, qualitySuffix, shortWindowLabel, trayTitle } from '../shared/tray-text'
import type { Level } from '../shared/levels'
import { badgeOf, paintBadge, trayIconKey, type BadgeShape } from './tray-badge'
import {
  TRAY_ROTATE_MS,
  advanceRotationIndex,
  reconcileRotationIndex,
  rotationIds,
  traySelectionAt
} from './tray-rotate'

// ═══════════════════════════════════════════════════════════════════════════════
// 托盘（状态栏）
//
// 标题文案与主供应商选择逻辑在 `src/shared/tray-text.ts`（纯函数、可测试）：
//   · 多窗口 → `5H 2.7% W 51.9% M 67.9%`（logo 由渲染层栅格化后送来）
//   · 单窗口余额 → `$12.34`
//   · 离线 / 缓存数据 → 前缀 ⚠
// 等级信号有两处，判的是同一个数（见 shared/levels.ts）：
//   · macOS 标题文字的 ANSI 颜色（8 色，无橙）
//   · 图标右下角的状态点（灰度分层；Windows 没有标题，这是它唯一的信号载体）
// ═══════════════════════════════════════════════════════════════════════════════

let tray: Tray | null = null
let toggleFn: () => void = () => {}
let lastTitle = ''
let contextMenu: Menu | null = null
const iconCache = new Map<string, Electron.NativeImage>()

/** 渲染层送来的全部供应商 logo（mark → 原始 PNG）。轮换时按 mark 取，缺了保留旧图标 */
const iconData = new Map<string, { png1x: string; png2x: string }>()
/** 当前等级与它对应的状态点形状（形状由 renderTray 推进，观测点要报等级本身） */
let currentLevel: Level = 'ok'
let currentBadge: BadgeShape = 'none'
/** 真正落到托盘上的那份 = `${原始key}#${形状}`，两个都没变才跳过（避免状态栏闪烁） */
let appliedIconKey = ''
/** 最近一次真正设到托盘上的 mark（观测点用） */
let currentIconKey = ''
let currentImage: Electron.NativeImage | null = null

/** 最近一次推送的快照 / 离线态：轮换定时器每次重画都要用最新的一份 */
let lastSnapshots: ProviderSnapshot[] = []
let lastOffline = false
/** 轮换集合与索引：顺序 = 卡片顺序（用户拖拽排序即优先级），只含可展示的供应商 */
let rotateIds: string[] = []
let rotateIndex = 0
let rotateTimer: NodeJS.Timeout | null = null

function defaultIconPath(): string {
  const name = process.platform === 'win32' ? 'tray.ico' : 'trayTemplate.png'
  const base = app.isPackaged ? join(process.resourcesPath, 'build') : join(__dirname, '../../build')
  return join(base, name)
}

export function createTray(onToggle: () => void, onRefresh: () => void, onLeftClick?: () => void): Tray {
  toggleFn = onToggle
  const icon = nativeImage.createFromPath(defaultIconPath())
  if (process.platform === 'darwin') {
    icon.setTemplateImage(true)
  }
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon)
  tray.setToolTip('BalanceDeck 余额板')
  // 左键点击 → macOS：展开灵动岛面板（10-13 R3：点状态栏 = 顶部居中的展开卡片，
  // 再点一次隐藏）。**菜单项仍走 onToggle 的纯显隐** —— 右键菜单「显示 / 隐藏悬浮卡片」
  // 的现有行为按 PRD 保持不变，两条入口就此分工，别把新逻辑顺手塞给菜单。
  // 非 macOS 保持 setContextMenu 现状（PRD Out of Scope：不改那边的左键行为）。
  const leftClick = process.platform === 'darwin' && onLeftClick ? onLeftClick : onToggle
  tray.on('click', () => leftClick())
  if (process.platform === 'darwin') {
    // ⚠️ macOS 上 setContextMenu 会让菜单抢占左键点击（click 事件不再触发），
    // 表现为"点击状态栏只弹菜单、面板要再从菜单里点一次"。
    // 因此 macOS 只在右键时弹出菜单；左键保持显隐切换（见 rebuildMenu）。
    tray.on('right-click', () => {
      if (tray && contextMenu) tray.popUpContextMenu(contextMenu)
    })
  }
  rebuildMenu(onRefresh)
  // 状态栏每 6 秒轮换到下一位有数据的供应商（与悬浮球一致）。
  // 单供应商时 advance 恒为 0，不会闪烁；集合由 updateTray 对账维护。
  if (rotateTimer) clearInterval(rotateTimer)
  rotateTimer = setInterval(() => {
    if (rotateIds.length <= 1) return
    rotateIndex = advanceRotationIndex(rotateIndex, rotateIds.length)
    renderTray()
  }, TRAY_ROTATE_MS)
  // 不阻止进程退出：托盘刷新是 UI 的附属物，不该成为最后一个句柄
  rotateTimer.unref()
  return tray
}

function buildMenu(onRefresh: () => void): Menu {
  return Menu.buildFromTemplate([
    { label: '显示 / 隐藏悬浮卡片', click: () => toggleFn() },
    { label: '立即刷新', click: () => onRefresh() },
    { type: 'separator' },
    { label: '退出 BalanceDeck', click: () => app.quit() }
  ])
}

export function rebuildMenu(onRefresh: () => void): void {
  if (!tray) return
  contextMenu = buildMenu(onRefresh)
  // macOS 的菜单在右键时手动弹出，不调 setContextMenu（否则左键会被菜单吃掉）
  if (process.platform !== 'darwin') tray.setContextMenu(contextMenu)
}

/** 测试观测点：托盘交互模式（macOS 必须为 click-toggle，回归"点击不显隐"） */
export function trayInteractionMode(): 'click-toggle' | 'context-menu' {
  return process.platform === 'darwin' ? 'click-toggle' : 'context-menu'
}

/**
 * 托盘图标：渲染层用 canvas 把供应商 logo 画成 template PNG（黑 + alpha）后送来。
 *
 * 每份图标按 **mark** 存进 map（不是只留当前一份）：状态栏在多家供应商之间轮换，
 * 轮换时不能再等一次 IPC。key 用于去重（同一 mark + 同一状态点不重复设置，避免闪烁）。
 *
 * ⚠ 去重键必须**把状态点形状并进去**：等级变了但 logo 还是同一个 mark，
 *   只按原始 key 去重会把换级后的图标整个吞掉（状态点永远停在旧等级）。
 *   所以原始 key 与形状分开记，形状由 renderTray 推进 —— 谁先到都能收敛。
 */
export function setTrayIcon(mark: string, png1x: string, png2x: string): void {
  if (!tray) return
  if (!mark) return
  iconData.set(mark, { png1x, png2x })
  // 只有当前轮换到的那一位需要立刻重画；其余先存着，轮到它时再取
  if (mark === selection().mark) applyTrayIcon(mark)
}

/** 当前轮换选中的那一位：标题 / 图标 / 等级的唯一来源 */
function selection(): { id: string; mark?: string; level: Level } {
  return traySelectionAt(lastSnapshots, rotateIds, rotateIndex)
}

/** 状态点叠到 logo 上：返回加了点的 BGRA 位图（template 图标只有 alpha 生效） */
function badgeBuffer(dataURL: string, size: number, shape: BadgeShape): Buffer | null {
  const base = nativeImage.createFromDataURL(dataURL)
  if (base.isEmpty()) return null
  const bgra = base.resize({ width: size, height: size, quality: 'best' }).toBitmap()
  if (bgra.length < size * size * 4) return null
  if (!paintBadge(bgra, size, shape)) return null
  return bgra
}

/**
 * 把某个 mark 的图标按当前等级画好并设到托盘上。原始 key 与形状**任一**变了才动手。
 * 两份 representation（1x 22 / 2x 44）各自从自己的 dataURL 出发 ——
 * 走 nativeImage.resize 会从高分那份缩下来，logo 会糊。
 *
 * 图标还没送到时**直接返回**：保留托盘上的旧图标，绝不置空
 * （轮换先到、IPC 后到是常态；置空会看到状态栏闪一下空白）。
 */
function applyTrayIcon(mark: string): void {
  if (!tray) return
  const raw = iconData.get(mark)
  if (!raw) return
  const cacheKey = trayIconKey(mark, currentBadge)
  if (cacheKey === appliedIconKey) return
  const cached = iconCache.get(cacheKey)
  if (cached) {
    currentIconKey = mark
    currentImage = cached
    appliedIconKey = cacheKey
    tray.setImage(cached)
    return
  }
  // 'none'（ok 档）走原路径：同一个对象、同一份字节 —— 正常用量不该看到任何变化
  const plain = nativeImage.createEmpty()
  if (raw.png1x) {
    plain.addRepresentation({ scaleFactor: 1, width: 22, height: 22, dataURL: raw.png1x })
  }
  if (raw.png2x) {
    plain.addRepresentation({ scaleFactor: 2, width: 44, height: 44, dataURL: raw.png2x })
  }
  if (plain.isEmpty()) return
  let img = plain
  if (currentBadge !== 'none') {
    const marked = nativeImage.createEmpty()
    let ok = false
    const reps: [number, number, string][] = [[1, 22, raw.png1x], [2, 44, raw.png2x]]
    for (const [scaleFactor, size, dataURL] of reps) {
      if (!dataURL) continue
      const buf = badgeBuffer(dataURL, size, currentBadge)
      if (!buf) continue
      marked.addRepresentation({ scaleFactor, width: size, height: size, buffer: buf })
      ok = true
    }
    // 画失败就退回未加点的图：状态点是增值信号，logo 本体才是主体
    if (ok && !marked.isEmpty()) img = marked
  }
  if (process.platform === 'darwin') img.setTemplateImage(true)
  iconCache.set(cacheKey, img)
  currentIconKey = mark
  currentImage = img
  appliedIconKey = cacheKey
  tray.setImage(img)
}

/**
 * 重画状态栏：标题、等级、状态点、图标**全部来自同一个选中项**。
 *
 * 这是「A 的图标 + B 的数字」唯一的防线：任何一处另取数据源都会让两处信号打架。
 */
function renderTray(): void {
  if (!tray) return
  const sel = selection()
  const current = lastSnapshots.find((s) => s.id === sel.id)
  // 标题三平台都记（Windows 没有 setTitle，但 debug 观测不该依赖平台）
  lastTitle = trayTitle(current ? [current] : [], lastOffline)
  if (process.platform === 'darwin') {
    tray.setTitle(lastTitle, { fontType: 'monospacedDigit' })
  }
  // ⚠ `currentLevel` 无条件更新：`trayBadgeInfo()` 报的就是它。
  //   `applyTrayIcon` 只在形状/ mark 真的变了时才动手 —— 它自己按 appliedIconKey 去重。
  currentLevel = sel.level
  currentBadge = badgeOf(sel.level)
  applyTrayIcon(sel.mark ?? '')
}

/** tooltip 列全部供应商的完整明细（轮换只影响标题与图标，不改变这里） */
function updateTooltip(): void {
  if (!tray) return
  const lines: string[] = []
  for (const s of lastSnapshots) {
    if (s.status === 'ok' && s.windows.length) {
      const detail =
        s.windows.length > 1
          ? s.windows
              .map((w) => {
                const p = windowPercent(w)
                return `${shortWindowLabel(w.name)} ${p != null ? formatPercent(p) : compactAmount(w)}`
              })
              .join('  ')
          : providerSummary(s)
      lines.push(`${s.name}${qualitySuffix(s)}: ${detail}`)
    } else if (s.status === 'error') {
      lines.push(`${s.name}: 出错（${s.degradedReason ?? s.detail ?? ''}）`)
    } else if (s.status === 'nodata') {
      lines.push(`${s.name}: 未配置`)
    } else {
      lines.push(`${s.name}: 无数据`)
    }
  }
  if (lastOffline) lines.unshift('⚠ 网络不可用，显示的是最后一次成功获取的数据')
  tray.setToolTip(`BalanceDeck\n${lines.join('\n')}`)
}

export function updateTray(snapshots: ProviderSnapshot[], meta?: { offline?: boolean }): void {
  if (!tray) return
  lastSnapshots = snapshots
  lastOffline = !!meta?.offline
  const nextIds = rotationIds(snapshots)
  // 先对账再替换：当前 id 仍在集合里就跟随它（刷新 / 拖拽排序不跳回第一位），
  // 消失（删除 / 禁用 / 变成无数据）才回 0。
  rotateIndex = reconcileRotationIndex(rotateIds, rotateIndex, nextIds)
  rotateIds = nextIds
  renderTray()
  updateTooltip()
}

/** 测试观测点：最近一次计算的托盘标题（渲染层读不到，只能由主进程回传） */
export function currentTrayTitle(): string {
  return lastTitle
}

/** 测试观测点：托盘图标状态（验证渲染层 → canvas → nativeImage 链路是否真的生效） */
export function trayImageInfo(): { empty: boolean; size: string; iconKey: string } {
  const img = currentImage
  return {
    empty: !img || img.isEmpty(),
    size: img ? `${img.getSize().width}x${img.getSize().height}` : '-',
    iconKey: currentIconKey
  }
}

/**
 * 测试观测点：图标等级与状态点形状。
 *
 * 为什么单开一条通道（`trayImageInfo` 只被 --smoke 用）：图标分层是本任务的核心交付物，
 * 模板图标的颜色在 macOS 上**根本不可见**（RGB 被系统丢弃），等级只能靠这个返回值
 * 证明真的落到图上了 —— 少了它就只剩「逻辑测了、界面没人验证」。
 * `iconKey` 带 `#形状` 后缀：换级时它必须变，不变就说明去重把新图标吞了。
 */
export function trayBadgeInfo(): { level: Level; shape: BadgeShape; iconKey: string } {
  return { level: currentLevel, shape: currentBadge, iconKey: appliedIconKey }
}
