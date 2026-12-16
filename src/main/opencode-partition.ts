// ═══════════════════════════════════════════════════════════════════════════════
// OpenCode 授权分区的命名规则
//
// 为什么每个实例要一个分区：控制台的 session cookie 由服务端**每次响应**轮换，
// 而 Electron 分区是浏览器会话的唯一持有者。两个实例共用一个分区时，谁的请求后到
// 谁就把 cookie 覆盖掉，另一个实例下次必然 401（症状是「刚授权就失效」）。
//
// 纯函数、不 import electron：分区名会拼进 session.fromPartition，也能被单测。
// ═══════════════════════════════════════════════════════════════════════════════

/** 旧版唯一分区（单实例兼容 / 诊断路径的回退） */
export const LEGACY_AUTH_PARTITION = 'persist:opencode-auth'

/**
 * 实例 id → 授权分区名。没有实例 id 时返回旧分区（历史调用方零改动）。
 *
 * 清洗规则：只留字母、数字、`_`、`-`，其余替换成 `_`。实例 id 形如
 * `inst:lq3abc-def`（含冒号），不清洗会拼出第二个 `:`，Electron 视其为非法分区名。
 */
export function authPartitionFor(instanceId?: string): string {
  if (!instanceId) return LEGACY_AUTH_PARTITION
  return `${LEGACY_AUTH_PARTITION}:${instanceId.replace(/[^A-Za-z0-9_-]/g, '_')}`
}
