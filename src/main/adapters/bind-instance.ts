import type { ProviderAdapter, CollectContext } from './types'
import type { ProviderInstance, ProviderSnapshot } from '../../shared/types'
import { identityOf, type Identity } from './engine'

// ═══════════════════════════════════════════════════════════════════════════════
// 实例绑定：把「代码实现的基础适配器」绑定到某个供应商实例
//
// 代码适配器（opencode / claude / codex / copilot / minimax / qwen / volc）的基座只知道
// 自己的协议 id，不知道用户添加的是哪一条实例。这里补上四件事：
//   1. 凭据查找从「基座固定 id」重定向到「实例 id」（同一预设可多实例，各自 key）
//   2. OpenCode 的「全局单例」凭据重定向到实例命名空间（cookie / workspace / active /
//      多 key 包）—— 多实例时**切断**旧全局回退，见 allowLegacyGlobal
//   3. Base URL 覆盖读取实例配置
//   4. 快照身份换成实例身份（id/name/kind/builtin/mark）—— 铸造要求的身份必须为真，
//      所以这一步在**快照**上重盖，而不只是在适配器字段上
//
// 单独成模块而不是留在 ./index：index 还要 import ../providers（→ electron），
// 而这里只依赖接缝声明与引擎 —— 于是实例绑定也能进单元测试（黄金样本 N 节）。
// ═══════════════════════════════════════════════════════════════════════════════

export interface BindOptions {
  /**
   * 是否允许回退到旧版全局凭据。缺省 true（保持既有调用方与单实例行为）。
   * 采集侧的判据见 allowLegacyGlobalFor。
   */
  allowLegacyGlobal?: boolean
}

/**
 * 同协议实例数决定能否回退旧全局凭据：
 *   1 个实例 → 允许（升级后不重新授权也能继续用旧 cookie / workspace / 分区）
 *   多个实例 → 禁止（A 的旧会话绝不能出现在 B 的数字里）
 *
 * **判据只看实例数，不看启用状态**：启用/禁用切换不该突然改变凭据归属。
 * 采集层（./index）与设置页（providers.instanceInfo）共用这一处。
 */
export function allowLegacyGlobalFor(protocol: string, instances: { protocol: string }[]): boolean {
  return instances.filter((x) => x.protocol === protocol).length <= 1
}

export function bindInstance(base: ProviderAdapter, inst: ProviderInstance, opts?: BindOptions): ProviderAdapter {
  const baseId = base.id
  // `!== false` 而不是 `!!`：不传 opts 时保持旧行为（允许回退）
  const allowLegacy = opts?.allowLegacyGlobal !== false
  const identity: Identity = {
    id: inst.id,
    name: inst.name,
    kind: inst.kind,
    builtin: inst.builtin,
    // 图标 key：内置用预设 id，自定义用协议 id
    mark: inst.presetId || inst.protocol
  }

  return {
    ...identity,

    async collect(ctx: CollectContext): Promise<ProviderSnapshot> {
      const scoped: CollectContext = {
        now: ctx.now,
        // 出网能力原样透传：绑定实例身份不该碰「怎么出网」
        request: ctx.request,
        // 适配器据此得知「我是谁、能不能回退」；只有本层填写。
        credentialScope: { instanceId: inst.id, allowLegacyGlobal: allowLegacy },
        getKey: async (id) => {
          // 基座请求自己的 id → 用实例凭据
          if (id === baseId) return ctx.getKey(inst.id)
          // OpenCode 控制台 cookie：实例命名空间优先
          if (id === 'opencodeCookie') {
            const own = await ctx.getKey(`${inst.id}:opencodeCookie`)
            if (own) return own
            return allowLegacy ? ctx.getKey('opencodeCookie') : null
          }
          // OpenCode 多 Key 场景：实例 key 包装为单元素数组。
          // 多实例时**绝不**落到全局 opencodeKeys 数组（那是所有实例共享的旧凭据）。
          if (id === 'opencodeKeys') {
            const own = await ctx.getKey(inst.id)
            if (own) return JSON.stringify([own])
            return allowLegacy ? ctx.getKey('opencodeKeys') : null
          }
          return ctx.getKey(id)
        },
        getExtra: async (k) => {
          // 基座读取 baseUrl:<baseId> → 实例覆盖优先
          if (k === `baseUrl:${baseId}`) {
            const override = await ctx.getExtra(`provider:${inst.id}:baseUrl`)
            if (override) return override
            if (inst.baseUrl && !inst.presetId) return inst.baseUrl
            return ctx.getExtra(k)
          }
          // OpenCode 的 workspace / 当前账号索引：同样是实例私有
          if (k === 'opencodeWorkspaceId' || k === 'opencodeActive') {
            const own = await ctx.getExtra(`provider:${inst.id}:${k}`)
            if (own) return own
            return allowLegacy ? ctx.getExtra(k) : null
          }
          return ctx.getExtra(k)
        },
        // setKey 必须透传：cookie 自愈（opencode.ts 里服务端轮换后静默回写）靠它。
        // 旧实现漏了这一项，于是自愈代码在任何代码适配器上都不执行。
        // cookie 的自愈**只写实例命名空间**，永不覆盖旧全局键（否则会污染别的实例）。
        setKey: ctx.setKey
          ? async (id, v) => {
              if (id === 'opencodeCookie') return ctx.setKey?.(`${inst.id}:opencodeCookie`, v)
              return ctx.setKey?.(id, v)
            }
          : undefined
      }
      const s = await base.collect(scoped)
      // 身份以实例为准（基座不知道用户加的是哪一条实例）
      return { ...s, ...identityOf(identity) }
    }
  }
}
