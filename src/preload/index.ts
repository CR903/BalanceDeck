import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppState,
  SkinInfo,
  ProvidersPayload,
  ProviderPatch,
  AddProviderPayload,
  CatalogEntry,
  OpencodeAuthResponse,
  PetMenuModel,
  PetHitbox,
  RefreshOutcome
} from '../shared/types'
import type { UsagePoint } from '../shared/usage-predict'

const api = {
  getState: (): Promise<AppState> => ipcRenderer.invoke('state:get'),
  onState: (cb: (s: AppState) => void): (() => void) => {
    const l = (_e: unknown, s: AppState): void => cb(s)
    ipcRenderer.on('state:snapshot', l)
    return () => ipcRenderer.removeListener('state:snapshot', l)
  },
  collapse: (): void => ipcRenderer.send('ui:collapse'),
  expand: (): void => ipcRenderer.send('ui:expand'),
  dragStart: (grab?: { x: number; y: number }): void => ipcRenderer.send('ui:drag-start', grab),
  dragEnd: (): void => ipcRenderer.send('ui:drag-end'),
  debugDragState: (): Promise<boolean> => ipcRenderer.invoke('debug:drag-state'),
  refreshNow: (): Promise<RefreshOutcome> => ipcRenderer.invoke('ui:refresh'),
  onCollapsed: (cb: (c: boolean) => void): (() => void) => {
    const l = (_e: unknown, c: boolean): void => cb(c)
    ipcRenderer.on('ui:collapsed', l)
    return () => ipcRenderer.removeListener('ui:collapsed', l)
  },
  /**
   * 主动读一次当前收起态。**启动期必须用它**：主进程的 ui:collapsed 推送早于
   * React useEffect 订阅（实测晚 73ms 订上），只听推送会丢首帧 —— 窗口按收起态
   * 56×56 建，渲染层却画展开卡片，界面看起来「打不开」。推送只管后续变更。
   */
  getCollapsed: (): Promise<boolean> => ipcRenderer.invoke('ui:get-collapsed'),
  /**
   * 主进程「展开灵动岛面板」意图（10-13 R3，托盘左键）：序号单调递增，渲染层消费后
   * 把它清零（见 App 的 onIslandOpenConsumed）。
   *
   * ⚠ 订阅方必须是**常驻的 App**，再以 prop 递给灵动岛 —— 岛随收起/展开挂载卸载，
   *   让岛自己订阅会把「面板当时还在卡片视图」的那次推送整个吞掉，
   *   与 ui:collapsed 启动期丢首帧（getCollapsed 那条注释）是同一类时序洞。
   */
  onIslandOpen: (cb: (seq: number) => void): (() => void) => {
    const l = (_e: unknown, seq: unknown): void => cb(typeof seq === 'number' && Number.isFinite(seq) ? seq : 0)
    ipcRenderer.on('ui:island-open', l)
    return () => ipcRenderer.removeListener('ui:island-open', l)
  },

  // ─── 供应商实例管理 ────────────────────────────────────────────────────────
  listProviders: (): Promise<ProvidersPayload> => ipcRenderer.invoke('providers:list'),
  listCatalog: (): Promise<CatalogEntry[]> => ipcRenderer.invoke('providers:catalog'),
  updateProvider: (patch: ProviderPatch): Promise<ProvidersPayload> =>
    ipcRenderer.invoke('providers:update', patch),
  addProvider: (p: AddProviderPayload): Promise<ProvidersPayload> => ipcRenderer.invoke('providers:add', p),
  removeProvider: (id: string): Promise<ProvidersPayload> => ipcRenderer.invoke('providers:remove', id),
  reorderProviders: (ids: string[]): Promise<ProvidersPayload> => ipcRenderer.invoke('providers:reorder', ids),
  /** 归组：groupId 传空串 = 移出分组（组名是用户自由标签，不校验是否为已存在的组） */
  setInstanceGroup: (id: string, groupId: string): Promise<ProvidersPayload> =>
    ipcRenderer.invoke('providers:setGroup', id, groupId),
  setTrayIcon: (key: string, png1x: string, png2x: string): void =>
    ipcRenderer.send('tray:icon', key, png1x, png2x),
  startOpencodeAuth: (instanceId: string): Promise<OpencodeAuthResponse> =>
    ipcRenderer.invoke('opencode:auth', instanceId),
  cancelOpencodeAuth: (): void => ipcRenderer.send('opencode:auth-cancel'),
  openOpencodeConsole: (instanceId: string): Promise<void> =>
    ipcRenderer.invoke('opencode:open-console', instanceId),
  getExtras: (keys: string[]): Promise<Record<string, string>> => ipcRenderer.invoke('extras:get', keys),
  setExtras: (patch: Record<string, string>): Promise<void> => ipcRenderer.invoke('extras:set', patch),

  // ─── TTS 自定义服务密钥（加密存储，不走上面的 getExtras/setExtras）─────────
  /** 写入某个 TTS 服务的认证 token（空串 = 删除）；主进程落 items（密文），非 extras */
  setTtsSecret: (id: string, value: string): Promise<void> =>
    ipcRenderer.invoke('tts:setSecret', id, value),
  /**
   * 是否配置过认证 token。**只有布尔过进程**（FR6）：明文取回来给渲染层拼 Authorization
   * 头是本任务下线的旧行为 —— 请求已搬进主进程，拼头也归主进程。
   */
  ttsHasSecret: (id: string): Promise<boolean> => ipcRenderer.invoke('tts:hasSecret', id),

  // ─── TTS 出网（渲染层 CSP 禁止外连，播报只能从主进程走）───────────────────
  /**
   * 让主进程向用户配置的 TTS 服务发一次请求，回传**音频字节**。
   *
   * 失败 reject 一个 `message` 就是原因码的 Error（Electron IPC 只透传 message，
   * 所以码必须写进 message）：`TTS_UNREACHABLE`（DNS/连接/超时）、
   * `TTS_HTTP_<n>`（服务返回非 2xx）。渲染层 `speechOut.ts` 据此决定重不重试。
   */
  ttsSpeak: (req: { url: string; headers: Record<string, string>; body: string }): Promise<ArrayBuffer> =>
    ipcRenderer.invoke('tts:speak', req),

  // ─── 系统通知（主进程弹；渲染层只送判定结果与文案）───────────────────────
  /**
   * 弹一条系统通知（macOS 通知中心 / Windows Toast）。
   *
   * 判定在渲染层的 systemNotify.ts（纯函数），弹出必须在主进程：`Notification` 是
   * 主进程 API。返回是否真的弹出去了 —— 载荷不合法（标题/正文为空、档位未知）或系统
   * 不支持时为 false，主进程只记一条日志不抛。
   *
   * ⚠ 载荷形状在这里**只写一份**：渲染层的 `window.api` 类型是从本文件推导的
   *   （api.d.ts 注释：preload 没实现的方法，渲染层连类型都没有），所以这一处与
   *   `NotifyPayload` 结构不兼容时 tsc 会当场报错，而不是等运行时静默失效。
   */
  notifyShow: (payload: {
    id: string
    name: string
    title: string
    body: string
    level: 'warn' | 'high' | 'reset'
  }): Promise<boolean> => ipcRenderer.invoke('notify:show', payload),

  // ─── 用量预测（P0-2）─────────────────────────────────────────────────────
  /**
   * 读回某供应商最近若干天的分窗口用量采样。**只读本机已落盘的快照，不出网**。
   *
   * 返回 `{ 窗口名: UsagePoint[] }`；没有历史时是空对象（不是 null —— 渲染层
   * 据此「不显示」，而不是当成一次失败）。
   */
  usagePredict: (providerId: string, days: number, now: number): Promise<Record<string, UsagePoint[]>> =>
    ipcRenderer.invoke('usage:predict', providerId, days, now),

  /**
   * 改本地快照保留期并立即裁剪。
   *
   * ⚠ 走**专用通道**而不是 `setExtras`：extras:set 见到非 `ui:` 键就 refreshNow()
   *   触发全量重采集（ipc.ts 的那段），而保留期由主进程自己持有（shared/usage-predict
   *   的 PREDICT_KEYS 记了这条分界）。
   */
  usageSetRetention: (days: number): Promise<boolean> =>
    ipcRenderer.invoke('usage:setRetention', days),

  // ─── 测试观测点（仅 --uitest 时主进程侧注册）──────────────────────────────
  debugPush: (snapshots: unknown, offline?: boolean): Promise<void> =>
    ipcRenderer.invoke('debug:push', snapshots, offline === true),
  debugTrayTitle: (): Promise<string> => ipcRenderer.invoke('debug:tray-title'),
  /** 托盘交互模式：macOS 应为 click-toggle（左键直接显隐，右键菜单） */
  debugTrayMode: (): Promise<string> => ipcRenderer.invoke('debug:tray-mode'),
  /**
   * 托盘图标等级与状态点形状。**macOS 上托盘图标是 template image，RGB 被系统丢弃**，
   * 所以图标的等级信号无法从画面上验证 —— 只能由主进程把这个值回传。
   */
  debugTrayImage: (): Promise<{ level: string; shape: string; iconKey: string }> =>
    ipcRenderer.invoke('debug:tray-image'),
  /**
   * 托盘左键展开入口（10-13 R3）：调用**真实**入口（主进程 QA 门内注册）并回传观测点
   * （openedByTray / seq / collapsed / visible）；窗口几何由 uitest 在主进程侧直读。
   */
  debugTrayExpand: (): Promise<{
    openedByTray: boolean
    seq: number
    collapsed: boolean
    visible: boolean
    island: { x: number; y: number } | null
  }> => ipcRenderer.invoke('debug:tray-expand'),

  // ─── 皮肤 ──────────────────────────────────────────────────────────────────
  listSkins: (): Promise<SkinInfo[]> => ipcRenderer.invoke('skins:list'),
  getSkinCss: (id: string): Promise<string | null> => ipcRenderer.invoke('skins:css', id),
  currentSkin: (): Promise<string> => ipcRenderer.invoke('skins:current'),
  openSkinMenu: (): void => ipcRenderer.send('skins:openMenu'),
  setSkin: (id: string): void => ipcRenderer.send('skins:set', id),
  onSkin: (cb: (id: string) => void): (() => void) => {
    const l = (_e: unknown, id: string): void => cb(id)
    ipcRenderer.on('ui:skin', l)
    return () => ipcRenderer.removeListener('ui:skin', l)
  },

  // ─── 系统 ──────────────────────────────────────────────────────────────────
  getAutostart: (): Promise<boolean> => ipcRenderer.invoke('autostart:get'),
  setAutostart: (open: boolean): Promise<boolean> => ipcRenderer.invoke('autostart:set', open),
  /** 系统登录项里是否残留本应用（本开关无法移除，需用户手动清理） */
  hasForeignLoginItem: (): Promise<boolean> => ipcRenderer.invoke('autostart:foreign'),

  // ─── 收起态 2D 小水球悬浮球 ──────────────────────────────────────────────
  /** 右键菜单：把菜单模型交给主进程弹原生菜单，回传选中项 id（未选中返回 null） */
  petMenu: (model: PetMenuModel): Promise<string | null> => ipcRenderer.invoke('pet:menu', model),
  /** 总在最前开关 */
  setAlwaysOnTop: (on: boolean): void => ipcRenderer.send('ui:always-on-top', on !== false),
  /** 贴边自动隐藏开关（缺省开；关掉即回现行行为） */
  setDockHide: (on: boolean): void => ipcRenderer.send('ui:dock-hide', on !== false),
  /** prefers-reduced-motion 上报（主进程据此跳过隐藏动画，计时保留） */
  setReducedMotion: (on: boolean): void => ipcRenderer.send('ui:reduced-motion', on === true),
  /** 痕迹点击（无 hover 设备）：直接滑出 */
  dockReveal: (): void => ipcRenderer.send('dock:reveal'),
  /** 隐藏态变化（主进程推）：true = 已藏到只剩痕迹，此时点击走唤出而非展开 */
  onDockHidden: (cb: (hidden: boolean) => void): (() => void) => {
    const l = (_e: unknown, hidden: boolean): void => cb(hidden === true)
    ipcRenderer.on('dock:hidden', l)
    return () => ipcRenderer.removeListener('dock:hidden', l)
  },
  /**
   * 流体相位（主进程推）：edge-visible | absorbing | hidden | revealing。
   * 渲染层只切 CSS 类、不算几何（几何唯一来源仍是 shared/dock-hide + shared/fluid）。
   * 载荷逐字段复验：相位不在四项内就按 edge-visible 画整球（默认安全态）。
   */
  onDockFluid: (cb: (phase: string, edge: string | null) => void): (() => void) => {
    const l = (_e: unknown, v: unknown): void => {
      const o = (v ?? {}) as { phase?: unknown; edge?: unknown }
      cb(typeof o.phase === 'string' ? o.phase : 'edge-visible',
        o.edge === 'left' || o.edge === 'right' || o.edge === 'top' || o.edge === 'bottom' ? o.edge : null)
    }
    ipcRenderer.on('dock:fluid', l)
    return () => ipcRenderer.removeListener('dock:fluid', l)
  },
  /** 命中框（窗口内 CSS 像素）：主体以外的区域由主进程设为鼠标穿透 */
  setPetHitbox: (rect: PetHitbox): void => ipcRenderer.send('pet:hitbox', rect),
  /** 测试观测点：穿透/光标轮询状态（仅测试模式注册） */
  debugPetState: (): Promise<{
    ignore: boolean
    collapsed: boolean
    /** 光标轮询是否在跑（= 收起态） */
    roaming: boolean
    shadow: boolean
    alwaysOnTop: boolean
  }> =>
    ipcRenderer.invoke('debug:pet-state'),
  /** 测试观测点：设置置顶（仅测试模式注册） */
  debugSetTop: (on: boolean): Promise<{ alwaysOnTop: boolean }> =>
    ipcRenderer.invoke('debug:set-top', on),
  /** 测试观测点：贴边隐藏状态机（仅测试模式注册） */
  debugDockState: (): Promise<{ phase: string; edge: string | null; hidden: boolean }> =>
    ipcRenderer.invoke('debug:dock-state'),
  /** 测试驱动：摆到指定边沿并走真实 dragStop 路径（仅测试模式注册） */
  debugDockEdge: (edge: string): Promise<{ docked: { x: number; y: number }; phase: string; edge: string | null; hidden: boolean }> =>
    ipcRenderer.invoke('debug:dock-edge', edge),
  /** 测试驱动：喂一次光标命中翻转（仅测试模式注册） */
  debugDockCursor: (over: boolean): Promise<{ phase: string; edge: string | null; hidden: boolean }> =>
    ipcRenderer.invoke('debug:dock-cursor', over),
  /** 测试冻结真光标翻转（仅测试模式注册；dock 段防真光标停在痕迹条上唤回） */
  debugDockFreeze: (frozen: boolean): Promise<{ phase: string; edge: string | null; hidden: boolean }> =>
    ipcRenderer.invoke('debug:dock-freeze', frozen),
  /** 测试冻结流体相位推送（仅测试模式注册；shots 取帧用） */
  debugDockFluidFreeze: (frozen: boolean): Promise<{ phase: string; edge: string | null; hidden: boolean }> =>
    ipcRenderer.invoke('debug:dock-fluid-freeze', frozen),
  /** 光标是否悬停在球上（主进程轮询回传） */
  onPetCursor: (cb: (over: boolean) => void): (() => void) => {
    const l = (_e: unknown, over: boolean): void => cb(over)
    ipcRenderer.on('pet:cursor', l)
    return () => ipcRenderer.removeListener('pet:cursor', l)
  }
}

contextBridge.exposeInMainWorld('api', api)

export type Api = typeof api
