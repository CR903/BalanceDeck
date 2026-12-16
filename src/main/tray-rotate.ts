import type { ProviderSnapshot } from '../shared/types'
import type { Level } from '../shared/levels'
import { trayLevel } from './tray-badge'

// ═══════════════════════════════════════════════════════════════════════════════
// 托盘（状态栏）轮换的纯逻辑
//
// 为什么独立成模块：tray.ts 本身 import electron，loadTs 加载不了；
// 而「轮换集合 / 索引对账 / 步进 / 同源选取」全是纯计算，必须能单测。
// 主进程只负责把这里的结果落到 setTitle / setImage / currentBadge 上。
//
// 一条硬规则：**标题、图标、状态点等级只能来自同一个快照**。
// 各取各的（例如标题取第一位、等级取全局最严重）就会出现「A 的图标 + B 的数字」。
// ═══════════════════════════════════════════════════════════════════════════════

/** 轮换间隔（与悬浮球轮播一致） */
export const TRAY_ROTATE_MS = 6000

/**
 * 轮换集合 = 有可展示数据的供应商（`status==='ok'` 且至少一个窗口），
 * 保持快照顺序（= 卡片顺序 = 用户拖拽的优先级）。
 *
 * 一个都没有时只留第一位：此时没有可轮换的东西，让标题保持现状（不显示假数据），
 * 而不是在若干空串之间闪。空列表 → 空集合。
 */
export function rotationIds(snapshots: ProviderSnapshot[]): string[] {
  const withData = snapshots.filter((s) => s.status === 'ok' && s.windows.length > 0).map((s) => s.id)
  if (withData.length > 0) return withData
  const first = snapshots[0]
  return first ? [first.id] : []
}

/**
 * 刷新 / 拖拽排序后对账：
 *   · 当前 id 仍在集合里 → 索引跟随它（不跳回第一位）
 *   · 当前 id 消失（被删 / 禁用 / 变成无数据）→ 回 0
 * 集合没变时索引原样返回。
 */
export function reconcileRotationIndex(prevIds: string[], prevIndex: number, nextIds: string[]): number {
  const currentId = prevIds[prevIndex]
  if (currentId === undefined) return 0
  const next = nextIds.indexOf(currentId)
  return next >= 0 ? next : 0
}

/** 下一秒。长度 ≤ 1 时恒为 0（单供应商不轮换、不闪烁） */
export function advanceRotationIndex(index: number, length: number): number {
  if (length <= 1) return 0
  return (index + 1) % length
}

/**
 * 当前该展示谁：id / mark / level **全部来自同一个快照**。
 *
 * level 只对选中的那一个调用 `trayLevel([s])` —— 拿全量列表算等级会让
 * 「标题是 A、等级是全局最严重的 B」重新出现。
 */
export function traySelectionAt(
  snapshots: ProviderSnapshot[],
  ids: string[],
  index: number
): { id: string; mark?: string; level: Level } {
  const id = ids[index] ?? ids[0]
  const s = snapshots.find((x) => x.id === id)
  if (!s) return { id: '', level: 'ok' }
  return { id: s.id, mark: s.mark, level: trayLevel([s]) }
}
