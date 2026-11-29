# BalanceDeck 任务看板

> 配合 DESIGN.md 路线图使用。完成一项就把 `[ ]` 改 `[x]` 并注明日期。

## M1 核心可用（已完成 ✅ 2026-09-06）

- [x] Electron 37 + electron-vite + React 脚手架（版本经 macOS 12 兼容性实测锁定）
- [x] 悬浮卡片窗口：无边框/透明/置顶/可拖动/位置持久化/收起小圆点
- [x] 托盘：macOS 菜单栏显示 5h 百分比，点击切换显隐，右键菜单
- [x] OpenCode Go 适配器（node:sqlite 只读解析 opencode.db，5h 块 + 周/月窗口）
- [x] DeepSeek / Kimi / 智谱 / MiniMax 余额适配器（MiniMax 含新旧接口回退）
- [x] 凭据：safeStorage 密钥链 + 环境变量自动扫描 + 卡片内最小设置面板
- [x] 采集调度：plan 类 60s / balance 类 300s，IPC 推送
- [x] 默认 aero 毛玻璃皮肤 + 4 套备用皮肤 CSS
- [x] 图标生成脚本（纯 JS PNG/ICO 编码，无外部依赖）
- [x] 验证：typecheck / build / --smoke（含渲染进程存活检测）/ dist:mac / dist:win 全部通过

## M2 补全（已完成 ✅ 2026-09-13）

- [x] Claude Code / Codex / Copilot 适配器（算法见 DESIGN.md §4.1）
- [x] 通义千问（阿里云 BSS QueryAccountBalance 签名）、硅基流动、火山方舟适配器
- [x] 皮肤切换 UI（右键菜单 + 设置页）+ userData/skins 外部皮肤加载
- [x] 设置页：供应商增删改（内置 + 自定义）、刷新频率、开机自启、外观
- [x] 界面全面重设计：主页卡片网格 → 详情页 → 设置页（Apple-like，令牌驱动皮肤）
- [ ] 窗口置顶分级（frequent 点击穿透/全屏可见）与多显示器位置容错

### 早期同步模型重构（2026-09-13 上午）

- [x] **重构同步模型**：`ProviderWindow` 新增 `percent` 字段（0–100，官方 API 直报），UI 优先用它做环形进度图，比 `used/limit` 推算更精确
- [x] **OpenCode Go 适配器重构**：统一 sync 策略——官方 API 返回 `percent` + `resetAt`，本机 db 返回 `cost/tokens`，两者合并填满窗口
- [x] **Claude Code 适配器重构**：使用 `plan-utils.ts` 统一算法，为每个窗口附加 `percent`
- [x] **Codex 适配器重构**：服务端 `rate_limits` 直报 `percent` + `resetAt`；本地 token 兜底
- [x] **Copilot 适配器清理**：unit `'request'` → `'token'` 统一渲染，利用 `percent_remaining` 计算 `percent`
- [x] **UI 统一**：所有展示优先使用 `percent` 字段

## M3 实验性

- [ ] 国内订阅套餐（GLM Coding Plan / Kimi 会员，Cookie 方案，标注实验性）
- [ ] 额度阈值提醒（>80% 弹通知）
- [ ] 皮肤目录 / 主题包导入导出

## 2026-10-03 悬浮球贴边自动隐藏（用户需求）

- [x] **纯函数几何**：`src/shared/dock-hide.ts`（贴边阈值 8px / 痕迹 4px / 隐藏停留 1000ms /
      唤出停留 300ms / 离开重藏 1500ms / 隐藏 300ms easeOut / 唤出 200ms），角落平局按左/右/上/下，
      NaN 与小屏负区间守卫；`scripts/test-dock-hide.mjs` 132 项（阈值/平局/痕迹/reduced-motion/调用形状/落点 abort/平台拒绝各弄坏一次验证红）
- [x] **主进程状态机**：`src/main/dockHide.ts`（三计时器同一时刻最多一把 + 16ms 动画步进，
      与拖拽计时器互斥；动画期光标翻转落定消费；落点校验防半态；macOS 上沿平台拒绝）；`overlay.ts` 只增三处调用（dragStop 尾 / dragStart 头 / 显示器重定位处）
      + 展开收起复位 + 隐藏态命中区覆盖为痕迹条；`state.json` 只增 `dock` 字段
      （注：macOS 可见窗口越菜单栏会被同步夹回，上沿确定性不藏，其余三边正常）
- [x] **开关与无障碍**：`ui:dockHide` 默认开 + 设置页"系统"分区 + 球右键菜单；
      `prefers-reduced-motion` 跳动画留计时；无 hover 点击痕迹唤出
- [x] **测试与文档**：uitest 新增 `dock*` 12 键（debug 通道摆真实窗口，逐条先弄坏验证，
      含四边 sweep；上/下沿被菜单栏/Dock 夹回即干净拒绝，断言"藏则位移精确、拒则无半态、
      至少一边真藏"）；shots 新增 `5g-dock-hidden` / `5h-dock-revealed`；
      `DESIGN.md` §7b + `CONTEXT.md` 词汇
- [x] **验证**：`npm run typecheck` ✓ `npm test` ✓（新增 dock-hide 单测 + structure I/H4 门，均逐条弄坏验证）
      `BD_DOCK_FAST=1 npx electron . --uitest` 171 键 0 fail（dock* 12 键全绿；另做 `detectEdge→null`
      变异轮：恰好隐藏依赖的 6 键红、其余 165 键绿）

- [x] **流体隐藏（路线 A，2026-10-03）**：`src/shared/fluid.ts`（吸入 150/300/80、
      汇聚 400ms、水渍 pill 几何、液位映射、相位映射，`scripts/test-fluid.mjs` 44 项，
      液位取反/水渍镜像各弄坏验证红）+ 主进程 `dockHide.ts` 经 `setPhase` 唯一出口推
      `dock:fluid`（morph 与位移串行：吸入先 morph 后滑、汇聚先滑后 morph 尾；
      reduced-motion / `BD_DOCK_FAST` 跳 morph 走旧路）+ 渲染层 `.petball-goo`
      三元素（渐变球盘 R8 + 双层波浪水满 R9 + 液桥 + 水渍 pill，环/数字在 goo 之外保持 crisp；
      隐藏态暂停波浪；reduced-motion 跳 morph）+ `__bd_fluid_freeze` 取帧
      （`5i-fluid-stretch` / `5j-fluid-bridge` / `5k-fluid-stain`）
      + uitest `dockFluid{Goo,Hidden,Level,Reveal}`（落定态主副同源 + 波浪与填充弧同生同灭）
      + structure J 门（setPhase 唯一出口/渲染层只消费/CSS 降级/E2E 覆盖，均弄坏验证）
      + `DESIGN.md` §7c + `CONTEXT.md` 水渍/液位/流体相位
      （注：slide 基线保留为 reduced-motion 回退路径；macOS 上沿确定性不藏保持注记）
- [x] **线上崩溃修复（744：dockHide 定时器链 Uncaught Exception）**：根因——`hiddenBounds`/
      `peekHitbox` 对非法边回 `undefined`（switch 无 default，类型却写 `Rect`），调用方读
      `to.x` 或把 `undefined`/`NaN` 送进 `setPosition`，抛在无 try/catch 的 16ms 步进/setTimeout
      回调里即主进程对话框。修复——纯函数层非法一律回 `null`（hidden 回 null=不动+idle
      fail-closed，peek 回 null=跳过覆盖 fail-open）；状态机层 `later()` 与动画步进全部
      try/catch + `recoverToIdle`（停一切计时回 idle，`landed()` 校验 + `abortToDocked` 防半态，
      异常 log-once）；`overlay.ts` 注入的 `setPosition` 与 `dockTestToEdge`/`snapBackToWorkArea`
      裸调用加 `Number.isFinite` 守卫（与拖拽定时器既有口径一致；全仓 grep 确认其余
      `win.setPosition`/`setBounds` 均为同步路径、输入有限，无定时器漏网）。单测
      `test-dock-hide.mjs` 用例 27（纯函数 fuzz 72 组无 undefined）/28a（步进抛→idle）/
      28b（计时回调抛→idle）/28c（bounds 不可读→不动），均 `loadTs` 真源码、三轮弄坏重演
      红（纯函数 4 红；去步进守卫/去 later 守卫均直接杀死测试进程，与线上对话框同构）
- [x] **验证（崩溃修复轮，2026-10-03）**：`typecheck` ✓ `npm test` 全绿 ✓ `npm run build` ✓；
      `BD_DOCK_FAST=1 npx electron . --uitest` 175 键 152 ok / 0 fail（dock* 16 键全绿，
      另 23 键为非断言信息值；进程按已知 flake 未自退，键齐 + execErrors 到齐后手动杀）

## 2026-09-06 第二轮优化（用户反馈）

- [x] 界面重设计：参考 iStat 桌面组件风格——染色指标块网格 + 大号百分比 + 粗进度条 + 渐变主按钮；点击指标块展开明细
- [x] 背景虚化：macOS 原生 vibrancy（under-window）+ Windows acrylic，磨砂效果与桌面/背后窗口内容一致
- [x] 小圆点拖拽：主进程光标追踪（16ms 轮询），点击与拖拽按 6px 阈值区分，位置持久化
- [x] 收起态轮播：多供应商时每 5 秒轮换头条指标（用量% 或余额），带供应商名称标签 + 轮播圆点指示
- [x] 供应商启用/禁用开关（设置页，extras `enabled:<id>`，禁用后从展示中移除，随时可再启用）
- [x] OpenCode 多 API Key：设置页 textarea 每行一个（加密存储），可选当前账号；官方 API 调用按 active 顺序自动 failover，来源徽章显示 `账号N(尾号)`
- [x] 双平台安装包重新打包

## 2026-09-06 第三轮：bug 修复 + 界面 v2（用户反馈）

- [x] **修复**：收起小圆点点击不展开 / 假死。两个根因：①重构后标题栏按钮落在 `-webkit-app-region: drag` 区域内，真实点击被吞（CSS 已对 `.icon-btn` 强制 no-drag）；②主进程持久化收起态后，重启时窗口按小尺寸创建但渲染层仍渲染完整卡片（窗口尺寸与视图状态脱节）——加载完成后主进程现在会把收起态推送给渲染层同步。
- [x] **修复**：拖拽误判/不释放——阈值提到 8px + pointer capture + pointercancel 兜底，展开/收起时强制 dragStop。
- [x] **界面 v2**（参考 DiskCleanKit 弹窗风格）：头部徽标+标题+状态行（全部正常/接近限额/出错）+刷新按钮；plan 类供应商渲染为**环形进度仪表**三列网格（$用量与重置时间在环下方）；余额类渲染为横条行；底部渐变主按钮"立即刷新"+ 次级按钮"设置/收起"。
- [x] 渲染层 ErrorBoundary：异常显示"点击重载"，杜绝白屏假死。
- [x] 新增 `--uitest` 无头 UI 自动化：模拟点击/拖拽/刷新/设置流程，断言窗口尺寸与 DOM（13 项断言，含 bug 回归）；`npm run uitest` 可随时回归。
- [x] 双平台安装包重新打包。

## 2026-09-13 第五轮：OpenCode Go 统计口径重构（用户反馈"用量都不对"）

学习参考：[dsh-opencode-go-usage](https://github.com/v587d/dsh-opencode-go-usage)（DSH 插件，cookie 抓取控制台 SSR）

**根因（三个）**：
- [x] **本机 db 读错表**：opencode 1.x 起消息表由 `message` 迁移到 `session_message`（`type='assistant'`，模型位于 `model.providerID`）。旧实现只读 `message`，而该表自 2026-08-13 起已停止写入（392 条 vs 新表 8,850 条）→ 本机 tokens/花费长期失真
- [x] **凭据来源不全**：可用的 API key 存在 opencode.db 的 `credential` 表（`integration_id='opencode'`，`{"type":"key","key":"sk-…"}`），而 `auth.json` 里的旧 key 会 403 EntitlementError。旧实现只读 auth.json → 官方 API 路径整体失败，退化成本机估算
- [x] **口径错误**：官方额度为**所有客户端共享**（OpenCode + DSH + 其他工具），本机 db 只是本机份额。旧实现拿本机 cost 当"官方用量"，导致 percent 与金额自相矛盾（实测 weekly 48% 但本机仅 $0.16）

**重构内容**：
- [x] `loadLocal()` 兼容两代 schema：`session_message` + `message`，按 `(time, cost)` 去重取并集，31 天时间窗
- [x] `resolveKeys()` 三来源合并去重：设置中的多账号（`opencodeKeys`）→ `auth.json` → opencode.db `credential` 表；来源标签显示为 `账号N` / `auth.json(尾号)` / `本机凭据(尾号)`
- [x] `officialWindows()` 改为官方口径：`used = percent × limit`（限额以美元定义：5h $12 / 周 $30 / 月 $60），percent/resetAt 直接采用服务端真值；tokens 取本机同窗口求和（标注"本机"）
- [x] **Cookie 兜底路径**（新增 `opencode-cookie.ts`）：API Key 403/不可用时，抓取 `GET /workspace/<wrk>/go`，解析 `data-slot="usage-item"` 的 percent/reset-time；中英文双语支持；cookie 规范化（定位 `auth=` 段、丢弃 UI 偏好、保留 locale）
- [x] 5h 窗口 percent=0 且 resetsAt≈now+5h → 判定"当前无活跃窗口"，不再显示占位重置时间
- [x] 设置页新增 OpenCode Cookie + Workspace ID 输入（cookie 加密存储，仅回显尾 4 位）
- [x] 环境变量兼容：`OPENCODE_GO_COOKIE` / `OPENCODE_GO_WORKSPACE_ID`
- [x] UI：窗口明细新增"剩余 $X"（余额）与"本机 X.XM tok"（token 用量，明确标注本机口径）
- [x] 测试：`npm run test:ssr`（17 项断言，中英文页面/嵌套 div/登录页/时长短语）+ `npm run verify:opencode`（真实 DB + API 响应验证）

**实测验证**（2026-09-13，与控制台逐项对照）：
- 官方 API：5h 1% → $0.12/$12 ｜ weekly 48% → $14.40/$30 ｜ monthly 66% → $39.60/$60 ✓
- 本机 5h cost $0.14 ≈ 官方 1%×$12=$0.12 ✓ 口径对齐
- 本机 31 天 tokens：155.8M（monthly 窗口），每模型 Top: muse-spark-1.2-contributor / deepseek-v4-pro / deepseek-v4-flash

## 2026-09-13 第六轮：供应商体系重构 + 界面全面重设计（用户需求）

**供应商模型**（新增 `src/main/providers.ts` 注册表）：
- [x] 内置供应商 11 家（`BUILTIN_PROVIDERS` 预设）：coding（OpenCode Go / Claude Code / Codex / Copilot）、token（MiniMax）、balance（DeepSeek / Kimi / 智谱 / 硅基流动 / 千问 / 火山方舟）
- [x] **自定义供应商**：名称（随意填）+ 协议 + API 地址 + Key；**可重复添加**（同一协议多个中转站）；可删除（连带清理凭据与配置）
- [x] 自定义协议目录 9 种：DeepSeek 兼容 / Moonshot 兼容 / 智谱兼容 / 硅基流动（国内·国际）/ OpenRouter / OpenAI 计费 / MiniMax Token Plan / 通用 JSON（宽容解析，直接请求用户填的完整 URL）
- [x] 内置供应商凭据探测扩展：本机文件（Claude/Codex/Copilot）+ OpenCode 三来源（设置多 Key / auth.json / opencode.db credential 表）
- [x] 存储：`extras.customProviders`（JSON）+ `provider:<id>:enabled|baseUrl|name` + `keys[<id>]`（加密）；兼容旧 `enabled:<id>` / `baseUrl:<id>` 键名

**采集层**：
- [x] `buildAdapters(kind)` 每轮动态求值（设置页增删改即时生效）
- [x] `collectAll` 按适配器元数据填充 `kind` / `builtin`
- [x] 调度器：套餐类（coding+token）60s / 余额类 300s，快照按注册表顺序排序

**界面重设计**（Apple-like，令牌驱动）：
- [x] 三视图：主页卡片网格 → 详情页 → 设置页
- [x] 主页：套餐=环形仪表卡（环 + 金额/限额 + 重置倒计时），余额=大号金额卡；空状态引导
- [x] 详情：hero（大环 + 金额 + 剩余 + 重置）+ 用量窗口列表（% / 金额 / 剩余 / 本机 tokens / 数据来源）+ 模型明细表
- [x] 设置：供应商按类别分组 + 状态点语义（灰=禁用/琥珀=未配置/绿=已配置）+ 行内展开编辑 + 虚线「添加提供方 / 添加自定义提供方」
- [x] 设计系统：语义令牌（颜色/圆角/动效）+ 5 套皮肤（令牌覆盖）+ 内联矢量图标（无 emoji）+ `prefers-reduced-motion` 支持
- [x] **修复 CSS 定制属性继承屏障**：`color: var(--fg)` 从 `body` 移到 `.app`（皮肤令牌挂在 `.app`，`body` 会先用 `:root` 值解析并阻断继承）

**测试设施**：
- [x] `npm run shots`（`--shots`）：自动截取主页/详情/设置/自定义表单四张走查图到 `/tmp/balancedeck-shots/`
- [x] `npm run uitest` 更新为新 DOM：新增详情页开合、供应商列表、添加/删除自定义供应商断言（29 项，仅 `dragMoved` 为已知环境限制）

**验证**：typecheck ✓ build ✓ smoke ✓ uitest ✓（29 项）test:ssr ✓（17 项）

## 2026-09-13 第七轮：供应商实例化 + 视觉修复（用户反馈 6 项）

**1–3. 供应商改为「实例」模型**
- [x] 内置预设不再常驻显示：也要通过设置页「添加提供方」显式加入（空列表有引导文案）
- [x] 「添加提供方」目录 = 11 个内置预设（获取方式特殊且常用）+ 9 种自定义协议
- [x] 同一预设**可重复添加**（不同 key / 中转站），可随时删除（连带清理凭据与配置）
- [x] Claude/Codex/Copilot 标记 `singleton`（本机文件型数据源，重复无意义），添加过即从目录消失
- [x] 旧模型自动迁移：首次读取时把「已启用且已配置」的内置供应商转为实例（沿用原 id，凭据零迁移）
- [x] `wrapForInstance()`：把基座适配器的凭据查找重定向到实例 id，同一预设多实例各自独立 key

**4. OpenCode 百分比精度**
- [x] 官方 API 的 `percent` 是整数；真实用量落在 `[pct, pct+1)` 区间
- [x] 用本机 cost（真实用量下限）在区间内细化 `used` → `percent` 带小数，贴近控制台（区间外退回整数下界，不高估）
- [x] SSR 解析器支持小数百分比（`2.8%`），`clampPercent` 保留一位小数
- [x] UI 百分比格式化：整数不带小数、有小数保留一位（`fmtPercent`）

**5. 圆角与白线修复**
- [x] 根因：macOS 用非透明窗口 + 原生 `vibrancy`，磨砂铺满窗口矩形，在 CSS 圆角/圆形之外露出磨砂底与发丝边
- [x] 改为**全平台透明窗口** + CSS `backdrop-filter: blur(30px) saturate(180%)`；形状外完全透明
- [x] 验证：`scripts/png-alpha.py` 检查四角 RGBA alpha 全为 0（无残留、无白线）

**6. 收起态圆点重设计**（参考 ui-ux-pro-max：单 KPI → 环形 gauge + 数值文字）
- [x] 环形仪表 + 环心数值（带小数），环色 = 严重度
- [x] 显示**最接近限额的窗口**（数值与颜色同源，避免错位）
- [x] 多实例按严重度排序后轮播（最需要关注的先出现），底部细圆点指示位置
- [x] 余额类金额紧凑化（`¥500.67` → `¥500`）

**测试**：uitest 新增 `settingsAddPreset` / `settingsRemovePreset`（目录添加→删除内置实例）；`--shots` 新增收起态圆点与窗口圆角特写

## 2026-09-13 第八轮：百分比精度与抖动修复（用户反馈 2 项）

**1. 用量数值抖动（一会一个数）**
- [x] 根因：上一轮的"本机 cost 细化"不可靠 —— 本机 db 只是本机份额，且滚动窗口滑动时求和区间回退 → 数值来回跳
- [x] 移除该细化逻辑；官方 API 的整数 `percent` 本身稳定

**2. 详情比例与官方对不上**
- [x] 查明：**API 只返回整数**（4/50/67），**控制台渲染一位小数**（4.3%/50.2%/67.2%），两者同源、API 是下界
- [x] 精度策略：配了控制台 cookie → 用 cookie 的精确百分比 + API 的精确 `resetsAt`（落在同一整数带内才合并，防串窗）；只有 API → 诚实显示整数
- [x] 设置页 OpenCode 实例的编辑表单新增 **控制台 Cookie + Workspace ID**（cookie 加密存储，回显尾 4 位）
- [x] SSR 解析器支持小数百分比（`2.8%`），`clampPercent` 保留一位小数

**3. 托盘显示无限小数（4.53888625% 之类）**
- [x] 新增 `src/shared/percent.ts`：`formatPercent` / `windowPercent` / `roundPercent` —— **主进程托盘与渲染层共用同一实现**
- [x] 各适配器在写入快照前归一化 percent 到一位小数（源头治理）
- [x] 托盘摘要改为「全部实例里最接近限额的窗口」（不再写死 OpenCode），标题与 tooltip 都用 `formatPercent`
- [x] `npm run test:percent`（21 项断言：无限小数归一化、整数不带小数、边界/异常、clamp）

---

## 2026-09-13 第十一轮：控制台每模型明细 + 两个关键 bug（用户反馈）

**需求**：像控制台「显示详情」那样，在详情页看到**每个窗口**的每模型用量 / 配额 / 比例。

**实现（`src/main/opencode-details.ts`）**：
- [x] 复用授权分区（`persist:opencode-auth`）开隐藏窗口，逐个展开「显示详情」并读取表格
- [x] 抓取三个窗口（5 小时 / 本周 / 本月）的全部模型行，与本机 tokens 按归一化模型名合并
- [x] 快照新增 `modelsByWindow`（key = 窗口名）；详情页每个窗口下渲染可展开的模型表（仿控制台交互）
- [x] 5 分钟缓存 + **非阻塞**（首轮用缓存/后台刷新，不拖慢采集；实测抓取 ~7.5s）

**抓取踩坑（已在代码注释中固化）**：
- 三个窗口**共享一个 expanded 状态**（同时点三个只有最后一个生效）→ 必须逐个展开
- 展开内容渲染在**根级**（不在 `usage-item` 内）→ 需在 document 上取，并用表头文字确认归属
- 水合前点击会被丢弃 → 先留稳定期
- 标签里的空格可能是 NBSP → 用 `\s` 正则匹配

**两个关键 bug（本轮发现并修复）**：
- [x] **调度器空转**：`intervalFor()` 定义了却从未被调用，`.finally(() => scheduleLoop(kind))` 用默认 delay=0 → 循环每 3–5 秒打一次 API（这既导致"用量实时在变"，也在白白消耗配额）。现已显式使用 `intervalFor`，并让首轮立即采集（`scheduleLoop('plan', 0)`）
- [x] **保存的 cookie 永远过期**：服务端在**每次响应**轮换 session cookie（iron-session 行为），保存的副本必然慢一步 → 每次采集都走自愈。现改为**优先使用授权分区的实时 cookie**（分区由浏览器会话自动跟随轮换），保存值仅作手动粘贴场景的兜底

**新增排障工具**：
- `npm run details:test`（`--details-test`）：一次性抓取控制台明细并打印（含耗时与行数）
- `BALANCEDECK_DEBUG=1`：向 `/tmp/balancedeck-scheduler.log` 写调度与 cookie 自愈追踪
- `SMOKE_WAIT_MS=<ms>`：调整 `--smoke` 的采集等待时长（验证后台刷新用）

**实测**：`modelsByWindow` = 5 小时 1 行 / 本周 6 行 / 本月 12 行；与控制台截图逐位一致（DeepSeek V4 Flash $8.7316 / $30.00 / 29.1%）。

---

## 2026-09-13 第十二轮：产品化打磨（断网诚实 / 图标 / 状态栏 / 单频 / 拖拽排序）

**用户反馈**：断网后 OpenCode 仍显示数值（疑似兜底数据）→ 会误导用户；另提 4 项优化：
内置供应商图标、状态栏展示全部时限窗口、刷新频率合二为一（10s–5min）、卡片拖拽排序。
并要求以"这是产品，小错误会流失客户"的心态全面走查功能与 UI。

**1. BUG：断网仍显示数值（已修复并端到端验证）**
- [x] 根因：官方源不可达时 opencode 退回**本机 opencode.db 统计**，与官方口径不同却用同一套视觉展示
- [x] 数据可信度模型：`dataQuality: official | local | cached` + `dataAt` + `degradedReason`（`src/shared/quality.ts`，纯函数）
- [x] 调度器「最后有效值」策略：本轮失败/降级 → 沿用上次**官方**数据并标 `cached`（24h 上限；`nodata` 不缓存）
- [x] 网络判定：`net.isOnline()` + 连续网络类错误（HTTP 4xx/5xx 不算离线）→ `AppState.offline`
- [x] UI：卡片「缓存/本机」徽章 + 相对时间 + 数字降调；详情页提示条 + 重试；收起圆点角标；托盘 `⚠` 与 tooltip 说明
- [x] 端到端验证：`BALANCEDECK_FORCE_OFFLINE=1` 强制断网 → `offline=true`，opencode 保留官方缓存并标注、DeepSeek 保留余额并标注
- [x] `npm run test:quality`（32 项：缓存策略 / 展示语义 / 网络错误分类）

**2. 内置供应商图标**
- [x] `scripts/gen-provider-icons.mjs`：构建期从 Iconify 取 15 个单色 logo（simple-icons / thesvg / lucide）内联进 `provider-icons.ts`，运行时零网络
- [x] UI 用 CSS mask 着色（品牌色或主题前景），托盘用 canvas 栅格化成 macOS template PNG（1x/2x）
- [x] 卡片 / 详情 / 设置列表 / 目录选择器 / 托盘图标全部使用

**3. 状态栏展示全部时限窗口**
- [x] `src/shared/tray-text.ts`（纯函数）：`5H 5% W 52.9% M 68.5%`；余额类显示金额（万元以下保留两位，不再四舍五入成 ¥501）
- [x] 主供应商 = **卡片顺序第一位**（拖拽排序即优先级）；离线/缓存加 `⚠`
- [x] 托盘图标随主供应商 logo 切换（`nativeImage.addRepresentation` 1x/2x）
- [x] `npm run test:tray`（29 项：短标签 / 金额紧凑 / 离线前缀 / 主供应商选取）
- [x] smoke 输出 `tray.title / empty / size / iconKey` 作为回归观测点

**4. 刷新频率合二为一**
- [x] 单一 `refreshInterval`（10s–300s，默认 60s），设置页即改即存并立即重排定时器
- [x] 采集合并为一轮**并行**（慢接口不再拖累快接口）；opencode.db 解析按（db + wal + shm 时间戳）缓存 2 分钟
- [x] 旧 `interval:plan` 自动迁移

**5. 卡片拖拽排序**
- [x] 指针拖拽（>6px 触发、1.03× 抬起、FLIP 让位动画 200ms、落位持久化到实例注册表）
- [x] `⌥←/⌥→` 键盘排序 + Enter/Space 打开详情（可访问性）
- [x] 顺序同步影响设置页列表与托盘主供应商

**6. 走查中顺带修掉的真 bug**
- [x] **状态推送发错窗口**：`pushState` 用 `BrowserWindow.getAllWindows()[0]`，控制台明细抓取的隐藏窗口可能抢到推送 → 界面永远停在骨架屏（改为一律发给悬浮窗）
- [x] **「已保存」被上一次计时器提前熄掉**：连续操作时旧 timer 关掉了新 flash（改为 clearTimeout 复用）
- [x] **同步采集串行**：改 `Promise.all`（10s 频率下慢接口会拖垮整体）
- [x] 断网时本机估算无标注（见 1）
- [x] 余额紧凑写法把 `¥500.67` 四舍五入成 `¥501`（改为万元以下保留两位）

**7. 体验补强**
- [x] 首屏骨架屏、空状态「去添加」直达设置、刷新中旋转与「刷新中…」文案
- [x] 错误卡片「点击查看原因」+ 详情页「重试」按钮
- [x] 设置删除二次确认（防误删凭据）、Esc 返回主页、设置项即改即存
- [x] uitest 扩到 44 项：拖拽排序持久化、可信度三形态渲染、托盘文案、删除二次确认、频率即改即存
- [x] 新增实例排障工具 `scripts/instances-debug.mjs`（列出 / 去重 / 调整顺序）

**验证**：`typecheck ✓ build ✓ test:percent 21 ✓ test:ssr 17 ✓ test:quality 32 ✓ test:tray 29 ✓ uitest 43/44 ✓（仅 dragMoved 为合成事件限制）smoke ✓ shots ✓`

## 2026-09-13 第九轮：控制台精度增强改为高级设置 + 一键授权（用户反馈）

**需求**：cookie/workspaceID 的获取应作为**高级设置**（不需要这么精确就不用配）；并希望"打开浏览器登录后跳回来"。

**实现**：
- [x] 收进「高级设置 · 控制台精度增强」折叠区（默认关闭），带「可选」标签与说明文案
- [x] **一键授权**：内嵌 `BrowserWindow`（`persist:opencode-auth` 分区）打开 opencode.ai 登录页，登录后主进程轮询分区 cookie，并从 **窗口 URL / 页面 HTML / 控制台首页** 三个来源解析 workspace id；成功后加密保存、自动刷新
- [x] 持久分区 → 再次授权免登录；支持 OAuth 弹窗（`setWindowOpenHandler` 限定白名单域名）
- [x] **打开控制台**：`shell.openExternal` 在系统浏览器打开（有 workspace 时直达用量页），供手动复制 cookie
- [x] **自动复用 dsh-opencode-go-usage 配置**：读取 `$DSH_HOME/ocgo-usage.json` 的 cookie + workspaceID（用户已配置过则无需重复填写）
- [x] 取消/超时（5 分钟）处理；授权窗口关闭即取消

**为什么不是"系统浏览器跳回来"**：`auth` cookie 是 HttpOnly + 域绑定，浏览器不会发给本地回调，页面 JS 也读不到。只能在我们自己控制的会话里登录（内嵌窗口可读 HttpOnly cookie），或解密浏览器 cookie 数据库（需钥匙串/完全磁盘访问，脆弱且侵入）。已在 DESIGN.md §5 记录该取舍。

## 2026-09-13 第十轮：授权后精度仍为整数 —— cookie 抓取修复（用户反馈）

**现象**：完成授权登录后，详情仍显示整数（5% / 50% / 67%），来源为「官方 API」，控制台是 5.7% / 50.8% / 67.4%。

**诊断过程**（新增两个诊断脚本）：
- `scripts/opencode-cookies-list.js`：列出授权分区里的全部 cookie
- `scripts/opencode-console-fetch.js`：用分区实时 cookie 直接请求控制台页面
- 结论：**分区的实时 cookie 有效**（HTTP 200，`usage-item=true`），**但保存下来的 cookie 无效**（302 → `/auth/authorize`）
- 对比长度：保存的 auth 值 ≈346 字符，分区实时值 **539** 字符 —— 登录过程中抓到了**中间态 cookie**

**根因与修复**：
- [x] **验证后再保存**：抓到 cookie + workspace 后，先请求一次用量页确认 `usage-item` 存在，通过才收工；否则继续轮询等最终态（`verifyCookie`）
- [x] **保留该域全部 cookie**：只留 `auth` + `oc_locale` 会在站点新增依赖 cookie 时失效；现在按域（`opencode.ai`，排除 `auth.opencode.ai` 子域）全量拼装 Cookie 头
- [x] `normalizeCookie` 同步放宽：解析并保留所有合法 `name=value` 段（不再只留两个），仍要求 `auth` 存在
- [x] **自愈**：已保存的 cookie 若被服务端轮换失效，采集时静默从授权分区读取实时 cookie，验证通过后回写密钥链（`CollectContext.setKey`），用户无感
- [x] 中间态防护：`verifyCookie` 失败不结束流程，继续轮询直到真正可读

**实测**（修复后）：
```
source: 控制台（精确） + API · 本机凭据(…9dFe)
  5 小时: 0%      $0.00    当前无活跃窗口
  本周:   50.9%   $15.27   控制台
  本月:   67.5%   $40.50   控制台
```
与控制台小数位一致（细微差异为时间推移用量增长）。

## 2026-09-13 第十三轮：拖拽两个实机 bug（用户反馈）

**用户反馈**：① 面板拖拽导致页面错乱；② 按住不松手拖拽排序时，面板左右快速闪动。

**症状②（闪动）根因**：旧实现每次 `pointermove` 都用 `document.elementFromPoint` 命中目标卡片
并**立即重排 DOM** → 布局在指针下方反复变化 → 下一次命中又变回去 → 每帧来回重排（视觉上左右高频闪动）。

**症状①（错乱）根因**：拖拽依赖卡片自身的 `pointerup` + `setPointerCapture`，
一旦捕获丢失（拖动中窗口失焦、指针移出、元素被状态推送重建）就**永远收不到 pointerup** →
被拖卡片带着 `scale(1.03)` + 阴影停在半空，看起来就是页面错乱。

**修复（`CardView.tsx` 拖拽重写）**：
- [x] **拖拽期间绝不改 DOM 顺序**：只做 transform 预览（被拖卡片跟手、其余卡片按槽位让位），松手才提交
- [x] 目标槽位由「按下时捕获的静态几何」算出（到矩形距离最小的纯函数）→ 同一指针位置恒定映射同一槽位，不再抖
- [x] 事件改为 **window 级监听**（不用 setPointerCapture）：移动/抬起/取消/失焦/Escape/4 秒无移动兜底，全部安全落位
- [x] 点击抑制改用**时间窗**（原来用布尔标记，pointerup 落在卡片外时会残留 → 吞掉下一次点击）

**顺带挖出的 CSS 层叠坑（重要）**：
- [x] `.pcard { animation: card-in ... both }` 的 `fill-mode: both` 会让结束帧 `transform:none`
  **永久生效**，而动画层叠优先级高于内联样式 → 拖拽预览的 `transform` 被无声吞掉
  （表现为"被拖卡片跟手、其余卡片不让位"）。已改为 `backwards`，并在 CSS 注释中固化原因。
- [x] 回归测试：`dragPreviewShift` 断言 `getComputedStyle(card).transform !== 'none'`（正是这个坑的检测点）

**新增回归断言（uitest 46 项）**：
- `dragNoFlicker`：拖拽过程中 DOM 顺序必须与按下时一致
- `dragSettles` / `dragReorder`：松手必须落位且顺序正确
- `dragPreviewShift`：让位位移必须真的生效（计算样式校验）
- `dragPersist`：顺序必须写进实例注册表
- `dragEscapeCancel`：Escape 取消后顺序不变、无悬空卡片
- `--shots` 新增 `8-drag-preview` / `8b-drag-cancelled` 走查截图

## 2026-09-14 第十四轮：两个 bug + 四项体验（用户反馈）

**1. BUG：开机自启开关无效（完全点不动）**
- 端到端定位：在本机（macOS 12.7.6 + Electron 37.10.3）用探针实测 —— `app.setLoginItemSettings({openAtLogin:false})` 之后
  `getLoginItemSettings()` 仍为 `true`，系统 BTM 数据库 `backgrounditems.btm` mtime 毫秒级不变 → **该 API 在本平台是空操作**
  （Electron < macOS 13 走 LSSharedFileList 老接口，与系统的 Background Task Management 已脱节；`get` 又会命中历史遗留登录项）。
- 改为 **LaunchAgent 实现（仅 macOS）**：`~/Library/LaunchAgents/dev.zhouri.balancedeck.plist`（`RunAtLoad` + `open -a <App>.app`），
  以「文件是否存在」为唯一状态源；关闭时额外调一次 Electron API 兜底清理旧格式登录项（macOS 13+ 有效）。
  Windows 仍用 `app.setLoginItemSettings`（注册表 Run 键）。
- `src/main/autostart.ts` 新增；uitest 用 `BALANCEDECK_AUTOSTART_DIR` 沙箱目录往返校验（true→plist 落地且结构正确 / false→文件删除），不碰真实登录项。
- **残留登录项警示**：设置页检测到系统登录项里仍有本应用（旧版本遗留 / 手动添加，本开关管不到）时给出琥珀色提示，指引到「系统偏好设置 → 用户与群组 → 登录项」手动删除。
- 启动自愈：应用被移动过（如 dist/ → /Applications）且已开启自启时，自动用当前 .app 路径重写登录项。
- 遗留：用户机器上此前注册的极老登录项无法由 API 删除，靠上面的警示提示手动移除一次。

**2. BUG：点击状态栏只弹菜单，不能显隐面板**
- 根因：macOS 上调过 `tray.setContextMenu()` 后，左键点击被菜单抢占（`click` 事件不再触发）。
- 修复：macOS 不再 `setContextMenu`，改为左键 `click` → 直接切换显隐、**右键** `popUpContextMenu` 弹菜单；Windows 行为不变。
- 回归：uitest 新增 `debug:tray-mode` 断言（darwin 必须为 `click-toggle`）。

**3. 主面板余额支持显隐**
- 卡片标题栏新增眼睛按钮（`hideBalance`/`showBalance` 两种图标），偏好存 `extras.ui:hideBalance`（即改即存，纯 UI 键不触发采集）。
- 开启后：余额卡片大额显示 `••••`；收起态圆点同步打码（套餐百分比不受影响）。

**4. 打包后 Dock / 访达图标偏大**
- 根因：应用图标图形铺满整张画布（512×512 无留白），而 macOS 图标网格要求 1024 画布内图形占 824。
- 修复：`gen-icons.js` 生成 1024×1024（四周各留 100）的 `build/icon.png`；界面内徽标改用满幅版 `build/badge.png`（`npm run icons` 拷贝到 assets）。

**5. OpenCode Go 卡片「用量 / 限额」折行把卡片撑高**
- `.pcard-meta` 由纵向堆叠改为**一行**（`flex-direction: row` + baseline）：`$0.09 / $12.00` 单行显示，卡片高度随之回落。

**6. 收起态圆点扁平、边缘发黑**
- `.dot-btn::before` 叠加玻璃质感：顶部径向高光 + 发丝亮边（`inset 0 0 0 1px` 白 16%）+ 底部内阴影，深色壁纸下不再是扁平黑圆（外阴影仍由原生 `hasShadow` 提供）。

**验证**：typecheck ✓ build ✓ 单元测试 ✓ uitest（含 5 项新断言）✓ shots 走查（新增 `1b-card-hide-balance`）✓ dist:mac ✓（icns 1024 留白 100px 实测校验）

## 2026-09-14 第十五轮：皮肤圆点立体 + 窗口切换 + 宠物精灵 + README（用户反馈 4 项）

**1. 圆点立体效果只有毛玻璃皮肤有**
- 根因：光影用的是写死的白色高光/内阴影，浅色皮肤（极简白）看不出来、深色皮肤（深色科技）过弱。
- 修复：立体光影改为**逐皮肤令牌** `--dot-top`（顶部高光）/ `--dot-bottom`（底部内阴）`--dot-rim`（发丝亮边），5 套皮肤各自调色；`.dot-btn::before` 用「径向高光 + 纵向明暗 + inset 描边」三层合成。
- 走查新增各皮肤圆点特写：`5-dot-{aero,dark,minimal,candy,ink}.png`。

**2. 主面板套餐卡支持切换 5H / 周 / 月窗口**
- 多窗口套餐卡标题下方新增 `5H / W / M` 胶囊（沿用托盘短标签），点击切换卡片展示的窗口；胶囊自带各窗口严重度着色（超阈值变琥珀/红）。
- 选择持久化于 `ui:cardWindow:<实例id>`（存窗口名，供应商配置变化时自动回退默认窗口）；点击/按下均阻止冒泡，不触发卡片拖拽与进入详情。
- uitest 新增 `windowChips` 断言（点击 → 选中生效 → 持久化 → 还原）。

**3. 宠物精灵（原创形象 + 养成 + 圆点陪伴 + 数据迁移）**
- 素材：5 只**原创** Q 版精灵（麻薯猫 / 豆柴 / 企鹅仔 / 小恐龙 / 果冻怪），纯 SVG + 两层渐变伪 3D；⚠️ 动漫/卡通角色有版权风险，不做内置分发。
- 动画：呼吸 + 眨眼（共用）+ 各自经典动作（摇尾 / 甩尾 / 拍翅 / 摆尾 / 果冻弹跳）；撸一把播放跳跃 + 爱心特效，喂食播放进食 + 碎屑 + 咀嚼；`prefers-reduced-motion` 下全部静止。
- 养成（`src/shared/pet.ts` 纯函数）：亲密度 / 饱食度按小时惰性衰减（亲密度有下限）、撸一把（5s 冷却）、喂食（95 上限拒绝）、经验→等级；心情（饿/失落/正常/开心）直接驱动五官。
- 交互：主面板宠物卡（撸一把 / 喂食 / 换一只 / 改名 / 圆点开关 / 导出 / 导入 / 折叠）；圆点**短按展开 + 长按 0.6s 撸一把**（不改变单击习惯）。
- 迁移：导出/导入 JSON 文件（系统对话框），校验 `app/kind/version` 与字段兜底，换机不丢进度。
- 测试：`npm run test:pet`（60 项：衰减/冷却/上限/升级/序列化/迁移/边界）；uitest 新增 `petCard` / `petStroke` / `petFeed` / `petDotSwitch` / `petDotVisible` / `petLongPress` 断言；走查新增 `5b-dot-pet` / `5c-dot-pet-happy`。

**4. README 重写（GitHub 专业化）**
- 全量对齐现有功能：悬浮卡片 / 菜单栏交互 / 窗口切换 / 余额显隐 / 宠物精灵 / 数据诚实 / 5 套皮肤 / 开机自启 / 一键授权 / 隐私与安全。
- 新增徽章、功能分区、供应商矩阵、使用速查表、npm 脚本表、测试与验证、架构图、Roadmap、免责声明；补 `LICENSE`（MIT）。
- 走查新增 `9-demo`（注入编造演示数据，不含真实账户信息）作为 README 截图 → 拷入 `docs/screenshot.png`。

**验证**：typecheck ✓ build ✓ 单元测试 159 ✓ uitest 60 项 ✓ shots ✓ dist:mac ✓

## 2026-09-15 第十八轮：设置项间距 + 右键后「宠物黏住光标」修复（用户反馈 2 项）

**1. 设置页两个开关框挨太近**
- 根因：`.enable-row` 是独立圆角卡片（有底色 + 描边），相邻两块之间没有任何间距，
  视觉上贴成一整块。
- 修复：`.enable-row + .enable-row { margin-top: 8px }`（系统分区的「悬浮球总在最前 / 开机自启」两行）。

**2. 右键弹菜单后点宠物区域外 → 宠物黏着鼠标乱动，直到再点一次宠物才释放**
- 根因：右键按下同样会触发 `pointerdown`，于是 `press.current.down` 被置为 true；
  原生菜单弹出后抢走了事件序列，**菜单关闭时的那次点击不会回到本窗口**，
  `pointerup` 永远不会到达 → 按下状态一直残留。
  此后只要鼠标在球上移动超过 8px，就被判为拖拽 → 主进程拖拽循环让窗口跟着光标跑。
- 修复（`PetBall.tsx`）：
  - `pointerdown` 只处理主键（`e.button !== 0` 直接返回），右键不再进入按下/长按状态；
  - `pointermove` 要求 `e.buttons & 1`（主键仍按着），否则视为指针状态失效并复位；
  - 抽出 `resetPress()`：右键菜单弹出前后各调用一次；并挂 window 级兜底
    （`pointerup` / `pointercancel` / `blur`）——指针在窗口外抬起或窗口失焦时同样复位。
- 回归断言：uitest 新增 `petNoStickyDrag`（右键 → 菜单 → 无按键移动鼠标 5 次，断言
  **未触发任何拖拽**）与 `petStillCollapsed`；同时补回被重构时漏掉的 `petLongPress` / `petToast`。
- 注意：合成指针事件必须带 `buttons`（真实事件一定有），否则会被新判定当成失效状态 ——
  uitest / shots 里所有拖拽与长按用例已同步补上。

**验证**：typecheck ✓ build ✓ 单元测试 187 ✓ uitest 78 项 ✓ shots 29 张 ✓

## 2026-09-15 第十七轮：默认球形态 + 置顶开关 + 真 3D 素材 + 崩溃修复（用户反馈 4 项）

**1. 悬浮球默认回到「3D 圆球」形态，开启桌面宠物才是宠物形态**
- 形态与窗口尺寸绑定：球形态 200×210（贴合球体，百分比回到环心）；桌面宠物形态 320×230（漫游区，角色可走动）。
- 主进程按 `ui:pet` 决定收起态尺寸（`collapsedTarget()`），启动时先 `primePrefs()` 再建窗口避免闪一下；
  开关切换即时 `setPetMode()` 缩放当前窗口。默认**关闭**（未设置 = 球形态）。
- 两种形态都走同一套 WebGL 场景，球形态只是不加载/不显示角色。

**2. 悬浮球支持置顶开关**
- `ui:alwaysOnTop`（默认开）：`setAlwaysOnTop(on, on ? 'floating' : 'normal')`；
  球右键菜单「总在最前」+ 设置页「系统 → 悬浮球总在最前」双入口；uitest 断言默认开/可关/可还原。

**3. 「宠物外面有个四方形框」+ 宠物不够真实**
- 方框根因：收起态窗口是 GPU 合成的透明窗口，macOS 会按**窗口矩形**投一层原生阴影。
  现收起态 `hasShadow = false`（展开态保留卡片阴影），立体感交给场景内的接触阴影；
  uitest 新增 `petNoWindowShadow` 断言。
- 宠物换成**专业 3D 素材**：[Kenney「Cube Pets 2.0」](https://kenney.nl/assets/cube-pets)（**CC0 1.0**），
  内置 8 只（猫/柴犬/企鹅/狐狸/熊猫/兔/考拉/虎），删除了早期自绘的程序化角色。
- 素材管线：`electron.vite.config.ts` 新增 `glbInline()` 插件把 `*.glb?inline` 转 base64 data URL
  （Vite 自带 `?inline` 对二进制会当字符串内联而报错），每只独立 chunk 按需加载；
  Cube Pets 的外链贴图 `Textures/colormap.png` 一并内联并用 `LoadingManager.setURLModifier` 重定向；
  CSP 放宽 `img-src`/`connect-src` 到 `data: blob:`。
- 渲染升级：ACES 色调映射 + `RoomEnvironment` 环境光照 + PCF 软阴影 + 玻璃球壳菲涅尔亮边；
  软渲染器自动关阴影（顺带修掉"关阴影后 ShadowMaterial 渲染成深色圆盘"）。
- 设置页缩略图：临时渲染器渲一帧 → `toDataURL` → 立即释放上下文（8 只角色不能各占一个 WebGL 上下文）。
- 旧角色 id 自动迁移（`dino`→`fox`、`slime`→`bunny`），养成进度不丢；`test:pet` 增至 64 项（含迁移用例）。

**4. 点击悬浮球弹「Uncaught Exception」**
- 根因：拖拽定时器里 `win.setPosition(nx, ny)` 收到 `NaN`（Electron 报 `conversion failure from `），
  而定时器回调抛异常会直接终止主进程。
- 修复：抓取点/光标坐标/目标坐标全部 `Number.isFinite` 校验，非有限值跳过该帧；
  拖拽帧与光标轮询两处定时器整体 `try/catch`（异常只记一次日志）。
- 顺带修掉一个测试钩子缺陷：`window.__bd_ball()` 返回值里带了函数，导致 `executeJavaScript`
  结果无法结构化克隆（同样表现为 renderer 侧 `An object could not be cloned` 未捕获异常）。

**验证**：typecheck ✓ build ✓ 单元测试 187 ✓ uitest 74 项（含两种形态/置顶/无方框阴影/穿透）✓ shots 29 张 ✓
- 走查新增：`5-ball-{1..3}`（球形态连拍）、`5c-ball-{5 皮肤}`、`5b-pet`（宠物形态）、`5d-pet-happy`（撸一把）、
  `5e-pet-menu`（原生菜单）、`5f-pet-{shiba,penguin,fox,panda}`（逐只素材）、`4b-settings-pet`（3D 缩略图）。
- `docs/pet-3d.png` 新增，`docs/dot-pet.png`、`docs/screenshot.png` 更新。

## 2026-09-15 第十六轮：收起态重做为 3D 桌面宠物 + 面板去宠物卡（用户反馈 2 项）

**1. 悬浮球「黑色边框、没有立体感、只有毛玻璃皮肤有效果」**
- 根因：上一版圆点是「深色实心圆 + 2D 渐变高光」，外阴影由窗口原生 `hasShadow` 提供，
  深色壁纸下就是一枚黑圆；立体渲染全是写死的白色高光，浅/深皮肤各自偏弱。
- 重做：收起态改为 **three.js WebGL 渲染的玻璃球**——低不透明度球壳 + 菲涅尔亮边 + **皮肤色暗边（非黑）**
  + 顶/底镜面高光 + 地面接触阴影 + 贴球面的 3D 管状进度环；立体感来自真实光照。
- 逐皮肤生效：3D 场景所有颜色都从 `document` 的 CSS 变量读取（`pet3d/tokens.ts`），
  壳体取 `--bg-solid`、环色取 `--ok/--warn/--danger`、底托取 `--track`、暗边取 `--fg` —— **新增皮肤零代码**。
- 走查新增各皮肤球体特写：`5c-ball-{aero,dark,minimal,candy,ink}.png`。

**2. 面板宠物模块 → 整个悬浮球变成 3D 桌面宠物**
- 面板里的宠物卡整块删除（`PetCard.tsx` / `CollapsedDot.tsx` 已移除），面板只放 KPI。
- 收起态窗口 56×56 → **320×230 透明漫游区**：程序化建模的 3D 卡通角色（`pet3d/rig.ts`，5 只原创）
  在球内自主走动、发呆、打盹；球体随角色浮沉，脚下有接触阴影；背面外扩描边保证小尺寸可读性。
- 走动状态机 `pet3d/walker.ts`（纯函数，24 项单测）：随机选点 → 行走 → 到达/超时 → 发呆，
  贴边回头、硬边界、掉帧位移夹紧。
- 交互：单击展开、拖动移动（抓取点跟随）、**长按 0.62s 撸一把**、**右键原生菜单**
  （撸一把/喂食/换一只/改名/显示用量环/隐藏余额/展开/设置，菜单模型由渲染层给出）。
- 鼠标穿透：窗口里只有球接收鼠标（命中框随球移动 90ms 上报 + 主进程 90ms 光标轮询 +
  `setIgnoreMouseEvents(ignore, { forward: true })`）；**收起态才开轮询**，展开面板立即关。
  ⚠️ 本轮抓到并修掉一个真 bug：`setCollapsed` 里穿透开关接反（展开时反而开穿透），
  会导致面板出现「点了没反应」的空洞 —— uitest `petPierce` 断言就是为它加的。
- 宠物管理迁移到**设置页「宠物」分区**：改名 / 换一只 / 桌面宠物开关 / 显示用量环开关 /
  亲密度与饱食度 / 撸一把喂食 / 导出导入迁移（2D 精灵仍用于缩略图）。
- 兜底：WebGL 不可用或用户关掉「桌面宠物」时退回原 2D 圆点（`--dot-*` 令牌保留），功能不丢。
- 持久化：新增 `ui:petRing`；`ui:pet` 语义改为「是否 3D 桌面宠物」（默认开）；不再使用 `ui:petCard`。

**验证**：typecheck ✓ build ✓ 单元测试 183（新增 walker 24）✓ uitest 74 项 ✓ shots 26 张 ✓
- 走查新增：`4b-settings-pet` / `5-ball` / `5b-ball-walk` / `5c-ball-{5 皮肤}` / `5d-ball-pet-happy` /
  `5e-ball-menu` / `5f-ball-2d`；`docs/dot-pet.png`、`docs/screenshot.png` 已更新。
- 新增自检工具：`electron . --ballshot`（只拍悬浮球，`BD_SKINS=1` 逐皮肤、`BD_DEBUG_RING=1` 画命中环）、
  渲染层 `window.__bd_ball()` 暴露命中框 vs 真实像素范围。
- 受限环境自检开关：`BD_SANDBOX_OFF=1`（关进程沙箱 + 允许软件 WebGL）、`BD_USER_DATA=<目录>`。

**已知取舍**：球在漫游区内走动时窗口不跟随（`setBounds` 有延迟，跟随会产生抖动感），
路线图里列为后续项；当前窗口 320×230 足以让角色走到屏幕的任意可视位置。

## 已知注意事项
- Electron 必须 ≤37（macOS 12 兼容），升级前先跑 `npm run smoke`。
- 智谱余额端点为社区验证版本（`/api/paas/v4/users/me/balance`），响应格式变化时适配器会报"响应格式未识别"，属预期自愈提示。
- MiniMax 新平台接口失败会自动回退旧接口（需要 GroupID）。
- **opencode 控制台无 SSR**（2026-09-26 起）：任何依赖 `GET /workspace/<wid>/go` 的 HTML
  抓取都会拿到 SPA 空壳。控制台数据应走 `/console/api/usage/*`（见
  `09-26-opencode-console-spa`）；确需页面内容必须用真实窗口水合后读 DOM，不能 `fetch` HTML。
- **别把写死的 fixture 当实测**（2026-09-26 实测教训）：`npm run verify:opencode` 里的
  "官方 API 响应" 是硬编码的历史样本，不发请求。判断线上行为要么看 `details-test` /
  `probe-*` 脚本的真实输出，要么别叫它「实测」。
- **`--uitest` 定位控件要按类名**（2026-09-26 实测）：设置页有多个 `select`，
  按「第一个含某 option 值」找会抓错（播报间隔的 `10` 抢走刷新频率的 `10`）。
  新增控件一律带类名，uitest 按类名定位。
- `--uitest` 契约是「解析 stdout 的 JSON」，**退出码不参与判定**。

## 2026-09-06 追加修复（用户反馈）

- [x] opencode 用量与官方控制台对不上 → 改为官方 `zen/go/v1/usage` API 优先（服务端真值），本机 db 仅兜底与每模型/tokens 明细；403（key 与订阅用户不匹配）时给出重新生成 key 的操作指引
- [x] tokens 统计 → 窗口行显示 token 消耗（含 cache read，与官方计费口径一致），每模型明细表
- [x] DeepSeek 401 → 支持 Base URL 自定义（中转平台）；401 报错带修复指引；`npm run keystore:debug`（`npx electron scripts/keystore-debug.js`）可查已存 key 掩码
- [ ] 用户侧待办：opencode 控制台重新生成 API Key 并 `/connect` 重连（解锁官方真值）；DeepSeek key 核实来源（官方 35 位 / 中转短 key + Base URL）

## 2026-09-19 第十九轮：真人助理宠物 Aria / Ray（用户需求）

- 素材：Microsoft Rocketbox（MIT，已用 GitHub API 验证），商务装一女一男；
  VRoid Hub 无下载入口、VIVERSE 化身不出文件、VRoid 无自动生成，均已验证走不通
- 管线：`fetch:humans` 采集（aria 15.7MB / ray 15.4MB）→ `bd-asset://` 协议 →
  `human.ts` 骨骼分支 → mixer 交叉淡化；walker 状态机复用不动
- 行为：走路（真动画）/ 切换与长按挥手问好 / 90s 余额泡泡；旧 8 只零改动
- 验证：typecheck ✓ · `npm test` 187 ✓ · uitest 78 项 ✓ · ballshot 10/10 ✓
- VRoid Hub OAuth 同步 parked（用户以后想用自己的角色再做）

## 2026-09-06 第四轮修复（用户反馈 + 录屏验证）

- [x] **修复悬浮圆点漂移**：旧逻辑收起锚定右上角、展开锚定左上角，每开合一轮圆点右移 328px 直至出屏。现改为 `dotAnchor` 记录展开前圆点位置、收起时精确还原；所有落点统一夹回工作区，可自愈历史漂移位置
- [x] **修复面板 logo 不显示**：标题栏徽标此前只是渐变色块，现嵌入应用图标（`?inline` 内联 data URL，CSP 安全）；设置页同步
- [x] **修复 opencode 5小时/周/月"消失"**：数据一直在（官方 API 403 时本机统计兜底），是仪表卡只渲染 `windows[0]`。现仪表卡直接展示其余窗口迷你行（名称+迷你进度条+百分比），无需展开即见 5h/周/月；凡带限额窗口的供应商均适用
- [x] uitest 新增 `noDrift`（两轮开合位置逐像素一致）/ `logoBadge` / `gaugeSubRows` 断言，共 21 项
- [x] 录屏验证：CDP 驱动真实 IPC 链路 3 轮开合，窗口位置分毫未动（1296,25）；截图确认 logo 与三窗口显示正常
- [ ] 打包：按用户要求暂缓，功能齐后统一 `dist:mac` / `dist:win`（环境注意：本机默认 node v14 跑不动工具链且 build 会**静默失败**留旧产物，需 `export PATH="$HOME/.nvm/versions/node/v22.23.2/bin:$PATH"`；electron 下载走 `export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 并临时清空 `*_proxy`）

## 2026-09-20 ～ 09-22 第二十轮：收起态定位改为「数字助理」+ 漫游机制下线

> 这一轮把第十九轮（2026-09-19）里三条前提推翻了：8 只 Q 版动物没了、走动没了、养成没了。
> 下面按 commit 记，历史条目不改写（那是当时的真相）。

- [x] **8 只 Q 版动物全部下线**（`0f70602`）：宠物模块整体改为数字人；`glbInline()` 插件、
      内联 GLB、8 只素材一起删。`CONTEXT.md` 新增「形态」词条
- [x] **养成体系下线**（`69d9aff`）：定位是数字助理 —— 只有身份（选了谁 + 名字）与动作，
      没有等级/经验/亲密度/饱食度。旧 `ui:petState` 的 `id`/`name` 照常读出，养成字段被
      `decodePetState` 忽略，老用户升级不丢身份
- [x] **漫游机制下线**（`b5f93c8` / `4f85487`）：`walker.ts` / `fitRoamArea` / `test-walker` /
      `test-viewfit` 连同两个测试套件删除。理由记在 `DESIGN.md:283-285`：人物占满竖版画布后
      横向只剩 ±3 世界单位，既看不出「在走」，又必然裁掉张臂的肩膀
- [x] **形态表 `FORMS` 引入**（`6fdda32`）：机位 / 装饰可见性 / 阴影直径收进唯一来源
- [x] **动作编排**（`a0def59` / `3d10ac3`）：`pet3d/clips.ts` + `gesture.ts` 三层模块，
      每位角色独立的进出场与平时随机动作池；纯函数测试 59 项 + 台架动作断言
      （进出场位移 / 动作池 / 步幅）
- [x] 命名按「形态」统一（`aed234c` / `78da566`）：主进程与设置页 `roam → figure`，
      人物窗口收至 `213×293`（球 `200×210`，见 `src/shared/pet-view.ts`）
- [x] **走查截图修正**（`cdabc9f`）：收起后第一张常拍到空画布，改为等「合成过一帧」再按快门
- 验证：typecheck ✓ · `npm test` 10 套件 0 失败 · `--uitest` 82 项 0 失败

## 2026-09-26 第二十一轮：验证命令与站点变更

- [x] **uitest 护栏修复**（`e7d782b`）：`intervalSaved` / `intervalFlash` 长期双红但产品无 bug ——
      断言靠「第一个含 `option value='10'` 的 select」找刷新频率，而播报间隔
      （`.voice-interval`）也有 option 10（10 分钟）且 DOM 顺序在前。改按 `.refresh-interval`
      类名定位。整轮 82 项 0 失败
- [x] **Trellis 插件移植到 OpenCode V2 插件 API**（`eab8557`）：V1 的
      `@opencode-ai/plugin` pin 一直没被用到（V2 不识别 V1 入口），删掉；新增
      `.opencode/.verify-v2-plugins.mjs` 作回归护栏
- [x] **任务归档**：`09-18-pet-render-fixes-tts` / `09-18-vroid-pet`（父）/ `00-join-smarterlab`
      归档，验收标准里被本轮重构作废的部分逐条标注了接手它的 commit；
      `09-18-vroid-hub` 从父任务解绑为独立任务
- [ ] **opencode 三条远端路径全断，只剩本机 db**（2026-09-26 实测，已开任务
      `09-26-opencode-console-spa`）。根因是控制台重写 + 会话不互通，不是选择器变了：
      - **改版**：`/workspace/<wid>/go` → 302 `/console/login`；新路径
        `/console/workspace/<wid>/go` 返回 1565 字符空壳、**0 个 `data-slot`** ——
        SSR HTML 彻底消失。故 `opencode-cookie.ts`（解析 `usage-item`）失效
      - **会话不互通**：`persist:opencode-auth` 里的 `auth` cookie 未过期（2027-09-13），
        但新控制台不认 —— SPA 自调 `GET /console/auth/session` → **401**，
        随后被守卫弹到 `/console/login?next=%2Fconsole`
      - **明细失效**：`opencode-details.ts`（隐藏窗口点「显示详情」）→ `npm run details:test`
        耗时 21s、结果 `{}`
      - **官方 API 也 403**：`GET /zen/go/v1/usage` 返回
        `EntitlementError: OpenCode Go subscription required.`
        （与上面第 490 行的用户侧待办是同一件事，此处只做记录）
      - **出路**：新控制台有**带 OpenAPI 声明的稳定 JSON API**（从公开 bundle 挖到，无需登录）：
        `GET /console/api/usage/summary`（窗口汇总）与 `GET /console/api/usage/models`（每模型明细）
      - 诊断脚本：`scripts/opencode-probe-auth.js`（区分登录态/搬家）、
        `scripts/probe-console-api.js`（端点 401 vs 404）、
        `scripts/probe-spa-bundle.mjs`（改版时重挖 API 声明）、
        `scripts/probe-usage-api.mjs`（官方 API 真实状态）
- [x] **纠正一条错误记录**（`ce6755a`）：`scripts/verify-opencode.mjs:65-70` 那段注释写着
      「官方 API 响应（实测）」，实际是**硬编码字面量**（`resetsAt` 停在 9-13/14/20），
      脚本从不发请求。曾据此误判「官方 API 正常」。该脚本验证的是
      「本机 db 统计 vs 一组写死期望」，不验证任何线上行为 —— 注释已改成
      「这是硬代码的历史样本，不是实时响应」，并留了 `API_SAMPLE_IS_HARDCODED` 标记
- [ ] 磁盘告警：数据卷仅剩 4GB（99% 满），`~/Library/Caches/Electron` 占 475M。
      疑与 `--uitest` 偶发「打完 JSON 不退出 / SIGSEGV」有关，尚未证实

## 2026-09-26 第二十二轮：opencode 控制台改版适配（`09-26-opencode-console-spa`）

用户重新授权后实测打通。**三处我原本的判断被实测推翻**，记录在
`.trellis/tasks/09-26-opencode-console-spa/` 里：

- [x] **授权链路修好**（`9d8a112`）：登录 URL / workspace 发现 / **验证 cookie 的判据**
      三处同时失效 —— 最后那条是致命的：旧判据检查「页面 HTML 里有 `usage-item`」，
      而 SPA 返回 1565 字符空壳，**永不成立** → 授权只能一路轮询到 5 分钟超时。
      改判据为打数据端点看是否 200
- [x] **窗口数据源换端点**：`/console/api/go/status` 的 `access.meters` 1:1 对上
      5 小时/周/月。**限额由服务端下发**（旧代码硬编码 $12/$30/$60），
      `used` 是精确值（实测 `$5.05884411`，不再是 `16% × 30 = 4.8` 的反算）
- [x] **明细换端点**：`/console/api/usage/models`（删掉 150 行隐藏窗口 DOM 驱动）。
      1.4s 出 weekly 6 行 / monthly 14 行（旧实现 21s 返回 `{}`）。
      **tokens 改由服务端给**（实测 880M vs 本机 db 的 414M）
- [x] **`month` 的重置时间 = `access.endsAt`**（它没有 `resetsAt`）——
      数值核对：减当时 = 24 天 10 小时 41 分，与控制台页面 "Resets in 24d 10h" 吻合
- [x] **5 小时窗口没有明细**：端点 range 最小 24h，口径对不上，**宁可不显示**
      （`TASKS.md` 记过正是「与官方口径不同却用同一套视觉展示」这类 bug）
- [x] **`test:ssr` 整体重写**（17 → 72 项）：改测**真源码**（`loadTs`）不用内联副本，
      fixture 取自真实响应
- [x] **独立 `trellis-check` 复核**：2 CRITICAL + 9 WARNING 全部处置。其中一个是
      **我引入的回归** —— 控制台开始自己给 tokens 后，`DetailView.tsx` 还把标签写死
      「本机」，界面上出现「控制台每月」配「本机 880.1M」；已改为按行 `source` 判定
- 已知缺口：`fetchRange`/`scrape` 的**并发与重试无自动化测试**（需给原生 fetch 打桩），
      评审实测把串行改回并发测试仍全绿。已在代码注释里写明
- 顺带发现未接入：`/console/api/billing/status` 有 `availableMicroCents`（$5.00 可用额度）
  与 `renewalAuthorizationRequired`（页面提示需在 Oct 21 前重新授权支付方式）

## 2026-09-28 第二十三轮：2D 小圆环套餐分流 + 滚轮切窗口 + 数字递增（`09-27-dot-ring-scroll`）

接第二十二轮前一任务 `09-27-ball-form-dot` 的 56×56 小圆环，只改它的信息呈现与交互，
不动形态本身。PRD / 设计 / 执行计划在 `.trellis/tasks/09-27-dot-ring-scroll/`。

- [x] **R1 撤掉「显示用量环」**：设置行、右键菜单项、`showRing` prop、`ui:petRing` 读写
      全链路删除（孤儿键留着不写清理代码）。门 `grep -rn "显示用量环" src/ README.md DESIGN.md`
      与 `grep -rn "showRing" src/` 均 **0 命中**
- [x] **R2 只有套餐有环**：新增 `shared/quality.ts` 的 `isPlan()`，`CardView.tsx:557` 与
      球共用同一口径（卡片说余额、球不会说套餐）；`kind === 'balance'` 连轨道都不画
- [x] **环的三层判定**（L1 有环 / L2 轨道与 `pct` 解耦 / L3 填充弧才要 `pct`）：
      L2 解耦是为了 AC3.3 —— 无 `limit` 的窗口仍要有轨道，否则被读成「这个供应商没环」
- [x] **R3 多窗口 `winIdx` + R4 滚轮**：上下切时限、左右切供应商；换人唯一入口
      `advanceProvider()`（`setIdx` + `setWinIdx(0)`，自动轮播与横向步进共用），
      不用 effect 重置（会先画一帧旧窗口再打回）；轮播改 1 秒 tick + `holdUntil`/`lastAdvance`
      两个时间戳，手动操作后停 8 秒、第 9 秒起恢复
- [x] **防惯性三常量**：`THRESHOLD=60` / `COOLDOWN=250` / **`GESTURE_GAP=150`**（断流清残量，
      必须写在累加之前 —— 否则惯性手势剩 1000+px 残量，下一次 1px 轻扫就误切一格）
- [x] **R5 数字递增**：`Reading` 两态（`k:'lit'` 非数值直接落定，`k:'num'` 走 600ms easeOut）。
      切窗口/切供应商从 0 涨，平时刷新从旧值补；收尾 `display.current = target` 精确赋值
      （末帧插值会留 `40.999999` 尾差）。`hideBalance` 的 `••••` 从不构建数字（AC5.3）
- [x] **R6 人物形态零改动**：`if (figure) return` 放在 `onWheel` 第一行（人物形态也渲染
      `.petball-hit`，漏这句人物下滚轮也会切窗口）。人物 8 个 PRD 字段与基线**逐位相同**：
      `win[213,293]` / `stage[213,293]` / `canvas[426,586,213,293]` /
      `overlay[["petball-caption",68,245,145,289]]` / `rect{26.880806326334206,39.53742447368828,159.23838734733158,212.83465409088166}` /
      `center{106.5,145.9547515191291}` / `stride 26.8` / `petReady true`（另 `idx 1`、`pet aria`）
- [x] **14 条新断言 + 逐条「先弄坏一次」**：13 条各弄坏一次各红一次、1 条
      （`petFigureUnchanged`）是基线比对不弄坏。纪律是**红集必须恰好等于该批声明的目标集**，
      多红一条即该批作废：B1 初版连带红 2 条 → 作废重设计成 **G1–G6 六批**，
      每批实测红集都恰好等于声明（详见 `implement.md` 的批次表与逐条 `fail:` 输出）。
      两条手法被实测推翻后换法：`petRingAlwaysOn` 不能隐藏 track/fill（会连带红
      `petBallCenterValue`），只能破坏弧长百分比；`petCountUpExact` 的「末帧不赋值」
      在 `t=1` 时恰好精确、**断言恒绿**（假护栏），改 `commit(target*0.97)` 才证到
- [x] **终跑全绿**：`BD_USER_DATA=/tmp/bd-ud npx electron . --uitest` → **109 键 / 0 fail /
      consoleErrors none / execErrors none**；`npm run typecheck` 与 `npm test`（48 项）均过
- [x] **文档与截图**：`README.md` / `DESIGN.md` / `CONTEXT.md` 已同步；`docs/pet-dot.png`
      换成新实拍（放大确认 9px 的 `5H` 短标签**不压环**，余量 1.3px），
      `docs/pet-3d.png` 未动

## 2026-10-03 第二十四轮：人物形态下线（`10-03-remove-human`）

个性人物形态（Aria / Ray）整体移除，收起态只剩 2D 小圆环。PRD / 设计 / 执行计划在
`.trellis/tasks/10-03-remove-human/`。

- [x] **断流再删代码**：先删 `PetBall.tsx` 的 `./pet3d/scene` 动态 import 块、
      `fetch-human-pets.mjs` 与 `predist` 人物钩子，再删 `pet3d/` 整目录（scene / human /
      gesture / rig / tokens / clips）、`human-assets.ts`（`bd-asset://` 协议）、
      `shared/pet.ts`（`PetId` / `PetState` / `PETS` / `petGender`）、`PetSection.tsx`
- [x] **主进程恒 56×56**：`petFigure` / `setPetFigure` / `COLLAPSED_FIGURE` /
      `pet:mode` 通道删除；`primePrefs` 把老用户 `ui:pet === '1'` 迁回 `'0'`；
      `pet:menu` 去掉换一位/改名，只剩开关与导航；`PetMenuModel.pets` 字段删除
- [x] **渲染层环-only**：`PetBall` 去掉 `pet` / `figure` / `onRename` props 与场景、
      泡泡问候、胶囊、调试环、改名框；`__bd_ball` 只剩轮播索引；`App` 的换人/改名/
      形态开关与 `petScene` 编排删除；系统语音回退固定女声（原默认助理 Aria 的性别）
- [x] **依赖与打包**：`three` + `@types/three`、`manualChunks`、`extraResources`
      human-pets 条目删除；`test:pet` / `test:gesture` / `test:resource` 套件与
      `fetch:humans` 脚本删除（`test:voice` 的 F 节 petGender 一并删除）
- [x] **QA 去人物键**：uitest 人物形态块（`petBallOn` / `petFigureWindow` / `petModel` /
      `petFigureUnchanged` 基线等）替换为环-only 断言（`petSectionGone` /
      `petUiPetDead` / `petNoFigureDom`）；shots / ballshot 人物流程删除，
      退役环境变量（`BD_PET` 等）只打说明行
- [x] **文档四件套**：README / CONTEXT / DESIGN 去人物章节（DESIGN 管线两节转为
      历史引用块）；TASKS 补本轮

## 2026-10-04 第二十五轮：全息球删除 + 收起态全屏水满（`10-03-holo-sphere` 水满 pivot）

分支上已落地的全息球（`src/renderer/src/holo/` + three 依赖 + `HOLO_VIEW` 双形态判定 +
相关 uitest/shots）**整体删除**（Q1 拍板），回到干净 56 小球再做水满；用户实测原话：
"太大、脱离产品、不起重要意义"。进度改由球内全屏水体表达，外圈进度环退役。
PRD / 设计 / 执行计划在 `.trellis/tasks/10-03-holo-sphere/`。

- [x] **步 0 holo 删除**：`holo/` 整目录、`test-holo.mjs`、`three`/`@types/three`、
  three chunk、`HOLO_VIEW`/`petFormFor`/`viewFor` 双形态判定、`ui:pet-form` 通道、
  相关 uitest/shots/ballshot 键帧、`--holo-*` 令牌一并删除（holo 在结构侧
  未留专节：HEAD 的 `test-structure.mjs` 止于 J，本轮新增的 K 门是水满的新断言）；
  `grep -ri "holo\|three" src/ scripts/` 零残留（`prototype/holo/` 仅留作原型参考）；
  `typecheck` + `npm test`（19 套件）绿
- [x] **步 1 水满主体**：删 `dot-ring` SVG + 环色规则（`data-ring` kind 探针保留）；
  球盘内全屏水体（clip 圆 r=17 → r=27，液面公式 `45-level×34` → `55-level×54`）；
  水色按 `lvl-*` 走 `--ok/--warn/--danger`（与托盘/卡片同一套 `shared/levels` 阈值）；
  读数/角标保留；`!isPlan`/`pct==null` 画素盘（绝不画假水位）
- [x] **步 2 波浪真实化**：三层错速波（2.2/28 快 / 1.6/36 慢反向 / 0.9/18 细纹，
  位移取波长整数倍无缝）+ 液面 1px 高光线（与 A 层同参数同动画）+ 水底深度罩
  （`--water-deep`，深底浅顶）；CSS 位移循环（不逐帧重算 `d`）；
  暂停仅三处：hidden 相位 / 页面不可见（`doc-hidden` + `visibilitychange`）/ reduced-motion
- [x] **步 3 贴边水柱**：隐藏态水渍 pill 改为水柱 —— 左右 4×56 竖柱（液高从底起）/
  上下 56×4 横槽（液宽从左起），几何归 `shared/fluid.waterColumn`（与 `peekHitbox`
  逐位一致，命中区即柱体）；柱内液 = 同一液位 + 柱顶小波浪（周期 4px 正弦，
  横槽透过 3px 竖缝看前缘涌动）+ 水色跟 `lvl`；morph 关键帧与计时沿用 dock-hide
- [x] **步 4 皮肤水体令牌**：`--water-foam/--water-deep` 逐皮肤调色 + `:root` 兜底
  （外部皮肤没写时退化成平涂，不断水）；5 皮肤走查截图各异
- [x] **步 5 测试与文档**：`test-fluid` 44 → 56 项（水柱几何 + 同源，弄坏验证 4 红）；
  `test-structure` 新增 K 门 27 项（环退役/三层波/位移无缝/令牌/水柱同形/三处暂停/clip+液面公式，
  逐条弄坏验证）；uitest 球心/液面/水柱断言改查水（`petWaterLevel` 液面=percent 逐值 +
  水色=lvl 令牌逐位，`petWaterColumn` 隐藏态柱高/波浪/唤出）；DESIGN / TASKS / CONTEXT 补词条
- [x] **验证**：`typecheck`、`npm test` 全绿；`--ballshot` 5 皮肤出图走查；
  `--uitest`（`BD_DOCK_FAST=1`）水相关键全绿（`petBallCenterValue` / `petRingAlwaysOn` /
  `petWaterLevel` / `petWaterColumn` / `dockFluidLevel` / `dockFluidHidden` /
  `petNoRingOnBalance` / `petWinLabelBelow` / `petWindowCycle`）

## 2026-11-29 第二十轮：opencode 用量按订阅周期统一口径（用户反馈）

**现象**：详情「本月」才过 8 天却显示 $100.35 / 57302 次（用户最初看到 $93.90 / 38885 次）。
**根因**：上方 meter 用订阅周期，展开的每模型明细用 `usage/models?range=30d` 滚动 30 天；
live 实测 `since=<订阅起点>` ≡ `since=2天前`（$9.66 / 4926 次）→ 服务端钳制到约 48h，
拿不到按订阅周期的每模型明细；`cost-by-day` 上限 30d、无历届周期数据。

- [x] 服务端 `usage/models` 口径修正：本机本周期（`modelRowsInPeriod`）优先，
  本机未就绪时用服务端 30 天兜底并标「最近 30 天（非订阅周期）」——不冒充周期真值，
  也**不删数据源**（见下方发布前回归修复）
- [x] 新增 `local-period.ts` 的 `modelRowsInPeriod`：本机 db 按 `[窗口 startAt, now)` 聚合
  每模型，本月 = 订阅周期；`modelsByWindow` / `s.models` 改用它并标「本机」
- [x] `localWindows` 月窗口不再写「滚动 30 天」，改「本机 30 天估算（无订阅周期信息）」
  —— 无官方边界时如实标注，不冒充周期真值
- [x] 用量趋势从二选一改为**服务端 + 本机双口径并列**：双柱 + 两个周期内总额 +
  双列记录表；本机序列与总额都按同一窗口边界裁切（`localSeriesNodes(bound)` /
  `periodUsedOf`），标「口径不同，仅供核对」
- [x] 测试：`test-local-period` 13 ✓、`test-series-view` 55 ✓、`test:ssr` 106 ✓、
  `test-structure` 480 ✓、`npm test` EXIT=0 ✓、typecheck ✓、build ✓、
  `details:test` 真实抓取 series 正常；文档门禁（knowlog）三项全绿
- [x] **发布前回归修复（用户实测 3 bug）**：第一版删掉服务端明细链路导致冷启动无数据、
  模型明细与趋势 tab 整块消失。恢复服务端明细作兜底；本机周期优先；
  无数据时保留区块 + loading（`trend-empty` / `model-empty`）；趋势自动切到有数据窗口。
  `details:test` 实测明细恢复（monthly 15 行 / $93.90 / 38885 次，已正确标注口径）
- [ ] 真实桌面跑 `npm run uitest`（本环境 EGL 无显示会话，双口径 DOM 断言改好但未实跑）
- [ ] 历历届周期对比：用户决定暂不做（服务端 30d 上限 + 本机 30d 保留，数据不足）
